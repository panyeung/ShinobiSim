import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  NIGHTLY_ARTIFACT_NAME,
  NIGHTLY_BOOTSTRAP_NOTICE,
  NIGHTLY_DISPATCH_TIMEOUT_MINUTES,
  NIGHTLY_FRESHNESS_WINDOW_HOURS,
  NIGHTLY_POLL_INTERVAL_MS,
  NIGHTLY_REQUIRED_TASKS,
  NIGHTLY_RESULT_FILE,
  NIGHTLY_WORKFLOW_FILE,
  NIGHTLY_WORKFLOW_PATH,
  buildNightlyResult,
  ensureNightlyFreshness,
  evaluateNightlyFreshness,
  formatNightlyBootstrapAudit,
  isExactDefaultBranchWorkflowMissing,
  missingNightlyScripts,
  nightlyBaseName,
  nightlyBlockingReasons,
  parseNightlyRuns,
} from '../../tools/nightly-gate';
import type { NightlyCommandResult, NightlyGateDeps, NightlyGhResult } from '../../tools/nightly-gate';

const PR_HEAD = '1111111111111111111111111111111111111111';
const MAIN_HEAD = '2222222222222222222222222222222222222222';
const STALE_MAIN_HEAD = '3333333333333333333333333333333333333333';
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const WINDOW_MS = NIGHTLY_FRESHNESS_WINDOW_HOURS * 3_600_000;

const ALL_SCRIPTS: Readonly<Record<string, string>> = {
  'golden:run': 'tsx tools/golden-run.mts',
  'mutation:report': 'tsx tools/mutation-run.mts --out artifacts/m5.5-mutation',
  'mutation:report:m7': 'tsx tools/mutation-run.mts --out artifacts/m7-mutation --catalog m7',
  'mutation:report:m8': 'tsx tools/mutation-run.mts --out artifacts/m8-mutation --min-killed-rate 0.8 --catalog m8',
  'mutation:report:m9': 'tsx tools/mutation-run.mts --out artifacts/m9-mutation --min-killed-rate 0.8 --catalog m9',
};

function makeResult(options: {
  head?: string;
  finishedAt?: string;
  passFlags?: readonly boolean[];
  ok?: unknown;
  missingScripts?: readonly string[];
  workflow?: string;
  tasks?: unknown;
} = {}): Record<string, unknown> {
  const passFlags = options.passFlags ?? NIGHTLY_REQUIRED_TASKS.map(() => true);
  const tasks = options.tasks ?? NIGHTLY_REQUIRED_TASKS.map((id, index) => {
    const pass = passFlags[index] !== false;
    return {
      id,
      command: `npm run ${id}`,
      status: pass ? 'pass' : 'fail',
      exitCode: pass ? 0 : 1,
      durationMs: 10,
      log: `logs/${nightlyBaseName(id)}.log`,
    };
  });
  return {
    workflow: options.workflow ?? 'nightly',
    head: options.head ?? PR_HEAD,
    finishedAt: options.finishedAt ?? new Date(NOW - 60_000).toISOString(),
    ok: options.ok ?? true,
    missingScripts: options.missingScripts ?? [],
    tasks,
  };
}

describe('nightly gate frozen constants', () => {
  it('[M7-P2] freezes the workflow, artifact and task names plus the freshness and dispatch thresholds', () => {
    expect(NIGHTLY_WORKFLOW_FILE).toBe('nightly.yml');
    expect(NIGHTLY_ARTIFACT_NAME).toBe('nightly-result');
    expect(NIGHTLY_RESULT_FILE).toBe('nightly-result.json');
    expect([...NIGHTLY_REQUIRED_TASKS]).toEqual([
      'golden:run',
      'mutation:report',
      'mutation:report:m7',
      'mutation:report:m8',
      'mutation:report:m9',
    ]);
    expect(NIGHTLY_REQUIRED_TASKS).toHaveLength(5);
    expect(NIGHTLY_FRESHNESS_WINDOW_HOURS).toBe(26);
    expect(NIGHTLY_DISPATCH_TIMEOUT_MINUTES).toBe(45);
    expect(NIGHTLY_POLL_INTERVAL_MS).toBe(60_000);
    expect(nightlyBaseName('mutation:report:m7')).toBe('mutation-report-m7');
    expect(nightlyBaseName('mutation:report:m8')).toBe('mutation-report-m8');
    expect(nightlyBaseName('mutation:report:m9')).toBe('mutation-report-m9');
  });
});

describe('nightly script registration', () => {
  it('[M7-P2] lists missing or blank required scripts in a stable order', () => {
    expect(missingNightlyScripts(ALL_SCRIPTS)).toEqual([]);
    const withoutM7: Record<string, string> = {
      'golden:run': ALL_SCRIPTS['golden:run']!,
      'mutation:report': ALL_SCRIPTS['mutation:report']!,
      'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8']!,
      'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9']!,
    };
    expect(missingNightlyScripts(withoutM7)).toEqual(['mutation:report:m7']);
    const withoutM8: Record<string, string> = {
      'golden:run': ALL_SCRIPTS['golden:run']!,
      'mutation:report': ALL_SCRIPTS['mutation:report']!,
      'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7']!,
      'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9']!,
    };
    expect(missingNightlyScripts(withoutM8)).toEqual(['mutation:report:m8']);
    const withoutM9: Record<string, string> = {
      'golden:run': ALL_SCRIPTS['golden:run']!,
      'mutation:report': ALL_SCRIPTS['mutation:report']!,
      'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7']!,
      'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8']!,
    };
    expect(missingNightlyScripts(withoutM9)).toEqual(['mutation:report:m9']);
    expect(missingNightlyScripts({ ...ALL_SCRIPTS, 'mutation:report': '   ' })).toEqual(['mutation:report']);
    expect(missingNightlyScripts({})).toEqual([...NIGHTLY_REQUIRED_TASKS]);
  });

  it('[M9-T-33] property: dropping any subset of the five required scripts reports exactly that subset in required order', () => {
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: NIGHTLY_REQUIRED_TASKS.length, maxLength: NIGHTLY_REQUIRED_TASKS.length }),
        (presentFlags) => {
          const scripts: Record<string, string> = {};
          const expectedMissing: string[] = [];
          NIGHTLY_REQUIRED_TASKS.forEach((id, index) => {
            if (presentFlags[index] === true) scripts[id] = ALL_SCRIPTS[id]!;
            else expectedMissing.push(id);
          });
          expect(missingNightlyScripts(scripts)).toEqual(expectedMissing);
        },
      ),
    );
  });
});

