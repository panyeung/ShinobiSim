import { recoverChakra, trainChakra } from './chakra';
import type { Activity, Person, Skill } from '../types';
import { COMBAT_SKILLS } from '../types';
import { edgeMonths, energyCap, findPath, idle, present, rankOf, trainingXp, vitalityCap, type Sim } from '../sim';
import { conditionOf } from './health';
import { contractOf } from './contracts';
import { finishWork, settle } from './jobs';

export const TRAIN_ENERGY = 110;
export const INTENSE_ENERGY = 200;

export function monthlyXp(sim: Sim, person: Person, skill: Skill, intense = false): number {
  let xp = trainingXp(sim.c, person, sim.age(person));
  if (person.bloodline !== null && sim.c.get('bloodlines', person.bloodline).skill === skill) xp = Math.floor((xp * 11) / 10);
  if ((COMBAT_SKILLS as readonly Skill[]).includes(skill)) xp = Math.floor((xp * (10 + rankOf(person, 'warrior'))) / 10);
  if (person.stress >= 700 || conditionOf(person, 'trauma') !== undefined) xp = Math.floor((xp * 3) / 4);
  if (intense) xp = Math.floor((xp * 3) / 2);
  return Math.max(1, xp);
}

export function startTraining(person: Person, skill: Skill, months: number, intense: boolean): void {
  person.activity = { kind: 'train', skill, left: months, total: months, intense };
}

export function startTravel(sim: Sim, person: Person, to: string, contract: string | null = null): void {
  const route = findPath(sim.c, person.loc, to)!;
  person.activity = { kind: 'travel', path: route.path, leg: 1, legLeft: edgeMonths(sim.c, route.path[0], route.path[1]), left: route.months, total: route.months, contract };
  if (sim.isPlayer(person)) sim.emit('travel_started', [person.id], { to, months: route.months });
}

export const teachingMonths = (sim: Sim, teacher: Person): number => Math.max(1, sim.c.rules.teachingMonths - 2 * rankOf(teacher, 'teacher'));

/** 空闲，或正在做可以随时放下的事（训练、休息）。 */
export const interruptible = (person: Person): boolean => idle(person) || (present(person) && (person.activity?.kind === 'train' || person.activity?.kind === 'rest'));

/** technique 是指名要传的一招：须自己会、对方没学过且经验够。指名时不要求自己的经验更高。 */
export function teachProblem(sim: Sim, teacher: Person, student: Person, skill: Skill, asked = false, technique?: string): string | null {
  const free = asked ? interruptible : idle;
  if (teacher.id === student.id) return 'CHARACTER_UNAVAILABLE';
  if (!free(teacher)) return 'CHARACTER_BUSY';
  if (!free(student) || student.loc !== teacher.loc || sim.age(student) < 72) return 'PARTNER_UNAVAILABLE';
  if (teacher.skills[skill] < sim.c.rules.teacherMinXp) return 'SKILL_TOO_LOW';
  if (technique !== undefined) return teachable(sim, teacher, student, skill, technique) ? null : 'TECHNIQUE_NOT_TEACHABLE';
  if (teacher.skills[skill] <= student.skills[skill]) return 'NOTHING_TO_TEACH';
  return null;
}

const teachable = (sim: Sim, teacher: Person, student: Person, skill: Skill, id: string): boolean =>
  teacher.techniques.includes(id) && !student.techniques.includes(id) && sim.c.techniques.some((item) => item.id === id && item.skill === skill && item.minXp <= student.skills[skill]);

export function startTeaching(sim: Sim, teacher: Person, student: Person, skill: Skill, technique?: string, total = teachingMonths(sim, teacher)): void {
  teacher.activity = { kind: 'teach', student: student.id, skill, left: total, total };
  student.activity = { kind: 'learn', teacher: teacher.id, skill, left: total, total, ...(technique === undefined ? {} : { technique }) };
  sim.emit('teaching_started', [teacher.id, student.id], { skill, months: total }, sim.isPlayer(teacher) || sim.isPlayer(student) ? 2 : 1);
}

