import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  REVERT_BRANCH_PREFIX,
  REVERT_EXEMPTION_LINE,
  REVERT_PAT_ENV,
  checkRevertSecret,
  localFallbackLines,
  missingRevertSecretLines,
  renderRevertPrBody,
  renderRevertPrTitle,
  revertBranchName,
  revertGitArgs,
} from '../../tools/main-revert';

const projectRoot = process.cwd();
const TSX_CLI = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const REVERT_CLI = path.join(projectRoot, 'tools/main-revert.ts');
const workflowPath = new URL('../../.github/workflows/main-revert.yml', import.meta.url);
const workflow = readFileSync(workflowPath, 'utf8');
const lines = workflow.split(/\r?\n/u);

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function lineIndex(pattern: RegExp): number {
  return lines.findIndex((line) => pattern.test(line));
}

function expectLineMatching(pattern: RegExp): number {
  const index = lineIndex(pattern);
  expect(index, `missing workflow line matching ${pattern}`).toBeGreaterThanOrEqual(0);
  return index;
}

function gitResult(cwd: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function gitOk(cwd: string, args: string[]): string {
  const result = gitResult(cwd, args);
  expect(result.status, `git ${args.join(' ')}: ${result.stderr}`).toBe(0);
  return result.stdout.trim();
}

interface RevertFixture {
  repo: string;
  bare: string | null;
  binDir: string;
  logPath: string;
  bodyPath: string;
  baseSha: string;
  mainBeforeMergeSha: string;
  mergeSha: string;
  mergeSubject: string;
}

const FAKE_GH_SCRIPT = `#!/bin/sh
case "$1 $2" in
  "pr list")
    printf '%s\\n' "$FAKE_GH_PR_LIST"
    exit 0
    ;;
  "pr create")
    printf '%s\\n' "$*" >> "$FAKE_GH_PR_CREATE_LOG"
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "--body-file" ]; then cp "$arg" "$FAKE_GH_PR_BODY_OUT"; fi
      prev="$arg"
    done
    printf '%s\\n' "https://github.com/example/repo/pull/99"
    exit 0
    ;;
esac
exit 1
`;

function initRevertRepo(options: { withOrigin?: boolean } = {}): RevertFixture {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'main-revert-repo-'));
  tempDirs.push(repo);
  gitOk(repo, ['init', '-q']);
  gitOk(repo, ['config', 'user.email', 'test@example.invalid']);
  gitOk(repo, ['config', 'user.name', 'Revert Test']);
  gitOk(repo, ['checkout', '-q', '-b', 'main']);
  writeFileSync(path.join(repo, 'a.txt'), 'base\n', 'utf8');
  gitOk(repo, ['add', 'a.txt']);
  gitOk(repo, ['commit', '-q', '-m', 'chore: base']);
  const baseSha = gitOk(repo, ['rev-parse', 'HEAD']);

  gitOk(repo, ['checkout', '-q', '-b', 'feature-x']);
  writeFileSync(path.join(repo, 'b.txt'), 'feature\n', 'utf8');
  gitOk(repo, ['add', 'b.txt']);
  gitOk(repo, ['commit', '-q', '-m', 'feat: add b']);

  gitOk(repo, ['checkout', '-q', 'main']);
  writeFileSync(path.join(repo, 'c.txt'), 'main\n', 'utf8');
  gitOk(repo, ['add', 'c.txt']);
  gitOk(repo, ['commit', '-q', '-m', 'main: add c']);
  const mainBeforeMergeSha = gitOk(repo, ['rev-parse', 'HEAD']);

  const mergeSubject = 'Feature: add b (#1)';
  gitOk(repo, ['merge', '-q', '--no-ff', 'feature-x', '-m', mergeSubject]);
  const mergeSha = gitOk(repo, ['rev-parse', 'HEAD']);

  let bare: string | null = null;
  if (options.withOrigin !== false) {
    bare = mkdtempSync(path.join(os.tmpdir(), 'main-revert-origin-'));
    tempDirs.push(bare);
    gitOk(bare, ['init', '-q', '--bare']);
    gitOk(repo, ['remote', 'add', 'origin', bare]);
    gitOk(repo, ['push', '-q', 'origin', 'main']);
  }

  const binDir = mkdtempSync(path.join(os.tmpdir(), 'main-revert-bin-'));
  tempDirs.push(binDir);
  const ghPath = path.join(binDir, 'gh');
  writeFileSync(ghPath, FAKE_GH_SCRIPT);
  chmodSync(ghPath, 0o755);

  return {
    repo,
    bare,
    binDir,
    logPath: path.join(repo, 'gh-pr-create.log'),
    bodyPath: path.join(repo, 'gh-pr-body.md'),
    baseSha,
    mainBeforeMergeSha,
    mergeSha,
    mergeSubject,
  };
}

