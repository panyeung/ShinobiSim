import type { DeathCause, Person } from '../types';
import { ageOf, type Sim } from '../sim';
import { childrenOf, partnerOf } from './family';
import { releaseCaptive } from './health';
import { endPact } from './pacts';
import { closeRealm } from './realms';
import { cancelContract, failContract, peopleIn } from './contracts';
import { bequeath, occasion } from './life';
import { passStory } from './story';
import { handOver } from './legacy';

/** 继承顺序：后代 → 其他血亲 → 监护子女 → 弟子；同层先比亲缘距离，再比年长，再比编号。 */
export function heirsOf(sim: Sim, id: number): Person[] {
  const people = sim.w.people;
  const alive = (person: Person): boolean => person.died === null && person.id !== id;
  const walk = (next: (person: Person) => number[]): Map<number, number> => {
    const distance = new Map<number, number>([[id, 0]]);
    let layer = [id];
    for (let depth = 1; layer.length > 0; depth += 1) {
      const following: number[] = [];
      for (const current of layer) for (const other of next(people[current])) {
        if (distance.has(other)) continue;
        distance.set(other, depth);
        following.push(other);
      }
      layer = following;
    }
    distance.delete(id);
    return distance;
  };
  const children = new Map<number, number[]>();
  for (const person of people) for (const parent of person.parents) children.set(parent, [...(children.get(parent) ?? []), person.id]);
  const down = walk((person) => children.get(person.id) ?? []);
  const blood = walk((person) => [...person.parents, ...(children.get(person.id) ?? [])]);
  const tiers: Map<number, number>[] = [
    down,
    new Map([...blood].filter(([other]) => !down.has(other))),
    new Map(people.filter((person) => person.guardians.includes(id)).map((person) => [person.id, 1])),
    new Map(sim.w.mentors.filter((link) => link.startsWith(`${id}>`)).map((link) => [Number(link.split('>')[1]), 1])),
  ];
  const result: Person[] = [];
  for (const tier of tiers) {
    const ranked = [...tier].map(([other, distance]) => ({ person: people[other], distance })).filter(({ person }) => alive(person) && !result.includes(person));
    ranked.sort((a, b) => a.distance - b.distance || a.person.born - b.person.born || a.person.id - b.person.id);
    result.push(...ranked.map(({ person }) => person));
  }
  return result;
}

export function takeControl(sim: Sim, person: Person | null, reason: 'death' | 'retire'): void {
  const previous = sim.w.player.id;
  if (reason === 'retire' && previous !== null && !sim.w.player.former.includes(previous)) sim.w.player.former.push(previous);
  sim.w.player.id = person?.id ?? null;
  sim.w.pending = [];
  if (person !== null) person.willing = false;
  sim.emit('control_changed', [previous, person?.id].filter((id): id is number => id !== undefined && id !== null), { reason, observer: person === null }, 3);
  handOver(sim, previous, person);
  passStory(sim, person);
}

