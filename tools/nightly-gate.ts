import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const NIGHTLY_WORKFLOW_FILE = 'nightly.yml';
export const NIGHTLY_WORKFLOW_PATH = `.github/workflows/${NIGHTLY_WORKFLOW_FILE}`;
export const NIGHTLY_BOOTSTRAP_NOTICE = 'bootstrap: nightly workflow not on default branch; first-introduction PR only; nightly dimension NOT_APPLICABLE (not PASS)';
export const NIGHTLY_ARTIFACT_NAME = 'nightly-result';
export const NIGHTLY_RESULT_FILE = 'nightly-result.json';
export const NIGHTLY_REQUIRED_TASKS: readonly string[] = Object.freeze([
  'golden:run',
  'mutation:report',
  'mutation:report:m7',
  'mutation:report:m8',
]);
export const NIGHTLY_FRESHNESS_WINDOW_HOURS = 26;
export const NIGHTLY_DISPATCH_TIMEOUT_MINUTES = 45;
export const NIGHTLY_POLL_INTERVAL_MS = 60_000;

const NIGHTLY_MAX_RUNS_TO_INSPECT = 3;

export interface NightlyTaskStatus {
  exitCode: number;
  durationMs: number;
}

export interface NightlyTaskRecord {
  id: string;
  command: string;
  status: 'pass' | 'fail' | 'not-run';
  exitCode: number | null;
  durationMs: number;
  log: string;
}

export interface NightlyResult {
  workflow: 'nightly';
  head: string;
  finishedAt: string;
  ok: boolean;
  missingScripts: string[];
  tasks: NightlyTaskRecord[];
}

export type NightlyFreshnessStatus = 'fresh' | 'missing' | 'stale' | 'failed' | 'invalid';

export interface NightlyFreshnessInput {
  result: unknown;
  prHead: unknown;
  mainHead?: unknown;
  nowMs: number;
  windowHours?: number;
}

export interface NightlyFreshnessVerdict {
  status: NightlyFreshnessStatus;
  ok: boolean;
  reasons: string[];
}

export interface NightlyRunSummary {
  databaseId: number;
  headSha: string;
  status: string;
  conclusion: string | null;
}

export interface NightlyCommandResult {
  exitStatus: number | null;
  stderr: string;
  spawnError: string | undefined;
}

export type NightlyGhResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string; command?: NightlyCommandResult };

export interface DefaultBranchInfo {
  nameWithOwner: string;
  defaultBranch: string;
  headSha: string;
}

export interface NightlyGateDeps {
  prHead: string | null;
  headRefName: string | null;
  mainHead?: string | null;
  windowHours?: number;
  now: () => number;
  sleep: (ms: number) => void;
  timeoutMs: number;
  pollMs: number;
  listRuns: () => NightlyGhResult<unknown>;
  downloadResult: (runId: number) => NightlyGhResult<unknown>;
  dispatch: (refName: string) => NightlyGhResult<void>;
  bootstrap: boolean;
  resolveDefaultBranch: () => NightlyGhResult<DefaultBranchInfo>;
  probeMainTree: (commit: string, filePath: string) => NightlyGhResult<{ present: boolean }>;
  probeHeadBlob: (commit: string, filePath: string) => NightlyGhResult<'blob' | 'other'>;
  prAddedPaths: readonly string[] | null;
}

export type NightlyGateStatus = 'pass' | 'fail' | 'not-applicable';

export interface NightlyGateOutcome {
  status: NightlyGateStatus;
  ok: boolean;
  reasons: string[];
  source?: string;
  dispatched: boolean;
  runId?: number;
  notice?: string;
  repo?: string;
  defaultBranch?: string;
  mainSha?: string;
  prHeadSha?: string;
}

export interface NightlyBootstrapAudit {
  repo?: string;
  defaultBranch?: string;
  mainSha?: string;
  prHeadSha?: string;
}

