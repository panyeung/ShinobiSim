import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { worldEventSchema, type AnyWorldEvent, type WorldEvent, type WorldState } from '../../src/simulation/core/types';
import {
  ArchiveError,
  createM3PortableArchive,
  createPortableArchive,
  parseM3PortableArchive,
  parsePortableArchive,
  serializeM3PortableArchive,
} from '../../src/persistence/archive';
import {
  assignMigrationOffices,
  migrateM2SourceToM3,
  missingInitializationCharacters,
} from '../../src/persistence/m3Migration';
import { normalizeM2Source, parseM2PortableSource } from '../../src/persistence/m3Source';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import { openSaveStore } from '../../src/persistence/store';
import { failObjectStoreWrites, readRawRecord } from './m1TestStoreHelpers';

function m2World(seed: string, months = 1) {
  const registry = createM3MapRegistry();
  const created = createWorld({ seed, registry });
  if (months === 0) return { registry, state: created };
  const advanced = executeCommand(created, {
    commandId: `${seed}-advance-${months}`,
    actorId: created.controllerId,
    expectedRevision: created.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  expect(advanced.result.status).toBe('applied');
  return { registry, state: advanced.state };
}

type MutableRecord = Record<string, unknown>;

function rewriteEventIdReferences(value: unknown, idMap: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return idMap.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => rewriteEventIdReferences(item, idMap));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value as MutableRecord).map(([key, item]) => [key, rewriteEventIdReferences(item, idMap)]),
    );
  }
  return value;
}

/**
 * Removes one `character_initialized` event and renumbers the remaining history
 * so the source stays contiguous. Every event-ID reference in the state and
 * history is rewritten to keep the crafted source internally consistent.
 */
function withoutInitializedEvent(
  state: WorldState,
  characterId: string,
): { state: WorldState; history: WorldEvent[] } {
  const victim = state.events.find(
    (event) => event.type === 'character_initialized' && event.payload.characterId === characterId,
  );
  if (!victim) throw new Error(`No initialization event for ${characterId}`);
  const kept = state.events.filter((event) => event.id !== victim.id);
  const idMap = new Map<string, string>();
  kept.forEach((event, index) => idMap.set(event.id, formatSequenceId('evt', index + 1)));
  const history = kept.map((event, index) => {
    const rewritten = rewriteEventIdReferences(event, idMap) as Record<string, unknown>;
    return { ...rewritten, id: formatSequenceId('evt', index + 1), sequence: index + 1 } as unknown as WorldEvent;
  });
  const rewrittenState = rewriteEventIdReferences(state, idMap) as WorldState;
  rewrittenState.events = history;
  rewrittenState.eventSequence = history.length;
  rewrittenState.archiveFloorSequence = 1;
  rewrittenState.legacyEventsUnavailable = 0;
  rewrittenState.diagnostics.eventsDropped = 0;
  return { state: rewrittenState, history };
}

/**
 * Adds deterministic living clones until the roster reaches `targetCount`.
 * Cloned goals are renamed and rebound so the crafted source stays a valid
 * schema-4 world without copying initialization history.
 */
function withClonedCharacters(state: WorldState, targetCount: number): WorldState {
  const clone = structuredClone(state);
  let index = 0;
  while (clone.characters.length < targetCount) {
    const source = clone.characters[index % 6]!;
    index += 1;
    const characterId = deriveStableId('character', `${state.worldId}|clone|${index}`) as typeof source.characterId;
    const goalIds = source.goalIds.map((goalId) => {
      const goal = clone.goals.find((candidate) => candidate.goalId === goalId)!;
      const nextGoalId = deriveStableId('goal', `${characterId}|${goalId}`) as typeof goal.goalId;
      clone.goals.push({ ...goal, goalId: nextGoalId, actorId: characterId });
      return nextGoalId;
    });
    clone.characters.push({ ...source, characterId, goalIds, activeActivityId: null });
  }
  return clone;
}

