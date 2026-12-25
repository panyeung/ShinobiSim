import { ADDITIONS, expand, type Additions, type ClanAdd, type InstitutionAdd, type KnowledgeAdd, type PactAdd, type PathAdd, type PlaceAdd } from '../engine/additions';
import type { Condition } from '../engine/systems/rules';
import { BASE, type ArtifactDef, type BloodlineDef, type BlueprintDef, type ClanDef, type CreatureDef, type KnowledgeDef, type PactDef, type PathDef, type Province, type RealmDef, type RuinDef, type SettlementDef, type TechniqueDef } from '../engine/content';

/**
 * 风物志、短句与条件可以指名的招式、异兽、遗迹、灵界、文物、制度、学问，以及省、镇子、家族、血脉、契约与觉醒之路。
 * 编号与世界里的相同，例如 creatures 的 x1、x-lantern-ox。模组指自己添加的那些时不写模组名，
 * 写 x-beast 就行，用到时再换成世界里的 x-模组编号:beast。指依赖的模组里的，直接写后一种，见 borrow.ts。
 */
export interface Things {
  techniques: readonly TechniqueDef[]; creatures: readonly CreatureDef[]; ruins: readonly RuinDef[]; realms: readonly RealmDef[]; artifacts: readonly ArtifactDef[];
  blueprints: readonly BlueprintDef[]; knowledge: readonly KnowledgeDef[];
  provinces: readonly Province[]; settlements: readonly SettlementDef[]; clans: readonly ClanDef[]; bloodlines: readonly BloodlineDef[];
  pacts: readonly PactDef[]; paths: readonly PathDef[];
}
export type ThingKind = keyof Things;
export const THING_KINDS = ['techniques', 'creatures', 'ruins', 'realms', 'artifacts', 'blueprints', 'knowledge', 'provinces', 'settlements', 'clans', 'bloodlines', 'pacts', 'paths'] as const satisfies readonly ThingKind[];
/** 编号最长多少字：种类、模组编号、冒号、自己的编号与后缀。 */
export const ID_MAX = 100;
export const isThingKind = (kind: string): kind is ThingKind => (THING_KINDS as readonly string[]).includes(kind);
export const NO_THINGS: Things = { techniques: [], creatures: [], ruins: [], realms: [], artifacts: [], blueprints: [], knowledge: [], provinces: [], settlements: [], clans: [], bloodlines: [], pacts: [], paths: [] };
/** 省、镇子、家族与血脉，自带的那些从一开始就能指名。 */
const GEO: readonly ThingKind[] = ['provinces', 'settlements', 'clans', 'bloodlines'];
export const isGeo = (kind: ThingKind): boolean => GEO.includes(kind);

export const join = (a: Things, b: Things): Things =>
  Object.fromEntries(THING_KINDS.map((kind) => [kind, [...a[kind], ...b[kind]]])) as unknown as Things;
/** 游戏自带的与由内容新添的。 */
export const NATIVE: Things = join(BASE, expand(ADDITIONS));

type Loose = { readonly type: string; readonly id?: unknown };
const additionsOf = (definitions: readonly Loose[], scope: (id: string) => string): Additions => {
  const of = (type: string): never[] => definitions.filter((item) => item.type === type).map((item) => ({ ...item, id: scope(String(item.id)) }) as never);
  return { techniques: of('technique'), creatures: of('creature'), sites: of('site'), institutions: of('institution'), knowledge: of('knowledge'), places: of('place'), clans: of('clan'), pacts: of('pact'), paths: of('path') };
};
/** 模组自己添加的那些，编号不带模组名。 */
export const ownThings = (definitions: readonly Loose[]): Things => expand(additionsOf(definitions, (id) => id));

/** 模组添加的那些，编号是世界里的。依赖它的模组这样指名。 */
export function offered(mod: { manifest: { id: string }; definitions: readonly Loose[] }): Things {
  const scope = scopeOf(mod);
  const added = additionsOf(mod.definitions, (id) => `${mod.manifest.id}:${id}`);
  return expand(Object.fromEntries(Object.entries(added).map(([kind, items]) => [kind, (items as readonly object[]).map((item) => scopeAddition(item, scope))])) as unknown as Additions);
}

/** 把模组里写的编号换成世界里的；不是自己添加的照原样。 */
export function scopeOf({ manifest, definitions }: { manifest: { id: string }; definitions: readonly Loose[] }): (kind: ThingKind, id: string) => string {
  const [short, full] = [ownThings(definitions), expand(additionsOf(definitions, (id) => `${manifest.id}:${id}`))];
  const map = new Map(THING_KINDS.flatMap((kind) => short[kind].map((item, index) => [`${kind}/${item.id}`, full[kind][index].id] as const)));
  return (kind, id) => map.get(`${kind}/${id}`) ?? id;
}

