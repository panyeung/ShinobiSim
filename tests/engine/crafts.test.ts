import { describe, expect, it } from 'vitest';
import { ADDITIONS, blueprintId, DRAWN, expand, NO_ADDITIONS, withNeeds, type Additions, type InstitutionAdd, type KnowledgeAdd } from '../../src/engine/additions';
import { execute } from '../../src/engine/commands';
import { BASE, type Gives } from '../../src/engine/content';
import { problems } from '../../src/engine/invariants';
import { runMonth } from '../../src/engine/month';
import { createContent, NO_MODS, type Content } from '../../src/engine/registry';
import { Sim } from '../../src/engine/sim';
import { institutionProblem, researchProblem, strength } from '../../src/engine/systems/civics';
import { givesOf, giveMonth, orderOf, TEACH_CAP, wants } from '../../src/engine/systems/gives';
import { holds } from '../../src/engine/systems/rules';
import type { Institution, World } from '../../src/engine/types';
import { hashOf } from '../../src/engine/util';
import { createWorld } from '../../src/engine/worldgen';

const house = (id: string, gives: Gives, more: Partial<InstitutionAdd> = {}): InstitutionAdd => ({ id, name: `试${id}`, desc: '门口挂着一串干椒。', posts: ['管事'], career: 'artisan', food: 10, materials: 0, upkeep: 1, needs: null, gives, ...more });
const study = (id: string, helps: KnowledgeAdd['helps'], more: Partial<KnowledgeAdd> = {}): KnowledgeAdd => ({ id, name: `学${id}`, desc: '写在一张旧皮子上。', needs: [], points: 40, materials: 1, helps, ...more });
const made = (more: Partial<Additions>): Content => createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, ...more } }, NO_ADDITIONS);
const start = (content: Content, seed = 'craft'): World => createWorld(content, { seed, start: 0, scenario: null })!.world;
const build = (world: World, blueprint: string, settlement = 's1'): Institution => {
  const item: Institution = { id: `i${900 + world.institutions.length}`, blueprint, settlement, status: 'active', founded: 0, roles: [null], unpaid: 0, vacant: 0, declining: 0 };
  world.institutions.push(item);
  return item;
};

describe('新世界里有哪些', () => {
  it('内置的按种子抽几样，连同所需的一起；自带的总在', () => {
    const content = createContent();
    for (const seed of ['a', 'b', 'c']) {
      const world = start(content, seed);
      expect(world.blueprints.slice(0, 6)).toEqual(BASE.blueprints.map((item) => item.id));
      expect(world.blueprints.length - 6).toBeGreaterThanOrEqual(Math.min(DRAWN.institutions, ADDITIONS.institutions.length));
      expect(problems(world, content)).toEqual([]);
      expect(start(content, seed)).toEqual(world);
    }
  });
  it('选一样就带上它要的一整串，绕成一圈也会停', () => {
    const all = expand({ ...NO_ADDITIONS, institutions: [house('a', { food: 1 }, { needs: 'k-one' }), house('b', { food: 1 })], knowledge: [study('one', null, { needs: ['k-two', 'k05'] }), study('two', { at: 'b-b', gives: { calm: 10 } })] });
    expect(withNeeds(all, ['b-a'])).toEqual(['b-a', 'k-one', 'k-two', 'b-b']);
    expect(withNeeds(all, ['b-b'])).toEqual(['b-b']);
    const round = expand({ ...NO_ADDITIONS, institutions: [], knowledge: [study('x', null, { needs: ['k-y'] }), study('y', null, { needs: ['k-x'] })] });
    expect(withNeeds(round, ['k-x'])).toEqual(['k-x', 'k-y']);
  });
  it('没有抽到的办不了，也研究不了', () => {
    const content = made({ institutions: [house('a', { food: 1 })], knowledge: [study('one', null)] });
    const world = start(content);
    world.blueprints = world.blueprints.filter((id) => id !== 'b-a');
    world.knowledge = world.knowledge.filter((item) => item.id !== 'k-one');
    const sim = new Sim(world, content);
    expect(institutionProblem(sim, world.settlements[0], 'b-a', world.people[0])).toBe('BLUEPRINT_ABSENT');
    expect(researchProblem(sim, world.people[0], build(world, 'academy'), 'k-one')).toBe('KNOWLEDGE_NOT_RESEARCHABLE');
  });
  it('不加新东西时内容指纹照旧，也不动用新的随机流', () => {
    const old = { techniques: [], creatures: [{ id: 'mod-t:beast', name: '试兽', desc: '背上长着一丛芦苇。', provinces: ['p2'], might: 5000 }], sites: [] };
    expect(createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, ...old } }).hash).toBe(hashOf({ data: BASE, extra: { ...NO_MODS, additions: old } }));
    const content = made({});
    const world = start(content);
    for (let month = 0; month < 60; month += 1) runMonth(new Sim(world, content));
    expect(Object.keys(world.rng)).not.toContain('crafts');
  });
});

