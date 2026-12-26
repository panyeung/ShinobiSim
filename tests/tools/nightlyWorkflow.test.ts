import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  NIGHTLY_ARTIFACT_NAME,
  NIGHTLY_RESULT_FILE,
  NIGHTLY_WORKFLOW_FILE,
} from '../../tools/nightly-gate';

const workflowPath = new URL('../../.github/workflows/nightly.yml', import.meta.url);
const workflow = readFileSync(workflowPath, 'utf8');
const lines = workflow.split(/\r?\n/u);

function lineIndex(pattern: RegExp): number {
  return lines.findIndex((line) => pattern.test(line));
}

function expectLine(pattern: RegExp): number {
  const index = lineIndex(pattern);
  expect(index, `missing workflow line matching ${pattern}`).toBeGreaterThanOrEqual(0);
  return index;
}

describe('nightly workflow contract', () => {
  it('[M7-P2] file name and triggers cover schedule plus manual workflow_dispatch with a ref input', () => {
    expect(NIGHTLY_WORKFLOW_FILE).toBe('nightly.yml');
    expect(workflow).toContain('name: Nightly full gate');
    expectLine(/^\s*on:\s*$/u);
    expectLine(/^\s*schedule:\s*$/u);
    expectLine(/^\s*-\s*cron:\s*'17 3 \* \* \*'\s*$/u);
    expectLine(/^\s*workflow_dispatch:\s*$/u);
    expectLine(/^\s*inputs:\s*$/u);
    expectLine(/^\s*ref:\s*$/u);
    expectLine(/^\s*required:\s*false\s*$/u);
    expect(workflow).toContain('github.event.inputs.ref');
  });

  it('[M7-P2] checks out the input ref or the dispatched head, keeps read-only permissions and a bounded timeout', () => {
    expect(workflow).toContain('actions/checkout@v4');
    expectLine(/^\s*ref:\s*\$\{\{\s*github\.event\.inputs\.ref\s*\|\|\s*github\.sha\s*\}\}\s*$/u);
    expectLine(/^\s*fetch-depth:\s*1\s*$/u);
    expect(workflow).toContain('actions/setup-node@v4');
    expectLine(/^\s*node-version:\s*'22'\s*$/u);
    expectLine(/^\s*cache:\s*npm\s*$/u);
    expectLine(/^\s*permissions:\s*$/u);
    expectLine(/^\s*contents:\s*read\s*$/u);
    expectLine(/^\s*timeout-minutes:\s*90\s*$/u);
  });

  it('[M7-P2] installs dependencies, verifies registered scripts, runs golden plus the mutation reports in order', () => {
    const install = expectLine(/^\s*-?\s*run:\s*npm ci\s*$/u);
    const verify = expectLine(/^\s*run:\s*npx tsx tools\/nightly-gate\.ts verify-scripts\s*$/u);
    const golden = expectLine(/^\s*npm run golden:run(\s|$)/u);
    const mutation = expectLine(/^\s*npm run mutation:report(\s|$)/u);
    const mutationM7 = expectLine(/^\s*npm run mutation:report:m7(\s|$)/u);
    const mutationM8 = expectLine(/^\s*npm run mutation:report:m8(\s|$)/u);
    const mutationM9 = expectLine(/^\s*npm run mutation:report:m9(\s|$)/u);

    expect(install).toBeLessThan(verify);
    expect(verify).toBeLessThan(golden);
    expect(golden).toBeLessThan(mutation);
    expect(mutation).toBeLessThan(mutationM7);
    expect(mutationM7).toBeLessThan(mutationM8);
    expect(mutationM8).toBeLessThan(mutationM9);
  });

  it('[M8-T-29] runs the M8 mutation report step with the same log/status/artifact shape as M7 and keeps it out of npm run check', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['mutation:report:m8']).toBe(
      'tsx tools/mutation-run.mts --out artifacts/m8-mutation --min-killed-rate 0.8 --catalog m8',
    );
    expect(packageJson.scripts.check).not.toContain('mutation:report');
    expect(packageJson.scripts.check).not.toContain('golden:run');
    const linesM7 = workflow.split(/\r?\n/u).filter((line) => /mutation-report-m7/u.test(line));
    const linesM8 = workflow.split(/\r?\n/u).filter((line) => /mutation-report-m8/u.test(line));
    expect(linesM8.map((line) => line.replace(/m8/gu, 'm7'))).toEqual(linesM7);
  });

  it('[M9-T-33] runs the M9 mutation report step with the same log/status/artifact shape as M8 and keeps it out of npm run check', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['mutation:report:m9']).toBe(
      'tsx tools/mutation-run.mts --out artifacts/m9-mutation --min-killed-rate 0.8 --catalog m9',
    );
    expect(packageJson.scripts.check).not.toContain('mutation:report');
    expect(packageJson.scripts.check).not.toContain('golden:run');
    const linesM8 = workflow.split(/\r?\n/u).filter((line) => /mutation-report-m8/u.test(line));
    const linesM9 = workflow.split(/\r?\n/u).filter((line) => /mutation-report-m9/u.test(line));
    expect(linesM9.map((line) => line.replace(/m9/gu, 'm8'))).toEqual(linesM8);
  });

  it('[M7-P2] each task step captures its exit code and log so a missing script or failing task is red but recorded', () => {
    expect(lines.filter((line) => /^\s*continue-on-error:\s*true\s*$/u.test(line))).toHaveLength(5);
    expect(workflow).toContain('artifacts/nightly/logs/golden-run.log');
    expect(workflow).toContain('artifacts/nightly/status/golden-run.status');
    expect(workflow).toContain('artifacts/nightly/logs/mutation-report.log');
    expect(workflow).toContain('artifacts/nightly/status/mutation-report.status');
    expect(workflow).toContain('artifacts/nightly/logs/mutation-report-m7.log');
    expect(workflow).toContain('artifacts/nightly/status/mutation-report-m7.status');
    expect(workflow).toContain('artifacts/nightly/logs/mutation-report-m8.log');
    expect(workflow).toContain('artifacts/nightly/status/mutation-report-m8.status');
    expect(workflow).toContain('artifacts/nightly/logs/mutation-report-m9.log');
    expect(workflow).toContain('artifacts/nightly/status/mutation-report-m9.status');
    expect(workflow).toContain('exit "$code"');
  });

  it('[M7-P2] records a result JSON with the actual head and uploads the artifact even when earlier steps fail', () => {
    const record = expectLine(/^\s*run:\s*npx tsx tools\/nightly-gate\.ts record --out artifacts\/nightly\s*$/u);
    const upload = expectLine(/^\s*-?\s*uses:\s*actions\/upload-artifact@v4\s*$/u);
    expect(record).toBeLessThan(upload);
    expect(workflow).toContain('if: always()');
    expect(workflow).toContain(`name: ${NIGHTLY_ARTIFACT_NAME}`);
    expect(workflow).toContain('path: artifacts/nightly/');
    expect(workflow).toContain('if-no-files-found: error');
    expect(NIGHTLY_RESULT_FILE).toBe('nightly-result.json');
  });
});
