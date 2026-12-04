import React from 'react';
import { CalendarCheck2, X } from 'lucide-react';
import { GlobalSyncStatus, NavPage, ThemeMode, UserProfile } from '../../types.ts';
import { SideRail } from './SideRail.tsx';
import { TopBar } from './TopBar.tsx';
import { ToastItem, ToastStack } from '../ui/Toast.tsx';
import { OfflineIndicator } from '../OfflineIndicator.tsx';
import { PWAUpdateBanner } from '../PWAUpdateBanner.tsx';

interface AppShellProps {
  activePage: NavPage;
  profile: UserProfile | null;
  userEmail: string | null;
  overdueCount: number;
  unreadNotificationsCount: number;
  categoryCount: number;
  globalSyncStatus: GlobalSyncStatus;
  theme: ThemeMode;
  showReconnectBanner: boolean;
  showConnectBanner: boolean;
  pendingSyncCount: number;
  connectingCalendar: boolean;
  toasts: ToastItem[];
  onDismissToast: (id: string) => void;
  onNavigate: (page: NavPage) => void;
  onOpenCommandPalette: () => void;
  onAddReminder: () => void;
  onConnectCalendar: () => void;
  onDismissConnectBanner: () => void;
  onToggleTheme: () => void;
  onSignOut: () => void | Promise<void>;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activePage,
  profile,
  userEmail,
  overdueCount,
  unreadNotificationsCount,
  categoryCount,
  globalSyncStatus,
  theme,
  showReconnectBanner,
  showConnectBanner,
  pendingSyncCount,
  connectingCalendar,
  toasts,
  onDismissToast,
  onNavigate,
  onOpenCommandPalette,
  onAddReminder,
  onConnectCalendar,
  onDismissConnectBanner,
  onToggleTheme,
  onSignOut,
  children,
}) => {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col overflow-x-hidden">
      <SideRail
        activePage={activePage}
        overdueCount={overdueCount}
        theme={theme}
        onNavigate={onNavigate}
        onToggleTheme={onToggleTheme}
      />

      <div className="flex-1 md:pl-[76px] flex flex-col min-w-0">
        <TopBar
          activePage={activePage}
          profile={profile}
          userEmail={userEmail}
          unreadNotificationsCount={unreadNotificationsCount}
          categoryCount={categoryCount}
          globalSyncStatus={globalSyncStatus}
          theme={theme}
          onNavigate={onNavigate}
          onOpenCommandPalette={onOpenCommandPalette}
          onAddReminder={onAddReminder}
          onSyncStatusClick={() => {
            if (globalSyncStatus === 'needs_reconnect') {
              onConnectCalendar();
            } else {
              onNavigate('settings');
            }
          }}
          onToggleTheme={onToggleTheme}
          onSignOut={onSignOut}
        />

        {/* Persistent, friendly Google Calendar Reconnect / Connect Banner */}
        {(showReconnectBanner || showConnectBanner) && (
          <div className="px-4 sm:px-6 lg:px-8 pb-2">
            <div
              role="status"
              className="max-w-[1440px] mx-auto rounded-2xl border border-[var(--accent-primary-border)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] flex items-center justify-center shrink-0">
                  <CalendarCheck2 className="w-[18px] h-[18px]" strokeWidth={1.75} />
                </span>
                <p className="text-[var(--text-primary)] leading-snug">
                  {showReconnectBanner
                    ? `Google Calendar sync is paused — reconnect in one click to push ${
                        pendingSyncCount > 0
                          ? `${pendingSyncCount} queued update${pendingSyncCount === 1 ? '' : 's'}`
                          : 'future updates'
                      } automatically.`
                    : 'Connect Google Calendar so every reminder and payment stays synced on your calendar with 7-day alerts.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={connectingCalendar}
                  onClick={onConnectCalendar}
                  className="min-h-[40px] rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {connectingCalendar
                    ? 'Connecting...'
                    : showReconnectBanner
                      ? 'Reconnect Google Calendar'
                      : 'Connect Google Calendar'}
                </button>
                {showConnectBanner && (
                  <button
                    type="button"
                    onClick={onDismissConnectBanner}
                    aria-label="Dismiss Google Calendar banner"
                    className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace Canvas */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 pt-2 pb-24 md:pb-10 min-w-0">
          {children}
        </main>
      </div>

      <ToastStack toasts={toasts} onDismiss={onDismissToast} />
      <OfflineIndicator />
      <PWAUpdateBanner />
    </div>
  );
};
