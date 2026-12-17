import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ArchiveError } from '../../src/persistence/archive';
import { createM4World } from '../../src/persistence/m4Migration';
import { migrateM4WorldToM5 } from '../../src/persistence/m5Migration';
import { hashCanonical } from '../../src/simulation/core/hash';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { hashM5WorldState } from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';

const M4_REGISTRY = createM4Registry();
const M5_REGISTRY = createM5ContentRegistry();

describe('M5 migration properties (C-04, C-05)', () => {
  it('[C-04] migrateM4WorldToM5 is deterministic, idempotent and never mutates its inputs', { timeout: 120_000 }, () => {
    const samples: string[] = [];
    fc.assert(
      fc.property(fc.stringMatching(/^compat-[a-z0-9]{1,8}$/), (seed) => {
        samples.push(seed);
        const source = createM4World({ seed, registry: M4_REGISTRY });
        const stateBefore = structuredClone(source);
        const eventsBefore = structuredClone(source.events);

        const first = migrateM4WorldToM5(source, source.events, { registry: M5_REGISTRY });
        expect(source).toEqual(stateBefore);
        expect(source.events).toEqual(eventsBefore);

        const second = migrateM4WorldToM5(source, source.events, { registry: M5_REGISTRY });
        expect(hashM5WorldState(second.state)).toBe(hashM5WorldState(first.state));
        expect(hashCanonical(second.state)).toBe(hashCanonical(first.state));
        expect(second.state.worldId).toBe(first.state.worldId);
        expect(second.migrationId).toBe(first.migrationId);
        expect(second.history.checksum).toBe(first.history.checksum);
        expect(second.header.checksum).toBe(first.header.checksum);
        expect(second.marker).toEqual(first.marker);
        expect(source).toEqual(stateBefore);
        expect(source.events).toEqual(eventsBefore);
      }),
      { seed: 20261217, numRuns: 4 },
    );

    expect(samples).toHaveLength(4);
    expect(samples.every((seed) => /^compat-[a-z0-9]{1,8}$/.test(seed))).toBe(true);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });

  it('[C-05] rejects an M5 world passed as an M4 migration source with a clean ArchiveError', () => {
    const m5State = createM5World({ seed: 'compat-m5-as-m4', registry: M5_REGISTRY });
    let caught: unknown;
    try {
      migrateM4WorldToM5(
        m5State as unknown as Parameters<typeof migrateM4WorldToM5>[0],
        m5State.events as unknown as Parameters<typeof migrateM4WorldToM5>[1],
        { registry: M5_REGISTRY },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ArchiveError);
    expect((caught as ArchiveError).code).toBe('IMPORT_INVALID_STATE');
    expect((caught as ArchiveError).message).toMatch(/schema-6|M4 migration source/i);
    expect(hashM5WorldState(m5State)).toBe(hashM5WorldState(createM5World({
      seed: 'compat-m5-as-m4',
      registry: M5_REGISTRY,
    })));
  });
});
