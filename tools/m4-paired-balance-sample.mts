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
const strikeFirstCaptureRules: readonly CombatOrderRule[] = [
  { condition: { kind: 'always' }, actionId: 'strike', techniqueId },
  { condition: { kind: 'always' }, actionId: 'restrain', techniqueId: null },
  { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
];
const restrainFirstCaptureRules: readonly CombatOrderRule[] = [
  { condition: { kind: 'always' }, actionId: 'restrain', techniqueId: null },
  { condition: { kind: 'always' }, actionId: 'strike', techniqueId },
  { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
];
const escapeRules: readonly CombatOrderRule[] = [
  { condition: { kind: 'exit_open' }, actionId: 'retreat', techniqueId: null },
  { condition: { kind: 'always' }, actionId: 'strike', techniqueId },
  { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
];
const objectives = ['defeat', 'capture', 'escape', 'protect'] as const;
const teamSizes = [1, 3] as const;
const trialsPerSeedObjective = 500;
const sampleCount = 10 * teamSizes.length * objectives.length * trialsPerSeedObjective;
let outputPath: string | undefined;
let captureOrder: 'strike-first' | 'restrain-first' = 'strike-first';
let finishFirst = false;
let seedOffset = 0;
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  if (argument === '--output' && process.argv[index + 1]) outputPath = process.argv[++index];
  else if (argument === '--capture-order' && ['strike-first', 'restrain-first'].includes(process.argv[index + 1] ?? '')) {
    captureOrder = process.argv[++index] as typeof captureOrder;
  } else if (argument === '--finish-first') finishFirst = true;
  else if (argument === '--seed-offset' && process.argv[index + 1]) {
    seedOffset = Number(process.argv[++index]);
    if (!Number.isSafeInteger(seedOffset) || seedOffset < 0) throw new Error('--seed-offset must be a non-negative safe integer');
  } else throw new Error('Usage: npx tsx tools/m4-paired-balance-sample.mts [--capture-order strike-first|restrain-first] [--finish-first] [--seed-offset N] [--output path]');
}
if (!outputPath) throw new Error('Pass --output with a new path; existing sample artifacts are never overwritten');
const captureRules = captureOrder === 'strike-first' ? strikeFirstCaptureRules : restrainFirstCaptureRules;
const basicStrategy = pack.strategy('shinobi-m4:strategy-basic-aggressor');
const testedStrategy = finishFirst
  ? { ...basicStrategy, rules: [{ condition: { kind: 'always' as const }, actionId: 'finish' as const, techniqueId: null }, ...basicStrategy.rules] }
  : basicStrategy;
const content: CombatContent = {
  arenas: [arena],
  techniques: pack.techniques(),
  strategies: [testedStrategy],
};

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
    for (const id of allyIds) ordersByCharacterId[id] = captureRules;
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
  const actionCounts: Record<string, number> = {};
  let strikeAttempts = 0;
  let strikeHits = 0;
  let strikeDamage = 0;
  let damageToAllies = 0;
  let damageToOpponents = 0;
  let injuryEvents = 0;
  let captureEvents = 0;
  let deathEvents = 0;
  let escapedCharacters = 0;
  for (const event of result.events) {
    if (event.type === 'combat_injury_applied') injuryEvents += 1;
    else if (event.type === 'combat_capture_created') captureEvents += 1;
    else if (event.type === 'combat_encounter_resolved') {
      deathEvents += event.payload.deadCharacterIds.length;
      escapedCharacters += event.payload.escapedCharacterIds.length;
    }
    if (event.type !== 'combat_round_resolved') continue;
    for (const action of event.payload.actions) {
      actionCounts[action.actionId] = (actionCounts[action.actionId] ?? 0) + 1;
      if (action.actionId === 'strike') {
        strikeAttempts += 1;
        if (action.hit) strikeHits += 1;
        strikeDamage += action.damage;
        if (allyIds.includes(action.targetId ?? '')) damageToAllies += action.damage;
        else damageToOpponents += action.damage;
      }
    }
  }
  const incapacitatedAllies = result.operations.vitalityEnergy.filter((entry) => allyIds.includes(entry.characterId) && entry.vitality === 0).length;
  const incapacitatedOpponents = result.operations.vitalityEnergy.filter((entry) => opponentIds.includes(entry.characterId) && entry.vitality === 0).length;
  return { lowAsAllies, outcome: result.outcome, roundCount: result.roundCount, actionCounts, strikeAttempts, strikeHits, strikeDamage, damageToAllies, damageToOpponents, incapacitatedAllies, incapacitatedOpponents, injuryEvents, captureEvents, deathEvents, escapedCharacters };
}

const totals = new Map<string, { lowWins: number; highWins: number; objectiveSuccesses: number; objectiveFailures: number; stalemates: number; rounds: number; pairs: number; actionCounts: Record<string, number>; strikeAttempts: number; strikeHits: number; strikeDamage: number; damageToAllies: number; damageToOpponents: number; incapacitatedAllies: number; incapacitatedOpponents: number; injuryEvents: number; captureEvents: number; deathEvents: number; escapedCharacters: number }>();
const perSeed: Array<Record<string, unknown>> = [];
for (let seedIndex = seedOffset; seedIndex < seedOffset + 10; seedIndex += 1) {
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
      const stats = totals.get(key) ?? { lowWins: 0, highWins: 0, objectiveSuccesses: 0, objectiveFailures: 0, stalemates: 0, rounds: 0, pairs: 0, actionCounts: {}, strikeAttempts: 0, strikeHits: 0, strikeDamage: 0, damageToAllies: 0, damageToOpponents: 0, incapacitatedAllies: 0, incapacitatedOpponents: 0, injuryEvents: 0, captureEvents: 0, deathEvents: 0, escapedCharacters: 0 };
      for (let trial = 0; trial < trialsPerSeedObjective; trial += 1) {
        const lowOwner = runMatch(state.seed, low, high, size, objective, true, trial);
        const highOwner = runMatch(state.seed, low, high, size, objective, false, trial);
        for (const match of [lowOwner, highOwner]) {
          stats.rounds += match.roundCount;
          for (const [actionId, count] of Object.entries(match.actionCounts)) {
            stats.actionCounts[actionId] = (stats.actionCounts[actionId] ?? 0) + count;
          }
          stats.strikeAttempts += match.strikeAttempts;
          stats.strikeHits += match.strikeHits;
          stats.strikeDamage += match.strikeDamage;
          stats.damageToAllies += match.damageToAllies;
          stats.damageToOpponents += match.damageToOpponents;
          stats.incapacitatedAllies += match.incapacitatedAllies;
          stats.incapacitatedOpponents += match.incapacitatedOpponents;
          stats.injuryEvents += match.injuryEvents;
          stats.captureEvents += match.captureEvents;
          stats.deathEvents += match.deathEvents;
          stats.escapedCharacters += match.escapedCharacters;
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
    actionsPerMatch: Object.fromEntries(Object.entries(stats.actionCounts).map(([actionId, count]) => [actionId, Number((count / matches).toFixed(3))])),
    strikeHitRate: Number((stats.strikeHits / Math.max(1, stats.strikeAttempts)).toFixed(4)),
    damagePerMatch: Number((stats.strikeDamage / matches).toFixed(1)),
    damageReceivedPerMatch: {
      objectiveOwner: Number((stats.damageToAllies / matches).toFixed(1)),
      opposingTeam: Number((stats.damageToOpponents / matches).toFixed(1)),
    },
    incapacitatedPerMatch: {
      objectiveOwner: Number((stats.incapacitatedAllies / matches).toFixed(3)),
      opposingTeam: Number((stats.incapacitatedOpponents / matches).toFixed(3)),
    },
    injuryEventsPerMatch: Number((stats.injuryEvents / matches).toFixed(3)),
    captureEventsPerMatch: Number((stats.captureEvents / matches).toFixed(3)),
    deathEventsPerMatch: Number((stats.deathEvents / matches).toFixed(3)),
    escapedCharactersPerMatch: Number((stats.escapedCharacters / matches).toFixed(3)),
  }];
}));
assert.equal([...totals.values()].reduce((sum, stats) => sum + stats.pairs, 0), sampleCount);
assert.equal(Object.values(results).reduce((sum, row) => sum + row.matches, 0), sampleCount * 2);

