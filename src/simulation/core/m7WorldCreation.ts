import { canonicalJson, sha256Hex } from './hash';
import { compareStableIds, formatSequenceId } from './ids';
import { createM6World } from './m6WorldCreation';
import { M6_ENGINE_VERSION, M6_SCHEMA_VERSION, type M6WorldState } from './m6Types';
import { createM7ContentRegistry, m7Content } from './m7Content';
import {
  createM7WorldStateSchema,
  deriveM7ControllerId,
  deriveM7WorldId,
  type M7StateContentSource,
} from './m7State';
import {
  M7_CONTENT_PACK_VERSION,
  M7_ENGINE_VERSION,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_EVENTS,
  M7_SCHEMA_VERSION,
  m7ArtifactId,
  m7CreatureId,
  m7EmittedEventSchema,
  m7RealmId,
  m7RuinId,
  type M7EmittedEvent,
  type M7EntityRef,
  type M7WorldState,
} from './m7Types';
import type { ContentRegistry } from './registry';
import { RngStreams } from './rng';
import { M7_INIT_STREAMS, M7_RNG_STREAMS } from '../supernatural/streams';

type SupernaturalSlice = M7WorldState['supernatural'];
type M7ProvenanceEventId = SupernaturalSlice['artifacts'][number]['provenance'][number]['eventId'];

export interface CreateM7WorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
  readonly professionId?: string | null;
}

export interface UpgradeM6StateToM7Options {
  readonly registry?: ContentRegistry;
  /** `new` for the fresh M7 world bootstrap, `migrated` for M6→M7 upgrades. */
  readonly origin?: 'new' | 'migrated';
  /** Optional precomputed hex digest (M6 archive history digest) for migrations. */
  readonly sourceHistoryDigest?: string;
}

/**
 * Projection of the world being seeded with its initial supernatural slice.
 * `eventSequence` is the source world's head sequence: the v7 `world_upgraded`
 * marker occupies `eventSequence + 1`, so the 12 initial events begin at
 * `eventSequence + 2`.
 */
export interface InitialSupernaturalState {
  readonly clock: { readonly monthIndex: number };
  readonly eventSequence: number;
  readonly origin: string;
}

export interface InitialSupernaturalResult {
  readonly supernatural: SupernaturalSlice;
  readonly events: readonly M7EmittedEvent[];
}

