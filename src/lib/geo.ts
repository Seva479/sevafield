import { GeofenceSite } from '../types';

export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
  capturedAt?: number;
  source?: 'gps' | 'network' | 'ip';
}

export type GeoPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

export function isValidCoords(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Accepts any browser geolocation update on refresh or improved precision,
 * while blocking stale/noisy low-accuracy jumps from overwriting a fresh
 * high-accuracy hardware GPS lock.
 */
export function shouldAcceptFix(prev: GeoFix | null, next: GeoFix): boolean {
  if (!isValidCoords(next.lat, next.lng)) return false;
  if (!prev) return true;

  // Real browser geolocation ('gps' or Chrome 'network') always replaces IP-only backup
  if (prev.source === 'ip' && next.source !== 'ip') return true;
  if (next.source === 'ip' && prev.source !== 'ip') return false;

  const now = next.capturedAt ?? Date.now();
  const prevAt = prev.capturedAt ?? 0;
  const ageMs = prevAt > 0 ? Math.max(0, now - prevAt) : 0;

  // Always accept sharp hardware/fused GPS updates
  if (next.accuracy <= 80) return true;

  // Protect a fresh high-accuracy GPS fix against coarse cell/network jumps for 90s
  if (prev.accuracy <= 100 && ageMs < 90_000 && next.accuracy > Math.max(prev.accuracy * 2.5, 220)) {
    return false;
  }

  return true;
}

export async function checkGeoPermission(): Promise<GeoPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return 'unsupported';
  }
  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
        return status.state;
      }
    }
  } catch {
    // Permissions API not supported cleanly in some WebViews/Safari
  }
  return 'prompt';
}

/**
 * Backup IP-based coarse location ONLY used when desktop OS location services
 * throw POSITION_UNAVAILABLE / TIMEOUT despite browser access being open.
 */
async function fetchIpFallbackLocation(): Promise<GeoFix | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;

  const tryEndpoint = async (url: string, extract: (d: Record<string, unknown>) => { lat?: number; lng?: number } | null) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const json = (await resp.json()) as Record<string, unknown>;
      const coords = extract(json);
      if (coords && typeof coords.lat === 'number' && typeof coords.lng === 'number' && isValidCoords(coords.lat, coords.lng)) {
        return {
          lat: Number(coords.lat.toFixed(6)),
          lng: Number(coords.lng.toFixed(6)),
          accuracy: 2500,
          capturedAt: Date.now(),
          source: 'ip' as const,
        };
      }
    } catch {
      // try next
    }
    return null;
  };

  return (
    (await tryEndpoint('https://ipwho.is/', (d) =>
      d.success !== false ? { lat: Number(d.latitude), lng: Number(d.longitude) } : null
    )) ||
    (await tryEndpoint('https://ipapi.co/json/', (d) => ({
      lat: Number(d.latitude),
      lng: Number(d.longitude),
    })))
  );
}

/**
 * Acquires current location immediately and accurately across both:
 * 1) Desktop/Laptop Google Chrome (instant Chrome network/Google Location fix at t=0ms)
 * 2) Mobile devices (concurrent high-accuracy GPS stream that refines down to <=25m)
 */
