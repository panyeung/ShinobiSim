import { canonicalJson, sha256Hex } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { createM7World } from './m7WorldCreation';
import { M7_ENGINE_VERSION, M7_SCHEMA_VERSION, type M7WorldState } from './m7Types';
import { createM8ContentRegistry, m8Content } from './m8Content';
import {
  deriveM8ControllerId,
  deriveM8WorldId,
} from './m8State';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_HISTORICAL_START_MONTHS,
  M8_MAX_EVENTS,
  M8_SCHEMA_VERSION,
  m8EmittedEventSchema,
  type M8Origin,
  type M8WorldState,
} from './m8Types';
import {
  advanceM8Month,
  validateM8WorldState,
  type M8ArchiveBudgetContext,
} from './m8Engine';
import type { ContentRegistry } from './registry';
import type { M3ArchivedContractFacts } from '../contracts/archiveFacts';
import type { HistoricalStartMonths } from '../history/selection';

/** Closed historical-start menu value (design §5.1); single-sourced by C2 selection. */
export type M8HistoricalStartMonths = HistoricalStartMonths;

/** Rejection code thrown by `createM8World` when the requested start is off-menu. */
export const M8_INVALID_HISTORICAL_START = 'INVALID_HISTORICAL_START' as const;

export class M8WorldCreationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'M8WorldCreationError';
    this.code = code;
  }
}

/**
 * Single-source monthly command-id derivation for the in-memory prehistory
 * loop (design §5.1): `advanceM8Month` with `commandPrefix: 'm8-prehistory'`
 * stamps every month-m event with this execution id.
 */
export function m8PrehistoryAdvanceCommandId(worldId: string, monthIndex: number): string {
  return deriveStableId('cmd', `m8-prehistory|${worldId}|${monthIndex}`);
}

export interface CreateM8WorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
  readonly professionId?: string | null;
  /** Prehistory months before month 0 is handed to the player (default 0). */
  readonly historicalStartMonths?: M8HistoricalStartMonths;
}

/**
 * Target origin for the M7→M8 upgrade:
 *   - `new` / `historical:<N>` are passed through to the v8 marker and identity;
 *   - `migrated` derives `migrated:<migrationId>` with the frozen M7 formula
 *     (M7→M8 migration precedent; also the default when no origin is given).
 */
export type UpgradeM7StateToM8Origin = M8Origin | 'migrated';

export interface UpgradeM7StateToM8Options {
  readonly registry?: ContentRegistry;
  /** Target origin (default `migrated`, matching `upgradeM6StateToM7`). */
  readonly origin?: UpgradeM7StateToM8Origin;
  /** Optional precomputed history digest; otherwise derived from the M7 archive window. */
  readonly sourceHistoryDigest?: string;
}

function assertM7Source(m7State: M7WorldState): void {
  const view = m7State as unknown as { readonly schemaVersion?: unknown; readonly engineVersion?: unknown };
  if (view.schemaVersion !== M7_SCHEMA_VERSION || view.engineVersion !== M7_ENGINE_VERSION) {
    throw new Error(`M8 upgrade requires an M7 schema-9 source (got schema ${String(view.schemaVersion)}, engine ${String(view.engineVersion)})`);
  }
}

/**
 * Pure M7→M8 upgrade shared by fresh M8 world creation, historical-start
 * creation and the C5b M7→M8 migration (design §2.2, §4.2 I-22).
 *
 * Only the version literals, identity (`worldId`/`controllerId`), `origin`,
 * `content`, the appended v8 `world_upgraded` marker, `eventSequence`,
 * `worldUpgradedSequence`, `diagnostics` and `currentMonthEventCount` change.
 * Every M7 state slice (`characters`, `economy`, `politics`, `civics`,
 * `supernatural`, `relationships`, `memories`, ...) is kept byte-for-byte and
 * the source state is never mutated. The result is validated by the strict
 * schema-10 checker (transient prehistory months of a `historical:<N>` world
 * are the single documented exception).
 */
