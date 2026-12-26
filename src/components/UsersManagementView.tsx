import React, { useState, useEffect } from 'react';
import {
  Users,
  UserPlus,
  Shield,
  ShieldCheck,
  Eye,
  EyeOff,
  Edit,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Search,
  UserCheck,
  Building2,
  Copy,
  Check,
  Mail,
  Cloud,
  UserX,
  Clock
} from 'lucide-react';
import {
  UserAccount,
  ALL_PERMISSIONS,
  PermissionDefinition,
  loadUserAccounts,
  saveUserAccounts
} from '../utils/userUtils';
import { useEnterprise } from '../contexts/EnterpriseContext';
import {
  OrganizationMemberDoc,
  JoinRequestDoc,
  createOrUpdateEmployeeInvite,
  revokeEmployeeInvite,
  approveJoinRequest,
  rejectJoinRequest,
  updateMemberPermissions,
  removeMemberFromOrg
} from '../utils/enterpriseSync';

interface UsersManagementViewProps {
  currentUsername?: string;
  onOpenEnterpriseConnect?: () => void;
}

export const UsersManagementView: React.FC<UsersManagementViewProps> = ({
  currentUsername,
  onOpenEnterpriseConnect
}) => {
  const {
    isEnterpriseMode,
    isOrgAdmin,
    firebaseUser,
    activeOrg,
    orgMembers,
    orgInvites,
    joinRequests
  } = useEnterprise();

  const [users, setUsers] = useState<UserAccount[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);

  // Enterprise modals
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<OrganizationMemberDoc | null>(null);
  const [approvingRequest, setApprovingRequest] = useState<JoinRequestDoc | null>(null);
  const [copiedOrgId, setCopiedOrgId] = useState(false);
  const [busyEnterprise, setBusyEnterprise] = useState(false);

  // Form states (shared for local & enterprise modals)
  const [formUsername, setFormUsername] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState('مراقب مخزني');
  const [formIsAdmin, setFormIsAdmin] = useState(false);
  const [formMemberActive, setFormMemberActive] = useState(true);
  const [formPassword, setFormPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setUsers(loadUserAccounts());
  }, []);

  const showToast = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const handleCopyOrgId = async () => {
    if (!activeOrg) return;
    try {
      await navigator.clipboard.writeText(activeOrg.id);
      setCopiedOrgId(true);
      setTimeout(() => setCopiedOrgId(false), 2500);
    } catch {}
  };

  const handleApplyPresetRole = (roleType: 'admin' | 'auditor' | 'pharmacist' | 'receiver') => {
    if (roleType === 'admin') {
      setFormRole('مدير النظام');
      setFormIsAdmin(true);
      setSelectedPermissions(ALL_PERMISSIONS.map((p) => p.key));
    } else if (roleType === 'auditor') {
      setFormRole('مراقب مخزني');
      setFormIsAdmin(false);
      setSelectedPermissions([
        'view_catalog',
        'view_inquiry',
        'run_audit',
        'edit_audit_records',
        'complete_audit',
        'view_reports',
        'export_reports'
      ]);
    } else if (roleType === 'pharmacist') {
      setFormRole('صيدلي');
      setFormIsAdmin(false);
      setSelectedPermissions(['view_catalog', 'view_inquiry']);
    } else if (roleType === 'receiver') {
      setFormRole('مستلم بضاعة');
      setFormIsAdmin(false);
      setSelectedPermissions(['view_catalog', 'edit_items', 'view_inquiry', 'manage_settings']);
    }
  };

  const togglePermission = (key: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleAllPermissions = () => {
    if (selectedPermissions.length === ALL_PERMISSIONS.length) {
      setSelectedPermissions([]);
    } else {
      setSelectedPermissions(ALL_PERMISSIONS.map((p) => p.key));
    }
  };

  // =========================================================================
  // Enterprise Handlers
  // =========================================================================
  const handleOpenInviteModal = () => {
    setEditingMember(null);
    setApprovingRequest(null);
    setFormEmail('');
    setFormName('');
    setFormRole('مراقب مخزني');
    setFormIsAdmin(false);
    setFormMemberActive(true);
    setSelectedPermissions([
      'view_catalog',
      'view_inquiry',
      'run_audit',
      'edit_audit_records',
      'complete_audit',
      'view_reports',
      'export_reports'
    ]);
    setErrorMsg(null);
    setIsInviteModalOpen(true);
  };

  const handleOpenEditMember = (member: OrganizationMemberDoc) => {
    setEditingMember(member);
    setApprovingRequest(null);
    setFormEmail(member.email);
    setFormName(member.displayName);
    setFormRole(member.role);
    setFormIsAdmin(Boolean(member.isAdmin));
    setFormMemberActive(Boolean(member.active));
    setSelectedPermissions(member.permissions || []);
    setErrorMsg(null);
    setIsInviteModalOpen(true);
  };

  const handleOpenApproveRequest = (req: JoinRequestDoc) => {
    setApprovingRequest(req);
    setEditingMember(null);
    setFormEmail(req.email);
    setFormName(req.displayName);
    setFormRole('مراقب مخزني');
    setFormIsAdmin(false);
    setFormMemberActive(true);
    setSelectedPermissions([
      'view_catalog',
      'view_inquiry',
      'run_audit',
      'edit_audit_records',
      'complete_audit',
      'view_reports',
      'export_reports'
    ]);
    setErrorMsg(null);
    setIsInviteModalOpen(true);
  };

  const handleSubmitEnterpriseMemberForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !firebaseUser) return;
    setErrorMsg(null);
    setBusyEnterprise(true);
    try {
      if (editingMember) {
        await updateMemberPermissions(activeOrg.id, editingMember.uid, {
          displayName: formName.trim() || editingMember.displayName,
          role: formRole.trim() || 'موظف',
          isAdmin: formIsAdmin,
          active: formMemberActive,
          permissions: formIsAdmin ? ALL_PERMISSIONS.map((p) => p.key) : selectedPermissions
        });
        showToast(`✓ تم تحديث صلاحيات الموظف (${formName || editingMember.email}) بنجاح وتطبيقها فورياً!`);
      } else if (approvingRequest) {
        await approveJoinRequest(
          firebaseUser.uid,
          activeOrg.id,
          approvingRequest,
          formRole.trim() || 'موظف',
          formIsAdmin,
          formIsAdmin ? ALL_PERMISSIONS.map((p) => p.key) : selectedPermissions
        );
        showToast(`✓ تمت الموافقة على انضمام (${approvingRequest.displayName}) للمؤسسة!`);
      } else {
        const cleanEmail = formEmail.trim().toLowerCase();
        if (!cleanEmail || !cleanEmail.includes('@')) {
          setErrorMsg('يرجى إدخال بريد إلكتروني (Gmail) صحيح للموظف.');
          setBusyEnterprise(false);
          return;
        }
        await createOrUpdateEmployeeInvite(firebaseUser.uid, activeOrg.id, activeOrg.name, {
          email: cleanEmail,
          employeeName: formName.trim() || cleanEmail.split('@')[0],
          role: formRole.trim() || 'موظف',
          isAdmin: formIsAdmin,
          permissions: formIsAdmin ? ALL_PERMISSIONS.map((p) => p.key) : selectedPermissions
        });
        showToast(
          `✓ تم إرسال دعوة العمل لبريد (${cleanEmail})! بمجرد دخوله بالتطبيق بنفس البريد سيتصل فوراً بالمؤسسة.`
        );
      }
      setIsInviteModalOpen(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر تنفيذ العملية السحابية. تأكد من صلاحيتك كمدير للمؤسسة.');
    } finally {
      setBusyEnterprise(false);
    }
  };

  const handleRejectJoin = async (req: JoinRequestDoc) => {
    if (!activeOrg) return;
    if (!confirm(`هل تريد رفض طلب انضمام (${req.displayName} - ${req.email})؟`)) return;
    try {
      await rejectJoinRequest(activeOrg.id, req.uid);
      showToast('تم رفض طلب الانضمام.');
    } catch (err: any) {
      alert(err?.message || 'تعذر رفض الطلب');
    }
  };

  const handleRemoveMember = async (member: OrganizationMemberDoc) => {
    if (!activeOrg) return;
    if (member.uid === activeOrg.ownerUid) {
      alert('لا يمكن إزالة مالك المؤسسة الرئيسي.');
      return;
    }
    if (!confirm(`هل أنت متأكد من إزالة الموظف (${member.displayName} - ${member.email}) من المؤسسة؟`)) {
      return;
    }
    try {
      await removeMemberFromOrg(activeOrg.id, member.uid);
      showToast(`تمت إزالة (${member.displayName}) من المؤسسة.`);
    } catch (err: any) {
      alert(err?.message || 'تعذر إزالة الموظف');
    }
  };

  const handleRevokeInvite = async (inviteId: string, email: string) => {
    if (!confirm(`هل تريد إلغاء دعوة الموظف (${email})؟`)) return;
    try {
      await revokeEmployeeInvite(inviteId);
      showToast(`تم إلغاء الدعوة الموجهة إلى ${email}.`);
    } catch (err: any) {
      alert(err?.message || 'تعذر إلغاء الدعوة');
    }
  };

  // =========================================================================
  // Local Users Handlers (Single-Device Mode Fallback)
  // =========================================================================
  const handleOpenAddModal = () => {
    setEditingUser(null);
    setFormUsername('');
    setFormName('');
    setFormRole('مراقب مخزني');
    setFormPassword('123');
    setSelectedPermissions([
      'view_catalog',
      'view_inquiry',
      'run_audit',
      'edit_audit_records',
      'complete_audit',
      'view_reports',
      'export_reports'
    ]);
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (user: UserAccount) => {
    setEditingUser(user);
    setFormUsername(user.username);
    setFormName(user.name);
    setFormRole(user.role);
    setFormPassword(user.password || '123');
    setSelectedPermissions(user.permissions || []);
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const handleSaveUser = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanUsername = formUsername.trim().toLowerCase();
    const cleanName = formName.trim();
    const cleanPass = formPassword.trim();

    if (!cleanUsername || !cleanName || !cleanPass) {
      setErrorMsg('يرجى استكمال اسم المستخدم والاسم الكامل وكلمة السر.');
      return;
    }

    if (!editingUser && users.some((u) => u.username.toLowerCase() === cleanUsername)) {
      setErrorMsg('اسم المستخدم هذا موجود بالفعل!');
      return;
    }

    let updatedUsers: UserAccount[];
    if (editingUser) {
      updatedUsers = users.map((u) =>
        u.id === editingUser.id
          ? {
              ...u,
              username: cleanUsername,
              name: cleanName,
              role: formRole,
              password: cleanPass,
              permissions: selectedPermissions
            }
          : u
      );
    } else {
      updatedUsers = [
        ...users,
        {
          id: `usr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          username: cleanUsername,
          name: cleanName,
          role: formRole,
          password: cleanPass,
          isSystem: false,
          permissions: selectedPermissions,
          createdAt: new Date().toISOString()
        }
      ];
    }

    saveUserAccounts(updatedUsers);
    setUsers(updatedUsers);
    try {
      localStorage.setItem(`rama_user_pass_${cleanUsername}`, cleanPass);
    } catch {}
    setIsModalOpen(false);
    showToast(editingUser ? 'تم تحديث بيانات المستخدم بنجاح!' : 'تم إضافة المستخدم المحلي بنجاح!');
  };

  const handleDeleteUser = (user: UserAccount) => {
    if (user.username.toLowerCase() === 'admin') {
      alert('لا يمكن حذف حساب مدير النظام الرئيسي الافتراضي.');
      return;
    }
    if (confirm(`هل أنت متأكد من حذف حساب المستخدم (${user.name})؟`)) {
      const updated = users.filter((u) => u.id !== user.id);
      saveUserAccounts(updated);
      setUsers(updated);
      showToast(`تم حذف المستخدم (${user.name}) بنجاح.`);
    }
  };

  const categories: PermissionDefinition['category'][] = [
    'أصناف المخزون',
    'الاستعلام',
    'الجرد الميداني',
    'التقارير',
    'الإعدادات والنظام',
    'إدارة المستخدمين'
  ];

  // Shared Permissions Matrix JSX
  const renderPermissionsMatrix = () => (
    <div className="space-y-3 pt-2 border-t border-slate-200">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-black text-slate-900 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>
            الصلاحيات التفصيلية الممنوحة ({selectedPermissions.length} من {ALL_PERMISSIONS.length})
          </span>
        </label>
        <button
          type="button"
          onClick={toggleAllPermissions}
          className="text-xs font-bold text-emerald-600 hover:text-emerald-700 cursor-pointer"
        >
          {selectedPermissions.length === ALL_PERMISSIONS.length ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
        </button>
      </div>

      <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
        {categories.map((cat) => {
          const catPerms = ALL_PERMISSIONS.filter((p) => p.category === cat);
          return (
            <div key={cat} className="bg-slate-50/80 rounded-xl p-2.5 border border-slate-200/80 space-y-1.5">
              <p className="text-[11px] font-black text-slate-700 border-b border-slate-200 pb-1">
                📁 {cat}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {catPerms.map((perm) => {
                  const isChecked = selectedPermissions.includes(perm.key);
                  return (
                    <label
                      key={perm.key}
                      className={`flex items-start gap-2 p-2 rounded-lg border text-xs cursor-pointer transition select-none ${
                        isChecked
                          ? 'bg-emerald-50/80 border-emerald-300 text-slate-900 font-bold'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => togglePermission(perm.key)}
                        className="mt-0.5 w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                      />
                      <div>
                        <span className="block text-slate-900 font-bold">{perm.label}</span>
                        <span className="block text-[10px] text-slate-500 font-normal mt-0.5">
                          {perm.description}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  // =========================================================================
  // RENDER: ENTERPRISE CONNECTED TEAM MANAGEMENT
  // =========================================================================
  if (isEnterpriseMode && activeOrg) {
    const filteredMembers = orgMembers.filter(
      (m) =>
        m.displayName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        m.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        m.role.toLowerCase().includes(searchQuery.toLowerCase())
    );

    return (
      <div className="space-y-4">
        {/* Enterprise Team Header */}
        <div className="bg-slate-900 text-white p-4 sm:p-5 rounded-2xl border border-emerald-500/30 shadow-md space-y-4">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-black text-white flex flex-wrap items-center gap-2">
                  <span>فريق العمل المؤسسي — {activeOrg.name}</span>
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    متصل ومزامَن لحظياً
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  ادعُ الموظفين ببريد Google أو شاركهم كود المؤسسة ليعملوا معك على نفس البيانات بصلاحيات محددة
                </p>
              </div>
            </div>

            {isOrgAdmin && (
              <button
                type="button"
                onClick={handleOpenInviteModal}
                className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md transition active:scale-95 cursor-pointer shrink-0"
              >
                <UserPlus className="w-4 h-4" />
                <span>دعوة موظف جديد (Gmail)</span>
              </button>
            )}
          </div>

          {/* Organization ID Share Bar */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <span className="text-slate-400 font-bold block">كود المؤسسة للمشاركة مع الموظفين (Organization ID):</span>
              <code className="font-mono font-black text-emerald-300 text-xs sm:text-sm select-all">
                {activeOrg.id}
              </code>
            </div>
            <button
              type="button"
              onClick={handleCopyOrgId}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg border border-slate-700 transition cursor-pointer shrink-0"
            >
              {copiedOrgId ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span className="text-emerald-300">تم نسخ الكود</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-emerald-400" />
                  <span>نسخ كود المؤسسة</span>
                </>
              )}
            </button>
          </div>
        </div>

        {successMsg && (
          <div className="p-3.5 bg-emerald-500/15 border border-emerald-500/40 text-emerald-900 rounded-xl text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Pending Join Requests (Admin Only) */}
        {isOrgAdmin && joinRequests.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-amber-950 flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-700" />
                <span>طلبات انضمام جديدة بانتظار موافقتك ({joinRequests.length})</span>
              </h3>
            </div>
            <div className="space-y-2">
              {joinRequests.map((req) => (
                <div
                  key={req.uid}
                  className="bg-white border border-amber-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-black text-slate-900">{req.displayName}</div>
                    <div className="font-mono text-slate-600">{req.email}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenApproveRequest(req)}
                      className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black rounded-lg transition cursor-pointer"
                    >
                      قبول وتحديد الصلاحيات
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectJoin(req)}
                      className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-lg border border-rose-200 transition cursor-pointer"
                    >
                      رفض
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Connected Employees Table */}
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-3">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="البحث بالاسم، البريد الإلكتروني، أو الصفة..."
                className="w-full pr-9 pl-3 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-xs font-medium bg-slate-50/50"
              />
            </div>

            <div className="text-xs font-bold text-slate-600">
              الموظفون المتصلون: <span className="font-mono text-slate-950">{orgMembers.length}</span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-900 text-white font-bold">
                <tr>
                  <th className="py-2.5 px-3">الموظف</th>
                  <th className="py-2.5 px-3">البريد الإلكتروني</th>
                  <th className="py-2.5 px-3">الدور الوظيفي</th>
                  <th className="py-2.5 px-3 text-center">الصلاحيات</th>
                  <th className="py-2.5 px-3 text-center">الحالة</th>
                  {isOrgAdmin && <th className="py-2.5 px-3 text-center">الإجراءات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMembers.map((member) => {
                  const isMe = member.uid === firebaseUser?.uid;
                  const isOwner = member.uid === activeOrg.ownerUid;
                  return (
                    <tr key={member.uid} className={`hover:bg-slate-50 ${isMe ? 'bg-emerald-50/50' : ''}`}>
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        <div className="flex items-center gap-2">
                          <span>{member.displayName}</span>
                          {isMe && (
                            <span className="text-[9px] bg-emerald-600 text-white px-1.5 py-0.5 rounded-full">
                              أنت
                            </span>
                          )}
                          {isOwner && (
                            <span className="text-[9px] bg-purple-700 text-white px-1.5 py-0.5 rounded-full">
                              المالك
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{member.email}</td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[11px] bg-slate-100 text-slate-800 border border-slate-200">
                          <Shield className="w-3 h-3 text-emerald-600" />
                          <span>{member.role}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                        {member.isAdmin ? 'صلاحية شاملة (مدير)' : `${member.permissions.length} من ${ALL_PERMISSIONS.length}`}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            member.active
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {member.active ? 'نشط' : 'موقوف'}
                        </span>
                      </td>
                      {isOrgAdmin && (
                        <td className="py-2.5 px-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditMember(member)}
                              className="p-1.5 bg-slate-100 hover:bg-slate-200 text-blue-600 rounded-lg transition cursor-pointer"
                              title="تعديل الدور والصلاحيات"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            {!isOwner && !isMe && (
                              <button
                                type="button"
                                onClick={() => handleRemoveMember(member)}
                                className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition cursor-pointer"
                                title="إزالة الموظف"
                              >
                                <UserX className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pending Email Invites List */}
        {isOrgAdmin && orgInvites.length > 0 && (
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-2.5">
            <h3 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
              <Mail className="w-4 h-4 text-sky-600" />
              <span>الدعوات المرسلة عبر البريد ({orgInvites.length})</span>
            </h3>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
              {orgInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50"
                >
                  <div>
                    <span className="font-bold text-slate-900">{inv.employeeName}</span>
                    <span className="mx-2 font-mono text-slate-500">({inv.invitedEmail})</span>
                    <span className="text-[11px] bg-slate-100 px-2 py-0.5 rounded font-bold text-slate-700">
                      {inv.role}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        inv.status === 'accepted'
                          ? 'bg-emerald-100 text-emerald-800'
                          : inv.status === 'pending'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {inv.status === 'accepted'
                        ? '✓ مقبولة'
                        : inv.status === 'pending'
                        ? 'بانتظار دخول الموظف'
                        : 'ملغاة'}
                    </span>
                    {inv.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => handleRevokeInvite(inv.id, inv.invitedEmail)}
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        title="إلغاء الدعوة"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Enterprise Invite / Edit Member / Approve Request Modal */}
        {isInviteModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
            <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh] my-auto">
              <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-black text-sm sm:text-base">
                      {editingMember
                        ? `تعديل صلاحيات: ${editingMember.displayName}`
                        : approvingRequest
                        ? `اعتماد انضمام: ${approvingRequest.displayName}`
                        : 'دعوة موظف جديد للانضمام للمؤسسة'}
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      تُسجّل الصلاحيات سحابياً وتُفعّل تلقائياً على جهاز الموظف
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsInviteModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSubmitEnterpriseMemberForm} className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                {errorMsg && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs font-bold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      بريد Google للموظف (Gmail) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      disabled={Boolean(editingMember || approvingRequest)}
                      placeholder="employee@gmail.com"
                      dir="ltr"
                      required
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 text-left disabled:opacity-70"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      اسم الموظف الكامل <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="مثال: د. أحمد سالم"
                      required
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">المسمى الوظيفي</label>
                    <input
                      type="text"
                      value={formRole}
                      onChange={(e) => setFormRole(e.target.value)}
                      placeholder="مراقب مخزني / صيدلي"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div className="flex flex-col justify-end gap-2 pb-1">
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formIsAdmin}
                        onChange={(e) => setFormIsAdmin(e.target.checked)}
                        className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                      />
                      <span>منح صلاحية مدير مؤسسي كامل (Admin)</span>
                    </label>
                    {editingMember && editingMember.uid !== activeOrg.ownerUid && (
                      <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={formMemberActive}
                          onChange={(e) => setFormMemberActive(e.target.checked)}
                          className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                        />
                        <span>عضوية نشطة ومصرح لها بالمزامنة</span>
                      </label>
                    )}
                  </div>
                </div>

                {/* Quick Role Presets */}
                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-2">
                  <p className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>نماذج الصلاحيات الجاهزة:</span>
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => handleApplyPresetRole('admin')}
                      className="px-2.5 py-1.5 bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-900 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      👑 مدير النظام
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyPresetRole('auditor')}
                      className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      📋 مراقب مخزني
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyPresetRole('pharmacist')}
                      className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      💊 صيدلي (عرض)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyPresetRole('receiver')}
                      className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      📦 مستلم بضاعة
                    </button>
                  </div>
                </div>

                {renderPermissionsMatrix()}

                <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setIsInviteModalOpen(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={busyEnterprise}
                    className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>
                      {busyEnterprise
                        ? 'جاري الحفظ...'
                        : editingMember
                        ? 'حفظ الصلاحيات سحابياً'
                        : approvingRequest
                        ? 'اعتماد وانضمام الموظف'
                        : 'إرسال الدعوة وحفظ الصلاحيات'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER: LOCAL FALLBACK USER MANAGEMENT + CTA TO CONNECT ENTERPRISE CLOUD
  // =========================================================================
  const filteredUsers = users.filter(
    (u) =>
      u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.role.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Enterprise Upgrade Callout */}
      <div className="bg-gradient-to-r from-slate-900 via-emerald-950 to-slate-900 text-white p-4 sm:p-5 rounded-2xl border border-emerald-500/40 shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-emerald-300">
              تفعيل النظام المؤسسي المشترك بين الموظفين (مزامنة تلقائية)
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              أنت تعمل حالياً بالوضع المحلي على هذا الجهاز فقط. اربط حساب Google لإنشاء مساحة عمل مؤسسية ودعوة موظفيك للعمل معاً.
            </p>
          </div>
        </div>
        {onOpenEnterpriseConnect && (
          <button
            type="button"
            onClick={onOpenEnterpriseConnect}
            className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl shadow-md transition cursor-pointer shrink-0"
          >
            ربط المؤسسة الآن
          </button>
        )}
      </div>

      {/* Local Users Header */}
      <div className="bg-slate-900 text-white p-4 sm:p-5 rounded-2xl border border-slate-800 shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
              إدارة المستخدمين المحليين
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                جهاز واحد
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              إضافة المستخدمين المحليين على هذا الجهاز والتحكم في صلاحيات الشاشات
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenAddModal}
          className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md transition active:scale-95 cursor-pointer shrink-0"
        >
          <UserPlus className="w-4 h-4" />
          <span>إضافة مستخدم محلي</span>
        </button>
      </div>

      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="البحث باسم المستخدم، الاسم الكامل، أو الوظيفة..."
              className="w-full pr-9 pl-3 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-xs font-medium bg-slate-50/50"
            />
          </div>
          <div className="text-xs font-bold text-slate-500">
            الحسابات المحلية: <span className="font-mono text-slate-900">{users.length}</span>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-900 text-white font-bold">
              <tr>
                <th className="py-2.5 px-3">اسم المستخدم</th>
                <th className="py-2.5 px-3">الاسم الكامل</th>
                <th className="py-2.5 px-3">الدور</th>
                <th className="py-2.5 px-3 text-center">الصلاحيات</th>
                <th className="py-2.5 px-3 text-center">كلمة السر</th>
                <th className="py-2.5 px-3 text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {filteredUsers.map((user) => {
                const isCurrent = currentUsername?.toLowerCase() === user.username.toLowerCase();
                const isShowPass = visiblePasswords[user.id];
                return (
                  <tr key={user.id} className={`hover:bg-slate-50 ${isCurrent ? 'bg-emerald-50/50' : ''}`}>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                      {user.username}
                      {isCurrent && (
                        <span className="mr-1.5 text-[9px] bg-emerald-600 text-white font-bold px-1.5 py-0.5 rounded-full">
                          أنت
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-900">{user.name}</td>
                    <td className="py-2.5 px-3">{user.role}</td>
                    <td className="py-2.5 px-3 text-center font-mono">
                      {user.permissions?.length || 0} من {ALL_PERMISSIONS.length}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono">
                      <button
                        type="button"
                        onClick={() =>
                          setVisiblePasswords((p) => ({ ...p, [user.id]: !p[user.id] }))
                        }
                        className="inline-flex items-center gap-1 text-slate-600 cursor-pointer"
                      >
                        <span>{isShowPass ? user.password || '123' : '••••••'}</span>
                        {isShowPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(user)}
                          className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                          <Edit className="w-3.5 h-3.5 text-blue-600" />
                        </button>
                        {!user.isSystem && user.username.toLowerCase() !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(user)}
                            className="p-1.5 bg-rose-50 hover:bg-rose-100 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Local User Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh] my-auto">
            <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-black text-sm sm:text-base">
                {editingUser ? `تعديل: ${editingUser.name}` : 'إضافة حساب محلي'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs font-bold">
                  {errorMsg}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">اسم المستخدم *</label>
                  <input
                    type="text"
                    value={formUsername}
                    onChange={(e) => setFormUsername(e.target.value)}
                    disabled={!!editingUser && editingUser.username.toLowerCase() === 'admin'}
                    required
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الاسم الكامل *</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">كلمة السر *</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">المسمى الوظيفي</label>
                  <input
                    type="text"
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
              </div>
              {renderPermissionsMatrix()}
              <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl cursor-pointer"
                >
                  حفظ الحساب المحلي
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
