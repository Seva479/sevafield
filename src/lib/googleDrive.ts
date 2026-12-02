import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth as primaryAuth } from './firebase';
import driveFirebaseConfig from '../../firebase-drive-config.json';

/**
 * Least-privilege Google Drive scope: only accesses folders and files
 * created or opened by SEVA FIELD in the Admin's own Google Drive.
 */
export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
] as const;

export interface DriveSession {
  accessToken: string;
  email: string;
  connectedAt: number;
}

export interface DriveFolderInfo {
  id: string;
  name: string;
  webViewLink: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  webContentLink?: string;
}

const DRIVE_APP_NAME = 'seva-google-drive-oauth';

function getDriveAuth() {
  const existing = getApps().find((a) => a.name === DRIVE_APP_NAME);
  const driveApp = existing || initializeApp(driveFirebaseConfig, DRIVE_APP_NAME);
  return getAuth(driveApp);
}

// Strictly in-memory token cache (NEVER persisted to localStorage or sessionStorage)
let cachedDriveSession: DriveSession | null = null;
const sessionListeners = new Set<(session: DriveSession | null) => void>();

function notifyListeners() {
  sessionListeners.forEach((fn) => fn(cachedDriveSession));
}

// Automatically clear in-memory Drive token when primary SEVA FIELD user signs out
onAuthStateChanged(primaryAuth, (user) => {
  if (!user && cachedDriveSession) {
    cachedDriveSession = null;
    notifyListeners();
    void firebaseSignOut(getDriveAuth()).catch(() => {});
  }
});

export function getDriveSession(): DriveSession | null {
  return cachedDriveSession;
}

export function subscribeDriveSession(
  listener: (session: DriveSession | null) => void
): () => void {
  sessionListeners.add(listener);
  listener(cachedDriveSession);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function disconnectGoogleDrive(): void {
  cachedDriveSession = null;
  notifyListeners();
  void firebaseSignOut(getDriveAuth()).catch(() => {});
}

function buildDriveProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  GOOGLE_DRIVE_SCOPES.forEach((scope) => provider.addScope(scope));
  provider.setCustomParameters({
    prompt: 'consent select_account',
  });
  return provider;
}

/**
 * Connects any NGO Admin's Google Drive via isolated OAuth popup
 * without disturbing their active SEVA FIELD Firestore login session.
 */
export async function connectGoogleDrive(): Promise<DriveSession> {
  const provider = buildDriveProvider();
  const driveAuth = getDriveAuth();

  try {
    const result = await signInWithPopup(driveAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    const email = result.user.email || 'Connected Google Account';

    if (!accessToken) {
      throw new Error('Google Drive access permission was not granted. Please try again.');
    }

    cachedDriveSession = {
      accessToken,
      email,
      connectedAt: Date.now(),
    };
    notifyListeners();
    return cachedDriveSession;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google Drive sign-in popup was closed before completing.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Browser blocked the Google sign-in popup. Please allow popups and try again.');
    }
    throw err instanceof Error ? err : new Error('Failed to connect Google Drive.');
  }
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const session = cachedDriveSession;
  if (!session?.accessToken) {
    throw new Error('Google Drive is not connected. Please connect your Google account first.');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${session.accessToken}`);

  const response = await fetch(url, { ...init, headers });

  if (response.status === 401) {
    cachedDriveSession = null;
    notifyListeners();
    throw new Error('Google Drive session expired. Please reconnect your Google account.');
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = errJson.error.message;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(`Google Drive error: ${detail}`);
  }

  return response;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function getOrgDriveFolderName(orgName: string, orgCode: string): string {
  const cleanName = orgName.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim() || 'NGO';
  return `SEVA FIELD - ${cleanName} (${orgCode})`;
}

/**
 * Finds or creates the dedicated folder for this NGO inside the Admin's Google Drive.
 */
export async function ensureOrgDriveFolder(
  orgName: string,
  orgCode: string
): Promise<DriveFolderInfo> {
  const folderName = getOrgDriveFolderName(orgName, orgCode);
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQueryValue(
    folderName
  )}' and trashed = false`;

  const listUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,webViewLink)&pageSize=5&spaces=drive`;

  const listRes = await driveFetch(listUrl);
  const listData = (await listRes.json()) as { files?: DriveFolderInfo[] };

  if (listData.files && listData.files.length > 0) {
    const existing = listData.files[0];
    return {
      id: existing.id,
      name: existing.name,
      webViewLink:
        existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createRes = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );

  const created = (await createRes.json()) as DriveFolderInfo;
  return {
    id: created.id,
    name: created.name,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

/**
 * Lists all backup/report files inside the NGO's Google Drive folder.
 */
export async function listOrgDriveFiles(folderId: string): Promise<DriveFileItem[]> {
  const q = `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&orderBy=modifiedTime desc&pageSize=50&fields=files(id,name,mimeType,size,modifiedTime,webViewLink,webContentLink)`;

  const res = await driveFetch(url);
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files || [];
}

/**
 * Uploads any report or backup Blob directly into the NGO's Google Drive folder
 * using Google Drive v3 multipart upload.
 */
export async function uploadBlobToDrive(params: {
  folderId: string;
  fileName: string;
  blob: Blob;
  mimeType?: string;
}): Promise<DriveFileItem> {
  const contentType = params.mimeType || params.blob.type || 'application/octet-stream';
  const metadata = {
    name: params.fileName,
    parents: [params.folderId],
    mimeType: contentType,
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
  );
  form.append('file', params.blob, params.fileName);

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink,webContentLink',
    {
      method: 'POST',
      body: form,
    }
  );

  return (await res.json()) as DriveFileItem;
}

/**
 * Permanently deletes an app-created backup file from the Admin's Google Drive.
 * Callers MUST present an explicit user confirmation modal before invoking this.
 */
export async function deleteDriveFile(fileId: string): Promise<void> {
  await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export function formatDriveFileSize(sizeStr?: string): string {
  const bytes = Number(sizeStr || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
