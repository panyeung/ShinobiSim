// 试跑连环故事：npm run content:try -- stories [编号…]。每个故事从头玩许多遍，选项随机，看各个结局多久走到一次。
import { readFileSync } from 'node:fs';
import { execute, type Command } from '../src/engine/commands';
import { STORIES, storyDef, storyStep, type StoryDef } from '../src/engine/story';
import { begin, castStory, giftable, goal } from '../src/engine/systems/story';
import { holds } from '../src/engine/systems/rules';
import { walk } from '../src/mods/story';
import { thingsIn } from '../src/mods/things';
import { problems } from '../src/engine/invariants';
import { runMonth } from '../src/engine/month';
import { createContent, type Content } from '../src/engine/registry';
import { present, Sim, traveling } from '../src/engine/sim';
import { createWorld } from '../src/engine/worldgen';
import type { World } from '../src/engine/types';

const RUNS = 60;
const LIMIT = 40_000;
const percent = (part: number, whole: number): string => `${Math.round((part * 100) / Math.max(1, whole))}%`;

/** 找一个合适的人，让故事立刻开始；世界里没有合适的人时返回 null。 */
function ready(content: Content, base: World, def: StoryDef, turn: number): World | null {
  const world = structuredClone(base);
  const sim = new Sim(world, content);
  const fit = sim.living.filter((person) => present(person) && sim.age(person) >= def.opening.from && sim.age(person) <= def.opening.to);
  for (let i = 0; i < fit.length; i += 1) {
    const person = fit[(turn * 7 + i) % fit.length];
    world.player.id = person.id;
    if (def.opening.when !== undefined && !holds(sim, def.opening.when, person)) continue;
    const roles = giftable(sim, def, person) ? castStory(sim, def, person) : null;
    if (roles === null) continue;
    world.crossroads = world.crossroads.filter((road) => road.person !== person.id);
    world.rng.story = turn * 1000;
    begin(sim, def, person, roles);
    return world;
  }
  return null;
}

/** 替玩家做一件能推进故事的事；没有可做的返回 null。 */
function move(content: Content, world: World): Command | null {
  const state = world.story!;
  const step = storyStep(content, state)!;
  const sim = new Sim(world, content);
  const me = sim.person(state.person);
  const go = (to: string): Command | null => (me.loc === to || traveling(me) ? null : { type: 'travel', to });
  if (step.kind === 'choice') return { type: 'storyChoice', step: state.step, option: step.options[Math.floor(Math.random() * step.options.length)].id };
  if (step.kind === 'test') return { type: 'storyAttempt', step: state.step };
  if (step.kind === 'travel') return go(goal(sim, state)!);
  if (step.kind === 'fight') return go(sim.person(state.roles[step.role]).loc) ?? { type: 'fight', mode: step.mode, objective: 'defeat', allies: [], enemies: [state.roles[step.role]] };
  return null;
}

/** 把一个故事从头玩许多遍，返回写给作者看的报告。 */
export function tryStory(content: Content, def: StoryDef, limit = 20_000): string[] {
  const out: string[] = [];
  const began = Date.now();
  // 四季各一个，免得条件里写了季节的故事总是开始不了。
  const bases = [0, 1, 2, 3].map((index) => {
    const { world } = createWorld(content, { seed: `story-try-${index}`, start: 0, scenario: null })!;
    for (let i = 0; i < 12 + index * 3; i += 1) runMonth(new Sim(world, content), true);
    return world;
  });
  const ends = new Map<string, number>();
  const visits = new Map<string, number>();
  const lengths: number[] = [];
  let runs = 0;
  let broken: string | undefined;
  for (let turn = 0; turn < RUNS && Date.now() - began < limit; turn += 1) {
    let start: World | null = null;
    for (let i = 0; i < bases.length && start === null; i += 1) start = ready(content, bases[(turn + i) % bases.length], def, turn);
    if (start === null) continue;
    let world: World = start;
    runs += 1;
    const begun = world.month;
    visits.set(def.first, (visits.get(def.first) ?? 0) + 1);
    let at = def.first;
    const note = (now: World): void => {
      if (now.story === null || now.story.step === at) return;
      at = now.story.step;
      visits.set(at, (visits.get(at) ?? 0) + 1);
    };
    // 选过一次行不通的，过一个月再说。
    for (let guard = 0; guard < 600 && world.story?.story === def.id; guard += 1) {
      const command = move(content, world);
      const result = command === null ? null : execute(world, content, command);
      if (result?.ok === true) {
        ({ world } = result);
        note(world);
        if (command!.type !== 'travel') continue;
      }
      runMonth(new Sim(world, content));
      note(world);
    }
    const end = world.told.findLast((item) => item.story === def.id)!;
    ends.set(end.end ?? '', (ends.get(end.end ?? '') ?? 0) + 1);
    lengths.push(end.month - begun);
    broken ??= problems(world, content)[0];
  }
  lengths.sort((a, b) => a - b);
  out.push(`${def.title}（${def.id}）：玩了 ${runs} 遍。${runs === 0 ? '' : `历时 ${lengths[0]} 至 ${lengths.at(-1)} 个月，一半在 ${lengths[Math.floor(lengths.length / 2)]} 个月以内。`}`);
  if (broken !== undefined) {
    out.push(`  错误：世界出现不一致：${broken}`);
    process.exitCode = 1;
  }
  if (runs === 0 && def.opening.when !== undefined && thingsIn(def.opening.when).some((item) => item.id.includes('-'))) return [...out, '  提醒：故事说的是新添的东西，不是每个世界都有，试跑的四个世界里可能正好没有。'];
  if (runs === 0) return [...out, '  提醒：找不到能开始的人。年龄、when 或人物的身份可能太苛刻。'];
  for (const [id, step] of Object.entries(def.steps)) if (step.kind === 'end') out.push(`  结局「${step.title}」（${id}）：${ends.get(id) ?? 0} 次，${percent(ends.get(id) ?? 0, runs)}`);
  if ((ends.get('') ?? 0) > 0) out.push(`  没有走到结局：${ends.get('')} 次，${percent(ends.get('')!, runs)}`);
  if (runs < 30) return out;
  // 只有人物去世才会走到的步骤不算。
  const usual = walk(def, [def.first]);
  for (const [id, step] of Object.entries(def.steps)) if (usual.has(id) && (step.kind === 'end' ? ends : visits).get(id) === undefined) out.push(`  提醒：从来没有走到 ${id}。看看前面的考验是否太难，或要走的路太长。`);
  if ((ends.get('') ?? 0) * 4 > runs) out.push('  提醒：四次里有一次以上走不到结局。给有期限的步骤写上 late，或把 months 写大些。');
  for (const [id, count] of ends) if (id !== '' && count * 10 > runs * 6) out.push(`  提醒：六成以上都走到 ${id}，别的路太窄。`);
  return out;
}

export function tryStories(asked: readonly string[]): void {
  const content = createContent();
  const locked = new Set((JSON.parse(readFileSync('content/stories.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
  for (const id of asked) if (storyDef(content, id) === undefined) console.error(`没有 ${id}。新写的故事要先运行 npm run content。`);
  const stories = STORIES.filter((item) => (asked.length > 0 ? asked.includes(item.id) : !locked.has(item.id)));
  if (stories.length === 0) return console.log('没有要试跑的故事。写上编号可以试跑已经发布的。');
  for (const def of stories) console.log(`\n${tryStory(content, def, LIMIT / stories.length).join('\n')}`);
}
