import type { Attr, Skill, StoryState } from './types';
import type { Cast, LifeEffects } from './life';
import type { Condition } from './systems/rules';
import { STORY_DATA } from '../content/stories';

/**
 * 连环故事的内容，全部是数据，一个故事一个文件，在 content/stories/ 里。
 * 文字里可用 {me}（经历故事的人）、{place}（最近一次要去的地方）和故事自己定下的人物名，例如 {friend}。
 * 步骤的 text 对着玩家说话；past 与结局用第三人称，写进编年史。
 */
export type StoryEffects = Omit<LifeEffects, 'wed' | 'mourn'>;

/** 走完一步的结果：写进编年史的一句话、后果和下一步。 */
export interface Turn {
  past: string;
  effects?: StoryEffects;
  /** 后果牵涉哪个人物；故事里只有一个人物时可以不写。 */
  with?: string;
  next: string;
}
export interface StoryOption extends Turn { id: string; label: string }

interface Timed {
  text: string;
  /** 最多等几个月，不写则按种类取 STEP_MONTHS。 */
  months?: number;
  /** 过期后怎样；不写则故事不了了之。 */
  late?: Turn;
}
export const HARDNESS = ['easy', 'fair', 'hard'] as const;
export type Hardness = (typeof HARDNESS)[number];
export type StoryStep =
  | ({ kind: 'choice'; options: StoryOption[] } & Timed)
  /** to 是省份编号、near（相邻的一省）、any（任意一省），或 {人物}（此人所在之处）。 */
  | ({ kind: 'travel'; to: string; arrive: Turn } & Timed)
  | { kind: 'wait'; text: string; months: number; then: Turn }
  | ({ kind: 'test'; label: string; use: Skill | Attr; hard: Hardness; pass: Turn; fail: Turn } & Timed)
  /** 用平常的交锋。平手与脱身算 draw，不写则当作落败。 */
  | ({ kind: 'fight'; role: string; mode: 'sparring' | 'hostile'; win: Turn; lose: Turn; draw?: Turn } & Timed)
  | { kind: 'end'; title: string; text: string; effects?: StoryEffects; with?: string; epilogue?: string };

/** 选项里给的招式、文物与消息，开始之前要都还给得出。 */
export const storyGifts = (def: StoryDef): StoryEffects[] => Object.values(def.steps).flatMap((step) => (step.kind === 'choice' ? step.options.flatMap((option) => option.effects ?? []) : []));

export interface StoryDef {
  id: string;
  title: string;
  /** 每人一生至多一次。chance 是条件合适时每个月开始的万分比。 */
  opening: { from: number; to: number; when?: Condition; chance: number };
  /** 人物从身边的人里选。gone 是此人中途去世时转去的一步，不写则故事不了了之。 */
  roles: Record<string, { cast: Cast; gone?: string }>;
  /** 主角去世或退隐时，由继承人接着经历。 */
  heir?: true;
  first: string;
  steps: Record<string, StoryStep>;
}

/** 每种步骤默认等待的月数。去远处的一步至少留出走到的时间。 */
export const STEP_MONTHS = { choice: 4, travel: 12, test: 6, fight: 8 } as const;
/** 同一个人两个故事之间至少相隔的月数。 */
export const STORY_GAP = 12;

/** 内置的故事。 */
export const STORIES: readonly StoryDef[] = STORY_DATA;
/** 模组可以添加的故事。编号带模组前缀，不会与内置的重复。 */
export interface StorySource { readonly stories: readonly StoryDef[] }
export const allStories = (content: StorySource): readonly StoryDef[] => (content.stories.length === 0 ? STORIES : [...STORIES, ...content.stories]);
export const storyDef = (content: StorySource, id: string): StoryDef | undefined => STORIES.find((item) => item.id === id) ?? content.stories.find((item) => item.id === id);
export const storyStep = (content: StorySource, state: StoryState): StoryStep | undefined => storyDef(content, state.story)?.steps[state.step];

/** 一步的全部去向。编号记在编年史里：选项编号、arrive、then、pass、fail、win、lose、draw、late。 */
export function turnsOf(step: StoryStep): [branch: string, turn: Turn][] {
  const late: [string, Turn][] = 'late' in step && step.late !== undefined ? [['late', step.late]] : [];
  switch (step.kind) {
    case 'choice': return [...step.options.map((option): [string, Turn] => [option.id, option]), ...late];
    case 'travel': return [['arrive', step.arrive], ...late];
    case 'wait': return [['then', step.then]];
    case 'test': return [['pass', step.pass], ['fail', step.fail], ...late];
    case 'fight': return [['win', step.win], ['lose', step.lose], ...(step.draw === undefined ? [] : [['draw', step.draw] as [string, Turn]]), ...late];
    case 'end': return [];
  }
}
export const turnOf = (step: StoryStep, branch: string): Turn | undefined => turnsOf(step).find(([id]) => id === branch)?.[1];
/** 去找某个人物时返回人物名。 */
export const roleIn = (to: string): string | null => /^\{(\w+)\}$/.exec(to)?.[1] ?? null;
