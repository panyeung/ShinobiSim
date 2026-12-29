import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  BASE_CHECK_IDS,
  MILESTONE_EXTRA_CHECK_IDS,
  evaluateGate,
  requiredCheckIds,
  selectCiRun,
} from '../../tools/v2-gate';
import type { CiRun, GateInput, GateVerdict, Manifest, ManifestCheck, PrCheck } from '../../tools/v2-gate';

const OPTIONS = { seed: 20261217, numRuns: 100 } as const;
const ALLOWED_STATES = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const FAILING_STATES = ['PENDING', 'FAILURE', 'QUEUED', 'IN_PROGRESS', 'ERROR', 'UNKNOWN', '', 'success'] as const;
const SUPPORTED_MILESTONES = ['m5.5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11'] as const;
const PROTOTYPE_KEYS = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf'] as const;

const arbHead = fc.stringMatching(/^[0-9a-f]{7,40}$/u);
const arbDatabaseId = fc.integer({ min: 1, max: 1_000_000_000 });
const arbExtraId = fc.stringMatching(/^[a-z][a-z0-9:-]{0,10}$/u);
const arbShuffleKeys = fc.array(fc.integer(), { minLength: 10, maxLength: 10 });
const arbAllowedCheck: fc.Arbitrary<PrCheck> = fc.record({
  name: fc.string({ minLength: 1, maxLength: 15 }),
  state: fc.constantFrom('SUCCESS', 'NEUTRAL', 'SKIPPED'),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validChecks(milestone: string): ManifestCheck[] {
  return requiredCheckIds(milestone).map((id, index) => ({
    id,
    command: `npm run ${id}`,
    exitCode: 0,
    durationMs: 10 + index,
    status: 'pass' as const,
  }));
}

function validManifest(milestone: string, overrides: Partial<Manifest> = {}): Manifest {
  return {
    milestone,
    head: 'abc1234',
    dirty: false,
    generatedAt: '2026-12-17T00:00:00.000Z',
    finishedAt: '2026-12-17T00:01:00.000Z',
    node: 'v26.12.1',
    checks: validChecks(milestone),
    ...overrides,
  };
}

function cleanManifest(overrides: Partial<Manifest> = {}): Manifest {
  return validManifest('m5.5', overrides);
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

function gateInput(manifest: unknown, overrides: Partial<GateInput> = {}): GateInput {
  const record = isRecord(manifest) ? manifest : null;
  const head = record !== null && typeof record.head === 'string' && record.head.length > 0 ? record.head : 'abc1234';
  const milestone = record !== null && typeof record.milestone === 'string' && record.milestone.length > 0
    ? record.milestone
    : 'm5.5';
  return {
    pause: false,
    milestone,
    manifest,
    prHead: head,
    prChecks: passingPrChecks(),
    ciRun: passingCiRun(head),
    ...overrides,
  };
}

function permute<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, key: keys[index] ?? 0, index }))
    .sort((left, right) => left.key - right.key || left.index - right.index)
    .map((entry) => entry.item);
}

function extraCheck(id: string, index: number): ManifestCheck {
  return { id, command: `npm run ${id}`, exitCode: 0, durationMs: index, status: 'pass' };
}

function pickMilestone(raw: number): (typeof SUPPORTED_MILESTONES)[number] {
  return SUPPORTED_MILESTONES[Math.abs(raw) % SUPPORTED_MILESTONES.length]!;
}

