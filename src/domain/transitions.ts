import { SAME_UNIT_POSITIONS } from './constants';
import {
  ArrivalState,
  CoordMessageType,
  DepartureState,
  HandoverType,
  LocalState,
  OverflightState,
  PositionRole,
  RackBayId,
  Strip,
  StripKind,
  StripOwner,
  StripState,
  SystemConfig,
} from './types';

export interface TransitionRule {
  id: string;
  kind: StripKind;
  fromState: StripState;
  toState: StripState;
  allowedActor: PositionRole;
  /** Who must accept the two-step handover (null if single-position internal advance). */
  receivingRole: PositionRole | null;
  /** Final owner once accepted / completed. */
  newOwner: StripOwner;
  targetBay: RackBayId;
  handoverType: HandoverType;
  /** ICAO Doc 4444 Ch. 11 message required/generated on inter-unit transfer. Null for same-unit. */
  requiredMessage: CoordMessageType | null;
  /** Requires short explicit confirm modal before executing (irreversible / safety-critical). */
  requiresConfirm: boolean;
  /** Primary progression step vs special/abnormal branch. */
  isSpecial?: boolean;
  label: string;
  guardSummary: string;
  errorLabel: string;
}

/**
 * Single-source-of-truth ICAO-aligned transition table for HAAB EFS.
 * Conflicts resolved per ICAO Annex 11 / Doc 4444:
 * - Approach NEVER issues CLEARED_TO_LAND (must hand over on final via HANDOVER_TO_TOWER).
 * - Departures NEVER close directly from Approach AIRBORNE (must transit AREA -> EXTERNAL_ACC -> CLOSED).
 * - Overflights NEVER touch APPROACH, TOWER, or GROUND.
 */
