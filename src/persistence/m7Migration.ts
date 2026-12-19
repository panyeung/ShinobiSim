import { HASH_VERSION } from '../simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import { createM7ContentRegistry, m7Content } from '../simulation/core/m7Content';
import { createM7WorldStateSchema } from '../simulation/core/m7State';
import { upgradeM6StateToM7 } from '../simulation/core/m7WorldCreation';
import {
  M7_CONTENT_PACK_ID,
  M7_CONTENT_VERSION,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_EVENTS,
  M7_MONTH_EVENT_CAP,
  type M7ArchiveEvent,
  type M7BudgetClass,
  type M7WorldState,
} from '../simulation/core/m7Types';
import { createM6WorldStateSchema } from '../simulation/core/m6State';
import {
  M6_EVENT_FORMAT_VERSION,
  M6_PORTABLE_HISTORY_FORMAT_VERSION,
  type M6ArchiveEvent,
  type M6WorldState,
} from '../simulation/core/m6Types';
import { M5_OFFICE_PROVINCE_BY_ID } from '../simulation/core/m5State';
import type { M5ArchiveEvent } from '../simulation/core/m5Types';
import type { M2SourceSnapshot } from './m3Source';
import { ArchiveError } from './archive';
import { parseM5PortableArchive } from './m5Archive';
import {
  createM6PortableHistoryV5,
  parseM6PortableArchive,
  validateM6ArchiveState,
} from './m6Archive';
import {
  migrateM4PortableWorldToM6,
  migrateM3PortableWorldToM6,
  migrateM5WorldToM6,
  migrateM2SourceToM6,
  migrateM1ArchiveToM6,
  migrateM0ArchiveToM6,
} from './m6Migration';
import {
  M7_ARCHIVE_CONTENT_VERSION,
  M7_DURABLE_HEADER_FORMAT_VERSION,
  M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  computeM7MigrationId,
  computeM7SourceHistoryDigest,
  createM7DurableHeaderV6,
  createM7PortableHistoryV6,
  validateM7ArchiveState,
  validateM7PortableHistoryV6,
  type M7PortableHistoryV6,
  type M7WorldUpgradedEvent,
} from './m7Archive';
import { ContentRegistry } from '../simulation/core/registry';

export interface MigrateM7Options {
  /** Must contain every frozen source pack plus the `shinobi-m7` pack. */
  readonly registry?: ContentRegistry;
}

export interface M7MigrationResult {
  readonly state: M7WorldState;
  readonly history: M7PortableHistoryV6;
  readonly header: ReturnType<typeof createM7DurableHeaderV6>;
  readonly marker: M7WorldUpgradedEvent;
  readonly migrationId: string;
  readonly sourceHistoryDigest: string;
  readonly sourceWorldId: string;
}

function invalid(message: string): never {
  throw new ArchiveError('IMPORT_INVALID_STATE', message);
}

function incompatible(message: string): never {
  throw new ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schemaDetail(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  return error.issues.slice(0, 12)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

/**
 * Builds the frozen M6 registry view from an M7 registry. The frozen M6
 * migrators and the M6 IndexedDB reader need a manifest that pins the M6
 * content pack without the `shinobi-m7` pack, so source M6 worlds keep their
 * original content identity before the M6→M7 upgrade.
 */
export function createM6MigrationRegistry(target: ContentRegistry): ContentRegistry {
  const definitions = target.definitions();
  const packs = target.manifest().packs
    .filter((pack) => pack.id !== M7_CONTENT_PACK_ID)
    .map((pack) => ({
      id: pack.id,
      version: pack.version,
      definitions: definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
    }));
  return new ContentRegistry(packs);
}

function requireM7Registry(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M7_CONTENT_PACK_ID && pack.version === M7_CONTENT_VERSION)) {
    incompatible(`the target registry does not contain ${M7_CONTENT_PACK_ID}@${M7_CONTENT_VERSION}`);
  }
}

function requirePinnedM6Pack(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === 'shinobi-m6' && pack.version === '1.0.0')) {
    incompatible('the frozen M6 migration registry does not contain shinobi-m6@1.0.0');
  }
}