function runRevertCli(
  fixture: RevertFixture,
  args: string[],
  options: { env?: Record<string, string | undefined> } = {},
): { status: number | null; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${fixture.binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    FAKE_GH_PR_LIST: '[]',
    FAKE_GH_PR_CREATE_LOG: fixture.logPath,
    FAKE_GH_PR_BODY_OUT: fixture.bodyPath,
    REVERT_PAT: 'test-pat',
    GH_TOKEN: 'test-pat',
    REVERT_TARGET_SHA: undefined,
    REVERT_RUN_URL: undefined,
    ...options.env,
  };
  const result = spawnSync(process.execPath, [TSX_CLI, REVERT_CLI, ...args], { cwd: fixture.repo, encoding: 'utf8', env });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function bareBranches(fixture: RevertFixture): string[] {
  if (fixture.bare === null) return [];
  const result = gitResult(process.cwd(), ['--git-dir', fixture.bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  expect(result.status).toBe(0);
  return result.stdout.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line.length > 0);
}

describe('main-revert workflow contract', () => {
  it('[M7-P3] triggers on failed/timed-out push CI runs on main plus manual dispatch and declares write permissions', () => {
    expect(workflow).toContain('name: Revert failed main CI');
    expectLineMatching(/^\s*workflow_run:\s*$/u);
    expectLineMatching(/^\s*workflows:\s*\['CI'\]\s*$/u);
    expectLineMatching(/^\s*types:\s*\[completed\]\s*$/u);
    expectLineMatching(/^\s*branches:\s*\[main\]\s*$/u);
    expectLineMatching(/^\s*workflow_dispatch:\s*$/u);
    expectLineMatching(/^\s*head_sha:\s*$/u);
    expectLineMatching(/^\s*required:\s*false\s*$/u);
    expectLineMatching(/^\s*permissions:\s*$/u);
    expectLineMatching(/^\s*contents:\s*write\s*$/u);
    expectLineMatching(/^\s*pull-requests:\s*write\s*$/u);
    expect(workflow).toMatch(
      /^\s*if:.*github\.event_name == 'workflow_dispatch'.*github\.event\.workflow_run\.conclusion == 'failure'.*github\.event\.workflow_run\.conclusion == 'timed_out'.*github\.event\.workflow_run\.event == 'push'.*github\.event\.workflow_run\.head_branch == 'main'.*$/mu,
    );
    expectLineMatching(/^\s*runs-on:\s*ubuntu-latest\s*$/u);
    expectLineMatching(/^\s*timeout-minutes:\s*\d+\s*$/u);
  });

  it('[M7-P3] gates on REVERT_PAT before creating the revert PR and fails fast without retries', () => {
    const checkout = expectLineMatching(/^\s*-?\s*uses:\s*actions\/checkout@v4\s*$/u);
    const checkSecret = expectLineMatching(/^\s*run:\s*npx tsx tools\/main-revert\.ts check-secret\s*$/u);
    const setupGit = expectLineMatching(/^\s*run:\s*gh auth setup-git\s*$/u);
    const createRevert = expectLineMatching(/^\s*run:\s*npx tsx tools\/main-revert\.ts run\s*$/u);

    expect(checkout).toBeLessThan(checkSecret);
    expect(checkSecret).toBeLessThan(setupGit);
    expect(setupGit).toBeLessThan(createRevert);

    expectLineMatching(/^\s*ref:\s*main\s*$/u);
    expectLineMatching(/^\s*fetch-depth:\s*0\s*$/u);
    expectLineMatching(/^\s*persist-credentials:\s*false\s*$/u);
    expect(lines.filter((line) => /^\s*REVERT_PAT:\s*\$\{\{\s*secrets\.REVERT_PAT\s*\}\}\s*$/u.test(line)).length).toBeGreaterThanOrEqual(2);
    expect(lines.filter((line) => /^\s*GH_TOKEN:\s*\$\{\{\s*secrets\.REVERT_PAT\s*\}\}\s*$/u.test(line)).length).toBeGreaterThanOrEqual(2);
    expectLineMatching(/^\s*REVERT_TARGET_SHA:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\|\|\s*github\.event\.inputs\.head_sha\s*\}\}\s*$/u);
    expectLineMatching(/^\s*REVERT_RUN_URL:\s*\$\{\{\s*github\.event\.workflow_run\.html_url\s*\}\}\s*$/u);

    expect(workflow).toContain('git config user.name "github-actions[bot]"');
    expect(workflow).toContain('git config user.email "github-actions[bot]@users.noreply.github.com"');
    expect(lineIndex(/^\s*git config user\.name /u)).toBeLessThan(createRevert);

    expect(workflow).not.toContain('continue-on-error');
    expect(workflow).not.toContain('github.token');
  });
});

