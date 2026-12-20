import { DEFAULT_CONFIG, EMERGENCY_SQUAWKS } from '../domain/constants';
import {
  canCorrectLastStep,
  canEditStripField,
  canTransitionStrip,
  getOwnerForState,
  nowUtcHhmm,
  sanitizeStripForWrite,
  validateRunway,
  validateSquawk,
  validateStripForFirestore,
} from '../domain/rules';
import {
  checkCplLeadTime,
  getTimeoutSecondsForType,
  getTransitionRule,
} from '../domain/transitions';
import {
  ActorContext,
  ArrivalState,
  AuditEvent,
  CoordinationMessage,
  CoordinationRequest,
  CoordMessageType,
  DepartureState,
  HandoverRecord,
  HandoverState,
  LocalState,
  PositionRole,
  Strip,
  StripKind,
  StripState,
  SystemConfig,
  TransitionResult,
  UserProfile,
} from '../domain/types';
import { RepositoryCallbacks, StripRepository } from './storageAdapter';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * In-memory StripRepository implementing identical atomic version/state/owner
 * conflict checks, two-step handover state machine (REQUESTED -> PENDING -> ACCEPTED),
 * Doc 4444 coordination messages (EST/CPL/ACP/LAM/CDN/CNL), timeout escalation,
 * degraded voice fallback, and immutable audit logging.
 */
export class MemoryStripRepository implements StripRepository {
  readonly backendName: string = 'In-Memory Adapter';

  protected strips = new Map<string, Strip>();
  protected coordination = new Map<string, CoordinationRequest>();
  protected handovers = new Map<string, HandoverRecord>();
  protected coordMessages = new Map<string, CoordinationMessage>();
  protected auditEvents: AuditEvent[] = [];
  protected config: SystemConfig = structuredClone(DEFAULT_CONFIG);
  protected users = new Map<string, UserProfile>();
  protected listeners = new Set<RepositoryCallbacks>();
  protected connectionStatus: 'online' | 'degraded' | 'offline' = 'online';

  /** Optional hook to simulate async network latency during concurrency tests */
  private commitGate: (() => Promise<void>) | null = null;

  setCommitGate(gate: (() => Promise<void>) | null): void {
    this.commitGate = gate;
  }

  setConnectionStatus(status: 'online' | 'degraded' | 'offline'): void {
    this.connectionStatus = status;
    this.emit();
  }

  getStripsSnapshot(): Strip[] {
    return Array.from(this.strips.values()).map((s) => structuredClone(s));
  }

  getHandoversSnapshot(): HandoverRecord[] {
    return Array.from(this.handovers.values()).map((h) => structuredClone(h));
  }

  getCoordMessagesSnapshot(): CoordinationMessage[] {
    return Array.from(this.coordMessages.values()).map((m) => structuredClone(m));
  }

  getAuditSnapshot(): AuditEvent[] {
    return this.auditEvents.map((e) => structuredClone(e));
  }

  getConfigSnapshot(): SystemConfig {
    return structuredClone(this.config);
  }

  getCoordinationSnapshot(): CoordinationRequest[] {
    return Array.from(this.coordination.values()).map((c) => structuredClone(c));
  }

  protected emit(): void {
    const strips = this.getStripsSnapshot();
    const coord = this.getCoordinationSnapshot();
    const handovers = this.getHandoversSnapshot();
    const messages = this.getCoordMessagesSnapshot();
    const audit = this.getAuditSnapshot().sort((a, b) => b.timestampUtc.localeCompare(a.timestampUtc));
    const cfg = this.getConfigSnapshot();
    for (const cb of this.listeners) {
      cb.onStrips(strips);
      cb.onCoordination(coord);
      cb.onHandovers?.(handovers);
      cb.onCoordMessages?.(messages);
      cb.onAuditEvents(audit);
      cb.onConfig(cfg);
      cb.onConnection({
        status: this.connectionStatus,
        fromCache: this.connectionStatus !== 'online',
        lastSyncUtc: new Date().toISOString(),
      });
    }
  }

  private appendAudit(ev: Omit<AuditEvent, 'id' | 'facility' | 'timestampUtc'>): void {
    this.auditEvents.push({
      id: makeId('ev'),
      facility: 'HAAB',
      timestampUtc: new Date().toISOString(),
      ...ev,
    });
  }

  subscribe(callbacks: RepositoryCallbacks): () => void {
    this.listeners.add(callbacks);
    this.emit();
    return () => {
      this.listeners.delete(callbacks);
    };
  }

  async ensureUserProfile(actor: ActorContext): Promise<UserProfile> {
    const existing = this.users.get(actor.uid);
    if (existing) return existing;
    const profile: UserProfile = {
      uid: actor.uid,
      displayName: actor.displayName,
      email: actor.email,
      positionRole: actor.positionRole,
      isAdmin: Boolean(actor.isAdmin),
      updatedAt: new Date().toISOString(),
    };
    this.users.set(actor.uid, profile);
    return profile;
  }

