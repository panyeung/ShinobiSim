import { writeFileSync } from 'node:fs';

import { createPortableArchive, serializePortableArchive } from '../src/persistence/archive';
import { assertWorldInvariants } from '../src/simulation/core/invariants';
import { createM1Registry } from '../src/simulation/core/registry';
import { RngStreams } from '../src/simulation/core/rng';
import { createWorld } from '../src/simulation/core/state';

const outputPath = process.argv[2];
if (!outputPath) throw new Error('Output path is required');

let state: ReturnType<typeof createWorld> | undefined;
for (let index = 0; index < 100_000; index += 1) {
  const candidate = createWorld({ seed: `m2-browser-focused-death-${index}`, registry: createM1Registry() });
  const focused = candidate.characters[0];
  if (!focused) throw new Error('M1 registry produced no characters');
  const nextDeathRoll = RngStreams.fromSnapshot(candidate.rng)
    .nextInt(`character.life.${focused.characterId}`, 10_000);
  if (nextDeathRoll >= 500) continue;
  focused.birthMonthIndex = -959;
  focused.ageMonths = 959;
  candidate.focusCharacterId = focused.characterId;
  assertWorldInvariants(candidate);
  state = candidate;
  break;
}
if (!state) throw new Error('Could not find a deterministic first-month death seed');

writeFileSync(outputPath, serializePortableArchive(createPortableArchive(state, 0, state.events)), 'utf8');
