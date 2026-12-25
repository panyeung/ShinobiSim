/** 多种子长程模拟报告：npm run sim:report -- [种子数] [月数] [首个种子] */
import { createContent } from '../src/engine/registry';
import { createWorld } from '../src/engine/worldgen';
import { runMonth } from '../src/engine/month';
import { Sim } from '../src/engine/sim';
import { problems } from '../src/engine/invariants';
import { hashOf } from '../src/engine/util';

const seeds = Number(process.argv[2] ?? 3);
const months = Number(process.argv[3] ?? 600);
const content = createContent();
let failures = 0;
const first = Number(process.argv[4] ?? 1);
for (let s = first; s < first + seeds; s += 1) {
  const { world, events } = createWorld(content, { seed: `report-${s}`, start: 0, scenario: null })!;
  const counts: Record<string, number> = {};
  const curve: number[] = [];
  let worst = 0;
  const begin = performance.now();
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1;
  for (let m = 0; m < months; m += 1) {
    const sim = new Sim(world, content);
    const t = performance.now();
    runMonth(sim);
    worst = Math.max(worst, performance.now() - t);
    for (const event of sim.events) {
      const key = event.type === 'combat' ? `combat:${String(event.data.mode)}:${String(event.data.result)}` : event.type === 'death' ? `death:${String(event.data.cause)}` : event.type;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    const found = problems(world, content);
    if (found.length > 0) {
      failures += 1;
      console.error(`种子 ${s} 第 ${world.month} 月：`, found.slice(0, 5));
      break;
    }
    if (m % 60 === 0) curve.push(sim.living.length);
  }
  const living = world.people.filter((p) => p.died === null);
  const avg = (f: (p: (typeof living)[number]) => number): number => Math.round(living.reduce((a, p) => a + f(p), 0) / Math.max(1, living.length));
  console.log(`\n== 种子 ${s}：${months} 月，${Math.round(performance.now() - begin)} ms，最慢月 ${worst.toFixed(1)} ms，状态 ${hashOf(world).slice(0, 12)}，${Math.round(JSON.stringify(world).length / 1024)} KB`);
  console.log('在世曲线', curve.join(' '), '总人数', world.people.length, '关系', Object.keys(world.relations).length);
  console.log('技能', Object.fromEntries((['ninjutsu', 'taijutsu', 'genjutsu', 'medicine', 'craft', 'administration', 'scholarship'] as const).map((k) => [k, avg((p) => p.skills[k])])), '压力', avg((p) => p.stress), '生命', avg((p) => p.vitality), '能量', avg((p) => p.energy));
  console.log('存粮', world.settlements.map((x) => `${x.name}:${x.stock.food}/${x.stock.materials}/${x.stock.coins}/${x.population}`).join(' '));
  console.log('国家', world.nations.map((n) => `${n.name}(${n.members.length}) ${n.legitimacy}`).join(' '), '战争', world.wars.length, '制度', world.institutions.map((i) => i.blueprint).join(','));
  console.log('知识', world.knowledge.map((k) => `${k.id}${k.status[0]}${k.carriers.length}`).join(' '), '觉醒', world.awakenings.length, '在世生物', world.creatures.filter((x) => x.alive).length);
  console.log(Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' '));
}
if (failures > 0) process.exit(1);
