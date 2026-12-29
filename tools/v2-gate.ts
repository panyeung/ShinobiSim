import { createRequire } from 'node:module';
import path from 'node:path';

import type * as TypeScript from 'typescript';

type TypeScriptModule = typeof TypeScript;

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
  'smoke:m7': 'M7 浏览器冒烟',
  'smoke:m8': 'M8 浏览器冒烟',
  'smoke:m9': 'M9 浏览器冒烟',
  'smoke:m10': 'M10 浏览器冒烟',
  'smoke:m11': 'M11 浏览器冒烟',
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
  ['m7', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:browser'])],
  ['m8', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:browser'])],
  ['m9', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:m9', 'smoke:browser'])],
  ['m10', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:m9', 'smoke:m10', 'smoke:browser'])],
  ['m11', Object.freeze(['smoke:m5', 'smoke:m6', 'smoke:m7', 'smoke:m8', 'smoke:m9', 'smoke:m10', 'smoke:m11', 'smoke:browser'])],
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

export interface DiffHunk {
  additions: string[];
  deletions: string[];
}

export type DiffFileStatus = 'added' | 'deleted' | 'modified' | 'renamed';

export interface DiffFileChange {
  oldPath: string | null;
  newPath: string | null;
  status: DiffFileStatus;
  hunks: DiffHunk[];
}

export const BOOTSTRAP_NOTICE = 'bootstrap: main tools pre-v2 → evaluating with PR-head tools';

export const PROTECTED_APPROVAL_LINES = Object.freeze([
  'architect: change-approved',
  'manager: gate-change-approved',
] as const);

export interface ProtectedAudit {
  required: boolean;
  touched: string[];
  missing: string[];
  ok: boolean;
}

export interface TestIntegrityVerdict {
  ok: boolean;
  violations: string[];
}

export interface GateV2Input extends GateInput {
  prDiff: unknown;
  prComments: unknown;
  prDescription: unknown;
  bootstrap: boolean;
}

export function hasV2Contract(v2GateSource: string): boolean {
  if (typeof v2GateSource !== 'string') return false;
  return /\bexport\s+(?:async\s+)?(?:function|const|let|var|class)\s+requiredCheckIds\b|\bexport\s*\{[^}]*\brequiredCheckIds\b[^}]*\}/u
    .test(v2GateSource);
}

export function isProtectedPath(file: string): boolean {
  if (typeof file !== 'string') return false;
  const normalized = file.replaceAll('\\', '/').replace(/^\.\//u, '');
  if (normalized.length === 0) return false;
  if (
    normalized === 'package.json'
    || normalized === 'tsconfig.json'
    || normalized === 'eslint.rules.js'
    || normalized === '.gitignore'
  ) return true;
  if (
    normalized.startsWith('tools/')
    || normalized.startsWith('tests/')
    || normalized.startsWith('.github/workflows/')
  ) return true;
  return /^vitest\.config\.[^/]+$/u.test(normalized);
}

function diffHeaderPath(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '/dev/null') return null;
  const stripped = trimmed.replace(/^[ab]\//u, '');
  return stripped.length > 0 ? stripped : null;
}

function parseDiffGitPaths(line: string): { oldPath: string | null; newPath: string | null } {
  const rest = line.slice('diff --git '.length);
  const match = /^a\/(.+) b\/(.+)$/u.exec(rest);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return { oldPath: null, newPath: null };
  }
  return { oldPath: match[1], newPath: match[2] };
}

interface DiffBuilder {
  oldPath: string | null;
  newPath: string | null;
  hunks: DiffHunk[];
  currentHunk: DiffHunk | null;
}

export function parseUnifiedDiff(diffText: string): DiffFileChange[] {
  if (typeof diffText !== 'string' || diffText.length === 0) return [];
  const builders: DiffBuilder[] = [];
  let current: DiffBuilder | null = null;
  let inHunk = false;
  for (const line of diffText.split(/\r?\n/u)) {
    if (line.startsWith('diff --git ')) {
      const paths = parseDiffGitPaths(line);
      current = { oldPath: paths.oldPath, newPath: paths.newPath, hunks: [], currentHunk: null };
      builders.push(current);
      inHunk = false;
      continue;
    }
    if (current === null) continue;
    if (!inHunk && line.startsWith('--- ')) {
      current.oldPath = diffHeaderPath(line.slice(4));
      continue;
    }
    if (!inHunk && line.startsWith('+++ ')) {
      current.newPath = diffHeaderPath(line.slice(4));
      continue;
    }
    if (!inHunk && line.startsWith('rename from ')) {
      current.oldPath = line.slice('rename from '.length).trim();
      continue;
    }
    if (!inHunk && line.startsWith('rename to ')) {
      current.newPath = line.slice('rename to '.length).trim();
      continue;
    }
    if (line.startsWith('@@')) {
      current.currentHunk = { additions: [], deletions: [] };
      current.hunks.push(current.currentHunk);
      inHunk = true;
      continue;
    }
    if (!inHunk || current.currentHunk === null) continue;
    if (line.startsWith('+')) {
      current.currentHunk.additions.push(line.slice(1));
    } else if (line.startsWith('-')) {
      current.currentHunk.deletions.push(line.slice(1));
    }
  }
  return builders.map((builder) => {
    const { oldPath, newPath } = builder;
    let status: DiffFileStatus = 'modified';
    if (oldPath === null && newPath !== null) status = 'added';
    else if (newPath === null && oldPath !== null) status = 'deleted';
    else if (oldPath !== null && newPath !== null && oldPath !== newPath) status = 'renamed';
    return { oldPath, newPath, status, hunks: builder.hunks };
  });
}

function collectTouchedProtected(changes: readonly DiffFileChange[]): string[] {
  const touched: string[] = [];
  const seen = new Set<string>();
  for (const change of changes) {
    for (const candidate of [change.oldPath, change.newPath]) {
      if (candidate !== null && isProtectedPath(candidate) && !seen.has(candidate)) {
        seen.add(candidate);
        touched.push(candidate);
      }
    }
  }
  return touched;
}

function commentBodies(prComments: unknown): string[] {
  if (!Array.isArray(prComments)) return [];
  const bodies: string[] = [];
  for (const comment of prComments) {
    if (isRecord(comment) && typeof comment.body === 'string') bodies.push(comment.body);
  }
  return bodies;
}

function commentHasExactLine(body: string, line: string): boolean {
  return body.split(/\r?\n/u).some((candidate) => candidate === line);
}

export function evaluateProtectedChanges(
  changes: readonly DiffFileChange[],
  prComments: unknown,
  options: { forceApproval?: boolean } = {},
): ProtectedAudit {
  const touched = collectTouchedProtected(changes);
  const required = touched.length > 0 || options.forceApproval === true;
  if (!required) return { required: false, touched, missing: [], ok: true };

  const bodies = commentBodies(prComments);
  const architectComments = bodies.flatMap((body, index) => (
    commentHasExactLine(body, PROTECTED_APPROVAL_LINES[0]) ? [index] : []
  ));
  const managerComments = bodies.flatMap((body, index) => (
    commentHasExactLine(body, PROTECTED_APPROVAL_LINES[1]) ? [index] : []
  ));
  const satisfied = architectComments.some((left) => managerComments.some((right) => left !== right));
  if (satisfied) return { required: true, touched, missing: [], ok: true };

  let missing: string[];
  if (architectComments.length === 0 && managerComments.length === 0) {
    missing = [...PROTECTED_APPROVAL_LINES];
  } else if (architectComments.length === 0) {
    missing = [PROTECTED_APPROVAL_LINES[0]];
  } else if (managerComments.length === 0) {
    missing = [PROTECTED_APPROVAL_LINES[1]];
  } else {
    missing = [...PROTECTED_APPROVAL_LINES];
  }
  return { required: true, touched, missing, ok: false };
}

function isTestFile(file: string): boolean {
  return /(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file);
}

function isTestCodeFile(file: string): boolean {
  return isTestFile(file) || (file.startsWith('tests/') && /\.[cm]?[jt]sx?$/u.test(file));
}

function testPaths(change: DiffFileChange): string[] {
  const paths: string[] = [];
  if (change.newPath !== null && isTestCodeFile(change.newPath)) paths.push(change.newPath);
  if (
    change.oldPath !== null
    && isTestCodeFile(change.oldPath)
    && !paths.includes(change.oldPath)
  ) paths.push(change.oldPath);
  return paths;
}

interface ScannedTestCodeLine {
  skipOrOnly: string[];
  skipMarkers: number;
  numRuns: number[];
}

let cachedTypeScript: TypeScriptModule | null = null;

function loadTypeScript(): TypeScriptModule {
  if (cachedTypeScript !== null) return cachedTypeScript;
  // Archived origin/main tools copies execute from a temp directory, so resolve the
  // existing devDependency from this module first and from the repo cwd second.
  const anchors = [import.meta.url, path.join(process.cwd(), 'package.json')];
  for (const anchor of anchors) {
    try {
      const loaded = createRequire(anchor)('typescript') as TypeScriptModule;
      cachedTypeScript = loaded;
      return loaded;
    } catch {
      // Try the next anchor.
    }
  }
  throw new Error('无法加载 typescript：test-integrity AST 扫描需要已安装的 typescript devDependency');
}

function scanParsedSource(ts: TypeScriptModule, sourceFile: TypeScript.SourceFile): ScannedTestCodeLine {
  const skipOrOnly = new Set<string>();
  let skipMarkers = 0;
  const numRuns: number[] = [];
  const knownPropertyKey = (name: TypeScript.PropertyName): string | null => {
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
    return null;
  };
  const visit = (node: TypeScript.Node): void => {
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      if (name === 'skip' || name === 'only') {
        skipOrOnly.add(`.${name}`);
        if (name === 'skip') skipMarkers += 1;
      } else if (name === 'skipIf') {
        skipMarkers += 1;
      }
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      if (callee === 'xit' || callee === 'xtest' || callee === 'xdescribe') skipMarkers += 1;
    } else if (ts.isPropertyAssignment(node)) {
      const name = knownPropertyKey(node.name);
      if (name === 'skip' && node.initializer.kind === ts.SyntaxKind.TrueKeyword) skipMarkers += 1;
      if (
        name === 'numRuns'
        && ts.isNumericLiteral(node.initializer)
        && /^\d+$/u.test(node.initializer.text)
      ) {
        numRuns.push(Number(node.initializer.text));
      }
    } else if (
      ts.isLabeledStatement(node)
      && ts.isIdentifier(node.label)
      && ts.isExpressionStatement(node.statement)
    ) {
      // A single line such as `  skip: true` or `  numRuns: 200` without a trailing comma
      // is a valid LabeledStatement inside the isolated-line function wrapper. Recognize
      // the known option keys there too instead of treating "no diagnostics" as context.
      const label = node.label.text;
      const expression = node.statement.expression;
      if (label === 'skip' && expression.kind === ts.SyntaxKind.TrueKeyword) skipMarkers += 1;
      if (
        label === 'numRuns'
        && ts.isNumericLiteral(expression)
        && /^\d+$/u.test(expression.text)
      ) {
        numRuns.push(Number(expression.text));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { skipOrOnly: [...skipOrOnly], skipMarkers, numRuns };
}

interface ScannerToken {
  kind: TypeScript.SyntaxKind;
  text: string;
}

function tokenizeLine(ts: TypeScriptModule, line: string): ScannerToken[] {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, line);
  const tokens: ScannerToken[] = [];
  const templateDepths: number[] = [];
  while (true) {
    let kind = scanner.scan();
    if (kind === ts.SyntaxKind.EndOfFileToken) break;
    if (kind === ts.SyntaxKind.TemplateHead) {
      templateDepths.push(0);
      continue;
    }
    if (kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) continue;
    if (kind === ts.SyntaxKind.TemplateMiddle) continue;
    if (kind === ts.SyntaxKind.TemplateTail) {
      templateDepths.pop();
      continue;
    }
    if (templateDepths.length > 0) {
      if (kind === ts.SyntaxKind.OpenBraceToken) {
        templateDepths[templateDepths.length - 1] = templateDepths[templateDepths.length - 1]! + 1;
      } else if (kind === ts.SyntaxKind.CloseBraceToken) {
        const depth = templateDepths[templateDepths.length - 1]!;
        if (depth === 0) {
          // This `}` closes a `${ ... }` interpolation: rescan the template continuation
          // so raw template text is never treated as code.
          kind = scanner.reScanTemplateToken(false);
          if (kind === ts.SyntaxKind.TemplateTail) {
            templateDepths.pop();
            continue;
          }
          if (kind === ts.SyntaxKind.TemplateMiddle) continue;
        } else {
          templateDepths[templateDepths.length - 1] = depth - 1;
        }
      }
    }
    tokens.push({ kind, text: scanner.getTokenText() });
  }
  return tokens;
}

function scanUnparsedLine(ts: TypeScriptModule, line: string): ScannedTestCodeLine {
  // A line fragment that does not parse in isolation is scanned with the TypeScript
  // scanner: lexically accurate for strings/comments/templates and never swallowing code
  // after a `/`, while regex literals may be read as code tokens (biased red).
  const tokens = tokenizeLine(ts, line);
  const skipOrOnly = new Set<string>();
  let skipMarkers = 0;
  const numRuns: number[] = [];
  const isMemberAccess = (kind: TypeScript.SyntaxKind): boolean => (
    kind === ts.SyntaxKind.DotToken || kind === ts.SyntaxKind.QuestionDotToken
  );
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const next = tokens[index + 1];
    const afterNext = tokens[index + 2];
    if (isMemberAccess(token.kind) && next !== undefined && next.kind === ts.SyntaxKind.Identifier) {
      if (next.text === 'skip' || next.text === 'only') {
        skipOrOnly.add(`.${next.text}`);
        if (next.text === 'skip') skipMarkers += 1;
      } else if (next.text === 'skipIf') {
        skipMarkers += 1;
      }
    } else if (token.kind === ts.SyntaxKind.Identifier || token.kind === ts.SyntaxKind.StringLiteral) {
      if (
        token.kind === ts.SyntaxKind.Identifier
        && (token.text === 'xit' || token.text === 'xtest' || token.text === 'xdescribe')
        && next !== undefined
        && next.kind === ts.SyntaxKind.OpenParenToken
      ) {
        skipMarkers += 1;
      }
      const propertyKey = token.kind === ts.SyntaxKind.StringLiteral
        ? token.text.slice(1, -1)
        : token.text;
      if (
        propertyKey === 'skip'
        && next !== undefined
        && next.kind === ts.SyntaxKind.ColonToken
        && afterNext !== undefined
        && afterNext.kind === ts.SyntaxKind.TrueKeyword
      ) {
        skipMarkers += 1;
      }
      if (
        propertyKey === 'numRuns'
        && next !== undefined
        && next.kind === ts.SyntaxKind.ColonToken
        && afterNext !== undefined
        && afterNext.kind === ts.SyntaxKind.NumericLiteral
        && /^\d+$/u.test(afterNext.text)
      ) {
        numRuns.push(Number(afterNext.text));
      }
    }
  }
  return { skipOrOnly: [...skipOrOnly], skipMarkers, numRuns };
}

function scanTestCodeLine(line: string): ScannedTestCodeLine {
  const ts = loadTypeScript();
  // Wrap as an async generator so one added/removed line can be parsed in isolation with
  // full TS lexing/parsing (no regex-vs-division heuristic).
  const source = `async function* __probe__() {\n${line}\n}`;
  const sourceFile = ts.createSourceFile('__probe__.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const diagnostics = (sourceFile as unknown as {
    parseDiagnostics?: readonly TypeScript.Diagnostic[];
  }).parseDiagnostics ?? [];
  if (diagnostics.length === 0) return scanParsedSource(ts, sourceFile);
  return scanUnparsedLine(ts, line);
}

function deletedTestFiles(changes: readonly DiffFileChange[]): string[] {
  const deleted: string[] = [];
  for (const change of changes) {
    if (change.oldPath === null || !isTestFile(change.oldPath)) continue;
    if (change.newPath !== null && isTestFile(change.newPath)) continue;
    if (!deleted.includes(change.oldPath)) deleted.push(change.oldPath);
  }
  return deleted;
}

function hasDecisionRecord(recordText: string): boolean {
  if (typeof recordText !== 'string') return false;
  return recordText.split(/\r?\n/u).some((line) => /\bD\d+\b/u.test(line));
}

export function evaluateTestIntegrity(
  changes: readonly DiffFileChange[],
  recordText: string,
): TestIntegrityVerdict {
  const violations: string[] = [];
  const newSkipOrOnly = new Map<string, Set<string>>();
  let skippedAdded = 0;
  let skippedRemoved = 0;
  const numRunsDrops: string[] = [];

  for (const change of changes) {
    const paths = testPaths(change);
    if (paths.length === 0) continue;
    const displayPath = paths[0]!;
    for (const hunk of change.hunks) {
      const addedScans = hunk.additions.map(scanTestCodeLine);
      for (const scan of addedScans) {
        if (scan.skipOrOnly.length > 0) {
          let tokens = newSkipOrOnly.get(displayPath);
          if (tokens === undefined) {
            tokens = new Set<string>();
            newSkipOrOnly.set(displayPath, tokens);
          }
          for (const token of scan.skipOrOnly) tokens.add(token);
        }
        skippedAdded += scan.skipMarkers;
      }
      const deletedScans = hunk.deletions.map(scanTestCodeLine);
      for (const scan of deletedScans) skippedRemoved += scan.skipMarkers;
      const deletedNumRuns = deletedScans.flatMap((scan) => scan.numRuns);
      if (deletedNumRuns.length === 0) continue;
      const addedNumRuns = addedScans.flatMap((scan) => scan.numRuns);
      const effectiveAdded = addedNumRuns.length > 0
        ? addedNumRuns
        : (hunk.additions.length > 0 ? [DEFAULT_FAST_CHECK_NUM_RUNS] : []);
      if (effectiveAdded.length === 0) continue;
      const minAdded = Math.min(...effectiveAdded);
      const maxDeleted = Math.max(...deletedNumRuns);
      if (minAdded < maxDeleted) numRunsDrops.push(`${displayPath} (${maxDeleted} → ${minAdded})`);
    }
  }

  if (newSkipOrOnly.size > 0) {
    const entries = [...newSkipOrOnly.entries()]
      .map(([file, tokens]) => `${file}: ${[...tokens].sort().join(', ')}`);
    violations.push(`测试完整性: 新增 .skip/.only: ${entries.join('; ')}`);
  }
  if (skippedAdded > skippedRemoved) {
    violations.push(`测试完整性: skipped 总数增加 (+${skippedAdded - skippedRemoved})`);
  }
  if (numRunsDrops.length > 0) {
    violations.push(`测试完整性: numRuns 下降: ${numRunsDrops.join('; ')}`);
  }
  const deletedTests = deletedTestFiles(changes);
  if (deletedTests.length > 0 && !hasDecisionRecord(recordText)) {
    violations.push(`测试完整性: 删除测试文件缺少 D 行记录: ${deletedTests.join(', ')}`);
  }
  return { ok: violations.length === 0, violations };
}

const DEFAULT_FAST_CHECK_NUM_RUNS = 100;

export function formatToolsDiffStat(changes: readonly DiffFileChange[]): string {
  const stats = new Map<string, { additions: number; deletions: number }>();
  for (const change of changes) {
    const paths = new Set<string>();
    for (const candidate of [change.oldPath, change.newPath]) {
      if (candidate !== null && candidate.startsWith('tools/')) paths.add(candidate);
    }
    if (paths.size === 0) continue;
    const additions = change.hunks.reduce((sum, hunk) => sum + hunk.additions.length, 0);
    const deletions = change.hunks.reduce((sum, hunk) => sum + hunk.deletions.length, 0);
    for (const file of paths) {
      const previous = stats.get(file) ?? { additions: 0, deletions: 0 };
      stats.set(file, {
        additions: previous.additions + additions,
        deletions: previous.deletions + deletions,
      });
    }
  }
  if (stats.size === 0) return 'tools/** diff stat: 0 files';
  let totalAdditions = 0;
  let totalDeletions = 0;
  const details: string[] = [];
  for (const [file, stat] of stats) {
    totalAdditions += stat.additions;
    totalDeletions += stat.deletions;
    details.push(`${file} (+${stat.additions} -${stat.deletions})`);
  }
  return `tools/** diff stat: ${stats.size} files (+${totalAdditions} -${totalDeletions}): ${details.join(', ')}`;
}

export function evaluateGateV2(input: GateV2Input): GateVerdict {
  const reasons: string[] = [];
  try {
    const base = evaluateGate(input);
    reasons.push(...base.reasons);

    const safe = (input ?? {}) as Partial<Record<keyof GateV2Input, unknown>>;
    const prDiff = safe.prDiff;
    const comments = safe.prComments;
    const bootstrap = safe.bootstrap === true;
    const description = typeof safe.prDescription === 'string' ? safe.prDescription : '';
    const recordText = [description, ...commentBodies(comments)].filter((part) => part.length > 0).join('\n');

    if (typeof prDiff !== 'string') {
      reasons.push('PR diff 缺失或不是字符串（无法校验保护白名单与测试完整性）');
      if (bootstrap) {
        const audit = evaluateProtectedChanges([], comments, { forceApproval: true });
        if (audit.required && !audit.ok) {
          reasons.push(`保护白名单改动缺少双评论批准: 缺少 ${audit.missing.join(' / ')}；触及路径: (bootstrap 强制检查)`);
        }
      }
    } else {
      const changes = parseUnifiedDiff(prDiff);
      const audit = evaluateProtectedChanges(changes, comments, { forceApproval: bootstrap });
      if (audit.required && !audit.ok) {
        const touchedText = audit.touched.length > 0 ? audit.touched.join(', ') : '(bootstrap 强制检查)';
        reasons.push(`保护白名单改动缺少双评论批准: 缺少 ${audit.missing.join(' / ')}；触及路径: ${touchedText}`);
      }
      reasons.push(...evaluateTestIntegrity(changes, recordText).violations);
    }

    return { green: reasons.length === 0, reasons };
  } catch (error) {
    reasons.push(`门禁评估异常: ${error instanceof Error ? error.message : '未知错误'}`);
    return { green: false, reasons };
  }
}
