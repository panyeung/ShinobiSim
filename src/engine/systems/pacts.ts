import type { Creature, Pact, Person } from '../types';
import { present, type Sim } from '../sim';
import { giveMonth, wants } from './gives';

const DEPTH = 8;
export function rememberCreature(sim: Sim, creature: Creature, kind: Creature['memory'][number]['kind'], person: number | null): void {
  creature.memory.push({ month: sim.w.month, kind, person });
  if (creature.memory.length > DEPTH) creature.memory.shift();
}

export function patronProvince(sim: Sim, kind: string, patron: string): string | null {
  const { w, c } = sim;
  const def = c.get('pacts', kind);
  if (def.with !== undefined && def.with !== patron) return null;
  switch (def.patron) {
    case 'creature': return w.creatures.find((item) => item.id === patron && item.alive)?.province ?? null;
    case 'ruin': return w.ruins.find((item) => item.id === patron && item.broken && item.status !== 'collapsed')?.province ?? null;
    case 'realm': {
      const realm = w.realms.find((item) => item.id === patron && item.open);
      return realm === undefined ? null : w.ruins.find((item) => item.id === c.get('realms', realm.id).ruin)!.province;
    }
  }
}

export function pactProblem(sim: Sim, person: Person, kind: string, patron: string, settlement: string): string | null {
  const { w, c } = sim;
  if (!w.vows.includes(kind)) return 'PACT_PATRON_UNAVAILABLE';
  const def = c.get('pacts', kind);
  if (!present(person)) return 'CHARACTER_UNAVAILABLE';
  if (w.pacts.some((item) => item.partner === person.id)) return 'PACT_LIMIT';
  const province = patronProvince(sim, kind, patron);
  if (province === null || province !== person.loc) return 'PACT_PATRON_UNAVAILABLE';
  if (def.patron === 'creature' && w.creatures.find((item) => item.id === patron)!.goal !== 'seek_pact') return 'CREATURE_NOT_WILLING';
  if (w.pacts.length >= 8 || w.pacts.filter((item) => item.patron === patron).length >= 2) return 'PACT_CAP';
  if (!sim.can(person, 'spend', settlement)) return 'NO_AUTHORITY';
  if (sim.settlement(settlement).stock[def.resource] < def.tithe) return 'INSUFFICIENT_STOCK';
  return null;
}

export function makePact(sim: Sim, person: Person, kind: string, patron: string, settlement: string): void {
  const def = sim.c.get('pacts', kind);
  sim.w.pacts.push({ id: sim.nextId('t'), kind, patron, partner: person.id, settlement, started: sim.w.month, until: sim.w.month + def.term, breaches: 0 });
  const creature = sim.w.creatures.find((item) => item.id === patron);
  if (creature !== undefined) {
    rememberCreature(sim, creature, 'pacted', person.id);
    creature.goal = 'wander';
    creature.goalUntil = sim.w.month + 3;
  }
  sim.remember(person, sim.emit('pact_made', [person.id], { kind, patron }, 2), 7500);
}

export function endPact(sim: Sim, pact: Pact, reason: string): void {
  sim.w.pacts.splice(sim.w.pacts.indexOf(pact), 1);
  const creature = sim.w.creatures.find((item) => item.id === pact.patron);
  if (creature !== undefined && reason === 'broken') rememberCreature(sim, creature, 'broken', pact.partner);
  sim.emit('pact_ended', [pact.partner], { kind: pact.kind, patron: pact.patron, reason }, 2);
}

/** 主事立一份新添的契约：当地用得着它的回报，又供得起半年。用自己的随机流，不改变自带那几种的次序。 */
function pledge(sim: Sim): boolean {
  const { w, c } = sim;
  for (const def of c.pacts) {
    if (def.power === undefined) continue;
    const patrons = def.patron === 'creature' ? w.creatures : def.patron === 'ruin' ? w.ruins : w.realms;
    for (const { holder, settlement } of w.offices) {
      if (holder === null) continue;
      const person = sim.person(holder);
      const place = sim.settlement(settlement);
      if (sim.isPlayer(person) || place.stock[def.resource] < def.tithe * 6 || (def.patron === 'realm' && person.temper.caution > 6000)) continue;
      const patron = patrons.find((item) => pactProblem(sim, person, def.id, item.id, settlement) === null);
      if (patron === undefined || (def.gives !== undefined && !wants(sim, place, def.gives)) || !sim.chance('pledges', c.rules.npcPactBP * 2)) continue;
      makePact(sim, person, def.id, patron.id, settlement);
      return true;
    }
  }
  return false;
}

export function pactsMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const pact of [...w.pacts]) {
    const def = c.get('pacts', pact.kind);
    if (w.month >= pact.until) {
      endPact(sim, pact, 'fulfilled');
      continue;
    }
    if (patronProvince(sim, pact.kind, pact.patron) === null) {
      endPact(sim, pact, 'patron_gone');
      continue;
    }
    const { stock } = sim.settlement(pact.settlement);
    if (stock[def.resource] >= def.tithe) {
      stock[def.resource] -= def.tithe;
      if (def.gives !== undefined && pact.breaches === 0) giveMonth(sim, sim.settlement(pact.settlement), [def.gives]);
    }
    else {
      pact.breaches += 1;
      sim.emit('pact_breached', [pact.partner], { kind: pact.kind, patron: pact.patron, breaches: pact.breaches }, 2);
      if (pact.breaches >= 3) endPact(sim, pact, 'broken');
    }
  }
  // NPC 每月全世界至多缔结一份。
  if (pledge(sim)) return;
  for (const person of sim.living) {
    if (sim.isPlayer(person)) continue;
    const office = w.offices.find((item) => item.holder === person.id);
    if (office === undefined) continue;
    for (const def of c.pacts) {
      if (def.power !== undefined) continue;
      const patrons = def.patron === 'creature' ? w.creatures : def.patron === 'ruin' ? w.ruins : w.realms;
      const patron = patrons.find((item) => pactProblem(sim, person, def.id, item.id, office.settlement) === null);
      if (patron === undefined) continue;
      if (sim.settlement(office.settlement).stock[def.resource] < def.tithe * 6) continue;
      // 谨慎的人不愿与灵界做交易。
      if (def.id === 'forbidden_bargain' && person.temper.caution > 3000) continue;
      if (sim.chance('pact', c.rules.npcPactBP)) {
        makePact(sim, person, def.id, patron.id, office.settlement);
        return;
      }
      break;
    }
  }
}
