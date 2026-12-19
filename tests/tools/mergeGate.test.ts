import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { evaluateGate, selectCiRun } from '../../tools/v2-gate';
import type { CiRun, Manifest, ManifestCheck, PrCheck } from '../../tools/v2-gate';

const OPTIONS = { seed: 20261217, numRuns: 100 } as const;
const ALLOWED_STATES = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const FAILING_STATES = ['PENDING', 'FAILURE', 'QUEUED', 'IN_PROGRESS', 'ERROR', 'UNKNOWN', '', 'success'] as const;

const arbId = fc.string({ minLength: 1, maxLength: 12 });
const arbHead = fc.stringMatching(/^[0-9a-f]{7,40}$/u);
const arbDatabaseId = fc.integer({ min: 1, max: 1_000_000_000 });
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

function passingCiRun(head: string, overrides: Partial<CiRun> = {}): CiRun {
  return {
    databaseId: 50436275818,
    headSha: head,
    status: 'completed',
    conclusion: 'success',
    ...overrides,
  };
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
          ciRun: passingCiRun(manifest.head),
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
          ciRun: passingCiRun(prHead),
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
          ciRun: passingCiRun(head),
        });
        expect(result).toEqual({ green: true, reasons: [] });
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when PR head is missing or not a string', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean(), fc.constant({})), (prHead) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead,
          prChecks: passingPrChecks(),
          ciRun: passingCiRun(cleanManifest().head),
        });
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
        const result = evaluateGate({
          pause: false,
          manifest,
          prHead: cleanManifest().head,
          prChecks: passingPrChecks(),
          ciRun: passingCiRun(cleanManifest().head),
        });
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
          ciRun: passingCiRun(cleanManifest().head),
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
      ciRun: passingCiRun(cleanManifest().head),
    }).green).toBe(false);

    fc.assert(
      fc.property(fc.constantFrom('pass', 'fail').map((status) => `${status}!`), (invalidStatus) => {
        const manifest: Record<string, unknown> = {
          ...cleanManifest(),
          checks: [{ id: 'typecheck', command: 'npm run typecheck', exitCode: 0, durationMs: 1, status: invalidStatus }],
        };
        const result = evaluateGate({
          pause: false,
          manifest,
          prHead: cleanManifest().head,
          prChecks: passingPrChecks(),
          ciRun: passingCiRun(cleanManifest().head),
        });
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );

    fc.assert(
      fc.property(fc.constantFrom({}, { id: 'typecheck' }, { status: 'pass' }, null, 'pass', 42), (check) => {
        const manifest: Record<string, unknown> = { ...cleanManifest(), checks: [check] };
        const result = evaluateGate({
          pause: false,
          manifest,
          prHead: cleanManifest().head,
          prChecks: passingPrChecks(),
          ciRun: passingCiRun(cleanManifest().head),
        });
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
          ciRun: passingCiRun(cleanManifest().head),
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
          ciRun: passingCiRun(manifest.head),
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
            ciRun: passingCiRun(cleanManifest().head),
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
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead: cleanManifest().head,
          prChecks,
          ciRun: passingCiRun(cleanManifest().head),
        });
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
        arbDatabaseId,
        fc.array(arbAllowedCheck, { minLength: 1, maxLength: 6 }),
        (head, databaseId, prChecks) => {
          for (const check of prChecks) expect(ALLOWED_STATES.has(check.state)).toBe(true);
          const result = evaluateGate({
            pause: false,
            manifest: cleanManifest({ head }),
            prHead: head,
            prChecks,
            ciRun: passingCiRun(head, { databaseId }),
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
      ciRun: fc.jsonValue(),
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
      ciRun: passingCiRun(manifest.head),
    });
    expect(result.green).toBe(false);
    expect(result.reasons.join('\n')).toContain('heavy-test');
    expect(result.reasons.join('\n')).toContain('PENDING');
  });
});

