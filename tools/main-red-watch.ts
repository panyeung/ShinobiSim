import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const MAIN_RED_WATCH_WORKFLOW_FILE = 'ci.yml';
export const MAIN_RED_WATCH_BRANCH = 'main';
export const MAIN_RED_WATCH_RUNS_LIMIT = 20;
export const RED_CONCLUSIONS: readonly string[] = Object.freeze(['failure', 'timed_out', 'startup_failure']);

export interface MainCiRun {
  databaseId: number;
  headSha: string;
  status: string;
  conclusion: string | null;
  url: string;
  displayTitle: string;
}

export type MainCiState = 'green' | 'red' | 'pending' | 'none' | 'unknown' | 'error';

export interface MainCiVerdict {
  state: MainCiState;
  run: MainCiRun | null;
  reasons: string[];
}

export function defaultPauseFile(homeDir: string): string {
  return path.join(homeDir, '.hermes', 'PAUSE');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseMainCiRuns(runs: unknown): MainCiRun[] | null {
  if (!Array.isArray(runs)) return null;
  const parsed: MainCiRun[] = [];
  for (const raw of runs) {
    if (!isRecord(raw)) continue;
    const databaseId = raw.databaseId;
    if (typeof databaseId !== 'number' || !Number.isFinite(databaseId) || !Number.isInteger(databaseId)) continue;
    const headSha = typeof raw.headSha === 'string' ? raw.headSha : '';
    if (headSha.length === 0) continue;
    const status = typeof raw.status === 'string' ? raw.status : '';
    if (status.length === 0) continue;
    const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion : null;
    const url = typeof raw.url === 'string' ? raw.url : '';
    const displayTitle = typeof raw.displayTitle === 'string' ? raw.displayTitle : '';
    parsed.push({ databaseId, headSha, status, conclusion, url, displayTitle });
  }
  parsed.sort((left, right) => right.databaseId - left.databaseId);
  return parsed;
}

export function evaluateMainCiRuns(runs: unknown): MainCiVerdict {
  const parsed = parseMainCiRuns(runs);
  if (parsed === null) return { state: 'error', run: null, reasons: ['main CI run 列表不是数组'] };
  if (parsed.length === 0) {
    return { state: 'none', run: null, reasons: ['未发现 main CI 运行记录（branch main, event push）'] };
  }
  const completed = parsed.filter((run) => run.status === 'completed');
  if (completed.length === 0) {
    const newest = parsed[0]!;
    return {
      state: 'pending',
      run: newest,
      reasons: [`main CI 尚未完成: run ${newest.databaseId} status=${newest.status}`],
    };
  }
  const newest = completed[0]!;
  if (newest.conclusion !== null && RED_CONCLUSIONS.includes(newest.conclusion)) {
    return {
      state: 'red',
      run: newest,
      reasons: [`main CI 红: run ${newest.databaseId} conclusion=${newest.conclusion} head=${newest.headSha}`],
    };
  }
  if (newest.conclusion === 'success') {
    return {
      state: 'green',
      run: newest,
      reasons: [`main CI 绿: run ${newest.databaseId} head=${newest.headSha}`],
    };
  }
  return {
    state: 'unknown',
    run: newest,
    reasons: [`main CI 最新已完成 run 结论未知: run ${newest.databaseId} conclusion=${String(newest.conclusion)} head=${newest.headSha}`],
  };
}

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npx tsx tools/main-red-watch.ts [--pause-file <path>]');
  process.exit(2);
}

function parseArgs(args: readonly string[]): { pauseFile?: string } {
  const options: { pauseFile?: string } = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--pause-file') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith('--')) usage('--pause-file 需要一个路径');
      options.pauseFile = value;
      index += 1;
    } else {
      usage(`未知参数: ${arg}`);
    }
  }
  return options;
}

type RunListResult = { ok: true; runs: unknown } | { ok: false; reason: string };

function fetchMainCiRuns(): RunListResult {
  const result = spawnSync(
    'gh',
    [
      'run', 'list',
      `--workflow=${MAIN_RED_WATCH_WORKFLOW_FILE}`,
      '--branch', MAIN_RED_WATCH_BRANCH,
      '--event', 'push',
      '--limit', String(MAIN_RED_WATCH_RUNS_LIMIT),
      '--json', 'databaseId,headSha,status,conclusion,url,displayTitle',
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.error || result.status !== 0) {
    const detail = result.error !== undefined
      ? result.error.message
      : ((result.stderr ?? '').trim() || `exit ${result.status ?? 'null'}`);
    return { ok: false, reason: detail };
  }
  try {
    return { ok: true, runs: JSON.parse((result.stdout ?? '').trim().length > 0 ? (result.stdout ?? '') : 'null') as unknown };
  } catch (error) {
    return { ok: false, reason: `gh run list 输出不是合法 JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function main(argv: readonly string[]): number {
  const options = parseArgs(argv);
  const pauseFile = options.pauseFile ?? defaultPauseFile(os.homedir());

  const listed = fetchMainCiRuns();
  if (!listed.ok) {
    console.error(`::error::main-red-watch: gh run list 失败: ${listed.reason}`);
    console.error('PAUSE 未置位：看护无法读取 main CI 状态，请人工检查 gh 认证/网络后重跑 npx tsx tools/main-red-watch.ts');
    return 1;
  }

  const verdict = evaluateMainCiRuns(listed.runs);
  if (verdict.state === 'green' || verdict.state === 'pending' || verdict.state === 'none') {
    console.log(`main-red-watch: ${verdict.reasons[0]}`);
    return 0;
  }

  if (verdict.state === 'red') {
    const run = verdict.run!;
    const urlPart = run.url.length > 0 ? ` ${run.url}` : '';
    try {
      mkdirSync(path.dirname(pauseFile), { recursive: true });
      writeFileSync(
        pauseFile,
        `main CI red: run ${run.databaseId} head ${run.headSha} conclusion ${String(run.conclusion)} at ${new Date().toISOString()}\n`,
        'utf8',
      );
    } catch (error) {
      console.error(`::error::main-red-watch: main CI 红（run ${run.databaseId}）但写入 PAUSE 失败: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`Manager 通报: main 分支 CI 红（run ${run.databaseId}，${run.url}）；PAUSE 未置位，请手工 touch ~/.hermes/PAUSE。`);
      return 1;
    }
    console.error(`::error::${verdict.reasons[0]}${urlPart}`);
    console.log(`PAUSE 已置位: ${pauseFile}`);
    console.log(`Manager 通报: main 分支 CI 红（run ${run.databaseId}，${run.url}）。已 touch ~/.hermes/PAUSE；请按 TESTING.md「Post-merge main CI」检查 revert PR 或执行 Manager 本地 revert，修复后 rm ~/.hermes/PAUSE。`);
    return 1;
  }

  console.error(`::error::main-red-watch: ${verdict.reasons.join('; ')}`);
  console.error('PAUSE 未置位；请人工检查 main CI 状态后重跑 npx tsx tools/main-red-watch.ts');
  return 1;
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isEntrypoint()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::main-red-watch 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