describe('nightly result builder', () => {
  it('[M7-P2] records head, finishedAt, per-task status and missing scripts without inventing results', () => {
    const finishedAt = new Date(NOW).toISOString();
    const allPass = Object.fromEntries(
      NIGHTLY_REQUIRED_TASKS.map((id) => [id, { exitCode: 0, durationMs: 5 }]),
    );
    const ok = buildNightlyResult({ head: PR_HEAD, finishedAt, scripts: ALL_SCRIPTS, taskStatus: allPass });
    expect(ok).toMatchObject({ workflow: 'nightly', head: PR_HEAD, finishedAt, ok: true, missingScripts: [] });
    expect(ok.tasks.map((task) => task.id)).toEqual([...NIGHTLY_REQUIRED_TASKS]);
    expect(ok.tasks.every((task) => task.status === 'pass' && task.exitCode === 0 && task.durationMs === 5)).toBe(true);
    expect(ok.tasks[0]!.log).toBe('logs/golden-run.log');

    const failed = buildNightlyResult({
      head: PR_HEAD,
      finishedAt,
      scripts: ALL_SCRIPTS,
      taskStatus: { 'golden:run': { exitCode: 2, durationMs: 7 } },
    });
    expect(failed.ok).toBe(false);
    expect(failed.tasks[0]).toMatchObject({ id: 'golden:run', status: 'fail', exitCode: 2, durationMs: 7 });
    expect(failed.tasks[1]).toMatchObject({ id: 'mutation:report', status: 'not-run', exitCode: null, durationMs: 0 });

    const missingScript = buildNightlyResult({
      head: PR_HEAD,
      finishedAt,
      scripts: { 'golden:run': ALL_SCRIPTS['golden:run']!, 'mutation:report': ALL_SCRIPTS['mutation:report']! },
      taskStatus: {
        'golden:run': { exitCode: 0, durationMs: 5 },
        'mutation:report': { exitCode: 0, durationMs: 5 },
      },
    });
    expect(missingScript.ok).toBe(false);
    expect(missingScript.missingScripts).toEqual(['mutation:report:m7', 'mutation:report:m8', 'mutation:report:m9']);
    expect(missingScript.tasks[2]).toMatchObject({ id: 'mutation:report:m7', status: 'not-run', exitCode: null });
    expect(missingScript.tasks[3]).toMatchObject({ id: 'mutation:report:m8', status: 'not-run', exitCode: null });
    expect(missingScript.tasks[4]).toMatchObject({ id: 'mutation:report:m9', status: 'not-run', exitCode: null });
  });

  it('[M8-T-29] treats a missing mutation:report:m8 script as a failing nightly result', () => {
    const finishedAt = new Date(NOW).toISOString();
    const withoutM8: Record<string, string> = {
      'golden:run': ALL_SCRIPTS['golden:run']!,
      'mutation:report': ALL_SCRIPTS['mutation:report']!,
      'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7']!,
      'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9']!,
    };
    const taskStatus = Object.fromEntries(
      NIGHTLY_REQUIRED_TASKS.map((id) => [id, { exitCode: 0, durationMs: 5 }]),
    );
    const result = buildNightlyResult({ head: PR_HEAD, finishedAt, scripts: withoutM8, taskStatus });
    expect(result.ok).toBe(false);
    expect(result.missingScripts).toEqual(['mutation:report:m8']);
    expect(result.tasks[3]).toMatchObject({ id: 'mutation:report:m8', status: 'pass', exitCode: 0 });
    expect(result.tasks[3]!.log).toBe('logs/mutation-report-m8.log');
  });

  it('[M9-T-33] treats a missing mutation:report:m9 script as a failing nightly result', () => {
    const finishedAt = new Date(NOW).toISOString();
    const withoutM9: Record<string, string> = {
      'golden:run': ALL_SCRIPTS['golden:run']!,
      'mutation:report': ALL_SCRIPTS['mutation:report']!,
      'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7']!,
      'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8']!,
    };
    const taskStatus = Object.fromEntries(
      NIGHTLY_REQUIRED_TASKS.map((id) => [id, { exitCode: 0, durationMs: 5 }]),
    );
    const result = buildNightlyResult({ head: PR_HEAD, finishedAt, scripts: withoutM9, taskStatus });
    expect(result.ok).toBe(false);
    expect(result.missingScripts).toEqual(['mutation:report:m9']);
    expect(result.tasks[4]).toMatchObject({ id: 'mutation:report:m9', status: 'pass', exitCode: 0 });
    expect(result.tasks[4]!.log).toBe('logs/mutation-report-m9.log');
  });
});

