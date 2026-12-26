import { Network } from '@capacitor/network';
import {
  AuditSession,
  Item,
  OutboxEntityType,
  OutboxOperationType,
  OutboxQueueEntry,
  SyncConflictRecord,
  SyncStatus
} from '../types';
import { getStorageAdapter, isNativeSqlitePlatform } from './storageAdapter';
import {
  createClientTxId,
  getActiveBranchId,
  loadSyncConfig,
  validateApiBaseUrl
} from './syncConfig';

export interface OutboxBatchItemResult {
  client_tx_id: string;
  status: 'synced' | 'duplicate' | 'conflict' | 'error';
  remote_payload?: any;
  reason?: string;
}

export interface FlushOutboxResult {
  ran: boolean;
  processed: number;
  synced: number;
  conflicts: number;
  failed: number;
  message: string;
}

export type OptionalFirebaseFlushHandler = (
  entries: OutboxQueueEntry[]
) => Promise<OutboxBatchItemResult[]>;

let optionalFirebaseHandler: OptionalFirebaseFlushHandler | null = null;
let flushInFlight = false;

export const registerOptionalFirebaseFlushHandler = (
  handler: OptionalFirebaseFlushHandler | null
) => {
  optionalFirebaseHandler = handler;
};

export const emitOutboxChanged = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rama-outbox-changed'));
  }
};

export const checkDeviceOnline = async (): Promise<boolean> => {
  if (isNativeSqlitePlatform()) {
    try {
      const status = await Network.getStatus();
      return Boolean(status.connected);
    } catch {
      // Fallback to navigator.onLine
    }
  }
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
};

/**
 * Enqueue any inventory/audit operation locally into outbox_queue FIRST (Offline-First)
 */
export const enqueueSyncOperation = async (params: {
  entityType: OutboxEntityType;
  entityId: string;
  operation: OutboxOperationType;
  payload: any;
  branchId?: string;
  clientTxId?: string;
}): Promise<OutboxQueueEntry> => {
  const adapter = await getStorageAdapter();
  const nowIso = new Date().toISOString();
  const entry: OutboxQueueEntry = {
    client_tx_id: params.clientTxId || createClientTxId(params.entityType),
    branch_id: params.branchId || getActiveBranchId(),
    entity_type: params.entityType,
    entity_id: String(params.entityId),
    operation: params.operation,
    payload: params.payload,
    sync_status: 'pending',
    attempts: 0,
    created_at: nowIso,
    updated_at: nowIso
  };
  await adapter.enqueueOutbox(entry);
  emitOutboxChanged();
  return entry;
};

/**
 * Update local entity sync_status inside StorageAdapter without wiping any local fields
 */
const applyEntitySyncStatusLocally = async (
  entry: OutboxQueueEntry,
  nextStatus: SyncStatus,
  remotePayload?: any
) => {
  const adapter = await getStorageAdapter();
  const nowIso = new Date().toISOString();

  if (entry.entity_type === 'item') {
    const items = await adapter.getItems();
    if (!items) return;
    if (entry.operation === 'batch_upsert' && Array.isArray(entry.payload)) {
      const txMap = new Map<string, any>();
      for (const it of entry.payload) {
        if (it?.id) txMap.set(it.id, it);
      }
      const next = items.map((it) =>
        txMap.has(it.id) ? { ...it, sync_status: nextStatus, updated_at: nowIso } : it
      );
      await adapter.saveItems(next);
    } else if (entry.operation === 'upsert') {
      const next = items.map((it) => {
        if (it.id !== entry.entity_id) return it;
        if (nextStatus === 'synced' && remotePayload && it.client_tx_id !== entry.client_tx_id) {
          return it;
        }
        return { ...it, sync_status: nextStatus, updated_at: nowIso };
      });
      await adapter.saveItems(next);
    }
  } else if (entry.entity_type === 'session') {
    const sessions = await adapter.getSessions();
    if (!sessions) return;
    if (entry.operation === 'upsert') {
      const next = sessions.map((s) =>
        s.id === entry.entity_id ? { ...s, sync_status: nextStatus, updated_at: nowIso } : s
      );
      await adapter.saveSessions(next);
    }
  }
};

/**
 * Send a batch of pending entries to the user-configured API server endpoint
 */
