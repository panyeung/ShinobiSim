import type { Content } from '../engine/registry';
import type { Gives, PathAsk, PathGrants } from '../engine/content';
import type {
  Activity, Area, Axis, Belief, CombatMode, ConditionKind, CreatureGoal, GameEvent, OrderAction, OrderCondition, Permission, Person, RelationDimension, Resource, Skill, World,
} from './model';
import type { PauseReason } from '../engine/advance';
import { demandOf } from '../engine/systems/contracts';
import type { Contract, ContractGoal , Wish } from '../engine/types';
import { phrase, spaced, variant, type PhraseKey } from './phrases';
import { errandDef } from '../engine/errand';
import { storyDef, turnOf, type StoryStep } from '../engine/story';
import type { Json } from '../engine/util';
import { lifeDef, lifeOption, type LifeEffects } from '../engine/life';

export const SKILL: Record<Skill, string> = { ninjutsu: '忍术', taijutsu: '体术', genjutsu: '幻术', medicine: '医术', craft: '工艺', administration: '行政', scholarship: '学问' };
export const CHAKRA = { volume: '查克拉量', control: '查克拉控制' } as const;
export const ATTR = { str: '力量', agi: '敏捷', foc: '专注' } as const;
export const RESOURCE: Record<Resource, string> = { food: '粮食', materials: '材料', coins: '钱币' };
export const AREA: Record<Area, string> = { head: '头部', torso: '躯干', arm: '手臂', leg: '腿部' };
export const INJURY = ['', '轻伤', '重伤', '危重伤'];
export const CONDITION: Record<ConditionKind, string> = { fever: '热病', frailty: '体衰', trauma: '心创', channel: '经络损伤' };
export const RELATION: Record<RelationDimension, string> = { trust: '信任', affection: '好感', fear: '畏惧', obligation: '亏欠', rivalry: '怨怼' };
export const PERMISSION: Record<Permission, string> = { spend: '动用存量', contract: '发布合约', command: '看管俘虏' };
export const AXIS: Record<Axis, [low: string, high: string, name: string]> = {
  ambition: ['安于现状', '志在四方', '野心'], caution: ['敢于冒险', '步步为营', '谨慎'], loyalty: ['独来独往', '重情守诺', '忠诚'], empathy: ['冷淡疏离', '体恤他人', '共情'], curiosity: ['墨守成规', '凡事好奇', '好奇'],
};
export const RANK = ['', '一级', '二级', '三级'];
export const OBJECTIVE = { defeat: '击败对方', escape: '脱身', capture: '俘获对方' } as const;
export const MODE: Record<CombatMode, string> = { sparring: '切磋', hostile: '敌对' };
export const ACTION: Record<OrderAction, string> = { advance: '逼近', strike: '攻击', guard: '防守', feint: '佯攻', restrain: '制服倒地者', assist: '扶起同伴', retreat: '撤退', finish: '处决倒地者' };
export const WHEN: Record<OrderCondition, string> = { always: '任何时候', energy_below: '能量低于', vitality_below: '生命低于', ally_down: '有同伴倒下', enemy_exposed: '敌人露出破绽' };
export const RUIN_STATUS: Record<string, string> = { sealed: '封闭', open: '已开启', depleted: '已搬空', collapsed: '已坍塌' };
export const CREATURE_GOAL: Record<CreatureGoal, string> = { guard: '守着此地', hoard: '囤积宝物', seek_pact: '寻找立约之人', hunt: '追踪仇敌', wander: '四处游荡' };
export const CAPABILITY: Record<string, string> = { sealing: '封印', warding: '守护', insight: '洞见', binding: '缚灵', sustaining: '滋养' };
export const PAUSE: Record<PauseReason, string> = {
  succession: '受控角色去世', scenario: '剧本目标全部达成', rule: '世界规则要求暂停', injury: '你受了伤', illness: '你病了', captured: '你被俘了', contract: '合约还剩两个月',
  family: '家中有新消息', qualification: '可以申请新的资格', choice: '有事等你决定', done: '手头的事做完了',
};
export const START_NAMES = ['第一代', '五年之后', '十年之后', '十五年之后', '二十年之后'];

export const monthText = (month: number): string => `${Math.floor(month / 12) + 1} 年 ${(month % 12) + 1} 月`;
export const spanText = (months: number): string => {
  const [years, rest] = [Math.floor(months / 12), months % 12];
  return years === 0 ? `${rest} 个月` : rest === 0 ? `${years} 年` : `${years} 年 ${rest} 个月`;
};
export const ageText = (months: number): string => (months < 24 ? `${months} 个月` : `${Math.floor(months / 12)} 岁`);
/** 名声：众人怎样谈论一个人。 */
export const renownText = (value: number): string =>
  (value >= 400 ? '名动四方' : value >= 200 ? '颇有声望' : value >= 60 ? '小有名气' : value > -60 ? '默默无闻' : value > -200 ? '风评不佳' : value > -400 ? '声名狼藉' : '人人避之');
