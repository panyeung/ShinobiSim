import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';

const projectRoot = process.cwd();
const TSX_CLI = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
const ENTRYPOINT_MODULE = path.join(projectRoot, 'tools/entrypoint.ts');
const MERGE_GATE = path.join(projectRoot, 'tools/merge-gate.mts');
const tempDirs: string[] = [];

const TOOL_FILES = [
  'tools/merge-gate.mts',
  'tools/nightly-gate.ts',
  'tools/ci-milestone.mts',
  'tools/evidence-manifest.mts',
  'tools/main-revert.ts',
  'tools/main-red-watch.ts',
  'tools/screenshot-hash-manifest.mts',
] as const;

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function run(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr || result.error?.message || ''}`);
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('isEntrypoint single source', () => {
  it('[M8-C12a] executes main through a symlinked script path (realpath on both sides)', () => {
    const root = makeTempDir('entrypoint-symlink-');
    const realDir = path.join(root, 'real');
    const linkDir = path.join(root, 'link');
    mkdirSync(realDir);
    symlinkSync(realDir, linkDir, 'dir');
    const script = [
      `import { isEntrypoint } from ${JSON.stringify(ENTRYPOINT_MODULE)};`,
      "console.log('ARGV1=' + String(process.argv[1]));",
      "console.log('META=' + import.meta.url);",
      "if (isEntrypoint(import.meta.url)) console.log('ENTRYPOINT_SENTINEL');",
      '',
    ].join('\n');
    writeFileSync(path.join(realDir, 'probe.mts'), script, 'utf8');

    const result = spawnSync(process.execPath, [TSX_CLI, path.join(linkDir, 'probe.mts')], {
      cwd: projectRoot,
      encoding: 'utf8',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('ENTRYPOINT_SENTINEL');
    expect(result.stdout).toContain(path.join(linkDir, 'probe.mts'));
  });

  it('[M8-C12a] the seven tools import the shared isEntrypoint and keep no local definition', () => {
    for (const file of TOOL_FILES) {
      const source = readFileSync(path.join(projectRoot, file), 'utf8');
      expect(source).toMatch(/import\s*\{\s*isEntrypoint\s*\}\s*from\s*'\.\/entrypoint';/u);
      expect(source).not.toMatch(/function\s+isEntrypoint\b/u);
      expect(source).toContain('isEntrypoint(import.meta.url)');
    }
    const entrySource = readFileSync(ENTRYPOINT_MODULE, 'utf8');
    expect(entrySource).toMatch(/export\s+function\s+isEntrypoint\s*\(/u);
    expect(entrySource).toContain('realpathSync');
  });
});

function initMainToolsRepo(mainGateSource: string): string {
  const repo = makeTempDir('merge-gate-proxy-');
  run('git', ['init', '-q'], repo);
  run('git', ['config', 'user.email', 'test@example.com'], repo);
  run('git', ['config', 'user.name', 'Test'], repo);
  mkdirSync(path.join(repo, 'tools'), { recursive: true });
  writeFileSync(
    path.join(repo, 'tools/v2-gate.ts'),
    'export function requiredCheckIds(_milestone: string): readonly string[] { return []; }\n',
    'utf8',
  );
  writeFileSync(path.join(repo, 'tools/merge-gate.mts'), mainGateSource, 'utf8');
  run('git', ['add', 'tools'], repo);
  run('git', ['commit', '-qm', 'fixture main tools'], repo);
  run('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], repo);
  return repo;
}

function runMainToolsProxy(mainGateSource: string): ReturnType<typeof spawnSync> {
  const repo = initMainToolsRepo(mainGateSource);
  return spawnSync(process.execPath, [TSX_CLI, MERGE_GATE, 'm7', '9'], {
    cwd: repo,
    encoding: 'utf8',
  });
}

describe('merge-gate main-tools proxy fail-closed', () => {
  it('[M8-C12a] treats a child exit 0 with empty stdout as GATE NOT GREEN', () => {
    const result = runMainToolsProxy('process.exitCode = 0;\n');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('GATE NOT GREEN:');
    expect(result.stdout).toContain('- main-tools gate 无有效输出（可能未执行）');
  });

  it('[M8-C12a] forwards child stdout/stderr and only passes a child exit 0 that printed GATE GREEN', () => {
    const result = runMainToolsProxy(
      [
        "console.log('MAIN_CHILD_LINE');",
        "console.error('MAIN_CHILD_STDERR');",
        "console.log('GATE GREEN');",
        'process.exitCode = 0;',
        '',
      ].join('\n'),
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('MAIN_CHILD_LINE');
    expect(result.stdout).toContain('GATE GREEN');
    expect(result.stderr).toContain('MAIN_CHILD_STDERR');
  });

  it('[M8-C12a] forwards GATE NOT GREEN and stays red when the child exits 0 without GATE GREEN', () => {
    const withChildReason = runMainToolsProxy(
      [
        "console.log('GATE NOT GREEN:');",
        "console.log('- MAIN_CHILD_REASON');",
        'process.exitCode = 0;',
        '',
      ].join('\n'),
    );
    expect(withChildReason.status).toBe(1);
    expect(withChildReason.stdout).toContain('GATE NOT GREEN:');
    expect(withChildReason.stdout).toContain('- MAIN_CHILD_REASON');
    expect(withChildReason.stdout).not.toContain('main-tools gate 无有效输出');

    const nonZero = runMainToolsProxy(
      [
        "console.log('GATE NOT GREEN:');",
        "console.log('- MAIN_CHILD_EXIT_7');",
        'process.exitCode = 7;',
        '',
      ].join('\n'),
    );
    expect(nonZero.status).toBe(7);
    expect(nonZero.stdout).toContain('- MAIN_CHILD_EXIT_7');
  });
});
