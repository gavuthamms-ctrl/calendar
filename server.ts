import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import * as webpush from 'web-push';
import firebaseConfig from './firebase-applet-config.json';
import {
  evaluateSevenDayReminder,
  getCurrentTimeInTimezone,
  getTodayInTimezone,
} from './src/lib/reminderEngine.ts';
import type { CurrencyCode, ReminderStatus } from './src/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const SCHEDULER_STATE_PATH = path.resolve(__dirname, '.myreminder-scheduler-state.json');

const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
}

interface SchedulerReminderSnapshot {
  id: string;
  title: string;
  isPayment: boolean;
  amount: number;
  currency: CurrencyCode;
  dueDate: string;
  status: ReminderStatus;
  sevenDayReminderEnabled: boolean;
  notifyEmail: boolean;
  notifyPush: boolean;
}

interface SchedulerUserRecord {
  uid: string;
  email: string;
  timezone: string;
  defaultReminderTime: string;
  sevenDayReminderEnabled: boolean;
  dailyNotificationEnabled: boolean;
  overdueAlertsEnabled: boolean;
  emailNotifications: boolean;
  pushNotifications: boolean;
  reminders: SchedulerReminderSnapshot[];
  pushSubscriptions: { endpoint: string; p256dh: string; authKey: string }[];
  updatedAt: string;
}

interface SchedulerState {
  users: Record<string, SchedulerUserRecord>;
  deliveredLogIds: Record<string, { deliveredAt: string; channel: string }>;
}

function loadSchedulerState(): SchedulerState {
  try {
    if (fs.existsSync(SCHEDULER_STATE_PATH)) {
      const raw = fs.readFileSync(SCHEDULER_STATE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SchedulerState>;
      return {
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        deliveredLogIds:
          parsed.deliveredLogIds && typeof parsed.deliveredLogIds === 'object' ? parsed.deliveredLogIds : {},
      };
    }
  } catch (err) {
    console.error('Failed to load scheduler state, starting fresh:', err);
  }
  return { users: {}, deliveredLogIds: {} };
}

function persistSchedulerState(state: SchedulerState): void {
  try {
    fs.writeFileSync(SCHEDULER_STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist scheduler state:', err);
  }
}

const schedulerState: SchedulerState = loadSchedulerState();

function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function isVapidConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

if (isVapidConfigured()) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );
}

async function sendSmtpEmail(to: string, subject: string, text: string): Promise<{ delivered: boolean; reason?: string }> {
  if (!isSmtpConfigured()) {
    return {
      delivered: false,
      reason: 'SMTP credentials (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured on the server.',
    };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text,
    });
    return { delivered: true };
  } catch (err) {
    return {
      delivered: false,
      reason: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}

async function sendWebPush(
  sub: { endpoint: string; p256dh: string; authKey: string },
  title: string,
  body: string
): Promise<{ delivered: boolean; expired?: boolean; reason?: string }> {
  if (!isVapidConfigured()) {
    return {
      delivered: false,
      reason: 'VAPID keys (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY) are not configured on the server.',
    };
  }
  try {
    await webpush.sendNotification(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.authKey },
      },
      JSON.stringify({ title, body, icon: '/pwa-192x192.png' })
    );
    return { delivered: true };
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number })?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      return { delivered: false, expired: true, reason: 'Push subscription expired (410 Gone)' };
    }
    return {
      delivered: false,
      reason: err instanceof Error ? err.message : 'Push delivery failed',
    };
  }
}

/**
 * Background server-side 7-day reminder processor.
 * Runs independently of open browser tabs, survives server restarts via persistent JSON state,
 * processes each user in their configured timezone, and strictly prevents duplicates.
 */
