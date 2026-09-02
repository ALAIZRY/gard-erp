import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import { Item, AuditSession } from '../types';

export const NATIVE_FILE_NAMES = {
  ITEMS: 'inventory_items_native_backup.json',
  AUDIT_SESSIONS: 'inventory_sessions_native_backup.json',
  FULL_BACKUP_PREFIX: 'inventory_full_backup_'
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
 * Write a JSON string or object directly to native Android device file system
 */
export const writeNativeJsonFile = async (fileName: string, data: any): Promise<{ success: boolean; uri?: string; error?: string }> => {
  try {
    const jsonString = typeof data === 'string' ? data : JSON.stringify(data, null, 2);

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
    
    // Attempt fallback to Data directory if Documents directory requires extra permissions on some Android versions
    try {
      const fallbackResult = await Filesystem.writeFile({
        path: fileName,
        data: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true
      });
      return { success: true, uri: fallbackResult.uri };
    } catch (fallbackErr: any) {
      return { success: false, error: fallbackErr?.message || err?.message || 'فشل حفظ الملف في ذاكرة الجهاز' };
    }
  }
};

/**
 * Read and parse JSON content directly from native Android device file system
 */
export const readNativeJsonFile = async <T = any>(fileName: string): Promise<{ success: boolean; data?: T; error?: string }> => {
  try {
    // Try reading from Documents first
    let fileResult;
    try {
      fileResult = await Filesystem.readFile({
        path: fileName,
        directory: Directory.Documents,
        encoding: Encoding.UTF8
      });
    } catch (_) {
      // Fallback to Data directory
      fileResult = await Filesystem.readFile({
        path: fileName,
        directory: Directory.Data,
        encoding: Encoding.UTF8
      });
    }

    const content = typeof fileResult.data === 'string' ? fileResult.data : new TextDecoder().decode(fileResult.data as any);
    const parsed = JSON.parse(content) as T;
    return { success: true, data: parsed };
  } catch (err: any) {
    console.warn(`[NativeFilesystem] Error reading native file ${fileName}:`, err);
    return { success: false, error: err?.message || 'الملف غير موجود أو يتعذر قراءته' };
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
 * Save full application backup directly to Android Documents folder
 */
export const exportFullBackupToNativeFile = async (
  items: Item[],
  sessions: AuditSession[],
  activeDraft: AuditSession | null
): Promise<{ success: boolean; fileName: string; uri?: string; error?: string }> => {
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
  const fileName = `${NATIVE_FILE_NAMES.FULL_BACKUP_PREFIX}${dateStr}.json`;

  const backupData = {
    app: 'OfflineInventorySystem',
    platform: isNativePlatform() ? 'Android Native (Capacitor)' : 'Web',
    version: '2.0',
    exportedAt: new Date().toISOString(),
    items,
    sessions,
    activeDraft
  };

  const res = await writeNativeJsonFile(fileName, backupData);
  return {
    success: res.success,
    fileName,
    uri: res.uri,
    error: res.error
  };
};

/**
 * Creates Data URL / Blob download link compatible with mobile WebViews, WebChromeClient, and desktop browsers
 */
export const triggerDownloadDataUrl = (fileName: string, base64Data: string, mimeType: string) => {
  try {
    const rawBase64 = base64Data.includes('base64,') ? base64Data.split('base64,')[1] : base64Data;
    const dataUrl = `data:${mimeType};base64,${rawBase64}`;

    // Convert base64 to binary byte array for Blob creation
    const byteCharacters = atob(rawBase64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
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
 * Universal Base64 / Data URL / Capacitor Filesystem save helper for Excel, PDF, JSON exports
 */
export const saveBase64File = async (
  fileName: string,
  base64Data: string,
  mimeType: string = 'application/octet-stream'
): Promise<{ success: boolean; uri?: string; error?: string }> => {
  const rawBase64 = base64Data.includes('base64,') ? base64Data.split('base64,')[1] : base64Data;

  // 1. Try Capacitor Native Filesystem first if available
  if (isFilesystemAvailable()) {
    try {
      const result = await Filesystem.writeFile({
        path: fileName,
        data: rawBase64,
        directory: Directory.Documents,
        recursive: true
      });
      console.log(`[NativeFilesystem] Saved base64 file natively: ${fileName}`, result.uri);
      // Trigger Web download / Data URL fallback as well to maximize compatibility
      triggerDownloadDataUrl(fileName, rawBase64, mimeType);
      return { success: true, uri: result.uri };
    } catch (err: any) {
      console.warn(`[NativeFilesystem] Error writing native base64 file ${fileName}:`, err);
    }
  }

  // 2. Fallback to Data URL / Blob URL for WebViews and standard browsers
  triggerDownloadDataUrl(fileName, rawBase64, mimeType);
  return { success: true };
};

/**
 * List all backup files saved in native Android Documents folder
 */
export const listNativeBackupFiles = async (): Promise<string[]> => {
  if (!isFilesystemAvailable()) return [];
  try {
    const res = await Filesystem.readdir({
      path: '',
      directory: Directory.Documents
    });
    return res.files
      .map((f) => f.name)
      .filter((name) => name.endsWith('.json') || name.includes('inventory'));
  } catch (err) {
    console.warn('[NativeFilesystem] Could not list native directory:', err);
    return [];
  }
};

