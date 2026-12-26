import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Network } from '@capacitor/network';
import type { User } from 'firebase/auth';
import {
  Item,
  AuditSession,
  OutboxQueueEntry,
  SyncConflictRecord,
  SyncEndpointConfig
} from '../types';
import type {
  UserProfileDoc,
  OrganizationDoc,
  OrganizationMemberDoc,
  OrganizationInviteDoc,
  JoinRequestDoc,
  BranchDoc,
  ActivityLogDoc,
  ActivityEntityType,
  WorkspaceSettingsPayload
} from '../utils/enterpriseSync';
import {
  collectFullAppDataSnapshot,
  saveItemsLocalCacheOnly,
  saveAuditSessionsLocalCacheOnly,
  setEnterpriseModeStorageActive
} from '../utils/storage';
import {
  getStorageAdapter,
  getStorageDriverInfo,
  isNativeSqlitePlatform,
  StorageStats
} from '../utils/storageAdapter';
import { loadSyncConfig, saveSyncConfig } from '../utils/syncConfig';
import {
  clearSyncedOutboxEntries,
  flushOutboxQueue,
  FlushOutboxResult,
  registerOptionalFirebaseFlushHandler,
  resolveSyncConflict
} from '../utils/outboxSync';
import { getReportHeaderSettings } from '../components/ReportHeader';
import { loadMainCategories, loadSubCategories } from '../utils/categoryUtils';
import { loadUnitDefinitions } from '../utils/unitDefinitionUtils';

// Lazy loaders: Firebase SDK & enterpriseSync are ONLY loaded when the user explicitly opts into Firebase mode
const loadFirebaseBridge = () => import('../firebase');
const loadFirestoreSdk = () => import('firebase/firestore');
const loadEnterpriseSync = () => import('../utils/enterpriseSync');

export type EnterpriseSyncStatus = 'local' | 'connecting' | 'synced' | 'syncing' | 'offline' | 'error';

const PENDING_JOIN_ORG_KEY = 'rama_pending_join_org_id';

interface EnterpriseContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userProfile: UserProfileDoc | null;
  activeOrg: OrganizationDoc | null;
  myMembership: OrganizationMemberDoc | null;
  pendingInvites: OrganizationInviteDoc[];
  pendingJoinOrgId: string | null;
  orgMembers: OrganizationMemberDoc[];
  orgInvites: OrganizationInviteDoc[];
  joinRequests: JoinRequestDoc[];
  orgBranches: BranchDoc[];
  activityLogs: ActivityLogDoc[];
  remoteItems: Item[] | null;
  remoteSessions: AuditSession[] | null;
  remoteActiveSessions: AuditSession[];
  syncStatus: EnterpriseSyncStatus;
  lastSyncError: string | null;
  isEnterpriseMode: boolean;
  isOrgAdmin: boolean;
  setSyncStatus: React.Dispatch<React.SetStateAction<EnterpriseSyncStatus>>;
  signInWithGoogle: () => Promise<User | null>;
  signOutEnterprise: () => Promise<void>;
  refreshEnterpriseState: () => Promise<void>;
  createWorkspace: (orgName: string, migrateLocalData?: boolean) => Promise<OrganizationDoc>;
  updateOrgProfile: (updates: {
    name?: string;
    joinCode?: string;
    currencyCode?: string;
    currencySymbol?: string;
    phone?: string;
    address?: string;
  }) => Promise<void>;
  saveBranch: (branch: {
    id?: string;
    code: string;
    name: string;
    address?: string;
    phone?: string;
    isMain: boolean;
    active: boolean;
  }) => Promise<string>;
  removeBranch: (branchId: string) => Promise<void>;
  logActivity: (entry: {
    action: string;
    entityType: ActivityEntityType;
    entityId?: string;
    summary: string;
  }) => Promise<void>;
  acceptInvite: (invite: OrganizationInviteDoc) => Promise<void>;
  submitJoinRequest: (orgId: string) => Promise<void>;
  cancelPendingJoinRequest: () => void;
  pushSettingsToOrg: (partial?: WorkspaceSettingsPayload) => Promise<void>;
  // Offline-first storage & outbox sync API
  isOnline: boolean;
  syncConfig: SyncEndpointConfig;
  updateSyncConfig: (next: Partial<SyncEndpointConfig>) => SyncEndpointConfig;
  storageStats: StorageStats;
  outboxEntries: OutboxQueueEntry[];
  syncConflicts: SyncConflictRecord[];
  isFlushingOutbox: boolean;
  lastFlushMessage: string | null;
  triggerOutboxSync: (force?: boolean) => Promise<FlushOutboxResult>;
  refreshOutboxState: () => Promise<void>;
  resolveConflictItem: (
    conflictId: string,
    resolution: 'keep_local' | 'accept_remote'
  ) => Promise<{ appliedItem?: Item; appliedSession?: AuditSession }>;
  clearSyncedQueue: () => Promise<number>;
}