export function formatNightlyBootstrapAudit(outcome: NightlyBootstrapAudit): string {
  return `bootstrap: nightly audit: repo=${outcome.repo ?? ''} default_branch=${outcome.defaultBranch ?? ''} main_sha=${outcome.mainSha ?? ''} pr_head_sha=${outcome.prHeadSha ?? ''}`;
}

const REPO_NAME_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u;
const WORKFLOW_FILE_PATTERN = /^[A-Za-z0-9._-]+$/u;

export function isExactDefaultBranchWorkflowMissing(
  command: NightlyCommandResult | undefined,
  workflowFile: string,
  nameWithOwner: string,
): boolean {
  if (!isRecord(command)) return false;
  if (typeof workflowFile !== 'string' || !WORKFLOW_FILE_PATTERN.test(workflowFile)) return false;
  if (typeof nameWithOwner !== 'string' || !REPO_NAME_PATTERN.test(nameWithOwner)) return false;
  if (command.spawnError !== undefined) return false;
  if (command.exitStatus !== 1) return false;
  if (typeof command.stderr !== 'string') return false;
  const phrase = `HTTP 404: workflow ${workflowFile} not found on the default branch`;
  const url = `https://api.github.com/repos/${nameWithOwner}/actions/workflows/${workflowFile}`;
  return command.stderr.includes(phrase) && command.stderr.includes(url);
}

export function nightlyBlockingReasons(outcome: unknown): string[] {
  if (!isRecord(outcome)) return ['nightly: 状态非法，fail-closed'];
  if (outcome.status === 'pass' || outcome.status === 'not-applicable') return [];
  const reasons = Array.isArray(outcome.reasons)
    ? outcome.reasons.filter((reason): reason is string => typeof reason === 'string' && reason.length > 0)
    : [];
  return reasons.length > 0 ? reasons : ['nightly: 状态非法，fail-closed'];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nightlyBaseName(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]/gu, '-');
}

export function missingNightlyScripts(scripts: Readonly<Record<string, unknown>>): string[] {
  return NIGHTLY_REQUIRED_TASKS.filter((id) => {
    if (!Object.hasOwn(scripts, id)) return true;
    const value = scripts[id];
    return typeof value !== 'string' || value.trim().length === 0;
  });
}

export function buildNightlyResult(options: {
  head: string;
  finishedAt: string;
  scripts: Readonly<Record<string, unknown>>;
  taskStatus: Readonly<Record<string, NightlyTaskStatus | undefined>>;
}): NightlyResult {
  const tasks: NightlyTaskRecord[] = NIGHTLY_REQUIRED_TASKS.map((id) => {
    const observed = options.taskStatus[id];
    let status: NightlyTaskRecord['status'] = 'not-run';
    let exitCode: number | null = null;
    let durationMs = 0;
    if (observed !== undefined) {
      exitCode = observed.exitCode;
      durationMs = observed.durationMs;
      status = observed.exitCode === 0 ? 'pass' : 'fail';
    }
    return {
      id,
      command: `npm run ${id}`,
      status,
      exitCode,
      durationMs,
      log: `logs/${nightlyBaseName(id)}.log`,
    };
  });
  const missingScripts = missingNightlyScripts(options.scripts);
  const ok = missingScripts.length === 0
    && tasks.every((task) => task.status === 'pass' && task.exitCode === 0);
  return {
    workflow: 'nightly',
    head: options.head,
    finishedAt: options.finishedAt,
    ok,
    missingScripts,
    tasks,
  };
}

