import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('M1 multi-seed NPC report harness', () => {
  it('[M1-NPC-02] exposes a deterministic seed-set report command', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts['report:m1:npc']).toBe('tsx tools/m1-npc-distribution.ts');

    const help = execFileSync(
      npmCommand,
      ['run', 'report:m1:npc', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('--seeds seed1,seed2');
    expect(help).toContain('--months 360');
    expect(help).toContain('artifacts/m1/npc-distribution.json');
  });
});
