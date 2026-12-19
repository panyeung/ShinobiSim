import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

import { requiredCheckIds } from '../../tools/v2-gate';

const projectRoot = process.cwd();
const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const cli = path.join(projectRoot, 'tools/merge-gate.mts');
const FAKE_HEAD = 'abc1234';

const FAKE_GH_SCRIPT = `#!/bin/sh
case "$1 $2" in
  "pr view")
    case "$*" in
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
    printf '%s\\n' '[{"databaseId":1,"headSha":"${FAKE_HEAD}","status":"completed","conclusion":"success"}]'
    exit 0
    ;;
  "run download")
    dir=""
    while [ $# -gt 0 ]; do
      if [ "$1" = "--dir" ]; then dir="$2"; shift 2; else shift; fi
    done
    cp "$FAKE_GH_MANIFEST" "$dir/manifest.json"
    exit 0
    ;;
esac
exit 1
`;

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
  mkdirSync(binDir, { recursive: true });
  const ghPath = path.join(binDir, 'gh');
  writeFileSync(ghPath, FAKE_GH_SCRIPT);
  chmodSync(ghPath, 0o755);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return spawnSync(process.execPath, [tsx, cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
      FAKE_GH_MANIFEST: manifestPath,
    },
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('merge-gate CLI target milestone wiring', () => {
  it('[M7-P0] passes the CLI target milestone to the evaluator and rejects unregistered milestones', () => {
    const result = runGate(manifestWith('m8', [passingCheck('docs:check')]), ['m8', '7']);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN');
    expect(result.stdout).toContain('目标 milestone 不受支持: m8');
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
});