export function evaluateNightlyFreshness(input: NightlyFreshnessInput): NightlyFreshnessVerdict {
  const reasons: string[] = [];
  try {
    const safe = (input ?? {}) as Partial<NightlyFreshnessInput>;
    const result = safe.result;
    if (result === null || result === undefined) {
      return { status: 'missing', ok: false, reasons: ['nightly 结果缺失'] };
    }

    const prHead = typeof safe.prHead === 'string' && safe.prHead.length > 0 ? safe.prHead : null;
    const mainHead = typeof safe.mainHead === 'string' && safe.mainHead.length > 0 ? safe.mainHead : null;
    const acceptedHeads = [prHead, mainHead].filter((head): head is string => head !== null);
    const nowMs = typeof safe.nowMs === 'number' && Number.isFinite(safe.nowMs) ? safe.nowMs : Date.now();
    const windowHours = typeof safe.windowHours === 'number' && Number.isFinite(safe.windowHours) && safe.windowHours >= 0
      ? safe.windowHours
      : NIGHTLY_FRESHNESS_WINDOW_HOURS;

    let invalid = false;
    let stale = false;
    let failed = false;

    if (acceptedHeads.length === 0) {
      invalid = true;
      reasons.push('PR head 缺失或不是非空字符串');
    }

    if (!isRecord(result)) {
      return { status: 'invalid', ok: false, reasons: [...reasons, 'nightly 结果不是对象'] };
    }

    const shapeProblems: string[] = [];
    if (result.workflow !== 'nightly') shapeProblems.push('workflow 必须是 nightly');
    const resultHead = typeof result.head === 'string' && result.head.length > 0 ? result.head : null;
    if (resultHead === null) shapeProblems.push('head 必须是非空字符串');
    let finishedAtMs: number | null = null;
    if (typeof result.finishedAt !== 'string' || result.finishedAt.length === 0) {
      shapeProblems.push('finishedAt 必须是非空字符串');
    } else {
      const parsed = Date.parse(result.finishedAt);
      if (!Number.isFinite(parsed)) shapeProblems.push('finishedAt 不是合法时间');
      else finishedAtMs = parsed;
    }
    if (typeof result.ok !== 'boolean') shapeProblems.push('ok 必须是布尔值');
    if (!Array.isArray(result.missingScripts) || result.missingScripts.some((id) => typeof id !== 'string')) {
      shapeProblems.push('missingScripts 必须是字符串数组');
    }
    if (!Array.isArray(result.tasks)) shapeProblems.push('tasks 必须是数组');
    if (shapeProblems.length > 0) {
      invalid = true;
      reasons.push(`nightly 结果字段非法: ${shapeProblems.join('; ')}`);
    }

    if (resultHead !== null && acceptedHeads.length > 0 && !acceptedHeads.includes(resultHead)) {
      stale = true;
      reasons.push(`nightly head 不匹配: 结果 head (${resultHead}) 不属于可接受 heads (${acceptedHeads.join(', ')})；请重跑 nightly`);
    }

    if (resultHead !== null && finishedAtMs !== null) {
      const ageMs = nowMs - finishedAtMs;
      const windowMs = windowHours * 3_600_000;
      if (ageMs < 0) {
        invalid = true;
        reasons.push('nightly finishedAt 晚于当前时间');
      } else if (ageMs > windowMs) {
        stale = true;
        reasons.push(`nightly 结果已过期（${resultHead} 自 finishedAt 起 ${Math.round(ageMs / 60_000)} 分钟 > ${windowHours} 小时窗口）；请重跑 nightly`);
      }
    }

    if (Array.isArray(result.tasks)) {
      const entries = result.tasks;
      const idCounts = new Map<string, number>();
      for (const entry of entries) {
        if (isRecord(entry) && typeof entry.id === 'string' && entry.id.length > 0) {
          idCounts.set(entry.id, (idCounts.get(entry.id) ?? 0) + 1);
        }
      }
      const duplicateIds = [...idCounts.entries()]
        .filter(([, count]) => count > 1)
        .map(([id]) => id);
      if (duplicateIds.length > 0) {
        invalid = true;
        reasons.push(`nightly 结果任务重复: ${duplicateIds.join(', ')}`);
      }
      for (const id of NIGHTLY_REQUIRED_TASKS) {
        const matches = entries.filter((entry) => isRecord(entry) && entry.id === id);
        if (matches.length === 0) {
          failed = true;
          reasons.push(`nightly 结果缺少任务: ${id}`);
          continue;
        }
        if (matches.length > 1) continue;
        const task = matches[0];
        if (!isRecord(task)) {
          failed = true;
          reasons.push(`nightly 任务条目非法: ${id}`);
          continue;
        }
        if (task.status !== 'pass' || task.exitCode !== 0) {
          failed = true;
          reasons.push(`nightly 任务未通过: ${id} (status=${String(task.status)}, exitCode=${String(task.exitCode)})`);
        }
      }
    }

    if (Array.isArray(result.missingScripts)) {
      const missing = result.missingScripts.filter((id): id is string => typeof id === 'string');
      if (missing.length > 0) {
        failed = true;
        reasons.push(`nightly 缺少 script: ${missing.join(', ')}`);
      }
    }
    if (result.ok !== true) {
      failed = true;
      reasons.push('nightly 结果 ok 非 true');
    }

    let status: NightlyFreshnessStatus;
    if (invalid) status = 'invalid';
    else if (stale) status = 'stale';
    else if (failed) status = 'failed';
    else status = 'fresh';
    return { status, ok: status === 'fresh', reasons };
  } catch (error) {
    reasons.push(`nightly 评估异常: ${error instanceof Error ? error.message : '未知错误'}`);
    return { status: 'invalid', ok: false, reasons };
  }
}

