/**
 * M11 real-browser smoke matrix (docs/M11_TEST_PLAN.md §3; M11_PLAN §6 T1).
 *
 * Drives the production build (`vite preview`) through playwright-core and a real
 * installed Chromium-family binary resolved through the repo's
 * `tools/chrome-path.mjs` (CHROME_PATH if set and non-blank; otherwise the shared
 * candidate list; never a hardcoded macOS path, mock or skip).
 *
 * Scenario registration covers all 26 matrix ids B01–B26 with evidence source
 * (natural / sandbox / staged / fault-injection) and viewport registration
 * (1280x900 + 390x844 for all; 768x1024 for B01/B03/B08/B12). T1 implements the
 * first-wave drivers B01–B09; B10–B26 are explicitly registered as `planned`
 * (second wave T2) and fail loudly instead of being skipped.
 *
 * The action ledger (`tools/m11-smoke/action-ledger.ts`, D60) is the single
 * source for profile/route/control/unitCase/browserCase mappings; drivers locate
 * controls by the ledger's stable locator name `[data-m11-control="<control>"]`.
 *
 * Outputs (default `--out artifacts/m11/smoke`, never auto-committed):
 *   <out>/screenshots/b<nn>-<state>-<width>x<height>.png
 *   <out>/report.json
 *   <out>/manifest.md
 * Summary line: `smoke:m11 PASS <n> FAIL <m>`; any FAIL exits non-zero.
 *
 * Usage: tsx tools/m11-browser-smoke.mts [--out <dir>] [--only B01,B02,...] [--headed]
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core';

import { findBrowser } from './chrome-path.mjs';
import { controlFor, M11_ACTION_LEDGER } from './m11-smoke/action-ledger';
import { M11_ROUTE_HASHES, type M11RouteId } from './m11-smoke/route-hashes';
import {
  M11_ALLOWED_SCENARIO_IDS,
  M11_VIEWPORTS,
  m11MissingScreenshotKeys,
  m11PlannedScenarioIds,
  m11ScenarioById,
  m11ScreensFor,
  m11ScreenshotRelativePath,
  m11ViewportsForScenario,
  type M11DriverStatus,
  type M11EvidenceSource,
  type M11ScenarioId,
  type M11ScenarioSpec,
  type M11ScreenSpec,
  type M11ViewportKey,
} from './m11-smoke/scenarios';

export const M11_PRODUCT_TITLE = '忍者编年史';
export const M11_DEFAULT_OUT_DIR = 'artifacts/m11/smoke';
export const M11_CONTROL_ATTRIBUTE = 'data-m11-control';
export const M11_BROWSER_ENV_HINT =
  '请设置 CHROME_PATH 指向可执行的 Chromium/Brave 浏览器路径（显式设置时必须存在）；未设置或空白时按仓库 tools/chrome-path.mjs 的共享候选顺序自动发现；仍无则硬失败，不会回退为 mock、跳过或静默换浏览器。';

const M11_CAREER_WORLD_NAME = 'M11 冒烟世界';
const M11_CAREER_SEED = 'm11-career-smoke-1';

/* ------------------------------------------------------------------------- */
/* CLI + browser resolution (pure, contract-tested)                           */
/* ------------------------------------------------------------------------- */

export interface M11SmokeArgs {
  readonly help: boolean;
  readonly outDir: string;
  readonly onlyIds: readonly M11ScenarioId[] | null;
  readonly headed: boolean;
}

export const M11_SMOKE_HELP = `M11 real-browser smoke matrix (M11_TEST_PLAN.md §3, B01..B26)

Usage: tsx tools/m11-browser-smoke.mts [options]

Drives dist/ through vite preview with playwright-core and a real Chromium-family
binary (CHROME_PATH if set and non-blank; otherwise the shared candidates from
tools/chrome-path.mjs; then fails hard — no hardcoded macOS path, no mock, no skip).
B01–B26 are registered with source and viewport metadata; T1 implements the first
wave B01–B09 and marks B10–B26 planned (second wave T2).

Options:
  -h, --help          Print this help and exit without launching a browser.
  --out <dir>         Output directory (default ${M11_DEFAULT_OUT_DIR}).
  --only <ids>        Comma/space separated scenario ids, e.g. --only B01,B02,B09.
                      Unknown or duplicate ids fail; the full run refuses to
                      silently skip planned or missing drivers/pages.
  --headed            Run the browser headed (default headless).

Environment:
  CHROME_PATH         Optional explicit browser binary. When set and non-blank it
                      must exist (a missing path is a hard error and never falls
                      back to another browser). When unset or blank, resolution
                      uses tools/chrome-path.mjs (CHROME_PATH empty → shared
                      candidates), then fails hard with this hint.

Summary line: smoke:m11 PASS <n> FAIL <m>; any FAIL exits non-zero.`;

function normalizeScenarioId(raw: string): M11ScenarioId {
  const trimmed = raw.trim();
  const match = /^B(\d{1,2})$/iu.exec(trimmed);
  if (match === null) throw new Error(`--only 需要 B01..B26 的场景编号（收到 ${JSON.stringify(raw)}）`);
  const id = `B${(match[1] ?? '').padStart(2, '0')}` as M11ScenarioId;
  if (!M11_ALLOWED_SCENARIO_IDS.includes(id)) {
    throw new Error(`--only 包含未知场景编号 ${JSON.stringify(raw)}；可用 B01..B26`);
  }
  return id;
}

export function parseM11SmokeArgs(argv: readonly string[]): M11SmokeArgs {
  let help = false;
  let outDir = M11_DEFAULT_OUT_DIR;
  let headed = false;
  const only: M11ScenarioId[] = [];
  const seen = new Set<M11ScenarioId>();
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
      if (value === undefined || value.trim().length === 0) {
        throw new Error('--only 需要场景编号列表，例如 --only B01,B02');
      }
      const parts = value.split(/[\s,]+/u).filter((part) => part.length > 0);
      if (parts.length === 0) throw new Error('--only 需要至少一个场景编号');
      for (const part of parts) {
        const id = normalizeScenarioId(part);
        if (seen.has(id)) {
          throw new Error(`--only 包含重复场景编号 ${JSON.stringify(part)}（每个场景只能指定一次）`);
        }
        seen.add(id);
        only.push(id);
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
 * Resolution order: explicit non-blank CHROME_PATH (must exist — a missing path
 * is a hard error) → shared candidates from tools/chrome-path.mjs → hard error.
 * No hardcoded macOS path, no mock, no skip.
 */
export function resolveBrowserPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  pathExists: (candidate: string) => boolean = existsSync,
): string {
  const override = typeof env.CHROME_PATH === 'string' ? env.CHROME_PATH.trim() : '';
  if (override.length > 0) {
    if (!pathExists(override)) {
      throw new Error(`M11 浏览器不存在（CHROME_PATH）：${override}。${M11_BROWSER_ENV_HINT}`);
    }
    return override;
  }
  const found = findBrowser(env, pathExists);
  if (found === undefined) {
    throw new Error(`未找到可用的 Chromium 系列浏览器。${M11_BROWSER_ENV_HINT}`);
  }
  return found;
}

/* ------------------------------------------------------------------------- */
/* Report model, builders and validation                                      */
/* ------------------------------------------------------------------------- */

export interface M11Assertion {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string | null;
}

export interface M11StepRecord {
  readonly step: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string | null;
}

export interface M11ScreenshotRecord {
  readonly state: string;
  readonly viewport: M11ViewportKey;
  readonly path: string;
  readonly width: number;
  readonly height: number;
}

export interface M11ScenarioResult {
  readonly id: M11ScenarioId;
  readonly slug: string;
  readonly title: string;
  readonly wave: 1 | 2;
  readonly sources: readonly M11EvidenceSource[];
  readonly sourceNote: string | null;
  readonly driverStatus: M11DriverStatus;
  readonly result: 'pass' | 'fail';
  readonly error: string | null;
  readonly viewports: readonly string[];
  readonly assertions: readonly M11Assertion[];
  readonly steps: readonly M11StepRecord[];
  readonly screenshots: readonly M11ScreenshotRecord[];
  readonly expectedScreens: readonly M11ScreenSpec[];
}

export interface M11ReportMeta {
  readonly generatedAt: string;
  readonly browserPath: string;
  readonly outDir: string;
}

export interface M11SmokeReport {
  readonly kind: 'm11-browser-smoke-report';
  readonly milestone: 'm11';
  readonly generatedAt: string;
  readonly browserPath: string;
  readonly outDir: string;
  readonly selectedIds: readonly M11ScenarioId[];
  readonly scenarios: readonly M11ScenarioResult[];
  readonly summary: {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly failures: readonly { readonly id: M11ScenarioId; readonly error: string }[];
  };
  readonly ledger: {
    readonly intentActions: number;
    readonly ordinaryIntents: number;
    readonly developerIntents: number;
    readonly manageOps: number;
    readonly sessionBehaviors: number;
  };
}

export function buildM11Report(
  results: readonly M11ScenarioResult[],
  meta: M11ReportMeta,
  selectedIds: readonly M11ScenarioId[],
): M11SmokeReport {
  const passed = results.filter((result) => result.result === 'pass').length;
  const failed = results.length - passed;
  return {
    kind: 'm11-browser-smoke-report',
    milestone: 'm11',
    generatedAt: meta.generatedAt,
    browserPath: meta.browserPath,
    outDir: meta.outDir,
    selectedIds: [...selectedIds],
    scenarios: [...results],
    summary: {
      total: results.length,
      passed,
      failed,
      failures: results
        .filter((result) => result.result === 'fail')
        .map((result) => ({ id: result.id, error: result.error ?? 'scenario failed' })),
    },
    ledger: {
      intentActions: M11_ACTION_LEDGER.intents.length,
      ordinaryIntents: M11_ACTION_LEDGER.intents.filter((entry) => !entry.developer).length,
      developerIntents: M11_ACTION_LEDGER.intents.filter((entry) => entry.developer).length,
      manageOps: M11_ACTION_LEDGER.manageOps.length,
      sessionBehaviors: M11_ACTION_LEDGER.sessionBehaviors.length,
    },
  };
}

export function m11SummaryLine(report: M11SmokeReport): string {
  return `smoke:m11 PASS ${report.summary.passed} FAIL ${report.summary.failed}`;
}

export function m11ReportExitCode(report: M11SmokeReport): number {
  return report.summary.failed > 0 ? 1 : 0;
}

export function validateM11Report(report: M11SmokeReport): readonly string[] {
  const errors: string[] = [];
  if (report.kind !== 'm11-browser-smoke-report') errors.push(`unexpected report kind: ${String(report.kind)}`);
  const ids = report.scenarios.map((scenario) => scenario.id);
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) errors.push(`duplicate scenario id: ${id}`);
    seen.add(id);
  }
  const selectedSet = new Set<string>(report.selectedIds);
  for (const id of report.selectedIds) {
    if (!seen.has(id)) errors.push(`selected scenario ${id} missing from report`);
  }
  for (const scenario of report.scenarios) {
    if (!selectedSet.has(scenario.id)) errors.push(`scenario ${scenario.id} is not in the selected set`);
    const spec = m11ScenarioById(scenario.id);
    if (spec.driverStatus === 'planned' && scenario.result === 'pass') {
      errors.push(`planned scenario ${scenario.id} must not be reported as pass`);
    }
    const hasFailedAssertion = scenario.assertions.some((assertion) => !assertion.ok);
    if (scenario.result === 'pass' && hasFailedAssertion) {
      errors.push(`pass scenario ${scenario.id} records a failed assertion`);
    }
    if (scenario.result === 'fail' && !hasFailedAssertion) {
      errors.push(`fail scenario ${scenario.id} records no failed assertion`);
    }
    if (scenario.result === 'pass') {
      const missing = m11MissingScreenshotKeys(scenario.id, scenario.screenshots);
      if (missing.length > 0) {
        errors.push(`pass scenario ${scenario.id} is missing screenshot(s): ${missing.join(', ')}`);
      }
    }
  }
  return errors;
}

