import { check, execute, type Command } from '../../src/engine/commands';
import { describe, expect, it } from 'vitest';
import { errandOffers, errandOdds, pickErrand } from '../../src/engine/systems/errands';
import { acceptProblem, cancelContract, contractOf, createContract } from '../../src/engine/systems/contracts';
import { accept, contractsMonth, finishWork, nextStep, startWork } from '../../src/engine/systems/jobs';
import { ERRANDS, type ErrandDef } from '../../src/engine/errand';
import { problems, totalCoins } from '../../src/engine/invariants';
import { runMonth } from '../../src/engine/month';
import { createContent, NO_MODS, type Content } from '../../src/engine/registry';
import { BASE } from '../../src/engine/content';
import { Sim } from '../../src/engine/sim';
import { ENGINE_VERSION, type Contract, type ContractGoal, type Person, type World } from '../../src/engine/types';
import { worldSchema } from '../../src/store/schema';
import { upgrade } from '../../src/store/upgrade';
import { activityText, contractText, demandText, eventText as tell, Names, plain } from '../../src/ui/text';
import { jobLine } from '../../src/ui/lines';
import { createWorld } from '../../src/engine/worldgen';
import { idleAll, newWorld, player } from './helpers';

const def = (extra: Partial<ErrandDef> = {}): ErrandDef => ({
  id: 'test:net', title: '补网', task: '把{place}的渔网补好', why: ['{town}的网破了一个大洞。'], where: 'home', skill: 'craft', need: 60, odds: 6000, months: 2, reward: 3,
  done: { text: '{me}补好了{town}的网。', effects: { xp: 40, renown: 10, food: 5 } }, failed: { text: '{me}把{town}的网补得更糟了。', effects: { xp: 10, hurt: 50, stress: 30, food: -99 as never } }, ...extra,
});
const contentWith = (...errands: ErrandDef[]): Content => createContent(BASE, { ...NO_MODS, errands });

interface Scene { world: World; sim: Sim; me: Person; content: Content; issuer: string; contract: Contract }
/** 用带着这件差事的内容造世界。 */
const worldOf = (content: Content, seed: string): World => createWorld(content, { seed, start: 0, scenario: null })!.world;
function scene(item = def(), province?: string): Scene {
  const content = contentWith(item);
  const world = worldOf(content, 'errands');
  idleAll(world);
  Object.assign(world, { contracts: [], wars: [] });
  const me = player(world);
  for (const office of world.offices) if (office.holder === me.id) office.holder = null;
  const issuer = world.settlements.find((entry) => entry.province === me.loc)!;
  issuer.stock.coins += me.coins;
  Object.assign(me, { renown: 0, vitality: 1000, stress: 0, coins: 0 });
  me.skills.craft = 60;
  const sim = new Sim(world, content);
  const contract = createContract(sim, issuer.id, { kind: 'errand', errand: item.id, province: province ?? me.loc }, 3, 12);
  return { world, sim, me, content, issuer: issuer.id, contract };
}
const types = (sim: Sim): string[] => sim.events.map((event) => event.type);
const fix = (sim: Sim, outcome: boolean): void => {
  sim.chance = () => outcome;
};
const work = ({ sim, me, contract }: Scene, outcome: boolean): void => {
  accept(sim, me, contract);
  startWork(sim, me, contract);
  fix(sim, outcome);
  finishWork(sim, me, contract);
};

