import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { planManifestChecks } from '../../tools/v2-gate';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const lines = workflow.split(/\r?\n/u);

function expectLineMatching(pattern: RegExp): void {
  expect(lines.some((line) => pattern.test(line))).toBe(true);
}

describe('CI workflow evidence manifest contract', () => {
  it('[M6-CI-MANIFEST] checks out the explicit PR head and keeps job identity, permissions and timeout', () => {
    expect(workflow).toContain('actions/checkout@v4');
    expect(workflow).toContain('github.event.pull_request.head.sha');
    expectLineMatching(/^\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\|\|\s*github\.sha\s*\}\}\s*$/u);
    expectLineMatching(/^\s*fetch-depth:\s*1\s*$/u);
    expect(workflow).toContain('name: Typecheck, lint, test, build, smoke');
    expectLineMatching(/^\s*timeout-minutes:\s*90\s*$/u);
    expectLineMatching(/^\s*permissions:\s*$/u);
    expectLineMatching(/^\s*contents:\s*read\s*$/u);
    expect(workflow).toContain('pull_request:');
    expect(workflow).toContain("branches: [main, 'feature/**']");
  });

  it('[M6-CI-MANIFEST] resolves the milestone from env/commit and builds one evidence manifest with smoke:m5 and smoke:browser', () => {
    expect(workflow).toContain('PR_TITLE');
    expectLineMatching(/^\s*PR_TITLE:\s*\$\{\{\s*github\.event\.pull_request\.title\s*\}\}\s*$/u);
    expectLineMatching(/^\s*id:\s*milestone\s*$/u);
    expect(workflow).toContain('npx tsx tools/ci-milestone.mts --from-pr-title');
    expect(workflow).toContain('npx tsx tools/ci-milestone.mts --from-git');
    expect(workflow).toContain('npm run evidence:manifest --');
    expect(workflow).toContain('--include smoke:m5');
    expect(workflow).toContain('--include smoke:browser');
    expect(workflow).toContain('actions/upload-artifact@v4');
    expectLineMatching(/^\s*if:\s*always\(\)\s*$/u);
    expect(workflow).toContain('name: evidence-manifest-${{ steps.milestone.outputs.milestone }}');
    expect(workflow).toContain('path: artifacts/${{ steps.milestone.outputs.milestone }}/');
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
});
