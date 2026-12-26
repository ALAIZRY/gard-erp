import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch,
  Unsubscribe
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType, User } from '../firebase';
import { Item, AuditSession, PriceChangeRecord, OutboxQueueEntry } from '../types';
import { OutboxBatchItemResult } from './outboxSync';
import { ALL_PERMISSIONS } from './userUtils';
import { appendOperationsLogEntry, getOrCreateDeviceId, isNativePlatform } from './nativeFilesystem';

const recordEnterpriseJournal = async (params: {
  operationType: 'enterprise_sync' | 'branch_update' | 'settings_update';
  entityType: 'item' | 'session' | 'branch' | 'settings' | 'journal';
  entityId: string;
  summary: string;
  data?: any;
  userId?: string;
  clientTxId?: string;
  branchId?: string;
}) => {
  try {
    await appendOperationsLogEntry({
      id: `ent_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      client_tx_id: params.clientTxId || `ent_tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      operation_type: params.operationType,
      entity_type: params.entityType,
      entity_id: params.entityId,
      summary: params.summary,
      data: params.data,
      user: { id: params.userId, name: params.userId ? `user:${params.userId.slice(0, 8)}` : 'firebase' },
      device_id: getOrCreateDeviceId(),
      branch_id: params.branchId || 'branch_main',
      platform: isNativePlatform() ? 'android' : 'web',
      timestamp: new Date().toISOString(),
      sync_status: 'synced'
    });
  } catch {
    // Non-blocking mirror
  }
};

export interface UserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  activeOrgId?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface OrganizationDoc {
  id: string;
  name: string;
  ownerUid: string;
  ownerEmail: string;
  joinCode: string;
  currencyCode?: string;
  currencySymbol?: string;
  phone?: string;
  address?: string;
  maxBranches?: number;
  maxUsers?: number;
  planStatus?: 'trial' | 'active' | 'suspended';
  createdAt?: any;
  updatedAt?: any;
}

