import { describe, expect, it } from 'vitest';
import { ADDITIONS, NO_ADDITIONS, pactId, pathId, type Additions, type CreatureAdd, type PactAdd, type PathAdd } from '../../src/engine/additions';
import { execute } from '../../src/engine/commands';
import { BASE } from '../../src/engine/content';
import { problems } from '../../src/engine/invariants';
import { runMonth } from '../../src/engine/month';
import { createContent, NO_MODS, type Content } from '../../src/engine/registry';
import { Sim } from '../../src/engine/sim';
import { guardOf, orderOf } from '../../src/engine/systems/gives';
import { makePact, pactProblem, pactsMonth } from '../../src/engine/systems/pacts';
import { awakeningsMonth, lacking, power } from '../../src/engine/systems/supernatural';
import type { Person, World } from '../../src/engine/types';
import { createWorld } from '../../src/engine/worldgen';
import { upgrade } from '../../src/store/upgrade';

const pact = (id: string, more: Partial<PactAdd> = {}): PactAdd => ({ id, name: `${id}约`, desc: '每月留一碗饭。', patron: 'creature', with: null, resource: 'food', tithe: 2, term: 12, power: 200, gives: { materials: 2 }, ...more });
const path = (id: string, more: Partial<PathAdd> = {}): PathAdd => ({ id, name: `${id}路`, desc: '雪落在肩上不化。', asks: [{ holds: 'warding' }], grants: { power: 300, vigor: 40 }, prime: 24, ...more });
const beast: CreatureAdd = { id: '兽', name: '试兽', desc: '背上长着芦苇。', provinces: ['p1'], might: 5000 };
const made = (more: Partial<Additions>, native: Partial<Additions> = {}): Content => createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, ...more } }, { ...NO_ADDITIONS, ...native });
const start = (content: Content, seed = 'a'): World => createWorld(content, { seed, start: 0, scenario: null })!.world;
/** 主事与一只就在当地、正想立约的异兽。 */
const ready = (content: Content): { world: World; sim: Sim; me: Person; at: string } => {
  const world = start(content);
  const sim = new Sim(world, content);
  const { holder, settlement } = world.offices[0];
  const me = world.people[holder!];
  Object.assign(world.creatures[0], { province: me.loc, goal: 'seek_pact', alive: true });
  return { world, sim, me, at: settlement };
};
const arm = (world: World, me: Person, capability: string, content: Content): void => {
  const item = world.artifacts.find((entry) => content.get('artifacts', entry.id).capability === capability)!;
  item.holder = { kind: 'person', id: me.id };
};

describe('由内容写成的契约', () => {
  it('守约时立约的人得异力，供奉之地得好处；失约就都没有', () => {
    const content = made({ pacts: [pact('甲', { gives: { materials: 2, guard: 5 } })] });
    const { world, sim, me, at } = ready(content);
    const before = [power(sim, me), guardOf(sim, world.nations.find((item) => item.members.includes(at))!)];
    expect(pactProblem(sim, me, pactId('甲'), world.creatures[0].id, at)).toBeNull();
    makePact(sim, me, pactId('甲'), world.creatures[0].id, at);
    expect(power(sim, me)).toBe(before[0] + 200);
    expect(guardOf(sim, world.nations.find((item) => item.members.includes(at))!)).toBe(before[1] + 5);
    const { stock } = sim.settlement(at);
    Object.assign(stock, { food: 50, materials: 10 });
    pactsMonth(sim);
    expect(stock).toMatchObject({ food: 48, materials: 12 });
    stock.food = 0;
    pactsMonth(sim);
    expect(stock.materials).toBe(12);
    expect(power(sim, me)).toBe(before[0]);
    expect(guardOf(sim, world.nations.find((item) => item.members.includes(at))!)).toBe(before[1]);
  });

  it('合法性只在供奉之地是国都时才算', () => {
    const content = made({ pacts: [pact('甲', { gives: { order: 40 } })] });
    const { world, sim, me, at } = ready(content);
    const nation = world.nations.find((item) => item.members.includes(at))!;
    const before = orderOf(sim, nation);
    makePact(sim, me, pactId('甲'), world.creatures[0].id, at);
    expect(orderOf(sim, nation) - before).toBe(nation.capital === at ? 40 : 0);
  });

  it('只能与说定的那一个立；这个世界没有的契约立不了', () => {
    const content = made({ creatures: [beast], pacts: [pact('甲', { with: 'x-兽' })] }, { pacts: [pact('乙'), pact('丙')] });
    const { world, sim, me, at } = ready(content);
    expect(pactProblem(sim, me, pactId('甲'), world.creatures[0].id, at)).toBe('PACT_PATRON_UNAVAILABLE');
    Object.assign(world.creatures.find((item) => item.id === 'x-兽')!, { province: me.loc, goal: 'seek_pact' });
    expect(pactProblem(sim, me, pactId('甲'), 'x-兽', at)).toBeNull();
    const absent = [pactId('乙'), pactId('丙')].find((id) => !world.vows.includes(id))!;
    expect(world.vows).toHaveLength(BASE.pacts.length + 2);
    expect(pactProblem(sim, me, absent, world.creatures[0].id, at)).toBe('PACT_PATRON_UNAVAILABLE');
    Object.assign(world.player, { id: me.id, chosen: true });
    expect(execute(world, content, { type: 'offerPact', kind: absent, patron: world.creatures[0].id, settlement: at }).ok).toBe(false);
  });

  it('旁人会立，也守得住；有没有新契约，自带那几种的随机流都不变', () => {
    const content = made({ pacts: [pact('甲', { gives: { guard: 4 } })] });
    const world = start(content, 'vow');
    let count = 0;
    for (let month = 0; month < 480; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      count += sim.events.filter((event) => event.type === 'pact_made' && event.data.kind === pactId('甲')).length;
      if (month % 24 === 0) expect(problems(world, content)).toEqual([]);
    }
    expect(count).toBeGreaterThan(0);
    const [plain, more] = [start(made({}), 'same'), start(content, 'same')];
    expect(more.rng).toEqual(plain.rng);
    expect(more.people).toEqual(plain.people);
  });
});

