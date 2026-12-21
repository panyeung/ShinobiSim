import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

// @ts-expect-error The merge-gate CLI is a .mts module exporting pure diff-source helpers.
import { isDiffTooLargeError, prDiffForGate } from '../../tools/merge-gate.mts';
import type { PrDiffResult } from '../../tools/merge-gate.mts';
import { NIGHTLY_REQUIRED_TASKS } from '../../tools/nightly-gate';
import { PROTECTED_APPROVAL_LINES, evaluateGateV2, requiredCheckIds } from '../../tools/v2-gate';
import type { GateV2Input, ManifestCheck } from '../../tools/v2-gate';

const projectRoot = process.cwd();
const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const cli = path.join(projectRoot, 'tools/merge-gate.mts');
const REAL_GIT = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();

const DIFF_TOO_LARGE_STDERR = [
  "could not find pull request diff: HTTP 406: Sorry, the diff exceeded the maximum number of files (300). Consider using 'List pull requests files' API or locally cloning the repository instead. (https://api.github.com/repos/panyeung/ShinobiSim/pulls/8)",
  'PullRequest.diff too_large',
].join('\n');

const FAKE_GH_SCRIPT = `#!/bin/sh
case "$1 $2" in
  "pr view")
    case "$*" in
      *headRefName*) printf '%s\\n' "$FAKE_GH_HEAD_REF"; exit 0 ;;
      *headRefOid*) printf '%s\\n' "$FAKE_GH_HEAD"; exit 0 ;;
      *comments,body*) printf '%s\\n' "$FAKE_GH_REVIEW"; exit 0 ;;
    esac
    ;;
  "pr checks")
    printf '%s\\n' '[{"name":"build","state":"SUCCESS"}]'
    exit 0
    ;;
  "pr diff")
    if [ "$FAKE_GH_DIFF_EXIT" = "0" ]; then
      printf '%s' "$FAKE_GH_DIFF_BODY"
      exit 0
    fi
    printf '%s\\n' "$FAKE_GH_DIFF_STDERR" >&2
    exit "$FAKE_GH_DIFF_EXIT"
    ;;
  "run list")
    case "$*" in
      *--workflow=nightly.yml*) printf '%s\\n' "$FAKE_GH_NIGHTLY_RUNS" ;;
      *) printf '%s\\n' "$FAKE_GH_CI_RUNS" ;;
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
  "repo view")
    printf '%s\\n' "$FAKE_GH_REPO_VIEW"
    exit 0
    ;;
  "api"*)
    case "$*" in
      *git/ref/heads/main*) printf '%s\\n' "$FAKE_GH_MAIN_REF"; exit 0 ;;
    esac
    ;;
esac
exit 1
`;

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

function m55Manifest(head: string): Record<string, unknown> {
  const checks: ManifestCheck[] = requiredCheckIds('m5.5').map((id, index) => ({
    id,
    command: `npm run ${id}`,
    exitCode: 0,
    durationMs: index + 1,
    status: 'pass',
  }));
  return {
    milestone: 'm5.5',
    head,
    dirty: false,
    generatedAt: '2026-12-18T00:00:00.000Z',
    finishedAt: '2026-12-18T00:01:00.000Z',
    node: 'v26.12.1',
    checks,
  };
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
      log: `logs/${id.replace(/[^a-z0-9]+/gu, '-')}.log`,
    })),
  };
}

interface GateRepoOptions {
  readonly prFiles?: Readonly<Record<string, string>>;
  readonly orphanPrBranch?: boolean;
  readonly headRefName?: string;
  readonly otherBranch?: { readonly name: string; readonly files: Readonly<Record<string, string>> };
  readonly remoteMainSha?: string;
  readonly breakRemote?: boolean;
  readonly gitWrapperFailsDiff?: boolean;
  readonly diffStderr?: string;
  readonly diffExit?: number;
  readonly diffBody?: string;
  readonly commentBodies?: readonly string[];
}

interface GateRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: number | null;
  readonly mainSha: string;
  readonly headSha: string;
  readonly baseSha: string | null;
}