export const percent = (bp: number): string => `${(bp / 100).toFixed(bp % 100 === 0 ? 0 : 1)}%`;
export const confidenceText = (belief: Belief): string => (belief.confidence < 4000 ? '传闻' : belief.confidence < 8000 ? '较可信' : '可信');
export const level = (value: number): string => (value >= 7000 ? '极高' : value >= 4000 ? '高' : value >= 1500 ? '有一些' : value > -1500 ? '平平' : value > -4000 ? '低' : '极低');

/** 句子片段：普通文字，或可以点开的人物。界面只以文本渲染，从不拼接 HTML。 */
export type Part = string | { person: number };
const who = (id: number | undefined): Part => (id === undefined ? '某人' : { person: id });
export const plain = (world: World, parts: readonly Part[]): string => parts.map((part) => (typeof part === 'string' ? part : world.people[part.person]?.name ?? '某人')).join('');

/** 槽位的值：一段文字、一个人，或几个人连成的片段。 */
export type Slot = Part | readonly Part[];
/** 把模板里的 {槽位} 换成文字或可以点开的人物，并在数字与汉字之间补上空格。 */
export const fill = (template: string, cast: Record<string, Slot | undefined>): Part[] => {
  const out: Part[] = [];
  template.split(/\{(\w+)\}/).forEach((text, index) => {
    const slot = index % 2 === 0 ? text : cast[text] ?? '某人';
    for (const part of Array.isArray(slot) ? slot as readonly Part[] : [slot as Part]) {
      if (part === '') continue;
      const before = out.at(-1);
      // 人名当作汉字处理。
      const gap = before === undefined ? '' : spaced(typeof before === 'string' ? before : '人', typeof part === 'string' ? part : '人');
      if (gap !== '' && typeof part === 'string') out.push(gap + part);
      else if (gap !== '' && typeof before === 'string') out.splice(-1, 1, before + gap, part);
      else out.push(part);
    }
  });
  return out;
};
/** 从同一件事的多种说法里取一句。 */
export const say = (key: PhraseKey, seed: number, cast: Record<string, Slot>, turn = 0): Part[] => fill(phrase(key, seed, turn), cast);
/** 几个人的名字，用顿号隔开。 */
export const people = (ids: readonly number[]): Part[] => ids.flatMap((id, index): Part[] => (index === 0 ? [who(id)] : ['、', who(id)]));
const coinsText = (value: unknown): string => `${String(value)} 枚钱币`;

/** 选项的直接后果，由规则数据写成文字，不会与实际不符。日后的回响不在此透露。 */
export function lifeHint(effects: LifeEffects, best: Skill, otherBest: Skill | null, thing: (id: string) => string): string {
  const out: string[] = [];
  const add = (when: boolean, text: string): void => void (when && out.push(text));
  const { coins, energy, hurt, stress = 0, renown = 0, xp, theirs, mine } = effects;
  if (coins !== undefined) out.push(coins.pay > 0 ? `花 ${coins.pay} 枚钱币` : `至多得 ${-coins.pay} 枚钱币`);
  add(energy !== undefined, `耗 ${energy ?? 0} 能量`);
  add(effects.wed === true, '结为伴侣');
  if (effects.learn !== undefined) out.push(`学会「${thing(effects.learn)}」`);
  if (effects.artifact !== undefined) out.push(`得到${thing(effects.artifact)}`);
  if (effects.news !== undefined) out.push(`得知${thing(effects.news)}眼下的状况`);
  add(hurt !== undefined, `伤 ${hurt ?? 0} 生命`);
  add(effects.heal !== undefined, `恢复 ${effects.heal ?? 0} 生命`);
  add(effects.mourn !== undefined, `放下手头的事 ${effects.mourn ?? 0} 个月`);
  add(stress > 0, '压力加重');
  add(stress < 0, '压力减轻');
  if (xp !== undefined) out.push(`${SKILL[xp.skill === 'best' ? best : xp.skill === 'theirs' ? otherBest ?? best : xp.skill]}有长进`);
  add(renown > 0, '名声变好');
  add(renown < 0, '名声受损');
  add(effects.teach !== undefined, `对方的${SKILL[best]}有长进`);
  add((theirs?.trust ?? 0) + (theirs?.affection ?? 0) > 0, '对方与你更亲近');
  add((theirs?.trust ?? 0) + (theirs?.affection ?? 0) < 0, '对方与你疏远');
  add((theirs?.rivalry ?? 0) > 0, '对方会记恨');
  add((theirs?.fear ?? 0) > 0, '对方会怕你');
  add((theirs?.rivalry ?? 0) < 0 || (mine?.rivalry ?? 0) < 0 || effects.reconcile === true, '旧怨减轻');
  add((mine?.obligation ?? 0) > 0, '你欠下人情');
  add((mine?.obligation ?? 0) < 0, '还掉人情');
  const drift = (Object.entries(effects.temper ?? {}) as [Axis, number][]).filter(([, change]) => Math.abs(change) >= 200).map(([axis, change]) => AXIS[axis][change > 0 ? 1 : 0]);
  add(drift.length > 0, `性情更${drift.join('、')}`);
  return out.join('，');
}

