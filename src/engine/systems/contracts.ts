import { COMBAT_SKILLS, type Contract, type ContractGoal, type Person, type Skill } from '../types';
import { present, type Sim } from '../sim';
import type { Content } from '../registry';
import { errandDef } from '../errand';
import { occasion } from './life';

/** 合约的登记、托管与了结。怎样履行见 jobs.ts。 */
export const MAX_CONTRACTS = 48;

/** 接下一份合约所需的本领与名声。renown 为 null 表示不过问名声。 */
export interface Demand { skills: readonly Skill[]; xp: number; renown: number | null }
const DEMAND: Record<Exclude<ContractGoal['kind'], 'errand'>, Demand> = {
  courier: { skills: [], xp: 0, renown: null },
  deliver: { skills: [], xp: 0, renown: null },
  patrol: { skills: COMBAT_SKILLS, xp: 100, renown: null },
  escort: { skills: COMBAT_SKILLS, xp: 200, renown: -59 },
  search: { skills: [], xp: 0, renown: -59 },
  mediate: { skills: ['administration'], xp: 100, renown: 0 },
  capture: { skills: COMBAT_SKILLS, xp: 500, renown: 0 },
  infiltrate: { skills: ['ninjutsu', 'genjutsu'], xp: 300, renown: null },
};
export function demandOf(content: Content, goal: ContractGoal): Demand {
  if (goal.kind !== 'errand') return DEMAND[goal.kind];
  const def = errandDef(content, goal.errand);
  return { skills: def === undefined || def.skill === null ? [] : def.skill === 'combat' ? COMBAT_SKILLS : [def.skill], xp: def?.need ?? 0, renown: def?.renown ?? null };
}
/** 事件里写明是哪一种合约；差事还要写明是哪一件。 */
export const labelOf = (goal: ContractGoal): { kind: string; errand?: string } => (goal.kind === 'errand' ? { kind: goal.kind, errand: goal.errand } : { kind: goal.kind });
/** 完成之后的名声。潜入见不得光，因此没有；差事由内容写明。 */
const CREDIT: Record<ContractGoal['kind'], number> = { courier: 5, deliver: 5, patrol: 5, escort: 10, search: 15, mediate: 15, capture: 25, infiltrate: 0, errand: 0 };

export const contractOf = (sim: Sim, person: number): Contract | undefined => sim.w.contracts.find((item) => item.taker === person);

/** 合约牵涉到的人，不含接下它的人。 */
export function peopleIn(goal: ContractGoal): number[] {
  switch (goal.kind) {
    case 'search': return [goal.person, goal.by];
    case 'capture': return [goal.person];
    case 'mediate': return [goal.a, goal.b];
    default: return [];
  }
}

export function createContract(sim: Sim, issuer: string, goal: ContractGoal, reward: number, months: number, by: number | null = null): Contract {
  const settlement = sim.settlement(issuer);
  const escrow = reward + (goal.kind === 'deliver' ? goal.price : 0);
  if (settlement.stock.coins < escrow) throw new Error('合约托管资金不足');
  if (goal.kind === 'escort') {
    if (settlement.stock[goal.resource] < goal.quantity) throw new Error('没有足够的货物交付护送');
    settlement.stock[goal.resource] -= goal.quantity;
  }
  settlement.stock.coins -= escrow;
  const contract: Contract = { id: sim.nextId('o'), issuer, goal, reward, escrow, created: sim.w.month, deadline: sim.w.month + months, taker: null };
  sim.w.contracts.push(contract);
  sim.emit('contract_created', by === null ? [] : [by], { contract: contract.id, issuer, ...labelOf(goal), reward }, by === null ? 1 : 2);
  return contract;
}

function close(sim: Sim, contract: Contract): void {
  sim.w.contracts.splice(sim.w.contracts.indexOf(contract), 1);
  const taker = contract.taker === null ? null : sim.person(contract.taker);
  const activity = taker?.activity;
  if (taker !== null && (activity?.kind === 'patrol' || activity?.kind === 'task') && activity.contract === contract.id) taker.activity = null;
}

/** 撤回合约，酬金与货物退还。接下它的人没有过错。 */
export function cancelContract(sim: Sim, contract: Contract, reason: string): void {
  const { stock } = sim.settlement(contract.issuer);
  stock.coins += contract.escrow;
  contract.escrow = 0;
  if (contract.goal.kind === 'escort') stock[contract.goal.resource] += contract.goal.quantity;
  close(sim, contract);
  sim.emit('contract_ended', contract.taker === null ? [] : [contract.taker], { contract: contract.id, issuer: contract.issuer, ...labelOf(contract.goal), reason });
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
  if (contract.goal.kind === 'escort') sim.settlement(contract.goal.to).stock[contract.goal.resource] += contract.goal.quantity;
  if (contract.escrow > 0) sim.settlement(contract.issuer).stock.coins += contract.escrow;
  close(sim, contract);
  sim.shape(taker, { loyalty: 50 });
  sim.emit('contract_completed', [taker.id], { contract: contract.id, issuer: contract.issuer, ...labelOf(contract.goal), reward: contract.reward }, sim.isPlayer(taker) ? 2 : 1);
  sim.fame(taker, CREDIT[contract.goal.kind]);
  occasion(sim, 'contract_done', taker, null);
}

/** 接下合约的条件；loc 可以换成将要去的地方，用来判断值不值得跑一趟。 */
export function acceptProblem(sim: Sim, person: Person, contract: Contract, loc = person.loc): string | null {
  const { goal } = contract;
  if (contract.taker !== null) return 'CONTRACT_TAKEN';
  if (!present(person) || sim.age(person) < (goal.kind === 'capture' ? 192 : 144)) return 'CHARACTER_UNAVAILABLE';
  if (contractOf(sim, person.id) !== undefined) return 'CONTRACT_LIMIT';
  const places = [sim.settlement(contract.issuer).province, ...(goal.kind === 'deliver' ? [sim.settlement(goal.from).province] : [])];
  if (!places.includes(loc)) return 'NOT_HERE';
  if (peopleIn(goal).includes(person.id) || (goal.kind === 'infiltrate' && sim.w.offices.some((office) => office.settlement === goal.settlement && office.holder === person.id))) return 'CONTRACT_CONFLICT';
  const { skills, xp, renown } = demandOf(sim.c, goal);
  if (xp > 0 && skills.reduce((total, skill) => total + person.skills[skill], 0) < xp) return 'SKILL_TOO_LOW';
  if (renown !== null && person.renown < renown) return 'RENOWN_TOO_LOW';
  return null;
}
