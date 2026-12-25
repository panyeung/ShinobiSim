import type { Belief, Person, Topic } from '../types';
import { TOPICS } from '../types';
import { present, type Sim } from '../sim';
import { byText } from '../util';
import { partnerOf } from './family';
import { warOf } from './civics';

export const MAX_BELIEFS = 16;
const RUIN_ORDER = ['sealed', 'open', 'depleted', 'collapsed'];
const keyOf = (belief: Pick<Belief, 'topic' | 'subject'>): string => `${belief.topic}|${belief.subject}`;

export const beliefOf = (person: Person, topic: Topic, subject: string): Belief | undefined => person.beliefs.find((item) => item.topic === topic && item.subject === subject);

/** 写入一条信念；冲突时保留信心更高者，同信心取较新者。目击总是覆盖。 */
export function learn(person: Person, belief: Belief): boolean {
  const index = person.beliefs.findIndex((item) => keyOf(item) === keyOf(belief));
  if (index >= 0) {
    const old = person.beliefs[index];
    if (belief.source !== 'witness' && (old.confidence > belief.confidence || (old.confidence === belief.confidence && old.learned >= belief.learned))) return false;
    person.beliefs[index] = belief;
    return true;
  }
  person.beliefs.push(belief);
  if (person.beliefs.length > MAX_BELIEFS) {
    let drop = 0;
    person.beliefs.forEach((item, i) => {
      const worst = person.beliefs[drop];
      if (item.confidence < worst.confidence || (item.confidence === worst.confidence && (item.learned < worst.learned || (item.learned === worst.learned && keyOf(item) < keyOf(worst))))) drop = i;
    });
    person.beliefs.splice(drop, 1);
  }
  return true;
}

function distort(sim: Sim, belief: Belief): string {
  if (belief.topic === 'office') return belief.value;
  if (belief.topic === 'location') {
    const ids = sim.c.provinces.map((item) => item.id);
    return ids[(ids.indexOf(belief.value) + 1) % ids.length];
  }
  if (belief.topic === 'ruin') return RUIN_ORDER[(RUIN_ORDER.indexOf(belief.value) + 1) % RUIN_ORDER.length];
  return belief.value === 'yes' ? 'no' : 'yes';
}

/** 角色在意的人：双亲、子女、伴侣、师徒、家族首领、救治过自己的医师。 */
export function concerns(sim: Sim, person: Person, children: Map<number, number[]>, bonds: Map<number, number[]>): number[] {
  const result: number[] = [...person.parents, ...(children.get(person.id) ?? []), ...(bonds.get(person.id) ?? [])];
  const partner = partnerOf(sim, person.id);
  if (partner !== null) result.push(partner);
  const leader = sim.w.clans.find((clan) => clan.id === person.clan)?.leader;
  if (leader !== null && leader !== undefined) result.push(leader);
  return [...new Set(result)].filter((id) => id !== person.id);
}

export function beliefsMonth(sim: Sim): void {
  const { w } = sim;
  const living = sim.living;
  // 只为在世者整理：世界越久，逝者和旧日的师徒越多，不必每月都重排一遍。
  const children = new Map<number, number[]>(living.map((person) => [person.id, []]));
  const bonds = new Map<number, number[]>(living.map((person) => [person.id, []]));
  for (const person of w.people) {
    for (const parent of person.parents) children.get(parent)?.push(person.id);
    for (const parent of person.guardians) children.get(parent)?.push(person.id);
  }
  for (const link of w.mentors) {
    const split = link.indexOf('>');
    const teacher = Number(link.slice(0, split));
    const student = Number(link.slice(split + 1));
    bonds.get(teacher)?.push(student);
    bonds.get(student)?.push(teacher);
  }
  const died = new Set(sim.deaths);
  for (const person of living) {
    // 衰减。
    person.beliefs = person.beliefs.filter((belief) => {
      if (w.month - belief.learned >= 12) belief.confidence -= 200;
      return belief.confidence >= 1000;
    });
    if (!present(person)) continue;
    const see = (topic: Topic, subject: string, value: string): void => void learn(person, { topic, subject, value, confidence: 10000, source: 'witness', learned: w.month });
    let seen = 0;
    for (const id of concerns(sim, person, children, bonds)) {
      const other = sim.person(id);
      if (died.has(id) && other.loc === person.loc) see('alive', String(id), 'no');
      if (seen >= 6 || !present(other) || other.loc !== person.loc) continue;
      seen += 1;
      see('location', String(id), other.loc);
    }
    for (const office of w.offices) if (sim.settlement(office.settlement).province === person.loc) see('office', office.settlement, office.holder === null ? '' : String(office.holder));
    for (const ruin of w.ruins) if (ruin.province === person.loc) see('ruin', ruin.id, ruin.status);
    const home = sim.mainSettlement(person.loc);
    const nation = home === undefined ? undefined : sim.nationOf(home.id);
    if (nation !== undefined) see('war', nation.id, warOf(sim, nation.id) === undefined ? 'no' : 'yes');
  }
  // 转述：读取本月开始传播前的快照，先后次序不影响他人。
  const before = new Map(living.map((person) => [person.id, person.beliefs.map((item) => ({ ...item }))]));
  for (const speaker of living) {
    if (!present(speaker)) continue;
    let listener: Person | null = null;
    let top = 1999;
    for (const other of living) {
      if (other.id === speaker.id || other.loc !== speaker.loc || !present(other)) continue;
      const trust = sim.relation(other.id, speaker.id).trust;
      if (trust > top) {
        top = trust;
        listener = other;
      }
    }
    if (listener === null) continue;
    const known = new Map(before.get(listener.id)!.map((item) => [keyOf(item), item.confidence]));
    const options = before.get(speaker.id)!.filter((item) => (known.get(keyOf(item)) ?? -1) < Math.floor((item.confidence * 8) / 10) && item.subject !== String(listener.id))
      .sort((a, b) => b.confidence - a.confidence || TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic) || byText(a.subject, b.subject));
    const belief = options[0];
    if (belief === undefined) continue;
    const confidence = Math.floor((belief.confidence * 8000) / 10000);
    if (confidence < 1000) continue;
    const value = sim.chance('rumor', 500) ? distort(sim, belief) : belief.value;
    const heard = learn(listener, { ...belief, value, confidence, source: speaker.id, learned: w.month });
    if (heard && sim.isPlayer(listener)) sim.emit('rumor', [listener.id, speaker.id], { topic: belief.topic, subject: belief.subject, value });
  }
}
