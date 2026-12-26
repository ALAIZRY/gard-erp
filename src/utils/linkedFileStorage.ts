import localforage from 'localforage';

const LINKED_FILE_HANDLE_KEY = 'rama_linked_file_handle_v1';
const LINKED_FILE_META_KEY = 'rama_linked_file_meta_v1';

// Minimal TypeScript declarations for File System Access API
export interface FileSystemHandlePermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface LinkedFileSystemWritable {
  write: (data: string | Blob | BufferSource) => Promise<void>;
  close: () => Promise<void>;
}

export interface LinkedFileSystemFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: (options?: { keepExistingData?: boolean }) => Promise<LinkedFileSystemWritable>;
  queryPermission: (descriptor?: FileSystemHandlePermissionDescriptor) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission: (descriptor?: FileSystemHandlePermissionDescriptor) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface LinkedFileStatus {
  isSupported: boolean;
  isIframeBlocked: boolean;
  isLinked: boolean;
  fileName: string | null;
  autoSync: boolean;
  needsPermission: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  isSyncing: boolean;
}

interface StoredLinkedMeta {
  fileName: string;
  autoSync: boolean;
  lastSyncedAt: string | null;
}

type StatusListener = (status: LinkedFileStatus) => void;

const listeners = new Set<StatusListener>();
let memoryHandle: LinkedFileSystemFileHandle | null = null;
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let writeQueue: Promise<boolean> = Promise.resolve(true);

export const isInIframe = (): boolean => {
  try {
    return window.self !== window.top;
  } catch (_) {
    return true;
  }
};

export const isFileSystemAccessSupported = (): boolean => {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  return typeof win.showSaveFilePicker === 'function' && typeof win.showOpenFilePicker === 'function';
};

const readStoredMeta = (): StoredLinkedMeta | null => {
  try {
    const raw = localStorage.getItem(LINKED_FILE_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.fileName) {
      return parsed as StoredLinkedMeta;
    }
  } catch (_) {}
  return null;
};

const writeStoredMeta = (meta: StoredLinkedMeta | null) => {
  try {
    if (meta) {
      localStorage.setItem(LINKED_FILE_META_KEY, JSON.stringify(meta));
    } else {
      localStorage.removeItem(LINKED_FILE_META_KEY);
    }
  } catch (_) {}
};

let currentStatus: LinkedFileStatus = {
  isSupported: isFileSystemAccessSupported(),
  isIframeBlocked: isInIframe(),
  isLinked: false,
  fileName: null,
  autoSync: true,
  needsPermission: false,
  lastSyncedAt: null,
  lastError: null,
  isSyncing: false
};

const emitStatus = (patch: Partial<LinkedFileStatus>) => {
  currentStatus = {
    ...currentStatus,
    ...patch,
    isSupported: isFileSystemAccessSupported(),
    isIframeBlocked: isInIframe()
  };
  listeners.forEach((cb) => {
    try {
      cb(currentStatus);
    } catch (_) {}
  });
};

export const getLinkedFileStatus = (): LinkedFileStatus => ({
  ...currentStatus,
  isSupported: isFileSystemAccessSupported(),
  isIframeBlocked: isInIframe()
});

export const subscribeLinkedFileStatus = (cb: StatusListener): (() => void) => {
  listeners.add(cb);
  cb(getLinkedFileStatus());
  return () => {
    listeners.delete(cb);
  };
};

/**
 * Initialize saved FileSystemFileHandle from IndexedDB on app startup
 */
export const initLinkedFileHandle = async (): Promise<LinkedFileStatus> => {
  const meta = readStoredMeta();
  if (!isFileSystemAccessSupported()) {
    emitStatus({
      isLinked: false,
      fileName: null,
      needsPermission: false
    });
    return getLinkedFileStatus();
  }

  try {
    const storedHandle = await localforage.getItem<LinkedFileSystemFileHandle>(LINKED_FILE_HANDLE_KEY);
    if (storedHandle && typeof storedHandle.createWritable === 'function') {
      memoryHandle = storedHandle;
      let perm: 'granted' | 'denied' | 'prompt' = 'prompt';
      try {
        perm = await storedHandle.queryPermission({ mode: 'readwrite' });
      } catch (_) {}

      emitStatus({
        isLinked: true,
        fileName: storedHandle.name || meta?.fileName || 'inventory_data.json',
        autoSync: meta?.autoSync ?? true,
        needsPermission: perm !== 'granted',
        lastSyncedAt: meta?.lastSyncedAt || null,
        lastError: null
      });
      return getLinkedFileStatus();
    }
  } catch (err) {
    console.warn('[LinkedFileStorage] Failed to restore file handle:', err);
  }

  if (meta) {
    writeStoredMeta(null);
  }
  emitStatus({
    isLinked: false,
    fileName: null,
    needsPermission: false,
    lastSyncedAt: null
  });
  return getLinkedFileStatus();
};

