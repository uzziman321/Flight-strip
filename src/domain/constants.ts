import {
  ArrivalState,
  DepartureState,
  HandoverConfig,
  LocalState,
  NeighbourFirConfig,
  OverflightState,
  PositionRole,
  RackBayId,
  SsrAllotmentRange,
  StripKind,
  StripOwner,
  StripState,
  SystemConfig,
} from './types';

export const FACILITY_ICAO = 'HAAB' as const;

export const RACK_CAPACITY = 12;

export const EMERGENCY_SQUAWKS: Record<string, string> = {
  '7500': 'UNLAWFUL INTERFERENCE (7500)',
  '7600': 'RADIO FAILURE (7600)',
  '7700': 'GENERAL EMERGENCY (7700)',
};

/** Positions belonging to the Addis Ababa Bole aerodrome control unit (internal acceptance only, no ICAO messages). */
export const SAME_UNIT_POSITIONS: ReadonlySet<PositionRole> = new Set([
  PositionRole.DELIVERY,
  PositionRole.GROUND,
  PositionRole.TOWER,
]);

export interface StateStepDefinition {
  state: StripState;
  label: string;
  shortLabel: string;
  owner: StripOwner;
  bay: RackBayId;
}

export const DEPARTURE_FLOW: StateStepDefinition[] = [
  { state: DepartureState.PLANNED, label: 'Planned', shortLabel: 'PLN', owner: PositionRole.DELIVERY, bay: 'PRE_ACTIVE' },
  { state: DepartureState.CLEARED, label: 'Cleared', shortLabel: 'CLR', owner: PositionRole.GROUND, bay: 'PRE_ACTIVE' },
  { state: DepartureState.START_UP, label: 'Pushback / Start-up', shortLabel: 'STR', owner: PositionRole.GROUND, bay: 'ACTIVE' },
  { state: DepartureState.TAXI, label: 'Taxi', shortLabel: 'TXI', owner: PositionRole.GROUND, bay: 'ACTIVE' },
  { state: DepartureState.HOLDING, label: 'Holding', shortLabel: 'HLD', owner: PositionRole.TOWER, bay: 'HOLDING' },
  { state: DepartureState.LINE_UP, label: 'Line-up', shortLabel: 'LUP', owner: PositionRole.TOWER, bay: 'ACTIVE' },
  { state: DepartureState.AIRBORNE, label: 'Takeoff / Airborne', shortLabel: 'DEP', owner: PositionRole.APPROACH, bay: 'ACTIVE' },
  { state: DepartureState.DEPARTURE_CLIMB, label: 'Departure Climb', shortLabel: 'CLB', owner: PositionRole.APPROACH, bay: 'ACTIVE' },
  { state: DepartureState.TO_ACC, label: 'To ACC (Pending)', shortLabel: 'ACC', owner: PositionRole.AREA, bay: 'OUTBOUND' },
  { state: DepartureState.EN_ROUTE, label: 'En-Route (AREA)', shortLabel: 'ENR', owner: PositionRole.AREA, bay: 'ACTIVE' },
  { state: DepartureState.COORDINATE_OUT, label: 'Coordinate Out', shortLabel: 'COU', owner: PositionRole.AREA, bay: 'OUTBOUND' },
  { state: DepartureState.TRANSFERRED_OUT, label: 'Transferred Out', shortLabel: 'OUT', owner: 'CLOSED', bay: 'OUTBOUND' },
];

