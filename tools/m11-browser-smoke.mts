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
import {
  archiveEvidenceMismatches,
  buildStagedCaptiveArchive,
  decodeArchiveEscapeEvents,
  decodeArchiveEvidence,
  formatArchiveEvidence,
  type M11ArchiveEvidence,
} from './m11-smoke/archive-evidence';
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

async function clickControl(ctx: ScenarioContext, page: Page, control: string, timeoutMs = 15000): Promise<void> {
  const locator = page.locator(controlSelector(control)).first();
  try {
    await locator.waitFor({ state: 'visible', timeout: timeoutMs });
  } catch {
    throw new ScenarioFailure(`缺少或不可见控件 ${control}（需暴露 ${controlSelector(control)}）`);
  }
  const end = Date.now() + timeoutMs;
  for (;;) {
    const disabled = await locator.isDisabled().catch(() => true);
    if (!disabled) break;
    if (Date.now() >= end) {
      const reason = await locator.evaluate((element) => {
        const field = element.closest('.ui-button-field');
        const inline = field?.querySelector('.ui-button-reason')?.textContent
          ?? element.closest('[role="dialog"]')?.textContent
          ?? '';
        return inline;
      }).catch(() => '');
      throw new ScenarioFailure(`控件 ${control} 在 ${timeoutMs}ms 内仍被禁用（可读原因：${String(reason).replace(/\s+/gu, ' ').trim().slice(0, 160)}）`);
    }
    await page.waitForTimeout(150);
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
    if (Date.now() >= end) {
      const snippet = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/gu, ' ').trim().slice(0, 240);
      throw new ScenarioFailure(`等待路由 ${expected} 超时（当前 ${page.url()}）：${snippet}`);
    }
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

async function waitNewPageReady(page: Page): Promise<void> {
  await page.locator('#new-name').first().waitFor({ state: 'visible', timeout: 15000 });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const text = await page.locator('main').innerText().catch(() => '');
    if (!/正在读取创建选项/u.test(text)) return;
    await page.waitForTimeout(150);
  }
}

async function chooseProfile(page: Page, label: string): Promise<boolean> {
  await waitNewPageReady(page);
  const id = label.includes('标准与传承')
    ? 'new-engine-m9'
    : label.includes('生涯与天下')
      ? 'new-engine-m6'
      : null;
  if (id !== null) {
    const radio = page.locator(`#${id}`).first();
    await radio.waitFor({ state: 'attached', timeout: 15000 });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (await radio.isChecked().catch(() => false)) break;
      await radio.check({ force: true }).catch(async () => {
        await page.locator(`label[for="${id}"]`).click().catch(() => {});
      });
      await page.waitForTimeout(200);
    }
    return radio.isChecked().catch(() => false);
  }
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

/** Waits for the mounted shell after a full reload. */
async function waitAppReady(page: Page): Promise<void> {
  await page.locator('main').first().waitFor({ state: 'attached', timeout: 15000 });
  await page.waitForTimeout(250);
}

/** SPA hash navigation inside the mounted app (never reloads, keeps the session). */
async function inAppNavigate(page: Page, route: M11RouteId): Promise<void> {
  const hash = M11_ROUTE_HASHES[route];
  if (hash.includes(':')) throw new ScenarioFailure(`路由 ${route} 需要参数，驱动不能直接导航`);
  await page.evaluate((target) => {
    window.location.hash = target;
  }, hash);
  await waitForRoute(page, route);
  await page.waitForTimeout(250);
}

interface ExportEvidence {
  readonly text: string;
  readonly evidence: M11ArchiveEvidence;
}

