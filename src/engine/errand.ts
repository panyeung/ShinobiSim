import type { Skill } from './types';
import { ERRAND_DATA } from '../content/errands';

/**
 * 差事：由内容写成的合约，一件一个文件，在 content/errands/ 里，模组也可以添加。
 * 引擎只认下面这些字段；发布、接单、判定见 systems/errands.ts。
 * 文字里 {town} 是发布的地方，{place} 是办事的省，{me} 是办事的人（只用于 done 与 failed）。
 */
export interface ErrandEffects {
  /** 办事的人在所用本领上的长进。 */
  xp?: number;
  renown?: number;
  stress?: number;
  hurt?: number;
  /** 发布的地方增减的存量，不够减时减到零。 */
  food?: number;
  materials?: number;
}
export interface ErrandResult { text: string; effects: ErrandEffects }
/** 发布时的条件，写了几项就要同时满足几项。creature 是办事的省里此刻有这只异兽，其余说的都是发布的地方。 */
export interface ErrandWhen { season?: 'spring' | 'summer' | 'autumn' | 'winter'; province?: string; food?: 'short' | 'plenty'; at_war?: true; creature?: string }

export interface ErrandDef {
  id: string;
  /** 合约的叫法，如「修桥」。 */
  title: string;
  /** 要做什么，接在发布的地方后面。 */
  task: string;
  /** 为什么要托人去办，一份合约挑一句。 */
  why: string[];
  /** home 是本地，near 是一到三个月路程的别省，也可以指定一省。 */
  where: string;
  /** combat 是体术、忍术、幻术合计；null 是谁都能办。 */
  skill: Skill | 'combat' | null;
  /** 接下它至少要有的经验。 */
  need: number;
  /** 接下它至少要有的名声。 */
  renown?: number;
  /** 刚够格的人办成的可能，万分比；本领越高越有把握。 */
  odds: number;
  /** 到了地方要忙几个月。 */
  months: number;
  /** 路程另算。 */
  reward: number;
  when?: ErrandWhen;
  done: ErrandResult;
  failed: ErrandResult;
}

/** 内置的差事。改完 content/errands/ 要运行 npm run content。 */
export const ERRANDS: readonly ErrandDef[] = ERRAND_DATA;

export interface ErrandSource { readonly errands: readonly ErrandDef[] }
export const allErrands = (content: ErrandSource): readonly ErrandDef[] => (content.errands.length === 0 ? ERRANDS : [...ERRANDS, ...content.errands]);
export const errandDef = (content: ErrandSource, id: string): ErrandDef | undefined => ERRANDS.find((item) => item.id === id) ?? content.errands.find((item) => item.id === id);
