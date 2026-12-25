import { canonicalJson, sha256Hex } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { createM8World } from './m8WorldCreation';
import {
  M8_ENGINE_VERSION,
  M8_SCHEMA_VERSION,
  type M8WorldState,
} from './m8Types';
import {
  createM9ContentRegistry,
  m9Content,
  M9_FROZEN_BASE_PACK_IDS,
} from './m9Content';
import { validateM9WorldState, advanceM9Month, type M9ArchiveBudgetContext } from './m9Engine';
import {
  deriveM9ControllerId,
  deriveM9WorldId,
} from './m9State';
import {
  M9_CONTENT_PACK_ID,
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_HISTORICAL_START_MONTHS,
  M9_MAX_EVENTS,
  M9_SCHEMA_VERSION,
  m9OriginSchema,
  m9WorldUpgradedEventSchema,
  type M9ArchiveEvent,
  type M9Origin,
  type M9WorldState,
} from './m9Types';
import type { ContentManifest, ContentRegistry } from './registry';
import type { M3ArchivedContractFacts } from '../contracts/archiveFacts';
import {
  m9ScenarioDefinitionSchema,
  type M9ScenarioDefinition,
} from '../rules/types';

// ---------------------------------------------------------------------------
// Closed creation errors and identity/origin types (design §2.2, §8.4)
// ---------------------------------------------------------------------------

/** Closed historical-start menu value (design §2.1, §3.1). */
export type M9HistoricalStartMonths = (typeof M9_HISTORICAL_START_MONTHS)[number];

/** Standard-scenario origin selectors accepted by `createM9World`. */
export type M9StandardOrigin = 'new' | `historical:${Exclude<M9HistoricalStartMonths, 0>}`;

/** Rejection code thrown when a requested standard historical start is off-menu. */
export const M9_INVALID_HISTORICAL_START = 'INVALID_HISTORICAL_START' as const;
/** Rejection code for custom-scenario worlds asked to run prehistory. */
export const M9_SCENARIO_HISTORICAL_UNSUPPORTED = 'SCENARIO_HISTORICAL_UNSUPPORTED' as const;
/** Rejection code when a scenario definition is not present in the pinned content. */
export const M9_SCENARIO_NOT_FOUND = 'SCENARIO_NOT_FOUND' as const;
/** Rejection code when scenario `modIds` do not equal the pinned mod closure. */
export const M9_SCENARIO_MODS_MISMATCH = 'SCENARIO_MODS_MISMATCH' as const;

export class M9WorldCreationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'M9WorldCreationError';
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new M9WorldCreationError(code, message);
}

/**
 * Single-source monthly command-id derivation for the in-memory prehistory
 * loop (design §2.2): `advanceM9Month` with `commandPrefix: 'm9-prehistory'`
 * stamps every month-m event with this execution id.
 */
export function m9PrehistoryAdvanceCommandId(worldId: string, monthIndex: number): string {
  return deriveStableId('cmd', `m9-prehistory|${worldId}|${monthIndex}`);
}

function normalizeSeed(rawSeed: string): string {
  const seed = rawSeed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  return seed;
}

// ---------------------------------------------------------------------------
// M8 -> M9 state upgrade (design §2.2, I-35)
// ---------------------------------------------------------------------------

export type UpgradeM8StateToM9Origin = M9Origin | 'migrated' | M9StandardOrigin;

export interface UpgradeM8StateToM9Options {
  readonly registry?: ContentRegistry;
  /** Target origin (default `migrated`, matching `upgradeM7StateToM8`). */
  readonly origin?: UpgradeM8StateToM9Origin;
  /** Optional precomputed history digest; otherwise derived from the M8 archive window. */
  readonly sourceHistoryDigest?: string;
}

function assertM8Source(m8State: M8WorldState): void {
  const view = m8State as unknown as { readonly schemaVersion?: unknown; readonly engineVersion?: unknown };
  if (view.schemaVersion !== M8_SCHEMA_VERSION || view.engineVersion !== M8_ENGINE_VERSION) {
    throw new Error(`M9 upgrade requires an M8 schema-10 source (got schema ${String(view.schemaVersion)}, engine ${String(view.engineVersion)})`);
  }
}