/** 一批死亡的全部后果。批内先全部标记，再清理，因此继承人不会是同批死者。 */
export function resolveDeaths(sim: Sim, batch: readonly { person: Person; cause: DeathCause }[]): void {
  if (batch.length === 0) return;
  const { w } = sim;
  const people = batch.filter(({ person }) => person.died === null).sort((a, b) => a.person.id - b.person.id);
  for (const { person, cause } of people) {
    person.died = w.month;
    person.cause = cause;
    sim.deaths.push(person.id);
  }
  for (const { person, cause } of people) {
    const event = sim.emit('death', [person.id], { cause, age: ageOf(w, person) }, sim.isPlayer(person) || w.clans.some((clan) => clan.leader === person.id) ? 3 : 2);
    const heirs = heirsOf(sim, person.id);
    const partner = partnerOf(sim, person.id);
    const close = new Set<number>([...person.parents, ...childrenOf(sim, person.id).map((child) => child.id), ...(partner === null ? [] : [partner])]);
    for (const id of close) {
      const relative = sim.person(id);
      if (relative.died !== null) continue;
      sim.strain(relative, 300);
      sim.shape(relative, { caution: 200, empathy: 100 });
      sim.remember(relative, event, 10000);
      occasion(sim, 'bereaved', relative, person);
    }
    // 活动中断：师徒任一方去世，另一方停课。
    const activity = person.activity;
    if (activity !== null && (activity.kind === 'teach' || activity.kind === 'learn')) {
      const other = sim.person(activity.kind === 'teach' ? activity.student : activity.teacher);
      if (other.activity !== null && (other.activity.kind === 'teach' || other.activity.kind === 'learn')) other.activity = null;
      sim.relate(other.id, person.id, { trust: -100 });
    }
    for (const contract of [...w.contracts]) if (contract.taker === person.id) failContract(sim, contract, 'taker_died');
    for (const contract of [...w.contracts]) if (peopleIn(contract.goal).includes(person.id)) cancelContract(sim, contract, 'target_died');
    for (const captive of sim.living) if (captive.captive?.by === person.id) releaseCaptive(sim, captive, 'captor_died');
    w.delegations = w.delegations.filter((item) => item.from !== person.id && item.to !== person.id);
    for (const office of w.offices) if (office.holder === person.id) office.holder = null;
    for (const clan of w.clans) if (clan.leader === person.id) clan.leader = null;
    for (const nation of w.nations) if (nation.ruler === person.id) nation.ruler = null;
    for (const institution of w.institutions) institution.roles = institution.roles.map((holder) => (holder === person.id ? null : holder));
    for (const item of w.knowledge) item.carriers = item.carriers.filter((id) => id !== person.id);
    // 超自然：狩猎目标 → 契约 → 觉醒 → 灵界 → 文物。
    for (const creature of w.creatures) if (creature.target === person.id) {
      creature.goal = 'wander';
      creature.target = null;
    }
    for (const pact of w.pacts.filter((item) => item.partner === person.id)) endPact(sim, pact, 'partner_died');
    for (const awakening of w.awakenings) if (awakening.person === person.id && awakening.active) {
      awakening.active = false;
      sim.emit('awakening_ended', [person.id], { path: awakening.path, reason: 'deceased' }, 2);
    }
    for (const realm of w.realms) if (realm.visitor === person.id) closeRealm(sim, realm, 'visitor_died');
    // 受控角色指定过继承人、对方还在世，就由对方接手。
    const heir = (sim.isPlayer(person) ? heirs.find((item) => item.id === w.player.heir) : undefined) ?? heirs[0] ?? null;
    if (w.player.heir === person.id) w.player.heir = null;
    for (const artifact of w.artifacts) {
      if (artifact.status !== 'intact' || artifact.holder.kind !== 'person' || artifact.holder.id !== person.id) continue;
      const held = heir === null ? 0 : w.artifacts.filter((item) => item.status === 'intact' && item.holder.kind === 'person' && item.holder.id === heir.id).length;
      const from = artifact.holder;
      if (heir !== null && !heir.loc.startsWith('e') && held < 3) {
        artifact.holder = { kind: 'person', id: heir.id };
        artifact.provenance.push({ month: w.month, kind: 'inherited', from, to: artifact.holder });
        sim.emit('artifact_moved', [person.id, heir.id], { artifact: artifact.id, reason: 'inherited' }, 2);
      } else {
        artifact.holder = { kind: 'none' };
        artifact.status = 'lost';
        artifact.provenance.push({ month: w.month, kind: 'lost', from, to: artifact.holder });
        sim.emit('artifact_moved', [person.id], { artifact: artifact.id, reason: 'lost' }, 3);
      }
    }
    // 钱归伴侣，其次继承人，再次所在地的定居点；总量不变。
    if (person.coins > 0) {
      const living = partner === null ? null : sim.person(partner);
      if (living !== null && living.died === null) living.coins += person.coins;
      else if (heir !== null) heir.coins += person.coins;
      else (sim.mainSettlement(person.loc) ?? w.settlements[0]).stock.coins += person.coins;
      person.coins = 0;
    }
    for (const couple of [...w.couples]) {
      if (couple.a !== person.id && couple.b !== person.id) continue;
      const other = sim.person(couple.a === person.id ? couple.b : couple.a);
      if (other.died !== null || couple.due === null) w.couples.splice(w.couples.indexOf(couple), 1);
    }
    // 玩家扮演的人，生前认得谁要留着：风物志靠它数往来过的人，不能一换代就忘了。
    if (!sim.isPlayer(person) && !w.player.former.includes(person.id)) for (const key of Object.keys(w.relations)) if (key.startsWith(`${person.id}>`)) delete w.relations[key];
    w.ruleStates = w.ruleStates.filter((item) => item.subject !== String(person.id));
    w.pending = w.pending.filter((item) => item.person !== person.id);
    w.crossroads = w.crossroads.filter((item) => item.person !== person.id);
    bequeath(sim, person, heir);
    Object.assign(person, {
      vitality: 0, energy: 0, injuries: [], captive: null, conditions: [], beliefs: [], memories: [], traits: [], activity: null, goal: null, stress: 0, stressHigh: 0,
    });
    if (sim.isPlayer(person)) takeControl(sim, heir, 'death');
  }
}