/**
 * Injects deterministic month-0 goal events before the current month so the
 * complete history exceeds the M3 rolling-window limit while the current-month
 * budget stays small.
 */
function withLongHistory(state: WorldState, fillerCount: number): { state: WorldState; history: WorldEvent[] } {
  const character = state.characters[0]!;
  const goal = state.goals.find((candidate) => candidate.actorId === character.characterId) ?? state.goals[0]!;
  const insertAt = state.events.findIndex((event) => event.monthIndex > 0);
  const at = insertAt === -1 ? state.events.length : insertAt;
  const fillers: WorldEvent[] = Array.from({ length: fillerCount }, (_, index) => ({
    eventFormatVersion: 1,
    id: `evt_f${index.toString(36).padStart(5, '0')}`,
    monthIndex: 0,
    sequence: index + 1,
    type: 'goal_selected',
    participants: [character.characterId],
    causalRefs: [],
    visibility: 'objective',
    payload: {
      characterId: character.characterId,
      goalId: goal.goalId,
      score: 0,
      reasonCodes: ['GOAL_PROGRESS'],
    },
  }) as unknown as WorldEvent);
  const combined = [...state.events.slice(0, at), ...fillers, ...state.events.slice(at)];
  const idMap = new Map<string, string>();
  combined.forEach((event, index) => idMap.set(event.id, formatSequenceId('evt', index + 1)));
  const history = combined.map((event, index) => ({
    ...(rewriteEventIdReferences(event, idMap) as Record<string, unknown>),
    id: formatSequenceId('evt', index + 1),
    sequence: index + 1,
  }) as unknown as WorldEvent);
  const rewrittenState = rewriteEventIdReferences(state, idMap) as WorldState;
  rewrittenState.events = history.slice(-1000);
  rewrittenState.eventSequence = history.length;
  rewrittenState.archiveFloorSequence = 1;
  rewrittenState.legacyEventsUnavailable = 0;
  rewrittenState.diagnostics.eventsDropped = history.length - rewrittenState.events.length;
  return { state: rewrittenState, history };
}

