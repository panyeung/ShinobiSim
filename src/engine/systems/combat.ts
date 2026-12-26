import { AREAS, type Area, type Order, type OrderAction, type Person } from '../types';
import type { TechniqueDef } from '../content';
import { effective, inRealm, masteryBP, traveling, type Sim } from '../sim';
import { clamp, type Json } from '../util';
import { addInjury, releaseCaptive } from './health';
import { resolveDeaths } from './death';
import { childrenOf, partnerOf } from './family';
import { affordable, damageBonus, fightChakra, hitBonus, shortHit, spend, techniqueCost } from './chakra';

export type CombatMode = 'sparring' | 'hostile';
export type Objective = 'defeat' | 'escape' | 'capture';
export interface CombatPlan { mode: CombatMode; objective: Objective; sides: [number[], number[]]; orders: Record<number, Order[]> }
export type CombatResult = 'win' | 'lose' | 'draw' | 'escaped';

/** 战报一行：回合、行动者、动作、目标、技法、伤害（null 为未命中）、结果。 */
export type LogLine = [round: number, actor: number, action: OrderAction, target: number | null, technique: string | null, damage: number | null];

interface Fighter {
  person: Person;
  side: 0 | 1;
  state: 'up' | 'down' | 'captured' | 'dead' | 'gone';
  guard: boolean;
  exposed: boolean;
  taken: number;
  worst: { damage: number; area: Area };
  orders: Order[];
}

export const HOSTILE_AGE = 192;
export const SPARRING_AGE = 144;
export const MAX_ROUNDS = 8;

const order = (when: Order['when'], action: OrderAction, threshold = 0, technique: string | null = null): Order => ({ when, action, threshold, technique });
export const DEFAULT_ORDERS: Order[] = [
  order('enemy_exposed', 'strike'), order('energy_below', 'guard', 100), order('always', 'strike'), order('always', 'advance'), order('always', 'guard'),
];

/** NPC 的战术由性格决定，与玩家使用同一套命令。 */
export function npcOrders(person: Person, mode: CombatMode, objective: Objective): Order[] {
  const orders: Order[] = [];
  if (mode === 'hostile' && person.temper.caution >= 5000) orders.push(order('vitality_below', 'retreat', Math.floor((person.temper.caution - 2000) / 20)));
  if (mode === 'hostile' && objective === 'capture') orders.push(order('always', 'restrain'));
  else if (mode === 'hostile' && person.temper.empathy < 2500) orders.push(order('always', 'finish'));
  else if (mode === 'hostile') orders.push(order('always', 'restrain'));
  orders.push(order('ally_down', 'assist'), order('enemy_exposed', 'strike'), order('energy_below', 'guard', 80));
  if (effective(person, 'foc') > effective(person, 'str')) orders.push(order('always', 'feint'));
  return [...orders.slice(0, 5), order('always', 'strike'), order('always', 'advance'), order('always', 'guard')];
}

export function fighterProblem(sim: Sim, person: Person, mode: CombatMode): string | null {
  if (person.died !== null || person.captive !== null || inRealm(person) || traveling(person)) return 'CHARACTER_UNAVAILABLE';
  if (sim.age(person) < (mode === 'hostile' ? HOSTILE_AGE : SPARRING_AGE)) return 'PARTICIPANT_TOO_YOUNG';
  if (person.vitality < 200) return 'TOO_WEAK';
  return null;
}

/** 当前距离可用的最好技法：先看期望伤害，再看编号。 */
export function bestTechnique(sim: Sim, person: Person, distance: number, wanted: string | null = null): TechniqueDef | null {
  const usable = sim.c.techniques.filter((item) => person.techniques.includes(item.id) && affordable(person, item) && item.distances.includes(distance));
  if (wanted !== null) return usable.find((item) => item.id === wanted) ?? null;
  const value = (item: TechniqueDef): number => (6500 + item.hit - shortHit(person, item)) * (200 + item.power + Math.floor(masteryBP(person.skills[item.skill]) / 100) + damageBonus(person, item)) - techniqueCost(person, item) * 4000;
  return [...usable].sort((a, b) => value(b) - value(a) || (a.id < b.id ? -1 : 1))[0] ?? null;
}

