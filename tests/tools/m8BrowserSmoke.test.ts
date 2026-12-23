import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

// @ts-expect-error The M8 browser smoke CLI is a .mts module exporting pure helpers.
import * as m8Smoke from '../../tools/m8-browser-smoke.mts';

type M8SmokeReport = Parameters<typeof m8Smoke.buildM8SmokeSummary>[0];
type M8SmokeSummary = ReturnType<typeof m8Smoke.buildM8SmokeSummary>;

const {
  M8_PRODUCT_TITLE,
  M8_SMOKE_SEED,
  buildM8SmokeSummary,
  checkM8StateIdentityMatch,
  formatLocalDate,
  isM8SmokePass,
  m8ArtifactDirName,
  m8ScreenshotName,
  m8ScreenshotRelativePath,
  m8SummaryJsonLines,
  parseM8SmokeArgs,
  validateM8SmokeSummary,
} = m8Smoke;

function readScripts(): Record<string, string> {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  return packageJson.scripts;
}

function validReport(overrides: Partial<M8SmokeReport> = {}): M8SmokeReport {
  return {
    seed: 'm8-campaign-1',
    worldId: 'world_1aa11ed7c0de',
    month: 63,
    revision: 67,
    stateHash: `sha256:${'ab'.repeat(32)}`,
    engine: 'chromium',
    ua: 'HeadlessChrome/158',
    stagedImportUsed: false,
    steps: [{ step: '01', name: 'entry-historical-start', passed: true }],
    assertions: [{ name: 'fresh M8 world ready', ok: true }],
    screenshots: [
      'artifacts/m8-playtest-2026-12-23/smoke-m8/world_1aa11ed7c0de-01-entry-historical-start-desktop.png',
      'artifacts/m8-playtest-2026-12-23/smoke-m8/world_1aa11ed7c0de-01-entry-historical-start-mobile-390x844.png',
    ],
    observed: { worldId: 'world_1aa11ed7c0de' },
    unverified: ['Non-Chromium browsers are not exercised.'],
    ...overrides,
  };
}

