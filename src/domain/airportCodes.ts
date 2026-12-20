import { AirportCodeEntry } from './types';

/**
 * Built-in IATA <-> ICAO lookup table covering Ethiopian domestic hubs,
 * African regional stations, and major international Ethiopian Airlines routes.
 * Unknown codes are flagged for manual review instead of guessing.
 */
export const AIRPORT_CODES: AirportCodeEntry[] = [
  // Home hub & Ethiopian domestic
  { iata: 'ADD', icao: 'HAAB', name: 'Addis Ababa Bole', region: 'DOM', sideHint: 'E' },
  { iata: 'DIR', icao: 'HADR', name: 'Dire Dawa', region: 'DOM', sideHint: 'E' },
  { iata: 'BJR', icao: 'HABD', name: 'Bahir Dar', region: 'DOM', sideHint: 'W' },
  { iata: 'GDQ', icao: 'HAGN', name: 'Gondar', region: 'DOM', sideHint: 'W' },
  { iata: 'MQX', icao: 'HAMK', name: 'Mekelle', region: 'DOM', sideHint: 'W' },
  { iata: 'LLI', icao: 'HALL', name: 'Lalibela', region: 'DOM', sideHint: 'W' },
  { iata: 'JIM', icao: 'HAJM', name: 'Jimma', region: 'DOM', sideHint: 'W' },
  { iata: 'AMH', icao: 'HAAM', name: 'Arba Minch', region: 'DOM', sideHint: 'W' },
  { iata: 'JIJ', icao: 'HAJJ', name: 'Jijiga', region: 'DOM', sideHint: 'E' },
  { iata: 'AXU', icao: 'HAAX', name: 'Axum', region: 'DOM', sideHint: 'W' },
  { iata: 'AWA', icao: 'HALA', name: 'Hawassa', region: 'DOM', sideHint: 'E' },
  { iata: 'GMB', icao: 'HAGM', name: 'Gambella', region: 'DOM', sideHint: 'W' },
  { iata: 'ASO', icao: 'HASO', name: 'Asosa', region: 'DOM', sideHint: 'W' },
  { iata: 'SZE', icao: 'HASM', name: 'Semera', region: 'DOM', sideHint: 'E' },
  { iata: 'GOB', icao: 'HAGB', name: 'Robe / Goba', region: 'DOM', sideHint: 'E' },
  { iata: 'GDE', icao: 'HAGO', name: 'Gode', region: 'DOM', sideHint: 'E' },
  { iata: 'SHC', icao: 'HASC', name: 'Shire', region: 'DOM', sideHint: 'W' },

  // East & Horn of Africa
  { iata: 'NBO', icao: 'HKJK', name: 'Nairobi Jomo Kenyatta', region: 'AFR', sideHint: 'E' },
  { iata: 'MBA', icao: 'HKMO', name: 'Mombasa', region: 'AFR', sideHint: 'E' },
  { iata: 'JIB', icao: 'HDAM', name: 'Djibouti Ambouli', region: 'AFR', sideHint: 'E' },
  { iata: 'EBB', icao: 'HUEN', name: 'Entebbe', region: 'AFR', sideHint: 'W' },
  { iata: 'KGL', icao: 'HRYR', name: 'Kigali', region: 'AFR', sideHint: 'W' },
  { iata: 'DAR', icao: 'HTDA', name: 'Dar es Salaam', region: 'AFR', sideHint: 'E' },
  { iata: 'JRO', icao: 'HTKJ', name: 'Kilimanjaro', region: 'AFR', sideHint: 'E' },
  { iata: 'ZNZ', icao: 'HTZA', name: 'Zanzibar', region: 'AFR', sideHint: 'E' },
  { iata: 'ASM', icao: 'HHAS', name: 'Asmara', region: 'AFR', sideHint: 'W' },
  { iata: 'MGQ', icao: 'HCMM', name: 'Mogadishu', region: 'AFR', sideHint: 'E' },
  { iata: 'HGA', icao: 'HCMH', name: 'Hargeisa', region: 'AFR', sideHint: 'E' },
  { iata: 'JUB', icao: 'HJJJ', name: 'Juba', region: 'AFR', sideHint: 'W' },
  { iata: 'KRT', icao: 'HSSK', name: 'Khartoum', region: 'AFR', sideHint: 'W' },
  { iata: 'PZU', icao: 'HSPN', name: 'Port Sudan', region: 'AFR', sideHint: 'W' },
  { iata: 'SEZ', icao: 'FSIA', name: 'Mahe Seychelles', region: 'AFR', sideHint: 'E' },
  { iata: 'TNR', icao: 'FMMI', name: 'Antananarivo', region: 'AFR', sideHint: 'E' },
  { iata: 'MRU', icao: 'FIMP', name: 'Mauritius', region: 'AFR', sideHint: 'E' },

  // Southern, West, Central & North Africa
  { iata: 'JNB', icao: 'FAOR', name: 'Johannesburg OR Tambo', region: 'AFR', sideHint: 'W' },
  { iata: 'CPT', icao: 'FACT', name: 'Cape Town', region: 'AFR', sideHint: 'W' },
  { iata: 'LUN', icao: 'FLKK', name: 'Lusaka', region: 'AFR', sideHint: 'W' },
  { iata: 'HRE', icao: 'FVHA', name: 'Harare', region: 'AFR', sideHint: 'W' },
  { iata: 'LLW', icao: 'FWKI', name: 'Lilongwe', region: 'AFR', sideHint: 'E' },
  { iata: 'MPM', icao: 'FQMA', name: 'Maputo', region: 'AFR', sideHint: 'E' },
  { iata: 'LOS', icao: 'DNMM', name: 'Lagos Murtala Muhammed', region: 'AFR', sideHint: 'W' },
  { iata: 'ABV', icao: 'DNAA', name: 'Abuja', region: 'AFR', sideHint: 'W' },
  { iata: 'KAN', icao: 'DNKN', name: 'Kano', region: 'AFR', sideHint: 'W' },
  { iata: 'ACC', icao: 'DGAA', name: 'Accra Kotoka', region: 'AFR', sideHint: 'W' },
  { iata: 'DSS', icao: 'GOBD', name: 'Dakar Blaise Diagne', region: 'AFR', sideHint: 'W' },
  { iata: 'FIH', icao: 'FZAA', name: 'Kinshasa', region: 'AFR', sideHint: 'W' },
  { iata: 'LAD', icao: 'FNLU', name: 'Luanda', region: 'AFR', sideHint: 'W' },
  { iata: 'DLA', icao: 'FKKD', name: 'Douala', region: 'AFR', sideHint: 'W' },
  { iata: 'NDJ', icao: 'FTTJ', name: "N'Djamena", region: 'AFR', sideHint: 'W' },
  { iata: 'CAI', icao: 'HECA', name: 'Cairo', region: 'AFR', sideHint: 'W' },
  { iata: 'MUB', icao: 'FBMN', name: 'Maun', region: 'AFR', sideHint: 'W' },
  { iata: 'COO', icao: 'DBBB', name: 'Cotonou', region: 'AFR', sideHint: 'W' },
  { iata: 'VFA', icao: 'FVFA', name: 'Victoria Falls', region: 'AFR', sideHint: 'W' },
  { iata: 'LFW', icao: 'DXXX', name: 'Lome', region: 'AFR', sideHint: 'W' },
  { iata: 'WDH', icao: 'FYWH', name: 'Windhoek Hosea Kutako', region: 'AFR', sideHint: 'W' },

  // Middle East
  { iata: 'DXB', icao: 'OMDB', name: 'Dubai', region: 'ME', sideHint: 'E' },
  { iata: 'AUH', icao: 'OMAA', name: 'Abu Dhabi', region: 'ME', sideHint: 'E' },
  { iata: 'DOH', icao: 'OTHH', name: 'Doha Hamad', region: 'ME', sideHint: 'E' },
  { iata: 'RUH', icao: 'OERK', name: 'Riyadh', region: 'ME', sideHint: 'E' },
  { iata: 'JED', icao: 'OEJN', name: 'Jeddah', region: 'ME', sideHint: 'W' },
  { iata: 'DMM', icao: 'OEDF', name: 'Dammam', region: 'ME', sideHint: 'E' },
  { iata: 'KWI', icao: 'OKBK', name: 'Kuwait', region: 'ME', sideHint: 'E' },
  { iata: 'MCT', icao: 'OOMS', name: 'Muscat', region: 'ME', sideHint: 'E' },
  { iata: 'AMM', icao: 'OJAI', name: 'Amman', region: 'ME', sideHint: 'W' },
  { iata: 'BEY', icao: 'OLBA', name: 'Beirut', region: 'ME', sideHint: 'W' },

  // Europe
  { iata: 'LHR', icao: 'EGLL', name: 'London Heathrow', region: 'EUR', sideHint: 'W' },
  { iata: 'CDG', icao: 'LFPG', name: 'Paris CDG', region: 'EUR', sideHint: 'W' },
  { iata: 'FRA', icao: 'EDDF', name: 'Frankfurt', region: 'EUR', sideHint: 'W' },
  { iata: 'BRU', icao: 'EBBR', name: 'Brussels', region: 'EUR', sideHint: 'W' },
  { iata: 'FCO', icao: 'LIRF', name: 'Rome Fiumicino', region: 'EUR', sideHint: 'W' },
  { iata: 'MXP', icao: 'LIMC', name: 'Milan Malpensa', region: 'EUR', sideHint: 'W' },
  { iata: 'IST', icao: 'LTFM', name: 'Istanbul', region: 'EUR', sideHint: 'W' },
  { iata: 'ATH', icao: 'LGAV', name: 'Athens', region: 'EUR', sideHint: 'W' },
  { iata: 'ARN', icao: 'ESSA', name: 'Stockholm Arlanda', region: 'EUR', sideHint: 'W' },
  { iata: 'VIE', icao: 'LOWW', name: 'Vienna', region: 'EUR', sideHint: 'W' },
  { iata: 'GVA', icao: 'LSGG', name: 'Geneva', region: 'EUR', sideHint: 'W' },

  // Asia
  { iata: 'BOM', icao: 'VABB', name: 'Mumbai', region: 'ASIA', sideHint: 'E' },
  { iata: 'DEL', icao: 'VIDP', name: 'Delhi', region: 'ASIA', sideHint: 'E' },
  { iata: 'BLR', icao: 'VOBL', name: 'Bengaluru', region: 'ASIA', sideHint: 'E' },
  { iata: 'BKK', icao: 'VTBS', name: 'Bangkok', region: 'ASIA', sideHint: 'E' },
  { iata: 'SIN', icao: 'WSSS', name: 'Singapore', region: 'ASIA', sideHint: 'E' },
  { iata: 'CAN', icao: 'ZGGG', name: 'Guangzhou Baiyun', region: 'ASIA', sideHint: 'E' },
  { iata: 'SZX', icao: 'ZGSZ', name: 'Shenzhen Baoan', region: 'ASIA', sideHint: 'E' },
  { iata: 'PEK', icao: 'ZBAA', name: 'Beijing Capital', region: 'ASIA', sideHint: 'E' },
  { iata: 'PVG', icao: 'ZSPD', name: 'Shanghai Pudong', region: 'ASIA', sideHint: 'E' },
  { iata: 'HKG', icao: 'VHHH', name: 'Hong Kong', region: 'ASIA', sideHint: 'E' },
  { iata: 'ICN', icao: 'RKSI', name: 'Seoul Incheon', region: 'ASIA', sideHint: 'E' },
  { iata: 'NRT', icao: 'RJAA', name: 'Tokyo Narita', region: 'ASIA', sideHint: 'E' },

  // Americas
  { iata: 'IAD', icao: 'KIAD', name: 'Washington Dulles', region: 'AMER', sideHint: 'W' },
  { iata: 'JFK', icao: 'KJFK', name: 'New York JFK', region: 'AMER', sideHint: 'W' },
  { iata: 'YYZ', icao: 'CYYZ', name: 'Toronto Pearson', region: 'AMER', sideHint: 'W' },
  { iata: 'GRU', icao: 'SBGR', name: 'Sao Paulo Guarulhos', region: 'AMER', sideHint: 'W' },
  { iata: 'ORD', icao: 'KORD', name: 'Chicago O Hare', region: 'AMER', sideHint: 'W' },
];

