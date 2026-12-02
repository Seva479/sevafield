import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { doc, getDoc } from 'firebase/firestore';
import { Camera, Mail, Phone, ShieldCheck, Upload, X } from 'lucide-react';
import { Language, Organization, UserProfile } from '../types';
import { t } from '../lib/i18n';
import { auth, db, formatStaffLoginDisplay, getPublicAppOrigin, STAFF_SYNTHETIC_DOMAIN } from '../lib/firebase';

interface StaffIdCardModalProps {
  profile: UserProfile;
  org: Organization;
  lang: Language;
  email?: string;
  phone?: string;
  onUploadPhoto?: (file: File) => Promise<void> | void;
  photoUploading?: boolean;
  onClose: () => void;
}

export const StaffIdCardModal: React.FC<StaffIdCardModalProps> = ({
  profile,
  org,
  lang,
  email: propEmail,
  phone: propPhone,
  onUploadPhoto,
  photoUploading = false,
  onClose,
}) => {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [imgError, setImgError] = useState(false);
  const [fetchedEmail, setFetchedEmail] = useState('');
  const [fetchedPhone, setFetchedPhone] = useState('');

  useEffect(() => {
    setImgError(false);
  }, [profile.photoUrl, profile.uid]);

  useEffect(() => {
    const verifyUrl = `${getPublicAppOrigin()}/?ngo=${encodeURIComponent(org.code)}&staff=${encodeURIComponent(profile.uid.slice(0, 12))}`;
    QRCode.toDataURL(verifyUrl, { width: 160, margin: 1 })
      .then(setQrUrl)
      .catch(() => {});
  }, [profile.uid, org.code]);

  useEffect(() => {
    let active = true;
    setFetchedEmail('');
    setFetchedPhone('');
    void getDoc(doc(db, 'users', profile.uid, 'private', 'info'))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const data = snap.data() as { email?: string; phone?: string };
        setFetchedEmail(data.email || '');
        setFetchedPhone(data.phone || '');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [profile.uid]);

  const rawEmail = (
    propEmail ??
    fetchedEmail ??
    (auth.currentUser?.uid === profile.uid ? auth.currentUser.email || '' : '')
  ).trim();
  const formattedLogin = formatStaffLoginDisplay(rawEmail);
  const isSyntheticLogin = rawEmail.toLowerCase().endsWith(`@${STAFF_SYNTHETIC_DOMAIN}`);
  const displayEmail =
    rawEmail && !isSyntheticLogin
      ? rawEmail
      : formattedLogin || (auth.currentUser?.uid === profile.uid ? auth.currentUser.email || '' : '');

  const rawPhone = (propPhone ?? fetchedPhone).trim();
  const syntheticDigitsFallback =
    !rawPhone && isSyntheticLogin && /^\+?\d{7,15}$/.test(formattedLogin) ? formattedLogin : '';
  const displayPhone = rawPhone || syntheticDigitsFallback;

  const avatarSrc =
    !imgError && profile.photoUrl
      ? profile.photoUrl
      : '/src/assets/images/staff_avatar_default_1794831034957.jpg';

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && onUploadPhoto) {
      void onUploadPhoto(file);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-sm max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header: Organization Name prominent + "Digital ID Card" (without NGO prefix) + full tagline */}
        <div className="bg-[#0F2922] px-5 py-4 text-white space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={org.logoUrl || '/icon.svg'}
                alt={`${org.name} logo`}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-xl object-cover bg-white border-2 border-white/85 shadow-sm shrink-0"
              />
              <div className="min-w-0">
                <h2 className="text-lg font-extrabold tracking-tight text-white leading-tight break-words">
                  {org.name}
                </h2>
                <div className="mt-1 inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/30 text-[11px] font-bold uppercase tracking-wider text-emerald-200">
                  {t(lang, 'digitalIdCard')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {org.tagline && (
            <div className="text-[11px] text-emerald-100/90 leading-relaxed break-words">
              {org.tagline}
            </div>
          )}
        </div>

        <div className="p-5 flex flex-col items-center text-center">
          <div className="relative">
            <div className="w-24 h-24 rounded-2xl overflow-hidden border-2 border-emerald-600 bg-slate-100 dark:bg-slate-800 flex items-center justify-center shadow-sm">
              <img
                src={avatarSrc}
                alt={profile.name}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover"
              />
            </div>
            {onUploadPhoto && (
              <label
                className="absolute -bottom-2 -right-2 w-8 h-8 rounded-xl bg-[#0F2922] hover:bg-emerald-800 text-white border-2 border-white dark:border-slate-900 flex items-center justify-center cursor-pointer shadow-md"
                title="Upload / Change Staff Photo"
              >
                <Camera className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/*"
                  disabled={photoUploading}
                  onChange={handlePhotoFileChange}
                  className="hidden"
                />
              </label>
            )}
          </div>

          {onUploadPhoto && (
            <label className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer">
              <Upload className="w-3 h-3" />
              <span>{photoUploading ? 'Uploading Photo...' : profile.photoUrl ? 'Change Photo' : 'Upload Photo'}</span>
              <input
                type="file"
                accept="image/*"
                disabled={photoUploading}
                onChange={handlePhotoFileChange}
                className="hidden"
              />
            </label>
          )}

          <h4 className="mt-3 text-lg font-extrabold text-slate-900 dark:text-slate-100">{profile.name}</h4>
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            {profile.designation || (profile.role === 'staff' ? 'Field Operations Officer' : 'Reporting Officer')}
          </p>

          <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>{profile.role.toUpperCase()}</span>
            <span>·</span>
            <span className="font-mono">{org.code}</span>
          </div>

          {/* Staff Email & Mobile Number */}
          <div className="mt-4 w-full rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 px-3.5 py-2.5 text-left space-y-1.5 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <Mail className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span className="text-slate-500 dark:text-slate-400 shrink-0">
                {isSyntheticLogin && displayEmail === formattedLogin ? 'Login ID:' : 'Email:'}
              </span>
              <span className="font-medium text-slate-800 dark:text-slate-100 break-all select-all">
                {displayEmail || '—'}
              </span>
            </div>
            <div className="flex items-start gap-2 min-w-0">
              <Phone className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span className="text-slate-500 dark:text-slate-400 shrink-0">Mobile:</span>
              <span className="font-mono font-semibold text-slate-800 dark:text-slate-100 break-all select-all">
                {displayPhone || '—'}
              </span>
            </div>
          </div>

          <div className="mt-4 w-full border-t border-slate-200 dark:border-slate-800 pt-3.5 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <div className="text-left space-y-1">
              <div>
                <span className="text-slate-400">ID:</span>{' '}
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{profile.uid.slice(0, 10)}</span>
              </div>
              <div>
                <span className="text-slate-400">Shift:</span>{' '}
                <span className="font-semibold text-slate-800 dark:text-slate-200">{profile.shiftLabel || '09:00 – 18:00'}</span>
              </div>
            </div>
            {qrUrl && (
              <img
                src={qrUrl}
                alt="Staff Verification QR"
                className="w-20 h-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 shrink-0"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
