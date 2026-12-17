import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical, sha256Hex } from '../../src/simulation/core/hash';

describe('canonical state hashing', () => {
  it('sorts object keys while preserving array order', () => {
    expect(canonicalJson({ b: 2, a: [3, 1] })).toBe('{"a":[3,1],"b":2}');
    expect(canonicalJson({ a: [1, 3] })).not.toBe(canonicalJson({ a: [3, 1] }));
  });

  it('matches an independent SHA-256 implementation', () => {
    const text = canonicalJson({ z: 'last', a: 1, list: [true, null] });
    const expected = createHash('sha256').update(text, 'utf8').digest('hex');
    expect(text).toBe('{"a":1,"list":[true,null],"z":"last"}');
    expect(sha256Hex(text)).toBe(expected);
    expect(hashCanonical({ z: 'last', a: 1, list: [true, null] })).toBe(`sha256:${expected}`);
  });

  it('is insensitive to object key insertion order', () => {
    const left = hashCanonical({ b: { d: 4, c: 3 }, a: 1 });
    const right = hashCanonical({ a: 1, b: { c: 3, d: 4 } });
    expect(left).toBe(right);
  });

  it('canonicalizes negative zero to zero', () => {
    expect(canonicalJson(-0)).toBe('0');
    expect(canonicalJson({ value: -0 })).toBe('{"value":0}');
    expect(hashCanonical(-0)).toBe(hashCanonical(0));
  });

  it('refuses values that cannot round-trip through JSON', () => {
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson(Number.NaN)).toThrow();
    expect(() => canonicalJson(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => canonicalJson({ a: () => 1 })).toThrow();

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => canonicalJson(cyclic)).toThrow();
  });
});
