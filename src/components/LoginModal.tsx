import React, { useState } from 'react';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  ShieldCheck,
  LogIn,
  Zap,
  Building2,
  CheckCircle2,
  AlertCircle,
  Cloud,
  Users,
  PlusCircle,
  KeyRound,
  LogOut,
  RefreshCw,
  Clock,
  X
} from 'lucide-react';
import {
  loadUserAccounts,
  UserAccount,
  ALL_PERMISSIONS,
  normalizeLoginUsername,
  normalizeArabicDigits
} from '../utils/userUtils';
import { useEnterprise } from '../contexts/EnterpriseContext';

interface LoginModalProps {
  onLoginSuccess: (username: string, role: string, permissions?: string[]) => void;
  onClose?: () => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({ onLoginSuccess, onClose }) => {
  const {
    authReady,
    firebaseUser,
    pendingInvites,
    pendingJoinOrgId,
    lastSyncError,
    signInWithGoogle,
    signOutEnterprise,
    refreshEnterpriseState,
    createWorkspace,
    acceptInvite,
    submitJoinRequest,
    cancelPendingJoinRequest
  } = useEnterprise();

  const [userAccounts] = useState<UserAccount[]>(() => loadUserAccounts());
  const [username, setUsername] = useState(() => {
    try {
      return localStorage.getItem('rama_last_username') || 'admin';
    } catch {
      return 'admin';
    }
  });
  const [password, setPassword] = useState('123');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showLocalForm, setShowLocalForm] = useState(false);

