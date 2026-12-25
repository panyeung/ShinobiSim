import type { Contract, ContractGoal, Person } from '../types';
import { ADULT, combatXp, findPath, idle, masteryBP, present, type Sim } from '../sim';
import { addInjury } from './health';
import { meet } from './life';

export const MAX_CONTRACTS = 48;
const byId = (a: { id: string }, b: { id: string }): number => Number(a.id.slice(1)) - Number(b.id.slice(1));

export const contractOf = (sim: Sim, person: number): Contract | undefined => sim.w.contracts.find((item) => item.taker === person);

/** 完成合约的地点。 */
export function destination(sim: Sim, contract: Contract): string {
  return contract.goal.kind === 'deliver' ? sim.settlement(contract.issuer).province : contract.goal.province;
}

export function createContract(sim: Sim, issuer: string, goal: ContractGoal, reward: number, months: number, by: number | null = null): Contract {
  const settlement = sim.settlement(issuer);
  const escrow = reward + (goal.kind === 'deliver' ? goal.price : 0);
  if (settlement.stock.coins < escrow) throw new Error('合约托管资金不足');
  settlement.stock.coins -= escrow;
  const contract: Contract = { id: sim.nextId('o'), issuer, goal, reward, escrow, created: sim.w.month, deadline: sim.w.month + months, taker: null };
  sim.w.contracts.push(contract);
  sim.emit('contract_created', by === null ? [] : [by], { contract: contract.id, issuer, kind: goal.kind, reward }, by === null ? 1 : 2);
  return contract;
}

function close(sim: Sim, contract: Contract): void {
  sim.w.contracts.splice(sim.w.contracts.indexOf(contract), 1);
}

export function cancelContract(sim: Sim, contract: Contract, reason: string): void {
  sim.settlement(contract.issuer).stock.coins += contract.escrow;
  contract.escrow = 0;
  close(sim, contract);
  sim.emit('contract_ended', contract.taker === null ? [] : [contract.taker], { contract: contract.id, issuer: contract.issuer, reason });
}

export function failContract(sim: Sim, contract: Contract, reason: string): void {
  const taker = contract.taker === null ? null : sim.person(contract.taker);
  cancelContract(sim, contract, reason);
  if (taker === null || taker.died !== null) return;
  if (taker.activity !== null && 'contract' in taker.activity && taker.activity.contract === contract.id) taker.activity = null;
  sim.shape(taker, { loyalty: -50 });
  sim.fame(taker, -20);
}

export function completeContract(sim: Sim, contract: Contract): void {
  const taker = sim.person(contract.taker!);
  taker.coins += contract.reward;
  contract.escrow -= contract.reward;
  if (contract.goal.kind === 'deliver') sim.settlement(contract.issuer).stock[contract.goal.resource] += contract.goal.quantity;
  if (contract.escrow > 0) sim.settlement(contract.issuer).stock.coins += contract.escrow;
  close(sim, contract);
  sim.shape(taker, { loyalty: 50 });
  sim.emit('contract_completed', [taker.id], { contract: contract.id, issuer: contract.issuer, kind: contract.goal.kind, reward: contract.reward }, sim.isPlayer(taker) ? 2 : 1);
  sim.fame(taker, 5);
  meet(sim, 'overpaid', taker, null);
}

export function acceptProblem(sim: Sim, person: Person, contract: Contract): string | null {
  if (contract.taker !== null) return 'CONTRACT_TAKEN';
  if (!present(person) || sim.age(person) < 144) return 'CHARACTER_UNAVAILABLE';
  if (contractOf(sim, person.id) !== undefined) return 'CONTRACT_LIMIT';
  const places = [sim.settlement(contract.issuer).province, ...(contract.goal.kind === 'deliver' ? [sim.settlement(contract.goal.from).province] : [])];
  if (!places.includes(person.loc)) return 'NOT_HERE';
  if (contract.goal.kind === 'patrol' && combatXp(person) < 100) return 'SKILL_TOO_LOW';
  return null;
}

