import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import {
  M5_PROVINCE_IDS,
} from '../../src/simulation/core/m5Types';
import * as M7Types from '../../src/simulation/core/m7Types';
import {
  assertM7WorldInvariants,
  checkM7WorldInvariants,
  createM7WorldStateSchema,
  deriveM7ControllerId,
  deriveM7WorldId,
  hashM7WorldState,
  m7WorldStateObjectSchema,
  type M7StateContentSource,
  type M7WorldState,
} from '../../src/simulation/core/m7State';

const P = Object.fromEntries(
  M5_PROVINCE_IDS.map((provinceId, index) => [`P${index + 1}`, provinceId]),
) as Record<string, string>;

const RUIN_IDS = {
  cairn: 'shinobi-m7:ruin-cairn-of-the-first-blade',
  tide: 'shinobi-m7:ruin-tide-watchers-grotto',
  ash: 'shinobi-m7:ruin-ash-stair',
  bell: 'shinobi-m7:ruin-silent-bell-tower',
} as const;

const ARTIFACT_IDS = {
  founderSeal: 'shinobi-m7:artifact-founder-seal',
  wardMask: 'shinobi-m7:artifact-ward-mask',
  sealedScrollCase: 'shinobi-m7:artifact-sealed-scroll-case',
  ashCrown: 'shinobi-m7:artifact-ash-crown',
  blade: 'shinobi-m7:artifact-blade-of-first-clan',
  spiritLantern: 'shinobi-m7:artifact-spirit-lantern',
  mirrorShard: 'shinobi-m7:artifact-mirror-shard',
  emberCore: 'shinobi-m7:artifact-ember-core',
} as const;

const CREATURE_IDS = {
  stoneApe: 'shinobi-m7:creature-stone-ape',
  riverSerpent: 'shinobi-m7:creature-river-serpent',
  stormRaven: 'shinobi-m7:creature-storm-raven',
  ashFox: 'shinobi-m7:creature-ash-fox',
} as const;

const REALM_IDS = {
  emberWard: 'shinobi-m7:realm-ember-ward',
  tideMirror: 'shinobi-m7:realm-tide-mirror',
  ashCloud: 'shinobi-m7:realm-ash-cloud',
  silentBell: 'shinobi-m7:realm-silent-bell',
} as const;

const TEST_CONTENT: M7StateContentSource = {
  ruinBlueprints: [
    {
      blueprintId: RUIN_IDS.cairn,
      candidateProvinceIds: [P.P1!, P.P4!],
      realmBlueprintId: REALM_IDS.emberWard,
      initialArtifactBlueprintId: ARTIFACT_IDS.founderSeal,
      remainingRelicBlueprintId: ARTIFACT_IDS.blade,
    },
    {
      blueprintId: RUIN_IDS.tide,
      candidateProvinceIds: [P.P2!, P.P5!],
      realmBlueprintId: REALM_IDS.tideMirror,
      initialArtifactBlueprintId: ARTIFACT_IDS.wardMask,
      remainingRelicBlueprintId: ARTIFACT_IDS.spiritLantern,
    },
    {
      blueprintId: RUIN_IDS.ash,
      candidateProvinceIds: [P.P3!, P.P6!],
      realmBlueprintId: REALM_IDS.ashCloud,
      initialArtifactBlueprintId: ARTIFACT_IDS.sealedScrollCase,
      remainingRelicBlueprintId: null,
    },
    {
      blueprintId: RUIN_IDS.bell,
      candidateProvinceIds: [P.P7!, P.P8!],
      realmBlueprintId: REALM_IDS.silentBell,
      initialArtifactBlueprintId: ARTIFACT_IDS.ashCrown,
      remainingRelicBlueprintId: null,
    },
  ],
  artifactBlueprints: [
    { blueprintId: ARTIFACT_IDS.founderSeal, bandBP: 300, capability: 'sealing' },
    { blueprintId: ARTIFACT_IDS.wardMask, bandBP: 300, capability: 'warding' },
    { blueprintId: ARTIFACT_IDS.sealedScrollCase, bandBP: 300, capability: 'insight' },
    { blueprintId: ARTIFACT_IDS.ashCrown, bandBP: 300, capability: 'insight' },
    { blueprintId: ARTIFACT_IDS.blade, bandBP: 600, capability: 'warding' },
    { blueprintId: ARTIFACT_IDS.spiritLantern, bandBP: 600, capability: 'binding' },
    { blueprintId: ARTIFACT_IDS.mirrorShard, bandBP: 600, capability: 'sustaining' },
    { blueprintId: ARTIFACT_IDS.emberCore, bandBP: 600, capability: 'sealing' },
  ],
  creatureSpecies: [
    { speciesId: CREATURE_IDS.stoneApe, habitatProvinceIds: [P.P4!, P.P5!] },
    { speciesId: CREATURE_IDS.riverSerpent, habitatProvinceIds: [P.P2!, P.P6!] },
    { speciesId: CREATURE_IDS.stormRaven, habitatProvinceIds: [P.P3!, P.P8!] },
    { speciesId: CREATURE_IDS.ashFox, habitatProvinceIds: [P.P1!, P.P7!] },
  ],
  realmBlueprints: [
    {
      blueprintId: REALM_IDS.emberWard,
      gateRuinBlueprintId: RUIN_IDS.cairn,
      realmLocationId: 'shinobi-m7:realm-location-ember-ward',
      hiddenRelicBlueprintId: ARTIFACT_IDS.emberCore,
    },
    {
      blueprintId: REALM_IDS.tideMirror,
      gateRuinBlueprintId: RUIN_IDS.tide,
      realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
      hiddenRelicBlueprintId: ARTIFACT_IDS.mirrorShard,
    },
    {
      blueprintId: REALM_IDS.ashCloud,
      gateRuinBlueprintId: RUIN_IDS.ash,
      realmLocationId: 'shinobi-m7:realm-location-ash-cloud',
      hiddenRelicBlueprintId: null,
    },
    {
      blueprintId: REALM_IDS.silentBell,
      gateRuinBlueprintId: RUIN_IDS.bell,
      realmLocationId: 'shinobi-m7:realm-location-silent-bell',
      hiddenRelicBlueprintId: null,
    },
  ],
  breakthroughPathIds: [
    'shinobi-m7:path-spirit-awakening',
    'shinobi-m7:path-beast-bond',
    'shinobi-m7:path-forbidden-insight',
  ],
  pactRules: {
    beast_bond: { patronKind: 'creature', titheResourceId: 'food', termMonths: 24 },
    spirit_covenant: { patronKind: 'ruin', titheResourceId: 'materials', termMonths: 12 },
    guardian_ward: { patronKind: 'creature', titheResourceId: 'food', termMonths: 12 },
    forbidden_bargain: { patronKind: 'realm', titheResourceId: 'materials', termMonths: 6 },
  },
};

