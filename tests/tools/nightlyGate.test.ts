import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  NIGHTLY_ARTIFACT_NAME,
  NIGHTLY_DISPATCH_TIMEOUT_MINUTES,
  NIGHTLY_FRESHNESS_WINDOW_HOURS,
  NIGHTLY_POLL_INTERVAL_MS,
  NIGHTLY_REQUIRED_TASKS,
  NIGHTLY_RESULT_FILE,
  NIGHTLY_WORKFLOW_FILE,
  buildNightlyResult,
  ensureNightlyFreshness,
  evaluateNightlyFreshness,
  missingNightlyScripts,
  nightlyBaseName,
  parseNightlyRuns,
} from '../../tools/nightly-gate';
import type { NightlyGateDeps, NightlyGhResult } from '../../tools/nightly-gate';

const PR_HEAD = 'pr-head-sha';
const MAIN_HEAD = 'main-head-sha';
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const WINDOW_MS = NIGHTLY_FRESHNESS_WINDOW_HOURS * 3_600_000;

const ALL_SCRIPTS: Readonly<Record<string, string>> = {
  'golden:run': 'tsx tools/golden-run.mts',
  'mutation:report': 'tsx tools/mutation-run.mts --out artifacts/m5.5-mutation',
  'mutation:report:m7': 'tsx tools/mutation-run.mts --out artifacts/m7-mutation --catalog m7',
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
    expect([...NIGHTLY_REQUIRED_TASKS]).toEqual(['golden:run', 'mutation:report', 'mutation:report:m7']);
    expect(NIGHTLY_FRESHNESS_WINDOW_HOURS).toBe(26);
    expect(NIGHTLY_DISPATCH_TIMEOUT_MINUTES).toBe(45);
    expect(NIGHTLY_POLL_INTERVAL_MS).toBe(60_000);
    expect(nightlyBaseName('mutation:report:m7')).toBe('mutation-report-m7');
  });
});

describe('nightly script registration', () => {
  it('[M7-P2] lists missing or blank required scripts in a stable order', () => {
    expect(missingNightlyScripts(ALL_SCRIPTS)).toEqual([]);
    const withoutM7: Record<string, string> = {
      'golden:run': ALL_SCRIPTS['golden:run']!,
      'mutation:report': ALL_SCRIPTS['mutation:report']!,
    };
    expect(missingNightlyScripts(withoutM7)).toEqual(['mutation:report:m7']);
    expect(missingNightlyScripts({ ...ALL_SCRIPTS, 'mutation:report': '   ' })).toEqual(['mutation:report']);
    expect(missingNightlyScripts({})).toEqual([...NIGHTLY_REQUIRED_TASKS]);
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
    expect(missingScript.missingScripts).toEqual(['mutation:report:m7']);
    expect(missingScript.tasks[2]).toMatchObject({ id: 'mutation:report:m7', status: 'not-run', exitCode: null });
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
  malformedList?: boolean;
  dispatchOk?: boolean;
  timeoutMs?: number;
  pollMs?: number;
  prHead?: string | null;
  headRefName?: string | null;
  mainHead?: string | null;
}

interface Harness {
  deps: NightlyGateDeps;
  state: {
    now: number;
    sleeps: number[];
    dispatches: string[];
    downloads: number[];
    listCalls: number;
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
    listRuns: () => {
      if (options.listError !== undefined) return { ok: false, reason: options.listError };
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
  };
  return { deps, state };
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
});
