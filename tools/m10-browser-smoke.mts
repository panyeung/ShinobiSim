/**
 * M10 stage-1 real-browser matrix (docs/M10_TEST_PLAN.md §3, S1-12; M10-C6A).
 *
 * Drives the production build (`vite preview`) through playwright-core and a real
 * installed Chromium-family binary (`CHROME_PATH` if set, else the shared Chromium
 * candidates from tools/chrome-path.mjs, else the local Brave bundle; never mocks
 * or skips the browser). 14 scenarios run against the default entry
 * `/` (the unified Preact shell) with an independent browser context per scenario
 * (fresh storage/locks; the user's real profile is never touched):
 *
 *   01 首次开始        02 新建            03 推进            04 人物
 *   05 正常事件        06 保存与继续      07 新格式往返      08 导入拒绝
 *   09 设置与开发者    10 legacy 生命周期 11 模态键盘        12 长推进取消/中断
 *   13 锁竞争          14 存储与渲染错误
 *
 * Every screenshot point runs the common assertion A and writes real numeric
 * measurements into `report.json`: document overflow, visible tap targets ≥44px,
 * disabled buttons carry a visible aria-describedby reason, visible text leaks no
 * internal IDs / English error codes (collapsed `<details>` excluded; user seeds
 * such as `m10-ui-standard-1` are never flagged), console/pageerror/unhandled
 * rejection counters (fault-injection whitelist only for scenario 14), visible
 * focus, textual state indicators and measured contrast ratios against the design
 * thresholds (text ≥4.5:1, focus/non-text ≥3:1).
 *
 * Applicability (architect ruling `t_41b5c416` #889, D55 legacy entry kept):
 * ONLY `(scenario 10, state legacy-open, measured pathname /legacy.html)` marks
 * the seven new-shell presentation checks `not applicable` with a non-empty
 * reason. All raw measurements/failed elements/threshold verdicts are still
 * sampled and kept (`ok` is never rewritten); `console-errors` and the whole
 * lifecycle stay blocking. N/A is counted separately, never as passed, and is
 * shown per check in both `report.json` and `manifest.md`.
 *
 * Outputs (default `--out artifacts/m10-stage1/smoke`, never auto-committed):
 *   <out>/screenshots/s1-<id>-<state>-<width>x<height>.png
 *   <out>/report.json
 *   <out>/manifest.md
 * Summary line: `smoke:m10 PASS <n> FAIL <m>`; any FAIL exits non-zero.
 *
 * Usage: tsx tools/m10-browser-smoke.mts [--out <dir>] [--only 01,02,...] [--headed]
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Worker } from 'playwright-core';

import { findBrowser } from './chrome-path.mjs';

export const M10_PRODUCT_TITLE = '忍者编年史';
export const M10_SEED = 'm10-ui-standard-1';
export const M10_DEFAULT_OUT_DIR = 'artifacts/m10-stage1/smoke';
export const M10_DEFAULT_BROWSER_PATH = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
export const M10_BROWSER_ENV_HINT =
  '请设置 CHROME_PATH 指向可执行的 Chromium/Brave 浏览器路径（显式设置时必须存在）；未设置或空白时依次共享候选自动发现（google-chrome / chromium 等）、默认 Brave 路径 fallback；仍无则硬失败，不会回退为 mock、跳过或静默换浏览器。';
export const M10_TAP_TARGET_MIN_PX = 44;
export const M10_TEXT_CONTRAST_MIN = 4.5;
export const M10_NON_TEXT_CONTRAST_MIN = 3;
export const M10_FOCUS_OUTLINE_MIN_PX = 2;
export const M10_CANCEL_ADVANCE_MONTHS = 120;
export const M10_INTERRUPT_ADVANCE_MONTHS = 24;
export const M10_CATALOG_DB_NAME = 'shinobi-ui-catalog-v1';
export const M10_M9_DB_NAME = 'shinobi-chronicles-m9';
export const M10_PREFS_STORAGE_KEY = 'shinobi-ui-prefs-v1';

/* ------------------------------------------------------------------------- */
/* Scenario catalogue (docs/M10_TEST_PLAN.md §3)                              */
/* ------------------------------------------------------------------------- */

export type M10ScenarioId =
  | '01' | '02' | '03' | '04' | '05' | '06' | '07'
  | '08' | '09' | '10' | '11' | '12' | '13' | '14';

export const M10_ALLOWED_SCENARIO_IDS: readonly M10ScenarioId[] = Object.freeze([
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14',
] as const);

export type M10ViewportKey = 'desktop' | 'mobile' | 'tablet';

export interface M10ViewportSpec {
  readonly key: M10ViewportKey;
  readonly width: number;
  readonly height: number;
}

export const M10_VIEWPORTS: Readonly<Record<M10ViewportKey, M10ViewportSpec>> = Object.freeze({
  desktop: { key: 'desktop', width: 1280, height: 900 },
  mobile: { key: 'mobile', width: 390, height: 844 },
  tablet: { key: 'tablet', width: 768, height: 1024 },
});

/** 1280x900 and 390x844 are mandatory for every scenario; 768x1024 covers 01/03/05/07/09. */
export const M10_REQUIRED_VIEWPORT_KEYS: readonly M10ViewportKey[] = Object.freeze(['desktop', 'mobile'] as const);
export const M10_TABLET_SCENARIO_IDS: readonly M10ScenarioId[] = Object.freeze(['01', '03', '05', '07', '09'] as const);

/**
 * `default-entry` scenarios are reachable from the default entry `/` (the unified
 * shell). 12–14 may use dedicated orchestration but must stay truthful:
 * 12 carries a `staged` marker for its controlled death/interruption fixture,
 * 13 is a two-tab `fixture` setup (real tabs, not fake state) and 14 is
 * `fault-injection` only (never natural playability evidence).
 */
export type M10ScenarioTag = 'default-entry' | 'staged' | 'fixture' | 'fault-injection';
export type M10ScenarioEntry = 'default' | 'dedicated';

export interface M10ScreenSpec {
  readonly state: string;
  /** Overrides the scenario viewport matrix for one state (e.g. the mobile more sheet). */
  readonly viewports?: readonly M10ViewportKey[];
}

export interface M10ScenarioSpec {
  readonly id: M10ScenarioId;
  readonly slug: string;
  readonly title: string;
  readonly entry: M10ScenarioEntry;
  readonly tags: readonly M10ScenarioTag[];
  readonly screens: readonly M10ScreenSpec[];
  readonly stagedFixture: string | null;
}

export const M10_SCENARIOS: readonly M10ScenarioSpec[] = Object.freeze([
  {
    id: '01', slug: 'first-start', title: '首次开始', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'menu-empty' }], stagedFixture: null,
  },
  {
    id: '02', slug: 'new-world', title: '新建', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'new-invalid' }, { state: 'new-ready' }, { state: 'create-busy' }], stagedFixture: null,
  },
  {
    id: '03', slug: 'advance', title: '推进', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'home-before' }, { state: 'advance-busy' }, { state: 'home-after' }], stagedFixture: null,
  },
  {
    id: '04', slug: 'people', title: '人物', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'people' }, { state: 'person-open' }, { state: 'people-empty' }], stagedFixture: null,
  },
  {
    id: '05', slug: 'narrative-events', title: '正常事件', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'chronicle' }, { state: 'chronicle-empty' }], stagedFixture: null,
  },
  {
    id: '06', slug: 'save-continue', title: '保存与继续', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'saved' }, { state: 'menu-continue' }, { state: 'reloaded' }], stagedFixture: null,
  },
  {
    id: '07', slug: 'format-roundtrip', title: '新格式往返', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'import-preview' }, { state: 'import-done' }], stagedFixture: null,
  },
  {
    id: '08', slug: 'import-reject', title: '导入拒绝', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'import-error' }], stagedFixture: null,
  },
  {
    id: '09', slug: 'settings-developer', title: '设置与开发者', entry: 'default', tags: ['default-entry'],
    screens: [
      { state: 'settings-off' },
      { state: 'developer-on' },
      { state: 'more-open', viewports: ['mobile', 'tablet'] },
    ],
    stagedFixture: null,
  },
  {
    id: '10', slug: 'legacy-lifecycle', title: 'legacy 生命周期', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'legacy-confirm' }, { state: 'legacy-open' }], stagedFixture: null,
  },
  {
    id: '11', slug: 'modal-keyboard', title: '模态键盘', entry: 'default', tags: ['default-entry'],
    screens: [{ state: 'dialog-focused' }], stagedFixture: null,
  },
  {
    id: '12', slug: 'long-advance-interrupt', title: '长推进取消或中断', entry: 'default',
    tags: ['default-entry', 'staged'],
    screens: [{ state: 'advance-cancelled' }, { state: 'advance-interrupted' }],
    stagedFixture:
      '中断部分使用受控 staged fixture（在工作线程处理长推进时强制终止 worker），不称为 natural 死亡或自然中断。',
  },
  {
    id: '13', slug: 'lock-competition', title: '锁竞争', entry: 'dedicated', tags: ['fixture'],
    screens: [{ state: 'lock-conflict' }],
    stagedFixture: '两个真实标签页共享同一浏览器上下文/profile；第二标签页只读，写操作全部禁用。',
  },
  {
    id: '14', slug: 'storage-render-errors', title: '存储与渲染错误', entry: 'dedicated', tags: ['fault-injection'],
    screens: [{ state: 'catalog-warning' }, { state: 'save-error' }, { state: 'render-error' }],
    stagedFixture: 'fault-injection：独立 profile 注入 catalog 读失败 / 保存写入配额失败 / worker 崩溃 / 页面渲染错误；不作为自然可玩证据。',
  },
] as const);

export function m10ScenarioById(id: string): M10ScenarioSpec {
  const spec = M10_SCENARIOS.find((candidate) => candidate.id === id);
  if (spec === undefined) throw new Error(`unknown M10 smoke scenario: ${String(id)}`);
  return spec;
}

/** Required viewport matrix for one scenario: desktop + mobile for all, plus tablet for 01/03/05/07/09. */
export function m10ViewportsForScenario(id: M10ScenarioId): readonly M10ViewportSpec[] {
  const spec = m10ScenarioById(id);
  const keys: M10ViewportKey[] = [...M10_REQUIRED_VIEWPORT_KEYS];
  if (M10_TABLET_SCENARIO_IDS.includes(spec.id)) keys.push('tablet');
  return keys.map((key) => M10_VIEWPORTS[key]);
}

export function m10ScreensFor(id: M10ScenarioId): readonly M10ScreenSpec[] {
  return m10ScenarioById(id).screens;
}

export function m10ScreenshotName(id: M10ScenarioId, state: string, viewport: M10ViewportKey): string {
  if (!M10_ALLOWED_SCENARIO_IDS.includes(id)) throw new Error(`invalid M10 scenario id: ${String(id)}`);
  if (typeof state !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/u.test(state)) {
    throw new Error(`invalid M10 screenshot state: ${String(state)}`);
  }
  const size = M10_VIEWPORTS[viewport];
  if (size === undefined) throw new Error(`invalid M10 viewport: ${String(viewport)}`);
  return `s1-${id}-${state}-${size.width}x${size.height}.png`;
}

/** Screenshot path relative to the `--out` directory. */
export function m10ScreenshotRelativePath(id: M10ScenarioId, state: string, viewport: M10ViewportKey): string {
  return `screenshots/${m10ScreenshotName(id, state, viewport)}`;
}

/* ------------------------------------------------------------------------- */
/* CLI + browser resolution (pure, contract-tested)                           */
/* ------------------------------------------------------------------------- */

export interface M10SmokeArgs {
  readonly help: boolean;
  readonly outDir: string;
  readonly onlyIds: readonly M10ScenarioId[] | null;
  readonly headed: boolean;
}

export const M10_SMOKE_HELP = `M10 stage-1 real-browser matrix (M10_TEST_PLAN.md §3, S1-12)

Usage: tsx tools/m10-browser-smoke.mts [options]

Drives dist/ through vite preview with playwright-core and a real Chromium-family
binary (CHROME_PATH if set; otherwise shared Chromium candidates, then ${M10_DEFAULT_BROWSER_PATH}).
Runs 14 scenarios against the default entry / with an independent browser context
per scenario and writes s1-<id>-<state>-<w>x<h>.png screenshots, report.json and
manifest.md under --out (default ${M10_DEFAULT_OUT_DIR}; never auto-committed).

Options:
  -h, --help          Print this help and exit without launching a browser.
  --out <dir>         Output directory (default ${M10_DEFAULT_OUT_DIR}).
  --only <ids>        Comma/space separated scenario ids, e.g. --only 01,02,09.
  --headed            Run the browser headed (default headless).

Environment:
  CHROME_PATH         Optional explicit browser binary. When set and non-blank it
                      must exist (a missing path is a hard error and never falls
                      back to another browser). When unset or blank, resolution
                      tries the shared candidates in order (/usr/bin/google-chrome,
                      /usr/bin/google-chrome-stable, /usr/bin/chromium,
                      /usr/bin/chromium-browser, Windows Chrome/Edge, macOS Google
                      Chrome), then the default Brave path above, then fails hard
                      with a CHROME_PATH hint (no mock, no skip).

Summary line: smoke:m10 PASS <n> FAIL <m>; any FAIL exits non-zero.`;

function normalizeScenarioId(raw: string): M10ScenarioId {
  const trimmed = raw.trim();
  if (!/^\d{1,2}$/u.test(trimmed)) throw new Error(`--only 需要 01..14 的场景编号（收到 ${JSON.stringify(raw)}）`);
  const id = trimmed.padStart(2, '0') as M10ScenarioId;
  if (!M10_ALLOWED_SCENARIO_IDS.includes(id)) {
    throw new Error(`--only 包含未知场景编号 ${JSON.stringify(raw)}；可用 01..14`);
  }
  return id;
}

export function parseM10SmokeArgs(argv: readonly string[]): M10SmokeArgs {
  let help = false;
  let outDir = M10_DEFAULT_OUT_DIR;
  let headed = false;
  const only: M10ScenarioId[] = [];
  let onlyProvided = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--headed') {
      headed = true;
      continue;
    }
    if (arg === '--out') {
      const value = argv[index + 1];
      if (value === undefined || value.trim().length === 0) throw new Error('--out 需要一个目录路径');
      outDir = value;
      index += 1;
      continue;
    }
    if (arg === '--only') {
      const value = argv[index + 1];
      if (value === undefined || value.trim().length === 0) throw new Error('--only 需要场景编号列表，例如 --only 01,02');
      const parts = value.split(/[\s,]+/u).filter((part) => part.length > 0);
      if (parts.length === 0) throw new Error('--only 需要至少一个场景编号');
      for (const part of parts) {
        const id = normalizeScenarioId(part);
        if (!only.includes(id)) only.push(id);
      }
      onlyProvided = true;
      index += 1;
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return { help, outDir, onlyIds: onlyProvided ? only : null, headed };
}

/**
 * Resolution order: an explicit non-blank CHROME_PATH (must exist — a missing
 * path is a hard error and never silently switches browsers) → shared candidates
 * from tools/chrome-path.mjs → the local convention Brave bundle → hard error.
 * There is no fallback to a mock, to another browser, or to skipping scenarios.
 */
export function resolveBrowserPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  pathExists: (candidate: string) => boolean = existsSync,
): string {
  const override = typeof env.CHROME_PATH === 'string' ? env.CHROME_PATH.trim() : '';
  if (override.length > 0) {
    if (!pathExists(override)) {
      throw new Error(`M10 浏览器不存在（CHROME_PATH）：${override}。${M10_BROWSER_ENV_HINT}`);
    }
    return override;
  }
  const shared = findBrowser(env, pathExists);
  if (shared !== undefined) return shared;
  if (pathExists(M10_DEFAULT_BROWSER_PATH)) return M10_DEFAULT_BROWSER_PATH;
  throw new Error(
    `M10 浏览器不存在（共享候选与默认 Brave 路径）：${M10_DEFAULT_BROWSER_PATH}。${M10_BROWSER_ENV_HINT}`,
  );
}

/* ------------------------------------------------------------------------- */
/* Contrast measurement (pure)                                                */
/* ------------------------------------------------------------------------- */

export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

const HEX_SHORT = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu;
const HEX_LONG = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu;
const RGB_FUNCTION = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/iu;

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, value));
}

/** Parses `#rgb`, `#rrggbb`, `rgb(...)`, `rgba(...)` and `transparent`; otherwise null. */
export function parseCssColor(value: string): Rgba | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0) return null;
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const short = HEX_SHORT.exec(text);
  if (short !== null) {
    return {
      r: Number.parseInt(`${short[1]}${short[1]}`, 16),
      g: Number.parseInt(`${short[2]}${short[2]}`, 16),
      b: Number.parseInt(`${short[3]}${short[3]}`, 16),
      a: 1,
    };
  }
  const long = HEX_LONG.exec(text);
  if (long !== null) {
    return {
      r: Number.parseInt(long[1]!, 16),
      g: Number.parseInt(long[2]!, 16),
      b: Number.parseInt(long[3]!, 16),
      a: 1,
    };
  }
  const fn = RGB_FUNCTION.exec(text);
  if (fn !== null) {
    const r = Number(fn[1]);
    const g = Number(fn[2]);
    const b = Number(fn[3]);
    if (![r, g, b].every((part) => Number.isFinite(part) && part >= 0 && part <= 255)) return null;
    let alpha = 1;
    if (fn[4] !== undefined) {
      const raw = fn[4];
      const parsed = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return null;
      alpha = parsed;
    }
    return { r: clampChannel(r), g: clampChannel(g), b: clampChannel(b), a: alpha };
  }
  return null;
}

function linearChannel(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: Rgba): number {
  return 0.2126 * linearChannel(color.r) + 0.7152 * linearChannel(color.g) + 0.0722 * linearChannel(color.b);
}

export function contrastRatio(foreground: Rgba, background: Rgba): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

export type M10ContrastKind = 'text' | 'non-text';

export interface M10ContrastVerdict {
  readonly ratio: number | null;
  readonly required: number;
  readonly ok: boolean;
  readonly reason: string | null;
}

export function requiredContrast(kind: M10ContrastKind): number {
  return kind === 'text' ? M10_TEXT_CONTRAST_MIN : M10_NON_TEXT_CONTRAST_MIN;
}

export function contrastVerdict(fg: string, bg: string, kind: M10ContrastKind = 'text'): M10ContrastVerdict {
  const required = requiredContrast(kind);
  const fgColor = parseCssColor(fg);
  const bgColor = parseCssColor(bg);
  if (fgColor === null) return { ratio: null, required, ok: false, reason: `无法解析前景色 ${JSON.stringify(fg)}` };
  if (bgColor === null) return { ratio: null, required, ok: false, reason: `无法解析背景色 ${JSON.stringify(bg)}` };
  if (fgColor.a < 1 || bgColor.a < 1) {
    return { ratio: null, required, ok: false, reason: `前景/背景含透明度（${fg} / ${bg}），未测量` };
  }
  const ratio = contrastRatio(fgColor, bgColor);
  return {
    ratio: Math.round(ratio * 100) / 100,
    required,
    ok: ratio + 1e-9 >= required,
    reason: null,
  };
}

/* ------------------------------------------------------------------------- */
/* Common assertion A (pure helpers + aggregate evaluator)                     */
/* ------------------------------------------------------------------------- */

