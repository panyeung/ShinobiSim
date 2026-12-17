import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  createM5PortableArchive,
  parseM5PortableArchive,
  serializeM5PortableArchive,
} from '../../src/persistence/m5Archive';
import { hashCanonical } from '../../src/simulation/core/hash';
import { advanceM5Month } from '../../src/simulation/core/m5Engine';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID, hashM5WorldState } from '../../src/simulation/core/m5State';
import type { M5ArchiveEvent, M5WorldState } from '../../src/simulation/core/m5Types';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { M5RunArchiveTracker } from '../../tools/m5-harness';

const REGISTRY = createM5ContentRegistry();
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

function advanceMonths(
  created: M5WorldState,
  months: number,
): { readonly state: M5WorldState; readonly events: readonly M5ArchiveEvent[] } {
  let state = created;
  const tracker = new M5RunArchiveTracker(state);
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM5Month({
      state,
      archive: tracker.nextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') {
      throw new Error(`M5 month did not apply: ${outcome.result.status}`);
    }
    tracker.onAdvanceMonth(outcome.result.events);
    state = outcome.state;
  }
  return { state, events: tracker.events };
}

describe('M5 portable archive round-trip (C-03)', () => {
  it('[C-03] keeps state, hash and history across generated seeds and month counts', { timeout: 120_000 }, () => {
    const samples: { readonly seed: string; readonly months: number }[] = [];
    fc.assert(
      fc.property(
        fc.stringMatching(/^compat-[a-z0-9]{1,8}$/),
        fc.integer({ min: 0, max: 2 }),
        (seed, months) => {
          samples.push({ seed, months });
          const created = createM5World({ seed, registry: REGISTRY });
          const { state, events } = advanceMonths(created, months);
          const archive = createM5PortableArchive(state, 1_700_000_000_000, events, OPTIONS);
          const parsed = parseM5PortableArchive(serializeM5PortableArchive(archive), OPTIONS);

          expect(hashM5WorldState(parsed.state)).toBe(hashM5WorldState(state));
          expect(hashCanonical(parsed.state)).toBe(hashCanonical(state));
          expect(parsed.state.worldId).toBe(state.worldId);
          expect(parsed.state.revision).toBe(state.revision);
          expect(parsed.state.clock.monthIndex).toBe(state.clock.monthIndex);
          expect(parsed.objectiveEvents).toEqual(events);
        },
      ),
      { seed: 20261217, numRuns: 4 },
    );

    expect(samples).toHaveLength(4);
    expect(samples.every(({ seed }) => /^compat-[a-z0-9]{1,8}$/.test(seed))).toBe(true);
    expect(new Set(samples.map(({ seed }) => seed)).size).toBeGreaterThan(1);
    expect(Math.max(...samples.map(({ months }) => months))).toBeGreaterThan(0);
  });
});