export function parseNightlyRuns(runs: unknown): NightlyRunSummary[] | null {
  if (!Array.isArray(runs)) return null;
  const parsed: NightlyRunSummary[] = [];
  for (const raw of runs) {
    if (!isRecord(raw)) continue;
    const databaseId = raw.databaseId;
    if (typeof databaseId !== 'number' || !Number.isFinite(databaseId) || !Number.isInteger(databaseId)) continue;
    const headSha = typeof raw.headSha === 'string' ? raw.headSha : '';
    if (headSha.length === 0) continue;
    const status = typeof raw.status === 'string' ? raw.status : '';
    if (status.length === 0) continue;
    const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion : null;
    parsed.push({ databaseId, headSha, status, conclusion });
  }
  parsed.sort((left, right) => right.databaseId - left.databaseId);
  return parsed;
}

function rerunHint(headRefName: string | null): string {
  return headRefName !== null
    ? `请重跑: gh workflow run ${NIGHTLY_WORKFLOW_FILE} --ref ${headRefName}`
    : '请重跑 nightly workflow';
}

type BootstrapEvaluation =
  | { applicable: true; repo: string; defaultBranch: string; mainSha: string }
  | { applicable: false; extraReasons: string[] };

function evaluateNightlyBootstrap(
  deps: NightlyGateDeps,
  prHead: string,
  mainHead: string | null,
  first: { ok: false; reason: string; command?: NightlyCommandResult },
): BootstrapEvaluation {
  if (deps.bootstrap !== true) return { applicable: false, extraReasons: [] };
  const branch: unknown = deps.resolveDefaultBranch();
  if (!isRecord(branch) || branch.ok !== true) {
    const reason = isRecord(branch) && typeof branch.reason === 'string' ? branch.reason : '未知错误';
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: 默认分支查询失败 (${reason})`],
    };
  }
  const info: unknown = branch.value;
  const nameWithOwner = isRecord(info) && typeof info.nameWithOwner === 'string' ? info.nameWithOwner : '';
  const defaultBranch = isRecord(info) && typeof info.defaultBranch === 'string' ? info.defaultBranch : '';
  const headSha = isRecord(info) && typeof info.headSha === 'string' ? info.headSha : '';
  if (!REPO_NAME_PATTERN.test(nameWithOwner) || defaultBranch.length === 0 || !/^[0-9a-f]{7,64}$/u.test(headSha)) {
    return {
      applicable: false,
      extraReasons: ['nightly bootstrap 例外不适用: 默认分支查询字段缺失或畸形'],
    };
  }
  if (defaultBranch !== 'main') {
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: default branch 是 ${defaultBranch} 而非 main`],
    };
  }
  if (mainHead === null || headSha !== mainHead) {
    return {
      applicable: false,
      extraReasons: [
        `nightly bootstrap 例外不适用: origin/main (${mainHead ?? '缺失'}) 与默认分支 head (${headSha}) 不一致；请更新 origin/main ref 后重跑`,
      ],
    };
  }
  const added = deps.prAddedPaths;
  if (!Array.isArray(added) || !added.includes(NIGHTLY_WORKFLOW_PATH)) {
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: 已解析 PR diff 未把 ${NIGHTLY_WORKFLOW_PATH} 判为新增`],
    };
  }
  const mainTree: unknown = deps.probeMainTree(headSha, NIGHTLY_WORKFLOW_PATH);
  if (!isRecord(mainTree) || mainTree.ok !== true) {
    const reason = isRecord(mainTree) && typeof mainTree.reason === 'string' ? mainTree.reason : '未知错误';
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: 默认分支文件树探测失败 (${reason})`],
    };
  }
  if (!isRecord(mainTree.value) || mainTree.value.present !== false) {
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: 默认分支已存在 ${NIGHTLY_WORKFLOW_PATH} 或探测结果未知`],
    };
  }
  const headBlob: unknown = deps.probeHeadBlob(prHead, NIGHTLY_WORKFLOW_PATH);
  if (!isRecord(headBlob) || headBlob.ok !== true) {
    const reason = isRecord(headBlob) && typeof headBlob.reason === 'string' ? headBlob.reason : '未知错误';
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: PR head 对象缺失或探测失败 (${reason})`],
    };
  }
  if (headBlob.value !== 'blob') {
    return {
      applicable: false,
      extraReasons: [`nightly bootstrap 例外不适用: PR head 的 ${NIGHTLY_WORKFLOW_PATH} 不是普通 blob (${String(headBlob.value)})`],
    };
  }
  if (!isExactDefaultBranchWorkflowMissing(first.command, NIGHTLY_WORKFLOW_FILE, nameWithOwner)) {
    return {
      applicable: false,
      extraReasons: ['nightly bootstrap 例外不适用: 失败命令不是该仓库默认分支缺少 workflow 的精确 404'],
    };
  }
  return { applicable: true, repo: nameWithOwner, defaultBranch, mainSha: headSha };
}

