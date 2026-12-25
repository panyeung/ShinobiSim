import { describe, expect, it } from 'vitest';
import { acceptProblem, contractOf, createContract, peopleIn } from '../../src/engine/systems/contracts';
import { accept, contractsMonth, destination, finishWork, jobOdds, nextStep, openings, postingKey, postings, pursuitMonth, settle, startWork } from '../../src/engine/systems/jobs';
import { resolveDeaths } from '../../src/engine/systems/death';
import { problems, totalCoins } from '../../src/engine/invariants';
import { BASE } from '../../src/engine/content';
import { createContent } from '../../src/engine/registry';
import { findPath, Sim } from '../../src/engine/sim';
import { check, execute, type Command } from '../../src/engine/commands';
import type { Contract, ContractGoal, Person, World } from '../../src/engine/types';
import { worldSchema } from '../../src/store/schema';
import { contractText, demandText, Names, plain } from '../../src/ui/text';
import { codeOf, content, idleAll, locals, must, newWorld, player } from './helpers';

interface Scene { world: World; sim: Sim; me: Person; home: string; issuer: string; away: string }
function scene(): Scene {
  const world = newWorld('jobs');
  idleAll(world);
  world.contracts = [];
  world.wars = [];
  const me = player(world);
  for (const office of world.offices) if (office.holder === me.id) office.holder = null;
  const issuer = world.settlements.find((item) => item.province === me.loc)!;
  Object.assign(me.skills, { ninjutsu: 2000, taijutsu: 2000, genjutsu: 2000, administration: 2000 });
  Object.assign(me, { renown: 100, vitality: 1000, energy: 1000 });
  const away = content.provinces.find((item) => item.id !== me.loc && world.settlements.some((entry) => entry.province === item.id))!.id;
  return { world, sim: new Sim(world, content), me, home: me.loc, issuer: issuer.id, away };
}
const take = ({ sim, me, issuer }: Scene, goal: ContractGoal, months = 12) => {
  const contract = createContract(sim, issuer, goal, 3, months);
  accept(sim, me, contract);
  return contract;
};
const types = (sim: Sim): string[] => sim.events.map((event) => event.type);
/** 固定这一流的抽取结果：true 使概率事件发生。 */
const force = (sim: Sim, stream: string, outcomes: boolean[]): void => {
  const real = sim.chance.bind(sim);
  sim.chance = (name, bp) => (name === stream && outcomes.length > 0 ? outcomes.shift()! : real(name, bp));
};

describe('接下合约的门槛', () => {
  it('本领、名声不够，或牵涉自己时不能接', () => {
    const at = scene();
    const [a, b] = locals(at.world);
    const wanted = createContract(at.sim, at.issuer, { kind: 'capture', person: a.id, seen: at.home }, 3, 12);
    const talk = createContract(at.sim, at.issuer, { kind: 'mediate', a: a.id, b: b.id }, 3, 12);
    const own = createContract(at.sim, at.issuer, { kind: 'mediate', a: at.me.id, b: b.id }, 3, 12);
    const spy = createContract(at.sim, at.issuer, { kind: 'infiltrate', settlement: at.issuer, done: false }, 3, 12);
    expect(acceptProblem(at.sim, at.me, wanted)).toBeNull();
    expect(acceptProblem(at.sim, at.me, own)).toBe('CONTRACT_CONFLICT');
    at.world.offices.find((office) => office.settlement === at.issuer)!.holder = at.me.id;
    expect(acceptProblem(at.sim, at.me, spy)).toBe('CONTRACT_CONFLICT');
    at.me.renown = -1;
    expect(codeOf(at.world, { type: 'acceptContract', contract: wanted.id })).toBe('RENOWN_TOO_LOW');
    at.me.renown = 0;
    at.me.skills.administration = 99;
    expect(codeOf(at.world, { type: 'acceptContract', contract: talk.id })).toBe('SKILL_TOO_LOW');
  });

  it('名声越好、本领越高，办成的把握越大', () => {
    const at = scene();
    const [a, b] = locals(at.world);
    const talk = createContract(at.sim, at.issuer, { kind: 'mediate', a: a.id, b: b.id }, 3, 12);
    const spy = createContract(at.sim, at.issuer, { kind: 'infiltrate', settlement: at.issuer, done: false }, 3, 12);
    const good = [talk, spy].map((item) => jobOdds(at.sim, at.me, item)!);
    Object.assign(at.me, { renown: -100, skills: { ...at.me.skills, administration: 0, ninjutsu: 0, genjutsu: 0 } });
    [talk, spy].forEach((item, index) => expect(jobOdds(at.sim, at.me, item)!).toBeLessThan(good[index]));
  });
});

