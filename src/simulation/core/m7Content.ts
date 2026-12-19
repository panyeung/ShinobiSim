import { z } from 'zod';

import { CIVICS_KNOWLEDGE_IDS } from '../civics/types';
import {
  M7_ARTIFACT_CAPABILITIES,
  M7_PACT_KINDS,
  M7_PATRON_KINDS,
  M7_TITHE_RESOURCE_IDS,
  type M7PactKind,
} from '../supernatural/types';
import { deepFreeze } from './freeze';
import { compareStableIds } from './ids';
import { createM6ContentRegistry } from './m6Content';
import { M5_PROVINCE_IDS } from './m5Types';
import {
  M7_ARTIFACT_BLUEPRINT_COUNT,
  M7_ARTIFACT_MAX_BAND_BP,
  M7_ARTIFACT_MIN_BAND_BP,
  M7_BREAKTHROUGH_PATHS,
  M7_CONTENT_PACK_ID,
  M7_CONTENT_VERSION,
  M7_CREATURE_SPECIES_COUNT,
  M7_INITIAL_ARTIFACT_COUNT,
  M7_PACT_GRANT_BP,
  M7_PACT_KIND_COUNT,
  M7_PACT_MAX_TERM_MONTHS,
  M7_REALM_COUNT,
  M7_RUIN_COUNT,
} from './m7Types';
import type { M7StateContentSource } from './m7State';
import {
  M7_CONTENT_DEFINITION_KINDS,
  M7_CONTENT_PACK_REGISTRATION,
  type ContentDefinition,
  type ContentManifest,
  type ContentPack,
  type ContentRegistry,
  type JsonValue,
} from './registry';

// ---------------------------------------------------------------------------
// Frozen catalog identifiers (design §3.2-§3.7)
// ---------------------------------------------------------------------------

export const M7_RUIN_BLUEPRINT_IDS = deepFreeze([
  'shinobi-m7:ruin-cairn-of-the-first-blade',
  'shinobi-m7:ruin-tide-watchers-grotto',
  'shinobi-m7:ruin-ash-stair',
  'shinobi-m7:ruin-silent-bell-tower',
] as const);

export const M7_ARTIFACT_BLUEPRINT_IDS = deepFreeze([
  'shinobi-m7:artifact-founder-seal',
  'shinobi-m7:artifact-ward-mask',
  'shinobi-m7:artifact-sealed-scroll-case',
  'shinobi-m7:artifact-ash-crown',
  'shinobi-m7:artifact-blade-of-first-clan',
  'shinobi-m7:artifact-spirit-lantern',
  'shinobi-m7:artifact-mirror-shard',
  'shinobi-m7:artifact-ember-core',
] as const);

export const M7_CREATURE_SPECIES_IDS = deepFreeze([
  'shinobi-m7:creature-stone-ape',
  'shinobi-m7:creature-river-serpent',
  'shinobi-m7:creature-storm-raven',
  'shinobi-m7:creature-ash-fox',
] as const);

export const M7_PACT_RULE_IDS = deepFreeze([
  'shinobi-m7:pact-rule-beast-bond',
  'shinobi-m7:pact-rule-spirit-covenant',
  'shinobi-m7:pact-rule-guardian-ward',
  'shinobi-m7:pact-rule-forbidden-bargain',
] as const);

export const M7_REALM_BLUEPRINT_IDS = deepFreeze([
  'shinobi-m7:realm-ember-ward',
  'shinobi-m7:realm-tide-mirror',
  'shinobi-m7:realm-ash-cloud',
  'shinobi-m7:realm-silent-bell',
] as const);

export const M7_BREAKTHROUGH_PATH_IDS = deepFreeze([
  'shinobi-m7:path-spirit-awakening',
  'shinobi-m7:path-beast-bond',
  'shinobi-m7:path-forbidden-insight',
] as const);

export const M7_BLUEPRINT_KINDS = deepFreeze([
  'ruin',
  'artifact',
  'creature',
  'pact_rule',
  'realm',
  'breakthrough_path',
] as const);
export type M7BlueprintKind = (typeof M7_BLUEPRINT_KINDS)[number];

// ---------------------------------------------------------------------------
// Strict M7 content record schemas (design §3)
// ---------------------------------------------------------------------------

const ID = z.string().min(1).max(64);
const nonNegativeInt = z.number().int().min(0).max(1_000_000_000);
const provinceIdSchema = z.enum(M5_PROVINCE_IDS);

