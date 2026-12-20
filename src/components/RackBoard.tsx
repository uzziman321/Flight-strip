import React, { useMemo, useState } from 'react';
import { AlertTriangle, Bell, Check, Clock, Plus, Search, X } from 'lucide-react';
import { POSITION_LABELS } from '../domain/constants';
import {
  compareStripOrder,
  getValidDropTargets,
  isRunwayQueueStrip,
} from '../domain/rules';
import {
  HandoverRecord,
  HandoverState,
  LocalState,
  PositionRole,
  Strip,
  StripKind,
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
  onCreateQaScenarioSuite: () => void;
}

export const RackBoard: React.FC<RackBoardProps> = ({
  strips,
  handovers,
  config,
  activeRole,
  selectedStripId,
  nowMs,
  onSelectStrip,
  onAdvanceStrip,
  onRequestTransition,
  onAcceptHandover,
  onRejectHandover,
  onCancelHandover,
  onReorderStrip,
  onOpenImport,
  onOpenCreateCard,
  onCreateFictitiousSet,
  onCreateQaScenarioSuite,
}) => {
  const [search, setSearch] = useState('');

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
      .sort(compareStripOrder);
  }, [strips, activeRole, search]);

  const runwaySequence = useMemo(
    () => strips.filter(isRunwayQueueStrip).sort(compareStripOrder),
    [strips],
  );

  const sequenceById = useMemo(() => {
    const map = new Map<string, number>();
    runwaySequence.forEach((s, idx) => map.set(s.id, idx + 1));
    return map;
  }, [runwaySequence]);

  const twoTableGroups = useMemo(() => {
    const arrivals = visibleStrips.filter(
      (s) =>
        s.kind === StripKind.ARRIVAL ||
        (s.kind === StripKind.LOCAL &&
          (s.state === LocalState.AIRBORNE || s.state === LocalState.LANDED)),
    );
    const departures = visibleStrips.filter(
      (s) =>
        s.kind === StripKind.DEPARTURE ||
        (s.kind === StripKind.LOCAL && s.state === LocalState.PLANNED),
    );
    const overflights = visibleStrips.filter((s) => s.kind === StripKind.OVERFLIGHT);
    return { arrivals, departures, overflights };
  }, [visibleStrips]);

  const showOverflights =
    (activeRole === PositionRole.SUPERVISOR || activeRole === PositionRole.AREA) &&
    twoTableGroups.overflights.length > 0;

  return (
    <div className="space-y-4">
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
              {escalatedHandovers
                .slice(0, 3)
                .map((h) => `${h.callsign} (${h.fromOwner}→${h.toOwner})`)
                .join(', ')}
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
              {incomingHandovers.length} Incoming Handover{incomingHandovers.length > 1 ? 's' : ''} Awaiting{' '}
              {POSITION_LABELS[activeRole]} Acceptance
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

        <button
          type="button"
          onClick={onOpenCreateCard}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md efs-focus whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>New Flight Card</span>
        </button>
      </div>

      {/* Operational status line */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
        <span>
          Active RWY: <strong className="text-slate-900 dark:text-slate-100">{config.activeRunways.join('/')}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          Closed: <strong className="text-red-700 dark:text-red-400">{config.closedRunways.join('/')}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          QNH: <strong className="text-slate-900 dark:text-slate-100">{config.currentQnh}</strong>
        </span>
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
      </div>

      {/* Empty database prompt */}
      {strips.length === 0 ? (
        <div className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            No Flight Strips Loaded
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Load the <span className="font-mono font-semibold">46-flight IT QA Scenario Suite (ETH9101–ETH9151)</span>{' '}
            with <span className="font-semibold">20 Arrivals &amp; 24 Departures</span> across all flight phases,
            plus 2 local circuits, create the 8 starter cards (
            <span className="font-mono">ETH9001–ETH9008</span>), or import your Excel/CSV/JSON list.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onCreateQaScenarioSuite}
              className="px-4 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md efs-focus"
            >
              Load IT QA Suite (46 ET Flights)
            </button>
            <button
              type="button"
              onClick={onCreateFictitiousSet}
              className="px-4 py-2.5 min-h-[44px] text-sm font-semibold border border-sky-600 text-sky-700 dark:text-sky-300 dark:border-sky-500 bg-white dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-md efs-focus"
            >
              Create 8 Starter ET Flights
            </button>
            <button
              type="button"
              onClick={onOpenCreateCard}
              className="px-4 py-2.5 min-h-[44px] text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-md efs-focus"
            >
              Browse / Custom Card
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
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {[
              {
                id: 'arrivals',
                title: 'Arrivals Table',
                subtitle: 'West = Blue · East = Yellow · Local = Red',
                items: twoTableGroups.arrivals,
              },
              {
                id: 'departures',
                title: 'Departures Table',
                subtitle: 'West = Blue · East = Yellow · Local = Red',
                items: twoTableGroups.departures,
              },
            ].map((panel) => (
                <section
                  key={panel.id}
                  aria-label={panel.title}
                  className="rounded-md border border-slate-300 bg-white dark:bg-slate-900 dark:border-slate-800 overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                    <div className="min-w-0">
                      <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                        {panel.title}
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {panel.subtitle}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold tabular-nums text-slate-800 dark:text-slate-200 shrink-0">
                      {panel.items.length}
                    </span>
                  </div>

                  {panel.items.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No strips in {panel.title.toLowerCase()}
                    </div>
                  ) : (
                    <div className="p-2 min-h-[76px] space-y-2 efs-rack-rails">
                      {panel.items.map((strip) => (
                        <FlightStripCard
                          key={strip.id}
                          strip={strip}
                          config={config}
                          activeRole={activeRole}
                          isSelected={strip.id === selectedStripId}
                          nowMs={nowMs}
                          layoutMode="photo_rack"
                          sequenceNumber={sequenceById.get(strip.id)}
                          dropTargets={getValidDropTargets(strip, activeRole, strips, config)}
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
                </section>
            ))}
          </div>

          {showOverflights && (
            <section
              aria-label="Overflights Summary"
              className="rounded-md border border-slate-300 bg-white dark:bg-slate-900 dark:border-slate-800 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                    Overflights (Area / ACC)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    White strips — Area (ACC) and Supervisor only; not displayed on Tower/Ground desks.
                  </p>
                </div>
                <span className="font-mono text-xs font-bold tabular-nums text-slate-800 dark:text-slate-200">
                  {twoTableGroups.overflights.length}
                </span>
              </div>
              <div className="p-2 grid grid-cols-1 xl:grid-cols-2 gap-2 efs-rack-rails">
                {twoTableGroups.overflights.map((strip) => (
                  <FlightStripCard
                    key={strip.id}
                    strip={strip}
                    config={config}
                    activeRole={activeRole}
                    isSelected={strip.id === selectedStripId}
                    nowMs={nowMs}
                    layoutMode="photo_rack"
                    dropTargets={getValidDropTargets(strip, activeRole, strips, config)}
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
            </section>
          )}
        </div>
      )}
    </div>
  );
};
