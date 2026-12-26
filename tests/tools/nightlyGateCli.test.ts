import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

import {
  NIGHTLY_BOOTSTRAP_NOTICE,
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
  'mutation:report:m8': 'tsx tools/mutation-run.mts --out artifacts/m8-mutation --min-killed-rate 0.8 --catalog m8',
  'mutation:report:m9': 'tsx tools/mutation-run.mts --out artifacts/m9-mutation --min-killed-rate 0.8 --catalog m9',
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
    expect(result.stdout).toContain('mutation:report:m8');
    expect(result.stdout).toContain('mutation:report:m9');
  });

  it('[M8-T-29] fails explicitly and prints mutation:report:m8 when only that script is absent', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: {
        'golden:run': ALL_SCRIPTS['golden:run'],
        'mutation:report': ALL_SCRIPTS['mutation:report'],
        'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7'],
        'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9'],
      },
    }, null, 2)}\n`);
    const result = runNightlyCli(cwd, ['verify-scripts']);
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('缺失 nightly 必跑 script');
    expect(output).toContain('mutation:report:m8');
    expect(output).not.toContain('nightly scripts ok');
  });

  it('[M9-T-33] fails explicitly and prints mutation:report:m9 when only that script is absent', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: {
        'golden:run': ALL_SCRIPTS['golden:run'],
        'mutation:report': ALL_SCRIPTS['mutation:report'],
        'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7'],
        'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8'],
      },
    }, null, 2)}\n`);
    const result = runNightlyCli(cwd, ['verify-scripts']);
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('缺失 nightly 必跑 script');
    expect(output).toContain('mutation:report:m9');
    expect(output).not.toContain('nightly scripts ok');
  });

  it('[M7-P2] fails explicitly and prints the missing script list when mutation:report:m7 is absent', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: {
        'golden:run': ALL_SCRIPTS['golden:run'],
        'mutation:report': ALL_SCRIPTS['mutation:report'],
        'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8'],
        'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9'],
      },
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
      scripts: {
        'golden:run': ALL_SCRIPTS['golden:run'],
        'mutation:report': ALL_SCRIPTS['mutation:report'],
        'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8'],
        'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9'],
      },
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

  it('[M8-T-29] exits non-zero and records missingScripts when mutation:report:m8 is not registered', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: {
        'golden:run': ALL_SCRIPTS['golden:run'],
        'mutation:report': ALL_SCRIPTS['mutation:report'],
        'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7'],
        'mutation:report:m9': ALL_SCRIPTS['mutation:report:m9'],
      },
    }, null, 2)}\n`);
    run('git', ['add', 'package.json'], cwd);
    run('git', ['commit', '-qm', 'fixture package'], cwd);
    for (const id of ['golden:run', 'mutation:report', 'mutation:report:m7']) writeStatus(cwd, id, 0, 1);

    const result = runNightlyCli(cwd, ['record', '--out', 'artifacts/nightly']);
    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('mutation:report:m8');
    const written = JSON.parse(readFileSync(path.join(cwd, 'artifacts/nightly', NIGHTLY_RESULT_FILE), 'utf8')) as {
      ok: boolean;
      missingScripts: string[];
      tasks: Array<{ id: string; status: string; exitCode: number | null }>;
    };
    expect(written.ok).toBe(false);
    expect(written.missingScripts).toEqual(['mutation:report:m8']);
    expect(written.tasks.find((task) => task.id === 'mutation:report:m8')).toMatchObject({ status: 'not-run', exitCode: null });
  });

  it('[M9-T-33] exits non-zero and records missingScripts when mutation:report:m9 is not registered', () => {
    const cwd = initRepoSkeleton();
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({
      name: 'fixture',
      scripts: {
        'golden:run': ALL_SCRIPTS['golden:run'],
        'mutation:report': ALL_SCRIPTS['mutation:report'],
        'mutation:report:m7': ALL_SCRIPTS['mutation:report:m7'],
        'mutation:report:m8': ALL_SCRIPTS['mutation:report:m8'],
      },
    }, null, 2)}\n`);
    run('git', ['add', 'package.json'], cwd);
    run('git', ['commit', '-qm', 'fixture package'], cwd);
    for (const id of ['golden:run', 'mutation:report', 'mutation:report:m7', 'mutation:report:m8']) writeStatus(cwd, id, 0, 1);

    const result = runNightlyCli(cwd, ['record', '--out', 'artifacts/nightly']);
    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('mutation:report:m9');
    const written = JSON.parse(readFileSync(path.join(cwd, 'artifacts/nightly', NIGHTLY_RESULT_FILE), 'utf8')) as {
      ok: boolean;
      missingScripts: string[];
      tasks: Array<{ id: string; status: string; exitCode: number | null }>;
    };
    expect(written.ok).toBe(false);
    expect(written.missingScripts).toEqual(['mutation:report:m9']);
    expect(written.tasks.find((task) => task.id === 'mutation:report:m9')).toMatchObject({ status: 'not-run', exitCode: null });
  });

  it('[M7-P2] exits non-zero and records a failing task exit code without pretending it passed', () => {
    const cwd = initRepoSkeleton(ALL_SCRIPTS);
    writeFileSync(path.join(cwd, 'package.json'), `${JSON.stringify({ name: 'fixture', scripts: ALL_SCRIPTS }, null, 2)}\n`);
    run('git', ['add', 'package.json'], cwd);
    run('git', ['commit', '-qm', 'fixture package'], cwd);
    writeStatus(cwd, 'golden:run', 2, 3);
    writeStatus(cwd, 'mutation:report', 0, 1);
    writeStatus(cwd, 'mutation:report:m7', 0, 1);
    writeStatus(cwd, 'mutation:report:m8', 0, 1);
    writeStatus(cwd, 'mutation:report:m9', 0, 1);

    const result = runNightlyCli(cwd, ['record', '--out', 'artifacts/nightly']);
    expect(result.status).toBe(1);
    const written = JSON.parse(readFileSync(path.join(cwd, 'artifacts/nightly', NIGHTLY_RESULT_FILE), 'utf8')) as {
      ok: boolean;
      tasks: Array<{ id: string; status: string; exitCode: number | null; durationMs: number }>;
    };
    expect(written.ok).toBe(false);
    expect(written.tasks.find((task) => task.id === 'golden:run')).toMatchObject({ status: 'fail', exitCode: 2, durationMs: 3000 });
    expect(written.tasks.find((task) => task.id === 'mutation:report')).toMatchObject({ status: 'pass', exitCode: 0 });
    expect(written.tasks.find((task) => task.id === 'mutation:report:m8')).toMatchObject({ status: 'pass', exitCode: 0 });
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
  "repo view")
    if [ -n "$FAKE_GH_REPO_VIEW" ]; then
      printf '%s\\n' "$FAKE_GH_REPO_VIEW"
      exit 0
    fi
    printf '%s\\n' 'gh auth error: not logged in' >&2
    exit 1
    ;;
  "api "*)
    if [ -n "$FAKE_GH_DEFAULT_BRANCH_SHA" ]; then
      printf '{"object":{"sha":"%s","type":"commit"}}\\n' "$FAKE_GH_DEFAULT_BRANCH_SHA"
      exit 0
    fi
    exit 1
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
        if [ -n "$FAKE_GH_NIGHTLY_LIST_FAIL" ]; then
          printf '%s\\n' "$FAKE_GH_NIGHTLY_LIST_STDERR" >&2
          exit "\${FAKE_GH_NIGHTLY_LIST_EXIT:-1}"
        fi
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
    printf '%s\\n' "$name" >> "\${FAKE_GH_DOWNLOAD_LOG:-/dev/null}"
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

