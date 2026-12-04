import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  ChevronDown,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { GlobalSyncStatus, NavPage, ThemeMode, UserProfile } from '../../types.ts';
import { StatusChip } from '../ui/StatusChip.tsx';
import { PWAInstallButton } from '../PWAInstallButton.tsx';

interface TopBarProps {
  activePage: NavPage;
  profile: UserProfile | null;
  userEmail: string | null;
  unreadNotificationsCount: number;
  categoryCount: number;
  globalSyncStatus: GlobalSyncStatus;
  theme: ThemeMode;
  onNavigate: (page: NavPage) => void;
  onOpenCommandPalette: () => void;
  onAddReminder: () => void;
  onSyncStatusClick: () => void;
  onToggleTheme: () => void;
  onSignOut: () => void | Promise<void>;
}

const TOP_TABS: {
  id: NavPage;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  matches: NavPage[];
}[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, matches: ['dashboard'] },
  { id: 'calendar', label: 'Calendar', icon: Calendar, matches: ['calendar', 'weekly'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, matches: ['reports'] },
];

const QUICK_GROUP_AVATARS = [
  { label: 'Bills', abbr: 'BL', bg: 'bg-[var(--accent-emerald)]', page: 'payments' as NavPage },
  { label: 'EMIs', abbr: 'EM', bg: 'bg-[var(--accent-primary)]', page: 'payments' as NavPage },
  { label: 'Tasks', abbr: 'TK', bg: 'bg-[var(--accent-sky)]', page: 'all-reminders' as NavPage },
];

