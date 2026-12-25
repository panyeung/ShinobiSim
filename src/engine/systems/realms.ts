import type { Person, Realm } from '../types';
import { idle, type Sim } from '../sim';
import { harmChannel } from './health';
import { grantArtifact, heldBy } from './supernatural';

export const ENTRY_COST = 4;

export const gateProvince = (sim: Sim, realm: Realm): string => sim.w.ruins.find((item) => item.id === sim.c.get('realms', realm.id).ruin)!.province;

export function enterProblem(sim: Sim, person: Person, realm: Realm): string | null {
  if (!idle(person)) return 'CHARACTER_BUSY';
  if (!realm.open) return 'REALM_CLOSED';
  if (sim.w.realms.some((item) => item.visitor !== null)) return 'REALM_OCCUPIED';
  if (person.loc !== gateProvince(sim, realm)) return 'NOT_HERE';
  // 没有定居点的省份由行者自备材料，用钱向最近的定居点购买。
  const payer = sim.mainSettlement(person.loc);
  if (payer === undefined) return person.coins >= ENTRY_COST ? null : 'INSUFFICIENT_COINS';
  if (!sim.can(person, 'spend', payer.id) && person.coins < ENTRY_COST) return 'INSUFFICIENT_COINS';
  if (payer.stock.materials < ENTRY_COST) return 'INSUFFICIENT_STOCK';
  return null;
}

export function enterRealm(sim: Sim, person: Person, realm: Realm): void {
  const payer = sim.mainSettlement(person.loc);
  if (payer !== undefined) payer.stock.materials -= ENTRY_COST;
  if (payer === undefined || !sim.can(person, 'spend', payer.id)) {
    person.coins -= ENTRY_COST;
    (payer ?? sim.w.settlements[0]).stock.coins += ENTRY_COST;
  }
  Object.assign(realm, { visitor: person.id, inside: 0, trap: 0, passes: 0, fails: 0 });
  person.loc = realm.id;
  sim.remember(person, sim.emit('realm_entered', [person.id], { realm: realm.id }, 2), 7500);
}

export function closeRealm(sim: Sim, realm: Realm, reason: string): void {
  if (realm.visitor === null) return;
  const person = sim.person(realm.visitor);
  person.loc = gateProvince(sim, realm);
  Object.assign(realm, { visitor: null, inside: 0, trap: 0, passes: 0, fails: 0 });
  sim.emit('realm_left', [person.id], { realm: realm.id, reason }, 2);
}

export function realmsMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const realm of w.realms) {
    if (realm.visitor === null) continue;
    const person = sim.person(realm.visitor);
    realm.inside += 1;
    if (realm.trap > 0) realm.trap -= 1;
    else if (sim.chance('realm', c.rules.realmTrapBP)) {
      realm.trap = 1 + sim.int('realm', 2);
      harmChannel(sim, person);
      sim.emit('realm_trapped', [person.id], { realm: realm.id, months: realm.trap }, 2);
    } else {
      const passed = sim.chance('realm', c.rules.realmTrialBP);
      if (passed) realm.passes += 1;
      else realm.fails += 1;
      const relic = c.get('realms', realm.id).relic;
      const blessing = passed && realm.passes === 3 && relic !== null && !w.artifacts.some((item) => item.id === relic) && heldBy(sim, person.id).length < 3;
      sim.addXp(person, person.bloodline === null ? 'ninjutsu' : c.get('bloodlines', person.bloodline).skill, passed ? 60 : 20);
      sim.emit('realm_trial', [person.id], { realm: realm.id, passed, blessing }, 2);
      if (blessing) grantArtifact(sim, relic, person, 'granted', { kind: 'none' }, 'realm');
    }
    if (realm.fails >= 3) closeRealm(sim, realm, 'ejected');
    else if (realm.inside >= 12) closeRealm(sim, realm, 'timeout');
    // 受助或无人操控的访客会在得到馈赠或历练足够后自行离开。
    else if (!sim.isPlayer(person) && realm.trap === 0 && realm.passes >= 3) closeRealm(sim, realm, 'left');
  }
}