describe('护送', () => {
  const setup = (outcomes: boolean[]) => {
    const at = scene();
    const from = at.sim.settlement(at.issuer);
    const to = at.world.settlements.find((item) => item.province === at.away)!;
    from.stock.food = 100;
    to.stock.food = 5;
    const coins = totalCoins(at.world);
    const contract = take(at, { kind: 'escort', to: to.id, resource: 'food', quantity: 12 });
    expect(from.stock.food).toBe(88);
    expect(nextStep(at.sim, at.me, contract)).toBe(at.away);
    force(at.sim, 'jobs', outcomes);
    at.me.loc = at.away;
    return { ...at, from, to, coins };
  };
  it('平安到达，货物送达', () => {
    const { sim, me, to, world, coins } = setup([false]);
    settle(sim, me);
    expect(to.stock.food).toBe(17);
    expect(contractOf(sim, me.id)).toBeUndefined();
    expect(totalCoins(world)).toBe(coins);
  });
  it('击退劫匪也送达，名声更好', () => {
    const { sim, me, to } = setup([true, true]);
    settle(sim, me);
    expect(to.stock.food).toBe(17);
    expect(me.renown).toBe(120);
    expect(types(sim)).toContain('road_ambush');
  });
  it('敌不过劫匪则负伤，货物没了，算作失败', () => {
    const { sim, me, to, from, world, coins } = setup([true, false]);
    settle(sim, me);
    expect([to.stock.food, from.stock.food]).toEqual([5, 88]);
    expect(me.injuries).toHaveLength(1);
    expect(me.renown).toBe(80);
    expect(totalCoins(world)).toBe(coins);
  });
  it('中途放弃，货物退回', () => {
    const at = scene();
    const from = at.sim.settlement(at.issuer);
    from.stock.materials = 50;
    take(at, { kind: 'escort', to: at.world.settlements.find((item) => item.province === at.away)!.id, resource: 'materials', quantity: 6 });
    const world = must(at.world, { type: 'abandonContract' });
    expect(world.settlements.find((item) => item.id === at.issuer)!.stock.materials).toBe(50);
  });
});

describe('当地没有人接的差事', () => {
  it('附近缺钱又够本领的人赶来，到了才接；同时只来一个', () => {
    const { world, sim, home } = scene();
    // 近处的一省，路程在三个月以内。
    const away = content.provinces.map((item) => ({ id: item.id, months: findPath(content, home, item.id)?.months ?? 99 })).filter((item) => item.months > 0 && item.months <= 3 && world.settlements.some((entry) => entry.province === item.id))[0].id;
    const from = world.settlements.find((item) => item.province === away)!;
    const near = world.people.filter((person) => sim.age(person) >= 192 && person.id !== world.player.id);
    for (const person of near) Object.assign(person, { loc: home, coins: 20 });
    for (const person of near.slice(0, 2)) Object.assign(person, { coins: 0, vitality: 1000, renown: 0, skills: { ...person.skills, taijutsu: 900 } });
    for (const office of world.offices) office.holder = null;
    for (const item of world.institutions) item.roles = [];
    from.stock.food = 100;
    const to = world.settlements.find((item) => item.province !== away)!;
    const contract = createContract(sim, from.id, { kind: 'escort', to: to.id, resource: 'food', quantity: 12 }, 3, 20);
    contract.created = world.month - 3;
    const coming = (): Person[] => near.filter((person) => person.activity?.kind === 'travel' && person.activity.path.at(-1) === away);
    contractsMonth(sim);
    expect(coming()).toHaveLength(1);
    expect(contract.taker).toBeNull();
    contractsMonth(sim);
    expect(coming()).toHaveLength(1);
    const [person] = coming();
    Object.assign(person, { loc: away, activity: null });
    contractsMonth(sim);
    expect(contract.taker).toBe(person.id);
  });
});

