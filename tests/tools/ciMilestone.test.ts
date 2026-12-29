import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const V2_GATE_SOURCE_WITH_M8 = [
  'export const MILESTONE_EXTRA_CHECK_IDS: ReadonlyMap<string, readonly string[]> = new Map([',
  "  ['m5.5', Object.freeze([])],",
  "  ['m6', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:browser'])],",
  "  ['m7', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:browser'])],",
  "  ['m8', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:browser'])],",
  ']);',
  '',
].join('\n');

const V2_GATE_SOURCE_WITHOUT_M8 = V2_GATE_SOURCE_WITH_M8.replace(/^ {2}\['m8'.*\n/mu, '');

const V2_GATE_SOURCE_WITH_M8_AND_M9 = V2_GATE_SOURCE_WITH_M8.replace(
  /\n\]\);\n$/u,
  "\n  ['m9', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:m9', 'smoke:browser'])],\n]);\n",
);

const V2_GATE_SOURCE_WITH_M9_AND_M10 = V2_GATE_SOURCE_WITH_M8_AND_M9.replace(
  /\n\]\);\n$/u,
  "\n  ['m10', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:m9', 'smoke:m10', 'smoke:browser'])],\n]);\n",
);

const V2_GATE_SOURCE_WITH_M10_AND_M11 = V2_GATE_SOURCE_WITH_M9_AND_M10.replace(
  /\n\]\);\n$/u,
  "\n  ['m11', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:m9', 'smoke:m10', 'smoke:m11', 'smoke:browser'])],\n]);\n",
);

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function gitIn(repo: string, args: readonly string[]): void {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.error?.message || ''}`);
  }
}

function initRegistrationRepo(source: string | null, subject = 'fixture'): string {
  const repo = makeTempDir('ci-milestone-registration-');
  gitIn(repo, ['init', '-q']);
  gitIn(repo, ['config', 'user.email', 'ci@example.invalid']);
  gitIn(repo, ['config', 'user.name', 'CI Test']);
  writeFileSync(path.join(repo, 'file.txt'), 'x\n', 'utf8');
  if (source !== null) {
    mkdirSync(path.join(repo, 'tools'), { recursive: true });
    writeFileSync(path.join(repo, 'tools/v2-gate.ts'), source, 'utf8');
  }
  gitIn(repo, ['add', '.']);
  gitIn(repo, ['commit', '-q', '-m', subject]);
  if (source !== null) gitIn(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  return repo;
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
    ['M10: unified UI (#15)', 'm10'],
    ['M11: player-facing UI (#31)', 'm11'],
    ['M10: gate maintenance — pre-register m11 (#31)', 'm10'],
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
    const repo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M8);
    const ok = runCli(['--from-pr-title'], { cwd: repo, env: { PR_TITLE: 'M6: modular institutions (#7)' } });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe('m6\n');
    expect(ok.stderr).toBe('');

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

describe('ci-milestone origin/main registration check', () => {
  it('[M8-C12a] rejects a PR-title milestone missing from the origin/main v2-gate table', () => {
    const repo = initRegistrationRepo(V2_GATE_SOURCE_WITHOUT_M8);
    const outputFile = path.join(repo, 'github-output.txt');
    writeFileSync(outputFile, 'existing=1\n', 'utf8');

    const result = runCli(['--from-pr-title'], {
      cwd: repo,
      env: {
        PR_TITLE: 'M8: timeline branches, snapshots, legends and sharing (#13)',
        GITHUB_OUTPUT: outputFile,
      },
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('::error::里程碑 m8 未在 origin/main 登记，gate 无法评估；请先合入预登记 PR');
    expect(readFileSync(outputFile, 'utf8')).toBe('existing=1\n');
  });

  it('[M8-C12a] accepts a registered PR-title milestone and the M7 pre-registration title', () => {
    const repo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M8);

    const m8 = runCli(['--from-pr-title'], { cwd: repo, env: { PR_TITLE: 'M8: timeline (#13)' } });
    expect(m8.status).toBe(0);
    expect(m8.stdout).toBe('m8\n');
    expect(m8.stderr).toBe('');

    const preland = runCli(['--from-pr-title'], {
      cwd: repo,
      env: { PR_TITLE: 'M7: pre-merge register m8 in v2-gate (#14)' },
    });
    expect(preland.status).toBe(0);
    expect(preland.stdout).toBe('m7\n');
    expect(preland.stderr).toBe('');
  });

  it('[M10-C6B] accepts a registered m10 PR-title milestone and rejects it when origin/main lacks m10', () => {
    const registeredRepo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M9_AND_M10);
    const accepted = runCli(['--from-pr-title'], {
      cwd: registeredRepo,
      env: { PR_TITLE: 'M10: unified UI (#15)' },
    });
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toBe('m10\n');
    expect(accepted.stderr).toBe('');

    const missingRepo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M8);
    const rejected = runCli(['--from-pr-title'], {
      cwd: missingRepo,
      env: { PR_TITLE: 'M10: unified UI (#15)' },
    });
    expect(rejected.status).toBe(1);
    expect(rejected.stdout).toBe('');
    expect(rejected.stderr).toContain('::error::里程碑 m10 未在 origin/main 登记');
  });

  it('[M8-MAINT] accepts registered m9 and m10 PR-title milestones when origin/main has their rows', () => {
    const repo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M9_AND_M10);

    const m9 = runCli(['--from-pr-title'], {
      cwd: repo,
      env: { PR_TITLE: 'M9: pre-register m10 in v2-gate (#15)' },
    });
    expect(m9.status).toBe(0);
    expect(m9.stdout).toBe('m9\n');
    expect(m9.stderr).toBe('');

    const m10 = runCli(['--from-pr-title'], {
      cwd: repo,
      env: { PR_TITLE: 'M10: unified stage 1 UI (#23)' },
    });
    expect(m10.status).toBe(0);
    expect(m10.stdout).toBe('m10\n');
    expect(m10.stderr).toBe('');
  });

  it('[M8-MAINT] rejects m9 without an m9 row and m10 without an m10 row on origin/main', () => {
    const onlyM8 = initRegistrationRepo(V2_GATE_SOURCE_WITH_M8);
    const m9Missing = runCli(['--from-pr-title'], {
      cwd: onlyM8,
      env: { PR_TITLE: 'M9: pre-register m10 in v2-gate (#15)' },
    });
    expect(m9Missing.status).toBe(1);
    expect(m9Missing.stdout).toBe('');
    expect(m9Missing.stderr).toContain('::error::里程碑 m9 未在 origin/main 登记，gate 无法评估；请先合入预登记 PR');

    const onlyM9 = initRegistrationRepo(V2_GATE_SOURCE_WITH_M8_AND_M9);
    const m10Missing = runCli(['--from-pr-title'], {
      cwd: onlyM9,
      env: { PR_TITLE: 'M10: unified stage 1 UI (#23)' },
    });
    expect(m10Missing.status).toBe(1);
    expect(m10Missing.stdout).toBe('');
    expect(m10Missing.stderr).toContain('::error::里程碑 m10 未在 origin/main 登记，gate 无法评估；请先合入预登记 PR');
  });

  it('[M11-P0] accepts a registered m11 PR-title milestone and the M10 pre-registration title, and rejects m11 when origin/main lacks the m11 row', () => {
    const registeredRepo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M10_AND_M11);
    const accepted = runCli(['--from-pr-title'], {
      cwd: registeredRepo,
      env: { PR_TITLE: 'M11: player-facing UI (#31)' },
    });
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toBe('m11\n');
    expect(accepted.stderr).toBe('');

    const maintenance = runCli(['--from-pr-title'], {
      cwd: registeredRepo,
      env: { PR_TITLE: 'M10: gate maintenance — pre-register m11 (#31)' },
    });
    expect(maintenance.status).toBe(0);
    expect(maintenance.stdout).toBe('m10\n');
    expect(maintenance.stderr).toBe('');

    const missingRepo = initRegistrationRepo(V2_GATE_SOURCE_WITH_M9_AND_M10);
    const rejected = runCli(['--from-pr-title'], {
      cwd: missingRepo,
      env: { PR_TITLE: 'M11: player-facing UI (#31)' },
    });
    expect(rejected.status).toBe(1);
    expect(rejected.stdout).toBe('');
    expect(rejected.stderr).toContain('::error::里程碑 m11 未在 origin/main 登记，gate 无法评估；请先合入预登记 PR');
  });

  it('[M8-C12a] skips the registration check for --from-git', () => {
    const repo = initRegistrationRepo(null, 'M8: milestone without any registration table');
    const result = runCli(['--from-git'], { cwd: repo });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('m8\n');
    expect(result.stderr).toBe('');
  });

  it('[M8-C12a] only warns when the origin/main v2-gate source cannot be read', () => {
    const repo = initRegistrationRepo(null, 'fixture without an origin remote');
    const result = runCli(['--from-pr-title'], {
      cwd: repo,
      env: { PR_TITLE: 'M8: timeline (#13)' },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('m8\n');
    expect(result.stderr).toContain('::warning::');
    expect(result.stderr).not.toContain('::error::');
  });

  it('[M8-C12a] retries with git fetch --depth=1 origin main when origin/main is not present', () => {
    const source = makeTempDir('ci-milestone-remote-');
    gitIn(source, ['init', '-q', '-b', 'main']);
    gitIn(source, ['config', 'user.email', 'ci@example.invalid']);
    gitIn(source, ['config', 'user.name', 'CI Test']);
    mkdirSync(path.join(source, 'tools'), { recursive: true });
    writeFileSync(path.join(source, 'tools/v2-gate.ts'), V2_GATE_SOURCE_WITH_M8, 'utf8');
    gitIn(source, ['add', '.']);
    gitIn(source, ['commit', '-q', '-m', 'M8: registered on origin main']);

    const repo = initRegistrationRepo(null, 'clone without origin/main ref');
    gitIn(repo, ['remote', 'add', 'origin', `file://${source}`]);

    const result = runCli(['--from-pr-title'], {
      cwd: repo,
      env: { PR_TITLE: 'M8: timeline (#13)' },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('m8\n');
    expect(result.stderr).toBe('');
  });
});
