import type { Axis, Relation, Skill } from './types';
import type { Condition } from './systems/rules';
import { LIFE_DATA } from '../content/life';

/**
 * 人生事件的内容。文字里可用 {me}（经历此事的人）、{other}（牵涉的人）、{from}（留下这段往事的先人）、{thing}（时机说的那一招、那只异兽等）。
 * 正文与选项对着玩家说话，past 与回响用第三人称，写进编年史。
 */
export interface LifeEffects {
  temper?: Partial<Record<Axis, number>>;
  /** 名声增减。 */
  renown?: number;
  /** 我对对方、对方对我。对方已故时不生效。 */
  mine?: Partial<Relation>;
  theirs?: Partial<Relation>;
  /** 正数是付出，负数是得到；付出方不够时有多少给多少。 */
  coins?: { with: 'other' | 'town'; pay: number };
  energy?: number;
  hurt?: number;
  stress?: number;
  /** best 是自己最好的技能，theirs 是对方最好的技能。 */
  xp?: { skill: Skill | 'best' | 'theirs'; amount: number };
  /** 对方在我最好的技能上长进。 */
  teach?: number;
  /** 对方恢复生命。 */
  care?: number;
  otherTemper?: Partial<Record<Axis, number>>;
  /** 结为师徒：master 是对方作我师父，pupil 是对方作我弟子。 */
  bond?: 'master' | 'pupil';
  /** 我恢复生命。 */
  heal?: number;
  /** 与对方结为伴侣。只能由受控角色亲自决定。 */
  wed?: true;
  /** 停下手头的事，休养若干月。 */
  mourn?: number;
  /** 与所有人的怨怼减半，双向。 */
  reconcile?: true;
  /** 学会这一招，不论本领够不够、是不是别家的秘传。以下三种只写在选项里，办不到时选项不能选，也不会遇到这件事。 */
  learn?: string;
  /** 得到这件文物。世上只有一件，已经有主就不能再给，因此只有受控角色会遇到。 */
  artifact?: string;
  /** 对方说起这处遗迹眼下的状况。 */
  news?: string;
}

export interface Echo {
  /** 选择之后 after 至 after + spread 个月之间发生。 */
  after: number;
  spread: number;
  text: string;
  effects: LifeEffects;
  /** 不是一句话，而是引出另一件要决定的事。 */
  next?: string;
  /** 对方已故时改用这一段；没有则不再发生。 */
  alone?: { text: string; effects: LifeEffects };
  /** 当事人先去世时，由继承人遇到。 */
  legacy?: string;
  /** 只在两人仍是伴侣时发生。 */
  partner?: true;
  /** 与当初牵涉的人无关。 */
  aside?: true;
}

export interface LifeOption {
  id: string;
  label: string;
  past: string;
  /** 旁人对受控角色这样做时，改为请受控角色回应这一件事，由回应决定后果。 */
  reply?: string;
  /** 旁人对受控角色这样做时，无须回应，照常发生。两者都没有则作罢。 */
  quiet?: true;
  /** 旁人按性格选择时的倾向。 */
  lean: Partial<Record<Axis, number>>;
  effects: LifeEffects;
  echo?: Echo;
}

export const CASTS = ['child_nearby', 'master', 'own_child', 'fallen', 'enemy', 'pupil', 'neighbour', 'friend', 'successor'] as const;
export type Cast = (typeof CASTS)[number];

