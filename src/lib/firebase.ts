import { getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getMessaging, getToken, isSupported, onMessage, MessagePayload } from 'firebase/messaging';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const firestoreDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
export const db = firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 4000;
storage.maxOperationRetryTime = 4000;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore client is offline — operating in local IndexedDB sync mode.');
    }
  }
}

testFirestoreConnection();

export async function requestPushToken(): Promise<string | null> {
  try {
    const supported = await isSupported();
    if (!supported || typeof Notification === 'undefined') {
      return null;
    }
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return null;
    }
    const messaging = getMessaging(app);
    const swReg = await navigator.serviceWorker?.register('/firebase-messaging-sw.js').catch(() => undefined);
    const token = await getToken(messaging, {
      serviceWorkerRegistration: swReg,
    }).catch(() => null);
    return token || `web-notif-${crypto.randomUUID()}`;
  } catch {
    return null;
  }
}

export async function subscribeForegroundMessages(
  callback: (payload: MessagePayload) => void
): Promise<() => void> {
  try {
    const supported = await isSupported();
    if (!supported) return () => {};
    const messaging = getMessaging(app);
    return onMessage(messaging, callback);
  } catch {
    return () => {};
  }
}

export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;
export const STAFF_SYNTHETIC_DOMAIN = 'staff.sevafield.app';

export function normalizeStaffLoginEmail(identifier: string): string {
  const trimmed = identifier.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  const handle = trimmed.replace(/[^a-z0-9._-]/g, '');
  return handle ? `${handle}@${STAFF_SYNTHETIC_DOMAIN}` : '';
}

export function formatStaffLoginDisplay(emailOrId?: string | null): string {
  if (!emailOrId) return '';
  const trimmed = emailOrId.trim();
  const suffix = `@${STAFF_SYNTHETIC_DOMAIN}`;
  if (trimmed.toLowerCase().endsWith(suffix)) {
    return trimmed.slice(0, -suffix.length);
  }
  return trimmed;
}

export function generateEasyStaffPassword(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `seva${digits}`;
}

export function encodeEmailInviteId(email: string): string {
  const normalized = email.trim().toLowerCase();
  const bytes = new TextEncoder().encode(normalized);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function provisionUserAccount(params: {
  email: string;
  password: string;
  displayName: string;
}): Promise<{ uid: string; email: string }> {
  const cleanEmail = normalizeStaffLoginEmail(params.email);
  const displayId = formatStaffLoginDisplay(cleanEmail);
  if (!cleanEmail || !cleanEmail.includes('@') || params.password.length < 6) {
    throw new Error('Valid Login ID (Email, Mobile No., or Staff ID) and Password (min 6 characters) are required.');
  }

  const secondaryApp =
    getApps().find((a) => a.name === 'seva-account-provisioner') ||
    initializeApp(firebaseConfig, 'seva-account-provisioner');
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, params.password);
    if (params.displayName.trim()) {
      await updateProfile(cred.user, { displayName: params.displayName.trim() }).catch(() => {});
    }
    const uid = cred.user.uid;
    await firebaseSignOut(secondaryAuth).catch(() => {});
    return { uid, email: cleanEmail };
  } catch (err) {
    await firebaseSignOut(secondaryAuth).catch(() => {});
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      throw new Error(
        `"${displayId}" is already registered. If this staff member does not know their email password, enter their Mobile Number or a Staff ID (e.g. 9876543210 or sunita01) instead and set a new Admin password.`
      );
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is disabled in Firebase Console. Enable it under Authentication -> Sign-in method -> Email/Password.'
      );
    }
    if (code === 'auth/weak-password') {
      throw new Error('Password is too weak. Use at least 6 characters.');
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Invalid Login ID format. Use letters, numbers, mobile number, or a valid email.');
    }
    throw err instanceof Error ? err : new Error('Failed to create user login credentials.');
  }
}

const CUSTOM_PUBLIC_ORIGIN_KEY = 'seva_custom_public_origin';

export function isDevPreviewHostname(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.startsWith('ais-dev-');
}

export function getDefaultSharedOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    const url = new URL(window.location.href);
    if (url.hostname.startsWith('ais-dev-')) {
      url.hostname = url.hostname.replace(/^ais-dev-/, 'ais-pre-');
    }
    return url.origin;
  } catch {
    return window.location.origin;
  }
}

export function getCustomPublicOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (localStorage.getItem(CUSTOM_PUBLIC_ORIGIN_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setCustomPublicOrigin(originUrl: string): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = originUrl.trim().replace(/\/+$/, '');
    if (!cleaned) {
      localStorage.removeItem(CUSTOM_PUBLIC_ORIGIN_KEY);
      return;
    }
    const parsed = new URL(cleaned.startsWith('http') ? cleaned : `https://${cleaned}`);
    localStorage.setItem(CUSTOM_PUBLIC_ORIGIN_KEY, parsed.origin);
  } catch {
    // ignore malformed URL
  }
}

export function getPublicAppOrigin(): string {
  if (typeof window === 'undefined') return '';
  const custom = getCustomPublicOrigin();
  if (custom) return custom;
  return getDefaultSharedOrigin();
}

export { firebaseConfig };
