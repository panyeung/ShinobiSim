import { describe, expect, it } from 'vitest';
import { ADDITIONS, creatureId, NO_ADDITIONS, DRAWN, siteIds, techniqueId, type Additions } from '../../src/engine/additions';
import { BASE } from '../../src/engine/content';
import { problems } from '../../src/engine/invariants';
import { runMonth } from '../../src/engine/month';
import { createContent, NO_MODS } from '../../src/engine/registry';
import { Sim } from '../../src/engine/sim';
import { createWorld } from '../../src/engine/worldgen';

const MINE: Additions = {
  techniques: [{ id: 'mod-t:sweep', name: '试招', desc: '先退一步再上前。', skill: 'taijutsu', minXp: 0, energy: 30, hit: 0, power: 10, distances: [0], area: 'arm', clan: null }],
  creatures: [{ id: 'mod-t:beast', name: '试兽', desc: '背上长着一丛芦苇。', provinces: ['p2'], might: 5000 }],
  sites: [{ id: 'mod-t:site', name: '试窟', desc: '洞口挂着一层水。', provinces: ['p2'], ward: 3000, held: { name: '试碗', desc: '碗里总有半碗水。', capability: 'warding' }, relic: { name: '试灯', desc: '吹不灭也点不着。', capability: 'insight' }, realm: { name: '试界', desc: '里面只有回声。', relic: null } }],
  institutions: [], knowledge: [], places: [], clans: [], pacts: [], paths: [],
};
const world = (content: ReturnType<typeof createContent>, seed: string) => createWorld(content, { seed, start: 0, scenario: null })!.world;

describe('新添的招式、异兽与秘境', () => {
  it('内置的不改内容指纹，模组的才改', () => {
    expect(createContent().hash).toBe(createContent(BASE, NO_MODS, NO_ADDITIONS).hash);
    expect(createContent(BASE, { ...NO_MODS, additions: MINE }).hash).not.toBe(createContent().hash);
  });

  it('自带的位置不受影响，新添的按种子抽取，模组的全都在', () => {
    const [bare, full] = [createContent(BASE, NO_MODS, NO_ADDITIONS), createContent(BASE, { ...NO_MODS, additions: MINE }, { ...ADDITIONS, places: [], clans: [] })];
    for (const seed of ['a', 'b', 'c']) {
      const [one, two] = [world(bare, seed), world(full, seed)];
      for (const { id } of BASE.ruins) expect(two.ruins.find((item) => item.id === id)).toMatchObject({ province: one.ruins.find((item) => item.id === id)!.province });
      expect(two.creatures.length).toBe(BASE.creatures.length + Math.min(DRAWN.creatures, ADDITIONS.creatures.length) + 1);
      expect(two.ruins.length).toBe(BASE.ruins.length + Math.min(DRAWN.sites, ADDITIONS.sites.length) + 1);
      expect(two.realms.map((item) => item.id).sort()).toEqual(two.ruins.map((item) => full.get('ruins', item.id).realm).sort());
      expect(two.creatures.some((item) => item.id === creatureId('mod-t:beast') && item.province === 'p2')).toBe(true);
      expect(world(full, seed)).toEqual(two);
    }
  });

  it('推演多年仍然一致，练到门槛就会新招', () => {
    const content = createContent(BASE, { ...NO_MODS, additions: MINE });
    const state = world(content, 'long');
    for (let month = 0; month < 360; month += 1) runMonth(new Sim(state, content));
    expect(problems(state, content)).toEqual([]);
    expect(state.people.some((person) => person.techniques.includes(techniqueId('mod-t:sweep')))).toBe(true);
    expect(state.ruins.some((item) => item.id === siteIds('mod-t:site').ruin)).toBe(true);
  });
});