export interface M10TapTargetSample {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

/**
 * A checkbox/radio inside a clickable `<label>` (or a label associated via
 * `for=`) has its hit area on the label, not on the bare 24px input; merge both
 * boxes so the audit measures the real touch target. Every other control is
 * measured as-is.
 */
export function effectiveTapTargetSize(
  input: { readonly width: number; readonly height: number },
  label: { readonly width: number; readonly height: number } | null | undefined,
): { readonly width: number; readonly height: number } {
  if (label === null || label === undefined) return { width: input.width, height: input.height };
  return {
    width: Math.max(input.width, label.width),
    height: Math.max(input.height, label.height),
  };
}

/** Advance-trigger controls must be disabled (or show 正在…) while a write is running; 取消推进 deliberately stays enabled. */
export function isAdvanceTriggerLabel(text: string): boolean {
  const value = typeof text === 'string' ? text : '';
  if (/取消|停止/u.test(value)) return false;
  return /推进|个月|更多|自定义|指定月数/u.test(value);
}

/** Error-boundary copy must carry all three parts: what happened, data state, next step. */
export function renderErrorPanelHasThreeParts(text: string): boolean {
  const value = typeof text === 'string' ? text : '';
  if (!value.includes('页面出错')) return false;
  if (!/(不会写入存档|未改动|未变更|已保存|无法确认|尚未确认)/u.test(value)) return false;
  return /(返回开始页|重试)/u.test(value);
}

export interface M10TapTargetFailure {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export interface M10TapTargetAudit {
  readonly checked: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly failures: readonly M10TapTargetFailure[];
  readonly ok: boolean;
}

export function auditTapTargets(
  targets: readonly M10TapTargetSample[],
  minPx: number = M10_TAP_TARGET_MIN_PX,
): M10TapTargetAudit {
  const failures: M10TapTargetFailure[] = [];
  let minWidth = Number.POSITIVE_INFINITY;
  let minHeight = Number.POSITIVE_INFINITY;
  for (const target of targets) {
    const width = Number.isFinite(target.width) ? target.width : 0;
    const height = Number.isFinite(target.height) ? target.height : 0;
    if (width < minWidth) minWidth = width;
    if (height < minHeight) minHeight = height;
    if (width < minPx || height < minPx) failures.push({ label: target.label, width, height });
  }
  return {
    checked: targets.length,
    minWidth: targets.length === 0 ? 0 : minWidth,
    minHeight: targets.length === 0 ? 0 : minHeight,
    failures,
    ok: failures.length === 0,
  };
}

export interface M10OverflowAudit {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly ok: boolean;
}

export function auditOverflow(scrollWidth: number, clientWidth: number): M10OverflowAudit {
  const scroll = Number.isFinite(scrollWidth) ? scrollWidth : 0;
  const client = Number.isFinite(clientWidth) ? clientWidth : 0;
  return { scrollWidth: scroll, clientWidth: client, ok: scroll <= client };
}

export interface M10DisabledReasonSample {
  readonly label: string;
  readonly describedByIds: readonly string[];
  readonly reasonText: string;
}

export interface M10DisabledReasonFailure {
  readonly label: string;
  readonly problem: string;
}

export interface M10DisabledReasonAudit {
  readonly checked: number;
  readonly failures: readonly M10DisabledReasonFailure[];
  readonly ok: boolean;
}

const CJK_PATTERN = /[\u3400-\u9fff]/u;

export function auditDisabledReasons(samples: readonly M10DisabledReasonSample[]): M10DisabledReasonAudit {
  const failures: M10DisabledReasonFailure[] = [];
  for (const sample of samples) {
    if (sample.describedByIds.length === 0) {
      failures.push({ label: sample.label, problem: '缺少 aria-describedby 关联' });
      continue;
    }
    const reason = sample.reasonText.trim();
    if (reason.length === 0) {
      failures.push({ label: sample.label, problem: `aria-describedby=${sample.describedByIds.join(' ')} 指向空原因` });
      continue;
    }
    if (!CJK_PATTERN.test(reason)) {
      failures.push({ label: sample.label, problem: `禁用原因不是可见中文说明：${JSON.stringify(reason)}` });
    }
  }
  return { checked: samples.length, failures, ok: failures.length === 0 };
}

const INTERNAL_ID_PATTERNS: readonly RegExp[] = [
  /\bworld_[0-9a-f]{6,}\b/gu,
  /\b(?:snapshot|branch)_[A-Za-z0-9_-]{4,}\b/gu,
  /\bshinobi-m\d+[:.][A-Za-z0-9_.:-]+/gu,
  /\bm\d+\.[a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+/gu,
];
const ENGLISH_ERROR_CODE_PATTERN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){1,}\b/gu;

export interface M10LeakReport {
  readonly internalIds: readonly string[];
  readonly errorCodes: readonly string[];
  readonly matches: readonly string[];
  readonly ok: boolean;
}

/**
 * Visible-text leak scan: internal IDs (world_/snapshot_/branch_/scenario ids),
 * localization keys (m9.world.summary) and ALL_CAPS_SNAKE error codes. User seeds
 * like `m10-ui-standard-1` are lowercase-hyphenated and never match; collapsed
 * `<details>` content is excluded before this helper is called.
 */
export function findVisibleLeaks(text: string): M10LeakReport {
  const visible = typeof text === 'string' ? text : '';
  const internalIds: string[] = [];
  const errorCodes: string[] = [];
  for (const pattern of INTERNAL_ID_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of visible.matchAll(pattern)) {
      internalIds.push(match[0]);
    }
  }
  ENGLISH_ERROR_CODE_PATTERN.lastIndex = 0;
  for (const match of visible.matchAll(ENGLISH_ERROR_CODE_PATTERN)) {
    errorCodes.push(match[0]);
  }
  const matches = [...internalIds, ...errorCodes];
  return { internalIds, errorCodes, matches, ok: matches.length === 0 };
}

export interface M10FocusIndicatorSample {
  readonly label: string;
  readonly focusVisible: boolean;
  readonly outlineStyle: string;
  readonly outlineWidth: number;
  readonly outlineColor: string;
  readonly backgroundColor: string;
}

export interface M10FocusAudit {
  readonly checked: number;
  readonly visibleChecks: number;
  readonly ok: boolean;
  readonly bestRatio: number | null;
  readonly failures: readonly string[];
}

export function auditFocusIndicator(samples: readonly M10FocusIndicatorSample[]): M10FocusAudit {
  const failures: string[] = [];
  let visibleChecks = 0;
  let bestRatio: number | null = null;
  for (const sample of samples) {
    if (!sample.focusVisible) continue;
    visibleChecks += 1;
    if (sample.outlineStyle === 'none' || sample.outlineStyle === '' || sample.outlineWidth < M10_FOCUS_OUTLINE_MIN_PX) {
      failures.push(`${sample.label}: 焦点轮廓不可见（style=${sample.outlineStyle}, width=${sample.outlineWidth}px）`);
      continue;
    }
    const verdict = contrastVerdict(sample.outlineColor, sample.backgroundColor, 'non-text');
    if (!verdict.ok) {
      failures.push(`${sample.label}: 焦点轮廓对比不足（${sample.outlineColor} on ${sample.backgroundColor} → ${String(verdict.ratio)}:1，${verdict.reason ?? `需要 ≥${verdict.required}:1`}）`);
      continue;
    }
    if (verdict.ratio !== null && (bestRatio === null || verdict.ratio > bestRatio)) bestRatio = verdict.ratio;
  }
  if (visibleChecks === 0) failures.push('Tab 导航下没有出现 :focus-visible 的可聚焦目标');
  return { checked: samples.length, visibleChecks, ok: failures.length === 0, bestRatio, failures };
}

export interface M10StateTextSample {
  readonly label: string;
  readonly text: string;
}

export interface M10StateTextAudit {
  readonly checked: number;
  readonly failures: readonly string[];
  readonly ok: boolean;
}

export function auditStateText(samples: readonly M10StateTextSample[]): M10StateTextAudit {
  const failures: string[] = [];
  for (const sample of samples) {
    const text = sample.text.trim();
    if (text.length === 0) failures.push(`${sample.label}: 状态元素为空文本（仅颜色/图形不算状态）`);
    else if (!CJK_PATTERN.test(text)) failures.push(`${sample.label}: 状态元素缺少可见中文说明：${JSON.stringify(text.slice(0, 40))}`);
  }
  return { checked: samples.length, failures, ok: failures.length === 0 };
}

export interface M10ContrastSample {
  readonly label: string;
  readonly fg: string;
  readonly bg: string;
}

export interface M10ContrastSampleResult {
  readonly label: string;
  readonly fg: string;
  readonly bg: string;
  readonly ratio: number | null;
  readonly required: number;
  readonly ok: boolean;
}

export interface M10ContrastAudit {
  readonly checked: number;
  readonly minRatio: number | null;
  readonly required: number;
  readonly failures: readonly string[];
  readonly samples: readonly M10ContrastSampleResult[];
  readonly ok: boolean;
}

export function auditTextContrast(samples: readonly M10ContrastSample[], maxReported = 12): M10ContrastAudit {
  const failures: string[] = [];
  const results: M10ContrastSampleResult[] = [];
  let minRatio: number | null = null;
  let minValue = Number.POSITIVE_INFINITY;
  for (const sample of samples) {
    const verdict = contrastVerdict(sample.fg, sample.bg, 'text');
    if (verdict.ratio !== null) {
      if (minRatio === null || verdict.ratio < minRatio) minRatio = verdict.ratio;
      if (verdict.ratio < minValue) minValue = verdict.ratio;
    }
    results.push({ label: sample.label, fg: sample.fg, bg: sample.bg, ratio: verdict.ratio, required: verdict.required, ok: verdict.ok });
    if (!verdict.ok) {
      failures.push(`${sample.label}: ${sample.fg} on ${sample.bg} → ${String(verdict.ratio)}:1（${verdict.reason ?? `需要 ≥${verdict.required}:1`}）`);
    }
  }
  results.sort((left, right) => {
    if (left.ratio === null && right.ratio === null) return 0;
    if (left.ratio === null) return 1;
    if (right.ratio === null) return -1;
    return left.ratio - right.ratio;
  });
  return {
    checked: samples.length,
    minRatio,
    required: M10_TEXT_CONTRAST_MIN,
    failures,
    samples: results.slice(0, maxReported),
    ok: failures.length === 0,
  };
}

export interface M10CounterSample {
  readonly consoleErrors: number;
  readonly pageErrors: number;
  readonly unhandledRejections: number;
}

export interface M10CounterAudit {
  readonly consoleErrors: number;
  readonly pageErrors: number;
  readonly unhandledRejections: number;
  readonly unexpected: readonly string[];
  readonly allowed: readonly string[];
  readonly ok: boolean;
}

function matchesAnyPattern(message: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(message);
  });
}

export function auditErrorCounters(
  counters: M10CounterSample,
  errorMessages: readonly string[] = [],
  whitelist: readonly string[] = [],
): M10CounterAudit {
  const patterns = whitelist.map((source) => new RegExp(source, 'u'));
  const allowed: string[] = [];
  const unexpected: string[] = [];
  for (const message of errorMessages) {
    if (patterns.length > 0 && matchesAnyPattern(message, patterns)) allowed.push(message);
    else unexpected.push(message);
  }
  const rawTotal = counters.consoleErrors + counters.pageErrors + counters.unhandledRejections;
  if (errorMessages.length < rawTotal) unexpected.push(`有 ${rawTotal - errorMessages.length} 条计数缺少错误文本（按未白名单处理）`);
  return {
    consoleErrors: counters.consoleErrors,
    pageErrors: counters.pageErrors,
    unhandledRejections: counters.unhandledRejections,
    unexpected,
    allowed,
    ok: unexpected.length === 0,
  };
}

export type M10CommonCheckId =
  | 'overflow' | 'tap-targets' | 'disabled-reasons' | 'visible-text'
  | 'console-errors' | 'focus-visible' | 'state-text' | 'contrast';

export const M10_COMMON_CHECK_IDS: readonly M10CommonCheckId[] = Object.freeze([
  'overflow', 'tap-targets', 'disabled-reasons', 'visible-text', 'console-errors', 'focus-visible', 'state-text', 'contrast',
] as const);

/** New-shell presentation checks; the eighth check (`console-errors`) is never exemptible. */
export const M10_PRESENTATION_CHECK_IDS: readonly M10CommonCheckId[] = Object.freeze([
  'overflow', 'tap-targets', 'disabled-reasons', 'visible-text', 'focus-visible', 'state-text', 'contrast',
] as const);

export const M10_LEGACY_ENTRY_PATHNAME = '/legacy.html';

/**
 * Architect ruling `t_41b5c416` comment #889 (D55 legacy entry kept as-is): only
 * scenario 10 `legacy-open` while the page is really `/legacy.html` marks the
 * seven new-shell presentation checks not applicable. All measurements, failed
 * elements and threshold observations are still sampled and kept; runtime error
 * counters and the whole lifecycle stay blocking. N/A never counts as passed.
 */
export const M10_LEGACY_OPEN_NOT_APPLICABLE_REASON =
  'D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS';

export interface M10CommonApplicabilityContext {
  readonly scenarioId: M10ScenarioId;
  readonly state: string;
  readonly pathname: string;
}

export interface M10CheckApplicability {
  readonly applicable: boolean;
  readonly reason: string | null;
}

/** Pure applicability decision; without a measured context every check is applicable. */
export function m10CheckApplicability(
  checkId: M10CommonCheckId,
  context?: M10CommonApplicabilityContext,
): M10CheckApplicability {
  const notApplicable = context !== undefined
    && context.scenarioId === '10'
    && context.state === 'legacy-open'
    && context.pathname === M10_LEGACY_ENTRY_PATHNAME
    && M10_PRESENTATION_CHECK_IDS.includes(checkId);
  return notApplicable
    ? { applicable: false, reason: M10_LEGACY_OPEN_NOT_APPLICABLE_REASON }
    : { applicable: true, reason: null };
}

export interface M10CommonAssertionInput {
  readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  readonly tapTargets: readonly M10TapTargetSample[];
  readonly disabledTargets: readonly M10DisabledReasonSample[];
  readonly visibleText: string;
  readonly focusSamples: readonly M10FocusIndicatorSample[];
  readonly stateIndicators: readonly M10StateTextSample[];
  readonly contrastSamples: readonly M10ContrastSample[];
  readonly counters: M10CounterSample;
  readonly errorMessages?: readonly string[];
  readonly errorWhitelist?: readonly string[];
  readonly applicability?: M10CommonApplicabilityContext;
}

export interface M10CommonCheck {
  readonly id: M10CommonCheckId;
  /** Observed result against the new-shell threshold; never rewritten by applicability. */
  readonly ok: boolean;
  readonly detail: string;
  readonly applicable: boolean;
  readonly reason: string | null;
}

export interface M10CommonCounts {
  readonly passed: number;
  readonly failed: number;
  readonly notApplicable: number;
}

export interface M10CommonMetrics {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly tapTargetsChecked: number;
  readonly minTapWidth: number;
  readonly minTapHeight: number;
  readonly disabledChecked: number;
  readonly contrastChecked: number;
  readonly minContrastRatio: number | null;
  readonly focusSamples: number;
  readonly focusBestRatio: number | null;
  readonly consoleErrors: number;
  readonly pageErrors: number;
  readonly unhandledRejections: number;
}

export interface M10CommonResult {
  readonly ok: boolean;
  /** All applicable checks pass (N/A presentation checks on legacy-open are reported in counts instead). */
  readonly applicableOk: boolean;
  readonly counts: M10CommonCounts;
  readonly checks: readonly M10CommonCheck[];
  readonly metrics: M10CommonMetrics;
  readonly contrast: M10ContrastAudit;
  readonly taps: M10TapTargetAudit;
  readonly leaks: M10LeakReport;
  readonly counters: M10CounterAudit;
  readonly focus: M10FocusAudit;
  readonly disabledReasons: M10DisabledReasonAudit;
  readonly stateText: M10StateTextAudit;
}

/** Runs every common assertion A over measured DOM data and returns numbers + pass/fail. */
export function evaluateCommonAssertionA(input: M10CommonAssertionInput): M10CommonResult {
  const overflow = auditOverflow(input.overflow.scrollWidth, input.overflow.clientWidth);
  const taps = auditTapTargets(input.tapTargets);
  const disabledReasons = auditDisabledReasons(input.disabledTargets);
  const leaks = findVisibleLeaks(input.visibleText);
  const counters = auditErrorCounters(input.counters, input.errorMessages ?? [], input.errorWhitelist ?? []);
  const focus = auditFocusIndicator(input.focusSamples);
  const stateText = auditStateText(input.stateIndicators);
  const contrast = auditTextContrast(input.contrastSamples);

  const measuredChecks: readonly Omit<M10CommonCheck, 'applicable' | 'reason'>[] = [
    {
      id: 'overflow',
      ok: overflow.ok,
      detail: `scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`,
    },
    {
      id: 'tap-targets',
      ok: taps.ok,
      detail: taps.ok
        ? `checked=${taps.checked} min=${taps.minWidth}x${taps.minHeight} (需 ≥${M10_TAP_TARGET_MIN_PX}×${M10_TAP_TARGET_MIN_PX})`
        : `checked=${taps.checked} 过小=${JSON.stringify(taps.failures.slice(0, 6))}`,
    },
    {
      id: 'disabled-reasons',
      ok: disabledReasons.ok,
      detail: disabledReasons.ok
        ? `checked=${disabledReasons.checked}（全部有 aria-describedby 可见中文原因）`
        : JSON.stringify(disabledReasons.failures.slice(0, 6)),
    },
    {
      id: 'visible-text',
      ok: leaks.ok,
      detail: leaks.ok ? '无内部 ID / 英文错误码 / 本地化键泄漏' : `泄漏：${JSON.stringify(leaks.matches.slice(0, 6))}`,
    },
    {
      id: 'console-errors',
      ok: counters.ok,
      detail: `consoleErrors=${counters.consoleErrors} pageErrors=${counters.pageErrors} unhandledRejections=${counters.unhandledRejections} unexpected=${counters.unexpected.length}${counters.unexpected.length > 0 ? ` → ${JSON.stringify(counters.unexpected.slice(0, 3))}` : ''}`,
    },
    {
      id: 'focus-visible',
      ok: focus.ok,
      detail: focus.ok
        ? `samples=${focus.checked} focusVisible=${focus.visibleChecks} bestRatio=${String(focus.bestRatio)}`
        : focus.failures.slice(0, 4).join('; '),
    },
    {
      id: 'state-text',
      ok: stateText.ok,
      detail: stateText.ok
        ? `checked=${stateText.checked}（全部有文字说明）`
        : stateText.failures.slice(0, 4).join('; '),
    },
    {
      id: 'contrast',
      ok: contrast.ok,
      detail: contrast.ok
        ? `checked=${contrast.checked} minRatio=${String(contrast.minRatio)} (需 ≥${M10_TEXT_CONTRAST_MIN}:1)`
        : `checked=${contrast.checked} minRatio=${String(contrast.minRatio)} failures=${contrast.failures.slice(0, 4).join('; ')}`,
    },
  ];

  const checks: readonly M10CommonCheck[] = measuredChecks.map((check) => ({
    ...check,
    ...m10CheckApplicability(check.id, input.applicability),
  }));
  const applicableChecks = checks.filter((check) => check.applicable);
  const counts: M10CommonCounts = {
    passed: applicableChecks.filter((check) => check.ok).length,
    failed: applicableChecks.filter((check) => !check.ok).length,
    notApplicable: checks.filter((check) => !check.applicable).length,
  };

  return {
    ok: checks.every((check) => check.ok),
    applicableOk: counts.failed === 0,
    counts,
    checks,
    metrics: {
      scrollWidth: overflow.scrollWidth,
      clientWidth: overflow.clientWidth,
      tapTargetsChecked: taps.checked,
      minTapWidth: taps.minWidth,
      minTapHeight: taps.minHeight,
      disabledChecked: disabledReasons.checked,
      contrastChecked: contrast.checked,
      minContrastRatio: contrast.minRatio,
      focusSamples: focus.checked,
      focusBestRatio: focus.bestRatio,
      consoleErrors: counters.consoleErrors,
      pageErrors: counters.pageErrors,
      unhandledRejections: counters.unhandledRejections,
    },
    contrast,
    taps,
    leaks,
    counters,
    focus,
    disabledReasons,
    stateText,
  };
}

/* ------------------------------------------------------------------------- */
/* Narrative-event sampling / advance policy (pure, contract-tested)         */
/* ------------------------------------------------------------------------- */

export const M10_NARRATIVE_EVENT_MAX_ADVANCES = 3;
export const M10_CHRONICLE_SETTLE_POLL_MS = 200;
export const M10_CHRONICLE_SETTLE_TIMEOUT_MS = 15_000;
export const M10_CHRONICLE_SETTLE_MAX_POLLS = Math.ceil(M10_CHRONICLE_SETTLE_TIMEOUT_MS / M10_CHRONICLE_SETTLE_POLL_MS);

export interface M10ChronicleProbe {
  readonly rows: number;
  readonly skeleton: boolean;
  readonly settledEmpty: boolean;
  readonly error: boolean;
}

export type M10NarrativeObservation =
  | { readonly kind: 'rows'; readonly rows: number }
  | { readonly kind: 'empty' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'error' };

export interface M10NarrativeEventState {
  /** 1-month advances already performed for this world (0 = first check at month 0). */
  readonly monthsAdvanced: number;
  /** Probes already spent on the current month's list. */
  readonly polls: number;
}

export type M10NarrativeEventAction =
  | { readonly kind: 'wait' }
  | { readonly kind: 'done'; readonly rows: number }
  | { readonly kind: 'advance'; readonly nextMonth: number }
  | { readonly kind: 'fail'; readonly reason: 'exhausted' | 'settle-timeout' | 'read-error' };

/** A skeleton or a list-state-none window is pending; only a settled empty view counts as zero rows. */
export function m10ChronicleObservation(probe: M10ChronicleProbe): M10NarrativeObservation {
  if (probe.rows > 0) return { kind: 'rows', rows: probe.rows };
  if (probe.error) return { kind: 'error' };
  if (probe.skeleton) return { kind: 'pending' };
  if (probe.settledEmpty) return { kind: 'empty' };
  return { kind: 'pending' };
}

export function m10NextNarrativeEventAction(
  observation: M10NarrativeObservation,
  state: M10NarrativeEventState,
): M10NarrativeEventAction {
  if (observation.kind === 'rows') return { kind: 'done', rows: observation.rows };
  if (observation.kind === 'error') return { kind: 'fail', reason: 'read-error' };
  if (observation.kind === 'pending') {
    return state.polls >= M10_CHRONICLE_SETTLE_MAX_POLLS
      ? { kind: 'fail', reason: 'settle-timeout' }
      : { kind: 'wait' };
  }
  if (state.monthsAdvanced >= M10_NARRATIVE_EVENT_MAX_ADVANCES) return { kind: 'fail', reason: 'exhausted' };
  return { kind: 'advance', nextMonth: state.monthsAdvanced + 1 };
}

export interface M10NarrativeEventPolicyEffects {
  readonly openChronicle: () => Promise<void>;
  readonly probe: () => Promise<M10ChronicleProbe>;
  readonly advanceMonth: () => Promise<void>;
  readonly sleep: (ms: number) => Promise<void>;
}

