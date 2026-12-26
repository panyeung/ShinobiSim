import { describe, expect, it } from 'vitest';
import { advanceMonth } from '../../src/engine/advance';
import { Sim } from '../../src/engine/sim';
import type { GameEvent, World } from '../../src/engine/types';
import { createWorld } from '../../src/engine/worldgen';
import { LORE_DATA } from '../../src/content/lore';
import { lived } from '../../src/ui/biography';
import { experience, GROUPS, hint, isKnown, KINDS, openParts, tally, WORDS, type Known } from '../../src/ui/lore';
import { Names } from '../../src/ui/text';
import { content } from '../engine/helpers';

const start = (seed: string): { world: World; events: GameEvent[] } => createWorld(content, { seed, start: 0, scenario: null })!;
const adult = (world: World, clan: string): number => world.people.find((person) => person.clan === clan && person.surname === content.get('clans', clan).surname && world.month - person.born >= 300)!.id;
/** 换掉主角，并把事件接在后面。 */
function living(clan = 'c3'): { world: World; events: GameEvent[]; me: number; add: (month: number, type: string, data?: GameEvent['data'], who?: number[]) => void; knows: (known: Known) => boolean } {
  const { world, events } = start('lore');
  const me = adult(world, clan);
  world.player.id = me;
  return {
    world, events, me,
    add: (month, type, data = {}, who = [me]) => {
      world.month = Math.max(world.month, month);
      events.push({ id: events.length, month, type, who, data, weight: 2 });
    },
    knows: (known) => isKnown(experience(world, content, events), known),
  };
}

describe('知道多少', () => {
  it('家乡从出生算起；没去过的省不知道', () => {
    const { knows, world, me } = living();
    expect(world.people[me].loc).toBe('p4');
    expect(knows({ visited: 'p4' })).toBe(true);
    expect(knows({ lived: { province: 'p4', months: 240 } })).toBe(true);
    expect(knows({ visited: 'p5' })).toBe(false);
  });

  it('在外住满月数才算，路过只算去过，途中的月份哪里也不算', () => {
    const { knows, add, world, me } = living();
    add(10, 'travel_started', { to: 'p6', months: 2 });
    world.people[me].activity = { kind: 'travel', path: ['p4', 'p5', 'p6'], leg: 1, legLeft: 1, left: 2, total: 2, contract: null };
    expect(knows({ visited: 'p6' })).toBe(false);
    add(12, 'arrived', { province: 'p6' });
    world.people[me].activity = null;
    world.people[me].loc = 'p6';
    expect(knows({ visited: 'p6' })).toBe(true);
    expect(knows({ visited: 'p5' })).toBe(true);
    expect(knows({ lived: { province: 'p5', months: 1 } })).toBe(false);
    world.month = 23;
    expect(knows({ lived: { province: 'p6', months: 12 } })).toBe(false);
    world.month = 24;
    expect(knows({ lived: { province: 'p6', months: 12 } })).toBe(true);
  });

  it('认识的人、资格、招式、岁数', () => {
    const { knows, world, me } = living();
    expect(knows({ clan: { id: 'c1', met: 1 } })).toBe(experience(world, content, []).clans.has('c1'));
    const others = world.people.filter((person) => person.clan === 'c1').slice(0, 3);
    for (const person of others) new Sim(world, content).relate(me, person.id, { trust: 1 });
    world.revision += 1;
    expect(knows({ clan: { id: 'c1', met: 3 } })).toBe(true);
    expect(knows({ clan: { id: 'c1', met: 20 } })).toBe(false);
    world.people[me].careers = [{ career: 'healer', rank: 2, since: 0, issuer: '' }];
    world.people[me].techniques.push('t10');
    world.revision += 1;
    expect(knows({ rank: { career: 'healer', at: 2 } })).toBe(true);
    expect(knows({ rank: { career: 'healer', at: 3 } })).toBe(false);
    expect(knows({ technique: 't10' })).toBe(true);
    expect(knows({ age: 25 })).toBe(true);
    expect(knows({ age: 90 })).toBe(false);
  });

  it('知识要在当地有人懂得之后还住在那里', () => {
    const { knows, add } = living();
    const other = 0;
    add(5, 'knowledge_invented', { knowledge: 'k05', settlement: 's1', again: false }, [other]);
    expect(knows({ knowledge: 'k05' })).toBe(false);
    add(6, 'knowledge_archived', { knowledge: 'k05', settlement: 's4' }, []);
    expect(knows({ knowledge: 'k05' })).toBe(true);
    expect(knows({ knowledge: 'k01' })).toBe(true);
  });

  it('遗迹、灵界、异兽与文物由亲历的事件而来；旁人的不算', () => {
    const { knows, add, world, me } = living();
    world.ruins.find((item) => item.id === 'u1')!.province = 'p1';
    add(1, 'ruin_opened', { ruin: 'u1', realm: 'e1' }, [me + 1]);
    expect(knows({ ruin: { id: 'u1', how: 'heard' } })).toBe(false);
    world.people[me].beliefs.push({ topic: 'ruin', subject: 'u1', value: 'open', confidence: 5000, source: 'witness', learned: 1 });
    add(2, 'rest');
    expect(knows({ ruin: { id: 'u1', how: 'heard' } })).toBe(true);
    expect(knows({ ruin: { id: 'u1', how: 'explored' } })).toBe(false);
    add(3, 'ruin_explored', { ruin: 'u1', outcome: 'loot' });
    add(3, 'artifact_found', { artifact: 'a5', origin: 'ruin' });
    add(4, 'realm_entered', { realm: 'e1' });
    add(5, 'creature_encounter', { creature: 'x1', outcome: 'mauled' });
    expect(knows({ ruin: { id: 'u1', how: 'explored' } })).toBe(true);
    expect(knows({ ruin: { id: 'u1', how: 'opened' } })).toBe(false);
    expect(knows({ realm: 'e1' })).toBe(true);
    expect(knows({ artifact: 'a5' })).toBe(true);
    expect(knows({ creature: { id: 'x1', how: 'met' } })).toBe(true);
    expect(knows({ creature: { id: 'x1', how: 'slain' } })).toBe(false);
    expect(knows({ any: [{ realm: 'e2' }, { artifact: 'a5' }] })).toBe(true);
    expect(knows({ all: [{ realm: 'e2' }, { artifact: 'a5' }] })).toBe(false);
  });

  it('先人知道的仍然知道；先人交出故事之后的事不算', () => {
    const { knows, add, world, me } = living();
    const heir = adult(world, 'c1');
    add(1, 'realm_entered', { realm: 'e1' });
    expect(knows({ generation: 2 })).toBe(false);
    add(3, 'control_changed', { reason: 'retire', observer: false }, [me, heir]);
    world.player.id = heir;
    expect(knows({ realm: 'e1' })).toBe(true);
    expect(knows({ visited: 'p4' })).toBe(true);
    expect(knows({ generation: 2 })).toBe(true);
    const before = experience(world, content, []).lived.get('p1')!;
    expect(before).toBeGreaterThan(0);
    const home = experience(world, content, eventsOf()).lived.get('p4')!;
    world.month = 100;
    expect(experience(world, content, eventsOf()).lived.get('p4')).toBe(home);
    function eventsOf(): GameEvent[] { return [{ id: 0, month: 3, type: 'control_changed', who: [me, heir], data: { reason: 'retire', observer: false }, weight: 3 }]; }
  });
});

