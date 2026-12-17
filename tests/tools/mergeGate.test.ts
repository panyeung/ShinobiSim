import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { evaluateGate } from '../../tools/v2-gate';
import type { Manifest, ManifestCheck, PrCheck } from '../../tools/v2-gate';

const OPTIONS = { seed: 20261217, numRuns: 100 } as const;
const ALLOWED_STATES = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const FAILING_STATES = ['PENDING', 'FAILURE', 'QUEUED', 'IN_PROGRESS', 'ERROR', 'UNKNOWN', '', 'success'] as const;

const arbId = fc.string({ minLength: 1, maxLength: 12 });
const arbHead = fc.stringMatching(/^[0-9a-f]{7,40}$/u);
const arbManifestCheck: fc.Arbitrary<ManifestCheck> = fc.record({
  id: arbId,
  command: fc.string({ maxLength: 30 }),
  exitCode: fc.integer({ min: -5, max: 5 }),
  durationMs: fc.nat({ max: 100_000 }),
  status: fc.constantFrom<'pass' | 'fail'>('pass', 'fail'),
});
const arbManifest: fc.Arbitrary<Manifest> = fc.record({
  milestone: fc.string({ minLength: 1, maxLength: 10 }),
  head: arbHead,
  dirty: fc.boolean(),
  generatedAt: fc.string({ minLength: 1, maxLength: 30 }),
  finishedAt: fc.string({ minLength: 1, maxLength: 30 }),
  node: fc.string({ minLength: 1, maxLength: 30 }),
  checks: fc.array(arbManifestCheck, { minLength: 1, maxLength: 5 }),
});
const arbAllowedCheck: fc.Arbitrary<PrCheck> = fc.record({
  name: fc.string({ minLength: 1, maxLength: 15 }),
  state: fc.constantFrom('SUCCESS', 'NEUTRAL', 'SKIPPED'),
});
const arbAllowedPrChecks = fc.array(arbAllowedCheck, { minLength: 1, maxLength: 6 });

function cleanManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    milestone: 'm5.5',
    head: 'abc1234',
    dirty: false,
    generatedAt: '2026-12-17T00:00:00.000Z',
    finishedAt: '2026-12-17T00:01:00.000Z',
    node: 'v26.12.1',
    checks: [
      { id: 'docs:check', command: 'npm run docs:check', exitCode: 0, durationMs: 12, status: 'pass' },
      { id: 'typecheck', command: 'npm run typecheck', exitCode: 0, durationMs: 34, status: 'pass' },
    ],
    ...overrides,
  };
}

function passingPrChecks(): PrCheck[] {
  return [
    { name: 'build', state: 'SUCCESS' },
    { name: 'docs', state: 'NEUTRAL' },
    { name: 'optional', state: 'SKIPPED' },
  ];
}