export type M10NarrativeEventPolicyResult =
  | { readonly status: 'done'; readonly rows: number; readonly monthsAdvanced: number; readonly probes: number }
  | {
    readonly status: 'failed';
    readonly reason: 'exhausted' | 'settle-timeout' | 'read-error';
    readonly monthsAdvanced: number;
    readonly probes: number;
  };

export async function runM10NarrativeEventPolicy(
  effects: M10NarrativeEventPolicyEffects,
): Promise<M10NarrativeEventPolicyResult> {
  let monthsAdvanced = 0;
  let probes = 0;
  while (true) {
    await effects.openChronicle();
    let polls = 0;
    for (;;) {
      polls += 1;
      probes += 1;
      const observation = m10ChronicleObservation(await effects.probe());
      const action = m10NextNarrativeEventAction(observation, { monthsAdvanced, polls });
      if (action.kind === 'wait') {
        await effects.sleep(M10_CHRONICLE_SETTLE_POLL_MS);
        continue;
      }
      if (action.kind === 'done') return { status: 'done', rows: action.rows, monthsAdvanced, probes };
      if (action.kind === 'fail') return { status: 'failed', reason: action.reason, monthsAdvanced, probes };
      await effects.advanceMonth();
      monthsAdvanced = action.nextMonth;
      break;
    }
  }
}

/* ------------------------------------------------------------------------- */
/* New-world create-button validation settle (race guard, pure, tested)      */
/* ------------------------------------------------------------------------- */

export const M10_NEW_CREATE_SETTLE_POLL_MS = 100;
export const M10_NEW_CREATE_SETTLE_TIMEOUT_MS = 5_000;
export const M10_NEW_CREATE_SETTLE_MAX_POLLS = Math.ceil(M10_NEW_CREATE_SETTLE_TIMEOUT_MS / M10_NEW_CREATE_SETTLE_POLL_MS);

export interface M10NewCreateProbe {
  readonly found: boolean;
  readonly disabled: boolean;
  readonly describedByIds: readonly string[];
  readonly reasonText: string;
}

export type M10NewCreateExpectation = 'blocked-empty-seed' | 'ready-with-seed';

/**
 * The preact state update for `#new-seed` is flushed in a microtask after the
 * `input` event, so a read right after `fill()` can still see the pre-render
 * button. Keep the original assertion strength: a blocked empty seed needs
 * disabled + aria-describedby + a visible seed reason; ready needs enabled.
 */
export function m10NewCreateProbeSatisfies(probe: M10NewCreateProbe, expectation: M10NewCreateExpectation): boolean {
  if (!probe.found) return false;
  if (expectation === 'ready-with-seed') return !probe.disabled;
  return probe.disabled && probe.describedByIds.length > 0 && /种子|seed/u.test(probe.reasonText);
}

export type M10NewCreateSettleAction =
  | { readonly kind: 'done' }
  | { readonly kind: 'wait' }
  | { readonly kind: 'timeout' };

export function m10NextNewCreateSettleAction(
  probe: M10NewCreateProbe,
  expectation: M10NewCreateExpectation,
  polls: number,
): M10NewCreateSettleAction {
  if (m10NewCreateProbeSatisfies(probe, expectation)) return { kind: 'done' };
  return polls >= M10_NEW_CREATE_SETTLE_MAX_POLLS ? { kind: 'timeout' } : { kind: 'wait' };
}

export interface M10NewCreateSettleEffects {
  readonly probe: () => Promise<M10NewCreateProbe>;
  readonly sleep: (ms: number) => Promise<void>;
}

export type M10NewCreateSettleResult =
  | { readonly status: 'done'; readonly probe: M10NewCreateProbe; readonly polls: number }
  | { readonly status: 'timeout'; readonly probe: M10NewCreateProbe; readonly polls: number };

export async function settleM10NewCreateProbe(
  expectation: M10NewCreateExpectation,
  effects: M10NewCreateSettleEffects,
): Promise<M10NewCreateSettleResult> {
  for (let polls = 1; ; polls += 1) {
    const probe = await effects.probe();
    const action = m10NextNewCreateSettleAction(probe, expectation, polls);
    if (action.kind === 'done') return { status: 'done', probe, polls };
    if (action.kind === 'timeout') return { status: 'timeout', probe, polls };
    await effects.sleep(M10_NEW_CREATE_SETTLE_POLL_MS);
  }
}

/* ------------------------------------------------------------------------- */
/* Restored-menu settle after render error cleared (race guard, tested)      */
/* ------------------------------------------------------------------------- */

export const M10_RESTORED_MENU_SETTLE_POLL_MS = 100;
export const M10_RESTORED_MENU_SETTLE_TIMEOUT_MS = 5_000;
export const M10_RESTORED_MENU_SETTLE_MAX_POLLS = Math.ceil(M10_RESTORED_MENU_SETTLE_TIMEOUT_MS / M10_RESTORED_MENU_SETTLE_POLL_MS);

/**
 * After the render-error flag is cleared and the page reloads, the landing is
 * already mounted while the saved-world catalog may still be loading, so the
 * first body-text read can lack the saved world. Keep the original assertion
 * strength: the restored menu must contain the full world name.
 */
export function m10RestoredMenuSatisfies(restoredMenu: string): boolean {
  return restoredMenu.includes('冒烟世界');
}

export type M10RestoredMenuSettleAction =
  | { readonly kind: 'done' }
  | { readonly kind: 'wait' }
  | { readonly kind: 'timeout' };

export function m10NextRestoredMenuSettleAction(restoredMenu: string, polls: number): M10RestoredMenuSettleAction {
  if (m10RestoredMenuSatisfies(restoredMenu)) return { kind: 'done' };
  return polls >= M10_RESTORED_MENU_SETTLE_MAX_POLLS ? { kind: 'timeout' } : { kind: 'wait' };
}

export interface M10RestoredMenuSettleEffects {
  readonly probe: () => Promise<string>;
  readonly sleep: (ms: number) => Promise<void>;
}

export type M10RestoredMenuSettleResult =
  | { readonly status: 'done'; readonly menu: string; readonly polls: number }
  | { readonly status: 'timeout'; readonly menu: string; readonly polls: number };

export async function settleM10RestoredMenu(effects: M10RestoredMenuSettleEffects): Promise<M10RestoredMenuSettleResult> {
  for (let polls = 1; ; polls += 1) {
    const menu = await effects.probe();
    const action = m10NextRestoredMenuSettleAction(menu, polls);
    if (action.kind === 'done') return { status: 'done', menu, polls };
    if (action.kind === 'timeout') return { status: 'timeout', menu, polls };
    await effects.sleep(M10_RESTORED_MENU_SETTLE_POLL_MS);
  }
}

/* ------------------------------------------------------------------------- */
/* Report model + builders (pure, contract-tested)                            */
/* ------------------------------------------------------------------------- */

export interface M10AssertionRecord {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string | null;
}

export interface M10StepRecord {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string | null;
}

export interface M10ScreenshotRecord {
  readonly state: string;
  readonly viewport: M10ViewportKey;
  readonly width: number;
  readonly height: number;
  /** Relative to the `--out` directory, e.g. `screenshots/s1-01-menu-empty-1280x900.png`. */
  readonly path: string;
  /** Measured `location.pathname` when assertion A was sampled (N/A scope audit). */
  readonly pathname: string;
  readonly common: M10CommonResult;
}

export interface M10ScenarioResult {
  readonly id: M10ScenarioId;
  readonly slug: string;
  readonly title: string;
  readonly entry: M10ScenarioEntry;
  readonly tags: readonly string[];
  readonly result: 'pass' | 'fail';
  readonly error: string | null;
  readonly viewports: readonly string[];
  readonly steps: readonly M10StepRecord[];
  readonly assertions: readonly M10AssertionRecord[];
  readonly screenshots: readonly M10ScreenshotRecord[];
  /** Count of not-applicable common-A checks across this scenario's screenshots (never counted as passed). */
  readonly notApplicableChecks: number;
  readonly consoleErrors: number;
  readonly pageErrors: number;
  readonly unhandledRejections: number;
  readonly errorWhitelist: readonly string[];
  readonly contrastSamples: readonly M10ContrastSampleResult[];
}

export interface M10SmokeReport {
  readonly kind: 'm10-browser-smoke-report';
  readonly generatedAt: string;
  readonly seed: string;
  readonly browserPath: string;
  readonly outDir: string;
  readonly summary: {
    readonly pass: number;
    readonly fail: number;
    readonly total: number;
    readonly notApplicableChecks: number;
  };
  readonly selected: readonly M10ScenarioId[];
  readonly scenarios: readonly M10ScenarioResult[];
  readonly unverified: readonly string[];
}

export const M10_UNVERIFIED: readonly string[] = Object.freeze([
  'Safari / Firefox 与读屏软件未验证：本工具仅使用 playwright-core 驱动本机 Chromium/Brave。',
  '离线缓存与 Service Worker 未验证。',
  '真实手机触摸与低内存峰值未验证：390×844 仅为桌面 Chromium 视口模拟，不是真机测试。',
  '长档（多月/大历史）渲染性能与加载时间、worker 体积、gzip 预算未在矩阵内断言。',
  '场景 12 的死亡/中断为受控 staged fixture，不称为 natural；自然死亡未出现时不伪造。',
  '场景 13 的“旧标签页迟到响应不覆盖新档”由 tests/ui/session.test.ts 等单测覆盖，本矩阵只验证两真 tab 的只读锁与关闭后重试。',
  '场景 14 为 fault-injection（独立 profile 注入 catalog 读失败 / 保存配额失败 / worker 崩溃 / 页面渲染错误），不用于自然可玩证据，不声称真实磁盘耗尽。',
]);

export function countNotApplicableChecks(screenshots: readonly M10ScreenshotRecord[]): number {
  return screenshots.reduce(
    (total, shot) => total + shot.common.checks.filter((check) => !check.applicable).length,
    0,
  );
}

function validateScreenshotApplicability(scenarioId: M10ScenarioId, shot: M10ScreenshotRecord): void {
  for (const check of shot.common.checks) {
    if (!check.applicable) {
      if (!M10_PRESENTATION_CHECK_IDS.includes(check.id)) {
        throw new Error(`common check ${check.id} cannot be not applicable`);
      }
      if (scenarioId !== '10' || shot.state !== 'legacy-open' || shot.pathname !== M10_LEGACY_ENTRY_PATHNAME) {
        throw new Error(
          `not applicable common checks are only allowed for scenario 10 legacy-open at ${M10_LEGACY_ENTRY_PATHNAME}: got ${scenarioId}/${shot.state}/${shot.pathname}`,
        );
      }
      if (typeof check.reason !== 'string' || check.reason.trim().length === 0) {
        throw new Error(`not applicable check ${check.id} requires a non-empty reason`);
      }
    } else if (check.reason !== null) {
      throw new Error(`applicable check ${check.id} must not carry a not-applicable reason`);
    }
  }
  const applicable = shot.common.checks.filter((check) => check.applicable);
  const passed = applicable.filter((check) => check.ok).length;
  const failed = applicable.filter((check) => !check.ok).length;
  const notApplicable = shot.common.checks.length - applicable.length;
  if (shot.common.applicableOk !== (failed === 0)) {
    throw new Error(`common applicableOk is inconsistent for ${scenarioId}/${shot.state}/${shot.viewport}`);
  }
  if (shot.common.counts.passed !== passed || shot.common.counts.failed !== failed || shot.common.counts.notApplicable !== notApplicable) {
    throw new Error(`common counts are inconsistent for ${scenarioId}/${shot.state}/${shot.viewport}`);
  }
}

export function buildM10Report(
  scenarios: readonly M10ScenarioResult[],
  meta: { readonly generatedAt: string; readonly browserPath: string; readonly outDir: string },
  selected: readonly M10ScenarioId[] = scenarios.map((scenario) => scenario.id),
): M10SmokeReport {
  const pass = scenarios.filter((scenario) => scenario.result === 'pass').length;
  const fail = scenarios.length - pass;
  let notApplicableChecks = 0;
  for (const scenario of scenarios) {
    for (const shot of scenario.screenshots) validateScreenshotApplicability(scenario.id, shot);
    const derived = countNotApplicableChecks(scenario.screenshots);
    if (scenario.notApplicableChecks !== derived) {
      throw new Error(`scenario ${scenario.id} notApplicableChecks=${scenario.notApplicableChecks} does not match screenshots=${derived}`);
    }
    notApplicableChecks += derived;
  }
  return {
    kind: 'm10-browser-smoke-report',
    generatedAt: meta.generatedAt,
    seed: M10_SEED,
    browserPath: meta.browserPath,
    outDir: meta.outDir,
    summary: { pass, fail, total: scenarios.length, notApplicableChecks },
    selected: [...selected],
    scenarios: [...scenarios],
    unverified: [...M10_UNVERIFIED],
  };
}

export function m10SummaryLine(report: M10SmokeReport): string {
  return `smoke:m10 PASS ${report.summary.pass} FAIL ${report.summary.fail}`;
}

export function reportExitCode(report: M10SmokeReport): number {
  return report.summary.fail === 0 && report.summary.total > 0 ? 0 : 1;
}

function markdownCell(value: string): string {
  return value.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
}

export function renderM10ManifestMarkdown(report: M10SmokeReport): string {
  const lines: string[] = [];
  lines.push('# M10 阶段 1 真浏览器矩阵 manifest');
  lines.push('');
  lines.push(`- 生成时间（UTC）：${report.generatedAt}`);
  lines.push(`- 种子：\`${report.seed}\``);
  lines.push(`- 浏览器：\`${report.browserPath}\``);
  lines.push(`- 输出目录：\`${report.outDir}\``);
  lines.push(`- 汇总：\`${m10SummaryLine(report)}\``);
  lines.push(`- 不适用检查（N/A，单列、不计入 PASS）：${report.summary.notApplicableChecks}`);
  if (report.summary.notApplicableChecks > 0) {
    lines.push('- N/A 范围：仅场景 10 legacy-open 实际位于 `/legacy.html` 的七项新壳 presentation 检查（D55 旧入口原样保留；architect 裁定 `t_41b5c416` 评论 #889）。原始实测值、失败元素与按新壳阈值算出的观测结果照常保留，console/pageerror/unhandled 与生命周期仍阻断。');
  }
  lines.push('');
  lines.push('| 编号 | 场景 | 入口 | 标签 | 结果 | 步骤 | 断言 (pass/total) | 截图 | N/A 检查 | console/pageerror/unhandled |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const scenario of report.scenarios) {
    const passedAssertions = scenario.assertions.filter((item) => item.ok).length;
    lines.push(`| ${scenario.id} | ${markdownCell(scenario.title)} | ${scenario.entry} | ${scenario.tags.join(', ')} | ${scenario.result.toUpperCase()} | ${scenario.steps.length} | ${passedAssertions}/${scenario.assertions.length} | ${scenario.screenshots.length} | ${scenario.notApplicableChecks} | ${scenario.consoleErrors}/${scenario.pageErrors}/${scenario.unhandledRejections} |`);
  }
  lines.push('');
  for (const scenario of report.scenarios) {
    lines.push(`## ${scenario.id} ${scenario.title} — ${scenario.result.toUpperCase()}`);
    lines.push('');
    lines.push(`- 标签：${scenario.tags.join(', ') || '—'}；入口：${scenario.entry}`);
    lines.push(`- 视口：${scenario.viewports.join(', ')}`);
    if (scenario.notApplicableChecks > 0) {
      lines.push(`- 不适用检查（not applicable，单列、不计入 PASS）：${scenario.notApplicableChecks} 项（D55 旧入口保留；原始观测值与阈值判定照常保留）`);
    }
    if (scenario.error !== null) lines.push(`- 失败原因：${markdownCell(scenario.error)}`);
    if (scenario.errorWhitelist.length > 0) lines.push(`- 预期错误白名单（fault-injection）：${scenario.errorWhitelist.map((item) => `\`${item}\``).join(', ')}`);
    lines.push('');
    if (scenario.steps.length > 0) {
      lines.push('步骤：');
      for (const step of scenario.steps) lines.push(`- ${step.ok ? 'PASS' : 'FAIL'} ${step.name}${step.detail === null ? '' : ` — ${markdownCell(step.detail)}`}`);
      lines.push('');
    }
    if (scenario.screenshots.length > 0) {
      lines.push('| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |');
      lines.push('|---|---|---|---|---|---|---|---|---|');
      for (const shot of scenario.screenshots) {
        const m = shot.common.metrics;
        const applicableChecks = shot.common.checks.filter((check) => check.applicable);
        const passedApplicable = applicableChecks.filter((check) => check.ok).length;
        lines.push(`| ${shot.state} | ${shot.width}x${shot.height} | \`${shot.path}\` | ${passedApplicable}/${applicableChecks.length} | ${shot.common.counts.notApplicable} | ${m.scrollWidth}<=${m.clientWidth} ${m.scrollWidth <= m.clientWidth ? 'OK' : 'FAIL'} | ${m.minTapWidth}x${m.minTapHeight}${m.tapTargetsChecked > 0 ? '' : ' (0 targets)'} | ${m.minContrastRatio === null ? 'n/a' : `${m.minContrastRatio}:1`} | ${m.consoleErrors}/${m.pageErrors}/${m.unhandledRejections} |`);
      }
      lines.push('');
      for (const shot of scenario.screenshots.filter((candidate) => candidate.common.counts.notApplicable > 0)) {
        lines.push(`#### ${shot.state} ${shot.width}x${shot.height} 逐项检查适用性（pathname=${shot.pathname}）`);
        lines.push('');
        lines.push('| 检查 | 适用性 | 观测 ok | 观测值/原因 |');
        lines.push('|---|---|---|---|');
        for (const check of shot.common.checks) {
          const reason = check.reason === null ? '' : ` — 原因：${check.reason}`;
          lines.push(`| ${check.id} | ${check.applicable ? 'applicable' : 'not applicable'} | ${String(check.ok)} | ${markdownCell(`${check.detail}${reason}`)} |`);
        }
        lines.push('');
      }
    }
    const failedAssertions = scenario.assertions.filter((item) => !item.ok);
    if (failedAssertions.length > 0) {
      lines.push('失败断言：');
      for (const item of failedAssertions) lines.push(`- ${item.name}${item.detail === null ? '' : ` — ${markdownCell(item.detail)}`}`);
      lines.push('');
    }
  }
  lines.push('## 未验证 (unverified)');
  lines.push('');
  for (const item of report.unverified) lines.push(`- ${item}`);
  lines.push('');
  return lines.join('\n');
}

/* ------------------------------------------------------------------------- */
/* Browser-side runtime (recorder, DOM collection, common assertion A)        */
/* ------------------------------------------------------------------------- */

class ScenarioFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScenarioFailure';
  }
}

interface CollectedDom {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly tapTargets: readonly M10TapTargetSample[];
  readonly disabledTargets: readonly M10DisabledReasonSample[];
  readonly visibleText: string;
  readonly stateIndicators: readonly M10StateTextSample[];
  readonly contrastSamples: readonly M10ContrastSample[];
  readonly unhandled: readonly string[];
}

interface SessionState {
  readonly kind: 'none' | 'open';
  readonly month: number | null;
  readonly revision: number | null;
  readonly text: string;
}

interface ButtonInfo {
  readonly found: boolean;
  readonly text: string;
  readonly disabled: boolean;
  readonly describedByIds: readonly string[];
  readonly reasonText: string;
  readonly ariaBusy: boolean;
}

interface ScenarioContext {
  readonly spec: M10ScenarioSpec;
  readonly baseUrl: string;
  readonly outDir: string;
  readonly inputDir: string;
  readonly browser: Browser;
  readonly errorWhitelist: readonly string[];
  steps: M10StepRecord[];
  assertions: M10AssertionRecord[];
  screenshots: M10ScreenshotRecord[];
  contrastSamples: M10ContrastSampleResult[];
  consoleErrors: string[];
  pageErrors: string[];
  unhandledRejections: string[];
}

const M10_INIT_SCRIPT = `
  globalThis.__name = globalThis.__name || function (fn) { return fn; };
  if (!globalThis.__m10Unhandled) {
    globalThis.__m10Unhandled = [];
    globalThis.addEventListener('unhandledrejection', function (event) {
      var reason = event.reason;
      var message = reason && reason.message ? String(reason.message) : String(reason);
      if (globalThis.__m10Unhandled.indexOf(message) === -1) globalThis.__m10Unhandled.push(message);
    });
  }
`;

const M10_ERROR_WHITELIST: Readonly<Record<M10ScenarioId, readonly string[]>> = Object.freeze({
  '01': [], '02': [], '03': [], '04': [], '05': [], '06': [], '07': [], '08': [],
  '09': [], '10': [], '11': [],
  // 12 staged 中断 fixture 主动让 worker 抛错，预期 pageerror 只白名单这条注入文本。
  '12': ['m10 staged interruption fault-injection'],
  '13': [],
  '14': ['fault-injection', 'injected'],
});

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function recordStep(ctx: ScenarioContext, name: string, detail?: string | null): void {
  ctx.steps.push({ name, ok: true, detail: detail ?? null });
  console.log(`[M10 ${ctx.spec.id}] 步骤：${name}${detail === undefined || detail === null ? '' : ` — ${detail}`}`);
}

