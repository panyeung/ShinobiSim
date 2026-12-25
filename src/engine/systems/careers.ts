import type { CareerId, Institution, Person } from '../types';
import { CAREERS, SKILLS } from '../types';
import { present, rankOf, type Sim } from '../sim';

export const RANK_XP = [0, 100, 300, 800];
export const RANK_MONTHS = [0, 0, 12, 24];
export const RANK_TAUGHT = [0, 0, 2, 5];

export function careerXp(sim: Sim, person: Person, career: CareerId): number {
  const skills = career === 'teacher' ? SKILLS : sim.c.careers.find((item) => item.id === career)!.skills;
  return Math.max(...skills.map((skill) => person.skills[skill]));
}

export function issuerFor(sim: Sim, person: Person, career: CareerId): Institution | undefined {
  const blueprint = sim.c.careers.find((item) => item.id === career)!.blueprint;
  return sim.w.institutions.filter((item) => item.blueprint === blueprint && item.status === 'active' && item.roles.some((holder) => holder !== null)
    && sim.settlement(item.settlement).province === person.loc)[0];
}

/** 满 12 岁才能领资格，与接合约的年纪一致。 */
const CAREER_AGE = 144;

export function qualifyProblem(sim: Sim, person: Person, career: CareerId): string | null {
  if (!present(person)) return 'CHARACTER_UNAVAILABLE';
  if (sim.age(person) < CAREER_AGE) return 'TOO_YOUNG_TO_QUALIFY';
  const rank = rankOf(person, career);
  if (rank >= 3) return 'QUALIFICATION_MAX';
  if (rank === 0 && person.careers.length >= 3) return 'CAREER_LIMIT';
  const next = rank + 1;
  const held = person.careers.find((item) => item.career === career);
  if (careerXp(sim, person, career) < RANK_XP[next]
    || (held !== undefined && sim.w.month - held.since < RANK_MONTHS[next])
    || (career === 'teacher' && person.taught < RANK_TAUGHT[next])) return 'QUALIFICATION_REQUIREMENTS';
  return issuerFor(sim, person, career) === undefined ? 'ISSUER_NOT_FOUND' : null;
}

export function qualify(sim: Sim, person: Person, career: CareerId): void {
  const issuer = issuerFor(sim, person, career)!;
  const held = person.careers.find((item) => item.career === career);
  if (held === undefined) person.careers.push({ career, rank: 1, since: sim.w.month, issuer: issuer.id });
  else Object.assign(held, { rank: held.rank + 1, since: sim.w.month, issuer: issuer.id });
  sim.emit('qualified', [person.id], { career, rank: rankOf(person, career), settlement: issuer.settlement }, sim.isPlayer(person) ? 2 : 1);
}

export function careersMonth(sim: Sim): void {
  let issued = 0;
  for (const person of sim.living) {
    const player = sim.isPlayer(person);
    if (player && !(sim.w.player.assist.enabled && sim.w.player.assist.requestQualifications)) continue;
    if (issued >= 4) return;
    const career = CAREERS.find((item) => qualifyProblem(sim, person, item) === null);
    if (career === undefined) continue;
    qualify(sim, person, career);
    issued += 1;
  }
}
