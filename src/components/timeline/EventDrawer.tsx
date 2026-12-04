import React, { useEffect, useState } from 'react';
import {
  BellOff,
  Calendar,
  CalendarCheck2,
  CalendarPlus,
  CheckCircle2,
  Clock,
  CreditCard,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  CURRENCY_OPTIONS,
  CurrencyCode,
  CustomCategory,
  DEFAULT_REMINDER_CATEGORIES,
  PriorityLevel,
  Reminder,
  RepeatFrequency,
  UserSettings,
} from '../../types.ts';
import { ReminderInput } from '../../lib/firestoreService.ts';
import { isValidIsoDate, isValidTimeHHmm } from '../../lib/dateUtils.ts';
import { formatCountdownLabel, formatCurrency } from '../../lib/reminderEngine.ts';
import { getTimelineEventStatus } from '../../lib/timelineUtils.ts';
import { StatusChip } from '../ui/StatusChip.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';

interface EventDrawerProps {
  reminder: Reminder | null;
  todayIso: string;
  settings: UserSettings;
  customCategories: CustomCategory[];
  onClose: () => void;
  onSave: (input: ReminderInput, existingId: string) => Promise<void>;
  onComplete: (reminder: Reminder) => Promise<void>;
  onReopen: (reminder: Reminder) => Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => Promise<void>;
  onDelete: (reminder: Reminder) => Promise<void>;
  onOpenFullEditor: (reminder: Reminder) => void;
}

