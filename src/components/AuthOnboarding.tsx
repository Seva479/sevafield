import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  Moon,
  RefreshCw,
  Search,
  Shield,
  Sun,
  UserPlus,
} from 'lucide-react';
import {
  auth,
  db,
  FIREBASE_AUTH_PROVIDERS_URL,
  formatStaffLoginDisplay,
  googleProvider,
  handleFirestoreError,
  normalizeStaffLoginEmail,
  OperationType,
  STAFF_SYNTHETIC_DOMAIN,
} from '../lib/firebase';
import { Language, OrgCodeEntry } from '../types';
import { t } from '../lib/i18n';
import { generateDocId } from '../lib/syncEngine';
import { LanguageSelector } from './LanguageSelector';

interface AuthOnboardingProps {
  firebaseUser: User | null;
  lang: Language;
  onChangeLang: (lang: Language) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  pendingNgoCode?: string;
  onProfileReady: () => void;
}

const DEFAULT_COVER = '/src/assets/images/ngo_community_banner_1794832787767.jpg';
const DEFAULT_LOGO = '/icon.svg';

function normalizeOrgCodeInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('ngo=')) {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.local/?${trimmed.split('?')[1] || trimmed}`);
      const fromUrl = parsed.searchParams.get('ngo');
      if (fromUrl) {
        return fromUrl.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      }
    }
  } catch {
    // ignore URL parse error and sanitize directly
  }
  return trimmed.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export const AuthOnboarding: React.FC<AuthOnboardingProps> = ({
  firebaseUser,
  lang,
  onChangeLang,
  darkMode,
  onToggleDark,
  pendingNgoCode = '',
  onProfileReady,
}) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [bannerError, setBannerError] = useState(false);

  // Onboarding state (Join existing NGO via invite code; only Super Admin can create NGOs)
  const [orgCode, setOrgCode] = useState(pendingNgoCode);
  const [previewOrg, setPreviewOrg] = useState<OrgCodeEntry | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [designation, setDesignation] = useState('');
  const [phone, setPhone] = useState('');
  const [onboardName, setOnboardName] = useState(firebaseUser?.displayName || '');

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked') {
        setAuthError(
          'Popup blocked by browser. If opened inside WhatsApp, tap the 3-dot menu and choose "Open in Chrome / Browser", then click Continue with Google.'
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in window was closed. Click Continue with Google and select your Gmail account.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const normalizedEmail = normalizeStaffLoginEmail(email);
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setAuthError('Enter the Staff ID, Mobile Number, or Email given by your NGO Admin.');
      return;
    }
    setLoading(true);
    try {
      if (authMode === 'signin') {
        await signInWithEmailAndPassword(auth, normalizedEmail, password);
      } else {
        if (!email.includes('@')) {
          setAuthError('Self-registration requires a valid Email address. If your Admin gave you a Staff ID/Mobile + Password, switch to Sign In.');
          setLoading(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
        if (fullName.trim()) {
          await updateProfile(cred.user, { displayName: fullName.trim() });
        }
        await sendEmailVerification(cred.user);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setAuthError('AUTH_EMAIL_PROVIDER_DISABLED');
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setAuthError(
          'Incorrect Login ID or Password. Enter the exact Staff ID / Mobile No. / Email and Password given by your NGO Admin (your Gmail password is NOT required here).'
        );
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Too many attempts. Please wait 1 minute and try again.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRecheckVerification = async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      await firebaseUser.reload();
      await firebaseUser.getIdToken(true);
      if (auth.currentUser?.emailVerified) {
        window.location.reload();
      } else {
        setAuthError('Email is still unverified. Please click the verification link in your inbox.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setAuthError(null);
    try {
      await sendEmailVerification(firebaseUser);
      setAuthError('Verification email sent. Check your inbox and spam folder.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setLoading(false);
    }
  };

  const handleLookupOrgCode = async () => {
    const normalizedCode = normalizeOrgCodeInput(orgCode);
    if (normalizedCode !== orgCode) setOrgCode(normalizedCode);
    if (!normalizedCode || normalizedCode.length < 3 || normalizedCode.length > 24) {
      setAuthError('Enter a valid NGO Invite Code (3–24 letters/numbers, e.g. SEVA01).');
      return;
    }
    setAuthError(null);
    setLookupBusy(true);
    try {
      await auth.currentUser?.getIdToken(true).catch(() => {});
      const codeRef = doc(db, 'orgCodes', normalizedCode);
      const codeSnap = await getDoc(codeRef).catch((err) =>
        handleFirestoreError(err, OperationType.GET, `orgCodes/${normalizedCode}`)
      );
      if (!codeSnap.exists()) {
        setPreviewOrg(null);
        setAuthError(`${normalizedCode}: ${t(lang, 'codeNotFound')}`);
        return;
      }
      setPreviewOrg(codeSnap.data() as OrgCodeEntry);
      setBannerError(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not verify NGO code.';
      setAuthError(
        msg.includes('Missing or insufficient permissions')
          ? 'Session verification token expired or invalid. Please click Sign Out and Sign In again.'
          : msg
      );
    } finally {
      setLookupBusy(false);
    }
  };

  const handleJoinOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const normalizedCode = normalizeOrgCodeInput(orgCode);
    if (normalizedCode !== orgCode) setOrgCode(normalizedCode);
    if (!normalizedCode || normalizedCode.length < 3 || normalizedCode.length > 24) {
      setAuthError('Enter a valid NGO Invite Code (3–24 letters/numbers, e.g. SEVA01).');
      return;
    }

    setAuthError(null);
    setLoading(true);
    try {
      await auth.currentUser?.getIdToken(true).catch(() => {});
      const codeRef = doc(db, 'orgCodes', normalizedCode);
      const codeSnap = await getDoc(codeRef).catch((err) =>
        handleFirestoreError(err, OperationType.GET, `orgCodes/${normalizedCode}`)
      );
      if (!codeSnap.exists()) {
        setPreviewOrg(null);
        setAuthError(`${normalizedCode}: ${t(lang, 'codeNotFound')}`);
        setLoading(false);
        return;
      }

      const codeData = codeSnap.data() as OrgCodeEntry;
      setPreviewOrg(codeData);
      const displayName = (
        onboardName ||
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'Field Worker'
      ).trim();

      const isDesignatedCoordinator =
        !!codeData.coordinatorEmail &&
        !!firebaseUser.email &&
        codeData.coordinatorEmail.toLowerCase() === firebaseUser.email.toLowerCase();

      const assignedRole = isDesignatedCoordinator ? 'supervisor' : 'staff';
      const assignedReportingTo = isDesignatedCoordinator ? firebaseUser.uid : codeData.supervisorId;

      const batch = writeBatch(db);
      if (isDesignatedCoordinator && codeData.supervisorId !== firebaseUser.uid) {
        batch.update(codeRef, { supervisorId: firebaseUser.uid });
      }

      batch.set(doc(db, 'users', firebaseUser.uid), {
        uid: firebaseUser.uid,
        name: displayName,
        role: assignedRole,
        orgId: codeData.orgId,
        reportingTo: assignedReportingTo,
        designation: designation.trim() || (isDesignatedCoordinator ? 'Project Coordinator' : 'Field Worker'),
        photoUrl: (firebaseUser.photoURL || '').slice(0, 500),
        shiftLabel: '09:00 – 18:00',
        sessionVersion: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), {
        email: firebaseUser.email || '',
        phone: phone.trim(),
        orgId: codeData.orgId,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'leaveBalances', firebaseUser.uid), {
        userId: firebaseUser.uid,
        orgId: codeData.orgId,
        reportingTo: assignedReportingTo,
        sick: 8,
        casual: 10,
        earned: 12,
        updatedAt: serverTimestamp(),
      });
      const auditId = generateDocId('audit');
      batch.set(doc(db, 'auditLogs', auditId), {
        orgId: codeData.orgId,
        reportingTo: assignedReportingTo,
        actorId: firebaseUser.uid,
        actorName: displayName,
        action: isDesignatedCoordinator ? 'COORDINATOR_JOINED_NGO' : 'STAFF_JOINED_NGO',
        entityType: 'users',
        entityId: firebaseUser.uid,
        summary: `${displayName} joined NGO "${codeData.orgName}" (${normalizedCode}) as ${assignedRole}.`,
        timestamp: serverTimestamp(),
      });

      await batch.commit();
      onProfileReady();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to join NGO.';
      setAuthError(
        msg.includes('Missing or insufficient permissions')
          ? 'Permission denied for this NGO code. Verify your email, check the Invite Code, or click Sign Out and Sign In again.'
          : msg
      );
    } finally {
      setLoading(false);
    }
  };

  const heroCover = previewOrg?.coverPhotoUrl || DEFAULT_COVER;
  const heroLogo = previewOrg?.logoUrl || DEFAULT_LOGO;

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#090E16] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="SEVA FIELD" className="w-8 h-8 rounded-lg shrink-0" />
            <span className="text-base sm:text-lg font-bold tracking-tight font-display whitespace-nowrap shrink-0">
              {t(lang, 'appName')}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDark}
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <LanguageSelector lang={lang} onChangeLang={onChangeLang} compact />
          </div>
        </div>
      </header>

      {/* Main Split Column */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 sm:p-9 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col justify-center">
          {!firebaseUser ? (
            <>
              <div className="mb-6">
                <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 mb-5">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthMode('signin');
                    }}
                    className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      authMode === 'signin'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t(lang, 'signIn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthMode('signup');
                    }}
                    className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      authMode === 'signup'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t(lang, 'signUp')}
                  </button>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {authMode === 'signin' ? t(lang, 'signIn') : t(lang, 'signUp')}
                </h1>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {authMode === 'signin'
                    ? 'Enter the Mobile Number, Staff ID, or Email & Password provided by your organization.'
                    : 'Register a coordinator account using your email address and NGO invite code.'}
                </p>
              </div>

              {authError && (
                <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 p-3.5 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                  {authError === 'AUTH_EMAIL_PROVIDER_DISABLED' ? (
                    <>
                      <div className="font-bold">Email/Password Sign-In is currently OFF in Firebase Console</div>
                      <p>
                        Use <strong>Continue with Google</strong> below right now, OR enable <strong>Email/Password</strong> in your Firebase project:
                      </p>
                      <ol className="list-decimal list-inside space-y-0.5 text-[11px]">
                        <li>Open Firebase Authentication Providers using the button below</li>
                        <li>Click <strong>Add new provider → Email/Password</strong></li>
                        <li>Turn <strong>Enable</strong> ON and click <strong>Save</strong></li>
                      </ol>
                      <a
                        href={FIREBASE_AUTH_PROVIDERS_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white px-3 py-1.5 font-semibold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Firebase Sign-in Providers</span>
                      </a>
                    </>
                  ) : (
                    authError
                  )}
                </div>
              )}

              {pendingNgoCode && (
                <div className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-100">
                  NGO Invite Active · Code <strong className="font-mono">{pendingNgoCode}</strong>
                </div>
              )}

              <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-4">
                {authMode === 'signup' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      {t(lang, 'fullName')}
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {authMode === 'signin' ? 'Staff ID / Mobile No. / Email' : t(lang, 'email')}
                  </label>
                  <input
                    type={authMode === 'signin' ? 'text' : 'email'}
                    required
                    autoComplete="username"
                    placeholder={authMode === 'signin' ? 'e.g. 9876543210, sunita01, or staff@ngo.org' : 'coordinator@ngo.org'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    {t(lang, 'password')}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 pl-3.5 pr-10 py-2.5 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-xl bg-[#0F2922] hover:bg-emerald-950 text-white text-sm font-semibold cursor-pointer disabled:opacity-60 shadow-xs"
                >
                  {loading ? 'Signing in...' : authMode === 'signin' ? t(lang, 'signIn') : t(lang, 'signUp')}
                </button>
              </form>

              <div className="my-5 flex items-center gap-3 text-[11px] text-slate-400">
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                <span>OR</span>
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              </div>

              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={loading}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Shield className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>{loading ? 'Please wait...' : `${t(lang, 'signInGoogle')}`}</span>
              </button>

              <p className="mt-5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {t(lang, 'superAdminSubtitle')}
              </p>
            </>
          ) : firebaseUser.email?.toLowerCase().endsWith(`@${STAFF_SYNTHETIC_DOMAIN}`) ? (
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                <KeyRound className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold">Staff Account Not Active</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Login ID <strong className="font-mono">{formatStaffLoginDisplay(firebaseUser.email)}</strong> is signed in, but is not currently linked to an active NGO profile (it may have been removed or not yet assigned). Ask your NGO Admin to verify your account under <strong>Team &amp; Staff</strong>.
              </p>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                className="min-h-[44px] px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 text-white text-sm font-semibold cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t(lang, 'signOut')}</span>
              </button>
            </div>
          ) : !firebaseUser.emailVerified ? (
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                <Mail className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold">{t(lang, 'verifyEmailTitle')}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(lang, 'verifyEmailDesc')} ({firebaseUser.email})
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 rounded-xl bg-slate-100 dark:bg-slate-800 p-3">
                If your NGO Admin gave you a password and you do not know your email password, ask your Admin to add you in <strong>Team &amp; Staff</strong> using your Mobile No. / Staff ID so you can open the app without verifying email.
              </p>
              {authError && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 p-3 text-xs">
                  {authError}
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => void handleRecheckVerification()}
                  disabled={loading}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t(lang, 'recheckVerification')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  disabled={loading}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-medium cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{t(lang, 'resendVerification')}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t(lang, 'signOut')}</span>
              </button>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-2 mb-5">
                <div>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    {firebaseUser.email}
                  </p>
                  <h2 className="text-xl font-bold flex items-center gap-2 mt-0.5">
                    <UserPlus className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                    <span>{t(lang, 'joinOrg')}</span>
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void signOut(auth)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t(lang, 'signOut')}</span>
                </button>
              </div>

              {authError && (
                <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 p-3 text-xs text-rose-800 dark:text-rose-200">
                  {authError}
                </div>
              )}

              <form onSubmit={(e) => void handleJoinOrganization(e)} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t(lang, 'orgCode')}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <KeyRound className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                      <input
                        type="text"
                        required
                        placeholder="e.g. SEVA01"
                        value={orgCode}
                        onChange={(e) => {
                          setOrgCode(e.target.value.toUpperCase());
                          if (previewOrg && previewOrg.code !== e.target.value.trim().toUpperCase()) {
                            setPreviewOrg(null);
                          }
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2.5 text-sm font-mono uppercase"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleLookupOrgCode()}
                      disabled={lookupBusy || !orgCode.trim()}
                      className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{lookupBusy ? '...' : t(lang, 'verify')}</span>
                    </button>
                  </div>
                </div>

                {/* Live NGO Branding Preview Card when invite code is verified */}
                {previewOrg && (
                  <div className="rounded-xl overflow-hidden border border-emerald-200 dark:border-emerald-900 bg-slate-900 relative h-28 flex items-end">
                    <img
                      src={previewOrg.coverPhotoUrl || DEFAULT_COVER}
                      alt={`${previewOrg.orgName} interface`}
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent" />
                    <div className="relative z-10 p-3 flex items-center gap-3 text-white w-full">
                      <img
                        src={previewOrg.logoUrl || DEFAULT_LOGO}
                        alt={`${previewOrg.orgName} logo`}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-xl object-cover bg-white border border-white/80 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-snug break-words">{previewOrg.orgName}</div>
                        {previewOrg.tagline && (
                          <div className="text-[11px] text-slate-200 leading-snug break-words">{previewOrg.tagline}</div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t(lang, 'fullName')}
                  </label>
                  <input
                    type="text"
                    required
                    value={onboardName}
                    onChange={(e) => setOnboardName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {t(lang, 'designation')}
                    </label>
                    <input
                      type="text"
                      placeholder={t(lang, 'fieldWorkerPlaceholder')}
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {t(lang, 'phone')}
                    </label>
                    <input
                      type="tel"
                      placeholder="+91 98..."
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] rounded-xl bg-[#0F2922] hover:bg-emerald-950 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {loading ? 'Joining NGO...' : t(lang, 'joinOrg')}
                </button>
              </form>

              <p className="mt-4 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {t(lang, 'superAdminSubtitle')}
              </p>
            </div>
          )}
        </section>

        {/* Right Hero Photo Column (Displays verified NGO interface photo + logo when available) */}
        <section className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-slate-200/80 dark:border-slate-800 min-h-[360px] flex items-end bg-[#0F2922]">
          {!bannerError && (
            <img
              src={heroCover}
              alt={previewOrg ? `${previewOrg.orgName} interface photo` : 'NGO community fieldwork'}
              referrerPolicy="no-referrer"
              onError={() => setBannerError(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#091814]/95 via-[#0F2922]/55 to-transparent" />
          <div className="relative z-10 p-6 sm:p-9 text-white max-w-xl">
            {previewOrg && (
              <div className="flex items-center gap-3 mb-4">
                <img
                  src={heroLogo}
                  alt={previewOrg.orgName}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-xl object-cover bg-white border-2 border-white shadow-md shrink-0"
                />
                <div>
                  <div className="text-base font-bold">{previewOrg.orgName}</div>
                  {previewOrg.tagline && (
                    <div className="text-xs text-emerald-200">{previewOrg.tagline}</div>
                  )}
                </div>
              </div>
            )}
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight leading-snug">
              {t(lang, 'heroHeadline')}
            </h2>
            <p className="mt-2.5 text-sm text-slate-200/90 leading-relaxed">
              {t(lang, 'heroDesc')}
            </p>
            <div className="mt-5 pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-200/90 font-medium">
              <span>GPS &amp; QR Attendance</span>
              <span aria-hidden="true" className="text-white/40">·</span>
              <span>Travel &amp; Activity Workflow</span>
              <span aria-hidden="true" className="text-white/40">·</span>
              <span>Offline-Ready PWA</span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
