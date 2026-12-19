import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { advanceM6Month, type M6ArchiveBudgetContext } from '../../src/simulation/core/m6Engine';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import { M6_ENGINE_VERSION, M6_SCHEMA_VERSION, type M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema, hashM7WorldState, type M7WorldState } from '../../src/simulation/core/m7State';
import {
  M7_CONTENT_PACK_VERSION,
  M7_ENGINE_VERSION,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_MIGRATION_EVENTS,
  M7_SCHEMA_VERSION,
  m7ArtifactId,
  m7CreatureId,
  m7RealmId,
  m7RuinId,
} from '../../src/simulation/core/m7Types';
import {
  createInitialSupernatural,
  createM7World,
  upgradeM6StateToM7,
} from '../../src/simulation/core/m7WorldCreation';
import { RngStreams } from '../../src/simulation/core/rng';
import { M7_INIT_STREAMS, M7_RNG_STREAMS } from '../../src/simulation/supernatural/streams';

const M6_REGISTRY = createM6ContentRegistry();
const M7_REGISTRY = createM7ContentRegistry();
const M7_PACK = m7Content(M7_REGISTRY);
const M7_SCHEMA = createM7WorldStateSchema(M7_PACK);

function assertM7Valid(state: M7WorldState): void {
  const parsed = M7_SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; '));
  }
}

function initState(monthIndex: number, eventSequence: number, origin: string) {
  return {
    clock: { monthIndex },
    eventSequence,
    origin,
  };
}

interface EnvelopeView {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly eventFormatVersion?: number;
  readonly budgetClass?: string;
  readonly commandExecutionId?: string | null;
  readonly visibility?: string;
  readonly payload: unknown;
}

/** Widens the archive union (older frozen events lack the v6/v7 envelope fields). */
function envelope(event: unknown): EnvelopeView {
  return event as EnvelopeView;
}

function contractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function nextM6Archive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