export function upgradeM7StateToM8(
  m7State: M7WorldState,
  options: UpgradeM7StateToM8Options = {},
): M8WorldState {
  assertM7Source(m7State);
  const registry = options.registry ?? createM8ContentRegistry();
  m8Content(registry);
  const manifest = registry.manifest();
  const origin = options.origin ?? 'migrated';

  const historyEvents = m7State.events.filter((event) =>
    event.sequence >= m7State.archiveFloorSequence && event.sequence <= m7State.eventSequence);
  const sourceHistoryDigest = options.sourceHistoryDigest
    ?? sha256Hex(canonicalJson({
      archiveFloorSequence: m7State.archiveFloorSequence,
      legacyEventsUnavailable: m7State.legacyEventsUnavailable,
      events: historyEvents,
    }));
  const migrationId = sha256Hex(canonicalJson([
    m7State.worldId,
    m7State.archiveFloorSequence,
    m7State.legacyEventsUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  ]));
  const targetOrigin = origin === 'migrated' ? `migrated:${migrationId}` : origin;
  const worldId = deriveM8WorldId({ contentHash: manifest.hash, seed: m7State.seed, origin: targetOrigin });
  const controllerId = deriveM8ControllerId(worldId, m7State.seed);
  const monthIndex = m7State.clock.monthIndex;
  const markerSequence = m7State.eventSequence + 1;

  const marker = m8EmittedEventSchema.parse({
    eventFormatVersion: M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m7State.worldId,
      sourceEngineVersion: M7_ENGINE_VERSION,
      sourceSchemaVersion: M7_SCHEMA_VERSION,
      sourceArchiveFloorSequence: m7State.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m7State.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M8_ENGINE_VERSION,
      targetSchemaVersion: M8_SCHEMA_VERSION,
      targetOrigin,
      targetContentVersion: M8_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId,
    },
  });

  const allEvents = [
    ...(m7State.events as unknown as M8WorldState['events']),
    marker,
  ];
  const retained = allEvents.slice(-M8_MAX_EVENTS);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === monthIndex);
  const candidate = {
    ...(structuredClone(m7State) as unknown as Record<string, unknown>),
    schemaVersion: M8_SCHEMA_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    content: manifest,
    events: retained,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: {
      ...m7State.diagnostics,
      eventsDropped: markerSequence - retained.length,
    },
    currentMonthEventCount: retainedCurrentMonth.length,
  } as unknown as M8WorldState;

  const problems = validateM8WorldState(candidate);
  if (problems !== null) {
    throw new Error(`M8 world is invalid: ${problems
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`);
  }
  return candidate;
}

/**
 * Builds the next-month archive budget context for the in-memory prehistory
 * loop; it is isomorphic to the context a fresh-world store supplies to the
 * public `advance` command (no prior settlements exist at creation time).
 */
function prehistoryArchiveFor(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, M3ArchivedContractFacts> = {};
  for (const contract of state.contracts) {
    contractFactsById[contract.contractId] = {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    };
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts
        .map((contract) => contract.contractId)
        .sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

/**
 * Creates a fresh schema-10 M8 world: the frozen M7 bootstrap chain
 * (M5 self-bootstrap + v4…v7 marker chain + 12 M7 init events) plus the
 * single v8 `world_upgraded` marker. `historicalStartMonths` (default 0, the
 * exact `origin: 'new'` path) runs an in-memory prehistory of `N` real months
 * with the `m8-prehistory` monthly command prefix; the returned state is the
 * only validated result and nothing is persisted here (design §5.1).
 */
export function createM8World(options: CreateM8WorldOptions): M8WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const historicalStartMonths = options.historicalStartMonths ?? 0;
  if (!(M8_HISTORICAL_START_MONTHS as readonly number[]).includes(historicalStartMonths)) {
    throw new M8WorldCreationError(
      M8_INVALID_HISTORICAL_START,
      `historicalStartMonths must be one of ${M8_HISTORICAL_START_MONTHS.join(', ')} (got ${String(historicalStartMonths)})`,
    );
  }
  const registry = options.registry ?? createM8ContentRegistry();
  const m7 = createM7World({
    seed,
    registry,
    ...(options.professionId === undefined ? {} : { professionId: options.professionId }),
  });
  const origin: M8Origin = historicalStartMonths === 0
    ? 'new'
    : `historical:${historicalStartMonths}` as M8Origin;
  let state = upgradeM7StateToM8(m7, { registry, origin });
  for (let month = 1; month <= historicalStartMonths; month += 1) {
    const outcome = advanceM8Month({
      state,
      archive: prehistoryArchiveFor(state),
      interruptionPolicy: 'none',
      commandPrefix: 'm8-prehistory',
    });
    if (outcome.result.status === 'rejected') {
      throw new M8WorldCreationError(
        outcome.result.code,
        `M8 prehistory month ${month} failed: ${outcome.result.message}`,
      );
    }
    if (outcome.result.status !== 'applied') {
      throw new M8WorldCreationError(
        'INVARIANT_VIOLATION',
        `M8 prehistory month ${month} must not be interrupted`,
      );
    }
    state = outcome.state;
  }
  const problems = validateM8WorldState(state);
  if (problems !== null) {
    throw new M8WorldCreationError(
      'INVARIANT_VIOLATION',
      `M8 world is invalid: ${problems
        .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  return state;
}
