import { COMBAT_SKILLS, type Contract, type ContractGoal, type Person, type Settlement } from '../types';
import { ADULT, combatXp, effective, findPath, idle, masteryBP, present, traveling, type Sim } from '../sim';
import { clamp } from '../util';
import { addInjury, releaseCaptive } from './health';
import { startTravel } from './activity';
import { abandonActivity, fighterProblem, resolveCombat } from './combat';
import { beliefOf } from './beliefs';
import { childrenOf, partnerOf } from './family';
import { warOf } from './civics';
import { errandOdds, errandOf, errandOffers, finishErrand, pickErrand } from './errands';
import { acceptProblem, cancelContract, completeContract, contractOf, createContract, failContract, labelOf, MAX_CONTRACTS, peopleIn } from './contracts';

const byId = (a: { id: string }, b: { id: string }): number => Number(a.id.slice(1)) - Number(b.id.slice(1));
const distance = (sim: Sim, a: string, b: string): number => findPath(sim.c, a, b)?.months ?? 99;
const strongest = (person: Person) => COMBAT_SKILLS.reduce((a, b) => (person.skills[b] > person.skills[a] ? b : a));
/** 名声到了这一步，就会有人出钱捉拿。 */
export const WANTED = -100;
/** 积怨到了这一步，乡里会请人调解。 */
export const FEUD = 2000;

/** 眼下要去的地方；寻人与追捕时，是最近一次听说此人的地方。 */
export function destination(sim: Sim, contract: Contract): string {
  const { goal } = contract;
  const home = sim.settlement(contract.issuer).province;
  switch (goal.kind) {
    case 'courier': case 'patrol': case 'errand': return goal.province;
    case 'deliver': case 'mediate': return home;
    case 'escort': return sim.settlement(goal.to).province;
    case 'search': return goal.found ? home : goal.seen;
    case 'capture': return goal.seen;
    case 'infiltrate': return goal.done ? home : sim.settlement(goal.settlement).province;
  }
}

export const patrolRisk = (person: Person): number => Math.max(200, 2000 - Math.floor(masteryBP(combatXp(person)) / 5));
/** 路上遇劫的可能：路越远越险。 */
export const ambushChance = (sim: Sim, contract: Contract & { goal: { kind: 'escort' } }): number =>
  Math.min(6000, 1500 + 800 * distance(sim, sim.settlement(contract.issuer).province, sim.settlement(contract.goal.to).province));
const repelChance = (person: Person): number => clamp(4000 + Math.floor(masteryBP(combatXp(person)) * 0.6), 500, 9500);
const mediateChance = (person: Person): number =>
  clamp(2500 + Math.floor(masteryBP(person.skills.administration) * 0.4) + Math.floor(person.temper.empathy / 5) + 5 * person.renown, 500, 9000);
const stealth = (person: Person): number =>
  clamp(3500 + Math.floor(masteryBP(person.skills.ninjutsu + person.skills.genjutsu) * 0.5) + Math.floor((effective(person, 'agi') - 4000) / 10), 500, 9000);

/** 按此人的本领，这件事顺利办成的把握；不靠运气的合约返回 null。 */
export function jobOdds(sim: Sim, person: Person, contract: Contract): number | null {
  switch (contract.goal.kind) {
    case 'escort': return 10000 - Math.floor((ambushChance(sim, contract as Contract & { goal: { kind: 'escort' } }) * (10000 - repelChance(person))) / 10000);
    case 'mediate': return mediateChance(person);
    case 'infiltrate': return stealth(person);
    case 'errand': return errandOdds(sim, person, contract.goal);
    default: return null;
  }
}

const together = (sim: Sim, goal: Extract<ContractGoal, { kind: 'mediate' }>, province: string): boolean =>
  [goal.a, goal.b].every((id) => present(sim.person(id)) && sim.person(id).loc === province);

/** 为履约做下一步：要赶路则返回目的省，要在当地办事则返回 'work'，眼下无事可做返回 null。 */
export function nextStep(sim: Sim, person: Person, contract: Contract): string | null {
  const { goal } = contract;
  if (goal.kind === 'deliver' && !goal.loaded) {
    const from = sim.settlement(goal.from).province;
    return person.loc === from ? null : from;
  }
  const to = destination(sim, contract);
  if (person.loc !== to) return to;
  if (goal.kind === 'patrol' || goal.kind === 'errand' || (goal.kind === 'infiltrate' && !goal.done)) return 'work';
  return goal.kind === 'mediate' && together(sim, goal, to) ? 'work' : null;
}

