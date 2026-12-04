import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CloudOff,
  RefreshCw,
  Timer,
} from 'lucide-react';

export type StatusChipVariant =
  | 'upcoming'
  | 'done'
  | 'overdue'
  | 'pending'
  | 'synced'
  | 'syncing'
  | 'needs_reconnect'
  | 'offline';

interface StatusChipProps {
  variant: StatusChipVariant;
  label?: string;
  size?: 'xs' | 'sm';
  inverted?: boolean;
  className?: string;
}

const VARIANT_CONFIG: Record<
  StatusChipVariant,
  {
    defaultLabel: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    styleClass: string;
    dotClass: string;
  }
> = {
  upcoming: {
    defaultLabel: 'Upcoming',
    icon: Clock,
    styleClass:
      'bg-[var(--accent-sky-soft)] text-[var(--accent-sky-text)] border-[var(--accent-sky-border)]',
    dotClass: 'bg-[var(--accent-sky)]',
  },
  done: {
    defaultLabel: 'Done',
    icon: CheckCircle2,
    styleClass:
      'bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald-text)] border-[var(--accent-emerald-border)]',
    dotClass: 'bg-[var(--accent-emerald)]',
  },
  overdue: {
    defaultLabel: 'Overdue',
    icon: AlertCircle,
    styleClass:
      'bg-[var(--accent-rose-soft)] text-[var(--accent-rose-text)] border-[var(--accent-rose-border)]',
    dotClass: 'bg-[var(--accent-rose)]',
  },
  pending: {
    defaultLabel: 'Pending',
    icon: Timer,
    styleClass:
      'bg-[var(--accent-amber-soft)] text-[var(--accent-amber-text)] border-[var(--accent-amber-border)]',
    dotClass: 'bg-[var(--accent-amber)]',
  },
  synced: {
    defaultLabel: 'Synced',
    icon: CheckCircle2,
    styleClass:
      'bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald-text)] border-[var(--accent-emerald-border)]',
    dotClass: 'bg-[var(--accent-emerald)]',
  },
  syncing: {
    defaultLabel: 'Syncing',
    icon: RefreshCw,
    styleClass:
      'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] border-[var(--accent-primary-border)]',
    dotClass: 'bg-[var(--accent-primary)]',
  },
  needs_reconnect: {
    defaultLabel: 'Needs reconnect',
    icon: AlertCircle,
    styleClass:
      'bg-[var(--accent-amber-soft)] text-[var(--accent-amber-text)] border-[var(--accent-amber-border)]',
    dotClass: 'bg-[var(--accent-amber)]',
  },
  offline: {
    defaultLabel: 'Offline',
    icon: CloudOff,
    styleClass:
      'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border-[var(--border-strong)]',
    dotClass: 'bg-[var(--text-muted)]',
  },
};

export const StatusChip: React.FC<StatusChipProps> = ({
  variant,
  label,
  size = 'sm',
  inverted = false,
  className = '',
}) => {
  const cfg = VARIANT_CONFIG[variant];
  const Icon = cfg.icon;
  const text = label ?? cfg.defaultLabel;

  if (inverted) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-white/95 text-[#121826] font-semibold whitespace-nowrap shrink-0 shadow-xs ${
          size === 'xs' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs'
        } ${className}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${cfg.dotClass}`} aria-hidden="true" />
        <span>{text}</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap shrink-0 ${
        size === 'xs' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      } ${cfg.styleClass} ${className}`}
    >
      <Icon
        className={`${size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0 ${
          variant === 'syncing' ? 'animate-spin' : ''
        }`}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <span>{text}</span>
    </span>
  );
};
