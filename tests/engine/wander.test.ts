import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { advanceMonth } from '../../src/engine/advance';
import { execute, type Command } from '../../src/engine/commands';
import { problems, totalCoins } from '../../src/engine/invariants';
import { lifeDef } from '../../src/engine/life';
import type { Content } from '../../src/engine/registry';
import { Sim } from '../../src/engine/sim';
import { storyStep } from '../../src/engine/story';
import { goal } from '../../src/engine/systems/story';
import { SKILLS, type GameEvent, type World } from '../../src/engine/types';
import { hashOf } from '../../src/engine/util';
import { createWorld } from '../../src/engine/worldgen';
import { buildContent, finishMod } from '../../src/mods/load';
import type { ModDraft } from '../../src/mods/schema';
import { decodeWorld, encodeWorld } from '../../src/store/portable';
import { worldSchema } from '../../src/store/schema';
import { draft } from '../mods/helpers';

/** 一个乱来的玩家：什么命令都试，大半会被拒绝。用来撞出没人想到的次序。 */
function whims(world: World, content: Content, roll: (n: number) => number): Command[] {
  const me = world.people[world.player.id!];
  const pick = <T>(list: readonly T[]): T => list[roll(list.length)];
  const near = world.people.filter((person) => person.died === null && person.id !== me.id && person.loc === me.loc);
  const other = near.length > 0 ? pick(near).id : me.id;
  const province = pick(content.provinces).id;
  const out: Command[] = [];
  if (world.story !== null) {
    const { step: at, roles } = world.story;
    const step = storyStep(content, world.story)!;
    if (step.kind === 'choice') out.push({ type: 'storyChoice', step: at, option: pick(step.options).id });
    else if (step.kind === 'test') out.push({ type: 'storyAttempt', step: at });
    else if (step.kind === 'travel') out.push({ type: 'travel', to: goal(new Sim(world, content), world.story)! });
    else if (step.kind === 'fight') out.push({ type: 'fight', mode: step.mode, objective: 'defeat', allies: [], enemies: [roles[step.role]] });
  }
  const road = world.crossroads.find((item) => item.person === me.id);
  if (road !== undefined && roll(2) === 0) out.push({ type: 'lifeChoice', choice: road.id, option: pick(lifeDef(content, road.event)!.options).id });
  if (roll(150) === 0) out.push({ type: 'retire', successor: near.length > 0 ? other : null });
  const any: Command[] = [
    { type: 'train', skill: pick(SKILLS), months: 1 + roll(3), intense: roll(2) === 0 }, { type: 'travel', to: province }, { type: 'rest', months: 1 + roll(3) }, { type: 'teach', student: other, skill: pick(SKILLS) },
    { type: 'requestLesson', teacher: other, skill: pick(SKILLS) }, { type: 'cancelActivity' }, { type: 'spendTime', target: other }, { type: 'proposePartner', target: other }, { type: 'endPartner' },
    ...world.contracts.map((item): Command => ({ type: 'acceptContract', contract: item.id })).slice(0, 2), { type: 'pursueContract' }, { type: 'abandonContract' },
    { type: 'fight', mode: roll(2) === 0 ? 'sparring' : 'hostile', objective: 'defeat', allies: [], enemies: [other] }, { type: 'escape' }, { type: 'explore', ruin: pick(world.ruins).id, bold: true }, { type: 'resign' },
  ];
  return [...out, pick(any), pick(any)];
}

const story = (id: string): object => {
  const def = JSON.parse(readFileSync(`content/stories/${id}.json`, 'utf8')) as { opening: object };
  return { type: 'story', ...def, opening: { ...def.opening, chance: 10000 } };
};
const mod = finishMod(draft('mod-tales', { definitions: ['late-letter', 'borrowed-blade', 'buried-jar'].map(story) as ModDraft['definitions'] }));

it.each([['没有模组', 1], ['模组带着故事', 2]] as const)('乱玩二十年，规则不破，存得下、读得回、能重演：%s', async (_name, seed) => {
  const mods = seed === 2 ? [mod] : [];
  const { content } = buildContent(mods);
  let state = seed * 7919;
  const roll = (n: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % n;
  };
  const made = createWorld(content, { seed: `wander-${seed}`, start: 0, scenario: null })!;
  let { world } = made;
  const first = structuredClone(world);
  const events: GameEvent[] = [...made.events];
  const log: (Command | null)[] = [];
  const coins = totalCoins(world);
  const run = (command: Command): void => {
    const result = execute(world, content, command);
    if (!result.ok) return;
    world = result.world;
    events.push(...result.events);
    log.push(command);
    expect(problems(world, content), command.type).toEqual([]);
  };
  for (let month = 0; month < 240; month += 1) {
    if (world.player.id === null) {
      const grown = world.people.filter((person) => person.died === null && world.month - person.born >= 216 && world.month - person.born < 500);
      run({ type: 'selectStart', person: grown[roll(grown.length)].id });
    }
    if (world.player.id !== null) for (const command of whims(world, content, roll)) if (world.player.id !== null) run(command);
    world = structuredClone(world);
    events.push(...advanceMonth(world, content).events);
    log.push(null);
    expect(problems(world, content)).toEqual([]);
    expect(totalCoins(world)).toBe(coins);
  }
  // 至少有六十条命令真的做成了，否则等于没有测。
  expect(log.length).toBeGreaterThan(300);
  if (seed === 2) expect(world.told.length).toBeGreaterThan(0);
  expect(worldSchema.safeParse(world).success).toBe(true);
  const back = await decodeWorld(await encodeWorld('乱玩', world, events, mods, true), new Map());
  expect(hashOf(back.world)).toBe(hashOf(world));

  let again = first;
  for (const command of log) {
    if (command === null) advanceMonth(again, content);
    else {
      const result = execute(again, content, command);
      if (!result.ok) throw new Error(`重演时被拒绝：${command.type}`);
      again = result.world;
    }
  }
  expect(hashOf(again)).toBe(hashOf(world));
});