const sendBatchToApiServer = async (
  apiBaseUrl: string,
  authToken: string | undefined,
  branchId: string,
  entries: OutboxQueueEntry[]
): Promise<OutboxBatchItemResult[]> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    const res = await fetch(`${apiBaseUrl}/api/sync/batch`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        branch_id: branchId,
        client_batch_id: createClientTxId('batch'),
        sent_at: new Date().toISOString(),
        operations: entries.map((e) => ({
          client_tx_id: e.client_tx_id,
          branch_id: e.branch_id,
          entity_type: e.entity_type,
          entity_id: e.entity_id,
          operation: e.operation,
          payload: e.payload,
          updated_at: e.updated_at
        }))
      })
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text || res.statusText || 'خطأ من الخادم'}`);
    }

    const json = await res.json();
    if (Array.isArray(json?.results)) {
      return json.results as OutboxBatchItemResult[];
    }
    // Generic 2xx ACK fallback: treat batch as synced
    return entries.map((e) => ({ client_tx_id: e.client_tx_id, status: 'synced' as const }));
  } finally {
    clearTimeout(timeoutId);
  }
};

/**
 * Flush pending outbox_queue entries in batches when online.
 * Preserves ALL device data on errors or conflicts (logs conflicts explicitly).
 */
export const flushOutboxQueue = async (options?: {
  force?: boolean;
}): Promise<FlushOutboxResult> => {
  if (flushInFlight) {
    return {
      ran: false,
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      message: 'عملية مزامنة جارية حالياً.'
    };
  }

  const config = loadSyncConfig();
  if (!options?.force && !config.autoSyncEnabled) {
    return {
      ran: false,
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      message: 'المزامنة التلقائية موقوفة من الإعدادات.'
    };
  }

  const adapter = await getStorageAdapter();
  const queue = await adapter.getOutboxQueue();
  const pending = queue.filter((e) => e.sync_status === 'pending');

  if (pending.length === 0) {
    return {
      ran: false,
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      message: 'لا توجد عمليات معلقة في طابور الإرسال.'
    };
  }

  const isOnline = await checkDeviceOnline();
  if (!isOnline) {
    return {
      ran: false,
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      message: 'الجهاز غير متصل بالإنترنت — ستُحفظ العمليات محلياً وتُرسل فور توفر الاتصال.'
    };
  }

  if (config.syncProvider === 'none') {
    return {
      ran: false,
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      message: `توجد ${pending.length} عملية محفوظة محلياً (الوضع المحلي فقط — اضبط عنوان الخادم أو فعّل Firebase لإرسالها).`
    };
  }

  if (config.syncProvider === 'api') {
    const check = validateApiBaseUrl(config.apiBaseUrl);
    if (!check.valid || !check.normalized) {
      return {
        ran: false,
        processed: 0,
        synced: 0,
        conflicts: 0,
        failed: 0,
        message: check.error || 'يرجى تحديد عنوان خادم API صالح في الإعدادات أولاً.'
      };
    }
  }

  if (config.syncProvider === 'firebase' && !optionalFirebaseHandler) {
    return {
      ran: false,
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      message: 'خيار Firebase الإضافي غير متصل حالياً بحساب مؤسسة.'
    };
  }

  flushInFlight = true;
  let processed = 0;
  let synced = 0;
  let conflicts = 0;
  let failed = 0;

  try {
    const batchSize = Math.max(1, config.batchSize || 25);
    for (let i = 0; i < pending.length; i += batchSize) {
      const batch = pending.slice(i, i + batchSize);
      processed += batch.length;
      let results: OutboxBatchItemResult[] = [];

      try {
        if (config.syncProvider === 'api') {
          results = await sendBatchToApiServer(
            config.apiBaseUrl,
            config.apiAuthToken,
            config.branchId,
            batch
          );
        } else if (config.syncProvider === 'firebase' && optionalFirebaseHandler) {
          results = await optionalFirebaseHandler(batch);
        }
      } catch (batchErr: any) {
        const errMsg = batchErr?.message || 'تعذر الوصول للخادم';
        const nowIso = new Date().toISOString();
        for (const entry of batch) {
          await adapter.updateOutboxEntry({
            ...entry,
            attempts: (entry.attempts || 0) + 1,
            last_error: errMsg,
            updated_at: nowIso
          });
          failed++;
        }
        break;
      }

      const resultMap = new Map(results.map((r) => [r.client_tx_id, r]));
      const nowIso = new Date().toISOString();

      for (const entry of batch) {
        const res = resultMap.get(entry.client_tx_id);
        if (!res) {
          await adapter.updateOutboxEntry({
            ...entry,
            attempts: (entry.attempts || 0) + 1,
            last_error: 'لم يرد تأكيد لهذه العملية من الخادم',
            updated_at: nowIso
          });
          failed++;
          continue;
        }

        if (res.status === 'synced' || res.status === 'duplicate') {
          await adapter.updateOutboxEntry({
            ...entry,
            sync_status: 'synced',
            attempts: (entry.attempts || 0) + 1,
            last_error: undefined,
            updated_at: nowIso
          });
          await applyEntitySyncStatusLocally(entry, 'synced', res.remote_payload);
          synced++;
        } else if (res.status === 'conflict') {
          await adapter.updateOutboxEntry({
            ...entry,
            sync_status: 'conflict',
            attempts: (entry.attempts || 0) + 1,
            last_error: res.reason || 'تعارض في البيانات مع الخادم',
            updated_at: nowIso
          });
          const conflictRecord: SyncConflictRecord = {
            id: `cf_${entry.client_tx_id}`,
            client_tx_id: entry.client_tx_id,
            branch_id: entry.branch_id,
            entity_type: entry.entity_type,
            entity_id: entry.entity_id,
            local_payload: entry.payload,
            remote_payload: res.remote_payload,
            reason: res.reason || 'تم تعديل هذا السجل على الخادم أو جهاز آخر أثناء العمل بدون إنترنت.',
            status: 'open',
            created_at: nowIso
          };
          await adapter.saveConflict(conflictRecord);
          await applyEntitySyncStatusLocally(entry, 'conflict');
          conflicts++;
        } else {
          await adapter.updateOutboxEntry({
            ...entry,
            attempts: (entry.attempts || 0) + 1,
            last_error: res.reason || 'فشل إرسال العملية',
            updated_at: nowIso
          });
          failed++;
        }
      }
    }

    emitOutboxChanged();
    return {
      ran: true,
      processed,
      synced,
      conflicts,
      failed,
      message: `تمت معالجة ${processed} عملية: متزامن ${synced}، تعارض ${conflicts}، متعثر ${failed}.`
    };
  } finally {
    flushInFlight = false;
  }
};

/**
 * Resolve a recorded conflict without losing device data unexpectedly
 */
export const resolveSyncConflict = async (
  conflictId: string,
  resolution: 'keep_local' | 'accept_remote'
): Promise<{ appliedItem?: Item; appliedSession?: AuditSession }> => {
  const adapter = await getStorageAdapter();
  const conflicts = await adapter.getConflicts();
  const target = conflicts.find((c) => c.id === conflictId);
  if (!target) {
    throw new Error('سجل التعارض غير موجود.');
  }

  const nowIso = new Date().toISOString();
  let appliedItem: Item | undefined;
  let appliedSession: AuditSession | undefined;

  if (resolution === 'keep_local') {
    const newTxId = createClientTxId(target.entity_type);
    await enqueueSyncOperation({
      entityType: target.entity_type,
      entityId: target.entity_id,
      operation: target.entity_type === 'item' || target.entity_type === 'session' ? 'upsert' : 'upsert',
      payload: target.local_payload,
      branchId: target.branch_id,
      clientTxId: newTxId
    });
    await adapter.updateConflictStatus(conflictId, 'kept_local', nowIso);
    const outbox = await adapter.getOutboxQueue();
    const oldEntry = outbox.find((e) => e.client_tx_id === target.client_tx_id);
    if (oldEntry) {
      await adapter.updateOutboxEntry({
        ...oldEntry,
        sync_status: 'synced',
        last_error: 'تمت إعادة الإرسال بالنسخة المحلية',
        updated_at: nowIso
      });
    }
  } else {
    if (target.entity_type === 'item' && target.remote_payload) {
      appliedItem = {
        ...(target.remote_payload as Item),
        sync_status: 'synced',
        updated_at: nowIso
      };
      await adapter.upsertItem(appliedItem);
    } else if (target.entity_type === 'session' && target.remote_payload) {
      appliedSession = {
        ...(target.remote_payload as AuditSession),
        sync_status: 'synced',
        updated_at: nowIso
      };
      await adapter.upsertSession(appliedSession);
    }
    await adapter.updateConflictStatus(conflictId, 'accepted_remote', nowIso);
    const outbox = await adapter.getOutboxQueue();
    const oldEntry = outbox.find((e) => e.client_tx_id === target.client_tx_id);
    if (oldEntry) {
      await adapter.updateOutboxEntry({
        ...oldEntry,
        sync_status: 'synced',
        last_error: 'تم اعتماد نسخة الخادم',
        updated_at: nowIso
      });
    }
  }

  emitOutboxChanged();
  return { appliedItem, appliedSession };
};

export const testApiEndpointConnection = async (
  rawUrl: string,
  authToken?: string
): Promise<{ ok: boolean; latencyMs: number; message: string }> => {
  const check = validateApiBaseUrl(rawUrl);
  if (!check.valid || !check.normalized) {
    return {
      ok: false,
      latencyMs: 0,
      message: check.error || 'يرجى إدخال عنوان الخادم أولاً.'
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (authToken?.trim()) {
      headers.Authorization = `Bearer ${authToken.trim()}`;
    }
    const res = await fetch(`${check.normalized}/api/health`, {
      method: 'GET',
      headers,
      signal: controller.signal
    });
    const latencyMs = Date.now() - startedAt;
    if (res.ok) {
      return {
        ok: true,
        latencyMs,
        message: `تم الاتصال بنجاح (${latencyMs}ms). الخادم جاهز لاستقبال طابور المزامنة.`
      };
    }
    return {
      ok: false,
      latencyMs,
      message: `استجاب الخادم برمز HTTP ${res.status}. تأكد من وجود نقطة /api/health و /api/sync/batch.`
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      latencyMs,
      message: isAbort
        ? 'انتهت مهلة الاتصال بالخادم (8 ثوانٍ).'
        : 'تعذر الاتصال بالخادم. تحقق من الشبكة أو شهادة HTTPS أو إعدادات CORS.'
    };
  } finally {
    clearTimeout(timeoutId);
  }
};

export const clearSyncedOutboxEntries = async (): Promise<number> => {
  const adapter = await getStorageAdapter();
  const count = await adapter.clearSyncedOutbox();
  emitOutboxChanged();
  return count;
};

export const getPendingOutboxCount = async (): Promise<number> => {
  const adapter = await getStorageAdapter();
  const queue = await adapter.getOutboxQueue();
  return queue.filter((e) => e.sync_status === 'pending').length;
};