  async updateUserPosition(actor: ActorContext, positionRole: PositionRole): Promise<UserProfile> {
    const prev = await this.ensureUserProfile(actor);
    const updated: UserProfile = {
      ...prev,
      positionRole,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(actor.uid, updated);
    return updated;
  }

  async transitionStrip(params: {
    stripId: string;
    expectedState: StripState;
    expectedOwner: Strip['owner'];
    expectedVersion: number;
    targetState: StripState;
    actor: ActorContext;
    note?: string;
    transferPoint?: string;
    transferTimeUtc?: string;
    manualVoiceFallback?: boolean;
    confirmed?: boolean;
  }): Promise<TransitionResult> {
    if (this.commitGate) {
      await this.commitGate();
    }

    const current = this.strips.get(params.stripId);
    if (!current) {
      return { ok: false, error: `Strip ${params.stripId} not found.` };
    }

    // Block digital handovers when connection is lost (unless manual voice fallback recorded)
    if (this.connectionStatus === 'offline' && !params.manualVoiceFallback) {
      const reason = 'Connection lost — digital handovers blocked. Switch to manual voice coordination fallback to record verbally coordinated actions.';
      this.appendAudit({
        stripId: current.id,
        callsign: current.callsign,
        action: 'REFUSED_ACTION',
        actorUid: params.actor.uid,
        actorName: params.actor.displayName,
        actorRole: params.actor.positionRole,
        fromState: current.state,
        toState: params.targetState,
        detail: reason,
      });
      this.emit();
      return { ok: false, error: reason };
    }

    // Edit lock guard
    if (current.editingByUid && current.editingByUid !== params.actor.uid) {
      const reason = `${current.callsign} is currently being edited by ${current.editingByName || 'another controller'} (${current.editingField || 'field'}). Try again once saved.`;
      return { ok: false, conflict: true, error: reason };
    }

    // Optimistic concurrency check: exact state, owner, and version must match
    if (
      current.state !== params.expectedState ||
      current.owner !== params.expectedOwner ||
      current.version !== params.expectedVersion
    ) {
      this.appendAudit({
        stripId: current.id,
        callsign: current.callsign,
        action: 'REFUSED_ACTION',
        actorUid: params.actor.uid,
        actorName: params.actor.displayName,
        actorRole: params.actor.positionRole,
        fromState: current.state,
        toState: params.targetState,
        detail: `Handover conflict: expected ${params.expectedState} (v${params.expectedVersion}), actual ${current.state} (v${current.version}).`,
      });
      this.emit();
      return {
        ok: false,
        conflict: true,
        strip: structuredClone(current),
        error: `Conflict: ${current.callsign} was already moved to ${current.state} (owner: ${current.owner}, v${current.version}). Refresh and retry.`,
      };
    }

    const guard = canTransitionStrip(
      current,
      params.targetState,
      params.actor.positionRole,
      this.getStripsSnapshot(),
      this.config,
    );
    if (!guard.allowed) {
      this.appendAudit({
        stripId: current.id,
        callsign: current.callsign,
        action: 'REFUSED_ACTION',
        actorUid: params.actor.uid,
        actorName: params.actor.displayName,
        actorRole: params.actor.positionRole,
        fromState: current.state,
        toState: params.targetState,
        detail: guard.reason ?? 'Transition refused by guard.',
      });
      this.emit();
      return { ok: false, error: guard.reason };
    }

    const rule = getTransitionRule(current.kind, current.state, params.targetState)!;
    const nowIso = new Date().toISOString();
    const hhmm = nowUtcHhmm();
    const isTraining = Boolean(current.isTraining || current.kind === StripKind.LOCAL);
    const voiceFallback = Boolean(params.manualVoiceFallback || this.config.handoverConfig.degradedMode);

    // Inter-unit or same-unit ownership handover -> two-step machine!
    const needsHandover = rule.receivingRole !== null;
    const autoAcceptSameUnit =
      rule.handoverType === 'SAME_UNIT' && this.config.handoverConfig.sameUnitAutoAccept;

    if (needsHandover && !autoAcceptSameUnit) {
      const handoverId = makeId('ho');
      const timeoutSeconds = getTimeoutSecondsForType(rule.handoverType, this.config);
      const expiresAtUtc = new Date(Date.now() + timeoutSeconds * 1000).toISOString();
      const transferPoint = params.transferPoint ?? current.transferPoint ?? null;
      const transferTimeUtc = params.transferTimeUtc ?? current.transferTimeUtc ?? null;

      let coordMessage: CoordinationMessage | undefined;
      if (rule.requiredMessage && !isTraining) {
        const lead = checkCplLeadTime(current, this.config);
        coordMessage = {
          id: makeId('msg'),
          facility: 'HAAB',
          stripId: current.id,
          callsign: current.callsign,
          type: rule.requiredMessage,
          fromUnit: params.actor.positionRole,
          toUnit: rule.receivingRole!,
          neighbourFirCode: current.externalFirCode ?? null,
          transferPoint,
          estimatedTimeUtc: transferTimeUtc || current.estimatedTime || null,
          clearedLevel: current.clearedLevel || current.requestedLevel || null,
          squawk: current.squawk || null,
          route: current.route,
          status: 'SENT',
          isSimulatedTraining: false,
          manualVoiceFallback: voiceFallback,
          leadTimeMinutes: lead.leadTimeMinutes,
          leadTimeLateWarning: lead.isLate,
          createdAtUtc: nowIso,
          createdByUid: params.actor.uid,
          createdByRole: params.actor.positionRole,
          respondedAtUtc: '',
          respondedByUid: '',
          respondedByRole: '',
          note: params.note || `${rule.requiredMessage} for ${rule.toState}`,
        };
        this.coordMessages.set(coordMessage.id, coordMessage);
        this.appendAudit({
          stripId: current.id,
          callsign: current.callsign,
          action: 'COORD_MSG_SENT',
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          actorRole: params.actor.positionRole,
          fromState: current.state,
          toState: params.targetState,
          detail: `${coordMessage.type} sent ${coordMessage.fromUnit} -> ${coordMessage.toUnit}${voiceFallback ? ' [VOICE FALLBACK]' : ''}${lead.isLate ? ' [LATE WARNING]' : ''}`,
        });
      }

      const handover: HandoverRecord = {
        id: handoverId,
        facility: 'HAAB',
        stripId: current.id,
        callsign: current.callsign,
        fromState: current.state,
        toState: params.targetState,
        fromOwner: current.owner as PositionRole,
        toOwner: rule.receivingRole!,
        status: HandoverState.PENDING,
        handoverType: rule.handoverType,
        requiredMessage: rule.requiredMessage,
        coordMessageId: coordMessage?.id ?? null,
        transferPoint,
        transferTimeUtc,
        requestedAtUtc: nowIso,
        expiresAtUtc,
        timeoutSeconds,
        requestedByUid: params.actor.uid,
        requestedByRole: params.actor.positionRole,
        respondedAtUtc: '',
        respondedByUid: '',
        respondedByRole: '',
        reason: params.note || '',
        escalatedToSupervisor: false,
        isSimulatedTraining: isTraining,
        manualVoiceFallback: voiceFallback,
      };
      this.handovers.set(handover.id, handover);

      // Sender RETAINS ownership while PENDING
      const pendingStrip = sanitizeStripForWrite({
        ...current,
        pendingHandoverId: handover.id,
        pendingToOwner: rule.receivingRole!,
        pendingToState: params.targetState,
        pendingHandoverStatus: HandoverState.PENDING,
        transferPoint: transferPoint ?? current.transferPoint,
        transferTimeUtc: transferTimeUtc ?? current.transferTimeUtc,
        degradedVoiceCoord: voiceFallback || current.degradedVoiceCoord,
        version: current.version + 1,
        updatedAt: nowIso,
      });
      this.strips.set(pendingStrip.id, pendingStrip);

      this.appendAudit({
        stripId: pendingStrip.id,
        callsign: pendingStrip.callsign,
        action: voiceFallback ? 'VOICE_FALLBACK' : 'HANDOVER_REQUEST',
        actorUid: params.actor.uid,
        actorName: params.actor.displayName,
        actorRole: params.actor.positionRole,
        fromState: current.state,
        toState: params.targetState,
        detail: `Transferring to ${rule.receivingRole} (PENDING acceptance, timeout ${timeoutSeconds}s)${isTraining ? ' [TRAINING SIM]' : ''}${voiceFallback ? ' [VOICE]' : ''}`,
      });
      this.emit();

      return {
        ok: true,
        pendingAcceptance: true,
        strip: pendingStrip,
        handover,
        coordMessage,
        warnings: guard.warnings,
      };
    }

    // Immediate commit (single-position internal advance OR same-unit autoAccept)
    const nextOwner = rule.newOwner;
    const updated: Strip = sanitizeStripForWrite({
      ...current,
      previousState: current.state,
      previousOwner: current.owner === 'CLOSED' ? current.previousOwner : current.owner,
      state: params.targetState,
      owner: nextOwner,
      pendingHandoverId: null,
      pendingToOwner: null,
      pendingToState: null,
      pendingHandoverStatus: null,
      timestamps: {
        ...current.timestamps,
        [params.targetState]: nowIso,
      },
      lastTransfer: needsHandover
        ? {
            transferPoint: params.transferPoint ?? current.transferPoint ?? null,
            transferTimeUtc: params.transferTimeUtc ?? current.transferTimeUtc ?? null,
            transferLevel: current.clearedLevel || current.requestedLevel || null,
            transferringUnit: current.owner as PositionRole,
            acceptingUnit: nextOwner,
            acceptedAtUtc: nowIso,
            requiredMessage: null,
            messageId: null,
            method: voiceFallback ? 'VOICE_FALLBACK' : 'DIGITAL',
          }
        : current.lastTransfer ?? null,
      actualTime:
        (current.kind === StripKind.DEPARTURE && params.targetState === DepartureState.AIRBORNE) ||
        (current.kind === StripKind.ARRIVAL && params.targetState === ArrivalState.LANDED) ||
        (current.kind === StripKind.LOCAL && params.targetState === LocalState.AIRBORNE)
          ? hhmm
          : current.actualTime,
      startupTime:
        current.kind === StripKind.DEPARTURE && params.targetState === DepartureState.START_UP
          ? { requested: current.startupTime.requested || hhmm, issued: hhmm }
          : current.startupTime,
      accRequestTime:
        current.kind === StripKind.DEPARTURE && params.targetState === DepartureState.CLEARED
          ? { requested: current.accRequestTime.requested || hhmm, issued: hhmm }
          : current.accRequestTime,
      degradedVoiceCoord: voiceFallback || current.degradedVoiceCoord,
      version: current.version + 1,
      updatedAt: nowIso,
    });

    this.strips.set(updated.id, updated);
    this.appendAudit({
      stripId: updated.id,
      callsign: updated.callsign,
      action: 'TRANSITION',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: current.state,
      toState: updated.state,
      detail:
        params.note ||
        `${autoAcceptSameUnit ? 'Same-unit autoAccept ' : ''}${current.owner} -> ${updated.owner}${guard.warnings?.length ? ` [${guard.warnings.join('; ')}]` : ''}`,
    });
    this.emit();

    return { ok: true, strip: updated, warnings: guard.warnings };
  }

  async acceptHandover(params: {
    handoverId: string;
    actor: ActorContext;
    note?: string;
    manualVoiceFallback?: boolean;
  }): Promise<TransitionResult> {
    if (this.commitGate) await this.commitGate();

    const ho = this.handovers.get(params.handoverId);
    if (!ho) return { ok: false, error: 'Handover request not found.' };
    if (ho.status !== HandoverState.PENDING && ho.status !== HandoverState.REQUESTED) {
      return { ok: false, conflict: true, error: `Handover already resolved (${ho.status}).` };
    }
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot accept handovers.' };
    }
    if (params.actor.positionRole !== ho.toOwner && !params.actor.isAdmin) {
      return { ok: false, error: `Only ${ho.toOwner} may accept this handover.` };
    }
    const current = this.strips.get(ho.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    if (current.pendingHandoverId !== ho.id) {
      return { ok: false, conflict: true, error: `Conflict: ${current.callsign} handover state changed.` };
    }

    const rule = getTransitionRule(current.kind, ho.fromState, ho.toState);
    const finalOwner = rule ? rule.newOwner : ho.toOwner;
    const nowIso = new Date().toISOString();
    const hhmm = nowUtcHhmm();

    const updatedHo: HandoverRecord = {
      ...ho,
      status: HandoverState.ACCEPTED,
      respondedAtUtc: nowIso,
      respondedByUid: params.actor.uid,
      respondedByRole: params.actor.positionRole,
      reason: params.note || 'Accepted',
    };
    this.handovers.set(updatedHo.id, updatedHo);

    if (ho.coordMessageId) {
      const msg = this.coordMessages.get(ho.coordMessageId);
      if (msg) {
        this.coordMessages.set(msg.id, {
          ...msg,
          status: 'ACCEPTED',
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          note: params.note || 'ACP',
        });
        this.appendAudit({
          stripId: current.id,
          callsign: current.callsign,
          action: 'COORD_MSG_ACP',
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          actorRole: params.actor.positionRole,
          fromState: ho.fromState,
          toState: ho.toState,
          detail: `ACP received for ${msg.type} from ${params.actor.positionRole}${params.note ? ` (${params.note})` : ''}`,
        });
      }
    }

    const updatedStrip = sanitizeStripForWrite({
      ...current,
      previousState: current.state,
      previousOwner: current.owner === 'CLOSED' ? current.previousOwner : current.owner,
      state: ho.toState,
      owner: finalOwner,
      pendingHandoverId: null,
      pendingToOwner: null,
      pendingToState: null,
      pendingHandoverStatus: null,
      timestamps: {
        ...current.timestamps,
        [ho.toState]: nowIso,
      },
      accCoordinationStatus:
        ho.toState === DepartureState.TO_ACC || ho.toState === DepartureState.TRANSFERRED_OUT
          ? 'CONFIRMED'
          : current.accCoordinationStatus,
      actualTime:
        (current.kind === StripKind.DEPARTURE && ho.toState === DepartureState.AIRBORNE) ||
        (current.kind === StripKind.ARRIVAL && ho.toState === ArrivalState.LANDED) ||
        (current.kind === StripKind.LOCAL && ho.toState === LocalState.AIRBORNE)
          ? hhmm
          : current.actualTime,
      lastTransfer: {
        transferPoint: ho.transferPoint,
        transferTimeUtc: ho.transferTimeUtc,
        transferLevel: current.clearedLevel || current.requestedLevel || null,
        transferringUnit: ho.fromOwner,
        acceptingUnit: ho.toOwner,
        acceptedAtUtc: nowIso,
        requiredMessage: ho.requiredMessage,
        messageId: ho.coordMessageId,
        method: params.manualVoiceFallback || ho.manualVoiceFallback ? 'VOICE_FALLBACK' : 'DIGITAL',
      },
      version: current.version + 1,
      updatedAt: nowIso,
    });
    this.strips.set(updatedStrip.id, updatedStrip);

    this.appendAudit({
      stripId: updatedStrip.id,
      callsign: updatedStrip.callsign,
      action: 'HANDOVER_ACCEPT',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: ho.fromState,
      toState: ho.toState,
      detail: `Accepted ${ho.fromOwner} -> ${finalOwner}${ho.requiredMessage ? ` (${ho.requiredMessage}/ACP)` : ''}${params.note ? ` · ${params.note}` : ''}`,
    });
    this.emit();
    return { ok: true, strip: updatedStrip, handover: updatedHo };
  }

  async rejectHandover(params: {
    handoverId: string;
    actor: ActorContext;
    reason: string;
  }): Promise<TransitionResult> {
    const ho = this.handovers.get(params.handoverId);
    if (!ho) return { ok: false, error: 'Handover request not found.' };
    if (ho.status !== HandoverState.PENDING && ho.status !== HandoverState.REQUESTED) {
      return { ok: false, conflict: true, error: `Handover already resolved (${ho.status}).` };
    }
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot reject handovers.' };
    }
    if (params.actor.positionRole !== ho.toOwner && !params.actor.isAdmin) {
      return { ok: false, error: `Only ${ho.toOwner} may reject this handover.` };
    }
    const current = this.strips.get(ho.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    const nowIso = new Date().toISOString();

    const updatedHo: HandoverRecord = {
      ...ho,
      status: HandoverState.REJECTED,
      respondedAtUtc: nowIso,
      respondedByUid: params.actor.uid,
      respondedByRole: params.actor.positionRole,
      reason: params.reason || 'Rejected by receiving unit',
    };
    this.handovers.set(updatedHo.id, updatedHo);

    if (ho.coordMessageId) {
      const msg = this.coordMessages.get(ho.coordMessageId);
      if (msg) {
        this.coordMessages.set(msg.id, {
          ...msg,
          status: 'REJECTED',
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          note: updatedHo.reason,
        });
      }
    }

    const returned = sanitizeStripForWrite({
      ...current,
      pendingHandoverId: null,
      pendingToOwner: null,
      pendingToState: null,
      pendingHandoverStatus: null,
      version: current.version + 1,
      updatedAt: nowIso,
    });
    this.strips.set(returned.id, returned);

    this.appendAudit({
      stripId: returned.id,
      callsign: returned.callsign,
      action: 'HANDOVER_REJECT',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: ho.fromState,
      toState: ho.fromState,
      detail: `Rejected handover to ${ho.toOwner}: ${updatedHo.reason}`,
    });
    this.emit();
    return { ok: true, strip: returned, handover: updatedHo };
  }

  async cancelHandover(params: {
    handoverId: string;
    actor: ActorContext;
    reason?: string;
  }): Promise<TransitionResult> {
    const ho = this.handovers.get(params.handoverId);
    if (!ho) return { ok: false, error: 'Handover request not found.' };
    if (ho.status !== HandoverState.PENDING && ho.status !== HandoverState.REQUESTED) {
      return { ok: false, conflict: true, error: `Handover already resolved (${ho.status}).` };
    }
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot cancel handovers.' };
    }
    if (params.actor.positionRole !== ho.fromOwner && !params.actor.isAdmin) {
      return { ok: false, error: `Only sending unit (${ho.fromOwner}) may cancel before acceptance.` };
    }
    const current = this.strips.get(ho.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    const nowIso = new Date().toISOString();

    const updatedHo: HandoverRecord = {
      ...ho,
      status: HandoverState.CANCELLED,
      respondedAtUtc: nowIso,
      respondedByUid: params.actor.uid,
      respondedByRole: params.actor.positionRole,
      reason: params.reason || 'Cancelled by sender',
    };
    this.handovers.set(updatedHo.id, updatedHo);

    if (ho.coordMessageId) {
      const msg = this.coordMessages.get(ho.coordMessageId);
      if (msg) {
        this.coordMessages.set(msg.id, {
          ...msg,
          status: 'CANCELLED',
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          note: updatedHo.reason,
        });
      }
    }

    const returned = sanitizeStripForWrite({
      ...current,
      pendingHandoverId: null,
      pendingToOwner: null,
      pendingToState: null,
      pendingHandoverStatus: null,
      version: current.version + 1,
      updatedAt: nowIso,
    });
    this.strips.set(returned.id, returned);

    this.appendAudit({
      stripId: returned.id,
      callsign: returned.callsign,
      action: 'HANDOVER_CANCEL',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: ho.fromState,
      toState: ho.fromState,
      detail: `Cancelled handover to ${ho.toOwner}: ${updatedHo.reason}`,
    });
    this.emit();
    return { ok: true, strip: returned, handover: updatedHo };
  }

  async expireTimedOutHandovers(nowMs: number = Date.now()): Promise<number> {
    let count = 0;
    const nowIso = new Date(nowMs).toISOString();
    for (const ho of this.handovers.values()) {
      if (ho.status !== HandoverState.PENDING) continue;
      if (new Date(ho.expiresAtUtc).getTime() <= nowMs) {
        // NEVER auto-accept on timeout — escalate to supervisor and return to sender
        this.handovers.set(ho.id, {
          ...ho,
          status: HandoverState.TIMED_OUT,
          escalatedToSupervisor: true,
          respondedAtUtc: nowIso,
          reason: `Timed out after ${ho.timeoutSeconds}s — escalated to Supervisor`,
        });
        const strip = this.strips.get(ho.stripId);
        if (strip && strip.pendingHandoverId === ho.id) {
          this.strips.set(strip.id, {
            ...strip,
            pendingHandoverId: null,
            pendingToOwner: null,
            pendingToState: null,
            pendingHandoverStatus: null,
            version: strip.version + 1,
            updatedAt: nowIso,
          });
        }
        this.appendAudit({
          stripId: ho.stripId,
          callsign: ho.callsign,
          action: 'HANDOVER_TIMEOUT',
          actorUid: 'system',
          actorName: 'System Timer',
          actorRole: PositionRole.SUPERVISOR,
          fromState: ho.fromState,
          toState: ho.fromState,
          detail: `Handover ${ho.fromOwner} -> ${ho.toOwner} TIMED_OUT after ${ho.timeoutSeconds}s. Escalated to Supervisor (not auto-accepted).`,
        });
        count += 1;
      }
    }
    if (count > 0) this.emit();
    return count;
  }

  async sendCoordinationMessage(params: {
    stripId: string;
    type: CoordMessageType;
    toUnit: Strip['owner'];
    actor: ActorContext;
    note?: string;
    neighbourFirCode?: string | null;
    transferPoint?: string | null;
    estimatedTimeUtc?: string | null;
    manualVoiceFallback?: boolean;
  }): Promise<{ ok: boolean; message?: CoordinationMessage; warnings?: string[]; error?: string }> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot send coordination messages.' };
    }
    const strip = this.strips.get(params.stripId);
    if (!strip) return { ok: false, error: 'Strip not found.' };
    const isTraining = Boolean(strip.isTraining || strip.kind === StripKind.LOCAL);
    const lead = checkCplLeadTime(strip, this.config);
    const warnings: string[] = [];
    if ((params.type === 'CPL' || params.type === 'EST') && lead.isLate && lead.warning) {
      warnings.push(lead.warning);
    }

