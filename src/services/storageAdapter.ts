import {
  ActorContext,
  AuditEvent,
  CoordinationMessage,
  CoordinationRequest,
  CoordMessageType,
  HandoverRecord,
  PositionRole,
  Strip,
  StripState,
  SystemConfig,
  TransitionResult,
  UserProfile,
} from '../domain/types';

export interface ConnectionState {
  status: 'online' | 'degraded' | 'offline';
  fromCache: boolean;
  lastSyncUtc: string | null;
}

export interface RepositoryCallbacks {
  onStrips: (strips: Strip[]) => void;
  onCoordination: (requests: CoordinationRequest[]) => void;
  onHandovers?: (handovers: HandoverRecord[]) => void;
  onCoordMessages?: (messages: CoordinationMessage[]) => void;
  onAuditEvents: (events: AuditEvent[]) => void;
  onConfig: (config: SystemConfig) => void;
  onConnection: (conn: ConnectionState) => void;
  onError: (message: string) => void;
}

/**
 * Storage adapter interface so Firestore can be swapped for Node.js/WebSockets or
 * an in-memory repository for automated tests without touching UI or domain rules.
 */
export interface StripRepository {
  readonly backendName: string;

  subscribe(callbacks: RepositoryCallbacks): () => void;

  ensureUserProfile(actor: ActorContext): Promise<UserProfile>;

  updateUserPosition(actor: ActorContext, positionRole: PositionRole): Promise<UserProfile>;

  transitionStrip(params: {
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
    /** Explicit confirmation passed after safety confirm dialog for irreversible moves */
    confirmed?: boolean;
  }): Promise<TransitionResult>;

  acceptHandover(params: {
    handoverId: string;
    actor: ActorContext;
    note?: string;
    manualVoiceFallback?: boolean;
  }): Promise<TransitionResult>;

  rejectHandover(params: {
    handoverId: string;
    actor: ActorContext;
    reason: string;
  }): Promise<TransitionResult>;

  cancelHandover(params: {
    handoverId: string;
    actor: ActorContext;
    reason?: string;
  }): Promise<TransitionResult>;

  expireTimedOutHandovers(nowMs?: number): Promise<number>;

  sendCoordinationMessage(params: {
    stripId: string;
    type: CoordMessageType;
    toUnit: Strip['owner'];
    actor: ActorContext;
    note?: string;
    neighbourFirCode?: string | null;
    transferPoint?: string | null;
    estimatedTimeUtc?: string | null;
    manualVoiceFallback?: boolean;
  }): Promise<{ ok: boolean; message?: CoordinationMessage; warnings?: string[]; error?: string }>;

  respondCoordinationMessage(params: {
    messageId: string;
    decision: 'ACP' | 'REJECTED' | 'CNL';
    actor: ActorContext;
    note?: string;
  }): Promise<{ ok: boolean; error?: string }>;

  reorderStripInBay(params: {
    stripId: string;
    orderIndex: number;
    actor: ActorContext;
  }): Promise<{ ok: boolean; error?: string }>;

  createLinkedTurnaroundDeparture(params: {
    arrivalStripId: string;
    callsign: string;
    ades: string;
    estimatedTime: string;
    actor: ActorContext;
  }): Promise<{ ok: boolean; strip?: Strip; error?: string }>;

  setStripEditLock(params: {
    stripId: string;
    field: string | null;
    actor: ActorContext;
  }): Promise<{ ok: boolean; error?: string }>;

  correctLastStep(params: {
    stripId: string;
    expectedVersion: number;
    actor: ActorContext;
    reason: string;
  }): Promise<TransitionResult>;

  updateStripFields(params: {
    stripId: string;
    expectedVersion: number;
    patch: Partial<Strip>;
    actor: ActorContext;
  }): Promise<TransitionResult>;

  createStrips(
    strips: Strip[],
    actor: ActorContext,
    sourceLabel: string,
  ): Promise<{ ok: boolean; count: number; skipped?: number; skippedReasons?: string[]; error?: string }>;

  requestLevelCoordination(params: {
    stripId: string;
    requestedLevel: string;
    actor: ActorContext;
    note?: string;
    scope?: 'TOWER_APPROACH' | 'APPROACH_ACC';
  }): Promise<{ ok: boolean; error?: string }>;

  respondCoordination(params: {
    requestId: string;
    stripId: string;
    decision: 'CONFIRMED' | 'REJECTED';
    confirmedLevel?: string;
    actor: ActorContext;
    note?: string;
  }): Promise<{ ok: boolean; error?: string }>;

  updateConfig(config: SystemConfig, actor: ActorContext): Promise<{ ok: boolean; error?: string }>;
}