export const TRANSITION_TABLE: TransitionRule[] = [
  // =========================================================================
  // DEPARTURE FLOW (Parking stand -> Handover to neighbouring FIR)
  // =========================================================================
  {
    id: 'dep_planned_cleared',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.PLANNED,
    toState: DepartureState.CLEARED,
    allowedActor: PositionRole.DELIVERY,
    receivingRole: PositionRole.GROUND,
    newOwner: PositionRole.GROUND,
    targetBay: 'PRE_ACTIVE',
    handoverType: 'SAME_UNIT',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Issue Clearance → Ground',
    guardSummary: 'Cleared level, valid non-closed runway, and SID (if enforced).',
    errorLabel: 'Cannot clear departure without required level/runway/SID.',
  },
  {
    id: 'dep_cleared_startup',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.CLEARED,
    toState: DepartureState.START_UP,
    allowedActor: PositionRole.GROUND,
    receivingRole: null,
    newOwner: PositionRole.GROUND,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Pushback / Start-up',
    guardSummary: 'Ground owns strip; warns if parking stand is not stated.',
    errorLabel: 'Cannot approve pushback/start-up.',
  },
  {
    id: 'dep_startup_taxi',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.START_UP,
    toState: DepartureState.TAXI,
    allowedActor: PositionRole.GROUND,
    receivingRole: null,
    newOwner: PositionRole.GROUND,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Taxi',
    guardSummary: 'Ground owns strip; warns if taxi route/holding point is blank.',
    errorLabel: 'Cannot move departure to taxi.',
  },
  {
    id: 'dep_taxi_holding',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.TAXI,
    toState: DepartureState.HOLDING,
    allowedActor: PositionRole.GROUND,
    receivingRole: PositionRole.TOWER,
    newOwner: PositionRole.TOWER,
    targetBay: 'HOLDING',
    handoverType: 'SAME_UNIT',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Holding → Tower',
    guardSummary: 'Aircraft at holding point; internal Ground→Tower handover.',
    errorLabel: 'Cannot hand over to Tower holding point.',
  },
  {
    id: 'dep_holding_lineup',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.HOLDING,
    toState: DepartureState.LINE_UP,
    allowedActor: PositionRole.TOWER,
    receivingRole: null,
    newOwner: PositionRole.TOWER,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Line-up',
    guardSummary: 'Requires valid unique octal squawk assigned by Tower.',
    errorLabel: 'Cannot line up departure without valid Tower-assigned squawk.',
  },
  {
    id: 'dep_lineup_airborne',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.LINE_UP,
    toState: DepartureState.AIRBORNE,
    allowedActor: PositionRole.TOWER,
    receivingRole: PositionRole.APPROACH,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ACTIVE',
    handoverType: 'APPROACH_AREA',
    requiredMessage: 'CPL',
    requiresConfirm: true,
    label: 'Takeoff / Airborne → Approach',
    guardSummary: 'Requires Approach level coordination CONFIRMED. Generates CPL.',
    errorLabel: 'Cannot transfer airborne departure without Approach confirmation.',
  },
  {
    id: 'dep_airborne_climb',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.AIRBORNE,
    toState: DepartureState.DEPARTURE_CLIMB,
    allowedActor: PositionRole.APPROACH,
    receivingRole: null,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Departure Climb (Radar ID)',
    guardSummary: 'Approach confirms radar identification and climb to transfer level.',
    errorLabel: 'Cannot move departure to Departure Climb.',
  },
  {
    id: 'dep_climb_to_acc',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.DEPARTURE_CLIMB,
    toState: DepartureState.TO_ACC,
    allowedActor: PositionRole.APPROACH,
    receivingRole: PositionRole.AREA,
    newOwner: PositionRole.AREA,
    targetBay: 'OUTBOUND',
    handoverType: 'APPROACH_AREA',
    requiredMessage: 'CPL',
    requiresConfirm: false,
    label: 'To ACC (AREA)',
    guardSummary: 'Inter-unit handover Approach→AREA. Generates CPL; ACC must accept (ACP).',
    errorLabel: 'Cannot transfer departure to Addis Ababa ACC.',
  },
  {
    id: 'dep_toacc_enroute',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.TO_ACC,
    toState: DepartureState.EN_ROUTE,
    allowedActor: PositionRole.AREA,
    receivingRole: null,
    newOwner: PositionRole.AREA,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'En-Route (AREA)',
    guardSummary: 'AREA holds strip until FIR exit point.',
    errorLabel: 'Cannot mark departure En-Route.',
  },
  {
    id: 'dep_enroute_coordout',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.EN_ROUTE,
    toState: DepartureState.COORDINATE_OUT,
    allowedActor: PositionRole.AREA,
    receivingRole: null,
    newOwner: PositionRole.AREA,
    targetBay: 'OUTBOUND',
    handoverType: 'NONE',
    requiredMessage: 'EST',
    requiresConfirm: false,
    label: 'Coordinate Out (EST/CPL)',
    guardSummary: 'Checks CPL/EST lead time (default 20 min; local agreement required).',
    errorLabel: 'Cannot initiate outbound coordination.',
  },
  {
    id: 'dep_coordout_transferred',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.COORDINATE_OUT,
    toState: DepartureState.TRANSFERRED_OUT,
    allowedActor: PositionRole.AREA,
    receivingRole: PositionRole.EXTERNAL_ACC,
    newOwner: 'CLOSED',
    targetBay: 'OUTBOUND',
    handoverType: 'EXTERNAL_ACC',
    requiredMessage: 'CPL',
    requiresConfirm: true,
    label: 'Transfer Out → External ACC',
    guardSummary: 'Waits for EXTERNAL_ACC ACP acceptance before moving to CLOSED.',
    errorLabel: 'Cannot close international departure before External ACC accepts (ACP).',
  },
  // Special departure flows (Return to stand / Rejected takeoff)
  {
    id: 'dep_taxi_rts',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.TAXI,
    toState: DepartureState.RETURN_TO_STAND,
    allowedActor: PositionRole.GROUND,
    receivingRole: null,
    newOwner: PositionRole.GROUND,
    targetBay: 'HOLDING',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: true,
    isSpecial: true,
    label: 'Return to Stand',
    guardSummary: 'Ground cancels taxi and returns aircraft to stand.',
    errorLabel: 'Cannot return aircraft to stand.',
  },
  {
    id: 'dep_lineup_rts',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.LINE_UP,
    toState: DepartureState.RETURN_TO_STAND,
    allowedActor: PositionRole.TOWER,
    receivingRole: PositionRole.GROUND,
    newOwner: PositionRole.GROUND,
    targetBay: 'HOLDING',
    handoverType: 'SAME_UNIT',
    requiredMessage: null,
    requiresConfirm: true,
    isSpecial: true,
    label: 'Rejected Takeoff → Ground',
    guardSummary: 'Tower hands aircraft back to Ground for return to stand.',
    errorLabel: 'Cannot hand back rejected takeoff to Ground.',
  },
  {
    id: 'dep_rts_startup',
    kind: StripKind.DEPARTURE,
    fromState: DepartureState.RETURN_TO_STAND,
    toState: DepartureState.START_UP,
    allowedActor: PositionRole.GROUND,
    receivingRole: null,
    newOwner: PositionRole.GROUND,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    isSpecial: true,
    label: 'Re-clear Pushback / Start-up',
    guardSummary: 'Returns aircraft from stand hold back to pushback/start-up.',
    errorLabel: 'Cannot re-clear pushback/start-up.',
  },

  // =========================================================================
  // ARRIVAL FLOW (Neighbouring FIR -> Addis Ababa FIR -> Parking stand)
  // =========================================================================
  {
    id: 'arr_predicted_fir',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.PREDICTED_INBOUND,
    toState: ArrivalState.FIR_ENTRY,
    allowedActor: PositionRole.AREA,
    receivingRole: null,
    newOwner: PositionRole.AREA,
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: 'ACP',
    requiresConfirm: false,
    label: 'Accept at FIR Boundary',
    guardSummary: 'AREA accepts inbound estimate from External ACC and establishes radar ID.',
    errorLabel: 'Cannot accept inbound arrival at FIR boundary.',
  },
  {
    id: 'arr_fir_descent',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.FIR_ENTRY,
    toState: ArrivalState.DESCENT_COORD,
    allowedActor: PositionRole.AREA,
    receivingRole: PositionRole.APPROACH,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ARRIVALS',
    handoverType: 'APPROACH_AREA',
    requiredMessage: 'CPL',
    requiresConfirm: false,
    label: 'Descent Coord → Approach',
    guardSummary: 'Descent and transfer point agreed between AREA and Approach.',
    errorLabel: 'Cannot hand over arrival descent to Approach.',
  },
  {
    id: 'arr_descent_inbound',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.DESCENT_COORD,
    toState: ArrivalState.INBOUND,
    allowedActor: PositionRole.APPROACH,
    receivingRole: null,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Inbound (STAR Sequenced)',
    guardSummary: 'STAR assigned and aircraft sequenced for approach.',
    errorLabel: 'Cannot move arrival to Inbound.',
  },
  {
    id: 'arr_inbound_app_cleared',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.INBOUND,
    toState: ArrivalState.APPROACH_CLEARED,
    allowedActor: PositionRole.APPROACH,
    receivingRole: null,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Approach Cleared',
    guardSummary: 'Approach and valid non-closed runway must be assigned.',
    errorLabel: 'Cannot clear arrival for approach without an active runway.',
  },
  {
    id: 'arr_app_cleared_twr',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.APPROACH_CLEARED,
    toState: ArrivalState.HANDOVER_TO_TOWER,
    allowedActor: PositionRole.APPROACH,
    receivingRole: PositionRole.TOWER,
    newOwner: PositionRole.TOWER,
    targetBay: 'ARRIVALS',
    handoverType: 'APPROACH_AREA',
    requiredMessage: 'CPL',
    requiresConfirm: false,
    label: 'Handover to Tower (Final)',
    guardSummary: 'Established on final. Approach hands over to Tower (ICAO Doc 4444).',
    errorLabel: 'Cannot hand over arrival on final to Tower.',
  },
  {
    id: 'arr_twr_ctl',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.HANDOVER_TO_TOWER,
    toState: ArrivalState.CLEARED_TO_LAND,
    allowedActor: PositionRole.TOWER,
    receivingRole: null,
    newOwner: PositionRole.TOWER,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: true,
    label: 'Cleared to Land (Tower Only)',
    guardSummary: 'Requires Tower ownership, valid active runway, and clear runway.',
    errorLabel: 'Cannot clear aircraft to land.',
  },
  {
    id: 'arr_ctl_landed',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.CLEARED_TO_LAND,
    toState: ArrivalState.LANDED,
    allowedActor: PositionRole.TOWER,
    receivingRole: null,
    newOwner: PositionRole.TOWER,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Landed',
    guardSummary: 'Records actual landing time in UTC.',
    errorLabel: 'Cannot mark arrival as Landed.',
  },
  {
    id: 'arr_landed_vacated',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.LANDED,
    toState: ArrivalState.VACATED,
    allowedActor: PositionRole.TOWER,
    receivingRole: PositionRole.GROUND,
    newOwner: PositionRole.GROUND,
    targetBay: 'ARRIVALS',
    handoverType: 'SAME_UNIT',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Runway Vacated → Ground',
    guardSummary: 'Internal Tower→Ground handover after vacating runway.',
    errorLabel: 'Cannot hand over vacated arrival to Ground.',
  },
  {
    id: 'arr_vacated_taxiin',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.VACATED,
    toState: ArrivalState.TAXI_IN,
    allowedActor: PositionRole.GROUND,
    receivingRole: null,
    newOwner: PositionRole.GROUND,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Taxi In',
    guardSummary: 'Ground assigns taxi route to parking stand.',
    errorLabel: 'Cannot move arrival to Taxi In.',
  },
  {
    id: 'arr_taxiin_parked',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.TAXI_IN,
    toState: ArrivalState.PARKED,
    allowedActor: PositionRole.GROUND,
    receivingRole: null,
    newOwner: 'CLOSED',
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'At Stand / On Blocks',
    guardSummary: 'Final timestamp stored; closes arrival strip.',
    errorLabel: 'Cannot close arrival at stand.',
  },
  // Special arrival flows (Go-around, Missed approach, Diversion)
  {
    id: 'arr_ctl_goaround',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.CLEARED_TO_LAND,
    toState: ArrivalState.GO_AROUND,
    allowedActor: PositionRole.TOWER,
    receivingRole: PositionRole.APPROACH,
    newOwner: PositionRole.APPROACH,
    targetBay: 'HOLDING',
    handoverType: 'APPROACH_AREA',
    requiredMessage: 'CDN',
    requiresConfirm: true,
    isSpecial: true,
    label: 'Go-Around → Approach',
    guardSummary: 'Returns aircraft from CLEARED_TO_LAND back to Approach for re-sequencing.',
    errorLabel: 'Cannot execute go-around handover to Approach.',
  },
  {
    id: 'arr_goaround_inbound',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.GO_AROUND,
    toState: ArrivalState.INBOUND,
    allowedActor: PositionRole.APPROACH,
    receivingRole: null,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    isSpecial: true,
    label: 'Re-Sequence Inbound',
    guardSummary: 'Approach re-sequences go-around aircraft onto STAR / vector.',
    errorLabel: 'Cannot re-sequence go-around.',
  },
  {
    id: 'arr_appclr_missed',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.APPROACH_CLEARED,
    toState: ArrivalState.MISSED_APPROACH,
    allowedActor: PositionRole.APPROACH,
    receivingRole: null,
    newOwner: PositionRole.APPROACH,
    targetBay: 'HOLDING',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: true,
    isSpecial: true,
    label: 'Missed Approach',
    guardSummary: 'Moves aircraft into missed approach holding/climb.',
    errorLabel: 'Cannot execute missed approach.',
  },
  {
    id: 'arr_missed_inbound',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.MISSED_APPROACH,
    toState: ArrivalState.INBOUND,
    allowedActor: PositionRole.APPROACH,
    receivingRole: null,
    newOwner: PositionRole.APPROACH,
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    isSpecial: true,
    label: 'Re-Sequence Inbound',
    guardSummary: 'Approach clears missed approach for second attempt.',
    errorLabel: 'Cannot re-sequence missed approach.',
  },
  {
    id: 'arr_missed_diverted',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.MISSED_APPROACH,
    toState: ArrivalState.DIVERTED,
    allowedActor: PositionRole.APPROACH,
    receivingRole: PositionRole.AREA,
    newOwner: PositionRole.AREA,
    targetBay: 'OUTBOUND',
    handoverType: 'APPROACH_AREA',
    requiredMessage: 'CDN',
    requiresConfirm: true,
    isSpecial: true,
    label: 'Divert to Alternate → AREA',
    guardSummary: 'Transfers missed approach to AREA for diversion routing.',
    errorLabel: 'Cannot divert aircraft to AREA.',
  },
  {
    id: 'arr_diverted_transferred',
    kind: StripKind.ARRIVAL,
    fromState: ArrivalState.DIVERTED,
    toState: DepartureState.TRANSFERRED_OUT,
    allowedActor: PositionRole.AREA,
    receivingRole: PositionRole.EXTERNAL_ACC,
    newOwner: 'CLOSED',
    targetBay: 'OUTBOUND',
    handoverType: 'EXTERNAL_ACC',
    requiredMessage: 'CPL',
    requiresConfirm: true,
    isSpecial: true,
    label: 'Transfer Diversion → External ACC',
    guardSummary: 'Waits for External ACC ACP acceptance before closing diversion.',
    errorLabel: 'Cannot close diverted flight before External ACC accepts.',
  },

  // =========================================================================
  // OVERFLIGHT FLOW (EXTERNAL_ACC -> AREA -> EXTERNAL_ACC — never APP/TWR/GND)
  // =========================================================================
  {
    id: 'ovf_predicted_fir',
    kind: StripKind.OVERFLIGHT,
    fromState: OverflightState.PREDICTED_OVERFLIGHT,
    toState: OverflightState.FIR_ENTRY,
    allowedActor: PositionRole.AREA,
    receivingRole: null,
    newOwner: PositionRole.AREA,
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: 'ACP',
    requiresConfirm: false,
    label: 'Accept FIR Entry (AREA)',
    guardSummary: 'Accepts overflight estimate from neighbouring FIR (never APP/TWR/GND).',
    errorLabel: 'Cannot accept overflight at FIR boundary.',
  },
  {
    id: 'ovf_fir_enroute',
    kind: StripKind.OVERFLIGHT,
    fromState: OverflightState.FIR_ENTRY,
    toState: OverflightState.EN_ROUTE,
    allowedActor: PositionRole.AREA,
    receivingRole: null,
    newOwner: PositionRole.AREA,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'En-Route Transit (AREA)',
    guardSummary: 'Monitors overflight across Addis Ababa FIR.',
    errorLabel: 'Cannot move overflight to En-Route.',
  },
  {
    id: 'ovf_enroute_coordout',
    kind: StripKind.OVERFLIGHT,
    fromState: OverflightState.EN_ROUTE,
    toState: OverflightState.COORDINATE_OUT,
    allowedActor: PositionRole.AREA,
    receivingRole: null,
    newOwner: PositionRole.AREA,
    targetBay: 'OUTBOUND',
    handoverType: 'NONE',
    requiredMessage: 'EST',
    requiresConfirm: false,
    label: 'Coordinate Out (EST/CPL)',
    guardSummary: 'Sends estimate/CPL to exit FIR; warns if under CPL lead time.',
    errorLabel: 'Cannot initiate overflight outbound coordination.',
  },
  {
    id: 'ovf_coordout_transferred',
    kind: StripKind.OVERFLIGHT,
    fromState: OverflightState.COORDINATE_OUT,
    toState: OverflightState.TRANSFERRED_OUT,
    allowedActor: PositionRole.AREA,
    receivingRole: PositionRole.EXTERNAL_ACC,
    newOwner: 'CLOSED',
    targetBay: 'OUTBOUND',
    handoverType: 'EXTERNAL_ACC',
    requiredMessage: 'CPL',
    requiresConfirm: true,
    label: 'Transfer Out → External ACC',
    guardSummary: 'Waits for exit FIR ACP acceptance before moving to CLOSED.',
    errorLabel: 'Cannot close overflight before External ACC accepts (ACP).',
  },

  // =========================================================================
  // LOCAL TRAINING FLOW (Tower local circuit — simulated external acceptance)
  // =========================================================================
  {
    id: 'loc_planned_airborne',
    kind: StripKind.LOCAL,
    fromState: LocalState.PLANNED,
    toState: LocalState.AIRBORNE,
    allowedActor: PositionRole.TOWER,
    receivingRole: null,
    newOwner: PositionRole.TOWER,
    targetBay: 'ACTIVE',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: true,
    label: 'Takeoff / Airborne (Local)',
    guardSummary: 'Tower clears local training flight airborne; elapsed clock starts.',
    errorLabel: 'Cannot move local flight to Airborne.',
  },
  {
    id: 'loc_airborne_landed',
    kind: StripKind.LOCAL,
    fromState: LocalState.AIRBORNE,
    toState: LocalState.LANDED,
    allowedActor: PositionRole.TOWER,
    receivingRole: null,
    newOwner: 'CLOSED',
    targetBay: 'ARRIVALS',
    handoverType: 'NONE',
    requiredMessage: null,
    requiresConfirm: false,
    label: 'Landed (Close Training)',
    guardSummary: 'Records final landing timestamp and closes local strip.',
    errorLabel: 'Cannot close local training strip.',
  },
];

