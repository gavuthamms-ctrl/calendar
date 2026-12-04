import React from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  GripVertical,
  Repeat,
} from 'lucide-react';
import { Reminder } from '../../types.ts';
import { TimelineEventStatus } from '../../lib/timelineUtils.ts';
import { formatCurrency } from '../../lib/reminderEngine.ts';
import { StatusChip } from '../ui/StatusChip.tsx';

interface EventBarProps {
  reminder: Reminder;
  status: TimelineEventStatus;
  onClick: (reminder: Reminder) => void;
  onDragStart?: (e: React.DragEvent<HTMLButtonElement>, reminder: Reminder) => void;
  onDragEnd?: () => void;
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const BAR_STYLES: Record<
  TimelineEventStatus,
  { gradient: string; textColor: string; iconBg: string }
> = {
  done: {
    gradient:
      'linear-gradient(135deg, var(--bar-emerald-from), var(--bar-emerald-to))',
    textColor: 'text-white',
    iconBg: 'bg-white/20 text-white',
  },
  overdue: {
    gradient:
      'linear-gradient(135deg, var(--bar-rose-from), var(--bar-rose-to))',
    textColor: 'text-white',
    iconBg: 'bg-white/20 text-white',
  },
  pending: {
    gradient:
      'linear-gradient(135deg, var(--bar-sky-from), var(--bar-sky-to))',
    textColor: 'text-white',
    iconBg: 'bg-white/22 text-white',
  },
  upcoming: {
    gradient:
      'linear-gradient(135deg, var(--bar-indigo-from), var(--bar-indigo-to))',
    textColor: 'text-white',
    iconBg: 'bg-white/20 text-white',
  },
};

export const EventBar: React.FC<EventBarProps> = ({
  reminder,
  status,
  onClick,
  onDragStart,
  onDragEnd,
  compact = false,
  className = '',
  style,
}) => {
  const visual = BAR_STYLES[status];

  const Icon =
    status === 'done'
      ? CheckCircle2
      : status === 'overdue'
        ? AlertCircle
        : reminder.isPayment
          ? CreditCard
          : CalendarClock;

  return (
    <button
      type="button"
      draggable={Boolean(onDragStart)}
      onDragStart={(e) => onDragStart?.(e, reminder)}
      onDragEnd={() => onDragEnd?.()}
      onClick={() => onClick(reminder)}
      style={{
        background: visual.gradient,
        boxShadow: 'var(--shadow-bar)',
        ...style,
      }}
      title={`${reminder.title} · ${reminder.dueDate} at ${reminder.dueTime}${
        reminder.isPayment && reminder.amount > 0
          ? ` · ${formatCurrency(reminder.amount, reminder.currency)}`
          : ''
      } (Click to inspect or drag to reschedule)`}
      className={`group flex items-center justify-between gap-2 rounded-2xl px-2.5 text-left transition-all hover:brightness-[1.03] active:scale-[0.99] cursor-grab active:cursor-grabbing focus-ring ${
        compact ? 'min-h-[36px] py-1' : 'min-h-[44px] py-1.5'
      } ${visual.textColor} ${className}`}
    >
      <span className="flex items-center gap-2 min-w-0 flex-1">
        {onDragStart && (
          <GripVertical
            className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 shrink-0 hidden sm:block"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
        <span
          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${visual.iconBg}`}
          aria-hidden="true"
        >
          <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold truncate leading-tight">
            {reminder.title}
          </span>
          {!compact && (
            <span className="flex items-center gap-1 text-[11px] opacity-90 font-mono tabular-nums truncate leading-tight mt-0.5">
              <span>{reminder.dueTime}</span>
              {reminder.isPayment && reminder.amount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatCurrency(reminder.amount, reminder.currency)}</span>
                </>
              )}
              {reminder.repeatFrequency !== 'none' && (
                <Repeat className="w-3 h-3 inline shrink-0 ml-0.5" strokeWidth={1.75} />
              )}
            </span>
          )}
        </span>
      </span>

      <StatusChip variant={status} size="xs" inverted className="hidden sm:inline-flex" />
    </button>
  );
};
