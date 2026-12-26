import localforage from 'localforage';
import { Item, AuditSession, OperationJournalEntry, OperationJournalType, SyncStatus } from '../types';
import { INITIAL_ITEMS } from '../data/initialItems';
import {
  isNativePlatform,
  isFilesystemAvailable,
  isGzipCompressionSupported,
  getOrCreateDeviceId,
  saveItemsToNativeFile,
  readItemsFromNativeFile,
  saveSessionsToNativeFile,
  readSessionsFromNativeFile,
  saveDraftToNativeFile,
  readNativeJsonFile,
  NATIVE_FILE_NAMES,
  exportFullBackupToNativeFile,
  saveBase64File,
  saveMasterAppDataToNativeFolder,
  readMasterExtraFromNativeFile,
  appendOperationsLogEntry,
  readOperationsLog,
  getOperationsLogCount,
  mergeOperationsLogEntries,
  listNativeBackupFiles,
  readNativeBackupFile,
  parseBackupUploadedFile,
  compressTextToGzipBase64
} from './nativeFilesystem';
import { getStorageAdapter, getStorageDriverInfo } from './storageAdapter';
import { ensureSyncMetadata, createClientTxId, getActiveBranchId } from './syncConfig';

export {
  getStorageAdapter,
  getStorageDriverInfo,
  getOrCreateDeviceId,
  isGzipCompressionSupported,
  listNativeBackupFiles,
  isNativePlatform,
  isFilesystemAvailable
};

// Configure localforage to use IndexedDB as primary, falling back to WebSQL/localStorage
localforage.config({
  name: 'OfflineInventorySystem',
  storeName: 'inventory_store',
  description: 'Durable local database for items, audit sessions, and active drafts'
});

const STORAGE_KEYS = {
  ITEMS: 'inventory_app_items_v2',
  AUDIT_SESSIONS: 'inventory_app_audit_sessions_v2',
  ACTIVE_DRAFT_SESSION: 'inventory_app_active_draft_session_v2',
  INITIALIZED: 'inventory_app_initialized_v2'
};

const EXTRA_STORAGE_KEYS = {
  MAIN_CATEGORIES: 'rama_main_categories_v2',
  SUB_CATEGORIES: 'rama_sub_categories_v2',
  UNITS: 'rama_units_definitions_v1',
  HEADER_SETTINGS: 'app_report_header_settings',
  USERS: 'rama_user_accounts',
  PRICE_HISTORY: 'rama_price_history_log_v1'
};

const SETTINGS_SYNC_KEYS = {
  DIRTY: 'rama_settings_dirty_v1',
  LAST_SYNCED_AT: 'rama_settings_last_synced_at_v1',
  SYNCED_EXTRA_CACHE: 'rama_synced_extra_cache_v1'
};

// In-memory runtime cache for instant synchronous access
let memoryItemsCache: Item[] | null = null;
let memorySessionsCache: AuditSession[] | null = null;
let memoryActiveDraftCache: AuditSession | null = null;

// When connected to Enterprise Cloud Mode, skip echoing Firestore snapshots back to local /api/storage/*
let enterpriseStorageActive = false;
export const setEnterpriseModeStorageActive = (active: boolean) => {
  enterpriseStorageActive = active;
};

/**
 * Save items purely into unified local StorageAdapter (SQLite on Android, IndexedDB on web)
 * without echoing to /api/storage/*. Never wipes local pending/conflict items.
 */
export const saveItemsLocalCacheOnly = async (items: Item[]): Promise<void> => {
  const adapter = await getStorageAdapter();
  const existing = (await adapter.getItems()) || memoryItemsCache || [];
  const protectedMap = new Map<string, Item>();
  for (const ex of existing) {
    if (ex.sync_status === 'pending' || ex.sync_status === 'conflict') {
      protectedMap.set(ex.id, ex);
    }
  }

  const merged: Item[] = items.map((remoteItem) => {
    const localProtected = protectedMap.get(remoteItem.id);
    if (localProtected) {
      protectedMap.delete(remoteItem.id);
      return localProtected;
    }
    return ensureSyncMetadata(remoteItem, 'synced');
  });
  for (const remaining of protectedMap.values()) {
    merged.unshift(remaining);
  }

  memoryItemsCache = merged;
  try {
    localStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
    await adapter.setMeta('items_initialized', 'true');
    await adapter.saveItems(merged);
  } catch (err) {
    console.warn('Error updating local items cache:', err);
  }
};

/**
 * Save audit sessions purely into unified local StorageAdapter without echoing to /api/storage/*.
 * Preserves local pending/conflict sessions.
 */