describe('main-revert pure helpers', () => {
  it('[M7-P3] derives a safe branch name, revert arguments, title and exempt body', () => {
    expect(REVERT_PAT_ENV).toBe('REVERT_PAT');
    expect(REVERT_BRANCH_PREFIX).toBe('revert/main-ci-');
    expect(revertBranchName('ABCDEF1234567890')).toBe('revert/main-ci-abcdef1');
    expect(revertBranchName('')).toBe('revert/main-ci-unknown');
    expect(revertGitArgs('abc1234', true)).toEqual(['revert', '-m', '1', '--no-edit', 'abc1234']);
    expect(revertGitArgs('abc1234', false)).toEqual(['revert', '--no-edit', 'abc1234']);

    const title = renderRevertPrTitle('abc1234567', 'M7: supernatural slice (#12)');
    expect(title).toContain('revert(main):');
    expect(title).toContain('abc1234');
    expect(title).toContain('M7: supernatural slice (#12)');

    const body = renderRevertPrBody({
      sha: 'abc1234567890',
      subject: 'M7: supernatural slice (#12)',
      ciRunUrl: 'https://github.com/example/repo/actions/runs/9',
    });
    expect(body).toContain(REVERT_EXEMPTION_LINE);
    expect(body).toContain('免 architect');
    expect(body).toContain('gate:merge');
    expect(body).toContain('Manager 手工批');
    expect(body).toContain('REVERT_PAT');
    expect(body).toContain('abc1234567890');
    expect(body).toContain('M7: supernatural slice (#12)');
    expect(body).toContain('https://github.com/example/repo/actions/runs/9');
  });

  it('[M7-P3] requires a non-empty REVERT_PAT and otherwise prints explicit local fallback guidance', () => {
    expect(checkRevertSecret({})).toMatchObject({ ok: false });
    expect(checkRevertSecret({ REVERT_PAT: '   ' })).toMatchObject({ ok: false });
    expect(checkRevertSecret({ REVERT_PAT: 'token' })).toEqual({ ok: true, lines: [] });

    const missing = missingRevertSecretLines();
    const missingText = missing.join('\n');
    expect(missingText).toContain('REVERT_PAT');
    expect(missingText).toContain('git revert -m 1 <merge-sha>');
    expect(missingText).toContain('touch ~/.hermes/PAUSE');
    expect(missingText).toContain('TESTING.md');

    const withSha = missingRevertSecretLines('deadbeef1234').join('\n');
    expect(withSha).toContain('git revert -m 1 deadbeef1234');

    const fallback = localFallbackLines('deadbeef1234', 'git push 失败').join('\n');
    expect(fallback).toContain('git push 失败');
    expect(fallback).toContain('git revert -m 1 deadbeef1234');
    expect(fallback).toContain('touch ~/.hermes/PAUSE');
  });

  it('[M7-P3] property: branch names stay safe git refs and bodies always carry the exemption marker', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (raw) => {
        const name = revertBranchName(raw);
        expect(name.startsWith(REVERT_BRANCH_PREFIX)).toBe(true);
        expect(name).toMatch(/^revert\/main-ci-[0-9a-z]{1,7}$/u);
        expect(name).not.toContain('..');
        expect(/\s/u.test(name)).toBe(false);
      }),
      { seed: 20261219, numRuns: 200 },
    );

    const ascii = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 :#()/_-.@'];
    const arbText = fc.array(fc.constantFrom(...ascii), { maxLength: 60 }).map((chars) => chars.join(''));
    fc.assert(
      fc.property(arbText, arbText, arbText, (sha, subject, url) => {
        const body = renderRevertPrBody({ sha, subject, ciRunUrl: url });
        expect(body).toContain(REVERT_EXEMPTION_LINE);
        expect(body).toContain('gate:merge');
        expect(body).toContain('Manager 手工批');
        expect(body).toContain(sha);
      }),
      { seed: 20261219, numRuns: 150 },
    );

    const arbHexSha = fc.array(fc.constantFrom(...'0123456789abcdef'), { minLength: 7, maxLength: 40 }).map((chars) => chars.join(''));
    fc.assert(
      fc.property(arbHexSha, (sha) => {
        const linesOut = missingRevertSecretLines(sha).join('\n');
        expect(linesOut).toContain(`git revert -m 1 ${sha}`);
        expect(linesOut).toContain('touch ~/.hermes/PAUSE');
        expect(linesOut).toContain('REVERT_PAT');
      }),
      { seed: 20261219, numRuns: 150 },
    );
  });
});