export function getCurrentPositionPromise(
  timeoutMs = 8000,
  desiredAccuracyM = 30,
  onProgressFix?: (fix: GeoFix) => void
): Promise<GeoFix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation is not supported by this browser.'));
      return;
    }

    let bestFix: GeoFix | null = null;
    let settled = false;
    let denied = false;
    let watchId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let earlyResolveTimerId: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();

    const cleanup = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (earlyResolveTimerId !== null) {
        clearTimeout(earlyResolveTimerId);
        earlyResolveTimerId = null;
      }
    };

    const finishSuccess = (fix: GeoFix) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(fix);
    };

    const finishError = (errMsg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(errMsg));
    };

    const considerFix = (pos: GeolocationPosition, source: 'gps' | 'network') => {
      if (!isValidCoords(pos.coords.latitude, pos.coords.longitude)) return;
      const fix: GeoFix = {
        lat: Number(pos.coords.latitude.toFixed(6)),
        lng: Number(pos.coords.longitude.toFixed(6)),
        accuracy: Math.max(1, Math.round(pos.coords.accuracy || (source === 'gps' ? 25 : 150))),
        capturedAt: Date.now(),
        source,
      };

      if (!bestFix || shouldAcceptFix(bestFix, fix)) {
        if (!bestFix || fix.accuracy <= bestFix.accuracy || bestFix.source === 'network') {
          bestFix = fix;
          onProgressFix?.(fix);
        }
      }

      if (fix.accuracy <= desiredAccuracyM) {
        finishSuccess(fix);
        return;
      }

      if (bestFix && bestFix.accuracy <= 100 && Date.now() - startedAt >= 2600) {
        finishSuccess(bestFix);
        return;
      }

      // Schedule quick settle once ANY Chrome/device fix arrives (2.6s allows GPS to refine on mobile without hanging desktops)
      if (!earlyResolveTimerId && bestFix) {
        earlyResolveTimerId = setTimeout(() => {
          if (bestFix && !settled) {
            finishSuccess(bestFix);
          }
        }, Math.min(2800, Math.max(1200, timeoutMs - 500)));
      }
    };

    timerId = setTimeout(() => {
      if (bestFix) {
        finishSuccess(bestFix);
        return;
      }
      if (denied) return;
      void fetchIpFallbackLocation().then((ipFix) => {
        if (ipFix) {
          onProgressFix?.(ipFix);
          finishSuccess(ipFix);
        } else {
          finishError(
            'Unable to capture current location. Allow Location permission in Chrome and ensure device/OS Location is ON.'
          );
        }
      });
    }, timeoutMs);

    // 1. Immediate Chrome / OS location request at t=0ms (works instantaneously on Desktop/Laptop Chrome)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!settled) considerFix(pos, pos.coords.accuracy <= 80 ? 'gps' : 'network');
      },
      (err) => {
        if (err.code === 1) {
          denied = true;
          finishError(
            'Location permission is blocked in Chrome. Click the Lock/Tune icon next to the address bar, set Location to Allow, and refresh.'
          );
        }
      },
      { enableHighAccuracy: false, timeout: Math.min(4500, timeoutMs), maximumAge: 10000 }
    );

    // 2. Concurrent high-accuracy GPS stream (automatically upgrades mobile phones to satellite precision)
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        considerFix(pos, pos.coords.accuracy <= 100 ? 'gps' : 'network');
      },
      (err) => {
        if (err.code === 1) {
          denied = true;
          finishError(
            'Location permission is blocked in Chrome. Click the Lock/Tune icon next to the address bar, set Location to Allow, and refresh.'
          );
          return;
        }
        if (bestFix) {
          finishSuccess(bestFix);
        }
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

/**
 * Subscribes to live device location on mount/refresh:
 * - Queries Chrome's immediate location at t=0ms so Desktop/Laptop Chrome populates automatically on every refresh.
 * - Watches high-accuracy GPS concurrently so mobile devices automatically refine.
 * - Uses IP backup only if both Chrome & OS geolocation fail with code 2/3.
 */
export function subscribeLivePosition(
  onFix: (fix: GeoFix) => void,
  onError?: (message: string, denied: boolean) => void
): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError?.('Geolocation is not supported on this device.', false);
    return () => {};
  }

  let lastEmittedFix: GeoFix | null = null;
  let disposed = false;
  let denied = false;

  const tryEmit = (pos: GeolocationPosition, source: 'gps' | 'network') => {
    if (disposed || !isValidCoords(pos.coords.latitude, pos.coords.longitude)) return;
    const fix: GeoFix = {
      lat: Number(pos.coords.latitude.toFixed(6)),
      lng: Number(pos.coords.longitude.toFixed(6)),
      accuracy: Math.max(1, Math.round(pos.coords.accuracy || (source === 'gps' ? 20 : 150))),
      capturedAt: Date.now(),
      source,
    };
    if (shouldAcceptFix(lastEmittedFix, fix)) {
      lastEmittedFix = fix;
      onFix(fix);
    }
  };

  // Immediate Desktop/Laptop Chrome location lookup at t=0ms on mount/refresh
  navigator.geolocation.getCurrentPosition(
    (pos) => tryEmit(pos, pos.coords.accuracy <= 80 ? 'gps' : 'network'),
    (err) => {
      if (err.code === 1) {
        denied = true;
        onError?.(
          'Location permission is blocked in Chrome. Click the Lock/Tune icon next to the address bar, set Location to Allow, and refresh.',
          true
        );
      }
    },
    { enableHighAccuracy: false, maximumAge: 10000, timeout: 5000 }
  );

  // Concurrent high-accuracy stream
  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      tryEmit(pos, pos.coords.accuracy <= 100 ? 'gps' : 'network');
    },
    (err) => {
      if (err.code === 1) {
        denied = true;
        onError?.(
          'Location permission is blocked in Chrome. Click the Lock/Tune icon next to the address bar, set Location to Allow, and refresh.',
          true
        );
      } else if (!lastEmittedFix) {
        navigator.geolocation.getCurrentPosition(
          (pos) => tryEmit(pos, 'network'),
          () => {
            if (!disposed && !lastEmittedFix && !denied) {
              void fetchIpFallbackLocation().then((ipFix) => {
                if (!disposed && !lastEmittedFix && ipFix) {
                  lastEmittedFix = ipFix;
                  onFix(ipFix);
                } else if (!disposed && !lastEmittedFix) {
                  onError?.(err.message || 'Waiting for location from Chrome...', false);
                }
              });
            }
          },
          { enableHighAccuracy: false, maximumAge: 30000, timeout: 5000 }
        );
      }
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
  );

  // Safety backup after 4.5s if Desktop OS Location is unavailable (not denied)
  const ipBackupTimer = setTimeout(() => {
    if (disposed || lastEmittedFix || denied) return;
    void fetchIpFallbackLocation().then((ipFix) => {
      if (!disposed && !lastEmittedFix && ipFix) {
        lastEmittedFix = ipFix;
        onFix(ipFix);
      }
    });
  }, 4500);

  return () => {
    disposed = true;
    clearTimeout(ipBackupTimer);
    navigator.geolocation.clearWatch(watchId);
  };
}

