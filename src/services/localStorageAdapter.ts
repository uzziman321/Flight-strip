import { DEFAULT_CONFIG } from '../domain/constants';
import {
  ActorContext,
  AuditEvent,
  CoordinationMessage,
  CoordinationRequest,
  HandoverRecord,
  PositionRole,
  Strip,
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
