import React from 'react';
import { AlertCircle, CheckCircle2, Info, RotateCcw, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone?: ToastTone;
  undoLabel?: string;
  onUndo?: () => void | Promise<void>;
}

interface ToastProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_ICON: Record<ToastTone, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertCircle,
  error: AlertCircle,
};

const TONE_ACCENT: Record<ToastTone, string> = {
  info: 'text-[var(--accent-sky)]',
  success: 'text-[var(--accent-emerald)]',
  warning: 'text-[var(--accent-amber)]',
  error: 'text-[var(--accent-rose)]',
};

export const ToastStack: React.FC<ToastProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-20 md:bottom-6 right-4 z-[70] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
    >
      {toasts.map((item) => {
        const tone = item.tone ?? 'info';
        const Icon = TONE_ICON[tone];
        return (
          <div
            key={item.id}
            role={tone === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-strong)] bg-[#121826] dark:bg-[#1e273b] text-white px-4 py-3 text-sm shadow-[var(--shadow-popover)]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Icon className={`w-4 h-4 shrink-0 ${TONE_ACCENT[tone]}`} strokeWidth={1.75} />
              <span className="leading-snug break-words">{item.message}</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {item.onUndo && (
                <button
                  type="button"
                  onClick={() => {
                    void item.onUndo?.();
                    onDismiss(item.id);
                  }}
                  className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{item.undoLabel ?? 'Undo'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onDismiss(item.id)}
                aria-label="Dismiss notification"
                className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