export const ARRIVAL_FLOW: StateStepDefinition[] = [
  { state: ArrivalState.PREDICTED_INBOUND, label: 'Predicted Inbound', shortLabel: 'EST', owner: PositionRole.AREA, bay: 'PRE_ACTIVE' },
  { state: ArrivalState.FIR_ENTRY, label: 'FIR Entry / Accepted', shortLabel: 'FIR', owner: PositionRole.AREA, bay: 'ARRIVALS' },
  { state: ArrivalState.DESCENT_COORD, label: 'Descent Coord', shortLabel: 'DSC', owner: PositionRole.APPROACH, bay: 'ARRIVALS' },
  { state: ArrivalState.INBOUND, label: 'Inbound (STAR)', shortLabel: 'INB', owner: PositionRole.APPROACH, bay: 'ARRIVALS' },
  { state: ArrivalState.APPROACH_CLEARED, label: 'Approach Cleared', shortLabel: 'APC', owner: PositionRole.APPROACH, bay: 'ACTIVE' },
  { state: ArrivalState.HANDOVER_TO_TOWER, label: 'Handover to Tower', shortLabel: 'FIN', owner: PositionRole.TOWER, bay: 'ARRIVALS' },
  { state: ArrivalState.CLEARED_TO_LAND, label: 'Cleared to Land', shortLabel: 'CTL', owner: PositionRole.TOWER, bay: 'ACTIVE' },
  { state: ArrivalState.LANDED, label: 'Landed', shortLabel: 'LND', owner: PositionRole.TOWER, bay: 'ACTIVE' },
  { state: ArrivalState.VACATED, label: 'Runway Vacated', shortLabel: 'VAC', owner: PositionRole.GROUND, bay: 'ARRIVALS' },
  { state: ArrivalState.TAXI_IN, label: 'Taxi In', shortLabel: 'TXI', owner: PositionRole.GROUND, bay: 'ACTIVE' },
  { state: ArrivalState.PARKED, label: 'At Stand / On Blocks', shortLabel: 'PRK', owner: 'CLOSED', bay: 'ARRIVALS' },
];

export const OVERFLIGHT_FLOW: StateStepDefinition[] = [
  { state: OverflightState.PREDICTED_OVERFLIGHT, label: 'Predicted Overflight', shortLabel: 'EST', owner: PositionRole.AREA, bay: 'PRE_ACTIVE' },
  { state: OverflightState.FIR_ENTRY, label: 'FIR Entry', shortLabel: 'FIR', owner: PositionRole.AREA, bay: 'ARRIVALS' },
  { state: OverflightState.EN_ROUTE, label: 'En-Route (FIR)', shortLabel: 'ENR', owner: PositionRole.AREA, bay: 'ACTIVE' },
  { state: OverflightState.COORDINATE_OUT, label: 'Coordinate Out', shortLabel: 'COU', owner: PositionRole.AREA, bay: 'OUTBOUND' },
  { state: OverflightState.TRANSFERRED_OUT, label: 'Transferred Out', shortLabel: 'OUT', owner: 'CLOSED', bay: 'OUTBOUND' },
];

export const LOCAL_FLOW: StateStepDefinition[] = [
  { state: LocalState.PLANNED, label: 'Planned', shortLabel: 'PLN', owner: PositionRole.TOWER, bay: 'PRE_ACTIVE' },
  { state: LocalState.AIRBORNE, label: 'Airborne', shortLabel: 'AIR', owner: PositionRole.TOWER, bay: 'ACTIVE' },
  { state: LocalState.LANDED, label: 'Landed', shortLabel: 'LND', owner: 'CLOSED', bay: 'ARRIVALS' },
];

export const SPECIAL_STATE_META: Record<string, StateStepDefinition> = {
  [DepartureState.RETURN_TO_STAND]: {
    state: DepartureState.RETURN_TO_STAND,
    label: 'Return to Stand',
    shortLabel: 'RTS',
    owner: PositionRole.GROUND,
    bay: 'HOLDING',
  },
  [ArrivalState.GO_AROUND]: {
    state: ArrivalState.GO_AROUND,
    label: 'Go-Around',
    shortLabel: 'GA',
    owner: PositionRole.APPROACH,
    bay: 'HOLDING',
  },
  [ArrivalState.MISSED_APPROACH]: {
    state: ArrivalState.MISSED_APPROACH,
    label: 'Missed Approach',
    shortLabel: 'MAP',
    owner: PositionRole.APPROACH,
    bay: 'HOLDING',
  },
  [ArrivalState.DIVERTED]: {
    state: ArrivalState.DIVERTED,
    label: 'Diverted',
    shortLabel: 'DIV',
    owner: PositionRole.AREA,
    bay: 'OUTBOUND',
  },
};