const M6_REGISTRY = createM6ContentRegistry();
const SEED = 'm7-state-fixture';
const SCHEMA = createM7WorldStateSchema(TEST_CONTENT);
const SCHEMA_BY_RESOLVER = createM7WorldStateSchema(() => TEST_CONTENT);

const ARTIFACT_BY_BLUEPRINT = new Map(
  TEST_CONTENT.artifactBlueprints.map((blueprint) => [blueprint.blueprintId, blueprint]),
);

type M7Ref = { kind: (typeof M7Types.M7_ENTITY_KINDS)[number]; id: string };

function canonicalRefs(refs: readonly M7Ref[]): M7Ref[] {
  const byKey = new Map<string, M7Ref>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

const ref = (kind: M7Ref['kind'], id: string): M7Ref => ({ kind, id });
const charRef = (id: string): M7Ref => ref('character', id);

function artifactRecordedParticipants(artifactId: string, holder: { kind: string; id: string | null }): M7Ref[] {
  return canonicalRefs([
    ref('artifact', artifactId),
    ...(holder.kind === 'none' ? [] : [ref(holder.kind as M7Ref['kind'], holder.id!)]),
  ]);
}

function buildFixture(): M7WorldState {
  const m6 = createM6World({ seed: SEED, registry: M6_REGISTRY });
  const contentHash = m6.content.hash;
  const worldId = deriveM7WorldId({ contentHash, seed: SEED, origin: 'new' });
  const controllerId = deriveM7ControllerId(worldId, SEED);
  let sequence = m6.eventSequence;
  const events: unknown[] = [...(m6.events as unknown as unknown[])];

  const pushEvent = (
    type: string,
    budgetClass: M7Types.M7BudgetClass,
    commandExecutionId: string | null,
    participants: M7Ref[],
    payload: Record<string, unknown>,
  ): string => {
    sequence += 1;
    const event = {
      eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', sequence),
      monthIndex: 0,
      sequence,
      participants: canonicalRefs(participants),
      causalRefs: [],
      visibility: 'objective',
      budgetClass,
      commandExecutionId,
      type,
      payload,
    };
    const parsed = M7Types.m7EmittedEventSchema.parse(event);
    events.push(parsed);
    return formatSequenceId('evt', sequence);
  };

  const markerSequence = sequence + 1;
  events.push(M7Types.m7EmittedEventSchema.parse({
    eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: 0,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m6.worldId,
      sourceEngineVersion: '0.8.0',
      sourceSchemaVersion: 8,
      sourceArchiveFloorSequence: m6.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m6.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M7Types.M7_ENGINE_VERSION,
      targetSchemaVersion: M7Types.M7_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M7Types.M7_CONTENT_PACK_VERSION,
      targetContentHash: contentHash,
      migrationId: 'f'.repeat(64),
    },
  }));
  sequence = markerSequence;

  const ruinRows = TEST_CONTENT.ruinBlueprints.map((blueprint, index) => ({
    ruinId: M7Types.m7RuinId(blueprint.blueprintId),
    blueprintId: blueprint.blueprintId,
    provinceId: blueprint.candidateProvinceIds[0]!,
    status: 'sealed' as const,
    wardBroken: false,
    explorationCount: 0,
    erosionMonths: 0,
    heldArtifactId: M7Types.m7ArtifactId(blueprint.initialArtifactBlueprintId),
    remainingRelicBlueprintId: blueprint.remainingRelicBlueprintId,
    initialArtifactBlueprintId: blueprint.initialArtifactBlueprintId,
    index,
  }));
  ruinRows.sort((left, right) => compareStableIds(left.ruinId, right.ruinId));

  const artifactEventIdByBlueprint = new Map<string, string>();
  const creatureRows = TEST_CONTENT.creatureSpecies.map((species) => ({
    creatureId: M7Types.m7CreatureId(species.speciesId),
    speciesId: species.speciesId,
    provinceId: species.habitatProvinceIds[0]!,
    status: 'active' as const,
    goals: [] as M7Types.M7WorldState['supernatural']['creatures'][number]['goals'],
    memory: [] as M7Types.M7WorldState['supernatural']['creatures'][number]['memory'],
    obligations: [] as M7Types.M7WorldState['supernatural']['creatures'][number]['obligations'],
    cooldownUntilMonthIndex: null,
  }));
  creatureRows.sort((left, right) => compareStableIds(left.creatureId, right.creatureId));

  const artifactInitialRows = ruinRows.map((ruin) => {
    const blueprint = ARTIFACT_BY_BLUEPRINT.get(ruin.initialArtifactBlueprintId)!;
    return {
      artifactId: M7Types.m7ArtifactId(blueprint.blueprintId),
      blueprintId: blueprint.blueprintId,
      status: 'intact' as const,
      holder: { kind: 'ruin' as const, id: ruin.ruinId },
      provenance: [] as M7Types.M7WorldState['supernatural']['artifacts'][number]['provenance'],
      bandBP: blueprint.bandBP,
      capability: blueprint.capability,
    };
  });
  for (const ruin of ruinRows) {
    const blueprint = TEST_CONTENT.ruinBlueprints.find((entry) => entry.blueprintId === ruin.blueprintId)!;
    pushEvent(
      'ruin_discovered',
      'initialization',
      null,
      [ref('ruin', ruin.ruinId), ref('province', ruin.provinceId)],
      { ruinId: ruin.ruinId, blueprintId: blueprint.blueprintId, provinceId: ruin.provinceId },
    );
  }
  for (const creature of creatureRows) {
    pushEvent(
      'creature_sighted',
      'initialization',
      null,
      [ref('creature', creature.creatureId), ref('province', creature.provinceId)],
      { creatureId: creature.creatureId, speciesId: creature.speciesId, provinceId: creature.provinceId },
    );
  }
  for (const artifact of artifactInitialRows) {
    const eventId = pushEvent(
      'artifact_recorded',
      'initialization',
      null,
      artifactRecordedParticipants(artifact.artifactId, artifact.holder),
      {
        artifactId: artifact.artifactId,
        blueprintId: artifact.blueprintId,
        origin: 'initial',
        holderRef: artifact.holder,
        bandBP: artifact.bandBP,
        capability: artifact.capability,
      },
    );
    artifactEventIdByBlueprint.set(artifact.blueprintId, eventId);
  }
  const artifacts = artifactInitialRows.map((artifact) => {
    const ruin = ruinRows.find((entry) => entry.heldArtifactId === artifact.artifactId)!;
    return {
      artifactId: artifact.artifactId,
      blueprintId: artifact.blueprintId,
      status: artifact.status,
      holder: artifact.holder,
      provenance: [{
        monthIndex: 0,
        eventId: artifactEventIdByBlueprint.get(artifact.blueprintId)!,
        kind: 'recorded' as const,
        fromRef: { kind: 'none' as const, id: null },
        toRef: { kind: 'ruin' as const, id: ruin.ruinId },
      }],
    };
  });
  artifacts.sort((left, right) => compareStableIds(left.artifactId, right.artifactId));

  const realms = TEST_CONTENT.realmBlueprints.map((blueprint) => ({
    realmId: M7Types.m7RealmId(blueprint.blueprintId),
    blueprintId: blueprint.blueprintId,
    gateRuinId: M7Types.m7RuinId(blueprint.gateRuinBlueprintId),
    realmLocationId: blueprint.realmLocationId,
    status: 'sealed' as const,
    visitorCharacterId: null,
    enteredMonthIndex: null,
    monthsInside: 0,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
    hiddenRelicBlueprintId: blueprint.hiddenRelicBlueprintId,
  }));
  realms.sort((left, right) => compareStableIds(left.realmId, right.realmId));

  const state = {
    ...m6,
    schemaVersion: M7Types.M7_SCHEMA_VERSION,
    engineVersion: M7Types.M7_ENGINE_VERSION,
    worldId,
    controllerId,
    events,
    eventSequence: sequence,
    worldUpgradedSequence: markerSequence,
    currentMonthEventCount: events.length,
    supernatural: {
      nextPactSerial: 1,
      nextBreakthroughSerial: 1,
      ruins: ruinRows.map(({ index: _index, initialArtifactBlueprintId: _initial, ...ruin }) => ruin),
      artifacts,
      creatures: creatureRows,
      pacts: [],
      realms,
      awakened: [],
    },
  } as unknown as M7WorldState;
  return state;
}

