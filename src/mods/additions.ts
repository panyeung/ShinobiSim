import { z } from 'zod';
import { BASE } from '../engine/content';
import { AREAS, CAPABILITIES, CAREERS, SKILLS } from '../engine/types';
import type { Gives } from '../engine/content';
import type { Additions, CreatureAdd, InstitutionAdd, KnowledgeAdd, SiteAdd, TechniqueAdd, Thing } from '../engine/additions';
import { ADD_KINDS, addKindOf, type AddKind } from './add-kinds';
import { knowledgeId } from '../engine/additions';
import { NO_THINGS, type Things } from './things';

/** 招式、异兽、秘境、制度与学问的格式。内置的（content/ 下各有一个目录）与模组用同一套。 */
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
/** 指名一种制度或一项学问：自带的写 granary、k05，新添的写 b-编号、k-编号。是否存在留到 addIssues 里查。 */
const ref = z.string().min(1).max(64);
/** 机构每月给当地什么。范围也写进写作说明与文档。 */
export const GIVES = { food: [1, 4], materials: [1, 3], guard: [1, 6], order: [10, 100], vigor: [10, 60], calm: [10, 60] } as const satisfies Partial<Record<keyof Gives, readonly [number, number]>>;
export const TEACH_XP = [2, 10] as const;
const gain = (key: keyof typeof GIVES) => z.int().min(GIVES[key][0]).max(GIVES[key][1]).optional();
export const givesSchema = z.strictObject({
  food: gain('food'), materials: gain('materials'), guard: gain('guard'), order: gain('order'), vigor: gain('vigor'), calm: gain('calm'),
  teach: z.strictObject({ skill: z.enum(SKILLS), xp: z.int().min(TEACH_XP[0]).max(TEACH_XP[1]) }).optional(),
});
export const institutionSchema = z.strictObject({
  id, name, desc, posts: z.array(z.string().min(2).max(4)).min(1).max(2), career: z.enum(CAREERS),
  food: z.int().min(4).max(30), materials: z.int().min(0).max(10), upkeep: z.int().min(1).max(6), needs: ref.nullable(), gives: givesSchema,
});
export const knowledgeSchema = z.strictObject({
  id, name, desc, needs: z.array(ref).max(2), points: z.int().min(24).max(120), materials: z.int().min(1).max(4), helps: z.strictObject({ at: ref, gives: givesSchema }).nullable(),
});
export const modInstitution = institutionSchema.extend({ type: z.literal('institution') });
export const modKnowledge = knowledgeSchema.extend({ type: z.literal('knowledge') });
export const modTechnique = techniqueSchema.extend({ type: z.literal('technique') });
export const modCreature = creatureSchema.extend({ type: z.literal('creature') });
export const modSite = siteSchema.extend({ type: z.literal('site') });

export * from './add-kinds';
export type AddDef<K extends AddKind = AddKind> = { techniques: TechniqueAdd; creatures: CreatureAdd; sites: SiteAdd; institutions: InstitutionAdd; knowledge: KnowledgeAdd }[K];
export type AddDraft = z.infer<typeof modTechnique> | z.infer<typeof modCreature> | z.infer<typeof modSite> | z.infer<typeof modInstitution> | z.infer<typeof modKnowledge>;
export const isAddition = (item: { type: string }): item is AddDraft => addKindOf(item.type) !== undefined;
export const addSchema = (kind: AddKind) => ({ techniques: techniqueSchema, creatures: creatureSchema, sites: siteSchema, institutions: institutionSchema, knowledge: knowledgeSchema })[kind];

/** 一招有多厉害：威力加命中。门槛越高才可以越厉害，家族秘传可以再高一些。 */
export const strength = ({ power, hit }: Pick<TechniqueAdd, 'power' | 'hit'>): number => power + hit / 10;
export const strengthCap = ({ minXp, clan }: Pick<TechniqueAdd, 'minXp' | 'clan'>): number => Math.min(95, 30 + Math.floor(minXp / 20) + (clan === null ? 0 : 15));
export const energyFloor = (item: Pick<TechniqueAdd, 'power' | 'hit'>): number => Math.max(20, Math.ceil(20 + strength(item) / 2));

/** 好处折成分量，好比较：一份约等于每月一份粮食。 */
export const worthOf = ({ food = 0, materials = 0, guard = 0, order = 0, vigor = 0, calm = 0, teach }: Gives): number =>
  food + 1.5 * materials + 0.4 * guard + order / 50 + vigor / 20 + calm / 20 + (teach?.xp ?? 0) / 4;
export const WORTH_CAP = { institutions: 5, knowledge: 3 } as const;
/** 好处越多，养起来、建起来、研究起来越费。 */
export const upkeepFloor = (gives: Gives): number => Math.max(1, Math.ceil(worthOf(gives) / 3));
export const foodFloor = (gives: Gives): number => Math.ceil(2 * worthOf(gives)) + 2;
export const pointsFloor = (gives: Gives | null): number => Math.ceil(24 + 8 * (gives === null ? 0 : worthOf(gives)));

