import React, { useState, useEffect, useTransition, useRef } from 'react';
import { Item, AuditSession, PriceChangeRecord } from './types';
import {
  Package,
  Plus,
  Search,
  ClipboardCheck,
  BarChart3,
  SlidersHorizontal
} from 'lucide-react';
import {
  loadItemsAsync,
  saveItemsAsync,
  loadAuditSessionsAsync,
  saveAuditSessionsAsync,
  loadActiveAuditSessionAsync,
  saveActiveAuditSessionAsync,
  resetToDefaultData,
  collectFullAppDataSnapshot,
  clearEnterpriseLocalCache,
  recordOperationJournalEntry
} from './utils/storage';
import { logMultiplePriceChanges } from './utils/priceHistory';
import { Header } from './components/Header';
import { ItemCatalog } from './components/ItemCatalog';
import { ItemDefinitionsView } from './components/ItemDefinitionsView';
import { ItemInquiryView } from './components/ItemInquiryView';
import { SettingsView } from './components/SettingsView';
import { StockAudit } from './components/StockAudit';
import { AuditReports } from './components/AuditReports';
import { ReportHeaderSettingsModal } from './components/ReportHeader';
import { LoginModal } from './components/LoginModal';
import { hasUserPermission, ALL_PERMISSIONS } from './utils/userUtils';
import { useEnterprise } from './contexts/EnterpriseContext';
import { stampSyncMetadata, createClientTxId, sanitizeRecordId } from './utils/syncConfig';
import { enqueueSyncOperation, flushOutboxQueue } from './utils/outboxSync';

