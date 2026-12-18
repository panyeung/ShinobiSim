import { HASH_VERSION } from '../simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import {
  M5_PORTABLE_HISTORY_FORMAT_VERSION,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../simulation/core/m5Types';
import { M5_OFFICE_PROVINCE_BY_ID, m5WorldStateSchema } from '../simulation/core/m5State';
import type { M4ArchiveEvent } from '../simulation/core/m4Types';
import type { M4WorldState } from '../simulation/core/m4State';
import type { M3WorldState, AnyWorldEvent } from '../simulation/core/types';
import { ContentRegistry, createM3MapRegistry } from '../simulation/core/registry';
import { createM4Registry, m4Content } from '../simulation/core/m4Content';
import { createM6ContentRegistry } from '../simulation/core/m6Content';
import { createM6WorldStateSchema } from '../simulation/core/m6State';
import { upgradeM5StateToM6 } from '../simulation/core/m6WorldCreation';
import {
  M6_CONTENT_PACK_ID,
  M6_CONTENT_VERSION,
  M6_EVENT_BUDGET_CLASSES,
  M6_EVENT_FORMAT_VERSION,
  M6_MAX_EVENTS,
  M6_MONTH_EVENT_CAP,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../simulation/core/m6Types';
import { ArchiveError, parseM3PortableArchive } from './archive';
import { parseM4PortableArchive } from './m4Archive';
import {
  createM5PortableHistoryV4,
  validateM5ArchiveState,
} from './m5Archive';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  migrateM3WorldToM5,
  migrateM4WorldToM5,
} from './m5Migration';
import type { M2SourceSnapshot } from './m3Source';
import {
  M6_ARCHIVE_CONTENT_VERSION,
  M6_DURABLE_HEADER_FORMAT_VERSION,
  M6_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  computeM6MigrationId,
  computeM6SourceHistoryDigest,
  createM6DurableHeaderV5,
  createM6PortableHistoryV5,
  validateM6ArchiveState,
  validateM6PortableHistoryV5,
  type M6DurableHeaderV5,
  type M6PortableHistoryV5,
  type M6WorldUpgradedEvent,
} from './m6Archive';

export interface MigrateM6Options {
  /** Must contain every frozen source pack plus the `shinobi-m6` pack. */
  readonly registry?: ContentRegistry;
}

export interface M6MigrationResult {
  readonly state: M6WorldState;
  readonly history: M6PortableHistoryV5;
  readonly header: M6DurableHeaderV5;
  readonly marker: M6WorldUpgradedEvent;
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
  return error.issues.slice(0, 6)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

/**
 * Builds the frozen M5 registry view from an M6 registry. The frozen M5
 * migrators and the M5 IndexedDB reader need a manifest that pins the M5
 * content pack without the `shinobi-m6` pack, so source M5 worlds keep their
 * original content identity before the M5→M6 upgrade.
 */
export function createM5MigrationRegistry(target: ContentRegistry): ContentRegistry {
  const definitions = target.definitions();
  const packs = target.manifest().packs
    .filter((pack) => pack.id !== M6_CONTENT_PACK_ID)
    .map((pack) => ({
      id: pack.id,
      version: pack.version,
      definitions: definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
    }));
  return new ContentRegistry(packs);
}

function requireM6Registry(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M6_CONTENT_PACK_ID && pack.version === M6_CONTENT_VERSION)) {
    incompatible(`the target registry does not contain ${M6_CONTENT_PACK_ID}@${M6_CONTENT_VERSION}`);
  }
}

function requireCompatibleSourceContent(
  source: { readonly content: { readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[] } },
  registry: ContentRegistry,
): void {
  requireM6Registry(registry);
  const available = new Set(registry.manifest().packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!available.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      incompatible(`source content pack ${pack.id}@${pack.version} is not available in the M6 registry`);
    }
  }
}

