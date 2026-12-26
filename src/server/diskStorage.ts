import fs from 'fs';
import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';

export const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data_store');
const CONFIG_FILE = path.join(DEFAULT_DATA_DIR, '.storage_config.json');

export const ITEMS_FILE = path.join(DEFAULT_DATA_DIR, 'items.json');
export const SESSIONS_FILE = path.join(DEFAULT_DATA_DIR, 'sessions.json');
export const DRAFT_FILE = path.join(DEFAULT_DATA_DIR, 'draft.json');
export const MASTER_APP_FILE = path.join(DEFAULT_DATA_DIR, 'InventoryApp_master_data.json');
export const OPERATIONS_LOG_FILE = path.join(DEFAULT_DATA_DIR, 'operations_log.jsonl');
export const PROCESSED_TX_FILE = path.join(DEFAULT_DATA_DIR, 'processed_tx_ids.json');

const MAX_TRACKED_TX_IDS = 20000;
let processedTxCache: Set<string> | null = null;

interface StorageConfig {
  linkedFilePath?: string;
  updatedAt?: string;
}

// Simple serialized write queue to prevent concurrent temp-file collisions
let writeChain: Promise<any> = Promise.resolve();
function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
}

function ensureDataDir() {
  if (!fs.existsSync(DEFAULT_DATA_DIR)) {
    fs.mkdirSync(DEFAULT_DATA_DIR, { recursive: true });
  }
}

/**
 * Strictly confine any user-supplied file path inside DEFAULT_DATA_DIR
 * and enforce .json extension to prevent arbitrary file read/write.
 */
function resolveSafeDataPath(inputPath: string): { valid: boolean; resolved?: string; error?: string } {
  const trimmed = inputPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { valid: false, error: 'مسار الملف غير صالح.' };
  }

  ensureDataDir();
  const baseReal = fs.realpathSync(DEFAULT_DATA_DIR);
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(DEFAULT_DATA_DIR, trimmed);

  if (path.extname(candidate).toLowerCase() !== '.json') {
    return { valid: false, error: 'يُسمح فقط بربط ملفات بصيغة .json داخل مجلد البيانات.' };
  }

  const relative = path.relative(baseReal, candidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return {
      valid: false,
      error: 'لأسباب أمنية، يجب أن يكون الملف داخل مجلد data_store الخاص بالتطبيق.'
    };
  }

  // Prevent hidden config file overwrite
  if (path.basename(candidate) === '.storage_config.json') {
    return { valid: false, error: 'لا يمكن ربط ملف الإعدادات الداخلي للخادم.' };
  }

  // If the file or its parent directory already exists, verify realpath stays within DEFAULT_DATA_DIR
  try {
    if (fs.existsSync(candidate)) {
      const targetReal = fs.realpathSync(candidate);
      const realRel = path.relative(baseReal, targetReal);
      if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
        return { valid: false, error: 'مسار الملف يشير خارج مجلد البيانات المسموح.' };
      }
    } else {
      const parentDir = path.dirname(candidate);
      if (fs.existsSync(parentDir)) {
        const parentReal = fs.realpathSync(parentDir);
        const parentRel = path.relative(baseReal, parentReal);
        if (parentRel.startsWith('..') || path.isAbsolute(parentRel)) {
          return { valid: false, error: 'المجلد المستهدف خارج مجلد البيانات المسموح.' };
        }
      }
    }
  } catch {
    return { valid: false, error: 'تعذر التحقق من أمان مسار الملف المحدد.' };
  }

  return { valid: true, resolved: candidate };
}

function isSameOriginMutation(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser local tools or same-origin requests without Origin header
  try {
    const originUrl = new URL(origin);
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    if (!hostHeader) return false;
    const expectedHost = String(hostHeader).split(',')[0].trim();
    return originUrl.host === expectedHost;
  } catch {
    return false;
  }
}

export function safeReadJson(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, 'utf-8');
    if (!content.trim()) return null;
    return JSON.parse(content);
  } catch (err) {
    console.error(`[DiskStorage] Error reading ${filePath}:`, err);
    return null;
  }
}

