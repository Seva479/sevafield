import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, CheckCircle2, ImageUp, QrCode, StopCircle, X } from 'lucide-react';
import { GeofenceSite, Language, Organization } from '../types';
import { t } from '../lib/i18n';
import { parseSiteQrPayload } from '../lib/geo';

interface QrScannerModalProps {
  lang: Language;
  org: Organization;
  initialValue?: string;
  onConfirmSite: (site: GeofenceSite) => void;
  onClose: () => void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  lang,
  org,
  initialValue = '',
  onConfirmSite,
  onClose,
}) => {
  const [qrInput, setQrInput] = useState(initialValue);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const resolveAndConfirm = useCallback(
    (rawValue: string): boolean => {
      const { siteCode, ngoCode } = parseSiteQrPayload(rawValue);
      if (ngoCode && ngoCode !== org.code.toUpperCase()) {
        setScanError(`This QR code belongs to organization "${ngoCode}", not "${org.code}".`);
        return false;
      }
      const target = siteCode.trim();
      if (!target) {
        setScanError('QR code does not contain a site check-in code.');
        return false;
      }
      const matched = (org.geofences || []).find(
        (g) =>
          (g.qrSecret || '').toUpperCase() === target.toUpperCase() ||
          g.id.toUpperCase() === target.toUpperCase()
      );
      if (!matched) {
        setScanError(`Site code "${target}" did not match any registered site in ${org.name}.`);
        return false;
      }
      stopCamera();
      onConfirmSite(matched);
      return true;
    },
    [org.code, org.geofences, org.name, onConfirmSite, stopCamera]
  );

  const startCameraScan = async () => {
    setScanError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setScanError('Camera streaming is unavailable here. Use "Scan QR Photo" or enter the site code below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);

      type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => {
        detect: (source: ImageBitmapSource) => Promise<{ rawValue?: string }[]>;
      };
      const NativeBarcodeDetector = (
        window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }
      ).BarcodeDetector;
      const nativeDetector = NativeBarcodeDetector
        ? new NativeBarcodeDetector({ formats: ['qr_code'] })
        : null;

      // Attach stream after render
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video) return;
        video.setAttribute('playsinline', 'true');
        video.srcObject = stream;
        void video.play().catch(() => {});

        let detecting = false;
        const tick = async () => {
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (!v || !canvas || !streamRef.current) return;
          if (!detecting && v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth > 0 && v.videoHeight > 0) {
            detecting = true;
            try {
              if (nativeDetector) {
                const hits = await nativeDetector.detect(v).catch(() => []);
                const raw = hits.find((h) => h.rawValue)?.rawValue;
                if (raw) {
                  setQrInput(raw);
                  if (resolveAndConfirm(raw)) return;
                }
              }
              const maxSide = 640;
              const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
              canvas.width = Math.max(1, Math.round(v.videoWidth * scale));
              canvas.height = Math.max(1, Math.round(v.videoHeight * scale));
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: 'attemptBoth',
                });
                if (decoded?.data) {
                  setQrInput(decoded.data);
                  if (resolveAndConfirm(decoded.data)) return;
                }
              }
            } finally {
              detecting = false;
            }
          }
          if (streamRef.current) {
            rafRef.current = requestAnimationFrame(() => {
              void tick();
            });
          }
        };
        rafRef.current = requestAnimationFrame(() => {
          void tick();
        });
      });
    } catch (err) {
      stopCamera();
      setScanError(
        err instanceof Error
          ? `Camera access failed (${err.message}). Use "Scan QR Photo" or enter code below.`
          : 'Camera access denied. Use "Scan QR Photo" or enter code below.'
      );
    }
  };

  const handleImageFileScan = (file: File | undefined) => {
    if (!file) return;
    setScanError(null);
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = canvasRef.current || document.createElement('canvas');
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          setScanError('Could not inspect QR image.');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (!decoded?.data) {
          setScanError('No QR code found in that image. Try a clearer photo or enter the site code manually.');
          return;
        }
        setQrInput(decoded.data);
        resolveAndConfirm(decoded.data);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      setScanError('Failed to read image file.');
    };
    img.src = objUrl;
  };

  const parsedPreview = parseSiteQrPayload(qrInput);
  const matchedPreview = (org.geofences || []).find(
    (g) =>
      parsedPreview.siteCode &&
      ((g.qrSecret || '').toUpperCase() === parsedPreview.siteCode.toUpperCase() ||
        g.id.toUpperCase() === parsedPreview.siteCode.toUpperCase())
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setScanError(null);
    resolveAndConfirm(qrInput);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 my-6"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold flex items-center gap-2">
            <QrCode className="w-4 h-4 text-emerald-600" />
            <span>{t(lang, 'qrCheckIn')}</span>
          </h3>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Scan the Site Gate QR code with your camera, upload a QR photo, or enter the code manually.
        </p>

        {/* Camera / Photo Scan Buttons */}
        <div className="grid grid-cols-2 gap-2">
          {!scanning ? (
            <button
              type="button"
              onClick={() => void startCameraScan()}
              className="min-h-[40px] rounded-xl bg-[#0F2922] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Scan with Camera</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCamera}
              className="min-h-[40px] rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <StopCircle className="w-4 h-4" />
              <span>Stop Camera</span>
            </button>
          )}
          <label className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <ImageUp className="w-4 h-4" />
            <span>Scan QR Photo</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => handleImageFileScan(e.target.files?.[0])}
            />
          </label>
        </div>

        {scanning && (
          <div className="relative rounded-xl overflow-hidden bg-black aspect-square max-h-56 w-full border border-emerald-500">
            <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            <div className="absolute inset-4 border-2 border-emerald-400/80 rounded-xl pointer-events-none" />
          </div>
        )}
        <canvas ref={canvasRef} className="hidden" />

        {matchedPreview && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-900 dark:text-emerald-100 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <div>
              <strong>Site Detected:</strong> {matchedPreview.name} ({matchedPreview.qrSecret || matchedPreview.id})
            </div>
          </div>
        )}

        {scanError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 p-2.5 text-xs text-rose-800 dark:text-rose-200">
            {scanError}
          </div>
        )}

        <input
          type="text"
          required
          placeholder={`e.g. ${org.code}-HQ-01`}
          value={qrInput}
          onChange={(e) => {
            setQrInput(e.target.value);
            setScanError(null);
          }}
          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
        />

        {org.geofences.length > 0 && (
          <div className="text-xs text-slate-500 space-y-1 max-h-24 overflow-y-auto">
            <div>Registered Sites:</div>
            {org.geofences.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  setQrInput(g.qrSecret || g.id);
                  setScanError(null);
                }}
                className="block text-left text-emerald-700 dark:text-emerald-400 hover:underline font-mono cursor-pointer"
              >
                {g.name}: {g.qrSecret || g.id}
              </button>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
          >
            {t(lang, 'cancel')}
          </button>
          <button
            type="submit"
            className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
          >
            Confirm QR Check-In
          </button>
        </div>
      </form>
    </div>
  );
};