export function getTransitionRule(
  kind: StripKind,
  fromState: StripState,
  toState: StripState,
): TransitionRule | null {
  return (
    TRANSITION_TABLE.find(
      (r) => r.kind === kind && r.fromState === fromState && r.toState === toState,
    ) ?? null
  );
}

export function getRulesFromState(kind: StripKind, fromState: StripState): TransitionRule[] {
  return TRANSITION_TABLE.filter((r) => r.kind === kind && r.fromState === fromState);
}

export function getPrimaryTransitionFromState(
  kind: StripKind,
  fromState: StripState,
): TransitionRule | null {
  const candidates = getRulesFromState(kind, fromState);
  return candidates.find((r) => !r.isSpecial) ?? candidates[0] ?? null;
}

export function isSameUnitHandover(fromRole: PositionRole, toRole: StripOwner): boolean {
  if (toRole === 'CLOSED') return false;
  return SAME_UNIT_POSITIONS.has(fromRole) && SAME_UNIT_POSITIONS.has(toRole);
}

export function getTimeoutSecondsForType(type: HandoverType, config: SystemConfig): number {
  const hc = config.handoverConfig;
  if (type === 'EXTERNAL_ACC') return hc.externalAccTimeoutSec;
  if (type === 'APPROACH_AREA') return hc.approachAreaTimeoutSec;
  return hc.sameUnitTimeoutSec;
}

