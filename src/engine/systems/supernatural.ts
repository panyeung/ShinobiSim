import { COMBAT_SKILLS, type Artifact, type Creature, type HolderRef, type Person, type Ruin } from '../types';
import { idle, masteryBP, present, vitalityCap, type Sim } from '../sim';
import type { PathAsk, PathDef } from '../content';
import { clamp, sum } from '../util';
import { pactProblem, pactsMonth, rememberCreature } from './pacts';
import { enterProblem, enterRealm, realmsMonth } from './realms';

export const MAX_EXPLORATIONS = 6;

export const heldBy = (sim: Sim, person: number): Artifact[] =>
  sim.w.artifacts.filter((item) => item.status === 'intact' && item.holder.kind === 'person' && item.holder.id === person);

export function grantArtifact(sim: Sim, id: string, person: Person, kind: 'recorded' | 'granted' | 'gifted', from: HolderRef, origin: 'ruin' | 'realm' | 'given'): void {
  const holder: HolderRef = { kind: 'person', id: person.id };
  sim.w.artifacts.push({ id, status: 'intact', holder, provenance: [{ month: sim.w.month, kind, from, to: holder }] });
  sim.remember(person, sim.emit('artifact_found', [person.id], { artifact: id, origin }, 3), 10000);
}

/** 觉醒之力鼎盛几个月，再过同样久就消失。 */
export const primeOf = (path: PathDef): number => path.prime ?? 60;

/** 超自然加成（万分比）：觉醒、文物与守约的契约之和，硬上限 2800。 */
export function power(sim: Sim, person: Person): number {
  const awakening = sim.w.awakenings.find((item) => item.person === person.id && item.active);
  const path = awakening === undefined ? undefined : sim.c.get('paths', awakening.path);
  const awake = path !== undefined && awakening!.wear < primeOf(path);
  const total = (awake ? path.grants === undefined ? 600 : path.grants.power ?? 0 : 0) + sum(heldBy(sim, person.id).map((item) => sim.c.get('artifacts', item.id).band))
    + sum(sim.w.pacts.filter((item) => item.partner === person.id && item.breaches === 0).map((item) => sim.c.get('pacts', item.kind).power ?? 400));
  return Math.min(awake ? 2800 : 2200, total);
}

// ---------- 遗迹 ----------

export function wardOf(sim: Sim, ruin: Ruin): number {
  const guarded = sim.w.creatures.some((item) => item.alive && item.province === ruin.province && (item.goal === 'guard' || item.goal === 'hoard'));
  return Math.min(9000, sim.c.get('ruins', ruin.id).ward + (guarded ? sim.c.rules.creatureGuardBP : 0));
}

const relicAvailable = (sim: Sim, ruin: Ruin): boolean => ruin.relic !== null && !sim.w.artifacts.some((item) => item.id === ruin.relic);

/** 各结果的概率，单位万分比。界面直接展示，避免暗箱。 */
export function explorationOdds(sim: Sim, ruin: Ruin, bold: boolean): { success: number; open: number; wound: number } {
  const low = 10000 - wardOf(sim, ruin);
  const success = bold ? Math.min(9500, low + 500) : low;
  const edge = bold ? Math.min(9900, low + 1500) : low + 1000;
  return { success, open: edge - success, wound: 10000 - edge };
}

export function exploreProblem(sim: Sim, person: Person, ruin: Ruin): string | null {
  if (!idle(person)) return 'CHARACTER_BUSY';
  if (person.loc !== ruin.province) return 'NOT_HERE';
  if (ruin.status === 'collapsed') return 'RUIN_COLLAPSED';
  if (ruin.explorations >= MAX_EXPLORATIONS) return 'RUIN_EXPLORATION_LIMIT';
  if (ruin.lastExplored === sim.w.month || sim.acted(`explore:${person.id}`)) return 'ALREADY_ACTED';
  if (person.energy < 200) return 'INSUFFICIENT_ENERGY';
  if (heldBy(sim, person.id).length >= 3 && (relicAvailable(sim, ruin) || (ruin.broken && ruin.held !== null))) return 'ARTIFACT_HOLDER_CAP';
  return null;
}

