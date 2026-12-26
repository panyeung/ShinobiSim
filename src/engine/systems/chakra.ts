import type { TechniqueDef } from '../content';
import { trainingXp, type Sim } from '../sim';
import type { ChakraTrait, Person, Skill } from '../types';
import { clamp } from '../util';
import { CONTROL_NEED, gradeOf } from './grade';

/**
 * 查克拉量决定存得下多少、忍术与幻术打得多重；查克拉控制决定耗费多少、打得多准。
 * 两项各有遗传来的上限，当前值靠修习和实战长上去。
 */
export const CHAKRA_SKILLS: readonly Skill[] = ['ninjutsu', 'genjutsu'];
/** 出生时的当前值是上限的几成（万分比）。 */
export const BIRTH_SHARE = 4000;
/** 补值时，忍术与幻术经验合计达到这么多就算长满。 */
const FULL_XP = 2000;
/** 参战者两项当前值的典型水平：修正在这里为零。由模拟统计得出。 */
export const VOLUME_MID = 3400;
export const CONTROL_MID = 3700;
const DAMAGE_STEP = 100;
const DAMAGE_LIMIT = 20;
const HIT_STEP = 8;
const HIT_LIMIT = 400;
/** 控制不够时：耗费的倍率上限（万分比），每差多少扣一个万分点命中，最多扣多少。 */
const SHORT_COST_LIMIT = 17500;
const SHORT_HIT_STEP = 5;
const SHORT_HIT_LIMIT = 1000;
/** 每月修习的成长：[查克拉量, 查克拉控制]。 */
const GROWTH: Partial<Record<Skill, readonly [number, number]>> = { ninjutsu: [30, 10], genjutsu: [10, 30], medicine: [10, 30] };
const FIGHT_GROWTH = 20;

export const geneCap = (person: Person, trait: ChakraTrait): number => Math.floor((person.genes[trait][0] + person.genes[trait][1]) / 2);
export const chakraMax = (person: Person): number => 100 + Math.floor(person.volume / 17);
export const usesChakra = (technique: TechniqueDef): boolean => CHAKRA_SKILLS.includes(technique.skill);
/** 控制离这一招的级别还差多少；够了，或不用查克拉的招式，是零。 */
export const controlShort = (person: Person, technique: TechniqueDef): number =>
  usesChakra(technique) ? Math.max(0, CONTROL_NEED[gradeOf(technique)] - person.control) : 0;
/**
 * 一招实际要花的查克拉或能量。控制不够时更费，加成后最多是原值的 1.75 倍，
 * 而且加成不会把一招抬到超过此人的查克拉上限，蓄满了总使得出来。
 */
export function techniqueCost(person: Person, technique: TechniqueDef): number {
  if (!usesChakra(technique)) return technique.energy;
  const rate = 15000 - person.control;
  const base = Math.floor((technique.energy * rate) / 10000);
  const short = controlShort(person, technique);
  if (short === 0) return base;
  const raised = Math.floor((technique.energy * Math.min(SHORT_COST_LIMIT, Math.floor((rate * (10000 + short)) / 10000))) / 10000);
  return Math.max(base, Math.min(raised, chakraMax(person)));
}
export const affordable = (person: Person, technique: TechniqueDef): boolean => techniqueCost(person, technique) <= (usesChakra(technique) ? person.chakra : person.energy);
export function spend(person: Person, technique: TechniqueDef): void {
  if (usesChakra(technique)) person.chakra -= techniqueCost(person, technique);
  else person.energy -= technique.energy;
}
export const damageBonus = (person: Person, technique: TechniqueDef): number =>
  usesChakra(technique) ? clamp(Math.trunc((person.volume - VOLUME_MID) / DAMAGE_STEP), -DAMAGE_LIMIT, DAMAGE_LIMIT) : 0;
const steadiness = (person: Person): number => clamp(Math.trunc((person.control - CONTROL_MID) / HIT_STEP), -HIT_LIMIT, HIT_LIMIT);
/** 命中修正（万分比）。控制不够这一级时再扣，合起来仍不低于下限。 */
export const hitBonus = (person: Person, technique: TechniqueDef): number =>
  usesChakra(technique) ? Math.max(-HIT_LIMIT, steadiness(person) - Math.min(SHORT_HIT_LIMIT, Math.floor(controlShort(person, technique) / SHORT_HIT_STEP))) : 0;
/** 只因控制不够而少掉的命中。 */
export const shortHit = (person: Person, technique: TechniqueDef): number => (usesChakra(technique) ? steadiness(person) - hitBonus(person, technique) : 0);

export function recoverChakra(person: Person): void {
  person.chakra = Math.min(chakraMax(person), person.chakra + Math.ceil(chakraMax(person) / 4));
}

function grow(person: Person, volume: number, control: number): void {
  person.volume = Math.max(person.volume, Math.min(geneCap(person, 'volume'), person.volume + volume));
  person.control = Math.max(person.control, Math.min(geneCap(person, 'control'), person.control + control));
}

/** 一个月的修习或听课。快慢随年龄与资质，苦修只多长查克拉量。 */
export function trainChakra(sim: Sim, person: Person, skill: Skill, intense: boolean): void {
  const growth = GROWTH[skill];
  if (growth === undefined) return;
  const pace = trainingXp(sim.c, person, sim.age(person));
  const scaled = (base: number): number => Math.floor((base * pace) / sim.c.rules.trainingXp);
  grow(person, scaled(growth[0] * (intense ? 2 : 1)), scaled(growth[1]));
}

export const fightChakra = (person: Person): void => grow(person, FIGHT_GROWTH, FIGHT_GROWTH);

/** 给已经长大的人按忍术、幻术经验定当前值，查克拉蓄满。开局、迁入、自定角色与旧存档用。 */
export function settleChakra(person: Person): void {
  const share = BIRTH_SHARE + Math.floor(((10000 - BIRTH_SHARE) * Math.min(FULL_XP, person.skills.ninjutsu + person.skills.genjutsu)) / FULL_XP);
  person.volume = Math.floor((geneCap(person, 'volume') * share) / 10000);
  person.control = Math.floor((geneCap(person, 'control') * share) / 10000);
  person.chakra = chakraMax(person);
}