function m55Manifest(headSha = PR_HEAD, omittedIds: readonly string[] = []): Record<string, unknown> {
  const ids = ['docs:check', 'typecheck', 'lint', 'test', 'build', 'smoke:headless', 'smoke:m4']
    .filter((id) => !omittedIds.includes(id));
  const checks: ManifestCheck[] = ids.map((id, index) => ({
    id,
    command: `npm run ${id}`,
    exitCode: 0,
    durationMs: index + 1,
    status: 'pass',
  }));
  return {
    milestone: 'm5.5',
    head: headSha,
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
  mainFiles?: Readonly<Record<string, string>>;
  prHeadFiles?: Readonly<Record<string, string>>;
  prHeadSha?: string;
  prDiff?: string;
  nightlyListFail?: { stderr: string; exitCode?: number } | null;
  repoView?: string;
  defaultBranchSha?: string | null;
  omitRequiredChecks?: readonly string[];
  pause?: boolean;
  mainToolsEnv?: boolean;
}

function resolveFixtureValue<T>(value: T | ((mainSha: string) => T), mainSha: string): T {
  return typeof value === 'function' ? (value as (sha: string) => T)(mainSha) : value;
}

function runMergeGate(fixture: MergeGateFixture): {
  result: ReturnType<typeof spawnSync>;
  dispatchLog: string;
  downloadLog: string;
  mainSha: string;
  headSha: string;
} {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'nightly-merge-gate-'));
  tempDirs.push(cwd);
  run('git', ['init', '-q'], cwd);
  run('git', ['config', 'user.email', 'test@example.com'], cwd);
  run('git', ['config', 'user.name', 'Test'], cwd);
  for (const [relative, content] of Object.entries({ ...PRE_V2_TOOLS, ...(fixture.mainFiles ?? {}) })) {
    writeFixtureFile(cwd, relative, content);
  }
  run('git', ['add', '-A'], cwd);
  run('git', ['commit', '-qm', 'fixture main tools'], cwd);
  run('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], cwd);
  const mainSha = run('git', ['rev-parse', 'HEAD'], cwd);

  let headSha = PR_HEAD;
  if (fixture.prHeadFiles !== undefined || fixture.prHeadSha !== undefined) {
    for (const [relative, content] of Object.entries(fixture.prHeadFiles ?? {})) {
      writeFixtureFile(cwd, relative, content);
    }
    if (fixture.prHeadFiles !== undefined && Object.keys(fixture.prHeadFiles).length > 0) {
      run('git', ['add', '-A'], cwd);
      run('git', ['commit', '--allow-empty', '-qm', 'fixture pr head'], cwd);
    }
    headSha = fixture.prHeadSha ?? run('git', ['rev-parse', 'HEAD'], cwd);
  }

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
  const downloadLogPath = path.join(cwd, 'download.log');
  if (fixture.pause === true) {
    mkdirSync(path.join(cwd, '.hermes'), { recursive: true });
    writeFileSync(path.join(cwd, '.hermes', 'PAUSE'), '');
  }
  writeFileSync(manifestPath, `${JSON.stringify(m55Manifest(headSha, fixture.omitRequiredChecks ?? []), null, 2)}\n`);
  writeFileSync(diffPath, fixture.prDiff ?? '');
  const nightlyResult = resolveFixtureValue(fixture.nightlyResult, mainSha);
  const nightlyRunsBefore = resolveFixtureValue(fixture.nightlyRunsBefore, mainSha);
  const nightlyRunsAfter = fixture.nightlyRunsAfter === undefined
    ? nightlyRunsBefore
    : resolveFixtureValue(fixture.nightlyRunsAfter, mainSha);
  writeFileSync(nightlyResultPath, `${JSON.stringify(nightlyResult, null, 2)}\n`);

  const repoView = fixture.repoView
    ?? JSON.stringify({ nameWithOwner: 'panyeung/ShinobiSim', defaultBranchRef: { name: 'main' } });
  const defaultBranchSha = fixture.defaultBranchSha === null
    ? undefined
    : (fixture.defaultBranchSha ?? mainSha);

  const env: Record<string, string | undefined> = {
    ...process.env,
    ...(fixture.pause === true ? { HOME: cwd } : {}),
    ...(fixture.mainToolsEnv === true ? { GATE_MERGE_MAIN_TOOLS: '1' } : {}),
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    FAKE_GH_HEAD: headSha,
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
    FAKE_GH_DOWNLOAD_LOG: downloadLogPath,
    FAKE_GH_REPO_VIEW: repoView,
    FAKE_GH_DEFAULT_BRANCH_SHA: defaultBranchSha,
    FAKE_GH_NIGHTLY_LIST_FAIL: fixture.nightlyListFail ? '1' : undefined,
    FAKE_GH_NIGHTLY_LIST_STDERR: fixture.nightlyListFail?.stderr,
    FAKE_GH_NIGHTLY_LIST_EXIT: fixture.nightlyListFail?.exitCode === undefined
      ? undefined
      : String(fixture.nightlyListFail.exitCode),
    NIGHTLY_GATE_TIMEOUT_MS: fixture.timeoutMs === undefined ? undefined : String(fixture.timeoutMs),
    NIGHTLY_GATE_POLL_MS: fixture.pollMs === undefined ? undefined : String(fixture.pollMs),
  };
  const result = spawnSync(process.execPath, [tsx, mergeGateCli, 'm5.5', '7'], { cwd, encoding: 'utf8', env });
  const dispatchLog = existsSync(dispatchLogPath) ? readFileSync(dispatchLogPath, 'utf8') : '';
  const downloadLog = existsSync(downloadLogPath) ? readFileSync(downloadLogPath, 'utf8') : '';
  return { result, dispatchLog, downloadLog, mainSha, headSha };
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

const REAL_NIGHTLY_404 = 'HTTP 404: workflow nightly.yml not found on the default branch (https://api.github.com/repos/panyeung/ShinobiSim/actions/workflows/nightly.yml)';
const NIGHTLY_FILE = '.github/workflows/nightly.yml';
const NIGHTLY_FILE_CONTENT = 'name: nightly\non: workflow_dispatch\n';
const NIGHTLY_ADDED_DIFF = `diff --git a/.github/workflows/nightly.yml b/.github/workflows/nightly.yml
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/.github/workflows/nightly.yml
@@ -0,0 +1,2 @@
+name: nightly
+on: workflow_dispatch
`;
const NIGHTLY_RENAMED_DIFF = `diff --git a/.github/workflows/nightly-old.yml b/.github/workflows/nightly.yml
similarity index 100%
rename from .github/workflows/nightly-old.yml
rename to .github/workflows/nightly.yml
`;
const NIGHTLY_DELETED_DIFF = `diff --git a/.github/workflows/nightly.yml b/.github/workflows/nightly.yml
deleted file mode 100644
index 1111111..0000000
--- a/.github/workflows/nightly.yml
+++ /dev/null
@@ -1,2 +0,0 @@
-name: nightly
-on: workflow_dispatch
`;

function firstIntroductionFixture(
  overrides: Partial<MergeGateFixture> = {},
): MergeGateFixture {
  return {
    nightlyRunsBefore: [],
    nightlyResult: makeNightlyResult(),
    prHeadFiles: { [NIGHTLY_FILE]: NIGHTLY_FILE_CONTENT },
    prDiff: NIGHTLY_ADDED_DIFF,
    nightlyListFail: { stderr: REAL_NIGHTLY_404 },
    ...overrides,
  };
}

describe('merge-gate nightly bootstrap first-introduction N/A', () => {
  it('[M7-NIGHTLY-BOOTSTRAP] prints the NOT_APPLICABLE notice and audit line and exits 0 when every condition holds', () => {
    const { result, dispatchLog, downloadLog, mainSha, headSha } = runMergeGate(firstIntroductionFixture());

    expect(result.status).toBe(0);
    const lines = String(result.stdout).split('\n');
    expect(lines).toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(lines).toContain(
      `bootstrap: nightly audit: repo=panyeung/ShinobiSim default_branch=main main_sha=${mainSha} pr_head_sha=${headSha}`,
    );
    expect(result.stdout).toContain('GATE GREEN');
    expect(result.stdout).not.toContain('nightly source:');
    expect(result.stdout).not.toContain('GATE NOT GREEN');
    expect(dispatchLog).toBe('');
    expect(downloadLog).not.toContain('nightly-result');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] keeps the notice on a RED gate and never turns a PAUSE or missing required check green', () => {
    const paused = runMergeGate(firstIntroductionFixture({ pause: true }));
    expect(paused.result.status).toBe(1);
    expect(paused.result.stdout).toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(paused.result.stdout).toContain('bootstrap: nightly audit: repo=panyeung/ShinobiSim default_branch=main');
    expect(paused.result.stdout).toContain('PAUSE');
    expect(paused.result.stdout).toContain('GATE NOT GREEN');
    expect(paused.result.stdout).not.toContain('GATE GREEN');
    expect(paused.dispatchLog).toBe('');

    const missingCheck = runMergeGate(firstIntroductionFixture({ omitRequiredChecks: ['test'] }));
    expect(missingCheck.result.status).toBe(1);
    expect(missingCheck.result.stdout).toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(missingCheck.result.stdout).toContain('缺少必跑项');
    expect(missingCheck.result.stdout).toContain('test');
    expect(missingCheck.result.stdout).toContain('GATE NOT GREEN');
    expect(missingCheck.result.stdout).not.toContain('GATE GREEN');
    expect(missingCheck.dispatchLog).toBe('');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED when origin/main is stale relative to the default branch head', () => {
    const { result, dispatchLog } = runMergeGate(firstIntroductionFixture({
      defaultBranchSha: 'ffffffffffffffffffffffffffffffffffffffff',
    }));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('origin/main');
    expect(result.stdout).toContain('请更新 origin/main ref 后重跑');
    expect(result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(result.stdout).not.toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED for any non-exact gh failure even on a complete first-introduction PR', () => {
    const failures: Array<{ name: string; stderr: string; exitCode?: number }> = [
      { name: 'generic 404', stderr: 'HTTP 404: Not Found' },
      { name: '401', stderr: 'HTTP 401: Bad credentials' },
      { name: '403', stderr: 'HTTP 403: API rate limit exceeded' },
      { name: '429', stderr: 'HTTP 429: Too Many Requests' },
      { name: '500', stderr: 'HTTP 500: Internal Server Error' },
      { name: 'wrong repo', stderr: REAL_NIGHTLY_404.replace('panyeung/ShinobiSim', 'other/Repo') },
      { name: 'wrong workflow', stderr: REAL_NIGHTLY_404.replaceAll('nightly.yml', 'ci.yml') },
      { name: 'near phrase', stderr: REAL_NIGHTLY_404.replace('on the default branch', 'on default branch') },
      { name: 'empty stderr', stderr: '' },
      { name: 'exit status 2', stderr: REAL_NIGHTLY_404, exitCode: 2 },
      { name: 'exit status 0', stderr: REAL_NIGHTLY_404, exitCode: 0 },
    ];
    for (const failure of failures) {
      const { result, dispatchLog, downloadLog } = runMergeGate(firstIntroductionFixture({
        nightlyListFail: { stderr: failure.stderr, exitCode: failure.exitCode },
      }));
      expect(result.status, failure.name).toBe(1);
      expect(result.stdout, failure.name).toContain('GATE NOT GREEN');
      expect(result.stdout, failure.name).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
      expect(result.stdout, failure.name).not.toContain('GATE GREEN');
      expect(dispatchLog, failure.name).toBe('');
      expect(downloadLog, failure.name).not.toContain('nightly-result');
    }
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED when the workflow already exists on origin/main', () => {
    const { result, dispatchLog } = runMergeGate(firstIntroductionFixture({
      mainFiles: { [NIGHTLY_FILE]: NIGHTLY_FILE_CONTENT },
    }));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('已存在');
    expect(result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(result.stdout).not.toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED when the PR diff renames or deletes the workflow instead of adding it', () => {
    const renamed = runMergeGate(firstIntroductionFixture({ prDiff: NIGHTLY_RENAMED_DIFF }));
    expect(renamed.result.status).toBe(1);
    expect(renamed.result.stdout).toContain('GATE NOT GREEN');
    expect(renamed.result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(renamed.dispatchLog).toBe('');

    const deleted = runMergeGate(firstIntroductionFixture({ prDiff: NIGHTLY_DELETED_DIFF }));
    expect(deleted.result.status).toBe(1);
    expect(deleted.result.stdout).toContain('GATE NOT GREEN');
    expect(deleted.result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(deleted.dispatchLog).toBe('');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED when the PR head object is missing locally or the path is not a blob', () => {
    const missingObject = runMergeGate(firstIntroductionFixture({
      prHeadSha: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    }));
    expect(missingObject.result.status).toBe(1);
    expect(missingObject.result.stdout).toContain('GATE NOT GREEN');
    expect(missingObject.result.stdout).toContain('PR head');
    expect(missingObject.result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(missingObject.dispatchLog).toBe('');

    const notABlob = runMergeGate(firstIntroductionFixture({
      prHeadFiles: { 'tools/other.ts': 'export const OTHER = true;\n' },
    }));
    expect(notABlob.result.status).toBe(1);
    expect(notABlob.result.stdout).toContain('GATE NOT GREEN');
    expect(notABlob.result.stdout).toContain('blob');
    expect(notABlob.result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(notABlob.dispatchLog).toBe('');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED when the pre-v2 tools bootstrap is not active (GATE_MERGE_MAIN_TOOLS=1 path)', () => {
    const { result, dispatchLog } = runMergeGate(firstIntroductionFixture({ mainToolsEnv: true }));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('gh run list --workflow=nightly.yml');
    expect(result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(result.stdout).not.toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });

  it('[M7-NIGHTLY-BOOTSTRAP] is RED when the repository/default-branch query fails', () => {
    const { result, dispatchLog } = runMergeGate(firstIntroductionFixture({ repoView: '' }));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('默认分支查询失败');
    expect(result.stdout).not.toContain(NIGHTLY_BOOTSTRAP_NOTICE);
    expect(result.stdout).not.toContain('GATE GREEN');
    expect(dispatchLog).toBe('');
  });
});