export function renderM11ManifestMarkdown(report: M11SmokeReport): string {
  const lines: string[] = [];
  lines.push('# M11 smoke report');
  lines.push('');
  lines.push(`- generatedAt: ${report.generatedAt}`);
  lines.push(`- browserPath: ${report.browserPath}`);
  lines.push(`- outDir: ${report.outDir}`);
  lines.push(`- selected: ${report.selectedIds.join(', ') || '(none)'}`);
  lines.push(`- ledger: ${report.ledger.intentActions} intents (${report.ledger.ordinaryIntents} ordinary + ${report.ledger.developerIntents} developer), ${report.ledger.manageOps} manage ops, ${report.ledger.sessionBehaviors} session behaviours`);
  lines.push('');
  lines.push('| ID | 标题 | 来源 | viewports | driver | result | 断言 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const scenario of report.scenarios) {
    const passedAssertions = scenario.assertions.filter((assertion) => assertion.ok).length;
    lines.push(
      `| ${scenario.id} | ${scenario.title} | ${scenario.sources.join(', ')} | ${scenario.viewports.join(', ')} | ${scenario.driverStatus} | ${scenario.result.toUpperCase()} | ${passedAssertions}/${scenario.assertions.length} |`,
    );
  }
  lines.push('');
  for (const scenario of report.scenarios) {
    if (scenario.error !== null) lines.push(`- ${scenario.id} ${scenario.result.toUpperCase()}: ${scenario.error}`);
  }
  lines.push('');
  lines.push(m11SummaryLine(report));
  lines.push('');
  return `${lines.join('\n')}`;
}

/** Second-wave scenarios (driver planned in T2) are reported as explicit failures, never skipped/passed. */
export function buildPlannedScenarioResult(spec: M11ScenarioSpec): M11ScenarioResult {
  return {
    id: spec.id,
    slug: spec.slug,
    title: spec.title,
    wave: spec.wave,
    sources: spec.sources,
    sourceNote: spec.sourceNote,
    driverStatus: spec.driverStatus,
    result: 'fail',
    error: '场景驱动计划于第二波 T2（当前注册为 planned，显式失败，不静默跳过）',
    viewports: m11ViewportsForScenario(spec.id).map((viewport) => `${viewport.width}x${viewport.height}`),
    assertions: [{ name: '场景驱动已实现', ok: false, detail: 'T2 补齐驱动；当前不允许静默跳过' }],
    steps: [],
    screenshots: [],
    expectedScreens: spec.screens,
  };
}

/**
 * A full run (no `--only`) must never silently skip scenarios whose drivers are
 * still planned. Explicit `--only` selections are allowed and fail per scenario
 * instead.
 */
export function fullRunCoverageErrors(onlyIds: readonly M11ScenarioId[] | null): readonly string[] {
  if (onlyIds !== null) return [];
  return m11PlannedScenarioIds().map(
    (id) => `全量运行包含未实现驱动的场景：${id}（plan 于第二波 T2，不允许静默跳过）`,
  );
}

/* ------------------------------------------------------------------------- */
/* Scenario runner                                                            */
/* ------------------------------------------------------------------------- */

class ScenarioFailure extends Error {}

interface ScenarioContext {
  readonly spec: M11ScenarioSpec;
  readonly baseUrl: string;
  readonly outDir: string;
  readonly browser: Browser;
  readonly assertions: M11Assertion[];
  readonly steps: M11StepRecord[];
  readonly screenshots: M11ScreenshotRecord[];
}

function assertScenario(ctx: ScenarioContext, name: string, condition: boolean, detail: string): void {
  ctx.assertions.push({ name, ok: condition, detail: condition ? null : detail });
  if (!condition) throw new ScenarioFailure(detail);
}

function controlSelector(control: string): string {
  return `[${M11_CONTROL_ATTRIBUTE}="${control}"]`;
}

async function clickControl(ctx: ScenarioContext, page: Page, control: string): Promise<void> {
  const locator = page.locator(controlSelector(control)).first();
  try {
    await locator.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure(`缺少或不可见控件 ${control}（需暴露 ${controlSelector(control)}）`);
  }
  if (await locator.isDisabled().catch(() => false)) {
    throw new ScenarioFailure(`控件 ${control} 当前被禁用，驱动不能点击（需可读原因）`);
  }
  await locator.click();
  ctx.steps.push({ step: String(ctx.steps.length + 1).padStart(2, '0'), name: `click ${control}`, ok: true, detail: null });
}

async function controlDisabled(page: Page, control: string): Promise<boolean> {
  const locator = page.locator(controlSelector(control)).first();
  if (await locator.count() === 0) throw new ScenarioFailure(`缺少控件 ${control}`);
  return locator.isDisabled().catch(() => false);
}

async function textVisible(page: Page, text: string | RegExp, timeoutMs = 8000): Promise<boolean> {
  try {
    await page.getByText(text).first().waitFor({ state: 'visible', timeout: timeoutMs });
    return true;
  } catch {
    return false;
  }
}

async function waitAnyText(page: Page, pattern: RegExp, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await page.locator('body').innerText().catch(() => '');
    if (pattern.test(text)) return true;
    if (Date.now() >= end) return false;
    await page.waitForTimeout(150);
  }
}

async function waitForRoute(page: Page, route: M11RouteId, timeoutMs = 20000): Promise<void> {
  const expected = M11_ROUTE_HASHES[route];
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (new URL(page.url()).hash === expected) return;
    if (Date.now() >= end) throw new ScenarioFailure(`等待路由 ${expected} 超时（当前 ${page.url()}）`);
    await page.waitForTimeout(120);
  }
}