/** 由内容写成的制度与学问每月给当地什么，一样一句。 */
export function givesText({ food, materials, guard, order, vigor, calm, teach }: Gives): string {
  const out: string[] = [];
  if (food !== undefined) out.push(`每月多产粮食 ${food}`);
  if (materials !== undefined) out.push(`每月多产材料 ${materials}`);
  if (guard !== undefined) out.push(`打仗时兵力多 ${guard}`);
  if (order !== undefined) out.push(`设在国都时每月合法性多 ${order}`);
  if (vigor !== undefined) out.push(`同省的人每月多恢复生命 ${vigor}`);
  if (calm !== undefined) out.push(`同省的人每月减轻压力 ${calm}`);
  if (teach !== undefined) out.push(`同省的人每月多长${SKILL[teach.skill]}经验 ${teach.xp}，只教到入门`);
  return out.join('，');
}

/** 觉醒要的一样东西。nameOf 按编号找名字。 */
export function askText(ask: PathAsk, nameOf: (id: string) => string): string {
  if ('holds' in ask) return `持有${CAPABILITY[ask.holds]}之力的文物`;
  if ('artifact' in ask) return `持有${nameOf(ask.artifact)}`;
  if ('pact' in ask) return `立有${nameOf(ask.pact)}`;
  if ('knowledge' in ask) return `自己懂得${nameOf(ask.knowledge)}`;
  if ('technique' in ask) return `会「${nameOf(ask.technique)}」`;
  if ('bloodline' in ask) return `身负${nameOf(ask.bloodline)}血脉`;
  return 'realm' in ask ? `身在${nameOf(ask.realm)}` : `${SKILL[ask.skill.skill]}经验满 ${ask.skill.xp}`;
}
/** 觉醒之后给什么。 */
export function grantsText({ power, vigor, calm, learn }: PathGrants): string {
  const out: string[] = [];
  if (power !== undefined) out.push(`加成 ${percent(power)}`);
  if (vigor !== undefined) out.push(`每月多恢复生命 ${vigor}`);
  if (calm !== undefined) out.push(`每月减轻压力 ${calm}`);
  if (learn !== undefined) out.push(`每月多长${SKILL[learn.skill]}经验 ${learn.xp}`);
  return out.join('，');
}
/** 新添的契约守约时回报什么；自带的都是给立约者一样多的加成。 */
export const pactText = ({ power, gives }: { power?: number; gives?: Gives }): string => [...(power === 0 ? [] : [`立约的人加成 ${percent(power ?? 400)}`]), ...(gives === undefined ? [] : [`供奉之地${givesText(gives)}`])].join('，');

/** 所有名称查找都允许目标不存在，历史事件可能提到已经消失的事物。 */
export class Names {
  constructor(readonly world: World, readonly content: Content) {}

  private of(kind: 'provinces' | 'ruins' | 'artifacts' | 'creatures' | 'pacts' | 'realms' | 'paths' | 'careers' | 'techniques' | 'blueprints' | 'knowledge' | 'clans' | 'bloodlines', id: unknown): string {
    const list = this.content[kind] as readonly { id: string; name: string }[];
    return list.find((item) => item.id === id)?.name ?? '未知';
  }
  place = (id: unknown): string => (String(id).startsWith('e') ? this.of('realms', id) : this.of('provinces', id));
  settlement = (id: unknown): string => this.world.settlements.find((item) => item.id === id)?.name ?? '未知定居点';
  person = (id: number | null | undefined): string => (id === null || id === undefined ? '无人' : this.world.people[id]?.name ?? '某人');
  ruin = (id: unknown): string => this.of('ruins', id);
  artifact = (id: unknown): string => this.of('artifacts', id);
  creature = (id: unknown): string => this.of('creatures', id);
  pact = (id: unknown): string => this.of('pacts', id);
  realm = (id: unknown): string => this.of('realms', id);
  path = (id: unknown): string => this.of('paths', id);
  career = (id: unknown): string => this.of('careers', id);
  technique = (id: unknown): string => this.of('techniques', id);
  blueprint = (id: unknown): string => this.of('blueprints', id);
  knowledge = (id: unknown): string => this.of('knowledge', id);
  clan = (id: unknown): string => (id === null ? '无家族' : this.of('clans', id));
  bloodline = (id: unknown): string => this.of('bloodlines', id);
  /** 招式、异兽、遗迹、灵界、文物、制度、学问、血脉、契约或觉醒之路，不论是哪一类。 */
  thing = (id: unknown): string => {
    const { techniques, creatures, ruins, realms, artifacts, blueprints, knowledge, bloodlines, pacts, paths } = this.content;
    return [techniques, creatures, ruins, realms, artifacts, blueprints, knowledge, bloodlines, pacts, paths].flatMap((list) => (list as readonly { id: string; name: string }[]).find((item) => item.id === id)?.name ?? []).at(0) ?? '某样东西';
  };
  patron = (id: unknown): string => { const text = String(id); return text.startsWith('x') ? this.creature(id) : text.startsWith('u') ? this.ruin(id) : this.realm(id); };
  rule = (id: unknown): string => this.content.modRules.find((item) => item.id === id)?.title ?? '一条规则';
  errand = (id: unknown): string => errandDef(this.content, String(id))?.title ?? '差事';
}

