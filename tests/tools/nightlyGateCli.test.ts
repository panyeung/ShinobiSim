import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

import {
  NIGHTLY_REQUIRED_TASKS,
  NIGHTLY_RESULT_FILE,
  buildNightlyResult,
  nightlyBaseName,
} from '../../tools/nightly-gate';
import { PROTECTED_APPROVAL_LINES } from '../../tools/v2-gate';
import type { ManifestCheck } from '../../tools/v2-gate';

const projectRoot = process.cwd();
const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const nightlyCli = path.join(projectRoot, 'tools/nightly-gate.ts');
const mergeGateCli = path.join(projectRoot, 'tools/merge-gate.mts');
const PR_HEAD = 'abc1234';

const ALL_SCRIPTS: Readonly<Record<string, string>> = {
  'golden:run': 'tsx tools/golden-run.mts',
  'mutation:report': 'tsx tools/mutation-run.mts --out artifacts/m5.5-mutation',
  'mutation:report:m7': 'tsx tools/mutation-run.mts --out artifacts/m7-mutation --catalog m7',
};

const tempDirs: string[] = [];

function run(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr || result.error?.message || ''}`);
  }
  return result.stdout.trim();
}

function writeFixtureFile(root: string, relative: string, content: string): void {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function initRepoSkeleton(packageScripts?: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nightly-gate-cli-'));
  tempDirs.push(dir);
  if (packageScripts !== undefined) {
    writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ name: 'fixture', scripts: packageScripts }, null, 2)}\n`);
  }
  for (const args of [
    ['init', '-q'],
    ['config', 'user.email', 'test@example.com'],
    ['config', 'user.name', 'Test'],
  ] as const) {
    run('git', args, dir);
  }
  return dir;
}

function writeStatus(root: string, id: string, exitCode: number, seconds: number): void {
  const base = nightlyBaseName(id);
  mkdirSync(path.join(root, 'artifacts/nightly/logs'), { recursive: true });
  mkdirSync(path.join(root, 'artifacts/nightly/status'), { recursive: true });
  writeFileSync(path.join(root, `artifacts/nightly/logs/${base}.log`), `log for ${id}\n`);
  writeFileSync(path.join(root, `artifacts/nightly/status/${base}.status`), `${exitCode} ${seconds}\n`);
}

function runNightlyCli(cwd: string, args: readonly string[]): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [tsx, nightlyCli, ...args], { cwd, encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('nightly-gate verify-scripts CLI', () => {
  it('[M7-P2] succeeds when all required nightly scripts are registered', () => {
    const cwd = initRepoSkeleton(ALL_SCRIPTS);
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({ name: 'fixture', scripts: ALL_SCRIPTS }, null, 2)}\n`);
    const result = runNightlyCli(cwd, ['verify-scripts']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('nightly scripts ok');
    expect(result.stdout).toContain('mutation:report:m7');
  });

  it('[M7-P2] fails explicitly and prints the missing script list when mutation:report:m7 is absent', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: { 'golden:run': ALL_SCRIPTS['golden:run'], 'mutation:report': ALL_SCRIPTS['mutation:report'] },
    }, null, 2)}\n`);
    const result = runNightlyCli(cwd, ['verify-scripts']);
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('缺失 nightly 必跑 script');
    expect(output).toContain('mutation:report:m7');
    expect(output).not.toContain('nightly scripts ok');
  });
});