export function explore(sim: Sim, person: Person, ruin: Ruin, bold: boolean): void {
  const { w } = sim;
  const odds = explorationOdds(sim, ruin, bold);
  const roll = sim.int('ruin', 10000);
  person.energy -= 200;
  ruin.explorations += 1;
  ruin.lastExplored = w.month;
  ruin.erosion = 0;
  sim.markActed(`explore:${person.id}`);
  let outcome: 'loot' | 'open' | 'recover' | 'lore' | 'wound' = 'wound';
  if (roll < odds.success) outcome = relicAvailable(sim, ruin) ? 'loot' : !ruin.broken ? 'open' : ruin.held !== null ? 'recover' : 'lore';
  else if (roll < odds.success + odds.open) outcome = ruin.broken ? 'lore' : 'open';
  sim.emit('ruin_explored', [person.id], { ruin: ruin.id, outcome }, 2);
  if (outcome === 'loot') {
    grantArtifact(sim, ruin.relic!, person, 'recorded', { kind: 'ruin', id: ruin.id }, 'ruin');
    ruin.relic = null;
  } else if (outcome === 'open') {
    ruin.broken = true;
    ruin.status = 'open';
    const realm = w.realms.find((item) => item.id === sim.c.get('ruins', ruin.id).realm)!;
    realm.open = true;
    sim.emit('ruin_opened', [person.id], { ruin: ruin.id, realm: realm.id }, 3);
    sim.fame(person, 40);
  } else if (outcome === 'recover') {
    const artifact = w.artifacts.find((item) => item.id === ruin.held)!;
    const from = artifact.holder;
    artifact.holder = { kind: 'person', id: person.id };
    artifact.provenance.push({ month: w.month, kind: 'recovered', from, to: artifact.holder });
    ruin.held = null;
    sim.remember(person, sim.emit('artifact_moved', [person.id], { artifact: artifact.id, reason: 'recovered' }, 3), 10000);
  } else if (outcome === 'lore') sim.addXp(person, 'scholarship', 30);
  else {
    sim.hurt(person, 250);
    sim.strain(person, 100);
  }
  if (ruin.broken && ruin.relic === null && ruin.held === null && ruin.explorations >= MAX_EXPLORATIONS) ruin.status = 'depleted';
}

function ruinsMonth(sim: Sim): void {
  for (const ruin of sim.w.ruins) {
    if (ruin.status !== 'open') continue;
    ruin.erosion += 1;
    if (ruin.erosion < 120) continue;
    ruin.status = 'collapsed';
    ruin.relic = null;
    sim.emit('ruin_collapsed', [], { ruin: ruin.id }, 3);
    const artifact = sim.w.artifacts.find((item) => item.id === ruin.held);
    ruin.held = null;
    if (artifact === undefined) continue;
    const from = artifact.holder;
    artifact.status = 'destroyed';
    artifact.holder = { kind: 'none' };
    artifact.provenance.push({ month: sim.w.month, kind: 'destroyed', from, to: artifact.holder });
    sim.emit('artifact_destroyed', [], { artifact: artifact.id }, 3);
  }
}

// ---------- 生物 ----------

/** 被人从异兽跟前救下的人怎样看待对方。 */
const GRATITUDE = { trust: 1000, affection: 600, obligation: 800 } as const;

/** 赶走或杀死它的把握（万分比）：身体、最好的一门武艺与超自然加成，对上它的威势。 */
export const confrontChance = (sim: Sim, person: Person, creature: Creature): number =>
  clamp(5000 + Math.floor((power(sim, person) + Math.floor((person.attr.str + person.attr.agi + person.attr.foc) / 6)
    + masteryBP(Math.max(...COMBAT_SKILLS.map((skill) => person.skills[skill]))) - 2500 - sim.c.get('creatures', creature.id).might) / 2), 1000, 9000);

