import React, { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  GripVertical,
  Link2,
  Lock,
  Radio,
  ShieldAlert,
  X,
} from 'lucide-react';
import { EMERGENCY_SQUAWKS, POSITION_LABELS } from '../domain/constants';
import {
  DropTargetOption,
  formatClockFromIso,
  formatHhmm,
  getLocalElapsedDisplay,
  getNextStep,
  getStateLabel,
  getStripAppearance,
} from '../domain/rules';
import { PositionRole, SplitTime, Strip, StripKind, StripState, SystemConfig } from '../domain/types';

export type StripLayoutMode = 'photo_rack' | 'box_letters';

interface FlightStripCardProps {
  strip: Strip;
  config: SystemConfig;
  activeRole: PositionRole;
  isSelected: boolean;
  nowMs: number;
  layoutMode: StripLayoutMode;
  dropTargets?: DropTargetOption[];
  isDraggingOverlay?: boolean;
  onSelect: (strip: Strip) => void;
  onAdvance: (strip: Strip) => void;
  onRequestTransition?: (strip: Strip, targetState: StripState) => void;
  onAcceptHandover?: (handoverId: string) => void;
  onRejectHandover?: (handoverId: string, reason: string) => void;
  onCancelHandover?: (handoverId: string) => void;
  onReorder?: (stripId: string, delta: -1 | 1) => void;
}

function SplitTimeBox({
  label,
  value,
  timezone,
}: {
  label: string;
  value: SplitTime;
  timezone: SystemConfig['displayTimezone'];
}) {
  const req = formatHhmm(value?.requested, timezone);
  const iss = formatHhmm(value?.issued, timezone);
  const isSplit = Boolean(req && iss && req !== iss);

  if (isSplit) {
    return (
      <div className="relative h-full min-h-[34px] px-1 py-0.5 efs-diagonal-cell border-r efs-strip-cell font-mono tabular-nums">
        <span className="absolute top-0 left-1 text-[9px] font-semibold leading-none efs-strip-ink-muted">
          {label}
        </span>
        <span className="absolute top-2.5 left-1 text-[10px] font-semibold leading-none">
          {req}
        </span>
        <span className="absolute bottom-0.5 right-1 text-[10px] font-bold leading-none">
          {iss}
        </span>
      </div>
    );
  }

  return (
    <div className="px-1.5 py-0.5 border-r efs-strip-cell min-h-[34px] flex flex-col justify-between">
      <span className="text-[9px] font-semibold leading-none efs-strip-ink-muted">{label}</span>
      <span className="text-[11px] font-mono tabular-nums font-medium leading-tight">
        {iss || req || '—'}
      </span>
    </div>
  );
}

function StripCell({
  letter,
  children,
  className = '',
  title,
}: {
  letter: string;
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <div
      className={`px-1.5 py-0.5 border-r efs-strip-cell min-h-[34px] flex flex-col justify-between ${className}`}
      title={title}
    >
      <span className="text-[9px] font-semibold leading-none efs-strip-ink-muted">{letter}</span>
      <div className="text-[11px] leading-tight truncate">{children}</div>
    </div>
  );
}

function extractWaypoints(
  strip: Strip,
  tz: SystemConfig['displayTimezone'],
): Array<{ fix: string; time: string }> {
  const tokens = (strip.route || '')
    .toUpperCase()
    .split(/\s+/)
    .filter(
      (t) =>
        t &&
        t !== strip.adep &&
        t !== strip.ades &&
        !/^U[A-Z]\d+$/.test(t) &&
        !/^[A-Z]\d{1,3}$/.test(t),
    );
  const unique: string[] = [];
  if (strip.holdingFix && !unique.includes(strip.holdingFix)) unique.push(strip.holdingFix);
  if (strip.sidStar && !unique.includes(strip.sidStar)) unique.push(strip.sidStar);
  for (const t of tokens) {
    if (!unique.includes(t)) unique.push(t);
    if (unique.length >= 5) break;
  }
  const baseTime = formatHhmm(strip.estimatedTime, tz);
  return Array.from({ length: 5 }, (_, idx) => {
    const fix = unique[idx] || '';
    let time = '';
    if (idx === 0 && baseTime) time = baseTime;
    else if (idx === 1 && strip.holdingActualTime) time = formatHhmm(strip.holdingActualTime, tz);
    else if (idx === 2 && strip.holdingLeaveTime) time = formatHhmm(strip.holdingLeaveTime, tz);
    else if (idx === 0 && strip.pilotEstimate) time = formatHhmm(strip.pilotEstimate, tz);
    return { fix, time };
  });
}

