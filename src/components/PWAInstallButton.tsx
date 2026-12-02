import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Language } from '../types';
import { t } from '../lib/i18n';
import { AppPublishGuideModal } from './AppPublishGuideModal';

interface PWAInstallButtonProps {
  lang: Language;
  compact?: boolean;
  onOpenQrShare?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  lang,
  compact = false,
  onOpenQrShare,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>{t(lang, 'installApp')}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
        title={t(lang, 'playStoreGuide')}
      >
        <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
        {!compact && <span>{t(lang, 'appAndApk')}</span>}
      </button>

      {showGuide && (
        <AppPublishGuideModal
          lang={lang}
          onClose={() => setShowGuide(false)}
          onOpenQrShare={onOpenQrShare}
        />
      )}
    </>
  );
};
