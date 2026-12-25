import type { Condition, Effect, Op, Subject, Trigger } from '../../engine/systems/rules';
import { BASE, type Collection } from '../../engine/content';
import type { Definition } from '../../mods/schema';
import { existing, NO_THINGS, type ThingKind, type Things } from '../../mods/things';
import { ATTR, CAPABILITY, percent, RESOURCE, SKILL } from '../text';

export const OP: Record<Op, string> = { lt: '小于', lte: '不超过', eq: '等于', gte: '不少于', gt: '大于' };
export const EVENT_NAMES: Record<string, string> = {
  birth: '有人出生', death: '有人去世', teaching_finished: '有人学完课程', contract_completed: '有人完成合约', awakening: '有人觉醒', knowledge_invented: '知识被发明', knowledge_lost: '知识失传',
  nation_formed: '新国成立', nation_dissolved: '国家消亡', war_declared: '宣战', war_ended: '战争结束', ruin_opened: '遗迹开启', ruin_collapsed: '遗迹坍塌',
};
export const SUBJECT: Record<Subject, string> = { controlled: '受控角色', each_living: '每名在世角色', event_character: '事件中的首位角色', world: '整个世界' };
const nameOf = (kind: Collection, id: string): string => (BASE[kind] as readonly { id: string; name?: string }[]).find((item) => item.id === id)?.name ?? id;
const local = (id: string): string => `「${id.split(':')[1] ?? id}」`;

export const RUIN_STATUS = { sealed: '还封着', open: '已经打开', depleted: '已经搜空', collapsed: '已经坍塌' } as const;

/** own 是模组自己添加的东西，好写出它们的名字。 */
export function conditionText(condition: Condition, own: Things = NO_THINGS): string {
  const inner = (item: Condition): string => conditionText(item, own);
  const thing = (kind: ThingKind, id: string): string => existing(kind, own).find((item) => item.id === id)?.name ?? id;
  if ('all' in condition) return `（${condition.all.map(inner).join('，并且')}）`;
  if ('any' in condition) return `（${condition.any.map(inner).join('，或者')}）`;
  if ('not' in condition) return `并非${inner(condition.not)}`;
  if ('age_months' in condition) return `年龄${OP[condition.age_months.op]} ${condition.age_months.value} 个月`;
  if ('attribute' in condition) return `${ATTR[condition.attribute.attribute]}${OP[condition.attribute.op]} ${condition.attribute.value}`;
  if ('skill_xp' in condition) return `${SKILL[condition.skill_xp.skill]}经验${OP[condition.skill_xp.op]} ${condition.skill_xp.value}`;
  if ('vitality' in condition) return `生命${OP[condition.vitality.op]} ${condition.vitality.value}`;
  if ('energy' in condition) return `能量${OP[condition.energy.op]} ${condition.energy.value}`;
  if ('stress' in condition) return `压力${OP[condition.stress.op]} ${condition.stress.value}`;
  if ('in_province' in condition) return `身在${thing('provinces', condition.in_province.province)}`;
  if ('in_clan' in condition) return `属于${thing('clans', condition.in_clan.clan)}`;
  if ('holds_office' in condition) return '担任主事';
  if ('has_bloodline' in condition) return `身负${thing('bloodlines', condition.has_bloodline.bloodline)}血脉`;
  if ('has_trait' in condition) return `有特征${local(condition.has_trait.trait)}`;
  if ('holds_artifact' in condition) return `持有${CAPABILITY[condition.holds_artifact.capability]}之力的文物`;
  if ('renown' in condition) return `名声${OP[condition.renown.op]} ${condition.renown.value}`;
  if ('coins' in condition) return `钱币${OP[condition.coins.op]} ${condition.coins.value}`;
  if ('has_partner' in condition) return '有伴侣';
  if ('has_child' in condition) return '有在世的子女';
  if ('at_war' in condition) return '所在国家正在打仗';
  if ('season' in condition) return `时值 ${condition.season.from} 月至 ${condition.season.to} 月`;
  if ('is_awakened' in condition) return '已经觉醒';
  if ('is_controlled' in condition) return '是受控角色';
  if ('counter' in condition) return `计数器${local(condition.counter.counter)}${OP[condition.counter.op]} ${condition.counter.value}`;
  if ('month_index' in condition) return `世界已过的月数${OP[condition.month_index.op]} ${condition.month_index.value}`;
  if ('knowledge_known' in condition) return `世间有人知晓${thing('knowledge', condition.knowledge_known.knowledge)}`;
  if ('knows_technique' in condition) return `会${thing('techniques', condition.knows_technique.technique)}`;
  if ('owns_artifact' in condition) return `持有${thing('artifacts', condition.owns_artifact.artifact)}`;
  if ('in_realm' in condition) return `身在${thing('realms', condition.in_realm.realm)}`;
  if ('near_creature' in condition) return `${thing('creatures', condition.near_creature.creature)}就在同一省`;
  if ('pact_with' in condition) return `与${thing('creatures', condition.pact_with.creature)}有约在身`;
  if ('has_pact' in condition) return `立有${thing('pacts', condition.has_pact.pact)}`;
  if ('has_path' in condition) return `因${thing('paths', condition.has_path.path)}觉醒`;
  if ('near_institution' in condition) return `同一省里有${thing('blueprints', condition.near_institution.institution)}`;
  if ('near_ruin' in condition) return `${thing('ruins', condition.near_ruin.ruin)}就在同一省`;
  if ('creature_alive' in condition) return `${thing('creatures', condition.creature_alive.creature)}还活着`;
  if ('ruin_status' in condition) return `${thing('ruins', condition.ruin_status.ruin)}${RUIN_STATUS[condition.ruin_status.status]}`;
  return `${thing('provinces', condition.province_stock.province)}的${RESOURCE[condition.province_stock.resource]}${OP[condition.province_stock.op]} ${condition.province_stock.value}`;
}