export function getFlowForKind(kind: StripKind): StateStepDefinition[] {
  if (kind === StripKind.DEPARTURE) return DEPARTURE_FLOW;
  if (kind === StripKind.ARRIVAL) return ARRIVAL_FLOW;
  if (kind === StripKind.OVERFLIGHT) return OVERFLIGHT_FLOW;
  return LOCAL_FLOW;
}

export const RACK_BAYS: Array<{ id: RackBayId; label: string; description: string }> = [
  { id: 'PRE_ACTIVE', label: 'Pre-Active', description: 'Planned, cleared, and predicted inbound/overflight estimates' },
  { id: 'ACTIVE', label: 'Active', description: 'Active manoeuvring, departure climb, approach cleared, en-route' },
  { id: 'HOLDING', label: 'Holding / Special', description: 'Holding point, go-around, missed approach, return to stand' },
  { id: 'ARRIVALS', label: 'Arrivals', description: 'FIR entry, inbound sequencing, final, vacated, parked' },
  { id: 'OUTBOUND', label: 'Outbound / External', description: 'To ACC, coordinate out, diversion, transferred out' },
];

export const POSITION_LABELS: Record<PositionRole, string> = {
  [PositionRole.DELIVERY]: 'Delivery',
  [PositionRole.GROUND]: 'Ground',
  [PositionRole.TOWER]: 'Tower',
  [PositionRole.APPROACH]: 'Approach',
  [PositionRole.AREA]: 'Area (ACC)',
  [PositionRole.EXTERNAL_ACC]: 'External ACC',
  [PositionRole.SUPERVISOR]: 'Supervisor',
};

export const ALL_POSITIONS: PositionRole[] = [
  PositionRole.DELIVERY,
  PositionRole.GROUND,
  PositionRole.TOWER,
  PositionRole.APPROACH,
  PositionRole.AREA,
  PositionRole.EXTERNAL_ACC,
  PositionRole.SUPERVISOR,
];

export function getPositionFrequency(role: PositionRole, config: SystemConfig): string {
  switch (role) {
    case PositionRole.DELIVERY:
      return config.frequencies.delivery;
    case PositionRole.GROUND:
      return config.frequencies.ground;
    case PositionRole.TOWER:
      return config.frequencies.tower;
    case PositionRole.APPROACH:
      return config.frequencies.approach;
    case PositionRole.AREA:
      return config.frequencies.area;
    case PositionRole.EXTERNAL_ACC:
      return config.frequencies.externalAcc;
    case PositionRole.SUPERVISOR:
      return 'Read-only';
  }
}

/**
 * Neighbouring FIRs per user specification.
 * NOTE: Djibouti (HDAM) is inside the Addis Ababa FIR — treated as a domestic/FIR
 * aerodrome within HAAB/HAAA control, NOT an external ACC.
 * All transfer points, levels, and time offsets are null pending local agreement (LoA/AIP).
 */
export const DEFAULT_NEIGHBOUR_FIRS: NeighbourFirConfig[] = [
  {
    id: 'hhaa_asmara',
    name: 'Asmara ACC',
    country: 'Eritrea',
    icao: 'HHAA',
    transferPoint: null,
    transferLevel: null,
    transferTimeOffsetMin: null,
    note: 'Local agreement required — supply LoA boundary fix, level, and lead time.',
    localAgreementRequired: true,
  },
  {
    id: 'hsss_khartoum',
    name: 'Khartoum ACC',
    country: 'Sudan (also manages Juba, South Sudan)',
    icao: 'HSSS',
    transferPoint: null,
    transferLevel: null,
    transferTimeOffsetMin: null,
    note: 'Manages Juba/South Sudan airspace. Local agreement required for transfer fixes and levels.',
    localAgreementRequired: true,
  },
  {
    id: 'hkna_nairobi',
    name: 'Nairobi ACC',
    country: 'Kenya',
    icao: 'HKNA',
    transferPoint: null,
    transferLevel: null,
    transferTimeOffsetMin: null,
    note: 'Local agreement required — supply LoA boundary fix, level, and lead time.',
    localAgreementRequired: true,
  },
  {
    id: 'somalia_mogadishu',
    name: 'Mogadishu ACC',
    country: 'Somalia',
    icao: null, // Designator to be confirmed — do not invent
    transferPoint: null,
    transferLevel: null,
    transferTimeOffsetMin: null,
    note: 'FIR designator to be confirmed. Local agreement required for transfer fixes and levels.',
    localAgreementRequired: true,
  },
];

