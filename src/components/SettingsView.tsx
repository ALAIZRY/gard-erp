import React, { useState, useRef, useEffect } from 'react';
import { Item, AuditSession } from '../types';
import {
  FileSpreadsheet,
  Upload,
  Download,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Layers,
  ArrowRight,
  Settings,
  Building2,
  Phone,
  MapPin,
  Warehouse,
  HardDrive,
  Image as ImageIcon,
  Save,
  RotateCcw,
  SlidersHorizontal,
  ShieldCheck,
  FileText,
  HelpCircle,
  Link2,
  Unlink,
  FolderOpen,
  FilePlus2,
  Smartphone,
  Cloud,
  Copy,
  Check,
  Users,
  Server
} from 'lucide-react';
import { useEnterprise } from '../contexts/EnterpriseContext';
import { SyncProviderMode } from '../types';
import { validateApiBaseUrl } from '../utils/syncConfig';
import { testApiEndpointConnection } from '../utils/outboxSync';
import { ScreenInstructionsModal } from './ScreenInstructionsModal';
import { parseExcelFileWithValidation, ExcelRejectedRow, downloadSampleTemplate, exportItemsToExcel } from '../utils/excelUtils';
import {
  exportFullOfflineBackup,
  importFullOfflineBackup,
  saveItemsAsync,
  saveAuditSessionsAsync,
  collectFullAppDataSnapshot,
  applyFullAppDataSnapshot,
  syncExtraSettingsManuallyNow,
  getSettingsSyncState
} from '../utils/storage';
import {
  LinkedFileStatus,
  getLinkedFileStatus,
  subscribeLinkedFileStatus,
  initLinkedFileHandle,
  createAndLinkLocalFile,
  openAndLinkLocalFile,
  requestLinkedFilePermission,
  writePayloadToLinkedFile,
  readPayloadFromLinkedFile,
  setLinkedFileAutoSync,
  unlinkLocalFile
} from '../utils/linkedFileStorage';
import {
  isFilesystemAvailable,
  isNativePlatform,
  readItemsFromNativeFile,
  readSessionsFromNativeFile,
  listNativeBackupFiles
} from '../utils/nativeFilesystem';
import {
  getReportHeaderSettings,
  saveReportHeaderSettings,
  compressLogoImageFile,
  ReportHeaderSettings,
  DEFAULT_HEADER_SETTINGS
} from './ReportHeader';

const UsersManagementView = React.lazy(() =>
  import('./UsersManagementView').then((m) => ({ default: m.UsersManagementView }))
);
import { DatabaseFoundationPanel } from './DatabaseFoundationPanel';
import { CategoryImportModal } from './CategoryImportModal';
import { UnitImportModal } from './UnitImportModal';
import { FolderTree, Scale } from 'lucide-react';

