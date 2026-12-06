import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import {
  createM4WorldStateSchema,
} from '../../src/simulation/core/m4State';
import {
  M4_ENGINE_VERSION,
  M4_EVENT_BUDGET_CLASSES,
  M4_MAX_EVENTS,
  M4_SCHEMA_VERSION,
  type M4ArchiveEvent,
  type M4BudgetClass,
} from '../../src/simulation/core/m4Types';
import {
  M4_CONTENT_PACK,
  createM4Registry,
  m4Content,
} from '../../src/simulation/core/m4Content';
import {
  createCoreRegistry,
  createM3MapRegistry,
  type ContentPack,
  type ContentRegistry,
} from '../../src/simulation/core/registry';
import { createM3World, createWorld } from '../../src/simulation/core/state';
import {
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  type AnyWorldEvent,
  type M3WorldState,
} from '../../src/simulation/core/types';
import { MAX_ARCHIVE_BYTES } from '../../src/persistence/archive';
import {
  M4_CONTENT_VERSION as M4_ARCHIVE_CONTENT_VERSION,
  M4_DURABLE_HEADER_FORMAT_VERSION,
  M4_PORTABLE_HISTORY_FORMAT_VERSION,
  computeM4MigrationId,
  computeM4SourceHistoryDigest,
  createM4PortableArchive,
  parseM4PortableArchive,
  serializeM4PortableArchive,
  validateM4ArchiveState,
  validateM4DurableHeaderV3,
  validateM4PortableHistoryV3,
} from '../../src/persistence/m4Archive';
import { migrateM2SourceToM3 } from '../../src/persistence/m3Migration';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import {
  createM4World,
  migrateM3WorldToM4,
  type M3ToM4Migration,
} from '../../src/persistence/m4Migration';

function officeProvinceById(registry: ContentRegistry): Record<string, string> {
  const content = m4Content(registry);
  return Object.fromEntries(registry.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`M4 content is missing an office province for ${office.officeId}`);
    return [office.officeId, provinceId];
  }));
}

function m4Schema(registry: ContentRegistry) {
  return createM4WorldStateSchema(officeProvinceById(registry));
}

function sourceWorld(seed: string): { readonly registry: ContentRegistry; readonly state: M3WorldState } {
  const registry = createM3MapRegistry();
  return { registry, state: createM3World({ seed, registry }) };
}

function fullEvents(state: M3WorldState, events: readonly AnyWorldEvent[]): AnyWorldEvent[] {
  expect(events).toHaveLength(state.eventSequence - state.archiveFloorSequence + 1);
  return [...events];
}

function budgetCounts(events: readonly M4ArchiveEvent[], monthIndex: number): Record<M4BudgetClass, number> {
  const counts = Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<M4BudgetClass, number>;
  for (const event of events) {
    if (event.monthIndex !== monthIndex || !('budgetClass' in event)) continue;
    counts[event.budgetClass as M4BudgetClass] += 1;
  }
  return counts;
}

/**
 * Drops a consumed prefix and declares the matching unavailable-history gap,
 * the shape a compacted M3 archive presents to migration.
 */
function floorGappedSource(state: M3WorldState, floor: number): { readonly state: M3WorldState; readonly events: AnyWorldEvent[] } {
  const events = state.events.slice(floor - 1);
  const candidate = structuredClone(state) as M3WorldState;
  candidate.archiveFloorSequence = floor;
  candidate.legacyEventsUnavailable = floor - 1;
  candidate.contractFactsStartSequence = Math.max(candidate.contractFactsStartSequence, floor);
  candidate.events = events as M3WorldState['events'];
  candidate.diagnostics.eventsDropped = candidate.eventSequence - events.length;
  candidate.currentMonthEventCount = events.filter(
    (event) => event.monthIndex === candidate.clock.monthIndex,
  ).length;
  if (floor > 1) {
    candidate.origin = `migrated:${'ab'.repeat(32)}`;
    candidate.worldId = deriveStableId('world', canonicalJson([
      M3_ENGINE_VERSION,
      M3_SCHEMA_VERSION,
      candidate.content.hash,
      candidate.seed,
      candidate.origin,
    ])) as M3WorldState['worldId'];
    candidate.controllerId = deriveStableId(
      'player',
      `${M3_ENGINE_VERSION}|${candidate.worldId}|controller|${candidate.seed}`,
    ) as M3WorldState['controllerId'];
  }
  return { state: m3WorldStateSchema.parse(candidate), events };
}

