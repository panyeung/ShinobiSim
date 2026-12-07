import { openSync, writeFileSync, closeSync } from 'node:fs';
import assert from 'node:assert/strict';

import { resolveCombat, type CombatCharacter, type CombatContent, type CombatObjective, type CombatOrderRule } from '../src/simulation/combat';
import { createM4World } from '../src/persistence/m4Migration';
import { createM4Registry, m4Content } from '../src/simulation/core/m4Content';
import type { M4WorldState } from '../src/simulation/core/m4State';
import { RngStreams } from '../src/simulation/core/rng';
import { compareStableIds } from '../src/simulation/core/ids';

const registry = createM4Registry();
const pack = m4Content(registry);
const arena = pack.arena('shinobi-m4:arena-p1');
const techniqueId = 'shinobi-m4:technique-basic-strike';
const content: CombatContent = {
  arenas: [arena],
  techniques: pack.techniques(),
  strategies: [pack.strategy('shinobi-m4:strategy-basic-aggressor')],
};
const attackCapture: readonly CombatOrderRule[] = [
  { condition: { kind: 'always' }, actionId: 'strike', techniqueId },
  { condition: { kind: 'always' }, actionId: 'restrain', techniqueId: null },
  { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
];
const escapeRules: readonly CombatOrderRule[] = [
  { condition: { kind: 'exit_open' }, actionId: 'retreat', techniqueId: null },
  { condition: { kind: 'always' }, actionId: 'strike', techniqueId },
  { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
];
const objectives = ['defeat', 'capture', 'escape', 'protect'] as const;
const teamSizes = [1, 3] as const;
const trialsPerSeedObjective = 250;
const sampleCount = 10 * teamSizes.length * objectives.length * trialsPerSeedObjective;

function combatant(source: M4WorldState['characters'][number], id: string): CombatCharacter {
  return {
    characterId: id,
    status: 'living',
    locationId: arena.provinceId,
    activeActivityId: null,
    attributes: source.attributes,
    skills: source.skills,
    health: {
      vitality: 1_000,
      energy: 1_000,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    },
  };
}

function wilson95(wins: number, decisions: number): readonly [number, number] {
  if (!decisions) return [0, 1];
  const z = 1.959963984540054;
  const p = wins / decisions;
  const denominator = 1 + (z * z) / decisions;
  const center = (p + (z * z) / (2 * decisions)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * decisions)) / decisions) / denominator;
  return [Number((center - margin).toFixed(4)), Number((center + margin).toFixed(4))];
}

function runMatch(seed: string, low: readonly M4WorldState['characters'][number][], high: readonly M4WorldState['characters'][number][], size: number, objectiveKind: typeof objectives[number], lowAsAllies: boolean, trial: number) {
  const alliesSource = (lowAsAllies ? low : high).slice(0, size);
  const opponentsSource = (lowAsAllies ? high : low).slice(0, size);
  const allyIds = alliesSource.map((_, index) => `ally_${index + 1}`);
  const opponentIds = opponentsSource.map((_, index) => `enemy_${index + 1}`);
  const characters = [
    ...alliesSource.map((character, index) => combatant(character, allyIds[index]!)),
    ...opponentsSource.map((character, index) => combatant(character, opponentIds[index]!)),
  ];
  let objective: CombatObjective;
  if (objectiveKind === 'defeat') objective = { kind: 'defeat' };
  else if (objectiveKind === 'capture') objective = { kind: 'capture', characterId: opponentIds[0]! };
  else objective = { kind: objectiveKind, characterId: allyIds[0]! };
  const ordersByCharacterId: Record<string, readonly CombatOrderRule[]> = {};
  if (objectiveKind === 'capture') {
    for (const id of allyIds) ordersByCharacterId[id] = attackCapture;
  } else if (objectiveKind === 'escape') {
    ordersByCharacterId[allyIds[0]!] = escapeRules;
  }
  const strategyIdByCharacterId = Object.fromEntries(
    [...allyIds, ...opponentIds].map((id) => [id, 'shinobi-m4:strategy-basic-aggressor']),
  );
  const result = resolveCombat({
    monthIndex: 1,
    commandId: `cmd_m4_pair_${seed}_${size}_${objectiveKind}_${trial}_${lowAsAllies ? 'low' : 'high'}`,
    actorId: allyIds[0]!,
    arenaId: arena.arenaId,
    mode: 'hostile',
    objective,
    allyIds,
    opponentIds,
    ordersByCharacterId,
    strategyIdByCharacterId,
    characters,
    content,
    rng: RngStreams.fromSeed(`m4-paired-rng-${seed}-${size}-${objectiveKind}-${trial}`, ['combat.actions']).snapshot(),
  });
  if (result.status !== 'resolved') throw new Error(`Rejected ${seed}/${size}/${objectiveKind}/${trial}: ${result.detail}`);
  return { lowAsAllies, outcome: result.outcome, roundCount: result.roundCount };
}

