import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/domain/constants';
import { auditEventsToCsv } from '../src/domain/exportCsv';
import { buildAllFictitiousEtFlights } from '../src/domain/fictitiousEtFlights';
import { defaultImportAdapter } from '../src/domain/importAdapter';
import {
  getStripAppearance,
  getValidDropTargets,
  sanitizeStripForWrite,
  validateStripForFirestore,
} from '../src/domain/rules';
import { checkCplLeadTime } from '../src/domain/transitions';
import {
  ActorContext,
  ArrivalState,
  DepartureState,
  HandoverState,
  OverflightState,
  PositionRole,
  Strip,
  StripKind,
} from '../src/domain/types';
import { MemoryStripRepository } from '../src/services/memoryAdapter';
import { buildTestDay, FIXTURE_ADVISORY_TSV, seedTestRepo } from './fixtures';

function makeActor(uid: string, positionRole: PositionRole, isAdmin = false): ActorContext {
  return {
    uid,
    displayName: `${positionRole} Controller`,
    email: `${uid}@haab.test`,
    positionRole,
    isAdmin,
  };
}

function makeOverflight(id = 'ovf_1'): Strip {
  const nowIso = new Date().toISOString();
  return sanitizeStripForWrite({
    id,
    facility: 'HAAB',
    callsign: 'QTR814',
    aircraftType: 'B77W',
    wakeCategory: 'H',
    kind: StripKind.OVERFLIGHT,
    adep: 'OTHH',
    ades: 'HKJK',
    sidStar: '',
    runway: '',
    requestedLevel: 'F380',
    clearedLevel: 'F380',
    rvsm: true,
    tas: 'N0495',
    climbOrDescendSpeed: '',
    estimatedTime: '2355',
    actualTime: '',
    route: 'OTHH DIROK LUGUR HKJK',
    squawk: '4321',
    side: 'E',
    takeoffPosition: '',
    state: OverflightState.PREDICTED_OVERFLIGHT,
    owner: PositionRole.AREA,
    timestamps: { [OverflightState.PREDICTED_OVERFLIGHT]: nowIso },
    coordinationStatus: 'NONE',
    coordinationNote: '',
    accCoordinationStatus: 'NONE',
    remarks: 'International overflight',
    personsOnBoard: 310,
    fuelEndurance: '0600',
    atcRefNumber: 'OVF-814',
    startupTime: { requested: '', issued: '' },
    accRequestTime: { requested: '', issued: '' },
    accRevisionTime: { requested: '', issued: '' },
    clearanceType: '',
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
    externalFirCode: 'HKNA',
    version: 1,
    previousState: null,
    previousOwner: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: 'u_area',
    source: 'MANUAL',
  });
}