function failOutcome(reasons: string[], dispatched: boolean, runId?: number): NightlyGateOutcome {
  return runId === undefined
    ? { status: 'fail', ok: false, reasons, dispatched }
    : { status: 'fail', ok: false, reasons, dispatched, runId };
}

function passOutcome(source: string, dispatched: boolean, runId: number): NightlyGateOutcome {
  return { status: 'pass', ok: true, reasons: [], source, dispatched, runId };
}

export function ensureNightlyFreshness(deps: NightlyGateDeps): NightlyGateOutcome {
  const prHead = typeof deps.prHead === 'string' && deps.prHead.length > 0 ? deps.prHead : null;
  const headRefName = typeof deps.headRefName === 'string' && deps.headRefName.length > 0 ? deps.headRefName : null;
  const mainHead = typeof deps.mainHead === 'string' && deps.mainHead.length > 0 ? deps.mainHead : null;
  if (prHead === null) {
    return failOutcome(['nightly: PR head 缺失，无法校验 nightly 结果'], false);
  }
  const acceptedHeads = mainHead === null ? [prHead] : [prHead, mainHead];
  const evaluate = (result: unknown): NightlyFreshnessVerdict => evaluateNightlyFreshness({
    result,
    prHead,
    mainHead,
    nowMs: deps.now(),
    windowHours: deps.windowHours,
  });
  const hint = rerunHint(headRefName);

  const first = deps.listRuns();
  if (!first.ok) {
    const bootstrap = evaluateNightlyBootstrap(deps, prHead, mainHead, first);
    if (bootstrap.applicable) {
      return {
        status: 'not-applicable',
        ok: false,
        reasons: [],
        dispatched: false,
        notice: NIGHTLY_BOOTSTRAP_NOTICE,
        repo: bootstrap.repo,
        defaultBranch: bootstrap.defaultBranch,
        mainSha: bootstrap.mainSha,
        prHeadSha: prHead,
      };
    }
    return failOutcome([`nightly: ${first.reason}`, ...bootstrap.extraReasons], false);
  }
  const runs = parseNightlyRuns(first.value);
  if (runs === null) {
    return failOutcome(['nightly: gh run list 返回值不是运行记录数组'], false);
  }

  const completed = runs.filter((run) => run.status === 'completed');
  const relevant = completed.filter((run) => acceptedHeads.includes(run.headSha));
  const completedSuccess = relevant.filter((run) => run.conclusion === 'success');
  if (completedSuccess.length > 0) {
    const failureReasons: string[] = [];
    for (const run of completedSuccess.slice(0, NIGHTLY_MAX_RUNS_TO_INSPECT)) {
      const downloaded = deps.downloadResult(run.databaseId);
      if (!downloaded.ok) {
        failureReasons.push(`nightly run ${run.databaseId} 结果读取失败: ${downloaded.reason}`);
        continue;
      }
      const verdict = evaluate(downloaded.value);
      if (verdict.ok) {
        return passOutcome(`nightly run ${run.databaseId} artifact ${NIGHTLY_ARTIFACT_NAME}`, false, run.databaseId);
      }
      failureReasons.push(`nightly run ${run.databaseId}: ${verdict.reasons.join('; ')}`);
    }
    return failOutcome([...failureReasons, hint], false);
  }

  const relevantFailed = relevant.filter((run) => run.status === 'completed' && run.conclusion !== 'success');
  if (relevantFailed.length > 0) {
    const newest = relevantFailed[0]!;
    return failOutcome([
      `nightly run ${newest.databaseId} 未通过 (head=${newest.headSha}, conclusion=${String(newest.conclusion)})`,
      hint,
    ], false, newest.databaseId);
  }

  if (completed.length > 0) {
    const newest = completed[0]!;
    return failOutcome([
      `nightly head 不匹配: 最新结果 head=${newest.headSha} 不属于可接受 heads (${acceptedHeads.join(', ')})`,
      hint,
    ], false, newest.databaseId);
  }

  if (headRefName === null) {
    return failOutcome(['nightly 结果缺失且缺少 PR head branch 名，无法 workflow_dispatch'], false);
  }

  const baseline = runs.reduce((max, run) => Math.max(max, run.databaseId), 0);
  const dispatchResult = deps.dispatch(headRefName);
  if (!dispatchResult.ok) {
    return failOutcome([`nightly 结果缺失，workflow_dispatch 失败: ${dispatchResult.reason}`], true);
  }

  const start = deps.now();
  while (true) {
    if (deps.now() - start >= deps.timeoutMs) {
      return failOutcome([
        `nightly 等待超时（${Math.round(deps.timeoutMs / 1000)}s）：已 workflow_dispatch 但未在期限内得到完成结果`,
        hint,
      ], true);
    }
    deps.sleep(deps.pollMs);
    const listed = deps.listRuns();
    if (!listed.ok) {
      return failOutcome([`nightly: 等待期间 ${listed.reason}`], true);
    }
    const later = parseNightlyRuns(listed.value);
    if (later === null) {
      return failOutcome(['nightly: 等待期间 gh run list 返回值不是数组'], true);
    }
    const newCompleted = later.filter((run) => run.databaseId > baseline && run.status === 'completed');
    if (newCompleted.length === 0) continue;
    const newest = newCompleted[0]!;
    if (newest.conclusion !== 'success') {
      return failOutcome([
        `nightly run ${newest.databaseId} 未通过 (conclusion=${String(newest.conclusion)})`,
        hint,
      ], true, newest.databaseId);
    }
    const downloaded = deps.downloadResult(newest.databaseId);
    if (!downloaded.ok) {
      return failOutcome([`nightly run ${newest.databaseId} 结果读取失败: ${downloaded.reason}`], true, newest.databaseId);
    }
    const verdict = evaluate(downloaded.value);
    if (verdict.ok) {
      return passOutcome(
        `nightly run ${newest.databaseId} artifact ${NIGHTLY_ARTIFACT_NAME} (dispatched)`,
        true,
        newest.databaseId,
      );
    }
    return failOutcome([...verdict.reasons, hint], true, newest.databaseId);
  }
}

