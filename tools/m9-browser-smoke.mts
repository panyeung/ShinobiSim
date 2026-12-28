import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

import { exportM9EditorDraft, type M9EditorDraft } from '../src/app/m9Editor';
import { localizeM9Text, type M9UiTextKey } from '../src/app/m9Localization';
import { findBrowser } from './chrome-path.mjs';

const root = process.cwd();
const baseUrl = 'http://127.0.0.1';
const DESKTOP_VIEWPORT = { width: 1280, height: 900 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
export const M9_SMOKE_SEED = 'm9-smoke-1';
export const M9_PRODUCT_TITLE = '忍者编年史';
export const M9_SMOKE_FIXTURE_RELATIVE_PATH = 'tests/fixtures/m9-custom-scenario.package.json';
export const M9_FALLBACK_MOD_ID = 'm9-smoke-extensions';

// The fixed step order the smoke must record (M9-AC-16, M9-T-29). The summary validator
// rejects a run that silently drops any of these UI paths.
export const M9_SMOKE_REQUIRED_STEPS = [
  'extensions-tab-initial',
  'mod-validate-reject',
  'mod-imported',
  'scenario-world-created',
  'advance-3-months',
  'character-rules-inspector',
  'save-refresh-reopen',
  'export-import-fresh-partition',
  'pin-disable-rejected',
  'editor-preview-validate',
  'editor-sandbox-export',
] as const;

const ADVANCE_MONTHS = 3;
const STANDARD_SCENARIO_ID = 'shinobi-m9:scenario-standard';
const EDITOR_DRAFT_MOD_ID = 'm9-editor-draft';
const EDITOR_EXPORT_FILE = 'm9-editor-draft-0.1.0.shinobi-mod.json';
const ENTRY_SHOT_PREFIX = 'extensions-m9';
const SHA256_PATTERN = /sha256:[a-f0-9]{64}/u;
const CJK_PATTERN = /[\u3400-\u9fff]/u;
const M9_DB_NAME = 'shinobi-chronicles-m9';
const M9_STORE_NAMES = ['m9Worlds', 'm9Checkpoints', 'm9Quarantine', 'm9Snapshots', 'm9Branches', 'm9Mods'] as const;

const VIEW_KEY_CONTROLS = [
  'm9-back',
  'm9-mod-import',
  'm9-mod-validate',
  'm9-scenario-seed',
  'm9-scenario-create',
  'm9-world-advance',
  'm9-world-save',
  'm9-world-export',
  'm9-world-import',
  'm9-editor-validate',
  'm9-editor-export',
] as const;

const M9_SMOKE_HELP = `M9 browser smoke (M9-T-29, M9-AC-16)

Usage: tsx tools/m9-browser-smoke.mts [options]

Runs the production build through vite preview and drives the M9 extensions tab
with headless Chromium (playwright-core, browser found via tools/chrome-path.mjs):
open the extensions tab -> validate a corrupt package (rejected, zero writes) ->
validate and import the custom-scenario mod package -> create a world from that
scenario with seed ${M9_SMOKE_SEED} -> advance 3 months -> observe zh-CN rule
history rows and rule fire counts -> inspect a character's rule traits/meters ->
save, reload and reopen the world -> export a gzip portable archive -> import it in
a fresh storage partition (first without the pinned mod: MOD_MISSING, zero writes;
then with the mod installed) and reload/reopen it -> try to disable and remove the
pinned mod (MOD_IN_USE) -> editor preview/validate (pass + invalid weights fail) ->
isolated 12-month sandbox (zero IndexedDB writes) -> export the editor package and
re-validate its bytes. Desktop (1280x900) and mobile (390x844) screenshots land
under artifacts/m9-playtest-<YYYY-MM-DD>/smoke-m9/. Every step uses the real UI
path, so the summary reports stagedImportUsed=false.

The custom-scenario package is tests/fixtures/m9-custom-scenario.package.json when
present; before that fixture (C9c) is merged the smoke builds an inline fallback
package with the editor packager and records packageSource=inline-fallback.

Options:
  -h, --help     Print this help and exit without launching a browser.
  --port <n>     Use a fixed local preview port (default: a free port).

Environment:
  CHROME_PATH        Override the detected Chrome/Chromium executable.
  M9_HEADLESS=0      Run a headed browser instead of headless.
  SMOKE_PORT=<n>     Same as --port.

Output markers:
  M9_SMOKE_SUMMARY_JSON_BEGIN / M9_SMOKE_SUMMARY_JSON_END wrap the JSON summary,
  and a standalone "stagedImportUsed=<true|false>" line is always printed.`;

export type ViewportKind = 'desktop' | 'mobile';

export interface M9SmokeArgs {
  readonly help: boolean;
  readonly port: number | null;
}

export interface M9SmokeStepRecord {
  readonly step: string;
  readonly name: string;
  readonly passed: boolean;
}

export interface M9SmokeAssertionRecord {
  readonly name: string;
  readonly ok: boolean;
}

export interface M9StateIdentity {
  readonly month: number;
  readonly revision: number;
  readonly stateHash: string;
}

export interface M9SmokeReport {
  seed: string;
  worldId: string;
  month: number;
  revision: number;
  stateHash: string;
  engine: string;
  ua: string;
  stagedImportUsed: boolean;
  steps: M9SmokeStepRecord[];
  assertions: M9SmokeAssertionRecord[];
  screenshots: string[];
  observed: Record<string, unknown>;
  unverified: string[];
}

export interface M9SmokeSummary {
  readonly kind: 'm9-browser-smoke-summary';
  readonly seed: string;
  readonly worldId: string;
  readonly month: number;
  readonly revision: number;
  readonly stateHash: string;
  readonly engine: string;
  readonly ua: string;
  readonly stagedImportUsed: boolean;
  readonly steps: readonly M9SmokeStepRecord[];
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

type Tone = 'idle' | 'good' | 'bad' | 'warn';

interface M9OptionView {
  readonly value: string;
  readonly label: string;
}

interface M9ModRowView {
  readonly modId: string;
  readonly enabled: boolean;
  readonly title: string;
  readonly meta: string;
  readonly description: string;
  readonly toggleText: string;
  readonly toggleDisabled: boolean;
  readonly toggleReason: string;
  readonly exportDisabled: boolean;
  readonly exportReason: string;
  readonly removeDisabled: boolean;
  readonly removeReason: string;
}

interface M9ScenarioRowView {
  readonly scenarioId: string;
  readonly closureReady: string;
  readonly label: string;
  readonly description: string;
  readonly meta: string;
  readonly closure: string;
  readonly createDisabled: boolean;
  readonly createReason: string;
}

interface M9StoredRowView {
  readonly worldId: string;
  readonly branchId: string;
  readonly text: string;
  readonly openDisabled: boolean;
  readonly openReason: string;
}

interface M9RuleHistoryRowView {
  readonly sequence: string;
  readonly text: string;
  readonly outcomes: readonly string[];
}

interface M9UiSnapshot {
  readonly statusText: string;
  readonly statusTone: string;
  readonly modsEmptyText: string;
  readonly modRows: readonly M9ModRowView[];
  readonly validateLines: readonly string[];
  readonly scenarioEmptyText: string;
  readonly scenarioRows: readonly M9ScenarioRowView[];
  readonly world: {
    readonly emptyText: string;
    readonly summaryText: string;
    readonly month: number;
    readonly revision: number;
    readonly closureText: string;
    readonly hashText: string;
    readonly stateHash: string;
    readonly monthsValue: string;
    readonly advanceDisabled: boolean;
    readonly advanceReason: string;
    readonly cancelDisabled: boolean;
    readonly cancelReason: string;
    readonly progressText: string;
    readonly saveDisabled: boolean;
    readonly saveReason: string;
    readonly exportDisabled: boolean;
    readonly exportReason: string;
    readonly exportResultLines: readonly string[];
    readonly importDisabled: boolean;
    readonly importReason: string;
    readonly storedEmptyText: string;
    readonly storedRows: readonly M9StoredRowView[];
  };
  readonly rules: {
    readonly emptyText: string;
    readonly scenarioText: string;
    readonly firesText: string;
    readonly fireRows: readonly string[];
    readonly historyGap: boolean;
    readonly activeTraitsText: string;
  };
  readonly history: {
    readonly emptyText: string;
    readonly rows: readonly M9RuleHistoryRowView[];
  };
  readonly character: {
    readonly options: readonly M9OptionView[];
    readonly selectedValue: string;
    readonly message: string;
    readonly traitRows: readonly string[];
    readonly traitsEmptyText: string;
    readonly meterRows: readonly string[];
  };
  readonly editor: {
    readonly modIdValue: string;
    readonly versionValue: string;
    readonly nameValue: string;
    readonly modeValue: string;
    readonly previewLines: readonly string[];
    readonly validateLines: readonly string[];
    readonly sandboxLines: readonly string[];
    readonly exportLines: readonly string[];
    readonly previewDisabled: boolean;
    readonly validateDisabled: boolean;
    readonly sandboxDisabled: boolean;
    readonly exportDisabled: boolean;
  };
}

interface M9PackageDefinition {
  readonly id: string;
  readonly kind: string;
  readonly data: Record<string, unknown>;
}

interface M9PackageDoc {
  readonly format: string;
  readonly manifest: {
    readonly id: string;
    readonly version: string;
    readonly nameKey: string;
    readonly descriptionKey: string;
    readonly mode: 'content' | 'scenario' | 'total-conversion';
  };
  readonly content: { readonly packs: readonly { readonly id: string; readonly definitions: readonly M9PackageDefinition[] }[] };
  readonly text?: readonly { readonly locale: string; readonly key: string; readonly value: string }[];
}

interface M9PackageExpectation {
  readonly packageFileName: string;
  readonly byteLength: number;
  readonly modId: string;
  readonly version: string;
  readonly mode: M9PackageDoc['manifest']['mode'];
  readonly name: string;
  readonly description: string;
  readonly scenarioId: string;
  readonly scenarioLabel: string;
  readonly scenarioDescription: string;
  readonly baseRules: 'include' | 'exclude';
  readonly ruleId: string;
  readonly ruleLabel: string;
  readonly maxFiresPerWorld: number;
  readonly ruleCount: number;
  readonly traitCount: number;
  readonly meterCount: number;
  readonly traitLabel: string;
  readonly meterLabel: string;
  readonly meterMin: number;
  readonly meterMax: number;
  readonly meterInitial: number;
}

/* ------------------------------------------------------------------------- */
/* Pure helpers (contract-tested by tests/tools/m9BrowserSmoke.test.ts)      */
/* ------------------------------------------------------------------------- */

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function m9ArtifactDirName(date: string): string {
  return `m9-playtest-${date}`;
}

export function m9ScreenshotName(
  shotPrefix: string,
  step: number,
  slug: string,
  viewport: ViewportKind,
): string {
  const suffix = viewport === 'desktop' ? 'desktop' : 'mobile-390x844';
  return `${shotPrefix}-${String(step).padStart(2, '0')}-${slug}-${suffix}.png`;
}

export function m9ScreenshotRelativePath(date: string, filename: string): string {
  return `artifacts/${m9ArtifactDirName(date)}/smoke-m9/${filename}`;
}

export function parseM9SmokeArgs(argv: readonly string[]): M9SmokeArgs {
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

export function checkM9StateIdentityMatch(
  source: M9StateIdentity,
  target: M9StateIdentity,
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

/** Preview-origin http(s) requests and non-network URLs (blob:, data:, about:) stay local. */
export function isAllowedM9SmokeRequest(url: string, origin: string): boolean {
  if (!/^https?:\/\//iu.test(url)) return true;
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

export function buildM9SmokeSummary(report: M9SmokeReport): M9SmokeSummary {
  const passed = report.assertions.filter((entry) => entry.ok).length;
  const failed = report.assertions.length - passed;
  return {
    kind: 'm9-browser-smoke-summary',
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

export function validateM9SmokeSummary(summary: M9SmokeSummary): string[] {
  const problems: string[] = [];
  if (summary.kind !== 'm9-browser-smoke-summary') problems.push(`unexpected summary kind ${String(summary.kind)}`);
  if (typeof summary.stagedImportUsed !== 'boolean') {
    problems.push('stagedImportUsed must be a boolean flag');
  }
  if (typeof summary.seed !== 'string' || summary.seed.trim().length === 0) {
    problems.push('seed must be a non-empty string');
  }
  if (!/^world_[a-f0-9]+$/u.test(summary.worldId)) problems.push(`worldId is not a world id: ${summary.worldId}`);
  if (!Number.isInteger(summary.month) || summary.month < 0) {
    problems.push(`month is invalid: ${String(summary.month)}`);
  }
  if (!Number.isInteger(summary.revision) || summary.revision < 0) {
    problems.push(`revision is invalid: ${String(summary.revision)}`);
  }
  if (typeof summary.stateHash !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(summary.stateHash)) {
    problems.push(`stateHash is not a canonical sha256 hash: ${String(summary.stateHash)}`);
  }
  if (summary.steps.length === 0) {
    problems.push('no smoke step recorded');
  }
  const stepNames = new Set<string>();
  for (const step of summary.steps) {
    if (!step.passed) problems.push(`step ${step.step}-${step.name} did not pass`);
    if (stepNames.has(step.name)) problems.push(`duplicate smoke step ${step.name}`);
    stepNames.add(step.name);
  }
  for (const required of M9_SMOKE_REQUIRED_STEPS) {
    if (!stepNames.has(required)) problems.push(`missing required smoke step: ${required}`);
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
  const screenshotPattern = /^artifacts\/m9-playtest-\d{4}-\d{2}-\d{2}\/smoke-m9\/.+\.png$/u;
  for (const screenshot of summary.screenshots) {
    if (!screenshotPattern.test(screenshot)) {
      problems.push(`screenshot is outside the M9 smoke evidence directory: ${screenshot}`);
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
  for (const step of summary.steps) {
    if (!summary.screenshots.some((shot) => shot.endsWith(`-${step.step}-${step.name}-desktop.png`))) {
      problems.push(`missing desktop screenshot for step ${step.step}-${step.name}`);
    }
    if (!summary.screenshots.some((shot) => shot.endsWith(`-${step.step}-${step.name}-mobile-390x844.png`))) {
      problems.push(`missing mobile screenshot for step ${step.step}-${step.name}`);
    }
  }
  return problems;
}

export function isM9SmokePass(summary: M9SmokeSummary): boolean {
  return validateM9SmokeSummary(summary).length === 0;
}

export function m9SummaryJsonLines(summary: M9SmokeSummary): string[] {
  return [
    'M9_SMOKE_SUMMARY_JSON_BEGIN',
    `stagedImportUsed=${String(summary.stagedImportUsed)}`,
    JSON.stringify(summary, null, 2),
    'M9_SMOKE_SUMMARY_JSON_END',
  ];
}

/**
 * Inline minimal legal package used only while `tests/fixtures/m9-custom-scenario.package.json`
 * (C9c) is not merged yet. Its monthly rule always picks the single effect-bearing choice for the
 * controlled character, so the smoke exercises trait.add + meter.add outcomes on real UI paths.
 * TODO(C11): once C9c is merged the smoke reads the fixture package instead; re-run smoke:m9.
 */
export function buildM9SmokeFallbackDraft(): M9EditorDraft {
  const modId = M9_FALLBACK_MOD_ID;
  const qualify = (name: string): string => `${modId}:${name}`;
  return {
    modId,
    version: '1.0.0',
    mode: 'total-conversion',
    name: '冒烟扩展包',
    description: '冒烟测试用最小合法扩展包',
    scenario: {
      defName: 'scenario-smoke',
      label: '冒烟场景',
      description: '冒烟测试用的自定义场景',
      baseRules: 'exclude',
    },
    traits: [{ defName: 'trait-smoke-mark', label: '冒烟印记' }],
    meters: [{ defName: 'meter-smoke-energy', label: '冒烟计量', min: 0, max: 10, initial: 5 }],
    rules: [{
      defName: 'rule-smoke-monthly',
      label: '冒烟规则',
      description: '每月为受控角色留下印记并消耗计量',
      trigger: { kind: 'monthly' },
      appliesTo: 'controlled_character',
      capabilities: ['write:traits', 'write:meters', 'emit:events'],
      conditions: [],
      needMeterDefName: 'meter-smoke-energy',
      choices: [{
        choiceId: 'mark',
        label: '留下印记',
        needBP: 10_000,
        costBP: 0,
        cost: [{ meterDefName: 'meter-smoke-energy', amount: 1 }],
        effects: [
          { kind: 'trait.add', traitId: qualify('trait-smoke-mark') },
          { kind: 'meter.add', meterId: qualify('meter-smoke-energy'), delta: -1 },
        ],
      }],
      maxFiresPerWorld: 6,
    }],
    texts: [],
  };
}

/* ------------------------------------------------------------------------- */
/* Runtime report state                                                      */
/* ------------------------------------------------------------------------- */

const report: M9SmokeReport = {
  seed: M9_SMOKE_SEED,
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
    'Non-Chromium browsers, physical touch devices, screen readers and offline caching are not exercised by this M9 smoke (headless Chromium-family via playwright-core).',
    'Reviewer real-browser QA (M9-AC-19) still owns visual inspection, vision_analyze, the full rejection matrix and computer_use desktop-window evidence; this smoke is automated evidence only.',
    'Branch/snapshot/checkpoint lifecycle on custom-scenario worlds, the 240-month historical start and the 868-month export scale belong to persistence tests, M8 regression smokes and scenario reports, not to this smoke.',
    'The smoke advances 3 months and exercises one custom-scenario world; a 12-month rule-stress world (32 fires / step caps) is covered by unit and scenario tests (M9-T-10, M9-T-30).',
    'The flow uses only natural fresh-seed UI paths (stagedImportUsed=false): package and portable-archive imports go through the real file inputs and worker paths; IndexedDB is never written directly.',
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
  console.log(`M9 smoke step ${label}-${name} PASS`);
}

function recordFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const last = report.assertions.at(-1);
  if (!last || last.ok) report.assertions.push({ name: `unexpected failure: ${message}`, ok: false });
  console.log(`FAIL: ${message}`);
}

function printSummary(): void {
  const summary = buildM9SmokeSummary(report);
  console.log(`stagedImportUsed=${String(summary.stagedImportUsed)}`);
  for (const line of m9SummaryJsonLines(summary)) console.log(line);
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Prefix of a zh-CN template before its first placeholder (single source: M9_UI_TEXT). */
function templatePrefix(key: M9UiTextKey, params: Readonly<Record<string, string | number>>, marker = '§'): string {
  const text = localizeM9Text(key, params);
  const index = text.indexOf(marker);
  return index === -1 ? text : text.slice(0, index);
}

function readPackageExpectation(bytes: Uint8Array): M9PackageExpectation {
  const doc = JSON.parse(new TextDecoder().decode(bytes)) as M9PackageDoc;
  const definitions = doc.content.packs.flatMap((pack) => pack.definitions);
  const textByKey = new Map((doc.text ?? []).map((entry) => [entry.key, entry.value]));
  const stringOf = (value: unknown, fallback: string): string =>
    typeof value === 'string' && value.length > 0 ? value : fallback;
  const numberOf = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const scenarioDef = definitions.find((definition) => definition.kind === 'm9_scenario');
  const ruleDef = definitions.find((definition) => definition.kind === 'm9_rule');
  const traitDef = definitions.find((definition) => definition.kind === 'm9_trait');
  const meterDef = definitions.find((definition) => definition.kind === 'm9_meter');
  assertCondition(scenarioDef !== undefined, 'package defines no m9_scenario');
  assertCondition(ruleDef !== undefined, 'package defines no m9_rule');
  assertCondition(traitDef !== undefined, 'package defines no m9_trait');
  assertCondition(meterDef !== undefined, 'package defines no m9_meter');
  const labelOf = (definition: M9PackageDefinition, fallbackKey: M9UiTextKey): string =>
    textByKey.get(stringOf(definition.data.labelKey, '')) ?? localizeM9Text(fallbackKey);
  return {
    packageFileName: `${doc.manifest.id}-${doc.manifest.version}.shinobi-mod.json`,
    byteLength: bytes.byteLength,
    modId: doc.manifest.id,
    version: doc.manifest.version,
    mode: doc.manifest.mode,
    name: textByKey.get(doc.manifest.nameKey) ?? localizeM9Text('m9.mods.reason.unknown'),
    description: textByKey.get(doc.manifest.descriptionKey) ?? localizeM9Text('m9.rules.unknownName'),
    scenarioId: scenarioDef!.id,
    scenarioLabel: labelOf(scenarioDef!, 'm9.rules.unknownName'),
    scenarioDescription: textByKey.get(stringOf(scenarioDef!.data.descriptionKey, '')) ?? localizeM9Text('m9.rules.unknownName'),
    baseRules: scenarioDef!.data.baseRules === 'include' ? 'include' : 'exclude',
    ruleId: ruleDef!.id,
    ruleLabel: labelOf(ruleDef!, 'm9.rules.unknownName'),
    maxFiresPerWorld: numberOf(ruleDef!.data.maxFiresPerWorld, 1),
    ruleCount: definitions.filter((definition) => definition.kind === 'm9_rule').length,
    traitCount: definitions.filter((definition) => definition.kind === 'm9_trait').length,
    meterCount: definitions.filter((definition) => definition.kind === 'm9_meter').length,
    traitLabel: labelOf(traitDef!, 'm9.rules.unknownName'),
    meterLabel: labelOf(meterDef!, 'm9.rules.unknownName'),
    meterMin: numberOf(meterDef!.data.min, 0),
    meterMax: numberOf(meterDef!.data.max, 0),
    meterInitial: numberOf(meterDef!.data.initial, 0),
  };
}

/* ------------------------------------------------------------------------- */
/* Browser helpers                                                           */
/* ------------------------------------------------------------------------- */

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

function attachPageMonitors(
  page: Page,
  contextLabel: string,
  errors: string[],
  externalRequests: string[],
  allowedOrigin: string,
): void {
  page.on('pageerror', (error) => errors.push(`${contextLabel} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${contextLabel} console.error: ${message.text()}`);
  });
  page.on('request', (request) => {
    const requestUrl = request.url();
    if (!isAllowedM9SmokeRequest(requestUrl, allowedOrigin)) {
      externalRequests.push(`${contextLabel} ${requestUrl}`);
    }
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
    recordCheck(entry.reason.length > 0 && CJK_PATTERN.test(entry.reason) && !entry.reason.includes('m9.'),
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
  const filename = m9ScreenshotName(shotPrefix, step, slug, viewport);
  await page.screenshot({ path: join(artifactDirectory, filename), fullPage: false });
  const relative = m9ScreenshotRelativePath(date, filename);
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

async function readResultLines(page: Page, testId: string): Promise<string[]> {
  return await page.evaluate((containerTestId) => {
    const container = document.querySelector(`[data-testid="${containerTestId}"]`);
    if (container === null) return [];
    return Array.from(container.children).map((child) => (child.textContent ?? '').replace(/\s+/g, ' ').trim());
  }, testId);
}

async function readM9Ui(page: Page): Promise<M9UiSnapshot> {
  return await page.evaluate((): M9UiSnapshot => {
    const clean = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();
    const all = (testId: string): HTMLElement[] =>
      Array.from(document.querySelectorAll(`[data-testid="${testId}"]`)) as HTMLElement[];
    const one = (testId: string): HTMLElement | null =>
      document.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
    const textOf = (testId: string, rootNode: ParentNode = document): string =>
      clean(rootNode.querySelector(`[data-testid="${testId}"]`)?.textContent);
    const buttonIn = (rootNode: ParentNode, testId: string): HTMLButtonElement | null =>
      rootNode.querySelector(`button[data-testid="${testId}"]`) as HTMLButtonElement | null;
    const childrenLines = (testId: string): string[] => {
      const container = one(testId);
      if (container === null) return [];
      return Array.from(container.children).map((child) => clean(child.textContent));
    };
    const inputValue = (testId: string): string =>
      (document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement | null)?.value ?? '';
    const selectValue = (testId: string): string =>
      (document.querySelector(`[data-testid="${testId}"]`) as HTMLSelectElement | null)?.value ?? '';
    const isDisabled = (button: HTMLButtonElement | null): boolean => button?.disabled ?? true;

    const summaryText = textOf('m9-world-summary-text');
    const summaryMatch = /第 (\d+) 月 · 修订版 (\d+)/.exec(summaryText);
    const hashText = textOf('m9-world-hash');
    const hashMatch = /sha256:[a-f0-9]{64}/.exec(hashText);
    const status = one('m9-status');
    const advanceButton = buttonIn(document, 'm9-world-advance');
    const cancelButton = buttonIn(document, 'm9-world-cancel');
    const saveButton = buttonIn(document, 'm9-world-save');
    const exportButton = buttonIn(document, 'm9-world-export');
    const importButton = buttonIn(document, 'm9-world-import');
    const monthsSelect = one('m9-world-months') as HTMLSelectElement | null;
    const characterSelect = one('m9-character-select') as HTMLSelectElement | null;
    const modsEmpty = one('m9-mods-empty');
    const scenarioEmpty = one('m9-scenarios-empty');
    const worldEmpty = one('m9-world-empty');
    const storedEmpty = one('m9-world-stored-empty');
    const rulesEmpty = one('m9-rules-empty');
    const historyEmpty = one('m9-rule-history-empty');
    const traitsEmpty = one('m9-character-traits-empty');

    return {
      statusText: clean(status?.textContent),
      statusTone: status?.getAttribute('data-tone') ?? '',
      modsEmptyText: clean(modsEmpty?.textContent),
      modRows: all('m9-mod-row').map((row) => ({
        modId: row.dataset.modId ?? '',
        enabled: row.dataset.enabled === 'true',
        title: textOf('m9-mod-title', row),
        meta: textOf('m9-mod-meta', row),
        description: textOf('m9-mod-description', row),
        toggleText: clean(buttonIn(row, 'm9-mod-toggle')?.textContent),
        toggleDisabled: isDisabled(buttonIn(row, 'm9-mod-toggle')),
        toggleReason: textOf('m9-mod-toggle-reason', row),
        exportDisabled: isDisabled(buttonIn(row, 'm9-mod-export')),
        exportReason: textOf('m9-mod-export-reason', row),
        removeDisabled: isDisabled(buttonIn(row, 'm9-mod-remove')),
        removeReason: textOf('m9-mod-remove-reason', row),
      })),
      validateLines: childrenLines('m9-mod-validate-result'),
      scenarioEmptyText: clean(scenarioEmpty?.textContent),
      scenarioRows: all('m9-scenario-row').map((row) => ({
        scenarioId: row.dataset.scenarioId ?? '',
        closureReady: row.dataset.closureReady ?? '',
        label: textOf('m9-scenario-label', row),
        description: textOf('m9-scenario-description', row),
        meta: textOf('m9-scenario-meta', row),
        closure: textOf('m9-scenario-closure', row),
        createDisabled: isDisabled(buttonIn(row, 'm9-scenario-create')),
        createReason: textOf('m9-scenario-create-reason', row),
      })),
      world: {
        emptyText: clean(worldEmpty?.textContent),
        summaryText,
        month: summaryMatch === null ? -1 : Number(summaryMatch[1]),
        revision: summaryMatch === null ? -1 : Number(summaryMatch[2]),
        closureText: textOf('m9-world-closure'),
        hashText,
        stateHash: hashMatch === null ? '' : hashMatch[0],
        monthsValue: monthsSelect?.value ?? '',
        advanceDisabled: isDisabled(advanceButton),
        advanceReason: textOf('m9-world-advance-reason'),
        cancelDisabled: isDisabled(cancelButton),
        cancelReason: textOf('m9-world-cancel-reason'),
        progressText: textOf('m9-world-progress'),
        saveDisabled: isDisabled(saveButton),
        saveReason: textOf('m9-world-save-reason'),
        exportDisabled: isDisabled(exportButton),
        exportReason: textOf('m9-world-export-reason'),
        exportResultLines: childrenLines('m9-world-export-result'),
        importDisabled: isDisabled(importButton),
        importReason: textOf('m9-world-import-reason'),
        storedEmptyText: clean(storedEmpty?.textContent),
        storedRows: all('m9-stored-row').map((row) => ({
          worldId: row.dataset.worldId ?? '',
          branchId: row.dataset.branchId ?? '',
          text: textOf('m9-stored-row-text', row),
          openDisabled: isDisabled(buttonIn(row, 'm9-stored-open')),
          openReason: textOf('m9-stored-open-reason', row),
        })),
      },
      rules: {
        emptyText: clean(rulesEmpty?.textContent),
        scenarioText: textOf('m9-rules-scenario'),
        firesText: textOf('m9-rules-fires'),
        fireRows: all('m9-rules-fire-row').map((row) => clean(row.textContent)),
        historyGap: one('m9-rules-history-gap') !== null,
        activeTraitsText: textOf('m9-rules-active-traits'),
      },
      history: {
        emptyText: clean(historyEmpty?.textContent),
        rows: all('m9-rule-history-row').map((row) => ({
          sequence: row.dataset.sequence ?? '',
          text: clean(row.querySelector('p')?.textContent),
          outcomes: Array.from(row.querySelectorAll('p.m9-history-outcome')).map((node) => clean(node.textContent)),
        })),
      },
      character: {
        options: characterSelect === null
          ? []
          : Array.from(characterSelect.options).map((option) => ({
            value: option.value,
            label: clean(option.textContent),
          })),
        selectedValue: characterSelect?.value ?? '',
        message: textOf('m9-character-message'),
        traitRows: all('m9-character-trait-row').map((row) => clean(row.textContent)),
        traitsEmptyText: clean(traitsEmpty?.textContent),
        meterRows: all('m9-character-meter-row').map((row) => clean(row.textContent)),
      },
      editor: {
        modIdValue: inputValue('m9-editor-mod-id'),
        versionValue: inputValue('m9-editor-version'),
        nameValue: inputValue('m9-editor-name'),
        modeValue: selectValue('m9-editor-mode'),
        previewLines: childrenLines('m9-editor-preview-result'),
        validateLines: childrenLines('m9-editor-validate-result'),
        sandboxLines: childrenLines('m9-editor-sandbox-result'),
        exportLines: childrenLines('m9-editor-export-result'),
        previewDisabled: isDisabled(buttonIn(document, 'm9-editor-preview')),
        validateDisabled: isDisabled(buttonIn(document, 'm9-editor-validate')),
        sandboxDisabled: isDisabled(buttonIn(document, 'm9-editor-sandbox')),
        exportDisabled: isDisabled(buttonIn(document, 'm9-editor-export')),
      },
    };
  });
}

function assertNoRawIds(ui: M9UiSnapshot, label: string): void {
  const texts = [
    ui.statusText,
    ui.modsEmptyText,
    ...ui.modRows.flatMap((row) => [row.title, row.meta, row.description, row.toggleReason, row.exportReason, row.removeReason]),
    ...ui.validateLines,
    ui.scenarioEmptyText,
    ...ui.scenarioRows.flatMap((row) => [row.label, row.description, row.meta, row.closure, row.createReason]),
    ui.world.emptyText,
    ui.world.summaryText,
    ui.world.closureText,
    ui.world.hashText,
    ui.world.advanceReason,
    ui.world.cancelReason,
    ui.world.progressText,
    ui.world.saveReason,
    ui.world.exportReason,
    ...ui.world.exportResultLines,
    ui.world.importReason,
    ui.world.storedEmptyText,
    ...ui.world.storedRows.flatMap((row) => [row.text, row.openReason]),
    ui.rules.emptyText,
    ui.rules.scenarioText,
    ui.rules.firesText,
    ...ui.rules.fireRows,
    ui.rules.activeTraitsText,
    ui.history.emptyText,
    ...ui.history.rows.flatMap((row) => [row.text, ...row.outcomes]),
    ui.character.message,
    ...ui.character.options.map((option) => option.label),
    ...ui.character.traitRows,
    ui.character.traitsEmptyText,
    ...ui.character.meterRows,
    ...ui.editor.previewLines,
    ...ui.editor.validateLines,
    ...ui.editor.sandboxLines,
    ...ui.editor.exportLines,
  ];
  const joined = texts.join(' | ');
  recordCheck(
    !/(?:shinobi-m[0-9]|m9-fixture-cultivation|m9-smoke-extensions|m9-editor-draft):|\bm9\.(?:editor|mods|scenarios|rules)\.[A-Za-z]|\bworld_[a-f0-9]{6,}\b/u.test(joined),
    `${label}: no raw M9 IDs or localization keys leak into the visible UI`,
  );
  recordCheck(!/\b(?:undefined|null|NaN)\b/u.test(joined), `${label}: no undefined/null placeholders in the visible UI`);
  recordCheck(CJK_PATTERN.test(joined), `${label}: visible UI copy is zh-CN`);
}

function identityOf(ui: M9UiSnapshot): M9StateIdentity {
  return { month: ui.world.month, revision: ui.world.revision, stateHash: ui.world.stateHash };
}

function assertIdentityMatches(source: M9StateIdentity, target: M9StateIdentity, label: string): void {
  const result = checkM9StateIdentityMatch(source, target);
  recordCheck(result.ok, label, result.problems.join('; '));
}

async function waitForM9Status(page: Page, expected: string, tone: Tone, timeout = 120_000): Promise<void> {
  try {
    await page.waitForFunction(({ expected, tone }) => {
      const status = document.querySelector('[data-testid="m9-status"]');
      return status !== null
        && status.getAttribute('data-tone') === tone
        && (status.textContent ?? '').trim() === expected;
    }, { expected, tone }, { timeout });
  } catch (error) {
    const ui = await readM9Ui(page).catch(() => null);
    const detail = ui === null ? '' : ` (status=${ui.statusTone}:${JSON.stringify(ui.statusText)})`;
    throw new Error(
      `waiting for status ${JSON.stringify(expected)} failed${detail}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function waitForM9StatusPrefix(page: Page, prefix: string, tone: Tone, timeout = 120_000): Promise<void> {
  try {
    await page.waitForFunction(({ prefix, tone }) => {
      const status = document.querySelector('[data-testid="m9-status"]');
      return status !== null
        && status.getAttribute('data-tone') === tone
        && (status.textContent ?? '').trim().startsWith(prefix);
    }, { prefix, tone }, { timeout });
  } catch (error) {
    const ui = await readM9Ui(page).catch(() => null);
    const detail = ui === null ? '' : ` (status=${ui.statusTone}:${JSON.stringify(ui.statusText)})`;
    throw new Error(
      `waiting for status prefix ${JSON.stringify(prefix)} failed${detail}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function openM9ExtensionsTab(page: Page, label: string): Promise<void> {
  await page.locator('[data-testid="m9-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
  await page.locator('[data-testid="m9-entry-open"]').click();
  await page.locator('[data-testid="m9-view"]').waitFor({ state: 'visible', timeout: 60_000 });
  await waitForM9Status(page, localizeM9Text('m9.status.ready'), 'idle', 180_000);
  recordCheck(true, `${label}: extensions tab reaches its zh-CN ready status`);
}

async function readM9StoreCounts(page: Page): Promise<Record<string, number>> {
  return await page.evaluate(async ({ dbName, storeNames }) => {
    const open = indexedDB.open(dbName);
    const db = await new Promise<IDBDatabase>((resolveDb, reject) => {
      open.onsuccess = () => resolveDb(open.result);
      open.onerror = () => reject(open.error ?? new Error('indexedDB open failed'));
    });
    try {
      const counts: Record<string, number> = {};
      for (const name of storeNames) {
        counts[name] = await new Promise<number>((resolveCount, reject) => {
          const transaction = db.transaction([name], 'readonly');
          const request = transaction.objectStore(name).count();
          request.onsuccess = () => resolveCount(Number(request.result));
          request.onerror = () => reject(request.error ?? new Error(`count failed for ${name}`));
        });
      }
      return counts;
    } finally {
      db.close();
    }
  }, { dbName: M9_DB_NAME, storeNames: [...M9_STORE_NAMES] });
}

async function waitForStoredRow(page: Page, worldId: string, branchId: string, timeout = 60_000): Promise<void> {
  await page.waitForFunction(({ worldId, branchId }) => {
    const rows = Array.from(document.querySelectorAll('[data-testid="m9-stored-row"]')) as HTMLElement[];
    return rows.some((row) => row.dataset.worldId === worldId && row.dataset.branchId === branchId);
  }, { worldId, branchId }, { timeout });
}

async function switchCharacter(page: Page, value: string): Promise<void> {
  await page.evaluate(() => {
    const option = document.querySelector('[data-testid="m9-character-select"] option');
    (window as unknown as { __m9SmokeCharacterOption?: Element | null }).__m9SmokeCharacterOption = option;
  });
  await page.locator('[data-testid="m9-character-select"]').selectOption(value);
  await page.waitForFunction(() => {
    const marker = (window as unknown as { __m9SmokeCharacterOption?: Element | null }).__m9SmokeCharacterOption ?? null;
    return marker !== null && !marker.isConnected;
  }, undefined, { timeout: 120_000 });
}

/** Selects characters (bounded) until one shows a rule trait row; the default character is tried first. */
async function findCharacterShowingTrait(page: Page): Promise<{ found: boolean; options: number; checked: number }> {
  const options = await page.locator('[data-testid="m9-character-select"] option').evaluateAll(
    (nodes) => nodes.map((node) => (node as HTMLOptionElement).value),
  );
  const currentTraits = await page.locator('[data-testid="m9-character-trait-row"]').count();
  if (currentTraits > 0) return { found: true, options: options.length, checked: 0 };
  let checked = 0;
  for (const value of options.slice(0, 40)) {
    checked += 1;
    await switchCharacter(page, value);
    const traits = await page.locator('[data-testid="m9-character-trait-row"]').count();
    if (traits > 0) return { found: true, options: options.length, checked };
  }
  return { found: false, options: options.length, checked };
}

/* ------------------------------------------------------------------------- */
/* Main flow                                                                 */
/* ------------------------------------------------------------------------- */

async function main(args: M9SmokeArgs): Promise<void> {
  const date = formatLocalDate();
  const artifactDirectory = join(root, 'artifacts', m9ArtifactDirName(date), 'smoke-m9');
  await mkdir(artifactDirectory, { recursive: true });
  const port = args.port ?? Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `${baseUrl}:${port}/legacy.html`;
  const allowedOrigin = new URL(url).origin;
  const server = spawn(process.execPath, [
    resolveViteBin(root), 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let freshContext: BrowserContext | undefined;
  const errors: string[] = [];
  const externalRequests: string[] = [];

  try {
    await waitForPreview(url);

    /* ------------------------------------------------------------------- */
    /* Mod package under test: C9c fixture when present, inline fallback   */
    /* ------------------------------------------------------------------- */
    const fixturePath = join(root, M9_SMOKE_FIXTURE_RELATIVE_PATH);
    const fixturePresent = existsSync(fixturePath);
    let packageBytes: Uint8Array;
    if (fixturePresent) {
      packageBytes = new Uint8Array(await readFile(fixturePath));
      report.observed.packageSource = 'fixture';
      report.observed.packageFixturePath = M9_SMOKE_FIXTURE_RELATIVE_PATH;
    } else {
      const exported = exportM9EditorDraft(buildM9SmokeFallbackDraft());
      assertCondition(exported.ok, `inline fallback package failed to build: ${exported.ok ? '' : `${exported.code} ${exported.message}`}`);
      packageBytes = exported.bytes;
      report.observed.packageSource = 'inline-fallback';
      report.unverified.push(
        'tests/fixtures/m9-custom-scenario.package.json (C9c) was absent at run time; the smoke imported an inline fallback package (m9-smoke-extensions) built by the editor packager. TODO(C11): re-run smoke:m9 after C9c merges so the fixture package path is exercised.',
      );
    }
    const expectation = readPackageExpectation(packageBytes);
    const packagePath = join(artifactDirectory, expectation.packageFileName);
    await writeFile(packagePath, packageBytes);
    const invalidBytes = packageBytes.slice(0, Math.min(64, Math.max(1, packageBytes.byteLength - 1)));
    const invalidPath = join(artifactDirectory, 'm9-smoke-invalid-package.json');
    await writeFile(invalidPath, invalidBytes);
    report.observed.package = {
      source: report.observed.packageSource,
      fileName: expectation.packageFileName,
      byteLength: expectation.byteLength,
      modId: expectation.modId,
      scenarioId: expectation.scenarioId,
    };

    const browserPath = findBrowser();
    assertCondition(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    const headless = process.env.M9_HEADLESS !== '0';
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
    // tsx compiles .mts with esbuild keepNames, which rewrites named inner helpers in
    // page.evaluate callbacks into __name(...) calls. Provide it in the page world (also on reload).
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    attachPageMonitors(page, 'm9', errors, externalRequests, allowedOrigin);
    await page.goto(url, { waitUntil: 'load' });
    report.ua = await page.evaluate(() => navigator.userAgent);
    console.log('M9 smoke engine:', report.engine);
    console.log('M9 smoke UA:', report.ua);
    console.log(`M9 smoke package source: ${String(report.observed.packageSource)} (${expectation.packageFileName}, ${expectation.byteLength} bytes)`);
    console.log(`M9 smoke stagedImportUsed=${String(report.stagedImportUsed)}`);

    /* ------------------------------------------------------------------- */
    /* Step 01: extensions tab initial state                               */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m9-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    recordCheck(await page.title() === M9_PRODUCT_TITLE,
      'document.title is the stable product name on entry', await page.title());
    const entryHeading = cleanText(await page.locator('[data-testid="m9-entry"] h2').textContent());
    recordCheck(entryHeading === localizeM9Text('m9.entry.heading'),
      'M9 entry section heading is localized in zh-CN', entryHeading);
    await openM9ExtensionsTab(page, 'entry');
    const viewHeading = cleanText(await page.locator('[data-testid="m9-view"] h1').textContent());
    recordCheck(viewHeading === localizeM9Text('m9.title'),
      'extensions tab heading is localized in zh-CN', viewHeading);
    recordCheck(await page.title() === M9_PRODUCT_TITLE,
      'document.title stays the stable product name inside the extensions tab');

    const initial = await readM9Ui(page);
    recordCheck(initial.modRows.length === 0 && initial.modsEmptyText === localizeM9Text('m9.mods.empty'),
      'a fresh storage partition lists no installed mod', `${initial.modRows.length}/${initial.modsEmptyText}`);
    recordCheck(initial.scenarioRows.length === 1
      && initial.scenarioRows[0]!.scenarioId === STANDARD_SCENARIO_ID
      && initial.scenarioRows[0]!.closureReady === 'true',
    'a fresh storage partition lists only the standard scenario', JSON.stringify(initial.scenarioRows));
    const standardRow = initial.scenarioRows[0]!;
    recordCheck(standardRow.label === localizeM9Text('m9.scenarios.standard.label'),
      'standard scenario row shows its zh-CN label', standardRow.label);
    recordCheck(standardRow.meta === `${localizeM9Text('m9.mods.mode.standard')} · ${localizeM9Text('m9.scenarios.baseRulesLabel', { value: localizeM9Text('m9.scenarios.baseRules.include') })}`,
      'standard scenario row shows its mode and base-rules label', standardRow.meta);
    recordCheck(standardRow.closure === localizeM9Text('m9.scenarios.modClosure', { mods: localizeM9Text('m9.scenarios.modClosureEmpty') }),
      'standard scenario row shows an empty mod closure', standardRow.closure);
    recordCheck(!standardRow.createDisabled && standardRow.createReason === '',
      'create-world is enabled for the standard scenario', standardRow.createReason);
    recordCheck(await page.locator('[data-testid="m9-scenario-seed"]').inputValue() === 'm9-campaign-1',
      'scenario world seed input starts at its documented default');
    await page.locator('[data-testid="m9-scenario-seed"]').fill(M9_SMOKE_SEED);
    recordCheck(await page.locator('[data-testid="m9-scenario-seed"]').inputValue() === M9_SMOKE_SEED,
      `scenario world seed input accepts ${M9_SMOKE_SEED}`);

    recordCheck(initial.world.emptyText === localizeM9Text('m9.world.noWorld'),
      'world panel starts with the zh-CN no-world placeholder', initial.world.emptyText);
    recordCheck(initial.world.advanceDisabled && initial.world.advanceReason === localizeM9Text('m9.world.reason.noWorld'),
      'advance is disabled with the zh-CN no-world reason', initial.world.advanceReason);
    recordCheck(initial.world.saveDisabled && initial.world.saveReason === localizeM9Text('m9.world.reason.noWorld')
      && initial.world.exportDisabled && initial.world.exportReason === localizeM9Text('m9.world.reason.noWorld'),
    'save and export are disabled with the zh-CN no-world reason');
    recordCheck(initial.world.cancelDisabled && initial.world.cancelReason === localizeM9Text('m9.world.reason.cancelIdle'),
      'cancel advance is disabled with the zh-CN idle reason', initial.world.cancelReason);
    recordCheck(!initial.world.importDisabled && initial.world.importReason === '',
      'importing a portable archive is enabled before any world exists', initial.world.importReason);
    recordCheck(initial.world.storedRows.length === 0 && initial.world.storedEmptyText === localizeM9Text('m9.world.storedEmpty'),
      'stored world list starts empty with the zh-CN placeholder', initial.world.storedEmptyText);
    recordCheck(initial.rules.emptyText === localizeM9Text('m9.world.noWorld'),
      'rules overview starts with the zh-CN no-world placeholder', initial.rules.emptyText);
    recordCheck(initial.history.rows.length === 0 && initial.history.emptyText === localizeM9Text('m9.rules.historyEmpty'),
      'rule history starts empty with the zh-CN placeholder', initial.history.emptyText);
    recordCheck(initial.character.message === localizeM9Text('m9.world.noWorld'),
      'character rules inspector starts with the zh-CN no-world placeholder', initial.character.message);
    recordCheck(initial.editor.previewLines.length === 0 && initial.editor.validateLines.length === 0
      && initial.editor.sandboxLines.length === 0 && initial.editor.exportLines.length === 0,
    'editor result regions start empty');
    recordCheck(initial.editor.modIdValue === EDITOR_DRAFT_MOD_ID && initial.editor.versionValue === '0.1.0'
      && initial.editor.modeValue === 'total-conversion'
      && initial.editor.nameValue === localizeM9Text('m9.editor.default.name'),
    'editor draft starts with the documented default mod id, version, mode and zh-CN name',
    `${initial.editor.modIdValue}/${initial.editor.versionValue}/${initial.editor.modeValue}/${initial.editor.nameValue}`);

    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'extensions tab desktop');
    await assertKeyboardFocusVisible(page, 'm9-mod-import', 'extensions tab desktop');
    await assertKeyboardFocusVisible(page, 'm9-scenario-seed', 'extensions tab desktop');
    await assertKeyboardFocusVisible(page, 'm9-scenario-create', 'extensions tab desktop');
    await assertKeyboardFocusVisible(page, 'm9-editor-validate', 'extensions tab desktop');
    await assertKeyboardFocusVisible(page, 'm9-back', 'extensions tab desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(page, 'extensions tab mobile 390x844');
    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'extensions tab mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await assertDisabledReasonsZh(page, 'm9-view', 'extensions tab');
    assertNoRawIds(initial, 'extensions tab initial');
    report.observed.initialTab = {
      scenarioRows: initial.scenarioRows.length,
      modRows: initial.modRows.length,
      seed: M9_SMOKE_SEED,
    };
    await captureStep(page, artifactDirectory, date, ENTRY_SHOT_PREFIX, 1, 'extensions-tab-initial', {
      testId: 'm9-mods',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 02: corrupt package is rejected with a closed code, zero write */
    /* ------------------------------------------------------------------- */
    const validateFailPrefix = templatePrefix('m9.mods.validateFailed', { reason: '§' });
    await page.locator('[data-testid="m9-mod-validate-file"]').setInputFiles(invalidPath);
    await page.waitForFunction((prefix) => {
      const line = document.querySelector('[data-testid="m9-mod-validate-line-0"]');
      return line !== null && (line.textContent ?? '').trim().startsWith(prefix);
    }, validateFailPrefix, { timeout: 60_000 });
    const rejected = await readM9Ui(page);
    const rejectText = rejected.validateLines.join(' | ');
    recordCheck(rejected.validateLines[0]!.startsWith(validateFailPrefix)
      && rejectText.includes('MOD_INVALID_JSON') && CJK_PATTERN.test(rejectText),
    'a corrupt package is rejected with the closed MOD_INVALID_JSON code in zh-CN', rejectText);
    recordCheck(rejected.modRows.length === 0 && rejected.modsEmptyText === localizeM9Text('m9.mods.empty'),
      'a rejected package installs no mod', `${rejected.modRows.length}/${rejected.modsEmptyText}`);
    recordCheck(rejected.scenarioRows.length === 1,
      'a rejected package adds no scenario row', String(rejected.scenarioRows.length));
    report.observed.validateReject = { line: rejectText, modRows: rejected.modRows.length };
    await captureStep(page, artifactDirectory, date, ENTRY_SHOT_PREFIX, 2, 'mod-validate-reject', {
      testId: 'm9-mods',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 03: validate + import the mod package                          */
    /* ------------------------------------------------------------------- */
    const validateOkPrefix = templatePrefix('m9.mods.validateOk', {
      name: '§', version: '§', hash: '§', contentHash: '§', closure: '§',
    });
    await page.locator('[data-testid="m9-mod-import-file"]').setInputFiles(packagePath);
    await waitForM9Status(page, localizeM9Text('m9.mods.imported', { name: expectation.name }), 'good', 120_000);
    const imported = await readM9Ui(page);
    recordCheck(imported.modRows.length === 1, 'importing the package lists exactly one mod', String(imported.modRows.length));
    const modRow = imported.modRows[0]!;
    recordCheck(modRow.modId === expectation.modId && modRow.enabled,
      'imported mod row carries the package modId and is enabled', `${modRow.modId}/${String(modRow.enabled)}`);
    recordCheck(modRow.title === localizeM9Text('m9.mods.row', {
      name: expectation.name,
      version: expectation.version,
      mode: localizeM9Text('m9.mods.mode.total-conversion'),
      state: localizeM9Text('m9.mods.enabled'),
    }), 'imported mod row shows name, version, mode and enabled state in zh-CN', modRow.title);
    recordCheck(modRow.description === expectation.description,
      'imported mod row shows the resolved zh-CN description', modRow.description);
    recordCheck(modRow.toggleText === localizeM9Text('m9.mods.disable') && !modRow.toggleDisabled
      && !modRow.exportDisabled && !modRow.removeDisabled,
    'imported mod row exposes enabled toggle, export and remove actions', modRow.toggleText);
    recordCheck(imported.scenarioRows.length === 2, 'the custom scenario joins the scenario list',
      JSON.stringify(imported.scenarioRows.map((row) => row.scenarioId)));
    const customRow = imported.scenarioRows.find((row) => row.scenarioId === expectation.scenarioId);
    assertCondition(customRow !== undefined, `scenario row ${expectation.scenarioId} is missing`);
    recordCheck(customRow.closureReady === 'true' && !customRow.createDisabled && customRow.createReason === '',
      'custom scenario row is ready and its create button is enabled', `${customRow.closureReady}/${customRow.createReason}`);
    recordCheck(customRow.label === expectation.scenarioLabel
      && customRow.description === expectation.scenarioDescription,
    'custom scenario row resolves its zh-CN label and description', `${customRow.label} / ${customRow.description}`);
    recordCheck(customRow.meta === `${localizeM9Text('m9.mods.mode.total-conversion')} · ${localizeM9Text('m9.scenarios.baseRulesLabel', { value: localizeM9Text('m9.scenarios.baseRules.exclude') })}`,
      'custom scenario row shows total-conversion mode and excluded base rules', customRow.meta);
    recordCheck(customRow.closure === localizeM9Text('m9.scenarios.modClosure', { mods: expectation.name }),
      'custom scenario row lists the resolved mod closure', customRow.closure);

    // Validate the installed package: the UI label resolver only knows text keys of installed
    // packages (before install the validate line reports the generic 未命名模组 placeholder).
    await page.locator('[data-testid="m9-mod-validate-file"]').setInputFiles(packagePath);
    await page.waitForFunction((prefix) => {
      const line = document.querySelector('[data-testid="m9-mod-validate-line-0"]');
      return line !== null && (line.textContent ?? '').trim().startsWith(prefix);
    }, validateOkPrefix, { timeout: 60_000 });
    const validatedPackage = await readM9Ui(page);
    const validateLine = validatedPackage.validateLines[0] ?? '';
    const validateMatch = /^校验通过：(.+?)（(.+?)）· 包摘要 ([0-9a-f]+…) · 内容摘要 ([0-9a-f]+…) · 依赖闭包 (\d+) 个模组$/u
      .exec(validateLine);
    recordCheck(validateMatch !== null, 'validate ok line follows the zh-CN template', validateLine);
    recordCheck(validateMatch?.[1] === expectation.name && validateMatch?.[2] === expectation.version
      && validateMatch?.[5] === '1',
    'validate ok line names the package, version and single-mod closure', validateLine);
    recordCheck(validatedPackage.validateLines.slice(1).every((line) =>
      line.startsWith(templatePrefix('m9.mods.warningLine', { warning: '§' }))),
    'validate ok output only adds sanitize warning lines', JSON.stringify(validatedPackage.validateLines));
    const shortPackageHash = validateMatch?.[3] ?? '';
    recordCheck(validatedPackage.modRows.length === 1,
      'validating an installed package installs no duplicate mod', String(validatedPackage.modRows.length));
    recordCheck(modRow.meta === localizeM9Text('m9.mods.rowMeta', {
      fileName: expectation.packageFileName,
      bytes: expectation.byteLength,
      hash: shortPackageHash,
    }), 'imported mod row shows file name, byte length and package hash summary', modRow.meta);
    report.observed.importMod = {
      modId: modRow.modId,
      fileName: expectation.packageFileName,
      shortPackageHash,
      scenarioId: customRow.scenarioId,
      scenarioRows: imported.scenarioRows.length,
    };
    assertNoRawIds(validatedPackage, 'mod imported');
    await captureStep(page, artifactDirectory, date, ENTRY_SHOT_PREFIX, 3, 'mod-imported', {
      testId: 'm9-mods',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 04: create a world from the custom scenario                    */
    /* ------------------------------------------------------------------- */
    await page.locator(`[data-testid="m9-scenario-row"][data-scenario-id="${expectation.scenarioId}"] button[data-testid="m9-scenario-create"]`).click();
    await waitForM9Status(page, localizeM9Text('m9.scenarios.created', { month: 0, revision: 0 }), 'good', 300_000);
    await page.locator('[data-testid="m9-world-summary-text"]').waitFor({ state: 'visible', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="m9-stored-row"]').length === 1,
      undefined, { timeout: 60_000 });
    const created = await readM9Ui(page);
    recordCheck(created.world.month === 0 && created.world.revision === 0,
      'fresh custom-scenario world opens at month 0 revision 0', `${created.world.month}/${created.world.revision}`);
    recordCheck(created.world.summaryText === localizeM9Text('m9.world.summary', {
      month: 0,
      revision: 0,
      scenario: expectation.scenarioLabel,
    }), 'world summary names the month, revision and scenario in zh-CN', created.world.summaryText);
    recordCheck(created.world.closureText === localizeM9Text('m9.world.closure', { mods: expectation.name }),
      'world summary shows the pinned mod closure', created.world.closureText);
    recordCheck(SHA256_PATTERN.test(created.world.stateHash)
      && created.world.hashText === localizeM9Text('m9.world.hash', { hash: created.world.stateHash }),
    'world summary shows the canonical sha256 state hash', created.world.hashText);
    recordCheck(created.world.storedRows.length === 1 && created.world.storedRows[0]!.branchId === 'main',
      'the new world is saved on the main branch', JSON.stringify(created.world.storedRows));
    const worldId = created.world.storedRows[0]!.worldId;
    recordCheck(/^world_[a-f0-9]+$/u.test(worldId), 'stored world row exposes a valid worldId', worldId);
    recordCheck(created.world.storedRows[0]!.text === localizeM9Text('m9.world.storedRow', {
      month: 0,
      revision: 0,
      branch: localizeM9Text('m9.world.branch.main'),
    }), 'stored world row shows month, revision and main branch in zh-CN', created.world.storedRows[0]!.text);
    recordCheck(created.rules.scenarioText === localizeM9Text('m9.rules.overview', {
      scenario: expectation.scenarioLabel,
      baseRules: localizeM9Text('m9.scenarios.baseRules.exclude'),
      ruleCount: expectation.ruleCount,
      traitCount: expectation.traitCount,
      meterCount: expectation.meterCount,
    }), 'rules overview shows scenario, base rules and definition counts', created.rules.scenarioText);
    recordCheck(created.rules.firesText === localizeM9Text('m9.rules.firesThisMonth', { count: 0 }),
      'rules overview starts with zero fires this month', created.rules.firesText);
    recordCheck(created.rules.fireRows.length === expectation.ruleCount
      && created.rules.fireRows[0] === localizeM9Text('m9.rules.fireRow', {
        rule: expectation.ruleLabel,
        fires: 0,
        max: expectation.maxFiresPerWorld,
      }), 'rules overview lists the active rule with a zero fire count', JSON.stringify(created.rules.fireRows));
    recordCheck(created.rules.activeTraitsText === localizeM9Text('m9.rules.activeTraitsEmpty'),
      'rules overview starts with no recorded rule traits', created.rules.activeTraitsText);
    recordCheck(created.history.rows.length === 0 && created.history.emptyText === localizeM9Text('m9.rules.historyEmpty'),
      'rule history starts empty at month 0', created.history.emptyText);
    recordCheck(created.character.meterRows.length === expectation.meterCount
      && created.character.meterRows[0] === localizeM9Text('m9.rules.character.meterRow', {
        meter: expectation.meterLabel,
        value: expectation.meterInitial,
        min: expectation.meterMin,
        max: expectation.meterMax,
        initial: expectation.meterInitial,
      }), 'character inspector shows the meter with its effective initial value', JSON.stringify(created.character.meterRows));
    recordCheck(created.character.traitRows.length === 0
      && created.character.traitsEmptyText === localizeM9Text('m9.rules.character.traitsEmpty'),
    'character inspector starts with the zh-CN empty-traits message', created.character.traitsEmptyText);
    recordCheck(created.character.options.length >= 1
      && created.character.options.every((option) => CJK_PATTERN.test(option.label)),
    'character inspector lists living characters with zh-CN names', String(created.character.options.length));
    recordCheck(!created.world.advanceDisabled && created.world.monthsValue === '1',
      'advance is enabled with the default 1-month option', `${created.world.monthsValue}/${String(created.world.advanceDisabled)}`);
    assertNoRawIds(created, 'scenario world created');
    report.observed.afterCreate = {
      worldId,
      month: created.world.month,
      revision: created.world.revision,
      stateHash: created.world.stateHash,
    };
    await captureStep(page, artifactDirectory, date, worldId, 4, 'scenario-world-created', {
      testId: 'm9-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 05: advance 3 months and observe rule history                  */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m9-world-months"]').selectOption(String(ADVANCE_MONTHS));
    await page.waitForFunction((value) => {
      const select = document.querySelector('[data-testid="m9-world-months"]');
      const advance = document.querySelector('[data-testid="m9-world-advance"]');
      return select instanceof HTMLSelectElement && select.value === value
        && advance instanceof HTMLButtonElement && !advance.disabled;
    }, String(ADVANCE_MONTHS), { timeout: 30_000 });
    await page.locator('[data-testid="m9-world-advance"]').click();
    await waitForM9Status(page, localizeM9Text('m9.world.advanced', { months: ADVANCE_MONTHS }), 'good', 600_000);
    await page.waitForFunction((month) => {
      const summary = document.querySelector('[data-testid="m9-world-summary-text"]')?.textContent ?? '';
      const advance = document.querySelector('[data-testid="m9-world-advance"]');
      return summary.includes(`第 ${month} 月`)
        && advance instanceof HTMLButtonElement && !advance.disabled;
    }, ADVANCE_MONTHS, { timeout: 300_000 });
    const advanced = await readM9Ui(page);
    const advancedIdentity = identityOf(advanced);
    recordCheck(advanced.world.month === ADVANCE_MONTHS && advanced.world.revision === created.world.revision + ADVANCE_MONTHS,
      'advancing 3 months moves the world to month 3 and bumps revision by 3',
      `${advanced.world.month}/${advanced.world.revision}`);
    recordCheck(advanced.world.progressText === localizeM9Text('m9.world.advanced', { months: ADVANCE_MONTHS }),
      'advance progress line reports the applied months', advanced.world.progressText);
    recordCheck(advanced.world.stateHash !== created.world.stateHash,
      'advancing changes the canonical state hash', advanced.world.stateHash);
    const fireRowMatch = /^(.+?)：已触发 (\d+) \/ 上限 (\d+) 次$/u.exec(advanced.rules.fireRows[0] ?? '');
    recordCheck(fireRowMatch !== null && fireRowMatch[1] === expectation.ruleLabel
      && Number(fireRowMatch[3]) === expectation.maxFiresPerWorld,
    'rules overview fire row names the rule and its per-world cap', advanced.rules.fireRows[0] ?? '');
    const totalFires = fireRowMatch === null ? 0 : Number(fireRowMatch[2]);
    recordCheck(totalFires >= 1 && totalFires <= expectation.maxFiresPerWorld,
      'the custom-scenario rule fired at least once within three months and stays bounded', String(totalFires));
    recordCheck(advanced.history.rows.length === totalFires,
      'rule history renders exactly one zh-CN row per recorded firing',
      `${advanced.history.rows.length} vs ${totalFires}`);
    recordCheck(advanced.history.rows.length >= 1 && advanced.history.emptyText === '',
      'rule history is non-empty after advancing', String(advanced.history.rows.length));
    let previousSequence = -1;
    let firedThisMonth = 0;
    for (const row of advanced.history.rows) {
      const rowMatch = /^第 (\d+) 月 · (.+?) · (.+?) · 选择「(.+?)」· 得分 (\d+)(（同分按选择编号裁定）)?$/u.exec(row.text);
      recordCheck(rowMatch !== null, 'rule history row follows the zh-CN month/rule/character/choice/score template', row.text);
      const month = Number(rowMatch?.[1]);
      recordCheck(month >= 1 && month <= ADVANCE_MONTHS, 'rule history row month lies within the advanced months', row.text);
      recordCheck(rowMatch?.[2] === expectation.ruleLabel, 'rule history row names the resolved rule label', row.text);
      if (month === ADVANCE_MONTHS) firedThisMonth += 1;
      const sequence = Number(row.sequence);
      recordCheck(Number.isInteger(sequence) && sequence > previousSequence,
        'rule history rows are ordered by ascending event sequence', `${previousSequence} -> ${row.sequence}`);
      previousSequence = sequence;
      for (const outcome of row.outcomes) {
        recordCheck(/^(?:获得特质「.+」|移除特质「.+」|计量「.+」-?\d+ → -?\d+)$/u.test(outcome),
          'rule history outcome line uses the zh-CN trait/meter template', outcome);
      }
    }
    const firesThisMonthMatch = /^本月规则触发：(\d+) 次$/u.exec(advanced.rules.firesText);
    recordCheck(firesThisMonthMatch !== null && Number(firesThisMonthMatch[1]) === firedThisMonth,
      'rules overview fires-this-month equals the month-3 rule history rows', `${advanced.rules.firesText} / ${firedThisMonth}`);
    const activeTraitsEmpty = advanced.rules.activeTraitsText === localizeM9Text('m9.rules.activeTraitsEmpty');
    if (!activeTraitsEmpty) {
      const prefix = templatePrefix('m9.rules.activeTraits', { traits: '§' });
      recordCheck(advanced.rules.activeTraitsText.startsWith(prefix)
        && advanced.rules.activeTraitsText.slice(prefix.length).includes(expectation.traitLabel),
      'rules overview lists the recorded rule trait in zh-CN', advanced.rules.activeTraitsText);
    }
    recordCheck(!advanced.rules.historyGap, 'a fresh world reports no legends history gap');
    assertNoRawIds(advanced, 'advance 3 months');
    report.observed.afterAdvance = {
      identity: advancedIdentity,
      totalFires,
      firesThisMonth: firedThisMonth,
      historyRows: advanced.history.rows.length,
      ruleTraitsRecorded: !activeTraitsEmpty,
      outcomes: advanced.history.rows.flatMap((row) => row.outcomes),
    };
    await captureStep(page, artifactDirectory, date, worldId, 5, 'advance-3-months', {
      testId: 'm9-rules-history',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 06: character rules inspector (traits + meters)                */
    /* ------------------------------------------------------------------- */
    const worldHasTraits = !activeTraitsEmpty;
    let traitHolderValue = '';
    if (worldHasTraits) {
      const sample = await findCharacterShowingTrait(page);
      recordCheck(sample.found, 'a character in the inspector shows rule trait rows',
        JSON.stringify(sample));
      traitHolderValue = await page.locator('[data-testid="m9-character-select"]').inputValue();
    }
    const inspectorForTraits = await readM9Ui(page);
    recordCheck(inspectorForTraits.character.message === '',
      'character inspector renders the selected character results', inspectorForTraits.character.message);
    recordCheck(inspectorForTraits.character.meterRows.length === expectation.meterCount,
      'character inspector lists every rule meter', JSON.stringify(inspectorForTraits.character.meterRows));
    const meterRow = inspectorForTraits.character.meterRows[0] ?? '';
    recordCheck(meterRow.startsWith(`${expectation.meterLabel}：`)
      && /^.+：-?\d+（范围 \d+–\d+，初始 \d+）$/u.test(meterRow),
    'character inspector meter row follows the zh-CN value/range template', meterRow);
    if (worldHasTraits) {
      recordCheck(inspectorForTraits.character.traitRows.length >= 1
        && inspectorForTraits.character.traitRows.includes(expectation.traitLabel),
      'character inspector shows the recorded rule trait in zh-CN', JSON.stringify(inspectorForTraits.character.traitRows));
    } else {
      recordCheck(inspectorForTraits.character.traitRows.length === 0
        && inspectorForTraits.character.traitsEmptyText === localizeM9Text('m9.rules.character.traitsEmpty'),
      'character inspector shows the zh-CN empty-traits message when no trait was recorded',
      inspectorForTraits.character.traitsEmptyText);
    }
    const characterOptions = inspectorForTraits.character.options;
    const otherCharacter = characterOptions.find((option) => option.value !== inspectorForTraits.character.selectedValue);
    assertCondition(otherCharacter !== undefined, 'the world has at least two living characters for the inspector');
    await switchCharacter(page, otherCharacter.value);
    const switchedCharacter = await readM9Ui(page);
    recordCheck(switchedCharacter.character.selectedValue === otherCharacter.value
      && switchedCharacter.character.message === ''
      && switchedCharacter.character.meterRows.length === expectation.meterCount
      && switchedCharacter.character.options.length === characterOptions.length,
    'switching the inspected character re-queries character_rules and re-renders meters',
    `${switchedCharacter.character.selectedValue}/${switchedCharacter.character.meterRows.length}/${switchedCharacter.character.options.length}`);
    if (worldHasTraits) {
      await switchCharacter(page, traitHolderValue);
      const restoredTraitView = await readM9Ui(page);
      recordCheck(restoredTraitView.character.selectedValue === traitHolderValue
        && restoredTraitView.character.traitRows.includes(expectation.traitLabel),
      'switching back to the trait holder re-queries character_rules and shows its trait',
      `${restoredTraitView.character.selectedValue}/${JSON.stringify(restoredTraitView.character.traitRows)}`);
    }
    assertNoRawIds(await readM9Ui(page), 'character rules inspector');
    report.observed.characterInspector = {
      characterOptions: characterOptions.length,
      worldHasRuleTraits: worldHasTraits,
      traitRows: inspectorForTraits.character.traitRows,
      meterRows: inspectorForTraits.character.meterRows,
      switchedTo: otherCharacter.label,
    };
    await captureStep(page, artifactDirectory, date, worldId, 6, 'character-rules-inspector', {
      testId: 'm9-character-rules',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 07: save, reload and reopen the stored world                   */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m9-world-save"]').click();
    const savedPrefix = templatePrefix('m9.world.saved', {
      revision: advanced.world.revision,
      checkpoint: '§',
    });
    await waitForM9StatusPrefix(page, savedPrefix, 'good', 120_000);
    const saved = await readM9Ui(page);
    recordCheck(saved.statusText === localizeM9Text('m9.world.saved', { revision: advanced.world.revision, checkpoint: saved.statusText.includes(localizeM9Text('m9.world.checkpointCreated')) ? localizeM9Text('m9.world.checkpointCreated') : localizeM9Text('m9.world.checkpointNone') }),
      'explicit save reports revision and checkpoint state in zh-CN', saved.statusText);
    assertIdentityMatches(advancedIdentity, identityOf(saved), 'explicit save leaves the world identity unchanged');

    await page.reload({ waitUntil: 'load' });
    await openM9ExtensionsTab(page, 'reload');
    await page.locator('[data-testid="m9-stored-row"]').first().waitFor({ state: 'visible', timeout: 60_000 });
    const reloadedList = await readM9Ui(page);
    recordCheck(reloadedList.world.emptyText === localizeM9Text('m9.world.noWorld'),
      'after reload no world is opened until the user opens one', reloadedList.world.emptyText);
    recordCheck(reloadedList.modRows.length === 1 && reloadedList.modRows[0]!.enabled,
      'after reload the installed mod is still listed and enabled', String(reloadedList.modRows.length));
    recordCheck(reloadedList.world.storedRows.length === 1
      && reloadedList.world.storedRows[0]!.worldId === worldId
      && reloadedList.world.storedRows[0]!.branchId === 'main',
    'after reload the stored world list shows the saved main branch', JSON.stringify(reloadedList.world.storedRows));
    recordCheck(reloadedList.world.storedRows[0]!.text === localizeM9Text('m9.world.storedRow', {
      month: advanced.world.month,
      revision: advanced.world.revision,
      branch: localizeM9Text('m9.world.branch.main'),
    }), 'stored row after reload shows the saved month, revision and main branch',
    reloadedList.world.storedRows[0]!.text);
    await page.locator(`[data-testid="m9-stored-row"][data-world-id="${worldId}"] button[data-testid="m9-stored-open"]`).click();
    await waitForM9Status(page, localizeM9Text('m9.world.opened', {
      month: advanced.world.month,
      revision: advanced.world.revision,
    }), 'good', 300_000);
    const reopened = await readM9Ui(page);
    assertIdentityMatches(advancedIdentity, identityOf(reopened),
      'reopened world matches the saved month, revision and state hash');
    recordCheck(reopened.world.summaryText === localizeM9Text('m9.world.summary', {
      month: advanced.world.month,
      revision: advanced.world.revision,
      scenario: expectation.scenarioLabel,
    }), 'reopened world summary keeps the scenario label', reopened.world.summaryText);
    recordCheck(reopened.world.closureText === localizeM9Text('m9.world.closure', { mods: expectation.name }),
      'reopened world rebuilds the pinned mod closure', reopened.world.closureText);
    recordCheck(reopened.rules.fireRows[0] === advanced.rules.fireRows[0],
      'rule fire counts survive reload and reopen', reopened.rules.fireRows[0] ?? '');
    recordCheck(reopened.history.rows.length === advanced.history.rows.length
      && reopened.history.rows[0]!.text === advanced.history.rows[0]!.text,
    'rule history rows survive reload and reopen',
    `${reopened.history.rows.length} vs ${advanced.history.rows.length}`);
    recordCheck(reopened.rules.activeTraitsText === advanced.rules.activeTraitsText,
      'active rule traits survive reload and reopen', reopened.rules.activeTraitsText);
    assertNoRawIds(reopened, 'reopened world');
    report.observed.reopen = {
      identity: identityOf(reopened),
      storedRows: reloadedList.world.storedRows.length,
      historyRows: reopened.history.rows.length,
    };
    await captureStep(page, artifactDirectory, date, worldId, 7, 'save-refresh-reopen', {
      testId: 'm9-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 08: export gzip, import in a fresh partition, reload + reopen  */
    /* ------------------------------------------------------------------- */
    await page.waitForFunction(() => {
      const button = document.querySelector('[data-testid="m9-world-export"]');
      return button instanceof HTMLButtonElement && !button.disabled;
    }, undefined, { timeout: 120_000 });
    recordCheck(await textOf(page, 'm9-world-export-reason') === '',
      'export is enabled without a disabled reason', await textOf(page, 'm9-world-export-reason'));
    const downloadPromise = page.waitForEvent('download', { timeout: 240_000 });
    await page.locator('[data-testid="m9-world-export"]').click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    assertCondition(downloadPath !== null, 'M9 world export produced no download file');
    const downloadBytes = await readFile(downloadPath);
    const computedSha = `sha256:${createHash('sha256').update(downloadBytes).digest('hex')}`;
    const exportedPrefix = templatePrefix('m9.world.exported', {
      fileName: '§', bytes: '§', encoding: '§', sha: '§',
    });
    await page.waitForFunction(({ prefix }) => {
      const status = document.querySelector('[data-testid="m9-status"]');
      const button = document.querySelector('[data-testid="m9-world-export"]');
      return status !== null && status.getAttribute('data-tone') === 'good'
        && (status.textContent ?? '').trim().startsWith(prefix)
        && button instanceof HTMLButtonElement && !button.disabled;
    }, { prefix: exportedPrefix }, { timeout: 240_000 });
    const exported = await readM9Ui(page);
    recordCheck(exported.world.exportResultLines.length === 1,
      'export result region renders exactly one zh-CN result line',
      JSON.stringify(exported.world.exportResultLines));
    const exportLine = exported.world.exportResultLines[0] ?? '';
    const exportMatch = /^已导出 (.+?)（(\d+) 字节，gzip 压缩，sha256 ([0-9a-f]+…)）$/u.exec(exportLine);
    recordCheck(exportMatch !== null,
      'export result line shows file name, bytes, gzip encoding and sha256 summary in zh-CN', exportLine);
    const exportedFileName = exportMatch?.[1] ?? '';
    recordCheck(Number(exportMatch?.[2]) === downloadBytes.byteLength,
      'export result byte count matches the downloaded file size',
      `${exportMatch?.[2]} vs ${downloadBytes.byteLength}`);
    recordCheck(exportMatch?.[3] === `${computedSha.slice('sha256:'.length, 'sha256:'.length + 16)}…`,
      'export result sha256 summary matches the downloaded file bytes', exportMatch?.[3] ?? '');
    recordCheck(downloadBytes[0] === 0x1f && downloadBytes[1] === 0x8b,
      'downloaded export starts with the gzip magic bytes 1f 8b',
      `${downloadBytes[0]?.toString(16)} ${downloadBytes[1]?.toString(16)}`);
    recordCheck(exportedFileName.endsWith('.shinobi.gz') && download.suggestedFilename() === exportedFileName,
      'download file name matches the exported zh-CN branched archive name',
      `${download.suggestedFilename()} vs ${exportedFileName}`);
    assertIdentityMatches(advancedIdentity, identityOf(exported), 'exporting does not mutate the world identity');
    const exportedPath = join(artifactDirectory, exportedFileName);
    await writeFile(exportedPath, downloadBytes);
    report.observed.export = {
      fileName: exportedFileName,
      bytes: downloadBytes.byteLength,
      sha256: computedSha,
      encoding: 'gzip',
      path: exportedPath,
      identity: identityOf(exported),
    };
    assertNoRawIds(exported, 'export gzip');

    freshContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const freshPage = await freshContext.newPage();
    await freshPage.addInitScript('globalThis.__name = (fn) => fn;');
    attachPageMonitors(freshPage, 'm9-fresh', errors, externalRequests, allowedOrigin);
    await freshPage.goto(url, { waitUntil: 'load' });
    await openM9ExtensionsTab(freshPage, 'fresh partition');
    const freshInitial = await readM9Ui(freshPage);
    recordCheck(freshInitial.world.storedRows.length === 0
      && freshInitial.world.storedEmptyText === localizeM9Text('m9.world.storedEmpty'),
    'fresh storage partition starts with no stored M9 world');
    recordCheck(freshInitial.modRows.length === 0 && freshInitial.modsEmptyText === localizeM9Text('m9.mods.empty'),
      'fresh storage partition starts with no installed mod');
    recordCheck(freshInitial.scenarioRows.length === 1,
      'fresh storage partition lists only the standard scenario', String(freshInitial.scenarioRows.length));

    const importFailedPrefix = templatePrefix('m9.world.importFailed', { reason: '§' });
    await freshPage.locator('[data-testid="m9-world-import-file"]').setInputFiles(exportedPath);
    await freshPage.waitForFunction(({ prefix }) => {
      const status = document.querySelector('[data-testid="m9-status"]');
      return status !== null && status.getAttribute('data-tone') === 'bad'
        && (status.textContent ?? '').trim().startsWith(prefix);
    }, { prefix: importFailedPrefix }, { timeout: 120_000 });
    const rejectedImport = await readM9Ui(freshPage);
    recordCheck(rejectedImport.statusText.startsWith(importFailedPrefix)
      && rejectedImport.statusText.includes('MOD_MISSING') && CJK_PATTERN.test(rejectedImport.statusText),
    'importing a custom-scenario world without its pinned mod is rejected with MOD_MISSING in zh-CN',
    rejectedImport.statusText);
    recordCheck(rejectedImport.world.storedRows.length === 0
      && rejectedImport.world.emptyText === localizeM9Text('m9.world.noWorld'),
    'a rejected import leaves zero worlds behind', JSON.stringify(rejectedImport.world.storedRows));
    report.observed.missingModReject = { status: rejectedImport.statusText, storedRows: rejectedImport.world.storedRows.length };

    await freshPage.locator('[data-testid="m9-mod-import-file"]').setInputFiles(packagePath);
    await waitForM9Status(freshPage, localizeM9Text('m9.mods.imported', { name: expectation.name }), 'good', 120_000);
    await freshPage.locator('[data-testid="m9-world-import-file"]').setInputFiles(exportedPath);
    await waitForM9Status(freshPage, localizeM9Text('m9.world.imported', {
      month: advanced.world.month,
      revision: advanced.world.revision,
    }), 'good', 300_000);
    await waitForStoredRow(freshPage, worldId, 'main', 120_000);
    const importedWorld = await readM9Ui(freshPage);
    assertIdentityMatches(advancedIdentity, identityOf(importedWorld),
      'fresh-partition import matches the exported month, revision and state hash');
    recordCheck(importedWorld.world.summaryText === localizeM9Text('m9.world.summary', {
      month: advanced.world.month,
      revision: advanced.world.revision,
      scenario: expectation.scenarioLabel,
    }), 'imported world summary names the scenario and month', importedWorld.world.summaryText);
    recordCheck(importedWorld.world.closureText === localizeM9Text('m9.world.closure', { mods: expectation.name }),
      'imported world keeps its pinned mod closure', importedWorld.world.closureText);
    recordCheck(importedWorld.history.rows.length === advanced.history.rows.length
      && importedWorld.rules.fireRows[0] === advanced.rules.fireRows[0],
    'imported world keeps the rule history rows and fire counts',
    `${importedWorld.history.rows.length} vs ${advanced.history.rows.length}`);
    recordCheck(importedWorld.world.storedRows.length === 1
      && importedWorld.world.storedRows[0]!.worldId === worldId
      && importedWorld.world.storedRows[0]!.branchId === 'main',
    'imported world is stored once on the main branch', JSON.stringify(importedWorld.world.storedRows));

    await freshPage.reload({ waitUntil: 'load' });
    await openM9ExtensionsTab(freshPage, 'fresh reload');
    await freshPage.locator('[data-testid="m9-stored-row"]').first().waitFor({ state: 'visible', timeout: 60_000 });
    await freshPage.locator(`[data-testid="m9-stored-row"][data-world-id="${worldId}"] button[data-testid="m9-stored-open"]`).click();
    await waitForM9Status(freshPage, localizeM9Text('m9.world.opened', {
      month: advanced.world.month,
      revision: advanced.world.revision,
    }), 'good', 300_000);
    const reopenedImported = await readM9Ui(freshPage);
    assertIdentityMatches(advancedIdentity, identityOf(reopenedImported),
      'reloaded imported world preserves month, revision and state hash');
    recordCheck(reopenedImported.modRows.length === 1 && reopenedImported.modRows[0]!.enabled,
      'reloaded imported world keeps the pinned mod enabled');
    recordCheck(reopenedImported.history.rows.length === advanced.history.rows.length,
      'reloaded imported world keeps the rule history', String(reopenedImported.history.rows.length));
    await assertControlsWithinViewport(freshPage, VIEW_KEY_CONTROLS, 'imported world desktop');
    await freshPage.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(freshPage, 'imported world mobile 390x844');
    await assertKeyboardFocusVisible(freshPage, 'm9-world-advance', 'imported world mobile');
    await freshPage.setViewportSize(DESKTOP_VIEWPORT);
    await assertDisabledReasonsZh(freshPage, 'm9-view', 'imported world');
    assertNoRawIds(reopenedImported, 'imported world');
    report.worldId = worldId;
    report.month = reopenedImported.world.month;
    report.revision = reopenedImported.world.revision;
    report.stateHash = reopenedImported.world.stateHash;
    report.observed.import = {
      partition: 'fresh browser context (empty IndexedDB)',
      missingModRejected: true,
      identity: identityOf(reopenedImported),
      historyRows: reopenedImported.history.rows.length,
    };
    await captureStep(freshPage, artifactDirectory, date, worldId, 8, 'export-import-fresh-partition', {
      testId: 'm9-world',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 09: disabling / removing a pinned mod is rejected              */
    /* ------------------------------------------------------------------- */
    await page.bringToFront();
    const pinModFailedPrefix = templatePrefix('m9.mods.failed', { reason: '§' });
    await page.locator('[data-testid="m9-mod-row"] button[data-testid="m9-mod-remove"]').click();
    await page.waitForFunction(({ prefix }) => {
      const status = document.querySelector('[data-testid="m9-status"]');
      return status !== null && status.getAttribute('data-tone') === 'bad'
        && (status.textContent ?? '').trim().startsWith(prefix);
    }, { prefix: pinModFailedPrefix }, { timeout: 120_000 });
    const afterRemove = await readM9Ui(page);
    recordCheck(afterRemove.statusText.includes('MOD_IN_USE') && CJK_PATTERN.test(afterRemove.statusText),
      'removing a pinned mod is rejected with MOD_IN_USE in zh-CN', afterRemove.statusText);
    recordCheck(afterRemove.modRows.length === 1 && afterRemove.modRows[0]!.enabled,
      'a rejected removal keeps the pinned mod installed and enabled',
      `${afterRemove.modRows.length}/${String(afterRemove.modRows[0]?.enabled ?? false)}`);
    recordCheck(afterRemove.world.storedRows.length === 1,
      'a rejected removal leaves the stored world list intact', String(afterRemove.world.storedRows.length));

    await page.locator(`[data-testid="m9-stored-row"][data-world-id="${worldId}"] button[data-testid="m9-stored-open"]`).click();
    await waitForM9Status(page, localizeM9Text('m9.world.opened', {
      month: advanced.world.month,
      revision: advanced.world.revision,
    }), 'good', 300_000);
    await page.locator('[data-testid="m9-mod-row"] button[data-testid="m9-mod-toggle"]').click();
    await page.waitForFunction(({ prefix }) => {
      const status = document.querySelector('[data-testid="m9-status"]');
      return status !== null && status.getAttribute('data-tone') === 'bad'
        && (status.textContent ?? '').trim().startsWith(prefix);
    }, { prefix: pinModFailedPrefix }, { timeout: 120_000 });
    const afterToggle = await readM9Ui(page);
    recordCheck(afterToggle.statusText.includes('MOD_IN_USE') && CJK_PATTERN.test(afterToggle.statusText),
      'disabling a pinned mod is rejected with MOD_IN_USE in zh-CN', afterToggle.statusText);
    recordCheck(afterToggle.modRows.length === 1 && afterToggle.modRows[0]!.enabled
      && afterToggle.modRows[0]!.title.includes(localizeM9Text('m9.mods.enabled')),
    'a rejected disable keeps the pinned mod enabled', afterToggle.modRows[0]?.title ?? '');
    assertIdentityMatches(advancedIdentity, identityOf(afterToggle),
      'a rejected mod operation leaves the open world identity unchanged');
    await assertDisabledReasonsZh(page, 'm9-view', 'pin rejection state');
    assertNoRawIds(afterToggle, 'pin disable rejected');
    report.observed.pinReject = {
      removeStatus: afterRemove.statusText,
      disableStatus: afterToggle.statusText,
      modEnabled: afterToggle.modRows[0]!.enabled,
    };
    await captureStep(page, artifactDirectory, date, worldId, 9, 'pin-disable-rejected', {
      testId: 'm9-mods',
      block: 'start',
      offsetY: -24,
    });

    /* ------------------------------------------------------------------- */
    /* Step 10: editor preview and validation (pass + invalid weights)     */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m9-editor-preview"]').click();
    const previewLines = await readResultLines(page, 'm9-editor-preview-result');
    const previewText = previewLines.join(' | ');
    recordCheck(previewLines.length >= 4, 'editor preview renders zh-CN scenario and rule sentences',
      JSON.stringify(previewLines.slice(0, 4)));
    recordCheck(previewText.includes(localizeM9Text('m9.editor.default.scenarioLabel'))
      && previewText.includes(localizeM9Text('m9.editor.default.ruleLabel'))
      && previewText.includes(localizeM9Text('m9.editor.default.traitLabel'))
      && previewText.includes(localizeM9Text('m9.editor.default.meterLabel')),
    'editor preview resolves scenario, rule, trait and meter labels in zh-CN', previewText);
    recordCheck(previewText.includes(localizeM9Text('m9.editor.default.choiceAwaken'))
      && previewText.includes(localizeM9Text('m9.editor.default.choiceDefer')),
    'editor preview lists both choices in zh-CN', previewText);
    recordCheck(!previewText.includes(`${EDITOR_DRAFT_MOD_ID}:`) && !/\bm9\.editor\.[A-Za-z]/u.test(previewText),
      'editor preview never shows raw definition ids or localization keys');

    const editorOkPrefix = templatePrefix('m9.editor.validateOk', {
      hash: '§', contentHash: '§', scenario: '§',
    });
    await page.locator('[data-testid="m9-editor-validate"]').click();
    const validateLines = await readResultLines(page, 'm9-editor-validate-result');
    const validateOkLine = validateLines[0] ?? '';
    const validateOkMatch = /^校验通过：包摘要 ([0-9a-f]+…) · 内容摘要 ([0-9a-f]+…) · 场景 (.+)$/u.exec(validateOkLine);
    recordCheck(validateLines.length >= 1 && validateOkLine.startsWith(editorOkPrefix) && validateOkMatch !== null,
      'editor validate reports the package and content hash summaries in zh-CN', validateOkLine);
    const editorValidateShortHash = validateOkMatch?.[1] ?? '';
    recordCheck(validateOkMatch?.[3] === localizeM9Text('m9.editor.default.scenarioLabel'),
      'editor validate names the draft scenario', validateOkMatch?.[3] ?? '');
    recordCheck(!validateLines.join(' | ').includes(`${EDITOR_DRAFT_MOD_ID}:`),
      'editor validate output never shows raw definition ids');

    const needInput = page.locator('[data-testid="m9-editor-choice-need"]').first();
    const costInput = page.locator('[data-testid="m9-editor-choice-cost"]').first();
    await needInput.fill('6000');
    await costInput.fill('5000');
    await page.locator('[data-testid="m9-editor-validate"]').click();
    const invalidLines = await readResultLines(page, 'm9-editor-validate-result');
    const editorFailPrefix = templatePrefix('m9.editor.validateFailed', { reason: '§' });
    recordCheck(invalidLines[0]!.startsWith(editorFailPrefix)
      && invalidLines.join(' | ').includes('MOD_RULE_INVALID') && CJK_PATTERN.test(invalidLines.join(' | ')),
    'editor validate rejects weights 6000/5000 with the closed MOD_RULE_INVALID code in zh-CN',
    invalidLines.join(' | '));
    await needInput.fill('7000');
    await costInput.fill('3000');
    await page.locator('[data-testid="m9-editor-validate"]').click();
    const restoredLines = await readResultLines(page, 'm9-editor-validate-result');
    recordCheck(restoredLines[0]!.startsWith(editorOkPrefix),
      'editor validate passes again after restoring valid weights', restoredLines[0] ?? '');
    assertNoRawIds(await readM9Ui(page), 'editor preview validate');
    report.observed.editorValidate = {
      previewLines: previewLines.length,
      validateOk: validateOkLine,
      invalidFailure: invalidLines.join(' | '),
    };
    await captureStep(page, artifactDirectory, date, worldId, 10, 'editor-preview-validate', {
      testId: 'm9-editor-validate-result',
    });

    /* ------------------------------------------------------------------- */
    /* Step 11: isolated sandbox (zero storage writes) + package export    */
    /* ------------------------------------------------------------------- */
    const countsBefore = await readM9StoreCounts(page);
    const storedBefore = (await readM9Ui(page)).world.storedRows.length;
    await page.locator('[data-testid="m9-editor-sandbox"]').click();
    await page.waitForFunction(() => {
      const result = document.querySelector('[data-testid="m9-editor-sandbox-result"]');
      const button = document.querySelector('[data-testid="m9-editor-sandbox"]');
      return result !== null && (result.textContent ?? '').includes('合计规则触发')
        && button instanceof HTMLButtonElement && !button.disabled;
    }, undefined, { timeout: 300_000 });
    const sandboxLines = await readResultLines(page, 'm9-editor-sandbox-result');
    recordCheck(sandboxLines.some((line) => line.startsWith('第 1 月 · 规则触发 '))
      && sandboxLines.some((line) => line.startsWith('第 12 月 · 规则触发 ')),
    'isolated sandbox reports months 1 through 12 in zh-CN', JSON.stringify(sandboxLines.slice(0, 2)));
    recordCheck(sandboxLines.some((line) => /^合计规则触发 \d+ 次$/u.test(line)),
      'isolated sandbox reports the total rule fires', JSON.stringify(sandboxLines));
    const sandboxFinal = sandboxLines.find((line) => line.startsWith('最终：第 12 月 · ')) ?? '';
    recordCheck(/^最终：第 12 月 · 修订版 \d+ · 哈希 sha256:[a-f0-9]{64}$/u.test(sandboxFinal),
      'isolated sandbox reports the final month, revision and state hash', sandboxFinal);
    const countsAfter = await readM9StoreCounts(page);
    recordCheck(JSON.stringify(countsAfter) === JSON.stringify(countsBefore),
      'isolated sandbox writes nothing to IndexedDB (all six stores unchanged)',
      JSON.stringify({ before: countsBefore, after: countsAfter }));
    const storedAfter = (await readM9Ui(page)).world.storedRows.length;
    recordCheck(storedAfter === storedBefore,
      'isolated sandbox adds no stored world to the list', `${storedBefore} -> ${storedAfter}`);

    const editorDownloadPromise = page.waitForEvent('download', { timeout: 120_000 });
    await page.locator('[data-testid="m9-editor-export"]').click();
    const editorDownload = await editorDownloadPromise;
    const editorDownloadPath = await editorDownload.path();
    assertCondition(editorDownloadPath !== null, 'editor export produced no download file');
    const editorBytes = await readFile(editorDownloadPath);
    recordCheck(editorDownload.suggestedFilename() === EDITOR_EXPORT_FILE,
      'editor export uses the documented package file name',
      `${editorDownload.suggestedFilename()} vs ${EDITOR_EXPORT_FILE}`);
    const editorExportLines = await readResultLines(page, 'm9-editor-export-result');
    const editorExportLine = editorExportLines[0] ?? '';
    recordCheck(editorExportLine.startsWith(`已导出 ${EDITOR_EXPORT_FILE}（${editorBytes.byteLength} 字节，sha256 `),
      'editor export result line reports file name, byte length and hash summary in zh-CN', editorExportLine);
    const editorDoc = JSON.parse(new TextDecoder().decode(editorBytes)) as {
      format: string;
      formatVersion: number;
      manifest: { id: string; mode: string };
      content: { packs: readonly unknown[] };
    };
    recordCheck(editorDoc.format === 'shinobi-mod' && editorDoc.formatVersion === 1
      && editorDoc.manifest.id === EDITOR_DRAFT_MOD_ID
      && editorDoc.manifest.mode === 'total-conversion' && editorDoc.content.packs.length === 1,
    'exported editor package bytes are a shinobi-mod v1 total-conversion package',
    JSON.stringify({ format: editorDoc.format, formatVersion: editorDoc.formatVersion, manifest: editorDoc.manifest }));
    const editorPackagePath = join(artifactDirectory, EDITOR_EXPORT_FILE);
    await writeFile(editorPackagePath, editorBytes);
    await page.locator('[data-testid="m9-mod-validate-file"]').setInputFiles(editorPackagePath);
    await page.waitForFunction((prefix) => {
      const line = document.querySelector('[data-testid="m9-mod-validate-line-0"]');
      return line !== null && (line.textContent ?? '').trim().startsWith(prefix);
    }, validateOkPrefix, { timeout: 120_000 });
    const roundTrip = await readM9Ui(page);
    const roundTripLine = roundTrip.validateLines[0] ?? '';
    // The exported draft is not installed, so the UI label resolver cannot resolve its own text
    // keys yet and renders the generic 未命名模组 placeholder; the hashes and closure must match.
    recordCheck(roundTripLine.startsWith(validateOkPrefix)
      && roundTripLine.includes(`（0.1.0）· 包摘要 ${editorValidateShortHash}`)
      && roundTripLine.endsWith('· 依赖闭包 1 个模组'),
    'exported editor package re-validates through the same validator with the same package hash and closure',
    roundTripLine);
    recordCheck(roundTrip.modRows.length === 1,
      'validating the exported editor package does not install it', String(roundTrip.modRows.length));
    const countsAfterRoundTrip = await readM9StoreCounts(page);
    recordCheck(countsAfterRoundTrip.m9Mods === countsBefore.m9Mods,
      'validating the exported editor package writes no mod record', JSON.stringify(countsAfterRoundTrip));
    assertNoRawIds(roundTrip, 'editor sandbox export');
    report.observed.editorSandbox = {
      sandboxLines: sandboxLines.length,
      sandboxFinal,
      storeCountsBefore: countsBefore,
      storeCountsAfter: countsAfter,
      exportedFileName: EDITOR_EXPORT_FILE,
      exportedBytes: editorBytes.byteLength,
    };
    report.observed.editorExport = { fileName: EDITOR_EXPORT_FILE, bytes: editorBytes.byteLength };
    await captureStep(page, artifactDirectory, date, worldId, 11, 'editor-sandbox-export', {
      testId: 'm9-editor-sandbox-result',
    });

    /* ------------------------------------------------------------------- */
    /* Summary checks                                                      */
    /* ------------------------------------------------------------------- */
    const summaryProblems = validateM9SmokeSummary(buildM9SmokeSummary(report));
    recordCheck(summaryProblems.length === 0, 'generated smoke summary passes its own contract validation',
      summaryProblems.join('; '));
    recordCheck(report.stagedImportUsed === false,
      'stagedImportUsed stays false: every step used real UI paths');
    recordCheck(errors.length === 0, 'no browser page or console errors across the M9 flow', errors.join(' | '));
    recordCheck(externalRequests.length === 0, 'no external network request was made',
      externalRequests.join(' | '));
    report.observed.pageErrors = errors.length;
    report.observed.externalRequests = externalRequests.length;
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
  let args: M9SmokeArgs | null = null;
  try {
    args = parseM9SmokeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (args?.help === true) {
    console.log(M9_SMOKE_HELP);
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