export interface BranchDoc {
  id: string;
  code: string;
  name: string;
  address?: string;
  phone?: string;
  isMain: boolean;
  active: boolean;
  updatedByUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export type ActivityEntityType = 'org' | 'branch' | 'item' | 'session' | 'member' | 'settings' | 'import';

export interface ActivityLogDoc {
  id: string;
  action: string;
  entityType: ActivityEntityType;
  entityId?: string;
  summary: string;
  actorName: string;
  actorEmail?: string;
  createdByUid: string;
  createdAt?: any;
}

export interface OrganizationMemberDoc {
  uid: string;
  email: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
  active: boolean;
  permissions: string[];
  addedByUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface OrganizationInviteDoc {
  id: string;
  orgId: string;
  orgName: string;
  invitedEmail: string;
  employeeName: string;
  role: string;
  isAdmin: boolean;
  permissions: string[];
  status: 'pending' | 'accepted' | 'revoked';
  createdByUid: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface JoinRequestDoc {
  uid: string;
  orgId: string;
  email: string;
  displayName: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt?: any;
  updatedAt?: any;
}

export interface WorkspaceSettingsPayload {
  headerSettings?: Record<string, any>;
  mainCategories?: any[];
  subCategories?: any[];
  units?: any[];
}

// Track known server metadata to satisfy immutable createdAt/createdByUid checks without extra reads
const itemMetaCache = new Map<string, { createdAt: any }>();
const sessionMetaCache = new Map<string, { createdAt: any; createdByUid: string }>();
const branchMetaCache = new Map<string, { createdAt: any }>();

export const sanitizeFirestoreId = (rawId: string, prefix = 'id'): string => {
  const cleaned = (rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned.length > 0 && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
};

export const buildInviteId = (orgId: string, email: string): string => {
  const safeEmail = email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  return `${orgId}__${safeEmail}`.slice(0, 128);
};

const truncStr = (val: unknown, maxLen: number): string | undefined => {
  if (val === undefined || val === null) return undefined;
  const s = String(val).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
};

const toSafeArray = (val: unknown, maxLen = 25): any[] | undefined => {
  if (val === undefined || val === null) return undefined;
  if (Array.isArray(val)) return val.slice(0, maxLen);
  if (typeof val === 'string') {
    const parts = val
      .split(/[,،\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.slice(0, maxLen);
  }
  return undefined;
};

const toSafeNumber = (val: unknown, fallback = 0): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

export const sanitizeItemForFirestore = (
  item: Item,
  uid: string,
  existingCreatedAt?: any
): Record<string, any> => {
  const id = sanitizeFirestoreId(item.id || item.code, 'item');
  const docData: Record<string, any> = {
    id,
    code: truncStr(item.code || id, 64) || id,
    name: truncStr(item.name || 'صنف بدون اسم', 220) || 'صنف',
    unit: truncStr(item.unit ?? '', 64) ?? '',
    barcode: truncStr(item.barcode ?? '', 80) ?? '',
    pack: truncStr(item.pack ?? '', 80) ?? '',
    initialCost: toSafeNumber(item.initialCost, 0),
    price: toSafeNumber(item.price, toSafeNumber(item.sellingPrice, 0)),
    sellingPrice: toSafeNumber(item.sellingPrice, 0),
    updatedByUid: uid,
    createdAt: existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  const optionalStrings: Array<[keyof Item, number]> = [
    ['foreignName', 220],
    ['englishName', 220],
    ['scientificName', 220],
    ['specs', 500],
    ['description', 800],
    ['barcode1', 80],
    ['barcode2', 80],
    ['barcode3', 80],
    ['batchNo', 64],
    ['expiryDate', 40],
    ['category', 120],
    ['mainCategory', 120],
    ['subCategory', 120],
    ['lastUpdated', 64]
  ];
  const branchVal = truncStr(item.branch_id, 64);
  if (branchVal) {
    docData.branchId = branchVal;
  }
  for (const [key, maxLen] of optionalStrings) {
    const val = truncStr(item[key], maxLen);
    if (val !== undefined) docData[key] = val;
  }

  const optionalNums: Array<keyof Item> = [
    'currentStock',
    'quantity',
    'maxSellingPrice',
    'minSellingPrice'
  ];
  for (const key of optionalNums) {
    if (item[key] !== undefined && item[key] !== null && Number.isFinite(Number(item[key]))) {
      docData[key] = Number(item[key]);
    }
  }

  const unitsArr = toSafeArray(item.units, 25);
  if (unitsArr !== undefined) docData.units = unitsArr;
  const barcodesArr = toSafeArray(item.barcodes, 25);
  if (barcodesArr !== undefined) docData.barcodes = barcodesArr;
  const foreignArr = toSafeArray(item.foreignNames, 25);
  if (foreignArr !== undefined) docData.foreignNames = foreignArr;
  if (Array.isArray(item.unitDetails)) {
    docData.unitDetails = item.unitDetails.slice(0, 25).map((ud) => ({
      unit: truncStr(ud.unit, 64) || '',
      sellingPrice: toSafeNumber(ud.sellingPrice, 0),
      initialCost: toSafeNumber(ud.initialCost, 0),
      ...(ud.barcode ? { barcode: truncStr(ud.barcode, 80) } : {}),
      ...(ud.barcode1 ? { barcode1: truncStr(ud.barcode1, 80) } : {}),
      ...(ud.barcode2 ? { barcode2: truncStr(ud.barcode2, 80) } : {}),
      ...(ud.pack ? { pack: truncStr(ud.pack, 64) } : {})
    }));
  }

  return docData;
};

export const sanitizeSessionForFirestore = (
  session: AuditSession,
  uid: string,
  existingCreatedAt?: any,
  existingCreatedByUid?: string
): Record<string, any> => {
  const id = sanitizeFirestoreId(session.id, 'audit');
  const safeRecords = Array.isArray(session.records)
    ? session.records.slice(0, 1500).map((rec) => {
        const cleanRec: Record<string, any> = {};
        for (const [k, v] of Object.entries(rec)) {
          if (v !== undefined) cleanRec[k] = v;
        }
        return cleanRec;
      })
    : [];

  const totalCostValue = Number(
    safeRecords.reduce((sum, r) => sum + (Number(r.totalCostValue) || 0), 0).toFixed(2)
  );
  const totalSellingValue = Number(
    safeRecords.reduce((sum, r) => sum + (Number(r.totalSellingValue) || 0), 0).toFixed(2)
  );

  const docData: Record<string, any> = {
    id,
    title: truncStr(session.title || 'جلسة جرد', 200) || 'جلسة جرد',
    date: truncStr(session.date || new Date().toISOString().split('T')[0], 40) || new Date().toISOString().split('T')[0],
    status: session.status === 'completed' ? 'completed' : 'active',
    auditorName: truncStr(session.auditorName || 'موظف', 120) || 'موظف',
    recordCount: safeRecords.length,
    totalCostValue,
    totalSellingValue,
    records: safeRecords,
    createdByUid: existingCreatedByUid || uid,
    updatedByUid: uid,
    createdAt: existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  const branchStr = truncStr(session.branch_id, 64);
  if (branchStr) {
    docData.branchId = branchStr;
  }

  const notesStr = truncStr(session.notes, 600);
  if (notesStr !== undefined && notesStr.length > 0) {
    docData.notes = notesStr;
  }

  return docData;
};

// ============================================================================
// User Profile & Organization Provisioning
// ============================================================================
export const ensureUserProfile = async (user: User): Promise<UserProfileDoc> => {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfileDoc;
    }
    const profile: UserProfileDoc = {
      uid: user.uid,
      email: user.email || '',
      displayName: truncStr(user.displayName || user.email?.split('@')[0] || 'مستخدم', 120) || 'مستخدم',
      activeOrgId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    await setDoc(ref, profile);
    return { ...profile, activeOrgId: '' };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const setUserActiveOrgId = async (uid: string, orgId: string): Promise<void> => {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      activeOrgId: orgId,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
};

export const fetchOrganization = async (orgId: string): Promise<OrganizationDoc | null> => {
  const path = `orgs/${orgId}`;
  try {
    const snap = await getDoc(doc(db, 'orgs', orgId));
    return snap.exists() ? (snap.data() as OrganizationDoc) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
};

export const fetchMyOrgMembership = async (
  orgId: string,
  uid: string
): Promise<OrganizationMemberDoc | null> => {
  const path = `orgs/${orgId}/members/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'orgs', orgId, 'members', uid));
    return snap.exists() ? (snap.data() as OrganizationMemberDoc) : null;
  } catch {
    return null;
  }
};

export const createOrganizationWorkspace = async (
  user: User,
  orgName: string,
  initialItems: Item[] = [],
  initialSessions: AuditSession[] = [],
  initialSettings?: WorkspaceSettingsPayload
): Promise<OrganizationDoc> => {
  const orgId = `org_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const joinCode = `RM-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  const cleanName = truncStr(orgName, 140) || 'صيدلية راما';

  const orgDoc: OrganizationDoc = {
    id: orgId,
    name: cleanName,
    ownerUid: user.uid,
    ownerEmail: user.email || '',
    joinCode,
    currencyCode: 'YER',
    currencySymbol: 'ر.ي',
    maxBranches: 10,
    maxUsers: 50,
    planStatus: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  const ownerMember: OrganizationMemberDoc = {
    uid: user.uid,
    email: user.email || '',
    displayName: truncStr(user.displayName || user.email || 'مدير المؤسسة', 120) || 'مدير المؤسسة',
    role: 'مدير النظام',
    isAdmin: true,
    active: true,
    permissions: ALL_PERMISSIONS.map((p) => p.key),
    addedByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  const mainBranch: BranchDoc = {
    id: 'branch_main',
    code: 'BR-001',
    name: 'الفرع / المخزن الرئيسي',
    isMain: true,
    active: true,
    updatedByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orgs', orgId), orgDoc);
    batch.set(doc(db, 'orgs', orgId, 'members', user.uid), ownerMember);
    batch.set(doc(db, 'orgs', orgId, 'branches', mainBranch.id), mainBranch);
    batch.update(doc(db, 'users', user.uid), {
      activeOrgId: orgId,
      updatedAt: serverTimestamp()
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `orgs/${orgId}`);
  }

  // Record initial creation entry in the immutable activity log
  await appendOrgActivityLog(orgId, user, {
    action: 'org_created',
    entityType: 'org',
    entityId: orgId,
    summary: `تم تأسيس قاعدة بيانات المؤسسة "${cleanName}" وإنشاء الفرع الرئيسي`
  }).catch(() => {});

  // Migrate initial local workspace data if present
  if (initialSettings) {
    await syncWorkspaceSettingsToOrg(orgId, user.uid, initialSettings).catch(() => {});
  }
  if (initialItems.length > 0) {
    await batchUpsertOrgItems(orgId, user.uid, initialItems).catch(() => {});
  }
  for (const s of initialSessions.slice(0, 50)) {
    await upsertOrgSession(orgId, user.uid, s).catch(() => {});
  }

  return orgDoc;
};

export const updateOrganizationMetadata = async (
  orgId: string,
  updates: {
    name?: string;
    joinCode?: string;
    currencyCode?: string;
    currencySymbol?: string;
    phone?: string;
    address?: string;
  }
): Promise<void> => {
  const path = `orgs/${orgId}`;
  const payload: Record<string, any> = {
    updatedAt: serverTimestamp()
  };
  if (updates.name !== undefined) payload.name = truncStr(updates.name, 140) || 'المؤسسة';
  if (updates.joinCode !== undefined) {
    const cleanCode = updates.joinCode.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
    if (cleanCode.length >= 4) payload.joinCode = cleanCode;
  }
  if (updates.currencyCode !== undefined) payload.currencyCode = truncStr(updates.currencyCode, 10) || 'YER';
  if (updates.currencySymbol !== undefined) payload.currencySymbol = truncStr(updates.currencySymbol, 12) || 'ر.ي';
  if (updates.phone !== undefined) payload.phone = truncStr(updates.phone, 40) ?? '';
  if (updates.address !== undefined) payload.address = truncStr(updates.address, 200) ?? '';

  try {
    await updateDoc(doc(db, 'orgs', orgId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
};

// ============================================================================
// Employee Invitations & Join Requests
// ============================================================================
export const fetchPendingInvitesForEmail = async (
  email: string
): Promise<OrganizationInviteDoc[]> => {
  const path = 'invites';
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  try {
    const q = query(
      collection(db, path),
      where('invitedEmail', '==', cleanEmail),
      where('status', '==', 'pending'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as OrganizationInviteDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
};

export const acceptOrganizationInvite = async (
  user: User,
  invite: OrganizationInviteDoc
): Promise<void> => {
  const path = `orgs/${invite.orgId}/members/${user.uid}`;
  try {
    const batch = writeBatch(db);
    const memberDoc: OrganizationMemberDoc = {
      uid: user.uid,
      email: user.email || invite.invitedEmail,
      displayName: truncStr(invite.employeeName || user.displayName || user.email || 'موظف', 120) || 'موظف',
      role: truncStr(invite.role, 60) || 'موظف',
      isAdmin: Boolean(invite.isAdmin),
      active: true,
      permissions: Array.isArray(invite.permissions) ? invite.permissions.slice(0, 25) : [],
      addedByUid: invite.createdByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    batch.set(doc(db, 'orgs', invite.orgId, 'members', user.uid), memberDoc);
    batch.update(doc(db, 'invites', invite.id), {
      status: 'accepted',
      updatedAt: serverTimestamp()
    });
    batch.update(doc(db, 'users', user.uid), {
      activeOrgId: invite.orgId,
      updatedAt: serverTimestamp()
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const createOrUpdateEmployeeInvite = async (
  adminUid: string,
  orgId: string,
  orgName: string,
  params: {
    email: string;
    employeeName: string;
    role: string;
    isAdmin: boolean;
    permissions: string[];
  }
): Promise<OrganizationInviteDoc> => {
  const cleanEmail = params.email.trim().toLowerCase();
  const inviteId = buildInviteId(orgId, cleanEmail);
  const path = `invites/${inviteId}`;
  const ref = doc(db, 'invites', inviteId);

  try {
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await updateDoc(ref, {
        employeeName: truncStr(params.employeeName, 120) || cleanEmail,
        role: truncStr(params.role, 60) || 'موظف',
        isAdmin: Boolean(params.isAdmin),
        permissions: params.permissions.slice(0, 25),
        status: 'pending',
        updatedAt: serverTimestamp()
      });
      return existingSnap.data() as OrganizationInviteDoc;
    }

    const inviteDoc: OrganizationInviteDoc = {
      id: inviteId,
      orgId,
      orgName: truncStr(orgName, 140) || 'المؤسسة',
      invitedEmail: cleanEmail,
      employeeName: truncStr(params.employeeName, 120) || cleanEmail,
      role: truncStr(params.role, 60) || 'موظف',
      isAdmin: Boolean(params.isAdmin),
      permissions: params.permissions.slice(0, 25),
      status: 'pending',
      createdByUid: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    await setDoc(ref, inviteDoc);
    return inviteDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const revokeEmployeeInvite = async (inviteId: string): Promise<void> => {
  const path = `invites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'invites', inviteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
};

export const requestJoinOrganizationById = async (user: User, orgIdInput: string): Promise<void> => {
  const orgId = sanitizeFirestoreId(orgIdInput, 'org');
  const path = `orgs/${orgId}/joinRequests/${user.uid}`;
  try {
    await setDoc(doc(db, 'orgs', orgId, 'joinRequests', user.uid), {
      uid: user.uid,
      orgId,
      email: user.email || '',
      displayName: truncStr(user.displayName || user.email || 'موظف', 120) || 'موظف',
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
};

export const approveJoinRequest = async (
  adminUid: string,
  orgId: string,
  req: JoinRequestDoc,
  role: string,
  isAdmin: boolean,
  permissions: string[]
): Promise<void> => {
  const path = `orgs/${orgId}/members/${req.uid}`;
  try {
    const batch = writeBatch(db);
    const memberDoc: OrganizationMemberDoc = {
      uid: req.uid,
      email: req.email,
      displayName: truncStr(req.displayName, 120) || req.email,
      role: truncStr(role, 60) || 'موظف',
      isAdmin,
      active: true,
      permissions: permissions.slice(0, 25),
      addedByUid: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    batch.set(doc(db, 'orgs', orgId, 'members', req.uid), memberDoc);
    batch.update(doc(db, 'orgs', orgId, 'joinRequests', req.uid), {
      status: 'approved',
      updatedAt: serverTimestamp()
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const rejectJoinRequest = async (orgId: string, userId: string): Promise<void> => {
  const path = `orgs/${orgId}/joinRequests/${userId}`;
  try {
    await updateDoc(doc(db, 'orgs', orgId, 'joinRequests', userId), {
      status: 'rejected',
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
};

export const updateMemberPermissions = async (
  orgId: string,
  memberUid: string,
  updates: {
    displayName: string;
    role: string;
    isAdmin: boolean;
    active: boolean;
    permissions: string[];
  }
): Promise<void> => {
  const path = `orgs/${orgId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'orgs', orgId, 'members', memberUid), {
      displayName: truncStr(updates.displayName, 120) || 'موظف',
      role: truncStr(updates.role, 60) || 'موظف',
      isAdmin: Boolean(updates.isAdmin),
      active: Boolean(updates.active),
      permissions: updates.permissions.slice(0, 25),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
};

export const removeMemberFromOrg = async (orgId: string, memberUid: string): Promise<void> => {
  const path = `orgs/${orgId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'members', memberUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
};

// ============================================================================
// Real-Time Listeners (Auth + Org Gated, Quota-Bounded)
// ============================================================================
export const subscribeOrgItems = (
  orgId: string,
  onData: (items: Item[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/items`;
  const q = query(collection(db, 'orgs', orgId, 'items'), limit(2000));
  return onSnapshot(
    q,
    (snap) => {
      const list: Item[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d.createdAt) {
          itemMetaCache.set(docSnap.id, { createdAt: d.createdAt });
        }
        list.push({
          ...d,
          id: docSnap.id
        } as Item);
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const subscribeOrgSessions = (
  orgId: string,
  onData: (sessions: AuditSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/sessions`;
  const q = query(
    collection(db, 'orgs', orgId, 'sessions'),
    orderBy('updatedAt', 'desc'),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: AuditSession[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d.createdAt && d.createdByUid) {
          sessionMetaCache.set(docSnap.id, {
            createdAt: d.createdAt,
            createdByUid: d.createdByUid
          });
        }
        list.push({
          id: docSnap.id,
          title: d.title || 'جلسة جرد',
          date: d.date || '',
          status: d.status === 'completed' ? 'completed' : 'active',
          auditorName: d.auditorName || '',
          notes: d.notes,
          records: Array.isArray(d.records) ? d.records : []
        });
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const subscribeOrgSettings = (
  orgId: string,
  onData: (settings: WorkspaceSettingsPayload) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/settings/workspace`;
  return onSnapshot(
    doc(db, 'orgs', orgId, 'settings', 'workspace'),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        onData({
          headerSettings: d.headerSettings,
          mainCategories: d.mainCategories,
          subCategories: d.subCategories,
          units: d.units
        });
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const subscribeOrgMembers = (
  orgId: string,
  onData: (members: OrganizationMemberDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/members`;
  const q = query(collection(db, 'orgs', orgId, 'members'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as OrganizationMemberDoc));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const subscribeOrgInvites = (
  orgId: string,
  onData: (invites: OrganizationInviteDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = 'invites';
  const q = query(collection(db, 'invites'), where('orgId', '==', orgId), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as OrganizationInviteDoc));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const subscribeOrgJoinRequests = (
  orgId: string,
  onData: (requests: JoinRequestDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/joinRequests`;
  const q = query(
    collection(db, 'orgs', orgId, 'joinRequests'),
    where('status', '==', 'pending'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as JoinRequestDoc));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

// ============================================================================
// Write & Mutation Sync Operations (Targeted, Debounce-Safe, Schema Validated)
// ============================================================================
export const upsertOrgItem = async (
  orgId: string,
  uid: string,
  item: Item
): Promise<void> => {
  const id = sanitizeFirestoreId(item.id || item.code, 'item');
  const path = `orgs/${orgId}/items/${id}`;
  const ref = doc(db, 'orgs', orgId, 'items', id);

  try {
    let meta = itemMetaCache.get(id);
    if (!meta) {
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data().createdAt) {
        meta = { createdAt: snap.data().createdAt };
        itemMetaCache.set(id, meta);
      }
    }
    const payload = sanitizeItemForFirestore(item, uid, meta?.createdAt);
    if (meta?.createdAt) {
      const { id: _id, createdAt: _ca, ...updateFields } = payload;
      await updateDoc(ref, updateFields);
    } else {
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const deleteOrgItem = async (orgId: string, itemId: string): Promise<void> => {
  const id = sanitizeFirestoreId(itemId, 'item');
  const path = `orgs/${orgId}/items/${id}`;
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'items', id));
    itemMetaCache.delete(id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
};

export const batchUpsertOrgItems = async (
  orgId: string,
  uid: string,
  items: Item[]
): Promise<void> => {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const id = sanitizeFirestoreId(item.id || item.code, 'item');
      const ref = doc(db, 'orgs', orgId, 'items', id);
      const meta = itemMetaCache.get(id);
      const payload = sanitizeItemForFirestore(item, uid, meta?.createdAt);
      if (meta?.createdAt) {
        const { id: _id, createdAt: _ca, ...updateFields } = payload;
        batch.update(ref, updateFields);
      } else {
        batch.set(ref, payload);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `orgs/${orgId}/items`);
    }
  }
};

export const batchDeleteOrgItems = async (orgId: string, itemIds: string[]): Promise<void> => {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < itemIds.length; i += CHUNK_SIZE) {
    const chunk = itemIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawId of chunk) {
      const id = sanitizeFirestoreId(rawId, 'item');
      batch.delete(doc(db, 'orgs', orgId, 'items', id));
      itemMetaCache.delete(id);
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `orgs/${orgId}/items`);
    }
  }
};

export const upsertOrgSession = async (
  orgId: string,
  uid: string,
  session: AuditSession
): Promise<void> => {
  const id = sanitizeFirestoreId(session.id, 'audit');
  const path = `orgs/${orgId}/sessions/${id}`;
  const ref = doc(db, 'orgs', orgId, 'sessions', id);

  try {
    let meta = sessionMetaCache.get(id);
    if (!meta) {
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data().createdAt) {
        meta = {
          createdAt: snap.data().createdAt,
          createdByUid: snap.data().createdByUid || uid
        };
        sessionMetaCache.set(id, meta);
      }
    }
    const payload = sanitizeSessionForFirestore(session, uid, meta?.createdAt, meta?.createdByUid);
    if (meta?.createdAt) {
      const { id: _id, createdAt: _ca, createdByUid: _cbu, ...updateFields } = payload;
      await updateDoc(ref, updateFields);
    } else {
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const deleteOrgSession = async (orgId: string, sessionId: string): Promise<void> => {
  const id = sanitizeFirestoreId(sessionId, 'audit');
  const path = `orgs/${orgId}/sessions/${id}`;
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'sessions', id));
    sessionMetaCache.delete(id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
};

export const syncWorkspaceSettingsToOrg = async (
  orgId: string,
  uid: string,
  settings: WorkspaceSettingsPayload
): Promise<void> => {
  const path = `orgs/${orgId}/settings/workspace`;
  const ref = doc(db, 'orgs', orgId, 'settings', 'workspace');
  try {
    const snap = await getDoc(ref);
    const payload: Record<string, any> = {
      id: 'workspace',
      updatedByUid: uid,
      updatedAt: serverTimestamp()
    };
    if (settings.headerSettings && typeof settings.headerSettings === 'object') {
      payload.headerSettings = settings.headerSettings;
    }
    if (Array.isArray(settings.mainCategories)) {
      payload.mainCategories = settings.mainCategories.slice(0, 200);
    }
    if (Array.isArray(settings.subCategories)) {
      payload.subCategories = settings.subCategories.slice(0, 500);
    }
    if (Array.isArray(settings.units)) {
      payload.units = settings.units.slice(0, 200);
    }

    if (snap.exists()) {
      const { id: _id, ...updateFields } = payload;
      await updateDoc(ref, updateFields);
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp()
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const appendOrgPriceHistory = async (
  orgId: string,
  uid: string,
  records: PriceChangeRecord[]
): Promise<void> => {
  if (!records || records.length === 0) return;
  const path = `orgs/${orgId}/priceHistory`;
  const CHUNK_SIZE = 350;
  for (let i = 0; i < records.length; i += CHUNK_SIZE) {
    const chunk = records.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const r of chunk) {
      const id = sanitizeFirestoreId(r.id || `ph_${Date.now()}`, 'ph');
      batch.set(doc(db, 'orgs', orgId, 'priceHistory', id), {
        id,
        itemId: truncStr(r.itemId, 128) || id,
        itemCode: truncStr(r.itemCode, 64) || '0',
        itemName: truncStr(r.itemName, 220) || 'صنف',
        oldInitialCost: toSafeNumber(r.oldInitialCost, 0),
        newInitialCost: toSafeNumber(r.newInitialCost, 0),
        oldSellingPrice: toSafeNumber(r.oldSellingPrice, 0),
        newSellingPrice: toSafeNumber(r.newSellingPrice, 0),
        changedBy: truncStr(r.changedBy, 120) || auth.currentUser?.displayName || 'موظف',
        changeType: ['manual_edit', 'batch_percentage', 'excel_import', 'inline_edit'].includes(r.changeType)
          ? r.changeType
          : 'manual_edit',
        ...(r.reason ? { reason: truncStr(r.reason, 300) } : {}),
        timestamp: truncStr(r.timestamp || new Date().toISOString(), 64) || new Date().toISOString(),
        createdByUid: uid,
        createdAt: serverTimestamp()
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }
};

// ============================================================================
// Branches / Warehouses Management
// ============================================================================
export const subscribeOrgBranches = (
  orgId: string,
  onData: (branches: BranchDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/branches`;
  const q = query(collection(db, 'orgs', orgId, 'branches'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list: BranchDoc[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d.createdAt) {
          branchMetaCache.set(docSnap.id, { createdAt: d.createdAt });
        }
        list.push({ ...(d as BranchDoc), id: docSnap.id });
      });
      list.sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.code.localeCompare(b.code));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const upsertOrgBranch = async (
  orgId: string,
  uid: string,
  branch: {
    id?: string;
    code: string;
    name: string;
    address?: string;
    phone?: string;
    isMain: boolean;
    active: boolean;
  }
): Promise<string> => {
  const id = sanitizeFirestoreId(branch.id || `branch_${Date.now()}`, 'branch');
  const path = `orgs/${orgId}/branches/${id}`;
  const ref = doc(db, 'orgs', orgId, 'branches', id);

  try {
    let meta = branchMetaCache.get(id);
    if (!meta) {
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data().createdAt) {
        meta = { createdAt: snap.data().createdAt };
        branchMetaCache.set(id, meta);
      }
    }

    const payload: Record<string, any> = {
      code: truncStr(branch.code, 32) || 'BR-001',
      name: truncStr(branch.name, 140) || 'فرع',
      isMain: Boolean(branch.isMain),
      active: Boolean(branch.active),
      updatedByUid: uid,
      updatedAt: serverTimestamp()
    };
    if (branch.address !== undefined) payload.address = truncStr(branch.address, 220) ?? '';
    if (branch.phone !== undefined) payload.phone = truncStr(branch.phone, 40) ?? '';

    if (meta?.createdAt) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ...payload,
        id,
        createdAt: serverTimestamp()
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
};

export const deleteOrgBranch = async (orgId: string, branchId: string): Promise<void> => {
  const id = sanitizeFirestoreId(branchId, 'branch');
  const path = `orgs/${orgId}/branches/${id}`;
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'branches', id));
    branchMetaCache.delete(id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
};

// ============================================================================
// Immutable Operational Activity Log (Append-Only)
// ============================================================================
export const subscribeOrgActivityLogs = (
  orgId: string,
  onData: (logs: ActivityLogDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const path = `orgs/${orgId}/activityLogs`;
  const q = query(
    collection(db, 'orgs', orgId, 'activityLogs'),
    orderBy('createdAt', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as ActivityLogDoc), id: d.id })));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
    }
  );
};

export const appendOrgActivityLog = async (
  orgId: string,
  actor: User,
  entry: {
    action: string;
    entityType: ActivityEntityType;
    entityId?: string;
    summary: string;
  }
): Promise<void> => {
  const id = sanitizeFirestoreId(`log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, 'log');
  const path = `orgs/${orgId}/activityLogs/${id}`;
  try {
    await setDoc(doc(db, 'orgs', orgId, 'activityLogs', id), {
      id,
      action: truncStr(entry.action, 80) || 'action',
      entityType: entry.entityType,
      ...(entry.entityId ? { entityId: truncStr(entry.entityId, 128) } : {}),
      summary: truncStr(entry.summary, 400) || 'عملية في النظام',
      actorName: truncStr(actor.displayName || actor.email || 'موظف', 120) || 'موظف',
      ...(actor.email ? { actorEmail: truncStr(actor.email, 160) } : {}),
      createdByUid: actor.uid,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
};

// ============================================================================
// Optional Isolated Firebase Outbox Batch Executor (Only when syncProvider==='firebase')
// ============================================================================
export const executeOptionalFirebaseOutboxBatch = async (
  orgId: string,
  uid: string,
  entries: OutboxQueueEntry[]
): Promise<OutboxBatchItemResult[]> => {
  const results: OutboxBatchItemResult[] = [];
  for (const entry of entries) {
    try {
      if (entry.entity_type === 'item') {
        if (entry.operation === 'upsert' && entry.payload) {
          await upsertOrgItem(orgId, uid, entry.payload as Item);
        } else if (entry.operation === 'delete') {
          await deleteOrgItem(orgId, entry.entity_id);
        } else if (entry.operation === 'batch_upsert' && Array.isArray(entry.payload)) {
          await batchUpsertOrgItems(orgId, uid, entry.payload as Item[]);
        } else if (entry.operation === 'batch_delete' && Array.isArray(entry.payload)) {
          await batchDeleteOrgItems(orgId, entry.payload as string[]);
        }
      } else if (entry.entity_type === 'session') {
        if (entry.operation === 'upsert' && entry.payload) {
          await upsertOrgSession(orgId, uid, entry.payload as AuditSession);
        } else if (entry.operation === 'delete') {
          await deleteOrgSession(orgId, entry.entity_id);
        } else if (entry.operation === 'batch_delete' && Array.isArray(entry.payload)) {
          await Promise.all(
            (entry.payload as string[]).map((sid) => deleteOrgSession(orgId, sid))
          );
        }
      }
      results.push({ client_tx_id: entry.client_tx_id, status: 'synced' });
      await recordEnterpriseJournal({
        operationType: 'enterprise_sync',
        entityType: entry.entity_type === 'branch' ? 'branch' : entry.entity_type === 'settings' ? 'settings' : entry.entity_type,
        entityId: entry.entity_id,
        summary: `مزامنة Firebase (${entry.operation}): ${entry.entity_type} #${entry.entity_id}`,
        data: { operation: entry.operation, branch_id: entry.branch_id },
        userId: uid,
        clientTxId: entry.client_tx_id,
        branchId: entry.branch_id
      });
    } catch (err: any) {
      results.push({
        client_tx_id: entry.client_tx_id,
        status: 'error',
        reason: err?.message || 'تعذر المزامنة مع Firebase الاختياري'
      });
    }
  }
  return results;
};

