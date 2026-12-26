import { describe, expect, it } from 'vitest';
import { chakraMax, controlShort, hitBonus, shortHit, techniqueCost } from '../../src/engine/systems/chakra';
import { gradeOf } from '../../src/engine/systems/grade';
import { otherLine, upgrade } from '../../src/store/upgrade';
import { ENGINE_LINE, ENGINE_VERSION } from '../../src/engine/types';
import { content, newWorld } from './helpers';

const art = (id: string) => content.techniques.find((item) => item.id === id)!;

describe('招式分级', () => {
  it('按门槛与厉害程度取高的一级', () => {
    const ids = ['t01', 't02', 't03', 't04', 't05', 't06', 't07', 't08', 't09', 't10', 't11', 't12', 't13', 't14', 't15', 't16'];
    expect(ids.map((id) => gradeOf(art(id))).join('')).toBe('DDBDDBDBBCCCCCSS');
    expect(gradeOf({ minXp: 500, power: 85, hit: 0 })).toBe('S');
    expect(gradeOf({ minXp: 800, power: 0, hit: 0 })).toBe('A');
  });

  it('控制够了，耗费与命中和原来一样；体术不看控制', () => {
    const person = { ...newWorld().people[0], volume: 3400, control: 5500 };
    expect(controlShort(person, art('t15'))).toBe(0);
    expect(techniqueCost(person, art('t15'))).toBe(85);
    expect(shortHit(person, art('t15'))).toBe(0);
    expect(controlShort({ ...person, control: 0 }, art('t03'))).toBe(0);
    expect(techniqueCost({ ...person, control: 0 }, art('t03'))).toBe(art('t03').energy);
  });

  it('控制不够时更费查克拉、更难打中，但仍使得出', () => {
    const person = { ...newWorld().people[0], volume: 3400 };
    // 千羽原值 90，要求 5500。
    expect(techniqueCost({ ...person, control: 4500 }, art('t15'))).toBe(103);
    expect(techniqueCost({ ...person, control: 0 }, art('t15'))).toBe(157);
    expect(techniqueCost({ ...person, control: 0, volume: 0 }, art('t15'))).toBe(135);
    expect(techniqueCost({ ...person, control: 0, volume: 700 }, art('t15'))).toBe(chakraMax({ ...person, volume: 700 }));
    expect(hitBonus({ ...person, control: 4500 }, art('t15'))).toBe(-100);
    expect(shortHit({ ...person, control: 4500 }, art('t15'))).toBe(200);
    expect(hitBonus({ ...person, control: 0 }, art('t15'))).toBe(-400);
  });

  it('查克拉版本的存档接着能开，没有本线标记的不认', () => {
    const world = { ...newWorld(), engine: '1.13.0' };
    expect(otherLine(world)).toBe(false);
    expect(upgrade(world)).toEqual({ ...world, engine: ENGINE_VERSION, line: ENGINE_LINE });
    expect(otherLine({ engine: '1.13.0' })).toBe(true);
    expect(upgrade({ ...world, line: undefined as never }).engine).toBe('1.13.0');
  });
});
