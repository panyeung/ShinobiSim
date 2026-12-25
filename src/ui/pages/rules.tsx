import type { ComponentChildren, JSX } from 'preact';
import type { Condition, Effect, Op, Subject } from '../../engine/systems/rules';
import { RULE_EVENTS } from '../../engine/systems/rules';
import { ATTRS, CAPABILITIES, SKILLS } from '../../engine/types';
import { BASE } from '../../engine/content';
import type { Definition } from '../../mods/schema';
import { ATTR, CAPABILITY, SKILL } from '../text';
import { Button, NumberField, Select, TextField } from '../parts';
import { existing, isThingCondition, THING_CONDITIONS, type ThingKind, type Things } from '../../mods/things';
import { EVENT_NAMES, OP, RUIN_STATUS, ruleText, SUBJECT } from './rule-text';

export type RuleDraft = Extract<Definition, { type: 'rule' }>;
/** things 是模组自己添加的招式、异兽与秘境。 */
export interface Vocabulary { modId: string; traits: string[]; counters: string[]; things: Things }

const named = (items: readonly { id: string; name: string }[]) => items.map((item) => [item.id, item.name] as const);
const PROVINCES = named(BASE.provinces);
const SKILL_OPTIONS = SKILLS.map((item) => [item, SKILL[item]] as const);
const STOCK = [['food', '粮食'], ['materials', '材料']] as const;
const OPS = Object.entries(OP) as [Op, string][];
const LOCAL = /^[a-z0-9-]{1,48}$/;

const CONDITIONS: Record<string, [label: string, make: (words: Vocabulary) => Condition]> = {
  all: ['全部满足', () => ({ all: [{ is_controlled: {} }] })], any: ['满足其一', () => ({ any: [{ is_controlled: {} }] })], not: ['不满足', () => ({ not: { is_controlled: {} } })],
  age_months: ['年龄（月）', () => ({ age_months: { op: 'gte', value: 216 } })], attribute: ['属性', () => ({ attribute: { attribute: 'str', op: 'gte', value: 5000 } })], skill_xp: ['技能经验', () => ({ skill_xp: { skill: 'taijutsu', op: 'gte', value: 100 } })],
  vitality: ['生命', () => ({ vitality: { op: 'lt', value: 500 } })], energy: ['能量', () => ({ energy: { op: 'lt', value: 500 } })], stress: ['压力', () => ({ stress: { op: 'gte', value: 500 } })],
  in_province: ['身在某省', () => ({ in_province: { province: 'p1' } })], in_clan: ['属于某家族', () => ({ in_clan: { clan: 'c1' } })], holds_office: ['担任主事', () => ({ holds_office: {} })], has_bloodline: ['身负血脉', () => ({ has_bloodline: { bloodline: 'b1' } })],
  has_trait: ['有特征', ({ modId, traits }) => ({ has_trait: { trait: `${modId}:${traits[0] ?? 'trait-1'}` } })], holds_artifact: ['持有文物', () => ({ holds_artifact: { capability: 'insight' } })], renown: ['名声', () => ({ renown: { op: 'gte', value: 200 } })], coins: ['钱币', () => ({ coins: { op: 'gte', value: 5 } })],
  has_partner: ['有伴侣', () => ({ has_partner: {} })], has_child: ['有在世的子女', () => ({ has_child: {} })], at_war: ['所在国家交战', () => ({ at_war: {} })], season: ['时节', () => ({ season: { from: 12, to: 2 } })],
  is_awakened: ['已觉醒', () => ({ is_awakened: {} })], is_controlled: ['是受控角色', () => ({ is_controlled: {} })],
  counter: ['计数器', ({ modId, counters }) => ({ counter: { counter: `${modId}:${counters[0] ?? 'count'}`, op: 'gte', value: 1 } })], month_index: ['已过月数', () => ({ month_index: { op: 'gte', value: 12 } })], knowledge_known: ['知识流传', () => ({ knowledge_known: { knowledge: 'k01' } })],
  province_stock: ['某省存量', () => ({ province_stock: { province: 'p1', resource: 'food', op: 'lt', value: 20 } })],
  knows_technique: ['会某一招', () => ({ knows_technique: { technique: 't01' } })], owns_artifact: ['持有某件文物', () => ({ owns_artifact: { artifact: 'a1' } })], in_realm: ['身在某处灵界', () => ({ in_realm: { realm: 'e1' } })],
  near_creature: ['与某只异兽同在一省', () => ({ near_creature: { creature: 'x1' } })], pact_with: ['与某只异兽有约', () => ({ pact_with: { creature: 'x1' } })], near_ruin: ['与某处遗迹同在一省', () => ({ near_ruin: { ruin: 'u1' } })],
  creature_alive: ['某只异兽还活着', () => ({ creature_alive: { creature: 'x1' } })], ruin_status: ['某处遗迹的状况', () => ({ ruin_status: { ruin: 'u1', status: 'open' } })],
};
const WORLD_CONDITIONS = ['all', 'any', 'not', 'counter', 'month_index', 'season', 'knowledge_known', 'province_stock', 'creature_alive', 'ruin_status'];
const THING_LABELS: Record<ThingKind, string> = { techniques: '招式', creatures: '异兽', ruins: '遗迹', realms: '灵界', artifacts: '文物' };
const STATUS = Object.entries(RUIN_STATUS) as [keyof typeof RUIN_STATUS, string][];

