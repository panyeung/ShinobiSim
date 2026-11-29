import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('M1 performance baseline harness', () => {
  it('[M1-PERF-01] exposes the documented repeatable command and measurement procedure', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts['baseline:m1']).toBe('tsx tools/m1-performance-baseline.ts');

    const help = execFileSync(
      npmCommand,
      ['run', 'baseline:m1', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run baseline:m1 -- --seed m1-perf-fixed');
    expect(help).toContain('20 warm-up and 200 measured one-month ticks');
    expect(help).toContain('heap/RSS samples');
  });
});
