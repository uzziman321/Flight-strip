import {
  EMERGENCY_SQUAWKS,
  FIELD_LIMITS,
  getFlowForKind,
  POSITION_LABELS,
  SPECIAL_STATE_META,
} from './constants';
import { getAirportEntryByIcao } from './airportCodes';
import {
  checkCplLeadTime,
  getPrimaryTransitionFromState,
  getRulesFromState,
  getTransitionRule,
  TransitionRule,
  validateSsrAllotment,
} from './transitions';
import {
  ArrivalState,
  DepartureState,
  DisplayTimezone,
  GuardResult,
  LocalState,
  OverflightState,
  PositionRole,
  RackBayId,
  Side,
  SquawkValidationResult,
  Strip,
  StripKind,
  StripOwner,
  StripState,
  SystemConfig,
} from './types';

export function isClosedOwner(owner: Strip['owner']): boolean {
  return owner === 'CLOSED';
}

export function isStripOpen(strip: Strip): boolean {
  return strip.owner !== 'CLOSED';
}

export function getStateMeta(kind: StripKind, state: StripState) {
  const flow = getFlowForKind(kind);
  return flow.find((s) => s.state === state) ?? SPECIAL_STATE_META[state] ?? null;
}

export function getNextStep(strip: Strip) {
  const rule = getPrimaryTransitionFromState(strip.kind, strip.state);
  if (!rule) return null;
  const meta = getStateMeta(strip.kind, rule.toState);
  return {
    state: rule.toState,
    label: meta?.label ?? rule.label,
    shortLabel: meta?.shortLabel ?? rule.toState.slice(0, 3),
    owner: rule.newOwner,
    receivingRole: rule.receivingRole,
    bay: rule.targetBay,
    handoverType: rule.handoverType,
    requiredMessage: rule.requiredMessage,
    requiresConfirm: rule.requiresConfirm,
  };
}

export function getPreviousStep(strip: Strip) {
  const flow = getFlowForKind(strip.kind);
  const idx = flow.findIndex((s) => s.state === strip.state);
  if (idx <= 0) return null;
  return flow[idx - 1];
}

export function getOwnerForState(kind: StripKind, state: StripState): StripOwner {
  const meta = getStateMeta(kind, state);
  return meta ? meta.owner : 'CLOSED';
}

export function getStateLabel(kind: StripKind, state: StripState): string {
  const meta = getStateMeta(kind, state);
  return meta ? meta.label : state;
}

export function getBayForStrip(strip: Strip): RackBayId {
  const meta = getStateMeta(strip.kind, strip.state);
  return meta ? meta.bay : 'ACTIVE';
}

/**
 * Validates SSR transponder squawk:
 * - Exactly 4 digits, each 0..7 (octal)
 * - Unique among open strips when rule enabled
 * - Flags emergency codes 7500, 7600, 7700 with urgent warnings (ALWAYS allowed)
 * - Checks unit-allotted AFI SSR octal ranges (warns if empty, never hardcodes)
 */
export function validateSquawk(
  squawk: string,
  stripId: string,
  allStrips: Strip[],
  config: SystemConfig,
  stripMeta?: Pick<Strip, 'kind' | 'adep' | 'ades'>,
): SquawkValidationResult {
  const cleaned = squawk.trim();
  if (!cleaned) {
    return { valid: true };
  }
  if (!/^[0-7]{4}$/.test(cleaned)) {
    return {
      valid: false,
      error: `Invalid squawk "${cleaned}". Must be exactly four octal digits (0 to 7).`,
    };
  }
  const emergencyLabel = EMERGENCY_SQUAWKS[cleaned];
  if (emergencyLabel) {
    return {
      valid: true,
      warning: `ALERT: ${emergencyLabel} assigned — notify Supervisor immediately.`,
      emergencyLabel,
    };
  }
  if (config.rules.enforceUniqueSquawk) {
    const duplicate = allStrips.find(
      (s) => s.id !== stripId && isStripOpen(s) && s.squawk === cleaned,
    );
    if (duplicate) {
      return {
        valid: false,
        error: `Duplicate squawk ${cleaned}. Already assigned to open strip ${duplicate.callsign}.`,
      };
    }
  }
  const kind = stripMeta?.kind ?? StripKind.DEPARTURE;
  const adep = stripMeta?.adep ?? 'HAAB';
  const ades = stripMeta?.ades ?? '';
  const allotCheck = validateSsrAllotment(cleaned, kind, adep, ades, config);
  if (!allotCheck.allowed) {
    return { valid: false, error: allotCheck.error };
  }
  if (allotCheck.warning) {
    return { valid: true, warning: allotCheck.warning };
  }
  return { valid: true };
}

