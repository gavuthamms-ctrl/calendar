import React, { useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Paperclip,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { DateFormatOption, Reminder } from '../types.ts';
import {
  buildSevenDaySchedulePreview,
  diffCalendarDays,
  formatCountdownLabel,
  formatCurrency,
  formatDisplayDate,
} from '../lib/reminderEngine.ts';
import { isSafeAttachmentDataUrl } from '../lib/validation.ts';

interface ReminderRowProps {
  reminder: Reminder;
  todayIso: string;
  dateFormat: DateFormatOption;
  onComplete: (reminder: Reminder) => void | Promise<void>;
  onReopen: (reminder: Reminder) => void | Promise<void>;
  onEdit: (reminder: Reminder) => void;
  onDelete: (reminder: Reminder) => void | Promise<void>;
  onPostpone: (reminder: Reminder, days: number) => void | Promise<void>;
  onSnooze: (reminder: Reminder, hours: number) => void | Promise<void>;
}

export const ReminderRow: React.FC<ReminderRowProps> = ({
  reminder,
  todayIso,
  dateFormat,
  onComplete,
  onReopen,
  onEdit,
  onDelete,
  onPostpone,
  onSnooze,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const runAction = async (fn: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const daysRemaining = diffCalendarDays(todayIso, reminder.dueDate);
  const isOverdue = reminder.status === 'pending' && daysRemaining < 0;
  const isDueSoon = reminder.status === 'pending' && daysRemaining >= 0 && daysRemaining <= 3;
  const isCompleted = reminder.status === 'completed';

  const statusTextClass = isCompleted
    ? 'text-emerald-600 dark:text-emerald-400'
    : isOverdue
      ? 'text-rose-600 dark:text-rose-400 font-semibold'
      : isDueSoon
        ? 'text-amber-600 dark:text-amber-400 font-medium'
        : 'text-blue-600 dark:text-blue-400';

  const countdownLabel = formatCountdownLabel(reminder.dueDate, reminder.status, todayIso);
  const schedulePreview = expanded ? buildSevenDaySchedulePreview(reminder) : [];

  return (
    <div className="border-b border-slate-100 dark:border-slate-800/90 last:border-b-0 py-3.5 px-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(() => (isCompleted ? onReopen(reminder) : onComplete(reminder)))}
            className={`mt-0.5 min-w-[28px] min-h-[28px] rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
              isCompleted
                ? 'text-emerald-600 dark:text-emerald-400 hover:text-slate-500'
                : 'text-slate-300 dark:text-slate-600 hover:text-emerald-600 dark:hover:text-emerald-400'
            }`}
            title={isCompleted ? 'Mark as pending' : 'Mark as completed'}
            aria-label={isCompleted ? `Reopen ${reminder.title}` : `Mark ${reminder.title} completed`}
          >
            <CheckCircle2 className="w-5 h-5" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className={`text-left text-sm font-semibold truncate hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer ${
                  isCompleted
                    ? 'line-through text-slate-400 dark:text-slate-500'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {reminder.title}
              </button>
              <span className={`text-xs inline-flex items-center gap-1 ${statusTextClass}`}>
                {isOverdue && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                <span>{countdownLabel}</span>
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>{reminder.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatDisplayDate(reminder.dueDate, dateFormat)} at {reminder.dueTime}
              </span>
              {reminder.repeatFrequency !== 'none' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 capitalize">
                    <Repeat className="w-3 h-3" />
                    {reminder.repeatFrequency === 'custom'
                      ? `Every ${reminder.customIntervalDays}d`
                      : reminder.repeatFrequency}
                  </span>
                </>
              )}
              {reminder.priority === 'urgent' || reminder.priority === 'high' ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      reminder.priority === 'urgent'
                        ? 'text-rose-600 dark:text-rose-400 font-medium capitalize'
                        : 'text-amber-600 dark:text-amber-400 font-medium capitalize'
                    }
                  >
                    {reminder.priority} priority
                  </span>
                </>
              ) : null}
              {reminder.attachmentName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                    <Paperclip className="w-3 h-3" />
                    {reminder.attachmentName}
                  </span>
                </>
              )}
              {reminder.addToGoogleCalendar !== false && reminder.googleSyncStatus && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 ${
                      reminder.googleSyncStatus === 'synced'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : reminder.googleSyncStatus === 'error'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-400 dark:text-slate-500'
                    }`}
                    title={
                      reminder.googleSyncStatus === 'synced'
                        ? `Synced to Google Calendar${reminder.googleSyncedAt ? ` (${reminder.googleSyncedAt.slice(0, 16).replace('T', ' ')})` : ''}`
                        : reminder.googleSyncStatus === 'error'
                          ? `Google Calendar sync error: ${reminder.googleSyncError || 'Retry in Settings'}`
                          : 'Queued to sync with Google Calendar'
                    }
                  >
                    <CalendarCheck2 className="w-3 h-3" />
                    <span>
                      {reminder.googleSyncStatus === 'synced'
                        ? 'Calendar synced'
                        : reminder.googleSyncStatus === 'error'
                          ? 'Calendar sync failed'
                          : 'Calendar queued'}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3 pl-10 sm:pl-0 shrink-0">
          {reminder.isPayment && reminder.amount > 0 && (
            <div className="text-right">
              <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCurrency(reminder.amount, reminder.currency)}
              </div>
            </div>
          )}

          <div className="flex items-center gap-1">
            {!isCompleted && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => onPostpone(reminder, 1))}
                  className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                  title="Postpone by 1 day"
                  aria-label="Postpone by 1 day"
                >
                  <CalendarClock className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => onSnooze(reminder, 4))}
                  className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                  title="Snooze alerts for 4 hours"
                  aria-label="Snooze alerts for 4 hours"
                >
                  <Clock className="w-4 h-4" />
                </button>
              </>
            )}
            {isCompleted && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => onReopen(reminder))}
                className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                title="Mark as pending"
                aria-label="Mark as pending"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => onEdit(reminder)}
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              title="Edit reminder"
              aria-label={`Edit ${reminder.title}`}
            >
              <Edit3 className="w-4 h-4" />
            </button>
            {confirmDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmDelete(false);
                    void runAction(() => onDelete(reminder));
                  }}
                  className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Delete
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                  className="px-2 py-1 rounded-md text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                className="p-2 rounded-lg text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer disabled:opacity-50"
                title="Delete reminder"
                aria-label={`Delete ${reminder.title}`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
              aria-label="Toggle details"
            >
              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pl-10 pr-2 pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-3 text-xs text-slate-600 dark:text-slate-300">
          {reminder.description && <p className="leading-relaxed">{reminder.description}</p>}
          {reminder.notes && (
            <p className="text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-200">Notes: </span>
              {reminder.notes}
            </p>
          )}
          {reminder.paymentReference && (
            <p className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Reference: {reminder.paymentReference}
            </p>
          )}
          {reminder.attachmentName &&
            reminder.attachmentDataUrl &&
            isSafeAttachmentDataUrl(reminder.attachmentDataUrl) && (
              <div className="flex items-center gap-3">
                <a
                  href={reminder.attachmentDataUrl}
                  download={reminder.attachmentName}
                  className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-medium hover:underline"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  Download {reminder.attachmentName}
                </a>
              </div>
            )}

          {reminder.sevenDayReminderEnabled && (
            <div className="pt-1">
              <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200 mb-2">
                <Bell className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>7-Day Automatic Countdown Schedule</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {schedulePreview.map((slot) => {
                  const isTodaySlot = slot.date === todayIso;
                  return (
                    <div
                      key={slot.date}
                      className={`rounded-lg border px-2.5 py-1.5 ${
                        isTodaySlot
                          ? 'border-blue-300 dark:border-blue-700 bg-blue-50/70 dark:bg-blue-950/40'
                          : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {formatDisplayDate(slot.date, dateFormat)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{slot.label}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