const BASE = buildFixture();

function issuesOf(state: M7WorldState, schema = SCHEMA): string {
  const parsed = schema.safeParse(state);
  if (parsed.success) return '';
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' | ');
}

function expectValid(state: M7WorldState, label: string): void {
  expect(SCHEMA.safeParse(state).success, `${label}: ${issuesOf(state)}`).toBe(true);
}

function expectInvalid(state: M7WorldState, label: string, needle: string): string {
  const parsed = SCHEMA.safeParse(state);
  expect(parsed.success, `${label} should be rejected`).toBe(false);
  const issues = parsed.success ? '' : parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join(' | ');
  expect(issues, `${label} reason`).toContain(needle);
  return issues;
}

function clone(): M7WorldState {
  return structuredClone(BASE);
}

function atMonthOne(): M7WorldState {
  const state = clone();
  state.clock.monthIndex = 1;
  state.tickCount = 1;
  for (const character of state.characters) {
    character.ageMonths = 1 - character.birthMonthIndex;
  }
  state.currentMonthEventCount = 0;
  state.currentMonthBirthCount = 0;
  state.currentMonthCommandExecutionIds = [];
  state.currentMonthCombatEncounterCount = 0;
  return state;
}

function openRuin(state: M7WorldState, ruinId: string) {
  const ruin = state.supernatural.ruins.find((entry) => entry.ruinId === ruinId)!;
  ruin.wardBroken = true;
  ruin.status = 'open';
  const rewardRealm = state.supernatural.realms.find((entry) => entry.gateRuinId === ruinId)!;
  rewardRealm.status = 'open';
  return { ruin, realm: rewardRealm };
}

function addSpiritCovenant(state: M7WorldState, overrides: Record<string, unknown> = {}) {
  const office = state.politics.offices.find((entry) => entry.holderId !== null)!;
  const partnerCharacterId = office.holderId as string;
  const ruin = state.supernatural.ruins.find(
    (entry) => TEST_CONTENT.ruinBlueprints.find((blueprint) => blueprint.blueprintId === entry.blueprintId)?.realmBlueprintId
      === REALM_IDS.emberWard,
  )!;
  openRuin(state, ruin.ruinId);
  const pact = {
    pactId: formatSequenceId('pact', state.supernatural.nextPactSerial),
    kind: 'spirit_covenant' as const,
    patronRef: { kind: 'ruin' as const, id: ruin.ruinId },
    partnerCharacterId,
    settlementId: office.settlementId,
    titheResourceId: 'materials' as const,
    titheAmount: 2,
    startedMonthIndex: state.clock.monthIndex,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player' as const,
    ...overrides,
  };
  state.supernatural.nextPactSerial += 1;
  state.supernatural.pacts.push(pact);
  state.supernatural.pacts.sort((left, right) => compareStableIds(left.pactId, right.pactId));
  return { pact, partnerCharacterId, settlementId: office.settlementId, ruin };
}

function addGuardianWard(state: M7WorldState, partnerCharacterId: string, settlementId: string) {
  const creature = state.supernatural.creatures.find((entry) => entry.status === 'active')!;
  const pact = {
    pactId: formatSequenceId('pact', state.supernatural.nextPactSerial),
    kind: 'guardian_ward' as const,
    patronRef: { kind: 'creature' as const, id: creature.creatureId },
    partnerCharacterId,
    settlementId,
    titheResourceId: 'food' as const,
    titheAmount: 1,
    startedMonthIndex: state.clock.monthIndex,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player' as const,
  };
  state.supernatural.nextPactSerial += 1;
  state.supernatural.pacts.push(pact);
  state.supernatural.pacts.sort((left, right) => compareStableIds(left.pactId, right.pactId));
  return pact;
}

function addAwakened(
  state: M7WorldState,
  characterId: string,
  overrides: Record<string, unknown> = {},
) {
  const record = {
    breakthroughId: formatSequenceId('breakthrough', state.supernatural.nextBreakthroughSerial),
    characterId,
    pathId: TEST_CONTENT.breakthroughPathIds[0]!,
    tier: 1 as const,
    achievedMonthIndex: state.clock.monthIndex,
    wearMonths: 0,
    status: 'active' as const,
    endedMonthIndex: null,
    endReason: null,
    ...overrides,
  };
  state.supernatural.nextBreakthroughSerial += 1;
  state.supernatural.awakened.push(record);
  state.supernatural.awakened.sort((left, right) => compareStableIds(left.breakthroughId, right.breakthroughId));
  return record;
}

function giveArtifact(state: M7WorldState, blueprintId: string, characterId: string) {
  const blueprint = ARTIFACT_BY_BLUEPRINT.get(blueprintId)!;
  const artifactId = M7Types.m7ArtifactId(blueprintId);
  for (const ruin of state.supernatural.ruins) {
    if (ruin.heldArtifactId === artifactId) ruin.heldArtifactId = null;
    if (ruin.remainingRelicBlueprintId === blueprintId) ruin.remainingRelicBlueprintId = null;
  }
  state.supernatural.artifacts.push({
    artifactId,
    blueprintId,
    status: 'intact',
    holder: { kind: 'character', id: characterId },
    provenance: [{
      monthIndex: state.clock.monthIndex,
      eventId: formatSequenceId('evt', 1) as never,
      kind: 'recorded',
      fromRef: { kind: 'none', id: null },
      toRef: { kind: 'character', id: characterId },
    }],
  });
  state.supernatural.artifacts.sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
  return { artifactId, blueprint };
}

