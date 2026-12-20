/**
 * Core domain types for the HAAB Electronic Flight Strip (EFS) system.
 * Aligned with ICAO Annex 11 (ATS), Doc 4444 PANS-ATM (Ch. 11), Annex 2, Annex 10 (SSR),
 * and the AFI regional SSR code plan (all local values configurable).
 */

export enum StripKind {
  DEPARTURE = 'D',
  ARRIVAL = 'A',
  LOCAL = 'L',
  OVERFLIGHT = 'O',
}

export enum PositionRole {
  DELIVERY = 'DELIVERY',
  GROUND = 'GROUND',
  TOWER = 'TOWER',
  APPROACH = 'APPROACH',
  AREA = 'AREA',
  EXTERNAL_ACC = 'EXTERNAL_ACC',
  SUPERVISOR = 'SUPERVISOR',
}

export type StripOwner = PositionRole | 'CLOSED';

export enum DepartureState {
  PLANNED = 'PLANNED',
  CLEARED = 'CLEARED',
  START_UP = 'START_UP', // Pushback / Start-up (existing state preserved)
  TAXI = 'TAXI',
  HOLDING = 'HOLDING',
  LINE_UP = 'LINE_UP',
  AIRBORNE = 'AIRBORNE', // Takeoff clearance / Airborne (TWR -> APP)
  DEPARTURE_CLIMB = 'DEPARTURE_CLIMB', // Radar ID & climb to transfer level (APP)
  TO_ACC = 'TO_ACC', // Approach -> AREA (Addis Ababa ACC)
  EN_ROUTE = 'EN_ROUTE', // AREA holding strip until exit point
  COORDINATE_OUT = 'COORDINATE_OUT', // EST/CPL sent to EXTERNAL_ACC
  TRANSFERRED_OUT = 'TRANSFERRED_OUT', // EXTERNAL_ACC ACP received & frequency change -> CLOSED
  RETURN_TO_STAND = 'RETURN_TO_STAND', // Special flow: TAXI / LINE_UP back to Ground
}

export enum ArrivalState {
  PREDICTED_INBOUND = 'PREDICTED_INBOUND', // EXTERNAL_ACC estimate received (AREA)
  FIR_ENTRY = 'FIR_ENTRY', // ACC accepted at FIR boundary & radar identified
  DESCENT_COORD = 'DESCENT_COORD', // Descent & coordination agreed (AREA -> APP)
  INBOUND = 'INBOUND', // Approach: STAR assigned & sequenced (existing state preserved)
  APPROACH_CLEARED = 'APPROACH_CLEARED', // Approach & runway assigned (runway required)
  HANDOVER_TO_TOWER = 'HANDOVER_TO_TOWER', // Established on final (APP -> TWR)
  CLEARED_TO_LAND = 'CLEARED_TO_LAND', // Tower ONLY — valid & clear runway required
  LANDED = 'LANDED', // Tower (existing state preserved)
  VACATED = 'VACATED', // Runway vacated (TWR -> GND)
  TAXI_IN = 'TAXI_IN', // Ground: taxi route to stand
  PARKED = 'PARKED', // At stand / On blocks (GND -> CLOSED)
  GO_AROUND = 'GO_AROUND', // Special flow: CLEARED_TO_LAND back to APP
  MISSED_APPROACH = 'MISSED_APPROACH', // Special flow: missed approach (APP)
  DIVERTED = 'DIVERTED', // Special flow: diversion to alternate (AREA -> CLOSED)
}

export enum OverflightState {
  PREDICTED_OVERFLIGHT = 'PREDICTED_OVERFLIGHT', // Estimate from EXTERNAL_ACC -> AREA
  FIR_ENTRY = 'FIR_ENTRY', // Accepted at FIR boundary (AREA)
  EN_ROUTE = 'EN_ROUTE', // Transiting Addis Ababa FIR (AREA)
  COORDINATE_OUT = 'COORDINATE_OUT', // EST/CPL to exit EXTERNAL_ACC (AREA)
  TRANSFERRED_OUT = 'TRANSFERRED_OUT', // ACP received from exit EXTERNAL_ACC -> CLOSED
}

export enum LocalState {
  PLANNED = 'PLANNED',
  AIRBORNE = 'AIRBORNE',
  LANDED = 'LANDED',
}

export type StripState = DepartureState | ArrivalState | OverflightState | LocalState;

export enum HandoverState {
  REQUESTED = 'REQUESTED',
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  TIMED_OUT = 'TIMED_OUT',
}

export type HandoverType = 'NONE' | 'SAME_UNIT' | 'APPROACH_AREA' | 'EXTERNAL_ACC';

/**
 * ICAO Doc 4444 Chapter 11 coordination message types modeled as strip events.
 */
