import { z } from 'zod';

import { compareStableIds } from './ids';
import { deepFreeze } from './freeze';
import {
  ContentRegistry,
  createM3MapRegistry,
  type ContentDefinition,
  type ContentPack,
  type JsonValue,
} from './registry';

export const M4_CONTENT_PACK_ID = 'shinobi-m4';
export const M4_CONTENT_VERSION = '1.0.0';

/**
 * Approved arena order: P1-P3 are the legacy M1 locations and P4-P8 are the
 * M3 provinces. The M4 arena definition uses this exact order and province.
 */
export const M4_ARENA_PROVINCE_IDS = deepFreeze([
  'shinobi-m1:location-hidden-leaf',
  'shinobi-m1:location-river-crossing',
  'shinobi-m1:location-training-ground',
  'shinobi-m3:province-p4',
  'shinobi-m3:province-p5',
  'shinobi-m3:province-p6',
  'shinobi-m3:province-p7',
  'shinobi-m3:province-p8',
] as const);

const DEFINITION_ID_PATTERN = /^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$/;
const definitionIdSchema = z.string().regex(DEFINITION_ID_PATTERN);

const M4_COMBAT_ACTION_IDS = [
  'advance', 'assist', 'feint', 'finish', 'guard', 'restrain', 'retreat', 'strike',
] as const;
export type M4CombatActionId = (typeof M4_COMBAT_ACTION_IDS)[number];

const M4_COMBAT_DISTANCES = ['close', 'middle', 'far'] as const;

export type M4CombatOrderCondition =
  | { readonly kind: 'energy_below'; readonly thresholdBP: number }
  | { readonly kind: 'vitality_below'; readonly thresholdBP: number }
  | { readonly kind: 'ally_incapacitated' }
  | { readonly kind: 'target_exposed' }
  | { readonly kind: 'exit_open' }
  | { readonly kind: 'always' };

/**
 * Content strategy rule. It matches the combat resolver's target-free
 * `CombatOrderRule`; player commands add a runtime target separately.
 */
export interface M4CombatOrderRule {
  readonly condition: M4CombatOrderCondition;
  readonly actionId: M4CombatActionId;
  readonly techniqueId: string | null;
}

const combatOrderConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('energy_below'), thresholdBP: z.number().int().min(0).max(10_000) }).strict(),
  z.object({ kind: z.literal('vitality_below'), thresholdBP: z.number().int().min(0).max(10_000) }).strict(),
  z.object({ kind: z.literal('ally_incapacitated') }).strict(),
  z.object({ kind: z.literal('target_exposed') }).strict(),
  z.object({ kind: z.literal('exit_open') }).strict(),
  z.object({ kind: z.literal('always') }).strict(),
]);

const combatOrderRuleSchema = z.object({
  condition: combatOrderConditionSchema,
  actionId: z.enum(M4_COMBAT_ACTION_IDS),
  techniqueId: definitionIdSchema.nullable(),
}).strict().superRefine((rule, context) => {
  if (rule.actionId === 'strike') {
    if (rule.techniqueId === null) {
      context.addIssue({ code: 'custom', path: ['techniqueId'], message: 'strike requires a technique' });
    }
  } else if (rule.techniqueId !== null) {
    context.addIssue({ code: 'custom', path: ['techniqueId'], message: 'only strike carries a technique' });
  }
});

const combatOrderRulesSchema = z.array(combatOrderRuleSchema).min(1).max(8).refine(
  (rules) => {
    const last = rules[rules.length - 1];
    return last !== undefined && last.condition.kind === 'always'
      && last.actionId === 'guard' && last.techniqueId === null;
  },
  'combat orders must end with an unconditional guard fallback',
);

const arenaDataSchema = z.object({
  arenaId: definitionIdSchema,
  provinceId: definitionIdSchema,
  initialDistance: z.enum(M4_COMBAT_DISTANCES),
  exits: z.array(z.object({
    exitId: z.string().min(1).max(64),
    open: z.boolean(),
  }).strict()).min(1).max(4).refine(
    (exits) => new Set(exits.map(({ exitId }) => exitId)).size === exits.length,
    'arena exits must be unique',
  ),
  hitModifierBP: z.number().int().min(-10_000).max(10_000),
}).strict();

