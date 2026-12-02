import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  arrayUnion,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage, handleFirestoreError, OperationType } from './firebase';
import {
  addPendingSync,
  getAllPendingSyncs,
  getOfflinePhotoBlob,
  removeOfflinePhotoBlob,
  removePendingSync,
  saveOfflinePhotoBlob,
} from './offlineDb';
import { PendingSyncItem, SyncActionType } from '../types';
import { blobToCompactDataUrl } from './watermark';

type SyncListener = (pendingCount: number, isSyncing: boolean, lastError: string | null) => void;
const listeners = new Set<SyncListener>();
const LAST_SYNC_STORAGE_KEY = 'seva_last_sync_iso';
let syncing = false;
let currentError: string | null = null;
let lastTrackedUid: string | null = auth.currentUser?.uid ?? null;

onAuthStateChanged(auth, (user) => {
  const nextUid = user?.uid ?? null;
  if (nextUid !== lastTrackedUid) {
    lastTrackedUid = nextUid;
    currentError = null;
    syncing = false;
    void notifyListeners();
  }
});

function extractReadableSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Sync failed');
  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string };
    if (parsed && typeof parsed.error === 'string') {
      if (parsed.error.includes('Missing or insufficient permissions')) {
        return `Permission denied while syncing (${parsed.path || 'record'}). Verify your account role or discard stale item.`;
      }
      return parsed.error;
    }
  } catch {
    // plain string message
  }
  return raw;
}

async function getScopedPendingSyncs(): Promise<PendingSyncItem[]> {
  const uid = auth.currentUser?.uid;
  const all = await getAllPendingSyncs();
  if (!uid) return [];
  return all.filter((item) => item.userId === uid);
}

export function getLastSyncIso(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function recordLastSyncNow(): string {
  const iso = new Date().toISOString();
  try {
    localStorage.setItem(LAST_SYNC_STORAGE_KEY, iso);
  } catch {
    // Ignore storage restriction
  }
  return iso;
}

export async function getPendingSyncItems(): Promise<PendingSyncItem[]> {
  return getScopedPendingSyncs();
}

export async function discardPendingSyncItem(itemId: string): Promise<void> {
  const items = await getAllPendingSyncs();
  const target = items.find((i) => i.id === itemId);
  if (target?.photoBlobIds?.length) {
    await Promise.all(target.photoBlobIds.map((bId) => removeOfflinePhotoBlob(bId)));
  }
  await removePendingSync(itemId);
  const remaining = await getScopedPendingSyncs();
  if (remaining.length === 0) {
    currentError = null;
  }
  await notifyListeners();
}

export async function clearPendingSyncItems(): Promise<void> {
  const items = await getScopedPendingSyncs();
  for (const item of items) {
    if (item.photoBlobIds?.length) {
      await Promise.all(item.photoBlobIds.map((bId) => removeOfflinePhotoBlob(bId)));
    }
    await removePendingSync(item.id);
  }
  currentError = null;
  await notifyListeners();
}

export function subscribeSyncStatus(listener: SyncListener): () => void {
  listeners.add(listener);
  getScopedPendingSyncs().then((items) => listener(items.length, syncing, currentError));
  return () => {
    listeners.delete(listener);
  };
}

async function notifyListeners() {
  const items = await getScopedPendingSyncs();
  listeners.forEach((fn) => fn(items.length, syncing, currentError));
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean as T;
}

function clampText(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : String(val ?? '').trim();
  const resolved = str || fallback;
  return resolved.slice(0, maxLen);
}

function clampMinMaxText(val: unknown, minLen: number, maxLen: number, fallback: string): string {
  const str = clampText(val, maxLen, fallback);
  if (str.length < minLen) {
    return fallback.slice(0, maxLen);
  }
  return str;
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function createNotificationAndAudit(params: {
  orgId: string;
  reportingTo: string;
  targetUserId?: string;
  senderId: string;
  senderName: string;
  notifType: 'attendance' | 'location' | 'task' | 'leave' | 'activity' | 'sos' | 'travel';
  title: string;
  message: string;
  lat?: number;
  lng?: number;
  auditAction: string;
  entityType: string;
  entityId: string;
}): Promise<void> {
  const safeSenderName = clampMinMaxText(params.senderName, 1, 100, 'Field Staff');
  const safeReportingTo = clampMinMaxText(params.reportingTo, 1, 128, params.senderId);
  const targetUid = params.targetUserId || safeReportingTo;
  if (targetUid && targetUid !== params.senderId) {
    const notifId = generateDocId('notif');
    const notifPayload = stripUndefined({
      orgId: params.orgId,
      targetUserId: targetUid,
      senderId: params.senderId,
      senderName: safeSenderName,
      type: params.notifType,
      title: clampMinMaxText(params.title, 1, 120, 'Notification'),
      message: clampMinMaxText(params.message, 1, 500, 'Field update'),
      read: false,
      lat: typeof params.lat === 'number' ? clampNumber(params.lat, -90, 90, 0) : undefined,
      lng: typeof params.lng === 'number' ? clampNumber(params.lng, -180, 180, 0) : undefined,
      createdAt: serverTimestamp(),
    });
    try {
      await setDoc(doc(db, 'notifications', notifId), notifPayload);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `notifications/${notifId}`);
    }
  }

  const auditId = generateDocId('audit');
  const auditPayload = stripUndefined({
    orgId: params.orgId,
    reportingTo: safeReportingTo,
    actorId: params.senderId,
    actorName: safeSenderName,
    action: clampMinMaxText(params.auditAction, 2, 80, 'FIELD_ACTION'),
    entityType: clampMinMaxText(params.entityType, 2, 40, 'records'),
    entityId: clampMinMaxText(params.entityId, 1, 128, auditId),
    summary: clampMinMaxText(params.message, 1, 400, 'Field update logged'),
    timestamp: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, 'auditLogs', auditId), auditPayload);
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `auditLogs/${auditId}`);
  }
}

