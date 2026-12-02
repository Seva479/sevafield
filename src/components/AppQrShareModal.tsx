import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, ExternalLink, QrCode, RotateCcw, Share2, X } from 'lucide-react';
import {
  getCustomPublicOrigin,
  getDefaultSharedOrigin,
  getPublicAppOrigin,
  isDevPreviewHostname,
  setCustomPublicOrigin,
} from '../lib/firebase';

interface AppQrShareModalProps {
  title: string;
  ngoCode?: string;
  siteCode?: string;
  subtitle?: string;
  onClose: () => void;
}

export const AppQrShareModal: React.FC<AppQrShareModalProps> = ({
  title,
  ngoCode,
  siteCode,
  subtitle,
  onClose,
}) => {
  const [baseOrigin, setBaseOrigin] = useState<string>(() => getPublicAppOrigin());
  const [editingOrigin, setEditingOrigin] = useState(false);
  const [originDraft, setOriginDraft] = useState<string>(() => getPublicAppOrigin());
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const queryParams = new URLSearchParams();
  if (ngoCode?.trim()) queryParams.set('ngo', ngoCode.trim().toUpperCase());
  if (siteCode?.trim()) queryParams.set('site', siteCode.trim());
  const qs = queryParams.toString();
  const targetUrl = qs ? `${baseOrigin}/?${qs}` : `${baseOrigin}/`;

  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(targetUrl, {
      width: 300,
      margin: 2,
      color: { dark: '#0F2922', light: '#FFFFFF' },
    }).then((url) => {
      if (active) setQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [targetUrl]);

  const handleSaveOrigin = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomPublicOrigin(originDraft);
    const next = getPublicAppOrigin();
    setBaseOrigin(next);
    setOriginDraft(next);
    setEditingOrigin(false);
  };

  const handleResetOrigin = () => {
    setCustomPublicOrigin('');
    const def = getDefaultSharedOrigin();
    setBaseOrigin(def);
    setOriginDraft(def);
    setEditingOrigin(false);
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(targetUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title,
          text: ngoCode
            ? `Open SEVA FIELD (NGO Code: ${ngoCode}) directly on your phone:`
            : 'Open SEVA FIELD directly on your phone:',
          url: targetUrl,
        });
        return;
      } catch {
        // user cancelled or unsupported -> fall back to copy
      }
    }
    handleCopy();
  };

  const isDevHost = isDevPreviewHostname();
  const hasCustom = !!getCustomPublicOrigin();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 text-center my-6 shadow-2xl">
        <div className="flex items-center justify-between text-left">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <h3 className="text-base font-bold truncate">{title}</h3>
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

        <p className="text-xs text-slate-500 dark:text-slate-400">
          {subtitle || 'Scan with ANY phone camera or Google Lens to open the app directly.'}
        </p>

        {qrDataUrl && (
          <div className="bg-white p-3 rounded-2xl border border-slate-200 inline-block mx-auto shadow-sm">
            <img src={qrDataUrl} alt={title} className="w-52 h-52 mx-auto" />
          </div>
        )}

        {(ngoCode || siteCode) && (
          <div className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
            {ngoCode ? `NGO: ${ngoCode}` : ''}
            {ngoCode && siteCode ? ' · ' : ''}
            {siteCode ? `Site: ${siteCode}` : ''}
          </div>
        )}

        <div className="text-left bg-slate-50 dark:bg-slate-800/70 rounded-xl p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-600 dark:text-slate-300">QR Target URL:</span>
            <button
              type="button"
              onClick={() => setEditingOrigin((prev) => !prev)}
              className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
            >
              {editingOrigin ? 'Done' : 'Change URL'}
            </button>
          </div>
          <div className="font-mono text-[11px] break-all text-slate-800 dark:text-slate-200 select-all">
            {targetUrl}
          </div>

          {editingOrigin && (
            <form onSubmit={handleSaveOrigin} className="pt-1.5 space-y-1.5">
              <input
                type="url"
                placeholder="https://your-published-app-url.com"
                value={originDraft}
                onChange={(e) => setOriginDraft(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
              />
              <div className="flex gap-1.5">
                <button
                  type="submit"
                  className="flex-1 min-h-[32px] rounded-lg bg-[#0F2922] text-white text-[11px] font-semibold cursor-pointer"
                >
                  Save Domain
                </button>
                {hasCustom && (
                  <button
                    type="button"
                    onClick={handleResetOrigin}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Default</span>
                  </button>
                )}
              </div>
            </form>
          )}
        </div>

        {(isDevHost || baseOrigin.includes('ais-pre-')) && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 text-[11px] text-left text-amber-900 dark:text-amber-200 leading-snug">
            <strong>For Other Devices:</strong> This QR uses the public Shared URL (<span className="font-mono">ais-pre-...</span>). Ensure <strong>Share App / Public Access</strong> is enabled in AI Studio (top-right Share button), or set your deployed Firebase Hosting URL via <em>Change URL</em>.
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy Link'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleNativeShare()}
            className="min-h-[40px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share Link</span>
          </button>
          {qrDataUrl && (
            <a
              href={qrDataUrl}
              download={`SEVA_FIELD_${(ngoCode || 'APP').replace(/[^a-zA-Z0-9_-]/g, '_')}_QR.png`}
              className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save QR PNG</span>
            </a>
          )}
          <a
            href={targetUrl}
            target="_blank"
            rel="noreferrer"
            className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Test Link</span>
          </a>
        </div>
      </div>
    </div>
  );
};