function getHolderLipClass(strip: Strip, appearanceCss: string): string {
  if (strip.kind === StripKind.LOCAL) return 'efs-holder-lip-pink';
  if (strip.kind === StripKind.OVERFLIGHT) return 'efs-holder-lip-violet';
  if (appearanceCss === 'efs-strip-green') return 'efs-holder-lip-green';
  if (appearanceCss === 'efs-strip-yellow') return 'efs-holder-lip-yellow';
  if (appearanceCss === 'efs-strip-blue') return 'efs-holder-lip-blue';
  if (appearanceCss === 'efs-strip-violet') return 'efs-holder-lip-violet';
  return 'efs-holder-lip-pink';
}

export const FlightStripCard: React.FC<FlightStripCardProps> = ({
  strip,
  config,
  activeRole,
  isSelected,
  nowMs,
  layoutMode,
  dropTargets = [],
  isDraggingOverlay = false,
  onSelect,
  onAdvance,
  onRequestTransition,
  onAcceptHandover,
  onRejectHandover,
  onCancelHandover,
  onReorder,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const appearance = getStripAppearance(strip, config);
  const nextStep = getNextStep(strip);
  const isClosed = strip.owner === 'CLOSED';
  const isPending = Boolean(strip.pendingHandoverId);
  const isSenderPending = isPending && strip.owner === activeRole;
  const isReceiverPending = isPending && strip.pendingToOwner === activeRole;
  const isLockedByEdit = Boolean(strip.editingByUid && strip.editingField);
  const canDrag =
    !isDraggingOverlay &&
    !isClosed &&
    !isPending &&
    activeRole !== PositionRole.SUPERVISOR &&
    strip.owner === activeRole;

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: strip.id,
    data: { strip },
    disabled: !canDrag,
  });

  const dragStyle: React.CSSProperties | undefined = transform
    ? { transform: CSS.Translate.toString(transform), zIndex: 40 }
    : undefined;

  const emergencyLabel = strip.squawk ? EMERGENCY_SQUAWKS[strip.squawk] : undefined;
  const hasUnknownAirport = Boolean(strip.adepUnknown || strip.adesUnknown);
  const tz = config.displayTimezone;
  const stateLabel = getStateLabel(strip.kind, strip.state);
  const isPrintedFdp =
    layoutMode === 'photo_rack' && strip.source === 'FDP_IMPORT' && config.colourScheme === 'unit_deck';
  const paperClass = isPrintedFdp ? 'efs-strip-fdp' : appearance.cssClass;
  const holderLipClass = layoutMode === 'photo_rack' ? getHolderLipClass(strip, appearance.cssClass) : '';

  const pendingDestLabel =
    strip.pendingToOwner === 'CLOSED'
      ? 'Closed'
      : strip.pendingToOwner
        ? POSITION_LABELS[strip.pendingToOwner]
        : 'Next Unit';

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if ((e.target as HTMLElement).tagName === 'BUTTON' || (e.target as HTMLElement).tagName === 'INPUT') {
        return;
      }
      e.preventDefault();
      onSelect(strip);
    } else if (e.key.toLowerCase() === 'h' && canDrag && nextStep) {
      e.preventDefault();
      onAdvance(strip);
    }
  };

  const coordTag =
    strip.kind === StripKind.DEPARTURE
      ? strip.coordinationStatus === 'CONFIRMED'
        ? 'COORD OK'
        : strip.coordinationStatus === 'REQUESTED'
          ? 'COORD REQ'
          : strip.coordinationStatus === 'REJECTED'
            ? 'COORD REJ'
            : ''
      : '';

  const levelDisplay = strip.clearedLevel || strip.requestedLevel || '—';
  const levelRevised = Boolean(
    strip.requestedLevel && strip.clearedLevel && strip.requestedLevel !== strip.clearedLevel,
  );
  const fixName =
    strip.transferPoint ||
    strip.holdingFix ||
    strip.sidStar ||
    (strip.kind === StripKind.LOCAL ? strip.localArea.split(' ')[0] : '');
  const primaryTime = formatHhmm(strip.actualTime || strip.estimatedTime, tz);
  const waypoints = isPrintedFdp ? extractWaypoints(strip, tz) : [];

  return (
    <article
      ref={isDraggingOverlay ? undefined : setNodeRef}
      style={dragStyle}
      aria-label={`${strip.callsign} ${appearance.textTag} ${stateLabel} ${strip.adep} to ${strip.ades}`}
      onClick={() => onSelect(strip)}
      onKeyDown={handleKeyDown}
      tabIndex={isDraggingOverlay ? -1 : 0}
      className={`
        ${paperClass}
        ${holderLipClass}
        rounded-[3px] border shadow-sm select-none transition-opacity duration-150 efs-focus relative
        ${isClosed ? 'opacity-55' : isDragging ? 'opacity-35' : 'opacity-100'}
        ${isSelected ? 'ring-2 ring-sky-600 ring-offset-1 ring-offset-slate-100 dark:ring-offset-slate-950' : ''}
        ${emergencyLabel ? 'ring-2 ring-red-700' : ''}
        ${isReceiverPending ? 'efs-flash-alert' : ''}
        cursor-pointer
      `}
    >
      {/* Loud Emergency Banner (7500 / 7600 / 7700) */}
      {emergencyLabel && (
        <div className="bg-red-800 text-white px-2 py-0.5 text-[10px] font-mono font-bold flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {emergencyLabel}
          </span>
          <span>SUPERVISOR NOTIFIED</span>
        </div>
      )}

      {/* Pending Handover Lock Bar (Sender or Receiver) */}
      {isPending && (
        <div
          className={`px-2 py-1 text-[10px] font-semibold flex flex-wrap items-center justify-between gap-2 border-b efs-strip-cell ${
            isReceiverPending
              ? 'bg-amber-400 text-slate-950'
              : 'bg-slate-800 text-amber-200'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <span className="inline-flex items-center gap-1 font-mono">
            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
            {isReceiverPending
              ? `INCOMING from ${strip.owner === 'CLOSED' ? 'Closed' : POSITION_LABELS[strip.owner]} → ${strip.pendingToState}`
              : `Transferring to ${pendingDestLabel} (locked)`}
          </span>

          <div className="flex items-center gap-1.5">
            {isSenderPending && onCancelHandover && strip.pendingHandoverId && (
              <button
                type="button"
                onClick={() => onCancelHandover(strip.pendingHandoverId!)}
                className="px-2 py-0.5 rounded-[2px] bg-slate-200 text-slate-900 hover:bg-white font-semibold efs-focus"
              >
                Cancel
              </button>
            )}
            {isReceiverPending && onAcceptHandover && strip.pendingHandoverId && !rejecting && (
              <>
                <button
                  type="button"
                  onClick={() => onAcceptHandover(strip.pendingHandoverId!)}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-[2px] bg-emerald-800 text-white hover:bg-emerald-900 font-semibold efs-focus"
                >
                  <Check className="w-3 h-3" aria-hidden="true" />
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => setRejecting(true)}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-[2px] bg-red-800 text-white hover:bg-red-900 font-semibold efs-focus"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  Reject
                </button>
              </>
            )}
          </div>

          {rejecting && onRejectHandover && strip.pendingHandoverId && (
            <div className="w-full flex items-center gap-1.5 pt-1">
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason for rejection"
                aria-label="Rejection reason"
                className="flex-1 px-2 py-0.5 rounded-[2px] text-slate-900 bg-white border border-slate-400 text-[10px]"
              />
              <button
                type="button"
                onClick={() => {
                  onRejectHandover(strip.pendingHandoverId!, rejectReason.trim() || 'Rejected');
                  setRejecting(false);
                  setRejectReason('');
                }}
                className="px-2 py-0.5 rounded-[2px] bg-red-800 text-white font-semibold"
              >
                Confirm Reject
              </button>
              <button
                type="button"
                onClick={() => setRejecting(false)}
                className="px-1.5 py-0.5 rounded-[2px] bg-slate-200 text-slate-900"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Top control bar (always text-labeled so info never relies on colour alone) */}
      <div className="efs-strip-hdr flex items-center justify-between gap-2 px-2 py-0.5 border-b efs-strip-cell text-[10px] font-semibold">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          {canDrag && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              onClick={(e) => e.stopPropagation()}
              aria-label={`Drag ${strip.callsign} to hand over`}
              title="Drag to a highlighted rack bay"
              className="p-0.5 -ml-1 rounded cursor-grab active:cursor-grabbing opacity-70 hover:opacity-100 efs-focus touch-none"
            >
              <GripVertical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </button>
          )}
          <span className="font-mono tracking-tight">{appearance.textTag}</span>
          <span aria-hidden="true" className="opacity-45">·</span>
          <span className="truncate">{stateLabel}</span>
          {strip.isTraining && (
            <span className="font-mono text-[9px] bg-pink-900 text-white px-1 rounded-[2px]">
              LOCAL SIM
            </span>
          )}
          {strip.degradedVoiceCoord && (
            <span className="inline-flex items-center gap-0.5 font-mono text-[9px] bg-slate-900 text-amber-300 px-1 rounded-[2px]">
              <Radio className="w-2.5 h-2.5" aria-hidden="true" />
              VOICE
            </span>
          )}
          {strip.linkedCallsign && (
            <span className="inline-flex items-center gap-0.5 font-mono text-[9px] bg-slate-800 text-sky-200 px-1 rounded-[2px]">
              <Link2 className="w-2.5 h-2.5" aria-hidden="true" />
              {strip.linkedCallsign}
            </span>
          )}
          {isLockedByEdit && (
            <span className="font-mono text-[9px] bg-slate-700 text-white px-1 rounded-[2px]">
              Edit: {strip.editingByName || 'peer'}
            </span>
          )}
          {coordTag && (
            <>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span className="font-mono text-[10px] font-bold">{coordTag}</span>
            </>
          )}
          {hasUnknownAirport && (
            <span className="inline-flex items-center gap-1 bg-amber-900 text-amber-50 px-1.5 py-0.5 rounded-[2px] text-[10px] font-mono">
              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
              REV
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <span className="font-mono text-[10px] opacity-85 tabular-nums">
            {strip.owner === 'CLOSED' ? 'CLOSED' : POSITION_LABELS[strip.owner]}
          </span>
          {canDrag && onReorder && (
            <div className="hidden sm:inline-flex items-center">
              <button
                type="button"
                onClick={() => onReorder(strip.id, -1)}
                aria-label={`Move ${strip.callsign} up`}
                className="p-0.5 hover:bg-black/10 rounded efs-focus"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onReorder(strip.id, 1)}
                aria-label={`Move ${strip.callsign} down`}
                className="p-0.5 hover:bg-black/10 rounded efs-focus"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>
          )}
          {canDrag && dropTargets.length > 0 && onRequestTransition && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 min-h-[24px] text-[10px] font-semibold bg-white/80 text-slate-900 border border-slate-400 rounded-[2px] hover:bg-white efs-focus whitespace-nowrap"
                aria-expanded={menuOpen}
                aria-label={`Hand over menu for ${strip.callsign}`}
              >
                <span>Hand over to…</span>
                <ChevronDown className="w-3 h-3" aria-hidden="true" />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1 w-64 z-30 rounded border border-slate-300 bg-white text-slate-900 shadow-lg py-1 text-[11px]"
                >
                  {dropTargets.map((opt) => (
                    <button
                      key={opt.rule.toState}
                      type="button"
                      role="menuitem"
                      disabled={!opt.allowed}
                      title={opt.reason || opt.warnings.join('; ') || opt.rule.label}
                      onClick={() => {
                        setMenuOpen(false);
                        onRequestTransition(strip, opt.rule.toState);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 flex flex-col gap-0.5 hover:bg-sky-50 disabled:opacity-45 disabled:hover:bg-transparent ${
                        opt.allowed ? '' : 'cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span>{opt.rule.label}</span>
                        <span className="font-mono text-[9px] px-1 rounded bg-slate-100">
                          {opt.rule.newOwner === 'CLOSED'
                            ? 'CLOSED'
                            : POSITION_LABELS[opt.rule.receivingRole ?? opt.rule.newOwner]}
                        </span>
                      </div>
                      {!opt.allowed && opt.reason && (
                        <span className="text-[10px] text-red-700 leading-tight">{opt.reason}</span>
                      )}
                      {opt.allowed && opt.rule.requiredMessage && (
                        <span className="text-[10px] text-sky-700 font-mono">
                          Requires {opt.rule.requiredMessage} / ACP
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {canDrag && nextStep && (
            <button
              type="button"
              onClick={() => onAdvance(strip)}
              className="inline-flex items-center gap-1 px-2 py-0.5 min-h-[24px] text-[10px] font-semibold bg-slate-900 text-white rounded-[2px] hover:bg-slate-800 efs-focus whitespace-nowrap"
              title={`Advance to ${nextStep.label}`}
            >
              <span>{nextStep.shortLabel}</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* PHOTO / REAL RACK STRIP LAYOUT */}
      {layoutMode === 'photo_rack' && !isPrintedFdp && (
        <div className="grid grid-cols-12 min-h-[48px] text-[#111827] font-mono tabular-nums">
          <div className="col-span-2 px-1.5 py-1 border-r efs-strip-cell flex flex-col justify-between min-w-0">
            <span className="text-[10px] font-semibold leading-none efs-strip-ink-muted truncate">
              {strip.aircraftType}{strip.wakeCategory ? `/${strip.wakeCategory}` : ''}
            </span>
            <span className="text-[13px] font-bold tracking-tight leading-tight truncate">
              {strip.callsign}
            </span>
          </div>

          <div className="col-span-1 border-r efs-strip-cell flex flex-col text-[11px] font-bold text-center">
            <div className="flex-1 flex items-center justify-center border-b efs-strip-cell px-0.5 leading-none">
              {strip.adep}{strip.adepUnknown ? '?' : ''}
            </div>
            <div className="flex-1 flex items-center justify-center px-0.5 leading-none">
              {strip.ades}{strip.adesUnknown ? '?' : ''}
            </div>
          </div>

          <div className="col-span-1 border-r efs-strip-cell efs-slash-up relative px-1 py-0.5 flex flex-col justify-between">
            <span className="text-[9px] leading-none efs-strip-ink-muted">{strip.runway || ''}</span>
            <span className="text-[9px] leading-none self-end font-semibold">{strip.stand || strip.takeoffPosition || ''}</span>
          </div>

          <div className="col-span-1 border-r efs-strip-cell px-1 py-0.5 flex flex-col items-center justify-center text-center">
            {levelRevised && (
              <span className="text-[10px] line-through opacity-65 leading-none">
                {strip.requestedLevel.replace(/^F/, '')}
              </span>
            )}
            <span className="text-[14px] font-bold leading-tight">
              {levelDisplay.replace(/^F/, '')}
            </span>
          </div>

          <div className="col-span-1 border-r efs-strip-cell px-1 py-0.5 flex flex-col justify-between text-center min-w-0">
            <span className="text-[9px] font-bold leading-none truncate">{fixName || '—'}</span>
            <span className="text-[11px] font-bold leading-none">
              {strip.kind === StripKind.LOCAL ? getLocalElapsedDisplay(strip, nowMs) : primaryTime || '—'}
            </span>
          </div>

          <div className="col-span-1 border-r efs-strip-cell efs-slash-up relative px-1 py-0.5">
            <span className="text-[8px] font-semibold leading-none efs-strip-ink-muted block">
              {strip.kind === StripKind.DEPARTURE ? 'F' : 'B'}
            </span>
            <span className="text-[9px] font-semibold leading-none absolute top-3.5 left-0.5">
              {strip.kind === StripKind.DEPARTURE ? formatHhmm(strip.startupTime?.requested, tz) : formatHhmm(strip.holdingActualTime, tz)}
            </span>
            <span className="text-[9px] font-bold leading-none absolute bottom-0.5 right-0.5">
              {strip.kind === StripKind.DEPARTURE ? formatHhmm(strip.startupTime?.issued, tz) : formatHhmm(strip.holdingLeaveTime, tz)}
            </span>
          </div>

          <div className="col-span-1 border-r efs-strip-cell efs-slash-up relative px-1 py-0.5">
            <span className="text-[8px] font-semibold leading-none efs-strip-ink-muted block">G</span>
            <span className="text-[9px] font-semibold leading-none absolute top-3.5 left-0.5">
              {strip.kind === StripKind.DEPARTURE ? formatHhmm(strip.accRequestTime?.requested, tz) : formatHhmm(strip.pilotEstimate, tz)}
            </span>
            <span className="text-[9px] font-bold leading-none absolute bottom-0.5 right-0.5">
              {strip.kind === StripKind.DEPARTURE ? formatHhmm(strip.accRequestTime?.issued, tz) : ''}
            </span>
          </div>

          <div className="col-span-1 border-r efs-strip-cell efs-slash-up relative px-1 py-0.5">
            <span className="text-[8px] font-semibold leading-none efs-strip-ink-muted block">H</span>
            <span className="text-[9px] font-semibold leading-none absolute top-3.5 left-0.5">
              {strip.kind === StripKind.DEPARTURE ? formatHhmm(strip.accRevisionTime?.requested, tz) : formatHhmm(strip.firstContactTime, tz)}
            </span>
            <span className="text-[9px] font-bold leading-none absolute bottom-0.5 right-0.5">
              {strip.kind === StripKind.DEPARTURE ? formatHhmm(strip.accRevisionTime?.issued, tz) : ''}
            </span>
          </div>

          <div className="col-span-3 px-2 py-1 flex flex-col justify-between min-w-0">
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
              <span className="truncate">{strip.squawk ? `SQ ${strip.squawk}` : 'SQ —'}</span>
              <span className="opacity-75 shrink-0">
                {strip.externalFirCode || (strip.runway ? `R${strip.runway}` : '')}
              </span>
            </div>
            <div className="text-[10px] font-sans font-medium truncate opacity-90">
              {strip.taxiRoute || strip.coordinationNote || strip.remarks || `${strip.sidStar || ''} Q${strip.qnh}`}
            </div>
          </div>
        </div>
      )}

      {/* White printed FDP/LIDO strip */}
      {layoutMode === 'photo_rack' && isPrintedFdp && (
        <div className="grid grid-cols-12 min-h-[54px] text-[#111827] font-mono tabular-nums">
          <div className="col-span-3 px-2 py-1 border-r efs-strip-cell flex flex-col justify-between">
            <div className="flex items-center justify-between text-[9px] font-semibold opacity-80">
              <span>{primaryTime || '----'}</span>
              <span>{strip.rvsm ? 'W' : 'N'}</span>
            </div>
            <div className="text-[14px] font-bold tracking-tight leading-none">{strip.callsign}</div>
            <div className="flex items-center justify-between text-[10px] font-semibold">
              <span>{strip.aircraftType}/{strip.wakeCategory}</span>
              <span>{strip.tas.replace(/^N0?/, '') || '—'}</span>
            </div>
            <div className="flex items-center justify-between text-[10px] font-bold">
              <span>{strip.adep}{strip.adepUnknown ? '?' : ''}</span>
              <span>{strip.ades}{strip.adesUnknown ? '?' : ''}</span>
            </div>
          </div>

          <div className="col-span-7 flex flex-col border-r efs-strip-cell min-w-0">
            <div className="px-2 py-0.5 border-b efs-strip-cell text-[10px] font-semibold truncate">
              {strip.route || `${strip.adep} ${strip.sidStar} ${strip.ades}`}
            </div>
            <div className="grid grid-cols-6 flex-1 text-[10px]">
              <div className="px-1 py-0.5 border-r efs-strip-cell flex flex-col justify-center items-center">
                {levelRevised ? (
                  <>
                    <span className="text-[9px] line-through opacity-60">{strip.requestedLevel.replace(/^F/, '')}</span>
                    <span className="font-bold text-[12px]">{strip.clearedLevel.replace(/^F/, '')}</span>
                  </>
                ) : (
                  <span className="font-bold text-[12px]">{levelDisplay.replace(/^F/, '')}</span>
                )}
              </div>
              {waypoints.map((wp, idx) => (
                <div
                  key={idx}
                  className={`px-1 py-0.5 flex flex-col justify-between text-center min-w-0 ${idx < 4 ? 'border-r efs-strip-cell' : ''}`}
                >
                  <span className="text-[9px] font-semibold truncate leading-tight">{wp.fix || ' '}</span>
                  <span className="text-[10px] font-bold leading-tight">{wp.time || ' '}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="col-span-2 px-1.5 py-1 flex flex-col justify-between text-center min-w-0">
            <span className="text-[10px] font-bold truncate border-b efs-strip-cell pb-0.5">
              {fixName || strip.runway || '—'}
            </span>
            <span className="text-[11px] font-bold">
              {strip.squawk ? `SQ${strip.squawk}` : primaryTime || '—'}
            </span>
          </div>
        </div>
      )}

      {/* FORMAL UNIT BOX-LETTER LAYOUT */}
      {layoutMode === 'box_letters' && (strip.kind === StripKind.DEPARTURE || strip.kind === StripKind.OVERFLIGHT) && (
        <div className="text-[#111827]">
          <div className="grid grid-cols-12 border-b efs-strip-cell">
            <StripCell letter="A" title="ADEP" className="col-span-1">
              <span className="font-mono font-semibold">{strip.adep}</span>
            </StripCell>
            <StripCell letter="B" title="Level" className="col-span-2">
              <span className="font-mono font-bold tabular-nums">
                {strip.clearedLevel || strip.requestedLevel || '—'}
              </span>
            </StripCell>
            <StripCell letter="C" title="ETD/EST" className="col-span-1">
              <span className="font-mono tabular-nums">{formatHhmm(strip.estimatedTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="D" title="ATD/ACT" className="col-span-1">
              <span className="font-mono tabular-nums font-bold">{formatHhmm(strip.actualTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="E i-iv" title="Callsign / Type / Wake / Speed" className="col-span-4">
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="font-mono font-bold text-[13px] tracking-tight">{strip.callsign}</span>
                <span className="font-mono text-[10px] font-semibold">
                  {strip.aircraftType}/{strip.wakeCategory}
                </span>
                <span className="font-mono text-[10px] opacity-80">
                  {strip.tas || '—'}{strip.rvsm ? ' W' : ''}
                </span>
              </div>
            </StripCell>
            <div className="col-span-1">
              <SplitTimeBox label="F" value={strip.startupTime} timezone={tz} />
            </div>
            <div className="col-span-1">
              <SplitTimeBox label="G" value={strip.accRequestTime} timezone={tz} />
            </div>
            <div className="col-span-1 [&>div]:border-r-0">
              <SplitTimeBox label="H" value={strip.accRevisionTime} timezone={tz} />
            </div>
          </div>

          <div className="grid grid-cols-12">
            <StripCell letter="I" title="Route & destination" className="col-span-4">
              <span className="font-mono text-[11px] font-medium">
                {strip.sidStar ? `${strip.sidStar} ` : ''}{strip.ades}
                {strip.externalFirCode ? ` → ${strip.externalFirCode}` : ''}
              </span>
            </StripCell>
            <StripCell letter="J" title="Clearance / Transfer Point" className="col-span-2">
              <span className="font-mono text-[10px]">{strip.transferPoint || strip.clearanceType || '—'}</span>
            </StripCell>
            <StripCell letter="K" title="Stand / Taxi" className="col-span-1">
              <span className="font-mono text-[10px]">{strip.stand || strip.revisedClearance || '—'}</span>
            </StripCell>
            <StripCell letter="L" title="RWY / Squawk" className="col-span-2">
              <span className="font-mono font-semibold tabular-nums text-[10px]">
                {strip.runway || '—'}{strip.squawk ? ` SQ${strip.squawk}` : ' SQ—'}
              </span>
            </StripCell>
            <StripCell letter="M" title="ATC ref" className="col-span-1">
              <span className="font-mono text-[9px] tabular-nums">{strip.atcRefNumber || '—'}</span>
            </StripCell>
            <StripCell letter="N" title="Endurance" className="col-span-1">
              <span className="font-mono text-[10px] tabular-nums">{strip.fuelEndurance || '—'}</span>
            </StripCell>
            <StripCell letter="O" title="POB" className="col-span-1 border-r-0">
              <span className="font-mono text-[10px] tabular-nums font-semibold">{strip.personsOnBoard || '—'}</span>
            </StripCell>
          </div>
        </div>
      )}

      {layoutMode === 'box_letters' && strip.kind === StripKind.ARRIVAL && (
        <div className="text-[#111827]">
          <div className="grid grid-cols-12 border-b efs-strip-cell">
            <StripCell letter="A a" title="Estimate over fix" className="col-span-2">
              <span className="font-mono tabular-nums font-semibold">
                {formatHhmm(strip.estimatedTime, tz) || '—'} {strip.holdingFix}
              </span>
            </StripCell>
            <StripCell letter="B b/c" title="Holding actual / leaving" className="col-span-2">
              <span className="font-mono tabular-nums text-[10px]">
                {formatHhmm(strip.holdingActualTime, tz) || '—'}/{formatHhmm(strip.holdingLeaveTime, tz) || '—'}
              </span>
            </StripCell>
            <StripCell letter="C" title="Level" className="col-span-1">
              <span className="font-mono font-bold tabular-nums">{strip.clearedLevel || strip.requestedLevel || '—'}</span>
            </StripCell>
            <StripCell letter="D a-e" title="ADEP / Callsign / Type" className="col-span-4">
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="font-mono text-[10px] font-semibold">{strip.adep}</span>
                <span className="font-mono font-bold text-[13px] tracking-tight">{strip.callsign}</span>
                <span className="font-mono text-[10px]">{strip.aircraftType}/{strip.wakeCategory}</span>
              </div>
            </StripCell>
            <StripCell letter="E" title="Arrival" className="col-span-1">
              <span className="font-mono font-bold">ARR</span>
            </StripCell>
            <StripCell letter="F" title="Landed UTC" className="col-span-1">
              <span className="font-mono font-bold tabular-nums">{formatHhmm(strip.actualTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="G" title="Pilot estimate" className="col-span-1 border-r-0">
              <span className="font-mono tabular-nums">{formatHhmm(strip.pilotEstimate, tz) || '—'}</span>
            </StripCell>
          </div>
          <div className="grid grid-cols-12">
            <StripCell letter="H" title="First contact" className="col-span-2">
              <span className="font-mono tabular-nums text-[10px]">{formatHhmm(strip.firstContactTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="I" title="ADES / ALT" className="col-span-1">
              <span className="font-mono font-semibold">{strip.alternateAerodrome || strip.ades}</span>
            </StripCell>
            <StripCell letter="J" title="Release / Transfer" className="col-span-2">
              <span className="font-mono text-[10px]">{strip.transferPoint || strip.releasePoint || '—'}</span>
            </StripCell>
            <StripCell letter="K" title="EAT" className="col-span-1">
              <span className="font-mono tabular-nums text-[10px]">{formatHhmm(strip.expectedApproachTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="L" title="Contact / Stand" className="col-span-2">
              <span className="font-mono text-[10px]">{strip.stand ? `Stand ${strip.stand}` : strip.contactPoint || '—'}</span>
            </StripCell>
            <StripCell letter="M" title="RWY / Squawk / QNH" className="col-span-3">
              <span className="font-mono font-semibold tabular-nums text-[10px]">
                {strip.runway || '—'} {strip.squawk ? `SQ${strip.squawk}` : 'SQ—'} Q{strip.qnh}
              </span>
            </StripCell>
            <StripCell letter="N" title="POB" className="col-span-1 border-r-0">
              <span className="font-mono font-semibold tabular-nums text-[10px]">{strip.personsOnBoard || '—'}</span>
            </StripCell>
          </div>
        </div>
      )}

      {layoutMode === 'box_letters' && strip.kind === StripKind.LOCAL && (
        <div className="text-[#111827]">
          <div className="grid grid-cols-12 border-b efs-strip-cell">
            <StripCell letter="A a-c" title="Est start / hold" className="col-span-2">
              <span className="font-mono tabular-nums text-[10px] font-semibold">
                {formatHhmm(strip.estimatedTime, tz) || '—'} {strip.holdingFix}
              </span>
            </StripCell>
            <StripCell letter="B" title="Actual start" className="col-span-1">
              <span className="font-mono tabular-nums font-bold">{formatHhmm(strip.actualTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="C" title="Level" className="col-span-1">
              <span className="font-mono font-bold tabular-nums">{strip.clearedLevel || strip.requestedLevel || '—'}</span>
            </StripCell>
            <StripCell letter="D a-c" title="Callsign / Type" className="col-span-4">
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="font-mono font-bold text-[13px] tracking-tight">{strip.callsign}</span>
                <span className="font-mono text-[10px]">{strip.aircraftType}/{strip.wakeCategory}</span>
              </div>
            </StripCell>
            <div className="col-span-1">
              <SplitTimeBox label="E" value={strip.accRequestTime} timezone={tz} />
            </div>
            <div className="col-span-1">
              <SplitTimeBox label="F" value={strip.accRevisionTime} timezone={tz} />
            </div>
            <StripCell letter="G" title="Initial contact" className="col-span-2 border-r-0">
              <span className="font-mono tabular-nums text-[10px]">{formatHhmm(strip.firstContactTime, tz) || '—'}</span>
            </StripCell>
          </div>
          <div className="grid grid-cols-12">
            <StripCell letter="H a/b" title="ADEP/ADES" className="col-span-2">
              <span className="font-mono text-[10px] font-semibold">{strip.adep}/{strip.ades}</span>
            </StripCell>
            <StripCell letter="I" title="EAT" className="col-span-1">
              <span className="font-mono tabular-nums text-[10px]">{formatHhmm(strip.expectedApproachTime, tz) || '—'}</span>
            </StripCell>
            <StripCell letter="J" title="Local Area" className="col-span-3">
              <span className="font-mono text-[10px]">{strip.localArea || '—'}</span>
            </StripCell>
            <StripCell letter="K" title="RWY / Squawk" className="col-span-2">
              <span className="font-mono tabular-nums text-[10px] font-semibold">
                {strip.runway || '—'} {strip.squawk ? `SQ${strip.squawk}` : 'SQ—'}
              </span>
            </StripCell>
            <StripCell letter="L" title="Elapsed" className="col-span-2">
              <span className="font-mono tabular-nums font-bold text-[11px]">
                {getLocalElapsedDisplay(strip, nowMs)}
              </span>
            </StripCell>
            <StripCell letter="M" title="Endurance" className="col-span-1">
              <span className="font-mono tabular-nums text-[10px]">{strip.fuelEndurance || '—'}</span>
            </StripCell>
            <StripCell letter="N" title="POB" className="col-span-1 border-r-0">
              <span className="font-mono tabular-nums font-semibold text-[10px]">{strip.personsOnBoard || '—'}</span>
            </StripCell>
          </div>
        </div>
      )}

      {(strip.remarks || strip.timestamps[strip.state]) && layoutMode === 'box_letters' && (
        <div className="flex items-center justify-between gap-2 px-2 py-0.5 border-t efs-strip-cell text-[10px] opacity-80">
          <span className="truncate">{strip.remarks}</span>
          <span className="font-mono tabular-nums shrink-0">
            {stateLabel}: {formatClockFromIso(strip.timestamps[strip.state], tz)}
          </span>
        </div>
      )}
    </article>
  );
};
