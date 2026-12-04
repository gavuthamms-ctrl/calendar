import { describe, expect, it } from 'vitest';
import {
  backupPayloadSchema,
  categoryInputSchema,
  formatZodError,
  isSafeAttachmentDataUrl,
  paymentInputSchema,
  profileUpdateSchema,
  reminderInputSchema,
  sanitizeUserText,
  settingsPatchSchema,
} from '../src/lib/validation.ts';

describe('Text Sanitization & Attachment MIME Security', () => {
  it('strips scripts, HTML tags, and control characters while keeping safe math text', () => {
    expect(sanitizeUserText('<script>alert(1)</script>Electricity Bill', 100)).toBe('Electricity Bill');
    expect(sanitizeUserText('<b>Pay</b> 5 < 10 & 20 > 15', 100)).toBe('Pay 5 < 10 & 20 > 15');
    expect(sanitizeUserText('Line\u0000One\u0007Test', 100)).toBe('LineOneTest');
    expect(sanitizeUserText('A'.repeat(200), 10)).toBe('AAAAAAAAAA');
  });

  it('allows only safe PDF/image/text attachment data URLs under 280KB and blocks XSS vectors', () => {
    expect(isSafeAttachmentDataUrl('')).toBe(true);
    expect(isSafeAttachmentDataUrl('data:application/pdf;base64,JVBERi0xLjQ=')).toBe(true);
    expect(isSafeAttachmentDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeAttachmentDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
    expect(isSafeAttachmentDataUrl('data:image/webp;base64,UklGRh4AAABXRUJQ')).toBe(true);
    expect(isSafeAttachmentDataUrl('data:text/plain;base64,SGVsbG8=')).toBe(true);

    // Dangerous MIME types and schemes must be rejected
    expect(isSafeAttachmentDataUrl('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==')).toBe(false);
    expect(isSafeAttachmentDataUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+')).toBe(false);
    expect(isSafeAttachmentDataUrl('javascript:alert(1)')).toBe(false);

    // Oversized payload rejected
    expect(isSafeAttachmentDataUrl(`data:application/pdf;base64,${'A'.repeat(281_000)}`)).toBe(false);
  });
});

describe('Zod Schema Validation for Firestore Writes', () => {
  const validReminderInput = {
    title: '  Water Bill  ',
    description: 'Monthly civic bill',
    category: 'Utilities',
    isPayment: true,
    amount: 450,
    currency: 'INR' as const,
    dueDate: '2026-06-15',
    dueTime: '09:00',
    timezone: 'Asia/Kolkata',
    priority: 'medium' as const,
    repeatFrequency: 'monthly' as const,
    customIntervalDays: 0,
    sevenDayReminderEnabled: true,
    notifyBrowser: true,
    notifyPush: false,
    notifyEmail: false,
    notifyInApp: true,
    notes: '',
    paymentReference: 'REF-1',
  };

  it('accepts valid reminder input and sanitizes text fields', () => {
    const parsed = reminderInputSchema.parse({
      ...validReminderInput,
      title: '<b>Water Bill</b>',
    });
    expect(parsed.title).toBe('Water Bill');
    expect(parsed.timezone).toBe('Asia/Kolkata');
  });

  it('rejects invalid calendar dates, negative amounts, bad times, and dangerous attachments', () => {
    const badDate = reminderInputSchema.safeParse({ ...validReminderInput, dueDate: '2026-02-31' });
    expect(badDate.success).toBe(false);
    if (!badDate.success) expect(formatZodError(badDate.error)).toContain('valid calendar date');

    const badAmount = reminderInputSchema.safeParse({ ...validReminderInput, amount: -5 });
    expect(badAmount.success).toBe(false);

    const badTime = reminderInputSchema.safeParse({ ...validReminderInput, dueTime: '25:00' });
    expect(badTime.success).toBe(false);

    const badAttachment = reminderInputSchema.safeParse({
      ...validReminderInput,
      attachmentDataUrl: 'data:text/html;base64,PGh0bWw+',
    });
    expect(badAttachment.success).toBe(false);
  });

  it('validates categories, profiles, strict settings patches, payments, and backups', () => {
    expect(categoryInputSchema.safeParse({ name: 'Loans', kind: 'payment', color: '#2563EB' }).success).toBe(true);
    expect(categoryInputSchema.safeParse({ name: 'Loans', kind: 'payment', color: 'blue' }).success).toBe(false);

    expect(profileUpdateSchema.safeParse({ displayName: 'Asha Rao', phone: '+91 98765' }).success).toBe(true);
    expect(profileUpdateSchema.safeParse({ displayName: '   ', phone: '' }).success).toBe(false);

    expect(settingsPatchSchema.safeParse({ timezone: 'Asia/Kolkata', theme: 'dark' }).success).toBe(true);
    expect(
      settingsPatchSchema.safeParse({ timezone: 'Asia/Kolkata', accessToken: 'ya29.secret' }).success
    ).toBe(false); // .strict() blocks unknown keys

    expect(
      paymentInputSchema.safeParse({
        title: 'Home Rent',
        category: 'Home Rent',
        amount: 20000,
        currency: 'INR',
        dueDate: '2026-07-01',
        paymentDate: '2026-07-01',
        paymentStatus: 'paid',
      }).success
    ).toBe(true);

    expect(
      backupPayloadSchema.safeParse({
        app: 'MyReminder',
        reminders: Array.from({ length: 501 }, () => ({})),
      }).success
    ).toBe(false); // Rejects > 500 reminders
  });
});
