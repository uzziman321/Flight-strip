import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface AuthScreenProps {
  onSignIn: () => Promise<void>;
  error: string | null;
  loading: boolean;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onSignIn, error, loading }) => {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <div className="w-full max-w-md rounded-lg border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-6">
        <div className="space-y-2">
          <div className="text-xs font-mono font-semibold text-sky-700 dark:text-sky-400">
            HAAB · Addis Ababa Bole International Airport
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight">
            Electronic Flight Strip
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Real-time control tower strip board supporting Delivery, Ground, Tower, Approach, and Supervisor positions with immutable audit logging.
          </p>
        </div>

        <div className="flex items-start gap-2.5 p-3 rounded-md border border-amber-400/70 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Prototype for requirements, training, and shadow-mode trials alongside paper strips. Not a certified operational ATC system.
          </span>
        </div>

        {error && (
          <div className="p-3 rounded-md border border-red-400 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 text-xs">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={onSignIn}
          disabled={loading}
          className="w-full px-4 py-3 min-h-[46px] text-sm font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white rounded-md disabled:opacity-60 efs-focus"
        >
          {loading ? 'Signing in…' : 'Sign in with Google'}
        </button>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400 flex justify-between">
          <span>DEL 123.7 · GND 121.9</span>
          <span>TWR 118.1 · UTC</span>
        </div>
      </div>
    </div>
  );
};
