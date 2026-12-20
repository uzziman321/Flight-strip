import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Plus,
  Search,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { EMERGENCY_SQUAWKS, POSITION_LABELS, RACK_BAYS } from '../domain/constants';
import {
  DropTargetOption,
  getBayForStrip,
  getValidDropTargets,
} from '../domain/rules';
import {
  HandoverRecord,
  HandoverState,
  PositionRole,
  RackBayId,
  Strip,
  StripState,
  SystemConfig,
} from '../domain/types';
import { FlightStripCard, StripLayoutMode } from './FlightStripCard';

interface RackBoardProps {
  strips: Strip[];
  handovers: HandoverRecord[];
  config: SystemConfig;
  activeRole: PositionRole;
  selectedStripId: string | null;
  nowMs: number;
  layoutMode: StripLayoutMode;
  onChangeLayoutMode: (mode: StripLayoutMode) => void;
  onSelectStrip: (strip: Strip) => void;
  onAdvanceStrip: (strip: Strip) => void;
  onRequestTransition: (strip: Strip, targetState: StripState) => void;
  onAcceptHandover: (handoverId: string) => void;
  onRejectHandover: (handoverId: string, reason: string) => void;
  onCancelHandover: (handoverId: string) => void;
  onReorderStrip: (stripId: string, delta: -1 | 1) => void;
  onDropGuardError: (message: string) => void;
  onOpenImport: () => void;
  onOpenCreateCard: () => void;
  onCreateFictitiousSet: () => void;
}

function playIncomingAlertTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.32);
  } catch {
    // Browser blocked autoplay before user gesture
  }
}

interface DroppableBayProps {
  bayId: RackBayId;
  label: string;
  description: string;
  strips: Strip[];
  threshold: number;
  config: SystemConfig;
  activeRole: PositionRole;
  selectedStripId: string | null;
  nowMs: number;
  layoutMode: StripLayoutMode;
  dragActive: boolean;
  isLegalTarget: boolean;
  hasBlockedTarget: boolean;
  blockedReason?: string;
  allStrips: Strip[];
  onSelectStrip: (strip: Strip) => void;
  onAdvanceStrip: (strip: Strip) => void;
  onRequestTransition: (strip: Strip, targetState: StripState) => void;
  onAcceptHandover: (handoverId: string) => void;
  onRejectHandover: (handoverId: string, reason: string) => void;
  onCancelHandover: (handoverId: string) => void;
  onReorderStrip: (stripId: string, delta: -1 | 1) => void;
}

