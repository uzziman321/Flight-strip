import { resolveAircraftType, resolveAirportCode } from './airportCodes';
import {
  convertInputTimeToUtcHhmm,
  getOwnerForState,
  resolveWestEast,
  sanitizeStripForWrite,
} from './rules';
import {
  ArrivalState,
  DepartureState,
  DisplayTimezone,
  ImportLineError,
  ImportPreviewResult,
  LocalState,
  OverflightState,
  Strip,
  StripKind,
  StripState,
  SystemConfig,
} from './types';

export type ImportFormat = 'auto' | 'advisory_tsv' | 'csv' | 'json';
export type AdvisoryImportScope = 'both' | 'arrivals' | 'departures';

export interface ImportOptions {
  /** Prefix applied when flight numbers are bare digits like "365" or "100" */
  defaultCallsignPrefix?: string;
  /** Timezone of times inside the imported file (converted to canonical UTC hhmm) */
  inputTimezone?: DisplayTimezone;
  /** For turnaround advisory lists (1 row = Arrival + Departure), select which sides to import */
  advisoryScope?: AdvisoryImportScope;
  /** When true, rows containing unknown airport codes are automatically excluded from strips */
  excludeUnknownAirports?: boolean;
}

export interface ExcludedImportRow {
  line: number;
  callsign: string;
  reason: string;
}

export interface ExtendedImportPreview extends ImportPreviewResult {
  detectedFormat: 'advisory' | 'csv' | 'json';
  excludedRows: ExcludedImportRow[];
  conversions: Array<{
    callsign: string;
    kind: StripKind;
    adepRaw: string;
    adepIcao: string;
    adepUnknown: boolean;
    adesRaw: string;
    adesIcao: string;
    adesUnknown: boolean;
    eqRaw: string;
    eqIcao: string;
    eqUnknown: boolean;
  }>;
}

/**
 * Replaceable adapter interface for ingesting flights from external FDP / LIDO feeds.
 * Implementations can swap between CSV/JSON/Excel-TSV manual import today and live AFTN/LIDO/FDP APIs later.
 */
export interface FlightDataFeedAdapter {
  readonly id: string;
  readonly label: string;
  parse(
    raw: string,
    format: ImportFormat,
    config: SystemConfig,
    actorUid: string,
    options?: ImportOptions,
  ): ExtendedImportPreview;
}

function detectDelimiter(headerLine: string): '\t' | ',' | ';' {
  const tabs = (headerLine.match(/\t/g) || []).length;
  const commas = (headerLine.match(/,/g) || []).length;
  const semis = (headerLine.match(/;/g) || []).length;
  if (tabs >= commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas && semis > 0) return ';';
  return ',';
}

/**
 * Splits delimited text into record lines while keeping newlines inside double-quoted cells intact.
 */