describe('main-revert CLI', () => {
  it('[M7-P3] check-secret fails explicitly when REVERT_PAT is absent and succeeds without echoing the token', () => {
    const fixture = initRevertRepo();
    const missing = runRevertCli(fixture, ['check-secret'], { env: { REVERT_PAT: undefined } });
    expect(missing.status).toBe(1);
    const missingText = `${missing.stdout}${missing.stderr}`;
    expect(missingText).toContain('REVERT_PAT');
    expect(missingText).toContain('git revert -m 1 <merge-sha>');
    expect(missingText).toContain('touch ~/.hermes/PAUSE');
    expect(missingText).toContain('TESTING.md');

    const present = runRevertCli(fixture, ['check-secret'], { env: { REVERT_PAT: 'super-secret-token' } });
    expect(present.status).toBe(0);
    expect(present.stdout).toContain('REVERT_PAT present');
    expect(`${present.stdout}${present.stderr}`).not.toContain('super-secret-token');
  });

  it('[M7-P3] run without REVERT_PAT fails explicitly, prints local guidance and never opens a PR', () => {
    const fixture = initRevertRepo();
    const result = runRevertCli(fixture, ['run'], {
      env: { REVERT_PAT: undefined, GH_TOKEN: undefined, REVERT_TARGET_SHA: fixture.mergeSha },
    });
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('REVERT_PAT');
    expect(output).toContain(`git revert -m 1 ${fixture.mergeSha}`);
    expect(output).toContain('touch ~/.hermes/PAUSE');
    expect(output).not.toContain('revert PR created');
    expect(existsSync(fixture.logPath)).toBe(false);
    expect(bareBranches(fixture)).toEqual(['main']);
  });

  it('[M7-P3] run reverts the merge commit, pushes the branch and opens an exempt revert PR', () => {
    const fixture = initRevertRepo();
    const result = runRevertCli(fixture, ['run'], {
      env: {
        REVERT_TARGET_SHA: fixture.mergeSha,
        REVERT_RUN_URL: 'https://github.com/example/repo/actions/runs/777',
      },
    });
    expect(result.status).toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('revert PR created: https://github.com/example/repo/pull/99');

    const branch = `revert/main-ci-${fixture.mergeSha.slice(0, 7)}`;
    expect(bareBranches(fixture)).toContain(branch);
    const revertTree = gitOk(fixture.repo, ['rev-parse', `${branch}^{tree}`]);
    const preMergeTree = gitOk(fixture.repo, ['rev-parse', `${fixture.mainBeforeMergeSha}^{tree}`]);
    expect(revertTree).toBe(preMergeTree);

    const createLog = readFileSync(fixture.logPath, 'utf8');
    expect(createLog).toContain('pr create');
    expect(createLog).toContain('--base main');
    expect(createLog).toContain(`--head ${branch}`);
    expect(createLog).toContain('--body-file');

    const body = readFileSync(fixture.bodyPath, 'utf8');
    expect(body).toContain(REVERT_EXEMPTION_LINE);
    expect(body).toContain(fixture.mergeSha);
    expect(body).toContain(fixture.mergeSubject);
    expect(body).toContain('https://github.com/example/repo/actions/runs/777');
  });

  it('[M7-P3] run reports an existing open revert PR instead of creating a duplicate', () => {
    const fixture = initRevertRepo();
    const result = runRevertCli(fixture, ['run', '--sha', fixture.mergeSha], {
      env: {
        FAKE_GH_PR_LIST: JSON.stringify([{ number: 12, url: 'https://github.com/example/repo/pull/12' }]),
      },
    });
    expect(result.status).toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('已存在 revert PR #12');
    expect(existsSync(fixture.logPath)).toBe(false);
    expect(bareBranches(fixture)).toEqual(['main']);
  });

  it('[M7-P3] run reverts a single-parent commit without -m 1', () => {
    const fixture = initRevertRepo();
    const result = runRevertCli(fixture, ['run', '--sha', fixture.mainBeforeMergeSha, '--run-url', 'https://example.invalid/run/1']);
    expect(result.status).toBe(0);
    const branch = `revert/main-ci-${fixture.mainBeforeMergeSha.slice(0, 7)}`;
    expect(bareBranches(fixture)).toContain(branch);
    const revertTree = gitOk(fixture.repo, ['rev-parse', `${branch}^{tree}`]);
    const baseTree = gitOk(fixture.repo, ['rev-parse', `${fixture.baseSha}^{tree}`]);
    expect(revertTree).toBe(baseTree);
    expect(readFileSync(fixture.bodyPath, 'utf8')).toContain(REVERT_EXEMPTION_LINE);
  });

  it('[M7-P3] run --dry-run prints the plan without changing git or calling gh pr create', () => {
    const fixture = initRevertRepo();
    const before = gitOk(fixture.repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const result = runRevertCli(fixture, [
      'run',
      '--sha',
      fixture.mergeSha,
      '--run-url',
      'https://github.com/example/repo/actions/runs/777',
      '--dry-run',
    ]);
    expect(result.status).toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('[dry-run]');
    expect(output).toContain(`revert/main-ci-${fixture.mergeSha.slice(0, 7)}`);
    expect(output).toContain(`git revert -m 1 --no-edit ${fixture.mergeSha}`);
    expect(output).toContain(REVERT_EXEMPTION_LINE);
    expect(existsSync(fixture.logPath)).toBe(false);
    expect(bareBranches(fixture)).toEqual(['main']);
    expect(gitOk(fixture.repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(before);
    expect(gitOk(fixture.repo, ['status', '--porcelain'])).toBe('');
  });

  it('[M7-P3] run fails with local fallback guidance when the revert branch cannot be pushed', () => {
    const fixture = initRevertRepo({ withOrigin: false });
    const result = runRevertCli(fixture, ['run', '--sha', fixture.mergeSha]);
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain('git push');
    expect(output).toContain(`git revert -m 1 ${fixture.mergeSha}`);
    expect(output).toContain('touch ~/.hermes/PAUSE');
    expect(existsSync(fixture.logPath)).toBe(false);
  });
});
