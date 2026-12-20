import { getOwnerForState, resolveWestEast, sanitizeStripForWrite } from './rules';
import {
  ArrivalState,
  DepartureState,
  LocalState,
  PositionRole,
  Strip,
  StripKind,
  StripState,
  SystemConfig,
} from './types';

export interface FictitiousFlightPreset {
  key: string;
  label: string;
  callsign: string;
  kind: StripKind;
  aircraftType: string;
  wakeCategory: Strip['wakeCategory'];
  adep: string;
  ades: string;
  sidStar: string;
  holdingFix: string;
  route: string;
  requestedLevel: string;
  clearedLevel: string;
  tas: string;
  climbOrDescendSpeed: string;
  rvsm: boolean;
  offsetMins: number;
  runway: string;
  takeoffPosition: string;
  squawk: string;
  state: StripState;
  pob: number;
  fuelEndurance: string;
  localArea?: string;
  remarks: string;
}

export const FICTITIOUS_ET_PRESETS: FictitiousFlightPreset[] = [
  {
    key: 'eth9001',
    label: 'ETH9001 · DEP · HAAB → EGLL (Delivery)',
    callsign: 'ETH9001',
    kind: StripKind.DEPARTURE,
    aircraftType: 'B788',
    wakeCategory: 'H',
    adep: 'HAAB',
    ades: 'EGLL',
    sidStar: 'DEN2B',
    holdingFix: 'DENOT',
    route: 'HAAB DEN2B DENOT UN303 EGLL',
    requestedLevel: 'F380',
    clearedLevel: 'F380',
    tas: 'N0490',
    climbOrDescendSpeed: '250',
    rvsm: true,
    offsetMins: 40,
    runway: '07L',
    takeoffPosition: 'FULL',
    squawk: '',
    state: DepartureState.PLANNED,
    pob: 252,
    fuelEndurance: '0945',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9002',
    label: 'ETH9002 · DEP · HAAB → HKJK (Ground)',
    callsign: 'ETH9002',
    kind: StripKind.DEPARTURE,
    aircraftType: 'B38M',
    wakeCategory: 'M',
    adep: 'HAAB',
    ades: 'HKJK',
    sidStar: 'LUG2A',
    holdingFix: 'LUGUR',
    route: 'HAAB LUG2A LUGUR UM997 HKJK',
    requestedLevel: 'F350',
    clearedLevel: 'F350',
    tas: 'N0460',
    climbOrDescendSpeed: '250',
    rvsm: true,
    offsetMins: 22,
    runway: '07L',
    takeoffPosition: 'A1',
    squawk: '',
    state: DepartureState.CLEARED,
    pob: 154,
    fuelEndurance: '0415',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9003',
    label: 'ETH9003 · DEP · HAAB → DNMM (Tower)',
    callsign: 'ETH9003',
    kind: StripKind.DEPARTURE,
    aircraftType: 'A359',
    wakeCategory: 'H',
    adep: 'HAAB',
    ades: 'DNMM',
    sidStar: 'BUB1B',
    holdingFix: 'BUBAK',
    route: 'HAAB BUB1B BUBAK UM216 DNMM',
    requestedLevel: 'F380',
    clearedLevel: 'F360',
    tas: 'N0495',
    climbOrDescendSpeed: '250',
    rvsm: true,
    offsetMins: 8,
    runway: '07L',
    takeoffPosition: 'FULL',
    squawk: '4512',
    state: DepartureState.HOLDING,
    pob: 289,
    fuelEndurance: '0730',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9004',
    label: 'ETH9004 · DEP · HAAB → OMDB (Approach)',
    callsign: 'ETH9004',
    kind: StripKind.DEPARTURE,
    aircraftType: 'B77L',
    wakeCategory: 'H',
    adep: 'HAAB',
    ades: 'OMDB',
    sidStar: 'DIR1B',
    holdingFix: 'DIROK',
    route: 'HAAB DIR1B DIROK UG652 OMDB',
    requestedLevel: 'F390',
    clearedLevel: 'F390',
    tas: 'N0495',
    climbOrDescendSpeed: '250',
    rvsm: true,
    offsetMins: -10,
    runway: '07L',
    takeoffPosition: 'FULL',
    squawk: '4514',
    state: DepartureState.AIRBORNE,
    pob: 268,
    fuelEndurance: '0610',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9005',
    label: 'ETH9005 · ARR · KIAD → HAAB (Approach)',
    callsign: 'ETH9005',
    kind: StripKind.ARRIVAL,
    aircraftType: 'A35K',
    wakeCategory: 'H',
    adep: 'KIAD',
    ades: 'HAAB',
    sidStar: 'DEN1A',
    holdingFix: 'DENOT',
    route: 'KIAD DEN1A DENOT HAAB',
    requestedLevel: 'F240',
    clearedLevel: 'F240',
    tas: 'N0500',
    climbOrDescendSpeed: '220',
    rvsm: true,
    offsetMins: 16,
    runway: '07L',
    takeoffPosition: '',
    squawk: '3412',
    state: ArrivalState.INBOUND,
    pob: 312,
    fuelEndurance: '0320',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9006',
    label: 'ETH9006 · ARR · HDAM → HAAB (Tower)',
    callsign: 'ETH9006',
    kind: StripKind.ARRIVAL,
    aircraftType: 'B738',
    wakeCategory: 'M',
    adep: 'HDAM',
    ades: 'HAAB',
    sidStar: 'DER1A',
    holdingFix: 'DERBA',
    route: 'HDAM DER1A DERBA HAAB',
    requestedLevel: 'A110',
    clearedLevel: 'A110',
    tas: 'N0450',
    climbOrDescendSpeed: '180',
    rvsm: true,
    offsetMins: 4,
    runway: '07L',
    takeoffPosition: '',
    squawk: '3414',
    state: ArrivalState.CLEARED_TO_LAND,
    pob: 136,
    fuelEndurance: '0215',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9007',
    label: 'ETH9007 · ARR · HADR → HAAB (Ground)',
    callsign: 'ETH9007',
    kind: StripKind.ARRIVAL,
    aircraftType: 'DH8D',
    wakeCategory: 'M',
    adep: 'HADR',
    ades: 'HAAB',
    sidStar: 'DIR1A',
    holdingFix: 'DIROK',
    route: 'HADR DIR1A DIROK HAAB',
    requestedLevel: 'GND',
    clearedLevel: 'GND',
    tas: 'N0020',
    climbOrDescendSpeed: '140',
    rvsm: false,
    offsetMins: -8,
    runway: '07L',
    takeoffPosition: '',
    squawk: '3416',
    state: ArrivalState.VACATED,
    pob: 68,
    fuelEndurance: '0150',
    remarks: 'Fictitious ET training card',
  },
  {
    key: 'eth9008',
    label: 'ETH9008 · LOC · HAAB Circuit (Tower)',
    callsign: 'ETH9008',
    kind: StripKind.LOCAL,
    aircraftType: 'DH8D',
    wakeCategory: 'M',
    adep: 'HAAB',
    ades: 'HAAB',
    sidStar: 'VFR',
    holdingFix: 'CTR N',
    route: 'HAAB CTR NORTH CIRCUITS HAAB',
    requestedLevel: 'A105',
    clearedLevel: 'A105',
    tas: 'N0190',
    climbOrDescendSpeed: '130',
    rvsm: false,
    offsetMins: 15,
    runway: '07L',
    takeoffPosition: 'B',
    squawk: '0421',
    state: LocalState.PLANNED,
    pob: 4,
    fuelEndurance: '0300',
    localArea: 'RWY 07L RIGHT HAND CIRCUIT',
    remarks: 'Fictitious ET Academy training',
  },
];

