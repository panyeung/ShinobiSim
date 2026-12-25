import { ContentRegistry } from '../simulation/core/registry';
import { HASH_VERSION, canonicalJson } from '../simulation/core/hash';
import { formatSequenceId } from '../simulation/core/ids';
import { m8Content } from '../simulation/core/m8Content';
import { createM8WorldStateSchema } from '../simulation/core/m8State';
import { createM9ContentRegistry, m9Content, M9_STANDARD_SCENARIO_ID } from '../simulation/core/m9Content';
import { upgradeM8StateToM9 } from '../simulation/core/m9WorldCreation';
import {
  M9_ENGINE_VERSION,
  M9_EVENT_BUDGET_CLASSES,
  M9_EVENT_FORMAT_VERSION,
  M9_CONTENT_PACK_VERSION,
  M9_DURABLE_FORMAT_VERSION,
  M9_MAX_EVENTS,
  M9_PORTABLE_HISTORY_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  type M9ArchiveEvent,
  type M9BudgetClass,
  type M9WorldState,
} from '../simulation/core/m9Types';
import {
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../simulation/core/m8Types';
import {
  M8ArchiveError,
  createM8PortableHistoryV7,
  decodeM8PortableArchive,
  parseM8PortableArchive,
  validateM8ArchiveState,
  type M8PortableHistoryV7,
} from './m8Archive';
import {
  migrateM0ArchiveToM8,
  migrateM1ArchiveToM8,
  migrateM2SourceToM8,
  migrateM3PortableWorldToM8,
  migrateM3WorldToM8,
  migrateM4PortableWorldToM8,
  migrateM4WorldToM8,
  migrateM5PortableWorldToM8,
  migrateM5WorldToM8,
  migrateM6PortableWorldToM8,
  migrateM6WorldToM8,
  migrateM7PortableWorldToM8,
  migrateM7WorldToM8,
  type M8MigrationResult,
} from './m8Migration';
import {
  M9ArchiveError,
  computeM9MigrationId,
  computeM9SourceHistoryDigest,
  createM9DurableHeaderV8,
  createM9PortableHistoryV8,
  validateM9ArchiveState,
  validateM9PortableHistoryV8,
  type M9DurableHeaderV8,
  type M9PortableHistoryV8,
  type M9WorldUpgradedEvent,
} from './m9Archive';

// ---------------------------------------------------------------------------
// M8 -> M9 migration plus frozen M0..M7 chain wrappers (design §2.2, I-35)
// ---------------------------------------------------------------------------

export interface MigrateM9Options {
  /** Must contain every frozen source pack, `shinobi-m8` and `shinobi-m9`. */
  readonly registry?: ContentRegistry;
}

export interface M9MigrationResult {
  readonly state: M9WorldState;
  readonly history: M9PortableHistoryV8;
  readonly header: M9DurableHeaderV8;
  readonly marker: M9WorldUpgradedEvent;
  readonly migrationId: string;
  readonly sourceHistoryDigest: string;
  readonly sourceWorldId: string;
}

export class M9MigrationConflictError extends Error {
  constructor(readonly sourceWorldId: string, detail = 'a different migration already exists for this source') {
    super(`M9 migration conflict for ${sourceWorldId}: ${detail}`);
    this.name = 'M9MigrationConflictError';
  }
}

function invalid(message: string): never {
  throw new M9ArchiveError('IMPORT_INVALID_ARCHIVE', message);
}

function incompatible(message: string): never {
  throw new M9ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schemaDetail(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  return error.issues.slice(0, 12)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function requireM9Registry(registry: ContentRegistry): void {
  m9Content(registry);
}

/**
 * Builds the frozen M8 registry view from an M9 registry (drops the additive
 * `shinobi-m9` pack) so frozen M0–M8 migrators keep the M8 content manifest
 * hash and the M8 migration chain semantics.
 */
function createM8MigrationRegistry(target: ContentRegistry): ContentRegistry {
  const definitions = target.definitions();
  const packs = target.manifest().packs
    .filter((pack) => pack.id !== 'shinobi-m9')
    .map((pack) => ({
      id: pack.id,
      version: pack.version,
      definitions: definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
    }));
  return new ContentRegistry(packs);
}

function requireCompatibleSourceContent(
  source: { readonly content: { readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[] } },
  m8Registry: ContentRegistry,
): void {
  m8Content(m8Registry);
  const available = new Set(m8Registry.manifest().packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!available.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      incompatible(`source content pack ${pack.id}@${pack.version} is not available in the frozen M8 registry`);
    }
  }
}

function normalizeM8Source(
  stateInput: M8WorldState,
  eventsInput: readonly M8ArchiveEvent[],
  m8Registry: ContentRegistry,
): { readonly state: M8WorldState; readonly events: M8ArchiveEvent[] } {
  const parsedState = createM8WorldStateSchema().safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M8 migration source is not a valid schema-10 world: ${schemaDetail(parsedState.error)}`);
  }
  const state = parsedState.data as unknown as M8WorldState;
  if (!Array.isArray(eventsInput)) invalid('M8 migration source history must be an array');
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isSafeInteger(floor) || floor < 1) invalid('M8 migration source archive floor is invalid');
  if (head < floor - 1) invalid('M8 migration source head is behind its archive floor');
  if (state.legacyEventsUnavailable !== floor - 1) {
    invalid('M8 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = head - floor + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M8 migration source history has ${eventsInput.length} events but the range `
      + `${floor}..${head} needs ${expectedCount}`);
  }
  const markerIndex = state.worldUpgradedSequence - floor;
  const rawMarker = eventsInput[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.id !== formatSequenceId('evt', state.worldUpgradedSequence)
    || rawMarker.eventFormatVersion !== M8_EVENT_FORMAT_VERSION
    || !isRecord(rawMarker.payload)) {
    invalid('M8 migration source history must contain the pinned v8 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    invalid('M8 migration source world_upgraded marker metadata is invalid');
  }
  let history: M8PortableHistoryV7;
  try {
    history = createM8PortableHistoryV7({
      formatVersion: M8_PORTABLE_HISTORY_FORMAT_VERSION,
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
    invalid(`M8 migration source history is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  let validatedState: M8WorldState;
  try {
    validatedState = validateM8ArchiveState(state, history);
  } catch (error) {
    invalid(`M8 migration source archive is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  // The frozen M8 archive reader validated the source bytes and its digest.
  void m8Registry;
  return { state: validatedState, events: history.events };
}

function currentMonthBudgetCounts(
  events: readonly { readonly monthIndex: number; readonly budgetClass?: unknown }[],
  monthIndex: number,
): Record<M9BudgetClass, number> {
  const counts = Object.fromEntries(
    M9_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M9BudgetClass, number>;
  for (const event of events) {
    if (event.monthIndex !== monthIndex) continue;
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string'
      && (M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      counts[budgetClass as M9BudgetClass] += 1;
    }
  }
  return counts;
}

function finalizeM8ToM9(
  source: { readonly state: M8WorldState; readonly events: readonly M8ArchiveEvent[] },
  registry: ContentRegistry,
): M9MigrationResult {
  requireM9Registry(registry);
  const manifest = registry.manifest();
  const sourceWorldId = source.state.worldId;
  const sourceFloor = source.state.archiveFloorSequence;
  const sourceUnavailable = source.state.legacyEventsUnavailable;
  const sourceHistoryDigest = computeM9SourceHistoryDigest(sourceFloor, sourceUnavailable, source.events);
  const migrationId = computeM9MigrationId(
    sourceWorldId,
    sourceFloor,
    sourceUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  );

  // Feed the complete validated M8 history so upgradeM8StateToM9 keeps every
  // frozen M8 event byte-for-byte before appending the single v9 marker.
  const upgradeSource = source.events.length === source.state.events.length
    ? source.state
    : {
      ...(structuredClone(source.state) as unknown as Record<string, unknown>),
      events: source.events,
    } as unknown as M8WorldState;

  let upgraded: M9WorldState;
  try {
    upgraded = upgradeM8StateToM9(upgradeSource, {
      registry,
      origin: 'migrated',
      sourceHistoryDigest,
    });
  } catch (error) {
    invalid(`M9 migration produced an invalid schema-11 world: ${error instanceof Error ? error.message : String(error)}`);
  }

  const markerSequence = source.state.eventSequence + 1;
  const appended = upgraded.events.filter((event) => event.sequence > source.state.eventSequence);
  if (appended.length !== 1 || source.state.events.length + 1 > M9_MAX_EVENTS) {
    invalid(`M9 migration must append exactly 1 v9 event after the source head but appended ${appended.length}`);
  }
  const marker = appended[0] as unknown as M9WorldUpgradedEvent;
  if (!marker || marker.type !== 'world_upgraded'
    || (marker as { readonly eventFormatVersion?: number }).eventFormatVersion !== M9_EVENT_FORMAT_VERSION
    || marker.sequence !== markerSequence
    || marker.id !== formatSequenceId('evt', markerSequence)) {
    invalid('M9 migration did not append the v9 world_upgraded marker at the pinned sequence');
  }
  if (marker.payload.migrationId !== migrationId
    || marker.payload.sourceWorldId !== sourceWorldId
    || marker.payload.sourceHistoryDigest !== sourceHistoryDigest
    || marker.payload.sourceArchiveFloorSequence !== sourceFloor
    || marker.payload.sourceLegacyEventsUnavailable !== sourceUnavailable) {
    invalid('M9 migration marker identity does not match the source migration ID');
  }
  if (marker.payload.sourceEngineVersion !== M8_ENGINE_VERSION
    || marker.payload.sourceSchemaVersion !== M8_SCHEMA_VERSION) {
    invalid('M9 migration marker must name source engine 0.10.0 and schema 10');
  }
  if (marker.payload.targetEngineVersion !== M9_ENGINE_VERSION
    || marker.payload.targetSchemaVersion !== M9_SCHEMA_VERSION) {
    invalid('M9 migration marker target version does not match the M9 contract');
  }
  if (marker.payload.targetContentVersion !== M9_CONTENT_PACK_VERSION
    || marker.payload.targetContentHash !== manifest.hash
    || marker.payload.targetOrigin !== `migrated:${migrationId}`) {
    invalid('M9 migration marker target identity does not match the M9 registry');
  }

  const fullHistory = [
    ...(source.events as unknown as M9ArchiveEvent[]),
    marker as unknown as M9ArchiveEvent,
  ];
  const retained = fullHistory.slice(-M9_MAX_EVENTS);
  if (canonicalJson(upgraded.events as unknown[]) !== canonicalJson(retained as unknown[])) {
    invalid('M9 migration state event window does not match the complete history tail');
  }
  const history = createM9PortableHistoryV8({
    formatVersion: M9_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: upgraded.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId,
    sourceArchiveFloorSequence: sourceFloor,
    sourceLegacyEventsUnavailable: sourceUnavailable,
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
  validateM9ArchiveState(upgraded, history);
  const header = createM9DurableHeaderV8({
    worldId: upgraded.worldId,
    formatVersion: M9_DURABLE_FORMAT_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    schemaVersion: M9_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: upgraded.seed,
    revision: upgraded.revision,
    origin: upgraded.origin,
    contentVersion: M9_CONTENT_PACK_VERSION,
    contentHash: upgraded.content.hash,
    sourceWorldId,
    sourceArchiveFloorSequence: sourceFloor,
    sourceLegacyEventsUnavailable: sourceUnavailable,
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
    scenarioId: M9_STANDARD_SCENARIO_ID,
    modClosure: [],
  });
  const validatedHistory = validateM9PortableHistoryV8(history, { header });
  validateM9ArchiveState(upgraded, validatedHistory);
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

function finalizeFromM8Result(m8: M8MigrationResult, registry: ContentRegistry): M9MigrationResult {
  requireCompatibleSourceContent(m8.state, createM8MigrationRegistry(registry));
  return finalizeM8ToM9({ state: m8.state, events: m8.history.events }, registry);
}

/**
 * Deterministic direct M8 schema-10 to M9 schema-11 migration. The frozen M8
 * archive validates the source bytes; the complete M8 history is preserved
 * byte-for-byte before exactly one v9 `world_upgraded` marker (I-35).
 */
export function migrateM8WorldToM9(
  stateInput: M8WorldState,
  eventsInput: readonly M8ArchiveEvent[],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8Registry = createM8MigrationRegistry(registry);
  const source = normalizeM8Source(stateInput, eventsInput, m8Registry);
  requireCompatibleSourceContent(source.state, m8Registry);
  return finalizeM8ToM9(source, registry);
}

/**
 * M8 portable archive (outer v2, gzip or plain text) -> direct M8→M9 migration
 * through the frozen M8 decode/parse readers, then the frozen M7 legacy path.
 */
export async function migrateM8PortableWorldToM9(
  input: string | Uint8Array,
  options: MigrateM9Options = {},
): Promise<M9MigrationResult> {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8Registry = createM8MigrationRegistry(registry);
  let text: string;
  let compression: 'gzip' | 'none' | undefined;
  if (typeof input === 'string') {
    text = input;
  } else {
    const decoded = await decodeM8PortableArchive(input);
    text = decoded.text;
    compression = decoded.compression;
  }
  let parsed: ReturnType<typeof parseM8PortableArchive>;
  try {
    parsed = parseM8PortableArchive(text, compression === undefined ? {} : { compression });
  } catch (error) {
    if (error instanceof M8ArchiveError) {
      throw new M9ArchiveError(error.code, `M8 portable migration source: ${error.message}`);
    }
    throw error;
  }
  if (parsed.kind === 'legacy-m7') {
    return migrateM7PortableWorldToM9(parsed.text, { registry });
  }
  requireCompatibleSourceContent(parsed.archive.state, m8Registry);
  return finalizeM8ToM9(
    { state: parsed.archive.state, events: parsed.archive.objectiveHistory.events },
    registry,
  );
}

/** M6 stored M8-chained sources are routed through the frozen M6..M7→M8 chain first. */
export function migrateM7WorldToM9(
  stateInput: Parameters<typeof migrateM7WorldToM8>[0],
  eventsInput: Parameters<typeof migrateM7WorldToM8>[1],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM7WorldToM8(stateInput, eventsInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM6WorldToM9(
  stateInput: Parameters<typeof migrateM6WorldToM8>[0],
  eventsInput: Parameters<typeof migrateM6WorldToM8>[1],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM6WorldToM8(stateInput, eventsInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM5WorldToM9(
  stateInput: Parameters<typeof migrateM5WorldToM8>[0],
  eventsInput: Parameters<typeof migrateM5WorldToM8>[1],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM5WorldToM8(stateInput, eventsInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM4WorldToM9(
  stateInput: Parameters<typeof migrateM4WorldToM8>[0],
  eventsInput: Parameters<typeof migrateM4WorldToM8>[1],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM4WorldToM8(stateInput, eventsInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM3WorldToM9(
  stateInput: Parameters<typeof migrateM3WorldToM8>[0],
  eventsInput: Parameters<typeof migrateM3WorldToM8>[1],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM3WorldToM8(stateInput, eventsInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM7PortableWorldToM9(
  text: string,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM7PortableWorldToM8(text, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM6PortableWorldToM9(
  text: string,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM6PortableWorldToM8(text, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM5PortableWorldToM9(
  text: string,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM5PortableWorldToM8(text, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM4PortableWorldToM9(
  text: string,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM4PortableWorldToM8(text, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM3PortableWorldToM9(
  text: string,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM3PortableWorldToM8(text, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM2SourceToM9(
  snapshot: Parameters<typeof migrateM2SourceToM8>[0],
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM2SourceToM8(snapshot, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM1ArchiveToM9(
  archiveInput: unknown,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM1ArchiveToM8(archiveInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}

export function migrateM0ArchiveToM9(
  archiveInput: unknown,
  options: MigrateM9Options = {},
): M9MigrationResult {
  const registry = options.registry ?? createM9ContentRegistry();
  requireM9Registry(registry);
  const m8 = migrateM0ArchiveToM8(archiveInput, {
    registry: createM8MigrationRegistry(registry),
  });
  return finalizeFromM8Result(m8, registry);
}