function emptyM9Rules(): M9WorldState['rules'] {
  return { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
}

/**
 * Pure M8->M9 upgrade shared by standard world creation, historical-start
 * creation, custom scenario creation and the C5c M8->M9 migration wrapper
 * (design §2.2, I-35).
 *
 * Only the version literals, identity (`worldId`/`controllerId`), `origin`,
 * `content`, the appended v9 `world_upgraded` marker, `eventSequence`,
 * `worldUpgradedSequence`, `diagnostics`, `currentMonthEventCount` and the
 * empty `rules` slice change. Every frozen M0-M8 slice is kept byte-for-byte
 * and the source state is never mutated. A `historical:<N>` origin at month
 * < N is the documented transient prehistory state tolerated by
 * `validateM9WorldState`.
 */
export function upgradeM8StateToM9(
  m8State: M8WorldState,
  options: UpgradeM8StateToM9Options = {},
): M9WorldState {
  assertM8Source(m8State);
  const registry = options.registry ?? createM9ContentRegistry();
  m9Content(registry);
  const manifest = registry.manifest();
  const origin = options.origin ?? 'migrated';

  const historyEvents = m8State.events.filter((event) =>
    event.sequence >= m8State.archiveFloorSequence && event.sequence <= m8State.eventSequence);
  const sourceHistoryDigest = options.sourceHistoryDigest
    ?? sha256Hex(canonicalJson({
      archiveFloorSequence: m8State.archiveFloorSequence,
      legacyEventsUnavailable: m8State.legacyEventsUnavailable,
      events: historyEvents,
    }));
  const migrationId = sha256Hex(canonicalJson([
    m8State.worldId,
    m8State.archiveFloorSequence,
    m8State.legacyEventsUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  ]));
  const targetOrigin = origin === 'migrated' ? `migrated:${migrationId}` : origin;
  if (!m9OriginSchema.safeParse(targetOrigin).success) {
    throw new Error(`Invalid M9 target origin: ${String(targetOrigin)}`);
  }
  const worldId = deriveM9WorldId({ contentHash: manifest.hash, seed: m8State.seed, origin: targetOrigin });
  const controllerId = deriveM9ControllerId(worldId, m8State.seed);
  const monthIndex = m8State.clock.monthIndex;
  const markerSequence = m8State.eventSequence + 1;

  const marker = m9WorldUpgradedEventSchema.parse({
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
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
      sourceWorldId: m8State.worldId,
      sourceEngineVersion: M8_ENGINE_VERSION,
      sourceSchemaVersion: M8_SCHEMA_VERSION,
      sourceArchiveFloorSequence: m8State.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m8State.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin,
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId,
    },
  });

  const allEvents = [
    ...(m8State.events as unknown as M9ArchiveEvent[]),
    marker,
  ];
  const retained = allEvents.slice(-M9_MAX_EVENTS);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === monthIndex);
  const candidate = {
    ...(structuredClone(m8State) as unknown as Record<string, unknown>),
    schemaVersion: M9_SCHEMA_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    content: manifest,
    events: retained,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: {
      ...m8State.diagnostics,
      eventsDropped: markerSequence - retained.length,
    },
    currentMonthEventCount: retainedCurrentMonth.length,
    rules: emptyM9Rules(),
  } as unknown as M9WorldState;

  const problems = validateM9WorldState(candidate);
  if (problems !== null) {
    throw new M9WorldCreationError(
      'INVARIANT_VIOLATION',
      `M9 world is invalid: ${problems
        .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  return candidate;
}

// ---------------------------------------------------------------------------
// Standard world creation (design §2.2, §5.1)
// ---------------------------------------------------------------------------

export interface CreateM9WorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
  readonly professionId?: string | null;
  /** Target standard origin (`new` or `historical:<N>`); default `new`. */
  readonly origin?: M9StandardOrigin;
  /** Prehistory months before month 0 is handed to the player (default 0). */
  readonly historicalStartMonths?: M9HistoricalStartMonths;
}

function parseStandardOrigin(origin: string | undefined): M9HistoricalStartMonths | null {
  if (origin === undefined || origin === 'new') return 0;
  if (!origin.startsWith('historical:')) return null;
  const months = Number(origin.slice('historical:'.length));
  if (!Number.isInteger(months) || !(M9_HISTORICAL_START_MONTHS as readonly number[]).includes(months)) {
    return null;
  }
  return months as M9HistoricalStartMonths;
}

function resolveHistoricalStartMonths(options: CreateM9WorldOptions): M9HistoricalStartMonths {
  const fromOrigin = options.origin === undefined ? null : parseStandardOrigin(options.origin);
  if (options.origin !== undefined && fromOrigin === null) {
    fail(
      M9_INVALID_HISTORICAL_START,
      `origin must be 'new' or one of historical:${M9_HISTORICAL_START_MONTHS.filter((m) => m > 0).join(', historical:')} (got ${String(options.origin)})`,
    );
  }
  let fromMonths: M9HistoricalStartMonths | null = null;
  if (options.historicalStartMonths !== undefined) {
    if (!(M9_HISTORICAL_START_MONTHS as readonly number[]).includes(options.historicalStartMonths)) {
      fail(
        M9_INVALID_HISTORICAL_START,
        `historicalStartMonths must be one of ${M9_HISTORICAL_START_MONTHS.join(', ')} (got ${String(options.historicalStartMonths)})`,
      );
    }
    fromMonths = options.historicalStartMonths;
  }
  if (fromOrigin !== null && fromMonths !== null && fromOrigin !== fromMonths) {
    fail(
      M9_INVALID_HISTORICAL_START,
      `origin ${String(options.origin)} conflicts with historicalStartMonths ${fromMonths}`,
    );
  }
  return fromMonths ?? fromOrigin ?? 0;
}

/**
 * Builds the next-month archive budget context for the in-memory prehistory
 * loop; it is isomorphic to the context a fresh-world store supplies to the
 * public `advance` command (no prior settlements exist at creation time).
 */
function prehistoryArchiveFor(state: M9WorldState): M9ArchiveBudgetContext {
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
 * Creates a fresh schema-11 M9 standard world: the frozen M8 bootstrap chain
 * (M5 self-bootstrap + v4...v8 marker chain) plus the single v9
 * `world_upgraded` marker. `historicalStartMonths` (default 0, the exact
 * `origin: 'new'` path) runs an in-memory prehistory of `N` real months with
 * the `m9-prehistory` monthly command prefix; the returned state is the only
 * validated result and nothing is persisted here (design §2.2, §5.1).
 */
export function createM9World(options: CreateM9WorldOptions): M9WorldState {
  const seed = normalizeSeed(options.seed);
  const historicalStartMonths = resolveHistoricalStartMonths(options);
  const origin: M9StandardOrigin = historicalStartMonths === 0
    ? 'new'
    : `historical:${historicalStartMonths}` as `historical:${Exclude<M9HistoricalStartMonths, 0>}`;
  const registry = options.registry ?? createM9ContentRegistry();
  m9Content(registry);

  // Frozen M5->M8 bootstrap (default M8 content), then the v9 upgrade.
  const m8 = createM8World({
    seed,
    ...(options.professionId === undefined ? {} : { professionId: options.professionId }),
  });
  let state = upgradeM8StateToM9(m8, { registry, origin });
  for (let month = 1; month <= historicalStartMonths; month += 1) {
    const outcome = advanceM9Month({
      state,
      archive: prehistoryArchiveFor(state),
      interruptionPolicy: 'none',
      commandPrefix: 'm9-prehistory',
    });
    if (outcome.result.status === 'rejected') {
      fail(
        outcome.result.code,
        `M9 prehistory month ${month} failed: ${outcome.result.message}`,
      );
    }
    if (outcome.result.status !== 'applied') {
      fail('INVARIANT_VIOLATION', `M9 prehistory month ${month} must not be interrupted`);
    }
    state = outcome.state;
  }
  const problems = validateM9WorldState(state);
  if (problems !== null) {
    fail(
      'INVARIANT_VIOLATION',
      `M9 world is invalid: ${problems
        .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  return state;
}

// ---------------------------------------------------------------------------
// Custom scenario world creation (design §2.2, §6.3, §7.2-§7.3)
// ---------------------------------------------------------------------------

/** Structural scenario selection (a resolved `M9ResolvedScenario` satisfies it). */
export interface M9ScenarioSelection {
  /** Pinned m9_scenario definition id `${packId}:${defName}`. */
  readonly scenarioId: string;
  readonly scenario: M9ScenarioDefinition;
}

export interface CreateM9ScenarioWorldOptions {
  readonly seed: string;
  readonly scenario: M9ScenarioSelection;
  /** Registry built for the scenario closure (base M9 registry + mod packs). */
  readonly closureRegistry: ContentRegistry;
  /** Custom scenarios do not support the historical-start menu (0/omitted only). */
  readonly historicalStartMonths?: M9HistoricalStartMonths;
}

const SCENARIO_DEFINITION_ID = /^([a-z][a-z0-9-]*):([a-z][a-z0-9._-]*)$/u;

function scenarioOriginOf(scenarioId: string): {
  readonly scenarioId: string;
  readonly packId: string;
  readonly origin: string;
} {
  const match = SCENARIO_DEFINITION_ID.exec(scenarioId);
  if (match === null) {
    fail(M9_SCENARIO_NOT_FOUND, `Scenario definition id ${scenarioId} is not namespaced as <packId>:<defName>`);
  }
  const packId = match[1]!;
  const defName = match[2]!;
  return { scenarioId, packId, origin: `scenario:${packId}/${defName}` };
}

function pinnedModClosure(manifest: ContentManifest): string[] {
  const base: readonly string[] = [...M9_FROZEN_BASE_PACK_IDS, M9_CONTENT_PACK_ID];
  return manifest.packs
    .map((pack) => pack.id)
    .filter((id) => !base.includes(id))
    .sort(compareStableIds);
}

/**
 * Creates a fresh schema-11 custom-scenario world: the same frozen M5->M8
 * bootstrap + v9 `world_upgraded` marker as `createM9World`, targeting the
 * scenario origin `scenario:<packId>/<defName>` and pinning the closure
 * manifest built from `closureRegistry` (design §2.2, §6.3, §7.2-§7.3).
 * No prehistory is run; a non-zero `historicalStartMonths` is rejected with
 * `SCENARIO_HISTORICAL_UNSUPPORTED`.
 */
export function createM9ScenarioWorld(options: CreateM9ScenarioWorldOptions): M9WorldState {
  const seed = normalizeSeed(options.seed);
  if (options.historicalStartMonths !== undefined) {
    if (!(M9_HISTORICAL_START_MONTHS as readonly number[]).includes(options.historicalStartMonths)) {
      fail(
        M9_INVALID_HISTORICAL_START,
        `historicalStartMonths must be one of ${M9_HISTORICAL_START_MONTHS.join(', ')} (got ${String(options.historicalStartMonths)})`,
      );
    }
    if (options.historicalStartMonths !== 0) {
      fail(
        M9_SCENARIO_HISTORICAL_UNSUPPORTED,
        `Custom scenario worlds do not support historical starts (got ${options.historicalStartMonths})`,
      );
    }
  }

  const { scenarioId, packId, origin } = scenarioOriginOf(options.scenario.scenarioId);
  const parsedScenario = m9ScenarioDefinitionSchema.safeParse(options.scenario.scenario);
  if (!parsedScenario.success) {
    fail(
      'MOD_SCENARIO_INVALID',
      `Scenario ${scenarioId} data is invalid: ${parsedScenario.error.issues
        .slice(0, 4)
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  const definition = options.closureRegistry.get(scenarioId);
  if (definition === undefined || definition.kind !== 'm9_scenario') {
    fail(M9_SCENARIO_NOT_FOUND, `Scenario ${scenarioId} is not defined in the pinned closure content`);
  }
  const pinnedScenario = m9ScenarioDefinitionSchema.safeParse(definition.data);
  if (!pinnedScenario.success) {
    fail('MOD_SCENARIO_INVALID', `Pinned scenario ${scenarioId} data is invalid`);
  }
  if (canonicalJson(pinnedScenario.data.modIds) !== canonicalJson(parsedScenario.data.modIds)) {
    fail(M9_SCENARIO_MODS_MISMATCH, `Scenario ${scenarioId} modIds must match the pinned m9_scenario definition`);
  }
  const modIds = [...parsedScenario.data.modIds];
  if (!modIds.includes(packId)) {
    fail(M9_SCENARIO_MODS_MISMATCH, `Scenario ${scenarioId} modIds must include its own pack ${packId}`);
  }
  const manifest = options.closureRegistry.manifest();
  const closure = pinnedModClosure(manifest);
  if (closure.length !== modIds.length || closure.some((id, index) => id !== modIds[index])) {
    fail(
      M9_SCENARIO_MODS_MISMATCH,
      `Scenario ${scenarioId} modIds [${modIds.join(', ')}] must equal the pinned mod closure [${closure.join(', ')}]`,
    );
  }

  // Frozen M5->M8 bootstrap (default M8 content), then the v9 upgrade to the closure manifest.
  const m8 = createM8World({ seed });
  const state = upgradeM8StateToM9(m8, { registry: options.closureRegistry, origin });
  const problems = validateM9WorldState(state);
  if (problems !== null) {
    fail(
      'INVARIANT_VIOLATION',
      `M9 scenario world is invalid: ${problems
        .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  return state;
}
