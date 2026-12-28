import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

import { findBrowser } from './chrome-path.mjs';
import { M6_INITIAL_TOTAL_POPULATION, M6_TOTAL_CURRENCY } from '../src/simulation/core/m6Types';

const root = process.cwd();
const baseUrl = 'http://127.0.0.1';
const DESKTOP_VIEWPORT = { width: 1280, height: 900 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
const SMOKE_SEED = 'm6-campaign-1';
const S1_SETTLEMENT_ID = 'shinobi-m3:settlement-s1';
const VILLAGE_SETTLEMENT_ID = 'shinobi-m6:settlement-v1';
const WORKSHOP_BLUEPRINT_ID = 'shinobi-m6:blueprint-workshop';
const ACADEMY_BLUEPRINT_ID = 'shinobi-m6:blueprint-academy';
const RESEARCH_KNOWLEDGE_ID = 'shinobi-m6:knowledge-05';
const RIVER_CROSSING_PROVINCE_ID = 'shinobi-m1:location-river-crossing';
const PROVINCE_P7_ID = 'shinobi-m3:province-p7';
const TARGET_NATION_ID = 'nation_000002';
const NATION_ONE_ID = 'nation_000001';
const FOOD_RESOURCE_ID = 'shinobi-m3:resource-food';
const MATERIALS_RESOURCE_ID = 'shinobi-m3:resource-materials';
const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const SMOKE_SUBDIRECTORY = 'smoke-m6';
const HISTORY_WINDOW = 200;
export const M6_PRODUCT_TITLE = '忍者编年史';

const ENTRY_KEY_CONTROLS = ['m6-seed', 'm6-create'] as const;
const UNIQUE_KEY_CONTROLS = [
  'm6-back',
  'm6-advance-months',
  'm6-advance',
  'm6-research-academy',
  'm6-research-knowledge',
  'm6-research-start',
  'm6-war-target',
  'm6-war-declare',
  'm6-village-parent',
  'm6-village-province',
  'm6-village-governor',
  'm6-village-found',
  'm6-character-select',
  'm6-travel-destination',
  'm6-travel',
  'm6-train-skill',
  'm6-train',
  'm6-save',
  'm6-export',
  'm6-import',
  'm6-history-scroll',
] as const;
const SECTION_HEADINGS = [
  ['m6-nations', '国家'],
  ['m6-institutions', '制度'],
  ['m6-knowledge', '知识'],
  ['m6-wars', '战争'],
  ['m6-settlements', '定居点'],
] as const;

const M6_SMOKE_HELP = `M6 browser smoke (M6-T-24)

Usage: tsx tools/m6-browser-smoke.mts [options]

Runs the production build through vite preview and drives the civilization tab
with headless Chromium (playwright-core, browser found via tools/chrome-path.mjs):
fresh m6-campaign-1 -> training -> workshop + academy -> player-started research
-> travel -> player village founding -> research breakthrough -> declare war ->
campaign months -> white peace + truce -> save/reload/reopen -> desktop (1280x900)
and mobile (390x844) screenshots under artifacts/m6-playtest-<YYYY-MM-DD>/smoke-m6/.

Options:
  -h, --help     Print this help and exit without launching a browser.
  --port <n>     Use a fixed local preview port (default: a free port).

Environment:
  CHROME_PATH       Override the detected Chrome/Chromium executable.
  M6_HEADLESS=0     Run a headed browser instead of headless.
  SMOKE_PORT=<n>    Same as --port.

Output markers:
  M6_SMOKE_SUMMARY_JSON_BEGIN / M6_SMOKE_SUMMARY_JSON_END wrap the JSON summary,
  and a standalone "stagedImportUsed=<true|false>" line is always printed.`;

export type ViewportKind = 'desktop' | 'mobile';

export interface M6SmokeArgs {
  readonly help: boolean;
  readonly port: number | null;
}

export interface M6SmokeStepRecord {
  readonly step: string;
  readonly name: string;
  readonly passed: boolean;
}

export interface M6SmokeAssertionRecord {
  readonly name: string;
  readonly ok: boolean;
}

export interface M6SmokeReport {
  seed: string;
  worldId: string;
  month: number;
  revision: number;
  engine: string;
  ua: string;
  stagedImportUsed: boolean;
  steps: M6SmokeStepRecord[];
  assertions: M6SmokeAssertionRecord[];
  screenshots: string[];
  observed: Record<string, unknown>;
  unverified: string[];
}

export interface M6SmokeSummary {
  readonly kind: 'm6-browser-smoke-summary';
  readonly seed: string;
  readonly worldId: string;
  readonly month: number;
  readonly revision: number;
  readonly engine: string;
  readonly ua: string;
  readonly stagedImportUsed: boolean;
  readonly steps: readonly M6SmokeStepRecord[];
  readonly assertions: {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly failures: readonly string[];
    readonly log: readonly string[];
  };
  readonly screenshots: readonly string[];
  readonly observed: Record<string, unknown>;
  readonly unverified: readonly string[];
}

interface ArchiveAccount {
  readonly accountId: string;
  readonly kind: string;
  readonly settlementId?: string;
  readonly resourceId: string;
  readonly balance: number;
}

interface ArchiveLedgerEntry {
  readonly entryId: string;
  readonly monthIndex: number;
  readonly accountId: string;
  readonly resourceId: string;
  readonly delta: number;
  readonly reason: string;
  readonly counterpartyAccountId: string | null;
}

interface ArchiveEvent {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

interface ArchiveStateLite {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly politics: { readonly controlledCharacterId: string | null };
  readonly economy: {
    readonly settlements: readonly { readonly settlementId: string; readonly population: number }[];
    readonly accounts: readonly ArchiveAccount[];
    readonly ledger: readonly ArchiveLedgerEntry[];
  };
  readonly civics: {
    readonly casualtiesTotal: number;
    readonly knowledge: readonly { readonly knowledgeId: string; readonly status: string }[];
    readonly villages: readonly { readonly settlementId: string }[];
    readonly truces: readonly { readonly nationIdLow: string; readonly nationIdHigh: string; readonly untilMonthIndex: number }[];
    readonly wars: readonly unknown[];
  };
  readonly events: readonly ArchiveEvent[];
}

interface ArchiveLite {
  readonly checksum: string;
  readonly engineVersion: string;
  readonly state: ArchiveStateLite;
}

interface M6UiSnapshot {
  readonly month: number;
  readonly revision: number;
  readonly knowledgeStatus: string;
  readonly warsText: string;
  readonly nationTexts: readonly string[];
  readonly settlementRows: readonly string[];
  readonly historyRows: number;
  readonly characterName: string;
  readonly characterRoles: string;
  readonly characterRuler: string;
}

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function m6ArtifactDirName(date: string): string {
  return `m6-playtest-${date}`;
}

export function m6ScreenshotName(
  worldId: string,
  step: number,
  slug: string,
  viewport: ViewportKind,
): string {
  const suffix = viewport === 'desktop' ? 'desktop' : 'mobile-390x844';
  return `${worldId}-${String(step).padStart(2, '0')}-${slug}-${suffix}.png`;
}

export function m6ScreenshotRelativePath(date: string, filename: string): string {
  return `artifacts/${m6ArtifactDirName(date)}/${SMOKE_SUBDIRECTORY}/${filename}`;
}

export function parseM6SmokeArgs(argv: readonly string[]): M6SmokeArgs {
  let help = false;
  let port: number | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--port') {
      const raw = argv[index + 1];
      if (raw === undefined) throw new Error('--port requires a value between 1 and 65535');
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new Error(`--port must be an integer between 1 and 65535 (got ${raw})`);
      }
      port = parsed;
      index += 1;
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return { help, port };
}

export function readM6SettlementPopulation(row: string): number {
  const match = /人口：(\d+)/.exec(row);
  if (match === null) throw new Error(`settlement row is missing a zh-CN population field: ${row}`);
  return Number(match[1]);
}

export function summarizeM6SettlementRows(rows: readonly string[]): number {
  return rows.reduce((sum, row) => sum + readM6SettlementPopulation(row), 0);
}

export function checkM6Conservation(input: {
  readonly population: number;
  readonly casualties: number;
  readonly currency: number;
}): { readonly ok: boolean; readonly problems: readonly string[] } {
  const problems: string[] = [];
  if (input.population + input.casualties !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(
      `population ${input.population} + casualties ${input.casualties} != ${M6_INITIAL_TOTAL_POPULATION}`,
    );
  }
  if (input.currency !== M6_TOTAL_CURRENCY) {
    problems.push(`currency ${input.currency} != ${M6_TOTAL_CURRENCY}`);
  }
  return { ok: problems.length === 0, problems };
}

export function buildM6SmokeSummary(report: M6SmokeReport): M6SmokeSummary {
  const passed = report.assertions.filter((entry) => entry.ok).length;
  const failed = report.assertions.length - passed;
  return {
    kind: 'm6-browser-smoke-summary',
    seed: report.seed,
    worldId: report.worldId,
    month: report.month,
    revision: report.revision,
    engine: report.engine,
    ua: report.ua,
    stagedImportUsed: report.stagedImportUsed,
    steps: [...report.steps],
    assertions: {
      total: report.assertions.length,
      passed,
      failed,
      failures: report.assertions.filter((entry) => !entry.ok).map((entry) => entry.name),
      log: report.assertions.map((entry) => `${entry.ok ? 'PASS' : 'FAIL'} ${entry.name}`),
    },
    screenshots: [...report.screenshots],
    observed: report.observed,
    unverified: [...report.unverified],
  };
}

export function validateM6SmokeSummary(summary: M6SmokeSummary): string[] {
  const problems: string[] = [];
  if (summary.kind !== 'm6-browser-smoke-summary') problems.push(`unexpected summary kind ${String(summary.kind)}`);
  if (typeof summary.stagedImportUsed !== 'boolean') {
    problems.push('stagedImportUsed must be a boolean flag');
  }
  if (!/^world_[a-f0-9]+$/.test(summary.worldId)) problems.push(`worldId is not a world id: ${summary.worldId}`);
  if (!Number.isInteger(summary.month) || summary.month < 0) problems.push(`month is invalid: ${String(summary.month)}`);
  if (!Number.isInteger(summary.revision) || summary.revision < 0) {
    problems.push(`revision is invalid: ${String(summary.revision)}`);
  }
  if (summary.steps.length === 0) {
    problems.push('no smoke step recorded');
  }
  for (const step of summary.steps) {
    if (!step.passed) problems.push(`step ${step.step}-${step.name} did not pass`);
  }
  if (summary.assertions.total === 0) {
    problems.push('no assertion recorded');
  }
  if (summary.assertions.passed + summary.assertions.failed !== summary.assertions.total) {
    problems.push('assertion totals are inconsistent');
  }
  if (summary.assertions.failed !== summary.assertions.failures.length) {
    problems.push('failed assertion count does not match the failure list');
  }
  for (const name of summary.assertions.failures) problems.push(`failed assertion: ${name}`);
  if (summary.screenshots.length === 0) {
    problems.push('no screenshot recorded');
  }
  const screenshotPattern = /^artifacts\/m6-playtest-\d{4}-\d{2}-\d{2}\/smoke-m6\/.+\.png$/;
  for (const screenshot of summary.screenshots) {
    if (!screenshotPattern.test(screenshot)) {
      problems.push(`screenshot is outside the M6 smoke evidence directory: ${screenshot}`);
    }
  }
  const desktopCount = summary.screenshots.filter((shot) => shot.endsWith('-desktop.png')).length;
  const mobileCount = summary.screenshots.filter((shot) => shot.endsWith('-mobile-390x844.png')).length;
  const otherCount = summary.screenshots.length - desktopCount - mobileCount;
  if (otherCount > 0) problems.push(`${otherCount} screenshot(s) use an unexpected viewport suffix`);
  if (summary.steps.length > 0 && desktopCount !== summary.steps.length) {
    problems.push(`desktop screenshot count ${desktopCount} != step count ${summary.steps.length}`);
  }
  if (summary.steps.length > 0 && mobileCount !== summary.steps.length) {
    problems.push(`mobile screenshot count ${mobileCount} != step count ${summary.steps.length}`);
  }
  return problems;
}

export function isM6SmokePass(summary: M6SmokeSummary): boolean {
  return validateM6SmokeSummary(summary).length === 0;
}

export function m6SummaryJsonLines(summary: M6SmokeSummary): string[] {
  return [
    'M6_SMOKE_SUMMARY_JSON_BEGIN',
    `stagedImportUsed=${String(summary.stagedImportUsed)}`,
    JSON.stringify(summary, null, 2),
    'M6_SMOKE_SUMMARY_JSON_END',
  ];
}

const report: M6SmokeReport = {
  seed: SMOKE_SEED,
  worldId: '',
  month: 0,
  revision: 0,
  engine: '',
  ua: '',
  stagedImportUsed: false,
  steps: [],
  assertions: [],
  screenshots: [],
  observed: {},
  unverified: [
    'Non-Chromium browsers, physical touch devices, screen readers and offline caching are not exercised by this M6 smoke (headless Chromium via playwright-core).',
    `The M6 history table renders only the newest ${HISTORY_WINDOW} events: research_started (month 1) is asserted on the history page right after it is issued and knowledge_invented (month 8) right after the breakthrough, while the research_started -> knowledge_invented project chain is additionally asserted from the exported portable archive.`,
    'The war/peace steps use only natural UI commands on the fresh seed; no staged archive is imported (stagedImportUsed=false), so the M6 import file control is asserted for presence, labelling and accessibility but no file is imported through it.',
    'The player village is founded at river-crossing (P2) reached by start_free_travel. Provinces without a reach_location goal template (P4-P8, including P7) stay in the destination selector but the travel control is disabled with a zh-CN reason; P7 is asserted disabled on the fresh world and P2 is asserted enabled.',
    'Reviewer real-browser QA screenshots and the multi-seed scenario/golden evidence belong to the C16 reviewer QA card, not to this smoke.',
  ],
};

function recordCheck(condition: unknown, name: string, detail?: string): void {
  if (!condition) {
    report.assertions.push({ name, ok: false });
    console.log(`FAIL: ${name}${detail === undefined ? '' : ` — ${detail}`}`);
    throw new Error(`${name}${detail === undefined ? '' : `: ${detail}`}`);
  }
  report.assertions.push({ name, ok: true });
  console.log(`PASS: ${name}`);
}

function recordStep(step: number, name: string): void {
  const label = String(step).padStart(2, '0');
  report.steps.push({ step: label, name, passed: true });
  console.log(`M6 smoke step ${label}-${name} PASS`);
}

function recordFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const last = report.assertions.at(-1);
  if (!last || last.ok) report.assertions.push({ name: `unexpected failure: ${message}`, ok: false });
  console.log(`FAIL: ${message}`);
}

