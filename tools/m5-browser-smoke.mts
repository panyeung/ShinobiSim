import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { IDBFactory } from 'fake-indexeddb';

import { findBrowser } from './chrome-path.mjs';
import { openM5SaveStore } from '../src/persistence/m5Store';
import { createM5ContentRegistry } from '../src/simulation/core/m5Content';
import { M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP, type M5WorldState } from '../src/simulation/core/m5Types';
import { M5EngineService } from '../src/workers/m5EngineService';

const root = process.cwd();
const baseUrl = 'http://127.0.0.1';
const DESKTOP_VIEWPORT = { width: 1280, height: 900 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
const SMOKE_SEED = 'm5-campaign-1';
const SMOKE_PROFESSION_ID = 'shinobi-m5:profession-4';
const SMOKE_PROFESSION_LABEL = '学者';
const TRAVEL_TARGET_PROVINCE_ID = 'shinobi-m1:location-river-crossing';
const BIRTH_TEMPLATE_ID = 'shinobi-m5:character-01';
const BIRTH_LOCATION_ID = 'shinobi-m1:location-hidden-leaf';
const CONTRACT_TARGET_PROVINCE_ID = 'shinobi-m1:location-training-ground';
const CONTRACT_ISSUER_SETTLEMENT_ID = 'shinobi-m3:settlement-s4';
const CONTRACT_ISSUER_OFFICE_ID = 'shinobi-m3:office-authority-s4';
const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const EXPECTED_CONTENT_COUNTS = [
  ['m5-content-named-npcs', '在世具名角色：72'],
  ['m5-content-clans', '家族：4'],
  ['m5-content-settlements', '定居点：6'],
  ['m5-content-bloodlines', '血脉：4'],
  ['m5-content-techniques', '技术：15'],
  ['m5-content-professions', '初始职业：4'],
] as const;
const ENTRY_KEY_CONTROLS = [
  'm5-profession',
] as const;
const KEY_CONTROLS = [
  'm5-save',
  'm5-export',
  'm5-import',
  'm5-back',
  'm5-advance-months',
  'm5-advance',
  'm5-train-skill',
  'm5-train',
  'm5-travel-destination',
  'm5-travel',
  'm5-contract-select',
  'm5-accept-contract',
  'm5-fight-mode',
  'm5-start-combat',
  'm5-teach-mode',
  'm5-teach-other',
  'm5-teach-skill',
  'm5-teach',
  'm5-sandbox-input',
  'm5-sandbox-apply',
  'm5-history-open',
  'm5-history-type',
  'm5-history-apply',
  'm5-history-scroll',
  'm5-history-bio-select',
  'm5-history-bio-open',
] as const;

type ViewportKind = 'desktop' | 'mobile';

interface AssertionRecord {
  readonly name: string;
  readonly ok: boolean;
}

interface StepRecord {
  readonly step: string;
  readonly name: string;
  readonly passed: boolean;
}

interface SmokeReport {
  seed: string;
  worldId: string;
  month: number;
  revision: number;
  steps: StepRecord[];
  assertions: AssertionRecord[];
  screenshots: string[];
  observed: Record<string, unknown>;
  staging: Record<string, unknown>;
  unverified: string[];
}

interface PreservedSnapshot {
  readonly world: Record<string, string>;
  readonly content: string;
  readonly characterFacts: Record<string, string>;
  readonly characterPanel: string;
  readonly contracts: string;
  readonly biography: string;
  readonly clanContent: string;
  readonly leadership: string;
  readonly sandbox: Record<string, string>;
  readonly events: string;
  readonly history: Record<string, unknown>;
}

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function m5ArtifactDirName(date: string): string {
  return `m5-playtest-${date}`;
}

export function m5ScreenshotName(
  worldId: string,
  step: number,
  slug: string,
  viewport: ViewportKind,
): string {
  const suffix = viewport === 'desktop' ? 'desktop' : 'mobile-390x844';
  return `${worldId}-${String(step).padStart(2, '0')}-${slug}-${suffix}.png`;
}

const report: SmokeReport = {
  seed: SMOKE_SEED,
  worldId: '',
  month: 0,
  revision: 0,
  steps: [],
  assertions: [],
  screenshots: [],
  observed: {},
  staging: {
    note: 'The fresh M5 world is created from the normal entry with seed m5-campaign-1. The M5 UI exposes neither create_contract nor create_birth controls. Before the shortened-lifespan death/succession step, a staged portable archive derived from the same naturally played world adds one child heir via the real create_birth command and one open contract via the real create_contract command; the archive is imported through the normal M5 import file control into a fresh browser storage partition. All other actions (training, travel, avoid conflict, combat, teaching including choosing 马遥 from the normal candidate list, sandbox setting, saving, reloading, exporting/importing, history browsing and biographies) use the normal UI. Steps 18-19 then kill the controlled character on the untouched natural world through the pure UI with the taught disciple alive, proving disciple succession without staged import or create_birth. In the fresh storage partition, the UI is entered with a disposable seed before importing the exported archive because the M5 import control only mounts inside the M5 view.',
  },
  unverified: [
    'Contract acceptance and create_birth child-heir inheritance still rely on staged create_contract/create_birth commands on a portable archive derived from the natural world and imported through the normal UI import control; the M5 UI has no create_contract or create_birth control. Pure-UI disciple succession is covered separately in steps 18-19 without staging.',
    'The shortened lifespan scenario uses sandbox lifespanScaleBp=2500 via set_sandbox_settings (standard 10000 rules untouched); standard-lifespan aging/death is not exercised in this browser smoke.',
    'A fresh storage partition has no M5 view until a world exists, so the export/import fresh-partition check first enters M5 with a disposable seed and then imports the exported archive; reference snapshots exclude the stored-world list.',
    'Three-generation standard-lifespan campaign and multi-seed history comparison are outside this browser smoke (covered by M5-22 sibling/acceptance cards if present).',
    'Non-Chromium browsers, physical touch devices, screen readers, and cached-offline behavior are not exercised by this smoke.',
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
  console.log(`M5 smoke step ${label}-${name} PASS`);
}

function recordFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const last = report.assertions.at(-1);
  if (!last || last.ok) report.assertions.push({ name: `unexpected failure: ${message}`, ok: false });
  console.log(`FAIL: ${message}`);
}

function printSummary(): void {
  const passed = report.assertions.filter((entry) => entry.ok).length;
  const failed = report.assertions.length - passed;
  const summary = {
    kind: 'm5-browser-smoke-summary',
    seed: report.seed,
    worldId: report.worldId,
    month: report.month,
    revision: report.revision,
    steps: report.steps,
    assertions: {
      total: report.assertions.length,
      passed,
      failed,
      failures: report.assertions.filter((entry) => !entry.ok).map((entry) => entry.name),
      log: report.assertions.map((entry) => `${entry.ok ? 'PASS' : 'FAIL'} ${entry.name}`),
    },
    screenshots: report.screenshots,
    observed: report.observed,
    staging: report.staging,
    unverified: report.unverified,
  };
  console.log('M5_SMOKE_SUMMARY_JSON_BEGIN');
  console.log(JSON.stringify(summary, null, 2));
  console.log('M5_SMOKE_SUMMARY_JSON_END');
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function archiveEventPayload(event: { readonly payload?: unknown }): Record<string, unknown> {
  const payload = event.payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  })).then((metrics) => {
    recordCheck(metrics.scrollWidth <= metrics.innerWidth,
      `${label}: no horizontal overflow (${metrics.scrollWidth} <= ${metrics.innerWidth})`,
      `scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`);
  });
}

async function textOf(page: Page, testId: string): Promise<string> {
  return (await page.locator(`[data-testid="${testId}"]`).first().textContent() ?? '').trim();
}

async function attrOf(page: Page, testId: string, attribute: string): Promise<string> {
  return await page.locator(`[data-testid="${testId}"]`).first().getAttribute(attribute) ?? '';
}

async function waitForIdle(page: Page, timeout = 180_000): Promise<void> {
  await page.waitForFunction(() => {
    const save = document.querySelector('[data-testid="m5-save"]');
    const world = document.querySelector('[data-testid="m5-summary-world-id"]');
    return save instanceof HTMLButtonElement && !save.disabled
      && world !== null && (world.getAttribute('data-world-id') ?? '').startsWith('world_');
  }, undefined, { timeout });
}

async function waitForStatusText(page: Page, pattern: RegExp, timeout = 180_000): Promise<string> {
  await page.waitForFunction((source) => {
    const text = document.querySelector('[data-testid="m5-status"]')?.textContent ?? '';
    return new RegExp(source).test(text);
  }, pattern.source, { timeout });
  return await textOf(page, 'm5-status');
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

async function assertControlsWithinViewport(page: Page, controls: readonly string[], label: string): Promise<void> {
  const width = await page.evaluate(() => window.innerWidth);
  for (const testId of controls) {
    const locator = page.locator(`[data-testid="${testId}"]`).first();
    const count = await locator.count();
    recordCheck(count === 1, `${label}: ${testId} is present`, `count=${count}`);
    const box = await locator.boundingBox();
    recordCheck(box !== null && box.width > 0 && box.height > 0,
      `${label}: ${testId} is visible`, JSON.stringify(box));
    recordCheck(box !== null && box.x >= -1 && box.x + box.width <= width + 1,
      `${label}: ${testId} stays within the ${width}px viewport`,
      JSON.stringify({ box, width }));
  }
}

async function assertKeyControlsWithinViewport(page: Page, label: string): Promise<void> {
  await assertControlsWithinViewport(page, KEY_CONTROLS, label);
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
  dateDirectory: string,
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
  }
  const label = `${slug} ${viewport} ${size.width}x${size.height}`;
  await assertNoHorizontalOverflow(page, label);
  const filename = m5ScreenshotName(worldId, step, slug, viewport);
  await page.screenshot({ path: join(artifactDirectory, filename), fullPage: false });
  const relative = `artifacts/${dateDirectory}/${filename}`;
  if (!report.screenshots.includes(relative)) report.screenshots.push(relative);
}

