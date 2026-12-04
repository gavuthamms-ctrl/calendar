# MyReminder — Smart Personal Reminder & Payment Management System

MyReminder is a zero-secret, static Progressive Web App (PWA) for managing monthly payments, renewals, EMIs, utility bills, subscriptions, and everyday personal tasks. Sign in once with Google and every reminder you create is automatically synced to your **Google Calendar** with 7-day countdown reminders — across Android, iPhone, Windows, macOS, and desktop browsers.

---

## Architecture Overview

- **Pure Static SPA (Zero Environment Variables, Zero Secrets)**: Built with React 19, TypeScript (`strict: true`), Tailwind CSS v4, Vite 8, and `vite-plugin-pwa`. No backend server, no `.env` files, no SMTP credentials, and no VAPID keys are required.
- **Firebase Auth & Cloud Firestore**: Smart Google Sign-In (`signInWithRedirect` on mobile/installed PWAs, `signInWithPopup` on desktop/iframes, with automatic in-app browser detection) + real-time cross-device sync scoped strictly to `/users/{uid}/...` with hardened `firestore.rules` and Zod input validation. Public Firebase web config lives in `firebase-applet-config.json`.
- **Direct Browser-to-Google Calendar Sync**: Calls `https://www.googleapis.com/calendar/v3` directly from the browser using the short-lived Google OAuth access token granted at sign-in (`https://www.googleapis.com/auth/calendar.events`).
- **Token Safety**: Access tokens are kept **strictly in memory** with a 5-minute pre-expiry safety margin and cleared immediately on sign-out. They are never written to Firestore, `localStorage`, `sessionStorage`, IndexedDB, logs, or JSON backups.
- **Offline Queue & Conflict Handling**: Pending Google Calendar mutations are persisted as non-secret operation metadata in IndexedDB, collapsed (`create+edit -> create`, `create+delete -> no-op`), and flushed automatically on reconnect or app start. Concurrent reminder edits use monotonic `version` tracking with explicit last-write-wins notices.
- **7-Day Automatic Countdown Engine**: Uses `date-fns` and `date-fns-tz` with per-reminder explicit IANA timezones (default `Asia/Kolkata`) and atomic Firestore transactions to prevent duplicate cross-device notification logs, while Google Calendar delivers native popup notifications on your phone and desktop even when MyReminder is closed.

---

## How Google Calendar Sync Works

| Action in MyReminder | Effect on Google Calendar |
| --- | --- |
| **Create reminder / task / payment** | Creates a 30-minute timed event on your selected calendar (`primary` by default) using a deterministic event ID (`mr` + lowercase hex of reminder ID) with explicit `timeZone`. |
| **Edit title, date, time, amount, priority, notes** | Patches the existing Google Calendar event in place (recreates automatically on 404/410 if enabled in Settings; restores cancelled events or uses versioned IDs on 409 conflicts). |
| **Postpone (+1 day)** | Moves the event to the new due date. |
| **Mark Completed** | Prefixes the event summary with `✅`, switches color to Graphite (`8`), and clears upcoming popup reminders. If recurring, also creates a new event for the next occurrence. |
| **Reopen Completed** | Removes the `✅` prefix, restores priority color, and re-enables popup reminders. |
| **Delete / Cancel** | Deletes the corresponding event from Google Calendar. |
| **Resync all (Settings)** | Idempotently reconciles all Firestore reminders against Google Calendar by event ID, with a live progress bar and cancel button. |
| **Pull changes (Settings)** | Optional incremental check via `events.list` (`syncToken` / `updatedMin`) that surfaces edits or deletions made directly in Google Calendar so you can approve or ignore each one. |
| **Backup & Restore (.json)** | Strips Google Calendar sync metadata from exports; restored reminders sync to Google Calendar in safe throttled batches with progress and cancel controls. |

### Native Google Calendar Reminders
When **7-day reminders** and **Google Calendar reminders** are enabled, each pending event includes Google Calendar's maximum 5 native popup overrides:
- **7 days before** (`10080` min)
- **5 days before** (`7200` min)
- **3 days before** (`4320` min)
- **1 day before** (`1440` min)
- **At due time** (`0` min)