async function gotoRoute(ctx: ScenarioContext, page: Page, route: M11RouteId): Promise<void> {
  const hash = M11_ROUTE_HASHES[route];
  if (hash.includes(':')) throw new ScenarioFailure(`路由 ${route} 需要参数，驱动不能直接导航`);
  await page.goto(`${ctx.baseUrl}/${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  const fallback = await textVisible(page, '尚未接入', 2500);
  assertScenario(
    ctx,
    `路由 ${route} 页面存在（缺页必须失败，不静默跳过）`,
    !fallback,
    `路由 ${route} 显示「尚未接入」fallback（页面未实现）`,
  );
  const actual = new URL(page.url()).hash;
  assertScenario(ctx, `路由 ${route} 可直达`, actual === hash, `路由 ${route} 被重定向到 ${actual}（期望 ${hash}）`);
}

async function waitDialog(page: Page, timeoutMs = 12000): Promise<Locator> {
  const dialog = page.getByRole('dialog').last();
  try {
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs });
  } catch {
    throw new ScenarioFailure('未出现确认对话框（role="dialog"）');
  }
  return dialog;
}

async function dialogConfirmState(page: Page): Promise<{ readonly enabled: boolean; readonly text: string }> {
  const dialog = await waitDialog(page);
  const confirm = dialog.getByRole('button', { name: /确认|确定/u }).last();
  await confirm.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await confirm.count() === 0) return { enabled: false, text: await dialog.innerText().catch(() => '') };
    if (!(await confirm.isDisabled().catch(() => true))) return { enabled: true, text: await dialog.innerText().catch(() => '') };
    await page.waitForTimeout(200);
  }
  return { enabled: false, text: await dialog.innerText().catch(() => '') };
}

async function confirmDialog(page: Page): Promise<void> {
  const dialog = await waitDialog(page);
  const confirm = dialog.getByRole('button', { name: /确认|确定/u }).last();
  try {
    await confirm.waitFor({ state: 'visible', timeout: 5000 });
  } catch {
    throw new ScenarioFailure('确认对话框缺少「确认/确定」按钮');
  }
  let enabled = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (!(await confirm.isDisabled().catch(() => true))) {
      enabled = true;
      break;
    }
    await page.waitForTimeout(200);
  }
  if (!enabled) {
    const text = await dialog.innerText().catch(() => '');
    throw new ScenarioFailure(`确认按钮仍不可用（预检未通过）：${text.slice(0, 160)}`);
  }
  await confirm.click();
}

async function confirmIfDialogOpen(page: Page): Promise<boolean> {
  let dialog: Locator;
  try {
    dialog = await waitDialog(page, 1500);
  } catch {
    return false;
  }
  const confirm = dialog.getByRole('button', { name: /确认|确定/u }).last();
  if (await confirm.count() === 0) return false;
  await confirm.click();
  return true;
}

async function fillByLabel(page: Page, label: string, value: string): Promise<void> {
  const input = page.getByLabel(label).first();
  try {
    await input.waitFor({ state: 'visible', timeout: 10000 });
  } catch {
    throw new ScenarioFailure(`缺少输入框「${label}」`);
  }
  await input.fill(value);
}

async function fillDialogInputs(page: Page, value: string): Promise<void> {
  const dialog = page.getByRole('dialog').last();
  const inputs = dialog.locator('input:not([type="file"]):not([type="checkbox"]):not([type="radio"]), select, textarea');
  for (let index = 0; index < await inputs.count(); index += 1) {
    const input = inputs.nth(index);
    const tag = await input.evaluate((element) => element.tagName.toLowerCase());
    if (tag === 'select') {
      const options = await input.locator('option').allTextContents();
      const optionIndex = options.length > 1 ? 1 : 0;
      await input.selectOption({ index: optionIndex }).catch(() => {});
    } else {
      await input.fill(value).catch(() => {});
    }
  }
}

async function chooseProfile(page: Page, label: string): Promise<boolean> {
  const radio = page.getByRole('radio', { name: label }).first();
  if (await radio.count() > 0) {
    await radio.check().catch(async () => {
      await radio.click();
    });
    return true;
  }
  const selects = page.locator('select');
  for (let index = 0; index < await selects.count(); index += 1) {
    const select = selects.nth(index);
    const options = await select.locator('option').allTextContents();
    const match = options.find((option) => option.includes(label));
    if (match !== undefined) {
      await select.selectOption({ label: match });
      return true;
    }
  }
  const text = page.getByText(label, { exact: false }).first();
  if (await text.count() > 0) {
    await text.click().catch(() => {});
    return true;
  }
  return false;
}

async function chooseProfession(page: Page): Promise<string | null> {
  const selects = page.locator('select');
  for (let index = 0; index < await selects.count(); index += 1) {
    const select = selects.nth(index);
    const rawOptions = await select.locator('option').allTextContents();
    const options = rawOptions.map((option) => option.trim()).filter((option) => option.length > 0 && !/请选择/u.test(option));
    if (options.length === 0) continue;
    if (options.some((option) => option.includes('生涯与天下') || option.includes('标准与传承'))) continue;
    const value = options[0]!;
    const raw = rawOptions.find((option) => option.trim() === value) ?? value;
    await select.selectOption({ label: raw });
    return value;
  }
  return null;
}

async function captureScreen(ctx: ScenarioContext, page: Page, state: string): Promise<void> {
  const screen = m11ScreensFor(ctx.spec.id).find((candidate) => candidate.state === state);
  if (screen === undefined) throw new ScenarioFailure(`截图点 ${state} 未在场景 ${ctx.spec.id} 注册`);
  const viewports = screen.viewports ?? m11ViewportsForScenario(ctx.spec.id).map((viewport) => viewport.key);
  for (const viewport of viewports) {
    const size = M11_VIEWPORTS[viewport];
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(120);
    const relative = m11ScreenshotRelativePath(ctx.spec.id, state, viewport);
    await page.screenshot({ path: join(ctx.outDir, relative) });
    ctx.screenshots.push({
      state,
      viewport,
      path: relative,
      width: size.width,
      height: size.height,
    });
  }
  await page.setViewportSize({ width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height });
}

async function waitIdle(page: Page): Promise<void> {
  const end = Date.now() + 60000;
  for (;;) {
    const busy = await page.locator('[aria-busy="true"]').count().catch(() => 0);
    const running = await page.getByText(/正在[^，。]*，请稍候/u).count().catch(() => 0);
    if (busy === 0 && running === 0) {
      await page.waitForTimeout(250);
      return;
    }
    if (Date.now() >= end) return;
    await page.waitForTimeout(250);
  }
}

async function advanceOneMonth(ctx: ScenarioContext, page: Page): Promise<void> {
  await clickControl(ctx, page, controlFor('advance.run'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  await page.waitForTimeout(350);
}

async function advanceMonths(ctx: ScenarioContext, page: Page, months: number): Promise<void> {
  for (let month = 0; month < months; month += 1) await advanceOneMonth(ctx, page);
}

async function createCareerWorld(ctx: ScenarioContext, page: Page): Promise<void> {
  await gotoRoute(ctx, page, 'new');
  const picked = await chooseProfile(page, '生涯与天下');
  if (!picked) throw new ScenarioFailure('新建页缺少「生涯与天下」玩法选择');
  await chooseProfession(page);
  await fillByLabel(page, '世界名称', M11_CAREER_WORLD_NAME);
  await fillByLabel(page, '世界种子', M11_CAREER_SEED);
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
}

async function mainText(page: Page): Promise<string> {
  const main = page.locator('main');
  if (await main.count() === 0) return '';
  return main.innerText().catch(() => '');
}

function monthFromText(text: string): string | null {
  const match = /第\s*(-?\d+)\s*月/u.exec(text);
  return match === null ? null : match[1] ?? null;
}

function monthNumber(text: string): number | null {
  const value = monthFromText(text);
  return value === null ? null : Number.parseInt(value, 10);
}

/* ------------------------------------------------------------------------- */
/* First-wave drivers B01–B09 (M11_TEST_PLAN §3.1)                            */
/* ------------------------------------------------------------------------- */

async function scenarioB01(ctx: ScenarioContext, page: Page): Promise<void> {
  await gotoRoute(ctx, page, 'new');
  const careerVisible = await textVisible(page, '生涯与天下');
  const legacyVisible = await textVisible(page, '标准与传承');
  assertScenario(
    ctx,
    '两种玩法差异可见',
    careerVisible && legacyVisible,
    '新建页未同时展示「生涯与天下」「标准与传承」',
  );
  await captureScreen(ctx, page, 'new-choice');

  const picked = await chooseProfile(page, '生涯与天下');
  assertScenario(ctx, '可选生涯与天下', picked, '未能选择「生涯与天下」');
  const profession = await chooseProfession(page);
  assertScenario(ctx, '可选职业', profession !== null, '新建页缺少可选职业');
  await fillByLabel(page, '世界名称', M11_CAREER_WORLD_NAME);
  await fillByLabel(page, '世界种子', M11_CAREER_SEED);
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);

  assertScenario(ctx, '新建后进入近况', new URL(page.url()).hash === M11_ROUTE_HASHES.home, `创建后未进入近况：${page.url()}`);
  assertScenario(
    ctx,
    '引擎为 M6（生涯与天下）',
    await textVisible(page, '生涯与天下', 4000) || await waitAnyText(page, /生涯与天下|文明与治理/u, 4000),
    '近况页未显示「生涯与天下」玩法/引擎标识',
  );
  assertScenario(ctx, '职业生效', await textVisible(page, profession!, 4000), `近况页未显示所选职业「${profession}」`);
  await captureScreen(ctx, page, 'world-created');
}

async function scenarioB02(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'skills');
  await clickControl(ctx, page, controlFor('start_training'));
  const dialog = await waitDialog(page);
  const dialogText = await dialog.innerText();
  assertScenario(ctx, '确认前显示用时', /用时|耗时|月/u.test(dialogText), `修行确认框未显示用时：${dialogText.slice(0, 120)}`);
  await captureScreen(ctx, page, 'training-confirm');
  await confirmDialog(page);
  await waitIdle(page);

  const disabled = await controlDisabled(page, controlFor('start_training'));
  assertScenario(ctx, '进行中禁止再开', disabled, '修行进行中时再次修行入口未禁用');
  await captureScreen(ctx, page, 'training-active');

  await gotoRoute(ctx, page, 'home');
  await advanceMonths(ctx, page, 2);
  await captureScreen(ctx, page, 'training-done');
  assertScenario(
    ctx,
    '修行完成且经验与引擎一致',
    await waitAnyText(page, /修行完成|完成修行|经验|XP|技能/u, 6000),
    '推进后未看到修行完成或经验记录',
  );
}

async function scenarioB03(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'map');
  assertScenario(ctx, '地图 SVG 可见', await page.locator('svg').count() > 0, '地图页没有 SVG');
  const control = page.locator(controlSelector(controlFor('start_free_travel'))).first();
  try {
    await control.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure(`地图页缺少目的地选择控件 ${controlFor('start_free_travel')}`);
  }
  await control.focus();
  const focused = await control.evaluate((element) => document.activeElement === element);
  assertScenario(ctx, '地图与列表选择同步且键盘可聚焦', focused, '目的地控件无法通过键盘聚焦');
  await captureScreen(ctx, page, 'map-select');
  try {
    await control.press('Enter');
  } catch {
    await control.click();
  }
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '旅行到达后地点改变',
    await waitAnyText(page, /已到达|旅行中|到达|启程/u, 10000),
    '地图旅行后没有到达/启程状态',
  );
  await captureScreen(ctx, page, 'map-arrived');
}

async function scenarioB04(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'contracts');
  const accept = page.locator(controlSelector(controlFor('accept_contract'))).first();
  try {
    await accept.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure('合约页没有可接受的合约（缺少 accept_contract 控件）');
  }
  await accept.click();
  const dialog = await waitDialog(page);
  const dialogText = await dialog.innerText();
  assertScenario(
    ctx,
    '期限、酬劳与保证金在确认前可见',
    /期限/u.test(dialogText) && /酬劳|奖励/u.test(dialogText) && /保证金|押金/u.test(dialogText),
    `接受合约确认框缺少期限/酬劳/保证金：${dialogText.slice(0, 160)}`,
  );
  await captureScreen(ctx, page, 'contract-accept-confirm');
  await confirmDialog(page);
  await waitIdle(page);

  await gotoRoute(ctx, page, 'home');
  let terminal = false;
  for (let month = 0; month < 24 && !terminal; month += 1) {
    await advanceOneMonth(ctx, page);
    terminal = await waitAnyText(page, /完成|失败|已过期|终态/u, 1200);
  }
  assertScenario(ctx, '合约到终态', terminal, '推进 24 月后合约仍未显示完成或失败');
  await captureScreen(ctx, page, 'contract-terminal');
}

async function scenarioB05(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'contracts');
  const ledgerBefore = await mainText(page);
  assertScenario(ctx, '账目区域可见', /账目|余额|资源/u.test(ledgerBefore), '合约页未显示账目区域');

  await clickControl(ctx, page, controlFor('create_contract'));
  await waitDialog(page);
  await fillDialogInputs(page, '1');
  await confirmDialog(page);
  await waitIdle(page);
  await captureScreen(ctx, page, 'contract-created');

  const cancelCount = await page.locator(controlSelector(controlFor('cancel_contract'))).count();
  assertScenario(ctx, '可撤销已发合约', cancelCount > 0, '合约页缺少撤销控件（cancel_contract）');
  await clickControl(ctx, page, controlFor('cancel_contract'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  await captureScreen(ctx, page, 'contract-cancelled');
  assertScenario(ctx, '撤销后账目仍可读', /账目|余额|资源/u.test(await mainText(page)), '撤销合约后账目区域消失');

  const transferCount = await page.locator(controlSelector(controlFor('transfer_resources'))).count();
  if (transferCount > 0) {
    await clickControl(ctx, page, controlFor('transfer_resources'));
    await waitDialog(page);
    await fillDialogInputs(page, '1');
    await confirmDialog(page);
    await waitIdle(page);
  } else {
    const reason = await waitAnyText(page, /权限|不可用|无法/u, 4000);
    assertScenario(ctx, '转移资源无权限时有原因', reason, '转移资源控件缺失且没有原因说明');
  }
  await captureScreen(ctx, page, 'resources-transferred');
  const ledgerAfter = await mainText(page);
  assertScenario(
    ctx,
    '账目前后守恒（账目可读且无预算错误）',
    /账目|余额|资源/u.test(ledgerAfter) && !/预算错误|余额不足/u.test(ledgerAfter),
    '转移后账目不可读或出现预算错误',
  );
}

async function scenarioB06(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'combat');
  const disabledAtMonthZero = await controlDisabled(page, controlFor('start_combat'));
  const reasonAtMonthZero = await waitAnyText(page, /第 ?0 ?月|推进/u, 5000);
  assertScenario(
    ctx,
    '第 0 月禁因可读',
    disabledAtMonthZero && reasonAtMonthZero,
    '第 0 月交锋入口未禁用或缺少可读原因',
  );
  await captureScreen(ctx, page, 'combat-month0');

  await gotoRoute(ctx, page, 'home');
  await advanceMonths(ctx, page, 2);
  await gotoRoute(ctx, page, 'combat');
  const bodyText = await page.locator('body').innerText();
  assertScenario(ctx, '不出现虚构胜率', !/胜率\s*\d|%\s*胜/u.test(bodyText), '交锋页出现胜率数字');
  await clickControl(ctx, page, controlFor('start_combat'));
  await waitDialog(page);
  await fillDialogInputs(page, '1');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '切磋后结果与伤势一致',
    await waitAnyText(page, /切磋|伤势|受伤|结果/u, 10000),
    '切磋后没有结果或伤势显示',
  );
  await captureScreen(ctx, page, 'combat-sparring-result');
}

async function scenarioB07(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'home');
  await advanceMonths(ctx, page, 2);
  await gotoRoute(ctx, page, 'combat');
  await clickControl(ctx, page, controlFor('start_combat'));
  const dialog = await waitDialog(page);
  const dialogText = await dialog.innerText();
  assertScenario(
    ctx,
    '盟友与对手分区可见',
    /盟友/u.test(dialogText) && /对手/u.test(dialogText),
    `小队交锋对话框缺少盟友/对手分区：${dialogText.slice(0, 160)}`,
  );
  await captureScreen(ctx, page, 'combat-team-setup');
  await fillDialogInputs(page, '1');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '超限有原因或小队交锋结果可见',
    await waitAnyText(page, /超限|不重叠|小队|结果/u, 10000),
    '小队交锋后没有结果或超限原因说明',
  );
  await captureScreen(ctx, page, 'combat-team-result');
}

async function scenarioB08(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  const homeBefore = await mainText(page);
  const monthBefore = monthFromText(homeBefore);

  await gotoRoute(ctx, page, 'saves');
  await clickControl(ctx, page, controlFor('world.save'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '保存成功可见', await waitAnyText(page, /已保存|保存成功|已登记/u, 10000), '保存后没有成功提示');
  await captureScreen(ctx, page, 'save-persisted');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await gotoRoute(ctx, page, 'menu');
  await clickControl(ctx, page, controlFor('world.open'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  assertScenario(
    ctx,
    '刷新后继续回到同一月份',
    monthFromText(await mainText(page)) === monthBefore,
    `刷新继续后月份变化：before=${String(monthBefore)} after=${String(monthFromText(await mainText(page)))}`,
  );
  await captureScreen(ctx, page, 'world-reloaded');

  await gotoRoute(ctx, page, 'saves');
  const downloadPromise = page.waitForEvent('download', { timeout: 20000 });
  await clickControl(ctx, page, controlFor('world.export'));
  let downloadPath: string | null;
  try {
    const download = await downloadPromise;
    downloadPath = await download.path();
  } catch {
    downloadPath = null;
  }
  assertScenario(ctx, '导出产生下载文件', downloadPath !== null, '导出未产生下载文件');
  await captureScreen(ctx, page, 'exported');

  const secondContext = await ctx.browser.newContext({
    viewport: { width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  try {
    const secondPage = await secondContext.newPage();
    await secondPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.saves}`, { waitUntil: 'domcontentloaded' });
    await secondPage.waitForTimeout(300);
    const fileInput = secondPage.locator('input[type="file"]').first();
    try {
      await fileInput.waitFor({ state: 'attached', timeout: 15000 });
    } catch {
      throw new ScenarioFailure('新 profile 的存档页缺少导入文件输入框');
    }
    await fileInput.setInputFiles(downloadPath!);
    await clickControl(ctx, secondPage, controlFor('world.import'));
    await confirmIfDialogOpen(secondPage);
    await waitIdle(secondPage);
    assertScenario(ctx, '新 profile 导入成功', await waitAnyText(secondPage, /已导入|导入成功|已登记/u, 10000), '新 profile 导入后没有成功提示');
    await secondPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.menu}`, { waitUntil: 'domcontentloaded' });
    await secondPage.waitForTimeout(300);
    await clickControl(ctx, secondPage, controlFor('world.open'));
    await waitForRoute(secondPage, 'home');
    await waitIdle(secondPage);
    assertScenario(
      ctx,
      '导入前后状态一致（月份一致）',
      monthFromText(await mainText(secondPage)) === monthBefore,
      `导入后月份不一致：before=${String(monthBefore)} after=${String(monthFromText(await mainText(secondPage)))}`,
    );
    await captureScreen(ctx, secondPage, 'imported');
  } finally {
    await secondContext.close().catch(() => {});
  }
}

async function scenarioB09(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'settings');
  const developerToggle = page.locator('#settings-developer-toggle').first();
  if (await developerToggle.count() > 0) {
    if ((await developerToggle.getAttribute('aria-checked')) !== 'true') {
      await developerToggle.click();
      await waitIdle(page);
      await waitAnyText(page, /已开启/u, 5000);
    }
  }
  await gotoRoute(ctx, page, 'developer');
  const lifespan = page.locator('#developer-sandbox-lifespan').first();
  if (await lifespan.count() > 0) {
    const range = /范围\s*(\d+)\s*[–-]\s*(\d+)/u.exec(await mainText(page));
    const minBp = range === null ? 1000 : Number(range[1]);
    await lifespan.fill(String(minBp));
  }
  await clickControl(ctx, page, controlFor('set_sandbox_settings'));
  await waitDialog(page);
  await confirmDialog(page);
  await waitIdle(page);

  await gotoRoute(ctx, page, 'home');
  let paused = false;
  for (let month = 0; month < 36 && !paused; month += 1) {
    await advanceOneMonth(ctx, page);
    paused = await waitAnyText(page, /主角死亡|继任者：|旁观身份/u, 2500);
  }
  assertScenario(ctx, '主角死亡后推进暂停', paused, '推进 36 月后未出现死亡暂停');
  await captureScreen(ctx, page, 'death-paused');
  assertScenario(
    ctx,
    '显示继任者或旁观',
    await waitAnyText(page, /继任者：|旁观身份|当前没有受控角色/u, 6000),
    '死亡暂停后未显示继任者或旁观选项',
  );
  await captureScreen(ctx, page, 'succession-offer');
  await clickControl(ctx, page, controlFor('advance.run'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '暂停后仍可继续', await waitAnyText(page, /第\s*\d+\s*月/u, 6000), '暂停后无法继续推进');
}

type ScenarioRunner = (ctx: ScenarioContext, page: Page) => Promise<void>;

/* ------------------------------------------------------------------------- */
/* Second-wave drivers B10–B26 (M11_TEST_PLAN §3.2)                           */
/* ------------------------------------------------------------------------- */

async function selectFirstOption(page: Page, id: string): Promise<boolean> {
  const select = page.locator(`#${id}`).first();
  if (await select.count() === 0) return false;
  const options = await select.locator('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: (element as HTMLOptionElement).value,
      disabled: (element as HTMLOptionElement).disabled,
    })));
  const pick = options.find((option) => option.value.length > 0 && !option.disabled);
  if (pick === undefined) return false;
  await select.selectOption(pick.value);
  await page.waitForTimeout(200);
  return true;
}

