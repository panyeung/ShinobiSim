import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';

import { isEntrypoint } from './entrypoint';
import { resolveMilestoneFromSubject } from './v2-gate';

interface SourceInput {
  label: string;
  subject: string;
  error?: string;
  notifyManager: boolean;
  checkRegistration: boolean;
}

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npx tsx tools/ci-milestone.mts (--from-pr-title | --from-git [--notify-manager] | --subject <text>)');
  process.exit(2);
}

function parseArgs(args: readonly string[]): SourceInput {
  if (args.length === 0) usage('缺少来源参数（--from-pr-title | --from-git | --subject <text>）');
  const [flag, ...rest] = args;

  if (flag === '--from-pr-title') {
    if (rest.length > 0) usage(`多余参数: ${rest[0]}`);
    const value = process.env.PR_TITLE;
    if (value === undefined || value.trim().length === 0) {
      return { label: 'PR_TITLE', subject: '', error: 'PR_TITLE 环境变量缺失或为空', notifyManager: false, checkRegistration: true };
    }
    return { label: 'PR_TITLE', subject: value, notifyManager: false, checkRegistration: true };
  }

  if (flag === '--from-git') {
    let notifyManager = false;
    if (rest.length > 0) {
      if (rest.length !== 1 || rest[0] !== '--notify-manager') usage(`未知参数: ${rest.join(' ')}`);
      notifyManager = true;
    }
    const result = spawnSync('git', ['log', '-1', '--format=%s'], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      const detail = result.error?.message ?? ((result.stderr ?? '').trim() || `exit ${result.status ?? 'null'}`);
      return { label: 'git log -1 --format=%s', subject: '', error: `git log 失败: ${detail}`, notifyManager, checkRegistration: false };
    }
    return { label: 'git log -1 --format=%s', subject: (result.stdout ?? '').trim(), notifyManager, checkRegistration: false };
  }

  if (flag === '--subject') {
    if (rest.length !== 1) usage('--subject 需要恰好一个参数');
    return { label: 'subject', subject: rest[0]!, notifyManager: false, checkRegistration: false };
  }

  usage(`未知参数: ${String(flag)}`);
}

function managerNotification(reason: string): string {
  return `::error::Manager 通报: post-merge main CI 无法从 merge commit subject 解析里程碑编号（${reason}）。请检查合并提交 subject（期望形如 "M7: … (#12)"），或按 TESTING.md「Post-merge main CI」执行 Manager 本地 revert + touch ~/.hermes/PAUSE。`;
}

const V2_GATE_REF_PATH = 'origin/main:tools/v2-gate.ts';
const MILESTONE_KEY_PATTERN = /\[\s*'([^']+)'\s*,/gu;

function gitShowOriginMainV2Gate(): { status: number | null; error?: Error; stdout: string; stderr: string } {
  const result = spawnSync('git', ['show', V2_GATE_REF_PATH], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return {
    status: result.status,
    error: result.error ?? undefined,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function readOriginMainV2GateSource(): { ok: true; source: string } | { ok: false; reason: string } {
  const first = gitShowOriginMainV2Gate();
  if (first.error === undefined && first.status === 0 && first.stdout.length > 0) {
    return { ok: true, source: first.stdout };
  }
  const firstDetail = first.error?.message ?? (first.stderr.trim() || `exit ${first.status ?? 'null'}`);
  const fetched = spawnSync('git', ['fetch', '--depth=1', 'origin', 'main'], { encoding: 'utf8' });
  if (fetched.error !== undefined || fetched.status !== 0) {
    const detail = fetched.error?.message ?? ((fetched.stderr ?? '').trim() || `exit ${fetched.status ?? 'null'}`);
    return {
      ok: false,
      reason: `git show ${V2_GATE_REF_PATH} 失败 (${firstDetail}); git fetch --depth=1 origin main 失败 (${detail})`,
    };
  }
  const second = gitShowOriginMainV2Gate();
  if (second.error === undefined && second.status === 0 && second.stdout.length > 0) {
    return { ok: true, source: second.stdout };
  }
  const secondDetail = second.error?.message ?? (second.stderr.trim() || `exit ${second.status ?? 'null'}`);
  return { ok: false, reason: `git show ${V2_GATE_REF_PATH} 失败 (${firstDetail}); fetch 后重试失败 (${secondDetail})` };
}

function registeredMilestones(source: string): ReadonlySet<string> {
  const tableStart = source.indexOf('MILESTONE_EXTRA_CHECK_IDS');
  if (tableStart < 0) return new Set();
  const tableClose = source.indexOf(']);', tableStart);
  const tableText = tableClose < 0 ? source.slice(tableStart) : source.slice(tableStart, tableClose);
  const keys = new Set<string>();
  for (const match of tableText.matchAll(MILESTONE_KEY_PATTERN)) {
    if (match[1] !== undefined) keys.add(match[1]);
  }
  return keys;
}

function main(): number {
  const source = parseArgs(process.argv.slice(2));
  if (source.error !== undefined) {
    const reason = `无法从 ${source.label} 解析里程碑编号（期望 M6 形式）: ${source.error}`;
    console.error(`::error::${reason}`);
    if (source.notifyManager) console.error(managerNotification(reason));
    return 1;
  }
  const milestone = resolveMilestoneFromSubject(source.subject);
  if (milestone === null) {
    const reason = `无法从 ${source.label} 解析里程碑编号（期望 M6 形式）: ${source.subject}`;
    console.error(`::error::${reason}`);
    if (source.notifyManager) console.error(managerNotification(reason));
    return 1;
  }
  if (source.checkRegistration) {
    const registration = readOriginMainV2GateSource();
    if (!registration.ok) {
      console.error(`::warning::里程碑登记检查跳过: ${registration.reason}`);
    } else if (!registeredMilestones(registration.source).has(milestone)) {
      console.error(`::error::里程碑 ${milestone} 未在 origin/main 登记，gate 无法评估；请先合入预登记 PR`);
      return 1;
    }
  }
  const outputFile = process.env.GITHUB_OUTPUT;
  if (outputFile !== undefined && outputFile.length > 0) {
    try {
      appendFileSync(outputFile, `milestone=${milestone}\n`);
    } catch (error) {
      console.error(`::error::写入 GITHUB_OUTPUT 失败: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }
  process.stdout.write(`${milestone}\n`);
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`::error::ci-milestone 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