export function startWork(sim: Sim, person: Person, contract: Contract): void {
  const months = contract.goal.kind === 'errand' ? errandOf(sim, contract.goal).months : 1;
  person.activity = { kind: contract.goal.kind === 'patrol' ? 'patrol' : 'task', contract: contract.id, left: months, total: months };
}

export function accept(sim: Sim, person: Person, contract: Contract): void {
  contract.taker = person.id;
  sim.emit('contract_accepted', [person.id], { contract: contract.id, issuer: contract.issuer, ...labelOf(contract.goal) }, sim.isPlayer(person) ? 2 : 1);
  settle(sim, person);
}

function wound(sim: Sim, person: Person, amount: number): void {
  sim.hurt(person, amount);
  addInjury(person, { area: sim.pick('jobs', ['head', 'torso', 'arm', 'leg'] as const), level: 1, months: 2 });
  sim.strain(person, 100);
}

/** 人已到位时自动装货、交付、打听或回报，不额外耗时。 */
export function settle(sim: Sim, person: Person): void {
  const contract = contractOf(sim, person.id);
  if (contract === undefined || !present(person)) return;
  const { goal } = contract;
  const weight = sim.isPlayer(person) ? 2 : 1;
  if (goal.kind === 'deliver' && !goal.loaded) {
    const source = sim.settlement(goal.from);
    if (person.loc === source.province && source.stock[goal.resource] >= goal.quantity) {
      source.stock[goal.resource] -= goal.quantity;
      source.stock.coins += goal.price;
      contract.escrow -= goal.price;
      goal.price = 0;
      goal.loaded = true;
      sim.emit('contract_loaded', [person.id], { contract: contract.id, from: source.id, resource: goal.resource, quantity: goal.quantity });
    }
  }
  if ((goal.kind === 'search' && !goal.found) || goal.kind === 'capture') {
    const target = sim.person(goal.person);
    if (goal.kind === 'capture' && target.captive?.by === person.id) return handOver(sim, contract, target);
    const here = target.loc === person.loc && !traveling(target);
    if (goal.kind === 'search' && here) {
      goal.found = true;
      sim.emit('person_found', [person.id, target.id], { province: person.loc }, weight);
    } else if (here) goal.seen = person.loc;
    else if (person.loc === goal.seen && target.loc !== person.loc && target.loc.startsWith('p')) {
      // 扑了个空，但当地人知道此人往哪里去了。
      goal.seen = target.loc;
      sim.emit('lead_found', [person.id, target.id], { province: target.loc }, weight);
    }
  }
  if (person.loc !== destination(sim, contract)) return;
  if (goal.kind === 'courier' || (goal.kind === 'deliver' && goal.loaded)) completeContract(sim, contract);
  else if (goal.kind === 'escort') finishEscort(sim, person, contract as Contract & { goal: { kind: 'escort' } });
  else if (goal.kind === 'search' && goal.found) {
    const seeker = sim.person(goal.by);
    sim.relate(seeker.id, person.id, { trust: 1500, obligation: 1500 });
    sim.strain(seeker, -150);
    completeContract(sim, contract);
  } else if (goal.kind === 'infiltrate' && goal.done) {
    // 泄露出去的底细动摇了对方的威信。
    const nation = sim.nationOf(goal.settlement);
    if (nation !== undefined) nation.legitimacy = Math.max(0, nation.legitimacy - 200);
    completeContract(sim, contract);
  }
}

function finishEscort(sim: Sim, person: Person, contract: Contract & { goal: { kind: 'escort' } }): void {
  const weight = sim.isPlayer(person) ? 2 : 1;
  if (!sim.chance('jobs', ambushChance(sim, contract))) return completeContract(sim, contract);
  const held = sim.chance('jobs', repelChance(person));
  sim.emit('road_ambush', [person.id], { issuer: contract.issuer, to: contract.goal.to, repelled: held }, weight);
  sim.addXp(person, strongest(person), 30);
  if (held) {
    sim.fame(person, 10);
    completeContract(sim, contract);
    return;
  }
  wound(sim, person, 250);
  contract.goal.quantity = 0;
  failContract(sim, contract, 'robbed');
}

