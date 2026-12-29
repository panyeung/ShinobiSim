import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

import { BOOTSTRAP_NOTICE, PROTECTED_APPROVAL_LINES, requiredCheckIds } from '../../tools/v2-gate';
import type { ManifestCheck } from '../../tools/v2-gate';
import { NIGHTLY_REQUIRED_TASKS, nightlyBaseName } from '../../tools/nightly-gate';

const projectRoot = process.cwd();
const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const cli = path.join(projectRoot, 'tools/merge-gate.mts');
const HEAD = 'abc1234';
const ARCHITECT_LINE = PROTECTED_APPROVAL_LINES[0];
const MANAGER_LINE = PROTECTED_APPROVAL_LINES[1];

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
    printf '%s\\n' "$FAKE_GH_PR_CHECKS"
    exit 0
    ;;
  "pr diff")
    cat "$FAKE_GH_DIFF_FILE"
    exit 0
    ;;
  "run list")
    case "$*" in
      *--workflow=nightly.yml*) printf '%s\\n' "$FAKE_GH_NIGHTLY_RUNS" ;;
      *) printf '%s\\n' "$FAKE_GH_RUNS" ;;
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
    printf '%s\\n' "$*" >> "\${FAKE_GH_DISPATCH_LOG:-/dev/null}"
    exit 0
    ;;
esac
exit 1
`;

const tempDirs: string[] = [];

function run(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr || result.error?.message || ''}`);
  }
}

function writeFixtureFile(root: string, relative: string, content: string): void {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function initMainToolsRepo(mainTools: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gate-v2-main-'));
  tempDirs.push(dir);
  run('git', ['init', '-q'], dir);
  run('git', ['config', 'user.email', 'test@example.com'], dir);
  run('git', ['config', 'user.name', 'Test'], dir);
  for (const [relative, content] of Object.entries(mainTools)) writeFixtureFile(dir, relative, content);
  run('git', ['add', 'tools'], dir);
  run('git', ['commit', '-qm', 'fixture main tools'], dir);
  run('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], dir);
  return dir;
}

interface GateFixtureOptions {
  mainTools: Record<string, string>;
  diff?: string;
  comments?: Array<{ body: string }>;
  body?: string;
  manifest?: unknown;
  withoutOriginMain?: boolean;
  nightlyRuns?: unknown[];
  nightlyResult?: unknown;
}

function freshNightlyResult(head: string): Record<string, unknown> {
  return {
    workflow: 'nightly',
    head,
    finishedAt: new Date().toISOString(),
    ok: true,
    missingScripts: [],
    tasks: NIGHTLY_REQUIRED_TASKS.map((id) => ({
      id,
      command: `npm run ${id}`,
      status: 'pass',
      exitCode: 0,
      durationMs: 1,
      log: `logs/${nightlyBaseName(id)}.log`,
    })),
  };
}

function runGate(
  fixture: GateFixtureOptions,
  args: readonly string[] = ['m5.5', '7'],
): ReturnType<typeof spawnSync> {
  const cwd = initMainToolsRepo(fixture.mainTools);
  if (fixture.withoutOriginMain === true) run('git', ['update-ref', '-d', 'refs/remotes/origin/main'], cwd);
  const binDir = path.join(cwd, 'bin');
  mkdirSync(binDir, { recursive: true });
  const ghPath = path.join(binDir, 'gh');
  writeFileSync(ghPath, FAKE_GH_SCRIPT);
  run('chmod', ['+x', ghPath], cwd);
  const manifestPath = path.join(cwd, 'manifest.json');
  const diffPath = path.join(cwd, 'pr.diff');
  const nightlyResultPath = path.join(cwd, 'nightly-result.json');
  writeFileSync(manifestPath, `${JSON.stringify(fixture.manifest ?? m55Manifest(), null, 2)}\n`);
  writeFileSync(diffPath, fixture.diff ?? '');
  writeFileSync(nightlyResultPath, `${JSON.stringify(fixture.nightlyResult ?? freshNightlyResult(HEAD), null, 2)}\n`);
  const runs = [{ databaseId: 1, headSha: HEAD, status: 'completed', conclusion: 'success' }];
  const nightlyRuns = fixture.nightlyRuns ?? [{ databaseId: 2, headSha: HEAD, status: 'completed', conclusion: 'success' }];
  return spawnSync(process.execPath, [tsx, cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
      FAKE_GH_HEAD: HEAD,
      FAKE_GH_HEAD_REF_NAME: 'wt/test-head',
      FAKE_GH_REVIEW: JSON.stringify({ body: fixture.body ?? '', comments: fixture.comments ?? [] }),
      FAKE_GH_PR_CHECKS: JSON.stringify([{ name: 'build', state: 'SUCCESS' }]),
      FAKE_GH_RUNS: JSON.stringify(runs),
      FAKE_GH_NIGHTLY_RUNS: JSON.stringify(nightlyRuns),
      FAKE_GH_DIFF_FILE: diffPath,
      FAKE_GH_MANIFEST: manifestPath,
      FAKE_GH_NIGHTLY_RESULT: nightlyResultPath,
    },
  });
}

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
    head: HEAD,
    dirty: false,
    generatedAt: '2026-12-18T00:00:00.000Z',
    finishedAt: '2026-12-18T00:01:00.000Z',
    node: 'v26.12.1',
    checks,
  };
}

