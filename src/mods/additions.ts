import { z } from 'zod';
import { BASE, OTHER_SURNAMES } from '../engine/content';
import { AREAS, CAPABILITIES, CAREERS, SKILLS } from '../engine/types';
import type { Gives, PathGrants } from '../engine/content';
import type { Additions, ClanAdd, CreatureAdd, InstitutionAdd, KnowledgeAdd, PactAdd, PathAdd, PlaceAdd, SiteAdd, TechniqueAdd, Thing, TownAdd } from '../engine/additions';
import { ADD_KINDS, addKindOf, type AddKind } from './add-kinds';
import { clanIds, knowledgeId, placeIds } from '../engine/additions';
import { ID_MAX, existsHere, PATRONS, NO_THINGS, type ThingKind, type Things } from './things';

/** 招式、异兽、秘境、制度、学问、地方、家族、契约与觉醒之路的格式。内置的（content/ 下各有一个目录）与模组用同一套。 */
const id = z.string().regex(/^[a-z0-9-]{1,40}$/);
const name = z.string().min(1).max(8);
const desc = z.string().min(4).max(60);
/** 新添的省、镇子、家族写 p-、s-、c- 加编号，是否存在留到 addIssues 里查。 */
const added = (letter: string) => z.string().regex(new RegExp(`^${letter}-[a-z0-9-]{1,40}$`));
const baseProvince = z.enum(BASE.provinces.map((item) => item.id));
/** 异兽与秘境所在的省，也可以是依赖的模组里的。镇子与家族要彼此指名，只能是同一个模组里的。 */
const provinces = z.array(z.union([baseProvince, z.string().regex(/^p-(?:mod-[a-z0-9-]{1,44}:)?[a-z0-9-]{1,40}$/)])).min(1).max(4);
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
const ref = z.string().min(1).max(ID_MAX);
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
/** 镇子每月产多少、用多少的范围，也写进写作说明与文档。 */
export const TOWN = { food: [15, 70], materials: [5, 20], foodMade: [2, 16], foodUsed: [4, 12], materialsMade: [0, 10], materialsUsed: [1, 7] } as const satisfies Partial<Record<keyof TownAdd, readonly [number, number]>>;
const rate = (key: keyof typeof TOWN) => z.int().min(TOWN[key][0]).max(TOWN[key][1]);
const townSchema = z.strictObject({
  name: z.string().min(2).max(5), nation: z.enum(['n1', 'n2', 'own']), clan: z.union([z.enum(BASE.clans.map((item) => item.id)), added('c')]),
  food: rate('food'), materials: rate('materials'), foodMade: rate('foodMade'), foodUsed: rate('foodUsed'), materialsMade: rate('materialsMade'), materialsUsed: rate('materialsUsed'),
});
export const placeSchema = z.strictObject({
  id, name: z.string().min(2).max(4), desc, terrain: z.string().min(2).max(4), roads: z.array(z.strictObject({ to: baseProvince, months: z.int().min(1).max(4) })).min(1).max(3), town: townSchema.nullable(),
});
export const clanSchema = z.strictObject({
  id, name: z.string().min(2).max(4), desc, home: z.union([z.enum(BASE.settlements.map((item) => item.id)), added('s')]),
  bloodline: z.strictObject({ name, desc, skill: z.enum(SKILLS) }), art: techniqueSchema.omit({ id: true, clan: true }),
});
/** 契约与觉醒之路的范围，也写进写作说明与文档。 */
export const PACT = { tithe: [1, 4], term: [6, 36], power: [0, 600] } as const;
export const PATH = { prime: [24, 120], power: [200, 900], vigor: [10, 60], calm: [10, 60], xp: [300, 3000] } as const;
const between = ([min, max]: readonly [number, number]) => z.int().min(min).max(max);
export const pactSchema = z.strictObject({
  id, name, desc, patron: z.enum(['creature', 'ruin', 'realm']), with: ref.nullable(), resource: z.enum(['food', 'materials']),
  tithe: between(PACT.tithe), term: between(PACT.term), power: between(PACT.power), gives: givesSchema.nullable(),
});
const ask = z.union([
  z.strictObject({ holds: z.enum(CAPABILITIES) }), z.strictObject({ artifact: ref }), z.strictObject({ pact: ref }), z.strictObject({ knowledge: ref }), z.strictObject({ technique: ref }), z.strictObject({ bloodline: ref }), z.strictObject({ realm: ref }),
  z.strictObject({ skill: z.strictObject({ skill: z.enum(SKILLS), xp: between(PATH.xp) }) }),
]);
export const pathSchema = z.strictObject({
  id, name, desc, asks: z.array(ask).min(1).max(3),
  grants: z.strictObject({ power: between(PATH.power).optional(), vigor: between(PATH.vigor).optional(), calm: between(PATH.calm).optional(), learn: z.strictObject({ skill: z.enum(SKILLS), xp: between(TEACH_XP) }).optional() }), prime: between(PATH.prime),
});
export const modPact = pactSchema.extend({ type: z.literal('pact') });
export const modPath = pathSchema.extend({ type: z.literal('path') });
export const modPlace = placeSchema.extend({ type: z.literal('place') });
export const modClan = clanSchema.extend({ type: z.literal('clan') });
export const modInstitution = institutionSchema.extend({ type: z.literal('institution') });
export const modKnowledge = knowledgeSchema.extend({ type: z.literal('knowledge') });
export const modTechnique = techniqueSchema.extend({ type: z.literal('technique') });
export const modCreature = creatureSchema.extend({ type: z.literal('creature') });
export const modSite = siteSchema.extend({ type: z.literal('site') });

