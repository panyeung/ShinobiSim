import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const projectRoot = process.cwd();
const fixtures: string[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => rm(fixture, { recursive: true, force: true })));
});

describe('docs inventory', () => {
  it('lists ordinary and artifact Markdown/MDC with exact byte counts while excluding artifacts from validation', async () => {
    const fixture = await mkdtemp(path.join(os.tmpdir(), 'shinobi-docs-inventory-'));
    fixtures.push(fixture);
    const files: Record<string, string> = {
      'package.json': JSON.stringify({ scripts: {} }),
      'DECISIONS.md': Array.from({ length: 31 }, (_, index) => `| D${String(index + 1).padStart(2, '0')} | decision |`).join('\n'),
      'README.md': '# Fixture\n',
      'ordinary.md': '忍者の記録\n',
      'artifacts/broken-link.md': '[missing](missing.md)\n',
      'artifacts/nested/duplicate.mdc': '忍者の記録\n',
      '.git/ignored.md': '# ignored\n',
      'node_modules/ignored.md': '# ignored\n',
      'dist/ignored.md': '# ignored\n',
    };
    await Promise.all(Object.entries(files).map(async ([file, contents]) => {
      const absolute = path.join(fixture, file);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, contents, 'utf8');
    }));

    const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
    const checker = path.join(projectRoot, 'tools/check-docs.ts');
    const run = (...args: string[]) => execFileSync(process.execPath, [tsx, checker, ...args], {
      cwd: fixture,
      encoding: 'utf8',
    });
    const rows = run('--inventory').split(/\r?\n/u)
      .filter((line) => /^\d+\t/u.test(line))
      .map((line) => {
        const [bytes, file] = line.split('\t');
        return { file, bytes: Number(bytes) };
      });
    const expectedFiles = [
      'DECISIONS.md',
      'README.md',
      'artifacts/broken-link.md',
      'artifacts/nested/duplicate.mdc',
      'ordinary.md',
    ];

    expect(rows.map(({ file }) => file)).toEqual(expectedFiles);
    for (const row of rows) expect(row.bytes).toBe(Buffer.byteLength(files[row.file!]!, 'utf8'));
    expect(run()).toContain('docs:check passed (3 Markdown files, 31 decisions, local links, README scripts)');
  });
});
