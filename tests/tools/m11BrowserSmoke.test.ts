import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import * as chromePath from '../../tools/chrome-path.mjs';
import {
  archiveEvidenceEqual,
  archiveEvidenceMismatches,
  buildStagedCaptiveArchive,
  decodeArchiveEscapeEvents,
  decodeArchiveEvidence,
  formatArchiveEvidence,
  type M11ArchiveEngine,
  type M11ArchiveEvidence,
} from '../../tools/m11-smoke/archive-evidence';
import * as scenarios from '../../tools/m11-smoke/scenarios';
// @ts-expect-error The M11 browser smoke CLI is a .mts module exporting pure helpers.
import * as m11Smoke from '../../tools/m11-browser-smoke.mts';

type M11ScenarioResult = ReturnType<typeof m11Smoke.buildM11Report>['scenarios'][number];
type M11ScreenshotRecord = M11ScenarioResult['screenshots'][number];

const ALL_SCENARIO_IDS = scenarios.M11_ALLOWED_SCENARIO_IDS;
const PLANNED_IDS = ALL_SCENARIO_IDS.filter((id) => scenarios.m11ScenarioById(id).driverStatus === 'planned');

const EXPECTED_SOURCES: Readonly<Record<string, readonly string[]>> = {
  B01: ['natural'], B02: ['natural'], B03: ['natural'], B04: ['natural'], B05: ['natural'],
  B06: ['natural'], B07: ['natural', 'staged'], B08: ['natural'], B09: ['sandbox', 'staged'],
  B10: ['natural', 'staged'], B11: ['natural'], B12: ['natural'], B13: ['natural', 'staged'],
  B14: ['natural'], B15: ['natural', 'staged'], B16: ['natural'], B17: ['natural'], B18: ['natural'],
  B19: ['staged'], B20: ['staged'], B21: ['natural'], B22: ['natural'], B23: ['natural'],
  B24: ['natural'], B25: ['fault-injection'], B26: ['staged'],
};

const EXPECTED_TABLET_IDS = ['B01', 'B03', 'B08', 'B12'];

function readScripts(): Record<string, string> {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  return packageJson.scripts;
}

function screenshotsFor(id: scenarios.M11ScenarioId): M11ScreenshotRecord[] {
  const records: M11ScreenshotRecord[] = [];
  for (const screen of scenarios.m11ScreensFor(id)) {
    const viewports = screen.viewports ?? scenarios.m11ViewportsForScenario(id).map((viewport) => viewport.key);
    for (const viewport of viewports) {
      const size = scenarios.M11_VIEWPORTS[viewport];
      records.push({
        state: screen.state,
        viewport,
        path: scenarios.m11ScreenshotRelativePath(id, screen.state, viewport),
        width: size.width,
        height: size.height,
      });
    }
  }
  return records;
}

function passResult(id: scenarios.M11ScenarioId): M11ScenarioResult {
  const spec = scenarios.m11ScenarioById(id);
  return {
    id,
    slug: spec.slug,
    title: spec.title,
    wave: spec.wave,
    sources: spec.sources,
    sourceNote: spec.sourceNote,
    driverStatus: spec.driverStatus,
    result: 'pass',
    error: null,
    viewports: scenarios.m11ViewportsForScenario(id).map((viewport) => `${viewport.width}x${viewport.height}`),
    assertions: [{ name: '断言通过', ok: true, detail: null }],
    steps: [{ step: '01', name: 'step', ok: true, detail: null }],
    screenshots: screenshotsFor(id),
    expectedScreens: spec.screens,
  };
}

function failResult(id: scenarios.M11ScenarioId): M11ScenarioResult {
  return {
    ...passResult(id),
    result: 'fail',
    error: 'boom',
    assertions: [{ name: '断言失败', ok: false, detail: 'boom' }],
    screenshots: [],
  };
}

const reportMeta = {
  generatedAt: '2026-12-28T00:00:00.000Z',
  browserPath: '/usr/bin/chromium',
  outDir: 'artifacts/m11/test',
};

