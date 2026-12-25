import { ADDITIONS, expand, type Additions } from '../engine/additions';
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