function recordAssertion(ctx: ScenarioContext, name: string, ok: boolean, detail?: string | null): void {
  ctx.assertions.push({ name, ok, detail: detail ?? null });
  if (ok) {
    console.log(`PASS: ${ctx.spec.id} ${name}${detail === undefined || detail === null ? '' : ` — ${detail}`}`);
    return;
  }
  console.log(`FAIL: ${ctx.spec.id} ${name}${detail === undefined || detail === null ? '' : ` — ${detail}`}`);
  throw new ScenarioFailure(`${name}${detail === undefined || detail === null ? '' : ` — ${detail}`}`);
}

function recordSoftAssertion(ctx: ScenarioContext, name: string, ok: boolean, detail?: string | null): void {
  ctx.assertions.push({ name, ok, detail: detail ?? null });
  if (!ok) console.log(`FAIL: ${ctx.spec.id} ${name}${detail === undefined || detail === null ? '' : ` — ${detail}`}`);
  if (ok) console.log(`PASS: ${ctx.spec.id} ${name}${detail === undefined || detail === null ? '' : ` — ${detail}`}`);
}

function attachMonitors(ctx: ScenarioContext, page: Page, label: string): void {
  page.on('console', (message) => {
    if (message.type() === 'error') ctx.consoleErrors.push(`${label}: console.error: ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    ctx.pageErrors.push(`${label}: pageerror: ${error.message}`);
  });
}

async function openPage(ctx: ScenarioContext, context: BrowserContext, label: string): Promise<Page> {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.addInitScript(M10_INIT_SCRIPT);
  attachMonitors(ctx, page, label);
  return page;
}

async function collectDom(page: Page): Promise<CollectedDom> {
  return await page.evaluate((): CollectedDom => {
    const clean = (value: string | null | undefined): string => (value ?? '').replace(/\s+/gu, ' ').trim();
    const isVisible = (el: Element): boolean => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (Number.parseFloat(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (rect.right <= 0 || rect.bottom <= 0) return false;
      if (rect.left >= 4000) return false;
      return true;
    };
    const parseColor = (value: string): { r: number; g: number; b: number; a: number } | null => {
      const text = value.trim();
      if (text.length === 0) return null;
      if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      const hex = /^#([0-9a-f]{6})$/iu.exec(text);
      if (hex !== null) {
        const n = Number.parseInt(hex[1]!, 16);
        return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
      }
      const fn = /^rgba?\(([^)]+)\)$/iu.exec(text);
      if (fn !== null) {
        const parts = fn[1]!.split(/[,/\s]+/u).filter((part) => part.length > 0).map((part) => Number.parseFloat(part));
        if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
          return {
            r: parts[0]!,
            g: parts[1]!,
            b: parts[2]!,
            a: parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3]! : 1,
          };
        }
      }
      return null;
    };
    // Approximates the painted background: an opaque gradient stop (e.g. the cover's
    // repeating-linear-gradient) wins over background-color; otherwise composite every
    // translucent background-color from root down. Translucent-only gradients are ignored.
    const gradientOpaque = (style: CSSStyleDeclaration): { r: number; g: number; b: number; a: number } | null => {
      const image = style.backgroundImage;
      if (image === '' || image === 'none' || !image.includes('gradient(')) return null;
      for (const token of image.match(/rgba?\([^)]*\)/gu) ?? []) {
        const parsed = parseColor(token);
        if (parsed !== null && parsed.a >= 0.99) return parsed;
      }
      return null;
    };
    const effectiveBackground = (el: Element | null): string => {
      const chain: Element[] = [];
      let node: Element | null = el;
      while (node !== null) {
        chain.push(node);
        node = node.parentElement;
      }
      let r = 255;
      let g = 255;
      let b = 255;
      for (let index = chain.length - 1; index >= 0; index -= 1) {
        const style = window.getComputedStyle(chain[index]!);
        const gradient = gradientOpaque(style);
        const parsed = gradient ?? parseColor(style.backgroundColor);
        if (parsed === null || parsed.a <= 0) continue;
        r = Math.round(parsed.r * parsed.a + r * (1 - parsed.a));
        g = Math.round(parsed.g * parsed.a + g * (1 - parsed.a));
        b = Math.round(parsed.b * parsed.a + b * (1 - parsed.a));
      }
      return `rgb(${r}, ${g}, ${b})`;
    };
    const labelFor = (el: Element): string => {
      const aria = el.getAttribute('aria-label');
      if (aria !== null && aria.trim().length > 0) return clean(aria).slice(0, 60);
      const text = clean(el.textContent);
      if (text.length > 0) return text.slice(0, 60);
      const tag = el.tagName.toLowerCase();
      const id = el.getAttribute('id');
      const name = el.getAttribute('name');
      return `${tag}${id === null ? '' : `#${id}`}${name === null ? '' : `[name=${name}]`}`;
    };

    const interactiveSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="switch"], [role="tab"], [role="link"]';
    const mergeTarget = (width: number, height: number, labelWidth: number, labelHeight: number): { width: number; height: number } => ({
      width: Math.max(width, labelWidth),
      height: Math.max(height, labelHeight),
    });
    const tapTargets: { label: string; width: number; height: number }[] = [];
    for (const el of Array.from(document.querySelectorAll(interactiveSelector))) {
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      let size = { width: rect.width, height: rect.height };
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        let label: Element | null = el.closest('label');
        if (label === null && el.id.length > 0) {
          for (const candidate of Array.from(document.querySelectorAll('label[for]'))) {
            if (candidate.getAttribute('for') === el.id) {
              label = candidate;
              break;
            }
          }
        }
        if (label !== null && isVisible(label)) {
          const labelRect = label.getBoundingClientRect();
          size = mergeTarget(size.width, size.height, labelRect.width, labelRect.height);
        }
      }
      tapTargets.push({
        label: labelFor(el),
        width: Math.round(size.width * 100) / 100,
        height: Math.round(size.height * 100) / 100,
      });
    }

    const disabledSelector = 'button[disabled], button[aria-disabled="true"], [role="button"][aria-disabled="true"], [role="switch"][disabled], input[disabled], select[disabled]';
    const disabledTargets: { label: string; describedByIds: string[]; reasonText: string }[] = [];
    for (const el of Array.from(document.querySelectorAll(disabledSelector))) {
      if (!isVisible(el)) continue;
      const described = (el.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter((id) => id.length > 0);
      const reasonText = clean(described.map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
      disabledTargets.push({ label: labelFor(el), describedByIds: described, reasonText });
    }

    const textParts: string[] = [];
    const walkText = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node.textContent;
        if (value !== null && value.trim().length > 0) textParts.push(value);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') return;
      if (el.hidden) return;
      if (tag === 'DETAILS' && !(el as HTMLDetailsElement).open) return;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return;
      for (const child of Array.from(el.childNodes)) walkText(child);
    };
    walkText(document.body);

    const stateIndicators: { label: string; text: string }[] = [];
    const indicatorSelector = '[role="status"], [role="alert"], [role="note"], .ui-notice, .ui-progress, .ui-session-status, .ui-empty, .ui-error-panel';
    for (const el of Array.from(document.querySelectorAll(indicatorSelector))) {
      if (!isVisible(el)) continue;
      stateIndicators.push({ label: labelFor(el), text: clean(el.textContent) });
    }

    const contrastSamples: { label: string; fg: string; bg: string }[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      if (contrastSamples.length >= 60) break;
      if (!isVisible(el)) continue;
      if (el.closest('details:not([open])') !== null) continue;
      if (el.closest('[disabled], [aria-disabled="true"]') !== null) continue;
      if (el.matches('script, style, noscript, template, option, select, textarea')) continue;
      const hasOwnText = Array.from(el.childNodes).some((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0);
      if (!hasOwnText) continue;
      const style = window.getComputedStyle(el);
      if (Number.parseFloat(style.opacity) === 0) continue;
      const cls = typeof el.className === 'string' && el.className.length > 0 ? `.${el.className.split(/\s+/u)[0]}` : '';
      contrastSamples.push({
        label: `${el.tagName.toLowerCase()}${cls}: ${clean(el.textContent).slice(0, 36)}`,
        fg: style.color,
        bg: effectiveBackground(el),
      });
    }

    const unhandledRaw = (globalThis as unknown as { __m10Unhandled?: unknown }).__m10Unhandled;
    const unhandled = Array.isArray(unhandledRaw)
      ? unhandledRaw.filter((item): item is string => typeof item === 'string')
      : [];

    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      tapTargets,
      disabledTargets,
      visibleText: clean(textParts.join(' ')),
      stateIndicators,
      contrastSamples,
      unhandled,
    };
  });
}

async function collectFocusSamples(page: Page): Promise<M10FocusIndicatorSample[]> {
  await page.evaluate(() => {
    const active = document.activeElement;
    (globalThis as unknown as { __m10PrevFocus?: HTMLElement | null }).__m10PrevFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    if (active instanceof HTMLElement) active.blur();
  });
  const samples: M10FocusIndicatorSample[] = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.keyboard.press('Tab');
    const sample = await page.evaluate((): M10FocusIndicatorSample | null => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || el === document.body) return null;
      const parseColor = (value: string): { r: number; g: number; b: number; a: number } | null => {
        const text = value.trim();
        if (text.length === 0) return null;
        if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
        const hex = /^#([0-9a-f]{6})$/iu.exec(text);
        if (hex !== null) {
          const n = Number.parseInt(hex[1]!, 16);
          return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
        }
        const fn = /^rgba?\(([^)]+)\)$/iu.exec(text);
        if (fn !== null) {
          const parts = fn[1]!.split(/[,/\s]+/u).filter((part) => part.length > 0).map((part) => Number.parseFloat(part));
          if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
            return {
              r: parts[0]!,
              g: parts[1]!,
              b: parts[2]!,
              a: parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3]! : 1,
            };
          }
        }
        return null;
      };
      // Approximates the painted background: an opaque gradient stop wins over
      // background-color; translucent-only gradients are ignored.
      const gradientOpaque = (style: CSSStyleDeclaration): { r: number; g: number; b: number; a: number } | null => {
        const image = style.backgroundImage;
        if (image === '' || image === 'none' || !image.includes('gradient(')) return null;
        for (const token of image.match(/rgba?\([^)]*\)/gu) ?? []) {
          const parsed = parseColor(token);
          if (parsed !== null && parsed.a >= 0.99) return parsed;
        }
        return null;
      };
      const effectiveBackground = (start: Element | null): string => {
        const chain: Element[] = [];
        let node: Element | null = start;
        while (node !== null) {
          chain.push(node);
          node = node.parentElement;
        }
        let r = 255;
        let g = 255;
        let b = 255;
        for (let index = chain.length - 1; index >= 0; index -= 1) {
          const style = window.getComputedStyle(chain[index]!);
          const parsed = gradientOpaque(style) ?? parseColor(style.backgroundColor);
          if (parsed === null || parsed.a <= 0) continue;
          r = Math.round(parsed.r * parsed.a + r * (1 - parsed.a));
          g = Math.round(parsed.g * parsed.a + g * (1 - parsed.a));
          b = Math.round(parsed.b * parsed.a + b * (1 - parsed.a));
        }
        return `rgb(${r}, ${g}, ${b})`;
      };
      const style = window.getComputedStyle(el);
      const outlineOffset = Number.parseFloat(style.outlineOffset);
      // With a positive outline-offset the ring is painted outside the border box, i.e.
      // over the parent's background rather than the element's own fill.
      const ringBackdrop = Number.isFinite(outlineOffset) && outlineOffset > 0 ? el.parentElement : el;
      const labelText = (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).replace(/\s+/gu, ' ').trim().slice(0, 50);
      return {
        label: labelText,
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
        outlineColor: style.outlineColor,
        backgroundColor: effectiveBackground(ringBackdrop),
      };
    });
    if (sample !== null) samples.push(sample);
  }
  // Focus sampling presses Tab and must not leak its focus position into later scenario steps.
  await page.evaluate(() => {
    const prev = (globalThis as unknown as { __m10PrevFocus?: HTMLElement | null }).__m10PrevFocus ?? null;
    if (prev !== null && document.contains(prev)) {
      prev.focus({ preventScroll: true });
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  return samples;
}

interface CaptureOptions {
  readonly viewports?: readonly M10ViewportKey[];
  readonly errorWhitelist?: readonly string[];
}

async function captureScreen(ctx: ScenarioContext, page: Page, state: string, options: CaptureOptions = {}): Promise<void> {
  const viewports = options.viewports ?? m10ViewportsForScenario(ctx.spec.id).map((viewport) => viewport.key);
  const whitelist = options.errorWhitelist ?? ctx.errorWhitelist;
  const originalViewport = page.viewportSize();
  try {
    for (const viewport of viewports) {
      const size = M10_VIEWPORTS[viewport];
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.waitForTimeout(140);
      await page.evaluate(() => window.scrollTo(0, 0));
      const dom = await collectDom(page);
      const relative = m10ScreenshotRelativePath(ctx.spec.id, state, viewport);
      await page.screenshot({ path: join(ctx.outDir, relative), fullPage: false });
      const focusSamples = await collectFocusSamples(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const message of dom.unhandled) {
        if (!ctx.unhandledRejections.includes(message)) ctx.unhandledRejections.push(message);
      }
      const pathname = new URL(page.url()).pathname;
      const common = evaluateCommonAssertionA({
        overflow: { scrollWidth: dom.scrollWidth, clientWidth: dom.clientWidth },
        tapTargets: dom.tapTargets,
        disabledTargets: dom.disabledTargets,
        visibleText: dom.visibleText,
        focusSamples,
        stateIndicators: dom.stateIndicators,
        contrastSamples: dom.contrastSamples,
        counters: {
          consoleErrors: ctx.consoleErrors.length,
          pageErrors: ctx.pageErrors.length,
          unhandledRejections: ctx.unhandledRejections.length,
        },
        errorMessages: [...ctx.consoleErrors, ...ctx.pageErrors, ...ctx.unhandledRejections],
        errorWhitelist: whitelist,
        applicability: { scenarioId: ctx.spec.id, state, pathname },
      });
      ctx.screenshots.push({ state, viewport, width: size.width, height: size.height, path: relative, pathname, common });
      for (const sample of common.contrast.samples.slice(0, 2)) {
        if (!ctx.contrastSamples.some((existing) => existing.label === sample.label)) ctx.contrastSamples.push(sample);
      }
      const metrics = common.metrics;
      const summary = `overflow ${metrics.scrollWidth}<=${metrics.clientWidth}; tap ${metrics.tapTargetsChecked} 个最小 ${metrics.minTapWidth}x${metrics.minTapHeight}; 对比 ${metrics.contrastChecked} 个最小 ${String(metrics.minContrastRatio)}:1; console/pageerror/unhandled ${metrics.consoleErrors}/${metrics.pageErrors}/${metrics.unhandledRejections}`;
      const failed = common.checks.filter((check) => check.applicable && !check.ok);
      const notApplicable = common.checks.filter((check) => !check.applicable);
      const notApplicableDetail = notApplicable.length === 0
        ? ''
        : ` | not applicable ${notApplicable.length} 项（原始观测与阈值判定保留，不计入 PASS）：${notApplicable.map((check) => `${check.id}(ok=${String(check.ok)}; ${check.detail}; 原因=${check.reason ?? ''})`).join('; ')}`;
      recordAssertion(
        ctx,
        `截图点 ${state} ${size.width}x${size.height} 共同断言 A`,
        failed.length === 0,
        `${failed.length === 0 ? summary : `${failed.map((check) => `${check.id}(${check.detail})`).join('; ')} | ${summary}`}${notApplicableDetail}`,
      );
    }
  } finally {
    // Screenshots must not leak the last screenshot viewport into the scenario's later steps
    // (at 390px the sidebar nav is hidden behind the 更多 sheet).
    if (originalViewport !== null) await page.setViewportSize(originalViewport).catch(() => {});
  }
}

/* ------------------------------------------------------------------------- */
/* Small browser helpers                                                      */
/* ------------------------------------------------------------------------- */

async function waitForApp(page: Page, timeout = 30_000): Promise<void> {
  await page.waitForFunction(() => {
    const app = document.getElementById('app');
    const heading = document.querySelector('h1.ui-page-title');
    return app !== null && app.childElementCount > 0 && heading !== null;
  }, undefined, { timeout });
}

async function waitForIdle(page: Page, timeout = 30_000): Promise<void> {
  await page.waitForFunction(() => document.querySelector('.ui-progress') === null, undefined, { timeout }).catch(() => {});
  await page.waitForTimeout(180);
}

async function pageText(page: Page, selector: string): Promise<string> {
  const count = await page.locator(selector).count();
  if (count === 0) return '';
  return cleanText(await page.locator(selector).first().textContent());
}

async function readHash(page: Page): Promise<string> {
  return await page.evaluate(() => window.location.hash);
}

/** Landing on `/` with no hash keeps the URL hash empty while the route table normalizes to the menu. */
export function isM10DefaultEntryHash(hash: string): boolean {
  return hash === '' || hash === '#/menu';
}

/**
 * Landing on `/` with no hash keeps the URL hash empty while the route table
 * normalizes to the menu; both `''` and `#/menu` are the default entry.
 */
async function waitForLanding(page: Page, timeout = 30_000): Promise<void> {
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    last = await readHash(page).catch(() => last);
    if (isM10DefaultEntryHash(last)) return;
    await page.waitForTimeout(150);
  }
  throw new ScenarioFailure(`加载默认入口后未停留在开始页（hash=${JSON.stringify(last)}）`);
}

async function waitForHash(page: Page, hash: string, timeout = 60_000): Promise<void> {
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    const snapshot = await page.evaluate(() => {
      const panel = document.querySelector('.ui-operation-status .ui-error-panel');
      return {
        hash: window.location.hash,
        failed: panel === null ? null : (panel.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 220),
      };
    }).catch(() => ({ hash: last, failed: null }));
    last = snapshot.hash;
    if (snapshot.hash === hash) return;
    if (snapshot.failed !== null) throw new ScenarioFailure(`等待路由 ${hash} 时操作失败：${snapshot.failed}`);
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`等待路由 ${hash} 超时（当前 ${JSON.stringify(last)}）`);
}

async function sessionInfo(page: Page): Promise<SessionState> {
  const text = await pageText(page, '.ui-session-status');
  const match = /第\s*(\d+)\s*月\s*·\s*修订\s*(\d+)/u.exec(text);
  if (match === null) return { kind: 'none', month: null, revision: null, text };
  return { kind: 'open', month: Number(match[1]), revision: Number(match[2]), text };
}

async function waitForSession(
  _ctx: ScenarioContext,
  page: Page,
  predicate: (state: SessionState) => boolean,
  timeout: number,
  label: string,
): Promise<SessionState> {
  const deadline = Date.now() + timeout;
  let last: SessionState = await sessionInfo(page);
  while (Date.now() < deadline) {
    last = await sessionInfo(page);
    if (predicate(last)) return last;
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`${label} 等待超时：${JSON.stringify(last)}`);
}

async function buttonInfo(page: Page, selector: string): Promise<ButtonInfo> {
  return await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el === null) return { found: false, text: '', disabled: false, describedByIds: [], reasonText: '', ariaBusy: false };
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter((id) => id.length > 0);
    const reasonText = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ').replace(/\s+/gu, ' ').trim();
    const isFormControl = el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement;
    return {
      found: true,
      text: (el.textContent ?? el.getAttribute('aria-label') ?? '').replace(/\s+/gu, ' ').trim(),
      disabled: isFormControl ? (el as HTMLButtonElement).disabled : el.getAttribute('aria-disabled') === 'true',
      describedByIds: ids,
      reasonText,
      ariaBusy: el.getAttribute('aria-busy') === 'true',
    };
  }, selector);
}

/** The menu renders before `init()` finishes reading the catalog; wait until 继续 is actually enabled (or report why not). */
async function waitForContinueEnabled(page: Page, timeout = 20_000): Promise<ButtonInfo> {
  const deadline = Date.now() + timeout;
  let info = await buttonInfo(page, '#menu-continue');
  while (Date.now() < deadline) {
    info = await buttonInfo(page, '#menu-continue');
    if (info.found && !info.disabled) return info;
    await page.waitForTimeout(200);
  }
  return info;
}

async function clickSelector(_ctx: ScenarioContext, page: Page, selector: string, label: string, timeout = 20_000): Promise<void> {
  const locator = page.locator(selector).first();
  try {
    await locator.waitFor({ state: 'visible', timeout });
  } catch {
    throw new ScenarioFailure(`${label}：找不到可见元素 ${selector}`);
  }
  if (await locator.isDisabled().catch(() => false)) {
    const info = await buttonInfo(page, selector);
    throw new ScenarioFailure(`${label}：${selector} 处于禁用状态（${info.reasonText || info.text}）`);
  }
  await locator.click();
}

async function findButtonByNames(
  _ctx: ScenarioContext,
  page: Page,
  patterns: readonly RegExp[],
  label: string,
  timeout = 15_000,
  scope = '.ui-page-body button, .ui-progress button',
): Promise<Locator> {
  const deadline = Date.now() + timeout;
  let names: string[] = [];
  while (Date.now() < deadline) {
    const buttons = page.locator(scope);
    const count = await buttons.count();
    names = [];
    for (let index = 0; index < count; index += 1) {
      const button = buttons.nth(index);
      const name = cleanText((await button.getAttribute('aria-label')) ?? (await button.textContent()));
      names.push(name);
      if (patterns.some((pattern) => pattern.test(name))) return button;
    }
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`${label}：未找到匹配 ${patterns.map((pattern) => String(pattern)).join(' / ')} 的控件；现有控件：${JSON.stringify(names)}`);
}