export function activityText(names: Names, activity: Activity | null): string {
  if (activity === null) return '空闲';
  const { world } = names;
  switch (activity.kind) {
    case 'train': return `${activity.intense ? '苦修' : '修习'}${SKILL[activity.skill]}`;
    case 'travel': return `前往${names.place(activity.path.at(-1))}`;
    case 'teach': return `教${world.people[activity.student].name}${SKILL[activity.skill]}`;
    case 'learn': return `随${world.people[activity.teacher].name}学${SKILL[activity.skill]}`;
    case 'patrol': return '巡逻';
    case 'task': {
      const goal = world.contracts.find((item) => item.id === activity.contract)?.goal;
      return goal?.kind === 'errand' ? `忙着${names.errand(goal.errand)}` : goal?.kind === 'mediate' ? '居中调解' : '暗中潜伏';
    }
    case 'rest': return '休养';
  }
}

const GOAL: Record<Exclude<ContractGoal['kind'], 'errand'>, string> = { courier: '送信', patrol: '巡逻', deliver: '运送', escort: '护送', search: '寻人', mediate: '调解', capture: '追捕', infiltrate: '潜入' };
/** 合约的叫法。goal 可以是合约的目标，也可以是事件里记下的种类。 */
export const goalText = (names: Names, goal: { kind?: unknown; errand?: unknown }): string => (goal.kind === 'errand' ? names.errand(goal.errand) : GOAL[goal.kind as keyof typeof GOAL] ?? '');

/** 一份合约要做什么。 */
export function contractText(names: Names, contract: Contract): Part[] {
  const { goal } = contract;
  switch (goal.kind) {
    case 'courier': return [`送信到${names.place(goal.province)}`];
    case 'patrol': return [`在${names.place(goal.province)}巡逻一个月`];
    case 'deliver': return [`从${names.settlement(goal.from)}运来 ${goal.quantity} 份${RESOURCE[goal.resource]}`];
    case 'escort': return [`护送 ${goal.quantity} 份${RESOURCE[goal.resource]}到${names.settlement(goal.to)}`];
    case 'search': return ['替', who(goal.by), '找到失去音信的', who(goal.person), goal.found ? '（已找到，回去报信）' : `，最近一次听说是在${names.place(goal.seen)}`];
    case 'mediate': return ['调解', who(goal.a), '与', who(goal.b), '的积怨'];
    case 'capture': return ['活捉', who(goal.person), `，最近一次听说是在${names.place(goal.seen)}`];
    case 'infiltrate': return [goal.done ? `带着${names.settlement(goal.settlement)}的底细回去` : `潜入${names.settlement(goal.settlement)}摸清底细`];
    case 'errand': return fill(errandDef(names.content, goal.errand)?.task ?? '办一件差事', { place: names.place(goal.province), town: names.settlement(contract.issuer) });
  }
}

/** 接下它需要什么；人人都能接的返回空字符串。 */
export function demandText(names: Names, goal: ContractGoal): string {
  const { skills, xp, renown } = demandOf(names.content, goal);
  const out: string[] = [];
  if (xp > 0) out.push(`${skills.map((skill) => SKILL[skill]).join('、')}${skills.length > 1 ? '合计' : ''}满 ${xp}`);
  if (renown !== null) out.push(renown < 0 ? '名声不能太差' : `名声不低于 ${renown}`);
  return out.join('，');
}

export function beliefText(names: Names, topic: unknown, subject: unknown, value: unknown): Part[] {
  switch (topic) {
    case 'location': return [who(Number(subject)), `在${names.place(value)}`];
    case 'alive': return [who(Number(subject)), value === 'no' ? '已经去世' : '尚在人世'];
    case 'office': return value === '' ? [`${names.settlement(subject)}无人主事`] : [`${names.settlement(subject)}由`, who(Number(value)), '主事'];
    case 'ruin': return [`${names.ruin(subject)}${RUIN_STATUS[String(value)] ?? ''}`];
    default: {
      const nation = names.world.nations.find((item) => item.id === subject)?.name;
      // 消亡的国家不再留在世界里，名字也就无从查起。
      if (nation === undefined) return [`一个后来消亡的国家${value === 'yes' ? '在打仗' : '没有打仗'}`];
      return [value === 'yes' ? `${nation}正在打仗` : `${nation}眼下太平`];
    }
  }
}

/** 故事里各人的名字：who 依次是主角和故事定义里的人物。 */
export const storyCast = (story: string, who: readonly number[], place: Json, names: Names): Record<string, Part | undefined> => ({
  me: { person: who[0] }, ...(place === null || place === undefined ? {} : { place: names.place(place) }),
  ...Object.fromEntries(Object.keys(storyDef(names.content, story)?.roles ?? {}).map((name, index) => [name, who[index + 1] === undefined ? undefined : { person: who[index + 1] }])),
});
const storyParts = (event: GameEvent, template: string, names: Names): Part[] => fill(template, storyCast(String(event.data.story), event.who, event.data.place, names));
export const storyEnd = (event: GameEvent, names: Names): Extract<StoryStep, { kind: 'end' }> | undefined => {
  const step = storyDef(names.content, String(event.data.story))?.steps[String(event.data.step)];
  return step?.kind === 'end' ? step : undefined;
};
/** 结局之后的一段，小传和近况页用。 */
export const epilogueText = (event: GameEvent, names: Names): Part[] => storyParts(event, storyEnd(event, names)?.epilogue ?? '', names);

