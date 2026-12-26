import { SyncEndpointConfig, SyncMetadata, SyncProviderMode, SyncStatus } from '../types';

const SYNC_CONFIG_KEY = 'rama_offline_sync_config_v1';

export const DEFAULT_BRANCH_ID = 'branch_main';

export const DEFAULT_SYNC_CONFIG: SyncEndpointConfig = {
  syncProvider: 'none',
  apiBaseUrl: '',
  branchId: DEFAULT_BRANCH_ID,
  batchSize: 25,
  autoSyncEnabled: true,
  apiAuthToken: ''
};

export const normalizeApiBaseUrl = (raw: string): string => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
};

export const validateApiBaseUrl = (
  raw: string
): { valid: boolean; normalized: string; error?: string; warning?: string } => {
  const normalized = normalizeApiBaseUrl(raw);
  if (!normalized) {
    return { valid: true, normalized: '' };
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        normalized,
        error: 'يجب أن يبدأ عنوان الخادم بـ https:// أو http:// فقط.'
      };
    }
    const warning =
      parsed.protocol === 'http:'
        ? 'تحذير: استخدام http غير مشفر قد يُحظر في نسخة الأندرويد الرسمية (APK). يُفضل استخدام https:// عبر شهادة SSL.'
        : undefined;
    return { valid: true, normalized: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''), warning };
  } catch {
    return {
      valid: false,
      normalized,
      error: 'صيغة عنوان الخادم غير صحيحة. مثال: https://sync.example.com'
    };
  }
};

export const sanitizeBranchId = (raw?: string): string => {
  const cleaned = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return cleaned || DEFAULT_BRANCH_ID;
};

export const sanitizeRecordId = (rawId: string, prefix = 'id'): string => {
  const cleaned = (rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned.length > 0 && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
};

export const loadSyncConfig = (): SyncEndpointConfig => {
  if (typeof window === 'undefined') return { ...DEFAULT_SYNC_CONFIG };
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_SYNC_CONFIG };
    const parsed = JSON.parse(raw) as Partial<SyncEndpointConfig>;
    const validProviders: SyncProviderMode[] = ['none', 'api', 'firebase'];
    const syncProvider: SyncProviderMode = validProviders.includes(parsed.syncProvider as SyncProviderMode)
      ? (parsed.syncProvider as SyncProviderMode)
      : 'none';
    const batchNum = Number(parsed.batchSize);
    const batchSize = Number.isFinite(batchNum) && batchNum >= 1 && batchNum <= 200 ? Math.floor(batchNum) : 25;

    return {
      syncProvider,
      apiBaseUrl: normalizeApiBaseUrl(parsed.apiBaseUrl || ''),
      branchId: sanitizeBranchId(parsed.branchId),
      batchSize,
      autoSyncEnabled: parsed.autoSyncEnabled !== false,
      apiAuthToken: typeof parsed.apiAuthToken === 'string' ? parsed.apiAuthToken.trim() : ''
    };
  } catch {
    return { ...DEFAULT_SYNC_CONFIG };
  }
};

export const saveSyncConfig = (next: Partial<SyncEndpointConfig>): SyncEndpointConfig => {
  const current = loadSyncConfig();
  const merged: SyncEndpointConfig = {
    syncProvider: next.syncProvider ?? current.syncProvider,
    apiBaseUrl:
      next.apiBaseUrl !== undefined ? normalizeApiBaseUrl(next.apiBaseUrl) : current.apiBaseUrl,
    branchId: next.branchId !== undefined ? sanitizeBranchId(next.branchId) : current.branchId,
    batchSize:
      next.batchSize !== undefined
        ? Math.min(200, Math.max(1, Math.floor(Number(next.batchSize) || 25)))
        : current.batchSize,
    autoSyncEnabled: next.autoSyncEnabled ?? current.autoSyncEnabled,
    apiAuthToken:
      next.apiAuthToken !== undefined ? next.apiAuthToken.trim() : current.apiAuthToken
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent('rama-sync-config-change', { detail: merged }));
    } catch {}
  }

  return merged;
};

export const getActiveBranchId = (): string => loadSyncConfig().branchId;

export const createClientTxId = (prefix = 'tx'): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  const rand2 = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${Date.now().toString(36)}_${rand}_${rand2}`;
};

export const stampSyncMetadata = <T extends SyncMetadata>(
  record: T,
  status: SyncStatus = 'pending',
  branchId?: string,
  existingTxId?: string
): T => {
  const nowIso = new Date().toISOString();
  return {
    ...record,
    branch_id: sanitizeBranchId(branchId || record.branch_id || getActiveBranchId()),
    client_tx_id: existingTxId || record.client_tx_id || createClientTxId('rec'),
    sync_status: status,
    updated_at: nowIso
  };
};

export const ensureSyncMetadata = <T extends SyncMetadata>(
  record: T,
  defaultStatus: SyncStatus = 'synced',
  branchId?: string
): T => {
  return {
    ...record,
    branch_id: sanitizeBranchId(record.branch_id || branchId || getActiveBranchId()),
    client_tx_id: record.client_tx_id || createClientTxId('init'),
    sync_status:
      record.sync_status === 'pending' ||
      record.sync_status === 'synced' ||
      record.sync_status === 'conflict'
        ? record.sync_status
        : defaultStatus,
    updated_at: record.updated_at || new Date().toISOString()
  };
};