/** 风物志的条件用的词指的是哪一类。 */
const WORD_KINDS: Record<string, ThingKind> = { knowledge: 'knowledge', visited: 'provinces', lived: 'provinces' };
export const kindOfWord = (word: string): string => WORD_KINDS[word] ?? `${word}s`;
/** 参数写成对象的，编号在哪个字段。 */
const idField = (value: object): string => ('province' in value ? 'province' : 'id');
/** 契约的对方是哪一类。 */
export const PATRONS = { creature: 'creatures', ruin: 'ruins', realm: 'realms' } as const satisfies Record<PactDef['patron'], ThingKind>;
/** 制度与学问、地方与家族彼此指名的，契约与觉醒之路指名的，以及异兽与秘境所在的省，换成世界里的编号。 */
export const scopeAddition = <T extends object>(item: T, scope: (kind: ThingKind, id: string) => string): T => {
  if ('posts' in item) { const { needs } = item as unknown as InstitutionAdd; return { ...item, needs: needs === null ? null : scope('knowledge', needs) }; }
  if ('provinces' in item) { const { provinces } = item as unknown as { provinces: string[] }; return { ...item, provinces: provinces.map((id) => scope('provinces', id)) }; }
  if ('roads' in item) { const { town } = item as unknown as PlaceAdd; return { ...item, town: town === null ? null : { ...town, clan: scope('clans', town.clan) } }; }
  if ('bloodline' in item) return { ...item, home: scope('settlements', (item as unknown as ClanAdd).home) };
  if ('patron' in item) { const { patron, with: only } = item as unknown as PactAdd; return { ...item, with: only === null ? null : scope(PATRONS[patron], only) }; }
  if ('asks' in item) return { ...item, asks: (item as unknown as PathAdd).asks.map((ask) => scopeKnown(ask, scope)) };
  if (!('points' in item)) return item;
  const { needs, helps } = item as unknown as KnowledgeAdd;
  return { ...item, needs: needs.map((id) => scope('knowledge', id)), helps: helps === null ? null : { ...helps, at: scope('blueprints', helps.at) } };
};

/** 模组的编号里自己也有冒号，只在头一个冒号处分开。 */
export function aboutOf(about: string | null): { kind: string; id: string } {
  const [kind, ...rest] = (about ?? '').split(':');
  return { kind, id: rest.join(':') };
}

/** 风物志的条件里指名的东西：哪一类，哪个编号。 */
export function namedThings(known: unknown): { kind: ThingKind; id: string }[] {
  if (typeof known !== 'object' || known === null) return [];
  const [word, value] = Object.entries(known)[0] ?? [];
  if ((word === 'any' || word === 'all') && Array.isArray(value)) return value.flatMap(namedThings);
  const kind = kindOfWord(word);
  return isThingKind(kind) ? [{ kind, id: String(typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[idField(value)] : value) }] : [];
}

/** 把条件里指名的那一样换成世界里的编号。 */
export function scopeKnown<T extends object>(leaf: T, scope: (kind: ThingKind, id: string) => string): T {
  const [word, value] = Object.entries(leaf)[0] as [string, unknown];
  const kind = kindOfWord(word);
  if (!isThingKind(kind)) return leaf;
  if (typeof value !== 'object' || value === null) return { [word]: scope(kind, String(value)) } as T;
  const field = idField(value);
  return { [word]: { ...value, [field]: scope(kind, String((value as Record<string, unknown>)[field])) } } as T;
}

/** 规则、人生事件与故事的条件里，哪些指名了东西：写在哪个字段，是哪一类。 */
export const THING_CONDITIONS = {
  knows_technique: ['technique', 'techniques'], owns_artifact: ['artifact', 'artifacts'], in_realm: ['realm', 'realms'], near_creature: ['creature', 'creatures'], pact_with: ['creature', 'creatures'],
  near_ruin: ['ruin', 'ruins'], creature_alive: ['creature', 'creatures'], ruin_status: ['ruin', 'ruins'],
  has_pact: ['pact', 'pacts'], has_path: ['path', 'paths'],
  near_institution: ['institution', 'blueprints'], knowledge_known: ['knowledge', 'knowledge'],
  in_province: ['province', 'provinces'], province_stock: ['province', 'provinces'], in_clan: ['clan', 'clans'], has_bloodline: ['bloodline', 'bloodlines'],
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

/** 自带的，或同一批里添加的。新添的东西指名别的东西时只能指这些：内置新添的不是每个世界都有。 */
export const existsHere = (kind: ThingKind, id: string, own: Things): boolean => [...BASE[kind], ...own[kind]].some((item) => item.id === id);
export const existing = (kind: ThingKind, own: Things): readonly { id: string; name: string }[] => [...NATIVE[kind], ...own[kind]];
/** 条件里指名了却不存在的东西。 */
export const missingThings = (condition: Condition | undefined, own: Things): string[] =>
  (condition === undefined ? [] : thingsIn(condition)).filter(({ kind, id }) => !existing(kind, own).some((item) => item.id === id)).map(({ id }) => `没有「${id}」这样东西`);
/** 后果里给出了却不存在的东西。 */
export const missingGifts = (effects: Giving | undefined, own: Things): string[] =>
  giftsIn(effects).filter(({ kind, id }) => !existing(kind, own).some((item) => item.id === id)).map(({ field, id }) => `${field} 写错了，没有「${id}」这样东西`);
/** 不论哪一类，按编号找名字。 */
export const thingName = (id: string, own: Things): string => THING_KINDS.flatMap((kind) => existing(kind, own).find((item) => item.id === id)?.name ?? []).at(0) ?? id;
