import type { Area, Capability, Skill } from './types';
import type { ArtifactDef, CreatureDef, RealmDef, RuinDef, TechniqueDef } from './content';
import { ADDITION_DATA } from '../content/additions';

/**
 * 新添的东西：由内容写成的招式、异兽与秘境，在 content/techniques/、creatures/、sites/ 里，模组也可以添加。
 * 引擎自带的十六招、四只异兽、四处秘境在 content.ts，那些计入内容哈希，不能增减；这里的不计入，所以随时可以加写。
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
export interface Additions { techniques: readonly TechniqueAdd[]; creatures: readonly CreatureAdd[]; sites: readonly SiteAdd[] }

export const NO_ADDITIONS: Additions = { techniques: [], creatures: [], sites: [] };
/** 内置的。改完要运行 npm run content。 */
export const ADDITIONS: Additions = ADDITION_DATA;
/** 每个新世界从内置的里面抽几样，免得写得越多世界越挤；模组添加的总会出现。招式不占地方，全部都有。 */
export const DRAWN = { creatures: 2, sites: 2 } as const;

/** 世界里的编号。首字母与自带的一致：引擎靠它分辨人在省里还是灵界里。 */
export const techniqueId = (id: string): string => `t-${id}`;
export const creatureId = (id: string): string => `x-${id}`;
export const siteIds = (id: string): { ruin: string; realm: string; held: string; relic: string; gift: string } => ({ ruin: `u-${id}`, realm: `e-${id}`, held: `a-${id}-held`, relic: `a-${id}-relic`, gift: `a-${id}-gift` });

export interface Expanded { techniques: TechniqueDef[]; creatures: CreatureDef[]; ruins: RuinDef[]; realms: RealmDef[]; artifacts: ArtifactDef[] }
/** 化成引擎通用的条目。 */
export function expand({ techniques, creatures, sites }: Additions): Expanded {
  const out: Expanded = {
    techniques: techniques.map((item) => ({ ...item, distances: [...item.distances], id: techniqueId(item.id) })),
    creatures: creatures.map((item) => ({ ...item, provinces: [...item.provinces], id: creatureId(item.id) })),
    ruins: [], realms: [], artifacts: [],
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