/** 捉到即交付：发布方派人押走，罚过之后放人，旧账算清一半。 */
function handOver(sim: Sim, contract: Contract, target: Person): void {
  const issuer = sim.settlement(contract.issuer);
  const taker = sim.person(contract.taker!);
  releaseCaptive(sim, target, 'sentenced');
  target.loc = issuer.province;
  const fine = Math.min(target.coins, 5);
  target.coins -= fine;
  issuer.stock.coins += fine;
  target.renown = Math.trunc(target.renown / 2);
  sim.emit('sentenced', [target.id, taker.id], { settlement: issuer.id }, 3);
  completeContract(sim, contract);
}

function finishPatrol(sim: Sim, person: Person, contract: Contract): void {
  if (sim.chance('patrol', patrolRisk(person))) {
    sim.hurt(person, 200);
    const area = sim.pick('patrol', ['head', 'torso', 'arm', 'leg'] as const);
    addInjury(person, { area, level: 1, months: 2 });
    sim.strain(person, 100);
    sim.emit('patrol_injury', [person.id], { area }, sim.isPlayer(person) ? 2 : 1);
  }
  sim.addXp(person, strongest(person), 40);
  completeContract(sim, contract);
}

/** 在当地办了一个月的事之后。 */
export function finishWork(sim: Sim, person: Person, contract: Contract): void {
  const { goal } = contract;
  const weight = sim.isPlayer(person) ? 2 : 1;
  if (goal.kind === 'patrol') return finishPatrol(sim, person, contract);
  if (goal.kind === 'errand') return finishErrand(sim, person, contract as Contract & { goal: { kind: 'errand' } });
  if (goal.kind === 'mediate') {
    if (!together(sim, goal, person.loc)) return;
    const done = sim.chance('jobs', mediateChance(person));
    sim.addXp(person, 'administration', 40);
    sim.emit('mediated', [person.id, goal.a, goal.b], { done }, weight);
    if (!done) return sim.strain(person, 80);
    for (const [from, to] of [[goal.a, goal.b], [goal.b, goal.a]]) {
      const { rivalry } = sim.relation(from, to);
      sim.relate(from, to, { rivalry: -Math.floor((Math.max(0, rivalry) * 3) / 4), trust: 500 });
      sim.relate(from, person.id, { trust: 500 });
    }
    completeContract(sim, contract);
  } else if (goal.kind === 'infiltrate' && !goal.done) {
    sim.addXp(person, person.skills.genjutsu > person.skills.ninjutsu ? 'genjutsu' : 'ninjutsu', 60);
    if (sim.chance('jobs', stealth(person))) {
      goal.done = true;
      sim.emit('infiltrated', [person.id], { settlement: goal.settlement, outcome: 'done' }, weight);
      return;
    }
    const holder = sim.w.offices.find((office) => office.settlement === goal.settlement)?.holder ?? null;
    const warden = holder === null || holder === person.id ? null : sim.person(holder);
    if (warden === null || !present(warden) || warden.loc !== person.loc) {
      // 没有主事坐镇，负伤逃了出来，还可以再试。
      wound(sim, person, 200);
      sim.emit('infiltrated', [person.id], { settlement: goal.settlement, outcome: 'hurt' }, weight);
      return;
    }
    sim.emit('infiltrated', [person.id, warden.id], { settlement: goal.settlement, outcome: 'caught' }, sim.isPlayer(person) ? 3 : 2);
    failContract(sim, contract, 'exposed');
    for (const held of sim.living) if (held.captive?.by === person.id) releaseCaptive(sim, held, 'captor_captured');
    abandonActivity(sim, person);
    person.captive = { by: warden.id, since: sim.w.month };
    sim.relate(warden.id, person.id, { rivalry: 1500, trust: -2000 });
    sim.emit('captured', [person.id, warden.id], {}, 3);
  }
}

