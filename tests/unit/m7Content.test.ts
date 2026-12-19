import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { CIVICS_KNOWLEDGE_IDS } from '../../src/simulation/civics/types';
import { deriveStableId } from '../../src/simulation/core/ids';
import {
  M6_CONTENT_HASH,
  M6_CONTENT_MANIFEST,
  createM6ContentRegistry,
  m6Content,
} from '../../src/simulation/core/m6Content';
import {
  ContentRegistry,
  M7_CONTENT_DEFINITION_KINDS,
  M7_CONTENT_PACK_REGISTRATION,
  type ContentPack,
  type JsonValue,
} from '../../src/simulation/core/registry';
import {
  M7_ARTIFACT_BLUEPRINT_IDS,
  M7_BLUEPRINT_KINDS,
  M7_BREAKTHROUGH_PATH_IDS,
  M7_CONTENT_COUNTS,
  M7_CONTENT_HASH,
  M7_CONTENT_MANIFEST,
  M7_CONTENT_PACK,
  M7_CREATURE_SPECIES_IDS,
  M7_PACT_RULE_IDS,
  M7_REALM_BLUEPRINT_IDS,
  M7_RUIN_BLUEPRINT_IDS,
  createM7ContentRegistry,
  m7BlueprintRecordSchema,
  m7Content,
  type M7ArtifactBlueprintRecord,
  type M7ArtifactSource,
  type M7BlueprintKind,
  type M7BlueprintRecord,
  type M7BreakthroughPathPrerequisite,
  type M7BreakthroughPathRecord,
  type M7Content,
  type M7CreatureSpeciesRecord,
  type M7PactRuleRecord,
  type M7RealmBlueprintRecord,
  type M7RuinBlueprintRecord,
} from '../../src/simulation/core/m7Content';
import type { M7StateContentSource } from '../../src/simulation/core/m7State';
import {
  M7_ARTIFACT_BLUEPRINT_COUNT,
  M7_ARTIFACT_MAX_BAND_BP,
  M7_ARTIFACT_MIN_BAND_BP,
  M7_BREAKTHROUGH_PATHS,
  M7_CONTENT_PACK_ID,
  M7_CONTENT_PACK_VERSION,
  M7_CONTENT_VERSION,
  M7_CREATURE_SPECIES_COUNT,
  M7_INITIAL_ARTIFACT_COUNT,
  M7_INITIAL_CREATURES,
  M7_PACT_GRANT_BP,
  M7_PACT_KIND_COUNT,
  M7_PACT_MAX_TERM_MONTHS,
  M7_REALM_COUNT,
  M7_RUIN_COUNT,
  m7ArtifactId,
  m7CreatureId,
  m7RealmId,
  m7RuinId,
} from '../../src/simulation/core/m7Types';
import {
  M7_ARTIFACT_CAPABILITIES,
  M7_PACT_KINDS,
  M7_PATRON_KINDS,
  M7_TITHE_RESOURCE_IDS,
} from '../../src/simulation/supernatural/types';

/** Independent literal oracles; do not derive these from production constants. */
const PROVINCE = {
  P1: 'shinobi-m1:location-hidden-leaf',
  P2: 'shinobi-m1:location-river-crossing',
  P3: 'shinobi-m1:location-training-ground',
  P4: 'shinobi-m3:province-p4',
  P5: 'shinobi-m3:province-p5',
  P6: 'shinobi-m3:province-p6',
  P7: 'shinobi-m3:province-p7',
  P8: 'shinobi-m3:province-p8',
} as const;

const RUIN = {
  cairn: 'shinobi-m7:ruin-cairn-of-the-first-blade',
  tide: 'shinobi-m7:ruin-tide-watchers-grotto',
  ash: 'shinobi-m7:ruin-ash-stair',
  bell: 'shinobi-m7:ruin-silent-bell-tower',
} as const;

const ARTIFACT = {
  founderSeal: 'shinobi-m7:artifact-founder-seal',
  wardMask: 'shinobi-m7:artifact-ward-mask',
  sealedScrollCase: 'shinobi-m7:artifact-sealed-scroll-case',
  ashCrown: 'shinobi-m7:artifact-ash-crown',
  blade: 'shinobi-m7:artifact-blade-of-first-clan',
  spiritLantern: 'shinobi-m7:artifact-spirit-lantern',
  mirrorShard: 'shinobi-m7:artifact-mirror-shard',
  emberCore: 'shinobi-m7:artifact-ember-core',
} as const;

const CREATURE = {
  stoneApe: 'shinobi-m7:creature-stone-ape',
  riverSerpent: 'shinobi-m7:creature-river-serpent',
  stormRaven: 'shinobi-m7:creature-storm-raven',
  ashFox: 'shinobi-m7:creature-ash-fox',
} as const;

const PACT_RULE = {
  beastBond: 'shinobi-m7:pact-rule-beast-bond',
  spiritCovenant: 'shinobi-m7:pact-rule-spirit-covenant',
  guardianWard: 'shinobi-m7:pact-rule-guardian-ward',
  forbiddenBargain: 'shinobi-m7:pact-rule-forbidden-bargain',
} as const;

const REALM = {
  emberWard: 'shinobi-m7:realm-ember-ward',
  tideMirror: 'shinobi-m7:realm-tide-mirror',
  ashCloud: 'shinobi-m7:realm-ash-cloud',
  silentBell: 'shinobi-m7:realm-silent-bell',
} as const;

const PATH = {
  spiritAwakening: 'shinobi-m7:path-spirit-awakening',
  beastBond: 'shinobi-m7:path-beast-bond',
  forbiddenInsight: 'shinobi-m7:path-forbidden-insight',
} as const;

