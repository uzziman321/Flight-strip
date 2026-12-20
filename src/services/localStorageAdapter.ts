import { DEFAULT_CONFIG } from '../domain/constants';
import {
  ActorContext,
  AuditEvent,
  CoordinationMessage,
  CoordinationRequest,
  HandoverRecord,
  PositionRole,
  Strip,
  StripKind,
  SystemConfig,
  UserProfile,
} from '../domain/types';
import { MemoryStripRepository } from './memoryAdapter';

const STORAGE_KEY = 'haab_efs_local_state_v1';

interface PersistedState {
  strips: Strip[];
  coordination: CoordinationRequest[];
  handovers: HandoverRecord[];
  coordMessages: CoordinationMessage[];
  auditEvents: AuditEvent[];
  config: SystemConfig;
  users: UserProfile[];
}

function mergeConfig(raw?: Partial<SystemConfig>): SystemConfig {
  if (!raw) return structuredClone(DEFAULT_CONFIG);
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    frequencies: { ...DEFAULT_CONFIG.frequencies, ...(raw.frequencies ?? {}) },
    rules: { ...DEFAULT_CONFIG.rules, ...(raw.rules ?? {}) },
    westEastRules: { ...DEFAULT_CONFIG.westEastRules, ...(raw.westEastRules ?? {}) },
    handoverConfig: { ...DEFAULT_CONFIG.handoverConfig, ...(raw.handoverConfig ?? {}) },
    ssrAllotments: Array.isArray(raw.ssrAllotments) ? raw.ssrAllotments : DEFAULT_CONFIG.ssrAllotments,
    neighbourFirs: Array.isArray(raw.neighbourFirs) ? raw.neighbourFirs : DEFAULT_CONFIG.neighbourFirs,
  };
}

/**
 * Local-only StripRepository backed by localStorage, reusing all atomic guards,
 * two-step handover state machine, Doc 4444 coordination messages, and audit
 * logging from MemoryStripRepository.
 */
export class LocalStorageStripRepository extends MemoryStripRepository {
  override readonly backendName = 'Local Storage';

  constructor(private readonly storageKey: string = STORAGE_KEY) {
    super();
    this.hydrate();
  }

  private hydrate(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.strips)) {
        for (const s of parsed.strips) {
          if (s && s.id) this.strips.set(s.id, s);
        }
      }
      if (Array.isArray(parsed.coordination)) {
        for (const c of parsed.coordination) {
          if (c && c.id) this.coordination.set(c.id, c);
        }
      }
      if (Array.isArray(parsed.handovers)) {
        for (const h of parsed.handovers) {
          if (h && h.id) this.handovers.set(h.id, h);
        }
      }
      if (Array.isArray(parsed.coordMessages)) {
        for (const m of parsed.coordMessages) {
          if (m && m.id) this.coordMessages.set(m.id, m);
        }
      }
      if (Array.isArray(parsed.auditEvents)) {
        this.auditEvents = parsed.auditEvents;
      }
      if (parsed.config) {
        this.config = mergeConfig(parsed.config);
      }
      if (Array.isArray(parsed.users)) {
        for (const u of parsed.users) {
          if (u && u.uid) this.users.set(u.uid, u);
        }
      }
      const schemeMigrationKey = 'haab_efs_default_briefing_v1';
      if (localStorage.getItem(schemeMigrationKey) !== '1') {
        localStorage.setItem(schemeMigrationKey, '1');
        if (this.config.colourScheme === 'unit_deck') {
          this.config = { ...this.config, colourScheme: 'briefing' };
          this.persist();
        }
      }
      const ovfMigrationKey = 'haab_efs_keep_two_ovf_v1';
      if (localStorage.getItem(ovfMigrationKey) !== '1') {
        localStorage.setItem(ovfMigrationKey, '1');
        const removedIds = new Set<string>();
        for (const [id, strip] of this.strips.entries()) {
          if (strip.kind === StripKind.OVERFLIGHT && strip.callsign !== 'UAE721' && strip.callsign !== 'QTR1341') {
            removedIds.add(id);
            this.strips.delete(id);
          }
        }
        if (removedIds.size > 0) {
          for (const [id, ho] of this.handovers.entries()) {
            if (removedIds.has(ho.stripId)) this.handovers.delete(id);
          }
          for (const [id, req] of this.coordination.entries()) {
            if (removedIds.has(req.stripId)) this.coordination.delete(id);
          }
          for (const [id, msg] of this.coordMessages.entries()) {
            if (removedIds.has(msg.stripId)) this.coordMessages.delete(id);
          }
          this.persist();
        }
      }
      const freqMigrationKey = 'haab_efs_clean_tbd_freqs_v1';
      if (localStorage.getItem(freqMigrationKey) !== '1') {
        localStorage.setItem(freqMigrationKey, '1');
        const nextApproach = this.config.frequencies.approach === '97 (TBD)'
          ? '97'
          : this.config.frequencies.approach;
        const nextArea = this.config.frequencies.area === 'TBD (local agreement)'
          ? ''
          : this.config.frequencies.area;
        if (nextApproach !== this.config.frequencies.approach || nextArea !== this.config.frequencies.area) {
          this.config = {
            ...this.config,
            frequencies: { ...this.config.frequencies, approach: nextApproach, area: nextArea },
          };
          this.persist();
        }
      }
    } catch {
      // Ignore corrupt localStorage payloads and start cleanly
    }
  }

  private persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const payload: PersistedState = {
        strips: Array.from(this.strips.values()),
        coordination: Array.from(this.coordination.values()),
        handovers: Array.from(this.handovers.values()),
        coordMessages: Array.from(this.coordMessages.values()),
        auditEvents: this.auditEvents.slice(-500),
        config: this.config,
        users: Array.from(this.users.values()),
      };
      localStorage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or privacy-mode errors
    }
  }

  protected override emit(): void {
    this.persist();
    super.emit();
  }

  override async ensureUserProfile(actor: ActorContext): Promise<UserProfile> {
    const profile = await super.ensureUserProfile(actor);
    this.persist();
    return profile;
  }

  override async updateUserPosition(actor: ActorContext, positionRole: PositionRole): Promise<UserProfile> {
    const updated = await super.updateUserPosition(actor, positionRole);
    this.persist();
    return updated;
  }
}