async function processBackgroundReminders(): Promise<void> {
  const now = new Date();
  let stateChanged = false;

  for (const userRecord of Object.values(schedulerState.users)) {
    if (!userRecord.dailyNotificationEnabled) continue;

    const todayIso = getTodayInTimezone(userRecord.timezone, now);
    const currentHm = getCurrentTimeInTimezone(userRecord.timezone, now);
    // Respect user's preferred daily reminder time (HH:mm)
    if (currentHm < (userRecord.defaultReminderTime || '09:00')) {
      continue;
    }

    for (const rem of userRecord.reminders) {
      const evaluated = evaluateSevenDayReminder(rem, todayIso, {
        sevenDayReminderEnabled: userRecord.sevenDayReminderEnabled,
        dailyNotificationEnabled: userRecord.dailyNotificationEnabled,
        overdueAlertsEnabled: userRecord.overdueAlertsEnabled,
      });

      if (!evaluated) continue;

      const dedupeKey = `${userRecord.uid}:${evaluated.logId}`;
      if (schedulerState.deliveredLogIds[dedupeKey]) {
        continue;
      }

      let deliveredChannel = '';

      if (userRecord.emailNotifications && rem.notifyEmail && userRecord.email && isSmtpConfigured()) {
        const res = await sendSmtpEmail(userRecord.email, evaluated.headline, evaluated.message);
        if (res.delivered) {
          deliveredChannel = 'email';
        }
      }

      if (userRecord.pushNotifications && rem.notifyPush && userRecord.pushSubscriptions.length > 0 && isVapidConfigured()) {
        const validSubs: typeof userRecord.pushSubscriptions = [];
        for (const sub of userRecord.pushSubscriptions) {
          const res = await sendWebPush(sub, evaluated.headline, evaluated.message);
          if (!res.expired) {
            validSubs.push(sub);
          }
          if (res.delivered) {
            deliveredChannel = deliveredChannel ? `${deliveredChannel}+push` : 'push';
          }
        }
        if (validSubs.length !== userRecord.pushSubscriptions.length) {
          userRecord.pushSubscriptions = validSubs;
          stateChanged = true;
        }
      }

      if (deliveredChannel) {
        schedulerState.deliveredLogIds[dedupeKey] = {
          deliveredAt: now.toISOString(),
          channel: deliveredChannel,
        };
        stateChanged = true;
      }
    }
  }

  if (stateChanged) {
    persistSchedulerState(schedulerState);
  }
}

// Lightweight sliding-window rate limiter per user/IP (max 30 requests / minute on sensitive routes)
const rateBuckets = new Map<string, number[]>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const key = req.authUser?.uid || req.ip || 'anonymous';
    const now = Date.now();
    const history = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment before retrying.' });
      return;
    }
    history.push(now);
    rateBuckets.set(key, history);
    next();
  };
}

