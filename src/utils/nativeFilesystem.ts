import localforage from 'localforage';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Item, AuditSession, OperationJournalEntry } from '../types';

export const NATIVE_FOLDER_NAME = 'InventoryApp';
const DEVICE_ID_STORAGE_KEY = 'rama_device_id_v1';
const WEB_JOURNAL_KEY = 'rama_operations_journal_v1';
const MAX_WEB_JOURNAL_ENTRIES = 2000;

export const NATIVE_FILE_NAMES = {
  ITEMS: 'InventoryApp/items.json',
  AUDIT_SESSIONS: 'InventoryApp/sessions.json',
  ACTIVE_DRAFT: 'InventoryApp/draft.json',
  FULL_MASTER_DATA: 'InventoryApp/full_app_data.json',
  OPERATIONS_LOG: 'InventoryApp/operations_log.jsonl',
  FULL_BACKUP_PREFIX: 'InventoryApp/inventory_full_backup_'
};

// Serialized native filesystem write queue so concurrent operations never race or drop lines
let nativeWriteChain: Promise<any> = Promise.resolve();
const withNativeWriteLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = nativeWriteChain.then(fn, fn);
  nativeWriteChain = next.catch(() => {});
  return next;
};

/**
 * Persistent unique device identifier (used in every journal entry for traceability)
 */
