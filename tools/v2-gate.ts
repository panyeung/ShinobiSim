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

const REGEX_PRECEDING_KEYWORDS: ReadonlySet<string> = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

const REGEX_PRECEDING_CHARS = '([{,;=:!&|?+-*%<>~^';

// Stand-in previous-char after a string, template or regex literal closes: the
// literal ends an expression, so a following `/` is division, never a regex start.
const EXPRESSION_END_CHAR = ')';

type LexContext =
  | { kind: 'code'; fromTemplate: boolean; braceDepth: number }
  | { kind: 'template' };

function isIdentifierChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/u.test(ch);
}

function canStartRegexLiteral(previousChar: string, previousWord: string): boolean {
  if (previousChar.length === 0) return true;
  if (REGEX_PRECEDING_CHARS.includes(previousChar)) return true;
  return REGEX_PRECEDING_KEYWORDS.has(previousWord);
}

function findQuotedLiteralEnd(line: string, start: number, quote: string): number {
  let index = start;
  while (index < line.length) {
    const ch = line[index]!;
    if (ch === '\\') {
      if (index + 1 >= line.length) return -1;
      index += 2;
      continue;
    }
    if (ch === quote) return index;
    index += 1;
  }
  return -1;
}

function findRegexLiteralEnd(line: string, start: number): number {
  let index = start;
  let inCharClass = false;
  while (index < line.length) {
    const ch = line[index]!;
    if (ch === '\\') {
      if (index + 1 >= line.length) return -1;
      index += 2;
      continue;
    }
    if (ch === '[') inCharClass = true;
    else if (ch === ']') inCharClass = false;
    else if (ch === '/' && !inCharClass) return index;
    index += 1;
  }
  return -1;
}

function maskLiteralsAndComments(line: string): string {
  const out: string[] = [];
  const stack: LexContext[] = [{ kind: 'code', fromTemplate: false, braceDepth: 0 }];
  let previousChar = '';
  let previousWord = '';
  let index = 0;
  while (index < line.length) {
    const ch = line[index]!;
    const next = index + 1 < line.length ? line[index + 1]! : '';
    const context = stack[stack.length - 1]!;

    if (context.kind === 'template') {
      // Template raw text is masked; only `${ ... }` switches back to code.
      if (ch === '\\' && index + 1 < line.length) {
        out.push(' ', ' ');
        index += 2;
        continue;
      }
      if (ch === '`') {
        out.push(' ');
        index += 1;
        stack.pop();
        previousChar = EXPRESSION_END_CHAR;
        previousWord = '';
        continue;
      }
      if (ch === '$' && next === '{') {
        out.push(' ', ' ');
        index += 2;
        stack.push({ kind: 'code', fromTemplate: true, braceDepth: 0 });
        previousChar = '';
        previousWord = '';
        continue;
      }
      out.push(' ');
      index += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      for (let position = index; position < line.length; position += 1) out.push(' ');
      index = line.length;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = line.indexOf('*/', index + 2);
      const stop = end === -1 ? line.length : end + 2;
      for (let position = index; position < stop; position += 1) out.push(' ');
      index = stop;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = findQuotedLiteralEnd(line, index + 1, ch);
      const stop = end === -1 ? line.length : end + 1;
      for (let position = index; position < stop; position += 1) out.push(' ');
      index = stop;
      if (end !== -1) {
        previousChar = EXPRESSION_END_CHAR;
        previousWord = '';
      }
      continue;
    }
    if (ch === '`') {
      out.push(' ');
      index += 1;
      stack.push({ kind: 'template' });
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(previousChar, previousWord)) {
      const end = findRegexLiteralEnd(line, index + 1);
      if (end !== -1) {
        for (let position = index; position <= end; position += 1) out.push(' ');
        index = end + 1;
        previousChar = EXPRESSION_END_CHAR;
        previousWord = '';
        continue;
      }
      // No closing `/` on this line means it cannot be a JS regex literal:
      // fall through and treat `/` as code so the rest of the line is not swallowed.
    }

    if (context.fromTemplate) {
      if (ch === '{') {
        context.braceDepth += 1;
      } else if (ch === '}') {
        if (context.braceDepth === 0) {
          out.push(' ');
          index += 1;
          stack.pop();
          continue;
        }
        context.braceDepth -= 1;
      }
    }

    out.push(ch);
    index += 1;
    if (/\s/u.test(ch)) continue;
    if (isIdentifierChar(ch)) {
      previousWord = isIdentifierChar(previousChar) ? `${previousWord}${ch}` : ch;
    } else {
      previousWord = '';
    }
    previousChar = ch;
  }
  return out.join('');
}

function findSkipOrOnlyTokens(codeLine: string): string[] {
  return [...codeLine.matchAll(/\.(skip|only)(?![A-Za-z0-9_$])/gu)].map((match) => `.${match[1]}`);
}

function countSkipMarkers(codeLine: string): number {
  return [...codeLine.matchAll(/\.skip(?![A-Za-z0-9_$])|\.skipIf(?![A-Za-z0-9_$])|\bskip\s*:\s*true\b|\b(?:xit|xtest|xdescribe)\s*\(/gu)].length;
}

function extractNumRuns(codeLine: string): number[] {
  return [...codeLine.matchAll(/\bnumRuns\s*:\s*(\d+)\b/gu)].map((match) => Number(match[1]));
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
      for (const line of hunk.additions) {
        const code = maskLiteralsAndComments(line);
        for (const token of findSkipOrOnlyTokens(code)) {
          let tokens = newSkipOrOnly.get(displayPath);
          if (tokens === undefined) {
            tokens = new Set<string>();
            newSkipOrOnly.set(displayPath, tokens);
          }
          tokens.add(token);
        }
        skippedAdded += countSkipMarkers(code);
      }
      for (const line of hunk.deletions) {
        skippedRemoved += countSkipMarkers(maskLiteralsAndComments(line));
      }
      const deletedNumRuns = hunk.deletions.map(maskLiteralsAndComments).flatMap(extractNumRuns);
      if (deletedNumRuns.length === 0) continue;
      const addedNumRuns = hunk.additions.map(maskLiteralsAndComments).flatMap(extractNumRuns);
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