function splitDelimitedRecords(raw: string): string[] {
  const records: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      if (inQuotes && raw[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && raw[i + 1] === '\n') i++;
      if (current.trim().length > 0) records.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) records.push(current);
  return records;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeHeaderName(h: string): string {
  return h
    .trim()
    .toUpperCase()
    .replace(/[._/\s-]+/g, '');
}

const ADVISORY_CANONICAL_HEADERS = [
  'DATE',
  'PFLT',
  'FROM',
  'TO',
  'STA',
  'ETA',
  'EQ',
  'TAIL',
  'FLT',
  'ORIG',
  'DEST',
  'STD',
  'ETD',
];

function isAdvisoryHeader(headers: string[]): boolean {
  const norm = new Set(headers.map(normalizeHeaderName));
  return (
    (norm.has('PFLT') && norm.has('FROM') && norm.has('TO')) ||
    (norm.has('FLT') && norm.has('ORIG') && norm.has('DEST'))
  );
}

function isStandardHeader(headers: string[]): boolean {
  const norm = new Set(headers.map(normalizeHeaderName));
  return norm.has('CALLSIGN') || norm.has('FLIGHT');
}

/**
 * Detects a headerless paste of Ethiopian Airlines turnaround rows such as:
 * "21 Dec  365  JIB  ADD  16:40  16:30  738  BCZ  100  ADD  MQX  0300  0250"
 */
function looksLikeHeaderlessAdvisoryRow(cols: string[]): boolean {
  if (cols.length < 10 || cols.length > 16) return false;
  const from = (cols[2] || '').trim().toUpperCase();
  const to = (cols[3] || '').trim().toUpperCase();
  const orig = (cols[9] || '').trim().toUpperCase();
  const dest = (cols[10] || '').trim().toUpperCase();
  const iataLike = (v: string) => /^[A-Z]{3,4}$/.test(v);
  return iataLike(from) && iataLike(to) && iataLike(orig) && iataLike(dest);
}

const PLACEHOLDER_TOKENS = new Set([
  '',
  '-',
  '--',
  '---',
  '—',
  '/',
  '\\',
  'NA',
  'N/A',
  'NIL',
  'NONE',
  'NULL',
  'TBD',
  'TBA',
  'CNL',
  'CXL',
  'CANCEL',
  'CANCELLED',
  'CANCELED',
  'UNKN',
  'UNKNOWN',
  'XX',
  'XXX',
  '?',
]);

function isPlaceholderToken(raw: string): boolean {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return true;
  if (PLACEHOLDER_TOKENS.has(cleaned)) return true;
  // Excel formula errors
  if (/^#(REF|N\/A|VALUE|DIV\/0|NAME|NUM|NULL)[!?]?$/i.test(cleaned)) return true;
  // Pure punctuation / dashes / slashes
  if (!/[A-Z0-9]/.test(cleaned)) return true;
  return false;
}

function isValidAirportToken(raw: string): boolean {
  const cleaned = raw.trim().toUpperCase();
  if (isPlaceholderToken(cleaned)) return false;
  return /^[A-Z]{3,4}$/.test(cleaned);
}

function isRepeatedHeaderOrSummaryRow(values: string[]): boolean {
  const nonEmpty = values.map((v) => v.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  const firstNorm = normalizeHeaderName(nonEmpty[0]);
  if (
    firstNorm === 'TOTAL' ||
    firstNorm === 'TOTALS' ||
    firstNorm === 'SUMMARY' ||
    firstNorm === 'NOTE' ||
    firstNorm === 'NOTES' ||
    firstNorm === 'REMARK' ||
    firstNorm === 'REMARKS' ||
    firstNorm === 'COUNT' ||
    firstNorm === 'PREPAREDBY' ||
    firstNorm === 'GRANDTOTAL'
  ) {
    return true;
  }
  return isAdvisoryHeader(values) || isStandardHeader(values);
}

function normalizeCallsign(raw: string, prefix: string): string {
  if (isPlaceholderToken(raw)) return '';
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return '';
  if (/^\d+$/.test(cleaned)) {
    const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z]/g, '');
    return cleanPrefix ? `${cleanPrefix}${cleaned}` : cleaned;
  }
  return cleaned;
}

function isValidCallsign(callsign: string): boolean {
  return /^[A-Z0-9]{2,16}$/.test(callsign);
}

/**
 * Normalizes times from:
 * - "16:30", "16:30:00", "2:30 PM", "12:15 AM", "0250", "250", "0250Z"
 * - Excel fractional day serial numbers (e.g. "0.6875" -> "1630")
 */
function normalizeTimeToUtcHhmm(raw: string, inputZone: DisplayTimezone): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Handle Excel fractional day serials (0 <= val < 1)
  if (/^0?\.\d+$/.test(trimmed)) {
    const frac = parseFloat(trimmed);
    if (frac >= 0 && frac < 1) {
      const totalMins = Math.round(frac * 24 * 60) % (24 * 60);
      const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
      const mm = String(totalMins % 60).padStart(2, '0');
      return convertInputTimeToUtcHhmm(`${hh}${mm}`, inputZone);
    }
  }

  // Handle HH:MM(:SS) with optional AM/PM or trailing Z
  const colonMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|Z)?$/i);
  if (colonMatch) {
    let hh = parseInt(colonMatch[1], 10);
    const mm = parseInt(colonMatch[2], 10);
    const suffix = (colonMatch[3] || '').toUpperCase();
    if (mm > 59) return '';
    if (suffix === 'AM' || suffix === 'PM') {
      if (hh < 1 || hh > 12) return '';
      if (suffix === 'AM') hh = hh === 12 ? 0 : hh;
      if (suffix === 'PM') hh = hh === 12 ? 12 : hh + 12;
      return convertInputTimeToUtcHhmm(`${String(hh).padStart(2, '0')}${String(mm).padStart(2, '0')}`, inputZone);
    }
    if (hh > 23) return '';
    const zone: DisplayTimezone = suffix === 'Z' ? 'UTC' : inputZone;
    return convertInputTimeToUtcHhmm(`${String(hh).padStart(2, '0')}${String(mm).padStart(2, '0')}`, zone);
  }

  // Bare 3- or 4-digit time (optional trailing Z)
  const bareMatch = trimmed.match(/^(\d{3,4})\s*(Z)?$/i);
  if (!bareMatch) return '';
  const digits = bareMatch[1].padStart(4, '0');
  const zone: DisplayTimezone = bareMatch[2] ? 'UTC' : inputZone;
  return convertInputTimeToUtcHhmm(digits, zone);
}

function makeStripId(callsign: string, kind: StripKind, lineIndex: number): string {
  const slug = callsign.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'FLT';
  const rand = Math.random().toString(36).slice(2, 7);
  return `imp_${kind}_${slug}_${lineIndex}_${rand}`;
}