const EXPECTED_RUINS: readonly M7RuinBlueprintRecord[] = [
  {
    blueprintId: RUIN.cairn,
    kind: 'ruin',
    candidateProvinceIds: [PROVINCE.P1, PROVINCE.P4],
    wardBP: 3_000,
    realmBlueprintId: REALM.emberWard,
    initialArtifactBlueprintId: ARTIFACT.founderSeal,
    remainingRelicBlueprintId: ARTIFACT.blade,
  },
  {
    blueprintId: RUIN.tide,
    kind: 'ruin',
    candidateProvinceIds: [PROVINCE.P2, PROVINCE.P5],
    wardBP: 4_000,
    realmBlueprintId: REALM.tideMirror,
    initialArtifactBlueprintId: ARTIFACT.wardMask,
    remainingRelicBlueprintId: ARTIFACT.spiritLantern,
  },
  {
    blueprintId: RUIN.ash,
    kind: 'ruin',
    candidateProvinceIds: [PROVINCE.P3, PROVINCE.P6],
    wardBP: 5_000,
    realmBlueprintId: REALM.ashCloud,
    initialArtifactBlueprintId: ARTIFACT.sealedScrollCase,
    remainingRelicBlueprintId: null,
  },
  {
    blueprintId: RUIN.bell,
    kind: 'ruin',
    candidateProvinceIds: [PROVINCE.P7, PROVINCE.P8],
    wardBP: 6_000,
    realmBlueprintId: REALM.silentBell,
    initialArtifactBlueprintId: ARTIFACT.ashCrown,
    remainingRelicBlueprintId: null,
  },
];

const EXPECTED_ARTIFACTS: readonly M7ArtifactBlueprintRecord[] = [
  {
    blueprintId: ARTIFACT.founderSeal,
    kind: 'artifact',
    bandBP: 300,
    capability: 'sealing',
    source: { kind: 'initial', ruinBlueprintId: RUIN.cairn },
  },
  {
    blueprintId: ARTIFACT.wardMask,
    kind: 'artifact',
    bandBP: 300,
    capability: 'warding',
    source: { kind: 'initial', ruinBlueprintId: RUIN.tide },
  },
  {
    blueprintId: ARTIFACT.sealedScrollCase,
    kind: 'artifact',
    bandBP: 300,
    capability: 'insight',
    source: { kind: 'initial', ruinBlueprintId: RUIN.ash },
  },
  {
    blueprintId: ARTIFACT.ashCrown,
    kind: 'artifact',
    bandBP: 300,
    capability: 'insight',
    source: { kind: 'initial', ruinBlueprintId: RUIN.bell },
  },
  {
    blueprintId: ARTIFACT.blade,
    kind: 'artifact',
    bandBP: 600,
    capability: 'warding',
    source: { kind: 'ruin_loot', ruinBlueprintId: RUIN.cairn },
  },
  {
    blueprintId: ARTIFACT.spiritLantern,
    kind: 'artifact',
    bandBP: 600,
    capability: 'binding',
    source: { kind: 'ruin_loot', ruinBlueprintId: RUIN.tide },
  },
  {
    blueprintId: ARTIFACT.mirrorShard,
    kind: 'artifact',
    bandBP: 600,
    capability: 'sustaining',
    source: { kind: 'realm_blessing', realmBlueprintId: REALM.tideMirror },
  },
  {
    blueprintId: ARTIFACT.emberCore,
    kind: 'artifact',
    bandBP: 600,
    capability: 'sealing',
    source: { kind: 'realm_blessing', realmBlueprintId: REALM.emberWard },
  },
];

const EXPECTED_CREATURES: readonly M7CreatureSpeciesRecord[] = [
  {
    speciesId: CREATURE.stoneApe,
    kind: 'creature',
    habitatProvinceIds: [PROVINCE.P4, PROVINCE.P5],
    mightBP: 6_500,
  },
  {
    speciesId: CREATURE.riverSerpent,
    kind: 'creature',
    habitatProvinceIds: [PROVINCE.P2, PROVINCE.P6],
    mightBP: 6_000,
  },
  {
    speciesId: CREATURE.stormRaven,
    kind: 'creature',
    habitatProvinceIds: [PROVINCE.P3, PROVINCE.P8],
    mightBP: 5_500,
  },
  {
    speciesId: CREATURE.ashFox,
    kind: 'creature',
    habitatProvinceIds: [PROVINCE.P1, PROVINCE.P7],
    mightBP: 5_000,
  },
];

const EXPECTED_PACT_RULES: readonly M7PactRuleRecord[] = [
  {
    pactRuleId: PACT_RULE.beastBond,
    kind: 'pact_rule',
    pactKind: 'beast_bond',
    patronKind: 'creature',
    titheResourceId: 'food',
    titheAmount: 2,
    termMonths: 24,
    grantBP: 400,
  },
  {
    pactRuleId: PACT_RULE.spiritCovenant,
    kind: 'pact_rule',
    pactKind: 'spirit_covenant',
    patronKind: 'ruin',
    titheResourceId: 'materials',
    titheAmount: 2,
    termMonths: 12,
    grantBP: 400,
  },
  {
    pactRuleId: PACT_RULE.guardianWard,
    kind: 'pact_rule',
    pactKind: 'guardian_ward',
    patronKind: 'creature',
    titheResourceId: 'food',
    titheAmount: 1,
    termMonths: 12,
    grantBP: 400,
  },
  {
    pactRuleId: PACT_RULE.forbiddenBargain,
    kind: 'pact_rule',
    pactKind: 'forbidden_bargain',
    patronKind: 'realm',
    titheResourceId: 'materials',
    titheAmount: 3,
    termMonths: 6,
    grantBP: 400,
  },
];