export function hitChance(attacker: Person, defender: Person, technique: TechniqueDef, exposed: boolean, powerGap: number): number {
  return clamp(6500 + Math.floor((effective(attacker, 'agi') - effective(defender, 'agi')) / 4) + Math.floor((effective(attacker, 'foc') - effective(defender, 'foc')) / 8)
    + technique.hit + hitBonus(attacker, technique) + (exposed ? 1500 : 0) + Math.floor(powerGap / 2), 1500, 9500);
}

export function resolveCombat(sim: Sim, plan: CombatPlan, power: (person: Person) => number): CombatResult {
  const { w } = sim;
  w.lastEncounter = w.month;
  const fighters: Fighter[] = plan.sides.flatMap((ids, side) => ids.map((id): Fighter => {
    const person = sim.person(id);
    return {
      person, side: side as 0 | 1, state: 'up', guard: false, exposed: false, taken: 0, worst: { damage: 0, area: 'torso' },
      orders: plan.orders[id] ?? npcOrders(person, plan.mode, side === 0 ? plan.objective : 'defeat'),
    };
  }));
  const strengths = new Map(fighters.map((item) => [item.person.id, power(item.person)]));
  const distance = new Map<string, number>();
  const key = (a: Fighter, b: Fighter): string => (a.side === 0 ? `${a.person.id}:${b.person.id}` : `${b.person.id}:${a.person.id}`);
  const gap = (a: Fighter, b: Fighter): number => distance.get(key(a, b)) ?? 1;
  const log: LogLine[] = [];
  const captured: [Fighter, Fighter][] = [];
  const killed: Person[] = [];
  const standing = (side: 0 | 1): Fighter[] => fighters.filter((item) => item.side === side && item.state === 'up');
  const weakest = (list: Fighter[]): Fighter | undefined => [...list].sort((a, b) => a.person.vitality - b.person.vitality || a.person.id - b.person.id)[0];
  let rounds = 0;

  const act = (actor: Fighter, round: number): void => {
    const enemies = standing(actor.side === 0 ? 1 : 0);
    const fallen = fighters.filter((item) => item.side !== actor.side && item.state === 'down');
    const allyDown = fighters.find((item) => item.side === actor.side && item !== actor && item.state === 'down');
    for (const rule of actor.orders) {
      const { person } = actor;
      const holds = rule.when === 'always' || (rule.when === 'energy_below' && person.energy < rule.threshold) || (rule.when === 'vitality_below' && person.vitality < rule.threshold)
        || (rule.when === 'ally_down' && allyDown !== undefined) || (rule.when === 'enemy_exposed' && enemies.some((item) => item.exposed));
      if (!holds) continue;
      const write = (target: Fighter | null, technique: string | null = null, damage: number | null = null): void => {
        log.push([round, person.id, rule.action, target?.person.id ?? null, technique, damage]);
      };
      switch (rule.action) {
        case 'guard':
          actor.guard = true;
          return write(null);
        case 'advance': {
          const target = weakest(enemies.filter((item) => gap(actor, item) > 0));
          if (target === undefined) continue;
          distance.set(key(actor, target), gap(actor, target) - 1);
          return write(target);
        }
        case 'feint': {
          const target = weakest(enemies.filter((item) => !item.exposed));
          if (target === undefined || person.energy < 30) continue;
          // 佯攻只对接下来行动的人有意义；已无后手时跳过。
          if (!fighters.some((item) => item.side === actor.side && item.state === 'up' && item !== actor) && round % 2 === 0) continue;
          person.energy -= 30;
          target.exposed = true;
          return write(target);
        }
        case 'assist': {
          if (allyDown === undefined || person.energy < 100) continue;
          person.energy -= 100;
          allyDown.person.vitality = 1;
          allyDown.state = 'up';
          return write(allyDown);
        }
        case 'restrain': {
          const target = weakest(fallen.filter((item) => item.person.freed !== w.month));
          if (plan.mode !== 'hostile' || target === undefined) continue;
          target.state = 'captured';
          captured.push([actor, target]);
          return write(target);
        }
        case 'finish': {
          const target = weakest(fallen);
          if (plan.mode !== 'hostile' || target === undefined) continue;
          target.state = 'dead';
          killed.push(target.person);
          return write(target);
        }
        case 'retreat': {
          if (enemies.length === 0) continue;
          const chaser = Math.max(...enemies.map((item) => effective(item.person, 'agi')));
          const away = sim.chance('combat', clamp(5000 + Math.floor((effective(person, 'agi') - chaser) / 2), 1000, 9000));
          if (away) actor.state = 'gone';
          return write(null, null, away ? 1 : null);
        }
        case 'strike': {
          const options = enemies.map((target) => ({ target, technique: bestTechnique(sim, person, gap(actor, target), rule.technique) })).filter((item) => item.technique !== null);
          const exposed = options.filter((item) => item.target.exposed);
          const pool = exposed.length > 0 ? exposed : options;
          const target = weakest(pool.map((item) => item.target));
          if (target === undefined) continue;
          const technique = pool.find((item) => item.target === target)!.technique!;
          spend(person, technique);
          const powerGap = strengths.get(person.id)! - strengths.get(target.person.id)!;
          if (!sim.chance('combat', hitChance(person, target.person, technique, target.exposed, powerGap))) return write(target, technique.id);
          const damage = clamp(120 + Math.floor(effective(person, 'str') / 100) + Math.floor(masteryBP(person.skills[technique.skill]) / 100) + technique.power + damageBonus(person, technique) - (target.guard ? 75 : 0), 50, 250);
          const dealt = Math.min(damage, target.person.vitality);
          target.person.vitality -= dealt;
          target.taken += dealt;
          target.guard = false;
          if (damage > target.worst.damage) target.worst = { damage, area: technique.area };
          if (target.person.vitality === 0) target.state = 'down';
          return write(target, technique.id, dealt);
        }
      }
    }
  };

  while (rounds < MAX_ROUNDS && standing(0).length > 0 && standing(1).length > 0) {
    rounds += 1;
    const turn = [...fighters].sort((a, b) => effective(b.person, 'agi') - effective(a.person, 'agi') || a.person.id - b.person.id);
    for (const actor of turn) {
      if (standing(0).length === 0 || standing(1).length === 0) break;
      if (actor.state !== 'up') continue;
      actor.guard = false;
      act(actor, rounds);
      // 破绽保留到该人下一次行动之前，因此先手佯攻、后手追击都有效。
      actor.exposed = false;
    }
  }
  // 清场：一方全部倒下后，仍站立的人按各自命令处理失能者。
  for (const winner of fighters.filter((item) => item.state === 'up')) {
    if (standing(winner.side === 0 ? 1 : 0).length > 0) break;
    const rule = winner.orders.find((item) => item.when === 'always' && (item.action === 'restrain' || item.action === 'finish'));
    if (rule !== undefined && plan.mode === 'hostile') act({ ...winner, orders: [rule] } as Fighter, rounds);
  }

  const alive = (side: 0 | 1): boolean => standing(side).length > 0;
  const fled = (side: 0 | 1): boolean => fighters.some((item) => item.side === side && item.state === 'gone');
  let result: CombatResult = alive(0) && !alive(1) ? 'win' : alive(1) && !alive(0) ? (fled(0) ? 'escaped' : 'lose') : 'draw';
  if (plan.objective === 'escape' && fled(0) && result === 'draw') result = 'escaped';

  const injured: number[] = [];
  for (const item of fighters) {
    const level = Math.min(plan.mode === 'sparring' ? 1 : 3, item.taken >= 750 ? 3 : item.taken >= 500 ? 2 : item.taken >= 250 ? 1 : 0);
    if (item.state !== 'dead' && level > 0) {
      addInjury(item.person, { area: item.worst.area ?? AREAS[1], level, months: [0, 2, 4, 8][level] });
      sim.strain(item.person, level * 100);
      injured.push(item.person.id);
    }
    if (item.state !== 'dead') {
      item.person.vitality = Math.max(1, item.person.vitality);
      if (item.taken > 0) sim.addXp(item.person, bestSkill(item.person), 15);
      sim.addXp(item.person, bestSkill(item.person), 15);
      fightChakra(item.person);
    }
  }
  const event = sim.emit('combat', fighters.map((item) => item.person.id), {
    mode: plan.mode, objective: plan.objective, sides: plan.sides as Json, result, rounds, province: fighters[0].person.loc, log: log as unknown as Json,
    injured, captured: captured.map(([, target]) => target.person.id), killed: killed.map((person) => person.id),
  }, plan.mode === 'hostile' ? 3 : 2);
  for (const [actor, target] of captured) {
    for (const held of sim.living) if (held.captive?.by === target.person.id) releaseCaptive(sim, held, 'captor_captured');
    abandonActivity(sim, target.person);
    target.person.captive = { by: actor.person.id, since: w.month };
    sim.emit('captured', [target.person.id, actor.person.id], {}, 3);
  }
  for (const item of fighters) {
    if (item.state === 'dead') continue;
    sim.remember(item.person, event, plan.mode === 'hostile' ? 7500 : 2500);
    for (const other of fighters) {
      if (other.side === item.side || other.state === 'dead') continue;
      if (plan.mode === 'sparring') sim.relate(item.person.id, other.person.id, { trust: 50, affection: 25, rivalry: -100 });
      else sim.relate(item.person.id, other.person.id, { rivalry: 500, trust: -500, affection: -300, fear: item.taken >= 500 ? 500 : 0 });
    }
    if (plan.mode !== 'hostile') continue;
    // 出了人命，动手的一方名声受损。
    if (killed.some((victim) => fighters.find((other) => other.person === victim)!.side !== item.side)) sim.fame(item.person, -60);
    const won = (result === 'win' && item.side === 0) || (result === 'lose' && item.side === 1);
    if (won) sim.shape(item.person, { ambition: 100, caution: -100 });
    if (injured.includes(item.person.id) || item.state === 'captured') sim.shape(item.person, { caution: 200 });
  }
  // 死者与俘虏的至亲会记恨动手的一方。
  for (const victim of [...killed, ...captured.map(([, target]) => target.person)]) {
    const side = fighters.find((item) => item.person === victim)!.side;
    const partner = partnerOf(sim, victim.id);
    const kin = [...victim.parents, ...childrenOf(sim, victim.id).map((child) => child.id), ...(partner === null ? [] : [partner])];
    for (const id of kin) {
      if (sim.person(id).died !== null || killed.some((person) => person.id === id)) continue;
      for (const foe of fighters) if (foe.side !== side && foe.state !== 'dead') sim.relate(id, foe.person.id, { rivalry: killed.includes(victim) ? 5000 : 2000, trust: -3000, affection: -2000 });
    }
  }
  resolveDeaths(sim, killed.map((person) => ({ person, cause: 'combat' as const })));
  return result;
}

