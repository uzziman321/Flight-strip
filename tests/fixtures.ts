import { DEFAULT_CONFIG } from '../src/domain/constants';
import { getOwnerForState, resolveWestEast, sanitizeStripForWrite } from '../src/domain/rules';
import {
  ActorContext,
  ArrivalState,
  CoordinationRequest,
  DepartureState,
  LocalState,
  PositionRole,
  Strip,
  StripKind,
} from '../src/domain/types';
import { MemoryStripRepository } from '../src/services/memoryAdapter';

export const FIXTURE_ADVISORY_TSV = `DATE\tPFLT\tFROM\tTO\tSTA\tETA\tEQ\tTAIL\tFLT\tORIG\tDEST\tSTD\tETD
21 Dec\t365\tJIB\tADD\t16:40\t16:30\t738\tBCZ\t100\tADD\tMQX\t0300\t0250
21 Dec\t820\tKGL\tADD\t02:20\t02:20\t738\tAQQ\t162\tADD\tGDQ\t0340\t0330
21 Dec\t158\tASO\tADD\t15:40\t15:40\t738\tBDA\t137\tADD\tASO\t0400\t0350
21 Dec\t359\tEBB\tADD\t03:25\t03:25\t738\tASJ\t206\tADD\tDIR\t0410\t0400
21 Dec\t902\tLOS\tADD\t02:00\t02:00\t7M8\tBAJ\t660\tADD\tDXB\t0430\t0420
21 Dec\t645\tHKG\tADD\t02:35\t02:35\t789\tAUQ\t845\tADD\tCPT\t0430\t0420
21 Dec\t946\tNDJ\tADD\t04:50\t04:50\t7M8\tAWK\t807\tADD\tKGL\t0510\t0500
21 Dec\t858\tJNB\tADD\t02:35\t02:35\t7M8\tBAK\t805\tADD\tDAR\t0510\t0500
21 Dec\t855\tZNZ\tADD\t03:25\t03:25\t73W\tALN\t352\tADD\tJUB\t0515\t0505
21 Dec\t639\tSIN\tADD\t03:05\t03:05\t359\tAVD\t813\tADD\tZNZ\t0520\t0510
21 Dec\t713\tFCO\tADD\t03:40\t03:40\t788\tAOP\t815\tADD\tJRO\t0520\t0510
21 Dec\t729\tGVA\tADD\t03:40\t03:40\t359\tAYM\t921\tADD\tACC\t0525\t0515
21 Dec\t826\tDAR\tADD\t03:35\t03:35\t7M8\tAWF\t833\tADD\tMUB\t0525\t0515
21 Dec\t615\tAUH\tADD\t04:45\t04:45\t7M8\tBAL\t917\tADD\tCOO\t0530\t0520
21 Dec\t731\tVIE\tADD\t03:00\t03:00\t788\tATH\t823\tADD\tVFA\t0530\t0520
21 Dec\t687\tDEL\tADD\t03:15\t03:15\t788\tASH\t516\tADD\tLFW\t0535\t0525
21 Dec\t309\tNBO\tADD\t02:20\t02:20\t788\tARE\t835\tADD\tWDH\t0535\t0525`;

interface DepSeed {
  cs: string;
  ac: string;
  wake: Strip['wakeCategory'];
  ades: string;
  sid: string;
  lvl: string;
  tas: string;
  etd: string;
  pob: number;
  end: string;
  state: DepartureState;
  sq?: string;
  pos?: string;
  coord?: Strip['coordinationStatus'];
  rmk?: string;
}

interface ArrSeed {
  cs: string;
  ac: string;
  wake: Strip['wakeCategory'];
  adep: string;
  star: string;
  lvl: string;
  tas: string;
  eta: string;
  pob: number;
  end: string;
  state: ArrivalState;
  sq?: string;
  fix: string;
  rmk?: string;
}

/**
 * Test-only fixture generator for Vitest acceptance tests (kept outside src/).
 */
