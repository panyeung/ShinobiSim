/* Manual (headed, real-UI) M5 playtest driver for the shortened-scenario run.
   Drives only normal UI controls: create world, travel, train, teach, avoid
   conflict, fight attempt, contracts, history/biography, save/reload/reopen,
   sandbox lifespan setting, advance months, death/succession. */
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { chromium, type Browser, type Page } from 'playwright-core';

import { findBrowser } from '../../tools/chrome-path.mjs';

const URL_BASE = process.env.PLAYTEST_URL ?? 'http://127.0.0.1:4173/';
const ART = process.cwd() + '/artifacts/m5-manual-playtest-2026-12-16';
const LOG = join(ART, 'playtest-steps.jsonl');
const DESKTOP = { width: 1280, height: 900 };
const MOBILE = { width: 390, height: 844 };
const SEED = process.env.PLAYTEST_SEED ?? 'm5-campaign-1';
const PROFESSION = 'shinobi-m5:profession-4';

const errors: string[] = [];
let worldId = 'world';

async function log(step: string, data: unknown): Promise<void> {
  const line = JSON.stringify({ t: new Date().toISOString(), step, data }) + '\n';
  await appendFile(LOG, line);
  console.log('LOG', step, JSON.stringify(data).slice(0, 600));
}

async function textOf(page: Page, testId: string): Promise<string> {
  return (await page.locator(`[data-testid="${testId}"]`).first().textContent() ?? '').trim();
}

async function attrOf(page: Page, testId: string, attribute: string): Promise<string> {
  return (await page.locator(`[data-testid="${testId}"]`).first().getAttribute(attribute)) ?? '';
}

async function waitForIdle(page: Page, timeout = 600_000): Promise<void> {
  await page.waitForFunction(() => {
    const save = document.querySelector('[data-testid="m5-save"]');
    const world = document.querySelector('[data-testid="m5-summary-world-id"]');
    return save instanceof HTMLButtonElement && !save.disabled
      && world !== null && (world.textContent ?? '').startsWith('world_');
  }, undefined, { timeout });
}

async function summary(page: Page): Promise<Record<string, string>> {
  const ids = ['m5-summary-world-id', 'm5-summary-seed', 'm5-summary-month', 'm5-summary-revision',
    'm5-summary-controlled', 'm5-character-name', 'm5-character-profession', 'm5-character-activity',
    'm5-status', 'm5-advance-pause', 'm5-sandbox-current', 'm5-sandbox-tag', 'm5-lock-state', 'm5-advance-reason', 'm5-resume-reason'];
  const out: Record<string, string> = {};
  for (const id of ids) {
    out[id] = (await page.locator(`[data-testid="${id}"]`).count()) > 0 ? await textOf(page, id) : '';
  }
  out['pauseAttr'] = (await page.locator('[data-testid="m5-advance-pause"]').count()) > 0
    ? await attrOf(page, 'm5-advance-pause', 'data-paused') : '';
  const inner = await page.locator('[data-testid="m5-character-content"]').first().innerText();
  out['skillLine'] = inner.split('\n').filter((l) => /^(体术|忍术|幻术)：/.test(l)).join(' ');
  out['heirLine'] = inner.split('\n').filter((l) => l.includes('继承') || l.includes('父母')).join(' | ');
  return out;
}

async function overflow(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
}

type ShotFocus = {
  readonly testId: string;
  readonly block?: 'start' | 'center' | 'end';
  readonly offsetY?: number;
  readonly scrollToTop?: boolean;
};

async function focusForShot(page: Page, focus: ShotFocus): Promise<void> {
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

let shotIndex = 0;
async function shot(page: Page, slug: string, focus?: ShotFocus): Promise<void> {
  shotIndex += 1;
  const n = String(shotIndex).padStart(2, '0');
  for (const [kind, size] of [['desktop', DESKTOP], ['mobile-390x844', MOBILE]] as const) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    if (focus !== undefined) await focusForShot(page, focus);
    const o = await overflow(page);
    if (o.scrollWidth > o.clientWidth) errors.push(`horizontal overflow ${slug} ${kind}: ${o.scrollWidth} > ${o.clientWidth}`);
    await page.screenshot({ path: join(ART, `${worldId}-${n}-${slug}-${kind}.png`), fullPage: false });
  }
  await page.setViewportSize(DESKTOP);
  await log('shot', { index: n, slug });
}