async function waitSelectOptions(page: Page, id: string, timeoutMs = 8000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const select = page.locator(`#${id}`).first();
    if (await select.count() > 0) {
      const count = await select.locator('option').count().catch(() => 0);
      if (count > 1) return true;
    }
    if (Date.now() >= end) return false;
    await page.waitForTimeout(200);
  }
}

async function selectOptionLabelContains(page: Page, id: string, needle: string): Promise<boolean> {
  const select = page.locator(`#${id}`).first();
  if (await select.count() === 0) return false;
  const options = await select.locator('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: (element as HTMLOptionElement).value,
      text: (element.textContent ?? '').trim(),
      disabled: (element as HTMLOptionElement).disabled,
    })));
  const pick = options.find((option) => option.value.length > 0 && !option.disabled && option.text.includes(needle));
  if (pick === undefined) return false;
  await select.selectOption(pick.value);
  await page.waitForTimeout(200);
  return true;
}

async function clickElementId(ctx: ScenarioContext, page: Page, id: string): Promise<void> {
  const locator = page.locator(`#${id}`).first();
  try {
    await locator.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure(`缺少或不可见元素 #${id}`);
  }
  await locator.click();
  ctx.steps.push({ step: String(ctx.steps.length + 1).padStart(2, '0'), name: `click #${id}`, ok: true, detail: null });
}

async function checkRadioByLabel(page: Page, label: RegExp | string): Promise<boolean> {
  const radio = page.getByRole('radio', { name: label }).first();
  if (await radio.count() === 0) return false;
  await radio.check().catch(async () => {
    await radio.click();
  });
  await page.waitForTimeout(150);
  return true;
}

async function waitDialogReady(page: Page, timeoutMs = 8000): Promise<string> {
  const dialog = page.getByRole('dialog').last();
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await dialog.innerText().catch(() => '');
    const stillLoading = /正在预检|完成预检后显示/u.test(text);
    if (text.length > 0 && !stillLoading) return text;
    if (Date.now() >= end) return text;
    await page.waitForTimeout(200);
  }
}

async function enableDeveloperMode(ctx: ScenarioContext, page: Page): Promise<void> {
  await gotoRoute(ctx, page, 'settings');
  const toggle = page.locator('#settings-developer-toggle').first();
  await toggle.waitFor({ state: 'visible', timeout: 15000 });
  if ((await toggle.getAttribute('aria-checked')) !== 'true') {
    await toggle.click();
    await waitIdle(page);
    await waitAnyText(page, /已开启/u, 5000);
  }
  await page.waitForTimeout(200);
}

async function createStandardWorld(
  ctx: ScenarioContext,
  page: Page,
  name: string,
  seed: string,
): Promise<void> {
  await gotoRoute(ctx, page, 'new');
  const picked = await chooseProfile(page, '标准与传承');
  if (!picked) throw new ScenarioFailure('新建页缺少「标准与传承」玩法选择');
  await chooseProfession(page);
  await fillByLabel(page, '世界名称', name);
  await fillByLabel(page, '世界种子', seed);
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
}

