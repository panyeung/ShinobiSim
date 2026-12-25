import { ADDITIONS, expand, type Additions } from '../engine/additions';
import type { Condition } from '../engine/systems/rules';
import { BASE, type ArtifactDef, type CreatureDef, type RealmDef, type RuinDef, type TechniqueDef } from '../engine/content';

/**
 * 风物志与短句可以指名的招式、异兽、遗迹、灵界与文物。
 * 编号与世界里的相同，例如 creatures 的 x1、x-lantern-ox。模组指自己添加的那些时不写模组名，
 * 写 x-beast 就行，用到时再换成世界里的 x-模组编号:beast。
 */
export interface Things { techniques: readonly TechniqueDef[]; creatures: readonly CreatureDef[]; ruins: readonly RuinDef[]; realms: readonly RealmDef[]; artifacts: readonly ArtifactDef[] }
export type ThingKind = keyof Things;
export const THING_KINDS = ['techniques', 'creatures', 'ruins', 'realms', 'artifacts'] as const satisfies readonly ThingKind[];
export const isThingKind = (kind: string): kind is ThingKind => (THING_KINDS as readonly string[]).includes(kind);
export const NO_THINGS: Things = { techniques: [], creatures: [], ruins: [], realms: [], artifacts: [] };

export const join = (a: Things, b: Things): Things =>
  ({ techniques: [...a.techniques, ...b.techniques], creatures: [...a.creatures, ...b.creatures], ruins: [...a.ruins, ...b.ruins], realms: [...a.realms, ...b.realms], artifacts: [...a.artifacts, ...b.artifacts] });
/** 游戏自带的与由内容新添的。 */
export const NATIVE: Things = join(BASE, expand(ADDITIONS));

type Loose = { readonly type: string; readonly id?: unknown };
const additionsOf = (definitions: readonly Loose[], scope: (id: string) => string): Additions => {
  const of = (type: string): never[] => definitions.filter((item) => item.type === type).map((item) => ({ ...item, id: scope(String(item.id)) }) as never);
  return { techniques: of('technique'), creatures: of('creature'), sites: of('site') };
};
/** 模组自己添加的那些，编号不带模组名。 */
export const ownThings = (definitions: readonly Loose[]): Things => expand(additionsOf(definitions, (id) => id));

/** 把模组里写的编号换成世界里的；不是自己添加的照原样。 */
export function scopeOf({ manifest, definitions }: { manifest: { id: string }; definitions: readonly Loose[] }): (kind: ThingKind, id: string) => string {
  const [short, full] = [ownThings(definitions), expand(additionsOf(definitions, (id) => `${manifest.id}:${id}`))];
  const map = new Map(THING_KINDS.flatMap((kind) => short[kind].map((item, index) => [`${kind}/${item.id}`, full[kind][index].id] as const)));
  return (kind, id) => map.get(`${kind}/${id}`) ?? id;
}

/** 风物志的条件里指名的东西：哪一类，哪个编号。 */
export function namedThings(known: unknown): { kind: ThingKind; id: string }[] {
  if (typeof known !== 'object' || known === null) return [];
  const [word, value] = Object.entries(known)[0] ?? [];
  if ((word === 'any' || word === 'all') && Array.isArray(value)) return value.flatMap(namedThings);
  const kind = `${word}s`;
  return isThingKind(kind) ? [{ kind, id: String(typeof value === 'object' && value !== null ? (value as { id?: unknown }).id : value) }] : [];
}

/** 规则、人生事件与故事的条件里，哪些指名了东西：写在哪个字段，是哪一类。 */
export const THING_CONDITIONS = {
  knows_technique: ['technique', 'techniques'], owns_artifact: ['artifact', 'artifacts'], in_realm: ['realm', 'realms'], near_creature: ['creature', 'creatures'], pact_with: ['creature', 'creatures'],
  near_ruin: ['ruin', 'ruins'], creature_alive: ['creature', 'creatures'], ruin_status: ['ruin', 'ruins'],
} as const satisfies Record<string, readonly [string, ThingKind]>;
export type ThingCondition = keyof typeof THING_CONDITIONS;
export const isThingCondition = (kind: string): kind is ThingCondition => Object.hasOwn(THING_CONDITIONS, kind);
const branches = (condition: Condition): readonly Condition[] | null => ('all' in condition ? condition.all : 'any' in condition ? condition.any : 'not' in condition ? [condition.not] : null);

/** 条件树里指名的全部东西。 */
export function thingsIn(condition: Condition): { kind: ThingKind; id: string }[] {
  const inner = branches(condition);
  if (inner !== null) return inner.flatMap(thingsIn);
  const [word, value] = Object.entries(condition)[0] as [string, Record<string, unknown>];
  return isThingCondition(word) ? [{ kind: THING_CONDITIONS[word][1], id: String(value[THING_CONDITIONS[word][0]]) }] : [];
}
/** 把条件里自己添加的东西换成世界里的编号；没有提到的照原样返回。 */
export function scopeCondition(condition: Condition, scope: (kind: ThingKind, id: string) => string): Condition {
  if (thingsIn(condition).length === 0) return condition;
  if ('all' in condition) return { all: condition.all.map((item) => scopeCondition(item, scope)) };
  if ('any' in condition) return { any: condition.any.map((item) => scopeCondition(item, scope)) };
  if ('not' in condition) return { not: scopeCondition(condition.not, scope) };
  const [word, value] = Object.entries(condition)[0] as [ThingCondition, Record<string, unknown>];
  const [field, kind] = THING_CONDITIONS[word];
  return { [word]: { ...value, [field]: scope(kind, String(value[field])) } } as unknown as Condition;
}

/** 后果里给出的东西：写在哪个字段，是哪一类。 */
export const GIFTS = { learn: 'techniques', artifact: 'artifacts', news: 'ruins' } as const satisfies Record<string, ThingKind>;
export type Gift = keyof typeof GIFTS;
export const GIFT_FIELDS = Object.keys(GIFTS) as Gift[];
type Giving = { readonly [K in Gift]?: string };
/** 后果里给出了哪些东西。 */
export const giftsIn = (effects: Giving | undefined): { field: Gift; kind: ThingKind; id: string }[] =>
  GIFT_FIELDS.flatMap((field) => { const id = effects?.[field]; return id === undefined ? [] : [{ field, kind: GIFTS[field], id }]; });
export const scopeGifts = <T extends Giving>(effects: T, scope: (kind: ThingKind, id: string) => string): T =>
  ({ ...effects, ...Object.fromEntries(giftsIn(effects).map(({ field, kind, id }) => [field, scope(kind, id)])) });

export const existing = (kind: ThingKind, own: Things): readonly { id: string; name: string }[] => [...NATIVE[kind], ...own[kind]];
/** 条件里指名了却不存在的东西。 */
export const missingThings = (condition: Condition | undefined, own: Things): string[] =>
  (condition === undefined ? [] : thingsIn(condition)).filter(({ kind, id }) => !existing(kind, own).some((item) => item.id === id)).map(({ id }) => `没有「${id}」这样东西`);
/** 后果里给出了却不存在的东西。 */
export const missingGifts = (effects: Giving | undefined, own: Things): string[] =>
  giftsIn(effects).filter(({ kind, id }) => !existing(kind, own).some((item) => item.id === id)).map(({ field, id }) => `${field} 写错了，没有「${id}」这样东西`);
/** 不论哪一类，按编号找名字。 */
export const thingName = (id: string, own: Things): string => THING_KINDS.flatMap((kind) => existing(kind, own).find((item) => item.id === id)?.name ?? []).at(0) ?? id;
