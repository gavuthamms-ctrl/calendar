import React from 'react';
import {
  BarChart3,
  Calendar,
  CreditCard,
  LayoutDashboard,
  ListTodo,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { NavPage, ThemeMode } from '../../types.ts';

interface SideRailProps {
  activePage: NavPage;
  overdueCount: number;
  theme: ThemeMode;
  onNavigate: (page: NavPage) => void;
  onToggleTheme: () => void;
}

const RAIL_ITEMS: {
  id: NavPage;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  matchPages: NavPage[];
}[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    mobileLabel: 'Home',
    icon: LayoutDashboard,
    matchPages: ['dashboard'],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    mobileLabel: 'Calendar',
    icon: Calendar,
    matchPages: ['calendar', 'weekly'],
  },
  {
    id: 'all-reminders',
    label: 'Reminders',
    mobileLabel: 'Tasks',
    icon: ListTodo,
    matchPages: ['all-reminders', 'upcoming', 'overdue', 'completed', 'add-reminder'],
  },
  {
    id: 'payments',
    label: 'Payments',
    mobileLabel: 'Payments',
    icon: CreditCard,
    matchPages: ['payments'],
  },
  {
    id: 'reports',
    label: 'Reports',
    mobileLabel: 'Reports',
    icon: BarChart3,
    matchPages: ['reports'],
  },
  {
    id: 'settings',
    label: 'Settings',
    mobileLabel: 'Settings',
    icon: Settings,
    matchPages: ['settings', 'profile', 'notifications'],
  },
];

export const SideRail: React.FC<SideRailProps> = ({
  activePage,
  overdueCount,
  theme,
  onNavigate,
  onToggleTheme,
}) => {
  const isItemActive = (pages: NavPage[]) => pages.includes(activePage);

  return (
    <>
      {/* Desktop Slim Icon Rail (md and up) */}
      <aside
        aria-label="Primary navigation"
        className="hidden md:flex md:flex-col md:items-center md:justify-between md:w-[76px] md:fixed md:inset-y-0 md:left-0 z-30 py-5 px-2.5 bg-[var(--bg-canvas)]"
      >
        {/* Minimal Brand Mark */}
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          aria-label="MyReminder home"
          title="MyReminder"
          className="w-11 h-11 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] flex items-center justify-center hover:border-[var(--accent-primary-border)] transition-colors cursor-pointer"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <rect x="3" y="6" width="4" height="12" rx="2" fill="var(--accent-primary)" />
            <rect x="10" y="3" width="4" height="15" rx="2" fill="var(--accent-primary)" />
            <rect x="17" y="10" width="4" height="8" rx="2" fill="var(--accent-sky)" />
          </svg>
        </button>

        {/* Center Floating Icon Pill */}
        <nav className="flex flex-col items-center gap-1.5 py-2.5 px-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)]">
          {RAIL_ITEMS.slice(0, 5).map((item) => {
            const Icon = item.icon;
            const active = isItemActive(item.matchPages);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                className={`relative w-11 h-11 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-[19px] h-[19px]" strokeWidth={1.75} />
                {item.id === 'all-reminders' && overdueCount > 0 && (
                  <span
                    className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--accent-rose)] text-white text-[10px] font-bold font-mono tabular-nums flex items-center justify-center"
                    aria-label={`${overdueCount} overdue`}
                  >
                    {overdueCount > 9 ? '9+' : overdueCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Utility Actions */}
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            className="w-11 h-11 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] flex items-center justify-center transition-colors cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-[18px] h-[18px]" strokeWidth={1.75} />
            ) : (
              <Moon className="w-[18px] h-[18px]" strokeWidth={1.75} />
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            aria-label="Settings"
            aria-current={isItemActive(['settings', 'profile']) ? 'page' : undefined}
            title="Settings"
            className={`w-11 h-11 rounded-full border shadow-[var(--shadow-card)] flex items-center justify-center transition-all cursor-pointer ${
              isItemActive(['settings', 'profile'])
                ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
            }`}
          >
            <Settings className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Tab Bar (< 768px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--bg-surface-glass)] backdrop-blur-md border-t border-[var(--border-subtle)] pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center px-1">
          {[RAIL_ITEMS[0], RAIL_ITEMS[1], RAIL_ITEMS[2], RAIL_ITEMS[3], RAIL_ITEMS[5]].map((item) => {
            const Icon = item.icon;
            const active = isItemActive(item.matchPages);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
                  active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={1.75} />
                <span className="text-[11px] font-medium mt-0.5 leading-none">
                  {item.mobileLabel}
                </span>
                {item.id === 'all-reminders' && overdueCount > 0 && (
                  <span className="absolute top-1 right-3 w-2 h-2 rounded-full bg-[var(--accent-rose)]" />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