describe('差事', () => {
  it('本领与名声不够不能接，本领越高越有把握', () => {
    const at = scene(def({ renown: 10 }));
    expect(acceptProblem(at.sim, at.me, at.contract)).toBe('RENOWN_TOO_LOW');
    at.me.renown = 10;
    expect(acceptProblem(at.sim, at.me, at.contract)).toBeNull();
    const goal = at.contract.goal as Extract<ContractGoal, { kind: 'errand' }>;
    expect(errandOdds(at.sim, at.me, goal)).toBe(6000);
    at.me.skills.craft = 3000;
    expect(errandOdds(at.sim, at.me, goal)).toBeGreaterThan(8000);
    expect(errandOdds(at.sim, at.me, goal)).toBeLessThanOrEqual(9500);
    at.me.skills.craft = 59;
    expect(acceptProblem(at.sim, at.me, at.contract)).toBe('SKILL_TOO_LOW');
    const open = scene(def({ skill: null, need: 0 }));
    open.me.skills.craft = 0;
    expect(acceptProblem(open.sim, open.me, open.contract)).toBeNull();
  });

  it('在别处时先赶路，到了才动手，忙够写明的月数', () => {
    const at = scene(def({ months: 3 }), BASE.provinces.find((item) => item.id !== player(newWorld('errands')).loc)!.id);
    accept(at.sim, at.me, at.contract);
    const goal = at.contract.goal as Extract<ContractGoal, { kind: 'errand' }>;
    expect(nextStep(at.sim, at.me, at.contract)).toBe(goal.province);
    at.me.loc = goal.province;
    expect(nextStep(at.sim, at.me, at.contract)).toBe('work');
    startWork(at.sim, at.me, at.contract);
    expect(at.me.activity).toMatchObject({ kind: 'task', left: 3, total: 3 });
    expect(activityText(new Names(at.world, at.content), at.me.activity)).toBe('忙着补网');
  });

  it('办成：付酬，长本领，得名声，当地多了粮食，钱币总数不变', () => {
    const at = scene();
    const coins = totalCoins(at.world);
    const food = at.sim.settlement(at.issuer).stock.food;
    work(at, true);
    expect(types(at.sim)).toEqual(expect.arrayContaining(['errand_done', 'contract_completed']));
    expect(at.me).toMatchObject({ coins: 3, renown: 10 });
    expect(at.me.skills.craft).toBe(100);
    expect(at.sim.settlement(at.issuer).stock.food).toBe(Math.min(999, food + 5));
    expect(contractOf(at.sim, at.me.id)).toBeUndefined();
    expect(totalCoins(at.world)).toBe(coins);
    expect(problems(at.world, at.content)).toEqual([]);
  });

  it('办砸：受伤，酬金退回，粮食最多减到零', () => {
    const at = scene();
    const coins = totalCoins(at.world);
    const purse = at.sim.settlement(at.issuer).stock.coins + at.contract.escrow;
    work(at, false);
    expect(at.sim.events.find((event) => event.type === 'contract_ended')?.data).toMatchObject({ reason: 'botched', errand: 'test:net' });
    expect(at.me).toMatchObject({ coins: 0, vitality: 950 });
    expect(at.sim.settlement(at.issuer).stock).toMatchObject({ food: 0, coins: purse });
    expect(totalCoins(at.world)).toBe(coins);
    expect(problems(at.world, at.content)).toEqual([]);
  });

  it('条件不合不发布，同一件事同时只有一份，付不起的不发布', () => {
    const at = scene();
    const town = at.sim.settlement(at.issuer);
    const offered = (item: ErrandDef): boolean => errandOffers(new Sim(at.world, contentWith(item)), town).some(({ goal }) => goal.errand === item.id);
    expect(offered(def())).toBe(false);
    at.world.contracts = [];
    town.stock.coins = 50;
    expect(offered(def())).toBe(true);
    expect(offered(def({ when: { province: town.province } }))).toBe(true);
    expect(offered(def({ when: { province: BASE.provinces.find((item) => item.id !== town.province)!.id } }))).toBe(false);
    town.stock.food = 5;
    expect(offered(def({ when: { food: 'short' } }))).toBe(true);
    expect(offered(def({ when: { food: 'plenty' } }))).toBe(false);
    expect(offered(def({ when: { at_war: true } }))).toBe(false);
    at.world.month = 6;
    expect(offered(def({ when: { season: 'summer' } }))).toBe(true);
    expect(offered(def({ when: { season: 'winter' } }))).toBe(false);
    for (const { goal } of errandOffers(new Sim(at.world, contentWith(def({ where: 'near' }))), town).filter((item) => item.goal.errand === 'test:net')) expect(goal.province).not.toBe(town.province);
    town.stock.coins = 0;
    const sim = new Sim(at.world, contentWith(def()));
    fix(sim, true);
    expect(pickErrand(sim, town)).toBeNull();
  });

  it('每月发布合约时会轮到差事', () => {
    const at = scene();
    cancelContract(at.sim, at.contract, 'expired');
    fix(at.sim, true);
    contractsMonth(at.sim);
    expect(at.world.contracts.some((item) => item.goal.kind === 'errand')).toBe(true);
    expect(problems(at.world, at.content)).toEqual([]);
  });

  it('长期推演保持一致，旁人会接也会办成，存档读得回来', () => {
    const content = contentWith(def());
    const world = worldOf(content, 'errand-long');
    const seen = new Set<string>();
    for (let month = 0; month < 240; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      for (const event of sim.events) if (event.data.errand !== undefined) seen.add(event.type);
      if (month % 24 === 0) expect(problems(world, content)).toEqual([]);
      const open = world.contracts.find((item) => item.goal.kind === 'errand');
      if (open !== undefined && !seen.has('saved')) {
        expect(worldSchema.parse(structuredClone(world))).toEqual(world);
        seen.add('saved');
      }
    }
    expect([...seen]).toEqual(expect.arrayContaining(['saved', 'contract_created', 'contract_accepted', 'errand_done', 'contract_completed']));
  });

  it('1.5.0 的存档照常打开，退隐过的人还在', () => {
    const world = newWorld('errand-old');
    world.player.former = [world.people[1].id];
    const next = upgrade({ ...structuredClone(world), engine: '1.5.0' }) as World;
    // 从前没有列出能办哪些制度，一律是自带的六种。
    expect(next).toEqual({ ...world, engine: ENGINE_VERSION, blueprints: world.blueprints.slice(0, 6) });
  });

  it('内置的每一件都说得出叫法、要求、缘由和结果', () => {
    const at = scene();
    const names = new Names(at.world, at.content);
    for (const { id, title, months, skill, renown } of ERRANDS) {
      const goal: ContractGoal = { kind: 'errand', errand: id, province: at.me.loc };
      const contract: Contract = { ...at.contract, goal };
      const lines = [plain(at.world, contractText(names, contract)), jobLine(at.sim, names, [], contract) ?? ''];
      for (const done of [true, false]) lines.push(plain(at.world, tell(names, { id: 1, month: 0, type: 'errand_done', who: [at.me.id], data: { errand: id, issuer: at.issuer, province: at.me.loc, done }, by: null, weight: 1 } as never)));
      for (const reason of ['botched', 'expired', 'abandoned']) {
        const line = plain(at.world, tell(names, { id: 1, month: 0, type: 'contract_ended', who: [], data: { kind: 'errand', errand: id, issuer: at.issuer, reason }, by: null, weight: 1 } as never));
        expect(line).toContain(title);
        lines.push(line);
      }
      for (const line of lines) {
        expect(line, id).not.toMatch(/undefined|[{}]/u);
        expect(line.length, id).toBeGreaterThan(3);
      }
      // 谁都能办的没有要求可说。
      expect(demandText(names, goal) === '').toBe(skill === null && renown === undefined);
      expect(months).toBeGreaterThan(0);
    }
  });

  it('主事可以发布此刻合适的差事，酬金不低于市价，期限够来回', () => {
    const at = scene();
    cancelContract(at.sim, at.contract, 'expired');
    const offer = errandOffers(at.sim, at.sim.settlement(at.issuer)).find((item) => item.least > 1)!;
    const order = (extra: object = {}): Command => ({ type: 'createContract', settlement: at.issuer, goal: offer.goal, reward: offer.reward, months: offer.least, ...extra }) as Command;
    expect(check(at.world, at.content, order())).toBe('NO_AUTHORITY');
    at.world.offices.find((item) => item.settlement === at.issuer)!.holder = at.me.id;
    expect(check(at.world, at.content, order({ reward: offer.reward - 1 }))).toBe('REWARD_TOO_LOW');
    expect(check(at.world, at.content, order({ months: offer.least - 1 }))).toBe('DEADLINE_TOO_SHORT');
    expect(check(at.world, at.content, order({ goal: { ...offer.goal, errand: 'none' } }))).toBe('POSTING_UNAVAILABLE');
    const coins = totalCoins(at.world);
    const result = execute(at.world, at.content, order());
    if (!result.ok) throw new Error(result.code);
    expect(result.world.contracts).toHaveLength(1);
    expect(totalCoins(result.world)).toBe(coins);
    expect(problems(result.world, at.content)).toEqual([]);
    // 同一件事同时只有一份。
    expect(check(result.world, at.content, order())).toBe('POSTING_UNAVAILABLE');
  });
});
