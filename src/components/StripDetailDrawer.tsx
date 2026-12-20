import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Link2,
  MessageSquare,
  Radio,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { resolveAirportCode } from '../domain/airportCodes';
import { POSITION_LABELS } from '../domain/constants';
import {
  canCorrectLastStep,
  convertInputTimeToUtcHhmm,
  formatClockFromIso,
  formatHhmm,
  getNextStep,
  getStateLabel,
  getStripAppearance,
} from '../domain/rules';
import {
  CoordinationMessage,
  CoordMessageType,
  DepartureState,
  PositionRole,
  Side,
  Strip,
  StripKind,
  SystemConfig,
} from '../domain/types';

interface StripDetailDrawerProps {
  strip: Strip | null;
  config: SystemConfig;
  activeRole: PositionRole;
  coordMessages?: CoordinationMessage[];
  isOffline?: boolean;
  onClose: () => void;
  onSaveFields: (strip: Strip, patch: Partial<Strip>) => Promise<void>;
  onAdvance: (strip: Strip) => Promise<void>;
  onCorrectLastStep: (strip: Strip, reason: string) => Promise<void>;
  onRequestCoord: (strip: Strip, level: string, note: string) => Promise<void>;
  onSendCoordMessage?: (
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
  onRespondCoordMessage?: (
    messageId: string,
    decision: 'ACP' | 'REJECTED' | 'CNL',
    note: string,
  ) => Promise<void>;
  onCreateTurnaround?: (
    arrivalStrip: Strip,
    callsign: string,
    ades: string,
    etdUtc: string,
  ) => Promise<void>;
  onSetEditLock?: (stripId: string, field: string | null) => Promise<void>;
}

export const StripDetailDrawer: React.FC<StripDetailDrawerProps> = ({
  strip,
  config,
  activeRole,
  coordMessages = [],
  isOffline = false,
  onClose,
  onSaveFields,
  onAdvance,
  onCorrectLastStep,
  onRequestCoord,
  onSendCoordMessage,
  onRespondCoordMessage,
  onCreateTurnaround,
  onSetEditLock,
}) => {
  const [clearedLevel, setClearedLevel] = useState('');
  const [runway, setRunway] = useState('');
  const [squawk, setSquawk] = useState('');
  const [side, setSide] = useState<Side>('');
  const [takeoffPosition, setTakeoffPosition] = useState('');
  const [stand, setStand] = useState('');
  const [taxiRoute, setTaxiRoute] = useState('');
  const [externalFirCode, setExternalFirCode] = useState('');
  const [transferPoint, setTransferPoint] = useState('');
  const [transferTimeUtc, setTransferTimeUtc] = useState('');
  const [alternateAerodrome, setAlternateAerodrome] = useState('');
  const [remarks, setRemarks] = useState('');
  const [adep, setAdep] = useState('');
  const [ades, setAdes] = useState('');
  const [startupReq, setStartupReq] = useState('');
  const [startupIss, setStartupIss] = useState('');
  const [coordLevel, setCoordLevel] = useState('');
  const [coordNote, setCoordNote] = useState('');
  const [correctReason, setCorrectReason] = useState('');

  // Doc 4444 message quick send
  const [msgType, setMsgType] = useState<CoordMessageType>('EST');
  const [msgToUnit, setMsgToUnit] = useState<Strip['owner']>(PositionRole.AREA);
  const [msgNote, setMsgNote] = useState('');
  const [msgVoice, setMsgVoice] = useState(false);

  // Turnaround linkage
  const [turnCallsign, setTurnCallsign] = useState('');
  const [turnAdes, setTurnAdes] = useState('');
  const [turnEtd, setTurnEtd] = useState('');

  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<'advance' | 'coord' | 'correct' | 'msg' | 'turnaround' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const [showMore, setShowMore] = useState(false);

  const stripId = strip?.id ?? null;

  useEffect(() => {
    if (!strip) {
      setLoadedVersion(null);
      return;
    }
    setClearedLevel(strip.clearedLevel || strip.requestedLevel || '');
    setRunway(strip.runway || '');
    setSquawk(strip.squawk || '');
    setSide(strip.side || '');
    setTakeoffPosition(strip.takeoffPosition || '');
    setStand(strip.stand || '');
    setTaxiRoute(strip.taxiRoute || '');
    setExternalFirCode(strip.externalFirCode || '');
    setTransferPoint(strip.transferPoint || '');
    setTransferTimeUtc(strip.transferTimeUtc || '');
    setAlternateAerodrome(strip.alternateAerodrome || '');
    setRemarks(strip.remarks || '');
    setAdep(strip.adep || '');
    setAdes(strip.ades || '');
    setStartupReq(formatHhmm(strip.startupTime?.requested, config.displayTimezone));
    setStartupIss(formatHhmm(strip.startupTime?.issued, config.displayTimezone));
    setCoordLevel(strip.clearedLevel || strip.requestedLevel || '');
    setCoordNote('');
    setCorrectReason('');
    setMsgNote('');
    setMsgVoice(isOffline || config.handoverConfig.degradedMode);
    setMsgToUnit(strip.owner === PositionRole.APPROACH ? PositionRole.AREA : PositionRole.APPROACH);
    setTurnCallsign('');
    setTurnAdes(strip.adep && strip.adep !== 'HAAB' ? strip.adep : '');
    setTurnEtd('');
    setFormError(null);
    setLoadedVersion(strip.version);
    setShowMore(false);
    // Reset only when switching strips or display timezone so live updates never wipe unsaved edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripId, config.displayTimezone]);

  // Soft edit lock while drawer is open
  useEffect(() => {
    if (!stripId || !onSetEditLock) return;
    if (activeRole === PositionRole.SUPERVISOR) return;
    void onSetEditLock(stripId, 'drawer');
    return () => {
      void onSetEditLock(stripId, null);
    };
  }, [stripId, activeRole, onSetEditLock]);

  if (!strip) return null;

  const isSupervisor = activeRole === PositionRole.SUPERVISOR;
  const isClosed = strip.owner === 'CLOSED';
  const isTower = activeRole === PositionRole.TOWER;
  const isPendingHandover = strip.pendingHandoverStatus === 'PENDING' || strip.pendingHandoverStatus === 'REQUESTED';
  const nextStep = getNextStep(strip);
  const appearance = getStripAppearance(strip, config);
  const canCorrect = canCorrectLastStep(strip, activeRole, config).allowed;
  const canRequestCoord =
    strip.kind === StripKind.DEPARTURE &&
    isTower &&
    !isClosed &&
    (strip.state === DepartureState.HOLDING || strip.state === DepartureState.LINE_UP || strip.state === DepartureState.TAXI);
  const canLinkTurnaround =
    strip.kind === StripKind.ARRIVAL &&
    !strip.linkedStripId &&
    !isSupervisor &&
    !isClosed &&
    Boolean(onCreateTurnaround);
  const stripMessages = coordMessages.filter((m) => m.stripId === strip.id);

  const versionChanged = loadedVersion !== null && strip.version > loadedVersion;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const patch: Partial<Strip> = {};
      if (clearedLevel.trim().toUpperCase() !== strip.clearedLevel) {
        patch.clearedLevel = clearedLevel.trim().toUpperCase();
      }
      if (runway.trim().toUpperCase() !== strip.runway) {
        patch.runway = runway.trim().toUpperCase();
      }
      if (side !== strip.side) {
        patch.side = side;
      }
      if (takeoffPosition.trim().toUpperCase() !== strip.takeoffPosition) {
        patch.takeoffPosition = takeoffPosition.trim().toUpperCase();
      }
      if (stand.trim().toUpperCase() !== (strip.stand || '')) {
        patch.stand = stand.trim().toUpperCase();
      }
      if (taxiRoute.trim().toUpperCase() !== (strip.taxiRoute || '')) {
        patch.taxiRoute = taxiRoute.trim().toUpperCase();
      }
      if (externalFirCode.trim().toUpperCase() !== (strip.externalFirCode || '')) {
        patch.externalFirCode = externalFirCode.trim().toUpperCase();
      }
      if (transferPoint.trim().toUpperCase() !== (strip.transferPoint || '')) {
        patch.transferPoint = transferPoint.trim().toUpperCase();
      }
      if (transferTimeUtc.trim() !== (strip.transferTimeUtc || '')) {
        if (transferTimeUtc.trim() && !/^([01]\d|2[0-3])[0-5]\d$/.test(transferTimeUtc.trim())) {
          setFormError(`Invalid Transfer Time "${transferTimeUtc}". Enter 4-digit UTC hhmm (0000–2359).`);
          return;
        }
        patch.transferTimeUtc = transferTimeUtc.trim();
      }
      if (alternateAerodrome.trim().toUpperCase() !== (strip.alternateAerodrome || '')) {
        patch.alternateAerodrome = alternateAerodrome.trim().toUpperCase();
      }
      if (remarks.trim() !== strip.remarks) {
        patch.remarks = remarks.trim();
      }
      if (adep.trim().toUpperCase() !== strip.adep) {
        const res = resolveAirportCode(adep);
        patch.adep = res.code;
        patch.adepUnknown = res.unknown;
      }
      if (ades.trim().toUpperCase() !== strip.ades) {
        const res = resolveAirportCode(ades);
        patch.ades = res.code;
        patch.adesUnknown = res.unknown;
      }
      if (strip.kind === StripKind.DEPARTURE) {
        let reqUtc = '';
        let issUtc = '';
        if (startupReq.trim()) {
          reqUtc = convertInputTimeToUtcHhmm(startupReq.trim(), config.displayTimezone);
          if (!reqUtc) {
            setFormError(`Invalid Box F Req time "${startupReq}". Enter 4 digits hhmm (0000–2359).`);
            return;
          }
        }
        if (startupIss.trim()) {
          issUtc = convertInputTimeToUtcHhmm(startupIss.trim(), config.displayTimezone);
          if (!issUtc) {
            setFormError(`Invalid Box F Issued time "${startupIss}". Enter 4 digits hhmm (0000–2359).`);
            return;
          }
        }
        if (reqUtc !== (strip.startupTime?.requested || '') || issUtc !== (strip.startupTime?.issued || '')) {
          patch.startupTime = { requested: reqUtc, issued: issUtc };
        }
      }
      // Squawk ONLY sent when changed by Tower
      if (isTower && squawk.trim() !== strip.squawk) {
        if (squawk.trim() && !/^[0-7]{4}$/.test(squawk.trim())) {
          setFormError(`Invalid squawk "${squawk.trim()}". Must be 4 octal digits (0–7).`);
          return;
        }
        patch.squawk = squawk.trim();
      }
      if (Object.keys(patch).length > 0) {
        await onSaveFields(strip, patch);
        setLoadedVersion(strip.version + 1);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceClick = async () => {
    setBusyAction('advance');
    try {
      await onAdvance(strip);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCoordClick = async () => {
    setBusyAction('coord');
    try {
      await onRequestCoord(strip, coordLevel || strip.requestedLevel || 'F360', coordNote);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCorrectClick = async () => {
    setBusyAction('correct');
    try {
      await onCorrectLastStep(strip, correctReason);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendDoc4444 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSendCoordMessage) return;
    setBusyAction('msg');
    try {
      await onSendCoordMessage(strip, msgType, msgToUnit, msgNote.trim(), {
        neighbourFirCode: externalFirCode || strip.externalFirCode || null,
        transferPoint: transferPoint || strip.transferPoint || null,
        estimatedTimeUtc: transferTimeUtc || strip.transferTimeUtc || strip.estimatedTime || null,
        manualVoiceFallback: msgVoice,
      });
      setMsgNote('');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTurnaroundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateTurnaround) return;
    if (!turnCallsign.trim() || !turnAdes.trim()) {
      setFormError('Enter both outbound callsign and ADES ICAO code to link a turnaround departure.');
      return;
    }
    setBusyAction('turnaround');
    setFormError(null);
    try {
      await onCreateTurnaround(strip, turnCallsign.trim().toUpperCase(), turnAdes.trim().toUpperCase(), turnEtd.trim());
      setTurnCallsign('');
      setTurnEtd('');
    } finally {
      setBusyAction(null);
    }
  };

  const hasUnknownAirport = Boolean(strip.adepUnknown || strip.adesUnknown);
  const pendingMsgCount = stripMessages.filter((m) => m.status === 'SENT').length;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/50" role="dialog" aria-modal="true" aria-label={`Edit strip ${strip.callsign}`}>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 h-full overflow-y-auto border-l border-slate-300 dark:border-slate-700 flex flex-col">
        {/* Header */}
        <div className={`${appearance.cssClass} px-5 py-4 flex items-start justify-between gap-3 border-b efs-strip-cell`}>
          <div>
            <div className="text-xs font-mono font-semibold opacity-80">
              {appearance.textTag} · {getStateLabel(strip.kind, strip.state)} ·{' '}
              {strip.owner === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[strip.owner]}
              {strip.isTraining ? ' · LOCAL SIM' : ''}
            </div>
            <h2 className="font-display text-2xl font-bold font-mono tracking-tight">
              {strip.callsign}
            </h2>
            <p className="text-xs font-mono opacity-90">
              {strip.aircraftType}/{strip.wakeCategory} · {strip.adep} → {strip.ades} · {strip.sidStar || 'DCT'} · POB {strip.personsOnBoard}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail panel"
            className="p-2 rounded-md bg-white/60 hover:bg-white/90 text-slate-900 efs-focus min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-6 flex-1">
          {strip.degradedVoiceCoord && (
            <div className="flex items-center gap-2 p-3 rounded-md bg-amber-100 dark:bg-amber-950/60 border border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-200 text-xs font-semibold">
              <Radio className="w-4 h-4 shrink-0" />
              <span>Manual voice coordination fallback recorded on this strip (degraded operation).</span>
            </div>
          )}

          {isPendingHandover && (
            <div className="flex items-center gap-2 p-3 rounded-md bg-sky-100 dark:bg-sky-950/60 border border-sky-400 dark:border-sky-700 text-sky-950 dark:text-sky-200 text-xs font-semibold">
              <span>
                Pending handover to{' '}
                <strong>
                  {strip.pendingToOwner === 'CLOSED'
                    ? 'Closed'
                    : strip.pendingToOwner
                      ? POSITION_LABELS[strip.pendingToOwner]
                      : 'next unit'}
                </strong>{' '}
                ({strip.pendingToState}). Sender retains ownership until accepted.
              </span>
            </div>
          )}

          {strip.linkedCallsign && (
            <div className="flex items-center gap-2 p-2.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-mono">
              <Link2 className="w-4 h-4 shrink-0 text-sky-700 dark:text-sky-400" />
              <span>
                Turnaround linked with <strong>{strip.linkedCallsign}</strong>
                {strip.stand ? ` · Stand ${strip.stand}` : ''}
              </span>
            </div>
          )}

          {(strip.adepUnknown || strip.adesUnknown) && (
            <div className="flex items-center gap-2 p-3 rounded-md bg-amber-100 dark:bg-amber-950/60 border border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-200 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Unrecognised airport code flagged during import. Confirm ICAO codes below and save to clear flag.</span>
            </div>
          )}

          {versionChanged && (
            <div className="flex items-center justify-between gap-2 p-3 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-200 text-xs">
              <span>This strip was updated by another controller (v{strip.version}). Your draft edits were preserved.</span>
              <button
                type="button"
                onClick={() => {
                  setClearedLevel(strip.clearedLevel || strip.requestedLevel || '');
                  setRunway(strip.runway || '');
                  setSquawk(strip.squawk || '');
                  setSide(strip.side || '');
                  setTakeoffPosition(strip.takeoffPosition || '');
                  setStand(strip.stand || '');
                  setTaxiRoute(strip.taxiRoute || '');
                  setExternalFirCode(strip.externalFirCode || '');
                  setTransferPoint(strip.transferPoint || '');
                  setTransferTimeUtc(strip.transferTimeUtc || '');
                  setAlternateAerodrome(strip.alternateAerodrome || '');
                  setRemarks(strip.remarks || '');
                  setAdep(strip.adep || '');
                  setAdes(strip.ades || '');
                  setStartupReq(formatHhmm(strip.startupTime?.requested, config.displayTimezone));
                  setStartupIss(formatHhmm(strip.startupTime?.issued, config.displayTimezone));
                  setLoadedVersion(strip.version);
                  setFormError(null);
                }}
                className="underline font-semibold shrink-0 efs-focus"
              >
                Reload
              </button>
            </div>
          )}

          {formError && (
            <div role="alert" className="flex items-center gap-2 p-3 rounded-md bg-red-50 dark:bg-red-950/60 border border-red-400 dark:border-red-700 text-red-900 dark:text-red-200 text-xs font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Core Edit Form (Simple Default View) */}
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Cleared Level
                  {strip.requestedLevel ? (
                    <span className="ml-1.5 font-normal font-mono text-slate-500 dark:text-slate-400">
                      (Req {strip.requestedLevel})
                    </span>
                  ) : null}
                </span>
                <input
                  type="text"
                  value={clearedLevel}
                  disabled={isSupervisor || isClosed}
                  onChange={(e) => setClearedLevel(e.target.value)}
                  placeholder="F360 or A110"
                  className="w-full px-3 py-2 min-h-[40px] font-mono uppercase text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                />
              </label>

              {strip.kind !== StripKind.OVERFLIGHT && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Runway</span>
                  <select
                    value={runway}
                    disabled={isSupervisor || isClosed}
                    onChange={(e) => setRunway(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                  >
                    <option value="">Unassigned</option>
                    {config.activeRunways.map((r) => (
                      <option key={r} value={r}>{r} (Active)</option>
                    ))}
                    {config.closedRunways.map((r) => (
                      <option key={r} value={r}>{r} (Closed)</option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Squawk
                  {!isTower && (
                    <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">(Tower only)</span>
                  )}
                </span>
                <input
                  type="text"
                  maxLength={4}
                  value={squawk}
                  disabled={!isTower || isClosed}
                  onChange={(e) => setSquawk(e.target.value.replace(/[^0-7]/g, '').slice(0, 4))}
                  placeholder={isTower ? 'e.g. 4210' : 'Tower only'}
                  className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">ETD / ETA (UTC)</span>
                <div className="px-3 py-2 min-h-[40px] flex items-center font-mono tabular-nums text-sm bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-300">
                  {strip.actualTime || strip.estimatedTime ? `${strip.actualTime || strip.estimatedTime}Z` : '—'}
                </div>
              </label>

              {hasUnknownAirport && (
                <>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">ADEP (ICAO)</span>
                    <input
                      type="text"
                      maxLength={8}
                      value={adep}
                      disabled={isSupervisor || isClosed}
                      onChange={(e) => setAdep(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 min-h-[40px] font-mono text-sm bg-white dark:bg-slate-950 border border-amber-400 dark:border-amber-600 rounded-md disabled:opacity-60 efs-focus"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">ADES (ICAO)</span>
                    <input
                      type="text"
                      maxLength={8}
                      value={ades}
                      disabled={isSupervisor || isClosed}
                      onChange={(e) => setAdes(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 min-h-[40px] font-mono text-sm bg-white dark:bg-slate-950 border border-amber-400 dark:border-amber-600 rounded-md disabled:opacity-60 efs-focus"
                    />
                  </label>
                </>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Remarks</span>
              <textarea
                rows={2}
                value={remarks}
                disabled={isSupervisor || isClosed}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional note…"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
              />
            </label>

            <div className="flex flex-wrap items-center gap-2.5">
              {!isSupervisor && !isClosed && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 min-h-[40px] text-sm font-semibold bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 rounded-md hover:opacity-90 disabled:opacity-50 efs-focus"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              )}

              {!isSupervisor && !isClosed && !isPendingHandover && nextStep && strip.owner === activeRole && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleAdvanceClick()}
                  className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md efs-focus"
                >
                  <span>{busyAction === 'advance' ? 'Moving…' : nextStep.label}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Collapsible Secondary Fields */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowMore((prev) => !prev)}
                aria-expanded={showMore}
                className="w-full flex items-center justify-between py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 efs-focus"
              >
                <span className="inline-flex items-center gap-1.5">
                  {showMore ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  More details &amp; tools
                  {pendingMsgCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 font-mono text-[10px]">
                      {pendingMsgCount} msg
                    </span>
                  )}
                </span>
                <span className="font-normal opacity-75">{showMore ? 'Hide' : 'Show'}</span>
              </button>

              {showMore && (
                <div className="pt-3 space-y-4">
                  {/* Flight Metadata Summary */}
                  <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">TAS / Speed / RVSM</div>
                        <div className="font-semibold">
                          {strip.tas || '—'} / {strip.climbOrDescendSpeed || '—'} / {strip.rvsm ? 'RVSM' : 'NON-RVSM'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Endurance / Ref</div>
                        <div className="font-semibold">{strip.fuelEndurance || '—'} / {strip.atcRefNumber || '—'}</div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">TWR→APP / APP→ACC</div>
                        <div className="font-semibold">
                          {strip.coordinationStatus} / {strip.accCoordinationStatus}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Version</div>
                        <div className="font-semibold">v{strip.version}</div>
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Route</div>
                      <div className="font-mono break-words">{strip.route || '—'}</div>
                    </div>
                    {strip.lastTransfer && (
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] space-y-0.5">
                        <div className="font-sans font-semibold text-slate-700 dark:text-slate-300">
                          Last Transfer of Control
                        </div>
                        <div>
                          {POSITION_LABELS[strip.lastTransfer.transferringUnit]} →{' '}
                          {strip.lastTransfer.acceptingUnit === 'CLOSED'
                            ? 'CLOSED'
                            : POSITION_LABELS[strip.lastTransfer.acceptingUnit]}{' '}
                          · {strip.lastTransfer.method}
                        </div>
                        <div>
                          {strip.lastTransfer.transferPoint || '—'} · {strip.lastTransfer.transferLevel || '—'} ·{' '}
                          {strip.lastTransfer.transferTimeUtc || '—'}Z ·{' '}
                          {strip.lastTransfer.acceptedAtUtc
                            ? formatClockFromIso(strip.lastTransfer.acceptedAtUtc, config.displayTimezone)
                            : '—'}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Secondary Editable Fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {!hasUnknownAirport && (
                      <>
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">ADEP (ICAO)</span>
                          <input
                            type="text"
                            maxLength={8}
                            value={adep}
                            disabled={isSupervisor || isClosed}
                            onChange={(e) => setAdep(e.target.value.toUpperCase())}
                            className="w-full px-2.5 py-2 min-h-[38px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">ADES (ICAO)</span>
                          <input
                            type="text"
                            maxLength={8}
                            value={ades}
                            disabled={isSupervisor || isClosed}
                            onChange={(e) => setAdes(e.target.value.toUpperCase())}
                            className="w-full px-2.5 py-2 min-h-[38px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                          />
                        </label>
                      </>
                    )}

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Takeoff Position</span>
                      <select
                        value={takeoffPosition}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setTakeoffPosition(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      >
                        <option value="">Unassigned</option>
                        {config.takeoffPositions.map((p) => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Parking Stand</span>
                      <input
                        type="text"
                        value={stand}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setStand(e.target.value.toUpperCase())}
                        placeholder="e.g. B12"
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono uppercase text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Taxi Route / HP</span>
                      <input
                        type="text"
                        value={taxiRoute}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setTaxiRoute(e.target.value.toUpperCase())}
                        placeholder="e.g. A-B-C HP 07L"
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono uppercase text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Side (West / East)</span>
                      <select
                        value={side}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setSide(e.target.value as Side)}
                        className="w-full px-2.5 py-2 min-h-[38px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      >
                        <option value="">None (Local)</option>
                        <option value="W">West (W)</option>
                        <option value="E">East (E)</option>
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Neighbouring FIR</span>
                      <select
                        value={externalFirCode}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setExternalFirCode(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      >
                        <option value="">None / Domestic</option>
                        {config.neighbourFirs.map((fir) => {
                          const code = fir.icao ?? fir.id.toUpperCase();
                          return (
                            <option key={fir.id} value={code}>
                              {fir.name} ({fir.icao ?? 'TBD'})
                            </option>
                          );
                        })}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Alternate (ICAO)</span>
                      <input
                        type="text"
                        maxLength={8}
                        value={alternateAerodrome}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setAlternateAerodrome(e.target.value.toUpperCase())}
                        placeholder="e.g. HADR / HDAM"
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Transfer Point</span>
                      <input
                        type="text"
                        value={transferPoint}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setTransferPoint(e.target.value.toUpperCase())}
                        placeholder="LUGUR"
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Transfer (UTC)</span>
                      <input
                        type="text"
                        maxLength={4}
                        value={transferTimeUtc}
                        disabled={isSupervisor || isClosed}
                        onChange={(e) => setTransferTimeUtc(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                        placeholder="hhmm"
                        className="w-full px-2.5 py-2 min-h-[38px] font-mono tabular-nums text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                      />
                    </label>

                    {strip.kind === StripKind.DEPARTURE && (
                      <>
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Box F Req ({config.displayTimezone})
                          </span>
                          <input
                            type="text"
                            maxLength={4}
                            value={startupReq}
                            disabled={isSupervisor || isClosed}
                            onChange={(e) => setStartupReq(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                            placeholder="hhmm"
                            className="w-full px-2.5 py-2 min-h-[38px] font-mono tabular-nums text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Box F Issued ({config.displayTimezone})
                          </span>
                          <input
                            type="text"
                            maxLength={4}
                            value={startupIss}
                            disabled={isSupervisor || isClosed}
                            onChange={(e) => setStartupIss(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                            placeholder="hhmm"
                            className="w-full px-2.5 py-2 min-h-[38px] font-mono tabular-nums text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                          />
                        </label>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </form>

          {/* Tower Level Coordination Request (contextual when Tower handles departing aircraft) */}
          {canRequestCoord && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <h3 className="font-display text-sm font-bold">Request Level from Approach</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={coordLevel}
                  onChange={(e) => setCoordLevel(e.target.value.toUpperCase())}
                  placeholder="F380"
                  aria-label="Requested coordination level"
                  className="px-3 py-2 min-h-[38px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
                <input
                  type="text"
                  value={coordNote}
                  onChange={(e) => setCoordNote(e.target.value)}
                  placeholder="Note / release time"
                  aria-label="Coordination note"
                  className="sm:col-span-2 px-3 py-2 min-h-[38px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCoordClick()}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[38px] text-sm font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-md efs-focus"
              >
                <Send className="w-4 h-4" />
                <span>{busyAction === 'coord' ? 'Sending…' : 'Send to Approach Board'}</span>
              </button>
            </div>
          )}

          {/* Secondary Tools (shown inside More details & tools) */}
          {showMore && (
            <div className="space-y-5">
              {/* Turnaround Linkage */}
              {canLinkTurnaround && (
                <form onSubmit={handleTurnaroundSubmit} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <h3 className="font-display text-sm font-bold inline-flex items-center gap-1.5">
                    <Link2 className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                    Link Turnaround Departure
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={turnCallsign}
                      onChange={(e) => setTurnCallsign(e.target.value.toUpperCase())}
                      placeholder="ETH100"
                      aria-label="Turnaround outbound callsign"
                      className="px-2.5 py-2 min-h-[36px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                    />
                    <input
                      type="text"
                      maxLength={4}
                      value={turnAdes}
                      onChange={(e) => setTurnAdes(e.target.value.toUpperCase())}
                      placeholder="ADES"
                      aria-label="Turnaround destination ICAO"
                      className="px-2.5 py-2 min-h-[36px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                    />
                    <input
                      type="text"
                      maxLength={4}
                      value={turnEtd}
                      onChange={(e) => setTurnEtd(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                      placeholder="ETD UTC"
                      aria-label="Turnaround ETD UTC"
                      className="px-2.5 py-2 min-h-[36px] font-mono tabular-nums text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold border border-sky-600 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-md efs-focus"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>{busyAction === 'turnaround' ? 'Linking…' : 'Link Departure'}</span>
                  </button>
                </form>
              )}

              {/* Doc 4444 Messages */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-display text-sm font-bold inline-flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-slate-500" />
                  Coordination Messages ({stripMessages.length})
                </h3>
                {stripMessages.length > 0 && (
                  <div className="space-y-1.5">
                    {stripMessages.map((m) => (
                      <div key={m.id} className="p-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <strong>{m.type}</strong> {POSITION_LABELS[m.fromUnit]} →{' '}
                            {m.toUnit === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[m.toUnit]}
                            {m.neighbourFirCode ? ` (${m.neighbourFirCode})` : ''}
                          </span>
                          <span className="font-semibold">
                            {m.status}
                            {m.isSimulatedTraining ? ' · SIM' : ''}
                            {m.manualVoiceFallback ? ' · VOICE' : ''}
                            {m.leadTimeLateWarning ? ' · LATE' : ''}
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-400">
                          {m.transferPoint || '—'} · {m.estimatedTimeUtc || '—'}Z · {m.clearedLevel || '—'} · SSR {m.squawk || '—'}
                          {m.note ? ` · ${m.note}` : ''}
                        </div>
                        {m.status === 'SENT' && !isSupervisor && onRespondCoordMessage && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => void onRespondCoordMessage(m.id, 'ACP', '')}
                              className="px-2 py-0.5 rounded bg-emerald-700 text-white font-sans text-[11px] font-semibold efs-focus"
                            >
                              Accept (ACP)
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRespondCoordMessage(m.id, 'REJECTED', 'Rejected')}
                              className="px-2 py-0.5 rounded bg-red-700 text-white font-sans text-[11px] font-semibold efs-focus"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRespondCoordMessage(m.id, 'CNL', 'Cancelled')}
                              className="px-2 py-0.5 rounded border border-slate-400 text-slate-700 dark:text-slate-200 font-sans text-[11px] font-semibold efs-focus"
                            >
                              Cancel (CNL)
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {!isSupervisor && !isClosed && onSendCoordMessage && (
                  <form onSubmit={handleSendDoc4444} className="space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={msgType}
                        onChange={(e) => setMsgType(e.target.value as CoordMessageType)}
                        aria-label="Coordination message type"
                        className="px-2 py-1.5 min-h-[36px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      >
                        {(['EST', 'CPL', 'ACP', 'LAM', 'CDN', 'CNL'] as CoordMessageType[]).map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                      <select
                        value={msgToUnit}
                        onChange={(e) => setMsgToUnit(e.target.value as Strip['owner'])}
                        aria-label="Recipient unit"
                        className="col-span-2 px-2 py-1.5 min-h-[36px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      >
                        <option value={PositionRole.APPROACH}>Approach</option>
                        <option value={PositionRole.AREA}>Area (Addis ACC)</option>
                        <option value={PositionRole.TOWER}>Tower</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={msgNote}
                        onChange={(e) => setMsgNote(e.target.value)}
                        placeholder="Message remark / revision"
                        className="flex-1 min-w-[140px] px-2.5 py-1.5 min-h-[36px] text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={msgVoice}
                          onChange={(e) => setMsgVoice(e.target.checked)}
                        />
                        <span>Voice</span>
                      </label>
                      <button
                        type="submit"
                        disabled={busyAction !== null}
                        className="px-3 py-1.5 min-h-[36px] text-xs font-semibold bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 rounded efs-focus"
                      >
                        Send {msgType}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Undo Last Step */}
              {canCorrect && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <h3 className="font-display text-sm font-bold">Correct Last Step</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Returns strip from <strong>{strip.state}</strong> back to <strong>{strip.previousState}</strong> ({strip.previousOwner ? POSITION_LABELS[strip.previousOwner] : ''}).
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={correctReason}
                      onChange={(e) => setCorrectReason(e.target.value)}
                      placeholder="Reason for correction"
                      aria-label="Correction reason"
                      className="flex-1 min-w-[180px] px-3 py-2 min-h-[38px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                    />
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleCorrectClick()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-sm font-semibold border border-amber-500 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50 rounded-md efs-focus"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>{busyAction === 'correct' ? 'Reverting…' : 'Undo'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Recorded Timestamps */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <h3 className="font-display text-sm font-bold">Recorded Timestamps ({config.displayTimezone})</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums">
                  {Object.entries(strip.timestamps).map(([st, iso]) => (
                    <div key={st} className="flex justify-between border-b border-slate-100 dark:border-slate-800 py-1">
                      <dt className="text-slate-500 dark:text-slate-400">{st}</dt>
                      <dd className="font-semibold">{formatClockFromIso(iso, config.displayTimezone)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
