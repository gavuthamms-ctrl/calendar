# MyReminder — Smart Personal Reminder & Payment Management System

MyReminder is a zero-secret, static Progressive Web App (PWA) for managing monthly payments, renewals, EMIs, utility bills, subscriptions, and everyday personal tasks. Sign in once with Google and every reminder you create is automatically synced to your **Google Calendar** with 7-day countdown reminders — across Android, iPhone, Windows, macOS, and desktop browsers.

---

## Architecture Overview

- **Pure Static SPA (Zero Environment Variables, Zero Secrets)**: Built with React 19, TypeScript, Tailwind CSS v4, Vite 8, and `vite-plugin-pwa`. No backend server, no `.env` files, no SMTP credentials, and no VAPID keys are required.
- **Firebase Auth & Cloud Firestore**: Google Sign-In (`signInWithPopup`) + real-time cross-device sync scoped strictly to `/users/{uid}/...` with hardened `firestore.rules`. Public Firebase web config lives in `firebase-applet-config.json`.
- **Direct Browser-to-Google Calendar Sync**: Calls `https://www.googleapis.com/calendar/v3` directly from the browser using the short-lived Google OAuth access token granted at sign-in (`https://www.googleapis.com/auth/calendar.events`).
- **Token Safety**: Access tokens are kept **strictly in memory** with expiry tracking and cleared immediately on sign-out. They are never written to Firestore, `localStorage`, `sessionStorage`, logs, or JSON backups.
- **7-Day Automatic Countdown Engine**: Generates deduplicated daily countdown notifications (7 days prior through due date + overdue follow-ups) for in-app and browser alerts, while Google Calendar delivers native popup notifications on your phone and desktop even when the app is closed.

---

## How Google Calendar Sync Works

| Action in MyReminder | Effect on Google Calendar |
| --- | --- |
| **Create reminder / task / payment** | Creates a 30-minute timed event on your selected calendar (`primary` by default) using a deterministic event ID (`mr` + lowercase hex of reminder ID). |
| **Edit title, date, time, amount, priority, notes** | Patches the existing Google Calendar event in place (recreates automatically if deleted externally and enabled in Settings). |
| **Postpone (+1 day)** | Moves the event to the new due date. |
| **Mark Completed** | Prefixes the event summary with `✅`, switches color to Graphite (`8`), and clears upcoming popup reminders. If recurring, also creates a new event for the next occurrence. |
| **Reopen Completed** | Removes the `✅` prefix, restores priority color, and re-enables popup reminders. |
| **Delete / Cancel** | Deletes the corresponding event from Google Calendar. |
| **Snooze alert** | Local in-app snooze only — does not move the due date on Google Calendar. |
| **Backup & Restore (.json)** | Strips Google Calendar sync metadata from exports; restored reminders automatically sync to Google Calendar. |

### Native Google Calendar Reminders
When **7-day reminders** and **Google Calendar reminders** are enabled, each pending event includes Google Calendar's maximum 5 native popup overrides:
- **7 days before** (`10080` min)
- **5 days before** (`7200` min)
- **3 days before** (`4320` min)
- **1 day before** (`1440` min)
- **At due time** (`0` min)

---

## Local Development & Verification

```bash
# Install dependencies (plain npm install — no flags required)
npm install

# Run development server (http://localhost:3000)
npm run dev

# Type-check
npm run lint

# Run unit tests (7-day engine + Google Calendar mapping & sync)
npm test

# Production build (outputs static SPA + PWA service worker to dist/)
npm run build

# Preview production build locally
npm run preview
```

---

## One-Time Manual Google Cloud Console Setup (Required for Custom Domains / Production)

Because MyReminder runs with zero server secrets, the Google Cloud / Firebase project only needs standard OAuth web client configuration once:

1. **Enable the Google Calendar API**: In [Google Cloud Console → APIs & Services → Library](https://console.cloud.google.com/apis/library), search for **Google Calendar API** and click **Enable**.
2. **Configure Authorized JavaScript Origins**: In **APIs & Services → Credentials → OAuth 2.0 Client IDs**, open the Web client (`oAuthClientId` in `firebase-applet-config.json`) and add your origins under **Authorized JavaScript origins** (e.g., `http://localhost:3000` and your deployed HTTPS origin) and **Firebase Console → Authentication → Settings → Authorized domains**.
3. **Configure OAuth Consent Screen**: In **Google Auth Platform / OAuth Consent Screen**, include the `https://www.googleapis.com/auth/calendar.events` scope. While the app is in **Testing** mode, add your Google account(s) under **Test users** (publish + verify later if opening publicly).
4. **Deploy Updated Firestore Rules**: Ensure `firestore.rules` (including the Google Calendar sync metadata fields and dedicated update action) is deployed to your Firestore database.

---

## Known Limitations

- **Access Token Expiry (~60 minutes) & Page Reloads**: Because there is no backend storing refresh tokens and access tokens are kept strictly in memory, Google OAuth access tokens expire after ~1 hour or on a full page reload. MyReminder never opens unsolicited background popups; instead, it displays a non-intrusive one-click **Reconnect Google Calendar** banner and flushes any queued changes automatically once reconnected.
- **One-Way Sync (MyReminder → Google Calendar)**: Edits made inside MyReminder always update Google Calendar, whereas manual edits made directly inside Google Calendar are not pulled back into MyReminder.
- **Google Calendar Reminder Cap**: Google Calendar allows up to 5 reminder overrides per event, so the 7-day countdown uses 7d, 5d, 3d, 1d, and at-time overrides (full daily 7→0 countdown logs still run inside MyReminder).
- **Offline Changes**: Reminders edited while offline are queued locally (non-secret reminder IDs only) and automatically synced to Google Calendar once connectivity returns.
