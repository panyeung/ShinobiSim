import type { Permission, Person } from '../types';
import { ADULT, present, type Sim } from '../sim';
import { heirsOf } from './death';

/** 在世、成年、未担任办公室。 */
const eligible = (sim: Sim, person: Person): boolean =>
  person.died === null && person.captive === null && sim.age(person) >= ADULT && !sim.w.offices.some((office) => office.holder === person.id);

export function politicsMonth(sim: Sim): void {
  const { w } = sim;
  w.delegations = w.delegations.filter((item) => item.until >= w.month && w.offices.some((office) => office.settlement === item.settlement && office.holder === item.from));
  // 家族首领：前任的继承人中仍在本族者；没有则族中最年长的成年人。
  for (const clan of w.clans) {
    if (clan.leader !== null) {
      clan.vacant = 0;
      continue;
    }
    const members = sim.living.filter((person) => person.clan === clan.id && sim.age(person) >= ADULT);
    const last = [...w.people].filter((person) => person.clan === clan.id && person.died === w.month).at(-1);
    const heir = last === undefined ? undefined : heirsOf(sim, last.id).find((person) => members.includes(person));
    const leader = heir ?? [...members].sort((a, b) => a.born - b.born || a.id - b.id)[0];
    if (leader === undefined) {
      clan.vacant += 1;
      continue;
    }
    clan.leader = leader.id;
    clan.vacant = 0;
    sim.emit('clan_leader', [leader.id], { clan: clan.id }, 2);
    // 新君即位时人心不稳，疆域越大越严重。
    for (const nation of w.nations) if (nation.clan === clan.id) nation.legitimacy = Math.max(0, nation.legitimacy - 2000 - 400 * nation.members.length);
  }
  // 办公室：先看统治家族，再看本地成年人，按行政、资历与名声选人。
  for (const office of w.offices) {
    if (office.holder !== null) continue;
    const settlement = sim.settlement(office.settlement);
    const clan = sim.nationOf(settlement.id)?.clan ?? null;
    const local = sim.living.filter((person) => eligible(sim, person) && present(person) && person.loc === settlement.province);
    const pool = local.length > 0 ? local : sim.living.filter((person) => eligible(sim, person) && present(person) && person.clan === clan);
    const score = (person: Person): number => person.skills.administration * 2 + (person.careers.some((item) => item.career === 'administrator') ? 500 : 0)
      + (person.clan === clan ? 100 : 0) + Math.min(400, Math.floor(sim.age(person) / 2)) + Math.floor(person.temper.ambition / 20) + Math.trunc(person.renown / 2);
    const [next, loser] = [...pool].sort((a, b) => score(b) - score(a) || a.id - b.id);
    if (next === undefined) continue;
    // 落选的有心人会记恨。
    if (loser !== undefined && loser.temper.ambition >= 5500) sim.relate(loser.id, next.id, { rivalry: 2500, trust: -500 });
    office.holder = next.id;
    sim.emit('office_filled', [next.id], { settlement: settlement.id }, 2);
  }
}

export function delegate(sim: Sim, from: Person, to: Person, settlement: string, permissions: Permission[], months: number): void {
  sim.w.delegations.push({ id: sim.nextId('d'), settlement, from: from.id, to: to.id, permissions: [...permissions].sort(), until: sim.w.month + months });
  sim.emit('delegated', [from.id, to.id], { settlement, permissions: [...permissions].sort() });
}
