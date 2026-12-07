import assert from 'node:assert/strict';
import { closeSync, openSync, writeFileSync } from 'node:fs';

import { createM4World } from '../src/persistence/m4Migration';
import { createM4Registry } from '../src/simulation/core/m4Content';

const outputPath = process.argv[2];
if (!outputPath) throw new Error('Usage: npx tsx tools/m4-initial-squad-probe.mts <new-output.json>');

const registry = createM4Registry();
const seeds = Array.from({ length: 50 }, (_, index) => `m4-initial-roster-${index}`);
const results = seeds.map((seed) => {
  const state = createM4World({ seed, registry });
  const eligible = state.characters.filter((character) => character.status === 'living'
    && character.activeActivityId === null
    && state.healthByCharacterId[character.characterId]?.vitality > 0
    && state.healthByCharacterId[character.characterId]?.captivity === null);
  const counts = new Map<string, number>();
  for (const character of eligible) counts.set(character.locationId, (counts.get(character.locationId) ?? 0) + 1);
  const controlled = state.characters.find((character) => character.characterId === state.politics.controlledCharacterId);
  assert.ok(controlled);
  return {
    seed,
    monthIndex: state.clock.monthIndex,
    living: state.characters.filter((character) => character.status === 'living').length,
    idleLiving: eligible.length,
    maxCoLocatedIdle: Math.max(0, ...counts.values()),
    idleAtControlledProvince: counts.get(controlled.locationId) ?? 0,
    provinceCounts: Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b))),
  };
});
const report = {
  method: 'Create M4 worlds and count living, idle, healthy, non-captive characters by province before any public command or month advance.',
  seedCount: seeds.length,
  maxCoLocatedIdle: Math.max(...results.map((result) => result.maxCoLocatedIdle)),
  maxAtControlledProvince: Math.max(...results.map((result) => result.idleAtControlledProvince)),
  seedsWithSquadRoster: results.filter((result) => result.maxCoLocatedIdle >= 6).length,
  results,
};
assert.equal(results.length, 50);
const fd = openSync(outputPath, 'wx');
try { writeFileSync(fd, `${JSON.stringify(report, null, 2)}\n`); } finally { closeSync(fd); }
process.stdout.write(`${JSON.stringify({ outputPath, seedCount: report.seedCount,
  maxCoLocatedIdle: report.maxCoLocatedIdle, maxAtControlledProvince: report.maxAtControlledProvince,
  seedsWithSquadRoster: report.seedsWithSquadRoster }, null, 2)}\n`);
