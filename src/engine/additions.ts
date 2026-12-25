import type { Area, Capability, CareerId, Skill } from './types';
import type { ArtifactDef, BloodlineDef, BlueprintDef, ClanDef, CreatureDef, Gives, KnowledgeDef, PactDef, PathAsk, PathDef, PathGrants, Province, RealmDef, Route, RuinDef, SettlementDef, TechniqueDef } from './content';
import { ADDITION_DATA } from '../content/additions';

/**
 * 新添的东西：由内容写成的招式、异兽、秘境、制度、学问、地方、家族、契约与觉醒之路，在 content/ 下各有一个目录，模组也可以添加。
 * 引擎自带的十六招、四只异兽、四处秘境、六种制度、十二项学问、八省六镇四族、四种契约、三条觉醒之路在 content.ts，那些计入内容哈希，不能增减；这里的不计入，所以随时可以加写。
 */
export interface TechniqueAdd { id: string; name: string; desc: string; skill: Skill; minXp: number; energy: number; hit: number; power: number; distances: number[]; area: Area; clan: string | null }
export interface CreatureAdd { id: string; name: string; desc: string; provinces: string[]; might: number }
export interface Thing { name: string; desc: string; capability: Capability }
/** 一处秘境：一座遗迹、遗迹通往的灵界，和两处藏着的文物。 */
export interface SiteAdd {
  id: string; name: string; desc: string; provinces: string[]; ward: number;
  /** 封存在遗迹里的，打开封印之后才取得到。 */
  held: Thing;
  /** 头一次得手就能带走的，力量大一倍；没有写 null。 */
  relic: Thing | null;
  realm: { name: string; desc: string; relic: Thing | null };
}
/** 一种制度：建起来要什么，谁来主持，每月给当地什么。needs 是先要有人懂得的学问。 */
export interface InstitutionAdd { id: string; name: string; desc: string; posts: string[]; career: CareerId; food: number; materials: number; upkeep: number; needs: string | null; gives: Gives }
/** 一项学问：要在学院研究出来。helps 是给哪一种机构加什么；只用来开出新制度或下一项学问的写 null。 */
export interface KnowledgeAdd { id: string; name: string; desc: string; needs: string[]; points: number; materials: number; helps: { at: string; gives: Gives } | null }
/** 一处地方：一个新的省，通往原有各省的路，和省里的镇子；荒无人烟的 town 写 null。 */
export interface PlaceAdd { id: string; name: string; desc: string; terrain: string; roads: { to: string; months: number }[]; town: TownAdd | null }
/** 镇子。nation 写它归哪一国：n1、n2，或 own 自成一国；clan 写哪一族在此当家。 */
export interface TownAdd {
  name: string; nation: string; clan: string; food: number; materials: number;
  foodMade: number; foodUsed: number; materialsMade: number; materialsUsed: number;
}
/** 一个家族，连同它的血脉与秘传。名字以「氏」结尾，前面的就是姓。home 是哪个镇子：自带的 s1 到 s6，或新添的 s-编号。 */
export interface ClanAdd { id: string; name: string; desc: string; home: string; bloodline: { name: string; desc: string; skill: Skill }; art: Omit<TechniqueAdd, 'id' | 'clan'> }
/** 一种契约：与哪一类立，或只与其中哪一个立（with）；供奉什么；守约时给立约者多少异力，每月给供奉之地什么。 */
export interface PactAdd { id: string; name: string; desc: string; patron: PactDef['patron']; with: string | null; resource: PactDef['resource']; tithe: number; term: number; power: number; gives: Gives | null }
/** 一条觉醒之路：几样都有了才可能觉醒，给什么，鼎盛几个月。 */
export interface PathAdd { id: string; name: string; desc: string; asks: PathAsk[]; grants: PathGrants; prime: number }
export interface Additions {
  techniques: readonly TechniqueAdd[]; creatures: readonly CreatureAdd[]; sites: readonly SiteAdd[];
  institutions: readonly InstitutionAdd[]; knowledge: readonly KnowledgeAdd[];
  places: readonly PlaceAdd[]; clans: readonly ClanAdd[];
  pacts: readonly PactAdd[]; paths: readonly PathAdd[];
}

export const NO_ADDITIONS: Additions = { techniques: [], creatures: [], sites: [], institutions: [], knowledge: [], places: [], clans: [], pacts: [], paths: [] };
/** 内置的。改完要运行 npm run content；以后再多一类时，旧的生成文件里没有它，先当作空的。 */
export const ADDITIONS: Additions = { ...NO_ADDITIONS, ...ADDITION_DATA };
/** 每个新世界从内置的里面抽几样，免得写得越多世界越挤；模组添加的总会出现。招式不占地方，全部都有。 */
export const DRAWN = { creatures: 2, sites: 2, institutions: 2, knowledge: 2, places: 1, clans: 1, pacts: 1, paths: 1 } as const;

/** 世界里的编号。首字母与自带的一致：引擎靠它分辨人在省里还是灵界里。 */
export const techniqueId = (id: string): string => `t-${id}`;
export const creatureId = (id: string): string => `x-${id}`;
export const siteIds = (id: string): { ruin: string; realm: string; held: string; relic: string; gift: string } => ({ ruin: `u-${id}`, realm: `e-${id}`, held: `a-${id}-held`, relic: `a-${id}-relic`, gift: `a-${id}-gift` });

