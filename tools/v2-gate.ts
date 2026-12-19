export interface CheckResult {
  id: string;
  command: string;
  exitCode: number;
  durationMs: number;
}

export interface ManifestCheck {
  id: string;
  command: string;
  exitCode: number;
  durationMs: number;
  status: 'pass' | 'fail';
}

export interface Manifest {
  milestone: string;
  head: string;
  dirty: boolean;
  generatedAt: string;
  finishedAt: string;
  node: string;
  checks: ManifestCheck[];
}

export interface PrCheck {
  name: string;
  state: string;
}

export interface ManifestMeta {
  milestone: string;
  head: string;
  dirty: boolean;
  generatedAt: string;
  finishedAt: string;
  node: string;
}

export interface GateInput {
  pause: boolean;
  milestone: string;
  manifest: unknown;
  prHead: unknown;
  prChecks: unknown;
  ciRun: unknown;
}

export interface CiRun {
  databaseId: number;
  headSha: string;
  status: string;
  conclusion: string | null;
}

export interface GateVerdict {
  green: boolean;
  reasons: string[];
}

export type ManifestPlan =
  | { ok: true; checks: string[] }
  | {
    ok: false;
    code: 'unsupported-milestone' | 'missing-required-script' | 'unknown-include';
    message: string;
  };

export const CHECK_LABELS: Readonly<Record<string, string>> = {
  'docs:check': '文档与决策检查',
  typecheck: '类型检查',
  lint: '静态分析与 lint',
  test: '测试套件',
  build: '生产构建',
  'smoke:headless': '无头冒烟',
  'smoke:m4': 'M4 浏览器冒烟',
  'smoke:m5': 'M5 浏览器冒烟',
  'smoke:m6': 'M6 浏览器冒烟',
  'smoke:browser': 'M2 浏览器冒烟',
};

export const BASE_CHECK_IDS: readonly string[] = Object.freeze([
  'docs:check',
  'typecheck',
  'lint',
  'test',
  'build',
  'smoke:headless',
  'smoke:m4',
]);

export const MILESTONE_EXTRA_CHECK_IDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['m5.5', Object.freeze([])],
  ['m6', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:browser'])],
]);

const REQUIRED_CHECK_IDS_BY_MILESTONE: ReadonlyMap<string, readonly string[]> = new Map(
  [...MILESTONE_EXTRA_CHECK_IDS].map(([milestone, extra]) => [
    milestone,
    Object.freeze([...BASE_CHECK_IDS, ...extra]),
  ]),
);

export function requiredCheckIds(milestone: string): readonly string[] {
  const required = REQUIRED_CHECK_IDS_BY_MILESTONE.get(milestone);
  if (required === undefined) throw new Error(`未知或不支持的里程碑: ${String(milestone)}`);
  return required;
}

const MILESTONE_SUBJECT_PATTERN = /(?:^|[^A-Za-z0-9])M(\d+(?:\.\d+)?)(?![0-9A-Za-z.])/u;

const ALLOWED_PR_CHECK_STATES: ReadonlySet<string> = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