function deceasedSource(state: M3WorldState): M3WorldState {
  const candidate = structuredClone(state) as M3WorldState;
  const victim = candidate.characters[0]!;
  victim.status = 'deceased';
  victim.deathMonthIndex = candidate.clock.monthIndex;
  victim.deathCause = 'age';
  victim.goalIds = [];
  victim.activeActivityId = null;
  victim.recentDecisionIds = [];
  victim.lastDecision = null;
  candidate.goals = candidate.goals.filter((goal) => goal.actorId !== victim.characterId);
  candidate.activities = candidate.activities.filter((activity) => activity.actorId !== victim.characterId);
  if (candidate.politics.controlledCharacterId === victim.characterId) {
    candidate.politics.controlledCharacterId = null;
  }
  for (const office of candidate.politics.offices) {
    if (office.holderId === victim.characterId) office.holderId = null;
  }
  return m3WorldStateSchema.parse(candidate);
}

function modifiedContentPack(): ContentPack {
  return {
    ...M4_CONTENT_PACK,
    definitions: M4_CONTENT_PACK.definitions.map((entry) => (
      entry.kind === 'm4_technique' && entry.id === 'shinobi-m4:technique-basic-strike'
        ? { ...entry, data: { ...(entry.data as Record<string, unknown>), energyCost: 51 } }
        : entry
    )),
  } as ContentPack;
}

/**
 * Builds a valid M3 descent whose history exceeds the M4 window while staying
 * within the frozen per-month and per-command event budgets.
 */