describe('M11 browser smoke tooling (T1)', () => {
  it('registers the exact smoke:m11 script value outside npm run check', () => {
    const scripts = readScripts();
    expect(scripts['smoke:m11']).toBe('npm run build && tsx tools/m11-browser-smoke.mts');
    expect(scripts.check).not.toContain('smoke:m11');
  });

  it('registers every scenario id B01-B26 with its source, wave, driver status and screens', () => {
    expect(scenarios.M11_ALLOWED_SCENARIO_IDS).toHaveLength(26);
    expect(scenarios.M11_ALLOWED_SCENARIO_IDS).toEqual(
      Array.from({ length: 26 }, (_, index) => `B${String(index + 1).padStart(2, '0')}`),
    );
    expect(scenarios.M11_SCENARIOS.map((spec) => spec.id)).toEqual([...ALL_SCENARIO_IDS]);
    expect(new Set(scenarios.M11_SCENARIOS.map((spec) => spec.slug)).size).toBe(26);
    for (const spec of scenarios.M11_SCENARIOS) {
      expect(spec.sources.length).toBeGreaterThan(0);
      expect(spec.sources).toEqual(EXPECTED_SOURCES[spec.id]);
      for (const source of spec.sources) {
        expect(scenarios.M11_EVIDENCE_SOURCES).toContain(source);
      }
      expect(spec.wave).toBe(spec.id <= 'B09' ? 1 : 2);
      expect(spec.driverStatus, `${spec.id} must have an implemented driver in the final matrix`).toBe('implemented');
      expect(spec.screens.length, `${spec.id} must register at least one screenshot point`).toBeGreaterThan(0);
      for (const screen of spec.screens) {
        expect(screen.state).toMatch(/^[a-z][a-z0-9-]{0,47}$/u);
      }
      expect(spec.routes.length).toBeGreaterThan(0);
    }
    expect(() => scenarios.m11ScenarioById('B27')).toThrow(/unknown M11 smoke scenario/u);
  });

  it('registers exactly one handler per scenario id B01-B26 (no missing driver, no orphan handler)', () => {
    expect([...m11Smoke.M11_DRIVER_IDS].sort()).toEqual([...ALL_SCENARIO_IDS].sort());
    expect(new Set(m11Smoke.M11_DRIVER_IDS).size).toBe(m11Smoke.M11_DRIVER_IDS.length);
    expect(scenarios.m11PlannedScenarioIds()).toEqual([]);
    expect(m11Smoke.fullRunCoverageErrors(null)).toEqual([]);
  });

  it('registers the viewport matrix: 1280x900 + 390x844 for all, 768x1024 for B01/B03/B08/B12', () => {
    expect(scenarios.M11_REQUIRED_VIEWPORT_KEYS).toEqual(['desktop', 'mobile']);
    expect([...scenarios.M11_TABLET_SCENARIO_IDS]).toEqual(EXPECTED_TABLET_IDS);
    expect(scenarios.M11_VIEWPORTS.desktop).toMatchObject({ width: 1280, height: 900 });
    expect(scenarios.M11_VIEWPORTS.mobile).toMatchObject({ width: 390, height: 844 });
    expect(scenarios.M11_VIEWPORTS.tablet).toMatchObject({ width: 768, height: 1024 });
    for (const id of ALL_SCENARIO_IDS) {
      const keys = scenarios.m11ViewportsForScenario(id).map((viewport) => viewport.key);
      expect(keys).toEqual(EXPECTED_TABLET_IDS.includes(id) ? ['desktop', 'mobile', 'tablet'] : ['desktop', 'mobile']);
    }
  });

  it('names screenshots b<nn>-<state>-<width>x<height>.png and detects missing screenshot points', () => {
    expect(scenarios.m11ScreenshotName('B01', 'new-choice', 'desktop')).toBe('b01-new-choice-1280x900.png');
    expect(scenarios.m11ScreenshotName('B12', 'civic-found', 'tablet')).toBe('b12-civic-found-768x1024.png');
    expect(scenarios.m11ScreenshotRelativePath('B01', 'new-choice', 'mobile'))
      .toBe('screenshots/b01-new-choice-390x844.png');
    expect(() => scenarios.m11ScreenshotName('B01', 'Bad State', 'desktop')).toThrow(/state/u);
    expect(() => scenarios.m11ScreenshotName('B01', 'ok', 'wide' as scenarios.M11ViewportKey)).toThrow(/viewport/u);
    expect(scenarios.m11MissingScreenshotKeys('B01', [])).toEqual([
      'new-choice@desktop', 'new-choice@mobile', 'new-choice@tablet',
      'world-created@desktop', 'world-created@mobile', 'world-created@tablet',
    ]);
    const complete = screenshotsFor('B01').map((shot) => ({ state: shot.state, viewport: shot.viewport }));
    expect(scenarios.m11MissingScreenshotKeys('B01', complete)).toEqual([]);
    const missingMobile = complete.filter((shot) => !(shot.state === 'world-created' && shot.viewport === 'mobile'));
    expect(scenarios.m11MissingScreenshotKeys('B01', missingMobile)).toEqual(['world-created@mobile']);
  });

  it('fast-check: screenshot names are deterministic, unique per state/viewport and always carry the size suffix', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<scenarios.M11ScenarioId>(...ALL_SCENARIO_IDS),
        fc.stringMatching(/^[a-z][a-z0-9-]{1,24}$/),
        fc.constantFrom<scenarios.M11ViewportKey>('desktop', 'mobile', 'tablet'),
        (id, state, viewport) => {
          const size = scenarios.M11_VIEWPORTS[viewport];
          const name = scenarios.m11ScreenshotName(id, state, viewport);
          expect(name).toBe(`b${id.slice(1)}-${state}-${size.width}x${size.height}.png`);
          expect(scenarios.m11ScreenshotRelativePath(id, state, viewport)).toBe(`screenshots/${name}`);
          expect(name).not.toContain('/');
          expect(name).not.toContain('..');
        },
      ),
      { numRuns: 50 },
    );
  });

  it('parses CLI arguments: --only / --out / --headed / --help with unknown and duplicate scenarios failing', () => {
    expect(m11Smoke.parseM11SmokeArgs([])).toEqual({
      help: false,
      outDir: m11Smoke.M11_DEFAULT_OUT_DIR,
      onlyIds: null,
      headed: false,
    });
    expect(m11Smoke.parseM11SmokeArgs(['--help'])).toEqual({
      help: true,
      outDir: m11Smoke.M11_DEFAULT_OUT_DIR,
      onlyIds: null,
      headed: false,
    });
    expect(m11Smoke.parseM11SmokeArgs(['--headed']).headed).toBe(true);
    expect(m11Smoke.parseM11SmokeArgs(['--out', 'artifacts/m11/h1/q1']).outDir).toBe('artifacts/m11/h1/q1');
    expect(m11Smoke.parseM11SmokeArgs(['--only', 'B01,B02,B09']).onlyIds).toEqual(['B01', 'B02', 'B09']);
    expect(m11Smoke.parseM11SmokeArgs(['--only', 'b01 b3']).onlyIds).toEqual(['B01', 'B03']);
    expect(m11Smoke.parseM11SmokeArgs(['--only', 'B01', '--only', 'B02,B03']).onlyIds).toEqual(['B01', 'B02', 'B03']);
    expect(() => m11Smoke.parseM11SmokeArgs(['--only', 'B27'])).toThrow(/未知场景编号/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--only', 'B00'])).toThrow(/未知场景编号/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--only', 'abc'])).toThrow(/B01\.\.B26/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--only', 'B01,B01'])).toThrow(/重复场景编号/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--only', 'B02', '--only', 'B02'])).toThrow(/重复场景编号/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--only'])).toThrow(/--only/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--out'])).toThrow(/--out/u);
    expect(() => m11Smoke.parseM11SmokeArgs(['--unknown'])).toThrow(/unknown argument/u);
  });

  it('fast-check: any valid duplicate-free scenario subset parses, duplicates and unknown ids always fail', () => {
    const duplicateArb = fc.uniqueArray(fc.constantFrom<scenarios.M11ScenarioId>(...ALL_SCENARIO_IDS), {
      minLength: 1,
      maxLength: 10,
    });
    fc.assert(
      fc.property(duplicateArb, (ids) => {
        const parsed = m11Smoke.parseM11SmokeArgs(['--only', ids.join(',')]);
        expect(parsed.onlyIds).toEqual(ids);
        const repeated = [...ids, ids[0]!];
        expect(() => m11Smoke.parseM11SmokeArgs(['--only', repeated.join(',')])).toThrow(/重复场景编号/u);
      }),
      { numRuns: 60 },
    );
    const unknownArb = fc.integer({ min: 27, max: 99 }).map((value) => `B${String(value).padStart(2, '0')}`);
    fc.assert(
      fc.property(unknownArb, (unknown) => {
        expect(() => m11Smoke.parseM11SmokeArgs(['--only', unknown])).toThrow(/未知场景编号/u);
      }),
      { numRuns: 40 },
    );
  });

  it('resolves the browser from CHROME_PATH first, then tools/chrome-path.mjs candidates, else fails hard', () => {
    expect(m11Smoke.resolveBrowserPath({ CHROME_PATH: '/opt/chrome' }, (candidate) => candidate === '/opt/chrome')).toBe('/opt/chrome');
    expect(() => m11Smoke.resolveBrowserPath({ CHROME_PATH: '/opt/missing' }, () => false)).toThrow(/CHROME_PATH/u);
    expect(m11Smoke.resolveBrowserPath({ CHROME_PATH: '/opt/missing' }, () => true)).toBe('/opt/missing');
    expect(() => m11Smoke.resolveBrowserPath({ CHROME_PATH: '   ' }, () => false)).toThrow(/未找到可用的 Chromium/u);

    const candidates = chromePath.SHARED_BROWSER_CANDIDATES;
    expect(() => m11Smoke.resolveBrowserPath({}, () => false)).toThrow(/CHROME_PATH/u);
    const second = candidates[1]!;
    expect(m11Smoke.resolveBrowserPath({}, (candidate) => candidate === second)).toBe(second);
    // Blank CHROME_PATH is ignored and falls back to shared candidate discovery.
    expect(m11Smoke.resolveBrowserPath({ CHROME_PATH: '  ' }, (candidate) => candidate === candidates[0]))
      .toBe(candidates[0]);
  });

  it('fast-check: shared candidate discovery picks the first existing candidate, any explicit CHROME_PATH wins', () => {
    const candidates = chromePath.SHARED_BROWSER_CANDIDATES;
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: candidates.length, maxLength: candidates.length }),
        (presence) => {
          const exists = (candidate: string): boolean => presence[candidates.indexOf(candidate)] ?? false;
          const firstPresent = candidates.find((candidate) => exists(candidate));
          if (firstPresent === undefined) {
            expect(() => m11Smoke.resolveBrowserPath({}, exists)).toThrow(/未找到可用的 Chromium/u);
          } else {
            expect(m11Smoke.resolveBrowserPath({}, exists)).toBe(firstPresent);
            expect(m11Smoke.resolveBrowserPath(
              { CHROME_PATH: '/explicit/chrome' },
              (candidate) => candidate === '/explicit/chrome' || exists(candidate),
            )).toBe('/explicit/chrome');
          }
        },
      ),
      { numRuns: 60 },
    );
    // No hardcoded macOS browser path in the M11 tool; it must use tools/chrome-path.mjs.
    const source = readFileSync(new URL('../../tools/m11-browser-smoke.mts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\/Applications\//u);
    expect(source).toContain("from './chrome-path.mjs'");
    expect(source).toContain('findBrowser');
  });

  it('help and env hint disclose the CLI options and browser resolution order', () => {
    expect(m11Smoke.M11_SMOKE_HELP).toContain('--only');
    expect(m11Smoke.M11_SMOKE_HELP).toContain('--out');
    expect(m11Smoke.M11_SMOKE_HELP).toContain('--headed');
    expect(m11Smoke.M11_SMOKE_HELP).toContain('CHROME_PATH');
    expect(m11Smoke.M11_SMOKE_HELP).toContain('B01..B26');
    expect(m11Smoke.M11_BROWSER_ENV_HINT).toContain('CHROME_PATH');
    expect(m11Smoke.M11_BROWSER_ENV_HINT).toContain('chrome-path.mjs');
  });

  it('full runs cover every registered scenario; --only subsets are allowed and no driver is left planned', () => {
    expect(m11Smoke.fullRunCoverageErrors(null)).toEqual([]);
    expect(m11Smoke.fullRunCoverageErrors(['B01', 'B02'])).toEqual([]);
    expect(m11Smoke.fullRunCoverageErrors([...ALL_SCENARIO_IDS])).toEqual([]);
    expect(scenarios.m11PlannedScenarioIds()).toEqual([]);
    expect(PLANNED_IDS).toEqual([]);
  });

  it('fast-check: any --only subset of registered scenarios parses and has no full-run coverage error', () => {
    const subsetArb = fc.uniqueArray(fc.constantFrom<scenarios.M11ScenarioId>(...ALL_SCENARIO_IDS), {
      minLength: 1,
      maxLength: ALL_SCENARIO_IDS.length,
    });
    fc.assert(
      fc.property(subsetArb, (subset) => {
        expect(m11Smoke.fullRunCoverageErrors(subset)).toEqual([]);
        expect(m11Smoke.parseM11SmokeArgs(['--only', subset.join(',')]).onlyIds).toEqual(subset);
      }),
      { numRuns: 50 },
    );
    expect(m11Smoke.fullRunCoverageErrors(null)).toEqual([]);
  });

  it('a scenario marked planned still fails explicitly instead of passing or skipping', () => {
    const synthetic = {
      ...scenarios.m11ScenarioById('B10'),
      driverStatus: 'planned' as const,
      screens: [],
    };
    const result = m11Smoke.buildPlannedScenarioResult(synthetic);
    expect(result.id).toBe('B10');
    expect(result.driverStatus).toBe('planned');
    expect(result.result).toBe('fail');
    expect(result.error).toMatch(/T2|不静默跳过|未实现/u);
    expect(result.assertions.length).toBeGreaterThan(0);
    expect(result.assertions.every((assertion) => !assertion.ok)).toBe(true);
    expect(result.screenshots).toEqual([]);
  });

  it('builds report.json facts, summary line, exit code and manifest.md', () => {
    const pass = passResult('B01');
    const fail = failResult('B06');
    const report = m11Smoke.buildM11Report([pass, fail], reportMeta, ['B01', 'B06']);
    expect(report.kind).toBe('m11-browser-smoke-report');
    expect(report.milestone).toBe('m11');
    expect(report.summary).toMatchObject({ total: 2, passed: 1, failed: 1 });
    expect(report.summary.failures.map((item) => item.id)).toEqual(['B06']);
    expect(report.ledger).toMatchObject({
      intentActions: 30,
      ordinaryIntents: 27,
      developerIntents: 3,
      manageOps: 12,
    });
    expect(m11Smoke.m11SummaryLine(report)).toBe('smoke:m11 PASS 1 FAIL 1');
    expect(m11Smoke.m11ReportExitCode(report)).toBe(1);

    const allPass = m11Smoke.buildM11Report([passResult('B01')], reportMeta, ['B01']);
    expect(m11Smoke.m11SummaryLine(allPass)).toBe('smoke:m11 PASS 1 FAIL 0');
    expect(m11Smoke.m11ReportExitCode(allPass)).toBe(0);

    const manifest = m11Smoke.renderM11ManifestMarkdown(report);
    expect(manifest).toContain('# M11 smoke');
    expect(manifest).toContain('| B01 |');
    expect(manifest).toContain('| B06 |');
    expect(manifest).toContain('smoke:m11 PASS 1 FAIL 1');
    expect(manifest).toContain(passMetaBrowser(report));
  });

  it('validates reports: failed assertions, missing screenshots, duplicate ids and planned passes are rejected', () => {
    const pass = passResult('B01');
    const valid = m11Smoke.buildM11Report([pass], reportMeta, ['B01']);
    expect(m11Smoke.validateM11Report(valid)).toEqual([]);

    const noScreenshots = { ...pass, screenshots: [] };
    expect(m11Smoke.validateM11Report(m11Smoke.buildM11Report([noScreenshots], reportMeta, ['B01'])).join(' | '))
      .toContain('screenshot');

    const passWithFailedAssertion = {
      ...pass,
      assertions: [{ name: 'x', ok: false, detail: 'nope' }],
    };
    expect(m11Smoke.validateM11Report(m11Smoke.buildM11Report([passWithFailedAssertion], reportMeta, ['B01'])).join(' | '))
      .toContain('failed assertion');

    const failWithoutAssertion = { ...pass, result: 'fail' as const, error: 'boom' };
    expect(m11Smoke.validateM11Report(m11Smoke.buildM11Report([failWithoutAssertion], reportMeta, ['B01'])).join(' | '))
      .toContain('failed assertion');

    const duplicate = m11Smoke.buildM11Report([pass, pass], reportMeta, ['B01', 'B01']);
    expect(m11Smoke.validateM11Report(duplicate).join(' | ')).toContain('duplicate');

    const missingSelected = m11Smoke.buildM11Report([pass], reportMeta, ['B01', 'B02']);
    expect(m11Smoke.validateM11Report(missingSelected).join(' | ')).toContain('selected');

    const plannedPass = {
      ...pass,
      id: 'B10' as const,
      slug: 'teaching-escape-release',
      title: '传授',
      wave: 2 as const,
      driverStatus: 'implemented' as const,
      screenshots: screenshotsFor('B10'),
      expectedScreens: scenarios.m11ScreensFor('B10'),
    };
    expect(m11Smoke.validateM11Report(m11Smoke.buildM11Report([plannedPass], reportMeta, ['B10']))).toEqual([]);

    const failedAssertion = { ...pass, result: 'fail' as const, error: 'boom', assertions: [{ name: 'x', ok: false, detail: 'boom' }] };
    expect(m11Smoke.validateM11Report(m11Smoke.buildM11Report([failedAssertion], reportMeta, ['B01'])).join(' | ')).toBe('');
  });

  it('fixes the product document title without milestone or version markers', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const title = /<title>([^<]*)<\/title>/u.exec(html)?.[1] ?? '';
    expect(m11Smoke.M11_PRODUCT_TITLE).toBe('忍者编年史');
    expect(title).toBe(m11Smoke.M11_PRODUCT_TITLE);
    expect(title).not.toMatch(/M\d|版本|v\d/iu);
  });
});

