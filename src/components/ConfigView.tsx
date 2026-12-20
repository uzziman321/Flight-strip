import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import {
  ColourScheme,
  DisplayTimezone,
  NeighbourFirConfig,
  SsrAllotmentRange,
  SystemConfig,
} from '../domain/types';

interface ConfigViewProps {
  config: SystemConfig;
  isAdmin: boolean;
  onSaveGlobalConfig: (next: SystemConfig) => Promise<void>;
  onApplyLocalPreferences: (prefs: { colourScheme: ColourScheme; displayTimezone: DisplayTimezone }) => void;
}

export const ConfigView: React.FC<ConfigViewProps> = ({
  config,
  isAdmin,
  onSaveGlobalConfig,
  onApplyLocalPreferences,
}) => {
  const [draft, setDraft] = useState<SystemConfig>(config);
  const [thresholdText, setThresholdText] = useState(String(config.rackWarningThreshold));
  const [activeRwyText, setActiveRwyText] = useState(config.activeRunways.join(', '));
  const [closedRwyText, setClosedRwyText] = useState(config.closedRunways.join(', '));
  const [westSids, setWestSids] = useState(config.westEastRules.westSids.join(', '));
  const [eastSids, setEastSids] = useState(config.westEastRules.eastSids.join(', '));
  const [westStars, setWestStars] = useState(config.westEastRules.westStars.join(', '));
  const [eastStars, setEastStars] = useState(config.westEastRules.eastStars.join(', '));
  const [westTokens, setWestTokens] = useState(config.westEastRules.westRouteTokens.join(', '));
  const [eastTokens, setEastTokens] = useState(config.westEastRules.eastRouteTokens.join(', '));
  const [ssrError, setSsrError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(config);
    setThresholdText(String(config.rackWarningThreshold));
    setActiveRwyText(config.activeRunways.join(', '));
    setClosedRwyText(config.closedRunways.join(', '));
    setWestSids(config.westEastRules.westSids.join(', '));
    setEastSids(config.westEastRules.eastSids.join(', '));
    setWestStars(config.westEastRules.westStars.join(', '));
    setEastStars(config.westEastRules.eastStars.join(', '));
    setWestTokens(config.westEastRules.westRouteTokens.join(', '));
    setEastTokens(config.westEastRules.eastRouteTokens.join(', '));
    setSsrError(null);
  }, [config]);

  const splitList = (val: string) =>
    Array.from(
      new Set(
        val
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      ),
    );

  const handleAddSsrRange = () => {
    setDraft((prev) => ({
      ...prev,
      ssrAllotments: [
        ...prev.ssrAllotments,
        { start: '', end: '', label: '', scope: 'UNIT' },
      ],
    }));
  };

  const handleUpdateSsrRange = (idx: number, patch: Partial<SsrAllotmentRange>) => {
    setDraft((prev) => ({
      ...prev,
      ssrAllotments: prev.ssrAllotments.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    }));
  };

  const handleRemoveSsrRange = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      ssrAllotments: prev.ssrAllotments.filter((_, i) => i !== idx),
    }));
  };

  const handleUpdateFir = (idx: number, patch: Partial<NeighbourFirConfig>) => {
    setDraft((prev) => ({
      ...prev,
      neighbourFirs: prev.neighbourFirs.map((f, i) => (i === idx ? { ...f, ...patch } : f)),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSsrError(null);

    for (const r of draft.ssrAllotments) {
      if (!/^[0-7]{4}$/.test(r.start) || !/^[0-7]{4}$/.test(r.end)) {
        setSsrError('All SSR allotment start/end values must be 4 octal digits (0–7).');
        return;
      }
      if (parseInt(r.start, 8) > parseInt(r.end, 8)) {
        setSsrError(`SSR range ${r.start}–${r.end} is inverted (start must be <= end).`);
        return;
      }
    }

    const parsedThreshold = Math.max(1, Math.min(50, parseInt(thresholdText, 10) || 12));
    setSaving(true);
    try {
      await onSaveGlobalConfig({
        ...draft,
        rackWarningThreshold: parsedThreshold,
        activeRunways: splitList(activeRwyText),
        closedRunways: splitList(closedRwyText),
        westEastRules: {
          ...draft.westEastRules,
          westSids: splitList(westSids),
          eastSids: splitList(eastSids),
          westStars: splitList(westStars),
          eastStars: splitList(eastStars),
          westRouteTokens: splitList(westTokens),
          eastRouteTokens: splitList(eastTokens),
        },
        handoverConfig: {
          ...draft.handoverConfig,
          sameUnitTimeoutSec: Math.max(15, Math.min(3600, Number(draft.handoverConfig.sameUnitTimeoutSec) || 60)),
          approachAreaTimeoutSec: Math.max(15, Math.min(3600, Number(draft.handoverConfig.approachAreaTimeoutSec) || 120)),
          externalAccTimeoutSec: Math.max(30, Math.min(3600, Number(draft.handoverConfig.externalAccTimeoutSec) || 300)),
          cplLeadTimeMinutes: Math.max(5, Math.min(120, Number(draft.handoverConfig.cplLeadTimeMinutes) || 20)),
        },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Workstation View Preferences */}
      <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div>
          <h2 className="font-display text-sm font-bold">Workstation Display Preferences</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Switching colour scheme changes strip paper colours only — flight data is never altered. All times are stored in UTC.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <span className="text-xs font-semibold">Colour Scheme</span>
            <div className="flex items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onApplyLocalPreferences({ colourScheme: 'unit_deck', displayTimezone: config.displayTimezone })}
                className={`flex-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded efs-focus ${
                  config.colourScheme === 'unit_deck'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unit deck (Y / G / R / V)
              </button>
              <button
                type="button"
                onClick={() => onApplyLocalPreferences({ colourScheme: 'briefing', displayTimezone: config.displayTimezone })}
                className={`flex-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded efs-focus ${
                  config.colourScheme === 'briefing'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Briefing (B=W / Y=E / R=L / V=O)
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-semibold">Display & Input Timezone</span>
            <div className="flex items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onApplyLocalPreferences({ colourScheme: config.colourScheme, displayTimezone: 'UTC' })}
                className={`flex-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded efs-focus ${
                  config.displayTimezone === 'UTC'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                UTC (hhmmZ)
              </button>
              <button
                type="button"
                onClick={() => onApplyLocalPreferences({ colourScheme: config.colourScheme, displayTimezone: 'EAT' })}
                className={`flex-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded efs-focus ${
                  config.displayTimezone === 'EAT'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Addis Local (UTC+3)
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Global Unit Configuration */}
      <form onSubmit={handleSave} className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-6">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-bold">HAAB Unit Configuration, ICAO Guards & Local Agreements</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isAdmin
                ? 'Administrator access verified. Changes are enforced globally across all positions.'
                : 'Read-only for non-admin accounts. Server rules enforce administrator permission for global changes.'}
            </p>
          </div>
        </div>

        {/* Frequencies */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold">Unit Frequencies (MHz / local agreement required for Approach, Area & External)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {(
              [
                ['delivery', 'Delivery Freq'],
                ['ground', 'Ground Freq'],
                ['tower', 'Tower Freq'],
                ['approach', 'Approach Freq (local agreement required)'],
                ['area', 'Area / Addis ACC Freq (local agreement required)'],
                ['externalAcc', 'External ACC Coord Label'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="space-y-1">
                <span className="text-xs font-semibold">{label}</span>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={draft.frequencies[key]}
                  onChange={(e) => setDraft({ ...draft, frequencies: { ...draft.frequencies, [key]: e.target.value } })}
                  className="w-full px-3 py-2 min-h-[40px] font-mono text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
                />
              </label>
            ))}
          </div>
        </div>

        {/* Runways & QNH */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1">
            <span className="text-xs font-semibold">Current QNH (hPa)</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={draft.currentQnh}
              onChange={(e) => setDraft({ ...draft, currentQnh: e.target.value })}
              className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">Rack Overload Warning Limit</span>
            <input
              type="number"
              min={1}
              max={50}
              disabled={!isAdmin}
              value={thresholdText}
              onChange={(e) => setThresholdText(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">Active Runways (comma-separated)</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={activeRwyText}
              onChange={(e) => setActiveRwyText(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">Closed Runways (comma-separated)</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={closedRwyText}
              onChange={(e) => setClosedRwyText(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
        </div>

        {/* Handover & Link Settings */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div>
            <h3 className="text-xs font-bold">
              Two-Step Handover, Lead Time & Degraded Mode (temporary placeholders pending operational validation)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Timeouts escalate to the Supervisor and NEVER auto-accept. Local agreement required before operational use.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold">Same-unit Timeout (s)</span>
              <input
                type="number"
                min={15}
                max={3600}
                disabled={!isAdmin}
                value={draft.handoverConfig.sameUnitTimeoutSec}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    handoverConfig: { ...draft.handoverConfig, sameUnitTimeoutSec: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Approach/Area Timeout (s)</span>
              <input
                type="number"
                min={15}
                max={3600}
                disabled={!isAdmin}
                value={draft.handoverConfig.approachAreaTimeoutSec}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    handoverConfig: { ...draft.handoverConfig, approachAreaTimeoutSec: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">External ACC Timeout (s)</span>
              <input
                type="number"
                min={30}
                max={3600}
                disabled={!isAdmin}
                value={draft.handoverConfig.externalAccTimeoutSec}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    handoverConfig: { ...draft.handoverConfig, externalAccTimeoutSec: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">CPL/EST Lead Time (min)</span>
              <input
                type="number"
                min={5}
                max={120}
                disabled={!isAdmin}
                value={draft.handoverConfig.cplLeadTimeMinutes}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    handoverConfig: { ...draft.handoverConfig, cplLeadTimeMinutes: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-6 text-xs pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={draft.handoverConfig.sameUnitAutoAccept}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    handoverConfig: { ...draft.handoverConfig, sameUnitAutoAccept: e.target.checked },
                  })
                }
                className="w-4 h-4 accent-sky-700"
              />
              <span>Auto-accept same-unit transfers (DELIVERY / GROUND / TOWER only)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={draft.handoverConfig.degradedMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    handoverConfig: { ...draft.handoverConfig, degradedMode: e.target.checked },
                  })
                }
                className="w-4 h-4 accent-red-700"
              />
              <span className="font-semibold text-red-800 dark:text-red-300">
                Degraded Mode (coordination link failed — manual voice coordination)
              </span>
            </label>
          </div>
        </div>

        {/* SSR Allotment Ranges (empty by default, local agreement required) */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold">
                AFI / ECAA SSR Octal Code Allotment Ranges (local agreement required)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Leave empty to warn without blocking. Emergency codes 7500, 7600, and 7700 are always allowed. Supply HAAB / Addis Ababa ACC values from official AFI SSR records.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={handleAddSsrRange}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-sky-600 text-sky-700 dark:text-sky-300 rounded hover:bg-sky-50 dark:hover:bg-sky-950/40 efs-focus"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Block
              </button>
            )}
          </div>
          {ssrError && (
            <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">
              {ssrError}
            </p>
          )}
          {draft.ssrAllotments.length === 0 ? (
            <p className="text-xs italic text-slate-500 dark:text-slate-400 py-2">
              No SSR allotment ranges configured (local agreement required — system warns on assignment without blocking).
            </p>
          ) : (
            <div className="space-y-2">
              {draft.ssrAllotments.map((range, idx) => (
                <div key={idx} className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-center text-xs">
                  <input
                    type="text"
                    maxLength={4}
                    disabled={!isAdmin}
                    value={range.start}
                    onChange={(e) => handleUpdateSsrRange(idx, { start: e.target.value.replace(/[^0-7]/g, '').slice(0, 4) })}
                    placeholder="Start (e.g. 4100)"
                    className="px-2.5 py-1.5 font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                  />
                  <input
                    type="text"
                    maxLength={4}
                    disabled={!isAdmin}
                    value={range.end}
                    onChange={(e) => handleUpdateSsrRange(idx, { end: e.target.value.replace(/[^0-7]/g, '').slice(0, 4) })}
                    placeholder="End (e.g. 4777)"
                    className="px-2.5 py-1.5 font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                  />
                  <select
                    disabled={!isAdmin}
                    value={range.scope}
                    onChange={(e) => handleUpdateSsrRange(idx, { scope: e.target.value as 'UNIT' | 'DOMESTIC' })}
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                  >
                    <option value="UNIT">UNIT</option>
                    <option value="DOMESTIC">DOMESTIC</option>
                  </select>
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={range.label}
                    onChange={(e) => handleUpdateSsrRange(idx, { label: e.target.value })}
                    placeholder="Label"
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                  />
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSsrRange(idx)}
                      aria-label="Remove SSR range"
                      className="inline-flex items-center justify-center p-1.5 text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 rounded efs-focus"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Neighbouring FIRs Table */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div>
            <h3 className="text-xs font-bold">
              Neighbouring FIRs — Transfer Agreements (local agreement required)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Note: <strong>Djibouti (HDAM)</strong> is inside the Addis Ababa FIR and is treated as a destination/departure aerodrome, NOT an external ACC. Blank values default to null pending signed Letters of Agreement.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 pr-2 font-semibold">FIR</th>
                  <th className="py-1.5 pr-2 font-semibold">ICAO</th>
                  <th className="py-1.5 pr-2 font-semibold">Transfer Point</th>
                  <th className="py-1.5 pr-2 font-semibold">Transfer Level</th>
                  <th className="py-1.5 pr-2 font-semibold">Offset (min)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {draft.neighbourFirs.map((fir, idx) => (
                  <tr key={fir.id} className="align-top">
                    <td className="py-2 pr-2">
                      <div className="font-semibold">{fir.name}</div>
                      <div className="text-[11px] text-slate-500">{fir.note}</div>
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      <input
                        type="text"
                        maxLength={4}
                        disabled={!isAdmin}
                        value={fir.icao ?? ''}
                        placeholder="TBD"
                        onChange={(e) => handleUpdateFir(idx, { icao: e.target.value.trim().toUpperCase() || null })}
                        className="w-16 px-2 py-1 font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={fir.transferPoint ?? ''}
                        placeholder="local agreement required"
                        onChange={(e) => handleUpdateFir(idx, { transferPoint: e.target.value.trim().toUpperCase() || null })}
                        className="w-36 px-2 py-1 font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={fir.transferLevel ?? ''}
                        placeholder="local agreement required"
                        onChange={(e) => handleUpdateFir(idx, { transferLevel: e.target.value.trim().toUpperCase() || null })}
                        className="w-32 px-2 py-1 font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      />
                    </td>
                    <td className="py-2">
                      <input
                        type="number"
                        disabled={!isAdmin}
                        value={fir.transferTimeOffsetMin ?? ''}
                        placeholder="null"
                        onChange={(e) =>
                          handleUpdateFir(idx, {
                            transferTimeOffsetMin: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="w-20 px-2 py-1 font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* West / East Briefing Rules */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="space-y-1">
            <span className="text-xs font-semibold">West SID Prefixes (Briefing scheme)</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={westSids}
              onChange={(e) => setWestSids(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">East SID Prefixes (Briefing scheme)</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={eastSids}
              onChange={(e) => setEastSids(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">West STAR Prefixes</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={westStars}
              onChange={(e) => setWestStars(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">East STAR Prefixes</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={eastStars}
              onChange={(e) => setEastStars(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">West Route / ICAO Tokens</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={westTokens}
              onChange={(e) => setWestTokens(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">East Route / ICAO Tokens</span>
            <input
              type="text"
              disabled={!isAdmin}
              value={eastTokens}
              onChange={(e) => setEastTokens(e.target.value)}
              className="w-full px-3 py-2 min-h-[40px] font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold">Fallback Side (when unmatched)</span>
            <select
              disabled={!isAdmin}
              value={draft.westEastRules.defaultSide}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  westEastRules: { ...draft.westEastRules, defaultSide: e.target.value as 'W' | 'E' },
                })
              }
              className="w-full px-3 py-2 min-h-[40px] text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md disabled:opacity-60 efs-focus"
            >
              <option value="E">East (E)</option>
              <option value="W">West (W)</option>
            </select>
          </label>
        </div>

        {/* Business Rule Guards */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <h3 className="text-xs font-bold">Business Rule Guards</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-sm">
            {(
              [
                ['requireLevelAndRunwayForCleared', 'Require level and runway for CLEARED'],
                ['requireSidForCleared', 'Require SID for CLEARED (local agreement required)'],
                ['requireSquawkForLineUp', 'Require valid squawk for LINE-UP'],
                ['requireApproachConfirmForAirborne', 'Require Approach level confirmation for AIRBORNE'],
                ['requireRunwayForClearedToLand', 'Require runway for CLEARED TO LAND'],
                ['requireClearRunwayForLanding', 'Require clear runway for CLEARED TO LAND'],
                ['enforceUniqueSquawk', 'Reject duplicate squawks among open strips'],
                ['rejectClosedRunways', 'Reject closed runways (07R / 25L)'],
                ['allowPreviousOwnerCorrection', 'Allow previous owner to correct last step'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={draft.rules[key]}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      rules: { ...draft.rules, [key]: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-sky-700"
                />
                <span className="text-xs">{label}</span>
              </label>
            ))}
          </div>
        </div>

        {isAdmin && (
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md efs-focus"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving…' : 'Save Global Configuration'}</span>
          </button>
        )}
      </form>
    </div>
  );
};
