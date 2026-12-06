import { canonicalJson, hashCanonical, HASH_VERSION } from '../simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../simulation/core/ids';
import {
  createM4WorldStateSchema,
  type HealthState,
  type M4WorldState,
} from '../simulation/core/m4State';
import {
  M4_CONTENT_PACK_ID,
  M4_CONTENT_VERSION as M4_CONTENT_PACK_VERSION,
  createM4Registry,
  m4Content,
} from '../simulation/core/m4Content';
import {
  M4_ENGINE_VERSION,
  M4_EVENT_BUDGET_CLASSES,
  M4_MAX_EVENTS,
  M4_SCHEMA_VERSION,
  m4ArchiveEventSchema,
  type M4ArchiveEvent,
  type M4BudgetClass,
  type M4WorldUpgradedEvent,
} from '../simulation/core/m4Types';
import type { ContentRegistry } from '../simulation/core/registry';
import { createM3World } from '../simulation/core/state';
import {
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  type AnyWorldEvent,
  type ActorId,
  type M3WorldState,
  type WorldEvent,
} from '../simulation/core/types';
import {
  ArchiveError,
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
} from './archive';
import {
  M4_CONTENT_VERSION as M4_ARCHIVE_CONTENT_VERSION,
  M4_DURABLE_HEADER_FORMAT_VERSION,
  M4_PORTABLE_HISTORY_FORMAT_VERSION,
  computeM4MigrationId,
  computeM4SourceHistoryDigest,
  createM4DurableHeaderV3,
  createM4PortableHistoryV3,
  type M4DurableHeaderV3,
  type M4PortableHistoryV3,
} from './m4Archive';

export interface CreateM4WorldOptions {
  readonly seed: string;
  /** Must contain the `shinobi-m4` pack. Defaults to the pinned M4 registry. */
  readonly registry?: ContentRegistry;
}

export interface MigrateM3WorldOptions {
  /** Must contain every source pack plus the `shinobi-m4` pack. */
  readonly registry?: ContentRegistry;
}

export interface M3ToM4Migration {
  /** Complete schema-6 state; the schema-5 intermediate is never exposed. */
  readonly state: M4WorldState;
  /** Complete available history: frozen M3 prefix plus the v4 marker. */
  readonly history: M4PortableHistoryV3;
  readonly header: M4DurableHeaderV3;
  readonly marker: M4WorldUpgradedEvent;
}

function invalid(message: string): never {
  throw new ArchiveError('IMPORT_INVALID_STATE', message);
}

function incompatible(message: string): never {
  throw new ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function officeProvinceById(registry: ContentRegistry): Readonly<Record<string, string>> {
  const content = m4Content(registry);
  const result: Record<string, string> = {};
  for (const office of registry.m3Map().offices) {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) {
      incompatible(`M4 content does not pin a combat province for office ${office.officeId}`);
    }
    result[office.officeId] = provinceId;
  }
  return result;
}

function requireM4Content(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M4_CONTENT_PACK_ID && pack.version === M4_CONTENT_PACK_VERSION)) {
    incompatible(`the target registry does not contain ${M4_CONTENT_PACK_ID}@${M4_CONTENT_PACK_VERSION}`);
  }
}

function requireCompatibleSourceContent(source: M3WorldState, registry: ContentRegistry): void {
  requireM4Content(registry);
  const available = new Set(registry.manifest().packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!available.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      incompatible(`source content pack ${pack.id}@${pack.version} is not available in the M4 registry`);
    }
  }
}

function initialHealth(
  characters: readonly { readonly characterId: ActorId; readonly status: 'living' | 'deceased' }[],
): Record<string, HealthState> {
  return Object.fromEntries(characters.map((character) => [character.characterId, {
    characterId: character.characterId,
    vitality: character.status === 'living' ? 1_000 : 0,
    energy: character.status === 'living' ? 1_000 : 0,
    injuries: [],
    captivity: null,
    lastEscapeAttemptMonthIndex: null,
    lastCaptivityExitMonthIndex: null,
  }]));
}

