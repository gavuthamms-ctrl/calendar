import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Plus, X } from 'lucide-react';
import { QUICK_ADD_TEMPLATES, QuickAddTemplate, UserSettings } from '../types.ts';
import { ReminderInput } from '../lib/firestoreService.ts';
import { isValidIsoDate, isValidTimeHHmm } from '../lib/dateUtils.ts';

interface QuickAddModalProps {
  open: boolean;
  initialDate?: string;
  todayIso: string;
  settings: UserSettings;
  onClose: () => void;
  onQuickSave: (input: ReminderInput) => Promise<void>;
  onOpenFullForm: () => void;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  open,
  initialDate,
  todayIso,
  settings,
  onClose,
  onQuickSave,
  onOpenFullForm,
}) => {
  const [selectedTpl, setSelectedTpl] = useState<QuickAddTemplate>(QUICK_ADD_TEMPLATES[0]);
  const [title, setTitle] = useState(QUICK_ADD_TEMPLATES[0].defaultTitle);
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState(initialDate || todayIso);
  const [dueTime, setDueTime] = useState(settings.defaultReminderTime || '09:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDueDate(initialDate && isValidIsoDate(initialDate) ? initialDate : todayIso);
      setDueTime(settings.defaultReminderTime || '09:00');
      setError(null);
    }
  }, [open, initialDate, todayIso, settings.defaultReminderTime]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const chooseTemplate = (tpl: QuickAddTemplate) => {
    setSelectedTpl(tpl);
    setTitle(tpl.defaultTitle);
    if (!tpl.isPayment) setAmount('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    if (!title.trim()) {
      setError('Please enter a reminder title.');
      return;
    }
    if (!isValidIsoDate(dueDate)) {
      setError('Please select a valid due date.');
      return;
    }
    if (!isValidTimeHHmm(dueTime)) {
      setError('Please enter a valid time.');
      return;
    }
    const parsedAmt = selectedTpl.isPayment ? Number(amount || 0) : 0;
    if (selectedTpl.isPayment && (!Number.isFinite(parsedAmt) || parsedAmt < 0)) {
      setError('Amount must be zero or positive.');
      return;
    }

    setSaving(true);
    try {
      await onQuickSave({
        title: title.trim(),
        description: '',
        category: selectedTpl.category,
        isPayment: selectedTpl.isPayment,
        amount: parsedAmt,
        currency: settings.currency,
        dueDate,
        dueTime,
        timezone: settings.timezone,
        priority: selectedTpl.priority,
        repeatFrequency: selectedTpl.repeatFrequency,
        customIntervalDays: 0,
        sevenDayReminderEnabled: settings.sevenDayReminderEnabled,
        notifyBrowser: settings.pushNotifications,
        notifyPush: false,
        notifyEmail: false,
        notifyInApp: settings.inAppNotifications,
        addToGoogleCalendar: settings.googleCalendarSyncEnabled !== false,
        notes: '',
      });
      setAmount('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save reminder.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-[#121826]/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-popover)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 bg-[var(--border-strong)] rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <h2 id="quick-add-title" className="text-lg font-semibold text-[var(--text-primary)]">
            Add Reminder
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] -mr-1.5 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Close add reminder modal"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap gap-1.5 mb-4">
          {QUICK_ADD_TEMPLATES.map((tpl) => {
            const active = selectedTpl.label === tpl.label;
            return (
              <button
                key={tpl.label}
                type="button"
                onClick={() => chooseTemplate(tpl)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tpl.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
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
              htmlFor="quick-add-name"
              className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
            >
              Title *
            </label>
            <input
              id="quick-add-name"
              type="text"
              required
              autoFocus
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., LIC Insurance Premium"
              className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="quick-add-date"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                <Calendar className="w-3.5 h-3.5 inline mr-1" strokeWidth={1.75} />
                Due Date *
              </label>
              <input
                id="quick-add-date"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm font-mono tabular-nums text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="quick-add-time"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                <Clock className="w-3.5 h-3.5 inline mr-1" strokeWidth={1.75} />
                Time
              </label>
              <input
                id="quick-add-time"
                type="time"
                required
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 text-sm font-mono tabular-nums text-[var(--text-primary)]"
              />
            </div>
          </div>

          {selectedTpl.isPayment && (
            <div>
              <label
                htmlFor="quick-add-amount"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                Amount ({settings.currency})
              </label>
              <input
                id="quick-add-amount"
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="12000"
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 text-sm font-mono tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          )}

          <div className="pt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullForm();
              }}
              className="min-h-[44px] px-1 text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
            >
              Full options &rarr;
            </button>

            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] px-5 text-sm font-semibold text-white transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={2} />
              <span>{saving ? 'Saving...' : 'Save Reminder'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
