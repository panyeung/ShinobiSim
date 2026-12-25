import { SKILLS, type Axis, type Person, type Skill } from '../types';
import { findPath, idle, rankOf, relationOf, type Sim } from '../sim';
import { clamp } from '../util';
import { conditionOf, treatmentOptions } from './health';
import { contractOf } from './contracts';
import { nextStep, startWork } from './jobs';
import { startTeaching, startTraining, startTravel, teachProblem, TRAIN_ENERGY } from './activity';
import { beliefOf } from './beliefs';

const THRIFT = 6;

type Choice =
  | { kind: 'train'; skill: Skill; score: number }
  | { kind: 'travel' | 'seek'; to: string; score: number }
  | { kind: 'rest'; score: number }
  | { kind: 'teach'; student: number; skill: Skill; score: number };

/** 性格修正：每轴以 5000 为中性，合计限制在 ±1500。 */
function leaning(person: Person, weights: Partial<Record<Axis, number>>): number {
  let total = 0;
  for (const [axis, weight] of Object.entries(weights) as [Axis, number][]) total += Math.floor(((person.temper[axis] - 5000) * weight) / 5000);
  return clamp(total, -1500, 1500);
}

/** 每人天生偏向某类技能，避免所有人练成一样；由属性与身份决定，不额外随机。 */
function talent(person: Person, skill: Skill): number {
  switch (skill) {
    case 'ninjutsu': return Math.floor((person.attr.foc + person.attr.agi) / 8);
    case 'taijutsu': return Math.floor((person.attr.str + person.attr.agi) / 8);
    case 'genjutsu': return Math.floor((person.attr.foc * 2) / 8);
    case 'medicine': return Math.floor((person.temper.empathy + person.attr.foc) / 9);
    case 'craft': return Math.floor((person.temper.caution + person.attr.str) / 9);
    case 'administration': return Math.floor((person.temper.loyalty + person.temper.ambition) / 9);
    case 'scholarship': return Math.floor((person.temper.curiosity + person.attr.foc) / 9);
  }
}