export const saveAuditSessionsLocalCacheOnly = async (sessions: AuditSession[]): Promise<void> => {
  const adapter = await getStorageAdapter();
  const existing = (await adapter.getSessions()) || memorySessionsCache || [];
  const protectedMap = new Map<string, AuditSession>();
  for (const ex of existing) {
    if (ex.sync_status === 'pending' || ex.sync_status === 'conflict') {
      protectedMap.set(ex.id, ex);
    }
  }

  const merged: AuditSession[] = sessions.map((remoteSession) => {
    const localProtected = protectedMap.get(remoteSession.id);
    if (localProtected) {
      protectedMap.delete(remoteSession.id);
      return localProtected;
    }
    return ensureSyncMetadata(remoteSession, 'synced');
  });
  for (const remaining of protectedMap.values()) {
    merged.unshift(remaining);
  }

  memorySessionsCache = merged;
  try {
    await adapter.saveSessions(merged);
  } catch (err) {
    console.warn('Error updating local audit sessions cache:', err);
  }
};

/**
 * Wipe synced enterprise cache on logout while preserving unsynced offline pending/conflict branch data
 */
export const clearEnterpriseLocalCache = async (): Promise<void> => {
  try {
    const adapter = await getStorageAdapter();
    await adapter.clearCachePreservingPending();
    const remainingItems = (await adapter.getItems()) || [];
    const remainingSessions = (await adapter.getSessions()) || [];
    memoryItemsCache = remainingItems;
    memorySessionsCache = remainingSessions;
    memoryActiveDraftCache = await adapter.getActiveDraft();
  } catch (err) {
    memoryItemsCache = [];
    memorySessionsCache = [];
    memoryActiveDraftCache = null;
    console.warn('Error clearing enterprise cache:', err);
  }
  try {
    await localforage.removeItem(EXTRA_STORAGE_KEYS.PRICE_HISTORY);
  } catch {}
  try {
    localStorage.removeItem(EXTRA_STORAGE_KEYS.PRICE_HISTORY);
    localStorage.removeItem(EXTRA_STORAGE_KEYS.HEADER_SETTINGS);
    localStorage.removeItem(EXTRA_STORAGE_KEYS.MAIN_CATEGORIES);
    localStorage.removeItem(EXTRA_STORAGE_KEYS.SUB_CATEGORIES);
    localStorage.removeItem(EXTRA_STORAGE_KEYS.UNITS);
    localStorage.removeItem(SETTINGS_SYNC_KEYS.DIRTY);
    localStorage.removeItem(SETTINGS_SYNC_KEYS.LAST_SYNCED_AT);
    localStorage.removeItem(SETTINGS_SYNC_KEYS.SYNCED_EXTRA_CACHE);
  } catch {}
};

// Legacy desktop linked-file initializer isolated from startup (opt-in only)
export const ensureLinkedFileInitialized = () => {
  if (isNativePlatform()) return;
  if (typeof window !== 'undefined') {
    import('./linkedFileStorage').then((m) => m.initLinkedFileHandle()).catch(() => {});
  }
};

const readExtraLocalJson = (key: string) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch (_) {
    return undefined;
  }
};

/**
 * Collect a full, unified JSON snapshot of all application data for saving into a linked local file
 */
const buildCurrentExtraObject = async () => {
  let priceHistory: any = undefined;
  try {
    priceHistory = await localforage.getItem(EXTRA_STORAGE_KEYS.PRICE_HISTORY);
  } catch (_) {}
  if (!priceHistory) {
    priceHistory = readExtraLocalJson(EXTRA_STORAGE_KEYS.PRICE_HISTORY);
  }

  return {
    mainCategories: readExtraLocalJson(EXTRA_STORAGE_KEYS.MAIN_CATEGORIES),
    subCategories: readExtraLocalJson(EXTRA_STORAGE_KEYS.SUB_CATEGORIES),
    units: readExtraLocalJson(EXTRA_STORAGE_KEYS.UNITS),
    headerSettings: readExtraLocalJson(EXTRA_STORAGE_KEYS.HEADER_SETTINGS),
    users: readExtraLocalJson(EXTRA_STORAGE_KEYS.USERS),
    priceHistory
  };
};

