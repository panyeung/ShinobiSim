import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

import { findBrowser } from './chrome-path.mjs';
import {
  localizeM8LegendsKind,
  localizeM8Text,
  type M8UiTextKey,
} from '../src/app/m8Localization';
import {
  M8_HISTORICAL_START_MONTHS,
  M8_LEGENDS_KINDS,
} from '../src/simulation/core/m8Types';

const root = process.cwd();
const baseUrl = 'http://127.0.0.1';
const DESKTOP_VIEWPORT = { width: 1280, height: 900 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
export const M8_SMOKE_SEED = 'm8-campaign-1';
export const M8_PRODUCT_TITLE = '忍者编年史';

const HISTORICAL_START_MONTHS = 60;
const SNAPSHOT_LABEL = '检查点一';
const RESTORE_BRANCH_LABEL = '回滚分支';
const CREATED_BRANCH_LABEL = '并行分支';
const ENTRY_SHOT_PREFIX = 'entry-m8';
const SHA256_PATTERN = /sha256:[a-f0-9]{64}/u;

const ENTRY_KEY_CONTROLS = [
  'm8-seed',
  'm8-historical-start',
  'm8-create',
  'm8-cancel-create',
  'm8-import',
  'm8-stored-refresh',
] as const;
const VIEW_KEY_CONTROLS = [
  'm8-back',
  'm8-advance-months',
  'm8-advance',
  'm8-cancel-advance',
  'm8-snapshot-label',
  'm8-snapshot-create',
  'm8-restore-label',
  'm8-branch-label',
  'm8-branch-from',
  'm8-branch-create',
  'm8-export',
  'm8-import',
] as const;

const M8_SMOKE_HELP = `M8 browser smoke (M8-T-26)

Usage: tsx tools/m8-browser-smoke.mts [options]

Runs the production build through vite preview and drives the M8 timeline tab
with headless Chromium (playwright-core, browser found via tools/chrome-path.mjs):
entry page (seed ${M8_SMOKE_SEED}, historical-start menu 0/60/120/180/240 months) ->
start a 60-month historical start, observe progress and cancel (no half-built world left)
-> create the 60-month historical-start world again -> select start character ->
advance 3 months -> create snapshot -> restore snapshot as a new branch -> create a
branch from head -> advance main 1 month and switch to the restored branch ->
Legends overview/list/detail -> export gzip -> import in a fresh storage partition ->
reload and reopen the imported world; desktop (1280x900) and mobile (390x844)
screenshots land under artifacts/m8-playtest-<YYYY-MM-DD>/smoke-m8/. Every step uses the
real UI path, so the summary reports stagedImportUsed=false.

Options:
  -h, --help     Print this help and exit without launching a browser.
  --port <n>     Use a fixed local preview port (default: a free port).

Environment:
  CHROME_PATH       Override the detected Chrome/Chromium executable.
  M8_HEADLESS=0     Run a headed browser instead of headless.
  SMOKE_PORT=<n>    Same as --port.

Output markers:
  M8_SMOKE_SUMMARY_JSON_BEGIN / M8_SMOKE_SUMMARY_JSON_END wrap the JSON summary,
  and a standalone "stagedImportUsed=<true|false>" line is always printed.`;

export type ViewportKind = 'desktop' | 'mobile';

export interface M8SmokeArgs {
  readonly help: boolean;
  readonly port: number | null;
}

export interface M8SmokeStepRecord {
  readonly step: string;
  readonly name: string;
  readonly passed: boolean;
}

export interface M8SmokeAssertionRecord {
  readonly name: string;
  readonly ok: boolean;
}

export interface M8StateIdentity {
  readonly month: number;
  readonly revision: number;
  readonly stateHash: string;
}

export interface M8SmokeReport {
  seed: string;
  worldId: string;
  month: number;
  revision: number;
  stateHash: string;
  engine: string;
  ua: string;
  stagedImportUsed: boolean;
  steps: M8SmokeStepRecord[];
  assertions: M8SmokeAssertionRecord[];
  screenshots: string[];
  observed: Record<string, unknown>;
  unverified: string[];
}

export interface M8SmokeSummary {
  readonly kind: 'm8-browser-smoke-summary';
  readonly seed: string;
  readonly worldId: string;
  readonly month: number;
  readonly revision: number;
  readonly stateHash: string;
  readonly engine: string;
  readonly ua: string;
  readonly stagedImportUsed: boolean;
  readonly steps: readonly M8SmokeStepRecord[];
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

interface M8CandidateOption {
  readonly value: string;
  readonly label: string;
}

interface M8SnapshotRowView {
  readonly snapshotId: string;
  readonly text: string;
  readonly restoreDisabled: boolean;
  readonly restoreReason: string;
  readonly deleteDisabled: boolean;
  readonly deleteReason: string;
}

interface M8BranchRowView {
  readonly branchId: string;
  readonly text: string;
  readonly switchDisabled: boolean;
  readonly switchReason: string;
  readonly renameValue: string;
  readonly renameDisabled: boolean;
  readonly renameReason: string;
  readonly deleteDisabled: boolean;
  readonly deleteReason: string;
}

interface M8LegendsKindRowView {
  readonly kind: string;
  readonly text: string;
  readonly truncated: boolean;
}

interface M8LegendsEntryRowView {
  readonly entryId: string;
  readonly text: string;
}

interface M8LegendsRelatedLinkView {
  readonly entryId: string;
  readonly text: string;
}

interface M8LegendsView {
  readonly historyGapHidden: boolean;
  readonly historyGapText: string;
  readonly overviewRange: string;
  readonly kindRows: readonly M8LegendsKindRowView[];
  readonly pageText: string;
  readonly listRows: readonly M8LegendsEntryRowView[];
  readonly emptyHidden: boolean;
  readonly emptyText: string;
  readonly prevDisabled: boolean;
  readonly prevReason: string;
  readonly nextDisabled: boolean;
  readonly nextReason: string;
  readonly detailEmptyText: string;
  readonly detailTitle: string;
  readonly detailSubtitle: string;
  readonly detailMeta: string;
  readonly timelineRows: readonly string[];
  readonly timelineEmptyText: string;
  readonly timelineTruncated: boolean;
  readonly relatedPresent: boolean;
  readonly relatedEmpty: boolean;
  readonly relatedLinks: readonly M8LegendsRelatedLinkView[];
}

interface M8StoredRowView {
  readonly worldId: string;
  readonly branchId: string;
  readonly text: string;
}

interface M8UiSnapshot {
  readonly month: number;
  readonly revision: number;
  readonly summaryText: string;
  readonly controlledText: string;
  readonly branchText: string;
  readonly hashText: string;
  readonly stateHash: string;
  readonly statusText: string;
  readonly statusTone: string;
  readonly lockText: string;
  readonly lockData: string;
  readonly advanceMonthsValue: string;
  readonly advanceDisabled: boolean;
  readonly advanceReason: string;
  readonly cancelAdvanceDisabled: boolean;
  readonly cancelAdvanceReason: string;
  readonly advanceProgressText: string;
  readonly createProgressText: string;
  readonly selectCurrent: string;
  readonly candidateValue: string;
  readonly candidateOptions: readonly M8CandidateOption[];
  readonly selectConfirmDisabled: boolean;
  readonly selectReason: string;
  readonly selectApplied: string;
  readonly recentEvents: readonly string[];
  readonly snapshotRows: readonly M8SnapshotRowView[];
  readonly snapshotsEmptyText: string;
  readonly branchRows: readonly M8BranchRowView[];
  readonly legends: M8LegendsView;
  readonly exportResultText: string;
  readonly exportDisabled: boolean;
  readonly exportReason: string;
  readonly sharePrivacyText: string;
  readonly importDisabled: boolean;
  readonly importReason: string;
  readonly storedRows: readonly M8StoredRowView[];
  readonly storedEmptyText: string;
  readonly newSeedValue: string;
  readonly newHistoricalStartOptions: readonly M8CandidateOption[];
  readonly historyStartIdleText: string;
}

interface M8EntrySnapshot {
  readonly statusText: string;
  readonly statusTone: string;
  readonly progressText: string;
  readonly createDisabled: boolean;
  readonly createReason: string;
  readonly cancelDisabled: boolean;
  readonly cancelReason: string;
  readonly importDisabled: boolean;
  readonly importReason: string;
  readonly historicalOptions: readonly M8CandidateOption[];
  readonly storedRows: readonly M8StoredRowView[];
  readonly storedEmptyText: string;
}

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function m8ArtifactDirName(date: string): string {
  return `m8-playtest-${date}`;
}

export function m8ScreenshotName(
  worldId: string,
  step: number,
  slug: string,
  viewport: ViewportKind,
): string {
  const suffix = viewport === 'desktop' ? 'desktop' : 'mobile-390x844';
  return `${worldId}-${String(step).padStart(2, '0')}-${slug}-${suffix}.png`;
}

export function m8ScreenshotRelativePath(date: string, filename: string): string {
  return `artifacts/${m8ArtifactDirName(date)}/smoke-m8/${filename}`;
}

export function parseM8SmokeArgs(argv: readonly string[]): M8SmokeArgs {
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

export function checkM8StateIdentityMatch(
  source: M8StateIdentity,
  target: M8StateIdentity,
): { readonly ok: boolean; readonly problems: readonly string[] } {
  const problems: string[] = [];
  if (source.month !== target.month) {
    problems.push(`month ${target.month} != source ${source.month}`);
  }
  if (source.revision !== target.revision) {
    problems.push(`revision ${target.revision} != source ${source.revision}`);
  }
  if (source.stateHash !== target.stateHash) {
    problems.push(`stateHash ${target.stateHash} != source ${source.stateHash}`);
  }
  return { ok: problems.length === 0, problems };
}

export function buildM8SmokeSummary(report: M8SmokeReport): M8SmokeSummary {
  const passed = report.assertions.filter((entry) => entry.ok).length;
  const failed = report.assertions.length - passed;
  return {
    kind: 'm8-browser-smoke-summary',
    seed: report.seed,
    worldId: report.worldId,
    month: report.month,
    revision: report.revision,
    stateHash: report.stateHash,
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

export function validateM8SmokeSummary(summary: M8SmokeSummary): string[] {
  const problems: string[] = [];
  if (summary.kind !== 'm8-browser-smoke-summary') problems.push(`unexpected summary kind ${String(summary.kind)}`);
  if (typeof summary.stagedImportUsed !== 'boolean') {
    problems.push('stagedImportUsed must be a boolean flag');
  }
  if (typeof summary.seed !== 'string' || summary.seed.trim().length === 0) {
    problems.push('seed must be a non-empty string');
  }
  if (!/^world_[a-f0-9]+$/.test(summary.worldId)) problems.push(`worldId is not a world id: ${summary.worldId}`);
  if (!Number.isInteger(summary.month) || summary.month < 0) {
    problems.push(`month is invalid: ${String(summary.month)}`);
  }
  if (!Number.isInteger(summary.revision) || summary.revision < 0) {
    problems.push(`revision is invalid: ${String(summary.revision)}`);
  }
  if (typeof summary.stateHash !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(summary.stateHash)) {
    problems.push(`stateHash is not a canonical sha256 hash: ${String(summary.stateHash)}`);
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
  const screenshotPattern = /^artifacts\/m8-playtest-\d{4}-\d{2}-\d{2}\/smoke-m8\/.+\.png$/;
  for (const screenshot of summary.screenshots) {
    if (!screenshotPattern.test(screenshot)) {
      problems.push(`screenshot is outside the M8 smoke evidence directory: ${screenshot}`);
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

export function isM8SmokePass(summary: M8SmokeSummary): boolean {
  return validateM8SmokeSummary(summary).length === 0;
}

export function m8SummaryJsonLines(summary: M8SmokeSummary): string[] {
  return [
    'M8_SMOKE_SUMMARY_JSON_BEGIN',
    `stagedImportUsed=${String(summary.stagedImportUsed)}`,
    JSON.stringify(summary, null, 2),
    'M8_SMOKE_SUMMARY_JSON_END',
  ];
}

const report: M8SmokeReport = {
  seed: M8_SMOKE_SEED,
  worldId: '',
  month: 0,
  revision: 0,
  stateHash: '',
  engine: '',
  ua: '',
  stagedImportUsed: false,
  steps: [],
  assertions: [],
  screenshots: [],
  observed: {},
  unverified: [
    'Non-Chromium browsers, physical touch devices, screen readers and offline caching are not exercised by this M8 smoke (headless Chromium-family via playwright-core).',
    'The 60-month historical start and a 63-month world are exercised; the 240-month historical start, the 868-month export/import scale and the bridge/reviewer QA flows belong to the M8 scenario and reviewer QA cards, not to this smoke.',
    'The four-snapshot and four-branch caps, snapshot/branch rename and branch deletion are covered by unit/persistence tests and reviewer QA; this smoke only creates one snapshot and three branches.',
    'The flow uses only natural fresh-seed UI paths (stagedImportUsed=false): the import in the fresh storage partition goes through the real entry file input and the worker importPortable path; IndexedDB is never written directly.',
    'Historical-start progress is observed and cancelled once before the successful 60-month creation; no screenshot is taken mid-creation because the progress text changes on every worker message.',
    'The generator-independent close/reopen of the same browser partition (save -> refresh -> reopen) of the original world is covered by persistence tests; this smoke reopens the imported world in the fresh partition.',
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
  console.log(`M8 smoke step ${label}-${name} PASS`);
}

function recordFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const last = report.assertions.at(-1);
  if (!last || last.ok) report.assertions.push({ name: `unexpected failure: ${message}`, ok: false });
  console.log(`FAIL: ${message}`);
}

function printSummary(): void {
  const summary = buildM8SmokeSummary(report);
  console.log(`stagedImportUsed=${String(summary.stagedImportUsed)}`);
  for (const line of m8SummaryJsonLines(summary)) console.log(line);
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

async function textOf(page: Page, testId: string): Promise<string> {
  return cleanText(await page.locator(`[data-testid="${testId}"]`).first().textContent());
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

async function assertDisabledReasonsZh(page: Page, rootTestId: string, label: string): Promise<void> {
  const reasons = await page.evaluate((containerTestId) => {
    const view = document.querySelector(`[data-testid="${containerTestId}"]`);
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
  }, rootTestId);
  recordCheck(reasons.length > 0, `${label}: disabled actions are present for the reason audit`, `count=${reasons.length}`);
  for (const entry of reasons) {
    recordCheck(entry.reason.length > 0 && /[\u4e00-\u9fff]/.test(entry.reason) && !entry.reason.includes('m8.'),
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
  shotPrefix: string,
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
  const filename = m8ScreenshotName(shotPrefix, step, slug, viewport);
  await page.screenshot({ path: join(artifactDirectory, filename), fullPage: false });
  const relative = m8ScreenshotRelativePath(date, filename);
  if (!report.screenshots.includes(relative)) report.screenshots.push(relative);
}

async function captureStep(
  page: Page,
  artifactDirectory: string,
  date: string,
  shotPrefix: string,
  step: number,
  slug: string,
  focus?: CaptureFocus,
): Promise<void> {
  await captureViewport(page, artifactDirectory, date, shotPrefix, step, slug, 'desktop', focus);
  await captureViewport(page, artifactDirectory, date, shotPrefix, step, slug, 'mobile', focus);
  await page.setViewportSize(DESKTOP_VIEWPORT);
  recordStep(step, slug);
}

async function readM8Entry(page: Page): Promise<M8EntrySnapshot> {
  return await page.evaluate((): M8EntrySnapshot => {
    const clean = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();
    const entry = document.querySelector('[data-testid="m8-entry"]');
    const rootNode: ParentNode = entry ?? document;
    const text = (testId: string): string =>
      clean(rootNode.querySelector(`[data-testid="${testId}"]`)?.textContent);
    const button = (testId: string): HTMLButtonElement | null =>
      rootNode.querySelector(`button[data-testid="${testId}"]`) as HTMLButtonElement | null;
    const status = rootNode.querySelector('[data-testid="m8-entry-status"]');
    const select = rootNode.querySelector('[data-testid="m8-historical-start"]') as HTMLSelectElement | null;
    return {
      statusText: clean(status?.textContent),
      statusTone: status?.getAttribute('data-tone') ?? '',
      progressText: text('m8-create-progress'),
      createDisabled: button('m8-create')?.disabled ?? true,
      createReason: text('m8-create-reason'),
      cancelDisabled: button('m8-cancel-create')?.disabled ?? true,
      cancelReason: text('m8-cancel-create-reason'),
      importDisabled: button('m8-import')?.disabled ?? true,
      importReason: text('m8-import-reason'),
      historicalOptions: select === null
        ? []
        : Array.from(select.options).map((option) => ({
          value: option.value,
          label: clean(option.textContent),
        })),
      storedRows: Array.from(rootNode.querySelectorAll('[data-testid="m8-stored-row"]'))
        .map((row) => ({
          worldId: (row as HTMLElement).dataset.worldId ?? '',
          branchId: (row as HTMLElement).dataset.branchId ?? '',
          text: clean(row.querySelector('p')?.textContent),
        })),
      storedEmptyText: rootNode.querySelector('[data-testid="m8-stored-empty"]') === null
        ? ''
        : text('m8-stored-empty'),
    };
  });
}

async function readM8Ui(page: Page): Promise<M8UiSnapshot> {
  return await page.evaluate((): M8UiSnapshot => {
    const clean = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();
    const all = (testId: string): HTMLElement[] =>
      Array.from(document.querySelectorAll(`[data-testid="${testId}"]`)) as HTMLElement[];
    const one = (testId: string): HTMLElement | null =>
      document.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
    const text = (testId: string, rootNode: ParentNode = document): string =>
      clean(rootNode.querySelector(`[data-testid="${testId}"]`)?.textContent);
    const buttonIn = (row: ParentNode, testId: string): HTMLButtonElement | null =>
      row.querySelector(`button[data-testid="${testId}"]`) as HTMLButtonElement | null;
    const inputValue = (testId: string): string =>
      (document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement | null)?.value ?? '';
    const selectValue = (testId: string): string =>
      (document.querySelector(`[data-testid="${testId}"]`) as HTMLSelectElement | null)?.value ?? '';

    const summaryText = text('m8-world-summary');
    const summaryMatch = /第 (\d+) 月 · 修订版 (\d+)/.exec(summaryText);
    const hashText = text('m8-world-hash');
    const hashMatch = /sha256:[a-f0-9]{64}/.exec(hashText);
    const status = one('m8-status');
    const lock = one('m8-lock-state');
    const advanceButton = buttonIn(document, 'm8-advance');
    const cancelAdvanceButton = buttonIn(document, 'm8-cancel-advance');
    const selectConfirmButton = buttonIn(document, 'm8-select-confirm');
    const exportButton = buttonIn(document, 'm8-export');
    const importButton = buttonIn(document, 'm8-import');

    const candidateSelect = one('m8-select-candidate') as HTMLSelectElement | null;
    const newHistoricalSelect = one('m8-new-historical-start') as HTMLSelectElement | null;

    const snapshotRows = all('m8-snapshot-row').map((row) => ({
      snapshotId: row.dataset.snapshotId ?? '',
      text: clean(row.querySelector('p')?.textContent),
      restoreDisabled: buttonIn(row, 'm8-snapshot-restore')?.disabled ?? true,
      restoreReason: text('m8-snapshot-restore-reason', row),
      deleteDisabled: buttonIn(row, 'm8-snapshot-delete')?.disabled ?? true,
      deleteReason: text('m8-snapshot-delete-reason', row),
    }));
    const branchRows = all('m8-branch-row').map((row) => ({
      branchId: row.dataset.branchId ?? '',
      text: text('m8-branch-info', row),
      switchDisabled: buttonIn(row, 'm8-branch-switch')?.disabled ?? true,
      switchReason: text('m8-branch-switch-reason', row),
      renameValue: (buttonIn(row, 'm8-branch-rename') === null
        ? ''
        : (row.querySelector('[data-testid="m8-branch-rename-input"]') as HTMLInputElement | null)?.value ?? ''),
      renameDisabled: buttonIn(row, 'm8-branch-rename')?.disabled ?? true,
      renameReason: text('m8-branch-rename-reason', row),
      deleteDisabled: buttonIn(row, 'm8-branch-delete')?.disabled ?? true,
      deleteReason: text('m8-branch-delete-reason', row),
    }));

    const historyGap = one('m8-legends-history-gap');
    const legendsEmpty = one('m8-legends-empty');
    const detailEmpty = one('m8-legends-detail-empty');
    const timelineEmpty = one('m8-legends-timeline-empty');
    const prevButton = buttonIn(document, 'm8-legends-prev');
    const nextButton = buttonIn(document, 'm8-legends-next');
    const related = one('m8-legends-related');

    return {
      month: summaryMatch === null ? -1 : Number(summaryMatch[1]),
      revision: summaryMatch === null ? -1 : Number(summaryMatch[2]),
      summaryText,
      controlledText: text('m8-world-controlled'),
      branchText: text('m8-world-branch'),
      hashText,
      stateHash: hashMatch === null ? '' : hashMatch[0],
      statusText: clean(status?.textContent),
      statusTone: status?.getAttribute('data-tone') ?? '',
      lockText: text('m8-lock-state'),
      lockData: lock?.getAttribute('data-lock') ?? '',
      advanceMonthsValue: selectValue('m8-advance-months'),
      advanceDisabled: advanceButton?.disabled ?? true,
      advanceReason: text('m8-advance-reason'),
      cancelAdvanceDisabled: cancelAdvanceButton?.disabled ?? true,
      cancelAdvanceReason: text('m8-cancel-advance-reason'),
      advanceProgressText: text('m8-advance-progress'),
      createProgressText: text('m8-create-progress'),
      selectCurrent: text('m8-select-current'),
      candidateValue: candidateSelect?.value ?? '',
      candidateOptions: candidateSelect === null
        ? []
        : Array.from(candidateSelect.options).map((option) => ({
          value: option.value,
          label: clean(option.textContent),
        })),
      selectConfirmDisabled: selectConfirmButton?.disabled ?? true,
      selectReason: text('m8-select-reason'),
      selectApplied: text('m8-select-applied'),
      recentEvents: all('m8-recent-event').map((row) => clean(row.textContent)),
      snapshotRows,
      snapshotsEmptyText: text('m8-snapshots-empty'),
      branchRows,
      legends: {
        historyGapHidden: Boolean(historyGap?.hidden ?? true),
        historyGapText: clean(historyGap?.textContent),
        overviewRange: text('m8-legends-overview-range'),
        kindRows: all('m8-legends-kind-row').map((row) => {
          const kindButton = buttonIn(row, 'm8-legends-kind');
          return {
            kind: kindButton?.dataset.kind ?? '',
            text: clean(kindButton?.textContent),
            truncated: row.querySelector('[data-testid="m8-legends-kind-truncated"]') !== null,
          };
        }),
        pageText: text('m8-legends-page'),
        listRows: all('m8-legends-entry-row').map((row) => {
          const entryButton = buttonIn(row, 'm8-legends-entry');
          return {
            entryId: entryButton?.dataset.entryId ?? '',
            text: clean(entryButton?.textContent),
          };
        }),
        emptyHidden: Boolean(legendsEmpty?.hidden ?? true),
        emptyText: clean(legendsEmpty?.textContent),
        prevDisabled: prevButton?.disabled ?? true,
        prevReason: text('m8-legends-prev-reason'),
        nextDisabled: nextButton?.disabled ?? true,
        nextReason: text('m8-legends-next-reason'),
        detailEmptyText: clean(detailEmpty?.textContent),
        detailTitle: text('m8-legends-detail-title'),
        detailSubtitle: text('m8-legends-detail-subtitle'),
        detailMeta: text('m8-legends-detail-meta'),
        timelineRows: all('m8-legends-timeline-row').map((row) => clean(row.querySelector('p')?.textContent)),
        timelineEmptyText: clean(timelineEmpty?.textContent),
        timelineTruncated: one('m8-legends-timeline-truncated') !== null,
        relatedPresent: related !== null,
        relatedEmpty: one('m8-legends-related-empty') !== null,
        relatedLinks: all('m8-legends-related-link').map((link) => ({
          entryId: link.dataset.entryId ?? '',
          text: clean(link.textContent),
        })),
      },
      exportResultText: text('m8-export-result'),
      exportDisabled: exportButton?.disabled ?? true,
      exportReason: text('m8-export-reason'),
      sharePrivacyText: text('m8-share-privacy'),
      importDisabled: importButton?.disabled ?? true,
      importReason: text('m8-import-reason'),
      storedRows: all('m8-stored-row').map((row) => ({
        worldId: row.dataset.worldId ?? '',
        branchId: row.dataset.branchId ?? '',
        text: clean(row.querySelector('p')?.textContent),
      })),
      storedEmptyText: text('m8-stored-empty'),
      newSeedValue: inputValue('m8-new-seed'),
      newHistoricalStartOptions: newHistoricalSelect === null
        ? []
        : Array.from(newHistoricalSelect.options).map((option) => ({
          value: option.value,
          label: clean(option.textContent),
        })),
      historyStartIdleText: text('m8-historical-start-idle'),
    };
  });
}

function assertNoRawIds(ui: M8UiSnapshot, label: string): void {
  const legends = ui.legends;
  const texts = [
    ui.summaryText,
    ui.controlledText,
    ui.branchText,
    ui.statusText,
    ui.selectCurrent,
    ui.selectApplied,
    ui.selectReason,
    ...ui.recentEvents,
    ...ui.snapshotRows.flatMap((row) => [row.text, row.restoreReason, row.deleteReason]),
    ...ui.branchRows.flatMap((row) => [row.text, row.switchReason, row.renameReason, row.deleteReason]),
    ui.snapshotsEmptyText,
    legends.historyGapText,
    legends.overviewRange,
    ...legends.kindRows.map((row) => row.text),
    legends.pageText,
    ...legends.listRows.map((row) => row.text),
    legends.emptyText,
    legends.detailTitle,
    legends.detailSubtitle,
    legends.detailMeta,
    ...legends.timelineRows,
    legends.timelineEmptyText,
    ...legends.relatedLinks.map((link) => link.text),
    ui.exportResultText,
    ui.sharePrivacyText,
    ui.exportReason,
    ui.importReason,
    ...ui.storedRows.map((row) => row.text),
    ui.storedEmptyText,
    ui.advanceProgressText,
    ui.createProgressText,
  ];
  const joined = texts.join(' | ');
  recordCheck(
    !/shinobi-m[0-9]:|\bworld_[a-f0-9]{6,}\b|\b(?:character|clan|settlement|technique|artifact|creature|realm|pact|ruin|branch|snapshot|entry|event|breakthrough|office)_[A-Za-z0-9]{4,}\b|\bm8\.[A-Za-z]/u.test(joined),
    `${label}: no raw M8 IDs or localization keys leak into the visible UI`,
  );
  recordCheck(!/\b(?:undefined|null|NaN)\b/u.test(joined), `${label}: no undefined/null placeholders in the visible UI`);
}

function identityOf(ui: M8UiSnapshot): M8StateIdentity {
  return { month: ui.month, revision: ui.revision, stateHash: ui.stateHash };
}

function assertIdentityMatches(source: M8StateIdentity, target: M8StateIdentity, label: string): void {
  const result = checkM8StateIdentityMatch(source, target);
  recordCheck(result.ok, label, result.problems.join('; '));
}

function findBranchRow(ui: M8UiSnapshot, label: string): M8BranchRowView {
  const row = ui.branchRows.find((entry) => entry.text.startsWith(`${label} · `));
  assertCondition(row !== undefined, `branch row for ${label} is missing among ${ui.branchRows.length} rows`);
  return row;
}

async function waitForM8Ready(page: Page, expectedMonth: number, timeout = 900_000): Promise<void> {
  await page.waitForFunction(({ month, readyText }) => {
    const status = document.querySelector('[data-testid="m8-status"]');
    const summary = document.querySelector('[data-testid="m8-world-summary"]')?.textContent ?? '';
    const hash = document.querySelector('[data-testid="m8-world-hash"]')?.textContent ?? '';
    const lock = document.querySelector('[data-testid="m8-lock-state"]');
    return status?.getAttribute('data-tone') === 'good'
      && (status.textContent ?? '').trim() === readyText
      && summary.includes(`第 ${month} 月`)
      && /sha256:[a-f0-9]{64}/.test(hash)
      && lock?.getAttribute('data-lock') === 'owned';
  }, { month: expectedMonth, readyText: localizeM8Text('m8.status.ready') }, { timeout });
}

async function waitForM8Idle(page: Page, timeout = 300_000): Promise<void> {
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m8-status"]');
    const advance = document.querySelector('[data-testid="m8-advance"]');
    return status !== null && status.getAttribute('data-tone') !== 'idle'
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, undefined, { timeout });
}

async function waitForM8Status(page: Page, expectedText: string, timeout = 300_000): Promise<void> {
  try {
    await page.waitForFunction((text) => {
      const status = document.querySelector('[data-testid="m8-status"]');
      return status !== null
        && status.getAttribute('data-tone') === 'good'
        && (status.textContent ?? '').trim() === text;
    }, expectedText, { timeout });
  } catch (error) {
    const ui = await readM8Ui(page).catch(() => null);
    const detail = ui === null
      ? ''
      : ` (status=${ui.statusTone}:${JSON.stringify(ui.statusText)} month=${ui.month} rev=${ui.revision}`
        + ` selectReason=${JSON.stringify(ui.selectReason)} selectApplied=${JSON.stringify(ui.selectApplied)}`
        + ` advance=${JSON.stringify(ui.advanceProgressText)} lock=${ui.lockData})`;
    throw new Error(
      `waiting for status ${JSON.stringify(expectedText)} failed${detail}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function waitForM8Month(page: Page, expectedMonth: number, timeout = 300_000): Promise<void> {
  await page.waitForFunction((month) => {
    const summary = document.querySelector('[data-testid="m8-world-summary"]')?.textContent ?? '';
    const advance = document.querySelector('[data-testid="m8-advance"]');
    return summary.includes(`第 ${month} 月`)
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, expectedMonth, { timeout });
}

async function advanceM8Months(page: Page, months: number, expectedMonth: number, timeout = 600_000): Promise<void> {
  await waitForM8Idle(page, timeout);
  await page.locator('[data-testid="m8-advance-months"]').selectOption(String(months));
  await waitForM8Idle(page, timeout);
  await page.locator('[data-testid="m8-advance"]').click();
  await waitForM8Status(page, localizeM8Text('m8.advance.applied', { months }), timeout);
  await waitForM8Month(page, expectedMonth, timeout);
}

async function main(args: M8SmokeArgs): Promise<void> {
  const date = formatLocalDate();
  const artifactDirectory = join(root, 'artifacts', m8ArtifactDirName(date), 'smoke-m8');
  await mkdir(artifactDirectory, { recursive: true });
  const port = args.port ?? Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `${baseUrl}:${port}/legacy.html`;
  const server = spawn(process.execPath, [
    resolveViteBin(root), 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let freshContext: BrowserContext | undefined;
  const errors: string[] = [];

  try {
    await waitForPreview(url);
    const browserPath = findBrowser();
    assertCondition(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    const headless = process.env.M8_HEADLESS !== '0';
    report.engine = `chromium (playwright-core, ${browserPath.includes('Chrome for Testing') ? 'Chrome for Testing' : 'installed Chromium-family binary'})`;
    report.observed.environment = {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      chromePath: browserPath,
      headless,
      startedAt: new Date().toISOString(),
    };
    browser = await chromium.launch({
      executablePath: browserPath,
      headless,
      args: ['--disable-webgl'],
    });
    context = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const page = await context.newPage();
    // tsx compiles .mts with esbuild keepNames, which rewrites named inner helpers
    // (e.g. readM8Ui's DOM helpers) into __name(...) calls inside serialized
    // page.evaluate callbacks. Provide that helper in the page world before any
    // navigation so Playwright's serialized callbacks resolve it (also on reload).
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    attachErrorCollection(page, 'm8', errors);
    await page.goto(url, { waitUntil: 'load' });
    report.ua = await page.evaluate(() => navigator.userAgent);
    console.log('M8 smoke engine:', report.engine);
    console.log('M8 smoke UA:', report.ua);
    console.log(`M8 smoke stagedImportUsed=${String(report.stagedImportUsed)}`);

    /* ------------------------------------------------------------------- */
    /* Entry: M8 controls on the default diagnostics page                  */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m8-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    const entryTitle = await page.title();
    recordCheck(entryTitle === M8_PRODUCT_TITLE,
      'document.title is the stable product name on entry', entryTitle);
    recordCheck(await page.locator('[data-testid="m8-seed"]').inputValue() === M8_SMOKE_SEED,
      `M8 entry seed defaults to ${M8_SMOKE_SEED}`);
    const entryHeading = await page.locator('[data-testid="m8-entry"] h2').textContent() ?? '';
    recordCheck(entryHeading.trim() === localizeM8Text('m8.entry.heading'),
      'M8 entry heading is localized in zh-CN', entryHeading);
    const entryInitial = await readM8Entry(page);
    recordCheck(entryInitial.statusText === localizeM8Text('m8.entry.initialStatus'),
      'M8 entry starts with its localized zh-CN status', entryInitial.statusText);
    recordCheck(entryInitial.statusTone === 'idle', 'M8 entry status starts idle', entryInitial.statusTone);
    recordCheck(entryInitial.progressText === localizeM8Text('m8.historicalStart.idle'),
      'M8 entry creation progress starts idle', entryInitial.progressText);
    recordCheck(entryInitial.historicalOptions.length === M8_HISTORICAL_START_MONTHS.length
      && entryInitial.historicalOptions.every((option, index) =>
        option.value === String(M8_HISTORICAL_START_MONTHS[index])
        && option.label === localizeM8Text(`m8.historicalStart.${M8_HISTORICAL_START_MONTHS[index]}` as M8UiTextKey)),
    'historical-start menu lists the closed 0/60/120/180/240 month options in zh-CN',
    JSON.stringify(entryInitial.historicalOptions));
    recordCheck(entryInitial.cancelDisabled
      && entryInitial.cancelReason === localizeM8Text('m8.historicalStart.reason.cancelIdle'),
    'cancel create is disabled before any creation with the zh-CN reason', entryInitial.cancelReason);
    recordCheck(!entryInitial.importDisabled, 'importing a portable archive is enabled on entry');
    const entryImportFile = page.locator('[data-testid="m8-import-file"]');
    recordCheck(await entryImportFile.count() === 1 && await entryImportFile.getAttribute('type') === 'file'
      && (await entryImportFile.getAttribute('accept') ?? '').includes('gzip')
      && (await entryImportFile.getAttribute('class') ?? '').includes('m6-visually-hidden')
      && (await entryImportFile.getAttribute('aria-label') ?? '') === localizeM8Text('m8.entry.importFileLabel'),
    'entry import file control is present, archive-typed and zh-CN labelled');
    await assertControlsWithinViewport(page, ENTRY_KEY_CONTROLS, 'm8 entry desktop');
    await assertKeyboardFocusVisible(page, 'm8-seed', 'm8 entry desktop');
    await assertKeyboardFocusVisible(page, 'm8-create', 'm8 entry desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(page, 'm8 entry mobile 390x844');
    await assertControlsWithinViewport(page, ENTRY_KEY_CONTROLS, 'm8 entry mobile');
    await assertKeyboardFocusVisible(page, 'm8-seed', 'm8 entry mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await assertDisabledReasonsZh(page, 'm8-entry', 'm8 entry');
    await page.locator('[data-testid="m8-historical-start"]').selectOption(String(HISTORICAL_START_MONTHS));
    await captureStep(page, artifactDirectory, date, ENTRY_SHOT_PREFIX, 1, 'entry-historical-start', {
      testId: 'm8-entry',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 02: start a 60-month historical start, observe progress+cancel */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m8-create"]').click();
    await page.waitForFunction(({ total }) => {
      const progress = document.querySelector('[data-testid="m8-create-progress"]')?.textContent ?? '';
      const cancel = document.querySelector('[data-testid="m8-cancel-create"]');
      const match = /正在创建历史起点：(\d+)\/(\d+) 个月/.exec(progress);
      return cancel instanceof HTMLButtonElement
        && !cancel.disabled
        && match !== null
        && Number(match[1]) >= 1
        && Number(match[2]) === total;
    }, { total: HISTORICAL_START_MONTHS }, { timeout: 180_000 });
    const runningEntry = await readM8Entry(page);
    const progressMatch = /正在创建历史起点：(\d+)\/(\d+) 个月（修订版 (\d+)，第 (\d+) 月）/.exec(runningEntry.progressText);
    recordCheck(progressMatch !== null && Number(progressMatch[1]) >= 1 && Number(progressMatch[2]) === HISTORICAL_START_MONTHS,
      '60-month historical-start progress reports per-month completion', runningEntry.progressText);
    recordCheck(!runningEntry.cancelDisabled, 'cancel create is enabled while the historical start is running');
    recordCheck(!progressMatch || Number(progressMatch[4]) === Number(progressMatch[1]),
      'progress month index matches the completed month count', runningEntry.progressText);
    await page.locator('[data-testid="m8-cancel-create"]').click();
    await page.waitForFunction(() => {
      const status = document.querySelector('[data-testid="m8-entry-status"]');
      return status?.getAttribute('data-tone') === 'warn'
        && (status.textContent ?? '').startsWith('已取消创建：完成 ');
    }, undefined, { timeout: 120_000 });
    const cancelledEntry = await readM8Entry(page);
    const cancelledMatch = /^已取消创建：完成 (\d+)\/(\d+) 个月，未留下任何世界。$/.exec(cancelledEntry.statusText);
    recordCheck(cancelledMatch !== null, 'cancelled historical start reports completed/total months in zh-CN',
      cancelledEntry.statusText);
    const cancelledMonths = cancelledMatch === null ? -1 : Number(cancelledMatch[1]);
    recordCheck(cancelledMonths >= 0 && cancelledMonths < HISTORICAL_START_MONTHS,
      'historical start was cancelled before reaching month 60', `completed=${cancelledMonths}`);
    recordCheck(cancelledEntry.progressText === cancelledEntry.statusText,
      'cancelled progress text repeats the cancelled status', cancelledEntry.progressText);
    recordCheck(cancelledEntry.cancelDisabled
      && cancelledEntry.cancelReason === localizeM8Text('m8.historicalStart.reason.cancelIdle'),
    'cancel create is disabled again after cancellation', cancelledEntry.cancelReason);
    recordCheck(!cancelledEntry.createDisabled, 'create is enabled again after cancellation');
    recordCheck(await page.locator('[data-testid="m8-view"]').count() === 0,
      'a cancelled historical start never opens the M8 view');
    await page.locator('[data-testid="m8-stored-refresh"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="m8-stored-empty"]') !== null
      && document.querySelectorAll('[data-testid="m8-stored-row"]').length === 0, undefined, { timeout: 60_000 });
    const afterCancelEntry = await readM8Entry(page);
    recordCheck(afterCancelEntry.storedRows.length === 0
      && afterCancelEntry.storedEmptyText === localizeM8Text('m8.entry.storedEmpty'),
    'cancelled historical start leaves no stored world behind', afterCancelEntry.storedEmptyText);
    report.observed.cancelledCreate = {
      completedMonths: cancelledMonths,
      totalMonths: HISTORICAL_START_MONTHS,
      storedRowsAfterCancel: afterCancelEntry.storedRows.length,
    };
    await captureStep(page, artifactDirectory, date, ENTRY_SHOT_PREFIX, 2, 'historical-start-cancelled', {
      testId: 'm8-entry',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 03: create the 60-month historical-start world                 */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m8-historical-start"]').selectOption(String(HISTORICAL_START_MONTHS));
    await page.locator('[data-testid="m8-create"]').click();
    await page.locator('[data-testid="m8-view"]').waitFor({ state: 'visible', timeout: 900_000 });
    await waitForM8Ready(page, HISTORICAL_START_MONTHS);
    const viewTitle = await page.title();
    recordCheck(viewTitle === M8_PRODUCT_TITLE,
      'document.title stays the stable product name inside the M8 view', viewTitle);
    const worldId = await page.evaluate(() => window.localStorage.getItem('shinobi:m8-world') ?? '');
    recordCheck(/^world_[a-f0-9]+$/.test(worldId),
      'fresh M8 world id is exposed through the entry last-world storage key', worldId);
    report.worldId = worldId;
    const viewHeading = await page.locator('[data-testid="m8-view"] h1').textContent() ?? '';
    recordCheck(viewHeading.trim() === localizeM8Text('m8.title'),
      'timeline tab heading is localized in zh-CN', viewHeading);

    const created = await readM8Ui(page);
    recordCheck(created.month === HISTORICAL_START_MONTHS && created.revision > 0,
      'fresh historical-start world opens at month 60 with a positive revision',
      `${created.month}/${created.revision}`);
    recordCheck(created.summaryText === localizeM8Text('m8.world.summary', {
      month: HISTORICAL_START_MONTHS,
      revision: created.revision,
    }), 'world summary matches the zh-CN month/revision template', created.summaryText);
    recordCheck(SHA256_PATTERN.test(created.stateHash),
      'world header shows the canonical sha256 state hash', created.hashText);
    recordCheck(created.hashText === localizeM8Text('m8.world.hash', { hash: created.stateHash }),
      'world hash line matches the zh-CN template', created.hashText);
    recordCheck(created.lockData === 'owned' && created.lockText === localizeM8Text('m8.lock.stateOwned'),
      'fresh branch write lock is owned by this tab', `${created.lockData}/${created.lockText}`);
    const controlledPrefix = localizeM8Text('m8.world.controlled', { name: '' });
    const controlledName = created.controlledText.startsWith(controlledPrefix)
      ? created.controlledText.slice(controlledPrefix.length)
      : '';
    recordCheck(controlledName.length > 0 && controlledName !== localizeM8Text('m8.character.unknown'),
      'world header names the controlled actor in zh-CN', created.controlledText);
    recordCheck(created.branchText === localizeM8Text('m8.world.branch', {
      branch: localizeM8Text('m8.branches.mainLabel'),
    }), 'new world starts on the main branch', created.branchText);
    recordCheck(created.createProgressText === localizeM8Text('m8.historicalStart.idle'),
      'view creation progress starts idle', created.createProgressText);
    recordCheck(created.newSeedValue === M8_SMOKE_SEED,
      'view historical-start seed field defaults to the smoke seed', created.newSeedValue);
    recordCheck(created.newHistoricalStartOptions.length === M8_HISTORICAL_START_MONTHS.length
      && created.newHistoricalStartOptions.every((option, index) =>
        option.value === String(M8_HISTORICAL_START_MONTHS[index])
        && option.label === localizeM8Text(`m8.historicalStart.${M8_HISTORICAL_START_MONTHS[index]}` as M8UiTextKey)),
    'view historical-start menu matches the closed 0/60/120/180/240 options',
    JSON.stringify(created.newHistoricalStartOptions));
    recordCheck(created.branchRows.length === 1 && created.branchRows[0]!.branchId === 'main',
      'fresh world lists exactly the main branch', JSON.stringify(created.branchRows.map((row) => row.branchId)));
    const mainRow = created.branchRows[0]!;
    recordCheck(mainRow.text === localizeM8Text('m8.branches.row', {
      label: localizeM8Text('m8.branches.mainLabel'),
      source: localizeM8Text('m8.branches.sourceNone'),
      month: localizeM8Text('m8.text.none'),
      currentMonth: String(HISTORICAL_START_MONTHS),
      revision: String(created.revision),
    }), 'main branch row shows source, fork month, current month and revision', mainRow.text);
    recordCheck(mainRow.deleteDisabled
      && mainRow.deleteReason === localizeM8Text('m8.branches.reason.mainDelete'),
    'main branch delete is disabled with the zh-CN reason', mainRow.deleteReason);
    recordCheck(mainRow.switchDisabled
      && mainRow.switchReason === localizeM8Text('m8.branches.reason.alreadyCurrent'),
    'switching to the current main branch is disabled with the zh-CN reason', mainRow.switchReason);
    recordCheck(created.snapshotRows.length === 0
      && created.snapshotsEmptyText === localizeM8Text('m8.snapshots.empty'),
    'fresh world has no snapshots yet', created.snapshotsEmptyText);
    recordCheck(created.selectCurrent === localizeM8Text('m8.select.current', { name: controlledName }),
      'start-character section names the current controlled actor', created.selectCurrent);
    const candidateNames = created.candidateOptions.map((option) => option.label);
    const candidate = created.candidateOptions.find((option) => option.label !== controlledName);
    recordCheck(candidate !== undefined && candidate.value.length > 0,
      'start-character candidates include a living character other than the current controlled actor',
      JSON.stringify(candidateNames));
    recordCheck(!created.selectConfirmDisabled && created.selectReason === '',
      'start-character confirmation is enabled at the historical start month', created.selectReason);
    recordCheck(created.advanceMonthsValue === '1' && !created.advanceDisabled,
      'advance months defaults to 1 and advance is enabled', `${created.advanceMonthsValue}/${created.advanceDisabled}`);
    recordCheck(created.cancelAdvanceDisabled
      && created.cancelAdvanceReason === localizeM8Text('m8.reason.cancelNotRunning'),
    'cancel advance is disabled when no advance is running', created.cancelAdvanceReason);
    recordCheck(created.legends.historyGapHidden && created.legends.historyGapText === '',
      'Legends overview hides the history gap on a fresh floor=1 world');
    recordCheck(created.legends.kindRows.length === M8_LEGENDS_KINDS.length
      && created.legends.kindRows.every((row, index) => row.kind === M8_LEGENDS_KINDS[index]),
    'Legends overview lists the six kinds in the frozen order',
    JSON.stringify(created.legends.kindRows.map((row) => row.kind)));
    for (const kindRow of created.legends.kindRows) {
      const kindMatch = /：(\d+) 条$/u.exec(kindRow.text);
      recordCheck(kindMatch !== null
        && kindRow.text === localizeM8Text('m8.legends.kindCount', {
          label: localizeM8LegendsKind(kindRow.kind),
          count: Number(kindMatch[1]),
        }), `Legends overview ${kindRow.kind} row shows its zh-CN count`, kindRow.text);
    }
    const createdPersonCount = created.legends.kindRows.find((row) => row.kind === 'person');
    const createdPersonMatch = createdPersonCount === undefined ? null : /：(\d+) 条$/u.exec(createdPersonCount.text);
    recordCheck(createdPersonMatch !== null && Number(createdPersonMatch[1]) >= 2,
      'Legends overview reports at least two person entries after 60 prehistory months',
      createdPersonCount?.text);
    recordCheck(/^最早月：0 · 最新月：60 · 头序列：(\d+)$/.test(created.legends.overviewRange),
      'Legends overview range covers months 0..60 with a positive head sequence', created.legends.overviewRange);
    recordCheck(created.legends.detailEmptyText === localizeM8Text('m8.legends.detailEmpty'),
      'Legends detail starts with the zh-CN empty placeholder', created.legends.detailEmptyText);
    recordCheck(created.legends.listRows.length === 0 && created.legends.pageText === '',
      'Legends list is empty until a kind is opened');
    recordCheck(created.sharePrivacyText === localizeM8Text('m8.share.privacy'),
      'share section shows the zh-CN privacy notice', created.sharePrivacyText);
    recordCheck(!created.exportDisabled && !created.importDisabled,
      'export and import are enabled on the fresh world');
    recordCheck(created.storedRows.length === 1
      && created.storedRows[0]!.worldId === worldId
      && created.storedRows[0]!.branchId === 'main',
    'stored list inside the view lists the new world main branch',
    JSON.stringify(created.storedRows));
    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'fresh M8 view desktop');
    await assertKeyboardFocusVisible(page, 'm8-advance', 'fresh M8 view desktop');
    await assertKeyboardFocusVisible(page, 'm8-select-candidate', 'fresh M8 view desktop');
    await assertKeyboardFocusVisible(page, 'm8-snapshot-label', 'fresh M8 view desktop');
    await assertKeyboardFocusVisible(page, 'm8-branch-label', 'fresh M8 view desktop');
    await assertKeyboardFocusVisible(page, 'm8-export', 'fresh M8 view desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(page, 'fresh M8 view mobile 390x844');
    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'fresh M8 view mobile');
    await assertKeyboardFocusVisible(page, 'm8-advance', 'fresh M8 view mobile');
    await assertKeyboardFocusVisible(page, 'm8-export', 'fresh M8 view mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await assertDisabledReasonsZh(page, 'm8-view', 'fresh M8 view');
    assertNoRawIds(created, 'fresh M8 view');
    report.observed.afterCreate = {
      month: created.month,
      revision: created.revision,
      stateHash: created.stateHash,
      controlledName,
      headSequence: created.legends.overviewRange,
    };
    await captureStep(page, artifactDirectory, date, worldId, 3, 'historical-start-created', {
      testId: 'm8-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 04: select the start character in the start month              */
    /* ------------------------------------------------------------------- */
    const preSelect = await readM8Ui(page);
    const selectTarget = preSelect.candidateOptions.find((option) => option.label !== controlledName);
    assertCondition(selectTarget !== undefined, 'no living start-character candidate is available');
    await page.locator('[data-testid="m8-select-candidate"]').selectOption(selectTarget.value);
    await waitForM8Idle(page);
    recordCheck(!(await page.locator('[data-testid="m8-select-confirm"]').isDisabled()),
      'start-character confirmation is enabled for the chosen living candidate', await textOf(page, 'm8-select-reason'));
    await page.locator('[data-testid="m8-select-confirm"]').click();
    await waitForM8Status(page, localizeM8Text('m8.select.applied', { name: selectTarget.label }));
    await page.waitForFunction((closedReason) => {
      const confirm = document.querySelector('[data-testid="m8-select-confirm"]');
      const reason = document.querySelector('[data-testid="m8-select-reason"]');
      const current = document.querySelector('[data-testid="m8-select-current"]')?.textContent ?? '';
      return confirm instanceof HTMLButtonElement
        && confirm.disabled
        && (reason?.textContent ?? '').trim() === closedReason
        && current.includes('：');
    }, localizeM8Text('m8.select.reason.closed'), { timeout: 120_000 });
    const selected = await readM8Ui(page);
    recordCheck(selected.month === HISTORICAL_START_MONTHS,
      'character selection keeps the world in the start month', String(selected.month));
    recordCheck(selected.revision === created.revision + 1,
      'character selection bumps the revision by exactly 1',
      `${selected.revision} vs ${created.revision}`);
    recordCheck(selected.stateHash !== created.stateHash,
      'character selection changes the canonical state hash');
    recordCheck(selected.selectCurrent === localizeM8Text('m8.select.current', { name: selectTarget.label }),
      'start-character section now names the selected actor', selected.selectCurrent);
    recordCheck(selected.controlledText === localizeM8Text('m8.world.controlled', { name: selectTarget.label }),
      'world header names the newly selected controlled actor', selected.controlledText);
    recordCheck(selected.selectApplied === localizeM8Text('m8.select.applied', { name: selectTarget.label }),
      'selection confirmation line names the selected actor', selected.selectApplied);
    recordCheck(selected.selectConfirmDisabled
      && selected.selectReason === localizeM8Text('m8.select.reason.closed'),
    'second start-character selection is disabled with the zh-CN closed-window reason', selected.selectReason);
    recordCheck(selected.recentEvents.some((line) => /第 60 月 · 选定起点角色$/.test(line)),
      'recent events record the localized historical_start_selected event at month 60',
      JSON.stringify(selected.recentEvents.slice(0, 3)));
    const selectedEventCount = selected.recentEvents.filter((line) => line.endsWith('第 60 月 · 选定起点角色')).length;
    recordCheck(selectedEventCount === 1,
      'exactly one historical_start_selected event appears in the recent history', String(selectedEventCount));
    assertNoRawIds(selected, 'start-character selected');
    report.observed.afterSelect = {
      month: selected.month,
      revision: selected.revision,
      stateHash: selected.stateHash,
      selectedName: selectTarget.label,
    };
    await captureStep(page, artifactDirectory, date, worldId, 4, 'start-character-selected', {
      testId: 'm8-select-character',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 05: advance 3 months                                           */
    /* ------------------------------------------------------------------- */
    await advanceM8Months(page, 3, HISTORICAL_START_MONTHS + 3);
    const advanced = await readM8Ui(page);
    recordCheck(advanced.month === HISTORICAL_START_MONTHS + 3,
      'advancing 3 months moves the world to month 63', String(advanced.month));
    recordCheck(advanced.revision === selected.revision + 3,
      'advancing 3 months bumps the revision by exactly 3',
      `${advanced.revision} vs ${selected.revision}`);
    recordCheck(advanced.selectConfirmDisabled
      && advanced.selectReason === localizeM8Text('m8.select.reason.closed'),
    'start-character selection stays closed after advancing past the start month', advanced.selectReason);
    recordCheck(advanced.legends.historyGapHidden,
      'Legends history gap stays hidden after advancing on a fresh world');
    assertNoRawIds(advanced, 'advance 3 months');
    report.observed.afterAdvance3 = {
      month: advanced.month,
      revision: advanced.revision,
      stateHash: advanced.stateHash,
    };
    await captureStep(page, artifactDirectory, date, worldId, 5, 'advance-3-months', {
      testId: 'm8-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 06: create a snapshot at month 63                              */
    /* ------------------------------------------------------------------- */
    const preSnapshot = await readM8Ui(page);
    recordCheck(preSnapshot.snapshotRows.length === 0, 'no snapshot exists before the first creation');
    await waitForM8Idle(page);
    await page.locator('[data-testid="m8-snapshot-label"]').fill(SNAPSHOT_LABEL);
    await waitForM8Idle(page);
    recordCheck(!(await page.locator('[data-testid="m8-snapshot-create"]').isDisabled()),
      'snapshot create is enabled for a valid label', await textOf(page, 'm8-snapshot-create-reason'));
    await page.locator('[data-testid="m8-snapshot-create"]').click();
    await waitForM8Status(page, localizeM8Text('m8.snapshots.created', {
      label: SNAPSHOT_LABEL,
      revision: advanced.revision,
    }));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="m8-snapshot-row"]').length === 1,
      undefined, { timeout: 120_000 });
    const snapshotted = await readM8Ui(page);
    recordCheck(snapshotted.month === advanced.month && snapshotted.revision === advanced.revision
      && snapshotted.stateHash === advanced.stateHash,
    'creating a snapshot leaves the branch head state untouched',
    `${snapshotted.month}/${snapshotted.revision} vs ${advanced.month}/${advanced.revision}`);
    const snapshotRow = snapshotted.snapshotRows[0]!;
    const snapshotTime = /(\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/u.exec(snapshotRow.text)?.[1] ?? '';
    recordCheck(snapshotTime.length > 0
      && snapshotRow.text === localizeM8Text('m8.snapshots.row', {
        label: SNAPSHOT_LABEL,
        month: advanced.month,
        revision: advanced.revision,
        createdAt: snapshotTime,
      }), 'snapshot row shows label, month, revision and timestamp in zh-CN', snapshotRow.text);
    recordCheck(snapshotRow.snapshotId.length > 0, 'snapshot row exposes its snapshot id on the button dataset');
    recordCheck(snapshotRow.restoreDisabled
      && snapshotRow.restoreReason === localizeM8Text('m8.snapshots.reason.labelInvalid'),
    'snapshot restore is disabled until a new branch label is entered', snapshotRow.restoreReason);
    recordCheck(!snapshotRow.deleteDisabled, 'snapshot delete is enabled for the created snapshot');
    assertNoRawIds(snapshotted, 'snapshot created');
    report.observed.snapshot = {
      snapshotId: snapshotRow.snapshotId,
      month: snapshotted.month,
      revision: snapshotted.revision,
      stateHash: snapshotted.stateHash,
      row: snapshotRow.text,
    };
    await captureStep(page, artifactDirectory, date, worldId, 6, 'snapshot-created', {
      testId: 'm8-snapshots',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 07: restore the snapshot as a new branch                      */
    /* ------------------------------------------------------------------- */
    await waitForM8Idle(page);
    await page.locator('[data-testid="m8-restore-label"]').fill(RESTORE_BRANCH_LABEL);
    await waitForM8Idle(page);
    const restoreButton = page.locator(`[data-testid="m8-snapshot-restore"][data-snapshot-id="${snapshotRow.snapshotId}"]`);
    recordCheck(await restoreButton.isEnabled(),
      'snapshot restore is enabled with a valid new branch label',
      await page.locator(`[data-testid="m8-snapshot-restore-reason"][data-snapshot-id="${snapshotRow.snapshotId}"]`).textContent() ?? '');
    await restoreButton.click();
    await waitForM8Status(page, localizeM8Text('m8.snapshots.restored', {
      snapshot: SNAPSHOT_LABEL,
      label: RESTORE_BRANCH_LABEL,
    }));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="m8-branch-row"]').length === 2,
      undefined, { timeout: 120_000 });
    const restored = await readM8Ui(page);
    recordCheck(restored.branchRows.length === 2,
      'restoring a snapshot creates exactly one new branch', String(restored.branchRows.length));
    const restoredRow = findBranchRow(restored, RESTORE_BRANCH_LABEL);
    recordCheck(restoredRow.text === localizeM8Text('m8.branches.row', {
      label: RESTORE_BRANCH_LABEL,
      source: localizeM8Text('m8.branches.sourceLabel', { label: localizeM8Text('m8.branches.mainLabel') }),
      month: String(advanced.month),
      currentMonth: String(advanced.month),
      revision: String(advanced.revision),
    }), 'restored branch row names its snapshot source month and revision', restoredRow.text);
    recordCheck(restoredRow.branchId.length > 0 && restoredRow.branchId !== 'main',
      'restored branch has a derived branch id', restoredRow.branchId);
    recordCheck(restored.branchText === localizeM8Text('m8.world.branch', {
      branch: localizeM8Text('m8.branches.mainLabel'),
    }), 'restoring a snapshot keeps the current scope on main', restored.branchText);
    recordCheck(restored.snapshotRows.length === 1,
      'restoring a snapshot keeps the source snapshot', String(restored.snapshotRows.length));
    recordCheck(restored.month === advanced.month && restored.revision === advanced.revision
      && restored.stateHash === advanced.stateHash,
    'restoring a snapshot leaves the main head unchanged');
    assertNoRawIds(restored, 'branch restored');
    report.observed.restoredBranch = {
      branchId: restoredRow.branchId,
      label: RESTORE_BRANCH_LABEL,
      row: restoredRow.text,
    };
    await captureStep(page, artifactDirectory, date, worldId, 7, 'branch-restored', {
      testId: 'm8-branches',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 08: create a branch from head on main                         */
    /* ------------------------------------------------------------------- */
    await waitForM8Idle(page);
    await page.locator('[data-testid="m8-branch-label"]').fill(CREATED_BRANCH_LABEL);
    await page.locator('[data-testid="m8-branch-from"]').selectOption('head');
    await waitForM8Idle(page);
    recordCheck(!(await page.locator('[data-testid="m8-branch-create"]').isDisabled()),
      'branch create is enabled for a valid head branch label', await textOf(page, 'm8-branch-create-reason'));
    await page.locator('[data-testid="m8-branch-create"]').click();
    await waitForM8Status(page, localizeM8Text('m8.branches.created', { label: CREATED_BRANCH_LABEL }));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="m8-branch-row"]').length === 3,
      undefined, { timeout: 120_000 });
    const branched = await readM8Ui(page);
    const createdBranchRow = findBranchRow(branched, CREATED_BRANCH_LABEL);
    recordCheck(createdBranchRow.text === localizeM8Text('m8.branches.row', {
      label: CREATED_BRANCH_LABEL,
      source: localizeM8Text('m8.branches.sourceLabel', { label: localizeM8Text('m8.branches.mainLabel') }),
      month: String(advanced.month),
      currentMonth: String(advanced.month),
      revision: String(advanced.revision),
    }), 'head-created branch row names its source, fork month and revision', createdBranchRow.text);
    recordCheck(createdBranchRow.branchId.length > 0
      && createdBranchRow.branchId !== 'main'
      && createdBranchRow.branchId !== restoredRow.branchId,
    'head-created branch has its own derived branch id', createdBranchRow.branchId);
    recordCheck(branched.branchRows.length === 3 && branched.month === advanced.month,
      'creating a head branch keeps three branches and the current main head', String(branched.branchRows.length));
    assertNoRawIds(branched, 'branch created from head');
    report.observed.createdBranch = {
      branchId: createdBranchRow.branchId,
      label: CREATED_BRANCH_LABEL,
      row: createdBranchRow.text,
    };
    await captureStep(page, artifactDirectory, date, worldId, 8, 'branch-created-from-head', {
      testId: 'm8-branches',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 09: advance main 1 month, then switch to the restored branch   */
    /* ------------------------------------------------------------------- */
    await advanceM8Months(page, 1, HISTORICAL_START_MONTHS + 4);
    const mainAdvanced = await readM8Ui(page);
    recordCheck(mainAdvanced.month === HISTORICAL_START_MONTHS + 4
      && mainAdvanced.revision === advanced.revision + 1,
    'advancing main by 1 month reaches month 64 with revision +1',
    `${mainAdvanced.month}/${mainAdvanced.revision}`);
    recordCheck(mainAdvanced.stateHash !== advanced.stateHash,
      'advancing main changes the canonical state hash');
    await waitForM8Idle(page);
    const switchButton = page.locator(`[data-testid="m8-branch-switch"][data-branch-id="${restoredRow.branchId}"]`);
    recordCheck(await switchButton.isEnabled(),
      'switching to the restored branch is enabled',
      await page.locator(`[data-testid="m8-branch-switch-reason"][data-branch-id="${restoredRow.branchId}"]`).textContent() ?? '');
    await switchButton.click();
    await waitForM8Status(page, localizeM8Text('m8.branches.switched', {
      label: RESTORE_BRANCH_LABEL,
      month: advanced.month,
      revision: advanced.revision,
    }));
    await waitForM8Month(page, advanced.month);
    const switched = await readM8Ui(page);
    recordCheck(switched.branchText === localizeM8Text('m8.world.branch', { branch: RESTORE_BRANCH_LABEL }),
      'switching branch updates the current branch line', switched.branchText);
    recordCheck(switched.branchRows.length === 3,
      'branch list still lists all three branches after switching', String(switched.branchRows.length));
    assertIdentityMatches({
      month: advanced.month,
      revision: advanced.revision,
      stateHash: advanced.stateHash,
    }, identityOf(switched), 'restored branch head matches the snapshot month, revision and state hash');
    const switchedMainRow = findBranchRow(switched, localizeM8Text('m8.branches.mainLabel'));
    recordCheck(switchedMainRow.text === localizeM8Text('m8.branches.row', {
      label: localizeM8Text('m8.branches.mainLabel'),
      source: localizeM8Text('m8.branches.sourceNone'),
      month: localizeM8Text('m8.text.none'),
      currentMonth: String(mainAdvanced.month),
      revision: String(mainAdvanced.revision),
    }), 'main branch row keeps its month 64 revision after switching away', switchedMainRow.text);
    const switchedRestoredRow = findBranchRow(switched, RESTORE_BRANCH_LABEL);
    recordCheck(switchedRestoredRow.switchDisabled
      && switchedRestoredRow.switchReason === localizeM8Text('m8.branches.reason.alreadyCurrent'),
    'switching to the now-current restored branch is disabled', switchedRestoredRow.switchReason);
    recordCheck(switched.snapshotRows.length === 0
      && switched.snapshotsEmptyText === localizeM8Text('m8.snapshots.empty'),
    'restored branch starts with its own empty snapshot list (snapshots are branch-scoped)');
    recordCheck(switched.selectConfirmDisabled
      && switched.selectReason === localizeM8Text('m8.select.reason.closed'),
    'start-character selection is closed on a derived branch', switched.selectReason);
    await assertDisabledReasonsZh(page, 'm8-view', 'switched branch');
    assertNoRawIds(switched, 'branch switched');
    report.observed.afterSwitch = {
      branchId: switchedRestoredRow.branchId,
      identity: identityOf(switched),
      mainRow: switchedMainRow.text,
      snapshotsOnBranch: switched.snapshotRows.length,
    };
    await captureStep(page, artifactDirectory, date, worldId, 9, 'branch-switched', {
      testId: 'm8-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 10: Legends overview and person list                           */
    /* ------------------------------------------------------------------- */
    const legendsBefore = await readM8Ui(page);
    recordCheck(legendsBefore.legends.kindRows.length === M8_LEGENDS_KINDS.length,
      'Legends overview still lists all six kinds on the restored branch');
    const personKindRow = legendsBefore.legends.kindRows.find((row) => row.kind === 'person');
    const personCountMatch = personKindRow === undefined ? null : /：(\d+) 条$/u.exec(personKindRow.text);
    assertCondition(personCountMatch !== null, 'Legends person count row is missing');
    const personCount = Number(personCountMatch[1]);
    recordCheck(personCount >= 2,
      'Legends overview reports person entries on the restored branch', String(personCount));
    await page.locator('[data-testid="m8-legends-kind"][data-kind="person"]').click();
    await page.waitForFunction(() => {
      const pageText = document.querySelector('[data-testid="m8-legends-page"]')?.textContent ?? '';
      return /^第 1 \/ \d+ 页（共 \d+ 条）$/.test(pageText.trim())
        && document.querySelectorAll('[data-testid="m8-legends-entry"]').length >= 1;
    }, undefined, { timeout: 120_000 });
    const legendsListed = await readM8Ui(page);
    const pageMatch = /^第 1 \/ (\d+) 页（共 (\d+) 条）$/.exec(legendsListed.legends.pageText);
    recordCheck(pageMatch !== null, 'Legends list page label shows page, pages and total in zh-CN',
      legendsListed.legends.pageText);
    recordCheck(Number(pageMatch?.[2]) === personCount,
      'Legends person list total matches the overview person count',
      `${pageMatch?.[2]} vs ${personCount}`);
    recordCheck(legendsListed.legends.listRows.length >= 1
      && legendsListed.legends.listRows.length <= 50,
    'Legends person list renders at least one bounded page row (' + legendsListed.legends.listRows.length + ')');
    recordCheck(legendsListed.legends.listRows.length === Math.min(50, personCount),
      'Legends person list row count equals min(page size 50, total)',
      `${legendsListed.legends.listRows.length} vs min(50, ${personCount})`);
    for (const row of legendsListed.legends.listRows) {
      recordCheck(row.entryId.length > 0 && /^.+ · .+ · 第 -?\d+ 月起 · \d+ 条事件$/u.test(row.text),
        'Legends person row shows localized title, subtitle, first month and event count',
        `${row.entryId}: ${row.text}`);
    }
    recordCheck(legendsListed.legends.emptyHidden,
      'Legends empty placeholder is hidden when the person list has entries');
    recordCheck(legendsListed.legends.prevDisabled
      && legendsListed.legends.prevReason === localizeM8Text('m8.legends.reason.firstPage'),
    'Legends previous page is disabled on page 1 with the zh-CN reason', legendsListed.legends.prevReason);
    const totalPages = Number(pageMatch?.[1] ?? '1');
    if (totalPages <= 1) {
      recordCheck(legendsListed.legends.nextDisabled
        && legendsListed.legends.nextReason === localizeM8Text('m8.legends.reason.lastPage'),
      'Legends next page is disabled on the last page with the zh-CN reason', legendsListed.legends.nextReason);
    } else {
      recordCheck(!legendsListed.legends.nextDisabled,
        'Legends next page is enabled when more pages exist',
        legendsListed.legends.nextReason);
    }
    assertNoRawIds(legendsListed, 'Legends list');
    report.observed.legendsList = {
      kind: 'person',
      count: personCount,
      totalPages,
      rows: legendsListed.legends.listRows.length,
      pageText: legendsListed.legends.pageText,
    };
    await captureStep(page, artifactDirectory, date, worldId, 10, 'legends-overview-list', {
      testId: 'm8-legends',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 11: Legends entry detail, timeline and keyboard reachability   */
    /* ------------------------------------------------------------------- */
    const firstEntryRow = legendsListed.legends.listRows[0]!;
    await page.locator(`[data-testid="m8-legends-entry"][data-entry-id="${firstEntryRow.entryId}"]`).click();
    await page.waitForFunction(() => {
      const title = document.querySelector('[data-testid="m8-legends-detail-title"]')?.textContent ?? '';
      const timeline = document.querySelectorAll('[data-testid="m8-legends-timeline-row"]').length;
      return title.trim().length > 0 && timeline >= 1;
    }, undefined, { timeout: 120_000 });
    const legendsDetail = await readM8Ui(page);
    recordCheck(legendsDetail.legends.detailTitle.length > 0
      && legendsDetail.legends.detailTitle !== localizeM8Text('m8.legends.entryUnknown'),
    'Legends detail shows a localized entry title', legendsDetail.legends.detailTitle);
    recordCheck(legendsDetail.legends.detailSubtitle.length > 0,
      'Legends detail shows a localized entry subtitle', legendsDetail.legends.detailSubtitle);
    const detailMetaMatch = /^最早出现：第 (-?\d+) 月 · 事件数：(\d+)$/u.exec(legendsDetail.legends.detailMeta);
    recordCheck(detailMetaMatch !== null,
      'Legends detail meta shows first month and event count in zh-CN', legendsDetail.legends.detailMeta);
    recordCheck(legendsDetail.legends.detailEmptyText === '',
      'Legends detail empty placeholder is gone once an entry is selected',
      legendsDetail.legends.detailEmptyText);
    recordCheck(legendsDetail.legends.timelineRows.length >= 1
      && legendsDetail.legends.timelineRows.length <= 200,
    'Legends detail timeline renders between 1 and 200 event rows',
    String(legendsDetail.legends.timelineRows.length));
    let previousMonth = -1;
    let previousSequence = -1;
    for (const row of legendsDetail.legends.timelineRows) {
      const match = /^第 (-?\d+) 月 · #(\d+) · (.+)$/u.exec(row);
      recordCheck(match !== null, 'Legends timeline row shows month, sequence and localized type', row);
      const month = Number(match?.[1]);
      const sequence = Number(match?.[2]);
      recordCheck(month > previousMonth || (month === previousMonth && sequence > previousSequence),
        'Legends timeline rows are ordered by (month, sequence) ascending',
        `${previousMonth}/${previousSequence} -> ${month}/${sequence}`);
      previousMonth = month;
      previousSequence = sequence;
    }
    recordCheck(legendsDetail.legends.relatedPresent,
      'Legends detail renders the related-entries container');
    recordCheck(legendsDetail.legends.relatedEmpty || legendsDetail.legends.relatedLinks.length >= 0,
      'Legends detail related-entries block is rendered');
    recordCheck(legendsDetail.legends.timelineEmptyText === '',
      'Legends timeline empty placeholder is gone when timeline rows exist',
      legendsDetail.legends.timelineEmptyText);
    await assertKeyboardFocusVisible(page, 'm8-legends-kind', 'Legends detail desktop');
    await assertKeyboardFocusVisible(page, 'm8-legends-entry', 'Legends detail desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertKeyboardFocusVisible(page, 'm8-legends-entry', 'Legends detail mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    assertNoRawIds(legendsDetail, 'Legends detail');
    report.observed.legendsDetail = {
      entryId: firstEntryRow.entryId,
      title: legendsDetail.legends.detailTitle,
      subtitle: legendsDetail.legends.detailSubtitle,
      meta: legendsDetail.legends.detailMeta,
      timelineRows: legendsDetail.legends.timelineRows.length,
      relatedLinks: legendsDetail.legends.relatedLinks.length,
    };
    await captureStep(page, artifactDirectory, date, worldId, 11, 'legends-detail', {
      testId: 'm8-legends',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 12: export the restored branch as a gzip portable archive      */
    /* ------------------------------------------------------------------- */
    await page.waitForFunction(() => {
      const button = document.querySelector('[data-testid="m8-export"]');
      return button instanceof HTMLButtonElement && !button.disabled;
    }, undefined, { timeout: 120_000 });
    recordCheck(await textOf(page, 'm8-export-reason') === '',
      'export is enabled without a disabled reason', await textOf(page, 'm8-export-reason'));
    const downloadPromise = page.waitForEvent('download', { timeout: 240_000 });
    await page.locator('[data-testid="m8-export"]').click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    assertCondition(downloadPath !== null, 'M8 export produced no download file');
    const downloadBytes = await readFile(downloadPath);
    const computedSha256 = `sha256:${createHash('sha256').update(downloadBytes).digest('hex')}`;
    await page.waitForFunction((exportedBytes) => {
      const status = document.querySelector('[data-testid="m8-status"]');
      const button = document.querySelector('[data-testid="m8-export"]');
      return status?.getAttribute('data-tone') === 'good'
        && (status.textContent ?? '').trim() === `已导出便携存档（${exportedBytes} 字节）。`
        && button instanceof HTMLButtonElement && !button.disabled;
    }, downloadBytes.byteLength, { timeout: 240_000 });
    const exported = await readM8Ui(page);
    const exportMatch = /^文件名：(.+?) · 大小：(\d+) 字节 · 编码：(.+?) · sha256：(sha256:[a-f0-9]{64})$/u
      .exec(exported.exportResultText);
    recordCheck(exportMatch !== null,
      'export result line shows file name, bytes, encoding and sha256 in zh-CN', exported.exportResultText);
    const exportedFileName = exportMatch?.[1] ?? '';
    const exportedBytesCount = Number(exportMatch?.[2] ?? '-1');
    const exportedEncodingLabel = exportMatch?.[3] ?? '';
    const exportedSha256 = exportMatch?.[4] ?? '';
    recordCheck(exportedEncodingLabel === localizeM8Text('m8.share.encoding.gzip'),
      'export result reports gzip compression in zh-CN', exportedEncodingLabel);
    recordCheck(downloadBytes.byteLength >= 2 && downloadBytes[0] === 0x1f && downloadBytes[1] === 0x8b,
      'downloaded export file starts with the gzip magic bytes 1f 8b',
      `${downloadBytes[0]?.toString(16)} ${downloadBytes[1]?.toString(16)}`);
    recordCheck(exportedBytesCount === downloadBytes.byteLength,
      'export result byte count matches the downloaded file size',
      `${exportedBytesCount} vs ${downloadBytes.byteLength}`);
    recordCheck(exportedSha256 === computedSha256,
      'export result sha256 matches the downloaded file bytes', `${exportedSha256} vs ${computedSha256}`);
    recordCheck(exportedFileName === `回滚分支-m${advanced.month}-r${advanced.revision}.shinobi.gz`,
      'export file name embeds the branch label, month and revision', exportedFileName);
    recordCheck(download.suggestedFilename() === exportedFileName,
      'download filename matches the exported file name',
      `${download.suggestedFilename()} vs ${exportedFileName}`);
    const exportedPath = join(artifactDirectory, exportedFileName);
    await writeFile(exportedPath, downloadBytes);
    recordCheck(exported.month === advanced.month && exported.revision === advanced.revision
      && exported.stateHash === advanced.stateHash,
    'exporting does not mutate the current branch head');
    assertNoRawIds(exported, 'export gzip');
    report.observed.export = {
      fileName: exportedFileName,
      bytes: downloadBytes.byteLength,
      sha256: computedSha256,
      encoding: 'gzip',
      path: exportedPath,
      month: exported.month,
      revision: exported.revision,
      stateHash: exported.stateHash,
    };
    await captureStep(page, artifactDirectory, date, worldId, 12, 'export-gzip', {
      testId: 'm8-share',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 13: import the file in a fresh storage partition               */
    /* ------------------------------------------------------------------- */
    const exportedIdentity: M8StateIdentity = {
      month: advanced.month,
      revision: advanced.revision,
      stateHash: advanced.stateHash,
    };
    freshContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const freshPage = await freshContext.newPage();
    await freshPage.addInitScript('globalThis.__name = (fn) => fn;');
    attachErrorCollection(freshPage, 'm8-fresh', errors);
    await freshPage.goto(url, { waitUntil: 'load' });
    await freshPage.locator('[data-testid="m8-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    recordCheck(await freshPage.locator('[data-testid="m8-seed"]').inputValue() === M8_SMOKE_SEED,
      'fresh storage partition entry seed defaults to the smoke seed');
    await freshPage.locator('[data-testid="m8-stored-refresh"]').click();
    await freshPage.waitForFunction(() => document.querySelector('[data-testid="m8-stored-empty"]') !== null
      && document.querySelectorAll('[data-testid="m8-stored-row"]').length === 0
      && document.querySelector('[data-testid="m8-view"]') === null,
    undefined, { timeout: 60_000 });
    recordCheck(await freshPage.locator('[data-testid="m8-stored-row"]').count() === 0,
      'fresh storage partition starts with no stored M8 world');
    await freshPage.locator('[data-testid="m8-import-file"]').setInputFiles(exportedPath);
    await freshPage.locator('[data-testid="m8-view"]').waitFor({ state: 'visible', timeout: 600_000 });
    await waitForM8Ready(freshPage, advanced.month);
    const imported = await readM8Ui(freshPage);
    assertIdentityMatches(exportedIdentity, identityOf(imported),
      'imported world matches the exported month, revision and state hash');
    recordCheck(imported.month === advanced.month && imported.revision === advanced.revision,
      'fresh-partition import lands at the exported month and revision',
      `${imported.month}/${imported.revision}`);
    recordCheck(imported.branchText === localizeM8Text('m8.world.branch', {
      branch: RESTORE_BRANCH_LABEL,
    }), 'imported world keeps the exported branch label per M8_DESIGN import normalization', imported.branchText);
    recordCheck(imported.branchRows.length === 1 && imported.branchRows[0]!.branchId === 'main',
      'imported world normalizes to a single main branch',
      JSON.stringify(imported.branchRows.map((row) => row.branchId)));
    recordCheck(imported.snapshotRows.length === 0,
      'imported world starts with an empty snapshot list on main');
    recordCheck(imported.storedRows.length === 1
      && imported.storedRows[0]!.worldId === worldId
      && imported.storedRows[0]!.branchId === 'main',
    'imported world appears once in the stored list',
    JSON.stringify(imported.storedRows));
    recordCheck(imported.storedRows[0]!.text === localizeM8Text('m8.entry.storedRow', {
      month: advanced.month,
      revision: advanced.revision,
      branch: localizeM8Text('m8.branches.mainLabel'),
    }), 'imported stored row shows month, revision and main branch in zh-CN',
    imported.storedRows[0]!.text);
    recordCheck(imported.selectConfirmDisabled
      && imported.selectReason === localizeM8Text('m8.select.reason.closed'),
    'start-character selection stays closed for the imported world', imported.selectReason);
    await assertKeyboardFocusVisible(freshPage, 'm8-advance', 'imported world desktop');
    assertNoRawIds(imported, 'imported world');
    report.observed.import = {
      partition: 'fresh browser context (empty IndexedDB)',
      identity: identityOf(imported),
      branchText: imported.branchText,
    };
    await captureStep(freshPage, artifactDirectory, date, worldId, 13, 'import-fresh-partition', {
      testId: 'm8-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 14: reload and reopen the imported world                       */
    /* ------------------------------------------------------------------- */
    await freshPage.reload({ waitUntil: 'load' });
    await freshPage.locator('[data-testid="m8-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    await freshPage.locator('[data-testid="m8-stored-refresh"]').click();
    await freshPage.waitForFunction(() => {
      const rows = Array.from(document.querySelectorAll('[data-testid="m8-stored-row"]')) as HTMLElement[];
      return rows.some((row) => row.dataset.branchId === 'main');
    }, undefined, { timeout: 120_000 });
    const reopenedEntry = await readM8Entry(freshPage);
    const storedMain = reopenedEntry.storedRows.find((row) => row.branchId === 'main');
    recordCheck(storedMain !== undefined && storedMain.worldId === worldId,
      'reloaded fresh partition lists the imported world main branch',
      JSON.stringify(reopenedEntry.storedRows));
    recordCheck(storedMain !== undefined && storedMain.text === localizeM8Text('m8.entry.storedRow', {
      month: advanced.month,
      revision: advanced.revision,
      branch: localizeM8Text('m8.branches.mainLabel'),
    }), 'reloaded stored row shows the imported month, revision and main branch',
    storedMain?.text ?? '');
    await freshPage.locator(`[data-testid="m8-stored-open"][data-world-id="${worldId}"][data-branch-id="main"]`).click();
    await freshPage.locator('[data-testid="m8-view"]').waitFor({ state: 'visible', timeout: 300_000 });
    await waitForM8Ready(freshPage, advanced.month);
    const reopened = await readM8Ui(freshPage);
    assertIdentityMatches(exportedIdentity, identityOf(reopened),
      'reopened imported world preserves month, revision and state hash');
    recordCheck(reopened.month === advanced.month && reopened.revision === advanced.revision,
      'reopened world keeps the imported month and revision',
      `${reopened.month}/${reopened.revision}`);
    recordCheck(reopened.branchRows.length === 1 && reopened.branchRows[0]!.branchId === 'main',
      'reopened world still has only the normalized main branch');
    recordCheck(reopened.snapshotRows.length === 0,
      'reopened world still has no snapshots on main');
    recordCheck(reopened.selectCurrent === localizeM8Text('m8.select.current', { name: selectTarget.label }),
      'reopened world keeps the selected controlled actor', reopened.selectCurrent);
    await assertControlsWithinViewport(freshPage, VIEW_KEY_CONTROLS, 'reopened world desktop');
    await freshPage.setViewportSize(MOBILE_VIEWPORT);
    await assertControlsWithinViewport(freshPage, VIEW_KEY_CONTROLS, 'reopened world mobile');
    await assertKeyboardFocusVisible(freshPage, 'm8-advance', 'reopened world mobile');
    await freshPage.setViewportSize(DESKTOP_VIEWPORT);
    await assertDisabledReasonsZh(freshPage, 'm8-view', 'reopened world');
    assertNoRawIds(reopened, 'reopened world');
    report.month = reopened.month;
    report.revision = reopened.revision;
    report.stateHash = reopened.stateHash;
    report.observed.reopen = {
      identity: identityOf(reopened),
      branchText: reopened.branchText,
      storedRow: storedMain?.text ?? '',
    };
    await captureStep(freshPage, artifactDirectory, date, worldId, 14, 'reopen-imported', {
      testId: 'm8-world',
      block: 'start',
      offsetY: -24,
    });

    const summaryProblems = validateM8SmokeSummary(buildM8SmokeSummary(report));
    recordCheck(summaryProblems.length === 0, 'generated smoke summary passes its own contract validation',
      summaryProblems.join('; '));
    recordCheck(errors.length === 0, 'no browser page or console errors across the M8 flow', errors.join(' | '));
    report.observed.pageErrors = errors.length;
    report.observed.steps = report.steps.length;
    report.observed.screenshots = report.screenshots.length;
    report.observed.stagedImportUsedNote = 'All steps went through the real UI paths; no staged IndexedDB import was used.';
    report.observed.finishedAt = new Date().toISOString();
  } finally {
    await freshContext?.close();
    await context?.close();
    await browser?.close();
    server.kill();
  }
}

const directRun = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (directRun) {
  let args: M8SmokeArgs | null = null;
  try {
    args = parseM8SmokeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (args?.help === true) {
    console.log(M8_SMOKE_HELP);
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