function createNormalizedStrip(params: {
  callsign: string;
  kind: StripKind;
  aircraftType: string;
  wakeCategory: Strip['wakeCategory'];
  adep: string;
  ades: string;
  adepUnknown: boolean;
  adesUnknown: boolean;
  sidStar: string;
  runway: string;
  requestedLevel: string;
  tas: string;
  estimatedTime: string;
  route: string;
  rvsm: boolean;
  pob: number;
  fuelEndurance: string;
  remarks: string;
  atcRefNumber: string;
  lineNumber: number;
  config: SystemConfig;
  actorUid: string;
  sideExplicit?: string;
}): Strip {
  const initialState: StripState =
    params.kind === StripKind.DEPARTURE
      ? DepartureState.PLANNED
      : params.kind === StripKind.ARRIVAL
        ? ArrivalState.PREDICTED_INBOUND
        : params.kind === StripKind.OVERFLIGHT
          ? OverflightState.PREDICTED_OVERFLIGHT
          : LocalState.PLANNED;
  const nowIso = new Date().toISOString();
  const side =
    params.sideExplicit === 'W' || params.sideExplicit === 'E'
      ? params.sideExplicit
      : resolveWestEast(
          {
            sidStar: params.sidStar,
            route: params.route,
            adep: params.adep,
            ades: params.ades,
            kind: params.kind,
          },
          params.config,
        );

  return sanitizeStripForWrite({
    id: makeStripId(params.callsign, params.kind, params.lineNumber),
    facility: 'HAAB',
    callsign: params.callsign,
    aircraftType: params.aircraftType,
    wakeCategory: params.wakeCategory,
    kind: params.kind,
    adep: params.adep,
    ades: params.ades,
    adepUnknown: params.adepUnknown,
    adesUnknown: params.adesUnknown,
    sidStar: params.sidStar,
    runway: params.runway,
    requestedLevel: params.requestedLevel,
    clearedLevel: '',
    rvsm: params.rvsm,
    tas: params.tas,
    climbOrDescendSpeed: '',
    estimatedTime: params.estimatedTime,
    actualTime: '',
    route: params.route,
    // Per unit procedure, Tower assigns squawk — imported flights start blank
    squawk: '',
    side,
    takeoffPosition: '',
    state: initialState,
    owner: getOwnerForState(params.kind, initialState),
    timestamps: { [initialState]: nowIso },
    coordinationStatus: 'NONE',
    coordinationNote: '',
    accCoordinationStatus: 'NONE',
    remarks: params.remarks,
    personsOnBoard: params.pob,
    fuelEndurance: params.fuelEndurance,
    atcRefNumber: params.atcRefNumber,
    startupTime: { requested: '', issued: '' },
    accRequestTime: { requested: '', issued: '' },
    accRevisionTime: { requested: '', issued: '' },
    clearanceType: '',
    revisedClearance: '',
    holdingFix: params.kind === StripKind.ARRIVAL ? params.sidStar.slice(0, 5) : '',
    holdingActualTime: '',
    holdingLeaveTime: '',
    pilotEstimate: params.kind === StripKind.ARRIVAL ? params.estimatedTime : '',
    firstContactTime: '',
    releasePoint: '',
    expectedApproachTime: '',
    contactPoint: params.kind === StripKind.ARRIVAL ? 'HAAB TWR 118.1' : '',
    localArea: params.kind === StripKind.LOCAL ? 'CTR NORTH / RWY CIRCUIT' : '',
    qnh: params.config.currentQnh,
    version: 1,
    previousState: null,
    previousOwner: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: params.actorUid,
    source: 'FDP_IMPORT',
  });
}