  const [orgMode, setOrgMode] = useState<'create' | 'join'>('create');
  const [orgNameInput, setOrgNameInput] = useState('صيدلية راما');
  const [migrateLocalData, setMigrateLocalData] = useState(true);
  const [joinOrgIdInput, setJoinOrgIdInput] = useState('');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setIsLoading(true);
    try {
      try {
        localStorage.setItem('rama_mode', 'enterprise');
      } catch {}
      await signInWithGoogle();
    } catch (err: any) {
      setErrorMsg(
        err?.code === 'auth/unauthorized-domain'
          ? 'النطاق الحالي غير مضاف في قائمة النطاقات المصرح بها في Firebase Auth.'
          : err?.message || 'تعذر تسجيل الدخول بحساب Google. تأكد من الاتصال بالإنترنت.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgNameInput.trim()) {
      setErrorMsg('يرجى إدخال اسم المؤسسة أو النشاط التجاري.');
      return;
    }
    setErrorMsg(null);
    setIsLoading(true);
    try {
      try {
        localStorage.setItem('rama_mode', 'enterprise');
      } catch {}
      await createWorkspace(orgNameInput.trim(), migrateLocalData);
      if (onClose) onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر إنشاء مساحة العمل المؤسسية.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleAcceptInvite = async (invite: any) => {
    setErrorMsg(null);
    setIsLoading(true);
    try {
      try {
        localStorage.setItem('rama_mode', 'enterprise');
      } catch {}
      await acceptInvite(invite);
      if (onClose) onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر قبول الدعوة. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleJoinOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinOrgIdInput.trim()) {
      setErrorMsg('يرجى إدخال كود المؤسسة (Org ID).');
      return;
    }
    setErrorMsg(null);
    setInfoMsg(null);
    setIsLoading(true);
    try {
      await submitJoinRequest(joinOrgIdInput.trim());
      setInfoMsg('تم إرسال طلب الانضمام بنجاح! سيتم ربط جهازك تلقائياً فور موافقة مدير المؤسسة.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر العثور على المؤسسة أو إرسال الطلب. تأكد من صحة كود المؤسسة.');
    } finally {
      setIsLoading(false);
    }
  };

  const executeLocalLogin = (userToLogin: string, passToLogin: string) => {
    setErrorMsg(null);
    setIsLoading(true);

    const rawUser = (userToLogin || '').trim();
    const normalizedUser = normalizeLoginUsername(rawUser) || 'admin';
    const normalizedPass = normalizeArabicDigits((passToLogin || '').trim()) || '123';

    try {
      const latestAccounts = loadUserAccounts();
      const matchedAcc = latestAccounts.find(
        (u) => u.username.toLowerCase() === normalizedUser.toLowerCase()
      );

      let matchedRole = 'مدير النظام';
      let permissions: string[] = ALL_PERMISSIONS.map((p) => p.key);

      if (matchedAcc) {
        matchedRole = matchedAcc.role || 'مدير النظام';
        permissions =
          matchedAcc.permissions && matchedAcc.permissions.length > 0
            ? matchedAcc.permissions
            : ALL_PERMISSIONS.map((p) => p.key);
      } else {
        matchedRole = normalizedUser === 'admin' ? 'مدير النظام' : `مدير (${rawUser || normalizedUser})`;
      }

      if (normalizedPass) {
        try {
          localStorage.setItem(`rama_user_pass_${normalizedUser}`, normalizedPass);
        } catch {}
      }

      const sessionData = {
        username: normalizedUser,
        role: matchedRole,
        permissions,
        loginTime: new Date().toISOString()
      };

      try {
        sessionStorage.setItem('rama_auth_session', JSON.stringify(sessionData));
        localStorage.setItem('rama_auth_session', JSON.stringify(sessionData));
        localStorage.setItem('rama_last_username', normalizedUser);
        localStorage.setItem('rama_auto_login', 'true');
        localStorage.setItem('rama_mode', 'local');
      } catch {}

      onLoginSuccess(normalizedUser, matchedRole, permissions);
      if (onClose) onClose();
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/90 backdrop-blur-md font-['Cairo',sans-serif] overflow-y-auto overscroll-contain dir-rtl">
      <div
        className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl flex flex-col my-auto relative animate-in fade-in zoom-in-95 duration-200 max-h-[95vh] overflow-y-auto"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div className="h-1.5 bg-gradient-to-r from-emerald-500 via-sky-400 to-emerald-600 shrink-0" />

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 left-4 w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition cursor-pointer z-10"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="p-5 sm:p-7 space-y-4">
          {/* Header */}
          <div className="text-center space-y-1.5">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto shadow-inner">
              {firebaseUser ? <Building2 className="w-8 h-8" /> : <ShieldCheck className="w-8 h-8" />}
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                {firebaseUser ? 'إعداد مساحة العمل المؤسسية' : 'تسجيل الدخول والربط المؤسسي'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                صيدلية راما — مزامنة سحابية تلقائية بين الموظفين مع دعم العمل أوفلاين
              </p>
            </div>
          </div>

          {(errorMsg || lastSyncError) && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-300 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
              <span>{errorMsg || lastSyncError}</span>
            </div>
          )}

          {infoMsg && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-300 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{infoMsg}</span>
            </div>
          )}

          {!authReady ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-slate-300">
              <RefreshCw className="w-7 h-7 animate-spin text-emerald-400" />
              <span className="text-xs font-bold">جاري التحقق من حالة الاتصال المؤسسي...</span>
            </div>
          ) : !firebaseUser ? (
            /* STATE A: NOT SIGNED INTO GOOGLE YET */
            <div className="space-y-4">
              {/* Enterprise Google Sign-In Card */}
              <div className="bg-gradient-to-br from-slate-800/90 via-slate-800/70 to-emerald-950/60 border border-emerald-500/30 rounded-2xl p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/30">
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-black text-white">
                      الربط المؤسسي المشترك بين الموظفين
                    </h3>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      سجّل دخولك بحساب Google لربط عدة هواتف وأجهزة في نظام واحد مع مزامنة لحظية للأصناف والجرد والأسعار والصلاحيات.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={isLoading}
                  className="w-full py-3 px-4 bg-white hover:bg-slate-100 text-slate-950 font-black rounded-xl text-xs sm:text-sm transition shadow-lg flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50 active:scale-98"
                >
                  {isLoading ? (
                    <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
                  ) : (
                    <>
                      <Users className="w-4 h-4 text-emerald-600" />
                      <span>تسجيل الدخول بحساب Google للمزامنة المشتركة</span>
                    </>
                  )}
                </button>
              </div>

              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-800" />
                <span className="flex-shrink mx-3 text-[11px] font-bold text-slate-500">
                  أو العمل على جهاز واحد محلياً
                </span>
                <div className="flex-grow border-t border-slate-800" />
              </div>

              {!showLocalForm ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => executeLocalLogin('admin', '123')}
                    className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold rounded-xl text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Zap className="w-4 h-4 text-amber-400" />
                    <span>الدخول بالوضع المحلي الفردي (بدون مزامنة)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLocalForm(true)}
                    className="w-full py-1.5 text-[11px] text-slate-400 hover:text-emerald-400 font-bold transition cursor-pointer"
                  >
                    عرض خيارات الحسابات المحلية (اسم المستخدم / كلمة السر)
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    executeLocalLogin(username, password);
                  }}
                  className="space-y-3 bg-slate-950/60 p-3.5 rounded-2xl border border-slate-800"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-300">حساب محلي (جهاز واحد)</span>
                    <button
                      type="button"
                      onClick={() => setShowLocalForm(false)}
                      className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                    >
                      إخفاء
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="relative">
                      <User className="w-3.5 h-3.5 text-emerald-400 absolute right-3 top-3" />
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="اسم المستخدم"
                        className="w-full pr-9 pl-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-emerald-400 absolute right-3 top-3" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="كلمة السر"
                        className="w-full pr-9 pl-9 py-2 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute left-2.5 top-2.5 text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span>تذكر الدخول محلياً</span>
                    </label>
                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black rounded-lg text-xs cursor-pointer flex items-center gap-1"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>دخول محلي</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    {userAccounts.slice(0, 4).map((acc) => (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => executeLocalLogin(acc.username, acc.password || '123')}
                        className="p-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-right text-[10px] cursor-pointer"
                      >
                        <div className="font-bold text-white truncate">{acc.name}</div>
                        <div className="text-emerald-400">{acc.role}</div>
                      </button>
                    ))}
                  </div>
                </form>
              )}
            </div>
          ) : (
            /* STATE B: SIGNED IN WITH GOOGLE -> CREATE OR JOIN ORGANIZATION */
            <div className="space-y-4">
              {/* Signed-in User Banner */}
              <div className="bg-slate-800/80 border border-slate-700 rounded-2xl p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center font-black text-sm shrink-0">
                    {(firebaseUser.displayName || firebaseUser.email || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-black text-white truncate">
                      {firebaseUser.displayName || 'مستخدم Google'}
                    </div>
                    <div className="text-[11px] font-mono text-emerald-400 truncate dir-ltr text-right">
                      {firebaseUser.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={signOutEnterprise}
                  className="px-2.5 py-1.5 bg-slate-900 hover:bg-rose-950 text-slate-300 hover:text-rose-300 border border-slate-700 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>تبديل الحساب</span>
                </button>
              </div>

              {/* Pending Invitations Section */}
              {pendingInvites.length > 0 && (
                <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>لديك دعوة للانضمام الفوري!</span>
                    </h3>
                    <span className="text-[10px] font-bold bg-emerald-500 text-slate-950 px-2 py-0.5 rounded-full">
                      {pendingInvites.length}
                    </span>
                  </div>
                  {pendingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="bg-slate-900/90 border border-emerald-500/30 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div>
                        <div className="text-xs font-black text-white">{inv.orgName}</div>
                        <div className="text-[11px] text-emerald-300 mt-0.5">
                          المسمى: {inv.role} • الاسم المسجل: {inv.employeeName}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => handleAcceptInvite(inv)}
                        className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl transition cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        قبول الدعوة والدخول الآن
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Waiting for Manual Join Approval */}
              {pendingJoinOrgId && (
                <div className="bg-amber-950/50 border border-amber-500/40 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-amber-300 text-xs font-black">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>طلب الانضمام قيد انتظار موافقة المدير</span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    كود المؤسسة: <strong className="font-mono text-amber-200">{pendingJoinOrgId}</strong> — سيتم فتح مساحة العمل تلقائياً بمجرد موافقة مدير المؤسسة.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => refreshEnterpriseState()}
                      className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[11px] rounded-lg flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>تحديث الحالة</span>
                    </button>
                    <button
                      type="button"
                      onClick={cancelPendingJoinRequest}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-[11px] rounded-lg cursor-pointer"
                    >
                      إلغاء الانتظار
                    </button>
                  </div>
                </div>
              )}

              {/* Create New Workspace vs Join Existing */}
              <div className="flex items-center gap-1 bg-slate-800/80 p-1 rounded-xl border border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setOrgMode('create');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    orgMode === 'create'
                      ? 'bg-emerald-500 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>إنشاء مؤسسة جديدة (للمدير)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrgMode('join');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    orgMode === 'join'
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <KeyRound className="w-4 h-4" />
                  <span>الانضمام لمؤسسة (للموظف)</span>
                </button>
              </div>

              {orgMode === 'create' ? (
                <form onSubmit={handleCreateOrg} className="space-y-3 bg-slate-950/60 p-4 rounded-2xl border border-slate-800">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      اسم المؤسسة / الصيدلية / النشاط التجاري
                    </label>
                    <input
                      type="text"
                      value={orgNameInput}
                      onChange={(e) => setOrgNameInput(e.target.value)}
                      placeholder="مثال: صيدلية راما - الفرع الرئيسي"
                      required
                      className="w-full px-3.5 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-xs sm:text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-300 font-semibold cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={migrateLocalData}
                      onChange={(e) => setMigrateLocalData(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                    />
                    <span>رفع الأصناف والجلسات والإعدادات الحالية على جهازي لمشاركتها مع الفريق</span>
                  </label>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black rounded-xl text-xs sm:text-sm transition shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <Building2 className="w-4 h-4" />
                        <span>إنشاء مساحة العمل المؤسسية والبدء</span>
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleJoinOrg} className="space-y-3 bg-slate-950/60 p-4 rounded-2xl border border-slate-800">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      كود المؤسسة (Org ID) من مدير النظام
                    </label>
                    <input
                      type="text"
                      value={joinOrgIdInput}
                      onChange={(e) => setJoinOrgIdInput(e.target.value)}
                      placeholder="مثال: org_m1abc23_xyz"
                      dir="ltr"
                      required
                      className="w-full px-3.5 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-xs sm:text-sm font-mono font-bold text-white text-left focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                      يمكن لمدير المؤسسة نسخ كود المؤسسة من شاشة (المستخدمين والصلاحيات) وإرساله لك، أو دعوتك مباشرة ببريدك: <span className="font-mono text-sky-300">{firebaseUser.email}</span>
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-3 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black rounded-xl text-xs sm:text-sm transition shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <LogIn className="w-4 h-4" />
                        <span>إرسال طلب الانضمام للمؤسسة</span>
                      </>
                    )}
                  </button>
                </form>
              )}

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => executeLocalLogin('admin', '123')}
                  className="text-[11px] text-slate-400 hover:text-emerald-400 font-bold transition cursor-pointer"
                >
                  المتابعة مؤقتاً بالوضع المحلي على هذا الجهاز فقط
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="p-2.5 bg-slate-950 border-t border-slate-800 text-[10px] text-slate-500 text-center">
          صيدلية راما — مزامنة سحابية آمنة مع تخزين محلي تلقائي للعمل أثناء انقطاع الإنترنت
        </div>
      </div>
    </div>
  );
};
