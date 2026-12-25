import { describe, expect, it } from 'vitest';
import { ADDITIONS, clanIds, NO_ADDITIONS, placeIds, withHomes, type Additions, type ClanAdd, type PlaceAdd } from '../../src/engine/additions';
import { execute } from '../../src/engine/commands';
import { BASE } from '../../src/engine/content';
import { problems } from '../../src/engine/invariants';
import { runMonth } from '../../src/engine/month';
import { createContent, hereOf, NO_MODS, viewOf, type Content } from '../../src/engine/registry';
import { findPath, Sim } from '../../src/engine/sim';
import type { World } from '../../src/engine/types';
import { hashOf } from '../../src/engine/util';
import { createWorld } from '../../src/engine/worldgen';

const place = (id: string, more: Partial<PlaceAdd> = {}): PlaceAdd => ({
  id, name: `${id}地`, desc: '一片空地。', terrain: '沙洲', roads: [{ to: 'p2', months: 1 }, { to: 'p8', months: 2 }],
  town: { name: `${id}镇`, nation: 'n1', clan: 'c2', food: 30, materials: 10, foodMade: 9, foodUsed: 7, materialsMade: 3, materialsUsed: 3 }, ...more,
});
const clan = (id: string, home: string): ClanAdd => ({
  id, name: `${id}氏`, desc: '撑船为生。', home, bloodline: { name: `${id}血`, desc: '会水。', skill: 'genjutsu' },
  art: { name: `${id}招`, desc: '竹篙一点。', skill: 'taijutsu', minXp: 100, energy: 40, hit: 0, power: 20, distances: [0], area: 'leg' },
});
const own = { ...place('甲').town!, nation: 'own', clan: 'c-甲' };
const PAIR: Partial<Additions> = { places: [place('甲', { town: own })], clans: [clan('甲', 's-甲')] };
const made = (more: Partial<Additions>, native: Partial<Additions> = {}): Content => createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, ...more } }, { ...NO_ADDITIONS, ...native });
const start = (content: Content, seed = 'a'): World => createWorld(content, { seed, start: 0, scenario: null })!.world;
const run = (world: World, content: Content, months: number): void => { for (let i = 0; i < months; i += 1) runMonth(new Sim(world, content)); };

