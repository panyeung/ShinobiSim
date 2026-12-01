import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as fc from 'fast-check';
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

export function previewServerArgs(previewPort) {
  return [
    path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
    'preview',
    '--port',
    String(previewPort),
    '--strictPort',
    '--host',
    '127.0.0.1',
    '--bypass-lock',
  ];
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

async function focusByKeyboard(page, selector) {
  await page.evaluate(() => {
    globalThis.document.body.tabIndex = -1;
    globalThis.document.body.focus();
  });
  const target = page.locator(selector);
  for (let i = 0; i < 200; i += 1) {
    await page.keyboard.press('Tab');
    const state = await target.evaluate((element) => ({
      focused: element === globalThis.document.activeElement,
      outline: globalThis.getComputedStyle(element).outlineStyle,
    }));
    if (state.focused) {
      assert(state.outline !== 'none', `keyboard focus is not visibly outlined on ${selector}`);
      return state.outline;
    }
  }
  throw new Error(`Keyboard tab order did not reach ${selector}`);
}

/**
 * [M2-DET-02] One isolated fresh context with its own storage partition and a
 * frozen wall clock. It creates the fixed-seed world, advances the fixed
 * 12-month stream through the production UI, saves, and reads the durable
 * objective archive back through one readonly IndexedDB transaction.
 */
async function runDeterminismContext(browser, label, seed, frozenEpochMs) {
  const context = await browser.newContext();
  const errors = [];
  try {
    await context.addInitScript((epoch) => {
      Date.now = () => epoch;
    }, frozenEpochMs);

    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });

    await page.goto(url, { waitUntil: 'load' });
    const observedNow = await page.evaluate(() => Date.now());
    assert(
      observedNow === frozenEpochMs,
      `${label} clock freeze did not apply: expected ${frozenEpochMs}, saw ${observedNow}`,
    );
    const preexistingWorldCount = await page.evaluate(async () => {
      const databases = await globalThis.indexedDB.databases();
      if (!databases.some((database) => database.name === 'shinobi-chronicles')) return 0;
      const database = await new Promise((resolve, reject) => {
        const request = globalThis.indexedDB.open('shinobi-chronicles');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const request = database.transaction('worlds', 'readonly').objectStore('worlds').count();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      } finally {
        database.close();
      }
    });
    assert(
      preexistingWorldCount === 0,
      `${label} was not a fresh storage partition: ${preexistingWorldCount} worlds already exist`,
    );
    await page.locator('[data-testid="create"]').waitFor({ state: 'visible' });

    await page.fill('[data-testid="seed"]', seed);
    await page.click('[data-testid="create"]');
    await waitForText(page, '[data-testid="summary-world"]', (value) => value.startsWith('world_'));
    await waitForText(page, '[data-testid="summary-revision"]', (value) => value === '0');
    const worldId = await text(page, '[data-testid="summary-world"]');

    await page.fill('[data-testid="months"]', '12');
    await page.click('[data-testid="advance"]');
    await waitForText(page, '[data-testid="status"]', (value) => value === 'Advanced 12 months.');
    await waitForText(page, '[data-testid="summary-revision"]', (value) => value === '12');
    await waitForText(page, '[data-testid="progress-label"]', (value) => value === 'Idle');
    const stateHash = await text(page, '[data-testid="summary-hash"]');
    assert(stateHash.startsWith('sha256:'), `${label} did not expose a canonical state hash`);

    await page.click('[data-testid="save"]');
    await waitForText(page, '[data-testid="status"]', (value) => value.includes('Saved revision 12'));

    const durable = await page.evaluate(async (targetWorldId) => {
      const database = await new Promise((resolve, reject) => {
        const request = globalThis.indexedDB.open('shinobi-chronicles');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const transaction = database.transaction(
          ['worlds', 'objectiveArchives', 'objectiveEvents'],
          'readonly',
        );
        const settled = new Promise((resolve, reject) => {
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
        const result = (request) =>
          new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        const [head, header, batches, worldCount] = await Promise.all([
          result(transaction.objectStore('worlds').get(targetWorldId)),
          result(transaction.objectStore('objectiveArchives').get(targetWorldId)),
          result(transaction.objectStore('objectiveEvents').index('worldId').getAll(targetWorldId)),
          result(transaction.objectStore('worlds').count()),
        ]);
        await settled;
        return {
          savedAtEpochMs: head === undefined ? null : head.savedAtEpochMs,
          storedRevision: head === undefined ? null : head.revision,
          header: header ?? null,
          batches,
          worldCount,
        };
      } finally {
        database.close();
      }
    }, worldId);

    assert(durable.header, `${label} wrote no durable objective archive header`);
    assert(
      durable.header.worldId === worldId,
      `${label} durable header belongs to ${durable.header.worldId}`,
    );
    assert(durable.storedRevision === 12, `${label} durable head did not store revision 12`);
    assert(
      durable.worldCount === 1,
      `${label} was not isolated: ${durable.worldCount} saved worlds exist in its partition`,
    );
    assert(
      Array.isArray(durable.batches) && durable.batches.length > 0,
      `${label} wrote no durable objective event batches`,
    );
    // Canonical content of the durable archive: every stored batch body in
    // contiguous sequence order, hashed with this script's checksum helper.
    const batchBodies = durable.batches
      .slice()
      .sort((left, right) => left.firstSequence - right.firstSequence)
      .map((batch) => ({
        worldId: batch.worldId,
        firstSequence: batch.firstSequence,
        lastSequence: batch.lastSequence,
        revisionBefore: batch.revisionBefore,
        revisionAfter: batch.revisionAfter,
        kind: batch.kind,
        operationId: batch.operationId,
        events: batch.events,
      }));
    assert(
      batchBodies.every((batch) => batch.worldId === worldId),
      `${label} durable archive contains a batch from another world`,
    );
    const archiveHash = checksum({ header: durable.header, batches: batchBodies });

    assert(errors.length === 0, `${label} browser reported errors: ${errors.join(' | ')}`);
    return { worldId, stateHash, archiveHash, savedAtEpochMs: durable.savedAtEpochMs };
  } finally {
    await context.close();
  }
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
  const server = spawn(process.execPath, previewServerArgs(port), {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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

    // Importing an older archive with this world's identity must not replace
    // the newer saved head. Verify that conflict in the source partition, then
    // verify the portable archive in a fresh IndexedDB partition.
    await page.setInputFiles('[data-testid="import"]', exportPath);
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('IMPORT_CONFLICT'));
    assert(
      (await text(page, '[data-testid="summary-hash"]')) === hashAfterCancel,
      'conflicting import changed the active world',
    );

    const importContext = await browser.newContext();
    try {
      const importPage = await importContext.newPage();
      importPage.on('pageerror', (error) => pageErrors.push(error.message));
      importPage.on('console', (message) => {
        if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
      });
      await importPage.goto(url, { waitUntil: 'load' });
      await importPage.locator('[data-testid="create"]').waitFor({ state: 'visible' });
      await importPage.setInputFiles('[data-testid="import"]', exportPath);
      await waitForText(importPage, '[data-testid="status"]', (value) => value.startsWith('Imported'));
      const hashAfterImport = await waitForText(
        importPage,
        '[data-testid="summary-hash"]',
        (value) => value === hashAt12,
      );
      console.log(`PASS import restores hash=${hashAfterImport} in a fresh storage partition`);
    } finally {
      await importContext.close();
    }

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
        const request = globalThis.indexedDB.open('shinobi-chronicles');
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

    await focusByKeyboard(page, `[data-testid="saved-world-${m0WorldId}"] [data-action="export-legacy"]`);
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
    await focusByKeyboard(page, `[data-testid="saved-world-${m0WorldId}"] [data-action="migrate-legacy"]`);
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
    const inspectedCharacterId = await firstCharacter.getAttribute('data-character-id');
    assert(inspectedCharacterId, 'roster inspection control did not expose its character ID');
    await focusByKeyboard(page, `[data-testid="character-roster"] [data-character-id="${inspectedCharacterId}"]`);
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="character-inspector"]', (value) => value.includes(inspectedCharacterId));
    assert(await text(page, '[data-testid="focus-state"]') === 'Observer mode', 'inspecting a character changed observer focus');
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
    // [M2-UI-01/02] Focus can be assigned and returned to observer mode. Birth
    // is an explicit keyboard action and its family evidence appears in the inspector.
    const livingRow = page.locator('[data-testid^="roster-"]').filter({ hasText: 'living' }).first();
    const livingRowId = await livingRow.getAttribute('data-testid');
    const parentId = livingRowId?.slice('roster-'.length);
    const rowParts = ((await livingRow.locator('span').first().textContent()) ?? '').split(' · ');
    const templateId = rowParts[2];
    const locationId = rowParts[4];
    assert(parentId && templateId && locationId, 'living roster row did not expose birth inputs');

    const focusableTargets = [
      '[data-testid="character-inspector"]',
      `[data-testid="roster-${parentId}"] [data-action="focus-character"]`,
      '[data-testid="create-birth"]',
      '[data-testid="start-teaching"]',
    ];
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: focusableTargets.length - 1 }),
      async (targetIndex) => {
        const selector = focusableTargets[targetIndex];
        assert(selector, 'generated keyboard target was absent');
        const outline = await focusByKeyboard(page, selector);
        assert(outline !== 'none', `keyboard focus is not visibly outlined on ${selector}`);
      },
    ), { seed: 20261130, numRuns: 12 });
    await focusByKeyboard(page, `[data-testid="roster-${parentId}"] [data-action="focus-character"]`);
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="focus-state"]', (value) => value === `Focused: ${parentId}`);
    await focusByKeyboard(page, '[data-testid="clear-focus"]');
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="focus-state"]', (value) => value === 'Observer mode');

    const birthOptions = [
      { templateId: 'shinobi-m1:character-sakura', locationIds: ['shinobi-m1:location-hidden-leaf'] },
      { templateId: 'shinobi-m1:character-ren', locationIds: ['shinobi-m1:location-river-crossing'] },
      { templateId: 'shinobi-m1:character-taro', locationIds: ['shinobi-m1:location-training-ground'] },
    ];
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: birthOptions.length - 1 }),
      async (index) => {
        const expected = birthOptions[index];
        await page.locator('[data-testid="birth-template"]').selectOption(expected.templateId);
        const actual = await page.locator('[data-testid="birth-location"] option').evaluateAll((options) =>
          options.map((option) => option.value),
        );
        assert(
          JSON.stringify(actual) === JSON.stringify(expected.locationIds),
          `template ${expected.templateId} offered invalid birth locations: ${actual.join(', ')}`,
        );
      },
    ), { seed: 20261130, numRuns: 30 });
    await page.locator('[data-testid="birth-template"]').selectOption(templateId);
    await page.locator('[data-testid="birth-location"]').selectOption(locationId);
    await page.locator('[data-testid="birth-biological"]').selectOption(parentId);
    const priorRosterIds = await page.locator('[data-testid^="roster-"]').evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-testid')?.slice('roster-'.length) ?? ''),
    );
    const priorRosterCount = priorRosterIds.length;
    await focusByKeyboard(page, '[data-testid="create-birth"]');
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Created a child from'));
    await page.waitForFunction((count) => globalThis.document.querySelectorAll('[data-testid^="roster-"]').length === count + 1, priorRosterCount);
    const childId = await page.locator('[data-testid^="roster-"]').evaluateAll((rows, previousIds) =>
      rows.map((row) => row.getAttribute('data-testid')?.slice('roster-'.length) ?? '')
        .find((characterId) => !previousIds.includes(characterId)), priorRosterIds,
    );
    assert(childId && childId !== parentId, 'birth did not add a distinct child');
    await focusByKeyboard(page, `[data-testid="roster-${childId}"] button[data-character-id="${childId}"]`);
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="character-inspector"]', (value) => value.includes(parentId));
    assert(
      (await text(page, '[data-testid="inspector-history"]')).includes('character_born'),
      'birth was missing from the character objective history',
    );

    // The fixture's initial skills are below the approved teacher threshold;
    // the keyboard path must still return the stable domain reason.
    await page.locator('[data-testid="teaching-teacher"]').selectOption(parentId);
    await page.locator('[data-testid="teaching-learner"]').selectOption(childId);
    const teachingSkill = await page.locator('[data-testid="teaching-skill"] option').first().getAttribute('value');
    assert(teachingSkill, 'teaching form exposed no registered skills');
    await page.locator('[data-testid="teaching-skill"]').selectOption(teachingSkill);
    await focusByKeyboard(page, '[data-testid="start-teaching"]');
    await page.keyboard.press('Enter');
    await waitForText(page, '[data-testid="status"]', (value) => value.includes('TEACHER_SKILL_BELOW_THRESHOLD'));
    assert(
      (await text(page, '[data-testid="debug-omniscient-label"]')).includes('DEBUG / OMNISCIENT'),
      'M2 inspector lost its DEBUG / OMNISCIENT label',
    );
    console.log('PASS M2 family, focus, teaching and keyboard inspector');

    // [M2-UI-01] Import a deterministic focused-death fixture, pause after its
    // committed death month, then resume the remaining months in production UI.
    const deathFixturePath = path.join(tmpdir(), `shinobi-m2-focused-death-${Date.now()}.json`);
    const fixtureBuild = spawnSync(
      process.execPath,
      ['--import', 'tsx', path.join(root, 'tools', 'm2-browser-fixture.ts'), deathFixturePath],
      { cwd: root, encoding: 'utf8' },
    );
    assert(fixtureBuild.status === 0, `focused-death fixture failed: ${fixtureBuild.stderr || fixtureBuild.stdout}`);
    const focusedDeathId = JSON.parse(readFileSync(deathFixturePath, 'utf8')).state.focusCharacterId;
    await page.setInputFiles('[data-testid="import"]', deathFixturePath);
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Imported'));
    await page.click('[data-testid="save"]');
    await waitForText(page, '[data-testid="status"]', (value) => value.startsWith('Saved revision 0'));
    await page.fill('[data-testid="months"]', '3');
    await page.click('[data-testid="advance"]');
    await waitForText(page, '[data-testid="status"]', (value) => value.includes('Paused: FOCUSED_CHARACTER_DIED after 1 of 3 months'));
    assert(await page.isEnabled('[data-testid="resume"]'), 'focused-death pause did not expose Resume');
    assert(await page.isDisabled('[data-testid="advance"]'), 'new advance was enabled during a paused request');
    assert(await text(page, '[data-testid="summary-revision"]') === '1', 'focused-death pause did not durably commit exactly one month');
    const deceasedRow = page.locator(`[data-testid="roster-${focusedDeathId}"]`);
    assert((await text(page, `[data-testid="roster-${focusedDeathId}"]`)).includes('deceased'), 'death was not visible in the roster');
    assert(await deceasedRow.locator('[data-action="focus-character"]').count() === 0, 'deceased character still had a focus action');
    assert((await text(page, '[data-testid="character-inspector"]')).includes('age at month 1'), 'deceased inspector omitted the death record');
    await page.screenshot({ path: path.join(root, 'manual test', '14-focused-death-paused.png'), fullPage: true });
    await page.click('[data-testid="resume"]');
    await waitForText(page, '[data-testid="status"]', (value) => value === 'Advanced 3 months.');
    assert(await text(page, '[data-testid="summary-revision"]') === '3', 'resume did not complete only the two remaining months');
    await page.screenshot({ path: path.join(root, 'manual test', '15-focused-death-resumed.png'), fullPage: true });
    console.log('PASS M2 focused-death pause and explicit resume');

    // [M2-DET-02] The same fixed seed and 12-month stream in two isolated fresh
    // contexts, with distinct frozen wall clocks and no imported state, must
    // reproduce the world identity, state hash and durable archive hash while
    // storing different wall-clock metadata.
    const determinismSeed = 'm0-browser-smoke';
    const determinismEpochs = [1_700_000_000_000, 1_600_000_000_000];
    const determinismA = await runDeterminismContext(browser, 'context A', determinismSeed, determinismEpochs[0]);
    const determinismB = await runDeterminismContext(browser, 'context B', determinismSeed, determinismEpochs[1]);
    assert(
      determinismA.worldId === determinismB.worldId,
      `determinism world id differed: ${determinismA.worldId} vs ${determinismB.worldId}`,
    );
    assert(
      determinismA.stateHash === determinismB.stateHash,
      `determinism state hash differed: ${determinismA.stateHash} vs ${determinismB.stateHash}`,
    );
    assert(
      determinismA.archiveHash === determinismB.archiveHash,
      `determinism durable archive hash differed: ${determinismA.archiveHash} vs ${determinismB.archiveHash}`,
    );
    assert(
      determinismA.savedAtEpochMs === determinismEpochs[0] &&
        determinismB.savedAtEpochMs === determinismEpochs[1],
      `stored timestamps did not follow their frozen clocks: ${determinismA.savedAtEpochMs} / ${determinismB.savedAtEpochMs}`,
    );
    assert(
      determinismA.savedAtEpochMs !== determinismB.savedAtEpochMs,
      'the two contexts stored the same savedAtEpochMs',
    );
    console.log(
      `PASS M2-DET-02 dual-context determinism world=${determinismA.worldId} hash=${determinismA.stateHash} archive=${determinismA.archiveHash} savedAt=${determinismA.savedAtEpochMs}/${determinismB.savedAtEpochMs}`,
    );

    assert(pageErrors.length === 0, `browser reported errors: ${pageErrors.join(' | ')}`);
    console.log('M2 browser smoke PASS');
  } finally {
    await browser?.close();
    server.kill();
    if (process.env.SMOKE_DEBUG) console.error(serverLog);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`M2 browser smoke FAIL: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