describe('createInitialSupernatural', () => {
  it('is a pure function of its inputs: same state/content/init stream yields identical output', () => {
    const state = initState(0, 88, 'new');
    const left = createInitialSupernatural(state, M7_PACK, RngStreams.fromSeed('m7-init-pure', M7_INIT_STREAMS));
    const right = createInitialSupernatural(state, M7_PACK, RngStreams.fromSeed('m7-init-pure', M7_INIT_STREAMS));
    expect(canonicalJson(left)).toBe(canonicalJson(right));
    expect(left.events).toHaveLength(12);
    expect(left.supernatural.ruins).toHaveLength(4);
    expect(left.supernatural.creatures).toHaveLength(4);
    expect(left.supernatural.artifacts).toHaveLength(4);
    expect(left.supernatural.realms).toHaveLength(4);
    expect(left.supernatural.pacts).toEqual([]);
    expect(left.supernatural.awakened).toEqual([]);
    expect(left.supernatural.nextPactSerial).toBe(1);
    expect(left.supernatural.nextBreakthroughSerial).toBe(1);
  });

  it('draws ruin then creature provinces from the single m7_init stream in stable-id order', () => {
    const seed = 'm7-init-order';
    const result = createInitialSupernatural(initState(0, 88, 'new'), M7_PACK, RngStreams.fromSeed(seed, M7_INIT_STREAMS));

    // Independent oracle: the same m7_init stream drawn in ruinId order then
    // creatureId order must reproduce both placements exactly.
    const probe = RngStreams.fromSeed(seed, M7_INIT_STREAMS);
    const ruinsByInstanceId = [...M7_PACK.ruinBlueprints]
      .sort((left, right) => compareStableIds(m7RuinId(left.blueprintId), m7RuinId(right.blueprintId)));
    const expectedRuinProvinces = ruinsByInstanceId.map((blueprint) =>
      blueprint.candidateProvinceIds[probe.nextInt(M7_RNG_STREAMS.init, 2)]);
    const speciesByInstanceId = [...M7_PACK.creatureSpecies]
      .sort((left, right) => compareStableIds(m7CreatureId(left.speciesId), m7CreatureId(right.speciesId)));
    const expectedCreatureProvinces = speciesByInstanceId.map((species) =>
      species.habitatProvinceIds[probe.nextInt(M7_RNG_STREAMS.init, 2)]);

    expect(result.supernatural.ruins.map((ruin) => ruin.provinceId)).toEqual(expectedRuinProvinces);
    expect(result.supernatural.creatures.map((creature) => creature.provinceId))
      .toEqual(expectedCreatureProvinces);
    expect(result.supernatural.ruins.map((ruin) => ruin.ruinId))
      .toEqual(ruinsByInstanceId.map((blueprint) => m7RuinId(blueprint.blueprintId)));
    expect(result.supernatural.creatures.map((creature) => creature.creatureId))
      .toEqual(speciesByInstanceId.map((species) => m7CreatureId(species.speciesId)));
  });

  it('places the four ruins and four creatures in distinct candidate provinces with valid pairs', () => {
    const seeds = ['m7-init-a', 'm7-init-b', 'm7-init-c'];
    const placements = new Set<string>();
    for (const seed of seeds) {
      const result = createInitialSupernatural(initState(0, 88, 'new'), M7_PACK, RngStreams.fromSeed(seed, M7_INIT_STREAMS));
      const provinces = result.supernatural.ruins.map((ruin) => ruin.provinceId);
      expect(new Set(provinces).size).toBe(4);
      for (const ruin of result.supernatural.ruins) {
        const blueprint = M7_PACK.ruinBlueprint(ruin.blueprintId);
        expect(blueprint.candidateProvinceIds).toContain(ruin.provinceId);
        expect(ruin.status).toBe('sealed');
        expect(ruin.wardBroken).toBe(false);
        expect(ruin.explorationCount).toBe(0);
        expect(ruin.erosionMonths).toBe(0);
        expect(ruin.heldArtifactId).toBe(m7ArtifactId(blueprint.initialArtifactBlueprintId));
        expect(ruin.remainingRelicBlueprintId).toBe(blueprint.remainingRelicBlueprintId);
      }
      for (const creature of result.supernatural.creatures) {
        const species = M7_PACK.creatureSpeciesRecord(creature.speciesId);
        expect(species.habitatProvinceIds).toContain(creature.provinceId);
        expect(creature.status).toBe('active');
        expect(creature.goals).toEqual([]);
        expect(creature.memory).toEqual([]);
        expect(creature.obligations).toEqual([]);
        expect(creature.cooldownUntilMonthIndex).toBeNull();
      }
      for (const artifact of result.supernatural.artifacts) {
        const blueprint = M7_PACK.artifactBlueprint(artifact.blueprintId);
        expect(artifact.status).toBe('intact');
        expect(artifact.holder.kind).toBe('ruin');
        if (blueprint.source.kind !== 'initial') throw new Error('initial artifact blueprint expected');
        expect(artifact.holder.id).toBe(m7RuinId(blueprint.source.ruinBlueprintId));
      }
      for (const realm of result.supernatural.realms) {
        const blueprint = M7_PACK.realmBlueprint(realm.blueprintId);
        expect(realm.realmId).toBe(m7RealmId(blueprint.blueprintId));
        expect(realm.gateRuinId).toBe(m7RuinId(blueprint.gateRuinBlueprintId));
        expect(realm.realmLocationId).toBe(blueprint.realmLocationId);
        expect(realm.hiddenRelicBlueprintId).toBe(blueprint.hiddenRelicBlueprintId);
        expect(realm.status).toBe('sealed');
        expect(realm.visitorCharacterId).toBeNull();
        expect(realm.monthsInside).toBe(0);
      }
      placements.add(canonicalJson(result.supernatural.ruins.map((ruin) => ruin.provinceId)));
    }
    expect(placements.size).toBeGreaterThan(1);
  });

  it('emits 4 ruin_discovered, 4 creature_sighted and 4 artifact_recorded format-7 init events with provenance', () => {
    const state = initState(3, 42, 'migrated:abc');
    const result = createInitialSupernatural(state, M7_PACK, RngStreams.fromSeed('m7-init-events', M7_INIT_STREAMS));
    expect(result.events.map((event) => event.type)).toEqual([
      'ruin_discovered', 'ruin_discovered', 'ruin_discovered', 'ruin_discovered',
      'creature_sighted', 'creature_sighted', 'creature_sighted', 'creature_sighted',
      'artifact_recorded', 'artifact_recorded', 'artifact_recorded', 'artifact_recorded',
    ]);
    for (const [index, event] of result.events.map(envelope).entries()) {
      expect(event.eventFormatVersion).toBe(M7_EVENT_FORMAT_VERSION);
      expect(event.monthIndex).toBe(3);
      expect(event.sequence).toBe(42 + 2 + index);
      expect(event.budgetClass).toBe('migration');
      expect(event.commandExecutionId).toBeNull();
      expect(event.visibility).toBe('objective');
    }
    const recordedEvents = result.events.filter((event) => event.type === 'artifact_recorded').map(envelope);
    for (const artifact of result.supernatural.artifacts) {
      const event = recordedEvents.find((candidate) =>
        (candidate.payload as { artifactId: string }).artifactId === artifact.artifactId);
      expect(event).toBeDefined();
      const payload = event!.payload as {
        artifactId: string; blueprintId: string; origin: string;
        holderRef: { kind: string; id: string | null }; bandBP: number; capability: string;
      };
      const blueprint = M7_PACK.artifactBlueprint(artifact.blueprintId);
      expect(payload.blueprintId).toBe(artifact.blueprintId);
      expect(payload.origin).toBe('initial');
      expect(payload.holderRef).toEqual(artifact.holder);
      expect(payload.bandBP).toBe(blueprint.bandBP);
      expect(payload.capability).toBe(blueprint.capability);
      expect(artifact.provenance).toEqual([{
        monthIndex: 3,
        eventId: event!.id,
        kind: 'recorded',
        fromRef: { kind: 'none', id: null },
        toRef: artifact.holder,
      }]);
    }
  });
});

