import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { resolveMilestoneFromSubject } from '../../tools/v2-gate';

const projectRoot = process.cwd();
const TSX_CLI = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const CLI = path.join(projectRoot, 'tools/ci-milestone.mts');
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runCli(
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined> } = {},
): { status: number | null; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.PR_TITLE;
  delete env.GITHUB_OUTPUT;
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(process.execPath, [TSX_CLI, CLI, ...args], {
    cwd: options.cwd ?? projectRoot,
    encoding: 'utf8',
    env,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe('resolveMilestoneFromSubject', () => {
  it.each([
    ['M6: modular institutions, village founding, nations, war, research & economy', 'm6'],
    ['M6: modular (#7)', 'm6'],
    ['M5.5 v2 mechanical layer', 'm5.5'],
    ['M7', 'm7'],
    ['M8: timeline branches, snapshots, legends and sharing (#13)', 'm8'],
    ['2026-M6 integration', 'm6'],
    ['m6', null],
    ['M6abc', null],
    ['M6.5.1', null],
    ['preM6', null],
    ['', null],
    ['chore: nothing', null],
    ['M7 then M6', 'm7'],
  ])('resolves %j to %j', (subject, expected) => {
    expect(resolveMilestoneFromSubject(subject)).toBe(expected);
  });

  it('[M6-CI-MANIFEST] never matches subjects without an uppercase M token', () => {
    const alphabet = [...'abcdefghijklmnopqrstuvwxyz0123456789 .:-_()#/'];
    const arbNoMSubject = fc.array(fc.constantFrom(...alphabet), { maxLength: 40 }).map((chars) => chars.join(''));
    fc.assert(
      fc.property(arbNoMSubject, (subject) => {
        expect(resolveMilestoneFromSubject(subject)).toBeNull();
      }),
      { seed: 20261217, numRuns: 200 },
    );
  });

  it('[M6-CI-MANIFEST] resolves a valid M<major> or M<major>.<minor> token regardless of surrounding text', () => {
    const alphabet = [...'abcdefghijklmnopqrstuvwxyz0123456789 .:-_()#/'];
    const arbPrefix = fc.array(fc.constantFrom(...alphabet), { maxLength: 30 }).map((chars) => chars.join(''));
    const arbMajor = fc.integer({ min: 0, max: 9999 }).map(String);
    const arbMinor = fc.integer({ min: 0, max: 999 }).map(String);
    fc.assert(
      fc.property(arbPrefix, arbMajor, (prefix, major) => {
        expect(resolveMilestoneFromSubject(`${prefix} M${major} tail`)).toBe(`m${major}`);
      }),
      { seed: 20261217, numRuns: 200 },
    );
    fc.assert(
      fc.property(arbPrefix, arbMajor, arbMinor, (prefix, major, minor) => {
        expect(resolveMilestoneFromSubject(`${prefix} M${major}.${minor} tail`)).toBe(`m${major}.${minor}`);
      }),
      { seed: 20261217, numRuns: 200 },
    );
  });

  it('[M6-CI-MANIFEST] returns the first matching token when several appear', () => {
    const arbMajor = fc.integer({ min: 0, max: 9999 }).map(String);
    fc.assert(
      fc.property(arbMajor, arbMajor, (first, second) => {
        expect(resolveMilestoneFromSubject(`M${first} and M${second}`)).toBe(`m${first}`);
      }),
      { seed: 20261217, numRuns: 100 },
    );
  });
});

describe('ci-milestone CLI', () => {
  it('[M6-CI-MANIFEST] prints the resolved milestone for --subject and exits 0', () => {
    const result = runCli(['--subject', 'M6: x']);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('m6\n');
    expect(result.stderr).toBe('');
  });

  it('[M6-CI-MANIFEST] fails with a GitHub error annotation when no milestone matches', () => {
    const result = runCli(['--subject', 'nope']);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('::error::');
    expect(result.stderr).toContain('nope');
  });

  it('[M6-CI-MANIFEST] reads the PR title from the PR_TITLE env var with --from-pr-title', () => {
    const ok = runCli(['--from-pr-title'], { env: { PR_TITLE: 'M6: modular institutions (#7)' } });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe('m6\n');

    const missing = runCli(['--from-pr-title'], { env: { PR_TITLE: undefined } });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('::error::');

    const empty = runCli(['--from-pr-title'], { env: { PR_TITLE: '' } });
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain('::error::');
  });

  it('[M6-CI-MANIFEST] appends milestone=<m> to GITHUB_OUTPUT when set', () => {
    const dir = makeTempDir('ci-milestone-output-');
    const outputFile = path.join(dir, 'github-output.txt');
    writeFileSync(outputFile, 'existing=1\n', 'utf8');
    const result = runCli(['--subject', 'M6: x'], { env: { GITHUB_OUTPUT: outputFile } });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('m6\n');
    expect(readFileSync(outputFile, 'utf8')).toBe('existing=1\nmilestone=m6\n');
  });

  it('[M6-CI-MANIFEST] resolves the latest commit subject with --from-git without a shell', () => {
    const repo = makeTempDir('ci-milestone-git-');
    const git = (args: string[]): void => {
      const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      expect(result.status).toBe(0);
    };
    git(['init', '-q']);
    git(['config', 'user.email', 'ci@example.invalid']);
    git(['config', 'user.name', 'CI Test']);
    writeFileSync(path.join(repo, 'file.txt'), 'x\n', 'utf8');
    git(['add', 'file.txt']);
    git(['commit', '-q', '-m', 'M5.5: mechanical layer (#9); $HOME && echo injected']);
    const result = runCli(['--from-git'], { cwd: repo });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('m5.5\n');
  });

  it('[M6-CI-MANIFEST] rejects missing selectors with usage exit 2', () => {
    const result = runCli([]);
    expect(result.status).toBe(2);
  });
});
