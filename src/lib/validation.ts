import { z } from 'zod';
import { isValidIanaTimezone, isValidIsoDate, isValidTimeHHmm } from './dateUtils.ts';

export const CURRENCY_VALUES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD'] as const;
export const DATE_FORMAT_VALUES = ['DD MMM YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY'] as const;
export const THEME_VALUES = ['light', 'dark', 'system'] as const;
export const PRIORITY_VALUES = ['low', 'medium', 'high', 'urgent'] as const;
export const REMINDER_STATUS_VALUES = ['pending', 'completed', 'cancelled'] as const;
export const REPEAT_VALUES = [
  'none',
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'half-yearly',
  'yearly',
  'custom',
] as const;

const SAFE_ATTACHMENT_DATA_URL_RE =
  /^data:(application\/pdf|image\/png|image\/jpeg|image\/webp|text\/plain);base64,[A-Za-z0-9+/=]+$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Strips control characters and embedded HTML/script tags from user-entered strings
 * before persisting to Firestore or rendering, preventing stored XSS and control-char glitches.
 */
export function sanitizeUserText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    // Remove control chars except newline and tab
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Strip script/style blocks completely
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    // Strip remaining HTML tags while preserving plain math operators like "5 < 10"
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^>]*)?>/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Validates that an attachment Data URL uses an explicit safe MIME type (no HTML/SVG/JS)
 * and fits within the Firestore document size budget.
 */
export function isSafeAttachmentDataUrl(dataUrl: string | undefined | null): boolean {
  if (!dataUrl) return true;
  if (dataUrl.length > 280_000) return false;
  return SAFE_ATTACHMENT_DATA_URL_RE.test(dataUrl);
}

export const isoDateSchema = z
  .string()
  .refine((val) => isValidIsoDate(val), { message: 'Due date must be a valid calendar date (YYYY-MM-DD).' });

export const timeHHmmSchema = z
  .string()
  .refine((val) => isValidTimeHHmm(val), { message: 'Time must be in 24-hour HH:mm format.' });

export const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((val) => isValidIanaTimezone(val), { message: 'Timezone must be a valid IANA identifier.' });

export const reminderInputSchema = z.object({
  title: z
    .string()
    .transform((s) => sanitizeUserText(s, 140))
    .refine((s) => s.length >= 1, { message: 'Title is required.' }),
  description: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 2000)),
  category: z
    .string()
    .transform((s) => sanitizeUserText(s, 60) || 'Other'),
  isPayment: z.boolean(),
  amount: z
    .number()
    .finite('Amount must be a valid number.')
    .min(0, 'Amount cannot be negative.')
    .max(999_999_999, 'Amount exceeds maximum supported limit.'),
  currency: z.enum(CURRENCY_VALUES),
  dueDate: isoDateSchema,
  dueTime: timeHHmmSchema,
  timezone: timezoneSchema.optional(),
  priority: z.enum(PRIORITY_VALUES),
  repeatFrequency: z.enum(REPEAT_VALUES),
  customIntervalDays: z.number().int().min(0).max(3650),
  sevenDayReminderEnabled: z.boolean(),
  notifyBrowser: z.boolean(),
  notifyPush: z.boolean(),
  notifyEmail: z.boolean(),
  notifyInApp: z.boolean(),
  notes: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 2000)),
  paymentReference: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 100)),
  attachmentName: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 180)),
  attachmentType: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 80)),
  attachmentSize: z.number().int().min(0).max(5_000_000).optional().default(0),
  attachmentDataUrl: z
    .string()
    .optional()
    .default('')
    .refine((val) => isSafeAttachmentDataUrl(val), {
      message: 'Attachment must be a PDF, PNG, JPG, WebP, or plain text file under 280KB.',
    }),
  addToGoogleCalendar: z.boolean().optional().default(true),
});

export const categoryInputSchema = z.object({
  name: z
    .string()
    .transform((s) => sanitizeUserText(s, 50))
    .refine((s) => s.length >= 1, { message: 'Category name is required.' }),
  kind: z.enum(['payment', 'activity']),
  color: z
    .string()
    .trim()
    .refine((val) => HEX_COLOR_RE.test(val), { message: 'Color must be a 6-digit hex code.' }),
});

export const profileUpdateSchema = z.object({
  displayName: z
    .string()
    .transform((s) => sanitizeUserText(s, 100))
    .refine((s) => s.length >= 1, { message: 'Display name is required.' }),
  phone: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 30)),
});

export const settingsPatchSchema = z
  .object({
    defaultReminderTime: timeHHmmSchema.optional(),
    sevenDayReminderEnabled: z.boolean().optional(),
    dailyNotificationEnabled: z.boolean().optional(),
    overdueAlertsEnabled: z.boolean().optional(),
    emailNotifications: z.boolean().optional(),
    pushNotifications: z.boolean().optional(),
    inAppNotifications: z.boolean().optional(),
    timezone: timezoneSchema.optional(),
    dateFormat: z.enum(DATE_FORMAT_VALUES).optional(),
    currency: z.enum(CURRENCY_VALUES).optional(),
    theme: z.enum(THEME_VALUES).optional(),
    googleCalendarSyncEnabled: z.boolean().optional(),
    googleCalendarId: z
      .string()
      .optional()
      .transform((s) => (s !== undefined ? sanitizeUserText(s, 128) || 'primary' : undefined)),
    googleCalendarRemindersEnabled: z.boolean().optional(),
    recreateDeletedEvents: z.boolean().optional(),
  })
  .strict();

export const paymentInputSchema = z.object({
  reminderId: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 128)),
  title: z
    .string()
    .transform((s) => sanitizeUserText(s, 140))
    .refine((s) => s.length >= 1, { message: 'Payment title is required.' }),
  category: z
    .string()
    .transform((s) => sanitizeUserText(s, 60) || 'Other Payments'),
  amount: z.number().finite().min(0).max(999_999_999),
  currency: z.enum(CURRENCY_VALUES),
  dueDate: isoDateSchema,
  paymentDate: z
    .string()
    .optional()
    .default('')
    .refine((val) => val === '' || isValidIsoDate(val), {
      message: 'Payment date must be empty or a valid YYYY-MM-DD date.',
    }),
  paymentStatus: z.enum(['paid', 'pending']),
  paymentReference: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 100)),
  notes: z
    .string()
    .optional()
    .default('')
    .transform((s) => sanitizeUserText(s, 1000)),
});

export const backupPayloadSchema = z.object({
  exportedAt: z.string().optional(),
  app: z.string().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  categories: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
  reminders: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  payments: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
});

/**
 * Formats the first human-readable issue from a ZodError.
 */
export function formatZodError(err: z.ZodError): string {
  const first = err.issues[0];
  if (!first) return 'Invalid input provided.';
  return first.message;
}
