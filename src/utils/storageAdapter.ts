import localforage from 'localforage';
import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import {
  Item,
  AuditSession,
  OutboxQueueEntry,
  SyncConflictRecord,
  SyncStatus
} from '../types';
import { ensureSyncMetadata, sanitizeBranchId } from './syncConfig';

export const SQLITE_DB_NAME = 'rama_inventory_offline';

const WEB_KEYS = {
  ITEMS: 'inventory_app_items_v2',
  SESSIONS: 'inventory_app_audit_sessions_v2',
  DRAFT: 'inventory_app_active_draft_session_v2',
  OUTBOX: 'rama_outbox_queue_v1',
  CONFLICTS: 'rama_sync_conflicts_v1',
  META_PREFIX: 'rama_meta_v1_'
};

export interface StorageStats {
  driver: 'sqlite' | 'indexeddb';
  dbName: string;
  itemsCount: number;
  sessionsCount: number;
  pendingCount: number;
  syncedCount: number;
  conflictCount: number;
  lastError?: string | null;
}

export interface StorageAdapter {
  readonly driverName: 'sqlite' | 'indexeddb';
  init(): Promise<void>;
  getItems(): Promise<Item[] | null>;
  saveItems(items: Item[]): Promise<void>;
  upsertItem(item: Item): Promise<void>;
  deleteItems(ids: string[]): Promise<void>;
  getSessions(): Promise<AuditSession[] | null>;
  saveSessions(sessions: AuditSession[]): Promise<void>;
  upsertSession(session: AuditSession): Promise<void>;
  deleteSessions(ids: string[]): Promise<void>;
  getActiveDraft(): Promise<AuditSession | null>;
  saveActiveDraft(draft: AuditSession | null): Promise<void>;
  getOutboxQueue(): Promise<OutboxQueueEntry[]>;
  enqueueOutbox(entry: OutboxQueueEntry): Promise<void>;
  updateOutboxEntry(entry: OutboxQueueEntry): Promise<void>;
  removeOutboxEntries(txIds: string[]): Promise<void>;
  clearSyncedOutbox(): Promise<number>;
  getConflicts(): Promise<SyncConflictRecord[]>;
  saveConflict(conflict: SyncConflictRecord): Promise<void>;
  updateConflictStatus(
    conflictId: string,
    status: SyncConflictRecord['status'],
    resolvedAt: string
  ): Promise<void>;
  setMeta(key: string, value: string): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  clearCachePreservingPending(): Promise<void>;
  getStats(): Promise<StorageStats>;
}

const parseJsonSafe = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

