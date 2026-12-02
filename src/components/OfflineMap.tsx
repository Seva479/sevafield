import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { HardDriveDownload, Check, LocateFixed } from 'lucide-react';
import { GeofenceSite, Language } from '../types';
import { cacheMapTile, getCachedMapTile, getCachedMapTileCount } from '../lib/offlineDb';
import { t } from '../lib/i18n';

export interface MapStaffMarker {
  userId: string;
  name: string;
  lat: number;
  lng: number;
  accuracy?: number;
  status: 'checked_in' | 'off_duty' | 'offline' | 'sos';
  lastUpdateLabel: string;
}

export interface RoutePoint {
  lat: number;
  lng: number;
  label: string;
}

interface OfflineMapProps {
  center?: [number, number];
  zoom?: number;
  markers?: MapStaffMarker[];
  geofences?: GeofenceSite[];
  routePoints?: RoutePoint[];
  heightClass?: string;
  lang: Language;
  onSelectCenter?: (lat: number, lng: number) => void;
  focusPoint?: [number, number] | null;
  autoTrackPoint?: [number, number] | null;
}

// Custom Leaflet TileLayer backed by IndexedDB for offline map viewing
class IndexedDBTileLayer extends L.TileLayer {
  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement('img');
    tile.alt = '';
    tile.setAttribute('role', 'presentation');
    const key = `${coords.z}/${coords.x}/${coords.y}`;
    const url = this.getTileUrl(coords);

    getCachedMapTile(key)
      .then(async (cachedBlob) => {
        if (cachedBlob) {
          tile.src = URL.createObjectURL(cachedBlob);
          done(undefined, tile);
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          done(new Error('Offline tile missing'), tile);
          return;
        }
        const resp = await fetch(url);
        if (!resp.ok) throw new Error('Tile fetch failed');
        const blob = await resp.blob();
        await cacheMapTile(key, blob);
        tile.src = URL.createObjectURL(blob);
        done(undefined, tile);
      })
      .catch(() => {
        tile.src = url;
        done(undefined, tile);
      });

    return tile;
  }
}