describe('寻人', () => {
  it('扑空时得到新线索，找到后回来报信，托付的人感激你', () => {
    const at = scene();
    const { sim, me, world } = at;
    const [seeker, lost] = locals(world);
    const other = content.provinces.find((item) => item.id !== at.home && item.id !== at.away)!.id;
    lost.loc = other;
    const contract = take(at, { kind: 'search', person: lost.id, by: seeker.id, seen: at.away, found: false });
    expect(nextStep(sim, me, contract)).toBe(at.away);
    me.loc = at.away;
    settle(sim, me);
    expect(types(sim)).toContain('lead_found');
    expect(destination(sim, contract)).toBe(other);
    me.loc = other;
    settle(sim, me);
    expect(types(sim)).toContain('person_found');
    expect(nextStep(sim, me, contract)).toBe(at.home);
    me.loc = at.home;
    const { trust } = sim.relation(seeker.id, me.id);
    settle(sim, me);
    expect(contractOf(sim, me.id)).toBeUndefined();
    expect(sim.relation(seeker.id, me.id).trust).toBe(trust + 1500);
  });
  it('亲人自己回来了，合约撤回，不怪罪接下它的人', () => {
    const at = scene();
    const [seeker, lost] = locals(at.world);
    take(at, { kind: 'search', person: lost.id, by: seeker.id, seen: at.away, found: false });
    // 接下时人就在眼前，直接算找到；改回未找到以模拟后来重逢。
    if (at.world.contracts.length > 0) (at.world.contracts[0].goal as { found: boolean }).found = false;
    else createContract(at.sim, at.issuer, { kind: 'search', person: lost.id, by: seeker.id, seen: at.away, found: false }, 3, 12);
    const { renown } = at.me;
    contractsMonth(at.sim);
    expect(at.sim.events.find((event) => event.type === 'contract_ended')?.data.reason).toBe('reunited');
    expect(at.me.renown).toBe(renown);
  });
});

describe('调解', () => {
  const setup = () => {
    const at = scene();
    const [a, b] = locals(at.world);
    at.sim.relate(a.id, b.id, { rivalry: 4000 - at.sim.relation(a.id, b.id).rivalry });
    const contract = take(at, { kind: 'mediate', a: a.id, b: b.id });
    return { ...at, a, b, contract };
  };
  it('谈成了，怨怼只剩四分之一', () => {
    const { sim, me, a, b, contract } = setup();
    expect(nextStep(sim, me, contract)).toBe('work');
    force(sim, 'jobs', [true]);
    finishWork(sim, me, contract);
    expect(sim.relation(a.id, b.id).rivalry).toBe(1000);
    expect(contractOf(sim, me.id)).toBeUndefined();
  });
  it('谈不成可以再谈；有人不在时谈不了', () => {
    const { sim, me, a, contract } = setup();
    force(sim, 'jobs', [false]);
    finishWork(sim, me, contract);
    expect(contractOf(sim, me.id)).toBe(contract);
    expect(nextStep(sim, me, contract)).toBe('work');
    a.activity = { kind: 'travel', path: [me.loc, 'p2'], leg: 1, legLeft: 1, left: 1, total: 1, contract: null };
    expect(nextStep(sim, me, contract)).toBeNull();
  });
  it('当事人去世，合约作罢', () => {
    const { sim, me, a, world, contract } = setup();
    startWork(sim, me, contract);
    resolveDeaths(sim, [{ person: a, cause: 'age' }]);
    expect(contractOf(sim, me.id)).toBeUndefined();
    expect(me.activity).toBeNull();
    expect(problems(world, content)).toEqual([]);
  });
});