/** 从游戏自带的和模组自己添加的里面选一个。 */
export const ThingSelect = ({ kind, value, own, onChange }: { kind: ThingKind; value: string; own: Things; onChange: (id: string) => void }): JSX.Element =>
  <Select label={THING_LABELS[kind]} value={value} options={named(existing(kind, own))} onChange={onChange} />;

const Compare = ({ value, onChange }: { value: { op: Op; value: number }; onChange: (patch: { op?: Op; value?: number }) => void }): JSX.Element => (
  <><Select label="比较" value={value.op} options={OPS} onChange={(op) => onChange({ op })} /><NumberField label="数值" value={value.value} min={-1_000_000} max={1_000_000} hint=" " onChange={(next) => onChange({ value: next })} /></>
);

function CounterField({ words, value, onChange }: { words: Vocabulary; value: string; onChange: (value: string) => void }): JSX.Element {
  return <TextField label="计数器名（小写字母、数字、连字符）" value={value.split(':')[1] ?? ''} max={48} onChange={(text) => onChange(`${words.modId}:${LOCAL.test(text) ? text : text.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'count'}`)} />;
}
const TraitSelect = ({ words, value, onChange }: { words: Vocabulary; value: string; onChange: (value: string) => void }): JSX.Element => (
  <Select label="特征" value={value} options={words.traits.map((id) => [`${words.modId}:${id}`, id] as const)} onChange={onChange} hint={words.traits.length === 0 ? '先在「血脉与特征」里添加特征' : undefined} />
);

