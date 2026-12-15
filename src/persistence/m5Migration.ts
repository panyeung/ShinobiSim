import { canonicalJson, hashCanonical, HASH_VERSION } from '../simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../simulation/core/ids';
import {
  type M4ArchiveEvent,
} from '../simulation/core/m4Types';
import {
  createM4WorldStateSchema,
  type M4WorldState,
} from '../simulation/core/m4State';
import {
  M4_CONTENT_PACK_ID,
  createM4Registry,
  m4Content,
} from '../simulation/core/m4Content';
import {
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  type AnyWorldEvent,
  type M3WorldState,
} from '../simulation/core/types';
import { ContentRegistry } from '../simulation/core/registry';
import { createM5ContentRegistry } from '../simulation/core/m5Content';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  createM5WorldStateSchema,
} from '../simulation/core/m5State';
import {
  M5_CONTENT_PACK_ID,
  M5_CONTENT_VERSION,
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_ENGINE_VERSION,
  M5_EVENT_BUDGET_CLASSES,
  M5_EVENT_FORMAT_VERSION,
  M5_MAX_EVENTS,
  M5_MONTH_EVENT_CAP,
  M5_PORTABLE_HISTORY_FORMAT_VERSION,
  M5_SCHEMA_VERSION,
  m5ArchiveEventSchema,
  type M5ArchiveEvent,
  type M5BudgetClass,
  type M5DurableHeaderV4,
  type M5PortableHistoryV4,
  type M5WorldState,
  type M5WorldUpgradedEvent,
} from '../simulation/core/m5Types';
import {
  ArchiveError,
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
} from './archive';
import {
  M4_PORTABLE_HISTORY_FORMAT_VERSION,
  createM4PortableHistoryV3,
  validateM4ArchiveState,
} from './m4Archive';
import { migrateM2SourceToM3 } from './m3Migration';
import type { M2SourceSnapshot } from './m3Source';
import { normalizeM2Source } from './m3Source';
import { migrateM0ArchiveToM2 } from './migration';
import { validateM0Archive } from './legacyM0';
import { migrateM1ArchiveToM2, validateM1Archive } from './legacyM1';
import { migrateM3WorldToM4 } from './m4Migration';
import {
  M5_ARCHIVE_CONTENT_VERSION,
  M5_DURABLE_HEADER_FORMAT_VERSION,
  computeM5MigrationId,
  computeM5SourceHistoryDigest,
  createM5DurableHeaderV4,
  createM5PortableHistoryV4,
  validateM5ArchiveState,
  validateM5PortableHistoryV4,
} from './m5Archive';

export interface MigrateM5Options {
  /** Must contain every frozen source pack plus the `shinobi-m5` pack. */
  readonly registry?: ContentRegistry;
}

export interface M5MigrationResult {
  readonly state: M5WorldState;
  readonly history: M5PortableHistoryV4;
  readonly header: M5DurableHeaderV4;
  readonly marker: M5WorldUpgradedEvent;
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

const FROZEN_M4_REGISTRY = createM4Registry();
const FROZEN_M4_CONTENT = m4Content(FROZEN_M4_REGISTRY);
const FROZEN_M4_OFFICE_PROVINCES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(FROZEN_M4_REGISTRY.m3Map().offices.map((office) => {
    const provinceId = FROZEN_M4_CONTENT.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  })),
);

function requireM5Content(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M5_CONTENT_PACK_ID && pack.version === M5_CONTENT_VERSION)) {
    incompatible(`the target registry does not contain ${M5_CONTENT_PACK_ID}@${M5_CONTENT_VERSION}`);
  }
}

function requireCompatibleSourceContent(
  source: { readonly content: { readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[] } },
  registry: ContentRegistry,
): void {
  requireM5Content(registry);
  const available = new Set(registry.manifest().packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!available.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      incompatible(`source content pack ${pack.id}@${pack.version} is not available in the M5 registry`);
    }
  }
}

function initialHealth(
  characters: readonly { readonly characterId: string; readonly status: 'living' | 'deceased' }[],
): M5WorldState['healthByCharacterId'] {
  return Object.fromEntries(characters.map((character) => [character.characterId, {
    characterId: character.characterId,
    vitality: character.status === 'living' ? 1_000 : 0,
    energy: character.status === 'living' ? 1_000 : 0,
    injuries: [],
    captivity: null,
    lastEscapeAttemptMonthIndex: null,
    lastCaptivityExitMonthIndex: null,
  }])) as unknown as M5WorldState['healthByCharacterId'];
}

