import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

import { findBrowser } from './chrome-path.mjs';
import { localizeM6ProvinceId, localizeM6SettlementId } from '../src/app/m6Localization';
import {
  localizeM7Approach,
  localizeM7ArtifactName,
  localizeM7ArtifactOrigin,
  localizeM7ArtifactStatus,
  localizeM7AwakenedStatus,
  localizeM7BreakthroughSerialName,
  localizeM7CapabilityName,
  localizeM7ConfrontApproach,
  localizeM7CreatureName,
  localizeM7CreatureStatus,
  localizeM7EncounterOutcome,
  localizeM7EventType,
  localizeM7ExitReason,
  localizeM7GoalKind,
  localizeM7MemoryKind,
  localizeM7PactBreachReason,
  localizeM7PactEndReason,
  localizeM7PactKindName,
  localizeM7PactSerialName,
  localizeM7PathName,
  localizeM7ProvenanceKind,
  localizeM7RealmName,
  localizeM7RealmStatus,
  localizeM7RefKind,
  localizeM7RuinName,
  localizeM7RuinOutcome,
  localizeM7RuinStatus,
  localizeM7Text,
  localizeM7TitheResource,
  localizeM7Trigger,
  localizeM7TrialOutcome,
} from '../src/app/m7Localization';
import {
  M7_ARTIFACT_BLUEPRINT_IDS,
  M7_BREAKTHROUGH_PATH_IDS,
  M7_CREATURE_SPECIES_IDS,
  M7_REALM_BLUEPRINT_IDS,
  M7_RUIN_BLUEPRINT_IDS,
} from '../src/simulation/core/m7Content';
import { M6_INITIAL_TOTAL_POPULATION, M6_TOTAL_CURRENCY } from '../src/simulation/core/m6Types';
import {
  M7_ARTIFACT_MAX_BAND_BP,
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_ESCALATION_CAP_BP,
  M7_INITIAL_ARTIFACT_COUNT,
  M7_INITIAL_CREATURES,
  M7_MAX_AWAKENED_BEINGS,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_BREACH_LIMIT,
  M7_PACT_GRANT_BP,
  M7_REALM_COUNT,
  M7_REALM_ENTRY_COST_MATERIALS,
  M7_REALM_MAX_FAILS,
  M7_REALM_MAX_STAY_MONTHS,
  M7_REALM_TRIALS_TO_BLESSING,
  M7_RUIN_COUNT,
  M7_RUIN_EROSION_MONTHS,
  M7_RUIN_MAX_EXPLORATIONS,
  M7_TIER_BONUS_BP,
} from '../src/simulation/core/m7Types';
import { M7_PACT_KINDS } from '../src/simulation/supernatural/types';

