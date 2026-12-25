import { describe, expect, it } from 'vitest';
import { economyMonth, livingCost, TOWN_RESERVE, wage } from '../../src/engine/systems/economy';
import { decisionsMonth } from '../../src/engine/systems/decide';
import { recoverMonth } from '../../src/engine/systems/health';
import { problems, totalCoins } from '../../src/engine/invariants';
import { Sim } from '../../src/engine/sim';
import type { Activity, Person } from '../../src/engine/types';
import { content, idleAll, newWorld, player, run } from './helpers';

function alone() {
  const world = newWorld('livelihood');
  idleAll(world);
  world.wars = [];
  const me = player(world);
  for (const office of world.offices) if (office.holder === me.id) office.holder = null;
  for (const item of world.institutions) item.roles = item.roles.map((id) => (id === me.id ? null : id));
  for (const person of world.people) if (person.id !== me.id) person.born = world.month;
  for (const skill of Object.keys(me.skills) as (keyof Person['skills'])[]) me.skills[skill] = 0;
  me.stress = 0;
  const sim = new Sim(world, content);
  return { world, sim, me, home: sim.mainSettlement(me.loc)! };
}
/** 推进到此人结算开销的那个月。 */
const quarter = ({ world, sim, me }: ReturnType<typeof alone>): void => {
  for (let i = 0; i < 3; i += 1) {
    world.month += 1;
    if ((world.month + me.id) % 3 === 0) economyMonth(sim);
  }
};

describe('开销与工钱', () => {
  it('没钱的人靠零工糊口，付不起开销时压力加重', () => {
    const scene = alone();
    quarter(scene);
    expect(scene.me.coins).toBe(1);
    expect(scene.me.stress).toBe(60);
    quarter(scene);
    expect(scene.me.coins).toBe(1);
    expect(scene.me.stress).toBe(60);
  });
  it('公职与过硬的本领各多挣一枚，积蓄越多花得越多', () => {
    const scene = alone();
    const { world, sim, me, home } = scene;
    me.coins = 5;
    expect([livingCost(sim, me), wage(sim, me)]).toEqual([2, 0]);
    me.skills.craft = 800;
    expect(wage(sim, me)).toBe(1);
    world.offices.find((office) => office.settlement === home.id)!.holder = me.id;
    expect(wage(sim, me)).toBe(2);
    me.coins = 50;
    expect(livingCost(sim, me)).toBe(11);
  });
  it('定居点只拿周转之外的钱雇人，钱币总数不变', () => {
    const scene = alone();
    const { world, me, home } = scene;
    const other = world.settlements.find((item) => item.id !== home.id)!;
    other.stock.coins += home.stock.coins - TOWN_RESERVE;
    home.stock.coins = TOWN_RESERVE;
    const total = totalCoins(world);
    quarter(scene);
    expect(me.coins).toBe(0);
    expect(home.stock.coins).toBe(TOWN_RESERVE);
    expect(totalCoins(world)).toBe(total);
  });
});

describe('压力随处境升降', () => {
  const settle = (activity: Activity | null, stress: number): number => {
    const { sim, me } = alone();
    Object.assign(me, { activity, stress });
    for (let i = 0; i < 60; i += 1) recoverMonth(sim);
    return me.stress;
  };
  it('处境不变时停在固定的高低，与起点无关', () => {
    const train: Activity = { kind: 'train', skill: 'craft', left: 99, total: 99, intense: false };
    expect(settle(null, 1000)).toBe(0);
    expect(Math.abs(settle(train, 0) - settle(train, 1000))).toBeLessThanOrEqual(20);
    expect(settle(train, 0)).toBeGreaterThan(200);
    expect(settle(train, 0)).toBeLessThan(300);
    expect(settle({ ...train, intense: true }, 0)).toBeGreaterThan(700);
  });
  it('宽裕又有志气的旁人会花钱苦修，压力大时不会', () => {
    const { sim, me } = alone();
    sim.w.player.id = null;
    Object.assign(me, { coins: 10, energy: 1000 });
    me.temper.ambition = 9000;
    decisionsMonth(sim);
    expect(me.activity).toMatchObject({ kind: 'train', intense: true });
    Object.assign(me, { activity: null, stress: 600 });
    decisionsMonth(sim);
    expect(me.activity !== null && 'intense' in me.activity && me.activity.intense).toBe(false);
  });
});

it('五十年后，多数人手里或多或少有钱，压力有高有低，世界仍然一致', () => {
  const world = run(newWorld('fifty'), 600);
  expect(problems(world, content)).toEqual([]);
  const adults = world.people.filter((person) => person.died === null && world.month - person.born >= 216);
  expect(adults.filter((person) => person.coins > 0).length / adults.length).toBeGreaterThan(0.35);
  const stress = adults.map((person) => person.stress).sort((a, b) => a - b);
  expect(stress[Math.floor(stress.length * 0.9)] - stress[Math.floor(stress.length * 0.1)]).toBeGreaterThan(80);
});
