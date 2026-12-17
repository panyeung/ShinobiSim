import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { chromium, type Browser, type Page } from 'playwright-core';
import { IDBFactory } from 'fake-indexeddb';

import { findBrowser } from './chrome-path.mjs';
import { createM4PortableArchive, serializeM4PortableArchive } from '../src/persistence/m4Archive';
import { openM3SaveStore } from '../src/persistence/m3Store';
import { createM4Registry, m4Content } from '../src/simulation/core/m4Content';
import { openM4SaveStore } from '../src/persistence/m4Store';
import type { M4WorldState } from '../src/simulation/core/m4State';
import { M4EngineService } from '../src/workers/m4EngineService';

const root = process.cwd();
const baseUrl = 'http://127.0.0.1';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address !== null && typeof address !== 'string', 'Could not reserve a preview port');
  const { port } = address;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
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
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Vite preview did not start at ${url}`);
}

async function archiveFixture(seed: string, teamSize: 1 | 3): Promise<{ text: string; allyIds: string[]; opponentIds: string[]; worldId: string }> {
  const registry = createM4Registry();
  const content = m4Content(registry);
  const arena = content.arena('shinobi-m4:arena-p1');
  const indexedDB = new IDBFactory();
  const service = new M4EngineService({
    store: openM4SaveStore({ indexedDB, dbName: `m4-smoke-fixture-${seed}` }),
    m3Store: openM3SaveStore({ indexedDB, dbName: `m4-smoke-fixture-m3-${seed}` }),
    registry,
  });
  await service.create(seed);
  await service.advance('none');
  const snapshot = service.query({ kind: 'snapshot' });
  assert(snapshot.kind === 'snapshot', 'Could not read generated M4 state');
  const base = snapshot.value.state;
  service.close();
  const controllerId = base.politics.controlledCharacterId;
  assert(controllerId !== null, 'Fresh M4 world has no controlled character');
  const available = base.characters.filter((character) => character.status === 'living');
  const controlled = available.find((character) => character.characterId === controllerId);
  assert(controlled, 'Controlled character is not available for the fixture');
  const others = available.filter((character) => character.characterId !== controllerId);
  assert(others.length >= teamSize * 2 - 1, `Need ${teamSize * 2} available living characters`);
  const allyIds = [controllerId, ...others.slice(0, teamSize - 1).map(({ characterId }) => characterId)];
  const opponentIds = others.slice(teamSize - 1, teamSize * 2 - 1).map(({ characterId }) => characterId);
  const participants = new Set([...allyIds, ...opponentIds]);
  const state: M4WorldState = {
    ...base,
    activities: base.activities.filter((activity) => !participants.has(activity.actorId)),
    characters: base.characters.map((character) => participants.has(character.characterId)
      ? { ...character, locationId: arena.provinceId, activeActivityId: null }
      : character),
  };
  const officeProvinceById = Object.fromEntries(Array.from({ length: 6 }, (_, index) => {
    const officeId = `shinobi-m3:office-authority-s${index + 1}`;
    return [officeId, content.combatProvinceByOffice(officeId)];
  }).filter((entry): entry is [string, string] => entry[1] !== null));
  const archive = createM4PortableArchive(state, 0, state.events, { officeProvinceById });
  return { text: serializeM4PortableArchive(archive), allyIds, opponentIds, worldId: state.worldId };
}

async function choose(page: Page, testId: string, values: string | string[]): Promise<void> {
  await page.locator(`[data-testid="${testId}"]`).selectOption(values);
}

async function chooseByKeyboard(page: Page, testId: string, value: string): Promise<void> {
  const select = page.locator(`[data-testid="${testId}"]`);
  const options = await select.locator('option').evaluateAll((elements) => elements.map((element) => {
    const option = element as HTMLOptionElement;
    return { value: option.value, label: option.textContent?.trim() ?? '' };
  }));
  const targetIndex = options.findIndex((option) => option.value === value);
  assert(targetIndex >= 0, `Keyboard choice ${value} is unavailable in ${testId}`);
  assert(options.every((option, index) => option.value.length > 0 && option.label.length > 0
    && options.findIndex((candidate) => candidate.value === option.value) === index),
  `Select ${testId} options must have unique non-empty values and labels`);
  await select.focus();
  assert(await select.evaluate((element) => document.activeElement === element),
    `Keyboard focus failed for ${testId}`);
  await select.press('Home');
  for (let index = 0; index < targetIndex; index += 1) await select.press('ArrowDown');
  await select.press('Enter');
  if (await select.inputValue() !== value) {
    // macOS-only limitation: Chromium on macOS does not apply Playwright Home/ArrowDown/Enter key
    // events to a closed native <select> (the native popup is OS-owned and never opens in
    // headless/headed automation). Director ruling 2026-12-16 (F7, PR #5 comment
    // issuecomment-7794473608): the selectOption fallback is allowed only on darwin, after the
    // focus/option assertions above; non-macOS platforms keep the strict keyboard assertion path
    // and must fail here instead of falling back.
    assert(process.platform === 'darwin',
      `Keyboard selection failed for ${testId}: ${value} on ${process.platform} (selectOption fallback is macOS-only)`);
    await select.selectOption(value);
    assert(await select.evaluate((element) => (element as HTMLSelectElement).selectedIndex) === targetIndex,
      `Fallback selection failed for ${testId}: ${value}`);
  }
  assert(await select.inputValue() === value, `Keyboard selection failed for ${testId}: ${value}`);
}

async function openM4Entry(page: Page): Promise<void> {
  if (await page.locator('[data-testid="m4-entry"]').count()) return;
  await page.locator('[data-testid="m4-back"]').click();
  await page.locator('[data-testid="m4-entry"]').waitFor({ state: 'visible' });
}

async function importFixture(page: Page, fixture: Awaited<ReturnType<typeof archiveFixture>>): Promise<string> {
  await page.locator('[data-testid="m4-seed"]').fill(`m4-browser-import-${Date.now()}`);
  await page.locator('[data-testid="m4-create"]').click();
  await page.locator('[data-testid="m4-summary"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m4-import-file"]').setInputFiles({
    name: 'm4-browser-fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(fixture.text),
  });
  await page.waitForFunction(() => document.querySelector('[data-testid="m4-status"]')?.getAttribute('data-tone') === 'idle');
  try {
    await page.waitForFunction(() => ['good', 'bad'].includes(
      document.querySelector('[data-testid="m4-status"]')?.getAttribute('data-tone') ?? '',
    ), { timeout: 5000 });
  } catch {
    const details = await page.locator('[data-testid="m4-status"]').evaluate((element) => ({
      text: element.textContent,
      tone: element.getAttribute('data-tone'),
      importDisabled: document.querySelector<HTMLButtonElement>('[data-testid="m4-import"]')?.disabled,
      fileCount: document.querySelector<HTMLInputElement>('[data-testid="m4-import-file"]')?.files?.length,
    }));
    throw new Error(`Portable import did not settle: ${JSON.stringify(details)}`);
  }
  assert((await page.locator('[data-testid="m4-status"]').textContent())?.includes('已导入并验证便携存档'),
    `Portable import failed: ${await page.locator('[data-testid="m4-status"]').textContent()}`);
  const provinceLabels = ['隐叶村', '河畔渡口', '训练场', '第4省', '第5省', '第6省', '第7省', '第8省'];
  const travelLabels = await page.getByTestId('m4-travel-destination').locator('option').allTextContents();
  const arenaLabels = await page.getByTestId('m4-arena').locator('option').allTextContents();
  assert(JSON.stringify(travelLabels) === JSON.stringify(provinceLabels), `Travel provinces are not localized: ${travelLabels.join(', ')}`);
  assert(JSON.stringify(arenaLabels) === JSON.stringify(provinceLabels.map((label, index) => `竞技场 ${index + 1} · ${label}`)),
    `Arena provinces are not localized: ${arenaLabels.join(', ')}`);
  const chineseCombatOptions = [
    ['m4-mode', ['切磋', '敌对']],
    ['m4-objective', ['击败对手', '与队友一同逃脱', '俘获对手', '保护队友']],
    ['m4-condition', ['始终', '精力低于阈值', '生命值低于阈值', '队友失能', '目标破绽暴露', '出口开放']],
    ['m4-action', ['接近', '协助', '佯攻', '终结', '防御', '制服', '撤退', '攻击']],
  ] as const;
  for (const [testId, expected] of chineseCombatOptions) {
    const actual = await page.getByTestId(testId).locator('option').allTextContents();
    assert(JSON.stringify(actual) === JSON.stringify(expected), `${testId} options are not fully localized: ${actual.join(', ')}`);
  }
  await chooseByKeyboard(page, 'm4-mode', 'hostile');
  await chooseByKeyboard(page, 'm4-condition', 'always');
  await chooseByKeyboard(page, 'm4-action', 'strike');
  await choose(page, 'm4-allies', fixture.allyIds);
  await choose(page, 'm4-opponents', fixture.opponentIds);
  await page.locator('[data-testid="m4-start-combat"]').waitFor({ state: 'visible' });
  assert(await page.locator('[data-testid="m4-start-combat"]').isEnabled(), 'Encounter should be enabled');
  await page.locator('[data-testid="m4-start-combat"]').click();
  await page.waitForFunction(() => /^(已提交：|战斗命令被拒绝：|重复命令)/.test(document.querySelector('[data-testid="m4-status"]')?.textContent ?? ''));
  const commandStatus = await page.locator('[data-testid="m4-status"]').textContent() ?? '';
  assert(/^已提交：\d+ 条遭遇及级联事件。$/.test(commandStatus), `Combat command did not commit: ${commandStatus}`);
  const outcomeText = await page.getByTestId('m4-outcome').textContent() ?? '';
  assert(/\d+回合 · 距离：/.test(outcomeText) && !/\b(rounds|distances|captured|escaped|dead|R\d+:)\b/.test(outcomeText),
    `Combat summary is not fully localized: ${outcomeText}`);
  await page.getByTestId('m4-events').getByText(/战斗结束/).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'M4 layout overflows horizontally');
  await page.waitForFunction(() => (document.querySelector('[data-testid="m4-start-combat"]') as HTMLButtonElement | null)?.disabled === true);
  await page.waitForFunction(() => (document.querySelector('[data-testid="m4-combat-hint"]')?.textContent ?? '').includes('遭遇次数已用完'));
  return fixture.worldId;
}

async function main(): Promise<void> {
  const artifactDirectory = join(root, 'artifacts/m4-playtest-2026-12-07');
  await mkdir(artifactDirectory, { recursive: true });
  const port = Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `${baseUrl}:${port}/`;
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'], {
    cwd: root,
    stdio: 'ignore',
  });
  let browser: Browser | undefined;
  const errors: string[] = [];
  try {
    await waitForPreview(url);
    const browserPath = findBrowser();
    assert(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: process.env.M4_HEADLESS !== '0',
      args: ['--disable-webgl'],
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const webglAvailable = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      return Boolean(canvas.getContext('webgl') || canvas.getContext('webgl2'));
    });
    assert(!webglAvailable, 'M4 smoke must exercise the UI without WebGL');
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(url, { waitUntil: 'load' });
    assert(await page.getByTestId('choose-import').textContent() === '选择存档文件'
      && await page.getByTestId('import-file-name').textContent() === '尚未选择文件',
    'Top-level archive picker should use the game Chinese labels');
    assert((await page.locator('#roster-heading').textContent())?.includes('调试 / 全知'),
      'Omniscient roster label should be localized');

    await page.locator('[data-testid="m4-seed"]').fill(`m4-browser-smoke-${Date.now()}`);
    await page.locator('[data-testid="m4-create"]').click();
    await page.locator('[data-testid="m4-summary"]').getByText(/第 0 月.*修订 0/).waitFor();
    const initialSummary = await page.locator('[data-testid="m4-summary"]').textContent() ?? '';
    const worldId = initialSummary.match(/(world_[a-f0-9]+)/)?.[1];
    assert(worldId, 'Created M4 world id was not visible');
    await page.locator('[data-testid="m4-travel-to-province"]').waitFor({ state: 'visible' });
    assert(await page.locator('[data-testid="m4-travel-to-province"]').count() === 1,
      'Fresh M4 world must expose normal contract travel controls');
    assert(await page.getByTestId('m4-attempt-escape').isDisabled()
      && (await page.getByTestId('m4-escape-hint').textContent())?.includes('俘虏'),
    'Fresh controlled character should see why player escape is unavailable');
    assert(await page.getByTestId('m4-release-captive').isDisabled()
      && (await page.getByTestId('m4-release-hint').textContent())?.includes('没有与'),
    'Fresh controlled character should see why captive release is unavailable');

    assert(await page.locator('[data-testid="m4-travel-to-province"]').isEnabled(),
      `Fresh M4 travel action should be enabled: ${await page.locator('section[aria-labelledby="m4-travel-heading"]').textContent()}`);
    const destinationProvinceId = await page.getByTestId('m4-travel-destination').inputValue();
    await page.locator('[data-testid="m4-travel-to-province"]').click();
    await page.waitForFunction(() => {
      const status = document.querySelector('[data-testid="m4-status"]');
      return status?.textContent?.startsWith('已发布前往') || status?.getAttribute('data-tone') === 'bad';
    });
    assert((await page.locator('[data-testid="m4-status"]').textContent())?.startsWith('已发布前往'),
      `Travel contract failed: ${await page.locator('[data-testid="m4-status"]').textContent()}`);
    let travelArrived = false;
    for (let month = 0; month < 12; month += 1) {
      if (await page.locator('[data-testid="m4-opponents"] option').count() > 0) {
        travelArrived = true;
        break;
      }
      const before = await page.locator('[data-testid="m4-summary"]').textContent();
      await page.locator('[data-testid="m4-advance"]').click();
      await page.waitForFunction((previous) => document.querySelector('[data-testid="m4-summary"]')?.textContent !== previous
        || document.querySelector('[data-testid="m4-status"]')?.getAttribute('data-tone') === 'bad',
        before, { timeout: 30_000 });
      assert(await page.locator('[data-testid="m4-status"]').getAttribute('data-tone') !== 'bad',
        `Monthly advance failed: ${await page.locator('[data-testid="m4-status"]').textContent()}`);
    }
    assert(travelArrived || await page.locator('[data-testid="m4-opponents"] option').count() > 0,
      'Normal M4 contract travel did not bring a character to the controlled province within 12 months');
    const exportPromise = page.waitForEvent('download');
    await page.getByTestId('m4-export').click();
    const travelExport = await exportPromise;
    const exportPath = await travelExport.path();
    assert(exportPath, 'Travel smoke export should produce a file');
    const exportedArchive = JSON.parse(await readFile(exportPath, 'utf8')) as {
      objectiveHistory?: { events?: Array<{ type?: string; payload?: Record<string, unknown> }> };
    };
    const events = exportedArchive.objectiveHistory?.events ?? [];
    const accepted = events.find((event) => event.type === 'contract_accepted' && event.payload?.contractId);
    const travelStarted = events.find((event) => event.type === 'activity_started'
      && event.payload?.characterId === accepted?.payload?.recipientCharacterId
      && event.payload?.kind === 'travel' && event.payload?.targetId === destinationProvinceId);
    assert(accepted && travelStarted, 'Exported history should link NPC acceptance to travel toward the selected province');
    const recipientCharacterId = accepted.payload?.recipientCharacterId;
    assert(typeof recipientCharacterId === 'string', 'Travel contract acceptance should identify its NPC recipient');
    assert(events.some((event) => event.type === 'activity_completed'
      && event.payload?.activityId === travelStarted.payload?.activityId), 'Exported history should include completion of that travel activity');
    assert(events.some((event) => event.type === 'contract_settled'
      && event.payload?.contractId === accepted.payload?.contractId && event.payload?.outcome === 'completed'),
    'Exported history should include completion of that travel contract');
    const visibleEntityLabels = await page.locator(
      '[data-testid="m4-arena"] option, [data-testid="m4-travel-destination"] option, [data-testid="m4-allies"] option, [data-testid="m4-opponents"] option',
    ).allTextContents();
    assert(visibleEntityLabels.some((label) => label.includes('隐叶村'))
      && visibleEntityLabels.some((label) => label.includes('竞技场')),
    'M4 entity choices should show localized province and arena names');
    assert(!visibleEntityLabels.some((label) => /shinobi-m[134]:|character_[a-f0-9]+/i.test(label)),
      'M4 entity choices should not expose raw content or character IDs');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Fresh travel UI overflows horizontally at the narrow viewport');
    assert(await page.getByTestId('m4-events').getAttribute('aria-label') === 'M4 近期事件，按时间倒序',
      'M4 event history should have an accessible label');
    await choose(page, 'm4-opponents', recipientCharacterId);
    const teams = await page.evaluate(() => Object.fromEntries(['m4-allies', 'm4-opponents'].map((testId) => {
      const select = document.querySelector(`[data-testid="${testId}"]`) as HTMLSelectElement;
      return [testId, [...select.selectedOptions].map((option) => option.value)];
    }))) as Record<string, string[]>;
    assert(!teams['m4-allies']!.some((characterId) => teams['m4-opponents']!.includes(characterId)),
      'Fresh encounter UI must keep the ally and opponent rosters disjoint');
    assert(teams['m4-opponents']!.includes(recipientCharacterId),
      'Fresh duel must include the NPC who completed the travel contract');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await writeFile(join(artifactDirectory, `${worldId}-04-fresh-travel-mobile.png`),
      await page.screenshot({ fullPage: true }), { flag: 'wx' });
    await choose(page, 'm4-mode', 'hostile');
    await choose(page, 'm4-objective', 'capture');
    const objectiveTargetLabel = page.getByTestId('m4-objective-target').locator('xpath=..');
    assert(await objectiveTargetLabel.isVisible()
      && (await objectiveTargetLabel.textContent())?.includes('目标角色'),
    'M4 capture target field should display its Chinese label');
    await choose(page, 'm4-objective', 'defeat');
    assert(await page.locator('[data-testid="m4-start-combat"]').isEnabled(),
      'Fresh M4 world should reach a duel after contract travel');
    await page.locator('[data-testid="m4-start-combat"]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="m4-status"]')?.textContent ?? '').startsWith('已提交：'));
    await page.getByTestId('m4-events').getByText(/战斗结束/).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Fresh duel UI overflows horizontally at the narrow viewport');
    const freshRoster = await page.getByTestId('m4-roster').textContent() ?? '';
    for (const field of ['省份', '活动', '生命值', '精力', '伤势']) {
      assert(freshRoster.includes(field), `Fresh roster should expose ${field}`);
    }
    const rosterTable = page.getByTestId('m4-roster').locator('table');
    const rosterScroll = await rosterTable.evaluate((table) => {
      const element = table as HTMLTableElement;
      const maxScrollLeft = element.scrollWidth - element.clientWidth;
      element.scrollLeft = 0;
      return maxScrollLeft;
    });
    await rosterTable.focus();
    await rosterTable.press('ArrowRight');
    const keyboardScrollLeft = await rosterTable.evaluate((table) => (table as HTMLTableElement).scrollLeft);
    await rosterTable.press('ArrowLeft');
    const keyboardScrollBackLeft = await rosterTable.evaluate((table) => (table as HTMLTableElement).scrollLeft);
    assert(rosterScroll > 0 && keyboardScrollLeft > 0 && keyboardScrollBackLeft < keyboardScrollLeft,
      `M4 roster keyboard scroll failed (max=${rosterScroll}, scrollLeft=${keyboardScrollLeft})`);
    await writeFile(join(artifactDirectory, `${worldId}-05-fresh-duel-mobile.png`),
      await page.screenshot({ fullPage: true }), { flag: 'wx' });
    console.log('M4 fresh create -> NPC contract travel -> duel PASS');

    await openM4Entry(page);
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-testid="m4-world-id"]').fill(worldId);
    await page.locator('[data-testid="m4-load"]').click();
    await page.getByTestId('m4-events').getByText(/战斗结束/).waitFor();
    console.log('M4 create -> travel -> combat -> reload -> reopen PASS');

    await openM4Entry(page);
    const naturalSquadSeed = `m4-natural-squad-ui-${Date.now()}`;
    await page.locator('[data-testid="m4-seed"]').fill(naturalSquadSeed);
    await page.locator('[data-testid="m4-create"]').click();
    await page.locator('[data-testid="m4-summary"]').getByText(/第 0 月.*修订 0/).waitFor();
    const naturalWorldSummary = await page.locator('[data-testid="m4-summary"]').textContent() ?? '';
    const naturalWorldId = naturalWorldSummary.match(/(world_[a-f0-9]+)/)?.[1];
    assert(naturalWorldId, 'Natural squad world id was not visible');
    const controlledRow = await page.getByTestId('m4-roster').locator('tbody tr').evaluateAll((elements) => {
      const rows = elements as HTMLTableRowElement[];
      const row = rows.find((candidate) => candidate.cells[0]?.textContent?.includes('受控'));
      return row ? {
        characterId: row.dataset.characterId ?? '',
        provinceId: row.dataset.provinceId ?? '',
      } : null;
    });
    assert(controlledRow?.characterId && controlledRow.provinceId, 'Natural squad world has no controlled province');
    await choose(page, 'm4-travel-destination', controlledRow.provinceId);
    for (let contract = 0; contract < 5; contract += 1) {
      await page.locator('[data-testid="m4-travel-to-province"]').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="m4-status"]')?.textContent ?? '')
        .startsWith('已发布前往'));
      await page.waitForFunction(() => (document.querySelector('[data-testid="m4-travel-to-province"]') as HTMLButtonElement | null)?.disabled === false);
    }
    let naturalAllies = await page.getByTestId('m4-allies').locator('option').allTextContents();
    for (let month = 0; month < 30 && naturalAllies.length < 4; month += 1) {
      const before = await page.locator('[data-testid="m4-summary"]').textContent();
      await page.locator('[data-testid="m4-advance"]').click();
      await page.waitForFunction((previous) => document.querySelector('[data-testid="m4-summary"]')?.textContent !== previous,
        before, { timeout: 30_000 });
      assert(await page.locator('[data-testid="m4-status"]').getAttribute('data-tone') !== 'bad',
        `Natural squad advance failed: ${await page.locator('[data-testid="m4-status"]').textContent()}`);
      naturalAllies = await page.getByTestId('m4-allies').locator('option').allTextContents();
    }
    assert(naturalAllies.length >= 4, 'Fresh-world route did not gather four available fighters at the controlled province');
    const naturalRoster = await page.getByTestId('m4-roster').textContent() ?? '';
    assert(naturalRoster.includes('训练中'), 'Natural roster should explain that busy characters are training');
    const naturalAllyOptions = await page.getByTestId('m4-allies').locator('option').evaluateAll((options) => options.map((option) => ({
      id: (option as HTMLOptionElement).value,
      label: option.textContent ?? '',
    })));
    const otherAllies = naturalAllyOptions.filter((option) => option.id !== controlledRow.characterId);
    assert(otherAllies.length >= 3, 'Fresh-world route has fewer than three additional eligible fighters');
    const chosenAllies = [controlledRow.characterId, otherAllies[0]!.id];
    const chosenOpponents = otherAllies.slice(1, 3).map((option) => option.id);
    await choose(page, 'm4-allies', chosenAllies);
    await choose(page, 'm4-opponents', chosenOpponents);
    const selectedNaturalAllies = await page.getByTestId('m4-allies').locator('option:checked')
      .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
    const selectedNaturalOpponents = await page.getByTestId('m4-opponents').locator('option:checked')
      .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
    assert(!selectedNaturalAllies.some((characterId) => selectedNaturalOpponents.includes(characterId)),
      'Natural squad UI must keep selected allies and opponents disjoint');
    await choose(page, 'm4-mode', 'hostile');
    assert(await page.locator('[data-testid="m4-start-combat"]').isEnabled(),
      `Fresh-world squad is not available: ${await page.getByTestId('m4-combat-hint').textContent()}`);
    await page.locator('[data-testid="m4-start-combat"]').click();
    await page.getByTestId('m4-events').getByText(/战斗结束/).waitFor();
    const naturalSquadScreenshot = join(artifactDirectory,
      `${naturalWorldId}-${Date.now()}-fresh-squad-mobile.png`);
    await writeFile(naturalSquadScreenshot, await page.screenshot({ fullPage: true }), { flag: 'wx' });
    console.log(`M4 fresh create -> five travel contracts -> natural 2v2 squad PASS (${naturalSquadSeed})`);

    await openM4Entry(page);
    await importFixture(page, await archiveFixture(`m4-browser-duel-${Date.now()}`, 1));
    console.log('M4 hostile duel UI PASS');
    await openM4Entry(page);
    const importedSquadWorldId = await importFixture(page, await archiveFixture(`m4-browser-squad-${Date.now()}`, 3));
    console.log('M4 hostile squad UI PASS');
    await openM4Entry(page);
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-testid="m4-world-id"]').fill(importedSquadWorldId);
    await page.locator('[data-testid="m4-load"]').click();
    await page.locator('[data-testid="m4-summary"]').waitFor({ state: 'visible' });
    assert((await page.locator('[data-testid="m4-summary"]').textContent())?.includes(importedSquadWorldId),
      'Reopened portable archive summary does not identify the imported world');
    const reopenedOutcome = await page.getByTestId('m4-outcome').textContent() ?? '';
    assert(reopenedOutcome.length > 0 && !reopenedOutcome.includes('No encounter resolved yet.'),
      'Reopened portable archive did not restore the combat outcome');
    assert(await page.getByTestId('m4-roster').locator('tbody tr').count() >= 6,
      'Reopened portable 3v3 archive did not restore the roster');
    console.log('M4 imported portable squad -> reload -> reopen PASS');
    assert(errors.length === 0, `Browser errors: ${errors.join(' | ')}`);
    console.log('M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)');
    await context.close();
  } finally {
    await browser?.close();
    server.kill();
  }
}

await main();
