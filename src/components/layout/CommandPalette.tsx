import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  CreditCard,
  LayoutDashboard,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { DateFormatOption, NavPage, Reminder, ThemeMode } from '../../types.ts';
import { formatCurrency, formatDisplayDate } from '../../lib/reminderEngine.ts';

interface CommandPaletteProps {
  open: boolean;
  reminders: Reminder[];
  dateFormat: DateFormatOption;
  theme: ThemeMode;
  onClose: () => void;
  onSelectReminder: (reminder: Reminder) => void;
  onNavigate: (page: NavPage) => void;
  onAddReminder: () => void;
  onToggleTheme: () => void;
  onSyncCalendar: () => void;
}

interface PaletteItem {
  id: string;
  group: 'Actions' | 'Reminders';
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  onSelect: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  reminders,
  dateFormat,
  theme,
  onClose,
  onSelectReminder,
  onNavigate,
  onAddReminder,
  onToggleTheme,
  onSyncCalendar,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) onClose();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();

    const quickActions: PaletteItem[] = [
      {
        id: 'act-add',
        group: 'Actions',
        title: 'Add new reminder or payment',
        subtitle: 'Create a scheduled task or recurring bill',
        icon: Plus,
        onSelect: () => {
          onClose();
          onAddReminder();
        },
      },
      {
        id: 'act-dashboard',
        group: 'Actions',
        title: 'Go to Planned Timeline',
        subtitle: 'Open main scheduling dashboard',
        icon: LayoutDashboard,
        onSelect: () => {
          onClose();
          onNavigate('dashboard');
        },
      },
      {
        id: 'act-calendar',
        group: 'Actions',
        title: 'Open Monthly Calendar',
        subtitle: 'Inspect monthly and weekly schedule',
        icon: Calendar,
        onSelect: () => {
          onClose();
          onNavigate('calendar');
        },
      },
      {
        id: 'act-payments',
        group: 'Actions',
        title: 'Manage Payments & Bills',
        subtitle: 'View paid and pending financial obligations',
        icon: CreditCard,
        onSelect: () => {
          onClose();
          onNavigate('payments');
        },
      },
      {
        id: 'act-reports',
        group: 'Actions',
        title: 'Open Monthly Reports',
        subtitle: 'Charts, spending breakdown, CSV and PDF export',
        icon: BarChart3,
        onSelect: () => {
          onClose();
          onNavigate('reports');
        },
      },
      {
        id: 'act-notifications',
        group: 'Actions',
        title: 'Open Notifications Center',
        subtitle: 'Review 7-day countdown alerts',
        icon: Bell,
        onSelect: () => {
          onClose();
          onNavigate('notifications');
        },
      },
      {
        id: 'act-sync',
        group: 'Actions',
        title: 'Sync with Google Calendar',
        subtitle: 'Push pending updates to Google Calendar',
        icon: RefreshCw,
        onSelect: () => {
          onClose();
          onSyncCalendar();
        },
      },
      {
        id: 'act-theme',
        group: 'Actions',
        title: theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        subtitle: 'Toggle application appearance',
        icon: theme === 'dark' ? Sun : Moon,
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'act-settings',
        group: 'Actions',
        title: 'Settings & Backup',
        subtitle: 'Timezone, currency, Google Calendar, and backup',
        icon: Settings,
        onSelect: () => {
          onClose();
          onNavigate('settings');
        },
      },
    ];

    const filteredActions = q
      ? quickActions.filter(
          (a) => a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q)
        )
      : quickActions.slice(0, 6);

    const matchedReminders: PaletteItem[] = reminders
      .filter((r) => {
        if (!q) return r.status === 'pending';
        return (
          r.title.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q) ||
          r.dueDate.includes(q) ||
          r.notes.toLowerCase().includes(q)
        );
      })
      .slice(0, 8)
      .map((r) => ({
        id: `rem-${r.id}`,
        group: 'Reminders' as const,
        title: r.title,
        subtitle: `${r.category} · ${formatDisplayDate(r.dueDate, dateFormat)} · ${r.dueTime}${
          r.isPayment && r.amount > 0 ? ` · ${formatCurrency(r.amount, r.currency)}` : ''
        }`,
        icon: r.isPayment ? CreditCard : Calendar,
        onSelect: () => {
          onClose();
          onSelectReminder(r);
        },
      }));

    return [...matchedReminders, ...filteredActions];
  }, [
    query,
    reminders,
    dateFormat,
    theme,
    onClose,
    onSelectReminder,
    onNavigate,
    onAddReminder,
    onToggleTheme,
    onSyncCalendar,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length > 0 ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].onSelect();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-start justify-center pt-[10vh] px-4 bg-[#121826]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Global search and command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl surface-card overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search reminders, bills, dates, or jump to a view..."
            aria-label="Search reminders and commands"
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-[var(--text-muted)]">
              No matching reminders or commands for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === activeIndex;
              const showGroupHeading = idx === 0 || items[idx - 1].group !== item.group;
              return (
                <React.Fragment key={item.id}>
                  {showGroupHeading && (
                    <div className="px-3 pt-2 pb-1 text-xs font-semibold text-[var(--text-muted)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    <span className="w-8 h-8 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 text-[var(--accent-primary)]">
                      <Icon className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium truncate">{item.title}</span>
                      <span className="block text-xs text-[var(--text-muted)] truncate tabular-nums">
                        {item.subtitle}
                      </span>
                    </span>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Use ↑ ↓ to navigate · Enter to select</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
};
