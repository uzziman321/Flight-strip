import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { auditEventsToCsv, downloadCsvFile } from '../domain/exportCsv';
import { formatClockFromIso } from '../domain/rules';
import { AuditEvent, SystemConfig } from '../domain/types';

interface AuditLogViewProps {
  events: AuditEvent[];
  config: SystemConfig;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ events, config }) => {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return events.filter((ev) => {
      if (actionFilter !== 'ALL' && ev.action !== actionFilter) return false;
      if (!q) return true;
      return (
        ev.callsign.toUpperCase().includes(q) ||
        ev.detail.toUpperCase().includes(q) ||
        ev.actorName.toUpperCase().includes(q) ||
        ev.action.toUpperCase().includes(q)
      );
    });
  }, [events, search, actionFilter]);

  const handleExport = () => {
    const csv = auditEventsToCsv(filtered);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(`HAAB_EFS_AuditLog_${stamp}.csv`, csv);
  };

  return (
    <section className="rounded-md border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
            Immutable Event Log ({filtered.length} entries)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Append-only log. Entries cannot be modified or deleted. Exported in UTC ISO format.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-semibold bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 rounded-md hover:opacity-90 disabled:opacity-50 efs-focus"
        >
          <Download className="w-4 h-4" />
          <span>Export CSV</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search callsign, controller, detail…"
            aria-label="Search audit log"
            className="w-full pl-9 pr-3 py-2 min-h-[40px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          aria-label="Filter by action type"
          className="px-3 py-2 min-h-[40px] text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md efs-focus"
        >
          <option value="ALL">All actions</option>
          <option value="EMERGENCY_ALERT">Emergency Alert (7500/7600/7700)</option>
          <option value="TRANSITION">Transition</option>
          <option value="HANDOVER_REQUEST">Handover Request</option>
          <option value="HANDOVER_ACCEPT">Handover Accept</option>
          <option value="HANDOVER_REJECT">Handover Reject</option>
          <option value="HANDOVER_CANCEL">Handover Cancel</option>
          <option value="HANDOVER_TIMEOUT">Handover Timeout</option>
          <option value="COORD_MSG_SENT">Doc 4444 Msg Sent</option>
          <option value="COORD_MSG_ACP">Doc 4444 ACP</option>
          <option value="COORD_MSG_REJ">Doc 4444 Rejected</option>
          <option value="COORD_MSG_CNL">Doc 4444 CNL</option>
          <option value="VOICE_FALLBACK">Voice Fallback</option>
          <option value="BAY_REORDER">Bay Reorder</option>
          <option value="TURNAROUND_LINK">Turnaround Link</option>
          <option value="CORRECT_LAST_STEP">Correction</option>
          <option value="MANUAL_OVERRIDE">Manual Override</option>
          <option value="SET_SQUAWK">Squawk</option>
          <option value="EDIT_FIELD">Field Edit</option>
          <option value="COORD_REQUEST">Coord Request</option>
          <option value="COORD_CONFIRM">Coord Confirm</option>
          <option value="COORD_REJECT">Coord Reject</option>
          <option value="REFUSED_ACTION">Refused / Conflict</option>
          <option value="CREATE">Card Created</option>
          <option value="IMPORT">Import</option>
          <option value="SEED">Seed</option>
          <option value="CONFIG_UPDATE">Config Update</option>
        </select>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <th className="py-2 pr-3 font-semibold">Time ({config.displayTimezone})</th>
              <th className="py-2 pr-3 font-semibold">Action</th>
              <th className="py-2 pr-3 font-semibold">Callsign</th>
              <th className="py-2 pr-3 font-semibold">Position</th>
              <th className="py-2 pr-3 font-semibold">User</th>
              <th className="py-2 pr-3 font-semibold">Transition</th>
              <th className="py-2 pr-3 font-semibold">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-slate-500 dark:text-slate-400">
                  No log events match the current filter.
                </td>
              </tr>
            ) : (
              filtered.map((ev) => {
                const isCritical = ev.action === 'EMERGENCY_ALERT' || ev.action === 'REFUSED_ACTION';
                const isWarn =
                  ev.action === 'HANDOVER_TIMEOUT' ||
                  ev.action === 'VOICE_FALLBACK' ||
                  ev.action === 'HANDOVER_REJECT' ||
                  ev.action === 'COORD_MSG_REJ';
                return (
                  <tr
                    key={ev.id}
                    className={`align-top ${
                      ev.action === 'EMERGENCY_ALERT'
                        ? 'bg-red-50 dark:bg-red-950/30'
                        : ev.action === 'HANDOVER_TIMEOUT'
                          ? 'bg-amber-50 dark:bg-amber-950/20'
                          : ''
                    }`}
                  >
                    <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap">
                      {formatClockFromIso(ev.timestampUtc, config.displayTimezone)}
                    </td>
                    <td
                      className={`py-2 pr-3 font-mono font-semibold whitespace-nowrap ${
                        isCritical
                          ? 'text-red-700 dark:text-red-400'
                          : isWarn
                            ? 'text-amber-700 dark:text-amber-400'
                            : ''
                      }`}
                    >
                      {ev.action}
                    </td>
                    <td className="py-2 pr-3 font-mono font-bold whitespace-nowrap">{ev.callsign || '—'}</td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">{ev.actorRole}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{ev.actorName}</td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">
                      {ev.fromState || ev.toState ? `${ev.fromState || '∅'} → ${ev.toState || '∅'}` : '—'}
                    </td>
                    <td className="py-2 pr-3 max-w-md break-words">{ev.detail}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