describe('M8 browser smoke tooling', () => {
  it('[M8-T-26] registers only the exact smoke:m8 script value outside npm run check', () => {
    const scripts = readScripts();
    expect(M8_SMOKE_SEED).toBe('m8-campaign-1');
    expect(scripts['smoke:m8']).toBe('npm run build && tsx tools/m8-browser-smoke.mts');
    expect(scripts.check ?? '').not.toContain('smoke:m8');
  });

  it('[M8-T-26] uses the smoke-m8 evidence directory and desktop/mobile screenshot names', () => {
    const localDate = new Date(2026, 11, 23, 23, 45);
    expect(formatLocalDate(localDate)).toBe('2026-12-23');
    expect(formatLocalDate(new Date(2026, 0, 2, 0, 5))).toBe('2026-01-02');
    expect(m8ArtifactDirName('2026-12-23')).toBe('m8-playtest-2026-12-23');
    expect(m8ScreenshotName('world_1aa11ed7c0de', 4, 'start-character-selected', 'desktop'))
      .toBe('world_1aa11ed7c0de-04-start-character-selected-desktop.png');
    expect(m8ScreenshotName('world_1aa11ed7c0de', 13, 'import-fresh-partition', 'mobile'))
      .toBe('world_1aa11ed7c0de-13-import-fresh-partition-mobile-390x844.png');
    expect(m8ScreenshotRelativePath('2026-12-23', 'world_1aa11ed7c0de-13-import-fresh-partition-mobile-390x844.png'))
      .toBe('artifacts/m8-playtest-2026-12-23/smoke-m8/world_1aa11ed7c0de-13-import-fresh-partition-mobile-390x844.png');
  });

  it('[M8-T-26] keeps the step, desktop and mobile screenshot naming invariant across generated inputs', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^world_[a-f0-9]{4,24}$/),
        fc.integer({ min: 1, max: 99 }),
        fc.stringMatching(/^[a-z][a-z0-9-]{1,24}$/),
        (worldId, step, slug) => {
          const date = '2026-12-23';
          const desktop = m8ScreenshotName(worldId, step, slug, 'desktop');
          const mobile = m8ScreenshotName(worldId, step, slug, 'mobile');
          const prefix = `${worldId}-${String(step).padStart(2, '0')}-${slug}`;
          expect(desktop).toBe(`${prefix}-desktop.png`);
          expect(mobile).toBe(`${prefix}-mobile-390x844.png`);
          expect(desktop).not.toBe(mobile);
          expect(m8ScreenshotRelativePath(date, desktop))
            .toBe(`artifacts/m8-playtest-2026-12-23/smoke-m8/${desktop}`);
          expect(m8ScreenshotRelativePath(date, mobile))
            .toBe(`artifacts/m8-playtest-2026-12-23/smoke-m8/${mobile}`);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M8-T-26] builds and validates the summary with a truthful stagedImportUsed marker', () => {
    const natural = buildM8SmokeSummary(validReport());
    expect(natural.kind).toBe('m8-browser-smoke-summary');
    expect(natural.stagedImportUsed).toBe(false);
    expect(natural.stateHash).toBe(`sha256:${'ab'.repeat(32)}`);
    expect(natural.assertions).toMatchObject({ total: 1, passed: 1, failed: 0, failures: [] });
    expect(validateM8SmokeSummary(natural)).toEqual([]);
    expect(isM8SmokePass(natural)).toBe(true);

    const staged = buildM8SmokeSummary(validReport({ stagedImportUsed: true }));
    expect(staged.stagedImportUsed).toBe(true);
    expect(validateM8SmokeSummary(staged)).toEqual([]);

    const lines = m8SummaryJsonLines(staged);
    expect(lines[0]).toBe('M8_SMOKE_SUMMARY_JSON_BEGIN');
    expect(lines.at(-1)).toBe('M8_SMOKE_SUMMARY_JSON_END');
    expect(lines.some((line) => line.includes('stagedImportUsed=true'))).toBe(true);
    const parsed = JSON.parse(lines[lines.length - 2]!) as M8SmokeSummary;
    expect(parsed.stagedImportUsed).toBe(true);
    expect(parsed.kind).toBe('m8-browser-smoke-summary');
  });

  it('[M8-T-26] serializes stagedImportUsed truthfully for generated flags', () => {
    fc.assert(
      fc.property(fc.boolean(), (stagedImportUsed) => {
        const summary = buildM8SmokeSummary(validReport({ stagedImportUsed }));
        const lines = m8SummaryJsonLines(summary);
        const parsed = JSON.parse(lines[lines.length - 2]!) as M8SmokeSummary;
        expect(parsed.stagedImportUsed).toBe(stagedImportUsed);
        expect(lines.some((line) => line === `stagedImportUsed=${String(stagedImportUsed)}`)).toBe(true);
        expect(isM8SmokePass(parsed)).toBe(true);
        expect(validateM8SmokeSummary(parsed)).toEqual([]);
      }),
      { numRuns: 20 },
    );
  });

  it('[M8-T-26] rejects summaries with failed assertions, missing screenshots or a malformed staged marker', () => {
    const failed = buildM8SmokeSummary(validReport({
      assertions: [{ name: 'fresh M8 world ready', ok: true }, { name: 'no horizontal overflow', ok: false }],
    }));
    expect(validateM8SmokeSummary(failed).join(' | ')).toContain('failed assertion');
    expect(isM8SmokePass(failed)).toBe(false);

    const noScreenshots = buildM8SmokeSummary(validReport({ screenshots: [] }));
    expect(validateM8SmokeSummary(noScreenshots).join(' | ')).toContain('screenshot');

    const desktopOnly = buildM8SmokeSummary(validReport({
      screenshots: ['artifacts/m8-playtest-2026-12-23/smoke-m8/world_1aa11ed7c0de-01-entry-historical-start-desktop.png'],
    }));
    expect(validateM8SmokeSummary(desktopOnly).join(' | ')).toContain('mobile');

    const missingMobileCount = buildM8SmokeSummary(validReport({
      steps: [
        { step: '01', name: 'entry-historical-start', passed: true },
        { step: '02', name: 'historical-start-created', passed: true },
      ],
    }));
    expect(validateM8SmokeSummary(missingMobileCount).join(' | ')).toContain('screenshot count');

    const m7Named = buildM8SmokeSummary(validReport({
      screenshots: [
        'artifacts/m7-playtest-2026-12-19/c15-world_4a16646016ea-01-fresh-supernatural-desktop.png',
        'artifacts/m7-playtest-2026-12-19/c15-world_4a16646016ea-01-fresh-supernatural-mobile-390x844.png',
      ],
    }));
    expect(validateM8SmokeSummary(m7Named).join(' | ')).toContain('M8 smoke evidence directory');

    const malformed = { ...buildM8SmokeSummary(validReport()), stagedImportUsed: 'no' as unknown as boolean };
    expect(validateM8SmokeSummary(malformed).join(' | ')).toContain('stagedImportUsed');

    const noSteps = buildM8SmokeSummary(validReport({ steps: [] }));
    expect(validateM8SmokeSummary(noSteps).join(' | ')).toContain('step');

    const badWorld = buildM8SmokeSummary(validReport({ worldId: 'not-a-world' }));
    expect(validateM8SmokeSummary(badWorld).join(' | ')).toContain('worldId');

    const badHash = buildM8SmokeSummary(validReport({ stateHash: 'sha256:zz' }));
    expect(validateM8SmokeSummary(badHash).join(' | ')).toContain('stateHash');
  });

  it('[M8-T-26] parses CLI arguments and --help without launching a browser', () => {
    expect(parseM8SmokeArgs([])).toEqual({ help: false, port: null });
    expect(parseM8SmokeArgs(['--help'])).toEqual({ help: true, port: null });
    expect(parseM8SmokeArgs(['-h'])).toEqual({ help: true, port: null });
    expect(parseM8SmokeArgs(['--port', '4321'])).toEqual({ help: false, port: 4321 });
    expect(() => parseM8SmokeArgs(['--port', '0'])).toThrow(/port/);
    expect(() => parseM8SmokeArgs(['--port'])).toThrow(/port/);
    expect(() => parseM8SmokeArgs(['--unknown'])).toThrow(/unknown/i);
  });

  it('[M8-T-26] matches month, revision and state hash across generated identities', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.constantFrom('sha256:' + 'a'.repeat(64), 'sha256:' + 'b'.repeat(64), 'sha256:' + 'c'.repeat(64)),
        fc.constantFrom('sha256:' + 'a'.repeat(64), 'sha256:' + 'b'.repeat(64), 'sha256:' + 'c'.repeat(64)),
        (sourceMonth, targetMonth, sourceRevision, targetRevision, sourceHash, targetHash) => {
          const source = { month: sourceMonth, revision: sourceRevision, stateHash: sourceHash };
          const target = { month: targetMonth, revision: targetRevision, stateHash: targetHash };
          const result = checkM8StateIdentityMatch(source, target);
          const expectedProblems = Number(sourceMonth !== targetMonth)
            + Number(sourceRevision !== targetRevision)
            + Number(sourceHash !== targetHash);
          expect(result.ok).toBe(expectedProblems === 0);
          expect(result.problems.length).toBe(expectedProblems);
          if (sourceMonth !== targetMonth) expect(result.problems.join(' | ')).toContain('month');
          if (sourceRevision !== targetRevision) expect(result.problems.join(' | ')).toContain('revision');
          if (sourceHash !== targetHash) expect(result.problems.join(' | ')).toContain('stateHash');
        },
      ),
      { numRuns: 80 },
    );

    const identity = { month: 63, revision: 67, stateHash: `sha256:${'ab'.repeat(32)}` };
    expect(checkM8StateIdentityMatch(identity, { ...identity })).toEqual({ ok: true, problems: [] });
    const drifted = checkM8StateIdentityMatch(identity, { ...identity, revision: 68 });
    expect(drifted.ok).toBe(false);
    expect(drifted.problems.join(' | ')).toContain('revision');
  });

  it('[M8-U2] fixes the product document title without milestone or version markers', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const title = /<title>([^<]*)<\/title>/u.exec(html)?.[1] ?? '';
    expect(title).toBe(M8_PRODUCT_TITLE);
    expect(M8_PRODUCT_TITLE).toBe('忍者编年史');
    expect(title).not.toMatch(/M\d|版本|v\d/iu);
  });
});
