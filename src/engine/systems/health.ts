import type { Condition, ConditionKind, Injury, Person } from '../types';
import { effective, energyCap, inRealm, present, rankOf, vitalityCap, type Sim } from '../sim';
import { clamp } from '../util';

export const conditionOf = (person: Person, kind: ConditionKind): Condition | undefined => person.conditions.find((item) => item.kind === kind);

export function addInjury(person: Person, injury: Injury): void {
  const existing = person.injuries.find((item) => item.area === injury.area);
  if (existing === undefined) person.injuries.push(injury);
  else {
    existing.level = Math.max(existing.level, injury.level);
    existing.months = Math.max(existing.months, injury.months);
  }
}

export function releaseCaptive(sim: Sim, captive: Person, reason: string): void {
  if (captive.captive === null) return;
  const by = captive.captive.by;
  captive.captive = null;
  captive.freed = sim.w.month;
  sim.emit('captive_released', [captive.id, by], { reason }, 2);
}

export function escapeChance(captive: Person, captor: Person): number {
  return clamp(5000 + Math.floor((effective(captive, 'agi') - effective(captor, 'agi')) / 2) - 1000, 500, 9000);
}

export function tryEscape(sim: Sim, captive: Person): boolean {
  const captor = sim.person(captive.captive!.by);
  captive.escapeTried = sim.w.month;
  const chance = escapeChance(captive, captor);
  const success = sim.chance('escape', chance);
  if (success) {
    captive.captive = null;
    captive.freed = sim.w.month;
  }
  sim.emit(success ? 'escape_succeeded' : 'escape_failed', [captive.id, captor.id], { chance }, 2);
  return success;
}

/** 手头的事每月带来的压力；休养另外减压。 */
const TOIL = { train: 25, teach: 15, learn: 15, travel: 20, patrol: 40, task: 50, rest: 0 } as const;
const toil = (person: Person): number => (person.activity === null ? 0 : TOIL[person.activity.kind] + (person.activity.kind === 'train' && person.activity.intense ? 50 : 0));

/** 阶段一：压力消长、恢复与伤势愈合。压力每月自行消去十分之一，因此长久的处境决定它停在哪里。 */
export function recoverMonth(sim: Sim): void {
  for (const person of sim.living) {
    if (sim.w.month % 12 === 0) for (const axis of Object.keys(person.temperDrift) as (keyof Person['temperDrift'])[]) person.temperDrift[axis] = 0;
    sim.strain(person, toil(person) - Math.ceil(person.stress / 10));
    if (person.captive !== null) sim.strain(person, 150);
    const settlement = sim.mainSettlement(person.loc);
    const nation = settlement === undefined ? undefined : sim.nationOf(settlement.id);
    if (nation !== undefined && sim.w.wars.some((war) => war.aggressor === nation.id || war.defender === nation.id)) sim.strain(person, 50);
    person.vitality = Math.min(vitalityCap(person), person.vitality + 50);
    person.energy = Math.min(energyCap(person), person.energy + 100);
    if (person.injuries.length > 0) {
      for (const injury of person.injuries) injury.months -= 1;
      const healed = person.injuries.filter((injury) => injury.months <= 0).map((injury) => injury.area);
      person.injuries = person.injuries.filter((injury) => injury.months > 0);
      if (healed.length > 0) sim.emit('injury_healed', [person.id], { areas: healed });
    }
  }
}

function fall(sim: Sim, person: Person, kind: ConditionKind, severity: number, until: number): void {
  person.conditions.push({ kind, severity, since: sim.w.month, until, calm: 0 });
  sim.emit('illness', [person.id], { kind, severity }, sim.isPlayer(person) ? 3 : 1);
}

export function harmChannel(sim: Sim, person: Person): void {
  const existing = conditionOf(person, 'channel');
  if (existing === undefined) fall(sim, person, 'channel', 1, 0);
  else existing.severity = Math.min(3, existing.severity + 1);
  person.energy = Math.min(person.energy, energyCap(person));
}

