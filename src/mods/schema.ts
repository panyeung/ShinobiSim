import { z } from 'zod';
import { ATTRS, AXES, CAPABILITIES, SKILLS } from '../engine/types';
import { CASTS } from '../engine/life';
import { RULE_EVENTS, type Condition, type Effect } from '../engine/systems/rules';

export const MOD_LIMITS = { bytes: 1_048_576, depth: 16, text: 2000, mods: 16, definitions: 512, rules: 32, traits: 32, counters: 32, scenarios: 4, life: 32 } as const;
export const PERMISSIONS = ['change-counter', 'change-health', 'change-life', 'change-skill', 'change-stock', 'change-trait', 'request-pause'] as const;
export type ModPermission = (typeof PERMISSIONS)[number];
export const PERMISSION_NAMES: Record<ModPermission, string> = {
  'change-counter': '修改计数器', 'change-health': '修改生命与能量', 'change-life': '添加人生事件（改变性情、关系与名声）', 'change-skill': '增加技能经验', 'change-stock': '修改粮食与材料', 'change-trait': '添加或移除特征', 'request-pause': '暂停推进',
};

const text = (max: number) => z.string().min(1).max(max);
const modId = z.string().regex(/^mod-[a-z0-9]+(-[a-z0-9]+)*$/).min(5).max(48);
const localName = z.string().regex(/^[a-z0-9-]{1,48}$/);
const reference = z.string().regex(/^mod-[a-z0-9-]+:[a-z0-9-]{1,48}$/);
const id = z.string().regex(/^[a-z][0-9]{1,3}$/);
export const version = z.string().regex(/^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/);
const op = z.enum(['lt', 'lte', 'eq', 'gte', 'gt']);
const amount = (max: number) => z.int().min(-max).max(max);
const value = amount(1_000_000);
const none = z.strictObject({});
const skill = z.enum(SKILLS);
const stock = z.enum(['food', 'materials']);

export const conditionSchema: z.ZodType<Condition> = z.lazy(() => z.union([
  z.strictObject({ all: z.array(conditionSchema).min(1).max(8) }),
  z.strictObject({ any: z.array(conditionSchema).min(1).max(8) }),
  z.strictObject({ not: conditionSchema }),
  z.strictObject({ age_months: z.strictObject({ op, value }) }),
  z.strictObject({ attribute: z.strictObject({ attribute: z.enum(ATTRS), op, value }) }),
  z.strictObject({ skill_xp: z.strictObject({ skill, op, value }) }),
  z.strictObject({ vitality: z.strictObject({ op, value }) }),
  z.strictObject({ energy: z.strictObject({ op, value }) }),
  z.strictObject({ stress: z.strictObject({ op, value }) }),
  z.strictObject({ in_province: z.strictObject({ province: id }) }),
  z.strictObject({ in_clan: z.strictObject({ clan: id }) }),
  z.strictObject({ holds_office: none }),
  z.strictObject({ has_bloodline: z.strictObject({ bloodline: id }) }),
  z.strictObject({ has_trait: z.strictObject({ trait: reference }) }),
  z.strictObject({ holds_artifact: z.strictObject({ capability: z.enum(CAPABILITIES) }) }),
  z.strictObject({ is_awakened: none }),
  z.strictObject({ is_controlled: none }),
  z.strictObject({ counter: z.strictObject({ counter: reference, op, value }) }),
  z.strictObject({ month_index: z.strictObject({ op, value }) }),
  z.strictObject({ knowledge_known: z.strictObject({ knowledge: id }) }),
  z.strictObject({ province_stock: z.strictObject({ province: id, resource: stock, op, value }) }),
]));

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
const optional = <T extends z.ZodType>(shape: T) => shape.optional();
const axes = (max: number) => z.partialRecord(z.enum(AXES), amount(max));
const bond = z.partialRecord(z.enum(['trust', 'affection', 'fear', 'obligation', 'rivalry']), amount(3000));
/** 人生事件可用的后果，是内置事件的一个子集，数值范围与内置的相当。 */
const lifeEffects = z.strictObject({
  temper: optional(axes(400)), renown: optional(amount(100)), mine: optional(bond), theirs: optional(bond),
  coins: optional(z.strictObject({ with: z.enum(['other', 'town']), pay: amount(5) })), energy: optional(z.int().min(1).max(400)), hurt: optional(z.int().min(1).max(200)), stress: optional(amount(300)),
  xp: optional(z.strictObject({ skill: z.enum([...SKILLS, 'best', 'theirs']), amount: z.int().min(1).max(200) })), teach: optional(z.int().min(1).max(240)), care: optional(z.int().min(1).max(300)),
});
const lifeEcho = z.strictObject({
  after: z.int().min(1).max(240), spread: z.int().min(0).max(240), text: z.string().max(300), effects: lifeEffects, next: optional(localName),
  alone: optional(z.strictObject({ text: text(300), effects: lifeEffects })), legacy: optional(text(300)), aside: optional(z.literal(true)),
});
const life = z.strictObject({
  type: z.literal('life'), id: localName, title: text(40), body: text(500), kind: z.enum(['stage', 'chain']),
  from: z.int().min(84).max(1200), to: z.int().min(84).max(9999), every: z.int().min(12).max(1200).nullable(), cast: z.enum(CASTS).nullable(),
  options: z.array(z.strictObject({ id: localName, label: text(40), past: text(200), lean: axes(1600), effects: lifeEffects, echo: optional(lifeEcho) })).min(2).max(4),
});
export const definitionSchema = z.discriminatedUnion('type', [override, trait, rule, scenario, life]);
export type Definition = z.infer<typeof definitionSchema>;
export type LifeDraft = Extract<Definition, { type: 'life' }>;
export type LifeDraftEffects = LifeDraft['options'][number]['effects'];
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