export default function App() {
  const {
    authReady,
    firebaseUser,
    activeOrg,
    myMembership,
    remoteItems,
    remoteSessions,
    isEnterpriseMode,
    setSyncStatus,
    signOutEnterprise,
    pushSettingsToOrg,
    logActivity,
    syncConfig,
    refreshOutboxState
  } = useEnterprise();

  const [items, setItems] = useState<Item[]>([]);
  const [auditSessions, setAuditSessions] = useState<AuditSession[]>([]);
  const [showEnterpriseModal, setShowEnterpriseModal] = useState(false);
  const [settingsSubTab, setSettingsSubTab] = useState<'import' | 'header' | 'backup' | 'users'>('import');
  const draftSyncTimerRef = useRef<any>(null);

  // Local authentication state (for single-device fallback mode)
  const [localUser, setLocalUser] = useState<{
    username: string;
    role: string;
    permissions?: string[];
  } | null>(() => {
    try {
      const mode = localStorage.getItem('rama_mode');
      if (mode === 'enterprise') return null;

      const session = sessionStorage.getItem('rama_auth_session');
      if (session) return JSON.parse(session);
      const persistent = localStorage.getItem('rama_auth_session');
      if (persistent) return JSON.parse(persistent);

      const isStandalone =
        typeof window !== 'undefined' &&
        (window.matchMedia('(display-mode: standalone)').matches ||
          (window.navigator as any)?.standalone === true);
      const autoLogin = typeof localStorage !== 'undefined' && localStorage.getItem('rama_auto_login');

      if (isStandalone || autoLogin === 'true') {
        const defaultAdmin = {
          username: 'admin',
          role: 'مدير النظام',
          permissions: ALL_PERMISSIONS.map((p) => p.key),
          loginTime: new Date().toISOString()
        };
        try {
          localStorage.setItem('rama_auth_session', JSON.stringify(defaultAdmin));
          sessionStorage.setItem('rama_auth_session', JSON.stringify(defaultAdmin));
        } catch {}
        return defaultAdmin;
      }
    } catch {}
    return null;
  });

  // Effective user merges Enterprise RBAC membership when connected
  const currentUser =
    isEnterpriseMode && myMembership
      ? {
          username: myMembership.displayName || myMembership.email,
          role: myMembership.role,
          permissions: myMembership.isAdmin
            ? ALL_PERMISSIONS.map((p) => p.key)
            : myMembership.permissions || []
        }
      : localUser;

  const handleLoginSuccess = (username: string, role: string, permissions?: string[]) => {
    const finalPerms =
      permissions && permissions.length > 0 ? permissions : ALL_PERMISSIONS.map((p) => p.key);
    setLocalUser({ username, role, permissions: finalPerms });
  };

  const handleLogout = async () => {
    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    const wasEnterprise = isEnterpriseMode || Boolean(firebaseUser);
    try {
      localStorage.removeItem('rama_auth_session');
      localStorage.removeItem('rama_auto_login');
      localStorage.removeItem('rama_mode');
      sessionStorage.removeItem('rama_auth_session');
    } catch {}
    setLocalUser(null);
    if (wasEnterprise) {
      await clearEnterpriseLocalCache().catch(() => {});
      setItems([]);
      setAuditSessions([]);
      setActiveAuditSession(null);
      await signOutEnterprise().catch(() => {});
    }
  };

  // Persistent tab state
  const [activeTab, setActiveTabState] = useState<
    'catalog' | 'definitions' | 'inquiry' | 'import' | 'audit' | 'reports'
  >(() => {
    try {
      const saved = localStorage.getItem('rama_pharmacy_active_tab');
      if (saved && ['catalog', 'definitions', 'inquiry', 'import', 'audit', 'reports'].includes(saved)) {
        return saved as any;
      }
      const hash = window.location.hash.replace('#', '');
      if (hash && ['catalog', 'definitions', 'inquiry', 'import', 'audit', 'reports'].includes(hash)) {
        return hash as any;
      }
    } catch {}
    return 'catalog';
  });

  const [, startTransition] = useTransition();

  const tabPermissionsMap: Record<string, string> = {
    catalog: 'view_catalog',
    definitions: 'edit_items',
    inquiry: 'view_inquiry',
    audit: 'run_audit',
    reports: 'view_reports',
    import: 'manage_settings'
  };

  const setActiveTab = (
    tab: 'catalog' | 'definitions' | 'inquiry' | 'import' | 'audit' | 'reports'
  ) => {
    const requiredPermission = tabPermissionsMap[tab];
    // Allow users management access via 'import' tab if user holds either manage_settings or manage_users
    const isPermitted =
      tab === 'import'
        ? hasUserPermission(currentUser, 'manage_settings') ||
          hasUserPermission(currentUser, 'manage_users')
        : !requiredPermission || hasUserPermission(currentUser, requiredPermission);

    if (currentUser && !isPermitted) {
      alert(
        `عذراً، ليس لديك صلاحية الوصول لتبويب (${
          tab === 'catalog'
            ? 'الكتالوج والمخزون'
            : tab === 'definitions'
            ? 'بيانات وتعريف الأصناف'
            : tab === 'inquiry'
            ? 'الاستعلام والباركود'
            : tab === 'audit'
            ? 'الجرد الميداني'
            : tab === 'reports'
            ? 'التقارير المالية'
            : 'الضبط والتهيئة'
        }). يرجى التواصل مع مدير المؤسسة.`
      );
      return;
    }

    startTransition(() => {
      setActiveTabState(tab);
    });

    try {
      localStorage.setItem('rama_pharmacy_active_tab', tab);
    } catch {}
    const targetUrl = `${window.location.pathname}${window.location.search}#${tab}`;
    if (window.location.hash !== `#${tab}`) {
      window.history.pushState({ tab }, '', targetUrl);
    }
  };

  const [isHeaderSettingsOpen, setIsHeaderSettingsOpen] = useState(false);
  const [activeAuditSession, setActiveAuditSession] = useState<AuditSession | null>(null);

  // Sync remote Firestore data into React state only when Firebase optional provider is explicitly selected
  useEffect(() => {
    if (isEnterpriseMode && syncConfig.syncProvider === 'firebase' && remoteItems !== null) {
      setItems(remoteItems);
    }
  }, [isEnterpriseMode, syncConfig.syncProvider, remoteItems]);

  useEffect(() => {
    if (isEnterpriseMode && syncConfig.syncProvider === 'firebase' && remoteSessions !== null) {
      setAuditSessions(remoteSessions);
    }
  }, [isEnterpriseMode, syncConfig.syncProvider, remoteSessions]);

  // Close enterprise modal automatically when enterprise mode becomes active
  useEffect(() => {
    if (isEnterpriseMode && showEnterpriseModal) {
      setShowEnterpriseModal(false);
    }
  }, [isEnterpriseMode, showEnterpriseModal]);

  // Sync hash and handle browser/mobile back button (popstate)
  useEffect(() => {
    try {
      const saved = localStorage.getItem('rama_pharmacy_active_tab') || activeTab;
      const targetUrl = `${window.location.pathname}${window.location.search}#${saved}`;
      window.history.replaceState({ tab: saved }, '', targetUrl);
    } catch {}

    const handlePopState = (e: PopStateEvent) => {
      if ((window as any).__modalHandledPopState) {
        (window as any).__modalHandledPopState = false;
        return;
      }

      const validTabs = ['catalog', 'definitions', 'inquiry', 'import', 'audit', 'reports'];
      const hash = window.location.hash.replace('#', '');

      let targetTab: any = null;
      if (hash && validTabs.includes(hash)) {
        targetTab = hash;
      } else if (e.state && e.state.tab && validTabs.includes(e.state.tab)) {
        targetTab = e.state.tab;
      }

      if (targetTab) {
        setActiveTabState(targetTab);
        try {
          localStorage.setItem('rama_pharmacy_active_tab', targetTab);
        } catch {}
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Prevent unintended global page reloads
  useEffect(() => {
    const handleGlobalSubmit = (e: Event) => {
      e.preventDefault();
    };
    const handleGlobalClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement)?.closest('a');
      if (target) {
        const href = target.getAttribute('href');
        if (!href || href === '#' || href === '' || href.startsWith('javascript:')) {
          e.preventDefault();
        }
      }
    };
    window.addEventListener('submit', handleGlobalSubmit, false);
    window.addEventListener('click', handleGlobalClick, true);
    return () => {
      window.removeEventListener('submit', handleGlobalSubmit, false);
      window.removeEventListener('click', handleGlobalClick, true);
    };
  }, []);

  // Warn before closing if unsaved audit records exist
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (activeAuditSession?.records && activeAuditSession.records.length > 0) {
        e.preventDefault();
        e.returnValue =
          'هناك سجلات جرد جارية وبيانات غير معتمدة. هل أنت متأكد من رغبتك في المغادرة؟';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [activeAuditSession]);

  // Reload all data from local IndexedDB storage
  const reloadAllData = async () => {
    try {
      const loadedItemsList = await loadItemsAsync();
      setItems(loadedItemsList);

      const loadedSessionsList = await loadAuditSessionsAsync();
      setAuditSessions(loadedSessionsList);

      const draftSession = await loadActiveAuditSessionAsync();
      if (draftSession) {
        setActiveAuditSession(draftSession);
      } else {
        const newSession: AuditSession = {
          id: `audit-${Date.now()}`,
          title: `جرد مخزني - ${new Date().toLocaleDateString('ar-SA')}`,
          date: new Date().toISOString().split('T')[0],
          status: 'active',
          auditorName: currentUser?.username || 'مسؤول الجرد',
          records: []
        };
        setActiveAuditSession(newSession);
        await saveActiveAuditSessionAsync(newSession);
      }
    } catch (err) {
      console.error('Error reloading offline data:', err);
    }
  };

  useEffect(() => {
    reloadAllData();
  }, []);

  // Save items locally
  const handleUpdateItems = async (newItems: Item[]) => {
    setItems(newItems);
    await saveItemsAsync(newItems);
  };

  // Update active draft audit session locally + write journal + optional debounced Firebase sync when opted in
  const draftJournalTimerRef = useRef<any>(null);
  const handleUpdateActiveAuditSession = async (session: AuditSession) => {
    setActiveAuditSession(session);
    await saveActiveAuditSessionAsync(session);

    if (draftJournalTimerRef.current) clearTimeout(draftJournalTimerRef.current);
    draftJournalTimerRef.current = setTimeout(() => {
      recordOperationJournalEntry({
        operationType: 'audit_draft_save',
        entityType: 'session',
        entityId: session.id,
        summary: `حفظ مسودة جرد: ${session.title} (${session.records?.length || 0} سجل)`,
        data: {
          title: session.title,
          recordsCount: session.records?.length || 0,
          lastRecord: session.records?.length ? session.records[0] : undefined
        },
        user: {
          id: currentUser?.id,
          name: currentUser?.username || session.auditorName || 'مسؤول الجرد',
          role: currentUser?.role
        },
        clientTxId: session.client_tx_id,
        branchId: session.branch_id || syncConfig.branchId,
        syncStatus: 'pending'
      }).catch(() => {});
    }, 300);

    if (
      isEnterpriseMode &&
      syncConfig.syncProvider === 'firebase' &&
      activeOrg &&
      firebaseUser &&
      session.records &&
      session.records.length > 0
    ) {
      if (draftSyncTimerRef.current) clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = setTimeout(async () => {
        try {
          setSyncStatus('syncing');
          const { upsertOrgSession } = await import('./utils/enterpriseSync');
          await upsertOrgSession(activeOrg.id, firebaseUser.uid, session);
          setSyncStatus(navigator.onLine ? 'synced' : 'offline');
        } catch {
          setSyncStatus('error');
        }
      }, 1200);
    }
  };

  // Enqueue mutation locally into outbox_queue FIRST, then trigger non-blocking background flush
  const queueAndMaybeSync = async (params: {
    entityType: 'item' | 'session';
    entityId: string;
    operation: 'upsert' | 'delete' | 'batch_upsert' | 'batch_delete';
    payload: any;
    branchId?: string;
    clientTxId?: string;
  }) => {
    await enqueueSyncOperation(params);
    refreshOutboxState().catch(() => {});
    if (syncConfig.autoSyncEnabled && syncConfig.syncProvider !== 'none' && navigator.onLine) {
      flushOutboxQueue({ force: false })
        .then(() => refreshOutboxState())
        .catch(() => {});
    }
  };

  // Helper to run optional Firebase cloud activity/price logs safely
  const isFirebaseOptionalActive = Boolean(
    isEnterpriseMode && activeOrg && firebaseUser && syncConfig.syncProvider === 'firebase'
  );

  const runCloudMutation = async (fn: () => Promise<void>) => {
    if (!isFirebaseOptionalActive) return;
    setSyncStatus('syncing');
    try {
      await fn();
      setSyncStatus(navigator.onLine ? 'synced' : 'offline');
    } catch (err) {
      console.error('Optional cloud sync error:', err);
      setSyncStatus(navigator.onLine ? 'error' : 'offline');
    }
  };

  // Add single item (Offline-First: stamp metadata -> save locally -> outbox queue -> optional background sync)
  const handleAddItem = (item: Item) => {
    const stamped = stampSyncMetadata(item, 'pending', syncConfig.branchId, createClientTxId('item'));
    const updated = [stamped, ...items];
    handleUpdateItems(updated);
    queueAndMaybeSync({
      entityType: 'item',
      entityId: stamped.id,
      operation: 'upsert',
      payload: stamped,
      branchId: stamped.branch_id,
      clientTxId: stamped.client_tx_id
    }).catch(() => {});
    recordOperationJournalEntry({
      operationType: 'item_add',
      entityType: 'item',
      entityId: stamped.id,
      summary: `إضافة صنف: ${stamped.name} (${stamped.code})`,
      data: stamped,
      user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
      clientTxId: stamped.client_tx_id,
      branchId: stamped.branch_id
    }).catch(() => {});
    if (isFirebaseOptionalActive) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'item_created',
          entityType: 'item',
          entityId: stamped.id,
          summary: `إضافة صنف جديد: ${stamped.name} (${stamped.code})`
        });
      });
    }
  };

  // Edit single item (and sibling items sharing same code)
  const handleUpdateSingleItem = (updatedItem: Item) => {
    const stampedPrimary = stampSyncMetadata(
      updatedItem,
      'pending',
      syncConfig.branchId,
      createClientTxId('item')
    );
    const cloudUpdates: Item[] = [stampedPrimary];
    const updated = items.map((i) => {
      if (i.id === stampedPrimary.id) {
        return stampedPrimary;
      }
      if (
        i.code.trim().toLowerCase() === stampedPrimary.code.trim().toLowerCase() &&
        stampedPrimary.code.trim() !== ''
      ) {
        const syncedSibling: Item = stampSyncMetadata(
          {
            ...i,
            name: stampedPrimary.name,
            foreignName: stampedPrimary.foreignName,
            foreignNames: stampedPrimary.foreignNames,
            barcodes: stampedPrimary.barcodes,
            lastUpdated: new Date().toISOString()
          },
          'pending',
          syncConfig.branchId,
          createClientTxId('item')
        );
        cloudUpdates.push(syncedSibling);
        return syncedSibling;
      }
      return i;
    });
    handleUpdateItems(updated);
    queueAndMaybeSync({
      entityType: 'item',
      entityId: cloudUpdates.length === 1 ? stampedPrimary.id : `batch_${stampedPrimary.code}`,
      operation: cloudUpdates.length === 1 ? 'upsert' : 'batch_upsert',
      payload: cloudUpdates.length === 1 ? stampedPrimary : cloudUpdates,
      branchId: syncConfig.branchId,
      clientTxId: cloudUpdates.length === 1 ? stampedPrimary.client_tx_id : createClientTxId('batch')
    }).catch(() => {});
    recordOperationJournalEntry({
      operationType: 'item_update',
      entityType: 'item',
      entityId: stampedPrimary.id,
      summary: `تعديل صنف: ${stampedPrimary.name} (${stampedPrimary.code})`,
      data: cloudUpdates.length === 1 ? stampedPrimary : { primary: stampedPrimary, affectedCount: cloudUpdates.length },
      user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
      clientTxId: stampedPrimary.client_tx_id,
      branchId: stampedPrimary.branch_id
    }).catch(() => {});
    if (isFirebaseOptionalActive) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'item_updated',
          entityType: 'item',
          entityId: stampedPrimary.id,
          summary: `تعديل صنف: ${stampedPrimary.name} (${stampedPrimary.code})`
        });
      });
    }
  };

  // Delete item
  const handleDeleteItem = (id: string) => {
    const target = items.find((i) => i.id === id);
    const updated = items.filter((i) => i.id !== id);
    handleUpdateItems(updated);
    queueAndMaybeSync({
      entityType: 'item',
      entityId: id,
      operation: 'delete',
      payload: { id, code: target?.code, name: target?.name },
      branchId: syncConfig.branchId
    }).catch(() => {});
    recordOperationJournalEntry({
      operationType: 'item_delete',
      entityType: 'item',
      entityId: id,
      summary: `حذف صنف: ${target ? `${target.name} (${target.code})` : id}`,
      data: { id, code: target?.code, name: target?.name },
      user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
      branchId: syncConfig.branchId
    }).catch(() => {});
    if (isFirebaseOptionalActive) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'item_deleted',
          entityType: 'item',
          entityId: id,
          summary: `حذف صنف: ${target ? `${target.name} (${target.code})` : id}`
        });
      });
    }
  };

  // Delete multiple items
  const handleDeleteMultipleItems = (ids: string[]) => {
    const set = new Set(ids);
    const updated = items.filter((i) => !set.has(i.id));
    handleUpdateItems(updated);
    if (ids.length > 0) {
      queueAndMaybeSync({
        entityType: 'item',
        entityId: `batch_del_${ids.length}`,
        operation: 'batch_delete',
        payload: ids,
        branchId: syncConfig.branchId
      }).catch(() => {});
      recordOperationJournalEntry({
        operationType: 'item_batch_delete',
        entityType: 'item',
        entityId: `batch_del_${ids.length}`,
        summary: `حذف جماعي لعدد ${ids.length} صنف`,
        data: { ids },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }
    if (isFirebaseOptionalActive && ids.length > 0) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'items_batch_deleted',
          entityType: 'item',
          summary: `حذف جماعي لعدد ${ids.length} صنف`
        });
      });
    }
  };

  // Clear all items
  const handleClearAllItems = () => {
    const idsToDelete = items.map((i) => i.id);
    handleUpdateItems([]);
    if (idsToDelete.length > 0) {
      queueAndMaybeSync({
        entityType: 'item',
        entityId: `clear_all_${idsToDelete.length}`,
        operation: 'batch_delete',
        payload: idsToDelete,
        branchId: syncConfig.branchId
      }).catch(() => {});
      recordOperationJournalEntry({
        operationType: 'item_clear_all',
        entityType: 'item',
        entityId: `clear_all_${idsToDelete.length}`,
        summary: `تفريغ قائمة الأصناف بالكامل (${idsToDelete.length} صنف)`,
        data: { deletedCount: idsToDelete.length },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }
    if (isFirebaseOptionalActive && idsToDelete.length > 0) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'items_cleared',
          entityType: 'item',
          summary: `تفريغ قائمة الأصناف بالكامل (${idsToDelete.length} صنف)`
        });
      });
    }
  };

  // Batch percentage price adjustment
  const handleBatchPriceUpdate = (
    percent: number,
    priceType: 'initialCost' | 'price' | 'sellingPrice'
  ) => {
    const multiplier = 1 + percent / 100;
    const priceLogs: Omit<PriceChangeRecord, 'id' | 'timestamp'>[] = [];
    const changedItems: Item[] = [];

    const updated = items.map((item) => {
      const currentVal = item[priceType] || 0;
      const newVal = Number((currentVal * multiplier).toFixed(2));

      if (currentVal !== newVal) {
        priceLogs.push({
          itemId: item.id,
          itemCode: item.code,
          itemName: item.name,
          oldInitialCost: item.initialCost || 0,
          newInitialCost: priceType === 'initialCost' ? newVal : item.initialCost || 0,
          oldSellingPrice: item.sellingPrice || 0,
          newSellingPrice: priceType === 'sellingPrice' ? newVal : item.sellingPrice || 0,
          changedBy: currentUser?.username || 'مسؤول',
          changeType: 'batch_percentage',
          reason: `تعديل جماعي بنسبة ${percent}% على ${
            priceType === 'sellingPrice'
              ? 'سعر البيع'
              : priceType === 'initialCost'
              ? 'التكلفة'
              : 'السعر'
          }`
        });

        const modified: Item = stampSyncMetadata(
          {
            ...item,
            [priceType]: newVal,
            lastUpdated: new Date().toISOString()
          },
          'pending',
          syncConfig.branchId,
          createClientTxId('item')
        );
        changedItems.push(modified);
        return modified;
      }

      return item;
    });

    if (priceLogs.length > 0) {
      logMultiplePriceChanges(priceLogs);
    }

    handleUpdateItems(updated);

    if (changedItems.length > 0) {
      queueAndMaybeSync({
        entityType: 'item',
        entityId: `batch_price_${changedItems.length}`,
        operation: 'batch_upsert',
        payload: changedItems,
        branchId: syncConfig.branchId
      }).catch(() => {});
      recordOperationJournalEntry({
        operationType: 'price_change',
        entityType: 'item',
        entityId: `batch_price_${changedItems.length}`,
        summary: `تعديل أسعار جماعي بنسبة ${percent}% (${changedItems.length} صنف)`,
        data: { percent, affectedCount: changedItems.length, logs: priceLogs.slice(0, 50) },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }

    if (isFirebaseOptionalActive && changedItems.length > 0 && priceLogs.length > 0 && activeOrg && firebaseUser) {
      runCloudMutation(async () => {
        const nowIso = new Date().toISOString();
        const fullCloudLogs: PriceChangeRecord[] = priceLogs.map((l, idx) => ({
          ...l,
          id: `pcl_${Date.now()}_${idx}`,
          timestamp: nowIso
        }));
        const { appendOrgPriceHistory } = await import('./utils/enterpriseSync');
        await appendOrgPriceHistory(activeOrg.id, firebaseUser.uid, fullCloudLogs);
      });
    }

    alert(`تم تعديل أسعار كافة الأصناف بنسبة ${percent}% بنجاح!`);
  };

  // Import items from Excel file
  const handleExcelImport = (importedItems: Item[], mode: 'replace' | 'append') => {
    const stampedImported = importedItems.map((it) =>
      stampSyncMetadata(it, 'pending', syncConfig.branchId, createClientTxId('item'))
    );
    if (mode === 'replace') {
      const oldIds = items.map((i) => sanitizeRecordId(i.id || i.code, 'item'));
      const newIdsSet = new Set(stampedImported.map((i) => sanitizeRecordId(i.id || i.code, 'item')));
      const removedIds = oldIds.filter((id) => !newIdsSet.has(id));

      handleUpdateItems(stampedImported);

      if (removedIds.length > 0) {
        queueAndMaybeSync({
          entityType: 'item',
          entityId: `excel_del_${removedIds.length}`,
          operation: 'batch_delete',
          payload: removedIds,
          branchId: syncConfig.branchId
        }).catch(() => {});
      }
      if (stampedImported.length > 0) {
        queueAndMaybeSync({
          entityType: 'item',
          entityId: `excel_replace_${stampedImported.length}`,
          operation: 'batch_upsert',
          payload: stampedImported,
          branchId: syncConfig.branchId
        }).catch(() => {});
      }
    } else {
      const existingCodes = new Set(items.map((i) => i.code.trim()));
      const existingBarcodes = new Set<string>();
      items.forEach((it) => {
        [it.barcode, it.barcode1, it.barcode2, it.barcode3].forEach((bc) => {
          if (bc && bc.trim()) existingBarcodes.add(bc.trim().toLowerCase());
        });
      });

      const filteredNew = stampedImported.filter((newItem) => {
        if (existingCodes.has(newItem.code.trim())) return false;
        const candidateBarcodes = [
          newItem.barcode,
          newItem.barcode1,
          newItem.barcode2,
          newItem.barcode3
        ]
          .filter((bc): bc is string => Boolean(bc && bc.trim()))
          .map((bc) => bc.trim().toLowerCase());
        if (candidateBarcodes.some((bc) => existingBarcodes.has(bc))) return false;
        return true;
      });
      const combined = [...filteredNew, ...items];
      handleUpdateItems(combined);

      if (filteredNew.length > 0) {
        queueAndMaybeSync({
          entityType: 'item',
          entityId: `excel_append_${filteredNew.length}`,
          operation: 'batch_upsert',
          payload: filteredNew,
          branchId: syncConfig.branchId
        }).catch(() => {});
      }
      recordOperationJournalEntry({
        operationType: 'item_batch_import',
        entityType: 'item',
        entityId: `excel_append_${filteredNew.length}`,
        summary: `استيراد Excel (إلحاق): ${filteredNew.length} صنف جديد`,
        data: { mode: 'append', importedCount: filteredNew.length },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }
    if (mode === 'replace') {
      recordOperationJournalEntry({
        operationType: 'item_batch_import',
        entityType: 'item',
        entityId: `excel_replace_${stampedImported.length}`,
        summary: `استيراد Excel (استبدال): ${stampedImported.length} صنف`,
        data: { mode: 'replace', importedCount: stampedImported.length },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }
  };

  // Reset to default sample items
  const handleResetData = async () => {
    if (confirm('هل ترغب بإعادة تعيين البيانات وتحميل عينة الأصناف الافتراضية؟')) {
      const oldIds = items.map((i) => i.id);
      const resetData = await resetToDefaultData();
      const stampedReset = resetData.map((it) =>
        stampSyncMetadata(it, 'pending', syncConfig.branchId, createClientTxId('item'))
      );
      setItems(stampedReset);
      if (oldIds.length > 0) {
        queueAndMaybeSync({
          entityType: 'item',
          entityId: `reset_del_${oldIds.length}`,
          operation: 'batch_delete',
          payload: oldIds,
          branchId: syncConfig.branchId
        }).catch(() => {});
      }
      queueAndMaybeSync({
        entityType: 'item',
        entityId: `reset_upsert_${stampedReset.length}`,
        operation: 'batch_upsert',
        payload: stampedReset,
        branchId: syncConfig.branchId
      }).catch(() => {});
      recordOperationJournalEntry({
        operationType: 'item_reset_default',
        entityType: 'item',
        entityId: `reset_${stampedReset.length}`,
        summary: `إعادة تعيين الأصناف للقيم الافتراضية (${stampedReset.length} صنف)`,
        data: { count: stampedReset.length },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }
  };

  // Complete Audit Session (Offline-First: stamp -> save locally -> outbox queue -> background flush)
  const handleCompleteAuditSession = async (completedSession: AuditSession) => {
    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }

    const stampedSession = stampSyncMetadata(
      completedSession,
      'pending',
      syncConfig.branchId,
      createClientTxId('session')
    );

    const updatedSessions = [
      stampedSession,
      ...auditSessions.filter((s) => s.id !== stampedSession.id)
    ];
    setAuditSessions(updatedSessions);
    await saveAuditSessionsAsync(updatedSessions);

    await queueAndMaybeSync({
      entityType: 'session',
      entityId: stampedSession.id,
      operation: 'upsert',
      payload: stampedSession,
      branchId: stampedSession.branch_id,
      clientTxId: stampedSession.client_tx_id
    }).catch(() => {});
    recordOperationJournalEntry({
      operationType: 'audit_session_complete',
      entityType: 'session',
      entityId: stampedSession.id,
      summary: `اعتماد جلسة جرد: ${stampedSession.title} (${stampedSession.records?.length || 0} سجل)`,
      data: stampedSession,
      user: {
        id: currentUser?.id,
        name: currentUser?.username || stampedSession.auditorName || 'مسؤول الجرد',
        role: currentUser?.role
      },
      clientTxId: stampedSession.client_tx_id,
      branchId: stampedSession.branch_id
    }).catch(() => {});

    if (isFirebaseOptionalActive) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'session_completed',
          entityType: 'session',
          entityId: stampedSession.id,
          summary: `اعتماد جلسة جرد: ${stampedSession.title} (${stampedSession.records?.length || 0} سجل)`
        });
      });
    }

    const nextSession: AuditSession = stampSyncMetadata<AuditSession>(
      {
        id: `audit-${Date.now()}`,
        title: `جرد مخزني - ${new Date().toLocaleDateString('ar-SA')}`,
        date: new Date().toISOString().split('T')[0],
        status: 'active',
        auditorName: currentUser?.username || stampedSession.auditorName || 'مسؤول الجرد',
        records: []
      },
      'pending',
      syncConfig.branchId,
      createClientTxId('draft')
    );
    setActiveAuditSession(nextSession);
    await saveActiveAuditSessionAsync(nextSession);
  };

  // Delete audit session
  const handleDeleteAuditSession = async (sessionId: string) => {
    const target = auditSessions.find((s) => s.id === sessionId);
    const updated = auditSessions.filter((s) => s.id !== sessionId);
    setAuditSessions(updated);
    await saveAuditSessionsAsync(updated);
    await queueAndMaybeSync({
      entityType: 'session',
      entityId: sessionId,
      operation: 'delete',
      payload: { id: sessionId, title: target?.title },
      branchId: syncConfig.branchId
    }).catch(() => {});
    recordOperationJournalEntry({
      operationType: 'audit_session_delete',
      entityType: 'session',
      entityId: sessionId,
      summary: `حذف جلسة جرد: ${target?.title || sessionId}`,
      data: { id: sessionId, title: target?.title },
      user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
      branchId: syncConfig.branchId
    }).catch(() => {});
    if (isFirebaseOptionalActive) {
      runCloudMutation(async () => {
        await logActivity({
          action: 'session_deleted',
          entityType: 'session',
          entityId: sessionId,
          summary: `حذف جلسة جرد: ${target?.title || sessionId}`
        });
      });
    }
  };

  // Update existing saved audit session
  const handleUpdateAuditSession = async (updatedSession: AuditSession) => {
    const stamped = stampSyncMetadata(
      updatedSession,
      'pending',
      syncConfig.branchId,
      createClientTxId('session')
    );
    const updated = auditSessions.map((s) => (s.id === stamped.id ? stamped : s));
    setAuditSessions(updated);
    await saveAuditSessionsAsync(updated);
    await queueAndMaybeSync({
      entityType: 'session',
      entityId: stamped.id,
      operation: 'upsert',
      payload: stamped,
      branchId: stamped.branch_id,
      clientTxId: stamped.client_tx_id
    }).catch(() => {});
    recordOperationJournalEntry({
      operationType: 'audit_session_update',
      entityType: 'session',
      entityId: stamped.id,
      summary: `تعديل جلسة جرد: ${stamped.title} (${stamped.records?.length || 0} سجل)`,
      data: stamped,
      user: {
        id: currentUser?.id,
        name: currentUser?.username || stamped.auditorName || 'مستخدم محلي',
        role: currentUser?.role
      },
      clientTxId: stamped.client_tx_id,
      branchId: stamped.branch_id
    }).catch(() => {});
  };

  // Reopen a saved audit session into active audit draft tab
  const handleReopenAuditSession = async (sessionToReopen: AuditSession) => {
    const activeCopy: AuditSession = { ...sessionToReopen, status: 'active' };
    setActiveAuditSession(activeCopy);
    await saveActiveAuditSessionAsync(activeCopy);
    setActiveTab('audit');
  };

  // Delete multiple audit sessions
  const handleDeleteMultipleSessions = async (sessionIds: string[]) => {
    const set = new Set(sessionIds);
    const updated = auditSessions.filter((s) => !set.has(s.id));
    setAuditSessions(updated);
    await saveAuditSessionsAsync(updated);
    if (sessionIds.length > 0) {
      await queueAndMaybeSync({
        entityType: 'session',
        entityId: `batch_del_sessions_${sessionIds.length}`,
        operation: 'batch_delete',
        payload: sessionIds,
        branchId: syncConfig.branchId
      }).catch(() => {});
      recordOperationJournalEntry({
        operationType: 'audit_sessions_batch_delete',
        entityType: 'session',
        entityId: `batch_del_sessions_${sessionIds.length}`,
        summary: `حذف جماعي لعدد ${sessionIds.length} جلسة جرد`,
        data: { sessionIds },
        user: { id: currentUser?.id, name: currentUser?.username || 'مستخدم محلي', role: currentUser?.role },
        branchId: syncConfig.branchId
      }).catch(() => {});
    }
  };

  // Show Login/Onboarding Gate if signed into Google without an org yet OR if no local/enterprise user
  const needsOnboardingGate = Boolean(authReady && firebaseUser && !isEnterpriseMode && !localUser);
  if (!currentUser || needsOnboardingGate) {
    return <LoginModal onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-['Cairo',sans-serif]">
      {/* Top Bar Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        itemsCount={items.length}
        activeAuditCount={activeAuditSession?.records?.length || 0}
        onResetData={handleResetData}
        onOpenAddItem={() => setActiveTab('catalog')}
        onOpenHeaderSettings={() => setIsHeaderSettingsOpen(true)}
        onOpenUsersManagement={() => {
          setSettingsSubTab('users');
          setActiveTab('import');
        }}
        onOpenEnterpriseConnect={() => setShowEnterpriseModal(true)}
        onDataReload={reloadAllData}
        items={items}
        auditSessions={auditSessions}
        currentUser={currentUser}
        onLogout={handleLogout}
      />

      {/* Main View Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-1 sm:px-3 lg:px-4 py-1.5 sm:py-3 pb-16 md:pb-4">
        {activeTab === 'catalog' && (
          <ItemCatalog
            items={items}
            currentUser={currentUser}
            onAddItem={handleAddItem}
            onUpdateItem={handleUpdateSingleItem}
            onDeleteItem={handleDeleteItem}
            onDeleteMultipleItems={handleDeleteMultipleItems}
            onClearAllItems={handleClearAllItems}
            onBatchPriceUpdate={handleBatchPriceUpdate}
            onNavigateToImport={() => {
              setSettingsSubTab('import');
              setActiveTab('import');
            }}
          />
        )}

        {activeTab === 'definitions' && (
          <ItemDefinitionsView
            items={items}
            onAddItem={handleAddItem}
            onUpdateItem={handleUpdateSingleItem}
            onDeleteItem={handleDeleteItem}
            currentUser={currentUser}
          />
        )}

        {activeTab === 'inquiry' && (
          <ItemInquiryView
            items={items}
            auditSessions={auditSessions}
            currentUser={currentUser}
            onUpdateItem={handleUpdateSingleItem}
            onEditItem={(itemToEdit) => {
              handleUpdateSingleItem(itemToEdit);
            }}
            onAddToAuditSession={() => {
              setActiveTab('audit');
            }}
          />
        )}

        {activeTab === 'import' && (
          <SettingsView
            currentItemsCount={items.length}
            onImportItems={handleExcelImport}
            onResetToDefault={handleResetData}
            onNavigateToCatalog={() => setActiveTab('catalog')}
            allCurrentItems={items}
            auditSessions={auditSessions}
            onDataReload={reloadAllData}
            initialSubTab={settingsSubTab}
            currentUsername={currentUser?.username}
            currentUser={currentUser}
            onOpenEnterpriseConnect={() => setShowEnterpriseModal(true)}
          />
        )}

        {activeTab === 'audit' && (
          <StockAudit
            items={items}
            activeSession={activeAuditSession}
            currentUser={currentUser}
            onUpdateActiveSession={handleUpdateActiveAuditSession}
            onCompleteSession={handleCompleteAuditSession}
            onNavigateToCatalog={() => setActiveTab('catalog')}
          />
        )}

        {activeTab === 'reports' && (
          <AuditReports
            sessions={auditSessions}
            catalogItems={items}
            currentUser={currentUser}
            onDeleteSession={handleDeleteAuditSession}
            onUpdateSession={handleUpdateAuditSession}
            onReopenSession={handleReopenAuditSession}
            onDeleteMultipleSessions={handleDeleteMultipleSessions}
            onUpdateCatalogItem={handleUpdateSingleItem}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="bg-slate-900 text-slate-400 py-1 mb-16 md:mb-0 border-t border-slate-800 text-[10px] text-center no-print print:hidden">
        <div className="max-w-7xl mx-auto px-3 flex flex-col sm:flex-row items-center justify-between gap-1 font-semibold">
          <p>
            © {new Date().getFullYear()} نظام إدارة وجرد الأصناف المؤسسي المشترك (مزامنة سحابية + أوفلاين)
          </p>
          <div className="flex items-center gap-2 text-slate-500 text-[9px]">
            <span>{isEnterpriseMode && activeOrg ? `مؤسسة: ${activeOrg.name}` : 'وضع محلي'}</span>
            <span>•</span>
            <span>صيدلية راما</span>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav className="fixed bottom-0 inset-x-0 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 z-40 md:hidden no-print print:hidden shadow-lg pb-safe">
        <div className="grid grid-cols-6 h-12 max-w-lg mx-auto px-0.5">
          <button
            onClick={() => setActiveTab('catalog')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors py-1 ${
              activeTab === 'catalog'
                ? 'text-emerald-400 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Package className="w-4 h-4 shrink-0" />
            <span className="text-[9px] font-bold whitespace-nowrap truncate max-w-[50px] leading-none">
              الكتالوج
            </span>
          </button>

          <button
            onClick={() => setActiveTab('definitions')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors py-1 ${
              activeTab === 'definitions'
                ? 'text-emerald-400 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Plus className="w-4 h-4 shrink-0 stroke-[2.5]" />
            <span className="text-[9px] font-bold whitespace-nowrap truncate max-w-[50px] leading-none">
              الأصناف
            </span>
          </button>

          <button
            onClick={() => setActiveTab('inquiry')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors py-1 ${
              activeTab === 'inquiry'
                ? 'text-emerald-400 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Search className="w-4 h-4 shrink-0" />
            <span className="text-[9px] font-bold whitespace-nowrap truncate max-w-[50px] leading-none">
              استعلام
            </span>
          </button>

          <button
            onClick={() => setActiveTab('audit')}
            className={`flex flex-col items-center justify-center gap-0.5 relative transition-colors py-1 ${
              activeTab === 'audit'
                ? 'text-emerald-400 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <div className="relative">
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              {activeAuditSession &&
                activeAuditSession.records &&
                activeAuditSession.records.length > 0 && (
                  <span className="absolute -top-1 -right-2 bg-emerald-500 text-slate-950 font-black text-[8px] min-w-[13px] h-3 px-0.5 rounded-full flex items-center justify-center border border-slate-900 shadow-xs">
                    {activeAuditSession.records.length > 99
                      ? '99+'
                      : activeAuditSession.records.length}
                  </span>
                )}
            </div>
            <span className="text-[9px] font-bold whitespace-nowrap truncate max-w-[50px] leading-none">
              الجرد
            </span>
          </button>

          <button
            onClick={() => setActiveTab('reports')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors py-1 ${
              activeTab === 'reports'
                ? 'text-emerald-400 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span className="text-[9px] font-bold whitespace-nowrap truncate max-w-[50px] leading-none">
              التقارير
            </span>
          </button>

          <button
            onClick={() => {
              setSettingsSubTab('import');
              setActiveTab('import');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors py-1 ${
              activeTab === 'import'
                ? 'text-emerald-400 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0" />
            <span className="text-[9px] font-bold whitespace-nowrap truncate max-w-[50px] leading-none">
              الضبط
            </span>
          </button>
        </div>
      </nav>

      {/* Global Report Header Customization Modal */}
      <ReportHeaderSettingsModal
        isOpen={isHeaderSettingsOpen}
        onClose={() => setIsHeaderSettingsOpen(false)}
        onSave={(newSettings) => {
          if (isEnterpriseMode) {
            pushSettingsToOrg({ headerSettings: newSettings }).catch(() => {});
          }
        }}
      />

      {/* Enterprise Workspace Connection Modal when upgrading from Local Mode */}
      {showEnterpriseModal && (
        <LoginModal
          onLoginSuccess={handleLoginSuccess}
          onClose={() => setShowEnterpriseModal(false)}
        />
      )}
    </div>
  );
}
