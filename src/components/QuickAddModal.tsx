import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { QUICK_ADD_TEMPLATES, QuickAddTemplate, UserSettings } from '../types.ts';
import { ReminderInput } from '../lib/firestoreService.ts';
import { isValidIsoDate } from '../lib/dateUtils.ts';

interface QuickAddModalProps {
  open: boolean;
  todayIso: string;
  settings: UserSettings;
  onClose: () => void;
  onQuickSave: (input: ReminderInput) => Promise<void>;
  onOpenFullForm: () => void;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  open,
  todayIso,
  settings,
  onClose,
  onQuickSave,
  onOpenFullForm,
}) => {
  const [selectedTpl, setSelectedTpl] = useState<QuickAddTemplate>(QUICK_ADD_TEMPLATES[0]);
  const [title, setTitle] = useState(QUICK_ADD_TEMPLATES[0].defaultTitle);
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState(todayIso);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDueDate(todayIso);
      setError(null);
    }
  }, [open, todayIso]);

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
    setSaving(true);
    try {
      await onQuickSave({
        title: title.trim(),
        description: '',
        category: selectedTpl.category,
        isPayment: selectedTpl.isPayment,
        amount: selectedTpl.isPayment ? Math.max(0, Number(amount) || 0) : 0,
        currency: settings.currency,
        dueDate,
        dueTime: settings.defaultReminderTime,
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
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="w-10 h-1 bg-slate-200 dark:bg-slate-700 rounded-full mx-auto mb-4 sm:hidden" />
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Quick Add Reminder</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close quick add"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-4">
          {QUICK_ADD_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => chooseTemplate(tpl)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                selectedTpl.label === tpl.label
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tpl.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Title *</label>
            <input
              type="text"
              required
              autoFocus
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., LIC Insurance Premium"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Due Date *</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>

            {selectedTpl.isPayment && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Amount ({settings.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="12000"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullForm();
              }}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Full options &rarr;
            </button>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? 'Adding...' : 'Save Reminder'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
