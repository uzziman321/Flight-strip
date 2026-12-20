import React, { useState } from 'react';
import { AlertTriangle, Check, Clock, Radio, Send, X } from 'lucide-react';
import { POSITION_LABELS } from '../domain/constants';
import { formatClockFromIso } from '../domain/rules';
import {
  CoordinationMessage,
  CoordinationRequest,
  CoordMessageType,
  DepartureState,
  HandoverRecord,
  HandoverState,
  PositionRole,
  Strip,
  StripKind,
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
  coordMessages,
  strips,
  config,
  activeRole,
  onRequestCoord,
  onRespondCoord,
  onAcceptHandover,
  onRejectHandover,
  onCancelHandover,
  onSendCoordMessage,
  onRespondCoordMessage,
}) => {
  const [confirmLevels, setConfirmLevels] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [quickStripId, setQuickStripId] = useState('');
  const [quickLevel, setQuickLevel] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [accStripId, setAccStripId] = useState('');
  const [accLevel, setAccLevel] = useState('');
  const [accNote, setAccNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingAcc, setSendingAcc] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  // Doc 4444 message composer state
  const [msgStripId, setMsgStripId] = useState('');
  const [msgType, setMsgType] = useState<CoordMessageType>('EST');
  const [msgToUnit, setMsgToUnit] = useState<Strip['owner']>(PositionRole.AREA);
  const [msgFir, setMsgFir] = useState('');
  const [msgPoint, setMsgPoint] = useState('');
  const [msgTime, setMsgTime] = useState('');
  const [msgNote, setMsgNote] = useState('');
  const [msgVoice, setMsgVoice] = useState(config.handoverConfig.degradedMode);
  const [sendingMsg, setSendingMsg] = useState(false);

  const pending = requests.filter((r) => r.status === 'REQUESTED');
  const twrAppPending = pending.filter((r) => r.scope !== 'APPROACH_ACC');
  const appAccPending = pending.filter((r) => r.scope === 'APPROACH_ACC');
  const history = requests.filter((r) => r.status !== 'REQUESTED');
  const openStrips = strips.filter((s) => s.owner !== 'CLOSED');
  const eligibleDepartures = openStrips.filter(
    (s) =>
      s.kind === StripKind.DEPARTURE &&
      (s.state === DepartureState.HOLDING || s.state === DepartureState.LINE_UP || s.state === DepartureState.TAXI),
  );
  const eligibleAccStrips = openStrips.filter(
    (s) =>
      s.owner === PositionRole.APPROACH ||
      (s.kind === StripKind.DEPARTURE &&
        (s.state === DepartureState.AIRBORNE ||
          s.state === DepartureState.DEPARTURE_CLIMB ||
          s.state === DepartureState.TO_ACC)),
  );
  const stripById = new Map(strips.map((s) => [s.id, s]));

  const activeHandovers = handovers.filter(
    (h) =>
      h.status === HandoverState.PENDING ||
      h.status === HandoverState.REQUESTED ||
      h.status === HandoverState.TIMED_OUT,
  );
  const timedOutHandovers = activeHandovers.filter((h) => h.status === HandoverState.TIMED_OUT);
  const openMessages = coordMessages.filter((m) => m.status === 'SENT');
  const closedMessages = coordMessages.filter((m) => m.status !== 'SENT').slice(0, 20);

  const canRespondTwrApp = activeRole === PositionRole.APPROACH;
  const canRequestTwrApp = activeRole === PositionRole.TOWER;
  const canRequestAppAcc = activeRole === PositionRole.APPROACH;
  const canRespondAppAcc = activeRole === PositionRole.AREA;
  const isSupervisor = activeRole === PositionRole.SUPERVISOR;

  const handleQuickRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = eligibleDepartures.find((s) => s.id === quickStripId);
    if (!target || sending) return;
    setSending(true);
    try {
      await onRequestCoord(
        target,
        quickLevel || target.clearedLevel || target.requestedLevel || 'F360',
        quickNote,
        'TOWER_APPROACH',
      );
      setQuickStripId('');
      setQuickLevel('');
      setQuickNote('');
    } finally {
      setSending(false);
    }
  };

  const handleAccRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = eligibleAccStrips.find((s) => s.id === accStripId);
    if (!target || sendingAcc) return;
    setSendingAcc(true);
    try {
      await onRequestCoord(
        target,
        accLevel || target.clearedLevel || target.requestedLevel || 'F360',
        accNote,
        'APPROACH_ACC',
      );
      setAccStripId('');
      setAccLevel('');
      setAccNote('');
    } finally {
      setSendingAcc(false);
    }
  };

  const handleRespond = async (req: CoordinationRequest, decision: 'CONFIRMED' | 'REJECTED') => {
    if (respondingId) return;
    setRespondingId(req.id);
    try {
      await onRespondCoord(
        req,
        decision,
        confirmLevels[req.id] ?? req.requestedLevel,
        notes[req.id] ?? '',
      );
    } finally {
      setRespondingId(null);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = openStrips.find((s) => s.id === msgStripId);
    if (!target || sendingMsg) return;
    setSendingMsg(true);
    try {
      await onSendCoordMessage(target, msgType, msgToUnit, msgNote.trim(), {
        neighbourFirCode: msgFir || target.externalFirCode || null,
        transferPoint: msgPoint.trim().toUpperCase() || target.transferPoint || null,
        estimatedTimeUtc: msgTime.trim() || target.transferTimeUtc || target.estimatedTime || null,
        manualVoiceFallback: msgVoice,
      });
      setMsgNote('');
    } finally {
      setSendingMsg(false);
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
              Escalated Handover Timeouts ({timedOutHandovers.length}) — Supervisor Review Required (Never Auto-Accepted)
            </span>
          </div>
          <div className="space-y-1.5 text-xs font-mono">
            {timedOutHandovers.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-300 dark:border-amber-800 pt-1.5">
                <span>
                  <strong>{h.callsign}</strong>: {POSITION_LABELS[h.fromOwner]} →{' '}
                  {h.toOwner === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[h.toOwner]} ({h.toState}) · timed out after {h.timeoutSeconds}s
                </span>
                <span className="text-amber-800 dark:text-amber-300">
                  Requested {formatClockFromIso(h.requestedAtUtc, config.displayTimezone)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active Two-Step Handovers */}
      <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Active Two-Step Handovers
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sender retains ownership until receiver accepts. Same-unit transfers use internal acceptance only; inter-unit transfers attach Doc 4444 messages.
            </p>
          </div>
          <span className="font-mono text-sm font-bold tabular-nums">{activeHandovers.length} open</span>
        </div>

        {activeHandovers.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
            No pending or escalated two-step handovers.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Callsign</th>
                  <th className="py-2 pr-3 font-semibold">Transfer</th>
                  <th className="py-2 pr-3 font-semibold">Type / Msg</th>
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
                      <td className="py-2.5 pr-3 font-mono font-bold whitespace-nowrap">{h.callsign}</td>
                      <td className="py-2.5 pr-3 font-mono">
                        <div>
                          {POSITION_LABELS[h.fromOwner]} →{' '}
                          {h.toOwner === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[h.toOwner]}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {h.fromState} → {h.toState}
                          {h.transferPoint ? ` · ${h.transferPoint}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        {h.handoverType} · {h.requiredMessage ?? 'Internal'}
                        {h.isSimulatedTraining ? ' (SIM)' : ''}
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
                              <input
                                type="text"
                                value={rejectReasons[h.id] ?? ''}
                                onChange={(e) => setRejectReasons((prev) => ({ ...prev, [h.id]: e.target.value }))}
                                placeholder="Reject reason"
                                className="w-28 px-2 py-1 min-h-[32px] text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                              />
                              <button
                                type="button"
                                onClick={() => void onRejectHandover(h.id, rejectReasons[h.id] || 'Unable to accept')}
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
                              Awaiting {h.toOwner === 'CLOSED' ? 'External ACP' : POSITION_LABELS[h.toOwner]}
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

      {/* Doc 4444 Chapter 11 Coordination Messages */}
      <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              ICAO Doc 4444 Ch. 11 Messages (EST / CPL / ACP / LAM / CDN / CNL)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Lead-time check warns when EST/CPL arrives less than {config.handoverConfig.cplLeadTimeMinutes} min before transfer point (local agreement required).
            </p>
          </div>
          <span className="font-mono text-sm font-bold tabular-nums">{openMessages.length} awaiting ACP</span>
        </div>

        {!isSupervisor && (
          <form onSubmit={handleSendMessage} className="grid grid-cols-1 md:grid-cols-6 gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
            <select
              value={msgStripId}
              onChange={(e) => {
                setMsgStripId(e.target.value);
                const found = openStrips.find((s) => s.id === e.target.value);
                if (found) {
                  setMsgFir(found.externalFirCode || '');
                  setMsgPoint(found.transferPoint || '');
                  setMsgTime(found.transferTimeUtc || found.estimatedTime || '');
                }
              }}
              aria-label="Select strip for Doc 4444 message"
              required
              className="md:col-span-2 px-2.5 py-2 min-h-[38px] text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            >
              <option value="">Select flight strip…</option>
              {openStrips.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.callsign} ({s.owner} · {s.state})
                </option>
              ))}
            </select>
            <select
              value={msgType}
              onChange={(e) => setMsgType(e.target.value as CoordMessageType)}
              aria-label="Message type"
              className="px-2.5 py-2 min-h-[38px] text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            >
              {(['EST', 'CPL', 'ACP', 'LAM', 'CDN', 'CNL'] as CoordMessageType[]).map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select
              value={msgToUnit}
              onChange={(e) => setMsgToUnit(e.target.value as Strip['owner'])}
              aria-label="Target unit"
              className="px-2.5 py-2 min-h-[38px] text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            >
              <option value={PositionRole.APPROACH}>Approach</option>
              <option value={PositionRole.AREA}>Area (Addis ACC)</option>
              <option value={PositionRole.EXTERNAL_ACC}>External ACC</option>
              <option value={PositionRole.TOWER}>Tower</option>
            </select>
            <input
              type="text"
              value={msgPoint}
              onChange={(e) => setMsgPoint(e.target.value.toUpperCase())}
              placeholder="Transfer pt"
              aria-label="Transfer point"
              className="px-2.5 py-2 min-h-[38px] text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            />
            <input
              type="text"
              maxLength={4}
              value={msgTime}
              onChange={(e) => setMsgTime(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
              placeholder="UTC hhmm"
              aria-label="Estimate UTC time"
              className="px-2.5 py-2 min-h-[38px] text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            />
            <select
              value={msgFir}
              onChange={(e) => setMsgFir(e.target.value)}
              aria-label="Neighbouring FIR"
              className="md:col-span-2 px-2.5 py-2 min-h-[38px] text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            >
              <option value="">No external FIR (internal inter-unit)</option>
              {config.neighbourFirs.map((f) => (
                <option key={f.id} value={f.icao ?? f.id.toUpperCase()}>
                  {f.name} ({f.icao ?? 'TBD'})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={msgNote}
              onChange={(e) => setMsgNote(e.target.value)}
              placeholder="Coordination note / level change"
              aria-label="Coordination message note"
              className="md:col-span-2 px-2.5 py-2 min-h-[38px] text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
            />
            <label className="inline-flex items-center gap-1.5 text-xs px-2 cursor-pointer">
              <input
                type="checkbox"
                checked={msgVoice}
                onChange={(e) => setMsgVoice(e.target.checked)}
              />
              <Radio className="w-3.5 h-3.5 text-amber-600" />
              <span>Voice</span>
            </label>
            <button
              type="submit"
              disabled={sendingMsg}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded efs-focus"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sendingMsg ? 'Sending…' : 'Transmit'}</span>
            </button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-semibold">Type</th>
                <th className="py-2 pr-3 font-semibold">Callsign</th>
                <th className="py-2 pr-3 font-semibold">From → To</th>
                <th className="py-2 pr-3 font-semibold">Point / Time / Level</th>
                <th className="py-2 pr-3 font-semibold">Flags</th>
                <th className="py-2 pr-3 font-semibold">Status / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {[...openMessages, ...closedMessages].length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center font-sans text-slate-500 dark:text-slate-400">
                    No Doc 4444 coordination messages transmitted yet.
                  </td>
                </tr>
              ) : (
                [...openMessages, ...closedMessages].map((m) => (
                  <tr key={m.id} className="align-top">
                    <td className="py-2 pr-3 font-bold">{m.type}</td>
                    <td className="py-2 pr-3 font-bold whitespace-nowrap">{m.callsign}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {POSITION_LABELS[m.fromUnit]} → {m.toUnit === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[m.toUnit]}
                      {m.neighbourFirCode ? ` (${m.neighbourFirCode})` : ''}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {m.transferPoint || '—'} · {m.estimatedTimeUtc || '—'}Z · {m.clearedLevel || '—'} · SSR {m.squawk || '—'}
                    </td>
                    <td className="py-2 pr-3 text-[11px]">
                      {m.leadTimeLateWarning && (
                        <span className="inline-block mr-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200 font-sans font-semibold">
                          LATE ({m.leadTimeMinutes}m)
                        </span>
                      )}
                      {m.isSimulatedTraining && (
                        <span className="inline-block mr-1 px-1.5 py-0.5 rounded bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-200 font-sans font-semibold">
                          LOCAL SIM
                        </span>
                      )}
                      {m.manualVoiceFallback && (
                        <span className="inline-block px-1.5 py-0.5 rounded bg-red-100 text-red-900 dark:bg-red-900/50 dark:text-red-200 font-sans font-semibold">
                          VOICE
                        </span>
                      )}
                    </td>
                    <td className="py-2">
                      {m.status === 'SENT' && !isSupervisor ? (
                        <div className="flex flex-wrap items-center gap-1.5 font-sans">
                          <button
                            type="button"
                            onClick={() => void onRespondCoordMessage(m.id, 'ACP', '')}
                            className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold efs-focus"
                          >
                            ACP
                          </button>
                          <button
                            type="button"
                            onClick={() => void onRespondCoordMessage(m.id, 'REJECTED', 'Rejected')}
                            className="px-2 py-1 rounded bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold efs-focus"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => void onRespondCoordMessage(m.id, 'CNL', 'Cancelled')}
                            className="px-2 py-1 rounded border border-slate-400 text-slate-700 dark:text-slate-200 text-[11px] font-semibold efs-focus"
                          >
                            CNL
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`font-semibold ${
                            m.status === 'ACCEPTED'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : m.status === 'REJECTED' || m.status === 'TIMED_OUT'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {m.status}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Tower Quick Request Panel */}
      {canRequestTwrApp && (
        <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Tower → Approach Level Request
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Request departure FL approval from Approach ({config.frequencies.approach}) on route and time for aircraft at Taxi, Holding, or Line-up.
            </p>
          </div>
          <form onSubmit={handleQuickRequest} className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={quickStripId}
              onChange={(e) => {
                setQuickStripId(e.target.value);
                const found = eligibleDepartures.find((s) => s.id === e.target.value);
                if (found) setQuickLevel(found.clearedLevel || found.requestedLevel || '');
              }}
              aria-label="Select departure strip"
              className="px-3 py-2 min-h-[42px] text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              required
            >
              <option value="">Select departure…</option>
              {eligibleDepartures.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.callsign} ({s.state} · {s.requestedLevel || '—'})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={quickLevel}
              onChange={(e) => setQuickLevel(e.target.value.toUpperCase())}
              placeholder="Requested level (e.g. F380)"
              aria-label="Requested level"
              className="px-3 py-2 min-h-[42px] text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              required
            />
            <input
              type="text"
              value={quickNote}
              onChange={(e) => setQuickNote(e.target.value)}
              placeholder="Route / time note (optional)"
              aria-label="Note"
              className="px-3 py-2 min-h-[42px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
            />
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[42px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md efs-focus"
            >
              <Send className="w-4 h-4" />
              <span>{sending ? 'Sending…' : 'Send to APP'}</span>
            </button>
          </form>
        </section>
      )}

      {/* Approach → Area Quick Request Panel */}
      {canRequestAppAcc && (
        <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Approach → Area (ACC) Level Request
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Forward FL, route, and time coordination to Area Control ({config.frequencies.area}) for climbing departures or Approach-owned traffic.
            </p>
          </div>
          <form onSubmit={handleAccRequest} className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={accStripId}
              onChange={(e) => {
                setAccStripId(e.target.value);
                const found = eligibleAccStrips.find((s) => s.id === e.target.value);
                if (found) setAccLevel(found.clearedLevel || found.requestedLevel || '');
              }}
              aria-label="Select strip for Area coordination"
              className="px-3 py-2 min-h-[42px] text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              required
            >
              <option value="">Select Approach flight…</option>
              {eligibleAccStrips.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.callsign} ({s.state} · {s.clearedLevel || s.requestedLevel || '—'})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={accLevel}
              onChange={(e) => setAccLevel(e.target.value.toUpperCase())}
              placeholder="Requested FL (e.g. F400)"
              aria-label="Requested Area level"
              className="px-3 py-2 min-h-[42px] text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              required
            />
            <input
              type="text"
              value={accNote}
              onChange={(e) => setAccNote(e.target.value)}
              placeholder="Estimate / fix / route note"
              aria-label="Area coordination note"
              className="px-3 py-2 min-h-[42px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
            />
            <button
              type="submit"
              disabled={sendingAcc}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[42px] text-sm font-semibold bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white rounded-md efs-focus"
            >
              <Send className="w-4 h-4" />
              <span>{sendingAcc ? 'Sending…' : 'Send to AREA'}</span>
            </button>
          </form>
        </section>
      )}

      {/* Pending Request Boards (LIDO COORDINATION OUT columns) */}
      {[
        {
          id: 'twr-app',
          title: `COORDINATION OUT — Tower → Approach (${twrAppPending.length})`,
          subtitle: 'Departures cannot transition to AIRBORNE until Approach confirms the level.',
          rows: twrAppPending,
          actLabel: 'to APP',
          canRespond: canRespondTwrApp,
          waitingLabel: `Awaiting Approach (${config.frequencies.approach})`,
          emptyText: 'No pending Tower → Approach requests.',
        },
        {
          id: 'app-area',
          title: `COORDINATION OUT — Approach → Area (${appAccPending.length})`,
          subtitle: 'Further FL, route, and time coordination confirmed by Area Control (Addis ACC).',
          rows: appAccPending,
          actLabel: 'to AREA',
          canRespond: canRespondAppAcc,
          waitingLabel: `Awaiting Area (${config.frequencies.area})`,
          emptyText: 'No pending Approach → Area requests.',
        },
      ].map((board) => (
        <section
          key={board.id}
          className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                {board.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{board.subtitle}</p>
            </div>
            <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {board.rows.length} open
            </span>
          </div>

          {board.rows.length === 0 ? (
            <p className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
              {board.emptyText}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-semibold">TIME</th>
                    <th className="py-2 pr-3 font-semibold">ACT</th>
                    <th className="py-2 pr-3 font-semibold">CALLSIGN</th>
                    <th className="py-2 pr-3 font-semibold">TYPE</th>
                    <th className="py-2 pr-3 font-semibold">ROUTE / RWY</th>
                    <th className="py-2 pr-3 font-semibold">REQ / PRV</th>
                    <th className="py-2 pr-3 font-semibold">CONFIRM / ACTION</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {board.rows.map((req) => {
                    const matchedStrip = stripById.get(req.stripId);
                    return (
                      <tr key={req.id} className="align-top">
                        <td className="py-3 pr-3 font-mono text-xs tabular-nums whitespace-nowrap">
                          {formatClockFromIso(req.requestedAtUtc, config.displayTimezone)}
                        </td>
                        <td className="py-3 pr-3 font-mono text-xs font-semibold whitespace-nowrap text-sky-800 dark:text-sky-300">
                          {board.actLabel}
                        </td>
                        <td className="py-3 pr-3 font-mono font-bold whitespace-nowrap">
                          {req.callsign}
                        </td>
                        <td className="py-3 pr-3 font-mono text-xs whitespace-nowrap">
                          XFL
                        </td>
                        <td className="py-3 pr-3 font-mono text-xs">
                          <div>{req.route || '—'}</div>
                          <div className="text-slate-500 dark:text-slate-400">
                            RWY {req.runway || '—'}
                            {req.note ? ` · ${req.note}` : ''}
                          </div>
                        </td>
                        <td className="py-3 pr-3 font-mono text-xs tabular-nums whitespace-nowrap">
                          <div className="font-bold">To {req.requestedLevel}</div>
                          <div className="text-slate-500 dark:text-slate-400">
                            Prv {matchedStrip?.clearedLevel || matchedStrip?.requestedLevel || '—'}
                          </div>
                        </td>
                        <td className="py-3">
                          {board.canRespond ? (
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
                              <input
                                type="text"
                                value={notes[req.id] ?? ''}
                                onChange={(e) =>
                                  setNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                                }
                                placeholder="Note"
                                aria-label={`Coordination note for ${req.callsign}`}
                                className="w-36 px-2 py-1.5 min-h-[38px] text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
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
                              {board.waitingLabel}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}

      {/* Resolution History */}
      <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
          Level Coordination History ({history.length})
        </h2>
        {history.length === 0 ? (
          <p className="py-4 text-xs text-slate-500 dark:text-slate-400">No resolved requests yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Scope</th>
                  <th className="py-2 pr-3">Callsign</th>
                  <th className="py-2 pr-3">Decision</th>
                  <th className="py-2 pr-3">Level</th>
                  <th className="py-2 pr-3">Responded</th>
                  <th className="py-2 pr-3">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {history.map((req) => (
                  <tr key={req.id}>
                    <td className="py-2 pr-3 font-semibold whitespace-nowrap">
                      {req.scope === 'APPROACH_ACC' ? 'APP→AREA' : 'TWR→APP'}
                    </td>
                    <td className="py-2 pr-3 font-bold">{req.callsign}</td>
                    <td className={`py-2 pr-3 font-semibold ${req.status === 'CONFIRMED' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {req.status}
                    </td>
                    <td className="py-2 pr-3">{req.confirmedLevel || req.requestedLevel}</td>
                    <td className="py-2 pr-3">{formatClockFromIso(req.respondedAtUtc, config.displayTimezone)}</td>
                    <td className="py-2 pr-3 font-sans">{req.note || '—'}</td>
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