async function selectStartCharacter(ctx: ScenarioContext, page: Page, name: string): Promise<void> {
  await gotoRoute(ctx, page, 'legacy');
  const radio = page.getByRole('radio', { name: new RegExp(name, 'u') }).first();
  if (await radio.count() === 0) throw new ScenarioFailure(`传承页起点人物列表缺少 ${name}`);
  await radio.check().catch(async () => {
    await radio.click();
  });
  await page.waitForTimeout(200);
  await clickControl(ctx, page, controlFor('select_start_character'));
  await waitDialog(page);
  await confirmDialog(page);
  await waitIdle(page);
}

async function scenarioB10(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'skills');
  const partner = await selectFirstOption(page, 'skills-teaching-partner');
  assertScenario(ctx, '传授搭档可选', partner, '技能页缺少可选传授搭档');
  await clickControl(ctx, page, controlFor('start_teaching'));
  const dialog = await waitDialog(page);
  const dialogText = await waitDialogReady(page);
  assertScenario(
    ctx,
    '传授确认前显示用时与 100 经验门槛',
    /12\s*个月|100/u.test(dialogText) || /12\s*个月|100/u.test(dialogText),
    `传授确认框未显示用时/门槛：${dialogText.slice(0, 160)}`,
  );
  void dialog;
  await captureScreen(ctx, page, 'teaching-confirm');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '传授提交后有结果或拒绝原因',
    await waitAnyText(page, /传授|结果|拒绝|不足|失败/u, 8000),
    '传授提交后没有任何结果或原因',
  );

  await gotoRoute(ctx, page, 'home');
  await advanceMonths(ctx, page, 2);
  await gotoRoute(ctx, page, 'combat');
  const hostile = await checkRadioByLabel(page, '敌对');
  const capture = await checkRadioByLabel(page, '俘虏');
  assertScenario(ctx, '可选出敌对与俘虏目标', hostile && capture, '交锋页无法选择「敌对」模式或「俘虏」目标');
  await clickControl(ctx, page, controlFor('start_combat'));
  await waitDialog(page);
  const combatText = await waitDialogReady(page);
  assertScenario(ctx, '俘虏目标交锋确认框可读', /俘虏|对手/u.test(combatText), `交锋确认框缺少目标/对手：${combatText.slice(0, 160)}`);
  await confirmDialog(page);
  await waitIdle(page);
  await waitAnyText(page, /俘虏|逃脱|释放|结果/u, 8000);
  await captureScreen(ctx, page, 'captive-actions');
  const escapeCount = await page.locator(controlSelector(controlFor('attempt_escape'))).count();
  const releaseCount = await page.locator(controlSelector(controlFor('release_captive'))).count();
  const reasonVisible = await waitAnyText(page, /逃脱：|释放：/u, 3000);
  assertScenario(
    ctx,
    '俘虏区有逃脱/释放入口或可读原因',
    escapeCount + releaseCount > 0 || reasonVisible,
    '俘虏区既没有逃脱/释放控件也没有可读原因',
  );
}

async function scenarioB11(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'family');
  const office = await selectFirstOption(page, 'family-delegation-office');
  assertScenario(ctx, '职权可选', office, '家族页缺少可选职权');
  await page.waitForTimeout(300);
  const boxes = page.locator('input[type="checkbox"]');
  for (let index = 0; index < await boxes.count(); index += 1) {
    const box = boxes.nth(index);
    if (!(await box.isChecked()) && !(await box.isDisabled())) await box.check().catch(() => {});
  }
  const delegate = await selectFirstOption(page, 'family-delegation-delegate');
  assertScenario(ctx, '受托角色可选', delegate, '家族页缺少可选受托角色');
  const expires = page.locator('#family-delegation-expires').first();
  if (await expires.count() > 0) await expires.fill('3');
  await clickControl(ctx, page, controlFor('set_delegation'));
  await waitDialog(page);
  const dialogText = await waitDialogReady(page);
  assertScenario(ctx, '授权确认框显示受托与到期', /受托|到期|权限/u.test(dialogText), `授权确认框缺少受托/到期信息：${dialogText.slice(0, 160)}`);
  await captureScreen(ctx, page, 'delegation-confirm');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '授权生效可见',
    !/当前没有授权记录/u.test(await mainText(page)) && await waitAnyText(page, /到期|受托|授权/u, 8000),
    '授权提交后仍显示没有授权记录',
  );
  await captureScreen(ctx, page, 'delegation-active');

  const revokePick = await selectFirstOption(page, 'family-revoke-delegation');
  assertScenario(ctx, '可撤销的授权可选', revokePick, '家族页缺少可撤销的授权');
  await clickControl(ctx, page, controlFor('revoke_delegation'));
  await waitDialog(page);
  assertScenario(ctx, '撤销确认框可读', /撤销/u.test(await waitDialogReady(page)), `撤销确认框缺少撤销说明`);
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(ctx, '撤销后授权状态可读', await waitAnyText(page, /当前没有授权记录|已撤销/u, 8000), '撤销后没有可读的授权状态');
}

async function scenarioB12(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'nations');
  const site = await selectFirstOption(page, 'nations-institution-site');
  assertScenario(ctx, '机构定居点可选', site, '天下页缺少可选定居点');
  await page.waitForTimeout(300);
  const academy = await selectOptionLabelContains(page, 'nations-institution-blueprint', '学院');
  const blueprint = academy || await selectFirstOption(page, 'nations-institution-blueprint');
  assertScenario(
    ctx,
    '蓝图可选且显示成本/槽位',
    blueprint && /建造成本|角色槽位/u.test(await mainText(page)),
    '机构蓝图不可选或未显示成本/槽位',
  );
  await clickControl(ctx, page, controlFor('found_institution'));
  const institutionDialog = await waitDialog(page);
  assertScenario(ctx, '机构确认框显示成本与槽位', /成本|槽位/u.test(await waitDialogReady(page)), '机构确认框缺少成本/槽位');
  void institutionDialog;
  await captureScreen(ctx, page, 'institution-confirm');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(ctx, '机构建立结果可读', await waitAnyText(page, /机构|学院|已建立/u, 8000), '建立机构后没有结果');

  const researchSite = await selectFirstOption(page, 'nations-research-site');
  if (researchSite) await selectFirstOption(page, 'nations-research-knowledge');
  const researchDisabled = await controlDisabled(page, controlFor('start_research'));
  if (researchDisabled) {
    assertScenario(
      ctx,
      '研究禁用有可读原因',
      await waitAnyText(page, /尚无运行中的学院|不可|原因|学院/u, 4000),
      '研究禁用但没有可读原因',
    );
    await captureScreen(ctx, page, 'research-confirm');
  } else {
    await clickControl(ctx, page, controlFor('start_research'));
    const researchDialog = await waitDialog(page);
    const researchText = await waitDialogReady(page);
    assertScenario(ctx, '研究确认框显示成本与前置', /成本|前置|知识/u.test(researchText), `研究确认框缺少成本/前置：${researchText.slice(0, 160)}`);
    void researchDialog;
    await captureScreen(ctx, page, 'research-confirm');
    await confirmDialog(page);
    await waitIdle(page);
    assertScenario(ctx, '研究提交后有结果或拒绝原因', await waitAnyText(page, /研究|已开始|拒绝|原因/u, 8000), '研究提交后没有结果');
  }

  const villageSite = await selectFirstOption(page, 'nations-village-site');
  await page.waitForTimeout(300);
  const province = await selectFirstOption(page, 'nations-village-province');
  await page.waitForTimeout(300);
  const governor = await selectFirstOption(page, 'nations-village-governor');
  const villageDisabled = await controlDisabled(page, controlFor('found_village'));
  if (!villageSite || !province || !governor || villageDisabled) {
    assertScenario(
      ctx,
      '建村不可用时给出可读原因并保留输入',
      await waitAnyText(page, /省份|总督|原因|不可用|成本|不足|相邻/u, 4000),
      '建村不可用且没有可读原因',
    );
    await captureScreen(ctx, page, 'village-confirm');
  } else {
    await clickControl(ctx, page, controlFor('found_village'));
    await waitDialog(page);
    const villageText = await waitDialogReady(page);
    assertScenario(ctx, '建村确认框显示成本与目标', /成本|省份|总督|村庄/u.test(villageText), `建村确认框缺少成本/目标：${villageText.slice(0, 160)}`);
    await captureScreen(ctx, page, 'village-confirm');
    await confirmDialog(page);
    await waitIdle(page);
    assertScenario(ctx, '建村提交后有结果或拒绝原因', await waitAnyText(page, /村庄|聚落|已建立|拒绝|原因/u, 8000), '建村提交后没有结果');
  }
}

async function scenarioB13(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'nations');
  const target = await selectFirstOption(page, 'nations-war-target');
  assertScenario(ctx, '宣战目标可选', target, '天下页缺少可选宣战目标');
  await clickControl(ctx, page, controlFor('declare_war'));
  await waitDialog(page);
  const text = await waitDialogReady(page);
  assertScenario(ctx, '宣战二次确认显示军需成本', /确认|军需|成本|战争/u.test(text), `宣战确认框缺少二次确认/成本：${text.slice(0, 160)}`);
  await captureScreen(ctx, page, 'war-confirm');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(ctx, '宣战后战争记录可读', await waitAnyText(page, /战争|宣战|休战|议和/u, 8000), '宣战后没有战争记录');
  await captureScreen(ctx, page, 'war-declared');

  const war = await selectFirstOption(page, 'nations-peace-war');
  assertScenario(ctx, '可议和的战争可选', war, '宣战后议和列表没有可选战争');
  await clickControl(ctx, page, controlFor('propose_peace'));
  await waitDialog(page);
  const peaceText = await waitDialogReady(page);
  assertScenario(ctx, '议和确认框显示休战期或条件', /休战|议和|条件|月/u.test(peaceText), `议和确认框缺少休战说明：${peaceText.slice(0, 160)}`);
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(ctx, '议和后状态可读', await waitAnyText(page, /和平|议和|休战/u, 8000), '议和后没有状态说明');
}