export type CoordMessageType = 'EST' | 'CPL' | 'ACP' | 'LAM' | 'CDN' | 'CNL';

export type RackBayId = 'PRE_ACTIVE' | 'ACTIVE' | 'HOLDING' | 'ARRIVALS' | 'OUTBOUND';

export type Side = 'W' | 'E' | '';

export type ColourScheme = 'unit_deck' | 'briefing';

export type CoordinationStatus = 'NONE' | 'REQUESTED' | 'CONFIRMED' | 'REJECTED';

export type DisplayTimezone = 'UTC' | 'EAT';

export interface SplitTime {
  /** Time requested (hhmm UTC). Shown upper-left when different from issued. */
  requested?: string;
  /** Time issued/approved (hhmm UTC). Shown lower-right when different from requested. */
  issued?: string;
}

export interface TransferRecord {
  transferPoint: string | null;
  transferTimeUtc: string | null;
  transferLevel: string | null;
  transferringUnit: PositionRole;
  acceptingUnit: StripOwner;
  acceptedAtUtc: string | null;
  requiredMessage: CoordMessageType | null;
  messageId: string | null;
  method: 'DIGITAL' | 'VOICE_FALLBACK';
}

export interface Strip {
  id: string;
  facility: 'HAAB';
  callsign: string;
  aircraftType: string;
  wakeCategory: 'L' | 'M' | 'H' | 'J';
  kind: StripKind;
  adep: string;
  ades: string;
  /** Flagged true when IATA->ICAO import could not find a known code */
  adepUnknown?: boolean;
  adesUnknown?: boolean;
  sidStar: string;
  runway: string;
  requestedLevel: string;
  clearedLevel: string;
  rvsm: boolean;
  tas: string;
  climbOrDescendSpeed: string;
  /** Estimated time (UTC hhmm) — ETD for D, ETA/estimate over fix for A/O, est start for L */
  estimatedTime: string;
  /** Actual departure/landing/start time (UTC hhmm) */
  actualTime: string;
  route: string;
  squawk: string;
  side: Side;
  takeoffPosition: string;
  state: StripState;
  owner: StripOwner;
  /** ISO UTC timestamp recorded on each state transition */
  timestamps: Record<string, string>;
  coordinationStatus: CoordinationStatus;
  coordinationNote: string;
  /** Approach -> Area (Addis Ababa ACC) coordination status */
  accCoordinationStatus: CoordinationStatus;
  remarks: string;
  personsOnBoard: number;
  fuelEndurance: string;
  atcRefNumber: string;
  /** Departure box F: start-up request / issue */
  startupTime: SplitTime;
  /** Departure box G: ACC clearance request / issue */
  accRequestTime: SplitTime;
  /** Departure box H: revised clearance time */
  accRevisionTime: SplitTime;
  /** Departure box J: type of clearance received from ACC */
  clearanceType: string;
  /** Departure box K: revised clearance or cancellation */
  revisedClearance: string;
  /** Arrival/Local holding fix name (box A a) */
  holdingFix: string;
  /** Arrival box B: actual time over holding fix / time leaving */
  holdingActualTime: string;
  holdingLeaveTime: string;
  /** Arrival box G: pilot estimate over fix */
  pilotEstimate: string;
  /** Arrival box H / Local box G: previous reporting point / first contact / ATD */
  firstContactTime: string;
  /** Arrival box J: release point */
  releasePoint: string;
  /** Arrival box K / Local box I: expected approach time */
  expectedApproachTime: string;
  /** Arrival box L: contact point */
  contactPoint: string;
  /** Local box J: area of local flight */
  localArea: string;
  /** QNH setting displayed in domestic use box */
  qnh: string;
  /** Monotonic optimistic concurrency version checked server-side on handover */
  version: number;
  /** Previous state for controlled "correct last step" */
  previousState: StripState | null;
  previousOwner: PositionRole | null;
  /** Parking stand identifier (for pushback & turnaround linkage) */
  stand?: string;
  /** Taxi route and holding point assignment */
  taxiRoute?: string;
  /** Linked turnaround strip ID (e.g. ETH365 arrival <-> ETH100 departure) */
  linkedStripId?: string;
  linkedCallsign?: string;
  /** Neighbouring FIR code (HHAA, HSSS, HKNA, MOGADISHU_TBD, etc.) */
  externalFirCode?: string;
  /** Agreed transfer fix / point between units or FIRs */
  transferPoint?: string;
  /** Agreed transfer time (UTC hhmm) */
  transferTimeUtc?: string;
  /** Alternate aerodrome (ICAO) for diversion flow */
  alternateAerodrome?: string;
  /** True for LOCAL / training flights (simulates external ACC acceptance, never sends real messages) */
  isTraining?: boolean;
  /** True when last coordination used manual voice fallback during degraded operation */
  degradedVoiceCoord?: boolean;
  /** Active two-step handover fields (sender keeps ownership until accepted) */
  pendingHandoverId?: string | null;
  pendingToOwner?: StripOwner | null;
  pendingToState?: StripState | null;
  pendingHandoverStatus?: HandoverState | null;
  /** Last completed transfer of control record (Annex 11 / Doc 4444) */
  lastTransfer?: TransferRecord | null;
  /** Manual bay ordering index (owner only) */
  orderIndex?: number;
  /** Soft edit lock to prevent dragging while another user edits */
  editingByUid?: string | null;
  editingByName?: string | null;
  editingField?: string | null;
  /** Timestamp of creation / last update (ISO strings; Firestore mirrors serverTimestamp) */
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  /** Origin of strip data */
  source: 'FDP_IMPORT' | 'MANUAL' | 'SEED';
}

