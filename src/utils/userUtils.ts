import { markSettingsUnsyncedLocally } from './storage';

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: 'أصناف المخزون' | 'الاستعلام' | 'الجرد الميداني' | 'التقارير' | 'الإعدادات والنظام' | 'إدارة المستخدمين';
}

export interface UserAccount {
  id: string;
  username: string;
  name: string;
  role: string;
  password: string;
  isSystem?: boolean;
  permissions: string[];
  createdAt: string;
  lastLogin?: string;
}

export const ALL_PERMISSIONS: PermissionDefinition[] = [
  // أصناف المخزون
  { key: 'view_catalog', label: 'عرض الأصناف والمخزون', description: 'السماح بتصفح قائمة جميع الأصناف والبحث فيها', category: 'أصناف المخزون' },
  { key: 'edit_items', label: 'إضافة وتعديل الأصناف والأسعار', description: 'إضافة صنف جديد، وتعديل أسعار البيع والتكلفة والعبوات', category: 'أصناف المخزون' },
  { key: 'delete_items', label: 'حذف الأصناف وقاعدة البيانات', description: 'حذف صنف أو أصناف محددة أو تفريغ القاعدة', category: 'أصناف المخزون' },

  // الاستعلام
  { key: 'view_inquiry', label: 'الاستعلام عن الأصناف والباركود', description: 'تصفح شاشة البحث السريع والباركود والوحدات', category: 'الاستعلام' },

  // الجرد الميداني
  { key: 'run_audit', label: 'بدء وإجراء الجرد الميداني', description: 'فتح جلسة جرد جديدة، قراءة الباركود وإدخال الكميات', category: 'الجرد الميداني' },
  { key: 'edit_audit_records', label: 'تعديل وحذف سجلات الجرد', description: 'تغيير الكميات المجرودة وتعديل الموقع/الأعمدة في الجرد', category: 'الجرد الميداني' },
  { key: 'complete_audit', label: 'اعتماد وإغلاق الجلسات', description: 'إنهاء الجرد واعتماد النتائج بشكل نهائي', category: 'الجرد الميداني' },

  // التقارير
  { key: 'view_reports', label: 'عرض تقارير الفروقات والتكاليف', description: 'استعراض مطابقة الجرد، تقارير العجز والزيادة والمالية', category: 'التقارير' },
  { key: 'export_reports', label: 'تصدير وطباعة التقارير', description: 'تنزيل كشوفات الإكسل وطباعة تقارير الجرد المعتمدة', category: 'التقارير' },

  // الإعدادات والنظام
  { key: 'manage_settings', label: 'الضبط واستيراد الإكسل والنسخ', description: 'تهيئة بيانات الترويسة والمخزن واستيراد وتصدير الإكسل', category: 'الإعدادات والنظام' },

  // إدارة المستخدمين
  { key: 'manage_users', label: 'إدارة المستخدمين والصلاحيات', description: 'إضافة مستخدمين جدد وتغيير كلمات السر والصلاحيات', category: 'إدارة المستخدمين' },
];

export const INITIAL_USERS: UserAccount[] = [
  {
    id: 'usr_admin',
    username: 'admin',
    name: 'مدير النظام / الصيدلي المسؤول',
    role: 'مدير النظام',
    password: '123',
    isSystem: true,
    permissions: ALL_PERMISSIONS.map((p) => p.key),
    createdAt: new Date().toISOString()
  },
  {
    id: 'usr_auditor',
    username: 'auditor',
    name: 'مسؤول الجرد والمخزن',
    role: 'مراقب مخزني',
    password: '123',
    isSystem: true,
    permissions: ['view_catalog', 'view_inquiry', 'run_audit', 'edit_audit_records', 'complete_audit', 'view_reports', 'export_reports'],
    createdAt: new Date().toISOString()
  },
  {
    id: 'usr_pharmacist',
    username: 'pharmacist',
    name: 'صيدلي مناوب',
    role: 'صيدلي',
    password: '123',
    isSystem: false,
    permissions: ['view_catalog', 'view_inquiry'],
    createdAt: new Date().toISOString()
  }
];

const USER_STORAGE_KEY = 'rama_user_accounts';