// ============================================================================
// 1. Safe Browser Preview Fallback Adapter (IndexedDB via localforage)
// ============================================================================
class IndexedDbStorageAdapter implements StorageAdapter {
  readonly driverName = 'indexeddb' as const;
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    localforage.config({
      name: 'OfflineInventorySystem',
      storeName: 'inventory_store',
      description: 'Offline-first local fallback database for browser preview'
    });
    this.initialized = true;
  }

  async getItems(): Promise<Item[] | null> {
    await this.init();
    try {
      const stored = await localforage.getItem<Item[]>(WEB_KEYS.ITEMS);
      if (Array.isArray(stored)) {
        return stored.map((it) => ensureSyncMetadata(it, 'synced'));
      }
    } catch {}
    try {
      const raw = localStorage.getItem(WEB_KEYS.ITEMS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map((it) => ensureSyncMetadata(it, 'synced'));
      }
    } catch {}
    return null;
  }

  async saveItems(items: Item[]): Promise<void> {
    await this.init();
    const normalized = items.map((it) => ensureSyncMetadata(it, 'synced'));
    try {
      await localforage.setItem(WEB_KEYS.ITEMS, normalized);
    } catch (err) {
      console.warn('[StorageAdapter:IDB] saveItems error:', err);
    }
    try {
      if (normalized.length <= 1000) {
        localStorage.setItem(WEB_KEYS.ITEMS, JSON.stringify(normalized));
      } else {
        localStorage.removeItem(WEB_KEYS.ITEMS);
      }
    } catch {}
  }

  async upsertItem(item: Item): Promise<void> {
    const current = (await this.getItems()) || [];
    const idx = current.findIndex((i) => i.id === item.id);
    const normalized = ensureSyncMetadata(item, 'pending');
    if (idx >= 0) {
      current[idx] = normalized;
    } else {
      current.unshift(normalized);
    }
    await this.saveItems(current);
  }

  async deleteItems(ids: string[]): Promise<void> {
    const set = new Set(ids);
    const current = (await this.getItems()) || [];
    await this.saveItems(current.filter((i) => !set.has(i.id)));
  }

  async getSessions(): Promise<AuditSession[] | null> {
    await this.init();
    try {
      const stored = await localforage.getItem<AuditSession[]>(WEB_KEYS.SESSIONS);
      if (Array.isArray(stored)) {
        return stored.map((s) => ensureSyncMetadata(s, 'synced'));
      }
    } catch {}
    try {
      const raw = localStorage.getItem(WEB_KEYS.SESSIONS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map((s) => ensureSyncMetadata(s, 'synced'));
      }
    } catch {}
    return null;
  }

  async saveSessions(sessions: AuditSession[]): Promise<void> {
    await this.init();
    const normalized = sessions.map((s) => ensureSyncMetadata(s, 'synced'));
    try {
      await localforage.setItem(WEB_KEYS.SESSIONS, normalized);
    } catch (err) {
      console.warn('[StorageAdapter:IDB] saveSessions error:', err);
    }
    try {
      localStorage.setItem(WEB_KEYS.SESSIONS, JSON.stringify(normalized));
    } catch {}
  }

  async upsertSession(session: AuditSession): Promise<void> {
    const current = (await this.getSessions()) || [];
    const idx = current.findIndex((s) => s.id === session.id);
    const normalized = ensureSyncMetadata(session, 'pending');
    if (idx >= 0) {
      current[idx] = normalized;
    } else {
      current.unshift(normalized);
    }
    await this.saveSessions(current);
  }

  async deleteSessions(ids: string[]): Promise<void> {
    const set = new Set(ids);
    const current = (await this.getSessions()) || [];
    await this.saveSessions(current.filter((s) => !set.has(s.id)));
  }

  async getActiveDraft(): Promise<AuditSession | null> {
    await this.init();
    try {
      const stored = await localforage.getItem<AuditSession>(WEB_KEYS.DRAFT);
      if (stored && typeof stored === 'object' && stored.id) {
        return ensureSyncMetadata(stored, 'pending');
      }
    } catch {}
    try {
      const raw = localStorage.getItem(WEB_KEYS.DRAFT);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.id) {
          return ensureSyncMetadata(parsed, 'pending');
        }
      }
    } catch {}
    return null;
  }

  async saveActiveDraft(draft: AuditSession | null): Promise<void> {
    await this.init();
    try {
      if (draft) {
        const normalized = ensureSyncMetadata(draft, 'pending');
        await localforage.setItem(WEB_KEYS.DRAFT, normalized);
        localStorage.setItem(WEB_KEYS.DRAFT, JSON.stringify(normalized));
      } else {
        await localforage.removeItem(WEB_KEYS.DRAFT);
        localStorage.removeItem(WEB_KEYS.DRAFT);
      }
    } catch {}
  }

  async getOutboxQueue(): Promise<OutboxQueueEntry[]> {
    await this.init();
    try {
      const stored = await localforage.getItem<OutboxQueueEntry[]>(WEB_KEYS.OUTBOX);
      if (Array.isArray(stored)) {
        return [...stored].sort((a, b) => a.created_at.localeCompare(b.created_at));
      }
    } catch {}
    try {
      const raw = localStorage.getItem(WEB_KEYS.OUTBOX);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.sort((a: OutboxQueueEntry, b: OutboxQueueEntry) =>
            a.created_at.localeCompare(b.created_at)
          );
        }
      }
    } catch {}
    return [];
  }

  private async saveOutboxQueue(entries: OutboxQueueEntry[]): Promise<void> {
    await this.init();
    try {
      await localforage.setItem(WEB_KEYS.OUTBOX, entries);
    } catch {}
    try {
      if (entries.length <= 500) {
        localStorage.setItem(WEB_KEYS.OUTBOX, JSON.stringify(entries));
      }
    } catch {}
  }

  async enqueueOutbox(entry: OutboxQueueEntry): Promise<void> {
    const queue = await this.getOutboxQueue();
    const existingIdx = queue.findIndex((e) => e.client_tx_id === entry.client_tx_id);
    if (existingIdx >= 0) {
      queue[existingIdx] = entry;
    } else {
      queue.push(entry);
    }
    await this.saveOutboxQueue(queue);
  }

  async updateOutboxEntry(entry: OutboxQueueEntry): Promise<void> {
    const queue = await this.getOutboxQueue();
    const idx = queue.findIndex((e) => e.client_tx_id === entry.client_tx_id);
    if (idx >= 0) {
      queue[idx] = entry;
      await this.saveOutboxQueue(queue);
    }
  }

  async removeOutboxEntries(txIds: string[]): Promise<void> {
    if (txIds.length === 0) return;
    const set = new Set(txIds);
    const queue = await this.getOutboxQueue();
    await this.saveOutboxQueue(queue.filter((e) => !set.has(e.client_tx_id)));
  }

  async clearSyncedOutbox(): Promise<number> {
    const queue = await this.getOutboxQueue();
    const kept = queue.filter((e) => e.sync_status !== 'synced');
    const removed = queue.length - kept.length;
    if (removed > 0) await this.saveOutboxQueue(kept);
    return removed;
  }

  async getConflicts(): Promise<SyncConflictRecord[]> {
    await this.init();
    try {
      const stored = await localforage.getItem<SyncConflictRecord[]>(WEB_KEYS.CONFLICTS);
      if (Array.isArray(stored)) {
        return [...stored].sort((a, b) => b.created_at.localeCompare(a.created_at));
      }
    } catch {}
    return [];
  }

  private async persistConflicts(conflicts: SyncConflictRecord[]): Promise<void> {
    await this.init();
    try {
      await localforage.setItem(WEB_KEYS.CONFLICTS, conflicts);
    } catch {}
  }

  async saveConflict(conflict: SyncConflictRecord): Promise<void> {
    const list = await this.getConflicts();
    const idx = list.findIndex((c) => c.id === conflict.id || c.client_tx_id === conflict.client_tx_id);
    if (idx >= 0) {
      list[idx] = conflict;
    } else {
      list.unshift(conflict);
    }
    await this.persistConflicts(list);
  }

  async updateConflictStatus(
    conflictId: string,
    status: SyncConflictRecord['status'],
    resolvedAt: string
  ): Promise<void> {
    const list = await this.getConflicts();
    const next = list.map((c) =>
      c.id === conflictId ? { ...c, status, resolved_at: resolvedAt } : c
    );
    await this.persistConflicts(next);
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.init();
    try {
      await localforage.setItem(`${WEB_KEYS.META_PREFIX}${key}`, value);
    } catch {}
    try {
      localStorage.setItem(`${WEB_KEYS.META_PREFIX}${key}`, value);
    } catch {}
  }

  async getMeta(key: string): Promise<string | null> {
    await this.init();
    try {
      const val = await localforage.getItem<string>(`${WEB_KEYS.META_PREFIX}${key}`);
      if (typeof val === 'string') return val;
    } catch {}
    try {
      return localStorage.getItem(`${WEB_KEYS.META_PREFIX}${key}`);
    } catch {
      return null;
    }
  }

  async clearCachePreservingPending(): Promise<void> {
    await this.init();
    const items = (await this.getItems()) || [];
    const pendingItems = items.filter((i) => i.sync_status === 'pending' || i.sync_status === 'conflict');
    const sessions = (await this.getSessions()) || [];
    const pendingSessions = sessions.filter(
      (s) => s.sync_status === 'pending' || s.sync_status === 'conflict'
    );
    if (pendingItems.length > 0) {
      await this.saveItems(pendingItems);
    } else {
      await localforage.removeItem(WEB_KEYS.ITEMS);
      localStorage.removeItem(WEB_KEYS.ITEMS);
    }
    if (pendingSessions.length > 0) {
      await this.saveSessions(pendingSessions);
    } else {
      await localforage.removeItem(WEB_KEYS.SESSIONS);
      localStorage.removeItem(WEB_KEYS.SESSIONS);
    }
  }

  async getStats(): Promise<StorageStats> {
    const [items, sessions, outbox, conflicts] = await Promise.all([
      this.getItems(),
      this.getSessions(),
      this.getOutboxQueue(),
      this.getConflicts()
    ]);
    return {
      driver: 'indexeddb',
      dbName: 'OfflineInventorySystem (IndexedDB)',
      itemsCount: items?.length || 0,
      sessionsCount: sessions?.length || 0,
      pendingCount: outbox.filter((e) => e.sync_status === 'pending').length,
      syncedCount: outbox.filter((e) => e.sync_status === 'synced').length,
      conflictCount: conflicts.filter((c) => c.status === 'open').length
    };
  }
}

