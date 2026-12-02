import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { PendingSyncItem } from '../types';

interface PhotoBlobEntry {
  id: string;
  blob: Blob;
  filename: string;
  createdAtIso: string;
}

interface MapTileEntry {
  key: string; // `${z}/${x}/${y}`
  blob: Blob;
  cachedAt: number;
}

interface CachedRecordsEntry {
  key: string;
  data: unknown;
  updatedAt: number;
}

interface KshetraOfflineDB extends DBSchema {
  syncQueue: {
    key: string;
    value: PendingSyncItem;
  };
  photoBlobs: {
    key: string;
    value: PhotoBlobEntry;
  };
  mapTiles: {
    key: string;
    value: MapTileEntry;
  };
  cachedRecords: {
    key: string;
    value: CachedRecordsEntry;
  };
}

let dbPromise: Promise<IDBPDatabase<KshetraOfflineDB>> | null = null;

function getOfflineDB() {
  if (!dbPromise) {
    dbPromise = openDB<KshetraOfflineDB>('kshetraops_offline_v1', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('syncQueue')) {
          db.createObjectStore('syncQueue', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('photoBlobs')) {
          db.createObjectStore('photoBlobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('mapTiles')) {
          db.createObjectStore('mapTiles', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('cachedRecords')) {
          db.createObjectStore('cachedRecords', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export async function addPendingSync(item: PendingSyncItem): Promise<void> {
  const db = await getOfflineDB();
  await db.put('syncQueue', item);
}

export async function getAllPendingSyncs(): Promise<PendingSyncItem[]> {
  const db = await getOfflineDB();
  const items = await db.getAll('syncQueue');
  return items.sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
}

export async function removePendingSync(id: string): Promise<void> {
  const db = await getOfflineDB();
  await db.delete('syncQueue', id);
}

export async function saveOfflinePhotoBlob(id: string, blob: Blob, filename: string): Promise<void> {
  const db = await getOfflineDB();
  await db.put('photoBlobs', {
    id,
    blob,
    filename,
    createdAtIso: new Date().toISOString(),
  });
}

export async function getOfflinePhotoBlob(id: string): Promise<PhotoBlobEntry | undefined> {
  const db = await getOfflineDB();
  return db.get('photoBlobs', id);
}

export async function removeOfflinePhotoBlob(id: string): Promise<void> {
  const db = await getOfflineDB();
  await db.delete('photoBlobs', id);
}

export async function cacheMapTile(key: string, blob: Blob): Promise<void> {
  const db = await getOfflineDB();
  await db.put('mapTiles', { key, blob, cachedAt: Date.now() });
}

export async function getCachedMapTile(key: string): Promise<Blob | undefined> {
  const db = await getOfflineDB();
  const entry = await db.get('mapTiles', key);
  return entry?.blob;
}

export async function getCachedMapTileCount(): Promise<number> {
  const db = await getOfflineDB();
  return db.count('mapTiles');
}

export async function setCachedRecord<T>(key: string, data: T): Promise<void> {
  const db = await getOfflineDB();
  await db.put('cachedRecords', { key, data, updatedAt: Date.now() });
}

export async function getCachedRecord<T>(key: string): Promise<T | undefined> {
  const db = await getOfflineDB();
  const entry = await db.get('cachedRecords', key);
  return entry?.data as T | undefined;
}