describe('由内容写成的地方与家族', () => {
  it('内置的不改内容指纹；没有添加时模组的指纹也不变', () => {
    expect(createContent().hash).toBe(createContent(BASE, NO_MODS, NO_ADDITIONS).hash);
    const { places: _places, clans: _clans, institutions: _institutions, knowledge: _knowledge, pacts: _pacts, paths: _paths, ...old } = NO_ADDITIONS;
    expect(made({}).hash).toBe(hashOf({ data: BASE, extra: { ...NO_MODS, additions: old } }));
    expect(made(PAIR).hash).not.toBe(made({}).hash);
  });

  it('模组的总在：省、路、镇子、国家、家族、血脉与秘传都接得上', () => {
    const content = made(PAIR);
    const world = start(content);
    const { c } = new Sim(world, content);
    expect(world.provinces).toEqual([...BASE.provinces.map((item) => item.id), 'p-甲']);
    expect(findPath(c, 'p-甲', 'p3')).toEqual({ path: ['p-甲', 'p2', 'p3'], months: 2 });
    const family = world.people.filter((person) => person.clan === 'c-甲');
    expect(family).toHaveLength(17);
    expect(family.every((person) => person.loc === 'p-甲')).toBe(true);
    expect(family.some((person) => person.bloodline === 'l-甲') && family.some((person) => person.techniques.includes('t-甲.art'))).toBe(true);
    expect(world.people.some((person) => person.clan !== 'c-甲' && person.techniques.includes('t-甲.art'))).toBe(false);
    const nation = world.nations.find((item) => item.members.includes('s-甲'))!;
    expect(nation).toMatchObject({ capital: 's-甲', clan: 'c-甲', members: ['s-甲'], ruler: world.clans.find((item) => item.id === 'c-甲')!.leader });
    expect(world.nations).toHaveLength(3);
    expect(world.offices.find((item) => item.settlement === 's-甲')!.holder).not.toBeNull();
    expect(problems(world, content)).toEqual([]);
    run(world, content, 240);
    expect(problems(world, content)).toEqual([]);
  });

  it('寄居的家族住在别族的镇子上；归入旧国的镇子由旧家族分出人去住', () => {
    const content = made({ places: [place('乙')], clans: [clan('丙', 's5')] });
    const world = start(content);
    expect(new Set(world.people.filter((person) => person.clan === 'c-丙').map((person) => person.loc))).toEqual(new Set(['p5']));
    expect(world.people.some((person) => person.clan === 'c2' && person.loc === 'p-乙')).toBe(true);
    expect(world.nations).toHaveLength(2);
    expect(problems(world, content)).toEqual([]);
  });

  it('荒地可以走去，也可以后来有人建村', () => {
    const content = made({ places: [place('丁', { town: null })] });
    const world = start(content);
    const me = world.people[world.player.id!];
    me.loc = 'p2';
    me.activity = null;
    const gone = execute(world, content, { type: 'travel', to: 'p-丁' });
    expect(gone.ok).toBe(true);
    if (!gone.ok) return;
    run(gone.world, content, 1);
    expect(gone.world.people[me.id].loc).toBe('p-丁');
    expect(problems(gone.world, content)).toEqual([]);
  });

  it('内置的抽一处地方；它带来了新家族就不再另抽，彼此所需的一起来', () => {
    const native = { places: [place('甲', { town: own }), place('乙'), place('丁', { town: null })], clans: [clan('甲', 's-甲'), clan('丙', 's5')] };
    const content = made({}, native);
    const seen = new Set<string>();
    for (let seed = 0; seed < 24; seed += 1) {
      const world = start(content, `s${seed}`);
      const [lands, families] = [world.provinces.slice(8), world.clans.slice(4).map((item) => item.id)];
      expect(families).toHaveLength(1);
      expect(lands.length).toBeGreaterThanOrEqual(1);
      expect(lands.length).toBeLessThanOrEqual(2);
      expect(lands.includes('p-甲')).toBe(families.includes('c-甲'));
      expect(problems(world, content)).toEqual([]);
      seen.add([...lands, ...families].join());
    }
    expect(seen.size).toBeGreaterThan(3);
    expect(start(content, 's1')).toEqual(start(content, 's1'));
    expect(withHomes(native, ['c-甲']).sort()).toEqual(['c-甲', 'p-甲']);
    expect(withHomes(native, ['c-丙', 'p1'])).toEqual(['c-丙']);
  });

  it('别的世界才有的，这个世界里一样也看不见', () => {
    const content = made({}, PAIR);
    const world = start(content);
    // 当成旧存档升级来的：没有新地方，也没有新家族。
    const plain = start(made({}));
    const view = viewOf(content, hereOf(plain));
    expect(view.provinces.map((item) => item.id)).toEqual(BASE.provinces.map((item) => item.id));
    expect(view.routes).toHaveLength(BASE.routes.length);
    expect([view.settlements.length, view.clans.length, view.bloodlines.length, view.techniques.length]).toEqual([6, 4, 4, BASE.techniques.length]);
    expect(findPath(view, 'p2', 'p-甲')).toBeNull();
    expect(viewOf(content, hereOf(plain))).toBe(view);
    expect(viewOf(view, hereOf(plain))).toBe(view);
    expect(view.hash).toBe(content.hash);
    expect(world.provinces).toContain('p-甲');
  });

  it('只在没抽到的地方出没的异兽与秘境不放进来；有别处可去的只去别处', () => {
    const beast = (id: string, provinces: string[]) => ({ id, name: id, desc: '背上长草。', provinces, might: 4000 });
    const creatures = [beast('只此', ['p-甲']), beast('别处', ['p-甲', 'p3'])];
    const without = start(made({}, { creatures }));
    expect(without.creatures.map((item) => item.id).filter((id) => id.startsWith('x-'))).toEqual(['x-别处']);
    expect(without.creatures.find((item) => item.id === 'x-别处')!.province).toBe('p3');
    const content = made(PAIR, { creatures });
    const world = start(content);
    expect(world.creatures.find((item) => item.id === 'x-只此')!.province).toBe('p-甲');
    run(world, content, 24);
    expect(problems(world, content)).toEqual([]);
  });

  it('省与家族对不上时会被查出来', () => {
    const content = made(PAIR);
    const broken = (change: (world: World) => void): string[] => { const world = start(content); change(world); return problems(world, content); };
    expect(broken((world) => { world.provinces.push('p-无'); })).toContain('省份无效');
    expect(broken((world) => { world.provinces = world.provinces.filter((id) => id !== 'p3'); }).join()).toContain('省份无效');
    expect(broken((world) => { world.clans = world.clans.filter((item) => item.id !== 'c-甲'); }).join()).toContain('家族');
  });

  it('自带的内容放进世界，满配的模组也装得下', () => {
    const content = createContent();
    for (const seed of ['x', 'y', 'z']) {
      const world = start(content, seed);
      expect(world.provinces.length).toBe(8 + withHomes(ADDITIONS, [...world.provinces, ...world.clans.map((item) => item.id)]).filter((id) => id.startsWith('p-')).length);
      expect(problems(world, content)).toEqual([]);
    }
    const full = createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, places: [place('甲', { town: own }), place('乙'), place('戊', { town: { ...own, name: '戊镇', clan: 'c-戊' } })], clans: [clan('甲', 's-甲'), clan('戊', 's-戊')] } });
    const world = start(full);
    run(world, full, 120);
    expect(problems(world, full)).toEqual([]);
    expect(placeIds('甲').province).toBe('p-甲');
    expect(clanIds('甲').clan).toBe('c-甲');
  });
});