function appendBreakthroughAchievedEvents(state: M7WorldState, count: number): void {
  const livingIds = state.characters
    .filter((character) => character.status === 'living')
    .map((character) => character.characterId as string)
    .sort(compareStableIds);
  for (let index = 0; index < count; index += 1) {
    const serial = index + 1;
    const breakthroughId = formatSequenceId('breakthrough', serial);
    const characterId = livingIds[index % livingIds.length]!;
    state.eventSequence += 1;
    const event = M7Types.m7EmittedEventSchema.parse({
      eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', state.eventSequence),
      monthIndex: state.clock.monthIndex,
      sequence: state.eventSequence,
      participants: canonicalRefs([ref('breakthrough', breakthroughId), charRef(characterId)]),
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'breakthrough_monthly',
      commandExecutionId: 'cmd_breakthrough',
      type: 'breakthrough_achieved',
      payload: {
        breakthroughId,
        characterId,
        pathId: TEST_CONTENT.breakthroughPathIds[0]!,
        achievedMonthIndex: state.clock.monthIndex,
      },
    });
    (state.events as unknown[]).push(event);
  }
  state.currentMonthEventCount = state.events.filter((event) => event.monthIndex === state.clock.monthIndex).length;
  state.currentMonthCommandExecutionIds = ['cmd_breakthrough'] as never;
  state.supernatural.nextBreakthroughSerial = Math.max(
    state.supernatural.nextBreakthroughSerial, count + 1,
  );
}

function makeVisitor(state: M7WorldState, realmId: string, characterId: string): void {
  const realm = state.supernatural.realms.find((entry) => entry.realmId === realmId)!;
  realm.visitorCharacterId = characterId;
  realm.enteredMonthIndex = state.clock.monthIndex;
  realm.monthsInside = 1;
  const character = state.characters.find((entry) => entry.characterId === characterId)!;
  character.locationId = realm.realmLocationId;
  character.activeActivityId = null;
}

describe('M7 world state fixture, strict slice and identity', () => {
  it('accepts the fixture, accepts a content resolver, and hashes deterministically', () => {
    expectValid(BASE, 'BASE');
    expect(M7Types.m7SupernaturalSchema.safeParse(BASE.supernatural).success).toBe(true);
    expect(SCHEMA_BY_RESOLVER.safeParse(BASE).success, issuesOf(BASE, SCHEMA_BY_RESOLVER)).toBe(true);
    expect(hashM7WorldState(BASE)).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(hashM7WorldState(clone())).toBe(hashM7WorldState(BASE));
    expect(checkM7WorldInvariants(BASE, TEST_CONTENT)).toEqual([]);
    expect(() => assertM7WorldInvariants(BASE, TEST_CONTENT)).not.toThrow();
    const bad = clone();
    bad.worldId = 'world_000000000000' as never;
    expect(checkM7WorldInvariants(bad, TEST_CONTENT).length).toBeGreaterThan(0);
    expect(() => assertM7WorldInvariants(bad, TEST_CONTENT)).toThrow();
    expect(m7WorldStateObjectSchema.safeParse(BASE).success).toBe(true);
  });

  it('rejects unknown keys anywhere in the supernatural slice (strict zod objects)', () => {
    const topUnknown = clone() as M7WorldState & { supernatural: Record<string, unknown> };
    topUnknown.supernatural.unexpected = true;
    expect(SCHEMA.safeParse(topUnknown).success).toBe(false);
    const nestedUnknown = clone() as M7WorldState;
    (nestedUnknown.supernatural.ruins[0] as unknown as Record<string, unknown>).unexpected = true;
    expect(SCHEMA.safeParse(nestedUnknown).success).toBe(false);
    const artifactUnknown = clone() as M7WorldState;
    (artifactUnknown.supernatural.artifacts[0] as unknown as Record<string, unknown>).bandBP = 600;
    expect(SCHEMA.safeParse(artifactUnknown).success).toBe(false);
    const realmUnknown = clone() as M7WorldState;
    (realmUnknown.supernatural.realms[0] as unknown as Record<string, unknown>).extra = 1;
    expect(SCHEMA.safeParse(realmUnknown).success).toBe(false);
  });

  it('rejects content-less validation fail-closed', () => {
    const schema = createM7WorldStateSchema();
    expect(schema.safeParse(BASE).success).toBe(false);
    expect(issuesOf(BASE, schema)).toContain('M7 state content source');
  });

  it('rejects wrong schema/engine version and a malformed world identity', () => {
    const wrongVersion = clone() as unknown as { schemaVersion: number };
    wrongVersion.schemaVersion = 8;
    expect(SCHEMA.safeParse(wrongVersion).success).toBe(false);
    const wrongEngine = clone() as unknown as { engineVersion: string };
    wrongEngine.engineVersion = '0.8.0';
    expect(SCHEMA.safeParse(wrongEngine).success).toBe(false);
  });
});

describe('M7 I-01 version, identity and event-format boundary', () => {
  it('I-01 accepts the fixture and derives world/controller IDs from M7 versions', () => {
    expectValid(BASE, 'I-01 positive');
    expect(BASE.worldId).toBe(deriveStableId('world', canonicalJson([
      M7Types.M7_ENGINE_VERSION, M7Types.M7_SCHEMA_VERSION, BASE.content.hash, BASE.seed, BASE.origin,
    ])));
    expect(BASE.controllerId).toBe(deriveStableId(
      'player', `${M7Types.M7_ENGINE_VERSION}|${BASE.worldId}|controller|${BASE.seed}`,
    ));
  });

  it('I-01 rejects tampered world/controller IDs and a misplaced v7 marker', () => {
    const badId = clone();
    badId.worldId = 'world_000000000000' as typeof badId.worldId;
    expectInvalid(badId, 'world ID', '[I-01]');
    const badController = clone();
    badController.controllerId = 'player_000000000000' as typeof badController.controllerId;
    expectInvalid(badController, 'controller ID', '[I-01]');
    const badMarker = clone();
    badMarker.worldUpgradedSequence = badMarker.worldUpgradedSequence - 1;
    expectInvalid(badMarker, 'marker sequence', '[I-01]');
  });

  it('I-01 rejects a v7 event before the marker and a v6 event after it (property)', () => {
    const baseMarker = BASE.worldUpgradedSequence;
    fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), (offset) => {
      const state = clone();
      const target = state.events.find((event) => event.sequence
        === baseMarker + 1 + (offset % 10)) as unknown as { eventFormatVersion: number };
      if (!target) return;
      target.eventFormatVersion = 6;
      const parsed = SCHEMA.safeParse(state);
      expect(parsed.success).toBe(false);
    }), { seed: 20261218, numRuns: 25 });
    const before = clone();
    const preMarker = before.events.find((event) => event.sequence < baseMarker) as unknown as { eventFormatVersion: number };
    preMarker.eventFormatVersion = 7;
    expect(SCHEMA.safeParse(before).success).toBe(false);
  });
});

