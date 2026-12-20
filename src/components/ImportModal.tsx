import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, ArrowRight, Upload, X } from 'lucide-react';
import {
  AdvisoryImportScope,
  defaultImportAdapter,
  ExtendedImportPreview,
  ImportFormat,
} from '../domain/importAdapter';
import { DisplayTimezone, PositionRole, Strip, SystemConfig } from '../domain/types';

interface ImportModalProps {
  open: boolean;
  config: SystemConfig;
  actorUid: string;
  activeRole: PositionRole;
  isAdmin?: boolean;
  existingStrips?: Strip[];
  onClose: () => void;
  onCommitImport: (strips: Strip[]) => Promise<{ ok: boolean; error?: string; skipped?: number }>;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  config,
  actorUid,
  activeRole,
  isAdmin = false,
  existingStrips = [],
  onClose,
  onCommitImport,
}) => {
  const [format, setFormat] = useState<ImportFormat>('advisory_tsv');
  const [raw, setRaw] = useState('');
  const [advisoryScope, setAdvisoryScope] = useState<AdvisoryImportScope>('both');
  const [inputTimezone, setInputTimezone] = useState<DisplayTimezone>('UTC');
  const [callsignPrefix, setCallsignPrefix] = useState('ETH');
  const [excludeUnknownAirports, setExcludeUnknownAirports] = useState(true);
  const [showExcludedDetails, setShowExcludedDetails] = useState(false);
  const [preview, setPreview] = useState<ExtendedImportPreview | null>(null);
  const [committing, setCommitting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [workbookRef, setWorkbookRef] = useState<XLSX.WorkBook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [fileLabel, setFileLabel] = useState('');

  if (!open) return null;

  const isSupervisor = activeRole === PositionRole.SUPERVISOR;
  const blockedBySupervisor = isSupervisor && !isAdmin;

  const parseNow = (
    content: string,
    fmt: ImportFormat,
    overrides?: {
      scope?: AdvisoryImportScope;
      tz?: DisplayTimezone;
      prefix?: string;
      excludeUnknown?: boolean;
    },
  ) =>
    defaultImportAdapter.parse(content, fmt, config, actorUid, {
      defaultCallsignPrefix: overrides?.prefix ?? callsignPrefix,
      inputTimezone: overrides?.tz ?? inputTimezone,
      advisoryScope: overrides?.scope ?? advisoryScope,
      excludeUnknownAirports: overrides?.excludeUnknown ?? excludeUnknownAirports,
    });

  const loadSheetFromWorkbook = (wb: XLSX.WorkBook, sheetName: string) => {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) return;
    // raw: false preserves formatted Excel text (e.g. "16:30", "0250", "21 Dec")
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const tsv = rows
      .filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== ''))
      .map((r) => r.map((cell) => String(cell ?? '').replace(/[\t\r\n]+/g, ' ').trim()).join('\t'))
      .join('\n');
    setRaw(tsv);
    setFormat('auto');
    setSelectedSheet(sheetName);
    setPreview(parseNow(tsv, 'auto'));
  };

  const handleValidate = () => {
    setUploadError(null);
    setPreview(parseNow(raw, format));
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setFileLabel(file.name);
    const lower = file.name.toLowerCase();

    try {
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array', cellText: true, cellDates: false });
        if (wb.SheetNames.length === 0) {
          setUploadError('The Excel workbook contains no sheets.');
          return;
        }
        setWorkbookRef(wb);
        setSheetNames(wb.SheetNames);
        loadSheetFromWorkbook(wb, wb.SheetNames[0]);
      } else {
        setWorkbookRef(null);
        setSheetNames([]);
        const content = await file.text();
        const detected: ImportFormat = lower.endsWith('.json') ? 'json' : 'auto';
        setFormat(detected);
        setRaw(content);
        setPreview(parseNow(content, detected));
      }
    } catch (err) {
      setUploadError(
        `Could not read "${file.name}": ${err instanceof Error ? err.message : 'Unsupported file format'}`,
      );
    } finally {
      // Allow re-selecting the exact same file after fixing it
      e.target.value = '';
    }
  };

  const handleCommit = async () => {
    setUploadError(null);
    if (blockedBySupervisor) {
      setUploadError('Supervisor is read-only. Switch to Delivery, Ground, Tower, or Approach before importing.');
      return;
    }
    const result = preview ?? parseNow(raw, format);
    if (!preview) setPreview(result);
    if (result.strips.length === 0) {
      setUploadError('No valid strips found to import. Fix the validation errors above and try again.');
      return;
    }
    const existingKeys = new Set(
      existingStrips
        .filter((s) => s.owner !== 'CLOSED')
        .map((s) => `${s.callsign}|${s.kind}|${s.estimatedTime}`),
    );
    const deduped = result.strips.filter((s) => !existingKeys.has(`${s.callsign}|${s.kind}|${s.estimatedTime}`));
    if (deduped.length === 0) {
      setUploadError('All previewed flights already exist as open strips on the board.');
      return;
    }
    setCommitting(true);
    try {
      const outcome = await onCommitImport(deduped);
      if (!outcome.ok) {
        setUploadError(outcome.error || 'Import failed on the server.');
        return;
      }
      setPreview(null);
      setUploadError(null);
      onClose();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unexpected import error.');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
      role="dialog"
      aria-modal="true"
      aria-label="Import flights"
    >
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-bold">
              Import Flight List (Excel / CSV / TSV / JSON)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload an Excel file (<code className="font-mono">.xlsx / .xls</code>) or paste rows copied from Excel (with or without headers). All IATA airport and aircraft codes convert to ICAO before creating strips.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="p-2 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 efs-focus min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isSupervisor && (
            <div className="flex items-center gap-2 p-3 rounded-md border border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {blockedBySupervisor
                  ? 'Supervisor is read-only. You can preview conversions here, but switch to Delivery, Ground, Tower, or Approach to save strips.'
                  : 'Prototype admin mode: you can import from Supervisor, or switch to Delivery, Ground, Tower, or Approach for normal shadow-mode testing.'}
              </span>
            </div>
          )}

          {uploadError && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-md border border-red-400 bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200 text-xs font-medium"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-800">
              {(
                [
                  ['advisory_tsv', 'ET Advisory (Excel/TSV)'],
                  ['csv', 'Standard CSV'],
                  ['json', 'JSON'],
                ] as const
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setFormat(fmt);
                    setPreview(null);
                    setUploadError(null);
                    setWorkbookRef(null);
                    setSheetNames([]);
                    setFileLabel('');
                  }}
                  className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded efs-focus whitespace-nowrap ${
                    format === fmt
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-2 px-3 py-2 min-h-[38px] text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 rounded-md cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
              <Upload className="w-4 h-4" />
              <span>{fileLabel ? `File: ${fileLabel}` : 'Upload .xlsx / .xls / .csv / .tsv / .json'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.tsv,.txt,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/tab-separated-values,application/json"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>

          {workbookRef && sheetNames.length > 1 && (
            <label className="flex items-center gap-2 text-xs">
              <span className="font-semibold">Excel Sheet:</span>
              <select
                value={selectedSheet}
                onChange={(e) => loadSheetFromWorkbook(workbookRef, e.target.value)}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded efs-focus"
              >
                {sheetNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Conversion options */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Turnaround Rows Import Scope
              </span>
              <select
                value={advisoryScope}
                onChange={(e) => {
                  const next = e.target.value as AdvisoryImportScope;
                  setAdvisoryScope(next);
                  if (preview) setPreview(parseNow(raw, format, { scope: next }));
                }}
                className="w-full px-2.5 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              >
                <option value="both">Both Arrivals &amp; Departures</option>
                <option value="arrivals">Arrivals only (PFLT / FROM→TO)</option>
                <option value="departures">Departures only (FLT / ORIG→DEST)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Default Airline Prefix (bare numbers)
              </span>
              <input
                type="text"
                maxLength={4}
                value={callsignPrefix}
                onChange={(e) => {
                  const next = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
                  setCallsignPrefix(next);
                  if (preview) setPreview(parseNow(raw, format, { prefix: next }));
                }}
                className="w-full px-2.5 py-2 min-h-[38px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              />
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Times in Input File
              </span>
              <select
                value={inputTimezone}
                onChange={(e) => {
                  const next = e.target.value as DisplayTimezone;
                  setInputTimezone(next);
                  if (preview) setPreview(parseNow(raw, format, { tz: next }));
                }}
                className="w-full px-2.5 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
              >
                <option value="UTC">Already UTC (hhmmZ)</option>
                <option value="EAT">Addis Local EAT (UTC+3 → convert to UTC)</option>
              </select>
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={excludeUnknownAirports}
              onChange={(e) => {
                const next = e.target.checked;
                setExcludeUnknownAirports(next);
                if (preview) setPreview(parseNow(raw, format, { excludeUnknown: next }));
              }}
              className="rounded border-slate-400 text-sky-700 focus:ring-sky-600"
            />
            <span>
              Automatically exclude rows with invalid data or unknown airport codes (recommended)
            </span>
          </label>

          <textarea
            rows={9}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setFormat('auto');
              setPreview(null);
              setUploadError(null);
            }}
            aria-label="Flight data input"
            placeholder="Paste copied Excel rows (with or without headers) or CSV/JSON here…"
            className="w-full p-3 font-mono text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus whitespace-pre overflow-x-auto"
          />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleValidate}
              className="px-4 py-2 min-h-[42px] text-sm font-semibold bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 rounded-md hover:opacity-90 efs-focus"
            >
              Convert IATA → ICAO &amp; Preview
            </button>
            <button
              type="button"
              disabled={committing || blockedBySupervisor || (preview !== null && preview.strips.length === 0)}
              onClick={handleCommit}
              className="px-4 py-2 min-h-[42px] text-sm font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md efs-focus"
            >
              {committing
                ? 'Importing…'
                : preview
                  ? `Create ${preview.strips.length} Strip(s)`
                  : 'Create Strip(s)'}
            </button>
          </div>

          {preview && (
            <div className="space-y-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-slate-600 dark:text-slate-400">
                <span>
                  Detected format:{' '}
                  <strong className="text-slate-900 dark:text-slate-100 uppercase">{preview.detectedFormat}</strong>
                </span>
                <span>·</span>
                <span>
                  Strips ready:{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">{preview.strips.length}</strong>
                </span>
                {preview.excludedRows.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      Excluded bad rows: {preview.excludedRows.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowExcludedDetails((v) => !v)}
                      className="underline text-sky-700 dark:text-sky-400 font-sans ml-1 efs-focus"
                    >
                      {showExcludedDetails ? 'Hide' : 'Show'}
                    </button>
                  </>
                )}
                {preview.unknownAirportCodes.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      Unknown airport codes: {preview.unknownAirportCodes.join(', ')}
                    </span>
                  </>
                )}
              </div>

              {showExcludedDetails && preview.excludedRows.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Excluded Bad / Skipped Rows ({preview.excludedRows.length})
                  </h3>
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-xs max-h-36 overflow-y-auto bg-slate-50 dark:bg-slate-950/60">
                    {preview.excludedRows.map((row, i) => (
                      <li key={i} className="px-3 py-1.5 flex items-start gap-2 font-mono">
                        <span className="text-slate-500 shrink-0">L{row.line}</span>
                        <span className="font-bold shrink-0">{row.callsign}</span>
                        <span className="font-sans text-slate-700 dark:text-slate-300">{row.reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.errors.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Validation Notices ({preview.errors.length})
                  </h3>
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-xs max-h-40 overflow-y-auto">
                    {preview.errors.map((err, i) => (
                      <li key={i} className="px-3 py-2 flex items-start gap-2">
                        <span
                          className={`font-mono font-bold shrink-0 ${
                            err.severity === 'error'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          L{err.line} {err.severity.toUpperCase()}
                        </span>
                        <span>{err.message}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.strips.length > 0 && (
                <div className="overflow-x-auto">
                  <h3 className="text-xs font-bold mb-2">
                    IATA → ICAO Conversion Preview ({preview.strips.length} strips ready)
                  </h3>
                  <table className="w-full text-left text-xs border-collapse font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 pr-3">Callsign</th>
                        <th className="py-1.5 pr-3">Kind</th>
                        <th className="py-1.5 pr-3">ADEP (IATA → ICAO)</th>
                        <th className="py-1.5 pr-3">ADES (IATA → ICAO)</th>
                        <th className="py-1.5 pr-3">EQ → Type</th>
                        <th className="py-1.5 pr-3">UTC</th>
                        <th className="py-1.5 pr-3">Side</th>
                        <th className="py-1.5 pr-3">Remarks / Reg</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {preview.strips.map((s, idx) => {
                        const conv = preview.conversions[idx];
                        return (
                          <tr key={s.id}>
                            <td className="py-1.5 pr-3 font-bold">{s.callsign}</td>
                            <td className="py-1.5 pr-3">{s.kind === 'A' ? 'ARR' : s.kind === 'D' ? 'DEP' : 'LOC'}</td>
                            <td className={`py-1.5 pr-3 ${s.adepUnknown ? 'text-amber-700 dark:text-amber-400 font-bold' : ''}`}>
                              {conv && conv.adepRaw !== s.adep ? (
                                <span className="inline-flex items-center gap-1">
                                  <span className="opacity-70">{conv.adepRaw}</span>
                                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                                  <span>{s.adep}</span>
                                </span>
                              ) : (
                                `${s.adep}${s.adepUnknown ? ' (?)' : ''}`
                              )}
                            </td>
                            <td className={`py-1.5 pr-3 ${s.adesUnknown ? 'text-amber-700 dark:text-amber-400 font-bold' : ''}`}>
                              {conv && conv.adesRaw !== s.ades ? (
                                <span className="inline-flex items-center gap-1">
                                  <span className="opacity-70">{conv.adesRaw}</span>
                                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                                  <span>{s.ades}</span>
                                </span>
                              ) : (
                                `${s.ades}${s.adesUnknown ? ' (?)' : ''}`
                              )}
                            </td>
                            <td className={`py-1.5 pr-3 ${conv?.eqUnknown ? 'text-amber-700 dark:text-amber-400 font-bold' : ''}`}>
                              {conv && conv.eqRaw !== s.aircraftType ? `${conv.eqRaw} → ${s.aircraftType}` : s.aircraftType}
                            </td>
                            <td className="py-1.5 pr-3">{s.estimatedTime ? `${s.estimatedTime}Z` : '—'}</td>
                            <td className="py-1.5 pr-3">{s.side || '—'}</td>
                            <td className="py-1.5 pr-3 font-sans text-[11px] opacity-85 max-w-[220px] truncate">
                              {s.remarks || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