async function save(page: Page): Promise<string> {
  await waitForIdle(page);
  await page.locator('[data-testid="m5-save"]').click();
  await page.waitForFunction(() => /已保存修订版|已保存/.test(document.querySelector('[data-testid="m5-status"]')?.textContent ?? ''));
  await waitForIdle(page);
  return await textOf(page, 'm5-status');
}

async function optionValues(page: Page, testId: string): Promise<string[]> {
  return await page.locator(`[data-testid="${testId}"] option`).evaluateAll((options) =>
    options.map((option) => (option as HTMLOptionElement).value));
}

async function advance(page: Page, months: 1 | 12 | 60, timeout = 900_000): Promise<string> {
  await waitForIdle(page);
  await page.locator('[data-testid="m5-advance-months"]').selectOption(String(months));
  await page.locator('[data-testid="m5-advance"]').click();
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-testid="m5-status"]');
    const text = status?.textContent ?? '';
    return text.includes('已暂停') || text.includes('已推进') || status?.getAttribute('data-tone') === 'bad';
  }, undefined, { timeout });
  await waitForIdle(page);
  return await textOf(page, 'm5-status');
}

async function advanceOne(page: Page, tag: string): Promise<Record<string, string>> {
  const t0 = Date.now();
  const status = await advance(page, 1);
  const s = await summary(page);
  await log(`${tag}-month`, { elapsedMs: Date.now() - t0, month: s['m5-summary-month'], rev: s['m5-summary-revision'], activity: s['m5-character-activity'], skillLine: s.skillLine, status });
  return s;
}

async function waitForTeachDecision(page: Page, timeout = 20_000): Promise<boolean> {
  await page.waitForFunction(() => {
    const reason = (document.querySelector('[data-testid="m5-teach-reason"]')?.textContent ?? '').trim();
    const button = document.querySelector('[data-testid="m5-teach"]');
    if (!(button instanceof HTMLButtonElement)) return false;
    if (!button.disabled) return true;
    return reason.length > 0
      && !reason.includes('正在处理其他操作')
      && !reason.includes('正在读取所选角色信息')
      && !reason.includes('正在刷新世界数据');
  }, undefined, { timeout }).catch(() => undefined);
  return await page.locator('[data-testid="m5-teach"]').isEnabled();
}

async function tryStartTeaching(page: Page): Promise<{ skill: string; other: string; otherLabel: string } | null> {
  await page.locator('[data-testid="m5-teach-mode"]').selectOption('teacher');
  const skills = await optionValues(page, 'm5-teach-skill');
  const options = await page.locator('[data-testid="m5-teach-other"] option').evaluateAll((items) =>
    items.map((item) => ({
      value: (item as HTMLOptionElement).value,
      label: (item.textContent ?? '').trim(),
    })));
  let others = options.map((option) => option.value);
  // The first candidate (苏晴) dies at month 7 in this seed. Prefer 马遥 from the
  // same normal UI candidate list so the taught disciple is still living when
  // the controlled character dies; the choice is recorded in the step log.
  const preferred = options.find((option) => option.label.includes('马遥'));
  if (preferred !== undefined) {
    others = [preferred.value, ...others.filter((value) => value !== preferred.value)];
  }
  for (const skill of ['taijutsu', ...skills.filter((s) => s !== 'taijutsu')]) {
    if (!skills.includes(skill)) continue;
    await page.locator('[data-testid="m5-teach-skill"]').selectOption(skill);
    for (const other of others) {
      await page.locator('[data-testid="m5-teach-other"]').selectOption(other);
      if (await waitForTeachDecision(page)) {
        const otherLabel = options.find((option) => option.value === other)?.label ?? other;
        return { skill, other, otherLabel };
      }
    }
  }
  return null;
}

