import { describe, expect, it } from 'vitest';
import { execute } from '../../src/engine/commands';
import { createContent } from '../../src/engine/registry';
import { Sim } from '../../src/engine/sim';
import { braves, confrontChance, CREATURES_KEPT, npcConfront } from '../../src/engine/systems/supernatural';
import type { Creature, Person, World } from '../../src/engine/types';
import { createWorld } from '../../src/engine/worldgen';
import { eventText, Names, plain } from '../../src/ui/text';
import { idleAll, player } from './helpers';

const content = createContent();
const TEMPER = { ambition: 5000, caution: 3000, loyalty: 5000, empathy: 7000, curiosity: 5000 };

/** 一只异兽正在追一个人，旁边只有一位好手；其余的人都没有把握。 */
const setting = (): { world: World; sim: Sim; me: Person; hero: Person; prey: Person; creature: Creature } => {
  const { world } = createWorld(content, { seed: 'beast', start: 0, scenario: null })!;
  idleAll(world);
  world.pacts = [];
  const me = player(world);
  const sim = new Sim(world, content);
  for (const person of sim.living) Object.assign(person.skills, { ninjutsu: 0, taijutsu: 0, genjutsu: 0 });
  const [hero, prey] = sim.living.filter((person) => person.id !== me.id && sim.age(person) >= 216);
  world.relations = {};
  const creature = world.creatures[0];
  for (const other of world.creatures) Object.assign(other, { goal: 'wander', target: null, memory: [] });
  hero.loc = creature.province;
  prey.loc = creature.province;
  Object.assign(hero, { vitality: 1000, temper: { ...TEMPER } });
  hero.skills.taijutsu = 20_000;
  Object.assign(creature, { goal: 'hunt', target: prey.id, huntCooldown: 0 });
  return { world, sim, me, hero, prey, creature };
};
/** 换着随机起点做，直到出现想要的结果。 */
const until = (found: (it: ReturnType<typeof setting>) => boolean, prepare: (it: ReturnType<typeof setting>) => void = () => undefined, prehistory = false): ReturnType<typeof setting> | null => {
  for (let i = 0; i < 80; i += 1) {
    const it = setting();
    prepare(it);
    Object.assign(it.world.rng, { hunters: i * 7919 + 1, creature: i * 104_729 + 3 });
    npcConfront(it.sim, prehistory);
    if (found(it)) return it;
  }
  return null;
};

describe('赶走异兽的把握', () => {
  it('武艺越好，把握越大', () => {
    const { sim, hero, creature } = setting();
    const good = confrontChance(sim, hero, creature);
    hero.skills.taijutsu = 0;
    expect(good).toBeGreaterThan(confrontChance(sim, hero, creature) + 3000);
  });
});

describe('旁人出面', () => {
  it('只在它追人或有旧仇时，且自己有把握、不太谨慎；从不替玩家做主', () => {
    const { sim, me, hero, prey, creature } = setting();
    expect(braves(sim, hero, creature)).toBe(true);
    expect(braves(sim, prey, creature)).toBe(false);
    hero.temper.caution = 9000;
    expect(braves(sim, hero, creature)).toBe(false);
    hero.temper.caution = 3000;
    creature.goal = 'wander';
    expect(braves(sim, hero, creature)).toBe(false);
    creature.memory.push({ month: 0, kind: 'attacked', person: hero.id });
    expect(braves(sim, hero, creature)).toBe(true);
    Object.assign(me, { loc: creature.province, temper: { ...TEMPER }, vitality: 1000 });
    me.skills.taijutsu = 20_000;
    creature.goal = 'hunt';
    expect(braves(sim, me, creature)).toBe(false);
  });
  it('赶走了：被追的人感激，出面的人得名声，编年史写明救了谁', () => {
    const { world, sim, hero, prey, creature } = until(({ sim: now }) => now.events.some((event) => event.data.outcome === 'driven_off'))!;
    expect(creature).toMatchObject({ alive: true, goal: 'wander', target: null });
    expect(hero.renown).toBe(20);
    expect(sim.relation(prey.id, hero.id)).toMatchObject({ trust: 1000, affection: 600, obligation: 800 });
    const event = sim.events.find((item) => item.type === 'creature_encounter')!;
    expect(event.who).toEqual([hero.id, prey.id]);
    const text = plain(world, eventText(new Names(world, content), event));
    expect(text).toContain(hero.name);
    expect(text).toContain(prey.name);
  });
  it('没赶走：受伤，下个月才被追上', () => {
    const { world, hero, creature } = until(({ sim: now }) => now.events.some((event) => event.data.outcome === 'mauled'))!;
    expect(hero.vitality).toBe(700);
    expect(creature).toMatchObject({ goal: 'hunt', target: hero.id, huntCooldown: world.month + 1 });
  });
  it('下杀手只为报仇，且世上还有足够多，没有与人立约，也不在开局以前', () => {
    const grim = ({ hero, creature }: ReturnType<typeof setting>): void => {
      hero.temper = { ...TEMPER, empathy: 1000, loyalty: 7000 };
      creature.memory.push({ month: 0, kind: 'attacked', person: hero.id });
    };
    const slain = ({ creature }: ReturnType<typeof setting>): boolean => !creature.alive;
    expect(until(slain, grim)).not.toBeNull();
    expect(until(slain, grim, true)).toBeNull();
    expect(until(slain)).toBeNull();
    expect(until(slain, (it) => { grim(it); it.world.creatures.slice(CREATURES_KEPT - 1).forEach((item) => { item.alive = false; }); })).toBeNull();
    expect(until(slain, (it) => { grim(it); it.world.pacts.push({ id: 't900', kind: 'beast_bond', patron: it.creature.id, partner: it.prey.id, settlement: it.world.settlements[0].id, started: 0, until: 99, breaches: 0 }); })).toBeNull();
  });
});

describe('玩家出面', () => {
  it('同样护得住人；异兽没有追人时不得名声', () => {
    const act = (goal: Creature['goal']) => {
      for (let i = 0; i < 80; i += 1) {
        const { world, me, prey, creature } = setting();
        Object.assign(me, { loc: creature.province, vitality: 1000 });
        me.skills.taijutsu = 20_000;
        Object.assign(creature, { goal, target: goal === 'hunt' ? prey.id : null });
        world.rng.creature = i * 104_729 + 3;
        const made = execute(world, content, { type: 'confront', creature: creature.id, slay: false });
        if (made.ok && made.events[0].data.outcome === 'driven_off') return { event: made.events[0], gained: made.world.people[me.id].renown - me.renown, prey };
      }
      throw new Error('从来没有赶走');
    };
    const saved = act('hunt');
    expect(saved.event.who[1]).toBe(saved.prey.id);
    expect(saved.gained).toBe(20);
    expect(act('wander')).toMatchObject({ gained: 0, event: { who: { length: 1 } } });
  });
});
