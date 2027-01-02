import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

const projectRoot = process.cwd();
const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const cli = path.join(projectRoot, 'tools/evidence-manifest.mts');
const repoPackage = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

const tempDirs: string[] = [];

function makeTempProject(scripts: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'evidence-manifest-cli-'));
  tempDirs.push(dir);
  writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ scripts }, null, 2)}\n`);
  return dir;
}

function runCli(cwd: string, args: readonly string[]): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [tsx, cli, ...args], { cwd, encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('evidence-manifest CLI fail-closed planning', () => {
  it('[M7-P0] refuses to run and writes no artifact when a required m6 script is missing', () => {
    const scripts = { ...repoPackage.scripts };
    delete scripts['smoke:m6'];
    const cwd = makeTempProject(scripts);

    const result = runCli(cwd, ['m6']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('缺少必跑 npm script');
    expect(result.stderr).toContain('smoke:m6');
    expect(existsSync(path.join(cwd, 'artifacts'))).toBe(false);
  });

  it('[M7-P0] rejects an unregistered milestone with exit 2 and writes no artifact', () => {
    const cwd = makeTempProject(repoPackage.scripts);

    const result = runCli(cwd, ['m12']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('未知或不支持的里程碑');
    expect(result.stderr).toContain('m12');
    expect(existsSync(path.join(cwd, 'artifacts'))).toBe(false);
  });

  it('[M8-P1] refuses to run and writes no artifact when m8 is missing the smoke:m8 script', () => {
    const scripts = { ...repoPackage.scripts };
    delete scripts['smoke:m8'];
    const cwd = makeTempProject(scripts);

    const result = runCli(cwd, ['m8']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('缺少必跑 npm script');
    expect(result.stderr).toContain('smoke:m8');
    expect(existsSync(path.join(cwd, 'artifacts'))).toBe(false);
  });

  it('[M10-C6B] refuses to run and writes no artifact when m10 is missing the smoke:m10 script', () => {
    const scripts = { ...repoPackage.scripts };
    delete scripts['smoke:m10'];
    const cwd = makeTempProject(scripts);

    const result = runCli(cwd, ['m10']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('缺少必跑 npm script');
    expect(result.stderr).toContain('smoke:m10');
    expect(existsSync(path.join(cwd, 'artifacts'))).toBe(false);
  });

  it('[M11-P0] refuses to run m11 and writes no artifact when the fixture scripts lack smoke:m11', () => {
    const scripts = { ...repoPackage.scripts };
    delete scripts['smoke:m11'];
    expect(Object.hasOwn(scripts, 'smoke:m11')).toBe(false);
    const cwd = makeTempProject(scripts);

    const result = runCli(cwd, ['m11']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('缺少必跑 npm script');
    expect(result.stderr).toContain('smoke:m11');
    expect(existsSync(path.join(cwd, 'artifacts'))).toBe(false);
  });

  it('[M7-P0] rejects an unknown --include script with usage error and writes no artifact', () => {
    const cwd = makeTempProject(repoPackage.scripts);

    const result = runCli(cwd, ['m6', '--include', 'nope:script']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('未知的 npm script: nope:script');
    expect(result.stderr).toContain('Usage: npm run evidence:manifest');
    expect(existsSync(path.join(cwd, 'artifacts'))).toBe(false);
  });
});