/** 事情自己了结，或已经办不成时撤回。 */
function voided(sim: Sim, contract: Contract): string | null {
  const { goal } = contract;
  if (peopleIn(goal).some((id) => sim.isPlayer(sim.person(id)))) return 'withdrawn';
  if (goal.kind === 'search') {
    const [target, seeker] = [sim.person(goal.person), sim.person(goal.by)];
    return !goal.found && target.loc === seeker.loc && !traveling(target) && !traveling(seeker) ? 'reunited' : null;
  }
  if (goal.kind === 'capture') {
    const target = sim.person(goal.person);
    if (target.captive !== null && target.captive.by !== contract.taker) return 'target_held';
    return contract.taker === null && target.renown > WANTED ? 'withdrawn' : null;
  }
  if (goal.kind === 'mediate') {
    const home = sim.settlement(contract.issuer).province;
    if ([goal.a, goal.b].some((id) => sim.person(id).loc !== home)) return 'moved_on';
    return Math.max(sim.relation(goal.a, goal.b).rivalry, sim.relation(goal.b, goal.a).rivalry) < FEUD / 2 ? 'settled' : null;
  }
  if (goal.kind === 'infiltrate') return sim.nationOf(goal.settlement)?.id === sim.nationOf(contract.issuer)?.id ? 'withdrawn' : null;
  return null;
}

/** 一份可以发布的合约。reward 是市价；months 是平常给的期限，least 是最快要几个月。 */
export interface Posting { goal: ContractGoal; reward: number; months: number; least: number }

/** 当地实况引出的合约，此刻每一桩都列出来，合适的排在前面。 */
function specials(sim: Sim, settlement: Settlement): Posting[] {
  const { w } = sim;
  const home = settlement.province;
  const out: Posting[] = [];
  const busy = new Set(w.contracts.flatMap((item) => peopleIn(item.goal)));
  const free = (person: Person): boolean => person.died === null && !sim.isPlayer(person) && !busy.has(person.id);
  const roaming = (person: Person): boolean => person.loc.startsWith('p') && person.captive === null;
  const far = (province: string): number => distance(sim, home, province);

  // 护送：这里富余，别处短缺。
  for (const [resource, low, high, quantity] of [['food', 20, 100, 12], ['materials', 8, 60, 6]] as const) {
    if (settlement.stock[resource] < high) continue;
    for (const to of w.settlements.filter((item) => item.province !== home && item.stock[resource] < low && !w.contracts.some((contract) => contract.goal.kind === 'escort' && contract.goal.to === item.id))
      .sort((a, b) => far(a.province) - far(b.province) || a.stock[resource] - b.stock[resource] || (a.id < b.id ? -1 : 1))) {
      const months = far(to.province);
      out.push({ goal: { kind: 'escort', to: to.id, resource, quantity }, reward: 3 + Math.floor(months / 2), months: months + 5, least: months });
    }
  }
  const locals = sim.living.filter((person) => person.loc === home && present(person) && sim.age(person) >= ADULT && free(person));
  // 寻人：亲人不在身边，而且不知道在哪里。
  for (const seeker of locals) {
    const partner = partnerOf(sim, seeker.id);
    for (const other of [...seeker.parents, ...childrenOf(sim, seeker.id).map((child) => child.id), ...(partner === null ? [] : [partner])].map((id) => sim.person(id))) {
      if (!free(other) || !roaming(other) || other.loc === home || far(other.loc) > 4 || beliefOf(seeker, 'location', String(other.id)) !== undefined) continue;
      const months = far(other.loc);
      out.push({ goal: { kind: 'search', person: other.id, by: seeker.id, seen: other.loc, found: false }, reward: 3 + Math.floor(months / 2), months: 2 * months + 12, least: 2 * months });
    }
  }
  // 调解：同在本地的两个人积怨很深。
  for (const a of locals) for (const b of locals) {
    if (a.id < b.id && Math.max(sim.relation(a.id, b.id).rivalry, sim.relation(b.id, a.id).rivalry) >= FEUD) out.push({ goal: { kind: 'mediate', a: a.id, b: b.id }, reward: 3, months: 8, least: 1 });
  }
  // 追捕：声名狼藉而又没有权势护身的人。
  for (const person of sim.living.filter((other) => free(other) && roaming(other) && sim.age(other) >= ADULT && other.renown <= WANTED && far(other.loc) <= 3 && !w.offices.some((office) => office.holder === other.id))
    .sort((a, b) => a.renown - b.renown || a.id - b.id)) out.push({ goal: { kind: 'capture', person: person.id, seen: person.loc }, reward: 6, months: 2 * far(person.loc) + 12, least: Math.max(1, far(person.loc)) });
  // 潜入：交战时打探敌国，太平时偶尔打探邻国。
  const nation = sim.nationOf(settlement.id);
  const foe = nation === undefined ? null : foeOf(sim, nation.id);
  for (const item of nation === undefined ? [] : w.settlements) {
    const other = sim.nationOf(item.id);
    if (item.province === home || other === undefined || other.id === nation!.id || (foe !== null && other.id !== foe) || far(item.province) > 4) continue;
    const months = far(item.province);
    out.push({ goal: { kind: 'infiltrate', settlement: item.id, done: false }, reward: 5, months: 2 * months + 6, least: 2 * months + 1 });
  }
  return out;
}

