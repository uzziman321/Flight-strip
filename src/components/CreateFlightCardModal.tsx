import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Layers, Plus, X } from 'lucide-react';
import {
  buildCustomFlightCard,
  CustomFlightCardInput,
  FICTITIOUS_ET_PRESETS,
  FictitiousFlightPreset,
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
      { value: DepartureState.HOLDING, label: 'Holding (Tower)' },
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
      { value: ArrivalState.HANDOVER_TO_TOWER, label: 'Handover to Tower (Approach)' },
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
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(FICTITIOUS_ET_PRESETS[0].key);
  const [form, setForm] = useState<CustomFlightCardInput>(() =>
    presetToInput(FICTITIOUS_ET_PRESETS[0], Date.now()),
  );
  const [stand, setStand] = useState('');
  const [externalFirCode, setExternalFirCode] = useState('');
  const [previewLayout, setPreviewLayout] = useState<StripLayoutMode>(layoutMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setPreviewLayout(layoutMode);
  }, [open, layoutMode]);

  const previewStrip = useMemo(() => {
    const built = buildCustomFlightCard(form, config, actorUid);
    return {
      ...built,
      id: `preview_${built.callsign || 'flt'}`,
      ...(stand.trim() ? { stand: stand.trim().toUpperCase() } : {}),
      ...(externalFirCode ? { externalFirCode } : {}),
      ...(form.kind === StripKind.LOCAL ? { isTraining: true } : {}),
    };
  }, [form, config, actorUid, stand, externalFirCode]);

  if (!open) return null;

  const isTower = activeRole === PositionRole.TOWER;
  const blockedBySupervisor = activeRole === PositionRole.SUPERVISOR && !isAdmin;

  const applyPreset = (preset: FictitiousFlightPreset) => {
    setSelectedPresetKey(preset.key);
    setForm(presetToInput(preset, Date.now()));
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

    const baseCard = buildCustomFlightCard(
      { ...form, squawk: isTower ? form.squawk : '' },
      config,
      actorUid,
    );
    const card: Strip = {
      ...baseCard,
      ...(stand.trim() ? { stand: stand.trim().toUpperCase() } : {}),
      ...(externalFirCode ? { externalFirCode } : {}),
      ...(form.kind === StripKind.LOCAL ? { isTraining: true } : {}),
    };

    if (card.squawk) {
      const sqCheck = validateSquawk(card.squawk, card.id, existingStrips, config);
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
      const res = await onCreateCards([card], 'MANUAL_CREATE');
      if (!res.ok) {
        setError(res.error || 'Could not create flight card.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAllPresets = async () => {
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
    const baseMs = Date.now();
    const cards = FICTITIOUS_ET_PRESETS.filter((p) => !existingOpenCallsigns.has(p.callsign)).map((p) => {
      const input = presetToInput(p, baseMs);
      const safeSquawk =
        isTower && input.squawk && !existingOpenSquawks.has(input.squawk) ? input.squawk : '';
      return buildCustomFlightCard({ ...input, squawk: safeSquawk }, config, actorUid);
    });
    if (cards.length === 0) {
      setError('All 8 fictitious ETH9001–ETH9008 flight cards are already open on the board.');
      return;
    }
    setSaving(true);
    try {
      const res = await onCreateCards(cards, 'FICTITIOUS_ET_SET');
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
              Choose a fictitious <span className="font-mono font-semibold">ETH9001–ETH9008</span> flight preset or customize fields below to create a live flight progress strip card.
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
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Fictitious Ethiopian Airlines Presets
              </span>
              <button
                type="button"
                disabled={saving || blockedBySupervisor}
                onClick={handleCreateAllPresets}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold border border-sky-600 text-sky-700 dark:text-sky-300 dark:border-sky-500 rounded-md hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:opacity-50 efs-focus"
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Create All 8 Cards on Board</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FICTITIOUS_ET_PRESETS.map((p) => {
                const active = selectedPresetKey === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className={`px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded border transition-colors efs-focus ${
                      active
                        ? 'bg-sky-700 text-white border-sky-700'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-sky-500'
                    }`}
                  >
                    {p.callsign} ({p.kind === 'D' ? `→${p.ades}` : p.kind === 'A' ? `${p.adep}→` : 'LOC'})
                  </button>
                );
              })}
            </div>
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
                <option value={StripKind.OVERFLIGHT}>Overflight (Violet)</option>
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
                value={isTower ? form.squawk : ''}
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
