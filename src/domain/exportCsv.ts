import { AuditEvent } from './types';

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and escapes per RFC 4180.
 */
function escapeCsvCell(value: string | number | undefined | null): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function auditEventsToCsv(events: AuditEvent[]): string {
  const headers = [
    'timestampUtc',
    'action',
    'callsign',
    'stripId',
    'actorRole',
    'actorName',
    'fromState',
    'toState',
    'detail',
  ];
  const rows = [headers.join(',')];
  for (const ev of events) {
    rows.push(
      [
        ev.timestampUtc,
        ev.action,
        ev.callsign,
        ev.stripId,
        ev.actorRole,
        ev.actorName,
        ev.fromState,
        ev.toState,
        ev.detail,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return rows.join('\r\n');
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