export function choices(sim: Sim, person: Person): Choice[] {
  const { w, c } = sim;
  const list: Choice[] = [];
  const policy = sim.isPlayer(person) ? w.player.assist : null;
  if (person.energy >= TRAIN_ENERGY) {
    for (const skill of SKILLS) {
      if (policy !== null && policy.focus !== null && policy.focus !== skill) continue;
      const target = c.rules.skillTarget * (1 + Math.floor(person.skills[skill] / c.rules.skillTarget));
      const need = Math.floor((10000 * (target - person.skills[skill])) / target);
      const starving = Math.min(120, w.month - person.lastTrained[skill]);
      const role = w.institutions.some((item) => item.roles.includes(person.id) && c.careers.some((career) => career.id === c.get('blueprints', item.blueprint).career && career.skills.includes(skill))) ? 1500 : 0;
      const bias = person.goal === skill ? 600 : 0;
      list.push({ kind: 'train', skill, score: Math.floor(need / 5) + 2500 + talent(person, skill) + starving * 10 + role + bias + leaning(person, { curiosity: 800, ambition: 700 }) });
    }
  }
  const need = 10 * Math.max(1000 - person.vitality, 1000 - person.energy, person.stress);
  if (need >= 4000) list.push({ kind: 'rest', score: Math.floor((need * 6) / 10) + leaning(person, { caution: 800, ambition: -700 }) });
  const ill = treatmentOptions(person)[0];
  if (ill !== undefined && (person.conditions.length > 0 || ill.severity >= 2) && (policy === null || (policy.seekTreatment && policy.allowTravel))) {
    // 求医依据的是自己相信的医师所在地，不是事实。
    const healer = person.beliefs.filter((belief) => belief.topic === 'location' && belief.value !== person.loc && rankOf(sim.person(Number(belief.subject)), 'healer') > 0 && beliefOf(person, 'alive', belief.subject)?.value !== 'no')
      .sort((a, b) => b.confidence - a.confidence || Number(a.subject) - Number(b.subject))[0];
    const local = sim.living.some((other) => other.loc === person.loc && rankOf(other, 'healer') > 0);
    if (healer !== undefined && !local) list.push({ kind: 'seek', to: healer.value, score: 3000 + 2000 * ill.severity + leaning(person, { caution: 1500 }) });
  }
  if (policy === null || policy.allowTravel) {
    const holds = w.offices.some((office) => office.holder === person.id) || w.institutions.some((item) => item.roles.includes(person.id));
    const home = person.clan === null ? null : sim.w.settlements.find((item) => item.id === c.clans.find((clan) => clan.id === person.clan)?.home)?.province ?? null;
    if (!holds && sim.age(person) >= 180) {
      // 每人只考虑一个去处：离家在外的倾向回家，其余由好奇心决定目的地。
      const others = c.provinces.filter((item) => item.id !== person.loc);
      const to = home !== null && person.loc !== home ? home : others[(person.id * 7 + Math.floor(w.month / 12)) % others.length].id;
      const months = findPath(c, person.loc, to)?.months ?? 99;
      const local = sim.living.filter((other) => other.loc === person.loc).length;
      list.push({ kind: 'travel', to, score: 2600 - 250 * months + Math.min(1500, local * 25) + (to === home ? 1200 : 0) + leaning(person, { curiosity: 800, caution: -700 }) + sim.int('decide', 1500) });
    }
  }
  if (policy === null || policy.focus === null) {
    const skill = SKILLS.reduce((a, b) => (person.skills[b] > person.skills[a] ? b : a));
    if (person.skills[skill] >= c.rules.teacherMinXp) {
      const student = sim.living.filter((other) => !sim.isPlayer(other) && relationOf(w, person.id, other.id).trust >= 1000 && teachProblem(sim, person, other, skill) === null && other.skills[skill] * 2 <= person.skills[skill])
        .sort((a, b) => relationOf(w, person.id, b.id).trust - relationOf(w, person.id, a.id).trust || a.id - b.id)[0];
      if (student !== undefined) list.push({ kind: 'teach', student: student.id, skill, score: 5000 + rankOf(person, 'teacher') * 400 + leaning(person, { empathy: 1000, loyalty: 500 }) });
    }
  }
  return list;
}

function apply(sim: Sim, person: Person, choice: Choice): void {
  switch (choice.kind) {
    case 'train':
      person.goal = choice.skill;
      // 手头宽裕又有志气的人肯花钱苦修。
      return startTraining(person, choice.skill, 3, person.coins >= THRIFT && person.energy >= 700 && person.temper.ambition >= 6000 && person.stress < 500);
    case 'travel':
    case 'seek':
      return startTravel(sim, person, choice.to);
    case 'rest':
      person.activity = { kind: 'rest', left: 1, total: 1 };
      return;
    case 'teach':
      return startTeaching(sim, person, sim.person(choice.student), choice.skill);
  }
}

/** NPC 与开启辅助的受控角色走同一个函数。 */
export function decisionsMonth(sim: Sim): void {
  const { w } = sim;
  for (const person of sim.living) {
    if (!idle(person) || sim.age(person) < 72) continue;
    const player = sim.isPlayer(person);
    if (player && !w.player.assist.enabled) continue;
    if (player && (person.vitality < w.player.assist.restBelow || person.energy < w.player.assist.restBelow)) {
      person.activity = { kind: 'rest', left: 1, total: 1 };
      continue;
    }
    const contract = player ? undefined : contractOf(sim, person.id);
    if (contract !== undefined) {
      const step = nextStep(sim, person, contract);
      if (step === 'work') {
        startWork(sim, person, contract);
        continue;
      }
      if (step !== null) {
        startTravel(sim, person, step, contract.id);
        continue;
      }
    }
    if (conditionOf(person, 'fever') !== undefined && person.vitality < 400) {
      person.activity = { kind: 'rest', left: 1, total: 1 };
      continue;
    }
    let pick: Choice | null = null;
    for (const choice of choices(sim, person)) if (pick === null || choice.score > pick.score) pick = choice;
    if (pick !== null) apply(sim, person, pick);
    else person.activity = { kind: 'rest', left: 1, total: 1 };
  }
}
