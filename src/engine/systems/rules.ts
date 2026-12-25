import type { Attr, Capability, Person, Ruin, RuleState, Skill } from '../types';
import { effective, energyCap, vitalityCap, type Sim } from '../sim';
import { clamp, type Json } from '../util';
import { heldBy } from './supernatural';

// ---------- 模组规则的数据形状（全部是数据，没有可执行代码） ----------

export type Op = 'lt' | 'lte' | 'eq' | 'gte' | 'gt';
export type Condition =
  | { all: Condition[] } | { any: Condition[] } | { not: Condition }
  | { age_months: { op: Op; value: number } }
  | { attribute: { attribute: Attr; op: Op; value: number } }
  | { skill_xp: { skill: Skill; op: Op; value: number } }
  | { vitality: { op: Op; value: number } } | { energy: { op: Op; value: number } } | { stress: { op: Op; value: number } }
  | { in_province: { province: string } } | { in_clan: { clan: string } } | { holds_office: Record<string, never> }
  | { has_bloodline: { bloodline: string } } | { has_trait: { trait: string } } | { holds_artifact: { capability: Capability } }
  | { renown: { op: Op; value: number } } | { coins: { op: Op; value: number } }
  | { has_partner: Record<string, never> } | { has_child: Record<string, never> } | { at_war: Record<string, never> }
  | { season: { from: number; to: number } }
  | { is_awakened: Record<string, never> } | { is_controlled: Record<string, never> }
  | { counter: { counter: string; op: Op; value: number } }
  | { month_index: { op: Op; value: number } }
  | { knowledge_known: { knowledge: string } }
  | { province_stock: { province: string; resource: 'food' | 'materials'; op: Op; value: number } }
  | { knows_technique: { technique: string } } | { owns_artifact: { artifact: string } } | { in_realm: { realm: string } }
  | { near_creature: { creature: string } } | { pact_with: { creature: string } } | { near_ruin: { ruin: string } } | { near_institution: { institution: string } }
  | { has_pact: { pact: string } } | { has_path: { path: string } }
  | { creature_alive: { creature: string } } | { ruin_status: { ruin: string; status: Ruin['status'] } };

export type Effect =
  | { adjust_vitality: { amount: number } } | { adjust_energy: { amount: number } }
  | { grant_skill_xp: { skill: Skill; amount: number } }
  | { adjust_stock: { resource: 'food' | 'materials'; amount: number; settlement: string | null } }
  | { add_trait: { trait: string } } | { remove_trait: { trait: string } }
  | { add_counter: { counter: string; amount: number } }
  | { request_pause: Record<string, never> };

export const RULE_EVENTS = [
  'birth', 'death', 'teaching_finished', 'contract_completed', 'awakening', 'knowledge_invented', 'knowledge_lost', 'nation_formed', 'nation_dissolved',
  'war_declared', 'war_ended', 'ruin_opened', 'ruin_collapsed',
] as const;
export type Trigger = { kind: 'monthly'; every: number; offset: number } | { kind: 'event'; event: (typeof RULE_EVENTS)[number] };
export type Subject = 'controlled' | 'each_living' | 'event_character' | 'world';
export interface Option { id: string; label: string; weight: number; effects: Effect[] }
export interface RuleDef {
  id: string; title: string; body: string; trigger: Trigger; subject: Subject; when: Condition | null;
  chanceBP: number; cooldown: number; maxFirings: number; effects: Effect[] | null; choices: Option[] | null;
}
export interface TraitDef { id: string; name: string; desc: string }
export interface ScenarioDef {
  id: string; title: string; intro: string; seed: string | null; start: number; clan: string | null;
  objectives: { id: string; label: string; when: Condition }[];
}

// ---------- 求值 ----------

export const MAX_FIRINGS_PER_MONTH = 64;
const compare = (a: number, op: Op, b: number): boolean => (op === 'lt' ? a < b : op === 'lte' ? a <= b : op === 'eq' ? a === b : op === 'gte' ? a >= b : a > b);