describe('evaluateGate', () => {
  it('[M5.5] rejects any manifest with a failed check and names the failing check', () => {
    fc.assert(
      fc.property(arbManifest, arbAllowedPrChecks, fc.integer({ min: 0, max: 4 }), (manifest, prChecks, rawIndex) => {
        const index = rawIndex % manifest.checks.length;
        const checks = manifest.checks.map((check, position) => ({
          ...check,
          status: position === index ? 'fail' as const : 'pass' as const,
        }));
        const failingId = checks[index]!.id;
        const result = evaluateGate({
          pause: false,
          manifest: { ...manifest, dirty: false, checks },
          prHead: manifest.head,
          prChecks,
        });

        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
        expect(result.reasons.join('\n')).toContain(failingId);
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when manifest.head differs from PR head and accepts equal heads', () => {
    fc.assert(
      fc.property(arbHead, arbHead, (manifestHead, prHead) => {
        fc.pre(manifestHead !== prHead);
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest({ head: manifestHead }),
          prHead,
          prChecks: passingPrChecks(),
        });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );
    fc.assert(
      fc.property(arbHead, (head) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest({ head }),
          prHead: head,
          prChecks: passingPrChecks(),
        });
        expect(result).toEqual({ green: true, reasons: [] });
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when PR head is missing or not a string', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean(), fc.constant({})), (prHead) => {
        const result = evaluateGate({ pause: false, manifest: cleanManifest(), prHead, prChecks: passingPrChecks() });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );
  });

  it('[M5.5] rejects missing manifest fields, empty checks and garbage manifests without throwing', () => {
    const requiredKeys = ['milestone', 'head', 'dirty', 'generatedAt', 'finishedAt', 'node', 'checks'] as const;
    fc.assert(
      fc.property(fc.constantFrom(...requiredKeys), (key) => {
        const manifest: Record<string, unknown> = { ...cleanManifest() };
        delete manifest[key];
        const result = evaluateGate({ pause: false, manifest, prHead: cleanManifest().head, prChecks: passingPrChecks() });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );

    const garbage = fc.oneof(
      fc.constant(undefined),
      fc.constant(null),
      fc.integer(),
      fc.string(),
      fc.boolean(),
      fc.constant([]),
      fc.constant([1, 2, 3]),
      fc.jsonValue(),
    );
    fc.assert(
      fc.property(garbage, (manifest) => {
        const result = evaluateGate({
          pause: false,
          manifest,
          prHead: cleanManifest().head,
          prChecks: passingPrChecks(),
        });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );

    expect(evaluateGate({
      pause: false,
      manifest: cleanManifest({ checks: [] }),
      prHead: cleanManifest().head,
      prChecks: passingPrChecks(),
    }).green).toBe(false);

    fc.assert(
      fc.property(fc.constantFrom('pass', 'fail').map((status) => `${status}!`), (invalidStatus) => {
        const manifest: Record<string, unknown> = {
          ...cleanManifest(),
          checks: [{ id: 'typecheck', command: 'npm run typecheck', exitCode: 0, durationMs: 1, status: invalidStatus }],
        };
        const result = evaluateGate({ pause: false, manifest, prHead: cleanManifest().head, prChecks: passingPrChecks() });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );

    fc.assert(
      fc.property(fc.constantFrom({}, { id: 'typecheck' }, { status: 'pass' }, null, 'pass', 42), (check) => {
        const manifest: Record<string, unknown> = { ...cleanManifest(), checks: [check] };
        const result = evaluateGate({ pause: false, manifest, prHead: cleanManifest().head, prChecks: passingPrChecks() });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when manifest was produced on a dirty tree', () => {
    fc.assert(
      fc.property(fc.constantFrom(true), (dirty) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest({ dirty }),
          prHead: cleanManifest().head,
          prChecks: passingPrChecks(),
        });
        expect(result.green).toBe(false);
        expect(result.reasons.join('\n')).toContain('dirty');
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks whenever the PAUSE switch exists', () => {
    fc.assert(
      fc.property(arbManifest, arbAllowedPrChecks, (manifest, prChecks) => {
        const result = evaluateGate({
          pause: true,
          manifest: { ...manifest, dirty: false, checks: manifest.checks.map((check) => ({ ...check, status: 'pass' as const })) },
          prHead: manifest.head,
          prChecks,
        });
        expect(result.green).toBe(false);
        expect(result.reasons.join('\n')).toContain('PAUSE');
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks any PR check whose state is not SUCCESS, NEUTRAL or SKIPPED', () => {
    fc.assert(
      fc.property(
        fc.array(arbAllowedCheck, { maxLength: 3 }),
        fc.record({
          name: fc.string({ minLength: 1, maxLength: 10 }),
          state: fc.constantFrom(...FAILING_STATES),
        }),
        (allowed, bad) => {
          const result = evaluateGate({
            pause: false,
            manifest: cleanManifest(),
            prHead: cleanManifest().head,
            prChecks: [...allowed, bad],
          });
          expect(result.green).toBe(false);
          const joined = result.reasons.join('\n');
          expect(joined).toContain(bad.name);
          if (bad.state.length > 0) expect(joined).toContain(bad.state);
        },
      ),
      { ...OPTIONS, numRuns: 200 },
    );

    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.constant([]), fc.constant({}), fc.integer(), fc.string()), (prChecks) => {
        const result = evaluateGate({ pause: false, manifest: cleanManifest(), prHead: cleanManifest().head, prChecks });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );
  });

  it('[M5.5] is green with empty reasons when all conditions hold', () => {
    fc.assert(
      fc.property(
        arbHead,
        fc.array(arbAllowedCheck, { minLength: 1, maxLength: 6 }),
        (head, prChecks) => {
          for (const check of prChecks) expect(ALLOWED_STATES.has(check.state)).toBe(true);
          const result = evaluateGate({
            pause: false,
            manifest: cleanManifest({ head }),
            prHead: head,
            prChecks,
          });
          expect(result).toEqual({ green: true, reasons: [] });
        },
      ),
      OPTIONS,
    );
  });

  it('[M5.5] is total over arbitrary JSON inputs and never throws', () => {
    const arbInput = fc.record({
      pause: fc.boolean(),
      manifest: fc.jsonValue(),
      prHead: fc.jsonValue(),
      prChecks: fc.jsonValue(),
    });
    fc.assert(
      fc.property(arbInput, (input) => {
        const result = evaluateGate(input);
        expect(typeof result.green).toBe('boolean');
        expect(Array.isArray(result.reasons)).toBe(true);
        for (const reason of result.reasons) expect(typeof reason).toBe('string');
        if (result.green) expect(result.reasons).toEqual([]);
        else expect(result.reasons.length).toBeGreaterThan(0);
      }),
      { ...OPTIONS, numRuns: 300 },
    );
  });

  it('[M5.5] blocks pending PR CI states explicitly', () => {
    const manifest = cleanManifest();
    const result = evaluateGate({
      pause: false,
      manifest,
      prHead: manifest.head,
      prChecks: [{ name: 'ci', state: 'SUCCESS' }, { name: 'heavy-test', state: 'PENDING' }],
    });
    expect(result.green).toBe(false);
    expect(result.reasons.join('\n')).toContain('heavy-test');
    expect(result.reasons.join('\n')).toContain('PENDING');
  });
});
