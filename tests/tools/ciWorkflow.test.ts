import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { planManifestChecks, resolveMilestoneFromSubject } from '../../tools/v2-gate';

const projectRoot = process.cwd();
const TSX_CLI = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const CI_MILESTONE_CLI = path.join(projectRoot, 'tools/ci-milestone.mts');
const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const lines = workflow.split(/\r?\n/u);
const MILESTONE_EXPR = 'steps.pr_milestone.outputs.milestone || steps.main_milestone.outputs.milestone';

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

function stepBlock(start: number): string[] {
  const end = lines.findIndex((line, index) => index > start && /^\s*-\s+name:/u.test(line));
  return lines.slice(start, end === -1 ? lines.length : end);
}

function makeRepoWithSubject(subject: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ci-milestone-git-'));
  tempDirs.push(dir);
  const git = (args: string[]): void => {
    const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    expect(result.status, `${args.join(' ')}: ${result.stderr}`).toBe(0);
  };
  git(['init', '-q']);
  git(['config', 'user.email', 'ci@example.invalid']);
  git(['config', 'user.name', 'CI Test']);
  writeFileSync(path.join(dir, 'file.txt'), 'x\n', 'utf8');
  git(['add', 'file.txt']);
  git(['commit', '-q', '-m', subject]);
  return dir;
}