export interface ActorContext {
  uid: string;
  displayName: string;
  email: string;
  positionRole: PositionRole;
  isAdmin?: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  positionRole: PositionRole;
  isAdmin: boolean;
  updatedAt: string;
}

export interface CoordinationRequest {
  id: string;
  facility: 'HAAB';
  stripId: string;
  callsign: string;
  requestedLevel: string;
  confirmedLevel: string;
  route: string;
  runway: string;
  requestedAtUtc: string;
  requestedByUid: string;
  requestedByRole: PositionRole;
  status: 'REQUESTED' | 'CONFIRMED' | 'REJECTED';
  scope: 'TOWER_APPROACH' | 'APPROACH_ACC';
  respondedAtUtc: string;
  respondedByUid: string;
  respondedByRole: string;
  note: string;
}

/**
 * ICAO Doc 4444 Chapter 11 coordination message event (EST/CPL/ACP/LAM/CDN/CNL).
 */
export interface CoordinationMessage {
  id: string;
  facility: 'HAAB';
  stripId: string;
  callsign: string;
  type: CoordMessageType;
  fromUnit: PositionRole;
  toUnit: StripOwner;
  neighbourFirCode: string | null;
  transferPoint: string | null;
  estimatedTimeUtc: string | null;
  clearedLevel: string | null;
  squawk: string | null;
  route: string;
  status: 'SENT' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'TIMED_OUT';
  isSimulatedTraining: boolean;
  manualVoiceFallback: boolean;
  leadTimeMinutes: number | null;
  leadTimeLateWarning: boolean;
  createdAtUtc: string;
  createdByUid: string;
  createdByRole: PositionRole;
  respondedAtUtc: string;
  respondedByUid: string;
  respondedByRole: string;
  note: string;
}

/**
 * Two-step handover state machine record.
 * Sender retains ownership until status becomes ACCEPTED.
 */
export interface HandoverRecord {
  id: string;
  facility: 'HAAB';
  stripId: string;
  callsign: string;
  fromState: StripState;
  toState: StripState;
  fromOwner: PositionRole;
  toOwner: StripOwner;
  status: HandoverState;
  handoverType: HandoverType;
  requiredMessage: CoordMessageType | null;
  coordMessageId: string | null;
  transferPoint: string | null;
  transferTimeUtc: string | null;
  requestedAtUtc: string;
  expiresAtUtc: string;
  timeoutSeconds: number;
  requestedByUid: string;
  requestedByRole: PositionRole;
  respondedAtUtc: string;
  respondedByUid: string;
  respondedByRole: string;
  reason: string;
  escalatedToSupervisor: boolean;
  isSimulatedTraining: boolean;
  manualVoiceFallback: boolean;
}

export type AuditActionType =
  | 'TRANSITION'
  | 'HANDOVER_REQUEST'
  | 'HANDOVER_ACCEPT'
  | 'HANDOVER_REJECT'
  | 'HANDOVER_CANCEL'
  | 'HANDOVER_TIMEOUT'
  | 'COORD_MSG_SENT'
  | 'COORD_MSG_ACP'
  | 'COORD_MSG_REJ'
  | 'COORD_MSG_CNL'
  | 'VOICE_FALLBACK'
  | 'BAY_REORDER'
  | 'TURNAROUND_LINK'
  | 'EMERGENCY_ALERT'
  | 'CORRECT_LAST_STEP'
  | 'EDIT_FIELD'
  | 'SET_SQUAWK'
  | 'COORD_REQUEST'
  | 'COORD_CONFIRM'
  | 'COORD_REJECT'
  | 'IMPORT'
  | 'CREATE'
  | 'SEED'
  | 'CONFIG_UPDATE'
  | 'REFUSED_ACTION'
  | 'MANUAL_OVERRIDE';

