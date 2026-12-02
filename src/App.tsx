import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, encodeEmailInviteId, subscribeForegroundMessages } from './lib/firebase';
import { Language, Organization, StaffInvite, UserProfile } from './types';
import { getCachedRecord, setCachedRecord } from './lib/offlineDb';
import { AuthOnboarding } from './components/AuthOnboarding';
import { StaffApp } from './components/StaffApp';
import { SupervisorDashboard } from './components/SupervisorDashboard';
import { SuperAdminPortal } from './components/SuperAdminPortal';
import { INDIAN_LANGUAGES, isSupportedLanguage } from './lib/i18n';
import { generateDocId } from './lib/syncEngine';

const SUPER_ADMIN_EMAIL = 'seva.ecology@gmail.com';
const PENDING_NGO_STORAGE_KEY = 'seva_pending_ngo_code';
const PENDING_SITE_STORAGE_KEY = 'seva_pending_site_qr';

function readInitialPendingNgoCode(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('ngo')?.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (fromUrl && fromUrl.length >= 3) {
      localStorage.setItem(PENDING_NGO_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return localStorage.getItem(PENDING_NGO_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function readInitialPendingSiteQr(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const siteFromUrl = params.get('site')?.trim();
    if (siteFromUrl) {
      localStorage.setItem(PENDING_SITE_STORAGE_KEY, siteFromUrl);
      return siteFromUrl;
    }
    return localStorage.getItem(PENDING_SITE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [selectedAdminOrg, setSelectedAdminOrg] = useState<Organization | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);
  const [pendingNgoCode, setPendingNgoCode] = useState<string>(() => readInitialPendingNgoCode());
  const [pendingSiteQr, setPendingSiteQr] = useState<string>(() => readInitialPendingSiteQr());
  const [viewMode, setViewMode] = useState<'auto' | 'staff'>('auto');
  const lastUidRef = useRef<string | null>(null);

  const [lang, setLang] = useState<Language>(() => {
    const saved = localStorage.getItem('kshetra_lang');
    return isSupportedLanguage(saved) ? saved : 'en';
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('kshetra_dark') === 'true';
  });

  const [largeFont, setLargeFont] = useState<boolean>(() => {
    return localStorage.getItem('kshetra_large_font') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('kshetra_lang', lang);
    const meta = INDIAN_LANGUAGES.find((l) => l.code === lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = meta?.rtl ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('kshetra_dark', String(darkMode));
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('kshetra_large_font', String(largeFont));
    if (largeFont) {
      document.documentElement.classList.add('large-font');
    } else {
      document.documentElement.classList.remove('large-font');
    }
  }, [largeFont]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      const nextUid = user?.uid ?? null;
      if (nextUid !== lastUidRef.current) {
        lastUidRef.current = nextUid;
        setProfile(null);
        setOrg(null);
        setSelectedAdminOrg(null);
        setViewMode('auto');
      }
      if (user?.emailVerified) {
        void user.getIdToken(true).catch(() => {});
      }
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    let unsubMsg = () => {};
    subscribeForegroundMessages((payload) => {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && payload.notification) {
        new Notification(payload.notification.title || 'SEVA FIELD', {
          body: payload.notification.body,
          icon: '/pwa-192x192.png',
        });
      }
    }).then((fn) => {
      unsubMsg = fn;
    });
    return () => unsubMsg();
  }, []);

  const isSuperAdmin =
    !!firebaseUser?.emailVerified &&
    firebaseUser.email?.toLowerCase() === SUPER_ADMIN_EMAIL;

  const attachProfileListener = useCallback((uid: string) => {
    let cancelled = false;
    setLoadingProfile(true);
    // Load offline cache first so standalone PWA boots immediately offline
    getCachedRecord<UserProfile>(`profile_${uid}`).then((cached) => {
      if (!cancelled && cached && cached.uid === uid) setProfile(cached);
    });
    getCachedRecord<Organization>(`org_for_${uid}`).then((cachedOrg) => {
      if (!cancelled && cachedOrg) setOrg(cachedOrg);
    });

    let unsubOrg: (() => void) | null = null;
    const unsubProfile = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) {
          const currentUser = auth.currentUser;
          if (currentUser?.emailVerified && currentUser.email) {
            const inviteId = encodeEmailInviteId(currentUser.email);
            currentUser
              .getIdToken(true)
              .catch(() => {})
              .then(() => getDoc(doc(db, 'staffInvites', inviteId)))
              .then(async (invSnap) => {
                if (invSnap.exists()) {
                  const inv = invSnap.data() as StaffInvite;
                  const buildBatch = (claimRole: 'staff' | 'supervisor') => {
                    const batch = writeBatch(db);
                    batch.set(doc(db, 'users', uid), {
                      uid,
                      name: inv.name || currentUser.displayName || 'Field Worker',
                      role: claimRole,
                      orgId: inv.orgId,
                      reportingTo: inv.reportingTo,
                      designation: inv.designation || 'Field Worker',
                      photoUrl: inv.photoUrl || (currentUser.photoURL || '').slice(0, 500),
                      shiftLabel: inv.shiftLabel || '09:00 – 18:00',
                      dailyRate: inv.dailyRate,
                      sessionVersion: 1,
                      createdAt: serverTimestamp(),
                      updatedAt: serverTimestamp(),
                    });
                    batch.set(doc(db, 'users', uid, 'private', 'info'), {
                      email: currentUser.email?.toLowerCase() || inv.email,
                      phone: inv.phone || '',
                      orgId: inv.orgId,
                      updatedAt: serverTimestamp(),
                    });
                    batch.set(doc(db, 'leaveBalances', uid), {
                      userId: uid,
                      orgId: inv.orgId,
                      reportingTo: inv.reportingTo,
                      sick: 8,
                      casual: 10,
                      earned: 12,
                      updatedAt: serverTimestamp(),
                    });
                    batch.delete(doc(db, 'staffInvites', inviteId));
                    return batch;
                  };
                  try {
                    await buildBatch(inv.role === 'supervisor' ? 'supervisor' : 'staff').commit();
                  } catch {
                    if (inv.role === 'supervisor') {
                      await buildBatch('staff').commit();
                    } else {
                      throw new Error('Invite claim failed');
                    }
                  }
                  localStorage.removeItem(PENDING_NGO_STORAGE_KEY);
                  setPendingNgoCode('');
                  return;
                }

                // Fallback: 1-Tap NGO Join Link (?ngo=CODE) auto-enrollment
                const codeFromStorage = (localStorage.getItem(PENDING_NGO_STORAGE_KEY) || '').trim().toUpperCase();
                if (codeFromStorage.length >= 3) {
                  const codeRef = doc(db, 'orgCodes', codeFromStorage);
                  const codeSnap = await getDoc(codeRef);
                  if (codeSnap.exists()) {
                    const codeData = codeSnap.data() as {
                      orgId: string;
                      orgName: string;
                      supervisorId: string;
                      coordinatorEmail?: string;
                    };
                    const displayName = (
                      currentUser.displayName ||
                      currentUser.email?.split('@')[0] ||
                      'Field Worker'
                    ).trim();
                    const isDesignatedCoordinator =
                      !!codeData.coordinatorEmail &&
                      !!currentUser.email &&
                      codeData.coordinatorEmail.toLowerCase() === currentUser.email.toLowerCase();
                    const assignedRole = isDesignatedCoordinator ? 'supervisor' : 'staff';
                    const assignedReportingTo = isDesignatedCoordinator ? uid : codeData.supervisorId;

                    const batch = writeBatch(db);
                    if (isDesignatedCoordinator && codeData.supervisorId !== uid) {
                      batch.update(codeRef, { supervisorId: uid });
                    }
                    batch.set(doc(db, 'users', uid), {
                      uid,
                      name: displayName,
                      role: assignedRole,
                      orgId: codeData.orgId,
                      reportingTo: assignedReportingTo,
                      designation: isDesignatedCoordinator ? 'Project Coordinator' : 'Field Worker',
                      photoUrl: (currentUser.photoURL || '').slice(0, 500),
                      shiftLabel: '09:00 – 18:00',
                      sessionVersion: 1,
                      createdAt: serverTimestamp(),
                      updatedAt: serverTimestamp(),
                    });
                    batch.set(doc(db, 'users', uid, 'private', 'info'), {
                      email: currentUser.email?.toLowerCase() || '',
                      phone: '',
                      orgId: codeData.orgId,
                      updatedAt: serverTimestamp(),
                    });
                    batch.set(doc(db, 'leaveBalances', uid), {
                      userId: uid,
                      orgId: codeData.orgId,
                      reportingTo: assignedReportingTo,
                      sick: 8,
                      casual: 10,
                      earned: 12,
                      updatedAt: serverTimestamp(),
                    });
                    batch.set(doc(db, 'auditLogs', generateDocId('audit')), {
                      orgId: codeData.orgId,
                      reportingTo: assignedReportingTo,
                      actorId: uid,
                      actorName: displayName,
                      action: isDesignatedCoordinator ? 'COORDINATOR_JOINED_NGO' : 'STAFF_JOINED_NGO_LINK',
                      entityType: 'users',
                      entityId: uid,
                      summary: `${displayName} joined NGO "${codeData.orgName}" (${codeFromStorage}) via 1-Tap Link as ${assignedRole}.`,
                      timestamp: serverTimestamp(),
                    });
                    await batch.commit();
                    localStorage.removeItem(PENDING_NGO_STORAGE_KEY);
                    setPendingNgoCode('');
                    if (window.location.search.includes('ngo=')) {
                      window.history.replaceState({}, '', window.location.pathname);
                    }
                    return;
                  }
                  localStorage.removeItem(PENDING_NGO_STORAGE_KEY);
                  setPendingNgoCode('');
                }

                setProfile(null);
                setOrg(null);
                setLoadingProfile(false);
              })
              .catch(() => {
                setProfile(null);
                setOrg(null);
                setLoadingProfile(false);
              });
            return;
          }
          setProfile(null);
          setOrg(null);
          setLoadingProfile(false);
          return;
        }
        const p = snap.data() as UserProfile;

        // Enforce remote session revocation
        const localVerStr = localStorage.getItem(`kshetra_session_v_${uid}`);
        if (!localVerStr) {
          localStorage.setItem(`kshetra_session_v_${uid}`, String(p.sessionVersion));
        } else {
          const localVer = Number(localVerStr);
          if (p.sessionVersion > localVer) {
            localStorage.removeItem(`kshetra_session_v_${uid}`);
            setRevokedNotice('Your session was revoked from another device. Please sign in again.');
            void signOut(auth);
            return;
          }
        }

        setProfile(p);
        void setCachedRecord(`profile_${uid}`, p);

        if (!unsubOrg) {
          unsubOrg = onSnapshot(
            doc(db, 'organizations', p.orgId),
            (orgSnap) => {
              if (orgSnap.exists()) {
                const orgData = {
                  id: orgSnap.id,
                  ...(orgSnap.data() as Omit<Organization, 'id'>),
                };
                setOrg(orgData);
                void setCachedRecord(`org_for_${uid}`, orgData);
              } else {
                setOrg(null);
              }
              setLoadingProfile(false);
            },
            () => setLoadingProfile(false)
          );
        } else {
          setLoadingProfile(false);
        }
      },
      () => {
        setLoadingProfile(false);
      }
    );

    return () => {
      cancelled = true;
      unsubProfile();
      if (unsubOrg) unsubOrg();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser || isSuperAdmin) {
      return;
    }
    const cleanup = attachProfileListener(firebaseUser.uid);
    return cleanup;
  }, [authReady, firebaseUser, isSuperAdmin, attachProfileListener]);

  const handleChangeLang = (nextLang: Language) => setLang(nextLang);
  const toggleDark = () => setDarkMode((prev) => !prev);
  const toggleLargeFont = () => setLargeFont((prev) => !prev);
  const clearPendingSiteQr = useCallback(() => {
    localStorage.removeItem(PENDING_SITE_STORAGE_KEY);
    setPendingSiteQr('');
    if (window.location.search.includes('site=') || window.location.search.includes('ngo=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  if (!authReady || (!isSuperAdmin && firebaseUser && loadingProfile && !profile)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
        <img src="/icon.svg" alt="SEVA FIELD" className="w-12 h-12 rounded-2xl" />
        <div className="text-sm font-semibold">Loading SEVA FIELD...</div>
      </div>
    );
  }

  // Super Admin (seva.ecology@gmail.com): Exclusive NGO creation, branding & multi-NGO management
  if (isSuperAdmin && firebaseUser) {
    if (!selectedAdminOrg) {
      return (
        <SuperAdminPortal
          firebaseUser={firebaseUser}
          lang={lang}
          onChangeLang={handleChangeLang}
          darkMode={darkMode}
          onToggleDark={toggleDark}
          onOpenOrgDashboard={setSelectedAdminOrg}
        />
      );
    }

    const superAdminProfile: UserProfile = {
      uid: firebaseUser.uid,
      name: firebaseUser.displayName || 'Seva Admin',
      role: 'admin',
      orgId: selectedAdminOrg.id,
      reportingTo: firebaseUser.uid,
      designation: 'NGO Super Admin',
      photoUrl: firebaseUser.photoURL || '',
      sessionVersion: 1,
    };

    if (viewMode === 'staff') {
      return (
        <StaffApp
          profile={superAdminProfile}
          org={selectedAdminOrg}
          lang={lang}
          onChangeLang={handleChangeLang}
          darkMode={darkMode}
          onToggleDark={toggleDark}
          largeFont={largeFont}
          onToggleLargeFont={toggleLargeFont}
          pendingSiteQr={pendingSiteQr}
          onClearPendingSiteQr={clearPendingSiteQr}
          onBackToAdminDashboard={() => setViewMode('auto')}
        />
      );
    }

    return (
      <SupervisorDashboard
        profile={superAdminProfile}
        org={selectedAdminOrg}
        lang={lang}
        onChangeLang={handleChangeLang}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        largeFont={largeFont}
        onToggleLargeFont={toggleLargeFont}
        isSuperAdmin
        onBackToSuperAdmin={() => {
          setViewMode('auto');
          setSelectedAdminOrg(null);
        }}
        onSwitchToStaffView={() => setViewMode('staff')}
      />
    );
  }

  if (!firebaseUser || !profile || !org) {
    return (
      <>
        {revokedNotice && (
          <div className="bg-amber-100 text-amber-950 text-xs font-semibold px-4 py-2 text-center">
            {revokedNotice}
          </div>
        )}
        <AuthOnboarding
          firebaseUser={firebaseUser}
          lang={lang}
          onChangeLang={handleChangeLang}
          darkMode={darkMode}
          onToggleDark={toggleDark}
          pendingNgoCode={pendingNgoCode}
          onProfileReady={() => {
            if (firebaseUser) {
              attachProfileListener(firebaseUser.uid);
            }
          }}
        />
      </>
    );
  }

  if (profile.role === 'staff' || viewMode === 'staff') {
    return (
      <StaffApp
        profile={profile}
        org={org}
        lang={lang}
        onChangeLang={handleChangeLang}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        largeFont={largeFont}
        onToggleLargeFont={toggleLargeFont}
        pendingSiteQr={pendingSiteQr}
        onClearPendingSiteQr={clearPendingSiteQr}
        onBackToAdminDashboard={profile.role !== 'staff' ? () => setViewMode('auto') : undefined}
      />
    );
  }

  return (
    <SupervisorDashboard
      profile={profile}
      org={org}
      lang={lang}
      onChangeLang={handleChangeLang}
      darkMode={darkMode}
      onToggleDark={toggleDark}
      largeFont={largeFont}
      onToggleLargeFont={toggleLargeFont}
      onSwitchToStaffView={() => setViewMode('staff')}
    />
  );
}