const EXPECTED_REALMS: readonly M7RealmBlueprintRecord[] = [
  {
    blueprintId: REALM.emberWard,
    kind: 'realm',
    gateRuinBlueprintId: RUIN.cairn,
    realmLocationId: 'shinobi-m7:realm-location-ember-ward',
    hiddenRelicBlueprintId: ARTIFACT.emberCore,
  },
  {
    blueprintId: REALM.tideMirror,
    kind: 'realm',
    gateRuinBlueprintId: RUIN.tide,
    realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
    hiddenRelicBlueprintId: ARTIFACT.mirrorShard,
  },
  {
    blueprintId: REALM.ashCloud,
    kind: 'realm',
    gateRuinBlueprintId: RUIN.ash,
    realmLocationId: 'shinobi-m7:realm-location-ash-cloud',
    hiddenRelicBlueprintId: null,
  },
  {
    blueprintId: REALM.silentBell,
    kind: 'realm',
    gateRuinBlueprintId: RUIN.bell,
    realmLocationId: 'shinobi-m7:realm-location-silent-bell',
    hiddenRelicBlueprintId: null,
  },
];

const EXPECTED_PATHS: readonly M7BreakthroughPathRecord[] = [
  {
    pathId: PATH.spiritAwakening,
    kind: 'breakthrough_path',
    prerequisite: { kind: 'holds_artifact_capability', capability: 'insight' },
  },
  {
    pathId: PATH.beastBond,
    kind: 'breakthrough_path',
    prerequisite: { kind: 'active_pact_partner', pactKind: 'beast_bond' },
  },
  {
    pathId: PATH.forbiddenInsight,
    kind: 'breakthrough_path',
    prerequisite: { kind: 'known_knowledge_carrier', knowledgeId: 'shinobi-m6:knowledge-12' },
  },
];

const EXPECTED_DEFINITION_IDS = [
  RUIN.cairn,
  RUIN.tide,
  RUIN.ash,
  RUIN.bell,
  ARTIFACT.founderSeal,
  ARTIFACT.wardMask,
  ARTIFACT.sealedScrollCase,
  ARTIFACT.ashCrown,
  ARTIFACT.blade,
  ARTIFACT.spiritLantern,
  ARTIFACT.mirrorShard,
  ARTIFACT.emberCore,
  CREATURE.stoneApe,
  CREATURE.riverSerpent,
  CREATURE.stormRaven,
  CREATURE.ashFox,
  PACT_RULE.beastBond,
  PACT_RULE.spiritCovenant,
  PACT_RULE.guardianWard,
  PACT_RULE.forbiddenBargain,
  REALM.emberWard,
  REALM.tideMirror,
  REALM.ashCloud,
  REALM.silentBell,
  PATH.spiritAwakening,
  PATH.beastBond,
  PATH.forbiddenInsight,
];

const EXPECTED_RECORDS_BY_ID = new Map<string, M7BlueprintRecord>([
  ...EXPECTED_RUINS.map((record) => [record.blueprintId, record] as const),
  ...EXPECTED_ARTIFACTS.map((record) => [record.blueprintId, record] as const),
  ...EXPECTED_CREATURES.map((record) => [record.speciesId, record] as const),
  ...EXPECTED_PACT_RULES.map((record) => [record.pactRuleId, record] as const),
  ...EXPECTED_REALMS.map((record) => [record.blueprintId, record] as const),
  ...EXPECTED_PATHS.map((record) => [record.pathId, record] as const),
]);

/** Pinned by tests/unit/m5Content.test.ts and tests/unit/m6Content.test.ts before M7 existed. */
const PINNED_BASE_PACK_HASHES = {
  core: 'sha256:15ef3c96c6b6cddd33ae6cc7befacc669b5219a71b881cc46d692b30ed533199',
  'shinobi-m1': 'sha256:198f31fd4dc3dff186914a6305a75ff392ac4d1bdf846160f563eda2568a70a7',
  'shinobi-m3': 'sha256:02d09654fb681810ea72ec6a25c5bf2d8a3b7f16e3660e4bd72401def23ed3f8',
  'shinobi-m4': 'sha256:4af87c5f6cd55cb5d0aaf3ffc9e384a95b1a5bfbc58450993646e8ce3aa69700',
  'shinobi-m5': 'sha256:e1c42345ef75dcccd5d51dbf2116ad66b8ea1e4c654b2978876e8327f9a153e2',
} as const;
const PINNED_M6_PACK_HASH = 'sha256:e235306c4c9cfb2997782ed5ba0f291dbec8092a655418718235ad59469a6fbf';
const PINNED_M6_MANIFEST_HASH = 'sha256:5377799f7d132ef261ed2814b2e13546cb66180eafcc15b8b636e5fe4aba58dc';
const PINNED_M7_PACK_HASH = 'sha256:fadde0e3c684e3f3d23118d5dd62472147293a713f4b403a842cde6cbb3277b2';
const PINNED_M7_MANIFEST_HASH = 'sha256:15cc53a07e94a1c605429128393abcc85c0c919be51f244fc6197c3a16cf813d';

function replaceDefinitionData(
  pack: ContentPack,
  definitionId: string,
  update: (data: JsonValue) => JsonValue,
): ContentPack {
  return {
    id: pack.id,
    version: pack.version,
    definitions: pack.definitions.map((definition) => (definition.id === definitionId
      ? { ...definition, data: update(structuredClone(definition.data)) }
      : definition)),
  };
}

function packWithout(pack: ContentPack, definitionId: string): ContentPack {
  return {
    id: pack.id,
    version: pack.version,
    definitions: pack.definitions.filter((definition) => definition.id !== definitionId),
  };
}

function boundContent(pack: ContentPack): M7Content {
  return m7Content(createM7ContentRegistry(createM6ContentRegistry(), pack));
}

