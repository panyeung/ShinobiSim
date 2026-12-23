import { ContentRegistry } from '../simulation/core/registry';
import { HASH_VERSION, canonicalJson } from '../simulation/core/hash';
import { formatSequenceId } from '../simulation/core/ids';
import { createM7WorldStateSchema } from '../simulation/core/m7State';
import { m7Content } from '../simulation/core/m7Content';
import {
  M7_ENGINE_VERSION,
  M7_EVENT_FORMAT_VERSION,
  M7_SCHEMA_VERSION,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../simulation/core/m7Types';
import {
  M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  createM7PortableHistoryV6,
  parseM7PortableArchive,
  validateM7ArchiveState,
} from './m7Archive';
import {
  createM6MigrationRegistry,
  migrateM0ArchiveToM7,
  migrateM1ArchiveToM7,
  migrateM2SourceToM7,
  migrateM3PortableWorldToM7,
  migrateM4PortableWorldToM7,
  migrateM5PortableWorldToM7,
  migrateM6PortableWorldToM7,
  migrateM6WorldToM7,
  type M7MigrationResult,
} from './m7Migration';
import {
  migrateM3WorldToM6,
  migrateM4WorldToM6,
  migrateM5WorldToM6,
} from './m6Migration';
import { createM8ContentRegistry, m8Content } from '../simulation/core/m8Content';
import { upgradeM7StateToM8 } from '../simulation/core/m8WorldCreation';
import {
  M8_CONTENT_PACK_ID,
  M8_CONTENT_PACK_VERSION,
  M8_DURABLE_FORMAT_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_EVENTS,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
  type M8ArchiveEvent,
  type M8BudgetClass,
  type M8WorldState,
} from '../simulation/core/m8Types';
import {
  M8ArchiveError,
  computeM8MigrationId,
  computeM8SourceHistoryDigest,
  createM8DurableHeaderV7,
  createM8PortableHistoryV7,
  validateM8ArchiveState,
  validateM8PortableHistoryV7,
  type M8DurableHeaderV7,
  type M8PortableHistoryV7,
  type M8WorldUpgradedEvent,
} from './m8Archive';

export interface MigrateM8Options {
  /** Must contain every frozen source pack, `shinobi-m7` and `shinobi-m8`. */
  readonly registry?: ContentRegistry;
}

export interface M8MigrationResult {
  readonly state: M8WorldState;
  readonly history: M8PortableHistoryV7;
  readonly header: M8DurableHeaderV7;
  readonly marker: M8WorldUpgradedEvent;
  readonly migrationId: string;
  readonly sourceHistoryDigest: string;
  readonly sourceWorldId: string;
}

function invalid(message: string): never {
  throw new M8ArchiveError('IMPORT_INVALID_ARCHIVE', message);
}

function incompatible(message: string): never {
  throw new M8ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schemaDetail(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  return error.issues.slice(0, 12)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function requireM8Registry(registry: ContentRegistry): void {
  m8Content(registry);
}

function requireCompatibleSourceContent(
  source: { readonly content: { readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[] } },
  registry: ContentRegistry,
): void {
  requireM8Registry(registry);
  const available = new Set(registry.manifest().packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!available.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      incompatible(`source content pack ${pack.id}@${pack.version} is not available in the M8 registry`);
    }
  }
}

/**
 * Builds a frozen M7 registry view from an M8 registry (drops the additive
 * `shinobi-m8` pack) so frozen M0–M7 migrators keep the M7 content manifest
 * hash and M7 migration IDs.
 */
function createM7MigrationRegistry(target: ContentRegistry): ContentRegistry {
  const definitions = target.definitions();
  const packs = target.manifest().packs
    .filter((pack) => pack.id !== M8_CONTENT_PACK_ID)
    .map((pack) => ({
      id: pack.id,
      version: pack.version,
      definitions: definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
    }));
  return new ContentRegistry(packs);
}

function normalizeM7Source(
  stateInput: M7WorldState,
  eventsInput: readonly M7ArchiveEvent[],
  registry: ContentRegistry,
): { readonly state: M7WorldState; readonly events: M7ArchiveEvent[] } {
  const parsedState = createM7WorldStateSchema(m7Content(registry)).safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M7 migration source is not a valid schema-9 world: ${schemaDetail(parsedState.error)}`);
  }
  const state = parsedState.data as unknown as M7WorldState;
  if (!Array.isArray(eventsInput)) invalid('M7 migration source history must be an array');
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isSafeInteger(floor) || floor < 1) invalid('M7 migration source archive floor is invalid');
  if (head < floor - 1) invalid('M7 migration source head is behind its archive floor');
  if (state.legacyEventsUnavailable !== floor - 1) {
    invalid('M7 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = head - floor + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M7 migration source history has ${eventsInput.length} events but the range `
      + `${floor}..${head} needs ${expectedCount}`);
  }
  const markerIndex = state.worldUpgradedSequence - floor;
  const rawMarker = eventsInput[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.id !== formatSequenceId('evt', state.worldUpgradedSequence)
    || rawMarker.eventFormatVersion !== M7_EVENT_FORMAT_VERSION
    || !isRecord(rawMarker.payload)) {
    invalid('M7 migration source history must contain the pinned v7 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    invalid('M7 migration source world_upgraded marker metadata is invalid');
  }
  let history;
  try {
    history = createM7PortableHistoryV6({
      formatVersion: M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
      worldId: state.worldId,
      hashAlgorithm: HASH_VERSION,
      sourceWorldId: payload.sourceWorldId,
      sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: payload.sourceHistoryDigest,
      migrationId: payload.migrationId,
      worldUpgradedEventId: rawMarker.id,
      worldUpgradedSequence: state.worldUpgradedSequence,
      archiveFloorSequence: state.archiveFloorSequence,
      headSequence: state.eventSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      contractFactsStartSequence: state.contractFactsStartSequence,
      events: eventsInput,
    });
  } catch (error) {
    invalid(`M7 migration source history is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  let validatedState: M7WorldState;
  try {
    validatedState = validateM7ArchiveState(state, history, { content: m7Content(registry) });
  } catch (error) {
    invalid(`M7 migration source archive is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { state: validatedState, events: history.events };
}

function currentMonthBudgetCounts(events: readonly M8ArchiveEvent[], monthIndex: number): Record<M8BudgetClass, number> {
  const counts = Object.fromEntries(
    M8_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M8BudgetClass, number>;
  for (const event of events) {
    if (event.monthIndex !== monthIndex) continue;
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string'
      && (M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      counts[budgetClass as M8BudgetClass] += 1;
    }
  }
  return counts;
}

function finalizeM7ToM8(
  source: { readonly state: M7WorldState; readonly events: readonly M7ArchiveEvent[] },
  registry: ContentRegistry,
): M8MigrationResult {
  requireM8Registry(registry);
  const manifest = registry.manifest();
  const sourceWorldId = source.state.worldId;
  const sourceFloor = source.state.archiveFloorSequence;
  const sourceLegacyUnavailable = source.state.legacyEventsUnavailable;
  const sourceHistoryDigest = computeM8SourceHistoryDigest(sourceFloor, sourceLegacyUnavailable, source.events);
  const migrationId = computeM8MigrationId(
    sourceWorldId,
    sourceFloor,
    sourceLegacyUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  );

  // Feed the complete validated source history so upgradeM7StateToM8's rolling
  // window is exact even when the M7 source state kept only its retained tail.
  const upgradeSource = source.events.length === source.state.events.length
    ? source.state
    : {
      ...(structuredClone(source.state) as unknown as Record<string, unknown>),
      events: source.events,
    } as unknown as M7WorldState;

  let upgraded: M8WorldState;
  try {
    upgraded = upgradeM7StateToM8(upgradeSource, {
      registry,
      origin: 'migrated',
      sourceHistoryDigest,
    });
  } catch (error) {
    invalid(`M8 migration produced an invalid schema-10 world: ${error instanceof Error ? error.message : String(error)}`);
  }

  const markerSequence = source.state.eventSequence + 1;
  const appended = upgraded.events.filter((event) => event.sequence > source.state.eventSequence);
  if (appended.length !== 1) {
    invalid(`M8 migration must append exactly 1 v8 event after the source head but appended ${appended.length}`);
  }
  const marker = appended[0] as unknown as M8WorldUpgradedEvent;
  if (!marker || marker.type !== 'world_upgraded'
    || (marker as { readonly eventFormatVersion?: number }).eventFormatVersion !== M8_EVENT_FORMAT_VERSION
    || marker.sequence !== markerSequence
    || marker.id !== formatSequenceId('evt', markerSequence)) {
    invalid('M8 migration did not append the v8 world_upgraded marker at the pinned sequence');
  }
  if (marker.payload.migrationId !== migrationId
    || marker.payload.sourceWorldId !== sourceWorldId
    || marker.payload.sourceHistoryDigest !== sourceHistoryDigest
    || marker.payload.sourceArchiveFloorSequence !== sourceFloor
    || marker.payload.sourceLegacyEventsUnavailable !== sourceLegacyUnavailable) {
    invalid('M8 migration marker identity does not match the source migration ID');
  }
  if (marker.payload.sourceEngineVersion !== M7_ENGINE_VERSION
    || marker.payload.sourceSchemaVersion !== M7_SCHEMA_VERSION) {
    invalid('M8 migration marker must name source engine 0.9.0 and schema 9');
  }
  if (marker.payload.targetEngineVersion !== M8_ENGINE_VERSION
    || marker.payload.targetSchemaVersion !== M8_SCHEMA_VERSION) {
    invalid('M8 migration marker target version does not match the M8 contract');
  }
  if (marker.payload.targetContentVersion !== M8_CONTENT_PACK_VERSION
    || marker.payload.targetContentHash !== manifest.hash
    || marker.payload.targetOrigin !== `migrated:${migrationId}`) {
    invalid('M8 migration marker target identity does not match the M8 registry');
  }

  const fullHistory = [
    ...(source.events as unknown as M8ArchiveEvent[]),
    marker as unknown as M8ArchiveEvent,
  ];
  const retained = fullHistory.slice(-M8_MAX_EVENTS);
  if (canonicalJson(upgraded.events as unknown[]) !== canonicalJson(retained as unknown[])) {
    invalid('M8 migration state event window does not match the complete history tail');
  }
  const history = createM8PortableHistoryV7({
    formatVersion: M8_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: upgraded.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId,
    sourceArchiveFloorSequence: sourceFloor,
    sourceLegacyEventsUnavailable: sourceLegacyUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: upgraded.archiveFloorSequence,
    headSequence: upgraded.eventSequence,
    legacyEventsUnavailable: upgraded.legacyEventsUnavailable,
    contractFactsStartSequence: upgraded.contractFactsStartSequence,
    events: fullHistory,
  });
  validateM8ArchiveState(upgraded, history);
  const header = createM8DurableHeaderV7({
    worldId: upgraded.worldId,
    formatVersion: M8_DURABLE_FORMAT_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    schemaVersion: M8_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: upgraded.seed,
    revision: upgraded.revision,
    origin: upgraded.origin,
    contentVersion: M8_CONTENT_PACK_VERSION,
    contentHash: upgraded.content.hash,
    sourceWorldId,
    sourceArchiveFloorSequence: sourceFloor,
    sourceLegacyEventsUnavailable: sourceLegacyUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: upgraded.archiveFloorSequence,
    headSequence: upgraded.eventSequence,
    legacyEventsUnavailable: upgraded.legacyEventsUnavailable,
    contractFactsStartSequence: upgraded.contractFactsStartSequence,
    currentMonthIndex: upgraded.clock.monthIndex,
    currentMonthEventCount: upgraded.currentMonthEventCount,
    currentMonthBirthCount: upgraded.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...upgraded.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: upgraded.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: currentMonthBudgetCounts(fullHistory, upgraded.clock.monthIndex),
    branchId: 'main',
    parentBranchId: null,
    forkRevision: null,
  });
  const validatedHistory = validateM8PortableHistoryV7(history, { header });
  validateM8ArchiveState(upgraded, validatedHistory);
  return {
    state: upgraded,
    history,
    header,
    marker,
    migrationId,
    sourceHistoryDigest,
    sourceWorldId,
  };
}

function finalizeFromM7Result(m7: M7MigrationResult, registry: ContentRegistry): M8MigrationResult {
  requireCompatibleSourceContent(m7.state, registry);
  return finalizeM7ToM8({ state: m7.state, events: m7.history.events }, registry);
}

/**
 * Deterministic direct M7 schema-9 to M8 schema-10 migration. The frozen M7
 * validator checks the source bytes; the complete M7 history is preserved
 * byte-for-byte before exactly one v8 `world_upgraded` marker.
 */
export function migrateM7WorldToM8(
  stateInput: M7WorldState,
  eventsInput: readonly M7ArchiveEvent[],
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const source = normalizeM7Source(stateInput, eventsInput, registry);
  requireCompatibleSourceContent(source.state, registry);
  return finalizeM7ToM8(source, registry);
}

/** M7 portable archive (v1 plain text) -> direct M7→M8 migration (frozen M7 reader). */
export function migrateM7PortableWorldToM8(
  text: string,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const contents = parseM7PortableArchive(text, { content: m7Content(registry) });
  requireCompatibleSourceContent(contents.state, registry);
  return finalizeM7ToM8({ state: contents.state, events: contents.objectiveEvents }, registry);
}

/** M6 stored state -> frozen M6→M7 chain in memory -> M7→M8. */
export function migrateM6WorldToM8(
  stateInput: Parameters<typeof migrateM6WorldToM7>[0],
  eventsInput: Parameters<typeof migrateM6WorldToM7>[1],
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7Registry = createM7MigrationRegistry(registry);
  const m7 = migrateM6WorldToM7(stateInput, eventsInput, { registry: m7Registry });
  return finalizeFromM7Result(m7, registry);
}

/** M5 stored state -> frozen M5→M6 chain in memory -> M6→M7 -> M8. */
export function migrateM5WorldToM8(
  stateInput: Parameters<typeof migrateM5WorldToM6>[0],
  eventsInput: Parameters<typeof migrateM5WorldToM6>[1],
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7Registry = createM7MigrationRegistry(registry);
  const m6Registry = createM6MigrationRegistry(m7Registry);
  const m6 = migrateM5WorldToM6(stateInput, eventsInput, { registry: m6Registry });
  const m7 = migrateM6WorldToM7(m6.state, m6.history.events, { registry: m7Registry });
  return finalizeFromM7Result(m7, registry);
}

/** M4 stored state -> frozen M4→M6 chain in memory -> M6→M7 -> M8. */
export function migrateM4WorldToM8(
  stateInput: Parameters<typeof migrateM4WorldToM6>[0],
  eventsInput: Parameters<typeof migrateM4WorldToM6>[1],
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7Registry = createM7MigrationRegistry(registry);
  const m6Registry = createM6MigrationRegistry(m7Registry);
  const m6 = migrateM4WorldToM6(stateInput, eventsInput, { registry: m6Registry });
  const m7 = migrateM6WorldToM7(m6.state, m6.history.events, { registry: m7Registry });
  return finalizeFromM7Result(m7, registry);
}

/** M3 stored state -> frozen M3→M6 chain in memory -> M6→M7 -> M8. */
export function migrateM3WorldToM8(
  stateInput: Parameters<typeof migrateM3WorldToM6>[0],
  eventsInput: Parameters<typeof migrateM3WorldToM6>[1],
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7Registry = createM7MigrationRegistry(registry);
  const m6Registry = createM6MigrationRegistry(m7Registry);
  const m6 = migrateM3WorldToM6(stateInput, eventsInput, { registry: m6Registry });
  const m7 = migrateM6WorldToM7(m6.state, m6.history.events, { registry: m7Registry });
  return finalizeFromM7Result(m7, registry);
}

/** M6 portable archive -> frozen M6→M7 chain -> M7→M8. */
export function migrateM6PortableWorldToM8(
  text: string,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM6PortableWorldToM7(text, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}

/** M5 portable archive -> frozen M5→M7 chain in memory -> M7→M8. */
export function migrateM5PortableWorldToM8(
  text: string,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM5PortableWorldToM7(text, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}

/** M4 portable archive -> frozen M4→M7 chain in memory -> M7→M8. */
export function migrateM4PortableWorldToM8(
  text: string,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM4PortableWorldToM7(text, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}

/** M3 portable archive -> frozen M3→M7 chain in memory -> M7→M8. */
export function migrateM3PortableWorldToM8(
  text: string,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM3PortableWorldToM7(text, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}

/** M2 source snapshot -> frozen M2→M7 chain in memory -> M7→M8. */
export function migrateM2SourceToM8(
  snapshot: Parameters<typeof migrateM2SourceToM7>[0],
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM2SourceToM7(snapshot, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}

/** M1 archive -> frozen M1→M7 chain in memory -> M7→M8. */
export function migrateM1ArchiveToM8(
  archiveInput: unknown,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM1ArchiveToM7(archiveInput, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}

/** M0 archive -> frozen M0→M7 chain in memory -> M7→M8. */
export function migrateM0ArchiveToM8(
  archiveInput: unknown,
  options: MigrateM8Options = {},
): M8MigrationResult {
  const registry = options.registry ?? createM8ContentRegistry();
  requireM8Registry(registry);
  const m7 = migrateM0ArchiveToM7(archiveInput, { registry: createM7MigrationRegistry(registry) });
  return finalizeFromM7Result(m7, registry);
}