function ConditionNode({ value, onChange, words, person, depth, tools }: { value: Condition; onChange: (value: Condition) => void; words: Vocabulary; person: boolean; depth: number; tools?: ComponentChildren }): JSX.Element {
  const kind = Object.keys(value)[0];
  const options = Object.entries(CONDITIONS).filter(([key]) => (person || WORLD_CONDITIONS.includes(key)) && (depth < 4 || !['all', 'any', 'not'].includes(key))).map(([key, [label]]) => [key, label] as const);
  const patch = (change: object): void => onChange({ [kind]: { ...(value as Record<string, object>)[kind], ...change } } as unknown as Condition);
  const group = 'all' in value ? value.all : 'any' in value ? value.any : null;
  const regroup = (list: Condition[]): void => onChange({ [kind]: list } as unknown as Condition);
  const swap = (index: number, by: number): void => {
    const next = [...group!];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    regroup(next);
  };
  return (
    <li class="condition">
      <div class="row">
        <Select label="条件" value={kind} options={options} onChange={(next) => onChange(CONDITIONS[next][1](words))} />
        {'attribute' in value && <Select label="属性" value={value.attribute.attribute} options={ATTRS.map((item) => [item, ATTR[item]] as const)} onChange={(attribute) => patch({ attribute })} />}
        {'skill_xp' in value && <Select label="技能" value={value.skill_xp.skill} options={SKILL_OPTIONS} onChange={(skill) => patch({ skill })} />}
        {'in_province' in value && <Select label="省份" value={value.in_province.province} options={PROVINCES} onChange={(province) => patch({ province })} />}
        {'in_clan' in value && <Select label="家族" value={value.in_clan.clan} options={named(BASE.clans)} onChange={(clan) => patch({ clan })} />}
        {'has_bloodline' in value && <Select label="血脉" value={value.has_bloodline.bloodline} options={named(BASE.bloodlines)} onChange={(bloodline) => patch({ bloodline })} />}
        {'has_trait' in value && <TraitSelect words={words} value={value.has_trait.trait} onChange={(trait) => patch({ trait })} />}
        {'holds_artifact' in value && <Select label="能力" value={value.holds_artifact.capability} options={CAPABILITIES.map((item) => [item, CAPABILITY[item]] as const)} onChange={(capability) => patch({ capability })} />}
        {'knowledge_known' in value && <Select label="知识" value={value.knowledge_known.knowledge} options={named(BASE.knowledge)} onChange={(knowledge) => patch({ knowledge })} />}
        {isThingCondition(kind) && <ThingSelect kind={THING_CONDITIONS[kind][1]} own={words.things} value={(value as unknown as Record<string, Record<string, string>>)[kind][THING_CONDITIONS[kind][0]]} onChange={(id) => patch({ [THING_CONDITIONS[kind][0]]: id })} />}
        {'ruin_status' in value && <Select label="状况" value={value.ruin_status.status} options={STATUS} onChange={(status) => patch({ status })} />}
        {'season' in value && <><NumberField label="从几月" value={value.season.from} min={1} max={12} onChange={(from) => patch({ from })} /><NumberField label="到几月" value={value.season.to} min={1} max={12} onChange={(to) => patch({ to })} /></>}
        {'counter' in value && <CounterField words={words} value={value.counter.counter} onChange={(counter) => patch({ counter })} />}
        {'province_stock' in value && <><Select label="省份" value={value.province_stock.province} options={PROVINCES} onChange={(province) => patch({ province })} /><Select label="物资" value={value.province_stock.resource} options={STOCK} onChange={(resource) => patch({ resource })} /></>}
        {['age_months', 'attribute', 'skill_xp', 'vitality', 'energy', 'stress', 'renown', 'coins', 'counter', 'month_index', 'province_stock'].includes(kind) && <Compare value={(value as unknown as Record<string, { op: Op; value: number }>)[kind]} onChange={patch} />}
        {tools}
      </div>
      {'not' in value && <ul><ConditionNode value={value.not} onChange={(not) => onChange({ not })} words={words} person={person} depth={depth + 1} /></ul>}
      {group !== null && (
        <ul>{group.map((child, index) => <ConditionNode key={index} value={child} onChange={(next) => regroup(group.map((item, i) => (i === index ? next : item)))} words={words} person={person} depth={depth + 1} tools={
          <span class="tools"><Button tone="plain" label="上移" disabled={index === 0} onClick={() => swap(index, -1)}>↑</Button><Button tone="plain" label="下移" disabled={index === group.length - 1} onClick={() => swap(index, 1)}>↓</Button><Button tone="plain" disabled={group.length === 1} onClick={() => regroup(group.filter((_, i) => i !== index))}>删除</Button></span>} />)}
          <li><Button disabled={group.length >= 8} onClick={() => regroup([...group, person ? { is_controlled: {} } : { month_index: { op: 'gte', value: 12 } }])}>加一个条件</Button></li></ul>
      )}
    </li>
  );
}

export function ConditionEditor({ value, onChange, words, person }: { value: Condition | null; onChange: (value: Condition | null) => void; words: Vocabulary; person: boolean }): JSX.Element {
  if (value === null) return <div class="actions"><span class="muted">没有条件，总是满足。</span><Button onClick={() => onChange(person ? { age_months: { op: 'gte', value: 216 } } : { month_index: { op: 'gte', value: 12 } })}>添加条件</Button></div>;
  return <ul class="conditions"><ConditionNode value={value} onChange={onChange} words={words} person={person} depth={1} tools={<Button tone="plain" onClick={() => onChange(null)}>清除条件</Button>} /></ul>;
}

