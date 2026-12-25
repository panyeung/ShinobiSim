import type { Area, Capability, CareerId, Skill } from './types';
import type { ArtifactDef, BlueprintDef, CreatureDef, Gives, KnowledgeDef, RealmDef, RuinDef, TechniqueDef } from './content';
import { ADDITION_DATA } from '../content/additions';

/**
 * 新添的东西：由内容写成的招式、异兽、秘境、制度与学问，在 content/ 下各有一个目录，模组也可以添加。
 * 引擎自带的十六招、四只异兽、四处秘境、六种制度、十二项学问在 content.ts，那些计入内容哈希，不能增减；这里的不计入，所以随时可以加写。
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
export interface Additions {
  techniques: readonly TechniqueAdd[]; creatures: readonly CreatureAdd[]; sites: readonly SiteAdd[];
  institutions: readonly InstitutionAdd[]; knowledge: readonly KnowledgeAdd[];
}

export const NO_ADDITIONS: Additions = { techniques: [], creatures: [], sites: [], institutions: [], knowledge: [] };
/** 内置的。改完要运行 npm run content；以后再多一类时，旧的生成文件里没有它，先当作空的。 */
export const ADDITIONS: Additions = { ...NO_ADDITIONS, ...ADDITION_DATA };
/** 每个新世界从内置的里面抽几样，免得写得越多世界越挤；模组添加的总会出现。招式不占地方，全部都有。 */
export const DRAWN = { creatures: 2, sites: 2, institutions: 2, knowledge: 2 } as const;

/** 世界里的编号。首字母与自带的一致：引擎靠它分辨人在省里还是灵界里。 */
export const techniqueId = (id: string): string => `t-${id}`;
export const creatureId = (id: string): string => `x-${id}`;
export const siteIds = (id: string): { ruin: string; realm: string; held: string; relic: string; gift: string } => ({ ruin: `u-${id}`, realm: `e-${id}`, held: `a-${id}-held`, relic: `a-${id}-relic`, gift: `a-${id}-gift` });

/** 制度与学问彼此指名时，写的就是这种编号，或自带的 granary、k05。 */
export const blueprintId = (id: string): string => `b-${id}`;
export const knowledgeId = (id: string): string => `k-${id}`;

export interface Expanded { techniques: TechniqueDef[]; creatures: CreatureDef[]; ruins: RuinDef[]; realms: RealmDef[]; artifacts: ArtifactDef[]; blueprints: BlueprintDef[]; knowledge: KnowledgeDef[] }
/** 化成引擎通用的条目。 */
export function expand({ techniques, creatures, sites, institutions, knowledge }: Additions): Expanded {
  const out: Expanded = {
    techniques: techniques.map((item) => ({ ...item, distances: [...item.distances], id: techniqueId(item.id) })),
    creatures: creatures.map((item) => ({ ...item, provinces: [...item.provinces], id: creatureId(item.id) })),
    ruins: [], realms: [], artifacts: [],
    blueprints: institutions.map(({ posts, ...item }) => ({ ...item, id: blueprintId(item.id), slots: [...posts] })),
    knowledge: knowledge.map(({ helps, ...item }) => ({ ...item, id: knowledgeId(item.id), needs: [...item.needs], amount: 0, initial: false, ...(helps === null ? {} : { helps }) })),
  };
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