function canonicalEntityRefs(refs: readonly M7EntityRef[]): M7EntityRef[] {
  const byKey = new Map<string, M7EntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

/**
 * Pure M7 initialization shared by fresh world creation and M6→M7 migration
 * (design §2.2, §3.2-§3.6). Four ruins and four creatures each draw
 * `m7_init` `nextInt(2)` in stable instance-ID order inside their disjoint
 * two-province candidate pairs; the four initial artifacts are content-pinned
 * to the four ruins; the 12 format-7 init events are produced with the
 * `initialization` (origin `new`) or `migration` budget class.
 */
export function createInitialSupernatural(
  state: InitialSupernaturalState,
  content: M7StateContentSource,
  initStreams: RngStreams,
): InitialSupernaturalResult {
  const monthIndex = state.clock.monthIndex;
  const budgetClass = state.origin === 'new' ? 'initialization' : 'migration';
  const artifactBlueprints = new Map(content.artifactBlueprints.map((blueprint) => [blueprint.blueprintId, blueprint]));

  const ruinPlacements = [...content.ruinBlueprints]
    .sort((left, right) => compareStableIds(m7RuinId(left.blueprintId), m7RuinId(right.blueprintId)))
    .map((blueprint) => ({
      blueprint,
      ruinId: m7RuinId(blueprint.blueprintId),
      provinceId: blueprint.candidateProvinceIds[initStreams.nextInt(M7_RNG_STREAMS.init, 2)]!,
    }));
  const creaturePlacements = [...content.creatureSpecies]
    .sort((left, right) => compareStableIds(m7CreatureId(left.speciesId), m7CreatureId(right.speciesId)))
    .map((species) => ({
      species,
      creatureId: m7CreatureId(species.speciesId),
      provinceId: species.habitatProvinceIds[initStreams.nextInt(M7_RNG_STREAMS.init, 2)]!,
    }));

  let sequence = state.eventSequence + 1;
  const events: M7EmittedEvent[] = [];
  const emit = (
    type: string,
    participants: readonly M7EntityRef[],
    payload: object,
  ): M7EmittedEvent => {
    sequence += 1;
    const event = m7EmittedEventSchema.parse({
      eventFormatVersion: M7_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: canonicalEntityRefs(participants),
      causalRefs: [],
      visibility: 'objective',
      budgetClass,
      commandExecutionId: null,
      type,
      payload,
    });
    events.push(event);
    return event;
  };

  for (const placement of ruinPlacements) {
    emit('ruin_discovered', [
      { kind: 'ruin', id: placement.ruinId },
      { kind: 'province', id: placement.provinceId },
    ], {
      ruinId: placement.ruinId,
      blueprintId: placement.blueprint.blueprintId,
      provinceId: placement.provinceId,
    });
  }
  for (const placement of creaturePlacements) {
    emit('creature_sighted', [
      { kind: 'creature', id: placement.creatureId },
      { kind: 'province', id: placement.provinceId },
    ], {
      creatureId: placement.creatureId,
      speciesId: placement.species.speciesId,
      provinceId: placement.provinceId,
    });
  }

  const artifactRecords = ruinPlacements
    .map((placement) => {
      const artifactBlueprintId = placement.blueprint.initialArtifactBlueprintId;
      const artifactBlueprint = artifactBlueprints.get(artifactBlueprintId);
      if (artifactBlueprint === undefined) {
        throw new Error(`M7 ruin blueprint ${placement.blueprint.blueprintId} references unknown initial artifact ${artifactBlueprintId}`);
      }
      return { placement, artifactBlueprint, artifactId: m7ArtifactId(artifactBlueprintId) };
    })
    .sort((left, right) => compareStableIds(left.artifactId, right.artifactId));

  const artifacts: SupernaturalSlice['artifacts'] = artifactRecords.map(({ placement, artifactBlueprint, artifactId }) => {
    const holder = { kind: 'ruin' as const, id: placement.ruinId };
    const event = emit('artifact_recorded', [
      { kind: 'artifact', id: artifactId },
      { kind: 'ruin', id: placement.ruinId },
    ], {
      artifactId,
      blueprintId: artifactBlueprint.blueprintId,
      origin: 'initial',
      holderRef: holder,
      bandBP: artifactBlueprint.bandBP,
      capability: artifactBlueprint.capability,
    });
    return {
      artifactId,
      blueprintId: artifactBlueprint.blueprintId,
      status: 'intact' as const,
      holder,
      provenance: [{
        monthIndex,
        eventId: event.id as M7ProvenanceEventId,
        kind: 'recorded' as const,
        fromRef: { kind: 'none' as const, id: null },
        toRef: holder,
      }],
    };
  });

  const ruins: SupernaturalSlice['ruins'] = ruinPlacements.map((placement) => ({
    ruinId: placement.ruinId,
    blueprintId: placement.blueprint.blueprintId,
    provinceId: placement.provinceId,
    status: 'sealed' as const,
    wardBroken: false,
    explorationCount: 0,
    erosionMonths: 0,
    heldArtifactId: m7ArtifactId(placement.blueprint.initialArtifactBlueprintId),
    remainingRelicBlueprintId: placement.blueprint.remainingRelicBlueprintId,
  }));
  const creatures: SupernaturalSlice['creatures'] = creaturePlacements.map((placement) => ({
    creatureId: placement.creatureId,
    speciesId: placement.species.speciesId,
    provinceId: placement.provinceId,
    status: 'active' as const,
    goals: [],
    memory: [],
    obligations: [],
    cooldownUntilMonthIndex: null,
  }));
  const realms: SupernaturalSlice['realms'] = [...content.realmBlueprints]
    .map((blueprint) => ({
      realmId: m7RealmId(blueprint.blueprintId),
      blueprintId: blueprint.blueprintId,
      gateRuinId: m7RuinId(blueprint.gateRuinBlueprintId),
      realmLocationId: blueprint.realmLocationId,
      status: 'sealed' as const,
      visitorCharacterId: null,
      enteredMonthIndex: null,
      monthsInside: 0,
      trapMonths: 0,
      trialPasses: 0,
      fails: 0,
      hiddenRelicBlueprintId: blueprint.hiddenRelicBlueprintId,
    }))
    .sort((left, right) => compareStableIds(left.realmId, right.realmId));

  return {
    supernatural: {
      nextPactSerial: 1,
      nextBreakthroughSerial: 1,
      ruins,
      artifacts,
      creatures,
      pacts: [],
      realms,
      awakened: [],
    },
    events,
  };
}

/**
 * Pure M6→M7 upgrade shared by fresh world creation and the C10 migration.
 * Keeps the complete M6 history byte-for-byte before the single v7
 * `world_upgraded` marker, appends the 12 supernatural init events, derives
 * M7 world/controller IDs and calls `createInitialSupernatural` with an
 * independent `RngStreams.fromSeed(seed, M7_INIT_STREAMS)` instance that never
 * touches the world's `world.pulse` / `character.roster` / `character.ai`
 * streams. The returned state is validated by the strict M7 schema.
 */
export function upgradeM6StateToM7(
  m6State: M6WorldState,
  options: UpgradeM6StateToM7Options = {},
): M7WorldState {
  const registry = options.registry ?? createM7ContentRegistry();
  const content = m7Content(registry);
  const manifest = registry.manifest();
  const origin = options.origin ?? 'migrated';
  const historyEvents = m6State.events.filter((event) =>
    event.sequence >= m6State.archiveFloorSequence && event.sequence <= m6State.eventSequence);
  const sourceHistoryDigest = options.sourceHistoryDigest
    ?? sha256Hex(canonicalJson({
      archiveFloorSequence: m6State.archiveFloorSequence,
      legacyEventsUnavailable: m6State.legacyEventsUnavailable,
      events: historyEvents,
    }));
  const migrationId = sha256Hex(canonicalJson([
    m6State.worldId,
    m6State.archiveFloorSequence,
    m6State.legacyEventsUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  ]));
  const targetOrigin = origin === 'new' ? 'new' : `migrated:${migrationId}`;
  const worldId = deriveM7WorldId({ contentHash: manifest.hash, seed: m6State.seed, origin: targetOrigin });
  const controllerId = deriveM7ControllerId(worldId, m6State.seed);
  const monthIndex = m6State.clock.monthIndex;
  const markerSequence = m6State.eventSequence + 1;

  const marker = m7EmittedEventSchema.parse({
    eventFormatVersion: M7_EVENT_FORMAT_VERSION,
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
      sourceWorldId: m6State.worldId,
      sourceEngineVersion: M6_ENGINE_VERSION,
      sourceSchemaVersion: M6_SCHEMA_VERSION,
      sourceArchiveFloorSequence: m6State.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m6State.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M7_ENGINE_VERSION,
      targetSchemaVersion: M7_SCHEMA_VERSION,
      targetOrigin,
      targetContentVersion: M7_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId,
    },
  });

  const initStreams = RngStreams.fromSeed(m6State.seed, M7_INIT_STREAMS);
  const initial = createInitialSupernatural(
    { clock: m6State.clock, eventSequence: m6State.eventSequence, origin: targetOrigin },
    content,
    initStreams,
  );

  const eventSequence = markerSequence + initial.events.length;
  const allEvents = [
    ...(m6State.events as unknown as M7WorldState['events']),
    marker,
    ...initial.events,
  ];
  const retained = allEvents.slice(-M7_MAX_EVENTS);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === monthIndex);
  const candidate = {
    ...(structuredClone(m6State) as unknown as Record<string, unknown>),
    schemaVersion: M7_SCHEMA_VERSION,
    engineVersion: M7_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    content: manifest,
    events: retained,
    eventSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: {
      ...m6State.diagnostics,
      eventsDropped: eventSequence - retained.length,
    },
    currentMonthEventCount: retainedCurrentMonth.length,
    currentMonthCommandExecutionIds: [...m6State.currentMonthCommandExecutionIds],
    currentMonthBirthCount: m6State.currentMonthBirthCount,
    currentMonthCombatEncounterCount: m6State.currentMonthCombatEncounterCount,
    supernatural: initial.supernatural,
  };
  const parsed = createM7WorldStateSchema(content).safeParse(candidate);
  if (!parsed.success) {
    throw new Error(`M7 world is invalid: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return parsed.data as unknown as M7WorldState;
}

/**
 * Creates a fresh schema-9 M7 world: the frozen M6 bootstrap history plus the
 * v7 `world_upgraded` marker, the 12 supernatural init events and the
 * `createInitialSupernatural` slice.
 */
export function createM7World(options: CreateM7WorldOptions): M7WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createM7ContentRegistry();
  const m6 = createM6World({
    seed,
    registry,
    ...(options.professionId === undefined ? {} : { professionId: options.professionId }),
  });
  return upgradeM6StateToM7(m6, { registry, origin: 'new' });
}