/** 制度与学问彼此指名时，写的就是这种编号，或自带的 granary、k05。 */
export const blueprintId = (id: string): string => `b-${id}`;
export const knowledgeId = (id: string): string => `k-${id}`;
/** 地方与家族彼此指名时，写的就是这种编号，或自带的 p3、s5、c2。 */
export const placeIds = (id: string): { province: string; town: string; nation: string } => ({ province: `p-${id}`, town: `s-${id}`, nation: `n-${id}` });
/** 秘传的编号里有个点：别处写的编号都不会有，所以不会与新添的招式相同。 */
export const clanIds = (id: string): { clan: string; bloodline: string; art: string } => ({ clan: `c-${id}`, bloodline: `l-${id}`, art: `t-${id}.art` });

export const pactId = (id: string): string => `o-${id}`;
export const pathId = (id: string): string => `w-${id}`;

export interface Expanded {
  techniques: TechniqueDef[]; creatures: CreatureDef[]; ruins: RuinDef[]; realms: RealmDef[]; artifacts: ArtifactDef[]; blueprints: BlueprintDef[]; knowledge: KnowledgeDef[];
  provinces: Province[]; routes: Route[]; settlements: SettlementDef[]; clans: ClanDef[]; bloodlines: BloodlineDef[]; pacts: PactDef[]; paths: PathDef[];
}
/** 化成引擎通用的条目。 */
export function expand({ techniques, creatures, sites, institutions, knowledge, places, clans, pacts, paths }: Additions): Expanded {
  const out: Expanded = {
    techniques: techniques.map((item) => ({ ...item, distances: [...item.distances], id: techniqueId(item.id) })),
    creatures: creatures.map((item) => ({ ...item, provinces: [...item.provinces], id: creatureId(item.id) })),
    ruins: [], realms: [], artifacts: [],
    blueprints: institutions.map(({ posts, ...item }) => ({ ...item, id: blueprintId(item.id), slots: [...posts] })),
    knowledge: knowledge.map(({ helps, ...item }) => ({ ...item, id: knowledgeId(item.id), needs: [...item.needs], amount: 0, initial: false, ...(helps === null ? {} : { helps }) })),
    // 在地图上画在哪里由界面按道路推算，这里不必有。
    provinces: places.map(({ id, name, desc, terrain }) => ({ id: placeIds(id).province, name, desc, terrain, x: 0, y: 0 })),
    routes: places.flatMap(({ id, roads }) => roads.map(({ to, months }, index) => ({ id: `r-${id}-${index + 1}`, a: placeIds(id).province, b: to, months }))),
    settlements: places.flatMap(({ id, town }) => (town === null ? [] : [{ ...town, id: placeIds(id).town, province: placeIds(id).province, nation: town.nation === 'own' ? placeIds(id).nation : town.nation, coins: 40 }])),
    clans: clans.map(({ id, name, desc, home }) => ({ id: clanIds(id).clan, name, desc, home, surname: name.slice(0, -1), bloodline: clanIds(id).bloodline, technique: clanIds(id).art })),
    bloodlines: clans.map(({ id, bloodline }) => ({ ...bloodline, id: clanIds(id).bloodline })),
    pacts: pacts.map(({ with: only, gives, ...item }) => ({ ...item, id: pactId(item.id), ...(only === null ? {} : { with: only }), ...(gives === null ? {} : { gives }) })),
    paths: paths.map((item) => ({ ...item, id: pathId(item.id), asks: [...item.asks] })),
  };
  out.techniques.push(...clans.map(({ id, art }) => ({ ...art, distances: [...art.distances], id: clanIds(id).art, clan: clanIds(id).clan })));
  for (const site of sites) {
    const ids = siteIds(site.id);
    const thing = (id: string, item: Thing | null, band: number): string | null => {
      if (item === null) return null;
      out.artifacts.push({ id, name: item.name, desc: item.desc, capability: item.capability, band });
      return id;
    };
    const held = thing(ids.held, site.held, 300)!;
    const relic = thing(ids.relic, site.relic, 600);
    out.ruins.push({ id: ids.ruin, name: site.name, desc: site.desc, provinces: [...site.provinces], ward: site.ward, realm: ids.realm, held, relic });
    out.realms.push({ id: ids.realm, name: site.realm.name, desc: site.realm.desc, ruin: ids.ruin, relic: thing(ids.gift, site.realm.relic, 600) });
  }
  return out;
}

/**
 * 选中的制度与学问，连同它们所需的一起。制度要的学问、学问要的学问、学问所帮的制度，缺一样就会有东西永远用不上。
 * 参数与结果都是世界里的编号，自带的不列出来。
 */
export function withNeeds(all: Pick<Expanded, 'blueprints' | 'knowledge'>, picked: readonly string[]): string[] {
  const out: string[] = [];
  const pull = (id: string): void => {
    if (out.includes(id)) return;
    const place = all.blueprints.find((item) => item.id === id);
    const study = all.knowledge.find((item) => item.id === id);
    if (place === undefined && study === undefined) return;
    out.push(id);
    for (const next of place !== undefined ? [place.needs] : [...study!.needs, study!.helps?.at ?? null]) if (next !== null) pull(next);
  };
  picked.forEach(pull);
  return out;
}

/** 选中的地方与家族，连同彼此所需的：镇子由新家族当家的，那一族要在；家族住在新镇子的，那个镇子要在。编号写 p-、c-。 */
export function withHomes({ places, clans }: Pick<Additions, 'places' | 'clans'>, picked: readonly string[]): string[] {
  const out: string[] = [];
  const pull = (id: string): void => {
    if (out.includes(id)) return;
    const place = places.find((item) => placeIds(item.id).province === id);
    const clan = clans.find((item) => clanIds(item.id).clan === id);
    if (place === undefined && clan === undefined) return;
    out.push(id);
    if (place !== undefined && place.town !== null) pull(place.town.clan);
    const home = places.find((item) => placeIds(item.id).town === clan?.home);
    if (home !== undefined) pull(placeIds(home.id).province);
  };
  picked.forEach(pull);
  return out;
}