describe('M7 content registry composition and additive registration', () => {
  it('registers the M7 definition kind and shinobi-m7@1.0.0 pack additively without changing M6', () => {
    expect(M7_CONTENT_DEFINITION_KINDS).toEqual(['m7_blueprint']);
    expect(M7_CONTENT_PACK_REGISTRATION).toEqual({
      id: 'shinobi-m7',
      version: '1.0.0',
      packVersion: 'shinobi-m7@1.0.0',
    });
    expect(M7_CONTENT_PACK_REGISTRATION.id).toBe(M7_CONTENT_PACK_ID);
    expect(M7_CONTENT_PACK_REGISTRATION.version).toBe(M7_CONTENT_VERSION);
    expect(M7_CONTENT_PACK_REGISTRATION.packVersion).toBe(M7_CONTENT_PACK_VERSION);

    const base = createM6ContentRegistry();
    expect(base.manifest().hash).toBe(PINNED_M6_MANIFEST_HASH);
    const extended = base.withPacks(M7_CONTENT_PACK);
    expect(extended.manifest()).toEqual(M7_CONTENT_MANIFEST);
    expect(base.manifest().hash).toBe(PINNED_M6_MANIFEST_HASH);
    expect(new ContentRegistry([M7_CONTENT_PACK]).manifest().packs[0]?.id).toBe('shinobi-m7');
  });

  it('preserves every frozen core/M1/M3/M4/M5/M6 pack and hash while appending shinobi-m7@1.0.0', () => {
    const base = createM6ContentRegistry();
    const baseManifest = base.manifest();
    const combined = createM7ContentRegistry();
    const combinedManifest = combined.manifest();

    expect(M6_CONTENT_HASH).toBe(PINNED_M6_MANIFEST_HASH);
    expect(M6_CONTENT_MANIFEST.hash).toBe(PINNED_M6_MANIFEST_HASH);
    expect(baseManifest.packs.map(({ id, hash }) => [id, hash])).toEqual([
      ...Object.entries(PINNED_BASE_PACK_HASHES),
      ['shinobi-m6', PINNED_M6_PACK_HASH],
    ]);
    expect(combinedManifest.packs.map(({ id }) => id)).toEqual([
      'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6', 'shinobi-m7',
    ]);
    for (const basePack of baseManifest.packs) {
      expect(combinedManifest.packs.find(({ id }) => id === basePack.id)).toEqual(basePack);
    }
    const m7Pack = combinedManifest.packs.find(({ id }) => id === 'shinobi-m7');
    expect(m7Pack?.version).toBe('1.0.0');
    expect(m7Pack?.hash).toBe(PINNED_M7_PACK_HASH);
    expect(combinedManifest.hash).not.toBe(baseManifest.hash);
    expect(M7_CONTENT_MANIFEST).toEqual(combinedManifest);
    expect(M7_CONTENT_HASH).toBe(combinedManifest.hash);
    expect(M7_CONTENT_HASH).toBe(PINNED_M7_MANIFEST_HASH);
    expect(combined.definitions().filter(({ id }) => !id.startsWith('shinobi-m7:')))
      .toEqual(base.definitions());
    expect(combined.m3Map()).toEqual(base.m3Map());
    expect(combined.m1Content()).toEqual(base.m1Content());
  });

  it('pins the M7 pack identity, 27 definitions and deterministic hash', () => {
    expect(M7_CONTENT_PACK.id).toBe('shinobi-m7');
    expect(M7_CONTENT_PACK.id).toBe(M7_CONTENT_PACK_ID);
    expect(M7_CONTENT_PACK.version).toBe('1.0.0');
    expect(M7_CONTENT_PACK.version).toBe(M7_CONTENT_VERSION);
    expect(M7_CONTENT_PACK_VERSION).toBe('shinobi-m7@1.0.0');
    expect(M7_CONTENT_PACK.definitions).toHaveLength(27);
    expect(M7_CONTENT_PACK.definitions.map(({ id }) => id)).toEqual(EXPECTED_DEFINITION_IDS);
    expect(M7_CONTENT_PACK.definitions.every(({ version }) => version === '1.0.0')).toBe(true);
    expect(M7_CONTENT_PACK.definitions.every(({ kind }) => kind === 'm7_blueprint')).toBe(true);
    expect(createM7ContentRegistry().manifest()).toEqual(M7_CONTENT_MANIFEST);
    expect(M7_CONTENT_MANIFEST.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(M7_CONTENT_HASH).not.toBe(M6_CONTENT_HASH);
    expect(M7_CONTENT_COUNTS).toEqual({
      ruins: 4,
      artifacts: 8,
      initialArtifacts: 4,
      creatures: 4,
      pactRules: 4,
      realms: 4,
      breakthroughPaths: 3,
    });
  });

  it('registers every M7 definition as a queryable m7_blueprint registry record', () => {
    const registry = createM7ContentRegistry();
    const m7Definitions = registry.definitions().filter(({ id }) => id.startsWith('shinobi-m7:'));
    expect(m7Definitions).toHaveLength(27);
    expect(m7Definitions.map(({ id }) => id).sort()).toEqual([...EXPECTED_DEFINITION_IDS].sort());
    for (const id of EXPECTED_DEFINITION_IDS) {
      const definition = registry.get(id);
      expect(definition, id).toBeDefined();
      expect(definition?.kind, id).toBe('m7_blueprint');
      expect(definition?.version, id).toBe('1.0.0');
      expect(m7BlueprintRecordSchema.parse(definition?.data), id)
        .toEqual(EXPECTED_RECORDS_BY_ID.get(id));
      expect(Object.isFrozen(definition)).toBe(true);
      expect(Object.isFrozen(definition?.data)).toBe(true);
    }
  });

  it('keeps the M7 pack definition-order independent and deterministic', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 26 }), (rotation) => {
      const rotated = [
        ...M7_CONTENT_PACK.definitions.slice(rotation),
        ...M7_CONTENT_PACK.definitions.slice(0, rotation),
      ];
      const registry = createM7ContentRegistry(createM6ContentRegistry(), {
        ...M7_CONTENT_PACK,
        definitions: rotated,
      });
      expect(registry.manifest().hash).toBe(M7_CONTENT_HASH);
      expect(m7Content(registry).ruinBlueprints).toEqual(EXPECTED_RUINS);
    }), { seed: 20261219, numRuns: 12 });
  });
});

