import React, { useState } from 'react';
import { AlertTriangle, Check, Clock, X } from 'lucide-react';
import { POSITION_LABELS } from '../domain/constants';
import { formatClockFromIso } from '../domain/rules';
import {
  CoordinationMessage,
  CoordinationRequest,
  CoordMessageType,
  HandoverRecord,
  HandoverState,
  PositionRole,
  Strip,
  SystemConfig,
} from '../domain/types';

interface CoordinationBoardProps {
  requests: CoordinationRequest[];
  handovers: HandoverRecord[];
  coordMessages: CoordinationMessage[];
  strips: Strip[];
  config: SystemConfig;
  activeRole: PositionRole;
  onRequestCoord: (
    strip: Strip,
    level: string,
    note: string,
    scope?: 'TOWER_APPROACH' | 'APPROACH_ACC',
  ) => Promise<void>;
  onRespondCoord: (
    req: CoordinationRequest,
    decision: 'CONFIRMED' | 'REJECTED',
    confirmedLevel: string,
    note: string,
  ) => Promise<void>;
  onAcceptHandover: (handoverId: string) => Promise<void>;
  onRejectHandover: (handoverId: string, reason: string) => Promise<void>;
  onCancelHandover: (handoverId: string) => Promise<void>;
  onSendCoordMessage: (
    strip: Strip,
    type: CoordMessageType,
    toUnit: Strip['owner'],
    note: string,
    opts?: {
      neighbourFirCode?: string | null;
      transferPoint?: string | null;
      estimatedTimeUtc?: string | null;
      manualVoiceFallback?: boolean;
    },
  ) => Promise<void>;
  onRespondCoordMessage: (
    messageId: string,
    decision: 'ACP' | 'REJECTED' | 'CNL',
    note: string,
  ) => Promise<void>;
}

export const CoordinationBoard: React.FC<CoordinationBoardProps> = ({
  requests,
  handovers,
  config,
  activeRole,
  onRespondCoord,
  onAcceptHandover,
  onRejectHandover,
  onCancelHandover,
}) => {
  const [confirmLevels, setConfirmLevels] = useState<Record<string, string>>({});
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const pendingApprovals = requests.filter(
    (r) => r.status === 'REQUESTED' && r.scope !== 'APPROACH_ACC',
  );
  const activeHandovers = handovers.filter(
    (h) =>
      h.status === HandoverState.PENDING ||
      h.status === HandoverState.REQUESTED ||
      h.status === HandoverState.TIMED_OUT,
  );
  const timedOutHandovers = activeHandovers.filter((h) => h.status === HandoverState.TIMED_OUT);

  const canRespondApprovals = activeRole === PositionRole.APPROACH;
  const isSupervisor = activeRole === PositionRole.SUPERVISOR;

  const handleRespond = async (req: CoordinationRequest, decision: 'CONFIRMED' | 'REJECTED') => {
    if (respondingId) return;
    setRespondingId(req.id);
    try {
      await onRespondCoord(
        req,
        decision,
        confirmLevels[req.id] ?? req.requestedLevel,
        '',
      );
    } finally {
      setRespondingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Supervisor Timeout Escalations */}
      {timedOutHandovers.length > 0 && (
        <section
          role="alert"
          className="rounded-md border-2 border-amber-500 bg-amber-50 dark:bg-amber-950/50 p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-display text-sm font-bold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Escalated Handover Timeouts ({timedOutHandovers.length}) — Supervisor Review Required
            </span>
          </div>
          <div className="space-y-1.5 text-xs font-mono">
            {timedOutHandovers.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-300 dark:border-amber-800 pt-1.5"
              >
                <span>
                  <strong>{h.callsign}</strong>: {POSITION_LABELS[h.fromOwner]} →{' '}
                  {h.toOwner === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[h.toOwner]} ({h.toState}) ·
                  timed out after {h.timeoutSeconds}s
                </span>
                <span className="text-amber-800 dark:text-amber-300">
                  Requested {formatClockFromIso(h.requestedAtUtc, config.displayTimezone)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active Handovers */}
      <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
            Active Handovers
          </h2>
          <span className="font-mono text-sm font-bold tabular-nums">
            {activeHandovers.length} open
          </span>
        </div>

        {activeHandovers.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
            No pending handovers.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Callsign</th>
                  <th className="py-2 pr-3 font-semibold">Transfer</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeHandovers.map((h) => {
                  const isReceiver = activeRole === h.toOwner && !isSupervisor;
                  const isSender = activeRole === h.fromOwner && !isSupervisor;
                  return (
                    <tr key={h.id} className="align-top">
                      <td className="py-2.5 pr-3 font-mono font-bold whitespace-nowrap">
                        {h.callsign}
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        <div>
                          {POSITION_LABELS[h.fromOwner]} →{' '}
                          {h.toOwner === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[h.toOwner]}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">{h.toState}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            h.status === HandoverState.TIMED_OUT
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-sky-700 dark:text-sky-400'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          {h.status}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isReceiver && h.status !== HandoverState.TIMED_OUT && (
                            <>
                              <button
                                type="button"
                                onClick={() => void onAcceptHandover(h.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded efs-focus"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Accept
                              </button>
                              <button
                                type="button"
                                onClick={() => void onRejectHandover(h.id, 'Unable to accept')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] font-semibold bg-red-700 hover:bg-red-800 text-white rounded efs-focus"
                              >
                                <X className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          )}
                          {isSender && (
                            <button
                              type="button"
                              onClick={() => void onCancelHandover(h.id)}
                              className="px-2.5 py-1 min-h-[32px] font-semibold border border-slate-400 text-slate-700 dark:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800 efs-focus"
                            >
                              Cancel
                            </button>
                          )}
                          {!isReceiver && !isSender && (
                            <span className="text-slate-500 dark:text-slate-400">
                              Awaiting{' '}
                              {h.toOwner === 'CLOSED'
                                ? 'External ACP'
                                : POSITION_LABELS[h.toOwner]}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pending Level Approvals (Tower -> Approach) */}
      <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
            Pending Level Approvals
          </h2>
          <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {pendingApprovals.length} open
          </span>
        </div>

        {pendingApprovals.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
            No pending Tower → Approach level approvals.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Time</th>
                  <th className="py-2 pr-3 font-semibold">Callsign</th>
                  <th className="py-2 pr-3 font-semibold">Level</th>
                  <th className="py-2 pr-3 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pendingApprovals.map((req) => (
                  <tr key={req.id} className="align-top">
                    <td className="py-3 pr-3 font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatClockFromIso(req.requestedAtUtc, config.displayTimezone)}
                    </td>
                    <td className="py-3 pr-3 font-mono font-bold whitespace-nowrap">
                      {req.callsign}
                    </td>
                    <td className="py-3 pr-3 font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                      {req.requestedLevel}
                    </td>
                    <td className="py-3">
                      {canRespondApprovals ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={confirmLevels[req.id] ?? req.requestedLevel}
                            onChange={(e) =>
                              setConfirmLevels((prev) => ({
                                ...prev,
                                [req.id]: e.target.value.toUpperCase(),
                              }))
                            }
                            aria-label={`Confirmed level for ${req.callsign}`}
                            className="w-20 px-2 py-1.5 min-h-[38px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                          />
                          <button
                            type="button"
                            disabled={respondingId === req.id}
                            onClick={() => void handleRespond(req, 'CONFIRMED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded efs-focus"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Confirm</span>
                          </button>
                          <button
                            type="button"
                            disabled={respondingId === req.id}
                            onClick={() => void handleRespond(req, 'REJECTED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white rounded efs-focus"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Awaiting Approach ({config.frequencies.approach})
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