export interface AuditEvent {
  id: string;
  facility: 'HAAB';
  timestampUtc: string;
  stripId: string;
  callsign: string;
  action: AuditActionType;
  actorUid: string;
  actorName: string;
  actorRole: PositionRole;
  fromState: string;
  toState: string;
  detail: string;
}

export interface RuleFlags {
  requireLevelAndRunwayForCleared: boolean;
  requireSidForCleared: boolean;
  requireSquawkForLineUp: boolean;
  requireApproachConfirmForAirborne: boolean;
  requireRunwayForClearedToLand: boolean;
  requireClearRunwayForLanding: boolean;
  enforceUniqueSquawk: boolean;
  allowPreviousOwnerCorrection: boolean;
  rejectClosedRunways: boolean;
}

export interface WestEastRules {
  /** SID prefixes mapped to West */
  westSids: string[];
  /** SID prefixes mapped to East */
  eastSids: string[];
  /** STAR prefixes mapped to West */
  westStars: string[];
  /** STAR prefixes mapped to East */
  eastStars: string[];
  /** Route keywords mapped to West */
  westRouteTokens: string[];
  /** Route keywords mapped to East */
  eastRouteTokens: string[];
  /** Fallback default when no token matches */
  defaultSide: 'W' | 'E';
}

/**
 * Configurable SSR octal allotment range (local agreement required — do not hardcode).
 */
export interface SsrAllotmentRange {
  start: string; // 4-digit octal e.g. '4100'
  end: string; // 4-digit octal e.g. '4777'
  label: string;
  scope: 'UNIT' | 'DOMESTIC';
}

/**
 * Neighbouring FIR configuration (local agreement required for transfer points/levels/times).
 * Note: Djibouti (HDAM) is inside the Addis Ababa FIR — NOT an external ACC.
 */
export interface NeighbourFirConfig {
  id: string;
  name: string;
  country: string;
  icao: string | null; // null when designator TBD (e.g. Mogadishu)
  transferPoint: string | null; // local agreement required
  transferLevel: string | null; // local agreement required
  transferTimeOffsetMin: number | null; // local agreement required
  note: string;
  localAgreementRequired: true;
}

export interface HandoverConfig {
  /** Allow automatic acceptance for SAME_UNIT positions (DELIVERY/GROUND/TOWER) only */
  sameUnitAutoAccept: boolean;
  /** Temporary placeholder timeouts (pending operational validation) */
  sameUnitTimeoutSec: number; // default 60
  approachAreaTimeoutSec: number; // default 120
  externalAccTimeoutSec: number; // default 300
  /** ICAO Doc 4444 Ch. 11 default CPL/EST lead time before transfer point (minutes) */
  cplLeadTimeMinutes: number; // default 20
  /** When true, coordination link is down: manual voice coordination recorded on strip */
  degradedMode: boolean;
}

export interface SystemConfig {
  facility: 'HAAB';
  airportName: string;
  colourScheme: ColourScheme;
  displayTimezone: DisplayTimezone;
  rackWarningThreshold: number;
  frequencies: {
    delivery: string;
    ground: string;
    tower: string;
    approach: string;
    area: string;
    externalAcc: string;
  };
  activeRunways: string[];
  closedRunways: string[];
  takeoffPositions: string[];
  currentQnh: string;
  rules: RuleFlags;
  westEastRules: WestEastRules;
  /** Empty by default — controller supplies values from AFI SSR plan & ECAA/ANSP records */
  ssrAllotments: SsrAllotmentRange[];
  neighbourFirs: NeighbourFirConfig[];
  handoverConfig: HandoverConfig;
  updatedAt: string;
  updatedBy: string;
}

export interface AirportCodeEntry {
  iata: string;
  icao: string;
  name: string;
  region: 'DOM' | 'AFR' | 'EUR' | 'ME' | 'ASIA' | 'AMER';
  /** Rough bearing from HAAB to help default W/E heuristics */
  sideHint: 'W' | 'E';
}

export interface GuardResult {
  allowed: boolean;
  reason?: string;
  warnings?: string[];
}

export interface SquawkValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
  emergencyLabel?: string;
}

export interface TransitionResult {
  ok: boolean;
  error?: string;
  warnings?: string[];
  strip?: Strip;
  handover?: HandoverRecord;
  coordMessage?: CoordinationMessage;
  conflict?: boolean;
  pendingAcceptance?: boolean;
}

export interface ImportLineError {
  line: number;
  raw: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ImportPreviewResult {
  strips: Strip[];
  errors: ImportLineError[];
  unknownAirportCodes: string[];
}