export async function safeWriteJson(filePath: string, data: any): Promise<boolean> {
  return withWriteLock(async () => {
    const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    const tempFile = `${filePath}.${uniqueSuffix}.tmp`;
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        await fs.promises.mkdir(dir, { recursive: true });
      }
      const jsonStr = JSON.stringify(data, null, 2);
      await fs.promises.writeFile(tempFile, jsonStr, 'utf-8');
      await fs.promises.rename(tempFile, filePath);
      return true;
    } catch (err) {
      try {
        if (fs.existsSync(tempFile)) {
          await fs.promises.unlink(tempFile);
        }
      } catch {}
      console.error(`[DiskStorage] Error writing ${filePath}:`, err);
      return false;
    }
  });
}

function getProcessedTxSet(): Set<string> {
  if (processedTxCache) return processedTxCache;
  ensureDataDir();
  const raw = safeReadJson(PROCESSED_TX_FILE);
  if (Array.isArray(raw)) {
    processedTxCache = new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0));
  } else {
    processedTxCache = new Set<string>();
  }
  return processedTxCache;
}

async function persistProcessedTxSet(set: Set<string>): Promise<void> {
  while (set.size > MAX_TRACKED_TX_IDS) {
    const oldest = set.values().next().value;
    if (!oldest) break;
    set.delete(oldest);
  }
  await safeWriteJson(PROCESSED_TX_FILE, Array.from(set));
}

async function appendJournalLines(entries: any[]): Promise<void> {
  if (!entries.length) return;
  return withWriteLock(async () => {
    ensureDataDir();
    const lines = entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
    await fs.promises.appendFile(OPERATIONS_LOG_FILE, lines, 'utf-8');
  });
}