const root = process.cwd();
const baseUrl = 'http://127.0.0.1';
const DESKTOP_VIEWPORT = { width: 1280, height: 900 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
export const M7_SMOKE_SEED = 'm7-campaign-1';
export const M7_PRODUCT_TITLE = '忍者编年史';

const CAIRN_RUIN_BLUEPRINT = M7_RUIN_BLUEPRINT_IDS[0];
const FOUNDER_SEAL_BLUEPRINT = M7_ARTIFACT_BLUEPRINT_IDS[0];
const BLADE_BLUEPRINT = M7_ARTIFACT_BLUEPRINT_IDS[4];
const EMBER_CORE_BLUEPRINT = M7_ARTIFACT_BLUEPRINT_IDS[7];
const ASH_FOX_SPECIES = M7_CREATURE_SPECIES_IDS[3];
const EMBER_WARD_BLUEPRINT = M7_REALM_BLUEPRINT_IDS[0];
const S1_SETTLEMENT_ID = 'shinobi-m3:settlement-s1';
const HIDDEN_LEAF_PROVINCE_ID = 'shinobi-m1:location-hidden-leaf';
const ASH_FOX_MIGHT_BP = 5000;
const PATHS = M7_BREAKTHROUGH_PATH_IDS.map((pathId) => localizeM7PathName(pathId));
const ENCOUNTER_OUTCOMES = ['mauled', 'driven_off'] as const;
const EXPLORATION_OUTCOMES = ['ward_strike', 'loot', 'lore', 'open', 'lore', 'lore'] as const;

const ENTRY_KEY_CONTROLS = ['m7-seed', 'm7-create', 'm7-world-id', 'm7-load', 'm7-migrate'] as const;
const VIEW_KEY_CONTROLS = [
  'm7-back',
  'm7-advance-months',
  'm7-advance',
  'm7-cancel-advance',
  'm7-save',
  'm7-export',
  'm7-import',
  'm7-character-select',
  'm7-history-scroll',
] as const;
const SECTION_HEADINGS = [
  ['m7-world', 'm7.section.world'],
  ['m7-ruins', 'm7.section.ruins'],
  ['m7-artifacts', 'm7.section.artifacts'],
  ['m7-creatures', 'm7.section.creatures'],
  ['m7-pacts', 'm7.section.pacts'],
  ['m7-realms', 'm7.section.realms'],
  ['m7-breakthroughs', 'm7.section.breakthroughs'],
  ['m7-character', 'm7.section.character'],
  ['m7-history', 'm7.section.history'],
] as const;

const M7_SMOKE_HELP = `M7 browser smoke (M7-T-26)

Usage: tsx tools/m7-browser-smoke.mts [options]

Runs the production build through vite preview and drives the supernatural tab
with headless Chromium (playwright-core, browser found via tools/chrome-path.mjs):
fresh ${M7_SMOKE_SEED} -> one guarded month -> six cautious ruin explorations ending in
the ward break -> artifact + provenance observation -> creature confrontation ->
spirit_covenant offer and break -> enter the opened realm, observe trial and trapped
months, leave -> shortfall/breach pact month and break -> archive ledger export ->
advance month by month until the first awakened record and escalationTotalBP rows ->
save/reload/reopen -> desktop (1280x900) and mobile (390x844) screenshots under
artifacts/m7-playtest-<YYYY-MM-DD>/c15-*.png. The flow uses only natural fresh-seed UI
commands, so the summary reports stagedImportUsed=false.

Options:
  -h, --help     Print this help and exit without launching a browser.
  --port <n>     Use a fixed local preview port (default: a free port).

Environment:
  CHROME_PATH       Override the detected Chrome/Chromium executable.
  M7_HEADLESS=0     Run a headed browser instead of headless.
  SMOKE_PORT=<n>    Same as --port.

Output markers:
  M7_SMOKE_SUMMARY_JSON_BEGIN / M7_SMOKE_SUMMARY_JSON_END wrap the JSON summary,
  and a standalone "stagedImportUsed=<true|false>" line is always printed.`;

export type ViewportKind = 'desktop' | 'mobile';

export interface M7SmokeArgs {
  readonly help: boolean;
  readonly port: number | null;
}

export interface M7SmokeStepRecord {
  readonly step: string;
  readonly name: string;
  readonly passed: boolean;
}

export interface M7SmokeAssertionRecord {
  readonly name: string;
  readonly ok: boolean;
}

export interface M7SmokeReport {
  seed: string;
  worldId: string;
  month: number;
  revision: number;
  engine: string;
  ua: string;
  stagedImportUsed: boolean;
  steps: M7SmokeStepRecord[];
  assertions: M7SmokeAssertionRecord[];
  screenshots: string[];
  observed: Record<string, unknown>;
  unverified: string[];
}

export interface M7SmokeSummary {
  readonly kind: 'm7-browser-smoke-summary';
  readonly seed: string;
  readonly worldId: string;
  readonly month: number;
  readonly revision: number;
  readonly engine: string;
  readonly ua: string;
  readonly stagedImportUsed: boolean;
  readonly steps: readonly M7SmokeStepRecord[];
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

interface M7RuinRowView {
  readonly ruinId: string;
  readonly blueprintId: string;
  readonly name: string;
  readonly province: string;
  readonly status: string;
  readonly ward: string;
  readonly exploration: string;
  readonly erosion: string;
  readonly held: string;
  readonly remaining: string;
  readonly approach: string;
  readonly exploreDisabled: boolean;
  readonly reason: string;
}

interface M7ArtifactRowView {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly name: string;
  readonly status: string;
  readonly holder: string;
  readonly band: string;
  readonly capability: string;
  readonly provenance: readonly string[];
  readonly recipient: string;
  readonly giftDisabled: boolean;
  readonly reason: string;
}

interface M7CreatureRowView {
  readonly creatureId: string;
  readonly speciesId: string;
  readonly name: string;
  readonly habitat: string;
  readonly might: string;
  readonly status: string;
  readonly goals: string;
  readonly memory: string;
  readonly obligations: string;
  readonly cooldown: string;
  readonly approach: string;
  readonly confrontDisabled: boolean;
  readonly reason: string;
}

interface M7PactRowView {
  readonly pactId: string;
  readonly serial: string;
  readonly title: string;
  readonly partner: string;
  readonly settlement: string;
  readonly tithe: string;
  readonly breach: string;
  readonly term: string;
  readonly trigger: string;
  readonly grant: string;
  readonly breakDisabled: boolean;
  readonly reason: string;
}

interface M7RealmRowView {
  readonly realmId: string;
  readonly blueprintId: string;
  readonly name: string;
  readonly gate: string;
  readonly status: string;
  readonly visitor: string;
  readonly stay: string;
  readonly trials: string;
  readonly trapped: string;
  readonly hidden: string;
  readonly enterDisabled: boolean;
  readonly enterReason: string;
  readonly leaveDisabled: boolean;
  readonly leaveReason: string;
}

interface M7BreakthroughRowView {
  readonly breakthroughId: string;
  readonly characterId: string;
  readonly title: string;
  readonly status: string;
  readonly achieved: string;
  readonly wear: string;
  readonly effective: string;
  readonly ended: string;
}

interface M7HistoryRowView {
  readonly sequence: number;
  readonly month: string;
  readonly type: string;
  readonly text: string;
}

interface M7UiSnapshot {
  readonly month: number;
  readonly revision: number;
  readonly summaryText: string;
  readonly controlledText: string;
  readonly statusText: string;
  readonly statusTone: string;
  readonly ruinRows: readonly M7RuinRowView[];
  readonly artifactRows: readonly M7ArtifactRowView[];
  readonly creatureRows: readonly M7CreatureRowView[];
  readonly pactRows: readonly M7PactRowView[];
  readonly realmRows: readonly M7RealmRowView[];
  readonly breakthroughRows: readonly M7BreakthroughRowView[];
  readonly escalationRows: readonly string[];
  readonly capHint: string;
  readonly rules: string;
  readonly characterName: string;
  readonly characterArtifacts: string;
  readonly characterAwakened: string;
  readonly characterRealm: string;
  readonly characterPact: string;
  readonly historyRows: readonly M7HistoryRowView[];
  readonly pactsEmpty: string;
  readonly breakthroughsEmpty: string;
  readonly pactKindValue: string;
  readonly pactPatronValue: string;
  readonly pactSettlementValue: string;
  readonly advanceMonthsValue: string;
}

interface M7ArchiveEventLite {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

interface M7ArchiveAccountLite {
  readonly accountId: string;
  readonly kind: string;
  readonly settlementId?: string;
  readonly resourceId: string;
  readonly balance: number;
}

interface M7ArchiveLedgerEntryLite {
  readonly monthIndex: number;
  readonly accountId: string;
  readonly resourceId: string;
  readonly delta: number;
  readonly reason: string;
}

interface M7ArchiveCharacterLite {
  readonly characterId: string;
  readonly status: string;
  readonly locationId: string;
}

interface M7ArchiveRuinLite {
  readonly ruinId: string;
  readonly status: string;
  readonly wardBroken: boolean;
  readonly explorationCount: number;
  readonly heldArtifactId: string | null;
  readonly remainingRelicBlueprintId: string | null;
}

interface M7ArchiveArtifactLite {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly status: string;
  readonly holder: { readonly kind: string; readonly id: string | null };
  readonly provenance: readonly {
    readonly monthIndex: number;
    readonly kind: string;
    readonly fromRef: { readonly kind: string; readonly id: string | null };
    readonly toRef: { readonly kind: string; readonly id: string | null };
  }[];
}

interface M7ArchiveRealmLite {
  readonly realmId: string;
  readonly gateRuinId: string;
  readonly status: string;
  readonly visitorCharacterId: string | null;
  readonly monthsInside: number;
  readonly trapMonths: number;
  readonly trialPasses: number;
  readonly fails: number;
}

interface M7ArchivePactLite {
  readonly pactId: string;
  readonly kind: string;
  readonly partnerCharacterId: string;
  readonly titheResourceId: string;
  readonly titheAmount: number;
  readonly termMonths: number;
  readonly breachCount: number;
  readonly trigger: string;
  readonly patronRef: { readonly kind: string; readonly id: string };
}

interface M7ArchiveStateLite {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly politics: { readonly controlledCharacterId: string | null };
  readonly characters: readonly M7ArchiveCharacterLite[];
  readonly economy: {
    readonly settlements: readonly { readonly settlementId: string; readonly population: number }[];
    readonly accounts: readonly M7ArchiveAccountLite[];
    readonly ledger: readonly M7ArchiveLedgerEntryLite[];
    readonly ledgerCheckpoint: {
      readonly throughMonthIndex: number | null;
      readonly throughSequence: number;
      readonly balancesByAccountId: Readonly<Record<string, number>>;
    };
  };
  readonly civics: { readonly casualtiesTotal: number };
  readonly supernatural: {
    readonly ruins: readonly M7ArchiveRuinLite[];
    readonly artifacts: readonly M7ArchiveArtifactLite[];
    readonly pacts: readonly M7ArchivePactLite[];
    readonly realms: readonly M7ArchiveRealmLite[];
  };
  readonly events: readonly M7ArchiveEventLite[];
}

interface M7ArchiveLite {
  readonly checksum: string;
  readonly engineVersion: string;
  readonly exportedAtEpochMs: number;
  readonly state: M7ArchiveStateLite;
}

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function m7ArtifactDirName(date: string): string {
  return `m7-playtest-${date}`;
}

export function m7ScreenshotName(
  worldId: string,
  step: number,
  slug: string,
  viewport: ViewportKind,
): string {
  const suffix = viewport === 'desktop' ? 'desktop' : 'mobile-390x844';
  return `c15-${worldId}-${String(step).padStart(2, '0')}-${slug}-${suffix}.png`;
}

export function m7ScreenshotRelativePath(date: string, filename: string): string {
  return `artifacts/${m7ArtifactDirName(date)}/${filename}`;
}

export function parseM7SmokeArgs(argv: readonly string[]): M7SmokeArgs {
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

export function checkM7Conservation(input: {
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

export function checkM7LedgerReconstruction(input: {
  readonly accounts: readonly { readonly accountId: string; readonly balance: number }[];
  readonly checkpointBalances: Readonly<Record<string, number>>;
  readonly ledger: readonly { readonly accountId: string; readonly delta: number }[];
}): { readonly ok: boolean; readonly problems: readonly string[] } {
  const net = new Map<string, number>();
  for (const entry of input.ledger) {
    net.set(entry.accountId, (net.get(entry.accountId) ?? 0) + entry.delta);
  }
  const balances = new Map(input.accounts.map((account) => [account.accountId, account.balance]));
  const accountIds = new Set<string>([
    ...balances.keys(),
    ...Object.keys(input.checkpointBalances),
    ...net.keys(),
  ]);
  const problems: string[] = [];
  for (const accountId of [...accountIds].sort()) {
    const expected = (input.checkpointBalances[accountId] ?? 0) + (net.get(accountId) ?? 0);
    const actual = balances.get(accountId) ?? 0;
    if (expected !== actual) {
      problems.push(`account ${accountId} checkpoint+ledger=${expected} != balance ${actual}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

export function buildM7SmokeSummary(report: M7SmokeReport): M7SmokeSummary {
  const passed = report.assertions.filter((entry) => entry.ok).length;
  const failed = report.assertions.length - passed;
  return {
    kind: 'm7-browser-smoke-summary',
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

export function validateM7SmokeSummary(summary: M7SmokeSummary): string[] {
  const problems: string[] = [];
  if (summary.kind !== 'm7-browser-smoke-summary') problems.push(`unexpected summary kind ${String(summary.kind)}`);
  if (typeof summary.stagedImportUsed !== 'boolean') {
    problems.push('stagedImportUsed must be a boolean flag');
  }
  if (typeof summary.seed !== 'string' || summary.seed.trim().length === 0) {
    problems.push('seed must be a non-empty string');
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
  const screenshotPattern = /^artifacts\/m7-playtest-\d{4}-\d{2}-\d{2}\/c15-.+\.png$/;
  for (const screenshot of summary.screenshots) {
    if (!screenshotPattern.test(screenshot)) {
      problems.push(`screenshot is outside the M7 smoke evidence directory: ${screenshot}`);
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

export function isM7SmokePass(summary: M7SmokeSummary): boolean {
  return validateM7SmokeSummary(summary).length === 0;
}

export function m7SummaryJsonLines(summary: M7SmokeSummary): string[] {
  return [
    'M7_SMOKE_SUMMARY_JSON_BEGIN',
    `stagedImportUsed=${String(summary.stagedImportUsed)}`,
    JSON.stringify(summary, null, 2),
    'M7_SMOKE_SUMMARY_JSON_END',
  ];
}

const report: M7SmokeReport = {
  seed: M7_SMOKE_SEED,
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
    'Non-Chromium browsers, physical touch devices, screen readers and offline caching are not exercised by this M7 smoke (headless Chromium-family via playwright-core).',
    'The flow uses only natural fresh-seed UI commands (stagedImportUsed=false): the hidden import file control is asserted for presence, labelling and accessibility, but no portable archive is imported through it.',
    'The awakened/escalation section is observed on the first breakthrough record the natural world produces (an NPC knowledge carrier); the controlled actor holds a warding artifact, so the actor escalation row shows artifact BP instead of an awakened bonus. Artifact transfer, beast_bond/guardian_ward/forbidden_bargain pacts, the realm three-trial hidden relic, ruin collapse and wear-60/120 breakthrough transitions are covered by unit/integration tests and reviewer QA, not by this smoke.',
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
  console.log(`M7 smoke step ${label}-${name} PASS`);
}

function recordFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const last = report.assertions.at(-1);
  if (!last || last.ok) report.assertions.push({ name: `unexpected failure: ${message}`, ok: false });
  console.log(`FAIL: ${message}`);
}

function printSummary(): void {
  const summary = buildM7SmokeSummary(report);
  console.log(`stagedImportUsed=${String(summary.stagedImportUsed)}`);
  for (const line of m7SummaryJsonLines(summary)) console.log(line);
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

async function assertDisabledReasonsZh(page: Page, label: string): Promise<void> {
  const reasons = await page.evaluate(() => {
    const view = document.querySelector('[data-testid="m7-view"]');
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
    recordCheck(entry.reason.length > 0 && /[\u4e00-\u9fff]/.test(entry.reason) && !entry.reason.includes('m7.'),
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
  const filename = m7ScreenshotName(worldId, step, slug, viewport);
  await page.screenshot({ path: join(artifactDirectory, filename), fullPage: false });
  const relative = m7ScreenshotRelativePath(date, filename);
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

async function waitForM7Ready(page: Page, timeout = 300_000): Promise<void> {
  await page.waitForFunction((readyText) => {
    const status = document.querySelector('[data-testid="m7-status"]');
    const summary = document.querySelector('[data-testid="m7-world-summary"]')?.textContent ?? '';
    return status?.getAttribute('data-tone') === 'good'
      && (status.textContent ?? '').trim() === readyText
      && summary.includes('修订版')
      && document.querySelectorAll('[data-testid="m7-ruin-row"]').length >= 4
      && document.querySelectorAll('[data-testid="m7-artifact-row"]').length >= 4;
  }, localizeM7Text('m7.status.ready'), { timeout });
}

async function waitForM7Idle(page: Page, timeout = 300_000): Promise<void> {
  await page.waitForFunction(() => {
    const advance = document.querySelector('[data-testid="m7-advance"]');
    const summary = document.querySelector('[data-testid="m7-world-summary"]')?.textContent ?? '';
    return advance instanceof HTMLButtonElement && !advance.disabled && summary.includes('修订版');
  }, undefined, { timeout });
}

async function readM7Summary(page: Page): Promise<{ readonly text: string; readonly month: number; readonly revision: number }> {
  const text = await textOf(page, 'm7-world-summary');
  const match = /第 (\d+) 月 · 修订版 (\d+)/.exec(text);
  assertCondition(match !== null, `M7 world summary is not in the expected zh-CN shape: ${text}`);
  return { text, month: Number(match[1]), revision: Number(match[2]) };
}

async function runM7Command(
  page: Page,
  action: () => Promise<void>,
  label: string,
  timeout = 300_000,
): Promise<void> {
  await waitForM7Idle(page, timeout);
  await action();
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m7-status"]');
    const advance = document.querySelector('[data-testid="m7-advance"]');
    return status !== null && status.getAttribute('data-tone') !== 'idle'
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, undefined, { timeout });
  const tone = await page.locator('[data-testid="m7-status"]').first().getAttribute('data-tone');
  const status = await textOf(page, 'm7-status');
  recordCheck(tone !== 'bad', `${label}: command was not rejected`, status);
  recordCheck(status === localizeM7Text('m7.status.commandApplied'), `${label}: command status confirms applied`, status);
}

async function advanceM7Months(page: Page, months: number, expectedMonth: number, timeout = 300_000): Promise<void> {
  const expectedStatus = localizeM7Text('m7.status.advanceApplied', { months });
  await waitForM7Idle(page, timeout);
  await page.locator('[data-testid="m7-advance-months"]').selectOption(String(months));
  await page.locator('[data-testid="m7-advance"]').click();
  await page.waitForFunction(({ month, statusText }) => {
    const summary = document.querySelector('[data-testid="m7-world-summary"]')?.textContent ?? '';
    const status = document.querySelector('[data-testid="m7-status"]');
    const advance = document.querySelector('[data-testid="m7-advance"]');
    return summary.includes(`第 ${month} 月`)
      && (status?.textContent ?? '').trim() === statusText
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, { month: expectedMonth, statusText: expectedStatus }, { timeout });
  const tone = await page.locator('[data-testid="m7-status"]').first().getAttribute('data-tone');
  const status = await textOf(page, 'm7-status');
  const summary = await readM7Summary(page);
  recordCheck(tone !== 'bad', `advance to month ${expectedMonth}: advance was not rejected`, status);
  recordCheck(summary.month === expectedMonth, `advance reaches month ${expectedMonth}`,
    `month=${summary.month} revision=${summary.revision} status=${status}`);
}

async function readUi(page: Page): Promise<M7UiSnapshot> {
  return await page.evaluate((): M7UiSnapshot => {
    const clean = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();
    const textOfEl = (rootNode: ParentNode, testId: string): string =>
      clean(rootNode.querySelector(`[data-testid="${testId}"]`)?.textContent);
    const rowsOf = (testId: string): HTMLElement[] =>
      Array.from(document.querySelectorAll(`[data-testid="${testId}"]`)) as HTMLElement[];
    const summaryText = textOfEl(document, 'm7-world-summary');
    const summaryMatch = /第 (\d+) 月 · 修订版 (\d+)/.exec(summaryText);
    const buttonOf = (row: HTMLElement, testId: string): HTMLButtonElement | null =>
      row.querySelector(`button[data-testid="${testId}"]`) as HTMLButtonElement | null;
    const selectOf = (row: HTMLElement, testId: string): HTMLSelectElement | null =>
      row.querySelector(`select[data-testid="${testId}"]`) as HTMLSelectElement | null;

    const ruinRows = rowsOf('m7-ruin-row').map((row): M7RuinRowView => ({
      ruinId: row.dataset.ruinId ?? '',
      blueprintId: row.dataset.blueprintId ?? '',
      name: textOfEl(row, 'm7-ruin-name'),
      province: textOfEl(row, 'm7-ruin-province'),
      status: textOfEl(row, 'm7-ruin-status'),
      ward: textOfEl(row, 'm7-ruin-ward'),
      exploration: textOfEl(row, 'm7-ruin-exploration'),
      erosion: textOfEl(row, 'm7-ruin-erosion'),
      held: textOfEl(row, 'm7-ruin-held'),
      remaining: textOfEl(row, 'm7-ruin-remaining'),
      approach: selectOf(row, 'm7-ruin-approach')?.value ?? '',
      exploreDisabled: buttonOf(row, 'm7-ruin-explore')?.disabled ?? true,
      reason: textOfEl(row, 'm7-ruin-reason'),
    }));

    const artifactRows = rowsOf('m7-artifact-row').map((row): M7ArtifactRowView => ({
      artifactId: row.dataset.artifactId ?? '',
      blueprintId: row.dataset.blueprintId ?? '',
      name: textOfEl(row, 'm7-artifact-name'),
      status: textOfEl(row, 'm7-artifact-status'),
      holder: textOfEl(row, 'm7-artifact-holder'),
      band: textOfEl(row, 'm7-artifact-band'),
      capability: textOfEl(row, 'm7-artifact-capability'),
      provenance: Array.from(row.querySelectorAll('[data-testid="m7-provenance-entry"]'))
        .map((entry) => clean(entry.textContent)),
      recipient: selectOf(row, 'm7-artifact-recipient')?.value ?? '',
      giftDisabled: buttonOf(row, 'm7-artifact-gift')?.disabled ?? true,
      reason: textOfEl(row, 'm7-artifact-reason'),
    }));

    const creatureRows = rowsOf('m7-creature-row').map((row): M7CreatureRowView => ({
      creatureId: row.dataset.creatureId ?? '',
      speciesId: row.dataset.speciesId ?? '',
      name: textOfEl(row, 'm7-creature-name'),
      habitat: textOfEl(row, 'm7-creature-habitat'),
      might: textOfEl(row, 'm7-creature-might'),
      status: textOfEl(row, 'm7-creature-status'),
      goals: textOfEl(row, 'm7-creature-goals'),
      memory: textOfEl(row, 'm7-creature-memory'),
      obligations: textOfEl(row, 'm7-creature-obligations'),
      cooldown: textOfEl(row, 'm7-creature-cooldown'),
      approach: selectOf(row, 'm7-creature-approach')?.value ?? '',
      confrontDisabled: buttonOf(row, 'm7-creature-confront')?.disabled ?? true,
      reason: textOfEl(row, 'm7-creature-reason'),
    }));

    const pactRows = rowsOf('m7-pact-row').map((row): M7PactRowView => ({
      pactId: row.dataset.pactId ?? '',
      serial: textOfEl(row, 'm7-pact-serial'),
      title: textOfEl(row, 'm7-pact-title'),
      partner: textOfEl(row, 'm7-pact-partner'),
      settlement: textOfEl(row, 'm7-pact-settlement-info'),
      tithe: textOfEl(row, 'm7-pact-tithe'),
      breach: textOfEl(row, 'm7-pact-breach'),
      term: textOfEl(row, 'm7-pact-term'),
      trigger: textOfEl(row, 'm7-pact-trigger'),
      grant: textOfEl(row, 'm7-pact-grant'),
      breakDisabled: buttonOf(row, 'm7-pact-break')?.disabled ?? true,
      reason: textOfEl(row, 'm7-pact-break-reason'),
    }));

    const realmRows = rowsOf('m7-realm-row').map((row): M7RealmRowView => ({
      realmId: row.dataset.realmId ?? '',
      blueprintId: row.dataset.blueprintId ?? '',
      name: textOfEl(row, 'm7-realm-name'),
      gate: textOfEl(row, 'm7-realm-gate'),
      status: textOfEl(row, 'm7-realm-status'),
      visitor: textOfEl(row, 'm7-realm-visitor'),
      stay: textOfEl(row, 'm7-realm-stay'),
      trials: textOfEl(row, 'm7-realm-trials'),
      trapped: textOfEl(row, 'm7-realm-trapped'),
      hidden: textOfEl(row, 'm7-realm-hidden-relic'),
      enterDisabled: buttonOf(row, 'm7-realm-enter')?.disabled ?? true,
      enterReason: textOfEl(row, 'm7-realm-enter-reason'),
      leaveDisabled: buttonOf(row, 'm7-realm-leave')?.disabled ?? true,
      leaveReason: textOfEl(row, 'm7-realm-leave-reason'),
    }));

    const breakthroughRows = rowsOf('m7-breakthrough-row').map((row): M7BreakthroughRowView => ({
      breakthroughId: row.dataset.breakthroughId ?? '',
      characterId: row.dataset.characterId ?? '',
      title: textOfEl(row, 'm7-breakthrough-title'),
      status: textOfEl(row, 'm7-breakthrough-status'),
      achieved: textOfEl(row, 'm7-breakthrough-achieved'),
      wear: textOfEl(row, 'm7-breakthrough-wear'),
      effective: textOfEl(row, 'm7-breakthrough-effective'),
      ended: textOfEl(row, 'm7-breakthrough-ended'),
    }));

    const historyRows = rowsOf('m7-history-row').map((row): M7HistoryRowView => ({
      sequence: Number(row.dataset.sequence ?? '0'),
      month: clean(row.children[1]?.textContent),
      type: row.dataset.type ?? '',
      text: textOfEl(row, 'm7-history-event'),
    }));

    return {
      month: summaryMatch === null ? -1 : Number(summaryMatch[1]),
      revision: summaryMatch === null ? -1 : Number(summaryMatch[2]),
      summaryText,
      controlledText: textOfEl(document, 'm7-world-controlled'),
      statusText: textOfEl(document, 'm7-status'),
      statusTone: document.querySelector('[data-testid="m7-status"]')?.getAttribute('data-tone') ?? '',
      ruinRows,
      artifactRows,
      creatureRows,
      pactRows,
      realmRows,
      breakthroughRows,
      escalationRows: rowsOf('m7-escalation-row').map((row) => clean(row.textContent)),
      capHint: textOfEl(document, 'm7-escalation-cap-hint'),
      rules: textOfEl(document, 'm7-breakthrough-rules'),
      characterName: textOfEl(document, 'm7-character-name'),
      characterArtifacts: textOfEl(document, 'm7-character-artifacts'),
      characterAwakened: textOfEl(document, 'm7-character-awakened'),
      characterRealm: textOfEl(document, 'm7-character-realm'),
      characterPact: textOfEl(document, 'm7-character-pact'),
      historyRows,
      pactsEmpty: textOfEl(document, 'm7-pacts-empty'),
      breakthroughsEmpty: textOfEl(document, 'm7-breakthroughs-empty'),
      pactKindValue: (document.querySelector('[data-testid="m7-pact-kind"]') as HTMLSelectElement | null)?.value ?? '',
      pactPatronValue: (document.querySelector('[data-testid="m7-pact-patron"]') as HTMLSelectElement | null)?.value ?? '',
      pactSettlementValue: (document.querySelector('[data-testid="m7-pact-settlement"]') as HTMLSelectElement | null)?.value ?? '',
      advanceMonthsValue: (document.querySelector('[data-testid="m7-advance-months"]') as HTMLSelectElement | null)?.value ?? '',
    };
  });
}

function assertNoRawIds(
  ui: Omit<M7UiSnapshot, 'statusText' | 'statusTone'> & { readonly statusText?: string },
  label: string,
): void {
  const texts = [
    ui.summaryText,
    ui.controlledText,
    ui.statusText ?? '',
    ...ui.ruinRows.flatMap((row) => [row.name, row.province, row.status, row.ward, row.exploration, row.erosion, row.held, row.remaining, row.reason]),
    ...ui.artifactRows.flatMap((row) => [row.name, row.status, row.holder, row.band, row.capability, ...row.provenance, row.reason]),
    ...ui.creatureRows.flatMap((row) => [row.name, row.habitat, row.might, row.status, row.goals, row.memory, row.obligations, row.cooldown, row.reason]),
    ...ui.pactRows.flatMap((row) => [row.serial, row.title, row.partner, row.settlement, row.tithe, row.breach, row.term, row.trigger, row.grant, row.reason]),
    ...ui.realmRows.flatMap((row) => [row.name, row.gate, row.status, row.visitor, row.stay, row.trials, row.trapped, row.hidden, row.enterReason, row.leaveReason]),
    ...ui.breakthroughRows.flatMap((row) => [row.title, row.status, row.achieved, row.wear, row.effective, row.ended]),
    ...ui.escalationRows,
    ui.capHint,
    ui.rules,
    ui.characterName,
    ui.characterArtifacts,
    ui.characterAwakened,
    ui.characterRealm,
    ui.characterPact,
    ui.pactsEmpty,
    ui.breakthroughsEmpty,
    ...ui.historyRows.map((row) => row.text),
  ];
  const joined = texts.join(' | ');
  recordCheck(
    !/shinobi-m7:|\b(?:ruin|artifact|creature|realm|pact)_[0-9a-f]{6,}\b|\bbreakthrough_\d+\b|\bm7\.[a-zA-Z]/u.test(joined),
    `${label}: no raw M7 IDs or localization keys leak into the visible UI`,
  );
  recordCheck(!/\b(?:undefined|null)\b/u.test(joined), `${label}: no undefined/null placeholders in the visible UI`);
}

function assertHistory(ui: M7UiSnapshot, type: string, parts: readonly string[], label: string): void {
  const typeLabel = localizeM7EventType(type);
  const row = ui.historyRows.find((entry) => entry.type === type && parts.every((part) => entry.text.includes(part)));
  recordCheck(
    row !== undefined && row.text.includes(typeLabel),
    `${label}: history shows localized ${type}`,
    row === undefined ? `no matching row among ${ui.historyRows.length} rows` : row.text,
  );
}

function noteBreakthroughDetection(ui: M7UiSnapshot, month: number): void {
  if (ui.breakthroughRows.length === 0 || report.observed.breakthroughFirstMonth !== undefined) return;
  report.observed.breakthroughFirstMonth = month;
  const first = ui.breakthroughRows[0]!;
  const achievedMatch = /^觉醒月份：第 (\d+) 月$/.exec(first.achieved);
  const achievedMonth = achievedMatch === null ? null : Number(achievedMatch[1]);
  report.observed.breakthroughAchievedMonth = achievedMonth;
  // The history table renders only the newest 200 events; assert the localized
  // breakthrough_achieved row whenever the achievement is still inside that window.
  if (achievedMonth !== null && month - achievedMonth <= 1) {
    const row = ui.historyRows.find((entry) => entry.type === 'breakthrough_achieved'
      && entry.month === String(achievedMonth));
    recordCheck(row !== undefined && row.text.includes(localizeM7EventType('breakthrough_achieved'))
      && row.text.includes('达成突破') && row.text.includes(`第 ${achievedMonth} 月`),
    'first awakened month history shows the localized breakthrough_achieved event for that month',
    row?.text);
  }
}

function viewSnapshot(
  ui: M7UiSnapshot,
): Omit<M7UiSnapshot, 'statusText' | 'statusTone'> {
  return {
    month: ui.month,
    revision: ui.revision,
    summaryText: ui.summaryText,
    controlledText: ui.controlledText,
    ruinRows: ui.ruinRows,
    artifactRows: ui.artifactRows,
    creatureRows: ui.creatureRows,
    pactRows: ui.pactRows,
    realmRows: ui.realmRows,
    breakthroughRows: ui.breakthroughRows,
    escalationRows: ui.escalationRows,
    capHint: ui.capHint,
    rules: ui.rules,
    characterName: ui.characterName,
    characterArtifacts: ui.characterArtifacts,
    characterAwakened: ui.characterAwakened,
    characterRealm: ui.characterRealm,
    characterPact: ui.characterPact,
    historyRows: ui.historyRows,
    pactsEmpty: ui.pactsEmpty,
    breakthroughsEmpty: ui.breakthroughsEmpty,
    // Form-draft selects reset to their defaults when the view remounts after a
    // reload, so they are excluded from the persisted-view comparison.
    pactKindValue: '',
    pactPatronValue: '',
    pactSettlementValue: '',
    advanceMonthsValue: '',
  };
}

function escalationSuffix(params: {
  readonly total: number;
  readonly cap: number;
  readonly awakened: number;
  readonly artifact: number;
  readonly pact: number;
}): string {
  return localizeM7Text('m7.breakthroughs.escalationRow', { name: '', ...params });
}

async function readExportOutput(page: Page): Promise<string> {
  return await page.locator('[data-testid="m7-export-output"]').first().textContent() ?? '';
}

async function exportM7World(
  page: Page,
): Promise<{ readonly outputText: string; readonly downloadText: string; readonly archive: M7ArchiveLite }> {
  await waitForM7Idle(page);
  const downloadPromise = page.waitForEvent('download', { timeout: 240_000 });
  await page.locator('[data-testid="m7-export"]').click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  assertCondition(downloadPath !== null, 'M7 export produced no download file');
  const downloadText = await readFile(downloadPath, 'utf8');
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m7-status"]');
    const advance = document.querySelector('[data-testid="m7-advance"]');
    return (status?.textContent ?? '').includes('已导出 M7 世界存档')
      && status?.getAttribute('data-tone') === 'good'
      && advance instanceof HTMLButtonElement && !advance.disabled;
  }, undefined, { timeout: 240_000 });
  const outputText = await readExportOutput(page);
  recordCheck(outputText.length > 0, 'export output text is written to the m7-export-output DOM outlet');
  recordCheck(downloadText === outputText, 'downloaded archive equals the exported DOM text',
    `${downloadText.length} vs ${outputText.length}`);
  const archive = JSON.parse(outputText) as M7ArchiveLite;
  recordCheck(typeof archive.checksum === 'string' && archive.checksum.startsWith('sha256:'),
    'exported archive carries a sha256 checksum', String(archive.checksum));
  return { outputText, downloadText, archive };
}

async function breakActorPacts(page: Page): Promise<void> {
  for (let guard = 0; guard < 4; guard += 1) {
    const ui = await readUi(page);
    const breakable = ui.pactRows.filter((row) => !row.breakDisabled);
    if (breakable.length === 0) return;
    const pactId = breakable[0]!.pactId;
    await runM7Command(
      page,
      () => page.locator(`[data-testid="m7-pact-break"][data-pact-id="${pactId}"]`).click(),
      `break_pact(${pactId})`,
    );
  }
  throw new Error('too many active controlled-actor pacts to break before offering a pact');
}

async function offerSpiritCovenant(page: Page, ruinId: string, controlledName: string): Promise<string> {
  await breakActorPacts(page);
  await waitForM7Idle(page);
  const before = await readUi(page);
  const previousPactIds = new Set(before.pactRows.map((row) => row.pactId));
  await page.locator('[data-testid="m7-pact-kind"]').selectOption('spirit_covenant');
  await page.locator('[data-testid="m7-pact-patron"]').selectOption(ruinId);
  await page.locator('[data-testid="m7-pact-settlement"]').selectOption(S1_SETTLEMENT_ID);
  const ready = await readUi(page);
  recordCheck(ready.pactKindValue === 'spirit_covenant', 'pact kind select holds spirit_covenant', ready.pactKindValue);
  recordCheck(ready.pactPatronValue === ruinId, 'pact patron select holds the opened ruin', ready.pactPatronValue);
  recordCheck(ready.pactSettlementValue === S1_SETTLEMENT_ID,
    'pact settlement select holds settlement-s1 for the debit-authorised actor', ready.pactSettlementValue);
  const offerButton = page.locator('[data-testid="m7-pact-offer"]').first();
  recordCheck(await offerButton.isEnabled(), 'pact offer is enabled for the opened ruin patron',
    await textOf(page, 'm7-pact-offer-reason'));
  await runM7Command(page, () => offerButton.click(), 'offer_pact(spirit_covenant)');
  const after = await readUi(page);
  const created = after.pactRows.filter((row) => !previousPactIds.has(row.pactId));
  recordCheck(created.length === 1, 'offering spirit_covenant adds exactly one new active pact row',
    `created=${created.map((row) => row.pactId).join(',')}`);
  const row = created[0]!;
  recordCheck(row.serial === localizeM7PactSerialName(row.pactId), 'pact row shows the localized serial name', row.serial);
  recordCheck(row.title === localizeM7Text('m7.pacts.title', {
    kind: localizeM7PactKindName('spirit_covenant'),
    patron: localizeM7RuinName(CAIRN_RUIN_BLUEPRINT),
  }), 'pact row title names spirit_covenant and the cairn patron', row.title);
  recordCheck(row.partner === localizeM7Text('m7.pacts.partner', { name: controlledName }),
    'pact row names the controlled actor as partner', row.partner);
  recordCheck(row.settlement === localizeM7Text('m7.pacts.settlement', { settlement: localizeM6SettlementId(S1_SETTLEMENT_ID) }),
    'pact row names the tithe settlement in zh-CN', row.settlement);
  recordCheck(row.tithe === localizeM7Text('m7.pacts.tithe', {
    resource: localizeM7TitheResource('materials'),
    amount: 2,
  }), 'pact row shows the materials 2 monthly tithe', row.tithe);
  recordCheck(row.breach === localizeM7Text('m7.pacts.breach', { count: 0, limit: M7_PACT_BREACH_LIMIT }),
    'pact row starts at breach 0/3', row.breach);
  recordCheck(row.trigger === localizeM7Text('m7.pacts.trigger', { trigger: localizeM7Trigger('player') }),
    'pact row shows the player trigger', row.trigger);
  recordCheck(row.grant === localizeM7Text('m7.pacts.grant', { bp: M7_PACT_GRANT_BP }),
    'pact row shows the 400 BP grant while unbreached', row.grant);
  recordCheck(!row.breakDisabled, 'break pact is enabled for the pact partner');
  return row.pactId;
}

function assertPactTerm(row: M7PactRowView, startedMonth: number, termMonths: number): void {
  recordCheck(row.term === localizeM7Text('m7.pacts.term', {
    started: startedMonth,
    expires: startedMonth + termMonths,
    months: termMonths,
  }), `pact row shows the ${termMonths}-month term from month ${startedMonth}`, row.term);
}

function findRuin(ui: M7UiSnapshot, blueprintId: string): M7RuinRowView {
  const row = ui.ruinRows.find((entry) => entry.blueprintId === blueprintId);
  assertCondition(row !== undefined, `ruin row for ${blueprintId} is missing`);
  return row;
}

function findArtifact(ui: M7UiSnapshot, blueprintId: string): M7ArtifactRowView {
  const row = ui.artifactRows.find((entry) => entry.blueprintId === blueprintId);
  assertCondition(row !== undefined, `artifact row for ${blueprintId} is missing`);
  return row;
}

function findCreature(ui: M7UiSnapshot, speciesId: string): M7CreatureRowView {
  const row = ui.creatureRows.find((entry) => entry.speciesId === speciesId);
  assertCondition(row !== undefined, `creature row for ${speciesId} is missing`);
  return row;
}

function findRealm(ui: M7UiSnapshot, blueprintId: string): M7RealmRowView {
  const row = ui.realmRows.find((entry) => entry.blueprintId === blueprintId);
  assertCondition(row !== undefined, `realm row for ${blueprintId} is missing`);
  return row;
}

function payloadOf(event: M7ArchiveEventLite | undefined): Record<string, unknown> {
  return (event?.payload ?? {}) as Record<string, unknown>;
}

function eventsOfType(events: readonly M7ArchiveEventLite[], type: string): readonly M7ArchiveEventLite[] {
  return events.filter((event) => event.type === type);
}

async function main(args: M7SmokeArgs): Promise<void> {
  const date = formatLocalDate();
  const artifactDirectory = join(root, 'artifacts', m7ArtifactDirName(date));
  await mkdir(artifactDirectory, { recursive: true });
  const port = args.port ?? Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `${baseUrl}:${port}/legacy.html`;
  const server = spawn(process.execPath, [
    resolveViteBin(root), 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  const errors: string[] = [];

  try {
    await waitForPreview(url);
    const browserPath = findBrowser();
    assertCondition(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    const headless = process.env.M7_HEADLESS !== '0';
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
    // tsx compiles .mts with esbuild keepNames, which rewrites named inner helpers
    // (e.g. readUi's DOM helpers) into __name(...) calls inside serialized
    // page.evaluate callbacks. Provide that helper in the page world before any
    // navigation so Playwright's serialized callbacks resolve it (also on reload).
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    attachErrorCollection(page, 'm7', errors);
    await page.goto(url, { waitUntil: 'load' });
    report.ua = await page.evaluate(() => navigator.userAgent);
    console.log('M7 smoke engine:', report.engine);
    console.log('M7 smoke UA:', report.ua);
    console.log(`M7 smoke stagedImportUsed=${String(report.stagedImportUsed)}`);

    /* ------------------------------------------------------------------- */
    /* Entry: M7 controls on the default diagnostics page                  */
    /* ------------------------------------------------------------------- */
    await page.locator('[data-testid="m7-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    const entryTitle = await page.title();
    recordCheck(entryTitle === M7_PRODUCT_TITLE,
      'document.title is the stable product name on entry', entryTitle);
    recordCheck(await page.locator('[data-testid="m7-seed"]').inputValue() === M7_SMOKE_SEED,
      `M7 entry seed defaults to ${M7_SMOKE_SEED}`);
    const entryHeading = await page.locator('[data-testid="m7-entry"] h2').textContent() ?? '';
    recordCheck(entryHeading.trim() === localizeM7Text('m7.entry.heading'),
      'M7 entry heading is localized in zh-CN', entryHeading);
    await assertControlsWithinViewport(page, ENTRY_KEY_CONTROLS, 'm7 entry desktop');
    await assertKeyboardFocusVisible(page, 'm7-seed', 'm7 entry desktop');
    await assertKeyboardFocusVisible(page, 'm7-create', 'm7 entry desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(page, 'm7 entry mobile 390x844');
    await assertControlsWithinViewport(page, ENTRY_KEY_CONTROLS, 'm7 entry mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);

    await page.locator('[data-testid="m7-create"]').click();
    await page.locator('[data-testid="m7-view"]').waitFor({ state: 'visible', timeout: 300_000 });
    await waitForM7Ready(page);
    const viewTitle = await page.title();
    recordCheck(viewTitle === M7_PRODUCT_TITLE,
      'document.title stays the stable product name inside the M7 view', viewTitle);
    const worldId = await page.evaluate(() => window.localStorage.getItem('shinobi:m7-world') ?? '');
    recordCheck(/^world_[a-f0-9]+$/.test(worldId),
      'fresh M7 world id is exposed through the entry last-world storage key', worldId);
    report.worldId = worldId;
    const worldHeading = await page.locator('[data-testid="m7-view"] h1').textContent() ?? '';
    recordCheck(worldHeading.trim() === localizeM7Text('m7.title'),
      'supernatural tab heading is localized in zh-CN', worldHeading);

    /* Step 01: fresh supernatural tab (month 0) */
    const fresh = await readUi(page);
    const initialSummary = await readM7Summary(page);
    recordCheck(initialSummary.month === 0 && initialSummary.revision === 0,
      'fresh M7 world starts at month 0 revision 0', initialSummary.text);
    report.month = initialSummary.month;
    report.revision = initialSummary.revision;
    recordCheck(fresh.controlledText === localizeM7Text('m7.world.controlled', { name: fresh.characterName }),
      'world header names the controlled actor in zh-CN', fresh.controlledText);
    recordCheck(fresh.characterName.length > 0 && fresh.characterName !== localizeM7Text('m7.character.unknown'),
      'controlled character inspector names the actor', fresh.characterName);
    const controlledName = fresh.characterName;
    const headingChecks = await page.evaluate((expected) => expected.map(([testId, heading]) => {
      const section = document.querySelector(`[data-testid="${testId}"]`);
      return { testId, heading, actual: (section?.querySelector('h2')?.textContent ?? '').trim() };
    }), SECTION_HEADINGS.map(([testId, key]) => [testId, localizeM7Text(key)]) as [string, string][]);
    for (const entry of headingChecks) {
      recordCheck(entry.actual === entry.heading,
        `M7 section ${entry.testId} is titled ${entry.heading}`, entry.actual);
    }
    recordCheck(await page.locator('[data-testid="m7-world"] [data-testid="m7-world-summary"]').count() === 1,
      'world/advance section hosts the world summary');
    recordCheck(fresh.advanceMonthsValue === '1', 'advance months select defaults to 1', fresh.advanceMonthsValue);
    const advanceOptions = await page.locator('[data-testid="m7-advance-months"] option').evaluateAll((options) =>
      options.map((option) => ({ value: (option as HTMLOptionElement).value, label: (option.textContent ?? '').trim() })));
    recordCheck(advanceOptions.length === 3
      && advanceOptions.map((option) => option.value).join(',') === '1,12,60'
      && advanceOptions.every((option) => option.label === localizeM7Text('m7.advance.monthsOption', { months: Number(option.value) })),
    'advance months options are 1/12/60 with zh-CN labels', JSON.stringify(advanceOptions));
    recordCheck(!(await page.locator('[data-testid="m7-advance"]').isDisabled()),
      'advance is enabled on the fresh M7 world');
    recordCheck(await page.locator('[data-testid="m7-cancel-advance"]').isDisabled(),
      'cancel advance is disabled when no advance is running');
    recordCheck((await textOf(page, 'm7-cancel-advance-reason')) === localizeM7Text('m7.reason.cancelNotRunning'),
      'disabled cancel advance explains no advance is running', await textOf(page, 'm7-cancel-advance-reason'));

    recordCheck(fresh.ruinRows.length === M7_RUIN_COUNT, `fresh world lists ${M7_RUIN_COUNT} ruins`,
      String(fresh.ruinRows.length));
    const freshCairn = findRuin(fresh, CAIRN_RUIN_BLUEPRINT);
    recordCheck(freshCairn.name === localizeM7RuinName(CAIRN_RUIN_BLUEPRINT),
      'cairn ruin row shows its zh-CN name', freshCairn.name);
    recordCheck(freshCairn.province === localizeM7Text('m7.ruins.province', {
      province: localizeM6ProvinceId(HIDDEN_LEAF_PROVINCE_ID),
    }), 'cairn ruin row names its province in zh-CN', freshCairn.province);
    recordCheck(freshCairn.status === localizeM7Text('m7.ruins.status', { status: localizeM7RuinStatus('sealed') }),
      'fresh ruin status is 未被发现', freshCairn.status);
    recordCheck(freshCairn.ward === localizeM7Text('m7.ruins.ward', { value: localizeM7Text('m7.ruins.wardIntact') }),
      'fresh ruin ward is 完好', freshCairn.ward);
    recordCheck(freshCairn.exploration === localizeM7Text('m7.ruins.exploration', { used: 0, max: M7_RUIN_MAX_EXPLORATIONS }),
      'fresh ruin exploration reads 0/6', freshCairn.exploration);
    recordCheck(freshCairn.erosion === localizeM7Text('m7.ruins.erosion', { months: 0, collapse: M7_RUIN_EROSION_MONTHS }),
      'fresh ruin erosion reads 0/120', freshCairn.erosion);
    recordCheck(freshCairn.held === localizeM7Text('m7.ruins.heldArtifact', { artifact: localizeM7ArtifactName(FOUNDER_SEAL_BLUEPRINT) }),
      'fresh cairn holds the founder seal', freshCairn.held);
    recordCheck(freshCairn.remaining === localizeM7Text('m7.ruins.remainingRelic', { artifact: localizeM7ArtifactName(BLADE_BLUEPRINT) }),
      'fresh cairn still has the blade relic to drop', freshCairn.remaining);
    recordCheck(!freshCairn.exploreDisabled, 'cairn exploration is enabled for the actor standing in its province',
      freshCairn.reason);
    const otherRuins = fresh.ruinRows.filter((row) => row.ruinId !== freshCairn.ruinId);
    recordCheck(otherRuins.length === M7_RUIN_COUNT - 1
      && otherRuins.every((row) => row.exploreDisabled && row.reason === localizeM7Text('m7.reason.notAtRuinProvince')),
    'other ruins are disabled with the zh-CN not-at-ruin-province reason',
    JSON.stringify(otherRuins.map((row) => `${row.blueprintId}:${row.reason}`)));
    report.observed.ruinId = freshCairn.ruinId;
    report.observed.controlledName = controlledName;

    recordCheck(fresh.artifactRows.length === M7_INITIAL_ARTIFACT_COUNT,
      `fresh world lists ${M7_INITIAL_ARTIFACT_COUNT} initial artifacts`, String(fresh.artifactRows.length));
    const freshFounderSeal = findArtifact(fresh, FOUNDER_SEAL_BLUEPRINT);
    recordCheck(freshFounderSeal.holder === localizeM7Text('m7.artifacts.holder', { holder: localizeM7RuinName(CAIRN_RUIN_BLUEPRINT) }),
      'fresh founder seal is held by the cairn ruin', freshFounderSeal.holder);
    recordCheck(freshFounderSeal.provenance.length === 1
      && freshFounderSeal.provenance[0] === localizeM7Text('m7.artifacts.provenanceEntry', {
        month: 0,
        kind: localizeM7ProvenanceKind('recorded'),
        from: localizeM7RefKind('none'),
        to: localizeM7RuinName(CAIRN_RUIN_BLUEPRINT),
      }), 'fresh artifact provenance starts with the recorded ruin entry', JSON.stringify(freshFounderSeal.provenance));
    recordCheck(fresh.artifactRows.every((row) => row.provenance.length >= 1 && !row.giftDisabled === (row.holder === localizeM7Text('m7.artifacts.holder', { holder: controlledName }))),
      'every fresh artifact lists provenance and gift availability matches actor holding',
      JSON.stringify(fresh.artifactRows.map((row) => `${row.name}:${row.giftDisabled}`)));

    recordCheck(fresh.creatureRows.length === M7_INITIAL_CREATURES,
      `fresh world lists ${M7_INITIAL_CREATURES} creatures`, String(fresh.creatureRows.length));
    const freshAshFox = findCreature(fresh, ASH_FOX_SPECIES);
    recordCheck(freshAshFox.name === localizeM7CreatureName(ASH_FOX_SPECIES), 'ash fox row shows its zh-CN name', freshAshFox.name);
    recordCheck(freshAshFox.habitat === localizeM7Text('m7.creatures.habitat', {
      province: localizeM6ProvinceId(HIDDEN_LEAF_PROVINCE_ID),
    }), 'ash fox habitat is hidden-leaf in zh-CN', freshAshFox.habitat);
    recordCheck(freshAshFox.might === localizeM7Text('m7.creatures.might', { might: ASH_FOX_MIGHT_BP }),
      'ash fox row shows its might BP', freshAshFox.might);
    recordCheck(freshAshFox.status === localizeM7Text('m7.creatures.status', { status: localizeM7CreatureStatus('active') }),
      'fresh creature status is 活跃', freshAshFox.status);
    recordCheck(freshAshFox.goals === localizeM7Text('m7.creatures.goals', { goals: localizeM7Text('m7.creatures.goalsNone') }),
      'fresh creature goals start empty', freshAshFox.goals);
    recordCheck(freshAshFox.memory === localizeM7Text('m7.creatures.memory', { memory: localizeM7Text('m7.creatures.memoryNone') }),
      'fresh creature memory starts empty', freshAshFox.memory);
    recordCheck(freshAshFox.obligations === localizeM7Text('m7.creatures.obligations', { obligations: localizeM7Text('m7.creatures.obligationsNone') }),
      'fresh creature obligations start empty', freshAshFox.obligations);
    recordCheck(!freshAshFox.confrontDisabled, 'ash fox confrontation is enabled in the shared province',
      freshAshFox.reason);
    const otherCreatures = fresh.creatureRows.filter((row) => row.creatureId !== freshAshFox.creatureId);
    recordCheck(otherCreatures.length === M7_INITIAL_CREATURES - 1
      && otherCreatures.every((row) => row.confrontDisabled && row.reason === localizeM7Text('m7.reason.notAtCreatureProvince')),
    'other creatures are disabled with the zh-CN not-at-creature-province reason',
    JSON.stringify(otherCreatures.map((row) => `${row.speciesId}:${row.reason}`)));
    report.observed.creatureId = freshAshFox.creatureId;

    recordCheck(fresh.pactRows.length === 0 && fresh.pactsEmpty === localizeM7Text('m7.pacts.empty'),
      'fresh world has no active pacts', fresh.pactsEmpty);
    const kindOptions = await page.locator('[data-testid="m7-pact-kind"] option').evaluateAll((options) =>
      options.map((option) => ({ value: (option as HTMLOptionElement).value, label: (option.textContent ?? '').trim() })));
    recordCheck(kindOptions.length === M7_PACT_KINDS.length
      && kindOptions.every((option, index) => option.value === M7_PACT_KINDS[index]
        && option.label === localizeM7PactKindName(option.value)),
    'pact kind selector offers the four pact kinds in zh-CN', JSON.stringify(kindOptions));
    recordCheck(await page.locator('[data-testid="m7-pact-offer"]').isDisabled(),
      'pact offer is disabled before any patron is available');
    recordCheck((await textOf(page, 'm7-pact-offer-reason')) === localizeM7Text('m7.reason.patronUnavailable'),
      'disabled pact offer explains the patron is unavailable', await textOf(page, 'm7-pact-offer-reason'));
    recordCheck(fresh.pactSettlementValue === S1_SETTLEMENT_ID,
      'pact settlement default is settlement-s1 where the actor holds spend authority', fresh.pactSettlementValue);

    recordCheck(fresh.realmRows.length === M7_REALM_COUNT, `fresh world lists ${M7_REALM_COUNT} realms`,
      String(fresh.realmRows.length));
    const freshEmberWard = findRealm(fresh, EMBER_WARD_BLUEPRINT);
    recordCheck(freshEmberWard.name === localizeM7RealmName(EMBER_WARD_BLUEPRINT),
      'ember ward row shows its zh-CN name', freshEmberWard.name);
    recordCheck(freshEmberWard.gate === localizeM7Text('m7.realms.gate', { ruin: localizeM7RuinName(CAIRN_RUIN_BLUEPRINT) }),
      'ember ward gate names the cairn ruin', freshEmberWard.gate);
    recordCheck(freshEmberWard.status === localizeM7Text('m7.realms.status', { status: localizeM7RealmStatus('sealed') }),
      'fresh realm status is 封闭', freshEmberWard.status);
    recordCheck(freshEmberWard.visitor === localizeM7Text('m7.realms.visitor', { visitor: localizeM7Text('m7.text.none') }),
      'fresh realm has no visitor', freshEmberWard.visitor);
    recordCheck(freshEmberWard.stay === localizeM7Text('m7.realms.stay', { months: 0, max: M7_REALM_MAX_STAY_MONTHS }),
      'fresh realm stay counter reads 0/12', freshEmberWard.stay);
    recordCheck(freshEmberWard.trials === localizeM7Text('m7.realms.trials', {
      passes: 0,
      required: M7_REALM_TRIALS_TO_BLESSING,
      fails: 0,
      maxFails: M7_REALM_MAX_FAILS,
    }), 'fresh realm trial counters start at 0/3 and 0/3 fails', freshEmberWard.trials);
    recordCheck(freshEmberWard.hidden === localizeM7Text('m7.realms.hiddenRelic', {
      value: localizeM7Text('m7.realms.hiddenRelicAvailable', { artifact: localizeM7ArtifactName(EMBER_CORE_BLUEPRINT) }),
    }), 'fresh ember ward advertises its hidden relic', freshEmberWard.hidden);
    recordCheck(freshEmberWard.enterDisabled && freshEmberWard.enterReason === localizeM7Text('m7.reason.realmSealed'),
      'sealed realm entry is disabled with the zh-CN realm-sealed reason', freshEmberWard.enterReason);
    recordCheck(freshEmberWard.leaveDisabled && freshEmberWard.leaveReason === localizeM7Text('m7.reason.notRealmVisitor'),
      'leaving without being the visitor is disabled with the zh-CN not-visitor reason', freshEmberWard.leaveReason);
    report.observed.realmId = freshEmberWard.realmId;

    recordCheck(fresh.breakthroughRows.length === 0 && fresh.breakthroughsEmpty === localizeM7Text('m7.breakthroughs.empty'),
      'fresh world has no awakened records', fresh.breakthroughsEmpty);
    recordCheck(fresh.escalationRows.length === 1
      && fresh.escalationRows[0]!.endsWith(escalationSuffix({
        total: 0,
        cap: M7_NON_AWAKENED_CAP_BP,
        awakened: 0,
        artifact: 0,
        pact: 0,
      })),
    'fresh escalation row shows the controlled actor at 0/2200 BP',
    JSON.stringify(fresh.escalationRows));
    recordCheck(fresh.capHint === localizeM7Text('m7.breakthroughs.escalationCapHint', {
      awakenedCap: M7_ESCALATION_CAP_BP,
      nonAwakenedCap: M7_NON_AWAKENED_CAP_BP,
    }), 'escalation cap hint states 2800 awakened / 2200 others', fresh.capHint);
    recordCheck(fresh.rules === localizeM7Text('m7.breakthroughs.rules', {
      maxBeings: M7_MAX_AWAKENED_BEINGS,
      decay: M7_AWAKENED_DECAY_START_MONTHS,
      end: M7_AWAKENED_END_MONTHS,
    }), 'breakthrough rules line matches the frozen constants', fresh.rules);
    recordCheck(fresh.characterArtifacts === localizeM7Text('m7.character.artifacts', { value: localizeM7Text('m7.text.none') })
      && fresh.characterAwakened === localizeM7Text('m7.character.awakened', { value: localizeM7Text('m7.text.no') })
      && fresh.characterRealm === localizeM7Text('m7.character.realmVisitor', { value: localizeM7Text('m7.text.no') })
      && fresh.characterPact === localizeM7Text('m7.character.pactPartner', { value: localizeM7Text('m7.text.no') }),
    'fresh character inspector reports no artifacts, awakening, realm or pact');
    const importFile = page.locator('[data-testid="m7-import-file"]');
    recordCheck(await importFile.count() === 1 && await importFile.getAttribute('type') === 'file'
      && (await importFile.getAttribute('accept') ?? '').includes('json')
      && (await importFile.getAttribute('class') ?? '').includes('visually-hidden')
      && (await importFile.getAttribute('aria-label') ?? '') === localizeM7Text('m7.world.importFileLabel'),
    'hidden import file control is present, JSON-typed and zh-CN labelled (never used)');
    await assertDisabledReasonsZh(page, 'fresh supernatural');
    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm7-advance', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm7-ruin-approach', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm7-character-select', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm7-save', 'fresh desktop');
    await assertKeyboardFocusVisible(page, 'm7-history-scroll', 'fresh desktop');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'fresh mobile');
    await assertKeyboardFocusVisible(page, 'm7-advance', 'fresh mobile');
    await assertKeyboardFocusVisible(page, 'm7-save', 'fresh mobile');
    await assertKeyboardFocusVisible(page, 'm7-history-scroll', 'fresh mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    assertNoRawIds(fresh, 'fresh supernatural');
    await captureStep(page, artifactDirectory, date, worldId, 1, 'fresh-supernatural', {
      testId: 'm7-world',
      block: 'start',
      offsetY: -24,
    });

    /* Step 02: one guarded month so the ash fox guards the cairn */
    await advanceM7Months(page, 1, 1);
    const guardedUi = await readUi(page);
    const guardedFox = findCreature(guardedUi, ASH_FOX_SPECIES);
    const guardGoalText = `${localizeM7Text('m7.creatures.goalEntry', {
      kind: localizeM7GoalKind('guard'),
      target: localizeM7Text('m7.creatures.goalTargetRuin', { ruin: localizeM7RuinName(CAIRN_RUIN_BLUEPRINT) }),
    })} ${localizeM7Text('m7.creatures.goalExpires', { month: 4 })}`;
    recordCheck(guardedFox.goals === localizeM7Text('m7.creatures.goals', { goals: guardGoalText }),
      'month 1 ash fox guards the cairn ruin with a visible zh-CN goal', guardedFox.goals);
    const guardedCairn = findRuin(guardedUi, CAIRN_RUIN_BLUEPRINT);
    recordCheck(!guardedCairn.exploreDisabled, 'cairn exploration stays enabled at month 1');
    assertNoRawIds(guardedUi, 'month 1');
    await captureStep(page, artifactDirectory, date, worldId, 2, 'advance-guard-month', {
      testId: 'm7-world',
      block: 'start',
      offsetY: -24,
    });

    /* Step 03: six cautious explorations end with the ward break */
    const ruinId = guardedCairn.ruinId;
    await waitForM7Idle(page);
    await page.locator(`[data-testid="m7-ruin-approach"][data-ruin-id="${ruinId}"]`).selectOption('cautious');
    const explorationRolls: number[] = [];
    for (let index = 0; index < M7_RUIN_MAX_EXPLORATIONS; index += 1) {
      const expectedOutcome = EXPLORATION_OUTCOMES[index]!;
      const explorationNumber = index + 1;
      await runM7Command(
        page,
        () => page.locator(`[data-testid="m7-ruin-explore"][data-ruin-id="${ruinId}"]`).click(),
        `explore_ruin#${explorationNumber}`,
      );
      const ui = await readUi(page);
      const ruinRow = findRuin(ui, CAIRN_RUIN_BLUEPRINT);
      recordCheck(ruinRow.exploration === localizeM7Text('m7.ruins.exploration', {
        used: explorationNumber,
        max: M7_RUIN_MAX_EXPLORATIONS,
      }), `exploration ${explorationNumber} increments the ruin exploration counter`, ruinRow.exploration);
      const outcomeLabel = localizeM7RuinOutcome(expectedOutcome);
      const exploreText = ui.historyRows.find((row) => row.type === 'ruin_explored'
        && row.text.includes(controlledName)
        && row.text.includes(localizeM7Approach('cautious'))
        && row.text.includes(localizeM7RuinName(CAIRN_RUIN_BLUEPRINT))
        && row.text.includes(outcomeLabel));
      recordCheck(exploreText !== undefined && exploreText.text.includes(localizeM7EventType('ruin_explored')),
        `exploration ${explorationNumber} history records the ${outcomeLabel} outcome in zh-CN`,
        JSON.stringify(ui.historyRows.slice(0, 8).map((row) => row.text)));
      const rollMatch = exploreText === undefined ? null : /掷点 (\d+)/.exec(exploreText.text);
      recordCheck(rollMatch !== null, `exploration ${explorationNumber} history includes the roll BP`,
        exploreText?.text);
      if (rollMatch !== null) explorationRolls.push(Number(rollMatch[1]));
      if (explorationNumber === 1) {
        recordCheck(exploreText!.text.includes('生命 750'),
          'ward strike records the vitality loss in the history detail', exploreText!.text);
      }
      if (explorationNumber === 2) {
        const artifactText = ui.historyRows.find((row) => row.type === 'artifact_recorded'
          && row.text.includes(localizeM7ArtifactName(BLADE_BLUEPRINT))
          && row.text.includes(localizeM7ArtifactOrigin('ruin_loot'))
          && row.text.includes(controlledName));
        recordCheck(artifactText !== undefined && artifactText.text.includes(localizeM7EventType('artifact_recorded')),
          'loot history records artifact_recorded for the blade held by the actor', artifactText?.text);
      }
      if (explorationNumber === 4) {
        assertHistory(ui, 'ruin_opened', [
          localizeM7RuinName(CAIRN_RUIN_BLUEPRINT),
          localizeM6ProvinceId(HIDDEN_LEAF_PROVINCE_ID),
          controlledName,
        ], 'ward break');
        assertHistory(ui, 'realm_gate_opened', [
          localizeM7RealmName(EMBER_WARD_BLUEPRINT),
          localizeM6ProvinceId(HIDDEN_LEAF_PROVINCE_ID),
          localizeM7RuinName(CAIRN_RUIN_BLUEPRINT),
        ], 'ward break');
        const opened = await readUi(page);
        recordCheck(findRuin(opened, CAIRN_RUIN_BLUEPRINT).ward === localizeM7Text('m7.ruins.ward', {
          value: localizeM7Text('m7.ruins.wardBroken'),
        }), 'ruin row shows 已破 ward after the open outcome');
        recordCheck(findRealm(opened, EMBER_WARD_BLUEPRINT).status === localizeM7Text('m7.realms.status', {
          status: localizeM7RealmStatus('open'),
        }), 'bound realm row switches to 开放 after the gate opens');
      }
    }
    const exploredUi = await readUi(page);
    const exploredCairn = findRuin(exploredUi, CAIRN_RUIN_BLUEPRINT);
    recordCheck(exploredCairn.status === localizeM7Text('m7.ruins.status', { status: localizeM7RuinStatus('open') }),
      'cairn ruin status is 已开启 after six explorations', exploredCairn.status);
    recordCheck(exploredCairn.exploration === localizeM7Text('m7.ruins.exploration', {
      used: M7_RUIN_MAX_EXPLORATIONS,
      max: M7_RUIN_MAX_EXPLORATIONS,
    }), 'cairn exploration counter reads 6/6', exploredCairn.exploration);
    recordCheck(exploredCairn.exploreDisabled
      && exploredCairn.reason === localizeM7Text('m7.reason.ruinExplorationLimit'),
    'exhausted ruin exploration is disabled with the zh-CN RUIN_EXPLORATION_LIMIT reason',
    exploredCairn.reason);
    recordCheck(exploredCairn.remaining === localizeM7Text('m7.ruins.remainingRelic', {
      artifact: localizeM7Text('m7.text.none'),
    }), 'cairn has no remaining relic after the loot', exploredCairn.remaining);
    recordCheck(exploredCairn.held === localizeM7Text('m7.ruins.heldArtifact', {
      artifact: localizeM7ArtifactName(FOUNDER_SEAL_BLUEPRINT),
    }), 'cairn still holds the founder seal artifact', exploredCairn.held);
    assertNoRawIds(exploredUi, 'ruin explored');
    report.observed.exploration = { outcomes: [...EXPLORATION_OUTCOMES], rolls: explorationRolls };
    await captureStep(page, artifactDirectory, date, worldId, 3, 'ruin-explored', {
      testId: 'm7-ruins',
      block: 'start',
      offsetY: -24,
    });

    /* Step 04: observe artifacts and provenance chains */
    const artifactUi = await readUi(page);
    recordCheck(artifactUi.artifactRows.length === M7_INITIAL_ARTIFACT_COUNT + 1,
      'artifact list now holds the four initial artifacts plus the looted blade',
      String(artifactUi.artifactRows.length));
    const bladeRow = findArtifact(artifactUi, BLADE_BLUEPRINT);
    recordCheck(bladeRow.name === localizeM7ArtifactName(BLADE_BLUEPRINT),
      'looted artifact row shows its zh-CN name', bladeRow.name);
    recordCheck(bladeRow.status === localizeM7Text('m7.artifacts.status', { status: localizeM7ArtifactStatus('intact') }),
      'looted artifact is intact', bladeRow.status);
    recordCheck(bladeRow.holder === localizeM7Text('m7.artifacts.holder', { holder: controlledName }),
      'looted artifact holder is the controlled actor', bladeRow.holder);
    recordCheck(bladeRow.band === localizeM7Text('m7.artifacts.band', { band: M7_ARTIFACT_MAX_BAND_BP }),
      'looted artifact shows its 600 BP band', bladeRow.band);
    recordCheck(bladeRow.capability === localizeM7Text('m7.artifacts.capability', {
      capability: localizeM7CapabilityName('warding'),
    }), 'looted artifact shows its warding capability', bladeRow.capability);
    recordCheck(bladeRow.provenance.length === 1
      && bladeRow.provenance[0] === localizeM7Text('m7.artifacts.provenanceEntry', {
        month: 1,
        kind: localizeM7ProvenanceKind('recorded'),
        from: localizeM7RefKind('none'),
        to: controlledName,
      }), 'looted artifact provenance records month 1 from 无 to the actor', JSON.stringify(bladeRow.provenance));
    const artifactUiFounder = findArtifact(artifactUi, FOUNDER_SEAL_BLUEPRINT);
    recordCheck(artifactUiFounder.provenance.length === 1 && artifactUiFounder.provenance[0]!.includes(localizeM7RuinName(CAIRN_RUIN_BLUEPRINT)),
      'initial artifact provenance keeps the recorded ruin holder', JSON.stringify(artifactUiFounder.provenance));
    recordCheck(!bladeRow.giftDisabled, 'gift control is enabled for the acting holder',
      bladeRow.reason);
    recordCheck(artifactUiFounder.giftDisabled
      && artifactUiFounder.reason === localizeM7Text('m7.reason.artifactNotHeld'),
    'gift control is disabled on artifacts not held by the actor with a zh-CN reason', artifactUiFounder.reason);
    report.observed.artifactId = bladeRow.artifactId;
    assertNoRawIds(artifactUi, 'artifact provenance');
    await captureStep(page, artifactDirectory, date, worldId, 4, 'artifact-provenance', {
      testId: 'm7-artifacts',
      block: 'start',
      offsetY: -24,
    });

    /* Step 05: confront the ash fox */
    const beforeConfront = await readUi(page);
    const foxBefore = findCreature(beforeConfront, ASH_FOX_SPECIES);
    recordCheck(!foxBefore.confrontDisabled, 'ash fox confrontation is enabled before confronting',
      foxBefore.reason);
    await page.locator(`[data-testid="m7-creature-approach"][data-creature-id="${foxBefore.creatureId}"]`).selectOption('drive_off');
    await runM7Command(
      page,
      () => page.locator(`[data-testid="m7-creature-confront"][data-creature-id="${foxBefore.creatureId}"]`).click(),
      'confront_creature(drive_off)',
    );
    const confrontUi = await readUi(page);
    const foxAfter = findCreature(confrontUi, ASH_FOX_SPECIES);
    recordCheck(foxAfter.goals !== foxBefore.goals || foxAfter.memory !== foxBefore.memory,
      'confrontation updates the ash fox goals or memory',
      `${foxBefore.goals}/${foxBefore.memory} -> ${foxAfter.goals}/${foxAfter.memory}`);
    const encounterRow = confrontUi.historyRows.find((row) => row.type === 'creature_encounter_resolved'
      && row.text.includes(localizeM7CreatureName(ASH_FOX_SPECIES))
      && row.text.includes(controlledName)
      && row.text.includes(localizeM7Text('m7.events.sourceConfront'))
      && row.text.includes(localizeM7ConfrontApproach('drive_off')));
    recordCheck(encounterRow !== undefined
      && encounterRow.text.includes(localizeM7EventType('creature_encounter_resolved'))
      && ENCOUNTER_OUTCOMES.some((outcome) => encounterRow.text.includes(localizeM7EncounterOutcome(outcome)))
      && /生命 \d+/.test(encounterRow.text),
    'history records the localized confrontation encounter with outcome and vitality', encounterRow?.text);
    recordCheck(foxAfter.memory.includes(localizeM7MemoryKind('attacked'))
      || foxAfter.memory.includes(localizeM7MemoryKind('driven_off')),
    'ash fox memory records the confrontation in zh-CN', foxAfter.memory);
    assertNoRawIds(confrontUi, 'confront creature');
    report.observed.confront = { encounterText: encounterRow?.text ?? '', goalsAfter: foxAfter.goals, memoryAfter: foxAfter.memory };
    await captureStep(page, artifactDirectory, date, worldId, 5, 'confront-creature', {
      testId: 'm7-creatures',
      block: 'start',
      offsetY: -24,
    });

    /* Step 06: offer and break a spirit_covenant pact at month 1 */
    const pact1Id = await offerSpiritCovenant(page, ruinId, controlledName);
    const pact1Ui = await readUi(page);
    const pact1Row = pact1Ui.pactRows.find((row) => row.pactId === pact1Id);
    assertCondition(pact1Row !== undefined, 'created pact row disappeared before term assertions');
    assertPactTerm(pact1Row, 1, 12);
    assertHistory(pact1Ui, 'pact_formed', [
      localizeM7PactSerialName(pact1Id),
      localizeM7PactKindName('spirit_covenant'),
      localizeM7RuinName(CAIRN_RUIN_BLUEPRINT),
      controlledName,
      localizeM7TitheResource('materials'),
      localizeM7Trigger('player'),
    ], 'pact formed');
    await runM7Command(
      page,
      () => page.locator(`[data-testid="m7-pact-break"][data-pact-id="${pact1Id}"]`).click(),
      'break_pact#1',
    );
    const pact1BrokenUi = await readUi(page);
    recordCheck(!pact1BrokenUi.pactRows.some((row) => row.pactId === pact1Id),
      'broken pact is removed from the active pact list');
    assertHistory(pact1BrokenUi, 'pact_breached', [
      localizeM7PactSerialName(pact1Id),
      localizeM7PactBreachReason('partner_break'),
      '1',
    ], 'pact break');
    assertHistory(pact1BrokenUi, 'pact_ended', [
      localizeM7PactSerialName(pact1Id),
      localizeM7PactEndReason('broken'),
      '1',
    ], 'pact break');
    assertNoRawIds(pact1BrokenUi, 'pact formed and broken');
    await captureStep(page, artifactDirectory, date, worldId, 6, 'pact-formed-broken', {
      testId: 'm7-pacts',
      block: 'start',
      offsetY: -24,
    });

    /* Step 07: enter the opened realm at month 1 */
    const realmId = freshEmberWard.realmId;
    const preEnterUi = await readUi(page);
    const preEnterRealm = findRealm(preEnterUi, EMBER_WARD_BLUEPRINT);
    recordCheck(!preEnterRealm.enterDisabled, 'ember ward entry is enabled after the gate opened',
      preEnterRealm.enterReason);
    await runM7Command(
      page,
      () => page.locator(`[data-testid="m7-realm-enter"][data-realm-id="${realmId}"]`).click(),
      'enter_realm',
    );
    const enteredUi = await readUi(page);
    const enteredRealm = findRealm(enteredUi, EMBER_WARD_BLUEPRINT);
    recordCheck(enteredRealm.visitor === localizeM7Text('m7.realms.visitor', { visitor: controlledName }),
      'realm row names the controlled actor as visitor', enteredRealm.visitor);
    recordCheck(enteredRealm.stay === localizeM7Text('m7.realms.stay', { months: 0, max: M7_REALM_MAX_STAY_MONTHS }),
      'realm stay counter starts at 0/12', enteredRealm.stay);
    recordCheck(enteredRealm.trapped === '', 'entered realm is not trapped', enteredRealm.trapped);
    recordCheck(!enteredRealm.leaveDisabled, 'realm leave is enabled while not trapped');
    recordCheck(enteredRealm.enterDisabled && enteredRealm.enterReason === localizeM7Text('m7.reason.actorRealmBound'),
      'realm entry is disabled for an actor already inside a realm', enteredRealm.enterReason);
    recordCheck(findRuin(enteredUi, CAIRN_RUIN_BLUEPRINT).reason === localizeM7Text('m7.reason.actorRealmBound'),
      'ruin exploration is disabled for the realm-bound actor with the zh-CN reason');
    recordCheck(enteredUi.characterRealm === localizeM7Text('m7.character.realmVisitor', {
      value: localizeM7Text('m7.character.yesWith', { detail: localizeM7RealmName(EMBER_WARD_BLUEPRINT) }),
    }), 'character inspector reports the realm visitor state', enteredUi.characterRealm);
    assertHistory(enteredUi, 'realm_entered', [
      controlledName,
      localizeM7RealmName(EMBER_WARD_BLUEPRINT),
      localizeM6SettlementId(S1_SETTLEMENT_ID),
      String(M7_REALM_ENTRY_COST_MATERIALS),
    ], 'enter realm');
    assertNoRawIds(enteredUi, 'realm entered');
    await captureStep(page, artifactDirectory, date, worldId, 7, 'realm-entered', {
      testId: 'm7-realms',
      block: 'start',
      offsetY: -24,
    });

    /* Step 08: trial pass, trial fail, then a trapped month blocks leaving */
    const assertRealmProgress = (
      ui: M7UiSnapshot,
      stayMonths: number,
      passes: number,
      fails: number,
      label: string,
    ): void => {
      const realm = findRealm(ui, EMBER_WARD_BLUEPRINT);
      recordCheck(realm.stay === localizeM7Text('m7.realms.stay', { months: stayMonths, max: M7_REALM_MAX_STAY_MONTHS }),
        `${label}: realm stay counter reads ${stayMonths}/12`, realm.stay);
      recordCheck(realm.trials === localizeM7Text('m7.realms.trials', {
        passes,
        required: M7_REALM_TRIALS_TO_BLESSING,
        fails,
        maxFails: M7_REALM_MAX_FAILS,
      }), `${label}: realm trial counters read ${passes}/3 and ${fails}/3 fails`, realm.trials);
    };
    await advanceM7Months(page, 1, 2);
    const realmMonth2 = await readUi(page);
    noteBreakthroughDetection(realmMonth2, 2);
    assertRealmProgress(realmMonth2, 1, 1, 0, 'realm month 1');
    assertHistory(realmMonth2, 'realm_trial_resolved', [
      controlledName,
      localizeM7RealmName(EMBER_WARD_BLUEPRINT),
      localizeM7TrialOutcome('passed'),
      '通过 1/3',
      '失败 0',
    ], 'realm month 1');
    await advanceM7Months(page, 1, 3);
    const realmMonth3 = await readUi(page);
    noteBreakthroughDetection(realmMonth3, 3);
    assertRealmProgress(realmMonth3, 2, 1, 1, 'realm month 2');
    assertHistory(realmMonth3, 'realm_trial_resolved', [
      controlledName,
      localizeM7RealmName(EMBER_WARD_BLUEPRINT),
      localizeM7TrialOutcome('failed'),
      '通过 1/3',
      '失败 1',
    ], 'realm month 2');
    await advanceM7Months(page, 1, 4);
    const trappedUi = await readUi(page);
    noteBreakthroughDetection(trappedUi, 4);
    assertRealmProgress(trappedUi, 3, 1, 1, 'realm month 3');
    const trappedRealm = findRealm(trappedUi, EMBER_WARD_BLUEPRINT);
    recordCheck(trappedRealm.trapped === localizeM7Text('m7.realms.trapped', { months: 1 }),
      'trapped realm row shows 受困剩余：1 月', trappedRealm.trapped);
    recordCheck(trappedRealm.leaveDisabled
      && trappedRealm.leaveReason === localizeM7Text('m7.reason.realmTrapped'),
    'trapped month disables leaving with the zh-CN REALM_TRAPPED reason', trappedRealm.leaveReason);
    assertHistory(trappedUi, 'realm_trapped', [
      controlledName,
      localizeM7RealmName(EMBER_WARD_BLUEPRINT),
      '1',
    ], 'realm trapped');
    await assertDisabledReasonsZh(page, 'trapped realm');
    assertNoRawIds(trappedUi, 'realm trapped');
    await captureStep(page, artifactDirectory, date, worldId, 8, 'realm-trapped', {
      testId: 'm7-realms',
      block: 'start',
      offsetY: -24,
    });

    /* Step 09: the trap clears and the actor leaves the realm */
    await advanceM7Months(page, 1, 5);
    const untrappedUi = await readUi(page);
    noteBreakthroughDetection(untrappedUi, 5);
    assertRealmProgress(untrappedUi, 4, 1, 1, 'realm month 4');
    const untrappedRealm = findRealm(untrappedUi, EMBER_WARD_BLUEPRINT);
    recordCheck(untrappedRealm.trapped === '', 'trap counter clears after the trapped month', untrappedRealm.trapped);
    recordCheck(!untrappedRealm.leaveDisabled, 'realm leave is enabled once the trap clears',
      untrappedRealm.leaveReason);
    await runM7Command(
      page,
      () => page.locator(`[data-testid="m7-realm-leave"][data-realm-id="${realmId}"]`).click(),
      'leave_realm',
    );
    const exitedUi = await readUi(page);
    const exitedRealm = findRealm(exitedUi, EMBER_WARD_BLUEPRINT);
    recordCheck(exitedRealm.visitor === localizeM7Text('m7.realms.visitor', { visitor: localizeM7Text('m7.text.none') }),
      'realm visitor clears after leaving', exitedRealm.visitor);
    recordCheck(exitedRealm.stay === localizeM7Text('m7.realms.stay', { months: 0, max: M7_REALM_MAX_STAY_MONTHS })
      && exitedRealm.trials === localizeM7Text('m7.realms.trials', {
        passes: 0,
        required: M7_REALM_TRIALS_TO_BLESSING,
        fails: 0,
        maxFails: M7_REALM_MAX_FAILS,
      }), 'realm counters reset to zero after leaving');
    recordCheck(exitedRealm.leaveDisabled && exitedRealm.leaveReason === localizeM7Text('m7.reason.notRealmVisitor'),
      'leave is disabled again with the not-visitor reason after leaving', exitedRealm.leaveReason);
    recordCheck(exitedRealm.enterDisabled && exitedRealm.enterReason === localizeM7Text('m7.reason.insufficientStock'),
      're-entering is disabled with the zh-CN insufficient-stock reason after the 4 materials entry cost',
      exitedRealm.enterReason);
    recordCheck(exitedUi.characterRealm === localizeM7Text('m7.character.realmVisitor', { value: localizeM7Text('m7.text.no') }),
      'character inspector reports no realm visitor after leaving', exitedUi.characterRealm);
    assertHistory(exitedUi, 'realm_exited', [
      controlledName,
      localizeM7RealmName(EMBER_WARD_BLUEPRINT),
      localizeM7ExitReason('player'),
    ], 'leave realm');
    assertNoRawIds(exitedUi, 'realm exited');
    await captureStep(page, artifactDirectory, date, worldId, 9, 'realm-exit', {
      testId: 'm7-realms',
      block: 'start',
      offsetY: -24,
    });

    /* Step 10: second pact at month 5, shortfall month 6, then break */
    const pact2Id = await offerSpiritCovenant(page, ruinId, controlledName);
    const pact2Ui = await readUi(page);
    const pact2Row = pact2Ui.pactRows.find((row) => row.pactId === pact2Id);
    assertCondition(pact2Row !== undefined, 'second pact row disappeared before term assertions');
    assertPactTerm(pact2Row, 5, 12);
    await advanceM7Months(page, 1, 6);
    const shortfallUi = await readUi(page);
    noteBreakthroughDetection(shortfallUi, 6);
    const shortfallPact = shortfallUi.pactRows.find((row) => row.pactId === pact2Id);
    assertCondition(shortfallPact !== undefined, 'second pact row disappeared during the shortfall month');
    recordCheck(shortfallPact.breach === localizeM7Text('m7.pacts.breach', { count: 1, limit: M7_PACT_BREACH_LIMIT }),
      'pact row shows breach 1/3 after the shortfall month', shortfallPact.breach);
    recordCheck(shortfallPact.grant === localizeM7Text('m7.pacts.grantSuspended'),
      'breached pact grant is shown as suspended', shortfallPact.grant);
    assertHistory(shortfallUi, 'pact_tithe_shortfall', [
      localizeM7PactSerialName(pact2Id),
      localizeM6SettlementId(S1_SETTLEMENT_ID),
      localizeM7TitheResource('materials'),
      '需要 2 实有 0',
      '违约 1',
    ], 'pact shortfall');
    assertHistory(shortfallUi, 'pact_breached', [
      localizeM7PactSerialName(pact2Id),
      localizeM7PactBreachReason('tithe_shortfall'),
      '1',
    ], 'pact shortfall');
    await runM7Command(
      page,
      () => page.locator(`[data-testid="m7-pact-break"][data-pact-id="${pact2Id}"]`).click(),
      'break_pact#2',
    );
    const pact2BrokenUi = await readUi(page);
    recordCheck(!pact2BrokenUi.pactRows.some((row) => row.pactId === pact2Id),
      'second pact is removed after breaking');
    assertHistory(pact2BrokenUi, 'pact_breached', [
      localizeM7PactSerialName(pact2Id),
      localizeM7PactBreachReason('partner_break'),
      '2',
    ], 'pact break #2');
    assertHistory(pact2BrokenUi, 'pact_ended', [
      localizeM7PactSerialName(pact2Id),
      localizeM7PactEndReason('broken'),
      '6',
    ], 'pact break #2');
    assertNoRawIds(pact2BrokenUi, 'pact shortfall and break');
    report.observed.pactIds = [pact1Id, pact2Id];
    await captureStep(page, artifactDirectory, date, worldId, 10, 'pact-tithe-shortfall', {
      testId: 'm7-pacts',
      block: 'start',
      offsetY: -24,
    });

    /* Step 11: export the month-6 archive and reconcile ledger + history */
    const month6Summary = await readM7Summary(page);
    recordCheck(month6Summary.month === 6, 'ledger export happens at month 6', String(month6Summary.month));
    const month6Export = await exportM7World(page);
    const state6 = month6Export.archive.state;
    recordCheck(state6.worldId === worldId && state6.clock.monthIndex === 6 && state6.revision === month6Summary.revision,
      'month-6 export matches the UI world, month and revision',
      `${state6.worldId} m${state6.clock.monthIndex} r${state6.revision} vs m${month6Summary.month} r${month6Summary.revision}`);
    const actorId = state6.politics.controlledCharacterId ?? '';
    recordCheck(actorId.length > 0, 'exported state names the controlled actor id', actorId);
    const event6 = state6.events;
    const ruinEvents = eventsOfType(event6, 'ruin_explored');
    recordCheck(ruinEvents.length === M7_RUIN_MAX_EXPLORATIONS
      && ruinEvents.every((event, index) => payloadOf(event).ruinId === ruinId
        && payloadOf(event).explorerCharacterId === actorId
        && payloadOf(event).outcome === EXPLORATION_OUTCOMES[index])
      && ruinEvents.every((event) => payloadOf(event).approach === 'cautious'),
    'exported history holds all six cautious ruin_explored outcomes in order',
    JSON.stringify(ruinEvents.map((event) => payloadOf(event).outcome)));
    const artifactEvents = eventsOfType(event6, 'artifact_recorded');
    recordCheck(artifactEvents.some((event) => payloadOf(event).blueprintId === BLADE_BLUEPRINT
      && payloadOf(event).origin === 'ruin_loot'
      && (payloadOf(event).holderRef as { kind?: string; id?: string }).kind === 'character'
      && (payloadOf(event).holderRef as { kind?: string; id?: string }).id === actorId),
    'exported history records the looted blade artifact for the actor');
    recordCheck(eventsOfType(event6, 'ruin_opened').length === 1
      && eventsOfType(event6, 'realm_gate_opened').length === 1,
    'exported history records one ruin_opened and one realm_gate_opened');
    const encounterEvents = eventsOfType(event6, 'creature_encounter_resolved');
    recordCheck(encounterEvents.some((event) => payloadOf(event).source === 'confront'
      && payloadOf(event).creatureId === freshAshFox.creatureId
      && payloadOf(event).characterId === actorId
      && payloadOf(event).approach === 'drive_off'),
    'exported history records the drive_off confront encounter for the ash fox');
    const formedEvents = eventsOfType(event6, 'pact_formed');
    for (const pactId of [pact1Id, pact2Id]) {
      const formed = formedEvents.find((event) => payloadOf(event).pactId === pactId);
      recordCheck(formed !== undefined
        && payloadOf(formed).kind === 'spirit_covenant'
        && payloadOf(formed).partnerCharacterId === actorId
        && payloadOf(formed).titheResourceId === 'materials'
        && payloadOf(formed).titheAmount === 2
        && payloadOf(formed).termMonths === 12
        && payloadOf(formed).trigger === 'player',
      `exported pact_formed for ${pactId} carries the player spirit_covenant payload`,
      JSON.stringify(formed === undefined ? null : payloadOf(formed)));
    }
    const breachedEvents = eventsOfType(event6, 'pact_breached');
    const shortfallEvent = breachedEvents.find((event) => payloadOf(event).pactId === pact2Id
      && payloadOf(event).reason === 'tithe_shortfall');
    recordCheck(shortfallEvent !== undefined && payloadOf(shortfallEvent).breachCount === 1,
      'exported pact_breached records the tithe_shortfall breach count 1', JSON.stringify(shortfallEvent?.payload));
    const shortfallDetail = eventsOfType(event6, 'pact_tithe_shortfall').find((event) => payloadOf(event).pactId === pact2Id);
    recordCheck(shortfallDetail !== undefined
      && payloadOf(shortfallDetail).settlementId === S1_SETTLEMENT_ID
      && payloadOf(shortfallDetail).resourceId === 'materials'
      && payloadOf(shortfallDetail).required === 2
      && payloadOf(shortfallDetail).available === 0
      && payloadOf(shortfallDetail).breachCount === 1,
    'exported pact_tithe_shortfall records required 2 / available 0 / breach 1',
    JSON.stringify(shortfallDetail?.payload));
    for (const [pactId, expectedBreach] of [[pact1Id, 1], [pact2Id, 2]] as const) {
      recordCheck(breachedEvents.some((event) => payloadOf(event).pactId === pactId
        && payloadOf(event).reason === 'partner_break'
        && payloadOf(event).breachCount === expectedBreach),
      `exported pact_breached records partner_break breach ${expectedBreach} for ${pactId}`);
      recordCheck(eventsOfType(event6, 'pact_ended').some((event) => payloadOf(event).pactId === pactId
        && payloadOf(event).reason === 'broken'),
      `exported pact_ended records broken for ${pactId}`);
    }
    recordCheck(eventsOfType(event6, 'realm_entered').some((event) => payloadOf(event).realmId === realmId
      && payloadOf(event).visitorCharacterId === actorId
      && payloadOf(event).settlementId === S1_SETTLEMENT_ID
      && payloadOf(event).costMaterials === M7_REALM_ENTRY_COST_MATERIALS),
    'exported realm_entered records the materials-4 entry cost');
    const trialEvents = eventsOfType(event6, 'realm_trial_resolved').filter((event) => payloadOf(event).realmId === realmId);
    recordCheck(trialEvents.length === 2
      && payloadOf(trialEvents[0]!).outcome === 'passed'
      && payloadOf(trialEvents[0]!).trialPasses === 1
      && payloadOf(trialEvents[1]!).outcome === 'failed'
      && payloadOf(trialEvents[1]!).fails === 1,
    'exported realm_trial_resolved records one passed and one failed trial',
    JSON.stringify(trialEvents.map((event) => payloadOf(event))));
    recordCheck(eventsOfType(event6, 'realm_trapped').some((event) => payloadOf(event).realmId === realmId
      && payloadOf(event).trapMonths === 1),
    'exported realm_trapped records trapMonths 1');
    recordCheck(eventsOfType(event6, 'realm_exited').some((event) => payloadOf(event).realmId === realmId
      && payloadOf(event).visitorCharacterId === actorId
      && payloadOf(event).reason === 'player'),
    'exported realm_exited records the player exit');
    const exportedRealm = state6.supernatural.realms.find((realm) => realm.realmId === realmId);
    recordCheck(exportedRealm !== undefined
      && exportedRealm.status === 'open'
      && exportedRealm.visitorCharacterId === null
      && exportedRealm.monthsInside === 0
      && exportedRealm.trapMonths === 0
      && exportedRealm.trialPasses === 0
      && exportedRealm.fails === 0
      && exportedRealm.gateRuinId === ruinId,
    'exported realm state is open, unvisited and its counters are cleared');
    const exportedCairn = state6.supernatural.ruins.find((ruin) => ruin.ruinId === ruinId);
    recordCheck(exportedCairn !== undefined
      && exportedCairn.status === 'open'
      && exportedCairn.wardBroken
      && exportedCairn.explorationCount === M7_RUIN_MAX_EXPLORATIONS
      && exportedCairn.remainingRelicBlueprintId === null,
    'exported ruin state records the broken ward and exhausted relic');
    const exportedActor = state6.characters.find((character) => character.characterId === actorId);
    recordCheck(exportedActor !== undefined
      && exportedActor.status === 'living'
      && exportedActor.locationId === HIDDEN_LEAF_PROVINCE_ID,
    'exported actor is alive and back at the hidden-leaf gate province',
    exportedActor?.locationId);
    recordCheck(!state6.supernatural.pacts.some((pact) => pact.pactId === pact1Id || pact.pactId === pact2Id),
      'exported active pacts exclude both broken pacts');
    const exportedBlade = state6.supernatural.artifacts.find((artifact) => artifact.artifactId === bladeRow.artifactId);
    recordCheck(exportedBlade !== undefined
      && exportedBlade.blueprintId === BLADE_BLUEPRINT
      && exportedBlade.status === 'intact'
      && exportedBlade.holder.kind === 'character'
      && exportedBlade.holder.id === actorId
      && exportedBlade.provenance.length === 1
      && exportedBlade.provenance[0]!.kind === 'recorded'
      && exportedBlade.provenance[0]!.fromRef.kind === 'none'
      && exportedBlade.provenance[0]!.toRef.kind === 'character'
      && exportedBlade.provenance[0]!.toRef.id === actorId
      && exportedBlade.provenance[0]!.monthIndex === 1,
    'exported blade provenance is a single recorded entry to the actor at month 1',
    JSON.stringify(exportedBlade?.provenance));
    const exportedFounder = state6.supernatural.artifacts.find((artifact) => artifact.blueprintId === FOUNDER_SEAL_BLUEPRINT);
    recordCheck(exportedFounder !== undefined
      && exportedFounder.holder.kind === 'ruin'
      && exportedFounder.holder.id === ruinId
      && exportedFounder.provenance.length === 1
      && exportedFounder.provenance[0]!.toRef.kind === 'ruin',
    'exported founder seal provenance remains a recorded ruin entry');
    const population6 = state6.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
    const currency6 = state6.economy.accounts.reduce((sum, account) =>
      sum + (account.resourceId === 'shinobi-m3:resource-currency' ? account.balance : 0), 0);
    const conservation6 = checkM7Conservation({
      population: population6,
      casualties: state6.civics.casualtiesTotal,
      currency: currency6,
    });
    recordCheck(conservation6.ok, 'month-6 exported state conserves population+casualties and currency',
      conservation6.problems.join('; '));
    const ledger6 = state6.economy.ledger;
    const s1MaterialsAccount = state6.economy.accounts.find((account) =>
      account.kind === 'settlement' && account.settlementId === S1_SETTLEMENT_ID
      && account.resourceId === 'shinobi-m3:resource-materials');
    recordCheck(s1MaterialsAccount !== undefined, 'settlement-s1 materials account is present in the export');
    const s1MaterialsId = s1MaterialsAccount?.accountId ?? '';
    const checkpoint6 = state6.economy.ledgerCheckpoint;
    const checkpointThrough = checkpoint6.throughMonthIndex ?? null;
    recordCheck(checkpointThrough === 4,
      'month-6 ledger checkpoint compacts through month 4 (retaining the last two months)', String(checkpointThrough));
    const retainedMonths = [...new Set(ledger6.map((entry) => entry.monthIndex))].sort((left, right) => left - right);
    recordCheck(retainedMonths.length === 2 && retainedMonths[0] === 5 && retainedMonths[1] === 6,
      'month-6 retained ledger suffix covers months 5 and 6 only', JSON.stringify(retainedMonths));
    recordCheck(ledger6.every((entry) => entry.monthIndex > (checkpointThrough ?? -1)),
      'every retained ledger entry is newer than the checkpoint month');
    const s1Month6Entries = ledger6.filter((entry) => entry.monthIndex === 6 && entry.accountId === s1MaterialsId);
    recordCheck(s1Month6Entries.every((entry) => !(entry.reason === 'consumption' && entry.delta === -2)),
      'shortfall month 6 writes no materials-2 tithe debit for settlement-s1',
      JSON.stringify(s1Month6Entries.map((entry) => `${entry.reason}:${entry.delta}`)));
    const s1CheckpointBalance = checkpoint6.balancesByAccountId[s1MaterialsId] ?? 0;
    recordCheck(s1MaterialsAccount !== undefined && s1MaterialsAccount.balance === 0 && s1CheckpointBalance === 0,
      'settlement-s1 materials stays at 0 across the shortfall month (checkpoint and current balance)',
      `balance=${s1MaterialsAccount?.balance ?? 'missing'} checkpoint=${s1CheckpointBalance}`);
    const ledgerReconstruction6 = checkM7LedgerReconstruction({
      accounts: state6.economy.accounts.map((account) => ({ accountId: account.accountId, balance: account.balance })),
      checkpointBalances: checkpoint6.balancesByAccountId,
      ledger: ledger6.map((entry) => ({ accountId: entry.accountId, delta: entry.delta })),
    });
    recordCheck(ledgerReconstruction6.ok,
      'every exported account reconciles checkpoint + retained ledger deltas to its balance',
      ledgerReconstruction6.problems.join('; '));
    report.observed.exportMonth6 = {
      checksum: month6Export.archive.checksum,
      bytes: Buffer.byteLength(month6Export.outputText, 'utf8'),
      month: state6.clock.monthIndex,
      revision: state6.revision,
      events: event6.length,
      ledgerEntries: ledger6.length,
      ledgerCheckpointThroughMonth: checkpointThrough,
      retainedLedgerMonths: retainedMonths,
      s1MaterialsMonth6Ledger: s1Month6Entries.map((entry) => `${entry.reason}:${entry.delta}`),
      population: population6,
      casualties: state6.civics.casualtiesTotal,
      currency: currency6,
      s1MaterialsBalance: s1MaterialsAccount?.balance ?? null,
    };
    assertNoRawIds(await readUi(page), 'ledger export');
    await captureStep(page, artifactDirectory, date, worldId, 11, 'ledger-export', {
      testId: 'm7-world',
      block: 'start',
      offsetY: -24,
    });

    /* Step 12: advance in 12-month steps until the first awakened record appears */
    let breakthroughUi = await readUi(page);
    noteBreakthroughDetection(breakthroughUi, 6);
    let currentMonth = 6;
    while (breakthroughUi.breakthroughRows.length === 0 && currentMonth + 12 < 60) {
      currentMonth += 12;
      await advanceM7Months(page, 12, currentMonth);
      breakthroughUi = await readUi(page);
      noteBreakthroughDetection(breakthroughUi, currentMonth);
    }
    recordCheck(breakthroughUi.breakthroughRows.length >= 1,
      'advancing the fresh world produces at least one awakened record by month 60',
      `month=${currentMonth} rows=${breakthroughUi.breakthroughRows.length}`);
    recordCheck(breakthroughUi.breakthroughRows.length <= M7_MAX_AWAKENED_BEINGS,
      'awakened records stay within the lifetime cap of 6', String(breakthroughUi.breakthroughRows.length));
    recordCheck(breakthroughUi.breakthroughsEmpty === '', 'breakthrough empty placeholder is gone');
    const firstRecord = breakthroughUi.breakthroughRows[0]!;
    recordCheck(firstRecord.title.includes(localizeM7BreakthroughSerialName(firstRecord.breakthroughId))
      && firstRecord.title.includes('突破')
      && PATHS.some((path) => firstRecord.title.includes(path)),
    'breakthrough row shows its serial label, character and zh-CN path', firstRecord.title);
    const achievedMatch = /^觉醒月份：第 (\d+) 月$/.exec(firstRecord.achieved);
    recordCheck(achievedMatch !== null, 'breakthrough row shows the achieved month in zh-CN', firstRecord.achieved);
    const achievedMonth = achievedMatch === null ? currentMonth : Number(achievedMatch[1]);
    recordCheck(achievedMonth >= 1 && achievedMonth <= currentMonth,
      'breakthrough achieved month is within the observed timeline', `achieved=${achievedMonth} month=${currentMonth}`);
    recordCheck(firstRecord.status === localizeM7Text('m7.breakthroughs.status', { status: localizeM7AwakenedStatus('active') })
      || firstRecord.status === localizeM7Text('m7.breakthroughs.status', { status: localizeM7AwakenedStatus('ended') }),
    'breakthrough status is a localized awakened status', firstRecord.status);
    const wearMatch = /^磨损：(\d+)\/\d+ 月$/.exec(firstRecord.wear);
    recordCheck(wearMatch !== null && firstRecord.wear === localizeM7Text('m7.breakthroughs.wear', {
      wear: Number(wearMatch[1]),
      decay: M7_AWAKENED_DECAY_START_MONTHS,
    }), 'breakthrough row shows wear N/60', firstRecord.wear);
    const wearMonths = wearMatch === null ? 0 : Number(wearMatch[1]);
    const activeStatus = localizeM7Text('m7.breakthroughs.status', { status: localizeM7AwakenedStatus('active') });
    recordCheck(firstRecord.status === activeStatus ? wearMonths === currentMonth - achievedMonth : wearMonths <= currentMonth - achievedMonth,
      'active breakthrough wear matches months since achievement',
      `wear=${wearMonths} achieved=${achievedMonth} month=${currentMonth}`);
    const effectiveMatch = /^有效加成：(\d+) BP$/.exec(firstRecord.effective);
    const expectedEffective = firstRecord.status === activeStatus && wearMonths < M7_AWAKENED_DECAY_START_MONTHS
      ? M7_TIER_BONUS_BP
      : 0;
    recordCheck(effectiveMatch !== null && Number(effectiveMatch[1]) === expectedEffective,
      `breakthrough effective bonus is ${expectedEffective} BP for wear ${wearMonths}/${M7_AWAKENED_DECAY_START_MONTHS}`,
      firstRecord.effective);
    const escalationPattern = /^(.+?)：总升级值 (\d+) BP \/ 上限 (\d+) BP（awakened 加成 (\d+) \+ 持有文物 (\d+) \+ 有效契约授予 (\d+)）$/;
    const escalationParts = breakthroughUi.escalationRows.map((row) => {
      const match = escalationPattern.exec(row);
      return match === null ? null : {
        row,
        name: match[1]!,
        total: Number(match[2]),
        cap: Number(match[3]),
        awakened: Number(match[4]),
        artifact: Number(match[5]),
        pact: Number(match[6]),
      };
    });
    recordCheck(escalationParts.every((entry) => entry !== null), 'every escalation row follows the zh-CN composition format',
      JSON.stringify(breakthroughUi.escalationRows));
    recordCheck(breakthroughUi.escalationRows.length >= 2, 'escalation list includes the controlled actor and the awakened character',
      String(breakthroughUi.escalationRows.length));
    for (const entry of escalationParts) {
      if (entry === null) continue;
      recordCheck(entry.total === entry.awakened + entry.artifact + entry.pact,
        `escalation row for ${entry.name} sums awakened+artifact+pact to total`,
        `${entry.awakened}+${entry.artifact}+${entry.pact} != ${entry.total}`);
      recordCheck(entry.cap === M7_NON_AWAKENED_CAP_BP || entry.cap === M7_ESCALATION_CAP_BP,
        `escalation row for ${entry.name} uses a frozen cap (2200 or 2800)`, String(entry.cap));
      recordCheck(entry.total <= entry.cap, `escalation row for ${entry.name} stays within its cap`,
        `${entry.total} <= ${entry.cap}`);
    }
    const controlledEscalation = escalationParts[0];
    recordCheck(controlledEscalation !== null && controlledEscalation !== undefined
      && controlledEscalation.name === controlledName
      && controlledEscalation.awakened === 0
      && controlledEscalation.artifact === M7_ARTIFACT_MAX_BAND_BP
      && controlledEscalation.cap === M7_NON_AWAKENED_CAP_BP
      && controlledEscalation.total === M7_ARTIFACT_MAX_BAND_BP + controlledEscalation.pact,
    'controlled actor escalation row shows artifact 600 BP under the 2200 BP cap',
    JSON.stringify(controlledEscalation));
    recordCheck(escalationParts.some((entry) => entry !== null && entry.awakened > 0
      && entry.cap === M7_ESCALATION_CAP_BP),
    'at least one escalation row shows an awakened bonus under the 2800 BP cap',
    JSON.stringify(escalationParts));
    recordCheck(breakthroughUi.capHint === localizeM7Text('m7.breakthroughs.escalationCapHint', {
      awakenedCap: M7_ESCALATION_CAP_BP,
      nonAwakenedCap: M7_NON_AWAKENED_CAP_BP,
    }), 'escalation cap hint stays visible with 2800/2200', breakthroughUi.capHint);
    recordCheck(breakthroughUi.rules === localizeM7Text('m7.breakthroughs.rules', {
      maxBeings: M7_MAX_AWAKENED_BEINGS,
      decay: M7_AWAKENED_DECAY_START_MONTHS,
      end: M7_AWAKENED_END_MONTHS,
    }), 'breakthrough rules line stays visible with 6/60/120', breakthroughUi.rules);
    assertNoRawIds(breakthroughUi, 'awakened escalation');
    report.observed.awakened = {
      month: currentMonth,
      firstDetectedMonth: report.observed.breakthroughFirstMonth ?? currentMonth,
      records: breakthroughUi.breakthroughRows.map((row) => ({
        breakthroughId: row.breakthroughId,
        title: row.title,
        status: row.status,
        achieved: row.achieved,
        wear: row.wear,
        effective: row.effective,
      })),
      escalationRows: breakthroughUi.escalationRows,
      capHint: breakthroughUi.capHint,
    };
    await captureStep(page, artifactDirectory, date, worldId, 12, 'awakened-escalation', {
      testId: 'm7-breakthroughs',
      block: 'start',
      offsetY: -24,
    });

    /* Step 13: save -> reload -> reopen keeps the whole view and export */
    const finalSummary = await readM7Summary(page);
    report.month = finalSummary.month;
    report.revision = finalSummary.revision;
    await waitForM7Idle(page);
    await page.locator('[data-testid="m7-save"]').click();
    const savedStatus = localizeM7Text('m7.status.saved', { revision: finalSummary.revision });
    await page.waitForFunction((statusText) => {
      const status = document.querySelector('[data-testid="m7-status"]');
      const advance = document.querySelector('[data-testid="m7-advance"]');
      return (status?.textContent ?? '').trim() === statusText
        && status?.getAttribute('data-tone') === 'good'
        && advance instanceof HTMLButtonElement && !advance.disabled;
    }, savedStatus, { timeout: 240_000 });
    recordCheck((await textOf(page, 'm7-status')) === savedStatus,
      'save confirms the stored revision in zh-CN', await textOf(page, 'm7-status'));
    const snapshotBeforeReload = viewSnapshot(await readUi(page));
    const preReloadExport = await exportM7World(page);
    recordCheck(preReloadExport.archive.state.revision === finalSummary.revision
      && preReloadExport.archive.state.clock.monthIndex === finalSummary.month,
    'pre-reload export matches the saved month and revision');
    const checksumBeforeReload = preReloadExport.archive.checksum;

    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-testid="m7-entry"]').waitFor({ state: 'visible', timeout: 60_000 });
    const reloadedTitle = await page.title();
    recordCheck(reloadedTitle === M7_PRODUCT_TITLE,
      'document.title stays the stable product name after reload', reloadedTitle);
    const prefilledWorldId = await page.locator('[data-testid="m7-world-id"]').inputValue();
    recordCheck(prefilledWorldId === worldId,
      'M7 entry prefills the last stored world id after reload', prefilledWorldId);
    recordCheck(await page.locator('[data-testid="m7-seed"]').inputValue() === M7_SMOKE_SEED,
      'M7 entry seed still defaults to m7-campaign-1 after reload');
    await page.locator('[data-testid="m7-load"]').click();
    await page.locator('[data-testid="m7-view"]').waitFor({ state: 'visible', timeout: 300_000 });
    await waitForM7Ready(page);
    const reopenedSummary = await readM7Summary(page);
    recordCheck(reopenedSummary.month === snapshotBeforeReload.month
      && reopenedSummary.revision === snapshotBeforeReload.revision,
    'reopened world preserves month and revision',
    `${reopenedSummary.month}/${reopenedSummary.revision} vs ${snapshotBeforeReload.month}/${snapshotBeforeReload.revision}`);
    const snapshotAfterReload = viewSnapshot(await readUi(page));
    recordCheck(JSON.stringify(snapshotAfterReload) === JSON.stringify(snapshotBeforeReload),
      'reopened world preserves every rendered M7 section, artifact provenance, awakened row and history row',
      `before=${JSON.stringify(snapshotBeforeReload).length} after=${JSON.stringify(snapshotAfterReload).length}`);
    const reopenedExport = await exportM7World(page);
    recordCheck(reopenedExport.archive.checksum === checksumBeforeReload,
      'reopened export preserves the canonical state checksum',
      `${reopenedExport.archive.checksum} vs ${checksumBeforeReload}`);
    recordCheck(JSON.stringify(reopenedExport.archive.state) === JSON.stringify(preReloadExport.archive.state),
      'reopened exported state is byte-for-byte identical to the pre-reload state');
    await page.setViewportSize(MOBILE_VIEWPORT);
    await assertControlsWithinViewport(page, VIEW_KEY_CONTROLS, 'reopened mobile');
    await assertKeyboardFocusVisible(page, 'm7-advance', 'reopened mobile');
    await assertKeyboardFocusVisible(page, 'm7-save', 'reopened mobile');
    await assertKeyboardFocusVisible(page, 'm7-history-scroll', 'reopened mobile');
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await assertKeyboardFocusVisible(page, 'm7-advance', 'reopened desktop');
    await assertKeyboardFocusVisible(page, 'm7-save', 'reopened desktop');
    await assertKeyboardFocusVisible(page, 'm7-history-scroll', 'reopened desktop');
    await assertDisabledReasonsZh(page, 'reopened supernatural');
    assertNoRawIds(snapshotAfterReload, 'reopened supernatural');
    report.observed.saveReopen = {
      savedRevision: finalSummary.revision,
      month: finalSummary.month,
      checksumBeforeReload,
      checksumAfterReopen: reopenedExport.archive.checksum,
      exportBytes: Buffer.byteLength(preReloadExport.outputText, 'utf8'),
      stateBytes: Buffer.byteLength(JSON.stringify(preReloadExport.archive.state), 'utf8'),
      reopenedSnapshotBytes: JSON.stringify(snapshotAfterReload).length,
    };
    await captureStep(page, artifactDirectory, date, worldId, 13, 'save-reload-reopen', {
      testId: 'm7-world-summary',
      block: 'start',
      offsetY: -24,
    });

    const summaryProblems = validateM7SmokeSummary(buildM7SmokeSummary(report));
    recordCheck(summaryProblems.length === 0, 'generated smoke summary passes its own contract validation',
      summaryProblems.join('; '));
    recordCheck(errors.length === 0, 'no browser page or console errors across the M7 flow', errors.join(' | '));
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
  let args: M7SmokeArgs | null = null;
  try {
    args = parseM7SmokeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (args?.help === true) {
    console.log(M7_SMOKE_HELP);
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
