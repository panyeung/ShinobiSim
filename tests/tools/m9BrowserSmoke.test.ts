import { existsSync, readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { exportM9EditorDraft } from '../../src/app/m9Editor';

// @ts-expect-error The M9 browser smoke CLI is a .mts module exporting pure helpers.
import * as m9Smoke from '../../tools/m9-browser-smoke.mts';

type M9SmokeReport = Parameters<typeof m9Smoke.buildM9SmokeSummary>[0];
type M9SmokeSummary = ReturnType<typeof m9Smoke.buildM9SmokeSummary>;

const {
  M9_FALLBACK_MOD_ID,
  M9_PRODUCT_TITLE,
  M9_SMOKE_FIXTURE_RELATIVE_PATH,
  M9_SMOKE_REQUIRED_STEPS,
  M9_SMOKE_SEED,
  buildM9SmokeFallbackDraft,
  buildM9SmokeSummary,
  checkM9StateIdentityMatch,
  formatLocalDate,
  isAllowedM9SmokeRequest,
  isM9SmokePass,
  m9ArtifactDirName,
  m9ScreenshotName,
  m9ScreenshotRelativePath,
  m9SummaryJsonLines,
  parseM9SmokeArgs,
  validateM9SmokeSummary,
} = m9Smoke;

function readScripts(): Record<string, string> {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  return packageJson.scripts;
}

function requiredSteps(): { step: string; name: string }[] {
  return (M9_SMOKE_REQUIRED_STEPS as readonly string[]).map((name, index) => ({
    step: String(index + 1).padStart(2, '0'),
    name,
  }));
}

function screenshotsFor(steps: readonly { step: string; name: string }[], prefix = 'world_1aa11ed7c0de'): string[] {
  const shots: string[] = [];
  for (const step of steps) {
    shots.push(m9ScreenshotRelativePath('2026-12-25', m9ScreenshotName(prefix, Number(step.step), step.name, 'desktop')));
    shots.push(m9ScreenshotRelativePath('2026-12-25', m9ScreenshotName(prefix, Number(step.step), step.name, 'mobile')));
  }
  return shots;
}

function validReport(overrides: Partial<M9SmokeReport> = {}): M9SmokeReport {
  const steps = requiredSteps().map((step) => ({ ...step, passed: true }));
  return {
    seed: 'm9-smoke-1',
    worldId: 'world_1aa11ed7c0de',
    month: 3,
    revision: 3,
    stateHash: `sha256:${'ab'.repeat(32)}`,
    engine: 'chromium',
    ua: 'HeadlessChrome/158',
    stagedImportUsed: false,
    steps,
    assertions: [{ name: 'extensions tab ready', ok: true }],
    screenshots: screenshotsFor(steps),
    observed: { worldId: 'world_1aa11ed7c0de' },
    unverified: ['Non-Chromium browsers are not exercised.'],
    ...overrides,
  };
}

describe('M9 browser smoke tooling', () => {
  it('[M9-T-29] registers only the exact smoke:m9 script value outside npm run check', () => {
    const scripts = readScripts();
    expect(M9_SMOKE_SEED).toBe('m9-smoke-1');
    expect(M9_SMOKE_FIXTURE_RELATIVE_PATH).toBe('tests/fixtures/m9-custom-scenario.package.json');
    expect(scripts['smoke:m9']).toBe('npm run build && tsx tools/m9-browser-smoke.mts');
    expect(scripts.check ?? '').not.toContain('smoke:m9');
    expect(existsSync(new URL('../../tools/m9-browser-smoke.mts', import.meta.url))).toBe(true);
  });

  it('[M9-T-29] drives every required UI path with the real controls and truthfully records stagedImportUsed', () => {
    const source = readFileSync(new URL('../../tools/m9-browser-smoke.mts', import.meta.url), 'utf8');
    for (const token of [
      'm9-entry-open',
      'm9-mod-validate-file',
      'm9-mod-import-file',
      'm9-scenario-seed',
      'm9-scenario-create',
      'm9-world-advance',
      'm9-rule-history-row',
      'm9-character-rules',
      'm9-world-save',
      'm9-world-export',
      'm9-world-import-file',
      'm9-mod-toggle',
      'm9-editor-preview',
      'm9-editor-validate',
      'm9-editor-sandbox',
      'm9-editor-export',
      'MOD_IN_USE',
      'MOD_MISSING',
      'stagedImportUsed',
      'shinobi-chronicles-m9',
      'm9-smoke-1',
      'artifacts/m9-playtest-',
      'tests/fixtures/m9-custom-scenario.package.json',
    ]) {
      expect(source, `smoke script must cover ${token}`).toContain(token);
    }
    // The smoke only walks the real UI paths: the staged import marker must never be hard-coded true.
    expect(source).not.toContain('stagedImportUsed: true');
    expect(source).not.toMatch(/stagedImportUsed\s*=\s*true/u);
    expect(source).toContain('buildM9SmokeFallbackDraft');
  });

  it('[M9-T-29] lists the fixed required step slugs in the recorded order', () => {
    expect([...M9_SMOKE_REQUIRED_STEPS]).toEqual([
      'extensions-tab-initial',
      'mod-validate-reject',
      'mod-imported',
      'scenario-world-created',
      'advance-3-months',
      'character-rules-inspector',
      'save-refresh-reopen',
      'export-import-fresh-partition',
      'pin-disable-rejected',
      'editor-preview-validate',
      'editor-sandbox-export',
    ]);
  });

  it('[M9-T-29] uses the smoke-m9 evidence directory and desktop/mobile screenshot names', () => {
    const localDate = new Date(2026, 11, 25, 23, 45);
    expect(formatLocalDate(localDate)).toBe('2026-12-25');
    expect(formatLocalDate(new Date(2026, 0, 2, 0, 5))).toBe('2026-01-02');
    expect(m9ArtifactDirName('2026-12-25')).toBe('m9-playtest-2026-12-25');
    expect(m9ScreenshotName('world_1aa11ed7c0de', 4, 'scenario-world-created', 'desktop'))
      .toBe('world_1aa11ed7c0de-04-scenario-world-created-desktop.png');
    expect(m9ScreenshotName('extensions-m9', 1, 'extensions-tab-initial', 'mobile'))
      .toBe('extensions-m9-01-extensions-tab-initial-mobile-390x844.png');
    expect(m9ScreenshotRelativePath('2026-12-25', 'world_1aa11ed7c0de-04-scenario-world-created-desktop.png'))
      .toBe('artifacts/m9-playtest-2026-12-25/smoke-m9/world_1aa11ed7c0de-04-scenario-world-created-desktop.png');
  });

  it('[M9-T-29] keeps the step, desktop and mobile screenshot naming invariant across generated inputs', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^world_[a-f0-9]{4,24}$/),
        fc.integer({ min: 1, max: 99 }),
        fc.stringMatching(/^[a-z][a-z0-9-]{1,24}$/),
        (worldId, step, slug) => {
          const date = '2026-12-25';
          const desktop = m9ScreenshotName(worldId, step, slug, 'desktop');
          const mobile = m9ScreenshotName(worldId, step, slug, 'mobile');
          const prefix = `${worldId}-${String(step).padStart(2, '0')}-${slug}`;
          expect(desktop).toBe(`${prefix}-desktop.png`);
          expect(mobile).toBe(`${prefix}-mobile-390x844.png`);
          expect(desktop).not.toBe(mobile);
          expect(m9ScreenshotRelativePath(date, desktop))
            .toBe(`artifacts/m9-playtest-2026-12-25/smoke-m9/${desktop}`);
          expect(m9ScreenshotRelativePath(date, mobile))
            .toBe(`artifacts/m9-playtest-2026-12-25/smoke-m9/${mobile}`);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M9-T-29] builds and validates the summary with a truthful stagedImportUsed marker', () => {
    const natural = buildM9SmokeSummary(validReport());
    expect(natural.kind).toBe('m9-browser-smoke-summary');
    expect(natural.stagedImportUsed).toBe(false);
    expect(natural.stateHash).toBe(`sha256:${'ab'.repeat(32)}`);
    expect(natural.steps.length).toBe(M9_SMOKE_REQUIRED_STEPS.length);
    expect(natural.assertions).toMatchObject({ total: 1, passed: 1, failed: 0, failures: [] });
    expect(validateM9SmokeSummary(natural)).toEqual([]);
    expect(isM9SmokePass(natural)).toBe(true);

    const staged = buildM9SmokeSummary(validReport({ stagedImportUsed: true }));
    expect(staged.stagedImportUsed).toBe(true);
    expect(validateM9SmokeSummary(staged)).toEqual([]);

    const lines = m9SummaryJsonLines(staged);
    expect(lines[0]).toBe('M9_SMOKE_SUMMARY_JSON_BEGIN');
    expect(lines.at(-1)).toBe('M9_SMOKE_SUMMARY_JSON_END');
    expect(lines.some((line) => line.includes('stagedImportUsed=true'))).toBe(true);
    const parsed = JSON.parse(lines[lines.length - 2]!) as M9SmokeSummary;
    expect(parsed.stagedImportUsed).toBe(true);
    expect(parsed.kind).toBe('m9-browser-smoke-summary');
  });

  it('[M9-T-29] serializes stagedImportUsed truthfully for generated flags', () => {
    fc.assert(
      fc.property(fc.boolean(), (stagedImportUsed) => {
        const summary = buildM9SmokeSummary(validReport({ stagedImportUsed }));
        const lines = m9SummaryJsonLines(summary);
        const parsed = JSON.parse(lines[lines.length - 2]!) as M9SmokeSummary;
        expect(parsed.stagedImportUsed).toBe(stagedImportUsed);
        expect(lines.some((line) => line === `stagedImportUsed=${String(stagedImportUsed)}`)).toBe(true);
        expect(isM9SmokePass(parsed)).toBe(true);
        expect(validateM9SmokeSummary(parsed)).toEqual([]);
      }),
      { numRuns: 20 },
    );
  });

  it('[M9-T-29] rejects summaries with failed assertions, missing screenshots, missing steps or a malformed marker', () => {
    const failed = buildM9SmokeSummary(validReport({
      assertions: [{ name: 'extensions tab ready', ok: true }, { name: 'no horizontal overflow', ok: false }],
    }));
    expect(validateM9SmokeSummary(failed).join(' | ')).toContain('failed assertion');
    expect(isM9SmokePass(failed)).toBe(false);

    const noScreenshots = buildM9SmokeSummary(validReport({ screenshots: [] }));
    expect(validateM9SmokeSummary(noScreenshots).join(' | ')).toContain('screenshot');

    const steps = requiredSteps().map((step) => ({ ...step, passed: true }));
    const desktopOnly = buildM9SmokeSummary(validReport({
      steps,
      screenshots: screenshotsFor(steps).filter((shot) => shot.endsWith('-desktop.png')),
    }));
    expect(validateM9SmokeSummary(desktopOnly).join(' | ')).toContain('mobile');

    const missingMobileCount = buildM9SmokeSummary(validReport({
      steps,
      screenshots: screenshotsFor(steps).filter((_shot, index) => index !== screenshotsFor(steps).length - 1),
    }));
    expect(validateM9SmokeSummary(missingMobileCount).join(' | ')).toContain('screenshot count');

    const m8Named = buildM9SmokeSummary(validReport({
      screenshots: [
        'artifacts/m8-playtest-2026-12-23/smoke-m8/world_1aa11ed7c0de-01-extensions-tab-initial-desktop.png',
        'artifacts/m8-playtest-2026-12-23/smoke-m8/world_1aa11ed7c0de-01-extensions-tab-initial-mobile-390x844.png',
      ],
    }));
    expect(validateM9SmokeSummary(m8Named).join(' | ')).toContain('M9 smoke evidence directory');

    const malformed = { ...buildM9SmokeSummary(validReport()), stagedImportUsed: 'no' as unknown as boolean };
    expect(validateM9SmokeSummary(malformed).join(' | ')).toContain('stagedImportUsed');

    const noSteps = buildM9SmokeSummary(validReport({ steps: [], screenshots: [] }));
    expect(validateM9SmokeSummary(noSteps).join(' | ')).toContain('step');

    const dropped = steps.filter((step) => step.name !== 'pin-disable-rejected');
    const missingStep = buildM9SmokeSummary(validReport({
      steps: dropped,
      screenshots: screenshotsFor(dropped),
    }));
    expect(validateM9SmokeSummary(missingStep).join(' | ')).toContain('pin-disable-rejected');

    const badWorld = buildM9SmokeSummary(validReport({ worldId: 'not-a-world' }));
    expect(validateM9SmokeSummary(badWorld).join(' | ')).toContain('worldId');

    const badHash = buildM9SmokeSummary(validReport({ stateHash: 'sha256:zz' }));
    expect(validateM9SmokeSummary(badHash).join(' | ')).toContain('stateHash');
  });

  it('[M9-T-29] parses CLI arguments and --help without launching a browser', () => {
    expect(parseM9SmokeArgs([])).toEqual({ help: false, port: null });
    expect(parseM9SmokeArgs(['--help'])).toEqual({ help: true, port: null });
    expect(parseM9SmokeArgs(['-h'])).toEqual({ help: true, port: null });
    expect(parseM9SmokeArgs(['--port', '4321'])).toEqual({ help: false, port: 4321 });
    expect(() => parseM9SmokeArgs(['--port', '0'])).toThrow(/port/);
    expect(() => parseM9SmokeArgs(['--port'])).toThrow(/port/);
    expect(() => parseM9SmokeArgs(['--unknown'])).toThrow(/unknown/i);
  });

  it('[M9-T-29] matches month, revision and state hash across generated identities', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.constantFrom(`sha256:${'a'.repeat(64)}`, `sha256:${'b'.repeat(64)}`, `sha256:${'c'.repeat(64)}`),
        fc.constantFrom(`sha256:${'a'.repeat(64)}`, `sha256:${'b'.repeat(64)}`, `sha256:${'c'.repeat(64)}`),
        (sourceMonth, targetMonth, sourceRevision, targetRevision, sourceHash, targetHash) => {
          const source = { month: sourceMonth, revision: sourceRevision, stateHash: sourceHash };
          const target = { month: targetMonth, revision: targetRevision, stateHash: targetHash };
          const result = checkM9StateIdentityMatch(source, target);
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

    const identity = { month: 3, revision: 3, stateHash: `sha256:${'ab'.repeat(32)}` };
    expect(checkM9StateIdentityMatch(identity, { ...identity })).toEqual({ ok: true, problems: [] });
    const drifted = checkM9StateIdentityMatch(identity, { ...identity, revision: 4 });
    expect(drifted.ok).toBe(false);
    expect(drifted.problems.join(' | ')).toContain('revision');
  });

  it('[M9-T-29] only allows preview-origin requests and local non-network URLs across generated URLs', () => {
    const origin = 'http://127.0.0.1:4173';
    expect(isAllowedM9SmokeRequest('http://127.0.0.1:4173/assets/index.js', origin)).toBe(true);
    expect(isAllowedM9SmokeRequest('http://127.0.0.1:4173/', origin)).toBe(true);
    expect(isAllowedM9SmokeRequest('http://127.0.0.1:4174/assets/index.js', origin)).toBe(false);
    expect(isAllowedM9SmokeRequest('https://example.com/collect', origin)).toBe(false);
    expect(isAllowedM9SmokeRequest('blob:http://127.0.0.1:4173/abc', origin)).toBe(true);
    expect(isAllowedM9SmokeRequest('data:application/json,{}', origin)).toBe(true);

    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9/._-]{1,30}$/u),
        fc.stringMatching(/^[a-z0-9.-]{1,20}$/u).filter((host) => host !== '127.0.0.1'),
        (path, otherHost) => {
          expect(isAllowedM9SmokeRequest(`${origin}/${path}`, origin)).toBe(true);
          expect(isAllowedM9SmokeRequest(`http://${otherHost}.example/${path}`, origin)).toBe(false);
          expect(isAllowedM9SmokeRequest(`https://${otherHost}.example/${path}`, origin)).toBe(false);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('[M9-T-29] ships an inline fallback package that validates when the C9c fixture is not merged yet', () => {
    expect(M9_FALLBACK_MOD_ID).toBe('m9-smoke-extensions');
    const draft = buildM9SmokeFallbackDraft();
    expect(draft.modId).toBe('m9-smoke-extensions');
    expect(draft.mode).toBe('total-conversion');
    expect(draft.scenario.baseRules).toBe('exclude');
    expect(draft.rules[0]!.choices[0]!.effects.length).toBeGreaterThan(0);
    const exported = exportM9EditorDraft(draft);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.fileName).toBe('m9-smoke-extensions-1.0.0.shinobi-mod.json');
    expect(exported.packageHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(exported.byteLength).toBeGreaterThan(100);
    const doc = JSON.parse(new TextDecoder().decode(exported.bytes)) as {
      format: string;
      manifest: { id: string; mode: string };
      content: { packs: { definitions: { kind: string; data: { effects?: unknown[] } }[] }[] };
    };
    expect(doc.format).toBe('shinobi-mod');
    expect(doc.manifest.id).toBe('m9-smoke-extensions');
    expect(doc.manifest.mode).toBe('total-conversion');
    const kinds = doc.content.packs[0]!.definitions.map((definition) => definition.kind).sort();
    expect(kinds).toEqual(['m9_meter', 'm9_rule', 'm9_scenario', 'm9_trait']);
  });

  it('[M9-U2] fixes the product document title without milestone or version markers', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const title = /<title>([^<]*)<\/title>/u.exec(html)?.[1] ?? '';
    expect(title).toBe(M9_PRODUCT_TITLE);
    expect(M9_PRODUCT_TITLE).toBe('忍者编年史');
    expect(title).not.toMatch(/M\d|版本|v\d/iu);
  });
});