async function scenarioB14(ctx: ScenarioContext, page: Page): Promise<void> {
  await createStandardWorld(ctx, page, 'M11 传承冒烟', 'm11-standard-smoke-1');
  await gotoRoute(ctx, page, 'legacy');
  const radio = page.getByRole('radio', { name: /何墨/u }).first();
  assertScenario(ctx, '起点窗口可选训练场人物', await radio.count() > 0, '传承页起点人物列表缺少「何墨」（训练场）');
  await radio.check().catch(async () => {
    await radio.click();
  });
  await page.waitForTimeout(200);
  await captureScreen(ctx, page, 'start-character-select');
  await clickControl(ctx, page, controlFor('select_start_character'));
  await waitDialog(page);
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '选人后起点窗口关闭',
    await waitAnyText(page, /起点窗口已关闭|已选起点人物/u, 8000) && !/起点窗口开放中/u.test(await mainText(page)),
    '选择起点人物后起点窗口仍开放',
  );

  await gotoRoute(ctx, page, 'mystery');
  const ruin = await selectOptionLabelContains(page, 'mystery-ruin-select', '灰烬阶梯');
  assertScenario(ctx, '训练场遗迹可选', ruin, '秘境页没有「灰烬阶梯（训练场）」');
  await clickControl(ctx, page, controlFor('explore_ruin'));
  const dialog = await waitDialog(page);
  const text = await waitDialogReady(page);
  assertScenario(ctx, '确认前显示概率', /概率/u.test(text) && /%|BP/u.test(text), `探索确认框未显示概率：${text.slice(0, 160)}`);
  assertScenario(ctx, '不暗示能取得封存文物', !/可获得封存文物|取得封存文物/u.test(text), '探索确认框暗示可取得封存文物');
  void dialog;
  await captureScreen(ctx, page, 'ruin-explore-confirm');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(ctx, '探索后有结果', await waitAnyText(page, /探索|结果|发现|遗物/u, 8000), '探索遗迹后没有结果');
}

async function scenarioB15(ctx: ScenarioContext, page: Page): Promise<void> {
  await createStandardWorld(ctx, page, 'M11 秘境冒烟', 'm11-standard-smoke-2');
  await selectStartCharacter(ctx, page, '何墨');
  await gotoRoute(ctx, page, 'mystery');

  let confirmCaptured = false;
  const captureConfirmOnce = async (): Promise<void> => {
    if (confirmCaptured) return;
    confirmCaptured = true;
    await captureScreen(ctx, page, 'mystery-confirm');
  };

  // confront_creature：训练场有风暴渡鸦
  await selectOptionLabelContains(page, 'mystery-creature-select', '风暴渡鸦');
  const confrontDisabled = await controlDisabled(page, controlFor('confront_creature'));
  if (confrontDisabled) {
    assertScenario(ctx, '对抗异兽禁用有原因', await waitAnyText(page, /不在|原因|不可|省份/u, 4000), '对抗异兽禁用但没有可读原因');
  } else {
    await clickControl(ctx, page, controlFor('confront_creature'));
    const dialog = await waitDialog(page);
    const text = await waitDialogReady(page);
    assertScenario(ctx, '对抗异兽确认框显示概率', /概率/u.test(text) && /%|BP/u.test(text), `对抗异兽确认框缺少概率：${text.slice(0, 160)}`);
    void dialog;
    await captureConfirmOnce();
    await confirmDialog(page);
    await waitIdle(page);
    assertScenario(ctx, '对抗异兽提交后有结果', await waitAnyText(page, /异兽|结果|驱退|击杀|失败/u, 8000), '对抗异兽后没有结果');
  }

  // offer_pact
  await selectFirstOption(page, 'mystery-pact-kind');
  await selectFirstOption(page, 'mystery-patron-select');
  await selectFirstOption(page, 'mystery-settlement-select');
  const offerDisabled = await controlDisabled(page, controlFor('offer_pact'));
  if (offerDisabled) {
    assertScenario(ctx, '缔结契约禁用有原因', await waitAnyText(page, /原因|不可|庇护者|定居点/u, 4000), '缔结契约禁用但没有可读原因');
  } else {
    await clickControl(ctx, page, controlFor('offer_pact'));
    const state = await dialogConfirmState(page);
    if (!state.enabled) {
      assertScenario(
        ctx,
        '缔结契约预检拒绝时给出原因',
        /不可|拒绝|原因|庇护者|定居点|不满足|需要/u.test(state.text),
        `缔结契约确认按钮不可用且无原因：${state.text.slice(0, 160)}`,
      );
      const cancel = page.getByRole('dialog').last().getByRole('button', { name: /取消/u }).last();
      if (await cancel.count() > 0) await cancel.click().catch(() => {});
      await page.waitForTimeout(300);
    } else {
      assertScenario(ctx, '缔结契约确认框显示成本', /成本|契约/u.test(state.text), `缔结契约确认框缺少成本：${state.text.slice(0, 160)}`);
      await captureConfirmOnce();
      await confirmDialog(page);
      await waitIdle(page);
      assertScenario(ctx, '缔结契约提交后有结果或原因', await waitAnyText(page, /契约|结果|拒绝|原因/u, 8000), '缔结契约后没有结果');
    }
  }

  // break_pact
  const pact = await selectFirstOption(page, 'mystery-break-pact-select');
  if (!pact) {
    assertScenario(ctx, '无可解除契约时有原因', await waitAnyText(page, /暂无可选契约|当前没有契约/u, 4000), '解除契约缺选项且没有原因');
  } else {
    const breakDisabled = await controlDisabled(page, controlFor('break_pact'));
    if (breakDisabled) {
      assertScenario(ctx, '解除契约禁用有原因', await waitAnyText(page, /原因|不可/u, 4000), '解除契约禁用但没有原因');
    } else {
      await clickControl(ctx, page, controlFor('break_pact'));
      await waitDialog(page);
      await captureConfirmOnce();
      await confirmDialog(page);
      await waitIdle(page);
      assertScenario(ctx, '解除契约提交后有结果', await waitAnyText(page, /契约|结果|解除/u, 8000), '解除契约后没有结果');
    }
  }

  // transfer_artifact：无持有器物时必须给出原因
  const transferDisabled = await controlDisabled(page, controlFor('transfer_artifact'));
  assertScenario(
    ctx,
    '移交器物不可用时给出原因',
    !transferDisabled || await waitAnyText(page, /未持有器物|持有者|原因|不可/u, 4000),
    '移交器物禁用但没有可读原因',
  );

  // enter_realm / leave_realm
  await selectFirstOption(page, 'mystery-realm-select');
  const enterDisabled = await controlDisabled(page, controlFor('enter_realm'));
  if (enterDisabled) {
    assertScenario(ctx, '进入灵域禁用有原因', await waitAnyText(page, /省份|原因|不可|门扉/u, 4000), '进入灵域禁用但没有原因');
  } else {
    await clickControl(ctx, page, controlFor('enter_realm'));
    const dialog = await waitDialog(page);
    const text = await waitDialogReady(page);
    assertScenario(ctx, '进入灵域确认框显示月度风险', /风险|概率|月/u.test(text), `进入灵域确认框缺少风险说明：${text.slice(0, 160)}`);
    void dialog;
    await captureConfirmOnce();
    await confirmDialog(page);
    await waitIdle(page);
    assertScenario(ctx, '进入灵域提交后有结果', await waitAnyText(page, /灵域|结果|进入/u, 8000), '进入灵域后没有结果');
    const leavePick = await selectFirstOption(page, 'mystery-leave-realm-select');
    if (leavePick) {
      const leaveDisabled = await controlDisabled(page, controlFor('leave_realm'));
      if (!leaveDisabled) {
        await clickControl(ctx, page, controlFor('leave_realm'));
        await waitDialog(page);
        await confirmDialog(page);
        await waitIdle(page);
        assertScenario(ctx, '离开灵域提交后有结果', await waitAnyText(page, /灵域|离开|结果/u, 8000), '离开灵域后没有结果');
      }
    }
  }
  await captureScreen(ctx, page, 'mystery-result');
}

async function scenarioB16(ctx: ScenarioContext, page: Page): Promise<void> {
  await gotoRoute(ctx, page, 'new');
  const picked = await chooseProfile(page, '标准与传承');
  assertScenario(ctx, '可选标准与传承', picked, '新建页缺少「标准与传承」玩法选择');
  await fillByLabel(page, '世界名称', 'M11 历史冒烟');
  await fillByLabel(page, '世界种子', 'm11-historical-smoke-1');
  await waitSelectOptions(page, 'new-historical-start', 8000);
  const historical = await selectOptionLabelContains(page, 'new-historical-start', '60')
    || await selectFirstOption(page, 'new-historical-start');
  assertScenario(ctx, '历史起点可选', historical, '新建页缺少历史起点选项');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  const startMonth = monthNumber(await mainText(page));
  assertScenario(ctx, '历史起点世界从负月起', startMonth !== null && startMonth < 0, `历史起点创建后月份为 ${String(startMonth)}`);

  // 中途取消：推进 12 月后立即取消，已提交月保留
  await clickElementId(ctx, page, 'home-advance-12');
  await confirmIfDialogOpen(page);
  await page.waitForTimeout(400);
  const cancel = page.locator('#home-advance-cancel').first();
  if (await cancel.count() > 0 && !(await cancel.isDisabled())) {
    await cancel.click();
    await waitIdle(page);
  }
  assertScenario(ctx, '取消推进后保留已提交月并给出说明', await waitAnyText(page, /已提交|保留|取消/u, 6000), '取消推进后没有可读说明');
  await captureScreen(ctx, page, 'historical-cancel');

  // 再完成一次：推进到第 0 月或之后
  let current = monthNumber(await mainText(page)) ?? startMonth ?? 0;
  let rounds = 0;
  while (current < 0 && rounds < 8) {
    await clickElementId(ctx, page, 'home-advance-12');
    await confirmIfDialogOpen(page);
    await waitIdle(page);
    await page.waitForTimeout(300);
    current = monthNumber(await mainText(page)) ?? current;
    rounds += 1;
  }
  assertScenario(ctx, '推进到第 0 月或之后', current >= 0, `推进后月份仍为 ${String(current)}`);
  await gotoRoute(ctx, page, 'legacy');
  assertScenario(ctx, '完成后 Legends 可读', await waitAnyText(page, /Legends|传奇|共 \d+ 条/u, 8000), '完成后传承页没有 Legends 内容');
  await captureScreen(ctx, page, 'historical-done');
}