export const getOrCreateDeviceId = (): string => {
  if (typeof window === 'undefined') return 'device_server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim()) return existing.trim();
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 12)
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const prefix = isNativePlatform() ? 'android' : 'web';
    const created = `${prefix}_${rand}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return isNativePlatform() ? 'android_device' : 'web_device';
  }
};

/**
 * Check if running inside Capacitor native app environment (Android / iOS)
 */
export const isNativePlatform = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch (_) {
    return false;
  }
};

/**
 * Check whether Capacitor Filesystem plugin is available (only in native mobile apps)
 */
export const isFilesystemAvailable = (): boolean => {
  try {
    return isNativePlatform() && typeof Filesystem !== 'undefined' && !!Filesystem.writeFile;
  } catch (_) {
    return false;
  }
};

/**
 * Check whether the runtime supports gzip compression/decompression via Web Streams
 */
export const isGzipCompressionSupported = (): boolean => {
  return (
    typeof CompressionStream !== 'undefined' &&
    typeof DecompressionStream !== 'undefined' &&
    typeof Response !== 'undefined'
  );
};

const uint8ToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
};

const base64ToUint8 = (base64: string): Uint8Array => {
  const raw = base64.includes('base64,') ? base64.split('base64,')[1] : base64;
  const binary = atob(raw);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

export const compressTextToGzipBase64 = async (text: string): Promise<string> => {
  if (!isGzipCompressionSupported()) {
    throw new Error('الضغط بصيغة GZIP غير مدعوم على هذا المتصفح.');
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    }
  }).pipeThrough(new CompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  return uint8ToBase64(new Uint8Array(buffer));
};

export const decompressGzipBytesToText = async (bytes: Uint8Array): Promise<string> => {
  if (!isGzipCompressionSupported()) {
    throw new Error('فك الضغط بصيغة GZIP غير مدعوم على هذا المتصفح.');
  }
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    }
  }).pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
};

/**
 * Write a JSON string or object directly to native Android device file system
 */
export const writeNativeJsonFile = async (
  fileName: string,
  data: any
): Promise<{ success: boolean; uri?: string; error?: string }> => {
  return withNativeWriteLock(async () => {
    const jsonString = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    try {
      const result = await Filesystem.writeFile({
        path: fileName,
        data: jsonString,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true
      });
      return { success: true, uri: result.uri };
    } catch (err: any) {
      console.warn(`[NativeFilesystem] Error writing native file ${fileName}:`, err);

      // Fallback to app-private Data directory on Android versions restricting public Documents writes
      try {
        const fallbackResult = await Filesystem.writeFile({
          path: fileName,
          data: jsonString,
          directory: Directory.Data,
          encoding: Encoding.UTF8,
          recursive: true
        });
        return { success: true, uri: fallbackResult.uri };
      } catch (fallbackErr: any) {
        return {
          success: false,
          error: fallbackErr?.message || err?.message || 'فشل حفظ الملف في ذاكرة الجهاز'
        };
      }
    }
  });
};

/**
 * Append a raw UTF-8 line directly to a native file (true append-only disk journal)
 */
const appendNativeTextLine = async (
  fileName: string,
  line: string
): Promise<{ success: boolean; uri?: string; error?: string }> => {
  return withNativeWriteLock(async () => {
    const payload = line.endsWith('\n') ? line : `${line}\n`;
    const tryAppend = async (directory: Directory) => {
      try {
        await Filesystem.appendFile({
          path: fileName,
          data: payload,
          directory,
          encoding: Encoding.UTF8
        });
        return { success: true };
      } catch {
        // Ensure parent directory and initial file exist, then write/create
        try {
          const existing = await Filesystem.readFile({
            path: fileName,
            directory,
            encoding: Encoding.UTF8
          });
          const prevText =
            typeof existing.data === 'string'
              ? existing.data
              : new TextDecoder().decode(existing.data as any);
          const merged = prevText && !prevText.endsWith('\n') ? `${prevText}\n${payload}` : `${prevText}${payload}`;
          const res = await Filesystem.writeFile({
            path: fileName,
            data: merged,
            directory,
            encoding: Encoding.UTF8,
            recursive: true
          });
          return { success: true, uri: res.uri };
        } catch {
          const res = await Filesystem.writeFile({
            path: fileName,
            data: payload,
            directory,
            encoding: Encoding.UTF8,
            recursive: true
          });
          return { success: true, uri: res.uri };
        }
      }
    };

    try {
      return await tryAppend(Directory.Documents);
    } catch (err: any) {
      try {
        return await tryAppend(Directory.Data);
      } catch (fallbackErr: any) {
        return {
          success: false,
          error: fallbackErr?.message || err?.message || 'تعذر الإضافة إلى سجل العمليات على القرص'
        };
      }
    }
  });
};

/**
 * Read raw UTF-8 text file directly from native device disk (Documents with Data fallback)
 */
const readNativeTextFile = async (fileName: string): Promise<{ success: boolean; text?: string; error?: string }> => {
  try {
    let fileResult;
    try {
      fileResult = await Filesystem.readFile({
        path: fileName,
        directory: Directory.Documents,
        encoding: Encoding.UTF8
      });
    } catch (_) {
      fileResult = await Filesystem.readFile({
        path: fileName,
        directory: Directory.Data,
        encoding: Encoding.UTF8
      });
    }
    const content =
      typeof fileResult.data === 'string'
        ? fileResult.data
        : new TextDecoder().decode(fileResult.data as any);
    return { success: true, text: content };
  } catch (err: any) {
    return { success: false, error: err?.message || 'الملف غير موجود أو يتعذر قراءته' };
  }
};

/**
 * Read and parse JSON content directly from native Android device file system
 */
export const readNativeJsonFile = async <T = any>(
  fileName: string
): Promise<{ success: boolean; data?: T; error?: string }> => {
  try {
    const res = await readNativeTextFile(fileName);
    if (!res.success || res.text === undefined) {
      return { success: false, error: res.error || 'الملف غير موجود أو يتعذر قراءته' };
    }
    const parsed = JSON.parse(res.text) as T;
    return { success: true, data: parsed };
  } catch (err: any) {
    console.warn(`[NativeFilesystem] Error reading native file ${fileName}:`, err);
    return { success: false, error: err?.message || 'الملف غير موجود أو يتعذر قراءته' };
  }
};

// ============================================================================
// Cumulative Disk Operations Journal (operations_log.jsonl on Android + IDB fallback on web)
// ============================================================================
const emitOperationsLogChanged = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rama-operations-log-changed'));
  }
};

const readWebJournal = async (): Promise<OperationJournalEntry[]> => {
  try {
    const stored = await localforage.getItem<OperationJournalEntry[]>(WEB_JOURNAL_KEY);
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

/**
 * Immediately append a single operation to the cumulative disk journal (operations_log.jsonl).
 * On web preview, persists safely to localforage under rama_operations_journal_v1.
 */
export const appendOperationsLogEntry = async (
  entry: OperationJournalEntry
): Promise<{ success: boolean; storage: 'disk' | 'indexeddb'; error?: string }> => {
  const safeLine = JSON.stringify(entry);

  if (isFilesystemAvailable()) {
    const res = await appendNativeTextLine(NATIVE_FILE_NAMES.OPERATIONS_LOG, safeLine);
    emitOperationsLogChanged();
    return { success: res.success, storage: 'disk', error: res.error };
  }

  try {
    const prev = await readWebJournal();
    // Deduplicate by client_tx_id
    if (prev.some((e) => e.client_tx_id === entry.client_tx_id && e.id === entry.id)) {
      return { success: true, storage: 'indexeddb' };
    }
    const next = [...prev, entry];
    const trimmed = next.length > MAX_WEB_JOURNAL_ENTRIES ? next.slice(next.length - MAX_WEB_JOURNAL_ENTRIES) : next;
    await localforage.setItem(WEB_JOURNAL_KEY, trimmed);
    emitOperationsLogChanged();
    return { success: true, storage: 'indexeddb' };
  } catch (err: any) {
    return { success: false, storage: 'indexeddb', error: err?.message || 'فشل حفظ سجل العمليات المحلي' };
  }
};

/**
 * Read cumulative operations journal entries (newest first)
 */
export const readOperationsLog = async (maxEntries = 200): Promise<OperationJournalEntry[]> => {
  if (isFilesystemAvailable()) {
    const res = await readNativeTextFile(NATIVE_FILE_NAMES.OPERATIONS_LOG);
    if (!res.success || !res.text) return [];
    const lines = res.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const slice = maxEntries > 0 ? lines.slice(-maxEntries) : lines;
    const entries: OperationJournalEntry[] = [];
    for (let i = slice.length - 1; i >= 0; i--) {
      try {
        entries.push(JSON.parse(slice[i]) as OperationJournalEntry);
      } catch {
        // Skip malformed partial line without breaking journal read
      }
    }
    return entries;
  }

  const all = await readWebJournal();
  const slice = maxEntries > 0 ? all.slice(-maxEntries) : all;
  return slice.slice().reverse();
};

/**
 * Count total cumulative journal entries stored on disk / browser fallback
 */
export const getOperationsLogCount = async (): Promise<number> => {
  if (isFilesystemAvailable()) {
    const res = await readNativeTextFile(NATIVE_FILE_NAMES.OPERATIONS_LOG);
    if (!res.success || !res.text) return 0;
    return res.text
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0).length;
  }
  const all = await readWebJournal();
  return all.length;
};

/**
 * Replace/merge imported operations journal entries during backup restore
 */
export const mergeOperationsLogEntries = async (
  incoming: OperationJournalEntry[]
): Promise<number> => {
  if (!Array.isArray(incoming) || incoming.length === 0) return 0;
  const existing = await readOperationsLog(0); // newest first
  const seen = new Set(existing.map((e) => `${e.id}:${e.client_tx_id}`));
  const toAdd = incoming.filter((e) => e && e.id && e.client_tx_id && !seen.has(`${e.id}:${e.client_tx_id}`));
  if (toAdd.length === 0) return 0;

  if (isFilesystemAvailable()) {
    const combinedLines = toAdd.map((e) => JSON.stringify(e)).join('\n');
    await appendNativeTextLine(NATIVE_FILE_NAMES.OPERATIONS_LOG, combinedLines);
    emitOperationsLogChanged();
    return toAdd.length;
  }

  const prev = await readWebJournal();
  const merged = [...prev, ...toAdd].slice(-MAX_WEB_JOURNAL_ENTRIES);
  await localforage.setItem(WEB_JOURNAL_KEY, merged);
  emitOperationsLogChanged();
  return toAdd.length;
};

/**
 * Master Consolidated Auto-Save: Automatically writes all application data, backups, and states into the dedicated InventoryApp folder
 */
export const saveMasterAppDataToNativeFolder = async (
  items: Item[],
  sessions: AuditSession[],
  activeDraft: AuditSession | null,
  extra?: any
): Promise<boolean> => {
  if (!isFilesystemAvailable()) return false;

  let preservedExtra = extra;
  if (preservedExtra === undefined) {
    try {
      const prev = await readNativeJsonFile<{ extra?: any }>(NATIVE_FILE_NAMES.FULL_MASTER_DATA);
      if (prev.success && prev.data?.extra) {
        preservedExtra = prev.data.extra;
      }
    } catch (_) {}
  }

  const nowIso = new Date().toISOString();
  const masterData = {
    appName: 'تطبيق الجرد والمخزون الذكي',
    folder: NATIVE_FOLDER_NAME,
    platform: isNativePlatform() ? 'Android Native (Capacitor)' : 'Web',
    deviceId: getOrCreateDeviceId(),
    version: '2.2',
    autoSavedAt: nowIso,
    summary: {
      totalItems: items.length,
      totalSessions: sessions.length,
      hasActiveDraft: !!activeDraft
    },
    items,
    sessions,
    activeDraft,
    extra: preservedExtra
  };

  try {
    await writeNativeJsonFile(NATIVE_FILE_NAMES.FULL_MASTER_DATA, masterData);
    await writeNativeJsonFile(NATIVE_FILE_NAMES.ITEMS, {
      updatedAt: nowIso,
      count: items.length,
      items
    });
    await writeNativeJsonFile(NATIVE_FILE_NAMES.AUDIT_SESSIONS, {
      updatedAt: nowIso,
      count: sessions.length,
      sessions
    });
    await writeNativeJsonFile(NATIVE_FILE_NAMES.ACTIVE_DRAFT, {
      updatedAt: nowIso,
      activeDraft: activeDraft || null
    });

    return true;
  } catch (err) {
    console.warn('[NativeFilesystem] Error in saveMasterAppDataToNativeFolder:', err);
    return false;
  }
};

/**
 * Save items array directly to native Android storage
 */
export const saveItemsToNativeFile = async (items: Item[]): Promise<boolean> => {
  if (!isFilesystemAvailable()) return false;
  const res = await writeNativeJsonFile(NATIVE_FILE_NAMES.ITEMS, {
    updatedAt: new Date().toISOString(),
    count: items.length,
    items
  });
  return res.success;
};

/**
 * Read items array directly from native Android storage
 */
export const readItemsFromNativeFile = async (): Promise<Item[] | null> => {
  if (!isFilesystemAvailable()) return null;
  const res = await readNativeJsonFile<{ items: Item[] }>(NATIVE_FILE_NAMES.ITEMS);
  if (res.success && res.data && Array.isArray(res.data.items)) {
    return res.data.items;
  }
  return null;
};

/**
 * Save audit sessions directly to native Android storage
 */
export const saveSessionsToNativeFile = async (sessions: AuditSession[]): Promise<boolean> => {
  if (!isFilesystemAvailable()) return false;
  const res = await writeNativeJsonFile(NATIVE_FILE_NAMES.AUDIT_SESSIONS, {
    updatedAt: new Date().toISOString(),
    count: sessions.length,
    sessions
  });
  return res.success;
};

/**
 * Read audit sessions directly from native Android storage
 */
export const readSessionsFromNativeFile = async (): Promise<AuditSession[] | null> => {
  if (!isFilesystemAvailable()) return null;
  const res = await readNativeJsonFile<{ sessions: AuditSession[] }>(NATIVE_FILE_NAMES.AUDIT_SESSIONS);
  if (res.success && res.data && Array.isArray(res.data.sessions)) {
    return res.data.sessions;
  }
  return null;
};

/**
 * Save active draft directly to native Android storage
 */
export const saveDraftToNativeFile = async (draft: AuditSession | null): Promise<boolean> => {
  if (!isFilesystemAvailable()) return false;
  const res = await writeNativeJsonFile(NATIVE_FILE_NAMES.ACTIVE_DRAFT, {
    updatedAt: new Date().toISOString(),
    activeDraft: draft || null
  });
  return res.success;
};

/**
 * Read master extra settings (Header, Users, Categories, Units, PriceHistory) from native Android storage
 */
export const readMasterExtraFromNativeFile = async (): Promise<Record<string, any> | null> => {
  if (!isFilesystemAvailable()) return null;
  const res = await readNativeJsonFile<{ extra?: Record<string, any> }>(NATIVE_FILE_NAMES.FULL_MASTER_DATA);
  if (res.success && res.data?.extra && typeof res.data.extra === 'object') {
    return res.data.extra;
  }
  return null;
};

/**
 * Save full application backup directly to Android Documents/InventoryApp folder
 */
export const exportFullBackupToNativeFile = async (
  items: Item[],
  sessions: AuditSession[],
  activeDraft: AuditSession | null,
  extra?: any,
  operationsLog?: OperationJournalEntry[],
  compressed = false
): Promise<{ success: boolean; fileName: string; uri?: string; compressed: boolean; error?: string }> => {
  const dateStamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const useGzip = compressed && isGzipCompressionSupported();
  const ext = useGzip ? 'json.gz' : 'json';
  const fileName = `${NATIVE_FILE_NAMES.FULL_BACKUP_PREFIX}${dateStamp}.${ext}`;

  const backupData = {
    app: 'OfflineInventorySystem',
    platform: isNativePlatform() ? 'Android Native (Capacitor)' : 'Web',
    deviceId: getOrCreateDeviceId(),
    version: '2.2',
    exportedAt: new Date().toISOString(),
    items,
    sessions,
    activeDraft,
    ...(extra ? { extra } : {}),
    ...(Array.isArray(operationsLog) ? { operationsLog } : {})
  };

  if (useGzip) {
    try {
      const jsonStr = JSON.stringify(backupData);
      const gzBase64 = await compressTextToGzipBase64(jsonStr);
      const writeRes = await withNativeWriteLock(async () => {
        try {
          const result = await Filesystem.writeFile({
            path: fileName,
            data: gzBase64,
            directory: Directory.Documents,
            recursive: true
          });
          return { success: true, uri: result.uri };
        } catch (err: any) {
          try {
            const fb = await Filesystem.writeFile({
              path: fileName,
              data: gzBase64,
              directory: Directory.Data,
              recursive: true
            });
            return { success: true, uri: fb.uri };
          } catch (fbErr: any) {
            return { success: false, error: fbErr?.message || err?.message || 'فشل حفظ النسخة المضغوطة' };
          }
        }
      });
      return {
        success: writeRes.success,
        fileName,
        uri: writeRes.uri,
        compressed: true,
        error: writeRes.error
      };
    } catch (err: any) {
      // Fall through to plain JSON if compression failed
      console.warn('[NativeFilesystem] GZIP backup fallback to JSON:', err);
    }
  }

  const fallbackName = `${NATIVE_FILE_NAMES.FULL_BACKUP_PREFIX}${dateStamp}.json`;
  const res = await writeNativeJsonFile(fallbackName, backupData);
  return {
    success: res.success,
    fileName: fallbackName,
    uri: res.uri,
    compressed: false,
    error: res.error
  };
};

/**
 * Read a backup file (.json or .json.gz) directly from native Android InventoryApp folder
 */
export const readNativeBackupFile = async (
  fileName: string
): Promise<{ success: boolean; data?: any; error?: string }> => {
  if (!isFilesystemAvailable()) {
    return { success: false, error: 'نظام الملفات الأصلي متاح فقط على تطبيق الأندرويد.' };
  }
  const cleanName = fileName.includes('/') ? fileName : `${NATIVE_FOLDER_NAME}/${fileName}`;
  const isGzip = cleanName.toLowerCase().endsWith('.gz');

  if (isGzip) {
    try {
      let fileResult;
      try {
        fileResult = await Filesystem.readFile({
          path: cleanName,
          directory: Directory.Documents
        });
      } catch {
        fileResult = await Filesystem.readFile({
          path: cleanName,
          directory: Directory.Data
        });
      }
      const rawBase64 =
        typeof fileResult.data === 'string'
          ? fileResult.data
          : uint8ToBase64(new Uint8Array(await (fileResult.data as Blob).arrayBuffer()));
      const text = await decompressGzipBytesToText(base64ToUint8(rawBase64));
      return { success: true, data: JSON.parse(text) };
    } catch (err: any) {
      return { success: false, error: err?.message || 'تعذر فك ضغط وقراءة النسخة الاحتياطية.' };
    }
  }

  return readNativeJsonFile(cleanName);
};

/**
 * Creates Data URL / Blob download link compatible with mobile WebViews, WebChromeClient, and desktop browsers
 */
export const triggerDownloadDataUrl = (fileName: string, base64Data: string, mimeType: string) => {
  try {
    const rawBase64 = base64Data.includes('base64,') ? base64Data.split('base64,')[1] : base64Data;
    const byteArray = base64ToUint8(rawBase64);
    const blob = new Blob([byteArray], { type: mimeType });
    const blobUrl = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 10000);

    // If custom Android WebView Interface exists
    const win = window as any;
    if (win.AndroidInterface?.saveFile) {
      try {
        win.AndroidInterface.saveFile(fileName, rawBase64, mimeType);
      } catch (_) {}
    } else if (win.Android?.saveFile) {
      try {
        win.Android.saveFile(fileName, rawBase64, mimeType);
      } catch (_) {}
    }
  } catch (err) {
    console.error('Error triggering download link:', err);
  }
};

/**
 * Universal Base64 / Data URL / Capacitor Filesystem save helper for Excel, PDF, JSON, GZ exports
 */
export const saveBase64File = async (
  fileName: string,
  base64Data: string,
  mimeType: string = 'application/octet-stream',
  openNativeShare: boolean = true
): Promise<{ success: boolean; uri?: string; error?: string }> => {
  const rawBase64 = base64Data.includes('base64,') ? base64Data.split('base64,')[1] : base64Data;

  // 1. Native Android (Store APK/AAB via Capacitor Filesystem + Native Share Sheet)
  if (isFilesystemAvailable()) {
    return withNativeWriteLock(async () => {
      try {
        const result = await Filesystem.writeFile({
          path: `${NATIVE_FOLDER_NAME}/${fileName}`,
          data: rawBase64,
          directory: Directory.Documents,
          recursive: true
        });
        if (openNativeShare && result.uri) {
          try {
            await Share.share({
              title: fileName,
              url: result.uri,
              dialogTitle: 'حفظ أو مشاركة الملف'
            });
          } catch (_) {
            // User closed share sheet; file is already safely saved on device Documents
          }
        }
        return { success: true, uri: result.uri };
      } catch (err: any) {
        try {
          const fallbackRes = await Filesystem.writeFile({
            path: `${NATIVE_FOLDER_NAME}/${fileName}`,
            data: rawBase64,
            directory: Directory.Data,
            recursive: true
          });
          if (openNativeShare && fallbackRes.uri) {
            try {
              await Share.share({ title: fileName, url: fallbackRes.uri });
            } catch (_) {}
          }
          return { success: true, uri: fallbackRes.uri };
        } catch (fallbackErr: any) {
          return {
            success: false,
            error: fallbackErr?.message || err?.message || 'تعذر حفظ الملف على الجهاز'
          };
        }
      }
    });
  }

  // 2. Fallback to Data URL / Blob URL only when running outside native Android
  triggerDownloadDataUrl(fileName, rawBase64, mimeType);
  return { success: true };
};

/**
 * List all backup files (.json / .json.gz) saved in native Android InventoryApp folder
 */
export const listNativeBackupFiles = async (): Promise<string[]> => {
  if (!isFilesystemAvailable()) return [];
  const names = new Set<string>();
  const tryRead = async (path: string, directory: Directory) => {
    try {
      const res = await Filesystem.readdir({ path, directory });
      for (const f of res.files) {
        const n = f.name;
        if (
          (n.endsWith('.json') || n.endsWith('.json.gz')) &&
          (n.includes('backup') || n.includes('full_app_data') || n.includes('inventory'))
        ) {
          names.add(n);
        }
      }
    } catch (_) {}
  };

  await tryRead(NATIVE_FOLDER_NAME, Directory.Documents);
  await tryRead(NATIVE_FOLDER_NAME, Directory.Data);

  return Array.from(names).sort().reverse();
};

/**
 * Helper to decode an uploaded backup File (.json or .json.gz) into parsed object
 */
export const parseBackupUploadedFile = async (file: File): Promise<any> => {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.gz') || lower.endsWith('.gzip')) {
    const buffer = await file.arrayBuffer();
    const text = await decompressGzipBytesToText(new Uint8Array(buffer));
    return JSON.parse(text);
  }
  const text = await file.text();
  return JSON.parse(text);
};
