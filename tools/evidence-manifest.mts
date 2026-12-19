import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { buildManifest, logFileName, renderManifestMd } from './v2-gate';
import type { CheckResult } from './v2-gate';

const BASE_CHECKS = ['docs:check', 'typecheck', 'lint', 'test', 'build', 'smoke:headless', 'smoke:m4'] as const;

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npm run evidence:manifest -- <milestone> [--include <npm-script>]...');
  process.exit(2);
}

function parseArgs(args: readonly string[]): { milestone: string; includes: string[] } {
  let milestone: string | undefined;
  const includes: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--include') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith('--')) usage('--include 需要一个 npm script 名');
      includes.push(value);
      index += 1;
    } else if (arg.startsWith('--')) {
      usage(`未知参数: ${arg}`);
    } else if (milestone === undefined) {
      milestone = arg;
    } else {
      usage(`多余参数: ${arg}`);
    }
  }
  if (milestone === undefined || milestone.length === 0) usage('缺少 <milestone> 参数');
  if (milestone.includes('/') || milestone.includes('\\') || milestone.includes('..')) {
    usage('milestone 非法：不能包含 /、\\ 或 ..');
  }
  return { milestone, includes };
}

function runNpmScript(script: string): { exitCode: number; stdout: string; stderr: string } {
  const result = spawnSync('npm', ['run', script], {
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.error) {
    return { exitCode: 1, stdout, stderr: `${stderr}${result.error.message}\n` };
  }
  return { exitCode: typeof result.status === 'number' ? result.status : 1, stdout, stderr };
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

function main(): number {
  const { milestone, includes } = parseArgs(process.argv.slice(2));
  const root = process.cwd();

  let scripts: Record<string, string>;
  try {
    const parsed = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: unknown };
    if (typeof parsed.scripts !== 'object' || parsed.scripts === null || Array.isArray(parsed.scripts)) {
      throw new Error('package.json 缺少 scripts 对象');
    }
    scripts = parsed.scripts as Record<string, string>;
  } catch (error) {
    console.error(`无法读取 package.json scripts: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  const checks: string[] = [...BASE_CHECKS];
  const milestoneSmoke = `smoke:${milestone}`;
  if (Object.hasOwn(scripts, milestoneSmoke) && !checks.includes(milestoneSmoke)) checks.push(milestoneSmoke);
  for (const script of includes) {
    if (!Object.hasOwn(scripts, script)) usage(`未知的 npm script: ${script}`);
    if (!checks.includes(script)) checks.push(script);
  }

  const headResult = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: root });
  const head = (headResult.stdout ?? '').trim();
  if (headResult.error || headResult.status !== 0 || head.length === 0) {
    console.error(`git rev-parse HEAD 失败: ${(headResult.stderr ?? headResult.error?.message ?? '').trim()}`);
    return 1;
  }
  const statusResult = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8', cwd: root });
  if (statusResult.error || statusResult.status !== 0) {
    console.error(`git status 失败: ${(statusResult.stderr ?? statusResult.error?.message ?? '').trim()}`);
    return 1;
  }
  const dirty = (statusResult.stdout ?? '').trim().length > 0;

  const artifactDir = path.join(root, 'artifacts', milestone);
  const logsDir = path.join(artifactDir, 'logs');
  mkdirSync(logsDir, { recursive: true });

  const generatedAt = new Date().toISOString();
  const results: CheckResult[] = [];
  for (const id of checks) {
    const command = `npm run ${id}`;
    const startedAt = Date.now();
    const outcome = runNpmScript(id);
    const durationMs = Date.now() - startedAt;
    writeFileSync(path.join(logsDir, logFileName(id)), `${outcome.stdout}${outcome.stderr}`);
    process.stdout.write(outcome.stdout);
    process.stderr.write(outcome.stderr);
    results.push({ id, command, exitCode: outcome.exitCode, durationMs });
  }
  const finishedAt = new Date().toISOString();

  const manifest = buildManifest(results, {
    milestone,
    head,
    dirty,
    generatedAt,
    finishedAt,
    node: process.version,
  });
  const manifestJsonPath = path.join(artifactDir, 'manifest.json');
  const manifestMdPath = path.join(artifactDir, 'manifest.md');
  writeFileSync(manifestJsonPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(manifestMdPath, renderManifestMd(manifest));

  for (const check of manifest.checks) {
    process.stdout.write(`${check.id}: ${check.status} (exit ${check.exitCode}, ${check.durationMs}ms)\n`);
  }
  process.stdout.write(`manifest: ${path.relative(root, manifestJsonPath)}\n`);
  process.stdout.write(`manifest.md: ${path.relative(root, manifestMdPath)}\n`);

  return manifest.checks.every((check) => check.status === 'pass') ? 0 : 1;
}

if (isEntrypoint()) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`evidence:manifest 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
