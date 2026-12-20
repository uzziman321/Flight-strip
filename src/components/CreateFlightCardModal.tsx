import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Layers, Plus, X } from 'lucide-react';
import {
  buildCustomFlightCard,
  buildStripFromPreset,
  CustomFlightCardInput,
  FICTITIOUS_ET_PRESETS,
  FICTITIOUS_ET_SCENARIO_SUITE,
  FictitiousFlightPreset,
  FictitiousScenarioCategory,
  INTL_WHITE_OVERFLIGHTS,
  SCENARIO_CATEGORY_LABELS,
} from '../domain/fictitiousEtFlights';
import { validateRunway, validateSquawk, validateStripForFirestore } from '../domain/rules';
import {
  ArrivalState,
  DepartureState,
  LocalState,
  OverflightState,
  PositionRole,
  Strip,
  StripKind,
  StripState,
  SystemConfig,
} from '../domain/types';
import { FlightStripCard, StripLayoutMode } from './FlightStripCard';

interface CreateFlightCardModalProps {
  open: boolean;
  config: SystemConfig;
  actorUid: string;
  activeRole: PositionRole;
  isAdmin?: boolean;
  existingStrips: Strip[];
  layoutMode: StripLayoutMode;
  nowMs: number;
  onClose: () => void;
  onCreateCards: (strips: Strip[], label: string) => Promise<{ ok: boolean; error?: string }>;
}

const QA_CATEGORIES: Array<'all' | FictitiousScenarioCategory> = [
  'all',
  'area_approach',
  'overflight',
  'guards',
  'handover',
  'fir_comms',
  'abnormal',
  'turnaround',
  'emergency',
  'data_quality',
];

