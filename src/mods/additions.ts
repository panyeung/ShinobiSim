import { z } from 'zod';
import { BASE } from '../engine/content';
import { AREAS, CAPABILITIES, SKILLS } from '../engine/types';
import type { Additions, CreatureAdd, SiteAdd, TechniqueAdd, Thing } from '../engine/additions';

/** 招式、异兽与秘境的格式。内置的（content/techniques/、creatures/、sites/）与模组用同一套。 */
const id = z.string().regex(/^[a-z0-9-]{1,40}$/);
const name = z.string().min(1).max(8);
const desc = z.string().min(4).max(60);
const provinces = z.array(z.enum(BASE.provinces.map((item) => item.id))).min(1).max(4);
const thing = z.strictObject({ name, desc, capability: z.enum(CAPABILITIES) });

export const techniqueSchema = z.strictObject({
  id, name, desc, skill: z.enum(SKILLS), minXp: z.int().min(0).max(3000), energy: z.int().min(10).max(150), hit: z.int().min(-800).max(800), power: z.int().min(-50).max(90),
  distances: z.array(z.int().min(0).max(2)).min(1).max(3), area: z.enum(AREAS), clan: z.enum(BASE.clans.map((item) => item.id)).nullable(),
});
export const creatureSchema = z.strictObject({ id, name, desc, provinces, might: z.int().min(3000).max(9000) });
export const siteSchema = z.strictObject({
  id, name, desc, provinces, ward: z.int().min(2000).max(8000), held: thing, relic: thing.nullable(), realm: z.strictObject({ name, desc, relic: thing.nullable() }),
});
export const modTechnique = techniqueSchema.extend({ type: z.literal('technique') });
export const modCreature = creatureSchema.extend({ type: z.literal('creature') });
export const modSite = siteSchema.extend({ type: z.literal('site') });

/** 定义的种类、目录名与说法对照。 */
export const ADD_KINDS = { techniques: { type: 'technique', label: '招式' }, creatures: { type: 'creature', label: '异兽' }, sites: { type: 'site', label: '秘境' } } as const;
export type AddKind = keyof typeof ADD_KINDS;
export const ADD_IDS = Object.keys(ADD_KINDS) as AddKind[];
export type AddDef<K extends AddKind = AddKind> = { techniques: TechniqueAdd; creatures: CreatureAdd; sites: SiteAdd }[K];
export type AddDraft = z.infer<typeof modTechnique> | z.infer<typeof modCreature> | z.infer<typeof modSite>;
export const addKindOf = (type: string): AddKind | undefined => ADD_IDS.find((kind) => ADD_KINDS[kind].type === type);
export const isAddition = (item: { type: string }): item is AddDraft => addKindOf(item.type) !== undefined;
export const addSchema = (kind: AddKind) => ({ techniques: techniqueSchema, creatures: creatureSchema, sites: siteSchema })[kind];

/** 一招有多厉害：威力加命中。门槛越高才可以越厉害，家族秘传可以再高一些。 */
export const strength = ({ power, hit }: Pick<TechniqueAdd, 'power' | 'hit'>): number => power + hit / 10;
export const strengthCap = ({ minXp, clan }: Pick<TechniqueAdd, 'minXp' | 'clan'>): number => Math.min(95, 30 + Math.floor(minXp / 20) + (clan === null ? 0 : 15));
export const energyFloor = (item: Pick<TechniqueAdd, 'power' | 'hit'>): number => Math.max(20, Math.ceil(20 + strength(item) / 2));

export interface AddText { at: string; text: string; ending: boolean }
const things = (site: SiteAdd): [at: string, item: Thing][] => [['held', site.held], ...(site.relic === null ? [] : [['relic', site.relic] as [string, Thing]]), ...(site.realm.relic === null ? [] : [['realm.relic', site.realm.relic] as [string, Thing]])];
/** 玩家会读到的每一段文字。 */
export function addTexts(item: AddDef): AddText[] {
  const pair = (at: string, { name: title, desc: text }: { name: string; desc: string }): AddText[] => [{ at: `${at}name`, text: title, ending: false }, { at: `${at}desc`, text, ending: true }];
  return 'ward' in item ? [...pair('', item), ...pair('realm.', item.realm), ...things(item).flatMap(([at, entry]) => pair(`${at}.`, entry))] : pair('', item);
}
/** 同一类里不能重名的名称，按引擎里的集合归类。 */
export function addNames(kind: AddKind, item: AddDef): { of: 'techniques' | 'creatures' | 'ruins' | 'realms' | 'artifacts'; at: string; name: string }[] {
  if (kind !== 'sites') return [{ of: kind, at: 'name', name: item.name }];
  const site = item as SiteAdd;
  return [{ of: 'ruins', at: 'name', name: site.name }, { of: 'realms', at: 'realm.name', name: site.realm.name }, ...things(site).map(([at, entry]) => ({ of: 'artifacts' as const, at: `${at}.name`, name: entry.name }))];
}

/** 与引擎自带的或彼此重名。 */
export function nameClashes(all: Additions): { kind: AddKind; id: string; at: string; message: string }[] {
  const out: { kind: AddKind; id: string; at: string; message: string }[] = [];
  const taken = new Map<string, string>();
  for (const of of ['techniques', 'creatures', 'ruins', 'realms', 'artifacts'] as const) for (const item of BASE[of]) taken.set(`${of}:${item.name}`, '自带的');
  for (const kind of Object.keys(ADD_KINDS) as AddKind[]) for (const item of all[kind]) for (const { of, at, name } of addNames(kind, item)) {
    const other = taken.get(`${of}:${name}`);
    if (other !== undefined) out.push({ kind, id: item.id, at, message: `「${name}」与${other}重名` });
    taken.set(`${of}:${name}`, ` ${item.id} `);
  }
  return out;
}

/** 格式之外的问题；没有问题时为空。 */
export function addIssues(item: AddDef): { at: string; message: string }[] {
  const out: { at: string; message: string }[] = [];
  const bad = (when: boolean, at: string, message: string): void => void (when && out.push({ at, message }));
  for (const { at, text } of addTexts(item)) bad(/[{}\n]/u.test(text) || text.trim() === '', at, '不能空着，也不能用花括号或换行');
  if ('might' in item || 'ward' in item) bad(new Set(item.provinces).size !== item.provinces.length, 'provinces', '省份重复了');
  if ('ward' in item) {
    const names = things(item).map(([, entry]) => entry.name);
    bad(new Set(names).size !== names.length, 'held', '几件文物不能同名');
  }
  if ('distances' in item) {
    const [value, cap, floor] = [strength(item), strengthCap(item), energyFloor(item)];
    bad(new Set(item.distances).size !== item.distances.length, 'distances', '距离重复了');
    bad(value > cap, 'power', `太厉害了：威力加十分之一的命中是 ${value}，门槛 ${item.minXp}${item.clan === null ? '' : ' 的家族秘传'}最多 ${cap}`);
    bad(item.energy < floor, 'energy', `太省力了：这样厉害的招式至少要耗 ${floor}`);
  }
  return out;
}
