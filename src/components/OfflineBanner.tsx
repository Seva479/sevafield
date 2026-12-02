import React from 'react';
import { WifiOff, RefreshCw, AlertCircle } from 'lucide-react';
import { Language } from '../types';
import { t } from '../lib/i18n';

interface OfflineBannerProps {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastError: string | null;
  lang: Language;
  onSyncNow: () => void;
  onOpenSyncModal?: () => void;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({
  isOnline,
  pendingCount,
  isSyncing,
  lastError,
  lang,
  onSyncNow,
  onOpenSyncModal,
}) => {
  if (isOnline && pendingCount === 0 && !lastError) {
    return null;
  }

  return (
    <div
      role="status"
      className={`w-full border-b px-4 py-2 text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
        !isOnline
          ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100'
          : lastError
          ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100'
          : 'bg-sky-50 dark:bg-sky-950/60 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-100'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {!isOnline ? (
          <WifiOff className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : lastError ? (
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
        ) : (
          <RefreshCw className={`w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400 ${isSyncing ? 'animate-spin' : ''}`} />
        )}
        <span className="truncate">
          {!isOnline ? t(lang, 'offlineBanner') : lastError ? lastError : `${pendingCount} ${t(lang, 'pendingSyncs')}`}
        </span>
        {!isOnline && pendingCount > 0 && (
          <span className="font-mono tabular-nums font-semibold">
            · {pendingCount} {t(lang, 'pendingSyncs')}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {onOpenSyncModal && (
          <button
            type="button"
            onClick={onOpenSyncModal}
            className="rounded-lg border border-current/25 px-2.5 py-1 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap cursor-pointer"
          >
            Offline Sync
          </button>
        )}
        {isOnline && pendingCount > 0 && (
          <button
            type="button"
            onClick={onSyncNow}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-3 py-1 text-xs font-semibold text-white dark:text-slate-900 disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? t(lang, 'syncing') : t(lang, 'syncNow')}</span>
          </button>
        )}
      </div>
    </div>
  );
};