function isCountedEventFormat(event: M4ArchiveEvent): boolean {
  return 'eventFormatVersion' in event
    && (event.eventFormatVersion === 3 || event.eventFormatVersion === 4);
}

function commandExecutionIds(events: readonly M4ArchiveEvent[]): string[] {
  const ids = new Set<string>();
  for (const event of events) {
    if (isCountedEventFormat(event) && 'commandExecutionId' in event && event.commandExecutionId !== null) {
      ids.add(event.commandExecutionId);
    }
  }
  return [...ids].sort(compareStableIds);
}

function monthBudgetCounts(
  events: readonly M4ArchiveEvent[],
  monthIndex: number,
): Record<M4BudgetClass, number> {
  const counts = Object.fromEntries(
    M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M4BudgetClass, number>;
  for (const event of events) {
    if (event.monthIndex !== monthIndex || !('budgetClass' in event)) continue;
    counts[event.budgetClass] += 1;
  }
  return counts;
}

function buildUpgradeMarker(input: {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly sourceWorldId: string;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHistoryDigest: string;
  readonly targetOrigin: 'new' | `migrated:${string}`;
  readonly targetContentHash: string;
  readonly migrationId: string;
}): M4WorldUpgradedEvent {
  return m4ArchiveEventSchema.parse({
    eventFormatVersion: 4,
    id: formatSequenceId('evt', input.sequence),
    monthIndex: input.monthIndex,
    sequence: input.sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: input.sourceWorldId,
      sourceEngineVersion: M3_ENGINE_VERSION,
      sourceSchemaVersion: M3_SCHEMA_VERSION,
      sourceArchiveFloorSequence: input.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: input.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: input.sourceHistoryDigest,
      targetEngineVersion: M4_ENGINE_VERSION,
      targetSchemaVersion: M4_SCHEMA_VERSION,
      targetOrigin: input.targetOrigin,
      targetContentVersion: M4_ARCHIVE_CONTENT_VERSION,
      targetContentHash: input.targetContentHash,
      migrationId: input.migrationId,
    },
  }) as M4WorldUpgradedEvent;
}

function retainedWindow(fullHistory: readonly M4ArchiveEvent[]): M4ArchiveEvent[] {
  return fullHistory.slice(-M4_MAX_EVENTS);
}

