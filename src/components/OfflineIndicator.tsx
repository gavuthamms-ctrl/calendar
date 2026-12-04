import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:right-auto z-50 flex items-center gap-2.5 rounded-2xl border border-[var(--accent-amber-border)] bg-[var(--bg-surface)] px-4 py-3 text-xs font-medium text-[var(--text-primary)] shadow-[var(--shadow-popover)] max-w-md"
    >
      <span className="w-8 h-8 rounded-xl bg-[var(--accent-amber-soft)] text-[var(--accent-amber-text)] flex items-center justify-center shrink-0">
        <WifiOff className="w-4 h-4" strokeWidth={1.75} />
      </span>
      <span className="leading-snug">
        You&apos;re offline. Showing cached reminders — edits are queued in IndexedDB and will sync automatically when you reconnect.
      </span>
    </div>
  );
};