describe('追捕', () => {
  const setup = () => {
    const at = scene();
    const target = locals(at.world).find((person) => !at.world.offices.some((office) => office.holder === person.id))!;
    Object.assign(target, { renown: -200, vitality: 1000 });
    const contract = take(at, { kind: 'capture', person: target.id, seen: at.home });
    return { ...at, target, contract };
  };
  it('捉住即交付：罚钱、放人，名声的旧账算清一半', () => {
    const { sim, me, target, world } = setup();
    const coins = totalCoins(world);
    target.captive = { by: me.id, since: world.month };
    settle(sim, me);
    expect(target.captive).toBeNull();
    expect(target.renown).toBe(-100);
    expect(me.renown).toBe(125);
    expect(types(sim)).toEqual(expect.arrayContaining(['captive_released', 'sentenced', 'contract_completed']));
    expect(totalCoins(world)).toBe(coins);
    expect(problems(world, content)).toEqual([]);
  });
  it('玩家亲自动手，赢了当场交付', () => {
    let done = 0;
    for (let i = 0; i < 12; i += 1) {
      const { world, me, target } = setup();
      world.seed = `hunt-${i}`;
      Object.assign(me.attr, { str: 9000, agi: 9000, foc: 9000 });
      Object.assign(target.attr, { str: 1000, agi: 1000, foc: 1000 });
      world.player.orders = [{ when: 'always', action: 'restrain', threshold: 0, technique: null } as const, ...world.player.orders].slice(0, 7);
      const next = must(world, { type: 'fight', mode: 'hostile', objective: 'capture', allies: [], enemies: [target.id] });
      expect(problems(next, content)).toEqual([]);
      if (next.contracts.length === 0 && next.people[target.id].died === null) done += 1;
    }
    expect(done).toBeGreaterThan(0);
  });
  it('旁人也会追捕；打输了就此作罢', () => {
    const { sim, world, me, target, contract } = setup();
    const hunter = locals(world).find((person) => person.id !== target.id && sim.age(person) < 600)!;
    contract.taker = hunter.id;
    hunter.vitality = 1000;
    Object.assign(hunter.attr, { str: 0, agi: 0, foc: 0 });
    Object.assign(target.attr, { str: 9000, agi: 9000, foc: 9000 });
    Object.assign(target.skills, { taijutsu: 5000, ninjutsu: 5000 });
    for (let i = 0; i < 40 && world.contracts.includes(contract); i += 1) {
      world.month += 1;
      Object.assign(hunter, { vitality: 1000, energy: 1000 });
      Object.assign(target, { vitality: 1000, energy: 1000 });
      pursuitMonth(sim, () => 0);
    }
    expect(world.contracts).not.toContain(contract);
    expect(me.died).toBeNull();
  });
  it('人已被别人拿下，或成了受控角色，合约撤回', () => {
    const { sim, world, target, contract } = setup();
    world.player.id = target.id;
    contractsMonth(sim);
    expect(sim.events.find((event) => event.type === 'contract_ended')?.data.reason).toBe('withdrawn');
    expect(world.contracts).not.toContain(contract);
  });
});