    const nowIso = new Date().toISOString();
    const message: CoordinationMessage = {
      id: makeId('msg'),
      facility: 'HAAB',
      stripId: strip.id,
      callsign: strip.callsign,
      type: params.type,
      fromUnit: params.actor.positionRole,
      toUnit: params.toUnit,
      neighbourFirCode: params.neighbourFirCode ?? strip.externalFirCode ?? null,
      transferPoint: params.transferPoint ?? strip.transferPoint ?? null,
      estimatedTimeUtc: params.estimatedTimeUtc ?? strip.transferTimeUtc ?? strip.estimatedTime ?? null,
      clearedLevel: strip.clearedLevel || strip.requestedLevel || null,
      squawk: strip.squawk || null,
      route: strip.route,
      status: isTraining ? 'ACCEPTED' : 'SENT',
      isSimulatedTraining: isTraining,
      manualVoiceFallback: Boolean(params.manualVoiceFallback || this.config.handoverConfig.degradedMode),
      leadTimeMinutes: lead.leadTimeMinutes,
      leadTimeLateWarning: lead.isLate,
      createdAtUtc: nowIso,
      createdByUid: params.actor.uid,
      createdByRole: params.actor.positionRole,
      respondedAtUtc: isTraining ? nowIso : '',
      respondedByUid: isTraining ? 'training_sim' : '',
      respondedByRole: isTraining ? 'EXTERNAL_ACC' : '',
      note: params.note || (isTraining ? 'Simulated training message (not transmitted)' : ''),
    };
    this.coordMessages.set(message.id, message);
    this.appendAudit({
      stripId: strip.id,
      callsign: strip.callsign,
      action: 'COORD_MSG_SENT',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: strip.state,
      toState: strip.state,
      detail: `${message.type} ${message.fromUnit} -> ${message.toUnit}${isTraining ? ' [SIMULATED TRAINING]' : ''}${warnings.length ? ` [${warnings.join('; ')}]` : ''}`,
    });
    this.emit();
    return { ok: true, message, warnings };
  }

  async respondCoordinationMessage(params: {
    messageId: string;
    decision: 'ACP' | 'REJECTED' | 'CNL';
    actor: ActorContext;
    note?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only.' };
    }
    const msg = this.coordMessages.get(params.messageId);
    if (!msg) return { ok: false, error: 'Coordination message not found.' };
    const nowIso = new Date().toISOString();
    const statusMap = { ACP: 'ACCEPTED', REJECTED: 'REJECTED', CNL: 'CANCELLED' } as const;
    this.coordMessages.set(msg.id, {
      ...msg,
      status: statusMap[params.decision],
      respondedAtUtc: nowIso,
      respondedByUid: params.actor.uid,
      respondedByRole: params.actor.positionRole,
      note: params.note ?? msg.note,
    });
    this.appendAudit({
      stripId: msg.stripId,
      callsign: msg.callsign,
      action: params.decision === 'ACP' ? 'COORD_MSG_ACP' : params.decision === 'CNL' ? 'COORD_MSG_CNL' : 'COORD_MSG_REJ',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: '',
      toState: '',
      detail: `${msg.type} -> ${params.decision}${params.note ? `: ${params.note}` : ''}`,
    });
    this.emit();
    return { ok: true };
  }

  async reorderStripInBay(params: {
    stripId: string;
    orderIndex: number;
    actor: ActorContext;
  }): Promise<{ ok: boolean; error?: string }> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot reorder strips.' };
    }
    const current = this.strips.get(params.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    if (current.owner !== params.actor.positionRole) {
      return { ok: false, error: 'Only the strip owner may reorder within a bay.' };
    }
    const nowIso = new Date().toISOString();
    this.strips.set(current.id, {
      ...current,
      orderIndex: params.orderIndex,
      version: current.version + 1,
      updatedAt: nowIso,
    });
    this.appendAudit({
      stripId: current.id,
      callsign: current.callsign,
      action: 'BAY_REORDER',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: current.state,
      toState: current.state,
      detail: `Reordered in bay to position ${params.orderIndex}`,
    });
    this.emit();
    return { ok: true };
  }

  async createLinkedTurnaroundDeparture(params: {
    arrivalStripId: string;
    callsign: string;
    ades: string;
    estimatedTime: string;
    actor: ActorContext;
  }): Promise<{ ok: boolean; strip?: Strip; error?: string }> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR && !params.actor.isAdmin) {
      return { ok: false, error: 'Supervisor is read-only.' };
    }
    const arr = this.strips.get(params.arrivalStripId);
    if (!arr || arr.kind !== StripKind.ARRIVAL) {
      return { ok: false, error: 'Valid arrival strip required for turnaround linkage.' };
    }
    const nowIso = new Date().toISOString();
    const depId = makeId('turn');
    const cleanCs = params.callsign.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const dep: Strip = sanitizeStripForWrite({
      ...arr,
      id: depId,
      callsign: cleanCs,
      kind: StripKind.DEPARTURE,
      adep: 'HAAB',
      ades: params.ades.trim().toUpperCase(),
      estimatedTime: params.estimatedTime,
      actualTime: '',
      sidStar: '',
      runway: '',
      squawk: '',
      state: DepartureState.PLANNED,
      owner: getOwnerForState(StripKind.DEPARTURE, DepartureState.PLANNED),
      timestamps: { [DepartureState.PLANNED]: nowIso },
      coordinationStatus: 'NONE',
      coordinationNote: '',
      accCoordinationStatus: 'NONE',
      pendingHandoverId: null,
      pendingToOwner: null,
      pendingToState: null,
      pendingHandoverStatus: null,
      linkedStripId: arr.id,
      linkedCallsign: arr.callsign,
      stand: arr.stand || '',
      previousState: null,
      previousOwner: null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: params.actor.uid,
      source: 'MANUAL',
    });

    this.strips.set(dep.id, dep);
    this.strips.set(arr.id, {
      ...arr,
      linkedStripId: dep.id,
      linkedCallsign: dep.callsign,
      version: arr.version + 1,
      updatedAt: nowIso,
    });
    this.appendAudit({
      stripId: dep.id,
      callsign: dep.callsign,
      action: 'TURNAROUND_LINK',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: arr.callsign,
      toState: dep.callsign,
      detail: `Linked turnaround ${arr.callsign} -> ${dep.callsign} at stand ${arr.stand || 'TBD'}`,
    });
    this.emit();
    return { ok: true, strip: dep };
  }

  async setStripEditLock(params: {
    stripId: string;
    field: string | null;
    actor: ActorContext;
  }): Promise<{ ok: boolean; error?: string }> {
    const current = this.strips.get(params.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    if (params.field && current.editingByUid && current.editingByUid !== params.actor.uid) {
      return { ok: false, error: `Locked by ${current.editingByName || 'another controller'}.` };
    }
    this.strips.set(current.id, {
      ...current,
      editingByUid: params.field ? params.actor.uid : null,
      editingByName: params.field ? params.actor.displayName : null,
      editingField: params.field,
    });
    this.emit();
    return { ok: true };
  }

  async correctLastStep(params: {
    stripId: string;
    expectedVersion: number;
    actor: ActorContext;
    reason: string;
  }): Promise<TransitionResult> {
    const current = this.strips.get(params.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    if (current.version !== params.expectedVersion) {
      return { ok: false, conflict: true, error: `Conflict: ${current.callsign} was modified by another controller.` };
    }
    const guard = canCorrectLastStep(current, params.actor.positionRole, this.config);
    if (!guard.allowed) return { ok: false, error: guard.reason };

    const nowIso = new Date().toISOString();
    const targetState = current.previousState!;
    const targetOwner = current.previousOwner!;
    const nextTimestamps = { ...current.timestamps };
    delete nextTimestamps[current.state];
    const clearActual =
      (current.kind === StripKind.DEPARTURE && current.state === DepartureState.AIRBORNE) ||
      (current.kind === StripKind.ARRIVAL && current.state === ArrivalState.LANDED) ||
      (current.kind === StripKind.LOCAL && current.state === LocalState.AIRBORNE);
    const updated: Strip = {
      ...current,
      state: targetState,
      owner: targetOwner,
      previousState: null,
      previousOwner: null,
      timestamps: nextTimestamps,
      actualTime: clearActual ? '' : current.actualTime,
      version: current.version + 1,
      updatedAt: nowIso,
    };
    this.strips.set(updated.id, updated);
    this.appendAudit({
      stripId: updated.id,
      callsign: updated.callsign,
      action: 'CORRECT_LAST_STEP',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: current.state,
      toState: targetState,
      detail: `Correction reason: ${params.reason || 'Controller correction'}`,
    });
    this.emit();
    return { ok: true, strip: updated };
  }

  async updateStripFields(params: {
    stripId: string;
    expectedVersion: number;
    patch: Partial<Strip>;
    actor: ActorContext;
  }): Promise<TransitionResult> {
    const current = this.strips.get(params.stripId);
    if (!current) return { ok: false, error: 'Strip not found.' };
    if (current.version !== params.expectedVersion) {
      return { ok: false, conflict: true, error: `Conflict: ${current.callsign} was updated concurrently.` };
    }
    if (current.owner === 'CLOSED') {
      return { ok: false, error: `Strip ${current.callsign} is closed and cannot be edited.` };
    }

    const warnings: string[] = [];
    for (const key of Object.keys(params.patch) as (keyof Strip)[]) {
      const check = canEditStripField(key, params.actor.positionRole);
      if (!check.allowed) {
        this.appendAudit({
          stripId: current.id,
          callsign: current.callsign,
          action: 'REFUSED_ACTION',
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          actorRole: params.actor.positionRole,
          fromState: current.state,
          toState: current.state,
          detail: check.reason ?? `Unauthorized edit to ${String(key)}`,
        });
        this.emit();
        return { ok: false, error: check.reason };
      }
    }

    if (params.patch.runway !== undefined) {
      const rwyCheck = validateRunway(params.patch.runway, this.config);
      if (!rwyCheck.allowed) {
        this.appendAudit({
          stripId: current.id,
          callsign: current.callsign,
          action: 'REFUSED_ACTION',
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          actorRole: params.actor.positionRole,
          fromState: current.state,
          toState: current.state,
          detail: rwyCheck.reason ?? `Closed/invalid runway ${params.patch.runway}`,
        });
        this.emit();
        return { ok: false, error: rwyCheck.reason };
      }
    }

    if (params.patch.squawk !== undefined) {
      const sqCheck = validateSquawk(params.patch.squawk, current.id, this.getStripsSnapshot(), this.config, current);
      if (!sqCheck.valid) {
        this.appendAudit({
          stripId: current.id,
          callsign: current.callsign,
          action: 'REFUSED_ACTION',
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          actorRole: params.actor.positionRole,
          fromState: current.state,
          toState: current.state,
          detail: sqCheck.error ?? 'Invalid squawk',
        });
        this.emit();
        return { ok: false, error: sqCheck.error };
      }
      if (sqCheck.warning) warnings.push(sqCheck.warning);
    }

    const nowIso = new Date().toISOString();
    const updated = sanitizeStripForWrite({
      ...current,
      ...params.patch,
      version: current.version + 1,
      updatedAt: nowIso,
    });
    this.strips.set(updated.id, updated);

    const changedKeys = Object.keys(params.patch).join(', ');
    this.appendAudit({
      stripId: updated.id,
      callsign: updated.callsign,
      action: params.patch.squawk !== undefined ? 'SET_SQUAWK' : 'EDIT_FIELD',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: current.state,
      toState: updated.state,
      detail: `Updated [${changedKeys}]${params.patch.squawk !== undefined ? ` -> ${params.patch.squawk || 'cleared'}` : ''}${warnings.length ? ` (${warnings.join('; ')})` : ''}`,
    });

    if (params.patch.squawk && EMERGENCY_SQUAWKS[params.patch.squawk]) {
      this.appendAudit({
        stripId: updated.id,
        callsign: updated.callsign,
        action: 'EMERGENCY_ALERT',
        actorUid: params.actor.uid,
        actorName: params.actor.displayName,
        actorRole: params.actor.positionRole,
        fromState: current.state,
        toState: updated.state,
        detail: `${EMERGENCY_SQUAWKS[params.patch.squawk]} — SUPERVISOR NOTIFIED`,
      });
    }

    this.emit();
    return { ok: true, strip: updated, warnings };
  }

  async createStrips(
    strips: Strip[],
    actor: ActorContext,
    sourceLabel: string,
  ): Promise<{ ok: boolean; count: number; skipped?: number; skippedReasons?: string[]; error?: string }> {
    if (actor.positionRole === PositionRole.SUPERVISOR && !actor.isAdmin) {
      return { ok: false, count: 0, error: 'Supervisor is read-only and cannot import flights.' };
    }
    let count = 0;
    const skippedReasons: string[] = [];
    for (const s of strips) {
      const clean = sanitizeStripForWrite({
        ...s,
        createdBy: actor.uid,
        version: 1,
        isTraining: s.kind === StripKind.LOCAL ? true : s.isTraining,
      });
      const issues = validateStripForFirestore(clean, actor.uid);
      if (issues.length > 0) {
        skippedReasons.push(`${clean.callsign || '(blank)'}: ${issues.join(', ')}`);
        continue;
      }
      this.strips.set(clean.id, clean);
      this.appendAudit({
        stripId: clean.id,
        callsign: clean.callsign,
        action: sourceLabel === 'SEED' ? 'SEED' : sourceLabel === 'MANUAL_CREATE' ? 'CREATE' : 'IMPORT',
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.positionRole,
        fromState: '',
        toState: clean.state,
        detail: `${sourceLabel}: ${clean.adep} -> ${clean.ades} (${clean.aircraftType})`,
      });
      count++;
    }
    this.emit();
    if (count === 0 && skippedReasons.length > 0) {
      return {
        ok: false,
        count: 0,
        skipped: skippedReasons.length,
        skippedReasons,
        error: `All ${skippedReasons.length} row(s) were excluded as invalid.`,
      };
    }
    return { ok: true, count, skipped: skippedReasons.length, skippedReasons };
  }

  async requestLevelCoordination(params: {
    stripId: string;
    requestedLevel: string;
    actor: ActorContext;
    note?: string;
    scope?: 'TOWER_APPROACH' | 'APPROACH_ACC';
  }): Promise<{ ok: boolean; error?: string }> {
    const scope = params.scope ?? 'TOWER_APPROACH';
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot request level coordination.' };
    }
    if (scope === 'TOWER_APPROACH' && params.actor.positionRole !== PositionRole.TOWER && !params.actor.isAdmin) {
      return { ok: false, error: 'Only Tower may request departure level coordination from Approach.' };
    }
    if (scope === 'APPROACH_ACC' && params.actor.positionRole !== PositionRole.APPROACH && !params.actor.isAdmin) {
      return { ok: false, error: 'Only Approach may request FL/route/time coordination from Area (ACC).' };
    }
    const strip = this.strips.get(params.stripId);
    if (!strip) return { ok: false, error: 'Strip not found.' };
    if (scope === 'TOWER_APPROACH' && strip.kind !== StripKind.DEPARTURE) {
      return { ok: false, error: 'Tower → Approach level coordination requests apply to departures.' };
    }

    const nowIso = new Date().toISOString();
    const targetUnit = scope === 'APPROACH_ACC' ? 'Area (ACC)' : 'Approach';
    const req: CoordinationRequest = {
      id: makeId('coord'),
      facility: 'HAAB',
      stripId: strip.id,
      callsign: strip.callsign,
      requestedLevel: params.requestedLevel.toUpperCase(),
      confirmedLevel: '',
      route: strip.route,
      runway: strip.runway,
      requestedAtUtc: nowIso,
      requestedByUid: params.actor.uid,
      requestedByRole: params.actor.positionRole,
      status: 'REQUESTED',
      scope,
      respondedAtUtc: '',
      respondedByUid: '',
      respondedByRole: '',
      note: params.note || `Request ${params.requestedLevel.toUpperCase()}`,
    };
    this.coordination.set(req.id, req);

    this.strips.set(strip.id, {
      ...strip,
      ...(scope === 'APPROACH_ACC'
        ? { accCoordinationStatus: 'REQUESTED' as const }
        : { coordinationStatus: 'REQUESTED' as const }),
      coordinationNote: req.note,
      version: strip.version + 1,
      updatedAt: nowIso,
    });
    this.appendAudit({
      stripId: strip.id,
      callsign: strip.callsign,
      action: 'COORD_REQUEST',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: strip.state,
      toState: strip.state,
      detail: `Requested ${req.requestedLevel} from ${targetUnit} (${req.route})${req.note ? ` · ${req.note}` : ''}`,
    });
    this.emit();
    return { ok: true };
  }

  async respondCoordination(params: {
    requestId: string;
    stripId: string;
    decision: 'CONFIRMED' | 'REJECTED';
    confirmedLevel?: string;
    actor: ActorContext;
    note?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot respond to level coordination.' };
    }
    const req = this.coordination.get(params.requestId);
    const strip = this.strips.get(params.stripId);
    if (!req || !strip) return { ok: false, error: 'Coordination request or strip not found.' };
    if (req.status !== 'REQUESTED') return { ok: false, error: 'Request has already been resolved.' };

    const isAccScope = req.scope === 'APPROACH_ACC';
    if (isAccScope && params.actor.positionRole !== PositionRole.AREA && !params.actor.isAdmin) {
      return { ok: false, error: 'Only Area (ACC) may confirm or reject Approach → Area requests.' };
    }
    if (!isAccScope && params.actor.positionRole !== PositionRole.APPROACH && !params.actor.isAdmin) {
      return { ok: false, error: 'Only Approach may confirm or reject Tower → Approach level requests.' };
    }

    const nowIso = new Date().toISOString();
    const resolvedLevel = (params.confirmedLevel || req.requestedLevel).toUpperCase();
    const responderLabel = isAccScope ? 'Area (ACC)' : 'Approach';
    this.coordination.set(req.id, {
      ...req,
      status: params.decision,
      confirmedLevel: params.decision === 'CONFIRMED' ? resolvedLevel : '',
      respondedAtUtc: nowIso,
      respondedByUid: params.actor.uid,
      respondedByRole: params.actor.positionRole,
      note: params.note ?? req.note,
    });
    this.strips.set(strip.id, {
      ...strip,
      ...(isAccScope
        ? { accCoordinationStatus: params.decision }
        : { coordinationStatus: params.decision }),
      coordinationNote:
        params.decision === 'CONFIRMED'
          ? `${responderLabel} confirmed ${resolvedLevel}${params.note ? ` · ${params.note}` : ''}`
          : `${responderLabel} rejected${params.note ? ` · ${params.note}` : ''}`,
      clearedLevel: params.decision === 'CONFIRMED' ? resolvedLevel : strip.clearedLevel,
      version: strip.version + 1,
      updatedAt: nowIso,
    });
    this.appendAudit({
      stripId: strip.id,
      callsign: strip.callsign,
      action: params.decision === 'CONFIRMED' ? 'COORD_CONFIRM' : 'COORD_REJECT',
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.positionRole,
      fromState: strip.state,
      toState: strip.state,
      detail: `${responderLabel} ${params.decision} ${resolvedLevel}${params.note ? ` — ${params.note}` : ''}`,
    });
    this.emit();
    return { ok: true };
  }

  async updateConfig(config: SystemConfig, actor: ActorContext): Promise<{ ok: boolean; error?: string }> {
    if (!actor.isAdmin) {
      return { ok: false, error: 'Only administrators may update global unit configuration.' };
    }
    this.config = {
      ...structuredClone(config),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.uid,
    };
    this.appendAudit({
      stripId: '',
      callsign: '',
      action: 'CONFIG_UPDATE',
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.positionRole,
      fromState: '',
      toState: '',
      detail: `Updated config: scheme=${config.colourScheme}, autoAccept=${config.handoverConfig.sameUnitAutoAccept}, cplLead=${config.handoverConfig.cplLeadTimeMinutes}m, degraded=${config.handoverConfig.degradedMode}`,
    });
    this.emit();
    return { ok: true };
  }

  loadFixtures(strips: Strip[], coordinationRequests: CoordinationRequest[], actor: ActorContext): void {
    for (const s of strips) {
      this.strips.set(s.id, structuredClone(s));
    }
    for (const c of coordinationRequests) {
      this.coordination.set(c.id, structuredClone(c));
    }
    this.appendAudit({
      stripId: '',
      callsign: '',
      action: 'SEED',
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.positionRole,
      fromState: '',
      toState: '',
      detail: `Loaded ${strips.length} fixture strip(s) and ${coordinationRequests.length} coordination request(s).`,
    });
    this.emit();
  }
}

export { ArrivalState };