describe('evaluateNightlyFreshness', () => {
  it('[M7-P2] accepts a passing nightly result for the PR head within the freshness window', () => {
    const verdict = evaluateNightlyFreshness({
      result: makeResult(),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(verdict).toEqual({ status: 'fresh', ok: true, reasons: [] });
  });

  it('[M7-P2] accepts a passing nightly result on the latest main head within the window', () => {
    const verdict = evaluateNightlyFreshness({
      result: makeResult({ head: MAIN_HEAD }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(verdict).toEqual({ status: 'fresh', ok: true, reasons: [] });
  });

  it('[M7-P2] rejects a head that matches neither the PR head nor the main head as stale', () => {
    const verdict = evaluateNightlyFreshness({
      result: makeResult({ head: 'some-other-head' }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(verdict.status).toBe('stale');
    expect(verdict.ok).toBe(false);
    const text = verdict.reasons.join('\n');
    expect(text).toContain('head 不匹配');
    expect(text).toContain('请重跑');
  });

  it('[M7-P2] treats exactly the window boundary as fresh and one millisecond beyond as expired', () => {
    const boundary = evaluateNightlyFreshness({
      result: makeResult({ finishedAt: new Date(NOW - WINDOW_MS).toISOString() }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(boundary.ok).toBe(true);

    const expired = evaluateNightlyFreshness({
      result: makeResult({ finishedAt: new Date(NOW - WINDOW_MS - 1).toISOString() }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(expired.status).toBe('stale');
    expect(expired.ok).toBe(false);
    const text = expired.reasons.join('\n');
    expect(text).toContain('过期');
    expect(text).toContain('请重跑');
  });

  it('[M7-P2] honours an explicit window override', () => {
    const verdict = evaluateNightlyFreshness({
      result: makeResult({ finishedAt: new Date(NOW - 2 * 3_600_000).toISOString() }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
      windowHours: 1,
    });
    expect(verdict.status).toBe('stale');
  });

  it('[M7-P2] reports missing when no nightly result exists', () => {
    for (const missing of [null, undefined]) {
      const verdict = evaluateNightlyFreshness({ result: missing, prHead: PR_HEAD, mainHead: MAIN_HEAD, nowMs: NOW });
      expect(verdict.status).toBe('missing');
      expect(verdict.ok).toBe(false);
    }
  });

  it('[M7-P2] fails closed on malformed results and future timestamps', () => {
    const cases: unknown[] = [
      'not-an-object',
      makeResult({ workflow: 'other' }),
      makeResult({ finishedAt: 'not-a-date' }),
      makeResult({ finishedAt: new Date(NOW + 60_000).toISOString() }),
      makeResult({ tasks: 'not-an-array' }),
      makeResult({ ok: 'yes' }),
      makeResult({ tasks: [{ id: 'golden:run' }, { id: 'golden:run' }] }),
    ];
    for (const result of cases) {
      const verdict = evaluateNightlyFreshness({ result, prHead: PR_HEAD, mainHead: MAIN_HEAD, nowMs: NOW });
      expect(verdict.ok).toBe(false);
      expect(verdict.status).toBe('invalid');
    }

    const missingPrHead = evaluateNightlyFreshness({ result: makeResult(), prHead: '', mainHead: '', nowMs: NOW });
    expect(missingPrHead.ok).toBe(false);
    expect(missingPrHead.status).toBe('invalid');
  });

  it('[M7-P2] rejects results with failing, missing, or inconsistent required tasks', () => {
    const failingTask = evaluateNightlyFreshness({
      result: makeResult({ passFlags: [false, true, true] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(failingTask.status).toBe('failed');
    expect(failingTask.reasons.join('\n')).toContain('golden:run');

    const missingTask = evaluateNightlyFreshness({
      result: makeResult({ tasks: [{ id: 'golden:run', command: 'x', status: 'pass', exitCode: 0, durationMs: 1, log: 'a' }] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(missingTask.status).toBe('failed');
    expect(missingTask.reasons.join('\n')).toContain('mutation:report');

    const inconsistent = evaluateNightlyFreshness({
      result: makeResult({
        tasks: NIGHTLY_REQUIRED_TASKS.map((id) => ({
          id,
          command: `npm run ${id}`,
          status: 'pass',
          exitCode: id === 'mutation:report:m7' ? 1 : 0,
          durationMs: 1,
          log: `logs/${nightlyBaseName(id)}.log`,
        })),
      }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(inconsistent.status).toBe('failed');
    expect(inconsistent.reasons.join('\n')).toContain('mutation:report:m7');

    const missingScript = evaluateNightlyFreshness({
      result: makeResult({ missingScripts: ['mutation:report:m7'] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(missingScript.status).toBe('failed');
    expect(missingScript.reasons.join('\n')).toContain('mutation:report:m7');

    const notOk = evaluateNightlyFreshness({
      result: makeResult({ ok: false }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(notOk.status).toBe('failed');
  });

  it('[M8-T-29] fails the nightly verdict when mutation:report:m8 is missing, failing or inconsistent', () => {
    const baseTasks = (makeResult().tasks as Array<Record<string, unknown>>);
    const m8Failing = evaluateNightlyFreshness({
      result: makeResult({ passFlags: [true, true, true, false] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m8Failing.status).toBe('failed');
    expect(m8Failing.reasons.join('\n')).toContain('mutation:report:m8');

    const m8Missing = evaluateNightlyFreshness({
      result: makeResult({ tasks: baseTasks.filter((task) => task.id !== 'mutation:report:m8') }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m8Missing.status).toBe('failed');
    expect(m8Missing.reasons.join('\n')).toContain('nightly 结果缺少任务: mutation:report:m8');

    const m8MissingScript = evaluateNightlyFreshness({
      result: makeResult({ missingScripts: ['mutation:report:m8'] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m8MissingScript.status).toBe('failed');
    expect(m8MissingScript.reasons.join('\n')).toContain('mutation:report:m8');

    const m8Inconsistent = evaluateNightlyFreshness({
      result: makeResult({
        tasks: baseTasks.map((task) => (task.id === 'mutation:report:m8' ? { ...task, exitCode: 1 } : task)),
      }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m8Inconsistent.status).toBe('failed');
    expect(m8Inconsistent.reasons.join('\n')).toContain('mutation:report:m8');
  });

  it('[M9-T-33] fails the nightly verdict when mutation:report:m9 is missing, failing or inconsistent', () => {
    const baseTasks = (makeResult().tasks as Array<Record<string, unknown>>);
    const m9Failing = evaluateNightlyFreshness({
      result: makeResult({ passFlags: [true, true, true, true, false] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m9Failing.status).toBe('failed');
    expect(m9Failing.reasons.join('\n')).toContain('mutation:report:m9');

    const m9Missing = evaluateNightlyFreshness({
      result: makeResult({ tasks: baseTasks.filter((task) => task.id !== 'mutation:report:m9') }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m9Missing.status).toBe('failed');
    expect(m9Missing.reasons.join('\n')).toContain('nightly 结果缺少任务: mutation:report:m9');

    const m9MissingScript = evaluateNightlyFreshness({
      result: makeResult({ missingScripts: ['mutation:report:m9'] }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m9MissingScript.status).toBe('failed');
    expect(m9MissingScript.reasons.join('\n')).toContain('mutation:report:m9');

    const m9Inconsistent = evaluateNightlyFreshness({
      result: makeResult({
        tasks: baseTasks.map((task) => (task.id === 'mutation:report:m9' ? { ...task, exitCode: 1 } : task)),
      }),
      prHead: PR_HEAD,
      mainHead: MAIN_HEAD,
      nowMs: NOW,
    });
    expect(m9Inconsistent.status).toBe('failed');
    expect(m9Inconsistent.reasons.join('\n')).toContain('mutation:report:m9');
  });

  it('[M8-T-29] property: dropping or failing any required nightly task turns the verdict red and names it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: NIGHTLY_REQUIRED_TASKS.length - 1 }),
        fc.boolean(),
        (index, failing) => {
          const required = NIGHTLY_REQUIRED_TASKS[index]!;
          const baseTasks = (makeResult().tasks as Array<Record<string, unknown>>);
          const mutated = failing
            ? baseTasks.map((task, position) => (position === index ? { ...task, status: 'fail', exitCode: 1 } : task))
            : baseTasks.filter((_task, position) => position !== index);
          const verdict = evaluateNightlyFreshness({
            result: makeResult({ tasks: mutated }),
            prHead: PR_HEAD,
            mainHead: MAIN_HEAD,
            nowMs: NOW,
          });
          expect(verdict.ok).toBe(false);
          expect(verdict.status).toBe('failed');
          expect(verdict.reasons.join('\n')).toContain(required);
        },
      ),
    );
  });

  it('[M7-P2] property: freshness holds iff head is accepted, age is within the window and every task passes', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom(PR_HEAD, MAIN_HEAD), fc.string({ maxLength: 24 })),
        fc.integer({ min: -60_000, max: WINDOW_MS * 2 }),
        fc.array(fc.boolean(), { minLength: NIGHTLY_REQUIRED_TASKS.length, maxLength: NIGHTLY_REQUIRED_TASKS.length }),
        (head, ageMs, passFlags) => {
          const result = makeResult({ head, finishedAt: new Date(NOW - ageMs).toISOString(), passFlags });
          const verdict = evaluateNightlyFreshness({ result, prHead: PR_HEAD, mainHead: MAIN_HEAD, nowMs: NOW });
          const acceptedHead = head === PR_HEAD || head === MAIN_HEAD;
          const inWindow = ageMs >= 0 && ageMs <= WINDOW_MS;
          const allTasksPass = passFlags.every((flag) => flag);
          expect(verdict.ok).toBe(acceptedHead && inWindow && allTasksPass);
          if (verdict.ok) expect(verdict.status).toBe('fresh');
          else expect(verdict.reasons.length).toBeGreaterThan(0);
        },
      ),
    );
  });
});

interface HarnessOptions {
  listError?: string;
  listCommand?: NightlyCommandResult | undefined;
  malformedList?: boolean;
  dispatchOk?: boolean;
  timeoutMs?: number;
  pollMs?: number;
  prHead?: string | null;
  headRefName?: string | null;
  mainHead?: string | null;
  bootstrap?: unknown;
  resolveDefaultBranch?: () => NightlyGhResult<{ nameWithOwner: string; defaultBranch: string; headSha: string }>;
  probeMainTree?: (commit: string, filePath: string) => NightlyGhResult<{ present: boolean }>;
  probeHeadBlob?: (commit: string, filePath: string) => NightlyGhResult<'blob' | 'other'>;
  prAddedPaths?: readonly string[] | null;
}

interface Harness {
  deps: NightlyGateDeps;
  state: {
    now: number;
    sleeps: number[];
    dispatches: string[];
    downloads: number[];
    listCalls: number;
    resolveDefaultBranchCalls: number;
    mainTreeProbes: Array<{ commit: string; filePath: string }>;
    headBlobProbes: Array<{ commit: string; filePath: string }>;
  };
}

function makeHarness(
  listSequences: readonly unknown[][],
  downloadResult: unknown | ((runId: number) => NightlyGhResult<unknown>) | undefined,
  options: HarnessOptions = {},
): Harness {
  const state = {
    now: NOW,
    sleeps: [] as number[],
    dispatches: [] as string[],
    downloads: [] as number[],
    listCalls: 0,
    resolveDefaultBranchCalls: 0,
    mainTreeProbes: [] as Array<{ commit: string; filePath: string }>,
    headBlobProbes: [] as Array<{ commit: string; filePath: string }>,
  };
  const deps: NightlyGateDeps = {
    prHead: options.prHead === undefined ? PR_HEAD : options.prHead,
    headRefName: options.headRefName === undefined ? 'wt/test-branch' : options.headRefName,
    mainHead: options.mainHead === undefined ? MAIN_HEAD : options.mainHead,
    now: () => state.now,
    sleep: (ms) => {
      state.sleeps.push(ms);
      state.now += ms;
    },
    timeoutMs: options.timeoutMs ?? 10_000,
    pollMs: options.pollMs ?? 100,
    bootstrap: options.bootstrap === undefined ? false : (options.bootstrap as boolean),
    listRuns: () => {
      if (options.listError !== undefined) {
        return options.listCommand === undefined
          ? { ok: false, reason: options.listError }
          : { ok: false, reason: options.listError, command: options.listCommand };
      }
      if (options.malformedList === true) return { ok: true, value: 'not-an-array' };
      const index = Math.min(state.listCalls, listSequences.length - 1);
      state.listCalls += 1;
      return { ok: true, value: listSequences[index] ?? [] };
    },
    downloadResult: (runId) => {
      state.downloads.push(runId);
      if (typeof downloadResult === 'function') return downloadResult(runId);
      if (downloadResult === undefined) return { ok: false, reason: 'artifact missing' };
      return { ok: true, value: downloadResult };
    },
    dispatch: (refName) => {
      state.dispatches.push(refName);
      if (options.dispatchOk === false) return { ok: false, reason: 'workflow dispatch rejected' };
      return { ok: true, value: undefined };
    },
    resolveDefaultBranch: () => {
      state.resolveDefaultBranchCalls += 1;
      if (options.resolveDefaultBranch !== undefined) return options.resolveDefaultBranch();
      return { ok: false, reason: 'resolveDefaultBranch 未配置' };
    },
    probeMainTree: (commit, filePath) => {
      state.mainTreeProbes.push({ commit, filePath });
      if (options.probeMainTree !== undefined) return options.probeMainTree(commit, filePath);
      return { ok: false, reason: 'probeMainTree 未配置' };
    },
    probeHeadBlob: (commit, filePath) => {
      state.headBlobProbes.push({ commit, filePath });
      if (options.probeHeadBlob !== undefined) return options.probeHeadBlob(commit, filePath);
      return { ok: false, reason: 'probeHeadBlob 未配置' };
    },
    prAddedPaths: options.prAddedPaths === undefined ? null : options.prAddedPaths,
  };
  return { deps, state };
}

const REPO_NWO = 'panyeung/ShinobiSim';
const REAL_NIGHTLY_404_STDERR = 'HTTP 404: workflow nightly.yml not found on the default branch (https://api.github.com/repos/panyeung/ShinobiSim/actions/workflows/nightly.yml)';
const EXACT_404_COMMAND: NightlyCommandResult = {
  exitStatus: 1,
  stderr: `${REAL_NIGHTLY_404_STDERR}\n`,
  spawnError: undefined,
};
const EXACT_404_LIST_ERROR = `gh 调用失败: gh run list --workflow=nightly.yml: ${REAL_NIGHTLY_404_STDERR} (exit 1)`;

function makeBootstrapHarness(overrides: HarnessOptions = {}): Harness {
  return makeHarness([[]], undefined, {
    listError: EXACT_404_LIST_ERROR,
    listCommand: EXACT_404_COMMAND,
    bootstrap: true,
    resolveDefaultBranch: () => ({
      ok: true,
      value: { nameWithOwner: REPO_NWO, defaultBranch: 'main', headSha: MAIN_HEAD },
    }),
    prAddedPaths: [NIGHTLY_WORKFLOW_PATH, 'tools/nightly-gate.ts'],
    probeMainTree: () => ({ ok: true, value: { present: false } }),
    probeHeadBlob: () => ({ ok: true, value: 'blob' }),
    ...overrides,
  });
}

function runSummary(databaseId: number, headSha: string, conclusion = 'success', status = 'completed'): Record<string, unknown> {
  return { databaseId, headSha, status, conclusion: status === 'completed' ? conclusion : null };
}

describe('parseNightlyRuns', () => {
  it('[M7-P2] rejects non-arrays and keeps valid runs sorted by newest databaseId', () => {
    expect(parseNightlyRuns('nope')).toBeNull();
    expect(parseNightlyRuns({ runs: [] })).toBeNull();
    const parsed = parseNightlyRuns([
      runSummary(2, 'b'),
      { bad: true },
      runSummary(1, 'a', 'failure'),
    ]);
    expect(parsed).toEqual([
      { databaseId: 2, headSha: 'b', status: 'completed', conclusion: 'success' },
      { databaseId: 1, headSha: 'a', status: 'completed', conclusion: 'failure' },
    ]);
  });
});

describe('ensureNightlyFreshness', () => {
  it('[M7-P2] returns fresh for an existing passing run on the PR head without dispatching', () => {
    const harness = makeHarness([[runSummary(11, PR_HEAD)]], makeResult());
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome).toMatchObject({ ok: true, dispatched: false, runId: 11 });
    expect(outcome.source).toContain('11');
    expect(outcome.source).toContain(NIGHTLY_ARTIFACT_NAME);
    expect(harness.state.dispatches).toEqual([]);
  });

  it('[M7-P2] accepts a passing run on the latest main head', () => {
    const harness = makeHarness([[runSummary(12, MAIN_HEAD)]], makeResult({ head: MAIN_HEAD }));
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.ok).toBe(true);
    expect(harness.state.dispatches).toEqual([]);
  });

  it('[M7-P2] rejects an expired result with a rerun hint and does not dispatch', () => {
    const staleResult = makeResult({ finishedAt: new Date(NOW - WINDOW_MS - 60_000).toISOString() });
    const harness = makeHarness([[runSummary(13, PR_HEAD)]], staleResult);
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.dispatched).toBe(false);
    const text = outcome.reasons.join('\n');
    expect(text).toContain('过期');
    expect(text).toContain('请重跑');
    expect(harness.state.dispatches).toEqual([]);
  });

  it('[M7-P2] rejects a completed run whose head matches neither accepted head', () => {
    const harness = makeHarness([[runSummary(14, 'unrelated-head')]], makeResult());
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.reasons.join('\n')).toContain('head 不匹配');
    expect(outcome.reasons.join('\n')).toContain('请重跑');
    expect(harness.state.downloads).toEqual([]);
  });

  it('[M7-P2] rejects a failed run on an accepted head without dispatching', () => {
    const harness = makeHarness([[runSummary(15, PR_HEAD, 'failure')]], makeResult());
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.reasons.join('\n')).toContain('未通过');
    expect(outcome.reasons.join('\n')).toContain('failure');
    expect(harness.state.dispatches).toEqual([]);
  });

  it('[M7-P2] dispatches the nightly workflow on the PR head branch when results are missing and then evaluates the new run', () => {
    const harness = makeHarness([[], [runSummary(21, PR_HEAD)]], makeResult());
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome).toMatchObject({ ok: true, dispatched: true, runId: 21 });
    expect(outcome.source).toContain('21');
    expect(harness.state.dispatches).toEqual(['wt/test-branch']);
    expect(harness.state.sleeps).toEqual([100]);
    expect(harness.state.downloads).toEqual([21]);
  });

  it('[M7-P2] returns a timeout RED when a dispatched nightly never completes', () => {
    const inProgress = runSummary(22, PR_HEAD, 'success', 'in_progress');
    const harness = makeHarness([[], [inProgress]], makeResult(), { timeoutMs: 250, pollMs: 100 });
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.dispatched).toBe(true);
    expect(outcome.reasons.join('\n')).toContain('等待超时');
    expect(harness.state.dispatches).toEqual(['wt/test-branch']);
    expect(harness.state.sleeps).toEqual([100, 100, 100]);
    expect(harness.state.downloads).toEqual([]);
  });

  it('[M7-P2] reports a failed workflow_dispatch as red', () => {
    const harness = makeHarness([[]], makeResult(), { dispatchOk: false });
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.dispatched).toBe(true);
    expect(outcome.reasons.join('\n')).toContain('workflow_dispatch 失败');
  });

  it('[M7-P2] fails closed when gh run list fails or returns a non-array', () => {
    const failed = makeHarness([[]], makeResult(), { listError: 'gh 调用失败: run list' });
    const outcome = ensureNightlyFreshness(failed.deps);
    expect(outcome.ok).toBe(false);
    expect(outcome.reasons.join('\n')).toContain('gh 调用失败');

    const malformed = makeHarness([[]], makeResult(), { malformedList: true });
    const malformedOutcome = ensureNightlyFreshness(malformed.deps);
    expect(malformedOutcome.ok).toBe(false);
    expect(malformedOutcome.reasons.join('\n')).toContain('数组');
  });

  it('[M7-P2] fails closed when the artifact is missing or the dispatched run concludes unsuccessfully', () => {
    const missingArtifact = makeHarness([[runSummary(31, PR_HEAD)]], undefined);
    const missingOutcome = ensureNightlyFreshness(missingArtifact.deps);
    expect(missingOutcome.ok).toBe(false);
    expect(missingOutcome.reasons.join('\n')).toContain('结果读取失败');

    const failedDispatchRun = makeHarness([[], [runSummary(32, PR_HEAD, 'failure')]], makeResult());
    const failedOutcome = ensureNightlyFreshness(failedDispatchRun.deps);
    expect(failedOutcome.ok).toBe(false);
    expect(failedOutcome.dispatched).toBe(true);
    expect(failedOutcome.runId).toBe(32);
    expect(failedOutcome.reasons.join('\n')).toContain('未通过');
  });

  it('[M7-P2] refuses to dispatch without a PR head name and requires a PR head to evaluate', () => {
    const noBranch = makeHarness([[]], makeResult(), { headRefName: null });
    const branchOutcome = ensureNightlyFreshness(noBranch.deps);
    expect(branchOutcome.ok).toBe(false);
    expect(branchOutcome.dispatched).toBe(false);
    expect(branchOutcome.reasons.join('\n')).toContain('无法 workflow_dispatch');

    const noHead = makeHarness([[]], makeResult(), { prHead: null });
    const headOutcome = ensureNightlyFreshness(noHead.deps);
    expect(headOutcome.ok).toBe(false);
    expect(headOutcome.reasons.join('\n')).toContain('PR head');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] uses an explicit three-state status: pass only when ok, fail otherwise', () => {
    const pass = ensureNightlyFreshness(makeHarness([[runSummary(11, PR_HEAD)]], makeResult()).deps);
    expect(pass.status).toBe('pass');
    expect(pass.ok).toBe(true);

    const fail = ensureNightlyFreshness(makeHarness([[]], makeResult(), { listError: 'gh 调用失败: run list' }).deps);
    expect(fail.status).toBe('fail');
    expect(fail.ok).toBe(false);

    const na = ensureNightlyFreshness(makeBootstrapHarness().deps);
    expect(na.status).toBe('not-applicable');
    expect(na.ok).toBe(false);
  });

  it('[M7-NIGHTLY-BOOTSTRAP] freezes the N/A notice text, workflow path and audit line format', () => {
    expect(NIGHTLY_BOOTSTRAP_NOTICE).toBe(
      'bootstrap: nightly workflow not on default branch; first-introduction PR only; nightly dimension NOT_APPLICABLE (not PASS)',
    );
    expect(NIGHTLY_WORKFLOW_PATH).toBe('.github/workflows/nightly.yml');
    expect(formatNightlyBootstrapAudit({
      repo: REPO_NWO,
      defaultBranch: 'main',
      mainSha: MAIN_HEAD,
      prHeadSha: PR_HEAD,
    })).toBe(`bootstrap: nightly audit: repo=${REPO_NWO} default_branch=main main_sha=${MAIN_HEAD} pr_head_sha=${PR_HEAD}`);
  });

  it('[M7-NIGHTLY-BOOTSTRAP] returns an explicit not-applicable outcome for the complete first-introduction case and exact 404', () => {
    const harness = makeBootstrapHarness();
    const outcome = ensureNightlyFreshness(harness.deps);

    expect(outcome.status).toBe('not-applicable');
    expect(outcome.ok).toBe(false);
    expect(outcome.reasons).toEqual([]);
    expect(outcome.dispatched).toBe(false);
    expect(outcome.runId).toBeUndefined();
    expect(outcome.source).toBeUndefined();
    expect(outcome.notice).toBe(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(outcome.repo).toBe(REPO_NWO);
    expect(outcome.defaultBranch).toBe('main');
    expect(outcome.mainSha).toBe(MAIN_HEAD);
    expect(outcome.prHeadSha).toBe(PR_HEAD);
    expect(formatNightlyBootstrapAudit(outcome)).toBe(
      `bootstrap: nightly audit: repo=${REPO_NWO} default_branch=main main_sha=${MAIN_HEAD} pr_head_sha=${PR_HEAD}`,
    );

    expect(harness.state.dispatches).toEqual([]);
    expect(harness.state.downloads).toEqual([]);
    expect(harness.state.sleeps).toEqual([]);
    expect(harness.state.resolveDefaultBranchCalls).toBe(1);
    expect(harness.state.mainTreeProbes).toEqual([{ commit: MAIN_HEAD, filePath: NIGHTLY_WORKFLOW_PATH }]);
    expect(harness.state.headBlobProbes).toEqual([{ commit: PR_HEAD, filePath: NIGHTLY_WORKFLOW_PATH }]);
  });

  it('[M7-NIGHTLY-BOOTSTRAP] pins the real gh default-branch workflow 404 as a regression', () => {
    // Real output observed on PR #8 (base b5dbbf6):
    // exit 1, stderr "HTTP 404: workflow nightly.yml not found on the default branch (https://api.github.com/repos/panyeung/ShinobiSim/actions/workflows/nightly.yml)"
    expect(isExactDefaultBranchWorkflowMissing(EXACT_404_COMMAND, NIGHTLY_WORKFLOW_FILE, REPO_NWO)).toBe(true);
    const harness = makeBootstrapHarness();
    const outcome = ensureNightlyFreshness(harness.deps);
    expect(outcome.status).toBe('not-applicable');
    expect(outcome.notice).toBe(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(outcome.reasons).toEqual([]);
    expect(harness.state.dispatches).toEqual([]);
    expect(harness.state.downloads).toEqual([]);
  });

  it('[M7-NIGHTLY-BOOTSTRAP] stays fail-closed when any necessary first-introduction condition is missing, false or unknown', () => {
    const cases: Array<{ name: string; overrides: HarnessOptions; expectText?: string[]; noCalls?: 'branch' | 'tree' }> = [
      { name: 'non pre-v2 bootstrap (false)', overrides: { bootstrap: false }, noCalls: 'branch' },
      { name: 'unknown bootstrap string', overrides: { bootstrap: 'true' as unknown as boolean }, noCalls: 'branch' },
      { name: 'missing bootstrap value', overrides: { bootstrap: undefined as unknown as boolean }, noCalls: 'branch' },
      {
        name: 'resolveDefaultBranch fails (auth/rate limit/network)',
        overrides: { resolveDefaultBranch: () => ({ ok: false, reason: 'gh 调用失败: HTTP 403 rate limit' }) },
        expectText: ['默认分支查询失败'],
        noCalls: 'tree',
      },
      {
        name: 'resolveDefaultBranch returns an unknown payload',
        overrides: {
          resolveDefaultBranch: () => undefined as unknown as NightlyGhResult<{ nameWithOwner: string; defaultBranch: string; headSha: string }>,
        },
        expectText: ['默认分支查询失败'],
        noCalls: 'tree',
      },
      {
        name: 'resolveDefaultBranch returns malformed/empty fields',
        overrides: { resolveDefaultBranch: () => ({ ok: true, value: { nameWithOwner: '', defaultBranch: 'main', headSha: MAIN_HEAD } }) },
        expectText: ['畸形'],
        noCalls: 'tree',
      },
      {
        name: 'default branch is not main',
        overrides: { resolveDefaultBranch: () => ({ ok: true, value: { nameWithOwner: REPO_NWO, defaultBranch: 'develop', headSha: MAIN_HEAD } }) },
        expectText: ['develop'],
        noCalls: 'tree',
      },
      {
        name: 'stale origin/main differs from default branch head',
        overrides: { resolveDefaultBranch: () => ({ ok: true, value: { nameWithOwner: REPO_NWO, defaultBranch: 'main', headSha: STALE_MAIN_HEAD } }) },
        expectText: ['origin/main', '请更新 origin/main ref 后重跑'],
        noCalls: 'tree',
      },
      { name: 'origin/main missing locally', overrides: { mainHead: null }, expectText: ['origin/main'], noCalls: 'tree' },
      { name: 'PR diff missing (prAddedPaths null)', overrides: { prAddedPaths: null }, expectText: ['PR diff'], noCalls: 'tree' },
      {
        name: 'PR diff does not mark the path as added (rename/delete/modify)',
        overrides: { prAddedPaths: ['tools/nightly-gate.ts'] },
        expectText: [NIGHTLY_WORKFLOW_PATH],
        noCalls: 'tree',
      },
      {
        name: 'PR diff only adds lookalike paths',
        overrides: { prAddedPaths: ['.github/workflows/nightly.yml.bak', '.github/workflows/nightly.yml/extra'] },
        expectText: [NIGHTLY_WORKFLOW_PATH],
        noCalls: 'tree',
      },
      {
        name: 'main tree probe fails',
        overrides: { probeMainTree: () => ({ ok: false, reason: 'git ls-tree 失败' }) },
        expectText: ['默认分支文件树探测失败'],
      },
      {
        name: 'main tree already has the workflow',
        overrides: { probeMainTree: () => ({ ok: true, value: { present: true } }) },
        expectText: ['已存在'],
      },
      {
        name: 'main tree probe returns undefined',
        overrides: {
          probeMainTree: () => undefined as unknown as NightlyGhResult<{ present: boolean }>,
        },
        expectText: ['默认分支文件树探测失败'],
      },
      {
        name: 'main tree probe returns a non-boolean present',
        overrides: { probeMainTree: () => ({ ok: true, value: { present: 'no' as unknown as boolean } }) },
        expectText: ['默认分支'],
      },
      {
        name: 'PR head blob probe fails (missing head object)',
        overrides: { probeHeadBlob: () => ({ ok: false, reason: 'git ls-tree: bad object' }) },
        expectText: ['PR head'],
      },
      {
        name: 'PR head blob probe returns an unknown payload',
        overrides: {
          probeHeadBlob: () => undefined as unknown as NightlyGhResult<'blob' | 'other'>,
        },
        expectText: ['PR head 对象缺失或探测失败'],
      },
      {
        name: 'PR head path is not a regular blob',
        overrides: { probeHeadBlob: () => ({ ok: true, value: 'other' }) },
        expectText: ['blob'],
      },
      {
        name: 'first listRuns failure has only a reason string (no structured command)',
        overrides: { listCommand: undefined },
        expectText: ['精确 404'],
      },
    ];
    for (const testCase of cases) {
      const harness = makeBootstrapHarness(testCase.overrides);
      const outcome = ensureNightlyFreshness(harness.deps);
      expect(outcome.status, testCase.name).toBe('fail');
      expect(outcome.ok, testCase.name).toBe(false);
      expect(outcome.notice, testCase.name).toBeUndefined();
      expect(outcome.reasons[0], testCase.name).toBe(`nightly: ${EXACT_404_LIST_ERROR}`);
      expect(outcome.reasons.join('\n'), testCase.name).not.toContain('NOT_APPLICABLE');
      expect(outcome.runId, testCase.name).toBeUndefined();
      expect(outcome.source, testCase.name).toBeUndefined();
      expect(harness.state.dispatches, testCase.name).toEqual([]);
      expect(harness.state.downloads, testCase.name).toEqual([]);
      for (const text of testCase.expectText ?? []) {
        expect(outcome.reasons.join('\n'), testCase.name).toContain(text);
      }
      if (testCase.noCalls === 'branch') {
        expect(harness.state.resolveDefaultBranchCalls, testCase.name).toBe(0);
      }
      if (testCase.noCalls === 'tree') {
        expect(harness.state.mainTreeProbes, testCase.name).toEqual([]);
        expect(harness.state.headBlobProbes, testCase.name).toEqual([]);
      }
    }
  });

  it('[M7-NIGHTLY-BOOTSTRAP] rejects every non-exact gh failure (generic 404, 401/403/429/5xx, spawn/network, wrong workflow/repo, near phrase, wrong exit status)', () => {
    const commands: Array<{ name: string; command: NightlyCommandResult | undefined }> = [
      { name: 'missing structured command', command: undefined },
      { name: 'spawn error with exact stderr', command: { ...EXACT_404_COMMAND, spawnError: 'spawn gh ENOENT' } },
      { name: 'network error with exact stderr', command: { ...EXACT_404_COMMAND, spawnError: 'ETIMEDOUT' } },
      { name: 'exit status 0', command: { ...EXACT_404_COMMAND, exitStatus: 0 } },
      { name: 'exit status 2', command: { ...EXACT_404_COMMAND, exitStatus: 2 } },
      { name: 'exit status null', command: { ...EXACT_404_COMMAND, exitStatus: null } },
      { name: 'generic 404', command: { exitStatus: 1, stderr: 'HTTP 404: Not Found', spawnError: undefined } },
      { name: '401', command: { exitStatus: 1, stderr: 'HTTP 401: Bad credentials', spawnError: undefined } },
      { name: '403', command: { exitStatus: 1, stderr: 'HTTP 403: API rate limit exceeded', spawnError: undefined } },
      { name: '429', command: { exitStatus: 1, stderr: 'HTTP 429: Too Many Requests', spawnError: undefined } },
      { name: '500', command: { exitStatus: 1, stderr: 'HTTP 500: Internal Server Error', spawnError: undefined } },
      { name: 'wrong workflow name', command: { exitStatus: 1, stderr: REAL_NIGHTLY_404_STDERR.replaceAll('nightly.yml', 'ci.yml'), spawnError: undefined } },
      { name: 'wrong repo in URL', command: { exitStatus: 1, stderr: REAL_NIGHTLY_404_STDERR.replace(REPO_NWO, 'other/Repo'), spawnError: undefined } },
      { name: 'near phrase', command: { exitStatus: 1, stderr: REAL_NIGHTLY_404_STDERR.replace('on the default branch', 'on default branch'), spawnError: undefined } },
      { name: 'phrase only, no URL', command: { exitStatus: 1, stderr: 'HTTP 404: workflow nightly.yml not found on the default branch', spawnError: undefined } },
      { name: 'URL only, no phrase', command: { exitStatus: 1, stderr: 'https://api.github.com/repos/panyeung/ShinobiSim/actions/workflows/nightly.yml', spawnError: undefined } },
      { name: 'empty stderr', command: { exitStatus: 1, stderr: '', spawnError: undefined } },
    ];
    for (const testCase of commands) {
      const harness = makeBootstrapHarness({ listCommand: testCase.command });
      const outcome = ensureNightlyFreshness(harness.deps);
      expect(outcome.status, testCase.name).toBe('fail');
      expect(outcome.notice, testCase.name).toBeUndefined();
      expect(outcome.reasons[0], testCase.name).toBe(`nightly: ${EXACT_404_LIST_ERROR}`);
      expect(harness.state.dispatches, testCase.name).toEqual([]);
      expect(harness.state.downloads, testCase.name).toEqual([]);
    }
  });

  it('[M7-NIGHTLY-BOOTSTRAP] never applies the bootstrap exception after dispatch or during polling', () => {
    const polled = makeHarness(
      [[], []],
      makeResult(),
      {
        bootstrap: true,
        dispatchOk: true,
        resolveDefaultBranch: () => ({ ok: true, value: { nameWithOwner: REPO_NWO, defaultBranch: 'main', headSha: MAIN_HEAD } }),
        prAddedPaths: [NIGHTLY_WORKFLOW_PATH],
        probeMainTree: () => ({ ok: true, value: { present: false } }),
        probeHeadBlob: () => ({ ok: true, value: 'blob' }),
      },
    );
    // First listRuns succeeds (empty), dispatch happens, then polling fails with the exact 404 command.
    let calls = 0;
    const originalListRuns = polled.deps.listRuns;
    polled.deps.listRuns = () => {
      calls += 1;
      if (calls === 1) return originalListRuns();
      return { ok: false, reason: EXACT_404_LIST_ERROR, command: EXACT_404_COMMAND };
    };
    const outcome = ensureNightlyFreshness(polled.deps);
    expect(outcome.status).toBe('fail');
    expect(outcome.ok).toBe(false);
    expect(outcome.notice).toBeUndefined();
    expect(outcome.dispatched).toBe(true);
    expect(outcome.reasons.join('\n')).toContain('等待期间');
    expect(polled.state.resolveDefaultBranchCalls).toBe(0);
    expect(polled.state.mainTreeProbes).toEqual([]);
    expect(polled.state.headBlobProbes).toEqual([]);
    expect(polled.state.dispatches).toEqual(['wt/test-branch']);
  });

  it('[M7-NIGHTLY-BOOTSTRAP] property: first listRuns failure yields not-applicable iff every necessary bootstrap condition holds', () => {
    const arbConditions = fc.record({
      bootstrap: fc.boolean(),
      resolveFails: fc.boolean(),
      defaultBranch: fc.constantFrom('main', 'main', 'main', 'develop', 'Main', ''),
      shaMatches: fc.boolean(),
      prAdded: fc.constantFrom<'path' | 'missing' | 'null'>('path', 'path', 'missing', 'null'),
      mainTree: fc.constantFrom<'absent' | 'present' | 'error'>('absent', 'absent', 'present', 'error'),
      headBlob: fc.constantFrom<'blob' | 'other' | 'error'>('blob', 'blob', 'other', 'error'),
      command: fc.constantFrom<'exact' | 'exact' | 'generic404' | 'rate403' | 'spawn' | 'missing' | 'wrongRepo' | 'wrongWorkflow'>(
        'exact', 'exact', 'generic404', 'rate403', 'spawn', 'missing', 'wrongRepo', 'wrongWorkflow',
      ),
    });
    let naCount = 0;
    let redCount = 0;
    fc.assert(
      fc.property(arbConditions, (conditions) => {
        const expectedNa = conditions.bootstrap
          && !conditions.resolveFails
          && conditions.defaultBranch === 'main'
          && conditions.shaMatches
          && conditions.prAdded === 'path'
          && conditions.mainTree === 'absent'
          && conditions.headBlob === 'blob'
          && conditions.command === 'exact';
        let listCommand: NightlyCommandResult | undefined;
        switch (conditions.command) {
          case 'exact':
            listCommand = EXACT_404_COMMAND;
            break;
          case 'generic404':
            listCommand = { exitStatus: 1, stderr: 'HTTP 404: Not Found', spawnError: undefined };
            break;
          case 'rate403':
            listCommand = { exitStatus: 1, stderr: 'HTTP 403: API rate limit exceeded', spawnError: undefined };
            break;
          case 'spawn':
            listCommand = { exitStatus: null, stderr: '', spawnError: 'spawn gh ENOENT' };
            break;
          case 'wrongRepo':
            listCommand = { exitStatus: 1, stderr: REAL_NIGHTLY_404_STDERR.replace(REPO_NWO, 'other/Repo'), spawnError: undefined };
            break;
          case 'wrongWorkflow':
            listCommand = { exitStatus: 1, stderr: REAL_NIGHTLY_404_STDERR.replaceAll('nightly.yml', 'ci.yml'), spawnError: undefined };
            break;
          case 'missing':
            listCommand = undefined;
            break;
        }
        const harness = makeBootstrapHarness({
          bootstrap: conditions.bootstrap,
          listCommand,
          resolveDefaultBranch: () => (conditions.resolveFails
            ? { ok: false, reason: 'gh 调用失败: repo view (exit 1)' }
            : {
              ok: true,
              value: {
                nameWithOwner: REPO_NWO,
                defaultBranch: conditions.defaultBranch,
                headSha: conditions.shaMatches ? MAIN_HEAD : STALE_MAIN_HEAD,
              },
            }),
          prAddedPaths: conditions.prAdded === 'null'
            ? null
            : conditions.prAdded === 'path' ? [NIGHTLY_WORKFLOW_PATH] : ['tools/other.ts'],
          probeMainTree: () => (conditions.mainTree === 'error'
            ? { ok: false, reason: 'git ls-tree failed' }
            : { ok: true, value: { present: conditions.mainTree === 'present' } }),
          probeHeadBlob: () => (conditions.headBlob === 'error'
            ? { ok: false, reason: 'git ls-tree failed' }
            : { ok: true, value: conditions.headBlob === 'other' ? 'other' : 'blob' }),
        });
        const outcome = ensureNightlyFreshness(harness.deps);
        expect(outcome.ok).toBe(false);
        expect(harness.state.dispatches).toEqual([]);
        expect(harness.state.downloads).toEqual([]);
        if (expectedNa) {
          naCount += 1;
          expect(outcome.status).toBe('not-applicable');
          expect(outcome.reasons).toEqual([]);
          expect(outcome.notice).toBe(NIGHTLY_BOOTSTRAP_NOTICE);
          expect(outcome.repo).toBe(REPO_NWO);
          expect(outcome.defaultBranch).toBe('main');
          expect(outcome.mainSha).toBe(MAIN_HEAD);
          expect(outcome.prHeadSha).toBe(PR_HEAD);
          expect(outcome.runId).toBeUndefined();
          expect(outcome.source).toBeUndefined();
          expect(formatNightlyBootstrapAudit(outcome)).toBe(
            `bootstrap: nightly audit: repo=${REPO_NWO} default_branch=main main_sha=${MAIN_HEAD} pr_head_sha=${PR_HEAD}`,
          );
        } else {
          redCount += 1;
          expect(outcome.status).toBe('fail');
          expect(outcome.notice).toBeUndefined();
          expect(outcome.reasons.length).toBeGreaterThan(0);
          expect(outcome.reasons[0]).toBe(`nightly: ${EXACT_404_LIST_ERROR}`);
        }
      }),
      { seed: 20261220, numRuns: 300 },
    );
    expect(naCount).toBeGreaterThan(0);
    expect(redCount).toBeGreaterThan(0);
  });
});

describe('isExactDefaultBranchWorkflowMissing', () => {
  it('[M7-NIGHTLY-BOOTSTRAP] accepts the exact structured default-branch missing-workflow 404 and rejects near misses', () => {
    expect(isExactDefaultBranchWorkflowMissing(EXACT_404_COMMAND, NIGHTLY_WORKFLOW_FILE, REPO_NWO)).toBe(true);
    expect(isExactDefaultBranchWorkflowMissing(
      { ...EXACT_404_COMMAND, stderr: `warning: noise\n${REAL_NIGHTLY_404_STDERR}\n` },
      NIGHTLY_WORKFLOW_FILE,
      REPO_NWO,
    )).toBe(true);

    const negatives: Array<[NightlyCommandResult | undefined, string, string]> = [
      [undefined, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, spawnError: 'spawn gh ENOENT' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, spawnError: '' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, exitStatus: 0 }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, exitStatus: 2 }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, exitStatus: null }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: '' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'HTTP 404: Not Found' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'HTTP 401: Bad credentials' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'HTTP 403: API rate limit exceeded' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'HTTP 429: Too Many Requests' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'HTTP 500: Internal Server Error' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: REAL_NIGHTLY_404_STDERR.replaceAll('nightly.yml', 'ci.yml') }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: REAL_NIGHTLY_404_STDERR.replace(REPO_NWO, 'other/Repo') }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: REAL_NIGHTLY_404_STDERR.replace('on the default branch', 'on default branch') }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'HTTP 404: workflow nightly.yml not found on the default branch' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND, stderr: 'https://api.github.com/repos/panyeung/ShinobiSim/actions/workflows/nightly.yml' }, NIGHTLY_WORKFLOW_FILE, REPO_NWO],
      [{ ...EXACT_404_COMMAND }, 'ci.yml', REPO_NWO],
      [{ ...EXACT_404_COMMAND }, NIGHTLY_WORKFLOW_FILE, 'other/Repo'],
      [{ ...EXACT_404_COMMAND }, NIGHTLY_WORKFLOW_FILE, 'panyeung'],
      [{ ...EXACT_404_COMMAND }, NIGHTLY_WORKFLOW_FILE, 'panyeung/ShinobiSim/extra'],
      [{ ...EXACT_404_COMMAND }, NIGHTLY_WORKFLOW_FILE, ''],
      [{ ...EXACT_404_COMMAND }, '', REPO_NWO],
    ];
    for (const [command, workflow, repo] of negatives) {
      expect(isExactDefaultBranchWorkflowMissing(command, workflow, repo)).toBe(false);
    }
  });

  it('[M7-NIGHTLY-BOOTSTRAP] property: only the exact structured default-branch missing-workflow 404 classifies as the bootstrap 404', () => {
    let accepted = 0;
    let rejected = 0;
    fc.assert(
      fc.property(
        fc.integer({ min: -1, max: 6 }),
        fc.string({ maxLength: 16 }),
        fc.constantFrom(0, 2, 127, null),
        fc.constantFrom('spawn gh ENOENT', 'ETIMEDOUT', ''),
        (mutation, noise, wrongExit, spawnError) => {
          if (mutation === -1) {
            const command: NightlyCommandResult = {
              exitStatus: 1,
              stderr: `${noise}\n${REAL_NIGHTLY_404_STDERR}\n`,
              spawnError: undefined,
            };
            expect(isExactDefaultBranchWorkflowMissing(command, NIGHTLY_WORKFLOW_FILE, REPO_NWO)).toBe(true);
            accepted += 1;
            return;
          }
          let command: NightlyCommandResult | undefined = EXACT_404_COMMAND;
          let workflow = NIGHTLY_WORKFLOW_FILE;
          let repo = REPO_NWO;
          switch (mutation) {
            case 0:
              workflow = 'ci.yml';
              break;
            case 1:
              repo = 'other/Repo';
              break;
            case 2:
              command = { ...EXACT_404_COMMAND, exitStatus: wrongExit };
              break;
            case 3:
              command = { ...EXACT_404_COMMAND, spawnError };
              break;
            case 4:
              command = { ...EXACT_404_COMMAND, stderr: REAL_NIGHTLY_404_STDERR.replace('on the default branch', 'on default branch') };
              break;
            case 5:
              command = { ...EXACT_404_COMMAND, stderr: 'HTTP 404: Not Found (https://api.github.com/repos/panyeung/ShinobiSim/actions/workflows/nightly.yml)' };
              break;
            case 6:
              command = undefined;
              break;
          }
          expect(isExactDefaultBranchWorkflowMissing(command, workflow, repo)).toBe(false);
          rejected += 1;
        },
      ),
      { seed: 20261220, numRuns: 300 },
    );
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
  });
});

describe('nightlyBlockingReasons', () => {
  it('[M7-NIGHTLY-BOOTSTRAP] treats only explicit pass and approved not-applicable as non-blocking and fails closed otherwise', () => {
    expect(nightlyBlockingReasons({ status: 'pass', ok: true, reasons: [], dispatched: false })).toEqual([]);
    expect(nightlyBlockingReasons({
      status: 'not-applicable',
      ok: false,
      reasons: [],
      dispatched: false,
      notice: NIGHTLY_BOOTSTRAP_NOTICE,
    })).toEqual([]);
    expect(nightlyBlockingReasons({ status: 'fail', ok: false, reasons: ['nightly: boom'], dispatched: false }))
      .toEqual(['nightly: boom']);

    const failClosed: unknown[] = [
      undefined,
      null,
      'fail',
      {},
      { status: 'weird' },
      { status: 'weird', reasons: ['nightly: other'] },
      { status: 'pass ' },
      { status: 'fail', reasons: [] },
      { status: 'fail', reasons: 'nightly: not-an-array' },
      { status: 'NOT_APPLICABLE', reasons: [] },
      { status: undefined, reasons: [] },
    ];
    for (const outcome of failClosed) {
      const reasons = nightlyBlockingReasons(outcome);
      expect(reasons.length).toBeGreaterThan(0);
      expect(reasons.join('\n')).toContain('nightly');
    }
    expect(nightlyBlockingReasons({ status: 'weird', reasons: [] })).toEqual(['nightly: 状态非法，fail-closed']);
    expect(nightlyBlockingReasons({ status: 'weird', reasons: ['nightly: custom'] })).toEqual(['nightly: custom']);
  });
});