function presetToInput(preset: FictitiousFlightPreset, nowMs: number): CustomFlightCardInput {
  const d = new Date(nowMs + preset.offsetMins * 60_000);
  const hhmm = `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return {
    callsign: preset.callsign,
    kind: preset.kind,
    aircraftType: preset.aircraftType,
    wakeCategory: preset.wakeCategory,
    adep: preset.adep,
    ades: preset.ades,
    sidStar: preset.sidStar,
    holdingFix: preset.holdingFix,
    route: preset.route,
    requestedLevel: preset.requestedLevel,
    clearedLevel: preset.clearedLevel,
    tas: preset.tas,
    estimatedTime: hhmm,
    runway: preset.runway,
    takeoffPosition: preset.takeoffPosition,
    squawk: preset.squawk,
    pob: preset.pob,
    fuelEndurance: preset.fuelEndurance,
    rvsm: preset.rvsm,
    localArea: preset.localArea ?? '',
    remarks: preset.remarks,
    initialState: preset.state,
  };
}

function getStateOptions(kind: StripKind): Array<{ value: StripState; label: string }> {
  if (kind === StripKind.DEPARTURE) {
    return [
      { value: DepartureState.PLANNED, label: 'Planned (Delivery)' },
      { value: DepartureState.CLEARED, label: 'Cleared (Ground)' },
      { value: DepartureState.START_UP, label: 'Start-up / Pushback (Ground)' },
      { value: DepartureState.TAXI, label: 'Taxi (Ground)' },
      { value: DepartureState.HOLDING, label: 'Holding (Tower)' },
      { value: DepartureState.LINE_UP, label: 'Line-up (Tower)' },
      { value: DepartureState.AIRBORNE, label: 'Airborne (Approach)' },
      { value: DepartureState.DEPARTURE_CLIMB, label: 'Departure Climb (Approach)' },
      { value: DepartureState.TO_ACC, label: 'To ACC (Area)' },
      { value: DepartureState.EN_ROUTE, label: 'En Route (Area)' },
      { value: DepartureState.COORDINATE_OUT, label: 'Coordinate Out (Area)' },
    ];
  }
  if (kind === StripKind.ARRIVAL) {
    return [
      { value: ArrivalState.PREDICTED_INBOUND, label: 'Predicted Inbound (Area)' },
      { value: ArrivalState.FIR_ENTRY, label: 'FIR Entry (Area)' },
      { value: ArrivalState.DESCENT_COORD, label: 'Descent Coord (Area)' },
      { value: ArrivalState.INBOUND, label: 'Inbound (Approach)' },
      { value: ArrivalState.APPROACH_CLEARED, label: 'Approach Cleared (Approach)' },
      { value: ArrivalState.HANDOVER_TO_TOWER, label: 'Handover to Tower (Tower)' },
      { value: ArrivalState.CLEARED_TO_LAND, label: 'Cleared to Land (Tower)' },
      { value: ArrivalState.VACATED, label: 'Vacated (Ground)' },
    ];
  }
  if (kind === StripKind.OVERFLIGHT) {
    return [
      { value: OverflightState.PREDICTED_OVERFLIGHT, label: 'Predicted Overflight (Area)' },
      { value: OverflightState.FIR_ENTRY, label: 'FIR Entry (Area)' },
      { value: OverflightState.EN_ROUTE, label: 'En Route (Area)' },
      { value: OverflightState.COORDINATE_OUT, label: 'Coordinate Out (Area)' },
    ];
  }
  return [
    { value: LocalState.PLANNED, label: 'Planned (Tower)' },
    { value: LocalState.AIRBORNE, label: 'Airborne (Tower)' },
  ];
}

export const CreateFlightCardModal: React.FC<CreateFlightCardModalProps> = ({
  open,
  config,
  actorUid,
  activeRole,
  isAdmin = false,
  existingStrips,
  layoutMode,
  nowMs,
  onClose,
  onCreateCards,
}) => {
  const [presetDeck, setPresetDeck] = useState<'qa_suite' | 'starter' | 'intl_ovf'>('qa_suite');
  const [qaCategory, setQaCategory] = useState<'all' | FictitiousScenarioCategory>('all');
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(FICTITIOUS_ET_SCENARIO_SUITE[0].key);
  const [form, setForm] = useState<CustomFlightCardInput>(() =>
    presetToInput(FICTITIOUS_ET_SCENARIO_SUITE[0], Date.now()),
  );
  const [stand, setStand] = useState(FICTITIOUS_ET_SCENARIO_SUITE[0].stand ?? '');
  const [externalFirCode, setExternalFirCode] = useState(FICTITIOUS_ET_SCENARIO_SUITE[0].externalFirCode ?? '');
  const [previewLayout, setPreviewLayout] = useState<StripLayoutMode>(layoutMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setPreviewLayout(layoutMode);
  }, [open, layoutMode]);

  const activePresetList = useMemo(() => {
    if (presetDeck === 'starter') return FICTITIOUS_ET_PRESETS;
    if (presetDeck === 'intl_ovf') return INTL_WHITE_OVERFLIGHTS;
    if (qaCategory === 'all') return FICTITIOUS_ET_SCENARIO_SUITE;
    return FICTITIOUS_ET_SCENARIO_SUITE.filter((p) => p.category === qaCategory);
  }, [presetDeck, qaCategory]);

  const selectedPreset = useMemo(
    () =>
      [...FICTITIOUS_ET_SCENARIO_SUITE, ...FICTITIOUS_ET_PRESETS, ...INTL_WHITE_OVERFLIGHTS].find(
        (p) => p.key === selectedPresetKey,
      ) ?? null,
    [selectedPresetKey],
  );

  const previewStrip = useMemo(() => {
    const built = selectedPreset
      ? {
          ...buildStripFromPreset(selectedPreset, config, actorUid, nowMs),
          ...buildCustomFlightCard(form, config, actorUid),
          // Preserve extended scenario flags from the selected preset
          taxiRoute: selectedPreset.taxiRoute,
          transferPoint: selectedPreset.transferPoint,
          alternateAerodrome: selectedPreset.alternateAerodrome,
          coordinationStatus: selectedPreset.coordinationStatus ?? 'NONE',
          coordinationNote: selectedPreset.coordinationNote ?? '',
          degradedVoiceCoord: selectedPreset.degradedVoiceCoord,
          adepUnknown: selectedPreset.adepUnknown,
          adesUnknown: selectedPreset.adesUnknown,
          isTraining: selectedPreset.isTraining ?? form.kind === StripKind.LOCAL,
          timestamps: buildStripFromPreset(selectedPreset, config, actorUid, nowMs).timestamps,
        }
      : buildCustomFlightCard(form, config, actorUid);
    return {
      ...built,
      id: `preview_${built.callsign || 'flt'}`,
      stand: stand.trim() ? stand.trim().toUpperCase() : selectedPreset?.stand ?? built.stand,
      externalFirCode: externalFirCode || undefined,
      squawk: form.squawk,
      ...(form.kind === StripKind.LOCAL ? { isTraining: true } : {}),
    };
  }, [form, config, actorUid, stand, externalFirCode, selectedPreset, nowMs]);

  if (!open) return null;

  const isTower = activeRole === PositionRole.TOWER;
  const blockedBySupervisor = activeRole === PositionRole.SUPERVISOR && !isAdmin;

  const applyPreset = (preset: FictitiousFlightPreset) => {
    setSelectedPresetKey(preset.key);
    setForm(presetToInput(preset, Date.now()));
    setStand(preset.stand ?? '');
    setExternalFirCode(preset.externalFirCode ?? '');
    setError(null);
  };

  const handleKindChange = (nextKind: StripKind) => {
    const defaultState =
      nextKind === StripKind.DEPARTURE
        ? DepartureState.PLANNED
        : nextKind === StripKind.ARRIVAL
          ? ArrivalState.PREDICTED_INBOUND
          : nextKind === StripKind.OVERFLIGHT
            ? OverflightState.PREDICTED_OVERFLIGHT
            : LocalState.PLANNED;
    setForm((prev) => ({
      ...prev,
      kind: nextKind,
      initialState: defaultState,
      adep:
        nextKind === StripKind.ARRIVAL
          ? prev.adep === 'HAAB' ? 'OMDB' : prev.adep
          : nextKind === StripKind.OVERFLIGHT
            ? prev.adep === 'HAAB' ? 'HECA' : prev.adep
            : 'HAAB',
      ades:
        nextKind === StripKind.DEPARTURE
          ? prev.ades === 'HAAB' ? 'HKJK' : prev.ades
          : nextKind === StripKind.OVERFLIGHT
            ? prev.ades === 'HAAB' ? 'HKJK' : prev.ades
            : 'HAAB',
    }));
    setSelectedPresetKey('');
  };

  const handleSaveSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (blockedBySupervisor) {
      setError('Supervisor is read-only. Switch to Delivery, Ground, Tower, or Approach first.');
      return;
    }

    if (form.estimatedTime && !/^([01]\d|2[0-3])[0-5]\d$/.test(form.estimatedTime)) {
      setError(`Invalid ETD/ETA "${form.estimatedTime}". Enter 4-digit UTC hhmm (0000–2359).`);
      return;
    }

    const rwyCheck = validateRunway(previewStrip.runway, config);
    if (!rwyCheck.allowed) {
      setError(rwyCheck.reason || 'Invalid runway.');
      return;
    }

    const presetBase = selectedPreset
      ? buildStripFromPreset(selectedPreset, config, actorUid, Date.now())
      : null;
    const effectiveSquawk = selectedPreset ? form.squawk : isTower ? form.squawk : '';
    const customBase = buildCustomFlightCard(
      { ...form, squawk: effectiveSquawk },
      config,
      actorUid,
    );
    const card: Strip = presetBase
      ? {
          ...presetBase,
          callsign: customBase.callsign,
          kind: customBase.kind,
          aircraftType: customBase.aircraftType,
          wakeCategory: customBase.wakeCategory,
          adep: customBase.adep,
          ades: customBase.ades,
          sidStar: customBase.sidStar,
          holdingFix: customBase.holdingFix,
          route: customBase.route,
          requestedLevel: customBase.requestedLevel,
          clearedLevel: customBase.clearedLevel,
          tas: customBase.tas,
          estimatedTime: customBase.estimatedTime,
          runway: customBase.runway,
          takeoffPosition: customBase.takeoffPosition,
          squawk: effectiveSquawk,
          personsOnBoard: customBase.personsOnBoard,
          fuelEndurance: customBase.fuelEndurance,
          rvsm: customBase.rvsm,
          localArea: customBase.localArea,
          remarks: customBase.remarks,
          state: customBase.state,
          owner: customBase.owner,
          side: customBase.side,
          ...(stand.trim() ? { stand: stand.trim().toUpperCase() } : {}),
          ...(externalFirCode ? { externalFirCode } : {}),
        }
      : {
          ...customBase,
          ...(stand.trim() ? { stand: stand.trim().toUpperCase() } : {}),
          ...(externalFirCode ? { externalFirCode } : {}),
          ...(form.kind === StripKind.LOCAL ? { isTraining: true } : {}),
        };

    if (card.squawk) {
      const sqCheck = validateSquawk(card.squawk, card.id, existingStrips, config, card);
      if (!sqCheck.valid) {
        setError(sqCheck.error || 'Invalid squawk.');
        return;
      }
    }

    const issues = validateStripForFirestore(card, actorUid);
    if (issues.length > 0) {
      setError(`Cannot create flight card: ${issues.join(', ')}.`);
      return;
    }

    setSaving(true);
    try {
      const res = await onCreateCards([card], selectedPreset ? `QA_${selectedPreset.callsign}` : 'MANUAL_CREATE');
      if (!res.ok) {
        setError(res.error || 'Could not create flight card.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDeckPresets = async (
    deck: 'qa_suite' | 'starter' | 'intl_ovf',
    onlyFiltered = false,
  ) => {
    setError(null);
    if (blockedBySupervisor) {
      setError('Supervisor is read-only. Switch to Delivery, Ground, Tower, or Approach first.');
      return;
    }
    const existingOpenCallsigns = new Set(
      existingStrips.filter((s) => s.owner !== 'CLOSED').map((s) => s.callsign),
    );
    const existingOpenSquawks = new Set(
      existingStrips.filter((s) => s.owner !== 'CLOSED' && s.squawk).map((s) => s.squawk),
    );
    const sourcePresets =
      deck === 'starter'
        ? FICTITIOUS_ET_PRESETS
        : deck === 'intl_ovf'
          ? INTL_WHITE_OVERFLIGHTS
          : onlyFiltered
            ? activePresetList
            : FICTITIOUS_ET_SCENARIO_SUITE;
    const baseMs = Date.now();
    const cards = sourcePresets
      .filter((p) => !existingOpenCallsigns.has(p.callsign))
      .map((p) => {
        const built = buildStripFromPreset(p, config, actorUid, baseMs);
        const safeSquawk =
          built.squawk && (built.squawk === '7500' || built.squawk === '7600' || built.squawk === '7700' || !existingOpenSquawks.has(built.squawk))
            ? built.squawk
            : '';
        return { ...built, squawk: safeSquawk };
      });
    if (cards.length === 0) {
      setError(
        deck === 'starter'
          ? 'All 8 starter ETH9001–ETH9008 flight cards are already open on the board.'
          : deck === 'intl_ovf'
            ? 'Both UAE721 and QTR1341 white overflight strips are already open on the board.'
            : 'All selected IT QA scenario flight cards are already open on the board.',
      );
      return;
    }
    setSaving(true);
    try {
      const label =
        deck === 'starter'
          ? 'FICTITIOUS_ET_SET'
          : deck === 'intl_ovf'
            ? 'INTL_WHITE_OVERFLIGHTS'
            : 'FICTITIOUS_ET_QA_SUITE';
      const res = await onCreateCards(cards, label);
      if (!res.ok) {
        setError(res.error || 'Could not create fictitious flight cards.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
      role="dialog"
      aria-modal="true"
      aria-label="Create flight card"
    >
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-bold">
              Create Flight Card (Ethiopian Airlines Fictitious)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Load the <span className="font-mono font-semibold">{FICTITIOUS_ET_SCENARIO_SUITE.length}-flight IT QA Scenario Suite (ETH9101–ETH9147)</span> (20 ARR / 20 DEP across all phases), the <span className="font-mono font-semibold">{FICTITIOUS_ET_PRESETS.length} starter cards (ETH9001–ETH9008)</span>, or customize fields below.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create flight card dialog"
            className="p-2 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 efs-focus min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSaveSingle} className="p-5 space-y-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-md border border-red-400 bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200 text-xs font-medium"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Quick Fictitious Ethiopian Airlines Presets */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setPresetDeck('qa_suite');
                    applyPreset(FICTITIOUS_ET_SCENARIO_SUITE[0]);
                    setQaCategory('all');
                  }}
                  className={`px-2.5 py-1 rounded font-semibold efs-focus ${
                    presetDeck === 'qa_suite'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  IT QA Scenario Suite ({FICTITIOUS_ET_SCENARIO_SUITE.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPresetDeck('starter');
                    applyPreset(FICTITIOUS_ET_PRESETS[0]);
                  }}
                  className={`px-2.5 py-1 rounded font-semibold efs-focus ${
                    presetDeck === 'starter'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Starter Set (8)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPresetDeck('intl_ovf');
                    applyPreset(INTL_WHITE_OVERFLIGHTS[0]);
                  }}
                  className={`px-2.5 py-1 rounded font-semibold efs-focus ${
                    presetDeck === 'intl_ovf'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  UAE / QTR White (2)
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {presetDeck === 'qa_suite' && qaCategory !== 'all' && (
                  <button
                    type="button"
                    disabled={saving || blockedBySupervisor}
                    onClick={() => handleCreateDeckPresets('qa_suite', true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold border border-slate-400 dark:border-slate-600 text-slate-800 dark:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 efs-focus"
                  >
                    <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Load {activePresetList.length} Filtered</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving || blockedBySupervisor}
                  onClick={() => handleCreateDeckPresets(presetDeck, false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold border border-sky-600 text-sky-700 dark:text-sky-300 dark:border-sky-500 rounded-md hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:opacity-50 efs-focus"
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {presetDeck === 'starter'
                      ? `Create All ${FICTITIOUS_ET_PRESETS.length} Starter Cards`
                      : presetDeck === 'intl_ovf'
                        ? `Add Both White Overflights (UAE & QTR)`
                        : `Load All ${FICTITIOUS_ET_SCENARIO_SUITE.length} QA Flights on Board`}
                  </span>
                </button>
              </div>
            </div>

            {presetDeck === 'qa_suite' && (
              <div className="flex flex-wrap gap-1">
                {QA_CATEGORIES.map((cat) => {
                  const active = qaCategory === cat;
                  const count =
                    cat === 'all'
                      ? FICTITIOUS_ET_SCENARIO_SUITE.length
                      : FICTITIOUS_ET_SCENARIO_SUITE.filter((p) => p.category === cat).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setQaCategory(cat)}
                      className={`px-2 py-1 text-[11px] font-medium rounded border efs-focus ${
                        active
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-slate-500'
                      }`}
                    >
                      {cat === 'all' ? 'All' : SCENARIO_CATEGORY_LABELS[cat]} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {activePresetList.map((p) => {
                const active = selectedPresetKey === p.key;
                const badge =
                  p.kind === StripKind.OVERFLIGHT
                    ? 'OVF'
                    : p.kind === StripKind.LOCAL
                      ? 'LOC'
                      : p.kind === StripKind.DEPARTURE
                        ? `→${p.ades}`
                        : `${p.adep}→`;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className={`px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded border transition-colors efs-focus ${
                      active
                        ? 'bg-sky-700 text-white border-sky-700'
                        : p.category === 'emergency'
                          ? 'bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 border-red-400 hover:border-red-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-sky-500'
                    }`}
                  >
                    {p.scenarioId ? `${p.scenarioId} · ` : ''}
                    {p.callsign} ({badge})
                  </button>
                );
              })}
            </div>

            {selectedPreset && (selectedPreset.expectedOutcome || selectedPreset.testSteps) && (
              <div className="rounded-md border border-sky-300 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-3 text-xs space-y-1">
                <div className="font-semibold text-sky-950 dark:text-sky-100">
                  {selectedPreset.scenarioId ? `[${selectedPreset.scenarioId}] ` : ''}
                  {selectedPreset.label}
                </div>
                {selectedPreset.expectedOutcome && (
                  <div className="text-slate-700 dark:text-slate-300">
                    <span className="font-semibold">Expected:</span> {selectedPreset.expectedOutcome}
                  </div>
                )}
                {selectedPreset.testSteps && (
                  <div className="text-slate-600 dark:text-slate-400">
                    <span className="font-semibold">Verify:</span> {selectedPreset.testSteps}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Physical Flight Strip Card Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Live Flight Card Preview
              </span>
              <div className="flex items-center gap-1 p-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPreviewLayout('photo_rack')}
                  className={`px-2 py-1 rounded font-semibold efs-focus ${
                    previewLayout === 'photo_rack'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Real Rack
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewLayout('box_letters')}
                  className={`px-2 py-1 rounded font-semibold efs-focus ${
                    previewLayout === 'box_letters'
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Boxes A–O / A–N
                </button>
              </div>
            </div>
            <div className="p-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 pointer-events-none">
              <FlightStripCard
                strip={previewStrip}
                config={config}
                activeRole={activeRole}
                isSelected={false}
                nowMs={nowMs}
                layoutMode={previewLayout}
                onSelect={() => {}}
                onAdvance={() => {}}
              />
            </div>
          </div>

          {/* Flight Card Fields */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold">Callsign</span>
              <input
                type="text"
                required
                maxLength={16}
                value={form.callsign}
                onChange={(e) => {
                  setSelectedPresetKey('');
                  setForm({ ...form, callsign: e.target.value.toUpperCase() });
                }}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono font-bold bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Strip Type</span>
              <select
                value={form.kind}
                onChange={(e) => handleKindChange(e.target.value as StripKind)}
                className="w-full px-2.5 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              >
                <option value={StripKind.DEPARTURE}>Departure (Yellow)</option>
                <option value={StripKind.ARRIVAL}>Arrival (Green)</option>
                <option value={StripKind.OVERFLIGHT}>Overflight (Violet · White for UAE/QTR)</option>
                <option value={StripKind.LOCAL}>Local Training (Red)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Initial Position / State</span>
              <select
                value={form.initialState}
                onChange={(e) => setForm({ ...form, initialState: e.target.value as StripState })}
                className="w-full px-2.5 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              >
                {getStateOptions(form.kind).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Aircraft Type / Wake</span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={8}
                  value={form.aircraftType}
                  onChange={(e) => setForm({ ...form, aircraftType: e.target.value.toUpperCase() })}
                  className="w-full px-2 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
                <select
                  value={form.wakeCategory}
                  onChange={(e) => setForm({ ...form, wakeCategory: e.target.value as Strip['wakeCategory'] })}
                  className="w-16 px-1.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                >
                  <option value="L">L</option>
                  <option value="M">M</option>
                  <option value="H">H</option>
                  <option value="J">J</option>
                </select>
              </div>
            </label>

            <label className="space-y-1">
              <span className="font-semibold">ADEP (ICAO)</span>
              <input
                type="text"
                maxLength={8}
                value={form.adep}
                onChange={(e) => setForm({ ...form, adep: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">ADES (ICAO)</span>
              <input
                type="text"
                maxLength={8}
                value={form.ades}
                onChange={(e) => setForm({ ...form, ades: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">SID / STAR</span>
              <input
                type="text"
                maxLength={16}
                value={form.sidStar}
                onChange={(e) => setForm({ ...form, sidStar: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Holding Fix</span>
              <input
                type="text"
                maxLength={16}
                value={form.holdingFix}
                onChange={(e) => setForm({ ...form, holdingFix: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Requested / Cleared Level</span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={12}
                  placeholder="F380"
                  value={form.requestedLevel}
                  onChange={(e) => setForm({ ...form, requestedLevel: e.target.value.toUpperCase() })}
                  className="w-full px-2 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
                <input
                  type="text"
                  maxLength={12}
                  placeholder="Clr"
                  value={form.clearedLevel}
                  onChange={(e) => setForm({ ...form, clearedLevel: e.target.value.toUpperCase() })}
                  className="w-full px-2 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="font-semibold">ETD / ETA (UTC hhmm)</span>
              <input
                type="text"
                maxLength={4}
                placeholder="1430"
                value={form.estimatedTime}
                onChange={(e) => setForm({ ...form, estimatedTime: e.target.value.replace(/[^0-9]/g, '') })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Runway / Position</span>
              <div className="flex gap-1.5">
                <select
                  value={form.runway}
                  onChange={(e) => setForm({ ...form, runway: e.target.value })}
                  className="w-full px-2 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                >
                  {config.activeRunways.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <select
                  value={form.takeoffPosition}
                  onChange={(e) => setForm({ ...form, takeoffPosition: e.target.value })}
                  className="w-20 px-1.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                >
                  <option value="">—</option>
                  {config.takeoffPositions.map((pos) => (
                    <option key={pos} value={pos}>
                      {pos}
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <label className="space-y-1">
              <span className="font-semibold">Squawk (Tower 118.1 only)</span>
              <input
                type="text"
                maxLength={4}
                disabled={!isTower}
                placeholder={isTower ? '4512' : 'Tower only'}
                value={isTower || selectedPreset ? form.squawk : ''}
                onChange={(e) => setForm({ ...form, squawk: e.target.value.replace(/[^0-7]/g, '') })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
              />
            </label>

            <label className="space-y-1 sm:col-span-2">
              <span className="font-semibold">Route</span>
              <input
                type="text"
                maxLength={300}
                value={form.route}
                onChange={(e) => setForm({ ...form, route: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold">TAS / Endurance</span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={12}
                  value={form.tas}
                  onChange={(e) => setForm({ ...form, tas: e.target.value.toUpperCase() })}
                  className="w-full px-2 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
                <input
                  type="text"
                  maxLength={4}
                  placeholder="0415"
                  value={form.fuelEndurance}
                  onChange={(e) => setForm({ ...form, fuelEndurance: e.target.value.replace(/[^0-9]/g, '') })}
                  className="w-20 px-2 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
              </div>
            </label>

            <label className="space-y-1">
              <span className="font-semibold">POB / RVSM</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={form.pob}
                  onChange={(e) => setForm({ ...form, pob: Math.max(0, Math.min(999, parseInt(e.target.value, 10) || 0)) })}
                  className="w-full px-2 py-2 min-h-[38px] font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
                <label className="inline-flex items-center gap-1 shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.rvsm}
                    onChange={(e) => setForm({ ...form, rvsm: e.target.checked })}
                    className="accent-sky-700"
                  />
                  <span className="font-mono">W</span>
                </label>
              </div>
            </label>

            {form.kind === StripKind.LOCAL && (
              <label className="space-y-1 sm:col-span-4">
                <span className="font-semibold">Local Training Area / Circuit</span>
                <input
                  type="text"
                  maxLength={60}
                  placeholder="RWY 07L RIGHT HAND CIRCUIT"
                  value={form.localArea}
                  onChange={(e) => setForm({ ...form, localArea: e.target.value.toUpperCase() })}
                  className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
                />
              </label>
            )}

            <label className="space-y-1 sm:col-span-2">
              <span className="font-semibold">Parking Stand (optional)</span>
              <input
                type="text"
                maxLength={12}
                placeholder="e.g. B12"
                value={stand}
                onChange={(e) => setStand(e.target.value.toUpperCase())}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1 sm:col-span-2">
              <span className="font-semibold">Neighbouring FIR (External ACC)</span>
              <select
                value={externalFirCode}
                onChange={(e) => setExternalFirCode(e.target.value)}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              >
                <option value="">None / Domestic</option>
                {config.neighbourFirs.map((f) => (
                  <option key={f.id} value={f.icao ?? f.id.toUpperCase()}>
                    {f.name} ({f.icao ?? 'TBD'})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 sm:col-span-4">
              <span className="font-semibold">Remarks</span>
              <input
                type="text"
                maxLength={300}
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                className="w-full px-2.5 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[42px] text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 efs-focus"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || blockedBySupervisor}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md efs-focus"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? 'Creating…' : `Create ${previewStrip.callsign || 'Flight'} Card`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