/**
 * Checks ICAO Doc 4444 Ch. 11 CPL/EST lead time (default 20 min before transfer point,
 * configurable via local agreement). Returns warning when late — never invents data.
 */
export function checkCplLeadTime(
  strip: Strip,
  config: SystemConfig,
  nowMs: number = Date.now(),
): { leadTimeMinutes: number | null; isLate: boolean; warning?: string } {
  const refHhmm = (strip.transferTimeUtc || strip.estimatedTime || '').replace(/[^0-9]/g, '');
  if (refHhmm.length !== 4) {
    return { leadTimeMinutes: null, isLate: false };
  }
  const hh = parseInt(refHhmm.slice(0, 2), 10);
  const mm = parseInt(refHhmm.slice(2, 4), 10);
  if (hh > 23 || mm > 59) {
    return { leadTimeMinutes: null, isLate: false };
  }

  const nowDate = new Date(nowMs);
  const target = new Date(Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
    hh,
    mm,
    0,
    0,
  ));
  let diffMins = Math.round((target.getTime() - nowMs) / 60_000);
  // Handle midnight UTC wrap-around (-12h .. +12h window)
  if (diffMins < -720) diffMins += 1440;
  if (diffMins > 720) diffMins -= 1440;

  const threshold = config.handoverConfig.cplLeadTimeMinutes;
  if (diffMins < threshold) {
    return {
      leadTimeMinutes: diffMins,
      isLate: true,
      warning: `CPL/EST LATE WARNING: ${diffMins} min to transfer/est time (minimum ${threshold} min per Doc 4444 / local agreement).`,
    };
  }
  return { leadTimeMinutes: diffMins, isLate: false };
}