async function captureStep(
  page: Page,
  artifactDirectory: string,
  dateDirectory: string,
  worldId: string,
  step: number,
  slug: string,
  focus?: CaptureFocus,
): Promise<void> {
  await captureViewport(page, artifactDirectory, dateDirectory, worldId, step, slug, 'desktop', focus);
  await captureViewport(page, artifactDirectory, dateDirectory, worldId, step, slug, 'mobile', focus);
  await page.setViewportSize(DESKTOP_VIEWPORT);
  recordStep(step, slug);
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

async function selectByLabel(page: Page, testId: string, label: string): Promise<string> {
  const value = await page.locator(`[data-testid="${testId}"] option`).evaluateAll((options, target) => {
    const match = options.find((option) => (option.textContent ?? '').trim() === target);
    return match instanceof HTMLOptionElement ? match.value : null;
  }, label);
  assertCondition(value !== null, `Option "${label}" is unavailable in ${testId}`);
  await page.locator(`[data-testid="${testId}"]`).selectOption(value);
  return value;
}

async function optionValues(page: Page, testId: string): Promise<string[]> {
  return await page.locator(`[data-testid="${testId}"] option`).evaluateAll((options) =>
    options.map((option) => (option as HTMLOptionElement).value));
}

async function waitForTeachDecision(page: Page, timeout = 30_000): Promise<boolean> {
  await page.waitForFunction(() => {
    const reason = (document.querySelector('[data-testid="m5-teach-reason"]')?.textContent ?? '').trim();
    const button = document.querySelector('[data-testid="m5-teach"]');
    if (!(button instanceof HTMLButtonElement)) return false;
    if (!button.disabled) return true;
    return reason.length > 0
      && !reason.includes('正在处理其他操作')
      && !reason.includes('正在读取所选角色信息')
      && !reason.includes('正在刷新世界数据');
  }, undefined, { timeout });
  return await page.locator('[data-testid="m5-teach"]').isEnabled();
}

async function readFacts(page: Page, containerTestId: string): Promise<Record<string, string>> {
  return await page.locator(`[data-testid="${containerTestId}"] dl.facts`).first().evaluate((list) => {
    const facts: Record<string, string> = {};
    const children = Array.from(list.children);
    for (let index = 0; index < children.length - 1; index += 1) {
      const term = children[index];
      const definition = children[index + 1];
      if (term?.tagName !== 'DT' || definition?.tagName !== 'DD') continue;
      facts[(term.textContent ?? '').trim()] = (definition.textContent ?? '').trim();
    }
    return facts;
  });
}

async function readHistoryMeta(page: Page): Promise<Record<string, string>> {
  return {
    text: await textOf(page, 'm5-history-meta'),
    total: await attrOf(page, 'm5-history-meta', 'data-total'),
    floor: await attrOf(page, 'm5-history-meta', 'data-floor'),
    head: await attrOf(page, 'm5-history-meta', 'data-head'),
    unavailable: await attrOf(page, 'm5-history-meta', 'data-unavailable'),
  };
}

async function openBiographyFor(page: Page, characterName: string): Promise<string> {
  await selectByLabel(page, 'm5-history-bio-select', characterName);
  await page.locator('[data-testid="m5-history-bio-open"]').click();
  await page.waitForFunction((name) => {
    const status = document.querySelector('[data-testid="m5-history-bio-status"]');
    const biography = document.querySelector('[data-testid="m5-history-biography"]');
    return status?.getAttribute('data-tone') === 'good'
      && (status.textContent ?? '').includes('已加载')
      && (biography?.textContent ?? '').includes(`人物：${name}`);
  }, characterName, { timeout: 60_000 });
  return await textOf(page, 'm5-history-biography');
}

async function openAllHistoryPage(page: Page): Promise<void> {
  await page.locator('[data-testid="m5-history-type"]').selectOption('');
  await page.locator('[data-testid="m5-history-apply"]').click();
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m5-history-status"]');
    return status?.getAttribute('data-tone') === 'good'
      && (status.textContent ?? '').includes('已从完整档案加载');
  }, undefined, { timeout: 60_000 });
}

async function captureSnapshot(page: Page, actorName: string): Promise<PreservedSnapshot> {
  await openAllHistoryPage(page);
  const historyMeta = await readHistoryMeta(page);
  const pageLabel = await textOf(page, 'm5-history-page-label');
  const firstRows = await page.locator('[data-testid="m5-history-events"] tr').evaluateAll((rows) =>
    rows.map((row) => ({
      sequence: (row as HTMLTableRowElement).dataset.sequence ?? '',
      eventType: (row as HTMLTableRowElement).dataset.eventType ?? '',
    })));
  const biography = await openBiographyFor(page, actorName);
  return {
    world: {
      worldId: await attrOf(page, 'm5-summary-world-id', 'data-world-id'),
      seed: await textOf(page, 'm5-summary-seed'),
      revision: await textOf(page, 'm5-summary-revision'),
      month: await textOf(page, 'm5-summary-month'),
      calendar: await textOf(page, 'm5-summary-calendar'),
      controlled: await textOf(page, 'm5-summary-controlled'),
      origin: await textOf(page, 'm5-summary-origin'),
      engineVersion: await textOf(page, 'm5-summary-engine-version'),
      schemaVersion: await textOf(page, 'm5-summary-schema-version'),
      contentHash: await textOf(page, 'm5-summary-content-hash'),
    },
    content: await textOf(page, 'm5-content-summary'),
    characterFacts: await readFacts(page, 'm5-character-content'),
    characterPanel: await textOf(page, 'm5-character-content'),
    contracts: await textOf(page, 'm5-contracts'),
    biography,
    clanContent: await textOf(page, 'm5-clan-content'),
    leadership: await textOf(page, 'm5-leadership-history'),
    sandbox: {
      current: await textOf(page, 'm5-sandbox-current'),
      standard: await attrOf(page, 'm5-sandbox-current', 'data-standard'),
      tag: await textOf(page, 'm5-sandbox-tag'),
      nonstandard: await textOf(page, 'm5-sandbox-nonstandard'),
      change: await textOf(page, 'm5-sandbox-change'),
    },
    events: await textOf(page, 'm5-events'),
    history: {
      meta: historyMeta,
      pageLabel,
      firstRows,
    },
  };
}

function assertPreserved(label: string, expected: PreservedSnapshot, actual: PreservedSnapshot): void {
  const aspects: Array<[string, unknown, unknown]> = [
    ['world summary', expected.world, actual.world],
    ['content summary', expected.content, actual.content],
    ['health & character facts', expected.characterFacts, actual.characterFacts],
    ['character panel', expected.characterPanel, actual.characterPanel],
    ['contracts', expected.contracts, actual.contracts],
    ['relationships & teaching biography', expected.biography, actual.biography],
    ['clan & leadership', { clan: expected.clanContent, leadership: expected.leadership }, { clan: actual.clanContent, leadership: actual.leadership }],
    ['sandbox settings', expected.sandbox, actual.sandbox],
    ['archive history', expected.history, actual.history],
    ['event feed', expected.events, actual.events],
  ];
  for (const [name, left, right] of aspects) {
    const leftJson = JSON.stringify(left);
    const rightJson = JSON.stringify(right);
    recordCheck(leftJson === rightJson, `${label}: ${name} preserved`,
      leftJson === rightJson ? undefined : `expected=${leftJson} actual=${rightJson}`);
  }
}

async function restageStoredWorld(
  factory: IDBFactory,
  dbName: string,
  registry: ReturnType<typeof createM5ContentRegistry>,
  worldId: string,
  mutate: (state: M5WorldState) => void,
): Promise<void> {
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000_000 });
  try {
    const loaded = await store.loadM5(worldId, registry);
    if (loaded.status !== 'loaded' && loaded.status !== 'recovered') {
      throw new Error(`Could not load staged M5 world: ${loaded.status}`);
    }
    const staged = structuredClone(loaded.state);
    mutate(staged);
    await store.save(staged, loaded.history.events, registry, {
      expectedPreviousRevision: loaded.state.revision,
    });
  } finally {
    store.close();
  }
}

interface StagedFixture {
  readonly text: string;
  readonly worldId: string;
  readonly actorId: string;
  readonly heirId: string;
  readonly contractId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly birthCommandId: string;
  readonly contractCommandId: string;
}

async function stageContractAndHeir(exportedText: string): Promise<StagedFixture> {
  const parsed = JSON.parse(exportedText) as {
    state?: {
      worldId?: unknown;
      politics?: { controlledCharacterId?: unknown };
    };
  };
  const worldId = parsed.state?.worldId;
  const actorId = parsed.state?.politics?.controlledCharacterId;
  assertCondition(typeof worldId === 'string' && worldId.length > 0, 'Exported archive has no world id');
  assertCondition(typeof actorId === 'string' && actorId.length > 0, 'Exported archive has no controlled character id');
  const registry = createM5ContentRegistry();
  const factory = new IDBFactory();
  const dbName = `m5-browser-smoke-stage-${process.pid}-${Date.now()}`;
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000_000 });
  const service = new M5EngineService({ store, registry });
  try {
    const imported = await service.importPortable(exportedText);
    assertCondition(imported.worldId === worldId, 'Staged import did not preserve the world id');
    const birthCommandId = `m5-smoke-stage-birth-${String(imported.revision)}`;
    const birthResult = await service.execute({
      commandId: birthCommandId,
      actorId,
      expectedRevision: imported.revision,
      kind: 'create_birth',
      payload: {
        templateId: BIRTH_TEMPLATE_ID,
        locationId: BIRTH_LOCATION_ID,
        biologicalParentIds: [actorId],
        socialParentIds: [],
      },
    });
    assertCondition(birthResult.status === 'applied',
      `Staged create_birth failed: ${birthResult.status === 'rejected' ? `${birthResult.code}: ${birthResult.message}` : birthResult.status}`);
    const bornEvent = birthResult.events.find((event) => event.type === 'character_born');
    const heirId = archiveEventPayload(bornEvent ?? {}).characterId;
    assertCondition(typeof heirId === 'string' && heirId.length > 0, 'Staged create_birth emitted no heir id');

    const afterBirth = await service.load(worldId);
    const issuerOffice = afterBirth.politics.offices.find((office) =>
      String(office.officeId) === CONTRACT_ISSUER_OFFICE_ID);
    const issuerId = issuerOffice?.holderId;
    assertCondition(issuerId !== null && issuerId !== undefined, 'Contract issuer office has no holder');
    await restageStoredWorld(factory, dbName, registry, worldId, (state) => {
      state.politics.controlledCharacterId = issuerId;
    });
    const issuerState = await service.load(worldId);
    const issuerAccount = issuerState.economy.accounts.find((account) =>
      account.kind === 'settlement'
      && account.settlementId === CONTRACT_ISSUER_SETTLEMENT_ID
      && account.resourceId === CURRENCY_RESOURCE_ID);
    assertCondition(issuerAccount !== undefined, 'Contract issuer account was not found');
    const contractCommandId = `m5-smoke-stage-contract-${String(issuerState.revision)}`;
    const contractResult = await service.execute({
      commandId: contractCommandId,
      actorId: issuerId,
      expectedRevision: issuerState.revision,
      kind: 'create_contract',
      payload: {
        actingCharacterId: issuerId,
        issuerAccountId: issuerAccount.accountId,
        objective: { kind: 'reach_province', targetProvinceId: CONTRACT_TARGET_PROVINCE_ID },
        deadlineMonthIndex: issuerState.clock.monthIndex + 90,
        rewardResourceId: CURRENCY_RESOURCE_ID,
        rewardQuantity: 1,
      },
    });
    assertCondition(contractResult.status === 'applied',
      `Staged create_contract failed: ${contractResult.status === 'rejected' ? `${contractResult.code}: ${contractResult.message}` : contractResult.status}`);
    const createdEvent = contractResult.events.find((event) => event.type === 'contract_created');
    const contractId = archiveEventPayload(createdEvent ?? {}).contractId;
    assertCondition(typeof contractId === 'string' && contractId.length > 0, 'Staged create_contract emitted no contract id');

    await restageStoredWorld(factory, dbName, registry, worldId, (state) => {
      state.politics.controlledCharacterId = actorId as M5WorldState['politics']['controlledCharacterId'];
    });
    const restored = await service.load(worldId);
    const text = await service.exportPortable(worldId);
    return {
      text,
      worldId,
      actorId,
      heirId,
      contractId,
      revision: restored.revision,
      monthIndex: restored.clock.monthIndex,
      birthCommandId,
      contractCommandId,
    };
  } finally {
    service.close();
  }
}

