import React, { useState, useEffect } from 'react';
import {
  Database,
  Building2,
  Plus,
  Trash2,
  Check,
  History,
  Warehouse,
  Users,
  Package,
  ClipboardList,
  Pencil,
  X,
  RefreshCw,
  AlertTriangle,
  Wifi,
  WifiOff,
  ListChecks,
  CheckCircle2,
  Clock,
  HardDrive,
  Download,
  Upload,
  FileArchive,
  Save
} from 'lucide-react';
import { useEnterprise } from '../contexts/EnterpriseContext';
import type { BranchDoc } from '../utils/enterpriseSync';
import { SyncConflictRecord, OperationJournalEntry } from '../types';
import {
  loadOperationsLogAsync,
  getOperationsLogCountAsync,
  exportFullOfflineBackup,
  importFullOfflineBackup,
  forceFlushStateSnapshotToDiskAsync,
  listNativeBackupFiles,
  restoreFromDeviceDiskBackupAsync,
  isFilesystemAvailable,
  isGzipCompressionSupported,
  getOrCreateDeviceId
} from '../utils/storage';

interface DatabaseFoundationPanelProps {
  itemsCount: number;
  sessionsCount: number;
  onOpenEnterpriseConnect?: () => void;
  onDataReload?: () => void;
}

const CURRENCY_OPTIONS = [
  { code: 'YER', symbol: 'ر.ي', label: 'ريال يمني (ر.ي)' },
  { code: 'SAR', symbol: 'ر.س', label: 'ريال سعودي (ر.س)' },
  { code: 'USD', symbol: '$', label: 'دولار أمريكي ($)' },
  { code: 'AED', symbol: 'د.إ', label: 'درهم إماراتي (د.إ)' }
];

const ENTITY_LABELS: Record<string, string> = {
  org: 'المؤسسة',
  branch: 'فرع / مخزن',
  item: 'صنف',
  session: 'جلسة جرد',
  member: 'موظف',
  settings: 'إعدادات',
  import: 'استيراد'
};

const OPERATION_LABELS: Record<string, string> = {
  upsert: 'إضافة / تعديل',
  delete: 'حذف',
  batch_upsert: 'تحديث جماعي',
  batch_delete: 'حذف جماعي'
};

const PROVIDER_LABELS: Record<string, string> = {
  none: 'محلي أوفلاين فقط',
  api: 'خادم API مستقل',
  firebase: 'Firebase (خيار إضافي)'
};

const JOURNAL_TYPE_LABELS: Record<string, string> = {
  item_add: 'إضافة صنف',
  item_update: 'تعديل صنف',
  item_delete: 'حذف صنف',
  item_batch_delete: 'حذف أصناف',
  item_batch_import: 'استيراد Excel',
  item_clear_all: 'تفريغ الأصناف',
  item_reset_default: 'إعادة افتراضية',
  price_change: 'تعديل أسعار',
  audit_draft_save: 'مسودة جرد',
  audit_session_complete: 'اعتماد جرد',
  audit_session_update: 'تعديل جرد',
  audit_session_delete: 'حذف جرد',
  audit_sessions_batch_delete: 'حذف جلسات',
  settings_update: 'تعديل إعدادات',
  branch_update: 'تعديل فرع',
  backup_restore: 'استعادة نسخة',
  sync_pull: 'سحب مزامنة',
  enterprise_sync: 'مزامنة Firebase',
  custom: 'عملية'
};