function longHistorySource(state: M3WorldState): { readonly state: M3WorldState; readonly events: AnyWorldEvent[] } {
  const childId = state.characters[0]!.characterId;
  const history: AnyWorldEvent[] = [...state.events];
  let sequence = state.eventSequence;
  const paddingByMonth = new Map<number, number>();
  const appendPad = (monthIndex: number): void => {
    const paddingIndex = paddingByMonth.get(monthIndex) ?? 0;
    paddingByMonth.set(monthIndex, paddingIndex + 1);
    sequence += 1;
    history.push(m3ArchiveEventSchema.parse({
      eventFormatVersion: 3,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: [{ kind: 'character', id: childId }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'public_command',
      commandExecutionId: `cmd-padding-${monthIndex}-${Math.floor(paddingIndex / 5)}`,
      type: 'parentage_established',
      payload: { childCharacterId: childId, biologicalParentIds: [], socialParentIds: [] },
    }));
  };
  const appendAdvance = (monthIndex: number): void => {
    sequence += 1;
    history.push(m3ArchiveEventSchema.parse({
      eventFormatVersion: 3,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'inherited_pipeline',
      commandExecutionId: `cmd-advance-${monthIndex}`,
      type: 'month_advanced',
      payload: { year: 1, month: monthIndex + 1, pulse: monthIndex },
    }));
  };
  while (history.filter((event) => event.monthIndex === 0).length < 320) appendPad(0);
  const monthTargets = [316, 316, 316, 33];
  for (const [offset, targetCount] of monthTargets.entries()) {
    const monthIndex = offset + 1;
    appendAdvance(monthIndex);
    while (history.filter((event) => event.monthIndex === monthIndex).length < targetCount) appendPad(monthIndex);
  }

  const candidate = structuredClone(state) as M3WorldState;
  candidate.clock.monthIndex = 4;
  candidate.tickCount = 4;
  for (const character of candidate.characters) {
    character.ageMonths = candidate.clock.monthIndex - character.birthMonthIndex;
  }
  const retained = history.slice(-1_000);
  candidate.eventSequence = history.length;
  candidate.events = retained as M3WorldState['events'];
  const monthEvents = retained.filter((event) => event.monthIndex === candidate.clock.monthIndex);
  candidate.currentMonthEventCount = monthEvents.length;
  candidate.currentMonthBirthCount = 0;
  candidate.currentMonthCommandExecutionIds = [...new Set(monthEvents.flatMap((event) =>
    'commandExecutionId' in event && typeof event.commandExecutionId === 'string'
      ? [event.commandExecutionId]
      : []))].sort(compareStableIds);
  candidate.diagnostics.eventsDropped = history.length - retained.length;
  candidate.economy.ledger = [];
  candidate.economy.ledgerCheckpoint = {
    throughMonthIndex: candidate.clock.monthIndex - 2,
    throughSequence: candidate.economy.ledgerSequence,
    balancesByAccountId: Object.fromEntries(candidate.economy.accounts.map((account) => [account.accountId, account.balance])),
  };
  return { state: m3WorldStateSchema.parse(candidate), events: history };
}

function expectValidMigration(migration: M3ToM4Migration, targetRegistry: ContentRegistry): void {
  const options = { officeProvinceById: officeProvinceById(targetRegistry) };
  const schema = createM4WorldStateSchema(options.officeProvinceById);
  const parsedState = schema.parse(migration.state);
  const header = validateM4DurableHeaderV3(migration.header);
  const history = validateM4PortableHistoryV3(migration.history, { header });
  const validated = validateM4ArchiveState(parsedState, history, options, header);
  expect(validated.worldId).toBe(migration.state.worldId);
  expect(validated.worldUpgradedSequence).toBe(history.worldUpgradedSequence);
}

describe('M4 world creation and M3 to M4 migration', () => {
  it('[M4-PER-01] creates only schema 6 with origin new and bootstrap-derived source identity', () => {
    const seed = 'm4-fresh-world';
    const registry = createM4Registry();
    const state = createM4World({ seed, registry });
    const bootstrap = createM3World({ seed, registry });
    const parsed = m4Schema(registry).parse(state);

    expect(parsed.schemaVersion).toBe(M4_SCHEMA_VERSION);
    expect(parsed.engineVersion).toBe(M4_ENGINE_VERSION);
    expect(parsed.origin).toBe('new');
    expect(parsed.worldId).toBe(deriveStableId('world', canonicalJson([
      M4_ENGINE_VERSION,
      M4_SCHEMA_VERSION,
      registry.manifest().hash,
      seed,
      'new',
    ])));
    expect(parsed.content.hash).toBe(registry.manifest().hash);
    expect(parsed.content.packs.some((pack) => pack.id === 'shinobi-m4')).toBe(true);

    const marker = parsed.events.at(-1)!;
    expect(marker.type).toBe('world_upgraded');
    expect(marker.sequence).toBe(parsed.worldUpgradedSequence);
    expect(marker.sequence).toBe(bootstrap.eventSequence + 1);
    if (marker.type !== 'world_upgraded') throw new Error('expected marker');
    expect(marker.payload.sourceWorldId).toBe(bootstrap.worldId);
    expect(marker.payload.sourceArchiveFloorSequence).toBe(bootstrap.archiveFloorSequence);
    expect(marker.payload.sourceLegacyEventsUnavailable).toBe(bootstrap.legacyEventsUnavailable);
    expect(marker.payload.sourceHistoryDigest).toBe(computeM4SourceHistoryDigest(
      bootstrap.archiveFloorSequence,
      bootstrap.legacyEventsUnavailable,
      bootstrap.events,
    ));
    expect(marker.payload.migrationId).toBe(computeM4MigrationId(
      bootstrap.worldId,
      bootstrap.archiveFloorSequence,
      bootstrap.legacyEventsUnavailable,
      marker.payload.sourceHistoryDigest,
      registry.manifest().hash,
    ));
    expect(marker.payload.targetOrigin).toBe('new');
    expect(marker.payload.targetContentHash).toBe(registry.manifest().hash);
    expect(hashCanonical(parsed.events.slice(0, bootstrap.events.length))).toBe(hashCanonical(bootstrap.events));
    expect(parsed.events.filter((event) => event.type === 'world_upgraded')).toHaveLength(1);
    for (const character of parsed.characters) {
      const health = parsed.healthByCharacterId[character.characterId]!;
      expect(health.characterId).toBe(character.characterId);
      expect(health.vitality).toBe(character.status === 'living' ? 1_000 : 0);
      expect(health.energy).toBe(character.status === 'living' ? 1_000 : 0);
      expect(health.injuries).toEqual([]);
      expect(health.captivity).toBeNull();
      expect(health.lastEscapeAttemptMonthIndex).toBeNull();
      expect(health.lastCaptivityExitMonthIndex).toBeNull();
    }
  });

  it('[M4-PER-01] creates deterministic fresh worlds while content changes alter identity', () => {
    const registry = createM4Registry();
    const first = createM4World({ seed: 'm4-fresh-deterministic', registry });
    const second = createM4World({ seed: 'm4-fresh-deterministic', registry });
    expect(hashCanonical(first)).toBe(hashCanonical(second));

    const changedRegistry = createM4Registry(undefined, modifiedContentPack());
    const changed = createM4World({ seed: 'm4-fresh-deterministic', registry: changedRegistry });
    expect(changedRegistry.manifest().hash).not.toBe(registry.manifest().hash);
    expect(changed.worldId).not.toBe(first.worldId);
    expect(changed.content.hash).toBe(changedRegistry.manifest().hash);

    const m3PackHash = createM3MapRegistry().manifest().packs.find((pack) => pack.id === 'shinobi-m3')!.hash;
    expect(registry.manifest().packs.find((pack) => pack.id === 'shinobi-m3')!.hash).toBe(m3PackHash);
  });

  it('[M4-PER-01] migrates a valid M3 world preserving source events, entity IDs and boundary', () => {
    const { state: source, registry: sourceRegistry } = sourceWorld('m4-migrate-source');
    const targetRegistry = createM4Registry();
    const migration = migrateM3WorldToM4(source, source.events, { registry: targetRegistry });
    expectValidMigration(migration, targetRegistry);

    const { state, history, marker, header } = migration;
    expect(state.schemaVersion).toBe(M4_SCHEMA_VERSION);
    expect(state.engineVersion).toBe(M4_ENGINE_VERSION);
    expect(state.worldId).not.toBe(source.worldId);
    expect(state.content.hash).toBe(targetRegistry.manifest().hash);
    expect(state.characters.map((character) => character.characterId))
      .toEqual(source.characters.map((character) => character.characterId));
    expect(state.archiveFloorSequence).toBe(source.archiveFloorSequence);
    expect(state.legacyEventsUnavailable).toBe(source.legacyEventsUnavailable);
    expect(state.contractFactsStartSequence).toBe(source.contractFactsStartSequence);
    expect(state.rng).toEqual(source.rng);
    expect(source.content.hash).toBe(sourceRegistry.manifest().hash);

    expect(history.events).toHaveLength(source.eventSequence + 1);
    expect(hashCanonical(history.events.slice(0, source.events.length))).toBe(hashCanonical(source.events));
    expect(JSON.parse(canonicalJson(history.events.slice(0, source.events.length))))
      .toEqual(JSON.parse(canonicalJson(source.events)));

    const migrationId = computeM4MigrationId(
      source.worldId,
      source.archiveFloorSequence,
      source.legacyEventsUnavailable,
      computeM4SourceHistoryDigest(source.archiveFloorSequence, source.legacyEventsUnavailable, source.events),
      targetRegistry.manifest().hash,
    );
    expect(marker.payload.migrationId).toBe(migrationId);
    expect(state.origin).toBe(`migrated:${migrationId}`);
    expect(header.origin).toBe(state.origin);
    expect(state.worldId).toBe(deriveStableId('world', canonicalJson([
      M4_ENGINE_VERSION,
      M4_SCHEMA_VERSION,
      targetRegistry.manifest().hash,
      source.seed,
      state.origin,
    ])));
  });

  it('[M4-PER-01] initializes living and deceased health with the frozen values', () => {
    const { state: base } = sourceWorld('m4-health-migration');
    const source = deceasedSource(base);
    const targetRegistry = createM4Registry();
    const migration = migrateM3WorldToM4(source, source.events, { registry: targetRegistry });
    expectValidMigration(migration, targetRegistry);

    const deceased = source.characters.find((character) => character.status === 'deceased')!;
    const deceasedHealth = migration.state.healthByCharacterId[deceased.characterId]!;
    expect(deceasedHealth).toEqual({
      characterId: deceased.characterId,
      vitality: 0,
      energy: 0,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    });
    for (const character of source.characters.filter((candidate) => candidate.status === 'living')) {
      const health = migration.state.healthByCharacterId[character.characterId]!;
      expect(health).toEqual({
        characterId: character.characterId,
        vitality: 1_000,
        energy: 1_000,
        injuries: [],
        captivity: null,
        lastEscapeAttemptMonthIndex: null,
        lastCaptivityExitMonthIndex: null,
      });
    }
    expect(Object.keys(migration.state.healthByCharacterId)).toHaveLength(source.characters.length);
  });

  it('[M4-PER-01] derives a floor-aware digest and identity from the available range only', () => {
    const { state: fullState } = sourceWorld('m4-floor-aware');
    const floor = 3;
    const { state: source, events } = floorGappedSource(fullState, floor);
    const targetRegistry = createM4Registry();
    const migration = migrateM3WorldToM4(source, events, { registry: targetRegistry });
    expectValidMigration(migration, targetRegistry);

    const digest = computeM4SourceHistoryDigest(floor, floor - 1, events);
    expect(migration.marker.payload.sourceArchiveFloorSequence).toBe(floor);
    expect(migration.marker.payload.sourceLegacyEventsUnavailable).toBe(floor - 1);
    expect(migration.marker.payload.sourceHistoryDigest).toBe(digest);
    expect(migration.marker.payload.sourceHistoryDigest).not.toBe(computeM4SourceHistoryDigest(
      fullState.archiveFloorSequence,
      fullState.legacyEventsUnavailable,
      fullState.events,
    ));
    expect(migration.state.archiveFloorSequence).toBe(floor);
    expect(migration.state.legacyEventsUnavailable).toBe(floor - 1);
    expect(migration.state.contractFactsStartSequence).toBe(source.contractFactsStartSequence);
    expect(migration.header.sourceArchiveFloorSequence).toBe(floor);
    expect(migration.header.sourceHistoryDigest).toBe(digest);
  });

  it('[M4-PER-01] appends exactly one first-v4 marker at head plus one', () => {
    const { state: source } = sourceWorld('m4-marker');
    const targetRegistry = createM4Registry();
    const migration = migrateM3WorldToM4(source, source.events, { registry: targetRegistry });
    const markerSequence = source.eventSequence + 1;
    const markers = migration.history.events.filter((event) => event.type === 'world_upgraded');

    expect(markers).toHaveLength(1);
    expect(migration.history.events.at(-1)!.sequence).toBe(markerSequence);
    expect(migration.state.worldUpgradedSequence).toBe(markerSequence);
    expect(migration.header.worldUpgradedSequence).toBe(markerSequence);
    expect(migration.history.worldUpgradedEventId).toBe(migration.history.events.at(-1)!.id);
    expect(migration.marker.id).toBe(migration.history.events.at(-1)!.id);
    for (const event of migration.history.events) {
      const isV4 = 'eventFormatVersion' in event && event.eventFormatVersion === 4;
      expect(isV4).toBe(event.sequence >= markerSequence);
    }
    expect(migration.history.events.every((event, index) =>
      event.sequence === source.archiveFloorSequence + index)).toBe(true);
  });

  it('[M4-PER-01] rejects invalid state, malformed history and incompatible content atomically', () => {
    const { state: source } = sourceWorld('m4-rejections');
    const targetRegistry = createM4Registry();
    const validEvents = [...source.events];
    const sourceSnapshot = canonicalJson(source);
    const historySnapshot = canonicalJson(validEvents);

    const expectRejected = (state: M3WorldState, events: readonly AnyWorldEvent[], registry = targetRegistry) => {
      expect(() => migrateM3WorldToM4(state, events, { registry })).toThrow();
      expect(canonicalJson(source)).toBe(sourceSnapshot);
      expect(canonicalJson(validEvents)).toBe(historySnapshot);
    };

    expectRejected({ ...source, tickCount: source.tickCount + 5 }, validEvents);
    expectRejected({ ...source, schemaVersion: 4 as unknown as 5 }, validEvents);
    expectRejected(source, validEvents.slice(0, -1));
    expectRejected(source, [...validEvents.slice(0, 2), ...validEvents.slice(3)]);
    expectRejected(source, validEvents.map((event, index) =>
      index === 1 ? { ...event, id: formatSequenceId('evt', 99) } : event) as AnyWorldEvent[]);
    expectRejected(source, validEvents.map((event, index) =>
      index === validEvents.length - 1 ? { ...event, monthIndex: 9 } : event) as AnyWorldEvent[]);
    expectRejected(source, validEvents.map((event, index) =>
      index === 0 ? { ...event, sequence: 7 } : event) as AnyWorldEvent[]);
    expectRejected(source, validEvents, createCoreRegistry());
  });

  it('[M4-PER-01] never mutates the source and is deterministic for identical inputs', () => {
    const { state: source } = sourceWorld('m4-immutable');
    const events = fullEvents(source, source.events);
    const stateSnapshot = canonicalJson(source);
    const eventsSnapshot = canonicalJson(events);
    const targetRegistry = createM4Registry();

    const first = migrateM3WorldToM4(source, events, { registry: targetRegistry });
    const second = migrateM3WorldToM4(source, events, { registry: targetRegistry });

    expect(canonicalJson(source)).toBe(stateSnapshot);
    expect(canonicalJson(events)).toBe(eventsSnapshot);
    expect(hashCanonical(first.state)).toBe(hashCanonical(second.state));
    expect(first.history.checksum).toBe(second.history.checksum);
    expect(first.header.checksum).toBe(second.header.checksum);
    expect(first.state.worldId).toBe(second.state.worldId);
  });

  it('[M4-PER-01] retains the 1,200-event M4 window when full history is longer', () => {
    const { state: base } = sourceWorld('m4-long-history');
    const { state: source, events } = longHistorySource(base);
    const targetRegistry = createM4Registry();
    const migration = migrateM3WorldToM4(source, events, { registry: targetRegistry });
    expectValidMigration(migration, targetRegistry);

    expect(source.events).toHaveLength(1_000);
    expect(migration.history.events).toHaveLength(events.length + 1);
    expect(migration.state.events).toHaveLength(M4_MAX_EVENTS);
    expect(migration.state.eventSequence).toBe(events.length + 1);
    expect(migration.state.diagnostics.eventsDropped).toBe(events.length + 1 - M4_MAX_EVENTS);
    expect(migration.state.currentMonthEventCount).toBe(
      migration.history.events.filter((event) => event.monthIndex === source.clock.monthIndex).length,
    );
    expect(migration.state.worldUpgradedSequence).toBe(events.length + 1);
    expect(migration.state.events.at(-1)!.type).toBe('world_upgraded');
  });

  it('[M4-PER-01] builds header/history3 and a portable archive that survives round trip', () => {
    const { state: source } = sourceWorld('m4-portable');
    const targetRegistry = createM4Registry();
    const migration = migrateM3WorldToM4(source, source.events, { registry: targetRegistry });
    const options = { officeProvinceById: officeProvinceById(targetRegistry) };

    expect(migration.history.formatVersion).toBe(M4_PORTABLE_HISTORY_FORMAT_VERSION);
    expect(migration.header.formatVersion).toBe(M4_DURABLE_HEADER_FORMAT_VERSION);
    expect(migration.header.contentVersion).toBe(M4_ARCHIVE_CONTENT_VERSION);
    expect(migration.header.contentHash).toBe(targetRegistry.manifest().hash);
    expect(migration.header.currentMonthBudgetCounts).toEqual(
      budgetCounts(migration.history.events, source.clock.monthIndex),
    );
    expect(migration.history.checksum).toBe(migration.history.checksum.toLowerCase());

    const archive = createM4PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, options);
    const serialized = serializeM4PortableArchive(archive);
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThan(MAX_ARCHIVE_BYTES);
    const parsed = parseM4PortableArchive(serialized, options);
    expect(parsed.state.worldId).toBe(migration.state.worldId);
    expect(parsed.history.checksum).toBe(migration.history.checksum);
    expect(hashCanonical(parsed.objectiveEvents)).toBe(hashCanonical(migration.history.events));
  });

  it('[M4-INT-01] migrates M2 through M3 to M4 preserving mixed-format history bytes', () => {
    const m3Registry = createM3MapRegistry();
    const m2World = createWorld({ seed: 'm4-m2-path', registry: m3Registry });
    const snapshot = normalizeM2Source(m2World, m2World.events);
    const m3Migration = migrateM2SourceToM3(snapshot, m3Registry);
    const targetRegistry = createM4Registry();

    const migration = migrateM3WorldToM4(m3Migration.state, m3Migration.history, { registry: targetRegistry });
    expectValidMigration(migration, targetRegistry);

    expect(migration.history.events.slice(0, m3Migration.history.length))
      .toEqual(m3Migration.history);
    expect(hashCanonical(migration.history.events.slice(0, m3Migration.history.length)))
      .toBe(hashCanonical(m3Migration.history));
    expect(migration.marker.payload.sourceWorldId).toBe(m3Migration.state.worldId);
    expect(migration.state.origin).toBe(`migrated:${migration.marker.payload.migrationId}`);
    expect(m3Migration.state.schemaVersion).toBe(5);
    expect(migration.state.schemaVersion).toBe(6);
  });

  it('[M4-INT-01] gives fresh and migrated targets distinct origins and world IDs', () => {
    const seed = 'm4-identity-collision';
    const targetRegistry = createM4Registry();
    const fresh = createM4World({ seed, registry: targetRegistry });
    const { state: source } = sourceWorld(seed);
    const migrated = migrateM3WorldToM4(source, source.events, { registry: targetRegistry });

    expect(fresh.origin).toBe('new');
    expect(migrated.state.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(fresh.worldId).not.toBe(migrated.state.worldId);
    expect(fresh.controllerId).not.toBe(migrated.state.controllerId);
    expect(fresh.seed).toBe(migrated.state.seed);
  });

  it('[M4-PER-01] changes migrated identity and content hash when target content changes', () => {
    const { state: source } = sourceWorld('m4-content-change');
    const baseRegistry = createM4Registry();
    const changedRegistry = createM4Registry(undefined, modifiedContentPack());
    const base = migrateM3WorldToM4(source, source.events, { registry: baseRegistry });
    const changed = migrateM3WorldToM4(source, source.events, { registry: changedRegistry });
    expectValidMigration(changed, changedRegistry);

    expect(changedRegistry.manifest().hash).not.toBe(baseRegistry.manifest().hash);
    expect(changed.state.content.hash).toBe(changedRegistry.manifest().hash);
    expect(changed.marker.payload.targetContentHash).toBe(changedRegistry.manifest().hash);
    expect(changed.state.origin).not.toBe(base.state.origin);
    expect(changed.state.worldId).not.toBe(base.state.worldId);
    expect(hashCanonical(changed.history.events.slice(0, source.events.length)))
      .toBe(hashCanonical(base.history.events.slice(0, source.events.length)));
  });

  it('[M4-PER-01] generates deterministic fresh worlds for arbitrary seeds', () => {
    const registry = createM4Registry();
    fc.assert(fc.property(
      fc.stringMatching(/^[a-z0-9-]{1,24}$/),
      (seed) => {
        const first = createM4World({ seed, registry });
        const second = createM4World({ seed, registry });
        expect(first.origin).toBe('new');
        expect(first.schemaVersion).toBe(M4_SCHEMA_VERSION);
        expect(hashCanonical(first)).toBe(hashCanonical(second));
        expect(first.events.at(-1)!.type).toBe('world_upgraded');
        expect(first.worldUpgradedSequence).toBe(first.events.at(-1)!.sequence);
      },
    ), { numRuns: 6 });
  });

  it('[M4-PER-01] generates floor-aware identities for arbitrary available ranges', () => {
    const { state: fullState } = sourceWorld('m4-generated-floors');
    const targetRegistry = createM4Registry();
    fc.assert(fc.property(
      fc.integer({ min: 1, max: fullState.events.length }),
      (floor) => {
        const { state, events } = floorGappedSource(fullState, floor);
        const migration = migrateM3WorldToM4(state, events, { registry: targetRegistry });
        expect(migration.marker.payload.sourceHistoryDigest).toBe(
          computeM4SourceHistoryDigest(floor, floor - 1, events),
        );
        expect(migration.header.sourceArchiveFloorSequence).toBe(floor);
        expect(migration.state.archiveFloorSequence).toBe(floor);
        expect(migration.state.legacyEventsUnavailable).toBe(floor - 1);
      },
    ), { numRuns: 8 });
  });
});