function readPackageScripts(cwd: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) as unknown;
    if (!isRecord(parsed)) return null;
    if (!isRecord(parsed.scripts)) return {};
    return parsed.scripts;
  } catch {
    return null;
  }
}

function readTaskStatus(outDir: string, id: string): NightlyTaskStatus | undefined {
  const statusPath = path.join(outDir, 'status', `${nightlyBaseName(id)}.status`);
  if (!existsSync(statusPath)) return undefined;
  try {
    const parts = readFileSync(statusPath, 'utf8').trim().split(/\s+/u);
    const exitCode = Number(parts[0]);
    const seconds = Number(parts[1]);
    if (!Number.isInteger(exitCode)) return { exitCode: 1, durationMs: 0 };
    if (!Number.isFinite(seconds) || seconds < 0) {
      return { exitCode: exitCode === 0 ? 1 : exitCode, durationMs: 0 };
    }
    return { exitCode, durationMs: Math.round(seconds * 1000) };
  } catch {
    return { exitCode: 1, durationMs: 0 };
  }
}

function resolveGitHead(cwd: string): string {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) return '';
  return (result.stdout ?? '').trim();
}

function parseOutArg(args: readonly string[]): string | null {
  if (args.length !== 2 || args[0] !== '--out') return null;
  const value = args[1];
  if (value === undefined || value.length === 0) return null;
  return value;
}