describe('nightly-gate record CLI', () => {
  it('[M7-P2] writes the nightly result JSON with the actual git head and per-task results', () => {
    const cwd = initRepoSkeleton(ALL_SCRIPTS);
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({ name: 'fixture', scripts: ALL_SCRIPTS }, null, 2)}\n`);
    run('git', ['add', 'package.json'], cwd);
    run('git', ['commit', '-qm', 'fixture package'], cwd);
    const head = run('git', ['rev-parse', 'HEAD'], cwd);
    for (const id of NIGHTLY_REQUIRED_TASKS) writeStatus(cwd, id, 0, 2);

    const result = runNightlyCli(cwd, ['record', '--out', 'artifacts/nightly']);
    expect(result.status).toBe(0);
    const written = JSON.parse(readFileSync(path.join(cwd, 'artifacts/nightly', NIGHTLY_RESULT_FILE), 'utf8')) as Record<string, unknown>;
    expect(written).toMatchObject({
      workflow: 'nightly',
      head,
      ok: true,
      missingScripts: [],
    });
    expect(Number.isFinite(Date.parse(String(written.finishedAt)))).toBe(true);
    const tasks = written.tasks as Array<Record<string, unknown>>;
    expect(tasks.map((task) => task.id)).toEqual([...NIGHTLY_REQUIRED_TASKS]);
    for (const task of tasks) {
      expect(task).toMatchObject({ status: 'pass', exitCode: 0, durationMs: 2000 });
      expect(task.log).toBe(`logs/${nightlyBaseName(String(task.id))}.log`);
    }
  });

  it('[M7-P2] exits non-zero and records missingScripts when mutation:report:m7 is not registered', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: { 'golden:run': ALL_SCRIPTS['golden:run'], 'mutation:report': ALL_SCRIPTS['mutation:report'] },
    }, null, 2)}\n`);
    run('git', ['add', 'package.json'], cwd);
    run('git', ['commit', '-qm', 'fixture package'], cwd);
    writeStatus(cwd, 'golden:run', 0, 1);
    writeStatus(cwd, 'mutation:report', 0, 1);

    const result = runNightlyCli(cwd, ['record', '--out', 'artifacts/nightly']);
    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('mutation:report:m7');
    const written = JSON.parse(readFileSync(path.join(cwd, 'artifacts/nightly', NIGHTLY_RESULT_FILE), 'utf8')) as {
      ok: boolean;
      missingScripts: string[];
      tasks: Array<{ id: string; status: string; exitCode: number | null }>;
    };
    expect(written.ok).toBe(false);
    expect(written.missingScripts).toEqual(['mutation:report:m7']);
    expect(written.tasks.find((task) => task.id === 'mutation:report:m7')).toMatchObject({ status: 'not-run', exitCode: null });
  });

  it('[M7-P2] exits non-zero and records a failing task exit code without pretending it passed', () => {
    const cwd = initRepoSkeleton(ALL_SCRIPTS);
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({ name: 'fixture', scripts: ALL_SCRIPTS }, null, 2)}\n`);
    run('git', ['add', 'package.json'], cwd);
    run('git', ['commit', '-qm', 'fixture package'], cwd);
    writeStatus(cwd, 'golden:run', 2, 3);
    writeStatus(cwd, 'mutation:report', 0, 1);
    writeStatus(cwd, 'mutation:report:m7', 0, 1);

    const result = runNightlyCli(cwd, ['record', '--out', 'artifacts/nightly']);
    expect(result.status).toBe(1);
    const written = JSON.parse(readFileSync(path.join(cwd, 'artifacts/nightly', NIGHTLY_RESULT_FILE), 'utf8')) as {
      ok: boolean;
      tasks: Array<{ id: string; status: string; exitCode: number | null; durationMs: number }>;
    };
    expect(written.ok).toBe(false);
    expect(written.tasks.find((task) => task.id === 'golden:run')).toMatchObject({ status: 'fail', exitCode: 2, durationMs: 3000 });
    expect(written.tasks.find((task) => task.id === 'mutation:report')).toMatchObject({ status: 'pass', exitCode: 0 });
  });
});

const FAKE_GH_SCRIPT = `#!/bin/sh
case "$1 $2" in
  "pr view")
    case "$*" in
      *headRefName*) printf '%s\\n' "$FAKE_GH_HEAD_REF_NAME"; exit 0 ;;
      *headRefOid*) printf '%s\\n' "$FAKE_GH_HEAD"; exit 0 ;;
      *comments,body*) printf '%s\\n' "$FAKE_GH_REVIEW"; exit 0 ;;
    esac
    ;;
  "pr checks")
    printf '%s\\n' '[{"name":"build","state":"SUCCESS"}]'
    exit 0
    ;;
  "pr diff")
    cat "$FAKE_GH_DIFF_FILE"
    exit 0
    ;;
  "run list")
    case "$*" in
      *--workflow=nightly.yml*)
        if [ -f "$FAKE_GH_DISPATCH_STATE" ]; then
          printf '%s\\n' "$FAKE_GH_NIGHTLY_RUNS_AFTER"
        else
          printf '%s\\n' "$FAKE_GH_NIGHTLY_RUNS_BEFORE"
        fi
        ;;
      *)
        printf '%s\\n' '[{"databaseId":1,"headSha":"'"$FAKE_GH_HEAD"'","status":"completed","conclusion":"success"}]'
        ;;
    esac
    exit 0
    ;;
  "run download")
    name=""
    dir=""
    while [ $# -gt 0 ]; do
      if [ "$1" = "--name" ]; then name="$2"; shift 2
      elif [ "$1" = "--dir" ]; then dir="$2"; shift 2
      else shift; fi
    done
    if [ "$name" = "nightly-result" ]; then
      cp "$FAKE_GH_NIGHTLY_RESULT" "$dir/nightly-result.json"
    else
      cp "$FAKE_GH_MANIFEST" "$dir/manifest.json"
    fi
    exit 0
    ;;
  "workflow run")
    printf '%s\\n' "$*" >> "$FAKE_GH_DISPATCH_LOG"
    : > "$FAKE_GH_DISPATCH_STATE"
    exit 0
    ;;
