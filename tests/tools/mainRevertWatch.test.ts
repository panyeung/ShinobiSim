import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  MAIN_RED_WATCH_BRANCH,
  MAIN_RED_WATCH_RUNS_LIMIT,
  MAIN_RED_WATCH_WORKFLOW_FILE,
  RED_CONCLUSIONS,
  defaultPauseFile,
  evaluateMainCiRuns,
  parseMainCiRuns,
} from '../../tools/main-red-watch';

const projectRoot = process.cwd();
const TSX_CLI = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const WATCH_CLI = path.join(projectRoot, 'tools/main-red-watch.ts');

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FAKE_GH_SCRIPT = `#!/bin/sh
case "$1 $2" in
  "run list")
    printf '%s\\n' "$*" >> "$FAKE_GH_RUNS_LOG"
    if [ -n "$FAKE_GH_RUNS_FAIL" ]; then
      echo "gh: simulated failure" >&2
      exit 1
    fi
    printf '%s\\n' "$FAKE_GH_RUNS"
    exit 0
    ;;
esac
exit 1
`;

interface WatchFixture {
  binDir: string;
  pauseFile: string;
  runsLog: string;
}

function makeBinDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'main-red-watch-bin-'));
  tempDirs.push(dir);
  const ghPath = path.join(dir, 'gh');
  writeFileSync(ghPath, FAKE_GH_SCRIPT);
  chmodSync(ghPath, 0o755);
  return dir;
}

function runWatch(options: {
  runs?: unknown;
  ghFails?: boolean;
  pauseFile?: string;
} = {}): { status: number | null; stdout: string; stderr: string; fixture: WatchFixture } {
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'main-red-watch-work-'));
  tempDirs.push(workDir);
  const fixture: WatchFixture = {
    binDir: makeBinDir(),
    pauseFile: options.pauseFile ?? path.join(workDir, 'nested', 'PAUSE'),
    runsLog: path.join(workDir, 'gh-runs.log'),
  };
  const env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${fixture.binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    FAKE_GH_RUNS: JSON.stringify(options.runs ?? []),
    FAKE_GH_RUNS_FAIL: options.ghFails === true ? '1' : undefined,
    FAKE_GH_RUNS_LOG: fixture.runsLog,
  };
  const result = spawnSync(process.execPath, [TSX_CLI, WATCH_CLI, '--pause-file', fixture.pauseFile], {
    cwd: workDir,
    encoding: 'utf8',
    env,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', fixture };
}

function makeRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    databaseId: 501,
    headSha: 'abc1234',
    status: 'completed',
    conclusion: 'failure',
    url: 'https://github.com/example/repo/actions/runs/501',
    displayTitle: 'M7: supernatural slice (#12)',
    ...overrides,
  };
}

describe('main-red-watch pure helpers', () => {
  it('[M7-P3] pins the workflow, branch, limit and red conclusion set', () => {
    expect(MAIN_RED_WATCH_WORKFLOW_FILE).toBe('ci.yml');
    expect(MAIN_RED_WATCH_BRANCH).toBe('main');
    expect(MAIN_RED_WATCH_RUNS_LIMIT).toBe(20);
    expect([...RED_CONCLUSIONS]).toEqual(['failure', 'timed_out', 'startup_failure']);
    expect(defaultPauseFile('/Users/example')).toBe(path.join('/Users/example', '.hermes', 'PAUSE'));
  });

  it('[M7-P3] parses run lists defensively and sorts newest first', () => {
    expect(parseMainCiRuns('nope')).toBeNull();
    expect(parseMainCiRuns([])).toEqual([]);
    const parsed = parseMainCiRuns([
      { databaseId: 3, headSha: 'c', status: 'completed', conclusion: 'success' },
      { databaseId: 1, headSha: 'a', status: 'completed', conclusion: 'failure', url: 'u1', displayTitle: 't1' },
      { databaseId: 'x', headSha: 'bad', status: 'completed', conclusion: 'failure' },
      null,
    ]);
    expect(parsed?.map((run) => run.databaseId)).toEqual([3, 1]);
    expect(parsed?.[1]).toMatchObject({ url: 'u1', displayTitle: 't1' });
  });

  it('[M7-P3] classifies the newest completed run as red, green, pending, none, unknown or error', () => {
    expect(evaluateMainCiRuns('nope').state).toBe('error');
    expect(evaluateMainCiRuns([]).state).toBe('none');
    expect(evaluateMainCiRuns([makeRun({ status: 'in_progress', conclusion: null })]).state).toBe('pending');
    expect(evaluateMainCiRuns([makeRun({ conclusion: 'success' })]).state).toBe('green');
    for (const conclusion of RED_CONCLUSIONS) {
      const verdict = evaluateMainCiRuns([makeRun({ conclusion })]);
      expect(verdict.state).toBe('red');
      expect(verdict.run?.databaseId).toBe(501);
    }
    expect(evaluateMainCiRuns([makeRun({ conclusion: 'neutral' })]).state).toBe('unknown');
    expect(evaluateMainCiRuns([
      makeRun({ databaseId: 600, conclusion: 'success' }),
      makeRun({ databaseId: 599, conclusion: 'failure' }),
    ])).toMatchObject({ state: 'green', run: { databaseId: 600 } });
  });

  it('[M7-P3] property: red only when the newest completed run has a red conclusion', () => {
    const arbRun = fc.record({
      databaseId: fc.integer({ min: 1, max: 100000 }),
      headSha: fc.string({ minLength: 1, maxLength: 12 }),
      status: fc.constantFrom('completed', 'in_progress', 'queued', 'waiting'),
      conclusion: fc.constantFrom('success', 'failure', 'timed_out', 'startup_failure', 'neutral', 'cancelled', null),
      url: fc.constant('https://example.invalid/run'),
      displayTitle: fc.constant('subject'),
    });
    const arbRuns = fc.uniqueArray(arbRun, { selector: (run) => run.databaseId, maxLength: 12 });
    fc.assert(
      fc.property(arbRuns, (runs) => {
        const verdict = evaluateMainCiRuns(runs);
        const completed = runs.filter((run) => run.status === 'completed').sort((a, b) => b.databaseId - a.databaseId);
        if (completed.length === 0) {
          expect(verdict.state).toBe(runs.length === 0 ? 'none' : 'pending');
          return;
        }
        const newest = completed[0]!;
        const expectedRed = newest.conclusion !== null && RED_CONCLUSIONS.includes(newest.conclusion);
        expect(verdict.state === 'red').toBe(expectedRed);
        if (expectedRed) {
          expect(verdict.run?.databaseId).toBe(newest.databaseId);
          expect(verdict.reasons.join('\n')).toContain(String(newest.databaseId));
        }
        if (newest.conclusion === 'success') {
          expect(verdict.state).toBe('green');
          expect(verdict.run?.databaseId).toBe(newest.databaseId);
        }
      }),
      { seed: 20261219, numRuns: 200 },
    );
  });

  it('[M7-P3] property: parsed runs keep only valid integer ids in descending order', () => {
    const arbRaw = fc.oneof(
      fc.record({
        databaseId: fc.integer({ min: -5, max: 1000 }),
        headSha: fc.string({ minLength: 0, maxLength: 8 }),
        status: fc.constantFrom('completed', 'in_progress', '', 'queued'),
        conclusion: fc.constantFrom('success', 'failure', null),
      }),
      fc.constant(null),
      fc.constant('junk'),
    );
    fc.assert(
      fc.property(fc.array(arbRaw, { maxLength: 12 }), (raws) => {
        const parsed = parseMainCiRuns(raws);
        expect(parsed).not.toBeNull();
        const ids = parsed!.map((run) => run.databaseId);
        expect(ids.every((id) => Number.isInteger(id))).toBe(true);
        expect(ids).toEqual([...ids].sort((a, b) => b - a));
      }),
      { seed: 20261219, numRuns: 150 },
    );
  });
});