describe('evaluateGate', () => {
  it('[M5.5] rejects any manifest with a failed check and names the failing check', () => {
    fc.assert(
      fc.property(arbShuffleKeys, (keys) => {
        for (const milestone of SUPPORTED_MILESTONES) {
          const base = validManifest(milestone);
          const index = Math.abs(keys[0]!) % base.checks.length;
          const checks = base.checks.map((check, position) => (position === index
            ? { ...check, status: 'fail' as const, exitCode: 1 }
            : check));
          const failingId = checks[index]!.id;
          const result = evaluateGate(gateInput({ ...base, checks }, { milestone }));

          expect(result.green).toBe(false);
          expect(result.reasons.length).toBeGreaterThan(0);
          expect(result.reasons.join('\n')).toContain(failingId);
          expect(result.reasons.join('\n')).toContain('未通过');
        }
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when manifest.head differs from PR head and accepts equal heads', () => {
    fc.assert(
      fc.property(arbHead, arbHead, (manifestHead, prHead) => {
        fc.pre(manifestHead !== prHead);
        const result = evaluateGate(gateInput(cleanManifest({ head: manifestHead }), { milestone: 'm5.5', prHead }));
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );
    fc.assert(
      fc.property(arbHead, (head) => {
        const result = evaluateGate(gateInput(cleanManifest({ head }), { milestone: 'm5.5' }));
        expect(result).toEqual({ green: true, reasons: [] });
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when PR head is missing or not a string', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean(), fc.constant({})), (prHead) => {
        const result = evaluateGate(gateInput(cleanManifest(), { milestone: 'm5.5', prHead }));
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
        const result = evaluateGate(gateInput(manifest, { milestone: 'm5.5' }));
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
        const result = evaluateGate(gateInput(manifest, { milestone: 'm5.5' }));
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );

    expect(evaluateGate(gateInput(cleanManifest({ checks: [] }), { milestone: 'm5.5' })).green).toBe(false);

    fc.assert(
      fc.property(fc.constantFrom('pass', 'fail').map((status) => `${status}!`), (invalidStatus) => {
        const manifest: Record<string, unknown> = {
          ...cleanManifest(),
          checks: [{ id: 'typecheck', command: 'npm run typecheck', exitCode: 0, durationMs: 1, status: invalidStatus }],
        };
        const result = evaluateGate(gateInput(manifest, { milestone: 'm5.5' }));
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );

    fc.assert(
      fc.property(fc.constantFrom({}, { id: 'typecheck' }, { status: 'pass' }, null, 'pass', 42), (check) => {
        const manifest: Record<string, unknown> = { ...cleanManifest(), checks: [check] };
        const result = evaluateGate(gateInput(manifest, { milestone: 'm5.5' }));
        expect(result.green).toBe(false);
        expect(result.reasons.length).toBeGreaterThan(0);
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks when manifest was produced on a dirty tree', () => {
    fc.assert(
      fc.property(fc.constantFrom(true), (dirty) => {
        const result = evaluateGate(gateInput(cleanManifest({ dirty }), { milestone: 'm5.5' }));
        expect(result.green).toBe(false);
        expect(result.reasons.join('\n')).toContain('dirty');
      }),
      OPTIONS,
    );
  });

  it('[M5.5] blocks whenever the PAUSE switch exists', () => {
    fc.assert(
      fc.property(fc.integer(), (raw) => {
        const milestone = pickMilestone(raw);
        const manifest = validManifest(milestone);
        const result = evaluateGate(gateInput(manifest, { milestone, pause: true, prChecks: passingPrChecks() }));
        expect(result.green).toBe(false);
        expect(result.reasons.join('\n')).toContain('PAUSE');
        expect(result.reasons).toHaveLength(1);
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
          const result = evaluateGate(gateInput(cleanManifest(), { milestone: 'm5.5', prChecks: [...allowed, bad] }));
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
        const result = evaluateGate(gateInput(cleanManifest(), { milestone: 'm5.5', prChecks }));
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
          const result = evaluateGate(gateInput(cleanManifest({ head }), {
            milestone: 'm5.5',
            prChecks,
            ciRun: passingCiRun(head, { databaseId }),
          }));
          expect(result).toEqual({ green: true, reasons: [] });
        },
      ),
      OPTIONS,
    );
  });

  it('[M5.5] is total over arbitrary JSON inputs and never throws', () => {
    const arbInput = fc.record({
      pause: fc.boolean(),
      milestone: fc.jsonValue(),
      manifest: fc.jsonValue(),
      prHead: fc.jsonValue(),
      prChecks: fc.jsonValue(),
      ciRun: fc.jsonValue(),
    });
    fc.assert(
      fc.property(arbInput, (input) => {
        const result = evaluateGate(input as unknown as GateInput);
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
    const result = evaluateGate(gateInput(manifest, {
      milestone: 'm5.5',
      prChecks: [{ name: 'ci', state: 'SUCCESS' }, { name: 'heavy-test', state: 'PENDING' }],
    }));
    expect(result.green).toBe(false);
    expect(result.reasons.join('\n')).toContain('heavy-test');
    expect(result.reasons.join('\n')).toContain('PENDING');
  });

  it('[M7-P0] accepts any permutation of the complete required set for every supported milestone', () => {
    fc.assert(
      fc.property(arbShuffleKeys, (keys) => {
        for (const milestone of SUPPORTED_MILESTONES) {
          const base = validManifest(milestone);
          const checks = permute(base.checks, keys);
          expect(checks).toHaveLength(requiredCheckIds(milestone).length);
          const result = evaluateGate(gateInput({ ...base, checks }, { milestone }));
          expect(result).toEqual({ green: true, reasons: [] });
        }
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] accepts a complete required set plus any number of unique passing extras', () => {
    fc.assert(
      fc.property(fc.array(arbExtraId, { maxLength: 6 }), fc.integer(), (rawExtras, raw) => {
        const milestone = pickMilestone(raw);
        const required = requiredCheckIds(milestone);
        const extras = [...new Set(rawExtras)].filter((id) => !required.includes(id));
        const base = validManifest(milestone);
        const checks = [...base.checks, ...extras.map((id, index) => extraCheck(id, index))];
        expect(evaluateGate(gateInput({ ...base, checks }, { milestone }))).toEqual({ green: true, reasons: [] });
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] rejects any manifest missing a required check (including an empty array) and names the missing ids', () => {
    fc.assert(
      fc.property(arbShuffleKeys, (keys) => {
        for (const milestone of SUPPORTED_MILESTONES) {
          const required = requiredCheckIds(milestone);
          const base = validManifest(milestone);
          const index = Math.abs(keys[0]!) % base.checks.length;
          const removedId = base.checks[index]!.id;
          const checks = base.checks.filter((_, position) => position !== index);
          const result = evaluateGate(gateInput({ ...base, checks }, { milestone }));
          expect(result.green).toBe(false);
          expect(result.reasons).toHaveLength(1);
          expect(result.reasons.join('\n')).toContain('缺少必跑项');
          expect(result.reasons.join('\n')).toContain(removedId);

          const empty = evaluateGate(gateInput({ ...base, checks: [] }, { milestone }));
          expect(empty.green).toBe(false);
          const missingReason = empty.reasons.find((reason) => reason.includes('缺少必跑项'));
          expect(missingReason).toBeDefined();
          for (const id of required) expect(missingReason).toContain(id);
        }
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] rejects duplicated ids, including replacing another required check while keeping the length', () => {
    fc.assert(
      fc.property(arbShuffleKeys, (keys) => {
        for (const milestone of SUPPORTED_MILESTONES) {
          const base = validManifest(milestone);
          const length = base.checks.length;
          const first = Math.abs(keys[0]!) % length;
          const second = (first + 1 + (Math.abs(keys[1]!) % (length - 1))) % length;
          const duplicated = base.checks[first]!;

          const appendedChecks = [...base.checks, { ...duplicated }];
          const appended = evaluateGate(gateInput({ ...base, checks: appendedChecks }, { milestone }));
          expect(appended.green).toBe(false);
          expect(appended.reasons).toHaveLength(1);
          expect(appended.reasons.join('\n')).toContain('重复 id');
          expect(appended.reasons.join('\n')).toContain(duplicated.id);

          const replacedId = base.checks[second]!.id;
          const replacedChecks = base.checks.map((check, position) => (position === second ? { ...duplicated } : check));
          expect(replacedChecks).toHaveLength(length);
          const replaced = evaluateGate(gateInput({ ...base, checks: replacedChecks }, { milestone }));
          expect(replaced.green).toBe(false);
          const joined = replaced.reasons.join('\n');
          expect(joined).toContain('重复 id');
          expect(joined).toContain(duplicated.id);
          expect(joined).toContain('缺少必跑项');
          expect(joined).toContain(replacedId);
        }
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] rejects status/exitCode inconsistencies and invalid status/exitCode for required and extra checks', () => {
    const arbBadExit = fc.constantFrom<unknown>('0', null, 0.5, -0.5, NaN, Infinity, -Infinity, true, {});
    fc.assert(
      fc.property(
        fc.array(arbExtraId, { minLength: 1, maxLength: 2 }),
        fc.integer({ min: 0, max: 9 }),
        arbBadExit,
        (rawExtras, rawIndex, badExit) => {
          for (const milestone of SUPPORTED_MILESTONES) {
            const required = requiredCheckIds(milestone);
            const extras = [...new Set(rawExtras)].filter((id) => !required.includes(id));
            const base = validManifest(milestone);
            const checks: Array<Record<string, unknown>> = [
              ...base.checks.map((check) => ({ ...check })),
              ...extras.map((id, index) => ({ ...extraCheck(id, index) })),
            ];
            const index = rawIndex % checks.length;
            const target = checks[index]!;
            const id = target.id as string;
            const result = (mutated: Record<string, unknown>): GateVerdict => evaluateGate(gateInput({
              ...base,
              checks: checks.map((check, position) => (position === index ? mutated : check)),
            }, { milestone }));

            const passNonzero = result({ ...target, status: 'pass', exitCode: 3 });
            expect(passNonzero.green).toBe(false);
            expect(passNonzero.reasons).toHaveLength(1);
            expect(passNonzero.reasons.join('\n')).toContain('不一致');
            expect(passNonzero.reasons.join('\n')).toContain(id);
            expect(passNonzero.reasons.join('\n')).not.toContain('未通过');

            const failZero = result({ ...target, status: 'fail', exitCode: 0 });
            expect(failZero.green).toBe(false);
            expect(failZero.reasons).toHaveLength(2);
            const consistency = failZero.reasons.filter((reason) => reason.includes('不一致'));
            const failed = failZero.reasons.filter((reason) => reason.includes('未通过'));
            expect(consistency).toHaveLength(1);
            expect(consistency[0]).toContain(id);
            expect(failed).toHaveLength(1);
            expect(failed[0]).toContain(id);

            const failNonzero = result({ ...target, status: 'fail', exitCode: 2 });
            expect(failNonzero.green).toBe(false);
            expect(failNonzero.reasons).toHaveLength(1);
            expect(failNonzero.reasons.join('\n')).toContain('未通过');
            expect(failNonzero.reasons.join('\n')).toContain(id);
            expect(failNonzero.reasons.join('\n')).not.toContain('不一致');

            for (const invalidStatus of ['PASS', 'ok', '', null, 1]) {
              const invalid = result({ ...target, status: invalidStatus });
              expect(invalid.green).toBe(false);
              expect(invalid.reasons).toHaveLength(1);
              expect(invalid.reasons.join('\n')).toContain('非法条目');
              expect(invalid.reasons.join('\n')).toContain(id);
              expect(invalid.reasons.join('\n')).toContain('status');
            }

            const invalidExit = result({ ...target, exitCode: badExit });
            expect(invalidExit.green).toBe(false);
            expect(invalidExit.reasons).toHaveLength(1);
            expect(invalidExit.reasons.join('\n')).toContain('非法条目');
            expect(invalidExit.reasons.join('\n')).toContain(id);
            expect(invalidExit.reasons.join('\n')).toContain('exitCode');
          }
        },
      ),
      OPTIONS,
    );

    const base = validManifest('m6');
    const withoutExitCode = base.checks.map((check, position) => {
      if (position !== 0) return { ...check };
      const copy: Record<string, unknown> = { ...check };
      delete copy.exitCode;
      return copy;
    });
    const missingExit = evaluateGate(gateInput({ ...base, checks: withoutExitCode }, { milestone: 'm6' }));
    expect(missingExit.green).toBe(false);
    expect(missingExit.reasons.join('\n')).toContain('非法条目');
    expect(missingExit.reasons.join('\n')).toContain('exitCode');
  });

  it('[M7-P0] rejects non-array checks, malformed entries and invalid command/duration fields', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.string(), fc.boolean(), fc.constant({})),
        (checks) => {
          const manifest: Record<string, unknown> = { ...validManifest('m6'), checks };
          const result = evaluateGate(gateInput(manifest, { milestone: 'm6' }));
          expect(result.green).toBe(false);
          expect(result.reasons.join('\n')).toContain('checks 必须是数组');
        },
      ),
      OPTIONS,
    );

    const base = validManifest('m6');
    const malformed = fc.constantFrom<unknown>(
      null,
      42,
      'pass',
      [],
      {},
      { id: '', command: 'npm run x', exitCode: 0, durationMs: 0, status: 'pass' },
    );
    fc.assert(
      fc.property(malformed, (entry) => {
        const checks = [...base.checks, entry];
        const result = evaluateGate(gateInput({ ...base, checks }, { milestone: 'm6' }));
        expect(result.green).toBe(false);
        const joined = result.reasons.join('\n');
        expect(joined).toContain('非法条目');
        expect(joined).toContain(`#${base.checks.length}`);
      }),
      OPTIONS,
    );

    fc.assert(
      fc.property(fc.integer(), (raw) => {
        const index = Math.abs(raw) % base.checks.length;
        const target = base.checks[index]!;

        for (const badCommand of ['', null, 42, undefined]) {
          const checks = base.checks.map((check, position): Record<string, unknown> => (position === index
            ? { ...check, command: badCommand }
            : { ...check }));
          const result = evaluateGate(gateInput({ ...base, checks }, { milestone: 'm6' }));
          expect(result.green).toBe(false);
          const joined = result.reasons.join('\n');
          expect(joined).toContain('非法条目');
          expect(joined).toContain(target.id);
          expect(joined).toContain('command');
        }

        for (const badDuration of [-1, -0.5, NaN, Infinity, -Infinity, '10', null, undefined, true]) {
          const checks = base.checks.map((check, position): Record<string, unknown> => (position === index
            ? { ...check, durationMs: badDuration }
            : { ...check }));
          const result = evaluateGate(gateInput({ ...base, checks }, { milestone: 'm6' }));
          expect(result.green).toBe(false);
          const joined = result.reasons.join('\n');
          expect(joined).toContain('非法条目');
          expect(joined).toContain(target.id);
          expect(joined).toContain('durationMs');
        }
      }),
      OPTIONS,
    );

    fc.assert(
      fc.property(fc.constantFrom(0, 0.5, 1, 123456.789), (durationMs) => {
        const checks = base.checks.map((check, index) => (index === 0 ? { ...check, durationMs } : check));
        expect(evaluateGate(gateInput({ ...base, checks }, { milestone: 'm6' }))).toEqual({ green: true, reasons: [] });
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] rejects missing, unknown or mismatched target milestones without throwing', () => {
    const unknownTargets = ['m12', 'm5', 'M6', 'm6 ', 'M7', 'm5.6', 'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf'];
    for (const unknown of unknownTargets) {
      const manifest = validManifest('m6');
      const result = evaluateGate(gateInput(manifest, { milestone: unknown }));
      expect(result.green).toBe(false);
      const joined = result.reasons.join('\n');
      expect(joined).toContain('目标 milestone 不受支持');
      expect(joined).toContain(unknown);
    }

    fc.assert(
      fc.property(fc.integer(), fc.string({ minLength: 1, maxLength: 12 }), (raw, unknown) => {
        fc.pre(!SUPPORTED_MILESTONES.includes(unknown as (typeof SUPPORTED_MILESTONES)[number]));
        const milestone = pickMilestone(raw);
        const manifest = validManifest(milestone);
        const result = evaluateGate(gateInput(manifest, { milestone: unknown }));
        expect(result.green).toBe(false);
        const joined = result.reasons.join('\n');
        expect(joined).toContain('目标 milestone 不受支持');
        expect(joined).toContain(unknown);
      }),
      OPTIONS,
    );

    const base = validManifest('m5.5');
    const missingInput = { ...gateInput(base, { milestone: 'm5.5' }) } as Record<string, unknown>;
    delete missingInput.milestone;
    const missingResult = evaluateGate(missingInput as unknown as GateInput);
    expect(missingResult.green).toBe(false);
    expect(missingResult.reasons).toHaveLength(1);
    expect(missingResult.reasons.join('\n')).toContain('目标 milestone 缺失');

    for (const badTarget of [null, 42, true, {}, [], '']) {
      const result = evaluateGate(gateInput(base, { milestone: badTarget as unknown as string }));
      expect(result.green).toBe(false);
      expect(result.reasons).toHaveLength(1);
      expect(result.reasons.join('\n')).toContain('目标 milestone 缺失或不是非空字符串');
    }

    for (const [manifestMilestone, target] of [['m6', 'm5.5'], ['m5.5', 'm6']] as const) {
      const manifest = validManifest(manifestMilestone);
      const result = evaluateGate(gateInput(manifest, { milestone: target }));
      expect(result.green).toBe(false);
      const joined = result.reasons.join('\n');
      expect(joined).toContain('manifest.milestone');
      expect(joined).toContain(manifestMilestone);
      expect(joined).toContain('目标 milestone');
      expect(joined).toContain(target);
      expect(joined).toContain('不一致');
    }
  });

  it('[M7-P0] treats prototype-key extras as ordinary extras and never as required substitutes', () => {
    for (const milestone of SUPPORTED_MILESTONES) {
      const required = requiredCheckIds(milestone);
      const base = validManifest(milestone);
      const protoExtras = PROTOTYPE_KEYS.map((id, index) => extraCheck(id, index));

      const withExtras = evaluateGate(gateInput({
        ...base,
        checks: [...base.checks, ...protoExtras],
      }, { milestone }));
      expect(withExtras).toEqual({ green: true, reasons: [] });

      const duplicated = evaluateGate(gateInput({
        ...base,
        checks: [...base.checks, ...protoExtras, { ...protoExtras[0]! }],
      }, { milestone }));
      expect(duplicated.green).toBe(false);
      expect(duplicated.reasons.join('\n')).toContain('重复 id');
      expect(duplicated.reasons.join('\n')).toContain('toString');

      const failingExtras = protoExtras.map((check, index) => (index === 0
        ? { ...check, status: 'fail' as const, exitCode: 1 }
        : check));
      const failing = evaluateGate(gateInput({
        ...base,
        checks: [...base.checks, ...failingExtras],
      }, { milestone }));
      expect(failing.green).toBe(false);
      expect(failing.reasons.join('\n')).toContain('未通过');
      expect(failing.reasons.join('\n')).toContain('toString');

      const dropped = required[0]!;
      const substituted = evaluateGate(gateInput({
        ...base,
        checks: [...base.checks.filter((check) => check.id !== dropped), ...protoExtras],
      }, { milestone }));
      expect(substituted.green).toBe(false);
      const joined = substituted.reasons.join('\n');
      expect(joined).toContain('缺少必跑项');
      expect(joined).toContain(dropped);
      expect(joined).not.toContain('重复 id');
    }
  });

  it('[M7-P0] extras never substitute for required checks and failing or duplicate extras block', () => {
    fc.assert(
      fc.property(fc.integer(), fc.array(arbExtraId, { maxLength: 4 }), (raw, rawExtras) => {
        const milestone = pickMilestone(raw);
        const required = requiredCheckIds(milestone);
        const base = validManifest(milestone);
        const extras = [...new Set(rawExtras)].filter((id) => !required.includes(id));
        const extraIds = extras.length > 0 ? extras : ['extra:probe'];
        const extraChecks = extraIds.map((id, index) => extraCheck(id, index));

        const withExtras = evaluateGate(gateInput({ ...base, checks: [...base.checks, ...extraChecks] }, { milestone }));
        expect(withExtras).toEqual({ green: true, reasons: [] });

        const dropped = required[0]!;
        const substituted = evaluateGate(gateInput({
          ...base,
          checks: [...base.checks.filter((check) => check.id !== dropped), ...extraChecks],
        }, { milestone }));
        expect(substituted.green).toBe(false);
        expect(substituted.reasons.join('\n')).toContain('缺少必跑项');
        expect(substituted.reasons.join('\n')).toContain(dropped);

        const failingChecks = extraChecks.map((check, index) => (index === 0
          ? { ...check, status: 'fail' as const, exitCode: 1 }
          : check));
        const failing = evaluateGate(gateInput({
          ...base,
          checks: [...base.checks, ...failingChecks],
        }, { milestone }));
        expect(failing.green).toBe(false);
        expect(failing.reasons).toHaveLength(1);
        expect(failing.reasons.join('\n')).toContain('未通过');
        expect(failing.reasons.join('\n')).toContain(extraIds[0]!);

        const duplicated = evaluateGate(gateInput({
          ...base,
          checks: [...base.checks, ...extraChecks, { ...extraChecks[0]! }],
        }, { milestone }));
        expect(duplicated.green).toBe(false);
        expect(duplicated.reasons).toHaveLength(1);
        expect(duplicated.reasons.join('\n')).toContain('重复 id');
        expect(duplicated.reasons.join('\n')).toContain(extraIds[0]!);

        const extraId = extraIds[0]!;
        const inconsistentExtra = evaluateGate(gateInput({
          ...base,
          checks: [...base.checks, { ...extraChecks[0]!, status: 'pass' as const, exitCode: 3 }],
        }, { milestone }));
        expect(inconsistentExtra.green).toBe(false);
        expect(inconsistentExtra.reasons).toHaveLength(1);
        expect(inconsistentExtra.reasons.join('\n')).toContain('不一致');
        expect(inconsistentExtra.reasons.join('\n')).toContain(extraId);

        const failingZeroExtra = evaluateGate(gateInput({
          ...base,
          checks: [...base.checks, { ...extraChecks[0]!, status: 'fail' as const, exitCode: 0 }],
        }, { milestone }));
        expect(failingZeroExtra.green).toBe(false);
        expect(failingZeroExtra.reasons.join('\n')).toContain('不一致');
        expect(failingZeroExtra.reasons.join('\n')).toContain('未通过');
        expect(failingZeroExtra.reasons.join('\n')).toContain(extraId);
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] pins the three measured old-gate false positives (incomplete, duplicate, pass+exitCode=1)', () => {
    const base = validManifest('m6');
    const onlyDocs = evaluateGate(gateInput(
      { ...base, checks: [base.checks.find((check) => check.id === 'docs:check')!] },
      { milestone: 'm6' },
    ));
    expect(onlyDocs.green).toBe(false);
    expect(onlyDocs.reasons.join('\n')).toContain('缺少必跑项');
    expect(onlyDocs.reasons.join('\n')).toContain('smoke:m6');

    const docs = base.checks.find((check) => check.id === 'docs:check')!;
    const duplicate = evaluateGate(gateInput(
      { ...base, checks: [docs, { ...docs }] },
      { milestone: 'm6' },
    ));
    expect(duplicate.green).toBe(false);
    expect(duplicate.reasons.join('\n')).toContain('重复 id');
    expect(duplicate.reasons.join('\n')).toContain('docs:check');

    const passNonzero = evaluateGate(gateInput(
      { ...base, checks: base.checks.map((check) => ({ ...check, exitCode: 1 })) },
      { milestone: 'm6' },
    ));
    expect(passNonzero.green).toBe(false);
    expect(passNonzero.reasons.join('\n')).toContain('不一致');
    expect(passNonzero.reasons.join('\n')).toContain('exitCode=1');
  });

  it('[M7-P0] accumulates independent diagnostics instead of short-circuiting', () => {
    const arbFaults = fc.record({
      pause: fc.boolean(),
      dirty: fc.boolean(),
      dropRequired: fc.boolean(),
      duplicate: fc.boolean(),
      inconsistent: fc.boolean(),
      failing: fc.boolean(),
      badPrChecks: fc.boolean(),
      badCiRun: fc.boolean(),
    });
    fc.assert(
      fc.property(arbFaults, (faults) => {
        const base = validManifest('m6');
        const checks: Array<Record<string, unknown>> = base.checks.map((check) => ({ ...check }));
        const expected: string[] = [];
        if (faults.dropRequired) {
          checks.splice(checks.findIndex((check) => check.id === 'smoke:browser'), 1);
          expected.push('缺少必跑项');
        }
        if (faults.duplicate) {
          checks.push({ ...checks.find((check) => check.id === 'lint')! });
          expected.push('重复 id');
        }
        if (faults.inconsistent) {
          checks[0] = { ...checks[0]!, status: 'pass', exitCode: 2 };
          expected.push('不一致');
        }
        if (faults.failing) {
          checks[1] = { ...checks[1]!, status: 'fail', exitCode: 1 };
          expected.push('未通过');
        }
        if (faults.dirty) expected.push('dirty');
        if (faults.pause) expected.push('PAUSE');
        if (faults.badPrChecks) expected.push('PR CI 未全绿');
        if (faults.badCiRun) expected.push('conclusion 非 success');

        const result = evaluateGate(gateInput(
          { ...base, checks, dirty: faults.dirty },
          {
            milestone: 'm6',
            pause: faults.pause,
            prChecks: faults.badPrChecks ? [{ name: 'ci', state: 'PENDING' }] : passingPrChecks(),
            ciRun: faults.badCiRun ? { ...passingCiRun(base.head), conclusion: 'failure' } : passingCiRun(base.head),
          },
        ));
        if (expected.length === 0) {
          expect(result).toEqual({ green: true, reasons: [] });
          return;
        }
        expect(result.green).toBe(false);
        const joined = result.reasons.join('\n');
        for (const phrase of expected) expect(joined).toContain(phrase);
      }),
      OPTIONS,
    );
  });
});

describe('requiredCheckIds', () => {
  it('[M7-P0] pins the approved m6 ten-check set and m5.5 seven-check set as a regression oracle', () => {
    expect([...requiredCheckIds('m5.5')].sort()).toEqual([
      'build',
      'docs:check',
      'lint',
      'smoke:headless',
      'smoke:m4',
      'test',
      'typecheck',
    ].sort());
    expect([...requiredCheckIds('m6')].sort()).toEqual([
      'build',
      'docs:check',
      'lint',
      'smoke:browser',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'test',
      'typecheck',
    ].sort());
    expect(requiredCheckIds('m6')).toHaveLength(10);
    expect(new Set(requiredCheckIds('m6')).size).toBe(10);
    expect([...requiredCheckIds('m7')].sort()).toEqual([
      'build',
      'docs:check',
      'lint',
      'smoke:browser',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'test',
      'typecheck',
    ].sort());
    expect(requiredCheckIds('m7')).toHaveLength(11);
    expect(new Set(requiredCheckIds('m7')).size).toBe(11);
  });

  it('[M8-P1] pins the approved m8 twelve-check set', () => {
    expect([...requiredCheckIds('m8')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m8')).toHaveLength(12);
    expect(new Set(requiredCheckIds('m8')).size).toBe(12);
  });

  it('[M8-MAINT] pins the approved m9 thirteen-check set', () => {
    expect([...requiredCheckIds('m9')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m9')).toHaveLength(13);
    expect(new Set(requiredCheckIds('m9')).size).toBe(13);
  });

  it('[M10-C6B] pins the approved m10 fourteen-check set and fails closed when smoke:m10 is missing', () => {
    expect([...requiredCheckIds('m10')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:m10',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m10')).toHaveLength(14);
    expect(new Set(requiredCheckIds('m10')).size).toBe(14);

    const base = validManifest('m10');
    expect(evaluateGate(gateInput(base, { milestone: 'm10' }))).toEqual({ green: true, reasons: [] });

    const checks = base.checks.filter((check) => check.id !== 'smoke:m10');
    const result = evaluateGate(gateInput({ ...base, checks }, { milestone: 'm10' }));
    expect(result.green).toBe(false);
    expect(result.reasons.join('\n')).toContain('缺少必跑项: smoke:m10');
  });

  it('[M11-P0] pins the approved m11 fifteen-check set and fails closed when smoke:m11 is missing', () => {
    expect([...requiredCheckIds('m11')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:m10',
      'smoke:m11',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m11')).toHaveLength(15);
    expect(new Set(requiredCheckIds('m11')).size).toBe(15);

    const base = validManifest('m11');
    expect(evaluateGate(gateInput(base, { milestone: 'm11' }))).toEqual({ green: true, reasons: [] });

    const checks = base.checks.filter((check) => check.id !== 'smoke:m11');
    const result = evaluateGate(gateInput({ ...base, checks }, { milestone: 'm11' }));
    expect(result.green).toBe(false);
    expect(result.reasons.join('\n')).toContain('缺少必跑项: smoke:m11');
  });

  it('[M7-P0] exposes a frozen base and an explicit read-only milestone delta table without prototype fallback', () => {
    expect(Object.isFrozen(BASE_CHECK_IDS)).toBe(true);
    expect([...BASE_CHECK_IDS]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
    ]);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m5.5')).toEqual([]);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m6')).toEqual(['smoke:m5', 'smoke:m6', 'smoke:browser']);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m7')).toEqual(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:browser']);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m8')).toEqual([
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:browser',
    ]);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m9')).toEqual([
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:browser',
    ]);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m10')).toEqual([
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:m10',
      'smoke:browser',
    ]);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('m11')).toEqual([
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:m10',
      'smoke:m11',
      'smoke:browser',
    ]);
    expect(MILESTONE_EXTRA_CHECK_IDS.get('toString')).toBeUndefined();
    expect(MILESTONE_EXTRA_CHECK_IDS.get('constructor')).toBeUndefined();
    expect(MILESTONE_EXTRA_CHECK_IDS.get('__proto__')).toBeUndefined();
    for (const unknown of ['m12', 'm5', 'M6', 'm6 ', 'M7', '', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(() => requiredCheckIds(unknown)).toThrow(/里程碑/u);
    }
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
        const result = evaluateGate(gateInput(cleanManifest(), {
          milestone: 'm5.5',
          ciRun: { ...passingCiRun(head), conclusion },
        }));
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
        const result = evaluateGate(gateInput(cleanManifest(), {
          milestone: 'm5.5',
          ciRun: { ...passingCiRun(head), status },
        }));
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
        const result = evaluateGate(gateInput(cleanManifest({ head: prHead }), {
          milestone: 'm5.5',
          prHead,
          ciRun: passingCiRun(runHead),
        }));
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
        const result = evaluateGate(gateInput(cleanManifest(), {
          milestone: 'm5.5',
          ciRun: { ...passingCiRun(head), headSha: headSha as unknown as string },
        }));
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
        const result = evaluateGate(gateInput(cleanManifest(), { milestone: 'm5.5', ciRun }));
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
        const result = evaluateGate(gateInput(cleanManifest(), { milestone: 'm5.5', ciRun }));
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
