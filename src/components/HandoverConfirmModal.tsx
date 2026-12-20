import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, Radio, X } from 'lucide-react';
import { POSITION_LABELS } from '../domain/constants';
import { getStateLabel } from '../domain/rules';
import { TransitionRule } from '../domain/transitions';
import { Strip, SystemConfig } from '../domain/types';

interface HandoverConfirmModalProps {
  strip: Strip;
  rule: TransitionRule;
  warnings: string[];
  config: SystemConfig;
  isOffline: boolean;
  onCancel: () => void;
  onConfirm: (opts: {
    note: string;
    transferPoint?: string;
    transferTimeUtc?: string;
    manualVoiceFallback?: boolean;
  }) => void;
}

/**
 * Safety confirmation dialog for irreversible ATC transitions:
 * - External ACC coordination / transfer out
 * - Takeoff / Airborne
 * - Cleared to Land
 * - Diversion to alternate
 */
export const HandoverConfirmModal: React.FC<HandoverConfirmModalProps> = ({
  strip,
  rule,
  warnings,
  config,
  isOffline,
  onCancel,
  onConfirm,
}) => {
  const [note, setNote] = useState('');
  const [transferPoint, setTransferPoint] = useState(strip.transferPoint || '');
  const [transferTimeUtc, setTransferTimeUtc] = useState(strip.transferTimeUtc || strip.estimatedTime || '');
  const [voiceFallback, setVoiceFallback] = useState(isOffline || config.handoverConfig.degradedMode);

  const isExternalOrArea =
    rule.handoverType === 'APPROACH_AREA' || rule.handoverType === 'EXTERNAL_ACC';
  const nextOwnerLabel =
    rule.newOwner === 'CLOSED'
      ? 'Closed'
      : rule.receivingRole
        ? POSITION_LABELS[rule.receivingRole]
        : POSITION_LABELS[rule.newOwner];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="handover-confirm-title"
    >
      <div className="w-full max-w-md rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-amber-50 dark:bg-amber-950/40">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h2 id="handover-confirm-title" className="font-display text-sm font-bold">
              Confirm Transition — {strip.callsign}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel confirmation"
            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 efs-focus"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-sm text-slate-800 dark:text-slate-200">
          <div className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex items-center justify-between gap-2 font-mono text-xs">
            <span>{getStateLabel(strip.kind, strip.state)}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <strong className="text-sky-700 dark:text-sky-300">{rule.label}</strong>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Receiving Unit</span>
              <strong className="font-mono">{nextOwnerLabel}</strong>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Coordination Message</span>
              <strong className="font-mono">
                {rule.requiredMessage
                  ? strip.isTraining
                    ? `${rule.requiredMessage} (Simulated)`
                    : rule.requiredMessage
                  : 'Internal (None)'}
              </strong>
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="rounded border border-amber-400 bg-amber-50 dark:bg-amber-950/50 dark:border-amber-700 px-3 py-2 space-y-1">
              {warnings.map((w, i) => (
                <p key={i} className="text-xs text-amber-900 dark:text-amber-200 font-medium">
                  {w}
                </p>
              ))}
            </div>
          )}

          {isExternalOrArea && (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs">
                <span className="text-slate-600 dark:text-slate-400 block mb-1">Transfer Point</span>
                <input
                  type="text"
                  value={transferPoint}
                  onChange={(e) => setTransferPoint(e.target.value.toUpperCase())}
                  placeholder="e.g. LUGUR"
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 efs-focus"
                />
              </label>
              <label className="text-xs">
                <span className="text-slate-600 dark:text-slate-400 block mb-1">Transfer Time (UTC)</span>
                <input
                  type="text"
                  value={transferTimeUtc}
                  onChange={(e) => setTransferTimeUtc(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="HHMM"
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 efs-focus"
                />
              </label>
            </div>
          )}

          <label className="text-xs block">
            <span className="text-slate-600 dark:text-slate-400 block mb-1">Controller Note / Reason (Audit)</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional coordination remark"
              className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 efs-focus"
            />
          </label>

          {(isOffline || config.handoverConfig.degradedMode) && (
            <label className="flex items-start gap-2 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-2.5 text-xs text-red-900 dark:text-red-200 cursor-pointer">
              <input
                type="checkbox"
                checked={voiceFallback}
                onChange={(e) => setVoiceFallback(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <strong className="inline-flex items-center gap-1">
                  <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                  Manual Voice Coordination Fallback
                </strong>
                <span className="block opacity-90">
                  Link degraded/offline: confirm verbal coordination completed with {nextOwnerLabel}.
                </span>
              </span>
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 efs-focus"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isOffline && !voiceFallback}
            onClick={() =>
              onConfirm({
                note: note.trim(),
                transferPoint: transferPoint.trim() || undefined,
                transferTimeUtc: transferTimeUtc.trim() || undefined,
                manualVoiceFallback: voiceFallback,
              })
            }
            className="px-4 py-1.5 min-h-[36px] text-xs font-semibold rounded bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white efs-focus"
          >
            Confirm &amp; Execute
          </button>
        </div>
      </div>
    </div>
  );
};