---

## Local Development & Verification

Use **npm** exclusively (`package-lock.json` is the single source of truth):

```bash
# Install dependencies
npm install

# Run development server (http://localhost:3000)
npm run dev

# Strict TypeScript type-check + Firestore rules ESLint check
npm run lint

# Run full unit test suite (7-day engine, date/timezone, Calendar API, IndexedDB queue, Zod validation, rules)
npm test

# Production build (outputs static SPA + PWA service worker + offline fallback to dist/)
npm run build

# Preview production build locally
npm run preview
```

---

## Go-Live Checklist (Production Deployment)

Complete these one-time console checks before serving MyReminder on a production domain:

1. **Enable the Google Calendar API**: In [Google Cloud Console → APIs & Services → Library](https://console.cloud.google.com/apis/library), verify **Google Calendar API** is enabled on project `gen-lang-client-0429900298`.
2. **Authorized JavaScript Origins & Redirect Domains**:
   - In **APIs & Services → Credentials → OAuth 2.0 Client IDs**, open the Web client matching `oAuthClientId` in `firebase-applet-config.json` and add your exact HTTPS production origin under **Authorized JavaScript origins** (and `http://localhost:3000` for local dev).
   - In **Firebase Console → Authentication → Settings → Authorized domains**, add your production domain so `signInWithRedirect` and `signInWithPopup` succeed cleanly.
3. **OAuth Consent Screen & Verification (`calendar.events`)**:
   - In **Google Auth Platform → Audience / Data Access**, confirm the `https://www.googleapis.com/auth/calendar.events` scope is registered.
   - While in **Testing** mode, add authorized user accounts under **Test users** (up to 100 users). Before opening to the public, publish the consent screen and submit Google's sensitive-scope verification for `calendar.events`.
4. **Review & Deploy `firestore.rules`**:
   - Run `npm run lint` to confirm zero security rule violations, and deploy `firestore.rules` to the named Firestore database (`ai-studio-df5a69be-e950-4e71-b94d-b2bc3577a22e`).
   - Run the Firestore rules unit tests against the Firebase Emulator in CI (`firebase emulators:exec "npm test"`).
5. **Enable Firebase App Check (Recommended)**:
   - Register your production domain with Google reCAPTCHA v3 in **Firebase Console → App Check**.
   - Add the public `recaptchaSiteKey` string to `firebase-applet-config.json` (the client automatically activates `ReCaptchaV3Provider` when present) and enforce App Check on Cloud Firestore once all active clients are updated.
6. **PWA & Service Worker Verification**:
   - Confirm HTTPS is active, `/offline.html` loads cleanly when offline, and new deploys trigger the **"New version available — Refresh"** prompt banner without caching Firestore/Auth/Google Calendar API calls.

---

## Known Limitations

- **Access Token Expiry (~60 minutes) & Page Reloads**: Because there is no backend storing refresh tokens and access tokens live strictly in memory (with a 5-minute safety margin), tokens expire after ~55 minutes or on a full page reload. MyReminder never opens unsolicited background popups; instead, it transitions the status badge to **Needs reconnect** and flushes the IndexedDB queue automatically once you click Reconnect.
- **One-Way Automatic Sync (MyReminder → Google Calendar)**: Automatic background sync pushes from MyReminder to Google Calendar. If you edit or delete a MyReminder event directly inside Google Calendar, open **Settings → Pull changes** to review and approve those updates back into MyReminder.
- **In-App Browsers**: Social/messaging in-app browsers (Instagram, WhatsApp, Facebook, LinkedIn) block Google OAuth. MyReminder detects them on the sign-in screen and guides the user to open the URL in Chrome or Safari.
- **Browser Notifications vs Background Alerts**: Browser `Notification` alerts fire while MyReminder is open; background alerts when the app is closed (including iOS) are delivered natively by Google Calendar.
