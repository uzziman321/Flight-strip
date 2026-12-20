import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, HardDrive, Moon, Sun, WifiOff, X } from 'lucide-react';
import { AuditLogView } from './components/AuditLogView';
import { ConfigView } from './components/ConfigView';
import { CoordinationBoard } from './components/CoordinationBoard';
import { CreateFlightCardModal } from './components/CreateFlightCardModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StripLayoutMode } from './components/FlightStripCard';
import { HandoverConfirmModal } from './components/HandoverConfirmModal';
import { ImportModal } from './components/ImportModal';
import { RackBoard } from './components/RackBoard';
import { StripDetailDrawer } from './components/StripDetailDrawer';
import {
  ALL_POSITIONS,
  DEFAULT_CONFIG,
  getPositionFrequency,
  POSITION_LABELS,
} from './domain/constants';
import {
  buildAllFictitiousEtFlights,
  buildAllFictitiousEtScenarioFlights,
  buildIntlWhiteOverflights,
} from './domain/fictitiousEtFlights';
import {
  canTransitionStrip,
  compareStripOrder,
  formatClockFromIso,
  getBayForStrip,
  getNextStep,
  isRunwayQueueStrip,
} from './domain/rules';
import { getTransitionRule, TransitionRule } from './domain/transitions';
import {
  ActorContext,
  AuditEvent,
  ColourScheme,
  CoordinationMessage,
  CoordinationRequest,
  CoordMessageType,
  DisplayTimezone,
  HandoverRecord,
  HandoverState,
  PositionRole,
  Strip,
  StripState,
  SystemConfig,
  UserProfile,
} from './domain/types';
import { LocalStorageStripRepository } from './services/localStorageAdapter';
import { ConnectionState, StripRepository } from './services/storageAdapter';

type ActiveTab = 'strips' | 'coordination' | 'audit' | 'settings';

interface BannerMessage {
  kind: 'error' | 'warning' | 'success';
  text: string;
}

interface PendingConfirmState {
  strip: Strip;
  rule: TransitionRule;
  warnings: string[];
}

const LOCAL_ACTOR: ActorContext = {
  uid: 'local-controller',
  displayName: 'Local Controller',
  email: 'local@haab.efs',
  positionRole: PositionRole.DELIVERY,
  isAdmin: true,
};

const repo = new LocalStorageStripRepository();

function EfsWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  const [strips, setStrips] = useState<Strip[]>([]);
  const [coordination, setCoordination] = useState<CoordinationRequest[]>([]);
  const [handovers, setHandovers] = useState<HandoverRecord[]>([]);
  const [coordMessages, setCoordMessages] = useState<CoordinationMessage[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [serverConfig, setServerConfig] = useState<SystemConfig>(DEFAULT_CONFIG);
  const [localSchemeOverride, setLocalSchemeOverride] = useState<ColourScheme | null>(null);
  const [localTzOverride, setLocalTzOverride] = useState<DisplayTimezone | null>(null);

  const [connection, setConnection] = useState<ConnectionState>({
    status: 'online',
    fromCache: false,
    lastSyncUtc: null,
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('strips');
  const [selectedStripId, setSelectedStripId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [createCardOpen, setCreateCardOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmState | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('haab_efs_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const stripLayout: StripLayoutMode = 'photo_rack';
  const handleChangeLayoutMode = useCallback(() => {}, []);

  const toastTimerRef = useRef<number | null>(null);

  const showBanner = useCallback((kind: BannerMessage['kind'], text: string) => {
    setBanner({ kind, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    if (kind === 'success') {
      toastTimerRef.current = window.setTimeout(() => setBanner(null), 4500);
    }
  }, []);

  // Effective config combines global server config with optional local workstation view overrides
  const effectiveConfig = useMemo<SystemConfig>(
    () => ({
      ...serverConfig,
      colourScheme: localSchemeOverride ?? serverConfig.colourScheme,
      displayTimezone: localTzOverride ?? serverConfig.displayTimezone,
    }),
    [serverConfig, localSchemeOverride, localTzOverride],
  );

  // Sync Tailwind .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('haab_efs_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // 30-second UTC clock & elapsed-time display tick
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Periodic handover timeout escalation check (never auto-accepts; escalates to SUPERVISOR)
  useEffect(() => {
    if (!authReady || connection.status !== 'online') return;
    const id = window.setInterval(() => {
      void repo.expireTimedOutHandovers(Date.now());
    }, 15_000);
    return () => window.clearInterval(id);
  }, [authReady, connection.status]);

  // Bootstrap local controller profile in localStorage (no login required)
  useEffect(() => {
    let active = true;
    void repo.ensureUserProfile(LOCAL_ACTOR).then((profile) => {
      if (!active) return;
      setUserProfile(profile);
      setAuthReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const profileUid = userProfile?.uid ?? null;

  // Subscribe to local repository updates once profile is loaded
  useEffect(() => {
    if (!authReady || !profileUid) return;
    const unsub = repo.subscribe({
      onStrips: setStrips,
      onCoordination: setCoordination,
      onHandovers: setHandovers,
      onCoordMessages: setCoordMessages,
      onAuditEvents: setAuditEvents,
      onConfig: setServerConfig,
      onConnection: setConnection,
      onError: (msg) => showBanner('error', msg),
    });
    return unsub;
  }, [authReady, profileUid, showBanner]);

  // One-time auto-seed of all test flights (46 ET flights + Emirates UAE721 & Qatar QTR1341 overflights)
  // so anyone opening the published app sees them immediately without importing from Settings.
  useEffect(() => {
    if (!authReady || !profileUid) return;
    const flagKey = 'haab_efs_auto_seed_flights_v2';
    try {
      if (localStorage.getItem(flagKey) === '1') return;
      localStorage.setItem(flagKey, '1');
    } catch {
      return;
    }
    const snapshot = repo.getStripsSnapshot();
    const openCallsigns = new Set(snapshot.filter((s) => s.owner !== 'CLOSED').map((s) => s.callsign));
    const openSquawks = new Set(snapshot.filter((s) => s.owner !== 'CLOSED' && s.squawk).map((s) => s.squawk));
    const seeded = [
      ...buildAllFictitiousEtScenarioFlights(DEFAULT_CONFIG, profileUid),
      ...buildIntlWhiteOverflights(DEFAULT_CONFIG, profileUid),
    ]
      .filter((c) => !openCallsigns.has(c.callsign))
      .map((c) => {
        const keepSquawk =
          Boolean(c.squawk) &&
          (c.squawk === '7500' ||
            c.squawk === '7600' ||
            c.squawk === '7700' ||
            !openSquawks.has(c.squawk));
        if (keepSquawk && c.squawk) openSquawks.add(c.squawk);
        return {
          ...c,
          squawk: keepSquawk ? c.squawk : '',
        };
      });
    if (seeded.length > 0) {
      void repo.createStrips(seeded, LOCAL_ACTOR, 'AUTO_SEED_DEMO_FLIGHTS');
    }
  }, [authReady, profileUid]);

  const rawRole = userProfile?.positionRole ?? PositionRole.DELIVERY;
  const activeRole = rawRole === PositionRole.EXTERNAL_ACC ? PositionRole.AREA : rawRole;
  const isAdmin = Boolean(userProfile?.isAdmin);
  const isOffline = connection.status === 'offline';

  const currentActor = useMemo<ActorContext | null>(() => {
    if (!userProfile) return null;
    return {
      uid: userProfile.uid,
      displayName: userProfile.displayName,
      email: userProfile.email,
      positionRole: userProfile.positionRole,
      isAdmin: userProfile.isAdmin,
    };
  }, [userProfile]);

  const positionCounts = useMemo(() => {
    const counts: Record<PositionRole, number> = {
      [PositionRole.DELIVERY]: 0,
      [PositionRole.GROUND]: 0,
      [PositionRole.TOWER]: 0,
      [PositionRole.APPROACH]: 0,
      [PositionRole.AREA]: 0,
      [PositionRole.EXTERNAL_ACC]: 0,
      [PositionRole.SUPERVISOR]: 0,
    };
    for (const s of strips) {
      if (s.owner !== 'CLOSED') counts[s.owner] += 1;
      counts[PositionRole.SUPERVISOR] += 1;
    }
    return counts;
  }, [strips]);

  const pendingCoordCount = useMemo(() => {
    const reqCount = coordination.filter(
      (r) => r.status === 'REQUESTED' && r.scope !== 'APPROACH_ACC',
    ).length;
    const hoCount = handovers.filter(
      (h) =>
        h.status === HandoverState.PENDING ||
        h.status === HandoverState.REQUESTED ||
        h.status === HandoverState.TIMED_OUT,
    ).length;
    return reqCount + hoCount;
  }, [coordination, handovers]);

  const selectedStrip = useMemo(
    () => (selectedStripId ? strips.find((s) => s.id === selectedStripId) ?? null : null),
    [strips, selectedStripId],
  );

  const handleSwitchPosition = async (role: PositionRole) => {
    if (!currentActor) return;
    try {
      const updated = await repo.updateUserPosition(currentActor, role);
      setUserProfile(updated);
      const freq = getPositionFrequency(role, effectiveConfig);
      showBanner('success', `Active position switched to ${POSITION_LABELS[role]}${freq ? ` (${freq})` : ''}.`);
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Unable to switch position.');
    }
  };

  const executeTransition = useCallback(
    async (
      strip: Strip,
      targetState: StripState,
      opts?: {
        note?: string;
        transferPoint?: string;
        transferTimeUtc?: string;
        manualVoiceFallback?: boolean;
        confirmed?: boolean;
      },
    ) => {
      if (!currentActor) return;
      const res = await repo.transitionStrip({
        stripId: strip.id,
        expectedState: strip.state,
        expectedOwner: strip.owner,
        expectedVersion: strip.version,
        targetState,
        actor: currentActor,
        note: opts?.note,
        transferPoint: opts?.transferPoint,
        transferTimeUtc: opts?.transferTimeUtc,
        manualVoiceFallback: opts?.manualVoiceFallback,
        confirmed: opts?.confirmed,
      });
      if (!res.ok) {
        showBanner('error', res.error || 'Action refused.');
        return;
      }
      if (res.pendingAcceptance && res.handover) {
        const dest =
          res.handover.toOwner === 'CLOSED'
            ? 'Closed'
            : POSITION_LABELS[res.handover.toOwner];
        const warnText = res.warnings?.length ? ` ${res.warnings.join(' ')}` : '';
        showBanner(
          res.warnings?.length ? 'warning' : 'success',
          `${strip.callsign}: Transferring to ${dest} (${targetState}). Sender retains ownership until accepted.${warnText}`,
        );
        return;
      }
      if (res.warnings?.length) {
        showBanner('warning', `${strip.callsign} moved to ${targetState}. ${res.warnings.join(' ')}`);
      } else {
        const ownerLabel =
          res.strip?.owner === 'CLOSED'
            ? 'Closed'
            : res.strip
              ? POSITION_LABELS[res.strip.owner]
              : '';
        showBanner('success', `${strip.callsign} → ${targetState} (${ownerLabel}).`);
      }
    },
    [currentActor, showBanner],
  );

  const handleRequestTransition = useCallback(
    (strip: Strip, targetState: StripState) => {
      if (!currentActor) return;
      const rule = getTransitionRule(strip.kind, strip.state, targetState);
      if (!rule) {
        showBanner('error', `Invalid transition from ${strip.state} to ${targetState}.`);
        return;
      }
      const guard = canTransitionStrip(strip, targetState, currentActor.positionRole, strips, effectiveConfig);
      if (!guard.allowed) {
        showBanner('error', guard.reason || rule.errorLabel);
        return;
      }
      if (rule.requiresConfirm || isOffline || effectiveConfig.handoverConfig.degradedMode) {
        setPendingConfirm({ strip, rule, warnings: guard.warnings ?? [] });
        return;
      }
      void executeTransition(strip, targetState);
    },
    [currentActor, strips, effectiveConfig, isOffline, executeTransition, showBanner],
  );

  const handleAdvanceStrip = useCallback(
    async (strip: Strip) => {
      const next = getNextStep(strip);
      if (!next) {
        showBanner('warning', `${strip.callsign} is already at its final state (${strip.state}).`);
        return;
      }
      handleRequestTransition(strip, next.state);
    },
    [handleRequestTransition, showBanner],
  );

  // Global "H" shortcut to hand over the currently selected strip when not typing in a field
  useEffect(() => {
    if (!selectedStrip || activeTab !== 'strips' || importOpen || createCardOpen || pendingConfirm) return;
    if (activeRole === PositionRole.SUPERVISOR || selectedStrip.owner !== activeRole) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'h' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (target?.isContentEditable) return;
      e.preventDefault();
      void handleAdvanceStrip(selectedStrip);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedStrip, activeTab, importOpen, createCardOpen, pendingConfirm, activeRole, handleAdvanceStrip]);

  const handleAcceptHandover = useCallback(
    async (handoverId: string) => {
      if (!currentActor) return;
      const res = await repo.acceptHandover({
        handoverId,
        actor: currentActor,
        manualVoiceFallback: effectiveConfig.handoverConfig.degradedMode,
      });
      if (!res.ok) {
        showBanner('error', res.error || 'Could not accept handover.');
        return;
      }
      showBanner('success', `Handover accepted for ${res.strip?.callsign ?? 'strip'}.`);
    },
    [currentActor, effectiveConfig.handoverConfig.degradedMode, showBanner],
  );

  const handleRejectHandover = useCallback(
    async (handoverId: string, reason: string) => {
      if (!currentActor) return;
      const res = await repo.rejectHandover({ handoverId, actor: currentActor, reason });
      if (!res.ok) {
        showBanner('error', res.error || 'Could not reject handover.');
        return;
      }
      showBanner('warning', `Handover rejected (${reason}). Strip returned to sender.`);
    },
    [currentActor, showBanner],
  );

  const handleCancelHandover = useCallback(
    async (handoverId: string) => {
      if (!currentActor) return;
      const res = await repo.cancelHandover({ handoverId, actor: currentActor, reason: 'Cancelled by sender' });
      if (!res.ok) {
        showBanner('error', res.error || 'Could not cancel handover.');
        return;
      }
      showBanner('warning', 'Pending handover cancelled. Strip remains with sender.');
    },
    [currentActor, showBanner],
  );

  const handleReorderStrip = useCallback(
    async (stripId: string, delta: -1 | 1) => {
      if (!currentActor) return;
      const target = strips.find((s) => s.id === stripId);
      if (!target) return;
      const inRunwayQueue = isRunwayQueueStrip(target);
      const bay = getBayForStrip(target);
      const peers = strips
        .filter((s) =>
          inRunwayQueue
            ? isRunwayQueueStrip(s)
            : s.owner !== 'CLOSED' && getBayForStrip(s) === bay,
        )
        .sort(compareStripOrder);
      const idx = peers.findIndex((s) => s.id === stripId);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= peers.length) return;

      // Reassign clean spaced integers around the target slot so every click shifts order by 1.
      const reordered = [...peers];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(nextIdx, 0, moved);

      const updates: Array<{ stripId: string; orderIndex: number }> = [];
      const prevOrder = nextIdx > 0 ? reordered[nextIdx - 1].orderIndex : undefined;
      const nextOrder =
        nextIdx < reordered.length - 1 ? reordered[nextIdx + 1].orderIndex : undefined;

      if (
        (prevOrder === undefined || nextOrder === undefined || nextOrder - prevOrder >= 2) &&
        (prevOrder !== undefined || nextOrder !== undefined)
      ) {
        const computed =
          prevOrder !== undefined && nextOrder !== undefined
            ? Math.floor((prevOrder + nextOrder) / 2)
            : prevOrder !== undefined
              ? prevOrder + 10
              : (nextOrder as number) - 10;
        updates.push({ stripId, orderIndex: computed });
      } else {
        reordered.forEach((s, i) => {
          const desired = (i + 1) * 10;
          if (s.owner === currentActor.positionRole && s.orderIndex !== desired) {
            updates.push({ stripId: s.id, orderIndex: desired });
          }
        });
        if (!updates.some((u) => u.stripId === stripId)) {
          const neighbor = peers[nextIdx];
          const fallback =
            delta < 0 ? (neighbor.orderIndex ?? nextIdx * 10) - 1 : (neighbor.orderIndex ?? nextIdx * 10) + 1;
          updates.push({ stripId, orderIndex: fallback });
        }
      }

      for (const u of updates) {
        const res = await repo.reorderStripInBay({
          stripId: u.stripId,
          orderIndex: u.orderIndex,
          actor: currentActor,
        });
        if (!res.ok) {
          showBanner('error', res.error || 'Could not reorder strip.');
          return;
        }
      }
    },
    [currentActor, strips, showBanner],
  );

  const handleSaveFields = async (strip: Strip, patch: Partial<Strip>) => {
    if (!currentActor) return;
    const res = await repo.updateStripFields({
      stripId: strip.id,
      expectedVersion: strip.version,
      patch,
      actor: currentActor,
    });
    if (!res.ok) {
      showBanner('error', res.error || 'Could not update strip.');
      return;
    }
    if (res.warnings?.length) {
      showBanner('warning', res.warnings.join(' '));
    } else {
      showBanner('success', `Saved changes to ${strip.callsign}.`);
    }
  };

  const handleCorrectLastStep = async (strip: Strip, reason: string) => {
    if (!currentActor) return;
    const res = await repo.correctLastStep({
      stripId: strip.id,
      expectedVersion: strip.version,
      actor: currentActor,
      reason,
    });
    if (!res.ok) {
      showBanner('error', res.error || 'Correction refused.');
      return;
    }
    showBanner('warning', `Corrected ${strip.callsign} back to ${res.strip?.state}. Entry logged.`);
  };

  const handleRequestCoord = async (
    strip: Strip,
    level: string,
    note: string,
    scope: 'TOWER_APPROACH' | 'APPROACH_ACC' = 'TOWER_APPROACH',
  ) => {
    if (!currentActor) return;
    const res = await repo.requestLevelCoordination({
      stripId: strip.id,
      requestedLevel: level,
      actor: currentActor,
      note,
      scope,
    });
    if (!res.ok) {
      showBanner('error', res.error || 'Could not send coordination request.');
      return;
    }
    const targetLabel = scope === 'APPROACH_ACC' ? 'Area (ACC)' : 'Approach';
    showBanner('success', `Level ${level} requested from ${targetLabel} for ${strip.callsign}.`);
  };

  const handleRespondCoord = async (
    req: CoordinationRequest,
    decision: 'CONFIRMED' | 'REJECTED',
    confirmedLevel: string,
    note: string,
  ) => {
    if (!currentActor) return;
    const res = await repo.respondCoordination({
      requestId: req.id,
      stripId: req.stripId,
      decision,
      confirmedLevel,
      actor: currentActor,
      note,
    });
    if (!res.ok) {
      showBanner('error', res.error || 'Could not respond to coordination request.');
      return;
    }
    const responderLabel = req.scope === 'APPROACH_ACC' ? 'Area (ACC)' : 'Approach';
    showBanner(
      decision === 'CONFIRMED' ? 'success' : 'warning',
      `${req.callsign} ${responderLabel} level ${decision.toLowerCase()} (${confirmedLevel}).`,
    );
  };

  const handleSendCoordMessage = useCallback(
    async (
      strip: Strip,
      type: CoordMessageType,
      toUnit: Strip['owner'],
      note: string,
      opts?: {
        neighbourFirCode?: string | null;
        transferPoint?: string | null;
        estimatedTimeUtc?: string | null;
        manualVoiceFallback?: boolean;
      },
    ) => {
      if (!currentActor) return;
      const res = await repo.sendCoordinationMessage({
        stripId: strip.id,
        type,
        toUnit,
        actor: currentActor,
        note,
        neighbourFirCode: opts?.neighbourFirCode,
        transferPoint: opts?.transferPoint,
        estimatedTimeUtc: opts?.estimatedTimeUtc,
        manualVoiceFallback: opts?.manualVoiceFallback,
      });
      if (!res.ok) {
        showBanner('error', res.error || 'Could not send coordination message.');
        return;
      }
      if (res.warnings?.length) {
        showBanner('warning', `${type} sent for ${strip.callsign}. ${res.warnings.join(' ')}`);
      } else {
        showBanner('success', `${type} transmitted for ${strip.callsign}.`);
      }
    },
    [currentActor, showBanner],
  );

  const handleRespondCoordMessage = useCallback(
    async (messageId: string, decision: 'ACP' | 'REJECTED' | 'CNL', note: string) => {
      if (!currentActor) return;
      const res = await repo.respondCoordinationMessage({ messageId, decision, actor: currentActor, note });
      if (!res.ok) {
        showBanner('error', res.error || 'Could not respond to coordination message.');
        return;
      }
      showBanner(decision === 'ACP' ? 'success' : 'warning', `Coordination message marked ${decision}.`);
    },
    [currentActor, showBanner],
  );

  const handleCreateTurnaround = useCallback(
    async (arrivalStrip: Strip, callsign: string, ades: string, etdUtc: string) => {
      if (!currentActor) return;
      const res = await repo.createLinkedTurnaroundDeparture({
        arrivalStripId: arrivalStrip.id,
        callsign,
        ades,
        estimatedTime: etdUtc,
        actor: currentActor,
      });
      if (!res.ok) {
        showBanner('error', res.error || 'Could not create linked turnaround departure.');
        return;
      }
      showBanner('success', `Linked turnaround departure ${callsign} created for ${arrivalStrip.callsign}.`);
    },
    [currentActor, showBanner],
  );

  const handleSetEditLock = useCallback(
    async (stripId: string, field: string | null) => {
      if (!currentActor) return;
      await repo.setStripEditLock({ stripId, field, actor: currentActor });
    },
    [currentActor],
  );

  const handleCommitImport = async (newStrips: Strip[]): Promise<{ ok: boolean; error?: string; skipped?: number }> => {
    if (!currentActor) return { ok: false, error: 'You are not signed in.' };
    const res = await repo.createStrips(newStrips, currentActor, 'FDP_IMPORT');
    if (!res.ok) {
      showBanner('error', res.error || 'Import failed.');
      return { ok: false, error: res.error || 'Import failed.', skipped: res.skipped };
    }
    if (res.skipped && res.skipped > 0) {
      showBanner(
        'warning',
        `Imported ${res.count} flight strip(s) into HAAB. Excluded ${res.skipped} invalid row(s).`,
      );
    } else {
      showBanner('success', `Imported ${res.count} flight strip(s) into HAAB.`);
    }
    return { ok: true, skipped: res.skipped };
  };

  const handleCreateCards = async (
    newStrips: Strip[],
    label: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentActor) return { ok: false, error: 'You are not signed in.' };
    const res = await repo.createStrips(newStrips, currentActor, label);
    if (!res.ok) {
      showBanner('error', res.error || 'Could not create flight card(s).');
      return { ok: false, error: res.error || 'Could not create flight card(s).' };
    }
    if (res.count === 1) {
      setSelectedStripId(newStrips[0].id);
      showBanner('success', `Created flight card for ${newStrips[0].callsign}.`);
    } else {
      showBanner('success', `Created ${res.count} fictitious Ethiopian Airlines flight card(s).`);
    }
    return { ok: true };
  };

  const handleQuickCreateFictitiousSet = async () => {
    if (!currentActor) return;
    const existingOpenCallsigns = new Set(
      strips.filter((s) => s.owner !== 'CLOSED').map((s) => s.callsign),
    );
    const existingOpenSquawks = new Set(
      strips.filter((s) => s.owner !== 'CLOSED' && s.squawk).map((s) => s.squawk),
    );
    const isTower = activeRole === PositionRole.TOWER;
    const cards = buildAllFictitiousEtFlights(effectiveConfig, currentActor.uid)
      .filter((c) => !existingOpenCallsigns.has(c.callsign))
      .map((c) => ({
        ...c,
        squawk: isTower && c.squawk && !existingOpenSquawks.has(c.squawk) ? c.squawk : '',
      }));
    if (cards.length === 0) {
      showBanner('warning', 'All 8 fictitious ETH9001–ETH9008 flight cards are already open on the board.');
      return;
    }
    await handleCreateCards(cards, 'FICTITIOUS_ET_SET');
  };

  const handleQuickCreateQaScenarioSuite = async () => {
    if (!currentActor) return;
    const existingOpenCallsigns = new Set(
      strips.filter((s) => s.owner !== 'CLOSED').map((s) => s.callsign),
    );
    const existingOpenSquawks = new Set(
      strips.filter((s) => s.owner !== 'CLOSED' && s.squawk).map((s) => s.squawk),
    );
    const cards = buildAllFictitiousEtScenarioFlights(effectiveConfig, currentActor.uid)
      .filter((c) => !existingOpenCallsigns.has(c.callsign))
      .map((c) => ({
        ...c,
        squawk:
          c.squawk &&
          (c.squawk === '7500' ||
            c.squawk === '7600' ||
            c.squawk === '7700' ||
            !existingOpenSquawks.has(c.squawk))
            ? c.squawk
            : '',
      }));
    if (cards.length === 0) {
      showBanner('warning', 'All 47 IT QA scenario flight cards (ETH9101–ETH9147) are already open on the board.');
      return;
    }
    await handleCreateCards(cards, 'FICTITIOUS_ET_QA_SUITE');
  };

  const handleSaveGlobalConfig = async (next: SystemConfig) => {
    if (!currentActor) return;
    const res = await repo.updateConfig(next, currentActor);
    if (!res.ok) {
      showBanner('error', res.error || 'Could not save global config.');
      return;
    }
    setLocalSchemeOverride(null);
    setLocalTzOverride(null);
    showBanner('success', 'Global HAAB unit configuration saved.');
  };

  if (!authReady || !userProfile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 text-sm font-mono">
        Initializing HAAB Electronic Flight Strip…
      </div>
    );
  }

  const utcClock = formatClockFromIso(new Date(nowMs).toISOString(), effectiveConfig.displayTimezone);
  const linkDegraded = connection.status !== 'online' || effectiveConfig.handoverConfig.degradedMode;

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-8 px-4 sm:px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
          HAAB EFS
        </span>

        <nav className="flex items-center gap-5 text-sm font-medium overflow-x-auto">
          {(
            [
              ['strips', 'Strips'],
              ['coordination', pendingCoordCount > 0 ? `Coordination (${pendingCoordCount})` : 'Coordination'],
              ['audit', 'Audit Log'],
              ['settings', 'Settings'],
            ] as [ActiveTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors efs-focus ${
                activeTab === id
                  ? 'text-sky-700 dark:text-sky-400 font-semibold border-b-2 border-sky-700 dark:border-sky-400'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="px-4 py-2 min-h-[38px] text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md whitespace-nowrap shrink-0 efs-focus"
        >
          Import Flights
        </button>
      </header>

      {/* Non-Certified Prototype Notice + Connection Status & Controls */}
      <div className="px-4 sm:px-6 py-2 bg-slate-200/70 dark:bg-slate-900/70 border-b border-slate-300 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <span>
            Prototype for requirements, training, and shadow-mode trials alongside paper strips — not a certified operational ATC system.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
          <span>{utcClock}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
            <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
            Local mode
          </span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white efs-focus"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span className="font-sans">{darkMode ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </div>

      {/* Offline / Degraded-Mode Fallback Banner */}
      {linkDegraded && (
        <div
          role="alert"
          className="px-4 sm:px-6 py-2.5 bg-amber-600 text-white text-xs font-semibold flex items-center gap-2"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            DEGRADED OPERATION:{' '}
            {isOffline
              ? 'Network disconnected — digital handovers are blocked.'
              : effectiveConfig.handoverConfig.degradedMode
                ? 'Coordination link degraded (configured).'
                : 'Serving cached snapshot.'}{' '}
            Use manual voice coordination and record it on the strip until live sync resumes.
          </span>
        </div>
      )}

      {/* Position Selector Toolbar (7 ICAO positions) */}
      <div className="px-4 sm:px-6 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-800">
          {ALL_POSITIONS.map((role) => {
            const active = activeRole === role;
            const freq = getPositionFrequency(role, effectiveConfig);
            const cnt = positionCounts[role];
            return (
              <button
                key={role}
                type="button"
                onClick={() => handleSwitchPosition(role)}
                className={`px-3 py-2 min-h-[38px] text-xs font-semibold rounded transition-colors efs-focus whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span>{POSITION_LABELS[role]}</span>
                {freq && <span className="ml-1.5 font-mono text-[11px] opacity-75">{freq}</span>}
                <span className="ml-1.5 font-mono text-[11px] tabular-nums opacity-65">({cnt})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={`mx-4 sm:mx-6 mt-3 px-4 py-2.5 rounded-md border flex items-center justify-between gap-3 text-sm font-medium ${
            banner.kind === 'error'
              ? 'bg-red-50 border-red-400 text-red-900 dark:bg-red-950/60 dark:border-red-700 dark:text-red-200'
              : banner.kind === 'warning'
                ? 'bg-amber-50 border-amber-400 text-amber-950 dark:bg-amber-950/60 dark:border-amber-700 dark:text-amber-200'
                : 'bg-emerald-50 border-emerald-400 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss message"
            className="p-1 rounded hover:bg-black/10 efs-focus"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-4 sm:p-6">
        {activeTab === 'strips' && (
          <RackBoard
            strips={strips}
            handovers={handovers}
            config={effectiveConfig}
            activeRole={activeRole}
            selectedStripId={selectedStripId}
            nowMs={nowMs}
            layoutMode={stripLayout}
            onChangeLayoutMode={handleChangeLayoutMode}
            onSelectStrip={(s) => setSelectedStripId(s.id)}
            onAdvanceStrip={handleAdvanceStrip}
            onRequestTransition={handleRequestTransition}
            onAcceptHandover={(id) => void handleAcceptHandover(id)}
            onRejectHandover={(id, reason) => void handleRejectHandover(id, reason)}
            onCancelHandover={(id) => void handleCancelHandover(id)}
            onReorderStrip={(id, delta) => void handleReorderStrip(id, delta)}
            onDropGuardError={(msg) => showBanner('error', msg)}
            onOpenImport={() => setImportOpen(true)}
            onOpenCreateCard={() => setCreateCardOpen(true)}
            onCreateFictitiousSet={() => void handleQuickCreateFictitiousSet()}
            onCreateQaScenarioSuite={() => void handleQuickCreateQaScenarioSuite()}
          />
        )}

        {activeTab === 'coordination' && (
          <CoordinationBoard
            requests={coordination}
            handovers={handovers}
            coordMessages={coordMessages}
            strips={strips}
            config={effectiveConfig}
            activeRole={activeRole}
            onRequestCoord={handleRequestCoord}
            onRespondCoord={handleRespondCoord}
            onAcceptHandover={handleAcceptHandover}
            onRejectHandover={handleRejectHandover}
            onCancelHandover={handleCancelHandover}
            onSendCoordMessage={handleSendCoordMessage}
            onRespondCoordMessage={handleRespondCoordMessage}
          />
        )}

        {activeTab === 'audit' && <AuditLogView events={auditEvents} config={effectiveConfig} />}

        {activeTab === 'settings' && (
          <ConfigView
            config={effectiveConfig}
            isAdmin={isAdmin}
            onSaveGlobalConfig={handleSaveGlobalConfig}
            onApplyLocalPreferences={({ colourScheme, displayTimezone }) => {
              setLocalSchemeOverride(colourScheme);
              setLocalTzOverride(displayTimezone);
              showBanner('success', `Display updated: ${colourScheme === 'unit_deck' ? 'Unit deck' : 'Briefing'} · ${displayTimezone}.`);
            }}
          />
        )}
      </main>

      {/* Strip Detail & Edit Drawer */}
      <StripDetailDrawer
        strip={selectedStrip}
        config={effectiveConfig}
        activeRole={activeRole}
        coordMessages={coordMessages}
        isOffline={isOffline}
        onClose={() => setSelectedStripId(null)}
        onSaveFields={handleSaveFields}
        onAdvance={handleAdvanceStrip}
        onCorrectLastStep={handleCorrectLastStep}
        onRequestCoord={handleRequestCoord}
        onSendCoordMessage={handleSendCoordMessage}
        onRespondCoordMessage={handleRespondCoordMessage}
        onCreateTurnaround={handleCreateTurnaround}
        onSetEditLock={handleSetEditLock}
      />

      {/* Safety Confirm Modal for Irreversible / Degraded Transitions */}
      {pendingConfirm && (
        <HandoverConfirmModal
          strip={pendingConfirm.strip}
          rule={pendingConfirm.rule}
          warnings={pendingConfirm.warnings}
          config={effectiveConfig}
          isOffline={isOffline}
          onCancel={() => setPendingConfirm(null)}
          onConfirm={(opts) => {
            const { strip, rule } = pendingConfirm;
            setPendingConfirm(null);
            void executeTransition(strip, rule.toState, { ...opts, confirmed: true });
          }}
        />
      )}

      {/* Excel / CSV / TSV / JSON Import Modal */}
      <ImportModal
        open={importOpen}
        config={effectiveConfig}
        actorUid={userProfile.uid}
        activeRole={activeRole}
        isAdmin={isAdmin}
        existingStrips={strips}
        onClose={() => setImportOpen(false)}
        onCommitImport={handleCommitImport}
      />

      {/* Create Flight Card Modal */}
      <CreateFlightCardModal
        open={createCardOpen}
        config={effectiveConfig}
        actorUid={userProfile.uid}
        activeRole={activeRole}
        isAdmin={isAdmin}
        existingStrips={strips}
        layoutMode={stripLayout}
        nowMs={nowMs}
        onClose={() => setCreateCardOpen(false)}
        onCreateCards={handleCreateCards}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EfsWorkspace />
    </ErrorBoundary>
  );
}