const IATA_TO_ENTRY = new Map<string, AirportCodeEntry>();
const ICAO_TO_ENTRY = new Map<string, AirportCodeEntry>();

for (const entry of AIRPORT_CODES) {
  IATA_TO_ENTRY.set(entry.iata, entry);
  ICAO_TO_ENTRY.set(entry.icao, entry);
}

export interface AirportResolution {
  code: string;
  converted: boolean;
  unknown: boolean;
  entry?: AirportCodeEntry;
}

/**
 * Resolves an airport code input (3-letter IATA or 4-letter ICAO).
 * Never guesses unknown codes; returns unknown: true so the UI flags it for manual review.
 */
export function resolveAirportCode(raw: string): AirportResolution {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) {
    return { code: '', converted: false, unknown: true };
  }
  const byIata = IATA_TO_ENTRY.get(cleaned);
  if (byIata) {
    return { code: byIata.icao, converted: true, unknown: false, entry: byIata };
  }
  const byIcao = ICAO_TO_ENTRY.get(cleaned);
  if (byIcao) {
    return { code: byIcao.icao, converted: false, unknown: false, entry: byIcao };
  }
  return { code: cleaned, converted: false, unknown: true };
}

export function getAirportEntryByIcao(icao: string): AirportCodeEntry | undefined {
  return ICAO_TO_ENTRY.get(icao.trim().toUpperCase());
}

