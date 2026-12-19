import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { resolveMilestoneFromSubject } from './v2-gate';

interface SourceInput {
  label: string;
  subject: string;
  error?: string;
  notifyManager: boolean;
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
      return { label: 'PR_TITLE', subject: '', error: 'PR_TITLE 环境变量缺失或为空', notifyManager: false };
    }
    return { label: 'PR_TITLE', subject: value, notifyManager: false };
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
      return { label: 'git log -1 --format=%s', subject: '', error: `git log 失败: ${detail}`, notifyManager };
    }
    return { label: 'git log -1 --format=%s', subject: (result.stdout ?? '').trim(), notifyManager };
  }

  if (flag === '--subject') {
    if (rest.length !== 1) usage('--subject 需要恰好一个参数');
    return { label: 'subject', subject: rest[0]!, notifyManager: false };
  }

  usage(`未知参数: ${String(flag)}`);
}

function managerNotification(reason: string): string {
  return `::error::Manager 通报: post-merge main CI 无法从 merge commit subject 解析里程碑编号（${reason}）。请检查合并提交 subject（期望形如 "M7: … (#12)"），或按 TESTING.md「Post-merge main CI」执行 Manager 本地 revert + touch ~/.hermes/PAUSE。`;
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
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

if (isEntrypoint()) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`::error::ci-milestone 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
