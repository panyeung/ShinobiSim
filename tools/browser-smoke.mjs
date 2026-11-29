import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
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

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function checksum(value) {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`;
}

function stableId(prefix, material) {
  return `${prefix}_${createHash('sha256').update(material).digest('hex').slice(0, 12)}`;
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
  const status = await page.locator('[data-testid="status"]').textContent().catch(() => null);
  const progress = await page.locator('[data-testid="progress-label"]').textContent().catch(() => null);
  throw new Error(`Timed out waiting for ${selector}; last text: ${JSON.stringify(last)}; status: ${JSON.stringify(status)}; progress: ${JSON.stringify(progress)}`);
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
    const m0FixturePath = path.join(root, 'tests', 'fixtures', 'm0-v1-save.json');
    const m0Archive = JSON.parse(readFileSync(m0FixturePath, 'utf8'));
    const m0WorldId = m0Archive.state.worldId;

    const corruptArchive = globalThis.structuredClone(m0Archive);
    const lastIdCharacter = corruptArchive.state.worldId.at(-1);
    corruptArchive.state.worldId = `${corruptArchive.state.worldId.slice(0, -1)}${lastIdCharacter === '0' ? '1' : '0'}`;
    const conflictingArchive = globalThis.structuredClone(m0Archive);
    const pack = conflictingArchive.state.content.packs[0];
    pack.version = '0.1.1';
    pack.hash = checksum({ id: pack.id, version: pack.version, definitions: [] });
    conflictingArchive.state.content.hash = checksum({
      definitionFormat: 1,
      packs: conflictingArchive.state.content.packs,
    });
    conflictingArchive.state.worldId = stableId(
      'world',
      `${conflictingArchive.state.engineVersion}|${conflictingArchive.state.content.hash}|${conflictingArchive.state.seed}`,
    );
    conflictingArchive.state.controllerId = stableId(
      'player',
      `${conflictingArchive.state.engineVersion}|${conflictingArchive.state.worldId}|controller|${conflictingArchive.state.seed}`,
    );
    conflictingArchive.contentManifestHash = conflictingArchive.state.content.hash;
    conflictingArchive.checksum = checksum(conflictingArchive.state);

    // Seed pre-existing records directly: importing a corrupt archive must be
    // rejected, while corrupt rows in an existing database remain exportable.
    await page.evaluate(async (records) => {
      const database = await new Promise((resolve, reject) => {
        const request = globalThis.indexedDB.open('shinobi-chronicles', 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const transaction = database.transaction('worlds', 'readwrite');
          for (const { archive, savedAtEpochMs } of records) {
            transaction.objectStore('worlds').put({
              worldId: archive.state.worldId,
              revision: archive.state.revision,
              savedAtEpochMs,
              archive,
            });
          }
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        database.close();
      }
    }, [
      { archive: corruptArchive, savedAtEpochMs: 1 },
      { archive: m0Archive, savedAtEpochMs: 2 },
      { archive: conflictingArchive, savedAtEpochMs: 3 },
    ]);
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-testid="load-latest"]').waitFor({ state: 'visible' });
    await page.click('[data-testid="load-latest"]');
    await waitForText(page, '[data-testid="summary-world"]', (value) => value === worldId);
    const corruptRow = page.locator(`[data-testid="saved-world-${corruptArchive.state.worldId}"]`);
    await corruptRow.waitFor({ state: 'visible' });
    const corruptMigration = corruptRow.locator('[data-action="migrate-legacy"]');
    assert(await corruptMigration.count() === 0, 'corrupt M0 archive exposed migration controls');
    assert(
      (await text(corruptRow, '.action-reason')) ===
        'M0 archive failed integrity validation; raw export is unverified and migration is unavailable.',
      'corrupt archive did not expose the exact migration-unavailable reason',
    );
    assert(
      await corruptRow.locator('[data-action="export-raw-unverified"]').isVisible(),
      'corrupt archive did not offer an explicitly unverified raw export',
    );

    const legacyRow = page.locator(`[data-testid="saved-world-${m0WorldId}"]`);
    await legacyRow.waitFor({ state: 'visible' });
    assert(
      (await text(legacyRow, '[data-testid="compatibility"]')).includes('incompatible'),
      'M0 save was not labeled incompatible',
    );

    const legacyExportButton = legacyRow.locator('[data-action="export-legacy"]');
    await legacyExportButton.focus();
    const legacyDownloadPromise = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    const legacyDownload = await legacyDownloadPromise;
    const legacyExportPath = path.join(tmpdir(), `shinobi-legacy-export-${Date.now()}.json`);
    await legacyDownload.saveAs(legacyExportPath);
    assert(
      JSON.stringify(JSON.parse(readFileSync(legacyExportPath, 'utf8'))) ===
        JSON.stringify(m0Archive),
      'legacy backup export changed the original M0 archive',
    );

    await secondPage.evaluate((sourceWorldId) => {
      const harness = globalThis;
      harness.__m1SourceLockRequest = globalThis.navigator.locks.request(`shinobi-chronicles:world:${sourceWorldId}`, () => {
        harness.__m1SourceLockHeld = true;
        return new Promise((resolve) => {
          harness.__releaseM1SourceLock = resolve;
        });
      });
    }, m0WorldId);
    await secondPage.waitForFunction(() => globalThis.__m1SourceLockHeld === true);
    // Availability is sampled when the list refreshes; reload to make the
    // cross-tab lock state visible in this tab's disabled-control projection.
    await page.reload({ waitUntil: 'load' });
    await legacyRow.waitFor({ state: 'visible' });
    const lockedMigration = legacyRow.locator('[data-action="migrate-legacy"]');
    assert(await lockedMigration.isDisabled(), 'migration stayed enabled while another tab owns M0 source');
    const lockedReasonId = await lockedMigration.getAttribute('aria-describedby');
    assert(lockedReasonId, 'disabled locked migration has no accessible reason');
    assert(
      (await text(page, `#${lockedReasonId}`)) ===
        'Another tab owns this timeline; close or switch it before migration.',
      'source-lock migration reason differs from the contract',
    );
    assert(await legacyRow.locator('[data-action="export-legacy"]').isEnabled(), 'source lock disabled legacy export');
    await secondPage.evaluate(async () => {
      globalThis.__releaseM1SourceLock?.();
      await globalThis.__m1SourceLockRequest;
    });
    await page.reload({ waitUntil: 'load' });
    await legacyRow.waitFor({ state: 'visible' });

    const migrateButton = legacyRow.locator('[data-action="migrate-legacy"]');
    await migrateButton.focus();
    const migrateFocusStyle = await migrateButton.evaluate((control) => globalThis.getComputedStyle(control).outlineStyle);
    assert(migrateFocusStyle !== 'none', 'migration control has no visible keyboard focus');
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Migrated'));
    const migratedWorldId = await waitForText(
      page,
      '[data-testid="summary-world"]',
      (value) => value.startsWith('world_') && value !== m0WorldId,
    );
    assert(migratedWorldId !== m0WorldId, 'migration reused the M0 world identity');
    assert(
      await legacyRow.locator('[data-action="open-migrated"]').isVisible(),
      'matching migration lineage did not offer Open migrated world',
    );
    assert(
      await legacyRow.locator('[data-action="export-legacy"]').isVisible(),
      'legacy export disappeared after migration',
    );

    const conflictingRow = page.locator(`[data-testid="saved-world-${conflictingArchive.state.worldId}"]`);
    await conflictingRow.waitFor({ state: 'visible' });
    const conflictingMigration = conflictingRow.locator('[data-action="migrate-legacy"]');
    assert(await conflictingMigration.isDisabled(), 'conflicting migration target remained enabled');
    const conflictReasonId = await conflictingMigration.getAttribute('aria-describedby');
    assert(conflictReasonId, 'disabled conflicting migration has no accessible reason');
    assert(
      (await text(page, `#${conflictReasonId}`)) ===
        'A different M1 world already uses this identity; the M0 source is preserved.',
      'target-conflict migration reason differs from the contract',
    );
    assert(
      await conflictingRow.locator('[data-action="export-legacy"]').isEnabled(),
      'target conflict disabled legacy export',
    );

    const roster = page.locator('[data-testid="character-roster"]');
    await roster.waitFor({ state: 'visible' });
    const firstCharacter = roster.locator('[data-character-id]').first();
    await firstCharacter.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="character-inspector"]').waitFor({ state: 'visible' });
    const statusControl = page.locator('[data-testid="status"]');
    assert((await statusControl.getAttribute('role')) === 'status', 'status is not exposed semantically');
    assert((await text(page, '[data-testid="status"]')).length > 0, 'status has no text independent of color');
    assert(
      (await text(page, '[data-testid="debug-omniscient-label"]')).toLowerCase().includes('debug'),
      'objective inspector did not show its debug/omniscient label',
    );
    assert(
      (await page.locator('[data-testid="character-inspector"]').getAttribute('tabindex')) !== null,
      'inspector is not reachable as a keyboard focus target',
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert(
      await page.evaluate(() => globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches),
      'reduced-motion media preference was not applied in the smoke context',
    );
    const reducedMotionRule = await page.evaluate(() => {
      const findRule = (rules, insideReducedMotion = false) => {
        for (const rule of rules) {
          const isReducedMotion = insideReducedMotion ||
            (rule.conditionText ?? '').includes('prefers-reduced-motion: reduce');
          if (rule.cssRules) {
            const nested = findRule(rule.cssRules, isReducedMotion);
            if (nested) return nested;
          }
          if (isReducedMotion && rule.selectorText === 'button:active' && rule.style?.transform === 'none') {
            return true;
          }
        }
        return false;
      };
      return [...globalThis.document.styleSheets].some((sheet) => {
        try {
          return findRule(sheet.cssRules);
        } catch {
          return false;
        }
      });
    });
    assert(reducedMotionRule, 'reduced-motion CSS behavior is missing');
    const focusStyle = await page.evaluate(() => {
      const control = globalThis.document.querySelector('[data-testid="character-inspector"]');
      if (!control) return '';
      control.focus();
      return globalThis.getComputedStyle(control).outlineStyle;
    });
    assert(focusStyle !== 'none', 'keyboard focus is not visibly outlined on the inspector');
    console.log('PASS M0 backup, migration and keyboard inspector');

    assert(pageErrors.length === 0, `browser reported errors: ${pageErrors.join(' | ')}`);
    console.log('M1 browser smoke PASS');
  } finally {
    await browser?.close();
    server.kill();
    if (process.env.SMOKE_DEBUG) console.error(serverLog);
  }
}

main().catch((error) => {
  console.error(`M1 browser smoke FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