function checkLabel(id: string): string {
  return Object.hasOwn(CHECK_LABELS, id) ? CHECK_LABELS[id]! : id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function logFileName(id: string): string {
  return `${id.replace(/[^A-Za-z0-9._-]/gu, '-')}.log`;
}

export function planManifestChecks(
  milestone: string,
  includes: readonly string[],
  scripts: Readonly<Record<string, unknown>>,
): ManifestPlan {
  let required: readonly string[];
  try {
    required = requiredCheckIds(milestone);
  } catch {
    return { ok: false, code: 'unsupported-milestone', message: `未知或不支持的里程碑: ${String(milestone)}` };
  }

  const isScript = (name: string): boolean => {
    if (!Object.hasOwn(scripts, name)) return false;
    const value = scripts[name];
    return typeof value === 'string' && value.trim().length > 0;
  };

  const missing = required.filter((id) => !isScript(id));
  if (missing.length > 0) {
    return { ok: false, code: 'missing-required-script', message: `缺少必跑 npm script: ${missing.join(', ')}` };
  }

  const checks = [...required];
  for (const script of includes) {
    if (!isScript(script)) {
      return { ok: false, code: 'unknown-include', message: `未知的 npm script: ${script}` };
    }
    if (!checks.includes(script)) checks.push(script);
  }
  return { ok: true, checks };
}

export function buildManifest(results: readonly CheckResult[], meta: ManifestMeta): Manifest {
  return {
    milestone: meta.milestone,
    head: meta.head,
    dirty: meta.dirty,
    generatedAt: meta.generatedAt,
    finishedAt: meta.finishedAt,
    node: meta.node,
    checks: results.map((result) => ({
      id: result.id,
      command: result.command,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      status: result.exitCode === 0 ? 'pass' : 'fail',
    })),
  };
}

export function renderManifestMd(manifest: Manifest): string {
  const lines = [
    '| ID | 验收项 | 命令 | 结果 | 证据路径 |',
    '|---|---|---|---|---|',
    ...manifest.checks.map((check) => {
      const outcome = check.exitCode === 0 ? '通过 (exit 0)' : `失败 (exit ${check.exitCode})`;
      return `| ${check.id} | ${checkLabel(check.id)} | ${check.command} | ${outcome} | artifacts/${manifest.milestone}/logs/${logFileName(check.id)} |`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

export function resolveMilestoneFromSubject(subject: string): string | null {
  if (typeof subject !== 'string') return null;
  const match = MILESTONE_SUBJECT_PATTERN.exec(subject);
  if (match === null || match[1] === undefined) return null;
  return `m${match[1]}`;
}

export function selectCiRun(runs: unknown, head: unknown): CiRun | null {
  if (!Array.isArray(runs) || typeof head !== 'string' || head.length === 0) return null;
  let best: CiRun | null = null;
  for (const raw of runs) {
    if (!isRecord(raw)) continue;
    const databaseId = raw.databaseId;
    if (typeof databaseId !== 'number' || !Number.isFinite(databaseId)) continue;
    if (raw.headSha !== head) continue;
    const status = typeof raw.status === 'string' ? raw.status : '';
    const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion : null;
    if (best === null || databaseId > best.databaseId) {
      best = { databaseId, headSha: head, status, conclusion };
    }
  }
  return best;
}

export function evaluateGate(input: GateInput): GateVerdict {
  const reasons: string[] = [];
  try {
    const safe = (input ?? {}) as Partial<Record<keyof GateInput, unknown>>;

    if (safe.pause === true) reasons.push('PAUSE 开关存在（~/.hermes/PAUSE）');

    const target = safe.milestone;
    let required: readonly string[] | null = null;
    if (typeof target !== 'string' || target.length === 0) {
      reasons.push('目标 milestone 缺失或不是非空字符串');
    } else {
      try {
        required = requiredCheckIds(target);
      } catch {
        reasons.push(`目标 milestone 不受支持: ${target}`);
      }
    }

    const manifest = safe.manifest;
    let manifestHead: string | null = null;

    if (!isRecord(manifest)) {
      reasons.push('manifest 缺失或不是对象');
    } else {
      const fieldProblems: string[] = [];
      for (const key of ['milestone', 'head', 'generatedAt', 'finishedAt', 'node'] as const) {
        const value = manifest[key];
        if (typeof value !== 'string' || value.length === 0) fieldProblems.push(`${key} 必须是非空字符串`);
      }
      if (typeof manifest.dirty !== 'boolean') fieldProblems.push('dirty 必须是布尔值');
      if (!Array.isArray(manifest.checks)) fieldProblems.push('checks 必须是数组');
      else if (manifest.checks.length === 0) fieldProblems.push('checks 不能为空');
      if (fieldProblems.length > 0) reasons.push(`manifest 字段非法: ${fieldProblems.join('; ')}`);

      manifestHead = typeof manifest.head === 'string' ? manifest.head : null;
      if (manifest.dirty === true) reasons.push('manifest.dirty=true（manifest 不是在干净 head 上产出的）');

      if (
        typeof target === 'string'
        && target.length > 0
        && typeof manifest.milestone === 'string'
        && manifest.milestone.length > 0
        && manifest.milestone !== target
      ) {
        reasons.push(`manifest.milestone (${manifest.milestone}) 与目标 milestone (${target}) 不一致`);
      }

      if (Array.isArray(manifest.checks)) {
        const invalidEntries: string[] = [];
        const consistencyProblems: string[] = [];
        const failedIds: string[] = [];
        const idCounts = new Map<string, number>();
        const seenIds = new Set<string>();

        manifest.checks.forEach((check, index) => {
          if (!isRecord(check)) {
            invalidEntries.push(`#${index} 条目不是对象`);
            return;
          }
          const problems: string[] = [];
          const rawId = check.id;
          const idValid = typeof rawId === 'string' && rawId.length > 0;
          const id = idValid ? (rawId as string) : '';
          const label = idValid ? `#${index} (${id})` : `#${index}`;
          if (!idValid) problems.push('id 必须是非空字符串');
          if (typeof check.command !== 'string' || check.command.length === 0) problems.push('command 必须是非空字符串');
          const exitValid = isFiniteInteger(check.exitCode);
          if (!exitValid) problems.push('exitCode 必须是有限整数');
          if (!isFiniteNonNegativeNumber(check.durationMs)) problems.push('durationMs 必须是有限非负数');
          const statusValid = check.status === 'pass' || check.status === 'fail';
          if (!statusValid) problems.push('status 只能是 pass 或 fail');
          if (problems.length > 0) invalidEntries.push(`${label}: ${problems.join(', ')}`);

          if (idValid) {
            seenIds.add(id);
            idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
          }
          if (statusValid && exitValid) {
            const isPassStatus = check.status === 'pass';
            const isZeroExit = check.exitCode === 0;
            if (isPassStatus !== isZeroExit) {
              consistencyProblems.push(`${idValid ? id : label} (status=${String(check.status)}, exitCode=${String(check.exitCode)})`);
            }
          }
          if (check.status === 'fail') failedIds.push(idValid ? id : label);
        });

        const duplicateIds = [...idCounts.entries()]
          .filter(([, count]) => count > 1)
          .map(([id]) => id);
        if (duplicateIds.length > 0) reasons.push(`manifest.checks 存在重复 id: ${duplicateIds.join(', ')}`);
        if (required !== null) {
          const missing = required.filter((id) => !seenIds.has(id));
          if (missing.length > 0) reasons.push(`manifest.checks 缺少必跑项: ${missing.join(', ')}`);
        }
        if (invalidEntries.length > 0) reasons.push(`manifest.checks 存在非法条目: ${invalidEntries.join('; ')}`);
        if (consistencyProblems.length > 0) {
          reasons.push(`manifest.checks status 与 exitCode 不一致: ${consistencyProblems.join('; ')}`);
        }
        if (failedIds.length > 0) reasons.push(`manifest 检查未通过: ${failedIds.join(', ')}`);
      }
    }

    const prHead = safe.prHead;
    if (typeof prHead !== 'string' || prHead.length === 0) {
      reasons.push('PR head 缺失或不是字符串');
    } else if (manifestHead !== null && manifestHead !== prHead) {
      reasons.push(`manifest.head (${manifestHead}) 与 PR head (${prHead}) 不一致`);
    }

    const prChecks = safe.prChecks;
    if (!Array.isArray(prChecks) || prChecks.length === 0) {
      reasons.push('PR CI 无检查结果（prChecks 缺失或为空）');
    } else {
      const badStates: string[] = [];
      prChecks.forEach((check, index) => {
        if (isRecord(check) && typeof check.state === 'string' && ALLOWED_PR_CHECK_STATES.has(check.state)) return;
        const name = isRecord(check) && typeof check.name === 'string' && check.name.length > 0 ? check.name : `#${index}`;
        const rawState = isRecord(check) ? check.state : check;
        const state = typeof rawState === 'string' && rawState.length > 0 ? rawState : '(空或非字符串)';
        badStates.push(`${name} = ${state}`);
      });
      if (badStates.length > 0) reasons.push(`PR CI 未全绿: ${badStates.join(', ')}`);
    }

    const ciRun = safe.ciRun;
    if (!isRecord(ciRun)) {
      reasons.push('CI run 信息缺失');
    } else {
      const runHead = ciRun.headSha;
      if (typeof runHead !== 'string' || runHead !== prHead) {
        const shownHead = typeof runHead === 'string' ? runHead : String(runHead);
        reasons.push(`CI run headSha (${shownHead}) 与 PR head (${String(prHead)}) 不一致`);
      }
      if (ciRun.status !== 'completed') {
        reasons.push(`CI run 未完成 (status=${String(ciRun.status)})`);
      }
      if (ciRun.conclusion !== 'success') {
        reasons.push(`CI run conclusion 非 success (=${String(ciRun.conclusion)})`);
      }
    }

    return { green: reasons.length === 0, reasons };
  } catch (error) {
    reasons.push(`门禁评估异常: ${error instanceof Error ? error.message : '未知错误'}`);
    return { green: false, reasons };
  }
}
