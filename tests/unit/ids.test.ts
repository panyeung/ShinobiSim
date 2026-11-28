import { describe, expect, it } from 'vitest';

import { deriveStableId, formatSequenceId, isSequenceId } from '../../src/simulation/core/ids';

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

  it('parses its own sequence ids', () => {
    const id = formatSequenceId('evt', 42);
    expect(isSequenceId(id, 'evt')).toBe(true);
    expect(isSequenceId(id, 'cmd')).toBe(false);
  });
});