export function readJournalEntries(limit = 100): any[] {
  try {
    if (!fs.existsSync(OPERATIONS_LOG_FILE)) return [];
    const text = fs.readFileSync(OPERATIONS_LOG_FILE, 'utf-8');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const max = Math.min(500, Math.max(1, Number(limit) || 100));
    const slice = lines.slice(-max);
    const out: any[] = [];
    for (let i = slice.length - 1; i >= 0; i--) {
      try {
        out.push(JSON.parse(slice[i]));
      } catch {
        // Ignore malformed line
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function getJournalStats(): { exists: boolean; count: number; sizeBytes: number } {
  try {
    if (!fs.existsSync(OPERATIONS_LOG_FILE)) return { exists: false, count: 0, sizeBytes: 0 };
    const st = fs.statSync(OPERATIONS_LOG_FILE);
    const text = fs.readFileSync(OPERATIONS_LOG_FILE, 'utf-8');
    const count = text.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    return { exists: true, count, sizeBytes: st.size };
  } catch {
    return { exists: false, count: 0, sizeBytes: 0 };
  }
}

const isNewerTimestamp = (existingTs?: string, incomingTs?: string): boolean => {
  if (!existingTs || !incomingTs) return false;
  const exMs = Date.parse(existingTs);
  const inMs = Date.parse(incomingTs);
  if (Number.isNaN(exMs) || Number.isNaN(inMs)) return false;
  return exMs > inMs;
};

/**
 * Durable, idempotent batch sync receiver that writes every accepted operation
 * to operations_log.jsonl, updates items.json / sessions.json, and persists
 * processed client_tx_id keys to disk to prevent duplicates even after restarts.
 */
export async function processAndPersistSyncBatch(
  branchId: string,
  operations: any[]
): Promise<{
  results: Array<{
    client_tx_id: string;
    status: 'synced' | 'duplicate' | 'conflict' | 'error';
    branch_id?: string;
    remote_payload?: any;
    reason?: string;
  }>;
  received_at: string;
  persistedCount: number;
}> {
  ensureDataDir();
  const safeBranch = (typeof branchId === 'string' && branchId.trim() ? branchId.trim() : 'branch_main').slice(0, 64);
  const receivedAt = new Date().toISOString();
  const processedSet = getProcessedTxSet();

  const itemsList: any[] = Array.isArray(safeReadJson(ITEMS_FILE)) ? safeReadJson(ITEMS_FILE) : [];
  const sessionsList: any[] = Array.isArray(safeReadJson(SESSIONS_FILE)) ? safeReadJson(SESSIONS_FILE) : [];

  let itemsDirty = false;
  let sessionsDirty = false;
  let txSetDirty = false;
  const journalToAppend: any[] = [];
  const results: Array<{
    client_tx_id: string;
    status: 'synced' | 'duplicate' | 'conflict' | 'error';
    branch_id?: string;
    remote_payload?: any;
    reason?: string;
  }> = [];

  for (const op of operations.slice(0, 200)) {
    const txId = typeof op?.client_tx_id === 'string' ? op.client_tx_id.trim().slice(0, 140) : '';
    if (!txId) {
      results.push({ client_tx_id: '', status: 'error', reason: 'missing client_tx_id' });
      continue;
    }

    if (processedSet.has(txId)) {
      results.push({ client_tx_id: txId, status: 'duplicate', branch_id: safeBranch });
      continue;
    }

    const entityType = typeof op?.entity_type === 'string' ? op.entity_type : 'unknown';
    const operation = typeof op?.operation === 'string' ? op.operation : 'upsert';
    const entityId = typeof op?.entity_id === 'string' ? op.entity_id : '';
    const payload = op?.payload;
    const opBranch = typeof op?.branch_id === 'string' && op.branch_id.trim() ? op.branch_id.trim().slice(0, 64) : safeBranch;
    const opTimestamp = typeof op?.updated_at === 'string' ? op.updated_at : receivedAt;

    // Apply state changes safely to server disk with conflict detection
    let hadConflict = false;
    let conflictRemote: any = undefined;

    if (entityType === 'item') {
      if (operation === 'upsert' && payload && typeof payload === 'object' && payload.id) {
        const idx = itemsList.findIndex((x) => x?.id === payload.id);
        if (idx >= 0) {
          const existing = itemsList[idx];
          if (existing?.client_tx_id !== txId && isNewerTimestamp(existing?.updated_at, payload.updated_at)) {
            hadConflict = true;
            conflictRemote = existing;
          } else {
            itemsList[idx] = { ...payload, branch_id: opBranch, sync_status: 'synced', updated_at: opTimestamp };
            itemsDirty = true;
          }
        } else {
          itemsList.unshift({ ...payload, branch_id: opBranch, sync_status: 'synced', updated_at: opTimestamp });
          itemsDirty = true;
        }
      } else if (operation === 'batch_upsert' && Array.isArray(payload)) {
        for (const row of payload) {
          if (!row || typeof row !== 'object' || !row.id) continue;
          const idx = itemsList.findIndex((x) => x?.id === row.id);
          if (idx >= 0) {
            if (itemsList[idx]?.client_tx_id !== row.client_tx_id && isNewerTimestamp(itemsList[idx]?.updated_at, row.updated_at)) {
              hadConflict = true;
              conflictRemote = itemsList[idx];
              continue;
            }
            itemsList[idx] = { ...row, branch_id: opBranch, sync_status: 'synced', updated_at: row.updated_at || opTimestamp };
          } else {
            itemsList.unshift({ ...row, branch_id: opBranch, sync_status: 'synced', updated_at: row.updated_at || opTimestamp });
          }
          itemsDirty = true;
        }
      } else if (operation === 'delete' && entityId) {
        const before = itemsList.length;
        const filtered = itemsList.filter((x) => x?.id !== entityId);
        if (filtered.length !== before) {
          itemsList.length = 0;
          itemsList.push(...filtered);
          itemsDirty = true;
        }
      } else if (operation === 'batch_delete' && Array.isArray(payload)) {
        const delSet = new Set(payload.filter((x: any) => typeof x === 'string'));
        const before = itemsList.length;
        const filtered = itemsList.filter((x) => !delSet.has(x?.id));
        if (filtered.length !== before) {
          itemsList.length = 0;
          itemsList.push(...filtered);
          itemsDirty = true;
        }
      }
    } else if (entityType === 'session') {
      if (operation === 'upsert' && payload && typeof payload === 'object' && payload.id) {
        const idx = sessionsList.findIndex((x) => x?.id === payload.id);
        if (idx >= 0) {
          const existing = sessionsList[idx];
          if (existing?.client_tx_id !== txId && isNewerTimestamp(existing?.updated_at, payload.updated_at)) {
            hadConflict = true;
            conflictRemote = existing;
          } else {
            sessionsList[idx] = { ...payload, branch_id: opBranch, sync_status: 'synced', updated_at: opTimestamp };
            sessionsDirty = true;
          }
        } else {
          sessionsList.unshift({ ...payload, branch_id: opBranch, sync_status: 'synced', updated_at: opTimestamp });
          sessionsDirty = true;
        }
      } else if (operation === 'delete' && entityId) {
        const before = sessionsList.length;
        const filtered = sessionsList.filter((x) => x?.id !== entityId);
        if (filtered.length !== before) {
          sessionsList.length = 0;
          sessionsList.push(...filtered);
          sessionsDirty = true;
        }
      } else if (operation === 'batch_delete' && Array.isArray(payload)) {
        const delSet = new Set(payload.filter((x: any) => typeof x === 'string'));
        const before = sessionsList.length;
        const filtered = sessionsList.filter((x) => !delSet.has(x?.id));
        if (filtered.length !== before) {
          sessionsList.length = 0;
          sessionsList.push(...filtered);
          sessionsDirty = true;
        }
      }
    }

    if (hadConflict && conflictRemote) {
      journalToAppend.push({
        client_tx_id: txId,
        branch_id: opBranch,
        entity_type: entityType,
        entity_id: entityId,
        operation,
        status: 'conflict',
        received_at: receivedAt,
        reason: 'server_record_is_newer'
      });
      results.push({
        client_tx_id: txId,
        status: 'conflict',
        branch_id: opBranch,
        remote_payload: conflictRemote,
        reason: 'توجد نسخة أحدث على الخادم — تم تسجيل التعارض دون مسح بيانات الجهاز.'
      });
      continue;
    }

    journalToAppend.push({
      client_tx_id: txId,
      branch_id: opBranch,
      entity_type: entityType,
      entity_id: entityId,
      operation,
      payload,
      status: 'synced',
      received_at: receivedAt
    });
    processedSet.add(txId);
    txSetDirty = true;
    results.push({ client_tx_id: txId, status: 'synced', branch_id: opBranch });
  }

  if (itemsDirty) await safeWriteJson(ITEMS_FILE, itemsList);
  if (sessionsDirty) await safeWriteJson(SESSIONS_FILE, sessionsList);
  if (journalToAppend.length > 0) await appendJournalLines(journalToAppend);
  if (txSetDirty) await persistProcessedTxSet(processedSet);
  if (itemsDirty || sessionsDirty) debouncedSyncMasterAppFile();

  return {
    results,
    received_at: receivedAt,
    persistedCount: journalToAppend.length
  };
}

export function getStorageConfig(): StorageConfig {
  ensureDataDir();
  const cfg = safeReadJson(CONFIG_FILE);
  if (cfg && typeof cfg === 'object') {
    return cfg as StorageConfig;
  }
  return {};
}

export async function setLinkedDiskFilePath(
  customPath: string | null
): Promise<{ success: boolean; resolvedPath?: string; error?: string }> {
  ensureDataDir();
  try {
    if (!customPath || !customPath.trim()) {
      await safeWriteJson(CONFIG_FILE, { linkedFilePath: '', updatedAt: new Date().toISOString() });
      return { success: true, resolvedPath: MASTER_APP_FILE };
    }

    const checked = resolveSafeDataPath(customPath);
    if (!checked.valid || !checked.resolved) {
      return { success: false, error: checked.error || 'مسار الملف غير صالح' };
    }
    const resolved = checked.resolved;

    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
    }

    await safeWriteJson(CONFIG_FILE, {
      linkedFilePath: resolved,
      updatedAt: new Date().toISOString()
    });

    if (fs.existsSync(resolved)) {
      const existing = safeReadJson(resolved);
      if (existing && typeof existing === 'object') {
        if (Array.isArray(existing.items)) await safeWriteJson(ITEMS_FILE, existing.items);
        if (Array.isArray(existing.sessions)) await safeWriteJson(SESSIONS_FILE, existing.sessions);
        const incomingDraft = existing.draft !== undefined ? existing.draft : existing.activeDraft;
        if (incomingDraft !== undefined) await safeWriteJson(DRAFT_FILE, incomingDraft);
        await syncMasterAppFileNow(
          existing.extra && typeof existing.extra === 'object' ? existing.extra : undefined
        );
      }
    } else {
      await syncMasterAppFileNow();
    }

    return { success: true, resolvedPath: resolved };
  } catch (err: any) {
    return { success: false, error: err?.message || 'تعذر ربط مسار الملف المحدد' };
  }
}

export function getActiveMasterFilePath(): string {
  const cfg = getStorageConfig();
  if (cfg.linkedFilePath && cfg.linkedFilePath.trim()) {
    const checked = resolveSafeDataPath(cfg.linkedFilePath);
    if (checked.valid && checked.resolved) {
      return checked.resolved;
    }
  }
  return MASTER_APP_FILE;
}

let masterSyncTimer: NodeJS.Timeout | null = null;

export async function syncMasterAppFileNow(extraPayload?: Record<string, any>): Promise<boolean> {
  try {
    ensureDataDir();
    const items = safeReadJson(ITEMS_FILE) || [];
    const sessions = safeReadJson(SESSIONS_FILE) || [];
    const draft = safeReadJson(DRAFT_FILE) || null;
    const prevMaster = safeReadJson(MASTER_APP_FILE);

    const masterData = {
      appName: 'نظام إدارة وجرد الأصناف',
      folder: DEFAULT_DATA_DIR,
      linkedFilePath: getActiveMasterFilePath(),
      autoSavedAt: new Date().toISOString(),
      summary: {
        totalItems: Array.isArray(items) ? items.length : 0,
        totalSessions: Array.isArray(sessions) ? sessions.length : 0,
        hasActiveDraft: !!draft
      },
      items,
      sessions,
      draft,
      extra: extraPayload || (prevMaster && prevMaster.extra ? prevMaster.extra : undefined)
    };

    const ok1 = await safeWriteJson(MASTER_APP_FILE, masterData);
    const activeTarget = getActiveMasterFilePath();
    if (activeTarget !== MASTER_APP_FILE) {
      const ok2 = await safeWriteJson(activeTarget, masterData);
      return ok1 && ok2;
    }
    return ok1;
  } catch (err) {
    console.error('[DiskStorage] Error syncing master app file:', err);
    return false;
  }
}

export function debouncedSyncMasterAppFile() {
  if (masterSyncTimer) clearTimeout(masterSyncTimer);
  masterSyncTimer = setTimeout(() => {
    syncMasterAppFileNow().catch(() => {});
  }, 500);
}

export function getDiskStorageStatus() {
  ensureDataDir();
  const activeMasterPath = getActiveMasterFilePath();
  const items = safeReadJson(ITEMS_FILE);
  const sessions = safeReadJson(SESSIONS_FILE);
  const draft = safeReadJson(DRAFT_FILE);

  let masterStats: { exists: boolean; sizeBytes: number; updatedAt?: string } = {
    exists: false,
    sizeBytes: 0
  };

  try {
    if (fs.existsSync(activeMasterPath)) {
      const st = fs.statSync(activeMasterPath);
      masterStats = {
        exists: true,
        sizeBytes: st.size,
        updatedAt: st.mtime.toISOString()
      };
    }
  } catch (_) {}

  return {
    success: true,
    storageType: 'Physical Disk File Storage (Node.js / Local File)',
    dataDirectory: DEFAULT_DATA_DIR,
    activeMasterFile: activeMasterPath,
    isCustomLinkedFile: activeMasterPath !== MASTER_APP_FILE,
    masterStats,
    files: {
      items: {
        path: ITEMS_FILE,
        exists: fs.existsSync(ITEMS_FILE),
        count: Array.isArray(items) ? items.length : 0
      },
      sessions: {
        path: SESSIONS_FILE,
        exists: fs.existsSync(SESSIONS_FILE),
        count: Array.isArray(sessions) ? sessions.length : 0
      },
      draft: {
        path: DRAFT_FILE,
        exists: fs.existsSync(DRAFT_FILE),
        hasActiveDraft: !!draft
      },
      operationsLog: {
        path: OPERATIONS_LOG_FILE,
        ...getJournalStats()
      },
      processedTxIndex: {
        path: PROCESSED_TX_FILE,
        count: getProcessedTxSet().size
      }
    }
  };
}

function sendJson(res: ServerResponse, statusCode: number, data: any) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function readRequestBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    if ((req as any).body !== undefined) {
      resolve((req as any).body);
      return;
    }
    const MAX_BYTES = 15 * 1024 * 1024; // 15 MB safety limit
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        reject(new Error('حجم البيانات المرسلة يتجاوز الحد المسموح (15 ميجابايت)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const body = Buffer.concat(chunks).toString('utf-8');
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * Universal HTTP middleware for /api/storage/* compatible with both Vite dev server and Express
 */
export async function handleStorageApiMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next?: () => void
): Promise<boolean> {
  const url = (req.url || '').split('?')[0];
  if (!url.startsWith('/api/storage/')) {
    if (next) next();
    return false;
  }

  ensureDataDir();

  // Reject cross-origin mutating requests (CSRF mitigation)
  if (req.method !== 'GET' && !isSameOriginMutation(req)) {
    sendJson(res, 403, { success: false, error: 'طلب غير مسموح من مصدر خارجي.' });
    return true;
  }

  try {
    if (req.method === 'GET' && url === '/api/storage/all') {
      const activeMasterPath = getActiveMasterFilePath();
      let items = safeReadJson(ITEMS_FILE);
      let sessions = safeReadJson(SESSIONS_FILE);
      let draft = safeReadJson(DRAFT_FILE);
      let extra: any = null;

      if (fs.existsSync(activeMasterPath)) {
        const master = safeReadJson(activeMasterPath);
        if (master && typeof master === 'object') {
          if (!Array.isArray(items) && Array.isArray(master.items)) items = master.items;
          if (!Array.isArray(sessions) && Array.isArray(master.sessions)) sessions = master.sessions;
          if (!draft && (master.draft || master.activeDraft)) draft = master.draft || master.activeDraft;
          if (master.extra) extra = master.extra;
        }
      }

      sendJson(res, 200, {
        success: true,
        dataDir: DEFAULT_DATA_DIR,
        activeMasterFile: activeMasterPath,
        items: Array.isArray(items) ? items : null,
        sessions: Array.isArray(sessions) ? sessions : null,
        draft: draft || null,
        extra
      });
      return true;
    }

    if (req.method === 'GET' && url === '/api/storage/info') {
      sendJson(res, 200, getDiskStorageStatus());
      return true;
    }

    if (req.method === 'GET' && url === '/api/storage/journal') {
      const queryPart = (req.url || '').split('?')[1] || '';
      const params = new URLSearchParams(queryPart);
      const limit = Number(params.get('limit') || '100');
      sendJson(res, 200, {
        success: true,
        file: OPERATIONS_LOG_FILE,
        stats: getJournalStats(),
        entries: readJournalEntries(limit)
      });
      return true;
    }

    if (req.method === 'GET' && url === '/api/storage/download-master') {
      await syncMasterAppFileNow();
      const activePath = getActiveMasterFilePath();
      const content = fs.existsSync(activePath)
        ? fs.readFileSync(activePath, 'utf-8')
        : JSON.stringify({ items: [], sessions: [], draft: null }, null, 2);

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="InventoryApp_master_data.json"');
      res.end(content);
      return true;
    }

    if (req.method === 'POST' && url === '/api/storage/items') {
      const body = await readRequestBody(req);
      const { items } = body || {};
      if (!Array.isArray(items)) {
        sendJson(res, 400, { success: false, error: 'بيانات الأصناف غير صالحة' });
        return true;
      }
      const saved = await safeWriteJson(ITEMS_FILE, items);
      debouncedSyncMasterAppFile();
      sendJson(res, 200, { success: saved, count: items.length, file: ITEMS_FILE, masterFile: getActiveMasterFilePath() });
      return true;
    }

    if (req.method === 'POST' && url === '/api/storage/sessions') {
      const body = await readRequestBody(req);
      const { sessions } = body || {};
      if (!Array.isArray(sessions)) {
        sendJson(res, 400, { success: false, error: 'بيانات الجلسات غير صالحة' });
        return true;
      }
      const saved = await safeWriteJson(SESSIONS_FILE, sessions);
      debouncedSyncMasterAppFile();
      sendJson(res, 200, { success: saved, count: sessions.length, file: SESSIONS_FILE, masterFile: getActiveMasterFilePath() });
      return true;
    }

    if (req.method === 'POST' && url === '/api/storage/draft') {
      const body = await readRequestBody(req);
      const { draft } = body || {};
      if (draft !== null && draft !== undefined && typeof draft !== 'object') {
        sendJson(res, 400, { success: false, error: 'بيانات مسودة الجرد غير صالحة' });
        return true;
      }
      const saved = await safeWriteJson(DRAFT_FILE, draft || null);
      debouncedSyncMasterAppFile();
      sendJson(res, 200, { success: saved, file: DRAFT_FILE, masterFile: getActiveMasterFilePath() });
      return true;
    }

    if (req.method === 'POST' && url === '/api/storage/master') {
      const body = await readRequestBody(req);
      const { items, sessions, draft, extra } = body || {};
      if (items !== undefined && !Array.isArray(items)) {
        sendJson(res, 400, { success: false, error: 'بيانات الأصناف غير صالحة' });
        return true;
      }
      if (sessions !== undefined && !Array.isArray(sessions)) {
        sendJson(res, 400, { success: false, error: 'بيانات الجلسات غير صالحة' });
        return true;
      }
      if (extra !== undefined && extra !== null && (typeof extra !== 'object' || Array.isArray(extra))) {
        sendJson(res, 400, { success: false, error: 'بيانات الإعدادات الإضافية غير صالحة' });
        return true;
      }
      if (Array.isArray(items)) await safeWriteJson(ITEMS_FILE, items);
      if (Array.isArray(sessions)) await safeWriteJson(SESSIONS_FILE, sessions);
      if (draft !== undefined) await safeWriteJson(DRAFT_FILE, draft || null);
      const synced = await syncMasterAppFileNow(extra);
      sendJson(res, 200, {
        success: synced,
        activeMasterFile: getActiveMasterFilePath(),
        status: getDiskStorageStatus()
      });
      return true;
    }

    if (req.method === 'POST' && url === '/api/storage/link-file') {
      const body = await readRequestBody(req);
      const { filePath } = body || {};
      if (filePath !== undefined && filePath !== null && typeof filePath !== 'string') {
        sendJson(res, 400, { success: false, error: 'مسار الملف غير صالح' });
        return true;
      }
      const result = await setLinkedDiskFilePath(filePath || '');
      if (!result.success) {
        sendJson(res, 400, result);
      } else {
        sendJson(res, 200, {
          ...result,
          status: getDiskStorageStatus()
        });
      }
      return true;
    }

    sendJson(res, 404, { success: false, error: 'مسار التخزين غير موجود' });
    return true;
  } catch (err: any) {
    console.error('[DiskStorage] Middleware error:', err);
    sendJson(res, 500, { success: false, error: err?.message || 'خطأ في تخزين الملف المحلي' });
    return true;
  }
}