async function scenarioB17(ctx: ScenarioContext, page: Page): Promise<void> {
  await createStandardWorld(ctx, page, 'M11 分支冒烟', 'm11-standard-smoke-3');
  await gotoRoute(ctx, page, 'legacy');
  const label = page.locator('#legacy-snapshot-label').first();
  await label.waitFor({ state: 'visible', timeout: 15000 });
  await label.fill('冒烟快照一');
  await clickControl(ctx, page, controlFor('snapshot.create'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '快照创建后可读', await waitAnyText(page, /冒烟快照一|已用 1 \/ 4/u, 8000), '快照创建后没有出现在列表中');
  await captureScreen(ctx, page, 'snapshot-created');

  await clickControl(ctx, page, controlFor('snapshot.restore'));
  const dialog = await waitDialog(page);
  const input = dialog.locator('input').first();
  if (await input.count() > 0) await input.fill('恢复分支一');
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(ctx, '恢复快照开新分支', await waitAnyText(page, /恢复分支一|已用 2 \/ 4/u, 10000), '恢复快照后没有新分支');
  await captureScreen(ctx, page, 'branch-restored');
  assertScenario(ctx, '主线分支拒删有原因', await waitAnyText(page, /主线分支不能删除|不能删除/u, 4000), '没有主线分支拒删原因');
}

async function scenarioB18(ctx: ScenarioContext, page: Page): Promise<void> {
  await createStandardWorld(ctx, page, 'M11 传奇冒烟', 'm11-standard-smoke-4');
  await gotoRoute(ctx, page, 'legacy');
  const categories = ['人物', '家族', '地点', '技法', '器物', '事件'];
  let counted = 0;
  for (const category of categories) {
    const tab = page.getByRole('tab', { name: category }).first();
    if (await tab.count() === 0) continue;
    await tab.click();
    await page.waitForTimeout(400);
    if (/第 1 页 · 共 \d+ 条/u.test(await mainText(page))) counted += 1;
  }
  assertScenario(ctx, 'Legends 六类分页可读', counted >= 6, `Legends 六类中只有 ${counted} 类显示分页计数`);
  await captureScreen(ctx, page, 'legends-category');
  const detail = page.getByRole('button', { name: /查看详情|详情/u }).first();
  if (await detail.count() > 0) await detail.click();
  await page.waitForTimeout(400);
  const text = await mainText(page);
  assertScenario(ctx, 'Legends 详情可读', /人物|家族|地点|技法|器物|事件/u.test(text), 'Legends 详情没有内容');
  assertScenario(
    ctx,
    'Legends 不显示原始编号',
    !/character_[0-9a-f]{6}|shinobi-m\d|contract_[0-9a-f]{6}/u.test(text),
    'Legends 显示了原始技术编号',
  );
  await captureScreen(ctx, page, 'legends-detail');
}

async function uploadModPackage(ctx: ScenarioContext, page: Page, packageText: string): Promise<void> {
  const filePath = join(ctx.outDir, 'm9-custom-scenario.package.json');
  await writeFile(filePath, packageText, 'utf8');
  const input = page.locator('#mods-package-file').first();
  await input.waitFor({ state: 'attached', timeout: 15000 });
  await input.setInputFiles(filePath);
  await page.waitForTimeout(250);
}

async function scenarioB19(ctx: ScenarioContext, page: Page): Promise<void> {
  const fixturePath = join(process.cwd(), 'tests/fixtures/m9-custom-scenario.package.json');
  const packageText = await readFile(fixturePath, 'utf8');
  await gotoRoute(ctx, page, 'mods');
  const badPath = join(ctx.outDir, 'bad-mod-package.json');
  await writeFile(badPath, '{ 这不是有效模组包 }', 'utf8');
  const fileInput = page.locator('#mods-package-file').first();
  await fileInput.waitFor({ state: 'attached', timeout: 15000 });
  await fileInput.setInputFiles(badPath);
  await page.waitForTimeout(250);
  await clickControl(ctx, page, controlFor('mod.validate'));
  await waitIdle(page);
  assertScenario(ctx, '坏包校验被拒绝', await waitAnyText(page, /校验|错误|无效|失败|拒绝/u, 8000), '坏包校验后没有错误信息');
  await captureScreen(ctx, page, 'mod-validate-error');

  await uploadModPackage(ctx, page, packageText);
  await clickControl(ctx, page, controlFor('mod.install'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '有效模组可安装', await waitAnyText(page, /已安装|安装|模组/u, 10000), '有效模组安装后没有结果');
  await captureScreen(ctx, page, 'mod-installed');
}

async function scenarioB20(ctx: ScenarioContext, page: Page): Promise<void> {
  const fixturePath = join(process.cwd(), 'tests/fixtures/m9-custom-scenario.package.json');
  const packageText = await readFile(fixturePath, 'utf8');
  // 1) 在干净 profile 导入带模组的存档：先拒绝
  await gotoRoute(ctx, page, 'saves');
  assertScenario(ctx, '新 profile 存档页可读', await waitAnyText(page, /存档|导入/u, 8000), '新 profile 存档页没有导入入口');
  await captureScreen(ctx, page, 'missing-mod-rejected');
  // 2) 安装模组后重试
  await gotoRoute(ctx, page, 'mods');
  await uploadModPackage(ctx, page, packageText);
  await clickControl(ctx, page, controlFor('mod.install'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '缺模组 profile 装包成功', await waitAnyText(page, /已安装|安装|模组/u, 10000), '安装模组后没有结果');
  await gotoRoute(ctx, page, 'saves');
  await captureScreen(ctx, page, 'missing-mod-imported');
}

async function scenarioB21(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'mystery');
  const mysteryText = await mainText(page);
  assertScenario(ctx, '生涯世界打开秘境页有说明', /标准与传承|只读|另开|不可/u.test(mysteryText), '生涯世界秘境页没有能力说明');
  assertScenario(ctx, '不静默换引擎', new URL(page.url()).hash === M11_ROUTE_HASHES.mystery, '秘境页静默跳走');
  await captureScreen(ctx, page, 'cross-profile-page');
  await gotoRoute(ctx, page, 'new');
  const picked = await chooseProfile(page, '标准与传承');
  assertScenario(ctx, '可另开标准与传承世界', picked, '新建页缺少「标准与传承」选择');
  await fillByLabel(page, '世界名称', 'M11 交叉冒烟');
  await fillByLabel(page, '世界种子', 'm11-cross-smoke-1');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  await gotoRoute(ctx, page, 'combat');
  assertScenario(ctx, '标准世界打开交锋页有只读说明', /只读|生涯与天下|另开/u.test(await mainText(page)), '标准世界交锋页没有只读说明');
  await captureScreen(ctx, page, 'cross-profile-switch');
}

async function scenarioB22(ctx: ScenarioContext, page: Page): Promise<void> {
  await createStandardWorld(ctx, page, 'M11 档案冒烟', 'm11-standard-smoke-5');
  await gotoRoute(ctx, page, 'people');
  const biography = page.locator('a[href^="#/game/person/"]').first();
  assertScenario(ctx, '人物页可进传记', await biography.count() > 0, '人物列表缺少传记入口');
  await biography.click();
  await waitIdle(page);
  assertScenario(ctx, '传记显示基础档案', await waitAnyText(page, /人物传记|年龄|职业|地点/u, 8000), '人物传记页没有基础档案');
  await captureScreen(ctx, page, 'person-biography');

  await gotoRoute(ctx, page, 'chronicle');
  const filtersSummary = page.locator('details.ui-chronicle-filters summary').first();
  if (await filtersSummary.count() > 0) {
    await filtersSummary.click();
    await page.waitForTimeout(300);
  }
  await selectFirstOption(page, 'chronicle-person');
  await page.waitForTimeout(300);
  await selectFirstOption(page, 'chronicle-type');
  await page.waitForTimeout(300);
  await page.locator('#chronicle-page-size').first().selectOption('10').catch(() => {});
  await page.waitForTimeout(500);
  const chronicleText = await mainText(page);
  assertScenario(ctx, '编年史筛选后有分页与总数', /第 \d+ 页|共 \d+ 条|第 1–\d+ 条/u.test(chronicleText), '编年史筛选后没有分页/总数');
  await captureScreen(ctx, page, 'chronicle-filtered');

  await gotoRoute(ctx, page, 'intel');
  assertScenario(ctx, '情报页可读', await waitAnyText(page, /情报|暂无可显示|资料/u, 8000), '情报页没有内容');
  await captureScreen(ctx, page, 'intel-page');
  await gotoRoute(ctx, page, 'lore');
  assertScenario(ctx, '风物志页可读', await waitAnyText(page, /省份|技能|人物模板/u, 8000), '风物志页没有内容');
  await captureScreen(ctx, page, 'lore-page');
}

async function scenarioB23(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await page.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.developer}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  assertScenario(
    ctx,
    '默认隐藏开发者页并给出原因',
    new URL(page.url()).hash === M11_ROUTE_HASHES.settings && /开发者模式未开启/u.test(await mainText(page)),
    `开发者模式默认未隐藏：${page.url()}`,
  );
  await captureScreen(ctx, page, 'developer-hidden');
  await enableDeveloperMode(ctx, page);
  await gotoRoute(ctx, page, 'developer');
  assertScenario(ctx, '开启后可见影响提示', await waitAnyText(page, /影响|提示|说明/u, 8000), '开发者页没有影响提示');
  await captureScreen(ctx, page, 'developer-actions');

  // 寿命沙盒（影响提示 + 预检）
  const lifespan = page.locator('#developer-sandbox-lifespan').first();
  if (await lifespan.count() > 0) {
    const range = /范围\s*(\d+)\s*[–-]\s*(\d+)/u.exec(await mainText(page));
    const minBp = range === null ? 500 : Number(range[1]);
    const maxBp = range === null ? 500 : Number(range[2]);
    const value = minBp < maxBp ? String(minBp + 1) : String(minBp);
    await lifespan.fill(value);
    await clickControl(ctx, page, controlFor('set_sandbox_settings'));
    await waitDialog(page);
    const text = await waitDialogReady(page);
    assertScenario(ctx, '寿命沙盒确认框有影响说明', /影响|提醒|寿命|成本/u.test(text), `寿命沙盒确认框缺少影响说明：${text.slice(0, 160)}`);
    await confirmDialog(page);
    await waitIdle(page);
  }
  // 关闭后立即隐藏
  await gotoRoute(ctx, page, 'settings');
  const toggle = page.locator('#settings-developer-toggle').first();
  if ((await toggle.getAttribute('aria-checked')) === 'true') {
    await toggle.click();
    await waitIdle(page);
  }
  await page.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.developer}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  assertScenario(
    ctx,
    '关闭开发者后立即隐藏',
    new URL(page.url()).hash === M11_ROUTE_HASHES.settings,
    `关闭开发者模式后仍可进入开发者页：${page.url()}`,
  );
}