// Cryptographic Firebase ID Token verification middleware (RS256 against Google Secure Token JWKS)
async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing Bearer token.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      audience: FIREBASE_PROJECT_ID,
    });
    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email : '';
    const emailVerified = payload.email_verified === true;
    if (!uid || !emailVerified) {
      res.status(403).json({ error: 'Forbidden: Verified user account required.' });
      return;
    }
    req.authUser = { uid, email, emailVerified };
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized: Invalid or expired Firebase token.' });
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Public channel capability metadata (exposes booleans + public VAPID key only, never secrets)
  app.get('/api/config/channels', (_req, res) => {
    res.json({
      emailConfigured: isSmtpConfigured(),
      pushConfigured: isVapidConfigured(),
      vapidPublicKey: isVapidConfigured() ? process.env.VAPID_PUBLIC_KEY : null,
      schedulerActive: true,
    });
  });

  // Protected SMTP Email dispatch (strictly restricted to authenticated user's own email address)
  app.post('/api/notifications/email', requireFirebaseAuth, rateLimit(20, 60_000), async (req: AuthenticatedRequest, res) => {
    const { subject, text } = req.body as { subject?: string; text?: string };
    const recipient = req.authUser?.email;
    if (!recipient || typeof subject !== 'string' || typeof text !== 'string' || !subject.trim() || !text.trim()) {
      res.status(400).json({ error: 'Valid subject and text are required.' });
      return;
    }
    const result = await sendSmtpEmail(recipient, subject.slice(0, 200), text.slice(0, 2000));
    res.json({
      delivered: result.delivered,
      configured: isSmtpConfigured(),
      reason: result.reason,
    });
  });

  // Protected Web Push dispatch
  app.post('/api/notifications/push', requireFirebaseAuth, rateLimit(20, 60_000), async (req: AuthenticatedRequest, res) => {
    const { subscription, title, body } = req.body as {
      subscription?: { endpoint?: string; p256dh?: string; authKey?: string };
      title?: string;
      body?: string;
    };
    if (
      !subscription?.endpoint ||
      !subscription.endpoint.startsWith('https://') ||
      typeof title !== 'string' ||
      typeof body !== 'string'
    ) {
      res.status(400).json({ error: 'Valid HTTPS push subscription, title, and body are required.' });
      return;
    }
    const result = await sendWebPush(
      {
        endpoint: subscription.endpoint,
        p256dh: String(subscription.p256dh || ''),
        authKey: String(subscription.authKey || ''),
      },
      title.slice(0, 160),
      body.slice(0, 500)
    );
    res.json({
      delivered: result.delivered,
      expired: Boolean(result.expired),
      configured: isVapidConfigured(),
      reason: result.reason,
    });
  });

  // Protected background scheduler sync endpoint (persists active user reminders to survive server restarts)
  app.post('/api/scheduler/sync', requireFirebaseAuth, rateLimit(30, 60_000), (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const email = req.authUser!.email;
    const body = req.body as {
      timezone?: string;
      defaultReminderTime?: string;
      sevenDayReminderEnabled?: boolean;
      dailyNotificationEnabled?: boolean;
      overdueAlertsEnabled?: boolean;
      emailNotifications?: boolean;
      pushNotifications?: boolean;
      reminders?: SchedulerReminderSnapshot[];
      pushSubscriptions?: { endpoint: string; p256dh: string; authKey: string }[];
    };

    const sanitizedReminders = Array.isArray(body.reminders)
      ? body.reminders
          .filter((r) => r && typeof r.id === 'string' && typeof r.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate))
          .slice(0, 500)
          .map((r) => ({
            id: r.id.slice(0, 64),
            title: String(r.title || '').slice(0, 160),
            isPayment: Boolean(r.isPayment),
            amount: Number.isFinite(Number(r.amount)) ? Math.max(0, Number(r.amount)) : 0,
            currency: r.currency || 'INR',
            dueDate: r.dueDate,
            status: r.status || 'pending',
            sevenDayReminderEnabled: r.sevenDayReminderEnabled !== false,
            notifyEmail: Boolean(r.notifyEmail),
            notifyPush: Boolean(r.notifyPush),
          }))
      : [];

    const sanitizedSubs = Array.isArray(body.pushSubscriptions)
      ? body.pushSubscriptions
          .filter((s) => s && typeof s.endpoint === 'string' && s.endpoint.startsWith('https://'))
          .slice(0, 20)
          .map((s) => ({
            endpoint: s.endpoint.slice(0, 1000),
            p256dh: String(s.p256dh || '').slice(0, 256),
            authKey: String(s.authKey || '').slice(0, 256),
          }))
      : [];

    schedulerState.users[uid] = {
      uid,
      email,
      timezone: typeof body.timezone === 'string' ? body.timezone.slice(0, 64) : 'Asia/Kolkata',
      defaultReminderTime:
        typeof body.defaultReminderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.defaultReminderTime)
          ? body.defaultReminderTime
          : '09:00',
      sevenDayReminderEnabled: body.sevenDayReminderEnabled !== false,
      dailyNotificationEnabled: body.dailyNotificationEnabled !== false,
      overdueAlertsEnabled: body.overdueAlertsEnabled !== false,
      emailNotifications: Boolean(body.emailNotifications),
      pushNotifications: Boolean(body.pushNotifications),
      reminders: sanitizedReminders,
      pushSubscriptions: sanitizedSubs,
      updatedAt: new Date().toISOString(),
    };

    persistSchedulerState(schedulerState);
    res.json({
      synced: true,
      trackedReminders: sanitizedReminders.filter((r) => r.status === 'pending').length,
      emailConfigured: isSmtpConfigured(),
      pushConfigured: isVapidConfigured(),
    });
  });

  // Start background scheduler loop (checks every 60s)
  setInterval(() => {
    void processBackgroundReminders();
  }, 60_000);

  const httpServer = http.createServer(app);

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MyReminder server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