const ruinBlueprintRecordSchema = z.object({
  blueprintId: ID,
  kind: z.literal('ruin'),
  candidateProvinceIds: z.tuple([provinceIdSchema, provinceIdSchema]).refine(
    ([first, second]) => first !== second,
    'ruin candidate provinces must be distinct',
  ),
  wardBP: nonNegativeInt,
  realmBlueprintId: ID,
  initialArtifactBlueprintId: ID,
  remainingRelicBlueprintId: ID.nullable(),
}).strict();

const artifactSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('initial'), ruinBlueprintId: ID }).strict(),
  z.object({ kind: z.literal('ruin_loot'), ruinBlueprintId: ID }).strict(),
  z.object({ kind: z.literal('realm_blessing'), realmBlueprintId: ID }).strict(),
]);

const artifactBlueprintRecordSchema = z.object({
  blueprintId: ID,
  kind: z.literal('artifact'),
  bandBP: z.union([z.literal(M7_ARTIFACT_MIN_BAND_BP), z.literal(M7_ARTIFACT_MAX_BAND_BP)]),
  capability: z.enum(M7_ARTIFACT_CAPABILITIES),
  source: artifactSourceSchema,
}).strict();

const creatureSpeciesRecordSchema = z.object({
  speciesId: ID,
  kind: z.literal('creature'),
  habitatProvinceIds: z.tuple([provinceIdSchema, provinceIdSchema]).refine(
    ([first, second]) => first !== second,
    'creature habitat provinces must be distinct',
  ),
  mightBP: nonNegativeInt,
}).strict();

const pactRuleRecordSchema = z.object({
  pactRuleId: ID,
  kind: z.literal('pact_rule'),
  pactKind: z.enum(M7_PACT_KINDS),
  patronKind: z.enum(M7_PATRON_KINDS),
  titheResourceId: z.enum(M7_TITHE_RESOURCE_IDS),
  titheAmount: z.number().int().min(1).max(4),
  termMonths: z.number().int().min(1).max(M7_PACT_MAX_TERM_MONTHS),
  grantBP: z.literal(M7_PACT_GRANT_BP),
}).strict();

const realmBlueprintRecordSchema = z.object({
  blueprintId: ID,
  kind: z.literal('realm'),
  gateRuinBlueprintId: ID,
  realmLocationId: ID,
  hiddenRelicBlueprintId: ID.nullable(),
}).strict();

const breakthroughPathPrerequisiteSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('holds_artifact_capability'),
    capability: z.enum(M7_ARTIFACT_CAPABILITIES),
  }).strict(),
  z.object({
    kind: z.literal('active_pact_partner'),
    pactKind: z.enum(M7_PACT_KINDS),
  }).strict(),
  z.object({
    kind: z.literal('known_knowledge_carrier'),
    knowledgeId: z.enum(CIVICS_KNOWLEDGE_IDS),
  }).strict(),
]);

const breakthroughPathRecordSchema = z.object({
  pathId: ID,
  kind: z.literal('breakthrough_path'),
  prerequisite: breakthroughPathPrerequisiteSchema,
}).strict();

export const m7BlueprintRecordSchema = z.discriminatedUnion('kind', [
  ruinBlueprintRecordSchema,
  artifactBlueprintRecordSchema,
  creatureSpeciesRecordSchema,
  pactRuleRecordSchema,
  realmBlueprintRecordSchema,
  breakthroughPathRecordSchema,
]);

export type M7RuinBlueprintRecord = z.infer<typeof ruinBlueprintRecordSchema>;
export type M7ArtifactSource = z.infer<typeof artifactSourceSchema>;
export type M7ArtifactBlueprintRecord = z.infer<typeof artifactBlueprintRecordSchema>;
export type M7CreatureSpeciesRecord = z.infer<typeof creatureSpeciesRecordSchema>;
export type M7PactRuleRecord = z.infer<typeof pactRuleRecordSchema>;
export type M7RealmBlueprintRecord = z.infer<typeof realmBlueprintRecordSchema>;
export type M7BreakthroughPathPrerequisite = z.infer<typeof breakthroughPathPrerequisiteSchema>;
export type M7BreakthroughPathRecord = z.infer<typeof breakthroughPathRecordSchema>;
export type M7BlueprintRecord = z.infer<typeof m7BlueprintRecordSchema>;

export const M7_CONTENT_COUNTS = deepFreeze({
  ruins: 4,
  artifacts: 8,
  initialArtifacts: 4,
  creatures: 4,
  pactRules: 4,
  realms: 4,
  breakthroughPaths: 3,
});