export const TopBar: React.FC<TopBarProps> = ({
  activePage,
  profile,
  userEmail,
  unreadNotificationsCount,
  categoryCount,
  globalSyncStatus,
  theme,
  onNavigate,
  onOpenCommandPalette,
  onAddReminder,
  onSyncStatusClick,
  onToggleTheme,
  onSignOut,
}) => {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [profileMenuOpen]);

  const displayName = profile?.displayName || userEmail?.split('@')[0] || 'My Account';
  const initials = displayName.slice(0, 1).toUpperCase();
  const extraCount = Math.max(0, categoryCount - 3);

  return (
    <header className="sticky top-0 z-20 bg-[var(--bg-canvas)]/90 backdrop-blur-md px-4 sm:px-6 lg:px-8 pt-3.5 pb-3">
      <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3">
        {/* Left: Mobile Brand + Pill Navigation Tabs + Search Trigger */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="md:hidden inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shadow-xs">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="6" width="4" height="12" rx="2" fill="var(--accent-primary)" />
                <rect x="10" y="3" width="4" height="15" rx="2" fill="var(--accent-primary)" />
                <rect x="17" y="10" width="4" height="8" rx="2" fill="var(--accent-sky)" />
              </svg>
            </span>
            <span className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              MyReminder
            </span>
          </button>

          {/* Segmented Pill Tabs (Desktop / Tablet) */}
          <nav
            aria-label="Workspace sections"
            className="hidden sm:inline-flex items-center gap-1 p-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)]"
          >
            {TOP_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = tab.matches.includes(activePage);
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onNavigate(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[38px] inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Global Command Palette Search Button (Cmd/Ctrl+K) */}
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Search reminders and commands (Ctrl+K)"
            title="Search reminders (Cmd/Ctrl+K)"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] px-3 lg:px-4 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer shrink-0"
          >
            <Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span className="hidden xl:inline whitespace-nowrap">Search...</span>
            <kbd className="hidden xl:inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 text-[11px] font-mono text-[var(--text-muted)]">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right: Sync Status + Stacked Group Avatars + Add Reminder + Bell + Profile */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {/* Visible Google Calendar Sync Status */}
          <button
            type="button"
            onClick={onSyncStatusClick}
            title={
              globalSyncStatus === 'needs_reconnect'
                ? 'Click to reconnect Google Calendar'
                : 'Google Calendar sync status'
            }
            className="hidden lg:inline-flex min-h-[40px] items-center rounded-full cursor-pointer transition-opacity hover:opacity-90"
          >
            <StatusChip variant={globalSyncStatus} size="sm" />
          </button>

          {/* Stacked Category Avatars (inspired by reference header cluster) */}
          <button
            type="button"
            onClick={() => onNavigate('all-reminders')}
            aria-label="Browse all reminder categories"
            title="View all reminder categories"
            className="hidden xl:inline-flex items-center rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] pl-1.5 pr-3 py-1 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
          >
            <span className="flex -space-x-2">
              {QUICK_GROUP_AVATARS.map((av) => (
                <span
                  key={av.label}
                  className={`w-7 h-7 rounded-full ${av.bg} text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-[var(--bg-surface)]`}
                >
                  {av.abbr}
                </span>
              ))}
            </span>
            <span className="ml-2 text-xs font-semibold font-mono tabular-nums text-[var(--text-secondary)]">
              {extraCount > 0 ? `${extraCount}+` : 'All'}
            </span>
          </button>

          {/* Primary Action: + Add Reminder */}
          <button
            type="button"
            onClick={onAddReminder}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-[var(--text-on-accent)] px-4 sm:px-5 py-2 text-sm font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span className="hidden sm:inline">Add Reminder</span>
            <span className="sm:hidden">Add</span>
          </button>

          {/* Notification Bell with Unread Dot */}
          <button
            type="button"
            onClick={() => onNavigate('notifications')}
            aria-label={
              unreadNotificationsCount > 0
                ? `Notifications (${unreadNotificationsCount} unread)`
                : 'Notifications'
            }
            title="Notifications"
            className="relative min-w-[44px] min-h-[44px] rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] flex items-center justify-center transition-colors cursor-pointer"
          >
            <Bell className="w-[18px] h-[18px]" strokeWidth={1.75} />
            {unreadNotificationsCount > 0 && (
              <span
                className="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-[var(--accent-rose)] ring-2 ring-[var(--bg-surface)]"
                aria-hidden="true"
              />
            )}
          </button>

          {/* Profile Avatar & Dropdown Menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-label="Account menu"
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)] p-1 pr-2 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
            >
              {profile?.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover"
                />
              ) : (
                <span className="w-8 h-8 rounded-full bg-[var(--accent-primary)] text-white text-xs font-bold flex items-center justify-center">
                  {initials}
                </span>
              )}
              <ChevronDown
                className="w-3.5 h-3.5 text-[var(--text-muted)] hidden sm:block"
                strokeWidth={1.75}
              />
            </button>

            {profileMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-64 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-popover)] p-2 z-50"
              >
                <div className="px-3 py-2.5 border-b border-[var(--border-subtle)]">
                  <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                    {displayName}
                  </div>
                  {userEmail && (
                    <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                      {userEmail}
                    </div>
                  )}
                </div>

                <div className="py-1.5 space-y-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onNavigate('profile');
                    }}
                    className="w-full min-h-[40px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                  >
                    <UserIcon className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                    <span>Profile</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onNavigate('payments');
                    }}
                    className="w-full min-h-[40px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                  >
                    <CreditCard className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                    <span>Payments &amp; Bills</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onNavigate('settings');
                    }}
                    className="w-full min-h-[40px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                  >
                    <Settings className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                    <span>Settings &amp; Sync</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleTheme();
                      setProfileMenuOpen(false);
                    }}
                    className="w-full min-h-[40px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                  >
                    {theme === 'dark' ? (
                      <Sun className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                    ) : (
                      <Moon className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                    )}
                    <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
                  </button>
                </div>

                <div className="px-2 py-1.5 border-t border-[var(--border-subtle)]">
                  <PWAInstallButton compact />
                </div>

                <div className="pt-1.5 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void onSignOut();
                    }}
                    className="w-full min-h-[40px] flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--accent-rose-text)] hover:bg-[var(--accent-rose-soft)] transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" strokeWidth={1.75} />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