/** 一件托付的事怎么说。 */
export const wishParts = (names: Names, kind: Wish['kind'], target: string | number): Part[] =>
  kind === 'technique' ? [`学会「${names.technique(target)}」`] : kind === 'ruin' ? [`探一探${names.thing(String(target))}`] : ['胜过', { person: Number(target) }];

/** 把一条事件写成一句话。 */
export function eventText(names: Names, event: GameEvent): Part[] {
  const { data } = event;
  const [a, b] = event.who;
  const [me, other] = [who(a), who(b)];
  const settlement = (): string => names.settlement(data.settlement);
  const goods = (): string => `${String(data.amount ?? data.quantity)} 份${RESOURCE[data.resource as Resource]}`;
  switch (event.type) {
    case 'world_created': return ['世界由此开始。'];
    case 'protagonist': return say('event.protagonist', event.id, { me });
    case 'control_changed': return data.observer === true ? say(data.reason === 'retire' ? 'event.control_retired' : 'event.control_ended', event.id, { me }) : say('event.control_inherited', event.id, { me, other });
    case 'death': return say(data.cause === 'combat' ? 'event.death_combat' : data.cause === 'illness' ? 'event.death_illness' : 'event.death_age', event.id, { me, age: ageText(Number(data.age)) });
    case 'awakening': return say('event.awakening', event.id, { me, path: names.path(data.path) });
    case 'awakening_weakened': return say('event.awakening_weakened', event.id, { me, path: names.path(data.path) });
    case 'awakening_ended': return say(data.reason === 'deceased' ? 'event.awakening_buried' : 'event.awakening_ended', event.id, { me, path: names.path(data.path) });
    case 'artifact_moved': {
      const key = ({ inherited: 'event.artifact_inherited', gifted: 'event.artifact_gifted', recovered: 'event.artifact_recovered' } as const)[String(data.reason)] ?? 'event.artifact_lost';
      return say(key, event.id, { me, other, artifact: names.artifact(data.artifact) });
    }
    case 'artifact_found': return data.origin === 'given' ? say('event.artifact_given', event.id, { me, artifact: names.artifact(data.artifact) }) : say('event.artifact_found', event.id, { me, where: data.origin === 'ruin' ? '遗迹' : '灵界', artifact: names.artifact(data.artifact) });
    case 'artifact_destroyed': return say('event.artifact_destroyed', event.id, { artifact: names.artifact(data.artifact) });
    case 'captured': return say('event.captured', event.id, { me, other });
    case 'captive_released': return say(variant('event.captive_released', data.reason), event.id, { me });
    case 'escape_succeeded': return say('event.escape_succeeded', event.id, { me, other });
    case 'escape_failed': return say('event.escape_failed', event.id, { me, chance: percent(Number(data.chance)) });
    case 'injury_healed': return say('event.injury_healed', event.id, { me, areas: (data.areas as Area[]).map((area) => AREA[area]).join('、') });
    case 'illness': return say(Number(data.severity) >= 3 ? 'event.illness_grave' : Number(data.severity) === 2 ? 'event.illness_bad' : 'event.illness', event.id, { me, illness: CONDITION[data.kind as ConditionKind] });
    case 'illness_ended': return say('event.illness_ended', event.id, { me, illness: CONDITION[data.kind as ConditionKind] });
    case 'outbreak': return say('event.outbreak', event.id, { me, place: names.place(data.province) });
    case 'treatment': {
      const target = String(data.target);
      const what = target.startsWith('injury:') ? `${AREA[target.slice(7) as Area]}伤势` : CONDITION[target as ConditionKind];
      const success = data.success === true;
      return say(a === b ? (success ? 'event.treatment_self_better' : 'event.treatment_self_same') : success ? 'event.treatment_better' : 'event.treatment_same', event.id, { me, other, ailment: what });
    }
    case 'food_shortage': return say('event.food_shortage', event.id, { town: settlement() });
    case 'realm_entered': return say('event.realm_entered', event.id, { me, realm: names.realm(data.realm) });
    case 'realm_left': return say(variant('event.realm_left', data.reason), event.id, { me, realm: names.realm(data.realm) });
    case 'realm_trapped': return say('event.realm_trapped', event.id, { me, realm: names.realm(data.realm), span: spanText(Number(data.months)) });
    case 'realm_trial': return say(data.passed === true ? 'event.realm_trial_passed' : 'event.realm_trial_failed', event.id, { me, realm: names.realm(data.realm) });
    case 'qualified': return say('event.qualified', event.id, { me, rank: RANK[Number(data.rank)], career: names.career(data.career) });
    case 'pact_made': return say('event.pact_made', event.id, { me, patron: names.patron(data.patron), pact: names.pact(data.kind) });
    case 'pact_breached': return say('event.pact_breached', event.id, { me, patron: names.patron(data.patron), times: `第 ${String(data.breaches)} 次` });
    case 'pact_ended': return say(variant('event.pact_ended', data.reason), event.id, { me, patron: names.patron(data.patron), pact: names.pact(data.kind) });
    case 'travel_started': return say('event.travel_started', event.id, { me, place: names.place(data.to), span: spanText(Number(data.months)) });
    case 'arrived': return say('event.arrived', event.id, { me, place: names.place(data.province) });
    case 'teaching_started': return say('event.teaching_started', event.id, { me, other, skill: SKILL[data.skill as Skill] });
    case 'teaching_finished': return say('event.teaching_finished', event.id, { me: other, other: me, skill: SKILL[data.skill as Skill] });
    case 'technique_learned': return say(data.from === null ? 'event.technique_learned' : 'event.technique_taught', event.id, { me, other, technique: names.technique(data.technique) });
    case 'training_stopped': return say(data.reason === 'coins' ? 'event.training_stopped_coins' : 'event.training_stopped_tired', event.id, { me });
    case 'activity_done': return data.kind === 'train' ? say('event.training_done', event.id, { me, skill: SKILL[data.skill as Skill] }) : say('event.rest_done', event.id, { me });
    case 'couple_formed': return say('event.couple_formed', event.id, { me, other });
    case 'couple_ended': return say('event.couple_ended', event.id, { me, other });
    case 'birth': return event.who.length >= 3 ? say('event.birth', event.id, { me: other, other: who(event.who[2]), child: me }) : say('event.birth_alone', event.id, { me });
    case 'expecting': return say('event.expecting', event.id, { me, other });
    case 'newcomer': return say('event.newcomer', event.id, { me, town: settlement(), skill: SKILL[data.skill as Skill] });
    case 'combat': {
      const sides = data.sides as number[][];
      const killed = data.killed as number[];
      const result = ({ win: 'win', lose: 'lose', escaped: 'escaped' } as const)[String(data.result)] ?? 'draw';
      const cast = { me: people(sides[0]), other: people(sides[1]), lead: who(sides[0][0]), place: names.place(data.province) };
      return [...say(`event.combat_${data.mode === 'sparring' ? 'spar' : 'fight'}_${result}`, event.id, cast), ...(killed.length > 0 ? ['，', ...say('event.combat_deaths', event.id, { dead: people(killed) })] : []), '。'];
    }
    case 'contract_created': return say('event.contract_created', event.id, { town: names.settlement(data.issuer), kind: goalText(names, data), pay: coinsText(data.reward) });
    case 'contract_accepted': return say('event.contract_accepted', event.id, { me, town: names.settlement(data.issuer), kind: goalText(names, data) });
    case 'contract_loaded': return say('event.contract_loaded', event.id, { me, town: names.settlement(data.from), goods: goods() });
    case 'contract_completed': return say('event.contract_completed', event.id, { me, town: names.settlement(data.issuer), kind: goalText(names, data), pay: coinsText(data.reward) });
    case 'contract_ended': return say(variant('event.contract_ended', data.reason), event.id, { town: names.settlement(data.issuer), kind: goalText(names, data) });
    case 'patrol_injury': return say('event.patrol_injury', event.id, { me, area: AREA[data.area as Area] });
    case 'road_ambush': return say(data.repelled === true ? 'event.ambush_repelled' : 'event.ambush_robbed', event.id, { me });
    case 'person_found': return say('event.person_found', event.id, { me, other, place: names.place(data.province) });
    case 'lead_found': return say('event.lead_found', event.id, { me, other, place: names.place(data.province) });
    case 'mediated': return say(data.done === true ? 'event.mediated' : 'event.mediated_failed', event.id, { me, other, third: who(event.who[2]) });
    case 'sentenced': return say('event.sentenced', event.id, { me, other, town: settlement() });
    case 'infiltrated': return say(data.outcome === 'done' ? 'event.infiltrated_done' : data.outcome === 'hurt' ? 'event.infiltrated_hurt' : 'event.infiltrated_caught', event.id, { me, town: settlement() });
    case 'errand_done': {
      const def = errandDef(names.content, String(data.errand));
      return def === undefined ? [me, '办了一件差事。'] : fill((data.done === true ? def.done : def.failed).text, { me, place: names.place(data.province), town: names.settlement(data.issuer) });
    }
    case 'rumor': return say('event.rumor', event.id, { other, news: beliefText(names, data.topic, data.subject, data.value) });
    case 'ruin_explored': return say(variant('event.ruin_explored', data.outcome), event.id, { me, ruin: names.ruin(data.ruin) });
    case 'ruin_opened': return say('event.ruin_opened', event.id, { me, ruin: names.ruin(data.ruin), realm: names.realm(data.realm) });
    case 'ruin_collapsed': return say('event.ruin_collapsed', event.id, { ruin: names.ruin(data.ruin) });
    case 'creature_slain': return say('event.creature_slain', event.id, { me, creature: names.creature(data.creature) });
    case 'creature_encounter': return b === undefined ? say(data.outcome === 'mauled' ? 'event.creature_mauled' : 'event.creature_repelled', event.id, { me, creature: names.creature(data.creature) }) : say('event.creature_saved', event.id, { me, other, creature: names.creature(data.creature) });
    case 'clan_leader': return say('event.clan_leader', event.id, { me, clan: names.clan(data.clan) });
    case 'office_filled': return say('event.office_filled', event.id, { me, town: settlement() });
    case 'delegated': return say('event.delegated', event.id, { me, other, town: settlement() });
    case 'resigned': return say('event.resigned', event.id, { me });
    case 'role_filled': return say('event.role_filled', event.id, { me, town: settlement(), place: names.blueprint(data.blueprint), role: names.content.blueprints.find((item) => item.id === data.blueprint)?.slots[Number(data.slot)] ?? '职位' });
    case 'institution_founded': return say('event.institution_founded', event.id, { me, town: settlement(), place: names.blueprint(data.blueprint) });
    case 'institution_declined': return say('event.institution_declined', event.id, { town: settlement(), place: names.blueprint(data.blueprint) });
    case 'institution_recovered': return say('event.institution_recovered', event.id, { town: settlement(), place: names.blueprint(data.blueprint) });
    case 'institution_dissolved': return say(data.reason === 'vacant' ? 'event.institution_vacant' : 'event.institution_unpaid', event.id, { town: settlement(), place: names.blueprint(data.blueprint) });
    case 'knowledge_taught': return say('event.knowledge_taught', event.id, { me, town: settlement(), knowledge: names.knowledge(data.knowledge) });
    case 'research_started': return say('event.research_started', event.id, { me, town: settlement(), knowledge: names.knowledge(data.knowledge) });
    case 'research_cancelled': return say('event.research_cancelled', event.id, { town: settlement(), knowledge: names.knowledge(data.knowledge) });
    case 'knowledge_invented': return say(data.again === true ? 'event.knowledge_rediscovered' : 'event.knowledge_invented', event.id, { me, town: settlement(), knowledge: names.knowledge(data.knowledge) });
    case 'knowledge_archived': return say('event.knowledge_archived', event.id, { town: settlement(), knowledge: names.knowledge(data.knowledge) });
    case 'knowledge_lost': return say('event.knowledge_lost', event.id, { knowledge: names.knowledge(data.knowledge) });
    case 'village_founded': return say('event.village_founded', event.id, { me, place: names.place(data.province), name: String(data.name) });
    case 'war_declared': return say('event.war_declared', event.id, { from: String(data.from), to: String(data.to) });
    case 'war_campaign': return say('event.war_campaign', event.id, { winner: String(data.winner), town: names.settlement(data.at), loser: String(data.loser), toll: `${String(data.casualties)} 人` });
    case 'war_shortage': return say('event.war_shortage', event.id, { name: String(data.name) });
    case 'war_ended': return say(data.winner === null ? 'event.war_ended' : 'event.war_won', event.id, { from: String(data.from), to: String(data.to), span: spanText(Number(data.months)), winner: String(data.winner), toll: `${String(data.casualties)} 人` });
    case 'settlement_taken': return say('event.settlement_taken', event.id, { town: settlement(), from: String(data.from), to: String(data.to) });
    case 'nation_formed': return say('event.nation_formed', event.id, { me, town: settlement(), from: String(data.from), name: String(data.name) });
    case 'nation_joined': return say('event.nation_joined', event.id, { name: String(data.name), to: String(data.to) });
    case 'nation_dissolved': return say('event.nation_dissolved', event.id, { name: String(data.name) });
    case 'spent_time': return say(data.good === true ? 'event.good_time' : 'event.bad_time', event.id, { me, other });
    case 'transfer': return say('event.transfer', event.id, { me, goods: goods(), from: names.settlement(data.from), to: names.settlement(data.to) });
    case 'wish_received': case 'wish_fulfilled': case 'wish_lapsed':
      return say(`event.${event.type}` as PhraseKey, event.id, { me, other, wish: wishParts(names, data.kind as Wish['kind'], data.target as string | number) });
    case 'retired': return say('event.retired', event.id, { me });
    case 'story_begun': return say('event.story_begun', event.id, { me, title: storyDef(names.content, String(data.story))?.title ?? '' });
    case 'story_step': return storyParts(event, turnOf(storyDef(names.content, String(data.story))!.steps[String(data.step)], String(data.branch))?.past ?? '', names);
    case 'story_ended': return storyParts(event, storyEnd(event, names)?.text ?? '', names);
    case 'story_passed': return say('event.story_passed', event.id, { me, title: storyDef(names.content, String(data.story))?.title ?? '' });
    case 'story_lapsed': return say(variant('event.story_lapsed', data.reason), event.id, { me, title: storyDef(names.content, String(data.story))?.title ?? '' });
    case 'life_lapsed': return say('event.life_lapsed', event.id, { title: lifeDef(names.content, String(data.event))?.title ?? '', other });
    case 'life_choice': return [...(data.late === true ? [...say('event.life_late', event.id, {}), '：'] : []), ...fill(lifeOption(names.content, String(data.event), String(data.option))?.past ?? '', { me: who(a), other: who(b), thing: names.thing(data.about) })];
    case 'life_echo': {
      const echo = lifeOption(names.content, String(data.event), String(data.option))?.echo;
      const text = data.legacy === true ? echo?.legacy : data.alone === true ? echo?.alone?.text : echo?.text;
      return fill(text ?? '', { me: who(a), other: data.other === true ? who(b) : undefined, from: data.legacy === true ? who(event.who.at(-1)) : undefined, thing: names.thing(data.about) });
    }
    case 'sandbox': return ['世界的法则被改动了。'];
    case 'rule_fired': return a === undefined ? [`${names.rule(data.rule)}。`] : [`${names.rule(data.rule)}：`, who(a), '。'];
    case 'rule_offered': return [`${names.rule(data.rule)}：`, who(a), '需要做出决定。'];
    case 'rule_expired': return [`${names.rule(data.rule)}：`, who(a), '错过了决定的时机。'];
    case 'objective_done': return [`达成目标：${names.content.scenarios.find((item) => item.id === data.scenario)?.objectives.find((item) => item.id === data.objective)?.label ?? ''}。`];
    default: return ['发生了一些事。'];
  }
}

