import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.SMOKE_PORT ?? 4176);
const url = `http://127.0.0.1:${port}/`;

const candidates = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function findBrowser() {
  return candidates.find((candidate) => existsSync(candidate));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitForServer(target, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(target);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Vite preview server did not start at ${target}`);
}

async function text(page, selector) {
  return (await page.locator(selector).textContent()) ?? '';
}

async function waitForText(page, selector, predicate, timeoutMs = 15_000) {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeoutMs) {
    last = await text(page, selector);
    if (predicate(last)) return last;
    await page.waitForTimeout(50);
  }
  throw new Error(`Timed out waiting for ${selector}; last text: ${JSON.stringify(last)}`);
}

async function main() {
  const browserPath = findBrowser();
  if (!browserPath) {
    throw new Error('No installed Chrome/Edge found. Set CHROME_PATH; this script never downloads browsers.');
  }
  if (!existsSync(path.join(root, 'dist', 'index.html'))) {
    throw new Error('dist/index.html is missing. Run `npm run build` before the browser smoke.');
  }

  // Serve the production artifact, not the dev server, so the smoke covers what
  // a user actually downloads.
  const server = spawn(
    process.execPath,
    [
      path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
      'preview',
      '--port',
      String(port),
      '--strictPort',
      '--host',
      '127.0.0.1',
    ],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let serverLog = '';
  server.stdout.on('data', (chunk) => {
    serverLog += chunk.toString();
  });
  server.stderr.on('data', (chunk) => {
    serverLog += chunk.toString();
  });

  let browser;
  try {
    await waitForServer(url);
    browser = await chromium.launch({ executablePath: browserPath, headless: true });
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
    });

    await page.goto(url, { waitUntil: 'load' });
    await page.locator('[data-testid="create"]').waitFor({ state: 'visible' });

    // [UI-03] Create through the keyboard and advance with Ctrl+Enter. Automated
    // keyboard coverage is a backstop; manual acceptance is still required.
    await page.focus('[data-testid="seed"]');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('m0-browser-smoke');
    await page.keyboard.press('Tab');
    const focusedTestId = await page.evaluate(
      () => globalThis.document.activeElement?.getAttribute('data-testid') ?? null,
    );
    assert(focusedTestId === 'create', `Tab did not reach Create; focus was ${focusedTestId}`);
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="summary-world"]', (value) => value.startsWith('world_'));
    await waitForText(page, '[data-testid="summary-revision"]', (value) => value === '0');
    const worldId = await text(page, '[data-testid="summary-world"]');
    console.log(`PASS create world=${worldId} (keyboard)`);

    await page.fill('[data-testid="months"]', '12');
    await page.focus('[data-testid="seed"]');
    await page.keyboard.press('Control+Enter');
    await waitForText(page, '[data-testid="summary-revision"]', (value) => value === '12');
    const hashAt12 = await text(page, '[data-testid="summary-hash"]');
    assert(hashAt12.startsWith('sha256:'), 'state hash was not exposed after advancing');
    console.log(`PASS advance revision=12 hash=${hashAt12} (Ctrl+Enter)`);

    await page.click('[data-testid="save"]');
    await waitForText(page, '[data-testid="status"]', (value) => value.includes('Saved revision 12'));
    console.log('PASS save revision=12');

    const downloadPromise = page.waitForEvent('download');
    await page.click('[data-testid="export"]');
    const download = await downloadPromise;
    const exportPath = path.join(tmpdir(), `shinobi-browser-smoke-${Date.now()}.json`);
    await download.saveAs(exportPath);
    const exportedText = readFileSync(exportPath, 'utf8');
    assert(exportedText.includes('"format":"shinobi-chronicles-save"'), 'export was not a save archive');
    console.log(`PASS export bytes=${exportedText.length}`);

    await page.fill('[data-testid="months"]', '60');
    await page.click('[data-testid="advance"]');
    await waitForText(page, '[data-testid="progress-label"]', (value) => /^[1-9]\d* \/ 60 months$/.test(value));

    // [UI-04] Conflicting controls are disabled while cancellation stays available.
    assert(
      await page.isDisabled('[data-testid="advance"]'),
      'advance stayed enabled during a long advance',
    );
    assert(await page.isDisabled('[data-testid="save"]'), 'save stayed enabled during a long advance');
    assert(
      await page.isEnabled('[data-testid="cancel"]'),
      'cancel was not enabled during a long advance',
    );
    console.log('PASS busy controls disable conflicting actions');

    await page.click('[data-testid="cancel"]');
    const cancelStatus = await waitForText(
      page,
      '[data-testid="status"]',
      (value) => value.startsWith('Cancelled after'),
    );
    const revisionAfterCancel = await waitForText(
      page,
      '[data-testid="summary-revision"]',
      (value) => Number(value) > 12,
    );
    const hashAfterCancel = await text(page, '[data-testid="summary-hash"]');
    console.log(`PASS cancel ${cancelStatus} revision=${revisionAfterCancel}`);

    await waitForText(page, '[data-testid="progress-label"]', (value) => value === 'Idle');
    assert(
      await page.isEnabled('[data-testid="advance"]'),
      'advance did not re-enable after cancellation',
    );
    assert(
      await page.isDisabled('[data-testid="cancel"]'),
      'cancel stayed enabled after the advance settled',
    );
    console.log('PASS controls reset after cancellation');

    // Autosave already wrote the cancelled boundary; this save is idempotent and
    // still proves the manual path reports the committed revision.
    await page.click('[data-testid="save"]');
    await waitForText(page, '[data-testid="status"]', (value) =>
      value.includes(`Saved revision ${revisionAfterCancel}`),
    );
    console.log(`PASS save revision=${revisionAfterCancel}`);

    await page.setInputFiles('[data-testid="import"]', exportPath);
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Imported'));
    const hashAfterImport = await waitForText(
      page,
      '[data-testid="summary-hash"]',
      (value) => value === hashAt12,
    );
    console.log(`PASS import restores hash=${hashAfterImport}`);

    await page.click('[data-testid="load-latest"]');
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Loaded'));
    const hashAfterLoad = await waitForText(
      page,
      '[data-testid="summary-hash"]',
      (value) => value === hashAfterCancel,
    );
    assert(
      hashAfterLoad === hashAfterCancel,
      'load did not restore the newest autosaved commit',
    );
    console.log(`PASS load restores hash=${hashAfterLoad}`);

    // [UI-09] A second tab must not become a writer for the active timeline.
    const secondPage = await context.newPage();
    secondPage.on('pageerror', (error) => pageErrors.push(error.message));
    secondPage.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
    });
    await secondPage.goto(url, { waitUntil: 'load' });
    await secondPage.locator('[data-testid="load-latest"]').waitFor({ state: 'visible' });
    await secondPage.click('[data-testid="load-latest"]');
    await waitForText(secondPage, '[data-testid="summary-world"]', (value) => value === worldId);
    assert(
      await secondPage.isDisabled('[data-testid="advance"]'),
      'second tab could advance a timeline already owned by the first tab',
    );
    assert(
      await secondPage.isDisabled('[data-testid="save"]'),
      'second tab could save a timeline already owned by the first tab',
    );
    console.log('PASS second tab remains read-only for the active timeline');

    const unsupportedPage = await context.newPage();
    unsupportedPage.on('pageerror', (error) => pageErrors.push(error.message));
    unsupportedPage.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
    });
    await unsupportedPage.addInitScript(() => {
      Object.defineProperty(globalThis.navigator, 'locks', {
        configurable: true,
        value: undefined,
      });
    });
    await unsupportedPage.goto(url, { waitUntil: 'load' });
    await unsupportedPage.locator('[data-testid="load-latest"]').waitFor({ state: 'visible' });
    await unsupportedPage.click('[data-testid="load-latest"]');
    await waitForText(unsupportedPage, '[data-testid="summary-world"]', (value) => value === worldId);
    await waitForText(unsupportedPage, '[data-testid="status"]', (value) =>
      value.includes('locking is unavailable'),
    );
    assert(
      await unsupportedPage.isDisabled('[data-testid="advance"]'),
      'tab without Web Locks support was allowed to advance a world',
    );
    console.log('PASS missing Web Locks support stays read-only');

    // [M1-UI-01/02, M1-PER-02/04] Restored M0 archives remain visible and can
    // be backed up and migrated without replacing the original source record.
    const m0ArchivePath = path.join(root, 'tests', 'fixtures', 'm0-v1-save.json');
    const m0Archive = JSON.parse(readFileSync(m0ArchivePath, 'utf8'));
    const m0WorldId = m0Archive.state.worldId;
    await page.setInputFiles('[data-testid="import"]', m0ArchivePath);
    await waitForText(page, '[data-testid="status"]', (value) => value.includes('incompatible'));
    const legacyRow = page.locator(`[data-testid="saved-world-${m0WorldId}"]`);
    await legacyRow.waitFor({ state: 'visible' });
    assert(
      (await text(legacyRow, '[data-testid="compatibility"]')).includes('incompatible'),
      'M0 save was not labeled incompatible',
    );

    const legacyDownloadPromise = page.waitForEvent('download');
    await legacyRow.locator('[data-action="export-legacy"]').click();
    const legacyDownload = await legacyDownloadPromise;
    const legacyExportPath = path.join(tmpdir(), `shinobi-legacy-export-${Date.now()}.json`);
    await legacyDownload.saveAs(legacyExportPath);
    assert(
      JSON.stringify(JSON.parse(readFileSync(legacyExportPath, 'utf8'))) ===
        JSON.stringify(m0Archive),
      'legacy backup export changed the original M0 archive',
    );

    await legacyRow.locator('[data-action="migrate-legacy"]').click();
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Migrated'));
    const migratedWorldId = await waitForText(
      page,
      '[data-testid="summary-world"]',
      (value) => value.startsWith('world_') && value !== m0WorldId,
    );
    assert(migratedWorldId !== m0WorldId, 'migration reused the M0 world identity');

    const roster = page.locator('[data-testid="character-roster"]');
    await roster.waitFor({ state: 'visible' });
    const firstCharacter = roster.locator('[data-character-id]').first();
    await firstCharacter.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="character-inspector"]').waitFor({ state: 'visible' });
    assert(
      (await text(page, '[data-testid="debug-omniscient-label"]')).includes('debug'),
      'objective inspector did not show its debug/omniscient label',
    );
    assert(
      (await page.locator('[data-testid="character-inspector"]').getAttribute('tabindex')) !== null,
      'inspector is not reachable as a keyboard focus target',
    );
    console.log('PASS M0 backup, migration and keyboard inspector');

    assert(pageErrors.length === 0, `browser reported errors: ${pageErrors.join(' | ')}`);
    console.log('M0 browser smoke PASS');
  } finally {
    await browser?.close();
    server.kill();
    if (process.env.SMOKE_DEBUG) console.error(serverLog);
  }
}

main().catch((error) => {
  console.error(`M0 browser smoke FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