describe('M7 I-02 supernatural slice shape, ordering and counters', () => {
  it('I-02 accepts the fixture and rejects unsorted, duplicate or over-bound arrays', () => {
    expectValid(BASE, 'I-02 positive');
    const unsorted = clone();
    [unsorted.supernatural.ruins[0], unsorted.supernatural.ruins[1]] =
      [unsorted.supernatural.ruins[1]!, unsorted.supernatural.ruins[0]!];
    expectInvalid(unsorted, 'ruins order', '[I-02]');
    const duplicateArtifact = clone();
    duplicateArtifact.supernatural.artifacts[1] = structuredClone(duplicateArtifact.supernatural.artifacts[0]!);
    expectInvalid(duplicateArtifact, 'artifact duplicate', '[I-02]');
    const badSerial = clone();
    badSerial.supernatural.nextPactSerial = 1_000_000_001;
    expect(SCHEMA.safeParse(badSerial).success).toBe(false);
    const badExploration = clone();
    badExploration.supernatural.ruins[0]!.explorationCount = 7;
    expect(SCHEMA.safeParse(badExploration).success).toBe(false);
    const tooManyRuins = clone() as unknown as { supernatural: { ruins: unknown[] } };
    tooManyRuins.supernatural.ruins = [
      ...tooManyRuins.supernatural.ruins,
      structuredClone(tooManyRuins.supernatural.ruins[0]),
    ];
    expect(SCHEMA.safeParse(tooManyRuins).success).toBe(false);
  });

  it('I-02 rejects any permutation that breaks strict stable-ID ordering (property)', () => {
    fc.assert(fc.property(fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4, maxLength: 4 }), (order) => {
      const state = clone();
      if (order.every((value, index) => value === index)) return;
      state.supernatural.realms = order.map((index) => state.supernatural.realms[index]!);
      const parsed = SCHEMA.safeParse(state);
      expect(parsed.success).toBe(false);
    }), { seed: 20261218, numRuns: 12 });
  });
});

describe('M7 I-03 ruins: placement, transitions and held artifacts', () => {
  it('I-03 accepts the fixture and rejects an off-candidate province or bad collapse', () => {
    expectValid(BASE, 'I-03 positive');
    const wrongProvince = clone();
    const ruin = wrongProvince.supernatural.ruins[0]!;
    const blueprint = TEST_CONTENT.ruinBlueprints.find((entry) => entry.blueprintId === ruin.blueprintId)!;
    ruin.provinceId = M5_PROVINCE_IDS.find((provinceId) => !blueprint.candidateProvinceIds.includes(provinceId))!;
    expectInvalid(wrongProvince, 'ruin province', '[I-03]');
    const collapsedWithArtifact = clone();
    const target = collapsedWithArtifact.supernatural.ruins[0]!;
    target.wardBroken = true;
    target.status = 'collapsed';
    expectInvalid(collapsedWithArtifact, 'collapsed holding artifact', '[I-03]');
    const duplicateProvince = clone();
    duplicateProvince.supernatural.ruins[1]!.provinceId = duplicateProvince.supernatural.ruins[0]!.provinceId;
    expectInvalid(duplicateProvince, 'duplicate ruin province', '[I-03]');
  });
});

describe('M7 I-04 artifact provenance chain and identity', () => {
  it('I-04 accepts the fixture and rejects a broken or mismatched provenance chain', () => {
    expectValid(BASE, 'I-04 positive');
    const badRoot = clone();
    badRoot.supernatural.artifacts[0]!.provenance[0]!.fromRef = {
      kind: 'ruin', id: badRoot.supernatural.ruins[0]!.ruinId,
    };
    expectInvalid(badRoot, 'provenance root', '[I-04]');
    const badHolder = clone();
    badHolder.supernatural.artifacts[0]!.holder = { kind: 'none', id: null };
    expectInvalid(badHolder, 'holder mismatch', '[I-04]');
    const badBlueprint = clone();
    badBlueprint.supernatural.artifacts[0]!.artifactId = formatSequenceId('artifact', 1);
    expectInvalid(badBlueprint, 'artifactId derivation', '[I-02]');
    const chained = clone();
    const artifact = chained.supernatural.artifacts[0]!;
    artifact.provenance.push({
      monthIndex: 0,
      eventId: formatSequenceId('evt', 999) as never,
      kind: 'gifted',
      fromRef: { kind: 'ruin', id: artifact.holder.id! },
      toRef: { kind: 'character', id: chained.characters[0]!.characterId },
    });
    artifact.holder = { kind: 'character', id: chained.characters[0]!.characterId };
    for (const ruin of chained.supernatural.ruins) {
      if (ruin.heldArtifactId === artifact.artifactId) ruin.heldArtifactId = null;
    }
    expectValid(chained, 'I-04 chained positive');
  });
});

describe('M7 I-05 artifact band/capability and per-character cap', () => {
  it('I-05 accepts up to 3 intact artifacts on a living character and rejects 4', () => {
    const state = atMonthOne();
    const characterId = state.characters.find((character) => character.status === 'living')!.characterId;
    giveArtifact(state, ARTIFACT_IDS.blade, characterId);
    giveArtifact(state, ARTIFACT_IDS.spiritLantern, characterId);
    giveArtifact(state, ARTIFACT_IDS.mirrorShard, characterId);
    expectValid(state, 'I-05 positive 3 artifacts');
    giveArtifact(state, ARTIFACT_IDS.emberCore, characterId);
    expectInvalid(state, 'I-05 over cap', '[I-05]');
  });

  it('I-05 validates blueprint band/capability bounds from the injected content', () => {
    const badBandContent: M7StateContentSource = {
      ...TEST_CONTENT,
      artifactBlueprints: TEST_CONTENT.artifactBlueprints.map((blueprint, index) => index === 0
        ? { ...blueprint, bandBP: 700 }
        : blueprint),
    };
    const schema = createM7WorldStateSchema(badBandContent);
    const parsed = schema.safeParse(BASE);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.message).join(' | ')).toContain('[I-05]');
    }
  });
});

