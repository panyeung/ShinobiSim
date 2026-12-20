import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const REVERT_PAT_ENV = 'REVERT_PAT';
export const REVERT_BRANCH_PREFIX = 'revert/main-ci-';
export const REVERT_EXEMPTION_LINE = '免 architect 终审与 gate:merge（main 红自动 revert PR，由 Manager 手工批）';

interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface RevertPrBodyInput {
  sha: string;
  subject: string;
  ciRunUrl: string;
}

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npx tsx tools/main-revert.ts <check-secret | run [--sha <sha>] [--run-url <url>] [--dry-run]>');
  process.exit(2);
}

function shortSha(sha: string): string {
  const safe = sha.trim().toLowerCase().replace(/[^0-9a-f]/gu, '');
  return safe.length > 0 ? safe.slice(0, 7) : 'unknown';
}

export function revertBranchName(sha: string): string {
  return `${REVERT_BRANCH_PREFIX}${shortSha(sha)}`;
}

export function revertGitArgs(sha: string, isMerge: boolean): string[] {
  return isMerge ? ['revert', '-m', '1', '--no-edit', sha] : ['revert', '--no-edit', sha];
}

export function renderRevertPrTitle(sha: string, subject: string): string {
  return `revert(main): revert ${shortSha(sha)} — ${subject}`;
}

export function renderRevertPrBody(input: RevertPrBodyInput): string {
  return [
    '## Revert: main CI 失败自动回滚',
    '',
    '- 触发：post-merge main CI 红（`.github/workflows/main-revert.yml`）',
    `- 失败 CI run：${input.ciRunUrl}`,
    `- 目标 commit：\`${input.sha}\` — ${input.subject}`,
    '',
    `**${REVERT_EXEMPTION_LINE}**`,
    '',
    `- 单账号限制：此 PR 由 \`secrets.${REVERT_PAT_ENV}\` 创建并推送（\`GITHUB_TOKEN\` 开的 PR 不触发 CI）。`,
    '- 合并后由 Manager 处理 `~/.hermes/PAUSE`。',
    '',
  ].join('\n');
}

export function missingRevertSecretLines(sha?: string): string[] {
  const target = sha !== undefined && sha.trim().length > 0 ? sha.trim() : '<merge-sha>';
  return [
    `::error::${REVERT_PAT_ENV} secret 未配置：无法自动创建 revert PR（GITHUB_TOKEN 开的 PR 不触发 CI，需要 secrets.${REVERT_PAT_ENV} PAT/App token）。`,
    'Manager 本地处理（不静默重试）:',
    '  git checkout main && git pull --ff-only origin main',
    `  git revert -m 1 ${target}    # 非 merge commit 用: git revert ${target}`,
    '  git push origin main',
    '  touch ~/.hermes/PAUSE',
    '详情见 TESTING.md「Post-merge main CI / revert fallback」。',
  ];
}

export function localFallbackLines(sha: string, reason: string): string[] {
  return [
    `::error::${reason}`,
    `Manager 本地处理: git revert -m 1 ${sha}（非 merge commit 用 git revert ${sha}）+ touch ~/.hermes/PAUSE（见 TESTING.md）`,
  ];
}

export function checkRevertSecret(
  env: Readonly<Record<string, string | undefined>>,
  sha?: string,
): { ok: boolean; lines: string[] } {
  const value = env[REVERT_PAT_ENV];
  if (typeof value === 'string' && value.trim().length > 0) return { ok: true, lines: [] };
  return { ok: false, lines: missingRevertSecretLines(sha) };
}

function run(command: string, args: readonly string[], cwd: string): CommandResult {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? result.error.message : undefined,
  };
}

function failed(result: CommandResult): boolean {
  return result.error !== undefined || result.status !== 0;
}

function detailOf(result: CommandResult): string {
  if (result.error !== undefined) return result.error;
  const stderr = result.stderr.trim();
  if (stderr.length > 0) return stderr;
  return `exit ${result.status ?? 'null'}`;
}

interface RunOptions {
  sha?: string;
  runUrl?: string;
  dryRun: boolean;
}

function parseRunArgs(args: readonly string[]): RunOptions {
  const options: RunOptions = { dryRun: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--sha' || arg === '--run-url') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith('--')) usage(`${arg} 需要一个值`);
      if (arg === '--sha') options.sha = value;
      else options.runUrl = value;
      index += 1;
    } else {
      usage(`未知参数: ${arg}`);
    }
  }
  return options;
}

type TargetResolution = { ok: true; sha: string } | { ok: false; reason: string };

function resolveTargetSha(requested: string | undefined, cwd: string): TargetResolution {
  const envTarget = process.env.REVERT_TARGET_SHA?.trim() ?? '';
  let targetRef = requested ?? (envTarget.length > 0 ? envTarget : '');
  if (targetRef.length === 0) {
    const originMain = run('git', ['rev-parse', '--verify', 'origin/main'], cwd);
    if (!failed(originMain)) {
      targetRef = originMain.stdout.trim();
    } else {
      const head = run('git', ['rev-parse', '--verify', 'HEAD'], cwd);
      if (failed(head)) {
        return { ok: false, reason: '无法解析目标 commit：未提供 --sha/REVERT_TARGET_SHA，且 origin/main 与 HEAD 都无法解析' };
      }
      targetRef = head.stdout.trim();
    }
  }
  const resolved = run('git', ['rev-parse', '--verify', `${targetRef}^{commit}`], cwd);
  if (failed(resolved)) {
    return { ok: false, reason: `无法解析目标 commit ${targetRef}: ${detailOf(resolved)}` };
  }
  return { ok: true, sha: resolved.stdout.trim() };
}