function printSummary(): void {
  const summary = buildM6SmokeSummary(report);
  console.log(`stagedImportUsed=${String(summary.stagedImportUsed)}`);
  for (const line of m6SummaryJsonLines(summary)) console.log(line);
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function textOf(page: Page, testId: string): Promise<string> {
  return (await page.locator(`[data-testid="${testId}"]`).first().textContent() ?? '').trim();
}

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

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  assertCondition(address !== null && typeof address !== 'string', 'Could not reserve a preview port');
  const { port } = address;
  await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

function attachErrorCollection(page: Page, contextLabel: string, errors: string[]): void {
  page.on('pageerror', (error) => errors.push(`${contextLabel} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${contextLabel} console.error: ${message.text()}`);
  });
}

function assertChineseText(text: string, label: string, detail?: string): void {
  recordCheck(
    text.trim().length > 0 && /[\u4e00-\u9fff]/.test(text) && !text.includes('m6.'),
    `${label}: zh-CN text is shown`,
    detail ?? text,
  );
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  recordCheck(metrics.scrollWidth <= metrics.innerWidth,
    `${label}: no horizontal overflow (${metrics.scrollWidth} <= ${metrics.innerWidth})`,
    `scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`);
}

async function assertKeyboardFocusVisible(page: Page, testId: string, label: string): Promise<void> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  await page.keyboard.press('Tab');
  const locator = page.locator(`[data-testid="${testId}"]`).first();
  await locator.scrollIntoViewIfNeeded();
  await locator.focus();
  const state = await locator.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      focusVisible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
    };
  });
  recordCheck(state.focusVisible, `${label}: ${testId} matches :focus-visible`, JSON.stringify(state));
  recordCheck(state.outlineStyle !== 'none' && Number.parseFloat(state.outlineWidth) >= 2,
    `${label}: ${testId} shows a visible focus outline`,
    JSON.stringify(state));
}

async function assertControlsWithinViewport(
  page: Page,
  controls: readonly string[],
  label: string,
): Promise<void> {
  const width = await page.evaluate(() => window.innerWidth);
  for (const testId of controls) {
    const locator = page.locator(`[data-testid="${testId}"]`).first();
    const count = await locator.count();
    recordCheck(count >= 1, `${label}: ${testId} is present`, `count=${count}`);
    const box = await locator.boundingBox();
    recordCheck(box !== null && box.width > 0 && box.height > 0,
      `${label}: ${testId} is visible`, JSON.stringify(box));
    recordCheck(box !== null && box.x >= -1 && box.x + box.width <= width + 1,
      `${label}: ${testId} stays within the ${width}px viewport`,
      JSON.stringify({ box, width }));
  }
}

async function assertKeyControlsWithinViewport(page: Page, label: string): Promise<void> {
  await assertControlsWithinViewport(page, UNIQUE_KEY_CONTROLS, label);
}

async function assertDisabledReasonsZh(page: Page, label: string): Promise<void> {
  const reasons = await page.evaluate(() => {
    const view = document.querySelector('[data-testid="m6-view"]');
    if (!view) return [];
    const entries: { id: string; reason: string }[] = [];
    for (const button of Array.from(view.querySelectorAll('button[data-testid][disabled]'))) {
      const describedBy = button.getAttribute('aria-describedby');
      const reason = describedBy === null
        ? ''
        : (document.getElementById(describedBy)?.textContent ?? '').trim();
      entries.push({ id: button.getAttribute('data-testid') ?? '', reason });
    }
    return entries;
  });
  recordCheck(reasons.length > 0, `${label}: disabled actions are present for the reason audit`, `count=${reasons.length}`);
  for (const entry of reasons) {
    recordCheck(entry.reason.length > 0 && /[\u4e00-\u9fff]/.test(entry.reason) && !entry.reason.includes('m6.'),
      `${label}: disabled ${entry.id} shows a readable zh-CN reason`, entry.reason);
  }
}

type CaptureFocus = {
  readonly testId: string;
  readonly block?: 'start' | 'center' | 'end';
  readonly offsetY?: number;
  readonly scrollToTop?: boolean;
};

async function captureViewport(
  page: Page,
  artifactDirectory: string,
  date: string,
  worldId: string,
  step: number,
  slug: string,
  viewport: ViewportKind,
  focus?: CaptureFocus,
): Promise<void> {
  const size = viewport === 'desktop' ? DESKTOP_VIEWPORT : MOBILE_VIEWPORT;
  await page.setViewportSize(size);
  if (focus !== undefined) {
    await page.locator(`[data-testid="${focus.testId}"]`).first().evaluate((element, options) => {
      element.scrollIntoView({ block: options.block, inline: 'nearest' });
      if (options.offsetY !== undefined) window.scrollBy(0, options.offsetY);
      if (options.scrollToTop) element.scrollTop = 0;
    }, {
      block: focus.block ?? 'center',
      offsetY: focus.offsetY,
      scrollToTop: focus.scrollToTop === true,
    });
    await page.waitForTimeout(150);
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
  }
  const label = `${slug} ${viewport} ${size.width}x${size.height}`;
  await assertNoHorizontalOverflow(page, label);
  const filename = m6ScreenshotName(worldId, step, slug, viewport);
  await page.screenshot({ path: join(artifactDirectory, filename), fullPage: false });
  const relative = m6ScreenshotRelativePath(date, filename);
  if (!report.screenshots.includes(relative)) report.screenshots.push(relative);
}