const collectBaseSnapshotData = async () => {
  let items = memoryItemsCache;
  if (!items) {
    try {
      items = await localforage.getItem<Item[]>(STORAGE_KEYS.ITEMS);
    } catch (_) {}
  }
  if (!items) {
    items = loadItems();
  }

  let sessions = memorySessionsCache;
  if (!sessions) {
    try {
      sessions = await localforage.getItem<AuditSession[]>(STORAGE_KEYS.AUDIT_SESSIONS);
    } catch (_) {}
  }
  if (!sessions) {
    sessions = loadAuditSessions();
  }

  let activeDraft = memoryActiveDraftCache;
  if (activeDraft === null) {
    try {
      activeDraft = await localforage.getItem<AuditSession>(STORAGE_KEYS.ACTIVE_DRAFT_SESSION);
    } catch (_) {}
  }

  return {
    items: Array.isArray(items) ? items : [],
    sessions: Array.isArray(sessions) ? sessions : [],
    activeDraft: activeDraft || null
  };
};

/**
 * Collect full snapshot including latest local settings & operations journal (for full backups)
 */
export const collectFullAppDataSnapshot = async (includeJournal = true) => {
  const base = await collectBaseSnapshotData();
  const extra = await buildCurrentExtraObject();
  const operationsLog = includeJournal ? await readOperationsLog(0) : undefined;

  return {
    app: 'OfflineInventorySystem',
    appName: 'نظام إدارة وجرد الأصناف - صيدلية راما',
    folder: 'InventoryApp',
    deviceId: getOrCreateDeviceId(),
    version: '2.2',
    autoSavedAt: new Date().toISOString(),
    summary: {
      totalItems: base.items.length,
      totalSessions: base.sessions.length,
      hasActiveDraft: !!base.activeDraft,
      operationsCount: Array.isArray(operationsLog) ? operationsLog.length : 0
    },
    items: base.items,
    sessions: base.sessions,
    activeDraft: base.activeDraft,
    extra,
    ...(Array.isArray(operationsLog) ? { operationsLog } : {})
  };
};

/**
 * Collect operational snapshot for auto-saving items/sessions/draft without pushing unsynced settings edits
 */
export const collectOperationalAppDataSnapshot = async () => {
  const base = await collectBaseSnapshotData();
  const cachedSyncedExtra = readExtraLocalJson(SETTINGS_SYNC_KEYS.SYNCED_EXTRA_CACHE);

  return {
    app: 'OfflineInventorySystem',
    appName: 'نظام إدارة وجرد الأصناف - صيدلية راما',
    folder: 'InventoryApp',
    version: '2.1',
    autoSavedAt: new Date().toISOString(),
    summary: {
      totalItems: base.items.length,
      totalSessions: base.sessions.length,
      hasActiveDraft: !!base.activeDraft
    },
    items: base.items,
    sessions: base.sessions,
    activeDraft: base.activeDraft,
    extra: cachedSyncedExtra
  };
};

const emitSettingsSyncChange = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rama-settings-sync-change'));
  }
};

const persistSyncedExtraBaseline = (extra: any, syncedAtIso?: string) => {
  try {
    if (extra && typeof extra === 'object') {
      localStorage.setItem(SETTINGS_SYNC_KEYS.SYNCED_EXTRA_CACHE, JSON.stringify(extra));
    }
    localStorage.setItem(SETTINGS_SYNC_KEYS.DIRTY, 'false');
    if (syncedAtIso) {
      localStorage.setItem(SETTINGS_SYNC_KEYS.LAST_SYNCED_AT, syncedAtIso);
    }
    emitSettingsSyncChange();
  } catch (_) {}
};

const applyExtraDataToLocal = async (extra: any) => {
  if (!extra || typeof extra !== 'object') return;
  try {
    if (Array.isArray(extra.mainCategories)) {
      localStorage.setItem(EXTRA_STORAGE_KEYS.MAIN_CATEGORIES, JSON.stringify(extra.mainCategories));
    }
    if (Array.isArray(extra.subCategories)) {
      localStorage.setItem(EXTRA_STORAGE_KEYS.SUB_CATEGORIES, JSON.stringify(extra.subCategories));
    }
    if (Array.isArray(extra.units)) {
      localStorage.setItem(EXTRA_STORAGE_KEYS.UNITS, JSON.stringify(extra.units));
    }
    if (extra.headerSettings && typeof extra.headerSettings === 'object') {
      localStorage.setItem(EXTRA_STORAGE_KEYS.HEADER_SETTINGS, JSON.stringify(extra.headerSettings));
    }
    if (Array.isArray(extra.users)) {
      localStorage.setItem(EXTRA_STORAGE_KEYS.USERS, JSON.stringify(extra.users));
    }
    if (Array.isArray(extra.priceHistory)) {
      await localforage.setItem(EXTRA_STORAGE_KEYS.PRICE_HISTORY, extra.priceHistory);
      try {
        localStorage.setItem(EXTRA_STORAGE_KEYS.PRICE_HISTORY, JSON.stringify(extra.priceHistory));
      } catch (_) {}
    }
    persistSyncedExtraBaseline(extra);
  } catch (err) {
    console.warn('Error applying extra settings from linked file:', err);
  }
};