describe('evaluateGate CI run validation', () => {
  const head = cleanManifest().head;

  it('[M6-CI-MANIFEST] rejects any CI run whose conclusion is not exact lowercase success', () => {
    const badConclusions: Array<string | null> = [
      'failure',
      'cancelled',
      'skipped',
      '',
      'pending',
      'SUCCESS',
      'Success',
      'success ',
      'success\n',
      null,
    ];
    fc.assert(
      fc.property(fc.constantFrom(...badConclusions), (conclusion) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead: head,
          prChecks: passingPrChecks(),
          ciRun: { ...passingCiRun(head), conclusion },
        });
        expect(result.green).toBe(false);
        const joined = result.reasons.join('\n');
        expect(joined).toContain('CI run conclusion 非 success');
        expect(joined).toContain(`=${String(conclusion)})`);
      }),
      OPTIONS,
    );
  });

  it('[M6-CI-MANIFEST] rejects any CI run whose status is not completed', () => {
    const badStatuses = fc.oneof(
      fc.string({ maxLength: 30 }).filter((status) => status !== 'completed'),
      fc.constant(''),
      fc.constant('COMPLETED'),
      fc.constant('completed '),
    );
    fc.assert(
      fc.property(badStatuses, (status) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead: head,
          prChecks: passingPrChecks(),
          ciRun: { ...passingCiRun(head), status },
        });
        expect(result.green).toBe(false);
        const joined = result.reasons.join('\n');
        expect(joined).toContain('CI run 未完成');
        expect(joined).toContain(`status=${status}`);
      }),
      OPTIONS,
    );
  });

  it('[M6-CI-MANIFEST] rejects a CI run whose headSha differs from PR head or is not a string', () => {
    fc.assert(
      fc.property(arbHead, arbHead, (runHead, prHead) => {
        fc.pre(runHead !== prHead);
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest({ head: prHead }),
          prHead,
          prChecks: passingPrChecks(),
          ciRun: passingCiRun(runHead),
        });
        expect(result.green).toBe(false);
        const joined = result.reasons.join('\n');
        expect(joined).toContain('CI run headSha');
        expect(joined).toContain(runHead);
        expect(joined).toContain(prHead);
        expect(joined).toContain('不一致');
      }),
      OPTIONS,
    );

    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean(), fc.constant({})), (headSha) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead: head,
          prChecks: passingPrChecks(),
          ciRun: { ...passingCiRun(head), headSha: headSha as unknown as string },
        });
        expect(result.green).toBe(false);
        expect(result.reasons.join('\n')).toContain('CI run headSha');
        expect(result.reasons.join('\n')).toContain('不一致');
      }),
      OPTIONS,
    );
  });

  it('[M6-CI-MANIFEST] rejects missing or non-object ciRun with fail-closed reasons', () => {
    const garbage = fc.oneof(
      fc.constant(undefined),
      fc.constant(null),
      fc.integer(),
      fc.string(),
      fc.boolean(),
      fc.constant([]),
      fc.constant([passingCiRun(head)]),
    );
    fc.assert(
      fc.property(garbage, (ciRun) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead: head,
          prChecks: passingPrChecks(),
          ciRun,
        });
        expect(result.green).toBe(false);
        expect(result.reasons.join('\n')).toContain('CI run 信息缺失');
      }),
      OPTIONS,
    );
  });

  it('[M6-CI-MANIFEST] is green iff ciRun is a completed successful run for the PR head and manifest/prChecks hold', () => {
    const isValidCiRun = (value: unknown): boolean =>
      typeof value === 'object'
      && value !== null
      && !Array.isArray(value)
      && (value as Record<string, unknown>).headSha === head
      && (value as Record<string, unknown>).status === 'completed'
      && (value as Record<string, unknown>).conclusion === 'success';

    fc.assert(
      fc.property(fc.jsonValue(), (ciRun) => {
        const result = evaluateGate({
          pause: false,
          manifest: cleanManifest(),
          prHead: head,
          prChecks: passingPrChecks(),
          ciRun,
        });
        expect(result.green).toBe(isValidCiRun(ciRun));
        if (!result.green) expect(result.reasons.join('\n')).toContain('CI run');
      }),
      { ...OPTIONS, numRuns: 300 },
    );
  });
});

describe('selectCiRun', () => {
  it('[M6-CI-MANIFEST] picks the highest databaseId among runs matching the head and ignores other heads', () => {
    const head = 'abc1234';
    const arbRun = fc.record({
      databaseId: arbDatabaseId,
      headSha: fc.constantFrom(head, 'def5678', ''),
      status: fc.constantFrom('completed', 'in_progress', 'queued'),
      conclusion: fc.constantFrom<string | null>('success', 'failure', null),
    });
    fc.assert(
      fc.property(fc.array(arbRun, { maxLength: 20 }), (runs) => {
        const matching = runs.filter((run) => run.headSha === head);
        const result = selectCiRun(runs, head);
        if (matching.length === 0) {
          expect(result).toBeNull();
          return;
        }
        const maxId = Math.max(...matching.map((run) => run.databaseId));
        const source = matching.find((run) => run.databaseId === maxId)!;
        expect(result).not.toBeNull();
        expect(result!.databaseId).toBe(maxId);
        expect(result!.headSha).toBe(head);
        expect(result!.status).toBe(source.status);
        expect(result!.conclusion).toBe(source.conclusion);
      }),
      OPTIONS,
    );
  });

  it('[M6-CI-MANIFEST] returns null when no run matches the head', () => {
    expect(selectCiRun([], 'abc1234')).toBeNull();
    expect(selectCiRun([
      { databaseId: 1, headSha: 'def5678', status: 'completed', conclusion: 'success' },
      { databaseId: 2, headSha: 'abc12345', status: 'completed', conclusion: 'success' },
    ], 'abc1234')).toBeNull();
  });

  it('[M6-CI-MANIFEST] ignores malformed entries and is total over arbitrary JSON', () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.jsonValue(), (runs, head) => {
        const result = selectCiRun(runs, head);
        if (result !== null && typeof result === 'object' && result !== undefined) {
          expect(typeof result.databaseId).toBe('number');
          expect(result.headSha).toBe(head);
        }
      }),
      { ...OPTIONS, numRuns: 200 },
    );
    expect(selectCiRun(undefined, 'abc1234')).toBeNull();
    expect(selectCiRun('not-an-array', 'abc1234')).toBeNull();
    expect(selectCiRun({ databaseId: 1, headSha: 'abc1234' }, 'abc1234')).toBeNull();
    expect(selectCiRun([null, 1, 'x', { databaseId: 'nope', headSha: 'abc1234' }], 'abc1234')).toBeNull();
    expect(selectCiRun([
      null,
      { databaseId: 1, headSha: 'abc1234', status: 'completed', conclusion: 'success' },
      { databaseId: 5, headSha: 'abc1234', status: 'completed', conclusion: 'success' },
      { databaseId: 9, headSha: 'other', status: 'completed', conclusion: 'success' },
    ], 'abc1234')).toEqual({ databaseId: 5, headSha: 'abc1234', status: 'completed', conclusion: 'success' });
  });
});