async function captureStep(
  page: Page,
  artifactDirectory: string,
  date: string,
  worldId: string,
  step: number,
  slug: string,
  focus?: CaptureFocus,
): Promise<void> {
  await captureViewport(page, artifactDirectory, date, worldId, step, slug, 'desktop', focus);
  await captureViewport(page, artifactDirectory, date, worldId, step, slug, 'mobile', focus);
  await page.setViewportSize(DESKTOP_VIEWPORT);
  recordStep(step, slug);
}

async function waitForM6Ready(page: Page, timeout = 300_000): Promise<void> {
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m6-status"]');
    const summary = document.querySelector('[data-testid="m6-world-summary"]')?.textContent ?? '';
    return status?.getAttribute('data-tone') === 'good'
      && (status.textContent ?? '').includes('就绪')
      && summary.includes('修订版')
      && document.querySelectorAll('[data-testid="m6-institution-settlement"]').length >= 6;
  }, undefined, { timeout });
}

async function waitForM6Idle(page: Page, timeout = 300_000): Promise<void> {
  await page.waitForFunction(() => {
    const advance = document.querySelector('[data-testid="m6-advance"]');
    const summary = document.querySelector('[data-testid="m6-world-summary"]')?.textContent ?? '';
    return advance instanceof HTMLButtonElement && !advance.disabled && summary.includes('修订版');
  }, undefined, { timeout });
}

async function readM6Summary(page: Page): Promise<{ readonly text: string; readonly month: number; readonly revision: number }> {
  const text = await textOf(page, 'm6-world-summary');
  const match = /第 (\d+) 月 · 修订版 (\d+)/.exec(text);
  assertCondition(match !== null, `M6 world summary is not in the expected zh-CN shape: ${text}`);
  return { text, month: Number(match[1]), revision: Number(match[2]) };
}

async function runM6Command(
  page: Page,
  action: () => Promise<void>,
  label: string,
  timeout = 300_000,
): Promise<void> {
  await waitForM6Idle(page, timeout);
  await action();
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m6-status"]');
    const advance = document.querySelector('[data-testid="m6-advance"]');
    return status !== null && status.getAttribute('data-tone') !== 'idle'
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, undefined, { timeout });
  const tone = await page.locator('[data-testid="m6-status"]').first().getAttribute('data-tone');
  const status = await textOf(page, 'm6-status');
  recordCheck(tone !== 'bad', `${label}: command was not rejected`, status);
  recordCheck(status === '操作已提交。', `${label}: command status confirms applied`, status);
}

async function advanceM6Months(page: Page, months: number, expectedMonth: number, timeout = 360_000): Promise<void> {
  await waitForM6Idle(page, timeout);
  await page.locator('[data-testid="m6-advance-months"]').selectOption(String(months));
  await page.locator('[data-testid="m6-advance"]').click();
  await page.waitForFunction(({ month }) => {
    const summary = document.querySelector('[data-testid="m6-world-summary"]')?.textContent ?? '';
    const status = document.querySelector('[data-testid="m6-status"]');
    const advance = document.querySelector('[data-testid="m6-advance"]');
    return summary.includes(`第 ${month} 月`) && status !== null && status.getAttribute('data-tone') !== 'idle'
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, { month: expectedMonth }, { timeout });
  const tone = await page.locator('[data-testid="m6-status"]').first().getAttribute('data-tone');
  const status = await textOf(page, 'm6-status');
  const summary = await readM6Summary(page);
  recordCheck(tone !== 'bad', `advance to month ${expectedMonth}: advance was not rejected`, status);
  recordCheck(summary.month === expectedMonth, `advance reaches month ${expectedMonth}`,
    `month=${summary.month} revision=${summary.revision} status=${status}`);
}

async function knowledgeStatusOf(page: Page, knowledgeId: string): Promise<string> {
  return (await page.locator(
    `[data-testid="m6-knowledge-row"][data-knowledge-id="${knowledgeId}"] [data-testid="m6-knowledge-status"]`,
  ).first().textContent() ?? '').trim();
}

interface HistoryRow {
  readonly type: string;
  readonly sequence: number;
  readonly month: string;
  readonly text: string;
}

async function readHistoryRows(page: Page): Promise<HistoryRow[]> {
  return await page.locator('[data-testid="m6-history-row"]').evaluateAll((rows) =>
    rows.map((row) => {
      const element = row as HTMLElement;
      return {
        type: element.dataset.type ?? '',
        sequence: Number(element.dataset.sequence ?? '0'),
        month: (element.children[1]?.textContent ?? '').trim(),
        text: (element.children[2]?.textContent ?? '').trim(),
      };
    }));
}

async function exportM6World(
  page: Page,
): Promise<{ readonly outputText: string; readonly downloadText: string; readonly archive: ArchiveLite }> {
  await waitForM6Idle(page);
  const downloadPromise = page.waitForEvent('download', { timeout: 240_000 });
  await page.locator('[data-testid="m6-export"]').click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  assertCondition(downloadPath !== null, 'M6 export produced no download file');
  const downloadText = await readFile(downloadPath, 'utf8');
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m6-status"]');
    const advance = document.querySelector('[data-testid="m6-advance"]');
    return (status?.textContent ?? '').includes('已导出 M6 世界存档')
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, undefined, { timeout: 240_000 });
  const outputText = await page.locator('[data-testid="m6-export-output"]').textContent() ?? '';
  recordCheck(outputText.length > 0, 'export output text is written to the m6-export-output DOM outlet');
  recordCheck(downloadText === outputText, 'downloaded archive equals the exported DOM text',
    `${downloadText.length} vs ${outputText.length}`);
  const archive = JSON.parse(outputText) as ArchiveLite;
  recordCheck(typeof archive.checksum === 'string' && archive.checksum.startsWith('sha256:'),
    'exported archive carries a sha256 checksum', String(archive.checksum));
  return { outputText, downloadText, archive };
}

function settlementAccount(state: ArchiveStateLite, settlementId: string, resourceId: string): ArchiveAccount {
  const account = state.economy.accounts.find((entry) =>
    entry.kind === 'settlement' && entry.settlementId === settlementId && entry.resourceId === resourceId);
  assertCondition(account !== undefined, `Missing ${resourceId} account for ${settlementId}`);
  return account;
}