export interface AircraftTypeResolution {
  icao: string;
  wakeCategory: 'L' | 'M' | 'H' | 'J';
  converted: boolean;
  unknown: boolean;
}

const AIRCRAFT_EQUIP_MAP: Record<string, { icao: string; wake: 'L' | 'M' | 'H' | 'J' }> = {
  // Boeing 737 family (IATA -> ICAO)
  '738': { icao: 'B738', wake: 'M' },
  '73H': { icao: 'B738', wake: 'M' },
  '73W': { icao: 'B737', wake: 'M' },
  '73G': { icao: 'B737', wake: 'M' },
  '737': { icao: 'B737', wake: 'M' },
  '739': { icao: 'B739', wake: 'M' },
  '7M8': { icao: 'B38M', wake: 'M' },
  '7M9': { icao: 'B39M', wake: 'M' },
  // Boeing 787 / 777 / 767 family
  '788': { icao: 'B788', wake: 'H' },
  '789': { icao: 'B789', wake: 'H' },
  '781': { icao: 'B78X', wake: 'H' },
  '763': { icao: 'B763', wake: 'H' },
  '76W': { icao: 'B763', wake: 'H' },
  '76F': { icao: 'B763', wake: 'H' },
  '772': { icao: 'B772', wake: 'H' },
  '77L': { icao: 'B77L', wake: 'H' },
  '77W': { icao: 'B77W', wake: 'H' },
  '77F': { icao: 'B77L', wake: 'H' },
  '77X': { icao: 'B77L', wake: 'H' },
  // Airbus A350 / A320 family
  '359': { icao: 'A359', wake: 'H' },
  '351': { icao: 'A35K', wake: 'H' },
  '35K': { icao: 'A35K', wake: 'H' },
  '332': { icao: 'A332', wake: 'H' },
  '333': { icao: 'A333', wake: 'H' },
  '320': { icao: 'A320', wake: 'M' },
  '321': { icao: 'A321', wake: 'M' },
  '32N': { icao: 'A20N', wake: 'M' },
  // Dash 8 / Turboprop
  DH4: { icao: 'DH8D', wake: 'M' },
  DH8: { icao: 'DH8D', wake: 'M' },
  Q400: { icao: 'DH8D', wake: 'M' },
  Q4: { icao: 'DH8D', wake: 'M' },
};