const getStats = (size: number, objective: typeof objectives[number]) => totals.get(`${size}v${size}/${objective}`)!;
const balanceGateChecks = captureOrder === 'strike-first' && !finishFirst ? [
  ...teamSizes.flatMap((size) => objectives.map((objective) => {
    const stats = getStats(size, objective);
    return { name: `${size}v${size}/${objective} stalemate rate`, passed: stats.stalemates / (stats.pairs * 2) <= (size === 1 ? 0.55 : 0.75) };
  })),
  ...teamSizes.map((size) => {
    const stats = getStats(size, 'capture');
    return { name: `${size}v${size} capture success among decisions`, passed: stats.objectiveSuccesses / (stats.objectiveSuccesses + stats.objectiveFailures) >= 0.4 };
  }),
  ...teamSizes.map((size) => {
    const stats = getStats(size, 'protect');
    return { name: `${size}v${size} protect failure rate`, passed: stats.objectiveFailures / (stats.pairs * 2) <= 0.02 };
  }),
  ...teamSizes.map((size) => ({
    name: `${size}v${size} injury events per match`,
    passed: objectives.every((objective) => {
      const stats = getStats(size, objective);
      return stats.injuryEvents / (stats.pairs * 2) <= (size === 1 ? 2.25 : 5.25);
    }),
  })),
  { name: 'non-finish death rate', passed: [...totals.values()].reduce((sum, stats) => sum + stats.deathEvents, 0) / (sampleCount * 2) <= 0.01 },
  ...teamSizes.map((size) => {
    const stats = getStats(size, 'escape');
    return { name: `${size}v${size} valid escape success`, passed: stats.objectiveSuccesses / (stats.objectiveSuccesses + stats.objectiveFailures) >= 0.99 };
  }),
] : [];
if (balanceGateChecks.length > 0) assert.ok(balanceGateChecks.every((check) => check.passed), `Balance gates failed: ${balanceGateChecks.filter((check) => !check.passed).map((check) => check.name).join(', ')}`);

const output = {
  method: 'paired roster-side swap; fixed world seed, objective, policy, trial and combat RNG seed',
  captureOrder,
  finishFirst,
  balanceGateChecks: balanceGateChecks.length > 0 ? balanceGateChecks : null,
  seedOffset,
  worldSeeds: 10,
  pairsPerSeedObjective: trialsPerSeedObjective,
  mirroredPairs: sampleCount,
  matches: sampleCount * 2,
  results,
  perSeed,
};
const fd = openSync(outputPath, 'wx');
try {
  writeFileSync(fd, `${JSON.stringify(output, null, 2)}\n`);
} finally {
  closeSync(fd);
}
process.stdout.write(JSON.stringify({ outputPath, mirroredPairs: sampleCount, matches: sampleCount * 2, results }, null, 2) + '\n');