const foeOf = (sim: Sim, nation: string): string | null => {
  const war = warOf(sim, nation);
  return war === undefined ? null : war.aggressor === nation ? war.defender : war.aggressor;
};

/** 定居点自己会发的特别合约，每种至多一件，由调用方抽取。 */
export function openings(sim: Sim, settlement: Settlement): Posting[] {
  const all = specials(sim, settlement);
  const of = (kind: ContractGoal['kind']): Posting[] => all.filter((item) => item.goal.kind === kind);
  const out = of('escort').slice(0, 1);
  const lost = of('search');
  if (lost.length > 0) out.push(sim.pick('contracts', lost));
  out.push(...of('mediate').slice(0, 1), ...of('capture').slice(0, 1));
  const spying = of('infiltrate');
  const nation = sim.nationOf(settlement.id);
  if (spying.length > 0 && (foeOf(sim, nation!.id) !== null || sim.int('contracts', 4) === 0)) out.push(sim.pick('contracts', spying));
  return out;
}

/** 主事此刻能发布的，差事在前。同一处地方同时只派一份潜入。 */
export function postings(sim: Sim, settlement: Settlement): Posting[] {
  const spied = new Set(sim.w.contracts.flatMap((item) => (item.goal.kind === 'infiltrate' ? [item.goal.settlement] : [])));
  return [...errandOffers(sim, settlement), ...specials(sim, settlement).filter(({ goal }) => goal.kind !== 'infiltrate' || !spied.has(goal.settlement))];
}

/** 认出是同一桩的编号；听说此人在哪里这类会变的不算在内。 */
export function postingKey(goal: ContractGoal): string {
  switch (goal.kind) {
    case 'errand': return `errand/${goal.errand}/${goal.province}`;
    case 'escort': return `escort/${goal.to}/${goal.resource}`;
    case 'search': return `search/${goal.person}/${goal.by}`;
    case 'mediate': return `mediate/${goal.a}/${goal.b}`;
    case 'capture': return `capture/${goal.person}`;
    case 'infiltrate': return `infiltrate/${goal.settlement}`;
    default: return goal.kind;
  }
}