function initialClanLeader(
  clanId: string,
  characters: readonly { readonly characterId: string; readonly status: 'living' | 'deceased' }[],
  clanMemberships: readonly { readonly clanId: string; readonly characterId: string; readonly status: 'active' | 'inactive' }[],
): string | null {
  const living = new Set(characters
    .filter((character) => character.status === 'living')
    .map((character) => character.characterId));
  const members = clanMemberships
    .filter((membership) => membership.clanId === clanId
      && membership.status === 'active'
      && living.has(membership.characterId))
    .map((membership) => membership.characterId)
    .sort(compareStableIds);
  return members[0] ?? null;
}

function normalizeM4Source(
  stateInput: M4WorldState,
  eventsInput: readonly M4ArchiveEvent[],
): { readonly state: M4WorldState; readonly events: M4ArchiveEvent[] } {
  const parsedState = createM4WorldStateSchema(FROZEN_M4_OFFICE_PROVINCES).safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M4 migration source is not a valid schema-6 world: ${schemaDetail(parsedState.error)}`);
  }
  const state = parsedState.data;
  if (!Array.isArray(eventsInput)) invalid('M4 migration source history must be an array');
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isSafeInteger(floor) || floor < 1) invalid('M4 migration source archive floor is invalid');
  if (head < floor - 1) invalid('M4 migration source head is behind its archive floor');
  if (state.legacyEventsUnavailable !== floor - 1) {
    invalid('M4 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = head - floor + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M4 migration source history has ${eventsInput.length} events but the range `
      + `${floor}..${head} needs ${expectedCount}`);
  }
  const markerIndex = state.worldUpgradedSequence - floor;
  const rawMarker = eventsInput[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.id !== formatSequenceId('evt', state.worldUpgradedSequence)
    || !isRecord(rawMarker.payload)) {
    invalid('M4 migration source history must contain the pinned v4 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    invalid('M4 migration source world_upgraded marker metadata is invalid');
  }
  let history;
  try {
    history = createM4PortableHistoryV3({
      formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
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
      events: eventsInput as M4ArchiveEvent[],
    });
  } catch (error) {
    invalid(`M4 migration source history is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  let validatedState;
  try {
    validatedState = validateM4ArchiveState(state, history, { officeProvinceById: FROZEN_M4_OFFICE_PROVINCES });
  } catch (error) {
    invalid(`M4 migration source archive is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { state: validatedState, events: history.events };
}

function normalizeM3Source(
  stateInput: M3WorldState,
  eventsInput: readonly AnyWorldEvent[],
): { readonly state: M3WorldState; readonly events: AnyWorldEvent[] } {
  const parsedState = m3WorldStateSchema.safeParse(stateInput);
  if (!parsedState.success) {
    invalid(`M3 migration source is not a valid schema-5 world: ${schemaDetail(parsedState.error)}`);
  }
  const state = parsedState.data;
  if (!Array.isArray(eventsInput)) invalid('M3 migration source history must be an array');
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isSafeInteger(floor) || floor < 1) invalid('M3 migration source archive floor is invalid');
  if (head < floor - 1) invalid('M3 migration source head is behind its archive floor');
  if (state.legacyEventsUnavailable !== floor - 1) {
    invalid('M3 migration source unavailable-history count does not match its floor');
  }
  const expectedCount = head - floor + 1;
  if (eventsInput.length !== expectedCount) {
    invalid(`M3 migration source history has ${eventsInput.length} events but the range `
      + `${floor}..${head} needs ${expectedCount}`);
  }
  const events: AnyWorldEvent[] = [];
  let previousMonth = -1;
  for (let index = 0; index < eventsInput.length; index += 1) {
    const expectedSequence = floor + index;
    const parsed = m3ArchiveEventSchema.safeParse(eventsInput[index]);
    if (!parsed.success) invalid(`M3 migration source event at sequence ${expectedSequence} is invalid`);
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
  const causalProblems = validateArchiveCausalRefs(
    [],
    events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    invalid(`M3 migration source history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state as unknown as Parameters<typeof validateObjectiveProjectionRefs>[0],
    events as unknown as Parameters<typeof validateObjectiveProjectionRefs>[1],
    state.migrationSource === undefined ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    invalid(`M3 migration source history does not match its state: ${projectionProblems.join('; ')}`);
  }
  return { state, events };
}

function buildUpgradeMarker(input: {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly sourceWorldId: string;
  readonly sourceEngineVersion: '0.5.0' | '0.6.0';
  readonly sourceSchemaVersion: 5 | 6;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHistoryDigest: string;
  readonly targetOrigin: 'new' | `migrated:${string}`;
  readonly targetContentHash: string;
  readonly migrationId: string;
}): M5WorldUpgradedEvent {
  return m5ArchiveEventSchema.parse({
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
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
      sourceEngineVersion: input.sourceEngineVersion,
      sourceSchemaVersion: input.sourceSchemaVersion,
      sourceArchiveFloorSequence: input.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: input.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: input.sourceHistoryDigest,
      targetEngineVersion: M5_ENGINE_VERSION,
      targetSchemaVersion: M5_SCHEMA_VERSION,
      targetOrigin: input.targetOrigin,
      targetContentVersion: M5_ARCHIVE_CONTENT_VERSION,
      targetContentHash: input.targetContentHash,
      migrationId: input.migrationId,
    },
  }) as M5WorldUpgradedEvent;
}

function isCountedEventFormat(event: M5ArchiveEvent): boolean {
  const candidate = event as { readonly eventFormatVersion?: number };
  return candidate.eventFormatVersion === 3
    || candidate.eventFormatVersion === 4
    || candidate.eventFormatVersion === 5;
}

function currentMonthCounters(events: readonly M5ArchiveEvent[]): {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M5BudgetClass, number>;
} {
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M5_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M5BudgetClass, number>;
  let birthCount = 0;
  let combatEncounterCount = 0;
  for (const event of events) {
    if (event.type === 'character_born') birthCount += 1;
    if (event.type === 'combat_encounter_started') combatEncounterCount += 1;
    if (isCountedEventFormat(event) && 'commandExecutionId' in event
      && typeof event.commandExecutionId === 'string') {
      executionIds.add(event.commandExecutionId);
    }
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string' && M5_EVENT_BUDGET_CLASSES.includes(budgetClass as M5BudgetClass)) {
      budgetCounts[budgetClass as M5BudgetClass] += 1;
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

function finalizeMigration(input: {
  readonly registry: ContentRegistry;
  readonly sourceWorldId: string;
  readonly sourceEngineVersion: '0.5.0' | '0.6.0';
  readonly sourceSchemaVersion: 5 | 6;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHeadSequence: number;
  readonly sourceMonthIndex: number;
  readonly sourceSeed: string;
  readonly sourceEvents: readonly M5ArchiveEvent[];
  readonly baseState: Record<string, unknown>;
}): M5MigrationResult {
  const { registry, sourceEvents } = input;
  const content = registry.manifest();
  const sourceHistoryDigest = computeM5SourceHistoryDigest(
    input.sourceArchiveFloorSequence,
    input.sourceLegacyEventsUnavailable,
    sourceEvents,
  );
  const migrationId = computeM5MigrationId(
    input.sourceWorldId,
    input.sourceArchiveFloorSequence,
    input.sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    content.hash,
  );
  const origin = `migrated:${migrationId}` as const;
  const worldId = deriveStableId('world', canonicalJson([
    M5_ENGINE_VERSION,
    M5_SCHEMA_VERSION,
    content.hash,
    input.sourceSeed,
    origin,
  ]));
  const controllerId = deriveStableId('player', `${M5_ENGINE_VERSION}|${worldId}|controller|${input.sourceSeed}`);
  const markerSequence = input.sourceHeadSequence + 1;
  const marker = buildUpgradeMarker({
    sequence: markerSequence,
    monthIndex: input.sourceMonthIndex,
    sourceWorldId: input.sourceWorldId,
    sourceEngineVersion: input.sourceEngineVersion,
    sourceSchemaVersion: input.sourceSchemaVersion,
    sourceArchiveFloorSequence: input.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: input.sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    targetOrigin: origin,
    targetContentHash: content.hash,
    migrationId,
  });
  const fullHistory = [...sourceEvents, marker] as M5ArchiveEvent[];
  const retained = fullHistory.slice(-M5_MAX_EVENTS);
  const fullCurrentMonth = fullHistory.filter((event) => event.monthIndex === input.sourceMonthIndex);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === input.sourceMonthIndex);
  if (fullCurrentMonth.length > M5_MONTH_EVENT_CAP) {
    invalid(`M5 migration would exceed the ${M5_MONTH_EVENT_CAP} event current-month window`);
  }
  if (retainedCurrentMonth.length !== fullCurrentMonth.length) {
    invalid('M5 migration retained window would not cover the complete current month');
  }
  const counters = currentMonthCounters(fullCurrentMonth);
  const baseDiagnostics = isRecord(input.baseState.diagnostics) ? input.baseState.diagnostics : {};
  const candidate = {
    ...input.baseState,
    schemaVersion: M5_SCHEMA_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    worldId,
    controllerId,
    seed: input.sourceSeed,
    content,
    origin,
    events: retained,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: input.sourceArchiveFloorSequence,
    legacyEventsUnavailable: input.sourceLegacyEventsUnavailable,
    diagnostics: {
      ...baseDiagnostics,
      eventsDropped: markerSequence - retained.length,
    },
    currentMonthEventCount: counters.eventCount,
    currentMonthBirthCount: counters.birthCount,
    currentMonthCommandExecutionIds: counters.commandExecutionIds,
    currentMonthCombatEncounterCount: counters.combatEncounterCount,
    sandbox: { ...M5_DEFAULT_SANDBOX_SETTINGS },
  };
  const parsed = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(candidate);
  if (!parsed.success) {
    invalid(`M5 migration produced an invalid schema-7 world: ${schemaDetail(parsed.error)}`);
  }
  const state = parsed.data;
  const history = createM5PortableHistoryV4({
    formatVersion: M5_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: input.sourceWorldId,
    sourceArchiveFloorSequence: input.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: input.sourceLegacyEventsUnavailable,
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
  const header = createM5DurableHeaderV4({
    worldId: state.worldId,
    formatVersion: M5_DURABLE_HEADER_FORMAT_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    schemaVersion: M5_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M5DurableHeaderV4['origin'],
    contentVersion: M5_ARCHIVE_CONTENT_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: input.sourceWorldId,
    sourceArchiveFloorSequence: input.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: input.sourceLegacyEventsUnavailable,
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
    currentMonthBudgetCounts: counters.budgetCounts,
  });
  const validatedHistory = validateM5PortableHistoryV4(history, { header });
  validateM5ArchiveState(state, validatedHistory, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID }, header);
  return {
    state,
    history,
    header,
    marker,
    migrationId,
    sourceHistoryDigest,
    sourceWorldId: input.sourceWorldId,
  };
}

/**
 * Deterministic M4 schema-6 to M5 schema-7 migration. The frozen M4 validator
 * checks the source with its original bounds; source events are copied
 * unchanged and exactly one v5 `world_upgraded` marker is appended.
 */
export function migrateM4WorldToM5(
  stateInput: M4WorldState,
  eventsInput: readonly M4ArchiveEvent[],
  options: MigrateM5Options = {},
): M5MigrationResult {
  const registry = options.registry ?? createM5ContentRegistry();
  const { state: source, events } = normalizeM4Source(stateInput, eventsInput);
  requireCompatibleSourceContent(source, registry);
  const characters = source.characters.map((character) => ({
    ...structuredClone(character),
    bloodlineId: null,
    professionId: null,
  }));
  const clans = source.politics.clans.map((clan) => ({
    clanId: clan.clanId,
    leaderCharacterId: initialClanLeader(clan.clanId, characters, source.politics.clanMemberships),
  }));
  const baseState = {
    ...(structuredClone(source) as unknown as Record<string, unknown>),
    characters,
    politics: {
      ...structuredClone(source.politics),
      clans,
    },
    healthByCharacterId: structuredClone(source.healthByCharacterId),
  };
  return finalizeMigration({
    registry,
    sourceWorldId: source.worldId,
    sourceEngineVersion: '0.6.0',
    sourceSchemaVersion: 6,
    sourceArchiveFloorSequence: source.archiveFloorSequence,
    sourceLegacyEventsUnavailable: source.legacyEventsUnavailable,
    sourceHeadSequence: source.eventSequence,
    sourceMonthIndex: source.clock.monthIndex,
    sourceSeed: source.seed,
    sourceEvents: events as unknown as M5ArchiveEvent[],
    baseState,
  });
}

/**
 * Deterministic direct M3 schema-5 to M5 schema-7 migration. The source is
 * validated by the frozen M3 validator; health is initialized from the M3
 * status and clan leaders come from lowest-stable-ID living active members.
 */
export function migrateM3WorldToM5(
  stateInput: M3WorldState,
  eventsInput: readonly AnyWorldEvent[],
  options: MigrateM5Options = {},
): M5MigrationResult {
  const registry = options.registry ?? createM5ContentRegistry();
  const { state: source, events } = normalizeM3Source(stateInput, eventsInput);
  requireCompatibleSourceContent(source, registry);
  const characters = source.characters.map((character) => ({
    ...structuredClone(character),
    bloodlineId: null,
    professionId: null,
  }));
  const clans = source.politics.clans.map((clan) => ({
    clanId: clan.clanId,
    leaderCharacterId: initialClanLeader(clan.clanId, characters, source.politics.clanMemberships),
  }));
  const baseState = {
    ...(structuredClone(source) as unknown as Record<string, unknown>),
    characters,
    healthByCharacterId: initialHealth(characters),
    politics: {
      ...structuredClone(source.politics),
      clans,
    },
  };
  return finalizeMigration({
    registry,
    sourceWorldId: source.worldId,
    sourceEngineVersion: '0.5.0',
    sourceSchemaVersion: 5,
    sourceArchiveFloorSequence: source.archiveFloorSequence,
    sourceLegacyEventsUnavailable: source.legacyEventsUnavailable,
    sourceHeadSequence: source.eventSequence,
    sourceMonthIndex: source.clock.monthIndex,
    sourceSeed: source.seed,
    sourceEvents: events as unknown as M5ArchiveEvent[],
    baseState,
  });
}

/**
 * Builds a milestone registry from the target registry's own packs, dropping
 * packs introduced after that milestone. Extra source packs supplied through a
 * custom target registry stay available to every frozen migration step.
 */
function milestoneRegistry(target: ContentRegistry, excludedPackIds: readonly string[]): ContentRegistry {
  const definitions = target.definitions();
  const packs = target.manifest().packs
    .filter((pack) => !excludedPackIds.includes(pack.id))
    .map((pack) => ({
      id: pack.id,
      version: pack.version,
      definitions: definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
    }));
  return new ContentRegistry(packs);
}

/** M2->M3->M4->M5 chain using the frozen intermediate migrations. */
export function migrateM2SourceToM5(
  snapshot: M2SourceSnapshot,
  options: MigrateM5Options = {},
): M5MigrationResult {
  const registry = options.registry ?? createM5ContentRegistry();
  const m3Registry = milestoneRegistry(registry, [M4_CONTENT_PACK_ID, M5_CONTENT_PACK_ID]);
  const m4Registry = milestoneRegistry(registry, [M5_CONTENT_PACK_ID]);
  const m3Migration = migrateM2SourceToM3(snapshot, m3Registry);
  const m4Migration = migrateM3WorldToM4(m3Migration.state, m3Migration.history, { registry: m4Registry });
  return migrateM4WorldToM5(m4Migration.state, m4Migration.history.events, { registry });
}

/** M1->M2->M3->M4->M5 chain using the frozen M1 validator and conversion. */
export function migrateM1ArchiveToM5(archiveInput: unknown, options: MigrateM5Options = {}): M5MigrationResult {
  const archive = validateM1Archive(archiveInput);
  const legacy = migrateM1ArchiveToM2(archive);
  const snapshot = normalizeM2Source(legacy.state, legacy.archiveEvents);
  return migrateM2SourceToM5(snapshot, options);
}

/** M0->M2->M3->M4->M5 chain using the frozen M0 validator and direct converter. */
export function migrateM0ArchiveToM5(archiveInput: unknown, options: MigrateM5Options = {}): M5MigrationResult {
  const archive = validateM0Archive(archiveInput);
  const legacy = migrateM0ArchiveToM2(archive);
  const snapshot = normalizeM2Source(legacy.state, legacy.archiveEvents);
  return migrateM2SourceToM5(snapshot, options);
}