export function buildTestDay(actorUid = 'test'): {
  strips: Strip[];
  coordinationRequests: CoordinationRequest[];
} {
  const now = new Date();
  const baseMs = now.getTime();
  const isoAgo = (mins: number) => new Date(baseMs - mins * 60_000).toISOString();
  const hhmmFromBase = (offsetMins: number) => {
    const d = new Date(baseMs + offsetMins * 60_000);
    return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };

  const departures: DepSeed[] = [
    // Delivery — 13 PLANNED (>12 rack warning test)
    { cs: 'ETH302', ac: 'B38M', wake: 'M', ades: 'HKJK', sid: 'LUG2A', lvl: 'F350', tas: 'N0460', etd: hhmmFromBase(35), pob: 156, end: '0415', state: DepartureState.PLANNED },
    { cs: 'ETH600', ac: 'B788', wake: 'H', ades: 'OMDB', sid: 'DIR1B', lvl: 'F390', tas: 'N0490', etd: hhmmFromBase(42), pob: 248, end: '0610', state: DepartureState.PLANNED },
    { cs: 'ETH901', ac: 'A359', wake: 'H', ades: 'DNMM', sid: 'BUB1B', lvl: 'F380', tas: 'N0495', etd: hhmmFromBase(48), pob: 294, end: '0730', state: DepartureState.PLANNED },
    { cs: 'ETH700', ac: 'B789', wake: 'H', ades: 'EGLL', sid: 'DEN2B', lvl: 'F380', tas: 'N0495', etd: hhmmFromBase(55), pob: 279, end: '0945', state: DepartureState.PLANNED },
    { cs: 'ETH809', ac: 'B788', wake: 'H', ades: 'FAOR', sid: 'KUS1A', lvl: 'F370', tas: 'N0485', etd: hhmmFromBase(60), pob: 236, end: '0715', state: DepartureState.PLANNED },
    { cs: 'ETH404', ac: 'B38M', wake: 'M', ades: 'HDAM', sid: 'DER1B', lvl: 'F330', tas: 'N0455', etd: hhmmFromBase(64), pob: 138, end: '0310', state: DepartureState.PLANNED },
    { cs: 'ETH112', ac: 'DH8D', wake: 'M', ades: 'HADR', sid: 'DIR1B', lvl: 'F210', tas: 'N0290', etd: hhmmFromBase(68), pob: 68, end: '0245', state: DepartureState.PLANNED },
    { cs: 'ETH134', ac: 'DH8D', wake: 'M', ades: 'HABD', sid: 'BUB1B', lvl: 'F200', tas: 'N0285', etd: hhmmFromBase(72), pob: 72, end: '0250', state: DepartureState.PLANNED },
    { cs: 'ETH500', ac: 'A35K', wake: 'H', ades: 'KIAD', sid: 'DEN2B', lvl: 'F360', tas: 'N0505', etd: hhmmFromBase(78), pob: 318, end: '1520', state: DepartureState.PLANNED },
    { cs: 'ETH640', ac: 'B77L', wake: 'H', ades: 'VABB', sid: 'GOG2A', lvl: 'F370', tas: 'N0495', etd: hhmmFromBase(82), pob: 262, end: '0740', state: DepartureState.PLANNED },
    { cs: 'ETH841', ac: 'B788', wake: 'H', ades: 'HTDA', sid: 'LUG2A', lvl: 'F370', tas: 'N0485', etd: hhmmFromBase(88), pob: 221, end: '0510', state: DepartureState.PLANNED },
    { cs: 'ETH688', ac: 'A359', wake: 'H', ades: 'ZGSZ', sid: 'GOG2A', lvl: 'F370', tas: 'N0500', etd: hhmmFromBase(95), pob: 288, end: '1155', state: DepartureState.PLANNED },
    { cs: 'SVA431', ac: 'B789', wake: 'H', ades: 'OEJN', sid: 'ASB1B', lvl: 'F380', tas: 'N0495', etd: hhmmFromBase(102), pob: 254, end: '0440', state: DepartureState.PLANNED, rmk: 'Briefing office' },

    // Ground — 13 departures
    { cs: 'ETH308', ac: 'B738', wake: 'M', ades: 'HUEN', sid: 'KUS1A', lvl: 'F360', tas: 'N0455', etd: hhmmFromBase(24), pob: 148, end: '0430', state: DepartureState.CLEARED, pos: 'A1' },
    { cs: 'ETH873', ac: 'B738', wake: 'M', ades: 'HRYR', sid: 'KUS1A', lvl: 'F360', tas: 'N0450', etd: hhmmFromBase(26), pob: 134, end: '0445', state: DepartureState.CLEARED, pos: 'B' },
    { cs: 'ETH420', ac: 'B38M', wake: 'M', ades: 'OERK', sid: 'DIR1B', lvl: 'F370', tas: 'N0465', etd: hhmmFromBase(29), pob: 162, end: '0515', state: DepartureState.CLEARED, pos: 'A2' },
    { cs: 'ETH156', ac: 'DH8D', wake: 'M', ades: 'HAMK', sid: 'ASB1B', lvl: 'F210', tas: 'N0290', etd: hhmmFromBase(31), pob: 64, end: '0300', state: DepartureState.CLEARED, pos: 'B' },
    { cs: 'QTR1428', ac: 'A359', wake: 'H', ades: 'OTHH', sid: 'DIR1B', lvl: 'F390', tas: 'N0495', etd: hhmmFromBase(33), pob: 271, end: '0550', state: DepartureState.CLEARED, pos: 'FULL', rmk: 'Briefing office' },
    { cs: 'ETH704', ac: 'A359', wake: 'H', ades: 'LFPG', sid: 'DEN2B', lvl: 'F380', tas: 'N0495', etd: hhmmFromBase(19), pob: 292, end: '0910', state: DepartureState.START_UP, pos: 'FULL' },
    { cs: 'ETH911', ac: 'B788', wake: 'H', ades: 'DGAA', sid: 'BUB1B', lvl: 'F380', tas: 'N0485', etd: hhmmFromBase(20), pob: 231, end: '0810', state: DepartureState.START_UP, pos: 'A1' },
    { cs: 'ETH356', ac: 'B738', wake: 'M', ades: 'HJJJ', sid: 'KUS1A', lvl: 'F340', tas: 'N0450', etd: hhmmFromBase(21), pob: 118, end: '0350', state: DepartureState.START_UP, pos: 'A2' },
    { cs: 'ETH172', ac: 'DH8D', wake: 'M', ades: 'HAJM', sid: 'BUB1B', lvl: 'F180', tas: 'N0275', etd: hhmmFromBase(22), pob: 59, end: '0230', state: DepartureState.START_UP, pos: 'B' },
    { cs: 'ETH706', ac: 'B789', wake: 'H', ades: 'EDDF', sid: 'DEN2B', lvl: 'F380', tas: 'N0495', etd: hhmmFromBase(12), pob: 276, end: '0900', state: DepartureState.TAXI, pos: 'FULL' },
    { cs: 'ETH312', ac: 'B38M', wake: 'M', ades: 'HKMO', sid: 'LUG2A', lvl: 'F350', tas: 'N0460', etd: hhmmFromBase(14), pob: 141, end: '0410', state: DepartureState.TAXI, pos: 'A1' },
    { cs: 'ETH638', ac: 'B788', wake: 'H', ades: 'VTBS', sid: 'GOG2A', lvl: 'F370', tas: 'N0490', etd: hhmmFromBase(15), pob: 256, end: '1045', state: DepartureState.TAXI, pos: 'FULL' },
    { cs: 'UAE724', ac: 'B77L', wake: 'H', ades: 'OMDB', sid: 'DIR1B', lvl: 'F390', tas: 'N0495', etd: hhmmFromBase(16), pob: 304, end: '0545', state: DepartureState.TAXI, pos: 'FULL', rmk: 'Briefing office' },

    // Tower — 3 HOLDING + 2 LINE_UP
    { cs: 'ETH817', ac: 'A359', wake: 'H', ades: 'FMMI', sid: 'LUG2A', lvl: 'F390', tas: 'N0495', etd: hhmmFromBase(6), pob: 268, end: '0640', state: DepartureState.HOLDING, pos: 'A1', sq: '4211', coord: 'REQUESTED' },
    { cs: 'ETH318', ac: 'B738', wake: 'M', ades: 'HTKJ', sid: 'LUG2A', lvl: 'F350', tas: 'N0455', etd: hhmmFromBase(8), pob: 129, end: '0400', state: DepartureState.HOLDING, pos: 'A2', coord: 'NONE' },
    { cs: 'ETH180', ac: 'DH8D', wake: 'M', ades: 'HALA', sid: 'LUG2A', lvl: 'F170', tas: 'N0275', etd: hhmmFromBase(9), pob: 66, end: '0215', state: DepartureState.HOLDING, pos: 'B', sq: '4215', coord: 'REQUESTED' },
    { cs: 'ETH728', ac: 'B788', wake: 'H', ades: 'LIRF', sid: 'DEN2B', lvl: 'F380', tas: 'N0490', etd: hhmmFromBase(2), pob: 251, end: '0815', state: DepartureState.LINE_UP, pos: 'FULL', sq: '4201', coord: 'CONFIRMED' },
    { cs: 'ETH921', ac: 'B789', wake: 'H', ades: 'DNAA', sid: 'BUB1B', lvl: 'F380', tas: 'N0490', etd: hhmmFromBase(3), pob: 264, end: '0705', state: DepartureState.LINE_UP, pos: 'A1', sq: '4203', coord: 'REQUESTED' },

    // Approach — 3 AIRBORNE
    { cs: 'ETH604', ac: 'B788', wake: 'H', ades: 'ZBAA', sid: 'GOG2A', lvl: 'F370', tas: 'N0495', etd: hhmmFromBase(-10), pob: 259, end: '1230', state: DepartureState.AIRBORNE, pos: 'FULL', sq: '4170', coord: 'CONFIRMED' },
    { cs: 'ETH829', ac: 'A359', wake: 'H', ades: 'FACT', sid: 'KUS1A', lvl: 'F380', tas: 'N0495', etd: hhmmFromBase(-14), pob: 281, end: '0850', state: DepartureState.AIRBORNE, pos: 'FULL', sq: '4172', coord: 'CONFIRMED' },
    { cs: 'THY677', ac: 'B738', wake: 'M', ades: 'LTFM', sid: 'DEN2B', lvl: 'F360', tas: 'N0455', etd: hhmmFromBase(-18), pob: 149, end: '0715', state: DepartureState.AIRBORNE, pos: 'A1', sq: '4174', coord: 'CONFIRMED', rmk: 'Briefing office' },

    // Closed — 2 TO_ACC
    { cs: 'ETH620', ac: 'B788', wake: 'H', ades: 'OERK', sid: 'DIR1B', lvl: 'F370', tas: 'N0490', etd: hhmmFromBase(-45), pob: 244, end: '0515', state: DepartureState.TO_ACC, pos: 'FULL', sq: '4102', coord: 'CONFIRMED' },
    { cs: 'ETH106', ac: 'DH8D', wake: 'M', ades: 'HAGN', sid: 'BUB1B', lvl: 'F200', tas: 'N0285', etd: hhmmFromBase(-52), pob: 70, end: '0240', state: DepartureState.TO_ACC, pos: 'B', sq: '4105', coord: 'CONFIRMED' },
  ];

  const arrivals: ArrSeed[] = [
    { cs: 'ETH301', ac: 'B38M', wake: 'M', adep: 'HKJK', star: 'LUG1A', lvl: 'F190', tas: 'N0455', eta: hhmmFromBase(11), pob: 152, end: '0245', state: ArrivalState.INBOUND, sq: '3311', fix: 'LUGUR' },
    { cs: 'ETH601', ac: 'B788', wake: 'H', adep: 'OMDB', star: 'DIR1A', lvl: 'F220', tas: 'N0485', eta: hhmmFromBase(15), pob: 241, end: '0410', state: ArrivalState.INBOUND, sq: '3312', fix: 'DIROK' },
    { cs: 'ETH705', ac: 'A359', wake: 'H', adep: 'LFPG', star: 'DEN1A', lvl: 'A095', tas: 'N0220', eta: hhmmFromBase(2), pob: 288, end: '0230', state: ArrivalState.CLEARED_TO_LAND, sq: '3201', fix: 'DENOT' },
    { cs: 'ETH707', ac: 'B789', wake: 'H', adep: 'EDDF', star: 'DEN1A', lvl: 'A076', tas: 'N0145', eta: hhmmFromBase(-2), pob: 274, end: '0215', state: ArrivalState.LANDED, sq: '3111', fix: 'DENOT' },
    { cs: 'ETH816', ac: 'A359', wake: 'H', adep: 'FMMI', star: 'LUG1A', lvl: 'GND', tas: 'N0020', eta: hhmmFromBase(-9), pob: 261, end: '0200', state: ArrivalState.VACATED, sq: '3101', fix: 'LUGUR' },
    { cs: 'ETH729', ac: 'B788', wake: 'H', adep: 'LIRF', star: 'DEN1A', lvl: 'GND', tas: 'N0015', eta: hhmmFromBase(-20), pob: 245, end: '0200', state: ArrivalState.TAXI_IN, sq: '3051', fix: 'DENOT' },
    { cs: 'ETH828', ac: 'A359', wake: 'H', adep: 'FACT', star: 'KUS1B', lvl: 'GND', tas: '0', eta: hhmmFromBase(-40), pob: 277, end: '0130', state: ArrivalState.PARKED, sq: '3011', fix: 'KUSAM' },
  ];

  const strips: Strip[] = [];
  const coordinationRequests: CoordinationRequest[] = [];

  departures.forEach((d, idx) => {
    const id = `fx_dep_${String(idx + 1).padStart(2, '0')}`;
    const route = `HAAB ${d.sid} ${d.ades}`;
    const isPastPlanned = d.state !== DepartureState.PLANNED;
    const isPastGround = [
      DepartureState.HOLDING,
      DepartureState.LINE_UP,
      DepartureState.AIRBORNE,
      DepartureState.TO_ACC,
    ].includes(d.state);
    const isAirborne = d.state === DepartureState.AIRBORNE || d.state === DepartureState.TO_ACC;
    const side = resolveWestEast({ sidStar: d.sid, route, adep: 'HAAB', ades: d.ades, kind: StripKind.DEPARTURE }, DEFAULT_CONFIG);
    const coordStatus = d.coord ?? (isAirborne ? 'CONFIRMED' : 'NONE');

    const timestamps: Record<string, string> = {
      [DepartureState.PLANNED]: isoAgo(75),
    };
    if (isPastPlanned) timestamps[DepartureState.CLEARED] = isoAgo(50);
    if ([DepartureState.START_UP, DepartureState.TAXI].includes(d.state) || isPastGround) {
      timestamps[DepartureState.START_UP] = isoAgo(38);
    }
    if (d.state === DepartureState.TAXI || isPastGround) {
      timestamps[DepartureState.TAXI] = isoAgo(26);
    }
    if (isPastGround) timestamps[DepartureState.HOLDING] = isoAgo(16);
    if (d.state === DepartureState.LINE_UP || isAirborne) timestamps[DepartureState.LINE_UP] = isoAgo(8);
    if (isAirborne) timestamps[DepartureState.AIRBORNE] = isoAgo(4);
    if (d.state === DepartureState.TO_ACC) timestamps[DepartureState.TO_ACC] = isoAgo(2);

    strips.push(
      sanitizeStripForWrite({
        id,
        facility: 'HAAB',
        callsign: d.cs,
        aircraftType: d.ac,
        wakeCategory: d.wake,
        kind: StripKind.DEPARTURE,
        adep: 'HAAB',
        ades: d.ades,
        sidStar: d.sid,
        runway: '07L',
        requestedLevel: d.lvl,
        clearedLevel: isPastPlanned ? d.lvl : '',
        rvsm: d.ac !== 'DH8D',
        tas: d.tas,
        climbOrDescendSpeed: d.ac === 'DH8D' ? '180' : '250',
        estimatedTime: d.etd,
        actualTime: isAirborne ? hhmmFromBase(-10) : '',
        route,
        squawk: d.sq ?? '',
        side,
        takeoffPosition: d.pos ?? '',
        state: d.state,
        owner: getOwnerForState(StripKind.DEPARTURE, d.state),
        timestamps,
        coordinationStatus: coordStatus,
        coordinationNote: coordStatus === 'CONFIRMED' ? `Approved ${d.lvl}` : '',
        accCoordinationStatus: d.state === DepartureState.TO_ACC ? 'CONFIRMED' : 'NONE',
        remarks: d.rmk ?? 'LIDO FDP',
        personsOnBoard: d.pob,
        fuelEndurance: d.end,
        atcRefNumber: `ET-DEP-${100 + idx}`,
        startupTime: isPastPlanned ? { requested: hhmmFromBase(-18), issued: hhmmFromBase(-15) } : { requested: '', issued: '' },
        accRequestTime: isPastPlanned ? { requested: hhmmFromBase(-24), issued: hhmmFromBase(-21) } : { requested: '', issued: '' },
        accRevisionTime: { requested: '', issued: '' },
        clearanceType: isPastPlanned ? `STD ${d.sid}` : '',
        revisedClearance: '',
        holdingFix: '',
        holdingActualTime: '',
        holdingLeaveTime: '',
        pilotEstimate: '',
        firstContactTime: '',
        releasePoint: '',
        expectedApproachTime: '',
        contactPoint: '',
        localArea: '',
        qnh: DEFAULT_CONFIG.currentQnh,
        version: 1,
        previousState: null,
        previousOwner: null,
        createdAt: isoAgo(90),
        updatedAt: isoAgo(10),
        createdBy: actorUid,
        source: 'SEED',
      }),
    );

    if (coordStatus === 'REQUESTED') {
      coordinationRequests.push({
        id: `coord_${id}`,
        facility: 'HAAB',
        stripId: id,
        callsign: d.cs,
        requestedLevel: d.lvl,
        confirmedLevel: '',
        route,
        runway: '07L',
        requestedAtUtc: isoAgo(5),
        requestedByUid: actorUid,
        requestedByRole: PositionRole.TOWER,
        status: 'REQUESTED',
        scope: 'TOWER_APPROACH',
        respondedAtUtc: '',
        respondedByUid: '',
        respondedByRole: '',
        note: `Tower requests ${d.lvl} via ${d.sid}`,
      });
    }
  });

  arrivals.forEach((a, idx) => {
    const id = `fx_arr_${String(idx + 1).padStart(2, '0')}`;
    const route = `${a.adep} ${a.star} HAAB`;
    const side = resolveWestEast({ sidStar: a.star, route, adep: a.adep, ades: 'HAAB', kind: StripKind.ARRIVAL }, DEFAULT_CONFIG);
    const isLandedOrLater = [
      ArrivalState.LANDED,
      ArrivalState.VACATED,
      ArrivalState.TAXI_IN,
      ArrivalState.PARKED,
    ].includes(a.state);
    const timestamps: Record<string, string> = {
      [ArrivalState.INBOUND]: isoAgo(70),
    };
    if (a.state !== ArrivalState.INBOUND) timestamps[ArrivalState.CLEARED_TO_LAND] = isoAgo(25);
    if (isLandedOrLater) timestamps[ArrivalState.LANDED] = isoAgo(18);
    if ([ArrivalState.VACATED, ArrivalState.TAXI_IN, ArrivalState.PARKED].includes(a.state)) {
      timestamps[ArrivalState.VACATED] = isoAgo(14);
    }
    if ([ArrivalState.TAXI_IN, ArrivalState.PARKED].includes(a.state)) {
      timestamps[ArrivalState.TAXI_IN] = isoAgo(10);
    }
    if (a.state === ArrivalState.PARKED) timestamps[ArrivalState.PARKED] = isoAgo(3);

    strips.push(
      sanitizeStripForWrite({
        id,
        facility: 'HAAB',
        callsign: a.cs,
        aircraftType: a.ac,
        wakeCategory: a.wake,
        kind: StripKind.ARRIVAL,
        adep: a.adep,
        ades: 'HAAB',
        sidStar: a.star,
        runway: '07L',
        requestedLevel: a.lvl,
        clearedLevel: a.lvl,
        rvsm: a.ac !== 'DH8D',
        tas: a.tas,
        climbOrDescendSpeed: a.ac === 'DH8D' ? '160' : '220',
        estimatedTime: a.eta,
        actualTime: isLandedOrLater ? a.eta : '',
        route,
        squawk: a.sq ?? '',
        side,
        takeoffPosition: '',
        state: a.state,
        owner: getOwnerForState(StripKind.ARRIVAL, a.state),
        timestamps,
        coordinationStatus: 'NONE',
        coordinationNote: '',
        accCoordinationStatus: 'NONE',
        remarks: a.rmk ?? 'LIDO FDP',
        personsOnBoard: a.pob,
        fuelEndurance: a.end,
        atcRefNumber: `ET-ARR-${200 + idx}`,
        startupTime: { requested: '', issued: '' },
        accRequestTime: { requested: '', issued: '' },
        accRevisionTime: { requested: '', issued: '' },
        clearanceType: '',
        revisedClearance: '',
        holdingFix: a.fix,
        holdingActualTime: hhmmFromBase(-12),
        holdingLeaveTime: isLandedOrLater ? hhmmFromBase(-9) : '',
        pilotEstimate: a.eta,
        firstContactTime: hhmmFromBase(-22),
        releasePoint: a.fix,
        expectedApproachTime: a.eta,
        contactPoint: a.state === ArrivalState.INBOUND ? 'APP' : 'TWR 118.1',
        localArea: '',
        qnh: DEFAULT_CONFIG.currentQnh,
        version: 1,
        previousState: null,
        previousOwner: null,
        createdAt: isoAgo(90),
        updatedAt: isoAgo(10),
        createdBy: actorUid,
        source: 'SEED',
      }),
    );
  });

  strips.push(
    sanitizeStripForWrite({
      id: 'fx_loc_01',
      facility: 'HAAB',
      callsign: 'ETH01T',
      aircraftType: 'DH8D',
      wakeCategory: 'M',
      kind: StripKind.LOCAL,
      adep: 'HAAB',
      ades: 'HAAB',
      sidStar: 'VFR',
      runway: '07L',
      requestedLevel: 'A105',
      clearedLevel: 'A105',
      rvsm: false,
      tas: 'N0200',
      climbOrDescendSpeed: '140',
      estimatedTime: hhmmFromBase(15),
      actualTime: '',
      route: 'HAAB CTR NORTH CIRCUITS HAAB',
      squawk: '0412',
      side: '',
      takeoffPosition: 'B',
      state: LocalState.PLANNED,
      owner: PositionRole.TOWER,
      timestamps: { [LocalState.PLANNED]: isoAgo(30) },
      coordinationStatus: 'NONE',
      coordinationNote: '',
      accCoordinationStatus: 'NONE',
      remarks: 'Touch-and-go training',
      personsOnBoard: 4,
      fuelEndurance: '0310',
      atcRefNumber: 'LOC-01',
      startupTime: { requested: '', issued: '' },
      accRequestTime: { requested: hhmmFromBase(-25), issued: hhmmFromBase(-22) },
      accRevisionTime: { requested: '', issued: '' },
      clearanceType: '',
      revisedClearance: '',
      holdingFix: 'CTR N',
      holdingActualTime: '',
      holdingLeaveTime: '',
      pilotEstimate: '',
      firstContactTime: hhmmFromBase(-20),
      releasePoint: '',
      expectedApproachTime: hhmmFromBase(75),
      contactPoint: 'TWR 118.1',
      localArea: 'RWY 07L RIGHT HAND CIRCUIT',
      qnh: DEFAULT_CONFIG.currentQnh,
      version: 1,
      previousState: null,
      previousOwner: null,
      createdAt: isoAgo(40),
      updatedAt: isoAgo(15),
      createdBy: actorUid,
      source: 'SEED',
    }),
  );

  return { strips, coordinationRequests };
}

export function seedTestRepo(repo: MemoryStripRepository, actor: ActorContext): void {
  const { strips, coordinationRequests } = buildTestDay(actor.uid);
  repo.loadFixtures(strips, coordinationRequests, actor);
}