interface SettingsViewProps {
  currentItemsCount: number;
  onImportItems: (newItems: Item[], mode: 'replace' | 'append') => void;
  onResetToDefault: () => void;
  onNavigateToCatalog: () => void;
  allCurrentItems: Item[];
  auditSessions?: AuditSession[];
  onDataReload?: () => void;
  initialSubTab?: 'import' | 'header' | 'backup' | 'users';
  currentUsername?: string;
  currentUser?: { username: string; role?: string; permissions?: string[] } | null;
  onOpenEnterpriseConnect?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentItemsCount,
  onImportItems,
  onResetToDefault,
  onNavigateToCatalog,
  allCurrentItems,
  auditSessions = [],
  onDataReload,
  initialSubTab = 'import',
  currentUsername,
  currentUser,
  onOpenEnterpriseConnect
}) => {
  const {
    isEnterpriseMode,
    activeOrg,
    orgMembers,
    syncStatus,
    pushSettingsToOrg,
    syncConfig,
    updateSyncConfig,
    storageStats,
    isFlushingOutbox,
    triggerOutboxSync
  } = useEnterprise();
  const [activeSubTab, setActiveSubTab] = useState<'import' | 'header' | 'backup' | 'users'>(initialSubTab);
  const [copiedOrgId, setCopiedOrgId] = useState(false);
  const [isInstructionsOpen, setIsInstructionsOpen] = useState(false);

  // Offline-First API Endpoint & Branch Sync Configuration States
  const [cfgProvider, setCfgProvider] = useState<SyncProviderMode>(syncConfig.syncProvider);
  const [cfgApiUrl, setCfgApiUrl] = useState(syncConfig.apiBaseUrl);
  const [cfgBranchId, setCfgBranchId] = useState(syncConfig.branchId);
  const [cfgBatchSize, setCfgBatchSize] = useState(String(syncConfig.batchSize));
  const [cfgAutoSync, setCfgAutoSync] = useState(syncConfig.autoSyncEnabled);
  const [cfgToken, setCfgToken] = useState(syncConfig.apiAuthToken || '');
  const [cfgFeedback, setCfgFeedback] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [isTestingApi, setIsTestingApi] = useState(false);

  useEffect(() => {
    setCfgProvider(syncConfig.syncProvider);
    setCfgApiUrl(syncConfig.apiBaseUrl);
    setCfgBranchId(syncConfig.branchId);
    setCfgBatchSize(String(syncConfig.batchSize));
    setCfgAutoSync(syncConfig.autoSyncEnabled);
    setCfgToken(syncConfig.apiAuthToken || '');
  }, [syncConfig.syncProvider, syncConfig.apiBaseUrl, syncConfig.branchId, syncConfig.batchSize, syncConfig.autoSyncEnabled, syncConfig.apiAuthToken]);

  // Excel Import States
  const [file, setFile] = useState<File | null>(null);
  const [previewItems, setPreviewItems] = useState<Item[]>([]);
  const [rejectedExcelRows, setRejectedExcelRows] = useState<ExcelRejectedRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Backup file input ref
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // Header & Store Settings State
  const [headerConfig, setHeaderConfig] = useState<ReportHeaderSettings>(getReportHeaderSettings());
  const [headerSavedToast, setHeaderSavedToast] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Native Filesystem States
  const [nativeStatusMsg, setNativeStatusMsg] = useState<string | null>(null);
  const [nativeFileList, setNativeFileList] = useState<string[]>([]);

  // Browser Direct Local File Link States (Desktop fallback only when not running as Store APK)
  const [linkedFileStatus, setLinkedFileStatus] = useState<LinkedFileStatus>(getLinkedFileStatus());
  const [linkedFileMsg, setLinkedFileMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isLinkedFileBusy, setIsLinkedFileBusy] = useState(false);

  // Manual Settings Sync States
  const [settingsSyncState, setSettingsSyncState] = useState(getSettingsSyncState());
  const [isManualSettingsSyncing, setIsManualSettingsSyncing] = useState(false);
  const [manualSettingsSyncMsg, setManualSettingsSyncMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [isUnitModalOpen, setIsUnitModalOpen] = useState(false);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    setHeaderConfig(getReportHeaderSettings());
    if (isFilesystemAvailable()) {
      listNativeBackupFiles().then(setNativeFileList).catch(() => {});
    }
    if (!isNativePlatform()) {
      initLinkedFileHandle().catch(() => {});
    }
    const unsubscribe = subscribeLinkedFileStatus(setLinkedFileStatus);

    const handleSettingsSyncEvent = () => {
      setSettingsSyncState(getSettingsSyncState());
    };
    const handleRemoteSettingsEvent = () => {
      setHeaderConfig(getReportHeaderSettings());
    };
    window.addEventListener('rama-settings-sync-change', handleSettingsSyncEvent);
    window.addEventListener('rama-org-settings-updated', handleRemoteSettingsEvent);

    return () => {
      unsubscribe();
      window.removeEventListener('rama-settings-sync-change', handleSettingsSyncEvent);
      window.removeEventListener('rama-org-settings-updated', handleRemoteSettingsEvent);
    };
  }, []);

  // Handle Capacitor Filesystem Native Save
  const handleSaveToNativeFileSystem = async () => {
    setNativeStatusMsg('جاري تحفيظ البيانات في مجلد InventoryApp وفي ذاكرة الهاتف...');
    try {
      await exportFullOfflineBackup();
      const files = await listNativeBackupFiles();
      setNativeFileList(files);
      setNativeStatusMsg(`✓ تم حفظ وتنزيل الملف بنجاح!\nالمسار الأول: مجلد التنزيلات (Downloads)\nالمسار الثاني: مجلد (Documents/InventoryApp/full_app_data.json)`);
    } catch (err: any) {
      setNativeStatusMsg(`❌ حدث خطأ أثناء التحفيظ: ${err?.message || err}`);
    }
  };

  // Handle Capacitor Filesystem Native Read
  const handleReadFromNativeFileSystem = async () => {
    setNativeStatusMsg('جاري قراءة واستعادة البيانات من ملفات أندرويد الداخلية...');
    try {
      const items = await readItemsFromNativeFile();
      const sessions = await readSessionsFromNativeFile();

      if ((items && items.length > 0) || (sessions && sessions.length > 0)) {
        if (items && items.length > 0) {
          await saveItemsAsync(items);
        }
        if (sessions && sessions.length > 0) {
          await saveAuditSessionsAsync(sessions);
        }
        setNativeStatusMsg(`✓ تم قراءة واستعادة البيانات بنجاح!\nالأصناف: ${items?.length || 0} - الجلسات: ${sessions?.length || 0}`);
        if (onDataReload) {
          onDataReload();
        } else {
          window.location.reload();
        }
      } else {
        setNativeStatusMsg('⚠️ لم يتم العثور على ملفات أصناف أو جلسات سابقة في مجلد المستندات الخاص بالذاكرة الداخلية.');
      }
    } catch (err: any) {
      setNativeStatusMsg(`❌ فشل قراءة الملفات: ${err?.message || err}`);
    }
  };

  // Browser Direct Local File Handlers
  const handleCreateAndLinkFile = async () => {
    setIsLinkedFileBusy(true);
    setLinkedFileMsg(null);
    try {
      const res = await createAndLinkLocalFile(collectFullAppDataSnapshot);
      if (res.cancelled) return;
      if (res.success) {
        setLinkedFileMsg({
          type: 'success',
          text: `✓ تم إنشاء وربط الملف "${res.fileName}" بنجاح! سيتم حفظ كافة البيانات تلقائياً داخل هذا الملف عند كل تعديل.`
        });
      } else {
        setLinkedFileMsg({ type: 'error', text: res.error || 'تعذر ربط الملف.' });
      }
    } finally {
      setIsLinkedFileBusy(false);
    }
  };

  const handleOpenAndLinkExistingFile = async () => {
    setIsLinkedFileBusy(true);
    setLinkedFileMsg(null);
    try {
      const res = await openAndLinkLocalFile();
      if (res.cancelled) return;
      if (!res.success) {
        setLinkedFileMsg({ type: 'error', text: res.error || 'تعذر فتح الملف.' });
        return;
      }

      if (res.isEmptyFile) {
        const snapshot = await collectFullAppDataSnapshot();
        await writePayloadToLinkedFile(snapshot);
        setLinkedFileMsg({
          type: 'success',
          text: `✓ تم ربط الملف "${res.fileName}" وحفظ بيانات التطبيق الحالية بداخله.`
        });
      } else if (res.data) {
        const applied = await applyFullAppDataSnapshot(res.data);
        setLinkedFileMsg({
          type: 'success',
          text: `✓ تم ربط الملف "${res.fileName}" وتحميل بياناته بنجاح (${applied.itemsCount} صنف، ${applied.sessionsCount} جلسة).`
        });
        if (onDataReload) {
          onDataReload();
        }
      }
    } catch (err: any) {
      setLinkedFileMsg({ type: 'error', text: err?.message || 'حدث خطأ أثناء قراءة الملف.' });
    } finally {
      setIsLinkedFileBusy(false);
    }
  };

  const handleGrantLinkedFilePermission = async () => {
    setIsLinkedFileBusy(true);
    setLinkedFileMsg(null);
    try {
      const res = await requestLinkedFilePermission(collectFullAppDataSnapshot);
      if (res.granted) {
        setLinkedFileMsg({
          type: 'success',
          text: '✓ تم تفعيل صلاحية الكتابة والحفظ التلقائي داخل الملف المربوط بنجاح!'
        });
      } else {
        setLinkedFileMsg({ type: 'error', text: res.error || 'لم يتم منح صلاحية الكتابة.' });
      }
    } finally {
      setIsLinkedFileBusy(false);
    }
  };

  const handleSaveToLinkedFileNow = async () => {
    setIsLinkedFileBusy(true);
    setLinkedFileMsg(null);
    try {
      const snapshot = await collectFullAppDataSnapshot();
      const ok = await writePayloadToLinkedFile(snapshot);
      if (ok) {
        setLinkedFileMsg({
          type: 'success',
          text: `✓ تم حفظ جميع البيانات (${snapshot.items.length} صنف، ${snapshot.sessions.length} جلسة) داخل الملف "${linkedFileStatus.fileName}" الآن.`
        });
      } else {
        setLinkedFileMsg({
          type: 'error',
          text: linkedFileStatus.lastError || 'تعذر الحفظ؛ يرجى تفعيل إذن الكتابة للملف.'
        });
      }
    } finally {
      setIsLinkedFileBusy(false);
    }
  };

  const handleRestoreFromLinkedFile = async () => {
    setIsLinkedFileBusy(true);
    setLinkedFileMsg(null);
    try {
      const res = await readPayloadFromLinkedFile();
      if (!res.success || !res.data) {
        setLinkedFileMsg({ type: 'error', text: res.error || 'تعذر قراءة البيانات من الملف المربوط.' });
        return;
      }
      const applied = await applyFullAppDataSnapshot(res.data);
      setLinkedFileMsg({
        type: 'success',
        text: `✓ تم تحديث التطبيق من الملف المربوط (${applied.itemsCount} صنف، ${applied.sessionsCount} جلسة).`
      });
      if (onDataReload) {
        onDataReload();
      }
    } finally {
      setIsLinkedFileBusy(false);
    }
  };

  const handleUnlinkLocalFile = async () => {
    await unlinkLocalFile();
    setLinkedFileMsg({
      type: 'info',
      text: 'تم فك ربط الملف المحلي. تبقى بياناتك محفوظة بأمان داخل التطبيق.'
    });
  };

  // Manual Settings Sync Handler (Header, Users, Categories, Units, Price History -> Local Storage / Device Documents + Enterprise Cloud)
  const handleManualSettingsSync = async () => {
    setIsManualSettingsSyncing(true);
    setManualSettingsSyncMsg(null);
    try {
      const res = await syncExtraSettingsManuallyNow();
      if (isEnterpriseMode) {
        await pushSettingsToOrg();
      }
      setSettingsSyncState(getSettingsSyncState());
      setManualSettingsSyncMsg({
        type: isEnterpriseMode || res.success ? 'success' : 'error',
        text: isEnterpriseMode
          ? '✓ تمت مزامنة الترويسة والمجموعات ووحدات القياس مع جميع أجهزة الموظفين في المؤسسة بنجاح!'
          : res.message
      });
    } catch (err: any) {
      setManualSettingsSyncMsg({
        type: 'error',
        text: err?.message || 'تعذر مزامنة الإعدادات حالياً.'
      });
    } finally {
      setIsManualSettingsSyncing(false);
    }
  };

  // Excel File Processing
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;
    processFile(selectedFile);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      processFile(droppedFile);
    }
  };

  const processFile = async (selectedFile: File, targetMode: 'replace' | 'append' = importMode) => {
    setFile(selectedFile);
    setLoading(true);
    setError(null);
    setSuccessMessage(null);
    setRejectedExcelRows([]);

    try {
      const result = await parseExcelFileWithValidation(selectedFile, allCurrentItems, targetMode);
      setRejectedExcelRows(result.rejectedRows);

      if (result.totalRows === 0) {
        setError('الملف فارغ أو لا يحتوي على أعمدة صحيحة.');
        setPreviewItems([]);
      } else if (result.validItems.length === 0) {
        setError(`تم فحص ${result.totalRows} سجل ورفضها جميعاً لعدم استيفاء شروط الترقيم ومنع التكرار.`);
        setPreviewItems([]);
      } else {
        setPreviewItems(result.validItems);
      }
    } catch (err: any) {
      setError(err.message || 'حدث خطأ أثناء معالجة ملف الإكسل');
      setPreviewItems([]);
      setRejectedExcelRows([]);
    } finally {
      setLoading(false);
    }
  };

  const handleImportModeChange = (nextMode: 'replace' | 'append') => {
    setImportMode(nextMode);
    if (file) {
      processFile(file, nextMode);
    }
  };

  const handleConfirmImport = () => {
    if (previewItems.length === 0) return;
    onImportItems(previewItems, importMode);
    const skippedText = rejectedExcelRows.length > 0 ? ` (مع استبعاد ${rejectedExcelRows.length} سجل مخالف للقواعد)` : '';
    setSuccessMessage(`تم إستيراد ${previewItems.length} صنف بنجاح في قاعدة البيانات${skippedText}!`);
    setPreviewItems([]);
    setRejectedExcelRows([]);
    setFile(null);
  };

  // Header settings handlers
  const handleSaveHeaderConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    saveReportHeaderSettings(headerConfig);
    if (isEnterpriseMode) {
      await pushSettingsToOrg({ headerSettings: headerConfig }).catch(() => {});
    }
    setHeaderSavedToast(true);
    setTimeout(() => setHeaderSavedToast(false), 3000);
  };

  const handleResetHeaderConfig = async () => {
    if (confirm('هل تريد إعادة تعيين بيانات الترويسة والمخزن إلى الافتراضية؟')) {
      setHeaderConfig(DEFAULT_HEADER_SETTINGS);
      saveReportHeaderSettings(DEFAULT_HEADER_SETTINGS);
      if (isEnterpriseMode) {
        await pushSettingsToOrg({ headerSettings: DEFAULT_HEADER_SETTINGS }).catch(() => {});
      }
      setHeaderSavedToast(true);
      setTimeout(() => setHeaderSavedToast(false), 3000);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const imgFile = e.target.files?.[0];
    if (!imgFile) return;

    try {
      const compressed = await compressLogoImageFile(imgFile);
      setHeaderConfig((prev) => ({ ...prev, logoUrl: compressed }));
    } catch (err: any) {
      alert(err?.message || 'تعذر معالجة صورة الشعار.');
    }
  };

  const handleBranchChange = (index: number, value: string) => {
    const updated = [...headerConfig.branches];
    updated[index] = value;
    setHeaderConfig((prev) => ({ ...prev, branches: updated }));
  };

  const handleAddBranch = () => {
    setHeaderConfig((prev) => ({ ...prev, branches: [...prev.branches, ''] }));
  };

  const handleRemoveBranch = (index: number) => {
    setHeaderConfig((prev) => ({
      ...prev,
      branches: prev.branches.filter((_, i) => i !== index)
    }));
  };

  // JSON Backup File Handler
  const handleJsonBackupFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    try {
      const res = await importFullOfflineBackup(selectedFile);
      alert(`تم استعادة النسخة الاحتياطية بنجاح!\nالأصناف: ${res.itemsCount}\nجلسات الجرد: ${res.sessionsCount}`);
      if (onDataReload) {
        onDataReload();
      } else {
        window.location.reload();
      }
    } catch (err: any) {
      alert(err.message || 'حدث خطأ أثناء استعادة النسخة الاحتياطية.');
    } finally {
      if (jsonFileInputRef.current) jsonFileInputRef.current.value = '';
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4 pb-12">
      <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black text-lg border border-emerald-500/30 shrink-0">
            <SlidersHorizontal className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
              الضبط والتهيئة وإدارة النظام
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                إعدادات شاملة
              </span>
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              استيراد وتصدير إكسل، تهيئة بيانات المخزن والترويسة، والنسخ الاحتياطي المحتفظ به محلياً
            </p>
          </div>
        </div>

        {/* Navigation Sub-Tabs */}
        <div className="flex items-center gap-1 bg-slate-800/90 p-1 rounded-xl border border-slate-700 w-full md:w-auto overflow-x-auto">
          <button
            type="button"
            onClick={() => setIsInstructionsOpen(true)}
            className="w-8 h-8 flex items-center justify-center rounded-lg transition bg-indigo-950/80 hover:bg-indigo-900/80 text-indigo-300 border border-indigo-500/30 cursor-pointer active:scale-95 shrink-0"
            title="تعليمات شاشة الضبط والتهيئة"
            aria-label="تعليمات شاشة الضبط والتهيئة"
          >
            <HelpCircle className="w-4 h-4 text-indigo-300" />
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('import')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeSubTab === 'import'
                ? 'bg-emerald-500 text-slate-950 shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>استيراد وتصدير الأصناف</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('header')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeSubTab === 'header'
                ? 'bg-emerald-500 text-slate-950 shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>بيانات الترويسة والمخزن</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('users')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeSubTab === 'users'
                ? 'bg-emerald-500 text-slate-950 shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>المستخدمين والصلاحيات</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('backup')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeSubTab === 'backup'
                ? 'bg-emerald-500 text-slate-950 shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            <span>النسخ الاحتياطي والنظام</span>
          </button>
        </div>
      </div>

      {/* SUB TAB 1: Excel Import & Export */}
      {activeSubTab === 'import' && (
        <div className="space-y-4">
          
          {/* Action Toolbar */}
          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col md:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">استيراد وتصدير قاعدة بيانات الأصناف</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  تحميل وقراءة ملفات الإكسل (.xlsx, .xls, .csv) المباشرة للربط والأسعار والتكاليف
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => downloadSampleTemplate('batch_db')}
                className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition"
                title="تحميل نموذج بتنسيق التشغيلة وتاريخ الانتهاء والأصناف"
              >
                <Download className="w-3.5 h-3.5" />
                <span>نموذج قاعدة البيانات (التشغيلة والانتهاء)</span>
              </button>

              <button
                onClick={() => downloadSampleTemplate('standard')}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl border border-slate-200 transition"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span>النموذج القياسي</span>
              </button>

              <button
                onClick={() => exportItemsToExcel(allCurrentItems)}
                className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs rounded-xl border border-emerald-200 transition"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span>تصدير البيانات الحالية ({currentItemsCount})</span>
              </button>
            </div>
          </div>

          {/* Dedicated Category Import Card */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950 text-white p-5 rounded-2xl border border-sky-500/30 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center justify-center font-bold shrink-0">
                <FolderTree className="w-5 h-5 text-sky-400" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-white flex items-center gap-2">
                  إستيراد جدول المجموعات والتصنيفات (Categories Excel Import)
                  <span className="text-[10px] bg-sky-500/30 text-sky-200 border border-sky-400/30 px-2 py-0.5 rounded-full">جديد</span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  استيراد جدول المجموعات مع ربط كود/رقم المجموعة باسم المجموعة والمجموعة الرئيسية من إكسيل
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsCategoryModalOpen(true)}
              className="flex items-center gap-2 px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md transition cursor-pointer shrink-0 active:scale-95"
            >
              <FolderTree className="w-4 h-4 text-slate-950" />
              <span>إستيراد المجموعات الآن</span>
            </button>
          </div>

          {/* Dedicated Units Import & Management Card */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-emerald-950 text-white p-5 rounded-2xl border border-emerald-500/30 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center font-bold shrink-0">
                <Scale className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-white flex items-center gap-2">
                  إستيراد وإدارة وحدات القياس (Units of Measurement)
                  <span className="text-[10px] bg-emerald-500/30 text-emerald-200 border border-emerald-400/30 px-2 py-0.5 rounded-full">جديد</span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  استيراد وحدات القياس (حبة، علبة، كرتون، شريط، أمبول، باكت...) من إكسيل أو إضافتها يدوياً
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsUnitModalOpen(true)}
              className="flex items-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md transition cursor-pointer shrink-0 active:scale-95"
            >
              <Scale className="w-4 h-4 text-slate-950" />
              <span>إدارة وحدات القياس</span>
            </button>
          </div>

          {/* Success Notification */}
          {successMessage && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between text-emerald-900">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                <span className="font-bold text-sm">{successMessage}</span>
              </div>
              <button
                onClick={onNavigateToCatalog}
                className="flex items-center gap-1 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
              >
                <span>الانتقال لقائمة الأصناف</span>
                <ArrowRight className="w-4 h-4 rotate-180" />
              </button>
            </div>
          )}

          {/* Supported Columns Schema Guide */}
          <div className="bg-slate-900 text-white p-4 rounded-2xl shadow-sm space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
              <Layers className="w-4 h-4" />
              الصيغ والأعمدة المدعومة للإستيراد والتطابق التلقائي:
            </h4>
            
            <div className="space-y-1">
              <p className="text-[11px] font-bold text-emerald-300">1. صيغة قاعدة البيانات (التشغيلة، تاريخ الانتهاء، الكمية، والأسعار):</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-1.5 text-xs font-semibold text-slate-300">
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center text-emerald-300">رقم الصنف</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center text-emerald-300">اسم الصنف</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center text-amber-300">الوح\ة (الوحدة)</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center">سعر البيع</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center">التكلفة</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center text-sky-300">الكمية</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center text-rose-300">تاريخ الانتهاء</span>
                <span className="bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-center text-purple-300">التشغيلة</span>
              </div>
            </div>

            <div className="space-y-1 pt-1 border-t border-slate-800">
              <p className="text-[11px] font-bold text-slate-400">2. الصيغة القياسية (بالباروكود والاسم الأجنبي والتكلفة الأولية):</p>
              <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                <span className="bg-slate-800/80 px-2 py-0.5 rounded">رقم الصنف</span>
                <span className="bg-slate-800/80 px-2 py-0.5 rounded">اسم الصنف</span>
                <span className="bg-slate-800/80 px-2 py-0.5 rounded">الاسم الأجنبي</span>
                <span className="bg-slate-800/80 px-2 py-0.5 rounded">الوحدة</span>
                <span className="bg-slate-800/80 px-2 py-0.5 rounded">رقم الباركود</span>
                <span className="bg-slate-800/80 px-2 py-0.5 rounded">سعر البيع</span>
              </div>
            </div>
          </div>

          {/* Drop Zone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            className="bg-white border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-6 sm:p-8 text-center transition-all bg-gradient-to-b from-slate-50/50 to-white relative group"
          >
            <input
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleFileChange}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            />

            <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-3 group-hover:scale-110 transition-transform">
              <Upload className="w-7 h-7" />
            </div>

            <h3 className="text-sm sm:text-base font-bold text-slate-800">
              اسحب وأسقط ملف الإكسل هنا، أو اضغط لاختيار ملف من جهازك
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              يدعم كافة صيغ Excel (.xlsx, .xls) وملفات CSV
            </p>

            {file && (
              <div className="mt-3 inline-flex items-center gap-2 px-3 py-1 bg-emerald-100 text-emerald-900 rounded-full text-xs font-bold border border-emerald-300">
                <FileSpreadsheet className="w-4 h-4" />
                <span>الملف المختار: {file.name}</span>
              </div>
            )}
          </div>

          {/* Error */}
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-800 p-4 rounded-xl flex items-center gap-3 text-sm font-bold">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Loading */}
          {loading && (
            <div className="bg-white p-6 rounded-2xl border border-slate-200 text-center space-y-2">
              <RefreshCw className="w-7 h-7 text-emerald-500 animate-spin mx-auto" />
              <p className="text-xs sm:text-sm font-bold text-slate-700">جاري تحليل ملف الإكسل واستخراج الأصناف...</p>
            </div>
          )}

          {/* Rejected Rows Validation Report */}
          {rejectedExcelRows.length > 0 && !loading && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200 pb-2.5">
                <div className="flex items-center gap-2 text-amber-900">
                  <AlertCircle className="w-5 h-5 text-amber-700 shrink-0" />
                  <div>
                    <h3 className="text-sm font-black">
                      سجلات مستبعدة أثناء فحص الإكسل ({rejectedExcelRows.length} صف)
                    </h3>
                    <p className="text-[11px] text-amber-800">
                      تم رفض السجلات التالية تلقائياً تطبيقاً لقواعد منع الأحرف في رقم الصنف ومنع تكرار رقم الصنف أو الباركود:
                    </p>
                  </div>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto border border-amber-200 rounded-xl bg-white">
                <table className="w-full text-right text-xs">
                  <thead className="bg-amber-100/80 text-amber-950 font-bold sticky top-0 border-b border-amber-200">
                    <tr>
                      <th className="py-2 px-3 w-14 text-center">الصف</th>
                      <th className="py-2 px-3">رقم الصنف</th>
                      <th className="py-2 px-3">اسم الصنف</th>
                      <th className="py-2 px-3">الباركود</th>
                      <th className="py-2 px-3">سبب الاستبعاد</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100">
                    {rejectedExcelRows.map((rej, idx) => (
                      <tr key={idx} className="hover:bg-amber-50/50">
                        <td className="py-2 px-3 text-center font-mono font-bold text-slate-600">{rej.rowNumber}</td>
                        <td className="py-2 px-3 font-mono font-bold text-rose-700">{rej.code || '-'}</td>
                        <td className="py-2 px-3 font-bold text-slate-800">{rej.name}</td>
                        <td className="py-2 px-3 font-mono text-slate-600">{rej.barcode || '-'}</td>
                        <td className="py-2 px-3 text-rose-800 font-semibold">{rej.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Preview Table & Confirmation */}
          {previewItems.length > 0 && !loading && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-md overflow-hidden space-y-4 p-5">
              
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                    معاينة الأصناف المستخرجة السليمة ({previewItems.length} صنف)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    تأكد من صحة الأعمدة والبيانات قبل الاعتماد والحفظ
                  </p>
                </div>

                {/* Import Mode selection */}
                <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => handleImportModeChange('replace')}
                    className={`px-3 py-1 rounded-lg transition ${
                      importMode === 'replace'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    استبدال كافة البيانات
                  </button>
                  <button
                    type="button"
                    onClick={() => handleImportModeChange('append')}
                    className={`px-3 py-1 rounded-lg transition ${
                      importMode === 'append'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    دمج وإضافة للبيانات
                  </button>
                </div>
              </div>

              {/* Table */}
              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-100 text-slate-700 sticky top-0 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">رقم الصنف</th>
                      <th className="py-2 px-3">اسم الصنف</th>
                      <th className="py-2 px-3">الوحدة</th>
                      <th className="py-2 px-3 text-center">التشغيلة</th>
                      <th className="py-2 px-3 text-center">تاريخ الانتهاء</th>
                      <th className="py-2 px-3 text-center">الكمية</th>
                      <th className="py-2 px-3 text-center">التكلفة</th>
                      <th className="py-2 px-3 text-center">سعر البيع</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewItems.slice(0, 50).map((item, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="py-1.5 px-3 font-mono font-bold text-slate-900">{item.code}</td>
                        <td className="py-1.5 px-3 font-bold text-slate-800">{item.name}</td>
                        <td className="py-1.5 px-3 text-slate-600">{item.unit}</td>
                        <td className="py-1.5 px-3 text-center font-mono text-purple-700 font-bold">{item.batchNo || '-'}</td>
                        <td className="py-1.5 px-3 text-center font-mono text-rose-600 font-bold">{item.expiryDate || '-'}</td>
                        <td className="py-1.5 px-3 text-center font-mono text-sky-700 font-bold">{item.currentStock ?? item.quantity ?? 0}</td>
                        <td className="py-1.5 px-3 text-center font-bold text-slate-700">{item.initialCost.toFixed(2)}</td>
                        <td className="py-1.5 px-3 text-center font-bold text-emerald-600">{item.sellingPrice.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  onClick={() => {
                    setPreviewItems([]);
                    setRejectedExcelRows([]);
                    setFile(null);
                  }}
                  className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 font-bold text-xs rounded-lg"
                >
                  إلغاء المعاينة
                </button>

                <button
                  onClick={handleConfirmImport}
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs sm:text-sm rounded-xl shadow-md transition cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد إستيراد {previewItems.length} صنف</span>
                </button>
              </div>

            </div>
          )}

        </div>
      )}

      {/* SUB TAB 2: Store & Header Settings */}
      {activeSubTab === 'header' && (
        <form onSubmit={handleSaveHeaderConfig} className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-6 space-y-5">
          
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">إعدادات بيانات الترويسة والمخزن والصيدلية</h2>
                <p className="text-xs text-slate-500">
                  تظهر هذه البيانات في أعلى التقارير المطبوعة وكشوفات الجرد المخزني
                </p>
              </div>
            </div>

            {headerSavedToast && (
              <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold px-3 py-1 rounded-lg animate-pulse">
                ✓ تم حفظ التغييرات بنجاح
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            
            {/* Arabic Name */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                اسم الصيدلية / المؤسسة (بالعربية)
              </label>
              <input
                type="text"
                value={headerConfig.arabicName}
                onChange={(e) => setHeaderConfig({ ...headerConfig, arabicName: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
                required
              />
            </div>

            {/* English Name */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                الاسم بالإنجليزية (English Name)
              </label>
              <input
                type="text"
                value={headerConfig.englishName}
                onChange={(e) => setHeaderConfig({ ...headerConfig, englishName: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 dir-ltr text-right focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {/* Store Name & Store Number */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                اسم المخزن / الفرع المعتمد
              </label>
              <input
                type="text"
                value={headerConfig.storeName || ''}
                onChange={(e) => setHeaderConfig({ ...headerConfig, storeName: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
                placeholder="مثال: مخزن صيدلية الصحة والجمال - بن عبود"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                رقم المخزن
              </label>
              <input
                type="text"
                value={headerConfig.storeNo || ''}
                onChange={(e) => setHeaderConfig({ ...headerConfig, storeNo: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
                placeholder="104"
              />
            </div>

            {/* Tele & Fax */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                أرقام الهاتف / التواصل
              </label>
              <input
                type="text"
                value={headerConfig.teleNo}
                onChange={(e) => setHeaderConfig({ ...headerConfig, teleNo: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                الفاكس / صندوق البريد
              </label>
              <input
                type="text"
                value={headerConfig.faxNo}
                onChange={(e) => setHeaderConfig({ ...headerConfig, faxNo: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

          </div>

          {/* Logo Upload Section */}
          <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50 space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              شعار الصيدلية (Logo)
            </label>
            <div className="flex items-center gap-3">
              {headerConfig.logoUrl ? (
                <div className="relative group shrink-0">
                  <img
                    src={headerConfig.logoUrl}
                    alt="Logo"
                    className="w-16 h-16 object-contain bg-white rounded-lg border border-slate-200 p-1"
                  />
                  <button
                    type="button"
                    onClick={() => setHeaderConfig({ ...headerConfig, logoUrl: '' })}
                    className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-0.5 text-xs shadow-md"
                    title="حذف الشعار"
                  >
                    ×
                  </button>
                </div>
              ) : (
                <div className="w-16 h-16 rounded-lg bg-slate-200 border border-dashed border-slate-300 flex items-center justify-center text-slate-400 shrink-0">
                  <ImageIcon className="w-6 h-6" />
                </div>
              )}

              <div className="flex-1 space-y-1">
                <input
                  type="file"
                  ref={logoInputRef}
                  accept="image/*"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-lg transition"
                >
                  رفع صورة الشعار
                </button>
                <p className="text-[10px] text-slate-400">
                  يفضل اختيار صورة مربعة بخلفية شفافة (PNG) أقل من 2 ميجابايت
                </p>
              </div>
            </div>
          </div>

          {/* Branches Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold text-slate-700">
                الفروع والعناوين المدرجة بالترويسة
              </label>
              <button
                type="button"
                onClick={handleAddBranch}
                className="text-emerald-600 hover:text-emerald-700 text-xs font-bold"
              >
                + إضافة فرع
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {headerConfig.branches.map((branch, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => handleBranchChange(idx, e.target.value)}
                    className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
                    placeholder={`فرع ${idx + 1}`}
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveBranch(idx)}
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Form Controls */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleResetHeaderConfig}
              className="flex items-center gap-1 px-3 py-1.5 text-slate-600 hover:bg-slate-100 font-bold text-xs rounded-xl"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة الترويسة الافتراضية</span>
            </button>

            <button
              type="submit"
              className="flex items-center gap-2 px-6 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs sm:text-sm rounded-xl shadow-md transition cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>حفظ بيانات الترويسة والمخزن</span>
            </button>
          </div>

        </form>
      )}

      {/* SUB TAB 3: Backup & System Management */}
      {activeSubTab === 'backup' && (
        <div className="space-y-4">

          {/* Offline-First Database & Outbox Queue Monitor */}
          <DatabaseFoundationPanel
            itemsCount={currentItemsCount}
            sessionsCount={auditSessions.length}
            onOpenEnterpriseConnect={onOpenEnterpriseConnect}
            onDataReload={onDataReload}
          />

          {/* Configurable API Endpoint & Branch Sync Card (Primary Server Mode) */}
          <div className="bg-slate-900 text-white p-5 rounded-2xl border border-emerald-500/40 shadow-lg space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30 shrink-0">
                  <Server className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-emerald-300">
                    إعدادات الخادم الرئيسي والمزامنة المحلية أولاً (API &amp; Branch Sync)
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    يُحفظ كل عملك محلياً في قاعدة {storageStats.driver === 'sqlite' ? 'SQLite داخل الأندرويد' : 'IndexedDB المحلية'} أولاً ثم يُرسل على دفعات عبر طابور outbox_queue عند توفر الاتصال.
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-emerald-300 self-start sm:self-center shrink-0">
                {cfgProvider === 'api'
                  ? 'خادم API مستقل'
                  : cfgProvider === 'firebase'
                  ? 'Firebase (اختياري)'
                  : 'محلي أوفلاين فقط'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">مصدر المزامنة</label>
                <select
                  value={cfgProvider}
                  onChange={(e) => setCfgProvider(e.target.value as SyncProviderMode)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-bold focus:outline-none focus:border-emerald-500"
                >
                  <option value="none">محلي فقط (بدون خادم)</option>
                  <option value="api">خادم API رئيسي مستقل (موصى به)</option>
                  <option value="firebase">Firebase السحابي (خيار إضافي فقط)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">معرّف الفرع (branch_id)</label>
                <input
                  type="text"
                  value={cfgBranchId}
                  onChange={(e) => setCfgBranchId(e.target.value)}
                  placeholder="branch_main"
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono font-bold text-left focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">حجم الدفعة (batchSize)</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={cfgBatchSize}
                  onChange={(e) => setCfgBatchSize(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono font-bold focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={cfgAutoSync}
                    onChange={(e) => setCfgAutoSync(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span>مزامنة تلقائية عند عودة الشبكة</span>
                </label>
              </div>
            </div>

            {cfgProvider === 'api' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-1">
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    عنوان الخادم الرئيسي (API Base URL)
                  </label>
                  <input
                    type="url"
                    value={cfgApiUrl}
                    onChange={(e) => setCfgApiUrl(e.target.value)}
                    placeholder="https://server.yourcompany.com"
                    dir="ltr"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-emerald-200 font-mono text-left focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    رمز مصادقة اختياري (Bearer Token)
                  </label>
                  <input
                    type="password"
                    value={cfgToken}
                    onChange={(e) => setCfgToken(e.target.value)}
                    placeholder="اختياري حسب الخادم"
                    dir="ltr"
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono text-left focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            )}

            {cfgFeedback && (
              <div
                className={`p-3 rounded-xl text-xs font-bold border ${
                  cfgFeedback.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : cfgFeedback.type === 'warning'
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                    : 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                }`}
              >
                {cfgFeedback.text}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const check = validateApiBaseUrl(cfgApiUrl);
                  if (cfgProvider === 'api' && !check.valid) {
                    setCfgFeedback({ type: 'error', text: check.error || 'عنوان الخادم غير صالح.' });
                    return;
                  }
                  if (cfgProvider === 'api' && !check.normalized) {
                    setCfgFeedback({ type: 'error', text: 'يرجى إدخال عنوان الخادم (API Base URL) عند تفعيل وضع API.' });
                    return;
                  }
                  updateSyncConfig({
                    syncProvider: cfgProvider,
                    apiBaseUrl: check.normalized,
                    branchId: cfgBranchId,
                    batchSize: Number(cfgBatchSize) || 25,
                    autoSyncEnabled: cfgAutoSync,
                    apiAuthToken: cfgToken
                  });
                  setCfgFeedback({
                    type: cfgProvider === 'api' && check.warning ? 'warning' : 'success',
                    text:
                      cfgProvider === 'api' && check.warning
                        ? `تم حفظ الإعدادات. ${check.warning}`
                        : '✓ تم حفظ إعدادات الخادم والفرع والمزامنة بنجاح.'
                  });
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>حفظ إعدادات المزامنة</span>
              </button>

              {cfgProvider === 'api' && (
                <button
                  type="button"
                  disabled={isTestingApi}
                  onClick={async () => {
                    setIsTestingApi(true);
                    setCfgFeedback(null);
                    try {
                      const res = await testApiEndpointConnection(cfgApiUrl, cfgToken);
                      setCfgFeedback({ type: res.ok ? 'success' : 'error', text: res.message });
                    } finally {
                      setIsTestingApi(false);
                    }
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs border border-slate-700 transition cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isTestingApi ? 'animate-spin' : ''}`} />
                  <span>{isTestingApi ? 'جاري الفحص...' : 'اختبار الاتصال (/api/health)'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={isFlushingOutbox}
                onClick={async () => {
                  const res = await triggerOutboxSync(true);
                  setCfgFeedback({
                    type: res.failed > 0 || res.conflicts > 0 ? 'warning' : 'success',
                    text: res.message
                  });
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold text-xs border border-emerald-500/30 transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFlushingOutbox ? 'animate-spin' : ''}`} />
                <span>إرسال الطابور الآن</span>
              </button>
            </div>
          </div>

          {/* Optional Cloud Enterprise Add-on Card (Firebase Isolated) */}
          <div className="bg-gradient-to-br from-slate-900 via-sky-950/70 to-slate-900 text-white p-5 rounded-2xl border border-sky-500/30 shadow-md space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sky-800/50 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center border border-sky-500/30 shrink-0">
                  <Cloud className="w-5 h-5 text-sky-400" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-sky-300">
                    خيار المزامنة السحابية الإضافي (Firebase - اختياري)
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    معزول تماماً كخيار إضافي فقط وليس مصدر الحقيقة الوحيد. لا يعمل إلا إذا اخترت «Firebase السحابي» من إعدادات المزامنة أعلاه.
                  </p>
                </div>
              </div>

              <span
                className={`text-xs px-3 py-1 rounded-full font-bold shrink-0 self-start sm:self-center border ${
                  syncConfig.syncProvider === 'firebase' && isEnterpriseMode
                    ? syncStatus === 'offline'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                {syncConfig.syncProvider === 'firebase' && isEnterpriseMode
                  ? syncStatus === 'offline'
                    ? 'نشط أوفلاين (سيُرسل تلقائياً)'
                    : '✓ Firebase الإضافي نشط'
                  : 'معطّل / اختياري'}
              </span>
            </div>

            {isEnterpriseMode && activeOrg ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3">
                    <span className="text-slate-400 block text-[11px] font-bold">اسم المؤسسة:</span>
                    <span className="text-white font-black text-sm mt-0.5 block">{activeOrg.name}</span>
                  </div>
                  <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3">
                    <span className="text-slate-400 block text-[11px] font-bold">الموظفون المتصلون:</span>
                    <span className="text-emerald-300 font-black text-sm font-mono mt-0.5 flex items-center gap-1.5">
                      <Users className="w-4 h-4" />
                      <span>{orgMembers.length} موظف</span>
                    </span>
                  </div>
                  <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-slate-400 block text-[11px] font-bold">كود المؤسسة (Org ID):</span>
                      <code className="font-mono text-[11px] text-sky-300 truncate block">{activeOrg.id}</code>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(activeOrg.id);
                          setCopiedOrgId(true);
                          setTimeout(() => setCopiedOrgId(false), 2000);
                        } catch {}
                      }}
                      className="p-2 bg-slate-900 hover:bg-slate-700 rounded-lg border border-slate-700 cursor-pointer shrink-0"
                      title="نسخ كود المؤسسة"
                    >
                      {copiedOrgId ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4 text-sky-300" />}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isManualSettingsSyncing}
                    onClick={handleManualSettingsSync}
                    className="flex items-center gap-2 px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl transition cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-4 h-4 ${isManualSettingsSyncing ? 'animate-spin' : ''}`} />
                    <span>مزامنة إعدادات المؤسسة للفريق الآن</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('users')}
                    className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 transition cursor-pointer"
                  >
                    <Users className="w-4 h-4 text-emerald-400" />
                    <span>إدارة ودعوة الموظفين</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-800/70 border border-slate-700 rounded-xl p-3.5 text-xs">
                <p className="text-slate-300 leading-relaxed">
                  لتوصيل أكثر من موظف وجهاز مع مزامنة تلقائية فورية للأصناف والجرد والإعدادات، اربط التطبيق بحساب Google الخاص بالمؤسسة.
                </p>
                {onOpenEnterpriseConnect && (
                  <button
                    type="button"
                    onClick={onOpenEnterpriseConnect}
                    className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black rounded-xl transition cursor-pointer shrink-0"
                  >
                    تفعيل المزامنة المؤسسية
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Native Android Store App Card (APK & Google Play AAB) */}
          <div className="bg-gradient-to-br from-slate-900 via-emerald-950/90 to-slate-900 text-white p-5 rounded-2xl border border-emerald-500/40 shadow-lg space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-800/50 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30 shrink-0">
                  <Smartphone className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-emerald-300">
                    تطبيق أندرويد مستقل للمتجر (APK &amp; Google Play AAB)
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    مخصص للتثبيت على هواتف الموظفين من المتجر أو كملف APK مع مزامنة سحابية وحفظ محلي مستمر.
                  </p>
                </div>
              </div>

              <span className={`text-xs px-3 py-1 rounded-full font-bold shrink-0 self-start sm:self-center border ${
                isNativePlatform()
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
              }`}>
                {isNativePlatform() ? '✓ يعمل كتطبيق أندرويد أصلي' : 'مهيأ لحزم المتجر APK / AAB'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="bg-slate-800/80 border border-slate-700/80 rounded-xl p-3.5 space-y-1.5">
                <span className="font-black text-emerald-300 block">هوية حزمة المتجر</span>
                <p dir="ltr" className="font-mono text-[11px] text-emerald-200 bg-slate-950/70 px-2 py-1 rounded border border-slate-700">
                  com.ramapharmacy.inventory
                </p>
                <p className="text-[11px] text-slate-300">
                  دعم كامل لتنسيق <span className="font-mono text-white">.aab</span> لمتجر Google Play و <span className="font-mono text-white">.apk</span> للتوزيع المباشر على الموظفين.
                </p>
              </div>

              <div className="bg-slate-800/80 border border-slate-700/80 rounded-xl p-3.5 space-y-1.5">
                <span className="font-black text-sky-300 block">مزامنة سحابية + حفظ أوفلاين</span>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  يتزامن تلقائياً مع فريق العمل عبر الإنترنت ويحفظ البيانات محلياً في الجهاز ومجلد <code className="font-mono text-sky-300">Documents/InventoryApp</code> عند الانقطاع.
                </p>
              </div>

              <div className="bg-slate-800/80 border border-slate-700/80 rounded-xl p-3.5 space-y-1.5">
                <span className="font-black text-amber-300 block">تكامل العتاد الأصلي</span>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  ماسح باركود أصلي بالكاميرا (ML Kit) + مشاركة تقارير PDF وملفات Excel والنسخ الاحتياطي مباشرة عبر نظام مشاركة أندرويد.
                </p>
              </div>
            </div>
          </div>

          {/* Sync Policy Card: Auto-Save Operations vs Manual Settings Sync */}
          <div className="bg-slate-900 text-white p-5 rounded-2xl border border-amber-500/30 shadow-md space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-500/30 shrink-0">
                  <Save className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-amber-300">
                    مزامنة الإعدادات والحسابات والتصنيفات للملف (نسخ يدوي)
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    تُحفظ الأصناف وجلسات الجرد تلقائياً، بينما تُنسخ الإعدادات (الترويسة، المستخدمين، المجموعات، الوحدات، وسجل الأسعار) إلى الملف يدوياً عند الطلب.
                  </p>
                </div>
              </div>

              <span
                className={`text-xs px-3 py-1 rounded-full font-bold shrink-0 self-start sm:self-center border ${
                  settingsSyncState.hasUnsyncedChanges
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                }`}
              >
                {settingsSyncState.hasUnsyncedChanges ? 'توجد تعديلات إعدادات غير منسوخة' : '✓ الإعدادات متزامنة'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-[11px] text-slate-400">
                {settingsSyncState.lastSyncedAt ? (
                  <span>آخر نسخ يدوي للإعدادات: <strong className="text-slate-200 font-mono">{new Date(settingsSyncState.lastSyncedAt).toLocaleString('ar-SA')}</strong></span>
                ) : (
                  <span>لم يتم إجراء نسخ يدوي للإعدادات إلى الملف بعد.</span>
                )}
              </div>

              <button
                type="button"
                disabled={isManualSettingsSyncing}
                onClick={handleManualSettingsSync}
                className="flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs rounded-xl shadow-md transition cursor-pointer shrink-0 disabled:opacity-60 active:scale-95"
              >
                <RefreshCw className={`w-4 h-4 ${isManualSettingsSyncing ? 'animate-spin' : ''}`} />
                <span>{isManualSettingsSyncing ? 'جاري النسخ للملف...' : 'نسخ ومزامنة الإعدادات للملف يدوياً الآن'}</span>
              </button>
            </div>

            {manualSettingsSyncMsg && (
              <div
                className={`p-3 rounded-xl text-xs font-semibold border ${
                  manualSettingsSyncMsg.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                }`}
              >
                {manualSettingsSyncMsg.text}
              </div>
            )}
          </div>
          
          {/* Manual App Sync & Refresh Card */}
          <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-950 text-white p-5 rounded-2xl border border-emerald-500/40 shadow-lg space-y-3">
            <div className="flex items-center justify-between border-b border-emerald-800/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9.5 h-9.5 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black border border-emerald-500/30 shrink-0">
                  <RefreshCw className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-emerald-300 flex items-center gap-2">
                    تحديث ومزامنة التطبيق وإعادة التحميل
                    <span className="text-[10px] font-mono font-bold bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 px-2 py-0.5 rounded">
                      تحديث آمن 100%
                    </span>
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    تم إيقاف ميزة "السحب للأسفل للتحديث" تلقائياً لحماية شاشة الجرد ومنع فقدان البيانات غير المحفوظة.
                  </p>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              عند إدخال تعديلات جديدة أو الرغبة في مزامنة النسخة الأخيرة من التطبيق، انقر على الزر أدناه لإعادة تحميل وتحديث التطبيق بأمان تام مع الحفاظ على كافة بيانات الأصناف وجلسات الجرد المحلية.
            </p>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  if (confirm('هل تريد تحديث ومزامنة التطبيق الآن؟ سيتم إعادة تحميل الصفحة مع حفظ جميع البيانات المحلية.')) {
                    window.location.reload();
                  }
                }}
                className="w-full sm:w-auto px-5 py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl shadow-lg transition cursor-pointer flex items-center justify-center gap-2 active:scale-95"
              >
                <RefreshCw className="w-4 h-4 text-slate-950" />
                <span>تحديث التطبيق ومزامنة التغييرات الآن</span>
              </button>
            </div>
          </div>

          {/* Local File Linking Card (Shown only in non-native desktop mode when supported) */}
          {!isNativePlatform() && linkedFileStatus.isSupported && (
          <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 text-white p-5 rounded-2xl border border-indigo-500/40 shadow-lg space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center font-black border border-indigo-500/30 shrink-0">
                  <Link2 className="w-5 h-5 text-indigo-300" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-indigo-200 flex flex-wrap items-center gap-2">
                    ربط التطبيق بملف محلي مباشر على الجهاز (حفظ تلقائي داخل الملف)
                  </h3>
                  <p className="text-xs text-slate-300">
                    اختر ملف <code className="font-mono text-indigo-300">.json</code> على جهازك ليتم حفظ الأصناف وجلسات الجرد بداخله تلقائياً، مع نسخ الإعدادات يدوياً عند الطلب.
                  </p>
                </div>
              </div>

              <span
                className={`text-xs px-3 py-1 rounded-full font-bold shrink-0 self-start sm:self-center border ${
                  linkedFileStatus.isLinked
                    ? linkedFileStatus.needsPermission
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                {linkedFileStatus.isLinked
                  ? linkedFileStatus.needsPermission
                    ? `⚠ مربوط (${linkedFileStatus.fileName}) - بانتظار الإذن`
                    : `✓ مربوط: ${linkedFileStatus.fileName}`
                  : 'غير مربوط بملف'}
              </span>
            </div>

            {linkedFileStatus.isLinked && (
              <div className="bg-slate-800/80 border border-indigo-500/30 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-slate-400 font-bold">الملف المربوط حالياً: </span>
                    <span className="font-mono font-bold text-indigo-300">{linkedFileStatus.fileName}</span>
                    {linkedFileStatus.lastSyncedAt && (
                      <span className="block sm:inline sm:mr-3 text-[11px] text-emerald-400 mt-0.5">
                        آخر حفظ تلقائي: {new Date(linkedFileStatus.lastSyncedAt).toLocaleString('ar-SA')}
                      </span>
                    )}
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none text-slate-200 font-bold">
                    <input
                      type="checkbox"
                      checked={linkedFileStatus.autoSync}
                      onChange={(e) => setLinkedFileAutoSync(e.target.checked)}
                      className="w-4 h-4 accent-indigo-500 rounded cursor-pointer"
                    />
                    <span>حفظ تلقائي فوري داخل الملف</span>
                  </label>
                </div>

                {linkedFileStatus.needsPermission && (
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 bg-amber-500/15 border border-amber-400/30 p-3 rounded-xl">
                    <span className="text-xs text-amber-200">
                      يتطلب تأكيد صلاحية الكتابة داخل الملف المربوط بنقرة واحدة.
                    </span>
                    <button
                      type="button"
                      disabled={isLinkedFileBusy}
                      onClick={handleGrantLinkedFilePermission}
                      className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs rounded-lg transition cursor-pointer shrink-0"
                    >
                      تفعيل إذن الحفظ التلقائي الآن
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isLinkedFileBusy}
                    onClick={handleSaveToLinkedFileNow}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl transition cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{linkedFileStatus.isSyncing ? 'جاري الحفظ...' : 'حفظ داخل الملف الآن'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isLinkedFileBusy}
                    onClick={handleRestoreFromLinkedFile}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs rounded-xl transition cursor-pointer disabled:opacity-60"
                  >
                    <Upload className="w-3.5 h-3.5 text-indigo-300" />
                    <span>قراءة واستعادة من الملف</span>
                  </button>

                  <button
                    type="button"
                    disabled={isLinkedFileBusy}
                    onClick={handleUnlinkLocalFile}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 font-bold text-xs rounded-xl transition cursor-pointer disabled:opacity-60"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>فك الربط</span>
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={isLinkedFileBusy}
                onClick={handleCreateAndLinkFile}
                className="flex items-center justify-center gap-2 px-4 py-3 bg-indigo-500 hover:bg-indigo-400 text-white font-black text-xs rounded-xl shadow-md transition cursor-pointer disabled:opacity-50"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>إنشاء وربط ملف محلي جديد (.json)</span>
              </button>

              <button
                type="button"
                disabled={isLinkedFileBusy}
                onClick={handleOpenAndLinkExistingFile}
                className="flex items-center justify-center gap-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 text-indigo-200 border border-indigo-400/30 font-bold text-xs rounded-xl shadow-md transition cursor-pointer disabled:opacity-50"
              >
                <FolderOpen className="w-4 h-4 text-indigo-300" />
                <span>اختيار وربط ملف موجود وقراءته (.json)</span>
              </button>
            </div>

            {linkedFileMsg && (
              <div
                className={`p-3 rounded-xl text-xs font-semibold border ${
                  linkedFileMsg.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : linkedFileMsg.type === 'error'
                    ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                    : 'bg-slate-800 border-slate-700 text-slate-200'
                }`}
              >
                {linkedFileMsg.text}
              </div>
            )}
          </div>
          )}

          <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-md border border-slate-800 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <HardDrive className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-sm text-emerald-400">حالة التخزين المحلي والنظام بدون إنترنت (Offline First)</h3>
              </div>
              <span className="text-xs bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2.5 py-0.5 rounded-full font-mono font-bold">
                100% Local DB
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              تُحفظ كافة أصناف الصيدلية وجلسات الجرد المخزني بأمان تام محلياً أولاً عبر قاعدة <strong>SQLite</strong> فعلية داخل تطبيق الأندرويد (APK) وعبر بديل آمن (<strong>IndexedDB</strong>) في معاينة المتصفح.
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
              <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/80">
                <span className="text-[10px] text-slate-400 block font-bold">عدد الأصناف المحفوظة:</span>
                <span className="text-base font-black text-emerald-400 font-mono">{currentItemsCount} صنف</span>
              </div>
              <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/80">
                <span className="text-[10px] text-slate-400 block font-bold">جلسات الجرد المسجلة:</span>
                <span className="text-base font-black text-emerald-400 font-mono">{auditSessions.length} جلسات</span>
              </div>
              <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700/80 col-span-2 sm:col-span-1">
                <span className="text-[10px] text-slate-400 block font-bold">نوع التخزين النشط:</span>
                <span className="text-xs font-bold text-white">{storageStats.dbName}</span>
              </div>
            </div>
          </div>

          {/* Capacitor Native Android Filesystem Direct Read/Write Card */}
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 text-white p-5 rounded-2xl border border-emerald-500/30 shadow-lg space-y-4">
            <div className="flex items-center justify-between border-b border-slate-700/80 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black border border-emerald-500/30">
                  <HardDrive className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-emerald-300 flex items-center gap-2">
                    التحفيظ والقراءة المباشرة من ملفات الجهاز (Capacitor Filesystem)
                    <span className="text-[10px] font-mono font-bold bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 px-2 py-0.5 rounded">
                      Android Native FS
                    </span>
                  </h3>
                  <p className="text-xs text-slate-300">
                    كتابة وقراءة الملفات مباشرة في ذاكرة الأندرويد الداخلية (<code className="font-mono text-emerald-400">@capacitor/filesystem</code>)
                  </p>
                </div>
              </div>

              <div className="text-left text-xs">
                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-[10px] ${
                  isFilesystemAvailable()
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                }`}>
                  {isFilesystemAvailable() ? '✓ مفعّل جاهز للعمل' : 'وضع المتصفح (مستعد للأندرويد)'}
                </span>
              </div>
            </div>

            {/* Action Buttons for Capacitor Native Filesystem */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={handleSaveToNativeFileSystem}
                className="flex items-center justify-center gap-2 px-4 py-3 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs rounded-xl shadow-md transition cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>حفظ البيانات في ملفات الجهاز (Write Native)</span>
              </button>

              <button
                type="button"
                onClick={handleReadFromNativeFileSystem}
                className="flex items-center justify-center gap-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold text-xs rounded-xl border border-emerald-500/30 shadow-md transition cursor-pointer"
              >
                <Upload className="w-4 h-4 text-emerald-400" />
                <span>قراءة البيانات من ملفات الجهاز (Read Native)</span>
              </button>
            </div>

            {/* Status Feedback Message */}
            {nativeStatusMsg && (
              <div className="p-3 bg-slate-800/90 rounded-xl border border-slate-700 text-xs font-mono whitespace-pre-wrap leading-relaxed text-emerald-300">
                {nativeStatusMsg}
              </div>
            )}

            {/* File list preview */}
            {nativeFileList.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-1">
                <p className="text-[11px] font-bold text-slate-400">الملفات المحفوظة في مجلد المستندات الأصلي للجهاز:</p>
                <div className="flex flex-wrap gap-1.5">
                  {nativeFileList.map((fName, idx) => (
                    <span key={idx} className="bg-slate-800 px-2 py-1 rounded text-[10px] font-mono text-emerald-300 border border-slate-700">
                      📄 {fName}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Offline JSON Backup Export / Restore Card */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="font-bold text-sm text-slate-900">النسخ الاحتياطي واستعادة البيانات بالكامل (JSON Backup)</h3>
                <p className="text-xs text-slate-500">تصدير ومشاركة نسخة احتياطية شاملة لكافة البيانات عبر تطبيقات الجهاز أو استعادتها</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => exportFullOfflineBackup()}
                className="flex items-center justify-center gap-2 px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تصدير ومشاركة نسخة احتياطية (.json)</span>
              </button>

              <button
                type="button"
                onClick={() => jsonFileInputRef.current?.click()}
                className="flex items-center justify-center gap-2 px-4 py-3 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
              >
                <Upload className="w-4 h-4 text-emerald-400" />
                <span>استعادة نسخة احتياطية من ملف (.json)</span>
              </button>

              <input
                type="file"
                ref={jsonFileInputRef}
                onChange={handleJsonBackupFileChange}
                accept=".json"
                className="hidden"
              />
            </div>
          </div>

          {/* Data Reset Box */}
          <div className="bg-slate-100 p-4 sm:p-5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              <p className="font-bold text-slate-800">إعادة تعيين البيانات وتحميل عينة الأصناف الافتراضية</p>
              <p className="text-slate-500">يقوم باستبدال الأصناف الحالية بعينة تجريبية افتراضية جاهزة للفحص</p>
            </div>
            <button
              type="button"
              onClick={onResetToDefault}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white font-bold rounded-xl hover:bg-slate-800 transition shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              <span>تحميل العينة التجريبية الافتراضية</span>
            </button>
          </div>

        </div>
      )}

      {/* SUB TAB 4: Users & Permissions Management (lazy-loaded) */}
      {activeSubTab === 'users' && (
        <React.Suspense
          fallback={
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs font-bold text-slate-500">
              جاري تحميل إدارة المستخدمين والصلاحيات...
            </div>
          }
        >
          <UsersManagementView
            currentUsername={currentUsername}
            onOpenEnterpriseConnect={onOpenEnterpriseConnect}
          />
        </React.Suspense>
      )}

      {/* Category Import & Management Modal */}
      <CategoryImportModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        onCategoriesUpdated={() => {
          if (isEnterpriseMode) {
            pushSettingsToOrg().catch(() => {});
          }
        }}
      />

      {/* Unit Import & Management Modal */}
      <UnitImportModal
        isOpen={isUnitModalOpen}
        onClose={() => setIsUnitModalOpen(false)}
        onUnitsUpdated={() => {
          if (isEnterpriseMode) {
            pushSettingsToOrg().catch(() => {});
          }
        }}
      />

      {/* Screen Instructions Modal */}
      <ScreenInstructionsModal
        isOpen={isInstructionsOpen}
        onClose={() => setIsInstructionsOpen(false)}
        screenKey="import"
      />

    </div>
  );
};