function runGate(options: GateRepoOptions = {}): GateRun {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'merge-gate-diff-fallback-'));
  tempDirs.push(baseDir);
  const remoteDir = path.join(baseDir, 'remote.git');
  const cwd = path.join(baseDir, 'work');
  mkdirSync(remoteDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  run('git', ['init', '-q', '--bare'], remoteDir);
  run('git', ['init', '-q'], cwd);
  run('git', ['config', 'user.email', 'test@example.com'], cwd);
  run('git', ['config', 'user.name', 'Test'], cwd);
  writeFixtureFile(cwd, 'tools/v2-gate.ts', 'export const OLD_GATE = true;\n');
  writeFixtureFile(cwd, 'tools/merge-gate.mts', "console.log('OLD_GATE');\n");
  run('git', ['add', '-A'], cwd);
  run('git', ['commit', '-qm', 'pre-v2 tools fixture'], cwd);
  run('git', ['branch', '-M', 'main'], cwd);
  run('git', ['remote', 'add', 'origin', remoteDir], cwd);
  run('git', ['config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main'], cwd);
  const mainSha = run('git', ['rev-parse', 'HEAD'], cwd);
  run('git', ['fetch', '-q', cwd, 'main:refs/heads/main'], remoteDir);
  run('git', ['fetch', '-q', 'origin'], cwd);

  if (options.otherBranch !== undefined) {
    const other = options.otherBranch;
    run('git', ['checkout', '-q', '-b', other.name, 'main'], cwd);
    for (const [relative, content] of Object.entries(other.files)) writeFixtureFile(cwd, relative, content);
    run('git', ['add', '-A'], cwd);
    run('git', ['commit', '-qm', `other branch ${other.name}`], cwd);
    run('git', ['fetch', '-q', cwd, `${other.name}:refs/heads/${other.name}`], remoteDir);
    run('git', ['checkout', '-q', 'main'], cwd);
  }

  if (options.orphanPrBranch === true) run('git', ['checkout', '-q', '--orphan', 'wt/test-branch'], cwd);
  else run('git', ['checkout', '-q', '-b', 'wt/test-branch'], cwd);
  const prFiles = options.prFiles ?? { 'docs/notes.md': '# notes\n' };
  for (const [relative, content] of Object.entries(prFiles)) writeFixtureFile(cwd, relative, content);
  run('git', ['add', '-A'], cwd);
  run('git', ['commit', '-qm', 'pr head fixture'], cwd);
  const headSha = run('git', ['rev-parse', 'HEAD'], cwd);
  run('git', ['fetch', '-q', cwd, 'wt/test-branch:refs/heads/wt/test-branch'], remoteDir);
  const baseSha = options.orphanPrBranch === true
    ? null
    : run('git', ['merge-base', 'origin/main', headSha], cwd);

  if (options.breakRemote === true) {
    run('git', ['remote', 'set-url', 'origin', path.join(baseDir, 'missing-remote')], cwd);
  }

  const binDir = path.join(cwd, 'bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(path.join(binDir, 'gh'), FAKE_GH_SCRIPT);
  chmodSync(path.join(binDir, 'gh'), 0o755);
  if (options.gitWrapperFailsDiff === true) {
    writeFileSync(
      path.join(binDir, 'git'),
      `#!/bin/sh\nif [ "$1" = "diff" ]; then\n  printf '%s\\n' 'simulated git diff failure' >&2\n  exit 1\nfi\nexec ${REAL_GIT} "$@"\n`,
    );
    chmodSync(path.join(binDir, 'git'), 0o755);
  }

  const manifestPath = path.join(cwd, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(m55Manifest(headSha), null, 2)}\n`);
  const nightlyResultPath = path.join(cwd, 'nightly-result.json');
  writeFileSync(nightlyResultPath, `${JSON.stringify(freshNightlyResult(headSha), null, 2)}\n`);

  const env: Record<string, string | undefined> = {
    ...process.env,
    HOME: cwd,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    FAKE_GH_HEAD: headSha,
    FAKE_GH_HEAD_REF: options.headRefName ?? 'wt/test-branch',
    FAKE_GH_REVIEW: JSON.stringify({
      body: '',
      comments: (options.commentBodies ?? PROTECTED_APPROVAL_LINES).map((body) => ({ body })),
    }),
    FAKE_GH_DIFF_STDERR: options.diffStderr ?? DIFF_TOO_LARGE_STDERR,
    FAKE_GH_DIFF_EXIT: String(options.diffExit ?? 1),
    FAKE_GH_DIFF_BODY: options.diffBody ?? '',
    FAKE_GH_MANIFEST: manifestPath,
    FAKE_GH_NIGHTLY_RESULT: nightlyResultPath,
    FAKE_GH_CI_RUNS: JSON.stringify([{ databaseId: 1, headSha, status: 'completed', conclusion: 'success' }]),
    FAKE_GH_NIGHTLY_RUNS: JSON.stringify([{ databaseId: 2, headSha, status: 'completed', conclusion: 'success' }]),
    FAKE_GH_REPO_VIEW: JSON.stringify({ nameWithOwner: 'panyeung/ShinobiSim', defaultBranchRef: { name: 'main' } }),
    FAKE_GH_MAIN_REF: JSON.stringify({ object: { type: 'commit', sha: options.remoteMainSha ?? mainSha } }),
    NIGHTLY_GATE_TIMEOUT_MS: '200',
    NIGHTLY_GATE_POLL_MS: '40',
  };

  const result = spawnSync(process.execPath, [tsx, cli, 'm5.5', '7'], { cwd, encoding: 'utf8', env });
  return {
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    status: result.status,
    mainSha,
    headSha,
    baseSha,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('merge-gate PR diff source fallback (gh pr diff too_large)', () => {
  it('[M7-GATE-DIFF-FALLBACK] falls back to local git diff and stays GATE GREEN on a clean PR diff', () => {
    const gate = runGate();

    expect(gate.status).toBe(0);
    expect(gate.stdout).toContain(
      `PR diff source: local git diff ${gate.baseSha}...${gate.headSha} (gh pr diff too_large fallback)`,
    );
    expect(gate.stdout).toContain('tools/** diff stat: 0 files');
    expect(gate.stdout).not.toContain('tools/** diff stat: unavailable');
    expect(gate.stdout).not.toContain('PR diff 缺失');
    expect(gate.stdout).toContain('GATE GREEN');
  });

  it('[M7-GATE-DIFF-FALLBACK] feeds the fallback diff through protected-path and test-integrity checks', () => {
    const gate = runGate({
      prFiles: {
        'tools/extra-guard.ts': 'export const guard = true;\n',
        'tests/extra.test.ts': "import { it } from 'vitest';\nit.skip('skipped', () => {});\n",
      },
      commentBodies: [PROTECTED_APPROVAL_LINES[0]],
    });

    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain(
      `PR diff source: local git diff ${gate.baseSha}...${gate.headSha} (gh pr diff too_large fallback)`,
    );
    expect(gate.stdout).toContain('GATE NOT GREEN');
    expect(gate.stdout).toContain('保护白名单改动缺少双评论批准');
    expect(gate.stdout).toContain('tools/extra-guard.ts');
    expect(gate.stdout).toContain('测试完整性');
  });

  it('[M7-GATE-DIFF-FALLBACK] does not fall back on non-diff gh failures (auth, 404, network)', () => {
    const failures = [
      'could not find pull request diff: HTTP 401: Bad credentials',
      'could not find pull request diff: HTTP 404: Not Found',
      'Post "https://api.github.com/repos/panyeung/ShinobiSim/pulls/7": dial tcp: lookup api.github.com: no such host',
    ] as const;

    for (const stderr of failures) {
      const gate = runGate({ diffStderr: stderr });
      expect(gate.status).toBe(1);
      expect(gate.stdout).toContain('GATE NOT GREEN');
      expect(gate.stdout).toContain('gh 调用失败: gh pr diff 7');
      expect(gate.stdout).toContain('PR diff 缺失或不是字符串');
      expect(gate.stdout).not.toContain('local git diff');
      expect(gate.stdout).not.toContain('git diff 回退失败');
    }
  });

  it('[M7-GATE-DIFF-FALLBACK] is RED when git fetch origin main fails during fallback', () => {
    const gate = runGate({ breakRemote: true });

    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain('GATE NOT GREEN');
    expect(gate.stdout).toContain('PR diff 缺失或不是字符串');
    expect(gate.stdout).toContain('git diff 回退失败: git fetch origin main');
  });

  it('[M7-GATE-DIFF-FALLBACK] is RED when origin/main differs from the remote main head', () => {
    const gate = runGate({ remoteMainSha: 'f'.repeat(40) });

    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain('GATE NOT GREEN');
    expect(gate.stdout).toContain('PR diff 缺失或不是字符串');
    expect(gate.stdout).toContain('git diff 回退失败: origin/main');
    expect(gate.stdout).toContain('不一致');
  });

  it('[M7-GATE-DIFF-FALLBACK] is RED when the fetched PR branch head differs from the PR head sha', () => {
    const gate = runGate({
      headRefName: 'wt/other-branch',
      otherBranch: { name: 'wt/other-branch', files: { 'docs/other.md': '# other\n' } },
    });

    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain('GATE NOT GREEN');
    expect(gate.stdout).toContain('PR diff 缺失或不是字符串');
    expect(gate.stdout).toContain('git diff 回退失败:');
    expect(gate.stdout).toContain('FETCH_HEAD');
    expect(gate.stdout).toContain('prHead');
  });

  it('[M7-GATE-DIFF-FALLBACK] is RED when git merge-base fails during fallback', () => {
    const gate = runGate({ orphanPrBranch: true });

    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain('GATE NOT GREEN');
    expect(gate.stdout).toContain('PR diff 缺失或不是字符串');
    expect(gate.stdout).toContain('git diff 回退失败: git merge-base origin/main');
  });

  it('[M7-GATE-DIFF-FALLBACK] is RED when git diff exits non-zero during fallback', () => {
    const gate = runGate({ gitWrapperFailsDiff: true });

    expect(gate.status).toBe(1);
    expect(gate.stdout).toContain('GATE NOT GREEN');
    expect(gate.stdout).toContain('PR diff 缺失或不是字符串');
    expect(gate.stdout).toContain('git diff 回退失败: git diff');
    expect(gate.stdout).toContain('simulated git diff failure');
  });
});

const DIFF_TOO_LARGE_MARKERS = [
  'exceeded the maximum number of files',
  'PullRequest.diff too_large',
  'diff too large',
] as const;
const SAFE_NOISE_CHARS = 'XYZ0123456789 -_./:()[]' as const;

function randomCase(text: string, bits: readonly boolean[]): string {
  return [...text]
    .map((char, index) => ((bits[index % bits.length] ?? false) ? char.toUpperCase() : char.toLowerCase()))
    .join('');
}

const arbNoise = fc.array(fc.constantFrom(...SAFE_NOISE_CHARS), { maxLength: 40 }).map((chars) => chars.join(''));
const arbMarkerVariant = fc.tuple(
  fc.constantFrom(...DIFF_TOO_LARGE_MARKERS),
  fc.array(fc.boolean(), { minLength: 1, maxLength: 64 }),
).map(([marker, bits]) => randomCase(marker, bits));

const arbDiffKind = fc.constantFrom('protected', 'unprotected', 'skip');
const arbFragment = fc.integer({ min: 0, max: 9_999 }).map((value) => `case${value}`);
const arbApprovals = fc.boolean();

function makeUnifiedPatch(file: string, line: string, added: boolean): string {
  return [
    `diff --git a/${file} b/${file}`,
    'index 0000000..1111111 100644',
    `--- ${added ? '/dev/null' : `a/${file}`}`,
    `+++ b/${file}`,
    '@@ -1,0 +1,1 @@',
    `+${line}`,
    '',
  ].join('\n');
}

function makeDiffFixture(
  kind: 'protected' | 'unprotected' | 'skip',
  fragment: string,
): { diff: string; path: string } {
  if (kind === 'protected') {
    const file = `tools/${fragment}.ts`;
    return { diff: makeUnifiedPatch(file, 'export const guarded = true;', false), path: file };
  }
  if (kind === 'unprotected') {
    const file = `src/${fragment}.ts`;
    return { diff: makeUnifiedPatch(file, 'export const plain = 1;', false), path: file };
  }
  const file = `tests/${fragment}.test.ts`;
  return { diff: makeUnifiedPatch(file, "it.skip('skipped', () => {});", true), path: file };
}

function gateV2InputFor(prDiff: string | undefined, approvals: boolean): GateV2Input {
  const head = 'abc1234';
  return {
    pause: false,
    milestone: 'm5.5',
    manifest: m55Manifest(head),
    prHead: head,
    prChecks: [{ name: 'build', state: 'SUCCESS' }],
    ciRun: { databaseId: 1, headSha: head, status: 'completed', conclusion: 'success' },
    prDiff,
    prComments: approvals ? PROTECTED_APPROVAL_LINES.map((body) => ({ body })) : [],
    prDescription: '',
    bootstrap: false,
  };
}

describe('merge-gate diff fallback helpers (fast-check)', () => {
  it('[M7-GATE-DIFF-FALLBACK] classifies only diff-too-large gh failures for fallback', () => {
    fc.assert(
      fc.property(arbNoise, arbNoise, arbMarkerVariant, (before, after, marker) => {
        expect(isDiffTooLargeError(before)).toBe(false);
        expect(isDiffTooLargeError(`${before}${marker}${after}`)).toBe(true);
      }),
      { seed: 20261220, numRuns: 200 },
    );

    for (const other of [
      '',
      'could not find pull request diff: HTTP 401: Bad credentials',
      'could not find pull request diff: HTTP 404: Not Found',
      'Get "https://api.github.com/repos/panyeung/ShinobiSim/pulls/8": dial tcp: i/o timeout',
    ]) {
      expect(isDiffTooLargeError(other)).toBe(false);
    }
    expect(isDiffTooLargeError(DIFF_TOO_LARGE_STDERR)).toBe(true);
  });

  it('[M7-GATE-DIFF-FALLBACK] fallback diff wiring yields the same v2 verdict as a gh diff', () => {
    fc.assert(
      fc.property(arbDiffKind, arbFragment, arbApprovals, (kind, fragment, approvals) => {
        const fixture = makeDiffFixture(kind, fragment);
        const ghWired = prDiffForGate({ ok: true, diff: fixture.diff } satisfies PrDiffResult);
        const fallbackWired = prDiffForGate({
          ok: true,
          diff: fixture.diff,
          fallback: { base: 'a'.repeat(40), prHead: 'b'.repeat(40) },
        } satisfies PrDiffResult);

        expect(fallbackWired).toEqual(ghWired);
        expect(fallbackWired.prDiff).toBe(fixture.diff);
        expect(fallbackWired.reason).toBeNull();

        const ghVerdict = evaluateGateV2(gateV2InputFor(ghWired.prDiff, approvals));
        const fallbackVerdict = evaluateGateV2(gateV2InputFor(fallbackWired.prDiff, approvals));
        expect(fallbackVerdict).toEqual(ghVerdict);

        const joined = fallbackVerdict.reasons.join('\n');
        if (kind === 'unprotected') {
          expect(fallbackVerdict).toEqual({ green: true, reasons: [] });
        } else if (kind === 'protected') {
          if (approvals) {
            expect(fallbackVerdict).toEqual({ green: true, reasons: [] });
          } else {
            expect(fallbackVerdict.green).toBe(false);
            expect(joined).toContain('保护白名单改动缺少双评论批准');
            expect(joined).toContain(fixture.path);
          }
        } else {
          expect(fallbackVerdict.green).toBe(false);
          expect(joined).toContain('测试完整性');
        }
      }),
      { seed: 20261220, numRuns: 100 },
    );
  });

  it('[M7-GATE-DIFF-FALLBACK] a failed diff result surfaces its reason without a diff', () => {
    const failed: PrDiffResult = { ok: false, reason: 'boom' };
    expect(prDiffForGate(failed)).toEqual({ prDiff: undefined, reason: 'boom' });
  });
});