const signed = (value: number): string => (value >= 0 ? `增加 ${value}` : `减少 ${-value}`);
export function effectText(effect: Effect): string {
  if ('adjust_vitality' in effect) return `生命${signed(effect.adjust_vitality.amount)}`;
  if ('adjust_energy' in effect) return `能量${signed(effect.adjust_energy.amount)}`;
  if ('grant_skill_xp' in effect) return `${SKILL[effect.grant_skill_xp.skill]}经验增加 ${effect.grant_skill_xp.amount}`;
  if ('adjust_stock' in effect) return `${effect.adjust_stock.settlement === null ? '所在定居点' : nameOf('settlements', effect.adjust_stock.settlement)}的${RESOURCE[effect.adjust_stock.resource]}${signed(effect.adjust_stock.amount)}`;
  if ('add_trait' in effect) return `获得特征${local(effect.add_trait.trait)}`;
  if ('remove_trait' in effect) return `失去特征${local(effect.remove_trait.trait)}`;
  if ('add_counter' in effect) return `计数器${local(effect.add_counter.counter)}${signed(effect.add_counter.amount)}`;
  return '暂停推进';
}

const triggerText = (trigger: Trigger): string => (trigger.kind === 'event' ? `每当${EVENT_NAMES[trigger.event]}` : trigger.every === 1 ? '每个月' : trigger.every === 12 ? `每年 ${trigger.offset + 1} 月` : `自第 ${trigger.offset + 1} 个月起每 ${trigger.every} 个月`);

/** 用一句中文复述整条规则，让作者核对自己写的是不是想要的。 */
export function ruleText(rule: Extract<Definition, { type: 'rule' }>, own: Things = NO_THINGS): string {
  const effects = (list: readonly Effect[]): string => (list.length === 0 ? '什么也不发生' : list.map(effectText).join('，'));
  return [
    `${triggerText(rule.trigger)}，对${SUBJECT[rule.subject]}`, rule.when === null ? '' : `，若${conditionText(rule.when, own)}`, rule.chanceBP === 10000 ? '，必定' : `，有 ${percent(rule.chanceBP)} 的可能`,
    rule.effects !== null ? `：${effects(rule.effects)}` : `出现选择：${rule.choices!.map((item) => `「${item.label}」则${effects(item.effects)}`).join('；')}`,
    `。${rule.cooldown > 0 ? `同一对象间隔至少 ${rule.cooldown} 个月，` : ''}最多触发 ${rule.maxFirings} 次。`,
  ].join('');
}

export const newRule = (id: string): Extract<Definition, { type: 'rule' }> => ({ type: 'rule', id, title: '新的规则', body: '', trigger: { kind: 'monthly', every: 12, offset: 0 }, subject: 'controlled', when: null, chanceBP: 10000, cooldown: 0, maxFirings: 1000, effects: [{ adjust_energy: { amount: 50 } }], choices: null });