const ICAO_TYPE_WAKE: Record<string, 'L' | 'M' | 'H' | 'J'> = {
  B737: 'M',
  B738: 'M',
  B739: 'M',
  B38M: 'M',
  B39M: 'M',
  B763: 'H',
  B772: 'H',
  B77L: 'H',
  B77W: 'H',
  B788: 'H',
  B789: 'H',
  B78X: 'H',
  A320: 'M',
  A321: 'M',
  A20N: 'M',
  A332: 'H',
  A333: 'H',
  A359: 'H',
  A35K: 'H',
  DH8D: 'M',
  C172: 'L',
  A388: 'J',
};

/**
 * Converts IATA equipment codes from Excel advisory lists (e.g. 738, 7M8, 73W, 359)
 * into ICAO aircraft type designators and wake categories. Flags unknown codes cleanly.
 */
export function resolveAircraftType(raw: string): AircraftTypeResolution {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return { icao: 'UNKN', wakeCategory: 'M', converted: false, unknown: true };

  const mapped = AIRCRAFT_EQUIP_MAP[cleaned];
  if (mapped) {
    return { icao: mapped.icao, wakeCategory: mapped.wake, converted: true, unknown: false };
  }
  const knownWake = ICAO_TYPE_WAKE[cleaned];
  if (knownWake) {
    return { icao: cleaned, wakeCategory: knownWake, converted: false, unknown: false };
  }
  return { icao: cleaned, wakeCategory: 'M', converted: false, unknown: true };
}