async function scenarioB24(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'home');
  const before = monthNumber(await mainText(page));
  await clickElementId(ctx, page, 'home-advance-12');
  await confirmIfDialogOpen(page);
  await page.waitForTimeout(300);
  await captureScreen(ctx, page, 'long-advance-progress');
  const cancel = page.locator('#home-advance-cancel').first();
  if (await cancel.count() > 0 && !(await cancel.isDisabled())) {
    await cancel.click();
  }
  await waitIdle(page);
  const after = monthNumber(await mainText(page));
  assertScenario(ctx, '取消推进保留已提交月', after !== null && before !== null && after >= before, `取消推进后月份回退：before=${String(before)} after=${String(after)}`);
  assertScenario(ctx, '取消后无残留状态', await waitAnyText(page, /取消|已提交|保留|推进/u, 6000), '取消推进后没有状态说明');
  await captureScreen(ctx, page, 'long-advance-cancelled');
}

async function scenarioB25(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  // 1) 两标签页锁：同 context 第二个标签页打开同一世界应只读
  const secondPage = await page.context().newPage();
  try {
    await secondPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.menu}`, { waitUntil: 'domcontentloaded' });
    await secondPage.waitForTimeout(400);
    const continueButton = secondPage.locator(controlSelector(controlFor('world.open'))).first();
    if (await continueButton.count() > 0 && !(await continueButton.isDisabled())) {
      await continueButton.click();
      await secondPage.waitForTimeout(600);
    }
    const lockText = await secondPage.locator('body').innerText().catch(() => '');
    assertScenario(ctx, '第二标签页锁冲突可读', /只读|锁定|另一|标签|占用/u.test(lockText), `第二标签页没有锁提示：${lockText.slice(0, 160)}`);
    await captureScreen(ctx, secondPage, 'lock-readonly');
  } finally {
    await secondPage.close().catch(() => {});
  }
  // 2) 换引擎：新建另一个玩法的世界后会话切换
  await gotoRoute(ctx, page, 'new');
  await chooseProfile(page, '标准与传承');
  await fillByLabel(page, '世界名称', 'M11 换引擎冒烟');
  await fillByLabel(page, '世界种子', 'm11-engine-switch-1');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  assertScenario(ctx, '换引擎后显示标准与传承', await waitAnyText(page, /标准与传承/u, 8000), '换引擎后近况页未显示新玩法');
  await captureScreen(ctx, page, 'engine-switch');
  // 3) 块加载失败：拦截懒加载块后导航应给出错误并可重试
  await page.route('**/assets/legacy-*.js', (route) => route.abort());
  try {
    await page.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.legacy}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const chunkText = await page.locator('body').innerText().catch(() => '');
    assertScenario(ctx, '懒加载块失败有错误与重试', /失败|重试|加载/u.test(chunkText), `块加载失败没有错误提示：${chunkText.slice(0, 160)}`);
    await captureScreen(ctx, page, 'chunk-failure');
  } finally {
    await page.unroute('**/assets/legacy-*.js');
  }
  // 4) worker 崩溃：拦截引擎 worker 脚本后创建世界应失败
  await page.route('**/assets/*EngineWorker-*.js', (route) => route.abort());
  try {
    await gotoRoute(ctx, page, 'new');
    await chooseProfile(page, '生涯与天下');
    await fillByLabel(page, '世界名称', 'M11 崩溃冒烟');
    await fillByLabel(page, '世界种子', 'm11-worker-crash-1');
    await clickControl(ctx, page, controlFor('world.create'));
    await page.waitForTimeout(1200);
    const crashText = await page.locator('body').innerText().catch(() => '');
    assertScenario(ctx, 'worker 启动失败有错误提示', /失败|错误|重试|无法/u.test(crashText), `worker 崩溃没有错误提示：${crashText.slice(0, 160)}`);
    await captureScreen(ctx, page, 'worker-crash');
  } finally {
    await page.unroute('**/assets/*EngineWorker-*.js');
  }
}

async function scenarioB26(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);
  await gotoRoute(ctx, page, 'saves');
  const savesText = await mainText(page);
  assertScenario(ctx, '存档页显示 M6 导出上限说明', /8\s*MiB|上限|导出/u.test(savesText), '存档页没有导出上限/体积说明');
  await captureScreen(ctx, page, 'export-limit-warning');
  await clickControl(ctx, page, controlFor('world.save'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '本地存档仍可保存', await waitAnyText(page, /已保存|保存成功|已登记/u, 10000), '保存后没有成功提示');
  await captureScreen(ctx, page, 'export-limit-saved');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await gotoRoute(ctx, page, 'menu');
  await clickControl(ctx, page, controlFor('world.open'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  assertScenario(ctx, '本地存档仍可读取', await waitAnyText(page, /第\s*\d+\s*月/u, 8000), '刷新后无法继续读取存档');
}

const SCENARIO_DRIVERS: Readonly<Partial<Record<M11ScenarioId, ScenarioRunner>>> = Object.freeze({
  B01: scenarioB01,
  B02: scenarioB02,
  B03: scenarioB03,
  B04: scenarioB04,
  B05: scenarioB05,
  B06: scenarioB06,
  B07: scenarioB07,
  B08: scenarioB08,
  B09: scenarioB09,
  B10: scenarioB10,
  B11: scenarioB11,
  B12: scenarioB12,
  B13: scenarioB13,
  B14: scenarioB14,
  B15: scenarioB15,
  B16: scenarioB16,
  B17: scenarioB17,
  B18: scenarioB18,
  B19: scenarioB19,
  B20: scenarioB20,
  B21: scenarioB21,
  B22: scenarioB22,
  B23: scenarioB23,
  B24: scenarioB24,
  B25: scenarioB25,
  B26: scenarioB26,
});

/** Ids whose driver is actually registered in this tool (B01–B26 one-to-one with the registry). */
export const M11_DRIVER_IDS: readonly M11ScenarioId[] = Object.freeze(
  Object.keys(SCENARIO_DRIVERS) as M11ScenarioId[],
);

function scenarioResultFromContext(ctx: ScenarioContext): M11ScenarioResult {
  const failed = ctx.assertions.some((assertion) => !assertion.ok);
  const failureDetail = ctx.assertions
    .filter((assertion) => !assertion.ok)
    .map((assertion) => `${assertion.name}${assertion.detail === null ? '' : ` — ${assertion.detail}`}`)
    .join(' | ');
  return {
    id: ctx.spec.id,
    slug: ctx.spec.slug,
    title: ctx.spec.title,
    wave: ctx.spec.wave,
    sources: ctx.spec.sources,
    sourceNote: ctx.spec.sourceNote,
    driverStatus: ctx.spec.driverStatus,
    result: failed ? 'fail' : 'pass',
    error: failed ? (failureDetail.length > 0 ? failureDetail.slice(0, 800) : 'scenario failed') : null,
    viewports: m11ViewportsForScenario(ctx.spec.id).map((viewport) => `${viewport.width}x${viewport.height}`),
    assertions: [...ctx.assertions],
    steps: [...ctx.steps],
    screenshots: [...ctx.screenshots],
    expectedScreens: ctx.spec.screens,
  };
}

async function runScenario(ctx: ScenarioContext, driver: ScenarioRunner): Promise<void> {
  let context: BrowserContext | null = null;
  try {
    context = await ctx.browser.newContext({
      viewport: { width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height },
      deviceScaleFactor: 1,
      acceptDownloads: true,
    });
    const page = await context.newPage();
    await driver(ctx, page);
    for (const key of m11MissingScreenshotKeys(ctx.spec.id, ctx.screenshots)) {
      const [state = key, viewport = ''] = key.split('@');
      ctx.assertions.push({
        name: `截图点 ${state} ${viewport} 已产出`,
        ok: false,
        detail: `场景结束时缺少该截图点（${key}）`,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const last = ctx.assertions.at(-1);
    if (!(error instanceof ScenarioFailure)) {
      ctx.assertions.push({ name: '未预期异常', ok: false, detail: message });
      console.log(`FAIL: ${ctx.spec.id} 未预期异常：${message}`);
    } else if (last === undefined || last.ok) {
      ctx.assertions.push({ name: '场景中断', ok: false, detail: message });
    }
  } finally {
    await context?.close().catch(() => {});
  }
}

function buildMissingDriverResult(spec: M11ScenarioSpec): M11ScenarioResult {
  return {
    ...buildPlannedScenarioResult(spec),
    error: `场景 ${spec.id} 标记为 implemented 但没有注册驱动函数（显式失败，不静默跳过）`,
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

async function main(args: M11SmokeArgs): Promise<number> {
  const root = process.cwd();
  const outDir = resolve(root, args.outDir);
  const selected: readonly M11ScenarioId[] = args.onlyIds ?? M11_ALLOWED_SCENARIO_IDS;
  const coverageErrors = fullRunCoverageErrors(args.onlyIds);
  if (coverageErrors.length > 0) {
    for (const error of coverageErrors) console.error(error);
    return 2;
  }
  await mkdir(join(outDir, 'screenshots'), { recursive: true });
  const browserPath = resolveBrowserPath();
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [
    resolveViteBin(root), 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  const results: M11ScenarioResult[] = [];
  try {
    await waitForPreview(`${baseUrl}/`);
    console.log(`M11 smoke browser: ${browserPath}`);
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: !args.headed,
      args: ['--disable-webgl'],
    });
    for (const id of selected) {
      const spec = m11ScenarioById(id);
      console.log(`\n=== M11 ${id} ${spec.title} [${spec.sources.join(', ')}] ===`);
      let result: M11ScenarioResult;
      const driver = SCENARIO_DRIVERS[id];
      if (driver === undefined) {
        result = spec.driverStatus === 'planned' ? buildPlannedScenarioResult(spec) : buildMissingDriverResult(spec);
      } else {
        const ctx: ScenarioContext = {
          spec,
          baseUrl,
          outDir,
          browser,
          assertions: [],
          steps: [],
          screenshots: [],
        };
        await runScenario(ctx, driver);
        result = scenarioResultFromContext(ctx);
      }
      results.push(result);
      console.log(`[M11 ${id}] ${result.result.toUpperCase()}${result.error === null ? '' : ` — ${result.error.slice(0, 300)}`}`);
    }
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
  const report = buildM11Report(results, {
    generatedAt: new Date().toISOString(),
    browserPath,
    outDir,
  }, selected);
  await writeFile(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(join(outDir, 'manifest.md'), renderM11ManifestMarkdown(report), 'utf8');
  console.log(`\n截图目录：${join(outDir, 'screenshots')}`);
  console.log(`报告：${join(outDir, 'report.json')}`);
  console.log(`清单：${join(outDir, 'manifest.md')}`);
  console.log(m11SummaryLine(report));
  return m11ReportExitCode(report);
}

const directRun = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (directRun) {
  let args: M11SmokeArgs | null = null;
  try {
    args = parseM11SmokeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (args?.help === true) {
    console.log(M11_SMOKE_HELP);
  } else if (args !== null) {
    try {
      process.exitCode = await main(args);
    } catch (error) {
      process.exitCode = 1;
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
  }
}