/**
 * Helper to serialize writes to the linked file handle
 */
const enqueueWrite = (task: () => Promise<boolean>): Promise<boolean> => {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => false);
  return next;
};

/**
 * Write JSON payload directly inside the linked local file
 */
export const writePayloadToLinkedFile = async (payload: unknown): Promise<boolean> => {
  if (!memoryHandle) return false;

  return enqueueWrite(async () => {
    if (!memoryHandle) return false;
    emitStatus({ isSyncing: true, lastError: null });
    try {
      const perm = await memoryHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        emitStatus({
          isSyncing: false,
          needsPermission: true,
          lastError: 'يتطلب الملف إذن الكتابة من المتصفح لإكمال الحفظ التلقائي.'
        });
        return false;
      }

      const writable = await memoryHandle.createWritable();
      const jsonText = JSON.stringify(payload, null, 2);
      await writable.write(jsonText);
      await writable.close();

      const nowIso = new Date().toISOString();
      const prevMeta = readStoredMeta();
      writeStoredMeta({
        fileName: memoryHandle.name,
        autoSync: prevMeta?.autoSync ?? true,
        lastSyncedAt: nowIso
      });

      emitStatus({
        isSyncing: false,
        needsPermission: false,
        lastSyncedAt: nowIso,
        lastError: null
      });
      return true;
    } catch (err: any) {
      const msg = err?.message || 'تعذر الكتابة داخل الملف المحلي المربوط';
      emitStatus({
        isSyncing: false,
        lastError: msg
      });
      return false;
    }
  });
};

/**
 * Debounced auto-save when a file is linked and permitted
 */
export const scheduleAutoSaveToLinkedFile = (getData: () => Promise<unknown>): void => {
  if (!memoryHandle || !currentStatus.isLinked || !currentStatus.autoSync) return;

  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    try {
      const perm = await memoryHandle?.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        emitStatus({ needsPermission: true });
        return;
      }
      const payload = await getData();
      await writePayloadToLinkedFile(payload);
    } catch (err) {
      console.warn('[LinkedFileStorage] Scheduled auto-save error:', err);
    }
  }, 500);
};

/**
 * Create a brand new .json file on user's device and link it to the app
 */
export const createAndLinkLocalFile = async (
  getData: () => Promise<unknown>
): Promise<{ success: boolean; cancelled?: boolean; fileName?: string; error?: string }> => {
  if (!isFileSystemAccessSupported()) {
    return {
      success: false,
      error: 'متصفحك الحالي لا يدعم واجهة ربط الملفات المباشرة (File System Access API). يمكنك استخدام متصفح Chrome/Edge على الكمبيوتر أو الأندرويد، أو استخدام ربط مسار السيرفر/Termux بالأسفل.'
    };
  }

  try {
    const win = window as any;
    const defaultName = `RamaPharmacy_InventoryData_${new Date().toISOString().split('T')[0]}.json`;
    const handle: LinkedFileSystemFileHandle = await win.showSaveFilePicker({
      suggestedName: defaultName,
      types: [
        {
          description: 'ملف بيانات التطبيق (JSON)',
          accept: { 'application/json': ['.json'] }
        }
      ]
    });

    memoryHandle = handle;
    await localforage.setItem(LINKED_FILE_HANDLE_KEY, handle);
    writeStoredMeta({
      fileName: handle.name,
      autoSync: true,
      lastSyncedAt: null
    });

    emitStatus({
      isLinked: true,
      fileName: handle.name,
      autoSync: true,
      needsPermission: false,
      lastError: null
    });

    const payload = await getData();
    const ok = await writePayloadToLinkedFile(payload);
    if (!ok) {
      return { success: false, error: currentStatus.lastError || 'تم اختيار الملف ولكن تعذر الحفظ بداخله.' };
    }

    return { success: true, fileName: handle.name };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { success: false, cancelled: true };
    }
    if (err?.name === 'SecurityError') {
      const msg = 'المتصفح يمنع فتح نافذة اختيار الملفات داخل إطار المعاينة المضمن (Iframe). افتح رابط التطبيق في نافذة متصفح مستقلة لتفعيل الربط المباشر، أو استخدم ربط ملف القرص المحلي بالأسفل.';
      emitStatus({ lastError: msg });
      return { success: false, error: msg };
    }
    const msg = err?.message || 'حدث خطأ أثناء إنشاء وربط الملف المحلي';
    emitStatus({ lastError: msg });
    return { success: false, error: msg };
  }
};

/**
 * Pick an existing .json file on the user's device, link it, and read its contents
 */