export function holds(sim: Sim, condition: Condition, person: Person | null): boolean {
  const { w } = sim;
  if ('all' in condition) return condition.all.every((item) => holds(sim, item, person));
  if ('any' in condition) return condition.any.some((item) => holds(sim, item, person));
  if ('not' in condition) return !holds(sim, condition.not, person);
  if ('counter' in condition) return compare(w.counters[condition.counter.counter] ?? 0, condition.counter.op, condition.counter.value);
  if ('month_index' in condition) return compare(w.month, condition.month_index.op, condition.month_index.value);
  if ('knowledge_known' in condition) return sim.knows(condition.knowledge_known.knowledge);
  if ('province_stock' in condition) {
    const { province, resource, op, value } = condition.province_stock;
    return compare(sim.local(province).reduce((total, item) => total + item.stock[resource], 0), op, value);
  }
  if ('season' in condition) {
    const { from, to } = condition.season;
    const now = (w.month % 12) + 1;
    return from <= to ? now >= from && now <= to : now >= from || now <= to;
  }
  // 新添的异兽与秘境不是每个世界都有，没有的一律算不成立。
  if ('creature_alive' in condition) return w.creatures.some((item) => item.id === condition.creature_alive.creature && item.alive);
  if ('ruin_status' in condition) return w.ruins.some((item) => item.id === condition.ruin_status.ruin && item.status === condition.ruin_status.status);
  // 其余条件都需要在世角色；没有对象（观察者）时为假。
  if (person === null || person.died !== null) return false;
  if ('age_months' in condition) return compare(sim.age(person), condition.age_months.op, condition.age_months.value);
  if ('attribute' in condition) return compare(effective(person, condition.attribute.attribute), condition.attribute.op, condition.attribute.value);
  if ('skill_xp' in condition) return compare(person.skills[condition.skill_xp.skill], condition.skill_xp.op, condition.skill_xp.value);
  if ('vitality' in condition) return compare(person.vitality, condition.vitality.op, condition.vitality.value);
  if ('energy' in condition) return compare(person.energy, condition.energy.op, condition.energy.value);
  if ('stress' in condition) return compare(person.stress, condition.stress.op, condition.stress.value);
  if ('in_province' in condition) return person.loc === condition.in_province.province;
  if ('in_clan' in condition) return person.clan === condition.in_clan.clan;
  if ('holds_office' in condition) return w.offices.some((office) => office.holder === person.id);
  if ('has_bloodline' in condition) return person.bloodline === condition.has_bloodline.bloodline;
  if ('has_trait' in condition) return person.traits.includes(condition.has_trait.trait);
  if ('holds_artifact' in condition) return heldBy(sim, person.id).some((item) => sim.c.get('artifacts', item.id).capability === condition.holds_artifact.capability);
  if ('renown' in condition) return compare(person.renown, condition.renown.op, condition.renown.value);
  if ('coins' in condition) return compare(person.coins, condition.coins.op, condition.coins.value);
  if ('has_partner' in condition) return w.couples.some((item) => item.a === person.id || item.b === person.id);
  if ('has_child' in condition) return w.people.some((item) => item.died === null && item.parents.includes(person.id));
  if ('at_war' in condition) return sim.atWar(person);
  if ('knows_technique' in condition) return person.techniques.includes(condition.knows_technique.technique);
  if ('owns_artifact' in condition) return heldBy(sim, person.id).some((item) => item.id === condition.owns_artifact.artifact);
  if ('in_realm' in condition) return person.loc === condition.in_realm.realm;
  if ('near_creature' in condition) return w.creatures.some((item) => item.id === condition.near_creature.creature && item.alive && item.province === person.loc);
  if ('pact_with' in condition) return w.pacts.some((item) => item.partner === person.id && item.patron === condition.pact_with.creature);
  if ('has_pact' in condition) return w.pacts.some((item) => item.partner === person.id && item.kind === condition.has_pact.pact);
  if ('has_path' in condition) return w.awakenings.some((item) => item.person === person.id && item.active && item.path === condition.has_path.path);
  if ('near_institution' in condition) return w.institutions.some((item) => item.blueprint === condition.near_institution.institution && item.status === 'active' && sim.settlement(item.settlement).province === person.loc);
  if ('near_ruin' in condition) return w.ruins.some((item) => item.id === condition.near_ruin.ruin && item.province === person.loc);
  if ('is_awakened' in condition) return w.awakenings.some((item) => item.person === person.id && item.active);
  return sim.isPlayer(person);
}