/** 阶段二：病程、传播与新病例。 */
export function diseaseMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const person of sim.living) {
    const fever = conditionOf(person, 'fever');
    if (fever !== undefined && w.month >= fever.until) {
      person.conditions.splice(person.conditions.indexOf(fever), 1);
      person.immuneUntil = w.month + 60;
      sim.emit('illness_ended', [person.id], { kind: 'fever' });
    } else if (fever !== undefined) {
      sim.hurt(person, 40 * fever.severity);
      if (fever.severity >= 2) sim.strain(person, 50);
    }
    const frailty = conditionOf(person, 'frailty');
    if (frailty !== undefined && w.month >= frailty.until && frailty.severity < 3) {
      frailty.severity += 1;
      frailty.until = w.month + 24;
    }
    if (frailty === undefined && sim.age(person) >= 720 && sim.chance('disease', c.rules.frailtyBP)) fall(sim, person, 'frailty', 1, w.month + 24);
    const trauma = conditionOf(person, 'trauma');
    if (trauma !== undefined) {
      trauma.calm = person.stress < 300 ? trauma.calm + 1 : 0;
      if (trauma.calm >= 6) {
        person.conditions.splice(person.conditions.indexOf(trauma), 1);
        sim.emit('illness_ended', [person.id], { kind: 'trauma' }, sim.isPlayer(person) ? 2 : 1);
      }
    }
    person.stressHigh = person.stress >= 900 ? person.stressHigh + 1 : 0;
    if (person.stressHigh >= 3 && conditionOf(person, 'trauma') === undefined) fall(sim, person, 'trauma', 1, 0);
    person.vitality = Math.min(person.vitality, vitalityCap(person));
    person.energy = Math.min(person.energy, energyCap(person));
  }
  for (const province of c.provinces) {
    const here = sim.living.filter((person) => person.loc === province.id);
    const sick = here.filter((person) => conditionOf(person, 'fever') !== undefined).length;
    const open = here.filter((person) => conditionOf(person, 'fever') === undefined && person.immuneUntil <= w.month);
    const infect = (person: Person): void => {
      const roll = sim.int('disease', 10000);
      fall(sim, person, 'fever', roll < 6000 ? 1 : roll < 9000 ? 2 : 3, w.month + 3);
    };
    if (sick === 0) {
      const local = sim.local(province.id);
      const base = local.length === 0 ? Math.floor(c.rules.feverBP / 2) : local.every((item) => item.stock.food === 0) ? c.rules.feverBP * 3 : c.rules.feverBP;
      if (sim.chance('disease', base) && open.length > 0) {
        const person = sim.pick('disease', open);
        infect(person);
        sim.emit('outbreak', [person.id], { province: province.id }, 2);
      }
    } else {
      for (const person of open) if (sim.chance('disease', c.rules.spreadBP * Math.min(4, sick))) infect(person);
    }
  }
}

export function escapeMonth(sim: Sim): void {
  for (const person of sim.living) if (person.captive !== null && !sim.isPlayer(person) && person.escapeTried !== sim.w.month) tryEscape(sim, person);
}

export function mortalityRisk(sim: Sim, person: Person): { age: number; illness: number } {
  const rules = sim.c.rules;
  // 寿命倍率拉长或压缩年龄分界，倍率为一万分之一时与默认相同。
  const age = Math.floor((sim.age(person) * 10000) / sim.w.settings.lifespanBP);
  const byAge = age < 720 ? 0 : age < 840 ? rules.mortality60 : age < 960 ? rules.mortality70 : rules.mortality80;
  let illness = 0;
  if ((conditionOf(person, 'fever')?.severity ?? 0) >= 3 && (sim.age(person) >= 720 || person.vitality <= 200)) illness = 300;
  if ((conditionOf(person, 'frailty')?.severity ?? 0) >= 3) illness = Math.max(illness, 100);
  return { age: byAge, illness };
}

export type TreatTarget = ConditionKind | `injury:${Injury['area']}`;

export function treatmentOptions(person: Person): { target: TreatTarget; severity: number }[] {
  return [
    ...person.conditions.map((item) => ({ target: item.kind, severity: item.severity })),
    ...person.injuries.map((item) => ({ target: `injury:${item.area}` as const, severity: item.level })),
  ].sort((a, b) => b.severity - a.severity || (a.target < b.target ? -1 : 1));
}