/**
 * Checks whether a runway is active at HAAB (07L/25R active; 07R/25L closed by default).
 */
export function validateRunway(runway: string, config: SystemConfig): GuardResult {
  const cleaned = runway.trim().toUpperCase();
  if (!cleaned) return { allowed: true };
  if (config.rules.rejectClosedRunways && config.closedRunways.includes(cleaned)) {
    return {
      allowed: false,
      reason: `Runway ${cleaned} is CLOSED. Active runways: ${config.activeRunways.join(', ')}.`,
    };
  }
  if (!config.activeRunways.includes(cleaned)) {
    return {
      allowed: false,
      reason: `Runway ${cleaned} is not an active HAAB runway (${config.activeRunways.join(', ')}).`,
    };
  }
  return { allowed: true };
}

/**
 * Checks whether the acting position role can edit a specific strip field.
 * Per unit procedure, ONLY Tower can enter or change the squawk.
 */
export function canEditStripField(field: keyof Strip, role: PositionRole): GuardResult {
  if (role === PositionRole.SUPERVISOR) {
    return { allowed: false, reason: 'Supervisor position is read-only.' };
  }
  if (field === 'squawk' && role !== PositionRole.TOWER) {
    return {
      allowed: false,
      reason: 'Only the Tower position is authorized to assign or edit the squawk.',
    };
  }
  return { allowed: true };
}

/**
 * Checks if another open aircraft is currently occupying the assigned runway.
 */
export function isRunwayClearForLanding(
  strip: Strip,
  allStrips: Strip[],
): { clear: boolean; blocker?: string } {
  const rwy = strip.runway.trim().toUpperCase();
  if (!rwy) return { clear: true };
  const occupying = allStrips.find(
    (s) =>
      s.id !== strip.id &&
      isStripOpen(s) &&
      s.runway.trim().toUpperCase() === rwy &&
      (s.state === DepartureState.LINE_UP ||
        (s.kind === StripKind.ARRIVAL && s.state === ArrivalState.LANDED)),
  );
  if (occupying) {
    return { clear: false, blocker: `${occupying.callsign} (${occupying.state})` };
  }
  return { clear: true };
}

/**
 * Evaluates ALL ICAO Annex 11 / Doc 4444 state machine & unit guards before advancing/dropping a strip.
 * Never fails silently — always returns a clear human-readable reason.
 */