function usage(): never {
  process.stderr.write('Usage: tsx tools/nightly-gate.ts <verify-scripts | record --out <dir>>\n');
  process.exit(2);
}

function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  const cwd = process.cwd();
  if (command === 'verify-scripts') {
    const scripts = readPackageScripts(cwd);
    if (scripts === null) {
      console.log('无法读取 package.json scripts');
      return 1;
    }
    const missing = missingNightlyScripts(scripts);
    if (missing.length > 0) {
      console.log(`缺失 nightly 必跑 script: ${missing.join(', ')}`);
      return 1;
    }
    console.log(`nightly scripts ok: ${NIGHTLY_REQUIRED_TASKS.join(', ')}`);
    return 0;
  }
  if (command === 'record') {
    const out = parseOutArg(rest);
    if (out === null) usage();
    const outDir = path.resolve(cwd, out);
    mkdirSync(outDir, { recursive: true });
    const scripts = readPackageScripts(cwd) ?? {};
    const taskStatus: Record<string, NightlyTaskStatus | undefined> = {};
    for (const id of NIGHTLY_REQUIRED_TASKS) taskStatus[id] = readTaskStatus(outDir, id);
    const head = resolveGitHead(cwd);
    const result = buildNightlyResult({
      head,
      finishedAt: new Date().toISOString(),
      scripts,
      taskStatus,
    });
    const finalResult: NightlyResult = { ...result, ok: result.ok && head.length > 0 };
    writeFileSync(path.join(outDir, NIGHTLY_RESULT_FILE), `${JSON.stringify(finalResult, null, 2)}\n`);
    const passCount = finalResult.tasks.filter((task) => task.status === 'pass').length;
    console.log(`nightly result: ok=${String(finalResult.ok)} head=${head.length > 0 ? head : '(missing)'} tasks=${passCount}/${finalResult.tasks.length} missingScripts=[${finalResult.missingScripts.join(', ')}]`);
    if (head.length === 0) console.log('无法记录 head: git rev-parse HEAD 失败');
    return finalResult.ok ? 0 : 1;
  }
  usage();
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isEntrypoint()) {
  process.exitCode = main(process.argv.slice(2));
}