function buildStripFromRecord(
  rec: Record<string, unknown>,
  lineNumber: number,
  rawLine: string,
  config: SystemConfig,
  actorUid: string,
  options: Required<ImportOptions>,
  errors: ImportLineError[],
  unknownSet: Set<string>,
  conversions: ExtendedImportPreview['conversions'],
  excludedRows: ExcludedImportRow[],
): Strip | null {
  // Normalize record keys so CALLSIGN / Callsign / callsign and header aliases all resolve
  const normRec: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    normRec[normalizeHeaderName(k)] = v;
  }
  const val = (...keys: string[]) => {
    for (const k of keys) {
      const v = normRec[normalizeHeaderName(k)];
      if (v !== undefined && v !== null) return v;
    }
    return undefined;
  };
  const str = (...keys: string[]) => {
    const v = val(...keys);
    return v === undefined || v === null ? '' : String(v).trim();
  };

  const rawCallsign = str('callsign', 'flight', 'flt');
  const callsign = normalizeCallsign(rawCallsign, options.defaultCallsignPrefix);
  if (!callsign || !isValidCallsign(callsign)) {
    const reason = `Invalid or missing callsign "${rawCallsign || 'blank'}"`;
    errors.push({ line: lineNumber, raw: rawLine, message: `${reason} — excluded.`, severity: 'error' });
    excludedRows.push({ line: lineNumber, callsign: rawCallsign || '—', reason });
    return null;
  }

  const kindRaw = (str('kind', 'type') || 'D').toUpperCase();
  let kind: StripKind;
  if (kindRaw === 'D' || kindRaw === 'DEP' || kindRaw === 'DEPARTURE') {
    kind = StripKind.DEPARTURE;
  } else if (kindRaw === 'A' || kindRaw === 'ARR' || kindRaw === 'ARRIVAL') {
    kind = StripKind.ARRIVAL;
  } else if (kindRaw === 'O' || kindRaw === 'OVF' || kindRaw === 'OVERFLIGHT') {
    kind = StripKind.OVERFLIGHT;
  } else if (kindRaw === 'L' || kindRaw === 'LOC' || kindRaw === 'LOCAL') {
    kind = StripKind.LOCAL;
  } else {
    const reason = `Invalid strip kind "${kindRaw}" (use D, A, O, or L)`;
    errors.push({ line: lineNumber, raw: rawLine, message: `${reason} — excluded.`, severity: 'error' });
    excludedRows.push({ line: lineNumber, callsign, reason });
    return null;
  }

  const rawAdep = str('adep', 'origin', 'orig', 'from') || (kind === StripKind.DEPARTURE || kind === StripKind.LOCAL ? 'HAAB' : '');
  const rawAdes = str('ades', 'destination', 'dest', 'to') || (kind === StripKind.ARRIVAL || kind === StripKind.LOCAL ? 'HAAB' : '');
  if (!isValidAirportToken(rawAdep)) {
    const reason = `Invalid or missing ADEP "${rawAdep || 'blank'}"`;
    errors.push({ line: lineNumber, raw: rawLine, message: `${reason} on ${callsign} — excluded.`, severity: 'error' });
    excludedRows.push({ line: lineNumber, callsign, reason });
    return null;
  }
  if (!isValidAirportToken(rawAdes)) {
    const reason = `Invalid or missing ADES "${rawAdes || 'blank'}"`;
    errors.push({ line: lineNumber, raw: rawLine, message: `${reason} on ${callsign} — excluded.`, severity: 'error' });
    excludedRows.push({ line: lineNumber, callsign, reason });
    return null;
  }

  const adepRes = resolveAirportCode(rawAdep);
  const adesRes = resolveAirportCode(rawAdes);

  if (adepRes.unknown) {
    unknownSet.add(adepRes.code);
  }
  if (adesRes.unknown) {
    unknownSet.add(adesRes.code);
  }
  if (options.excludeUnknownAirports && (adepRes.unknown || adesRes.unknown)) {
    const badCodes = [adepRes.unknown ? adepRes.code : '', adesRes.unknown ? adesRes.code : ''].filter(Boolean).join(', ');
    const reason = `Unknown airport code (${badCodes})`;
    errors.push({
      line: lineNumber,
      raw: rawLine,
      message: `${reason} on ${callsign} — excluded.`,
      severity: 'warning',
    });
    excludedRows.push({ line: lineNumber, callsign, reason });
    return null;
  }
  if (adepRes.unknown) {
    errors.push({
      line: lineNumber,
      raw: rawLine,
      message: `Unknown ADEP code "${adepRes.code}" — flagged for manual review (not guessed).`,
      severity: 'warning',
    });
  }
  if (adesRes.unknown) {
    errors.push({
      line: lineNumber,
      raw: rawLine,
      message: `Unknown ADES code "${adesRes.code}" — flagged for manual review (not guessed).`,
      severity: 'warning',
    });
  }

  const eqRaw = str('aircraftType', 'acType', 'eq', 'equip');
  const eqRes = resolveAircraftType(isPlaceholderToken(eqRaw) ? '' : eqRaw);
  const wakeRaw = str('wakeCategory', 'wake').toUpperCase();
  const wakeCategory: Strip['wakeCategory'] = ['L', 'M', 'H', 'J'].includes(wakeRaw)
    ? (wakeRaw as Strip['wakeCategory'])
    : eqRes.wakeCategory;

  const runway = str('runway', 'rwy').toUpperCase();
  if (runway && config.rules.rejectClosedRunways && config.closedRunways.includes(runway)) {
    errors.push({
      line: lineNumber,
      raw: rawLine,
      message: `Runway ${runway} is CLOSED. Strip imported without runway assignment — verify active runway.`,
      severity: 'warning',
    });
  }
  const safeRunway =
    runway && config.rules.rejectClosedRunways && config.closedRunways.includes(runway) ? '' : runway;

  const sidStar = str('sidStar', 'sid', 'star').toUpperCase();
  const route = str('route').toUpperCase() || `${adepRes.code} ${sidStar} ${adesRes.code}`.trim();
  const requestedLevel = str('requestedLevel', 'level', 'fl').toUpperCase();
  const estUtc = normalizeTimeToUtcHhmm(str('estimatedTime', 'etd', 'eta'), options.inputTimezone);

  const rvsmVal = val('rvsm');
  const rvsmStr = typeof rvsmVal === 'string' ? rvsmVal.trim().toLowerCase() : '';
  const rvsm =
    typeof rvsmVal === 'boolean'
      ? rvsmVal
      : ['true', '1', 'yes', 'y'].includes(rvsmStr)
        ? true
        : ['false', '0', 'no', 'n'].includes(rvsmStr)
          ? false
          : !['DH8D', 'C172', 'UNKN'].includes(eqRes.icao);
  const pob = Math.max(0, Math.min(999, parseInt(str('pob', 'personsOnBoard'), 10) || 0));

  conversions.push({
    callsign,
    kind,
    adepRaw: rawAdep.toUpperCase(),
    adepIcao: adepRes.code,
    adepUnknown: adepRes.unknown,
    adesRaw: rawAdes.toUpperCase(),
    adesIcao: adesRes.code,
    adesUnknown: adesRes.unknown,
    eqRaw: eqRaw.toUpperCase(),
    eqIcao: eqRes.icao,
    eqUnknown: eqRes.unknown,
  });

  return createNormalizedStrip({
    callsign,
    kind,
    aircraftType: eqRes.icao,
    wakeCategory,
    adep: adepRes.code,
    ades: adesRes.code,
    adepUnknown: adepRes.unknown,
    adesUnknown: adesRes.unknown,
    sidStar,
    runway: safeRunway,
    requestedLevel,
    tas: str('tas').toUpperCase(),
    estimatedTime: estUtc,
    route,
    rvsm,
    pob,
    fuelEndurance: str('fuelEndurance', 'endurance'),
    remarks: str('remarks'),
    atcRefNumber: str('atcRefNumber') || `LIDO-${estUtc || '0000'}-${lineNumber}`,
    lineNumber,
    config,
    actorUid,
    sideExplicit: str('side').toUpperCase(),
  });
}