function requireCompatibleSourceContent(
  source: { readonly content: { readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[] } },
  registry: ContentRegistry,
): void {
  requireM7Registry(registry);
  const available = new Set(registry.manifest().packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!available.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      incompatible(`source content pack ${pack.id}@${pack.version} is not available in the M7 registry`);
    }
  }
}

function normalizeM6Source(
  stateInput: M6WorldState,
  eventsInput: readonly M6ArchiveEvent[],
): { readonly state: M6WorldState; readonly events: readonly M6ArchiveEvent[] } {
  const parsedState = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M6 migration source is not a valid schema-8 world: ${schemaDetail(parsedState.error)}`);
  }
  const state = parsedState.data as unknown as M6WorldState;
  if (!Array.isArray(eventsInput)) invalid('M6 migration source history must be an array');
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isSafeInteger(floor) || floor < 1) invalid('M6 migration source archive floor is invalid');
  if (head < floor - 1) invalid('M6 migration source head is behind its archive floor');
  if (state.legacyEventsUnavailable !== floor - 1) {
    invalid('M6 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = head - floor + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M6 migration source history has ${eventsInput.length} events but the range `
      + `${floor}..${head} needs ${expectedCount}`);
  }
  const markerIndex = state.worldUpgradedSequence - floor;
  const rawMarker = eventsInput[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.id !== formatSequenceId('evt', state.worldUpgradedSequence)
    || rawMarker.eventFormatVersion !== M6_EVENT_FORMAT_VERSION
    || !isRecord(rawMarker.payload)) {
    invalid('M6 migration source history must contain the pinned v6 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    invalid('M6 migration source world_upgraded marker metadata is invalid');
  }
  let history;
  try {
    history = createM6PortableHistoryV5({
      formatVersion: M6_PORTABLE_HISTORY_FORMAT_VERSION,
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
    invalid(`M6 migration source history is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  let validatedState;
  try {
    validatedState = validateM6ArchiveState(state, history, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
  } catch (error) {
    invalid(`M6 migration source archive is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { state: validatedState, events: history.events };
}

function isCountedEventFormat(event: { readonly eventFormatVersion?: number }): boolean {
  const format = event.eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6 || format === 7;
}

function currentMonthCounters(events: readonly M7ArchiveEvent[]): {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M7BudgetClass, number>;
} {
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M7_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M7BudgetClass, number>;
  let birthCount = 0;
  let combatEncounterCount = 0;
  for (const event of events) {
    if (event.type === 'character_born') birthCount += 1;
    if (event.type === 'combat_encounter_started') combatEncounterCount += 1;
    if (isCountedEventFormat(event as { eventFormatVersion?: number }) && 'commandExecutionId' in event
      && typeof event.commandExecutionId === 'string') {
      executionIds.add(event.commandExecutionId);
    }
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string' && M7_EVENT_BUDGET_CLASSES.includes(budgetClass as M7BudgetClass)) {
      budgetCounts[budgetClass as M7BudgetClass] += 1;
    }
  }
  return {
    eventCount: events.length,
    birthCount,
    commandExecutionIds: [...executionIds].sort(compareStableIds),
    combatEncounterCount,
    budgetCounts,
  };
}

function finalizeM6ToM7(
  source: { readonly state: M6WorldState; readonly events: readonly M6ArchiveEvent[] },
  registry: ContentRegistry,
): M7MigrationResult {
  const content = m7Content(registry);
  const manifest = registry.manifest();
  const sourceWorldId = source.state.worldId;
  const sourceFloor = source.state.archiveFloorSequence;
  const sourceLegacyUnavailable = source.state.legacyEventsUnavailable;
  const sourceHistoryDigest = computeM7SourceHistoryDigest(sourceFloor, sourceLegacyUnavailable, source.events);
  const migrationId = computeM7MigrationId(
    sourceWorldId,
    sourceFloor,
    sourceLegacyUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  );

  // Feed the complete validated source history so upgradeM6StateToM7's rolling
  // window is exact even when the M6 source state kept only its 2,050-event tail.
  const upgradeSource = source.events.length === source.state.events.length
    ? source.state
    : {
      ...(structuredClone(source.state) as unknown as Record<string, unknown>),
      events: source.events,
    } as unknown as M6WorldState;

  let upgraded: M7WorldState;
  try {
    upgraded = upgradeM6StateToM7(upgradeSource, {
      registry,
      origin: 'migrated',
      sourceHistoryDigest,
    });
  } catch (error) {
    invalid(`M7 migration produced an invalid schema-9 world: ${error instanceof Error ? error.message : String(error)}`);
  }

  const markerSequence = source.state.eventSequence + 1;
  const appended = upgraded.events.filter((event) => event.sequence > source.state.eventSequence);
  if (appended.length !== 13) {
    invalid(`M7 migration must append 13 v7 events after the source head but appended ${appended.length}`);
  }
  const marker = appended[0] as unknown as M7WorldUpgradedEvent;
  if (!marker || marker.type !== 'world_upgraded'
    || (marker as { readonly eventFormatVersion?: number }).eventFormatVersion !== M7_EVENT_FORMAT_VERSION
    || marker.sequence !== markerSequence) {
    invalid('M7 migration did not append the v7 world_upgraded marker at the pinned sequence');
  }
  if (marker.payload.migrationId !== migrationId || marker.payload.sourceWorldId !== sourceWorldId) {
    invalid('M7 migration marker identity does not match the source migration ID');
  }
  if (marker.payload.sourceEngineVersion !== '0.8.0' || marker.payload.sourceSchemaVersion !== 8) {
    invalid('M7 migration marker must name source engine 0.8.0 and schema 8');
  }
  appended.forEach((event, index) => {
    if (event.sequence !== markerSequence + index) {
      invalid('M7 migration appended events are not contiguous after the v7 marker');
    }
  });

  const fullHistory = [
    ...(source.events as unknown as M7ArchiveEvent[]),
    ...appended,
  ];
  const expectedRetained = Math.min(fullHistory.length, M7_MAX_EVENTS);
  const fullCurrentMonth = fullHistory.filter((event) => event.monthIndex === upgraded.clock.monthIndex);
  if (fullCurrentMonth.length > M7_MONTH_EVENT_CAP) {
    invalid(`M7 migration would exceed the ${M7_MONTH_EVENT_CAP} event current-month window`);
  }
  const retained = fullHistory.slice(-expectedRetained);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === upgraded.clock.monthIndex);
  if (retainedCurrentMonth.length !== fullCurrentMonth.length) {
    invalid('M7 migration retained window would not cover the complete current month');
  }
  const counters = currentMonthCounters(fullCurrentMonth);
  const candidate = {
    ...(structuredClone(upgraded) as unknown as Record<string, unknown>),
    events: retained,
    diagnostics: {
      ...upgraded.diagnostics,
      eventsDropped: upgraded.eventSequence - retained.length,
    },
    currentMonthEventCount: counters.eventCount,
    currentMonthBirthCount: counters.birthCount,
    currentMonthCommandExecutionIds: counters.commandExecutionIds,
    currentMonthCombatEncounterCount: counters.combatEncounterCount as 0 | 1,
  };
  const parsed = createM7WorldStateSchema(content).safeParse(candidate);
  if (!parsed.success) {
    invalid(`M7 migration produced an invalid schema-9 retained window: ${schemaDetail(parsed.error)}`);
  }
  const state = parsed.data as unknown as M7WorldState;

  const history = createM7PortableHistoryV6({
    formatVersion: M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId,
    sourceArchiveFloorSequence: sourceFloor,
    sourceLegacyEventsUnavailable: sourceLegacyUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: fullHistory,
  });
  const header = createM7DurableHeaderV6({
    worldId: state.worldId,
    formatVersion: M7_DURABLE_HEADER_FORMAT_VERSION,
    engineVersion: state.engineVersion,
    schemaVersion: state.schemaVersion,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as ReturnType<typeof createM7DurableHeaderV6>['origin'],
    contentVersion: M7_ARCHIVE_CONTENT_VERSION,
    contentHash: state.content.hash,
    sourceWorldId,
    sourceArchiveFloorSequence: sourceFloor,
    sourceLegacyEventsUnavailable: sourceLegacyUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: counters.eventCount,
    currentMonthBirthCount: counters.birthCount,
    currentMonthCommandExecutionIds: [...counters.commandExecutionIds],
    currentMonthCombatEncounterCount: counters.combatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: counters.budgetCounts,
  });
  const validatedHistory = validateM7PortableHistoryV6(history, { header });
  validateM7ArchiveState(state, validatedHistory, { content }, header);
  return {
    state,
    history,
    header,
    marker,
    migrationId,
    sourceHistoryDigest,
    sourceWorldId,
  };
}

function finalizeFromM6Result(
  m6: { readonly state: M6WorldState; readonly history: { readonly events: readonly M6ArchiveEvent[] } },
  registry: ContentRegistry,
): M7MigrationResult {
  requireCompatibleSourceContent(m6.state, registry);
  return finalizeM6ToM7({ state: m6.state, events: m6.history.events }, registry);
}

function m6MigrationRegistry(registry: ContentRegistry): ContentRegistry {
  const m6Registry = createM6MigrationRegistry(registry);
  requirePinnedM6Pack(m6Registry);
  return m6Registry;
}

/**
 * Deterministic direct M6 schema-8 to M7 schema-9 migration. The frozen M6
 * validator checks the source bytes; the complete M6 history is preserved
 * byte-for-byte before exactly one v7 `world_upgraded` marker and twelve
 * `supernatural` migration events.
 */
export function migrateM6WorldToM7(
  stateInput: M6WorldState,
  eventsInput: readonly M6ArchiveEvent[],
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const source = normalizeM6Source(stateInput, eventsInput);
  requireCompatibleSourceContent(source.state, registry);
  return finalizeM6ToM7(source, registry);
}

/** M6 portable archive -> direct M6→M7 migration (frozen M6 reader). */
export function migrateM6PortableWorldToM7(
  text: string,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const contents = parseM6PortableArchive(text, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
  requireCompatibleSourceContent(contents.state, registry);
  return finalizeM6ToM7({ state: contents.state, events: contents.objectiveEvents }, registry);
}

/** M5 portable archive -> frozen M5→M6 chain in memory -> M6→M7. */
export function migrateM5PortableWorldToM7(
  text: string,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const m6Registry = m6MigrationRegistry(registry);
  const contents = parseM5PortableArchive(text, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
  const m6 = migrateM5WorldToM6(contents.state, contents.objectiveEvents as readonly M5ArchiveEvent[], {
    registry: m6Registry,
  });
  return finalizeFromM6Result(m6, registry);
}

/** M4 portable archive -> frozen M4→M6 chain in memory -> M6→M7. */
export function migrateM4PortableWorldToM7(
  text: string,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const m6Registry = m6MigrationRegistry(registry);
  const m6 = migrateM4PortableWorldToM6(text, { registry: m6Registry });
  return finalizeFromM6Result(m6, registry);
}

/** M3 portable archive -> frozen M3→M6 chain in memory -> M6→M7. */
export function migrateM3PortableWorldToM7(
  text: string,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const m6Registry = m6MigrationRegistry(registry);
  const m6 = migrateM3PortableWorldToM6(text, { registry: m6Registry });
  return finalizeFromM6Result(m6, registry);
}

/** M2 source snapshot -> frozen M2→M6 chain in memory -> M6→M7. */
export function migrateM2SourceToM7(
  snapshot: M2SourceSnapshot,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const m6Registry = m6MigrationRegistry(registry);
  const m6 = migrateM2SourceToM6(snapshot, { registry: m6Registry });
  return finalizeFromM6Result(m6, registry);
}

/** M1 archive -> frozen M1→M6 chain in memory -> M6→M7. */
export function migrateM1ArchiveToM7(
  archiveInput: unknown,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const m6Registry = m6MigrationRegistry(registry);
  const m6 = migrateM1ArchiveToM6(archiveInput, { registry: m6Registry });
  return finalizeFromM6Result(m6, registry);
}

/** M0 archive -> frozen M0→M6 chain in memory -> M6→M7. */
export function migrateM0ArchiveToM7(
  archiveInput: unknown,
  options: MigrateM7Options = {},
): M7MigrationResult {
  const registry = options.registry ?? createM7ContentRegistry();
  requireM7Registry(registry);
  const m6Registry = m6MigrationRegistry(registry);
  const m6 = migrateM0ArchiveToM6(archiveInput, { registry: m6Registry });
  return finalizeFromM6Result(m6, registry);
}