const EFFECTS: Record<string, [label: string, make: (words: Vocabulary) => Effect]> = {
  adjust_vitality: ['生命增减', () => ({ adjust_vitality: { amount: -50 } })], adjust_energy: ['能量增减', () => ({ adjust_energy: { amount: 50 } })], grant_skill_xp: ['增加技能经验', () => ({ grant_skill_xp: { skill: 'taijutsu', amount: 10 } })],
  adjust_stock: ['存量增减', () => ({ adjust_stock: { resource: 'food', amount: 5, settlement: 's1' } })], add_trait: ['获得特征', ({ modId, traits }) => ({ add_trait: { trait: `${modId}:${traits[0] ?? 'trait-1'}` } })], remove_trait: ['失去特征', ({ modId, traits }) => ({ remove_trait: { trait: `${modId}:${traits[0] ?? 'trait-1'}` } })],
  add_counter: ['计数器增减', ({ modId, counters }) => ({ add_counter: { counter: `${modId}:${counters[0] ?? 'count'}`, amount: 1 } })], request_pause: ['暂停推进', () => ({ request_pause: {} })],
};

function EffectsEditor({ value, onChange, words, world }: { value: Effect[]; onChange: (value: Effect[]) => void; words: Vocabulary; world: boolean }): JSX.Element {
  const options = Object.entries(EFFECTS).filter(([key]) => !world || key === 'adjust_stock' || key === 'add_counter').map(([key, [label]]) => [key, label] as const);
  return (
    <ul class="conditions">
      {value.map((effect, index) => {
        const kind = Object.keys(effect)[0];
        const replace = (next: Effect): void => onChange(value.map((item, i) => (i === index ? next : item)));
        const patch = (change: object): void => replace({ [kind]: { ...(effect as Record<string, object>)[kind], ...change } } as unknown as Effect);
        const amount = (max: number, min = -max): JSX.Element => <NumberField label="数量" value={(effect as unknown as Record<string, { amount: number }>)[kind].amount} min={min} max={max} onChange={(next) => patch({ amount: next })} />;
        return (
          <li key={index} class="condition"><div class="row">
            <Select label="效果" value={kind} options={options} onChange={(next) => replace(EFFECTS[next][1](words))} />
            {'adjust_vitality' in effect && amount(200)}{'adjust_energy' in effect && amount(1000)}
            {'grant_skill_xp' in effect && <><Select label="技能" value={effect.grant_skill_xp.skill} options={SKILL_OPTIONS} onChange={(skill) => patch({ skill })} />{amount(100, 1)}</>}
            {'adjust_stock' in effect && <><Select label="定居点" value={effect.adjust_stock.settlement ?? ''} options={[...(world ? [] : [['', '角色所在'] as const]), ...named(BASE.settlements)]} onChange={(settlement) => patch({ settlement: settlement === '' ? null : settlement })} /><Select label="物资" value={effect.adjust_stock.resource} options={STOCK} onChange={(resource) => patch({ resource })} />{amount(20)}</>}
            {'add_trait' in effect && <TraitSelect words={words} value={effect.add_trait.trait} onChange={(trait) => patch({ trait })} />}{'remove_trait' in effect && <TraitSelect words={words} value={effect.remove_trait.trait} onChange={(trait) => patch({ trait })} />}
            {'add_counter' in effect && <><CounterField words={words} value={effect.add_counter.counter} onChange={(counter) => patch({ counter })} />{amount(1000)}</>}
            <Button tone="plain" onClick={() => onChange(value.filter((_, i) => i !== index))}>删除</Button>
          </div></li>
        );
      })}
      <li><Button disabled={value.length >= 6} onClick={() => onChange([...value, world ? { add_counter: { counter: `${words.modId}:count`, amount: 1 } } : { adjust_energy: { amount: 50 } }])}>加一个效果</Button></li>
    </ul>
  );
}


