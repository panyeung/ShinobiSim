import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { checkWorldInvariants } from '../src/simulation/core/invariants';
import { createM1Registry } from '../src/simulation/core/registry';
import { createWorld, hashWorldState } from '../src/simulation/core/state';
import { executeCommand } from '../src/simulation/core/engine';
import { calculateTrainingXp } from '../src/simulation/characters/training';
import { findRoute } from '../src/simulation/travel/pathfinding';
import type { M1Content } from '../src/simulation/core/registry';
import type { WorldEvent, WorldState } from '../src/simulation/core/types';
import { ENGINE_VERSION, SCHEMA_VERSION } from '../src/simulation/core/types';

type Options = { seeds: string[]; months: number; output: string; help: boolean };

function parseArgs(args: string[]): Options {
  let seeds = ['m1-npc-seed-01', 'm1-npc-seed-02', 'm1-npc-seed-03', 'm1-npc-seed-04', 'm1-npc-seed-05'];
  let months = 360;
  let output = 'artifacts/m1/npc-distribution.json';
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) seeds = args[++index]!.split(',').filter(Boolean);
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  if (!seeds.length || seeds.some((seed) => seed.length < 1 || seed.length > 128)) throw new Error('Provide one or more seeds, each 1..128 characters');
  if (!Number.isSafeInteger(months) || months < 1 || months > 1200) throw new Error('Months must be an integer from 1 to 1200');
  return { seeds, months, output, help };
}

function monthEvents(outcomeEvents: readonly WorldEvent[]): WorldEvent[] {
  return [...outcomeEvents];
}

function isGoalFeasible(state: WorldState, content: M1Content, goal: WorldState['goals'][number]): boolean {
  const actor = state.characters.find((character) => character.characterId === goal.actorId);
  if (!actor || goal.status !== 'open') return false;
  if (goal.kind === 'improve_skill') {
    return actor.skills[goal.targetId] !== undefined && calculateTrainingXp(actor.aptitudeBP, actor.ageMonths) > 0;
  }
  return goal.targetId !== actor.locationId && findRoute(content.routeEdges, actor.locationId, goal.targetId).status === 'found';
}

function runSeed(seed: string, months: number, content: M1Content) {
  let state = createWorld({ seed, registry: createM1Registry() });
  const initialSkillXp = new Map<string, number>(state.characters.flatMap((character) =>
    Object.entries(character.skills).map(([skillId, skill]) => [`${character.characterId}|${skillId}`, skill.xp] as const),
  ));
  const goalSelections: Record<string, number> = {};
  const actionSelections: Record<string, number> = { train: 0, travel: 0 };
  const goalCompletions: Record<string, number> = {};
  let travelArrivals = 0;
  let eventDrops = 0;
  let invariantFailureCount = 0;
  const invariantFailures: Array<{ month: number; kind: string; detail: string; stateHash: string }> = [];
  let maxContinuousFeasibleWaitMonths = 0;
  const maxWaitByGoal = new Map<string, number>();

  for (let month = 1; month <= months; month += 1) {
    const outcome = executeCommand(state, {
      commandId: `m1-npc-${month}`,
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    if (outcome.result.status !== 'applied') {
      invariantFailureCount += 1;
      invariantFailures.push({
        month,
        kind: outcome.result.status,
        detail: outcome.result.status === 'rejected' ? `${outcome.result.code}: ${outcome.result.message}` : 'advance did not apply',
        stateHash: hashWorldState(state),
      });
      break;
    }
    state = outcome.state;
    const problems = checkWorldInvariants(state);
    if (problems.length > 0) {
      invariantFailureCount += 1;
      invariantFailures.push({ month, kind: 'invariant', detail: problems.join('; '), stateHash: hashWorldState(state) });
    }
    eventDrops = state.diagnostics.eventsDropped;
    for (const event of monthEvents(outcome.result.events)) {
      if (event.type === 'goal_selected') {
        const goal = state.goals.find((item) => item.goalId === event.payload.goalId);
        const key = goal?.templateGoalId ?? event.payload.goalId;
        goalSelections[key] = (goalSelections[key] ?? 0) + 1;
      } else if (event.type === 'activity_started') {
        actionSelections[event.payload.kind] = (actionSelections[event.payload.kind] ?? 0) + 1;
      } else if (event.type === 'goal_cycle_completed') {
        goalCompletions[event.payload.templateGoalId] = (goalCompletions[event.payload.templateGoalId] ?? 0) + 1;
      } else if (event.type === 'travel_edge_arrived') {
        travelArrivals += 1;
      }
    }
    for (const goal of state.goals) {
      if (!isGoalFeasible(state, content, goal)) {
        maxWaitByGoal.delete(goal.goalId);
        continue;
      }
      const previousMaximum = maxWaitByGoal.get(goal.goalId) ?? 0;
      const currentMaximum = Math.max(previousMaximum, goal.waitMonths);
      maxWaitByGoal.set(goal.goalId, currentMaximum);
      maxContinuousFeasibleWaitMonths = Math.max(maxContinuousFeasibleWaitMonths, currentMaximum);
    }
  }

  const skillGrowthXp: Record<string, number> = {};
  for (const character of state.characters) {
    for (const [skillId, skill] of Object.entries(character.skills)) {
      const key = `${character.characterId}|${skillId}`;
      skillGrowthXp[key] = skill.xp - (initialSkillXp.get(key) ?? 0);
    }
  }
  return {
    seed,
    monthsRequested: months,
    monthsCompleted: state.clock.monthIndex,
    finalStateHash: hashWorldState(state),
    goalSelections,
    actionSelections,
    goalCompletions,
    travelArrivals,
    skillGrowthXp,
    maxContinuousFeasibleWaitMonths,
    eventDrops,
    invariantFailureCount,
    invariantFailures,
  };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write('Usage: npm run report:m1:npc -- --seeds seed1,seed2 --months 360 --output artifacts/m1/npc-distribution.json\n');
    return;
  }
  const registry = createM1Registry();
  const content = registry.m1Content();
  if (!content) throw new Error('Built-in M1 content is unavailable');
  const results = options.seeds.map((seed) => runSeed(seed, options.months, content));
  const report = {
    id: 'M1-NPC-02',
    command: `npm run report:m1:npc -- --seeds ${options.seeds.join(',')} --months ${options.months} --output ${options.output}`,
    engineVersion: ENGINE_VERSION,
    schemaVersion: SCHEMA_VERSION,
    contentManifestHash: registry.manifest().hash,
    runtime: { node: process.version, platform: process.platform, architecture: process.arch },
    fixedSeedSet: options.seeds,
    monthsPerSeed: options.months,
    results,
  };
  const outputPath = path.resolve(options.output);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ output: outputPath, seedCount: results.length, monthsPerSeed: options.months, invariantFailures: results.reduce((sum, result) => sum + result.invariantFailureCount, 0) })}\n`);
}

main();