function latLngToTile(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const latRad = (lat * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return { x, y };
}

export const OfflineMap: React.FC<OfflineMapProps> = ({
  center = [19.076, 72.8777],
  zoom = 13,
  markers = [],
  geofences = [],
  routePoints = [],
  heightClass = 'h-80',
  lang,
  onSelectCenter,
  focusPoint,
  autoTrackPoint,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const onSelectCenterRef = useRef(onSelectCenter);
  onSelectCenterRef.current = onSelectCenter;
  const userInteractedRef = useRef(false);
  const lastAutoCenterRef = useRef<[number, number] | null>(null);
  const [cachedCount, setCachedCount] = useState(0);
  const [cachingTiles, setCachingTiles] = useState(false);
  const [cacheDone, setCacheDone] = useState(false);

  const markerSig = useMemo(
    () =>
      markers
        .map((m) => `${m.userId}:${m.lat.toFixed(5)},${m.lng.toFixed(5)},${m.status},${m.accuracy ?? ''}`)
        .join('|'),
    [markers]
  );

  const routeSig = useMemo(
    () => routePoints.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|'),
    [routePoints]
  );

  const geofenceSig = useMemo(
    () => geofences.map((g) => `${g.id}:${g.lat.toFixed(5)},${g.lng.toFixed(5)},${g.radiusMeters}`).join('|'),
    [geofences]
  );

  const centerLat = center[0];
  const centerLng = center[1];

  useEffect(() => {
    getCachedMapTileCount().then(setCachedCount).catch(() => {});
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [centerLat, centerLng],
      zoom,
      zoomControl: true,
    });

    const tileLayer = new IndexedDBTileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    });
    tileLayer.addTo(map);

    const overlay = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayLayerRef.current = overlay;

    map.on('dragstart', () => {
      userInteractedRef.current = true;
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      onSelectCenterRef.current?.(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
          })
        : null;
    resizeObserver?.observe(el);

    const timer = setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 180);

    return () => {
      clearTimeout(timer);
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  // Re-render markers, geofences, accuracy rings, and route trail whenever data changes
  useEffect(() => {
    const map = mapRef.current;
    const overlay = overlayLayerRef.current;
    if (!map || !overlay) return;

    overlay.clearLayers();

    // Render Geofences
    geofences.forEach((site) => {
      L.circle([site.lat, site.lng], {
        radius: site.radiusMeters,
        color: '#0F766E',
        fillColor: '#14B8A6',
        fillOpacity: 0.14,
        weight: 2,
      })
        .bindTooltip(`${site.name} (${site.radiusMeters}m)`, { direction: 'top' })
        .addTo(overlay);
    });

    // Render Day-Route Polyline Trail with crisp numbered pins (1 = Emerald Start, 2+ = Royal Blue)
    if (routePoints.length > 0) {
      const latlngs: [number, number][] = routePoints.map((p) => [p.lat, p.lng]);
      L.polyline(latlngs, {
        color: '#0D9488',
        weight: 3.5,
        opacity: 0.92,
      }).addTo(overlay);

      routePoints.forEach((pt, idx) => {
        const isFirst = idx === 0;
        const pinBg = isFirst ? '#059669' : '#2563EB';
        const pinBorder = isFirst ? '#065F46' : '#1D4ED8';
        const numIcon = L.divIcon({
          className: 'custom-route-number-pin',
          html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
            <div style="width:28px;height:28px;border-radius:9999px;background:${pinBg};color:#ffffff;border:2.5px solid #ffffff;box-shadow:0 3px 8px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;font-family:ui-monospace,SFMono-Regular,monospace;">${idx + 1}</div>
            <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:8px solid ${pinBorder};margin-top:-2px;"></div>
          </div>`,
          iconSize: [28, 36],
          iconAnchor: [14, 34],
        });
        L.marker([pt.lat, pt.lng], { icon: numIcon })
          .bindTooltip(`${idx + 1}. ${pt.label}`, { direction: 'top', offset: [0, -28] })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.45"><strong>Stop #${idx + 1}</strong><br/>${pt.label}<br/>Coords: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}</div>`
          )
          .addTo(overlay);
      });
    }

    // Simple proximity clustering only when zoomed far out with many markers
    const currentZoom = map.getZoom();
    const shouldCluster = currentZoom < 11 && markers.length > 8;

    if (shouldCluster) {
      const buckets = new Map<string, MapStaffMarker[]>();
      markers.forEach((m) => {
        const key = `${m.lat.toFixed(1)}_${m.lng.toFixed(1)}`;
        const arr = buckets.get(key) || [];
        arr.push(m);
        buckets.set(key, arr);
      });

      buckets.forEach((group) => {
        if (group.length === 1) {
          addStaffPin(overlay, group[0]);
        } else {
          const avgLat = group.reduce((s, m) => s + m.lat, 0) / group.length;
          const avgLng = group.reduce((s, m) => s + m.lng, 0) / group.length;
          const icon = L.divIcon({
            className: 'custom-cluster-icon',
            html: `<div style="width:34px;height:34px;border-radius:9999px;background:#0F2922;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.35)">${group.length}</div>`,
            iconSize: [34, 34],
            iconAnchor: [17, 17],
          });
          const names = group.map((g) => `${g.name} (${g.status.replace('_', ' ')})`).join('<br/>');
          L.marker([avgLat, avgLng], { icon })
            .bindPopup(`<strong>${group.length} Staff Nearby</strong><br/>${names}`)
            .addTo(overlay);
        }
      });
    } else {
      markers.forEach((m) => addStaffPin(overlay, m));
    }
  }, [markers, geofences, routePoints, markerSig, routeSig, geofenceSig]);

  const initialFitDoneRef = useRef(false);

  const fitMapToCurrentData = useCallback(
    (manualFocus = false) => {
      const map = mapRef.current;
      if (!map) return;

      if (routePoints.length > 0) {
        const bounds = L.latLngBounds(routePoints.map((p) => [p.lat, p.lng]));
        markers.forEach((m) => bounds.extend([m.lat, m.lng]));
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
        return;
      }

      if (markers.length === 1) {
        userInteractedRef.current = false;
        const first = markers[0];
        lastAutoCenterRef.current = [first.lat, first.lng];
        map.setView([first.lat, first.lng], Math.max(map.getZoom(), 16), { animate: true });
        return;
      }

      if (markers.length > 1) {
        if (manualFocus) {
          userInteractedRef.current = true;
        }
        const bounds = L.latLngBounds(markers.map((m) => [m.lat, m.lng]));
        map.fitBounds(bounds, { padding: [44, 44], maxZoom: 16 });
        return;
      }

      if (geofences.length > 0) {
        const bounds = L.latLngBounds(geofences.map((g) => [g.lat, g.lng]));
        map.fitBounds(bounds, { padding: [44, 44], maxZoom: 15 });
        return;
      }

      map.setView([centerLat, centerLng], zoom, { animate: true });
    },
    [routePoints, markers, geofences, centerLat, centerLng, zoom]
  );

  // Auto-fit once initial markers arrive or when route trail changes
  useEffect(() => {
    if (!initialFitDoneRef.current && (markers.length > 0 || geofences.length > 0 || routePoints.length > 0)) {
      initialFitDoneRef.current = true;
      fitMapToCurrentData();
      return;
    }
    if (routePoints.length > 0) {
      fitMapToCurrentData();
    }
  }, [markers.length, routeSig, geofenceSig]);

  // Smoothly track live GPS refinement (e.g. moving from cached ping / coarse fix -> real GPS lock)
  // as long as the user hasn't manually dragged the map away.
  const autoTrackLat = autoTrackPoint?.[0];
  const autoTrackLng = autoTrackPoint?.[1];
  useEffect(() => {
    const map = mapRef.current;
    if (!map || typeof autoTrackLat !== 'number' || typeof autoTrackLng !== 'number') return;
    if (userInteractedRef.current || routePoints.length > 0) return;

    const prev = lastAutoCenterRef.current;
    const movedEnough =
      !prev ||
      Math.abs(prev[0] - autoTrackLat) > 0.00035 ||
      Math.abs(prev[1] - autoTrackLng) > 0.00035;

    if (movedEnough) {
      lastAutoCenterRef.current = [autoTrackLat, autoTrackLng];
      map.setView([autoTrackLat, autoTrackLng], Math.max(map.getZoom(), 16), { animate: true });
    }
  }, [autoTrackLat, autoTrackLng, routePoints.length]);

  // Pan/zoom directly when user explicitly focuses a staff/login pin
  useEffect(() => {
    if (!focusPoint || !mapRef.current) return;
    userInteractedRef.current = false;
    lastAutoCenterRef.current = [focusPoint[0], focusPoint[1]];
    mapRef.current.setView([focusPoint[0], focusPoint[1]], 16, { animate: true });
  }, [focusPoint]);

  const handleCacheOfflineTiles = async () => {
    const map = mapRef.current;
    if (!map || cachingTiles) return;
    setCachingTiles(true);
    setCacheDone(false);
    try {
      const c = map.getCenter();
      const targetZooms = [12, 13, 14, 15];
      for (const z of targetZooms) {
        const tile = latLngToTile(c.lat, c.lng, z);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const x = tile.x + dx;
            const y = tile.y + dy;
            const key = `${z}/${x}/${y}`;
            const existing = await getCachedMapTile(key);
            if (!existing) {
              const url = `https://a.tile.openstreetmap.org/${z}/${x}/${y}.png`;
              const resp = await fetch(url).catch(() => null);
              if (resp && resp.ok) {
                const blob = await resp.blob();
                await cacheMapTile(key, blob);
              }
            }
          }
        }
      }
      const total = await getCachedMapTileCount();
      setCachedCount(total);
      setCacheDone(true);
    } finally {
      setCachingTiles(false);
    }
  };

  return (
    <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
      <div ref={containerRef} className={`w-full ${heightClass}`} />
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
            Active
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            Offline / Stale
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
            Off Duty
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
            Route Stop
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-600" />
            Alert / SOS
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fitMapToCurrentData(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LocateFixed className="w-3.5 h-3.5 text-emerald-600" />
            <span>Focus</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCacheOfflineTiles()}
            disabled={cachingTiles}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            {cacheDone ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <HardDriveDownload className="w-3.5 h-3.5" />}
            <span>
              {cachingTiles ? 'Caching...' : `${t(lang, 'cacheMapTiles')} (${cachedCount})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

function addStaffPin(overlay: L.LayerGroup, m: MapStaffMarker) {
  const colorMap: Record<MapStaffMarker['status'], string> = {
    checked_in: '#059669',
    offline: '#D97706',
    off_duty: '#64748B',
    sos: '#EA580C',
  };
  const color = colorMap[m.status];

  if (typeof m.accuracy === 'number' && m.accuracy > 5) {
    L.circle([m.lat, m.lng], {
      radius: Math.min(m.accuracy, 500),
      color,
      fillColor: color,
      fillOpacity: 0.1,
      weight: 1,
      dashArray: '4 4',
    }).addTo(overlay);
  }

  const icon = L.divIcon({
    className: 'custom-staff-pin',
    html: `<div style="width:18px;height:18px;border-radius:9999px;background:${color};border:3px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.4)"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });

  const accText = typeof m.accuracy === 'number' ? `<br/>GPS Accuracy: ±${m.accuracy}m` : '';
  const mapsUrl = `https://www.google.com/maps?q=${m.lat.toFixed(6)},${m.lng.toFixed(6)}`;
  L.marker([m.lat, m.lng], { icon })
    .bindTooltip(m.name, { direction: 'top', offset: [0, -10] })
    .bindPopup(
      `<div style="font-size:12px;line-height:1.45"><strong>${m.name}</strong><br/>Status: ${m.status.replace('_', ' ')}<br/>Coords: ${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}${accText}<br/>Updated: ${m.lastUpdateLabel}<br/><a href="${mapsUrl}" target="_blank" rel="noreferrer" style="color:#059669;font-weight:600;text-decoration:underline">Open in Google Maps</a></div>`
    )
    .addTo(overlay);
}