// ---------------------------------------------------------------------------
// Frozen content records (design §3.2-§3.7)
// ---------------------------------------------------------------------------

const [P1, P2, P3, P4, P5, P6, P7, P8] = M5_PROVINCE_IDS;

const RUIN_RECORDS: readonly M7RuinBlueprintRecord[] = [
  {
    blueprintId: M7_RUIN_BLUEPRINT_IDS[0],
    kind: 'ruin',
    candidateProvinceIds: [P1, P4],
    wardBP: 3_000,
    realmBlueprintId: M7_REALM_BLUEPRINT_IDS[0],
    initialArtifactBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[0],
    remainingRelicBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[4],
  },
  {
    blueprintId: M7_RUIN_BLUEPRINT_IDS[1],
    kind: 'ruin',
    candidateProvinceIds: [P2, P5],
    wardBP: 4_000,
    realmBlueprintId: M7_REALM_BLUEPRINT_IDS[1],
    initialArtifactBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[1],
    remainingRelicBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[5],
  },
  {
    blueprintId: M7_RUIN_BLUEPRINT_IDS[2],
    kind: 'ruin',
    candidateProvinceIds: [P3, P6],
    wardBP: 5_000,
    realmBlueprintId: M7_REALM_BLUEPRINT_IDS[2],
    initialArtifactBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[2],
    remainingRelicBlueprintId: null,
  },
  {
    blueprintId: M7_RUIN_BLUEPRINT_IDS[3],
    kind: 'ruin',
    candidateProvinceIds: [P7, P8],
    wardBP: 6_000,
    realmBlueprintId: M7_REALM_BLUEPRINT_IDS[3],
    initialArtifactBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[3],
    remainingRelicBlueprintId: null,
  },
];