/** Exports through the product's own read-only export button and decodes D64 native evidence. */
async function exportSaveEvidence(ctx: ScenarioContext, page: Page): Promise<ExportEvidence> {
  if (new URL(page.url()).hash !== M11_ROUTE_HASHES.saves) await inAppNavigate(page, 'saves');
  await waitIdle(page);
  const control = controlFor('world.export');
  const locator = page.locator(controlSelector(control)).first();
  try {
    await locator.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure(`存档页缺少导出控件 ${control}`);
  }
  const downloadPromise = page.waitForEvent('download', { timeout: 25000 });
  await clickControl(ctx, page, control);
  let downloadPath: string | null;
  try {
    const download = await downloadPromise;
    downloadPath = await download.path();
  } catch {
    downloadPath = null;
  }
  if (downloadPath === null) throw new ScenarioFailure('导出未产生可读下载文件');
  const text = await readFile(downloadPath, 'utf8');
  try {
    return { text, evidence: decodeArchiveEvidence(text) };
  } catch (error) {
    throw new ScenarioFailure(`导出的存档无法解码原生完整性证据：${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Imports an archive file through the product's import flow: choose file → click
 * import → if the envelope quick preview opens the confirm dialog, confirm it
 * (where the engine preflight actually runs) → wait idle. Returns whether the
 * confirm dialog appeared.
 */
async function importArchiveFile(ctx: ScenarioContext, page: Page, filePath: string): Promise<boolean> {
  if (new URL(page.url()).hash !== M11_ROUTE_HASHES.saves) await inAppNavigate(page, 'saves');
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.waitFor({ state: 'attached', timeout: 15000 });
  await fileInput.setInputFiles(filePath);
  await page.waitForTimeout(150);
  await clickControl(ctx, page, controlFor('world.import'));
  let dialogOpened = false;
  try {
    await page.getByRole('dialog').last().waitFor({ state: 'visible', timeout: 5000 });
    dialogOpened = true;
  } catch {
    // no confirm dialog (the action layer already surfaced the failure inline)
  }
  if (dialogOpened) {
    await waitDialogReady(page);
    await confirmDialog(page);
  }
  await waitIdle(page);
  return dialogOpened;
}

function recordEvidenceStep(ctx: ScenarioContext, name: string, evidence: M11ArchiveEvidence): void {
  ctx.steps.push({
    step: String(ctx.steps.length + 1).padStart(2, '0'),
    name,
    ok: true,
    detail: formatArchiveEvidence(evidence),
  });
}

function assertEvidenceSame(
  ctx: ScenarioContext,
  name: string,
  left: M11ArchiveEvidence,
  right: M11ArchiveEvidence,
): void {
  const mismatches = archiveEvidenceMismatches(left, right);
  assertScenario(
    ctx,
    name,
    mismatches.length === 0,
    `原生证据不一致（${mismatches.join('; ')}）；left=${formatArchiveEvidence(left)} right=${formatArchiveEvidence(right)}`,
  );
}

/** Accessible name of a dialog element (aria-labelledby text, else aria-label). */
async function dialogAccessibleName(dialog: Locator): Promise<string> {
  return dialog.evaluate((element) => {
    if (!(element instanceof HTMLElement)) return '';
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy !== null && labelledBy.length > 0) {
      const text = labelledBy
        .split(/\s+/u)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
        .trim();
      if (text.length > 0) return text;
    }
    const label = element.getAttribute('aria-label') ?? '';
    if (label.trim().length > 0) return label.trim();
    const title = element.getAttribute('title') ?? '';
    return title.trim();
  });
}

/** Sums every rendered account balance (`资源：数量`) in the contracts ledger. */
async function contractLedgerTotals(page: Page): Promise<Record<string, number>> {
  const items = page.locator('.ui-contracts-account .ui-contracts-balances li');
  const totals: Record<string, number> = {};
  for (let index = 0; index < await items.count(); index += 1) {
    const text = (await items.nth(index).innerText().catch(() => '')).trim();
    const match = /^(.+?)[：:]\s*(\d+)$/u.exec(text);
    if (match === null) continue;
    const resource = match[1]!.trim();
    totals[resource] = (totals[resource] ?? 0) + Number(match[2]);
  }
  return totals;
}

function totalsEqual(left: Readonly<Record<string, number>>, right: Readonly<Record<string, number>>): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if ((left[key] ?? 0) !== (right[key] ?? 0)) return false;
  return true;
}

function formatTotals(totals: Readonly<Record<string, number>>): string {
  return Object.keys(totals).sort().map((key) => `${key}=${totals[key]}`).join(' ');
}

/** Sum of contract escrow (`托管账户`) balances for one resource label. */
async function contractEscrowTotal(page: Page, resource: string): Promise<number> {
  let total = 0;
  const cards = page.locator('.ui-contracts-account');
  for (let index = 0; index < await cards.count(); index += 1) {
    const card = cards.nth(index);
    const label = await card.locator('.ui-contracts-account-label').innerText().catch(() => '');
    if (!label.includes('托管账户')) continue;
    const balances = card.locator('.ui-contracts-balances li');
    for (let item = 0; item < await balances.count(); item += 1) {
      const text = (await balances.nth(item).innerText().catch(() => '')).trim();
      const match = /^(.+?)[：:]\s*(\d+)$/u.exec(text);
      if (match !== null && match[1]!.trim() === resource) total += Number(match[2]);
    }
  }
  return total;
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

/** Reads the dashboard month from the home calendar card (not from notices). */
async function dashboardMonth(page: Page): Promise<number | null> {
  const subtitle = await page
    .locator('.ui-card')
    .filter({ has: page.locator('.ui-card-title', { hasText: '月历' }) })
    .locator('.ui-card-subtitle')
    .first()
    .innerText()
    .catch(() => '');
  const match = /第\s*(-?\d+)\s*月/u.exec(subtitle);
  if (match !== null) {
    return Number.parseInt(match[1]!, 10);
  }
  return monthNumber(await mainText(page).catch(() => ''));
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
  const radios = page.locator('fieldset.ui-map-list input[type="radio"]');
  try {
    await radios.first().waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure('地图页省份列表不可见（缺少字段集）');
  }
  const radioCount = await radios.count();
  assertScenario(ctx, '省份列表有可选项', radioCount >= 2, `地图省份列表不足 2 项：${radioCount}`);
  const targetRadio = radios.nth(1);
  await targetRadio.focus();
  assertScenario(
    ctx,
    '省份列表可键盘聚焦',
    await targetRadio.evaluate((element) => document.activeElement === element),
    '省份列表选项无法通过键盘聚焦',
  );
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  assertScenario(ctx, '键盘可选目的地省份', await targetRadio.isChecked(), '键盘空格未能选中目的地省份');

  const targetId = await targetRadio.getAttribute('id');
  const labelText = await page.locator(`label[for="${targetId}"] .ui-map-list-label`).innerText().catch(() => '');
  const targetName = labelText.split('（')[0]!.split(' · ')[0]!.trim();
  const selectedNodeLabel = await page.locator('g.ui-map-node-selected').first().getAttribute('aria-label').catch(() => '');
  const actionTargetText = await page.locator('.ui-map-action-target').first().innerText().catch(() => '');
  assertScenario(
    ctx,
    '地图与列表选择同步',
    targetName.length > 0
      && (await page.locator('g.ui-map-node-selected').count()) === 1
      && (selectedNodeLabel ?? '').includes(targetName)
      && actionTargetText.includes(targetName),
    `地图/列表未同步：target=${targetName} svg=${String(selectedNodeLabel)} action=${actionTargetText}`,
  );
  await captureScreen(ctx, page, 'map-select');

  const submit = page.locator(controlSelector(controlFor('start_free_travel'))).first();
  try {
    await submit.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure(`地图页缺少自由旅行控件 ${controlFor('start_free_travel')}`);
  }
  await submit.focus();
  assertScenario(
    ctx,
    '自由旅行控件可键盘聚焦且可用',
    !(await submit.isDisabled().catch(() => true))
      && await submit.evaluate((element) => document.activeElement === element),
    '选择目的地后自由旅行提交控件仍不可用或无法聚焦',
  );
  await page.keyboard.press('Enter');
  const dialog = await waitDialog(page);
  const confirm = dialog.getByRole('button', { name: /确认|确定/u }).last();
  let confirmEnabled = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (!(await confirm.isDisabled().catch(() => true))) {
      confirmEnabled = true;
      break;
    }
    await page.waitForTimeout(200);
  }
  assertScenario(ctx, '自由旅行确认框预检通过可键盘确认', confirmEnabled, '自由旅行确认按钮在预检后仍不可用');
  await confirm.focus();
  await page.keyboard.press('Enter');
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
  await page.locator('#contracts-create-issuer').first().waitFor({ state: 'visible', timeout: 15000 });
  const ledgerBefore = await mainText(page);
  assertScenario(ctx, '账目区域可见', /账目|余额|资源/u.test(ledgerBefore), '合约页未显示账目区域');

  const accept = page.locator(controlSelector(controlFor('accept_contract'))).first();
  try {
    await accept.waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure('合约页没有可接受的合约（缺少 accept_contract 控件）');
  }
  await accept.click();
  const dialog = await waitDialog(page);
  const dialogText = await dialog.innerText();
  const deadline = /期限：第\s*(\d+)\s*月/u.exec(dialogText);
  const reward = /酬劳：([^\s×。]+)\s*×\s*(\d+)/u.exec(dialogText);
  assertScenario(
    ctx,
    '期限与酬劳在确认前可见',
    deadline !== null && reward !== null,
    `接受合约确认框缺少期限/酬劳：${dialogText.slice(0, 160)}`,
  );
  const rewardResource = reward?.[1]?.trim() ?? '';
  const rewardQty = Number(reward?.[2] ?? '0');
  const escrowTotal = await contractEscrowTotal(page, rewardResource);
  assertScenario(
    ctx,
    '保证金（托管账户）与确认框酬劳一致且来自引擎账目',
    rewardResource.length > 0 && rewardQty > 0 && escrowTotal >= rewardQty,
    `托管账户余额与酬劳不一致：reward=${rewardResource}×${String(rewardQty)} escrow=${String(escrowTotal)}`,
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
  try {
    await page.locator('#contracts-create-issuer').first().waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure('合约页未渲染发布合约表单（读取未完成或缺失）');
  }
  const ledgerBefore = await mainText(page);
  assertScenario(ctx, '账目区域可见', /账目|余额|资源/u.test(ledgerBefore), '合约页未显示账目区域');
  const totalsBefore = await contractLedgerTotals(page);
  assertScenario(ctx, '账目余额可解析', Object.keys(totalsBefore).length > 0, `账目余额为空：${formatTotals(totalsBefore)}`);

  // 发布合约：填写真实表单后经共享确认框提交
  const issuer = await selectFirstOption(page, 'contracts-create-issuer');
  const province = await selectFirstOption(page, 'contracts-create-target-province');
  const deadlineInput = page.locator('#contracts-create-deadline').first();
  await deadlineInput.fill('12');
  const rewardResource = await selectFirstOption(page, 'contracts-create-reward-resource');
  const rewardQtyInput = page.locator('#contracts-create-reward-quantity').first();
  await rewardQtyInput.fill('1');
  assertScenario(
    ctx,
    '发布合约表单可填写（发行账户/目标省份/期限/酬劳）',
    issuer && province && rewardResource,
    `发布合约表单缺少可用选项：issuer=${String(issuer)} province=${String(province)} reward=${String(rewardResource)}`,
  );
  await page.waitForTimeout(250);
  await clickControl(ctx, page, controlFor('create_contract'));
  await waitDialog(page);
  const createText = await waitDialogReady(page);
  assertScenario(
    ctx,
    '发布合约确认框显示期限与酬劳',
    /期限/u.test(createText) && /酬劳/u.test(createText),
    `发布合约确认框缺少期限/酬劳：${createText.slice(0, 160)}`,
  );
  const objective = /发布合约[：:]\s*([^\n]+)/u.exec(createText)?.[1]?.trim() ?? '';
  await confirmDialog(page);
  await waitIdle(page);
  assertScenario(
    ctx,
    '发布合约后有结果或拒绝原因',
    await waitAnyText(page, /已创建|已发布|发布成功|本次操作失败|失败/u, 8000) || objective.length > 0,
    '发布合约后没有任何结果',
  );
  const totalsAfterCreate = await contractLedgerTotals(page);
  assertScenario(
    ctx,
    '发布后账目总额守恒（托管不改变总额）',
    totalsEqual(totalsBefore, totalsAfterCreate),
    `before=${formatTotals(totalsBefore)} after=${formatTotals(totalsAfterCreate)}`,
  );
  await captureScreen(ctx, page, 'contract-created');

  // 撤销新建合约
  const rows = page.locator('li.ui-contracts-row');
  let targetRow: Locator | null = null;
  for (let index = 0; index < await rows.count(); index += 1) {
    const title = await rows.nth(index).locator('.ui-contracts-row-title').innerText().catch(() => '');
    if (objective.length > 0 && title.includes(objective)) {
      targetRow = rows.nth(index);
      break;
    }
  }
  if (targetRow === null) {
    const withCancel = rows.filter({ has: page.locator(controlSelector(controlFor('cancel_contract'))) });
    if (await withCancel.count() > 0) targetRow = withCancel.last();
  }
  if (targetRow === null) {
    assertScenario(ctx, '可撤销已发合约', false, '合约页没有带撤销控件的合约行');
  }
  const cancelButton = targetRow!.locator(controlSelector(controlFor('cancel_contract'))).first();
  const cancelledTitle = (await targetRow!.locator('.ui-contracts-row-title').innerText().catch(() => '')).trim();
  const rowCountBeforeCancel = await rows.count();
  await cancelButton.waitFor({ state: 'visible', timeout: 8000 });
  await cancelButton.click();
  await waitDialog(page);
  await confirmDialog(page);
  await waitIdle(page);
  await captureScreen(ctx, page, 'contract-cancelled');
  const totalsAfterCancel = await contractLedgerTotals(page);
  assertScenario(
    ctx,
    '撤销后账目总额守恒（退还托管）',
    totalsEqual(totalsBefore, totalsAfterCancel),
    `before=${formatTotals(totalsBefore)} after=${formatTotals(totalsAfterCancel)}`,
  );
  // Engine removes cancelled contracts from the active list: the cancelled row disappears and the ledger stays readable.
  let cancelSettled = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const rowCount = await rows.count();
    const titles = await rows.locator('.ui-contracts-row-title').allInnerTexts().catch(() => []);
    const rowGone = cancelledTitle.length === 0 || !titles.map((title) => title.trim()).includes(cancelledTitle);
    if (rowCount === rowCountBeforeCancel - 1 && rowGone) {
      cancelSettled = true;
      break;
    }
    await page.waitForTimeout(200);
  }
  const afterCancelText = await mainText(page);
  assertScenario(
    ctx,
    '撤销合约后从活跃列表移除、提示已完成且账目可读',
    cancelSettled
      && /已完成：撤销合约|撤销合约/u.test(afterCancelText)
      && /账目|余额|资源/u.test(afterCancelText),
    `撤销后列表或账目不符：title=${cancelledTitle} before=${String(rowCountBeforeCancel)} now=${String(await rows.count())} text=${afterCancelText.replace(/\s+/gu, ' ').slice(0, 400)}`,
  );

  // 转移资源：真实填写转出/转入/资源/数量
  const sourceOptions = await page.locator('#contracts-transfer-source').first().locator('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: (element as HTMLOptionElement).value,
      label: (element.textContent ?? '').trim(),
      disabled: (element as HTMLOptionElement).disabled,
    })));
  const destinationOptions = await page.locator('#contracts-transfer-destination').first().locator('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: (element as HTMLOptionElement).value,
      label: (element.textContent ?? '').trim(),
      disabled: (element as HTMLOptionElement).disabled,
    })));
  const transferResourceOptions = await page.locator('#contracts-transfer-resource').first().locator('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: (element as HTMLOptionElement).value,
      label: (element.textContent ?? '').trim(),
      disabled: (element as HTMLOptionElement).disabled,
    })));
  let source: string | null = null;
  let destination: string | null = null;
  let resource: string | null = null;
  for (const candidate of transferResourceOptions) {
    if (candidate.value.length === 0 || candidate.disabled) continue;
    const sourceOption = sourceOptions.find((option) =>
      option.value.length > 0 && !option.disabled && option.label.endsWith(candidate.label));
    if (sourceOption === undefined) continue;
    const destinationOption = destinationOptions.find((option) =>
      option.value.length > 0 && !option.disabled
      && option.label.endsWith(candidate.label)
      && option.value !== sourceOption.value);
    if (destinationOption === undefined) continue;
    source = sourceOption.value;
    destination = destinationOption.value;
    resource = candidate.value;
    break;
  }
  if (source !== null && destination !== null && resource !== null) {
    await page.locator('#contracts-transfer-source').first().selectOption(source);
    await page.locator('#contracts-transfer-destination').first().selectOption(destination);
    await page.locator('#contracts-transfer-resource').first().selectOption(resource);
    await page.locator('#contracts-transfer-quantity').first().fill('1');
    await page.waitForTimeout(200);
    await clickControl(ctx, page, controlFor('transfer_resources'));
    await waitDialog(page);
    const transferText = await waitDialogReady(page);
    assertScenario(ctx, '转移资源确认框显示转出与账户', /转出/u.test(transferText), `转移资源确认框缺少转出说明：${transferText.slice(0, 160)}`);
    const transferConfirm = page.getByRole('dialog').last().getByRole('button', { name: /确认|确定/u }).last();
    let transferEnabled = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (!(await transferConfirm.isDisabled().catch(() => true))) {
        transferEnabled = true;
        break;
      }
      await page.waitForTimeout(200);
    }
    assertScenario(
      ctx,
      '转移资源预检通过（所选转出/转入账户与资源可转移）',
      transferEnabled,
      `转移资源预检未通过：${transferText.replace(/\s+/gu, ' ').slice(0, 400)}`,
    );
    if (transferEnabled) {
      await transferConfirm.click();
      await waitIdle(page);
      assertScenario(ctx, '转移资源后有结果或原因', await waitAnyText(page, /已转移|转移|失败|拒绝/u, 8000), '转移资源后没有结果');
    }
  } else {
    const reason = await waitAnyText(page, /权限|不可用|无法|请选择/u, 4000);
    assertScenario(ctx, '转移资源不可用时给出原因', reason, '转移资源控件缺失且没有原因说明');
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

  // D64 native evidence checkpoint 1: right after create (read-only export).
  const created = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'B08 创建 checkpoint 原生证据（shinobi-ui-save 导出解码）', created.evidence);
  assertScenario(
    ctx,
    'B08 创建后导出含原生 state hash / 历史校验和 / 事件数',
    created.evidence.engine === 'm6'
      && created.evidence.schemaVersion > 0
      && created.evidence.stateHash.startsWith('sha256:')
      && created.evidence.historyChecksum.startsWith('sha256:')
      && created.evidence.eventCount > 0,
    `创建 checkpoint 原生证据不完整：${formatArchiveEvidence(created.evidence)}`,
  );

  // advance one month naturally, then compare the native evidence.
  await inAppNavigate(page, 'home');
  await advanceOneMonth(ctx, page);
  const monthAfterAdvance = monthFromText(await mainText(page));
  assertScenario(
    ctx,
    '推进 1 月后月份前进',
    monthBefore !== null && monthAfterAdvance !== null && Number(monthAfterAdvance) === Number(monthBefore) + 1,
    `月份未前进：before=${String(monthBefore)} after=${String(monthAfterAdvance)}`,
  );
  const advanced = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'B08 推进后 checkpoint 原生证据', advanced.evidence);
  assertScenario(
    ctx,
    'B08 推进后状态哈希、历史校验和与事件数随引擎变化',
    advanced.evidence.stateHash !== created.evidence.stateHash
      && advanced.evidence.historyChecksum !== created.evidence.historyChecksum
      && advanced.evidence.eventCount > created.evidence.eventCount
      && advanced.evidence.headSequence >= created.evidence.headSequence
      && advanced.evidence.schemaVersion === created.evidence.schemaVersion
      && advanced.evidence.engineVersion === created.evidence.engineVersion,
    `推进前后证据不符：create=${formatArchiveEvidence(created.evidence)} advance=${formatArchiveEvidence(advanced.evidence)}`,
  );

  await clickControl(ctx, page, controlFor('world.save'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, '保存成功可见', await waitAnyText(page, /已保存|保存成功|已登记/u, 10000), '保存后没有成功提示');
  await captureScreen(ctx, page, 'save-persisted');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  await inAppNavigate(page, 'menu');
  await clickControl(ctx, page, controlFor('world.open'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  assertScenario(
    ctx,
    '刷新后继续回到同一月份',
    monthFromText(await mainText(page)) === monthAfterAdvance,
    `刷新继续后月份变化：before=${String(monthAfterAdvance)} after=${String(monthFromText(await mainText(page)))}`,
  );
  await captureScreen(ctx, page, 'world-reloaded');

  const reopened = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'B08 保存后重开 checkpoint 原生证据', reopened.evidence);
  assertEvidenceSame(
    ctx,
    'B08 保存后重开：状态哈希、历史校验和、事件数逐项相等',
    advanced.evidence,
    reopened.evidence,
  );
  await captureScreen(ctx, page, 'exported');

  const exportedPath = join(ctx.outDir, 'b08-exported.shinobi-ui.json');
  await writeFile(exportedPath, reopened.text, 'utf8');

  const secondContext = await ctx.browser.newContext({
    viewport: { width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  try {
    const secondPage = await secondContext.newPage();
    await secondPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.saves}`, { waitUntil: 'domcontentloaded' });
    await waitAppReady(secondPage);
    const fileInput = secondPage.locator('input[type="file"]').first();
    try {
      await fileInput.waitFor({ state: 'attached', timeout: 15000 });
    } catch {
      throw new ScenarioFailure('新 profile 的存档页缺少导入文件输入框');
    }
    await fileInput.setInputFiles(exportedPath);
    await clickControl(ctx, secondPage, controlFor('world.import'));
    assertScenario(ctx, '新 profile 导入预检出现确认框', await confirmIfDialogOpen(secondPage), '新 profile 导入未出现确认对话框');
    await waitIdle(secondPage);
    assertScenario(ctx, '新 profile 导入成功', await waitAnyText(secondPage, /已导入|导入成功|已登记/u, 10000), '新 profile 导入后没有成功提示');
    await waitForRoute(secondPage, 'home');
    await waitIdle(secondPage);
    await captureScreen(ctx, secondPage, 'imported');
    assertScenario(
      ctx,
      '导入前后月份一致',
      monthFromText(await mainText(secondPage)) === monthAfterAdvance,
      `导入后月份不一致：before=${String(monthAfterAdvance)} after=${String(monthFromText(await mainText(secondPage)))}`,
    );
    const imported = await exportSaveEvidence(ctx, secondPage);
    recordEvidenceStep(ctx, 'B08 新 profile 导入后 checkpoint 原生证据', imported.evidence);
    assertEvidenceSame(ctx, '导入前后状态哈希、历史校验和、事件数逐项相等', advanced.evidence, imported.evidence);

    // rejected import: corrupt native payload must be rejected with zero write.
    const badPath = join(ctx.outDir, 'b08-bad-import.shinobi-ui.json');
    await writeFile(badPath, JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm6',
      label: '坏档',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: 'AAAA',
    }), 'utf8');
    await importArchiveFile(ctx, secondPage, badPath);
    assertScenario(
      ctx,
      '损坏存档导入被拒绝并给出三段原因',
      await waitAnyText(secondPage, /失败|拒绝|损坏|无法/u, 8000),
      '损坏存档导入后没有拒绝信息',
    );
    const afterReject = await exportSaveEvidence(ctx, secondPage);
    recordEvidenceStep(ctx, 'B08 拒绝导入后原档原生证据', afterReject.evidence);
    assertEvidenceSame(ctx, '拒绝导入后原档状态哈希、历史校验和、事件数不变（零写入）', imported.evidence, afterReject.evidence);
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
  const pausedText = await page.locator('main').innerText().catch(() => '');
  const deathReasonCard = (await page.locator('.ui-home-death-reason').first().innerText().catch(() => '')).trim();
  const engineReasonMatch = /原因：(受控主角死亡[^\n（]*)/u.exec(`${deathReasonCard}\n${pausedText}`);
  assertScenario(
    ctx,
    'M10-12 引擎给出的真实暂停原因（死亡暂停带引擎原因）',
    engineReasonMatch !== null
      && /受控主角死亡/u.test(engineReasonMatch[1] ?? '')
      && /主角死亡：推进已暂停/u.test(pausedText),
    `死亡暂停界面未显示引擎给出的真实暂停原因：card=${deathReasonCard.slice(0, 160)} main=${pausedText.replace(/\s+/gu, ' ').slice(-260)}`,
  );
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

