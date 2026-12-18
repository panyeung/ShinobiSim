import { describe, expect, it } from 'vitest';

// @ts-expect-error The M6 golden CLI is a .mts module exporting the scenario runner.
import { runM6GoldenScenario } from '../../tools/golden-run.mts';

// Prefix checkpoint hashes captured from wt/t_5ce921b3@1eeba96 before the
// archive-link detach fix. The scenario rejected at month 20 on that commit,
// so month-6/12/18 are the pinned pre-fix checkpoints.
const PREFIX_HASHES = {
  'month-6': 'sha256:0754393362a1ff5a53e949b09e441951e1cdb504a77a812b38e1c6031113b583',
  'month-12': 'sha256:69ad47998a91139e98f8e4a6bbb987d4f33527a3edce5d4c1910245a72aa0cb3',
  'month-18': 'sha256:b3e189dea1005948642ad96c4e9a2b12173e216012e020f3e7a15dabead4853b',
} as const;

describe('M6 golden reconciliation', () => {
  it('completes 24 months and preserves the month-6/12/18 prefix hashes from 1eeba96', { timeout: 180_000 }, () => {
    const snapshot = runM6GoldenScenario();
    expect(snapshot.final.monthIndex).toBe(24);
    const checkpoints = new Map(snapshot.checkpoints.map((checkpoint) => [checkpoint.label, checkpoint]));
    for (const [label, expectedHash] of Object.entries(PREFIX_HASHES)) {
      const checkpoint = checkpoints.get(label);
      expect(checkpoint, label).toBeDefined();
      expect(checkpoint!.hash, label).toBe(expectedHash);
    }
  });
});
