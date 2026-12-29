import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

// @ts-expect-error The M6 browser smoke CLI is a .mts module exporting pure helpers.
import * as m6Smoke from '../../tools/m6-browser-smoke.mts';

type M6SmokeReport = Parameters<typeof m6Smoke.buildM6SmokeSummary>[0];
type M6SmokeSummary = ReturnType<typeof m6Smoke.buildM6SmokeSummary>;

const {
  buildM6SmokeSummary,
  checkM6Conservation,
  formatLocalDate,
  isM6SmokePass,
  m6ArtifactDirName,
  m6ScreenshotName,
  m6ScreenshotRelativePath,
  m6SummaryJsonLines,
  parseM6SmokeArgs,
  readM6SettlementPopulation,
  summarizeM6SettlementRows,
  validateM6SmokeSummary,
} = m6Smoke;

function readScripts(): Record<string, string> {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  return packageJson.scripts;
}

function validReport(overrides: Partial<M6SmokeReport> = {}): M6SmokeReport {
  return {
    seed: 'm6-campaign-1',
    worldId: 'world_9209f7956ffe',
    month: 10,
    revision: 18,
    engine: 'chromium',
    ua: 'HeadlessChrome/1254',
    stagedImportUsed: false,
    steps: [{ step: '01', name: 'fresh-civilization', passed: true }],
    assertions: [{ name: 'fresh world ready', ok: true }],
    screenshots: [
      'artifacts/m6-playtest-2026-12-18/smoke-m6/world_9209f7956ffe-01-fresh-civilization-desktop.png',
      'artifacts/m6-playtest-2026-12-18/smoke-m6/world_9209f7956ffe-01-fresh-civilization-mobile-390x844.png',
    ],
    observed: { worldId: 'world_9209f7956ffe' },
    unverified: ['Non-Chromium browsers are not exercised.'],
    ...overrides,
  };
}