async function startTraining(page: Page, skill: string): Promise<void> {
  await page.locator('[data-testid="m5-train-skill"]').selectOption(skill);
  await page.locator('[data-testid="m5-train"]').click();
  await page.waitForFunction(() => /已开始训练|失败|无法|不能/.test(document.querySelector('[data-testid="m5-status"]')?.textContent ?? ''), undefined, { timeout: 60_000 });
  await waitForIdle(page);
}

async function reopenAfterReload(page: Page, expectedWorldId: string): Promise<Record<string, string>> {
  await page.reload();
  await page.locator('[data-testid="m5-world-id"]').waitFor({ state: 'visible', timeout: 120_000 });
  const prefilled = await page.locator('[data-testid="m5-world-id"]').inputValue();
  await log('reload-prefill', { prefilled, expected: expectedWorldId });
  await page.locator('[data-testid="m5-load"]').click();
  await page.locator('[data-testid="m5-view"]').waitFor({ state: 'visible', timeout: 180_000 });
  await page.waitForFunction((expected) =>
    (document.querySelector('[data-testid="m5-summary-world-id"]')?.textContent ?? '') === expected,
  expectedWorldId, { timeout: 120_000 });
  await waitForIdle(page);
  await page.locator('[data-testid="m5-character-name"]').waitFor({ state: 'visible' });
  return await summary(page);
}