function makePatch(file: string, added: readonly string[]): string {
  return [
    `diff --git a/${file} b/${file}`,
    'index 0000000..1111111 100644',
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,1 +1,${added.length + 1} @@`,
    ' context',
    ...added.map((line) => `+${line}`),
    '',
  ].join('\n');
}

const PRE_V2_TOOLS = {
  'tools/v2-gate.ts': 'export const OLD_GATE = true;\n',
  'tools/merge-gate.mts': "console.log('OLD_GATE');\n",
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('merge-gate CLI v2 trusted tools source', () => {
  it('[M7-P1] bootstrap: main pre-v2 falls back to PR-head tools, prints the notice and forces dual approval', () => {
    const missing = runGate({ mainTools: PRE_V2_TOOLS });
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain(BOOTSTRAP_NOTICE);
    expect(missing.stdout).toContain('tools/** diff stat: 0 files');
    expect(missing.stdout).toContain('GATE NOT GREEN');
    expect(missing.stdout).toContain(ARCHITECT_LINE);
    expect(missing.stdout).toContain(MANAGER_LINE);

    const approved = runGate({
      mainTools: PRE_V2_TOOLS,
      comments: [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }],
    });
    expect(approved.status).toBe(0);
    expect(approved.stdout).toContain(BOOTSTRAP_NOTICE);
    expect(approved.stdout).toContain('GATE GREEN');
  });

  it('[M7-P1] bootstrap: evaluates with PR-head tools and prints the tools/** diff stat', () => {
    const result = runGate({
      mainTools: PRE_V2_TOOLS,
      diff: makePatch('tools/v2-gate.ts', ['// touched by PR']),
      comments: [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }],
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(BOOTSTRAP_NOTICE);
    expect(result.stdout).toContain('tools/** diff stat: 1 files');
    expect(result.stdout).toContain('tools/v2-gate.ts (+1 -0)');
    expect(result.stdout).toContain('GATE GREEN');

    const withSkip = runGate({
      mainTools: PRE_V2_TOOLS,
      diff: makePatch('tests/unit/a.test.ts', ["it.skip('a', () => {});"]),
      comments: [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }],
    });
    expect(withSkip.status).toBe(1);
    expect(withSkip.stdout).toContain(BOOTSTRAP_NOTICE);
    expect(withSkip.stdout).toContain('.skip');
    expect(withSkip.stdout).toContain('GATE NOT GREEN');
  });

  it('[M7-P1-FIX] bootstrap: test-file changes that only mention .skip/.only in strings stay GREEN', () => {
    const result = runGate({
      mainTools: PRE_V2_TOOLS,
      diff: makePatch('tests/unit/a.test.ts', [
        "it('explains .skip and .only', () => { expect('.skip').toBeTruthy(); });",
      ]),
      comments: [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }],
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('GATE GREEN');
    expect(result.stdout).not.toContain('测试完整性');
  });

  it('[M7-P1] main with a v2 contract executes the main tools copy and never falls back to PR-head tools', () => {
    const mainTools = {
      'tools/v2-gate.ts': [
        'export function requiredCheckIds(_milestone: string): readonly string[] { return ["docs:check"]; }',
        'export function fixtureMainVerdict(): string { return "MAIN_V2_EVALUATOR"; }',
        '',
      ].join('\n'),
      'tools/merge-gate.mts': [
        "import { fixtureMainVerdict, requiredCheckIds } from './v2-gate';",
        "console.log('MAIN_GATE_RAN', fixtureMainVerdict(), requiredCheckIds('m7').length, process.argv.slice(2).join(','));",
        "console.log('GATE GREEN');",
        'process.exitCode = 0;',
        '',
      ].join('\n'),
    };
    const result = runGate({ mainTools });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('MAIN_GATE_RAN MAIN_V2_EVALUATOR 1 m5.5,7');
    expect(result.stdout).toContain('GATE GREEN');
    expect(result.stdout).not.toContain(BOOTSTRAP_NOTICE);
  });

  it('[M7-P1] propagates a non-green main tools exit status without bootstrap fallback', () => {
    const mainTools = {
      'tools/v2-gate.ts': 'export function requiredCheckIds(_milestone: string): readonly string[] { return []; }\n',
      'tools/merge-gate.mts': "console.log('MAIN_GATE_EXIT_7');\nprocess.exitCode = 7;\n",
    };
    const result = runGate({ mainTools });
    expect(result.status).toBe(7);
    expect(result.stdout).toContain('MAIN_GATE_EXIT_7');
    expect(result.stdout).not.toContain(BOOTSTRAP_NOTICE);
  });

  it('[M7-P1] fails closed when origin/main tools cannot be fetched', () => {
    const result = runGate({ mainTools: PRE_V2_TOOLS, withoutOriginMain: true });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('origin/main');
    expect(result.stdout).not.toContain('GATE GREEN');
  });

  it('[M8-P1] evaluates an m8 manifest with twelve required checks and names a missing smoke:m8', () => {
    expect(requiredCheckIds('m7')).toHaveLength(11);
    expect(requiredCheckIds('m8')).toHaveLength(12);
    expect(new Set(requiredCheckIds('m8')).size).toBe(12);

    const checks: ManifestCheck[] = requiredCheckIds('m8').map((id, index) => ({
      id,
      command: `npm run ${id}`,
      exitCode: 0,
      durationMs: index + 1,
      status: 'pass',
    }));
    const manifest = {
      milestone: 'm8',
      head: HEAD,
      dirty: false,
      generatedAt: '2026-12-22T00:00:00.000Z',
      finishedAt: '2026-12-22T00:01:00.000Z',
      node: 'v26.12.1',
      checks,
    };
    const approvals = [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }];

    const accepted = runGate({ mainTools: PRE_V2_TOOLS, manifest, comments: approvals }, ['m8', '7']);
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toContain('GATE GREEN');

    const missing = runGate({
      mainTools: PRE_V2_TOOLS,
      manifest: { ...manifest, checks: checks.filter((check) => check.id !== 'smoke:m8') },
      comments: approvals,
    }, ['m8', '7']);
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain('GATE NOT GREEN');
    expect(missing.stdout).toContain('缺少必跑项: smoke:m8');
  });

  it('[M10-C6B] evaluates an m10 manifest with fourteen required checks and names a missing smoke:m10', () => {
    expect(requiredCheckIds('m7')).toHaveLength(11);
    expect(requiredCheckIds('m8')).toHaveLength(12);
    expect(requiredCheckIds('m10')).toHaveLength(14);
    expect(new Set(requiredCheckIds('m10')).size).toBe(14);

    const checks: ManifestCheck[] = requiredCheckIds('m10').map((id, index) => ({
      id,
      command: `npm run ${id}`,
      exitCode: 0,
      durationMs: index + 1,
      status: 'pass',
    }));
    const manifest = {
      milestone: 'm10',
      head: HEAD,
      dirty: false,
      generatedAt: '2026-12-26T00:00:00.000Z',
      finishedAt: '2026-12-26T00:01:00.000Z',
      node: 'v26.12.1',
      checks,
    };
    const approvals = [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }];

    const accepted = runGate({ mainTools: PRE_V2_TOOLS, manifest, comments: approvals }, ['m10', '7']);
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toContain('GATE GREEN');

    const missing = runGate({
      mainTools: PRE_V2_TOOLS,
      manifest: { ...manifest, checks: checks.filter((check) => check.id !== 'smoke:m10') },
      comments: approvals,
    }, ['m10', '7']);
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain('GATE NOT GREEN');
    expect(missing.stdout).toContain('缺少必跑项: smoke:m10');
  });

  it('[M11-P0] evaluates an m11 manifest with fifteen required checks and names a missing smoke:m11', () => {
    expect(requiredCheckIds('m10')).toHaveLength(14);
    expect(requiredCheckIds('m11')).toHaveLength(15);
    expect(new Set(requiredCheckIds('m11')).size).toBe(15);

    const checks: ManifestCheck[] = requiredCheckIds('m11').map((id, index) => ({
      id,
      command: `npm run ${id}`,
      exitCode: 0,
      durationMs: index + 1,
      status: 'pass',
    }));
    const manifest = {
      milestone: 'm11',
      head: HEAD,
      dirty: false,
      generatedAt: '2026-12-28T00:00:00.000Z',
      finishedAt: '2026-12-28T00:01:00.000Z',
      node: 'v26.12.1',
      checks,
    };
    const approvals = [{ body: ARCHITECT_LINE }, { body: MANAGER_LINE }];

    const accepted = runGate({ mainTools: PRE_V2_TOOLS, manifest, comments: approvals }, ['m11', '7']);
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toContain('GATE GREEN');

    const missing = runGate({
      mainTools: PRE_V2_TOOLS,
      manifest: { ...manifest, checks: checks.filter((check) => check.id !== 'smoke:m11') },
      comments: approvals,
    }, ['m11', '7']);
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain('GATE NOT GREEN');
    expect(missing.stdout).toContain('缺少必跑项: smoke:m11');
  });
});
