import { CAREERS, type GameEvent, type World } from './types';
import type { Content } from './registry';
import { Sim } from './sim';
import { runMonth } from './month';
import { storyStep } from './story';
import { qualifyProblem } from './systems/careers';

/** 可选的中断原因，按优先级排列。 */
export const INTERRUPTS = ['injury', 'illness', 'captured', 'contract', 'family', 'qualification', 'choice', 'done'] as const;
export type Interrupt = (typeof INTERRUPTS)[number];
export type PauseReason = 'succession' | 'scenario' | 'rule' | Interrupt;

function qualifiable(world: World, content: Content): number {
  if (world.player.id === null) return 0;
  const sim = new Sim(world, content);
  const person = sim.person(world.player.id);
  return CAREERS.filter((career) => qualifyProblem(sim, person, career) === null).length;
}

/**
 * 原地推进一个月，返回当月事件与应当暂停的原因（按优先级）。
 * 调用方负责先克隆世界；抛错时丢弃克隆即可。
 */
export function advanceMonth(world: World, content: Content): { events: GameEvent[]; reasons: PauseReason[] } {
  const player = world.player.id;
  const before = qualifiable(world, content);
  const roads = new Set(world.crossroads.map((item) => item.id));
  const sim = new Sim(world, content);
  const outcome = runMonth(sim);
  world.revision += 1;
  const reasons: PauseReason[] = [];
  const mine = (...types: string[]): boolean => player !== null && sim.events.some((event) => types.includes(event.type) && event.who.includes(player));
  if (mine('control_changed')) reasons.push('succession');
  if (outcome.scenarioDone) reasons.push('scenario');
  if (outcome.rulePause) reasons.push('rule');
  if (mine('patrol_injury') || sim.events.some((event) => event.who[0] === player && ((event.type === 'road_ambush' && event.data.repelled === false) || (event.type === 'infiltrated' && event.data.outcome === 'hurt'))) || sim.events.some((event) => (event.type === 'combat' && (event.data.injured as number[]).includes(player ?? -1)) || (event.type === 'creature_encounter' && event.data.outcome === 'mauled' && event.who[0] === player))) reasons.push('injury');
  if (sim.events.some((event) => event.type === 'illness' && event.who[0] === player && ((event.data.severity as number) >= 2 || event.data.kind !== 'fever'))) reasons.push('illness');
  if (sim.events.some((event) => event.type === 'captured' && event.who[0] === player)) reasons.push('captured');
  if (world.contracts.some((item) => item.taker !== null && item.taker === player && item.deadline - world.month === 2)) reasons.push('contract');
  if (mine('birth', 'expecting')) reasons.push('family');
  if (world.player.id === player && qualifiable(world, content) > before) reasons.push('qualification');
  // 故事走了一步，或这一步只剩一个月。
  if (mine('story_begun', 'story_step', 'story_ended', 'story_lapsed') || (world.story !== null && world.story.expires - world.month === 1 && storyStep(content, world.story)?.kind !== 'wait')) reasons.push('choice');
  else if (mine('rule_offered') || world.crossroads.some((item) => item.person === player && !roads.has(item.id))) reasons.push('choice');
  if (mine('activity_done', 'arrived', 'teaching_finished', 'contract_completed', 'training_stopped', 'mediated', 'person_found', 'lead_found', 'errand_done', 'wish_fulfilled', 'wish_lapsed') || sim.events.some((event) => event.type === 'infiltrated' && event.data.outcome === 'done' && event.who[0] === player)) reasons.push('done');
  return { events: sim.events, reasons };
}