async function main(): Promise<void> {
  await mkdir(ART, { recursive: true });
  const browserPath = process.env.CHROME_PATH || findBrowser();
  if (!browserPath) throw new Error('No Chrome/Edge found; set CHROME_PATH');
  const headless = process.env.M5_HEADLESS === '1';
  const browser: Browser = await chromium.launch({ executablePath: browserPath, headless, args: ['--disable-webgl'] });
  try {
    const context = await browser.newContext({ viewport: DESKTOP });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(`console.error: ${message.text()}`); });
    await page.goto(URL_BASE);
    await page.locator('[data-testid="m5-seed"]').fill(SEED);
    await page.locator('[data-testid="m5-profession"]').selectOption(PROFESSION);
    await page.locator('[data-testid="m5-create"]').click();
    await page.locator('[data-testid="m5-view"]').waitFor({ state: 'visible', timeout: 180_000 });
    await waitForIdle(page);
    worldId = await textOf(page, 'm5-summary-world-id');
    await log('start', { browserPath, headless, url: URL_BASE, seed: SEED, profession: PROFESSION, worldId });
    await log('created', await summary(page));
    await log('content', { content: await textOf(page, 'm5-content-summary') });
    await shot(page, 'fresh-world');

    // 1. Travel to a province where a learner can be met.
    const dest = 'shinobi-m1:location-river-crossing';
    await page.locator('[data-testid="m5-travel-destination"]').selectOption(dest);
    await page.locator('[data-testid="m5-travel"]').click();
    await page.waitForFunction(() => /已开始前往|已推进|失败|无法/.test(document.querySelector('[data-testid="m5-status"]')?.textContent ?? ''), undefined, { timeout: 60_000 });
    await waitForIdle(page);
    await log('travel-start', { status: await textOf(page, 'm5-status') });
    for (let i = 0; i < 4; i += 1) {
      if ((await textOf(page, 'm5-character-activity')) === '空闲') break;
      await advanceOne(page, 'travel');
    }
    await log('travel-arrive', { month: await textOf(page, 'm5-summary-month'), province: (await textOf(page, 'm5-character-content')).split('所在省份')[1]?.slice(0, 12) });

    // 2. Train taijutsu until the teacher requirement (100 skill points) is met.
    for (let round = 0; round < 4; round += 1) {
      const s0 = await summary(page);
      const points = Number(s0.skillLine.match(/体术：(\d+)/)?.[1] ?? '0');
      if (points >= 100) break;
      await startTraining(page, 'taijutsu');
      for (let i = 0; i < 10; i += 1) {
        const s = await advanceOne(page, `train-r${round + 1}`);
        if (s['m5-character-activity'] === '空闲') break;
      }
    }
    await shot(page, 'training');
    const afterTraining = await summary(page);
    await log('trained', { skillLine: afterTraining.skillLine });

    // 3. Teach a co-located, idle learner to completion (creates a disciple = eligible heir tier).
    let taught: { skill: string; other: string; otherLabel: string } | null = null;
    for (let attempt = 0; attempt < 14 && taught === null; attempt += 1) {
      if ((await textOf(page, 'm5-character-activity')) !== '空闲') { await advanceOne(page, 'teach-wait'); continue; }
      taught = await tryStartTeaching(page);
      if (taught === null) {
        if (attempt === 0) await log('teach-blocked', { reason: await textOf(page, 'm5-teach-reason') });
        await advanceOne(page, 'teach-wait');
      }
    }
    await log('teach-start', { taught, reason: await textOf(page, 'm5-teach-reason') });
    if (taught === null) throw new Error('No teachable learner was offered by the normal UI');
    if (!taught.otherLabel.includes('马遥')) throw new Error(`Expected preferred learner 马遥, got ${taught.otherLabel}`);
    {
      await page.locator('[data-testid="m5-teach"]').click();
      await page.waitForFunction(() => /已开始教学|失败|无法/.test(document.querySelector('[data-testid="m5-status"]')?.textContent ?? ''), undefined, { timeout: 60_000 });
      await waitForIdle(page);
      for (let i = 0; i < 8; i += 1) {
        const s = await advanceOne(page, 'teach');
        const content = await textOf(page, 'm5-character-content');
        if (s['m5-character-activity'] === '空闲' && content.includes('已教授')) {
          await log('teach-complete', {
            month: s['m5-summary-month'],
            heirLine: s.heirLine,
            ranking: await textOf(page, 'm5-successor-ranking'),
            content: content.slice(-300),
          });
          break;
        }
      }
      await shot(page, 'teaching-relationships-clan', { testId: 'm5-teach-mode', block: 'start', offsetY: -48 });
    }

    // 4. Avoid conflict, try a sparring encounter, list contracts.
    const avoid = page.locator('[data-testid^="m5-avoid-character"]').first();
    if (await avoid.count() > 0) {
      await avoid.click();
      await page.waitForTimeout(1500);
      await waitForIdle(page);
      await log('avoid', { status: await textOf(page, 'm5-status'), reason: await textOf(page, 'm5-avoid-reason') });
    }
    const fightEnabled = await page.locator('[data-testid="m5-start-combat"]').isEnabled();
    await log('fight-availability', { enabled: fightEnabled, reason: await textOf(page, 'm5-fight-reason') });
    if (fightEnabled) {
      await page.locator('[data-testid="m5-start-combat"]').click();
      await page.waitForFunction(() => /已提交战斗结算|失败|无法/.test(document.querySelector('[data-testid="m5-status"]')?.textContent ?? ''), undefined, { timeout: 180_000 });
      await waitForIdle(page);
      await log('fight', { status: await textOf(page, 'm5-status'), events: (await textOf(page, 'm5-events')).slice(0, 400) });
      await shot(page, 'combat', { testId: 'm5-fight-reason', block: 'end' });
    }
    await log('contracts', { text: await textOf(page, 'm5-contracts') });

    // 5. History view and biography.
    await page.locator('[data-testid="m5-history-open"]').click();
    await page.waitForFunction(() => /条/.test(document.querySelector('[data-testid="m5-history-status"]')?.textContent ?? ''), undefined, { timeout: 180_000 });
    await page.waitForFunction(() => !document.querySelector('[data-testid="m5-history-bio-status"]')?.textContent?.includes('正在加载'), undefined, { timeout: 60_000 }).catch(() => undefined);
    await log('history', { meta: await textOf(page, 'm5-history-meta'), page: await textOf(page, 'm5-history-page-label'), status: (await textOf(page, 'm5-history-status')).slice(0, 200) });
    const bioOptions = await optionValues(page, 'm5-history-bio-select');
    if (bioOptions.length > 0) {
      await page.locator('[data-testid="m5-history-bio-select"]').selectOption(bioOptions[0]);
      await page.locator('[data-testid="m5-history-bio-open"]').click();
      await page.waitForFunction(() => {
        const s = document.querySelector('[data-testid="m5-history-bio-status"]')?.textContent ?? '';
        return s.length > 0 && !s.includes('正在加载');
      }, undefined, { timeout: 60_000 });
      await log('biography', { status: (await textOf(page, 'm5-history-bio-status')).slice(0, 160) });
      await shot(page, 'history-biography', { testId: 'm5-history-biography', block: 'start' });
    }

    // 6. Save, reload and reopen in the same browser profile.
    const before = await summary(page);
    const saved = await save(page);
    const after = await reopenAfterReload(page, worldId);
    const same = ['m5-summary-month', 'm5-summary-revision', 'm5-summary-controlled'].every((k) => before[k] === after[k]);
    await log('save-reload-reopen', { saved, before: { m: before['m5-summary-month'], r: before['m5-summary-revision'], c: before['m5-summary-controlled'] }, after: { m: after['m5-summary-month'], r: after['m5-summary-revision'], c: after['m5-summary-controlled'] }, same });
    if (!same) errors.push('save/reload mismatch');
    await shot(page, 'save-reload-reopen');

    // 7. Sandbox setting: shortened lifespan scenario via the normal UI control.
    await page.locator('[data-testid="m5-sandbox-input"]').fill('2500');
    await page.locator('[data-testid="m5-sandbox-apply"]').click();
    await page.waitForFunction(() => /2500/.test(document.querySelector('[data-testid="m5-sandbox-current"]')?.textContent ?? ''), undefined, { timeout: 120_000 });
    await waitForIdle(page);
    await log('sandbox', { current: await textOf(page, 'm5-sandbox-current'), tag: await textOf(page, 'm5-sandbox-tag'), nonstandard: await textOf(page, 'm5-sandbox-nonstandard'), change: await textOf(page, 'm5-sandbox-change') });
    await shot(page, 'sandbox-settings');

    // 7b. Succession panel before death: ranked successors including the taught disciple (弟子).
    await page.waitForFunction(() => {
      const text = document.querySelector('[data-testid="m5-successor-ranking"]')?.textContent ?? '';
      return text.includes('弟子') && text.includes('首选继承人');
    }, undefined, { timeout: 120_000 });
    const rankingBefore = await textOf(page, 'm5-successor-ranking');
    const learnerName = taught.otherLabel.replace(/（.*$/, '');
    if (!rankingBefore.includes('弟子') || !rankingBefore.includes('首选继承人') || !rankingBefore.includes(learnerName)) {
      errors.push(`successor ranking missing disciple/tier before death: ${rankingBefore}`);
    }
    await log('succession-ranking-before-death', {
      month: await textOf(page, 'm5-summary-month'),
      controlled: await textOf(page, 'm5-summary-controlled'),
      ranking: rankingBefore,
      learnerName,
    });
    await shot(page, 'succession-ranking-before-death', { testId: 'm5-successor-ranking' });
    const oldControlledName = await textOf(page, 'm5-summary-controlled');

    // 8. Advance months until the controlled character dies.
    let dead: Record<string, string> | null = null;
    for (let i = 0; i < 18; i += 1) {
      const s = await advanceOne(page, 'death');
      if (s['m5-status'].includes('已暂停') || s['pauseAttr'].includes('CONTROLLED_CHARACTER_DIED')) { dead = s; break; }
    }
    if (dead === null) throw new Error('no controlled death within 18 months of shortened lifespan');
    {
      await log('death', { month: dead['m5-summary-month'], rev: dead['m5-summary-revision'], controlled: dead['m5-summary-controlled'], pauseAttr: dead.pauseAttr, pauseText: dead['m5-advance-pause'], status: dead['m5-status'], resumeReason: dead['m5-resume-reason'], advanceReason: dead['m5-advance-reason'] });
      await log('death-events', { events: (await textOf(page, 'm5-events')).slice(0, 600) });
      const newControlled = await textOf(page, 'm5-summary-controlled');
      const newCharacterName = await textOf(page, 'm5-character-name');
      await page.waitForFunction(() => {
        const text = document.querySelector('[data-testid="m5-successor-ranking"]')?.textContent ?? '';
        return text.includes('暂无合格继承人') || text.includes('继承顺位：');
      }, undefined, { timeout: 120_000 });
      const rankingAfter = await textOf(page, 'm5-successor-ranking');
      const eventsAfter = await textOf(page, 'm5-events');
      if (newControlled !== learnerName) errors.push(`controlled character after death is ${newControlled}, expected disciple ${learnerName}`);
      if (newCharacterName !== newControlled) errors.push(`character panel ${newCharacterName} != summary ${newControlled}`);
      if (!eventsAfter.includes('受控角色变更')
        || !eventsAfter.includes(`控制角色变更：${oldControlledName} → ${newControlled}`)) {
        errors.push(`event feed missing controlled_character_changed detail: ${eventsAfter.slice(0, 300)}`);
      }
      await log('succession-result', {
        oldControlled: oldControlledName,
        newControlled,
        newCharacterName,
        rankingBefore,
        rankingAfter,
        events: eventsAfter.slice(0, 500),
        status: await textOf(page, 'm5-status'),
      });
      await shot(page, 'death-succession', { testId: 'm5-events', scrollToTop: true });
      // 9. The new heir performs an action without reload or import.
      const trainSkills = await optionValues(page, 'm5-train-skill');
      const trainSkill = trainSkills.includes('taijutsu') ? 'taijutsu' : trainSkills[0];
      if (!trainSkill) throw new Error('heir offers no train skill after succession');
      await page.locator('[data-testid="m5-train-skill"]').selectOption(trainSkill);
      await page.locator('[data-testid="m5-train"]').click();
      await page.waitForFunction(() => /已开始训练|失败|无法|不能/.test(document.querySelector('[data-testid="m5-status"]')?.textContent ?? ''), undefined, { timeout: 60_000 });
      await waitForIdle(page);
      const actionStatus = await textOf(page, 'm5-status');
      const actionActivity = await textOf(page, 'm5-character-activity');
      if (!actionStatus.includes('已开始训练') || !actionActivity.includes('训练 ')) {
        errors.push(`heir action failed after succession: status=${actionStatus} activity=${actionActivity}`);
      }
      await log('heir-action-after-succession', {
        skill: trainSkill,
        status: actionStatus,
        activity: actionActivity,
        controlled: await textOf(page, 'm5-summary-controlled'),
        characterName: await textOf(page, 'm5-character-name'),
      });
      await shot(page, 'heir-action-after-succession', { testId: 'm5-character-activity' });
      await save(page);
      const s2 = await summary(page);
      await log('after-death', s2);
      await log('after-death-character', { content: (await textOf(page, 'm5-character-content')).slice(0, 300) });
      await log('after-death-clans', { clans: (await textOf(page, 'm5-clan-content')).slice(0, 300) });
      // History view refresh after succession should record controlled_character_changed.
      await page.locator('[data-testid="m5-history-open"]').click();
      await page.waitForFunction(() => /条/.test(document.querySelector('[data-testid="m5-history-status"]')?.textContent ?? ''), undefined, { timeout: 180_000 });
      const historySummary = {
        meta: await textOf(page, 'm5-history-meta'),
        page: await textOf(page, 'm5-history-page-label'),
        status: await textOf(page, 'm5-history-status'),
      };
      const historyTypes = await optionValues(page, 'm5-history-type');
      if (!historyTypes.includes('controlled_character_changed')) errors.push('history type filter missing controlled_character_changed');
      await log('history-after-succession', historySummary);
    }

    await log('errors', { errors });
    await writeFile(join(ART, 'playtest-summary.json'), JSON.stringify({ worldId, seed: SEED, errors }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch(async (error) => {
  await log('fatal', { message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : null, errors });
  process.exitCode = 1;
});