describe('M7 frozen content tables (design §3.2-§3.7)', () => {
  const content = m7Content();

  it('freezes the four ruin blueprints with disjoint candidate-province groups', () => {
    expect(M7_RUIN_COUNT).toBe(4);
    expect(M7_RUIN_BLUEPRINT_IDS).toEqual([RUIN.cairn, RUIN.tide, RUIN.ash, RUIN.bell]);
    expect(content.ruinBlueprints).toEqual(EXPECTED_RUINS);
    expect(content.counts.ruins).toBe(4);
    const provinces = content.ruinBlueprints.flatMap(({ candidateProvinceIds }) => candidateProvinceIds);
    expect(new Set(provinces).size).toBe(provinces.length);
    expect([...provinces].sort()).toEqual(Object.values(PROVINCE).sort());
    for (const record of content.ruinBlueprints) {
      expect(record.candidateProvinceIds).toHaveLength(2);
      expect(record.candidateProvinceIds[0]).not.toBe(record.candidateProvinceIds[1]);
      expect(record.wardBP).toBeGreaterThanOrEqual(3_000);
      expect(record.wardBP).toBeLessThanOrEqual(6_000);
      expect(content.ruinBlueprint(record.blueprintId)).toBe(record);
    }
    expect(() => content.ruinBlueprint('shinobi-m7:ruin-unknown')).toThrow(/unknown m7 ruin blueprint/i);
  });

  it('freezes the eight artifact blueprints, bands, capabilities and unique sources', () => {
    expect(M7_ARTIFACT_BLUEPRINT_COUNT).toBe(8);
    expect(M7_INITIAL_ARTIFACT_COUNT).toBe(4);
    expect(M7_ARTIFACT_BLUEPRINT_IDS).toEqual([
      ARTIFACT.founderSeal,
      ARTIFACT.wardMask,
      ARTIFACT.sealedScrollCase,
      ARTIFACT.ashCrown,
      ARTIFACT.blade,
      ARTIFACT.spiritLantern,
      ARTIFACT.mirrorShard,
      ARTIFACT.emberCore,
    ]);
    expect(content.artifactBlueprints).toEqual(EXPECTED_ARTIFACTS);
    expect(content.counts.artifacts).toBe(8);
    expect(content.counts.initialArtifacts).toBe(4);

    const bands = content.artifactBlueprints.map(({ bandBP }) => bandBP);
    expect(bands.filter((band) => band === M7_ARTIFACT_MIN_BAND_BP)).toHaveLength(4);
    expect(bands.filter((band) => band === M7_ARTIFACT_MAX_BAND_BP)).toHaveLength(4);
    expect(content.artifactBlueprints
      .filter(({ bandBP }) => bandBP === 300)
      .map(({ blueprintId, capability }) => [blueprintId, capability])).toEqual([
      [ARTIFACT.founderSeal, 'sealing'],
      [ARTIFACT.wardMask, 'warding'],
      [ARTIFACT.sealedScrollCase, 'insight'],
      [ARTIFACT.ashCrown, 'insight'],
    ]);
    expect(content.artifactBlueprints
      .filter(({ bandBP }) => bandBP === 600)
      .map(({ blueprintId, capability }) => [blueprintId, capability])).toEqual([
      [ARTIFACT.blade, 'warding'],
      [ARTIFACT.spiritLantern, 'binding'],
      [ARTIFACT.mirrorShard, 'sustaining'],
      [ARTIFACT.emberCore, 'sealing'],
    ]);
    for (const record of content.artifactBlueprints) {
      expect(M7_ARTIFACT_CAPABILITIES).toContain(record.capability);
      expect(content.artifactBlueprint(record.blueprintId)).toBe(record);
    }

    const sources = content.artifactBlueprints.map(({ source }) => source);
    const sourceKeys = sources.map((source) => (source.kind === 'realm_blessing'
      ? `${source.kind}:${source.realmBlueprintId}`
      : `${source.kind}:${source.ruinBlueprintId}`));
    expect(new Set(sourceKeys).size).toBe(8);
    expect(sources.filter(({ kind }) => kind === 'initial')).toHaveLength(4);
    expect(sources.filter(({ kind }) => kind === 'ruin_loot')).toHaveLength(2);
    expect(sources.filter(({ kind }) => kind === 'realm_blessing')).toHaveLength(2);
    const sourceByArtifact = new Map(content.artifactBlueprints.map((record) => [record.blueprintId, record.source]));
    for (const ruin of content.ruinBlueprints) {
      expect(sourceByArtifact.get(ruin.initialArtifactBlueprintId))
        .toEqual({ kind: 'initial', ruinBlueprintId: ruin.blueprintId });
      if (ruin.remainingRelicBlueprintId !== null) {
        expect(sourceByArtifact.get(ruin.remainingRelicBlueprintId))
          .toEqual({ kind: 'ruin_loot', ruinBlueprintId: ruin.blueprintId });
      }
    }
    for (const realm of content.realmBlueprints) {
      if (realm.hiddenRelicBlueprintId !== null) {
        expect(sourceByArtifact.get(realm.hiddenRelicBlueprintId))
          .toEqual({ kind: 'realm_blessing', realmBlueprintId: realm.blueprintId });
      }
    }
    expect(() => content.artifactBlueprint('shinobi-m7:artifact-unknown'))
      .toThrow(/unknown m7 artifact blueprint/i);
  });

  it('freezes the four creature species, habitats and might values', () => {
    expect(M7_CREATURE_SPECIES_COUNT).toBe(4);
    expect(M7_INITIAL_CREATURES).toBe(4);
    expect(M7_CREATURE_SPECIES_IDS).toEqual([
      CREATURE.stoneApe, CREATURE.riverSerpent, CREATURE.stormRaven, CREATURE.ashFox,
    ]);
    expect(content.creatureSpecies).toEqual(EXPECTED_CREATURES);
    expect(content.creatureSpecies).toHaveLength(M7_INITIAL_CREATURES);
    expect(content.counts.creatures).toBe(4);
    for (const record of content.creatureSpecies) {
      expect(record.habitatProvinceIds).toHaveLength(2);
      expect(record.habitatProvinceIds[0]).not.toBe(record.habitatProvinceIds[1]);
      expect(Object.values(PROVINCE)).toContain(record.habitatProvinceIds[0]);
      expect(Object.values(PROVINCE)).toContain(record.habitatProvinceIds[1]);
      expect(record.mightBP).toBeGreaterThanOrEqual(5_000);
      expect(record.mightBP).toBeLessThanOrEqual(6_500);
      expect(content.creatureSpeciesRecord(record.speciesId)).toBe(record);
    }
    expect(() => content.creatureSpeciesRecord('shinobi-m7:creature-unknown'))
      .toThrow(/unknown m7 creature species/i);
  });

  it('freezes the four pact rules with patron kind, monthly tithe, term and clean-breach grant', () => {
    expect(M7_PACT_KIND_COUNT).toBe(4);
    expect(M7_PACT_RULE_IDS).toEqual([
      PACT_RULE.beastBond,
      PACT_RULE.spiritCovenant,
      PACT_RULE.guardianWard,
      PACT_RULE.forbiddenBargain,
    ]);
    expect(content.pactRules).toEqual(Object.fromEntries(
      EXPECTED_PACT_RULES.map((record) => [record.pactKind, record]),
    ));
    expect(M7_PACT_GRANT_BP).toBe(400);
    expect(M7_PACT_MAX_TERM_MONTHS).toBe(24);
    for (const kind of M7_PACT_KINDS) {
      const record = content.pactRule(kind);
      expect(record).toEqual(EXPECTED_PACT_RULES.find((entry) => entry.pactKind === kind));
      expect(M7_PATRON_KINDS).toContain(record.patronKind);
      expect(M7_TITHE_RESOURCE_IDS).toContain(record.titheResourceId);
      expect(record.titheResourceId).not.toBe('currency');
      expect(record.titheAmount).toBeGreaterThanOrEqual(1);
      expect(record.titheAmount).toBeLessThanOrEqual(4);
      expect(record.termMonths).toBeGreaterThanOrEqual(1);
      expect(record.termMonths).toBeLessThanOrEqual(M7_PACT_MAX_TERM_MONTHS);
      expect(record.grantBP).toBe(M7_PACT_GRANT_BP);
    }
    expect(() => content.pactRule('unknown_pact' as never)).toThrow(/unknown m7 pact/i);
  });

  it('freezes the four realms with gate ruin, realm location and hidden relic', () => {
    expect(M7_REALM_COUNT).toBe(4);
    expect(M7_REALM_BLUEPRINT_IDS).toEqual([
      REALM.emberWard, REALM.tideMirror, REALM.ashCloud, REALM.silentBell,
    ]);
    expect(content.realmBlueprints).toEqual(EXPECTED_REALMS);
    expect(content.counts.realms).toBe(4);
    const base = createM6ContentRegistry();
    const m1LocationIds = new Set(base.m1Content()?.locations.map(({ locationId }) => locationId) ?? []);
    const provinceIds = new Set(base.m3Map().provinceIds);
    const locationIds = content.realmBlueprints.map(({ realmLocationId }) => realmLocationId);
    expect(new Set(locationIds).size).toBe(4);
    for (const record of content.realmBlueprints) {
      expect(record.realmLocationId).not.toBe(record.blueprintId);
      expect(m1LocationIds.has(record.realmLocationId)).toBe(false);
      expect(provinceIds.has(record.realmLocationId)).toBe(false);
      expect(content.realmBlueprint(record.blueprintId)).toBe(record);
      const gate = content.ruinBlueprint(record.gateRuinBlueprintId);
      expect(gate.realmBlueprintId).toBe(record.blueprintId);
    }
    expect(() => content.realmBlueprint('shinobi-m7:realm-unknown'))
      .toThrow(/unknown m7 realm blueprint/i);
  });

  it('freezes the three ordered breakthrough paths and their prerequisites', () => {
    expect(M7_BREAKTHROUGH_PATHS).toBe(3);
    expect(M7_BREAKTHROUGH_PATH_IDS).toEqual([
      PATH.spiritAwakening, PATH.beastBond, PATH.forbiddenInsight,
    ]);
    expect(content.breakthroughPaths).toEqual(EXPECTED_PATHS);
    expect(content.breakthroughPathIds).toEqual(EXPECTED_PATHS.map(({ pathId }) => pathId));
    const prerequisite: M7BreakthroughPathPrerequisite = content.breakthroughPath(PATH.beastBond).prerequisite;
    expect(prerequisite).toEqual({ kind: 'active_pact_partner', pactKind: 'beast_bond' });
    expect(M7_PACT_KINDS).toContain('beast_bond');
    expect(M7_ARTIFACT_CAPABILITIES).toContain('insight');
    expect(CIVICS_KNOWLEDGE_IDS).toContain('shinobi-m6:knowledge-12');
    expect(m6Content(createM6ContentRegistry()).knowledgeEntry('shinobi-m6:knowledge-12').knowledgeId)
      .toBe('shinobi-m6:knowledge-12');
    for (const record of content.breakthroughPaths) {
      expect(content.breakthroughPath(record.pathId)).toBe(record);
    }
    expect(() => content.breakthroughPath('shinobi-m7:path-unknown'))
      .toThrow(/unknown m7 breakthrough path/i);
  });

  it('derives stable instance IDs from blueprint/species ids and exposes the M7StateContentSource view', () => {
    for (const record of content.ruinBlueprints) {
      expect(m7RuinId(record.blueprintId)).toBe(deriveStableId('ruin', record.blueprintId));
    }
    for (const record of content.artifactBlueprints) {
      expect(m7ArtifactId(record.blueprintId)).toBe(deriveStableId('artifact', record.blueprintId));
    }
    for (const record of content.creatureSpecies) {
      expect(m7CreatureId(record.speciesId)).toBe(deriveStableId('creature', record.speciesId));
    }
    for (const record of content.realmBlueprints) {
      expect(m7RealmId(record.blueprintId)).toBe(deriveStableId('realm', record.blueprintId));
    }
    const derived = [
      ...content.ruinBlueprints.map(({ blueprintId }) => m7RuinId(blueprintId)),
      ...content.artifactBlueprints.map(({ blueprintId }) => m7ArtifactId(blueprintId)),
      ...content.creatureSpecies.map(({ speciesId }) => m7CreatureId(speciesId)),
      ...content.realmBlueprints.map(({ blueprintId }) => m7RealmId(blueprintId)),
    ];
    expect(new Set(derived).size).toBe(derived.length);

    const source: M7StateContentSource = content;
    expect(source).toBe(content);
    expect(content.manifest).toEqual(createM7ContentRegistry().manifest());
    expect(content.contentHash).toBe(M7_CONTENT_HASH);
    expect(content.counts).toEqual(M7_CONTENT_COUNTS);
    expect(Object.isFrozen(content)).toBe(true);
    expect(Object.isFrozen(content.ruinBlueprints)).toBe(true);
    expect(Object.isFrozen(content.ruinBlueprints[0])).toBe(true);
    expect(Object.isFrozen(content.ruinBlueprints[0]!.candidateProvinceIds)).toBe(true);
    expect(Object.isFrozen(content.artifactBlueprints[0]!.source)).toBe(true);
    expect(Object.isFrozen(content.pactRules)).toBe(true);
    expect(Object.isFrozen(content.breakthroughPaths)).toBe(true);
  });

  it('keeps the frozen M6 resolver working on a combined M7 registry', () => {
    const registry = createM7ContentRegistry();
    const m6 = m6Content(registry);
    expect(m6.contentHash).toBe(M7_CONTENT_HASH);
    expect(m6.manifest.packs.find(({ id }) => id === 'shinobi-m6')?.hash).toBe(PINNED_M6_PACK_HASH);
    expect(m6.blueprints()).toHaveLength(6);
    expect(m6.knowledgeEntries()).toHaveLength(12);
  });
});