const DEFAULT_STORAGE_STATS: StorageStats = {
  driver: isNativeSqlitePlatform() ? 'sqlite' : 'indexeddb',
  dbName: isNativeSqlitePlatform() ? 'rama_inventory_offline.db (SQLite)' : 'OfflineInventorySystem (IndexedDB)',
  itemsCount: 0,
  sessionsCount: 0,
  pendingCount: 0,
  syncedCount: 0,
  conflictCount: 0
};

const EnterpriseContext = createContext<EnterpriseContextValue | undefined>(undefined);

export const EnterpriseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileDoc | null>(null);
  const [activeOrg, setActiveOrg] = useState<OrganizationDoc | null>(null);
  const [myMembership, setMyMembership] = useState<OrganizationMemberDoc | null>(null);
  const [pendingInvites, setPendingInvites] = useState<OrganizationInviteDoc[]>([]);
  const [pendingJoinOrgId, setPendingJoinOrgId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(PENDING_JOIN_ORG_KEY);
    } catch {
      return null;
    }
  });

  const [orgMembers, setOrgMembers] = useState<OrganizationMemberDoc[]>([]);
  const [orgInvites, setOrgInvites] = useState<OrganizationInviteDoc[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequestDoc[]>([]);
  const [orgBranches, setOrgBranches] = useState<BranchDoc[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogDoc[]>([]);

  const [remoteItems, setRemoteItems] = useState<Item[] | null>(null);
  const [remoteSessions, setRemoteSessions] = useState<AuditSession[] | null>(null);
  const [remoteActiveSessions, setRemoteActiveSessions] = useState<AuditSession[]>([]);
  const [syncStatus, setSyncStatus] = useState<EnterpriseSyncStatus>('local');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  // Offline-first unified storage & outbox state
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncConfig, setSyncConfig] = useState<SyncEndpointConfig>(() => loadSyncConfig());
  const [firebaseRequested, setFirebaseRequested] = useState<boolean>(
    () => loadSyncConfig().syncProvider === 'firebase'
  );
  const [storageStats, setStorageStats] = useState<StorageStats>(DEFAULT_STORAGE_STATS);
  const [outboxEntries, setOutboxEntries] = useState<OutboxQueueEntry[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictRecord[]>([]);
  const [isFlushingOutbox, setIsFlushingOutbox] = useState(false);
  const [lastFlushMessage, setLastFlushMessage] = useState<string | null>(null);

  const isOnlineRef = useRef<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  const refreshOutboxState = useCallback(async () => {
    try {
      const adapter = await getStorageAdapter();
      const [stats, queue, conflicts] = await Promise.all([
        getStorageDriverInfo(),
        adapter.getOutboxQueue(),
        adapter.getConflicts()
      ]);
      setStorageStats(stats);
      setOutboxEntries([...queue].reverse().slice(0, 100));
      setSyncConflicts(conflicts);
    } catch (err) {
      console.warn('Error refreshing outbox state:', err);
    }
  }, []);

  const triggerOutboxSync = useCallback(
    async (force: boolean = false): Promise<FlushOutboxResult> => {
      setIsFlushingOutbox(true);
      try {
        const res = await flushOutboxQueue({ force });
        setLastFlushMessage(res.message);
        await refreshOutboxState();
        if (res.ran && res.failed === 0 && res.conflicts === 0) {
          setSyncStatus('synced');
        } else if (res.conflicts > 0 || res.failed > 0) {
          setSyncStatus(isOnlineRef.current ? 'error' : 'offline');
        }
        return res;
      } finally {
        setIsFlushingOutbox(false);
      }
    },
    [refreshOutboxState]
  );

  const updateSyncConfig = useCallback((next: Partial<SyncEndpointConfig>) => {
    const updated = saveSyncConfig(next);
    setSyncConfig(updated);
    if (updated.syncProvider === 'firebase') {
      setFirebaseRequested(true);
    }
    return updated;
  }, []);

  const resolveConflictItem = useCallback(
    async (conflictId: string, resolution: 'keep_local' | 'accept_remote') => {
      const res = await resolveSyncConflict(conflictId, resolution);
      await refreshOutboxState();
      return res;
    },
    [refreshOutboxState]
  );

  const clearSyncedQueue = useCallback(async () => {
    const removed = await clearSyncedOutboxEntries();
    await refreshOutboxState();
    return removed;
  }, [refreshOutboxState]);

  // Listen to storage outbox & config events
  useEffect(() => {
    refreshOutboxState();
    const onOutboxChanged = () => {
      refreshOutboxState();
    };
    const onConfigChanged = () => {
      const latest = loadSyncConfig();
      setSyncConfig(latest);
      if (latest.syncProvider === 'firebase') {
        setFirebaseRequested(true);
      }
    };
    window.addEventListener('rama-outbox-changed', onOutboxChanged);
    window.addEventListener('rama-sync-config-change', onConfigChanged);
    return () => {
      window.removeEventListener('rama-outbox-changed', onOutboxChanged);
      window.removeEventListener('rama-sync-config-change', onConfigChanged);
    };
  }, [refreshOutboxState]);

  // Track browser & Capacitor native device network state and flush outbox automatically on reconnect
  useEffect(() => {
    let networkHandle: { remove: () => Promise<void> } | null = null;

    const handleOnline = () => {
      isOnlineRef.current = true;
      setIsOnline(true);
      setSyncStatus((prev) => (prev === 'offline' ? 'synced' : prev));
      const cfg = loadSyncConfig();
      if (cfg.autoSyncEnabled && cfg.syncProvider !== 'none') {
        flushOutboxQueue({ force: false })
          .then((res) => {
            if (res.ran) {
              setLastFlushMessage(res.message);
              refreshOutboxState();
            }
          })
          .catch(() => {});
      }
    };
    const handleOffline = () => {
      isOnlineRef.current = false;
      setIsOnline(false);
      setSyncStatus((prev) => (prev !== 'local' ? 'offline' : prev));
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (isNativeSqlitePlatform()) {
      Network.getStatus()
        .then((status) => {
          isOnlineRef.current = Boolean(status.connected);
          setIsOnline(Boolean(status.connected));
        })
        .catch(() => {});

      Network.addListener('networkStatusChange', (status) => {
        if (status.connected) {
          handleOnline();
        } else {
          handleOffline();
        }
      })
        .then((h) => {
          networkHandle = h;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (networkHandle) {
        networkHandle.remove().catch(() => {});
      }
    };
  }, [refreshOutboxState]);

  const loadEnterpriseIdentity = useCallback(async (user: User) => {
    setSyncStatus(isOnlineRef.current ? 'connecting' : 'offline');
    setLastSyncError(null);
    try {
      const es = await loadEnterpriseSync();
      const profile = await es.ensureUserProfile(user);
      setUserProfile(profile);

      let resolvedOrg: OrganizationDoc | null = null;
      let resolvedMembership: OrganizationMemberDoc | null = null;

      if (profile.activeOrgId) {
        const [org, mem] = await Promise.all([
          es.fetchOrganization(profile.activeOrgId).catch(() => null),
          es.fetchMyOrgMembership(profile.activeOrgId, user.uid).catch(() => null)
        ]);
        if (org && mem && mem.active) {
          resolvedOrg = org;
          resolvedMembership = mem;
          try {
            localStorage.removeItem(PENDING_JOIN_ORG_KEY);
          } catch {}
          setPendingJoinOrgId(null);
        }
      }

      setActiveOrg(resolvedOrg);
      setMyMembership(resolvedMembership);

      if (!resolvedOrg && user.email) {
        const invites = await es.fetchPendingInvitesForEmail(user.email).catch(() => []);
        setPendingInvites(invites);
      } else {
        setPendingInvites([]);
      }

      if (resolvedOrg && resolvedMembership) {
        setSyncStatus(isOnlineRef.current ? 'synced' : 'offline');
      } else {
        setSyncStatus('local');
      }
    } catch (err: any) {
      setLastSyncError(err?.message || 'تعذر تحميل بيانات المؤسسة');
      setSyncStatus(isOnlineRef.current ? 'error' : 'offline');
    }
  }, []);

  // Lazy Auth listener: ONLY initializes Firebase when explicitly opted in (firebaseRequested === true)
  useEffect(() => {
    if (!firebaseRequested) {
      setAuthReady(true);
      return;
    }

    let cancelled = false;
    let unsub: (() => void) | undefined;

    loadFirebaseBridge()
      .then(({ auth, onAuthStateChanged }) => {
        if (cancelled) return;
        unsub = onAuthStateChanged(auth, async (user) => {
          if (cancelled) return;
          setFirebaseUser(user);
          if (user) {
            await loadEnterpriseIdentity(user);
          } else {
            setUserProfile(null);
            setActiveOrg(null);
            setMyMembership(null);
            setPendingInvites([]);
            setOrgMembers([]);
            setOrgInvites([]);
            setJoinRequests([]);
            setOrgBranches([]);
            setActivityLogs([]);
            setRemoteItems(null);
            setRemoteSessions(null);
            setRemoteActiveSessions([]);
            setSyncStatus('local');
          }
          setAuthReady(true);
        });
      })
      .catch(() => {
        if (!cancelled) setAuthReady(true);
      });

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [firebaseRequested, loadEnterpriseIdentity]);

  // Listen to pending join request approval ONLY when Firebase mode is active
  useEffect(() => {
    if (!firebaseRequested || !authReady || !firebaseUser || activeOrg || !pendingJoinOrgId) return;

    let cancelled = false;
    let unsub: (() => void) | undefined;

    Promise.all([loadFirebaseBridge(), loadFirestoreSdk(), loadEnterpriseSync()])
      .then(([{ db }, { doc, onSnapshot }, es]) => {
        if (cancelled) return;
        const reqRef = doc(db, 'orgs', pendingJoinOrgId, 'joinRequests', firebaseUser.uid);
        unsub = onSnapshot(
          reqRef,
          async (snap) => {
            if (snap.exists()) {
              const data = snap.data() as JoinRequestDoc;
              if (data.status === 'approved') {
                try {
                  await es.setUserActiveOrgId(firebaseUser.uid, pendingJoinOrgId);
                  localStorage.removeItem(PENDING_JOIN_ORG_KEY);
                  setPendingJoinOrgId(null);
                  await loadEnterpriseIdentity(firebaseUser);
                } catch {}
              } else if (data.status === 'rejected') {
                try {
                  localStorage.removeItem(PENDING_JOIN_ORG_KEY);
                } catch {}
                setPendingJoinOrgId(null);
                setLastSyncError('تم رفض طلب الانضمام لهذه المؤسسة من قبل المدير.');
              }
            }
          },
          () => {}
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [firebaseRequested, authReady, firebaseUser, activeOrg, pendingJoinOrgId, loadEnterpriseIdentity]);

  // Watch live membership changes ONLY when Firebase mode is active
  useEffect(() => {
    if (!firebaseRequested || !authReady || !firebaseUser || !activeOrg) return;

    let cancelled = false;
    let unsub: (() => void) | undefined;

    Promise.all([loadFirebaseBridge(), loadFirestoreSdk()])
      .then(([{ db }, { doc, onSnapshot }]) => {
        if (cancelled) return;
        const memRef = doc(db, 'orgs', activeOrg.id, 'members', firebaseUser.uid);
        unsub = onSnapshot(
          memRef,
          (snap) => {
            if (snap.exists()) {
              const memData = snap.data() as OrganizationMemberDoc;
              setMyMembership(memData);
              if (!memData.active) {
                setLastSyncError('تم إيقاف عضويتك في هذه المؤسسة من قبل المدير.');
              }
            } else {
              setMyMembership(null);
              setActiveOrg(null);
            }
          },
          () => {}
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [firebaseRequested, authReady, firebaseUser, activeOrg?.id]);

  const isEnterpriseMode = Boolean(authReady && firebaseUser && activeOrg && myMembership?.active);
  const isOrgAdmin = Boolean(
    isEnterpriseMode && (myMembership?.isAdmin || activeOrg?.ownerUid === firebaseUser?.uid)
  );
  const isFirebaseSyncActive = Boolean(isEnterpriseMode && syncConfig.syncProvider === 'firebase');

  // Keep storage layer aware of Enterprise Mode
  useEffect(() => {
    setEnterpriseModeStorageActive(isEnterpriseMode);
    return () => {
      setEnterpriseModeStorageActive(false);
    };
  }, [isEnterpriseMode]);

  // Register optional isolated Firebase outbox handler strictly when Firebase provider is active
  useEffect(() => {
    if (isEnterpriseMode && activeOrg && firebaseUser && syncConfig.syncProvider === 'firebase') {
      const orgId = activeOrg.id;
      const uid = firebaseUser.uid;
      registerOptionalFirebaseFlushHandler(async (entries) => {
        const es = await loadEnterpriseSync();
        return es.executeOptionalFirebaseOutboxBatch(orgId, uid, entries);
      });
    } else {
      registerOptionalFirebaseFlushHandler(null);
    }
    return () => {
      registerOptionalFirebaseFlushHandler(null);
    };
  }, [isEnterpriseMode, activeOrg?.id, firebaseUser?.uid, syncConfig.syncProvider]);

  // Real-time Firestore data listeners (strictly isolated & lazy-loaded only when syncProvider==='firebase')
  useEffect(() => {
    if (!isFirebaseSyncActive || !activeOrg) return;

    let cancelled = false;
    const unsubs: Array<() => void> = [];
    const orgId = activeOrg.id;

    loadEnterpriseSync()
      .then((es) => {
        if (cancelled) return;

        unsubs.push(
          es.subscribeOrgItems(
            orgId,
            (cloudItems) => {
              setRemoteItems(cloudItems);
              saveItemsLocalCacheOnly(cloudItems).catch(() => {});
              setSyncStatus(isOnlineRef.current ? 'synced' : 'offline');
            },
            (err) => {
              setLastSyncError(err.message);
              setSyncStatus('error');
            }
          )
        );

        unsubs.push(
          es.subscribeOrgSessions(
            orgId,
            (cloudSessions) => {
              const completed = cloudSessions.filter((s) => s.status === 'completed');
              const actives = cloudSessions.filter((s) => s.status === 'active');
              setRemoteSessions(completed);
              setRemoteActiveSessions(actives);
              saveAuditSessionsLocalCacheOnly(completed).catch(() => {});
              setSyncStatus(isOnlineRef.current ? 'synced' : 'offline');
            },
            (err) => {
              setLastSyncError(err.message);
              setSyncStatus('error');
            }
          )
        );

        unsubs.push(
          es.subscribeOrgSettings(
            orgId,
            (settings) => {
              let changed = false;
              try {
                if (settings.headerSettings && typeof settings.headerSettings === 'object') {
                  localStorage.setItem('app_report_header_settings', JSON.stringify(settings.headerSettings));
                  changed = true;
                }
                if (Array.isArray(settings.mainCategories)) {
                  localStorage.setItem('rama_main_categories_v2', JSON.stringify(settings.mainCategories));
                  changed = true;
                }
                if (Array.isArray(settings.subCategories)) {
                  localStorage.setItem('rama_sub_categories_v2', JSON.stringify(settings.subCategories));
                  changed = true;
                }
                if (Array.isArray(settings.units)) {
                  localStorage.setItem('rama_units_definitions_v1', JSON.stringify(settings.units));
                  changed = true;
                }
                if (changed) {
                  localStorage.setItem('rama_settings_dirty_v1', 'false');
                  localStorage.setItem('rama_settings_last_synced_at_v1', new Date().toISOString());
                  window.dispatchEvent(new CustomEvent('rama-org-settings-updated'));
                  window.dispatchEvent(new CustomEvent('rama-settings-sync-change'));
                }
              } catch {}
            },
            () => {}
          )
        );

        unsubs.push(es.subscribeOrgMembers(orgId, (members) => setOrgMembers(members), () => {}));
        unsubs.push(es.subscribeOrgBranches(orgId, (branches) => setOrgBranches(branches), () => {}));

        const canViewLogs =
          isOrgAdmin || Boolean(myMembership?.permissions?.includes('view_reports'));
        if (canViewLogs) {
          unsubs.push(es.subscribeOrgActivityLogs(orgId, (logs) => setActivityLogs(logs), () => {}));
        } else {
          setActivityLogs([]);
        }

        if (isOrgAdmin) {
          unsubs.push(es.subscribeOrgInvites(orgId, (invites) => setOrgInvites(invites), () => {}));
          unsubs.push(es.subscribeOrgJoinRequests(orgId, (requests) => setJoinRequests(requests), () => {}));
        } else {
          setOrgInvites([]);
          setJoinRequests([]);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubs.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
    };
  }, [isFirebaseSyncActive, isOrgAdmin, activeOrg?.id, myMembership?.permissions]);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setLastSyncError(null);
    setFirebaseRequested(true);
    try {
      const { auth, googleProvider, signInWithPopup } = await loadFirebaseBridge();
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user) {
        setFirebaseUser(cred.user);
        await loadEnterpriseIdentity(cred.user);
      }
      return cred.user;
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user') {
        return null;
      }
      const msg = err?.message || 'تعذر تسجيل الدخول بحساب Google';
      setLastSyncError(msg);
      throw err;
    }
  }, [loadEnterpriseIdentity]);

  const signOutEnterprise = useCallback(async () => {
    try {
      if (firebaseRequested || firebaseUser) {
        const { auth, signOut } = await loadFirebaseBridge();
        await signOut(auth);
      }
    } catch {}
    finally {
      setFirebaseUser(null);
      setActiveOrg(null);
      setMyMembership(null);
      setUserProfile(null);
      setRemoteItems(null);
      setRemoteSessions(null);
      setRemoteActiveSessions([]);
      setOrgMembers([]);
      setOrgInvites([]);
      setJoinRequests([]);
      setOrgBranches([]);
      setActivityLogs([]);
      setSyncStatus('local');
    }
  }, [firebaseRequested, firebaseUser]);

  const refreshEnterpriseState = useCallback(async () => {
    if (!firebaseRequested && !firebaseUser) return;
    const { auth } = await loadFirebaseBridge();
    if (auth.currentUser) {
      await loadEnterpriseIdentity(auth.currentUser);
    }
  }, [firebaseRequested, firebaseUser, loadEnterpriseIdentity]);

  const createWorkspace = useCallback(
    async (orgName: string, migrateLocalData: boolean = true): Promise<OrganizationDoc> => {
      setFirebaseRequested(true);
      const [{ auth }, es] = await Promise.all([loadFirebaseBridge(), loadEnterpriseSync()]);
      if (!auth.currentUser) {
        throw new Error('يجب تسجيل الدخول بحساب Google أولاً.');
      }
      setSyncStatus('syncing');
      let initialItems: Item[] = [];
      let initialSessions: AuditSession[] = [];
      let initialSettings: WorkspaceSettingsPayload | undefined = undefined;

      if (migrateLocalData) {
        const snapshot = await collectFullAppDataSnapshot().catch(() => null);
        initialItems = snapshot?.items || [];
        initialSessions = snapshot?.sessions || [];
        initialSettings = {
          headerSettings: getReportHeaderSettings(),
          mainCategories: loadMainCategories(),
          subCategories: loadSubCategories(),
          units: loadUnitDefinitions()
        };
      }

      const org = await es.createOrganizationWorkspace(
        auth.currentUser,
        orgName,
        initialItems,
        initialSessions,
        initialSettings
      );
      await loadEnterpriseIdentity(auth.currentUser);
      return org;
    },
    [loadEnterpriseIdentity]
  );

  const acceptInvite = useCallback(
    async (invite: OrganizationInviteDoc): Promise<void> => {
      setFirebaseRequested(true);
      const [{ auth }, es] = await Promise.all([loadFirebaseBridge(), loadEnterpriseSync()]);
      if (!auth.currentUser) {
        throw new Error('يجب تسجيل الدخول بحساب Google أولاً.');
      }
      setSyncStatus('syncing');
      await es.acceptOrganizationInvite(auth.currentUser, invite);
      await loadEnterpriseIdentity(auth.currentUser);
    },
    [loadEnterpriseIdentity]
  );

  const submitJoinRequest = useCallback(async (orgId: string): Promise<void> => {
    setFirebaseRequested(true);
    const [{ auth }, es] = await Promise.all([loadFirebaseBridge(), loadEnterpriseSync()]);
    if (!auth.currentUser) {
      throw new Error('يجب تسجيل الدخول بحساب Google أولاً.');
    }
    const cleanOrgId = orgId.trim();
    if (!cleanOrgId) throw new Error('يرجى إدخال كود المؤسسة (Org ID).');
    await es.requestJoinOrganizationById(auth.currentUser, cleanOrgId);
    try {
      localStorage.setItem(PENDING_JOIN_ORG_KEY, cleanOrgId);
    } catch {}
    setPendingJoinOrgId(cleanOrgId);
  }, []);

  const cancelPendingJoinRequest = useCallback(() => {
    try {
      localStorage.removeItem(PENDING_JOIN_ORG_KEY);
    } catch {}
    setPendingJoinOrgId(null);
  }, []);

  const pushSettingsToOrg = useCallback(
    async (partial?: WorkspaceSettingsPayload) => {
      if (!isFirebaseSyncActive || !activeOrg || !firebaseUser) return;
      setSyncStatus('syncing');
      try {
        const es = await loadEnterpriseSync();
        await es.syncWorkspaceSettingsToOrg(activeOrg.id, firebaseUser.uid, {
          headerSettings: partial?.headerSettings ?? getReportHeaderSettings(),
          mainCategories: partial?.mainCategories ?? loadMainCategories(),
          subCategories: partial?.subCategories ?? loadSubCategories(),
          units: partial?.units ?? loadUnitDefinitions()
        });
        localStorage.setItem('rama_settings_dirty_v1', 'false');
        localStorage.setItem('rama_settings_last_synced_at_v1', new Date().toISOString());
        window.dispatchEvent(new CustomEvent('rama-settings-sync-change'));
        setSyncStatus(isOnlineRef.current ? 'synced' : 'offline');
      } catch (err: any) {
        setLastSyncError(err?.message || 'تعذر مزامنة الإعدادات');
        setSyncStatus('error');
        throw err;
      }
    },
    [isFirebaseSyncActive, activeOrg, firebaseUser]
  );

  const logActivity = useCallback(
    async (entry: {
      action: string;
      entityType: ActivityEntityType;
      entityId?: string;
      summary: string;
    }) => {
      if (!isFirebaseSyncActive || !activeOrg || !firebaseUser) return;
      const es = await loadEnterpriseSync();
      await es.appendOrgActivityLog(activeOrg.id, firebaseUser, entry).catch(() => {});
    },
    [isFirebaseSyncActive, activeOrg, firebaseUser]
  );

  const updateOrgProfile = useCallback(
    async (updates: {
      name?: string;
      joinCode?: string;
      currencyCode?: string;
      currencySymbol?: string;
      phone?: string;
      address?: string;
    }) => {
      if (!isEnterpriseMode || !activeOrg || !firebaseUser) {
        throw new Error('يجب الاتصال بمؤسسة سحابية لتحديث بيانات المؤسسة.');
      }
      const es = await loadEnterpriseSync();
      await es.updateOrganizationMetadata(activeOrg.id, updates);
      setActiveOrg((prev) => (prev ? { ...prev, ...updates } : prev));
      await es
        .appendOrgActivityLog(activeOrg.id, firebaseUser, {
          action: 'org_updated',
          entityType: 'org',
          entityId: activeOrg.id,
          summary: `تحديث بيانات المؤسسة والعملة (${updates.name || activeOrg.name})`
        })
        .catch(() => {});
    },
    [isEnterpriseMode, activeOrg, firebaseUser]
  );

  const saveBranch = useCallback(
    async (branch: {
      id?: string;
      code: string;
      name: string;
      address?: string;
      phone?: string;
      isMain: boolean;
      active: boolean;
    }): Promise<string> => {
      if (!isEnterpriseMode || !activeOrg || !firebaseUser) {
        throw new Error('يجب الاتصال بمؤسسة سحابية لإدارة الفروع.');
      }
      const es = await loadEnterpriseSync();
      const savedId = await es.upsertOrgBranch(activeOrg.id, firebaseUser.uid, branch);
      await es
        .appendOrgActivityLog(activeOrg.id, firebaseUser, {
          action: branch.id ? 'branch_updated' : 'branch_created',
          entityType: 'branch',
          entityId: savedId,
          summary: `${branch.id ? 'تعديل' : 'إضافة'} فرع/مخزن: ${branch.name} (${branch.code})`
        })
        .catch(() => {});
      return savedId;
    },
    [isEnterpriseMode, activeOrg, firebaseUser]
  );

  const removeBranch = useCallback(
    async (branchId: string) => {
      if (!isEnterpriseMode || !activeOrg || !firebaseUser) {
        throw new Error('يجب الاتصال بمؤسسة سحابية لحذف الفروع.');
      }
      const es = await loadEnterpriseSync();
      await es.deleteOrgBranch(activeOrg.id, branchId);
      await es
        .appendOrgActivityLog(activeOrg.id, firebaseUser, {
          action: 'branch_deleted',
          entityType: 'branch',
          entityId: branchId,
          summary: `حذف فرع/مخزن (${branchId})`
        })
        .catch(() => {});
    },
    [isEnterpriseMode, activeOrg, firebaseUser]
  );

  return (
    <EnterpriseContext.Provider
      value={{
        authReady,
        firebaseUser,
        userProfile,
        activeOrg,
        myMembership,
        pendingInvites,
        pendingJoinOrgId,
        orgMembers,
        orgInvites,
        joinRequests,
        orgBranches,
        activityLogs,
        remoteItems,
        remoteSessions,
        remoteActiveSessions,
        syncStatus,
        lastSyncError,
        isEnterpriseMode,
        isOrgAdmin,
        setSyncStatus,
        signInWithGoogle,
        signOutEnterprise,
        refreshEnterpriseState,
        createWorkspace,
        updateOrgProfile,
        saveBranch,
        removeBranch,
        logActivity,
        acceptInvite,
        submitJoinRequest,
        cancelPendingJoinRequest,
        pushSettingsToOrg,
        isOnline,
        syncConfig,
        updateSyncConfig,
        storageStats,
        outboxEntries,
        syncConflicts,
        isFlushingOutbox,
        lastFlushMessage,
        triggerOutboxSync,
        refreshOutboxState,
        resolveConflictItem,
        clearSyncedQueue
      }}
    >
      {children}
    </EnterpriseContext.Provider>
  );
};

export const useEnterprise = (): EnterpriseContextValue => {
  const ctx = useContext(EnterpriseContext);
  if (!ctx) {
    throw new Error('useEnterprise must be used within an EnterpriseProvider');
  }
  return ctx;
};
