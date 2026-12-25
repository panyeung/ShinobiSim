import { draw } from './rng';
import { hereOf, viewOf, type Content } from './registry';
import type { Route } from './content';
import {
  AXES, COMBAT_SKILLS, RELATION_DIMENSIONS,
  type Attr, type Axis, type CareerId, type GameEvent, type Permission, type Person, type Relation, type Resource,
  type Settlement, type Skill, type World,
} from './types';
import { clamp, type Json } from './util';

export const ADULT = 192;
export const MARRIAGE_AGE = 216;
export const MAX_LIVING = 128;
export const AREA_ATTR = { head: 'foc', torso: 'str', arm: 'str', leg: 'agi' } as const;
export const INJURY_PENALTY = [0, 500, 1000, 2000];

const EMPTY: Relation = Object.freeze({ trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 });
export const relationKey = (from: number, to: number): string => `${from}>${to}`;

const pathCache = new WeakMap<readonly Route[], Map<string, { path: string[]; months: number } | null>>();

/** 最短路线；等长时取经过省份字典序最小的一条。 */
export function findPath(content: Content, from: string, to: string): { path: string[]; months: number } | null {
  let cache = pathCache.get(content.routes);
  if (cache === undefined) pathCache.set(content.routes, cache = new Map());
  const key = `${from}|${to}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const done = new Set<string>();
  const found = new Map<string, { path: string[]; months: number }>([[from, { path: [from], months: 0 }]]);
  for (;;) {
    let here: string | undefined;
    for (const [id, item] of found) {
      if (done.has(id)) continue;
      const other = here === undefined ? undefined : found.get(here);
      if (other === undefined || item.months < other.months || (item.months === other.months && item.path.join() < other.path.join())) here = id;
    }
    if (here === undefined) break;
    done.add(here);
    const base = found.get(here)!;
    for (const route of content.routes) {
      const next = route.a === here ? route.b : route.b === here ? route.a : null;
      if (next === null || done.has(next)) continue;
      const months = base.months + route.months;
      const path = [...base.path, next];
      const old = found.get(next);
      if (old === undefined || months < old.months || (months === old.months && path.join() < old.path.join())) found.set(next, { path, months });
    }
  }
  const result = found.get(to) ?? null;
  cache.set(key, result);
  return result;
}

export const edgeMonths = (content: Content, a: string, b: string): number =>
  content.routes.find((route) => (route.a === a && route.b === b) || (route.a === b && route.b === a))!.months;

export const ageOf = (world: World, person: Person): number => (person.died ?? world.month) - person.born;
export const relationOf = (world: World, from: number, to: number): Relation => world.relations[relationKey(from, to)] ?? EMPTY;
export const effective = (person: Person, attr: Attr): number =>
  Math.max(0, person.attr[attr] - person.injuries.reduce((total, injury) => total + (AREA_ATTR[injury.area] === attr ? INJURY_PENALTY[injury.level] : 0), 0));
export const masteryBP = (xp: number): number => Math.floor((10000 * xp) / (xp + 1000));
export const combatXp = (person: Person): number => COMBAT_SKILLS.reduce((total, skill) => total + person.skills[skill], 0);
export const rankOf = (person: Person, career: CareerId): number => person.careers.find((item) => item.career === career)?.rank ?? 0;
export const inRealm = (person: Person): boolean => person.loc.startsWith('e');
export const traveling = (person: Person): boolean => person.activity?.kind === 'travel';
/** 在世、未被俘、不在灵界、不在途中：可以与同省的人往来。 */
export const present = (person: Person): boolean => person.died === null && person.captive === null && !inRealm(person) && !traveling(person);
export const idle = (person: Person): boolean => present(person) && person.activity === null;

const AGE_FACTORS: readonly [number, number][] = [[144, 5000], [240, 7500], [720, 10000], [1200, 7500]];
export function trainingXp(content: Content, person: Person, age: number): number {
  const factor = AGE_FACTORS.find(([limit]) => age < limit)?.[1] ?? 5000;
  return Math.max(1, Math.floor((Math.floor((content.rules.trainingXp * person.aptitude) / 10000) * factor) / 10000));
}

export function vitalityCap(person: Person): number {
  const frailty = person.conditions.find((item) => item.kind === 'frailty');
  return 1000 - 150 * (frailty?.severity ?? 0);
}
export function energyCap(person: Person): number {
  const channel = person.conditions.find((item) => item.kind === 'channel');
  return 1000 - 200 * (channel?.severity ?? 0);
}

/** 一次命令或一个月的可变上下文。只在引擎内部存在，成功后才替换原状态。 */
export class Sim {
  readonly events: GameEvent[] = [];
  readonly deaths: number[] = [];

  /** 收窄到这个世界的内容：别的世界才有的地方与家族，这里看不见。 */
  readonly c: Content;

  constructor(readonly w: World, content: Content) {
    this.c = viewOf(content, hereOf(w));
  }

  private alive: Person[] = [];
  private born = -1;
  private gone = -1;

  /** 在世者，按编号升序。结果有缓存，调用方不得原地修改。 */
  get living(): readonly Person[] {
    if (this.w.people.length !== this.born || this.deaths.length !== this.gone) {
      this.alive = this.w.people.filter((person) => person.died === null);
      this.born = this.w.people.length;
      this.gone = this.deaths.length;
    }
    return this.alive;
  }

  person(id: number): Person {
    const person = this.w.people[id];
    if (person === undefined) throw new Error(`角色不存在：${id}`);
    return person;
  }

  int(stream: string, bound: number): number {
    return draw(this.w.seed, this.w.rng, stream, bound);
  }

  /** 概率为 0 或 10000 时不抽取。 */
  chance(stream: string, bp: number): boolean {
    if (bp <= 0) return false;
    if (bp >= 10000) return true;
    return this.int(stream, 10000) < bp;
  }

  pick<T>(stream: string, items: readonly T[]): T {
    return items[this.int(stream, items.length)];
  }

  nextId(prefix: string): string {
    this.w.serial += 1;
    return `${prefix}${this.w.serial}`;
  }

  emit(type: string, who: readonly number[], data: Record<string, Json> = {}, weight: 1 | 2 | 3 = 1): GameEvent {
    const event: GameEvent = { id: this.w.nextEvent, month: this.w.month, type, who: [...who], data, weight };
    this.w.nextEvent += 1;
    this.events.push(event);
    return event;
  }

  age(person: Person): number {
    return ageOf(this.w, person);
  }

  isPlayer(person: Person): boolean {
    return this.w.player.id === person.id;
  }

  settlement(id: string): Settlement {
    const found = this.w.settlements.find((item) => item.id === id);
    if (found === undefined) throw new Error(`定居点不存在：${id}`);
    return found;
  }

  local(province: string): Settlement[] {
    return this.w.settlements.filter((item) => item.province === province);
  }

  /** 省内人口最多的定居点；没有则为 undefined。 */
  mainSettlement(province: string): Settlement | undefined {
    return this.local(province).sort((a, b) => b.population - a.population || (a.id < b.id ? -1 : 1))[0];
  }

  can(person: Person, permission: Permission, settlement: string): boolean {
    if (this.w.offices.some((office) => office.settlement === settlement && office.holder === person.id)) return true;
    return this.w.delegations.some((item) => item.to === person.id && item.settlement === settlement && item.permissions.includes(permission));
  }

  canCommand(person: Person, province: string): boolean {
    return this.local(province).some((item) => this.can(person, 'command', item.id));
  }

  has(settlement: Settlement, resource: Resource, amount: number): boolean {
    return settlement.stock[resource] >= amount;
  }

  relation(from: number, to: number): Relation {
    return relationOf(this.w, from, to);
  }

  relate(from: number, to: number, change: Partial<Relation>): void {
    if (from === to) return;
    const next = { ...this.relation(from, to) };
    for (const dimension of RELATION_DIMENSIONS) next[dimension] = clamp(next[dimension] + (change[dimension] ?? 0), -10000, 10000);
    this.w.relations[relationKey(from, to)] = next;
  }

  addXp(person: Person, skill: Skill, amount: number): void {
    person.skills[skill] += amount;
    for (const technique of this.c.techniques) {
      if (technique.skill !== skill || technique.minXp > person.skills[skill] || person.techniques.includes(technique.id)) continue;
      if (technique.clan !== null && technique.clan !== person.clan) continue;
      person.techniques.push(technique.id);
      if (technique.minXp > 0) this.emit('technique_learned', [person.id], { technique: technique.id, from: null }, this.isPlayer(person) ? 2 : 1);
    }
  }

  /** 此人所在之处的国家是否正在打仗。 */
  atWar(person: Person): boolean {
    const settlement = this.mainSettlement(person.loc);
    const nation = settlement === undefined ? undefined : this.nationOf(settlement.id);
    return nation !== undefined && this.w.wars.some((war) => war.aggressor === nation.id || war.defender === nation.id);
  }

  /** 名声：众人对一个人的看法，与任何两人之间的关系无关。 */
  fame(person: Person, amount: number): void {
    person.renown = clamp(person.renown + amount, -1000, 1000);
  }

  /** 名声可以抵一部分信任：好名声让陌生人更愿意相信，坏名声则相反。 */
  trusted(by: number, person: Person): boolean {
    return this.relation(by, person.id).trust + person.renown >= 1000;
  }

  /** 经历对性格的影响；每轴每年累计不超过 ±600。 */
  shape(person: Person, change: Partial<Record<Axis, number>>): void {
    for (const axis of AXES) {
      const wanted = change[axis] ?? 0;
      if (wanted === 0) continue;
      const allowed = clamp(person.temperDrift[axis] + wanted, -600, 600) - person.temperDrift[axis];
      const next = clamp(person.temper[axis] + allowed, 0, 10000);
      person.temperDrift[axis] += allowed;
      person.temper[axis] = next;
    }
  }

  strain(person: Person, amount: number): void {
    person.stress = clamp(person.stress + amount, 0, 1000);
  }

  remember(person: Person, event: GameEvent, salience: number): void {
    person.memories.push({ event: event.id, month: event.month, salience });
    if (person.memories.length > 32) {
      let weakest = 0;
      person.memories.forEach((memory, index) => {
        if (memory.salience < person.memories[weakest].salience) weakest = index;
      });
      person.memories.splice(weakest, 1);
    }
  }

  /** 伤害不会直接致死；致死只由寿命、疾病与战斗终结负责。 */
  hurt(person: Person, amount: number): void {
    person.vitality = Math.max(1, person.vitality - amount);
  }

  nationOf(settlement: string) {
    return this.w.nations.find((nation) => nation.members.includes(settlement));
  }

  knows(id: string): boolean {
    return this.w.knowledge.some((item) => item.id === id && item.status === 'known');
  }

  /** 每人每月一次的动作门闩。 */
  acted(key: string): boolean {
    return this.w.acted[key] === this.w.month;
  }

  markActed(key: string): void {
    this.w.acted[key] = this.w.month;
  }
}