esac
exit 1
`;

const PRE_V2_TOOLS: Readonly<Record<string, string>> = {
  'tools/v2-gate.ts': 'export const OLD_GATE = true;\n',
  'tools/merge-gate.mts': "console.log('OLD_GATE');\n",
};

function m55Manifest(): Record<string, unknown> {
  const ids = ['docs:check', 'typecheck', 'lint', 'test', 'build', 'smoke:headless', 'smoke:m4'];
  const checks: ManifestCheck[] = ids.map((id, index) => ({
    id,
    command: `npm run ${id}`,
    exitCode: 0,
    durationMs: index + 1,
    status: 'pass',
  }));
  return {
    milestone: 'm5.5',
    head: PR_HEAD,
    dirty: false,
    generatedAt: '2026-12-18T00:00:00.000Z',
    finishedAt: '2026-12-18T00:01:00.000Z',
    node: 'v26.12.1',
    checks,
  };
}

function makeNightlyResult(options: { head?: string; finishedAt?: string } = {}): Record<string, unknown> {
  const taskStatus = Object.fromEntries(NIGHTLY_REQUIRED_TASKS.map((id) => [id, { exitCode: 0, durationMs: 10 }]));
  return buildNightlyResult({
    head: options.head ?? PR_HEAD,
    finishedAt: options.finishedAt ?? new Date().toISOString(),
    scripts: ALL_SCRIPTS,
    taskStatus,
  }) as unknown as Record<string, unknown>;
}

interface MergeGateFixture {
  nightlyRunsBefore: unknown[] | ((mainSha: string) => unknown[]);
  nightlyRunsAfter?: unknown[] | ((mainSha: string) => unknown[]);
  nightlyResult: Record<string, unknown> | ((mainSha: string) => Record<string, unknown>);
  timeoutMs?: number;
  pollMs?: number;
}

function resolveFixtureValue<T>(value: T | ((mainSha: string) => T), mainSha: string): T {
  return typeof value === 'function' ? (value as (sha: string) => T)(mainSha) : value;
}

function runMergeGate(fixture: MergeGateFixture): { result: ReturnType<typeof spawnSync>; dispatchLog: string; mainSha: string } {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'nightly-merge-gate-'));
  tempDirs.push(cwd);
  run('git', ['init', '-q'], cwd);
  run('git', ['config', 'user.email', 'test@example.com'], cwd);
  run('git', ['config', 'user.name', 'Test'], cwd);
  for (const [relative, content] of Object.entries(PRE_V2_TOOLS)) writeFixtureFile(cwd, relative, content);
  run('git', ['add', 'tools'], cwd);
  run('git', ['commit', '-qm', 'fixture main tools'], cwd);
  run('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], cwd);
  const mainSha = run('git', ['rev-parse', 'HEAD'], cwd);

  const binDir = path.join(cwd, 'bin');
  mkdirSync(binDir, { recursive: true });
  const ghPath = path.join(binDir, 'gh');
  writeFileSync(ghPath, FAKE_GH_SCRIPT);
  chmodSync(ghPath, 0o755);

  const manifestPath = path.join(cwd, 'manifest.json');
  const diffPath = path.join(cwd, 'pr.diff');
  const nightlyResultPath = path.join(cwd, 'nightly-result.json');
  const dispatchLogPath = path.join(cwd, 'dispatch.log');
  const dispatchStatePath = path.join(cwd, 'dispatched');
  writeFileSync(manifestPath, `${JSON.stringify(m55Manifest(), null, 2)}\n`);
  writeFileSync(diffPath, '');
  const nightlyResult = resolveFixtureValue(fixture.nightlyResult, mainSha);
  const nightlyRunsBefore = resolveFixtureValue(fixture.nightlyRunsBefore, mainSha);
  const nightlyRunsAfter = fixture.nightlyRunsAfter === undefined
    ? nightlyRunsBefore
    : resolveFixtureValue(fixture.nightlyRunsAfter, mainSha);
  writeFileSync(nightlyResultPath, `${JSON.stringify(nightlyResult, null, 2)}\n`);

  const env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    FAKE_GH_HEAD: PR_HEAD,
    FAKE_GH_HEAD_REF_NAME: 'wt/test-branch',
    FAKE_GH_REVIEW: JSON.stringify({
      body: '',
      comments: [{ body: PROTECTED_APPROVAL_LINES[0] }, { body: PROTECTED_APPROVAL_LINES[1] }],
    }),
    FAKE_GH_DIFF_FILE: diffPath,
    FAKE_GH_MANIFEST: manifestPath,
    FAKE_GH_NIGHTLY_RESULT: nightlyResultPath,
    FAKE_GH_NIGHTLY_RUNS_BEFORE: JSON.stringify(nightlyRunsBefore),
    FAKE_GH_NIGHTLY_RUNS_AFTER: JSON.stringify(nightlyRunsAfter),
    FAKE_GH_DISPATCH_LOG: dispatchLogPath,
    FAKE_GH_DISPATCH_STATE: dispatchStatePath,
    NIGHTLY_GATE_TIMEOUT_MS: fixture.timeoutMs === undefined ? undefined : String(fixture.timeoutMs),
    NIGHTLY_GATE_POLL_MS: fixture.pollMs === undefined ? undefined : String(fixture.pollMs),
  };
  const result = spawnSync(process.execPath, [tsx, mergeGateCli, 'm5.5', '7'], { cwd, encoding: 'utf8', env });
  const dispatchLog = existsSync(dispatchLogPath) ? readFileSync(dispatchLogPath, 'utf8') : '';
  return { result, dispatchLog, mainSha };
}

describe('merge-gate nightly freshness dimension', () => {
  it('[M7-P2] stays GREEN with a fresh nightly result on the PR head and reports its source', () => {
    const { result, dispatchLog } = runMergeGate({
      nightlyRunsBefore: [{ databaseId: 41, headSha: PR_HEAD, status: 'completed', conclusion: 'success' }],
      nightlyResult: makeNightlyResult(),
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('nightly source: nightly run 41 artifact nightly-result');
    expect(result.stdout).toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });

  it('[M7-P2] accepts a fresh nightly result whose head is the latest origin/main head', () => {
    const { result, dispatchLog } = runMergeGate({
      nightlyRunsBefore: (mainSha) => [{ databaseId: 42, headSha: mainSha, status: 'completed', conclusion: 'success' }],
      nightlyResult: (mainSha) => makeNightlyResult({ head: mainSha }),
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('nightly source: nightly run 42 artifact nightly-result');
    expect(result.stdout).toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });

  it('[M7-P2] is RED when the nightly result is older than the freshness window', () => {
    const { result, dispatchLog } = runMergeGate({
      nightlyRunsBefore: [{ databaseId: 43, headSha: PR_HEAD, status: 'completed', conclusion: 'success' }],
      nightlyResult: makeNightlyResult({ finishedAt: new Date(Date.now() - 30 * 3_600_000).toISOString() }),
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('过期');
    expect(result.stdout).toContain('请重跑');
    expect(result.stdout).not.toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });

  it('[M7-P2] is RED on a head mismatch instead of silently accepting another head', () => {
    const { result, dispatchLog } = runMergeGate({
      nightlyRunsBefore: [{ databaseId: 44, headSha: 'unrelated-head', status: 'completed', conclusion: 'success' }],
      nightlyResult: makeNightlyResult(),
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('head 不匹配');
    expect(dispatchLog).toBe('');
  });

  it('[M7-P2] dispatches a missing nightly run and turns a waiting timeout into RED', () => {
    const { result, dispatchLog } = runMergeGate({
      nightlyRunsBefore: [],
      nightlyRunsAfter: [{ databaseId: 61, headSha: PR_HEAD, status: 'in_progress', conclusion: null }],
      nightlyResult: makeNightlyResult(),
      timeoutMs: 200,
      pollMs: 40,
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('等待超时');
    expect(result.stdout).not.toContain('GATE GREEN');
    expect(dispatchLog).toContain('workflow run nightly.yml');
    expect(dispatchLog).toContain('--ref wt/test-branch');
  });

  it('[M7-P2] dispatches a missing nightly run and is GREEN once the dispatched run completes fresh', () => {
    const { result, dispatchLog } = runMergeGate({
      nightlyRunsBefore: [],
      nightlyRunsAfter: [{ databaseId: 71, headSha: PR_HEAD, status: 'completed', conclusion: 'success' }],
      nightlyResult: makeNightlyResult(),
      timeoutMs: 5000,
      pollMs: 20,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('nightly source: nightly run 71 artifact nightly-result (dispatched)');
    expect(result.stdout).toContain('GATE GREEN');
    expect(dispatchLog).toContain('workflow run nightly.yml');
    expect(dispatchLog).toContain('--ref wt/test-branch');
  });
});