export * from './add-kinds';
export type AddDef<K extends AddKind = AddKind> = { techniques: TechniqueAdd; creatures: CreatureAdd; sites: SiteAdd; institutions: InstitutionAdd; knowledge: KnowledgeAdd; places: PlaceAdd; clans: ClanAdd; pacts: PactAdd; paths: PathAdd }[K];
export type AddDraft = z.infer<typeof modTechnique> | z.infer<typeof modCreature> | z.infer<typeof modSite> | z.infer<typeof modInstitution> | z.infer<typeof modKnowledge> | z.infer<typeof modPlace> | z.infer<typeof modClan> | z.infer<typeof modPact> | z.infer<typeof modPath>;
export const isAddition = (item: { type: string }): item is AddDraft => addKindOf(item.type) !== undefined;
export const addSchema = (kind: AddKind) => ({ techniques: techniqueSchema, creatures: creatureSchema, sites: siteSchema, institutions: institutionSchema, knowledge: knowledgeSchema, places: placeSchema, clans: clanSchema, pacts: pactSchema, paths: pathSchema })[kind];

/** 一招有多厉害：威力加命中。门槛越高才可以越厉害，家族秘传可以再高一些。 */
export const strength = ({ power, hit }: Pick<TechniqueAdd, 'power' | 'hit'>): number => power + hit / 10;
export const strengthCap = ({ minXp, clan }: Pick<TechniqueAdd, 'minXp' | 'clan'>): number => Math.min(95, 30 + Math.floor(minXp / 20) + (clan === null ? 0 : 15));
export const energyFloor = (item: Pick<TechniqueAdd, 'power' | 'hit'>): number => Math.max(20, Math.ceil(20 + strength(item) / 2));

/** 一个镇子每月净得多少，材料一份折两份粮食。自带的六镇都在这个范围里；太富的地方会养出太多人，太穷的撑不下去。 */
export const surplus = ({ foodMade, foodUsed, materialsMade, materialsUsed }: Pick<TownAdd, 'foodMade' | 'foodUsed' | 'materialsMade' | 'materialsUsed'>): number => foodMade - foodUsed + 2 * (materialsMade - materialsUsed);
export const SURPLUS = [-3, 6] as const;

/** 好处折成分量，好比较：一份约等于每月一份粮食。 */
export const worthOf = ({ food = 0, materials = 0, guard = 0, order = 0, vigor = 0, calm = 0, teach }: Gives): number =>
  food + 1.5 * materials + 0.4 * guard + order / 50 + vigor / 20 + calm / 20 + (teach?.xp ?? 0) / 4;
export const WORTH_CAP = { institutions: 5, knowledge: 3 } as const;
/** 好处越多，养起来、建起来、研究起来越费。 */
export const upkeepFloor = (gives: Gives): number => Math.max(1, Math.ceil(worthOf(gives) / 3));
export const foodFloor = (gives: Gives): number => Math.ceil(2 * worthOf(gives)) + 2;
export const pointsFloor = (gives: Gives | null): number => Math.ceil(24 + 8 * (gives === null ? 0 : worthOf(gives)));