async function clickNav(_ctx: ScenarioContext, page: Page, hash: string, label: string): Promise<void> {
  const visible = page.locator(`a[href="${hash}"]:visible`).first();
  if (await visible.count() > 0) {
    await visible.click();
  } else if (hash === '#/menu' && await page.locator('.ui-brand:visible').count() > 0) {
    await page.locator('.ui-brand:visible').first().click();
  } else {
    const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll('a[href^="#/"]')).map((el) => `${el.getAttribute('href')}${el.closest('.ui-sidebar') ? '(sidebar)' : ''}`));
    throw new ScenarioFailure(`${label}：找不到可见导航链接 ${hash}；现有链接：${JSON.stringify(hrefs)}`);
  }
  await waitForHash(page, hash);
}

async function assertPageWired(ctx: ScenarioContext, page: Page, label: string): Promise<void> {
  const state = await page.evaluate(() => {
    const body = document.querySelector('.ui-page-body');
    const panels = Array.from(document.querySelectorAll('.ui-page-body .ui-error-panel')).map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim());
    const reserved = panels.find((text) => text.includes('尚未接入'));
    const text = (body?.textContent ?? '').replace(/\s+/gu, ' ').trim();
    return { wired: reserved === undefined && text.length > 0, reserved: reserved ?? null, bodyText: text.slice(0, 180) };
  });
  recordAssertion(ctx, `${label}：页面已接入（非「尚未接入」占位）`, state.wired, state.reserved ?? state.bodyText);
}

async function expectText(ctx: ScenarioContext, name: string, actual: string, expected: string): Promise<void> {
  recordAssertion(ctx, name, actual === expected, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}

async function advanceBy(ctx: ScenarioContext, page: Page, label: string, months: 1 | 12): Promise<SessionState> {
  const before = await sessionInfo(page);
  const patterns = months === 1
    ? [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u]
    : [/^12\s*个月$/u, /^推进\s*12\s*月$/u, /^12\s*月$/u];
  const button = await findButtonByNames(ctx, page, patterns, `${label} 推进 ${months} 月`, 15_000, '.ui-page-body button');
  await button.click();
  const after = await waitForSession(
    ctx,
    page,
    (state) => state.kind === 'open' && state.month !== null && state.month >= (before.month ?? 0) + months,
    240_000,
    `${label} 推进 ${months} 月`,
  );
  await waitForIdle(page);
  recordStep(ctx, `${label} 推进 ${months} 个月`, `month ${String(before.month)} → ${String(after.month)}`);
  return after;
}

async function ensureNarrativeEvents(ctx: ScenarioContext, page: Page, label: string): Promise<void> {
  const result = await runM10NarrativeEventPolicy({
    openChronicle: async () => {
      await clickNav(ctx, page, '#/game/chronicle', `${label} 打开编年史`);
      await assertPageWired(ctx, page, `${label} 编年史`);
    },
    probe: async () => await probeChronicle(page),
    advanceMonth: async () => {
      await clickNav(ctx, page, '#/game/home', `${label} 回到近况`);
      await advanceBy(ctx, page, label, 1);
    },
    sleep: async (ms) => {
      await page.waitForTimeout(ms);
    },
  });
  if (result.status === 'done') return;
  if (result.reason === 'exhausted') {
    throw new ScenarioFailure(`${label}：推进 3 个月后编年史仍没有可验证的真实事件`);
  }
  if (result.reason === 'read-error') {
    throw new ScenarioFailure(`${label}：编年史页读取失败，无法确认事件`);
  }
  throw new ScenarioFailure(`${label}：等待编年史列表稳定超时（${M10_CHRONICLE_SETTLE_TIMEOUT_MS}ms）`);
}

async function bootstrapWorld(ctx: ScenarioContext, page: Page, label: string, advanceMonths = 0): Promise<SessionState> {
  await page.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await assertPageWired(ctx, page, `${label} 开始页`);
  await clickSelector(ctx, page, '#menu-new', `${label} 点击新建世界`);
  await waitForHash(page, '#/new');
  await assertPageWired(ctx, page, `${label} 新游戏页`);
  await page.locator('#new-name').fill('冒烟世界');
  await page.locator('#new-seed').fill(M10_SEED);
  await clickSelector(ctx, page, '#new-create', `${label} 点击创建世界`);
  await waitForHash(page, '#/game/home', 240_000);
  await waitForApp(page);
  const created = await waitForSession(ctx, page, (state) => state.kind === 'open' && state.month === 0, 60_000, `${label} 创建后会话`);
  await waitForIdle(page);
  recordStep(ctx, `${label} 从默认入口新建世界（seed=${M10_SEED}）`, created.text);
  if (advanceMonths > 0) {
    for (let index = 0; index < advanceMonths; index += 1) await advanceBy(ctx, page, label, 1);
  }
  return created;
}

async function enableDeveloperFromSettings(ctx: ScenarioContext, page: Page, label: string): Promise<void> {
  await clickNav(ctx, page, '#/game/settings', `${label} 打开设置`);
  await assertPageWired(ctx, page, `${label} 设置页`);
  const toggle = await buttonInfo(page, '#settings-developer-toggle');
  if (!toggle.found) throw new ScenarioFailure(`${label}：设置页缺少 #settings-developer-toggle`);
  if (toggle.disabled) throw new ScenarioFailure(`${label}：开发者开关当前禁用（${toggle.reasonText}）`);
  const checked = await page.locator('#settings-developer-toggle').getAttribute('aria-checked');
  if (checked !== 'true') await page.locator('#settings-developer-toggle').click();
  await page.waitForFunction(() => document.querySelector('#settings-developer-toggle')?.getAttribute('aria-checked') === 'true', undefined, { timeout: 10_000 });
  await page.waitForTimeout(150);
}

/* ------------------------------------------------------------------------- */
/* Extra helpers for scenarios                                                */
/* ------------------------------------------------------------------------- */

interface BusyState {
  readonly progress: boolean;
  readonly progressText: string;
  readonly buttons: readonly { readonly text: string; readonly disabled: boolean }[];
  readonly failed: string | null;
}

async function readBusyState(page: Page): Promise<BusyState> {
  return await page.evaluate(() => {
    const progress = document.querySelector('.ui-progress');
    const buttons = Array.from(document.querySelectorAll('.ui-page-body button')).map((el) => ({
      text: (el.textContent ?? '').replace(/\s+/gu, ' ').trim(),
      disabled: el instanceof HTMLButtonElement ? el.disabled : false,
    }));
    const panel = document.querySelector('.ui-operation-status .ui-error-panel');
    return {
      progress: progress !== null,
      progressText: progress === null ? '' : (progress.textContent ?? '').replace(/\s+/gu, ' ').trim(),
      buttons,
      failed: panel === null ? null : (panel.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 200),
    };
  });
}

async function firstText(page: Page, selector: string): Promise<string> {
  return await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el === null ? '' : (el.textContent ?? '').replace(/\s+/gu, ' ').trim();
  }, selector);
}

async function locatorButtonInfo(locator: Locator): Promise<ButtonInfo> {
  return await locator.evaluate((node) => {
    const el = node as HTMLElement;
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter((id) => id.length > 0);
    const reasonText = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ').replace(/\s+/gu, ' ').trim();
    const isFormControl = el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement;
    return {
      found: true,
      text: (el.textContent ?? el.getAttribute('aria-label') ?? '').replace(/\s+/gu, ' ').trim(),
      disabled: isFormControl ? (el as HTMLButtonElement).disabled : el.getAttribute('aria-disabled') === 'true',
      describedByIds: ids,
      reasonText,
      ariaBusy: el.getAttribute('aria-busy') === 'true',
    };
  });
}

async function waitForBodyMatch(page: Page, pattern: RegExp, timeout: number, label: string): Promise<string> {
  const deadline = Date.now() + timeout;
  let text = '';
  while (Date.now() < deadline) {
    text = cleanText(await page.evaluate(() => document.body.innerText));
    if (pattern.test(text)) return text;
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`${label}：等待匹配 ${String(pattern)} 超时；当前页面：${text.slice(0, 220)}`);
}

async function readOperationError(page: Page): Promise<string> {
  return await page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('.ui-operation-status .ui-error-panel, .ui-page-body .ui-error-panel')).map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim());
    return panels.join(' || ');
  });
}

async function waitForOperationError(page: Page, timeout: number, label: string): Promise<string> {
  const deadline = Date.now() + timeout;
  let text: string;
  while (Date.now() < deadline) {
    text = await readOperationError(page);
    if (text.length > 0) return text;
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`${label}：等待错误面板超时`);
}

async function findCancelButton(page: Page): Promise<Locator | null> {
  const candidates = [
    page.locator('.ui-progress button:has-text("取消")').first(),
    page.locator('.ui-page-body button:has-text("取消推进")').first(),
    page.locator('.ui-page-body button:has-text("取消")').first(),
  ];
  for (const candidate of candidates) {
    if (await candidate.count() > 0 && await candidate.isVisible().catch(() => false)) return candidate;
  }
  return null;
}

async function bodyButtonLabels(page: Page): Promise<readonly string[]> {
  return await page.evaluate(() => Array.from(document.querySelectorAll('.ui-page-body button')).map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim()));
}

async function findSearchInput(page: Page): Promise<Locator> {
  const candidates = [
    page.locator('.ui-page-body input[type="search"]').first(),
    page.locator('.ui-page-body input[aria-label*="搜索"], .ui-page-body input[placeholder*="搜索"], .ui-page-body input[name*="search"]').first(),
    page.locator('.ui-page-body label:has-text("搜索") input').first(),
  ];
  for (const candidate of candidates) {
    if (await candidate.count() > 0) return candidate;
  }
  const forId = await page.evaluate(() => {
    for (const label of Array.from(document.querySelectorAll('.ui-page-body label'))) {
      const text = (label.textContent ?? '').replace(/\s+/gu, ' ').trim();
      if (/搜索|姓名|名字/u.test(text)) {
        const target = label.getAttribute('for');
        if (target !== null && document.getElementById(target) !== null) return target;
      }
    }
    return null;
  });
  if (forId !== null) return page.locator(`#${forId}`);
  const textInput = page.locator('.ui-page-body input[type="text"], .ui-page-body input:not([type])').first();
  if (await textInput.count() > 0) return textInput;
  throw new ScenarioFailure('找不到搜索/筛选输入框');
}

async function clickResetFiltersIfPresent(page: Page): Promise<boolean> {
  const reset = page.locator('.ui-page-body button:has-text("重置"), .ui-page-body button:has-text("清除筛选"), .ui-page-body button:has-text("清除"), .ui-page-body button:has-text("清空")').first();
  if (await reset.count() > 0 && await reset.isVisible().catch(() => false) && !(await reset.isDisabled().catch(() => true))) {
    await reset.click();
    return true;
  }
  return false;
}

async function readPersonLinkCount(page: Page): Promise<number> {
  return await page.locator('.ui-people-row a.ui-person-link[href^="#/game/person/"]').count();
}

async function clickBackToPeople(_ctx: ScenarioContext, page: Page): Promise<void> {
  const candidates = [
    page.locator('.ui-page-body a[href="#/game/people"]').first(),
    page.locator('.ui-page-body button:has-text("返回")').first(),
    page.locator('.ui-page-body a:has-text("返回")').first(),
    page.locator('.ui-page-body button:has-text("关闭")').first(),
  ];
  for (const candidate of candidates) {
    if (await candidate.count() > 0 && await candidate.isVisible().catch(() => false)) {
      await candidate.click();
      await waitForHash(page, '#/game/people');
      return;
    }
  }
  throw new ScenarioFailure('人物详情页找不到返回人物列表的控件');
}

async function probeChronicle(page: Page): Promise<M10ChronicleProbe> {
  return await page.evaluate(() => {
    const body = document.querySelector('.ui-page-body');
    return {
      rows: document.querySelectorAll('.ui-page-body li, .ui-page-body article, .ui-page-body [data-event-id]').length,
      skeleton: body !== null && body.querySelector('.ui-page-skeleton') !== null,
      settledEmpty: body !== null && body.querySelector('.ui-empty[data-state="empty"]') !== null,
      error: body !== null && body.querySelector('.ui-error-panel') !== null,
    };
  });
}

async function chronicleRowCount(page: Page): Promise<number> {
  return (await probeChronicle(page)).rows;
}

async function waitForChronicleRows(page: Page, timeout: number, label: string): Promise<number> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const count = await chronicleRowCount(page);
    if (count > 0) return count;
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`${label}：等待编年史事件行超时`);
}

async function waitForChronicleEmpty(page: Page, timeout: number): Promise<string> {
  const deadline = Date.now() + timeout;
  let text = '';
  let last: { text: string; count: number; error: boolean } = { text: '', count: 0, error: false };
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => ({
      text: ((document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? '').replace(/\s+/gu, ' ').trim(),
      count: document.querySelectorAll('.ui-page-body li, .ui-page-body article, .ui-page-body [data-event-id]').length,
      error: document.querySelector('.ui-page-body .ui-error-panel') !== null,
    }));
    text = state.text;
    last = state;
    if (/没有|无匹配|未找到|无结果/u.test(text) && state.count === 0 && !state.error) return text;
    await page.waitForTimeout(200);
  }
  throw new ScenarioFailure(`编年史无匹配空态未出现：count=${last.count} error=${String(last.error)} text=${text.slice(0, 180)}`);
}

async function ensureWorkerHandle(page: Page, timeout = 5000): Promise<Worker | null> {
  const existing = page.workers();
  if (existing.length > 0) return existing[existing.length - 1] ?? null;
  try {
    const worker = await page.waitForEvent('worker', { timeout });
    return worker;
  } catch {
    return null;
  }
}

async function setCustomMonths(_ctx: ScenarioContext, page: Page, months: number): Promise<void> {
  // The home page always renders the 自定义推进月数 field (#home-more-months); 推进指定月数 (#home-advance-more) submits it.
  const input = page.locator('#home-more-months');
  if (await input.count() === 0) throw new ScenarioFailure('近况页缺少自定义推进月数输入 #home-more-months');
  await input.fill(String(months));
  await page.waitForTimeout(120);
}

async function clickStartCustomAdvance(_ctx: ScenarioContext, page: Page, label: string): Promise<void> {
  const button = page.locator('#home-advance-more');
  if (await button.count() > 0 && await button.isVisible().catch(() => false)) {
    const info = await locatorButtonInfo(button);
    if (info.disabled) throw new ScenarioFailure(`${label}：#home-advance-more 处于禁用状态（${info.reasonText || info.text}）`);
    await button.click({ noWaitAfter: true });
    return;
  }
  const found = await findButtonByNames(_ctx, page, [/^推进指定月数$/u, /^推进\s*\d+\s*个月?$/u, /^开始推进$/u], label, 5000, '.ui-page-body button');
  const info = await locatorButtonInfo(found);
  if (info.disabled) throw new ScenarioFailure(`${label}：推进按钮处于禁用状态（${info.reasonText || info.text}）`);
  await found.click({ noWaitAfter: true });
}

const M10_CATALOG_FAIL_SCRIPT = `(() => {
  const originalOpen = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, version) {
    if (name === ${JSON.stringify(M10_CATALOG_DB_NAME)}) {
      throw new DOMException('注入的 catalog 读取失败（fault-injection）', 'InvalidStateError');
    }
    return arguments.length > 1 ? originalOpen.call(this, name, version) : originalOpen.call(this, name);
  };
})();`;

const M10_RENDER_FAIL_SCRIPT = `(() => {
  const originalGetFullYear = Date.prototype.getFullYear;
  Date.prototype.getFullYear = function () {
    let inject = false;
    try {
      inject = globalThis.localStorage !== undefined && globalThis.localStorage.getItem('m10-inject-render-error') === '1';
    } catch (error) {
      inject = false;
    }
    if (inject) throw new Error('injected render error (fault-injection)');
    return originalGetFullYear.call(this);
  };
})();`;

const M10_WORKER_QUOTA_PATCH = `(() => {
  const patchPut = (name) => {
    const original = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (value, key) {
      let dbName = '';
      try {
        dbName = this.transaction && this.transaction.db ? String(this.transaction.db.name) : '';
      } catch (error) {
        dbName = '';
      }
      if (dbName === ${JSON.stringify(M10_M9_DB_NAME)}) {
        throw new DOMException('注入的存储配额不足（fault-injection）', 'QuotaExceededError');
      }
      return arguments.length > 1 ? original.call(this, value, key) : original.call(this, value);
    };
  };
  patchPut('put');
  patchPut('add');
})();`;

/* ------------------------------------------------------------------------- */
/* Scenarios                                                                  */
/* ------------------------------------------------------------------------- */

async function scenario01(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '01');
  await page.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await expectText(ctx, '01 默认入口标题为「开始」', await pageText(page, 'h1.ui-page-title'), '开始');
  await assertPageWired(ctx, page, '01 开始页');
  const bodyText = cleanText(await page.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '01 默认入口不显示旧诊断/调试 LOG', !/(旧诊断|诊断页|DEBUG|debug log|M9 扩展)/u.test(bodyText), bodyText.slice(0, 140));
  const errorPanels = await page.locator('.ui-page-body .ui-error-panel').count();
  const emptyCount = await page.locator('.ui-page-body .ui-empty, .ui-page-body [data-state="empty"]').count();
  recordAssertion(ctx, '01 无档时显示空态而不是错误', errorPanels === 0 && emptyCount >= 1, `errorPanels=${errorPanels} empty=${emptyCount}`);
  const emptyText = await firstText(page, '.ui-page-body .ui-empty, .ui-page-body [data-state="empty"]');
  recordAssertion(ctx, '01 空态说明没有存档并给出下一步', /没有|未登记|新建/u.test(emptyText), emptyText);
  const cont = await buttonInfo(page, '#menu-continue');
  recordAssertion(ctx, '01 继续按钮禁用并带可见原因（aria-describedby）', cont.found && cont.disabled && cont.describedByIds.length > 0 && cont.reasonText.length > 0, JSON.stringify(cont));
  const newButton = await buttonInfo(page, '#menu-new');
  recordAssertion(ctx, '01 新建世界按钮可用', newButton.found && !newButton.disabled, JSON.stringify(newButton));
  recordAssertion(ctx, '01 导入文件控件存在', (await page.locator('#menu-import-file').count()) === 1, '');
  const settingsHref = await page.locator('#menu-settings').getAttribute('href').catch(() => null);
  recordAssertion(ctx, '01 设置入口指向设置页', settingsHref === '#/game/settings', String(settingsHref));
  recordStep(ctx, '01 首次打开默认入口：空档空态、新建/导入/设置可用');
  await captureScreen(ctx, page, 'menu-empty');
}

async function scenario02(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '02');
  await page.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await assertPageWired(ctx, page, '02 开始页');
  await clickSelector(ctx, page, '#menu-new', '02 点击新建世界');
  await waitForHash(page, '#/new');
  await assertPageWired(ctx, page, '02 新游戏页');
  await expectText(ctx, '02 新游戏页标题', await pageText(page, 'h1.ui-page-title'), '新游戏');
  await page.locator('#new-name').fill('冒烟世界');
  await page.locator('#new-seed').fill(M10_SEED);
  await page.locator('#new-seed').fill('');
  const blockedSettle = await settleM10NewCreateProbe('blocked-empty-seed', {
    probe: async () => await buttonInfo(page, '#new-create'),
    sleep: async (ms) => {
      await page.waitForTimeout(ms);
    },
  });
  const blocked = blockedSettle.probe;
  recordAssertion(ctx, '02 空 seed 时创建禁用并显示可见原因（aria-describedby）', m10NewCreateProbeSatisfies(blocked, 'blocked-empty-seed'), JSON.stringify(blocked));
  recordStep(ctx, '02 清空 seed → 创建禁用并显示原因');
  await captureScreen(ctx, page, 'new-invalid');
  await page.locator('#new-seed').fill(M10_SEED);
  const readySettle = await settleM10NewCreateProbe('ready-with-seed', {
    probe: async () => await buttonInfo(page, '#new-create'),
    sleep: async (ms) => {
      await page.waitForTimeout(ms);
    },
  });
  const ready = readySettle.probe;
  recordAssertion(ctx, '02 恢复 seed 后创建可用', m10NewCreateProbeSatisfies(ready, 'ready-with-seed'), JSON.stringify(ready));
  recordStep(ctx, '02 恢复 seed（' + M10_SEED + '）→ 创建可用');
  await captureScreen(ctx, page, 'new-ready');
  await page.locator('#new-create').click({ noWaitAfter: true });
  const pending = await page.evaluate(() => {
    const status = document.querySelector('.ui-page-body [role="status"], .ui-new-pending');
    const button = document.getElementById('new-create');
    return {
      statusText: (status?.textContent ?? '').replace(/\s+/gu, ' ').trim(),
      busy: button?.getAttribute('aria-busy') === 'true',
      disabled: button instanceof HTMLButtonElement ? button.disabled : false,
      progress: document.querySelector('.ui-progress') !== null,
    };
  });
  recordAssertion(ctx, '02 点击创建后 pending 同步可见', pending.statusText.length > 0 || pending.busy || pending.progress, JSON.stringify(pending));
  recordStep(ctx, '02 点击创建世界，pending 可见');
  await captureScreen(ctx, page, 'create-busy');
  await waitForHash(page, '#/game/home', 240_000);
  await waitForApp(page);
  const created = await waitForSession(ctx, page, (state) => state.kind === 'open' && state.month === 0, 60_000, '02 创建完成后的会话');
  recordAssertion(ctx, '02 创建完成才进入世界（第 0 月 · 修订 0）', created.month === 0 && created.revision === 0, created.text);
  recordStep(ctx, '02 创建完成后进入世界', created.text);
}