/** 它正在追的人；原先追的人走开了，就换一个在场的成年人。 */
function preyOf(sim: Sim, creature: Creature): Person | undefined {
  const near = (person: Person): boolean => present(person) && person.loc === creature.province;
  const target = creature.target === null ? undefined : sim.person(creature.target);
  return target !== undefined && near(target) ? target : sim.living.find((person) => near(person) && sim.age(person) >= 192);
}

export function confrontProblem(sim: Sim, person: Person, creature: Creature): string | null {
  if (!idle(person) || sim.age(person) < 192) return 'CHARACTER_BUSY';
  if (!creature.alive) return 'CREATURE_DEAD';
  if (creature.province !== person.loc) return 'NOT_HERE';
  if (person.vitality < 300) return 'TOO_WEAK';
  if (sim.acted(`confront:${person.id}`)) return 'ALREADY_ACTED';
  if (sim.w.pacts.some((item) => item.partner === person.id && item.patron === creature.id)) return 'PACT_PARTNER';
  return null;
}

export function confront(sim: Sim, person: Person, creature: Creature, slay: boolean): void {
  const success = sim.chance('creature', confrontChance(sim, person, creature));
  // 它正在追人：出手的人护住了旁人。
  const hunting = creature.goal === 'hunt';
  const prey = hunting ? preyOf(sim, creature) : undefined;
  const saved = success && prey !== undefined && prey.id !== person.id ? prey : null;
  sim.markActed(`confront:${person.id}`);
  creature.target = null;
  creature.goal = 'wander';
  creature.goalUntil = sim.w.month + 3;
  creature.huntCooldown = sim.w.month + 3;
  if (success && slay) {
    creature.alive = false;
    sim.remember(person, sim.emit('creature_slain', [person.id], { creature: creature.id }, 3), 10000);
    sim.fame(person, 120);
    if (saved !== null) sim.relate(saved.id, person.id, GRATITUDE);
    return;
  }
  rememberCreature(sim, creature, success ? 'driven_off' : 'attacked', person.id);
  if (!success) {
    sim.hurt(person, 300);
    sim.strain(person, 100);
    creature.goal = 'hunt';
    creature.target = person.id;
    // 下个月才追来，不在同一个月里连伤两次。
    creature.huntCooldown = sim.w.month + 1;
  }
  if (success && hunting) sim.fame(person, 20);
  if (saved !== null) {
    sim.relate(saved.id, person.id, GRATITUDE);
    sim.remember(saved, sim.emit('creature_encounter', [person.id, saved.id], { creature: creature.id, outcome: 'driven_off' }, 2), 7500);
    return;
  }
  sim.emit('creature_encounter', [person.id], { creature: creature.id, outcome: success ? 'driven_off' : 'mauled' }, 2);
}

/** 世上活着的异兽少于这个数时，旁人只赶不杀。它们死了不会再生，要留给后来的人。 */
export const CREATURES_KEPT = 4;
const bound = (sim: Sim, creature: Creature): boolean => sim.w.pacts.some((item) => item.patron === creature.id);
const wounded = (creature: Creature, person: Person): boolean => creature.memory.some((item) => item.kind === 'attacked' && item.person === person.id);

/** 旁人是否愿意对付这只异兽：自己被它伤过，或者它正在追人而自己看不下去。没有把握的不去。 */
export function braves(sim: Sim, person: Person, creature: Creature): boolean {
  if (sim.isPlayer(person) || sim.age(person) < 216 || person.vitality < 800 || confrontProblem(sim, person, creature) !== null) return false;
  const { caution, empathy, loyalty } = person.temper;
  const grudge = wounded(creature, person) && caution < 6500 && !bound(sim, creature);
  const protects = creature.goal === 'hunt' && caution < 6000 && Math.max(empathy, loyalty) >= 5000;
  return (grudge || protects) && confrontChance(sim, person, creature) >= 5000;
}