function buildState(input: {
  readonly source: M3WorldState;
  readonly registry: ContentRegistry;
  readonly worldId: string;
  readonly controllerId: string;
  readonly origin: 'new' | `migrated:${string}`;
  readonly markerSequence: number;
  readonly fullHistory: readonly M4ArchiveEvent[];
  readonly provinceById: Readonly<Record<string, string>>;
}): M4WorldState {
  const { source, registry, markerSequence, fullHistory } = input;
  const retained = retainedWindow(fullHistory);
  const monthIndex = source.clock.monthIndex;
  const currentMonthEvents = retained.filter((event) => event.monthIndex === monthIndex);
  const fullCurrentMonthCount = fullHistory.filter((event) => event.monthIndex === monthIndex).length;
  if (fullCurrentMonthCount > M4_MAX_EVENTS) {
    invalid(`M4 migration would exceed the ${M4_MAX_EVENTS} event current-month window`);
  }
  if (currentMonthEvents.length !== fullCurrentMonthCount) {
    invalid('M4 migration retained window would not cover the complete current month');
  }
  const candidate = {
    ...structuredClone(source),
    schemaVersion: M4_SCHEMA_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    worldId: input.worldId,
    controllerId: input.controllerId,
    content: registry.manifest(),
    origin: input.origin,
    events: retained,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    healthByCharacterId: initialHealth(source.characters),
    currentMonthEventCount: currentMonthEvents.length,
    currentMonthBirthCount: currentMonthEvents.filter((event) => event.type === 'character_born').length,
    currentMonthCommandExecutionIds: commandExecutionIds(currentMonthEvents),
    currentMonthCombatEncounterCount: currentMonthEvents.filter(
      (event) => event.type === 'combat_encounter_started',
    ).length,
    diagnostics: {
      ...structuredClone(source.diagnostics),
      eventsDropped: markerSequence - retained.length,
    },
  };
  const parsed = createM4WorldStateSchema(input.provinceById).safeParse(candidate);
  if (!parsed.success) {
    invalid(`M4 migration produced an invalid schema-6 world: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return parsed.data;
}

/**
 * Creates a fresh schema-6 world through a private M3 bootstrap. Only the M4
 * state is returned; the schema-5 intermediate never leaves this function.
 */
export function createM4World(options: CreateM4WorldOptions): M4WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createM4Registry();
  requireM4Content(registry);
  const provinceById = officeProvinceById(registry);
  const content = registry.manifest();
  const bootstrap = createM3World({ seed, registry });
  const markerSequence = bootstrap.eventSequence + 1;
  const sourceHistoryDigest = computeM4SourceHistoryDigest(
    bootstrap.archiveFloorSequence,
    bootstrap.legacyEventsUnavailable,
    bootstrap.events,
  );
  const migrationId = computeM4MigrationId(
    bootstrap.worldId,
    bootstrap.archiveFloorSequence,
    bootstrap.legacyEventsUnavailable,
    sourceHistoryDigest,
    content.hash,
  );
  const worldId = deriveStableId('world', canonicalJson([
    M4_ENGINE_VERSION,
    M4_SCHEMA_VERSION,
    content.hash,
    seed,
    'new',
  ]));
  const controllerId = deriveStableId('player', `${M4_ENGINE_VERSION}|${worldId}|controller|${seed}`);
  const marker = buildUpgradeMarker({
    sequence: markerSequence,
    monthIndex: bootstrap.clock.monthIndex,
    sourceWorldId: bootstrap.worldId,
    sourceArchiveFloorSequence: bootstrap.archiveFloorSequence,
    sourceLegacyEventsUnavailable: bootstrap.legacyEventsUnavailable,
    sourceHistoryDigest,
    targetOrigin: 'new',
    targetContentHash: content.hash,
    migrationId,
  });
  return buildState({
    source: bootstrap,
    registry,
    worldId,
    controllerId,
    origin: 'new',
    markerSequence,
    fullHistory: [...bootstrap.events, marker] as M4ArchiveEvent[],
    provinceById,
  });
}

function normalizeM3Source(
  stateInput: M3WorldState,
  eventsInput: readonly AnyWorldEvent[],
): { readonly state: M3WorldState; readonly events: M4ArchiveEvent[] } {
  const parsedState = m3WorldStateSchema.safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M3 migration source is not a valid schema-5 world: ${parsedState.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  const state = parsedState.data;
  const archiveFloorSequence = state.archiveFloorSequence;
  const headSequence = state.eventSequence;
  const legacyEventsUnavailable = state.legacyEventsUnavailable;
  if (!Number.isSafeInteger(archiveFloorSequence) || archiveFloorSequence < 1) {
    invalid('M3 migration source archive floor is invalid');
  }
  if (headSequence < archiveFloorSequence - 1) {
    invalid('M3 migration source head is behind its archive floor');
  }
  if (legacyEventsUnavailable !== archiveFloorSequence - 1) {
    invalid('M3 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = headSequence - archiveFloorSequence + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M3 migration source history has ${eventsInput.length} events but the range `
      + `${archiveFloorSequence}..${headSequence} needs ${expectedCount}`);
  }

  const events: AnyWorldEvent[] = [];
  let previousMonth = -1;
  for (let index = 0; index < eventsInput.length; index += 1) {
    const expectedSequence = archiveFloorSequence + index;
    const parsed = m3ArchiveEventSchema.safeParse(eventsInput[index]);
    if (!parsed.success) {
      invalid(`M3 migration source event at sequence ${expectedSequence} is invalid`);
    }
    const event = parsed.data;
    if (event.sequence !== expectedSequence) {
      invalid(`M3 migration source history is not contiguous at sequence ${expectedSequence}`);
    }
    if (event.id !== formatSequenceId('evt', expectedSequence)) {
      invalid(`M3 migration source event ID does not match sequence ${expectedSequence}`);
    }
    if (event.monthIndex < previousMonth || event.monthIndex > state.clock.monthIndex) {
      invalid(`M3 migration source month order is invalid at sequence ${expectedSequence}`);
    }
    previousMonth = event.monthIndex;
    events.push(event);
  }

  if (state.events.length > events.length) {
    invalid('M3 migration source history is shorter than the rolling state window');
  }
  const suffix = events.slice(events.length - state.events.length);
  if (hashCanonical(suffix) !== hashCanonical(state.events)) {
    invalid('M3 migration source rolling state window does not match its complete history');
  }
  const causalProblems = validateArchiveCausalRefs([], events as unknown as WorldEvent[]);
  if (causalProblems.length > 0) {
    invalid(`M3 migration source history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state,
    events,
    state.migrationSource === undefined ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    invalid(`M3 migration source history does not match its state: ${projectionProblems.join('; ')}`);
  }
  return { state, events: events as unknown as M4ArchiveEvent[] };
}

/**
 * Deterministic M3 schema-5 to M4 schema-6 migration. The source state and
 * history are validated and copied unchanged; exactly one v4 `world_upgraded`
 * marker is appended after the complete available M3 range. Rejection is
 * atomic: the caller's input is never mutated.
 */
export function migrateM3WorldToM4(
  stateInput: M3WorldState,
  eventsInput: readonly AnyWorldEvent[],
  options: MigrateM3WorldOptions = {},
): M3ToM4Migration {
  const registry = options.registry ?? createM4Registry();
  const { state: source, events } = normalizeM3Source(stateInput, eventsInput);
  requireCompatibleSourceContent(source, registry);
  const provinceById = officeProvinceById(registry);
  const content = registry.manifest();
  const sourceArchiveFloorSequence = source.archiveFloorSequence;
  const sourceLegacyEventsUnavailable = source.legacyEventsUnavailable;
  const sourceHistoryDigest = computeM4SourceHistoryDigest(
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    events,
  );
  const migrationId = computeM4MigrationId(
    source.worldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    content.hash,
  );
  const origin = `migrated:${migrationId}` as const;
  const worldId = deriveStableId('world', canonicalJson([
    M4_ENGINE_VERSION,
    M4_SCHEMA_VERSION,
    content.hash,
    source.seed,
    origin,
  ]));
  const controllerId = deriveStableId('player', `${M4_ENGINE_VERSION}|${worldId}|controller|${source.seed}`);
  const markerSequence = source.eventSequence + 1;
  const marker = buildUpgradeMarker({
    sequence: markerSequence,
    monthIndex: source.clock.monthIndex,
    sourceWorldId: source.worldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    targetOrigin: origin,
    targetContentHash: content.hash,
    migrationId,
  });
  const fullHistory = [...events, marker];
  const state = buildState({
    source,
    registry,
    worldId,
    controllerId,
    origin,
    markerSequence,
    fullHistory,
    provinceById,
  });
  const history = createM4PortableHistoryV3({
    formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: source.worldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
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
  const header = createM4DurableHeaderV3({
    worldId: state.worldId,
    formatVersion: M4_DURABLE_HEADER_FORMAT_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    schemaVersion: M4_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M4DurableHeaderV3['origin'],
    contentVersion: M4_ARCHIVE_CONTENT_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: source.worldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: state.currentMonthEventCount,
    currentMonthBirthCount: state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: monthBudgetCounts(history.events, state.clock.monthIndex),
  });
  return { state, history, header, marker };
}