describe('main-red-watch CLI', () => {
  it('[M7-P3] simulated red main CI touches PAUSE and prints the Manager notification', () => {
    const result = runWatch({ runs: [makeRun()] });
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('main CI 红');
    expect(output).toContain('run 501');
    expect(output).toContain('Manager 通报');
    expect(output).toContain('PAUSE 已置位');
    expect(output).toContain('touch ~/.hermes/PAUSE');
    expect(output).toContain('TESTING.md');
    expect(existsSync(result.fixture.pauseFile)).toBe(true);
    const pauseContent = readFileSync(result.fixture.pauseFile, 'utf8');
    expect(pauseContent).toContain('run 501');
    expect(pauseContent).toContain('failure');

    const ghLog = readFileSync(result.fixture.runsLog, 'utf8');
    expect(ghLog).toContain('run list');
    expect(ghLog).toContain('--workflow=ci.yml');
    expect(ghLog).toContain('--branch main');
    expect(ghLog).toContain('--event push');
    expect(ghLog).toContain(`--limit ${MAIN_RED_WATCH_RUNS_LIMIT}`);
    expect(ghLog).toContain('--json databaseId,headSha,status,conclusion,url,displayTitle');
  });

  it('[M7-P3] green main CI (even with an older failed run) exits 0 and leaves PAUSE untouched', () => {
    const result = runWatch({
      runs: [
        makeRun({ databaseId: 600, conclusion: 'success' }),
        makeRun({ databaseId: 599, conclusion: 'failure' }),
      ],
    });
    expect(result.status).toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('main CI 绿');
    expect(`${result.stdout}${result.stderr}`).toContain('run 600');
    expect(`${result.stdout}${result.stderr}`).not.toContain('Manager 通报');
    expect(existsSync(result.fixture.pauseFile)).toBe(false);
  });

  it('[M7-P3] pending and empty run lists exit 0 without touching PAUSE', () => {
    const pending = runWatch({ runs: [makeRun({ databaseId: 601, status: 'in_progress', conclusion: null })] });
    expect(pending.status).toBe(0);
    expect(`${pending.stdout}${pending.stderr}`).toContain('尚未完成');
    expect(existsSync(pending.fixture.pauseFile)).toBe(false);

    const none = runWatch({ runs: [] });
    expect(none.status).toBe(0);
    expect(`${none.stdout}${none.stderr}`).toContain('未发现 main CI 运行');
    expect(existsSync(none.fixture.pauseFile)).toBe(false);
  });

  it('[M7-P3] gh failure exits 1, explains itself and does not touch PAUSE', () => {
    const result = runWatch({ ghFails: true });
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('gh run list 失败');
    expect(output).toContain('simulated failure');
    expect(output).not.toContain('PAUSE 已置位');
    expect(existsSync(result.fixture.pauseFile)).toBe(false);
  });

  it('[M7-P3] an unrecognized conclusion exits 1 and does not touch PAUSE', () => {
    const result = runWatch({ runs: [makeRun({ conclusion: 'neutral' })] });
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('run 501');
    expect(output).toContain('neutral');
    expect(existsSync(result.fixture.pauseFile)).toBe(false);
  });
});