const techniqueDataSchema = z.object({
  techniqueId: definitionIdSchema,
  allowedDistances: z.array(z.enum(M4_COMBAT_DISTANCES)).min(1).max(3).refine(
    (distances) => new Set(distances).size === distances.length,
    'allowed distances must be unique',
  ),
  energyCost: z.number().int().min(0).max(1_000),
  skillId: z.string().min(1).max(64),
  hitModifierBP: z.number().int().min(-10_000).max(10_000),
  damageType: z.enum(['blunt', 'cutting', 'piercing']),
  injuryArea: z.enum(['arm', 'head', 'leg', 'torso']),
  targetRuleId: z.enum([
    'hostile_living', 'hostile_incapacitated', 'ally_incapacitated', 'self', 'none',
  ]),
  counterTechniqueIds: z.array(definitionIdSchema).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'counter technique ids must be unique and sorted',
  ),
}).strict();

const strategyDataSchema = z.object({
  strategyId: definitionIdSchema,
  rules: combatOrderRulesSchema,
}).strict();

const officeAuthorityDataSchema = z.object({
  officeId: definitionIdSchema,
  combatProvinceId: definitionIdSchema,
}).strict();

export type M4Arena = z.infer<typeof arenaDataSchema>;
export type M4Technique = z.infer<typeof techniqueDataSchema>;
export type M4CombatStrategy = z.infer<typeof strategyDataSchema>;

/**
 * Smallest read-only surface the M4 engine needs. Every getter is backed by
 * the validated, frozen M4 pack and every unknown reference fails loudly.
 */
export interface M4Content {
  arena(arenaId: string): M4Arena;
  techniques(): readonly M4Technique[];
  strategy(strategyId: string): M4CombatStrategy;
  /** Null for provinces without an S1-S6 office overlay, including P7 and P8. */
  combatProvinceByOffice(officeId: string): string | null;
}

const M4_DEFINITION_KINDS = new Set([
  'm4_arena', 'm4_technique', 'm4_combat_strategy', 'm4_office_authority',
]);

const ARENA_IDS = M4_ARENA_PROVINCE_IDS.map((_, index) => `shinobi-m4:arena-p${index + 1}`);
const OFFICE_IDS = Array.from({ length: 6 }, (_, index) => `shinobi-m3:office-authority-s${index + 1}`);
const OVERLAY_IDS = Array.from({ length: 6 }, (_, index) => `shinobi-m4:office-authority-s${index + 1}`);

function definition(
  id: string,
  kind: string,
  data: JsonValue,
): ContentDefinition {
  return { id, kind, version: M4_CONTENT_VERSION, data };
}

/** One playable, deterministic NPC strategy and the technique it strikes with. */
const BASIC_STRIKE_ID = 'shinobi-m4:technique-basic-strike';
const BASIC_STRATEGY_ID = 'shinobi-m4:strategy-basic-aggressor';

