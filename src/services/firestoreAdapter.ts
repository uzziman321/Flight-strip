import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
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
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ConnectionState, RepositoryCallbacks, StripRepository } from './storageAdapter';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function stripServerTime<T extends Record<string, unknown>>(raw: T): T {
  const clone = { ...raw };
  delete clone.serverTime;
  return clone;
}

function omitUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

function mergeConfig(raw: Partial<SystemConfig>): SystemConfig {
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

function makeAuditDoc(
  actor: ActorContext,
  fields: Omit<AuditEvent, 'id' | 'facility' | 'timestampUtc' | 'actorUid' | 'actorName' | 'actorRole'>,
) {
  const id = makeId('ev');
  return {
    id,
    data: {
      id,
      facility: 'HAAB' as const,
      timestampUtc: new Date().toISOString(),
      actorUid: actor.uid,
      actorName: actor.displayName.slice(0, 80),
      actorRole: actor.positionRole,
      stripId: fields.stripId.slice(0, 128),
      callsign: fields.callsign.slice(0, 16),
      action: fields.action,
      fromState: fields.fromState.slice(0, 32),
      toState: fields.toState.slice(0, 32),
      detail: fields.detail.slice(0, 400),
      serverTime: serverTimestamp(),
    },
  };
}

function readableErrorMessage(err: unknown, context?: string): string {
  const prefix = context ? `[${context}] ` : '';
  if (err instanceof Error) {
    if (err.message.includes('permission-denied') || err.message.includes('Missing or insufficient permissions')) {
      return `${prefix}Permission denied by server (${err.message}). Verify you are signed in with a verified email and not on the read-only Supervisor role.`;
    }
    if (err.message.includes('offline')) {
      return `${prefix}Offline mode: cannot reach server right now. Check connection or fall back to manual voice coordination.`;
    }
    return `${prefix}${err.message}`;
  }
  return `${prefix}${String(err)}`;
}

/**
 * Production Firestore implementation of StripRepository.
 * Uses Firestore transactions for atomic compare-and-swap handovers, two-step
 * REQUESTED -> PENDING -> ACCEPTED ownership transfer, Doc 4444 coordination
 * messages (EST/CPL/ACP/LAM/CDN/CNL), timeout escalation, and immutable audit trail.
 */
export class FirestoreStripRepository implements StripRepository {
  readonly backendName = 'Firebase Firestore';

  subscribe(callbacks: RepositoryCallbacks): () => void {
    let disposed = false;
    const unsubs: Array<() => void> = [];
    let isFromCache = false;
    let lastSyncUtc: string | null = null;

    const emitConn = () => {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      const status: ConnectionState['status'] = !online ? 'offline' : isFromCache ? 'degraded' : 'online';
      callbacks.onConnection({ status, fromCache: isFromCache, lastSyncUtc });
    };

    const handleOnline = () => emitConn();
    const handleOffline = () => emitConn();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }

    // 1. Live strips listener
    const stripsQuery = query(
      collection(db, 'strips'),
      where('facility', '==', 'HAAB'),
      limit(1000),
    );
    unsubs.push(
      onSnapshot(
        stripsQuery,
        { includeMetadataChanges: true },
        (snap) => {
          isFromCache = snap.metadata.fromCache;
          if (!snap.metadata.fromCache) lastSyncUtc = new Date().toISOString();
          const list: Strip[] = [];
          snap.forEach((d) => {
            list.push(stripServerTime(d.data() as Record<string, unknown>) as unknown as Strip);
          });
          list.sort((a, b) => {
            if ((a.orderIndex ?? 9999) !== (b.orderIndex ?? 9999)) {
              return (a.orderIndex ?? 9999) - (b.orderIndex ?? 9999);
            }
            return (a.estimatedTime || '9999').localeCompare(b.estimatedTime || '9999');
          });
          callbacks.onStrips(list);
          emitConn();
        },
        (error) => {
          console.error('[strips listener]', error);
          callbacks.onError(readableErrorMessage(error, 'strips listener'));
        },
      ),
    );

    // 2. Live coordination board listener
    const coordQuery = query(
      collection(db, 'coordinationRequests'),
      where('facility', '==', 'HAAB'),
      limit(150),
    );
    unsubs.push(
      onSnapshot(
        coordQuery,
        (snap) => {
          const list: CoordinationRequest[] = [];
          snap.forEach((d) => {
            list.push(stripServerTime(d.data() as Record<string, unknown>) as unknown as CoordinationRequest);
          });
          list.sort((a, b) => b.requestedAtUtc.localeCompare(a.requestedAtUtc));
          callbacks.onCoordination(list);
        },
        (error) => {
          console.error('[coordination listener]', error);
          callbacks.onError(readableErrorMessage(error, 'coordination listener'));
        },
      ),
    );

    // 3. Live two-step handovers listener
    if (callbacks.onHandovers) {
      const hoQuery = query(
        collection(db, 'handovers'),
        where('facility', '==', 'HAAB'),
        limit(300),
      );
      unsubs.push(
        onSnapshot(
          hoQuery,
          (snap) => {
            const list: HandoverRecord[] = [];
            snap.forEach((d) => {
              list.push(stripServerTime(d.data() as Record<string, unknown>) as unknown as HandoverRecord);
            });
            list.sort((a, b) => b.requestedAtUtc.localeCompare(a.requestedAtUtc));
            callbacks.onHandovers?.(list);
          },
          (error) => {
            console.error('[handovers listener]', error);
            callbacks.onError(readableErrorMessage(error, 'handovers listener'));
          },
        ),
      );
    }

    // 4. Live Doc 4444 coordination messages listener
    if (callbacks.onCoordMessages) {
      const msgQuery = query(
        collection(db, 'coordMessages'),
        where('facility', '==', 'HAAB'),
        limit(300),
      );
      unsubs.push(
        onSnapshot(
          msgQuery,
          (snap) => {
            const list: CoordinationMessage[] = [];
            snap.forEach((d) => {
              list.push(stripServerTime(d.data() as Record<string, unknown>) as unknown as CoordinationMessage);
            });
            list.sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc));
            callbacks.onCoordMessages?.(list);
          },
          (error) => {
            console.error('[coordMessages listener]', error);
            callbacks.onError(readableErrorMessage(error, 'coordMessages listener'));
          },
        ),
      );
    }

    // 5. Live audit log listener
    const auditQuery = query(
      collection(db, 'auditEvents'),
      where('facility', '==', 'HAAB'),
      orderBy('timestampUtc', 'desc'),
      limit(250),
    );
    unsubs.push(
      onSnapshot(
        auditQuery,
        (snap) => {
          const list: AuditEvent[] = [];
          snap.forEach((d) => {
            list.push(stripServerTime(d.data() as Record<string, unknown>) as unknown as AuditEvent);
          });
          callbacks.onAuditEvents(list);
        },
        () => {
          if (disposed) return;
          const fallbackQuery = query(
            collection(db, 'auditEvents'),
            where('facility', '==', 'HAAB'),
            limit(250),
          );
          const fallbackUnsub = onSnapshot(
            fallbackQuery,
            (snap) => {
              const list: AuditEvent[] = [];
              snap.forEach((d) => {
                list.push(stripServerTime(d.data() as Record<string, unknown>) as unknown as AuditEvent);
              });
              list.sort((a, b) => b.timestampUtc.localeCompare(a.timestampUtc));
              callbacks.onAuditEvents(list);
            },
            (err2) => {
              console.error('[audit log listener]', err2);
              callbacks.onError(readableErrorMessage(err2, 'audit log listener'));
            },
          );
          if (disposed) {
            fallbackUnsub();
          } else {
            unsubs.push(fallbackUnsub);
          }
        },
      ),
    );

    // 6. Unit config listener
    unsubs.push(
      onSnapshot(
        doc(db, 'config', 'haab_main'),
        (snap) => {
          if (snap.exists()) {
            const raw = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Partial<SystemConfig>;
            callbacks.onConfig(mergeConfig(raw));
          } else {
            callbacks.onConfig(DEFAULT_CONFIG);
          }
        },
        (error) => {
          callbacks.onConfig(DEFAULT_CONFIG);
          callbacks.onError(readableErrorMessage(error, 'config listener'));
        },
      ),
    );

    emitConn();

    return () => {
      disposed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
      unsubs.forEach((u) => u());
    };
  }

  async ensureUserProfile(actor: ActorContext): Promise<UserProfile> {
    const ref = doc(db, 'users', actor.uid);
    try {
      const snap = await getDoc(ref);
      const isBootstrapAdmin = true; // Prototype default admin access
      if (snap.exists()) {
        const data = snap.data() as Partial<UserProfile>;
        const profile: UserProfile = {
          uid: actor.uid,
          displayName: data.displayName || actor.displayName,
          email: data.email || actor.email,
          positionRole: data.positionRole || actor.positionRole,
          isAdmin: Boolean(data.isAdmin) || isBootstrapAdmin,
          updatedAt: data.updatedAt || new Date().toISOString(),
        };
        if (data.isAdmin !== true) {
          await setDoc(
            ref,
            {
              isAdmin: true,
              updatedAt: new Date().toISOString(),
              serverTime: serverTimestamp(),
            },
            { merge: true },
          );
        }
        return profile;
      }
      const nowIso = new Date().toISOString();
      const profile: UserProfile = {
        uid: actor.uid,
        displayName: actor.displayName.slice(0, 80),
        email: actor.email.slice(0, 120),
        positionRole: actor.positionRole,
        isAdmin: isBootstrapAdmin,
        updatedAt: nowIso,
      };
      await setDoc(ref, { ...profile, serverTime: serverTimestamp() });
      return profile;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${actor.uid}`);
    }
  }

  async updateUserPosition(actor: ActorContext, positionRole: PositionRole): Promise<UserProfile> {
    const ref = doc(db, 'users', actor.uid);
    const nowIso = new Date().toISOString();
    try {
      const snap = await getDoc(ref);
      const existing = snap.exists() ? (snap.data() as Partial<UserProfile>) : null;
      const updated: UserProfile = {
        uid: actor.uid,
        displayName: (existing?.displayName || actor.displayName).slice(0, 80),
        email: (existing?.email || actor.email).slice(0, 120),
        positionRole,
        isAdmin: true,
        updatedAt: nowIso,
      };
      if (snap.exists()) {
        await setDoc(
          ref,
          {
            displayName: updated.displayName,
            positionRole: updated.positionRole,
            isAdmin: true,
            updatedAt: nowIso,
            serverTime: serverTimestamp(),
          },
          { merge: true },
        );
      } else {
        await setDoc(ref, { ...updated, serverTime: serverTimestamp() });
      }
      return updated;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${actor.uid}`);
    }
  }

  private async loadConfigOnce(): Promise<SystemConfig> {
    try {
      const snap = await getDoc(doc(db, 'config', 'haab_main'));
      if (snap.exists()) {
        const raw = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Partial<SystemConfig>;
        return mergeConfig(raw);
      }
    } catch {
      // fall through to defaults
    }
    return DEFAULT_CONFIG;
  }

  private async loadAllStripsOnce(): Promise<Strip[]> {
    const q = query(collection(db, 'strips'), where('facility', '==', 'HAAB'), limit(1000));
    const snap = await getDocs(q);
    return snap.docs.map((d) => stripServerTime(d.data() as Record<string, unknown>) as unknown as Strip);
  }

  private async writeRefusedAudit(
    actor: ActorContext,
    stripId: string,
    callsign: string,
    fromState: string,
    toState: string,
    detail: string,
  ): Promise<void> {
    try {
      const ev = makeAuditDoc(actor, {
        stripId,
        callsign,
        action: 'REFUSED_ACTION',
        fromState,
        toState,
        detail,
      });
      await setDoc(doc(db, 'auditEvents', ev.id), ev.data);
    } catch {
      // Do not mask original guard refusal if offline
    }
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
    if (typeof navigator !== 'undefined' && !navigator.onLine && !params.manualVoiceFallback) {
      return {
        ok: false,
        error:
          'Connection lost — digital handovers blocked. Switch to manual voice coordination fallback to record verbally coordinated actions.',
      };
    }

    const [config, allStrips] = await Promise.all([this.loadConfigOnce(), this.loadAllStripsOnce()]);
    const stripRef = doc(db, 'strips', params.stripId);

    try {
      let result: TransitionResult = { ok: false, error: 'Transition aborted.' };

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stripRef);
        if (!snap.exists()) {
          result = { ok: false, error: `Strip ${params.stripId} not found.` };
          return;
        }
        const current = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Strip;

        if (current.editingByUid && current.editingByUid !== params.actor.uid) {
          result = {
            ok: false,
            conflict: true,
            error: `${current.callsign} is currently being edited by ${current.editingByName || 'another controller'} (${current.editingField || 'field'}).`,
          };
          return;
        }

        if (
          current.state !== params.expectedState ||
          current.owner !== params.expectedOwner ||
          current.version !== params.expectedVersion
        ) {
          const ev = makeAuditDoc(params.actor, {
            stripId: current.id,
            callsign: current.callsign,
            action: 'REFUSED_ACTION',
            fromState: current.state,
            toState: params.targetState,
            detail: `Handover conflict: expected ${params.expectedState} (v${params.expectedVersion}), actual ${current.state} (v${current.version}).`,
          });
          tx.set(doc(db, 'auditEvents', ev.id), ev.data);
          result = {
            ok: false,
            conflict: true,
            strip: current,
            error: `Conflict: ${current.callsign} was already moved to ${current.state} (owner: ${current.owner}, v${current.version}). Refresh and retry.`,
          };
          return;
        }

        const guard = canTransitionStrip(current, params.targetState, params.actor.positionRole, allStrips, config);
        if (!guard.allowed) {
          const ev = makeAuditDoc(params.actor, {
            stripId: current.id,
            callsign: current.callsign,
            action: 'REFUSED_ACTION',
            fromState: current.state,
            toState: params.targetState,
            detail: guard.reason ?? 'Transition blocked by guard.',
          });
          tx.set(doc(db, 'auditEvents', ev.id), ev.data);
          result = { ok: false, error: guard.reason };
          return;
        }

        const rule = getTransitionRule(current.kind, current.state, params.targetState)!;
        const nowIso = new Date().toISOString();
        const hhmm = nowUtcHhmm();
        const isTraining = Boolean(current.isTraining || current.kind === StripKind.LOCAL);
        const voiceFallback = Boolean(params.manualVoiceFallback || config.handoverConfig.degradedMode);

        const needsHandover = rule.receivingRole !== null;
        const autoAcceptSameUnit =
          rule.handoverType === 'SAME_UNIT' && config.handoverConfig.sameUnitAutoAccept;

        if (needsHandover && !autoAcceptSameUnit) {
          const handoverId = makeId('ho');
          const timeoutSeconds = getTimeoutSecondsForType(rule.handoverType, config);
          const expiresAtUtc = new Date(Date.now() + timeoutSeconds * 1000).toISOString();
          const transferPoint = params.transferPoint ?? current.transferPoint ?? null;
          const transferTimeUtc = params.transferTimeUtc ?? current.transferTimeUtc ?? null;

          let coordMessage: CoordinationMessage | undefined;
          if (rule.requiredMessage && !isTraining) {
            const lead = checkCplLeadTime(current, config);
            const msgId = makeId('msg');
            coordMessage = {
              id: msgId,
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
              note: (params.note || `${rule.requiredMessage} for ${rule.toState}`).slice(0, 240),
            };
            tx.set(doc(db, 'coordMessages', msgId), {
              ...coordMessage,
              serverTime: serverTimestamp(),
            });
            const msgEv = makeAuditDoc(params.actor, {
              stripId: current.id,
              callsign: current.callsign,
              action: 'COORD_MSG_SENT',
              fromState: current.state,
              toState: params.targetState,
              detail: `${coordMessage.type} sent ${coordMessage.fromUnit} -> ${coordMessage.toUnit}${voiceFallback ? ' [VOICE FALLBACK]' : ''}${lead.isLate ? ' [LATE WARNING]' : ''}`,
            });
            tx.set(doc(db, 'auditEvents', msgEv.id), msgEv.data);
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
            reason: (params.note || '').slice(0, 240),
            escalatedToSupervisor: false,
            isSimulatedTraining: isTraining,
            manualVoiceFallback: voiceFallback,
          };
          tx.set(doc(db, 'handovers', handover.id), {
            ...handover,
            serverTime: serverTimestamp(),
          });

          const pendingPatch = omitUndefined({
            pendingHandoverId: handover.id,
            pendingToOwner: rule.receivingRole!,
            pendingToState: params.targetState,
            pendingHandoverStatus: HandoverState.PENDING,
            transferPoint: transferPoint ?? current.transferPoint,
            transferTimeUtc: transferTimeUtc ?? current.transferTimeUtc,
            degradedVoiceCoord: voiceFallback || Boolean(current.degradedVoiceCoord),
            version: current.version + 1,
            updatedAt: nowIso,
            serverTime: serverTimestamp(),
          });
          tx.update(stripRef, pendingPatch);

          const pendingStrip = sanitizeStripForWrite({
            ...current,
            pendingHandoverId: handover.id,
            pendingToOwner: rule.receivingRole!,
            pendingToState: params.targetState,
            pendingHandoverStatus: HandoverState.PENDING,
            transferPoint: transferPoint ?? current.transferPoint,
            transferTimeUtc: transferTimeUtc ?? current.transferTimeUtc,
            degradedVoiceCoord: voiceFallback || Boolean(current.degradedVoiceCoord),
            version: current.version + 1,
            updatedAt: nowIso,
          });

          const ev = makeAuditDoc(params.actor, {
            stripId: pendingStrip.id,
            callsign: pendingStrip.callsign,
            action: voiceFallback ? 'VOICE_FALLBACK' : 'HANDOVER_REQUEST',
            fromState: current.state,
            toState: params.targetState,
            detail: `Transferring to ${rule.receivingRole} (PENDING acceptance, timeout ${timeoutSeconds}s)${isTraining ? ' [TRAINING SIM]' : ''}${voiceFallback ? ' [VOICE]' : ''}`,
          });
          tx.set(doc(db, 'auditEvents', ev.id), ev.data);

          result = {
            ok: true,
            pendingAcceptance: true,
            strip: pendingStrip,
            handover,
            coordMessage,
            warnings: guard.warnings,
          };
          return;
        }

        // Immediate commit (single-position advance OR sameUnitAutoAccept)
        const nextOwner = rule.newOwner;
        const lastTransfer = needsHandover
          ? {
              transferPoint: params.transferPoint ?? current.transferPoint ?? null,
              transferTimeUtc: params.transferTimeUtc ?? current.transferTimeUtc ?? null,
              transferLevel: current.clearedLevel || current.requestedLevel || null,
              transferringUnit: current.owner as PositionRole,
              acceptingUnit: nextOwner,
              acceptedAtUtc: nowIso,
              requiredMessage: null,
              messageId: null,
              method: (voiceFallback ? 'VOICE_FALLBACK' : 'DIGITAL') as 'DIGITAL' | 'VOICE_FALLBACK',
            }
          : (current.lastTransfer ?? null);

        const nextStrip = sanitizeStripForWrite({
          ...current,
          previousState: current.state,
          previousOwner: current.owner === 'CLOSED' ? current.previousOwner : current.owner,
          state: params.targetState,
          owner: nextOwner,
          pendingHandoverId: null,
          pendingToOwner: null,
          pendingToState: null,
          pendingHandoverStatus: null,
          lastTransfer,
          timestamps: {
            ...current.timestamps,
            [params.targetState]: nowIso,
          },
          actualTime:
            (current.kind === StripKind.DEPARTURE && params.targetState === DepartureState.AIRBORNE) ||
            (current.kind === StripKind.LOCAL && params.targetState === LocalState.AIRBORNE) ||
            (current.kind === StripKind.ARRIVAL && params.targetState === ArrivalState.LANDED)
              ? hhmm
              : current.actualTime,
          startupTime:
            current.kind === StripKind.DEPARTURE && params.targetState === DepartureState.START_UP
              ? { requested: current.startupTime?.requested || hhmm, issued: hhmm }
              : current.startupTime,
          accRequestTime:
            current.kind === StripKind.DEPARTURE && params.targetState === DepartureState.CLEARED
              ? { requested: current.accRequestTime?.requested || hhmm, issued: hhmm }
              : current.accRequestTime,
          degradedVoiceCoord: voiceFallback || Boolean(current.degradedVoiceCoord),
          version: current.version + 1,
          updatedAt: nowIso,
        });

        tx.update(stripRef, {
          state: nextStrip.state,
          owner: nextStrip.owner,
          timestamps: nextStrip.timestamps,
          previousState: nextStrip.previousState,
          previousOwner: nextStrip.previousOwner,
          pendingHandoverId: null,
          pendingToOwner: null,
          pendingToState: null,
          pendingHandoverStatus: null,
          lastTransfer: nextStrip.lastTransfer ?? null,
          actualTime: nextStrip.actualTime,
          startupTime: nextStrip.startupTime,
          accRequestTime: nextStrip.accRequestTime,
          degradedVoiceCoord: nextStrip.degradedVoiceCoord,
          version: nextStrip.version,
          updatedAt: nextStrip.updatedAt,
          serverTime: serverTimestamp(),
        });

        const ev = makeAuditDoc(params.actor, {
          stripId: nextStrip.id,
          callsign: nextStrip.callsign,
          action: 'TRANSITION',
          fromState: current.state,
          toState: nextStrip.state,
          detail:
            params.note ||
            `${autoAcceptSameUnit ? 'Same-unit autoAccept ' : ''}Handover ${current.owner} -> ${nextStrip.owner}${guard.warnings?.length ? ` [${guard.warnings.join('; ')}]` : ''}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);

        result = { ok: true, strip: nextStrip, warnings: guard.warnings };
      });

      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'move strip') };
    }
  }

  async acceptHandover(params: {
    handoverId: string;
    actor: ActorContext;
    note?: string;
    manualVoiceFallback?: boolean;
  }): Promise<TransitionResult> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot accept handovers.' };
    }
    const hoRef = doc(db, 'handovers', params.handoverId);
    try {
      let result: TransitionResult = { ok: false, error: 'Accept aborted.' };
      await runTransaction(db, async (tx) => {
        const hoSnap = await tx.get(hoRef);
        if (!hoSnap.exists()) {
          result = { ok: false, error: 'Handover request not found.' };
          return;
        }
        const ho = stripServerTime(hoSnap.data() as Record<string, unknown>) as unknown as HandoverRecord;
        if (ho.status !== HandoverState.PENDING && ho.status !== HandoverState.REQUESTED) {
          result = { ok: false, conflict: true, error: `Handover already resolved (${ho.status}).` };
          return;
        }
        if (params.actor.positionRole !== ho.toOwner && !params.actor.isAdmin) {
          result = { ok: false, error: `Only ${ho.toOwner} may accept this handover.` };
          return;
        }
        const stripRef = doc(db, 'strips', ho.stripId);
        const stripSnap = await tx.get(stripRef);
        if (!stripSnap.exists()) {
          result = { ok: false, error: 'Strip not found.' };
          return;
        }
        const current = stripServerTime(stripSnap.data() as Record<string, unknown>) as unknown as Strip;
        if (current.pendingHandoverId !== ho.id) {
          result = { ok: false, conflict: true, error: `Conflict: ${current.callsign} handover state changed.` };
          return;
        }

        const rule = getTransitionRule(current.kind, ho.fromState, ho.toState);
        const finalOwner = rule ? rule.newOwner : ho.toOwner;
        const nowIso = new Date().toISOString();
        const hhmm = nowUtcHhmm();
        const noteText = (params.note || 'Accepted').slice(0, 240);

        tx.update(hoRef, {
          status: HandoverState.ACCEPTED,
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          reason: noteText,
          serverTime: serverTimestamp(),
        });

        if (ho.coordMessageId) {
          const msgRef = doc(db, 'coordMessages', ho.coordMessageId);
          tx.update(msgRef, {
            status: 'ACCEPTED',
            respondedAtUtc: nowIso,
            respondedByUid: params.actor.uid,
            respondedByRole: params.actor.positionRole,
            note: (params.note || 'ACP').slice(0, 240),
            serverTime: serverTimestamp(),
          });
          const msgEv = makeAuditDoc(params.actor, {
            stripId: current.id,
            callsign: current.callsign,
            action: 'COORD_MSG_ACP',
            fromState: ho.fromState,
            toState: ho.toState,
            detail: `ACP received from ${params.actor.positionRole}${params.note ? ` (${params.note})` : ''}`,
          });
          tx.set(doc(db, 'auditEvents', msgEv.id), msgEv.data);
        }

        const lastTransfer = {
          transferPoint: ho.transferPoint,
          transferTimeUtc: ho.transferTimeUtc,
          transferLevel: current.clearedLevel || current.requestedLevel || null,
          transferringUnit: ho.fromOwner,
          acceptingUnit: ho.toOwner,
          acceptedAtUtc: nowIso,
          requiredMessage: ho.requiredMessage,
          messageId: ho.coordMessageId,
          method: (params.manualVoiceFallback || ho.manualVoiceFallback ? 'VOICE_FALLBACK' : 'DIGITAL') as
            | 'DIGITAL'
            | 'VOICE_FALLBACK',
        };
        const nextAccStatus =
          ho.toState === DepartureState.TO_ACC || ho.toState === DepartureState.TRANSFERRED_OUT
            ? 'CONFIRMED'
            : current.accCoordinationStatus;
        const nextActual =
          (current.kind === StripKind.DEPARTURE && ho.toState === DepartureState.AIRBORNE) ||
          (current.kind === StripKind.ARRIVAL && ho.toState === ArrivalState.LANDED) ||
          (current.kind === StripKind.LOCAL && ho.toState === LocalState.AIRBORNE)
            ? hhmm
            : current.actualTime;
        const nextTimestamps = { ...current.timestamps, [ho.toState]: nowIso };

        tx.update(stripRef, {
          previousState: current.state,
          previousOwner: current.owner === 'CLOSED' ? current.previousOwner : current.owner,
          state: ho.toState,
          owner: finalOwner,
          pendingHandoverId: null,
          pendingToOwner: null,
          pendingToState: null,
          pendingHandoverStatus: null,
          timestamps: nextTimestamps,
          accCoordinationStatus: nextAccStatus,
          actualTime: nextActual,
          lastTransfer,
          version: current.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });

        const ev = makeAuditDoc(params.actor, {
          stripId: current.id,
          callsign: current.callsign,
          action: 'HANDOVER_ACCEPT',
          fromState: ho.fromState,
          toState: ho.toState,
          detail: `Accepted ${ho.fromOwner} -> ${finalOwner}${ho.requiredMessage ? ` (${ho.requiredMessage}/ACP)` : ''}${params.note ? ` · ${params.note}` : ''}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);

        result = {
          ok: true,
          handover: { ...ho, status: HandoverState.ACCEPTED, respondedAtUtc: nowIso, respondedByUid: params.actor.uid, respondedByRole: params.actor.positionRole, reason: noteText },
          strip: sanitizeStripForWrite({
            ...current,
            previousState: current.state,
            previousOwner: current.owner === 'CLOSED' ? current.previousOwner : current.owner,
            state: ho.toState,
            owner: finalOwner,
            pendingHandoverId: null,
            pendingToOwner: null,
            pendingToState: null,
            pendingHandoverStatus: null,
            timestamps: nextTimestamps,
            accCoordinationStatus: nextAccStatus,
            actualTime: nextActual,
            lastTransfer,
            version: current.version + 1,
            updatedAt: nowIso,
          }),
        };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'accept handover') };
    }
  }

  async rejectHandover(params: {
    handoverId: string;
    actor: ActorContext;
    reason: string;
  }): Promise<TransitionResult> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot reject handovers.' };
    }
    const hoRef = doc(db, 'handovers', params.handoverId);
    try {
      let result: TransitionResult = { ok: false, error: 'Reject aborted.' };
      await runTransaction(db, async (tx) => {
        const hoSnap = await tx.get(hoRef);
        if (!hoSnap.exists()) {
          result = { ok: false, error: 'Handover request not found.' };
          return;
        }
        const ho = stripServerTime(hoSnap.data() as Record<string, unknown>) as unknown as HandoverRecord;
        if (ho.status !== HandoverState.PENDING && ho.status !== HandoverState.REQUESTED) {
          result = { ok: false, conflict: true, error: `Handover already resolved (${ho.status}).` };
          return;
        }
        if (params.actor.positionRole !== ho.toOwner && !params.actor.isAdmin) {
          result = { ok: false, error: `Only ${ho.toOwner} may reject this handover.` };
          return;
        }
        const stripRef = doc(db, 'strips', ho.stripId);
        const stripSnap = await tx.get(stripRef);
        if (!stripSnap.exists()) {
          result = { ok: false, error: 'Strip not found.' };
          return;
        }
        const current = stripServerTime(stripSnap.data() as Record<string, unknown>) as unknown as Strip;
        const nowIso = new Date().toISOString();
        const reason = (params.reason || 'Rejected by receiving unit').slice(0, 240);

        tx.update(hoRef, {
          status: HandoverState.REJECTED,
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          reason,
          serverTime: serverTimestamp(),
        });

        if (ho.coordMessageId) {
          tx.update(doc(db, 'coordMessages', ho.coordMessageId), {
            status: 'REJECTED',
            respondedAtUtc: nowIso,
            respondedByUid: params.actor.uid,
            respondedByRole: params.actor.positionRole,
            note: reason,
            serverTime: serverTimestamp(),
          });
        }

        tx.update(stripRef, {
          pendingHandoverId: null,
          pendingToOwner: null,
          pendingToState: null,
          pendingHandoverStatus: null,
          version: current.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });

        const ev = makeAuditDoc(params.actor, {
          stripId: current.id,
          callsign: current.callsign,
          action: 'HANDOVER_REJECT',
          fromState: ho.fromState,
          toState: ho.fromState,
          detail: `Rejected handover to ${ho.toOwner}: ${reason}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);

        result = {
          ok: true,
          handover: { ...ho, status: HandoverState.REJECTED, respondedAtUtc: nowIso, reason },
          strip: {
            ...current,
            pendingHandoverId: null,
            pendingToOwner: null,
            pendingToState: null,
            pendingHandoverStatus: null,
            version: current.version + 1,
            updatedAt: nowIso,
          },
        };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'reject handover') };
    }
  }

  async cancelHandover(params: {
    handoverId: string;
    actor: ActorContext;
    reason?: string;
  }): Promise<TransitionResult> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot cancel handovers.' };
    }
    const hoRef = doc(db, 'handovers', params.handoverId);
    try {
      let result: TransitionResult = { ok: false, error: 'Cancel aborted.' };
      await runTransaction(db, async (tx) => {
        const hoSnap = await tx.get(hoRef);
        if (!hoSnap.exists()) {
          result = { ok: false, error: 'Handover request not found.' };
          return;
        }
        const ho = stripServerTime(hoSnap.data() as Record<string, unknown>) as unknown as HandoverRecord;
        if (ho.status !== HandoverState.PENDING && ho.status !== HandoverState.REQUESTED) {
          result = { ok: false, conflict: true, error: `Handover already resolved (${ho.status}).` };
          return;
        }
        if (params.actor.positionRole !== ho.fromOwner && !params.actor.isAdmin) {
          result = { ok: false, error: `Only sending unit (${ho.fromOwner}) may cancel before acceptance.` };
          return;
        }
        const stripRef = doc(db, 'strips', ho.stripId);
        const stripSnap = await tx.get(stripRef);
        if (!stripSnap.exists()) {
          result = { ok: false, error: 'Strip not found.' };
          return;
        }
        const current = stripServerTime(stripSnap.data() as Record<string, unknown>) as unknown as Strip;
        const nowIso = new Date().toISOString();
        const reason = (params.reason || 'Cancelled by sender').slice(0, 240);

        tx.update(hoRef, {
          status: HandoverState.CANCELLED,
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          reason,
          serverTime: serverTimestamp(),
        });

        if (ho.coordMessageId) {
          tx.update(doc(db, 'coordMessages', ho.coordMessageId), {
            status: 'CANCELLED',
            respondedAtUtc: nowIso,
            respondedByUid: params.actor.uid,
            respondedByRole: params.actor.positionRole,
            note: reason,
            serverTime: serverTimestamp(),
          });
        }

        tx.update(stripRef, {
          pendingHandoverId: null,
          pendingToOwner: null,
          pendingToState: null,
          pendingHandoverStatus: null,
          version: current.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });

        const ev = makeAuditDoc(params.actor, {
          stripId: current.id,
          callsign: current.callsign,
          action: 'HANDOVER_CANCEL',
          fromState: ho.fromState,
          toState: ho.fromState,
          detail: `Cancelled handover to ${ho.toOwner}: ${reason}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);

        result = {
          ok: true,
          handover: { ...ho, status: HandoverState.CANCELLED, respondedAtUtc: nowIso, reason },
          strip: {
            ...current,
            pendingHandoverId: null,
            pendingToOwner: null,
            pendingToState: null,
            pendingHandoverStatus: null,
            version: current.version + 1,
            updatedAt: nowIso,
          },
        };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'cancel handover') };
    }
  }

  async expireTimedOutHandovers(nowMs: number = Date.now()): Promise<number> {
    if (!auth.currentUser) return 0;
    try {
      const q = query(
        collection(db, 'handovers'),
        where('facility', '==', 'HAAB'),
        where('status', '==', HandoverState.PENDING),
        limit(100),
      );
      const snap = await getDocs(q);
      let count = 0;
      const nowIso = new Date(nowMs).toISOString();

      for (const hoDoc of snap.docs) {
        const ho = stripServerTime(hoDoc.data() as Record<string, unknown>) as unknown as HandoverRecord;
        if (new Date(ho.expiresAtUtc).getTime() > nowMs) continue;

        await runTransaction(db, async (tx) => {
          const freshHoSnap = await tx.get(hoDoc.ref);
          if (!freshHoSnap.exists()) return;
          const freshHo = stripServerTime(freshHoSnap.data() as Record<string, unknown>) as unknown as HandoverRecord;
          if (freshHo.status !== HandoverState.PENDING) return;

          // NEVER auto-accept on timeout — escalate to Supervisor and return to sender
          tx.update(hoDoc.ref, {
            status: HandoverState.TIMED_OUT,
            escalatedToSupervisor: true,
            respondedAtUtc: nowIso,
            respondedByUid: auth.currentUser?.uid || 'system',
            respondedByRole: PositionRole.SUPERVISOR,
            reason: `Timed out after ${freshHo.timeoutSeconds}s — escalated to Supervisor`.slice(0, 240),
            serverTime: serverTimestamp(),
          });

          const stripRef = doc(db, 'strips', freshHo.stripId);
          const stripSnap = await tx.get(stripRef);
          if (stripSnap.exists()) {
            const strip = stripServerTime(stripSnap.data() as Record<string, unknown>) as unknown as Strip;
            if (strip.pendingHandoverId === freshHo.id) {
              tx.update(stripRef, {
                pendingHandoverId: null,
                pendingToOwner: null,
                pendingToState: null,
                pendingHandoverStatus: null,
                version: strip.version + 1,
                updatedAt: nowIso,
                serverTime: serverTimestamp(),
              });
            }
          }

          const ev = makeAuditDoc(
            {
              uid: auth.currentUser?.uid || 'system',
              displayName: 'Timeout Escalation',
              email: auth.currentUser?.email || '',
              positionRole: PositionRole.SUPERVISOR,
            },
            {
              stripId: freshHo.stripId,
              callsign: freshHo.callsign,
              action: 'HANDOVER_TIMEOUT',
              fromState: freshHo.fromState,
              toState: freshHo.fromState,
              detail: `Handover ${freshHo.fromOwner} -> ${freshHo.toOwner} TIMED_OUT after ${freshHo.timeoutSeconds}s. Escalated to Supervisor (not auto-accepted).`,
            },
          );
          tx.set(doc(db, 'auditEvents', ev.id), ev.data);
          count += 1;
        });
      }
      return count;
    } catch {
      return 0;
    }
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
    try {
      const [config, stripSnap] = await Promise.all([
        this.loadConfigOnce(),
        getDoc(doc(db, 'strips', params.stripId)),
      ]);
      if (!stripSnap.exists()) return { ok: false, error: 'Strip not found.' };
      const strip = stripServerTime(stripSnap.data() as Record<string, unknown>) as unknown as Strip;
      const isTraining = Boolean(strip.isTraining || strip.kind === StripKind.LOCAL);
      const lead = checkCplLeadTime(strip, config);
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
        manualVoiceFallback: Boolean(params.manualVoiceFallback || config.handoverConfig.degradedMode),
        leadTimeMinutes: lead.leadTimeMinutes,
        leadTimeLateWarning: lead.isLate,
        createdAtUtc: nowIso,
        createdByUid: params.actor.uid,
        createdByRole: params.actor.positionRole,
        respondedAtUtc: isTraining ? nowIso : '',
        respondedByUid: isTraining ? 'training_sim' : '',
        respondedByRole: isTraining ? 'EXTERNAL_ACC' : '',
        note: (params.note || (isTraining ? 'Simulated training message (not transmitted)' : '')).slice(0, 240),
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'coordMessages', message.id), { ...message, serverTime: serverTimestamp() });
      const ev = makeAuditDoc(params.actor, {
        stripId: strip.id,
        callsign: strip.callsign,
        action: 'COORD_MSG_SENT',
        fromState: strip.state,
        toState: strip.state,
        detail: `${message.type} ${message.fromUnit} -> ${message.toUnit}${isTraining ? ' [SIMULATED TRAINING]' : ''}${warnings.length ? ` [${warnings.join('; ')}]` : ''}`,
      });
      batch.set(doc(db, 'auditEvents', ev.id), ev.data);
      await batch.commit();
      return { ok: true, message, warnings };
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'send coordination message') };
    }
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
    const msgRef = doc(db, 'coordMessages', params.messageId);
    try {
      const snap = await getDoc(msgRef);
      if (!snap.exists()) return { ok: false, error: 'Coordination message not found.' };
      const msg = stripServerTime(snap.data() as Record<string, unknown>) as unknown as CoordinationMessage;
      const nowIso = new Date().toISOString();
      const statusMap = { ACP: 'ACCEPTED', REJECTED: 'REJECTED', CNL: 'CANCELLED' } as const;
      const batch = writeBatch(db);
      batch.update(msgRef, {
        status: statusMap[params.decision],
        respondedAtUtc: nowIso,
        respondedByUid: params.actor.uid,
        respondedByRole: params.actor.positionRole,
        note: (params.note ?? msg.note).slice(0, 240),
        serverTime: serverTimestamp(),
      });
      const ev = makeAuditDoc(params.actor, {
        stripId: msg.stripId,
        callsign: msg.callsign,
        action: params.decision === 'ACP' ? 'COORD_MSG_ACP' : params.decision === 'CNL' ? 'COORD_MSG_CNL' : 'COORD_MSG_REJ',
        fromState: '',
        toState: '',
        detail: `${msg.type} -> ${params.decision}${params.note ? `: ${params.note}` : ''}`,
      });
      batch.set(doc(db, 'auditEvents', ev.id), ev.data);
      await batch.commit();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'respond coordination message') };
    }
  }

  async reorderStripInBay(params: {
    stripId: string;
    orderIndex: number;
    actor: ActorContext;
  }): Promise<{ ok: boolean; error?: string }> {
    if (params.actor.positionRole === PositionRole.SUPERVISOR) {
      return { ok: false, error: 'Supervisor is read-only and cannot reorder strips.' };
    }
    const stripRef = doc(db, 'strips', params.stripId);
    try {
      let result: { ok: boolean; error?: string } = { ok: false, error: 'Reorder failed.' };
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stripRef);
        if (!snap.exists()) {
          result = { ok: false, error: 'Strip not found.' };
          return;
        }
        const current = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Strip;
        if (current.owner !== params.actor.positionRole) {
          result = { ok: false, error: 'Only the strip owner may reorder within a bay.' };
          return;
        }
        const nowIso = new Date().toISOString();
        tx.update(stripRef, {
          orderIndex: Math.floor(params.orderIndex),
          version: current.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });
        const ev = makeAuditDoc(params.actor, {
          stripId: current.id,
          callsign: current.callsign,
          action: 'BAY_REORDER',
          fromState: current.state,
          toState: current.state,
          detail: `Reordered in bay to position ${params.orderIndex}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);
        result = { ok: true };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'reorder strip') };
    }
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
    const arrRef = doc(db, 'strips', params.arrivalStripId);
    try {
      let result: { ok: boolean; strip?: Strip; error?: string } = { ok: false, error: 'Turnaround link failed.' };
      await runTransaction(db, async (tx) => {
        const arrSnap = await tx.get(arrRef);
        if (!arrSnap.exists()) {
          result = { ok: false, error: 'Arrival strip not found.' };
          return;
        }
        const arr = stripServerTime(arrSnap.data() as Record<string, unknown>) as unknown as Strip;
        if (arr.kind !== StripKind.ARRIVAL) {
          result = { ok: false, error: 'Valid arrival strip required for turnaround linkage.' };
          return;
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
          lastTransfer: null,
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

        tx.set(doc(db, 'strips', dep.id), omitUndefined({ ...dep, serverTime: serverTimestamp() }));
        tx.update(arrRef, {
          linkedStripId: dep.id,
          linkedCallsign: dep.callsign,
          version: arr.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });
        const ev = makeAuditDoc(params.actor, {
          stripId: dep.id,
          callsign: dep.callsign,
          action: 'TURNAROUND_LINK',
          fromState: arr.callsign,
          toState: dep.callsign,
          detail: `Linked turnaround ${arr.callsign} -> ${dep.callsign} at stand ${arr.stand || 'TBD'}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);
        result = { ok: true, strip: dep };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'turnaround link') };
    }
  }

  async setStripEditLock(params: {
    stripId: string;
    field: string | null;
    actor: ActorContext;
  }): Promise<{ ok: boolean; error?: string }> {
    const stripRef = doc(db, 'strips', params.stripId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stripRef);
        if (!snap.exists()) return;
        const current = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Strip;
        if (params.field && current.editingByUid && current.editingByUid !== params.actor.uid) {
          return;
        }
        tx.update(stripRef, {
          editingByUid: params.field ? params.actor.uid : null,
          editingByName: params.field ? params.actor.displayName.slice(0, 80) : null,
          editingField: params.field ? params.field.slice(0, 32) : null,
          version: current.version + 1,
          updatedAt: new Date().toISOString(),
          serverTime: serverTimestamp(),
        });
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  async correctLastStep(params: {
    stripId: string;
    expectedVersion: number;
    actor: ActorContext;
    reason: string;
  }): Promise<TransitionResult> {
    const config = await this.loadConfigOnce();
    const stripRef = doc(db, 'strips', params.stripId);
    try {
      let result: TransitionResult = { ok: false, error: 'Correction aborted.' };
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stripRef);
        if (!snap.exists()) {
          result = { ok: false, error: 'Strip not found.' };
          return;
        }
        const current = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Strip;
        if (current.version !== params.expectedVersion) {
          result = { ok: false, conflict: true, error: `Conflict: ${current.callsign} was changed concurrently.` };
          return;
        }
        const guard = canCorrectLastStep(current, params.actor.positionRole, config);
        if (!guard.allowed) {
          result = { ok: false, error: guard.reason };
          return;
        }
        const nowIso = new Date().toISOString();
        const targetState = current.previousState!;
        const targetOwner = current.previousOwner!;
        const nextTimestamps = { ...current.timestamps };
        delete nextTimestamps[current.state];
        const clearActual =
          (current.kind === StripKind.DEPARTURE && current.state === DepartureState.AIRBORNE) ||
          (current.kind === StripKind.ARRIVAL && current.state === ArrivalState.LANDED) ||
          (current.kind === StripKind.LOCAL && current.state === LocalState.AIRBORNE);
        const nextActual = clearActual ? '' : current.actualTime;
        tx.update(stripRef, {
          state: targetState,
          owner: targetOwner,
          previousState: null,
          previousOwner: null,
          timestamps: nextTimestamps,
          actualTime: nextActual,
          version: current.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });
        const ev = makeAuditDoc(params.actor, {
          stripId: current.id,
          callsign: current.callsign,
          action: 'CORRECT_LAST_STEP',
          fromState: current.state,
          toState: targetState,
          detail: `Correction reason: ${params.reason || 'Controller correction'}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);
        result = {
          ok: true,
          strip: {
            ...current,
            state: targetState,
            owner: targetOwner,
            previousState: null,
            previousOwner: null,
            timestamps: nextTimestamps,
            actualTime: nextActual,
            version: current.version + 1,
            updatedAt: nowIso,
          },
        };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'correct step') };
    }
  }

  async updateStripFields(params: {
    stripId: string;
    expectedVersion: number;
    patch: Partial<Strip>;
    actor: ActorContext;
  }): Promise<TransitionResult> {
    const [config, allStrips] = await Promise.all([this.loadConfigOnce(), this.loadAllStripsOnce()]);
    const stripRef = doc(db, 'strips', params.stripId);
    const targetStrip = allStrips.find((s) => s.id === params.stripId);
    const knownCallsign = targetStrip?.callsign ?? '';

    for (const key of Object.keys(params.patch) as (keyof Strip)[]) {
      const check = canEditStripField(key, params.actor.positionRole);
      if (!check.allowed) {
        await this.writeRefusedAudit(params.actor, params.stripId, knownCallsign, '', '', check.reason ?? `Unauthorized edit: ${String(key)}`);
        return { ok: false, error: check.reason };
      }
    }

    if (params.patch.runway !== undefined) {
      const rwyCheck = validateRunway(params.patch.runway, config);
      if (!rwyCheck.allowed) {
        await this.writeRefusedAudit(params.actor, params.stripId, knownCallsign, '', '', rwyCheck.reason ?? `Closed/invalid runway ${params.patch.runway}`);
        return { ok: false, error: rwyCheck.reason };
      }
    }

    const warnings: string[] = [];
    if (params.patch.squawk !== undefined) {
      const sqCheck = validateSquawk(params.patch.squawk, params.stripId, allStrips, config, targetStrip);
      if (!sqCheck.valid) {
        await this.writeRefusedAudit(params.actor, params.stripId, knownCallsign, '', '', sqCheck.error ?? 'Invalid squawk');
        return { ok: false, error: sqCheck.error };
      }
      if (sqCheck.warning) warnings.push(sqCheck.warning);
    }

    try {
      let result: TransitionResult = { ok: false, error: 'Update failed.' };
      const squawkPeerIds =
        params.patch.squawk && config.rules.enforceUniqueSquawk
          ? allStrips.filter((s) => s.id !== params.stripId && s.owner !== 'CLOSED' && s.squawk).map((s) => s.id)
          : [];

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stripRef);
        if (!snap.exists()) {
          result = { ok: false, error: 'Strip not found.' };
          return;
        }
        const current = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Strip;
        if (current.version !== params.expectedVersion) {
          result = { ok: false, conflict: true, error: `Conflict: ${current.callsign} was updated by another controller.` };
          return;
        }
        if (current.owner === 'CLOSED') {
          result = { ok: false, error: `Strip ${current.callsign} is closed and cannot be edited.` };
          return;
        }
        if (squawkPeerIds.length > 0 && params.patch.squawk) {
          const peerSnaps = await Promise.all(squawkPeerIds.map((id) => tx.get(doc(db, 'strips', id))));
          const peerStrips = peerSnaps
            .filter((ps) => ps.exists())
            .map((ps) => stripServerTime(ps.data() as Record<string, unknown>) as unknown as Strip);
          const recheck = validateSquawk(params.patch.squawk, current.id, peerStrips, config, current);
          if (!recheck.valid) {
            const ev = makeAuditDoc(params.actor, {
              stripId: current.id,
              callsign: current.callsign,
              action: 'REFUSED_ACTION',
              fromState: current.state,
              toState: current.state,
              detail: recheck.error ?? 'Duplicate squawk',
            });
            tx.set(doc(db, 'auditEvents', ev.id), ev.data);
            result = { ok: false, conflict: true, error: recheck.error };
            return;
          }
        }
        const nowIso = new Date().toISOString();
        const merged = sanitizeStripForWrite({
          ...current,
          ...params.patch,
          version: current.version + 1,
          updatedAt: nowIso,
        });

        const payload: Record<string, unknown> = {
          version: merged.version,
          updatedAt: merged.updatedAt,
          serverTime: serverTimestamp(),
        };
        for (const key of Object.keys(params.patch) as (keyof Strip)[]) {
          if (merged[key] !== undefined) {
            payload[key] = merged[key];
          }
        }

        tx.update(stripRef, payload);

        const ev = makeAuditDoc(params.actor, {
          stripId: current.id,
          callsign: current.callsign,
          action: params.patch.squawk !== undefined ? 'SET_SQUAWK' : 'EDIT_FIELD',
          fromState: current.state,
          toState: current.state,
          detail: `Updated [${Object.keys(params.patch).join(', ')}]${warnings.length ? ` (${warnings.join('; ')})` : ''}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);

        if (params.patch.squawk && EMERGENCY_SQUAWKS[params.patch.squawk]) {
          const alertEv = makeAuditDoc(params.actor, {
            stripId: current.id,
            callsign: current.callsign,
            action: 'EMERGENCY_ALERT',
            fromState: current.state,
            toState: current.state,
            detail: `${EMERGENCY_SQUAWKS[params.patch.squawk]} — SUPERVISOR NOTIFIED`,
          });
          tx.set(doc(db, 'auditEvents', alertEv.id), alertEv.data);
        }

        result = { ok: true, strip: merged, warnings };
      });
      return result;
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'edit strip') };
    }
  }

  async createStrips(
    strips: Strip[],
    actor: ActorContext,
    sourceLabel: string,
  ): Promise<{ ok: boolean; count: number; skipped?: number; skippedReasons?: string[]; error?: string }> {
    if (actor.positionRole === PositionRole.SUPERVISOR && !actor.isAdmin) {
      return { ok: false, count: 0, error: 'Supervisor is read-only and cannot import flights.' };
    }

    const validStrips: Strip[] = [];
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
      validStrips.push(clean);
    }

    if (validStrips.length === 0) {
      return {
        ok: false,
        count: 0,
        skipped: skippedReasons.length,
        skippedReasons,
        error:
          skippedReasons.length > 0
            ? `No valid strips to save (${skippedReasons.length} bad row(s) excluded). First issue: ${skippedReasons[0]}`
            : 'No valid strips provided.',
      };
    }

    const commitOneStrip = async (clean: Strip) => {
      const singleBatch = writeBatch(db);
      singleBatch.set(doc(db, 'strips', clean.id), omitUndefined({ ...clean, serverTime: serverTimestamp() }));
      const ev = makeAuditDoc(actor, {
        stripId: clean.id,
        callsign: clean.callsign,
        action: sourceLabel === 'SEED' ? 'SEED' : sourceLabel === 'MANUAL_CREATE' ? 'CREATE' : 'IMPORT',
        fromState: '',
        toState: clean.state,
        detail: `${sourceLabel}: ${clean.adep} -> ${clean.ades} (${clean.aircraftType})`,
      });
      singleBatch.set(doc(db, 'auditEvents', ev.id), ev.data);
      try {
        await singleBatch.commit();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`strips/${clean.id} + auditEvents/${ev.id} denied: ${msg}`);
      }
    };

    let createdCount = 0;

    try {
      const batchSize = 20;
      for (let i = 0; i < validStrips.length; i += batchSize) {
        const chunk = validStrips.slice(i, i + batchSize);
        const batch = writeBatch(db);
        for (const clean of chunk) {
          batch.set(doc(db, 'strips', clean.id), omitUndefined({ ...clean, serverTime: serverTimestamp() }));
          const ev = makeAuditDoc(actor, {
            stripId: clean.id,
            callsign: clean.callsign,
            action: sourceLabel === 'SEED' ? 'SEED' : sourceLabel === 'MANUAL_CREATE' ? 'CREATE' : 'IMPORT',
            fromState: '',
            toState: clean.state,
            detail: `${sourceLabel}: ${clean.adep} -> ${clean.ades} (${clean.aircraftType})`,
          });
          batch.set(doc(db, 'auditEvents', ev.id), ev.data);
        }

        try {
          await batch.commit();
          createdCount += chunk.length;
        } catch (batchErr) {
          const msg = batchErr instanceof Error ? batchErr.message : String(batchErr);
          const isPerm = msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions');
          if (!isPerm) throw batchErr;

          for (const clean of chunk) {
            try {
              await commitOneStrip(clean);
              createdCount += 1;
            } catch (singleErr) {
              const sMsg = singleErr instanceof Error ? singleErr.message : String(singleErr);
              skippedReasons.push(`${clean.callsign}: rejected by server (${sMsg})`);
            }
          }
        }
      }

      if (createdCount === 0) {
        return {
          ok: false,
          count: 0,
          skipped: skippedReasons.length,
          skippedReasons,
          error:
            skippedReasons.length > 0
              ? `Could not create strips. ${skippedReasons[0]}`
              : 'Server rejected strip creation. Check your account role and try again.',
        };
      }

      return { ok: true, count: createdCount, skipped: skippedReasons.length, skippedReasons };
    } catch (error) {
      return {
        ok: false,
        count: createdCount,
        skipped: skippedReasons.length,
        skippedReasons,
        error: readableErrorMessage(error, 'import strips'),
      };
    }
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
    const stripRef = doc(db, 'strips', params.stripId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stripRef);
        if (!snap.exists()) throw new Error('Strip not found.');
        const strip = stripServerTime(snap.data() as Record<string, unknown>) as unknown as Strip;
        if (scope === 'TOWER_APPROACH' && strip.kind !== StripKind.DEPARTURE) {
          throw new Error('Tower → Approach level coordination requests apply to departures.');
        }
        const nowIso = new Date().toISOString();
        const reqId = makeId('coord');
        const level = params.requestedLevel.toUpperCase().slice(0, 12);
        const note = (params.note || `Request ${level}`).slice(0, 240);
        const targetUnit = scope === 'APPROACH_ACC' ? 'Area (ACC)' : 'Approach';

        tx.set(doc(db, 'coordinationRequests', reqId), {
          id: reqId,
          facility: 'HAAB',
          stripId: strip.id,
          callsign: strip.callsign,
          requestedLevel: level,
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
          note,
          serverTime: serverTimestamp(),
        });

        tx.update(stripRef, {
          ...(scope === 'APPROACH_ACC'
            ? { accCoordinationStatus: 'REQUESTED' }
            : { coordinationStatus: 'REQUESTED' }),
          coordinationNote: note,
          version: strip.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });

        const ev = makeAuditDoc(params.actor, {
          stripId: strip.id,
          callsign: strip.callsign,
          action: 'COORD_REQUEST',
          fromState: strip.state,
          toState: strip.state,
          detail: `Requested ${level} from ${targetUnit} (${strip.route})${note ? ` · ${note}` : ''}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'request coordination') };
    }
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
    const reqRef = doc(db, 'coordinationRequests', params.requestId);
    const stripRef = doc(db, 'strips', params.stripId);
    try {
      await runTransaction(db, async (tx) => {
        const [reqSnap, stripSnap] = await Promise.all([tx.get(reqRef), tx.get(stripRef)]);
        if (!reqSnap.exists() || !stripSnap.exists()) throw new Error('Request or strip not found.');
        const req = stripServerTime(reqSnap.data() as Record<string, unknown>) as unknown as CoordinationRequest;
        const strip = stripServerTime(stripSnap.data() as Record<string, unknown>) as unknown as Strip;
        if (req.status !== 'REQUESTED') throw new Error('Request has already been resolved.');

        const isAccScope = req.scope === 'APPROACH_ACC';
        if (isAccScope && params.actor.positionRole !== PositionRole.AREA && !params.actor.isAdmin) {
          throw new Error('Only Area (ACC) may confirm or reject Approach → Area requests.');
        }
        if (!isAccScope && params.actor.positionRole !== PositionRole.APPROACH && !params.actor.isAdmin) {
          throw new Error('Only Approach may confirm or reject Tower → Approach level requests.');
        }

        const nowIso = new Date().toISOString();
        const level = (params.confirmedLevel || req.requestedLevel).toUpperCase().slice(0, 12);
        const note = (params.note ?? req.note).slice(0, 240);
        const responderLabel = isAccScope ? 'Area (ACC)' : 'Approach';

        tx.update(reqRef, {
          status: params.decision,
          confirmedLevel: params.decision === 'CONFIRMED' ? level : '',
          respondedAtUtc: nowIso,
          respondedByUid: params.actor.uid,
          respondedByRole: params.actor.positionRole,
          note,
          serverTime: serverTimestamp(),
        });

        tx.update(stripRef, {
          ...(isAccScope
            ? { accCoordinationStatus: params.decision }
            : { coordinationStatus: params.decision }),
          coordinationNote: (params.decision === 'CONFIRMED'
            ? `${responderLabel} confirmed ${level}`
            : `${responderLabel} rejected${note ? ` · ${note}` : ''}`
          ).slice(0, 240),
          clearedLevel: params.decision === 'CONFIRMED' ? level : strip.clearedLevel,
          version: strip.version + 1,
          updatedAt: nowIso,
          serverTime: serverTimestamp(),
        });

        const ev = makeAuditDoc(params.actor, {
          stripId: strip.id,
          callsign: strip.callsign,
          action: params.decision === 'CONFIRMED' ? 'COORD_CONFIRM' : 'COORD_REJECT',
          fromState: strip.state,
          toState: strip.state,
          detail: `${responderLabel} ${params.decision} ${level}${note ? ` — ${note}` : ''}`,
        });
        tx.set(doc(db, 'auditEvents', ev.id), ev.data);
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'respond coordination') };
    }
  }

  async updateConfig(config: SystemConfig, actor: ActorContext): Promise<{ ok: boolean; error?: string }> {
    if (!actor.isAdmin) {
      return { ok: false, error: 'Only administrators may save global unit configuration to the server.' };
    }
    try {
      const nowIso = new Date().toISOString();
      const payload = {
        facility: 'HAAB',
        airportName: config.airportName.slice(0, 120),
        colourScheme: config.colourScheme,
        displayTimezone: config.displayTimezone,
        rackWarningThreshold: Math.max(1, Math.min(50, Math.floor(config.rackWarningThreshold))),
        frequencies: {
          delivery: config.frequencies.delivery.slice(0, 20),
          ground: config.frequencies.ground.slice(0, 20),
          tower: config.frequencies.tower.slice(0, 20),
          approach: config.frequencies.approach.slice(0, 20),
          area: config.frequencies.area.slice(0, 24),
          externalAcc: config.frequencies.externalAcc.slice(0, 24),
        },
        activeRunways: config.activeRunways.slice(0, 10),
        closedRunways: config.closedRunways.slice(0, 10),
        takeoffPositions: config.takeoffPositions.slice(0, 20),
        currentQnh: config.currentQnh.slice(0, 8),
        rules: config.rules,
        westEastRules: config.westEastRules,
        ssrAllotments: config.ssrAllotments.slice(0, 20),
        neighbourFirs: config.neighbourFirs.slice(0, 12),
        handoverConfig: {
          sameUnitAutoAccept: Boolean(config.handoverConfig.sameUnitAutoAccept),
          sameUnitTimeoutSec: Math.max(10, Math.min(1800, Math.floor(config.handoverConfig.sameUnitTimeoutSec))),
          approachAreaTimeoutSec: Math.max(10, Math.min(1800, Math.floor(config.handoverConfig.approachAreaTimeoutSec))),
          externalAccTimeoutSec: Math.max(10, Math.min(1800, Math.floor(config.handoverConfig.externalAccTimeoutSec))),
          cplLeadTimeMinutes: Math.max(1, Math.min(120, Math.floor(config.handoverConfig.cplLeadTimeMinutes))),
          degradedMode: Boolean(config.handoverConfig.degradedMode),
        },
        updatedAt: nowIso,
        updatedBy: actor.uid,
        serverTime: serverTimestamp(),
      };
      await setDoc(doc(db, 'config', 'haab_main'), payload);
      const ev = makeAuditDoc(actor, {
        stripId: '',
        callsign: '',
        action: 'CONFIG_UPDATE',
        fromState: '',
        toState: '',
        detail: `Updated config: scheme=${config.colourScheme}, autoAccept=${config.handoverConfig.sameUnitAutoAccept}, degraded=${config.handoverConfig.degradedMode}, SSR=${config.ssrAllotments.length}`,
      });
      await setDoc(doc(db, 'auditEvents', ev.id), ev.data);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: readableErrorMessage(error, 'save config') };
    }
  }
}