describe('M2 to M3 persistence migration', () => {
  it('[M3-PER-01] keeps valid migrated projections whose source events predate the retained floor', async () => {
    const { registry, state: base } = m2World('m3-migration-projection-floor');
    const markerIndex = base.events.findIndex(
      (event) => event.monthIndex === base.clock.monthIndex && event.type === 'month_advanced',
    );
    expect(markerIndex).toBeGreaterThan(0);

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: markerIndex - 1 }),
      fc.integer({ min: 0, max: base.characters.length - 1 }),
      async (eventIndex, ownerIndex) => {
        const source = structuredClone(base);
        const original = source.events[eventIndex]!;
        const owner = source.characters[ownerIndex]!;
        const other = source.characters[(ownerIndex + 1) % source.characters.length]!;
        const memoryEvent = worldEventSchema.parse({
          ...original,
          eventFormatVersion: 2,
          type: 'relationship_changed',
          participants: [owner.characterId, other.characterId],
          causalRefs: [],
          visibility: 'objective',
          payload: {
            fromId: owner.characterId,
            toId: other.characterId,
            before: { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
            after: { trust: 1, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
            causalEventIds: [],
          },
        });
        source.memories = [{
          ownerId: owner.characterId,
          eventId: memoryEvent.id,
          salience: 1,
          confidence: 1,
          recordedMonthIndex: memoryEvent.monthIndex,
        }];
        const completeHistory = [...source.events];
        completeHistory[eventIndex] = memoryEvent;
        const archiveFloorSequence = eventIndex + 2;
        source.archiveFloorSequence = archiveFloorSequence;
        source.legacyEventsUnavailable = archiveFloorSequence - 1;
        source.events = completeHistory.slice(archiveFloorSequence - 1);
        source.diagnostics.eventsDropped = archiveFloorSequence - 1;

        const snapshot = normalizeM2Source(source, source.events);
        const migration = migrateM2SourceToM3(snapshot, registry);
        const archive = createM3PortableArchive(migration.state, 0, migration.history, registry);
        const roundTrip = parseM3PortableArchive(serializeM3PortableArchive(archive), registry);

        expect(roundTrip.state.memories).toEqual(source.memories);
        expect(roundTrip.state.archiveFloorSequence).toBe(archiveFloorSequence);
        const store = openM3SaveStore({ indexedDB: new IDBFactory(), dbName: 'm3-migration-projection-floor' });
        try {
          await store.save(migration.state, migration.history, registry);
          expect((await store.loadM3(migration.state.worldId, registry)).status).toBe('loaded');
        } finally {
          store.close();
        }
      },
    ), { seed: 20261205, numRuns: 40, examples: [[0, 0]] });
  });

  it('[M3-PER-01] aligns the migrated ledger checkpoint to the retention boundary', () => {
    for (const month of [0, 1, 2, 3, 6]) {
      const { registry, state } = m2World(`m3-migration-checkpoint-${month}`, month);
      expect(state.clock.monthIndex).toBe(month);
      const sourceBytes = JSON.stringify(state);
      const migration = migrateM2SourceToM3(normalizeM2Source(state, state.events), registry);
      expect(migration.state.economy.ledgerCheckpoint.throughMonthIndex).toBe(month >= 2 ? month - 2 : null);
      expect(migration.state.economy.ledgerCheckpoint.throughSequence).toBe(0);
      expect(migration.state.economy.ledger).toEqual([]);
      expect(migration.state.economy.ledgerSequence).toBe(0);
      expect(JSON.stringify(state)).toBe(sourceBytes);
    }
  });

  it('[M3-PER-01] migrates a stored M2 archive advanced past month one', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-migration-checkpoint-stored';
    const { registry, state: source } = m2World('m3-migration-checkpoint-stored', 3);
    expect(source.clock.monthIndex).toBe(3);
    const m2 = openSaveStore({ indexedDB: factory, dbName });
    await m2.save(source);
    m2.close();
    const before = await readRawRecord(factory, dbName, source.worldId);

    const store = openM3SaveStore({ indexedDB: factory, dbName });
    const result = await store.migrateStored(source.worldId, registry);
    expect(result.alreadyMigrated).toBe(false);
    expect(result.state.economy.ledgerCheckpoint.throughMonthIndex).toBe(1);
    expect((await store.loadM3(result.worldId, registry)).status).toBe('loaded');
    store.close();

    expect(await readRawRecord(factory, dbName, source.worldId)).toEqual(before);
  });

  it('[M3-PER-01] fast-check: every generated migration month keeps a schema-valid checkpoint', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 6 }), (month) => {
        const { registry, state } = m2World(`m3-migration-checkpoint-fc-${month}`, month);
        expect(state.clock.monthIndex).toBe(month);
        const migration = migrateM2SourceToM3(normalizeM2Source(state, state.events), registry);
        expect(migration.state.economy.ledgerCheckpoint.throughMonthIndex).toBe(month >= 2 ? month - 2 : null);
        expect(migration.state.economy.ledgerCheckpoint.throughSequence).toBe(0);
        expect(migration.state.economy.ledger).toEqual([]);
        expect(migration.state.economy.ledgerSequence).toBe(0);
      }),
      { seed: 20261206, numRuns: 6, examples: [[0], [1], [2], [6]] },
    );
  });

  it('[M3-PER-01] copies the complete M2 history and starts one observer-mode target', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-migrate-stored-m2';
    const { registry, state: source } = m2World('m3-migrate-stored-m2');
    const sourceBytes = JSON.stringify(source);
    expect(source.engineVersion).toBe('0.4.0');
    expect(source.schemaVersion).toBe(4);

    const m2 = openSaveStore({ indexedDB: factory, dbName });
    await m2.save(source);
    m2.close();
    const before = await readRawRecord(factory, dbName, source.worldId);

    const store = openM3SaveStore({ indexedDB: factory, dbName });
    const result = await store.migrateStored(source.worldId, registry);

    expect(result.alreadyMigrated).toBe(false);
    expect(result.state.engineVersion).toBe('0.5.0');
    expect(result.state.schemaVersion).toBe(5);
    expect(result.worldId).not.toBe(source.worldId);
    expect(result.state.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(result.state.controllerId).not.toBe(source.controllerId);
    expect(result.state.revision).toBe(0);
    expect(result.state.commandLog).toEqual([]);
    expect(result.state.politics.controlledCharacterId).toBeNull();
    expect(result.state.politics.clans).toEqual([{ clanId: 'shinobi-m3:clan-s1-s3' }, { clanId: 'shinobi-m3:clan-s4-s6' }]);
    expect(result.state.politics.clanMemberships).toEqual([]);
    expect(result.state.archiveFloorSequence).toBe(source.archiveFloorSequence);
    expect(result.state.legacyEventsUnavailable).toBe(source.legacyEventsUnavailable);
    expect(result.state.contractFactsStartSequence).toBe(source.eventSequence + 1);
    expect(result.state.parentage).toEqual(source.parentage);
    expect(result.state.characters.map((character) => character.characterId).sort()).toEqual(
      source.characters.map((character) => character.characterId).sort(),
    );

    const history = await store.readArchivedObjectiveEvents(result.worldId, registry);
    expect(history.slice(0, source.events.length)).toEqual(source.events);
    const marker = history[source.events.length]!;
    expect(marker).toMatchObject({
      type: 'world_migrated',
      sequence: source.eventSequence + 1,
      budgetClass: 'migration',
      commandExecutionId: null,
      payload: {
        sourceWorldId: source.worldId,
        sourceEngineVersion: '0.4.0',
        sourceSchemaVersion: 4,
        targetEngineVersion: '0.5.0',
        targetSchemaVersion: 5,
      },
    });
    expect(result.state.currentMonthBirthCount).toBe(
      source.events.filter((event) => event.monthIndex === source.clock.monthIndex && event.type === 'character_born').length,
    );
    expect(result.state.currentMonthEventCount).toBe(history.filter((event) => event.monthIndex === source.clock.monthIndex).length);
    expect(result.state.currentMonthCommandExecutionIds).toEqual([]);

    const settlements = result.state.economy.settlements;
    expect(settlements.map((settlement) => settlement.settlementId)).toEqual([
      'shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
      'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6',
    ]);
    expect(result.state.economy.accounts).toHaveLength(18);

    const living = source.characters.filter((character) => character.status === 'living')
      .map((character) => character.characterId).sort();
    const offices = result.state.politics.offices.slice().sort((left, right) => (left.officeId < right.officeId ? -1 : 1));
    expect(offices.map((office) => office.holderId)).toEqual(living.slice(0, 6));
    expect(result.state.politics.memberships).toEqual(
      offices.slice(0, Math.min(6, living.length)).map((office) => ({
        officeId: office.officeId,
        characterId: office.holderId,
        status: 'active',
      })).sort((left, right) => (left.officeId < right.officeId ? -1 : 1)),
    );

    store.close();
    expect(JSON.stringify(source)).toBe(sourceBytes);
    expect(await readRawRecord(factory, dbName, source.worldId)).toEqual(before);
  });

  it('[M3-PER-01] synthesizes initialization only when complete history proves it missing', async () => {
    const { registry, state: base } = m2World('m3-migration-missing-init');
    const victim = base.characters.find((character) => character.status === 'living')!.characterId;
    const crafted = withoutInitializedEvent(base, victim);
    const snapshot = normalizeM2Source(crafted.state, crafted.history);
    const migration = migrateM2SourceToM3(snapshot, registry);

    const sourceHead = crafted.history.length;
    const marker = migration.history[sourceHead]!;
    expect(marker).toMatchObject({ type: 'world_migrated', sequence: sourceHead + 1 });
    const added = migration.history.slice(sourceHead + 1);
    expect(added.map((event) => event.type)).toEqual(['character_initialized']);
    expect(added[0]).toMatchObject({ payload: { characterId: victim, clanId: null } });
    expect(migration.state.contractFactsStartSequence).toBe(sourceHead + 1);
  });

  it('[M3-PER-01] preserves a history gap and infers no missing initialization', () => {
    const { registry, state: base } = m2World('m3-migration-gap');
    const crafted = withoutInitializedEvent(base, base.characters[0]!.characterId);
    // Move the floor past the first retained event while keeping the current month complete.
    const currentMonth = crafted.state.clock.monthIndex;
    const firstMonthIndex = crafted.history.findIndex((event) => event.monthIndex === currentMonth);
    const floor = firstMonthIndex + 1;
    const history = crafted.history.slice(firstMonthIndex);
    crafted.state.events = history;
    crafted.state.archiveFloorSequence = floor;
    crafted.state.legacyEventsUnavailable = floor - 1;
    crafted.state.eventSequence = floor + history.length - 1;
    crafted.state.diagnostics.eventsDropped = 0;

    const snapshot = normalizeM2Source(crafted.state, history);
    const migration = migrateM2SourceToM3(snapshot, registry);
    expect(migration.state.archiveFloorSequence).toBe(floor);
    expect(migration.state.legacyEventsUnavailable).toBe(floor - 1);
    const added = migration.history.slice(history.length);
    expect(added.every((event) => event.type === 'world_migrated')).toBe(true);
  });

  it('[M3-PER-01] rejects a floor after the current-month marker before writing', () => {
    const { registry, state: base } = m2World('m3-migration-floor-after-marker');
    const currentMonth = base.clock.monthIndex;
    const markerIndex = base.events.findIndex(
      (event) => event.monthIndex === currentMonth && event.type === 'month_advanced',
    );
    const floor = markerIndex + 2;
    const history = base.events.slice(markerIndex + 1);
    base.events = history;
    base.archiveFloorSequence = floor;
    base.legacyEventsUnavailable = floor - 1;
    base.eventSequence = floor + history.length - 1;
    base.diagnostics.eventsDropped = 0;
    const snapshot = normalizeM2Source(base, history);
    expect(() => migrateM2SourceToM3(snapshot, registry)).toThrow(/incomplete/);
  });

  it('[M3-PER-01] accepts a floor exactly at the current-month marker', () => {
    const { registry, state: base } = m2World('m3-migration-floor-at-marker');
    const currentMonth = base.clock.monthIndex;
    const markerIndex = base.events.findIndex(
      (event) => event.monthIndex === currentMonth && event.type === 'month_advanced',
    );
    const floor = markerIndex + 1;
    const history = base.events.slice(markerIndex);
    base.events = history;
    base.archiveFloorSequence = floor;
    base.legacyEventsUnavailable = floor - 1;
    base.eventSequence = floor + history.length - 1;
    base.diagnostics.eventsDropped = 0;
    const snapshot = normalizeM2Source(base, history);
    const migration = migrateM2SourceToM3(snapshot, registry);
    expect(migration.state.archiveFloorSequence).toBe(floor);
    expect(migration.state.legacyEventsUnavailable).toBe(floor - 1);
  });

  it('[M3-PER-03] is idempotent for the same digest and conflicts on a changed snapshot without writes', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-migration-idempotent-conflict';
    const { registry, state: source } = m2World('m3-migration-idempotent-conflict');
    const m2 = openSaveStore({ indexedDB: factory, dbName });
    await m2.save(source);
    m2.close();

    const store = openM3SaveStore({ indexedDB: factory, dbName });
    const first = await store.migrateStored(source.worldId, registry);
    const second = await store.migrateStored(source.worldId, registry);
    expect(second.worldId).toBe(first.worldId);
    expect(second.alreadyMigrated).toBe(true);
    expect(hashCanonical(second.state)).toBe(hashCanonical(first.state));
    store.close();

    const changed = structuredClone(source);
    changed.tickCount += 0;
    changed.diagnostics.lastPulse += 1;
    const changedStore = openSaveStore({ indexedDB: factory, dbName });
    await changedStore.save(changed);
    changedStore.close();

    const reopened = openM3SaveStore({ indexedDB: factory, dbName });
    await expect(reopened.migrateStored(source.worldId, registry)).rejects.toThrow(/Cannot migrate/);
    reopened.close();
  });

  it('[M3-PER-04] rolls back every target record when the archive write fails', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-migration-atomic-failure';
    const { registry, state: source } = m2World('m3-migration-atomic-failure');
    const m2 = openSaveStore({ indexedDB: factory, dbName });
    await m2.save(source);
    m2.close();
    const before = await readRawRecord(factory, dbName, source.worldId);

    const store = openM3SaveStore({
      indexedDB: failObjectStoreWrites(factory, 'objectiveEvents', new Error('simulated M3 archive write failure')),
      dbName,
    });
    await expect(store.migrateStored(source.worldId, registry)).rejects.toThrow('simulated M3 archive write failure');
    store.close();

    expect(await readRawRecord(factory, dbName, source.worldId)).toEqual(before);
    const reopened = openM3SaveStore({ indexedDB: factory, dbName });
    const attempted = migrateM2SourceToM3(normalizeM2Source(source, source.events), registry);
    expect((await reopened.loadM3(attempted.state.worldId, registry)).status).toBe('empty');
    expect((await reopened.loadM3(source.worldId, registry)).status).toBe('incompatible');
    reopened.close();
  });

  it('[M3-PER-01] adds at most 33 migration events for 32 proven-missing characters', () => {
    const { registry, state: base } = m2World('m3-migration-32-missing');
    let crafted = withClonedCharacters(base, 32);
    expect(crafted.characters).toHaveLength(32);
    const characterIds = crafted.characters.map((character) => character.characterId);
    for (const characterId of characterIds) {
      const hasInit = crafted.events.some(
        (event) => event.type === 'character_initialized' && event.payload.characterId === characterId,
      );
      if (!hasInit) continue;
      const next = withoutInitializedEvent(crafted, characterId);
      crafted = next.state;
    }
    const snapshot = normalizeM2Source(crafted, crafted.events);
    const migration = migrateM2SourceToM3(snapshot, registry);
    const sourceHead = crafted.events.length;
    const added = migration.history.slice(sourceHead);
    expect(added).toHaveLength(33);
    expect(added[0]!.type).toBe('world_migrated');
    expect(added.slice(1).every((event) => event.type === 'character_initialized')).toBe(true);
    expect(migration.state.currentMonthEventCount).toBe(
      migration.history.filter((event) => event.monthIndex === migration.state.clock.monthIndex).length,
    );
  });

  it('[M3-PER-01] keeps a 1,000-event rolling window for a longer source history', () => {
    const { registry, state: base } = m2World('m3-migration-long-history');
    const crafted = withLongHistory(base, 1_005);
    expect(crafted.history.length).toBeGreaterThan(1_000);
    const snapshot = normalizeM2Source(crafted.state, crafted.history);
    const migration = migrateM2SourceToM3(snapshot, registry);
    expect(crafted.history).toHaveLength(base.events.length + 1_005);
    expect(migration.state.events).toHaveLength(1_000);
    expect(migration.state.eventSequence).toBe(crafted.history.length + 1);
    expect(migration.state.diagnostics.eventsDropped).toBe(crafted.history.length + 1 - 1_000);
    expect(migration.state.archiveFloorSequence).toBe(1);
    expect(migration.state.contractFactsStartSequence).toBe(crafted.history.length + 1);
    expect(migration.history).toHaveLength(crafted.history.length + 1);
    expect(migration.history.at(-1)!.type).toBe('world_migrated');
  });

  it('[M3-PER-01] migrates a portable M2 source and leaves the stored source untouched', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-migration-portable';
    const { registry, state: source } = m2World('m3-migration-portable');
    const portable = JSON.stringify(createPortableArchive(source, 1_700_000_000_000, source.events));
    const store = openM3SaveStore({ indexedDB: factory, dbName });
    const result = await store.migratePortable(portable, registry);
    expect(result.state.origin).toMatch(/^migrated:/);
    const loaded = await store.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    expect((await store.loadM3(source.worldId, registry)).status).toBe('empty');
    store.close();
  });

  it('[M3-PER-01] maps arbitrary living-character order to stable office order', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 24 }), { maxLength: 10 }),
        (ids) => {
          const offices = ['office-b', 'office-a', 'office-f', 'office-c', 'office-e', 'office-d'];
          const expectedCharacters = [...ids].sort();
          const expectedOffices = [...offices].sort();
          const assignments = assignMigrationOffices(ids, offices);
          expect(assignments).toEqual(
            expectedOffices.slice(0, Math.min(6, ids.length)).map((officeId, index) => ({
              officeId,
              characterId: expectedCharacters[index],
            })),
          );
        },
      ),
      { numRuns: 50, seed: 20261203 },
    );
  });

  it('[M3-PER-01] reports only current characters missing from a complete history', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 16 }), { minLength: 0, maxLength: 32 }),
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 16 }), { maxLength: 32 }),
        (characters, initialized) => {
          const events = initialized.map((characterId, index) => ({
            id: formatSequenceId('evt', index + 1),
            sequence: index + 1,
            monthIndex: 0,
            type: 'character_initialized',
            participants: [],
            causalRefs: [],
            visibility: 'objective',
            eventFormatVersion: 1,
            payload: { characterId, templateId: 'template' },
          })) as unknown as AnyWorldEvent[];
          const missing = missingInitializationCharacters(
            events,
            characters.map((characterId) => ({ characterId })),
            true,
          );
          const expected = characters.filter((characterId) => !initialized.includes(characterId)).sort();
          expect(missing).toEqual(expected);
          expect(missingInitializationCharacters(events, characters.map((characterId) => ({ characterId })), false)).toEqual([]);
        },
      ),
      { numRuns: 50, seed: 20261203 },
    );
  });
});

