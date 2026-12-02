import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Play, QrCode, ShieldCheck, Smartphone, X } from 'lucide-react';
import { getPublicAppOrigin, isDevPreviewHostname } from '../lib/firebase';
import { Language } from '../types';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface AppPublishGuideModalProps {
  lang: Language;
  onClose: () => void;
  onOpenQrShare?: () => void;
}

export const AppPublishGuideModal: React.FC<AppPublishGuideModalProps> = ({
  onClose,
  onOpenQrShare,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [tab, setTab] = useState<'install' | 'apk' | 'playstore'>('apk');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const sharedUrl = getPublicAppOrigin();
  const isDevHost = isDevPreviewHostname();
  const pwabuilderUrl = `https://www.pwabuilder.com/reportcard?site=${encodeURIComponent(sharedUrl)}`;

  const handleCopyUrl = () => {
    void navigator.clipboard?.writeText(sharedUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-6">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0F2922] text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold leading-tight">Android App (.APK) &amp; Play Store Guide</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                1-Tap Mobile Install, Signed .APK Download &amp; Google Play Publishing
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shared URL Banner */}
        <div className="px-5 py-3 bg-emerald-50/70 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900/60 space-y-1.5">
          <div className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
            Your Live Public App URL (Use this URL in PWABuilder / QR Code):
          </div>
          <div className="flex items-center gap-2">
            <div className="flex-1 font-mono text-xs bg-white dark:bg-slate-950 border border-emerald-300 dark:border-emerald-800 rounded-lg px-3 py-1.5 truncate">
              {sharedUrl}
            </div>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="min-h-[34px] px-3 rounded-lg bg-[#0F2922] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
            </button>
            {onOpenQrShare && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenQrShare();
                }}
                className="min-h-[34px] px-3 rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR</span>
              </button>
            )}
          </div>
          {isDevHost && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              Note: Before using this link on staff phones or PWABuilder, make sure the app is <strong>Published / Shared</strong> in AI Studio (so <span className="font-mono">ais-pre-...</span> is publicly reachable).
            </p>
          )}
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex gap-1.5 border-b border-slate-200 dark:border-slate-800">
          {[
            { id: 'apk' as const, label: 'Download .APK' },
            { id: 'playstore' as const, label: 'Play Store (.AAB)' },
            { id: 'install' as const, label: '1-Tap Phone Install' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer transition-colors ${
                tab === item.id
                  ? 'border-emerald-700 text-emerald-700 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4 text-xs leading-relaxed max-h-[60vh] overflow-y-auto">
          {tab === 'apk' && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2">
                <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  How to Download an Installable Android .APK File (Free, Official)
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  SEVA FIELD is built as a Play Store-ready PWA (with offline Service Worker, Manifest, and 512px Maskable Icons). Microsoft&apos;s official <strong>PWABuilder</strong> converts your live URL directly into a signed Android <strong>.apk</strong> + <strong>.aab</strong> package in 2 minutes:
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-700 dark:text-slate-200">
                  <li>Copy your <strong>Live Public App URL</strong> above (ensure your app is Shared/Published).</li>
                  <li>
                    Open <strong>PWABuilder</strong> using the button below and wait for the audit score.
                  </li>
                  <li>
                    Click <strong>Package for Stores</strong> → Choose <strong>Android (Google Play / APK)</strong>.
                  </li>
                  <li>
                    Click <strong>Download Package</strong>. Unzip the downloaded ZIP — inside you will find:
                    <ul className="list-disc list-inside ml-4 mt-1 text-slate-500 dark:text-slate-400">
                      <li><span className="font-mono font-semibold text-slate-800 dark:text-slate-200">app-release-signed.apk</span> — Install directly on any Android phone!</li>
                      <li><span className="font-mono font-semibold text-slate-800 dark:text-slate-200">app-release-bundle.aab</span> — Upload directly to Google Play Console.</li>
                      <li><span className="font-mono font-semibold text-slate-800 dark:text-slate-200">assetlinks.json</span> — For Play Store address verification.</li>
                    </ul>
                  </li>
                </ol>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={pwabuilderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 font-semibold inline-flex items-center justify-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open PWABuilder with This App URL</span>
                </a>
              </div>
            </div>
          )}

          {tab === 'playstore' && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2">
                <div className="font-bold text-sm flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <Play className="w-4 h-4 text-emerald-600" />
                  <span>Google Play Store Publish Checklist</span>
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-700 dark:text-slate-200">
                  <li>
                    Create a <strong>Google Play Console</strong> developer account (<span className="font-mono">play.google.com/console</span>, one-time $25 fee).
                  </li>
                  <li>
                    Create App → Name: <strong>SEVA FIELD</strong> → Select <strong>App</strong> → <strong>Free</strong>.
                  </li>
                  <li>
                    Generate your signed <strong>.aab</strong> via <strong>PWABuilder</strong> (or <span className="font-mono">npx @bubblewrap/cli init --manifest {sharedUrl}/manifest.webmanifest</span>) and upload it under <strong>Testing → Closed testing / Production</strong>.
                  </li>
                  <li>
                    Under <strong>App Content → Data Safety</strong>, declare <em>Location</em> (attendance check-ins), <em>Camera/Photos</em> (QR scan &amp; field photos), and <em>Email/Name</em> (staff login).
                  </li>
                  <li>
                    Upload App Icon (512×512 PNG — included in <span className="font-mono">/public/pwa-512x512.png</span>), feature graphic (1024×500), and mobile screenshots, then submit for Google review.
                  </li>
                </ol>
              </div>
              <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Tip: For Play Store TWA without showing the Chrome address bar, host the <span className="font-mono">assetlinks.json</span> file from PWABuilder inside <span className="font-mono">public/.well-known/assetlinks.json</span> (or deploy via Firebase Hosting).
                </span>
              </div>
            </div>
          )}

          {tab === 'install' && (
            <div className="space-y-3">
              {isInstalled ? (
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 text-emerald-900 dark:text-emerald-100 font-semibold">
                  SEVA FIELD is already installed on this device!
                </div>
              ) : isInstallable ? (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="w-full min-h-[46px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer"
                >
                  Install SEVA FIELD on This Device Now
                </button>
              ) : null}

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {isIOS ? 'iPhone / iPad (Safari):' : 'Android Mobile (Google Chrome):'}
                </div>
                {isIOS ? (
                  <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                    <li>Open this app link in <strong>Safari</strong>.</li>
                    <li>Tap the <strong>Share</strong> icon at the bottom of the screen.</li>
                    <li>Select <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
                  </ol>
                ) : (
                  <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                    <li>Open the Live App Link in <strong>Google Chrome</strong> (do not stay inside WhatsApp browser).</li>
                    <li>Tap Chrome&apos;s <strong>3-dot menu (⋮)</strong> at top-right.</li>
                    <li>Tap <strong>Install app</strong> / <strong>Add to Home screen</strong> — it installs just like a Play Store app and works offline!</li>
                  </ol>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