async function enterM5ViaCreate(page: Page, seed: string, professionId?: string): Promise<void> {
  await page.locator('[data-testid="m5-seed"]').fill(seed);
  if (professionId !== undefined) {
    await page.locator('[data-testid="m5-profession"]').selectOption(professionId);
  }
  await page.locator('[data-testid="m5-create"]').click();
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m5-character-name"]').waitFor({ state: 'visible' });
  await waitForIdle(page);
}

async function enterM5ViaImport(page: Page, archiveText: string, expectedWorldId: string, expectedRevision: number): Promise<void> {
  await enterM5ViaCreate(page, `m5-smoke-entry-${Date.now()}`);
  await page.locator('[data-testid="m5-import-file"]').setInputFiles({
    name: 'm5-smoke-import.json',
    mimeType: 'application/json',
    buffer: Buffer.from(archiveText, 'utf8'),
  });
  await page.waitForFunction(({ worldId, revision }) => {
    const status = document.querySelector('[data-testid="m5-status"]')?.textContent ?? '';
    const summaryWorld = document.querySelector('[data-testid="m5-summary-world-id"]')?.getAttribute('data-world-id') ?? '';
    const summaryRevision = document.querySelector('[data-testid="m5-summary-revision"]')?.textContent ?? '';
    return status.includes(`已导入世界，修订版 ${revision}`)
      && !status.includes('world_')
      && summaryWorld === worldId
      && summaryRevision === String(revision);
  }, { worldId: expectedWorldId, revision: expectedRevision }, { timeout: 180_000 });
  await waitForIdle(page);
}

async function reopenWorldViaEntry(page: Page, worldId: string): Promise<void> {
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'detached' }).catch(() => undefined);
  await page.locator('[data-testid="m5-world-id"]').waitFor({ state: 'visible' });
  const prefilled = await page.locator('[data-testid="m5-world-id"]').inputValue();
  recordCheck(prefilled === worldId, 'm5 entry prefills the last stored world id after reload',
    `prefilled=${prefilled}, expected=${worldId}`);
  await page.locator('[data-testid="m5-world-id"]').fill(worldId);
  await page.locator('[data-testid="m5-load"]').click();
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m5-character-name"]').waitFor({ state: 'visible' });
  await page.waitForFunction((expected) => {
    return (document.querySelector('[data-testid="m5-summary-world-id"]')?.getAttribute('data-world-id') ?? '') === expected;
  }, worldId, { timeout: 120_000 });
  await waitForIdle(page);
}

async function advanceOneMonth(page: Page, expectedMonthLabel: string): Promise<void> {
  await page.locator('[data-testid="m5-advance-months"]').selectOption('1');
  await page.locator('[data-testid="m5-advance"]').click();
  await waitForStatusText(page, /已推进 1 个月/);
  await waitForIdle(page);
  await page.waitForFunction((expected) => {
    return (document.querySelector('[data-testid="m5-summary-month"]')?.textContent ?? '') === expected;
  }, expectedMonthLabel, { timeout: 120_000 });
  recordCheck(await textOf(page, 'm5-summary-month') === expectedMonthLabel,
    `advance reaches ${expectedMonthLabel}`);
}

async function advanceUntilControlledDeath(page: Page): Promise<{ chunks: number; statusText: string }> {
  for (let chunk = 1; chunk <= 6; chunk += 1) {
    await waitForIdle(page);
    await page.locator('[data-testid="m5-advance-months"]').selectOption('12');
    await page.locator('[data-testid="m5-advance"]').click();
    await page.waitForFunction(() => {
      const status = document.querySelector('[data-testid="m5-status"]');
      const text = status?.textContent ?? '';
      const tone = status?.getAttribute('data-tone');
      return text.includes('已暂停') || text.includes('已推进 12 个月') || tone === 'bad';
    }, undefined, { timeout: 360_000 });
    await waitForIdle(page);
    const statusText = await textOf(page, 'm5-status');
    const tone = await page.locator('[data-testid="m5-status"]').getAttribute('data-tone');
    recordCheck(tone !== 'bad', `advance chunk ${chunk} did not fail`, statusText);
    if (statusText.includes('已暂停')) {
      recordCheck(statusText.includes('受控角色死亡'),
        `advance chunk ${chunk} paused on controlled character death`, statusText);
      return { chunks: chunk, statusText };
    }
  }
  throw new Error('Controlled character did not die within 72 advanced months at the shortened lifespan setting');
}

