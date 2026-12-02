export interface WatermarkMeta {
  userName: string;
  lat?: number;
  lng?: number;
  siteName?: string;
}

/**
 * Draws timestamp, staff identity, and GPS coordinates onto an uploaded field photo
 * using HTML5 Canvas and returns a compressed JPEG Blob.
 */
export async function watermarkPhoto(file: File, meta: WatermarkMeta): Promise<Blob> {
  const img = await loadImageFromFile(file);
  const maxWidth = 1280;
  const scale = img.width > maxWidth ? maxWidth / img.width : 1;
  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return file;
  }

  ctx.drawImage(img, 0, 0, width, height);

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = now.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  const coordStr =
    typeof meta.lat === 'number' && typeof meta.lng === 'number'
      ? `GPS ${meta.lat.toFixed(5)}, ${meta.lng.toFixed(5)}`
      : 'GPS Unavailable (Offline)';

  const barHeight = Math.max(64, Math.round(height * 0.11));
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fillRect(0, height - barHeight, width, barHeight);

  const fontSize = Math.max(13, Math.round(barHeight * 0.25));
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
  ctx.fillText(`KshetraOps · ${meta.userName}${meta.siteName ? ` · ${meta.siteName}` : ''}`, 16, height - barHeight + fontSize + 10);

  ctx.fillStyle = '#FCD34D';
  ctx.font = `500 ${Math.max(12, fontSize - 1)}px "JetBrains Mono", monospace`;
  ctx.fillText(`${dateStr} ${timeStr}  |  ${coordStr}`, 16, height - 14);

  return new Promise<Blob>((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob || file);
      },
      'image/jpeg',
      0.82
    );
  });
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export async function resizeBrandingImage(file: File, maxWidth: number, maxHeight: number): Promise<Blob> {
  const img = await loadImageFromFile(file);
  const ratio = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
  const w = Math.max(1, Math.round(img.width * ratio));
  const h = Math.max(1, Math.round(img.height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise<Blob>((resolve) => {
    canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.8);
  });
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image blob'));
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export async function blobToCompactDataUrl(blob: Blob, maxLength: number): Promise<string> {
  const direct = await readBlobAsDataUrl(blob);
  if (direct.length <= maxLength) {
    return direct;
  }

  const img = await loadImageFromBlob(blob);
  let scale = 0.85;
  const qualities = [0.72, 0.6, 0.48, 0.36];

  for (let pass = 0; pass < 5; pass++) {
    const w = Math.max(48, Math.round(img.width * scale));
    const h = Math.max(48, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    for (const q of qualities) {
      const candidate = canvas.toDataURL('image/jpeg', q);
      if (candidate.length <= maxLength) {
        return candidate;
      }
    }
    scale *= 0.72;
  }

  return direct.slice(0, maxLength);
}

