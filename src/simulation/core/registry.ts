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

const locationDataSchema = z.object({ displayKey: z.string().min(1) }).strict();
const routeEdgeDataSchema = z.object({
  fromLocationId: z.string().min(1),
  toLocationId: z.string().min(1),
  durationMonths: z.number().int().positive().max(1200),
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
