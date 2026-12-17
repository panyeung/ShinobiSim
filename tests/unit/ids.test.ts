import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, deriveStableId, formatSequenceId, isSequenceId } from '../../src/simulation/core/ids';

describe('ids', () => {
  it('formats deterministic, zero-padded sequence ids', () => {
    expect(formatSequenceId('evt', 0)).toBe('evt_000000');
    expect(formatSequenceId('evt', 35)).toBe('evt_00000z');
    expect(formatSequenceId('evt', 36)).toBe('evt_000010');
  });

  it('rejects invalid sequence numbers', () => {
    expect(() => formatSequenceId('evt', -1)).toThrow();
    expect(() => formatSequenceId('evt', 1.5)).toThrow();
    expect(() => formatSequenceId('', 1)).toThrow();
  });

  it('derives stable ids from material without depending on call order', () => {
    const a = deriveStableId('world', 'seed-alpha');
    const b = deriveStableId('world', 'seed-alpha');
    const c = deriveStableId('world', 'seed-beta');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^world_[0-9a-f]{12}$/);
  });

  it('orders identifiers by UTF-16 code units with antisymmetry and transitivity', () => {
    const sign = (value: number): number => (value < 0 ? -1 : value > 0 ? 1 : 0);
    const reference = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
    fc.assert(fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), (left, right) => {
      expect(sign(compareStableIds(left, right))).toBe(reference(left, right));
      expect(sign(compareStableIds(right, left))).toBe(-reference(left, right));
    }), { seed: 20261216, numRuns: 200 });
    fc.assert(fc.property(
      fc.string({ maxLength: 8 }),
      fc.string({ maxLength: 8 }),
      fc.string({ maxLength: 8 }),
      (a, b, c) => {
        if (compareStableIds(a, b) <= 0 && compareStableIds(b, c) <= 0) {
          expect(compareStableIds(a, c)).toBeLessThanOrEqual(0);
        }
      },
    ), { seed: 20261216, numRuns: 200 });
  });

  it('parses its own sequence ids', () => {
    const id = formatSequenceId('evt', 42);
    expect(isSequenceId(id, 'evt')).toBe(true);
    expect(isSequenceId(id, 'cmd')).toBe(false);
  });
});
