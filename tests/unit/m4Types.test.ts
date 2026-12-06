import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { m3ArchiveEventSchema } from '../../src/simulation/core/types';
import { m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';

const sha = 'a'.repeat(64);
const upgradedEvent = {
  eventFormatVersion: 4,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_000000000000',
    sourceEngineVersion: '0.5.0',
    sourceSchemaVersion: 5,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: sha,
    targetEngineVersion: '0.6.0',
    targetSchemaVersion: 6,
    targetOrigin: 'new',
    targetContentVersion: 'shinobi-m4@1.0.0',
    targetContentHash: `sha256:${sha}`,
    migrationId: sha,
  },
} as const;

describe('M4 versioned event contract', () => {
  it('accepts the strict v4 upgrade marker while frozen M3 rejects it', () => {
    expect(m4ArchiveEventSchema.parse(upgradedEvent)).toEqual(upgradedEvent);
    expect(m3ArchiveEventSchema.safeParse(upgradedEvent).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({ ...upgradedEvent, unlisted: true }).success).toBe(false);
  });

  it('rejects every migration id that is not exactly 64 lowercase hex characters', () => {
    fc.assert(
      fc.property(fc.string().filter((value) => !/^[0-9a-f]{64}$/.test(value)), (migrationId) => {
        const candidate = {
          ...upgradedEvent,
          payload: { ...upgradedEvent.payload, migrationId },
        };
        expect(m4ArchiveEventSchema.safeParse(candidate).success).toBe(false);
      }),
      { seed: 20261205, numRuns: 100 },
    );
  });
});