export const DatabaseFoundationPanel: React.FC<DatabaseFoundationPanelProps> = ({
  itemsCount,
  sessionsCount,
  onOpenEnterpriseConnect,
  onDataReload
}) => {
  const {
    activeOrg,
    isEnterpriseMode,
    isOrgAdmin,
    orgMembers,
    orgBranches,
    activityLogs,
    updateOrgProfile,
    saveBranch,
    removeBranch,
    isOnline,
    syncConfig,
    storageStats,
    outboxEntries,
    syncConflicts,
    isFlushingOutbox,
    lastFlushMessage,
    triggerOutboxSync,
    resolveConflictItem,
    clearSyncedQueue
  } = useEnterprise();

  const [orgName, setOrgName] = useState(activeOrg?.name || '');
  const [currencyCode, setCurrencyCode] = useState(activeOrg?.currencyCode || 'YER');
  const [phone, setPhone] = useState(activeOrg?.phone || '');
  const [address, setAddress] = useState(activeOrg?.address || '');
  const [savingOrg, setSavingOrg] = useState(false);
  const [orgSavedMsg, setOrgSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [queueMsg, setQueueMsg] = useState('');

  // Branch form state
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchPhone, setBranchPhone] = useState('');
  const [branchIsMain, setBranchIsMain] = useState(false);
  const [savingBranch, setSavingBranch] = useState(false);
  const [showBranchForm, setShowBranchForm] = useState(false);

  // Disk operations journal & backup state
  const [journalEntries, setJournalEntries] = useState<OperationJournalEntry[]>([]);
  const [journalTotalCount, setJournalTotalCount] = useState(0);
  const [deviceBackupFiles, setDeviceBackupFiles] = useState<string[]>([]);
  const [diskBusy, setDiskBusy] = useState(false);
  const [diskMsg, setDiskMsg] = useState('');
  const restoreInputRef = React.useRef<HTMLInputElement>(null);
  const nativeDiskActive = isFilesystemAvailable();
  const gzipSupported = isGzipCompressionSupported();
  const deviceId = getOrCreateDeviceId();

  const openConflicts = syncConflicts.filter((c) => c.status === 'open');

  const refreshDiskJournal = async () => {
    try {
      const [entries, count] = await Promise.all([
        loadOperationsLogAsync(30),
        getOperationsLogCountAsync()
      ]);
      setJournalEntries(entries);
      setJournalTotalCount(count);
      if (nativeDiskActive) {
        const files = await listNativeBackupFiles();
        setDeviceBackupFiles(files.slice(0, 10));
      }
    } catch {}
  };

  useEffect(() => {
    refreshDiskJournal();
    const handler = () => {
      refreshDiskJournal();
    };
    window.addEventListener('rama-operations-log-changed', handler);
    return () => window.removeEventListener('rama-operations-log-changed', handler);
  }, []);

  useEffect(() => {
    if (activeOrg) {
      setOrgName(activeOrg.name || '');
      setCurrencyCode(activeOrg.currencyCode || 'YER');
      setPhone(activeOrg.phone || '');
      setAddress(activeOrg.address || '');
    }
  }, [activeOrg?.id, activeOrg?.name, activeOrg?.currencyCode, activeOrg?.phone, activeOrg?.address]);

  const handleFlushSnapshotToDisk = async () => {
    setErrorMsg('');
    setDiskBusy(true);
    try {
      const res = await forceFlushStateSnapshotToDiskAsync();
      setDiskMsg(
        res.success
          ? `تم الحفظ الفوري لملف الحالة على القرص (${res.location}).`
          : 'تعذر كتابة ملف الحالة على القرص.'
      );
      await refreshDiskJournal();
    } catch (err: any) {
      setErrorMsg(err?.message || 'خطأ أثناء الحفظ الفوري على القرص.');
    } finally {
      setDiskBusy(false);
      setTimeout(() => setDiskMsg(''), 4000);
    }
  };

  const handleExportBackup = async (compressed: boolean) => {
    setErrorMsg('');
    setDiskBusy(true);
    try {
      const res = await exportFullOfflineBackup({ compressed, silent: true });
      if (res.success) {
        setDiskMsg(
          `تم تصدير النسخة الاحتياطية (${res.compressed ? 'JSON.GZ مضغوط' : 'JSON'}): ${res.fileName}`
        );
        await refreshDiskJournal();
      } else {
        setErrorMsg('تعذر تصدير النسخة الاحتياطية.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'حدث خطأ أثناء التصدير.');
    } finally {
      setDiskBusy(false);
      setTimeout(() => setDiskMsg(''), 5000);
    }
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setDiskBusy(true);
    try {
      const res = await importFullOfflineBackup(file);
      setDiskMsg(`تمت الاستعادة بنجاح: ${res.itemsCount} صنف و ${res.sessionsCount} جلسة جرد.`);
      await refreshDiskJournal();
      if (onDataReload) onDataReload();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر استعادة ملف النسخة الاحتياطية.');
    } finally {
      setDiskBusy(false);
      setTimeout(() => setDiskMsg(''), 5000);
    }
  };

  const handleRestoreDeviceFile = async (fileName: string) => {
    setErrorMsg('');
    setDiskBusy(true);
    try {
      const res = await restoreFromDeviceDiskBackupAsync(fileName);
      setDiskMsg(`تمت الاستعادة من القرص (${fileName}): ${res.itemsCount} صنف، ${res.sessionsCount} جلسة.`);
      await refreshDiskJournal();
      if (onDataReload) onDataReload();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر الاستعادة من الملف المحدد.');
    } finally {
      setDiskBusy(false);
      setTimeout(() => setDiskMsg(''), 5000);
    }
  };

  const handleFlushNow = async () => {
    setErrorMsg('');
    const res = await triggerOutboxSync(true);
    setQueueMsg(res.message);
    setTimeout(() => setQueueMsg(''), 4000);
  };

  const handleClearSynced = async () => {
    const removed = await clearSyncedQueue();
    setQueueMsg(removed > 0 ? `تم تنظيف ${removed} سجل متزامن من الطابور.` : 'لا توجد سجلات متزامنة لتنظيفها.');
    setTimeout(() => setQueueMsg(''), 3000);
  };

  const handleResolveConflict = async (
    conflict: SyncConflictRecord,
    resolution: 'keep_local' | 'accept_remote'
  ) => {
    setErrorMsg('');
    try {
      await resolveConflictItem(conflict.id, resolution);
      setQueueMsg(
        resolution === 'keep_local'
          ? 'تم الإبقاء على بيانات الجهاز وإعادة إدراجها في طابور الإرسال.'
          : 'تم اعتماد نسخة الخادم وتحديث السجل المحلي بأمان.'
      );
      if (onDataReload && resolution === 'accept_remote') {
        onDataReload();
      }
      setTimeout(() => setQueueMsg(''), 4000);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر معالجة التعارض.');
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) {
      setErrorMsg('يرجى إدخال اسم المؤسسة.');
      return;
    }
    setErrorMsg('');
    setSavingOrg(true);
    try {
      const chosen = CURRENCY_OPTIONS.find((c) => c.code === currencyCode) || CURRENCY_OPTIONS[0];
      await updateOrgProfile({
        name: orgName.trim(),
        currencyCode: chosen.code,
        currencySymbol: chosen.symbol,
        phone: phone.trim(),
        address: address.trim()
      });
      setOrgSavedMsg('تم حفظ بيانات المؤسسة والعملة في قاعدة البيانات.');
      setTimeout(() => setOrgSavedMsg(''), 3000);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر حفظ بيانات المؤسسة.');
    } finally {
      setSavingOrg(false);
    }
  };

  const resetBranchForm = () => {
    setEditingBranchId(null);
    setBranchCode('');
    setBranchName('');
    setBranchAddress('');
    setBranchPhone('');
    setBranchIsMain(false);
    setShowBranchForm(false);
  };

  const openEditBranch = (branch: BranchDoc) => {
    setEditingBranchId(branch.id);
    setBranchCode(branch.code);
    setBranchName(branch.name);
    setBranchAddress(branch.address || '');
    setBranchPhone(branch.phone || '');
    setBranchIsMain(branch.isMain);
    setShowBranchForm(true);
  };

  const handleInitMainBranch = async () => {
    setErrorMsg('');
    setSavingBranch(true);
    try {
      await saveBranch({
        id: 'branch_main',
        code: 'BR-001',
        name: 'الفرع / المخزن الرئيسي',
        address: activeOrg?.address || '',
        phone: activeOrg?.phone || '',
        isMain: true,
        active: true
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر إنشاء الفرع الرئيسي.');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchCode.trim() || !branchName.trim()) {
      setErrorMsg('يرجى إدخال رمز الفرع واسم الفرع.');
      return;
    }
    setErrorMsg('');
    setSavingBranch(true);
    try {
      await saveBranch({
        id: editingBranchId || undefined,
        code: branchCode.trim(),
        name: branchName.trim(),
        address: branchAddress.trim(),
        phone: branchPhone.trim(),
        isMain: branchIsMain,
        active: true
      });
      resetBranchForm();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر حفظ الفرع.');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleDeleteBranch = async (branch: BranchDoc) => {
    setErrorMsg('');
    try {
      await removeBranch(branch.id);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر حذف الفرع.');
    }
  };

  const formatLogDate = (ts: any) => {
    try {
      const date = ts?.toDate ? ts.toDate() : ts ? new Date(ts) : null;
      if (!date || Number.isNaN(date.getTime())) return '—';
      return date.toLocaleString('ar-SA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '—';
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Local Offline-First Storage Engine & Outbox Queue Dashboard (ALWAYS visible) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-200 shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900">
                قاعدة البيانات المحلية وطابور المزامنة (Offline-First)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                المحرك النشط:{' '}
                <strong className="text-slate-800">
                  {storageStats.driver === 'sqlite'
                    ? 'SQLite محلي فعلي (Android)'
                    : 'بديل محلي آمن (IndexedDB - معاينة المتصفح)'}
                </strong>{' '}
                · الفرع: <code className="font-mono text-emerald-700 font-bold">{syncConfig.branchId}</code> ·{' '}
                المزود: <strong className="text-slate-800">{PROVIDER_LABELS[syncConfig.syncProvider]}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{isOnline ? 'متصل' : 'بدون إنترنت'}</span>
            </span>

            <button
              type="button"
              onClick={handleFlushNow}
              disabled={isFlushingOutbox}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFlushingOutbox ? 'animate-spin' : ''}`} />
              <span>{isFlushingOutbox ? 'جاري الإرسال...' : 'مزامنة الطابور'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-bold">
              <Package className="w-3.5 h-3.5" />
              <span>الأصناف المحلية</span>
            </div>
            <div className="text-lg font-black text-slate-900 mt-1">{itemsCount}</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-bold">
              <ClipboardList className="w-3.5 h-3.5" />
              <span>الجلسات المحلية</span>
            </div>
            <div className="text-lg font-black text-slate-900 mt-1">{sessionsCount}</div>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-amber-700 text-[11px] font-bold">
              <Clock className="w-3.5 h-3.5" />
              <span>معلّق (pending)</span>
            </div>
            <div className="text-lg font-black text-amber-800 mt-1">{storageStats.pendingCount}</div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-emerald-700 text-[11px] font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>متزامن (synced)</span>
            </div>
            <div className="text-lg font-black text-emerald-800 mt-1">{storageStats.syncedCount}</div>
          </div>
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 col-span-2 sm:col-span-1">
            <div className="flex items-center gap-1.5 text-rose-700 text-[11px] font-bold">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>تعارضات (conflict)</span>
            </div>
            <div className="text-lg font-black text-rose-800 mt-1">{openConflicts.length}</div>
          </div>
        </div>

        {storageStats.lastError && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-3 py-2 text-xs font-bold">
            {storageStats.lastError}
          </div>
        )}
        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-3 py-2 text-xs font-bold">
            {errorMsg}
          </div>
        )}
        {(queueMsg || lastFlushMessage) && (
          <div className="bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-bold">
            {queueMsg || lastFlushMessage}
          </div>
        )}

        {/* Conflicts Resolver (Never wipes local device data) */}
        {openConflicts.length > 0 && (
          <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-rose-800">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <h3 className="text-xs font-black">
                تعارضات مسجّلة تحتاج مراجعتك ({openConflicts.length}) — بيانات جهازك محفوظة بالكامل ولم تُحذف
              </h3>
            </div>
            <div className="space-y-2">
              {openConflicts.map((cf) => (
                <div
                  key={cf.id}
                  className="bg-white border border-rose-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-black text-slate-900">
                      {ENTITY_LABELS[cf.entity_type] || cf.entity_type} · {cf.entity_id}
                    </div>
                    <div className="text-[11px] text-rose-700 mt-0.5">{cf.reason}</div>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5 truncate">
                      branch: {cf.branch_id} · tx: {cf.client_tx_id}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleResolveConflict(cf, 'keep_local')}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                    >
                      الإبقاء على المحلي
                    </button>
                    {cf.remote_payload && (
                      <button
                        type="button"
                        onClick={() => handleResolveConflict(cf, 'accept_remote')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        اعتماد البعيد
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Recent Outbox Queue Inspector */}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-black text-slate-800">
              <ListChecks className="w-4 h-4 text-emerald-600" />
              <span>طابور الإرسال (outbox_queue)</span>
            </div>
            {storageStats.syncedCount > 0 && (
              <button
                type="button"
                onClick={handleClearSynced}
                className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                تنظيف السجلات المتزامنة
              </button>
            )}
          </div>
          {outboxEntries.length === 0 ? (
            <p className="text-xs text-slate-500 p-3.5">
              الطابور فارغ حالياً. أي إضافة أو تعديل على الأصناف أو جلسات الجرد سيُحفظ محلياً أولاً ويظهر هنا قبل الإرسال.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {outboxEntries.slice(0, 25).map((entry) => (
                <div
                  key={entry.client_tx_id}
                  className="px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {ENTITY_LABELS[entry.entity_type] || entry.entity_type} ·{' '}
                      {OPERATION_LABELS[entry.operation] || entry.operation} ({entry.entity_id})
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 truncate">
                      {entry.branch_id} · {entry.client_tx_id}
                      {entry.attempts > 0 ? ` · محاولات: ${entry.attempts}` : ''}
                    </div>
                    {entry.last_error && (
                      <div className="text-[11px] text-rose-600 mt-0.5 truncate">{entry.last_error}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                        entry.sync_status === 'synced'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : entry.sync_status === 'conflict'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {entry.sync_status}
                    </span>
                    <span className="text-[10px] text-slate-400 whitespace-nowrap">
                      {formatLogDate(entry.updated_at)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 1.5 Cumulative Disk Operations Journal & Backup/Restore */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center border border-slate-200 shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                سجل العمليات التراكمي والنسخ الاحتياطي على القرص ({journalTotalCount})
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                المسار:{' '}
                <code className="font-mono text-slate-700 font-bold">
                  {nativeDiskActive
                    ? 'Documents/InventoryApp/operations_log.jsonl'
                    : 'OfflineInventorySystem (بديل IndexedDB للمتصفح)'}
                </code>{' '}
                · الجهاز: <code className="font-mono text-slate-700">{deviceId}</code>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={diskBusy}
              onClick={handleFlushSnapshotToDisk}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[11px] font-bold transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ فوري</span>
            </button>
            <button
              type="button"
              disabled={diskBusy}
              onClick={() => handleExportBackup(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير JSON</span>
            </button>
            {gzipSupported && (
              <button
                type="button"
                disabled={diskBusy}
                onClick={() => handleExportBackup(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-[11px] font-bold transition cursor-pointer"
              >
                <FileArchive className="w-3.5 h-3.5" />
                <span>نسخة مضغوطة</span>
              </button>
            )}
            <button
              type="button"
              disabled={diskBusy}
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[11px] font-bold transition cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>استعادة</span>
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,.gz,.gzip,application/json,application/gzip"
              onChange={handleRestoreFileChange}
              className="hidden"
            />
          </div>
        </div>

        {diskMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-xs font-bold">
            {diskMsg}
          </div>
        )}

        {nativeDiskActive && deviceBackupFiles.length > 0 && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-1.5">
            <div className="text-[11px] font-bold text-slate-700">
              النسخ المحفوظة داخل مجلد Documents/InventoryApp:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {deviceBackupFiles.map((fname) => (
                <button
                  key={fname}
                  type="button"
                  disabled={diskBusy}
                  onClick={() => handleRestoreDeviceFile(fname)}
                  className="text-[10px] font-mono bg-white hover:bg-emerald-50 hover:border-emerald-300 border border-slate-200 text-slate-700 px-2 py-1 rounded-lg transition cursor-pointer"
                  title="اضغط للاستعادة من هذه النسخة"
                >
                  {fname}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between text-xs font-black text-slate-800">
            <span className="flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-slate-600" />
              <span>أحدث العمليات المسجّلة على القرص</span>
            </span>
            <button
              type="button"
              onClick={refreshDiskJournal}
              className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
            >
              تحديث
            </button>
          </div>
          {journalEntries.length === 0 ? (
            <p className="text-xs text-slate-500 p-3">
              لا توجد عمليات مسجّلة بعد. ستُضاف كل عملية (إضافة، تعديل، حذف، جرد، سعر) فوراً إلى السجل التراكمي.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {journalEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {JOURNAL_TYPE_LABELS[entry.operation_type] || entry.operation_type} — {entry.summary}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      المستخدم: <strong>{entry.user?.name || 'مستخدم'}</strong> · الجهاز:{' '}
                      <span className="font-mono">{entry.device_id}</span> · الفرع:{' '}
                      <span className="font-mono">{entry.branch_id}</span>
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                    {formatLogDate(entry.timestamp)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 2. Optional Firebase Enterprise Metadata Section */}
      {!isEnterpriseMode || !activeOrg ? (
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs sm:text-sm font-black text-slate-900">
                إدارة المؤسسة والفروع السحابية (خيار Firebase الإضافي)
              </h3>
              <p className="text-[11px] text-slate-600 mt-0.5">
                التطبيق يعمل الآن بالكامل محلياً بدون اعتماد على Firebase. يمكنك ربط مؤسسة سحابية فقط إذا رغبت باستخدام Firebase كخيار مزامنة إضافي.
              </p>
            </div>
            {onOpenEnterpriseConnect && (
              <button
                type="button"
                onClick={onOpenEnterpriseConnect}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition shrink-0 cursor-pointer"
              >
                ربط Firebase (اختياري)
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Organization Profile & Currency */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-black text-slate-900">
                  هوية المؤسسة والعملة المعتمدة ({orgMembers.length} موظف)
                </h3>
              </div>
              {orgSavedMsg && (
                <span className="text-xs font-bold text-emerald-700 flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  <span>{orgSavedMsg}</span>
                </span>
              )}
            </div>
            <form onSubmit={handleSaveOrg} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">اسم المؤسسة</label>
                <input
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  disabled={!isOrgAdmin}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold focus:outline-none focus:border-emerald-500 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">العملة الأساسية</label>
                <select
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value)}
                  disabled={!isOrgAdmin}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white focus:outline-none focus:border-emerald-500 disabled:bg-slate-100"
                >
                  {CURRENCY_OPTIONS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">هاتف المؤسسة</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={!isOrgAdmin}
                  placeholder="مثال: 770000000"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold focus:outline-none focus:border-emerald-500 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">العنوان الرئيسي</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  disabled={!isOrgAdmin}
                  placeholder="المدينة - الشارع"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold focus:outline-none focus:border-emerald-500 disabled:bg-slate-100"
                />
              </div>
              {isOrgAdmin && (
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingOrg}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold transition cursor-pointer"
                  >
                    {savingOrg ? 'جاري الحفظ...' : 'حفظ بيانات المؤسسة والعملة'}
                  </button>
                </div>
              )}
            </form>
          </div>

          {/* Branches & Warehouses Management */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Warehouse className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-black text-slate-900">الفروع والمخازن ({orgBranches.length})</h3>
              </div>
              <div className="flex items-center gap-2">
                {isOrgAdmin && orgBranches.length === 0 && (
                  <button
                    type="button"
                    onClick={handleInitMainBranch}
                    disabled={savingBranch}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
                  >
                    تهيئة الفرع الرئيسي تلقائياً
                  </button>
                )}
                {isOrgAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      resetBranchForm();
                      setBranchCode(`BR-${String(orgBranches.length + 1).padStart(3, '0')}`);
                      setShowBranchForm(true);
                    }}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة فرع</span>
                  </button>
                )}
              </div>
            </div>

            {showBranchForm && isOrgAdmin && (
              <form onSubmit={handleSaveBranch} className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-800">
                    {editingBranchId ? 'تعديل فرع / مخزن' : 'إضافة فرع / مخزن جديد'}
                  </span>
                  <button
                    type="button"
                    onClick={resetBranchForm}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={branchCode}
                    onChange={(e) => setBranchCode(e.target.value)}
                    placeholder="رمز الفرع (BR-001)"
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                  />
                  <input
                    type="text"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="اسم الفرع أو المخزن"
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                  />
                  <input
                    type="text"
                    value={branchPhone}
                    onChange={(e) => setBranchPhone(e.target.value)}
                    placeholder="الهاتف (اختياري)"
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                  />
                  <input
                    type="text"
                    value={branchAddress}
                    onChange={(e) => setBranchAddress(e.target.value)}
                    placeholder="العنوان (اختياري)"
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={branchIsMain}
                      onChange={(e) => setBranchIsMain(e.target.checked)}
                    />
                    <span>تعيين كفرع / مخزن رئيسي</span>
                  </label>
                  <button
                    type="submit"
                    disabled={savingBranch}
                    className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    {savingBranch ? 'جاري الحفظ...' : 'حفظ الفرع'}
                  </button>
                </div>
              </form>
            )}

            {orgBranches.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                لا توجد فروع مسجلة بعد. اضغط «تهيئة الفرع الرئيسي تلقائياً» لإنشاء أول مخزن.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {orgBranches.map((br) => (
                  <div
                    key={br.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-slate-500">{br.code}</span>
                        <span className="text-xs font-black text-slate-900 truncate">{br.name}</span>
                        {br.isMain && (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                            رئيسي
                          </span>
                        )}
                      </div>
                      {(br.address || br.phone) && (
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {[br.address, br.phone].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                    {isOrgAdmin && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditBranch(br)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                          title="تعديل"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {!br.isMain && (
                          <button
                            type="button"
                            onClick={() => handleDeleteBranch(br)}
                            className="p-1.5 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                            title="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Immutable Operational Activity Log */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-black text-slate-900">
                سجل العمليات الموثّق ({activityLogs.length})
              </h3>
            </div>
            {activityLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                لا توجد عمليات مسجلة بعد في السجل السحابي الاختياري.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                {activityLogs.map((log) => (
                  <div
                    key={log.id}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900">{log.summary}</span>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {log.actorName} · {ENTITY_LABELS[log.entityType] || log.entityType}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                      {formatLogDate(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