const stockTarget = (sim: Sim, id: string | null, person: Person | null) =>
  id !== null ? sim.w.settlements.find((item) => item.id === id) : person === null ? undefined : sim.local(person.loc).sort((a, b) => (a.id < b.id ? -1 : 1))[0];

/** 整组试算：任何一项不可执行则整组不执行。返回 null 表示可执行。 */
export function effectsProblem(sim: Sim, effects: readonly Effect[], person: Person | null): string | null {
  let energy = person?.energy ?? 0;
  const traits = new Set(person?.traits ?? []);
  for (const effect of effects) {
    if ('adjust_energy' in effect) {
      energy += effect.adjust_energy.amount;
      if (energy < 0) return 'INSUFFICIENT_ENERGY';
    } else if ('adjust_stock' in effect) {
      const target = stockTarget(sim, effect.adjust_stock.settlement, person);
      if (target === undefined || target.stock[effect.adjust_stock.resource] + effect.adjust_stock.amount < 0) return 'INSUFFICIENT_STOCK';
    } else if ('add_trait' in effect) {
      traits.add(effect.add_trait.trait);
      if (traits.size > 4) return 'TRAIT_LIMIT';
    } else if ('remove_trait' in effect) traits.delete(effect.remove_trait.trait);
  }
  return null;
}

function applyEffects(sim: Sim, effects: readonly Effect[], person: Person | null): boolean {
  let pause = false;
  for (const effect of effects) {
    if ('adjust_stock' in effect) {
      const target = stockTarget(sim, effect.adjust_stock.settlement, person)!;
      target.stock[effect.adjust_stock.resource] = Math.min(999, target.stock[effect.adjust_stock.resource] + effect.adjust_stock.amount);
    } else if ('add_counter' in effect) {
      const { counter, amount } = effect.add_counter;
      sim.w.counters[counter] = clamp((sim.w.counters[counter] ?? 0) + amount, -1_000_000, 1_000_000);
    } else if ('request_pause' in effect) pause = person !== null && sim.isPlayer(person);
    else if (person === null) continue;
    else if ('adjust_vitality' in effect) person.vitality = clamp(person.vitality + effect.adjust_vitality.amount, 1, vitalityCap(person));
    else if ('adjust_energy' in effect) person.energy = clamp(person.energy + effect.adjust_energy.amount, 0, energyCap(person));
    else if ('grant_skill_xp' in effect) sim.addXp(person, effect.grant_skill_xp.skill, effect.grant_skill_xp.amount);
    else if ('add_trait' in effect) {
      if (!person.traits.includes(effect.add_trait.trait)) person.traits.push(effect.add_trait.trait);
    } else person.traits = person.traits.filter((item) => item !== effect.remove_trait.trait);
  }
  return pause;
}

function stateFor(sim: Sim, rule: string, subject: string): RuleState | undefined {
  return sim.w.ruleStates.find((item) => item.rule === rule && item.subject === subject);
}

function recordFiring(sim: Sim, rule: string, subject: string): void {
  const state = stateFor(sim, rule, subject);
  if (state === undefined) sim.w.ruleStates.push({ rule, subject, last: sim.w.month, count: 1 });
  else {
    state.last = sim.w.month;
    state.count += 1;
  }
}

function fire(sim: Sim, rule: RuleDef, person: Person | null, option: Option | null): boolean {
  const effects = option === null ? rule.effects! : option.effects;
  const pause = applyEffects(sim, effects, person);
  recordFiring(sim, rule.id, person === null ? 'world' : String(person.id));
  sim.emit('rule_fired', person === null ? [] : [person.id], { rule: rule.id, option: option?.id ?? null, effects: effects as unknown as Json }, person !== null && sim.isPlayer(person) ? 2 : 1);
  return pause;
}