const ARTIFACT_RECORDS: readonly M7ArtifactBlueprintRecord[] = [
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[0],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MIN_BAND_BP,
    capability: 'sealing',
    source: { kind: 'initial', ruinBlueprintId: M7_RUIN_BLUEPRINT_IDS[0] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[1],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MIN_BAND_BP,
    capability: 'warding',
    source: { kind: 'initial', ruinBlueprintId: M7_RUIN_BLUEPRINT_IDS[1] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[2],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MIN_BAND_BP,
    capability: 'insight',
    source: { kind: 'initial', ruinBlueprintId: M7_RUIN_BLUEPRINT_IDS[2] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[3],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MIN_BAND_BP,
    capability: 'insight',
    source: { kind: 'initial', ruinBlueprintId: M7_RUIN_BLUEPRINT_IDS[3] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[4],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MAX_BAND_BP,
    capability: 'warding',
    source: { kind: 'ruin_loot', ruinBlueprintId: M7_RUIN_BLUEPRINT_IDS[0] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[5],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MAX_BAND_BP,
    capability: 'binding',
    source: { kind: 'ruin_loot', ruinBlueprintId: M7_RUIN_BLUEPRINT_IDS[1] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[6],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MAX_BAND_BP,
    capability: 'sustaining',
    source: { kind: 'realm_blessing', realmBlueprintId: M7_REALM_BLUEPRINT_IDS[1] },
  },
  {
    blueprintId: M7_ARTIFACT_BLUEPRINT_IDS[7],
    kind: 'artifact',
    bandBP: M7_ARTIFACT_MAX_BAND_BP,
    capability: 'sealing',
    source: { kind: 'realm_blessing', realmBlueprintId: M7_REALM_BLUEPRINT_IDS[0] },
  },
];

const CREATURE_RECORDS: readonly M7CreatureSpeciesRecord[] = [
  {
    speciesId: M7_CREATURE_SPECIES_IDS[0],
    kind: 'creature',
    habitatProvinceIds: [P4, P5],
    mightBP: 6_500,
  },
  {
    speciesId: M7_CREATURE_SPECIES_IDS[1],
    kind: 'creature',
    habitatProvinceIds: [P2, P6],
    mightBP: 6_000,
  },
  {
    speciesId: M7_CREATURE_SPECIES_IDS[2],
    kind: 'creature',
    habitatProvinceIds: [P3, P8],
    mightBP: 5_500,
  },
  {
    speciesId: M7_CREATURE_SPECIES_IDS[3],
    kind: 'creature',
    habitatProvinceIds: [P1, P7],
    mightBP: 5_000,
  },
];

const PACT_RULE_RECORDS: readonly M7PactRuleRecord[] = [
  {
    pactRuleId: M7_PACT_RULE_IDS[0],
    kind: 'pact_rule',
    pactKind: M7_PACT_KINDS[0],
    patronKind: 'creature',
    titheResourceId: 'food',
    titheAmount: 2,
    termMonths: 24,
    grantBP: M7_PACT_GRANT_BP,
  },
  {
    pactRuleId: M7_PACT_RULE_IDS[1],
    kind: 'pact_rule',
    pactKind: M7_PACT_KINDS[1],
    patronKind: 'ruin',
    titheResourceId: 'materials',
    titheAmount: 2,
    termMonths: 12,
    grantBP: M7_PACT_GRANT_BP,
  },
  {
    pactRuleId: M7_PACT_RULE_IDS[2],
    kind: 'pact_rule',
    pactKind: M7_PACT_KINDS[2],
    patronKind: 'creature',
    titheResourceId: 'food',
    titheAmount: 1,
    termMonths: 12,
    grantBP: M7_PACT_GRANT_BP,
  },
  {
    pactRuleId: M7_PACT_RULE_IDS[3],
    kind: 'pact_rule',
    pactKind: M7_PACT_KINDS[3],
    patronKind: 'realm',
    titheResourceId: 'materials',
    titheAmount: 3,
    termMonths: 6,
    grantBP: M7_PACT_GRANT_BP,
  },
];

const REALM_RECORDS: readonly M7RealmBlueprintRecord[] = [
  {
    blueprintId: M7_REALM_BLUEPRINT_IDS[0],
    kind: 'realm',
    gateRuinBlueprintId: M7_RUIN_BLUEPRINT_IDS[0],
    realmLocationId: 'shinobi-m7:realm-location-ember-ward',
    hiddenRelicBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[7],
  },
  {
    blueprintId: M7_REALM_BLUEPRINT_IDS[1],
    kind: 'realm',
    gateRuinBlueprintId: M7_RUIN_BLUEPRINT_IDS[1],
    realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
    hiddenRelicBlueprintId: M7_ARTIFACT_BLUEPRINT_IDS[6],
  },
  {
    blueprintId: M7_REALM_BLUEPRINT_IDS[2],
    kind: 'realm',
    gateRuinBlueprintId: M7_RUIN_BLUEPRINT_IDS[2],
    realmLocationId: 'shinobi-m7:realm-location-ash-cloud',
    hiddenRelicBlueprintId: null,
  },
  {
    blueprintId: M7_REALM_BLUEPRINT_IDS[3],
    kind: 'realm',
    gateRuinBlueprintId: M7_RUIN_BLUEPRINT_IDS[3],
    realmLocationId: 'shinobi-m7:realm-location-silent-bell',
    hiddenRelicBlueprintId: null,
  },
];

const BREAKTHROUGH_PATH_RECORDS: readonly M7BreakthroughPathRecord[] = [
  {
    pathId: M7_BREAKTHROUGH_PATH_IDS[0],
    kind: 'breakthrough_path',
    prerequisite: { kind: 'holds_artifact_capability', capability: 'insight' },
  },
  {
    pathId: M7_BREAKTHROUGH_PATH_IDS[1],
    kind: 'breakthrough_path',
    prerequisite: { kind: 'active_pact_partner', pactKind: 'beast_bond' },
  },
  {
    pathId: M7_BREAKTHROUGH_PATH_IDS[2],
    kind: 'breakthrough_path',
    prerequisite: { kind: 'known_knowledge_carrier', knowledgeId: 'shinobi-m6:knowledge-12' },
  },
];

function definition(id: string, data: unknown): ContentDefinition {
  return {
    id,
    kind: M7_CONTENT_DEFINITION_KINDS[0],
    version: M7_CONTENT_VERSION,
    data: data as JsonValue,
  };
}

/** Production M7 content: 4 ruins, 8 artifacts, 4 creatures, 4 pact rules, 4 realms and 3 paths. */
export const M7_CONTENT_PACK: ContentPack = deepFreeze({
  id: M7_CONTENT_PACK_ID,
  version: M7_CONTENT_VERSION,
  definitions: [
    ...RUIN_RECORDS.map((record) => definition(record.blueprintId, record)),
    ...ARTIFACT_RECORDS.map((record) => definition(record.blueprintId, record)),
    ...CREATURE_RECORDS.map((record) => definition(record.speciesId, record)),
    ...PACT_RULE_RECORDS.map((record) => definition(record.pactRuleId, record)),
    ...REALM_RECORDS.map((record) => definition(record.blueprintId, record)),
    ...BREAKTHROUGH_PATH_RECORDS.map((record) => definition(record.pathId, record)),
  ],
}) as ContentPack;

/**
 * Pins the unmodified core, M1, M3, M4, M5 and M6 packs plus the M7 pack in one
 * registry. The M7 pack is registered through the additive `withPacks`
 * primitive; every base pack keeps its exact definitions, version and hash.
 */
export function createM7ContentRegistry(
  baseRegistry: ContentRegistry = createM6ContentRegistry(),
  m7Pack: ContentPack = M7_CONTENT_PACK,
): ContentRegistry {
  if (m7Pack.id !== M7_CONTENT_PACK_REGISTRATION.id
    || m7Pack.version !== M7_CONTENT_PACK_REGISTRATION.version) {
    throw new Error(
      `M7 content pack must be ${M7_CONTENT_PACK_REGISTRATION.packVersion}, not ${m7Pack.id}@${m7Pack.version}`,
    );
  }
  const kinds = new Set<string>(M7_CONTENT_DEFINITION_KINDS);
  for (const entry of m7Pack.definitions) {
    if (!entry.id.startsWith(`${m7Pack.id}:`)) {
      throw new Error(`M7 definition ${entry.id} is misplaced outside the ${m7Pack.id} pack`);
    }
    if (!kinds.has(entry.kind)) {
      throw new Error(`M7 content has an unknown or closed definition kind: ${entry.kind}`);
    }
  }
  return baseRegistry.withPacks(m7Pack);
}

export const M7_CONTENT_MANIFEST: ContentManifest = createM7ContentRegistry().manifest();
export const M7_CONTENT_HASH: string = M7_CONTENT_MANIFEST.hash;

/** Smallest validated read-only surface M7 consumers need from the content pack. */
export interface M7Content extends M7StateContentSource {
  readonly manifest: ContentManifest;
  readonly contentHash: string;
  readonly counts: typeof M7_CONTENT_COUNTS;
  readonly ruinBlueprints: readonly M7RuinBlueprintRecord[];
  readonly artifactBlueprints: readonly M7ArtifactBlueprintRecord[];
  readonly creatureSpecies: readonly M7CreatureSpeciesRecord[];
  readonly realmBlueprints: readonly M7RealmBlueprintRecord[];
  readonly breakthroughPaths: readonly M7BreakthroughPathRecord[];
  readonly breakthroughPathIds: readonly string[];
  readonly pactRules: Readonly<Record<M7PactKind, M7PactRuleRecord>>;
  ruinBlueprint(blueprintId: string): M7RuinBlueprintRecord;
  artifactBlueprint(blueprintId: string): M7ArtifactBlueprintRecord;
  creatureSpeciesRecord(speciesId: string): M7CreatureSpeciesRecord;
  realmBlueprint(blueprintId: string): M7RealmBlueprintRecord;
  pactRule(pactKind: M7PactKind): M7PactRuleRecord;
  breakthroughPath(pathId: string): M7BreakthroughPathRecord;
}

function assertExactIds(actual: readonly string[], expected: readonly string[], message: string): void {
  const sortedActual = [...actual].sort(compareStableIds);
  const sortedExpected = [...expected].sort(compareStableIds);
  if (sortedActual.length !== sortedExpected.length
    || sortedActual.some((id, index) => id !== sortedExpected[index])) {
    throw new Error(message);
  }
}

function recordId(record: M7BlueprintRecord): string {
  switch (record.kind) {
    case 'ruin':
    case 'artifact':
    case 'realm':
      return record.blueprintId;
    case 'creature':
      return record.speciesId;
    case 'pact_rule':
      return record.pactRuleId;
    case 'breakthrough_path':
      return record.pathId;
  }
}

/**
 * Validates the closed M7 records against the frozen design catalogs and the
 * bound M1/M3/M5/M6 content, then returns the smallest read-only resolver
 * surface M7 consumers need. Every validation failure rejects atomically before
 * any result is returned.
 */
export function m7Content(registry: ContentRegistry = createM7ContentRegistry()): M7Content {
  const manifest = registry.manifest();
  const pack = manifest.packs.find(({ id }) => id === M7_CONTENT_PACK_ID);
  if (pack === undefined) throw new Error('M7 content requires the shinobi-m7 content pack');
  if (pack.version !== M7_CONTENT_VERSION) {
    throw new Error(`M7 content pack version must be ${M7_CONTENT_VERSION}, not ${pack.version}`);
  }
  for (const basePackId of ['core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6']) {
    if (!manifest.packs.some(({ id }) => id === basePackId)) {
      throw new Error(`M7 content requires the frozen ${basePackId} content pack`);
    }
  }

  const definitions = registry.definitions();
  const m7Kinds = new Set<string>(M7_CONTENT_DEFINITION_KINDS);
  for (const entry of definitions) {
    if (m7Kinds.has(entry.kind) && !entry.id.startsWith(`${M7_CONTENT_PACK_ID}:`)) {
      throw new Error(`M7 definition ${entry.id} is misplaced outside the ${M7_CONTENT_PACK_ID} pack`);
    }
  }
  const m7Definitions = definitions.filter(({ id }) => id.startsWith(`${M7_CONTENT_PACK_ID}:`));

  const ruins = new Map<string, M7RuinBlueprintRecord>();
  const artifacts = new Map<string, M7ArtifactBlueprintRecord>();
  const creatures = new Map<string, M7CreatureSpeciesRecord>();
  const pactRulesByKind = new Map<M7PactKind, M7PactRuleRecord>();
  const realms = new Map<string, M7RealmBlueprintRecord>();
  const paths = new Map<string, M7BreakthroughPathRecord>();

  for (const entry of m7Definitions) {
    if (!m7Kinds.has(entry.kind)) {
      throw new Error(`M7 content has an unknown or closed definition kind: ${entry.kind}`);
    }
    if (entry.version !== M7_CONTENT_VERSION) {
      throw new Error(`M7 definition ${entry.id} must use version ${M7_CONTENT_VERSION}, not ${entry.version}`);
    }
    const record = m7BlueprintRecordSchema.parse(entry.data);
    const expectedId = recordId(record);
    if (entry.id !== expectedId) {
      throw new Error(`M7 definition ${entry.id} must equal its record id ${expectedId}`);
    }
    if (record.kind === 'ruin') {
      if (ruins.has(record.blueprintId)) {
        throw new Error(`Duplicate M7 ruin blueprint: ${record.blueprintId}`);
      }
      ruins.set(record.blueprintId, record);
    } else if (record.kind === 'artifact') {
      if (artifacts.has(record.blueprintId)) {
        throw new Error(`Duplicate M7 artifact blueprint: ${record.blueprintId}`);
      }
      artifacts.set(record.blueprintId, record);
    } else if (record.kind === 'creature') {
      if (creatures.has(record.speciesId)) {
        throw new Error(`Duplicate M7 creature species: ${record.speciesId}`);
      }
      creatures.set(record.speciesId, record);
    } else if (record.kind === 'pact_rule') {
      if (pactRulesByKind.has(record.pactKind)) {
        throw new Error(`Duplicate M7 pact rule: ${record.pactKind}`);
      }
      pactRulesByKind.set(record.pactKind, record);
    } else if (record.kind === 'realm') {
      if (realms.has(record.blueprintId)) {
        throw new Error(`Duplicate M7 realm blueprint: ${record.blueprintId}`);
      }
      realms.set(record.blueprintId, record);
    } else {
      if (paths.has(record.pathId)) {
        throw new Error(`Duplicate M7 breakthrough path: ${record.pathId}`);
      }
      paths.set(record.pathId, record);
    }
  }

  assertExactIds(
    [...ruins.keys()],
    M7_RUIN_BLUEPRINT_IDS,
    'M7 content must define exactly the four frozen ruin blueprints',
  );
  assertExactIds(
    [...artifacts.keys()],
    M7_ARTIFACT_BLUEPRINT_IDS,
    'M7 content must define exactly the eight frozen artifact blueprints',
  );
  assertExactIds(
    [...creatures.keys()],
    M7_CREATURE_SPECIES_IDS,
    'M7 content must define exactly the four frozen creature species',
  );
  assertExactIds(
    [...pactRulesByKind.keys()],
    M7_PACT_KINDS,
    'M7 content must define exactly the four frozen pact rules',
  );
  assertExactIds(
    [...realms.keys()],
    M7_REALM_BLUEPRINT_IDS,
    'M7 content must define exactly the four frozen realm blueprints',
  );
  assertExactIds(
    [...paths.keys()],
    M7_BREAKTHROUGH_PATH_IDS,
    'M7 content must define exactly the three frozen breakthrough paths',
  );

  const ruinBlueprints = M7_RUIN_BLUEPRINT_IDS.map((id) => ruins.get(id)!);
  const artifactBlueprints = M7_ARTIFACT_BLUEPRINT_IDS.map((id) => artifacts.get(id)!);
  const creatureSpecies = M7_CREATURE_SPECIES_IDS.map((id) => creatures.get(id)!);
  const pactRuleRecords = M7_PACT_KINDS.map((kind) => pactRulesByKind.get(kind)!);
  const realmBlueprints = M7_REALM_BLUEPRINT_IDS.map((id) => realms.get(id)!);
  const breakthroughPaths = M7_BREAKTHROUGH_PATH_IDS.map((id) => paths.get(id)!);

  if (ruinBlueprints.length !== M7_RUIN_COUNT
    || artifactBlueprints.length !== M7_ARTIFACT_BLUEPRINT_COUNT
    || creatureSpecies.length !== M7_CREATURE_SPECIES_COUNT
    || pactRuleRecords.length !== M7_PACT_KIND_COUNT
    || realmBlueprints.length !== M7_REALM_COUNT
    || breakthroughPaths.length !== M7_BREAKTHROUGH_PATHS) {
    throw new Error('M7 content counts must match the frozen M7 scale constants');
  }

  const provinceIds = new Set<string>(M5_PROVINCE_IDS);
  const ruinProvinces = new Set<string>();
  for (const ruin of ruinBlueprints) {
    for (const provinceId of ruin.candidateProvinceIds) {
      if (!provinceIds.has(provinceId)) {
        throw new Error(`M7 ruin ${ruin.blueprintId} candidate provinces must exist in the M5 province set`);
      }
      if (ruinProvinces.has(provinceId)) {
        throw new Error(`M7 ruin candidate provinces must be disjoint; ${provinceId} appears more than once`);
      }
      ruinProvinces.add(provinceId);
    }
  }
  if (ruinProvinces.size !== provinceIds.size) {
    throw new Error('M7 ruin candidate provinces must partition the eight frozen provinces');
  }

  for (const species of creatureSpecies) {
    for (const provinceId of species.habitatProvinceIds) {
      if (!provinceIds.has(provinceId)) {
        throw new Error(`M7 creature ${species.speciesId} habitat provinces must exist in the M5 province set`);
      }
    }
  }

  for (const ruin of ruinBlueprints) {
    const realm = realms.get(ruin.realmBlueprintId);
    if (realm === undefined || realm.gateRuinBlueprintId !== ruin.blueprintId) {
      throw new Error(`M7 ruin ${ruin.blueprintId} realm gate must reference the ruin and its realm reciprocally`);
    }
  }
  for (const realm of realmBlueprints) {
    const ruin = ruins.get(realm.gateRuinBlueprintId);
    if (ruin === undefined || ruin.realmBlueprintId !== realm.blueprintId) {
      throw new Error(`M7 realm ${realm.blueprintId} gate ruin must reference the realm and its ruin reciprocally`);
    }
  }

  const realmLocations = new Set<string>();
  for (const realm of realmBlueprints) {
    if (realmLocations.has(realm.realmLocationId)) {
      throw new Error(`Duplicate M7 realm location: ${realm.realmLocationId}`);
    }
    realmLocations.add(realm.realmLocationId);
  }

  const referencedInitial = new Set<string>();
  const referencedLoot = new Set<string>();
  const referencedBlessing = new Set<string>();
  for (const ruin of ruinBlueprints) {
    const initial = artifacts.get(ruin.initialArtifactBlueprintId);
    if (initial === undefined || initial.source.kind !== 'initial'
      || initial.source.ruinBlueprintId !== ruin.blueprintId) {
      throw new Error(`M7 ruin ${ruin.blueprintId} initial artifact must match the artifact source catalog`);
    }
    referencedInitial.add(initial.blueprintId);
    if (ruin.remainingRelicBlueprintId !== null) {
      const loot = artifacts.get(ruin.remainingRelicBlueprintId);
      if (loot === undefined || loot.source.kind !== 'ruin_loot'
        || loot.source.ruinBlueprintId !== ruin.blueprintId) {
        throw new Error(`M7 ruin ${ruin.blueprintId} remaining relic must match the artifact source catalog`);
      }
      referencedLoot.add(loot.blueprintId);
    }
  }
  for (const realm of realmBlueprints) {
    if (realm.hiddenRelicBlueprintId !== null) {
      const hidden = artifacts.get(realm.hiddenRelicBlueprintId);
      if (hidden === undefined || hidden.source.kind !== 'realm_blessing'
        || hidden.source.realmBlueprintId !== realm.blueprintId) {
        throw new Error(`M7 realm ${realm.blueprintId} hidden relic must match the artifact source catalog`);
      }
      referencedBlessing.add(hidden.blueprintId);
    }
  }
  let initialArtifactCount = 0;
  for (const artifact of artifactBlueprints) {
    let referenced: boolean;
    if (artifact.source.kind === 'initial') {
      initialArtifactCount += 1;
      referenced = referencedInitial.has(artifact.blueprintId);
    } else if (artifact.source.kind === 'ruin_loot') {
      referenced = referencedLoot.has(artifact.blueprintId);
    } else {
      referenced = referencedBlessing.has(artifact.blueprintId);
    }
    if (!referenced) {
      throw new Error(`M7 artifact ${artifact.blueprintId} source must be uniquely bound by the ruin/realm catalog`);
    }
  }
  if (initialArtifactCount !== M7_INITIAL_ARTIFACT_COUNT) {
    throw new Error(`M7 content must define exactly ${M7_INITIAL_ARTIFACT_COUNT} initial artifacts`);
  }

  const frozenRuins = deepFreeze(ruinBlueprints) as readonly M7RuinBlueprintRecord[];
  const frozenArtifacts = deepFreeze(artifactBlueprints) as readonly M7ArtifactBlueprintRecord[];
  const frozenCreatures = deepFreeze(creatureSpecies) as readonly M7CreatureSpeciesRecord[];
  const frozenRealmBlueprints = deepFreeze(realmBlueprints) as readonly M7RealmBlueprintRecord[];
  const frozenPaths = deepFreeze(breakthroughPaths) as readonly M7BreakthroughPathRecord[];
  const frozenPactRules = deepFreeze(Object.fromEntries(
    pactRuleRecords.map((record) => [record.pactKind, record]),
  )) as Readonly<Record<M7PactKind, M7PactRuleRecord>>;

  const ruinById = new Map(frozenRuins.map((record) => [record.blueprintId, record]));
  const artifactById = new Map(frozenArtifacts.map((record) => [record.blueprintId, record]));
  const creatureById = new Map(frozenCreatures.map((record) => [record.speciesId, record]));
  const realmById = new Map(frozenRealmBlueprints.map((record) => [record.blueprintId, record]));
  const pathById = new Map(frozenPaths.map((record) => [record.pathId, record]));

  return deepFreeze({
    manifest,
    contentHash: manifest.hash,
    counts: M7_CONTENT_COUNTS,
    ruinBlueprints: frozenRuins,
    artifactBlueprints: frozenArtifacts,
    creatureSpecies: frozenCreatures,
    realmBlueprints: frozenRealmBlueprints,
    breakthroughPaths: frozenPaths,
    breakthroughPathIds: frozenPaths.map(({ pathId }) => pathId),
    pactRules: frozenPactRules,
    ruinBlueprint(blueprintId: string): M7RuinBlueprintRecord {
      const record = ruinById.get(blueprintId);
      if (record === undefined) throw new Error(`Unknown M7 ruin blueprint: ${blueprintId}`);
      return record;
    },
    artifactBlueprint(blueprintId: string): M7ArtifactBlueprintRecord {
      const record = artifactById.get(blueprintId);
      if (record === undefined) throw new Error(`Unknown M7 artifact blueprint: ${blueprintId}`);
      return record;
    },
    creatureSpeciesRecord(speciesId: string): M7CreatureSpeciesRecord {
      const record = creatureById.get(speciesId);
      if (record === undefined) throw new Error(`Unknown M7 creature species: ${speciesId}`);
      return record;
    },
    realmBlueprint(blueprintId: string): M7RealmBlueprintRecord {
      const record = realmById.get(blueprintId);
      if (record === undefined) throw new Error(`Unknown M7 realm blueprint: ${blueprintId}`);
      return record;
    },
    pactRule(pactKind: M7PactKind): M7PactRuleRecord {
      const record = frozenPactRules[pactKind];
      if (record === undefined) throw new Error(`Unknown M7 pact rule: ${String(pactKind)}`);
      return record;
    },
    breakthroughPath(pathId: string): M7BreakthroughPathRecord {
      const record = pathById.get(pathId);
      if (record === undefined) throw new Error(`Unknown M7 breakthrough path: ${pathId}`);
      return record;
    },
  });
}