export function contractsMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const contract of [...w.contracts].sort(byId)) {
    const reason = voided(sim, contract);
    if (reason !== null) cancelContract(sim, contract, reason);
    else if (contract.deadline >= w.month) continue;
    else if (contract.taker === null) cancelContract(sim, contract, 'expired');
    else failContract(sim, contract, 'late');
  }
  // 需求来自定居点的真实状况：缺粮缺料则收购，平时有信使与巡逻，出了事则另有差事。
  for (const settlement of w.settlements) {
    const mine = w.contracts.filter((item) => item.issuer === settlement.id);
    if (mine.length >= 4 || w.contracts.length >= MAX_CONTRACTS) continue;
    for (const [resource, low, high, quantity] of [['food', 12, 30, 12], ['materials', 3, 12, 6]] as const) {
      if (settlement.stock[resource] >= low || mine.some((item) => item.goal.kind === 'deliver' && item.goal.resource === resource)) continue;
      const source = w.settlements.filter((item) => item.id !== settlement.id && item.stock[resource] >= high)
        .sort((a, b) => distance(sim, a.province, settlement.province) - distance(sim, b.province, settlement.province) || b.stock[resource] - a.stock[resource] || (a.id < b.id ? -1 : 1))[0];
      if (source === undefined || settlement.stock.coins < c.rules.deliverReward + 2) continue;
      createContract(sim, settlement.id, { kind: 'deliver', resource, quantity, from: source.id, price: 2, loaded: false }, c.rules.deliverReward, 12);
    }
    if (settlement.stock.coins < 12 || !sim.chance('contracts', c.rules.contractBP)) continue;
    const errand = pickErrand(sim, settlement);
    if (errand !== null) {
      createContract(sim, settlement.id, errand.goal, errand.reward, errand.months);
      continue;
    }
    const special = openings(sim, settlement);
    if (special.length > 0 && sim.chance('contracts', 6000)) {
      const { goal, reward, months } = sim.pick('contracts', special);
      if (settlement.stock.coins >= reward) createContract(sim, settlement.id, goal, reward, months);
    } else if (sim.int('contracts', 2) === 0) {
      const targets = c.provinces.filter((province) => province.id !== settlement.province);
      const target = sim.pick('contracts', targets);
      const months = distance(sim, settlement.province, target.id);
      const reward = c.rules.courierReward + Math.floor(months / 2);
      if (settlement.stock.coins >= reward) createContract(sim, settlement.id, { kind: 'courier', province: target.id }, reward, months + 6);
    } else createContract(sim, settlement.id, { kind: 'patrol', province: settlement.province }, c.rules.patrolReward, 6);
  }
  // NPC 接单：缺钱且有野心的人优先。特别的差事先留两个月，让玩家有机会接。
  for (const contract of [...w.contracts].sort(byId)) {
    const wait = ['courier', 'deliver', 'patrol'].includes(contract.goal.kind) ? 1 : 3;
    if (contract.taker !== null || w.month - contract.created < wait) continue;
    const candidates = sim.living.filter((person) => !sim.isPlayer(person) && idle(person) && sim.age(person) >= ADULT && person.vitality >= 500 && acceptProblem(sim, person, contract) === null);
    candidates.sort((a, b) => want(b) - want(a) || a.id - b.id);
    if (candidates.length > 0 && want(candidates[0]) > 0) accept(sim, candidates[0], contract);
    else beckon(sim, contract);
  }
}

/** 有余粮的地方未必有人住。当地没有人肯接时，附近缺钱又够本领的人闻讯赶来，到了再接。每件差事同时只有一人在路上。 */
function beckon(sim: Sim, contract: Contract): void {
  const { w } = sim;
  const there = sim.settlement(contract.issuer).province;
  const suits = (person: Person): boolean => !sim.isPlayer(person) && sim.age(person) >= ADULT && person.vitality >= 500 && want(person) > 0 && acceptProblem(sim, person, contract, there) === null;
  if (sim.living.some((person) => person.activity?.kind === 'travel' && person.activity.path.at(-1) === there && want(person) > 0)) return;
  const tied = (person: Person): boolean => w.offices.some((office) => office.holder === person.id) || w.institutions.some((item) => item.roles.includes(person.id));
  const [near] = sim.living.filter((person) => idle(person) && suits(person) && !tied(person)).map((person) => ({ person, months: distance(sim, person.loc, there) }))
    .filter(({ months }) => months > 0 && months <= BECKON && w.month + months <= contract.deadline)
    .sort((a, b) => a.months - b.months || want(b.person) - want(a.person) || a.person.id - b.person.id);
  if (near !== undefined) startTravel(sim, near.person, there);
}

/** 闻讯赶来的人最多走几个月。 */
const BECKON = 3;
const want = (person: Person): number => person.temper.ambition + person.temper.curiosity - 1000 * Math.min(12, person.coins);

/** 旁人追到了要捉拿的人就动手。与决斗共用每月一场的限制。 */
export function pursuitMonth(sim: Sim, power: (person: Person) => number): void {
  for (const contract of [...sim.w.contracts].sort(byId)) {
    if (sim.w.lastEncounter === sim.w.month) return;
    if (contract.goal.kind !== 'capture' || contract.taker === null) continue;
    const [taker, target] = [sim.person(contract.taker), sim.person(contract.goal.person)];
    if (sim.isPlayer(taker) || sim.isPlayer(target) || taker.loc !== target.loc || taker.vitality < 600) continue;
    if (fighterProblem(sim, taker, 'hostile') !== null || fighterProblem(sim, target, 'hostile') !== null) continue;
    const result = resolveCombat(sim, { mode: 'hostile', objective: 'capture', sides: [[taker.id], [target.id]], orders: {} }, power);
    if (contractOf(sim, taker.id) !== contract) continue;
    settle(sim, taker);
    // 打输了就死了这条心，免得月月纠缠。
    if (result === 'lose' && contractOf(sim, taker.id) === contract) failContract(sim, contract, 'beaten');
  }
}