/** 契约的回报最多几份：供奉得越多，回报可以越多。异力每 200 点一份，好处另照 worthOf 算。 */
export const pactWorth = ({ power, gives }: Pick<PactAdd, 'power' | 'gives'>): number => power / 200 + (gives === null ? 0 : worthOf(gives));
export const pactCap = ({ resource, tithe }: Pick<PactAdd, 'resource' | 'tithe'>): number => Math.min(7, 2 + 1.5 * tithe * (resource === 'food' ? 1 : 1.5));
/** 觉醒给的折成份数，再按鼎盛多久折算；自带的三条都是 6 份、五年。要得越多，可以给得越多。 */
export const pathWorth = ({ grants: { power = 0, vigor = 0, calm = 0, learn }, prime }: { grants: PathGrants; prime: number }): number => (power / 100 + vigor / 20 + calm / 20 + (learn?.xp ?? 0) / 4) * (prime / 60);
export const pathCap = ({ asks }: Pick<PathAdd, 'asks'>): number => 4 + 2 * asks.length;
/** 觉醒至少要有一样难得的：文物、契约或身在灵界。只看本领，人人练久了都会觉醒。 */
export const RARE = ['holds', 'artifact', 'pact', 'realm'] as const;

export interface AddText { at: string; text: string; ending: boolean }
const things = (site: SiteAdd): [at: string, item: Thing][] => [['held', site.held], ...(site.relic === null ? [] : [['relic', site.relic] as [string, Thing]]), ...(site.realm.relic === null ? [] : [['realm.relic', site.realm.relic] as [string, Thing]])];
/** 玩家会读到的每一段文字。 */
export function addTexts(item: AddDef): AddText[] {
  const pair = (at: string, { name: title, desc: text }: { name: string; desc: string }): AddText[] => [{ at: `${at}name`, text: title, ending: false }, { at: `${at}desc`, text, ending: true }];
  if ('posts' in item) return [...pair('', item), ...item.posts.map((text, index) => ({ at: `posts.${index}`, text, ending: false }))];
  if ('roads' in item) return [...pair('', item), { at: 'terrain', text: item.terrain, ending: false }, ...(item.town === null ? [] : [{ at: 'town.name', text: item.town.name, ending: false }])];
  if ('bloodline' in item) return [...pair('', item), ...pair('bloodline.', item.bloodline), ...pair('art.', item.art)];
  return 'ward' in item ? [...pair('', item), ...pair('realm.', item.realm), ...things(item).flatMap(([at, entry]) => pair(`${at}.`, entry))] : pair('', item);
}
const NAMED = ['techniques', 'creatures', 'ruins', 'realms', 'artifacts', 'blueprints', 'knowledge', 'provinces', 'settlements', 'clans', 'bloodlines', 'pacts', 'paths'] as const;
/** 同一类里不能重名的名称，按引擎里的集合归类。 */
export function addNames(kind: AddKind, item: AddDef): { of: (typeof NAMED)[number]; at: string; name: string }[] {
  if (kind === 'places') { const { name: own, town } = item as PlaceAdd; return [{ of: 'provinces', at: 'name', name: own }, ...(town === null ? [] : [{ of: 'settlements' as const, at: 'town.name', name: town.name }])]; }
  if (kind === 'clans') { const def = item as ClanAdd; return [{ of: 'clans', at: 'name', name: def.name }, { of: 'bloodlines', at: 'bloodline.name', name: def.bloodline.name }, { of: 'techniques', at: 'art.name', name: def.art.name }]; }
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

const round = (value: number): number => Math.round(value * 10) / 10;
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

/** 格式之外的问题；没有问题时为空。own 是同一批或同一个模组里添加的，制度与学问、地方与家族可以彼此指名。 */
export function addIssues(item: AddDef, own: Things = NO_THINGS): { at: string; message: string }[] {
  const out: { at: string; message: string }[] = [];
  const bad = (when: boolean, at: string, message: string): void => void (when && out.push({ at, message }));
  for (const { at, text } of addTexts(item)) bad(/[{}\n]/u.test(text) || text.trim() === '', at, '不能空着，也不能用花括号或换行');
  if ('might' in item || 'ward' in item) bad(new Set(item.provinces).size !== item.provinces.length, 'provinces', '省份重复了');
  if ('provinces' in item) item.provinces.forEach((id, index) => bad(![...BASE.provinces, ...own.provinces].some((entry) => entry.id === id), `provinces.${index}`, `没有「${id}」这个省，自带的写 p1 到 p8，新添的写 p-编号`));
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
  const real = (kind: ThingKind, ref: string, at: string): void => bad(!existsHere(kind, ref, own), at, `没有「${ref}」这样东西`);
  if ('patron' in item) {
    if (item.with !== null) real(PATRONS[item.patron], item.with, 'with');
    if (item.gives !== null) {
      generous(item.gives, 'gives', Infinity);
      bad(item.gives[item.resource] !== undefined, 'gives', '供奉什么，就不能再给什么');
    }
    bad(item.power === 0 && item.gives === null, 'power', '异力是 0，又没有好处，没有人会立这样的约');
    bad(pactWorth(item) > pactCap(item), item.gives === null ? 'power' : 'gives', `回报太多了：折合 ${round(pactWorth(item))} 份，这样的供奉最多 ${round(pactCap(item))} 份`);
  }
  if ('asks' in item) {
    const words = item.asks.map((ask) => Object.entries(ask)[0] as [string, unknown]);
    words.forEach(([word, value], index) => { if (typeof value === 'string' && word !== 'holds') real((word === 'knowledge' ? word : `${word}s`) as ThingKind, value, `asks.${index}`); });
    bad(new Set(words.map(([word]) => word)).size !== words.length, 'asks', '同一类要求只能写一样');
    bad(!words.some(([word]) => (RARE as readonly string[]).includes(word)), 'asks', '至少要有一样难得的：holds、artifact、pact 或 realm，不然人人练久了都会觉醒');
    const count = Object.values(item.grants).filter((value) => value !== undefined).length;
    bad(count < 1 || count > 2, 'grants', '要给一样或两样');
    bad(pathWorth(item) > pathCap(item), 'grants', `给得太多了：折合 ${round(pathWorth(item))} 份，这样的要求最多 ${pathCap(item)} 份`);
  }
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
  if ('roads' in item) {
    bad(new Set(item.roads.map((road) => road.to)).size !== item.roads.length, 'roads', '到同一省的路写了两条');
    if (item.town !== null) {
      const { town } = item;
      const mine = town.clan.startsWith('c-') ? own.clans.find((entry) => entry.id === town.clan) : undefined;
      bad(town.clan.startsWith('c-') && mine === undefined, 'town.clan', `没有「${town.clan}」这个家族，自带的写 c1 到 c4，新添的写 c-编号`);
      bad(mine !== undefined && mine.home !== placeIds(item.id).town, 'town.clan', `${mine?.name}的 home 要写成 ${placeIds(item.id).town}，才是这里当家的家族`);
      bad(town.nation === 'own' && !town.clan.startsWith('c-'), 'town.nation', '自成一国的，要由一个新添的家族当家；一个家族不能同时统领两国');
      const net = surplus(town);
      bad(net < SURPLUS[0] || net > SURPLUS[1], 'town', `每月粮食的盈余加上两倍材料的盈余是 ${net}，要在 ${SURPLUS.join(' 到 ')} 之间`);
    }
  }
  if ('bloodline' in item) {
    bad(!/^\p{Script=Han}{1,3}氏$/u.test(item.name), 'name', '要写成姓加「氏」，例如「风见氏」');
    bad([...BASE.clans.map((entry) => entry.surname), ...OTHER_SURNAMES].includes(item.name.slice(0, -1)), 'name', '已经有人姓这个姓了');
    const home = own.settlements.find((entry) => entry.id === item.home);
    bad(item.home.startsWith('s-') && home === undefined, 'home', `没有「${item.home}」这个镇子，自带的写 s1 到 s6，新添的写 s-编号`);
    bad(home !== undefined && home.clan.startsWith('c-') && home.clan !== clanIds(item.id).clan, 'home', `${home?.name}由另一个新添的家族当家，换一处住`);
    for (const issue of addIssues({ ...item.art, id: item.id, clan: BASE.clans[0].id })) if (issue.at !== 'name' && issue.at !== 'desc') bad(true, `art.${issue.at}`, issue.message);
  }
  if ('distances' in item) {
    const [value, cap, floor] = [strength(item), strengthCap(item), energyFloor(item)];
    bad(new Set(item.distances).size !== item.distances.length, 'distances', '距离重复了');
    bad(value > cap, 'power', `太厉害了：威力加十分之一的命中是 ${value}，门槛 ${item.minXp}${item.clan === null ? '' : ' 的家族秘传'}最多 ${cap}`);
    bad(item.energy < floor, 'energy', `太省力了：这样厉害的招式至少要耗 ${floor}`);
  }
  return out;
}