export const openAndLinkLocalFile = async (): Promise<{
  success: boolean;
  cancelled?: boolean;
  fileName?: string;
  data?: any;
  isEmptyFile?: boolean;
  error?: string;
}> => {
  if (!isFileSystemAccessSupported()) {
    return {
      success: false,
      error: 'متصفحك الحالي لا يدعم واجهة ربط الملفات المباشرة (File System Access API).'
    };
  }

  try {
    const win = window as any;
    const handles: LinkedFileSystemFileHandle[] = await win.showOpenFilePicker({
      multiple: false,
      types: [
        {
          description: 'ملف بيانات التطبيق (JSON)',
          accept: { 'application/json': ['.json'] }
        }
      ]
    });

    const handle = handles?.[0];
    if (!handle) {
      return { success: false, cancelled: true };
    }

    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      perm = await handle.requestPermission({ mode: 'readwrite' });
    }

    memoryHandle = handle;
    await localforage.setItem(LINKED_FILE_HANDLE_KEY, handle);
    writeStoredMeta({
      fileName: handle.name,
      autoSync: true,
      lastSyncedAt: null
    });

    emitStatus({
      isLinked: true,
      fileName: handle.name,
      autoSync: true,
      needsPermission: perm !== 'granted',
      lastError: null
    });

    const file = await handle.getFile();
    const text = (await file.text()).trim();
    if (!text) {
      return { success: true, fileName: handle.name, isEmptyFile: true };
    }

    const parsed = JSON.parse(text);
    return { success: true, fileName: handle.name, data: parsed };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { success: false, cancelled: true };
    }
    if (err?.name === 'SecurityError') {
      const msg = 'المتصفح يمنع فتح نافذة اختيار الملفات داخل إطار المعاينة المضمن (Iframe). افتح رابط التطبيق في نافذة متصفح مستقلة لتفعيل الربط المباشر، أو استخدم ربط ملف القرص المحلي بالأسفل.';
      emitStatus({ lastError: msg });
      return { success: false, error: msg };
    }
    const msg = err?.message || 'تعذر فتح أو قراءة الملف المحدد. تأكد أن الملف بصيغة JSON صالحة.';
    emitStatus({ lastError: msg });
    return { success: false, error: msg };
  }
};

/**
 * Request write permission on an existing restored handle (requires user gesture)
 */
export const requestLinkedFilePermission = async (
  getData?: () => Promise<unknown>
): Promise<{ granted: boolean; error?: string }> => {
  if (!memoryHandle) {
    return { granted: false, error: 'لا يوجد ملف مربوط حالياً.' };
  }
  try {
    const perm = await memoryHandle.requestPermission({ mode: 'readwrite' });
    const granted = perm === 'granted';
    emitStatus({
      needsPermission: !granted,
      lastError: granted ? null : 'لم يتم منح صلاحية التعديل على الملف.'
    });
    if (granted && getData) {
      const payload = await getData();
      await writePayloadToLinkedFile(payload);
    }
    return { granted };
  } catch (err: any) {
    const msg = err?.message || 'فشل طلب إذن الكتابة للملف';
    emitStatus({ lastError: msg });
    return { granted: false, error: msg };
  }
};

/**
 * Read current JSON contents from the linked local file
 */
export const readPayloadFromLinkedFile = async (): Promise<{ success: boolean; data?: any; error?: string }> => {
  if (!memoryHandle) {
    return { success: false, error: 'لا يوجد ملف محلي مربوط حالياً.' };
  }
  try {
    let perm = await memoryHandle.queryPermission({ mode: 'read' });
    if (perm !== 'granted') {
      perm = await memoryHandle.requestPermission({ mode: 'read' });
    }
    if (perm !== 'granted') {
      return { success: false, error: 'لم يتم منح صلاحية قراءة الملف.' };
    }
    const file = await memoryHandle.getFile();
    const text = (await file.text()).trim();
    if (!text) {
      return { success: false, error: 'الملف المربوط فارغ حالياً.' };
    }
    const parsed = JSON.parse(text);
    return { success: true, data: parsed };
  } catch (err: any) {
    return { success: false, error: err?.message || 'تعذر قراءة البيانات من الملف المربوط.' };
  }
};

/**
 * Toggle automatic sync on save
 */
export const setLinkedFileAutoSync = (enabled: boolean) => {
  if (!currentStatus.isLinked) return;
  const meta = readStoredMeta();
  writeStoredMeta({
    fileName: currentStatus.fileName || meta?.fileName || 'inventory_data.json',
    autoSync: enabled,
    lastSyncedAt: currentStatus.lastSyncedAt
  });
  emitStatus({ autoSync: enabled });
};

/**
 * Unlink the local file handle (keeps local IndexedDB data intact)
 */
export const unlinkLocalFile = async (): Promise<void> => {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  memoryHandle = null;
  writeStoredMeta(null);
  try {
    await localforage.removeItem(LINKED_FILE_HANDLE_KEY);
  } catch (_) {}
  emitStatus({
    isLinked: false,
    fileName: null,
    needsPermission: false,
    lastSyncedAt: null,
    lastError: null,
    isSyncing: false
  });
};