// ============================================================================
// 2. Native Android / iOS SQLite Storage Adapter (@capacitor-community/sqlite)
// ============================================================================
class SqliteStorageAdapter implements StorageAdapter {
  readonly driverName = 'sqlite' as const;
  private sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const retCC = await this.sqlite.checkConnectionsConsistency();
      const isConn = (await this.sqlite.isConnection(SQLITE_DB_NAME, false)).result;
      if (retCC.result && isConn) {
        this.db = await this.sqlite.retrieveConnection(SQLITE_DB_NAME, false);
      } else {
        this.db = await this.sqlite.createConnection(
          SQLITE_DB_NAME,
          false,
          'no-encryption',
          1,
          false
        );
      }

      await this.db.open();

      const schema = `
        CREATE TABLE IF NOT EXISTS items (
          id TEXT PRIMARY KEY NOT NULL,
          code TEXT,
          barcode TEXT,
          branch_id TEXT,
          client_tx_id TEXT,
          sync_status TEXT DEFAULT 'synced',
          updated_at TEXT,
          data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_items_code ON items(code);
        CREATE INDEX IF NOT EXISTS idx_items_barcode ON items(barcode);
        CREATE INDEX IF NOT EXISTS idx_items_sync ON items(sync_status);
        CREATE INDEX IF NOT EXISTS idx_items_branch ON items(branch_id);

        CREATE TABLE IF NOT EXISTS audit_sessions (
          id TEXT PRIMARY KEY NOT NULL,
          status TEXT,
          branch_id TEXT,
          client_tx_id TEXT,
          sync_status TEXT DEFAULT 'synced',
          updated_at TEXT,
          data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_sync ON audit_sessions(sync_status);
        CREATE INDEX IF NOT EXISTS idx_sessions_branch ON audit_sessions(branch_id);

        CREATE TABLE IF NOT EXISTS outbox_queue (
          client_tx_id TEXT PRIMARY KEY NOT NULL,
          branch_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          operation TEXT NOT NULL,
          payload TEXT NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'pending',
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox_queue(sync_status, created_at);

        CREATE TABLE IF NOT EXISTS sync_conflicts (
          id TEXT PRIMARY KEY NOT NULL,
          client_tx_id TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          local_payload TEXT NOT NULL,
          remote_payload TEXT,
          reason TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          created_at TEXT NOT NULL,
          resolved_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_conflicts_status ON sync_conflicts(status);

        CREATE TABLE IF NOT EXISTS kv_store (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT,
          updated_at TEXT NOT NULL
        );
      `;
      await this.db.execute(schema);
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      this.db = null;
      throw err;
    }
  }

  private async ensureDb(): Promise<SQLiteDBConnection> {
    await this.init();
    if (!this.db) throw new Error('تعذر فتح قاعدة بيانات SQLite المحلية');
    return this.db;
  }

  async getItems(): Promise<Item[] | null> {
    const db = await this.ensureDb();
    const res = await db.query('SELECT data, branch_id, client_tx_id, sync_status, updated_at FROM items ORDER BY rowid DESC');
    const initialized = await this.getMeta('items_initialized');
    if (!res.values || res.values.length === 0) {
      return initialized === 'true' ? [] : null;
    }
    return res.values.map((row: any) => {
      const parsed = parseJsonSafe<Item>(row.data, {} as Item);
      return ensureSyncMetadata({
        ...parsed,
        branch_id: row.branch_id || parsed.branch_id,
        client_tx_id: row.client_tx_id || parsed.client_tx_id,
        sync_status: (row.sync_status as SyncStatus) || parsed.sync_status || 'synced',
        updated_at: row.updated_at || parsed.updated_at
      });
    });
  }

  async saveItems(items: Item[]): Promise<void> {
    const db = await this.ensureDb();
    const set: Array<{ statement: string; values: any[] }> = [
      { statement: 'DELETE FROM items', values: [] }
    ];
    for (const raw of items) {
      const item = ensureSyncMetadata(raw, 'synced');
      set.push({
        statement:
          'INSERT OR REPLACE INTO items (id, code, barcode, branch_id, client_tx_id, sync_status, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        values: [
          String(item.id),
          String(item.code || ''),
          String(item.barcode || ''),
          sanitizeBranchId(item.branch_id),
          String(item.client_tx_id || ''),
          item.sync_status || 'synced',
          item.updated_at || new Date().toISOString(),
          JSON.stringify(item)
        ]
      });
    }
    set.push({
      statement: 'INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)',
      values: ['items_initialized', 'true', new Date().toISOString()]
    });
    await db.executeSet(set, true);
  }

  async upsertItem(raw: Item): Promise<void> {
    const db = await this.ensureDb();
    const item = ensureSyncMetadata(raw, 'pending');
    await db.run(
      'INSERT OR REPLACE INTO items (id, code, barcode, branch_id, client_tx_id, sync_status, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        String(item.id),
        String(item.code || ''),
        String(item.barcode || ''),
        sanitizeBranchId(item.branch_id),
        String(item.client_tx_id || ''),
        item.sync_status || 'pending',
        item.updated_at || new Date().toISOString(),
        JSON.stringify(item)
      ]
    );
    await this.setMeta('items_initialized', 'true');
  }

  async deleteItems(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.ensureDb();
    const set = ids.map((id) => ({
      statement: 'DELETE FROM items WHERE id = ?',
      values: [String(id)]
    }));
    await db.executeSet(set, true);
  }

  async getSessions(): Promise<AuditSession[] | null> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT data, branch_id, client_tx_id, sync_status, updated_at FROM audit_sessions ORDER BY updated_at DESC'
    );
    if (!res.values || res.values.length === 0) return null;
    return res.values.map((row: any) => {
      const parsed = parseJsonSafe<AuditSession>(row.data, {} as AuditSession);
      return ensureSyncMetadata({
        ...parsed,
        branch_id: row.branch_id || parsed.branch_id,
        client_tx_id: row.client_tx_id || parsed.client_tx_id,
        sync_status: (row.sync_status as SyncStatus) || parsed.sync_status || 'synced',
        updated_at: row.updated_at || parsed.updated_at
      });
    });
  }

  async saveSessions(sessions: AuditSession[]): Promise<void> {
    const db = await this.ensureDb();
    const set: Array<{ statement: string; values: any[] }> = [
      { statement: 'DELETE FROM audit_sessions', values: [] }
    ];
    for (const raw of sessions) {
      const s = ensureSyncMetadata(raw, 'synced');
      set.push({
        statement:
          'INSERT OR REPLACE INTO audit_sessions (id, status, branch_id, client_tx_id, sync_status, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
        values: [
          String(s.id),
          s.status || 'completed',
          sanitizeBranchId(s.branch_id),
          String(s.client_tx_id || ''),
          s.sync_status || 'synced',
          s.updated_at || new Date().toISOString(),
          JSON.stringify(s)
        ]
      });
    }
    await db.executeSet(set, true);
  }

  async upsertSession(raw: AuditSession): Promise<void> {
    const db = await this.ensureDb();
    const s = ensureSyncMetadata(raw, 'pending');
    await db.run(
      'INSERT OR REPLACE INTO audit_sessions (id, status, branch_id, client_tx_id, sync_status, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        String(s.id),
        s.status || 'completed',
        sanitizeBranchId(s.branch_id),
        String(s.client_tx_id || ''),
        s.sync_status || 'pending',
        s.updated_at || new Date().toISOString(),
        JSON.stringify(s)
      ]
    );
  }

  async deleteSessions(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.ensureDb();
    const set = ids.map((id) => ({
      statement: 'DELETE FROM audit_sessions WHERE id = ?',
      values: [String(id)]
    }));
    await db.executeSet(set, true);
  }

  async getActiveDraft(): Promise<AuditSession | null> {
    const raw = await this.getMeta('active_draft_session');
    if (!raw) return null;
    const parsed = parseJsonSafe<AuditSession | null>(raw, null);
    return parsed && parsed.id ? ensureSyncMetadata(parsed, 'pending') : null;
  }

  async saveActiveDraft(draft: AuditSession | null): Promise<void> {
    if (draft) {
      await this.setMeta('active_draft_session', JSON.stringify(ensureSyncMetadata(draft, 'pending')));
    } else {
      const db = await this.ensureDb();
      await db.run('DELETE FROM kv_store WHERE key = ?', ['active_draft_session']);
    }
  }

  async getOutboxQueue(): Promise<OutboxQueueEntry[]> {
    const db = await this.ensureDb();
    const res = await db.query('SELECT * FROM outbox_queue ORDER BY created_at ASC');
    return (res.values || []).map((row: any) => ({
      client_tx_id: String(row.client_tx_id),
      branch_id: String(row.branch_id),
      entity_type: row.entity_type,
      entity_id: String(row.entity_id),
      operation: row.operation,
      payload: parseJsonSafe(row.payload, null),
      sync_status: row.sync_status as SyncStatus,
      attempts: Number(row.attempts) || 0,
      last_error: row.last_error || undefined,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at)
    }));
  }

  async enqueueOutbox(entry: OutboxQueueEntry): Promise<void> {
    const db = await this.ensureDb();
    await db.run(
      `INSERT OR REPLACE INTO outbox_queue
       (client_tx_id, branch_id, entity_type, entity_id, operation, payload, sync_status, attempts, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.client_tx_id,
        entry.branch_id,
        entry.entity_type,
        entry.entity_id,
        entry.operation,
        JSON.stringify(entry.payload ?? null),
        entry.sync_status,
        entry.attempts,
        entry.last_error || null,
        entry.created_at,
        entry.updated_at
      ]
    );
  }

  async updateOutboxEntry(entry: OutboxQueueEntry): Promise<void> {
    await this.enqueueOutbox(entry);
  }

  async removeOutboxEntries(txIds: string[]): Promise<void> {
    if (txIds.length === 0) return;
    const db = await this.ensureDb();
    const set = txIds.map((id) => ({
      statement: 'DELETE FROM outbox_queue WHERE client_tx_id = ?',
      values: [String(id)]
    }));
    await db.executeSet(set, true);
  }

  async clearSyncedOutbox(): Promise<number> {
    const db = await this.ensureDb();
    const countRes = await db.query(
      "SELECT COUNT(*) as cnt FROM outbox_queue WHERE sync_status = 'synced'"
    );
    const cnt = Number(countRes.values?.[0]?.cnt || 0);
    if (cnt > 0) {
      await db.run("DELETE FROM outbox_queue WHERE sync_status = 'synced'");
    }
    return cnt;
  }

  async getConflicts(): Promise<SyncConflictRecord[]> {
    const db = await this.ensureDb();
    const res = await db.query('SELECT * FROM sync_conflicts ORDER BY created_at DESC');
    return (res.values || []).map((row: any) => ({
      id: String(row.id),
      client_tx_id: String(row.client_tx_id),
      branch_id: String(row.branch_id),
      entity_type: row.entity_type,
      entity_id: String(row.entity_id),
      local_payload: parseJsonSafe(row.local_payload, null),
      remote_payload: row.remote_payload ? parseJsonSafe(row.remote_payload, null) : undefined,
      reason: String(row.reason || ''),
      status: row.status as SyncConflictRecord['status'],
      created_at: String(row.created_at),
      resolved_at: row.resolved_at || undefined
    }));
  }

  async saveConflict(conflict: SyncConflictRecord): Promise<void> {
    const db = await this.ensureDb();
    await db.run(
      `INSERT OR REPLACE INTO sync_conflicts
       (id, client_tx_id, branch_id, entity_type, entity_id, local_payload, remote_payload, reason, status, created_at, resolved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        conflict.id,
        conflict.client_tx_id,
        conflict.branch_id,
        conflict.entity_type,
        conflict.entity_id,
        JSON.stringify(conflict.local_payload ?? null),
        conflict.remote_payload !== undefined ? JSON.stringify(conflict.remote_payload) : null,
        conflict.reason,
        conflict.status,
        conflict.created_at,
        conflict.resolved_at || null
      ]
    );
  }

  async updateConflictStatus(
    conflictId: string,
    status: SyncConflictRecord['status'],
    resolvedAt: string
  ): Promise<void> {
    const db = await this.ensureDb();
    await db.run('UPDATE sync_conflicts SET status = ?, resolved_at = ? WHERE id = ?', [
      status,
      resolvedAt,
      conflictId
    ]);
  }

  async setMeta(key: string, value: string): Promise<void> {
    const db = await this.ensureDb();
    await db.run(
      'INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)',
      [key, value, new Date().toISOString()]
    );
  }

  async getMeta(key: string): Promise<string | null> {
    const db = await this.ensureDb();
    const res = await db.query('SELECT value FROM kv_store WHERE key = ? LIMIT 1', [key]);
    if (!res.values || res.values.length === 0) return null;
    return res.values[0].value ?? null;
  }

  async clearCachePreservingPending(): Promise<void> {
    const db = await this.ensureDb();
    await db.run("DELETE FROM items WHERE sync_status = 'synced'");
    await db.run("DELETE FROM audit_sessions WHERE sync_status = 'synced'");
  }

  async getStats(): Promise<StorageStats> {
    const db = await this.ensureDb();
    const [iRes, sRes, pRes, syRes, cRes] = await Promise.all([
      db.query('SELECT COUNT(*) as cnt FROM items'),
      db.query('SELECT COUNT(*) as cnt FROM audit_sessions'),
      db.query("SELECT COUNT(*) as cnt FROM outbox_queue WHERE sync_status = 'pending'"),
      db.query("SELECT COUNT(*) as cnt FROM outbox_queue WHERE sync_status = 'synced'"),
      db.query("SELECT COUNT(*) as cnt FROM sync_conflicts WHERE status = 'open'")
    ]);
    return {
      driver: 'sqlite',
      dbName: `${SQLITE_DB_NAME}.db (SQLite)`,
      itemsCount: Number(iRes.values?.[0]?.cnt || 0),
      sessionsCount: Number(sRes.values?.[0]?.cnt || 0),
      pendingCount: Number(pRes.values?.[0]?.cnt || 0),
      syncedCount: Number(syRes.values?.[0]?.cnt || 0),
      conflictCount: Number(cRes.values?.[0]?.cnt || 0)
    };
  }
}