export interface AddText { at: string; text: string; ending: boolean }
const things = (site: SiteAdd): [at: string, item: Thing][] => [['held', site.held], ...(site.relic === null ? [] : [['relic', site.relic] as [string, Thing]]), ...(site.realm.relic === null ? [] : [['realm.relic', site.realm.relic] as [string, Thing]])];
/** 玩家会读到的每一段文字。 */
export function addTexts(item: AddDef): AddText[] {
  const pair = (at: string, { name: title, desc: text }: { name: string; desc: string }): AddText[] => [{ at: `${at}name`, text: title, ending: false }, { at: `${at}desc`, text, ending: true }];
  if ('posts' in item) return [...pair('', item), ...item.posts.map((text, index) => ({ at: `posts.${index}`, text, ending: false }))];
  return 'ward' in item ? [...pair('', item), ...pair('realm.', item.realm), ...things(item).flatMap(([at, entry]) => pair(`${at}.`, entry))] : pair('', item);
}
const NAMED = ['techniques', 'creatures', 'ruins', 'realms', 'artifacts', 'blueprints', 'knowledge'] as const;
/** 同一类里不能重名的名称，按引擎里的集合归类。 */
export function addNames(kind: AddKind, item: AddDef): { of: (typeof NAMED)[number]; at: string; name: string }[] {
  if (kind !== 'sites') return [{ of: kind === 'institutions' ? 'blueprints' : kind, at: 'name', name: item.name }];
  const site = item as SiteAdd;
  return [{ of: 'ruins', at: 'name', name: site.name }, { of: 'realms', at: 'realm.name', name: site.realm.name }, ...things(site).map(([at, entry]) => ({ of: 'artifacts' as const, at: `${at}.name`, name: entry.name }))];
}

/** 与引擎自带的或彼此重名。 */
export function nameClashes(all: Additions): { kind: AddKind; id: string; at: string; message: string }[] {
  const out: { kind: AddKind; id: string; at: string; message: string }[] = [];
  const taken = new Map<string, string>();
  for (const of of NAMED) for (const item of BASE[of]) taken.set(`${of}:${item.name}`, '自带的');
  for (const kind of Object.keys(ADD_KINDS) as AddKind[]) for (const item of all[kind]) for (const { of, at, name } of addNames(kind, item)) {
    const other = taken.get(`${of}:${name}`);
    if (other !== undefined) out.push({ kind, id: item.id, at, message: `「${name}」与${other}重名` });
    taken.set(`${of}:${name}`, ` ${item.id} `);
  }
  return out;
}

/** 顺着所需的学问往回找，会不会又找到自己。 */
function circular(item: KnowledgeAdd, own: Things): boolean {
  const seen = new Set<string>();
  const left = [...item.needs];
  for (let id = left.pop(); id !== undefined; id = left.pop()) {
    if (id === knowledgeId(item.id)) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    left.push(...(own.knowledge.find((entry) => entry.id === id)?.needs ?? []));
  }
  return false;
}

/** 格式之外的问题；没有问题时为空。own 是同一批或同一个模组里添加的，制度与学问可以彼此指名。 */
export function addIssues(item: AddDef, own: Things = NO_THINGS): { at: string; message: string }[] {
  const out: { at: string; message: string }[] = [];
  const bad = (when: boolean, at: string, message: string): void => void (when && out.push({ at, message }));
  for (const { at, text } of addTexts(item)) bad(/[{}\n]/u.test(text) || text.trim() === '', at, '不能空着，也不能用花括号或换行');
  if ('might' in item || 'ward' in item) bad(new Set(item.provinces).size !== item.provinces.length, 'provinces', '省份重复了');
  if ('ward' in item) {
    const names = things(item).map(([, entry]) => entry.name);
    bad(new Set(names).size !== names.length, 'held', '几件文物不能同名');
  }
  const known = (kind: 'blueprints' | 'knowledge', ref: string, at: string): void =>
    bad(![...BASE[kind], ...own[kind]].some((entry) => entry.id === ref), at, `没有「${ref}」这${kind === 'knowledge' ? '项学问，自带的写 k05 这样的编号，新添的写 k-编号' : '种制度，自带的写 granary 这样的编号，新添的写 b-编号'}`);
  const generous = (gives: Gives, at: string, cap: number): void => {
    const count = Object.values(gives).filter((value) => value !== undefined).length;
    bad(count < 1 || count > 2, at, '要写一样或两样好处');
    bad(worthOf(gives) > cap, at, `好处太多了：折合 ${worthOf(gives)} 份，最多 ${cap} 份`);
  };
  if ('posts' in item) {
    bad(new Set(item.posts).size !== item.posts.length, 'posts', '两个职位不能同名');
    if (item.needs !== null) known('knowledge', item.needs, 'needs');
    generous(item.gives, 'gives', WORTH_CAP.institutions);
    bad(item.upkeep < upkeepFloor(item.gives), 'upkeep', `养得太省了：这样的好处每月至少要粮食 ${upkeepFloor(item.gives)}`);
    bad(item.food < foodFloor(item.gives), 'food', `建得太省了：这样的好处至少要粮食 ${foodFloor(item.gives)}`);
  }
  if ('points' in item) {
    item.needs.forEach((need, index) => known('knowledge', need, `needs.${index}`));
    bad(new Set(item.needs).size !== item.needs.length, 'needs', '所需的学问重复了');
    bad(circular(item, own), 'needs', '绕了一圈又需要它自己，永远研究不出来');
    if (item.helps !== null) {
      known('blueprints', item.helps.at, 'helps.at');
      generous(item.helps.gives, 'helps.gives', WORTH_CAP.knowledge);
    }
    const floor = pointsFloor(item.helps?.gives ?? null);
    bad(item.points < floor, 'points', `来得太容易了：这样的好处至少要 ${floor} 点`);
  }
  if ('distances' in item) {
    const [value, cap, floor] = [strength(item), strengthCap(item), energyFloor(item)];
    bad(new Set(item.distances).size !== item.distances.length, 'distances', '距离重复了');
    bad(value > cap, 'power', `太厉害了：威力加十分之一的命中是 ${value}，门槛 ${item.minXp}${item.clan === null ? '' : ' 的家族秘传'}最多 ${cap}`);
    bad(item.energy < floor, 'energy', `太省力了：这样厉害的招式至少要耗 ${floor}`);
  }
  return out;
}
