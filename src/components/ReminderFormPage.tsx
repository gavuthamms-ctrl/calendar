import React, { useMemo, useRef, useState } from 'react';
import { Bell, Mic, MicOff, Paperclip, Save, Trash2, X } from 'lucide-react';
import {
  CURRENCY_OPTIONS,
  CurrencyCode,
  CustomCategory,
  DEFAULT_REMINDER_CATEGORIES,
  PriorityLevel,
  QUICK_ADD_TEMPLATES,
  Reminder,
  RepeatFrequency,
  UserSettings,
} from '../types.ts';
import { ReminderInput } from '../lib/firestoreService.ts';
import { buildSevenDaySchedulePreview, formatDisplayDate } from '../lib/reminderEngine.ts';
import { isValidIsoDate } from '../lib/dateUtils.ts';
import { isSafeAttachmentDataUrl } from '../lib/validation.ts';

interface ReminderFormPageProps {
  editingReminder: Reminder | null;
  prefillDate?: string;
  prefillIsPayment?: boolean;
  todayIso: string;
  settings: UserSettings;
  customCategories: CustomCategory[];
  onSave: (input: ReminderInput, existingId?: string) => Promise<void>;
  onCancel: () => void;
}

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const ReminderFormPage: React.FC<ReminderFormPageProps> = ({
  editingReminder,
  prefillDate,
  prefillIsPayment,
  todayIso,
  settings,
  customCategories,
  onSave,
  onCancel,
}) => {
  const [title, setTitle] = useState(editingReminder?.title ?? '');
  const [description, setDescription] = useState(editingReminder?.description ?? '');
  const [category, setCategory] = useState(
    editingReminder?.category ?? (prefillIsPayment ? 'Life Insurance' : 'Personal Activities')
  );
  const [isPayment, setIsPayment] = useState(editingReminder?.isPayment ?? Boolean(prefillIsPayment));
  const [amount, setAmount] = useState(editingReminder ? String(editingReminder.amount || '') : '');
  const [currency, setCurrency] = useState<CurrencyCode>(editingReminder?.currency ?? settings.currency);
  const [dueDate, setDueDate] = useState(editingReminder?.dueDate ?? prefillDate ?? todayIso);
  const [dueTime, setDueTime] = useState(editingReminder?.dueTime ?? settings.defaultReminderTime);
  const [priority, setPriority] = useState<PriorityLevel>(editingReminder?.priority ?? 'medium');
  const [repeatFrequency, setRepeatFrequency] = useState<RepeatFrequency>(
    editingReminder?.repeatFrequency ?? 'none'
  );
  const [customIntervalDays, setCustomIntervalDays] = useState(
    editingReminder?.customIntervalDays ? String(editingReminder.customIntervalDays) : '30'
  );
  const [sevenDayReminderEnabled, setSevenDayReminderEnabled] = useState(
    editingReminder?.sevenDayReminderEnabled ?? settings.sevenDayReminderEnabled
  );
  const [notifyInApp, setNotifyInApp] = useState(editingReminder?.notifyInApp ?? settings.inAppNotifications);
  const [notifyBrowser, setNotifyBrowser] = useState(editingReminder?.notifyBrowser ?? settings.pushNotifications);
  const [addToGoogleCalendar, setAddToGoogleCalendar] = useState(
    editingReminder?.addToGoogleCalendar ?? (settings.googleCalendarSyncEnabled !== false)
  );
  const [notes, setNotes] = useState(editingReminder?.notes ?? '');
  const [paymentReference, setPaymentReference] = useState(editingReminder?.paymentReference ?? '');
  const [attachmentName, setAttachmentName] = useState(editingReminder?.attachmentName ?? '');
  const [attachmentType, setAttachmentType] = useState(editingReminder?.attachmentType ?? '');
  const [attachmentSize, setAttachmentSize] = useState(editingReminder?.attachmentSize ?? 0);
  const [attachmentDataUrl, setAttachmentDataUrl] = useState(editingReminder?.attachmentDataUrl ?? '');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const allCategories = useMemo(() => {
    const set = new Set<string>(DEFAULT_REMINDER_CATEGORIES);
    customCategories.forEach((c) => set.add(c.name));
    return Array.from(set);
  }, [customCategories]);

  const schedulePreview = useMemo(() => {
    if (!dueDate || !isValidIsoDate(dueDate)) return [];
    return buildSevenDaySchedulePreview({
      dueDate,
      title: title || 'Reminder',
      isPayment,
      amount: Number(amount) || 0,
      currency,
    });
  }, [dueDate, title, isPayment, amount, currency]);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    );

  const toggleVoiceInput = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const SpeechCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    if (!SpeechCtor) return;

    const rec = new SpeechCtor();
    rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setTitle((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 200 * 1024) {
      setFormError('Attachment must be 200 KB or smaller so it syncs reliably across devices.');
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain'];
    if (!allowed.includes(file.type)) {
      setFormError('Supported attachment formats: PDF, PNG, JPG, WEBP, or TXT.');
      return;
    }
    setFormError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && isSafeAttachmentDataUrl(reader.result)) {
        setAttachmentName(file.name);
        setAttachmentType(file.type);
        setAttachmentSize(file.size);
        setAttachmentDataUrl(reader.result);
      } else {
        setFormError('Unsupported or oversized attachment file format.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyTemplate = (tpl: (typeof QUICK_ADD_TEMPLATES)[number]) => {
    if (tpl.defaultTitle) setTitle(tpl.defaultTitle);
    setCategory(tpl.category);
    setIsPayment(tpl.isPayment);
    setRepeatFrequency(tpl.repeatFrequency);
    setPriority(tpl.priority);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    if (!title.trim()) {
      setFormError('Please enter a reminder title.');
      return;
    }
    if (!isValidIsoDate(dueDate)) {
      setFormError('Please select a valid due date.');
      return;
    }
    const numericAmount = isPayment ? Number(amount || 0) : 0;
    if (isPayment && (!Number.isFinite(numericAmount) || numericAmount < 0)) {
      setFormError('Please enter a valid non-negative payment amount.');
      return;
    }

    setSubmitting(true);
    try {
      await onSave(
        {
          title: title.trim(),
          description: description.trim(),
          category,
          isPayment,
          amount: numericAmount,
          currency,
          dueDate,
          dueTime: dueTime || settings.defaultReminderTime,
          timezone: editingReminder?.timezone || settings.timezone,
          priority,
          repeatFrequency,
          customIntervalDays: repeatFrequency === 'custom' ? Math.max(1, Number(customIntervalDays) || 30) : 0,
          sevenDayReminderEnabled,
          notifyBrowser,
          notifyPush: false,
          notifyEmail: false,
          notifyInApp,
          addToGoogleCalendar,
          notes: notes.trim(),
          paymentReference: paymentReference.trim(),
          attachmentName,
          attachmentType,
          attachmentSize,
          attachmentDataUrl,
        },
        editingReminder?.id
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save reminder.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {editingReminder ? 'Edit Reminder' : 'Add Reminder'}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure due date, payment tracking, recurrence, and seven-day countdown alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
          Cancel
        </button>
      </div>

      {/* Quick Presets Bar */}
      {!editingReminder && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Quick templates</div>
          <div className="flex flex-wrap gap-2">
            {QUICK_ADD_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => handleApplyTemplate(tpl)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-400 dark:hover:border-blue-600 transition-colors cursor-pointer"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {formError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-700 dark:text-rose-300"
          >
            {formError}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          {/* Title + Voice Input */}
          <div>
            <label htmlFor="rem-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Reminder Title *
            </label>
            <div className="flex gap-2">
              <input
                id="rem-title"
                type="text"
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., LIC Insurance Premium, BESCOM Electricity Bill, Home Loan EMI"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    listening
                      ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                  title="Dictate reminder title using voice"
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{listening ? 'Stop' : 'Voice'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Description */}
          <div>
            <label htmlFor="rem-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Description
            </label>
            <textarea
              id="rem-desc"
              rows={2}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Policy number, billing account summary, or activity details (never store passwords or OTPs)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Category & Priority */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="rem-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Category
              </label>
              <select
                id="rem-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rem-priority" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Priority
              </label>
              <select
                id="rem-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          {/* Payment Toggle & Amount */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <label className="inline-flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={isPayment}
                onChange={(e) => setIsPayment(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Track as a payment (includes amount &amp; permanent payment ledger)
              </span>
            </label>

            {isPayment && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="rem-amount" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Amount
                  </label>
                  <input
                    id="rem-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="12000"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="rem-currency" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Currency
                  </label>
                  <select
                    id="rem-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rem-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Payment Reference (optional)
                  </label>
                  <input
                    id="rem-ref"
                    type="text"
                    maxLength={120}
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="Policy / Consumer ID"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Due Date, Due Time, Repeat Frequency */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label htmlFor="rem-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Due Date *
              </label>
              <input
                id="rem-date"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label htmlFor="rem-time" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Due Time
              </label>
              <input
                id="rem-time"
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label htmlFor="rem-repeat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Repeat Frequency
              </label>
              <select
                id="rem-repeat"
                value={repeatFrequency}
                onChange={(e) => setRepeatFrequency(e.target.value as RepeatFrequency)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="none">One-time (No repeat)</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly (Every 3 months)</option>
                <option value="half-yearly">Half-yearly (Every 6 months)</option>
                <option value="yearly">Yearly</option>
                <option value="custom">Custom interval (days)</option>
              </select>
            </div>
          </div>

          {repeatFrequency === 'custom' && (
            <div className="max-w-xs">
              <label htmlFor="rem-custom-days" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Repeat every N days
              </label>
              <input
                id="rem-custom-days"
                type="number"
                min={1}
                max={3650}
                value={customIntervalDays}
                onChange={(e) => setCustomIntervalDays(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {/* 7-Day Countdown & Channels */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <label className="inline-flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={sevenDayReminderEnabled}
                onChange={(e) => setSevenDayReminderEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Enable 7-day automatic daily countdown notifications
              </span>
            </label>

            <div className="flex flex-wrap gap-5 text-xs text-slate-600 dark:text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addToGoogleCalendar}
                  onChange={(e) => setAddToGoogleCalendar(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                Sync to Google Calendar
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyInApp}
                  onChange={(e) => setNotifyInApp(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                In-App Alerts
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyBrowser}
                  onChange={(e) => setNotifyBrowser(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                Browser Notification
              </label>
            </div>

            {sevenDayReminderEnabled && schedulePreview.length > 0 && (
              <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2.5">
                  <Bell className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Scheduled 7-Day Notification Timeline</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {schedulePreview.map((item) => (
                    <div
                      key={item.date}
                      className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                    >
                      <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {formatDisplayDate(item.date, settings.dateFormat)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Notes & Attachment */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label htmlFor="rem-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Personal Notes
              </label>
              <textarea
                id="rem-notes"
                rows={2}
                maxLength={1500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Additional remarks or instructions"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Supporting Document (optional, max 200 KB)
              </label>
              <div className="flex flex-col gap-2">
                <label className="inline-flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-4 py-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-500 cursor-pointer">
                  <Paperclip className="w-4 h-4" />
                  <span>{attachmentName ? 'Replace file' : 'Attach PDF, image, or text receipt'}</span>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {attachmentName && (
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs">
                    <span className="truncate text-slate-700 dark:text-slate-200">
                      {attachmentName} ({Math.max(1, Math.round(attachmentSize / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachmentName('');
                        setAttachmentType('');
                        setAttachmentSize(0);
                        setAttachmentDataUrl('');
                      }}
                      className="text-rose-600 hover:text-rose-700 ml-2 cursor-pointer"
                      aria-label="Remove attachment"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{submitting ? 'Saving...' : editingReminder ? 'Save Changes' : 'Create Reminder'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