type LogEntry = [round: number, actor: number, action: OrderAction, target: number | null, technique: string | null, damage: number | null];
const SCHOOL: Partial<Record<Skill, 'taijutsu' | 'ninjutsu' | 'genjutsu'>> = { taijutsu: 'taijutsu', ninjutsu: 'ninjutsu', genjutsu: 'genjutsu' };

/** 战报的一行属于哪一种：攻击按技法的门类和伤害的轻重分开。伤害在 50 至 250 之间。 */
export function logKey(names: Names, [, , action, , technique, damage]: LogEntry): PhraseKey {
  if (action === 'retreat') return damage === null ? 'combat.retreat_failed' : 'combat.retreat';
  if (action !== 'strike') return `combat.${action}`;
  const skill = names.content.techniques.find((item) => item.id === technique)?.skill;
  return `combat.${(skill && SCHOOL[skill]) ?? 'other'}_${damage === null ? 'miss' : damage < 150 ? 'light' : damage < 220 ? 'medium' : 'heavy'}`;
}
export function logText(names: Names, line: LogEntry, seed = 0, turn = 0): { round: number; parts: Part[] } {
  const [round, actor, , target, technique, damage] = line;
  return { round, parts: say(logKey(names, line), seed, { me: who(actor), other: who(target ?? undefined), technique: names.technique(technique), damage: `${damage} 点伤害` }, turn) };
}
/** 一场交锋的战报。同一种动作在一场里轮流用不同的说法，重看时不变。 */
export function battleText(names: Names, event: GameEvent): { round: number; parts: Part[] }[] {
  const used = new Map<PhraseKey, number>();
  return (event.data.log as unknown as LogEntry[]).map((line) => {
    const key = logKey(names, line);
    const turn = used.get(key) ?? 0;
    used.set(key, turn + 1);
    return logText(names, line, event.id, turn);
  });
}