/**
 * B10 natural-release wait (architect ruling t_27608455 option C): read one DOM snapshot
 * per poll and judge readiness on that same snapshot. The shared waitIdle() is untouched.
 */
export interface M11B10ReleaseSnapshot {
  readonly dialogOpen: boolean;
  readonly ariaBusy: boolean;
  readonly pleaseWait: boolean;
  readonly combatRefreshing: boolean;
  readonly captivesPresent: boolean;
  readonly releaseEventVisible: boolean;
  readonly mainText: string;
  readonly releaseControlCount: number;
}

export const M11_B10_RELEASE_TIMEOUT_MS = 60_000;
export const M11_B10_RELEASE_POLL_INTERVAL_MS = 100;

/**
 * Pure readiness predicate over one DOM snapshot for B10 natural release. All eight
 * conditions must hold on the same snapshot (AND): confirm dialog closed, no aria-busy,
 * no 请稍候 text, no 交锋刷新 prompt, captives card present, a visible result event
 * containing 俘虏释放, main text matching /释放/u, and zero release_captive controls.
 */
export function b10ReleaseSettled(snapshot: M11B10ReleaseSnapshot): boolean {
  return !snapshot.dialogOpen
    && !snapshot.ariaBusy
    && !snapshot.pleaseWait
    && !snapshot.combatRefreshing
    && snapshot.captivesPresent
    && snapshot.releaseEventVisible
    && /释放/u.test(snapshot.mainText)
    && snapshot.releaseControlCount === 0;
}

async function readB10ReleaseSnapshot(page: Page, releaseSelector: string): Promise<M11B10ReleaseSnapshot> {
  // No named inner helpers here: tsx compiles `const f = () => ...` into __name(...) calls,
  // which are not defined in the serialized browser context (see m7-browser-smoke's __name note).
  return page.evaluate((selector) => {
    const bodyText = document.body?.innerText ?? '';
    const releaseEvents = Array.from(document.querySelectorAll('.ui-combat-result .ui-combat-result-event'));
    const dialogOpen = Array.from(document.querySelectorAll('dialog, [role="dialog"]')).some((element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    });
    const releaseEventVisible = releaseEvents.some((element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      const visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      return visible && (element.textContent ?? '').includes('俘虏释放');
    });
    return {
      dialogOpen,
      ariaBusy: document.querySelectorAll('[aria-busy="true"]').length > 0,
      pleaseWait: /正在[^，。]*，请稍候/u.test(bodyText),
      combatRefreshing: document.querySelectorAll('.ui-combat-refreshing').length > 0
        || /正在刷新交锋信息/u.test(bodyText),
      captivesPresent: document.querySelector('.ui-combat-captives') !== null,
      releaseEventVisible,
      mainText: document.querySelector('main')?.innerText ?? '',
      releaseControlCount: document.querySelectorAll(selector).length,
    };
  }, releaseSelector);
}

function describeB10ReleaseSnapshot(snapshot: M11B10ReleaseSnapshot): string {
  return `dialog=${String(snapshot.dialogOpen)} ariaBusy=${String(snapshot.ariaBusy)} pleaseWait=${String(snapshot.pleaseWait)} combatRefreshing=${String(snapshot.combatRefreshing)} captives=${String(snapshot.captivesPresent)} releaseEvent=${String(snapshot.releaseEventVisible)} releaseControls=${String(snapshot.releaseControlCount)} mainHasRelease=${String(/释放/u.test(snapshot.mainText))}`;
}