describe('createM7World and upgradeM6StateToM7', () => {
  it('creates a deterministic schema-9 world pinned to the M7 identity and content manifest', () => {
    const seed = 'm7-create-1';
    const left = createM7World({ seed });
    const right = createM7World({ seed });
    assertM7Valid(left);
    expect(hashM7WorldState(left)).toBe(hashM7WorldState(right));
    expect(left.worldId).toBe(right.worldId);
    expect(left.controllerId).toBe(right.controllerId);
    expect(canonicalJson(left.events)).toBe(canonicalJson(right.events));

    expect(left.schemaVersion).toBe(M7_SCHEMA_VERSION);
    expect(left.engineVersion).toBe(M7_ENGINE_VERSION);
    expect(left.origin).toBe('new');
    expect(left.content.hash).toBe(M7_PACK.contentHash);
    expect(left.worldId).toBe(deriveStableId('world', canonicalJson([
      M7_ENGINE_VERSION, M7_SCHEMA_VERSION, M7_PACK.contentHash, seed, 'new',
    ])));
    expect(left.controllerId).toBe(deriveStableId('player', `${M7_ENGINE_VERSION}|${left.worldId}|controller|${seed}`));

    const other = createM7World({ seed: 'm7-create-2' });
    expect(hashM7WorldState(other)).not.toBe(hashM7WorldState(left));
  });

  it('extends the frozen createM6World chain by one v7 marker and the 12 initial events without touching base RNG streams', () => {
    const seed = 'm7-chain-1';
    const m6Base = createM6World({ seed, registry: M7_REGISTRY });
    const world = createM7World({ seed, registry: M7_REGISTRY });
    assertM7Valid(world);

    expect(world.events).toHaveLength(m6Base.events.length + 13);
    expect(world.eventSequence).toBe(m6Base.eventSequence + 13);
    expect(world.worldUpgradedSequence).toBe(m6Base.eventSequence + 1);
    expect(canonicalJson(world.events.slice(0, m6Base.events.length))).toBe(canonicalJson(m6Base.events));

    const marker = envelope(world.events[m6Base.events.length]!);
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M7_EVENT_FORMAT_VERSION);
    expect(marker.budgetClass).toBe('migration');
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.sequence).toBe(m6Base.eventSequence + 1);
    expect(envelope(marker).payload).toMatchObject({
      sourceWorldId: m6Base.worldId,
      sourceEngineVersion: M6_ENGINE_VERSION,
      sourceSchemaVersion: M6_SCHEMA_VERSION,
      sourceArchiveFloorSequence: m6Base.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m6Base.legacyEventsUnavailable,
      targetEngineVersion: M7_ENGINE_VERSION,
      targetSchemaVersion: M7_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M7_CONTENT_PACK_VERSION,
      targetContentHash: M7_PACK.contentHash,
    });

    const initEvents = world.events.slice(m6Base.events.length + 1).map(envelope);
    expect(initEvents).toHaveLength(12);
    expect(initEvents.every((event) => event.eventFormatVersion === M7_EVENT_FORMAT_VERSION)).toBe(true);
    expect(initEvents.every((event) => event.budgetClass === 'initialization')).toBe(true);
    expect(initEvents.every((event) => event.commandExecutionId === null)).toBe(true);
    expect(initEvents.map((event) => event.type)).toEqual([
      'ruin_discovered', 'ruin_discovered', 'ruin_discovered', 'ruin_discovered',
      'creature_sighted', 'creature_sighted', 'creature_sighted', 'creature_sighted',
      'artifact_recorded', 'artifact_recorded', 'artifact_recorded', 'artifact_recorded',
    ]);

    // The M7 init instance is separate: the world RNG snapshot stays exactly
    // at the base M6 state and never records the m7_init stream.
    expect(canonicalJson(world.rng)).toBe(canonicalJson(m6Base.rng));
    expect(Object.keys(world.rng.streams)).not.toContain(M7_RNG_STREAMS.init);
  });

  it('upgrades a fresh M6 state as a migration: one marker, 12 migration events, bounded to 55 and schema-valid', () => {
    const seed = 'm7-upgrade-1';
    const m6 = createM6World({ seed, registry: M6_REGISTRY });
    const before = hashM6WorldState(m6);
    const migrated = upgradeM6StateToM7(m6, { registry: M7_REGISTRY });
    assertM7Valid(migrated);

    expect(hashM6WorldState(m6)).toBe(before);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/u);
    expect(migrated.content.hash).toBe(M7_PACK.contentHash);
    expect(migrated.worldId).toBe(deriveStableId('world', canonicalJson([
      M7_ENGINE_VERSION, M7_SCHEMA_VERSION, M7_PACK.contentHash, seed, migrated.origin,
    ])));
    expect(migrated.events).toHaveLength(m6.events.length + 13);
    expect(envelope(migrated.events[m6.events.length]!).type).toBe('world_upgraded');
    expect(envelope(migrated.events[m6.events.length]!).budgetClass).toBe('migration');
    expect(migrated.worldUpgradedSequence).toBe(m6.eventSequence + 1);
    const migrationEvents = migrated.events.filter((event) => envelope(event).budgetClass === 'migration');
    expect(migrationEvents.length).toBeLessThanOrEqual(M7_MAX_MIGRATION_EVENTS);
    expect(migrated.events.slice(-12).every((event) => envelope(event).budgetClass === 'migration')).toBe(true);
    expect(envelope(migrated.events[m6.events.length]!).payload).toMatchObject({
      sourceEngineVersion: M6_ENGINE_VERSION,
      sourceSchemaVersion: M6_SCHEMA_VERSION,
      targetOrigin: migrated.origin,
    });

    // Same seed -> same supernatural bootstrap for creation and migration.
    const created = createM7World({ seed });
    expect(canonicalJson(migrated.supernatural)).toBe(canonicalJson(created.supernatural));
    const initial = createInitialSupernatural(
      initState(0, m6.eventSequence, migrated.origin),
      M7_PACK,
      RngStreams.fromSeed(seed, M7_INIT_STREAMS),
    );
    expect(canonicalJson(migrated.supernatural)).toBe(canonicalJson(initial.supernatural));
    expect(migrated.events.slice(-12).map((event) => event.type)).toEqual(initial.events.map((event) => event.type));
  });

  it('upgrades a month-advanced M6 state at its current month with schema-valid provenance', () => {
    const seed = 'm7-upgrade-month-2';
    let m6 = createM6World({ seed, registry: M6_REGISTRY });
    for (let offset = 0; offset < 2; offset += 1) {
      const outcome = advanceM6Month({ state: m6, archive: nextM6Archive(m6), interruptionPolicy: 'none' });
      if (outcome.result.status !== 'applied') throw new Error('M6 month did not apply');
      m6 = outcome.state;
    }
    const migrated = upgradeM6StateToM7(m6, { registry: M7_REGISTRY });
    assertM7Valid(migrated);
    expect(migrated.clock.monthIndex).toBe(m6.clock.monthIndex);
    const initEvents = migrated.events.slice(-12);
    expect(initEvents.every((event) => event.monthIndex === m6.clock.monthIndex)).toBe(true);
    for (const artifact of migrated.supernatural.artifacts) {
      expect(artifact.provenance[0]!.monthIndex).toBe(m6.clock.monthIndex);
    }
    expect(migrated.events.some((event) => event.sequence === migrated.worldUpgradedSequence
      && event.type === 'world_upgraded' && event.monthIndex === m6.clock.monthIndex)).toBe(true);
  });
});