/**
 * Left empty intentionally — user will supply official HAAB / Addis Ababa ACC
 * allocations from the AFI regional SSR code allocation plan and ECAA/ANSP records.
 */
export const DEFAULT_SSR_ALLOTMENTS: SsrAllotmentRange[] = [];

/**
 * Placeholder defaults pending operational validation / local agreement.
 */
export const DEFAULT_HANDOVER_CONFIG: HandoverConfig = {
  sameUnitAutoAccept: false,
  sameUnitTimeoutSec: 60,
  approachAreaTimeoutSec: 120,
  externalAccTimeoutSec: 300,
  cplLeadTimeMinutes: 20, // ICAO Doc 4444 default; configurable by local agreement
  degradedMode: false,
};

export const DEFAULT_CONFIG: SystemConfig = {
  facility: 'HAAB',
  airportName: 'Addis Ababa Bole International Airport',
  colourScheme: 'unit_deck',
  displayTimezone: 'UTC',
  rackWarningThreshold: RACK_CAPACITY,
  frequencies: {
    delivery: '123.7',
    ground: '121.9',
    tower: '118.1',
    approach: '97 (TBD)',
    area: 'TBD (local agreement)',
    externalAcc: 'TBD (LoA)',
  },
  activeRunways: ['07L', '25R'],
  closedRunways: ['07R', '25L'],
  takeoffPositions: ['A1', 'A2', 'B', 'C', 'D', 'FULL'],
  currentQnh: '1024',
  rules: {
    requireLevelAndRunwayForCleared: true,
    requireSidForCleared: false, // Configurable; set true once SID data enforced on all FDPs (local agreement required)
    requireSquawkForLineUp: true,
    requireApproachConfirmForAirborne: true,
    requireRunwayForClearedToLand: true,
    requireClearRunwayForLanding: true,
    enforceUniqueSquawk: true,
    allowPreviousOwnerCorrection: true,
    rejectClosedRunways: true,
  },
  westEastRules: {
    westSids: ['BUB', 'DEN', 'KUS', 'ASB'],
    eastSids: ['LUG', 'GOG', 'DIR', 'DER'],
    westStars: ['BUB', 'DEN', 'KUS'],
    eastStars: ['LUG', 'GOG', 'DIR', 'DER'],
    westRouteTokens: ['DNMM', 'EGLL', 'LFPG', 'EDDF', 'KJFK', 'KIAD', 'FAOR', 'HAJM', 'HJJJ'],
    eastRouteTokens: ['HKJK', 'HDAM', 'HADR', 'OMDB', 'OERK', 'VABB', 'ZGGG', 'ZGSZ', 'ZBAA', 'HTDA', 'FMMI'],
    defaultSide: 'E',
  },
  ssrAllotments: DEFAULT_SSR_ALLOTMENTS,
  neighbourFirs: DEFAULT_NEIGHBOUR_FIRS,
  handoverConfig: DEFAULT_HANDOVER_CONFIG,
  updatedAt: '2026-12-20T00:00:00.000Z',
  updatedBy: 'system',
};

/**
 * Maximum field lengths synchronized verbatim with firebase-blueprint.json
 * and firestore.rules validation helpers.
 */
export const FIELD_LIMITS = {
  id: 128,
  callsign: 16,
  aircraftType: 8,
  airport: 8,
  sidStar: 16,
  runway: 8,
  level: 12,
  speed: 12,
  time: 12,
  route: 300,
  squawk: 4,
  takeoffPosition: 12,
  remarks: 300,
  fuelEndurance: 10,
  atcRefNumber: 24,
  clearanceText: 120,
  fixName: 16,
  localArea: 60,
  qnh: 8,
  note: 240,
  detail: 400,
  stand: 12,
  taxiRoute: 120,
  firCode: 24,
} as const;