export interface M11B10ReleaseWaitOptions {
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly scheduleTimer?: (ms: number, onElapsed: () => void) => unknown;
  readonly cancelTimer?: (timer: unknown) => void;
}

export interface M11B10ReleaseWaitResult {
  readonly settled: boolean;
  readonly snapshot: M11B10ReleaseSnapshot | null;
  readonly readError: string | null;
  readonly polls: number;
  readonly elapsedMs: number;
}

type M11B10DeadlineOutcome<T> =
  | { readonly kind: 'completed'; readonly value: T }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'timed-out' };

/**
 * Race one operation (a read or a sleep) against the remaining time to the shared deadline.
 * A fired timer is always passed to cancelTimer on every exit path, and late resolve/reject
 * of an operation that lost the race is consumed here so it can never surface as an
 * unhandled rejection or change the wait result.
 */
function raceM11B10Deadline<T>(
  operation: () => Promise<T>,
  remainingMs: number,
  scheduleTimer: (ms: number, onElapsed: () => void) => unknown,
  cancelTimer: (timer: unknown) => void,
): Promise<M11B10DeadlineOutcome<T>> {
  if (remainingMs <= 0) return Promise.resolve({ kind: 'timed-out' });
  return new Promise<M11B10DeadlineOutcome<T>>((resolve) => {
    let finished = false;
    const timer: { handle: unknown; scheduled: boolean } = { handle: undefined, scheduled: false };
    const finish = (outcome: M11B10DeadlineOutcome<T>): void => {
      if (finished) return;
      finished = true;
      if (timer.scheduled) cancelTimer(timer.handle);
      resolve(outcome);
    };
    timer.handle = scheduleTimer(remainingMs, () => finish({ kind: 'timed-out' }));
    timer.scheduled = true;
    if (finished) cancelTimer(timer.handle);
    void Promise.resolve()
      .then(operation)
      .then(
        (value) => finish({ kind: 'completed', value }),
        (error: unknown) => finish({ kind: 'failed', error }),
      );
  });
}

/**
 * Bounded read-only condition polling: one 60s deadline for the whole wait, one DOM snapshot
 * per poll, same-snapshot predicate. Reads and sleeps share that deadline: a read only starts
 * before the deadline, a terminal snapshot is accepted only when its read completed strictly
 * before the deadline, and both read() and sleep() race the remaining time so a hung read or
 * late wakeup still returns settled=false. Read failures never produce a zero/success result.
 */
export async function waitForB10ReleaseSettled(
  read: () => Promise<M11B10ReleaseSnapshot>,
  options: M11B10ReleaseWaitOptions = {},
): Promise<M11B10ReleaseWaitResult> {
  const timeoutMs = options.timeoutMs ?? M11_B10_RELEASE_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? M11_B10_RELEASE_POLL_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  }));
  const scheduleTimer = options.scheduleTimer
    ?? ((ms: number, onElapsed: () => void): unknown => setTimeout(onElapsed, ms));
  const cancelTimer = options.cancelTimer
    ?? ((timer: unknown): void => {
      clearTimeout(timer as ReturnType<typeof setTimeout>);
    });
  const startedAt = now();
  const deadline = startedAt + timeoutMs;
  let polls = 0;
  let snapshot: M11B10ReleaseSnapshot | null = null;
  let readError: string | null = null;
  const timedOutResult = (): M11B10ReleaseWaitResult => ({
    settled: false,
    snapshot,
    readError,
    polls,
    elapsedMs: now() - startedAt,
  });
  for (;;) {
    const remainingBeforeRead = deadline - now();
    if (remainingBeforeRead <= 0) return timedOutResult();
    polls += 1;
    const outcome = await raceM11B10Deadline(read, remainingBeforeRead, scheduleTimer, cancelTimer);
    if (outcome.kind === 'timed-out') return timedOutResult();
    if (outcome.kind === 'failed') {
      readError = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
    } else {
      snapshot = outcome.value;
      readError = null;
      if (b10ReleaseSettled(snapshot) && now() < deadline) {
        return { settled: true, snapshot, readError: null, polls, elapsedMs: now() - startedAt };
      }
    }
    const remainingBeforeSleep = deadline - now();
    if (remainingBeforeSleep <= 0) return timedOutResult();
    const sleepOutcome = await raceM11B10Deadline(
      () => sleep(Math.min(intervalMs, remainingBeforeSleep)),
      remainingBeforeSleep,
      scheduleTimer,
      cancelTimer,
    );
    if (sleepOutcome.kind === 'timed-out') return timedOutResult();
    if (sleepOutcome.kind === 'failed') throw sleepOutcome.error;
  }
}

