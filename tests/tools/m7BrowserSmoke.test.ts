import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

// @ts-expect-error The M7 browser smoke CLI is a .mts module exporting pure helpers.
import * as m7Smoke from '../../tools/m7-browser-smoke.mts';

type M7SmokeReport = Parameters<typeof m7Smoke.buildM7SmokeSummary>[0];
type M7SmokeSummary = ReturnType<typeof m7Smoke.buildM7SmokeSummary>;

const {
  M7_PRODUCT_TITLE,
  M7_SMOKE_SEED,
  buildM7SmokeSummary,
  checkM7Conservation,
  checkM7LedgerReconstruction,
  formatLocalDate,
  isM7SmokePass,
  m7ArtifactDirName,
  m7ScreenshotName,
  m7ScreenshotRelativePath,
  m7SummaryJsonLines,
  parseM7SmokeArgs,
  validateM7SmokeSummary,
} = m7Smoke;

function readScripts(): Record<string, string> {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  return packageJson.scripts;
}

function validReport(overrides: Partial<M7SmokeReport> = {}): M7SmokeReport {
  return {
    seed: 'm7-campaign-1',
    worldId: 'world_4a16646016ea',
    month: 30,
    revision: 41,
    engine: 'chromium',
    ua: 'HeadlessChrome/158',
    stagedImportUsed: false,
    steps: [{ step: '01', name: 'fresh-supernatural', passed: true }],
    assertions: [{ name: 'fresh M7 world ready', ok: true }],
    screenshots: [
      'artifacts/m7-playtest-2026-12-19/c15-world_4a16646016ea-01-fresh-supernatural-desktop.png',
      'artifacts/m7-playtest-2026-12-19/c15-world_4a16646016ea-01-fresh-supernatural-mobile-390x844.png',
    ],
    observed: { worldId: 'world_4a16646016ea' },
    unverified: ['Non-Chromium browsers are not exercised.'],
    ...overrides,
  };
}