function passMetaBrowser(report: ReturnType<typeof m11Smoke.buildM11Report>): string {
  return report.browserPath;
}

function nativeArchive(
  engine: M11ArchiveEngine,
  evidence: M11ArchiveEvidence,
  historyEvents: readonly unknown[] = Array.from({ length: evidence.eventCount }, (_, index) => ({ type: 'noop', index })),
): Record<string, unknown> {
  return {
    format: 'shinobi-chronicles-save',
    formatVersion: engine === 'm6' ? 1 : 2,
    engineVersion: evidence.engineVersion,
    checksum: evidence.stateHash,
    state: { schemaVersion: evidence.schemaVersion },
    objectiveHistory: {
      checksum: evidence.historyChecksum,
      headSequence: evidence.headSequence,
      events: historyEvents,
    },
  };
}

function uiSaveEnvelope(
  engine: M11ArchiveEngine,
  evidence: M11ArchiveEvidence,
  options: { readonly gzip?: boolean; readonly historyEvents?: readonly unknown[] } = {},
): string {
  const native = nativeArchive(engine, evidence, options.historyEvents);
  const text = JSON.stringify(native);
  const payload = engine === 'm9' && options.gzip === true
    ? gzipSync(Buffer.from(text, 'utf8'))
    : Buffer.from(text, 'utf8');
  return JSON.stringify({
    format: 'shinobi-ui-save',
    formatVersion: 1,
    engine,
    label: '测试存档',
    sourceBranchLabel: '主线',
    payloadEncoding: 'base64',
    payload: payload.toString('base64'),
  });
}

const evidenceArb = fc.record({
  engine: fc.constantFrom<M11ArchiveEngine>('m6', 'm9'),
  engineVersion: fc.stringMatching(/^[0-9]+\.[0-9]+\.[0-9]+$/),
  schemaVersion: fc.integer({ min: 1, max: 99 }),
  stateHash: fc.stringMatching(/^sha256:[0-9a-f]{8,64}$/),
  historyChecksum: fc.stringMatching(/^sha256:[0-9a-f]{8,64}$/),
  eventCount: fc.integer({ min: 0, max: 40 }),
  headSequence: fc.integer({ min: 0, max: 100000 }),
});