/**
 * Apply a parsed JSON snapshot (from a linked local file or backup file) into all storage layers
 */
export const applyFullAppDataSnapshot = async (
  parsed: any
): Promise<{ itemsCount: number; sessionsCount: number }> => {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('ملف البيانات غير صالح');
  }

  const items: Item[] = Array.isArray(parsed.items) ? parsed.items : [];
  const sessions: AuditSession[] = Array.isArray(parsed.sessions) ? parsed.sessions : [];
  const draft: AuditSession | null = parsed.activeDraft || parsed.draft || null;

  if (parsed.extra) {
    await applyExtraDataToLocal(parsed.extra);
  }

  if (items.length > 0 || (Array.isArray(parsed.items) && (parsed.app === 'OfflineInventorySystem' || parsed.appName))) {
    await saveItemsAsync(items);
  }
  if (sessions.length > 0 || (Array.isArray(parsed.sessions) && (parsed.app === 'OfflineInventorySystem' || parsed.appName))) {
    await saveAuditSessionsAsync(sessions);
  }
  if (draft && typeof draft === 'object' && draft.id) {
    await saveActiveAuditSessionAsync(draft);
  }
  if (Array.isArray(parsed.operationsLog) && parsed.operationsLog.length > 0) {
    await mergeOperationsLogEntries(parsed.operationsLog).catch(() => 0);
  }

  // Record restore action in the cumulative disk journal
  await recordOperationJournalEntry({
    operationType: 'backup_restore',
    entityType: 'backup',
    entityId: `restore_${Date.now()}`,
    summary: `استعادة نسخة احتياطية: ${items.length} صنف، ${sessions.length} جلسة`,
    data: { itemsCount: items.length, sessionsCount: sessions.length, hasDraft: !!draft },
    syncStatus: 'synced'
  }).catch(() => {});

  return { itemsCount: items.length, sessionsCount: sessions.length };
};

/**
 * Record an operation immediately in the cumulative disk journal (operations_log.jsonl on Android / IDB on web)
 */