describe('M7 browser smoke tooling', () => {
  it('[M7-T-26] registers only the exact smoke:m7 script value', () => {
    const scripts = readScripts();
    expect(M7_SMOKE_SEED).toBe('m7-campaign-1');
    expect(scripts['smoke:m7']).toBe('npm run build && tsx tools/m7-browser-smoke.mts');
  });

  it('[M7-T-26] uses the c15 M7 evidence directory and desktop/mobile screenshot names', () => {
    const localDate = new Date(2026, 11, 19, 23, 45);
    expect(formatLocalDate(localDate)).toBe('2026-12-19');
    expect(formatLocalDate(new Date(2026, 0, 2, 0, 5))).toBe('2026-01-02');
    expect(m7ArtifactDirName('2026-12-19')).toBe('m7-playtest-2026-12-19');
    expect(m7ScreenshotName('world_4a16646016ea', 4, 'artifact-provenance', 'desktop'))
      .toBe('c15-world_4a16646016ea-04-artifact-provenance-desktop.png');
    expect(m7ScreenshotName('world_4a16646016ea', 12, 'awakened-escalation', 'mobile'))
      .toBe('c15-world_4a16646016ea-12-awakened-escalation-mobile-390x844.png');
    expect(m7ScreenshotRelativePath('2026-12-19', 'c15-world_4a16646016ea-12-awakened-escalation-mobile-390x844.png'))
      .toBe('artifacts/m7-playtest-2026-12-19/c15-world_4a16646016ea-12-awakened-escalation-mobile-390x844.png');
  });

  it('[M7-T-26] keeps the step, desktop and mobile screenshot naming invariant across generated inputs', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^world_[a-f0-9]{4,24}$/),
        fc.integer({ min: 1, max: 99 }),
        fc.stringMatching(/^[a-z][a-z0-9-]{1,24}$/),
        (worldId, step, slug) => {
          const date = '2026-12-19';
          const desktop = m7ScreenshotName(worldId, step, slug, 'desktop');
          const mobile = m7ScreenshotName(worldId, step, slug, 'mobile');
          const prefix = `c15-${worldId}-${String(step).padStart(2, '0')}-${slug}`;
          expect(desktop).toBe(`${prefix}-desktop.png`);
          expect(mobile).toBe(`${prefix}-mobile-390x844.png`);
          expect(desktop).not.toBe(mobile);
          expect(m7ScreenshotRelativePath(date, desktop)).toBe(`artifacts/m7-playtest-2026-12-19/${desktop}`);
          expect(m7ScreenshotRelativePath(date, mobile)).toBe(`artifacts/m7-playtest-2026-12-19/${mobile}`);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M7-T-26] builds and validates the summary with a truthful stagedImportUsed marker', () => {
    const natural = buildM7SmokeSummary(validReport());
    expect(natural.kind).toBe('m7-browser-smoke-summary');
    expect(natural.stagedImportUsed).toBe(false);
    expect(natural.assertions).toMatchObject({ total: 1, passed: 1, failed: 0, failures: [] });
    expect(validateM7SmokeSummary(natural)).toEqual([]);
    expect(isM7SmokePass(natural)).toBe(true);

    const staged = buildM7SmokeSummary(validReport({ stagedImportUsed: true }));
    expect(staged.stagedImportUsed).toBe(true);
    expect(validateM7SmokeSummary(staged)).toEqual([]);

    const lines = m7SummaryJsonLines(staged);
    expect(lines[0]).toBe('M7_SMOKE_SUMMARY_JSON_BEGIN');
    expect(lines.at(-1)).toBe('M7_SMOKE_SUMMARY_JSON_END');
    expect(lines.some((line) => line.includes('stagedImportUsed=true'))).toBe(true);
    const parsed = JSON.parse(lines[lines.length - 2]!) as M7SmokeSummary;
    expect(parsed.stagedImportUsed).toBe(true);
    expect(parsed.kind).toBe('m7-browser-smoke-summary');
  });

  it('[M7-T-26] serializes stagedImportUsed truthfully for generated flags', () => {
    fc.assert(
      fc.property(fc.boolean(), (stagedImportUsed) => {
        const summary = buildM7SmokeSummary(validReport({ stagedImportUsed }));
        const lines = m7SummaryJsonLines(summary);
        const parsed = JSON.parse(lines[lines.length - 2]!) as M7SmokeSummary;
        expect(parsed.stagedImportUsed).toBe(stagedImportUsed);
        expect(lines.some((line) => line === `stagedImportUsed=${String(stagedImportUsed)}`)).toBe(true);
        expect(isM7SmokePass(parsed)).toBe(true);
        expect(validateM7SmokeSummary(parsed)).toEqual([]);
      }),
      { numRuns: 20 },
    );
  });

  it('[M7-T-26] rejects summaries with failed assertions, missing screenshots or a malformed staged marker', () => {
    const failed = buildM7SmokeSummary(validReport({
      assertions: [{ name: 'fresh M7 world ready', ok: true }, { name: 'no horizontal overflow', ok: false }],
    }));
    expect(validateM7SmokeSummary(failed).join(' | ')).toContain('failed assertion');
    expect(isM7SmokePass(failed)).toBe(false);

    const noScreenshots = buildM7SmokeSummary(validReport({ screenshots: [] }));
    expect(validateM7SmokeSummary(noScreenshots).join(' | ')).toContain('screenshot');

    const desktopOnly = buildM7SmokeSummary(validReport({
      screenshots: ['artifacts/m7-playtest-2026-12-19/c15-world_4a16646016ea-01-fresh-supernatural-desktop.png'],
    }));
    expect(validateM7SmokeSummary(desktopOnly).join(' | ')).toContain('mobile');

    const m6Named = buildM7SmokeSummary(validReport({
      screenshots: [
        'artifacts/m6-playtest-2026-12-18/world_9209f7956ffe-01-fresh-civilization-desktop.png',
        'artifacts/m6-playtest-2026-12-18/world_9209f7956ffe-01-fresh-civilization-mobile-390x844.png',
      ],
    }));
    expect(validateM7SmokeSummary(m6Named).join(' | ')).toContain('M7 smoke evidence directory');

    const malformed = { ...buildM7SmokeSummary(validReport()), stagedImportUsed: 'no' as unknown as boolean };
    expect(validateM7SmokeSummary(malformed).join(' | ')).toContain('stagedImportUsed');

    const noSteps = buildM7SmokeSummary(validReport({ steps: [] }));
    expect(validateM7SmokeSummary(noSteps).join(' | ')).toContain('step');

    const badWorld = buildM7SmokeSummary(validReport({ worldId: 'not-a-world' }));
    expect(validateM7SmokeSummary(badWorld).join(' | ')).toContain('worldId');
  });

  it('[M7-T-26] parses CLI arguments and --help without launching a browser', () => {
    expect(parseM7SmokeArgs([])).toEqual({ help: false, port: null });
    expect(parseM7SmokeArgs(['--help'])).toEqual({ help: true, port: null });
    expect(parseM7SmokeArgs(['-h'])).toEqual({ help: true, port: null });
    expect(parseM7SmokeArgs(['--port', '4321'])).toEqual({ help: false, port: 4321 });
    expect(() => parseM7SmokeArgs(['--port', '0'])).toThrow(/port/);
    expect(() => parseM7SmokeArgs(['--port'])).toThrow(/port/);
    expect(() => parseM7SmokeArgs(['--unknown'])).toThrow(/unknown/i);
  });

  it('[M7-T-26] checks M7 currency/population conservation across generated inputs', () => {
    expect(checkM7Conservation({ population: 5921, casualties: 79, currency: 144 })).toEqual({ ok: true, problems: [] });
    expect(checkM7Conservation({ population: 5921, casualties: 79, currency: 143 }).ok).toBe(false);
    expect(checkM7Conservation({ population: 5990, casualties: 79, currency: 144 }).ok).toBe(false);

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6000 }),
        fc.integer({ min: 0, max: 6000 }),
        fc.integer({ min: 0, max: 300 }),
        (population, casualties, currency) => {
          const result = checkM7Conservation({ population, casualties, currency });
          const populationViolation = population + casualties !== 6000;
          const currencyViolation = currency !== 144;
          expect(result.ok).toBe(!populationViolation && !currencyViolation);
          expect(result.problems.length).toBe(Number(populationViolation) + Number(currencyViolation));
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M7-T-26] reconciles every account against checkpoint + ledger deltas across generated inputs', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            balance: fc.integer({ min: -200, max: 200 }),
            checkpoint: fc.integer({ min: -200, max: 200 }),
            deltas: fc.array(fc.integer({ min: -50, max: 50 }), { maxLength: 5 }),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        (rows) => {
          const accounts = rows.map((row, index) => ({ accountId: `account_${index}`, balance: row.balance }));
          const checkpointBalances = Object.fromEntries(rows.map((row, index) => [`account_${index}`, row.checkpoint]));
          const ledger = rows.flatMap((row, index) =>
            row.deltas.map((delta) => ({ accountId: `account_${index}`, delta })));
          const result = checkM7LedgerReconstruction({ accounts, checkpointBalances, ledger });
          const mismatched = rows.some((row) =>
            row.checkpoint + row.deltas.reduce((sum, delta) => sum + delta, 0) !== row.balance);
          expect(result.ok).toBe(!mismatched);
          if (mismatched) expect(result.problems.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 60 },
    );

    const drifted = checkM7LedgerReconstruction({
      accounts: [{ accountId: 'account_s1', balance: 4 }],
      checkpointBalances: { account_s1: 5 },
      ledger: [{ accountId: 'account_s1', delta: -2 }],
    });
    expect(drifted.ok).toBe(false);
    expect(drifted.problems.join(' | ')).toContain('account_s1');

    const clean = checkM7LedgerReconstruction({
      accounts: [{ accountId: 'account_s1', balance: 1 }],
      checkpointBalances: { account_s1: 5 },
      ledger: [{ accountId: 'account_s1', delta: -2 }, { accountId: 'account_s1', delta: -2 }],
    });
    expect(clean).toEqual({ ok: true, problems: [] });
  });

  it('[M7-U2] fixes the product document title without milestone or version markers', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const title = /<title>([^<]*)<\/title>/u.exec(html)?.[1] ?? '';
    expect(title).toBe(M7_PRODUCT_TITLE);
    expect(M7_PRODUCT_TITLE).toBe('忍者编年史');
    expect(title).not.toMatch(/M\d|版本|v\d/iu);
  });
});