describe('M2 portable migration source envelope', () => {
  function validPortableM2(seed: string): { registry: ReturnType<typeof createM3MapRegistry>; text: string } {
    const { registry, state } = m2World(seed);
    return { registry, text: JSON.stringify(createPortableArchive(state, 1_700_000_000_000, state.events)) };
  }

  it('[M3-PER-02] rejects an unexpected top-level field like the frozen M2 parser', () => {
    const { text } = validPortableM2('m3-source-envelope-extra');
    expect(() => parseM2PortableSource(text)).not.toThrow();
    const tampered = JSON.stringify({ ...(JSON.parse(text) as Record<string, unknown>), unexpectedField: 'tampered' });
    expect(() => parsePortableArchive(tampered)).toThrow(ArchiveError);
    expect(() => parseM2PortableSource(tampered)).toThrow(ArchiveError);
  });

  it('[M3-PER-02] fast-check: rejects generated unknown top-level fields', () => {
    const { text } = validPortableM2('m3-source-envelope-generated');
    const portable = JSON.parse(text) as Record<string, unknown>;
    const knownKeys = new Set(Object.keys(portable));
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 32 }).filter((key) => !knownKeys.has(key)),
        (key) => {
          const tampered = JSON.stringify({ ...portable, [key]: 'tampered' });
          expect(() => parseM2PortableSource(tampered)).toThrow(ArchiveError);
        },
      ),
      { seed: 20261221, numRuns: 50 },
    );
  });
});

