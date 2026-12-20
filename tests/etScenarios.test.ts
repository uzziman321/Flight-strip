import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/domain/constants';
import {
  ALL_FICTITIOUS_ET_PRESETS,
  buildAllFictitiousEtFlights,
  buildAllFictitiousEtScenarioFlights,
  buildIntlWhiteOverflights,
  FICTITIOUS_ET_SCENARIO_SUITE,
} from '../src/domain/fictitiousEtFlights';
import {
  getLocalElapsedDisplay,
  getStripAppearance,
  getValidDropTargets,
  validateStripForFirestore,
} from '../src/domain/rules';
import {
  ActorContext,
  ArrivalState,
  DepartureState,
  LocalState,
  OverflightState,
  PositionRole,
  StripKind,
} from '../src/domain/types';
import { MemoryStripRepository } from '../src/services/memoryAdapter';

function makeActor(uid: string, positionRole: PositionRole, isAdmin = false): ActorContext {
  return {
    uid,
    displayName: `${positionRole} QA`,
    email: `${uid}@haab.test`,
    positionRole,
    isAdmin,
  };
}

describe('Ethiopian Airlines IT-Handover QA Scenario Suite (ETH9101–ETH9147)', () => {
  it('All 55 fictitious ET flights (8 starter + 47 balanced QA: 20 DEP / 20 ARR / 5 OVF / 2 LOC) pass Firestore schema validation with unique squawks, callsigns, full state coverage, wake L/M/H/J & emergencies 7500/7600/7700', () => {
    const starter = buildAllFictitiousEtFlights(DEFAULT_CONFIG, 'u_qa');
    const qa = buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, 'u_qa');
    const all = [...starter, ...qa];

    expect(starter).toHaveLength(8);
    expect(qa).toHaveLength(47);
    expect(ALL_FICTITIOUS_ET_PRESETS).toHaveLength(55);

    const qaDepartures = qa.filter((s) => s.kind === StripKind.DEPARTURE);
    const qaArrivals = qa.filter((s) => s.kind === StripKind.ARRIVAL);
    const qaOverflights = qa.filter((s) => s.kind === StripKind.OVERFLIGHT);
    const qaLocals = qa.filter((s) => s.kind === StripKind.LOCAL);
    expect(qaDepartures).toHaveLength(20);
    expect(qaArrivals).toHaveLength(20);
    expect(qaDepartures.length).toBe(qaArrivals.length);
    expect(qaOverflights).toHaveLength(5);
    expect(qaLocals).toHaveLength(2);

    const callsigns = all.map((s) => s.callsign);
    expect(new Set(callsigns).size).toBe(55);

    const squawks = all.map((s) => s.squawk).filter(Boolean);
    expect(new Set(squawks).size).toBe(squawks.length);

    for (const s of all) {
      expect(s.callsign).toMatch(/^ETH9[01]\d{2}$/);
      expect(validateStripForFirestore({ ...s, createdBy: 'u_qa', version: 1 }, 'u_qa')).toEqual([]);
      if (s.squawk) {
        expect(s.squawk).toMatch(/^[0-7]{4}$/);
      }
    }

    // All 4 wake categories and all 3 ICAO emergency squawks must be covered in the QA suite
    expect(new Set(qa.map((s) => s.wakeCategory))).toEqual(new Set(['L', 'M', 'H', 'J']));
    expect(qa.map((s) => s.squawk)).toEqual(expect.arrayContaining(['7500', '7600', '7700']));

    // Every non-terminal state across all 4 StripKinds must be present in the QA suite
    const depStates = new Set(qa.filter((s) => s.kind === StripKind.DEPARTURE).map((s) => s.state));
    for (const st of Object.values(DepartureState).filter((s) => s !== DepartureState.TRANSFERRED_OUT)) {
      expect(depStates.has(st)).toBe(true);
    }
    const arrStates = new Set(qa.filter((s) => s.kind === StripKind.ARRIVAL).map((s) => s.state));
    for (const st of Object.values(ArrivalState).filter((s) => s !== ArrivalState.PARKED)) {
      expect(arrStates.has(st)).toBe(true);
    }
    const ovfStates = new Set(qa.filter((s) => s.kind === StripKind.OVERFLIGHT).map((s) => s.state));
    for (const st of Object.values(OverflightState).filter((s) => s !== OverflightState.TRANSFERRED_OUT)) {
      expect(ovfStates.has(st)).toBe(true);
    }
    const locStates = new Set(qa.filter((s) => s.kind === StripKind.LOCAL).map((s) => s.state));
    for (const st of Object.values(LocalState).filter((s) => s !== LocalState.LANDED)) {
      expect(locStates.has(st)).toBe(true);
    }

    for (const p of FICTITIOUS_ET_SCENARIO_SUITE) {
      expect(p.scenarioId).toMatch(/^QA-\d{2}$/);
      expect(p.expectedOutcome?.length).toBeGreaterThan(10);
      expect(p.testSteps?.length).toBeGreaterThan(10);
    }
  });

  it('QA-01..QA-04: Departure guards (missing level, blank stand/taxi warning + RTS, blank squawk RBAC, unconfirmed line-up + RWY 07L busy)', async () => {
    const repo = new MemoryStripRepository();
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const approach = makeActor('u_app', PositionRole.APPROACH);

    const qa = buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, delivery.uid);
    const resSeed = await repo.createStrips(qa, delivery, 'FICTITIOUS_ET_QA_SUITE');
    expect(resSeed.ok).toBe(true);
    expect(resSeed.count).toBe(47);

    // QA-01: ETH9101 missing cleared level blocks PLANNED -> CLEARED
    const et9101 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9101')!;
    const blockLvl = await repo.transitionStrip({
      stripId: et9101.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: et9101.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(blockLvl.ok).toBe(false);
    expect(blockLvl.error).toMatch(/level/i);

    // Enter level -> now succeeds
    const fixedLvl = await repo.updateStripFields({
      stripId: et9101.id,
      expectedVersion: et9101.version,
      patch: { clearedLevel: 'F360' },
      actor: delivery,
    });
    expect(fixedLvl.ok).toBe(true);
    const clrOk = await repo.transitionStrip({
      stripId: et9101.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: fixedLvl.strip!.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(clrOk.ok).toBe(true);
    expect(clrOk.pendingAcceptance).toBe(true);

    // QA-02: ETH9102 warns on blank taxiRoute and supports RETURN_TO_STAND
    const et9102 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9102')!;
    const taxiRes = await repo.transitionStrip({
      stripId: et9102.id,
      expectedState: DepartureState.START_UP,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: et9102.version,
      targetState: DepartureState.TAXI,
      actor: ground,
    });
    expect(taxiRes.ok).toBe(true);
    expect(taxiRes.warnings?.join(' ')).toMatch(/taxi route/i);
    const rtsRes = await repo.transitionStrip({
      stripId: et9102.id,
      expectedState: DepartureState.TAXI,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: taxiRes.strip!.version,
      targetState: DepartureState.RETURN_TO_STAND,
      actor: ground,
    });
    expect(rtsRes.ok).toBe(true);

    // QA-03: ETH9103 blocks non-Tower squawk edit and blocks LINE_UP with blank squawk
    const et9103 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9103')!;
    const gndSq = await repo.updateStripFields({
      stripId: et9103.id,
      expectedVersion: et9103.version,
      patch: { squawk: '4610' },
      actor: ground,
    });
    expect(gndSq.ok).toBe(false);
    const noSqLineup = await repo.transitionStrip({
      stripId: et9103.id,
      expectedState: DepartureState.HOLDING,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9103.version,
      targetState: DepartureState.LINE_UP,
      actor: tower,
    });
    expect(noSqLineup.ok).toBe(false);
    expect(noSqLineup.error).toMatch(/squawk/i);

    // QA-04: ETH9104 blocks AIRBORNE while coord REQUESTED, AND blocks ETH9111 CTL on 07L
    const et9104 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9104')!;
    const unconfAir = await repo.transitionStrip({
      stripId: et9104.id,
      expectedState: DepartureState.LINE_UP,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9104.version,
      targetState: DepartureState.AIRBORNE,
      actor: tower,
    });
    expect(unconfAir.ok).toBe(false);
    expect(unconfAir.error).toMatch(/pending|confirm/i);

    const et9111 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9111')!;
    const rwyBusy = await repo.transitionStrip({
      stripId: et9111.id,
      expectedState: ArrivalState.HANDOVER_TO_TOWER,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9111.version,
      targetState: ArrivalState.CLEARED_TO_LAND,
      actor: tower,
    });
    expect(rwyBusy.ok).toBe(false);
    expect(rwyBusy.error).toMatch(/ETH9104|occupied|clear/i);

    // Verify approach cannot issue CLEARED_TO_LAND
    const appCtl = await repo.transitionStrip({
      stripId: et9111.id,
      expectedState: ArrivalState.HANDOVER_TO_TOWER,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9111.version,
      targetState: ArrivalState.CLEARED_TO_LAND,
      actor: approach,
    });
    expect(appCtl.ok).toBe(false);
  });

  it('QA-05, QA-07..QA-10: Handovers, CPL late warning vs on-time, Asmara/Khartoum/Nairobi FIRs, and Djibouti non-external rule', async () => {
    const repo = new MemoryStripRepository();
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const area = makeActor('u_area', PositionRole.AREA);
    const extAcc = makeActor('u_ext', PositionRole.EXTERNAL_ACC);

    await repo.createStrips(buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, approach.uid), approach, 'QA');

    // QA-05: ETH9105 APP -> AREA (CPL, never closes directly)
    const et9105 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9105')!;
    const toAcc = await repo.transitionStrip({
      stripId: et9105.id,
      expectedState: DepartureState.DEPARTURE_CLIMB,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9105.version,
      targetState: DepartureState.TO_ACC,
      actor: approach,
    });
    expect(toAcc.ok).toBe(true);
    expect(toAcc.coordMessage?.type).toBe('CPL');
    const accAccepted = await repo.acceptHandover({ handoverId: toAcc.handover!.id, actor: area });
    expect(accAccepted.ok).toBe(true);
    expect(accAccepted.strip!.owner).toBe(PositionRole.AREA);

    // QA-07: ETH9106 triggers CPL late warning (< 20 min) & closes only on EXTERNAL_ACC ACP
    const et9106 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9106')!;
    const lateXfer = await repo.transitionStrip({
      stripId: et9106.id,
      expectedState: DepartureState.COORDINATE_OUT,
      expectedOwner: PositionRole.AREA,
      expectedVersion: et9106.version,
      targetState: DepartureState.TRANSFERRED_OUT,
      actor: area,
    });
    expect(lateXfer.ok).toBe(true);
    expect(lateXfer.warnings?.join(' ')).toMatch(/LATE WARNING/i);
    expect(lateXfer.strip!.owner).toBe(PositionRole.AREA);
    const extAcp = await repo.acceptHandover({ handoverId: lateXfer.handover!.id, actor: extAcc });
    expect(extAcp.ok).toBe(true);
    expect(extAcp.strip!.owner).toBe('CLOSED');

    // QA-08: ETH9107 on-time Khartoum (HSSS) has NO late warning
    const et9107 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9107')!;
    expect(et9107.externalFirCode).toBe('HSSS');
    const onTimeCoord = await repo.transitionStrip({
      stripId: et9107.id,
      expectedState: DepartureState.EN_ROUTE,
      expectedOwner: PositionRole.AREA,
      expectedVersion: et9107.version,
      targetState: DepartureState.COORDINATE_OUT,
      actor: area,
    });
    expect(onTimeCoord.ok).toBe(true);
    expect(onTimeCoord.warnings?.join(' ') ?? '').not.toMatch(/LATE WARNING/i);

    // QA-09: ETH9108 Asmara (HHAA) inbound starts PREDICTED_INBOUND under AREA
    const et9108 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9108')!;
    expect(et9108.externalFirCode).toBe('HHAA');
    expect(et9108.state).toBe(ArrivalState.PREDICTED_INBOUND);
    expect(et9108.owner).toBe(PositionRole.AREA);

    // QA-10: ETH9109 Djibouti (HDAM) has no externalFirCode (inside Addis Ababa FIR)
    const et9109 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9109')!;
    expect(et9109.adep).toBe('HDAM');
    expect(et9109.externalFirCode).toBeUndefined();
  });

  it('QA-11..QA-18: Abnormal branches, turnaround, overflight isolation, 7700/7600 emergencies, elapsed timer, and unknown airport warning', async () => {
    const repo = new MemoryStripRepository();
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const area = makeActor('u_area', PositionRole.AREA);
    const delivery = makeActor('u_del', PositionRole.DELIVERY);
    const extAcc = makeActor('u_ext', PositionRole.EXTERNAL_ACC);

    const qa = buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, tower.uid);
    await repo.createStrips(qa, tower, 'QA');

    // QA-11: ETH9110 Missed Approach -> Diverted -> AREA
    const et9110 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9110')!;
    const missed = await repo.transitionStrip({
      stripId: et9110.id,
      expectedState: ArrivalState.APPROACH_CLEARED,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9110.version,
      targetState: ArrivalState.MISSED_APPROACH,
      actor: approach,
    });
    expect(missed.ok).toBe(true);
    const div = await repo.transitionStrip({
      stripId: et9110.id,
      expectedState: ArrivalState.MISSED_APPROACH,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: missed.strip!.version,
      targetState: ArrivalState.DIVERTED,
      actor: approach,
    });
    expect(div.ok).toBe(true);
    expect(div.coordMessage?.type).toBe('CDN');
    const divAcp = await repo.acceptHandover({ handoverId: div.handover!.id, actor: area });
    expect(divAcp.strip!.owner).toBe(PositionRole.AREA);

    // QA-12: ETH9112 Go-Around on RWY 25R
    const et9112 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9112')!;
    expect(et9112.runway).toBe('25R');
    const ga = await repo.transitionStrip({
      stripId: et9112.id,
      expectedState: ArrivalState.CLEARED_TO_LAND,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9112.version,
      targetState: ArrivalState.GO_AROUND,
      actor: tower,
    });
    expect(ga.ok).toBe(true);
    expect(ga.coordMessage?.type).toBe('CDN');

    // QA-13: ETH9118 Local training airborne shows elapsed timer >= 00:14 and closes on LANDED
    const et9118 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9118')!;
    expect(et9118.kind).toBe(StripKind.LOCAL);
    expect(et9118.isTraining).toBe(true);
    expect(getLocalElapsedDisplay(et9118)).toMatch(/^00:1[45]$/);
    const locLand = await repo.transitionStrip({
      stripId: et9118.id,
      expectedState: LocalState.AIRBORNE,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9118.version,
      targetState: LocalState.LANDED,
      actor: tower,
    });
    expect(locLand.ok).toBe(true);
    expect(locLand.strip!.owner).toBe('CLOSED');

    // QA-14: ETH9113 Turnaround links to new departure sharing stand C04
    const et9113 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9113')!;
    expect(et9113.stand).toBe('C04');
    const turn = await repo.createLinkedTurnaroundDeparture({
      arrivalStripId: et9113.id,
      callsign: 'ETH9200',
      ades: 'HAMK',
      estimatedTime: '1830',
      actor: ground,
    });
    expect(turn.ok).toBe(true);
    expect(turn.strip!.stand).toBe('C04');
    expect(turn.strip!.linkedCallsign).toBe('ETH9113');

    // QA-15: ETH9114 Overflight white strip isolated to AREA / EXTERNAL_ACC
    const et9114 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9114')!;
    expect(getStripAppearance(et9114, DEFAULT_CONFIG).cssClass).toBe('efs-strip-white');
    expect(getValidDropTargets(et9114, PositionRole.APPROACH, qa, DEFAULT_CONFIG)).toHaveLength(0);
    expect(getValidDropTargets(et9114, PositionRole.TOWER, qa, DEFAULT_CONFIG)).toHaveLength(0);
    expect(getValidDropTargets(et9114, PositionRole.GROUND, qa, DEFAULT_CONFIG)).toHaveLength(0);
    const ovfOut = await repo.transitionStrip({
      stripId: et9114.id,
      expectedState: OverflightState.EN_ROUTE,
      expectedOwner: PositionRole.AREA,
      expectedVersion: et9114.version,
      targetState: OverflightState.COORDINATE_OUT,
      actor: area,
    });
    expect(ovfOut.ok).toBe(true);
    const ovfXfer = await repo.transitionStrip({
      stripId: et9114.id,
      expectedState: OverflightState.COORDINATE_OUT,
      expectedOwner: PositionRole.AREA,
      expectedVersion: ovfOut.strip!.version,
      targetState: OverflightState.TRANSFERRED_OUT,
      actor: area,
    });
    expect(ovfXfer.ok).toBe(true);
    const ovfAcp = await repo.acceptHandover({ handoverId: ovfXfer.handover!.id, actor: extAcc });
    expect(ovfAcp.strip!.owner).toBe('CLOSED');

    // QA-16 & QA-17: Emergency squawks 7700 and 7600 surface urgent warnings
    const et9115 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9115')!;
    expect(et9115.squawk).toBe('7700');
    const et9116 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9116')!;
    expect(et9116.squawk).toBe('7600');
    expect(et9116.degradedVoiceCoord).toBe(true);

    const emTransition = await repo.transitionStrip({
      stripId: et9115.id,
      expectedState: ArrivalState.INBOUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9115.version,
      targetState: ArrivalState.APPROACH_CLEARED,
      actor: approach,
    });
    expect(emTransition.ok).toBe(true);
    expect(emTransition.warnings?.join(' ')).toMatch(/7700|EMERGENCY/i);

    // QA-18: ETH9117 warns on unknown airport code ZZZX & blocks CLEARED when requireSidForCleared is true
    const et9117 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9117')!;
    expect(et9117.wakeCategory).toBe('L');
    expect(et9117.rvsm).toBe(false);
    expect(et9117.adesUnknown).toBe(true);
    const warnClr = await repo.transitionStrip({
      stripId: et9117.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: et9117.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(warnClr.ok).toBe(true);
    expect(warnClr.warnings?.join(' ')).toMatch(/unrecognised airport code/i);

    await repo.cancelHandover({ handoverId: warnClr.handover!.id, actor: delivery });
    const et9117AfterCancel = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9117')!;
    const admin = makeActor('u_adm', PositionRole.DELIVERY, true);
    await repo.updateConfig(
      { ...repo.getConfigSnapshot(), rules: { ...repo.getConfigSnapshot().rules, requireSidForCleared: true } },
      admin,
    );
    const sidBlocked = await repo.transitionStrip({
      stripId: et9117.id,
      expectedState: DepartureState.PLANNED,
      expectedOwner: PositionRole.DELIVERY,
      expectedVersion: et9117AfterCancel.version,
      targetState: DepartureState.CLEARED,
      actor: delivery,
    });
    expect(sidBlocked.ok).toBe(false);
    expect(sidBlocked.error).toMatch(/SID/i);
  });

  it('QA-19..QA-40: Area→Approach all levels, complete overflight suite (incl. Super J F410 & non-RVSM F210), and all remaining arrival/departure/local states', async () => {
    const repo = new MemoryStripRepository();
    const ground = makeActor('u_gnd', PositionRole.GROUND);
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const area = makeActor('u_area', PositionRole.AREA);
    const extAcc = makeActor('u_ext', PositionRole.EXTERNAL_ACC);

    const qa = buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, area.uid);
    await repo.createStrips(qa, area, 'QA');

    // Area → Approach transfers across all level bands (A130, F190, F260, F320/F240, F380/F280)
    const areaToAppLevels = [
      { cs: 'ETH9119', req: 'A130', clr: 'A130' },
      { cs: 'ETH9120', req: 'F190', clr: 'F190' },
      { cs: 'ETH9121', req: 'F260', clr: 'F260' },
      { cs: 'ETH9122', req: 'F320', clr: 'F240' },
      { cs: 'ETH9123', req: 'F380', clr: 'F280' },
    ];
    for (const item of areaToAppLevels) {
      const s = repo.getStripsSnapshot().find((x) => x.callsign === item.cs)!;
      expect(s.requestedLevel).toBe(item.req);
      expect(s.clearedLevel).toBe(item.clr);
      expect(s.state).toBe(ArrivalState.FIR_ENTRY);
      const ho = await repo.transitionStrip({
        stripId: s.id,
        expectedState: ArrivalState.FIR_ENTRY,
        expectedOwner: PositionRole.AREA,
        expectedVersion: s.version,
        targetState: ArrivalState.DESCENT_COORD,
        actor: area,
      });
      expect(ho.ok).toBe(true);
      expect(ho.coordMessage?.type).toBe('CPL');
      const acp = await repo.acceptHandover({ handoverId: ho.handover!.id, actor: approach });
      expect(acp.ok).toBe(true);
      expect(acp.strip!.owner).toBe(PositionRole.APPROACH);
    }

    // QA-24: DESCENT_COORD F220 ready for Approach STAR sequencing
    const et9124 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9124')!;
    const inb24 = await repo.transitionStrip({
      stripId: et9124.id,
      expectedState: ArrivalState.DESCENT_COORD,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9124.version,
      targetState: ArrivalState.INBOUND,
      actor: approach,
    });
    expect(inb24.ok).toBe(true);

    // Complete overflight isolation across all 4 new overflights + Super J late warning
    for (const cs of ['ETH9125', 'ETH9126', 'ETH9127', 'ETH9128']) {
      const ovf = repo.getStripsSnapshot().find((s) => s.callsign === cs)!;
      expect(ovf.kind).toBe(StripKind.OVERFLIGHT);
      expect(getValidDropTargets(ovf, PositionRole.DELIVERY, qa, DEFAULT_CONFIG)).toHaveLength(0);
      expect(getValidDropTargets(ovf, PositionRole.GROUND, qa, DEFAULT_CONFIG)).toHaveLength(0);
      expect(getValidDropTargets(ovf, PositionRole.TOWER, qa, DEFAULT_CONFIG)).toHaveLength(0);
      expect(getValidDropTargets(ovf, PositionRole.APPROACH, qa, DEFAULT_CONFIG)).toHaveLength(0);
    }

    const et9127 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9127')!;
    expect(et9127.wakeCategory).toBe('J');
    expect(et9127.clearedLevel).toBe('F410');
    const supOut = await repo.transitionStrip({
      stripId: et9127.id,
      expectedState: OverflightState.COORDINATE_OUT,
      expectedOwner: PositionRole.AREA,
      expectedVersion: et9127.version,
      targetState: OverflightState.TRANSFERRED_OUT,
      actor: area,
    });
    expect(supOut.ok).toBe(true);
    expect(supOut.warnings?.join(' ')).toMatch(/LATE WARNING/i);
    const supAcp = await repo.acceptHandover({ handoverId: supOut.handover!.id, actor: extAcc });
    expect(supAcp.strip!.owner).toBe('CLOSED');

    const et9128 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9128')!;
    expect(et9128.rvsm).toBe(false);
    expect(et9128.clearedLevel).toBe('F210');

    // Arrivals: LANDED, TAXI_IN -> PARKED, GO_AROUND -> INBOUND, DIVERTED -> EXTERNAL_ACC, 7500, MISSED_APPROACH
    const et9129 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9129')!;
    const vac29 = await repo.transitionStrip({
      stripId: et9129.id,
      expectedState: ArrivalState.LANDED,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9129.version,
      targetState: ArrivalState.VACATED,
      actor: tower,
    });
    expect(vac29.ok).toBe(true);

    const et9130 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9130')!;
    const prk30 = await repo.transitionStrip({
      stripId: et9130.id,
      expectedState: ArrivalState.TAXI_IN,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: et9130.version,
      targetState: ArrivalState.PARKED,
      actor: ground,
    });
    expect(prk30.ok).toBe(true);
    expect(prk30.strip!.owner).toBe('CLOSED');

    const et9131 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9131')!;
    const gaInb = await repo.transitionStrip({
      stripId: et9131.id,
      expectedState: ArrivalState.GO_AROUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9131.version,
      targetState: ArrivalState.INBOUND,
      actor: approach,
    });
    expect(gaInb.ok).toBe(true);

    const et9132 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9132')!;
    const divXfer = await repo.transitionStrip({
      stripId: et9132.id,
      expectedState: ArrivalState.DIVERTED,
      expectedOwner: PositionRole.AREA,
      expectedVersion: et9132.version,
      targetState: DepartureState.TRANSFERRED_OUT,
      actor: area,
    });
    expect(divXfer.ok).toBe(true);
    const divAcp = await repo.acceptHandover({ handoverId: divXfer.handover!.id, actor: extAcc });
    expect(divAcp.strip!.owner).toBe('CLOSED');

    const et9133 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9133')!;
    expect(et9133.squawk).toBe('7500');
    const em7500 = await repo.transitionStrip({
      stripId: et9133.id,
      expectedState: ArrivalState.INBOUND,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9133.version,
      targetState: ArrivalState.APPROACH_CLEARED,
      actor: approach,
    });
    expect(em7500.ok).toBe(true);
    expect(em7500.warnings?.join(' ')).toMatch(/7500|UNLAWFUL/i);

    const et9139 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9139')!;
    const maTargets = getValidDropTargets(et9139, PositionRole.APPROACH, qa, DEFAULT_CONFIG).map((t) => t.rule.toState);
    expect(maTargets).toEqual(expect.arrayContaining([ArrivalState.INBOUND, ArrivalState.DIVERTED]));

    // Departures & Local: TO_ACC, TAXI, RETURN_TO_STAND, CLEARED, AIRBORNE, LOCAL PLANNED
    const et9134 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9134')!;
    const enr34 = await repo.transitionStrip({
      stripId: et9134.id,
      expectedState: DepartureState.TO_ACC,
      expectedOwner: PositionRole.AREA,
      expectedVersion: et9134.version,
      targetState: DepartureState.EN_ROUTE,
      actor: area,
    });
    expect(enr34.ok).toBe(true);

    const et9135 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9135')!;
    const hld35 = await repo.transitionStrip({
      stripId: et9135.id,
      expectedState: DepartureState.TAXI,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: et9135.version,
      targetState: DepartureState.HOLDING,
      actor: ground,
    });
    expect(hld35.ok).toBe(true);

    const et9136 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9136')!;
    const str36 = await repo.transitionStrip({
      stripId: et9136.id,
      expectedState: DepartureState.RETURN_TO_STAND,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: et9136.version,
      targetState: DepartureState.START_UP,
      actor: ground,
    });
    expect(str36.ok).toBe(true);

    const et9137 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9137')!;
    const str37 = await repo.transitionStrip({
      stripId: et9137.id,
      expectedState: DepartureState.CLEARED,
      expectedOwner: PositionRole.GROUND,
      expectedVersion: et9137.version,
      targetState: DepartureState.START_UP,
      actor: ground,
    });
    expect(str37.ok).toBe(true);

    const et9138 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9138')!;
    const clb38 = await repo.transitionStrip({
      stripId: et9138.id,
      expectedState: DepartureState.AIRBORNE,
      expectedOwner: PositionRole.APPROACH,
      expectedVersion: et9138.version,
      targetState: DepartureState.DEPARTURE_CLIMB,
      actor: approach,
    });
    expect(clb38.ok).toBe(true);

    const et9140 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9140')!;
    expect(et9140.wakeCategory).toBe('L');
    const locAir = await repo.transitionStrip({
      stripId: et9140.id,
      expectedState: LocalState.PLANNED,
      expectedOwner: PositionRole.TOWER,
      expectedVersion: et9140.version,
      targetState: LocalState.AIRBORNE,
      actor: tower,
    });
    expect(locAir.ok).toBe(true);
  });

  it('Default briefing colour scheme (West=Blue, East=Yellow, Local=Red) and TOWER→APPROACH→AREA request board RBAC', async () => {
    expect(DEFAULT_CONFIG.colourScheme).toBe('briefing');

    const repo = new MemoryStripRepository();
    const tower = makeActor('u_twr', PositionRole.TOWER);
    const approach = makeActor('u_app', PositionRole.APPROACH);
    const area = makeActor('u_area', PositionRole.AREA);

    const qa = buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, tower.uid);
    await repo.createStrips(qa, tower, 'QA');

    // Colour assertions under default config (briefing)
    const westStrip = repo.getStripsSnapshot().find((s) => s.kind === StripKind.DEPARTURE && s.side === 'W')!;
    const eastStrip = repo.getStripsSnapshot().find((s) => s.kind === StripKind.DEPARTURE && s.side === 'E')!;
    const localStrip = repo.getStripsSnapshot().find((s) => s.kind === StripKind.LOCAL)!;

    expect(getStripAppearance(westStrip, DEFAULT_CONFIG).colorName).toBe('Blue');
    expect(getStripAppearance(eastStrip, DEFAULT_CONFIG).colorName).toBe('Yellow');
    expect(getStripAppearance(localStrip, DEFAULT_CONFIG).colorName).toBe('Red');

    // ETH9105 is DEPARTURE_CLIMB owned by APPROACH
    const et9105 = repo.getStripsSnapshot().find((s) => s.callsign === 'ETH9105')!;

    // RBAC: Tower cannot send APPROACH_ACC request
    const twrBlocked = await repo.requestLevelCoordination({
      stripId: et9105.id,
      requestedLevel: 'F400',
      actor: tower,
      note: 'Should fail',
      scope: 'APPROACH_ACC',
    });
    expect(twrBlocked.ok).toBe(false);

    // Approach sends APPROACH_ACC request -> sets accCoordinationStatus to REQUESTED
    const appReq = await repo.requestLevelCoordination({
      stripId: et9105.id,
      requestedLevel: 'F400',
      actor: approach,
      note: 'via GUBAX 0730Z',
      scope: 'APPROACH_ACC',
    });
    expect(appReq.ok).toBe(true);
    const createdReq = repo.getCoordinationSnapshot().find((r) => r.stripId === et9105.id && r.scope === 'APPROACH_ACC')!;
    expect(createdReq).toBeDefined();
    expect(createdReq.scope).toBe('APPROACH_ACC');
    expect(repo.getStripsSnapshot().find((s) => s.id === et9105.id)?.accCoordinationStatus).toBe('REQUESTED');

    // RBAC: Approach cannot self-confirm APPROACH_ACC request
    const selfConfirm = await repo.respondCoordination({
      requestId: createdReq.id,
      stripId: et9105.id,
      decision: 'CONFIRMED',
      confirmedLevel: 'F400',
      actor: approach,
      note: 'No',
    });
    expect(selfConfirm.ok).toBe(false);

    // Area confirms APPROACH_ACC request -> sets accCoordinationStatus to CONFIRMED
    const areaConfirm = await repo.respondCoordination({
      requestId: createdReq.id,
      stripId: et9105.id,
      decision: 'CONFIRMED',
      confirmedLevel: 'F380',
      actor: area,
      note: 'Approved F380',
    });
    expect(areaConfirm.ok).toBe(true);
    const updated9105 = repo.getStripsSnapshot().find((s) => s.id === et9105.id)!;
    expect(updated9105.accCoordinationStatus).toBe('CONFIRMED');
  });

  it('Emirates (UAE721) and Qatar Airways (QTR1341) overflights render in White, pass Firestore validation, and stay isolated to AREA', () => {
    const intl = buildIntlWhiteOverflights(DEFAULT_CONFIG, 'u_qa');
    expect(intl).toHaveLength(2);
    expect(intl.map((s) => s.callsign)).toEqual(['UAE721', 'QTR1341']);

    const etAll = [
      ...buildAllFictitiousEtFlights(DEFAULT_CONFIG, 'u_qa'),
      ...buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, 'u_qa'),
    ];
    const etSquawks = new Set(etAll.map((s) => s.squawk).filter(Boolean));

    for (const s of intl) {
      expect(s.kind).toBe(StripKind.OVERFLIGHT);
      expect(s.owner).toBe(PositionRole.AREA);
      expect(etSquawks.has(s.squawk)).toBe(false);
      expect(validateStripForFirestore({ ...s, createdBy: 'u_qa', version: 1 }, 'u_qa')).toEqual([]);

      const appearance = getStripAppearance(s, DEFAULT_CONFIG);
      expect(appearance.cssClass).toBe('efs-strip-white');
      expect(appearance.colorName).toBe('White');

      expect(getValidDropTargets(s, PositionRole.DELIVERY, intl, DEFAULT_CONFIG)).toHaveLength(0);
      expect(getValidDropTargets(s, PositionRole.GROUND, intl, DEFAULT_CONFIG)).toHaveLength(0);
      expect(getValidDropTargets(s, PositionRole.TOWER, intl, DEFAULT_CONFIG)).toHaveLength(0);
      expect(getValidDropTargets(s, PositionRole.APPROACH, intl, DEFAULT_CONFIG)).toHaveLength(0);
    }

    // All overflights (including ET) render in white
    const etOvf = etAll.find((s) => s.callsign === 'ETH9114')!;
    expect(getStripAppearance(etOvf, DEFAULT_CONFIG).cssClass).toBe('efs-strip-white');
  });
});
