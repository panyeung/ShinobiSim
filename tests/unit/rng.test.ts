import { describe, expect, it } from 'vitest';

import {
  RNG_ALGORITHM,
  RNG_VERSION,
  RngStreams,
  fnv1a64,
  seedTextToUint64,
  splitmix64Next,
} from '../../src/simulation/core/rng';

describe('versioned seeded RNG', () => {
  it('matches the published SplitMix64 reference values', () => {
    let state = 0n;
    const values: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const next = splitmix64Next(state);
      state = next.state;
      values.push(next.value.toString(16).padStart(16, '0'));
    }
    expect(values).toEqual(['e220a8397b1dcdaf', '6e789e6aa1b965f4', '06c45d188009454f']);
  });

  it('declares its algorithm identity', () => {
    expect(RNG_ALGORITHM).toBe('splitmix64');
    expect(RNG_VERSION).toBe(1);
  });

  it('derives a stable 64-bit seed from text', () => {
    expect(fnv1a64('')).toBe(0xcbf29ce484222325n);
    expect(seedTextToUint64('shinobi')).toBe(seedTextToUint64('shinobi'));
    expect(seedTextToUint64('shinobi')).not.toBe(seedTextToUint64('shinobi '));
  });

  it('replays the same sequence for the same seed and stream', () => {
    const a = RngStreams.fromSeed('seed-one', ['world.pulse']);
    const b = RngStreams.fromSeed('seed-one', ['world.pulse']);
    const left = [a.nextUint64('world.pulse'), a.nextUint64('world.pulse')];
    const right = [b.nextUint64('world.pulse'), b.nextUint64('world.pulse')];
    expect(left).toEqual(right);
  });

  it('keeps streams independent and deterministic', () => {
    const a = RngStreams.fromSeed('seed-one', ['alpha', 'beta']);
    const b = RngStreams.fromSeed('seed-one', ['alpha', 'beta']);
    const alpha1 = a.nextUint64('alpha');
    const beta1 = a.nextUint64('beta');
    const beta2 = b.nextUint64('beta');
    const alpha2 = b.nextUint64('alpha');
    expect(alpha1).toBe(alpha2);
    expect(beta1).toBe(beta2);
    expect(alpha1).not.toBe(beta1);
  });

  it('produces bounded integers and floats', () => {
    const rng = RngStreams.fromSeed('bounds', ['stream']);
    const ints = Array.from({ length: 200 }, () => rng.nextInt('stream', 10));
    expect(ints.every((value) => Number.isInteger(value) && value >= 0 && value < 10)).toBe(true);
    expect(new Set(ints).size).toBeGreaterThan(1);

    const floats = Array.from({ length: 50 }, () => rng.nextFloat('stream'));
    expect(floats.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(() => rng.nextInt('stream', 0)).toThrow();
    expect(() => rng.nextInt('stream', -5)).toThrow();
  });

  it('round-trips a serialized snapshot without changing future draws', () => {
    const rng = RngStreams.fromSeed('snapshot', ['a', 'b']);
    rng.nextUint64('a');
    rng.nextUint64('b');
    const snapshot = rng.snapshot();
    const restored = RngStreams.fromSnapshot(snapshot);
    expect(restored.nextUint64('a')).toBe(rng.nextUint64('a'));
    expect(restored.snapshot()).toEqual(rng.snapshot());
    expect(snapshot.algorithm).toBe('splitmix64');
    expect(snapshot.version).toBe(1);
    expect(snapshot.streams.a).toMatch(/^[0-9a-f]{16}$/);
  });

  it('fails closed on malformed snapshots', () => {
    expect(() =>
      RngStreams.fromSnapshot({
        algorithm: 'splitmix64',
        version: 1,
        seedUint64: '0000000000000000',
        streams: { a: 'not-hex' },
      }),
    ).toThrow();
  });
});