it('跑过六十年：先知道的不会变回不知道，也不改动世界', () => {
  const { world, events } = start('lore-long-2');
  world.player.assist = { ...world.player.assist, enabled: true, allowTravel: true, requestQualifications: true };
  // 只有听来的传闻会忘；条目里的条件之外，再加上各家族的人数。
  const parts: Known[] = [...LORE_DATA.flatMap((entry) => entry.parts.flatMap((part) => (part.known === undefined || ('ruin' in part.known && part.known.ruin.how === 'heard') ? [] : [part.known]))),
    ...content.clans.flatMap((clan) => [1, 2, 3, 5, 8].map((met): Known => ({ clan: { id: clan.id, met } }))), ...content.provinces.map((item): Known => ({ lived: { province: item.id, months: 12 } }))];
  let known: Known[] = [];
  for (let month = 0; month < 720 && world.player.id !== null; month += 1) {
    events.push(...advanceMonth(world, content).events);
    if (month % 24 !== 0) continue;
    const before = JSON.stringify(world);
    const x = experience(world, content, events);
    expect(JSON.stringify(world)).toBe(before);
    for (const item of known) expect(isKnown(x, item), JSON.stringify(item)).toBe(true);
    known = parts.filter((item) => isKnown(x, item));
  }
  expect(lived(events).size).toBeGreaterThan(1);
  expect(known.length).toBeGreaterThan(3);
});

it('二百年的编年史也算得快，世界没变就不重算', () => {
  const { world, events, me, add } = living();
  for (let month = 0; month < 2400; month += 1) {
    add(month, month % 2 === 0 ? 'travel_started' : 'arrived', month % 2 === 0 ? { to: month % 4 === 0 ? 'p5' : 'p4', months: 1 } : { province: month % 4 === 1 ? 'p5' : 'p4' });
    for (let i = 0; i < 40; i += 1) events.push({ id: events.length, month, type: 'activity_done', who: [me + 1 + (i % 50)], data: { kind: 'rest' }, weight: 1 });
  }
  const from = performance.now();
  const first = experience(world, content, events);
  expect(performance.now() - from).toBeLessThan(1000);
  expect(experience(world, content, events)).toBe(first);
  world.month += 1;
  expect(experience(world, content, events)).not.toBe(first);
});

it('提示是完整的中文，写得出每一种条件', () => {
  const { world } = start('lore');
  const names = new Names(world, content);
  for (const [word, spec] of Object.entries(WORDS)) expect(hint(names, { [word]: spec.example } as Known)).toMatch(/^[\u4e00-\u9fff「」，]+，会知道得更多。$/u);
  expect(hint(names, { lived: { province: 'p4', months: 12 } })).toBe('在霜岭住满一年，会知道得更多。');
  expect(hint(names, { any: [{ lived: { province: 'p5', months: 24 } }, { clan: { id: 'c2', met: 2 } }] })).toBe('在云麓住满两年，或者结识川濑氏的两个人，会知道得更多。');
  for (const entry of LORE_DATA) for (const part of entry.parts) if (part.known !== undefined) expect(hint(names, part.known)).not.toMatch(/未知|undefined/);
});

it('全知视角一切打开；计数写成平常话', () => {
  for (const entry of LORE_DATA) {
    expect(openParts(null, entry).every(Boolean)).toBe(true);
    expect(GROUPS).toContain(entry.group);
    if (entry.about !== null) expect(entry.group).toBe(KINDS[entry.about.split(':')[0] as keyof typeof KINDS]);
  }
  expect(tally([true, true, false, false])).toBe('知道 2 段，共 4 段');
  expect(tally([true, true])).toBe('2 段，都知道了');
});