describe('潜入', () => {
  const setup = (warden: boolean) => {
    const at = scene();
    const target = at.world.settlements.find((item) => item.province === at.away)!;
    const office = at.world.offices.find((item) => item.settlement === target.id)!;
    const guard = locals(at.world)[0];
    for (const item of at.world.offices) if (item.holder === guard.id) item.holder = null;
    office.holder = warden ? guard.id : null;
    guard.loc = at.away;
    const contract = take(at, { kind: 'infiltrate', settlement: target.id, done: false });
    at.me.loc = at.away;
    expect(nextStep(at.sim, at.me, contract)).toBe('work');
    return { ...at, target, guard, contract };
  };
  it('摸清底细后要回去报告，对方的威信受损', () => {
    const { sim, me, home, target, contract } = setup(true);
    const nation = sim.nationOf(target.id)!;
    const before = nation.legitimacy;
    force(sim, 'jobs', [true]);
    finishWork(sim, me, contract);
    expect(nextStep(sim, me, contract)).toBe(home);
    me.loc = home;
    settle(sim, me);
    expect(nation.legitimacy).toBe(Math.max(0, before - 200));
    expect(contractOf(sim, me.id)).toBeUndefined();
  });
  it('败露时，主事在场则被俘，不在则负伤逃出', () => {
    const caught = setup(true);
    force(caught.sim, 'jobs', [false]);
    startWork(caught.sim, caught.me, caught.contract);
    finishWork(caught.sim, caught.me, caught.contract);
    expect(caught.me.captive?.by).toBe(caught.guard.id);
    expect(caught.world.contracts).toEqual([]);
    expect(problems(caught.world, content)).toEqual([]);
    const fled = setup(false);
    force(fled.sim, 'jobs', [false]);
    finishWork(fled.sim, fled.me, fled.contract);
    expect(fled.me.captive).toBeNull();
    expect(fled.me.injuries).toHaveLength(1);
    expect(contractOf(fled.sim, fled.me.id)).toBe(fled.contract);
  });
});

it('差事取自实况，牵涉的人都在世且不是受控角色；每种都有说明，也能存盘', () => {
  const world = newWorld('openings');
  const seen = new Set<string>();
  const names = new Names(world, content);
  for (let i = 0; i < 480; i += 1) {
    const sim = new Sim(world, content);
    // 偶尔制造仇怨、恶名与短缺，好让每一种都出现。
    if (i % 60 === 0) for (const person of sim.living.slice(0, 12)) if (!sim.isPlayer(person)) person.renown = -300;
    if (i % 60 === 0) {
      world.settlements[0].stock.food = 200;
      world.settlements.find((item) => item.province !== world.settlements[0].province)!.stock.food = 0;
      const [a, b] = locals(world);
      if (b !== undefined) sim.relate(a.id, b.id, { rivalry: 6000 });
    }
    sim.w.month += 1;
    for (const settlement of world.settlements) for (const { goal, reward, months } of openings(sim, settlement)) {
      seen.add(goal.kind);
      expect(peopleIn(goal).every((id) => world.people[id].died === null && id !== world.player.id)).toBe(true);
      expect(reward > 0 && months > 0 && months < 40).toBe(true);
      const contract = { id: 'o1', issuer: settlement.id, goal, reward, escrow: reward, created: 0, deadline: 9, taker: null };
      expect(plain(world, contractText(names, contract))).not.toMatch(/undefined|未知|某人/);
      expect(demandText(new Names(sim.w, content), goal)).not.toContain('undefined');
      expect(worldSchema.safeParse({ ...world, contracts: [contract] }).success).toBe(true);
    }
    contractsMonth(sim);
    for (const person of sim.living) if (person.activity === null) settle(sim, person);
    if (seen.size === 5) break;
  }
  expect([...seen].sort()).toEqual(['capture', 'escort', 'infiltrate', 'mediate', 'search']);
});

it('出不起酬金的定居点不发布，不会中断这个月', () => {
  const costly = createContent({ ...BASE, rules: [{ ...BASE.rules[0], contractBP: 10000, courierReward: 10 }] });
  for (let i = 0; i < 30; i += 1) {
    const { world } = scene();
    world.seed = `poor-${i}`;
    for (const settlement of world.settlements) settlement.stock.coins = 12;
    const before = totalCoins(world);
    contractsMonth(new Sim(world, costly));
    expect(world.contracts.every((item) => item.escrow <= 12)).toBe(true);
    expect(totalCoins(world)).toBe(before);
  }
});