function normalizeM5Source(
  stateInput: M5WorldState,
  eventsInput: readonly M5ArchiveEvent[],
): { readonly state: M5WorldState; readonly events: M5ArchiveEvent[] } {
  const parsedState = m5WorldStateSchema.safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M5 migration source is not a valid schema-7 world: ${schemaDetail(parsedState.error)}`);
  }
  const state = parsedState.data;
  if (!Array.isArray(eventsInput)) invalid('M5 migration source history must be an array');
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isSafeInteger(floor) || floor < 1) invalid('M5 migration source archive floor is invalid');
  if (head < floor - 1) invalid('M5 migration source head is behind its archive floor');
  if (state.legacyEventsUnavailable !== floor - 1) {
    invalid('M5 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = head - floor + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M5 migration source history has ${eventsInput.length} events but the range `
      + `${floor}..${head} needs ${expectedCount}`);
  }
  const markerIndex = state.worldUpgradedSequence - floor;
  const rawMarker = eventsInput[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.id !== formatSequenceId('evt', state.worldUpgradedSequence)
    || !isRecord(rawMarker.payload)) {
    invalid('M5 migration source history must contain the pinned v5 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    invalid('M5 migration source world_upgraded marker metadata is invalid');
  }
  let history;
  try {
    history = createM5PortableHistoryV4({
      formatVersion: M5_PORTABLE_HISTORY_FORMAT_VERSION,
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
    invalid(`M5 migration source history is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  let validatedState;
  try {
    validatedState = validateM5ArchiveState(state, history, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
  } catch (error) {
    invalid(`M5 migration source archive is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { state: validatedState, events: history.events };
}

function isCountedEventFormat(event: { readonly eventFormatVersion?: number }): boolean {
  const format = event.eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6;
}

function currentMonthCounters(events: readonly M6ArchiveEvent[]): {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M6BudgetClass, number>;
} {
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M6_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M6BudgetClass, number>;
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
    if (typeof budgetClass === 'string' && M6_EVENT_BUDGET_CLASSES.includes(budgetClass as M6BudgetClass)) {
      budgetCounts[budgetClass as M6BudgetClass] += 1;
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

function finalizeM5ToM6(
  source: { readonly state: M5WorldState; readonly events: readonly M5ArchiveEvent[] },
  registry: ContentRegistry,
): M6MigrationResult {
  const content = registry.manifest();
  const sourceWorldId = source.state.worldId;
  const sourceFloor = source.state.archiveFloorSequence;
  const sourceLegacyUnavailable = source.state.legacyEventsUnavailable;
  const sourceHistoryDigest = computeM6SourceHistoryDigest(
    sourceFloor,
    sourceLegacyUnavailable,
    source.events,
  );
  const migrationId = computeM6MigrationId(
    sourceWorldId,
    sourceFloor,
    sourceLegacyUnavailable,
    sourceHistoryDigest,
    content.hash,
  );

  let upgraded: M6WorldState;
  try {
    upgraded = upgradeM5StateToM6(source.state, {
      registry,
      origin: 'migrated',
      sourceHistoryDigest,
    });
  } catch (error) {
    invalid(`M6 migration produced an invalid schema-8 world: ${error instanceof Error ? error.message : String(error)}`);
  }

  const markerSequence = source.state.eventSequence + 1;
  const appended = upgraded.events.filter((event) => event.sequence > source.state.eventSequence);
  if (appended.length !== 7) {
    invalid(`M6 migration must append 7 v6 events after the source head but appended ${appended.length}`);
  }
  const marker = appended[0] as unknown as M6WorldUpgradedEvent;
  if (!marker || marker.type !== 'world_upgraded' || marker.eventFormatVersion !== M6_EVENT_FORMAT_VERSION
    || marker.sequence !== markerSequence) {
    invalid('M6 migration did not append the v6 world_upgraded marker at the pinned sequence');
  }
  if (marker.payload.migrationId !== migrationId || marker.payload.sourceWorldId !== sourceWorldId) {
    invalid('M6 migration marker identity does not match the source migration ID');
  }
  appended.forEach((event, index) => {
    if (event.sequence !== markerSequence + index) {
      invalid('M6 migration appended events are not contiguous after the v6 marker');
    }
  });

  const fullHistory = [...(source.events as unknown as M6ArchiveEvent[]), ...appended];
  const expectedRetained = Math.min(fullHistory.length, M6_MAX_EVENTS);
  let state = upgraded;
  if (state.events.length !== expectedRetained
    || state.diagnostics.eventsDropped !== state.eventSequence - expectedRetained) {
    const retained = fullHistory.slice(-expectedRetained);
    const candidate = {
      ...(structuredClone(state) as unknown as Record<string, unknown>),
      events: retained,
      diagnostics: {
        ...state.diagnostics,
        eventsDropped: state.eventSequence - retained.length,
      },
    };
    const parsed = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(candidate);
    if (!parsed.success) {
      invalid(`M6 migration produced an invalid schema-8 retained window: ${schemaDetail(parsed.error)}`);
    }
    state = parsed.data as unknown as M6WorldState;
  }

  const fullCurrentMonth = fullHistory.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (fullCurrentMonth.length > M6_MONTH_EVENT_CAP) {
    invalid(`M6 migration would exceed the ${M6_MONTH_EVENT_CAP} event current-month window`);
  }
  const retainedCurrentMonth = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (retainedCurrentMonth.length !== fullCurrentMonth.length) {
    invalid('M6 migration retained window would not cover the complete current month');
  }
  const counters = currentMonthCounters(fullCurrentMonth);

  const history = createM6PortableHistoryV5({
    formatVersion: M6_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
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
  const header = createM6DurableHeaderV5({
    worldId: state.worldId,
    formatVersion: M6_DURABLE_HEADER_FORMAT_VERSION,
    engineVersion: state.engineVersion,
    schemaVersion: state.schemaVersion,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M6DurableHeaderV5['origin'],
    contentVersion: M6_ARCHIVE_CONTENT_VERSION,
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
  const validatedHistory = validateM6PortableHistoryV5(history, { header });
  validateM6ArchiveState(
    state,
    validatedHistory,
    { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID },
    header,
  );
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

function migrateM5SourceToM6(
  stateInput: M5WorldState,
  eventsInput: readonly M5ArchiveEvent[],
  registry: ContentRegistry,
): M6MigrationResult {
  requireM6Registry(registry);
  const source = normalizeM5Source(stateInput, eventsInput);
  requireCompatibleSourceContent(source.state, registry);
  return finalizeM5ToM6(source, registry);
}

/**
 * Deterministic direct M5 schema-7 to M6 schema-8 migration. The frozen M5
 * validator checks the source bytes; the complete M5 history is preserved
 * byte-for-byte before exactly one v6 `world_upgraded` marker and six civics
 * migration events.
 */
export function migrateM5WorldToM6(
  stateInput: M5WorldState,
  eventsInput: readonly M5ArchiveEvent[],
  options: MigrateM6Options = {},
): M6MigrationResult {
  const registry = options.registry ?? createM6ContentRegistry();
  return migrateM5SourceToM6(stateInput, eventsInput, registry);
}

/** M4->M5->M6 chain using the frozen M4→M5 migrator in memory. */
export function migrateM4WorldToM6(
  stateInput: M4WorldState,
  eventsInput: readonly M4ArchiveEvent[],
  options: MigrateM6Options = {},
): M6MigrationResult {
  const registry = options.registry ?? createM6ContentRegistry();
  requireM6Registry(registry);
  const m5Registry = createM5MigrationRegistry(registry);
  const m5 = migrateM4WorldToM5(stateInput, eventsInput, { registry: m5Registry });
  return migrateM5SourceToM6(m5.state, m5.history.events, registry);
}

/** M3->M5->M6 chain using the frozen direct M3→M5 migrator in memory. */
export function migrateM3WorldToM6(
  stateInput: M3WorldState,
  eventsInput: readonly AnyWorldEvent[],
  options: MigrateM6Options = {},
): M6MigrationResult {
  const registry = options.registry ?? createM6ContentRegistry();
  requireM6Registry(registry);
  const m5Registry = createM5MigrationRegistry(registry);
  const m5 = migrateM3WorldToM5(stateInput, eventsInput, { registry: m5Registry });
  return migrateM5SourceToM6(m5.state, m5.history.events, registry);
}

const FROZEN_M4_REGISTRY = createM4Registry();
const FROZEN_M4_CONTENT = m4Content(FROZEN_M4_REGISTRY);
const FROZEN_M4_OFFICE_PROVINCES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(FROZEN_M4_REGISTRY.m3Map().offices.map((office) => {
    const provinceId = FROZEN_M4_CONTENT.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  })),
);

/** M4 portable archive -> M5->M6 chain (frozen M4 parser, then the in-memory M4→M6 migrator). */
export function migrateM4PortableWorldToM6(
  text: string,
  options: MigrateM6Options = {},
): M6MigrationResult {
  const contents = parseM4PortableArchive(text, { officeProvinceById: FROZEN_M4_OFFICE_PROVINCES });
  return migrateM4WorldToM6(contents.state, contents.objectiveEvents, options);
}

/** M3 portable archive -> M3→M5→M6 chain (frozen M3 parser, then the in-memory M3→M6 migrator). */
export function migrateM3PortableWorldToM6(
  text: string,
  options: MigrateM6Options = {},
): M6MigrationResult {
  const contents = parseM3PortableArchive(text, createM3MapRegistry());
  return migrateM3WorldToM6(contents.state, contents.objectiveEvents, options);
}

/** M2->M3->M4->M5->M6 chain using the frozen intermediate migrations. */
export function migrateM2SourceToM6(
  snapshot: M2SourceSnapshot,
  options: MigrateM6Options = {},
): M6MigrationResult {
  const registry = options.registry ?? createM6ContentRegistry();
  requireM6Registry(registry);
  const m5Registry = createM5MigrationRegistry(registry);
  const m5 = migrateM2SourceToM5(snapshot, { registry: m5Registry });
  return migrateM5SourceToM6(m5.state, m5.history.events, registry);
}

/** M1->M2->M3->M4->M5->M6 chain using the frozen M1 validator and converter. */
export function migrateM1ArchiveToM6(archiveInput: unknown, options: MigrateM6Options = {}): M6MigrationResult {
  const registry = options.registry ?? createM6ContentRegistry();
  requireM6Registry(registry);
  const m5Registry = createM5MigrationRegistry(registry);
  const m5 = migrateM1ArchiveToM5(archiveInput, { registry: m5Registry });
  return migrateM5SourceToM6(m5.state, m5.history.events, registry);
}

/** M0->M2->M3->M4->M5->M6 chain using the frozen M0 validator and converter. */
export function migrateM0ArchiveToM6(archiveInput: unknown, options: MigrateM6Options = {}): M6MigrationResult {
  const registry = options.registry ?? createM6ContentRegistry();
  requireM6Registry(registry);
  const m5Registry = createM5MigrationRegistry(registry);
  const m5 = migrateM0ArchiveToM5(archiveInput, { registry: m5Registry });
  return migrateM5SourceToM6(m5.state, m5.history.events, registry);
}
