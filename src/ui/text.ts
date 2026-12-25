import type { Content } from '../engine/registry';
import type {
  Activity, Area, Axis, Belief, CombatMode, ConditionKind, CreatureGoal, GameEvent, OrderAction, OrderCondition, Permission, Person, RelationDimension, Resource, Skill, World,
} from './model';
import type { PauseReason } from '../engine/advance';
import { DEMAND } from '../engine/systems/contracts';
import type { Contract, ContractGoal } from '../engine/types';
import { phrase, type PhraseKey } from './phrases';
import { storyDef, turnOf, type StoryStep } from '../engine/story';
import type { Json } from '../engine/util';
import { lifeDef, lifeOption, type LifeEffects } from '../engine/life';

export const SKILL: Record<Skill, string> = { ninjutsu: '忍术', taijutsu: '体术', genjutsu: '幻术', medicine: '医术', craft: '工艺', administration: '行政', scholarship: '学问' };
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

/** 把模板里的 {槽位} 换成文字或可以点开的人物。 */
export const fill = (template: string, cast: Record<string, Part | undefined>): Part[] =>
  template.split(/\{(\w+)\}/).map((part, index) => (index % 2 === 0 ? part : cast[part] ?? '某人')).filter((part) => part !== '');
/** 从同一件事的多种说法里取一句。 */
export const say = (key: PhraseKey, seed: number, cast: Record<string, Part>): Part[] => fill(phrase(key, seed), cast);

/** 选项的直接后果，由规则数据写成文字，不会与实际不符。日后的回响不在此透露。 */
export function lifeHint(effects: LifeEffects, best: Skill, otherBest: Skill | null): string {
  const out: string[] = [];
  const add = (when: boolean, text: string): void => void (when && out.push(text));
  const { coins, energy, hurt, stress = 0, renown = 0, xp, theirs, mine } = effects;
  if (coins !== undefined) out.push(coins.pay > 0 ? `花 ${coins.pay} 枚钱币` : `至多得 ${-coins.pay} 枚钱币`);
  add(energy !== undefined, `耗 ${energy ?? 0} 能量`);
  add(effects.wed === true, '结为伴侣');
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
  patron = (id: unknown): string => { const text = String(id); return text.startsWith('x') ? this.creature(id) : text.startsWith('u') ? this.ruin(id) : this.realm(id); };
  rule = (id: unknown): string => this.content.modRules.find((item) => item.id === id)?.title ?? '一条规则';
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
    case 'task': return world.contracts.find((item) => item.id === activity.contract)?.goal.kind === 'mediate' ? '居中调解' : '暗中潜伏';
    case 'rest': return '休养';
  }
}

const REASON: Record<string, string> = {
  released: '获释', captor_died: '看守者死去，得以脱身', captor_captured: '看守者自己被俘，得以脱身', taker_died: '接下它的人去世', expired: '无人接取而过期', late: '逾期未完成', abandoned: '被放弃', robbed: '在路上被劫', beaten: '因不敌对方而作罢', exposed: '因败露而作废', target_died: '因当事人去世而作罢', reunited: '作罢，两人已经重逢', withdrawn: '撤回了',
  target_held: '作罢，人已被别人拿下', moved_on: '作罢，当事人已经离开', settled: '作罢，两人自己和好了', sentenced: '服过劳役，获释',
};
export const GOAL: Record<ContractGoal['kind'], string> = { courier: '送信', patrol: '巡逻', deliver: '运送', escort: '护送', search: '寻人', mediate: '调解', capture: '追捕', infiltrate: '潜入' };
const goalText = (kind: unknown): string => GOAL[kind as ContractGoal['kind']] ?? '';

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
  }
}

/** 接下它需要什么；人人都能接的返回空字符串。 */
export function demandText(kind: ContractGoal['kind']): string {
  const { skills, xp, renown } = DEMAND[kind];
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
      const nation = names.world.nations.find((item) => item.id === subject)?.name ?? '某国';
      return [value === 'yes' ? `${nation}正在打仗` : `${nation}眼下太平`];
    }
  }
}