const totals = new Map<string, { lowWins: number; highWins: number; objectiveSuccesses: number; objectiveFailures: number; stalemates: number; rounds: number; pairs: number }>();
const perSeed: Array<Record<string, unknown>> = [];
for (let seedIndex = 0; seedIndex < 10; seedIndex += 1) {
  const state = createM4World({ seed: `m4-balanced-fixed-${seedIndex}`, registry });
  const ranked = state.characters.filter((character) => character.status === 'living').sort((left, right) => {
    const score = (character: typeof left) => character.attributes.strength + character.attributes.agility + character.attributes.focus;
    return score(left) - score(right) || compareStableIds(left.characterId, right.characterId);
  });
  const low = ranked.slice(0, 3);
  const high = ranked.slice(-3).reverse();
  const seedResults: Array<Record<string, unknown>> = [];
  for (const size of teamSizes) {
    for (const objective of objectives) {
      const key = `${size}v${size}/${objective}`;
      const stats = totals.get(key) ?? { lowWins: 0, highWins: 0, objectiveSuccesses: 0, objectiveFailures: 0, stalemates: 0, rounds: 0, pairs: 0 };
      for (let trial = 0; trial < trialsPerSeedObjective; trial += 1) {
        const lowOwner = runMatch(state.seed, low, high, size, objective, true, trial);
        const highOwner = runMatch(state.seed, low, high, size, objective, false, trial);
        for (const match of [lowOwner, highOwner]) {
          stats.rounds += match.roundCount;
          if (match.outcome === 'stalemate') stats.stalemates += 1;
          else {
            const alliesWon = match.outcome === 'objective_succeeded';
            if (alliesWon) stats.objectiveSuccesses += 1;
            else stats.objectiveFailures += 1;
            if (alliesWon === match.lowAsAllies) stats.lowWins += 1;
            else stats.highWins += 1;
          }
        }
        stats.pairs += 1;
      }
      totals.set(key, stats);
      seedResults.push({ key, pairs: trialsPerSeedObjective });
    }
  }
  perSeed.push({ seed: state.seed, lowRoster: low.map((character) => character.characterId), highRoster: high.map((character) => character.characterId), results: seedResults });
}

const results = Object.fromEntries([...totals].map(([key, stats]) => {
  const matches = stats.pairs * 2;
  const decisions = stats.lowWins + stats.highWins;
  return [key, {
    mirroredPairs: stats.pairs,
    matches,
    lowWins: stats.lowWins,
    highWins: stats.highWins,
    objectiveSuccesses: stats.objectiveSuccesses,
    objectiveFailures: stats.objectiveFailures,
    stalemates: stats.stalemates,
    lowWinRateAmongDecisions: Number((stats.lowWins / Math.max(1, decisions)).toFixed(4)),
    lowWinRateWilson95: wilson95(stats.lowWins, decisions),
    objectiveSuccessRateAmongDecisions: Number((stats.objectiveSuccesses / Math.max(1, decisions)).toFixed(4)),
    meanRounds: Number((stats.rounds / matches).toFixed(3)),
  }];
}));
assert.equal([...totals.values()].reduce((sum, stats) => sum + stats.pairs, 0), sampleCount);
assert.equal(Object.values(results).reduce((sum, row) => sum + row.matches, 0), sampleCount * 2);

const output = {
  method: 'paired roster-side swap; fixed world seed, objective, policy, trial and combat RNG seed; no tuning threshold',
  worldSeeds: 10,
  pairsPerSeedObjective: trialsPerSeedObjective,
  mirroredPairs: sampleCount,
  matches: sampleCount * 2,
  results,
  perSeed,
};
const outputPath = 'artifacts/m4-playtest-2026-12-06/paired-balance-sample-2026-12-06-v2.json';
const fd = openSync(outputPath, 'wx');
try {
  writeFileSync(fd, `${JSON.stringify(output, null, 2)}\n`);
} finally {
  closeSync(fd);
}
process.stdout.write(JSON.stringify({ outputPath, mirroredPairs: sampleCount, matches: sampleCount * 2, results }, null, 2) + '\n');
