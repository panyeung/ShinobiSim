import type { Content } from '../engine/registry';
import { createWorld } from '../engine/worldgen';
import { runMonth } from '../engine/month';
import { Sim } from '../engine/sim';
import { problems } from '../engine/invariants';
import { ModError } from './load';

/** 试建：逐字段合法不等于能玩，所以真的造一个世界推进一年。 */
export function trialBuild(content: Content, months = 12): void {
  try {
    const { world } = createWorld(content, { seed: 'mod-check', start: 0, scenario: content.scenarios[0]?.id ?? null })!;
    for (let i = 0; i < months; i += 1) runMonth(new Sim(world, content));
    const found = problems(world, content);
    if (found.length > 0) throw new Error(found[0]);
  } catch (error) {
    throw new ModError('MOD_SET_UNPLAYABLE', '试建', `组合无法正常运行：${(error as Error).message}`);
  }
}

export interface TrialReport { months: number; firings: Record<string, number>; objectives: (number | null)[]; deaths: number; births: number; nations: number; food: number[]; materials: number[]; living: number[] }

/** 编辑器「试运行」：在内存里推进，不写任何存储。 */
export function trialRun(content: Content, months: number, seed: string): TrialReport {
  const scenario = content.scenarios[0];
  const { world } = createWorld(content, { seed: scenario?.seed ?? seed, start: 0, scenario: scenario?.id ?? null })!;
  const report: TrialReport = { months, firings: {}, objectives: [], deaths: 0, births: 0, nations: 0, food: [], materials: [], living: [] };
  for (let i = 0; i < months; i += 1) {
    const sim = new Sim(world, content);
    runMonth(sim, false);
    for (const event of sim.events) {
      if (event.type === 'rule_fired' || event.type === 'rule_offered') report.firings[String(event.data.rule)] = (report.firings[String(event.data.rule)] ?? 0) + 1;
      if (event.type === 'life_choice') report.firings[String(event.data.event)] = (report.firings[String(event.data.event)] ?? 0) + 1;
      if (event.type === 'story_begun') report.firings[String(event.data.story)] = (report.firings[String(event.data.story)] ?? 0) + 1;
      if (event.type === 'contract_created' && event.data.errand !== undefined) report.firings[String(event.data.errand)] = (report.firings[String(event.data.errand)] ?? 0) + 1;
      if (event.type === 'death') report.deaths += 1;
      if (event.type === 'birth') report.births += 1;
    }
    if (i % Math.max(1, Math.floor(months / 24)) === 0 || i === months - 1) {
      report.food.push(world.settlements.reduce((total, item) => total + item.stock.food, 0));
      report.materials.push(world.settlements.reduce((total, item) => total + item.stock.materials, 0));
      report.living.push(sim.living.length);
    }
  }
  report.nations = world.nations.length;
  report.objectives = world.scenario?.done ?? [];
  return report;
}