// ============================================================================
// Singleton Factory (Native -> SQLite, Browser Preview -> IndexedDB fallback)
// ============================================================================
let activeAdapter: StorageAdapter | null = null;
let adapterInitPromise: Promise<StorageAdapter> | null = null;
let sqliteFallbackError: string | null = null;

export const isNativeSqlitePlatform = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export const getStorageAdapter = async (): Promise<StorageAdapter> => {
  if (activeAdapter) return activeAdapter;
  if (adapterInitPromise) return adapterInitPromise;

  adapterInitPromise = (async () => {
    if (isNativeSqlitePlatform()) {
      try {
        const sqliteAdapter = new SqliteStorageAdapter();
        await sqliteAdapter.init();
        sqliteFallbackError = null;
        activeAdapter = sqliteAdapter;
        return sqliteAdapter;
      } catch (err: any) {
        sqliteFallbackError = err?.message || 'تعذر تهيئة SQLite، تم التحويل للبديل المحلي الآمن';
        console.warn('[StorageAdapter] SQLite init failed, falling back to IndexedDB:', err);
      }
    }
    const idbAdapter = new IndexedDbStorageAdapter();
    await idbAdapter.init();
    activeAdapter = idbAdapter;
    return idbAdapter;
  })();

  return adapterInitPromise;
};

export const getStorageDriverInfo = async (): Promise<StorageStats> => {
  const adapter = await getStorageAdapter();
  const stats = await adapter.getStats();
  return sqliteFallbackError ? { ...stats, lastError: sqliteFallbackError } : stats;
};