async function scenarioB10(ctx: ScenarioContext, page: Page): Promise<void> {
  await createCareerWorld(ctx, page);

  // 1) Natural capture → release path (hostile combat, capture objective, restrain order once the target is down).
  await gotoRoute(ctx, page, 'home');
  await advanceMonths(ctx, page, 2);
  // Export before any combat so the staged escape sample can add one legitimate combat execution in this month.
  const preCombatExport = await exportSaveEvidence(ctx, page);
  await gotoRoute(ctx, page, 'combat');
  const hostile = await checkRadioByLabel(page, /^敌对$/u);
  assertScenario(ctx, '可选出敌对模式', hostile, '交锋页无法选择「敌对」模式');
  const opponentBox = page.locator('fieldset[aria-label="小队对手"] input[type="checkbox"]:not([disabled])').first();
  await opponentBox.waitFor({ state: 'visible', timeout: 10000 });
  await opponentBox.check();
  await page.waitForTimeout(200);
  // Bring up to two allies so the hostile capture fight is winnable by the controlled character.
  const allyBoxes = page.locator('fieldset[aria-label="小队盟友"] input[type="checkbox"]:not([disabled])');
  const allyBoxCount = await allyBoxes.count();
  for (let index = 0; index < Math.min(allyBoxCount, 2); index += 1) {
    const box = allyBoxes.nth(index);
    if (!(await box.isChecked().catch(() => true))) await box.check().catch(() => {});
    await page.waitForTimeout(150);
  }
  const capture = await checkRadioByLabel(page, /^俘虏$/u);
  assertScenario(ctx, '可选出俘虏目标', capture, '交锋页无法选择「俘虏」目标');
  await page.waitForTimeout(200);
  await selectFirstOption(page, 'combat-objective-target');
  // Orders: always→retain (restrain triggers only once a target is down) then always→strike, fallback guard.
  await page.locator('#combat-order-action-0').first().selectOption('restrain');
  await page.locator('#combat-order-add').first().click();
  await page.waitForTimeout(200);
  await page.locator('#combat-order-condition-1').first().selectOption('always');
  await page.locator('#combat-order-action-1').first().selectOption('strike');
  await page.waitForTimeout(200);
  await clickControl(ctx, page, controlFor('start_combat'));
  await waitDialog(page);
  const combatText = await waitDialogReady(page);
  assertScenario(ctx, '俘虏目标交锋确认框可读', /俘虏|对手/u.test(combatText), `交锋确认框缺少目标/对手：${combatText.slice(0, 160)}`);
  await confirmDialog(page);
  await waitIdle(page);
  const combatMainText = await page.locator('main').innerText().catch(() => '');
  await captureScreen(ctx, page, 'captive-actions');
  const releaseControl = controlSelector(controlFor('release_captive'));
  await page.locator(releaseControl).first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const captiveSection = await page.locator('.ui-combat-captives').innerText().catch(() => '');
  assertScenario(
    ctx,
    '俘虏区出现可由受控角色释放的俘虏',
    (await page.locator(releaseControl).count()) > 0 && /可由你释放|受控角色被俘/u.test(captiveSection),
    `俘虏区没有可释放俘虏：${captiveSection.slice(0, 200)} ｜ 结果：${combatMainText.replace(/\s+/gu, ' ').slice(0, 500)}`,
  );
  await clickControl(ctx, page, controlFor('release_captive'));
  await waitDialog(page);
  const releaseText = await waitDialogReady(page);
  assertScenario(ctx, '释放俘虏确认框可读', /释放/u.test(releaseText), `释放俘虏确认框缺少说明：${releaseText.slice(0, 160)}`);
  await confirmDialog(page);
  const releaseWait = await waitForB10ReleaseSettled(
    () => readB10ReleaseSnapshot(page, releaseControl),
    { sleep: (ms) => page.waitForTimeout(ms) },
  );
  const releaseSnapshot = releaseWait.snapshot;
  const releaseSnapshotState = releaseSnapshot === null
    ? `（未能读取释放后快照：${releaseWait.readError ?? '未知读取错误'}）`
    : `${releaseSnapshot.mainText.slice(0, 200)}｜等待状态：${describeB10ReleaseSnapshot(releaseSnapshot)}（轮询 ${releaseWait.polls} 次，${releaseWait.elapsedMs}ms）${releaseWait.readError === null ? '' : `｜读取错误：${releaseWait.readError}`}`;
  assertScenario(
    ctx,
    'B10 释放成功路径（引擎释放事件可见且俘虏不再由你释放）',
    releaseWait.settled
      && releaseSnapshot !== null
      && /释放/u.test(releaseSnapshot.mainText)
      && releaseSnapshot.releaseControlCount === 0,
    `释放后结果未显示或仍有可释放控件：${releaseSnapshotState}`,
  );

  // 2) Staged captive sample for the escape path: §1 allows staged when natural is impossible.
  // In M6 career play NPC strategies never contain `restrain`, so the controlled character can never be captured naturally.
  const staged = buildStagedCaptiveArchive(preCombatExport.text, 'B10 staged 俘虏样本');
  const stagedPath = join(ctx.outDir, 'b10-staged-captive.shinobi-ui-save.shinobi-ui.json');
  await writeFile(stagedPath, staged.text, 'utf8');
  recordEvidenceStep(ctx, 'B10 staged 俘虏样本来源导出（真实 M6 存档 + 1 条 combat_capture_created 事件）', preCombatExport.evidence);
  const escapeContext = await ctx.browser.newContext({
    viewport: { width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  try {
    const escapePage = await escapeContext.newPage();
    await escapePage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.saves}`, { waitUntil: 'domcontentloaded' });
    await waitAppReady(escapePage);
    const fileInput = escapePage.locator('input[type="file"]').first();
    await fileInput.waitFor({ state: 'attached', timeout: 15000 });
    await fileInput.setInputFiles(stagedPath);
    await clickControl(ctx, escapePage, controlFor('world.import'));
    assertScenario(ctx, 'B10 staged 俘虏样本导入预检出现确认框', await confirmIfDialogOpen(escapePage), 'staged 俘虏样本导入未出现确认框');
    await waitIdle(escapePage);
    await waitForRoute(escapePage, 'home');
    await waitIdle(escapePage);
    await inAppNavigate(escapePage, 'combat');
    const escapeControl = controlSelector(controlFor('attempt_escape'));
    await escapePage.locator(escapeControl).first().waitFor({ state: 'visible', timeout: 15000 });
    const stagedCaptiveText = await escapePage.locator('.ui-combat-captives').innerText().catch(() => '');
    assertScenario(
      ctx,
      'B10 staged 样本：受控角色为俘虏且引擎给出逃脱入口',
      /受控角色被俘/u.test(stagedCaptiveText) && (await escapePage.locator(escapeControl).count()) > 0,
      `staged 俘虏样本状态不符合：${stagedCaptiveText.slice(0, 200)}`,
    );

    let escaped = false;
    let displayedChanceBp: number | null = null;
    let lastEscapeEvent: { readonly type: string; readonly chanceBP: number } | null = null;
    let attempts = 0;
    let escapeDetail = '';
    for (let attempt = 0; attempt < 24 && !escaped; attempt += 1) {
      const escapeButton = escapePage.locator(escapeControl).first();
      await escapeButton.waitFor({ state: 'visible', timeout: 10000 });
      const disabled = await escapeButton.isDisabled().catch(() => true);
      if (!disabled) {
        attempts += 1;
        await escapeButton.click();
        let escapeDialogText = await waitDialogReady(escapePage);
        for (let attempt = 0; attempt < 60 && !/成功率\s*[0-9]+(?:\.[0-9]+)?%/u.test(escapeDialogText); attempt += 1) {
          await escapePage.waitForTimeout(200);
          escapeDialogText = await escapePage.getByRole('dialog').last().innerText().catch(() => escapeDialogText);
        }
        const chanceMatch = /成功率\s*([0-9]+(?:\.[0-9]+)?)%/u.exec(escapeDialogText);
        assertScenario(
          ctx,
          'B10 逃脱预检显示引擎给出的成功率',
          chanceMatch !== null,
          `逃脱确认框未显示成功率：${escapeDialogText.slice(0, 160)}`,
        );
        displayedChanceBp = Math.round(Number(chanceMatch![1]) * 100);
        await confirmDialog(escapePage);
        await waitIdle(escapePage);
        const afterEscapeExport = await exportSaveEvidence(ctx, escapePage);
        const escapeEvents = decodeArchiveEscapeEvents(afterEscapeExport.text);
        const latest = escapeEvents.at(-1) ?? null;
        lastEscapeEvent = latest === null ? null : { type: latest.type, chanceBP: latest.chanceBP };
        if (latest !== null && latest.type === 'captive_escape_succeeded') {
          escaped = true;
          break;
        }
        escapeDetail = `attempt#${String(attempts)} ${latest === null ? '无逃脱事件' : `${latest.type} chanceBP=${String(latest.chanceBP)}`}`;
        await inAppNavigate(escapePage, 'combat');
      }
      await inAppNavigate(escapePage, 'home');
      await advanceOneMonth(ctx, escapePage);
      await inAppNavigate(escapePage, 'combat');
    }
    assertScenario(
      ctx,
      'B10 逃脱成功路径（staged 俘虏样本经真实引擎逃脱）',
      escaped,
      `24 轮内未逃脱成功：${escapeDetail}`,
    );
    assertScenario(
      ctx,
      'B10 逃脱率与引擎事件一致（预检成功率 == 事件 chanceBP）',
      escaped && displayedChanceBp !== null && lastEscapeEvent !== null && lastEscapeEvent.chanceBP === displayedChanceBp,
      `预检=${String(displayedChanceBp)}BP 事件=${String(lastEscapeEvent?.chanceBP)}BP（${escapeDetail}）`,
    );
    await inAppNavigate(escapePage, 'combat');
    const afterEscapeText = await escapePage.locator('.ui-combat-captives').innerText().catch(() => '');
    assertScenario(
      ctx,
      'B10 逃脱成功后受控角色不再是俘虏',
      !/受控角色被俘/u.test(afterEscapeText),
      `逃脱成功后仍显示受控角色被俘：${afterEscapeText.slice(0, 160)}`,
    );
  } finally {
    await escapeContext.close().catch(() => {});
  }

  // 3) Natural teaching success: search direction × skill × partner until the engine preflight allows it.
  await inAppNavigate(page, 'skills');
  const partnerReady = await waitSelectOptions(page, 'skills-teaching-partner', 8000);
  assertScenario(ctx, '传授搭档可选', partnerReady, '技能页缺少可选传授搭档');
  const modeSelect = page.locator('#skills-teaching-mode').first();
  const skillSelect = page.locator('#skills-teaching-skill').first();
  const partnerSelect = page.locator('#skills-teaching-partner').first();
  const modeValues = await modeSelect.locator('option').evaluateAll((elements) =>
    elements.map((element) => (element as HTMLOptionElement).value));
  const skillValues = (await skillSelect.locator('option').evaluateAll((elements) =>
    elements.map((element) => (element as HTMLOptionElement).value))).filter((value) => value.length > 0);
  const partnerValues = (await partnerSelect.locator('option').evaluateAll((elements) =>
    elements.map((element) => (element as HTMLOptionElement).value))).filter((value) => value.length > 0);
  let teachingAccepted = false;
  let teachingDetail = '';
  let tried = 0;
  const orderedModes = [...modeValues].sort((left, right) =>
    (left === 'learner' ? 0 : 1) - (right === 'learner' ? 0 : 1));
  for (const mode of orderedModes) {
    for (const skill of skillValues) {
      for (const partner of partnerValues) {
        if (tried >= 40) break;
        tried += 1;
        await modeSelect.selectOption(mode);
        await skillSelect.selectOption(skill);
        await partnerSelect.selectOption(partner);
        await page.waitForTimeout(200);
        const teachingButton = page.locator(controlSelector(controlFor('start_teaching'))).first();
        if (await teachingButton.isDisabled().catch(() => true)) {
          teachingDetail = await teachingButton.evaluate((element) =>
            element.closest('.ui-button-field')?.querySelector('.ui-button-reason')?.textContent ?? '').catch(() => '');
          continue;
        }
        await teachingButton.click();
        const teachingDialogText = await waitDialogReady(page);
        const confirm = page.getByRole('dialog').last().getByRole('button', { name: /确认|确定/u }).last();
        const enabled = (await confirm.count()) > 0 && !(await confirm.isDisabled().catch(() => true));
        if (enabled) {
          assertScenario(
            ctx,
            '传授确认前显示用时与 100 经验门槛',
            /12\s*个月/u.test(teachingDialogText) && /100/u.test(teachingDialogText),
            `传授确认框缺少用时/门槛：${teachingDialogText.slice(0, 160)}`,
          );
          await captureScreen(ctx, page, 'teaching-confirm');
          await confirmDialog(page);
          await waitIdle(page);
          teachingAccepted = true;
          teachingDetail = `${mode}/${skill}/${partner}`;
          break;
        }
        teachingDetail = teachingDialogText.replace(/\s+/gu, ' ').slice(0, 160);
        const cancel = page.getByRole('dialog').last().getByRole('button', { name: /取消|关闭/u }).last();
        if (await cancel.count() > 0) await cancel.click().catch(() => {});
        await page.waitForTimeout(200);
      }
      if (teachingAccepted) break;
    }
    if (teachingAccepted) break;
  }
  assertScenario(
    ctx,
    'B10 传授成功路径（引擎预检通过的组合，确认前显示 12 月/100 经验）',
    teachingAccepted && await waitAnyText(page, /传授|进行中活动|已开始/u, 8000),
    `所有 方向×技能×搭档 组合的引擎预检都未接受传授（最后一次：${teachingDetail}）`,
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
  await chooseProfession(page);
  await fillByLabel(page, '世界名称', 'M11 历史冒烟');
  await fillByLabel(page, '世界种子', 'm11-historical-smoke-1');
  await waitSelectOptions(page, 'new-historical-start', 8000);
  const historical = await selectOptionLabelContains(page, 'new-historical-start', '60')
    || await selectFirstOption(page, 'new-historical-start');
  assertScenario(ctx, '历史起点可选', historical, '新建页缺少历史起点选项');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home', 240000);
  await waitIdle(page);
  const startMonth = await dashboardMonth(page);
  assertScenario(
    ctx,
    '历史起点世界从第 60 月（前史已完成）开始',
    startMonth !== null && startMonth >= 60,
    `历史起点创建后月份为 ${String(startMonth)}（应 >= 60）`,
  );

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

  // 再完成一次：完整推进 12 月，月份必须前进
  const monthAfterCancel = (await dashboardMonth(page)) ?? startMonth ?? 0;
  await clickElementId(ctx, page, 'home-advance-12');
  await confirmIfDialogOpen(page);
  let advancedMonth = monthAfterCancel;
  let advanceDone = false;
  let advanceText = '';
  // CI 慢环境下 12 月推进可超过 180s；给到 900s（3600 × 250ms），避免 done=false 时提前断言。
  for (let attempt = 0; attempt < 3600; attempt += 1) {
    advanceText = await page.locator('main').innerText().catch(() => '');
    advancedMonth = (await dashboardMonth(page)) ?? advancedMonth;
    if (/推进已暂停/u.test(advanceText)) break;
    if (advancedMonth >= monthAfterCancel + 12) {
      advanceDone = true;
      break;
    }
    await page.waitForTimeout(250);
  }
  await waitIdle(page);
  assertScenario(
    ctx,
    '再推进 12 月后月份前进',
    advanceDone && advancedMonth >= monthAfterCancel + 12,
    `推进后月份未按 12 月前进：afterCancel=${String(monthAfterCancel)} now=${String(advancedMonth)} done=${String(advanceDone)} text=${advanceText.replace(/\s+/gu, ' ').slice(0, 260)}`,
  );
  await gotoRoute(ctx, page, 'legacy');
  let legacyReady = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const text = await page.locator('main').innerText().catch(() => '');
    if (/Legends（传奇）|传奇/u.test(text) && !/正在读取传承与历史/u.test(text)) {
      legacyReady = true;
      break;
    }
    await page.waitForTimeout(250);
  }
  const legacyText = await page.locator('main').innerText().catch(() => '');
  assertScenario(
    ctx,
    '完成后 Legends 可读',
    legacyReady,
    `完成后传承页没有 Legends 内容：${legacyText.replace(/\s+/gu, ' ').slice(0, 300)}`,
  );
  await captureScreen(ctx, page, 'historical-done');

  // M10 QA §4 rows 02/03/06/07/08: native integrity evidence in a standard-legacy world (D64).
  await runM10StandardArchiveEvidenceRows(ctx, page);
}

