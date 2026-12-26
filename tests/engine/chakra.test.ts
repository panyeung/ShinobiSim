import { describe, expect, it } from 'vitest';
import { chakraMax, geneCap, techniqueCost, trainChakra } from '../../src/engine/systems/chakra';
import { Sim } from '../../src/engine/sim';
import { ENGINE_LINE, ENGINE_VERSION, type World } from '../../src/engine/types';
import { otherLine, upgrade } from '../../src/store/upgrade';
import { content, newWorld } from './helpers';

/** 抹掉查克拉，当作 1.12.0 写下的世界。 */
const older = (world: World): World => {
  const copy = structuredClone(world) as unknown as Record<string, unknown> & { people: Record<string, unknown>[] };
  delete copy.line;
  copy.engine = '1.12.0';
  for (const person of copy.people) {
    delete person.volume;
    delete person.control;
    delete person.chakra;
    const genes = person.genes as Record<string, unknown>;
    delete genes.volume;
    delete genes.control;
  }
  return copy as unknown as World;
};

describe('查克拉', () => {
  it('控制越高耗费越少，体术仍照原值', () => {
    const person = { ...newWorld().people[0] };
    const fire = content.techniques.find((item) => item.id === 't05')!;
    const punch = content.techniques.find((item) => item.id === 't01')!;
    expect(techniqueCost({ ...person, control: 0 }, fire)).toBe(75);
    expect(techniqueCost({ ...person, control: 5000 }, fire)).toBe(50);
    expect(techniqueCost({ ...person, control: 9000 }, fire)).toBe(30);
    expect(techniqueCost({ ...person, control: 0 }, punch)).toBe(punch.energy);
  });

  it('修忍术多长量，修幻术多长控制，长不过上限', () => {
    const world = newWorld();
    const sim = new Sim(world, content);
    const person = world.people.find((item) => sim.age(item) >= 240)!;
    person.genes.volume = [9000, 9000];
    person.genes.control = [9000, 9000];
    Object.assign(person, { volume: 1000, control: 1000 });
    trainChakra(sim, person, 'ninjutsu', false);
    expect(person.volume - 1000).toBeGreaterThan(person.control - 1000);
    Object.assign(person, { volume: 1000, control: 1000 });
    trainChakra(sim, person, 'genjutsu', false);
    expect(person.control - 1000).toBeGreaterThan(person.volume - 1000);
    Object.assign(person, { volume: 8999, control: 8999 });
    trainChakra(sim, person, 'ninjutsu', true);
    expect([person.volume, person.control]).toEqual([9000, 9000]);
  });

  it('旧存档补出的值每次一样，不超过上限', () => {
    const old = older(newWorld());
    const next = upgrade(old);
    expect(next).toEqual(upgrade(old));
    expect(next).toMatchObject({ engine: ENGINE_VERSION, line: ENGINE_LINE });
    for (const person of next.people) {
      expect(person.volume).toBeLessThanOrEqual(geneCap(person, 'volume'));
      expect(person.control).toBeLessThanOrEqual(geneCap(person, 'control'));
      expect(person.chakra).toBe(person.died === null ? chakraMax(person) : 0);
    }
  });

  it('另一条开发线的世界认得出来', () => {
    expect(otherLine({ engine: '1.13.0' })).toBe(true);
    expect(otherLine({ engine: '1.24.0' })).toBe(true);
    expect(otherLine({ engine: '1.12.0' })).toBe(false);
    expect(otherLine(newWorld())).toBe(false);
  });
});