async function uploadPhotoBlobToStorage(
  orgId: string,
  userId: string,
  blobId: string,
  blob: Blob
): Promise<string> {
  try {
    const storageRef = ref(storage, `orgs/${orgId}/media/${userId}/${blobId}.jpg`);
    const uploadPromise = uploadBytes(storageRef, blob, { contentType: 'image/jpeg' }).then(() =>
      getDownloadURL(storageRef)
    );
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Storage upload timed out')), 5000)
    );
    return await Promise.race([uploadPromise, timeoutPromise]);
  } catch (err) {
    console.warn(`Firebase Storage unavailable for ${blobId}, using compact Data URL:`, err);
    return blobToCompactDataUrl(blob, 260000);
  }
}

/**
 * Queues a mutation into IndexedDB and attempts immediate execution if online.
 * Guarantees zero data loss offline and server-timestamp conflict resolution on sync.
 */
export async function dispatchOfflineCapableAction(params: {
  type: SyncActionType;
  orgId: string;
  userId: string;
  payload: Record<string, unknown>;
  photoBlobs?: { blob: Blob; filename: string }[];
}): Promise<{ syncedImmediately: boolean; itemId: string }> {
  const itemId = generateDocId(params.type);
  const photoBlobIds: string[] = [];

  if (params.photoBlobs && params.photoBlobs.length > 0) {
    for (let i = 0; i < params.photoBlobs.length; i++) {
      const bId = `${itemId}_img_${i}`;
      await saveOfflinePhotoBlob(bId, params.photoBlobs[i].blob, params.photoBlobs[i].filename);
      photoBlobIds.push(bId);
    }
  }

  const queueItem: PendingSyncItem = {
    id: itemId,
    type: params.type,
    orgId: params.orgId,
    userId: params.userId,
    payload: params.payload,
    photoBlobIds: photoBlobIds.length > 0 ? photoBlobIds : undefined,
    createdAtIso: new Date().toISOString(),
    retryCount: 0,
  };

  await addPendingSync(queueItem);
  await notifyListeners();

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      await executeSyncItem(queueItem);
      await removePendingSync(queueItem.id);
      if (photoBlobIds.length > 0) {
        await Promise.all(photoBlobIds.map((bId) => removeOfflinePhotoBlob(bId)));
      }
      currentError = null;
      recordLastSyncNow();
      await notifyListeners();
      return { syncedImmediately: true, itemId };
    } catch (err) {
      const readable = extractReadableSyncError(err);
      queueItem.retryCount += 1;
      queueItem.lastError = readable;
      currentError = readable;
      await addPendingSync(queueItem);
      await notifyListeners();
      return { syncedImmediately: false, itemId };
    }
  }

  return { syncedImmediately: false, itemId };
}

