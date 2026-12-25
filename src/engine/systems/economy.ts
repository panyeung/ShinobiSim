import type { Person } from '../types';
import { ADULT, present, type Sim } from '../sim';
import { byText } from '../util';

export const MAX_STOCK = 999;
/** 仓储损耗：超过 200 的部分每月损失二十分之一，存量因此有自然上限。 */
const store = (value: number): number => (value <= 200 ? value : Math.min(MAX_STOCK, value - Math.floor((value - 200) / 20)));

export function ratesOf(sim: Sim, id: string): { foodMade: number; foodUsed: number; materialsMade: number; materialsUsed: number } {
  const def = sim.c.settlements.find((item) => item.id === id);
  if (def !== undefined) return def;
  const rules = sim.c.rules;
  return { foodMade: rules.villageFoodMade, foodUsed: rules.villageFoodUsed, materialsMade: rules.villageMaterialsMade, materialsUsed: rules.villageMaterialsUsed };
}

/** 定居点留作周转的钱币；高出的部分才用来雇人。 */
export const TOWN_RESERVE = 10;
const SKILLED = 800;

/** 每季的开销：基本生活费，另加积蓄的五分之一，日子宽裕花得也多。 */
export const livingCost = (sim: Sim, person: Person): number => sim.c.rules.livingCost + Math.floor(person.coins / 5);
/** 每季的工钱：积蓄不足两枚的人做零工得一枚，有公职或机构职位、有一门本领过硬的各多一枚。 */
export function wage(sim: Sim, person: Person): number {
  const role = sim.w.offices.some((item) => item.holder === person.id) || sim.w.institutions.some((item) => item.roles.includes(person.id));
  return Number(person.coins < 2) + Number(role) + Number(Object.values(person.skills).some((value) => value >= SKILLED));
}

export function economyMonth(sim: Sim): void {
  for (const settlement of [...sim.w.settlements].sort((a, b) => byText(a.id, b.id))) {
    const rates = ratesOf(sim, settlement.id);
    const { stock } = settlement;
    const available = stock.food + rates.foodMade;
    const short = available < rates.foodUsed;
    if (short && !settlement.short) sim.emit('food_shortage', [], { settlement: settlement.id }, 2);
    settlement.short = short;
    stock.food = store(Math.max(0, available - rates.foodUsed));
    stock.materials = store(Math.max(0, stock.materials + rates.materialsMade - rates.materialsUsed));
  }
  // 国内调拨：最宽裕的成员接济断粮断料的成员，每国每月至多一次。
  for (const nation of sim.w.nations) {
    if (nation.ruler === null || nation.ruler === sim.w.player.id) continue;
    const members = nation.members.map((id) => sim.settlement(id));
    for (const [resource, low, high, quantity] of [['food', 8, 60, 10], ['materials', 2, 30, 5]] as const) {
      const poor = members.filter((item) => item.stock[resource] < low).sort((a, b) => a.stock[resource] - b.stock[resource] || byText(a.id, b.id))[0];
      const rich = members.filter((item) => item.stock[resource] >= high).sort((a, b) => b.stock[resource] - a.stock[resource] || byText(a.id, b.id))[0];
      if (poor === undefined || rich === undefined) continue;
      rich.stock[resource] -= quantity;
      poor.stock[resource] += quantity;
      break;
    }
  }
  // 开销与工钱：成年人每季度各一次，都与当地往来，货币因此流通且总量不变。
  for (const person of sim.living) {
    if (sim.age(person) < ADULT || (sim.w.month + person.id) % 3 !== 0) continue;
    const home = sim.mainSettlement(person.loc);
    if (home === undefined) continue;
    const due = livingCost(sim, person);
    const paid = Math.min(due, person.coins);
    person.coins -= paid;
    home.stock.coins += paid;
    if (paid < due) sim.strain(person, 60);
    if (!present(person)) continue;
    const earned = Math.min(wage(sim, person), Math.max(0, home.stock.coins - TOWN_RESERVE));
    home.stock.coins -= earned;
    person.coins += earned;
  }
}
