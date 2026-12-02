import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { Language, PendingSyncItem } from '../types';
import {
  clearPendingSyncItems,
  discardPendingSyncItem,
  getLastSyncIso,
  getPendingSyncItems,
  processSyncQueue,
  recordLastSyncNow,
} from '../lib/syncEngine';
import { getCachedMapTileCount } from '../lib/offlineDb';
import { t } from '../lib/i18n';

interface OfflineSyncModalProps {
  isOnline: boolean;
  isSyncing: boolean;
  lastError: string | null;
  lang: Language;
  onSyncComplete?: (msg: string) => void;
  onClose: () => void;
}

export const OfflineSyncModal: React.FC<OfflineSyncModalProps> = ({
  isOnline,
  isSyncing,
  lastError,
  lang,
  onSyncComplete,
  onClose,
}) => {
  const [items, setItems] = useState<PendingSyncItem[]>([]);
  const [tileCount, setTileCount] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(() => getLastSyncIso());
  const [busy, setBusy] = useState(false);

  const loadDetails = useCallback(async () => {
    const [pending, tiles] = await Promise.all([
      getPendingSyncItems(),
      getCachedMapTileCount().catch(() => 0),
    ]);
    setItems(pending);
    setTileCount(tiles);
    setLastSync(getLastSyncIso());
  }, []);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  const handleSyncNow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!isOnline) {
        onSyncComplete?.('You are offline. Data is saved safely on this device and will sync automatically once connected.');
        return;
      }
      const res = await processSyncQueue();
      if (res.failed === 0) {
        recordLastSyncNow();
      }
      await loadDetails();
      if (res.synced > 0) {
        onSyncComplete?.(`Synced ${res.synced} offline record(s) to cloud.`);
      } else if (res.failed > 0) {
        onSyncComplete?.(`${res.failed} record(s) could not sync yet. Check details below.`);
      } else {
        onSyncComplete?.('All offline data is already synced and up to date.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async (id: string) => {
    await discardPendingSyncItem(id);
    await loadDetails();
  };

  const handleClearAll = async () => {
    await clearPendingSyncItems();
    await loadDetails();
    onSyncComplete?.('Cleared queued offline records.');
  };

  const formatType = (type: PendingSyncItem['type']) => {
    switch (type) {
      case 'attendance':
        return 'Attendance Check-In/Out';
      case 'location_ping':
        return 'GPS Location Ping';
      case 'activity':
        return 'Field Activity Log';
      case 'task_update':
        return 'Task Status Update';
      case 'leave_apply':
        return 'Leave Request';
      case 'vehicle_log':
        return 'Vehicle Trip Log';
      default:
        return type;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-600" />
            <h3 className="text-base font-bold">Offline Data Sync</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-1">
            <div className="text-slate-500 dark:text-slate-400">Connection</div>
            <div className="font-bold flex items-center gap-1.5">
              {isOnline ? (
                <>
                  <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700 dark:text-emerald-400">Online</span>
                </>
              ) : (
                <>
                  <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                  <span className="text-amber-700 dark:text-amber-400">Offline Mode</span>
                </>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-1">
            <div className="text-slate-500 dark:text-slate-400">Pending Queue</div>
            <div className="font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {items.length} item(s)
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-1">
            <div className="text-slate-500 dark:text-slate-400">Offline Map Tiles</div>
            <div className="font-bold font-mono tabular-nums">{tileCount} cached</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-1">
            <div className="text-slate-500 dark:text-slate-400">Last Synced</div>
            <div className="font-mono font-semibold truncate">
              {lastSync
                ? new Date(lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'Ready'}
            </div>
          </div>
        </div>

        {lastError && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-800 dark:text-rose-200">
            {lastError}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
              Queued Offline Records ({items.length})
            </div>
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearAll()}
                className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 text-xs text-emerald-900 dark:text-emerald-100 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>All offline attendance, GPS pings, photos, and logs are synced with the server.</span>
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
              {items.map((item) => (
                <div key={item.id} className="p-3 text-xs flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatType(item.type)}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {new Date(item.createdAtIso).toLocaleString([], {
                        month: 'short',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {item.photoBlobIds?.length ? ` · ${item.photoBlobIds.length} photo(s)` : ''}
                    </div>
                    {item.lastError && (
                      <div className="text-[11px] text-rose-600 mt-0.5 break-words">{item.lastError}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDiscard(item.id)}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                    title="Discard queued item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={busy || isSyncing}
            onClick={() => void handleSyncNow()}
            className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${busy || isSyncing ? 'animate-spin' : ''}`} />
            <span>{busy || isSyncing ? t(lang, 'syncing') : t(lang, 'syncNow')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