export const M4_CONTENT_PACK: ContentPack = deepFreeze({
  id: M4_CONTENT_PACK_ID,
  version: M4_CONTENT_VERSION,
  definitions: [
    ...M4_ARENA_PROVINCE_IDS.map((provinceId, index) => {
      const arenaId = `shinobi-m4:arena-p${index + 1}`;
      return definition(arenaId, 'm4_arena', {
        arenaId,
        provinceId,
        initialDistance: 'middle',
        exits: [{ exitId: 'main', open: true }],
        hitModifierBP: 0,
      });
    }),
    definition(BASIC_STRIKE_ID, 'm4_technique', {
      techniqueId: BASIC_STRIKE_ID,
      allowedDistances: ['close', 'middle'],
      energyCost: 50,
      skillId: 'taijutsu',
      hitModifierBP: 0,
      damageType: 'blunt',
      injuryArea: 'torso',
      targetRuleId: 'hostile_living',
      counterTechniqueIds: [],
    }),
    definition(BASIC_STRATEGY_ID, 'm4_combat_strategy', {
      strategyId: BASIC_STRATEGY_ID,
      rules: [
        { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_STRIKE_ID },
        { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
      ],
    }),
    ...OFFICE_IDS.map((officeId, index) => definition(
      OVERLAY_IDS[index]!,
      'm4_office_authority',
      { officeId, combatProvinceId: M4_ARENA_PROVINCE_IDS[index]! },
    )),
  ],
}) as ContentPack;

function packsOf(registry: ContentRegistry): ContentPack[] {
  return registry.manifest().packs.map(({ id, version }) => ({
    id,
    version,
    definitions: registry.definitions().filter((entry) => entry.id.startsWith(`${id}:`)),
  }));
}

/**
 * Pins the unmodified core, M1 and M3 packs plus the M4 pack in one registry.
 * The base registry may be a variant such as `createM3MapRegistry(populations)`;
 * its pack hashes are preserved because every pack is rebuilt from the exact
 * definitions and version it exposes.
 */
export function createM4Registry(
  baseRegistry: ContentRegistry = createM3MapRegistry(),
  m4Pack: ContentPack = M4_CONTENT_PACK,
): ContentRegistry {
  for (const entry of m4Pack.definitions) {
    if (!entry.id.startsWith(`${m4Pack.id}:`)) {
      throw new Error(`M4 definition ${entry.id} is misplaced outside the ${m4Pack.id} pack`);
    }
  }
  return new ContentRegistry([...packsOf(baseRegistry), m4Pack]);
}

/**
 * Validates the closed M4 records against the pinned M3 map and returns the
 * smallest resolver surface for the combat engine.
 */
export function m4Content(registry: ContentRegistry = createM4Registry()): M4Content {
  const pack = registry.manifest().packs.find(({ id }) => id === M4_CONTENT_PACK_ID);
  if (pack === undefined) throw new Error('M4 content requires the shinobi-m4 content pack');
  if (pack.version !== M4_CONTENT_VERSION) {
    throw new Error(`M4 content pack version must be ${M4_CONTENT_VERSION}, not ${pack.version}`);
  }

  const definitions = registry.definitions();
  const m4Definitions = definitions.filter(({ id }) => id.startsWith(`${M4_CONTENT_PACK_ID}:`));
  for (const entry of definitions) {
    if (M4_DEFINITION_KINDS.has(entry.kind) && !entry.id.startsWith(`${M4_CONTENT_PACK_ID}:`)) {
      throw new Error(`M4 definition ${entry.id} is misplaced outside the shinobi-m4 pack`);
    }
  }
  for (const entry of m4Definitions) {
    if (!M4_DEFINITION_KINDS.has(entry.kind)) {
      throw new Error(`M4 content has an unknown or closed definition kind: ${entry.kind}`);
    }
  }

  const arenas = m4Definitions
    .filter(({ kind }) => kind === 'm4_arena')
    .map((entry) => {
      const data = arenaDataSchema.parse(entry.data);
      if (entry.id !== data.arenaId) {
        throw new Error(`M4 arena definition id ${entry.id} must equal arenaId ${data.arenaId}`);
      }
      return data;
    });
  if (arenas.length !== ARENA_IDS.length) {
    throw new Error('M4 content must define exactly eight arenas, one per approved province');
  }
  const arenaById = new Map<string, M4Arena>();
  for (const arena of arenas) {
    if (arenaById.has(arena.arenaId)) throw new Error(`Duplicate M4 arena: ${arena.arenaId}`);
    arenaById.set(arena.arenaId, arena);
  }
  const map = registry.m3Map();
  const suppliedProvinceIds = new Set(map.provinceIds);
  const suppliedLocationIds = new Set(
    (registry.m1Content()?.locations ?? []).map(({ locationId }) => locationId),
  );
  const frozenArenas = new Map<string, M4Arena>();
  for (const [index, provinceId] of M4_ARENA_PROVINCE_IDS.entries()) {
    const arenaId = ARENA_IDS[index]!;
    const arena = arenaById.get(arenaId);
    if (arena === undefined) {
      throw new Error(`M4 content is missing arena ${arenaId} or names it differently`);
    }
    if (arena.provinceId !== provinceId) {
      throw new Error(`M4 arena ${arenaId} must map to province ${provinceId}`);
    }
    if (!suppliedProvinceIds.has(arena.provinceId)) {
      throw new Error(`M4 arena ${arenaId} province ${arena.provinceId} is missing from the supplied M3 map`);
    }
    if (!suppliedLocationIds.has(arena.provinceId)) {
      throw new Error(`M4 arena ${arenaId} province ${arena.provinceId} is missing from the supplied M1 locations`);
    }
    if (arena.initialDistance !== 'middle') {
      throw new Error(`M4 arena ${arenaId} must start at middle distance`);
    }
    if (arena.exits.length !== 1 || arena.exits[0]!.exitId !== 'main' || !arena.exits[0]!.open) {
      throw new Error(`M4 arena ${arenaId} must define the open main exit`);
    }
    if (arena.hitModifierBP !== 0) {
      throw new Error(`M4 arena ${arenaId} must start with a zero hit modifier`);
    }
    frozenArenas.set(arenaId, deepFreeze(arena));
  }

  const techniques = m4Definitions
    .filter(({ kind }) => kind === 'm4_technique')
    .map((entry) => {
      const data = techniqueDataSchema.parse(entry.data);
      if (entry.id !== data.techniqueId) {
        throw new Error(`M4 technique definition id ${entry.id} must equal techniqueId ${data.techniqueId}`);
      }
      return data;
    })
    .sort((left, right) => compareStableIds(left.techniqueId, right.techniqueId));
  if (techniques.length === 0) throw new Error('M4 content requires at least one technique');
  const techniqueById = new Map<string, M4Technique>();
  // shortcut: target variants, non-blunt effects and counters lack resolver semantics; extend R2/R4 before accepting them.
  for (const technique of techniques) {
    if (techniqueById.has(technique.techniqueId)) {
      throw new Error(`Duplicate M4 technique: ${technique.techniqueId}`);
    }
    if (technique.targetRuleId !== 'hostile_living' && technique.targetRuleId !== 'hostile_incapacitated') {
      throw new Error(`M4 technique ${technique.techniqueId} uses an unsupported target rule`);
    }
    if (technique.damageType !== 'blunt') {
      throw new Error(`M4 technique ${technique.techniqueId} uses an unsupported damage type`);
    }
    if (technique.counterTechniqueIds.length > 0) {
      throw new Error(`M4 technique ${technique.techniqueId} uses unsupported counters`);
    }
    techniqueById.set(technique.techniqueId, technique);
  }
  const frozenTechniques = deepFreeze(techniques) as readonly M4Technique[];

  const strategies = m4Definitions
    .filter(({ kind }) => kind === 'm4_combat_strategy')
    .map((entry) => {
      const data = strategyDataSchema.parse(entry.data);
      if (entry.id !== data.strategyId) {
        throw new Error(`M4 strategy definition id ${entry.id} must equal strategyId ${data.strategyId}`);
      }
      return data;
    })
    .sort((left, right) => compareStableIds(left.strategyId, right.strategyId));
  if (strategies.length === 0) throw new Error('M4 content requires at least one combat strategy');
  const strategyById = new Map<string, M4CombatStrategy>();
  for (const strategy of strategies) {
    if (strategyById.has(strategy.strategyId)) {
      throw new Error(`Duplicate M4 combat strategy: ${strategy.strategyId}`);
    }
    for (const rule of strategy.rules) {
      if (rule.actionId === 'strike' && !techniqueById.has(rule.techniqueId!)) {
        throw new Error(`M4 strategy ${strategy.strategyId} references unknown technique ${rule.techniqueId}`);
      }
    }
    strategyById.set(strategy.strategyId, deepFreeze(strategy));
  }

  const officeDefinitions = m4Definitions.filter(({ kind }) => kind === 'm4_office_authority');
  if (officeDefinitions.length !== OVERLAY_IDS.length) {
    throw new Error('M4 content must define exactly six office-authority overlays for S1-S6');
  }
  const overlays = officeDefinitions.map((entry) => ({
    definitionId: entry.id,
    data: officeAuthorityDataSchema.parse(entry.data),
  }));
  const overlayByOffice = new Map<string, typeof overlays[number]>();
  for (const overlay of overlays) {
    if (overlayByOffice.has(overlay.data.officeId)) {
      throw new Error(`Duplicate M4 office-authority overlay for ${overlay.data.officeId}`);
    }
    overlayByOffice.set(overlay.data.officeId, overlay);
  }

  const combatProvinceByOffice = new Map<string, string>();
  for (const [index, office] of map.offices.entries()) {
    const overlay = overlayByOffice.get(office.officeId);
    if (overlay === undefined) {
      throw new Error(`M4 content is missing an office-authority overlay for ${office.officeId}`);
    }
    const expectedDefinitionId = OVERLAY_IDS[index]!;
    if (overlay.definitionId !== expectedDefinitionId) {
      throw new Error(`M4 office-authority overlay ${overlay.definitionId} must be named ${expectedDefinitionId}`);
    }
    const settlement = map.settlements.find(({ settlementId }) => settlementId === office.settlementId);
    if (settlement === undefined) {
      throw new Error(`M4 office ${office.officeId} references an unknown settlement ${office.settlementId}`);
    }
    if (overlay.data.combatProvinceId !== settlement.provinceId) {
      throw new Error(`M4 office ${office.officeId} combatProvinceId must equal its settlement province ${settlement.provinceId}`);
    }
    combatProvinceByOffice.set(office.officeId, overlay.data.combatProvinceId);
  }

  return deepFreeze({
    arena(arenaId: string): M4Arena {
      const arena = frozenArenas.get(arenaId);
      if (arena === undefined) throw new Error(`Unknown M4 arena: ${arenaId}`);
      return arena;
    },
    techniques(): readonly M4Technique[] {
      return frozenTechniques;
    },
    strategy(strategyId: string): M4CombatStrategy {
      const strategy = strategyById.get(strategyId);
      if (strategy === undefined) throw new Error(`Unknown M4 strategy: ${strategyId}`);
      return strategy;
    },
    combatProvinceByOffice(officeId: string): string | null {
      return combatProvinceByOffice.get(officeId) ?? null;
    },
  });
}