const reverseGeoCache = new Map<string, string>();
const REVERSE_GEO_STORAGE_PREFIX = 'seva_rgeo_v2_';

/**
 * Fetches a human-readable village / road / locality / taluka / district name
 * via OpenStreetMap Nominatim with BigDataCloud fallback when online.
 */
export async function reverseGeocodePlace(lat: number, lng: number): Promise<string | null> {
  if (!isValidCoords(lat, lng)) return null;
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const memHit = reverseGeoCache.get(key);
  if (memHit) return memHit;

  try {
    const stored = localStorage.getItem(`${REVERSE_GEO_STORAGE_PREFIX}${key}`);
    if (stored) {
      reverseGeoCache.set(key, stored);
      return stored;
    }
  } catch {
    // ignore storage read error
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  let label: string | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&accept-language=en`,
      {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }
    );
    clearTimeout(timer);
    if (resp.ok) {
      const data = (await resp.json()) as {
        display_name?: string;
        address?: Record<string, string | undefined>;
      };
      const addr = data.address || {};
      const micro = addr.road || addr.residential || addr.neighbourhood || addr.suburb || addr.hamlet || addr.locality;
      const settlement = addr.village || addr.town || addr.city_district || addr.city;
      const district = addr.county || addr.state_district;
      const parts = Array.from(
        new Set(
          [micro, settlement, district, addr.state].filter(
            (p): p is string => Boolean(p && p.trim())
          )
        )
      );
      label =
        parts.length > 0
          ? parts.slice(0, 3).join(', ')
          : (data.display_name || '').split(',').slice(0, 3).join(',').trim() || null;
    }
  } catch {
    // fall through to backup geocoder
  }

  if (!label) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const resp = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}&localityLanguage=en`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (resp.ok) {
        const bdc = (await resp.json()) as {
          locality?: string;
          city?: string;
          principalSubdivision?: string;
        };
        const parts = Array.from(
          new Set(
            [bdc.locality, bdc.city, bdc.principalSubdivision].filter(
              (p): p is string => Boolean(p && p.trim())
            )
          )
        );
        if (parts.length > 0) {
          label = parts.slice(0, 3).join(', ');
        }
      }
    } catch {
      // ignore network error
    }
  }

  if (!label) return null;

  reverseGeoCache.set(key, label);
  try {
    localStorage.setItem(`${REVERSE_GEO_STORAGE_PREFIX}${key}`, label);
  } catch {
    // ignore quota
  }
  return label;
}