export function accept(sim: Sim, person: Person, contract: Contract): void {
  contract.taker = person.id;
  sim.emit('contract_accepted', [person.id], { contract: contract.id, issuer: contract.issuer, kind: contract.goal.kind }, sim.isPlayer(person) ? 2 : 1);
  settle(sim, person);
}

/** 人已到位时自动装货或交付，不额外耗时。 */
export function settle(sim: Sim, person: Person): void {
  const contract = contractOf(sim, person.id);
  if (contract === undefined || !present(person)) return;
  const { goal } = contract;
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
  if (person.loc !== destination(sim, contract)) return;
  if (goal.kind === 'courier' || (goal.kind === 'deliver' && goal.loaded)) completeContract(sim, contract);
}

export function patrolRisk(person: Person): number {
  return Math.max(200, 2000 - Math.floor(masteryBP(combatXp(person)) / 5));
}

export function finishPatrol(sim: Sim, person: Person, contract: Contract): void {
  if (sim.chance('patrol', patrolRisk(person))) {
    sim.hurt(person, 200);
    const area = sim.pick('patrol', ['head', 'torso', 'arm', 'leg'] as const);
    addInjury(person, { area, level: 1, months: 2 });
    sim.strain(person, 100);
    sim.emit('patrol_injury', [person.id], { area }, sim.isPlayer(person) ? 2 : 1);
  }
  const skill = (['ninjutsu', 'taijutsu', 'genjutsu'] as const).reduce((a, b) => (person.skills[b] > person.skills[a] ? b : a));
  sim.addXp(person, skill, 40);
  completeContract(sim, contract);
}

/** 为履约做下一步：需要旅行则返回目的省，需要巡逻则返回 'patrol'，无法推进返回 null。 */
export function nextStep(sim: Sim, person: Person, contract: Contract): string | null {
  const { goal } = contract;
  if (goal.kind === 'patrol') return person.loc === goal.province ? 'patrol' : goal.province;
  if (goal.kind === 'deliver' && !goal.loaded) {
    const from = sim.settlement(goal.from).province;
    return person.loc === from ? null : from;
  }
  const to = destination(sim, contract);
  return person.loc === to ? null : to;
}

export function contractsMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const contract of [...w.contracts].sort(byId)) {
    if (contract.deadline >= w.month) continue;
    if (contract.taker === null) cancelContract(sim, contract, 'expired');
    else failContract(sim, contract, 'late');
  }
  // 需求来自定居点的真实状况：缺粮缺料则收购，平时有信使与巡逻。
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
    if (sim.int('contracts', 2) === 0) {
      const targets = c.provinces.filter((province) => province.id !== settlement.province);
      const target = sim.pick('contracts', targets);
      const months = distance(sim, settlement.province, target.id);
      createContract(sim, settlement.id, { kind: 'courier', province: target.id }, c.rules.courierReward + Math.floor(months / 2), months + 6);
    } else createContract(sim, settlement.id, { kind: 'patrol', province: settlement.province }, c.rules.patrolReward, 6);
  }
  // NPC 接单：缺钱且有野心的人优先。
  for (const contract of [...w.contracts].sort(byId)) {
    if (contract.taker !== null || contract.created === w.month) continue;
    const candidates = sim.living.filter((person) => !sim.isPlayer(person) && idle(person) && sim.age(person) >= ADULT && person.vitality >= 500 && acceptProblem(sim, person, contract) === null);
    candidates.sort((a, b) => want(b) - want(a) || a.id - b.id);
    if (candidates.length > 0 && want(candidates[0]) > 0) accept(sim, candidates[0], contract);
  }
}

const want = (person: Person): number => person.temper.ambition + person.temper.curiosity - 1000 * Math.min(12, person.coins);
const distance = (sim: Sim, a: string, b: string): number => findPath(sim.c, a, b)?.months ?? 99;