/** 旁人对付异兽：每月全世界至多一次。与人有约的异兽，追人时才有人拦，没有人去寻仇，也不会杀它。 */
export function npcConfront(sim: Sim, prehistory: boolean): void {
  const roaming = sim.w.creatures.filter((item) => item.alive);
  for (const creature of roaming) {
    const able = sim.living.filter((person) => braves(sim, person, creature));
    if (able.length === 0) continue;
    const person = able.reduce((a, b) => (confrontChance(sim, b, creature) > confrontChance(sim, a, creature) ? b : a));
    // 正在追人时，多半有人出面；只是记仇的，要等到哪天想起来。
    if (!sim.chance('hunters', creature.goal === 'hunt' ? 7000 : 300)) continue;
    const slay = !prehistory && roaming.length >= CREATURES_KEPT && wounded(creature, person) && !bound(sim, creature) && person.temper.empathy < 5000;
    confront(sim, person, creature, slay);
    return;
  }
}

function willing(sim: Sim, creature: Creature): boolean {
  return sim.w.offices.some((office) => {
    if (office.holder === null) return false;
    const person = sim.person(office.holder);
    const before = creature.goal;
    creature.goal = 'seek_pact';
    const ok = pactProblem(sim, person, 'beast_bond', creature.id, office.settlement) === null;
    creature.goal = before;
    return ok;
  });
}

function creaturesMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const creature of w.creatures) {
    if (!creature.alive) continue;
    if (creature.goal === 'hunt' && w.month >= creature.huntCooldown) {
      const prey = preyOf(sim, creature);
      if (prey !== undefined) {
        const mauled = sim.chance('creature', c.rules.maulBP);
        rememberCreature(sim, creature, mauled ? 'attacked' : 'sighted', prey.id);
        if (mauled) {
          sim.hurt(prey, 300);
          sim.strain(prey, 100);
          sim.emit('creature_encounter', [prey.id], { creature: creature.id, outcome: 'mauled' }, 2);
        }
      }
      creature.goal = 'wander';
      creature.target = null;
      creature.huntCooldown = w.month + 3;
      creature.goalUntil = w.month + 3;
      continue;
    }
    if (creature.goalUntil > w.month) continue;
    creature.target = null;
    const provinces = c.get('creatures', creature.id).provinces;
    // 有遗迹需要看守时一半时间守着，其余时间游荡、寻契或狩猎。
    const ruin = w.ruins.find((item) => item.province === creature.province && item.status !== 'collapsed' && item.status !== 'depleted');
    const roll = sim.int('creature', 4);
    if (willing(sim, creature)) creature.goal = 'seek_pact';
    else if (roll < 2 && ruin !== undefined) creature.goal = ruin.held === null ? 'hoard' : 'guard';
    else if (roll === 2 && w.month >= creature.huntCooldown) creature.goal = 'hunt';
    else {
      creature.goal = 'wander';
      creature.province = provinces[sim.int('creature', provinces.length)];
    }
    creature.goalUntil = w.month + 3;
  }
}

// ---------- 觉醒 ----------

/** 新添的路要的一样东西，这个人有没有。 */
function has(sim: Sim, person: Person, ask: PathAsk): boolean {
  if ('holds' in ask) return heldBy(sim, person.id).some((item) => sim.c.get('artifacts', item.id).capability === ask.holds);
  if ('artifact' in ask) return heldBy(sim, person.id).some((item) => item.id === ask.artifact);
  if ('pact' in ask) return sim.w.pacts.some((item) => item.partner === person.id && item.kind === ask.pact);
  if ('knowledge' in ask) return sim.w.knowledge.some((item) => item.id === ask.knowledge && item.status === 'known' && item.carriers.includes(person.id));
  if ('technique' in ask) return person.techniques.includes(ask.technique);
  if ('bloodline' in ask) return person.bloodline === ask.bloodline;
  if ('realm' in ask) return person.loc === ask.realm;
  return person.skills[ask.skill.skill] >= ask.skill.xp;
}
/** 这个人能不能走上这条路。界面也用它提示还缺什么。 */
export const lacking = (sim: Sim, person: Person, path: PathDef): PathAsk[] => (path.asks ?? []).filter((ask) => !has(sim, person, ask));

