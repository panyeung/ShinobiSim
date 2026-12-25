// 试跑差事：npm run content:try -- errands [编号…]。看多久发布一次，旁人接不接，办成几成。
import { ERRANDS, type ErrandDef } from '../src/engine/errand';
import { runMonth } from '../src/engine/month';
import { problems } from '../src/engine/invariants';
import { createContent, type Content } from '../src/engine/registry';
import { Sim } from '../src/engine/sim';
import { createWorld } from '../src/engine/worldgen';

const LIMIT = 40_000;
interface Tally { posted: number; taken: number; done: number; botched: number; expired: number }

/** 只看给出的几件；内置与模组的都行。 */
export function tryErrands(content: Content, defs: readonly ErrandDef[], limit = LIMIT, seeds = 4, months = 720): string[] {
  const tally = new Map<string, Tally>(defs.map((def) => [def.id, { posted: 0, taken: 0, done: 0, botched: 0, expired: 0 }]));
  const began = Date.now();
  let years = 0;
  let broken: string | undefined;
  for (let seed = 1; seed <= seeds && Date.now() - began < limit; seed += 1) {
    const { world } = createWorld(content, { seed: `errand-${seed}`, start: 0, scenario: null })!;
    for (let month = 0; month < months && Date.now() - began < limit; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      for (const { type, data } of sim.events) {
        const count = tally.get(String(data.errand));
        if (count === undefined) continue;
        if (type === 'contract_created') count.posted += 1;
        else if (type === 'contract_accepted') count.taken += 1;
        else if (type === 'errand_done') count[data.done === true ? 'done' : 'botched'] += 1;
        else if (type === 'contract_ended' && data.reason === 'expired') count.expired += 1;
      }
      if (month % 12 === 11) {
        years += 1;
        broken ??= problems(world, content)[0];
      }
    }
  }
  const out = [`推演了 ${years} 年。${broken === undefined ? '世界始终一致。' : `世界出现不一致：${broken}`}`];
  if (broken !== undefined) process.exitCode = 1;
  for (const def of defs) {
    const { posted, taken, done, botched, expired } = tally.get(def.id)!;
    out.push(`${def.title}（${def.id}）：发布 ${posted} 次，约每 ${posted === 0 ? '？' : Math.round(years / posted)} 年一次；旁人接下 ${taken} 次，办成 ${done} 次，办砸 ${botched} 次，过期 ${expired} 次`);
    if (posted === 0) out.push('  提醒：从未发布。when 可能太苛刻，或 where 指定的省太远。');
    else if (taken === 0) out.push('  提醒：从来没有旁人接。need 或 renown 可能太高；若是有意留给玩家，可以不管。');
    if (done + botched >= 8 && botched > done * 2) out.push('  提醒：多半会办砸。把 odds 写高些，或把 need 写高些，让不够格的人别接。');
  }
  return out;
}

export function tryBuiltinErrands(asked: readonly string[]): void {
  for (const id of asked) if (!ERRANDS.some((item) => item.id === id)) console.error(`没有 ${id}。新写的差事要先运行 npm run content。`);
  const defs = ERRANDS.filter((item) => asked.length === 0 || asked.includes(item.id));
  if (defs.length === 0) return console.log('没有要试跑的差事。');
  console.log(tryErrands(createContent(), defs).join('\n'));
}