describe('M11 archive integrity evidence (D64)', () => {
  it('fast-check: decoding a shinobi-ui-save export returns the exact native integrity fields', () => {
    fc.assert(
      fc.property(evidenceArb, fc.boolean(), (evidence, gzip) => {
        const envelope = uiSaveEnvelope(evidence.engine, evidence, { gzip });
        expect(decodeArchiveEvidence(envelope)).toEqual(evidence);
        expect(formatArchiveEvidence(evidence)).toContain(`events=${evidence.eventCount}`);
      }),
      { numRuns: 60 },
    );
    // M9 exports are gzip by default in Chromium; M6 exports are plain UTF-8 JSON.
    const evidence: M11ArchiveEvidence = {
      engine: 'm9',
      engineVersion: '0.11.0',
      schemaVersion: 11,
      stateHash: `sha256:${'a'.repeat(64)}`,
      historyChecksum: `sha256:${'b'.repeat(64)}`,
      eventCount: 12,
      headSequence: 12,
    };
    expect(decodeArchiveEvidence(uiSaveEnvelope('m9', evidence, { gzip: true }))).toEqual(evidence);
    const m6Evidence: M11ArchiveEvidence = { ...evidence, engine: 'm6' };
    expect(decodeArchiveEvidence(uiSaveEnvelope('m6', m6Evidence))).toEqual(m6Evidence);
  });

  it('fast-check: malformed envelopes, wrong formats and injected garbage are rejected fail-closed', () => {
    const base = JSON.parse(uiSaveEnvelope('m6', {
      engine: 'm6',
      engineVersion: '0.8.0',
      schemaVersion: 8,
      stateHash: `sha256:${'c'.repeat(64)}`,
      historyChecksum: `sha256:${'d'.repeat(64)}`,
      eventCount: 1,
      headSequence: 1,
    })) as Record<string, unknown>;
    fc.assert(
      fc.property(
        fc.constantFrom('format', 'formatVersion', 'engine', 'payloadEncoding', 'payload', 'checksum', 'extra'),
        fc.constantFrom('shinobi-chronicles-save', 2, 'm5', 'hex', '!!!', 'not-json', 'sha256:', 'x'),
        (field, value) => {
          const mutated = { ...base, [field]: value };
          expect(() => decodeArchiveEvidence(JSON.stringify(mutated))).toThrow(/archive evidence/u);
        },
      ),
      { numRuns: 60 },
    );
    expect(() => decodeArchiveEvidence('not json')).toThrow(/archive evidence/u);
    expect(() => decodeArchiveEvidence('')).toThrow(/archive evidence/u);
    expect(() => decodeArchiveEvidence('[]')).toThrow(/archive evidence/u);
    // Missing native integrity fields also reject instead of returning placeholders.
    const missing = uiSaveEnvelope('m6', {
      engine: 'm6',
      engineVersion: '0.8.0',
      schemaVersion: 8,
      stateHash: '',
      historyChecksum: '',
      eventCount: 0,
      headSequence: 0,
    });
    expect(() => decodeArchiveEvidence(missing)).toThrow(/archive evidence/u);
  });

  it('fast-check: evidence comparison is reflexive and detects any single-field mismatch', () => {
    fc.assert(
      fc.property(evidenceArb, (evidence) => {
        expect(archiveEvidenceMismatches(evidence, evidence)).toEqual([]);
        expect(archiveEvidenceEqual(evidence, { ...evidence, engineVersion: `${evidence.engineVersion}-x` })).toBe(false);
        expect(archiveEvidenceMismatches(evidence, { ...evidence, eventCount: evidence.eventCount + 1 }))
          .toEqual([`eventCount: ${evidence.eventCount} != ${evidence.eventCount + 1}`]);
      }),
      { numRuns: 50 },
    );
  });

  it('decodes native escape events with their engine chanceBP for the escape-rate consistency check', () => {
    const evidence: M11ArchiveEvidence = {
      engine: 'm6',
      engineVersion: '0.8.0',
      schemaVersion: 8,
      stateHash: `sha256:${'e'.repeat(64)}`,
      historyChecksum: `sha256:${'f'.repeat(64)}`,
      eventCount: 2,
      headSequence: 2,
    };
    const events = [
      { type: 'advance_m6_month', payload: {} },
      { type: 'captive_escape_failed', payload: { captiveCharacterId: 'c1', captorCharacterId: 'c2', attemptKind: 'player', chanceBP: 6250, rollBP: 7000, attemptMonthIndex: 2 } },
      { type: 'captive_escape_succeeded', payload: { captiveCharacterId: 'c1', captorCharacterId: 'c2', attemptKind: 'player', chanceBP: 6250, rollBP: 1200, attemptMonthIndex: 3 } },
    ];
    const decoded = decodeArchiveEscapeEvents(uiSaveEnvelope('m6', evidence, { historyEvents: events }));
    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toMatchObject({ type: 'captive_escape_failed', chanceBP: 6250, rollBP: 7000 });
    expect(decoded[1]).toMatchObject({ type: 'captive_escape_succeeded', chanceBP: 6250, rollBP: 1200 });
  });

  it('staged captive archive appends a native capture event, rewrites counters and checksums, and rejects month 0 sources', () => {
    const evidence: M11ArchiveEvidence = {
      engine: 'm6',
      engineVersion: '0.8.0',
      schemaVersion: 8,
      stateHash: `sha256:${'1'.repeat(64)}`,
      historyChecksum: `sha256:${'2'.repeat(64)}`,
      eventCount: 2,
      headSequence: 2,
    };
    const historyEvents = [
      { eventFormatVersion: 6, id: 'evt_000001', monthIndex: 0, sequence: 1, type: 'noop', payload: {} },
      { eventFormatVersion: 6, id: 'evt_000002', monthIndex: 1, sequence: 2, type: 'noop', payload: {} },
    ];
    const native = {
      format: 'shinobi-chronicles-save',
      formatVersion: 1,
      engineVersion: '0.8.0',
      checksum: evidence.stateHash,
      state: {
        schemaVersion: 8,
        revision: 1,
        eventSequence: 2,
        events: [...historyEvents],
        currentMonthEventCount: 1,
        currentMonthBirthCount: 0,
        currentMonthCommandExecutionIds: ['cmd_advance'],
        currentMonthCombatEncounterCount: 0,
        politics: { controlledCharacterId: 'character_hero' },
        clock: { monthIndex: 1 },
        characters: [
          { characterId: 'character_hero', status: 'living', locationId: 'location_a', attributes: { agility: 4000 } },
          { characterId: 'character_rival', status: 'living', locationId: 'location_b', attributes: { agility: 1000 } },
        ],
        healthByCharacterId: {
          character_hero: { characterId: 'character_hero', captivity: null, lastEscapeAttemptMonthIndex: null, lastCaptivityExitMonthIndex: null },
          character_rival: { characterId: 'character_rival', captivity: null, lastEscapeAttemptMonthIndex: null, lastCaptivityExitMonthIndex: null },
        },
      },
      objectiveHistory: {
        formatVersion: 5,
        worldId: 'world_test',
        archiveFloorSequence: 1,
        headSequence: 2,
        events: historyEvents,
        checksum: evidence.historyChecksum,
      },
    };
    const envelopeOf = (nativeValue: Record<string, unknown>): string => JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm6',
      label: 'before',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: Buffer.from(JSON.stringify(nativeValue), 'utf8').toString('base64'),
    });
    const staged = buildStagedCaptiveArchive(envelopeOf(native), 'B10 staged 俘虏样本');
    expect(staged.controlledCharacterId).toBe('character_hero');
    expect(staged.captorCharacterId).toBe('character_rival');
    // 5000 + floor((4000 - 1000) / 2) - 1000 = 5500
    expect(staged.predictedChanceBP).toBe(5500);
    const decoded = decodeArchiveEvidence(staged.text);
    expect(decoded.engine).toBe('m6');
    expect(decoded.stateHash).not.toBe(evidence.stateHash);
    expect(decoded.stateHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(decoded.historyChecksum).not.toBe(evidence.historyChecksum);
    expect(decoded.historyChecksum).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(decoded.headSequence).toBe(4);
    const stagedNative = JSON.parse(Buffer.from(
      JSON.parse(staged.text).payload as string, 'base64',
    ).toString('utf8')) as Record<string, unknown>;
    const stagedState = stagedNative.state as Record<string, unknown>;
    const stagedHistory = stagedNative.objectiveHistory as Record<string, unknown>;
    const stagedEvents = stagedHistory.events as Record<string, unknown>[];
    expect(stagedEvents).toHaveLength(4);
    expect(stagedEvents[2]).toMatchObject({
      eventFormatVersion: 6,
      sequence: 3,
      monthIndex: 1,
      type: 'combat_encounter_started',
      budgetClass: 'combat',
    });
    expect(stagedEvents[3]).toMatchObject({
      eventFormatVersion: 6,
      sequence: 4,
      monthIndex: 1,
      type: 'combat_capture_created',
      budgetClass: 'combat',
      payload: {
        captorCharacterId: 'character_rival',
        captiveCharacterId: 'character_hero',
        capturedMonthIndex: 1,
      },
    });
    expect((stagedState.events as unknown[]).length).toBe(4);
    expect(stagedState.currentMonthEventCount).toBe(3);
    expect(stagedState.currentMonthCombatEncounterCount).toBe(1);
    expect((stagedState.currentMonthCommandExecutionIds as string[]).length).toBe(2);
    const stagedHealth = (stagedState.healthByCharacterId as Record<string, { captivity: unknown }>).character_hero!;
    expect(stagedHealth.captivity).toEqual({ captorCharacterId: 'character_rival', capturedMonthIndex: 1 });
    // Month 0 exports cannot carry a combat command, so staging must refuse them.
    const monthZero = JSON.parse(JSON.stringify(native)) as Record<string, unknown>;
    const monthZeroState = monthZero.state as Record<string, unknown>;
    monthZeroState.clock = { monthIndex: 0 };
    expect(() => buildStagedCaptiveArchive(envelopeOf(monthZero), 'B10 staged 俘虏样本')).toThrow(/month >= 1/u);
    // A source month that already ran combat must also be refused.
    const combatMonth = JSON.parse(JSON.stringify(native)) as Record<string, unknown>;
    (combatMonth.state as Record<string, unknown>).currentMonthCombatEncounterCount = 1;
    expect(() => buildStagedCaptiveArchive(envelopeOf(combatMonth), 'B10 staged 俘虏样本')).toThrow(/without a combat encounter/u);
  });

  it('covers all fourteen M10 QA §4 closing rows with traceable M10-<id> assertions in the smoke drivers', () => {
    expect([...m11Smoke.M11_M10_CLOSING_ROW_IDS]).toEqual([
      '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14',
    ]);
    const source = readFileSync(new URL('../../tools/m11-browser-smoke.mts', import.meta.url), 'utf8');
    for (const id of m11Smoke.M11_M10_CLOSING_ROW_IDS) {
      expect(source, `M10-${id} assertion must be present in the smoke drivers`).toContain(`M10-${id}`);
      expect(scenarios.M11_ALLOWED_SCENARIO_IDS.length).toBe(26);
    }
  });
});

/* ------------------------------------------------------------------------- */
/* M11-B10-FIX: B10 natural release wait (same-snapshot predicate + bounded poll) */
/* ------------------------------------------------------------------------- */

interface B10ReleaseSnapshotFixture {
  readonly dialogOpen: boolean;
  readonly ariaBusy: boolean;
  readonly pleaseWait: boolean;
  readonly combatRefreshing: boolean;
  readonly captivesPresent: boolean;
  readonly releaseEventVisible: boolean;
  readonly mainText: string;
  readonly releaseControlCount: number;
}