export function canTransitionStrip(
  strip: Strip,
  targetState: StripState,
  actorRole: PositionRole,
  allStrips: Strip[],
  config: SystemConfig,
  nowMs: number = Date.now(),
): GuardResult {
  const warnings: string[] = [];

  if (actorRole === PositionRole.SUPERVISOR) {
    return {
      allowed: false,
      reason: 'Supervisor is read-only and cannot move or hand over strips.',
    };
  }

  if (!isStripOpen(strip)) {
    return {
      allowed: false,
      reason: `Strip ${strip.callsign} is already closed (${strip.state}).`,
    };
  }

  if (strip.pendingHandoverId) {
    const dest =
      strip.pendingToOwner === 'CLOSED'
        ? 'Closed'
        : strip.pendingToOwner
          ? POSITION_LABELS[strip.pendingToOwner]
          : 'next unit';
    return {
      allowed: false,
      reason: `Strip ${strip.callsign} is locked pending handover acceptance by ${dest}. Cancel or wait for response.`,
    };
  }

  if (strip.owner !== actorRole) {
    const ownerName = strip.owner === 'CLOSED' ? 'Closed' : POSITION_LABELS[strip.owner];
    return {
      allowed: false,
      reason: `Only ${ownerName} owns ${strip.callsign} in state ${getStateLabel(strip.kind, strip.state)}. Switch to ${ownerName} to act.`,
    };
  }

  // Overflight hard constraint: never touch Approach, Tower, or Ground
  if (
    strip.kind === StripKind.OVERFLIGHT &&
    [PositionRole.DELIVERY, PositionRole.GROUND, PositionRole.TOWER, PositionRole.APPROACH].includes(actorRole)
  ) {
    return {
      allowed: false,
      reason: `Overflight ${strip.callsign} must never be controlled by ${POSITION_LABELS[actorRole]}. Only AREA handles overflights.`,
    };
  }

  const rule = getTransitionRule(strip.kind, strip.state, targetState);
  if (!rule) {
    const legal = getRulesFromState(strip.kind, strip.state)
      .map((r) => getStateLabel(strip.kind, r.toState))
      .join(', ');
    return {
      allowed: false,
      reason: `Invalid transition from ${strip.state} to ${targetState} on ${strip.callsign}.${legal ? ` Valid targets: ${legal}.` : ' No further transitions.'}`,
    };
  }

  if (rule.allowedActor !== actorRole) {
    return {
      allowed: false,
      reason: `Only ${POSITION_LABELS[rule.allowedActor]} may perform ${strip.state} → ${targetState} on ${strip.callsign}.`,
    };
  }

  // Departure guards
  if (strip.kind === StripKind.DEPARTURE) {
    if (targetState === DepartureState.CLEARED && config.rules.requireLevelAndRunwayForCleared) {
      if (!strip.clearedLevel.trim()) {
        return {
          allowed: false,
          reason: `Cannot move ${strip.callsign} to CLEARED without an assigned level.`,
        };
      }
      if (!strip.runway.trim()) {
        return {
          allowed: false,
          reason: `Cannot move ${strip.callsign} to CLEARED without an assigned runway.`,
        };
      }
      const rwyCheck = validateRunway(strip.runway, config);
      if (!rwyCheck.allowed) return rwyCheck;
      if (config.rules.requireSidForCleared && !strip.sidStar.trim()) {
        return {
          allowed: false,
          reason: `Cannot move ${strip.callsign} to CLEARED without an assigned SID.`,
        };
      }
    }

    if (targetState === DepartureState.START_UP && !strip.stand?.trim()) {
      warnings.push(`Parking stand not stated on ${strip.callsign} (record stand before pushback).`);
    }

    if (targetState === DepartureState.TAXI && !strip.taxiRoute?.trim()) {
      warnings.push(`Taxi route / holding point not stated on ${strip.callsign}.`);
    }

    if (targetState === DepartureState.LINE_UP && config.rules.requireSquawkForLineUp) {
      if (!strip.squawk.trim()) {
        return {
          allowed: false,
          reason: `Cannot move ${strip.callsign} to LINE-UP without a squawk. Tower must assign a 4-digit octal squawk first.`,
        };
      }
      const sqCheck = validateSquawk(strip.squawk, strip.id, allStrips, config, strip);
      if (!sqCheck.valid) {
        return { allowed: false, reason: sqCheck.error };
      }
      if (sqCheck.warning) warnings.push(sqCheck.warning);
    }

    if (targetState === DepartureState.AIRBORNE && config.rules.requireApproachConfirmForAirborne) {
      if (strip.coordinationStatus !== 'CONFIRMED') {
        const statusDesc =
          strip.coordinationStatus === 'REJECTED'
            ? 'rejected by Approach'
            : strip.coordinationStatus === 'REQUESTED'
              ? 'still pending Approach confirmation'
              : 'not yet requested from Approach';
        return {
          allowed: false,
          reason: `Cannot move ${strip.callsign} to AIRBORNE: level coordination is ${statusDesc}.`,
        };
      }
    }

    if (targetState === DepartureState.COORDINATE_OUT || targetState === DepartureState.TRANSFERRED_OUT) {
      const lead = checkCplLeadTime(strip, config, nowMs);
      if (lead.isLate && lead.warning) warnings.push(lead.warning);
    }
  }

  // Arrival guards (ICAO Doc 4444: ONLY Tower issues CLEARED_TO_LAND after HANDOVER_TO_TOWER)
  if (strip.kind === StripKind.ARRIVAL) {
    if (targetState === ArrivalState.APPROACH_CLEARED) {
      if (!strip.runway.trim()) {
        return {
          allowed: false,
          reason: `Cannot clear ${strip.callsign} for approach without an assigned runway.`,
        };
      }
      const rwyCheck = validateRunway(strip.runway, config);
      if (!rwyCheck.allowed) return rwyCheck;
    }

    if (targetState === ArrivalState.CLEARED_TO_LAND) {
      if (actorRole !== PositionRole.TOWER) {
        return {
          allowed: false,
          reason: `Only Tower may issue CLEARED_TO_LAND for ${strip.callsign}. Approach must hand over on final first.`,
        };
      }
      if (config.rules.requireRunwayForClearedToLand) {
        if (!strip.runway.trim()) {
          return {
            allowed: false,
            reason: `Cannot clear ${strip.callsign} to land without an assigned runway.`,
          };
        }
        const rwyCheck = validateRunway(strip.runway, config);
        if (!rwyCheck.allowed) return rwyCheck;
      }
      if (config.rules.requireClearRunwayForLanding) {
        const clrCheck = isRunwayClearForLanding(strip, allStrips);
        if (!clrCheck.clear) {
          return {
            allowed: false,
            reason: `Runway ${strip.runway} is NOT clear — occupied by ${clrCheck.blocker}. Hold or issue Go-Around.`,
          };
        }
      }
    }
  }

  // Overflight timing warning
  if (
    strip.kind === StripKind.OVERFLIGHT &&
    (targetState === OverflightState.COORDINATE_OUT || targetState === OverflightState.TRANSFERRED_OUT)
  ) {
    const lead = checkCplLeadTime(strip, config, nowMs);
    if (lead.isLate && lead.warning) warnings.push(lead.warning);
  }

  // Surface degraded mode warning
  if (config.handoverConfig.degradedMode && rule.handoverType !== 'NONE') {
    warnings.push('DEGRADED MODE active: record manual voice coordination with receiving unit.');
  }

  // Surface emergency squawk warning on any transition
  if (strip.squawk && EMERGENCY_SQUAWKS[strip.squawk]) {
    warnings.push(`ACTIVE ${EMERGENCY_SQUAWKS[strip.squawk]} on ${strip.callsign}.`);
  }

  // Warn if unknown airport code still unreviewed
  if (strip.adepUnknown || strip.adesUnknown) {
    warnings.push(`Verify unrecognised airport code on ${strip.callsign}.`);
  }

  return { allowed: true, warnings };
}