/** 可以引出人生事件的时机：谁会遇到，是否牵涉另一个人。 */
export const OCCASIONS = {
  bereaved: { label: '父母、子女或伴侣去世', other: '逝者' },
  newlywed: { label: '刚刚结为伴侣', other: '伴侣' },
  separated: { label: '与伴侣分开', other: '从前的伴侣' },
  new_child: { label: '孩子出生', other: '孩子' },
  contract_done: { label: '完成一份合约', other: null },
  graduated: { label: '学完一门课程', other: '老师' },
  taught: { label: '教完一名学生', other: '学生' },
  qualified: { label: '取得一项资格', other: null },
  victory: { label: '在厮杀中得胜', other: '对手' },
  defeat: { label: '在厮杀中落败', other: '对手' },
  freed: { label: '已经脱离囚禁，重获自由之后', other: '囚禁自己的人' },
  recovered: { label: '大病初愈', other: null },
  office: { label: '做了主事', other: null },
  clan_head: { label: '成为一族之首', other: null },
  founded: { label: '建起新村', other: null },
  awakened: { label: '经历觉醒', other: null },
  technique_learned: { label: '学会一招', other: null },
  creature_driven: { label: '赶走一只异兽', other: null },
  creature_mauled: { label: '被异兽所伤', other: null },
  creature_slain: { label: '杀死一只异兽', other: null },
  creature_pact: { label: '与异兽立约', other: null },
  ruin_explored: { label: '探过一处遗迹', other: null },
  ruin_opened: { label: '打开一处遗迹的封印', other: null },
  realm_left: { label: '从灵界出来', other: null },
  artifact_found: { label: '得到一件文物', other: null },
} as const satisfies Record<string, { label: string; other: string | null }>;
export type Occasion = keyof typeof OCCASIONS;
/** 这些时机说的是哪一类东西；事件可以用 of 指名是哪一个。 */
export const OCCASION_OF: { readonly [K in Occasion]?: 'techniques' | 'creatures' | 'ruins' | 'realms' | 'artifacts' } = {
  technique_learned: 'techniques', creature_driven: 'creatures', creature_mauled: 'creatures', creature_slain: 'creatures', creature_pact: 'creatures',
  ruin_explored: 'ruins', ruin_opened: 'ruins', realm_left: 'realms', artifact_found: 'artifacts',
};

export interface LifeDef {
  id: string;
  title: string;
  body: string;
  /** stage 到了年纪就可能遇到；moment 由某件事当场引出；chain 只由回响引出；visit 由旁人找上受控角色。 */
  kind: 'stage' | 'moment' | 'chain' | 'visit';
  from: number;
  to: number;
  /** null 表示一生一次，否则是再次遇到前至少相隔的月数。 */
  every: number | null;
  cast: Cast | null;
  /** 牵涉的人已经去世（丧亲）。 */
  dead?: true;
  /** 名声的绝对值至少要有这么多。 */
  known?: number;
  /** 只在 moment 里使用：哪个时机引出这件事。 */
  on?: Occasion;
  /** 只在说的是这一个时引出，例如学会的是这一招。能用的时机见 OCCASION_OF。 */
  of?: string;
  /** 还须满足的条件，与模组规则共用一套写法。 */
  when?: Condition;
  /** 条件都合适时，真正遇到的概率（万分比）；不写则必定。 */
  chance?: number;
  options: LifeOption[];
}

/** 旁人从不主动对付异兽，这两种时机只有玩家会遇到。 */
export const PLAYER_ONLY: readonly Occasion[] = ['creature_driven', 'creature_slain'];

/** 每人最多记住这么多次选择；记满后，用不着的旧事让出位置。 */
export const MAX_MARKS = 80;

/** 内置的人生事件。每件一个文件，在 content/life/ 里；改完运行 npm run content。 */
export const LIFE: readonly LifeDef[] = LIFE_DATA;

/** 模组可以添加的人生事件。编号带模组前缀，不会与内置的重复。 */
export interface LifeSource { readonly life: readonly LifeDef[] }
export const lifeDef = (content: LifeSource, id: string): LifeDef | undefined => LIFE.find((item) => item.id === id) ?? content.life.find((item) => item.id === id);
export const lifeOption = (content: LifeSource, event: string, option: string): LifeOption | undefined => lifeDef(content, event)?.options.find((item) => item.id === option);
/** 说的是已经去世的人：丧亲本身，以及由它的回响引出的后续。 */
export function mourning(content: LifeSource, id: string, path: readonly string[] = []): boolean {
  const def = lifeDef(content, id);
  if (def?.kind !== 'chain') return def?.dead === true;
  return [...LIFE, ...content.life].some((item) => !path.includes(item.id) && item.options.some((option) => option.echo?.next === id) && mourning(content, item.id, [...path, id]));
}