const DroppableBay: React.FC<DroppableBayProps> = ({
  bayId,
  label,
  description,
  strips,
  threshold,
  config,
  activeRole,
  selectedStripId,
  nowMs,
  layoutMode,
  dragActive,
  isLegalTarget,
  hasBlockedTarget,
  blockedReason,
  allStrips,
  onSelectStrip,
  onAdvanceStrip,
  onRequestTransition,
  onAcceptHandover,
  onRejectHandover,
  onCancelHandover,
  onReorderStrip,
}) => {
  const { setNodeRef, isOver } = useDroppable({ id: `bay:${bayId}` });
  const overloaded = strips.length > threshold;

  const borderClass = dragActive
    ? isLegalTarget
      ? isOver
        ? 'border-2 border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 ring-2 ring-emerald-400/50'
        : 'border-2 border-sky-500 bg-sky-50/40 dark:bg-sky-950/25'
      : hasBlockedTarget
        ? 'border border-amber-400/70 opacity-65'
        : 'border border-slate-200 dark:border-slate-800 opacity-40'
    : overloaded
      ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
      : 'border-slate-300 bg-white dark:bg-slate-900 dark:border-slate-800';

  return (
    <section
      ref={setNodeRef}
      aria-label={`${label} bay`}
      className={`rounded-md border overflow-hidden transition-all ${borderClass}`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {label}
            </h2>
            {dragActive && isLegalTarget && (
              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-700 text-white">
                DROP OK
              </span>
            )}
            {dragActive && !isLegalTarget && hasBlockedTarget && (
              <span
                className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-700 text-white"
                title={blockedReason}
              >
                GUARDED
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{description}</p>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <div
            className={`text-xs font-bold ${
              overloaded ? 'text-amber-700 dark:text-amber-400' : 'text-slate-800 dark:text-slate-200'
            }`}
          >
            {strips.length}/{threshold}
          </div>
        </div>
      </div>

      <div className={`p-2 min-h-[76px] ${layoutMode === 'photo_rack' ? 'efs-rack-rails' : ''}`}>
        {strips.length === 0 ? (
          <div className="py-5 text-center text-[11px] text-slate-500 dark:text-slate-400">
            {dragActive && isLegalTarget ? 'Release to move strip here' : 'No strips in this bay'}
          </div>
        ) : (
          <div className="space-y-2">
            {strips.map((strip) => (
              <FlightStripCard
                key={strip.id}
                strip={strip}
                config={config}
                activeRole={activeRole}
                isSelected={strip.id === selectedStripId}
                nowMs={nowMs}
                layoutMode={layoutMode}
                dropTargets={getValidDropTargets(strip, activeRole, allStrips, config)}
                onSelect={onSelectStrip}
                onAdvance={onAdvanceStrip}
                onRequestTransition={onRequestTransition}
                onAcceptHandover={onAcceptHandover}
                onRejectHandover={onRejectHandover}
                onCancelHandover={onCancelHandover}
                onReorder={onReorderStrip}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export const RackBoard: React.FC<RackBoardProps> = ({
  strips,
  handovers,
  config,
  activeRole,
  selectedStripId,
  nowMs,
  layoutMode,
  onChangeLayoutMode,
  onSelectStrip,
  onAdvanceStrip,
  onRequestTransition,
  onAcceptHandover,
  onRejectHandover,
  onCancelHandover,
  onReorderStrip,
  onDropGuardError,
  onOpenImport,
  onOpenCreateCard,
  onCreateFictitiousSet,
}) => {
  const [search, setSearch] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [activeDragStrip, setActiveDragStrip] = useState<Strip | null>(null);
  const [ambiguousChoice, setAmbiguousChoice] = useState<{
    strip: Strip;
    bayLabel: string;
    options: DropTargetOption[];
  } | null>(null);
  const prevIncomingCountRef = useRef(0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
    useSensor(KeyboardSensor),
  );

  // Incoming pending handovers for the current position
  const incomingHandovers = useMemo(
    () =>
      handovers.filter(
        (h) =>
          (h.status === HandoverState.PENDING || h.status === HandoverState.REQUESTED) &&
          h.toOwner === activeRole,
      ),
    [handovers, activeRole],
  );

  // Timed-out handovers escalated to Supervisor
  const escalatedHandovers = useMemo(
    () => handovers.filter((h) => h.status === HandoverState.TIMED_OUT && h.escalatedToSupervisor),
    [handovers],
  );

  // Emergency strips (7500/7600/7700) visible across ALL racks
  const emergencyStrips = useMemo(
    () => strips.filter((s) => s.owner !== 'CLOSED' && s.squawk && EMERGENCY_SQUAWKS[s.squawk]),
    [strips],
  );

  // Play audible alert when a new incoming handover arrives
  useEffect(() => {
    if (soundEnabled && incomingHandovers.length > prevIncomingCountRef.current) {
      playIncomingAlertTone();
    }
    prevIncomingCountRef.current = incomingHandovers.length;
  }, [incomingHandovers.length, soundEnabled]);

  const visibleStrips = useMemo(() => {
    const q = search.trim().toUpperCase();
    return strips
      .filter((s) => {
        if (activeRole === PositionRole.SUPERVISOR) return true;
        if (s.owner === activeRole) return true;
        // Show incoming pending strips to receiver so they can Accept/Reject directly
        if (s.pendingHandoverId && s.pendingToOwner === activeRole) return true;
        return false;
      })
      .filter((s) => {
        if (!q) return true;
        return (
          s.callsign.includes(q) ||
          s.adep.includes(q) ||
          s.ades.includes(q) ||
          s.squawk.includes(q) ||
          s.aircraftType.includes(q) ||
          s.sidStar.includes(q) ||
          s.holdingFix.includes(q) ||
          (s.externalFirCode || '').includes(q)
        );
      })
      .sort((a, b) => {
        const oa = a.orderIndex ?? 9999;
        const ob = b.orderIndex ?? 9999;
        if (oa !== ob) return oa - ob;
        return (a.estimatedTime || '9999').localeCompare(b.estimatedTime || '9999');
      });
  }, [strips, activeRole, search]);

  const bayStripsMap = useMemo(() => {
    const map: Record<RackBayId, Strip[]> = {
      PRE_ACTIVE: [],
      ACTIVE: [],
      HOLDING: [],
      ARRIVALS: [],
      OUTBOUND: [],
    };
    for (const s of visibleStrips) {
      const bay = getBayForStrip(s);
      map[bay].push(s);
    }
    return map;
  }, [visibleStrips]);

  const dragDropTargets = useMemo(() => {
    if (!activeDragStrip) return [];
    return getValidDropTargets(activeDragStrip, activeRole, strips, config);
  }, [activeDragStrip, activeRole, strips, config]);

  const handleDragStart = (event: DragStartEvent) => {
    const strip = strips.find((s) => s.id === event.active.id);
    if (strip) {
      setAmbiguousChoice(null);
      setActiveDragStrip(strip);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const dragged = activeDragStrip;
    setActiveDragStrip(null);
    if (!dragged || !event.over) return;
    const overId = String(event.over.id);
    if (!overId.startsWith('bay:')) return;
    const bayId = overId.slice(4) as RackBayId;
    const bayMeta = RACK_BAYS.find((b) => b.id === bayId);

    const targetsForBay = getValidDropTargets(dragged, activeRole, strips, config).filter(
      (t) => t.rule.targetBay === bayId,
    );
    const legal = targetsForBay.filter((t) => t.allowed);

    if (legal.length === 1) {
      onRequestTransition(dragged, legal[0].rule.toState);
      return;
    }
    if (legal.length > 1) {
      setAmbiguousChoice({
        strip: dragged,
        bayLabel: bayMeta?.label ?? bayId,
        options: legal,
      });
      return;
    }
    if (targetsForBay.length > 0 && targetsForBay[0].reason) {
      onDropGuardError(targetsForBay[0].reason);
      return;
    }
    onDropGuardError(
      `Cannot drop ${dragged.callsign} into ${bayMeta?.label ?? bayId} from state ${dragged.state}.`,
    );
  };

  return (
    <div className="space-y-4">
      {/* Pinned Emergency Banner across all racks */}
      {emergencyStrips.length > 0 && (
        <div
          role="alert"
          className="rounded-md border-2 border-red-700 bg-red-900 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 font-mono text-xs font-bold">
            <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              ACTIVE EMERGENCY ALERT:{' '}
              {emergencyStrips
                .map((s) => `${s.callsign} [${EMERGENCY_SQUAWKS[s.squawk]}]`)
                .join(' · ')}
            </span>
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-wide">
            Supervisor Notified
          </span>
        </div>
      )}

      {/* Supervisor Timeout Escalation Banner */}
      {escalatedHandovers.length > 0 && (
        <div
          role="alert"
          className="rounded-md border border-amber-500 bg-amber-100 dark:bg-amber-950/60 text-amber-950 dark:text-amber-100 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 font-semibold">
            <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {escalatedHandovers.length} timed-out handover(s) escalated to Supervisor (NOT auto-accepted):{' '}
              {escalatedHandovers.slice(0, 3).map((h) => `${h.callsign} (${h.fromOwner}→${h.toOwner})`).join(', ')}
            </span>
          </div>
        </div>
      )}

      {/* Incoming Handover Alert Queue */}
      {incomingHandovers.length > 0 && (
        <div className="rounded-md border-2 border-amber-500 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2 efs-flash-alert">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-950 dark:text-amber-200">
            <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {incomingHandovers.length} Incoming Handover{incomingHandovers.length > 1 ? 's' : ''} Awaiting {POSITION_LABELS[activeRole]} Acceptance
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {incomingHandovers.map((ho) => (
              <div
                key={ho.id}
                className="flex items-center gap-2 px-3 py-1.5 rounded border border-amber-400 bg-white dark:bg-slate-900 text-xs"
              >
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{ho.callsign}</span>
                <span className="text-slate-600 dark:text-slate-400">
                  {POSITION_LABELS[ho.fromOwner]} → {ho.toState}
                </span>
                {ho.requiredMessage && (
                  <span className="font-mono text-[10px] px-1 rounded bg-sky-100 text-sky-900">
                    {ho.requiredMessage}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onAcceptHandover(ho.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white font-semibold efs-focus"
                >
                  <Check className="w-3 h-3" aria-hidden="true" />
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => onRejectHandover(ho.id, 'Unable to accept')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-700 hover:bg-red-800 text-white font-semibold efs-focus"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  Reject
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter callsign, fix, FIR, SQ…"
            aria-label="Filter flight strips"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 efs-focus"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-md bg-slate-200/80 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => onChangeLayoutMode('photo_rack')}
              className={`px-2.5 py-1.5 min-h-[32px] text-xs font-semibold rounded efs-focus whitespace-nowrap ${
                layoutMode === 'photo_rack'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Real Rack Layout
            </button>
            <button
              type="button"
              onClick={() => onChangeLayoutMode('box_letters')}
              className={`px-2.5 py-1.5 min-h-[32px] text-xs font-semibold rounded efs-focus whitespace-nowrap ${
                layoutMode === 'box_letters'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Boxes A–O / A–N
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 rounded-md efs-focus"
            title={soundEnabled ? 'Mute incoming handover alert sound' : 'Enable incoming handover alert sound'}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{soundEnabled ? 'Alert On' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenCreateCard}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md efs-focus whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Flight Card</span>
          </button>
        </div>
      </div>

      {/* Ambiguous Multi-Target Bay Drop Selector */}
      {ambiguousChoice && (
        <div className="rounded-md border border-sky-400 bg-sky-50 dark:bg-sky-950/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-semibold text-sky-950 dark:text-sky-100">
            Select target state for <span className="font-mono">{ambiguousChoice.strip.callsign}</span> in {ambiguousChoice.bayLabel}:
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ambiguousChoice.options.map((opt) => (
              <button
                key={opt.rule.toState}
                type="button"
                onClick={() => {
                  const s = ambiguousChoice.strip;
                  setAmbiguousChoice(null);
                  onRequestTransition(s, opt.rule.toState);
                }}
                className="px-3 py-1 rounded bg-sky-700 hover:bg-sky-800 text-white font-semibold efs-focus"
              >
                {opt.rule.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAmbiguousChoice(null)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Operational status line */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
        <span>Active RWY: <strong className="text-slate-900 dark:text-slate-100">{config.activeRunways.join('/')}</strong></span>
        <span aria-hidden="true">·</span>
        <span>Closed: <strong className="text-red-700 dark:text-red-400">{config.closedRunways.join('/')}</strong></span>
        <span aria-hidden="true">·</span>
        <span>QNH: <strong className="text-slate-900 dark:text-slate-100">{config.currentQnh}</strong></span>
        <span aria-hidden="true">·</span>
        <span>
          CPL Lead: <strong className="text-slate-900 dark:text-slate-100">{config.handoverConfig.cplLeadTimeMinutes}m</strong>
        </span>
        {config.handoverConfig.degradedMode && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-700 text-white font-bold">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            DEGRADED — VOICE COORD
          </span>
        )}
        {config.ssrAllotments.length === 0 && (
          <span className="text-amber-700 dark:text-amber-400">
            SSR blocks unset (local agreement required)
          </span>
        )}
      </div>

      {/* Empty database prompt */}
      {strips.length === 0 ? (
        <div className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            No Flight Strips Loaded
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Create a flight progress strip card using fictitious Ethiopian Airlines presets (<span className="font-mono">ETH9001–ETH9008</span>), build a custom card, or import your Excel/CSV/JSON flight list.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenCreateCard}
              className="px-4 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md efs-focus"
            >
              Create Flight Card
            </button>
            <button
              type="button"
              onClick={onCreateFictitiousSet}
              className="px-4 py-2.5 min-h-[44px] text-sm font-semibold border border-sky-600 text-sky-700 dark:text-sky-300 dark:border-sky-500 bg-white dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-md efs-focus"
            >
              Create 8 Fictitious ET Flights
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="px-4 py-2.5 min-h-[44px] text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-md efs-focus"
            >
              Import Flights
            </button>
          </div>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveDragStrip(null)}
        >
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {RACK_BAYS.map((bay) => {
              const matchingTargets = dragDropTargets.filter((t) => t.rule.targetBay === bay.id);
              const isLegalTarget = matchingTargets.some((t) => t.allowed);
              const hasBlockedTarget = matchingTargets.length > 0 && !isLegalTarget;
              const blockedReason = matchingTargets.find((t) => !t.allowed)?.reason;

              return (
                <DroppableBay
                  key={bay.id}
                  bayId={bay.id}
                  label={bay.label}
                  description={bay.description}
                  strips={bayStripsMap[bay.id]}
                  threshold={config.rackWarningThreshold}
                  config={config}
                  activeRole={activeRole}
                  selectedStripId={selectedStripId}
                  nowMs={nowMs}
                  layoutMode={layoutMode}
                  dragActive={Boolean(activeDragStrip)}
                  isLegalTarget={isLegalTarget}
                  hasBlockedTarget={hasBlockedTarget}
                  blockedReason={blockedReason}
                  allStrips={strips}
                  onSelectStrip={onSelectStrip}
                  onAdvanceStrip={onAdvanceStrip}
                  onRequestTransition={onRequestTransition}
                  onAcceptHandover={onAcceptHandover}
                  onRejectHandover={onRejectHandover}
                  onCancelHandover={onCancelHandover}
                  onReorderStrip={onReorderStrip}
                />
              );
            })}
          </div>

          <DragOverlay>
            {activeDragStrip && (
              <div className="opacity-95 shadow-2xl max-w-xl pointer-events-none">
                <FlightStripCard
                  strip={activeDragStrip}
                  config={config}
                  activeRole={activeRole}
                  isSelected={false}
                  nowMs={nowMs}
                  layoutMode={layoutMode}
                  isDraggingOverlay
                  onSelect={() => {}}
                  onAdvance={() => {}}
                />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
};