/** 把一条事件写成一句话。 */
/** 故事里各人的名字：who 依次是主角和故事定义里的人物。 */
export const storyCast = (story: string, who: readonly number[], place: Json, names: Names): Record<string, Part | undefined> => ({
  me: { person: who[0] }, ...(place === null || place === undefined ? {} : { place: names.place(place) }),
  ...Object.fromEntries(Object.keys(storyDef(story)?.roles ?? {}).map((name, index) => [name, who[index + 1] === undefined ? undefined : { person: who[index + 1] }])),
});
const storyParts = (event: GameEvent, template: string, names: Names): Part[] => fill(template, storyCast(String(event.data.story), event.who, event.data.place, names));
export const storyEnd = (event: GameEvent): Extract<StoryStep, { kind: 'end' }> | undefined => {
  const step = storyDef(String(event.data.story))?.steps[String(event.data.step)];
  return step?.kind === 'end' ? step : undefined;
};
/** 结局之后的一段，小传和近况页用。 */
export const epilogueText = (event: GameEvent, names: Names): Part[] => storyParts(event, storyEnd(event)?.epilogue ?? '', names);

export function eventText(names: Names, event: GameEvent): Part[] {
  const { data } = event;
  const [a, b] = event.who;
  const settlement = (): string => names.settlement(data.settlement);
  switch (event.type) {
    case 'world_created': return ['世界由此开始。'];
    case 'protagonist': return ['故事从', who(a), '开始讲起。'];
    case 'control_changed': return data.observer === true ? [who(a), data.reason === 'retire' ? '退隐' : '去世', '，再无人继承这个故事。'] : [who(b), `接过了`, who(a), '的人生。'];
    case 'death': return say(data.cause === 'combat' ? 'event.death_combat' : data.cause === 'illness' ? 'event.death_illness' : 'event.death_age', event.id, { me: who(a), age: ageText(Number(data.age)) });
    case 'awakening': return say('event.awakening', event.id, { me: who(a), path: names.path(data.path) });
    case 'awakening_weakened': return [who(a), `的${names.path(data.path)}开始衰退。`];
    case 'awakening_ended': return [who(a), data.reason === 'deceased' ? `带走了${names.path(data.path)}的力量。` : `失去了${names.path(data.path)}的力量。`];
    case 'artifact_moved': return data.reason === 'inherited' ? [who(b), `继承了`, who(a), `的${names.artifact(data.artifact)}。`] : data.reason === 'gifted' ? [who(a), `把${names.artifact(data.artifact)}赠给`, who(b), '。']
      : data.reason === 'recovered' ? [who(a), `从遗迹深处取回了${names.artifact(data.artifact)}。`] : [`${names.artifact(data.artifact)}随`, who(a), '的死下落不明。'];
    case 'artifact_found': return say('event.artifact_found', event.id, { me: who(a), where: data.origin === 'ruin' ? '遗迹' : '灵界', artifact: names.artifact(data.artifact) });
    case 'artifact_destroyed': return [`${names.artifact(data.artifact)}毁于遗迹坍塌。`];
    case 'captured': return say('event.captured', event.id, { me: who(a), other: who(b) });
    case 'captive_released': return [who(a), `${REASON[String(data.reason)] ?? '获释'}。`];
    case 'escape_succeeded': return say('event.escape_succeeded', event.id, { me: who(a), other: who(b) });
    case 'escape_failed': return [who(a), `试图逃脱，没有成功（成算 ${percent(Number(data.chance))}）。`];
    case 'injury_healed': return [who(a), `的${(data.areas as Area[]).map((area) => AREA[area]).join('、')}伤势痊愈。`];
    case 'illness': return [who(a), `患上${CONDITION[data.kind as ConditionKind]}${Number(data.severity) >= 3 ? '，病情危重' : Number(data.severity) === 2 ? '，病情不轻' : ''}。`];
    case 'illness_ended': return [who(a), `的${CONDITION[data.kind as ConditionKind]}好了。`];
    case 'outbreak': return [`${names.place(data.province)}出现热病，最早病倒的是`, who(a), '。'];
    case 'treatment': {
      const target = String(data.target);
      const what = target.startsWith('injury:') ? `${AREA[target.slice(7) as Area]}伤势` : CONDITION[target as ConditionKind];
      return a === b ? [who(a), `为自己医治${what}，${data.success === true ? '有所好转' : '未见起色'}。`] : [who(a), '为', who(b), `医治${what}，${data.success === true ? '有所好转' : '未见起色'}。`];
    }
    case 'food_shortage': return [`${settlement()}粮食不够吃了。`];
    case 'realm_entered': return say('event.realm_entered', event.id, { me: who(a), realm: names.realm(data.realm) });
    case 'realm_left': return [who(a), `离开了${names.realm(data.realm)}${data.reason === 'ejected' ? '，是被驱逐出来的' : data.reason === 'timeout' ? '，入口不再容人停留' : data.reason === 'visitor_died' ? '，以死亡的方式' : ''}。`];
    case 'realm_trapped': return [who(a), `被困在${names.realm(data.realm)}，至少 ${String(data.months)} 个月。`];
    case 'realm_trial': return [who(a), data.passed === true ? `通过了${names.realm(data.realm)}的试炼。` : `没能通过${names.realm(data.realm)}的试炼。`];
    case 'qualified': return [who(a), `获得${RANK[Number(data.rank)]}${names.career(data.career)}资格。`];
    case 'pact_made': return say('event.pact_made', event.id, { me: who(a), patron: names.patron(data.patron), pact: names.pact(data.kind) });
    case 'pact_breached': return [who(a), `没能按时供奉${names.patron(data.patron)}（第 ${String(data.breaches)} 次）。`];
    case 'pact_ended': return [who(a), `与${names.patron(data.patron)}的${names.pact(data.kind)}${data.reason === 'fulfilled' ? '期满' : data.reason === 'broken' ? '破裂' : '终止'}。`];
    case 'travel_started': return [who(a), `启程前往${names.place(data.to)}，路上要 ${String(data.months)} 个月。`];
    case 'arrived': return [who(a), `抵达${names.place(data.province)}。`];
    case 'teaching_started': return [who(a), '开始教', who(b), `${SKILL[data.skill as Skill]}。`];
    case 'teaching_finished': return [who(b), '跟随', who(a), `学完了${SKILL[data.skill as Skill]}课程。`];
    case 'technique_learned': return data.from === null ? say('event.technique_learned', event.id, { me: who(a), technique: names.technique(data.technique) }) : say('event.technique_taught', event.id, { me: who(a), other: who(b), technique: names.technique(data.technique) });
    case 'training_stopped': return [who(a), data.reason === 'coins' ? '付不起苦修的开销，停了下来。' : '精疲力尽，停下了修行。'];
    case 'activity_done': return [who(a), data.kind === 'train' ? `结束了${SKILL[data.skill as Skill]}修习。` : '休养完毕。'];
    case 'couple_formed': return say('event.couple_formed', event.id, { me: who(a), other: who(b) });
    case 'couple_ended': return say('event.couple_ended', event.id, { me: who(a), other: who(b) });
    case 'birth': return event.who.length >= 3 ? say('event.birth', event.id, { me: who(b), other: who(event.who[2]), child: who(a) }) : [who(a), '出生。'];
    case 'expecting': return [who(a), '与', who(b), '即将迎来孩子。'];
    case 'newcomer': return say('event.newcomer', event.id, { me: who(a), town: settlement(), skill: SKILL[data.skill as Skill] });
    case 'combat': {
      const sides = data.sides as number[][];
      const list = (ids: number[]): Part[] => ids.flatMap((id, index): Part[] => (index === 0 ? [who(id)] : ['、', who(id)]));
      const result = { win: '胜出', lose: '落败', draw: '未分胜负', escaped: '脱身而去' }[String(data.result)] ?? '';
      const killed = data.killed as number[];
      return [...list(sides[0]), `在${names.place(data.province)}与`, ...list(sides[1]), `${data.mode === 'sparring' ? '切磋' : '交手'}，`, who(sides[0][0]), `一方${result}`, ...(killed.length > 0 ? ['，', ...list(killed), '死于此战'] : []), '。'];
    }
    case 'contract_created': return [`${names.settlement(data.issuer)}发布了${goalText(data.kind)}合约，酬金 ${String(data.reward)}。`];
    case 'contract_accepted': return [who(a), `接下${names.settlement(data.issuer)}的${goalText(data.kind)}合约。`];
    case 'contract_loaded': return [who(a), `在${names.settlement(data.from)}装上 ${String(data.quantity)} 份${RESOURCE[data.resource as Resource]}。`];
    case 'contract_completed': return say('event.contract_completed', event.id, { me: who(a), town: names.settlement(data.issuer), kind: goalText(data.kind), pay: String(data.reward) });
    case 'contract_ended': return [`${names.settlement(data.issuer)}的一份${goalText(data.kind)}合约${REASON[String(data.reason)] ?? '结束'}。`];
    case 'patrol_injury': return [who(a), `巡逻时伤到${AREA[data.area as Area]}。`];
    case 'road_ambush': return [who(a), `护送途中遇上劫匪，${data.repelled === true ? '把他们打退了' : '寡不敌众，货物被抢走'}。`];
    case 'person_found': return [who(a), `在${names.place(data.province)}找到了`, who(b), '。'];
    case 'lead_found': return [who(a), '扑了个空，听人说', who(b), `去了${names.place(data.province)}。`];
    case 'mediated': return [who(a), '居中调解，', who(b), '与', who(event.who[2]), data.done === true ? '终于肯坐下来喝一杯。' : '不欢而散，只好改日再谈。'];
    case 'sentenced': return [who(a), '被', who(b), `押到${settlement()}受审。`];
    case 'infiltrated': return [who(a), `潜入${settlement()}，${data.outcome === 'done' ? '摸清了底细' : data.outcome === 'hurt' ? '行迹败露，负伤逃出' : '被人识破'}。`];
    case 'rumor': return ['听', who(b), '说：', ...beliefText(names, data.topic, data.subject, data.value), '。'];
    case 'ruin_explored': return [who(a), `探索${names.ruin(data.ruin)}，${{ loot: '发现了文物', open: '打开了封印', recover: '取回了封存的文物', lore: '读到一些旧日的刻文', wound: '负伤而归' }[String(data.outcome)] ?? ''}。`];
    case 'ruin_opened': return say('event.ruin_opened', event.id, { me: who(a), ruin: names.ruin(data.ruin), realm: names.realm(data.realm) });
    case 'ruin_collapsed': return [`${names.ruin(data.ruin)}坍塌了。`];
    case 'creature_slain': return say('event.creature_slain', event.id, { me: who(a), creature: names.creature(data.creature) });
    case 'creature_encounter': return data.outcome === 'mauled' ? [who(a), `被${names.creature(data.creature)}所伤。`] : [who(a), `赶走了${names.creature(data.creature)}。`];
    case 'clan_leader': return say('event.clan_leader', event.id, { me: who(a), clan: names.clan(data.clan) });
    case 'office_filled': return say('event.office_filled', event.id, { me: who(a), town: settlement() });
    case 'delegated': return [who(a), '委托', who(b), `代理${settlement()}事务。`];
    case 'resigned': return [who(a), '辞去了职务。'];
    case 'role_filled': return [who(a), `出任${settlement()}${names.blueprint(data.blueprint)}的${names.content.blueprints.find((item) => item.id === data.blueprint)?.slots[Number(data.slot)] ?? '职位'}。`];
    case 'institution_founded': return say('event.institution_founded', event.id, { me: who(a), town: settlement(), place: names.blueprint(data.blueprint) });
    case 'institution_declined': return [`${settlement()}的${names.blueprint(data.blueprint)}日渐衰落。`];
    case 'institution_recovered': return [`${settlement()}的${names.blueprint(data.blueprint)}恢复运作。`];
    case 'institution_dissolved': return [`${settlement()}的${names.blueprint(data.blueprint)}${data.reason === 'vacant' ? '无人维持' : '无力支撑'}，关门了。`];
    case 'knowledge_taught': return [who(a), `在${settlement()}学会了${names.knowledge(data.knowledge)}。`];
    case 'research_started': return [who(a), `在${settlement()}开始研究${names.knowledge(data.knowledge)}。`];
    case 'research_cancelled': return [`${settlement()}对${names.knowledge(data.knowledge)}的研究中止。`];
    case 'knowledge_invented': return data.again === true ? [who(a), `在${settlement()}重新发现了${names.knowledge(data.knowledge)}。`] : say('event.knowledge_invented', event.id, { me: who(a), town: settlement(), knowledge: names.knowledge(data.knowledge) });
    case 'knowledge_archived': return [`${settlement()}的档案馆抄录了${names.knowledge(data.knowledge)}。`];
    case 'knowledge_lost': return [`${names.knowledge(data.knowledge)}失传了。`];
    case 'village_founded': return say('event.village_founded', event.id, { me: who(a), place: names.place(data.province), name: String(data.name) });
    case 'war_declared': return say('event.war_declared', event.id, { from: String(data.from), to: String(data.to) });
    case 'war_campaign': return [`${String(data.winner)}在${names.settlement(data.at)}击败${String(data.loser)}，双方伤亡 ${String(data.casualties)}。`];
    case 'war_shortage': return [`${String(data.name)}军需不足。`];
    case 'war_ended': return [`${String(data.from)}与${String(data.to)}的战争结束，历时 ${String(data.months)} 个月，${data.winner === null ? '双方罢兵' : `${String(data.winner)}得胜`}，死伤 ${String(data.casualties)}。`];
    case 'settlement_taken': return [`${settlement()}从${String(data.from)}归入${String(data.to)}。`];
    case 'nation_formed': return say('event.nation_formed', event.id, { me: who(a), town: settlement(), from: String(data.from), name: String(data.name) });
    case 'nation_joined': return [`${String(data.name)}归附${String(data.to)}。`];
    case 'nation_dissolved': return [`${String(data.name)}不复存在。`];
    case 'spent_time': return say(data.good === true ? 'event.good_time' : 'event.bad_time', event.id, { me: who(a), other: who(b) });
    case 'transfer': return [who(a), `把 ${String(data.amount)} 份${RESOURCE[data.resource as Resource]}从${names.settlement(data.from)}调往${names.settlement(data.to)}。`];
    case 'retired': return [who(a), '退隐了。'];
    case 'story_begun': return [who(a), `遇上了一段故事：「${storyDef(String(data.story))?.title ?? ''}」。`];
    case 'story_step': return storyParts(event, turnOf(storyDef(String(data.story))!.steps[String(data.step)], String(data.branch))?.past ?? '', names);
    case 'story_ended': return storyParts(event, storyEnd(event)?.text ?? '', names);
    case 'story_passed': return [who(a), `接着经历先人没有走完的「${storyDef(String(data.story))?.title ?? ''}」。`];
    case 'story_lapsed': {
      const title = `「${storyDef(String(data.story))?.title ?? ''}」`;
      return data.reason === 'dropped' ? [who(a), `放下了${title}，不再过问。`] : data.reason === 'gone' ? [title, '里的人已经不在，', who(a), '也就无从追问了。'] : data.reason === 'passed' ? [title, '随着', who(a), '的离开，没有了下文。'] : [who(a), `迟迟没有动作，${title}不了了之。`];
    }
    case 'life_lapsed': return [`「${lifeDef(names.content, String(data.event))?.title ?? ''}」还没有结果，`, who(b), '已经不在了。'];
    case 'life_choice': return [...(data.late === true ? ['迟迟没有拿定主意，最后：'] : []), ...fill(lifeOption(names.content, String(data.event), String(data.option))?.past ?? '', { me: who(a), other: who(b) })];
    case 'life_echo': {
      const echo = lifeOption(names.content, String(data.event), String(data.option))?.echo;
      const text = data.legacy === true ? echo?.legacy : data.alone === true ? echo?.alone?.text : echo?.text;
      return fill(text ?? '', { me: who(a), other: data.other === true ? who(b) : undefined, from: data.legacy === true ? who(event.who.at(-1)) : undefined });
    }
    case 'sandbox': return ['世界的法则被改动了。'];
    case 'rule_fired': return a === undefined ? [`${names.rule(data.rule)}。`] : [`${names.rule(data.rule)}：`, who(a), '。'];
    case 'rule_offered': return [`${names.rule(data.rule)}：`, who(a), '需要做出决定。'];
    case 'rule_expired': return [`${names.rule(data.rule)}：`, who(a), '错过了决定的时机。'];
    case 'objective_done': return [`达成目标：${names.content.scenarios.find((item) => item.id === data.scenario)?.objectives.find((item) => item.id === data.objective)?.label ?? ''}。`];
    default: return ['发生了一些事。'];
  }
}

