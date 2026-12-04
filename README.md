# MyReminder — Smart Personal Reminder & Payment Management System

MyReminder is an installable Progressive Web Application (PWA) for tracking monthly bills, insurance renewals, EMIs, subscriptions, appointments, and everyday commitments with automatic 7-day daily countdown alerts and real-time cross-device cloud sync.

## Architecture

- **Frontend & PWA**: React 19, TypeScript, Tailwind CSS v4 (Light & Dark themes), `vite-plugin-pwa` (Web App Manifest, Workbox service worker, offline shell, installable on Android, iOS, Windows, and macOS), Chart.js (`react-chartjs-2`), CSV / Excel (`xlsx`) / PDF (`jspdf`) exports.
- **Cloud Database & Auth**: Firebase Authentication (Google Sign-In) + Cloud Firestore with hardened per-user security rules (`firestore.rules`) and real-time `onSnapshot` synchronization across mobile, laptop, and desktop.
- **Backend Server (`server.ts`)**: Express server running on port 3000 with cryptographic Firebase ID token verification (`jose`), sliding-window rate limiting, optional SMTP Email delivery (`nodemailer`), optional Web Push API delivery (`web-push`), and a disk-persisted background 7-day reminder scheduler (`.myreminder-scheduler-state.json`) that survives server restarts without duplicate alerts.

## Environment Variables (Optional Server Channels)

Copy `.env.example` and configure server-side secrets to enable Email and background Web Push delivery:

```env
# Optional SMTP Email Notifications
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-user
SMTP_PASS=your-smtp-password
SMTP_FROM="MyReminder <noreply@example.com>"

# Optional Web Push VAPID Keys (run: npx web-push generate-vapid-keys)
VAPID_PUBLIC_KEY=your-vapid-public-key
VAPID_PRIVATE_KEY=your-vapid-private-key
VAPID_SUBJECT="mailto:admin@example.com"
```

## Platform Notes (PWA & Push Notifications)

- **HTTPS Required**: Production Web Push and Service Worker registration require HTTPS.
- **Android / Desktop (Chrome & Edge)**: Click **Install App** inside MyReminder or use the browser address bar install button.
- **iPhone / iPad (iOS 16.4+)**: Open in Safari &rarr; tap **Share** &rarr; **Add to Home Screen**, then launch from the Home Screen icon before enabling push notifications.
- **Offline Behavior**: Cached UI and local Firestore snapshots remain viewable offline; server-side email and push deliveries pause honestly until connectivity returns.

## Backup & Recovery Strategy

1. Open **Settings &rarr; Backup & Recovery**.
2. Click **Download Full Backup (.json)** to export settings, custom categories, all reminders, and permanent payment history.
3. To restore on any device or account, click **Restore from Backup (.json)** and select your exported file.

## Scripts

- `npm run dev` — Start full-stack Express + Vite development server on port 3000
- `npm run build` — Build production frontend bundle (`dist/`)
- `npm run start` — Serve production Express server + static `dist/`
- `npm run lint` — TypeScript type check (`tsc --noEmit`)
- `npm test` — Run automated Vitest suite (`tests/reminderEngine.test.ts`)