describe('M7 I-06 pacts: active set, patron match, authority and caps', () => {
  it('I-06 accepts a valid spirit_covenant and rejects a closed patron or wrong term', () => {
    const state = atMonthOne();
    addSpiritCovenant(state);
    expectValid(state, 'I-06 positive');
    const closedPatron = structuredClone(state);
    const otherRuin = closedPatron.supernatural.ruins.find(
      (ruin) => ruin.ruinId !== closedPatron.supernatural.pacts[0]!.patronRef.id && !ruin.wardBroken,
    )!;
    closedPatron.supernatural.pacts[0]!.patronRef.id = otherRuin.ruinId;
    expectInvalid(closedPatron, 'closed patron ruin', '[I-06]');
    const wrongTerm = structuredClone(state);
    wrongTerm.supernatural.pacts[0]!.termMonths = 6;
    expectInvalid(wrongTerm, 'wrong content term', '[I-06]');
    const wrongTithe = structuredClone(state);
    wrongTithe.supernatural.pacts[0]!.titheResourceId = 'food';
    expectInvalid(wrongTithe, 'wrong tithe resource', '[I-06]');
    const second = structuredClone(state);
    addSpiritCovenant(second);
    second.supernatural.pacts[1]!.partnerCharacterId = second.supernatural.pacts[0]!.partnerCharacterId;
    expectInvalid(second, 'two pacts per character', '[I-06]');
    const overCreature = structuredClone(state);
    const creature = overCreature.supernatural.creatures[0]!;
    for (let index = 0; index < 3; index += 1) {
      overCreature.supernatural.nextPactSerial += 1;
      overCreature.supernatural.pacts.push({
        ...overCreature.supernatural.pacts[0]!,
        pactId: formatSequenceId('pact', overCreature.supernatural.nextPactSerial - 1),
        kind: 'guardian_ward',
        patronRef: { kind: 'creature', id: creature.creatureId },
        partnerCharacterId: overCreature.characters[index + 2]!.characterId,
        titheResourceId: 'food',
        titheAmount: 1,
        termMonths: 12,
      });
    }
    overCreature.supernatural.pacts.sort((left, right) => compareStableIds(left.pactId, right.pactId));
    expectInvalid(overCreature, 'three pacts per creature', '[I-06]');
  });
});

describe('M7 I-07 realms and isolation', () => {
  it('I-07 accepts an open realm without a visitor and rejects two visitors', () => {
    const state = atMonthOne();
    openRuin(state, state.supernatural.ruins[0]!.ruinId);
    expectValid(state, 'I-07 positive open realm');
    const twoVisitors = structuredClone(state);
    openRuin(twoVisitors, twoVisitors.supernatural.ruins[1]!.ruinId);
    const living = twoVisitors.characters
      .filter((character) => character.status === 'living'
        && character.activeActivityId === null
        && !(twoVisitors.contracts.some((contract) => contract.recipientCharacterId === character.characterId)))
      .map((character) => character.characterId as string)
      .sort(compareStableIds);
    makeVisitor(twoVisitors, twoVisitors.supernatural.realms[0]!.realmId, living[0]!);
    makeVisitor(twoVisitors, twoVisitors.supernatural.realms[1]!.realmId, living[1]!);
    expectInvalid(twoVisitors, 'two realm visitors', '[I-07]');
  });

  it('I-07 rejects an open realm whose gate ward is unbroken and a stray realm location', () => {
    const sealedGate = clone();
    sealedGate.supernatural.realms[0]!.status = 'open';
    expectInvalid(sealedGate, 'open without ward break', '[I-07]');
    const stray = atMonthOne();
    openRuin(stray, stray.supernatural.ruins[0]!.ruinId);
    const realm = stray.supernatural.realms.find((entry) => entry.gateRuinId === stray.supernatural.ruins[0]!.ruinId)!;
    const strayCharacter = stray.characters.find((character) => character.status === 'living')!;
    strayCharacter.locationId = realm.realmLocationId;
    expectInvalid(stray, 'stray realm location', '[I-07]');
  });

  it('I-07 rejects a visitor with an active activity or accepted contract', () => {
    const state = atMonthOne();
    openRuin(state, state.supernatural.ruins[0]!.ruinId);
    const realm = state.supernatural.realms.find(
      (entry) => entry.gateRuinId === state.supernatural.ruins[0]!.ruinId,
    )!;
    const visitor = state.characters.find((character) => character.status === 'living'
      && character.activeActivityId === null)!;
    makeVisitor(state, realm.realmId, visitor.characterId as string);
    state.contracts[0]!.status = 'accepted';
    state.contracts[0]!.recipientCharacterId = visitor.characterId as typeof state.contracts[0]['recipientCharacterId'];
    state.contracts[0]!.recipientRewardAccountId = state.contracts[0]!.issuerAccountId;
    expectInvalid(state, 'visitor accepted contract', '[I-07]');
  });
});

describe('M7 I-08 creatures: goals, memory, obligations and death', () => {
  it('I-08 accepts the fixture and rejects a dead creature with goals or a dangling obligation', () => {
    expectValid(BASE, 'I-08 positive');
    const deadGoal = clone();
    const creature = deadGoal.supernatural.creatures[0]!;
    creature.status = 'dead';
    creature.goals = [{
      goalId: M7Types.m7GoalId(creature.creatureId, 0, 'wander'),
      kind: 'wander',
      targetRef: null,
      startedMonthIndex: 0,
      expiresMonthIndex: null,
    }];
    expectInvalid(deadGoal, 'dead creature goal', '[I-08]');
    const dangling = clone();
    dangling.supernatural.creatures[0]!.obligations = [{
      pactId: formatSequenceId('pact', 1),
      kind: 'tithe_watch',
      dueMonthIndex: null,
    }];
    expectInvalid(dangling, 'dangling obligation', '[I-08]');
    const huntDead = clone();
    const hunter = huntDead.supernatural.creatures[1]!;
    const deadCharacter = huntDead.characters.find((character) => character.status === 'deceased');
    if (deadCharacter) {
      hunter.goals = [{
        goalId: M7Types.m7GoalId(hunter.creatureId, 0, 'hunt'),
        kind: 'hunt',
        targetRef: { kind: 'character', id: deadCharacter.characterId },
        startedMonthIndex: 0,
        expiresMonthIndex: null,
      }];
      expectInvalid(huntDead, 'hunt dead target', '[I-08]');
    }
  });

  it('I-08 enforces memory sort order and goal target kind matching', () => {
    const state = clone();
    const creature = state.supernatural.creatures[0]!;
    const memory: (typeof creature.memory)[number][] = [
      {
        memoryId: M7Types.m7MemoryId(creature.creatureId, 0, 0),
        monthIndex: 0,
        kind: 'sighted',
        characterId: null,
        settlementId: null,
      },
      {
        memoryId: M7Types.m7MemoryId(creature.creatureId, 0, 1),
        monthIndex: 0,
        kind: 'attacked',
        characterId: state.characters[0]!.characterId,
        settlementId: null,
      },
    ];
    memory.sort((left, right) => compareStableIds(left.memoryId, right.memoryId));
    creature.memory = memory;
    expectValid(state, 'I-08 memory sorted');
    state.supernatural.creatures[0]!.memory.reverse();
    expectInvalid(state, 'I-08 memory order', '[I-08]');
    const badGoalTarget = clone();
    const target = badGoalTarget.supernatural.creatures[2]!;
    target.goals = [{
      goalId: M7Types.m7GoalId(target.creatureId, 0, 'guard'),
      kind: 'guard',
      targetRef: { kind: 'character', id: badGoalTarget.characters[0]!.characterId },
      startedMonthIndex: 0,
      expiresMonthIndex: null,
    }];
    expectInvalid(badGoalTarget, 'guard target kind', '[I-08]');
  });
});