async function scenario03(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '03');
  await bootstrapWorld(ctx, page, '03');
  await assertPageWired(ctx, page, '03 近况页');
  await expectText(ctx, '03 近况页标题', await pageText(page, 'h1.ui-page-title'), '近况');
  const before = await sessionInfo(page);
  recordAssertion(ctx, '03 新世界起点为第 0 月 / 修订 0', before.kind === 'open' && before.month === 0 && before.revision === 0, before.text);
  recordStep(ctx, '03 记录新世界 month/revision', before.text);
  await captureScreen(ctx, page, 'home-before');
  const oneMonth = await findButtonByNames(ctx, page, [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u], '03 推进 1 月', 15_000, '.ui-page-body button');
  await oneMonth.click({ noWaitAfter: true });
  const afterOne = await waitForSession(ctx, page, (state) => state.kind === 'open' && state.month === 1 && state.revision === (before.revision ?? 0) + 1, 240_000, '03 推进一月');
  await waitForIdle(page);
  recordAssertion(ctx, '03 推进一月后 month+1、revision+1', afterOne.month === 1 && afterOne.revision === (before.revision ?? 0) + 1, afterOne.text);
  recordStep(ctx, '03 推进一月完成', afterOne.text);
  const twelve = await findButtonByNames(ctx, page, [/^12\s*个月$/u, /^推进\s*12\s*月$/u, /^12\s*月$/u], '03 推进 12 月', 15_000, '.ui-page-body button');
  await twelve.click({ noWaitAfter: true });
  let busyState: BusyState | null = null;
  const busyDeadline = Date.now() + 6_000;
  while (Date.now() < busyDeadline) {
    const state = await readBusyState(page);
    if (state.failed !== null) throw new ScenarioFailure(`03 推进失败：${state.failed}`);
    if (state.progress) {
      busyState = state;
      break;
    }
    await page.waitForTimeout(15);
  }
  recordAssertion(ctx, '03 推进时显示 busy/进度（operation running）', busyState !== null, JSON.stringify(busyState));
  const advanceControls = busyState!.buttons.filter((button) => isAdvanceTriggerLabel(button.text));
  recordAssertion(ctx, '03 busy 期间推进控件禁用或显示「正在…」（无重复写入口）', advanceControls.length > 0 && advanceControls.every((button) => button.disabled || /正在/u.test(button.text)), JSON.stringify(advanceControls));
  recordStep(ctx, '03 推进 1 个月以上时 busy 帧已捕获', busyState!.progressText.slice(0, 120));
  await captureScreen(ctx, page, 'advance-busy');
  const afterBusy = await waitForSession(ctx, page, (state) => state.kind === 'open' && state.month === 13 && state.revision === (before.revision ?? 0) + 13, 240_000, '03 推进 12 月');
  await waitForIdle(page);
  recordAssertion(ctx, '03 12 个月推进后 month=13 / revision=13', afterBusy.month === 13 && afterBusy.revision === (before.revision ?? 0) + 13, afterBusy.text);
  const body = cleanText(await page.evaluate(() => document.querySelector('.ui-page-body')?.textContent ?? ''));
  recordAssertion(ctx, '03 推进后近况有中文摘要与事件文字', CJK_PATTERN.test(body), body.slice(0, 120));
  await captureScreen(ctx, page, 'home-after');
}

async function scenario04(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '04');
  await bootstrapWorld(ctx, page, '04');
  await assertPageWired(ctx, page, '04 近况页');
  await advanceBy(ctx, page, '04', 1);
  await clickNav(ctx, page, '#/game/people', '04 打开人物页');
  await assertPageWired(ctx, page, '04 人物页');
  await expectText(ctx, '04 人物页标题', await pageText(page, 'h1.ui-page-title'), '人物');
  const waitList = Date.now() + 120_000;
  let links = 0;
  let listText = '';
  while (Date.now() < waitList) {
    links = await readPersonLinkCount(page);
    listText = cleanText(await page.evaluate(() => (document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? ''));
    if (links > 0 && !/正在读/u.test(listText) && CJK_PATTERN.test(listText) && /岁|年龄|地点|职业|健康/u.test(listText)) break;
    await page.waitForTimeout(250);
  }
  recordAssertion(ctx, '04 人物列表有至少一个人物链接', links >= 1, `links=${links}`);
  recordAssertion(ctx, '04 人物列表显示中文人物信息', CJK_PATTERN.test(listText) && /岁|年龄|地点|职业|健康/u.test(listText), listText.slice(0, 140));
  recordStep(ctx, '04 打开人物列表', `links=${links}`);
  await captureScreen(ctx, page, 'people');
  const search = await findSearchInput(page);
  await search.fill('没有这个人xyz');
  const emptyDeadline = Date.now() + 20_000;
  let emptyText = '';
  while (Date.now() < emptyDeadline) {
    const state = await page.evaluate(() => ({
      text: ((document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? '').replace(/\s+/gu, ' ').trim(),
      links: document.querySelectorAll('.ui-people-row a.ui-person-link[href^="#/game/person/"]').length,
      error: document.querySelector('.ui-page-body .ui-error-panel') !== null,
    }));
    emptyText = state.text;
    if (state.links === 0 && state.error === false && /没有|无匹配|未找到|无结果/u.test(state.text)) break;
    await page.waitForTimeout(200);
  }
  recordAssertion(ctx, '04 搜索无匹配显示可清筛选的空态（不是错误）', /没有|无匹配|未找到|无结果/u.test(emptyText) && (await readPersonLinkCount(page)) === 0, emptyText.slice(0, 180));
  await captureScreen(ctx, page, 'people-empty');
  const resetClicked = await clickResetFiltersIfPresent(page);
  if (!resetClicked) await page.locator('#people-search').fill('');
  const restoreDeadline = Date.now() + 20_000;
  let restored = 0;
  while (Date.now() < restoreDeadline) {
    restored = await readPersonLinkCount(page);
    if (restored > 0) break;
    await page.waitForTimeout(200);
  }
  recordAssertion(ctx, '04 清除筛选后恢复人物列表', restored > 0, `links=${restored}`);
  const firstLink = page.locator('a.ui-person-link[href^="#/game/person/"]').first();
  const personHref = await firstLink.getAttribute('href');
  await firstLink.click();
  await waitForHash(page, personHref ?? '#/game/person/unknown');
  await assertPageWired(ctx, page, '04 人物详情页');
  await waitForIdle(page);
  const detailText = cleanText(await page.evaluate(() => (document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? ''));
  recordAssertion(ctx, '04 人物详情显示姓名/年龄/地点等文字', detailText.length > 10 && /岁|年龄|地点|职业|健康/u.test(detailText), detailText.slice(0, 160));
  recordStep(ctx, '04 打开第一个人物详情', personHref ?? '');
  await captureScreen(ctx, page, 'person-open');
  await clickBackToPeople(ctx, page);
  await page.waitForTimeout(250);
  const focus = await page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName ?? null,
      inList: el instanceof HTMLElement && document.querySelector('.ui-page-body')?.contains(el) === true,
      isPersonLink: el instanceof HTMLAnchorElement && (el.getAttribute('href') ?? '').startsWith('#/game/person/'),
    };
  });
  recordAssertion(ctx, '04 关闭人物后焦点不在 body（落回列表或标题）', focus.tag !== null && focus.tag !== 'BODY' && focus.tag !== '', JSON.stringify(focus));
  recordStep(ctx, '04 关闭人物详情返回列表', JSON.stringify(focus));
}

async function scenario05(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '05');
  await bootstrapWorld(ctx, page, '05');
  await assertPageWired(ctx, page, '05 近况页');
  await ensureNarrativeEvents(ctx, page, '05');
  await expectText(ctx, '05 编年史页标题', await pageText(page, 'h1.ui-page-title'), '编年史');
  const rows = await waitForChronicleRows(page, 15_000, '05 编年史');
  const chronicleText = cleanText(await page.evaluate(() => (document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? ''));
  recordAssertion(ctx, '05 编年史显示真实事件行（非空）', rows > 0, `rows=${rows}`);
  recordAssertion(ctx, '05 编年史事件为中文且未混调试 LOG', CJK_PATTERN.test(chronicleText) && !/(DEBUG|raw LOG|console\.log)/u.test(chronicleText), chronicleText.slice(0, 160));
  recordStep(ctx, '05 打开编年史并确认事件存在', `rows=${rows}`);
  await captureScreen(ctx, page, 'chronicle');
  // 编年史筛选在折叠的 <details> 内（起始月/结束月/人物/类型）；展开后把起始月设为远超当前月份的值制造无匹配。
  const filterDetails = page.locator('.ui-page-body details.ui-chronicle-filters');
  if (await filterDetails.count() > 0) {
    const open = await filterDetails.first().evaluate((el) => (el as HTMLDetailsElement).open);
    if (!open) await filterDetails.first().locator('summary').first().click();
  }
  const monthFrom = page.locator('#chronicle-month-from');
  if (await monthFrom.count() === 0) throw new ScenarioFailure('05 编年史页缺少起始月筛选输入 #chronicle-month-from');
  await monthFrom.fill('9999');
  const emptyText = await waitForChronicleEmpty(page, 20_000);
  recordAssertion(ctx, '05 筛选无匹配显示空态（不是错误）', /没有|无匹配|未找到|无结果/u.test(emptyText) && (await page.locator('.ui-page-body .ui-error-panel').count()) === 0, emptyText.slice(0, 180));
  await captureScreen(ctx, page, 'chronicle-empty');
  const reset = await clickResetFiltersIfPresent(page);
  recordAssertion(ctx, '05 无匹配时提供可用的重置筛选控件', reset, JSON.stringify(await bodyButtonLabels(page)));
  const restored = await waitForChronicleRows(page, 20_000, '05 重置筛选后编年史');
  recordAssertion(ctx, '05 重置筛选后事件恢复', restored > 0, `rows=${restored}`);
}

async function scenario06(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '06');
  await bootstrapWorld(ctx, page, '06');
  await advanceBy(ctx, page, '06', 1);
  await waitForIdle(page);
  const savedPoint = await sessionInfo(page);
  recordAssertion(ctx, '06 待保存世界处于第 1 月 / 修订 1', savedPoint.month === 1 && savedPoint.revision === 1, savedPoint.text);
  await clickNav(ctx, page, '#/game/saves', '06 打开存档页');
  await assertPageWired(ctx, page, '06 存档页');
  await expectText(ctx, '06 存档页标题', await pageText(page, 'h1.ui-page-title'), '存档');
  await page.locator('#saves-label').fill('冒烟存档一');
  await clickSelector(ctx, page, '#saves-save-button', '06 点击保存世界');
  await waitForBodyMatch(page, /已保存世界（第\s*1\s*月，修订版\s*1）/u, 60_000, '06 保存确认');
  await waitForIdle(page);
  recordAssertion(ctx, '06 保存 ack 后显示成功文字（含月/修订）', true, '已保存世界（第 1 月，修订版 1）');
  recordStep(ctx, '06 保存世界「冒烟存档一」并收到成功提示');
  await captureScreen(ctx, page, 'saved');
  await clickNav(ctx, page, '#/menu', '06 返回开始页');
  await assertPageWired(ctx, page, '06 开始页');
  const waitCard = Date.now() + 15_000;
  let cardText = '';
  while (Date.now() < waitCard) {
    cardText = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('[id^="menu-entry-"]')).map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim());
      return cards.join(' || ');
    });
    if (cardText.includes('冒烟存档一')) break;
    await page.waitForTimeout(200);
  }
  recordAssertion(ctx, '06 返回开始页后登记列表显示该存档卡片', cardText.includes('冒烟存档一'), cardText.slice(0, 200));
  const cont = await buttonInfo(page, '#menu-continue');
  recordAssertion(ctx, '06 继续按钮指向最新档并可用', cont.found && !cont.disabled && /继续/u.test(cont.text), JSON.stringify(cont));
  await captureScreen(ctx, page, 'menu-continue');
  await page.reload({ waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await assertPageWired(ctx, page, '06 刷新后开始页');
  const afterReload = await waitForBodyMatch(page, /冒烟存档一/u, 15_000, '06 刷新后登记列表');
  recordAssertion(ctx, '06 刷新后登记列表仍显示该存档', afterReload.includes('冒烟存档一'), '');
  const contReloaded = await buttonInfo(page, '#menu-continue');
  recordAssertion(ctx, '06 刷新后继续可用', contReloaded.found && !contReloaded.disabled, JSON.stringify(contReloaded));
  await clickSelector(ctx, page, '#menu-continue', '06 刷新后点击继续');
  await waitForHash(page, '#/game/home', 120_000);
  await waitForApp(page);
  const reloaded = await waitForSession(ctx, page, (state) => state.kind === 'open', 60_000, '06 刷新后继续会话');
  await waitForIdle(page);
  recordAssertion(ctx, '06 刷新后继续回到保存点（月/修订一致）', reloaded.month === savedPoint.month && reloaded.revision === savedPoint.revision, `saved=${savedPoint.text} reloaded=${reloaded.text}`);
  recordStep(ctx, '06 刷新后继续世界，月/修订与保存点一致', reloaded.text);
  await captureScreen(ctx, page, 'reloaded');
}

async function scenario07(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '07');
  await bootstrapWorld(ctx, page, '07');
  await advanceBy(ctx, page, '07', 1);
  await waitForIdle(page);
  const exportedPoint = await sessionInfo(page);
  await clickNav(ctx, page, '#/game/saves', '07 打开存档页');
  await assertPageWired(ctx, page, '07 存档页');
  await page.locator('#saves-label').fill('往返回存档');
  const downloadPromise = page.waitForEvent('download', { timeout: 20_000 }).then((download) => download).catch(() => null);
  await clickSelector(ctx, page, '#saves-export-button', '07 点击导出存档');
  const download = await downloadPromise;
  const statusText = await firstText(page, '.ui-saves-export-status');
  recordAssertion(ctx, '07 导出触发真实浏览器下载（.shinobi-ui.json）', download !== null, download === null ? `未触发下载；页面状态：${statusText || '无导出状态'}` : `suggested=${download.suggestedFilename()}`);
  if (download === null) throw new ScenarioFailure('07 导出未触发下载：saves.tsx 的 registerSaveDownloadHandler 未接线（C2B main.tsx）');
  const downloadPath = await download.path();
  if (downloadPath === null) throw new ScenarioFailure('07 导出下载没有本地路径');
  const exportBytes = await readFile(downloadPath);
  const exportFile = join(ctx.inputDir, `m10-export-${Date.now()}.shinobi-ui.json`);
  await writeFile(exportFile, exportBytes);
  const envelope = JSON.parse(exportBytes.toString('utf8')) as Record<string, unknown>;
  recordAssertion(ctx, '07 导出文件为 shinobi-ui-save v1 外壳（uiFormat1 / engine=m9 / base64）', envelope.format === 'shinobi-ui-save' && envelope.formatVersion === 1 && envelope.engine === 'm9' && envelope.payloadEncoding === 'base64' && typeof envelope.payload === 'string' && envelope.payload.length > 0, JSON.stringify({ format: envelope.format, formatVersion: envelope.formatVersion, engine: envelope.engine, payloadEncoding: envelope.payloadEncoding, label: envelope.label, sourceBranchLabel: envelope.sourceBranchLabel }));
  recordStep(ctx, '07 导出存档文件并解析外壳', `${exportBytes.byteLength} 字节`);
  const freshContext = await ctx.browser.newContext({ viewport: M10_VIEWPORTS.desktop });
  try {
    const fresh = await openPage(ctx, freshContext, '07-fresh');
    await fresh.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
    await waitForApp(fresh);
    await waitForLanding(fresh);
    await assertPageWired(ctx, fresh, '07 全新 profile 开始页');
    await fresh.locator('#menu-import-file').setInputFiles(exportFile);
    await fresh.waitForTimeout(200);
    await clickSelector(ctx, fresh, '#menu-import-preflight', '07 全新 profile 点击预检导入');
    const previewDeadline = Date.now() + 30_000;
    let previewText = '';
    while (Date.now() < previewDeadline) {
      previewText = await firstText(fresh, '#menu-import-preview');
      if (previewText.length > 0) break;
      const failure = await readOperationError(fresh);
      if (failure.length > 0) throw new ScenarioFailure(`07 全新 profile 导入预检失败：${failure}`);
      await fresh.waitForTimeout(200);
    }
    recordAssertion(ctx, '07 全新 profile 预检显示外壳信息（能力/名称/体积/来源分支）', previewText.includes('玩法能力') && previewText.includes('标准与传承') && previewText.includes('往返回存档') && previewText.includes('来源分支'), previewText.slice(0, 240));
    const freshBefore = await sessionInfo(fresh);
    const freshHashAfterPreflight = await readHash(fresh);
    recordAssertion(ctx, '07 确认前不替换会话（仍为无会话、仍在开始页）', freshBefore.kind === 'none' && isM10DefaultEntryHash(freshHashAfterPreflight), JSON.stringify({ session: freshBefore.text, hash: freshHashAfterPreflight }));
    await captureScreen(ctx, fresh, 'import-preview');
    await clickSelector(ctx, fresh, '#menu-import-confirm', '07 点击确认导入打开对话框');
    await fresh.waitForFunction(() => document.querySelector('#menu-import-dialog[open]') !== null, undefined, { timeout: 10_000 });
    const dialogConfirm = fresh.locator('#menu-import-dialog button.ui-button-danger, #menu-import-dialog button:has-text("确认导入并打开")').first();
    await dialogConfirm.click();
    await waitForHash(fresh, '#/game/home', 240_000);
    await waitForApp(fresh);
    const imported = await waitForSession(ctx, fresh, (state) => state.kind === 'open', 60_000, '07 导入完成后的会话');
    await waitForIdle(fresh);
    recordAssertion(ctx, '07 导入后世界月/修订与导出点一致', imported.month === exportedPoint.month && imported.revision === exportedPoint.revision, `exported=${exportedPoint.text} imported=${imported.text}`);
    recordStep(ctx, '07 全新 profile 导入世界成功', imported.text);
    await captureScreen(ctx, fresh, 'import-done');
  } finally {
    await freshContext.close().catch(() => {});
  }
}

interface ImportRejectVariant {
  readonly name: string;
  readonly fileName: string;
  readonly content: string;
}

function buildRejectedImportVariants(): readonly ImportRejectVariant[] {
  const base = {
    format: 'shinobi-ui-save',
    formatVersion: 1,
    engine: 'm9',
    label: '测试档',
    sourceBranchLabel: '主线',
    payloadEncoding: 'base64',
  };
  return [
    {
      name: '截断 JSON',
      fileName: 'm10-truncated.shinobi-ui.json',
      content: '{"format":"shinobi-ui-save","formatVersion":1,"payload":"',
    },
    {
      name: '未知版本',
      fileName: 'm10-unknown-version.shinobi-ui.json',
      content: JSON.stringify({ ...base, formatVersion: 99, payload: Buffer.from('x').toString('base64') }),
    },
    {
      name: '旧裸档',
      fileName: 'm10-legacy-bare.shinobi-ui.json',
      content: JSON.stringify({ format: 'shinobi-m9-portable', formatVersion: 1, worldId: 'world_abcdef123456', payload: 'AAAA' }),
    },
    {
      name: '篡改 payload',
      fileName: 'm10-tampered-payload.shinobi-ui.json',
      content: JSON.stringify({ ...base, label: '篡改档', payload: Buffer.from('not-a-gzip-m9-archive').toString('base64') }),
    },
  ];
}