function runMilestoneCli(args: string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.PR_TITLE;
  delete env.GITHUB_OUTPUT;
  const result = spawnSync(process.execPath, [TSX_CLI, CI_MILESTONE_CLI, ...args], { cwd, encoding: 'utf8', env });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe('CI workflow evidence manifest contract', () => {
  it('[M6-CI-MANIFEST] checks out the explicit PR head and keeps job identity, permissions and timeout', () => {
    expect(workflow).toContain('actions/checkout@v4');
    expect(workflow).toContain('github.event.pull_request.head.sha');
    expectLineMatching(/^\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\|\|\s*github\.sha\s*\}\}\s*$/u);
    expectLineMatching(/^\s*fetch-depth:\s*1\s*$/u);
    expect(workflow).toContain('name: Typecheck, lint, test, build, smoke');
    expectLineMatching(/^\s*timeout-minutes:\s*360\s*$/u);
    expectLineMatching(/^\s*permissions:\s*$/u);
    expectLineMatching(/^\s*contents:\s*read\s*$/u);
    expect(workflow).toContain('pull_request:');
    expect(workflow).toContain("branches: [main, 'feature/**']");
  });

  it('[M6-CI-MANIFEST] resolves the milestone from env/commit and builds one evidence manifest with smoke:m5 and smoke:browser', () => {
    expect(workflow).toContain('PR_TITLE');
    expectLineMatching(/^\s*PR_TITLE:\s*\$\{\{\s*github\.event\.pull_request\.title\s*\}\}\s*$/u);
    expectLineMatching(/^\s*id:\s*pr_milestone\s*$/u);
    expectLineMatching(/^\s*id:\s*main_milestone\s*$/u);
    expect(workflow).toContain('npx tsx tools/ci-milestone.mts --from-pr-title');
    expect(workflow).toContain('npx tsx tools/ci-milestone.mts --from-git --notify-manager');
    expect(workflow).toContain('npm run evidence:manifest --');
    expect(workflow).toContain('--include smoke:m5');
    expect(workflow).toContain('--include smoke:browser');
    expect(workflow).toContain('actions/upload-artifact@v4');
    expectLineMatching(/^\s*if:\s*always\(\)\s*$/u);
    expect(workflow).toContain(`name: evidence-manifest-\${{ ${MILESTONE_EXPR} }}`);
    expect(workflow).toContain(`path: artifacts/\${{ ${MILESTONE_EXPR} }}/`);
    expect(workflow).toContain('if-no-files-found: warn');
  });

  it('[M6-CI-MANIFEST] never interpolates the PR title into a run script', () => {
    expect(workflow).not.toMatch(/run:.*github\.event\.pull_request\.title/u);
    const titleLines = lines.filter((line) => line.includes('github.event.pull_request.title'));
    expect(titleLines).toHaveLength(1);
    expect(titleLines[0]).toMatch(/^\s*PR_TITLE:\s*\$\{\{\s*github\.event\.pull_request\.title\s*\}\}\s*$/u);
  });

  it('[M6-CI-MANIFEST] replaces the old standalone check steps instead of stacking them', () => {
    const forbidden = [
      'run: npm run docs:check',
      'run: npm run typecheck',
      'run: npm run lint',
      'run: npm test',
      'run: npm run build',
      'run: npm run smoke:headless',
      'run: npm run smoke:browser',
      'run: npm run smoke:m4',
    ];
    for (const line of forbidden) expect(workflow).not.toContain(line);
    expect(lines.filter((line) => line.includes('npm run evidence:manifest --'))).toHaveLength(1);
  });

  it('[M7-P0] keeps legacy CI includes deduped against the shared m6 required set with one manifest execution', () => {
    const scripts = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    }).scripts;
    const manifestLines = lines.filter((line) => line.includes('npm run evidence:manifest --'));
    expect(manifestLines).toHaveLength(1);
    const includes = [...manifestLines[0]!.matchAll(/--include\s+([\w:-]+)/gu)].map((match) => match[1]!);
    expect(includes).toEqual(['smoke:m5', 'smoke:browser']);
    const plan = planManifestChecks('m6', includes, scripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toHaveLength(10);
    expect(new Set(plan.checks).size).toBe(10);
    expect(plan.checks.filter((id) => id === 'smoke:m5')).toHaveLength(1);
    expect(plan.checks.filter((id) => id === 'smoke:browser')).toHaveLength(1);
  });

  it('[M10-C6B] expands the unchanged CI legacy includes to the registered m10 required set', () => {
    const scripts = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    }).scripts;
    const manifestLines = lines.filter((line) => line.includes('npm run evidence:manifest --'));
    expect(manifestLines).toHaveLength(1);
    const includes = [...manifestLines[0]!.matchAll(/--include\s+([\w:-]+)/gu)].map((match) => match[1]!);
    expect(includes).toEqual(['smoke:m5', 'smoke:browser']);
    const plan = planManifestChecks('m10', includes, {
      ...scripts,
      'smoke:m10': 'npm run build && tsx tools/m10-browser-smoke.mts',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toHaveLength(14);
    expect(plan.checks).toContain('smoke:m9');
    expect(plan.checks).toContain('smoke:m10');
    expect(new Set(plan.checks).size).toBe(14);
  });

  it('[M11-P0] expands the unchanged CI legacy includes to the registered m11 required set', () => {
    const scripts = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    }).scripts;
    const manifestLines = lines.filter((line) => line.includes('npm run evidence:manifest --'));
    expect(manifestLines).toHaveLength(1);
    const includes = [...manifestLines[0]!.matchAll(/--include\s+([\w:-]+)/gu)].map((match) => match[1]!);
    expect(includes).toEqual(['smoke:m5', 'smoke:browser']);
    const plan = planManifestChecks('m11', includes, {
      ...scripts,
      'smoke:m11': 'npm run build && tsx tools/m11-browser-smoke.mts',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toHaveLength(15);
    expect(plan.checks).toContain('smoke:m10');
    expect(plan.checks).toContain('smoke:m11');
    expect(new Set(plan.checks).size).toBe(15);
  });

  it('[M7-P3] resolves pull_request and push milestones in separate event-gated steps before one manifest run', () => {
    const prStep = expectLineMatching(/^\s*id:\s*pr_milestone\s*$/u);
    const mainStep = expectLineMatching(/^\s*id:\s*main_milestone\s*$/u);
    const manifestStep = expectLineMatching(/^\s*run:\s+npm run evidence:manifest --/u);

    expect(prStep).toBeLessThan(mainStep);
    expect(mainStep).toBeLessThan(manifestStep);

    const prBlock = stepBlock(prStep);
    const mainBlock = stepBlock(mainStep);

    expect(prBlock.some((line) => /^\s*if:\s*github\.event_name == 'pull_request'\s*$/u.test(line))).toBe(true);
    expect(prBlock.some((line) => line.includes('npx tsx tools/ci-milestone.mts --from-pr-title'))).toBe(true);
    expect(prBlock.some((line) => line.includes('PR_TITLE: ${{ github.event.pull_request.title }}'))).toBe(true);

    expect(mainBlock.some((line) => /^\s*if:\s*github\.event_name == 'push'\s*$/u.test(line))).toBe(true);
    expect(mainBlock.some((line) => line.includes('npx tsx tools/ci-milestone.mts --from-git --notify-manager'))).toBe(true);
    expect(mainBlock.some((line) => line.includes('PR_TITLE'))).toBe(false);
    expect(mainBlock.some((line) => line.includes('continue-on-error'))).toBe(false);

    const manifestLine = lines[manifestStep]!;
    expect(manifestLine).toContain(`\${{ ${MILESTONE_EXPR} }}`);
    expect(manifestLine).not.toContain('--from-pr-title');
    expect(manifestLine).not.toContain('--from-git');
    expect(workflow).toContain(`name: evidence-manifest-\${{ ${MILESTONE_EXPR} }}`);
    expect(workflow).toContain(`path: artifacts/\${{ ${MILESTONE_EXPR} }}/`);
  });

  it('[M7-P3] main push resolves "M7: … (#12)" with --from-git and reports the Manager when no milestone resolves', () => {
    const ok = runMilestoneCli(['--from-git', '--notify-manager'], makeRepoWithSubject('M7: supernatural slice and bounded escalation (#12)'));
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe('m7\n');
    expect(ok.stderr).toBe('');
    expect(ok.stderr).not.toContain('Manager 通报');

    const missing = runMilestoneCli(['--from-git', '--notify-manager'], makeRepoWithSubject('chore: housekeeping'));
    expect(missing.status).toBe(1);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toContain('::error::');
    expect(missing.stderr).toContain('Manager 通报');
    expect(missing.stderr).toContain('merge commit subject');
    expect(missing.stderr).toContain('TESTING.md');
    expect(missing.stderr).toContain('revert');
    expect(missing.stderr).toContain('touch ~/.hermes/PAUSE');

    const malformed = runMilestoneCli(['--from-git', '--notify-manager'], makeRepoWithSubject('M7.5.1: not a supported milestone form'));
    expect(malformed.status).toBe(1);
    expect(malformed.stderr).toContain('::error::');
    expect(malformed.stderr).toContain('Manager 通报');

    const quiet = runMilestoneCli(['--from-git'], makeRepoWithSubject('chore: housekeeping'));
    expect(quiet.status).toBe(1);
    expect(quiet.stderr).toContain('::error::');
    expect(quiet.stderr).not.toContain('Manager 通报');
  });

  it('[M7-P3] property: merge subjects resolve exactly when an uppercase M<digit> token is present', () => {
    const titleAlphabet = [...'abcdefghijklmnopqrstuvwxyz 0123456789:-_,()#/.'];
    const arbTitle = fc.array(fc.constantFrom(...titleAlphabet), { maxLength: 40 }).map((chars) => chars.join(''));
    const arbMajor = fc.integer({ min: 0, max: 99 });
    const arbPr = fc.integer({ min: 1, max: 99999 });
    fc.assert(
      fc.property(arbTitle, arbMajor, arbPr, (title, major, pr) => {
        expect(resolveMilestoneFromSubject(`M${major}: ${title} (#${pr})`)).toBe(`m${major}`);
      }),
      { seed: 20261219, numRuns: 150 },
    );

    const noMilestoneAlphabet = [...'abcdefghijklmnopqrstuvwxyz0123456789 .:-_()#/'];
    const arbNoMilestone = fc.array(fc.constantFrom(...noMilestoneAlphabet), { maxLength: 50 }).map((chars) => chars.join(''));
    fc.assert(
      fc.property(arbNoMilestone, (subject) => {
        expect(resolveMilestoneFromSubject(`${subject} (#12)`)).toBeNull();
      }),
      { seed: 20261219, numRuns: 150 },
    );
  });
});