describe('制度与学问的作用', () => {
  const content = made({
    institutions: [house('full', { food: 2, materials: 1 }), house('care', { vigor: 40, calm: 20 }), house('school', { teach: { skill: 'craft', xp: 4 } }), house('gate', { guard: 5 }), house('hall', { order: 60 })],
    knowledge: [study('more', { at: 'granary', gives: { food: 1 } }), study('deep', { at: 'b-full', gives: { calm: 10 } })],
  });
  it('产出进存量，不超过上限', () => {
    const world = start(content);
    const at = world.settlements[0];
    at.stock = { food: 998, materials: 5, coins: at.stock.coins };
    giveMonth(new Sim(world, content), at, givesOf(new Sim(world, content), build(world, 'b-full')));
    expect(at.stock).toMatchObject({ food: 999, materials: 6 });
  });
  it('只惠及同省在场的人；教到入门为止', () => {
    const world = start(content);
    const at = world.settlements[0];
    const sim = new Sim(world, content);
    const [near, far] = [sim.living.find((person) => person.loc === at.province && sim.age(person) >= 192 && person.activity?.kind !== 'travel')!, sim.living.find((person) => person.loc !== at.province && person.activity?.kind !== 'travel')!];
    for (const person of [near, far]) { Object.assign(person, { vitality: 500, stress: 300, injuries: [] }); person.skills.craft = TEACH_CAP - 3; }
    giveMonth(sim, at, givesOf(sim, build(world, 'b-care')));
    giveMonth(sim, at, givesOf(sim, build(world, 'b-school')));
    giveMonth(sim, at, givesOf(sim, world.institutions.at(-1)!));
    expect(near).toMatchObject({ vitality: 540, stress: 280 });
    expect(near.skills.craft).toBe(TEACH_CAP);
    expect(far).toMatchObject({ vitality: 500, stress: 300 });
    expect(far.skills.craft).toBe(TEACH_CAP - 3);
  });
  it('兵力算全国的，合法性只算国都的，荒废的都不算', () => {
    const world = start(content);
    const nation = world.nations.find((item) => item.members.length > 1)!;
    const sim = new Sim(world, content);
    const away = nation.members.find((id) => id !== nation.capital)!;
    const before = strength(sim, nation, false, false);
    const gate = build(world, 'b-gate', away);
    const hall = build(world, 'b-hall', away);
    expect(strength(sim, nation, false, false)).toBe(before + 5);
    expect(orderOf(sim, nation)).toBe(0);
    hall.settlement = nation.capital;
    expect(orderOf(sim, nation)).toBe(60);
    gate.status = hall.status = 'declining';
    expect(strength(sim, nation, false, false)).toBe(before);
    expect(orderOf(sim, nation)).toBe(0);
  });
  it('学问有人懂得时才帮忙，失传就没有了', () => {
    const world = start(content);
    const sim = new Sim(world, content);
    const [granary, full] = [build(world, 'granary'), build(world, 'b-full')];
    expect(givesOf(sim, granary)).toEqual([]);
    for (const id of ['k-more', 'k-deep']) world.knowledge.find((item) => item.id === id)!.status = 'known';
    expect(givesOf(sim, granary)).toEqual([{ food: 1 }]);
    expect(givesOf(sim, full)).toEqual([{ food: 2, materials: 1 }, { calm: 10 }]);
    world.knowledge.find((item) => item.id === 'k-deep')!.status = 'lost';
    expect(givesOf(sim, full)).toHaveLength(1);
  });
  it('用不着就不办', () => {
    const world = start(content);
    const sim = new Sim(world, content);
    const at = world.settlements[0];
    at.stock.food = 150;
    expect(wants(sim, at, { food: 2 })).toBe(false);
    at.stock.food = 60;
    expect(wants(sim, at, { food: 2 })).toBe(true);
    for (const person of world.people) person.stress = 0;
    expect(wants(sim, at, { calm: 20 })).toBe(false);
  });
  it('条件认得同省的机构', () => {
    const world = start(content);
    const sim = new Sim(world, content);
    const person = sim.living.find((item) => item.loc === world.settlements[0].province)!;
    const when = { near_institution: { institution: 'b-gate' } };
    expect(holds(sim, when, person)).toBe(false);
    const gate = build(world, 'b-gate');
    expect(holds(sim, when, person)).toBe(true);
    gate.status = 'declining';
    expect(holds(sim, when, person)).toBe(false);
  });
});

describe('旁人与玩家', () => {
  it('推演百年仍然一致，旁人办得起来，每个地方至多一种', () => {
    const content = made({ institutions: [house('a', { calm: 20, vigor: 20 }), house('b', { food: 1 }, { needs: 'k-one' })], knowledge: [study('one', null, { points: 24 })] });
    const world = start(content, 'long');
    const seen = new Set<string>();
    for (let month = 0; month < 720; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      for (const { type, data } of sim.events) if (type === 'institution_founded' || type === 'knowledge_invented') seen.add(String(data.blueprint ?? data.knowledge));
      if (month % 12 !== 0) continue;
      expect(problems(world, content)).toEqual([]);
      const crafts = world.institutions.filter((item) => item.blueprint.startsWith('b-')).map((item) => item.settlement);
      expect(new Set(crafts).size).toBe(crafts.length);
    }
    expect([...seen]).toContain('b-a');
    expect([...seen]).toContain('k-one');
  });
  it('玩家做主事也能办，不受一地一种的限制', () => {
    const content = made({ institutions: [house('a', { calm: 20 }), house('b', { food: 1 }, { needs: 'k-one' })], knowledge: [study('one', null)] });
    const world = start(content);
    const at = world.settlements[0];
    world.offices.find((item) => item.settlement === at.id)!.holder = world.player.id;
    for (const other of world.offices) if (other.settlement !== at.id && other.holder === world.player.id) other.holder = null;
    at.stock = { ...at.stock, food: 200, materials: 50 };
    const found = (state: World, blueprint: string) => execute(state, content, { type: 'foundInstitution', settlement: at.id, blueprint });
    const first = found(world, blueprintId('a'));
    if (!first.ok) throw new Error(first.code);
    expect(found(first.world, 'b-b')).toMatchObject({ ok: false, code: 'BLUEPRINT_LOCKED' });
    first.world.knowledge.find((item) => item.id === 'k-one')!.status = 'known';
    expect(found(first.world, 'b-b').ok).toBe(true);
  });
});
