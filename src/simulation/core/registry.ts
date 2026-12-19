import { z } from 'zod';

import { deepFreeze } from './freeze';
import { hashCanonical } from './hash';
import { M2_RULES_BASELINE } from './m2Rules';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const DEFINITION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$/;
const PACK_ID = /^[a-z][a-z0-9-]*$/;
const HASH = /^sha256:[0-9a-f]{64}$/;

export const contentDefinitionSchema = z
  .object({
    id: z.string().regex(DEFINITION_ID, 'definition id must be namespaced, e.g. core:era.warring-clans'),
    kind: z.string().min(1),
    version: z.string().min(1),
    data: jsonValueSchema,
  })
  .strict();

export const contentPackSchema = z
  .object({
    id: z.string().regex(PACK_ID, 'pack id must be a lowercase slug'),
    version: z.string().min(1),
    definitions: z.array(contentDefinitionSchema),
  })
  .strict();

export interface ContentDefinition {
  readonly id: string;
  readonly kind: string;
  readonly version: string;
  readonly data: JsonValue;
}

export interface ContentPack {
  readonly id: string;
  readonly version: string;
  readonly definitions: readonly ContentDefinition[];
}

export interface M3MapContent {
  readonly provinceIds: readonly string[];
  readonly clans: readonly { readonly clanId: string; readonly initialMemberTemplateIds: readonly string[] }[];
  readonly offices: readonly {
    readonly officeId: string;
    readonly settlementId: string;
    readonly clanId: string;
    readonly initialHolderTemplateId: string;
    readonly controlsNewWorld: boolean;
    readonly permissions: readonly string[];
  }[];
  readonly settlements: readonly {
    readonly settlementId: string;
    readonly provinceId: string;
    readonly initialPopulation: number | null;
    readonly economy: readonly {
      readonly resourceId: string;
      readonly productionPerMonth: number;
      readonly consumptionPerMonth: number;
      readonly initialBalance: number;
    }[];
  }[];
}

