import { z } from 'zod';
import { SKILLS } from '../engine/types';
import { conditionSchema } from './condition';
import { modLife } from './life';
import { modStory } from './story';
import { RULE_EVENTS, type Effect } from '../engine/systems/rules';

export const MOD_LIMITS = { bytes: 1_048_576, depth: 16, text: 2000, mods: 16, definitions: 512, rules: 32, traits: 32, counters: 32, scenarios: 4, life: 32, stories: 8 } as const;
export const PERMISSIONS = ['change-counter', 'change-health', 'change-life', 'change-skill', 'change-stock', 'change-trait', 'request-pause'] as const;
export type ModPermission = (typeof PERMISSIONS)[number];
export const PERMISSION_NAMES: Record<ModPermission, string> = {
  'change-counter': '修改计数器', 'change-health': '修改生命与能量', 'change-life': '添加人生事件与连环故事（改变性情、关系与名声）', 'change-skill': '增加技能经验', 'change-stock': '修改粮食与材料', 'change-trait': '添加或移除特征', 'request-pause': '暂停推进',
};

const text = (max: number) => z.string().min(1).max(max);
const modId = z.string().regex(/^mod-[a-z0-9]+(-[a-z0-9]+)*$/).min(5).max(48);
const localName = z.string().regex(/^[a-z0-9-]{1,48}$/);
const reference = z.string().regex(/^mod-[a-z0-9-]+:[a-z0-9-]{1,48}$/);
const id = z.string().regex(/^[a-z][0-9]{1,3}$/);
export const version = z.string().regex(/^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/);
const amount = (max: number) => z.int().min(-max).max(max);
const none = z.strictObject({});
const skill = z.enum(SKILLS);
const stock = z.enum(['food', 'materials']);

export const effectSchema: z.ZodType<Effect> = z.union([
  z.strictObject({ adjust_vitality: z.strictObject({ amount: amount(200) }) }),
  z.strictObject({ adjust_energy: z.strictObject({ amount: amount(1000) }) }),
  z.strictObject({ grant_skill_xp: z.strictObject({ skill, amount: z.int().min(1).max(100) }) }),
  z.strictObject({ adjust_stock: z.strictObject({ resource: stock, amount: amount(20), settlement: id.nullable() }) }),
  z.strictObject({ add_trait: z.strictObject({ trait: reference }) }),
  z.strictObject({ remove_trait: z.strictObject({ trait: reference }) }),
  z.strictObject({ add_counter: z.strictObject({ counter: reference, amount: amount(1000) }) }),
  z.strictObject({ request_pause: none }),
]);

const effects = z.array(effectSchema).max(6);
const override = z.strictObject({
  type: z.literal('override'), target: z.string().regex(/^[a-z]+:[a-z][a-z0-9_]{1,20}$/), path: z.string().max(30),
  value: z.union([z.int(), z.string().max(200), z.array(z.int().min(0).max(2)).min(1).max(3)]),
});
const trait = z.strictObject({ type: z.literal('trait'), id: localName, name: text(20), desc: z.string().max(200) });
const rule = z.strictObject({
  type: z.literal('rule'), id: localName, title: text(80), body: z.string().max(2000),
  trigger: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('monthly'), every: z.int().min(1).max(120), offset: z.int().min(0).max(119) }),
    z.strictObject({ kind: z.literal('event'), event: z.enum(RULE_EVENTS) }),
  ]),
  subject: z.enum(['controlled', 'each_living', 'event_character', 'world']), when: conditionSchema.nullable(),
  chanceBP: z.int().min(1).max(10000), cooldown: z.int().min(0).max(1200), maxFirings: z.int().min(1).max(1000),
  effects: effects.min(1).nullable(),
  choices: z.array(z.strictObject({ id: localName, label: text(80), weight: z.int().min(0).max(1000), effects })).min(2).max(4).nullable(),
});
const scenario = z.strictObject({
  type: z.literal('scenario'), id: localName, title: text(80), intro: z.string().max(2000), seed: z.string().min(1).max(128).nullable(),
  start: z.union([z.literal(0), z.literal(60), z.literal(120), z.literal(180), z.literal(240)]), clan: id.nullable(),
  objectives: z.array(z.strictObject({ id: localName, label: text(120), when: conditionSchema })).min(1).max(8),
});
export const definitionSchema = z.discriminatedUnion('type', [override, trait, rule, scenario, modLife, modStory]);
export type Definition = z.infer<typeof definitionSchema>;
export type LifeDraft = Extract<Definition, { type: 'life' }>;
export type LifeDraftEffects = LifeDraft['options'][number]['effects'];
export type StoryDraft = Extract<Definition, { type: 'story' }>;
export type OverrideDef = Extract<Definition, { type: 'override' }>;

const span = z.strictObject({ min: version, below: version });
export const modSchema = z.strictObject({
  format: z.literal('shinobi-mod'), formatVersion: z.literal(1),
  manifest: z.strictObject({
    id: modId, version, title: text(80), summary: z.string().max(500), author: text(80), license: text(40),
    kind: z.enum(['addon', 'scenario', 'total_conversion']), engine: span,
    dependencies: z.array(z.strictObject({ id: modId, min: version, below: version })).max(8),
    conflicts: z.array(modId).max(16), loadAfter: z.array(modId).max(16), permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
  }),
  definitions: z.array(definitionSchema).min(1).max(MOD_LIMITS.definitions),
  contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
export type Mod = z.infer<typeof modSchema>;
export type ModDraft = Omit<Mod, 'contentHash'>;