function meets(sim: Sim, person: Person, { needs, asks }: PathDef): boolean {
  if (asks !== undefined) return asks.every((ask) => has(sim, person, ask));
  if (needs === 'insight') return heldBy(sim, person.id).some((item) => sim.c.get('artifacts', item.id).capability === 'insight');
  if (needs === 'beast_bond') return sim.w.pacts.some((item) => item.partner === person.id && item.kind === 'beast_bond');
  return sim.w.knowledge.some((item) => item.id === 'k12' && item.status === 'known' && item.carriers.includes(person.id));
}

export function awakeningsMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const item of w.awakenings) {
    if (!item.active) continue;
    item.wear += 1;
    const path = c.paths.find((entry) => entry.id === item.path)!;
    const prime = primeOf(path);
    if (path.grants !== undefined && item.wear < prime) {
      const { vigor = 0, calm = 0, learn } = path.grants;
      const person = sim.person(item.person);
      if (vigor > 0) person.vitality = Math.max(person.vitality, Math.min(vitalityCap(person), person.vitality + vigor));
      if (calm > 0) sim.strain(person, -calm);
      if (learn !== undefined) sim.addXp(person, learn.skill, learn.xp);
    }
    if (item.wear === prime) sim.emit('awakening_weakened', [item.person], { path: item.path }, 2);
    if (item.wear >= prime * 2) {
      item.active = false;
      sim.emit('awakening_ended', [item.person], { path: item.path, reason: 'aged' }, 2);
    }
  }
  // 每条路一世只容两人，每月至多一人觉醒。新添的路用自己的随机流，排在自带的后面。
  const free = c.paths.filter((item) => w.awakenings.filter((entry) => entry.path === item.id).length < 2);
  for (const stream of ['awakening', 'ways']) if (awaken(sim, free.filter((item) => (item.asks === undefined) === (stream === 'awakening')), stream)) return;
}
function awaken(sim: Sim, paths: readonly PathDef[], stream: string): boolean {
  const { w, c } = sim;
  if (paths.length === 0) return false;
  for (const person of sim.living) {
    if (w.awakenings.some((item) => item.person === person.id)) continue;
    const path = paths.find((item) => meets(sim, person, item));
    if (path === undefined || !sim.chance(stream, c.rules.awakenBP)) continue;
    w.awakenings.push({ person: person.id, path: path.id, achieved: w.month, wear: 0, active: true });
    sim.remember(person, sim.emit('awakening', [person.id], { path: path.id }, 3), 10000);
    return true;
  }
  return false;
}

/** NPC 探索：好奇且身体健康的成年人偶尔会去看看，每月全世界至多一次。 */
export function npcExplore(sim: Sim): void {
  for (const ruin of sim.w.ruins) {
    const person = sim.living.filter((item) => !sim.isPlayer(item) && sim.age(item) >= 192 && item.vitality >= 800 && item.temper.curiosity >= 6500 && exploreProblem(sim, item, ruin) === null)
      .sort((a, b) => b.temper.curiosity - a.temper.curiosity || a.id - b.id)[0];
    if (person === undefined || !sim.chance('ruin', 150)) continue;
    explore(sim, person, ruin, person.temper.caution < 4000);
    return;
  }
  for (const realm of sim.w.realms) {
    const person = sim.living.find((item) => !sim.isPlayer(item) && sim.age(item) >= 216 && item.vitality >= 900 && item.temper.curiosity >= 7500 && item.temper.caution <= 5000 && enterProblem(sim, item, realm) === null);
    if (person === undefined || !sim.chance('realm', 200)) continue;
    enterRealm(sim, person, realm);
    return;
  }
}

export function supernaturalMonth(sim: Sim): void {
  ruinsMonth(sim);
  creaturesMonth(sim);
  pactsMonth(sim);
  realmsMonth(sim);
  awakeningsMonth(sim);
}
