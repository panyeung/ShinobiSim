/**
 * M5-90 campaign key-checkpoint browser screenshots (evidence script).
 *
 * Drives the production build (dist/) through the normal M5 entry in Chromium
 * (Chrome for Testing or CHROME_PATH) for seeds m5-campaign-2, m5-campaign-3
 * and m5-short-1. These are browser UI screenshots of generation-1 early
 * checkpoints for those seeds; the three-generation campaign state records are
 * produced by campaign-harness.mts. Screenshots are viewport captures at the
 * named steps, desktop 1280x900 and mobile 390x844, with horizontal-overflow
 * assertions.
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

import { findBrowser } from '../../tools/chrome-path.mjs';

const root = process.cwd();
const artifactDirectory = resolve(root, 'artifacts/m5-playtest-2026-12-16');
const DESKTOP = { width: 1280, height: 900 } as const;
const MOBILE = { width: 390, height: 844 } as const;
const TRAVEL_TARGET = 'shinobi-m1:location-river-crossing';

interface ShotResult {
  readonly seed: string;
  readonly worldId: string;
  readonly screenshots: string[];
  readonly observed: Record<string, unknown>;
  readonly errors: string[];
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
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

async function textOf(page: Page, testId: string): Promise<string> {
  return (await page.locator(`[data-testid="${testId}"]`).first().textContent() ?? '').trim();
}

async function waitForIdle(page: Page, timeout = 180_000): Promise<void> {
  await page.waitForFunction(() => {
    const save = document.querySelector('[data-testid="m5-save"]');
    const world = document.querySelector('[data-testid="m5-summary-world-id"]');
    return save instanceof HTMLButtonElement && !save.disabled
      && world !== null && (world.textContent ?? '').startsWith('world_');
  }, undefined, { timeout });
}

async function waitForStatusText(page: Page, pattern: RegExp, timeout = 180_000): Promise<string> {
  await page.waitForFunction((source) => {
    const text = document.querySelector('[data-testid="m5-status"]')?.textContent ?? '';
    return new RegExp(source).test(text);
  }, pattern.source, { timeout });
  return await textOf(page, 'm5-status');
}

interface ShotFocus {
  readonly testId: string;
  readonly block?: 'start' | 'center' | 'end';
  readonly offsetY?: number;
}

async function capturePair(
  page: Page,
  result: ShotResult,
  step: number,
  slug: string,
  focus?: string | ShotFocus,
): Promise<void> {
  for (const viewport of ['desktop', 'mobile'] as const) {
    await page.setViewportSize(viewport === 'desktop' ? DESKTOP : MOBILE);
    if (focus !== undefined) {
      const testId = typeof focus === 'string' ? focus : focus.testId;
      const target = page.locator(`[data-testid="${testId}"]`).first();
      if (await target.count() > 0) {
        if (typeof focus === 'string' || focus.block === undefined) {
          await target.scrollIntoViewIfNeeded();
        } else {
          await target.evaluate((element, options) => {
            element.scrollIntoView({ block: options.block ?? 'center', inline: 'nearest' });
            if (options.offsetY !== undefined) window.scrollBy(0, options.offsetY);
          }, focus);
          await page.waitForTimeout(150);
        }
      }
    }
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assertCondition(metrics.scrollWidth <= metrics.innerWidth,
      `${result.seed} ${slug} ${viewport} horizontal overflow: ${metrics.scrollWidth} > ${metrics.innerWidth}`);
    const suffix = viewport === 'desktop' ? 'desktop' : 'mobile-390x844';
    const filename = `${result.worldId}-${String(step).padStart(2, '0')}-${slug}-${suffix}.png`;
    await page.screenshot({ path: join(artifactDirectory, filename), fullPage: false });
    result.screenshots.push(`artifacts/m5-playtest-2026-12-16/${filename}`);
  }
  await page.setViewportSize(DESKTOP);
  console.log(`shot ${result.worldId} step ${String(step).padStart(2, '0')} ${slug} (desktop+mobile)`);
}

async function advanceOneMonth(page: Page, expectedMonthLabel: string): Promise<void> {
  await page.locator('[data-testid="m5-advance-months"]').selectOption('1');
  await page.locator('[data-testid="m5-advance"]').click();
  await waitForStatusText(page, /已推进 1 个月/);
  await waitForIdle(page);
  await page.waitForFunction((expected) => {
    return (document.querySelector('[data-testid="m5-summary-month"]')?.textContent ?? '') === expected;
  }, expectedMonthLabel, { timeout: 120_000 });
}

async function enterM5ViaCreate(page: Page, seed: string, professionId: string | null): Promise<void> {
  await page.locator('[data-testid="m5-seed"]').fill(seed);
  if (professionId !== null) {
    await page.locator('[data-testid="m5-profession"]').selectOption(professionId);
  }
  await page.locator('[data-testid="m5-create"]').click();
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m5-character-name"]').waitFor({ state: 'visible' });
  await waitForIdle(page);
}

async function reopenWorldViaEntry(page: Page, worldId: string): Promise<void> {
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'detached' }).catch(() => undefined);
  await page.locator('[data-testid="m5-world-id"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m5-world-id"]').fill(worldId);
  await page.locator('[data-testid="m5-load"]').click();
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="m5-character-name"]').waitFor({ state: 'visible' });
  await page.waitForFunction((expected) => {
    return (document.querySelector('[data-testid="m5-summary-world-id"]')?.textContent ?? '') === expected;
  }, worldId, { timeout: 120_000 });
  await waitForIdle(page);
}

function attachErrorCollection(page: Page, label: string, errors: string[]): void {
  page.on('pageerror', (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${label} console.error: ${message.text()}`);
  });
}

async function captureSeed(browser: Browser, url: string, seed: string, expectedWorldId: string, mode: 'standard' | 'short', professionId: string | null): Promise<ShotResult> {
  const result: ShotResult = { seed, worldId: expectedWorldId, screenshots: [], observed: {}, errors: [] };
  const context: BrowserContext = await browser.newContext({ viewport: DESKTOP });
  const page = await context.newPage();
  attachErrorCollection(page, seed, result.errors);
  try {
    await page.goto(url, { waitUntil: 'load' });
    await enterM5ViaCreate(page, seed, professionId);
    const worldId = await textOf(page, 'm5-summary-world-id');
    assertCondition(worldId === expectedWorldId, `${seed} fresh world id ${worldId} != expected ${expectedWorldId}`);
    result.observed.selectedProfession = professionId;
    result.observed.characterProfession = await textOf(page, 'm5-character-profession');
    result.observed.initialMonth = await textOf(page, 'm5-summary-month');
    result.observed.initialRevision = await textOf(page, 'm5-summary-revision');
    result.observed.actorName = await textOf(page, 'm5-character-name');
    result.observed.contentCounts = {
      npcs: await textOf(page, 'm5-content-named-npcs'),
      clans: await textOf(page, 'm5-content-clans'),
      settlements: await textOf(page, 'm5-content-settlements'),
      bloodlines: await textOf(page, 'm5-content-bloodlines'),
      techniques: await textOf(page, 'm5-content-techniques'),
      professions: await textOf(page, 'm5-content-professions'),
    };
    await capturePair(page, result, 1, 'campaign-fresh-world');

    if (mode === 'short') {
      await page.locator('[data-testid="m5-sandbox-input"]').fill('2500');
      await page.locator('[data-testid="m5-sandbox-apply"]').click();
      await waitForStatusText(page, /沙盒设置已更新：10000 → 2500/);
      await waitForIdle(page);
      result.observed.sandboxCurrent = await textOf(page, 'm5-sandbox-current');
      result.observed.sandboxTag = await textOf(page, 'm5-sandbox-tag');
      result.observed.sandboxNonStandard = await textOf(page, 'm5-sandbox-nonstandard');
      result.observed.sandboxChange = await textOf(page, 'm5-sandbox-change');
      await capturePair(page, result, 2, 'campaign-sandbox-2500', 'm5-sandbox-current');
      await page.locator('[data-testid="m5-history-open"]').click();
      await page.waitForFunction(() => {
        const status = document.querySelector('[data-testid="m5-history-status"]');
        return status?.getAttribute('data-tone') === 'good'
          && (status.textContent ?? '').includes('已从完整档案加载');
      }, undefined, { timeout: 60_000 });
      result.observed.historyMeta = await textOf(page, 'm5-history-meta');
      result.observed.historyRows = await page.locator('[data-testid="m5-history-events"] tr').count();
      await capturePair(page, result, 3, 'campaign-history', { testId: 'm5-history-scroll', block: 'start', offsetY: -48 });
    } else {
      // Training
      await page.locator('[data-testid="m5-train-skill"]').selectOption('taijutsu');
      await page.locator('[data-testid="m5-train"]').click();
      await waitForStatusText(page, /已开始训练：体术/);
      await waitForIdle(page);
      result.observed.trainingActivity = await textOf(page, 'm5-character-activity');
      await capturePair(page, result, 2, 'campaign-training', 'm5-character-content');
      await advanceOneMonth(page, '第 1 月');
      result.observed.afterTrainingCharacter = await textOf(page, 'm5-character-content');

      // Travel
      await page.locator('[data-testid="m5-travel-destination"]').selectOption(TRAVEL_TARGET);
      await page.locator('[data-testid="m5-travel"]').click();
      await waitForStatusText(page, /已开始前往 河畔渡口 的旅行/);
      await waitForIdle(page);
      await capturePair(page, result, 3, 'campaign-travel', 'm5-character-activity');
      await advanceOneMonth(page, '第 2 月');
      await advanceOneMonth(page, '第 3 月');
      result.observed.afterTravelCharacter = await textOf(page, 'm5-character-content');

      // Avoid conflict
      const avoidButtons = page.locator('button[data-testid^="m5-avoid-"]');
      assertCondition(await avoidButtons.count() > 0, `${seed}: no avoid-conflict opponent at month 3`);
      await avoidButtons.first().click();
      await waitForStatusText(page, /已避免与/);
      await waitForIdle(page);
      result.observed.avoidStatus = await textOf(page, 'm5-status');
      await capturePair(page, result, 4, 'campaign-avoid-conflict', 'm5-events');

      // Combat
      await advanceOneMonth(page, '第 4 月');
      const checkboxes = page.locator('[data-testid="m5-fight-opponents"] input[type="checkbox"]');
      assertCondition(await checkboxes.count() > 0, `${seed}: no fight opponent at month 4`);
      if (await page.locator('[data-testid="m5-fight-opponents"] input[type="checkbox"]:checked').count() === 0) {
        await checkboxes.first().evaluate((element) => (element as HTMLInputElement).click());
      }
      assertCondition(await page.locator('[data-testid="m5-start-combat"]').isEnabled(),
        `${seed}: fight control disabled: ${await textOf(page, 'm5-fight-reason')}`);
      await page.locator('[data-testid="m5-start-combat"]').click();
      await waitForStatusText(page, /已提交战斗结算/);
      await waitForIdle(page);
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll('[data-testid="m5-events"] li'))
          .some((item) => item.getAttribute('data-event-type') === 'combat_encounter_resolved'));
      result.observed.combatStatus = await textOf(page, 'm5-status');
      result.observed.combatEvents = await page.locator('[data-testid="m5-events"]').textContent() ?? '';
      await capturePair(page, result, 5, 'campaign-combat', { testId: 'm5-fight-reason', block: 'end' });

      // Save -> reload -> reopen
      const beforeSaveMonth = await textOf(page, 'm5-summary-month');
      const beforeSaveRevision = await textOf(page, 'm5-summary-revision');
      await page.locator('[data-testid="m5-save"]').click();
      await waitForStatusText(page, /已保存修订版/);
      await waitForIdle(page);
      await page.reload({ waitUntil: 'load' });
      await reopenWorldViaEntry(page, worldId);
      const afterReloadMonth = await textOf(page, 'm5-summary-month');
      const afterReloadRevision = await textOf(page, 'm5-summary-revision');
      assertCondition(afterReloadMonth === beforeSaveMonth && afterReloadRevision === beforeSaveRevision,
        `${seed}: save/reload/reopen mismatch ${afterReloadMonth}/${afterReloadRevision} vs ${beforeSaveMonth}/${beforeSaveRevision}`);
      result.observed.saveReloadReopen = { month: afterReloadMonth, revision: afterReloadRevision };
      await capturePair(page, result, 6, 'campaign-save-reload-reopen', 'm5-character-content');

      // History view
      await page.locator('[data-testid="m5-history-open"]').click();
      await page.waitForFunction(() => {
        const status = document.querySelector('[data-testid="m5-history-status"]');
        return status?.getAttribute('data-tone') === 'good'
          && (status.textContent ?? '').includes('已从完整档案加载');
      }, undefined, { timeout: 60_000 });
      result.observed.historyMeta = await textOf(page, 'm5-history-meta');
      result.observed.historyRows = await page.locator('[data-testid="m5-history-events"] tr').count();
      await capturePair(page, result, 7, 'campaign-history', { testId: 'm5-history-scroll', block: 'start', offsetY: -48 });

      // Sandbox standard view
      await page.locator('[data-testid="m5-sandbox-current"]').scrollIntoViewIfNeeded();
      result.observed.sandboxCurrent = await textOf(page, 'm5-sandbox-current');
      result.observed.sandboxTag = await textOf(page, 'm5-sandbox-tag');
      await capturePair(page, result, 8, 'campaign-sandbox-standard', 'm5-sandbox-current');
    }
    result.observed.finalMonth = await textOf(page, 'm5-summary-month');
    result.observed.finalRevision = await textOf(page, 'm5-summary-revision');
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    await context.close();
  }
  return result;
}

async function main(): Promise<void> {
  await mkdir(artifactDirectory, { recursive: true });
  const port = Number(process.env.SMOKE_PORT ?? await freePort());
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn(process.execPath, [
    'node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort', '--bypass-lock',
  ], { cwd: root, stdio: 'ignore' });
  let browser: Browser | undefined;
  try {
    await waitForPreview(url);
    const browserPath = process.env.CHROME_PATH || findBrowser();
    assertCondition(browserPath, 'Chrome or Edge was not found; set CHROME_PATH to its executable.');
    browser = await chromium.launch({ executablePath: browserPath, headless: process.env.M5_HEADLESS !== '0', args: ['--disable-webgl'] });
    const results: ShotResult[] = [];
    results.push(await captureSeed(browser, url, 'm5-campaign-2', 'world_571803f39536', 'standard', 'shinobi-m5:profession-2'));
    results.push(await captureSeed(browser, url, 'm5-campaign-3', 'world_2a2917986756', 'standard', 'shinobi-m5:profession-3'));
    results.push(await captureSeed(browser, url, 'm5-short-1', 'world_8efec3a50872', 'short', 'shinobi-m5:profession-4'));
    const summary = {
      kind: 'm5-campaign-browser-shots',
      dateHst: '2026-12-16',
      browser: { executablePath: browserPath, headless: process.env.M5_HEADLESS !== '0', browserBinaryNote: browserPath.includes('Chrome for Testing') ? 'Google Chrome for Testing 159 installed in coder scratch directory because no system Chrome/Edge exists on this host' : undefined },
      results,
    };
    await writeFile(join(artifactDirectory, 'campaign-browser-shots-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    const errorCount = results.reduce((sum, result) => sum + result.errors.length, 0);
    for (const result of results) {
      console.log(`${result.seed} world=${result.worldId} shots=${result.screenshots.length} errors=${result.errors.length}`);
    }
    if (errorCount > 0) throw new Error(`Browser errors: ${results.flatMap((result) => result.errors).join('; ')}`);
    console.log('campaign browser shots PASS');
  } finally {
    if (browser !== undefined) await browser.close();
    server.kill('SIGTERM');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