const holdsSustaining = (sim: Sim, id: number): boolean =>
  sim.w.artifacts.some((item) => item.status === 'intact' && item.holder.kind === 'person' && item.holder.id === id && sim.c.get('artifacts', item.id).capability === 'sustaining');

export function treatmentProblem(sim: Sim, healer: Person, patient: Person, target: string): string | null {
  if (rankOf(healer, 'healer') === 0) return 'HEALER_REQUIRED';
  if (!present(healer) || healer.activity !== null) return 'CHARACTER_BUSY';
  if (patient.died !== null || inRealm(patient) || patient.loc !== healer.loc) return 'PATIENT_UNAVAILABLE';
  if (!treatmentOptions(patient).some((item) => item.target === target)) return 'TREATMENT_NOT_NEEDED';
  if (patient.treated === sim.w.month) return 'TREATMENT_ALREADY_DONE';
  if (healer.energy < 200) return 'INSUFFICIENT_ENERGY';
  if (!sim.local(healer.loc).some((item) => item.stock.materials >= 1)) return 'INSUFFICIENT_STOCK';
  if (target === 'channel' && rankOf(healer, 'healer') < 3 && !holdsSustaining(sim, healer.id)) return 'TREATMENT_REQUIREMENTS';
  return null;
}

export function treatmentChance(healer: Person, patient: Person, target: string): number {
  const severity = treatmentOptions(patient).find((item) => item.target === target)?.severity ?? 1;
  return clamp(4000 + 1500 * rankOf(healer, 'healer') + Math.min(1500, Math.floor(healer.skills.medicine / 2)) - 1000 * severity, 1000, 9500);
}

export function treat(sim: Sim, healer: Person, patient: Person, target: TreatTarget): boolean {
  const chance = treatmentChance(healer, patient, target);
  const supplies = sim.local(healer.loc).filter((item) => item.stock.materials >= 1).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  supplies.stock.materials -= 1;
  healer.energy -= 200;
  patient.treated = sim.w.month;
  const success = sim.chance('treatment', chance);
  if (!success) sim.hurt(patient, 20);
  else if (target.startsWith('injury:')) {
    const injury = patient.injuries.find((item) => `injury:${item.area}` === target)!;
    injury.months -= rankOf(healer, 'healer');
    patient.injuries = patient.injuries.filter((item) => item.months > 0);
  } else {
    const condition = conditionOf(patient, target as ConditionKind)!;
    if (condition.kind === 'frailty') condition.until = Math.max(condition.until, sim.w.month) + 12;
    else if (condition.kind === 'channel' && condition.severity > 1) condition.severity -= 1;
    else {
      patient.conditions.splice(patient.conditions.indexOf(condition), 1);
      if (condition.kind === 'fever') patient.immuneUntil = sim.w.month + 60;
    }
  }
  sim.addXp(healer, 'medicine', 20);
  if (healer.id !== patient.id) sim.relate(patient.id, healer.id, { trust: 100, obligation: 50 });
  sim.emit('treatment', [healer.id, patient.id], { target, success, chance }, sim.isPlayer(patient) || sim.isPlayer(healer) ? 2 : 1);
  return success;
}

export function healersMonth(sim: Sim): void {
  let done = 0;
  for (const healer of sim.living) {
    if (done >= 16) break;
    if (sim.isPlayer(healer) || rankOf(healer, 'healer') === 0) continue;
    const patients = sim.living.filter((person) => person.loc === healer.loc && person.treated !== sim.w.month && treatmentOptions(person).length > 0)
      .map((person) => ({ person, option: treatmentOptions(person).find((item) => treatmentProblem(sim, healer, person, item.target) === null) }))
      .filter((item) => item.option !== undefined)
      .sort((a, b) => b.option!.severity - a.option!.severity || a.person.vitality - b.person.vitality || a.person.id - b.person.id);
    if (patients.length === 0) continue;
    treat(sim, healer, patients[0].person, patients[0].option!.target);
    done += 1;
  }
}