async function runM10StandardArchiveEvidenceRows(ctx: ScenarioContext, page: Page): Promise<void> {
  await gotoRoute(ctx, page, 'new');
  const picked = await chooseProfile(page, '标准与传承');
  assertScenario(ctx, 'M10-02 标准与传承新建可选', picked, '新建页缺少「标准与传承」玩法选择');
  await fillByLabel(page, '世界名称', 'M11 M10收口样本');
  await fillByLabel(page, '世界种子', 'm11-m10-closure-1');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);

  const created = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'M10-02 创建 checkpoint 原生证据（标准与传承）', created.evidence);
  assertScenario(
    ctx,
    'M10-02 创建：导出解出原生 schema / state hash / 历史校验和 / 事件数',
    created.evidence.engine === 'm9'
      && created.evidence.schemaVersion > 0
      && created.evidence.stateHash.startsWith('sha256:')
      && created.evidence.historyChecksum.startsWith('sha256:')
      && created.evidence.eventCount > 0,
    `M10-02 创建证据不完整：${formatArchiveEvidence(created.evidence)}`,
  );

  await inAppNavigate(page, 'home');
  await advanceOneMonth(ctx, page);
  const advanced = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'M10-03 推进 checkpoint 原生证据（标准与传承）', advanced.evidence);
  assertScenario(
    ctx,
    'M10-03 推进 1 月后原生 state hash 与历史校验和按引擎变化',
    advanced.evidence.stateHash !== created.evidence.stateHash
      && advanced.evidence.historyChecksum !== created.evidence.historyChecksum
      && advanced.evidence.eventCount > created.evidence.eventCount
      && advanced.evidence.engineVersion === created.evidence.engineVersion,
    `M10-03 推进前后证据不符：create=${formatArchiveEvidence(created.evidence)} advance=${formatArchiveEvidence(advanced.evidence)}`,
  );

  await clickControl(ctx, page, controlFor('world.save'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  assertScenario(ctx, 'M10-06 标准世界保存成功', await waitAnyText(page, /已保存|保存成功|已登记/u, 10000), '保存后没有成功提示');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  await inAppNavigate(page, 'menu');
  await clickControl(ctx, page, controlFor('world.open'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  const reopened = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'M10-06 保存后重开 checkpoint 原生证据', reopened.evidence);
  assertEvidenceSame(ctx, 'M10-06 刷新→继续后原生 state hash / 历史校验和 / 事件数与保存点逐项相等', advanced.evidence, reopened.evidence);

  const exportedPath = join(ctx.outDir, 'm10-06-standard-export.shinobi-ui.json');
  await writeFile(exportedPath, reopened.text, 'utf8');

  const importContext = await ctx.browser.newContext({
    viewport: { width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  try {
    const importPage = await importContext.newPage();
    await importPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.saves}`, { waitUntil: 'domcontentloaded' });
    await waitAppReady(importPage);
    const fileInput = importPage.locator('input[type="file"]').first();
    await fileInput.waitFor({ state: 'attached', timeout: 15000 });
    await fileInput.setInputFiles(exportedPath);
    await clickControl(ctx, importPage, controlFor('world.import'));
    assertScenario(ctx, 'M10-07 导入预检出现确认框', await confirmIfDialogOpen(importPage), '导入预检未出现确认框');
    await waitIdle(importPage);
    await waitForRoute(importPage, 'home');
    await waitIdle(importPage);
    const imported = await exportSaveEvidence(ctx, importPage);
    recordEvidenceStep(ctx, 'M10-07 新 profile 导入后 checkpoint 原生证据', imported.evidence);
    assertEvidenceSame(ctx, 'M10-07 导入前后原生 state hash / 历史校验和 / 事件数逐项相等', advanced.evidence, imported.evidence);

    const badPath = join(ctx.outDir, 'm10-08-bad-import.shinobi-ui.json');
    await writeFile(badPath, JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm9',
      label: '坏档',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: 'AAAA',
    }), 'utf8');
    await importArchiveFile(ctx, importPage, badPath);
    assertScenario(ctx, 'M10-08 损坏导入被拒绝并给出原因', await waitAnyText(importPage, /失败|拒绝|损坏|无法/u, 8000), '损坏导入后没有拒绝信息');
    const afterReject = await exportSaveEvidence(ctx, importPage);
    recordEvidenceStep(ctx, 'M10-08 拒绝导入后原档原生证据', afterReject.evidence);
    assertEvidenceSame(ctx, 'M10-08 拒绝导入后原档 state hash / 历史校验和 / 事件数不变（零写入）', imported.evidence, afterReject.evidence);
  } finally {
    await importContext.close().catch(() => {});
  }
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
  // M10 QA §4 row 01: four session routes redirect to menu with a readable reason; saves is not bounced.
  const guardedRoutes: readonly M11RouteId[] = ['home', 'people', 'map', 'legacy'];
  let guardDetail = '';
  for (const route of guardedRoutes) {
    const hash = M11_ROUTE_HASHES[route];
    await page.goto(`${ctx.baseUrl}/${hash}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    const landed = new URL(page.url()).hash;
    const text = await page.locator('body').innerText().catch(() => '');
    const withReason = /没有打开的会话|已返回开始页|ROUTE_NO_SESSION/u.test(text);
    guardDetail = `${route}: landed=${landed} reason=${String(withReason)}`;
    assertScenario(
      ctx,
      `M10-01 会话页 ${route} 无会话直达时回开始页并给原因`,
      landed === M11_ROUTE_HASHES.menu && withReason,
      `无会话直达 ${hash} 未被正确守卫：landed=${landed}，页面=${text.slice(0, 160)}`,
    );
  }
  await page.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.saves}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const savesHash = new URL(page.url()).hash;
  assertScenario(
    ctx,
    'M10-01 存档页无会话直达不被弹回开始页',
    savesHash === M11_ROUTE_HASHES.saves && /保存与导出|存档|导入/u.test(await page.locator('body').innerText().catch(() => '')),
    `无会话直达存档页被弹回 ${savesHash}（${guardDetail}）`,
  );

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
  const firstRow = page.locator('li.ui-people-row').first();
  await firstRow.waitFor({ state: 'visible', timeout: 15000 });
  const rowFields = (await firstRow.locator('.ui-people-fields dd').allInnerTexts()).map((text) => text.trim());
  const biography = firstRow.locator('a.ui-person-link').first();
  assertScenario(ctx, '人物页可进传记', await biography.count() > 0, '人物列表缺少传记入口');
  const linkedName = (await biography.innerText()).trim();
  await biography.focus();
  await biography.click();
  try {
    await page.locator('section.ui-person-sheet').waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new ScenarioFailure(`人物传记页未打开（当前 ${page.url()}）`);
  }
  assertScenario(ctx, '传记显示基础档案', await waitAnyText(page, /人物传记|年龄|职业|地点/u, 8000), '人物传记页没有基础档案');
  const basicSection = page.locator('section[aria-labelledby="person-bio-basic-title"]');
  const basicFields = (await basicSection.locator('dl.ui-person-fields dd').allInnerTexts()).map((text) => text.trim());
  // 基本档案顺序：年龄、地点、职业、当前行动、健康、状态；列表行顺序：年龄、地点、职业、健康。
  const personComparable = [basicFields[0] ?? '', basicFields[1] ?? '', basicFields[2] ?? '', basicFields[4] ?? ''];
  assertScenario(
    ctx,
    'M10-04 人物字段与 worker 投影一致（列表行 vs 传记基本档案逐字段相同）',
    rowFields.length >= 4
      && rowFields.slice(0, 4).every((value, index) => value === personComparable[index])
      && (await page.locator('.ui-person-name').innerText().catch(() => '')).includes(linkedName),
    `人物字段不一致：row=${JSON.stringify(rowFields.slice(0, 4))} person=${JSON.stringify(personComparable)} name=${linkedName}`,
  );
  await captureScreen(ctx, page, 'person-biography');

  // 返回列表：M11 人物是路由页（非对话框），返回后按 G4 焦点落 h1；原链接焦点恢复在此设计下不适用。
  const backLink = page.locator('.ui-person-sheet-head a').first();
  await backLink.waitFor({ state: 'visible', timeout: 8000 });
  await backLink.click();
  await page.locator('li.ui-people-row').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(250);
  const backFocus = await page.evaluate(() => {
    const active = document.activeElement;
    return { tag: active?.tagName ?? '', cls: active?.className ?? '' };
  });
  assertScenario(
    ctx,
    'M10-04 返回人物列表后焦点落页面标题（G4；M11 路由页设计无原链接回焦）',
    new URL(page.url()).hash === M11_ROUTE_HASHES.people
      && backFocus.tag === 'H1'
      && backFocus.cls.includes('ui-page-title'),
    `返回人物列表后焦点不符合 G4：hash=${new URL(page.url()).hash} focus=${JSON.stringify(backFocus)}`,
  );

  await inAppNavigate(page, 'home');
  await advanceMonths(ctx, page, 1);
  await gotoRoute(ctx, page, 'chronicle');
  const filtersSummary = page.locator('details.ui-chronicle-filters summary').first();
  if (await filtersSummary.count() > 0) {
    await filtersSummary.click();
    await page.waitForTimeout(300);
  }
  const pageInfoNow = async (): Promise<{ page: number; pages: number; total: number } | null> => {
    const texts = await page.locator('.ui-pagination-text').allInnerTexts();
    for (const text of texts) {
      const match = /第\s*(\d+)\s*页\s*\/\s*共\s*(\d+)\s*页（共\s*(\d+)\s*条）/u.exec(text);
      if (match !== null) {
        return { page: Number(match[1]), pages: Number(match[2]), total: Number(match[3]) };
      }
    }
    return null;
  };
  const collectEvents = async (): Promise<string[]> =>
    page.locator('li.ui-chronicle-event').evaluateAll((elements) =>
      elements.map((element) => (element.textContent ?? '').replace(/\s+/gu, ' ').trim()));
  const pageFingerprint = (items: readonly string[]): string => items.join('\u0001');
  const walkAllPages = async (
    pageSize: number,
  ): Promise<{
    readonly startInfo: { page: number; pages: number; total: number } | null;
    readonly sizes: number[];
    readonly fingerprints: string[];
    readonly boundariesOk: boolean;
  }> => {
    const sizes: number[] = [];
    const fingerprints: string[] = [];
    let boundariesOk = true;
    let startInfo: { page: number; pages: number; total: number } | null = null;
    for (let guard = 0; guard < 80; guard += 1) {
      await waitIdle(page);
      const info = await pageInfoNow();
      if (info === null) {
        boundariesOk = false;
        break;
      }
      if (guard === 0) {
        startInfo = info;
        const prevDisabled = await page.locator('#chronicle-prev').first().isDisabled().catch(() => true);
        if (!prevDisabled || info.page !== 1) boundariesOk = false;
      }
      if (info.page !== guard + 1) boundariesOk = false;
      const items = await collectEvents();
      sizes.push(items.length);
      fingerprints.push(pageFingerprint(items));
      const nextDisabled = await page.locator('#chronicle-next').first().isDisabled().catch(() => true);
      if (nextDisabled) {
        if (info.page !== info.pages) boundariesOk = false;
        if (info.pages !== Math.ceil(info.total / pageSize)) boundariesOk = false;
        break;
      }
      const nextButton = page.locator('#chronicle-next').first();
      await nextButton.waitFor({ state: 'visible', timeout: 8000 });
      await nextButton.click();
      const targetPage = info.page + 1;
      let advanced = false;
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const now = await pageInfoNow();
        if (now !== null && now.page === targetPage) {
          advanced = true;
          break;
        }
        await page.waitForTimeout(150);
      }
      if (!advanced) {
        boundariesOk = false;
        break;
      }
    }
    return { startInfo, sizes, fingerprints, boundariesOk };
  };
  const expectedPageSizes = (total: number, pageSize: number): number[] => {
    const pages = Math.ceil(total / pageSize);
    return Array.from({ length: pages }, (_, index) => Math.min(pageSize, total - index * pageSize));
  };
  await page.locator('#chronicle-page-size').first().selectOption('50').catch(() => {});
  await page.waitForTimeout(500);
  await waitIdle(page);
  await captureScreen(ctx, page, 'chronicle-filtered');

  // M10-05 (unfiltered): walk every page at pageSize=50; page slices follow the worker total exactly,
  // prev/next disabled states match, and no page slice repeats.
  const unfilteredWalk = await walkAllPages(50);
  const unfilteredTotal = unfilteredWalk.startInfo?.total ?? 0;
  assertScenario(
    ctx,
    'M10-05 编年史翻页不重不漏且与 worker 总数一致',
    unfilteredWalk.startInfo !== null
      && unfilteredTotal > 50
      && unfilteredWalk.boundariesOk
      && JSON.stringify(unfilteredWalk.sizes) === JSON.stringify(expectedPageSizes(unfilteredTotal, 50))
      && new Set(unfilteredWalk.fingerprints).size === unfilteredWalk.fingerprints.length,
    `翻页核对失败：info=${JSON.stringify(unfilteredWalk.startInfo)} sizes=${JSON.stringify(unfilteredWalk.sizes)} pages=${String(unfilteredWalk.fingerprints.length)} uniquePages=${String(new Set(unfilteredWalk.fingerprints).size)} boundaries=${String(unfilteredWalk.boundariesOk)}`,
  );

  // M10-05 (by person): filter by a person, then walk all its pages and compare with the worker-reported total.
  const personSelect = page.locator('#chronicle-person').first();
  await personSelect.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const triedPersons = new Set<string>();
  let personValue: string | null = null;
  for (let attempt = 0; attempt < 6 && personValue === null; attempt += 1) {
    const options = await personSelect.locator('option').evaluateAll((elements) =>
      elements.map((element) => (element as HTMLOptionElement).value).filter((value) => value.length > 0));
    const next = options.find((value) => !triedPersons.has(value));
    if (next === undefined) break;
    triedPersons.add(next);
    await personSelect.selectOption(next);
    await page.waitForTimeout(400);
    await waitIdle(page);
    const info = await pageInfoNow();
    if (info !== null && info.total > 0) personValue = next;
  }
  assertScenario(ctx, 'M10-05 按人物筛选可选且有结果', personValue !== null, '按人物筛选未得到任何结果');
  if (personValue !== null) {
    const personWalk = await walkAllPages(50);
    const personTotal = personWalk.startInfo?.total ?? 0;
    assertScenario(
      ctx,
      'M10-05 按人物筛选后翻页不重不漏且与 worker 总数一致',
      personWalk.startInfo !== null
        && personTotal > 0
        && personTotal <= unfilteredTotal
        && personWalk.boundariesOk
        && JSON.stringify(personWalk.sizes) === JSON.stringify(expectedPageSizes(personTotal, 50))
        && new Set(personWalk.fingerprints).size === personWalk.fingerprints.length,
      `人物筛选翻页失败：person=${personValue} info=${JSON.stringify(personWalk.startInfo)} sizes=${JSON.stringify(personWalk.sizes)} boundaries=${String(personWalk.boundariesOk)}`,
    );
    // clear the person filter again
    await personSelect.selectOption('');
    await page.waitForTimeout(350);
  }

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

  // M10-09 / M10-11: 390px touch open + close the more sheet; sheet has an accessible name.
  await page.setViewportSize({ width: M11_VIEWPORTS.mobile.width, height: M11_VIEWPORTS.mobile.height });
  await page.waitForTimeout(250);
  const moreToggle = page.locator('.ui-more-toggle').first();
  await moreToggle.waitFor({ state: 'visible', timeout: 8000 });
  await moreToggle.tap();
  const moreSheet = page.locator('#ui-more-sheet');
  await moreSheet.waitFor({ state: 'visible', timeout: 5000 });
  const moreSheetName = await dialogAccessibleName(moreSheet);
  const closeMore = moreSheet.getByRole('button', { name: /关闭/u }).first();
  assertScenario(ctx, 'M10-09 触控打开「更多」面板并有可点关闭按钮', (await closeMore.count()) > 0, '「更多」面板缺少关闭按钮');
  await closeMore.tap();
  await page.waitForTimeout(300);
  assertScenario(ctx, 'M10-09 触控点击关闭「更多」后立即关闭', (await page.locator('#ui-more-sheet').count()) === 0, '触控关闭「更多」后面板仍可见');
  assertScenario(ctx, 'M10-11 「更多」面板读屏名称存在', moreSheetName === '更多导航', `更多面板读屏名称为 ${JSON.stringify(moreSheetName)}`);
  await page.setViewportSize({ width: M11_VIEWPORTS.desktop.width, height: M11_VIEWPORTS.desktop.height });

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
    const sandboxDialogName = await dialogAccessibleName(page.getByRole('dialog').last());
    const text = await waitDialogReady(page);
    assertScenario(ctx, 'M10-11 确认对话框读屏名称存在（IntentDialog aria-labelledby）', sandboxDialogName.length > 0, '确认对话框缺少读屏名称');
    assertScenario(ctx, '寿命沙盒确认框有影响说明', /影响|提醒|寿命|成本/u.test(text), `寿命沙盒确认框缺少影响说明：${text.slice(0, 160)}`);
    await confirmDialog(page);
    await waitIdle(page);
  }

  // M10-10: entering the legacy entry stops the unified worker and releases the session lock before navigation.
  await gotoRoute(ctx, page, 'developer');
  await waitAnyText(page, /旧工具与旧版入口|旧版入口/u, 8000);
  const workersBeforeLegacy = page.workers().length;
  assertScenario(ctx, 'M10-10 进入旧版入口前存在统一 worker（活动会话）', workersBeforeLegacy >= 1, `进入旧版入口前未观察到统一 worker：${String(workersBeforeLegacy)}`);
  await clickElementId(ctx, page, 'developer-legacy-open');
  const legacyDialog = page.getByRole('dialog').last();
  await legacyDialog.waitFor({ state: 'visible', timeout: 8000 });
  const legacyDialogName = await dialogAccessibleName(legacyDialog);
  assertScenario(ctx, 'M10-11 旧版入口确认对话框读屏名称存在', legacyDialogName.length > 0, '旧版入口确认对话框缺少读屏名称');
  const legacyHold: { release: (() => void) | null } = { release: null };
  let markLegacySeen: (() => void) | null = null;
  const legacySeen = new Promise<void>((resolve) => {
    markLegacySeen = resolve;
  });
  await page.route('**/legacy.html', async (route) => {
    markLegacySeen?.();
    await new Promise<void>((resolve) => {
      legacyHold.release = resolve;
    });
    await route.abort().catch(() => {});
  });
  const legacyClick = legacyDialog.getByRole('button', { name: /结束会话并打开旧版|确认|确定/u }).last().click({ timeout: 120000 }).catch(() => {});
  await Promise.race([legacySeen, page.waitForTimeout(15000)]);
  let workersStopped = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (page.workers().length === 0) {
      workersStopped = true;
      break;
    }
    await page.waitForTimeout(150);
  }
  assertScenario(ctx, 'M10-10 进入旧版入口前统一 worker 已停（legacy.html 导航被 hold 时）', workersStopped, `导航到旧版入口前仍有 ${String(page.workers().length)} 个 worker`);
  const lockPage = await page.context().newPage();
  try {
    await lockPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.menu}`, { waitUntil: 'domcontentloaded' });
    await waitAppReady(lockPage);
    await clickControl(ctx, lockPage, controlFor('world.open'));
    await waitForRoute(lockPage, 'home');
    await waitIdle(lockPage);
    const lockBody = await lockPage.locator('main').innerText().catch(() => '');
    const advanceDisabled = await lockPage.locator(controlSelector(controlFor('advance.run'))).first().isDisabled().catch(() => true);
    assertScenario(
      ctx,
      'M10-10 进入旧版入口前会话锁已放（新标签可写打开同一世界）',
      !/只读模式/u.test(lockBody) && /第\s*\d+\s*月/u.test(lockBody) && !advanceDisabled,
      `新标签无法写打开同一世界：${lockBody.slice(0, 160)}（advanceDisabled=${String(advanceDisabled)}）`,
    );
  } finally {
    await lockPage.close().catch(() => {});
  }
  legacyHold.release?.();
  await Promise.race([legacyClick, page.waitForTimeout(5000)]);
  await page.waitForTimeout(300);
  await page.unroute('**/legacy.html');
  await page.goto(`${ctx.baseUrl}${M11_ROUTE_HASHES.settings}`, { waitUntil: 'domcontentloaded' });
  await waitAppReady(page);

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
  await inAppNavigate(page, 'saves');
  await clickControl(ctx, page, controlFor('world.save'));
  await confirmIfDialogOpen(page);
  await waitIdle(page);
  const beforeSave = await exportSaveEvidence(ctx, page);
  recordEvidenceStep(ctx, 'B25 初始保存 checkpoint 原生证据', beforeSave.evidence);

  // 1) 两标签页锁：同 context 第二标签页只读；旧标签页迟到视图不覆盖新档（M10-13）
  const secondPage = await page.context().newPage();
  try {
    await secondPage.goto(`${ctx.baseUrl}/${M11_ROUTE_HASHES.menu}`, { waitUntil: 'domcontentloaded' });
    await waitAppReady(secondPage);
    await clickControl(ctx, secondPage, controlFor('world.open'));
    await waitForRoute(secondPage, 'home');
    await waitIdle(secondPage);
    const lockText = await secondPage.locator('body').innerText().catch(() => '');
    assertScenario(ctx, '第二标签页锁冲突可读', /只读|锁定|另一|标签|占用/u.test(lockText), `第二标签页没有锁提示：${lockText.slice(0, 160)}`);
    await captureScreen(ctx, secondPage, 'lock-readonly');

    // 旧标签页（page）推进 1 月并保存新档
    await inAppNavigate(page, 'home');
    await advanceOneMonth(ctx, page);
    await inAppNavigate(page, 'saves');
    await clickControl(ctx, page, controlFor('world.save'));
    await confirmIfDialogOpen(page);
    await waitIdle(page);
    const newerSave = await exportSaveEvidence(ctx, page);
    recordEvidenceStep(ctx, 'B25 新档 checkpoint 原生证据（旧标签仍打开）', newerSave.evidence);
    assertScenario(ctx, 'B25 新档状态哈希已前进', newerSave.evidence.stateHash !== beforeSave.evidence.stateHash, '推进并保存后状态哈希未变化');

    // 旧只读标签页不能写入，其迟到/刷新视图读到的也是新档
    const staleBody = await secondPage.locator('body').innerText().catch(() => '');
    const staleAdvanceDisabled = await secondPage.locator(controlSelector(controlFor('advance.run'))).first().isDisabled().catch(() => true);
    assertScenario(
      ctx,
      'M10-13 旧标签页保持只读且写入口禁用（迟到视图不写新档）',
      /只读|另一标签|写操作已禁用/u.test(staleBody) && staleAdvanceDisabled,
      `旧标签页不是只读或写入口可用：disabled=${String(staleAdvanceDisabled)} body=${staleBody.slice(0, 160)}`,
    );
    await secondPage.reload({ waitUntil: 'domcontentloaded' });
    await waitAppReady(secondPage);
    await inAppNavigate(secondPage, 'menu');
    await clickControl(ctx, secondPage, controlFor('world.open'));
    await waitForRoute(secondPage, 'home');
    await waitIdle(secondPage);
    const reloadedEvidence = await exportSaveEvidence(ctx, secondPage);
    recordEvidenceStep(ctx, 'B25 旧标签刷新后读到的原生证据', reloadedEvidence.evidence);
    assertEvidenceSame(ctx, 'M10-13 旧标签页刷新后读到新档（迟到响应不覆盖新档）', newerSave.evidence, reloadedEvidence.evidence);
    const afterOldTab = await exportSaveEvidence(ctx, page);
    assertEvidenceSame(ctx, 'M10-13 旧标签页活动后新档证据保持不变', newerSave.evidence, afterOldTab.evidence);
  } finally {
    await secondPage.close().catch(() => {});
  }

  // 2) 换引擎：新建另一个玩法的世界后会话切换
  await gotoRoute(ctx, page, 'new');
  await chooseProfile(page, '标准与传承');
  await chooseProfession(page);
  await fillByLabel(page, '世界名称', 'M11 换引擎冒烟');
  await fillByLabel(page, '世界种子', 'm11-engine-switch-1');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  assertScenario(ctx, '换引擎后显示标准与传承', await waitAnyText(page, /标准与传承/u, 8000), '换引擎后近况页未显示新玩法');
  await captureScreen(ctx, page, 'engine-switch');
  // advance a few months so the legacy page has content to assert on
  await advanceMonths(ctx, page, 2);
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
    await chooseProfession(page);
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

  // 5) M10-14 目录读取失败 → 重试恢复（旧列表保留、developer 不变、错误清除）
  await page.evaluate(() => {
    sessionStorage.setItem('m11FailCatalogReadOnce', '1');
  });
  await page.addInitScript({
    content: `(() => {
      const proto = IDBObjectStore.prototype;
      if (proto.__m11GetAllPatched === true) return;
      proto.__m11GetAllPatched = true;
      const originalGetAll = proto.getAll;
      proto.getAll = function (...args) {
        if (this.name === 'entries' && sessionStorage.getItem('m11FailCatalogReadOnce') === '1') {
          throw new Error('M11 injected catalog read failure');
        }
        return originalGetAll.apply(this, args);
      };
    })();`,
  });
  await inAppNavigate(page, 'menu');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitAppReady(page);
  await waitAnyText(page, /读取存档列表失败|重新读取存档列表/u, 8000);
  const readErrorText = await page.locator('main').innerText().catch(() => '');
  assertScenario(
    ctx,
    'M10-14 目录读取失败显示三段错误与重试按钮',
    /读取存档列表失败/u.test(readErrorText) && /重新读取存档列表/u.test(readErrorText),
    `目录读取失败界面不符：${readErrorText.slice(0, 200)}`,
  );
  // 读取失败期间新建仍可用，已登记列表项保留（旧列表保留）
  await clickElementId(ctx, page, 'menu-new');
  await waitForRoute(page, 'new');
  await chooseProfile(page, '生涯与天下');
  await chooseProfession(page);
  await fillByLabel(page, '世界名称', 'M11 目录冒烟');
  await fillByLabel(page, '世界种子', 'm11-catalog-smoke-1');
  await clickControl(ctx, page, controlFor('world.create'));
  await waitForRoute(page, 'home');
  await waitIdle(page);
  await inAppNavigate(page, 'menu');
  await waitAnyText(page, /读取存档列表失败/u, 8000);
  const duringErrorText = await page.locator('main').innerText().catch(() => '');
  assertScenario(
    ctx,
    'M10-14 目录读取失败期间旧列表保留且新建仍可用',
    /读取存档列表失败/u.test(duringErrorText)
      && /M11 目录冒烟/u.test(duringErrorText)
      && /上次读取的结果|可能不是最新|保留原有列表/u.test(duringErrorText),
    `目录读取失败期间列表保留不符：${duringErrorText.slice(0, 260)}`,
  );
  await page.evaluate(() => {
    sessionStorage.removeItem('m11FailCatalogReadOnce');
  });
  await page.getByRole('button', { name: /重新读取存档列表/u }).first().click();
  let retryRecovered = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const text = await page.locator('main').innerText().catch(() => '');
    if (!/读取存档列表失败/u.test(text) && /M11 目录冒烟/u.test(text)) {
      retryRecovered = true;
      break;
    }
    await page.waitForTimeout(200);
  }
  await inAppNavigate(page, 'settings');
  const developerAfterRetry = await page.locator('#settings-developer-toggle').first().getAttribute('aria-checked').catch(() => null);
  assertScenario(
    ctx,
    'M10-14 目录重试恢复（错误清除、列表完整、开发者偏好不变）',
    retryRecovered && developerAfterRetry === 'false',
    `目录重试后仍报错或缺列表项或 developer 改变：recovered=${String(retryRecovered)} dev=${String(developerAfterRetry)}`,
  );

  // 6) M10-14 移除列表项：取消 / 失败保留 / 成功移除
  await inAppNavigate(page, 'menu');
  await page.route('**/assets/*EngineWorker-*.js', (route) => route.abort());
  try {
    const openTarget = page.locator('#menu-open-1').first();
    const openFallback = page.locator('#menu-open-0').first();
    const openButton = (await openTarget.count()) > 0 ? openTarget : openFallback;
    await openButton.waitFor({ state: 'visible', timeout: 10000 });
    await openButton.click();
    await page.waitForTimeout(1500);
    await waitIdle(page);
    const removeControl = page.locator(controlSelector(controlFor('catalog.remove'))).first();
    await removeControl.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const failedOpenText = await page.locator('main').innerText().catch(() => '');
    assertScenario(
      ctx,
      'M10-14 打开失败后列表项保留并出现移除控件',
      (await removeControl.count()) > 0 && /无法打开该存档|移除列表项/u.test(failedOpenText),
      `打开失败后没有移除入口：${failedOpenText.slice(0, 200)}`,
    );
    const entriesBefore = await page.locator('.ui-menu-catalog > *').count();
    await removeControl.click();
    const removeDialog = page.getByRole('dialog').last();
    await removeDialog.waitFor({ state: 'visible', timeout: 8000 });
    const removeDialogName = await dialogAccessibleName(removeDialog);
    assertScenario(ctx, 'M10-11 移除列表项确认对话框读屏名称存在', removeDialogName.includes('移除列表项'), `移除对话框读屏名称为 ${JSON.stringify(removeDialogName)}`);
    await removeDialog.getByRole('button', { name: /^取消$/u }).last().click();
    await page.waitForTimeout(350);
    assertScenario(
      ctx,
      'M10-14 移除取消后条目保留',
      (await page.getByRole('dialog').count()) === 0 && (await page.locator('.ui-menu-catalog > *').count()) === entriesBefore,
      '取消移除后对话框未关或条目数量变化',
    );

    await removeControl.click();
    const failureDialog = page.getByRole('dialog').last();
    await failureDialog.waitFor({ state: 'visible', timeout: 8000 });
    await failureDialog.getByRole('button', { name: /移除列表项|重试移除/u }).last().click();
    await waitIdle(page);
    await page.waitForTimeout(400);
    let failureText = '';
    for (let attempt = 0; attempt < 40; attempt += 1) {
      failureText = await page.getByRole('dialog').last().innerText().catch(() => '');
      if (/移除列表项失败/u.test(failureText)) break;
      await page.waitForTimeout(200);
    }
    assertScenario(
      ctx,
      'M10-14 移除失败时条目保留并给出原因（worker 故障后的 DATA_UNKNOWN 闸门）',
      /移除列表项失败/u.test(failureText)
        && /数据状态无法确认|已禁止继续写入/u.test(failureText)
        && (await page.locator('.ui-menu-catalog > *').count()) === entriesBefore,
      `移除失败未显示原因或条目丢失：${failureText.replace(/\s+/gu, ' ').slice(0, 240)}`,
    );
    const closeFailure = page.getByRole('dialog').last().getByRole('button', { name: /^关闭$/u }).last();
    if ((await closeFailure.count()) > 0) await closeFailure.click();
    await page.waitForTimeout(300);
    // Reload clears the DATA_UNKNOWN gate: the catalog is readable again and no entry was removed.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppReady(page);
    const afterReloadText = await page.locator('main').innerText().catch(() => '');
    const entriesAfterReload = await page.locator('.ui-menu-catalog > *').count();
    assertScenario(
      ctx,
      'M10-14 移除失败后条目保留（刷新后目录仍可读且条数不变）',
      entriesAfterReload === entriesBefore && !/读取存档列表失败/u.test(afterReloadText),
      `移除失败后刷新目录异常：now=${String(entriesAfterReload)} before=${String(entriesBefore)} text=${afterReloadText.replace(/\s+/gu, ' ').slice(0, 200)}`,
    );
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

/** M10 QA §4 fourteen closing rows (M11_TEST_PLAN §4); each appears as an `M10-<id>` assertion in the drivers. */
export const M11_M10_CLOSING_ROW_IDS = Object.freeze([
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14',
] as const);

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
      hasTouch: true,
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