describe('M7 content validation rejects malformed packs atomically', () => {
  it('requires the shinobi-m7@1.0.0 pack and closed m7_blueprint kind', () => {
    expect(() => m7Content(createM6ContentRegistry())).toThrow(/shinobi-m7/);
    expect(() => createM7ContentRegistry(createM6ContentRegistry(), {
      ...M7_CONTENT_PACK,
      version: '2.0.0',
    })).toThrow(/shinobi-m7@1\.0\.0/);
    expect(() => createM7ContentRegistry(createM6ContentRegistry(), {
      ...M7_CONTENT_PACK,
      id: 'shinobi-m7x',
    })).toThrow(/shinobi-m7@1\.0\.0/);
    expect(() => createM7ContentRegistry(createM6ContentRegistry(), {
      ...M7_CONTENT_PACK,
      definitions: [...M7_CONTENT_PACK.definitions, {
        id: 'other-pack:ruin-x',
        kind: 'm7_blueprint',
        version: '1.0.0',
        data: {},
      }],
    })).toThrow(/misplaced outside the shinobi-m7 pack/);
    expect(() => createM7ContentRegistry(createM6ContentRegistry(), {
      ...M7_CONTENT_PACK,
      definitions: [...M7_CONTENT_PACK.definitions, {
        id: 'shinobi-m7:ruin-x',
        kind: 'm6_blueprint',
        version: '1.0.0',
        data: {},
      }],
    })).toThrow(/unknown or closed definition kind/);
    expect(() => boundContent({
      ...M7_CONTENT_PACK,
      definitions: [...M7_CONTENT_PACK.definitions, {
        id: 'shinobi-m7:ruin-x',
        kind: 'm7_blueprint',
        version: '1.0.0',
        data: {},
      }],
    })).toThrow();
  });

  it('rejects content-pack version drift, missing or extra definitions and id mismatches', () => {
    const versionDrift: ContentPack = {
      ...M7_CONTENT_PACK,
      definitions: M7_CONTENT_PACK.definitions.map((definition) => (definition.id === RUIN.cairn
        ? { ...definition, version: '2.0.0' }
        : definition)),
    };
    expect(() => boundContent(versionDrift)).toThrow(/must use version 1\.0\.0/);

    expect(() => boundContent(packWithout(M7_CONTENT_PACK, RUIN.bell)))
      .toThrow(/exactly the four frozen ruin blueprints/);
    expect(() => boundContent(packWithout(M7_CONTENT_PACK, ARTIFACT.emberCore)))
      .toThrow(/exactly the eight frozen artifact blueprints/);
    expect(() => boundContent(packWithout(M7_CONTENT_PACK, CREATURE.ashFox)))
      .toThrow(/exactly the four frozen creature species/);
    expect(() => boundContent(packWithout(M7_CONTENT_PACK, PACT_RULE.guardianWard)))
      .toThrow(/exactly the four frozen pact rules/);
    expect(() => boundContent(packWithout(M7_CONTENT_PACK, REALM.ashCloud)))
      .toThrow(/exactly the four frozen realm blueprints/);
    expect(() => boundContent(packWithout(M7_CONTENT_PACK, PATH.forbiddenInsight)))
      .toThrow(/exactly the three frozen breakthrough paths/);

    const idMismatch = replaceDefinitionData(M7_CONTENT_PACK, RUIN.cairn, (data) => ({
      ...(data as Record<string, JsonValue>),
      blueprintId: RUIN.tide,
    }));
    expect(() => boundContent(idMismatch)).toThrow(/must equal/i);

    const duplicateRuin: ContentPack = {
      ...M7_CONTENT_PACK,
      definitions: [...M7_CONTENT_PACK.definitions, {
        ...M7_CONTENT_PACK.definitions[0]!,
        id: RUIN.cairn,
      }],
    };
    expect(() => createM7ContentRegistry(createM6ContentRegistry(), duplicateRuin))
      .toThrow(/Duplicate content definition id/i);
  });

  it('rejects malformed record data, extra fields, bad bands, bad grants and bad prerequisites', () => {
    const extraField = replaceDefinitionData(M7_CONTENT_PACK, RUIN.cairn, (data) => ({
      ...(data as Record<string, JsonValue>),
      unexpected: true,
    }));
    expect(() => boundContent(extraField)).toThrow();

    const badBand = replaceDefinitionData(M7_CONTENT_PACK, ARTIFACT.founderSeal, (data) => ({
      ...(data as Record<string, JsonValue>),
      bandBP: 700,
    }));
    expect(() => boundContent(badBand)).toThrow();

    const badCapability = replaceDefinitionData(M7_CONTENT_PACK, ARTIFACT.founderSeal, (data) => ({
      ...(data as Record<string, JsonValue>),
      capability: 'forging',
    }));
    expect(() => boundContent(badCapability)).toThrow();

    const badGrant = replaceDefinitionData(M7_CONTENT_PACK, PACT_RULE.beastBond, (data) => ({
      ...(data as Record<string, JsonValue>),
      grantBP: 401,
    }));
    expect(() => boundContent(badGrant)).toThrow();

    const badTerm = replaceDefinitionData(M7_CONTENT_PACK, PACT_RULE.beastBond, (data) => ({
      ...(data as Record<string, JsonValue>),
      termMonths: 25,
    }));
    expect(() => boundContent(badTerm)).toThrow();

    const badPrerequisite = replaceDefinitionData(M7_CONTENT_PACK, PATH.spiritAwakening, (data) => ({
      ...(data as Record<string, JsonValue>),
      prerequisite: { kind: 'holds_artifact_capability', capability: 'forging' },
    }));
    expect(() => boundContent(badPrerequisite)).toThrow();

    const missingField = replaceDefinitionData(M7_CONTENT_PACK, REALM.emberWard, (data) => {
      const copy = { ...(data as Record<string, JsonValue>) };
      delete copy.realmLocationId;
      return copy;
    });
    expect(() => boundContent(missingField)).toThrow();
  });

  it('rejects disjointness, source, reference and reciprocal-gate violations', () => {
    const overlappingRuins = replaceDefinitionData(M7_CONTENT_PACK, RUIN.tide, (data) => ({
      ...(data as Record<string, JsonValue>),
      candidateProvinceIds: [PROVINCE.P2, PROVINCE.P4],
    }));
    expect(() => boundContent(overlappingRuins)).toThrow(/candidate provinces/);

    const badProvince = replaceDefinitionData(M7_CONTENT_PACK, CREATURE.ashFox, (data) => ({
      ...(data as Record<string, JsonValue>),
      habitatProvinceIds: [PROVINCE.P1, 'shinobi-m9:province-p9'],
    }));
    expect(() => boundContent(badProvince)).toThrow();

    const wrongArtifactSource = replaceDefinitionData(M7_CONTENT_PACK, ARTIFACT.founderSeal, (data) => ({
      ...(data as Record<string, JsonValue>),
      source: { kind: 'initial', ruinBlueprintId: RUIN.tide },
    }));
    expect(() => boundContent(wrongArtifactSource)).toThrow(/source/);

    const wrongRealmGate = replaceDefinitionData(M7_CONTENT_PACK, REALM.emberWard, (data) => ({
      ...(data as Record<string, JsonValue>),
      gateRuinBlueprintId: RUIN.tide,
    }));
    expect(() => boundContent(wrongRealmGate)).toThrow(/gate/i);

    const unknownHiddenRelic = replaceDefinitionData(M7_CONTENT_PACK, REALM.ashCloud, (data) => ({
      ...(data as Record<string, JsonValue>),
      hiddenRelicBlueprintId: ARTIFACT.emberCore,
    }));
    expect(() => boundContent(unknownHiddenRelic)).toThrow(/source/);

    const duplicateLocation = replaceDefinitionData(M7_CONTENT_PACK, REALM.ashCloud, (data) => ({
      ...(data as Record<string, JsonValue>),
      realmLocationId: 'shinobi-m7:realm-location-ember-ward',
    }));
    expect(() => boundContent(duplicateLocation)).toThrow(/realm location/i);
  });

  it('parses every frozen record strictly and rejects missing fields on each kind', () => {
    for (const id of EXPECTED_DEFINITION_IDS) {
      const record = EXPECTED_RECORDS_BY_ID.get(id)!;
      expect(m7BlueprintRecordSchema.parse(record), id).toEqual(record);
      for (const key of Object.keys(record)) {
        const missing = structuredClone(record) as Record<string, unknown>;
        delete missing[key];
        expect(m7BlueprintRecordSchema.safeParse(missing).success, `${id} missing ${key}`).toBe(false);
      }
      const extra = { ...structuredClone(record), unexpected: true };
      expect(m7BlueprintRecordSchema.safeParse(extra).success, `${id} extra`).toBe(false);
    }
    const kinds: readonly M7BlueprintKind[] = M7_BLUEPRINT_KINDS;
    expect(kinds).toEqual(['ruin', 'artifact', 'creature', 'pact_rule', 'realm', 'breakthrough_path']);
    for (const kind of kinds) {
      expect(EXPECTED_RECORDS_BY_ID.size).toBeGreaterThan(0);
      expect([...EXPECTED_RECORDS_BY_ID.values()].some((record) => record.kind === kind)).toBe(true);
    }
    const source: M7ArtifactSource = EXPECTED_ARTIFACTS[0]!.source;
    expect(source).toEqual({ kind: 'initial', ruinBlueprintId: RUIN.cairn });
    const unionRecord: M7BlueprintRecord = EXPECTED_ARTIFACTS[0]!;
    expect(unionRecord.kind).toBe('artifact');
  });
});
