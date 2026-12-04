import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Firebase App Check (optional until reCAPTCHA v3 site key is configured for production).
// TODO (Go-Live): Add "recaptchaSiteKey": "<your-recaptcha-v3-site-key>" to firebase-applet-config.json
// and enable App Check enforcement in Firebase Console -> App Check.
const recaptchaSiteKey = (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey;
if (typeof window !== 'undefined' && typeof recaptchaSiteKey === 'string' && recaptchaSiteKey.trim().length > 0) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey.trim()),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // Avoid blocking app startup if App Check cannot initialize in a restricted browser context
  }
}

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('https://www.googleapis.com/auth/calendar.events');
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  code: string;
  userMessage: string;
  operationType: OperationType;
  path: string | null;
  signedIn: boolean;
}

/**
 * Classifies Firestore SDK errors into clear, safe user-facing messages without leaking
 * internal tokens, credentials, or user PII.
 */
export function classifyFirestoreError(error: unknown): { code: string; userMessage: string } {
  const code = (error as { code?: string })?.code ?? 'unknown';
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');

  if (code === 'permission-denied' || /Missing or insufficient permissions/i.test(rawMessage)) {
    return {
      code: 'permission-denied',
      userMessage: 'Permission denied. Please verify your sign-in session and try again.',
    };
  }
  if (code === 'resource-exhausted' || /quota/i.test(rawMessage)) {
    return {
      code: 'resource-exhausted',
      userMessage: 'Cloud storage quota temporarily reached. Please wait a moment and retry.',
    };
  }
  if (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    /client is offline|network|fetch failed/i.test(rawMessage)
  ) {
    return {
      code: 'unavailable',
      userMessage: 'Connection lost while saving. Your changes will sync when back online.',
    };
  }
  if (code === 'unauthenticated') {
    return {
      code: 'unauthenticated',
      userMessage: 'Your sign-in session expired. Please sign in again.',
    };
  }
  if (code === 'not-found') {
    return {
      code: 'not-found',
      userMessage: 'This item was already removed on another device.',
    };
  }
  if (code === 'aborted') {
    return {
      code: 'aborted',
      userMessage: 'Concurrent update detected. Please try that action once more.',
    };
  }

  return {
    code,
    userMessage: 'Unable to complete the cloud operation. Please try again.',
  };
}

/**
 * Detects expected listener permission errors caused by an in-flight sign-out.
 */
export function isSignOutRaceError(error: unknown): boolean {
  if (auth.currentUser !== null) return false;
  const code = (error as { code?: string })?.code ?? '';
  return code === 'permission-denied' || code === 'unauthenticated';
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const { code, userMessage } = classifyFirestoreError(error);
  const errInfo: FirestoreErrorInfo = {
    code,
    userMessage,
    operationType,
    path,
    signedIn: Boolean(auth.currentUser),
  };
  // Never log OAuth tokens or user email/PII
  console.error('Firestore Error:', JSON.stringify(errInfo));
  const err = new Error(userMessage) as Error & { code?: string; info?: FirestoreErrorInfo };
  err.code = code;
  err.info = errInfo;
  throw err;
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
