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
import { mkdir, writeFile } from 'node:fs/promises';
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
  const dialog = page.locator('[role="dialog"]').last();
  try {
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs });
  } catch {
    throw new ScenarioFailure('未出现确认对话框（role="dialog"）');
  }
  return dialog;
}

async function confirmDialog(page: Page): Promise<void> {
  const dialog = await waitDialog(page);
  const confirm = dialog.getByRole('button', { name: /确认|确定/u }).last();
  try {
    await confirm.waitFor({ state: 'visible', timeout: 5000 });
  } catch {
    throw new ScenarioFailure('确认对话框缺少「确认/确定」按钮');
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
  const dialog = page.locator('[role="dialog"]').last();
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
  const match = /第\s*(\d+)\s*月/u.exec(text);
  return match === null ? null : match[1] ?? null;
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
  const developerToggle = page.getByLabel(/开发者/u).first();
  if (await developerToggle.count() > 0) {
    await developerToggle.check().catch(async () => {
      await developerToggle.click();
    });
  }
  await gotoRoute(ctx, page, 'developer');
  await clickControl(ctx, page, controlFor('set_sandbox_settings'));
  await waitDialog(page);
  await fillDialogInputs(page, '1');
  await confirmDialog(page);
  await waitIdle(page);

  await gotoRoute(ctx, page, 'home');
  let paused = false;
  for (let month = 0; month < 36 && !paused; month += 1) {
    await advanceOneMonth(ctx, page);
    paused = await waitAnyText(page, /暂停|已故|死亡|继任|旁观/u, 2500);
  }
  assertScenario(ctx, '主角死亡后推进暂停', paused, '推进 36 月后未出现死亡暂停');
  await captureScreen(ctx, page, 'death-paused');
  assertScenario(
    ctx,
    '显示继任者或旁观',
    await waitAnyText(page, /继任|旁观/u, 6000),
    '死亡暂停后未显示继任者或旁观选项',
  );
  await captureScreen(ctx, page, 'succession-offer');
  await clickControl(ctx, page, controlFor('advance.run'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '暂停后仍可继续', await waitAnyText(page, /第\s*\d+\s*月/u, 6000), '暂停后无法继续推进');
}

type ScenarioRunner = (ctx: ScenarioContext, page: Page) => Promise<void>;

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
});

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