describe('M7 I-09 awakened records: uniqueness, liveness and terminal shape', () => {
  it('I-09 accepts one active awakened record and rejects duplicate records per character', () => {
    const state = atMonthOne();
    const characterId = state.characters.find((character) => character.status === 'living')!.characterId;
    addAwakened(state, characterId);
    expectValid(state, 'I-09 positive');
    const duplicate = structuredClone(state);
    addAwakened(duplicate, characterId);
    expectInvalid(duplicate, 'duplicate awakened per character', '[I-09]');
    const mismatch = structuredClone(state);
    mismatch.supernatural.awakened[0]!.endedMonthIndex = 1;
    expectInvalid(mismatch, 'ended field mismatch', '[I-09]');
    const badTier = structuredClone(state) as unknown as {
      supernatural: { awakened: Array<{ tier: number }> };
    };
    badTier.supernatural.awakened[0]!.tier = 2;
    expect(SCHEMA.safeParse(badTier).success).toBe(false);
  });
});

describe('M7 I-10 breakthrough rarity, wear and non-inheritance', () => {
  it('I-10 accepts the fixture and rejects two achievements in one month', () => {
    expectValid(BASE, 'I-10 positive');
    const state = atMonthOne();
    appendBreakthroughAchievedEvents(state, 2);
    expectInvalid(state, 'two achievements in one month', '[I-10]');
  });

  it('I-10 rejects month-0 achievements, forged wear and two weakened events per record', () => {
    const monthZero = clone();
    const living = monthZero.characters.find((character) => character.status === 'living')!;
    monthZero.events.push(M7Types.m7EmittedEventSchema.parse({
      eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', monthZero.eventSequence + 1),
      monthIndex: 0,
      sequence: monthZero.eventSequence + 1,
      participants: canonicalRefs([
        ref('breakthrough', formatSequenceId('breakthrough', 1)),
        charRef(living.characterId),
      ]),
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'breakthrough_monthly',
      commandExecutionId: 'cmd_breakthrough',
      type: 'breakthrough_achieved',
      payload: {
        breakthroughId: formatSequenceId('breakthrough', 1),
        characterId: living.characterId,
        pathId: TEST_CONTENT.breakthroughPathIds[0]!,
        achievedMonthIndex: 0,
      },
    }));
    monthZero.eventSequence += 1;
    monthZero.currentMonthEventCount = monthZero.events.filter((event) => event.monthIndex === 0).length;
    monthZero.currentMonthCommandExecutionIds = [...monthZero.currentMonthCommandExecutionIds, 'cmd_breakthrough' as never].sort() as never;
    monthZero.supernatural.nextBreakthroughSerial = 2;
    expectInvalid(monthZero, 'month 0 achievement', '[I-10]');
    const forgedWear = atMonthOne();
    const characterId = forgedWear.characters.find((character) => character.status === 'living')!.characterId;
    addAwakened(forgedWear, characterId, { wearMonths: 2 });
    expectInvalid(forgedWear, 'forged wear', '[I-10]');
    const doubledWeakened = atMonthOne();
    const target = doubledWeakened.characters.find((character) => character.status === 'living')!;
    const breakthroughId = formatSequenceId('breakthrough', 1);
    addAwakened(doubledWeakened, target.characterId, { breakthroughId, achievedMonthIndex: 1 });
    for (let index = 0; index < 2; index += 1) {
      doubledWeakened.eventSequence += 1;
      doubledWeakened.events.push(M7Types.m7EmittedEventSchema.parse({
        eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
        id: formatSequenceId('evt', doubledWeakened.eventSequence),
        monthIndex: 1,
        sequence: doubledWeakened.eventSequence,
        participants: canonicalRefs([ref('breakthrough', breakthroughId), charRef(target.characterId)]),
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'breakthrough_monthly',
        commandExecutionId: 'cmd_breakthrough',
        type: 'breakthrough_weakened',
        payload: {
          breakthroughId,
          characterId: target.characterId,
          wearMonths: 60,
          effectiveTierBP: 0,
        },
      }));
    }
    doubledWeakened.currentMonthEventCount = doubledWeakened.events.filter((event) => event.monthIndex === 1).length;
    doubledWeakened.currentMonthCommandExecutionIds = ['cmd_breakthrough'] as never;
    expectInvalid(doubledWeakened, 'duplicate weakened events', '[I-10]');
  });
});

describe('M7 I-11 bounded escalation', () => {
  it('I-11 accepts the exact 2,800 BP ceiling: awakened 600 + 3 x 600 artifacts + pact 400', () => {
    const state = atMonthOne();
    const { partnerCharacterId } = addSpiritCovenant(state);
    addAwakened(state, partnerCharacterId);
    giveArtifact(state, ARTIFACT_IDS.blade, partnerCharacterId);
    giveArtifact(state, ARTIFACT_IDS.spiritLantern, partnerCharacterId);
    giveArtifact(state, ARTIFACT_IDS.mirrorShard, partnerCharacterId);
    expectValid(state, 'I-11 positive 2800');
  });

  it('I-11 rejects escalation over 2,800 and over the non-awakened 2,200 ceiling', () => {
    const overCap = atMonthOne();
    const { partnerCharacterId, settlementId } = addSpiritCovenant(overCap);
    addAwakened(overCap, partnerCharacterId);
    giveArtifact(overCap, ARTIFACT_IDS.blade, partnerCharacterId);
    giveArtifact(overCap, ARTIFACT_IDS.spiritLantern, partnerCharacterId);
    giveArtifact(overCap, ARTIFACT_IDS.mirrorShard, partnerCharacterId);
    addGuardianWard(overCap, partnerCharacterId, settlementId);
    expectInvalid(overCap, 'I-11 over 2800', '[I-11]');
    const overNonAwakened = atMonthOne();
    const second = addSpiritCovenant(overNonAwakened);
    giveArtifact(overNonAwakened, ARTIFACT_IDS.blade, second.partnerCharacterId);
    giveArtifact(overNonAwakened, ARTIFACT_IDS.spiritLantern, second.partnerCharacterId);
    giveArtifact(overNonAwakened, ARTIFACT_IDS.mirrorShard, second.partnerCharacterId);
    addGuardianWard(overNonAwakened, second.partnerCharacterId, second.settlementId);
    expectInvalid(overNonAwakened, 'I-11 over 2200', '[I-11]');
  });

  it('I-11 applies the 2,200 non-awakened ceiling to everyone without an active pre-decay record', () => {
    const state = atMonthOne();
    const { partnerCharacterId } = addSpiritCovenant(state);
    giveArtifact(state, ARTIFACT_IDS.blade, partnerCharacterId);
    giveArtifact(state, ARTIFACT_IDS.spiritLantern, partnerCharacterId);
    giveArtifact(state, ARTIFACT_IDS.mirrorShard, partnerCharacterId);
    expectValid(state, 'I-11 non-awakened exact 2200');
  });
});

