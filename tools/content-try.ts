// 试跑人生事件：npm run content:try -- [编号…]。不写编号则试跑还没有发布的。
// 试跑连环故事：npm run content:try -- stories [编号…]。
// 试跑新添的东西：npm run content:try -- techniques、creatures、sites、institutions、knowledge、places、clans、pacts 或 paths [编号…]。
// 试跑差事：npm run content:try -- errands [编号…]。
import { readFileSync } from 'node:fs';
import { LIFE, type LifeDef, type LifeOption } from '../src/engine/life';
import { thingsIn } from '../src/mods/things';
import { runMonth } from '../src/engine/month';
import { createContent } from '../src/engine/registry';
import { Sim } from '../src/engine/sim';
import { problems } from '../src/engine/invariants';
import { createWorld } from '../src/engine/worldgen';
import { isAddKind, tryBuiltinAdditions } from './additions';
import { tryBuiltinErrands } from './errand-try';
import { tryStories } from './story-try';

const LIMIT = 50_000;
const locked = new Set((JSON.parse(readFileSync('content/life.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
const asked = process.argv.slice(2);
const stories = asked[0] === 'stories';
const errands = asked[0] === 'errands';
const adding = isAddKind(asked[0]) ? asked[0] : null;
const events = stories || errands || adding !== null ? [] : LIFE.filter((item) => (asked.length > 0 ? asked.includes(item.id) : !locked.has(item.id)));
if (!stories && !errands && adding === null) for (const id of asked) if (!LIFE.some((item) => item.id === id)) console.error(`没有 ${id}。新写的事件要先运行 npm run content。`);

/** 这件事指名的招式、异兽等。 */
const thingsOf = (event: LifeDef): string[] => [...(event.of === undefined ? [] : [event.of]), ...(event.when === undefined ? [] : thingsIn(event.when).map((item) => item.id)), ...event.options.flatMap((option) => option.effects.news ?? [])];

/** 各方面的得失，正数是得到。性情的变化没有好坏，不计。 */
function gains({ effects }: LifeOption): number[] {
  const bond = (item: LifeOption['effects']['mine']): number => (item?.trust ?? 0) + (item?.affection ?? 0) - (item?.rivalry ?? 0);
  return [effects.renown ?? 0, -(effects.stress ?? 0), -(effects.energy ?? 0), -(effects.hurt ?? 0), -(effects.coins?.pay ?? 0), bond(effects.theirs), bond(effects.mine), effects.xp?.amount ?? 0, effects.teach ?? 0, effects.care ?? 0, effects.learn === undefined ? 0 : 1, effects.artifact === undefined ? 0 : 1, effects.news === undefined ? 0 : 1, effects.heal ?? 0];
}

if (stories) tryStories(asked.slice(1));
else if (adding !== null) tryBuiltinAdditions(adding, asked.slice(1));
else if (errands) tryBuiltinErrands(asked.slice(1));
else if (events.length === 0) console.log('没有要试跑的事件。写上编号可以试跑已经发布的。');
else {
  const content = createContent();
  const met = new Map<string, Record<string, number>>();
  const echoes = new Map<string, number>();
  const started = Date.now();
  let years = 0;
  let lives = 0;
  let broken: string | undefined;
  for (let seed = 1; Date.now() - started < LIMIT && seed <= 4; seed += 1) {
    const { world } = createWorld(content, { seed: `try-${seed}`, start: 0, scenario: null })!;
    for (let month = 0; month < 720 && Date.now() - started < LIMIT; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      for (const event of sim.events) {
        const id = String(event.data.event);
        if (event.type === 'life_choice') {
          const counts = met.get(id) ?? {};
          counts[String(event.data.option)] = (counts[String(event.data.option)] ?? 0) + 1;
          met.set(id, counts);
        } else if (event.type === 'life_echo') echoes.set(id, (echoes.get(id) ?? 0) + 1);
      }
      if (month % 12 === 11) {
        years += 1;
        lives += world.people.filter((person) => person.died === null).length / 70;
        broken ??= problems(world, content)[0];
      }
    }
  }
  console.log(`推演了 ${years} 年。${broken === undefined ? '世界始终一致。' : `世界出现不一致：${broken}`}`);
  if (broken !== undefined) process.exitCode = 1;
  for (const event of events) {
    const counts = met.get(event.id) ?? {};
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`\n${event.title}（${event.id}）：遇到 ${total} 次，每人一生约 ${(total / Math.max(1, lives)).toFixed(1)} 次；回响 ${echoes.get(event.id) ?? 0} 次`);
    for (const option of event.options) console.log(`  ${option.label}：${counts[option.id] ?? 0} 次`);
    if (total === 0) console.log(event.kind === 'visit' ? '  提醒：登门的事只由玩家遇到，推演里不会出现。' : event.options.some((option) => option.effects.artifact !== undefined) ? '  提醒：给文物的事只由玩家遇到，推演里不会出现。' : event.on === 'creature_slain' ? '  提醒：旁人几乎从不杀死异兽，这件事多半只由玩家遇到，推演里不一定出现。' : thingsOf(event).some((id) => id.includes('-')) ? '  提醒：从未遇到。说的是新添的东西，不是每个世界都有，推演的四个世界里可能正好没有。' : '  提醒：从未遇到。条件、年龄或概率可能太苛刻。');
    if (total / Math.max(1, lives) > 3) console.log('  提醒：太常遇到了。把 every 写大些，或加上 chance、when。');
    if (total >= 20) for (const option of event.options) if ((counts[option.id] ?? 0) * 20 < total) console.log(`  提醒：几乎没有人选「${option.label}」，看看 lean 是否都偏向别的选项。`);
    for (const a of event.options) for (const b of event.options) {
      const [x, y] = [gains(a), gains(b)];
      if (a !== b && a.echo === undefined && b.echo === undefined && x.every((value, index) => value >= y[index]) && x.some((value, index) => value > y[index])) console.log(`  提醒：「${a.label}」处处不比「${b.label}」差，后者没有值得选的理由。`);
    }
  }
}