export interface DropTargetOption {
  rule: TransitionRule;
  allowed: boolean;
  reason?: string;
  warnings: string[];
}

/**
 * Computes legal and guarded drop targets for drag-and-drop & non-drag menus.
 * Only legal targets highlight when dragging; illegal targets are dimmed.
 */
export function getValidDropTargets(
  strip: Strip,
  actorRole: PositionRole,
  allStrips: Strip[],
  config: SystemConfig,
): DropTargetOption[] {
  if (actorRole === PositionRole.SUPERVISOR || strip.owner !== actorRole || !isStripOpen(strip)) {
    return [];
  }
  const rules = getRulesFromState(strip.kind, strip.state);
  return rules.map((rule) => {
    const guard = canTransitionStrip(strip, rule.toState, actorRole, allStrips, config);
    return {
      rule,
      allowed: guard.allowed,
      reason: guard.reason,
      warnings: guard.warnings ?? [],
    };
  });
}

export function canCorrectLastStep(
  strip: Strip,
  actorRole: PositionRole,
  config: SystemConfig,
): GuardResult {
  if (actorRole === PositionRole.SUPERVISOR) {
    return { allowed: false, reason: 'Supervisor is read-only and cannot correct strip steps.' };
  }
  if (!strip.previousState || !strip.previousOwner) {
    return { allowed: false, reason: `No previous step available to correct on ${strip.callsign}.` };
  }
  const ownerMatches = strip.owner === actorRole;
  const prevOwnerMatches = config.rules.allowPreviousOwnerCorrection && strip.previousOwner === actorRole;
  if (!ownerMatches && !prevOwnerMatches) {
    return {
      allowed: false,
      reason: `Only ${POSITION_LABELS[strip.previousOwner]}${strip.owner !== 'CLOSED' ? ` or ${POSITION_LABELS[strip.owner]}` : ''} may correct the last step on ${strip.callsign}.`,
    };
  }
  return { allowed: true };
}

/**
 * Classifies West vs East side for the configurable "Briefing" colour scheme.
 * Rule order: SID/STAR prefix -> route/destination tokens -> airport side hint -> default.
 */
