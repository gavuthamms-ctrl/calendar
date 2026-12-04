import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  section?: string;
  inline?: boolean;
}

interface State {
  hasError: boolean;
  message: string;
}

function sanitizeBoundaryError(error: Error): string {
  const raw = error.message || 'An unexpected error occurred.';
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]')
    .replace(/ya29\.[A-Za-z0-9._\-]+/gi, '[redacted]')
    .slice(0, 240);
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, State> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = sanitizeBoundaryError(error);
    try {
      const parsed = JSON.parse(error.message) as {
        userMessage?: string;
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed.userMessage) {
        message = parsed.userMessage;
      } else if (parsed.error && parsed.operationType) {
        message = `Database ${parsed.operationType} error on ${parsed.path || 'record'}. Please try again.`;
      }
    } catch {
      // Standard error message
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error(
      `ErrorBoundary (${this.props.section || 'root'}) caught:`,
      sanitizeBoundaryError(error)
    );
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          className={
            this.props.inline
              ? 'py-12 px-4 flex items-center justify-center'
              : 'min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6'
          }
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-base font-semibold">
                {this.props.section ? `Unable to display ${this.props.section}` : 'Something went wrong'}
              </h2>
            </div>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words">
              {this.state.message}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              {this.props.inline && (
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Try again
                </button>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  this.props.inline
                    ? 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                <RefreshCw className="w-4 h-4" />
                Reload MyReminder
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