function parseAdvisoryRows(
  dataLines: string[],
  headers: string[],
  delimiter: string,
  config: SystemConfig,
  actorUid: string,
  options: Required<ImportOptions>,
  lineOffset = 1,
): ExtendedImportPreview {
  const errors: ImportLineError[] = [];
  const strips: Strip[] = [];
  const unknownSet = new Set<string>();
  const conversions: ExtendedImportPreview['conversions'] = [];
  const excludedRows: ExcludedImportRow[] = [];

  const normHeaders = headers.map(normalizeHeaderName);
  const findIdx = (aliases: string[]) => {
    for (const a of aliases) {
      const idx = normHeaders.indexOf(a);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxDate = findIdx(['DATE']);
  const idxPflt = findIdx(['PFLT', 'PREVFLT', 'ARRFLT', 'INBOUNDFLT', 'IBFLT']);
  const idxFrom = findIdx(['FROM', 'ADEP', 'ORIGINARR']);
  const idxTo = findIdx(['TO', 'ADESARR']);
  const idxSta = findIdx(['STA']);
  const idxEta = findIdx(['ETA']);
  const idxEq = findIdx(['EQ', 'ACTYPE', 'AIRCRAFTTYPE', 'TYPE', 'AC', 'EQUIP']);
  const idxTail = findIdx(['TAIL', 'REG', 'REGISTRATION', 'TAILNO']);
  const idxFlt = findIdx(['FLT', 'OBFLT', 'DEPFLT', 'FLIGHT', 'OUTBOUNDFLT']);
  const idxOrig = findIdx(['ORIG', 'DEP', 'ORIGIN']);
  const idxDest = findIdx(['DEST', 'ADES', 'DESTINATION']);
  const idxStd = findIdx(['STD']);
  const idxEtd = findIdx(['ETD']);

  for (let i = 0; i < dataLines.length; i++) {
    const values = parseDelimitedLine(dataLines[i], delimiter);
    const displayLine = i + lineOffset + 1;

    if (isRepeatedHeaderOrSummaryRow(values)) {
      excludedRows.push({
        line: displayLine,
        callsign: values[0] || '—',
        reason: 'Repeated header or summary/total row',
      });
      continue;
    }

    const getIdx = (idx: number) => (idx >= 0 ? (values[idx] ?? '').trim() : '');

    const dateStr = isPlaceholderToken(getIdx(idxDate)) ? '' : getIdx(idxDate);
    const eqRaw = isPlaceholderToken(getIdx(idxEq)) ? '' : getIdx(idxEq);
    const tailRaw = isPlaceholderToken(getIdx(idxTail)) ? '' : getIdx(idxTail);
    const tailUpper = tailRaw.toUpperCase();
    const regLabel = tailUpper
      ? tailUpper.includes('-')
        ? tailUpper
        : `ET-${tailUpper}`
      : '';
    const eqRes = resolveAircraftType(eqRaw);
    if (eqRes.unknown && eqRaw) {
      errors.push({
        line: displayLine,
        raw: dataLines[i],
        message: `Unrecognized aircraft equipment code "${eqRaw.toUpperCase()}" — kept as-is for review.`,
        severity: 'warning',
      });
    }

    // Inbound Arrival (PFLT / FROM / TO / STA / ETA)
    const pfltRaw = getIdx(idxPflt);
    const fromRaw = getIdx(idxFrom);
    const toRaw = getIdx(idxTo);
    const arrTimeRaw = getIdx(idxEta) || getIdx(idxSta);
    const staRaw = getIdx(idxSta);

    if ((options.advisoryScope === 'both' || options.advisoryScope === 'arrivals') && pfltRaw && !isPlaceholderToken(pfltRaw)) {
      const callsign = normalizeCallsign(pfltRaw, options.defaultCallsignPrefix);
      const safeToRaw = isPlaceholderToken(toRaw) ? 'ADD' : toRaw;

      if (!isValidCallsign(callsign)) {
        const reason = `Invalid arrival flight number "${pfltRaw}"`;
        errors.push({ line: displayLine, raw: dataLines[i], message: `${reason} — excluded.`, severity: 'error' });
        excludedRows.push({ line: displayLine, callsign: pfltRaw, reason });
      } else if (!isValidAirportToken(fromRaw)) {
        const reason = `Invalid/missing FROM airport "${fromRaw || 'blank'}"`;
        errors.push({ line: displayLine, raw: dataLines[i], message: `${reason} on ${callsign} — excluded.`, severity: 'error' });
        excludedRows.push({ line: displayLine, callsign, reason });
      } else if (!isValidAirportToken(safeToRaw)) {
        const reason = `Invalid TO airport "${safeToRaw}"`;
        errors.push({ line: displayLine, raw: dataLines[i], message: `${reason} on ${callsign} — excluded.`, severity: 'error' });
        excludedRows.push({ line: displayLine, callsign, reason });
      } else {
        const fromRes = resolveAirportCode(fromRaw);
        const toRes = resolveAirportCode(safeToRaw);
        if (fromRes.unknown) unknownSet.add(fromRes.code);
        if (toRes.unknown) unknownSet.add(toRes.code);

        if (options.excludeUnknownAirports && (fromRes.unknown || toRes.unknown)) {
          const badCodes = [fromRes.unknown ? fromRes.code : '', toRes.unknown ? toRes.code : ''].filter(Boolean).join(', ');
          const reason = `Unknown airport code (${badCodes})`;
          errors.push({
            line: displayLine,
            raw: dataLines[i],
            message: `${reason} on ${callsign} — excluded.`,
            severity: 'warning',
          });
          excludedRows.push({ line: displayLine, callsign, reason });
        } else {
          if (fromRes.unknown) {
            errors.push({
              line: displayLine,
              raw: dataLines[i],
              message: `Unknown FROM IATA code "${fromRes.code}" on ${callsign} — flagged for manual review.`,
              severity: 'warning',
            });
          }
          if (toRes.unknown) {
            errors.push({
              line: displayLine,
              raw: dataLines[i],
              message: `Unknown TO IATA code "${toRes.code}" on ${callsign} — flagged for manual review.`,
              severity: 'warning',
            });
          }

          const etaUtc = normalizeTimeToUtcHhmm(arrTimeRaw, options.inputTimezone);
          const staUtc = normalizeTimeToUtcHhmm(staRaw, options.inputTimezone);
          const outFltRaw = getIdx(idxFlt);
          const outFlt = !isPlaceholderToken(outFltRaw) ? normalizeCallsign(outFltRaw, options.defaultCallsignPrefix) : '';
          const noteParts = [
            regLabel ? `REG ${regLabel}` : '',
            dateStr ? dateStr : '',
            staUtc && getIdx(idxEta) && staUtc !== etaUtc ? `STA ${staUtc}Z` : '',
            outFlt && isValidCallsign(outFlt) ? `Turns to ${outFlt}` : '',
          ].filter(Boolean);

          conversions.push({
            callsign,
            kind: StripKind.ARRIVAL,
            adepRaw: fromRaw.toUpperCase(),
            adepIcao: fromRes.code,
            adepUnknown: fromRes.unknown,
            adesRaw: safeToRaw.toUpperCase(),
            adesIcao: toRes.code,
            adesUnknown: toRes.unknown,
            eqRaw: eqRaw.toUpperCase(),
            eqIcao: eqRes.icao,
            eqUnknown: eqRes.unknown,
          });

          strips.push(
            createNormalizedStrip({
              callsign,
              kind: StripKind.ARRIVAL,
              aircraftType: eqRes.icao,
              wakeCategory: eqRes.wakeCategory,
              adep: fromRes.code,
              ades: toRes.code,
              adepUnknown: fromRes.unknown,
              adesUnknown: toRes.unknown,
              sidStar: '',
              runway: '',
              requestedLevel: '',
              tas: '',
              estimatedTime: etaUtc,
              route: `${fromRes.code} ${toRes.code}`,
              rvsm: !['DH8D', 'C172', 'UNKN'].includes(eqRes.icao),
              pob: 0,
              fuelEndurance: '',
              remarks: noteParts.join(' · '),
              atcRefNumber: `ADV-${dateStr.replace(/\s+/g, '') || 'ET'}-${i + 1}`,
              lineNumber: displayLine,
              config,
              actorUid,
            }),
          );
        }
      }
    }

    // Outbound Departure (FLT / ORIG / DEST / STD / ETD)
    const fltRaw = getIdx(idxFlt);
    const origRaw = getIdx(idxOrig);
    const destRaw = getIdx(idxDest);
    const depTimeRaw = getIdx(idxEtd) || getIdx(idxStd);
    const stdRaw = getIdx(idxStd);

    if ((options.advisoryScope === 'both' || options.advisoryScope === 'departures') && fltRaw && !isPlaceholderToken(fltRaw)) {
      const callsign = normalizeCallsign(fltRaw, options.defaultCallsignPrefix);
      const safeOrigRaw = isPlaceholderToken(origRaw) ? 'ADD' : origRaw;

      if (!isValidCallsign(callsign)) {
        const reason = `Invalid departure flight number "${fltRaw}"`;
        errors.push({ line: displayLine, raw: dataLines[i], message: `${reason} — excluded.`, severity: 'error' });
        excludedRows.push({ line: displayLine, callsign: fltRaw, reason });
      } else if (!isValidAirportToken(safeOrigRaw)) {
        const reason = `Invalid ORIG airport "${safeOrigRaw}"`;
        errors.push({ line: displayLine, raw: dataLines[i], message: `${reason} on ${callsign} — excluded.`, severity: 'error' });
        excludedRows.push({ line: displayLine, callsign, reason });
      } else if (!isValidAirportToken(destRaw)) {
        const reason = `Invalid/missing DEST airport "${destRaw || 'blank'}"`;
        errors.push({ line: displayLine, raw: dataLines[i], message: `${reason} on ${callsign} — excluded.`, severity: 'error' });
        excludedRows.push({ line: displayLine, callsign, reason });
      } else {
        const origRes = resolveAirportCode(safeOrigRaw);
        const destRes = resolveAirportCode(destRaw);
        if (origRes.unknown) unknownSet.add(origRes.code);
        if (destRes.unknown) unknownSet.add(destRes.code);

        if (options.excludeUnknownAirports && (origRes.unknown || destRes.unknown)) {
          const badCodes = [origRes.unknown ? origRes.code : '', destRes.unknown ? destRes.code : ''].filter(Boolean).join(', ');
          const reason = `Unknown airport code (${badCodes})`;
          errors.push({
            line: displayLine,
            raw: dataLines[i],
            message: `${reason} on ${callsign} — excluded.`,
            severity: 'warning',
          });
          excludedRows.push({ line: displayLine, callsign, reason });
        } else {
          if (origRes.unknown) {
            errors.push({
              line: displayLine,
              raw: dataLines[i],
              message: `Unknown ORIG IATA code "${origRes.code}" on ${callsign} — flagged for manual review.`,
              severity: 'warning',
            });
          }
          if (destRes.unknown) {
            errors.push({
              line: displayLine,
              raw: dataLines[i],
              message: `Unknown DEST IATA code "${destRes.code}" on ${callsign} — flagged for manual review.`,
              severity: 'warning',
            });
          }

          const etdUtc = normalizeTimeToUtcHhmm(depTimeRaw, options.inputTimezone);
          const stdUtc = normalizeTimeToUtcHhmm(stdRaw, options.inputTimezone);
          const prevFlt = !isPlaceholderToken(pfltRaw) ? normalizeCallsign(pfltRaw, options.defaultCallsignPrefix) : '';
          const noteParts = [
            regLabel ? `REG ${regLabel}` : '',
            dateStr ? dateStr : '',
            stdUtc && getIdx(idxEtd) && stdUtc !== etdUtc ? `STD ${stdUtc}Z` : '',
            prevFlt && isValidCallsign(prevFlt) ? `Prev ${prevFlt}` : '',
          ].filter(Boolean);

          conversions.push({
            callsign,
            kind: StripKind.DEPARTURE,
            adepRaw: safeOrigRaw.toUpperCase(),
            adepIcao: origRes.code,
            adepUnknown: origRes.unknown,
            adesRaw: destRaw.toUpperCase(),
            adesIcao: destRes.code,
            adesUnknown: destRes.unknown,
            eqRaw: eqRaw.toUpperCase(),
            eqIcao: eqRes.icao,
            eqUnknown: eqRes.unknown,
          });

          strips.push(
            createNormalizedStrip({
              callsign,
              kind: StripKind.DEPARTURE,
              aircraftType: eqRes.icao,
              wakeCategory: eqRes.wakeCategory,
              adep: origRes.code,
              ades: destRes.code,
              adepUnknown: origRes.unknown,
              adesUnknown: destRes.unknown,
              sidStar: '',
              runway: '',
              requestedLevel: '',
              tas: '',
              estimatedTime: etdUtc,
              route: `${origRes.code} ${destRes.code}`,
              rvsm: !['DH8D', 'C172', 'UNKN'].includes(eqRes.icao),
              pob: 0,
              fuelEndurance: '',
              remarks: noteParts.join(' · '),
              atcRefNumber: `ADV-${dateStr.replace(/\s+/g, '') || 'ET'}-${i + 1}`,
              lineNumber: displayLine,
              config,
              actorUid,
            }),
          );
        }
      }
    }
  }

  return {
    strips,
    errors,
    unknownAirportCodes: Array.from(unknownSet),
    detectedFormat: 'advisory',
    conversions,
    excludedRows,
  };
}

export class CsvJsonImportAdapter implements FlightDataFeedAdapter {
  readonly id = 'csv_json_advisory';
  readonly label = 'ET Advisory Excel/TSV + CSV/JSON Adapter (IATA → ICAO)';

  parse(
    raw: string,
    format: ImportFormat,
    config: SystemConfig,
    actorUid: string,
    inputOptions: ImportOptions = {},
  ): ExtendedImportPreview {
    const options: Required<ImportOptions> = {
      defaultCallsignPrefix: inputOptions.defaultCallsignPrefix ?? 'ETH',
      inputTimezone: inputOptions.inputTimezone ?? 'UTC',
      advisoryScope: inputOptions.advisoryScope ?? 'both',
      excludeUnknownAirports: inputOptions.excludeUnknownAirports ?? false,
    };

    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        strips: [],
        errors: [{ line: 1, raw: '', message: 'Input is empty.', severity: 'error' }],
        unknownAirportCodes: [],
        detectedFormat: format === 'json' ? 'json' : 'csv',
        conversions: [],
        excludedRows: [],
      };
    }

    const useJson = format === 'json' || (format === 'auto' && (trimmed.startsWith('[') || trimmed.startsWith('{')));
    if (useJson) {
      const errors: ImportLineError[] = [];
      const strips: Strip[] = [];
      const unknownSet = new Set<string>();
      const conversions: ExtendedImportPreview['conversions'] = [];
      const excludedRows: ExcludedImportRow[] = [];
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        return {
          strips: [],
          errors: [
            {
              line: 1,
              raw: trimmed.slice(0, 80),
              message: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
              severity: 'error',
            },
          ],
          unknownAirportCodes: [],
          detectedFormat: 'json',
          conversions: [],
          excludedRows: [],
        };
      }
      const list = Array.isArray(parsed) ? parsed : [parsed];
      list.forEach((item, idx) => {
        if (!item || typeof item !== 'object') {
          const reason = 'JSON entry must be an object';
          errors.push({ line: idx + 1, raw: String(item), message: `${reason} — excluded.`, severity: 'error' });
          excludedRows.push({ line: idx + 1, callsign: '—', reason });
          return;
        }
        const strip = buildStripFromRecord(
          item as Record<string, unknown>,
          idx + 1,
          JSON.stringify(item).slice(0, 100),
          config,
          actorUid,
          options,
          errors,
          unknownSet,
          conversions,
          excludedRows,
        );
        if (strip) strips.push(strip);
      });
      return { strips, errors, unknownAirportCodes: Array.from(unknownSet), detectedFormat: 'json', conversions, excludedRows };
    }

    const lines = splitDelimitedRecords(trimmed);
    if (lines.length === 0) {
      return {
        strips: [],
        errors: [{ line: 1, raw: '', message: 'Input is empty.', severity: 'error' }],
        unknownAirportCodes: [],
        detectedFormat: 'csv',
        conversions: [],
        excludedRows: [],
      };
    }

    // Detect delimiter from the most-delimited line in the first 10 non-empty lines
    // (avoids being fooled by long title rows exported from Excel)
    const delimiterScore = (l: string) =>
      ((l.match(/\t/g) || []).length * 3) +
      (l.match(/;/g) || []).length +
      (l.match(/,/g) || []).length;
    const sampleLine = lines
      .slice(0, 10)
      .reduce((best, l) => (delimiterScore(l) > delimiterScore(best) ? l : best), lines[0]);
    const delimiter = detectDelimiter(sampleLine);

    // Scan first 10 rows to find header row (handles title rows exported from Excel!)
    let headerIdx = -1;
    let foundAdvisory = false;
    for (let i = 0; i < Math.min(lines.length, 10); i++) {
      const cols = parseDelimitedLine(lines[i], delimiter);
      if (isAdvisoryHeader(cols)) {
        headerIdx = i;
        foundAdvisory = true;
        break;
      }
      if (isStandardHeader(cols)) {
        headerIdx = i;
        foundAdvisory = false;
        break;
      }
    }

    if (headerIdx >= 0 && (foundAdvisory || format === 'advisory_tsv')) {
      const headers = parseDelimitedLine(lines[headerIdx], delimiter).map((h) => h.trim());
      return parseAdvisoryRows(lines.slice(headerIdx + 1), headers, delimiter, config, actorUid, options, headerIdx + 1);
    }

    // Handle headerless paste of Ethiopian Airlines Excel turnaround rows!
    const firstCols = parseDelimitedLine(lines[0], delimiter);
    if (headerIdx === -1 && (format === 'advisory_tsv' || looksLikeHeaderlessAdvisoryRow(firstCols))) {
      return parseAdvisoryRows(lines, ADVISORY_CANONICAL_HEADERS, delimiter, config, actorUid, options, 0);
    }

    if (lines.length < 2) {
      return {
        strips: [],
        errors: [
          {
            line: 1,
            raw: lines[0] ?? '',
            message: 'Could not detect column headers. Include a header row (e.g. DATE, PFLT, FROM, TO, STA, ETA, EQ, TAIL, FLT, ORIG, DEST, STD, ETD) or upload your .xlsx/.csv file.',
            severity: 'error',
          },
        ],
        unknownAirportCodes: [],
        detectedFormat: 'csv',
        conversions: [],
        excludedRows: [],
      };
    }

    const startIdx = headerIdx >= 0 ? headerIdx : 0;
    const headers = parseDelimitedLine(lines[startIdx], delimiter).map((h) => h.trim());
    const errors: ImportLineError[] = [];
    const strips: Strip[] = [];
    const unknownSet = new Set<string>();
    const conversions: ExtendedImportPreview['conversions'] = [];
    const excludedRows: ExcludedImportRow[] = [];

    for (let i = startIdx + 1; i < lines.length; i++) {
      const values = parseDelimitedLine(lines[i], delimiter);
      if (isRepeatedHeaderOrSummaryRow(values)) {
        excludedRows.push({
          line: i + 1,
          callsign: values[0] || '—',
          reason: 'Repeated header or summary/total row',
        });
        continue;
      }
      const rec: Record<string, unknown> = {};
      headers.forEach((h, colIdx) => {
        rec[h] = values[colIdx] ?? '';
      });
      const strip = buildStripFromRecord(rec, i + 1, lines[i], config, actorUid, options, errors, unknownSet, conversions, excludedRows);
      if (strip) strips.push(strip);
    }

    return { strips, errors, unknownAirportCodes: Array.from(unknownSet), detectedFormat: 'csv', conversions, excludedRows };
  }
}

export const defaultImportAdapter: FlightDataFeedAdapter = new CsvJsonImportAdapter();