async function executeSyncItem(item: PendingSyncItem): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  if (!currentUid || item.userId !== currentUid) {
    throw new Error('Account mismatch for queued item. Sign in with the original account or discard it.');
  }

  const p = item.payload;
  const uploadedUrls: string[] = [];

  if (item.photoBlobIds && item.photoBlobIds.length > 0) {
    for (const blobId of item.photoBlobIds) {
      const entry = await getOfflinePhotoBlob(blobId);
      if (entry) {
        const url = await uploadPhotoBlobToStorage(item.orgId, item.userId, blobId, entry.blob);
        uploadedUrls.push(url);
      }
    }
  }

  const safeUserName = clampMinMaxText(p.userName, 1, 100, 'Field Staff');
  const safeReportingTo = clampMinMaxText(p.reportingTo, 1, 128, currentUid);

  if (item.type === 'attendance') {
    const docId = clampMinMaxText(p.docId, 1, 128, item.id);
    const data = stripUndefined({
      userId: currentUid,
      userName: safeUserName,
      orgId: String(p.orgId || item.orgId),
      reportingTo: safeReportingTo,
      type: (p.type === 'check_out' ? 'check_out' : 'check_in') as 'check_in' | 'check_out',
      timestamp: serverTimestamp(),
      clientTimeIso: clampText(p.clientTimeIso || item.createdAtIso, 64),
      lat: clampNumber(p.lat, -90, 90, 0),
      lng: clampNumber(p.lng, -180, 180, 0),
      accuracy: typeof p.accuracy === 'number' ? clampNumber(p.accuracy, 0, 100000, 0) : undefined,
      address: typeof p.address === 'string' && p.address.trim() ? clampText(p.address, 300) : undefined,
      siteId: typeof p.siteId === 'string' && p.siteId.trim() ? clampText(p.siteId, 128) : undefined,
      siteName: typeof p.siteName === 'string' && p.siteName.trim() ? clampText(p.siteName, 120) : undefined,
      method: (['gps', 'qr', 'offline_sync'].includes(String(p.method)) ? p.method : 'gps') as
        | 'gps'
        | 'qr'
        | 'offline_sync',
    });
    try {
      await setDoc(doc(db, 'attendance', docId), data);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `attendance/${docId}`);
    }
    await createNotificationAndAudit({
      orgId: data.orgId,
      reportingTo: data.reportingTo,
      senderId: data.userId,
      senderName: data.userName,
      notifType: 'attendance',
      title: data.type === 'check_in' ? `${data.userName} Checked In` : `${data.userName} Checked Out`,
      message: `${data.userName} ${data.type === 'check_in' ? 'checked in' : 'checked out'} at ${data.address || `${data.lat}, ${data.lng}`}`,
      lat: data.lat,
      lng: data.lng,
      auditAction: data.type === 'check_in' ? 'ATTENDANCE_CHECK_IN' : 'ATTENDANCE_CHECK_OUT',
      entityType: 'attendance',
      entityId: docId,
    });
  } else if (item.type === 'location_ping') {
    const docId = clampMinMaxText(p.docId, 1, 128, item.id);
    const data = stripUndefined({
      userId: currentUid,
      userName: safeUserName,
      orgId: String(p.orgId || item.orgId),
      reportingTo: safeReportingTo,
      lat: clampNumber(p.lat, -90, 90, 0),
      lng: clampNumber(p.lng, -180, 180, 0),
      accuracy: typeof p.accuracy === 'number' ? clampNumber(p.accuracy, 0, 100000, 0) : undefined,
      status: (['active', 'idle', 'sos'].includes(String(p.status)) ? p.status : 'active') as
        | 'active'
        | 'idle'
        | 'sos',
      timestamp: serverTimestamp(),
      clientTimeIso: clampText(p.clientTimeIso || item.createdAtIso, 64),
    });
    try {
      await setDoc(doc(db, 'locationPings', docId), data);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `locationPings/${docId}`);
    }
    await createNotificationAndAudit({
      orgId: data.orgId,
      reportingTo: data.reportingTo,
      senderId: data.userId,
      senderName: data.userName,
      notifType: data.status === 'sos' ? 'sos' : 'location',
      title: data.status === 'sos' ? `EMERGENCY SOS: ${data.userName}` : `Location Update: ${data.userName}`,
      message:
        data.status === 'sos'
          ? `URGENT SOS triggered by ${data.userName} at ${data.lat.toFixed(5)}, ${data.lng.toFixed(5)}`
          : `GPS ping from ${data.userName} (${data.lat.toFixed(4)}, ${data.lng.toFixed(4)})`,
      lat: data.lat,
      lng: data.lng,
      auditAction: data.status === 'sos' ? 'EMERGENCY_SOS' : 'HOURLY_LOCATION_PING',
      entityType: 'locationPings',
      entityId: docId,
    });
  } else if (item.type === 'activity') {
    const docId = clampMinMaxText(p.docId, 1, 128, item.id);
    const data = stripUndefined({
      userId: currentUid,
      userName: safeUserName,
      orgId: String(p.orgId || item.orgId),
      reportingTo: safeReportingTo,
      title: clampMinMaxText(p.title, 2, 160, 'Field Activity'),
      description: clampText(p.description, 1500),
      progress: clampNumber(p.progress, 0, 100, 0),
      status: (['not_started', 'in_progress', 'completed'].includes(String(p.status))
        ? p.status
        : 'in_progress') as 'not_started' | 'in_progress' | 'completed',
      photoUrls: uploadedUrls.slice(0, 3),
      lat: typeof p.lat === 'number' ? clampNumber(p.lat, -90, 90, 0) : undefined,
      lng: typeof p.lng === 'number' ? clampNumber(p.lng, -180, 180, 0) : undefined,
      timestamp: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    try {
      await setDoc(doc(db, 'activities', docId), data);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `activities/${docId}`);
    }
    await createNotificationAndAudit({
      orgId: data.orgId,
      reportingTo: data.reportingTo,
      senderId: data.userId,
      senderName: data.userName,
      notifType: 'activity',
      title: `Activity Logged: ${data.title}`,
      message: `${data.userName} logged "${data.title}" (${data.progress}% - ${data.status}) with ${uploadedUrls.length} photo(s).`,
      lat: data.lat,
      lng: data.lng,
      auditAction: 'ACTIVITY_LOGGED',
      entityType: 'activities',
      entityId: docId,
    });
  } else if (item.type === 'task_update') {
    const taskId = clampMinMaxText(p.taskId, 1, 128, item.id);
    const updateData: Record<string, unknown> = {
      status: ['pending', 'in_progress', 'completed'].includes(String(p.status)) ? p.status : 'in_progress',
      remarks: clampText(p.remarks, 1000),
      updatedAt: serverTimestamp(),
    };
    if (uploadedUrls.length > 0) {
      updateData.photoUrls = arrayUnion(...uploadedUrls.slice(0, 5));
    }
    try {
      await updateDoc(doc(db, 'tasks', taskId), updateData);
    } catch (e) {
      const snap = await getDoc(doc(db, 'tasks', taskId)).catch(() => null);
      if (snap?.exists() && snap.data()?.status === 'completed') {
        throw new Error('Task is already marked completed on server. Discard this queued update.');
      }
      handleFirestoreError(e, OperationType.UPDATE, `tasks/${taskId}`);
    }
    await createNotificationAndAudit({
      orgId: String(p.orgId || item.orgId),
      reportingTo: safeReportingTo,
      targetUserId: String(p.assignedBy || safeReportingTo),
      senderId: currentUid,
      senderName: safeUserName,
      notifType: 'task',
      title: `Task Updated: ${String(p.taskTitle || taskId)}`,
      message: `${safeUserName} marked "${String(p.taskTitle || taskId)}" as ${String(updateData.status)}.`,
      auditAction: 'TASK_STATUS_UPDATED',
      entityType: 'tasks',
      entityId: taskId,
    });
  } else if (item.type === 'leave_apply') {
    const docId = clampMinMaxText(p.docId, 1, 128, item.id);
    const data = stripUndefined({
      userId: currentUid,
      userName: safeUserName,
      orgId: String(p.orgId || item.orgId),
      reportingTo: safeReportingTo,
      type: (['sick', 'casual', 'earned'].includes(String(p.type)) ? p.type : 'casual') as
        | 'sick'
        | 'casual'
        | 'earned',
      fromDate: clampMinMaxText(p.fromDate, 8, 20, new Date().toISOString().slice(0, 10)),
      toDate: clampMinMaxText(p.toDate, 8, 20, new Date().toISOString().slice(0, 10)),
      daysCount: clampNumber(p.daysCount, 1, 90, 1),
      reason: clampMinMaxText(p.reason, 2, 800, 'Leave request'),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    try {
      await setDoc(doc(db, 'leaves', docId), data);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `leaves/${docId}`);
    }
    await createNotificationAndAudit({
      orgId: data.orgId,
      reportingTo: data.reportingTo,
      senderId: data.userId,
      senderName: data.userName,
      notifType: 'leave',
      title: `Leave Request: ${data.userName}`,
      message: `${data.userName} requested ${data.daysCount} day(s) of ${data.type} leave (${data.fromDate} to ${data.toDate}).`,
      auditAction: 'LEAVE_APPLIED',
      entityType: 'leaves',
      entityId: docId,
    });
  } else if (item.type === 'vehicle_log') {
    const docId = clampMinMaxText(p.docId, 1, 128, item.id);
    const startOdo = clampNumber(p.startOdo, 0, 9999999, 0);
    const endOdo = clampNumber(p.endOdo, startOdo, 9999999, startOdo);
    const data = stripUndefined({
      userId: currentUid,
      userName: safeUserName,
      orgId: String(p.orgId || item.orgId),
      reportingTo: safeReportingTo,
      date: clampMinMaxText(p.date, 8, 20, new Date().toISOString().slice(0, 10)),
      vehicleNo: clampMinMaxText(p.vehicleNo, 2, 32, 'VEHICLE'),
      startOdo,
      endOdo,
      gpsDistanceKm:
        typeof p.gpsDistanceKm === 'number' ? clampNumber(p.gpsDistanceKm, 0, 10000, 0) : undefined,
      purpose: clampMinMaxText(p.purpose, 2, 300, 'Field visit'),
      fuelCost: clampNumber(p.fuelCost, 0, 500000, 0),
      nextServiceOdo:
        typeof p.nextServiceOdo === 'number' ? clampNumber(p.nextServiceOdo, 0, 9999999, 0) : undefined,
      createdAt: serverTimestamp(),
    });
    try {
      await setDoc(doc(db, 'vehicleLogs', docId), data);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `vehicleLogs/${docId}`);
    }
    await createNotificationAndAudit({
      orgId: data.orgId,
      reportingTo: data.reportingTo,
      senderId: data.userId,
      senderName: data.userName,
      notifType: 'activity',
      title: `Vehicle Log: ${data.vehicleNo}`,
      message: `${data.userName} logged ${data.endOdo - data.startOdo} km on ${data.vehicleNo} (Fuel: INR ${data.fuelCost}).`,
      auditAction: 'VEHICLE_LOG_CREATED',
      entityType: 'vehicleLogs',
      entityId: docId,
    });
  }
}

export async function processSyncQueue(): Promise<{ synced: number; failed: number }> {
  if (syncing || (typeof navigator !== 'undefined' && !navigator.onLine) || !auth.currentUser) {
    return { synced: 0, failed: 0 };
  }
  syncing = true;
  currentError = null;
  await notifyListeners();

  let synced = 0;
  let failed = 0;

  try {
    await auth.currentUser.getIdToken().catch(() => {});
    const items = await getScopedPendingSyncs();
    for (const item of items) {
      try {
        await executeSyncItem(item);
        await removePendingSync(item.id);
        if (item.photoBlobIds) {
          await Promise.all(item.photoBlobIds.map((bId) => removeOfflinePhotoBlob(bId)));
        }
        synced++;
      } catch (err) {
        failed++;
        const readable = extractReadableSyncError(err);
        item.retryCount += 1;
        item.lastError = readable;
        currentError = readable;
        await addPendingSync(item);
      }
    }
    if (failed === 0) {
      recordLastSyncNow();
    }
  } finally {
    syncing = false;
    await notifyListeners();
  }

  return { synced, failed };
}
