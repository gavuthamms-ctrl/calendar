import React, { useState } from 'react';
import {
  BarChart3,
  Calendar,
  Check,
  Clock,
  CreditCard,
  Loader2,
  Plus,
  Repeat,
  Send,
  X,
} from 'lucide-react';
import {
  CurrencyCode,
  CustomCategory,
  DEFAULT_REMINDER_CATEGORIES,
  NavPage,
  PriorityLevel,
  RepeatFrequency,
  UserSettings,
} from '../../types.ts';
import { ReminderInput } from '../../lib/firestoreService.ts';
import { formatCurrency, formatDisplayDate } from '../../lib/reminderEngine.ts';
import { isValidIsoDate } from '../../lib/dateUtils.ts';

interface ParsedAssistantDraft {
  title: string;
  description: string;
  category: string;
  isPayment: boolean;
  amount: number;
  currency: CurrencyCode;
  dueDate: string;
  dueTime: string;
  priority: PriorityLevel;
  repeatFrequency: RepeatFrequency;
  customIntervalDays: number;
  notes: string;
}

interface AssistantPanelProps {
  firstName: string;
  todayIso: string;
  settings: UserSettings;
  customCategories: CustomCategory[];
  onNavigate: (page: NavPage) => void;
  onOpenAddReminder: () => void;
  onConfirmSaveReminder: (input: ReminderInput) => Promise<void>;
}

export const AssistantPanel: React.FC<AssistantPanelProps> = ({
  firstName,
  todayIso,
  settings,
  customCategories,
  onNavigate,
  onOpenAddReminder,
  onConfirmSaveReminder,
}) => {
  const [prompt, setPrompt] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assistantMessage, setAssistantMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<ParsedAssistantDraft | null>(null);

  const allCategories = [
    ...DEFAULT_REMINDER_CATEGORIES,
    ...customCategories.map((c) => c.name),
  ];

  const handleParsePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned || parsing) return;

    setParsing(true);
    setError(null);
    setDraft(null);
    setAssistantMessage(null);

    try {
      const response = await fetch('/api/assistant/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleaned,
          todayIso,
          timezone: settings.timezone,
          currency: settings.currency,
          defaultTime: settings.defaultReminderTime,
          categories: allCategories,
        }),
      });

      const data = (await response.json()) as {
        draft?: ParsedAssistantDraft;
        assistantMessage?: string;
        error?: string;
      };

      if (!response.ok || !data.draft) {
        setError(data.error || 'Unable to parse that reminder. Please try again.');
        return;
      }

      if (!data.draft.title || !isValidIsoDate(data.draft.dueDate)) {
        setError('Could not extract a clear title and date. Try adding a date like "on the 5th".');
        return;
      }

      setDraft(data.draft);
      setAssistantMessage(
        data.assistantMessage || 'Review the parsed schedule below and confirm to save.'
      );
    } catch {
      setError('Assistant is temporarily unreachable. Check your connection or use Add Reminder.');
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmSave = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirmSaveReminder({
        title: draft.title,
        description: draft.description,
        category: draft.category,
        isPayment: draft.isPayment,
        amount: draft.amount,
        currency: draft.currency,
        dueDate: draft.dueDate,
        dueTime: draft.dueTime,
        timezone: settings.timezone,
        priority: draft.priority,
        repeatFrequency: draft.repeatFrequency,
        customIntervalDays: draft.customIntervalDays,
        sevenDayReminderEnabled: settings.sevenDayReminderEnabled,
        notifyBrowser: true,
        notifyPush: settings.pushNotifications,
        notifyEmail: settings.emailNotifications,
        notifyInApp: settings.inAppNotifications,
        notes: draft.notes,
        paymentReference: '',
        addToGoogleCalendar: settings.googleCalendarSyncEnabled !== false,
      });
      setDraft(null);
      setAssistantMessage('Saved to MyReminder and queued for Google Calendar.');
      setPrompt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save reminder.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="Scheduling assistant" className="surface-card p-5 sm:p-6 flex flex-col justify-between">
      {/* Calm Orb + Personalized Greeting */}
      <div className="flex flex-col items-center text-center pt-2">
        <div
          aria-hidden="true"
          className="w-16 h-16 rounded-full assistant-orb mb-4"
        />
        <h2 className="text-xl font-semibold text-[var(--text-primary)] tracking-tight leading-snug">
          Welcome, {firstName}
          <span className="block text-base font-medium text-[var(--text-secondary)] mt-0.5">
            What can I help with today?
          </span>
        </h2>

        {/* Quick-Action Chips */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onOpenAddReminder}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />
            <span>Add reminder</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <BarChart3 className="w-3.5 h-3.5 text-[var(--accent-sky)]" strokeWidth={1.75} />
            <span>Monthly report</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <CreditCard className="w-3.5 h-3.5 text-[var(--accent-emerald)]" strokeWidth={1.75} />
            <span>Manage payments</span>
          </button>
        </div>
      </div>

      {/* Confirmation Preview Card (shown before saving) */}
      <div className="mt-4 space-y-3">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--accent-rose-border)] bg-[var(--accent-rose-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--accent-rose-text)]"
          >
            {error}
          </div>
        )}

        {assistantMessage && !draft && (
          <div
            role="status"
            className="rounded-xl border border-[var(--accent-emerald-border)] bg-[var(--accent-emerald-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--accent-emerald-text)]"
          >
            {assistantMessage}
          </div>
        )}

        {draft && (
          <div className="rounded-2xl border border-[var(--accent-primary-border)] bg-[var(--bg-surface-subtle)] p-4 space-y-3 text-left">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--accent-primary)]">
                  Confirm new reminder
                </div>
                <div className="text-sm font-semibold text-[var(--text-primary)] mt-0.5 truncate">
                  {draft.title}
                </div>
                {assistantMessage && (
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">
                    {assistantMessage}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setAssistantMessage(null);
                }}
                aria-label="Discard draft"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] font-mono tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-1">
                <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                {formatDisplayDate(draft.dueDate, settings.dateFormat)}
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-1">
                <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                {draft.dueTime}
              </span>
              {draft.isPayment && draft.amount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-1 font-semibold text-[var(--text-primary)]">
                  {formatCurrency(draft.amount, draft.currency)}
                </span>
              )}
              {draft.repeatFrequency !== 'none' && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-1 capitalize">
                  <Repeat className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                  {draft.repeatFrequency}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmSave()}
                className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white px-3.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Check className="w-4 h-4" strokeWidth={2} />
                )}
                <span>{saving ? 'Saving...' : 'Confirm & Save'}</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setDraft(null);
                  setAssistantMessage(null);
                }}
                className="min-h-[40px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Natural-Language Prompt Composer */}
        <form
          onSubmit={handleParsePrompt}
          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-2.5 focus-within:border-[var(--accent-primary)] transition-colors"
        >
          <label htmlFor="assistant-prompt-input" className="sr-only">
            Create a reminder in natural language
          </label>
          <textarea
            id="assistant-prompt-input"
            rows={2}
            maxLength={300}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleParsePrompt(e);
              }
            }}
            placeholder='Try "pay rent 18000 on the 5th every month"...'
            className="w-full resize-none bg-transparent px-1.5 py-1 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)]/70">
            <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] pl-1">
              {prompt.length}/300
            </span>
            <button
              type="submit"
              disabled={parsing || prompt.trim().length < 2}
              aria-label="Parse reminder with assistant"
              className="min-w-[40px] min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white px-3.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {parsing ? (
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Send className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              <span>{parsing ? 'Parsing...' : 'Schedule'}</span>
            </button>
          </div>
        </form>
      </div>
    </section>
  );
};