describe('主事发布特别的合约', () => {
  const stage = () => {
    const world = newWorld('post2');
    const at = world.settlements.find((item) => item.province === player(world).loc)!;
    const other = world.settlements.find((item) => item.province !== at.province)!;
    world.offices.find((item) => item.settlement === at.id)!.holder = world.player.id;
    world.contracts = [];
    at.stock.food = 200;
    other.stock.food = 0;
    const [a, b, c] = locals(world);
    const sim = new Sim(world, content);
    sim.relate(a.id, b.id, { rivalry: 6000 });
    c.renown = -300;
    return { world, sim, at, other, a, b, c };
  };
  const order = (at: string, goal: Contract['goal'], reward: number, months: number): Command => ({ type: 'createContract', settlement: at, goal, reward, months }) as Command;

  it('五种都由实情引出，能选的不止一桩；价钱与期限不能低过实情', () => {
    const { world, sim, at } = stage();
    const all = postings(sim, at);
    expect(new Set(all.map((item) => postingKey(item.goal))).size).toBe(all.length);
    const kinds = all.map((item) => item.goal.kind);
    for (const kind of ['escort', 'mediate', 'capture', 'infiltrate'] as const) expect(kinds).toContain(kind);
    expect(kinds.filter((kind) => kind === 'escort').length + kinds.filter((kind) => kind === 'infiltrate').length).toBeGreaterThan(1);
    for (const { goal, reward, months, least } of all) {
      expect(least).toBeLessThanOrEqual(months);
      expect(check(world, content, order(at.id, goal, reward, least)), postingKey(goal)).toBeNull();
      expect(check(world, content, order(at.id, goal, reward - 1, least))).toBe('REWARD_TOO_LOW');
      if (least > 1) expect(check(world, content, order(at.id, goal, reward, least - 1))).toBe('DEADLINE_TOO_SHORT');
      const done = execute(world, content, order(at.id, goal, reward, months));
      if (!done.ok) throw new Error(done.code);
      expect(problems(done.world, content)).toEqual([]);
      expect(totalCoins(done.world)).toBe(totalCoins(world));
      // 已经发出去的不能再发一份。
      expect(check(done.world, content, order(at.id, goal, reward, months)), postingKey(goal)).toBe('POSTING_UNAVAILABLE');
    }
  });
  it('没有的事不能编造；下落与数量以实情为准', () => {
    const { world, at, a, c } = stage();
    expect(check(world, content, order(at.id, { kind: 'capture', person: a.id, seen: a.loc }, 9, 20))).toBe('POSTING_UNAVAILABLE');
    expect(check(world, content, order(at.id, { kind: 'mediate', a: a.id, b: c.id }, 9, 20))).toBe('POSTING_UNAVAILABLE');
    const wrong = execute(world, content, order(at.id, { kind: 'capture', person: c.id, seen: 'p8' }, 9, 20));
    expect(wrong.ok && wrong.world.contracts[0].goal).toEqual({ kind: 'capture', person: c.id, seen: c.loc });
    const escort = postings(new Sim(world, content), at).find((item) => item.goal.kind === 'escort')!;
    const heavy = execute(world, content, order(at.id, { ...escort.goal, quantity: 999 } as Contract['goal'], 9, 20));
    expect(heavy.ok && heavy.world.settlements.find((item) => item.id === at.id)!.stock.food).toBe(188);
  });
  it('寻人能挑是哪一个亲人', () => {
    const { world, sim, at, a, b } = stage();
    const away = sim.living.filter((person) => person.loc === 'p2' && person.id !== world.player.id).slice(0, 2);
    [a, b].forEach((person, index) => { person.parents = [away[index].id]; person.beliefs = []; });
    world.relations = {};
    const lost = postings(sim, at).filter((item) => item.goal.kind === 'search').map((item) => postingKey(item.goal));
    expect(lost).toEqual(expect.arrayContaining([`search/${away[0].id}/${a.id}`, `search/${away[1].id}/${b.id}`]));
  });
});