export function resolveWestEast(
  strip: Pick<Strip, 'sidStar' | 'route' | 'adep' | 'ades' | 'kind'>,
  config: SystemConfig,
): Side {
  if (strip.kind === StripKind.LOCAL) return '';
  const sidStar = strip.sidStar.toUpperCase();
  const route = strip.route.toUpperCase();
  const rules = config.westEastRules;

  if (strip.kind === StripKind.DEPARTURE) {
    if (rules.westSids.some((p) => sidStar.startsWith(p.toUpperCase()))) return 'W';
    if (rules.eastSids.some((p) => sidStar.startsWith(p.toUpperCase()))) return 'E';
  } else if (strip.kind === StripKind.ARRIVAL) {
    if (rules.westStars.some((p) => sidStar.startsWith(p.toUpperCase()))) return 'W';
    if (rules.eastStars.some((p) => sidStar.startsWith(p.toUpperCase()))) return 'E';
  }

  if (rules.westRouteTokens.some((tok) => route.includes(tok.toUpperCase()) || strip.ades === tok.toUpperCase() || strip.adep === tok.toUpperCase())) {
    return 'W';
  }
  if (rules.eastRouteTokens.some((tok) => route.includes(tok.toUpperCase()) || strip.ades === tok.toUpperCase() || strip.adep === tok.toUpperCase())) {
    return 'E';
  }

  const remoteIcao = strip.kind === StripKind.DEPARTURE ? strip.ades : strip.adep;
  const entry = getAirportEntryByIcao(remoteIcao);
  if (entry) return entry.sideHint;

  return rules.defaultSide;
}

export interface StripAppearance {
  cssClass:
    | 'efs-strip-yellow'
    | 'efs-strip-green'
    | 'efs-strip-red'
    | 'efs-strip-blue'
    | 'efs-strip-violet'
    | 'efs-strip-white';
  colorName: string;
  textTag: string;
}

/**
 * Resolves physical paper strip colour based on the selected colour scheme.
 * Never alters strip data — purely a visual projection, always paired with explicit text tag.
 */
export function getStripAppearance(strip: Strip, config: SystemConfig): StripAppearance {
  if (strip.kind === StripKind.LOCAL) {
    return {
      cssClass: 'efs-strip-red',
      colorName: 'Red',
      textTag: 'LOC',
    };
  }
  if (strip.kind === StripKind.OVERFLIGHT) {
    return {
      cssClass: 'efs-strip-white',
      colorName: 'White',
      textTag: strip.side ? `OVF · ${strip.side}` : 'OVF',
    };
  }
  if (config.colourScheme === 'briefing') {
    if (strip.side === 'W') {
      return {
        cssClass: 'efs-strip-blue',
        colorName: 'Blue',
        textTag: `${strip.kind === StripKind.DEPARTURE ? 'DEP' : 'ARR'} · W`,
      };
    }
    return {
      cssClass: 'efs-strip-yellow',
      colorName: 'Yellow',
      textTag: `${strip.kind === StripKind.DEPARTURE ? 'DEP' : 'ARR'} · E`,
    };
  }
  // Unit deck scheme (default)
  if (strip.kind === StripKind.DEPARTURE) {
    return {
      cssClass: 'efs-strip-yellow',
      colorName: 'Yellow',
      textTag: strip.side ? `DEP · ${strip.side}` : 'DEP',
    };
  }
  return {
    cssClass: 'efs-strip-green',
    colorName: 'Green',
    textTag: strip.side ? `ARR · ${strip.side}` : 'ARR',
  };
}

/**
 * Formats an ISO UTC timestamp as hhmmZ (or hhmm EAT when user selects UTC+3 display).
 */
export function formatClockFromIso(iso: string | undefined, timezone: DisplayTimezone = 'UTC'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const offsetHours = timezone === 'EAT' ? 3 : 0;
  const shifted = new Date(d.getTime() + offsetHours * 3600 * 1000);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return timezone === 'UTC' ? `${hh}${mm}Z` : `${hh}${mm} EAT`;
}

/**
 * Converts a stored UTC hhmm string to display hhmmZ or EAT (UTC+3).
 */
export function formatHhmm(hhmm: string | undefined, timezone: DisplayTimezone = 'UTC'): string {
  if (!hhmm) return '';
  const cleaned = hhmm.replace(/[^0-9]/g, '').slice(0, 4);
  if (cleaned.length !== 4) return hhmm;
  if (timezone === 'UTC') return `${cleaned}`;
  const hours = parseInt(cleaned.slice(0, 2), 10);
  const mins = cleaned.slice(2, 4);
  if (Number.isNaN(hours)) return hhmm;
  const eatHours = (hours + 3) % 24;
  return `${String(eatHours).padStart(2, '0')}${mins}`;
}

/**
 * Converts a user-entered hhmm value in the active input timezone into canonical UTC hhmm.
 */