export const EventDrawer: React.FC<EventDrawerProps> = ({
  reminder,
  todayIso,
  settings,
  customCategories,
  onClose,
  onSave,
  onComplete,
  onReopen,
  onPostpone,
  onSnooze,
  onDelete,
  onOpenFullEditor,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Other');
  const [isPayment, setIsPayment] = useState(false);
  const [amount, setAmount] = useState('0');
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [dueDate, setDueDate] = useState(todayIso);
  const [dueTime, setDueTime] = useState('09:00');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [repeatFrequency, setRepeatFrequency] = useState<RepeatFrequency>('none');
  const [notes, setNotes] = useState('');
  const [addToGoogleCalendar, setAddToGoogleCalendar] = useState(true);
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    if (!reminder) return;
    setTitle(reminder.title);
    setCategory(reminder.category);
    setIsPayment(reminder.isPayment);
    setAmount(String(reminder.amount || 0));
    setCurrency(reminder.currency);
    setDueDate(reminder.dueDate);
    setDueTime(reminder.dueTime);
    setPriority(reminder.priority);
    setRepeatFrequency(reminder.repeatFrequency);
    setNotes(reminder.notes || '');
    setAddToGoogleCalendar(reminder.addToGoogleCalendar !== false);
    setError(null);
    setConfirmDeleteOpen(false);
  }, [reminder]);

  useEffect(() => {
    if (!reminder) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmDeleteOpen && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reminder, confirmDeleteOpen, saving, onClose]);

  if (!reminder) return null;

  const categories = Array.from(
    new Set([...DEFAULT_REMINDER_CATEGORIES, ...customCategories.map((c) => c.name), reminder.category])
  );
  const status = getTimelineEventStatus(reminder, todayIso);
  const countdown = formatCountdownLabel(reminder.dueDate, reminder.status, todayIso);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);

    if (!title.trim()) {
      setError('Please enter a reminder title.');
      return;
    }
    if (!isValidIsoDate(dueDate)) {
      setError('Please enter a valid calendar date.');
      return;
    }
    if (!isValidTimeHHmm(dueTime)) {
      setError('Please choose a valid time.');
      return;
    }
    const parsedAmt = isPayment ? Number(amount || 0) : 0;
    if (isPayment && (!Number.isFinite(parsedAmt) || parsedAmt < 0)) {
      setError('Amount must be zero or positive.');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          title: title.trim(),
          description: reminder.description || '',
          category,
          isPayment,
          amount: parsedAmt,
          currency,
          dueDate,
          dueTime,
          timezone: reminder.timezone || settings.timezone,
          priority,
          repeatFrequency,
          customIntervalDays: reminder.customIntervalDays || 0,
          sevenDayReminderEnabled: reminder.sevenDayReminderEnabled,
          notifyBrowser: reminder.notifyBrowser,
          notifyPush: reminder.notifyPush,
          notifyEmail: reminder.notifyEmail,
          notifyInApp: reminder.notifyInApp,
          notes: notes.trim(),
          paymentReference: reminder.paymentReference || '',
          attachmentName: reminder.attachmentName || '',
          attachmentType: reminder.attachmentType || '',
          attachmentSize: reminder.attachmentSize || 0,
          attachmentDataUrl: reminder.attachmentDataUrl || '',
          addToGoogleCalendar,
        },
        reminder.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const runQuickAction = async (fn: () => Promise<void>) => {
    if (actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed. Please try again.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[65] flex justify-end bg-[#121826]/45 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-drawer-title"
        onClick={onClose}
      >
        <div
          className="w-full max-w-lg h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-[var(--shadow-popover)] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Drawer Header */}
          <div className="px-6 py-5 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip variant={status} size="xs" />
                <span className="text-xs font-medium text-[var(--text-muted)]">{countdown}</span>
              </div>
              <h2
                id="event-drawer-title"
                className="text-xl font-semibold text-[var(--text-primary)] truncate"
              >
                {reminder.title}
              </h2>
              {reminder.isPayment && reminder.amount > 0 && (
                <div className="text-sm font-semibold font-mono tabular-nums text-[var(--accent-primary)]">
                  {formatCurrency(reminder.amount, reminder.currency)}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close reminder drawer"
              className="min-w-[44px] min-h-[44px] -mt-1 -mr-1 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" strokeWidth={1.75} />
            </button>
          </div>

          {/* Quick Lifecycle Actions Bar */}
          <div className="px-6 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex flex-wrap items-center gap-2">
            {reminder.status !== 'completed' ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void runQuickAction(() => onComplete(reminder))}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-emerald)] hover:opacity-90 text-white px-3.5 text-xs font-semibold transition-opacity cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
                <span>Complete</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void runQuickAction(() => onReopen(reminder))}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white px-3.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
                <span>Reopen</span>
              </button>
            )}

            {reminder.status === 'pending' && (
              <>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void runQuickAction(() => onPostpone(reminder, 1))}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer disabled:opacity-60"
                >
                  <CalendarPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Postpone +1d</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void runQuickAction(() => onSnooze(reminder, 4))}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer disabled:opacity-60"
                >
                  <BellOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Snooze 4h</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullEditor(reminder);
              }}
              className="ml-auto text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
            >
              Full editor
            </button>
          </div>

          {/* Inline Edit Form */}
          <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--accent-rose-border)] bg-[var(--accent-rose-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--accent-rose-text)]"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="drawer-title"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                Title
              </label>
              <input
                id="drawer-title"
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="drawer-date"
                  className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                >
                  <Calendar className="w-3.5 h-3.5 inline mr-1" strokeWidth={1.75} />
                  Due Date
                </label>
                <input
                  id="drawer-date"
                  type="date"
                  required
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm font-mono tabular-nums text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="drawer-time"
                  className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                >
                  <Clock className="w-3.5 h-3.5 inline mr-1" strokeWidth={1.75} />
                  Time
                </label>
                <input
                  id="drawer-time"
                  type="time"
                  required
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm font-mono tabular-nums text-[var(--text-primary)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="drawer-category"
                  className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                >
                  Category
                </label>
                <select
                  id="drawer-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm text-[var(--text-primary)]"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="drawer-priority"
                  className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                >
                  Priority
                </label>
                <select
                  id="drawer-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="drawer-repeat"
                  className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                >
                  Recurrence
                </label>
                <select
                  id="drawer-repeat"
                  value={repeatFrequency}
                  onChange={(e) => setRepeatFrequency(e.target.value as RepeatFrequency)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm text-[var(--text-primary)]"
                >
                  <option value="none">One-time</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="half-yearly">Half-yearly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>

              <div className="flex items-end">
                <label className="w-full min-h-[44px] flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 text-sm font-medium text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPayment}
                    onChange={(e) => setIsPayment(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-primary)]"
                  />
                  <CreditCard className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                  <span>Payment</span>
                </label>
              </div>
            </div>

            {isPayment && (
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label
                    htmlFor="drawer-amount"
                    className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    Amount
                  </label>
                  <input
                    id="drawer-amount"
                    type="number"
                    min="0"
                    step="any"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 text-sm font-mono tabular-nums text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="drawer-currency"
                    className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    Currency
                  </label>
                  <select
                    id="drawer-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm text-[var(--text-primary)]"
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} ({c.symbol})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="drawer-notes"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                Notes
              </label>
              <textarea
                id="drawer-notes"
                rows={3}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Account reference, autopay details, or agenda notes..."
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] p-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-4 py-2.5 text-sm cursor-pointer">
              <span className="flex items-center gap-2 text-[var(--text-primary)] font-medium">
                <CalendarCheck2 className="w-4 h-4 text-[var(--accent-primary)]" strokeWidth={1.75} />
                <span>Sync with Google Calendar</span>
              </span>
              <input
                type="checkbox"
                checked={addToGoogleCalendar}
                onChange={(e) => setAddToGoogleCalendar(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-primary)]"
              />
            </label>

            {/* Footer Action Buttons */}
            <div className="pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={saving || actionBusy}
                onClick={() => setConfirmDeleteOpen(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-rose-border)] bg-[var(--accent-rose-soft)] px-3.5 text-xs font-semibold text-[var(--accent-rose-text)] hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                <span>Delete</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-[var(--border-strong)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white px-5 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-4 h-4" strokeWidth={1.75} />
                  <span>{saving ? 'Saving...' : 'Save changes'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete reminder?"
        description={`"${reminder.title}" will be removed from MyReminder and Google Calendar. You can undo right after deleting.`}
        confirmLabel="Delete reminder"
        destructive
        busy={actionBusy}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => runQuickAction(() => onDelete(reminder))}
      />
    </>
  );
};