const M3_PROVINCE_IDS = deepFreeze([
  'shinobi-m1:location-hidden-leaf',
  'shinobi-m1:location-river-crossing',
  'shinobi-m1:location-training-ground',
  ...Array.from({ length: 5 }, (_, index) => `shinobi-m3:province-p${index + 4}`),
] as const);
const M3_SETTLEMENT_PROVINCE_IDS = M3_PROVINCE_IDS.slice(0, 6);
const M3_CLAN_IDS = ['shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s4-s6'] as const;
const M3_HOLDER_TEMPLATE_IDS = Array.from({ length: 6 }, (_, index) => `shinobi-m3:character-holder-s${index + 1}`);
const M3_HOLDER_BIRTH_MONTH_OFFSETS = [-264, -312, -288, -264, -312, -288] as const;
const M3_SETTLEMENT_ECONOMY = [
  [
    { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 14, consumptionPerMonth: 7, initialBalance: 42 },
    { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 1, consumptionPerMonth: 2, initialBalance: 6 },
    { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
  ],
  [
    { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 8, consumptionPerMonth: 8, initialBalance: 48 },
    { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 6, consumptionPerMonth: 5, initialBalance: 15 },
    { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
  ],
  [
    { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 15, consumptionPerMonth: 11, initialBalance: 66 },
    { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 2, consumptionPerMonth: 4, initialBalance: 12 },
    { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
  ],
  [
    { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 5, consumptionPerMonth: 5, initialBalance: 30 },
    { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 9, consumptionPerMonth: 6, initialBalance: 18 },
    { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
  ],
  [
    { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 9, consumptionPerMonth: 8, initialBalance: 48 },
    { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 4, consumptionPerMonth: 4, initialBalance: 12 },
    { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
  ],
  [
    { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 3, consumptionPerMonth: 6, initialBalance: 18 },
    { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 5, consumptionPerMonth: 5, initialBalance: 15 },
    { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
  ],
] as const;

const locationDataSchema = z.object({ displayKey: z.string().min(1) }).strict();
const routeEdgeDataSchema = z.object({
  fromLocationId: z.string().min(1),
  toLocationId: z.string().min(1),
  durationMonths: z.number().int().positive().max(1200),
}).strict();
const m3SettlementMapDataSchema = z.object({
  provinceId: z.string().min(1),
  initialPopulation: z.number().int().min(0).max(1_000_000_000).nullable(),
  economy: z.array(z.object({
    resourceId: z.enum(['shinobi-m3:resource-food', 'shinobi-m3:resource-materials', 'shinobi-m3:resource-currency']),
    productionPerMonth: z.number().int().min(0).max(1_000_000_000),
    consumptionPerMonth: z.number().int().min(0).max(1_000_000_000),
    initialBalance: z.number().int().min(0).max(1_000_000_000),
  }).strict()).length(3).refine(
    (resources) => new Set(resources.map(({ resourceId }) => resourceId)).size === 3,
    'each settlement must define each resource exactly once',
  ),
}).strict();
const m3ClanDataSchema = z.object({
  initialMemberTemplateIds: z.array(z.string().regex(DEFINITION_ID)).length(3),
}).strict();
const m3AuthorityOfficeDataSchema = z.object({
  settlementId: z.string().regex(DEFINITION_ID),
  clanId: z.string().regex(DEFINITION_ID),
  initialHolderTemplateId: z.string().regex(DEFINITION_ID),
  controlsNewWorld: z.boolean(),
  permissions: z.array(z.string().min(1)).length(2),
}).strict();
const trainingGoalDataSchema = z.object({
  kind: z.literal('improve_skill'),
  skillId: z.string().min(1),
  targetXP: z.number().int().positive().max(1_000_000_000),
}).strict();
const travelGoalDataSchema = z.object({
  kind: z.literal('reach_location'),
  targetLocationIds: z.array(z.string().min(1)).min(2).max(16),
}).strict();
const goalDataSchema = z.discriminatedUnion('kind', [trainingGoalDataSchema, travelGoalDataSchema]);
const characterDataSchema = z.object({
  displayNameKey: z.string().min(1).optional(),
  initialLocationIds: z.array(z.string().min(1)).min(1).max(16),
  birthMonthOffset: z.number().int().min(-1200).max(0),
  aptitudeRangeBP: z.tuple([z.number().int().min(5000).max(15000), z.number().int().min(5000).max(15000)]),
  attributeRanges: z.record(z.string().min(1), z.tuple([z.number().int().min(0).max(10000), z.number().int().min(0).max(10000)])),
  goalTemplateIds: z.array(z.string().min(1)).min(2).max(8),
  /**
   * Optional per-skill XP for the initial roster only. Birth commands always
   * initialize registered skills at zero XP and ignore this map.
   */
  initialSkillXP: z.record(z.string().min(1), z.number().int().min(0).max(1_000_000_000)).optional(),
}).strict();

const mortalityBandSchema = z.object({
  maxAgeMonthsExclusive: z.number().int().min(1).max(100_000).nullable(),
  hazardBP: z.number().int().min(0).max(10_000),
}).strict();

/** Strict shape of the versioned `core:m2-rules` content entry. */
export const m2RulesDataSchema = z.object({
  minBiologicalParentAgeMonths: z.number().int().min(0).max(1200),
  mutationNumerator: z.number().int().min(0),
  mutationDenominator: z.number().int().min(1),
  mutationDeltaMin: z.number().int(),
  mutationDeltaMax: z.number().int(),
  teachingDurationMonths: z.number().int().min(1).max(600),
  teacherMinXp: z.number().int().min(0).max(1_000_000_000),
  teachingXpMultiplierBP: z.number().int().min(0),
  completionLearnerToTeacherTrustDelta: z.number().int().min(-10_000).max(10_000),
  completionLearnerToTeacherObligationDelta: z.number().int().min(-10_000).max(10_000),
  completionTeacherToLearnerAffectionDelta: z.number().int().min(-10_000).max(10_000),
  interruptionSurvivorToDeceasedTrustDelta: z.number().int().min(-10_000).max(10_000),
  mortalityBands: z.array(mortalityBandSchema).min(1),
}).strict().refine(
  (rules) => rules.mutationDeltaMin <= rules.mutationDeltaMax,
  'mutation delta minimum must not exceed its maximum',
).refine(
  (rules) => rules.mutationNumerator <= rules.mutationDenominator,
  'mutation numerator must not exceed its denominator',
).refine(
  (rules) => {
    const finiteCutoffs = rules.mortalityBands
      .map((band) => band.maxAgeMonthsExclusive)
      .filter((cutoff): cutoff is number => cutoff !== null);
    return finiteCutoffs.every((cutoff, index) => index === 0 || finiteCutoffs[index - 1]! < cutoff);
  },
  'mortality band finite cutoffs must be strictly ascending',
).refine(
  (rules) => {
    const openEndedIndexes = rules.mortalityBands
      .map((band, index) => (band.maxAgeMonthsExclusive === null ? index : -1))
      .filter((index) => index !== -1);
    return openEndedIndexes.length === 1 && openEndedIndexes[0] === rules.mortalityBands.length - 1;
  },
  'mortality bands must end with exactly one open-ended band',
);

export type M1Location = { locationId: string; displayKey: string };
export type M1RouteEdge = { edgeId: string; fromLocationId: string; toLocationId: string; durationMonths: number };
export type M1GoalTemplate =
  | { templateGoalId: string; kind: 'improve_skill'; skillId: string; targetXP: number }
  | { templateGoalId: string; kind: 'reach_location'; targetLocationIds: string[] };
export type M1CharacterTemplate = {
  templateId: string;
  displayNameKey?: string;
  initialLocationIds: string[];
  birthMonthOffset: number;
  aptitudeRangeBP: [number, number];
  attributeRanges: Record<string, [number, number]>;
  goalTemplateIds: string[];
  initialSkillXP?: Record<string, number>;
};
export type M2Rules = {
  readonly minBiologicalParentAgeMonths: number;
  readonly mutationNumerator: number;
  readonly mutationDenominator: number;
  readonly mutationDeltaMin: number;
  readonly mutationDeltaMax: number;
  readonly teachingDurationMonths: number;
  readonly teacherMinXp: number;
  readonly teachingXpMultiplierBP: number;
  readonly completionLearnerToTeacherTrustDelta: number;
  readonly completionLearnerToTeacherObligationDelta: number;
  readonly completionTeacherToLearnerAffectionDelta: number;
  readonly interruptionSurvivorToDeceasedTrustDelta: number;
  readonly mortalityBands: readonly {
    readonly maxAgeMonthsExclusive: number | null;
    readonly hazardBP: number;
  }[];
};
export type M1Content = {
  locations: M1Location[];
  routeEdges: M1RouteEdge[];
  goalTemplates: M1GoalTemplate[];
  characterTemplates: M1CharacterTemplate[];
  /** Validated `core:m2-rules`, or the authored baseline when absent. */
  m2Rules: M2Rules;
};

const registriesByManifestHash = new Map<string, ContentRegistry>();

function shortestDuration(edges: readonly M1RouteEdge[], from: string, to: string): number | null {
  if (from === to) return 0;
  const distance = new Map<string, number>([[from, 0]]);
  const settled = new Set<string>();
  for (;;) {
    let current: string | undefined;
    let currentDistance = Number.POSITIVE_INFINITY;
    for (const [location, value] of distance) {
      if (!settled.has(location) && value < currentDistance) {
        current = location;
        currentDistance = value;
      }
    }
    if (current === undefined) return null;
    if (current === to) return currentDistance;
    settled.add(current);
    for (const edge of edges) {
      if (edge.fromLocationId !== current) continue;
      const candidate = currentDistance + edge.durationMonths;
      if (candidate < (distance.get(edge.toLocationId) ?? Number.POSITIVE_INFINITY)) {
        distance.set(edge.toLocationId, candidate);
      }
    }
  }
}

export const contentManifestSchema = z
  .object({
    packs: z
      .array(
        z
          .object({
            id: z.string().regex(PACK_ID),
            version: z.string().min(1),
            hash: z.string().regex(HASH),
          })
          .strict(),
      )
      .refine(
        (packs) => packs.every((pack, index) => index === 0 || packs[index - 1]!.id < pack.id),
        'manifest packs must be unique and sorted by id',
      ),
    hash: z.string().regex(HASH),
  })
  .strict();

export type ContentManifest = z.infer<typeof contentManifestSchema>;

/**
 * Additive M6 content registration (M6 design §3): the strict M6 record
 * schemas and pack definitions live in `m6Content.ts`; these constants keep the
 * newly registered kinds and pack identity alongside the registry. M1–M5
 * content, definitions and hashes are untouched.
 */
export const M6_CONTENT_DEFINITION_KINDS = deepFreeze([
  'm6_blueprint',
  'm6_knowledge',
  'm6_rules',
] as const);
export type M6ContentDefinitionKind = (typeof M6_CONTENT_DEFINITION_KINDS)[number];
export const M6_CONTENT_PACK_REGISTRATION = deepFreeze({
  id: 'shinobi-m6',
  version: '1.0.0',
  packVersion: 'shinobi-m6@1.0.0',
} as const);

/**
 * Additive M7 content registration (M7 design §3): the strict M7 record
 * schemas and pack definitions live in `m7Content.ts`; these constants keep
 * the newly registered kind and pack identity alongside the registry. M1–M6
 * content, definitions and hashes are untouched.
 */
export const M7_CONTENT_DEFINITION_KINDS = deepFreeze([
  'm7_blueprint',
] as const);
export type M7ContentDefinitionKind = (typeof M7_CONTENT_DEFINITION_KINDS)[number];
export const M7_CONTENT_PACK_REGISTRATION = deepFreeze({
  id: 'shinobi-m7',
  version: '1.0.0',
  packVersion: 'shinobi-m7@1.0.0',
} as const);

/**
 * Immutable content definitions pinned into every world. M2 pins its approved
 * simulation rules in the core manifest so rule changes alter world identity.
 */
export class ContentRegistry {
  private readonly byId: Map<string, ContentDefinition>;
  private readonly definitionList: readonly ContentDefinition[];
  private readonly manifestValue: ContentManifest;

  constructor(packs: readonly ContentPack[]) {
    const parsedPacks = packs.map((pack) => contentPackSchema.parse(pack));
    const definitions: ContentDefinition[] = [];
    const seen = new Set<string>();
    const packIds = new Set<string>();

    for (const pack of parsedPacks) {
      if (packIds.has(pack.id)) {
        throw new Error(`Duplicate content pack id: ${pack.id}`);
      }
      packIds.add(pack.id);

      for (const definition of pack.definitions) {
        if (!definition.id.includes(':')) {
          throw new Error(`Content definition id must be namespaced: ${definition.id}`);
        }
        if (seen.has(definition.id)) {
          throw new Error(`Duplicate content definition id: ${definition.id}`);
        }
        seen.add(definition.id);
        definitions.push(definition);
      }
    }

    definitions.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const frozenDefinitions = deepFreeze(definitions) as readonly ContentDefinition[];

    const manifestPacks = parsedPacks
      .map((pack) => {
        const packDefinitions = definitions
          .filter((definition) => definition.id.startsWith(`${pack.id}:`))
          .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
        return {
          id: pack.id,
          version: pack.version,
          hash: hashCanonical({ id: pack.id, version: pack.version, definitions: packDefinitions }),
        };
      })
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

    this.definitionList = frozenDefinitions;
    this.byId = new Map(frozenDefinitions.map((definition) => [definition.id, definition]));
    this.manifestValue = deepFreeze(
      contentManifestSchema.parse({
        packs: manifestPacks,
        hash: hashCanonical({ definitionFormat: 1, packs: manifestPacks }),
      }),
    );
    registriesByManifestHash.set(this.manifestValue.hash, this);
  }

  get(id: string): ContentDefinition | undefined {
    return this.byId.get(id);
  }

  definitions(): readonly ContentDefinition[] {
    return this.definitionList;
  }

  manifest(): ContentManifest {
    return this.manifestValue;
  }

  /**
   * Registers additional content packs on top of this registry. Existing packs
   * are rebuilt from their exact definitions and versions, so every base pack
   * keeps its hash; the returned registry is a new value and this one is not
   * mutated.
   */
  withPacks(...packs: readonly ContentPack[]): ContentRegistry {
    const existingPacks: ContentPack[] = this.manifestValue.packs.map(({ id, version }) => ({
      id,
      version,
      definitions: this.definitionList.filter((definition) => definition.id.startsWith(`${id}:`)),
    }));
    return new ContentRegistry([...existingPacks, ...packs]);
  }

  m1Content(): M1Content | null {
    const definitions = this.definitionList;
    const locations: M1Location[] = [];
    const routeEdges: M1RouteEdge[] = [];
    const goalTemplates: M1GoalTemplate[] = [];
    const characterTemplates: M1CharacterTemplate[] = [];
    let m2Rules: M2Rules | null = null;

    for (const definition of definitions) {
      if (definition.kind === 'location') {
        locations.push({ locationId: definition.id, ...locationDataSchema.parse(definition.data) });
      } else if (definition.kind === 'route_edge') {
        routeEdges.push({ edgeId: definition.id, ...routeEdgeDataSchema.parse(definition.data) });
      } else if (definition.kind === 'goal_template') {
        const parsed = goalDataSchema.parse(definition.data);
        goalTemplates.push(parsed.kind === 'improve_skill'
          ? { templateGoalId: definition.id, ...parsed }
          : { templateGoalId: definition.id, ...parsed });
      } else if (definition.kind === 'character_template') {
        characterTemplates.push({ templateId: definition.id, ...characterDataSchema.parse(definition.data) });
      } else if (definition.kind === 'm2_rules') {
        if (m2Rules !== null) throw new Error('M2 content defines more than one m2_rules entry');
        if (definition.id !== 'core:m2-rules') throw new Error(`M2 rules must use the core:m2-rules id, not ${definition.id}`);
        m2Rules = m2RulesDataSchema.parse(definition.data);
      }
    }

    if (locations.length === 0 && routeEdges.length === 0 && goalTemplates.length === 0 && characterTemplates.length === 0) {
      return null;
    }
    const locationIds = new Set(locations.map((location) => location.locationId));
    const goalById = new Map(goalTemplates.map((goal) => [goal.templateGoalId, goal]));
    if (locations.length > 16) throw new Error('M1 content supports at most 16 locations');
    if (routeEdges.length > 64) throw new Error('M1 content supports at most 64 route edges');
    if (characterTemplates.length < 3 || characterTemplates.length > 32) {
      throw new Error('M1 roster requires 3 to 32 character templates');
    }
    if (goalTemplates.length === 0) throw new Error('M1 content requires goal templates');

    for (const edge of routeEdges) {
      if (!locationIds.has(edge.fromLocationId) || !locationIds.has(edge.toLocationId)) {
        throw new Error(`Route edge ${edge.edgeId} references an unknown location`);
      }
    }
    for (const goal of goalTemplates) {
      if (goal.kind === 'reach_location') {
        if (new Set(goal.targetLocationIds).size !== goal.targetLocationIds.length ||
            goal.targetLocationIds.some((id) => !locationIds.has(id))) {
          throw new Error(`Travel goal ${goal.templateGoalId} has duplicate or unknown destinations`);
        }
        for (const from of goal.targetLocationIds) {
          for (const to of goal.targetLocationIds) {
            const duration = shortestDuration(routeEdges, from, to);
            if (duration === null) {
              throw new Error(`Travel goal ${goal.templateGoalId} has an unreachable route destination`);
            }
            if (duration > 1200) throw new Error(`Travel goal ${goal.templateGoalId} has a shortest route longer than 1200 months`);
          }
        }
      }
    }
    for (const character of characterTemplates) {
      if (new Set(character.initialLocationIds).size !== character.initialLocationIds.length ||
          character.initialLocationIds.some((id) => !locationIds.has(id))) {
        throw new Error(`Character ${character.templateId} has an unknown initial location`);
      }
      if (character.goalTemplateIds.some((id) => !goalById.has(id))) {
        throw new Error(`Character ${character.templateId} has an unknown goal template`);
      }
      if (!character.goalTemplateIds.some((id) => goalById.get(id)?.kind === 'improve_skill')) {
        throw new Error(`Character ${character.templateId} needs an improve_skill goal to guarantee an action`);
      }
      const skills = new Set(character.goalTemplateIds.flatMap((id) => {
        const goal = goalById.get(id);
        return goal?.kind === 'improve_skill' ? [goal.skillId] : [];
      }));
      if (skills.size > 16) throw new Error(`Character ${character.templateId} has more than 16 skills`);
      for (const skillId of Object.keys(character.initialSkillXP ?? {})) {
        if (!skills.has(skillId)) {
          throw new Error(`Character ${character.templateId} gives initial XP to unregistered skill ${skillId}`);
        }
      }
      for (const goalId of character.goalTemplateIds) {
        const goal = goalById.get(goalId)!;
        if (goal.kind === 'reach_location') {
          for (const initialLocation of character.initialLocationIds) {
            for (const target of goal.targetLocationIds) {
              const duration = shortestDuration(routeEdges, initialLocation, target);
              if (duration === null) {
                throw new Error(`Travel goal ${goal.templateGoalId} is unreachable from an initial location`);
              }
              if (duration > 1200) throw new Error(`Travel goal ${goal.templateGoalId} exceeds the 1200-month route limit`);
            }
          }
        }
      }
    }

    return { locations, routeEdges, goalTemplates, characterTemplates, m2Rules: m2Rules ?? M2_RULES_BASELINE };
  }

  m3Map(): M3MapContent {
    const map = this.m1Content();
    if (!map) throw new Error('M3 map requires the M1-compatible location and route content');
    const provinceIds = map.locations.map(({ locationId }) => locationId);
    if (provinceIds.length !== M3_PROVINCE_IDS.length
      || M3_PROVINCE_IDS.some((id) => !provinceIds.includes(id))) {
      throw new Error('M3 map must define exactly the approved eight provinces');
    }
    const settlements = this.definitionList
      .filter((definition) => definition.kind === 'm3_settlement')
      .map((definition) => ({ settlementId: definition.id, ...m3SettlementMapDataSchema.parse(definition.data) }));
    if (settlements.length !== 6 || settlements.some((settlement, index) =>
      settlement.settlementId !== `shinobi-m3:settlement-s${index + 1}`
      || settlement.provinceId !== M3_SETTLEMENT_PROVINCE_IDS[index])) {
      throw new Error('M3 settlements must be S1-S6 placed in P1-P6 order');
    }
    const clans = this.definitionList
      .filter((definition) => definition.kind === 'm3_clan')
      .map((definition) => ({ clanId: definition.id, ...m3ClanDataSchema.parse(definition.data) }));
    const offices = this.definitionList
      .filter((definition) => definition.kind === 'm3_authority_office')
      .map((definition) => ({ officeId: definition.id, ...m3AuthorityOfficeDataSchema.parse(definition.data) }));
    if (clans.length !== 2 || clans.some((clan, index) => clan.clanId !== M3_CLAN_IDS[index]) ||
        new Set(clans.flatMap(({ initialMemberTemplateIds }) => initialMemberTemplateIds)).size !== 6 ||
        M3_HOLDER_TEMPLATE_IDS.some((id) => !clans.some(({ initialMemberTemplateIds }) => initialMemberTemplateIds.includes(id))) ||
        offices.length !== 6 || offices.some((office, index) =>
          office.officeId !== `shinobi-m3:office-authority-s${index + 1}` ||
          office.settlementId !== `shinobi-m3:settlement-s${index + 1}` ||
          office.initialHolderTemplateId !== M3_HOLDER_TEMPLATE_IDS[index] ||
          office.clanId !== M3_CLAN_IDS[index < 3 ? 0 : 1] ||
          office.controlsNewWorld !== (index === 0) ||
          office.permissions[0] !== `account.spend:${office.settlementId}` ||
          office.permissions[1] !== `contract.issue:${office.settlementId}`)) {
      throw new Error('M3 clan and authority-office content does not match the approved six-holder mapping');
    }
    if (M3_HOLDER_TEMPLATE_IDS.some((templateId, index) => {
      const template = map.characterTemplates.find((character) => character.templateId === templateId);
      return template === undefined || template.birthMonthOffset !== M3_HOLDER_BIRTH_MONTH_OFFSETS[index]
        || template.displayNameKey !== `character.holder.s${index + 1}`
        || template.initialLocationIds.length !== 1 || template.initialLocationIds[0] !== M3_SETTLEMENT_PROVINCE_IDS[index]
        || template.goalTemplateIds.some((goalId) => map.goalTemplates.find((goal) => goal.templateGoalId === goalId)?.kind !== 'improve_skill');
    })) {
      throw new Error('M3 initial holder templates must be adult, settlement-placed and free of autonomous travel goals');
    }
    return deepFreeze({ provinceIds: M3_PROVINCE_IDS, settlements, clans, offices });
  }
}

export function findContentRegistry(manifestHash: string): ContentRegistry | undefined {
  return registriesByManifestHash.get(manifestHash);
}

export const CORE_CONTENT_PACKS: readonly ContentPack[] = deepFreeze([
  {
    id: 'core',
    version: '0.3.0',
    definitions: [{
      id: 'core:m2-rules',
      kind: 'm2_rules',
      version: 'm2-rules-v1',
      data: M2_RULES_BASELINE as unknown as JsonValue,
    }],
  },
]) as readonly ContentPack[];

export const M1_CHARACTER_PACK: ContentPack = deepFreeze({
  id: 'shinobi-m1',
  version: '1.0.0',
  definitions: [
    ...[
      ['hidden-leaf', 'village.hidden_leaf'],
      ['river-crossing', 'landmark.river_crossing'],
      ['training-ground', 'landmark.training_ground'],
    ].map(([key, displayKey]) => ({
      id: `shinobi-m1:location-${key}`,
      kind: 'location',
      version: '1.0.0',
      data: { displayKey },
    })),
    ...[
      ['leaf-river', 'hidden-leaf', 'river-crossing', 2],
      ['river-leaf', 'river-crossing', 'hidden-leaf', 2],
      ['river-ground', 'river-crossing', 'training-ground', 1],
      ['ground-river', 'training-ground', 'river-crossing', 1],
      ['ground-leaf', 'training-ground', 'hidden-leaf', 3],
      ['leaf-ground', 'hidden-leaf', 'training-ground', 3],
    ].map(([key, from, to, duration]) => ({
      id: `shinobi-m1:route-${key}`,
      kind: 'route_edge',
      version: '1.0.0',
      data: {
        fromLocationId: `shinobi-m1:location-${from}`,
        toLocationId: `shinobi-m1:location-${to}`,
        durationMonths: Number(duration),
      },
    })),
    ...[
      ['ninjutsu', 240],
      ['taijutsu', 240],
      ['genjutsu', 240],
    ].map(([skill, targetXP]) => ({
      id: `shinobi-m1:goal-train-${skill}`,
      kind: 'goal_template',
      version: '1.0.0',
      data: { kind: 'improve_skill', skillId: skill, targetXP: Number(targetXP) },
    })),
    {
      id: 'shinobi-m1:goal-travel-village',
      kind: 'goal_template',
      version: '1.0.0',
      data: {
        kind: 'reach_location',
        targetLocationIds: ['shinobi-m1:location-hidden-leaf', 'shinobi-m1:location-river-crossing', 'shinobi-m1:location-training-ground'],
      },
    },
    ...[
      ['sakura', 'hidden-leaf', -264],
      ['ren', 'river-crossing', -312],
      ['taro', 'training-ground', -288],
    ].map(([name, location, birthMonthOffset]) => ({
      id: `shinobi-m1:character-${name}`,
      kind: 'character_template',
      version: '1.0.0',
      data: {
        initialLocationIds: [`shinobi-m1:location-${location}`],
        birthMonthOffset: Number(birthMonthOffset),
        aptitudeRangeBP: [8500, 11500],
        attributeRanges: { strength: [3500, 8500], agility: [3500, 8500], focus: [3500, 8500] },
        goalTemplateIds: [
          'shinobi-m1:goal-train-ninjutsu',
          'shinobi-m1:goal-train-taijutsu',
          'shinobi-m1:goal-travel-village',
        ],
      },
    })),
  ],
}) as ContentPack;

export function createCoreRegistry(): ContentRegistry {
  return new ContentRegistry(CORE_CONTENT_PACKS);
}

export function createM1Registry(): ContentRegistry {
  return new ContentRegistry([CORE_CONTENT_PACKS[0]!, M1_CHARACTER_PACK]);
}

const M3_MAP_PACK: ContentPack = deepFreeze({
  id: 'shinobi-m3',
  version: '1.0.0',
  definitions: [
    ...Array.from({ length: 5 }, (_, index) => ({
      id: `shinobi-m3:province-p${index + 4}`,
      kind: 'location',
      version: '1.0.0',
      data: { displayKey: `map.province.p${index + 4}` },
    })),
    ...[
      ['p1-to-p4', 'location-hidden-leaf', 'province-p4', 4],
      ['p4-to-p1', 'province-p4', 'location-hidden-leaf', 4],
      ['p4-to-p5', 'province-p4', 'province-p5', 1],
      ['p5-to-p4', 'province-p5', 'province-p4', 1],
      ['p5-to-p6', 'province-p5', 'province-p6', 1],
      ['p6-to-p5', 'province-p6', 'province-p5', 1],
      ['p6-to-p7', 'province-p6', 'province-p7', 1],
      ['p7-to-p6', 'province-p7', 'province-p6', 1],
      ['p7-to-p8', 'province-p7', 'province-p8', 1],
      ['p8-to-p7', 'province-p8', 'province-p7', 1],
      ['p8-to-p3', 'province-p8', 'location-training-ground', 4],
      ['p3-to-p8', 'location-training-ground', 'province-p8', 4],
    ].map(([key, from, to, duration]) => ({
      id: `shinobi-m3:route-${key}`,
      kind: 'route_edge',
      version: '1.0.0',
      data: {
        fromLocationId: String(from).startsWith('location-') ? `shinobi-m1:${from}` : `shinobi-m3:${from}`,
        toLocationId: String(to).startsWith('location-') ? `shinobi-m1:${to}` : `shinobi-m3:${to}`,
        durationMonths: Number(duration),
      },
    })),
    ...M3_SETTLEMENT_ECONOMY.map((economy, index) => ({
      id: `shinobi-m3:settlement-s${index + 1}`,
      kind: 'm3_settlement',
      version: '1.0.0',
      data: {
        provinceId: M3_SETTLEMENT_PROVINCE_IDS[index],
        initialPopulation: 1_000,
        economy,
      },
    })),
    ...M3_CLAN_IDS.map((id, clanIndex) => ({
      id,
      kind: 'm3_clan',
      version: '1.0.0',
      data: { initialMemberTemplateIds: M3_HOLDER_TEMPLATE_IDS.slice(clanIndex * 3, clanIndex * 3 + 3) },
    })),
    ...M3_HOLDER_TEMPLATE_IDS.map((initialHolderTemplateId, index) => {
      const settlementId = `shinobi-m3:settlement-s${index + 1}`;
      return {
        id: `shinobi-m3:office-authority-s${index + 1}`,
        kind: 'm3_authority_office',
        version: '1.0.0',
        data: {
          settlementId,
          clanId: M3_CLAN_IDS[index < 3 ? 0 : 1],
          initialHolderTemplateId,
          controlsNewWorld: index === 0,
          permissions: [`account.spend:${settlementId}`, `contract.issue:${settlementId}`],
        },
      };
    }),
    ...M3_HOLDER_TEMPLATE_IDS.map((id, index) => ({
      id,
      kind: 'character_template',
      version: '1.0.0',
      data: {
        displayNameKey: `character.holder.s${index + 1}`,
        initialLocationIds: [M3_SETTLEMENT_PROVINCE_IDS[index]],
        birthMonthOffset: M3_HOLDER_BIRTH_MONTH_OFFSETS[index],
        aptitudeRangeBP: [8500, 11500],
        attributeRanges: { strength: [3500, 8500], agility: [3500, 8500], focus: [3500, 8500] },
        goalTemplateIds: [
          'shinobi-m1:goal-train-ninjutsu',
          'shinobi-m1:goal-train-taijutsu',
          'shinobi-m1:goal-train-genjutsu',
        ],
      },
    })),
  ],
}) as ContentPack;

export function createM3MapRegistry(initialPopulations?: readonly number[]): ContentRegistry {
  if (initialPopulations !== undefined && initialPopulations.length !== 6) {
    throw new Error('M3 content must provide one initial population for each of its six settlements');
  }
  const pack = initialPopulations === undefined ? M3_MAP_PACK : {
    ...M3_MAP_PACK,
    definitions: M3_MAP_PACK.definitions.map((definition) => {
      if (definition.kind !== 'm3_settlement') return definition;
      const data = m3SettlementMapDataSchema.parse(definition.data);
      const index = Number(definition.id.slice('shinobi-m3:settlement-s'.length)) - 1;
      return { ...definition, data: { ...data, initialPopulation: initialPopulations[index] } };
    }),
  };
  return new ContentRegistry([CORE_CONTENT_PACKS[0]!, M1_CHARACTER_PACK, pack]);
}