export const recordOperationJournalEntry = async (params: {
  operationType: OperationJournalType;
  entityType: OperationJournalEntry['entity_type'];
  entityId: string;
  summary: string;
  data?: any;
  user?: { id?: string; name: string; role?: string };
  clientTxId?: string;
  branchId?: string;
  syncStatus?: SyncStatus;
}): Promise<OperationJournalEntry> => {
  const nowIso = new Date().toISOString();
  const entry: OperationJournalEntry = {
    id: `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    client_tx_id: params.clientTxId || createClientTxId('op'),
    operation_type: params.operationType,
    entity_type: params.entityType,
    entity_id: String(params.entityId || 'unknown'),
    summary: params.summary,
    data: params.data,
    user: params.user || { name: 'مستخدم الجهاز' },
    device_id: getOrCreateDeviceId(),
    branch_id: params.branchId || getActiveBranchId(),
    platform: isNativePlatform() ? 'android' : 'web',
    timestamp: nowIso,
    sync_status: params.syncStatus || 'pending'
  };

  await appendOperationsLogEntry(entry);
  return entry;
};

export const loadOperationsLogAsync = async (maxEntries = 150): Promise<OperationJournalEntry[]> => {
  return readOperationsLog(maxEntries);
};

export const getOperationsLogCountAsync = async (): Promise<number> => {
  return getOperationsLogCount();
};

/**
 * Immediately flush full application state snapshot (items, sessions, draft, extra) to device disk
 */
export const forceFlushStateSnapshotToDiskAsync = async (): Promise<{
  success: boolean;
  location: string;
}> => {
  const snapshot = await collectFullAppDataSnapshot(false);
  if (isFilesystemAvailable()) {
    const ok = await saveMasterAppDataToNativeFolder(
      snapshot.items,
      snapshot.sessions,
      snapshot.activeDraft,
      snapshot.extra
    );
    return { success: ok, location: 'Documents/InventoryApp/full_app_data.json' };
  }

  const adapter = await getStorageAdapter();
  await adapter.saveItems(snapshot.items);
  await adapter.saveSessions(snapshot.sessions);
  await adapter.saveActiveDraft(snapshot.activeDraft);
  return { success: true, location: 'OfflineInventorySystem (IndexedDB)' };
};

/**
 * Sync full master snapshot to the server disk / linked server path (/api/storage/master)
 */
export const syncMasterToServerDisk = async () => {
  if (isNativePlatform()) return null;
  try {
    const snapshot = await collectFullAppDataSnapshot();
    const res = await fetch('/api/storage/master', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: snapshot.items,
        sessions: snapshot.sessions,
        draft: snapshot.activeDraft,
        extra: snapshot.extra
      })
    });
    if (res.ok) {
      persistSyncedExtraBaseline(snapshot.extra, new Date().toISOString());
      return await res.json();
    }
  } catch (_) {}
  return null;
};

/**
 * Mark local administrative settings as updated locally (manual sync required to push to external files)
 */
export const markSettingsUnsyncedLocally = () => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SETTINGS_SYNC_KEYS.DIRTY, 'true');
    emitSettingsSyncChange();
  } catch (_) {}
};

export const getSettingsSyncState = (): { hasUnsyncedChanges: boolean; lastSyncedAt: string | null } => {
  if (typeof window === 'undefined') {
    return { hasUnsyncedChanges: false, lastSyncedAt: null };
  }
  try {
    return {
      hasUnsyncedChanges: localStorage.getItem(SETTINGS_SYNC_KEYS.DIRTY) === 'true',
      lastSyncedAt: localStorage.getItem(SETTINGS_SYNC_KEYS.LAST_SYNCED_AT)
    };
  } catch (_) {
    return { hasUnsyncedChanges: false, lastSyncedAt: null };
  }
};

/**
 * Manually push all settings (Header, Users, Categories, Units, Price History) + items & audit data
 * into all active file targets (Browser Linked File, Server/Termux Disk File, Capacitor Android Documents).
 */
export const syncExtraSettingsManuallyNow = async (): Promise<{
  success: boolean;
  targets: string[];
  message: string;
}> => {
  const snapshot = await collectFullAppDataSnapshot();
  const targets: string[] = [];

  // 1. Browser linked file (lazy-loaded desktop opt-in only)
  if (!isNativePlatform()) {
    try {
      const lfs = await import('./linkedFileStorage');
      const linkedStatus = lfs.getLinkedFileStatus();
      if (linkedStatus.isLinked) {
        const okLinked = await lfs.writePayloadToLinkedFile(snapshot);
        if (okLinked) {
          targets.push(`ملف المتصفح (${linkedStatus.fileName})`);
        }
      }
    } catch (_) {}

    // 2. Server / Termux disk storage (manual opt-in only)
    try {
      const res = await fetch('/api/storage/master', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: snapshot.items,
          sessions: snapshot.sessions,
          draft: snapshot.activeDraft,
          extra: snapshot.extra
        })
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success) {
          targets.push(`قرص الخادم (${json.activeMasterFile || 'InventoryApp_master_data.json'})`);
        }
      }
    } catch (_) {}
  }

  // 3. Capacitor Native Android Documents folder
  if (isFilesystemAvailable()) {
    const okNative = await saveMasterAppDataToNativeFolder(
      snapshot.items,
      snapshot.sessions,
      snapshot.activeDraft,
      snapshot.extra
    );
    if (okNative) {
      targets.push('ذاكرة الجهاز الداخلية (Documents/InventoryApp)');
    }
  }

  const nowIso = new Date().toISOString();
  persistSyncedExtraBaseline(snapshot.extra, nowIso);

  if (targets.length === 0) {
    return {
      success: false,
      targets,
      message: 'تم حفظ الإعدادات محلياً، لكن لم يتم العثور على مسار ملف خارجي نشط. يمكنك تصدير نسخة احتياطية JSON.'
    };
  }

  return {
    success: true,
    targets,
    message: `تمت مزامنة الإعدادات والبيانات يدوياً إلى: ${targets.join(' · ')}`
  };
};

/**
 * Bind/link a specific disk file path on Node.js / Termux server (/api/storage/link-file)
 */
export const linkServerDiskFilePath = async (filePath: string) => {
  if (isNativePlatform()) {
    throw new Error('يعمل التطبيق كتطبيق أندرويد مستقل؛ التخزين المعتمد هو ذاكرة الجهاز الداخلية (Documents/InventoryApp).');
  }
  const res = await fetch('/api/storage/link-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filePath })
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'تعذر ربط مسار الملف المحدد');
  }
  return data;
};

/**
 * Async load items from Native Storage / Server File Storage with IndexedDB & localStorage fallbacks
 */
export const loadItemsAsync = async (): Promise<Item[]> => {
  const adapter = await getStorageAdapter();

  // 0. If running as native Android Store App, hydrate extra settings from Documents/InventoryApp if local is clean
  if (isNativePlatform() && isFilesystemAvailable()) {
    try {
      const isDirty = localStorage.getItem(SETTINGS_SYNC_KEYS.DIRTY) === 'true';
      const hasLocalSynced = !!localStorage.getItem(SETTINGS_SYNC_KEYS.SYNCED_EXTRA_CACHE);
      if (!isDirty && !hasLocalSynced) {
        const nativeExtra = await readMasterExtraFromNativeFile();
        if (nativeExtra) {
          await applyExtraDataToLocal(nativeExtra);
        }
      }
    } catch (_) {}
  }

  // 1. Offline-First: Try unified StorageAdapter FIRST (SQLite on Android, IndexedDB on web preview)
  try {
    const adapterItems = await adapter.getItems();
    if (adapterItems !== null && Array.isArray(adapterItems)) {
      memoryItemsCache = adapterItems;
      return adapterItems;
    }
  } catch (err) {
    console.warn('Error reading items from StorageAdapter:', err);
  }

  // 2. Fallback to Capacitor Native Filesystem backup (if SQLite was empty on fresh migration)
  try {
    if (isFilesystemAvailable()) {
      const nativeItems = await readItemsFromNativeFile();
      if (nativeItems !== null && Array.isArray(nativeItems)) {
        const normalized = nativeItems.map((it) => ensureSyncMetadata(it, 'synced'));
        memoryItemsCache = normalized;
        await adapter.saveItems(normalized);
        const nativeExtra = await readMasterExtraFromNativeFile();
        if (nativeExtra) {
          await applyExtraDataToLocal(nativeExtra);
        }
        return normalized;
      }
    }
  } catch (err) {
    console.warn('Error reading items from Capacitor Native Filesystem:', err);
  }

  // 3. Check if system was previously initialized (e.g., items were intentionally cleared/deleted)
  try {
    const wasInitializedLS = localStorage.getItem(STORAGE_KEYS.INITIALIZED);
    const wasInitializedMeta = await adapter.getMeta('items_initialized');
    if (wasInitializedLS === 'true' || wasInitializedMeta === 'true') {
      memoryItemsCache = [];
      return [];
    }
  } catch (_) {}

  // 4. First time setup: seed with initial default items
  const seeded = INITIAL_ITEMS.map((it) => ensureSyncMetadata(it, 'synced'));
  memoryItemsCache = seeded;
  try {
    localStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
    await adapter.setMeta('items_initialized', 'true');
  } catch (_) {}
  await saveItemsAsync(seeded);
  return seeded;
};

/**
 * Synchronous get items from memory cache or localStorage
 */
export const loadItems = (): Item[] => {
  if (memoryItemsCache !== null) {
    return memoryItemsCache;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ITEMS);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryItemsCache = parsed;
        return parsed;
      }
    }
    const wasInitializedLS = localStorage.getItem(STORAGE_KEYS.INITIALIZED);
    if (wasInitializedLS === 'true') {
      memoryItemsCache = [];
      return [];
    }
  } catch (_) {}
  return INITIAL_ITEMS;
};

// Legacy /api/storage/* auto-echo helpers removed from main path; manual sync remains in syncMasterToServerDisk / syncExtraSettingsManuallyNow.

// Helper to trigger consolidated auto-save to dedicated InventoryApp folder
const triggerConsolidatedNativeAutoSave = () => {
  if (isFilesystemAvailable()) {
    const items = memoryItemsCache || [];
    const sessions = memorySessionsCache || [];
    const draft = memoryActiveDraftCache || null;
    saveMasterAppDataToNativeFolder(items, sessions, draft).catch((e) => {
      console.warn('Auto-save to InventoryApp folder error:', e);
    });
  }
};

/**
 * Get info on server disk storage (/data_store/ & linked file) - Web mode only
 */
export const getDiskStorageInfo = async () => {
  if (isNativePlatform()) return null;
  try {
    const res = await fetch('/api/storage/info');
    if (res.ok) {
      return await res.json();
    }
  } catch (_) {}
  return null;
};

/**
 * Async save items array to unified StorageAdapter (SQLite on Android, IndexedDB on web)
 * plus optional backup mirrors.
 */
export const saveItemsAsync = async (items: Item[]): Promise<void> => {
  const normalized = items.map((it) => ensureSyncMetadata(it, 'pending'));
  memoryItemsCache = normalized;

  const adapter = await getStorageAdapter();
  try {
    localStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
    await adapter.setMeta('items_initialized', 'true');
  } catch (_) {}

  // 1. Primary offline-first durable write (SQLite on Android, IndexedDB on web preview)
  try {
    await adapter.saveItems(normalized);
  } catch (err) {
    console.error('Error saving items to StorageAdapter:', err);
  }

  // 2. Mirror to Capacitor Native Filesystem JSON backup if available
  try {
    if (isFilesystemAvailable()) {
      await saveItemsToNativeFile(normalized);
      triggerConsolidatedNativeAutoSave();
    }
  } catch (err) {
    console.warn('Capacitor native filesystem save error:', err);
  }
};

export const saveItems = (items: Item[]): Promise<void> => {
  return saveItemsAsync(items);
};

/**
 * Async load completed audit sessions (Offline-First via StorageAdapter)
 */
export const loadAuditSessionsAsync = async (): Promise<AuditSession[]> => {
  const adapter = await getStorageAdapter();

  // 1. Offline-first read from unified StorageAdapter (SQLite on Android, IndexedDB on web)
  try {
    const stored = await adapter.getSessions();
    if (stored && Array.isArray(stored)) {
      memorySessionsCache = stored;
      return stored;
    }
  } catch (err) {
    console.warn('Error reading audit sessions from StorageAdapter:', err);
  }

  // 2. Fallback to Capacitor Native Filesystem JSON backup
  try {
    if (isFilesystemAvailable()) {
      const nativeSessions = await readSessionsFromNativeFile();
      if (nativeSessions && Array.isArray(nativeSessions)) {
        const normalized = nativeSessions.map((s) => ensureSyncMetadata(s, 'synced'));
        memorySessionsCache = normalized;
        await adapter.saveSessions(normalized);
        return normalized;
      }
    }
  } catch (err) {
    console.warn('Error reading sessions from Capacitor Native Filesystem:', err);
  }

  memorySessionsCache = [];
  return [];
};

export const loadAuditSessions = (): AuditSession[] => {
  if (memorySessionsCache) return memorySessionsCache;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.AUDIT_SESSIONS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memorySessionsCache = parsed;
        return parsed;
      }
    }
  } catch (_) {}
  return [];
};

/**
 * Async save audit sessions through unified StorageAdapter (SQLite on Android, IndexedDB on web)
 */
export const saveAuditSessionsAsync = async (sessions: AuditSession[]): Promise<void> => {
  const normalized = sessions.map((s) => ensureSyncMetadata(s, 'pending'));
  memorySessionsCache = normalized;

  const adapter = await getStorageAdapter();
  try {
    await adapter.saveSessions(normalized);
  } catch (err) {
    console.error('Error saving audit sessions to StorageAdapter:', err);
  }

  // Mirror to Capacitor Native Filesystem if available
  try {
    if (isFilesystemAvailable()) {
      await saveSessionsToNativeFile(normalized);
      triggerConsolidatedNativeAutoSave();
    }
  } catch (err) {
    console.warn('Capacitor native filesystem save error:', err);
  }
};

export const saveAuditSessions = (sessions: AuditSession[]): Promise<void> => {
  return saveAuditSessionsAsync(sessions);
};

/**
 * Async load active draft audit session (Offline-First via StorageAdapter)
 */
export const loadActiveAuditSessionAsync = async (): Promise<AuditSession | null> => {
  const adapter = await getStorageAdapter();

  try {
    const stored = await adapter.getActiveDraft();
    if (stored && typeof stored === 'object' && stored.id) {
      memoryActiveDraftCache = stored;
      return stored;
    }
  } catch (err) {
    console.warn('Error reading active draft from StorageAdapter:', err);
  }

  // Fallback to Capacitor Native Filesystem (InventoryApp/draft.json)
  try {
    if (isFilesystemAvailable()) {
      const res = await readNativeJsonFile<{ activeDraft?: AuditSession } & Partial<AuditSession>>(NATIVE_FILE_NAMES.ACTIVE_DRAFT);
      const nativeDraft = res.success && res.data ? (res.data.activeDraft || (res.data.id ? (res.data as AuditSession) : null)) : null;
      if (nativeDraft && nativeDraft.id) {
        const normalized = ensureSyncMetadata(nativeDraft, 'pending');
        memoryActiveDraftCache = normalized;
        await adapter.saveActiveDraft(normalized);
        return normalized;
      }
    }
  } catch (err) {
    console.warn('Error reading active draft from Capacitor Native Filesystem:', err);
  }

  return null;
};

export const loadActiveAuditSession = (): AuditSession | null => {
  if (memoryActiveDraftCache !== null) return memoryActiveDraftCache;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_DRAFT_SESSION);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.id) {
        memoryActiveDraftCache = parsed as AuditSession;
        return parsed as AuditSession;
      }
    }
  } catch (_) {}
  return null;
};

/**
 * Async save active draft session through unified StorageAdapter
 */
export const saveActiveAuditSessionAsync = async (session: AuditSession | null): Promise<void> => {
  const normalized = session ? ensureSyncMetadata(session, 'pending') : null;
  memoryActiveDraftCache = normalized;

  const adapter = await getStorageAdapter();
  try {
    await adapter.saveActiveDraft(normalized);
  } catch (err) {
    console.error('Error saving active draft session to StorageAdapter:', err);
  }

  // Persist active draft immediately on device disk (draft.json + full_app_data.json)
  try {
    if (isFilesystemAvailable()) {
      await saveDraftToNativeFile(normalized);
      triggerConsolidatedNativeAutoSave();
    }
  } catch (err) {
    console.warn('Capacitor native draft save error:', err);
  }
};

export const saveActiveAuditSession = (session: AuditSession | null): Promise<void> => {
  return saveActiveAuditSessionAsync(session);
};

/**
 * Reset data to default
 */
export const resetToDefaultData = async (): Promise<Item[]> => {
  await saveItemsAsync(INITIAL_ITEMS);
  return INITIAL_ITEMS;
};

/**
 * Export full offline backup to device disk & download/share (.json or gzip-compressed .json.gz)
 */
export const exportFullOfflineBackup = async (options?: {
  compressed?: boolean;
  silent?: boolean;
}): Promise<{ success: boolean; fileName: string; compressed: boolean; uri?: string }> => {
  try {
    const backupData = await collectFullAppDataSnapshot(true);
    const items = backupData.items;
    const sessions = backupData.sessions;
    const activeDraft = backupData.activeDraft;
    const operationsLog = backupData.operationsLog;
    const wantCompressed = Boolean(options?.compressed) && isGzipCompressionSupported();

    const jsonString = JSON.stringify(backupData, null, wantCompressed ? 0 : 2);
    const dateStamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let fileName = `InventoryApp_full_backup_${dateStamp}.json`;
    let mimeType = 'application/json';
    let base64Data = btoa(unescape(encodeURIComponent(jsonString)));
    let usedCompressed = false;

    if (wantCompressed) {
      try {
        base64Data = await compressTextToGzipBase64(jsonString);
        fileName = `InventoryApp_full_backup_${dateStamp}.json.gz`;
        mimeType = 'application/gzip';
        usedCompressed = true;
      } catch (compErr) {
        console.warn('GZIP compression failed, falling back to plain JSON:', compErr);
      }
    }

    let nativeUri: string | undefined;
    // 1. Save to native Capacitor filesystem in Documents/InventoryApp/
    if (isFilesystemAvailable()) {
      await saveMasterAppDataToNativeFolder(items, sessions, activeDraft, backupData.extra);
      const nativeRes = await exportFullBackupToNativeFile(
        items,
        sessions,
        activeDraft,
        backupData.extra,
        operationsLog,
        usedCompressed
      );
      nativeUri = nativeRes.uri;
    }

    // 2. Always trigger direct download/share prompt so user can keep an external copy
    const saveRes = await saveBase64File(fileName, base64Data, mimeType);
    if (!nativeUri && saveRes.uri) nativeUri = saveRes.uri;

    if (!options?.silent) {
      alert(
        `✓ تم تصدير النسخة الاحتياطية بنجاح!\nاسم الملف: ${fileName}\n${
          usedCompressed ? 'الصيغة: مضغوطة (JSON.GZ)' : 'الصيغة: JSON'
        }\nتجد الملف الآن في مجلد (التنزيلات / Downloads) أو (Documents/InventoryApp).`
      );
    }
    return { success: true, fileName, compressed: usedCompressed, uri: nativeUri };
  } catch (err) {
    console.error('Error exporting backup:', err);
    if (!options?.silent) {
      alert('حدث خطأ أثناء تصدير النسخة الاحتياطية المحلية');
    }
    return { success: false, fileName: '', compressed: false };
  }
};

/**
 * Import full offline backup from JSON or gzip-compressed JSON.GZ file
 */
export const importFullOfflineBackup = async (
  file: File
): Promise<{ itemsCount: number; sessionsCount: number }> => {
  try {
    const parsed = await parseBackupUploadedFile(file);
    return await applyFullAppDataSnapshot(parsed);
  } catch (err) {
    throw new Error('فشل قراءة ملف النسخة الاحتياطية. يرجى التأكد من اختيار ملف JSON أو JSON.GZ صحيح.');
  }
};

/**
 * Restore directly from a backup file saved on Android device disk (Documents/InventoryApp/)
 */
export const restoreFromDeviceDiskBackupAsync = async (
  fileName: string
): Promise<{ itemsCount: number; sessionsCount: number }> => {
  const res = await readNativeBackupFile(fileName);
  if (!res.success || !res.data) {
    throw new Error(res.error || 'تعذر قراءة ملف النسخة الاحتياطية من القرص.');
  }
  return applyFullAppDataSnapshot(res.data);
};
