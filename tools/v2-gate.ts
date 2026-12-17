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
  manifest: unknown;
  prHead: unknown;
  prChecks: unknown;
}

export interface GateVerdict {
  green: boolean;
  reasons: string[];
}

export const CHECK_LABELS: Readonly<Record<string, string>> = {
  'docs:check': '文档与决策检查',
  typecheck: '类型检查',
  lint: '静态分析与 lint',
  test: '测试套件',
  build: '生产构建',
  'smoke:headless': '无头冒烟',
  'smoke:m4': 'M4 浏览器冒烟',
  'smoke:m5': 'M5 浏览器冒烟',
};

const ALLOWED_PR_CHECK_STATES: ReadonlySet<string> = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

function checkLabel(id: string): string {
  return Object.hasOwn(CHECK_LABELS, id) ? CHECK_LABELS[id]! : id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
      return `| ${check.id} | ${checkLabel(check.id)} | ${check.command} | ${outcome} | artifacts/${manifest.milestone}/logs/${check.id}.log |`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

export function evaluateGate(input: GateInput): GateVerdict {
  const reasons: string[] = [];
  try {
    const safe = (input ?? {}) as Partial<Record<keyof GateInput, unknown>>;

    if (safe.pause === true) reasons.push('PAUSE 开关存在（~/.hermes/PAUSE）');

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

      if (Array.isArray(manifest.checks)) {
        const invalidChecks: string[] = [];
        const failedIds: string[] = [];
        manifest.checks.forEach((check, index) => {
          if (
            !isRecord(check)
            || typeof check.id !== 'string'
            || check.id.length === 0
            || (check.status !== 'pass' && check.status !== 'fail')
          ) {
            invalidChecks.push(`#${index}`);
            return;
          }
          if (check.status !== 'pass') failedIds.push(check.id);
        });
        if (invalidChecks.length > 0) reasons.push(`manifest.checks 存在非法条目: ${invalidChecks.join(', ')}`);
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

    return { green: reasons.length === 0, reasons };
  } catch (error) {
    reasons.push(`门禁评估异常: ${error instanceof Error ? error.message : '未知错误'}`);
    return { green: false, reasons };
  }
}