describe('由内容写成的觉醒之路', () => {
  it('要的都有了才可能觉醒；鼎盛时每月得好处，过了就衰退，再过同样久消失', () => {
    const content = made({ paths: [path('甲', { asks: [{ holds: 'warding' }, { skill: { skill: 'taijutsu', xp: 600 } }] })] });
    const { world, sim, me } = ready(content);
    const def = content.get('paths', pathId('甲'));
    me.skills.taijutsu = 0;
    expect(lacking(sim, me, def)).toHaveLength(2);
    arm(world, me, 'warding', content);
    expect(lacking(sim, me, def)).toEqual([{ skill: { skill: 'taijutsu', xp: 600 } }]);
    me.skills.taijutsu = 600;
    expect(lacking(sim, me, def)).toEqual([]);
    for (let i = 0; i < 400 && !world.awakenings.some((item) => item.person === me.id); i += 1) awakeningsMonth(new Sim(world, content));
    const mine = world.awakenings.find((item) => item.person === me.id)!;
    expect(mine).toMatchObject({ path: pathId('甲'), active: true });
    mine.wear = 0;
    const held = power(sim, me);
    Object.assign(me, { vitality: 500, injuries: [], conditions: [] });
    awakeningsMonth(new Sim(world, content));
    expect(me.vitality).toBe(540);
    mine.wear = 23;
    const month = new Sim(world, content);
    awakeningsMonth(month);
    expect(month.events.map((event) => event.type)).toContain('awakening_weakened');
    expect(power(sim, me)).toBe(held - 300);
    expect(me.vitality).toBe(540);
    mine.wear = 47;
    awakeningsMonth(new Sim(world, content));
    expect(mine.active).toBe(false);
  });

  it('一条路至多两人，不占自带那三条的名额', () => {
    const content = made({ paths: [path('甲')] });
    const { world } = ready(content);
    const adults = new Sim(world, content).living.slice(0, 3);
    world.awakenings = BASE.paths.flatMap((item, index) => [0, 1].map((offset) => ({ person: world.people.length - 1 - index * 2 - offset, path: item.id, achieved: 0, wear: 0, active: true })));
    const items = world.artifacts.filter((item) => content.get('artifacts', item.id).capability === 'warding');
    for (let i = 0; i < 1500; i += 1) {
      items[0].holder = { kind: 'person', id: adults[i % 3].id };
      awakeningsMonth(new Sim(world, content));
    }
    expect(world.awakenings.filter((item) => item.path === pathId('甲'))).toHaveLength(2);
    expect(world.awakenings).toHaveLength(8);
  });

  it('只抽走得通的路；路需要的契约一起来', () => {
    const native = { pacts: [pact('甲'), pact('乙')], paths: [path('有', { asks: [{ pact: pactId('乙') }] }), path('无', { asks: [{ artifact: 'a-没有' }] }), path('缺', { asks: [{ pact: pactId('甲') }, { knowledge: 'k-没有' }] })] };
    const content = createContent(BASE, NO_MODS, { ...NO_ADDITIONS, ...native });
    for (let seed = 0; seed < 8; seed += 1) {
      const world = start(content, String(seed));
      expect(world.paths.slice(BASE.paths.length)).toEqual([pathId('有')]);
      expect(world.vows.slice(BASE.pacts.length)).toEqual([pactId('乙')]);
      expect(problems(world, content)).toEqual([]);
    }
  });

  it('内置的样例在长期推演里始终一致', () => {
    const content = createContent();
    const world = start(content, 'built');
    expect(world.vows.length + world.paths.length).toBe(BASE.pacts.length + BASE.paths.length + Math.min(1, ADDITIONS.pacts.length) + Math.min(1, ADDITIONS.paths.length));
    for (let month = 0; month < 360; month += 1) {
      runMonth(new Sim(world, content));
      if (month % 24 === 0) expect(problems(world, content)).toEqual([]);
    }
  });

  it('1.11.0 的旧档补上自带的契约与觉醒之路，省份照旧', () => {
    const content = createContent();
    const world = start(content, 'old');
    const { vows: _vows, paths: _paths, ...rest } = structuredClone(world);
    const next = upgrade({ ...rest, engine: '1.11.0' } as unknown as World);
    expect(next).toMatchObject({ provinces: world.provinces, vows: BASE.pacts.map((item) => item.id), paths: BASE.paths.map((item) => item.id) });
    expect(problems(next as World, content)).toEqual([]);
  });
});