// Fixture strings mirror the 700ms worker-delay probe (b10-diag.json run-delay700-1/2):
// atWaitIdleReturn already showed the notification + result card while 「正在刷新交锋信息…」
// and the old release control were still present; settled had neither.
const B10_DELAY700_REFRESHING_MAIN =
  '交锋与小队 已创建世界「M11 冒烟世界」。 已推进 1 个月（当前第 1 月）。 已推进 1 个月（当前第 2 月）。 '
  + '已完成：发起交锋（当前第 2 月）。 已完成：释放俘虏（当前第 2 月）。 正在刷新交锋信息… 交锋概览 月份 第 2 月 '
  + '受控角色 第1席位持有者 状态 受控角色状态：体力 1000 · 能量 950 · 伤势 0 场地 当地有可用竞技场。';
const B10_DELAY700_TERMINAL_MAIN =
  '交锋与小队 已创建世界「M11 冒烟世界」。 已推进 1 个月（当前第 1 月）。 已推进 1 个月（当前第 2 月）。 '
  + '已完成：发起交锋（当前第 2 月）。 已完成：释放俘虏（当前第 2 月）。 交锋概览 月份 第 2 月 '
  + '受控角色 第1席位持有者 状态 受控角色状态：体力 1000 · 能量 950 · 伤势 0 场地 当地有可用竞技场。 '
  + '释放俘虏结果 已执行释放俘虏（共 1 条事件）。 俘虏释放：#399 · 第 2 月 · 俘虏释放';

const B10_TERMINAL_SNAPSHOT: B10ReleaseSnapshotFixture = {
  dialogOpen: false,
  ariaBusy: false,
  pleaseWait: false,
  combatRefreshing: false,
  captivesPresent: true,
  releaseEventVisible: true,
  mainText: B10_DELAY700_TERMINAL_MAIN,
  releaseControlCount: 0,
};

function b10FakeClock(): { readonly now: () => number; readonly sleep: (ms: number) => Promise<void> } {
  let current = 0;
  return {
    now: () => current,
    sleep: (ms: number) => {
      current += ms;
      return Promise.resolve();
    },
  };
}

type B10ConditionKey =
  | 'dialogOpen'
  | 'ariaBusy'
  | 'pleaseWait'
  | 'combatRefreshing'
  | 'captivesPresent'
  | 'releaseEventVisible'
  | 'mainTextRelease'
  | 'releaseControlCount';

const B10_CONDITION_KEYS: readonly B10ConditionKey[] = [
  'dialogOpen', 'ariaBusy', 'pleaseWait', 'combatRefreshing',
  'captivesPresent', 'releaseEventVisible', 'mainTextRelease', 'releaseControlCount',
];

function b10SnapshotFromReadySet(
  ready: ReadonlySet<B10ConditionKey>,
  brokenControlCount: number,
  month: number,
  name: string,
): B10ReleaseSnapshotFixture {
  const readyMain = `已完成：释放俘虏（当前第 ${month} 月）。 交锋概览 月份 第 ${month} 月 受控角色 ${name} 释放俘虏结果 俘虏释放：#${month} · 第 ${month} 月 · 俘虏释放`;
  const staleMain = `已完成：发起交锋（当前第 ${month} 月）。 交锋概览 月份 第 ${month} 月 受控角色 ${name} 发起交锋结果`;
  return {
    dialogOpen: !ready.has('dialogOpen'),
    ariaBusy: !ready.has('ariaBusy'),
    pleaseWait: !ready.has('pleaseWait'),
    combatRefreshing: !ready.has('combatRefreshing'),
    captivesPresent: ready.has('captivesPresent'),
    releaseEventVisible: ready.has('releaseEventVisible'),
    mainText: ready.has('mainTextRelease') ? readyMain : staleMain,
    releaseControlCount: ready.has('releaseControlCount') ? 0 : brokenControlCount,
  };
}

