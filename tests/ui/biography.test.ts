import { describe, expect, it } from 'vitest';
import { advanceMonth } from '../../src/engine/advance';
import { createWorld } from '../../src/engine/worldgen';
import type { GameEvent, World } from '../../src/engine/types';
import { biography, biographyText, han, lived } from '../../src/ui/biography';
import { wrap } from '../../src/ui/poster';
import { monthText, Names, plain, say } from '../../src/ui/text';
import { content } from '../engine/helpers';

function history(seed: string, months: number): { world: World; events: GameEvent[]; names: Names } {
  const { world, events } = createWorld(content, { seed, start: 0, scenario: null })!;
  world.player.assist.enabled = true;
  // 从年长者开始，好让故事传到下一代。
  world.player.id = [...world.people].filter((person) => person.died === null).sort((a, b) => a.born - b.born)[0].id;
  for (let i = 0; i < months; i += 1) events.push(...advanceMonth(world, content).events);
  return { world, events, names: new Names(world, content) };
}

describe('人物小传', () => {
  const { world, events, names } = history('biography', 720);
  const dead = world.people.filter((person) => person.died !== null);
  const stories = dead.map((person) => ({ person, bio: biography(names, events, person) }));

  it('每个人的一生都能写成完整的中文', () => {
    expect(dead.length).toBeGreaterThan(30);
    for (const { bio } of stories) {
      const text = biographyText(names, bio);
      expect(text).not.toMatch(/undefined|null|NaN|未知|某人|\{|\b[a-z]\d+\b|。。|，。|，，/);
      for (const paragraph of text.split('\n').slice(3)) expect(paragraph.endsWith('。')).toBe(true);
      expect(text.length).toBeLessThan(1500);
    }
  });

  it('重写一遍，文字相同，也不改动世界', () => {
    const before = JSON.stringify(world);
    for (const { person, bio } of stories) expect(biography(names, events, person)).toEqual(bio);
    expect(JSON.stringify(world)).toBe(before);
  });

  it('写到回响时，也写了当年的选择', () => {
    let pairs = 0;
    for (const { person, bio } of stories) {
      const text = biographyText(names, bio);
      if (!text.includes('就是那天从身旁走过去的人')) continue;
      if (!person.life.some((mark) => mark.event === 'roadside' && mark.option === 'pass' && mark.from === null)) continue;
      pairs += 1;
      expect(text).toContain('身旁走了过去');
    }
    expect(pairs).toBeGreaterThan(0);
  });

  it('上一句以旁人收尾时，下一句重新点明主语', () => {
    const person = world.people[world.player.id!];
    const other = world.people.find((item) => item.id !== person.id)!;
    const event = (id: number, month: number, type: string, who: number[], data: GameEvent['data']): GameEvent => ({ id, month: person.born + month, type, who, data, weight: 2 });
    const learned = event(2, 260, 'awakening', [person.id], { path: names.content.paths[0].id });
    const closers = [
      event(1, 250, 'story_ended', [person.id, other.id], { story: 'late-letter', step: 'unread', place: 'p1' }),
      event(1, 250, 'combat', [person.id, other.id], { mode: 'hostile', result: 'win', sides: [[person.id], [other.id]], killed: [other.id], province: 'p1' }),
    ];
    for (const closer of closers) {
      const text = biographyText(names, biography(names, [closer, learned], person));
      expect(text.split('。').at(text.split('。').findIndex((line) => line.includes('觉醒')))).toContain(person.name);
    }
  });

  it('一针一年，选择的年份与编年史一致', () => {
    for (const { person, bio } of stories) {
      expect(bio.thread).toHaveLength(Math.floor((person.died! - person.born) / 12) + 1);
      const ages = new Set(events.filter((event) => event.type === 'life_choice' && event.who[0] === person.id).map((event) => Math.floor((event.month - person.born) / 12)));
      expect(bio.thread.filter((kind) => kind === 'choice')).toHaveLength(ages.size);
    }
  });

  it('在世者的小传说明故事还没讲完；婴儿与刚去世的人也能写', () => {
    const living = world.people.filter((person) => person.died === null);
    for (const person of living) {
      const ending = plain(world, say('story.unfinished', person.id, { me: { person: person.id }, age: han(Math.floor((world.month - person.born) / 12)) }));
      expect(biographyText(names, biography(names, events, person)).endsWith(ending)).toBe(true);
    }
    const baby = { ...living[0], born: world.month, parents: [], life: [] };
    expect(biography(names, [], baby).thread).toHaveLength(1);
    const infant = plain(world, say('story.end_infant', baby.id, { when: monthText(world.month), me: { person: baby.id }, cause: '因病去世' }));
    expect(biographyText(names, biography(names, [], { ...baby, died: world.month, cause: 'illness' }))).toContain(infant);
  });

  it('受控过的人都记作走过的一生', () => {
    const handed = events.filter((event) => event.type === 'control_changed');
    expect(handed.length).toBeGreaterThan(0);
    for (const event of handed) expect(lived(events).has(event.who[0])).toBe(true);
  });
});

it('中文数字', () => {
  expect([0, 7, 10, 12, 20, 35, 100, 105, 112, 120, 200, 208, 215].map(han)).toEqual(['零', '七', '十', '十二', '二十', '三十五', '一百', '一百零五', '一百一十二', '一百二十', '二百', '二百零八', '二百一十五']);
});

it('折行不丢字，标点不放在行首，数字不拆开', () => {
  const text = '12 年 3 月，川濑晓生于砺石谷，是川濑氏的人。父母是川濑凛与川濑言。';
  const lines = wrap(text, 8, (part) => part.length);
  expect(lines.join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''));
  for (const line of lines) expect(line).not.toMatch(/^[，。、]/);
  expect(wrap('一二三12456', 5, (part) => part.length)).toEqual(['一二三', '12456']);
});
