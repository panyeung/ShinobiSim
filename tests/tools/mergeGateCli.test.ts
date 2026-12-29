import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

import { requiredCheckIds } from '../../tools/v2-gate';
import { NIGHTLY_REQUIRED_TASKS, nightlyBaseName } from '../../tools/nightly-gate';

const projectRoot = process.cwd();
const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const cli = path.join(projectRoot, 'tools/merge-gate.mts');
const FAKE_HEAD = 'abc1234';

const FAKE_GH_SCRIPT = `#!/bin/sh
case "$1 $2" in
  "pr view")
    case "$*" in
      *headRefName*) printf '%s\\n' 'wt/test-head'; exit 0 ;;
      *headRefOid*) printf '%s\\n' '${FAKE_HEAD}'; exit 0 ;;
      *comments,body*) printf '%s\\n' '{"body":"","comments":[]}'; exit 0 ;;
    esac
    ;;
  "pr checks")
    printf '%s\\n' '[{"name":"build","state":"SUCCESS"}]'
    exit 0
    ;;
  "pr diff")
    exit 0
    ;;
  "run list")
    case "$*" in
      *--workflow=nightly.yml*)
        printf '%s\\n' '[{"databaseId":2,"headSha":"${FAKE_HEAD}","status":"completed","conclusion":"success"}]'
        ;;
      *)
        printf '%s\\n' '[{"databaseId":1,"headSha":"${FAKE_HEAD}","status":"completed","conclusion":"success"}]'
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
    printf '%s\\n' "$*" >> "\${FAKE_GH_DISPATCH_LOG:-/dev/null}"
    exit 0
    ;;
esac
exit 1
`;

function freshNightlyResult(): Record<string, unknown> {
  return {
    workflow: 'nightly',
    head: FAKE_HEAD,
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

const tempDirs: string[] = [];

function manifestWith(milestone: string, checks: unknown[]): Record<string, unknown> {
  return {
    milestone,
    head: FAKE_HEAD,
    dirty: false,
    generatedAt: '2026-12-18T00:00:00.000Z',
    finishedAt: '2026-12-18T00:01:00.000Z',
    node: 'v26.12.1',
    checks,
  };
}

function passingCheck(id: string): Record<string, unknown> {
  return { id, command: `npm run ${id}`, exitCode: 0, durationMs: 1, status: 'pass' };
}

function makePreV2Repo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'merge-gate-cli-'));
  tempDirs.push(root);
  mkdirSync(path.join(root, 'tools'), { recursive: true });
  writeFileSync(path.join(root, 'tools/v2-gate.ts'), 'export const OLD_GATE = true;\n');
  writeFileSync(path.join(root, 'tools/merge-gate.mts'), "console.log('OLD_GATE');\n");
  for (const args of [
    ['init', '-q'],
    ['config', 'user.email', 'test@example.com'],
    ['config', 'user.name', 'Test'],
    ['add', 'tools'],
    ['commit', '-qm', 'pre-v2 tools fixture'],
    ['update-ref', 'refs/remotes/origin/main', 'HEAD'],
  ] as const) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(`git ${args.join(' ')} failed`);
  }
  return root;
}

function runGate(manifest: unknown, args: readonly string[]): ReturnType<typeof spawnSync> {
  const root = makePreV2Repo();
  const binDir = path.join(root, 'bin');
  const manifestPath = path.join(root, 'manifest.json');
  const nightlyResultPath = path.join(root, 'nightly-result.json');
  mkdirSync(binDir, { recursive: true });
  const ghPath = path.join(binDir, 'gh');
  writeFileSync(ghPath, FAKE_GH_SCRIPT);
  chmodSync(ghPath, 0o755);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(nightlyResultPath, `${JSON.stringify(freshNightlyResult(), null, 2)}\n`);
  return spawnSync(process.execPath, [tsx, cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
      FAKE_GH_MANIFEST: manifestPath,
      FAKE_GH_NIGHTLY_RESULT: nightlyResultPath,
    },
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('merge-gate CLI target milestone wiring', () => {
  it('[M7-P0] passes the CLI target milestone to the evaluator and rejects unregistered milestones', () => {
    const result = runGate(manifestWith('m12', [passingCheck('docs:check')]), ['m12', '7']);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('目标 milestone 不受支持: m12');
    expect(result.stdout).toContain('- 请先把 requiredCheckIds 里程碑登记经预登记 PR 合入 origin/main（见 TESTING.md）');
  });

  it('[M7-P0] rejects an m6 manifest that omits required checks through the CLI', () => {
    const result = runGate(manifestWith('m6', [passingCheck('docs:check')]), ['m6', '7']);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('缺少必跑项');
    expect(result.stdout).toContain('smoke:m6');
    expect(result.stdout).toContain('smoke:browser');
  });

  it('[M7-P0] rejects a manifest whose milestone differs from the CLI target', () => {
    const checks = requiredCheckIds('m6').map((id, index) => ({
      id,
      command: `npm run ${id}`,
      exitCode: 0,
      durationMs: index,
      status: 'pass',
    }));
    const result = runGate(manifestWith('m6', checks), ['m5.5', '7']);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('manifest.milestone (m6) 与目标 milestone (m5.5) 不一致');
  });

  it('[M10-C6B] rejects an m10 manifest missing smoke:m10 through the CLI', () => {
    const checks = requiredCheckIds('m10')
      .filter((id) => id !== 'smoke:m10')
      .map((id) => passingCheck(id));
    const result = runGate(manifestWith('m10', checks), ['m10', '7']);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('缺少必跑项: smoke:m10');
  });

  it('[M11-P0] rejects an m11 manifest missing smoke:m11 through the CLI', () => {
    const checks = requiredCheckIds('m11')
      .filter((id) => id !== 'smoke:m11')
      .map((id) => passingCheck(id));
    const result = runGate(manifestWith('m11', checks), ['m11', '7']);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('缺少必跑项: smoke:m11');
  });
});