export function RuleEditor({ rule, onChange, words }: { rule: RuleDraft; onChange: (rule: RuleDraft) => void; words: Vocabulary }): JSX.Element {
  const edit = (patch: Partial<RuleDraft>): void => onChange({ ...rule, ...patch });
  const world = rule.subject === 'world';
  const subjects = (Object.keys(SUBJECT) as Subject[]).filter((item) => (item !== 'each_living' || rule.trigger.kind === 'monthly') && (item !== 'event_character' || rule.trigger.kind === 'event') && (item !== 'world' || rule.choices === null));
  return (
    <div class="rule-editor">
      <p class="banner">{ruleText(rule, words.things)}</p>
      <TextField label="标题" value={rule.title} max={80} onChange={(title) => edit({ title })} />
      <TextField label="说明文字" value={rule.body} max={2000} long onChange={(body) => edit({ body })} />
      <h4>何时</h4>
      <div class="row">
        <Select label="触发" value={rule.trigger.kind} options={[['monthly', '按月'], ['event', '事件发生时']]} onChange={(kind) => edit(kind === 'monthly' ? { trigger: { kind, every: 12, offset: 0 }, subject: rule.subject === 'event_character' ? 'controlled' : rule.subject } : { trigger: { kind, event: 'death' }, subject: rule.subject === 'each_living' ? 'controlled' : rule.subject })} />
        {rule.trigger.kind === 'monthly' ? <><NumberField label="每几个月" value={rule.trigger.every} min={1} max={120} onChange={(every) => edit({ trigger: { kind: 'monthly', every, offset: Math.min(every - 1, rule.trigger.kind === 'monthly' ? rule.trigger.offset : 0) } })} /><NumberField label="从第几个月起" value={rule.trigger.offset + 1} min={1} max={rule.trigger.every} onChange={(first) => edit({ trigger: { kind: 'monthly', every: rule.trigger.kind === 'monthly' ? rule.trigger.every : 1, offset: first - 1 } })} /></>
          : <Select label="事件" value={rule.trigger.event} options={RULE_EVENTS.map((item) => [item, EVENT_NAMES[item]] as const)} onChange={(event) => edit({ trigger: { kind: 'event', event } })} />}
        <Select label="对象" value={rule.subject} options={subjects.map((item) => [item, SUBJECT[item]] as const)} onChange={(subject) => edit({ subject, ...((subject === 'world') === world ? {} : { when: null, effects: subject === 'world' ? [{ add_counter: { counter: `${words.modId}:count`, amount: 1 } }] : [{ adjust_energy: { amount: 50 } }] }) })} />
      </div>
      <div class="row">
        <NumberField label="概率（万分比）" value={rule.chanceBP} min={1} max={10000} onChange={(chanceBP) => edit({ chanceBP })} />
        <NumberField label="冷却（月）" value={rule.cooldown} min={0} max={1200} onChange={(cooldown) => edit({ cooldown })} />
        <NumberField label="最多次数" value={rule.maxFirings} min={1} max={1000} onChange={(maxFirings) => edit({ maxFirings })} />
      </div>
      <h4>条件</h4>
      <ConditionEditor value={rule.when} onChange={(when) => edit({ when })} words={words} person={!world} />
      <h4>结果</h4>
      {!world && <Select label="方式" value={rule.effects !== null ? 'effects' : 'choices'} options={[['effects', '直接发生'], ['choices', '让角色选择']]} onChange={(kind) => edit(kind === 'effects' ? { effects: [{ adjust_energy: { amount: 50 } }], choices: null } : { effects: null, choices: [{ id: 'accept', label: '接受', weight: 1, effects: rule.effects ?? [] }, { id: 'refuse', label: '不理会', weight: 1, effects: [] }] })} />}
      {rule.effects !== null && <EffectsEditor value={rule.effects} onChange={(effects) => edit({ effects })} words={words} world={world} />}
      {rule.choices?.map((choice, index) => {
        const change = (patch: Partial<typeof choice>): void => edit({ choices: rule.choices!.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
        return (
          <fieldset key={choice.id}><legend>选项 {index + 1}</legend>
            <div class="row"><TextField label="文字" value={choice.label} max={80} onChange={(label) => change({ label })} /><NumberField label="旁人选它的权重" value={choice.weight} min={0} max={1000} onChange={(weight) => change({ weight })} />
              <Button tone="plain" disabled={rule.choices!.length <= 2} onClick={() => edit({ choices: rule.choices!.filter((_, i) => i !== index) })}>删除选项</Button></div>
            <EffectsEditor value={choice.effects} onChange={(effects) => change({ effects })} words={words} world={false} />
          </fieldset>
        );
      })}
      {rule.choices !== null && <Button disabled={rule.choices.length >= 4} onClick={() => { let n = 1; while (rule.choices!.some((item) => item.id === `choice-${n}`)) n += 1; edit({ choices: [...rule.choices!, { id: `choice-${n}`, label: '新的选项', weight: 1, effects: [] }] }); }}>加一个选项</Button>}
    </div>
  );
}
