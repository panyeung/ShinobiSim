import { COMBAT_SKILLS, type Contract, type ContractGoal, type Person, type Settlement, type Skill } from '../types';
import { findPath, masteryBP, type Sim } from '../sim';
import { allErrands, errandDef, type ErrandDef, type ErrandEffects } from '../errand';
import { clamp } from '../util';
import { warOf } from './civics';
import { completeContract, failContract } from './contracts';

type ErrandGoal = Extract<ContractGoal, { kind: 'errand' }>;
/** 发合约的月份里，有多大可能发一件差事，而不是引擎自带的那几种。 */
const SHARE = 3000;
/** 办事的地方最远隔几个月路程。 */
const FAR = 4;

/** 内置的差事发布后不能删除，模组随世界一起保存，所以一定找得到。 */
export function errandOf(sim: Sim, goal: ErrandGoal): ErrandDef {
  const def = errandDef(sim.c, goal.errand);
  if (def === undefined) throw new Error(`差事不存在：${goal.errand}`);
  return def;
}

export const errandSkills = ({ skill }: ErrandDef): readonly Skill[] => (skill === null ? [] : skill === 'combat' ? COMBAT_SKILLS : [skill]);
const total = (person: Person, skills: readonly Skill[]): number => skills.reduce((sum, skill) => sum + person.skills[skill], 0);

/** 刚够格时是写明的可能，本领超出越多越有把握，但总留一点意外。 */
export function errandOdds(sim: Sim, person: Person, goal: ErrandGoal): number {
  const def = errandOf(sim, goal);
  if (def.skill === null) return def.odds;
  const extra = masteryBP(total(person, errandSkills(def))) - masteryBP(def.need);
  return clamp(def.odds + Math.floor(Math.max(0, extra) / 2), 0, Math.max(def.odds, 9500));
}

const seasonOf = (month: number): string => ['winter', 'spring', 'summer', 'autumn'][Math.floor(((month + 1) % 12) / 3)];

function suits(sim: Sim, settlement: Settlement, { when }: ErrandDef): boolean {
  if (when === undefined) return true;
  if (when.season !== undefined && when.season !== seasonOf(sim.w.month % 12)) return false;
  if (when.province !== undefined && when.province !== settlement.province) return false;
  if (when.food !== undefined && (when.food === 'short') !== settlement.stock.food < 20) return false;
  const nation = sim.nationOf(settlement.id);
  return when.at_war === undefined || (nation !== undefined && warOf(sim, nation.id) !== undefined);
}

/** reward 是市价；months 是平常给的期限，least 是一去一回加上办事最少要的月数。 */
export interface ErrandOffer { goal: ErrandGoal; reward: number; months: number; least: number }

/** 这个月此地可以发布的差事。同一件事同时只有一份，免得各地说一样的话。 */
export function errandOffers(sim: Sim, settlement: Settlement): ErrandOffer[] {
  const { w, c } = sim;
  const open = new Set(w.contracts.flatMap((item) => (item.goal.kind === 'errand' ? [item.goal.errand] : [])));
  const far = (province: string): number => findPath(c, settlement.province, province)?.months ?? 99;
  return allErrands(c).flatMap((def) => {
    if (open.has(def.id) || !suits(sim, settlement, def)) return [];
    const places = def.where === 'home' ? [settlement.province] : def.where === 'near' ? c.provinces.map((item) => item.id).filter((id) => far(id) >= 1 && far(id) <= 3) : far(def.where) <= FAR ? [def.where] : [];
    const beast = def.when?.creature;
    const lair = beast === undefined ? null : sim.w.creatures.find((item) => item.id === beast && item.alive)?.province;
    return places.filter((id) => lair === null || id === lair).map((province) => ({ goal: { kind: 'errand' as const, errand: def.id, province }, reward: def.reward + Math.floor(far(province) / 2), months: 2 * far(province) + def.months + 6, least: 2 * far(province) + def.months }));
  });
}

/** 先挑哪一件，再挑去哪里，免得可去的地方多的差事占便宜。 */
export function pickErrand(sim: Sim, settlement: Settlement): ErrandOffer | null {
  const offers = errandOffers(sim, settlement).filter((item) => settlement.stock.coins >= item.reward);
  if (offers.length === 0 || !sim.chance('errands', SHARE)) return null;
  const chosen = sim.pick('errands', [...new Set(offers.map((item) => item.goal.errand))]);
  return sim.pick('errands', offers.filter((item) => item.goal.errand === chosen));
}

function apply(sim: Sim, person: Person, contract: Contract, def: ErrandDef, effects: ErrandEffects): void {
  const skills = errandSkills(def);
  if (effects.xp !== undefined && skills.length > 0) sim.addXp(person, skills.reduce((a, b) => (person.skills[b] > person.skills[a] ? b : a)), effects.xp);
  if (effects.renown !== undefined) sim.fame(person, effects.renown);
  if (effects.stress !== undefined) sim.strain(person, effects.stress);
  if (effects.hurt !== undefined) sim.hurt(person, effects.hurt);
  const { stock } = sim.settlement(contract.issuer);
  // 存量本来就超过上限的不往下压。
  for (const resource of ['food', 'materials'] as const) if (effects[resource] !== undefined) stock[resource] = clamp(stock[resource] + effects[resource], 0, Math.max(999, stock[resource]));
}

/** 忙完之后一次见分晓：办成付酬，办砸合约作罢。 */
export function finishErrand(sim: Sim, person: Person, contract: Contract & { goal: ErrandGoal }): void {
  const def = errandOf(sim, contract.goal);
  const done = sim.chance('errands', errandOdds(sim, person, contract.goal));
  sim.emit('errand_done', [person.id], { errand: def.id, issuer: contract.issuer, province: contract.goal.province, done }, sim.isPlayer(person) ? 2 : 1);
  apply(sim, person, contract, def, (done ? def.done : def.failed).effects);
  if (done) completeContract(sim, contract);
  else failContract(sim, contract, 'botched');
}