export function convertInputTimeToUtcHhmm(raw: string, inputZone: DisplayTimezone): string {
  const cleaned = raw.replace(/[^0-9]/g, '').slice(0, 4);
  if (cleaned.length !== 4) return '';
  let hours = parseInt(cleaned.slice(0, 2), 10);
  const mins = parseInt(cleaned.slice(2, 4), 10);
  if (hours > 23 || mins > 59) return '';
  if (inputZone === 'EAT') {
    hours = (hours - 3 + 24) % 24;
  }
  return `${String(hours).padStart(2, '0')}${String(mins).padStart(2, '0')}`;
}

export function nowUtcHhmm(date: Date = new Date()): string {
  return `${String(date.getUTCHours()).padStart(2, '0')}${String(date.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * Computes elapsed minutes for local training flights once airborne.
 */
export function getLocalElapsedDisplay(strip: Strip, nowMs: number = Date.now()): string {
  if (strip.kind !== StripKind.LOCAL) return '';
  const airborneIso = strip.timestamps[LocalState.AIRBORNE];
  if (!airborneIso) return '00:00';
  const startMs = new Date(airborneIso).getTime();
  const landedIso = strip.timestamps[LocalState.LANDED];
  const endMs = landedIso ? new Date(landedIso).getTime() : nowMs;
  const diffSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/**
 * Truncates and sanitizes string fields so outgoing mutations strictly respect
 * firebase-blueprint.json & firestore.rules volumetric bounds.
 */
export function sanitizeStripForWrite(strip: Strip): Strip {
  const clip = (val: string | undefined, max: number) => (val ?? '').slice(0, max);
  const out: Strip = {
    ...strip,
    id: clip(strip.id, FIELD_LIMITS.id),
    facility: 'HAAB',
    callsign: clip(strip.callsign.toUpperCase(), FIELD_LIMITS.callsign),
    aircraftType: clip(strip.aircraftType.toUpperCase(), FIELD_LIMITS.aircraftType),
    adep: clip(strip.adep.toUpperCase(), FIELD_LIMITS.airport),
    ades: clip(strip.ades.toUpperCase(), FIELD_LIMITS.airport),
    sidStar: clip(strip.sidStar.toUpperCase(), FIELD_LIMITS.sidStar),
    runway: clip(strip.runway.toUpperCase(), FIELD_LIMITS.runway),
    requestedLevel: clip(strip.requestedLevel.toUpperCase(), FIELD_LIMITS.level),
    clearedLevel: clip(strip.clearedLevel.toUpperCase(), FIELD_LIMITS.level),
    tas: clip(strip.tas.toUpperCase(), FIELD_LIMITS.speed),
    climbOrDescendSpeed: clip(strip.climbOrDescendSpeed.toUpperCase(), FIELD_LIMITS.speed),
    estimatedTime: clip(strip.estimatedTime, FIELD_LIMITS.time),
    actualTime: clip(strip.actualTime, FIELD_LIMITS.time),
    route: clip(strip.route.toUpperCase(), FIELD_LIMITS.route),
    squawk: clip(strip.squawk, FIELD_LIMITS.squawk),
    takeoffPosition: clip(strip.takeoffPosition.toUpperCase(), FIELD_LIMITS.takeoffPosition),
    coordinationNote: clip(strip.coordinationNote, FIELD_LIMITS.note),
    remarks: clip(strip.remarks, FIELD_LIMITS.remarks),
    personsOnBoard: Math.max(0, Math.min(999, Math.floor(Number(strip.personsOnBoard) || 0))),
    fuelEndurance: clip(strip.fuelEndurance, FIELD_LIMITS.fuelEndurance),
    atcRefNumber: clip(strip.atcRefNumber, FIELD_LIMITS.atcRefNumber),
    clearanceType: clip(strip.clearanceType, FIELD_LIMITS.clearanceText),
    revisedClearance: clip(strip.revisedClearance, FIELD_LIMITS.clearanceText),
    holdingFix: clip(strip.holdingFix.toUpperCase(), FIELD_LIMITS.fixName),
    holdingActualTime: clip(strip.holdingActualTime, FIELD_LIMITS.time),
    holdingLeaveTime: clip(strip.holdingLeaveTime, FIELD_LIMITS.time),
    pilotEstimate: clip(strip.pilotEstimate, FIELD_LIMITS.time),
    firstContactTime: clip(strip.firstContactTime, FIELD_LIMITS.time),
    releasePoint: clip(strip.releasePoint.toUpperCase(), FIELD_LIMITS.fixName),
    expectedApproachTime: clip(strip.expectedApproachTime, FIELD_LIMITS.time),
    contactPoint: clip(strip.contactPoint.toUpperCase(), FIELD_LIMITS.fixName),
    localArea: clip(strip.localArea, FIELD_LIMITS.localArea),
    qnh: clip(strip.qnh, FIELD_LIMITS.qnh),
    startupTime: {
      requested: clip(strip.startupTime?.requested, FIELD_LIMITS.time),
      issued: clip(strip.startupTime?.issued, FIELD_LIMITS.time),
    },
    accRequestTime: {
      requested: clip(strip.accRequestTime?.requested, FIELD_LIMITS.time),
      issued: clip(strip.accRequestTime?.issued, FIELD_LIMITS.time),
    },
    accRevisionTime: {
      requested: clip(strip.accRevisionTime?.requested, FIELD_LIMITS.time),
      issued: clip(strip.accRevisionTime?.issued, FIELD_LIMITS.time),
    },
  };

  if (strip.stand !== undefined) out.stand = clip(strip.stand.toUpperCase(), FIELD_LIMITS.stand);
  if (strip.taxiRoute !== undefined) out.taxiRoute = clip(strip.taxiRoute, FIELD_LIMITS.taxiRoute);
  if (strip.externalFirCode !== undefined) out.externalFirCode = clip(strip.externalFirCode.toUpperCase(), FIELD_LIMITS.firCode);
  if (strip.transferPoint !== undefined) out.transferPoint = clip(strip.transferPoint.toUpperCase(), FIELD_LIMITS.fixName);
  if (strip.transferTimeUtc !== undefined) out.transferTimeUtc = clip(strip.transferTimeUtc, FIELD_LIMITS.time);
  if (strip.alternateAerodrome !== undefined) out.alternateAerodrome = clip(strip.alternateAerodrome.toUpperCase(), FIELD_LIMITS.airport);

  for (const key of Object.keys(out) as (keyof Strip)[]) {
    if (out[key] === undefined) {
      delete out[key];
    }
  }
  return out;
}

export function isTerminalState(strip: Strip): boolean {
  return (
    strip.state === DepartureState.TRANSFERRED_OUT ||
    strip.state === OverflightState.TRANSFERRED_OUT ||
    strip.state === ArrivalState.PARKED ||
    (strip.kind === StripKind.LOCAL && strip.state === LocalState.LANDED)
  );
}

/**
 * Mirrors firestore.rules `isValidStrip` checks client-side so malformed strips
 * are caught and excluded before committing a Firestore batch write.
 */
export function validateStripForFirestore(strip: Strip, expectedCreatedBy?: string): string[] {
  const issues: string[] = [];
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(strip.id)) {
    issues.push(`invalid id "${strip.id}"`);
  }
  if (strip.facility !== 'HAAB') {
    issues.push(`invalid facility "${strip.facility}"`);
  }
  if (
    typeof strip.callsign !== 'string' ||
    strip.callsign.length < 1 ||
    strip.callsign.length > 16 ||
    !/^[A-Z0-9]+$/.test(strip.callsign)
  ) {
    issues.push(`invalid callsign "${strip.callsign}"`);
  }
  if (!['L', 'M', 'H', 'J'].includes(strip.wakeCategory)) {
    issues.push(`invalid wake category "${strip.wakeCategory}"`);
  }
  if (!['D', 'A', 'L', 'O'].includes(strip.kind)) {
    issues.push(`invalid kind "${strip.kind}"`);
  }
  if (!/^[A-Z0-9]{0,8}$/.test(strip.adep || '')) {
    issues.push(`invalid ADEP "${strip.adep}"`);
  }
  if (!/^[A-Z0-9]{0,8}$/.test(strip.ades || '')) {
    issues.push(`invalid ADES "${strip.ades}"`);
  }
  if (typeof strip.squawk !== 'string' || strip.squawk.length > 4 || !/^$|^[0-7]{4}$/.test(strip.squawk)) {
    issues.push(`invalid squawk "${strip.squawk}"`);
  }
  if (!['W', 'E', ''].includes(strip.side)) {
    issues.push(`invalid side "${strip.side}"`);
  }
  if (!['DELIVERY', 'GROUND', 'TOWER', 'APPROACH', 'AREA', 'EXTERNAL_ACC', 'CLOSED'].includes(strip.owner)) {
    issues.push(`invalid owner "${strip.owner}"`);
  }
  if (typeof strip.state !== 'string' || strip.state.length < 1 || strip.state.length > 24) {
    issues.push(`invalid state "${strip.state}"`);
  }
  if (typeof strip.rvsm !== 'boolean') {
    issues.push('rvsm must be boolean');
  }
  if (typeof strip.personsOnBoard !== 'number' || strip.personsOnBoard < 0 || strip.personsOnBoard > 999) {
    issues.push(`invalid personsOnBoard "${strip.personsOnBoard}"`);
  }
  if (!['NONE', 'REQUESTED', 'CONFIRMED', 'REJECTED'].includes(strip.coordinationStatus)) {
    issues.push(`invalid coordinationStatus "${strip.coordinationStatus}"`);
  }
  if (!['NONE', 'REQUESTED', 'CONFIRMED', 'REJECTED'].includes(strip.accCoordinationStatus)) {
    issues.push(`invalid accCoordinationStatus "${strip.accCoordinationStatus}"`);
  }
  if (!['FDP_IMPORT', 'MANUAL', 'SEED'].includes(strip.source)) {
    issues.push(`invalid source "${strip.source}"`);
  }
  if (typeof strip.version !== 'number' || strip.version < 1) {
    issues.push(`invalid version "${strip.version}"`);
  }
  if (expectedCreatedBy && strip.createdBy !== expectedCreatedBy) {
    issues.push('createdBy mismatch');
  }
  for (const field of ['startupTime', 'accRequestTime', 'accRevisionTime'] as const) {
    const obj = strip[field];
    if (!obj || typeof obj !== 'object') {
      issues.push(`missing ${field}`);
    } else if (
      typeof (obj.requested ?? '') !== 'string' ||
      (obj.requested ?? '').length > 12 ||
      typeof (obj.issued ?? '') !== 'string' ||
      (obj.issued ?? '').length > 12
    ) {
      issues.push(`invalid ${field}`);
    }
  }
  if (!strip.timestamps || typeof strip.timestamps !== 'object' || Object.keys(strip.timestamps).length > 24) {
    issues.push('invalid timestamps map');
  }
  if (strip.previousState !== null && (typeof strip.previousState !== 'string' || strip.previousState.length > 24)) {
    issues.push(`invalid previousState "${strip.previousState}"`);
  }
  if (
    strip.previousOwner !== null &&
    !['DELIVERY', 'GROUND', 'TOWER', 'APPROACH', 'AREA', 'EXTERNAL_ACC'].includes(strip.previousOwner)
  ) {
    issues.push(`invalid previousOwner "${strip.previousOwner}"`);
  }
  if (typeof strip.createdAt !== 'string' || strip.createdAt.length > 40) {
    issues.push('invalid createdAt');
  }
  if (typeof strip.updatedAt !== 'string' || strip.updatedAt.length > 40) {
    issues.push('invalid updatedAt');
  }
  return issues;
}

/**
 * Strips competing for Addis Ababa's single active runway (arrivals, departures, and local circuits).
 */
export function isRunwayQueueStrip(strip: Strip): boolean {
  if (strip.owner === 'CLOSED') return false;
  if (strip.kind === StripKind.ARRIVAL) {
    return (
      strip.state === ArrivalState.APPROACH_CLEARED ||
      strip.state === ArrivalState.HANDOVER_TO_TOWER ||
      strip.state === ArrivalState.CLEARED_TO_LAND
    );
  }
  if (strip.kind === StripKind.DEPARTURE) {
    return strip.state === DepartureState.HOLDING || strip.state === DepartureState.LINE_UP;
  }
  if (strip.kind === StripKind.LOCAL) {
    return strip.state === LocalState.PLANNED || strip.state === LocalState.AIRBORNE;
  }
  return false;
}

/**
 * Shared strip comparator: manual orderIndex first, then estimated time, then callsign.
 */
export function compareStripOrder(a: Strip, b: Strip): number {
  const oa = a.orderIndex ?? 9999;
  const ob = b.orderIndex ?? 9999;
  if (oa !== ob) return oa - ob;
  const ta = a.estimatedTime || '9999';
  const tb = b.estimatedTime || '9999';
  if (ta !== tb) return ta.localeCompare(tb);
  return a.callsign.localeCompare(b.callsign);
}