describe('M11 B10 natural release wait (same-snapshot predicate + bounded polling)', () => {
  it('accepts only the complete terminal snapshot and rejects every single-condition break (incl. 700ms-delay intermediates)', () => {
    expect(m11Smoke.b10ReleaseSettled(B10_TERMINAL_SNAPSHOT)).toBe(true);
    // 700ms delay (b10-diag run-delay700-1/2 atWaitIdleReturn): dialog closed, aria-busy 0 and
    // 请稍候 0, result card + notification already visible, but refreshing prompt + old control.
    expect(m11Smoke.b10ReleaseSettled({
      ...B10_TERMINAL_SNAPSHOT,
      combatRefreshing: true,
      releaseControlCount: 1,
      mainText: B10_DELAY700_REFRESHING_MAIN,
    })).toBe(false);
    // First b10-diag sample right after confirm: dialog open, aria-busy, 请稍候, no result event.
    expect(m11Smoke.b10ReleaseSettled({
      ...B10_TERMINAL_SNAPSHOT,
      dialogOpen: true,
      ariaBusy: true,
      pleaseWait: true,
      combatRefreshing: false,
      releaseEventVisible: false,
      mainText: '交锋与小队 正在执行行动，完成后再操作。',
      releaseControlCount: 1,
    })).toBe(false);

    const breaks: readonly (readonly [string, B10ReleaseSnapshotFixture])[] = [
      ['弹窗未关', { ...B10_TERMINAL_SNAPSHOT, dialogOpen: true }],
      ['aria busy', { ...B10_TERMINAL_SNAPSHOT, ariaBusy: true }],
      ['请稍候', { ...B10_TERMINAL_SNAPSHOT, pleaseWait: true }],
      ['交锋刷新', { ...B10_TERMINAL_SNAPSHOT, combatRefreshing: true }],
      ['俘虏区缺失', { ...B10_TERMINAL_SNAPSHOT, captivesPresent: false }],
      ['正数控件 1', { ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 1 }],
      ['正数控件 3', { ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 3 }],
      ['仅通知（结果事件未到）', { ...B10_TERMINAL_SNAPSHOT, releaseEventVisible: false }],
      ['旧结果（结果卡没有俘虏释放事件）', {
        ...B10_TERMINAL_SNAPSHOT,
        releaseEventVisible: false,
        mainText: '已完成：释放俘虏（当前第 2 月）。 发起交锋结果 已执行发起交锋（共 1 条事件）。 交锋概览 月份 第 2 月 受控角',
      }],
      ['缺释放事件（列表已换代但事件未到）', {
        ...B10_TERMINAL_SNAPSHOT,
        releaseEventVisible: false,
        releaseControlCount: 0,
      }],
      ['main 文本不含释放', { ...B10_TERMINAL_SNAPSHOT, mainText: '交锋概览 月份 第 2 月 受控角 发起交锋结果' }],
      ['结果先到（旧控件未退）', { ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 1 }],
      ['列表先到（释放事件未到）', { ...B10_TERMINAL_SNAPSHOT, releaseEventVisible: false }],
    ];
    for (const [label, snapshot] of breaks) {
      expect(m11Smoke.b10ReleaseSettled(snapshot), label).toBe(false);
    }
  });

  it('bounded polling waits through result-first and list-first states, passes immediately on the terminal state, and fails at the deadline', async () => {
    const sequence: readonly B10ReleaseSnapshotFixture[] = [
      {
        ...B10_TERMINAL_SNAPSHOT,
        dialogOpen: true,
        ariaBusy: true,
        pleaseWait: true,
        releaseEventVisible: false,
        mainText: '交锋与小队 正在执行行动，完成后再操作。',
        releaseControlCount: 1,
      },
      // 结果先到: notification + release event visible, refreshing prompt and old control remain.
      { ...B10_TERMINAL_SNAPSHOT, combatRefreshing: true, releaseControlCount: 1, mainText: B10_DELAY700_REFRESHING_MAIN },
      // 列表先到: captives list cleared and control gone, but the release event is still missing.
      { ...B10_TERMINAL_SNAPSHOT, releaseEventVisible: false },
      B10_TERMINAL_SNAPSHOT,
    ];
    let reads = 0;
    const clock = b10FakeClock();
    const waited = await m11Smoke.waitForB10ReleaseSettled(
      () => Promise.resolve(sequence[Math.min(reads++, sequence.length - 1)]!),
      { timeoutMs: 10_000, intervalMs: 100, now: clock.now, sleep: clock.sleep },
    );
    expect(waited.settled).toBe(true);
    expect(waited.polls).toBe(4);
    expect(waited.readError).toBeNull();
    expect(waited.snapshot).toEqual(B10_TERMINAL_SNAPSHOT);

    // Complete terminal state passes immediately without ever having observed a refreshing state.
    const immediateClock = b10FakeClock();
    let immediateReads = 0;
    const immediate = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        immediateReads += 1;
        return Promise.resolve(B10_TERMINAL_SNAPSHOT);
      },
      { timeoutMs: 10_000, intervalMs: 100, now: immediateClock.now, sleep: immediateClock.sleep },
    );
    expect(immediate.settled).toBe(true);
    expect(immediate.polls).toBe(1);
    expect(immediateReads).toBe(1);
    expect(immediate.elapsedMs).toBe(0);

    // Never ready: bounded by the single deadline and reported as not settled.
    const stuck: readonly B10ReleaseSnapshotFixture[] = [
      { ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 1 },
      { ...B10_TERMINAL_SNAPSHOT, releaseEventVisible: false },
      { ...B10_TERMINAL_SNAPSHOT, combatRefreshing: true, releaseControlCount: 1 },
    ];
    let stuckReads = 0;
    const stuckReadStarts: number[] = [];
    const stuckClock = b10FakeClock();
    const timedOut = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        stuckReadStarts.push(stuckClock.now());
        return Promise.resolve(stuck[stuckReads++ % stuck.length]!);
      },
      { timeoutMs: 300, intervalMs: 100, now: stuckClock.now, sleep: stuckClock.sleep },
    );
    expect(timedOut.settled).toBe(false);
    expect(timedOut.readError).toBeNull();
    expect(timedOut.elapsedMs).toBe(300);
    expect(timedOut.polls).toBe(3);
    expect(timedOut.snapshot).not.toBeNull();
    // A read is only started before the deadline: t=0/100/200, never at t=300.
    expect(stuckReads).toBe(3);
    expect(stuckReadStarts).toEqual([0, 100, 200]);
    expect(stuckReadStarts.every((start) => start < 300)).toBe(true);
  });

  it('read failures are never treated as zero controls or success and surface the last read error', async () => {
    const clock = b10FakeClock();
    const neverReadStarts: number[] = [];
    const never = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        neverReadStarts.push(clock.now());
        return Promise.reject(new Error('evaluate failed: page closed'));
      },
      { timeoutMs: 300, intervalMs: 100, now: clock.now, sleep: clock.sleep },
    );
    expect(never.settled).toBe(false);
    expect(never.snapshot).toBeNull();
    expect(never.readError).toContain('evaluate failed');
    expect(never.polls).toBe(3);
    expect(never.elapsedMs).toBe(300);
    expect(neverReadStarts).toEqual([0, 100, 200]);

    // A stale not-ready snapshot followed by read errors must not settle or become a zero count.
    let attempt = 0;
    const mixedReadStarts: number[] = [];
    const mixedClock = b10FakeClock();
    const mixed = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        mixedReadStarts.push(mixedClock.now());
        attempt += 1;
        if (attempt === 1) return Promise.resolve({ ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 1 });
        return Promise.reject(new Error('evaluate failed: frame detached'));
      },
      { timeoutMs: 300, intervalMs: 100, now: mixedClock.now, sleep: mixedClock.sleep },
    );
    expect(mixed.settled).toBe(false);
    expect(mixed.snapshot?.releaseControlCount).toBe(1);
    expect(mixed.readError).toContain('frame detached');
    expect(mixed.polls).toBe(3);
    expect(mixed.elapsedMs).toBe(300);
    expect(mixedReadStarts).toEqual([0, 100, 200]);
  });

  it('fast-check: readiness is exactly the AND of the eight same-snapshot conditions regardless of month, event number or name', () => {
    fc.assert(
      fc.property(
        fc.record({
          dialogOpen: fc.boolean(),
          ariaBusy: fc.boolean(),
          pleaseWait: fc.boolean(),
          combatRefreshing: fc.boolean(),
          captivesPresent: fc.boolean(),
          releaseEventVisible: fc.boolean(),
          mainHasRelease: fc.boolean(),
          releaseControlCount: fc.integer({ min: 0, max: 12 }),
          month: fc.integer({ min: 1, max: 1200 }),
          eventNo: fc.integer({ min: 1, max: 999999 }),
          name: fc.constantFrom('凌风', '第1席位持有者', '甲', '乙', '丙'),
        }),
        (generated) => {
          const snapshot: B10ReleaseSnapshotFixture = {
            dialogOpen: generated.dialogOpen,
            ariaBusy: generated.ariaBusy,
            pleaseWait: generated.pleaseWait,
            combatRefreshing: generated.combatRefreshing,
            captivesPresent: generated.captivesPresent,
            releaseEventVisible: generated.releaseEventVisible,
            mainText: generated.mainHasRelease
              ? `已完成：释放俘虏（当前第 ${generated.month} 月）。 交锋概览 月份 第 ${generated.month} 月 受控角色 ${generated.name} 释放俘虏结果 俘虏释放：#${generated.eventNo} · 第 ${generated.month} 月 · 俘虏释放`
              : `已完成：发起交锋（当前第 ${generated.month} 月）。 交锋概览 月份 第 ${generated.month} 月 受控角色 ${generated.name} 发起交锋结果`,
            releaseControlCount: generated.releaseControlCount,
          };
          const expected = !snapshot.dialogOpen
            && !snapshot.ariaBusy
            && !snapshot.pleaseWait
            && !snapshot.combatRefreshing
            && snapshot.captivesPresent
            && snapshot.releaseEventVisible
            && generated.mainHasRelease
            && snapshot.releaseControlCount === 0;
          expect(m11Smoke.b10ReleaseSettled(snapshot)).toBe(expected);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('fast-check: no not-ready prefix settles early; any completion order settles only on the full conjunction and a stuck condition times out', async () => {
    const orderArb = fc.uniqueArray(fc.constantFrom<B10ConditionKey>(...B10_CONDITION_KEYS), {
      minLength: B10_CONDITION_KEYS.length,
      maxLength: B10_CONDITION_KEYS.length,
    });
    await fc.assert(
      fc.asyncProperty(
        orderArb,
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 1200 }),
        fc.constantFrom('凌风', '第1席位持有者', '甲', '乙'),
        fc.integer({ min: 0, max: B10_CONDITION_KEYS.length - 1 }),
        async (order, brokenControlCount, month, name, stuckIndex) => {
          const timeline = order.map((_, index) =>
            b10SnapshotFromReadySet(new Set(order.slice(0, index + 1)), brokenControlCount, month, name));
          for (let index = 0; index < timeline.length - 1; index += 1) {
            expect(m11Smoke.b10ReleaseSettled(timeline[index]!), `prefix ${index}/${timeline.length}`).toBe(false);
          }
          expect(m11Smoke.b10ReleaseSettled(timeline[timeline.length - 1]!)).toBe(true);

          let reads = 0;
          const clock = b10FakeClock();
          const waited = await m11Smoke.waitForB10ReleaseSettled(
            () => Promise.resolve(timeline[Math.min(reads++, timeline.length - 1)]!),
            { timeoutMs: 10_000, intervalMs: 10, now: clock.now, sleep: clock.sleep },
          );
          expect(waited.settled).toBe(true);
          expect(waited.polls).toBe(timeline.length);
          expect(waited.snapshot).toEqual(timeline[timeline.length - 1]);

          const stuckReady = new Set(order.filter((_, index) => index !== stuckIndex));
          const stuck = b10SnapshotFromReadySet(stuckReady, brokenControlCount, month, name);
          expect(m11Smoke.b10ReleaseSettled(stuck)).toBe(false);
          const stuckClock = b10FakeClock();
          const timedOut = await m11Smoke.waitForB10ReleaseSettled(
            () => Promise.resolve(stuck),
            { timeoutMs: 50, intervalMs: 10, now: stuckClock.now, sleep: stuckClock.sleep },
          );
          expect(timedOut.settled).toBe(false);
          expect(timedOut.elapsedMs).toBe(50);
        },
      ),
      { numRuns: 100 },
    );
  });
});

/* ------------------------------------------------------------------------- */
/* M11-B10-FIX2: one hard 60s deadline shared by reads and waits              */
/* ------------------------------------------------------------------------- */

const B10_GUARD_MARKER = 'b10-guard-timeout';

interface B10WaitResult {
  readonly settled: boolean;
  readonly snapshot: B10ReleaseSnapshotFixture | null;
  readonly readError: string | null;
  readonly polls: number;
  readonly elapsedMs: number;
}

async function b10WithGuard<T>(promise: Promise<T>, guardMs: number): Promise<T | typeof B10_GUARD_MARKER> {
  let guard: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<typeof B10_GUARD_MARKER>((resolve) => {
        guard = setTimeout(() => resolve(B10_GUARD_MARKER), guardMs);
      }),
    ]);
  } finally {
    if (guard !== undefined) clearTimeout(guard);
  }
}

function b10Tick(ms = 10): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface B10ManualTimers {
  readonly scheduleTimer: (ms: number, onElapsed: () => void) => unknown;
  readonly cancelTimer: (timer: unknown) => void;
  readonly activeCount: () => number;
  readonly fireAll: () => void;
}

// A fired timer stays "active" until the implementation calls cancelTimer, so returning with
// activeCount() > 0 proves the fired deadline timer was not cleaned up.
function b10ManualTimers(): B10ManualTimers {
  let nextId = 1;
  const active = new Map<number, () => void>();
  return {
    scheduleTimer: (_ms, onElapsed) => {
      const id = nextId;
      nextId += 1;
      active.set(id, onElapsed);
      return id;
    },
    cancelTimer: (timer) => {
      active.delete(timer as number);
    },
    activeCount: () => active.size,
    fireAll: () => {
      for (const [id, onElapsed] of [...active.entries()]) {
        if (active.has(id)) onElapsed();
      }
    },
  };
}

type B10RunReadKind = 'terminal' | 'result-first' | 'list-first' | 'broken' | 'error' | 'hung';

interface B10RunReadLog {
  readonly startMs: number;
  readonly endMs: number;
  readonly kind: B10RunReadKind;
  readonly snapshot: B10ReleaseSnapshotFixture | null;
  readonly errorMessage: string | null;
}