async function main(): Promise<void> {
  const dateDirectory = m5ArtifactDirName(formatLocalDate());
  const artifactDirectory = join(root, 'artifacts', dateDirectory);
  await mkdir(artifactDirectory, { recursive: true });
  const port = Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `${baseUrl}:${port}/`;
  const server = spawn(process.execPath, [
    'node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  const errors: string[] = [];

  try {
    await waitForPreview(url);
    const browserPath = findBrowser();
    assertCondition(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    const headless = process.env.M5_HEADLESS !== '0';
    report.observed.environment = {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      chromePath: browserPath,
      headless,
      browserBinaryNote: browserPath.includes('Brave') ? 'Brave (Chromium-compatible) selected via CHROME_PATH because no Chrome/Edge binary is installed on this host' : undefined,
    };
    browser = await chromium.launch({
      executablePath: browserPath,
      headless,
      args: ['--disable-webgl'],
    });

    /* ------------------------------------------------------------------- */
    /* Context A: fresh production-entry world + natural player loop       */
    /* ------------------------------------------------------------------- */
    const contextA: BrowserContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const pageA = await contextA.newPage();
    attachErrorCollection(pageA, 'contextA', errors);
    await pageA.goto(url, { waitUntil: 'load' });
    const webglAvailable = await pageA.evaluate(() => {
      const canvas = document.createElement('canvas');
      return Boolean(canvas.getContext('webgl') || canvas.getContext('webgl2'));
    });
    recordCheck(!webglAvailable, 'M5 browser smoke runs without WebGL');

    await pageA.locator('[data-testid="m5-seed"]').fill(SMOKE_SEED);
    const professionSelect = pageA.locator('[data-testid="m5-profession"]');
    recordCheck(await professionSelect.inputValue() === '', 'starting profession selector defaults to none');
    const professionOptions = await professionSelect.locator('option').evaluateAll((options) =>
      options.map((option) => `${(option as HTMLOptionElement).value}=${(option.textContent ?? '').trim()}`));
    recordCheck(professionOptions.join('|') === [
      '=无（默认）',
      'shinobi-m5:profession-1=忍者',
      'shinobi-m5:profession-2=教师',
      'shinobi-m5:profession-3=匠人',
      'shinobi-m5:profession-4=学者',
    ].join('|'), 'starting profession selector offers default plus four professions', professionOptions.join('|'));
    await assertControlsWithinViewport(pageA, ENTRY_KEY_CONTROLS, 'entry desktop');
    await assertKeyboardFocusVisible(pageA, 'm5-profession', 'entry desktop');
    await pageA.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(pageA, 'entry mobile 390x844');
    await assertControlsWithinViewport(pageA, ENTRY_KEY_CONTROLS, 'entry mobile');
    await pageA.setViewportSize(DESKTOP_VIEWPORT);
    await enterM5ViaCreate(pageA, SMOKE_SEED, SMOKE_PROFESSION_ID);
    const worldId = await attrOf(pageA, 'm5-summary-world-id', 'data-world-id');
    recordCheck(/^world_[a-f0-9]+$/.test(worldId), 'fresh M5 world id is exposed on the summary data attribute', worldId);
    report.worldId = worldId;
    const seed = await textOf(pageA, 'm5-summary-seed');
    recordCheck(seed === SMOKE_SEED, 'fresh world uses seed m5-campaign-1', seed);
    const initialRevision = Number(await textOf(pageA, 'm5-summary-revision'));
    const initialMonthText = await textOf(pageA, 'm5-summary-month');
    recordCheck(initialMonthText === '第 0 月', 'fresh world starts at month 0', initialMonthText);
    recordCheck(initialRevision === 0, 'fresh world starts at revision 0', String(initialRevision));
    report.month = 0;
    report.revision = initialRevision;
    report.observed.initialRevision = initialRevision;
    report.observed.initialMonth = initialMonthText;
    for (const [testId, expected] of EXPECTED_CONTENT_COUNTS) {
      const actual = await textOf(pageA, testId);
      recordCheck(actual === expected, `fresh content summary ${testId} = ${expected}`, actual);
    }
    const actorName = await textOf(pageA, 'm5-character-name');
    report.observed.actorName = actorName;
    recordCheck(actorName.length > 0 && actorName !== '无', 'controlled character name is visible', actorName);
    const initialProfession = await textOf(pageA, 'm5-character-profession');
    recordCheck(initialProfession === SMOKE_PROFESSION_LABEL,
      'selected starting profession is shown on the controlled character', initialProfession);
    report.observed.startingProfession = { professionId: SMOKE_PROFESSION_ID, label: initialProfession };
    const clanBlocks = await pageA.locator('[data-testid="m5-clan-content"] .m5-clan-block').count();
    recordCheck(clanBlocks === 4, 'clan panel lists four clans', String(clanBlocks));
    const leaderLines = await pageA.locator('[data-testid="m5-clan-leader"]').evaluateAll((elements) =>
      elements.map((element) => (element.textContent ?? '').trim()));
    recordCheck(leaderLines.length === 4 && leaderLines.every((line) => line.startsWith('当前首领：')),
      'clan panel shows a leader for each clan', leaderLines.join(' | '));
    recordCheck((await textOf(pageA, 'm5-clan-content')).includes('领导权变更历史'),
      'clan panel exposes leadership change history');
    recordCheck(await textOf(pageA, 'm5-sandbox-tag') === '（标准）', 'fresh sandbox is marked standard');
    recordCheck((await textOf(pageA, 'm5-sandbox-current')).includes('10000'), 'fresh sandbox lifespanScaleBp is 10000');
    recordCheck(await textOf(pageA, 'm5-sandbox-nonstandard') === '', 'fresh sandbox has no non-standard reason');
    const provinces = await pageA.locator('[data-testid="m5-provinces"] li').count();
    recordCheck(provinces === 8, 'map lists eight provinces', String(provinces));
    await assertKeyboardFocusVisible(pageA, 'm5-save', 'fresh desktop');
    await assertKeyboardFocusVisible(pageA, 'm5-train-skill', 'fresh desktop');
    await assertKeyboardFocusVisible(pageA, 'm5-history-open', 'fresh desktop');
    await assertKeyControlsWithinViewport(pageA, 'fresh desktop');
    await pageA.setViewportSize(MOBILE_VIEWPORT);
    await assertKeyControlsWithinViewport(pageA, 'fresh mobile');
    await assertKeyboardFocusVisible(pageA, 'm5-save', 'fresh mobile');
    await assertKeyboardFocusVisible(pageA, 'm5-train-skill', 'fresh mobile');
    await pageA.setViewportSize(DESKTOP_VIEWPORT);
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 1, 'fresh-world');

    /* Step 2: training from the mobile viewport (complete mobile action path) */
    await pageA.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(pageA, 'training mobile 390x844');
    const trainSkills = await optionValues(pageA, 'm5-train-skill');
    recordCheck(trainSkills.includes('taijutsu'), 'controlled character can train taijutsu', trainSkills.join(','));
    await pageA.locator('[data-testid="m5-train-skill"]').selectOption('taijutsu');
    recordCheck(await pageA.locator('[data-testid="m5-train"]').isEnabled(), 'mobile train control is enabled');
    await pageA.locator('[data-testid="m5-train"]').click();
    await waitForStatusText(pageA, /已开始训练：体术/);
    await waitForIdle(pageA);
    await pageA.waitForFunction(() =>
      document.querySelector('[data-testid="m5-character-activity"]')?.getAttribute('data-kind') === 'train');
    recordCheck((await textOf(pageA, 'm5-character-activity')).includes('训练 体术'), 'training activity is visible');
    recordCheck((await textOf(pageA, 'm5-train-reason')).includes('受控角色正在进行其他活动'),
      'busy train control explains why it is disabled');
    recordCheck(await pageA.locator('[data-testid="m5-train"]').isDisabled(), 'train is disabled while training');
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 2, 'training-mobile');

    /* Step 3: complete training + save/reload/reopen on the mobile viewport */
    await pageA.setViewportSize(MOBILE_VIEWPORT);
    await advanceOneMonth(pageA, '第 1 月');
    await pageA.waitForFunction(() =>
      document.querySelector('[data-testid="m5-character-activity"]')?.textContent === '空闲');
    recordCheck((await textOf(pageA, 'm5-character-content')).includes('体术：105 点'),
      'natural training raised taijutsu to the 100-XP teaching threshold');
    const monthOneRevision = Number(await textOf(pageA, 'm5-summary-revision'));
    report.observed.afterTraining = { month: 1, revision: monthOneRevision };
    await pageA.locator('[data-testid="m5-save"]').click();
    await waitForStatusText(pageA, /已保存修订版/);
    await waitForIdle(pageA);
    recordCheck(await pageA.locator(`[data-testid="m5-load-world-${worldId}"]`).count() === 1,
      'saved world is listed as a stored world');
    await pageA.reload({ waitUntil: 'load' });
    await reopenWorldViaEntry(pageA, worldId);
    const reopenedMonth = await textOf(pageA, 'm5-summary-month');
    const reopenedRevision = await textOf(pageA, 'm5-summary-revision');
    recordCheck(reopenedMonth === '第 1 月', 'mobile save/reload/reopen preserves month', reopenedMonth);
    recordCheck(reopenedRevision === String(monthOneRevision),
      'mobile save/reload/reopen preserves revision', `${reopenedRevision} vs ${monthOneRevision}`);
    recordCheck((await textOf(pageA, 'm5-character-content')).includes('体术：105 点'),
      'mobile save/reload/reopen preserves trained skill XP');
    recordCheck(await textOf(pageA, 'm5-character-profession') === SMOKE_PROFESSION_LABEL,
      'mobile save/reload/reopen preserves the selected profession',
      await textOf(pageA, 'm5-character-profession'));
    recordCheck(await textOf(pageA, 'm5-character-activity') === '空闲',
      'mobile save/reload/reopen preserves idle state');
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 3, 'mobile-save-reopen');

    /* Step 4: start_free_travel to another province */
    await pageA.setViewportSize(DESKTOP_VIEWPORT);
    const travelSelect = pageA.locator('[data-testid="m5-travel-destination"]');
    recordCheck(await travelSelect.inputValue() === TRAVEL_TARGET_PROVINCE_ID,
      'travel destination defaults to river-crossing');
    await travelSelect.selectOption(TRAVEL_TARGET_PROVINCE_ID);
    recordCheck(await pageA.locator('[data-testid="m5-travel"]').isEnabled(), 'travel control is enabled');
    await pageA.locator('[data-testid="m5-travel"]').click();
    await waitForStatusText(pageA, /已开始前往 河畔渡口 的旅行/);
    await waitForIdle(pageA);
    await pageA.waitForFunction(() =>
      document.querySelector('[data-testid="m5-character-activity"]')?.getAttribute('data-kind') === 'travel');
    recordCheck((await textOf(pageA, 'm5-character-activity')).includes('旅行前往 河畔渡口'),
      'travel activity shows the destination');
    recordCheck((await textOf(pageA, 'm5-character-route')).includes('路线：共 1 段'),
      'travel route summary is visible');
    recordCheck((await textOf(pageA, 'm5-character-route')).includes('预计抵达：第 3 月'),
      'travel expected arrival month is visible');
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 4, 'travel');
    await advanceOneMonth(pageA, '第 2 月');
    await advanceOneMonth(pageA, '第 3 月');
    recordCheck((await textOf(pageA, 'm5-character-content')).includes('河畔渡口'),
      'travel arrival updates the controlled character province');
    recordCheck(await textOf(pageA, 'm5-character-activity') === '空闲',
      'travel arrival returns the controlled character to idle');
    recordCheck((await pageA.locator('[data-testid="m5-events"]').textContent() ?? '').includes('抵达 河畔渡口'),
      'event feed records the arrival event');

    /* Step 5: avoid_conflict on an eligible opponent */
    const avoidButtons = pageA.locator('button[data-testid^="m5-avoid-"]');
    const avoidCount = await avoidButtons.count();
    recordCheck(avoidCount > 0, 'eligible avoid-conflict opponents are listed', String(avoidCount));
    const firstAvoid = avoidButtons.first();
    recordCheck(await firstAvoid.isEnabled(), 'avoid-conflict control is enabled');
    const avoidTestId = await firstAvoid.getAttribute('data-testid');
    await firstAvoid.click();
    await waitForStatusText(pageA, /已避免与/);
    await waitForIdle(pageA);
    await pageA.waitForFunction(() =>
      Array.from(document.querySelectorAll('[data-testid="m5-events"] li'))
        .some((item) => item.getAttribute('data-event-type') === 'conflict_avoided'));
    recordCheck((await textOf(pageA, 'm5-events')).includes('避免冲突'), 'event feed records conflict_avoided');
    recordCheck(await textOf(pageA, 'm5-character-activity') === '空闲',
      'avoid conflict leaves the controlled character idle');
    report.observed.avoidConflictControl = avoidTestId;
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 5, 'avoid-conflict');

    /* Step 6: wait for idle NPCs, then fight via start_combat */
    await advanceOneMonth(pageA, '第 4 月');
    const opponentCheckboxes = pageA.locator('[data-testid="m5-fight-opponents"] input[type="checkbox"]');
    const opponentCount = await opponentCheckboxes.count();
    recordCheck(opponentCount > 0, 'fight opponent choices are available after month 4', String(opponentCount));
    if (await pageA.locator('[data-testid="m5-fight-opponents"] input[type="checkbox"]:checked').count() === 0) {
      await opponentCheckboxes.first().evaluate((element) => (element as HTMLInputElement).click());
    }
    recordCheck(await pageA.locator('[data-testid="m5-fight-opponents"] input[type="checkbox"]:checked').count() >= 1,
      'a fight opponent is selected');
    recordCheck(await pageA.locator('[data-testid="m5-start-combat"]').isEnabled(),
      `fight control is enabled: ${await textOf(pageA, 'm5-fight-reason')}`);
    recordCheck(await pageA.locator('[data-testid="m5-fight-mode"]').inputValue() === 'sparring',
      'fight defaults to a sparring encounter');
    recordCheck(await pageA.locator('[data-testid="m5-fight-objective"]').inputValue() === 'defeat',
      'fight defaults to the defeat objective');
    await pageA.locator('[data-testid="m5-start-combat"]').click();
    await waitForStatusText(pageA, /已提交战斗结算/);
    await waitForIdle(pageA);
    await pageA.waitForFunction(() =>
      Array.from(document.querySelectorAll('[data-testid="m5-events"] li'))
        .some((item) => item.getAttribute('data-event-type') === 'combat_encounter_resolved'));
    recordCheck(await pageA.locator('[data-testid="m5-status"]').getAttribute('data-tone') === 'good',
      'combat command status is good');
    recordCheck((await textOf(pageA, 'm5-events')).includes('战斗结果'), 'event feed records combat_encounter_resolved');
    recordCheck((await textOf(pageA, 'm5-character-content')).includes('生命值'),
      'character panel keeps health visible after combat');
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 6, 'combat', { testId: 'm5-fight-reason', block: 'end' });

    /* Step 7: start_teaching with the player as teacher */
    await pageA.locator('[data-testid="m5-teach-mode"]').selectOption('teacher');
    let teachingReady = false;
    let taughtLearnerId = '';
    let taughtLearnerName = '';
    let taughtSkillId = '';
    for (let attempt = 0; attempt < 4 && !teachingReady; attempt += 1) {
      if (attempt > 0) {
        const nextMonth = 4 + attempt;
        await advanceOneMonth(pageA, `第 ${nextMonth} 月`);
      }
      const teachSkills = await optionValues(pageA, 'm5-teach-skill');
      const teachOptions = await pageA.locator('[data-testid="m5-teach-other"] option').evaluateAll((options) =>
        options.map((option) => ({
          value: (option as HTMLOptionElement).value,
          label: (option.textContent ?? '').trim(),
        })));
      let teachOthers = teachOptions.map((option) => option.value);
      // The default first option (苏晴) dies at month 7 in this seed; choose
      // 马遥 from the same normal UI list because she is still living at the
      // controlled death month (recorded honestly in the observed evidence).
      const preferredLearner = teachOptions.find((option) => option.label.includes('马遥'));
      if (preferredLearner !== undefined) {
        teachOthers = [preferredLearner.value, ...teachOthers.filter((value) => value !== preferredLearner.value)];
      }
      recordCheck(teachOthers.length > 0, `teaching candidates exist at month ${4 + attempt}`, String(teachOthers.length));
      const orderedSkills = ['taijutsu', ...teachSkills.filter((skill) => skill !== 'taijutsu')];
      for (const skill of orderedSkills) {
        if (!teachSkills.includes(skill)) continue;
        await pageA.locator('[data-testid="m5-teach-skill"]').selectOption(skill);
        for (const other of teachOthers) {
          await pageA.locator('[data-testid="m5-teach-other"]').selectOption(other);
          if (await waitForTeachDecision(pageA)) {
            teachingReady = true;
            taughtLearnerId = other;
            taughtLearnerName = (teachOptions.find((option) => option.value === other)?.label ?? other)
              .replace(/（.*$/, '');
            taughtSkillId = skill;
            break;
          }
        }
        if (teachingReady) break;
      }
    }
    recordCheck(teachingReady, 'player can start teaching as teacher through the normal UI',
      `reason=${await textOf(pageA, 'm5-teach-reason')}`);
    recordCheck(taughtLearnerName.includes('马遥'),
      'pure-UI teaching selected 马遥 from the normal candidate list', taughtLearnerName);
    await pageA.locator('[data-testid="m5-teach"]').click();
    await waitForStatusText(pageA, /已开始教学：/);
    await waitForIdle(pageA);
    await pageA.waitForFunction(() =>
      document.querySelector('[data-testid="m5-character-activity"]')?.getAttribute('data-kind') === 'teach');
    const teachStatus = await textOf(pageA, 'm5-status');
    recordCheck(teachStatus.includes('已开始教学：'), 'teaching start status is shown', teachStatus);
    recordCheck((await textOf(pageA, 'm5-character-activity')).includes('教师：'),
      'teaching activity identifies the player as teacher');
    report.observed.teaching = {
      learnerId: taughtLearnerId,
      learnerName: taughtLearnerName,
      skillId: taughtSkillId,
      status: teachStatus,
    };
    let teachingMonth = 4;
    for (let extra = 1; extra <= 6; extra += 1) {
      await advanceOneMonth(pageA, `第 ${4 + extra} 月`);
      teachingMonth = 4 + extra;
      const activity = await textOf(pageA, 'm5-character-activity');
      if (activity === '空闲'
        && (await textOf(pageA, 'm5-character-content')).includes('已教授：')) {
        break;
      }
    }
    recordCheck(await textOf(pageA, 'm5-character-activity') === '空闲',
      'teaching completes and returns the player to idle');
    const characterAfterTeaching = await textOf(pageA, 'm5-character-content');
    recordCheck(characterAfterTeaching.includes('已教授：') && characterAfterTeaching.includes('教授：'),
      'completed teaching and mentor links are visible');
    recordCheck(characterAfterTeaching.includes('关系') && characterAfterTeaching.includes('与 ')
      && characterAfterTeaching.includes('信任'), 'relationships are visible after teaching');
    recordCheck(characterAfterTeaching.includes('已教授：') && characterAfterTeaching.includes(actorName),
      'character panel identifies the player as the teaching source');
    const clanContentAfterTeaching = await textOf(pageA, 'm5-clan-content');
    recordCheck(clanContentAfterTeaching.includes(`当前首领：${actorName}`),
      'clan panel shows the controlled character as clan leader');
    recordCheck((await pageA.locator('[data-testid="m5-clan-content"] .m5-clan-block').count()) === 4,
      'clan panel remains complete with four clans');
    const afterTeachingRevision = Number(await textOf(pageA, 'm5-summary-revision'));
    report.observed.afterTeaching = { month: teachingMonth, revision: afterTeachingRevision };
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 7, 'teaching-relationships-clan', { testId: 'm5-teach-mode', block: 'start', offsetY: -48 });

    /* Export the naturally played world for the staged prerequisite archive */
    await pageA.setViewportSize(DESKTOP_VIEWPORT);
    const exportPromiseA = pageA.waitForEvent('download');
    await pageA.locator('[data-testid="m5-export"]').click();
    const downloadA = await exportPromiseA;
    const downloadPathA = await downloadA.path();
    assertCondition(downloadPathA !== null, 'Natural world export produced no download file');
    const naturalExportText = await readFile(downloadPathA, 'utf8');
    await waitForStatusText(pageA, /已导出存档/);
    await waitForIdle(pageA);
    recordCheck(JSON.parse(naturalExportText).state?.worldId === worldId,
      'exported natural archive identifies the same world');
    report.observed.naturalExportBytes = Buffer.byteLength(naturalExportText, 'utf8');

    /* Stage create_birth + create_contract on the same world with real service commands */
    const staged = await stageContractAndHeir(naturalExportText);
    recordCheck(staged.worldId === worldId, 'staged archive keeps the same world id', staged.worldId);
    recordCheck(JSON.parse(staged.text).state?.politics?.controlledCharacterId === staged.actorId,
      'staged archive restores the controlled player before import');
    recordCheck(staged.revision > afterTeachingRevision,
      'staged archive advances revision through real birth and contract commands',
      `${staged.revision} vs ${afterTeachingRevision}`);
    report.staging.staged = {
      worldId: staged.worldId,
      actorId: staged.actorId,
      heirId: staged.heirId,
      contractId: staged.contractId,
      revision: staged.revision,
      monthIndex: staged.monthIndex,
      birthCommandId: staged.birthCommandId,
      contractCommandId: staged.contractCommandId,
      exportedNaturalBytes: report.observed.naturalExportBytes,
      stagedBytes: Buffer.byteLength(staged.text, 'utf8'),
    };
    printStageProgress('staged create_birth + create_contract via real M5 engine commands', staged);

    /* ------------------------------------------------------------------- */
    /* Context B: fresh storage partition; import staged archive via UI     */
    /* ------------------------------------------------------------------- */
    const contextB: BrowserContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const pageB = await contextB.newPage();
    attachErrorCollection(pageB, 'contextB', errors);
    await pageB.goto(url, { waitUntil: 'load' });
    await enterM5ViaImport(pageB, staged.text, worldId, staged.revision);
    recordCheck(await textOf(pageB, 'm5-summary-seed') === SMOKE_SEED,
      'staged import preserves the seed');
    recordCheck(await textOf(pageB, 'm5-summary-month') === `第 ${staged.monthIndex} 月`,
      'staged import preserves the month', await textOf(pageB, 'm5-summary-month'));
    recordCheck(await textOf(pageB, 'm5-summary-revision') === String(staged.revision),
      'staged import preserves the revision');
    recordCheck((await textOf(pageB, 'm5-contracts')).includes('前往 训练场')
      && (await textOf(pageB, 'm5-contracts')).includes('待接取')
      && !(await textOf(pageB, 'm5-contracts')).includes('contract_'),
    'staged open contract is listed in the import world with a localized label');
    recordCheck((await textOf(pageB, 'm5-character-content')).includes('已教授：'),
      'staged import preserves the teaching/relationship history');
    recordCheck((await textOf(pageB, 'm5-clan-content')).includes(`当前首领：${actorName}`),
      'staged import preserves the clan leader panel');
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 8, 'staged-contract-import', { testId: 'm5-contracts', block: 'start', offsetY: -48 });

    /* Step 9: accept the staged contract through the UI */
    const contractSelect = pageB.locator('[data-testid="m5-contract-select"]');
    recordCheck(await contractSelect.inputValue() === staged.contractId,
      'open contract is selected for acceptance', await contractSelect.inputValue());
    recordCheck(await pageB.locator('[data-testid="m5-accept-contract"]').isEnabled(),
      'accept-contract control is enabled');
    await pageB.locator('[data-testid="m5-accept-contract"]').click();
    await waitForStatusText(pageB, /已接受契约/);
    await waitForIdle(pageB);
    recordCheck((await textOf(pageB, 'm5-status')).includes('已接受契约：前往 训练场')
      && !(await textOf(pageB, 'm5-status')).includes('contract_'),
      'contract acceptance status names the contract objective without a raw id');
    recordCheck((await textOf(pageB, 'm5-contracts')).includes('已接取'),
      'contract list shows the accepted status');
    recordCheck(await pageB.locator('[data-testid="m5-accept-contract"]').isDisabled(),
      'accept-contract control disables after acceptance');
    recordCheck((await textOf(pageB, 'm5-contract-reason')).includes('当前没有可接受的契约'),
      'accept-contract disabled reason is shown');
    recordCheck((await pageB.locator('[data-testid="m5-events"]').textContent() ?? '').includes('契约'),
      'event feed records the contract acceptance');
    report.observed.contract = {
      contractId: staged.contractId,
      acceptedMonth: Number((await textOf(pageB, 'm5-summary-month')).match(/\d+/)?.[0] ?? '0'),
      acceptedRevision: Number(await textOf(pageB, 'm5-summary-revision')),
    };
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 9, 'contract-accepted', { testId: 'm5-contracts', block: 'start', offsetY: -48 });

    /* Step 10: history view — open, browse pages, filter archive events */
    await pageB.locator('[data-testid="m5-history-open"]').click();
    await pageB.waitForFunction(() => {
      const status = document.querySelector('[data-testid="m5-history-status"]');
      return status?.getAttribute('data-tone') === 'good'
        && (status.textContent ?? '').includes('已从完整档案加载');
    }, undefined, { timeout: 60_000 });
    const historyRows = pageB.locator('[data-testid="m5-history-events"] tr');
    recordCheck(await historyRows.count() > 0, 'history view lists archive events');
    const pageOneLabel = await textOf(pageB, 'm5-history-page-label');
    recordCheck(/匹配/.test(pageOneLabel) && /共/.test(pageOneLabel), 'history pagination label is shown', pageOneLabel);
    const pageOneSequences = await historyRows.evaluateAll((rows) =>
      rows.map((row) => Number((row as HTMLTableRowElement).dataset.sequence ?? '0')));
    recordCheck(pageOneSequences.every((value, index) => index === 0 || pageOneSequences[index - 1]! > value),
      'history page is newest-first', pageOneSequences.join(','));
    const olderDisabled = await pageB.locator('[data-testid="m5-history-older"]').isDisabled();
    if (!olderDisabled) {
      await pageB.locator('[data-testid="m5-history-older"]').click();
      await pageB.waitForFunction((previous) => {
        const label = document.querySelector('[data-testid="m5-history-page-label"]')?.textContent ?? '';
        return label !== previous;
      }, pageOneLabel, { timeout: 60_000 });
      const pageTwoSequences = await historyRows.evaluateAll((rows) =>
        rows.map((row) => Number((row as HTMLTableRowElement).dataset.sequence ?? '0')));
      recordCheck(pageTwoSequences.length > 0 && pageTwoSequences[0]! < pageOneSequences.at(-1)!,
        'older history page shows earlier archive events', `${pageTwoSequences[0]} vs ${pageOneSequences.at(-1)}`);
      await pageB.locator('[data-testid="m5-history-newer"]').click();
      await pageB.waitForFunction((expected) => {
        const label = document.querySelector('[data-testid="m5-history-page-label"]')?.textContent ?? '';
        return label === expected;
      }, pageOneLabel, { timeout: 60_000 });
    }
    await pageB.locator('[data-testid="m5-history-type"]').selectOption('conflict_avoided');
    await pageB.locator('[data-testid="m5-history-apply"]').click();
    await pageB.waitForFunction(() => {
      const status = document.querySelector('[data-testid="m5-history-status"]');
      return status?.getAttribute('data-tone') === 'good'
        && (status.textContent ?? '').includes('已从完整档案加载');
    }, undefined, { timeout: 60_000 });
    const filteredRows = pageB.locator('[data-testid="m5-history-events"] tr');
    const filteredTypes = await filteredRows.evaluateAll((rows) =>
      rows.map((row) => (row as HTMLTableRowElement).dataset.eventType ?? ''));
    recordCheck(filteredTypes.length >= 1 && filteredTypes.every((type) => type === 'conflict_avoided'),
      'history event-type filter returns only conflict_avoided events', filteredTypes.join(','));
    recordCheck((await textOf(pageB, 'm5-history-events')).includes('避免冲突'),
      'filtered history row describes the avoided conflict');
    recordCheck((await textOf(pageB, 'm5-history-meta')).includes('档案'), 'history archive metadata is shown');
    recordCheck(await attrOf(pageB, 'm5-history-incomplete', 'data-state') === 'complete',
      'history view reports the archive is complete');
    await assertKeyboardFocusVisible(pageB, 'm5-history-scroll', 'history desktop');
    await assertKeyboardFocusVisible(pageB, 'm5-history-apply', 'history desktop');
    await pageB.setViewportSize(MOBILE_VIEWPORT);
    await assertKeyboardFocusVisible(pageB, 'm5-history-scroll', 'history mobile');
    await pageB.setViewportSize(DESKTOP_VIEWPORT);
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 10, 'history-browse-filter', { testId: 'm5-history-scroll', block: 'center' });

    /* Step 11: open a character biography */
    const biography = await openBiographyFor(pageB, actorName);
    recordCheck(biography.includes(`人物：${actorName}`), 'biography names the selected character');
    recordCheck(biography.includes('档案来源与计数核对') && biography.includes('分类计数核对')
      && biography.includes('一致'), 'biography reconciles archive counts');
    recordCheck(biography.includes('关系') && biography.includes(`与 `),
      'biography shows relationship records');
    recordCheck(biography.includes('训练与教学')
      && biography.includes('教授对象：') && biography.includes('已完成教授：'),
    'biography shows completed teaching');
    recordCheck(biography.includes('契约'), 'biography shows contract history');
    recordCheck(biography.includes('战斗与避免冲突') && biography.includes('避免冲突'),
      'biography shows avoid-conflict history');
    recordCheck(biography.includes('家族归属与领导权变更'), 'biography shows clan leadership history');
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 11, 'history-biography', { testId: 'm5-history-biography', block: 'start' });

    /* Step 12: sandbox settings — shortened lifespan scenario */
    const shortenedBp = M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP;
    recordCheck(shortenedBp === 2500, 'shortened scenario uses the approved 2500 bp value', String(shortenedBp));
    recordCheck(await pageB.locator('[data-testid="m5-sandbox-apply"]').isDisabled(),
      'sandbox apply is disabled when the input equals the current value');
    await pageB.locator('[data-testid="m5-sandbox-input"]').fill(String(shortenedBp));
    recordCheck(await pageB.locator('[data-testid="m5-sandbox-apply"]').isEnabled(),
      'sandbox apply enables after entering a different lifespanScaleBp');
    await pageB.locator('[data-testid="m5-sandbox-apply"]').click();
    await waitForStatusText(pageB, /沙盒设置已更新：10000 → 2500/);
    await waitForIdle(pageB);
    recordCheck((await textOf(pageB, 'm5-sandbox-current')).includes('2500'),
      'sandbox panel shows the shortened lifespanScaleBp');
    recordCheck(await attrOf(pageB, 'm5-sandbox-current', 'data-standard') === 'false',
      'sandbox panel marks the setting non-standard');
    recordCheck((await textOf(pageB, 'm5-sandbox-tag')).includes('非标准'),
      'sandbox tag shows the non-standard label');
    recordCheck((await textOf(pageB, 'm5-sandbox-nonstandard')).includes('标准规则未被改写'),
      'sandbox panel states standard rules were not rewritten');
    recordCheck((await textOf(pageB, 'm5-sandbox-change')).includes('10000 → 2500')
      && (await textOf(pageB, 'm5-sandbox-change')).includes('非标准寿命缩放设置变更'),
    'sandbox panel records the audited change event');
    recordCheck(await pageB.locator('[data-testid="m5-events"] li[data-event-type="sandbox_settings_changed"]').count() >= 1,
      'event feed records sandbox_settings_changed');
    recordCheck((await textOf(pageB, 'm5-events')).includes('沙盒设置：10000 → 2500'),
      'event feed describes the sandbox change');
    await assertKeyboardFocusVisible(pageB, 'm5-sandbox-input', 'sandbox desktop');
    await pageB.setViewportSize(MOBILE_VIEWPORT);
    await assertKeyboardFocusVisible(pageB, 'm5-sandbox-input', 'sandbox mobile');
    await pageB.setViewportSize(DESKTOP_VIEWPORT);
    report.observed.lifespanScaleBp = shortenedBp;
    report.staging.sandbox = {
      setting: 'sandbox.lifespanScaleBp',
      standardValue: 10000,
      shortenedValue: shortenedBp,
      approvedShortScenarioConstant: 'M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP',
      changedViaNormalCommand: 'set_sandbox_settings',
    };
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 12, 'sandbox-settings');

    /* Step 13: advance shortened scenario until controlled death + succession */
    const death = await advanceUntilControlledDeath(pageB);
    const pauseElement = textOf(pageB, 'm5-advance-pause');
    recordCheck(await attrOf(pageB, 'm5-advance-pause', 'data-paused') === 'CONTROLLED_CHARACTER_DIED',
      'advance pause marks CONTROLLED_CHARACTER_DIED');
    recordCheck((await pauseElement).includes('受控角色死亡'), 'pause line names controlled character death');
    const newControlledName = await textOf(pageB, 'm5-summary-controlled');
    recordCheck(newControlledName !== actorName && newControlledName !== '观察者模式（无受控角色）',
      'succession transfers control to a new character after death', newControlledName);
    const newCharacterName = await textOf(pageB, 'm5-character-name');
    recordCheck(newCharacterName === newControlledName && newCharacterName !== actorName,
      'character panel switches to the successor', `${newCharacterName} vs ${newControlledName}`);
    recordCheck(await pageB.locator('[data-testid="m5-resume-advance"]').isEnabled(),
      'resume-with-heir control is enabled after succession');
    recordCheck((await textOf(pageB, 'm5-resume-advance')) === '以新受控角色继续推进',
      'resume control explains it continues with the new controlled character');
    const eventsTextAfterDeath = await textOf(pageB, 'm5-events');
    recordCheck(await pageB.locator('[data-testid="m5-events"] li[data-event-type="character_died"]').count() >= 1,
      'event feed records character_died');
    recordCheck(eventsTextAfterDeath.includes('去世'), 'event feed describes the death');
    recordCheck(await pageB.locator('[data-testid="m5-events"] li[data-event-type="controlled_character_changed"]').count() >= 1,
      'event feed records controlled_character_changed');
    recordCheck(eventsTextAfterDeath.includes('控制角色变更'), 'event feed describes control succession');
    const leadershipAfterDeath = await textOf(pageB, 'm5-leadership-history');
    recordCheck(await pageB.locator('[data-testid="m5-events"] li[data-event-type="clan_leader_changed"]').count() >= 1,
      'event feed records clan_leader_changed');
    recordCheck(leadershipAfterDeath.includes('继任') || leadershipAfterDeath.includes('空缺'),
      'clan leadership history is visible after death', leadershipAfterDeath);
    recordCheck(leadershipAfterDeath.includes('→') && leadershipAfterDeath.includes(newControlledName),
      'clan leadership history names the successor', leadershipAfterDeath);
    recordCheck((await textOf(pageB, 'm5-clan-content')).includes(`当前首领：${newControlledName}`),
      'clan panel shows the successor as current clan leader');
    const deathMonth = Number((await textOf(pageB, 'm5-summary-month')).match(/\d+/)?.[0] ?? '0');
    const deathRevision = Number(await textOf(pageB, 'm5-summary-revision'));
    report.month = deathMonth;
    report.revision = deathRevision;
    report.observed.death = {
      oldControlledName: actorName,
      newControlledName,
      deathMonth,
      revision: deathRevision,
      chunksOfTwelve: death.chunks,
      statusText: death.statusText,
      pauseReason: 'CONTROLLED_CHARACTER_DIED',
      clanLeadershipEventObserved: true,
      leadershipHistory: leadershipAfterDeath,
    };
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 13, 'death-succession');

    /* Step 14: save -> reload -> reopen same world (preservation checks) */
    await pageB.setViewportSize(DESKTOP_VIEWPORT);
    const expectedAfterDeath = await captureSnapshot(pageB, actorName);
    recordCheck((await textOf(pageB, 'm5-contracts')).includes('已失败'),
      'deceased recipient contract is settled as failed in history/list');
    await pageB.locator('[data-testid="m5-save"]').click();
    await waitForStatusText(pageB, /已保存修订版/);
    await waitForIdle(pageB);
    const savedRevision = Number(await textOf(pageB, 'm5-summary-revision'));
    recordCheck(savedRevision === deathRevision, 'save preserves the post-death revision',
      `${savedRevision} vs ${deathRevision}`);
    recordCheck(await pageB.locator(`[data-testid="m5-load-world-${worldId}"]`).count() === 1,
      'saved post-death world appears in stored worlds');
    const pageBEventsBeforeReload = await textOf(pageB, 'm5-events');
    await pageB.reload({ waitUntil: 'load' });
    await reopenWorldViaEntry(pageB, worldId);
    const actualAfterReload = await captureSnapshot(pageB, actorName);
    assertPreserved('save/reload/reopen', expectedAfterDeath, actualAfterReload);
    recordCheck(await textOf(pageB, 'm5-summary-month') === `第 ${deathMonth} 月`,
      'reopened world preserves the death month');
    recordCheck(Number(await textOf(pageB, 'm5-summary-revision')) === deathRevision,
      'reopened world preserves the death revision');
    recordCheck((await textOf(pageB, 'm5-events')) === pageBEventsBeforeReload,
      'reopened world preserves the event feed');
    recordCheck((await textOf(pageB, 'm5-sandbox-current')).includes('2500')
      && (await textOf(pageB, 'm5-sandbox-tag')).includes('非标准'),
    'reopened world preserves sandbox settings');
    report.observed.death = { ...(report.observed.death as Record<string, unknown>), savedRevision };
    await captureStep(pageB, artifactDirectory, dateDirectory, worldId, 14, 'save-reload-reopen');

    /* Step 15: export -> import into a fresh storage partition -> reopen identical */
    const pageBAfterReopen = await captureSnapshot(pageB, actorName);
    const exportPromiseB = pageB.waitForEvent('download');
    await pageB.locator('[data-testid="m5-export"]').click();
    const downloadB = await exportPromiseB;
    const downloadPathB = await downloadB.path();
    assertCondition(downloadPathB !== null, 'Post-death world export produced no download file');
    const exportedText = await readFile(downloadPathB, 'utf8');
    await waitForStatusText(pageB, /已导出存档/);
    await waitForIdle(pageB);
    recordCheck(JSON.parse(exportedText).state?.worldId === worldId,
      'exported archive after death identifies the same world');
    const exportedBytes = Buffer.byteLength(exportedText, 'utf8');
    report.observed.exportedBytes = exportedBytes;

    const contextC: BrowserContext = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const pageC = await contextC.newPage();
    attachErrorCollection(pageC, 'contextC', errors);
    await pageC.goto(url, { waitUntil: 'load' });
    await enterM5ViaImport(pageC, exportedText, worldId, deathRevision);
    const importedRevision = Number(await textOf(pageC, 'm5-summary-revision'));
    const importedMonth = await textOf(pageC, 'm5-summary-month');
    recordCheck(importedRevision === deathRevision, 'fresh-partition import preserves the revision',
      `${importedRevision} vs ${deathRevision}`);
    recordCheck(importedMonth === `第 ${deathMonth} 月`, 'fresh-partition import preserves the month', importedMonth);
    const snapshotAfterImport = await captureSnapshot(pageC, actorName);
    assertPreserved('export/import fresh partition', pageBAfterReopen, snapshotAfterImport);
    await pageC.reload({ waitUntil: 'load' });
    await reopenWorldViaEntry(pageC, worldId);
    const snapshotAfterReopenImport = await captureSnapshot(pageC, actorName);
    assertPreserved('fresh-partition imported reopen', pageBAfterReopen, snapshotAfterReopenImport);
    await captureStep(pageC, artifactDirectory, dateDirectory, worldId, 15, 'export-import-reopen');

    /* Step 16: mobile 390x844 verification (overflow, controls, keyboard focus, no errors) */
    await pageC.setViewportSize(MOBILE_VIEWPORT);
    await assertNoHorizontalOverflow(pageC, 'mobile verification 390x844');
    await assertKeyControlsWithinViewport(pageC, 'mobile verification');
    await assertKeyboardFocusVisible(pageC, 'm5-save', 'mobile verification');
    await assertKeyboardFocusVisible(pageC, 'm5-history-open', 'mobile verification');
    await assertKeyboardFocusVisible(pageC, 'm5-sandbox-input', 'mobile verification');
    const mobileHistory = await openAllHistoryPage(pageC);
    recordCheck(mobileHistory === undefined, 'mobile history open/apply controls are operable');
    recordCheck((await textOf(pageC, 'm5-history-events')).includes('客观事件')
      || await pageC.locator('[data-testid="m5-history-events"] tr').count() > 0,
    'mobile history table is operable');
    const mobileBiography = await openBiographyFor(pageC, actorName);
    recordCheck(mobileBiography.includes(`人物：${actorName}`),
      'mobile biography control opens the character biography');
    await assertNoHorizontalOverflow(pageC, 'mobile verification after history/bio');
    await captureStep(pageC, artifactDirectory, dateDirectory, worldId, 16, 'mobile-verification', { testId: 'm5-history-scroll', block: 'start', offsetY: -48 });

    /* Step 17: same-world second tab is read-only under real Web Locks */
    recordCheck(await attrOf(pageB, 'm5-lock-state', 'data-lock') === 'owned',
      'first tab owns the world lock before opening a same-world second tab');
    const pageSecond = await contextB.newPage();
    attachErrorCollection(pageSecond, 'contextB-second-tab', errors);
    await pageSecond.goto(url, { waitUntil: 'load' });
    await pageSecond.locator('[data-testid="m5-world-id"]').waitFor({ state: 'visible' });
    await pageSecond.locator('[data-testid="m5-world-id"]').fill(worldId);
    await pageSecond.locator('[data-testid="m5-load"]').click();
    await pageSecond.locator('[data-testid="m5-view"]').waitFor({ state: 'visible' });
    await pageSecond.waitForFunction((expected) => {
      const world = document.querySelector('[data-testid="m5-summary-world-id"]')?.getAttribute('data-world-id') ?? '';
      const lock = document.querySelector('[data-testid="m5-lock-state"]')?.getAttribute('data-lock') ?? '';
      const reason = document.querySelector('[data-testid="m5-readonly-reason"]')?.textContent ?? '';
      const status = document.querySelector('[data-testid="m5-status"]')?.textContent ?? '';
      return world === expected
        && lock === 'locked'
        && reason.includes('另一个标签页')
        && status.includes('M5 世界已就绪');
    }, worldId, { timeout: 180_000 });
    recordCheck(await attrOf(pageSecond, 'm5-lock-state', 'data-lock') === 'locked',
      'same-world second tab reports data-lock=locked');
    const secondLockText = await textOf(pageSecond, 'm5-lock-state');
    recordCheck(secondLockText.includes('只读'), 'same-world second tab shows read-only lock status text', secondLockText);
    const secondReadOnlyReason = await textOf(pageSecond, 'm5-readonly-reason');
    recordCheck(secondReadOnlyReason.includes('另一个标签页')
      && secondReadOnlyReason.includes('只读')
      && secondReadOnlyReason.includes('导入'),
    'same-world second tab explains why writes and import are disabled', secondReadOnlyReason);
    for (const control of [
      'm5-save', 'm5-import', 'm5-advance', 'm5-advance-months', 'm5-resume-advance',
      'm5-train', 'm5-train-skill', 'm5-travel', 'm5-accept-contract', 'm5-start-combat',
      'm5-teach', 'm5-sandbox-apply',
    ]) {
      recordCheck(await pageSecond.locator(`[data-testid="${control}"]`).isDisabled(),
        `same-world second tab disables ${control}`);
    }
    recordCheck(await pageSecond.locator('[data-testid="m5-export"]').isEnabled(),
      'same-world second tab keeps export-from-store available for read-only browsing');
    recordCheck(await pageSecond.locator('[data-testid="m5-history-open"]').isEnabled(),
      'same-world second tab keeps history browsing available');
    const secondTabRevisionBefore = Number(await textOf(pageSecond, 'm5-summary-revision'));
    recordCheck(secondTabRevisionBefore === deathRevision,
      'same-world second tab reads the stored world revision', `${secondTabRevisionBefore} vs ${deathRevision}`);

    // Even if the hidden import input is driven directly, the read-only controller refuses the import.
    await pageSecond.locator('[data-testid="m5-import-file"]').setInputFiles({
      name: 'm5-second-tab-import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(staged.text, 'utf8'),
    });
    await pageSecond.waitForFunction(() => {
      const status = document.querySelector('[data-testid="m5-status"]');
      return (status?.textContent ?? '').includes('另一个标签页')
        && status?.getAttribute('data-tone') === 'warn';
    }, undefined, { timeout: 60_000 });
    const secondRefusalStatus = await textOf(pageSecond, 'm5-status');
    recordCheck(secondRefusalStatus.includes('只读') && secondRefusalStatus.includes('导入'),
      'same-world second tab refuses import with the explicit read-only reason', secondRefusalStatus);

    // Direct DOM activation of disabled write controls must also be refused by the controller guards.
    await pageSecond.evaluate(() => {
      const ids = [
        'm5-train', 'm5-travel', 'm5-accept-contract', 'm5-start-combat', 'm5-teach',
        'm5-sandbox-apply', 'm5-advance', 'm5-resume-advance', 'm5-save',
      ];
      for (const id of ids) {
        const control = document.querySelector(`[data-testid="${id}"]`);
        if (control instanceof HTMLElement) control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
      const avoid = document.querySelector('button[data-testid^="m5-avoid-"]');
      if (avoid instanceof HTMLElement) avoid.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await pageSecond.waitForTimeout(500);
    const secondTabRevisionAfter = Number(await textOf(pageSecond, 'm5-summary-revision'));
    recordCheck(secondTabRevisionAfter === secondTabRevisionBefore,
      'same-world second tab writes and import leave its revision unchanged',
      `${secondTabRevisionAfter} vs ${secondTabRevisionBefore}`);
    recordCheck(await attrOf(pageSecond, 'm5-lock-state', 'data-lock') === 'locked',
      'same-world second tab remains read-only after refused writes');

    // The first tab remains the owner and can still advance while the second tab is open.
    recordCheck(await attrOf(pageB, 'm5-lock-state', 'data-lock') === 'owned',
      'first tab remains the lock owner while the same-world second tab is open');
    const ownerRevisionBefore = Number(await textOf(pageB, 'm5-summary-revision'));
    await pageB.bringToFront();
    await pageB.locator('[data-testid="m5-advance-months"]').selectOption('1');
    recordCheck(await pageB.locator('[data-testid="m5-advance"]').isEnabled(),
      'first tab advance control remains enabled while the second tab is read-only');
    await pageB.locator('[data-testid="m5-advance"]').click();
    await pageB.waitForFunction((before) => {
      const status = document.querySelector('[data-testid="m5-status"]');
      const text = status?.textContent ?? '';
      const tone = status?.getAttribute('data-tone');
      const revision = Number(document.querySelector('[data-testid="m5-summary-revision"]')?.textContent ?? '0');
      return tone !== 'bad' && revision > before
        && (text.includes('已推进') || text.includes('已暂停'));
    }, ownerRevisionBefore, { timeout: 360_000 });
    await waitForIdle(pageB);
    const ownerRevisionAfter = Number(await textOf(pageB, 'm5-summary-revision'));
    recordCheck(ownerRevisionAfter > ownerRevisionBefore,
      'first tab can still advance while the same-world second tab is read-only',
      `${ownerRevisionAfter} vs ${ownerRevisionBefore}`);
    recordCheck(await attrOf(pageB, 'm5-lock-state', 'data-lock') === 'owned',
      'first tab remains owned after advancing with the second tab open');
    recordCheck(await attrOf(pageSecond, 'm5-lock-state', 'data-lock') === 'locked',
      'second tab stays read-only after the first tab advances');
    report.observed.sameWorldSecondTab = {
      lockState: 'locked',
      lockText: secondLockText,
      readOnlyReason: secondReadOnlyReason,
      refusalStatus: secondRefusalStatus,
      secondTabRevisionBefore,
      secondTabRevisionAfter,
      ownerRevisionBefore,
      ownerRevisionAfter,
    };
    await pageSecond.close();
    recordStep(17, 'second-tab-readonly');

    /* Step 18: pure-UI succession on the natural world (no staged import, no create_birth) */
    await pageA.bringToFront();
    const monthBeforePure = Number((await textOf(pageA, 'm5-summary-month')).match(/\d+/)?.[0] ?? '0');
    for (let nextMonth = monthBeforePure + 1; nextMonth <= 6; nextMonth += 1) {
      await advanceOneMonth(pageA, `第 ${nextMonth} 月`);
    }
    await pageA.locator('[data-testid="m5-sandbox-input"]').fill('2500');
    await pageA.locator('[data-testid="m5-sandbox-apply"]').click();
    await waitForStatusText(pageA, /沙盒设置已更新：10000 → 2500/);
    await waitForIdle(pageA);
    recordCheck((await textOf(pageA, 'm5-sandbox-current')).includes('2500'),
      'pure-UI succession sandbox uses lifespanScaleBp 2500');
    await pageA.waitForFunction(() => {
      const text = document.querySelector('[data-testid="m5-successor-ranking"]')?.textContent ?? '';
      return text.includes('弟子') && text.includes('首选继承人');
    }, undefined, { timeout: 120_000 });
    const rankingBefore = await textOf(pageA, 'm5-successor-ranking');
    recordCheck(
      rankingBefore.includes('弟子')
      && rankingBefore.includes('首选继承人')
      && rankingBefore.includes(taughtLearnerName),
      'pure-UI successor ranking lists the living taught disciple as primary successor with a tier label',
      rankingBefore,
    );
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 18, 'pure-ui-successor-ranking', { testId: 'm5-successor-ranking' });
    const pureDeath = await advanceUntilControlledDeath(pageA);
    recordCheck(await attrOf(pageA, 'm5-advance-pause', 'data-paused') === 'CONTROLLED_CHARACTER_DIED',
      'pure-UI advance pauses on controlled character death');
    const pureControlledName = await textOf(pageA, 'm5-summary-controlled');
    recordCheck(
      pureControlledName === taughtLearnerName
      && pureControlledName !== actorName
      && pureControlledName !== '观察者模式（无受控角色）',
      'pure-UI controlled death transfers control to the living taught disciple without staged import or create_birth',
      pureControlledName,
    );
    recordCheck(await textOf(pageA, 'm5-character-name') === pureControlledName,
      'pure-UI character panel switches to the disciple heir');
    recordCheck(await attrOf(pageA, 'm5-lock-state', 'data-lock') === 'owned',
      'pure-UI natural world remains writable after succession');
    const pureEvents = await textOf(pageA, 'm5-events');
    recordCheck(
      pureEvents.includes('受控角色变更')
      && pureEvents.includes(`控制角色变更：${actorName} → ${pureControlledName}`),
      'pure-UI event feed records controlled_character_changed to the disciple heir',
      pureEvents.slice(0, 300),
    );
    await pageA.waitForFunction(
      () => (document.querySelector('[data-testid="m5-successor-ranking"]')?.textContent ?? '').includes('暂无合格继承人'),
      undefined,
      { timeout: 120_000 },
    );
    const rankingAfter = await textOf(pageA, 'm5-successor-ranking');
    recordCheck(rankingAfter.includes('暂无合格继承人') && rankingAfter !== rankingBefore,
      'pure-UI successor ranking reflects the new controlled character after succession', rankingAfter);
    await captureStep(pageA, artifactDirectory, dateDirectory, worldId, 19, 'pure-ui-death-succession', { testId: 'm5-events', scrollToTop: true });
    const pureTrainSkills = await optionValues(pageA, 'm5-train-skill');
    recordCheck(pureTrainSkills.length > 0 && await pageA.locator('[data-testid="m5-train"]').isEnabled(),
      'pure-UI heir can act after succession (train enabled)', pureTrainSkills.join(','));
    const pureTrainSkill = pureTrainSkills.includes('taijutsu') ? 'taijutsu' : pureTrainSkills[0]!;
    await pageA.locator('[data-testid="m5-train-skill"]').selectOption(pureTrainSkill);
    await pageA.locator('[data-testid="m5-train"]').click();
    await waitForStatusText(pageA, /已开始训练：/);
    await waitForIdle(pageA);
    recordCheck(
      await textOf(pageA, 'm5-character-name') === pureControlledName
      && (await textOf(pageA, 'm5-character-activity')).includes('训练 '),
      'pure-UI heir performs a training action after succession');
    report.observed.pureUiSuccession = {
      seed: SMOKE_SEED,
      oldControlledName: actorName,
      newControlledName: pureControlledName,
      taughtLearnerId,
      taughtLearnerName,
      rankingBefore,
      rankingAfter,
      deathMonth: Number((await textOf(pageA, 'm5-summary-month')).match(/\d+/)?.[0] ?? '0'),
      pauseReason: 'CONTROLLED_CHARACTER_DIED',
      chunksOfTwelve: pureDeath.chunks,
      stagedImportUsed: false,
      createBirthUsed: false,
      heirAction: `train:${pureTrainSkill}`,
    };
    await contextA.close();

    recordCheck(errors.length === 0, 'no browser page or console errors across desktop/mobile flow',
      errors.join(' | '));
    report.observed.pageErrors = errors.length;
    report.observed.finishedAt = new Date().toISOString();
    await contextB.close();
    await contextC.close();
  } finally {
    await browser?.close();
    server.kill();
  }
}

function printStageProgress(label: string, staged: StagedFixture): void {
  console.log(`M5 smoke staging: ${label}`);
  console.log(`M5 smoke staging detail: ${JSON.stringify({
    worldId: staged.worldId,
    actorId: staged.actorId,
    heirId: staged.heirId,
    contractId: staged.contractId,
    revision: staged.revision,
    monthIndex: staged.monthIndex,
  })}`);
}

const directRun = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (directRun) {
  try {
    await main();
  } catch (error) {
    recordFailure(error);
    process.exitCode = 1;
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  } finally {
    printSummary();
  }
}