const bestSkill = (person: Person) => (['ninjutsu', 'taijutsu', 'genjutsu'] as const).reduce((a, b) => (person.skills[b] > person.skills[a] ? b : a));

/** 中断活动；师徒双方一起停课。 */
export function abandonActivity(sim: Sim, person: Person): void {
  const activity = person.activity;
  person.activity = null;
  if (activity === null) return;
  const other = activity.kind === 'teach' ? activity.student : activity.kind === 'learn' ? activity.teacher : null;
  if (other !== null) sim.person(other).activity = null;
}

/** NPC 之间的决斗：仇怨很深且同省时才可能，全世界每月至多一场。 */
export function duelsMonth(sim: Sim, power: (person: Person) => number): void {
  if (sim.w.lastEncounter === sim.w.month) return;
  const keys = Object.keys(sim.w.relations).filter((key) => sim.w.relations[key].rivalry >= 2000).sort();
  for (const key of keys) {
    const [from, to] = key.split('>').map(Number);
    const [a, b] = [sim.person(from), sim.person(to)];
    if (sim.isPlayer(a) || sim.isPlayer(b) || a.loc !== b.loc) continue;
    const hostile = sim.w.relations[key].rivalry >= 4000 && a.temper.empathy < 5000;
    const mode: CombatMode = hostile ? 'hostile' : 'sparring';
    if (fighterProblem(sim, a, mode) !== null || fighterProblem(sim, b, mode) !== null || a.vitality < 700) continue;
    if (!sim.chance('duel', Math.floor((sim.c.rules.duelBP * (3000 + a.temper.ambition)) / 5000))) continue;
    resolveCombat(sim, { mode, objective: 'defeat', sides: [[a.id], [b.id]], orders: {} }, power);
    // 交过手后挑战者的怨气减半，避免同两人反复决斗。
    const relation = sim.w.relations[key];
    if (relation !== undefined) relation.rivalry = Math.floor(relation.rivalry / 2);
    return;
  }
}