export const loadUserAccounts = (): UserAccount[] => {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Error loading user accounts:', e);
  }
  // Fallback to initial users and save them
  saveUserAccounts(INITIAL_USERS, false);
  return INITIAL_USERS;
};

export const saveUserAccounts = (users: UserAccount[], syncToFile: boolean = true): void => {
  try {
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(users));
    if (syncToFile) {
      markSettingsUnsyncedLocally();
    }
  } catch (e) {
    console.error('Error saving user accounts:', e);
  }
};

export const normalizeArabicDigits = (str: string): string => {
  if (!str) return '';
  const arabicDigits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  const persianDigits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  let result = str.trim();
  for (let i = 0; i < 10; i++) {
    result = result.replace(new RegExp(arabicDigits[i], 'g'), i.toString());
    result = result.replace(new RegExp(persianDigits[i], 'g'), i.toString());
  }
  return result;
};

export const normalizeLoginUsername = (input: string): string => {
  if (!input) return 'admin';
  const clean = input.trim().toLowerCase();

  // Admin synonyms in Arabic, English, and user emails
  const adminSynonyms = [
    'admin', 'administrator', 'root', 'user', 'owner',
    'مدير', 'المدير', 'مدير النظام', 'مدير_النظام', 'ادمن', 'أدمن', 'الادمن', 'الأدمن',
    'alyzrymhmd700', 'alyzrymhmd700@gmail.com', 'صيدلية راما', 'صيدلية_راما', 'صيدلية', 'راما'
  ];
  if (
    adminSynonyms.includes(clean) ||
    clean.includes('مدير') ||
    clean.includes('admin') ||
    clean.includes('أدمن') ||
    clean.includes('ادمن') ||
    clean.includes('rama') ||
    clean.includes('راما') ||
    clean.includes('alyzrymhmd700')
  ) {
    return 'admin';
  }

  // Auditor synonyms in Arabic and English
  const auditorSynonyms = [
    'auditor', 'جرد', 'الجرد', 'مراقب', 'المراقب', 'مراقب مخزني', 'مراقب_مخزني', 'مسؤول الجرد', 'مسؤول_الجرد'
  ];
  if (auditorSynonyms.includes(clean) || clean.includes('جرد') || clean.includes('مراقب')) {
    return 'auditor';
  }

  // Pharmacist synonyms
  const pharmacistSynonyms = [
    'pharmacist', 'صيدلي', 'الصيدلي', 'صيدلاني', 'الصيدلاني', 'صيدلي مناوب', 'صيدلي_مناوب'
  ];
  if (pharmacistSynonyms.includes(clean) || clean.includes('صيدل')) {
    return 'pharmacist';
  }

  return clean;
};

export const getUserByUsername = (username: string): UserAccount | null => {
  const users = loadUserAccounts();
  const clean = normalizeLoginUsername(username);
  return users.find((u) => u.username.toLowerCase() === clean) || null;
};

export const hasUserPermission = (
  currentUser: { username: string; role?: string; permissions?: string[] } | null,
  permissionKey: string
): boolean => {
  // Fail-closed: unauthenticated or empty user has no permissions
  if (!currentUser || !currentUser.username) return false;

  const cleanUsername = currentUser.username.trim().toLowerCase();

  // Master superadmin 'admin' or role containing 'مدير' has full access
  if (
    cleanUsername === 'admin' ||
    cleanUsername === 'administrator' ||
    cleanUsername === 'root' ||
    currentUser.role === 'مدير النظام' ||
    (currentUser.role && currentUser.role.includes('مدير'))
  ) {
    return true;
  }

  // Prefer explicit session permissions (especially in Enterprise cloud RBAC mode)
  if (currentUser.permissions && Array.isArray(currentUser.permissions)) {
    return currentUser.permissions.includes(permissionKey);
  }

  // Look up saved local account permissions as secondary fallback
  const account = getUserByUsername(currentUser.username);
  if (account) {
    if (
      account.username.trim().toLowerCase() === 'admin' ||
      account.role === 'مدير النظام' ||
      (account.role && account.role.includes('مدير'))
    ) {
      return true;
    }
    if (account.permissions && Array.isArray(account.permissions)) {
      return account.permissions.includes(permissionKey);
    }
  }

  // Fail-closed by default
  return false;
};