function hhmmFromOffset(offsetMins: number, nowMs: number): string {
  const d = new Date(nowMs + offsetMins * 60_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function buildStripFromPreset(
  preset: FictitiousFlightPreset,
  config: SystemConfig,
  actorUid: string,
  nowMs: number = Date.now(),
): Strip {
  const nowIso = new Date(nowMs).toISOString();
  const est = hhmmFromOffset(preset.offsetMins, nowMs);
  const side = resolveWestEast(
    {
      sidStar: preset.sidStar,
      route: preset.route,
      adep: preset.adep,
      ades: preset.ades,
      kind: preset.kind,
    },
    config,
  );
  const owner = getOwnerForState(preset.kind, preset.state);
  const isAirborneDep = preset.kind === StripKind.DEPARTURE && preset.state === DepartureState.AIRBORNE;
  const isClearedDep =
    preset.kind === StripKind.DEPARTURE &&
    [DepartureState.CLEARED, DepartureState.HOLDING, DepartureState.AIRBORNE].includes(
      preset.state as DepartureState,
    );
  const id = `et_${preset.callsign.toLowerCase()}_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  return sanitizeStripForWrite({
    id,
    facility: 'HAAB',
    callsign: preset.callsign,
    aircraftType: preset.aircraftType,
    wakeCategory: preset.wakeCategory,
    kind: preset.kind,
    adep: preset.adep,
    ades: preset.ades,
    sidStar: preset.sidStar,
    runway: preset.runway || config.activeRunways[0] || '07L',
    requestedLevel: preset.requestedLevel,
    clearedLevel: preset.clearedLevel,
    rvsm: preset.rvsm,
    tas: preset.tas,
    climbOrDescendSpeed: preset.climbOrDescendSpeed,
    estimatedTime: est,
    actualTime: isAirborneDep ? est : '',
    route: preset.route,
    squawk: preset.squawk,
    side,
    takeoffPosition: preset.takeoffPosition,
    state: preset.state,
    owner,
    timestamps: { [preset.state]: nowIso },
    coordinationStatus: isAirborneDep ? 'CONFIRMED' : 'NONE',
    coordinationNote: isAirborneDep ? `Approved ${preset.clearedLevel}` : '',
    accCoordinationStatus: 'NONE',
    remarks: preset.remarks,
    personsOnBoard: preset.pob,
    fuelEndurance: preset.fuelEndurance,
    atcRefNumber: `ET-${preset.callsign.replace(/\D/g, '') || '001'}`,
    startupTime: isClearedDep
      ? { requested: hhmmFromOffset(preset.offsetMins - 20, nowMs), issued: hhmmFromOffset(preset.offsetMins - 17, nowMs) }
      : { requested: '', issued: '' },
    accRequestTime: isClearedDep || preset.kind === StripKind.LOCAL
      ? { requested: hhmmFromOffset(preset.offsetMins - 25, nowMs), issued: hhmmFromOffset(preset.offsetMins - 22, nowMs) }
      : { requested: '', issued: '' },
    accRevisionTime: { requested: '', issued: '' },
    clearanceType: isClearedDep ? `STD ${preset.sidStar}` : '',
    revisedClearance: '',
    holdingFix: preset.holdingFix,
    holdingActualTime: preset.kind === StripKind.ARRIVAL ? hhmmFromOffset(preset.offsetMins - 6, nowMs) : '',
    holdingLeaveTime: preset.state === ArrivalState.VACATED ? hhmmFromOffset(preset.offsetMins - 2, nowMs) : '',
    pilotEstimate: preset.kind === StripKind.ARRIVAL ? est : '',
    firstContactTime: preset.kind !== StripKind.DEPARTURE ? hhmmFromOffset(preset.offsetMins - 12, nowMs) : '',
    releasePoint: preset.kind === StripKind.ARRIVAL ? preset.holdingFix : '',
    expectedApproachTime: preset.kind !== StripKind.DEPARTURE ? est : '',
    contactPoint:
      preset.kind === StripKind.ARRIVAL
        ? preset.state === ArrivalState.INBOUND
          ? 'APP'
          : `TWR ${config.frequencies.tower}`
        : preset.kind === StripKind.LOCAL
          ? `TWR ${config.frequencies.tower}`
          : '',
    localArea: preset.localArea ?? '',
    qnh: config.currentQnh,
    version: 1,
    previousState: null,
    previousOwner: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorUid,
    source: 'MANUAL',
  });
}

export function buildAllFictitiousEtFlights(config: SystemConfig, actorUid: string): Strip[] {
  const nowMs = Date.now();
  return FICTITIOUS_ET_PRESETS.map((preset) => buildStripFromPreset(preset, config, actorUid, nowMs));
}

export interface CustomFlightCardInput {
  callsign: string;
  kind: StripKind;
  aircraftType: string;
  wakeCategory: Strip['wakeCategory'];
  adep: string;
  ades: string;
  sidStar: string;
  holdingFix: string;
  route: string;
  requestedLevel: string;
  clearedLevel: string;
  tas: string;
  estimatedTime: string;
  runway: string;
  takeoffPosition: string;
  squawk: string;
  pob: number;
  fuelEndurance: string;
  rvsm: boolean;
  localArea: string;
  remarks: string;
  initialState?: StripState;
}

export function buildCustomFlightCard(
  input: CustomFlightCardInput,
  config: SystemConfig,
  actorUid: string,
): Strip {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const defaultState: StripState =
    input.kind === StripKind.DEPARTURE
      ? DepartureState.PLANNED
      : input.kind === StripKind.ARRIVAL
        ? ArrivalState.INBOUND
        : LocalState.PLANNED;
  const state = input.initialState ?? defaultState;
  const owner = getOwnerForState(input.kind, state);
  const cleanCallsign = input.callsign.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanAdep = input.adep.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanAdes = input.ades.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanSidStar = input.sidStar.trim().toUpperCase();
  const cleanRoute =
    input.route.trim().toUpperCase() ||
    [cleanAdep, cleanSidStar, cleanAdes].filter(Boolean).join(' ');
  const side = resolveWestEast(
    {
      sidStar: cleanSidStar,
      route: cleanRoute,
      adep: cleanAdep,
      ades: cleanAdes,
      kind: input.kind,
    },
    config,
  );
  const isAirborneDep = input.kind === StripKind.DEPARTURE && state === DepartureState.AIRBORNE;
  const id = `card_${(cleanCallsign || 'flt').toLowerCase()}_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  return sanitizeStripForWrite({
    id,
    facility: 'HAAB',
    callsign: cleanCallsign,
    aircraftType: input.aircraftType.trim().toUpperCase(),
    wakeCategory: input.wakeCategory,
    kind: input.kind,
    adep: cleanAdep,
    ades: cleanAdes,
    sidStar: cleanSidStar,
    runway: input.runway.trim().toUpperCase(),
    requestedLevel: input.requestedLevel.trim().toUpperCase(),
    clearedLevel: input.clearedLevel.trim().toUpperCase(),
    rvsm: input.rvsm,
    tas: input.tas.trim().toUpperCase(),
    climbOrDescendSpeed: input.aircraftType.toUpperCase() === 'DH8D' ? '180' : '250',
    estimatedTime: input.estimatedTime.replace(/[^0-9]/g, '').slice(0, 4),
    actualTime: isAirborneDep ? input.estimatedTime.replace(/[^0-9]/g, '').slice(0, 4) : '',
    route: cleanRoute,
    squawk: input.squawk.trim().slice(0, 4),
    side,
    takeoffPosition: input.takeoffPosition.trim().toUpperCase(),
    state,
    owner,
    timestamps: { [state]: nowIso },
    coordinationStatus: isAirborneDep ? 'CONFIRMED' : 'NONE',
    coordinationNote: isAirborneDep ? `Approved ${input.clearedLevel.toUpperCase()}` : '',
    accCoordinationStatus: 'NONE',
    remarks: input.remarks.trim(),
    personsOnBoard: input.pob,
    fuelEndurance: input.fuelEndurance.replace(/[^0-9]/g, '').slice(0, 4),
    atcRefNumber: `ET-${cleanCallsign.replace(/\D/g, '').slice(-4) || '001'}`,
    startupTime: { requested: '', issued: '' },
    accRequestTime: { requested: '', issued: '' },
    accRevisionTime: { requested: '', issued: '' },
    clearanceType: '',
    revisedClearance: '',
    holdingFix: input.holdingFix.trim().toUpperCase(),
    holdingActualTime: '',
    holdingLeaveTime: '',
    pilotEstimate: input.kind === StripKind.ARRIVAL ? input.estimatedTime.replace(/[^0-9]/g, '').slice(0, 4) : '',
    firstContactTime: '',
    releasePoint: input.kind === StripKind.ARRIVAL ? input.holdingFix.trim().toUpperCase() : '',
    expectedApproachTime: '',
    contactPoint: input.kind === StripKind.ARRIVAL ? 'APP' : input.kind === StripKind.LOCAL ? `TWR ${config.frequencies.tower}` : '',
    localArea: input.localArea.trim().toUpperCase(),
    qnh: config.currentQnh,
    version: 1,
    previousState: null,
    previousOwner: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actorUid,
    source: 'MANUAL',
  });
}