export function logText(names: Names, [round, actor, action, target, technique, damage]: [number, number, OrderAction, number | null, string | null, number | null]): { round: number; parts: Part[] } {
  const me = who(actor);
  const other = who(target ?? undefined);
  const parts: Part[] = ((): Part[] => {
    switch (action) {
      case 'guard': return [me, '收势防守'];
      case 'advance': return [me, '向', other, '逼近一步'];
      case 'feint': return [me, '虚晃一招，', other, '露出破绽'];
      case 'assist': return [me, '扶起', other];
      case 'restrain': return [me, '制服了', other];
      case 'finish': return [me, '了结了', other];
      case 'retreat': return [me, damage === null ? '想要抽身，被拦下' : '抽身离去'];
      case 'strike': return damage === null ? [me, `以「${names.technique(technique)}」攻向`, other, '，落空'] : [me, `以「${names.technique(technique)}」击中`, other, `，造成 ${damage} 伤害`];
    }
  })();
  return { round, parts };
}

/** 每类事件归入一个主题，供编年史筛选。 */
export const TOPIC: Record<string, string> = {};
const topics: Record<string, string> = {
  生死: 'death birth newcomer illness illness_ended outbreak treatment injury_healed expecting',
  人生: 'life_lapsed life_choice life_echo story_begun story_step story_ended story_lapsed story_passed',
  人情: 'couple_formed couple_ended spent_time rumor control_changed retired protagonist',
  修行: 'teaching_started teaching_finished technique_learned training_stopped activity_done qualified travel_started arrived',
  合约: 'contract_created contract_accepted contract_loaded contract_completed contract_ended patrol_injury road_ambush person_found lead_found mediated sentenced infiltrated',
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