interface B10RunSleepLog {
  readonly startMs: number;
  readonly ms: number;
}

type B10PlanAdvance =
  | { readonly kind: 'none' }
  | { readonly kind: 'by'; readonly ms: number }
  | { readonly kind: 'deadline-offset'; readonly offset: number };

type B10PlanRead =
  | { readonly kind: 'terminal'; readonly advance: B10PlanAdvance }
  | { readonly kind: 'result-first'; readonly advance: B10PlanAdvance }
  | { readonly kind: 'list-first'; readonly advance: B10PlanAdvance }
  | { readonly kind: 'broken'; readonly advance: B10PlanAdvance; readonly stuckIndex: number; readonly brokenControlCount: number }
  | { readonly kind: 'error'; readonly advance: B10PlanAdvance; readonly message: string }
  | { readonly kind: 'hung'; readonly advance: B10PlanAdvance };

const B10_PLAN_ADVANCE_ARB: fc.Arbitrary<B10PlanAdvance> = fc.oneof(
  fc.constant<B10PlanAdvance>({ kind: 'none' }),
  fc.constant<B10PlanAdvance>({ kind: 'deadline-offset', offset: -1 }),
  fc.constant<B10PlanAdvance>({ kind: 'deadline-offset', offset: 0 }),
  fc.integer({ min: 1, max: 12 }).map((offset): B10PlanAdvance => ({ kind: 'deadline-offset', offset })),
  fc.integer({ min: 1, max: 25 }).map((ms): B10PlanAdvance => ({ kind: 'by', ms })),
);

const B10_PLAN_READ_ARB: fc.Arbitrary<B10PlanRead> = fc.oneof(
  fc.record({ kind: fc.constant('terminal' as const), advance: B10_PLAN_ADVANCE_ARB }),
  fc.record({ kind: fc.constant('result-first' as const), advance: B10_PLAN_ADVANCE_ARB }),
  fc.record({ kind: fc.constant('list-first' as const), advance: B10_PLAN_ADVANCE_ARB }),
  fc.record({
    kind: fc.constant('broken' as const),
    advance: B10_PLAN_ADVANCE_ARB,
    stuckIndex: fc.integer({ min: 0, max: B10_CONDITION_KEYS.length - 1 }),
    brokenControlCount: fc.integer({ min: 1, max: 5 }),
  }),
  fc.record({
    kind: fc.constant('error' as const),
    advance: B10_PLAN_ADVANCE_ARB,
    message: fc.constantFrom('evaluate failed: page closed', 'evaluate failed: frame detached', 'evaluate failed: timeout'),
  }),
  fc.record({
    kind: fc.constant('hung' as const),
    // A never-returning read that reaches the deadline (so the injected deadline timer fires).
    advance: fc.integer({ min: 0, max: 10 }).map((offset): B10PlanAdvance => ({ kind: 'deadline-offset', offset })),
  }),
);