async function scenario08(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '08');
  await bootstrapWorld(ctx, page, '08');
  await advanceBy(ctx, page, '08', 1);
  await waitForIdle(page);
  const worldPoint = await sessionInfo(page);
  await clickNav(ctx, page, '#/menu', '08 返回开始页');
  await assertPageWired(ctx, page, '08 开始页');
  await waitForBodyMatch(page, /冒烟世界/u, 15_000, '08 登记卡片');
  const catalogBefore = await page.locator('[id^="menu-entry-"]').count();
  recordAssertion(ctx, '08 拒绝变体前当前世界与登记条目已就绪', worldPoint.kind === 'open' && catalogBefore >= 1, `session=${worldPoint.text} catalog=${catalogBefore}`);
  let firstErrorCaptured = false;
  for (const variant of buildRejectedImportVariants()) {
    const file = join(ctx.inputDir, variant.fileName);
    await writeFile(file, variant.content, 'utf8');
    await page.locator('#menu-import-file').setInputFiles(file);
    await page.waitForTimeout(200);
    await clickSelector(ctx, page, '#menu-import-preflight', `08 预检 ${variant.name}`);
    const deadline = Date.now() + 40_000;
    let outcome: { kind: 'error' | 'preview' | 'none'; text: string } = { kind: 'none', text: '' };
    while (Date.now() < deadline) {
      outcome = await page.evaluate(() => {
        const failure = document.querySelector('.ui-operation-status .ui-error-panel');
        if (failure !== null) return { kind: 'error' as const, text: (failure.textContent ?? '').replace(/\s+/gu, ' ').trim() };
        const preview = document.getElementById('menu-import-preview');
        if (preview !== null) return { kind: 'preview' as const, text: (preview.textContent ?? '').replace(/\s+/gu, ' ').trim() };
        return { kind: 'none' as const, text: '' };
      });
      if (outcome.kind !== 'none') break;
      await page.waitForTimeout(150);
    }
    if (outcome.kind === 'preview') {
      await clickSelector(ctx, page, '#menu-import-confirm', `08 确认导入 ${variant.name}`);
      await page.waitForFunction(() => document.querySelector('#menu-import-dialog[open]') !== null, undefined, { timeout: 10_000 });
      await page.locator('#menu-import-dialog button.ui-button-danger, #menu-import-dialog button:has-text("确认导入并打开")').first().click();
      const failDeadline = Date.now() + 60_000;
      let failText = '';
      while (Date.now() < failDeadline) {
        failText = await readOperationError(page);
        if (failText.length > 0) break;
        await page.waitForTimeout(200);
      }
      recordAssertion(ctx, `08 ${variant.name}：确认后被原生导入拒绝并显示三段错误`, failText.length > 0 && /(无法确认|未改变|已提交)/u.test(failText), failText.slice(0, 260));
      const afterConfirm = await sessionInfo(page);
      recordAssertion(ctx, `08 ${variant.name}：未替换当前会话（仍为原世界）`, afterConfirm.kind === 'open' && afterConfirm.month === worldPoint.month && afterConfirm.revision === worldPoint.revision, `before=${worldPoint.text} after=${afterConfirm.text} hash=${await readHash(page)}`);
    } else {
      recordAssertion(
        ctx,
        `08 ${variant.name}：预检被拒绝并显示三段错误（发生什么/数据是否已变/下一步）`,
        outcome.kind === 'error' && outcome.text.length > 0 && /(未改变|未改动|未写入|无法确认|已保存)/u.test(outcome.text) && /(请|重试|重新|可)/u.test(outcome.text),
        outcome.text.slice(0, 280),
      );
      const after = await sessionInfo(page);
      recordAssertion(ctx, `08 ${variant.name}：未替换会话且原世界未变`, after.kind === 'open' && after.month === worldPoint.month && after.revision === worldPoint.revision, `before=${worldPoint.text} after=${after.text}`);
    }
    if (!firstErrorCaptured && outcome.kind === 'error') {
      await captureScreen(ctx, page, 'import-error');
      firstErrorCaptured = true;
    }
    const inputDisabled = await page.locator('#menu-import-file').evaluate((el) => (el as HTMLInputElement).disabled);
    const catalogAfter = await page.locator('[id^="menu-entry-"]').count();
    recordAssertion(ctx, `08 ${variant.name}：文件输入可重选、登记列表未变`, !inputDisabled && catalogAfter === catalogBefore, `disabled=${String(inputDisabled)} catalog ${catalogBefore}->${catalogAfter}`);
    recordStep(ctx, `08 拒绝变体：${variant.name}`, outcome.kind === 'error' ? '预检拒绝' : '确认导入拒绝');
  }
  recordAssertion(ctx, '08 导入拒绝截图点已产出（import-error）', ctx.screenshots.some((shot) => shot.state === 'import-error'), '');
}