function finishTeaching(sim: Sim, teacher: Person, student: Person, skill: Skill, technique?: string): void {
  const rules = sim.c.rules;
  teacher.taught += 1;
  sim.relate(student.id, teacher.id, { trust: rules.teachTrust, obligation: rules.teachObligation });
  sim.relate(teacher.id, student.id, { affection: rules.teachAffection });
  sim.shape(student, { curiosity: 100 });
  sim.shape(teacher, { empathy: 100 });
  const link = `${teacher.id}>${student.id}`;
  if (!sim.w.mentors.includes(link)) sim.w.mentors.push(link);
  // 师承是秘传技法离开家族的唯一途径。
  // 指名的那一招传不成时，仍照常传第一个传得了的。
  const secret = (technique !== undefined && teachable(sim, teacher, student, skill, technique) ? sim.c.techniques.find((item) => item.id === technique) : undefined)
    ?? sim.c.techniques.find((item) => teachable(sim, teacher, student, skill, item.id));
  if (secret !== undefined) {
    student.techniques.push(secret.id);
    sim.emit('technique_learned', [student.id, teacher.id], { technique: secret.id, from: teacher.id }, 2);
  }
  const event = sim.emit('teaching_finished', [teacher.id, student.id], { skill }, sim.isPlayer(teacher) || sim.isPlayer(student) ? 2 : 1);
  sim.remember(student, event, 5000);
  sim.remember(teacher, event, 2500);
}

function advanceTravel(sim: Sim, person: Person, activity: Extract<Activity, { kind: 'travel' }>): void {
  activity.left -= 1;
  activity.legLeft -= 1;
  if (activity.legLeft > 0) return;
  person.loc = activity.path[activity.leg];
  activity.leg += 1;
  if (activity.leg < activity.path.length) {
    activity.legLeft = edgeMonths(sim.c, activity.path[activity.leg - 1], activity.path[activity.leg]);
    return;
  }
  person.activity = null;
  if (sim.isPlayer(person)) sim.emit('arrived', [person.id], { province: person.loc }, 2);
  settle(sim, person);
}

export function activitiesMonth(sim: Sim): void {
  for (const person of sim.living) {
    const activity = person.activity;
    if (activity === null || activity.kind === 'teach') continue;
    if (person.captive !== null) {
      person.activity = null;
      continue;
    }
    if (activity.kind === 'travel') {
      advanceTravel(sim, person, activity);
      continue;
    }
    activity.left -= 1;
    const done = activity.left <= 0;
    if (activity.kind === 'rest') {
      person.vitality = Math.min(vitalityCap(person), person.vitality + 50);
      person.energy = Math.min(energyCap(person), person.energy + 100);
      recoverChakra(person);
      sim.strain(person, -100);
    } else if (activity.kind === 'train') {
      const cost = activity.intense ? INTENSE_ENERGY : TRAIN_ENERGY;
      const home = sim.mainSettlement(person.loc);
      if (person.energy < cost || (activity.intense && (person.coins < 1 || home === undefined))) {
        person.activity = null;
        if (sim.isPlayer(person)) sim.emit('training_stopped', [person.id], { reason: person.energy < cost ? 'energy' : 'coins' }, 2);
        continue;
      }
      person.energy -= cost;
      if (activity.intense) {
        person.coins -= 1;
        home!.stock.coins += 1;
      }
      sim.addXp(person, activity.skill, monthlyXp(sim, person, activity.skill, activity.intense));
      trainChakra(sim, person, activity.skill, activity.intense);
      person.lastTrained[activity.skill] = sim.w.month;
    } else if (activity.kind === 'learn') {
      const teacher = sim.person(activity.teacher);
      sim.addXp(person, activity.skill, Math.max(1, Math.floor((monthlyXp(sim, person, activity.skill) * sim.c.rules.teachingBP) / 10000)));
      trainChakra(sim, person, activity.skill, false);
      person.lastTrained[activity.skill] = sim.w.month;
      if (teacher.activity?.kind === 'teach') teacher.activity.left = activity.left;
      if (done) {
        teacher.activity = null;
        person.activity = null;
        finishTeaching(sim, teacher, person, activity.skill, activity.technique);
      }
    } else if (done) {
      const contract = contractOf(sim, person.id);
      person.activity = null;
      if (contract !== undefined && contract.id === activity.contract) finishWork(sim, person, contract);
    }
    if (done) {
      if (sim.isPlayer(person) && (activity.kind === 'train' || activity.kind === 'rest')) sim.emit('activity_done', [person.id], { kind: activity.kind, ...(activity.kind === 'train' ? { skill: activity.skill } : {}) });
      if (person.activity === activity) person.activity = null;
    }
  }
  for (const person of sim.living) if (person.activity === null && present(person)) settle(sim, person);
}
