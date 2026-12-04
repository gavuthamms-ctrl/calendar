import {
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  User,
  UserCredential,
} from 'firebase/auth';
import { auth, googleAuthProvider } from './firebase.ts';

export interface InAppBrowserInfo {
  isInApp: boolean;
  appName: string | null;
}

const IN_APP_PATTERNS: { pattern: RegExp; name: string }[] = [
  { pattern: /Instagram/i, name: 'Instagram' },
  { pattern: /WhatsApp/i, name: 'WhatsApp' },
  { pattern: /FBAN|FBAV|FB_IAB|FBIOS|FB4A/i, name: 'Facebook' },
  { pattern: /LinkedInApp/i, name: 'LinkedIn' },
  { pattern: /\bLine\//i, name: 'LINE' },
  { pattern: /Snapchat/i, name: 'Snapchat' },
  { pattern: /MicroMessenger/i, name: 'WeChat' },
  { pattern: /Twitter/i, name: 'X / Twitter' },
  { pattern: /;\s*wv\)/i, name: 'Android WebView' },
];

/**
 * Detects restricted social/messenger in-app browsers where Google OAuth blocks sign-in
 * (403 disallowed_useragent) or breaks redirect/popup flows.
 */
export function detectInAppBrowser(userAgent?: string): InAppBrowserInfo {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';

  for (const entry of IN_APP_PATTERNS) {
    if (entry.pattern.test(ua)) {
      return { isInApp: true, appName: entry.name };
    }
  }
  return { isInApp: false, appName: null };
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isMobileOrStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) return true;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

/**
 * Determines whether signInWithRedirect should be tried before signInWithPopup.
 * Inside an embedded iframe, Google blocks top-level redirects (X-Frame-Options: DENY),
 * so popup is required there; on mobile browsers & installed standalone PWAs, redirect
 * is more reliable and avoids popup blockers.
 */
export function shouldPreferRedirectAuth(): boolean {
  if (isEmbeddedIframe()) return false;
  return isMobileOrStandalone();
}

export interface SmartSignInResult {
  mode: 'popup' | 'redirect';
  credential?: UserCredential;
  accessToken?: string | null;
}

/**
 * Signs in with Google using signInWithRedirect on mobile/standalone environments
 * and signInWithPopup on desktop/iframe environments, with automatic fallback if
 * a popup is blocked outside an iframe.
 */
export async function signInWithGoogleSmart(options?: {
  forcePopup?: boolean;
  forceRedirect?: boolean;
}): Promise<SmartSignInResult> {
  const inApp = detectInAppBrowser();
  if (inApp.isInApp) {
    throw new Error(
      `Google Sign-In is blocked inside the ${inApp.appName || 'in-app'} browser. Please open this page in Chrome or Safari to continue.`
    );
  }

  const useRedirect =
    options?.forceRedirect === true ||
    (options?.forcePopup !== true && shouldPreferRedirectAuth());

  if (useRedirect) {
    await signInWithRedirect(auth, googleAuthProvider);
    return { mode: 'redirect' };
  }

  try {
    const result = await signInWithPopup(auth, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    return {
      mode: 'popup',
      credential: result,
      accessToken: credential?.accessToken ?? null,
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') &&
      !isEmbeddedIframe() &&
      options?.forcePopup !== true
    ) {
      await signInWithRedirect(auth, googleAuthProvider);
      return { mode: 'redirect' };
    }
    throw err;
  }
}

export interface RedirectSignInOutcome {
  user: User | null;
  accessToken: string | null;
  error: string | null;
}

/**
 * Completes an in-flight Firebase signInWithRedirect / reauthenticateWithRedirect on app load
 * and extracts the Google Calendar OAuth access token for in-memory storage.
 */
export async function consumeRedirectAuthResult(): Promise<RedirectSignInOutcome> {
  try {
    const result = await getRedirectResult(auth);
    if (!result) {
      return { user: null, accessToken: null, error: null };
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    return {
      user: result.user,
      accessToken: credential?.accessToken ?? null,
      error: null,
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return {
        user: null,
        accessToken: null,
        error: `"${host}" is not authorized for Google Sign-In in Firebase yet. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`,
      };
    }
    const message = err instanceof Error ? err.message : 'Unable to complete Google redirect sign-in.';
    return { user: null, accessToken: null, error: message };
  }
}
