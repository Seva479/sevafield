import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { signOut, User } from 'firebase/auth';
import {
  Building2,
  Copy,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Plus,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  FIREBASE_AUTH_PROVIDERS_URL,
  formatStaffLoginDisplay,
  getPublicAppOrigin,
  normalizeStaffLoginEmail,
  provisionUserAccount,
  storage,
} from '../lib/firebase';
import { Language, Organization } from '../types';
import { t } from '../lib/i18n';
import { generateDocId } from '../lib/syncEngine';
import { blobToCompactDataUrl, resizeBrandingImage } from '../lib/watermark';
import { PWAInstallButton } from './PWAInstallButton';
import { LanguageSelector } from './LanguageSelector';
import { AppQrShareModal } from './AppQrShareModal';
import { AppPublishGuideModal } from './AppPublishGuideModal';

interface SuperAdminPortalProps {
  firebaseUser: User;
  lang: Language;
  onChangeLang: (lang: Language) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpenOrgDashboard: (org: Organization) => void;
}

const DEFAULT_COVER = '/src/assets/images/ngo_community_banner_1794832787767.jpg';
const DEFAULT_LOGO = '/icon.svg';

export const SuperAdminPortal: React.FC<SuperAdminPortalProps> = ({
  firebaseUser,
  lang,
  onChangeLang,
  darkMode,
  onToggleDark,
  onOpenOrgDashboard,
}) => {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [editingOrg, setEditingOrg] = useState<Organization | null>(null);

  // NGO Form state
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [tagline, setTagline] = useState('');
  const [coordinatorName, setCoordinatorName] = useState('');
  const [coordinatorEmail, setCoordinatorEmail] = useState('');
  const [coordinatorPassword, setCoordinatorPassword] = useState('');
  const [dailyRate, setDailyRate] = useState('650');
  const [centerName, setCenterName] = useState('Main Project Center');
  const [centerLat, setCenterLat] = useState('18.5204');
  const [centerLng, setCenterLng] = useState('73.8567');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string>('');
  const [coverPreview, setCoverPreview] = useState<string>('');
  const [logoUrlInput, setLogoUrlInput] = useState('');
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete NGO modal state (avoids blocked window.confirm inside iframes)
  const [deletingOrg, setDeletingOrg] = useState<Organization | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [qrShareOrg, setQrShareOrg] = useState<{ title: string; ngoCode?: string } | null>(null);
  const [showAppGuide, setShowAppGuide] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'organizations'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Organization, 'id'>),
        }));
        setOrgs(list);
        setLoading(false);
      },
      (err) => {
        console.warn('Org list error:', err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const openAddModal = () => {
    setEditingOrg(null);
    setName('');
    setCode('');
    setTagline('');
    setCoordinatorName('');
    setCoordinatorEmail('');
    setCoordinatorPassword('');
    setDailyRate('650');
    setCenterName('Main Project Center');
    setCenterLat('18.5204');
    setCenterLng('73.8567');
    setLogoFile(null);
    setCoverFile(null);
    setLogoPreview('');
    setCoverPreview('');
    setLogoUrlInput('');
    setCoverUrlInput('');
    setFormError(null);
    setShowModal(true);
  };

  const openEditModal = (org: Organization) => {
    setEditingOrg(org);
    setName(org.name);
    setCode(org.code);
    setTagline(org.tagline || '');
    setCoordinatorName('');
    setCoordinatorEmail(org.coordinatorEmail || '');
    setCoordinatorPassword('');
    setDailyRate(String(org.dailyRate));
    setLogoFile(null);
    setCoverFile(null);
    setLogoPreview(org.logoUrl || '');
    setCoverPreview(org.coverPhotoUrl || '');
    setLogoUrlInput(org.logoUrl || '');
    setCoverUrlInput(org.coverPhotoUrl || '');
    setFormError(null);
    setShowModal(true);
  };

  const handleFileChange = (
    file: File | undefined,
    setFile: (f: File | null) => void,
    setPreview: (s: string) => void
  ) => {
    if (!file) return;
    setFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const uploadOrFallbackBranding = async (
    orgId: string,
    kind: 'logo' | 'cover',
    file: File | null,
    urlInput: string
  ): Promise<string> => {
    if (!file) {
      return urlInput.trim();
    }
    const maxW = kind === 'logo' ? 240 : 900;
    const maxH = kind === 'logo' ? 240 : 506;
    const resized = await resizeBrandingImage(file, maxW, maxH);
    try {
      const storageRef = ref(storage, `orgs/${orgId}/branding/${kind}_${Date.now()}.jpg`);
      const uploadPromise = uploadBytes(storageRef, resized, { contentType: 'image/jpeg' }).then(
        () => getDownloadURL(storageRef)
      );
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Storage upload timed out')), 5000)
      );
      return await Promise.race([uploadPromise, timeoutPromise]);
    } catch (storageErr) {
      console.warn(`Firebase Storage unavailable for ${kind}, encoding compact Data URL:`, storageErr);
      return await blobToCompactDataUrl(resized, kind === 'logo' ? 140000 : 320000);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const cleanName = name.trim();
    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanName.length < 2 || cleanCode.length < 3) {
      setFormError('NGO name (min 2 chars) and code (min 3 alphanumeric chars) are required.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (!editingOrg) {
        const existingCode = await getDoc(doc(db, 'orgCodes', cleanCode)).catch(() => null);
        if (existingCode?.exists()) {
          setFormError(`Invite code "${cleanCode}" is already used by another NGO. Please choose a different code.`);
          return;
        }
      }

      const orgId = editingOrg ? editingOrg.id : generateDocId('ngo');
      const [finalLogoUrl, finalCoverUrl] = await Promise.all([
        uploadOrFallbackBranding(orgId, 'logo', logoFile, logoUrlInput),
        uploadOrFallbackBranding(orgId, 'cover', coverFile, coverUrlInput),
      ]);

      const batch = writeBatch(db);
      const rateNum = Math.max(0, Number(dailyRate) || 650);
      const cleanCoord = coordinatorPassword.trim().length > 0
        ? normalizeStaffLoginEmail(coordinatorEmail)
        : coordinatorEmail.trim().toLowerCase();
      const cleanCoordPass = coordinatorPassword.trim();
      let provisionedCoordUid: string | null = null;

      if (cleanCoordPass.length > 0) {
        if (!cleanCoord || !cleanCoord.includes('@')) {
          setFormError('Enter a valid NGO Admin Login ID (Email or Username/Mobile) to create their password login.');
          return;
        }
        if (cleanCoordPass.length < 6) {
          setFormError('NGO Admin password must be at least 6 characters.');
          return;
        }
        const created = await provisionUserAccount({
          email: cleanCoord,
          password: cleanCoordPass,
          displayName: coordinatorName.trim() || `${cleanName} Admin`,
        });
        provisionedCoordUid = created.uid;
      }

      if (editingOrg) {
        const updateOrgPayload: Record<string, unknown> = {
          name: cleanName,
          tagline: tagline.trim(),
          logoUrl: finalLogoUrl,
          coverPhotoUrl: finalCoverUrl,
          coordinatorEmail: cleanCoord,
          dailyRate: rateNum,
          updatedAt: serverTimestamp(),
        };
        batch.update(doc(db, 'organizations', orgId), updateOrgPayload);
        const orgCodeUpdate: Record<string, unknown> = {
          orgName: cleanName,
          tagline: tagline.trim(),
          logoUrl: finalLogoUrl,
          coverPhotoUrl: finalCoverUrl,
          coordinatorEmail: cleanCoord,
        };
        if (provisionedCoordUid) {
          orgCodeUpdate.supervisorId = provisionedCoordUid;
        }
        batch.update(doc(db, 'orgCodes', editingOrg.code), orgCodeUpdate);
      } else {
        batch.set(doc(db, 'organizations', orgId), {
          name: cleanName,
          code: cleanCode,
          tagline: tagline.trim(),
          logoUrl: finalLogoUrl,
          coverPhotoUrl: finalCoverUrl,
          coordinatorEmail: cleanCoord,
          dailyRate: rateNum,
          overtimeRate: Math.round(rateNum / 6),
          lateGraceMinutes: 15,
          leavePolicy: { sick: 8, casual: 10, earned: 12 },
          geofences: [
            {
              id: 'center_hq',
              name: centerName.trim() || `${cleanName} Center`,
              lat: Number(centerLat) || 18.5204,
              lng: Number(centerLng) || 73.8567,
              radiusMeters: 250,
              qrSecret: `${cleanCode}-HQ-01`,
            },
          ],
          createdBy: firebaseUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'orgCodes', cleanCode), {
          code: cleanCode,
          orgId,
          orgName: cleanName,
          tagline: tagline.trim(),
          logoUrl: finalLogoUrl,
          coverPhotoUrl: finalCoverUrl,
          coordinatorEmail: cleanCoord,
          supervisorId: provisionedCoordUid || firebaseUser.uid,
          createdBy: firebaseUser.uid,
          createdAt: serverTimestamp(),
        });
        const auditId = generateDocId('audit');
        batch.set(doc(db, 'auditLogs', auditId), {
          orgId,
          reportingTo: provisionedCoordUid || firebaseUser.uid,
          actorId: firebaseUser.uid,
          actorName: firebaseUser.displayName || 'Super Admin',
          action: 'NGO_CREATED',
          entityType: 'organizations',
          entityId: orgId,
          summary: `Super Admin created NGO "${cleanName}" (${cleanCode}).`,
          timestamp: serverTimestamp(),
        });
      }

      if (provisionedCoordUid) {
        const coordDisplayName = coordinatorName.trim() || `${cleanName} Admin`;
        batch.set(doc(db, 'users', provisionedCoordUid), {
          uid: provisionedCoordUid,
          name: coordDisplayName,
          role: 'supervisor',
          orgId,
          reportingTo: provisionedCoordUid,
          designation: 'NGO Admin / Coordinator',
          photoUrl: '',
          shiftLabel: '09:00 – 18:00',
          dailyRate: rateNum,
          sessionVersion: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'users', provisionedCoordUid, 'private', 'info'), {
          email: cleanCoord,
          phone: '',
          orgId,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'leaveBalances', provisionedCoordUid), {
          userId: provisionedCoordUid,
          orgId,
          reportingTo: provisionedCoordUid,
          sick: 8,
          casual: 10,
          earned: 12,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setShowModal(false);
      showToast(
        provisionedCoordUid
          ? `Saved NGO "${cleanName}" and created Admin login (${formatStaffLoginDisplay(cleanCoord)}).`
          : editingOrg
            ? `Updated NGO "${cleanName}".`
            : `Added NGO "${cleanName}" (${cleanCode}).`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save NGO.');
    } finally {
      setSaving(false);
    }
  };

  const openDeleteOrgModal = (org: Organization) => {
    setDeleteError(null);
    setDeletingOrg(org);
  };

  const handleConfirmDeleteOrg = async () => {
    if (!deletingOrg || deletingBusy) return;
    const target = deletingOrg;
    setDeletingBusy(true);
    setDeleteError(null);
    try {
      // Best-effort cleanup of related org records (invites, member profiles, leave balances)
      const [invitesSnap, usersSnap] = await Promise.all([
        getDocs(query(collection(db, 'staffInvites'), where('orgId', '==', target.id))).catch(() => null),
        getDocs(query(collection(db, 'users'), where('orgId', '==', target.id))).catch(() => null),
      ]);

      const cleanupPromises: Promise<unknown>[] = [];
      if (invitesSnap) {
        invitesSnap.docs.forEach((d) => {
          cleanupPromises.push(deleteDoc(doc(db, 'staffInvites', d.id)).catch(() => {}));
        });
      }
      if (usersSnap) {
        usersSnap.docs.forEach((d) => {
          cleanupPromises.push(deleteDoc(doc(db, 'users', d.id, 'private', 'info')).catch(() => {}));
          cleanupPromises.push(deleteDoc(doc(db, 'leaveBalances', d.id)).catch(() => {}));
          cleanupPromises.push(deleteDoc(doc(db, 'users', d.id)).catch(() => {}));
        });
      }
      await Promise.all(cleanupPromises);

      await deleteDoc(doc(db, 'organizations', target.id));
      if (target.code) {
        await deleteDoc(doc(db, 'orgCodes', target.code)).catch(() => {});
      }

      setDeletingOrg(null);
      showToast(`Deleted NGO "${target.name}" (${target.code}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete NGO.';
      setDeleteError(msg);
      showToast(msg);
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#090E16] text-slate-900 dark:text-slate-100">
      {/* Top Bar (Deep Emerald-Teal, Zero Red) */}
      <header className="sticky top-0 z-30 bg-[#0D5C4B] dark:bg-[#0A3D32] text-white px-3 sm:px-6 h-14 flex items-center justify-between gap-2 shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="md:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <img src="/icon.svg" alt="SEVA FIELD" className="w-8 h-8 rounded-lg bg-white p-0.5 shrink-0" />
          <div className="min-w-0">
            <span className="text-base font-bold tracking-tight font-display truncate block leading-tight">
              {t(lang, 'appName')}
            </span>
            <span className="text-[10px] font-semibold text-teal-100 block leading-tight">
              Super Admin
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Desktop action controls */}
          <div className="hidden md:flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQrShareOrg({ title: 'SEVA FIELD — Open App QR' })}
              className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-teal-50 hover:bg-white/15 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title={t(lang, 'openAppQr')}
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{t(lang, 'openAppQr')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAppGuide(true)}
              className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-teal-50 hover:bg-white/15 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title={t(lang, 'playStoreGuide')}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{t(lang, 'appAndApk')}</span>
            </button>
            <PWAInstallButton
              lang={lang}
              compact
              onOpenQrShare={() => setQrShareOrg({ title: 'SEVA FIELD — Open App QR' })}
            />
            <div className="text-slate-900">
              <LanguageSelector lang={lang} onChangeLang={onChangeLang} compact />
            </div>
            <button
              type="button"
              onClick={onToggleDark}
              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              aria-label="Toggle Theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
          {/* Quick compact QR on mobile */}
          <button
            type="button"
            onClick={() => setQrShareOrg({ title: 'SEVA FIELD — Open App QR' })}
            className="md:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer"
            title={t(lang, 'openAppQr')}
            aria-label={t(lang, 'openAppQr')}
          >
            <QrCode className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="min-h-[38px] md:min-h-[34px] px-2.5 sm:px-3 rounded-xl md:rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title={t(lang, 'signOut')}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t(lang, 'signOut')}</span>
          </button>
        </div>
      </header>

      {/* Mobile Slide-Out Menu Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs" />
          <aside
            className="relative z-10 w-[82%] max-w-xs h-full bg-white dark:bg-slate-900 shadow-2xl flex flex-col justify-between overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="bg-[#0F2922] text-white px-5 pt-5 pb-4 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src="/icon.svg"
                    alt="SEVA FIELD"
                    className="w-11 h-11 rounded-xl bg-white p-1 shrink-0 object-contain"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate font-display">{t(lang, 'appName')}</div>
                    <div className="text-[11px] text-emerald-200 truncate">Super Admin Portal</div>
                    <div className="text-[10px] text-emerald-100/80 truncate mt-0.5">{firebaseUser.email}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0 cursor-pointer"
                  aria-label="Close menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAddModal();
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#0F2922] text-white text-sm font-semibold flex items-center gap-3 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t(lang, 'createOrg')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setQrShareOrg({ title: 'SEVA FIELD — Open App QR' });
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-3 cursor-pointer"
                >
                  <QrCode className="w-4 h-4 text-emerald-600" />
                  <span>{t(lang, 'openAppQr')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowAppGuide(true);
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-3 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-emerald-600" />
                  <span>{t(lang, 'playStoreGuide')}</span>
                </button>

                <div className="pt-1">
                  <PWAInstallButton
                    lang={lang}
                    onOpenQrShare={() => {
                      setMobileMenuOpen(false);
                      setQrShareOrg({ title: 'SEVA FIELD — Open App QR' });
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/60">
              <LanguageSelector lang={lang} onChangeLang={onChangeLang} />
              <button
                type="button"
                onClick={onToggleDark}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {darkMode ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4" />}
                <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
              </button>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t(lang, 'signOut')}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {toast && (
        <div className="fixed top-20 right-4 z-50 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-3 text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <span>{firebaseUser.email}</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">{t(lang, 'superAdminTitle')}</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t(lang, 'superAdminSubtitle')}
            </p>
          </div>

          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[44px] rounded-xl bg-[#0F2922] hover:bg-emerald-950 text-white px-5 py-2.5 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{t(lang, 'createOrg')}</span>
          </button>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading NGOs...</div>
        ) : orgs.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
            <Building2 className="w-10 h-10 mx-auto text-emerald-700 dark:text-emerald-400" />
            <h2 className="text-lg font-bold">No NGOs Added Yet</h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Add your first NGO with its logo, interface cover photo, and invite code so field workers and coordinators can check in.
            </p>
            <button
              type="button"
              onClick={openAddModal}
              className="mt-2 min-h-[42px] rounded-xl bg-emerald-700 text-white px-5 text-sm font-semibold cursor-pointer"
            >
              {t(lang, 'createOrg')}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {orgs.map((org) => (
              <article
                key={org.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-emerald-300 dark:hover:border-emerald-800 transition-colors overflow-hidden flex flex-col justify-between"
              >
                {/* NGO Interface Cover Photo + Logo */}
                <div>
                  <div className="relative h-40 bg-[#0F2922]">
                    <img
                      src={org.coverPhotoUrl || DEFAULT_COVER}
                      alt={`${org.name} interface`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent" />
                    <div className="absolute bottom-3 left-4 right-4 flex items-end gap-3">
                      <img
                        src={org.logoUrl || DEFAULT_LOGO}
                        alt={`${org.name} logo`}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-xl object-cover bg-white border-2 border-white shadow-md shrink-0"
                      />
                      <div className="min-w-0 text-white">
                        <h3 className="text-base font-bold truncate">{org.name}</h3>
                        {org.tagline && (
                          <p className="text-xs text-slate-200 truncate">{org.tagline}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="p-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex items-center justify-between">
                      <span>Invite Code:</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(org.code);
                          showToast(`Copied invite code ${org.code}`);
                        }}
                        className="font-mono font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>{org.code}</span>
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Daily Honorarium:</span>
                      <span className="font-mono font-semibold">INR {org.dailyRate}</span>
                    </div>
                    {org.coordinatorEmail && (
                      <div className="flex items-center justify-between gap-2">
                        <span>Coordinator:</span>
                        <span className="font-mono truncate max-w-[180px]">{org.coordinatorEmail}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span>Project Centers:</span>
                      <span className="font-mono">{org.geofences?.length || 0}</span>
                    </div>
                  </div>
                </div>

                <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenOrgDashboard(org)}
                    className="flex-1 min-h-[38px] rounded-xl bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Dashboard</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setQrShareOrg({
                        title: `${org.name} — App Open QR`,
                        ngoCode: org.code,
                      })
                    }
                    className="p-2 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                    title="Show App QR Code for Any Device"
                  >
                    <QrCode className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const joinUrl = `${getPublicAppOrigin()}/?ngo=${encodeURIComponent(org.code)}`;
                      navigator.clipboard?.writeText(
                        `${org.name} — SEVA FIELD 1-Tap Staff Login:\n${joinUrl}`
                      );
                      showToast(`Copied 1-Tap Staff Link for ${org.name} (${org.code})`);
                    }}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="Copy 1-Tap Staff Login Link"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(org)}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="Edit NGO Branding & Settings"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openDeleteOrgModal(org)}
                    className="min-h-[38px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                    title="Delete NGO"
                    aria-label={`Delete ${org.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                    <span className="hidden sm:inline">Delete</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>

      {/* Add / Edit NGO Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSaveOrg(e)}
            className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {editingOrg ? `Edit ${editingOrg.name}` : t(lang, 'createOrg')}
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="p-1.5 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                <div>{formError}</div>
                {formError.includes('Email/Password sign-in is disabled') && (
                  <a
                    href={FIREBASE_AUTH_PROVIDERS_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white px-3 py-1.5 font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Enable Email/Password in Firebase Console</span>
                  </a>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">{t(lang, 'orgName')}</label>
                <input
                  type="text"
                  required
                  placeholder="Seva Ecology Foundation"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">{t(lang, 'orgCode')}</label>
                <input
                  type="text"
                  required
                  disabled={!!editingOrg}
                  placeholder="SEVA01"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase disabled:opacity-60"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-medium mb-1">{t(lang, 'orgTagline')}</label>
              <input
                type="text"
                placeholder="ग्रामीण जलसंधारण व पर्यावरण संवर्धन उपक्रम"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-200">
                <KeyRound className="w-3.5 h-3.5" />
                <span>{t(lang, 'createAdminLogin')}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'coordinatorName')}</label>
                  <input
                    type="text"
                    placeholder="e.g. Rajesh Patil"
                    value={coordinatorName}
                    onChange={(e) => setCoordinatorName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'dailyRate')}</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={dailyRate}
                    onChange={(e) => setDailyRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Coordinator Login ID / Email</label>
                  <input
                    type="text"
                    placeholder="admin@ngo.org or admin01"
                    value={coordinatorEmail}
                    onChange={(e) => setCoordinatorEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'adminPassword')}</label>
                  <input
                    type="password"
                    minLength={6}
                    placeholder="Min 6 chars (creates ID+Password)"
                    value={coordinatorPassword}
                    onChange={(e) => setCoordinatorPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Creates the <strong>NGO Admin / Coordinator</strong> login (sees NGO Admin Dashboard). Leave Password blank if they will sign in with Google, and add <strong>Field Staff (User App)</strong> inside the NGO Dashboard &rarr; <strong>Team &amp; Staff</strong>.
              </p>
            </div>

            {/* NGO Logo & Interface Cover Photo Upload */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
              <div className="space-y-2">
                <label className="block font-semibold">{t(lang, 'orgLogo')}</label>
                <div className="flex items-center gap-3">
                  <img
                    src={logoPreview || logoUrlInput || DEFAULT_LOGO}
                    alt="Logo preview"
                    className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 shrink-0"
                  />
                  <label className="flex-1 min-h-[40px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Logo</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileChange(e.target.files?.[0], setLogoFile, setLogoPreview)}
                    />
                  </label>
                </div>
                <input
                  type="url"
                  placeholder="Or paste Logo URL..."
                  value={logoUrlInput}
                  onChange={(e) => setLogoUrlInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-[11px]"
                />
              </div>

              <div className="space-y-2">
                <label className="block font-semibold">{t(lang, 'orgCoverPhoto')}</label>
                <div className="space-y-2">
                  <div className="relative h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100">
                    <img
                      src={coverPreview || coverUrlInput || DEFAULT_COVER}
                      alt="Interface photo preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <label className="w-full min-h-[36px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Upload Interface Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileChange(e.target.files?.[0], setCoverFile, setCoverPreview)}
                    />
                  </label>
                </div>
                <input
                  type="url"
                  placeholder="Or paste Interface Photo URL..."
                  value={coverUrlInput}
                  onChange={(e) => setCoverUrlInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-[11px]"
                />
              </div>
            </div>

            {!editingOrg && (
              <div className="grid grid-cols-3 gap-2 text-xs pt-1">
                <div className="col-span-3 font-semibold text-slate-600 dark:text-slate-300">
                  Primary Project Center (Geo-Fence)
                </div>
                <input
                  type="text"
                  placeholder="Center Name"
                  value={centerName}
                  onChange={(e) => setCenterName(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Lat"
                  value={centerLat}
                  onChange={(e) => setCenterLat(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Lng"
                  value={centerLng}
                  onChange={(e) => setCenterLng(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              {editingOrg && (
                <button
                  type="button"
                  onClick={() => {
                    const target = editingOrg;
                    setShowModal(false);
                    openDeleteOrgModal(target);
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete NGO</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving NGO...' : t(lang, 'save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete NGO Confirmation Modal */}
      {deletingOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold">Delete NGO?</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  Are you sure you want to delete <strong>{deletingOrg.name}</strong> (Code:{' '}
                  <span className="font-mono font-semibold">{deletingOrg.code}</span>)? This will remove the NGO, its invite code, and associated staff access records.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-800 dark:text-rose-200">
                {deleteError}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingOrg(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => void handleConfirmDeleteOrg()}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deletingBusy ? 'Deleting NGO...' : 'Delete NGO'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Cross-Device App Open QR Modal */}
      {qrShareOrg && (
        <AppQrShareModal
          title={qrShareOrg.title}
          ngoCode={qrShareOrg.ngoCode}
          onClose={() => setQrShareOrg(null)}
        />
      )}

      {/* Play Store & APK Guide Modal */}
      {showAppGuide && (
        <AppPublishGuideModal
          lang={lang}
          onClose={() => setShowAppGuide(false)}
          onOpenQrShare={() => setQrShareOrg({ title: 'SEVA FIELD — Open App QR' })}
        />
      )}
    </div>
  );
};