export function getGoogleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * Extracts site secret/code from either a full deep-link URL (?ngo=...&site=...)
 * or a plain QR text code (e.g. SEVA01-HQ-01).
 */
export function parseSiteQrPayload(rawValue: string): { siteCode: string; ngoCode?: string } {
  const trimmed = rawValue.trim();
  if (!trimmed) return { siteCode: '' };
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('?')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.local/${trimmed.replace(/^\/+/, '')}`);
      const site = url.searchParams.get('site')?.trim() || '';
      const ngo = url.searchParams.get('ngo')?.trim().toUpperCase() || undefined;
      if (site) return { siteCode: site, ngoCode: ngo };
      if (ngo) return { siteCode: '', ngoCode: ngo };
    }
  } catch {
    // Fall back to plain code
  }
  return { siteCode: trimmed };
}

export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface GeofenceEvaluation {
  insideSite: GeofenceSite | null;
  nearestSite: GeofenceSite | null;
  nearestDistanceMeters: number | null;
}

export function evaluateGeofences(
  lat: number,
  lng: number,
  geofences: GeofenceSite[] = []
): GeofenceEvaluation {
  if (!geofences.length) {
    return { insideSite: null, nearestSite: null, nearestDistanceMeters: null };
  }
  let nearestSite: GeofenceSite | null = null;
  let minDist = Infinity;
  let insideSite: GeofenceSite | null = null;

  for (const site of geofences) {
    const dist = haversineDistanceMeters(lat, lng, site.lat, site.lng);
    if (dist < minDist) {
      minDist = dist;
      nearestSite = site;
    }
    if (dist <= site.radiusMeters && !insideSite) {
      insideSite = site;
    }
  }

  return {
    insideSite,
    nearestSite,
    nearestDistanceMeters: Number.isFinite(minDist) ? minDist : null,
  };
}

export function formatCoords(lat: number, lng: number): string {
  return `${lat.toFixed(5)}°, ${lng.toFixed(5)}°`;
}

export function buildApproxAddress(
  lat: number,
  lng: number,
  geofences: GeofenceSite[] = [],
  placeName?: string | null
): string {
  const evalResult = evaluateGeofences(lat, lng, geofences);
  if (evalResult.insideSite) {
    return placeName
      ? `${evalResult.insideSite.name} (${placeName})`
      : `${evalResult.insideSite.name} (${formatCoords(lat, lng)})`;
  }
  if (placeName) {
    return placeName;
  }
  if (evalResult.nearestSite && evalResult.nearestDistanceMeters !== null) {
    const km = (evalResult.nearestDistanceMeters / 1000).toFixed(2);
    return `${km} km from ${evalResult.nearestSite.name} · ${formatCoords(lat, lng)}`;
  }
  return `GPS ${formatCoords(lat, lng)}`;
}