function failWithFallback(sha: string, reason: string): number {
  for (const line of localFallbackLines(sha, reason)) console.error(line);
  return 1;
}

function parseOpenPrs(stdout: string): Array<Record<string, unknown>> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim().length > 0 ? stdout : '[]');
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && !Array.isArray(entry));
}

function runRevert(options: RunOptions, cwd: string): number {
  const target = resolveTargetSha(options.sha, cwd);
  const secret = checkRevertSecret(process.env, target.ok ? target.sha : undefined);
  if (!secret.ok) {
    for (const line of secret.lines) console.error(line);
    return 1;
  }
  if (!target.ok) return failWithFallback(options.sha ?? '<merge-sha>', target.reason);
  const sha = target.sha;

  const subjectResult = run('git', ['log', '-1', '--format=%s', sha], cwd);
  if (failed(subjectResult)) return failWithFallback(sha, `git log 读取 subject 失败: ${detailOf(subjectResult)}`);
  const subject = subjectResult.stdout.trim();

  const parentsResult = run('git', ['rev-list', '--parents', '-n', '1', sha], cwd);
  if (failed(parentsResult)) return failWithFallback(sha, `git rev-list 读取父提交失败: ${detailOf(parentsResult)}`);
  const tokens = parentsResult.stdout.trim().split(/\s+/u).filter((token) => token.length > 0);
  if (tokens.length < 2) return failWithFallback(sha, `目标 commit 没有父提交，无法 revert: ${sha}`);
  const isMerge = tokens.length >= 3;

  const envRunUrl = process.env.REVERT_RUN_URL?.trim() ?? '';
  const rawRunUrl = options.runUrl ?? (envRunUrl.length > 0 ? envRunUrl : '');
  const ciRunUrl = rawRunUrl.length > 0 ? rawRunUrl : '(unknown CI run url)';
  const branch = revertBranchName(sha);

  const existingResult = run('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url'], cwd);
  if (failed(existingResult)) return failWithFallback(sha, `gh pr list 失败: ${detailOf(existingResult)}`);
  const existing = parseOpenPrs(existingResult.stdout);
  if (existing === null) return failWithFallback(sha, 'gh pr list 输出不是合法的 PR 数组');
  if (existing.length > 0) {
    const first = existing[0]!;
    console.log(`已存在 revert PR #${String(first.number)}: ${String(first.url)}（${branch}，不重复创建）`);
    return 0;
  }

  const title = renderRevertPrTitle(sha, subject);
  const body = renderRevertPrBody({ sha, subject, ciRunUrl });
  const revertArgs = revertGitArgs(sha, isMerge);

  if (options.dryRun) {
    console.log(`[dry-run] 目标 commit: ${sha} (${subject})`);
    console.log(`[dry-run] branch: ${branch}`);
    console.log(`[dry-run] git checkout -B ${branch} ${sha}`);
    console.log(`[dry-run] git ${revertArgs.join(' ')}`);
    console.log(`[dry-run] title: ${title}`);
    console.log('[dry-run] PR body:');
    console.log(body);
    return 0;
  }

  const checkout = run('git', ['checkout', '-B', branch, sha], cwd);
  if (failed(checkout)) return failWithFallback(sha, `git checkout -B ${branch} 失败: ${detailOf(checkout)}`);

  const revert = run('git', revertArgs, cwd);
  if (failed(revert)) {
    run('git', ['revert', '--abort'], cwd);
    return failWithFallback(sha, `git revert 冲突/失败: ${detailOf(revert)}`);
  }

  const push = run('git', ['push', 'origin', branch], cwd);
  if (failed(push)) return failWithFallback(sha, `git push 失败: ${detailOf(push)}`);

  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'main-revert-'));
  try {
    const bodyFile = path.join(tempDir, 'body.md');
    writeFileSync(bodyFile, body, 'utf8');
    const created = run('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body-file', bodyFile], cwd);
    if (failed(created)) return failWithFallback(sha, `gh pr create 失败: ${detailOf(created)}`);
    const url = created.stdout
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .pop() ?? '';
    console.log(`revert PR created: ${url.length > 0 ? url : '(no url printed)'}`);
    console.log(`revert branch: ${branch} (reverted ${sha})`);
    return 0;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function main(argv: readonly string[]): number {
  const cwd = process.cwd();
  const [command, ...rest] = argv;
  if (command === 'check-secret') {
    if (rest.length > 0) usage(`多余参数: ${rest[0]}`);
    const check = checkRevertSecret(process.env);
    if (!check.ok) {
      for (const line of check.lines) console.error(line);
      return 1;
    }
    console.log(`${REVERT_PAT_ENV} present`);
    return 0;
  }
  if (command === 'run') {
    return runRevert(parseRunArgs(rest), cwd);
  }
  usage(command === undefined ? '缺少子命令' : `未知子命令: ${command}`);
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isEntrypoint()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::main-revert 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