function totalPopulation(state: ArchiveStateLite): number {
  return state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

function totalCurrency(state: ArchiveStateLite): number {
  return state.economy.accounts.reduce((sum, account) =>
    sum + (account.resourceId === CURRENCY_RESOURCE_ID ? account.balance : 0), 0);
}

function eventPayload(event: ArchiveEvent | undefined): Record<string, unknown> {
  return event?.payload ?? {};
}

async function captureUiSnapshot(page: Page): Promise<M6UiSnapshot> {
  const summary = await readM6Summary(page);
  const nationTexts = await page.locator('[data-testid="m6-nation-row"]').evaluateAll((rows) =>
    rows.map((row) => (row.textContent ?? '').trim()));
  const settlementRows = await page.locator('[data-testid="m6-settlement-row"]').evaluateAll((rows) =>
    rows.map((row) => (row.textContent ?? '').trim()));
  return {
    month: summary.month,
    revision: summary.revision,
    knowledgeStatus: await knowledgeStatusOf(page, RESEARCH_KNOWLEDGE_ID),
    warsText: await textOf(page, 'm6-wars-list'),
    nationTexts,
    settlementRows,
    historyRows: await page.locator('[data-testid="m6-history-row"]').count(),
    characterName: await textOf(page, 'm6-character-name'),
    characterRoles: await textOf(page, 'm6-character-roles'),
    characterRuler: await textOf(page, 'm6-character-ruler'),
  };
}

async function main(args: M6SmokeArgs): Promise<void> {
  const date = formatLocalDate();
  const dateDirectory = m6ArtifactDirName(date);
  const artifactDirectory = join(root, 'artifacts', dateDirectory, SMOKE_SUBDIRECTORY);
  await mkdir(artifactDirectory, { recursive: true });
  const port = args.port ?? Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `${baseUrl}:${port}/legacy.html`;
  const server = spawn(process.execPath, [
    'node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  const errors: string[] = [];

  try {
    await waitForPreview(url);
    const browserPath = findBrowser();
    assertCondition(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    const headless = process.env.M6_HEADLESS !== '0';
    report.engine = `chromium (playwright-core, ${browserPath.includes('Chrome for Testing') ? 'Chrome for Testing' : 'installed Chromium-family binary'})`;
    report.observed.environment = {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      chromePath: browserPath,
      headless,
    };
    browser = await chromium.launch({
      executablePath: browserPath,
      headless,
      args: ['--disable-webgl'],
    });
    context = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const page = await context.newPage();
    attachErrorCollection(page, 'm6', errors);
    await page.goto(url, { waitUntil: 'load' });
    report.ua = await page.evaluate(() => navigator.userAgent);
    console.log('M6 smoke engine:', report.engine);
    console.log('M6 smoke UA:', report.ua);
    console.log(`M6 smoke stagedImportUsed=${String(report.stagedImportUsed)}`);

    /* ------------------------------------------------------------------- */
    /* Entry: M6 controls on the default diagnostics page                  */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m6-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    const entryTitle = await page.title();
    recordCheck(entryTitle === M6_PRODUCT_TITLE,
      'document.title is the stable product name on entry', entryTitle);
    recordCheck(await page.locator('[data-testid="m6-seed"]').inputValue() === SMOKE_SEED,
      'M6 entry seed defaults to m6-campaign-1');
    const entryHeading = await page.locator('[data-testid="m6-entry"] h2').textContent() ?? '';
    recordCheck(entryHeading.trim() === '文明（M6）', 'M6 entry heading is localized in zh-CN', entryHeading);
    await assertControlsWithinViewport(page, ENTRY_KEY_CONTROLS, 'm6 entry desktop');
    await assertKeyboardFocusVisible(page, 'm6-seed', 'm6 entry desktop');
    await assertKeyboardFocusVisible(page, 'm6-create', 'm6 entry desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(page, 'm6 entry mobile 390x844');
    await assertControlsWithinViewport(page, ENTRY_KEY_CONTROLS, 'm6 entry mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);

    await page.locator('[data-testid="m6-seed"]').fill(SMOKE_SEED);
    await page.locator('[data-testid="m6-create"]').click();
    await page.locator('[data-testid="m6-view"]').waitFor({ state: 'visible', timeout: 300_000 });
    await waitForM6Ready(page);
    const viewTitle = await page.title();
    recordCheck(viewTitle === M6_PRODUCT_TITLE,
      'document.title stays the stable product name inside the M6 view', viewTitle);
    const worldId = await page.evaluate(() => window.localStorage.getItem('shinobi:m6-world') ?? '');
    recordCheck(/^world_[a-f0-9]+$/.test(worldId),
      'fresh M6 world id is exposed through the entry last-world storage key', worldId);
    report.worldId = worldId;
    const initialSummary = await readM6Summary(page);
    recordCheck(initialSummary.month === 0 && initialSummary.revision === 0,
      'fresh M6 world starts at month 0 revision 0', initialSummary.text);
    report.month = initialSummary.month;
    report.revision = initialSummary.revision;

    /* Step 01: fresh civilization tab */
    const headingChecks = await page.evaluate((expected) => expected.map(([testId, heading]) => {
      const section = document.querySelector(`[data-testid="${testId}"]`);
      return { testId, heading, actual: (section?.querySelector('h2')?.textContent ?? '').trim() };
    }), SECTION_HEADINGS as unknown as [string, string][]);
    for (const entry of headingChecks) {
      recordCheck(entry.actual === entry.heading, `civilization section ${entry.testId} is titled ${entry.heading}`, entry.actual);
    }
    recordCheck(await page.locator('[data-testid="m6-actions"]').count() === 1, 'civilization actions section is present');
    const actionsText = await textOf(page, 'm6-actions');
    recordCheck(actionsText.includes('旅行') && actionsText.includes('训练') && actionsText.includes('存档与导入导出'),
      'actions section names travel, training and save/export/import in zh-CN');
    await page.locator('[data-testid="m6-travel-destination"]').selectOption(PROVINCE_P7_ID);
    recordCheck(await page.locator('[data-testid="m6-travel"]').isDisabled(),
      'travel to P7 is disabled because no reach_location goal template targets it');
    const p7TravelReason = await textOf(page, 'm6-travel-reason');
    recordCheck(p7TravelReason === '当前无法前往该省',
      'disabled P7 travel shows the zh-CN no-template reason', p7TravelReason);
    await page.locator('[data-testid="m6-travel-destination"]').selectOption(RIVER_CROSSING_PROVINCE_ID);
    recordCheck(await page.locator('[data-testid="m6-travel"]').isEnabled(),
      'travel to river-crossing (P2) is enabled for the idle fresh actor');
    const nationRowsFresh = await page.locator('[data-testid="m6-nation-row"]').evaluateAll((rows) =>
      rows.map((row) => (row.textContent ?? '').trim()));
    recordCheck(nationRowsFresh.length === 2, 'fresh world lists two nations', String(nationRowsFresh.length));
    recordCheck(nationRowsFresh[0]!.includes('第一国') && nationRowsFresh[0]!.includes('合法性：6000/10000')
      && nationRowsFresh[0]!.includes('统治者：') && nationRowsFresh[0]!.includes('和平'),
    'first nation row shows name, legitimacy, ruler and peace state', nationRowsFresh[0]);
    recordCheck(nationRowsFresh[1]!.includes('第二国') && nationRowsFresh[1]!.includes('和平'),
      'second nation row shows name and peace state', nationRowsFresh[1]);
    const freshSettlements = await page.locator('[data-testid="m6-settlement-row"]').evaluateAll((rows) =>
      rows.map((row) => (row.textContent ?? '').trim()));
    recordCheck(freshSettlements.length === 6, 'fresh world lists six settlements', String(freshSettlements.length));
    const freshPop = summarizeM6SettlementRows(freshSettlements);
    recordCheck(freshPop === M6_INITIAL_TOTAL_POPULATION, 'fresh settlement rows sum to 6000 people', String(freshPop));
    const knowledgeStatuses = await page.locator('[data-testid="m6-knowledge-status"]').evaluateAll((cells) =>
      cells.map((cell) => (cell.textContent ?? '').trim()));
    recordCheck(knowledgeStatuses.length === 12 && knowledgeStatuses.filter((text) => text === '已知').length === 4
      && knowledgeStatuses.filter((text) => text === '未知').length === 8,
    'knowledge table lists 12 entries with 4 known and 8 unknown', knowledgeStatuses.join(','));
    recordCheck(await knowledgeStatusOf(page, RESEARCH_KNOWLEDGE_ID) === '未知',
      'irrigation starts unknown');
    recordCheck(await page.locator('[data-testid="m6-research-start"]').isDisabled(),
      'research start is disabled before an academy exists');
    recordCheck((await textOf(page, 'm6-research-reason')) === '尚无运行中的学院',
      'disabled research explains that no academy is active', await textOf(page, 'm6-research-reason'));
    recordCheck(await page.locator('[data-testid="m6-village-parent"]').inputValue() === S1_SETTLEMENT_ID,
      'village parent defaults to S1');
    recordCheck(await page.locator('[data-testid="m6-village-province"]').inputValue() === RIVER_CROSSING_PROVINCE_ID,
      'village province defaults to river-crossing');
    recordCheck(await page.locator('[data-testid="m6-village-found"]').isDisabled(),
      'village founding is disabled before travelling');
    recordCheck((await textOf(page, 'm6-village-reason')) === '受控角色不在目标省份',
      'disabled village founding explains the actor is not in the target province',
      await textOf(page, 'm6-village-reason'));
    const institutionBlocks = await page.locator('[data-testid="m6-institution-settlement"]').evaluateAll((blocks) =>
      blocks.map((block) => ({
        settlementId: (block as HTMLElement).dataset.settlementId ?? '',
        enabled: !(block.querySelector('[data-testid="m6-institution-found"]') as HTMLButtonElement | null)?.disabled,
        reason: (block.querySelector('[data-testid="m6-institution-reason"]')?.textContent ?? '').trim(),
      })));
    recordCheck(institutionBlocks.length === 6, 'institution panel lists all six settlements', String(institutionBlocks.length));
    recordCheck(institutionBlocks.filter((block) => block.enabled).length === 1
      && institutionBlocks.find((block) => block.enabled)?.settlementId === S1_SETTLEMENT_ID,
    'only the S1 settlement where the actor holds office can found an institution',
    JSON.stringify(institutionBlocks.map((block) => `${block.settlementId}:${String(block.enabled)}`)));
    recordCheck(institutionBlocks.filter((block) => !block.enabled).every((block) => block.reason === '需要该定居点的职权'),
      'institution blocks without office permission show the zh-CN reason');
    await assertDisabledReasonsZh(page, 'fresh civilization');
    await assertControlsWithinViewport(page, UNIQUE_KEY_CONTROLS, 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm6-advance', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm6-institution-found', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm6-travel-destination', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm6-save', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm6-history-scroll', 'fresh desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertControlsWithinViewport(page, UNIQUE_KEY_CONTROLS, 'fresh mobile');
    await assertKeyboardFocusVisible(page, 'm6-advance', 'fresh mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await captureStep(page, artifactDirectory, date, worldId, 1, 'fresh-civilization', {
      testId: 'm6-nations',
      block: 'start',
      offsetY: -24,
    });

    /* Step 02: training + workshop institution at month 0 */
    recordCheck(await page.locator('[data-testid="m6-train-skill"]').inputValue() === 'taijutsu',
      'training skill defaults to taijutsu');
    recordCheck(await page.locator('[data-testid="m6-train"]').isEnabled(), 'train control is enabled on the fresh world');
    await page.locator('[data-testid="m6-train-skill"]').selectOption('taijutsu');
    await runM6Command(page, () => page.locator('[data-testid="m6-train"]').click(), 'start_training');
    recordCheck(await page.locator('[data-testid="m6-train"]').isDisabled(), 'train control is disabled while training');
    recordCheck((await textOf(page, 'm6-train-reason')) === '受控角色正在进行其他活动',
      'busy train control explains why it is disabled', await textOf(page, 'm6-train-reason'));

    const s1Block = (): ReturnType<Page['locator']> =>
      page.locator(`[data-testid="m6-institution-settlement"][data-settlement-id="${S1_SETTLEMENT_ID}"]`);
    await s1Block().locator('[data-testid="m6-institution-blueprint"]').selectOption(WORKSHOP_BLUEPRINT_ID);
    recordCheck(await s1Block().locator('[data-testid="m6-institution-found"]').isEnabled(),
      'S1 workshop founding is enabled at month 0');
    await runM6Command(page, () => s1Block().locator('[data-testid="m6-institution-found"]').click(),
      'found_institution(workshop)');
    const workshopRow = s1Block().locator('[data-testid="m6-institution-row"][data-blueprint-id="shinobi-m6:blueprint-workshop"]');
    recordCheck(await workshopRow.count() === 1, 'S1 institution list shows the workshop');
    const workshopText = (await workshopRow.first().textContent() ?? '').trim();
    recordCheck(workshopText.includes('工坊（运行中）') && /角色：管家：/.test(workshopText)
      && workshopText.includes('月维护：食物 1、材料 0'),
    'workshop row shows active status, steward role slot and monthly upkeep', workshopText);
    const historyAfterWorkshop = await readHistoryRows(page);
    const workshopFoundedEvent = historyAfterWorkshop.find((row) =>
      row.type === 'institution_founded' && row.text.includes('工坊'));
    recordCheck(workshopFoundedEvent !== undefined && workshopFoundedEvent.text.includes('制度建立')
      && workshopFoundedEvent.text.includes('成本：食物 12、材料 0'),
    'history records the workshop founding cost in zh-CN', JSON.stringify(workshopFoundedEvent));
    recordCheck(historyAfterWorkshop.some((row) =>
      row.type === 'institution_role_changed' && row.text.includes('制度角色变更')
      && row.text.includes('管家') && row.text.includes('指派')),
    'history records the steward role slot event in zh-CN');
    await captureStep(page, artifactDirectory, date, worldId, 2, 'training-workshop', {
      testId: 'm6-institutions',
      block: 'start',
      offsetY: -24,
    });

    await advanceM6Months(page, 1, 1);

    /* Step 03: academy institution at month 1 */
    await s1Block().locator('[data-testid="m6-institution-blueprint"]').selectOption(ACADEMY_BLUEPRINT_ID);
    recordCheck(await s1Block().locator('[data-testid="m6-institution-found"]').isEnabled(),
      'S1 academy founding is enabled at month 1 after training');
    await runM6Command(page, () => s1Block().locator('[data-testid="m6-institution-found"]').click(),
      'found_institution(academy)');
    const academyRow = s1Block().locator('[data-testid="m6-institution-row"][data-blueprint-id="shinobi-m6:blueprint-academy"]');
    recordCheck(await academyRow.count() === 1, 'S1 institution list shows the academy');
    const academyText = (await academyRow.first().textContent() ?? '').trim();
    recordCheck(academyText.includes('学院（运行中）') && /学者一：/.test(academyText) && /学者二：/.test(academyText)
      && academyText.includes('月维护：食物 1、材料 0'),
    'academy row shows active status, both scholar slots and monthly upkeep', academyText);
    const historyAfterAcademy = await readHistoryRows(page);
    const academyFoundedEvent = historyAfterAcademy.find((row) =>
      row.type === 'institution_founded' && row.text.includes('学院'));
    recordCheck(academyFoundedEvent !== undefined && academyFoundedEvent.text.includes('成本：食物 8、材料 4'),
      'history records the academy founding cost in zh-CN', JSON.stringify(academyFoundedEvent));
    recordCheck(historyAfterAcademy.some((row) =>
      row.type === 'institution_role_changed' && row.text.includes('学者一')),
    'history records academy scholar role slot events in zh-CN');
    const characterName = await textOf(page, 'm6-character-name');
    recordCheck(characterName.length > 0 && characterName !== '无', 'controlled character inspector names the actor', characterName);
    const characterRoles = await textOf(page, 'm6-character-roles');
    recordCheck(characterRoles.includes('学院') && characterRoles.includes('学者'),
      'character inspector shows the controlled actor as an academy scholar', characterRoles);
    const characterRuler = await textOf(page, 'm6-character-ruler');
    recordCheck(characterRuler.includes('第一国'), 'character inspector shows the actor as ruler of 第一国', characterRuler);
    const researchAcademyOptions = await page.locator('[data-testid="m6-research-academy"] option').evaluateAll((options) =>
      options.map((option) => ({
        value: (option as HTMLOptionElement).value,
        label: (option.textContent ?? '').trim(),
      })));
    recordCheck(researchAcademyOptions.length >= 1
      && researchAcademyOptions.every((option) => /^institution_\d+$/.test(option.value)
        && option.label.startsWith('制度 ') && !option.label.startsWith('institution_')),
    'research academy options list active academies with zh-CN labels', JSON.stringify(researchAcademyOptions));
    const selectedAcademy = await page.locator('[data-testid="m6-research-academy"]').inputValue();
    recordCheck(/^institution_\d+$/.test(selectedAcademy),
      'research academy defaults to the active academy', selectedAcademy);
    recordCheck(await page.locator('[data-testid="m6-research-knowledge"]').inputValue() === RESEARCH_KNOWLEDGE_ID,
      'research target defaults to irrigation (knowledge-05)');
    recordCheck(await page.locator('[data-testid="m6-research-start"]').isEnabled(),
      'research start is enabled for the trained academy scholar');
    await assertKeyboardFocusVisible(page, 'm6-research-start', 'academy desktop');
    await captureStep(page, artifactDirectory, date, worldId, 3, 'institution-academy', {
      testId: 'm6-knowledge',
      block: 'start',
      offsetY: -24,
    });

    /* Step 04: player-started research at month 1 */
    await runM6Command(page, () => page.locator('[data-testid="m6-research-start"]').click(), 'start_research');
    const researchRow = page.locator('[data-testid="m6-research-row"]').first();
    const researchRowText = (await researchRow.textContent() ?? '').trim();
    recordCheck(researchRowText.includes('灌溉') && researchRowText.includes('0/48 点')
      && researchRowText.includes('每月材料 2'),
    'research project row shows the freshly started irrigation project', researchRowText);
    recordCheck(await page.locator('[data-testid="m6-research-start"]').isDisabled(),
      'research start is disabled once the research slot is busy');
    recordCheck((await textOf(page, 'm6-research-reason')) === '研究槽位已被占用',
      'busy research control explains the occupied slot', await textOf(page, 'm6-research-reason'));
    const historyAfterResearch = await readHistoryRows(page);
    const researchStartedRow = historyAfterResearch.find((row) =>
      row.type === 'research_started' && row.text.includes('灌溉'));
    recordCheck(researchStartedRow !== undefined && researchStartedRow.text.includes('研究开始')
      && researchStartedRow.text.includes('学者：') && researchStartedRow.month === '1',
    'history page records research_started for irrigation at month 1 in zh-CN',
    JSON.stringify(researchStartedRow));
    const researchStartedSequence = researchStartedRow?.sequence ?? 0;
    report.observed.researchStarted = {
      sequence: researchStartedSequence,
      month: researchStartedRow?.month ?? '',
      text: researchStartedRow?.text ?? '',
    };
    await captureStep(page, artifactDirectory, date, worldId, 4, 'research-started', {
      testId: 'm6-research-projects',
      block: 'center',
    });

    /* Step 05: travel to river-crossing (P2) at month 1 */
    await page.locator('[data-testid="m6-travel-destination"]').selectOption(RIVER_CROSSING_PROVINCE_ID);
    recordCheck(await page.locator('[data-testid="m6-travel"]').isEnabled(), 'travel control is enabled for the idle actor');
    await runM6Command(page, () => page.locator('[data-testid="m6-travel"]').click(), 'start_free_travel');
    recordCheck(await page.locator('[data-testid="m6-travel"]').isDisabled(), 'travel control is disabled while travelling');
    recordCheck((await textOf(page, 'm6-travel-reason')) === '受控角色正在进行其他活动',
      'busy travel control explains why it is disabled', await textOf(page, 'm6-travel-reason'));
    await captureStep(page, artifactDirectory, date, worldId, 5, 'travel', {
      testId: 'm6-actions',
      block: 'start',
      offsetY: -24,
    });
    await advanceM6Months(page, 1, 2);
    await advanceM6Months(page, 1, 3);

    /* Step 06: player village founding at month 3 */
    recordCheck(await page.locator('[data-testid="m6-train"]').isEnabled(),
      'actor is idle again after arriving at river-crossing');
    recordCheck((await textOf(page, 'm6-travel-reason')) === '受控角色已在目的地',
      'travel control explains the actor is already at the selected destination',
      await textOf(page, 'm6-travel-reason'));
    await page.locator('[data-testid="m6-village-parent"]').selectOption(S1_SETTLEMENT_ID);
    await page.locator('[data-testid="m6-village-province"]').selectOption(RIVER_CROSSING_PROVINCE_ID);
    const governorOptions = await page.locator('[data-testid="m6-village-governor"] option').evaluateAll((options) =>
      options.map((option) => ({
        value: (option as HTMLOptionElement).value,
        label: (option.textContent ?? '').trim(),
      })));
    recordCheck(governorOptions.length > 0
      && governorOptions.every((option) => /^character_[a-f0-9]+$/.test(option.value)
        && !option.label.startsWith('character_')),
    'governor options use zh-CN names, not raw character ids', JSON.stringify(governorOptions.slice(0, 3)));
    const governorId = governorOptions[0]!.value;
    await page.locator('[data-testid="m6-village-governor"]').selectOption(governorId);
    const villageCostText = await textOf(page, 'm6-village-cost');
    recordCheck(villageCostText === '建村成本：货币 12、食物 12、人口 200',
      'village founding cost is shown in zh-CN', villageCostText);
    recordCheck(await page.locator('[data-testid="m6-village-found"]').isEnabled(),
      'village founding is enabled after travelling with an eligible governor',
      await textOf(page, 'm6-village-reason'));
    await runM6Command(page, () => page.locator('[data-testid="m6-village-found"]').click(), 'found_village');
    const settlementRowsAfterVillage = await page.locator('[data-testid="m6-settlement-row"]').evaluateAll((rows) =>
      rows.map((row) => (row.textContent ?? '').trim()));
    recordCheck(settlementRowsAfterVillage.length === 7,
      'settlement page lists seven settlements after founding the village',
      String(settlementRowsAfterVillage.length));
    recordCheck(settlementRowsAfterVillage.some((row) =>
      row.includes('第 1 新村') && row.includes('人口：200') && row.includes('所属：第一国')),
    'new village row shows 200 migrants and nation membership', settlementRowsAfterVillage.join(' | '));
    recordCheck(settlementRowsAfterVillage.some((row) => row.includes('人口：800')),
      'parent settlement population drops to 800 (1000 - 200 migrants)');
    const populationAfterVillage = summarizeM6SettlementRows(settlementRowsAfterVillage);
    recordCheck(populationAfterVillage === M6_INITIAL_TOTAL_POPULATION,
      'settlement page population sum stays 6000 after village founding', String(populationAfterVillage));
    const historyAfterVillage = await readHistoryRows(page);
    const villageEventRow = historyAfterVillage.find((row) =>
      row.type === 'village_founded' && row.text.includes('第 1 新村'));
    recordCheck(villageEventRow !== undefined && villageEventRow.text.includes('新村建立')
      && villageEventRow.text.includes('迁入 200 人，转移货币 12、食物 12')
      && villageEventRow.text.includes('总督：'),
    'history page records the village founding with migrants and ledger transfers in zh-CN',
    JSON.stringify(villageEventRow));
    recordCheck((await page.locator(`[data-testid="m6-nation-row"]`).first().textContent() ?? '').includes('第一国'),
      'the new village joins 第一国');

    const m3Export = await exportM6World(page);
    const state3 = m3Export.archive.state;
    recordCheck(state3.worldId === worldId && state3.revision === initialSummary.revision + 9,
      'month-3 export has the same world id and expected revision',
      `${state3.worldId} rev=${state3.revision}`);
    recordCheck(state3.clock.monthIndex === 3, 'month-3 export is at month 3', String(state3.clock.monthIndex));
    const villageFoundedEvent = state3.events.find((event) => event.type === 'village_founded' && eventPayload(event).trigger === 'player');
    const villagePayload = eventPayload(villageFoundedEvent);
    recordCheck(villagePayload.settlementId === VILLAGE_SETTLEMENT_ID
      && villagePayload.parentSettlementId === S1_SETTLEMENT_ID
      && villagePayload.provinceId === RIVER_CROSSING_PROVINCE_ID
      && villagePayload.governorCharacterId === governorId
      && villagePayload.migrants === 200,
    'exported village_founded event records the UI-selected parent, province, governor and migrants',
    JSON.stringify(villagePayload));
    const villageTransferred = (villagePayload.transferred ?? {}) as { currency?: number; food?: number };
    recordCheck(villageTransferred.currency === 12 && villageTransferred.food === 12,
      'exported village_founded event records the 12 currency and 12 food transfer', JSON.stringify(villageTransferred));
    const s1CurrencyAccount = settlementAccount(state3, S1_SETTLEMENT_ID, CURRENCY_RESOURCE_ID);
    const villageCurrencyAccount = settlementAccount(state3, VILLAGE_SETTLEMENT_ID, CURRENCY_RESOURCE_ID);
    const s1FoodAccount = settlementAccount(state3, S1_SETTLEMENT_ID, FOOD_RESOURCE_ID);
    const villageFoodAccount = settlementAccount(state3, VILLAGE_SETTLEMENT_ID, FOOD_RESOURCE_ID);
    const transferEntries = state3.economy.ledger.filter((entry) =>
      entry.monthIndex === 3 && entry.reason === 'public_transfer');
    const hasTransfer = (
      from: ArchiveAccount,
      to: ArchiveAccount,
      resourceId: string,
      amount: number,
    ): boolean => transferEntries.some((entry) =>
      entry.accountId === from.accountId && entry.resourceId === resourceId && entry.delta === -amount
      && entry.counterpartyAccountId === to.accountId)
      && transferEntries.some((entry) =>
        entry.accountId === to.accountId && entry.resourceId === resourceId && entry.delta === amount
        && entry.counterpartyAccountId === from.accountId);
    recordCheck(hasTransfer(s1CurrencyAccount, villageCurrencyAccount, CURRENCY_RESOURCE_ID, 12),
      'month-3 ledger records the 12 currency transfer from S1 to the new village');
    recordCheck(hasTransfer(s1FoodAccount, villageFoodAccount, FOOD_RESOURCE_ID, 12),
      'month-3 ledger records the 12 food transfer from S1 to the new village');
    const state3Population = totalPopulation(state3);
    const conservation3 = checkM6Conservation({
      population: state3Population,
      casualties: state3.civics.casualtiesTotal,
      currency: totalCurrency(state3),
    });
    recordCheck(conservation3.ok, 'month-3 exported state conserves population and currency', conservation3.problems.join('; '));
    const s1MaterialsMonth3 = state3.economy.ledger.filter((entry) =>
      entry.monthIndex === 3 && entry.accountId === settlementAccount(state3, S1_SETTLEMENT_ID, MATERIALS_RESOURCE_ID).accountId);
    recordCheck(s1MaterialsMonth3.some((entry) => entry.reason === 'production' && entry.delta === 3),
      'month-3 ledger contains the +3 materials civics production (workshop output 2 + forged-tools 1)',
      s1MaterialsMonth3.map((entry) => `${entry.reason}:${entry.delta}`).join(','));
    recordCheck(s1MaterialsMonth3.some((entry) => entry.reason === 'consumption' && entry.delta === -2),
      'month-3 ledger contains the -2 research materials consumption',
      s1MaterialsMonth3.map((entry) => `${entry.reason}:${entry.delta}`).join(','));
    const s1FoodMonth3 = state3.economy.ledger.filter((entry) =>
      entry.monthIndex === 3 && entry.accountId === s1FoodAccount.accountId);
    recordCheck(s1FoodMonth3.some((entry) => entry.reason === 'consumption' && entry.delta === -2),
      'month-3 ledger contains the -2 institution upkeep consumption',
      s1FoodMonth3.map((entry) => `${entry.reason}:${entry.delta}`).join(','));
    const startedPayload = eventPayload(state3.events.find((event) =>
      event.type === 'research_started' && eventPayload(event).knowledgeId === RESEARCH_KNOWLEDGE_ID));
    recordCheck(startedPayload.trigger === 'player',
      'exported research_started event is player-triggered', JSON.stringify(startedPayload));
    recordCheck(Array.isArray(startedPayload.scholarIds)
      && (startedPayload.scholarIds as string[]).includes(state3.politics.controlledCharacterId ?? ''),
    'exported research_started event lists the controlled actor as a scholar', JSON.stringify(startedPayload.scholarIds));
    report.observed.village = {
      settlementId: VILLAGE_SETTLEMENT_ID,
      parentSettlementId: S1_SETTLEMENT_ID,
      provinceId: RIVER_CROSSING_PROVINCE_ID,
      governorCharacterId: governorId,
      governorLabel: governorOptions[0]!.label,
      migrants: 200,
      transferred: villageTransferred,
      uiPopulationSum: populationAfterVillage,
      exportedPopulationSum: state3Population,
      revision: state3.revision,
    };
    report.observed.researchStart = {
      projectId: startedPayload.projectId ?? null,
      knowledgeId: RESEARCH_KNOWLEDGE_ID,
      trigger: startedPayload.trigger ?? null,
      scholarIds: startedPayload.scholarIds ?? [],
    };
    await captureStep(page, artifactDirectory, date, worldId, 6, 'village-founded', {
      testId: 'm6-settlements',
      block: 'start',
      offsetY: -24,
    });

    /* Step 07: advance to the research breakthrough */
    let month = 3;
    while (month < 12) {
      if (await knowledgeStatusOf(page, RESEARCH_KNOWLEDGE_ID) === '已知') break;
      month += 1;
      await advanceM6Months(page, 1, month);
    }
    const breakthroughStatus = await knowledgeStatusOf(page, RESEARCH_KNOWLEDGE_ID);
    recordCheck(breakthroughStatus === '已知',
      'irrigation reaches a research breakthrough by month 12',
      `month=${month} status=${breakthroughStatus}`);
    const knowledgeRow = page.locator(`[data-testid="m6-knowledge-row"][data-knowledge-id="${RESEARCH_KNOWLEDGE_ID}"]`);
    const knowledgeRowText = (await knowledgeRow.textContent() ?? '').trim();
    recordCheck(knowledgeRowText.includes('灌溉') && knowledgeRowText.includes('已知'),
      'knowledge table shows irrigation as known after the breakthrough', knowledgeRowText);
    const carriersText = (await knowledgeRow.locator('[data-testid="m6-knowledge-carriers"]').textContent() ?? '').trim();
    recordCheck(Number(carriersText) >= 1, 'invented knowledge has at least one living carrier', carriersText);
    const historyAfterBreakthrough = await readHistoryRows(page);
    const inventedRow = historyAfterBreakthrough.find((row) =>
      row.type === 'knowledge_invented' && row.text.includes('灌溉'));
    recordCheck(inventedRow !== undefined && inventedRow.text.includes('知识发明')
      && inventedRow.text.includes('经研究发明') && inventedRow.text.includes('发明者：'),
    'history page records knowledge_invented for irrigation in zh-CN', JSON.stringify(inventedRow));
    recordCheck(inventedRow !== undefined && inventedRow.sequence > researchStartedSequence,
      'knowledge_invented follows the month-1 research_started in event sequence order',
      `${inventedRow?.sequence} vs ${researchStartedSequence}`);
    recordCheck(!historyAfterBreakthrough.some((row) => row.type === 'research_started' && row.text.includes('灌溉')),
      `the month-1 research_started row has aged out of the newest ${HISTORY_WINDOW}-event history window`,
      `historyRows=${historyAfterBreakthrough.length}`);
    report.observed.historyWindow = {
      limit: HISTORY_WINDOW,
      researchStartedSequence,
      knowledgeInventedSequence: inventedRow?.sequence ?? 0,
      knowledgeInventedMonth: inventedRow?.month ?? '',
      knowledgeInventedText: inventedRow?.text ?? '',
      researchStartedVisibleAtBreakthrough: false,
    };
    report.observed.breakthrough = {
      month,
      knowledgeId: RESEARCH_KNOWLEDGE_ID,
      carriers: Number(carriersText),
    };
    await captureStep(page, artifactDirectory, date, worldId, 7, 'knowledge-invented', {
      testId: 'm6-knowledge',
      block: 'start',
      offsetY: -24,
    });

    /* Step 08: declare war at month 8 */
    await waitForM6Idle(page);
    const warTargetOptions = await page.locator('[data-testid="m6-war-target"] option').evaluateAll((options) =>
      options.map((option) => ({
        value: (option as HTMLOptionElement).value,
        label: (option.textContent ?? '').trim(),
      })));
    recordCheck(warTargetOptions.length === 1 && warTargetOptions[0]!.value === TARGET_NATION_ID
      && warTargetOptions[0]!.label === '第二国',
    'war target selector offers only the rival nation 第二国', JSON.stringify(warTargetOptions));
    recordCheck(await page.locator('[data-testid="m6-war-declare"]').isEnabled(),
      'war declaration is enabled for the ruling actor', await textOf(page, 'm6-war-declare-reason'));
    await runM6Command(page, () => page.locator('[data-testid="m6-war-declare"]').click(), 'declare_war');
    recordCheck(await page.locator('[data-testid="m6-war-row"]').count() === 1, 'war list shows one active war');
    recordCheck(await textOf(page, 'm6-war-line') === '第一国 对 第二国（战争 1）',
      'war line names both nations and the war in zh-CN', await textOf(page, 'm6-war-line'));
    recordCheck(await textOf(page, 'm6-war-cost-monthly') === '每月军需：每方食物 4、材料 1',
      'war row shows the monthly supply rule in zh-CN', await textOf(page, 'm6-war-cost-monthly'));
    recordCheck(await textOf(page, 'm6-war-cost-total') === '累计：食物 0、材料 0、伤亡 0',
      'war row starts with zero cumulative cost and casualties', await textOf(page, 'm6-war-cost-total'));
    recordCheck(await textOf(page, 'm6-war-score') === '战况：0', 'war row starts at score 0', await textOf(page, 'm6-war-score'));
    recordCheck(await textOf(page, 'm6-war-duration') === '已进行 1 月',
      'war row shows the declaration month duration', await textOf(page, 'm6-war-duration'));
    const nationIntimate = await page.locator('[data-testid="m6-nation-row"]').evaluateAll((rows) =>
      rows.map((row) => (row.textContent ?? '').trim()));
    recordCheck(nationIntimate.length === 2 && nationIntimate.every((text) => text.includes('交战中')),
      'both nations show the at-war state', nationIntimate.join(' | '));
    const historyAtWarDeclared = await readHistoryRows(page);
    const warDeclaredRow = historyAtWarDeclared.find((row) => row.type === 'war_declared');
    recordCheck(warDeclaredRow !== undefined && warDeclaredRow.text.includes('战争爆发')
      && warDeclaredRow.text.includes('第一国 对 第二国') && warDeclaredRow.text.includes('原因：玩家'),
    'history page records war_declared caused by the player in zh-CN', JSON.stringify(warDeclaredRow));
    await captureStep(page, artifactDirectory, date, worldId, 8, 'war-declared', {
      testId: 'm6-wars',
      block: 'start',
      offsetY: -24,
    });

    /* Step 09: two campaign months with cost, casualties and legitimacy */
    await advanceM6Months(page, 1, 9);
    recordCheck(await textOf(page, 'm6-war-score') === '战况：1', 'month-9 campaign raises the war score to 1',
      await textOf(page, 'm6-war-score'));
    recordCheck(await textOf(page, 'm6-war-duration') === '已进行 2 月', 'month-9 war duration is 2 months',
      await textOf(page, 'm6-war-duration'));
    recordCheck(await textOf(page, 'm6-war-cost-total') === '累计：食物 8、材料 2、伤亡 40',
      'month-9 war row shows cumulative cost 8 food, 2 materials and 40 casualties',
      await textOf(page, 'm6-war-cost-total'));
    const nationLegitimacy9 = await page.locator('[data-testid="m6-nation-row"] [data-testid="m6-nation-legitimacy"]').evaluateAll((cells) =>
      cells.map((cell) => (cell.textContent ?? '').trim()));
    recordCheck(nationLegitimacy9[0] === '合法性：6650/10000' && nationLegitimacy9[1] === '合法性：6150/10000',
      'month-9 campaign shifts both nations\' legitimacy', nationLegitimacy9.join(' | '));
    const historyMonth9 = await readHistoryRows(page);
    const campaignRow9 = historyMonth9.find((row) =>
      row.type === 'war_campaign_resolved' && row.text.includes('伤亡 10/30'));
    recordCheck(campaignRow9 !== undefined && campaignRow9.text.includes('战役结算')
      && campaignRow9.text.includes('第一国 占优') && campaignRow9.text.includes('战况 1'),
    'history page records the month-9 campaign result in zh-CN', JSON.stringify(campaignRow9));
    await advanceM6Months(page, 1, 10);
    recordCheck(await textOf(page, 'm6-war-score') === '战况：2', 'month-10 campaign raises the war score to 2',
      await textOf(page, 'm6-war-score'));
    recordCheck(await textOf(page, 'm6-war-duration') === '已进行 3 月', 'month-10 war duration is 3 months',
      await textOf(page, 'm6-war-duration'));
    recordCheck(await textOf(page, 'm6-war-cost-total') === '累计：食物 14、材料 4、伤亡 79',
      'month-10 war row shows cumulative cost 14 food, 4 materials and 79 casualties',
      await textOf(page, 'm6-war-cost-total'));
    const nationLegitimacy10 = await page.locator('[data-testid="m6-nation-row"] [data-testid="m6-nation-legitimacy"]').evaluateAll((cells) =>
      cells.map((cell) => (cell.textContent ?? '').trim()));
    recordCheck(nationLegitimacy10[0] === '合法性：6900/10000' && nationLegitimacy10[1] === '合法性：5900/10000',
      'month-10 campaign shifts both nations\' legitimacy', nationLegitimacy10.join(' | '));
    const historyMonth10 = await readHistoryRows(page);
    const campaignRow10 = historyMonth10.find((row) =>
      row.type === 'war_campaign_resolved' && row.text.includes('伤亡 9/30'));
    recordCheck(campaignRow10 !== undefined && campaignRow10.text.includes('战役结算')
      && campaignRow10.text.includes('战况 2'),
    'history page records the month-10 campaign result in zh-CN', JSON.stringify(campaignRow10));
    await captureStep(page, artifactDirectory, date, worldId, 9, 'war-campaign', {
      testId: 'm6-war-cost-total',
      block: 'center',
    });

    /* Step 10: white peace and the truce that blocks redeclaration */
    recordCheck(await page.locator('[data-testid="m6-war-peace"]').isEnabled(),
      'propose peace is enabled for the war');
    await runM6Command(page, () => page.locator('[data-testid="m6-war-peace"]').click(), 'propose_peace');
    recordCheck(await textOf(page, 'm6-wars-empty') === '当前没有战争。',
      'war list is empty after the white peace', await textOf(page, 'm6-wars-empty'));
    recordCheck(await page.locator('[data-testid="m6-war-declare"]').isDisabled(),
      'war declaration is disabled during the truce');
    recordCheck(await textOf(page, 'm6-war-declare-reason') === '休战期内不能宣战',
      'truce block reason is shown in zh-CN', await textOf(page, 'm6-war-declare-reason'));
    const nationTextsAfterPeace = await page.locator('[data-testid="m6-nation-row"]').evaluateAll((rows) =>
      rows.map((row) => (row.textContent ?? '').trim()));
    recordCheck(nationTextsAfterPeace.length === 2
      && nationTextsAfterPeace.every((text) => text.includes('休战至第 22 月') && !text.includes('交战中')),
    'both nations show the truce until month 22 after white peace', nationTextsAfterPeace.join(' | '));
    const historyAfterPeace = await readHistoryRows(page);
    const warEndedRow = historyAfterPeace.find((row) => row.type === 'war_ended');
    recordCheck(warEndedRow !== undefined && warEndedRow.text.includes('战争结束')
      && warEndedRow.text.includes('白和平') && warEndedRow.text.includes('休战至第 22 月')
      && warEndedRow.text.includes('累计食物 14、材料 4、伤亡 79'),
    'history page records the white peace, truce and cumulative war cost in zh-CN', JSON.stringify(warEndedRow));
    await assertDisabledReasonsZh(page, 'after white peace');
    await captureStep(page, artifactDirectory, date, worldId, 10, 'peace-truce', {
      testId: 'm6-wars',
      block: 'start',
      offsetY: -24,
    });

    /* Export the post-peace world and verify the archive chain */
    const m10Export = await exportM6World(page);
    const state10 = m10Export.archive.state;
    const checksumBeforeReload = m10Export.archive.checksum;
    const summary10 = await readM6Summary(page);
    recordCheck(state10.worldId === worldId && state10.clock.monthIndex === 10
      && state10.revision === summary10.revision,
    'post-peace export matches the UI world, month and revision',
    `${state10.worldId} m${state10.clock.monthIndex} r${state10.revision} vs m${summary10.month} r${summary10.revision}`);
    const state10Population = totalPopulation(state10);
    const conservation10 = checkM6Conservation({
      population: state10Population,
      casualties: state10.civics.casualtiesTotal,
      currency: totalCurrency(state10),
    });
    recordCheck(conservation10.ok,
      `post-war state conserves population+casualties=6000 and currency=144 (population ${state10Population}, casualties ${state10.civics.casualtiesTotal}, currency ${totalCurrency(state10)})`,
      conservation10.problems.join('; '));
    const inventedEvent = state10.events.find((event) =>
      event.type === 'knowledge_invented' && eventPayload(event).knowledgeId === RESEARCH_KNOWLEDGE_ID
      && eventPayload(event).origin !== 'initial');
    const inventedPayload = eventPayload(inventedEvent);
    recordCheck(inventedPayload.origin === 'research' && inventedPayload.projectId === startedPayload.projectId
      && inventedPayload.projectId !== null,
    'exported knowledge_invented follows the player research project (same projectId)',
    JSON.stringify(inventedPayload));
    const warDeclaredEvent = state10.events.find((event) =>
      event.type === 'war_declared' && eventPayload(event).aggressorNationId === NATION_ONE_ID);
    const warDeclaredPayload = eventPayload(warDeclaredEvent);
    recordCheck(warDeclaredPayload.defenderNationId === TARGET_NATION_ID && warDeclaredPayload.reason === 'player',
      'exported war_declared names 第二国 as defender with the player reason', JSON.stringify(warDeclaredPayload));
    const campaignEvents = state10.events.filter((event) => event.type === 'war_campaign_resolved');
    recordCheck(campaignEvents.length === 2, 'exported history contains two war campaigns', String(campaignEvents.length));
    const warEndedEvent = state10.events.find((event) => event.type === 'war_ended');
    const warEndedPayload = eventPayload(warEndedEvent);
    const warCost = (warEndedPayload.cost ?? {}) as Record<string, number>;
    recordCheck(warEndedPayload.outcome === 'white_peace' && warEndedPayload.truceUntilMonthIndex === 22
      && warEndedPayload.winnerNationId === null && warEndedPayload.indemnityCurrency === 0,
    'exported war_ended records the white peace, no winner and the month-22 truce', JSON.stringify(warEndedPayload));
    recordCheck(warCost.foodA === 7 && warCost.foodD === 7 && warCost.matsA === 2 && warCost.matsD === 2
      && warCost.casualtiesA === 19 && warCost.casualtiesD === 60,
    'exported war_ended cost reconciles supply and casualties for both sides', JSON.stringify(warCost));
    const truce = state10.civics.truces.find((entry) =>
      (entry.nationIdLow === NATION_ONE_ID && entry.nationIdHigh === TARGET_NATION_ID)
      || (entry.nationIdLow === TARGET_NATION_ID && entry.nationIdHigh === NATION_ONE_ID));
    recordCheck(truce !== undefined && truce.untilMonthIndex === 22,
      'exported civics state records the truce until month 22', JSON.stringify(truce));
    recordCheck(state10.civics.wars.length === 0, 'exported civics state has no active wars');
    recordCheck(state10.civics.knowledge.find((entry) => entry.knowledgeId === RESEARCH_KNOWLEDGE_ID)?.status === 'known',
      'exported civics state marks irrigation as known');
    recordCheck(state10.civics.villages.some((village) => village.settlementId === VILLAGE_SETTLEMENT_ID),
      'exported civics state includes the player-founded village');
    const s1MaterialsAccount10 = settlementAccount(state10, S1_SETTLEMENT_ID, MATERIALS_RESOURCE_ID);
    const s1FoodAccount10 = settlementAccount(state10, S1_SETTLEMENT_ID, FOOD_RESOURCE_ID);
    const warSupplyMonth9 = state10.economy.ledger.filter((entry) =>
      entry.monthIndex === 9
      && ((entry.accountId === s1FoodAccount10.accountId && entry.resourceId === FOOD_RESOURCE_ID)
        || (entry.accountId === s1MaterialsAccount10.accountId && entry.resourceId === MATERIALS_RESOURCE_ID)));
    recordCheck(warSupplyMonth9.some((entry) => entry.reason === 'consumption' && entry.delta === -4),
      'month-9 ledger records the capital war food supply consumption (-4)',
      warSupplyMonth9.map((entry) => `${entry.resourceId.split(':').pop()}:${entry.delta}`).join(','));
    recordCheck(warSupplyMonth9.some((entry) => entry.reason === 'consumption' && entry.delta === -1),
      'month-9 ledger records the capital war materials supply consumption (-1)',
      warSupplyMonth9.map((entry) => `${entry.resourceId.split(':').pop()}:${entry.delta}`).join(','));
    report.month = state10.clock.monthIndex;
    report.revision = state10.revision;
    report.observed.war = {
      warId: warDeclaredPayload.warId ?? null,
      declaredMonth: warDeclaredEvent?.monthIndex ?? null,
      declaredRevision: summary10.revision,
      campaigns: campaignEvents.map((event) => ({
        sequence: event.sequence,
        month: event.monthIndex,
        scoreAfter: eventPayload(event).scoreAfter ?? null,
        casualtiesA: eventPayload(event).casualtiesA ?? null,
        casualtiesD: eventPayload(event).casualtiesD ?? null,
      })),
      outcome: warEndedPayload.outcome ?? null,
      truceUntilMonthIndex: warEndedPayload.truceUntilMonthIndex ?? null,
      cost: warCost,
      uiRows: {
        month9: '累计：食物 8、材料 2、伤亡 40',
        month10: '累计：食物 14、材料 4、伤亡 79',
        legitimacy9: nationLegitimacy9,
        legitimacy10: nationLegitimacy10,
      },
      populationSum: state10Population,
      casualtiesTotal: state10.civics.casualtiesTotal,
      currencyTotal: totalCurrency(state10),
    };
    report.observed.postPeace = {
      month: report.month,
      revision: report.revision,
      checksum: checksumBeforeReload,
      exportBytes: Buffer.byteLength(m10Export.outputText, 'utf8'),
    };

    /* Step 11: save -> reload -> reopen -> identical state and checksum */
    await waitForM6Idle(page);
    await page.locator('[data-testid="m6-save"]').click();
    await page.waitForFunction((revision) => {
      const status = document.querySelector('[data-testid="m6-status"]');
      const advance = document.querySelector('[data-testid="m6-advance"]');
      return (status?.textContent ?? '').includes(`已保存 M6 世界，修订版 ${revision}。`)
        && status?.getAttribute('data-tone') === 'good'
        && advance instanceof HTMLButtonElement && !advance.disabled;
    }, report.revision, { timeout: 240_000 });
    recordCheck((await textOf(page, 'm6-status')).includes(`已保存 M6 世界，修订版 ${report.revision}。`),
      'save confirms the stored revision in zh-CN', await textOf(page, 'm6-status'));
    const snapshotBeforeReload = await captureUiSnapshot(page);
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-testid="m6-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    const reloadedTitle = await page.title();
    recordCheck(reloadedTitle === M6_PRODUCT_TITLE,
      'document.title stays the stable product name after reload', reloadedTitle);
    const prefilledWorldId = await page.locator('[data-testid="m6-world-id"]').inputValue();
    recordCheck(prefilledWorldId === worldId,
      'M6 entry prefills the last stored world id after reload', prefilledWorldId);
    await page.locator('[data-testid="m6-load"]').click();
    await page.locator('[data-testid="m6-view"]').waitFor({ state: 'visible', timeout: 300_000 });
    await waitForM6Ready(page);
    const snapshotAfterReload = await captureUiSnapshot(page);
    recordCheck(snapshotAfterReload.month === snapshotBeforeReload.month
      && snapshotAfterReload.revision === snapshotBeforeReload.revision,
    'reopened world preserves month and revision',
    `${snapshotAfterReload.month}/${snapshotAfterReload.revision} vs ${snapshotBeforeReload.month}/${snapshotBeforeReload.revision}`);
    recordCheck(snapshotAfterReload.knowledgeStatus === snapshotBeforeReload.knowledgeStatus
      && snapshotAfterReload.knowledgeStatus === '已知',
    'reopened world preserves the invented knowledge status', snapshotAfterReload.knowledgeStatus);
    recordCheck(snapshotAfterReload.warsText === snapshotBeforeReload.warsText
      && snapshotAfterReload.warsText.includes('当前没有战争。'),
    'reopened world preserves the empty war list', snapshotAfterReload.warsText);
    recordCheck(JSON.stringify(snapshotAfterReload.nationTexts) === JSON.stringify(snapshotBeforeReload.nationTexts)
      && snapshotAfterReload.nationTexts.every((text) => text.includes('休战至第 22 月')),
    'reopened world preserves the nation truce display', snapshotAfterReload.nationTexts.join(' | '));
    recordCheck(JSON.stringify(snapshotAfterReload.settlementRows) === JSON.stringify(snapshotBeforeReload.settlementRows),
      'reopened world preserves every settlement row', JSON.stringify(snapshotAfterReload.settlementRows));
    recordCheck(snapshotAfterReload.historyRows === snapshotBeforeReload.historyRows,
      'reopened world preserves the history row window',
      `${snapshotAfterReload.historyRows} vs ${snapshotBeforeReload.historyRows}`);
    recordCheck(snapshotAfterReload.characterName === snapshotBeforeReload.characterName
      && snapshotAfterReload.characterRoles === snapshotBeforeReload.characterRoles
      && snapshotAfterReload.characterRuler === snapshotBeforeReload.characterRuler,
    'reopened world preserves the character inspector');
    recordCheck(await page.locator('[data-testid="m6-war-declare"]').isDisabled()
      && await textOf(page, 'm6-war-declare-reason') === '休战期内不能宣战',
    'reopened world keeps the truce block on war declaration');

    const reopenedExport = await exportM6World(page);
    const stateAfterReopen = reopenedExport.archive.state;
    recordCheck(reopenedExport.archive.checksum === checksumBeforeReload,
      'reopened export preserves the canonical state checksum (hash)',
      `${reopenedExport.archive.checksum} vs ${checksumBeforeReload}`);
    recordCheck(stateAfterReopen.revision === state10.revision && stateAfterReopen.clock.monthIndex === state10.clock.monthIndex
      && JSON.stringify(stateAfterReopen.civics) === JSON.stringify(state10.civics),
    'reopened export preserves revision, month and the full civics state');
    recordCheck(JSON.stringify(stateAfterReopen.economy.settlements) === JSON.stringify(state10.economy.settlements)
      && totalPopulation(stateAfterReopen) === state10Population,
    'reopened export preserves settlement populations');
    recordCheck(JSON.stringify(stateAfterReopen) === JSON.stringify(state10),
      'reopened exported state is byte-for-byte identical to the pre-reload state');
    report.observed.saveReopen = {
      savedRevision: report.revision,
      month: report.month,
      checksumBeforeReload,
      checksumAfterReopen: reopenedExport.archive.checksum,
      historyRows: snapshotAfterReload.historyRows,
      settlementRows: snapshotAfterReload.settlementRows.length,
    };

    /* Mobile verification of the reopened world + hidden import control contract */
    const importFile = page.locator('[data-testid="m6-import-file"]');
    recordCheck(await importFile.count() === 1, 'hidden import file input is present in the actions section');
    recordCheck(await importFile.getAttribute('type') === 'file', 'import control is a file input');
    const importAccept = await importFile.getAttribute('accept') ?? '';
    recordCheck(importAccept.includes('json'), 'import control accepts JSON archive files', importAccept);
    const importLabel = await importFile.getAttribute('aria-label') ?? '';
    assertChineseText(importLabel, 'import control aria-label');
    recordCheck((await importFile.getAttribute('class') ?? '').includes('m6-visually-hidden'),
      'import file input stays visually hidden for keyboard users');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertKeyControlsWithinViewport(page, 'reopened mobile');
    await assertKeyboardFocusVisible(page, 'm6-save', 'reopened mobile');
    await assertKeyboardFocusVisible(page, 'm6-travel-destination', 'reopened mobile');
    await assertKeyboardFocusVisible(page, 'm6-history-scroll', 'reopened mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await captureStep(page, artifactDirectory, date, worldId, 11, 'save-reload-reopen', {
      testId: 'm6-world-summary',
      block: 'start',
      offsetY: -24,
    });
    await assertDisabledReasonsZh(page, 'reopened civilization');

    const summaryProblems = validateM6SmokeSummary(buildM6SmokeSummary(report));
    recordCheck(summaryProblems.length === 0, 'generated smoke summary passes its own contract validation',
      summaryProblems.join('; '));
    recordCheck(errors.length === 0, 'no browser page or console errors across the M6 flow', errors.join(' | '));
    report.observed.pageErrors = errors.length;
    report.observed.steps = report.steps.length;
    report.observed.screenshots = report.screenshots.length;
    report.observed.finishedAt = new Date().toISOString();
  } finally {
    await context?.close();
    await browser?.close();
    server.kill();
  }
}

const directRun = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (directRun) {
  let args: M6SmokeArgs | null = null;
  try {
    args = parseM6SmokeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (args?.help === true) {
    console.log(M6_SMOKE_HELP);
  } else if (args !== null) {
    try {
      await main(args);
    } catch (error) {
      recordFailure(error);
      process.exitCode = 1;
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    } finally {
      printSummary();
    }
  }
}