/**
 * Validates SSR squawk against unit-allotted AFI octal ranges (config.ssrAllotments).
 * - Emergency codes 7500, 7600, 7700 are ALWAYS allowed.
 * - If ssrAllotments is empty, warns ("local agreement required") but does NOT block.
 */
export function validateSsrAllotment(
  squawk: string,
  kind: StripKind,
  adep: string,
  ades: string,
  config: SystemConfig,
): { allowed: boolean; warning?: string; error?: string } {
  const cleaned = squawk.trim();
  if (!cleaned) return { allowed: true };
  if (cleaned === '7500' || cleaned === '7600' || cleaned === '7700') {
    return { allowed: true };
  }
  const allotments = config.ssrAllotments ?? [];
  if (allotments.length === 0) {
    return {
      allowed: true,
      warning: 'SSR allotment ranges are empty (local agreement required — supply AFI SSR plan ranges in Settings).',
    };
  }
  const val = parseInt(cleaned, 8);
  const isDomestic =
    kind === StripKind.LOCAL ||
    (adep.startsWith('HA') && ades.startsWith('HA'));
  const matching = allotments.filter((r) => {
    const start = parseInt(r.start, 8);
    const end = parseInt(r.end, 8);
    if (Number.isNaN(start) || Number.isNaN(end)) return false;
    const inRange = val >= start && val <= end;
    if (!inRange) return false;
    return isDomestic ? r.scope === 'DOMESTIC' || r.scope === 'UNIT' : r.scope === 'UNIT';
  });

  if (matching.length === 0) {
    const rangesText = allotments.map((r) => `${r.start}-${r.end} (${r.scope})`).join(', ');
    return {
      allowed: false,
      error: `Squawk ${cleaned} is outside the unit's allotted SSR range(s): ${rangesText}.`,
    };
  }
  return { allowed: true };
}
