import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { detectInAppBrowser, signInWithGoogleSmart } from '../lib/authHelpers.ts';
import { acceptCalendarAccessToken } from '../lib/googleCalendar.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface AuthGateProps {
  initialError?: string | null;
}

export const AuthGate: React.FC<AuthGateProps> = ({ initialError = null }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const inAppBrowser = useMemo(() => detectInAppBrowser(), []);

  const handleCopyCurrentUrl = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof window !== 'undefined') {
        await navigator.clipboard.writeText(window.location.href);
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 2500);
      }
    } catch {
      // Clipboard unavailable in restricted webview
    }
  };

  const handleGoogleSignIn = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const outcome = await signInWithGoogleSmart();
      if (outcome.mode === 'popup' && outcome.credential) {
        void acceptCalendarAccessToken(outcome.accessToken, outcome.credential.user.email);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          `"${host}" is not authorized for Google Sign-In in Firebase yet. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains (and add "${window.location.origin}" to Authorized JavaScript origins in Google Cloud OAuth settings).`
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Sign-in popup was closed before completing. Click Continue with Google to try again.');
      } else if (code === 'auth/popup-blocked') {
        setError('Your browser blocked the sign-in popup. Please allow popups for this site and try again.');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to complete sign-in.';
        setError(msg.replace(/^Firebase:\s*/i, ''));
      }
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-6 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div className="w-10 h-10 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] flex items-center justify-center">
            <div className="flex items-end gap-[3px] h-4" aria-hidden="true">
              <span className="w-[3.5px] h-2.5 rounded-full bg-[var(--accent-primary)]" />
              <span className="w-[3.5px] h-4 rounded-full bg-[var(--accent-sky)]" />
              <span className="w-[3.5px] h-3 rounded-full bg-[var(--accent-primary)] opacity-70" />
            </div>
          </div>
          <span className="text-lg font-bold tracking-tight">MyReminder</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton compact showGuideFallback />
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 lg:py-16 grid lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <h1
            className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--text-primary)] leading-[1.15] max-w-2xl"
            style={{ textWrap: 'balance' }}
          >
            Never miss an insurance renewal, EMI, utility bill, or personal commitment.
          </h1>
          <p className="text-base text-[var(--text-secondary)] leading-relaxed max-w-xl">
            MyReminder organizes your planned timeline, recurring payments, and everyday tasks in one calm
            workspace—automatically syncing every reminder to your Google Calendar with 7-day countdown alerts.
          </p>

          <div className="pt-4 grid sm:grid-cols-3 gap-6 border-t border-[var(--border-subtle)]">
            <div className="pt-3 space-y-1.5">
              <div className="flex items-center gap-2 text-[var(--accent-primary)]">
                <BellRing className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span className="text-sm font-semibold text-[var(--text-primary)]">Google Calendar Sync</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Every task and payment is automatically synced to Google Calendar with 7, 5, 3, and 1-day alerts.
              </p>
            </div>
            <div className="pt-3 space-y-1.5">
              <div className="flex items-center gap-2 text-[var(--accent-sky)]">
                <Smartphone className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span className="text-sm font-semibold text-[var(--text-primary)]">Cross-Device PWA</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Install on Android, iPhone, Windows, or macOS with offline-first queueing and cloud sync.
              </p>
            </div>
            <div className="pt-3 space-y-1.5">
              <div className="flex items-center gap-2 text-[var(--accent-emerald)]">
                <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span className="text-sm font-semibold text-[var(--text-primary)]">Private Ledger</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Your reminders and payment records are strictly scoped to your authenticated Google account.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="surface-card p-7 sm:p-8">
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">
              Sign in to your workspace
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Sign in with Google to sync reminders, recurring payments, and automatically create events on
              your Google Calendar.
            </p>

            {inAppBrowser.isInApp && (
              <div
                role="alert"
                className="mt-4 rounded-2xl border border-[var(--accent-amber-border)] bg-[var(--accent-amber-soft)] p-3.5 text-xs text-[var(--accent-amber-text)] space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                  <div>
                    <p className="font-semibold">Open in Chrome or Safari to sign in</p>
                    <p className="mt-1 opacity-90 leading-relaxed">
                      Google blocks sign-in inside the {inAppBrowser.appName || 'in-app'} browser. Tap the
                      menu icon and choose &ldquo;Open in Chrome&rdquo; or &ldquo;Open in Safari&rdquo;.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCurrentUrl}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-amber-border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{copiedUrl ? 'Link copied — paste in Chrome/Safari' : 'Copy app link'}</span>
                </button>
              </div>
            )}

            {(error || initialError) && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-[var(--accent-rose-border)] bg-[var(--accent-rose-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--accent-rose-text)]"
              >
                {error || initialError}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading || inAppBrowser.isInApp}
              className="mt-6 w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-2xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(91,91,240,0.28)] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.24-.92 2.29-1.97 3v2.49h3.19c1.87-1.72 2.95-4.26 2.95-7.25 0-.4-.04-.79-.1-1.16z"
                />
                <path
                  fill="currentColor"
                  d="M12.17 22c2.66 0 4.9-.88 6.53-2.39l-3.19-2.49c-.88.59-2.01.94-3.34.94-2.57 0-4.75-1.74-5.53-4.08H3.35v2.56C4.97 19.77 8.31 22 12.17 22z"
                />
                <path
                  fill="currentColor"
                  d="M6.64 13.98a5.83 5.83 0 0 1 0-3.96V7.46H3.35a9.98 9.98 0 0 0 0 9.08l3.29-2.56z"
                />
                <path
                  fill="currentColor"
                  d="M12.17 5.94c1.45 0 2.75.5 3.77 1.48l2.83-2.83C17.06 2.99 14.83 2 12.17 2 8.31 2 4.97 4.23 3.35 7.46l3.29 2.56c.78-2.34 2.96-4.08 5.53-4.08z"
                />
              </svg>
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
            </button>

            <div className="mt-6 pt-5 border-t border-[var(--border-subtle)] space-y-2.5 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="w-3.5 h-3.5 text-[var(--accent-emerald)] shrink-0"
                  strokeWidth={1.75}
                />
                <span>Requests Google Calendar access so reminders appear automatically on your calendar</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="w-3.5 h-3.5 text-[var(--accent-emerald)] shrink-0"
                  strokeWidth={1.75}
                />
                <span>Default currency INR (₹) &amp; Asia/Kolkata timezone (customizable anytime)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="w-3.5 h-3.5 text-[var(--accent-emerald)] shrink-0"
                  strokeWidth={1.75}
                />
                <span>No banking credentials, card numbers, or OTPs are ever stored</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