describe('M11 B10 hard deadline wait (read and wait share one deadline)', () => {
  it('R1 late read completing past the deadline is not accepted even when it returns the terminal snapshot', async () => {
    const budget = 300;
    let current = 0;
    const started = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        current = budget + 1;
        return Promise.resolve(B10_TERMINAL_SNAPSHOT);
      },
      { timeoutMs: budget, intervalMs: 100, now: () => current, sleep: (ms: number) => { current += ms; return Promise.resolve(); } },
    );
    expect(started.settled).toBe(false);
    expect(started.polls).toBe(1);
    expect(started.elapsedMs).toBe(budget + 1);
    expect(started.snapshot).toEqual(B10_TERMINAL_SNAPSHOT);
    expect(started.readError).toBeNull();
  });

  it('R2 sleep overshoot past the deadline cannot be rescued by a later terminal read', async () => {
    const budget = 300;
    let current = 0;
    const readStarts: number[] = [];
    const busy: B10ReleaseSnapshotFixture = { ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 1 };
    const started = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        readStarts.push(current);
        return Promise.resolve(current >= budget ? B10_TERMINAL_SNAPSHOT : busy);
      },
      {
        timeoutMs: budget,
        intervalMs: 100,
        now: () => current,
        sleep: (ms: number) => {
          current += ms;
          if (current >= budget) current += 1;
          return Promise.resolve();
        },
      },
    );
    expect(started.settled).toBe(false);
    expect(started.polls).toBe(3);
    expect(readStarts).toEqual([0, 100, 200]);
    expect(started.elapsedMs).toBe(budget + 1);
    expect(started.snapshot).toEqual(busy);
    expect(started.readError).toBeNull();
  });

  it('R3 a terminal read completing exactly at the deadline is not accepted', async () => {
    const budget = 300;
    let current = 0;
    const started = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        current = budget;
        return Promise.resolve(B10_TERMINAL_SNAPSHOT);
      },
      { timeoutMs: budget, intervalMs: 100, now: () => current, sleep: (ms: number) => { current += ms; return Promise.resolve(); } },
    );
    expect(started.settled).toBe(false);
    expect(started.polls).toBe(1);
    expect(started.elapsedMs).toBe(budget);
    expect(started.snapshot).toEqual(B10_TERMINAL_SNAPSHOT);
    expect(started.readError).toBeNull();
  });

  it('R4 a never-resolving read still exits at the deadline instead of staying pending', async () => {
    const budget = 50;
    const guarded = await b10WithGuard(
      m11Smoke.waitForB10ReleaseSettled(
        () => new Promise<B10ReleaseSnapshotFixture>(() => {}),
        { timeoutMs: budget, intervalMs: 10 },
      ),
      300,
    );
    expect(guarded, 'never-resolving read must settle at the deadline, not stay pending').not.toBe(B10_GUARD_MARKER);
    const result = guarded as B10WaitResult;
    expect(result.settled).toBe(false);
    expect(result.polls).toBe(1);
    expect(result.snapshot).toBeNull();
    expect(result.readError).toBeNull();
    expect(result.elapsedMs).toBeGreaterThanOrEqual(budget);
  });

  it('R5 poll boundary: timeoutMs=300/intervalMs=100 reads at 0/100/200 only and times out at 300', async () => {
    const budget = 300;
    let current = 0;
    const readStarts: number[] = [];
    const busyVariants: readonly B10ReleaseSnapshotFixture[] = [
      { ...B10_TERMINAL_SNAPSHOT, releaseControlCount: 1 },
      { ...B10_TERMINAL_SNAPSHOT, releaseEventVisible: false },
      { ...B10_TERMINAL_SNAPSHOT, combatRefreshing: true, releaseControlCount: 1, mainText: B10_DELAY700_REFRESHING_MAIN },
    ];
    const timedOut = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        readStarts.push(current);
        return Promise.resolve(busyVariants[readStarts.length % busyVariants.length]!);
      },
      { timeoutMs: budget, intervalMs: 100, now: () => current, sleep: (ms: number) => { current += ms; return Promise.resolve(); } },
    );
    expect(readStarts).toEqual([0, 100, 200]);
    expect(readStarts.every((start) => start < budget)).toBe(true);
    expect(timedOut.polls).toBe(3);
    expect(timedOut.elapsedMs).toBe(budget);
    expect(timedOut.readError).toBeNull();
    expect(timedOut.snapshot).not.toBeNull();
    expect(timedOut.settled).toBe(false);
  });

  it('R6 a terminal read completing 1ms before the deadline is accepted', async () => {
    const budget = 300;
    let current = 0;
    let reads = 0;
    const started = await m11Smoke.waitForB10ReleaseSettled(
      () => {
        reads += 1;
        current = budget - 1;
        return Promise.resolve(B10_TERMINAL_SNAPSHOT);
      },
      { timeoutMs: budget, intervalMs: 100, now: () => current, sleep: (ms: number) => { current += ms; return Promise.resolve(); } },
    );
    expect(started.settled).toBe(true);
    expect(started.elapsedMs).toBe(budget - 1);
    expect(started.elapsedMs).toBeLessThan(budget);
    expect(started.polls).toBe(1);
    expect(reads).toBe(1);
    expect(started.snapshot).toEqual(B10_TERMINAL_SNAPSHOT);
    expect(started.readError).toBeNull();
  });

  it('R7 deadline timer ends a hung read, leaves no active timers, and late resolve/reject is ignored', async () => {
    // Case A: late resolve changed nothing.
    const timersA = b10ManualTimers();
    let currentA = 0;
    let readCallsA = 0;
    let sleepCallsA = 0;
    let resolveReadA: ((snapshot: B10ReleaseSnapshotFixture) => void) | undefined;
    const waitA = m11Smoke.waitForB10ReleaseSettled(
      () => {
        readCallsA += 1;
        return new Promise<B10ReleaseSnapshotFixture>((resolve) => {
          resolveReadA = resolve;
        });
      },
      {
        timeoutMs: 300,
        intervalMs: 100,
        now: () => currentA,
        sleep: async () => {
          sleepCallsA += 1;
        },
        scheduleTimer: timersA.scheduleTimer,
        cancelTimer: timersA.cancelTimer,
      },
    );
    await b10Tick();
    expect(readCallsA).toBe(1);
    expect(timersA.activeCount()).toBe(1);
    currentA = 300;
    timersA.fireAll();
    const guardedA = await b10WithGuard(waitA, 250);
    expect(guardedA, 'deadline timer must end a never-resolving read').not.toBe(B10_GUARD_MARKER);
    const resultA = guardedA as B10WaitResult;
    expect(resultA.settled).toBe(false);
    expect(resultA.polls).toBe(1);
    expect(resultA.snapshot).toBeNull();
    expect(resultA.readError).toBeNull();
    expect(resultA.elapsedMs).toBe(300);
    expect(timersA.activeCount()).toBe(0);
    expect(resolveReadA).toBeTypeOf('function');
    resolveReadA!(B10_TERMINAL_SNAPSHOT);
    await b10Tick();
    expect(resultA.settled).toBe(false);
    expect(resultA.snapshot).toBeNull();
    expect(resultA.polls).toBe(1);
    expect(readCallsA).toBe(1);
    expect(sleepCallsA).toBe(0);
    expect(timersA.activeCount()).toBe(0);

    // Case B: late reject produced no unhandled rejection and changed nothing.
    const timersB = b10ManualTimers();
    let currentB = 0;
    let readCallsB = 0;
    let sleepCallsB = 0;
    let rejectReadB: ((error: Error) => void) | undefined;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const waitB = m11Smoke.waitForB10ReleaseSettled(
        () => {
          readCallsB += 1;
          return new Promise<B10ReleaseSnapshotFixture>((_resolve, reject) => {
            rejectReadB = reject;
          });
        },
        {
          timeoutMs: 300,
          intervalMs: 100,
          now: () => currentB,
          sleep: async () => {
            sleepCallsB += 1;
          },
          scheduleTimer: timersB.scheduleTimer,
          cancelTimer: timersB.cancelTimer,
        },
      );
      await b10Tick();
      expect(readCallsB).toBe(1);
      expect(timersB.activeCount()).toBe(1);
      currentB = 300;
      timersB.fireAll();
      const guardedB = await b10WithGuard(waitB, 250);
      expect(guardedB, 'deadline timer must end a never-resolving read').not.toBe(B10_GUARD_MARKER);
      const resultB = guardedB as B10WaitResult;
      expect(resultB.settled).toBe(false);
      expect(resultB.elapsedMs).toBe(300);
      expect(rejectReadB).toBeTypeOf('function');
      rejectReadB!(new Error('late reject after wait returned'));
      await b10Tick(30);
      expect(unhandled).toEqual([]);
      expect(resultB.settled).toBe(false);
      expect(resultB.readError).toBeNull();
      expect(readCallsB).toBe(1);
      expect(sleepCallsB).toBe(0);
      expect(timersB.activeCount()).toBe(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('fast-check: wait settles iff a terminal read starts and completes before the shared deadline, and always cleans up', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 1, max: 10 }),
        fc.array(B10_PLAN_READ_ARB, { minLength: 0, maxLength: 40 }),
        fc.array(fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 5 })), { minLength: 0, maxLength: 40 }),
        fc.integer({ min: 1, max: 1200 }),
        fc.constantFrom('凌风', '第1席位持有者', '甲', '乙'),
        async (timeoutMs, intervalMs, readsPlan, sleepOvershoots, month, name) => {
          const deadline = timeoutMs;
          let currentMs = 0;
          const terminalSnapshot = b10SnapshotFromReadySet(new Set(B10_CONDITION_KEYS), 1, month, name);
          const resultFirst: B10ReleaseSnapshotFixture = {
            ...terminalSnapshot,
            combatRefreshing: true,
            releaseControlCount: 1,
            mainText: B10_DELAY700_REFRESHING_MAIN,
          };
          const listFirst: B10ReleaseSnapshotFixture = { ...terminalSnapshot, releaseEventVisible: false };
          const pendingTimers = new Map<number, { readonly due: number; readonly onElapsed: () => void }>();
          let nextTimerId = 1;
          const fireDueTimers = (): void => {
            for (;;) {
              let selectedId: number | null = null;
              let selectedDue = Number.POSITIVE_INFINITY;
              for (const [id, entry] of pendingTimers) {
                if (entry.due <= currentMs && entry.due < selectedDue) {
                  selectedId = id;
                  selectedDue = entry.due;
                }
              }
              if (selectedId === null) return;
              const entry = pendingTimers.get(selectedId)!;
              pendingTimers.delete(selectedId);
              entry.onElapsed();
            }
          };
          const advanceTo = (target: number): void => {
            if (target > currentMs) currentMs = target;
            fireDueTimers();
          };
          const readLog: B10RunReadLog[] = [];
          const sleepLog: B10RunSleepLog[] = [];
          let planIndex = 0;
          let sleepIndex = 0;
          const applyAdvance = (advance: B10PlanAdvance): void => {
            if (advance.kind === 'none') return;
            if (advance.kind === 'by') {
              advanceTo(currentMs + advance.ms);
              return;
            }
            advanceTo(deadline + advance.offset);
          };
          const read = (): Promise<B10ReleaseSnapshotFixture> => {
            const startMs = currentMs;
            const planned: B10PlanRead = readsPlan[planIndex] ?? { kind: 'list-first', advance: { kind: 'none' } };
            planIndex += 1;
            applyAdvance(planned.advance);
            const endMs = currentMs;
            if (planned.kind === 'hung') {
              readLog.push({ startMs, endMs, kind: 'hung', snapshot: null, errorMessage: null });
              return new Promise<B10ReleaseSnapshotFixture>(() => {});
            }
            if (planned.kind === 'error') {
              readLog.push({ startMs, endMs, kind: 'error', snapshot: null, errorMessage: planned.message });
              return Promise.reject(new Error(planned.message));
            }
            const snapshot = planned.kind === 'terminal'
              ? terminalSnapshot
              : planned.kind === 'result-first'
                ? resultFirst
                : planned.kind === 'list-first'
                  ? listFirst
                  : b10SnapshotFromReadySet(
                    new Set(B10_CONDITION_KEYS.filter((_, index) => index !== planned.stuckIndex)),
                    planned.brokenControlCount,
                    month,
                    name,
                  );
            readLog.push({ startMs, endMs, kind: planned.kind, snapshot, errorMessage: null });
            return Promise.resolve(snapshot);
          };
          const sleep = (ms: number): Promise<void> => {
            sleepLog.push({ startMs: currentMs, ms });
            const overshoot = sleepOvershoots[sleepIndex] ?? 0;
            sleepIndex += 1;
            advanceTo(currentMs + ms + overshoot);
            return Promise.resolve();
          };
          const wait = m11Smoke.waitForB10ReleaseSettled(read, {
            timeoutMs,
            intervalMs,
            now: () => currentMs,
            sleep,
            scheduleTimer: (ms: number, onElapsed: () => void) => {
              const id = nextTimerId;
              nextTimerId += 1;
              pendingTimers.set(id, { due: currentMs + ms, onElapsed });
              return id;
            },
            cancelTimer: (timer: unknown) => {
              pendingTimers.delete(timer as number);
            },
          });
          const guarded = await b10WithGuard(wait, 400);
          expect(guarded, 'wait must settle at or before the deadline').not.toBe(B10_GUARD_MARKER);
          const result = guarded as B10WaitResult;
          const returnMs = currentMs;
          const readsAtReturn = readLog.length;
          const sleepsAtReturn = sleepLog.length;

          // Reads and sleeps only start strictly before the deadline; polls equals real read count.
          expect(readLog.every((entry) => entry.startMs < deadline), 'read started at/after deadline').toBe(true);
          expect(sleepLog.every((entry) => entry.startMs < deadline), 'sleep started at/after deadline').toBe(true);
          expect(result.polls).toBe(readLog.length);
          expect(result.elapsedMs).toBe(returnMs);
          expect(pendingTimers.size).toBe(0);

          const completedInTime = readLog.filter((entry) => entry.kind !== 'hung' && entry.endMs < deadline);
          const firstSettling = completedInTime.find((entry) => entry.kind === 'terminal');
          if (firstSettling !== undefined) {
            expect(result.settled).toBe(true);
            expect(result.polls).toBe(readLog.indexOf(firstSettling) + 1);
            expect(result.snapshot).toBe(firstSettling.snapshot);
            expect(result.elapsedMs).toBe(firstSettling.endMs);
            expect(result.elapsedMs).toBeLessThan(timeoutMs);
            expect(result.readError).toBeNull();
          } else {
            expect(result.settled).toBe(false);
            expect(result.elapsedMs).toBeGreaterThanOrEqual(timeoutMs);
            const lastSnapshot = [...completedInTime].reverse().find((entry) => entry.snapshot !== null)?.snapshot ?? null;
            const lastCompleted = completedInTime[completedInTime.length - 1];
            expect(result.snapshot).toEqual(lastSnapshot);
            expect(result.readError).toBe(lastCompleted?.kind === 'error' ? lastCompleted.errorMessage : null);
          }

          // No lingering loop, sleep or timer after the wait returned.
          await Promise.resolve();
          await Promise.resolve();
          expect(readLog.length).toBe(readsAtReturn);
          expect(sleepLog.length).toBe(sleepsAtReturn);
          expect(pendingTimers.size).toBe(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});
