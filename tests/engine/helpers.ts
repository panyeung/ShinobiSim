import { ADDITIONS } from '../../src/engine/additions';
import { BASE } from '../../src/engine/content';
import { createContent, NO_MODS } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';
import { runMonth } from '../../src/engine/month';
import { ageOf, Sim } from '../../src/engine/sim';
import { execute, type Command } from '../../src/engine/commands';
import type { Person, World } from '../../src/engine/types';

/** 不带内置新添的地方、家族、契约与觉醒之路：它们一多，抽到的就变，靠种子找局面的测试会跟着变。专门的测试在 places.test.ts 与 vows.test.ts。 */
export const content = createContent(BASE, NO_MODS, { ...ADDITIONS, places: [], clans: [], pacts: [], paths: [] });
export const newWorld = (seed = 'test', start = 0): World => createWorld(content, { seed, start, scenario: null })!.world;
export const run = (world: World, months: number): World => {
  for (let i = 0; i < months; i += 1) runMonth(new Sim(world, content));
  return world;
};
export const player = (world: World): Person => world.people[world.player.id!];
/** 执行并断言成功。 */
export function must(world: World, command: Command): World {
  const result = execute(world, content, command);
  if (!result.ok) throw new Error(`${command.type} 被拒绝：${result.code}`);
  return result.world;
}
export const codeOf = (world: World, command: Command): string | null => {
  const result = execute(world, content, command);
  return result.ok ? null : result.code;
};
/** 主角所在省的其他在场成年人。 */
export const locals = (world: World): Person[] =>
  world.people.filter((person) => person.died === null && person.id !== world.player.id && person.loc === player(world).loc && ageOf(world, person) >= 216);
export const idleAll = (world: World): void => {
  for (const person of world.people) person.activity = null;
};
