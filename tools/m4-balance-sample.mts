import { writeFileSync } from 'node:fs';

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
const sizes = [1, 3] as const;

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

const samples: Array<Record<string, unknown>> = [];
for (let seedIndex = 0; seedIndex < 10; seedIndex += 1) {
  const state = createM4World({ seed: `m4-balance-fixed-${seedIndex}`, registry });
  const living = state.characters.filter((character) => character.status === 'living');
  const ranked = [...living].sort((left, right) => {
    const score = (character: typeof left) => character.attributes.strength
      + character.attributes.agility + character.attributes.focus;
    return score(left) - score(right) || compareStableIds(left.characterId, right.characterId);
  });
  const low = ranked.slice(0, 3);
  const high = ranked.slice(-3).reverse();
  const perSize: Record<string, unknown> = {};
  for (const size of sizes) {
    const stats = {
      outcomes: Object.fromEntries(objectives.map((objective) => [objective, { lowWins: 0, highWins: 0, stalemates: 0, matches: 0 }])),
      matches: 0,
      rounds: 0,
      capped: 0,
      lowWins: 0,
      highWins: 0,
      lowDecisions: 0,
      injuries: 0,
      captures: 0,
      escapes: 0,
      deaths: 0,
      energySpent: 0,
      retreatActions: 0,
      actions: 0,
    };
    for (let trial = 0; trial < 1_000; trial += 1) {
      const objectiveKind = objectives[trial % objectives.length]!;
      const lowAsAllies = trial % 2 === 0;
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
        commandId: `cmd_m4_balance_${seedIndex}_${size}_${trial}`,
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
        rng: RngStreams.fromSeed(`m4-balance-rng-${seedIndex}-${size}-${trial}`, ['combat.actions']).snapshot(),
      });
      if (result.status !== 'resolved') throw new Error(`Rejected seed ${seedIndex} size ${size} trial ${trial}: ${result.detail}`);
      const outcomeCounts = stats.outcomes[objectiveKind] as { lowWins: number; highWins: number; stalemates: number; matches: number };
      outcomeCounts.matches += 1;
      stats.matches += 1;
      stats.rounds += result.roundCount;
      if (result.roundCount === 8) stats.capped += 1;
      if (result.outcome === 'stalemate') {
        outcomeCounts.stalemates += 1;
        stats.lowDecisions += 0;
      } else {
        const alliesWon = result.outcome === 'objective_succeeded';
        const lowWon = alliesWon === lowAsAllies;
        if (lowWon) { outcomeCounts.lowWins += 1; stats.lowWins += 1; stats.lowDecisions += 1; }
        else { outcomeCounts.highWins += 1; stats.highWins += 1; stats.lowDecisions += 1; }
      }
      stats.injuries += result.operations.injuries.length;
      stats.captures += result.operations.captures.length;
      stats.escapes += result.operations.escapes.length;
      stats.deaths += result.operations.deaths.length;
      stats.energySpent += characters.length * 1_000 - result.operations.vitalityEnergy.reduce((sum, value) => sum + value.energy, 0);
      for (const event of result.events) {
        if (event.type !== 'combat_round_resolved') continue;
        stats.actions += event.payload.actions.length;
        stats.retreatActions += event.payload.actions.filter((action) => action.actionId === 'retreat').length;
      }
    }
    perSize[String(size)] = {
      matches: stats.matches,
      lowWins: stats.lowWins,
      highWins: stats.highWins,
      stalemates: stats.matches - stats.lowWins - stats.highWins,
      lowWinRateAmongDecisions: Number((stats.lowWins / stats.lowDecisions).toFixed(4)),
      lowWinRateWilson95: wilson95(stats.lowWins, stats.lowDecisions),
      meanRounds: Number((stats.rounds / stats.matches).toFixed(3)),
      eightRoundRate: Number((stats.capped / stats.matches).toFixed(4)),
      injuriesPerMatch: Number((stats.injuries / stats.matches).toFixed(3)),
      capturesPerMatch: Number((stats.captures / stats.matches).toFixed(3)),
      escapesPerMatch: Number((stats.escapes / stats.matches).toFixed(3)),
      deathsPerMatch: Number((stats.deaths / stats.matches).toFixed(3)),
      energySpentPerMatch: Number((stats.energySpent / stats.matches).toFixed(1)),
      retreatActionsPerMatch: Number((stats.retreatActions / stats.matches).toFixed(3)),
      retreatActionRate: Number((stats.retreatActions / Math.max(1, stats.actions)).toFixed(4)),
      objectives: stats.outcomes,
    };
  }
  samples.push({ seed: state.seed, lowRoster: low.map((c) => c.characterId), highRoster: high.map((c) => c.characterId), bySize: perSize });
}

const output = { samplePlan: '10 fixed world seeds x 1000 matches for each 1v1 and 3v3; 250 per objective; hostile basic aggressor policy except objective-specific order examples', createdAtUtc: new Date().toISOString(), samples };
writeFileSync('artifacts/m4-playtest-2026-12-06/balance-sample.json', `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify(output));