describe('M6 browser smoke tooling', () => {
  // Manager decision 2026-12-19: C12/C13/C15 add keys to package.json, so the
  // exact-snapshot check became a baseline subset + whitelist check. Every M6
  // baseline key must keep its exact value; only these M7 additions are allowed.
  const M7_ALLOWED_SCRIPT_KEYS = [
    'mutation:report:m7',
    'baseline:m7',
    'report:m7:scenarios',
    'smoke:m7',
  ] as const;
  // M8 additions land on separate cards; each M8 key is whitelisted with its
  // exact expected value and no other M8 script key may appear.
  const M8_ALLOWED_SCRIPT_KEYS: Readonly<Record<string, string>> = {
    'mutation:report:m8': 'tsx tools/mutation-run.mts --out artifacts/m8-mutation --min-killed-rate 0.8 --catalog m8',
    'smoke:m8': 'npm run build && tsx tools/m8-browser-smoke.mts',
    'report:m8:scenarios': 'tsx tools/m8-scenario-report.mts',
    'baseline:m8': 'tsx tools/m8-performance-baseline.ts',
    'm8:export-scale': 'tsx tools/m8-export-scale.mts',
  };
  // M9 keys land with their own lanes; a missing M9 key is allowed until that
  // lane merges, but an M9 key that is present must equal its exact value here.
  const M9_ALLOWED_SCRIPT_KEYS: Readonly<Record<string, string>> = {
    'mutation:report:m9': 'tsx tools/mutation-run.mts --out artifacts/m9-mutation --min-killed-rate 0.8 --catalog m9',
    'smoke:m9': 'npm run build && tsx tools/m9-browser-smoke.mts',
    'report:m9:scenarios': 'tsx tools/m9-scenario-report.mts',
    'baseline:m9': 'tsx tools/m9-performance-baseline.ts',
    'm9:package-check': 'tsx tools/m9-package-check.mts',
  };
  // M10 additions land on their own card (M10-C6A registers smoke:m10); each key is
  // whitelisted with its exact expected value and unknown keys still fail.
  const M10_ALLOWED_SCRIPT_KEYS: Readonly<Record<string, string>> = {
    'smoke:m10': 'npm run build && tsx tools/m10-browser-smoke.mts',
  };
  // M11-T1 registers the exact incremental smoke entry; the value is frozen and
  // any other M11 script key still fails the unknown-key check below.
  const M11_ALLOWED_SCRIPT_KEYS: Readonly<Record<string, string>> = {
    'smoke:m11': 'npm run build && tsx tools/m11-browser-smoke.mts',
  };
  const M6_BASELINE_SCRIPTS: Readonly<Record<string, string>> = {
    dev: 'vite',
    build: 'npm run typecheck && vite build',
    preview: 'vite preview --port 4173 --strictPort',
    typecheck: 'tsc --noEmit',
    lint: 'eslint . && tsx tools/dead-code-check.mts',
    test: 'vitest run --maxWorkers=1',
    'test:watch': 'vitest',
    'smoke:headless': 'tsx tools/headless-smoke.ts',
    'smoke:browser': 'npm run build && node tools/browser-smoke.mjs',
    'smoke:m4': 'npm run build && tsx tools/m4-browser-smoke.mts',
    'smoke:m5': 'npm run build && tsx tools/m5-browser-smoke.mts',
    'smoke:m6': 'npm run build && tsx tools/m6-browser-smoke.mts',
    'evidence:manifest': 'tsx tools/evidence-manifest.mts',
    'gate:merge': 'tsx tools/merge-gate.mts',
    'baseline:m1': 'tsx tools/m1-performance-baseline.ts',
    'baseline:m2': 'tsx tools/m2-performance-baseline.ts',
    'baseline:m5': 'tsx tools/m5-performance-baseline.ts',
    'baseline:m6': 'tsx tools/m6-performance-baseline.ts',
    'report:m1:npc': 'tsx tools/m1-npc-distribution.ts',
    'report:m5:longrun': 'tsx tools/m5-long-run-report.ts',
    'report:m6:scenarios': 'tsx tools/m6-scenario-report.mts',
    'golden:run': 'tsx tools/golden-run.mts',
    'docs:check': 'tsx tools/check-docs.ts',
    'mutation:report': 'tsx tools/mutation-run.mts --out artifacts/m5.5-mutation --min-killed-rate 0.8',
    'mutation:report:m6': 'tsx tools/mutation-run.mts --out artifacts/m6-mutation --min-killed-rate 0.8 --catalog m6',
    check: 'npm run docs:check && npm run typecheck && npm run lint && npm run test && npm run build && npm run smoke:headless && npm run smoke:m4',
  };

  it('[M6-T-24] keeps every M6 baseline script unchanged and allows only whitelisted M7/M8 additions', () => {
    const scripts = readScripts();
    expect(scripts['smoke:m6']).toBe('npm run build && tsx tools/m6-browser-smoke.mts');
    // Every baseline key is present with its exact M6 value (removed or changed keys fail).
    expect(scripts).toMatchObject(M6_BASELINE_SCRIPTS);
    for (const [key, value] of Object.entries(M6_BASELINE_SCRIPTS)) {
      expect(scripts[key], `baseline script ${key} must stay unchanged`).toBe(value);
    }
    for (const [key, value] of Object.entries(M8_ALLOWED_SCRIPT_KEYS)) {
      expect(scripts[key], `M8 script ${key} must keep its exact value`).toBe(value);
    }
    for (const [key, value] of Object.entries(M9_ALLOWED_SCRIPT_KEYS)) {
      if (key in scripts) {
        expect(scripts[key], `M9 script ${key} must keep its exact value`).toBe(value);
      }
    }
    for (const [key, value] of Object.entries(M10_ALLOWED_SCRIPT_KEYS)) {
      if (key in scripts) {
        expect(scripts[key], `M10 script ${key} must keep its exact value`).toBe(value);
      }
    }
    // M11-T1: the smoke:m11 key is required and must keep its exact value.
    for (const [key, value] of Object.entries(M11_ALLOWED_SCRIPT_KEYS)) {
      expect(scripts[key], `M11 script ${key} must exist with its exact value`).toBe(value);
    }
    // Any extra key must come from the explicit M7/M8/M9/M10/M11 whitelist (unknown keys fail).
    const allowed = new Set<string>([
      ...Object.keys(M6_BASELINE_SCRIPTS),
      ...M7_ALLOWED_SCRIPT_KEYS,
      ...Object.keys(M8_ALLOWED_SCRIPT_KEYS),
      ...Object.keys(M9_ALLOWED_SCRIPT_KEYS),
      ...Object.keys(M10_ALLOWED_SCRIPT_KEYS),
      ...Object.keys(M11_ALLOWED_SCRIPT_KEYS),
    ]);
    expect(Object.keys(scripts).filter((key) => !allowed.has(key))).toEqual([]);
  });

  it('[M6-T-24] uses the M6 evidence directory and desktop/mobile screenshot names', () => {
    const localDate = new Date(2026, 11, 18, 23, 45);
    expect(formatLocalDate(localDate)).toBe('2026-12-18');
    expect(formatLocalDate(new Date(2026, 0, 2, 0, 5))).toBe('2026-01-02');
    expect(m6ArtifactDirName('2026-12-18')).toBe('m6-playtest-2026-12-18');
    expect(m6ScreenshotName('world_9209f7956ffe', 4, 'research-started', 'desktop'))
      .toBe('world_9209f7956ffe-04-research-started-desktop.png');
    expect(m6ScreenshotName('world_9209f7956ffe', 9, 'war-campaign', 'mobile'))
      .toBe('world_9209f7956ffe-09-war-campaign-mobile-390x844.png');
    expect(m6ScreenshotRelativePath('2026-12-18', 'world_9209f7956ffe-09-war-campaign-mobile-390x844.png'))
      .toBe('artifacts/m6-playtest-2026-12-18/smoke-m6/world_9209f7956ffe-09-war-campaign-mobile-390x844.png');
  });

  it('[M6-T-24] keeps the step, desktop and mobile screenshot naming invariant across generated inputs', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^world_[a-f0-9]{4,24}$/),
        fc.integer({ min: 1, max: 99 }),
        fc.stringMatching(/^[a-z][a-z0-9-]{1,24}$/),
        (worldId, step, slug) => {
          const date = '2026-12-18';
          const desktop = m6ScreenshotName(worldId, step, slug, 'desktop');
          const mobile = m6ScreenshotName(worldId, step, slug, 'mobile');
          const prefix = `${worldId}-${String(step).padStart(2, '0')}-${slug}`;
          expect(desktop).toBe(`${prefix}-desktop.png`);
          expect(mobile).toBe(`${prefix}-mobile-390x844.png`);
          expect(desktop).not.toBe(mobile);
          expect(m6ScreenshotRelativePath(date, desktop)).toBe(`artifacts/m6-playtest-2026-12-18/smoke-m6/${desktop}`);
          expect(m6ScreenshotRelativePath(date, mobile)).toBe(`artifacts/m6-playtest-2026-12-18/smoke-m6/${mobile}`);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M6-T-24] builds and validates the summary with a truthful stagedImportUsed marker', () => {
    const natural = buildM6SmokeSummary(validReport());
    expect(natural.kind).toBe('m6-browser-smoke-summary');
    expect(natural.stagedImportUsed).toBe(false);
    expect(natural.assertions).toMatchObject({ total: 1, passed: 1, failed: 0, failures: [] });
    expect(validateM6SmokeSummary(natural)).toEqual([]);
    expect(isM6SmokePass(natural)).toBe(true);

    const staged = buildM6SmokeSummary(validReport({ stagedImportUsed: true }));
    expect(staged.stagedImportUsed).toBe(true);
    expect(validateM6SmokeSummary(staged)).toEqual([]);

    const lines = m6SummaryJsonLines(staged);
    expect(lines[0]).toBe('M6_SMOKE_SUMMARY_JSON_BEGIN');
    expect(lines.at(-1)).toBe('M6_SMOKE_SUMMARY_JSON_END');
    expect(lines.some((line) => line.includes('stagedImportUsed=true'))).toBe(true);
    const parsed = JSON.parse(lines[lines.length - 2]!) as M6SmokeSummary;
    expect(parsed.stagedImportUsed).toBe(true);
    expect(parsed.kind).toBe('m6-browser-smoke-summary');
  });

  it('[M6-T-24] serializes stagedImportUsed truthfully for generated flags', () => {
    fc.assert(
      fc.property(fc.boolean(), (stagedImportUsed) => {
        const summary = buildM6SmokeSummary(validReport({ stagedImportUsed }));
        const lines = m6SummaryJsonLines(summary);
        const parsed = JSON.parse(lines[lines.length - 2]!) as M6SmokeSummary;
        expect(parsed.stagedImportUsed).toBe(stagedImportUsed);
        expect(lines.some((line) => line === `stagedImportUsed=${String(stagedImportUsed)}`)).toBe(true);
        expect(isM6SmokePass(parsed)).toBe(true);
        expect(validateM6SmokeSummary(parsed)).toEqual([]);
      }),
      { numRuns: 20 },
    );
  });

  it('[M6-T-24] rejects summaries with failed assertions, missing screenshots or a malformed staged marker', () => {
    const failed = buildM6SmokeSummary(validReport({
      assertions: [{ name: 'fresh world ready', ok: true }, { name: 'no horizontal overflow', ok: false }],
    }));
    expect(validateM6SmokeSummary(failed).join(' | ')).toContain('failed assertion');
    expect(isM6SmokePass(failed)).toBe(false);

    const noScreenshots = buildM6SmokeSummary(validReport({ screenshots: [] }));
    expect(validateM6SmokeSummary(noScreenshots).join(' | ')).toContain('screenshot');

    const desktopOnly = buildM6SmokeSummary(validReport({
      screenshots: ['artifacts/m6-playtest-2026-12-18/smoke-m6/world_9209f7956ffe-01-fresh-civilization-desktop.png'],
    }));
    expect(validateM6SmokeSummary(desktopOnly).join(' | ')).toContain('mobile');

    const malformed = { ...buildM6SmokeSummary(validReport()), stagedImportUsed: 'no' as unknown as boolean };
    expect(validateM6SmokeSummary(malformed).join(' | ')).toContain('stagedImportUsed');

    const noSteps = buildM6SmokeSummary(validReport({ steps: [] }));
    expect(validateM6SmokeSummary(noSteps).join(' | ')).toContain('step');

    const badWorld = buildM6SmokeSummary(validReport({ worldId: 'not-a-world' }));
    expect(validateM6SmokeSummary(badWorld).join(' | ')).toContain('worldId');
  });

  it('[M6-T-24] parses zh-CN settlement population rows and checks population/currency conservation', () => {
    expect(readM6SettlementPopulation('叶隐村 · 人口：800 · 所属：第一国')).toBe(800);
    expect(readM6SettlementPopulation('第 1 新村（新村） · 人口：200 · 所属：第一国')).toBe(200);
    expect(() => readM6SettlementPopulation('叶隐村 · 所属：第一国')).toThrow(/population/);
    expect(summarizeM6SettlementRows([
      '叶隐村 · 人口：800 · 所属：第一国',
      '第 1 新村（新村） · 人口：200 · 所属：第一国',
    ])).toBe(1000);

    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5000 }), { minLength: 1, maxLength: 12 }), (populations) => {
        const rows = populations.map((population, index) => `定居点${index} · 人口：${population} · 所属：第一国`);
        expect(summarizeM6SettlementRows(rows)).toBe(populations.reduce((sum, value) => sum + value, 0));
      }),
      { numRuns: 50 },
    );

    expect(checkM6Conservation({ population: 5921, casualties: 79, currency: 144 })).toEqual({ ok: true, problems: [] });
    const badCurrency = checkM6Conservation({ population: 5921, casualties: 79, currency: 143 });
    expect(badCurrency.ok).toBe(false);
    expect(badCurrency.problems.join(' | ')).toContain('currency');
    const badPopulation = checkM6Conservation({ population: 5990, casualties: 79, currency: 144 });
    expect(badPopulation.ok).toBe(false);
    expect(badPopulation.problems.join(' | ')).toContain('population');

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6000 }),
        fc.integer({ min: 0, max: 6000 }),
        fc.integer({ min: 0, max: 300 }),
        (population, casualties, currency) => {
          const result = checkM6Conservation({ population, casualties, currency });
          const populationViolation = population + casualties !== 6000;
          const currencyViolation = currency !== 144;
          expect(result.ok).toBe(!populationViolation && !currencyViolation);
          expect(result.problems.length).toBe(Number(populationViolation) + Number(currencyViolation));
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M6-T-24] parses CLI arguments and --help without launching a browser', () => {
    expect(parseM6SmokeArgs([])).toEqual({ help: false, port: null });
    expect(parseM6SmokeArgs(['--help'])).toEqual({ help: true, port: null });
    expect(parseM6SmokeArgs(['-h'])).toEqual({ help: true, port: null });
    expect(parseM6SmokeArgs(['--port', '4321'])).toEqual({ help: false, port: 4321 });
    expect(() => parseM6SmokeArgs(['--port', '0'])).toThrow(/port/);
    expect(() => parseM6SmokeArgs(['--port'])).toThrow(/port/);
    expect(() => parseM6SmokeArgs(['--unknown'])).toThrow(/unknown/i);
  });

  it('[M7-U2] fixes the product document title without milestone or version markers', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const title = /<title>([^<]*)<\/title>/u.exec(html)?.[1] ?? '';
    expect(title).toBe(m6Smoke.M6_PRODUCT_TITLE);
    expect(m6Smoke.M6_PRODUCT_TITLE).toBe('忍者编年史');
    expect(title).not.toMatch(/M\d|版本|v\d/iu);
  });
});