/** 每类事件归入一个主题，供编年史筛选。 */
export const TOPIC: Record<string, string> = {};
const topics: Record<string, string> = {
  生死: 'death birth newcomer illness illness_ended outbreak treatment injury_healed expecting',
  人生: 'life_lapsed life_choice life_echo story_begun story_step story_ended story_lapsed story_passed',
  人情: 'couple_formed couple_ended spent_time rumor control_changed retired protagonist wish_received wish_fulfilled wish_lapsed',
  修行: 'teaching_started teaching_finished technique_learned training_stopped activity_done qualified travel_started arrived',
  合约: 'contract_created contract_accepted contract_loaded contract_completed contract_ended patrol_injury road_ambush person_found lead_found mediated sentenced infiltrated errand_done',
  交锋: 'combat captured captive_released escape_succeeded escape_failed',
  邦国: 'war_declared war_campaign war_shortage war_ended settlement_taken nation_formed nation_joined nation_dissolved clan_leader office_filled delegated resigned transfer food_shortage village_founded',
  学问: 'institution_founded institution_declined institution_recovered institution_dissolved role_filled knowledge_taught research_started research_cancelled knowledge_invented knowledge_archived knowledge_lost',
  秘境: 'awakening awakening_weakened awakening_ended artifact_moved artifact_found artifact_destroyed realm_entered realm_left realm_trapped realm_trial pact_made pact_breached pact_ended ruin_explored ruin_opened ruin_collapsed creature_slain creature_encounter',
};
for (const [topic, types] of Object.entries(topics)) for (const type of types.split(' ')) TOPIC[type] = topic;
export const TOPICS = [...Object.keys(topics), '其他'];

export const healthText = (person: Person): string => [
  ...person.injuries.map((item) => `${AREA[item.area]}${INJURY[item.level]}`), ...person.conditions.map((item) => `${CONDITION[item.kind]}（${['', '轻', '中', '重'][item.severity]}）`),
].join('、') || '无伤病';
