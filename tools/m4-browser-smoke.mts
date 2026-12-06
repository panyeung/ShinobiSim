import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

import { chromium, type Browser, type Page } from 'playwright-core';
import { IDBFactory } from 'fake-indexeddb';

import { createM4PortableArchive, serializeM4PortableArchive } from '../src/persistence/m4Archive';
import { openM3SaveStore } from '../src/persistence/m3Store';
import { createM4Registry, m4Content } from '../src/simulation/core/m4Content';
import { openM4SaveStore } from '../src/persistence/m4Store';
import type { M4WorldState } from '../src/simulation/core/m4State';
import { M4EngineService } from '../src/workers/m4EngineService';

const root = process.cwd();
const browserPath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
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

async function archiveFixture(seed: string, teamSize: 1 | 3): Promise<{ text: string; allyIds: string[]; opponentIds: string[] }> {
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
  return { text: serializeM4PortableArchive(archive), allyIds, opponentIds };
}

async function choose(page: Page, testId: string, values: string | string[]): Promise<void> {
  await page.locator(`[data-testid="${testId}"]`).selectOption(values);
}

async function openM4Entry(page: Page): Promise<void> {
  if (await page.locator('[data-testid="m4-entry"]').count()) return;
  await page.locator('[data-testid="m4-back"]').click();
  await page.locator('[data-testid="m4-entry"]').waitFor({ state: 'visible' });
}

async function importFixture(page: Page, fixture: Awaited<ReturnType<typeof archiveFixture>>): Promise<void> {
  await page.locator('[data-testid="m4-seed"]').fill(`m4-browser-import-${Date.now()}`);
  await page.locator('[data-testid="m4-create"]').click();
  await page.locator('[data-testid="m4-summary"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m4-import-file"]').setInputFiles({
    name: 'm4-browser-fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(fixture.text),
  });
  await page.waitForFunction(() => (document.querySelector('[data-testid="m4-status"]')?.textContent ?? '').includes('imported and validated'));
  await choose(page, 'm4-mode', 'hostile');
  await choose(page, 'm4-allies', fixture.allyIds);
  await choose(page, 'm4-opponents', fixture.opponentIds);
  await page.locator('[data-testid="m4-start-combat"]').waitFor({ state: 'visible' });
  assert(await page.locator('[data-testid="m4-start-combat"]').isEnabled(), 'Encounter should be enabled');
  await page.locator('[data-testid="m4-start-combat"]').click();
  await page.waitForFunction(() => /^(applied|interrupted|Combat rejected|Duplicate)/.test(document.querySelector('[data-testid="m4-status"]')?.textContent ?? ''));
  const commandStatus = await page.locator('[data-testid="m4-status"]').textContent() ?? '';
  assert(/^(applied|interrupted):/.test(commandStatus), `Combat command did not commit: ${commandStatus}`);
  await page.getByTestId('m4-events').getByText(/combat_encounter_resolved/).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'M4 layout overflows horizontally');
  await page.waitForFunction(() => (document.querySelector('[data-testid="m4-start-combat"]') as HTMLButtonElement | null)?.disabled === true);
  await page.waitForFunction(() => (document.querySelector('[data-testid="m4-combat-hint"]')?.textContent ?? '').includes('already has its one combat encounter'));
}

async function main(): Promise<void> {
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
    browser = await chromium.launch({ executablePath: browserPath, headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(url, { waitUntil: 'load' });

    await page.locator('[data-testid="m4-seed"]').fill(`m4-browser-smoke-${Date.now()}`);
    await page.locator('[data-testid="m4-create"]').click();
    await page.locator('[data-testid="m4-summary"]').getByText(/month 0 · revision 0/).waitFor();
    const initialSummary = await page.locator('[data-testid="m4-summary"]').textContent() ?? '';
    const worldId = initialSummary.match(/World (world_[a-f0-9]+) ·/)?.[1];
    assert(worldId, 'Created M4 world id was not visible');
    await page.locator('[data-testid="m4-advance"]').click();
    await page.locator('[data-testid="m4-summary"]').getByText(/month 1 · revision 1/).waitFor();
    await openM4Entry(page);
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-testid="m4-world-id"]').fill(worldId);
    await page.locator('[data-testid="m4-load"]').click();
    await page.locator('[data-testid="m4-summary"]').getByText(/month 1 · revision 1/).waitFor();
    console.log('M4 create → advance → reload → reopen PASS');

    await openM4Entry(page);
    await importFixture(page, await archiveFixture(`m4-browser-duel-${Date.now()}`, 1));
    console.log('M4 hostile duel UI PASS');
    await openM4Entry(page);
    await importFixture(page, await archiveFixture(`m4-browser-squad-${Date.now()}`, 3));
    console.log('M4 hostile squad UI PASS');
    assert(errors.length === 0, `Browser errors: ${errors.join(' | ')}`);
    console.log('M4 browser smoke PASS (automated production build; staged portable combat fixtures)');
    await context.close();
  } finally {
    await browser?.close();
    server.kill();
  }
}

await main();