describe('HAAB EFS Acceptance Tests (ICAO Annex 11 / Doc 4444)', () => {
  it('1. [A2/A3] Departure moves through full ICAO lifecycle to CLOSED only after EXTERNAL_ACC accepts (ACP)', async () => {
    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const area = makeActor('u_area', PositionRole.AREA);
    const extAcc = makeActor('u_ext', PositionRole.EXTERNAL_ACC);

    seedTestRepo(repo, delivery);
    const dep = repo.getStripsSnapshot().find((s) => s.kind === StripKind.DEPARTURE && s.state === DepartureState.PLANNED)!;

    // Assign level + runway before CLEARED
    let res = await repo.updateStripFields({
      stripId: dep.id,
      expectedVersion: dep.version,
      patch: { clearedLevel: 'F350', runway: '07L', stand: 'B12', taxiRoute: 'A-B HP 07L', externalFirCode: 'HKNA' },
      actor: delivery,
    });
    expect(res.ok).toBe(true);

    // PLANNED -> CLEARED (Same-unit DELIVERY -> GROUND: two-step, NO ICAO message)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    expect(res.coordMessage).toBeUndefined(); // Same-unit uses internal acceptance only
    expect(res.strip!.owner).toBe(PositionRole.DELIVERY); // Sender retains ownership while PENDING

    // Ground accepts
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: ground });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.GROUND);
    expect(res.strip!.state).toBe(DepartureState.CLEARED);
    expect(res.strip!.timestamps[DepartureState.CLEARED]).toBeTruthy();

    // CLEARED -> START_UP -> TAXI (Ground internal advances)
    for (const target of [DepartureState.START_UP, DepartureState.TAXI]) {
      res = await repo.transitionStrip({
        stripId: dep.id,
        expectedState: res.strip!.state,
        expectedOwner: res.strip!.owner,
        expectedVersion: res.strip!.version,
        targetState: target,
        actor: ground,
      });
      expect(res.ok).toBe(true);
      expect(res.pendingAcceptance).toBeFalsy();
    }

    // TAXI -> HOLDING (Same-unit GROUND -> TOWER, two-step)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.TAXI,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.HOLDING,
      actor: ground,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    expect(res.coordMessage).toBeUndefined();
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: tower });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.TOWER);

    // Tower assigns squawk
    res = await repo.updateStripFields({
      stripId: dep.id,
      expectedVersion: res.strip!.version,
      patch: { squawk: '4451' },
      actor: tower,
    });
    expect(res.ok).toBe(true);

    // HOLDING -> LINE_UP (Tower)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.HOLDING,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.LINE_UP,
      actor: tower,
    });
    expect(res.ok).toBe(true);

    // Tower requests level coordination; Approach confirms
    const coordReq = await repo.requestLevelCoordination({
      stripId: dep.id,
      requestedLevel: 'F350',
      actor: tower,
    });
    expect(coordReq.ok).toBe(true);
    const pending = repo.getCoordinationSnapshot().find((r) => r.stripId === dep.id && r.status === 'REQUESTED')!;
    const coordResp = await repo.respondCoordination({
      requestId: pending.id,
      stripId: dep.id,
      decision: 'CONFIRMED',
      confirmedLevel: 'F350',
      actor: approach,
    });
    expect(coordResp.ok).toBe(true);

    // LINE_UP -> AIRBORNE (Inter-unit TOWER -> APPROACH: generates CPL, stays pending until APP accepts)
    const afterCoord = repo.getStripsSnapshot().find((s) => s.id === dep.id)!;
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.LINE_UP,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: afterCoord.version,
      targetState: DepartureState.AIRBORNE,
      actor: tower,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    expect(res.coordMessage?.type).toBe('CPL');
    expect(res.strip!.owner).toBe(PositionRole.TOWER);
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: approach });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.APPROACH);

    // AIRBORNE -> DEPARTURE_CLIMB (Approach)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.AIRBORNE,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.DEPARTURE_CLIMB,
      actor: approach,
    });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.APPROACH);

    // DEPARTURE_CLIMB -> TO_ACC (Inter-unit APPROACH -> AREA, NOT CLOSED!)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.DEPARTURE_CLIMB,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.TO_ACC,
      actor: approach,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    expect(res.coordMessage?.type).toBe('CPL');
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: area });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.AREA); // Must NOT close directly from Approach!

    // TO_ACC -> EN_ROUTE -> COORDINATE_OUT (AREA)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.TO_ACC,
      expectedOwner: PositionRole.AREA,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.EN_ROUTE,
      actor: area,
    });
    expect(res.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.EN_ROUTE,
      expectedOwner: PositionRole.AREA,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.COORDINATE_OUT,
      actor: area,
    });
    expect(res.ok).toBe(true);

    // COORDINATE_OUT -> TRANSFERRED_OUT (AREA -> EXTERNAL_ACC -> CLOSED only on ACP)
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: DepartureState.COORDINATE_OUT,
      expectedOwner: PositionRole.AREA,
      expectedVersion: res.strip!.version,
      targetState: DepartureState.TRANSFERRED_OUT,
      actor: area,
      transferPoint: 'LUGUR',
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    expect(res.coordMessage?.type).toBe('CPL');
    expect(res.strip!.owner).toBe(PositionRole.AREA); // Still AREA until external ACP!

    // External ACC accepts (ACP) -> CLOSED with final timestamp
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: extAcc, note: 'ACP radar contact' });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe('CLOSED');
    expect(res.strip!.state).toBe(DepartureState.TRANSFERRED_OUT);
    expect(res.strip!.timestamps[DepartureState.TRANSFERRED_OUT]).toBeTruthy();
    expect(res.strip!.lastTransfer?.acceptingUnit).toBe(PositionRole.EXTERNAL_ACC);
  });

  it('2. [A1] Each guard blocks wrong actions including INBOUND -> CLEARED_TO_LAND', async () => {
    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const supervisor = makeActor('u_sup', PositionRole.SUPERVISOR);
    const approach = makeActor('u_app', PositionRole.APPROACH);

    seedTestRepo(repo, delivery);
    const plannedDep = repo.getStripsSnapshot().find((s) => s.state === DepartureState.PLANNED && s.kind === StripKind.DEPARTURE)!;

    // Cannot CLEARED without assigned level
    let res = await repo.transitionStrip({
      stripId: plannedDep.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: plannedDep.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/level/i);

    // Supervisor is read-only
    res = await repo.transitionStrip({
      stripId: plannedDep.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: plannedDep.version,
      targetState: DepartureState.CLEARED,
      actor: supervisor,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/read-only/i);

    // Closed runway rejected
    res = await repo.updateStripFields({
      stripId: plannedDep.id,
      expectedVersion: plannedDep.version,
      patch: { runway: '07R' },
      actor: delivery,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/CLOSED/i);

    // Only Tower can edit squawk
    res = await repo.updateStripFields({
      stripId: plannedDep.id,
      expectedVersion: plannedDep.version,
      patch: { squawk: '4422' },
      actor: ground,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Tower/i);

    // Cannot LINE-UP without squawk
    const holdingNoSq = repo.getStripsSnapshot().find((s) => s.state === DepartureState.HOLDING && !s.squawk)!;
    res = await repo.transitionStrip({
      stripId: holdingNoSq.id,
      expectedState: DepartureState.HOLDING,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: holdingNoSq.version,
      targetState: DepartureState.LINE_UP,
      actor: tower,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/squawk/i);

    // Cannot AIRBORNE without Approach confirmation
    const lineUpUnconfirmed = repo.getStripsSnapshot().find(
      (s) => s.state === DepartureState.LINE_UP && s.coordinationStatus !== 'CONFIRMED',
    )!;
    res = await repo.transitionStrip({
      stripId: lineUpUnconfirmed.id,
      expectedState: DepartureState.LINE_UP,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: lineUpUnconfirmed.version,
      targetState: DepartureState.AIRBORNE,
      actor: tower,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/coordination|pending|confirm/i);

    // [A1 ICAO FIX] Direct INBOUND -> CLEARED_TO_LAND is REMOVED and blocked!
    const inboundArr = repo.getStripsSnapshot().find((s) => s.state === ArrivalState.INBOUND)!;
    res = await repo.transitionStrip({
      stripId: inboundArr.id,
      expectedState: ArrivalState.INBOUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: inboundArr.version,
      targetState: ArrivalState.CLEARED_TO_LAND,
      actor: approach,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not permitted|invalid/i);

    // Full ICAO arrival flow: INBOUND -> APPROACH_CLEARED -> HANDOVER_TO_TOWER -> Tower CLEARED_TO_LAND
    const clearedRwy = await repo.updateStripFields({
      stripId: inboundArr.id,
      expectedVersion: inboundArr.version,
      patch: { runway: '' },
      actor: approach,
    });
    expect(clearedRwy.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: inboundArr.id,
      expectedState: ArrivalState.INBOUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: clearedRwy.strip!.version,
      targetState: ArrivalState.APPROACH_CLEARED,
      actor: approach,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/runway/i);

    const setRwy = await repo.updateStripFields({
      stripId: inboundArr.id,
      expectedVersion: clearedRwy.strip!.version,
      patch: { runway: '07L' },
      actor: approach,
    });
    res = await repo.transitionStrip({
      stripId: inboundArr.id,
      expectedState: ArrivalState.INBOUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: setRwy.strip!.version,
      targetState: ArrivalState.APPROACH_CLEARED,
      actor: approach,
    });
    expect(res.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: inboundArr.id,
      expectedState: ArrivalState.APPROACH_CLEARED,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: ArrivalState.HANDOVER_TO_TOWER,
      actor: approach,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: tower });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.TOWER);
    expect(res.strip!.state).toBe(ArrivalState.HANDOVER_TO_TOWER);

    // Clear runway conflict check: fixtures already have ETH705 in CLEARED_TO_LAND on 07L
    const blockedLanding = await repo.transitionStrip({
      stripId: inboundArr.id,
      expectedState: ArrivalState.HANDOVER_TO_TOWER,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: res.strip!.version,
      targetState: ArrivalState.CLEARED_TO_LAND,
      actor: tower,
    });
    expect(blockedLanding.ok).toBe(false);
    expect(blockedLanding.error).toMatch(/occupied|clear|07L/i);
  });

  it('3. [A4] Duplicate squawk rejected, SSR allotment config warns when empty & enforces when set, 7500/7600/7700 always allowed', async () => {
    const repo = new MemoryStripRepository();
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const admin = makeActor('u_adm', PositionRole.TOWER, true);
    seedTestRepo(repo, tower);

    const openStrips = repo.getStripsSnapshot().filter((s) => s.owner !== 'CLOSED');
    const existingWithSq = openStrips.find((s) => s.squawk === '4211')!;
    const target = openStrips.find((s) => s.id !== existingWithSq.id && s.kind === StripKind.DEPARTURE)!;

    // Duplicate squawk rejected
    const dupRes = await repo.updateStripFields({
      stripId: target.id,
      expectedVersion: target.version,
      patch: { squawk: '4211' },
      actor: tower,
    });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.error).toMatch(/duplicate/i);

    // Invalid octal digit rejected
    const badOct = await repo.updateStripFields({
      stripId: target.id,
      expectedVersion: target.version,
      patch: { squawk: '4891' },
      actor: tower,
    });
    expect(badOct.ok).toBe(false);

    // Empty default ssrAllotments warns ("local agreement required") without blocking
    expect(repo.getConfigSnapshot().ssrAllotments).toEqual([]);
    const warnRes = await repo.updateStripFields({
      stripId: target.id,
      expectedVersion: target.version,
      patch: { squawk: '4455' },
      actor: tower,
    });
    expect(warnRes.ok).toBe(true);
    expect(warnRes.warnings?.join(' ')).toMatch(/local agreement required/i);

    // When configured, out-of-range SSR code is rejected
    await repo.updateConfig(
      {
        ...repo.getConfigSnapshot(),
        ssrAllotments: [{ start: '4100', end: '4200', label: 'Test block', scope: 'UNIT' }],
      },
      admin,
    );
    const outRange = await repo.updateStripFields({
      stripId: target.id,
      expectedVersion: warnRes.strip!.version,
      patch: { squawk: '5500' },
      actor: tower,
    });
    expect(outRange.ok).toBe(false);
    expect(outRange.error).toMatch(/allotted SSR range/i);

    // 7500, 7600, 7700 remain ALWAYS allowed even with strict range config & emit EMERGENCY_ALERT audit
    let ver = warnRes.strip!.version;
    for (const code of ['7500', '7600', '7700']) {
      const em = await repo.updateStripFields({
        stripId: target.id,
        expectedVersion: ver,
        patch: { squawk: code },
        actor: tower,
      });
      expect(em.ok).toBe(true);
      expect(em.warnings?.join(' ')).toMatch(new RegExp(code));
      ver = em.strip!.version;
    }
    const alerts = repo.getAuditSnapshot().filter((e) => e.action === 'EMERGENCY_ALERT');
    expect(alerts.length).toBeGreaterThanOrEqual(3);
  });

  it('4. Two users hand over the same strip at once and only one succeeds', async () => {
    const repo = new MemoryStripRepository();
    const tower1 = makeActor('u_twr_1', PositionRole.TOWER);
    const tower2 = makeActor('u_twr_2', PositionRole.TOWER);
    seedTestRepo(repo, tower1);

    const target = repo.getStripsSnapshot().find(
      (s) => s.state === DepartureState.LINE_UP && s.coordinationStatus === 'CONFIRMED',
    )!;

    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    repo.setCommitGate(async () => {
      arrived += 1;
      if (arrived === 2) release();
      await barrier;
    });

    const [r1, r2] = await Promise.all([
      repo.transitionStrip({
        stripId: target.id,
        expectedState: target.state,
        expectedOwner: target.owner,
        expectedVersion: target.version,
        targetState: DepartureState.AIRBORNE,
        actor: tower1,
      }),
      repo.transitionStrip({
        stripId: target.id,
        expectedState: target.state,
        expectedOwner: target.owner,
        expectedVersion: target.version,
        targetState: DepartureState.AIRBORNE,
        actor: tower2,
      }),
    ]);

    const successes = [r1, r2].filter((r) => r.ok);
    const conflicts = [r1, r2].filter((r) => !r.ok && r.conflict);
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
  });

  it('5. A rack with 13 strips contains all 13 and exceeds the 12-strip threshold', () => {
    const { strips } = buildTestDay('test');
    const deliveryDep = strips.filter((s) => s.owner === PositionRole.DELIVERY && s.kind === StripKind.DEPARTURE);
    expect(deliveryDep.length).toBe(13);
    expect(deliveryDep.length).toBeGreaterThan(DEFAULT_CONFIG.rackWarningThreshold);
  });

  it('6. Importing IATA codes converts to ICAO, starts arrivals in PREDICTED_INBOUND, and flags unknown codes', () => {
    const csv = [
      'callsign,kind,aircraftType,wakeCategory,adep,ades,sidStar,runway,requestedLevel,tas,estimatedTime,route,rvsm,pob,fuelEndurance,remarks',
      'ETH302,D,B38M,M,ADD,NBO,LUG2A,07L,F360,N0460,0930,HAAB LUG2A HKJK,true,150,0400,ok',
      'ETH404,A,A359,H,JIB,ADD,DER1A,07L,F180,N0470,0945,HDAM DER1A HAAB,true,250,0300,ok',
      'ETH999,D,B788,H,ADD,ZZZ,BUB1B,07L,F380,N0490,1010,HAAB ZZZ,true,220,0700,bad code',
    ].join('\n');

    const res = defaultImportAdapter.parse(csv, 'csv', DEFAULT_CONFIG, 'u_test');
    expect(res.strips).toHaveLength(3);
    expect(res.strips[0].adep).toBe('HAAB');
    expect(res.strips[0].ades).toBe('HKJK');
    expect(res.strips[1].adep).toBe('HDAM');
    expect(res.strips[1].ades).toBe('HAAB');
    expect(res.strips[1].state).toBe(ArrivalState.PREDICTED_INBOUND);
    expect(res.strips[2].ades).toBe('ZZZ');
    expect(res.strips[2].adesUnknown).toBe(true);
    expect(res.unknownAirportCodes).toContain('ZZZ');
  });

  it('7. Switching colour scheme changes strip appearance without mutating strip data', () => {
    const { strips } = buildTestDay('test');
    const westDep = strips.find((s) => s.kind === StripKind.DEPARTURE && s.side === 'W')!;
    const snapshotBefore = JSON.stringify(westDep);

    const unitApp = getStripAppearance(westDep, { ...DEFAULT_CONFIG, colourScheme: 'unit_deck' });
    const briefApp = getStripAppearance(westDep, { ...DEFAULT_CONFIG, colourScheme: 'briefing' });

    expect(unitApp.cssClass).toBe('efs-strip-yellow');
    expect(briefApp.cssClass).toBe('efs-strip-blue');
    expect(JSON.stringify(westDep)).toBe(snapshotBefore);
  });

  it('8. Every action appears in the audit log and can be exported to CSV', async () => {
    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    seedTestRepo(repo, delivery);

    const dep = repo.getStripsSnapshot().find((s) => s.state === DepartureState.PLANNED)!;
    await repo.updateStripFields({
      stripId: dep.id,
      expectedVersion: dep.version,
      patch: { clearedLevel: 'F350', runway: '07L', remarks: '=SUM(A1)' },
      actor: delivery,
    });

    const events = repo.getAuditSnapshot();
    expect(events.length).toBeGreaterThanOrEqual(2);
    const csv = auditEventsToCsv(events);
    expect(csv).toContain('timestampUtc,action,callsign');
    expect(csv).toContain('SEED');
    expect(csv).toContain('EDIT_FIELD');
    expect(csv).toContain(dep.callsign);
  });

  it('9. ET Advisory Excel/TSV turnaround list converts all IATA airport & equipment codes to ICAO', () => {
    const res = defaultImportAdapter.parse(FIXTURE_ADVISORY_TSV, 'auto', DEFAULT_CONFIG, 'u_test', {
      defaultCallsignPrefix: 'ETH',
      inputTimezone: 'UTC',
      advisoryScope: 'both',
    });

    expect(res.detectedFormat).toBe('advisory');
    expect(res.strips).toHaveLength(34);
    expect(res.unknownAirportCodes).toHaveLength(0);

    const arr365 = res.strips.find((s) => s.callsign === 'ETH365' && s.kind === StripKind.ARRIVAL)!;
    expect(arr365.adep).toBe('HDAM');
    expect(arr365.ades).toBe('HAAB');
    expect(arr365.aircraftType).toBe('B738');
    expect(arr365.estimatedTime).toBe('1630');
    expect(arr365.remarks).toContain('ET-BCZ');

    const dep100 = res.strips.find((s) => s.callsign === 'ETH100' && s.kind === StripKind.DEPARTURE)!;
    expect(dep100.adep).toBe('HAAB');
    expect(dep100.ades).toBe('HAMK');
    expect(dep100.estimatedTime).toBe('0250');

    expect(res.strips.find((s) => s.callsign === 'ETH660')?.aircraftType).toBe('B38M');
    expect(res.strips.find((s) => s.callsign === 'ETH855')?.aircraftType).toBe('B737');
    expect(res.strips.find((s) => s.callsign === 'ETH729')?.adep).toBe('LSGG');
    expect(res.strips.find((s) => s.callsign === 'ETH833')?.ades).toBe('FBMN');
    expect(res.strips.find((s) => s.callsign === 'ETH917')?.ades).toBe('DBBB');
    expect(res.strips.find((s) => s.callsign === 'ETH823')?.ades).toBe('FVFA');
    expect(res.strips.find((s) => s.callsign === 'ETH516')?.ades).toBe('DXXX');
    expect(res.strips.find((s) => s.callsign === 'ETH835')?.ades).toBe('FYWH');

    const eatRes = defaultImportAdapter.parse(
      'DATE\tPFLT\tFROM\tTO\tSTA\tETA\tEQ\tTAIL\tFLT\tORIG\tDEST\tSTD\tETD\n21 Dec\t365\tJIB\tADD\t16:40\t16:30\t738\tBCZ\t100\tADD\tMQX\t0300\t0250',
      'auto',
      DEFAULT_CONFIG,
      'u_test',
      { inputTimezone: 'EAT', advisoryScope: 'departures' },
    );
    expect(eatRes.strips[0].estimatedTime).toBe('2350');
  });

  it('10. Handles headerless paste, Excel title rows, fractional-day times, and header aliases', () => {
    const headerless = [
      '21 Dec\t365\tJIB\tADD\t16:40\t16:30\t738\tBCZ\t100\tADD\tMQX\t0300\t0250',
      '21 Dec\t820\tKGL\tADD\t02:20\t02:20\t738\tAQQ\t162\tADD\tGDQ\t0340\t0330',
    ].join('\n');
    const hlRes = defaultImportAdapter.parse(headerless, 'auto', DEFAULT_CONFIG, 'u_test');
    expect(hlRes.detectedFormat).toBe('advisory');
    expect(hlRes.strips).toHaveLength(4);
    expect(hlRes.strips.find((s) => s.callsign === 'ETH365')?.adep).toBe('HDAM');
    expect(hlRes.strips.find((s) => s.callsign === 'ETH162')?.ades).toBe('HAGN');

    const withTitleAndAliases = [
      'ETHIOPIAN AIRLINES DAILY TURNAROUND FLIGHT SCHEDULE ADVISORY FOR ADDIS ABABA BOLE INTERNATIONAL AIRPORT HAAB 21 DEC',
      'DATE\tP/FLT\tFROM\tTO\tSTA\tETA\tEQ.\tTAIL\tFLT\tORIG\tDEST\tSTD\tETD',
      '21 Dec\t365\tJIB\tADD\t0.694444\t0.6875\t7M8\tBCZ\t100\tADD\tMQX\t03:00:00\t02:50:00',
    ].join('\n');
    const titleRes = defaultImportAdapter.parse(withTitleAndAliases, 'auto', DEFAULT_CONFIG, 'u_test');
    expect(titleRes.detectedFormat).toBe('advisory');
    expect(titleRes.strips).toHaveLength(2);
    const arr = titleRes.strips.find((s) => s.callsign === 'ETH365')!;
    const dep = titleRes.strips.find((s) => s.callsign === 'ETH100')!;
    expect(arr.estimatedTime).toBe('1630');
    expect(arr.aircraftType).toBe('B38M');
    expect(dep.estimatedTime).toBe('0250');
  });

  it('11. Excludes bad/placeholder/header/total rows and skips invalid strips on save', async () => {
    const messyAdvisory = [
      'DATE\tPFLT\tFROM\tTO\tSTA\tETA\tEQ\tTAIL\tFLT\tORIG\tDEST\tSTD\tETD',
      '21 Dec\t---\tJIB\tADD\t16:40\t16:30\t738\tBCZ\t100\tADD\tMQX\t0300\t0250',
      '21 Dec\tN/A\t-\tADD\t\t\t\t\tTBD\tADD\t-\t\t',
      'DATE\tPFLT\tFROM\tTO\tSTA\tETA\tEQ\tTAIL\tFLT\tORIG\tDEST\tSTD\tETD',
      'TOTAL\t17\t\t\t\t\t\t\t17\t\t\t\t',
      '21 Dec\t365\tJIB\tADD\t16:40\t16:30\t738\tBCZ\t999\tADD\tZZZ\t0500\t0450',
    ].join('\n');

    const res = defaultImportAdapter.parse(messyAdvisory, 'auto', DEFAULT_CONFIG, 'u_test', {
      excludeUnknownAirports: true,
    });

    expect(res.strips.map((s) => s.callsign)).toEqual(['ETH100', 'ETH365']);
    expect(res.excludedRows.length).toBeGreaterThanOrEqual(3);
    for (const s of res.strips) {
      expect(validateStripForFirestore({ ...s, createdBy: 'u_test', version: 1 }, 'u_test')).toEqual([]);
    }

    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    const badStrip = { ...res.strips[0], id: 'bad_strip_1', callsign: '' };
    const saveRes = await repo.createStrips([badStrip, res.strips[0], res.strips[1]], delivery, 'FDP_IMPORT');
    expect(saveRes.ok).toBe(true);
    expect(saveRes.count).toBe(2);
    expect(saveRes.skipped).toBe(1);
    expect(repo.getStripsSnapshot()).toHaveLength(2);
  });

  it('12. Fictitious Ethiopian Airlines flight cards pass validation with unique squawks', () => {
    const cards = buildAllFictitiousEtFlights(DEFAULT_CONFIG, 'u_test');
    expect(cards).toHaveLength(8);
    const squawks = cards.map((c) => c.squawk).filter(Boolean);
    expect(new Set(squawks).size).toBe(squawks.length);
    for (const c of cards) {
      expect(validateStripForFirestore({ ...c, createdBy: 'u_test', version: 1 }, 'u_test')).toEqual([]);
      expect(c.callsign).toMatch(/^ETH900[1-8]$/);
    }
  });

  it('13. [A3/B3] Two-step handover supports REJECT, CANCEL, sameUnitAutoAccept, and timeout escalation to SUPERVISOR without auto-accept', async () => {
    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const admin = makeActor('u_adm', PositionRole.DELIVERY, true);
    seedTestRepo(repo, delivery);

    const dep = repo.getStripsSnapshot().find((s) => s.state === DepartureState.PLANNED)!;
    await repo.updateStripFields({
      stripId: dep.id,
      expectedVersion: dep.version,
      patch: { clearedLevel: 'F350', runway: '07L' },
      actor: delivery,
    });
    const fresh1 = repo.getStripsSnapshot().find((s) => s.id === dep.id)!;

    // Request handover -> PENDING -> Reject with reason
    let res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: fresh1.state,
      expectedOwner: fresh1.owner,
      expectedVersion: fresh1.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(res.pendingAcceptance).toBe(true);
    const rej = await repo.rejectHandover({
      handoverId: res.handover!.id,
      actor: ground,
      reason: 'Stand congested',
    });
    expect(rej.ok).toBe(true);
    expect(rej.strip!.owner).toBe(PositionRole.DELIVERY);
    expect(rej.strip!.pendingHandoverId).toBeNull();

    // Request again -> Sender cancels
    const fresh2 = repo.getStripsSnapshot().find((s) => s.id === dep.id)!;
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: fresh2.state,
      expectedOwner: fresh2.owner,
      expectedVersion: fresh2.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    const cxl = await repo.cancelHandover({ handoverId: res.handover!.id, actor: delivery, reason: 'Revised SID' });
    expect(cxl.ok).toBe(true);
    expect(cxl.strip!.owner).toBe(PositionRole.DELIVERY);

    // Request again -> Timeout escalates to SUPERVISOR (NEVER auto-accepts!)
    const fresh3 = repo.getStripsSnapshot().find((s) => s.id === dep.id)!;
    res = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: fresh3.state,
      expectedOwner: fresh3.owner,
      expectedVersion: fresh3.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    const escalated = await repo.expireTimedOutHandovers(Date.now() + 120_000);
    expect(escalated).toBe(1);
    const hoAfter = repo.getHandoversSnapshot().find((h) => h.id === res.handover!.id)!;
    expect(hoAfter.status).toBe(HandoverState.TIMED_OUT);
    expect(hoAfter.escalatedToSupervisor).toBe(true);
    expect(repo.getStripsSnapshot().find((s) => s.id === dep.id)!.owner).toBe(PositionRole.DELIVERY);
    expect(repo.getAuditSnapshot().some((e) => e.action === 'HANDOVER_TIMEOUT')).toBe(true);

    // sameUnitAutoAccept = true skips pending state for DELIVERY -> GROUND only
    await repo.updateConfig(
      {
        ...repo.getConfigSnapshot(),
        handoverConfig: { ...repo.getConfigSnapshot().handoverConfig, sameUnitAutoAccept: true },
      },
      admin,
    );
    const fresh4 = repo.getStripsSnapshot().find((s) => s.id === dep.id)!;
    const autoRes = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: fresh4.state,
      expectedOwner: fresh4.owner,
      expectedVersion: fresh4.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(autoRes.ok).toBe(true);
    expect(autoRes.pendingAcceptance).toBeFalsy();
    expect(autoRes.strip!.owner).toBe(PositionRole.GROUND);
  });

  it('14. Overflight never touches APPROACH, TOWER, or GROUND and closes only on EXTERNAL_ACC ACP', async () => {
    const repo = new MemoryStripRepository();
    const area = makeActor('u_area', PositionRole.AREA);
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const extAcc = makeActor('u_ext', PositionRole.EXTERNAL_ACC);

    const ovf = makeOverflight();
    await repo.createStrips([ovf], area, 'OVF_TEST');

    // APP and TWR cannot see valid drop targets on an overflight
    expect(getValidDropTargets(ovf, PositionRole.APPROACH, [ovf], DEFAULT_CONFIG)).toHaveLength(0);
    expect(getValidDropTargets(ovf, PositionRole.TOWER, [ovf], DEFAULT_CONFIG)).toHaveLength(0);
    expect(getValidDropTargets(ovf, PositionRole.GROUND, [ovf], DEFAULT_CONFIG)).toHaveLength(0);
    expect(approach.positionRole).toBe(PositionRole.APPROACH);
    expect(tower.positionRole).toBe(PositionRole.TOWER);

    let res = await repo.transitionStrip({
      stripId: ovf.id,
      expectedState: OverflightState.PREDICTED_OVERFLIGHT,
      expectedOwner: PositionRole.AREA,
      expectedVersion: 1,
      targetState: OverflightState.FIR_ENTRY,
      actor: area,
    });
    expect(res.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: ovf.id,
      expectedState: OverflightState.FIR_ENTRY,
      expectedOwner: PositionRole.AREA,
      expectedVersion: res.strip!.version,
      targetState: OverflightState.EN_ROUTE,
      actor: area,
    });
    expect(res.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: ovf.id,
      expectedState: OverflightState.EN_ROUTE,
      expectedOwner: PositionRole.AREA,
      expectedVersion: res.strip!.version,
      targetState: OverflightState.COORDINATE_OUT,
      actor: area,
    });
    expect(res.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: ovf.id,
      expectedState: OverflightState.COORDINATE_OUT,
      expectedOwner: PositionRole.AREA,
      expectedVersion: res.strip!.version,
      targetState: OverflightState.TRANSFERRED_OUT,
      actor: area,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAcceptance).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.AREA);

    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: extAcc });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe('CLOSED');
  });

  it('15. Special flows: Go-around, Missed approach, Diversion, Return to stand, Turnaround linkage', async () => {
    const repo = new MemoryStripRepository();
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const area = makeActor('u_area', PositionRole.AREA);
    seedTestRepo(repo, tower);

    // Go-around: CLEARED_TO_LAND -> GO_AROUND (Tower -> Approach) -> INBOUND
    const ctlArr = repo.getStripsSnapshot().find((s) => s.state === ArrivalState.CLEARED_TO_LAND)!;
    let res = await repo.transitionStrip({
      stripId: ctlArr.id,
      expectedState: ArrivalState.CLEARED_TO_LAND,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: ctlArr.version,
      targetState: ArrivalState.GO_AROUND,
      actor: tower,
    });
    expect(res.ok).toBe(true);
    expect(res.coordMessage?.type).toBe('CDN');
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: approach });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.APPROACH);
    res = await repo.transitionStrip({
      stripId: ctlArr.id,
      expectedState: ArrivalState.GO_AROUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: ArrivalState.INBOUND,
      actor: approach,
    });
    expect(res.ok).toBe(true);

    // Missed approach -> Diverted to AREA
    res = await repo.transitionStrip({
      stripId: ctlArr.id,
      expectedState: ArrivalState.INBOUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: ArrivalState.APPROACH_CLEARED,
      actor: approach,
    });
    res = await repo.transitionStrip({
      stripId: ctlArr.id,
      expectedState: ArrivalState.APPROACH_CLEARED,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: ArrivalState.MISSED_APPROACH,
      actor: approach,
    });
    expect(res.ok).toBe(true);
    res = await repo.transitionStrip({
      stripId: ctlArr.id,
      expectedState: ArrivalState.MISSED_APPROACH,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: res.strip!.version,
      targetState: ArrivalState.DIVERTED,
      actor: approach,
    });
    expect(res.ok).toBe(true);
    res = await repo.acceptHandover({ handoverId: res.handover!.id, actor: area });
    expect(res.ok).toBe(true);
    expect(res.strip!.owner).toBe(PositionRole.AREA);

    // Return to stand: TAXI -> RETURN_TO_STAND
    const taxiDep = repo.getStripsSnapshot().find((s) => s.state === DepartureState.TAXI)!;
    const rts = await repo.transitionStrip({
      stripId: taxiDep.id,
      expectedState: DepartureState.TAXI,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: taxiDep.version,
      targetState: DepartureState.RETURN_TO_STAND,
      actor: ground,
    });
    expect(rts.ok).toBe(true);
    expect(rts.strip!.owner).toBe(PositionRole.GROUND);

    // Turnaround linkage: arrival creates linked departure at same stand
    const parkedArr = repo.getStripsSnapshot().find((s) => s.state === ArrivalState.VACATED)!;
    await repo.updateStripFields({
      stripId: parkedArr.id,
      expectedVersion: parkedArr.version,
      patch: { stand: 'C04' },
      actor: ground,
    });
    const linked = await repo.createLinkedTurnaroundDeparture({
      arrivalStripId: parkedArr.id,
      callsign: 'ETH100',
      ades: 'HAMK',
      estimatedTime: '1420',
      actor: ground,
    });
    expect(linked.ok).toBe(true);
    expect(linked.strip?.stand).toBe('C04');
    expect(linked.strip?.linkedStripId).toBe(parkedArr.id);
    expect(repo.getStripsSnapshot().find((s) => s.id === parkedArr.id)?.linkedCallsign).toBe('ETH100');
  });

  it('16. Lost connection blocks digital handover unless manualVoiceFallback recorded, and CPL lead-time warns when late', async () => {
    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    seedTestRepo(repo, delivery);

    const dep = repo.getStripsSnapshot().find((s) => s.state === DepartureState.PLANNED)!;
    await repo.updateStripFields({
      stripId: dep.id,
      expectedVersion: dep.version,
      patch: { clearedLevel: 'F350', runway: '07L' },
      actor: delivery,
    });
    const fresh = repo.getStripsSnapshot().find((s) => s.id === dep.id)!;

    // Go offline
    repo.setConnectionStatus('offline');
    const blocked = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: fresh.state,
      expectedOwner: fresh.owner,
      expectedVersion: fresh.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/Connection lost|voice/i);

    // Retry with manual voice fallback -> succeeds & audited as VOICE_FALLBACK
    const voiceOk = await repo.transitionStrip({
      stripId: dep.id,
      expectedState: fresh.state,
      expectedOwner: fresh.owner,
      expectedVersion: fresh.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
      manualVoiceFallback: true,
    });
    expect(voiceOk.ok).toBe(true);
    expect(voiceOk.strip!.degradedVoiceCoord).toBe(true);
    expect(repo.getAuditSnapshot().some((e) => e.action === 'VOICE_FALLBACK')).toBe(true);

    // CPL 20-minute lead-time warning
    const nowFixed = Date.UTC(2026, 11, 20, 10, 0, 0);
    const lateStrip = { ...fresh, transferTimeUtc: '1010', estimatedTime: '1010' }; // 10 min < 20 min
    const lateCheck = checkCplLeadTime(lateStrip, DEFAULT_CONFIG, nowFixed);
    expect(lateCheck.isLate).toBe(true);
    expect(lateCheck.warning).toMatch(/LATE WARNING/i);

    const onTimeStrip = { ...fresh, transferTimeUtc: '1030', estimatedTime: '1030' }; // 30 min >= 20 min
    const onTimeCheck = checkCplLeadTime(onTimeStrip, DEFAULT_CONFIG, nowFixed);
    expect(onTimeCheck.isLate).toBe(false);
  });

  it('17. [B2/B4] Djibouti (HDAM) is NOT in neighbourFirs; Mogadishu ICAO is null; LOCAL training uses simulated flag', async () => {
    expect(DEFAULT_CONFIG.neighbourFirs.some((f) => f.icao === 'HDAM')).toBe(false);
    expect(DEFAULT_CONFIG.neighbourFirs.some((f) => f.icao === 'HHAA')).toBe(true);
    expect(DEFAULT_CONFIG.neighbourFirs.some((f) => f.icao === 'HSSS')).toBe(true);
    expect(DEFAULT_CONFIG.neighbourFirs.some((f) => f.icao === 'HKNA')).toBe(true);
    const mog = DEFAULT_CONFIG.neighbourFirs.find((f) => f.id.toLowerCase().includes('mog'));
    expect(mog).toBeTruthy();
    expect(mog!.icao).toBeNull();
    expect(mog!.localAgreementRequired).toBe(true);

    // Supervisor cannot drag / gets zero drop targets
    const { strips } = buildTestDay('test');
    const localStrip = strips.find((s) => s.kind === StripKind.LOCAL)!;
    expect(getValidDropTargets(localStrip, PositionRole.SUPERVISOR, strips, DEFAULT_CONFIG)).toHaveLength(0);
    expect(getValidDropTargets(localStrip, PositionRole.TOWER, strips, DEFAULT_CONFIG).length).toBeGreaterThan(0);
  });
});