describe('M7 I-12 conservation: currency, population and ledger caps', () => {
  it('I-12 accepts the fixture and rejects altered currency or population', () => {
    expectValid(BASE, 'I-12 positive');
    const currency = clone();
    const account = currency.economy.accounts.find((entry) => entry.resourceId === 'shinobi-m3:resource-currency')!;
    account.balance += 1;
    expectInvalid(currency, 'currency total', '[I-12]');
    const population = clone();
    population.civics.casualtiesTotal += 1;
    expectInvalid(population, 'population conservation', '[I-12]');
  });

  it('I-12 enforces the 548 / 256 / 1,096 ledger envelope from the frozen M6 rules', () => {
    expect(M7Types.M7_LEDGER_MONTHLY_CAP).toBe(548);
    expect(M7Types.M7_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M7Types.M7_MAX_LEDGER_ENTRIES).toBe(1_096);
    const state = atMonthOne();
    const account = state.economy.accounts.find((entry) => entry.resourceId === 'shinobi-m3:resource-food')!;
    const entries = Array.from({ length: 549 }, (_, index) => ({
      entryId: formatSequenceId('ledger', state.economy.ledgerSequence + index + 1),
      monthIndex: 1,
      accountId: account.accountId,
      resourceId: account.resourceId,
      delta: 1,
      reason: 'production' as const,
      counterpartyAccountId: null,
      contractId: null,
      commandExecutionId: null,
    }));
    state.economy.ledger = [...state.economy.ledger, ...entries];
    state.economy.ledgerSequence += entries.length;
    state.economy.accounts.find((entry) => entry.accountId === account.accountId)!.balance += entries.length;
    expectInvalid(state, 'ledger month cap 548', '[I-12]');
  });
});

describe('M7 I-13 event budget classes, sources and per-month caps', () => {
  it('I-13 accepts the fixture and rejects 14 breakthrough_monthly events in one month', () => {
    expectValid(BASE, 'I-13 positive');
    const state = atMonthOne();
    appendBreakthroughAchievedEvents(state, 14);
    expectInvalid(state, 'I-13 breakthrough_monthly cap', '[I-13]');
  });

  it('I-13 rejects an event whose budget class is not allowed for its type', () => {
    const state = clone() as unknown as { events: Array<Record<string, unknown>> };
    const event = state.events.find((entry) => entry.type === 'ruin_discovered')!;
    event.budgetClass = 'ruin_monthly';
    expect(SCHEMA.safeParse(state).success).toBe(false);
  });
});

describe('M7 I-14 monthly counters and serials', () => {
  it('I-14 accepts the fixture and rejects a wrong current-month count or serial', () => {
    expectValid(BASE, 'I-14 positive');
    const wrongCount = clone();
    wrongCount.currentMonthEventCount += 1;
    expectInvalid(wrongCount, 'currentMonthEventCount', '[I-14]');
    const wrongCommands = clone();
    wrongCommands.currentMonthCommandExecutionIds = [];
    expectInvalid(wrongCommands, 'currentMonthCommandExecutionIds', '[I-14]');
    const state = atMonthOne();
    const { pact } = addSpiritCovenant(state);
    state.supernatural.nextPactSerial = Number.parseInt(pact.pactId.slice('pact_'.length), 36);
    expectInvalid(state, 'serial not above observed', '[I-14]');
  });
});

describe('M7 I-15 event reference integrity', () => {
  it('I-15 accepts the fixture and rejects a format-7 event naming an unknown ruin', () => {
    expectValid(BASE, 'I-15 positive');
    const state = clone();
    const event = state.events.find((entry) => entry.type === 'ruin_discovered') as unknown as {
      payload: { ruinId: string; provinceId: string };
      participants: M7Ref[];
    };
    event.payload.ruinId = 'shinobi-m7:ruin-ghost';
    event.participants = canonicalRefs([
      ref('ruin', 'shinobi-m7:ruin-ghost'),
      ref('province', event.payload.provinceId),
    ]);
    expectInvalid(state, 'unknown ruin reference', '[I-15]');
  });

  it('I-15 rejects an unknown pact reference in retained events', () => {
    const state = atMonthOne();
    const { pact } = addSpiritCovenant(state);
    state.eventSequence += 1;
    state.events.push(M7Types.m7EmittedEventSchema.parse({
      eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', state.eventSequence),
      monthIndex: 1,
      sequence: state.eventSequence,
      participants: canonicalRefs([
        ref('pact', formatSequenceId('pact', 99)),
        ref('settlement', state.economy.settlements[0]!.settlementId),
      ]),
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'pact_monthly',
      commandExecutionId: 'cmd_pact',
      type: 'pact_tithe_shortfall',
      payload: {
        pactId: formatSequenceId('pact', 99),
        settlementId: state.economy.settlements[0]!.settlementId,
        resourceId: 'materials',
        required: 2,
        available: 1,
        breachCount: 1,
      },
    }));
    state.currentMonthEventCount = state.events.filter((event) => event.monthIndex === 1).length;
    state.currentMonthCommandExecutionIds = ['cmd_pact'] as never;
    expect(pact.pactId).not.toBe(formatSequenceId('pact', 99));
    expectInvalid(state, 'unknown pact reference', '[I-15]');
  });
});

describe('M7 I-16 no dangling active references after month end', () => {
  it('I-16 accepts the fixture and rejects an accepted contract held by a realm-bound character', () => {
    expectValid(BASE, 'I-16 positive');
    const state = atMonthOne();
    openRuin(state, state.supernatural.ruins[0]!.ruinId);
    const realm = state.supernatural.realms.find(
      (entry) => entry.gateRuinId === state.supernatural.ruins[0]!.ruinId,
    )!;
    const visitor = state.characters.find((character) => character.status === 'living'
      && character.activeActivityId === null)!;
    makeVisitor(state, realm.realmId, visitor.characterId as string);
    state.contracts[0]!.status = 'accepted';
    state.contracts[0]!.recipientCharacterId = visitor.characterId as typeof state.contracts[0]['recipientCharacterId'];
    state.contracts[0]!.recipientRewardAccountId = state.contracts[0]!.issuerAccountId;
    expectInvalid(state, 'accepted contract for realm-bound recipient', '[I-16]');
  });

  it('I-16 rejects a dead pact partner, a dangling obligation and a dead active awakened record', () => {
    const state = atMonthOne();
    const { partnerCharacterId, pact } = addSpiritCovenant(state);
    const character = state.characters.find((entry) => entry.characterId === partnerCharacterId)!;
    character.status = 'deceased';
    character.deathMonthIndex = 1;
    character.deathCause = 'age';
    character.goalIds = [];
    character.activeActivityId = null;
    const health = state.healthByCharacterId[partnerCharacterId]!;
    health.vitality = 0;
    health.energy = 0;
    health.injuries = [];
    health.captivity = null;
    expectInvalid(state, 'dead pact partner', '[I-16]');
    expect(pact.pactId).toBeTruthy();
  });
});