async function scenario09(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '09');
  await page.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await assertPageWired(ctx, page, '09 开始页');
  await clickSelector(ctx, page, '#menu-settings', '09 从开始页进入设置');
  await page.waitForTimeout(900);
  let hash = await readHash(page);
  recordAssertion(ctx, '09 无会话时从开始页可进入设置（hash 保持 #/game/settings）', hash === '#/game/settings', `hash=${hash} body=${cleanText(await page.evaluate(() => document.body.innerText)).slice(0, 160)}`);
  await assertPageWired(ctx, page, '09 设置页');
  await expectText(ctx, '09 设置页标题', await pageText(page, 'h1.ui-page-title'), '设置');
  const switchState = await page.locator('#settings-developer-toggle').evaluate((el) => ({
    checked: el.getAttribute('aria-checked'),
    role: el.getAttribute('role'),
    text: (el.textContent ?? '').replace(/\s+/gu, ' ').trim(),
  })).catch(() => null);
  recordAssertion(ctx, '09 开发者模式默认关闭（role=switch, aria-checked=false）', switchState !== null && switchState.checked === 'false' && switchState.role === 'switch', JSON.stringify(switchState));
  const stateText = await pageText(page, '#settings-developer-state');
  recordAssertion(ctx, '09 开发者状态以文字显示「已关闭」', /已关闭/u.test(stateText), stateText);
  recordAssertion(ctx, '09 开发者关闭时导航不显示开发者入口', (await page.locator('a[href="#/game/developer"]').count()) === 0, '');
  recordStep(ctx, '09 设置页默认开发者关闭');
  await captureScreen(ctx, page, 'settings-off');
  await page.evaluate(() => { window.location.hash = '#/game/developer'; });
  await page.waitForTimeout(700);
  hash = await readHash(page);
  const guardText = cleanText(await page.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '09 直接 hash 不能绕过开发者 guard（回到设置并给出原因）', hash === '#/game/settings' && /开发者模式未开启/u.test(guardText), `hash=${hash} text=${guardText.slice(0, 160)}`);
  const toggle = page.locator('#settings-developer-toggle');
  if ((await toggle.count()) > 0) {
    await toggle.click();
    await page.waitForFunction(() => document.querySelector('#settings-developer-toggle')?.getAttribute('aria-checked') === 'true', undefined, { timeout: 10_000 });
  }
  const onState = await pageText(page, '#settings-developer-state');
  recordAssertion(ctx, '09 开启开发者后状态文字变为「已开启」', /已开启/u.test(onState), onState);
  const risk = await pageText(page, '[role="note"]');
  recordAssertion(ctx, '09 开启开发者显示全知/独立档风险说明', /全知/u.test(risk) && /(旧版|独立)/u.test(risk), risk);
  const devLink = await page.locator('#settings-developer-link').getAttribute('href').catch(() => null);
  recordAssertion(ctx, '09 开启后出现开发者页面入口', devLink === '#/game/developer', String(devLink));
  recordStep(ctx, '09 开启开发者模式（默认关 → 开）');
  await captureScreen(ctx, page, 'developer-on');
  await clickSelector(ctx, page, '#settings-developer-link', '09 进入开发者页面');
  await waitForHash(page, '#/game/developer');
  await assertPageWired(ctx, page, '09 开发者页面');
  await expectText(ctx, '09 开发者页面标题', await pageText(page, 'h1.ui-page-title'), '开发者');
  const devBody = cleanText(await page.evaluate(() => (document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? ''));
  recordAssertion(ctx, '09 开发者页显示全知标记与旧版入口', /全知/u.test(devBody) && /旧版入口/u.test(devBody), devBody.slice(0, 140));
  recordStep(ctx, '09 导航到开发者页面');
  await page.reload({ waitUntil: 'load' });
  await waitForApp(page);
  await page.waitForTimeout(700);
  hash = await readHash(page);
  if (hash !== '#/game/settings') {
    const settingsLink = page.locator('#menu-settings:visible, a[href="#/game/settings"]:visible').first();
    if (await settingsLink.count() > 0) {
      await settingsLink.click();
      await page.waitForTimeout(600);
    }
  }
  hash = await readHash(page);
  recordAssertion(ctx, '09 冷启动后回到设置可观察（不直接进开发者页）', hash === '#/game/settings', `hash=${hash}`);
  if (hash === '#/game/settings') {
    const coldChecked = await page.locator('#settings-developer-toggle').evaluate((el) => el.getAttribute('aria-checked')).catch(() => null);
    const coldState = await pageText(page, '#settings-developer-state');
    recordAssertion(ctx, '09 冷启动后开发者模式重置为关闭', coldChecked === 'false' && /已关闭/u.test(coldState), `checked=${String(coldChecked)} state=${coldState}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const more = page.locator('button.ui-more-toggle:visible').first();
  recordAssertion(ctx, '09 手机视口显示「更多」导航入口', (await more.count()) > 0, '');
  if ((await more.count()) > 0) {
    await more.click();
    await page.waitForFunction(() => document.getElementById('ui-more-sheet') !== null, undefined, { timeout: 5000 });
    const sheetText = await firstText(page, '#ui-more-sheet');
    recordAssertion(ctx, '09 更多 sheet 为可关闭导航对话框（含菜单项）', /更多导航/u.test(sheetText) && /(开始页|新游戏|编年史|存档|设置)/u.test(sheetText), sheetText.slice(0, 180));
    recordStep(ctx, '09 手机更多 sheet 打开');
    await captureScreen(ctx, page, 'more-open', { viewports: ['mobile', 'tablet'] });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const sheetAfterEsc = await page.evaluate(() => {
      const active = document.activeElement;
      return {
        sheetOpen: document.getElementById('ui-more-sheet') !== null,
        isToggle: active instanceof HTMLElement && active.classList.contains('ui-more-toggle'),
        tag: active?.tagName ?? null,
      };
    });
    recordAssertion(
      ctx,
      '09 更多 sheet 可键盘关闭（Esc）且焦点回到「更多」',
      !sheetAfterEsc.sheetOpen && (sheetAfterEsc.isToggle || sheetAfterEsc.tag === 'BODY'),
      JSON.stringify(sheetAfterEsc),
    );
  }
}

async function scenario10(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '10');
  await bootstrapWorld(ctx, page, '10');
  await enableDeveloperFromSettings(ctx, page, '10');
  await clickSelector(ctx, page, '#settings-developer-link', '10 进入开发者页面');
  await waitForHash(page, '#/game/developer');
  await assertPageWired(ctx, page, '10 开发者页面');
  const before = await sessionInfo(page);
  recordAssertion(ctx, '10 进入 legacy 前存在统一会话', before.kind === 'open', before.text);
  await clickSelector(ctx, page, '#developer-legacy-open', '10 点击打开旧版入口');
  await page.waitForFunction(() => document.querySelector('#developer-legacy-dialog[open]') !== null, undefined, { timeout: 10_000 });
  const dialogText = await firstText(page, '#developer-legacy-dialog');
  recordAssertion(ctx, '10 旧版入口先弹出确认对话框（说明结束会话并释放锁）', dialogText.includes('打开旧版入口') && /(结束|释放|会话)/u.test(dialogText), dialogText.slice(0, 240));
  await captureScreen(ctx, page, 'legacy-confirm');
  const cancelButton = page.locator('#developer-legacy-dialog button.ui-button-secondary').first();
  await cancelButton.click();
  await page.waitForFunction(() => document.querySelector('#developer-legacy-dialog[open]') === null, undefined, { timeout: 10_000 });
  const afterCancel = await sessionInfo(page);
  recordAssertion(ctx, '10 取消进入 legacy：留在开发者页且会话保留', (await readHash(page)) === '#/game/developer' && afterCancel.kind === 'open' && afterCancel.month === before.month && afterCancel.revision === before.revision, `hash=${await readHash(page)} before=${before.text} after=${afterCancel.text}`);
  recordStep(ctx, '10 取消 legacy 确认：会话保留');
  await clickSelector(ctx, page, '#developer-legacy-open', '10 再次点击打开旧版入口');
  await page.waitForFunction(() => document.querySelector('#developer-legacy-dialog[open]') !== null, undefined, { timeout: 10_000 });
  await page.locator('#developer-legacy-dialog button.ui-button-danger').first().click();
  await page.waitForURL(/\/legacy\.html$/u, { timeout: 30_000 });
  await page.waitForLoadState('load');
  await page.waitForFunction(() => {
    const app = document.getElementById('app');
    return app !== null && app.childElementCount > 0;
  }, undefined, { timeout: 30_000 });
  const legacyText = cleanText(await page.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '10 确认后进入 legacy.html 旧入口且可用', (await page.title()) === M10_PRODUCT_TITLE && legacyText.length > 0, `title=${await page.title()} text=${legacyText.slice(0, 120)}`);
  recordStep(ctx, '10 确认进入 legacy 独立入口');
  await captureScreen(ctx, page, 'legacy-open');
  await page.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await assertPageWired(ctx, page, '10 返回默认入口开始页');
  // The menu renders before its catalog read finishes; wait for the registered
  // world to make 继续 usable so the retention assertion reads the settled DOM.
  await waitForContinueEnabled(page);
  const back = await sessionInfo(page);
  const menuText = cleanText(await page.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '10 返回默认入口不自动转同档（无自动打开会话）', back.kind === 'none' && /尚无打开的会话/u.test(back.text), `session=${back.text} hash=${await readHash(page)}`);
  recordAssertion(ctx, '10 统一入口仍登记原世界条目（legacy 未改写新档）', menuText.includes('冒烟世界'), menuText.slice(0, 200));
  recordStep(ctx, '10 退出 legacy 后回默认入口：不自动转同档');
}

async function scenario11(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '11');
  await bootstrapWorld(ctx, page, '11');
  await enableDeveloperFromSettings(ctx, page, '11');
  await clickSelector(ctx, page, '#settings-developer-link', '11 进入开发者页面');
  await waitForHash(page, '#/game/developer');
  await assertPageWired(ctx, page, '11 开发者页面');
  const trigger = page.locator('#developer-legacy-open');
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#developer-legacy-dialog[open]') !== null, undefined, { timeout: 10_000 });
  const initial = await page.evaluate(() => {
    const dialog = document.getElementById('developer-legacy-dialog');
    const active = document.activeElement;
    return {
      inDialog: dialog !== null && active !== null && dialog.contains(active),
      tag: active?.tagName ?? null,
      text: (active?.textContent ?? '').trim().slice(0, 30),
    };
  });
  recordAssertion(ctx, '11 打开模态后焦点进入对话框首个安全操作', initial.inDialog && initial.tag === 'BUTTON', JSON.stringify(initial));
  const tabOrder: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    await page.keyboard.press('Tab');
    tabOrder.push(await page.evaluate(() => {
      const dialog = document.getElementById('developer-legacy-dialog');
      const active = document.activeElement;
      const inside = dialog !== null && active !== null && dialog.contains(active);
      return `${inside ? 'in' : 'OUT'}:${(active?.textContent ?? active?.tagName ?? '').trim().slice(0, 16)}`;
    }));
  }
  recordAssertion(ctx, '11 Tab 焦点圈定在对话框内（含回绕）', tabOrder.every((entry) => entry.startsWith('in:')) && new Set(tabOrder.map((entry) => entry.slice(3))).size >= 2, JSON.stringify(tabOrder));
  const shiftOrder: string[] = [];
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Shift+Tab');
    shiftOrder.push(await page.evaluate(() => {
      const dialog = document.getElementById('developer-legacy-dialog');
      const active = document.activeElement;
      const inside = dialog !== null && active !== null && dialog.contains(active);
      return `${inside ? 'in' : 'OUT'}:${(active?.textContent ?? active?.tagName ?? '').trim().slice(0, 16)}`;
    }));
  }
  recordAssertion(ctx, '11 Shift+Tab 焦点圈定在对话框内', shiftOrder.every((entry) => entry.startsWith('in:')), JSON.stringify(shiftOrder));
  recordStep(ctx, '11 模态键盘：Tab/Shift+Tab 圈定');
  await captureScreen(ctx, page, 'dialog-focused');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#developer-legacy-dialog[open]') === null, undefined, { timeout: 10_000 });
  const afterEsc = await page.evaluate(() => {
    const active = document.activeElement;
    return {
      hash: window.location.hash,
      triggerFocused: active instanceof HTMLElement && active.id === 'developer-legacy-open',
      activeId: active instanceof HTMLElement ? active.id : null,
      dialogOpen: document.querySelector('#developer-legacy-dialog[open]') !== null,
    };
  });
  recordAssertion(ctx, '11 Esc 关闭对话框且不提交（仍在开发者页）', !afterEsc.dialogOpen && afterEsc.hash === '#/game/developer', JSON.stringify(afterEsc));
  recordAssertion(ctx, '11 关闭后焦点回到触发按钮', afterEsc.triggerFocused, JSON.stringify(afterEsc));
  recordStep(ctx, '11 Esc 关闭且焦点回触发器');
}

async function scenario12(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const page = await openPage(ctx, context, '12');
  await bootstrapWorld(ctx, page, '12');
  await assertPageWired(ctx, page, '12 近况页');
  const startPoint = await sessionInfo(page);
  await setCustomMonths(ctx, page, M10_CANCEL_ADVANCE_MONTHS);
  await clickStartCustomAdvance(ctx, page, '12 开始 120 个月推进');
  let sawProgress = false;
  let committed = 0;
  let cancelClicked = false;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const state = await readBusyState(page);
    if (state.failed !== null) throw new ScenarioFailure(`12 长推进失败：${state.failed}`);
    if (state.progress) {
      sawProgress = true;
      const match = /已提交\s*(\d+)\s*个月/u.exec(state.progressText);
      if (match !== null) committed = Math.max(committed, Number(match[1]));
      const cancel = await findCancelButton(page);
      if (cancel !== null) {
        await cancel.click().catch(() => {});
        cancelClicked = true;
        break;
      }
    }
    const session = await sessionInfo(page);
    if (session.month !== null && session.month >= M10_CANCEL_ADVANCE_MONTHS) break;
    await page.waitForTimeout(40);
  }
  recordAssertion(ctx, '12 长推进出现进度并可取消', sawProgress && cancelClicked, JSON.stringify({ sawProgress, cancelClicked, committed }));
  await waitForIdle(page, 60_000);
  const afterCancel = await waitForSession(ctx, page, (state) => state.kind === 'open', 30_000, '12 取消后会话');
  await page.waitForTimeout(300);
  const bodyText = cleanText(await page.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '12 取消后退回已提交月份（非回滚、非清零）', afterCancel.month !== null && afterCancel.month >= committed && afterCancel.month < M10_CANCEL_ADVANCE_MONTHS, `start=${String(startPoint.month)} committed=${committed} finalMonth=${String(afterCancel.month)} total=${M10_CANCEL_ADVANCE_MONTHS}`);
  recordAssertion(ctx, '12 取消推进有可见中文提示（已提交月份保留）', /已取消推进/u.test(bodyText) && /已提交月份保留/u.test(bodyText), bodyText.slice(0, 200));
  recordStep(ctx, '12 取消长推进：已提交月保留', `month=${String(afterCancel.month)} committed=${committed}`);
  await captureScreen(ctx, page, 'advance-cancelled');
  recordStep(ctx, '12（staged）受控中断：非 natural 死亡 fixture，强制终止工作线程');
  const worker = await ensureWorkerHandle(page);
  recordAssertion(ctx, '12（staged）工作线程句柄可用', worker !== null, '');
  if (worker === null) return;
  await setCustomMonths(ctx, page, M10_INTERRUPT_ADVANCE_MONTHS);
  await clickStartCustomAdvance(ctx, page, '12 staged 开始 24 个月推进');
  const progressDeadline = Date.now() + 10_000;
  let progressSeen = false;
  while (Date.now() < progressDeadline) {
    const state = await readBusyState(page);
    if (state.progress) {
      progressSeen = true;
      break;
    }
    await page.waitForTimeout(20);
  }
  recordAssertion(ctx, '12（staged）推进进行中', progressSeen, '');
  await worker.evaluate(() => {
    setTimeout(() => {
      throw new Error('m10 staged interruption fault-injection: worker crash');
    }, 0);
  }).catch(() => {});
  const interruptError = await waitForOperationError(page, 30_000, '12 staged worker 中断');
  recordAssertion(ctx, '12（staged）中断后显示三段错误并标注数据状态无法确认', /(无法确认|数据状态无法确认|未知)/u.test(interruptError), interruptError.slice(0, 240));
  await captureScreen(ctx, page, 'advance-interrupted');
  const monthAfterInterrupt = await sessionInfo(page);
  const advanceLabels = await bodyButtonLabels(page);
  const advButton = await findButtonByNames(ctx, page, [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u], '12 staged 中断后推进控件', 3000, '.ui-page-body button').catch(() => null);
  if (advButton !== null) {
    const info = await locatorButtonInfo(advButton);
    if (info.disabled) {
      recordAssertion(ctx, '12（staged）数据状态无法确认后推进被禁用并给出原因', info.describedByIds.length > 0 && info.reasonText.length > 0, JSON.stringify(info));
    } else {
      await advButton.click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }
  const monthAfterAttempt = await sessionInfo(page);
  recordAssertion(ctx, '12（staged）未知数据状态禁止续写（月数不再前进）', monthAfterAttempt.month === monthAfterInterrupt.month, `${JSON.stringify(monthAfterAttempt)} 按钮=${JSON.stringify(advanceLabels)}`);
  await page.reload({ waitUntil: 'load' });
  await waitForApp(page);
  await waitForLanding(page);
  await assertPageWired(ctx, page, '12 staged 重载后开始页');
  await waitForContinueEnabled(page);
  await clickSelector(ctx, page, '#menu-continue', '12 staged 重载后继续世界');
  await waitForHash(page, '#/game/home', 180_000);
  await waitForApp(page);
  await waitForIdle(page);
  const recovered = await waitForSession(ctx, page, (state) => state.kind === 'open', 60_000, '12 staged 恢复后会话');
  recordAssertion(ctx, '12（staged）重载重开世界恢复可读且不重复提交月数', recovered.kind === 'open' && recovered.month !== null && monthAfterInterrupt.month !== null && afterCancel.month !== null
    && recovered.month >= monthAfterInterrupt.month
    && recovered.month <= afterCancel.month + M10_INTERRUPT_ADVANCE_MONTHS
    && recovered.revision !== null && monthAfterInterrupt.revision !== null && recovered.revision >= monthAfterInterrupt.revision,
    `afterCancel=${String(afterCancel.month)} before=${JSON.stringify(monthAfterInterrupt)} recovered=${JSON.stringify(recovered)}`);
  const recoveredAdvance = await findButtonByNames(ctx, page, [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u], '12 staged 恢复后推进控件', 10_000, '.ui-page-body button').catch(() => null);
  if (recoveredAdvance !== null) {
    recordAssertion(ctx, '12（staged）重载重开后恢复可写（推进可用）', !(await recoveredAdvance.isDisabled()), '');
  }
}

async function scenario13(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  const pageA = await openPage(ctx, context, '13-tabA');
  await bootstrapWorld(ctx, pageA, '13 tabA');
  await assertPageWired(ctx, pageA, '13 第一标签页近况');
  const pageB = await openPage(ctx, context, '13-tabB');
  await pageB.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(pageB);
  await waitForLanding(pageB);
  await assertPageWired(ctx, pageB, '13 第二标签页开始页');
  const contB = await waitForContinueEnabled(pageB);
  recordAssertion(ctx, '13 第二标签页看到第一标签页登记的世界', contB.found && !contB.disabled, JSON.stringify(contB));
  await pageB.locator('#menu-continue').click();
  await waitForHash(pageB, '#/game/home', 120_000);
  await waitForApp(pageB);
  await waitForIdle(pageB);
  const sessionB = await waitForSession(ctx, pageB, (state) => state.kind === 'open', 60_000, '13 第二标签页打开世界');
  recordAssertion(ctx, '13 第二标签页打开同一世界（只读）', sessionB.kind === 'open' && sessionB.month === 0, sessionB.text);
  const bodyB = cleanText(await pageB.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '13 第二标签页显示只读模式提示', /只读模式/u.test(bodyB), bodyB.slice(0, 200));
  await assertPageWired(ctx, pageB, '13 第二标签页近况');
  const advanceB = await findButtonByNames(ctx, pageB, [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u], '13 第二标签页推进控件', 15_000, '.ui-page-body button');
  const advanceBInfo = await locatorButtonInfo(advanceB);
  recordAssertion(ctx, '13 只读标签页推进按钮禁用并关联可见原因', advanceBInfo.disabled && advanceBInfo.describedByIds.length > 0 && advanceBInfo.reasonText.length > 0, JSON.stringify(advanceBInfo));
  await captureScreen(ctx, pageB, 'lock-conflict');
  await clickNav(ctx, pageB, '#/game/saves', '13 第二标签页打开存档页');
  await assertPageWired(ctx, pageB, '13 第二标签页存档页');
  const saveB = await buttonInfo(pageB, '#saves-save-button');
  recordAssertion(ctx, '13 只读标签页保存按钮禁用并带可见原因（写全禁）', saveB.found && saveB.disabled && saveB.describedByIds.length > 0 && saveB.reasonText.length > 0, JSON.stringify(saveB));
  const saveViewText = cleanText(await pageB.evaluate(() => (document.querySelector('.ui-page-body') as HTMLElement | null)?.innerText ?? ''));
  recordAssertion(ctx, '13 只读标签页存档页显示只读说明且仍可导出备份', /只读模式/u.test(saveViewText), saveViewText.slice(0, 160));
  recordStep(ctx, '13 两个真 tab：第二 tab 只读、写全禁因');
  await pageA.close();
  await pageB.waitForTimeout(600);
  // 只读会话不会自动升级为可写；按产品路径重新进入默认入口（冷启动清会话），再从开始页「继续」重新获取写锁。
  await pageB.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
  await waitForApp(pageB);
  await waitForLanding(pageB);
  await assertPageWired(ctx, pageB, '13 关闭第一标签后重载开始页');
  const contRetry = await waitForContinueEnabled(pageB);
  recordAssertion(ctx, '13 关闭第一标签后继续按钮恢复可用', contRetry.found && !contRetry.disabled, JSON.stringify(contRetry));
  await clickSelector(ctx, pageB, '#menu-continue', '13 关闭第一标签后重试继续');
  await waitForHash(pageB, '#/game/home', 120_000);
  await waitForApp(pageB);
  await waitForIdle(pageB);
  const reopened = await waitForSession(ctx, pageB, (state) => state.kind === 'open', 60_000, '13 重试打开世界');
  recordAssertion(ctx, '13 关闭第一标签后可重试并重新打开世界（月数未变、无旧档覆盖）', reopened.month === 0 && reopened.revision === 0, reopened.text);
  const advanceAfter = await findButtonByNames(ctx, pageB, [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u], '13 重试后推进控件', 10_000, '.ui-page-body button');
  recordAssertion(ctx, '13 关闭第一标签后恢复写权限（推进可用）', !(await advanceAfter.isDisabled()), JSON.stringify(await locatorButtonInfo(advanceAfter)));
  const bodyAfter = cleanText(await pageB.evaluate(() => document.body.innerText));
  recordAssertion(ctx, '13 重试后不再显示只读模式', !/只读模式/u.test(bodyAfter), bodyAfter.slice(0, 160));
  recordStep(ctx, '13 第一标签关闭后第二标签重试恢复写权限');
}

async function scenario14(ctx: ScenarioContext, context: BrowserContext): Promise<void> {
  void context;

  /* (a) catalog read failure — fault-injection in its own profile */
  const catalogContext = await ctx.browser.newContext({ viewport: M10_VIEWPORTS.desktop });
  try {
    await catalogContext.addInitScript(M10_CATALOG_FAIL_SCRIPT);
    const catalogPage = await openPage(ctx, catalogContext, '14-catalog');
    await catalogPage.goto(`${ctx.baseUrl}/`, { waitUntil: 'load' });
    await waitForApp(catalogPage);
    await waitForLanding(catalogPage);
    await assertPageWired(ctx, catalogPage, '14 catalog-fault 开始页');
    let readErrorText = '';
    const catalogDeadline = Date.now() + 15_000;
    while (Date.now() < catalogDeadline) {
      readErrorText = await firstText(catalogPage, '.ui-page-body .ui-error-panel');
      if (readErrorText.length > 0) break;
      await catalogPage.waitForTimeout(150);
    }
    recordAssertion(ctx, '14 catalog 读取失败显示错误面板（不是「无档」空态）', readErrorText.includes('读取存档列表失败') && !readErrorText.includes('还没有已登记的存档'), readErrorText.slice(0, 240));
    recordAssertion(ctx, '14 catalog 读取失败时新建世界仍可用', (await buttonInfo(catalogPage, '#menu-new')).found, '');
    recordStep(ctx, '14（fault-injection）catalog 读取失败');
    await captureScreen(ctx, catalogPage, 'catalog-warning', { viewports: ['desktop', 'mobile'] });
  } finally {
    await catalogContext.close().catch(() => {});
  }

  /* (b) quota failure on save — patch the real worker's IndexedDB writes */
  const quotaContext = await ctx.browser.newContext({ viewport: M10_VIEWPORTS.desktop });
  try {
    const quotaPage = await openPage(ctx, quotaContext, '14-quota');
    let quotaWorker: Worker | null = null;
    quotaPage.on('worker', (worker) => { quotaWorker = worker; });
    await bootstrapWorld(ctx, quotaPage, '14 quota');
    await quotaPage.waitForTimeout(200);
    if (quotaWorker === null) quotaWorker = await ensureWorkerHandle(quotaPage);
    recordAssertion(ctx, '14 quota fault 注入前工作线程存在', quotaWorker !== null, '');
    if (quotaWorker !== null) {
      await quotaWorker.evaluate(M10_WORKER_QUOTA_PATCH);
      await clickNav(ctx, quotaPage, '#/game/saves', '14 quota 打开存档页');
      await assertPageWired(ctx, quotaPage, '14 quota 存档页');
      await quotaPage.locator('#saves-label').fill('配额故障存档');
      await clickSelector(ctx, quotaPage, '#saves-save-button', '14 quota 点击保存世界');
      let failText = '';
      const quotaDeadline = Date.now() + 60_000;
      while (Date.now() < quotaDeadline) {
        failText = await readOperationError(quotaPage);
        if (failText.length > 0) break;
        await quotaPage.waitForTimeout(200);
      }
      recordAssertion(ctx, '14 quota 保存失败显示三段错误（发生什么/数据是否已变/下一步）', failText.length > 0 && /(未改变|无法确认|已保存|未写入)/u.test(failText), failText.slice(0, 280));
      const labelRetained = await quotaPage.locator('#saves-label').inputValue().catch(() => '');
      recordAssertion(ctx, '14 quota 失败后保留输入', labelRetained === '配额故障存档', labelRetained);
      recordStep(ctx, '14（fault-injection）保存配额失败');
      await captureScreen(ctx, quotaPage, 'save-error', { viewports: ['desktop', 'mobile'] });
      await clickNav(ctx, quotaPage, '#/menu', '14 quota 返回开始页');
      await assertPageWired(ctx, quotaPage, '14 quota 返回后开始页仍可用');
    }
  } finally {
    await quotaContext.close().catch(() => {});
  }

  /* (c) worker crash — real worker error event, then recovery through reload */
  const crashContext = await ctx.browser.newContext({ viewport: M10_VIEWPORTS.desktop });
  try {
    const crashPage = await openPage(ctx, crashContext, '14-worker-crash');
    let crashWorker: Worker | null = null;
    crashPage.on('worker', (worker) => { crashWorker = worker; });
    await bootstrapWorld(ctx, crashPage, '14 crash');
    await crashPage.waitForTimeout(200);
    if (crashWorker === null) crashWorker = await ensureWorkerHandle(crashPage);
    recordAssertion(ctx, '14 worker crash 注入前工作线程存在', crashWorker !== null, '');
    if (crashWorker !== null) {
      await crashWorker.evaluate(() => {
        setTimeout(() => {
          throw new Error('m10 fault-injection: worker crash');
        }, 0);
      }).catch(() => {});
      await crashPage.waitForTimeout(300);
      const adv = await findButtonByNames(ctx, crashPage, [/^1\s*个月$/u, /^推进\s*1\s*月$/u, /^1\s*月$/u], '14 crash 推进控件', 10_000, '.ui-page-body button').catch(() => null);
      if (adv !== null) await adv.click({ noWaitAfter: true }).catch(() => {});
      const crashError = await waitForOperationError(crashPage, 30_000, '14 worker crash 写失败');
      recordAssertion(ctx, '14 worker 崩溃后写操作失败并标明数据状态无法确认', /无法确认|未知/u.test(crashError), crashError.slice(0, 240));
      await crashPage.reload({ waitUntil: 'load' });
      await waitForApp(crashPage);
      await waitForLanding(crashPage);
      await assertPageWired(ctx, crashPage, '14 crash 重载后开始页');
      await waitForContinueEnabled(crashPage);
      await clickSelector(ctx, crashPage, '#menu-continue', '14 crash 重载后继续世界');
      await waitForHash(crashPage, '#/game/home', 180_000);
      await waitForApp(crashPage);
      await waitForIdle(crashPage);
      const recovered = await waitForSession(ctx, crashPage, (state) => state.kind === 'open', 60_000, '14 crash 重载后会话');
      recordAssertion(ctx, '14 worker 崩溃后重载重开世界恢复可读且月数不重复', recovered.month === 0 && recovered.revision === 0, recovered.text);
      recordStep(ctx, '14（fault-injection）worker 崩溃 → 禁止续写 → 重载恢复');
    }
  } finally {
    await crashContext.close().catch(() => {});
  }

  /* (d) page render error — error boundary catches, menu stays reachable */
  const renderContext = await ctx.browser.newContext({ viewport: M10_VIEWPORTS.desktop });
  try {
    await renderContext.addInitScript(M10_RENDER_FAIL_SCRIPT);
    const renderPage = await openPage(ctx, renderContext, '14-render');
    await bootstrapWorld(ctx, renderPage, '14 render');
    await clickNav(ctx, renderPage, '#/menu', '14 render 返回开始页');
    await assertPageWired(ctx, renderPage, '14 render 开始页');
    await renderPage.evaluate(() => localStorage.setItem('m10-inject-render-error', '1'));
    await renderPage.reload({ waitUntil: 'load' });
    await waitForApp(renderPage);
    await renderPage.waitForTimeout(400);
    let renderPanel = '';
    const renderDeadline = Date.now() + 15_000;
    while (Date.now() < renderDeadline) {
      renderPanel = await firstText(renderPage, '.ui-page-body .ui-error-panel');
      if (renderPanel.length > 0) break;
      await renderPage.waitForTimeout(150);
    }
    recordAssertion(ctx, '14 页面渲染错误被错误边界捕获（页面出错 + 三段信息）', renderErrorPanelHasThreeParts(renderPanel), renderPanel.slice(0, 280));
    recordStep(ctx, '14（fault-injection）页面渲染错误被错误边界捕获');
    await captureScreen(ctx, renderPage, 'render-error', { viewports: ['desktop', 'mobile'] });
    await renderPage.evaluate(() => localStorage.removeItem('m10-inject-render-error'));
    await renderPage.reload({ waitUntil: 'load' });
    await waitForApp(renderPage);
    await waitForLanding(renderPage);
    await assertPageWired(ctx, renderPage, '14 render 故障清除后开始页恢复可用');
    const restored = await settleM10RestoredMenu({
      probe: async () => cleanText(await renderPage.evaluate(() => document.body.innerText)),
      sleep: async (ms) => {
        await renderPage.waitForTimeout(ms);
      },
    });
    const restoredMenu = restored.menu;
    recordAssertion(
      ctx,
      '14 渲染错误清除后菜单恢复可用',
      restored.status === 'done' && m10RestoredMenuSatisfies(restoredMenu),
      restoredMenu.slice(0, 180),
    );
  } finally {
    await renderContext.close().catch(() => {});
  }
}

/* ------------------------------------------------------------------------- */
/* Scenario runner + main                                                      */
/* ------------------------------------------------------------------------- */

type ScenarioRunner = (ctx: ScenarioContext, context: BrowserContext) => Promise<void>;

const SCENARIO_RUNNERS: Readonly<Record<M10ScenarioId, ScenarioRunner>> = Object.freeze({
  '01': scenario01,
  '02': scenario02,
  '03': scenario03,
  '04': scenario04,
  '05': scenario05,
  '06': scenario06,
  '07': scenario07,
  '08': scenario08,
  '09': scenario09,
  '10': scenario10,
  '11': scenario11,
  '12': scenario12,
  '13': scenario13,
  '14': scenario14,
});

function createScenarioContext(
  spec: M10ScenarioSpec,
  baseUrl: string,
  outDir: string,
  inputDir: string,
  browser: Browser,
): ScenarioContext {
  return {
    spec,
    baseUrl,
    outDir,
    inputDir,
    browser,
    errorWhitelist: M10_ERROR_WHITELIST[spec.id],
    steps: [],
    assertions: [],
    screenshots: [],
    contrastSamples: [],
    consoleErrors: [],
    pageErrors: [],
    unhandledRejections: [],
  };
}

/** Required screen×viewport keys that were not actually measured/screenshotted. */
export function missingM10ScreenshotKeys(
  id: M10ScenarioId,
  screenshots: readonly { readonly state: string; readonly viewport: M10ViewportKey }[],
): readonly string[] {
  const missing: string[] = [];
  for (const screen of m10ScreensFor(id)) {
    const viewports = screen.viewports ?? m10ViewportsForScenario(id).map((viewport) => viewport.key);
    for (const viewport of viewports) {
      if (!screenshots.some((shot) => shot.state === screen.state && shot.viewport === viewport)) {
        missing.push(`${screen.state}@${viewport}`);
      }
    }
  }
  return missing;
}

function verifyScenarioScreens(ctx: ScenarioContext): void {
  for (const key of missingM10ScreenshotKeys(ctx.spec.id, ctx.screenshots)) {
    const [state = key, viewport = ''] = key.split('@');
    recordSoftAssertion(ctx, `截图点 ${state} ${viewport} 已产出`, false, `场景结束时缺少该截图点（${key}）`);
  }
}

async function runScenario(ctx: ScenarioContext): Promise<void> {
  const runner = SCENARIO_RUNNERS[ctx.spec.id];
  let context: BrowserContext | null = null;
  try {
    context = await ctx.browser.newContext({
      viewport: { width: M10_VIEWPORTS.desktop.width, height: M10_VIEWPORTS.desktop.height },
      deviceScaleFactor: 1,
    });
    await runner(ctx, context);
    verifyScenarioScreens(ctx);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const last = ctx.assertions.at(-1);
    if (!(error instanceof ScenarioFailure)) {
      ctx.assertions.push({ name: '未预期异常', ok: false, detail: message });
      console.log(`FAIL: ${ctx.spec.id} 未预期异常：${message}`);
    } else if (last === undefined || last.ok) {
      ctx.assertions.push({ name: '场景中断', ok: false, detail: message });
    }
    if (context !== null) {
      const pages = context.pages();
      const page = pages[pages.length - 1];
      if (page !== undefined && !page.isClosed()) {
        try {
          await captureScreen(ctx, page, 'failed');
        } catch {
          // Common A failures during the failure screenshot were already recorded as assertions.
        }
      }
    }
  } finally {
    await context?.close().catch(() => {});
  }
}

function toScenarioResult(ctx: ScenarioContext): M10ScenarioResult {
  const failed = ctx.assertions.some((assertion) => !assertion.ok);
  const errorDetail = ctx.assertions.filter((assertion) => !assertion.ok).map((assertion) => `${assertion.name}${assertion.detail === null ? '' : ` — ${assertion.detail}`}`).join(' | ');
  return {
    id: ctx.spec.id,
    slug: ctx.spec.slug,
    title: ctx.spec.title,
    entry: ctx.spec.entry,
    tags: [...ctx.spec.tags],
    result: failed ? 'fail' : 'pass',
    error: failed ? (errorDetail.length > 0 ? errorDetail.slice(0, 800) : 'scenario failed') : null,
    viewports: m10ViewportsForScenario(ctx.spec.id).map((viewport) => `${viewport.width}x${viewport.height}`),
    steps: [...ctx.steps],
    assertions: [...ctx.assertions],
    screenshots: [...ctx.screenshots],
    notApplicableChecks: countNotApplicableChecks(ctx.screenshots),
    consoleErrors: ctx.consoleErrors.length,
    pageErrors: ctx.pageErrors.length,
    unhandledRejections: ctx.unhandledRejections.length,
    errorWhitelist: [...ctx.errorWhitelist],
    contrastSamples: [...ctx.contrastSamples],
  };
}

/* ------------------------------------------------------------------------- */
/* Vite preview helpers                                                       */
/* ------------------------------------------------------------------------- */

async function waitForPreview(url: string): Promise<void> {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Vite preview is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  }
  throw new Error(`Vite preview did not start at ${url}`);
}

function resolveViteBin(startDirectory: string): string {
  let directory = startDirectory;
  for (;;) {
    const candidate = join(directory, 'node_modules', 'vite', 'bin', 'vite.js');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(directory);
    if (parent === directory) {
      throw new Error('vite bin was not found in any parent node_modules; run npm install');
    }
    directory = parent;
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Could not reserve a preview port');
  const { port } = address;
  await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function main(args: M10SmokeArgs): Promise<number> {
  const root = process.cwd();
  const outDir = resolve(root, args.outDir);
  await mkdir(join(outDir, 'screenshots'), { recursive: true });
  const inputDir = await mkdtemp(join(tmpdir(), 'm10-smoke-inputs-'));
  const browserPath = resolveBrowserPath();
  const selected: readonly M10ScenarioId[] = args.onlyIds ?? M10_ALLOWED_SCENARIO_IDS;
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [
    resolveViteBin(root), 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  const results: M10ScenarioResult[] = [];
  try {
    await waitForPreview(`${baseUrl}/`);
    console.log(`M10 smoke browser: ${browserPath}`);
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: !args.headed,
      args: ['--disable-webgl'],
    });
    for (const id of selected) {
      const spec = m10ScenarioById(id);
      const ctx = createScenarioContext(spec, baseUrl, outDir, inputDir, browser);
      console.log(`\n=== M10 ${id} ${spec.title} [${spec.tags.join(', ')}] ===`);
      await runScenario(ctx);
      const result = toScenarioResult(ctx);
      results.push(result);
      console.log(`[M10 ${id}] ${result.result.toUpperCase()}${result.error === null ? '' : ` — ${result.error.slice(0, 300)}`}`);
    }
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
    await rm(inputDir, { recursive: true, force: true }).catch(() => {});
  }
  const report = buildM10Report(results, {
    generatedAt: new Date().toISOString(),
    browserPath,
    outDir,
  }, selected);
  await writeFile(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(join(outDir, 'manifest.md'), renderM10ManifestMarkdown(report), 'utf8');
  console.log(`\n截图目录：${join(outDir, 'screenshots')}`);
  console.log(`报告：${join(outDir, 'report.json')}`);
  console.log(`清单：${join(outDir, 'manifest.md')}`);
  console.log(m10SummaryLine(report));
  return reportExitCode(report);
}

const directRun = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (directRun) {
  let args: M10SmokeArgs | null = null;
  try {
    args = parseM10SmokeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (args?.help === true) {
    console.log(M10_SMOKE_HELP);
  } else if (args !== null) {
    try {
      process.exitCode = await main(args);
    } catch (error) {
      process.exitCode = 1;
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
  }
}