/** 返回是否有规则请求暂停。前史中受控角色按 NPC 方式处理。 */
export function rulesMonth(sim: Sim, prehistory: boolean): boolean {
  const { w, c } = sim;
  if (c.modRules.length === 0) return false;
  for (const choice of [...w.pending]) {
    if (choice.expires > w.month) continue;
    w.pending.splice(w.pending.indexOf(choice), 1);
    recordFiring(sim, choice.rule, String(choice.person));
    sim.emit('rule_expired', [choice.person], { rule: choice.rule }, 2);
  }
  const events = [...sim.events];
  let fired = 0;
  let pause = false;
  for (const rule of c.modRules) {
    let subjects: readonly (Person | null)[] = [];
    if (rule.trigger.kind === 'monthly') {
      if (w.month % rule.trigger.every !== rule.trigger.offset) continue;
      if (rule.subject === 'world') subjects = [null];
      else if (rule.subject === 'each_living') subjects = sim.living;
      else if (rule.subject === 'controlled' && w.player.id !== null) subjects = [sim.person(w.player.id)];
    } else {
      const wantedEvent = rule.trigger.event;
      const matching = events.filter((event) => event.type === wantedEvent);
      if (matching.length === 0) continue;
      if (rule.subject === 'world') subjects = [null];
      else if (rule.subject === 'controlled') subjects = w.player.id === null ? [] : [sim.person(w.player.id)];
      else {
        const ids = matching.map((event) => event.who.find((id) => sim.person(id).died === null)).filter((id): id is number => id !== undefined);
        subjects = [...new Set(ids)].sort((a, b) => a - b).map((id) => sim.person(id));
      }
    }
    for (const person of subjects) {
      if (fired >= MAX_FIRINGS_PER_MONTH) return pause;
      const state = stateFor(sim, rule.id, person === null ? 'world' : String(person.id));
      if (state !== undefined && (state.count >= rule.maxFirings || w.month - state.last < rule.cooldown)) continue;
      if (rule.when !== null && !holds(sim, rule.when, person)) continue;
      if (rule.choices !== null && person !== null && w.pending.some((item) => item.rule === rule.id && item.person === person.id)) continue;
      if (!sim.chance('rule', rule.chanceBP)) continue;
      if (rule.choices === null) {
        if (effectsProblem(sim, rule.effects!, person) !== null) continue;
        pause = fire(sim, rule, person, null) || pause;
        fired += 1;
      } else if (person !== null && sim.isPlayer(person) && !prehistory) {
        if (w.pending.length >= 4) continue;
        w.pending.push({ id: sim.nextId('h'), rule: rule.id, person: person.id, expires: w.month + 3 });
        sim.emit('rule_offered', [person.id], { rule: rule.id }, 3);
        fired += 1;
      } else {
        const options = rule.choices.filter((item) => effectsProblem(sim, item.effects, person) === null);
        const option = options.reduce<Option | null>((a, b) => (a === null || b.weight > a.weight ? b : a), null);
        if (option === null) continue;
        fire(sim, rule, person, option);
        fired += 1;
      }
    }
  }
  return pause;
}

export function resolveChoice(sim: Sim, choiceId: string, optionId: string): void {
  const choice = sim.w.pending.find((item) => item.id === choiceId)!;
  const rule = sim.c.modRules.find((item) => item.id === choice.rule)!;
  sim.w.pending.splice(sim.w.pending.indexOf(choice), 1);
  fire(sim, rule, sim.person(choice.person), rule.choices!.find((item) => item.id === optionId)!);
}

/** 返回剧本是否在本月全部完成。 */
export function scenarioMonth(sim: Sim): boolean {
  const state = sim.w.scenario;
  if (state === null || state.finished) return false;
  const scenario = sim.c.scenarios.find((item) => item.id === state.id)!;
  const person = sim.w.player.id === null ? null : sim.person(sim.w.player.id);
  scenario.objectives.forEach((objective, index) => {
    if (state.done[index] !== null || !holds(sim, objective.when, person)) return;
    state.done[index] = sim.w.month;
    sim.emit('objective_done', person === null ? [] : [person.id], { scenario: scenario.id, objective: objective.id }, 3);
  });
  state.finished = state.done.every((month) => month !== null);
  return state.finished;
}
