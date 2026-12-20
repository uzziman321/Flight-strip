import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('EFS ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let readable = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error) readable = `${parsed.error} (${parsed.operationType} ${parsed.path ?? ''})`;
      } catch {
        // plain text error
      }
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 rounded-lg p-6 space-y-4">
            <h1 className="font-display text-xl font-bold text-red-700 dark:text-red-400">
              Application Error
            </h1>
            <p className="text-sm text-slate-700 dark:text-slate-300 font-mono break-words">
              {readable}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              If operating in shadow mode, revert to paper flight progress strips until resolved.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 rounded-md hover:opacity-90 efs-focus"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
