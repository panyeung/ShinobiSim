import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import * as chromePath from '../../tools/chrome-path.mjs';
import { requiredCheckIds } from '../../tools/v2-gate';

// @ts-expect-error The M10 browser smoke CLI is a .mts module exporting pure helpers.
import * as m10Smoke from '../../tools/m10-browser-smoke.mts';

type M10ScenarioResult = Parameters<typeof m10Smoke.buildM10Report>[0][number];
type M10CommonInput = Parameters<typeof m10Smoke.evaluateCommonAssertionA>[0];
type M10ScreenshotRecord = M10ScenarioResult['screenshots'][number];
type M10SmokeReport = ReturnType<typeof m10Smoke.buildM10Report>;
type M10ApplicabilityContext = NonNullable<Parameters<typeof m10Smoke.m10CheckApplicability>[1]>;
type M10ChronicleProbe = Parameters<typeof m10Smoke.m10ChronicleObservation>[0];
type M10NarrativeObservation = Parameters<typeof m10Smoke.m10NextNarrativeEventAction>[0];
type M10NarrativePolicyEffects = Parameters<typeof m10Smoke.runM10NarrativeEventPolicy>[0];
type M10NarrativePolicyResult = Awaited<ReturnType<typeof m10Smoke.runM10NarrativeEventPolicy>>;
type M10NewCreateProbe = Parameters<typeof m10Smoke.m10NewCreateProbeSatisfies>[0];
type M10NewCreateExpectation = Parameters<typeof m10Smoke.m10NewCreateProbeSatisfies>[1];
type M10NewCreateSettleEffects = Parameters<typeof m10Smoke.settleM10NewCreateProbe>[1];
type M10NewCreateSettleResult = Awaited<ReturnType<typeof m10Smoke.settleM10NewCreateProbe>>;
type M10RestoredMenuSettleEffects = Parameters<typeof m10Smoke.settleM10RestoredMenu>[0];
type M10RestoredMenuSettleResult = Awaited<ReturnType<typeof m10Smoke.settleM10RestoredMenu>>;

const LEGACY_OPEN_NOT_APPLICABLE_CONTEXT: M10ApplicabilityContext = {
  scenarioId: '10',
  state: 'legacy-open',
  pathname: '/legacy.html',
};

const {
  M10_ALLOWED_SCENARIO_IDS,
  M10_BROWSER_ENV_HINT,
  M10_CHRONICLE_SETTLE_MAX_POLLS,
  M10_CHRONICLE_SETTLE_POLL_MS,
  M10_CHRONICLE_SETTLE_TIMEOUT_MS,
  M10_COMMON_CHECK_IDS,
  M10_DEFAULT_BROWSER_PATH,
  M10_DEFAULT_OUT_DIR,
  M10_LEGACY_ENTRY_PATHNAME,
  M10_LEGACY_OPEN_NOT_APPLICABLE_REASON,
  M10_NARRATIVE_EVENT_MAX_ADVANCES,
  M10_NEW_CREATE_SETTLE_MAX_POLLS,
  M10_NEW_CREATE_SETTLE_POLL_MS,
  M10_NEW_CREATE_SETTLE_TIMEOUT_MS,
  M10_NON_TEXT_CONTRAST_MIN,
  M10_PRESENTATION_CHECK_IDS,
  M10_REQUIRED_VIEWPORT_KEYS,
  M10_RESTORED_MENU_SETTLE_MAX_POLLS,
  M10_RESTORED_MENU_SETTLE_POLL_MS,
  M10_RESTORED_MENU_SETTLE_TIMEOUT_MS,
  M10_SCENARIOS,
  M10_SEED,
  M10_SMOKE_HELP,
  M10_TABLET_SCENARIO_IDS,
  M10_TAP_TARGET_MIN_PX,
  M10_TEXT_CONTRAST_MIN,
  M10_VIEWPORTS,
  auditDisabledReasons,
  auditErrorCounters,
  auditFocusIndicator,
  auditOverflow,
  auditStateText,
  auditTapTargets,
  auditTextContrast,
  buildM10Report,
  contrastRatio,
  contrastVerdict,
  countNotApplicableChecks,
  effectiveTapTargetSize,
  evaluateCommonAssertionA,
  findVisibleLeaks,
  isAdvanceTriggerLabel,
  isM10DefaultEntryHash,
  m10CheckApplicability,
  m10ChronicleObservation,
  m10NewCreateProbeSatisfies,
  m10NextNarrativeEventAction,
  m10NextNewCreateSettleAction,
  m10NextRestoredMenuSettleAction,
  m10RestoredMenuSatisfies,
  m10ScenarioById,
  m10ScreenshotName,
  m10ScreenshotRelativePath,
  m10ScreensFor,
  m10SummaryLine,
  m10ViewportsForScenario,
  missingM10ScreenshotKeys,
  parseCssColor,
  parseM10SmokeArgs,
  relativeLuminance,
  renderErrorPanelHasThreeParts,
  renderM10ManifestMarkdown,
  reportExitCode,
  requiredContrast,
  resolveBrowserPath,
  runM10NarrativeEventPolicy,
  settleM10NewCreateProbe,
  settleM10RestoredMenu,
} = m10Smoke;

const viewportsByKey = M10_VIEWPORTS as Readonly<Record<string, { readonly width: number; readonly height: number }>>;

function readScripts(): Record<string, string> {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  return packageJson.scripts;
}

function commonInput(overrides: Partial<M10CommonInput> = {}): M10CommonInput {
  return {
    overflow: { scrollWidth: 1280, clientWidth: 1280 },
    tapTargets: [
      { label: '新建世界', width: 96, height: 44 },
      { label: '设置', width: 64, height: 48 },
    ],
    disabledTargets: [
      { label: '继续', describedByIds: ['menu-continue-reason'], reasonText: '还没有已登记的存档，请先新建或导入世界。' },
    ],
    visibleText: '忍者编年史 开始 新建世界 继续 设置 世界种子 m10-ui-standard-1',
    focusSamples: [
      { label: '跳到主要内容', focusVisible: true, outlineStyle: 'solid', outlineWidth: 3, outlineColor: 'rgb(29, 47, 82)', backgroundColor: 'rgb(248, 250, 249)' },
    ],
    stateIndicators: [
      { label: '尚无打开的会话', text: '尚无打开的会话' },
      { label: '还没有已登记的存档', text: '还没有已登记的存档' },
    ],
    contrastSamples: [
      { label: 'h1', fg: 'rgb(24, 32, 46)', bg: 'rgb(248, 250, 249)' },
      { label: 'p', fg: 'rgb(80, 92, 110)', bg: 'rgb(248, 250, 249)' },
    ],
    counters: { consoleErrors: 0, pageErrors: 0, unhandledRejections: 0 },
    errorMessages: [],
    errorWhitelist: [],
    ...overrides,
  };
}

function validScenarioResult(id: string, overrides: Partial<M10ScenarioResult> = {}): M10ScenarioResult {
  const spec = m10ScenarioById(id);
  const viewports = m10ViewportsForScenario(spec.id);
  const screenshots = spec.screens.flatMap((screen: { state: string; viewports?: readonly string[] }) => {
    const keys = screen.viewports ?? viewports.map((viewport: { key: string }) => viewport.key);
    return keys.map((key: string) => {
      const size = viewportsByKey[key]!;
      const common = evaluateCommonAssertionA(commonInput());
      return {
        state: screen.state,
        viewport: key,
        width: size.width,
        height: size.height,
        path: m10ScreenshotRelativePath(spec.id, screen.state, key as never),
        pathname: screen.state === 'legacy-open' ? '/legacy.html' : '/',
        common,
      } as M10ScreenshotRecord;
    });
  });
  return {
    id: spec.id,
    slug: spec.slug,
    title: spec.title,
    entry: spec.entry,
    tags: [...spec.tags],
    result: 'pass',
    error: null,
    viewports: viewports.map((viewport: { width: number; height: number }) => `${viewport.width}x${viewport.height}`),
    steps: [{ name: 'step', ok: true, detail: null }],
    assertions: [{ name: 'assertion', ok: true, detail: null }],
    screenshots,
    notApplicableChecks: countNotApplicableChecks(screenshots),
    consoleErrors: 0,
    pageErrors: 0,
    unhandledRejections: 0,
    errorWhitelist: [],
    contrastSamples: [
      { label: 'h1', fg: 'rgb(24, 32, 46)', bg: 'rgb(248, 250, 249)', ratio: 12.5, required: 4.5, ok: true },
    ],
    ...overrides,
  };
}

function reportWith(results: readonly M10ScenarioResult[]): M10SmokeReport {
  return buildM10Report(results, {
    generatedAt: '2026-12-26T00:00:00.000Z',
    browserPath: M10_DEFAULT_BROWSER_PATH,
    outDir: '/tmp/m10-smoke',
  });
}

function chronicleProbe(overrides: Partial<M10ChronicleProbe> = {}): M10ChronicleProbe {
  return { rows: 0, skeleton: false, settledEmpty: false, error: false, ...overrides };
}

function newCreateProbe(overrides: Partial<M10NewCreateProbe> = {}): M10NewCreateProbe {
  return { found: true, disabled: false, describedByIds: [], reasonText: '', ...overrides };
}

const BLOCKED_EMPTY_SEED_PROBE: M10NewCreateProbe = newCreateProbe({
  disabled: true,
  describedByIds: ['new-create-reason'],
  reasonText: '请填写世界种子（1..128 个字符）。',
});

/** The pre-render DOM state read right after fill(): not yet what the scenario asserts. */
function staleNewCreateProbe(expectation: M10NewCreateExpectation): M10NewCreateProbe {
  return expectation === 'blocked-empty-seed' ? newCreateProbe({ disabled: false }) : BLOCKED_EMPTY_SEED_PROBE;
}

function satisfiedNewCreateProbe(expectation: M10NewCreateExpectation): M10NewCreateProbe {
  return expectation === 'blocked-empty-seed' ? BLOCKED_EMPTY_SEED_PROBE : newCreateProbe({ disabled: false });
}

interface NewCreateSettleRun {
  readonly result: M10NewCreateSettleResult;
  readonly sleeps: readonly number[];
}

async function runNewCreateSettle(
  expectation: M10NewCreateExpectation,
  script: readonly M10NewCreateProbe[],
): Promise<NewCreateSettleRun> {
  let index = 0;
  const sleeps: number[] = [];
  const effects: M10NewCreateSettleEffects = {
    probe: async () => {
      const probe = script[Math.min(index, script.length - 1)]!;
      index += 1;
      return probe;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  };
  const result = await settleM10NewCreateProbe(expectation, effects);
  return { result, sleeps };
}

interface NarrativePolicyRun {
  readonly result: M10NarrativePolicyResult;
  readonly openedRounds: number;
  readonly advances: number;
  readonly sleeps: readonly number[];
}

const RESTORED_MENU_STALE_TEXT = '开始 新建世界 继续 设置 还没有已登记的存档';
const RESTORED_MENU_SATISFIED_TEXT = '开始 继续 冒烟世界 第 0 月 新建世界';

interface RestoredMenuSettleRun {
  readonly result: M10RestoredMenuSettleResult;
  readonly sleeps: readonly number[];
}

async function runRestoredMenuSettle(script: readonly string[]): Promise<RestoredMenuSettleRun> {
  let index = 0;
  const sleeps: number[] = [];
  const effects: M10RestoredMenuSettleEffects = {
    probe: async () => {
      const menu = script[Math.min(index, script.length - 1)]!;
      index += 1;
      return menu;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  };
  const result = await settleM10RestoredMenu(effects);
  return { result, sleeps };
}

async function runNarrativePolicy(script: readonly (readonly M10ChronicleProbe[])[]): Promise<NarrativePolicyRun> {
  let round = -1;
  let roundProbe = 0;
  let advances = 0;
  let openedRounds = 0;
  const sleeps: number[] = [];
  const effects: M10NarrativePolicyEffects = {
    openChronicle: async () => {
      round += 1;
      roundProbe = 0;
      openedRounds += 1;
    },
    probe: async () => {
      const probes = script[round];
      const value = probes === undefined || probes.length === 0
        ? chronicleProbe({ settledEmpty: true })
        : probes[Math.min(roundProbe, probes.length - 1)]!;
      roundProbe += 1;
      return value;
    },
    advanceMonth: async () => {
      advances += 1;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  };
  const result = await runM10NarrativeEventPolicy(effects);
  return { result, openedRounds, advances, sleeps };
}

function expectedNarrativeOutcome(
  eventMonth: number,
  delays: readonly number[],
  rows: number,
): M10NarrativePolicyResult {
  let probes = 0;
  for (let month = 0; month <= M10_NARRATIVE_EVENT_MAX_ADVANCES; month += 1) {
    const delay = delays[month]!;
    if (delay >= M10_CHRONICLE_SETTLE_MAX_POLLS) {
      probes += M10_CHRONICLE_SETTLE_MAX_POLLS;
      return { status: 'failed', reason: 'settle-timeout', monthsAdvanced: month, probes };
    }
    probes += delay + 1;
    if (month === eventMonth) {
      return { status: 'done', rows, monthsAdvanced: month, probes };
    }
    if (month === M10_NARRATIVE_EVENT_MAX_ADVANCES) {
      return { status: 'failed', reason: 'exhausted', monthsAdvanced: month, probes };
    }
  }
  throw new Error('unreachable: narrative outcome loop always returns');
}

describe('M10 browser smoke tooling', () => {
  it('[M10-C6A] registers only the exact smoke:m10 script value and gate registration', () => {
    const scripts = readScripts();
    expect(scripts['smoke:m10']).toBe('npm run build && tsx tools/m10-browser-smoke.mts');
    expect(M10_DEFAULT_OUT_DIR).toBe('artifacts/m10-stage1/smoke');
    expect(requiredCheckIds('m10')).toContain('smoke:m10');
    expect([...requiredCheckIds('m10')]).toHaveLength(14);
  });

  it('[M10-C6A] names screenshots s1-<nn>-<state>-<width>x<height>.png', () => {
    expect(m10ScreenshotName('01', 'menu-empty', 'desktop')).toBe('s1-01-menu-empty-1280x900.png');
    expect(m10ScreenshotName('03', 'advance-busy', 'mobile')).toBe('s1-03-advance-busy-390x844.png');
    expect(m10ScreenshotName('09', 'more-open', 'tablet')).toBe('s1-09-more-open-768x1024.png');
    expect(m10ScreenshotRelativePath('07', 'import-done', 'tablet')).toBe('screenshots/s1-07-import-done-768x1024.png');
    expect(() => m10ScreenshotName('15' as never, 'state', 'desktop')).toThrow(/scenario id/iu);
    expect(() => m10ScreenshotName('01', 'Bad_State', 'desktop')).toThrow(/state/iu);
    expect(() => m10ScreenshotName('01', 'ok', 'watch' as never)).toThrow(/viewport/iu);

    fc.assert(
      fc.property(
        fc.constantFrom(...M10_ALLOWED_SCENARIO_IDS),
        fc.stringMatching(/^[a-z][a-z0-9-]{0,24}$/),
        fc.constantFrom('desktop', 'mobile', 'tablet'),
        (id, state, viewport) => {
          const name = m10ScreenshotName(id, state, viewport);
          const size = M10_VIEWPORTS[viewport];
          expect(name).toBe(`s1-${id}-${state}-${size.width}x${size.height}.png`);
          expect(m10ScreenshotRelativePath(id, state, viewport)).toBe(`screenshots/${name}`);
          expect(name).not.toMatch(/[\\/]/u);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('[M10-C6A] covers the viewport matrix: 1280x900 + 390x844 for all, 768x1024 for 01/03/05/07/09', () => {
    expect(M10_VIEWPORTS.desktop).toEqual({ key: 'desktop', width: 1280, height: 900 });
    expect(M10_VIEWPORTS.mobile).toEqual({ key: 'mobile', width: 390, height: 844 });
    expect(M10_VIEWPORTS.tablet).toEqual({ key: 'tablet', width: 768, height: 1024 });
    expect([...M10_REQUIRED_VIEWPORT_KEYS]).toEqual(['desktop', 'mobile']);
    expect([...M10_TABLET_SCENARIO_IDS]).toEqual(['01', '03', '05', '07', '09']);
    for (const id of M10_ALLOWED_SCENARIO_IDS) {
      const keys = m10ViewportsForScenario(id).map((viewport: { key: string }) => viewport.key);
      expect(keys.slice(0, 2)).toEqual(['desktop', 'mobile']);
      expect(keys.includes('tablet')).toBe(M10_TABLET_SCENARIO_IDS.includes(id));
    }
    expect(M10_TABLET_SCENARIO_IDS).toHaveLength(5);
  });

  it('[M10-C6A] lists exactly 14 scenarios: 01–11 from the default entry, 12–14 marked staged/fixture/fault-injection', () => {
    expect(M10_ALLOWED_SCENARIO_IDS).toHaveLength(14);
    expect(M10_SCENARIOS).toHaveLength(14);
    expect(M10_SCENARIOS.map((scenario: { id: string }) => scenario.id)).toEqual([...M10_ALLOWED_SCENARIO_IDS]);
    expect(new Set(M10_SCENARIOS.map((scenario: { id: string }) => scenario.id)).size).toBe(14);
    for (const scenario of M10_SCENARIOS) {
      expect(scenario.title.length).toBeGreaterThan(0);
      expect(scenario.slug).toMatch(/^[a-z][a-z0-9-]+$/u);
      expect(scenario.screens.length).toBeGreaterThan(0);
      const ids = scenario.id.slice(0, 2);
      if (Number(ids) <= 11) {
        expect(scenario.entry, `${scenario.id} must be reachable from the default entry`).toBe('default');
        expect(scenario.tags).toContain('default-entry');
      }
    }
    expect(m10ScenarioById('12').tags).toContain('staged');
    expect(m10ScenarioById('12').stagedFixture).not.toBeNull();
    expect(m10ScenarioById('13').tags).toContain('fixture');
    expect(m10ScenarioById('14').tags).toContain('fault-injection');
    expect(m10ScenarioById('14').tags).not.toContain('default-entry');
    expect(m10ScenarioById('12').entry).toBe('default');
    expect(M10_SEED).toBe('m10-ui-standard-1');
    // every screenshot state referenced by the catalogue is a valid screenshot name
    for (const scenario of M10_SCENARIOS) {
      for (const screen of m10ScreensFor(scenario.id)) {
        expect(() => m10ScreenshotName(scenario.id, screen.state, 'desktop')).not.toThrow();
      }
    }
  });

  it('[M10-C6A] parses CLI arguments: --out / --only / --headed / --help', () => {
    expect(parseM10SmokeArgs([])).toEqual({ help: false, outDir: M10_DEFAULT_OUT_DIR, onlyIds: null, headed: false });
    expect(parseM10SmokeArgs(['--help'])).toEqual({ help: true, outDir: M10_DEFAULT_OUT_DIR, onlyIds: null, headed: false });
    expect(parseM10SmokeArgs(['--headed']).headed).toBe(true);
    expect(parseM10SmokeArgs(['--out', '/tmp/x']).outDir).toBe('/tmp/x');
    expect(parseM10SmokeArgs(['--only', '01,02,09']).onlyIds).toEqual(['01', '02', '09']);
    expect(parseM10SmokeArgs(['--only', '1 9']).onlyIds).toEqual(['01', '09']);
    expect(parseM10SmokeArgs(['--only', '03', '--only', '03,07']).onlyIds).toEqual(['03', '07']);
    expect(() => parseM10SmokeArgs(['--only', '15'])).toThrow(/未知场景编号/u);
    expect(() => parseM10SmokeArgs(['--only', 'abc'])).toThrow(/01\.\.14/u);
    expect(() => parseM10SmokeArgs(['--only'])).toThrow(/--only/u);
    expect(() => parseM10SmokeArgs(['--out'])).toThrow(/--out/u);
    expect(() => parseM10SmokeArgs(['--unknown'])).toThrow(/unknown argument/u);

    fc.assert(
      fc.property(fc.uniqueArray(fc.constantFrom(...M10_ALLOWED_SCENARIO_IDS), { minLength: 1, maxLength: 14 }), (ids) => {
        const parsed = parseM10SmokeArgs(['--only', ids.join(',')]);
        expect(parsed.onlyIds).toEqual(ids);
      }),
      { numRuns: 30 },
    );
  });

  it('[M10-C6A] prefers an explicit existing CHROME_PATH over shared candidates and Brave, and fails hard when it is missing', () => {
    const brave = M10_DEFAULT_BROWSER_PATH;
    expect(brave).toBe('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser');
    const sharedOrBraveExists = (candidate: string): boolean => candidate === brave
      || chromePath.SHARED_BROWSER_CANDIDATES.includes(candidate);
    // a. Explicit CHROME_PATH wins even when shared candidates and Brave all exist.
    expect(resolveBrowserPath(
      { CHROME_PATH: '/opt/chrome' },
      (candidate: string) => candidate === '/opt/chrome' || sharedOrBraveExists(candidate),
    )).toBe('/opt/chrome');
    // b. An explicit CHROME_PATH that does not exist must fail hard — never silently fall back to shared candidates or Brave.
    expect(() => resolveBrowserPath({ CHROME_PATH: '/definitely/missing/chrome' }, sharedOrBraveExists)).toThrow(/CHROME_PATH/u);
    expect(() => resolveBrowserPath({ CHROME_PATH: '/definitely/missing/chrome' }, () => false)).toThrow(/CHROME_PATH/u);
  });

  it('[M10-C6A] discovers shared Chromium candidates in order when CHROME_PATH is unset or blank, then Brave, then fails hard', () => {
    const brave = M10_DEFAULT_BROWSER_PATH;
    for (const env of [{}, { CHROME_PATH: '   ' }, { CHROME_PATH: '' }] as const) {
      // c. Linux CI discovery: google-chrome outranks chromium; chromium is used when google-chrome is absent.
      expect(resolveBrowserPath(
        env,
        (candidate: string) => candidate === '/usr/bin/google-chrome' || candidate === '/usr/bin/chromium',
      )).toBe('/usr/bin/google-chrome');
      expect(resolveBrowserPath(env, (candidate: string) => candidate === '/usr/bin/chromium')).toBe('/usr/bin/chromium');
      expect(resolveBrowserPath(
        env,
        (candidate: string) => candidate === '/usr/bin/google-chrome-stable' || candidate === '/usr/bin/chromium',
      )).toBe('/usr/bin/google-chrome-stable');
      // d. Shared candidates all absent, only Brave exists → Brave fallback.
      expect(resolveBrowserPath(env, (candidate: string) => candidate === brave)).toBe(brave);
    }
    // e. Everything missing → hard error with CHROME_PATH hint and no-mock wording.
    expect(() => resolveBrowserPath({}, () => false)).toThrow(/CHROME_PATH/u);
    expect(() => resolveBrowserPath({}, () => false)).toThrow(/不会回退为 mock/u);
  });

  it('[M10-C6A] resolution property: first present shared candidate → Brave → hard error, and any valid explicit CHROME_PATH always wins', () => {
    const brave = M10_DEFAULT_BROWSER_PATH;
    const candidates = chromePath.SHARED_BROWSER_CANDIDATES;
    const explicitPathArb = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,15}$/u).map((suffix) => `/opt/m10-${suffix}`);
    const envArb = fc.oneof(
      fc.constant<Record<string, string | undefined>>({}),
      fc.constant<Record<string, string | undefined>>({ CHROME_PATH: '   ' }),
      explicitPathArb.map((path) => ({ CHROME_PATH: path }) as Record<string, string | undefined>),
    );
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: candidates.length, maxLength: candidates.length }),
        fc.boolean(),
        envArb,
        (present, bravePresent, env) => {
          const explicit = typeof env.CHROME_PATH === 'string' ? env.CHROME_PATH.trim() : '';
          const exists = (candidate: string): boolean => {
            if (explicit.length > 0) return candidate === explicit;
            const index = candidates.indexOf(candidate);
            if (index >= 0) return present[index] === true;
            return candidate === brave && bravePresent;
          };
          if (explicit.length > 0) {
            // f. Any explicit existing CHROME_PATH always wins, never mock or skip.
            expect(resolveBrowserPath(env, exists)).toBe(explicit);
            return;
          }
          const expectedShared = candidates.find((_, index) => present[index] === true);
          if (expectedShared !== undefined) {
            expect(resolveBrowserPath(env, exists)).toBe(expectedShared);
          } else if (bravePresent) {
            expect(resolveBrowserPath(env, exists)).toBe(brave);
          } else {
            expect(() => resolveBrowserPath(env, exists)).toThrow(/CHROME_PATH/u);
            expect(() => resolveBrowserPath(env, exists)).toThrow(/不会回退为 mock/u);
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it('[M10-C6A] shared chrome-path findBrowser builds candidates from env at call time and keeps argless behaviour', () => {
    const { findBrowser } = chromePath;
    expect(findBrowser({ CHROME_PATH: '/opt/chrome' }, (candidate: string) => candidate === '/opt/chrome')).toBe('/opt/chrome');
    expect(findBrowser({}, (candidate: string) => candidate === '/usr/bin/chromium')).toBe('/usr/bin/chromium');
    expect(findBrowser({ CHROME_PATH: '   ' }, () => false)).toBeUndefined();
    expect(findBrowser({}, () => false)).toBeUndefined();

    const originalChromePath = process.env.CHROME_PATH;
    const tempDir = mkdtempSync(join(tmpdir(), 'm10-chrome-path-'));
    try {
      const tempBrowser = join(tempDir, 'chrome');
      writeFileSync(tempBrowser, '');
      process.env.CHROME_PATH = tempBrowser;
      // Argless call reads process.env at call time and defaults to existsSync.
      expect(findBrowser()).toBe(tempBrowser);
      delete process.env.CHROME_PATH;
      const found: string | undefined = findBrowser();
      expect(found === undefined || typeof found === 'string').toBe(true);
    } finally {
      if (originalChromePath === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = originalChromePath;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('[M10-C6A] help and env hint disclose the browser resolution order', () => {
    expect(M10_SMOKE_HELP).toContain(M10_DEFAULT_BROWSER_PATH);
    expect(M10_SMOKE_HELP).toMatch(/CHROME_PATH/u);
    expect(M10_SMOKE_HELP).toMatch(/shared candidates/u);
    expect(M10_SMOKE_HELP).toMatch(/\/usr\/bin\/google-chrome/u);
    expect(M10_SMOKE_HELP).toMatch(/hard error/u);
    expect(M10_BROWSER_ENV_HINT).toMatch(/CHROME_PATH/u);
    expect(M10_BROWSER_ENV_HINT).toMatch(/共享候选/u);
    expect(M10_BROWSER_ENV_HINT).toMatch(/不会回退为 mock/u);
  });

  it('[M10-C6A] computes WCAG contrast ratios and design thresholds from measured colours', () => {
    expect(parseCssColor('#18202e')).toEqual({ r: 24, g: 32, b: 46, a: 1 });
    expect(parseCssColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseCssColor('rgb(248, 250, 249)')).toEqual({ r: 248, g: 250, b: 249, a: 1 });
    expect(parseCssColor('rgba(29, 47, 82, 0.5)')).toEqual({ r: 29, g: 47, b: 82, a: 0.5 });
    expect(parseCssColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseCssColor('not-a-colour')).toBeNull();
    expect(parseCssColor('')).toBeNull();

    expect(relativeLuminance({ r: 0, g: 0, b: 0, a: 1 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 10);
    expect(contrastRatio(parseCssColor('#000000')!, parseCssColor('#ffffff')!)).toBeCloseTo(21, 5);
    expect(requiredContrast('text')).toBe(M10_TEXT_CONTRAST_MIN);
    expect(requiredContrast('non-text')).toBe(M10_NON_TEXT_CONTRAST_MIN);

    const inkOnPaper = contrastVerdict('#18202e', '#f8faf9', 'text');
    expect(inkOnPaper.ok).toBe(true);
    expect(inkOnPaper.ratio).toBeGreaterThanOrEqual(4.5);
    const mutedOnPaper = contrastVerdict('#505c6e', '#f8faf9', 'text');
    expect(mutedOnPaper.ok).toBe(true);
    expect(mutedOnPaper.ratio).toBeGreaterThanOrEqual(4.5);
    // Focus ring gold on the dark indigo sidebar passes non-text; gold on light paper does not.
    expect(contrastVerdict('#edb02e', '#1d2f52', 'non-text').ok).toBe(true);
    expect(contrastVerdict('#edb02e', '#f8faf9', 'non-text').ok).toBe(false);
    // Transparent or unparseable colours are reported as not measured, never as passing.
    expect(contrastVerdict('rgba(0, 0, 0, 0.5)', '#ffffff', 'text')).toMatchObject({ ok: false, ratio: null });
    expect(contrastVerdict('bogus', '#ffffff', 'text')).toMatchObject({ ok: false, ratio: null });

    fc.assert(
      fc.property(
        fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
        fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
        (first, second) => {
          const a = { r: first[0], g: first[1], b: first[2], a: 1 };
          const b = { r: second[0], g: second[1], b: second[2], a: 1 };
          const ab = contrastRatio(a, b);
          const ba = contrastRatio(b, a);
          expect(ab).toBeGreaterThanOrEqual(1);
          expect(ab).toBeLessThanOrEqual(21 + 1e-9);
          expect(ab).toBeCloseTo(ba, 10);
          const verdict = contrastVerdict(`rgb(${a.r}, ${a.g}, ${a.b})`, `rgb(${b.r}, ${b.g}, ${b.b})`, 'text');
          expect(verdict.ratio).toBe(Math.round(ab * 100) / 100);
          // ok is measured against the raw ratio (+1e-9); displayed ratio is rounded to 2 decimals.
          expect(verdict.ok).toBe(ab + 1e-9 >= 4.5);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('[M10-C6A] audits overflow, ≥44px tap targets, disabled reasons, leaks, focus, state text and counters', () => {
    expect(auditOverflow(1280, 1280)).toEqual({ scrollWidth: 1280, clientWidth: 1280, ok: true });
    expect(auditOverflow(391, 390).ok).toBe(false);

    expect(auditTapTargets([{ label: 'a', width: 44, height: 44 }])).toMatchObject({ checked: 1, ok: true, minWidth: 44, minHeight: 44 });
    expect(auditTapTargets([{ label: 'a', width: 43.9, height: 44 }])).toMatchObject({ ok: false });
    expect(auditTapTargets([{ label: 'a', width: 44, height: 20 }]).failures).toHaveLength(1);
    expect(auditTapTargets([])).toMatchObject({ checked: 0, ok: true });
    expect(M10_TAP_TARGET_MIN_PX).toBe(44);

    expect(auditDisabledReasons([])).toMatchObject({ checked: 0, ok: true });
    expect(auditDisabledReasons([{ label: '继续', describedByIds: ['why'], reasonText: '缺少存档' }])).toMatchObject({ ok: true });
    const noDescribedBy = auditDisabledReasons([{ label: '继续', describedByIds: [], reasonText: '缺少存档' }]);
    expect(noDescribedBy.ok).toBe(false);
    expect(noDescribedBy.failures[0]?.problem).toContain('aria-describedby');
    const emptyReason = auditDisabledReasons([{ label: '继续', describedByIds: ['why'], reasonText: '   ' }]);
    expect(emptyReason.ok).toBe(false);
    const englishReason = auditDisabledReasons([{ label: '继续', describedByIds: ['why'], reasonText: 'NO_SAVE_FOUND' }]);
    expect(englishReason.ok).toBe(false);

    expect(findVisibleLeaks('忍者编年史 开始 世界种子 m10-ui-standard-1 第 0 月')).toEqual({ internalIds: [], errorCodes: [], matches: [], ok: true });
    const ids = findVisibleLeaks('world_1aa11ed7c0de 和 snapshot_abc123');
    expect(ids.ok).toBe(false);
    expect(ids.internalIds).toContain('world_1aa11ed7c0de');
    expect(findVisibleLeaks('m9.world.summary').internalIds).toEqual(['m9.world.summary']);
    expect(findVisibleLeaks('错误码 ROUTE_NO_SESSION 与 MOD_INVALID_JSON').errorCodes).toEqual(['ROUTE_NO_SESSION', 'MOD_INVALID_JSON']);
    expect(findVisibleLeaks('ROUTE_NO_SESSION').ok).toBe(false);
    // A plain English word or user seed is never flagged.
    expect(findVisibleLeaks('OK seed=my-seed_01 正常').ok).toBe(true);

    expect(auditFocusIndicator([{ label: 'skip', focusVisible: true, outlineStyle: 'solid', outlineWidth: 3, outlineColor: 'rgb(29, 47, 82)', backgroundColor: 'rgb(248, 250, 249)' }])).toMatchObject({ ok: true, visibleChecks: 1 });
    expect(auditFocusIndicator([{ label: 'x', focusVisible: true, outlineStyle: 'none', outlineWidth: 0, outlineColor: 'rgb(29, 47, 82)', backgroundColor: 'rgb(248, 250, 249)' }]).ok).toBe(false);
    expect(auditFocusIndicator([{ label: 'x', focusVisible: true, outlineStyle: 'solid', outlineWidth: 3, outlineColor: 'rgb(237, 176, 46)', backgroundColor: 'rgb(248, 250, 249)' }]).ok).toBe(false);
    expect(auditFocusIndicator([{ label: 'x', focusVisible: false, outlineStyle: 'solid', outlineWidth: 3, outlineColor: 'rgb(29, 47, 82)', backgroundColor: 'rgb(248, 250, 249)' }]).ok).toBe(false);

    expect(auditStateText([{ label: 'lock', text: '只读模式：写操作已禁用' }]).ok).toBe(true);
    expect(auditStateText([{ label: 'lock', text: '' }]).ok).toBe(false);
    expect(auditStateText([{ label: 'lock', text: 'LOCKED' }]).ok).toBe(false);

    const contrast = auditTextContrast([
      { label: 'h1', fg: 'rgb(24, 32, 46)', bg: 'rgb(248, 250, 249)' },
      { label: 'low', fg: 'rgb(237, 176, 46)', bg: 'rgb(248, 250, 249)' },
    ]);
    expect(contrast.ok).toBe(false);
    expect(contrast.failures.join(' ')).toContain('low');
    expect(contrast.samples[0]?.label).toBe('low');
    expect(contrast.minRatio).not.toBeNull();

    expect(auditErrorCounters({ consoleErrors: 0, pageErrors: 0, unhandledRejections: 0 })).toMatchObject({ ok: true });
    expect(auditErrorCounters({ consoleErrors: 1, pageErrors: 0, unhandledRejections: 0 }, ['boom'], [])).toMatchObject({ ok: false });
    expect(auditErrorCounters({ consoleErrors: 1, pageErrors: 0, unhandledRejections: 0 }, ['injected quota fault-injection'], ['fault-injection'])).toMatchObject({ ok: true });
    expect(auditErrorCounters({ consoleErrors: 0, pageErrors: 0, unhandledRejections: 1 }, [], [])).toMatchObject({ ok: false });

    fc.assert(
      fc.property(fc.array(fc.tuple(fc.string({ maxLength: 8 }), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 200 })), { maxLength: 12 }), (raw) => {
        const targets = raw.map(([label, width, height]) => ({ label, width, height }));
        const audit = auditTapTargets(targets);
        const anySmall = targets.some((target) => target.width < 44 || target.height < 44);
        expect(audit.ok).toBe(!anySmall);
        expect(audit.failures.length).toBe(targets.filter((target) => target.width < 44 || target.height < 44).length);
      }),
      { numRuns: 60 },
    );
  });

  it('[M10-C6A] resolves effective tap targets, busy advance triggers and render-error wording', () => {
    // A checkbox inside a ≥44px <label> has a clickable hit area equal to the label, not the bare 24px input.
    expect(effectiveTapTargetSize({ width: 24, height: 24 }, { width: 148, height: 44 })).toEqual({ width: 148, height: 44 });
    expect(effectiveTapTargetSize({ width: 24, height: 24 }, null)).toEqual({ width: 24, height: 24 });
    expect(effectiveTapTargetSize({ width: 60, height: 48 }, { width: 40, height: 44 })).toEqual({ width: 60, height: 48 });
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        (w, h, lw, lh) => {
          const merged = effectiveTapTargetSize({ width: w, height: h }, { width: lw, height: lh });
          expect(merged.width).toBe(Math.max(w, lw));
          expect(merged.height).toBe(Math.max(h, lh));
          expect(merged.width).toBeGreaterThanOrEqual(w);
          expect(merged.height).toBeGreaterThanOrEqual(h);
        },
      ),
      { numRuns: 60 },
    );

    // During busy, 取消推进 stays enabled on purpose; only advance-trigger controls must be disabled or 「正在…」.
    expect(isAdvanceTriggerLabel('取消推进')).toBe(false);
    expect(isAdvanceTriggerLabel('停止')).toBe(false);
    expect(isAdvanceTriggerLabel('推进 1 月')).toBe(true);
    expect(isAdvanceTriggerLabel('推进 12 月')).toBe(true);
    expect(isAdvanceTriggerLabel('推进指定月数')).toBe(true);
    expect(isAdvanceTriggerLabel('更多')).toBe(true);
    expect(isAdvanceTriggerLabel('继续')).toBe(false);
    fc.assert(
      fc.property(fc.string({ maxLength: 24 }), (prefix) => {
        if (/取消|停止/u.test(prefix)) return;
        expect(isAdvanceTriggerLabel(`${prefix}推进 1 月`)).toBe(true);
        expect(isAdvanceTriggerLabel(`${prefix}取消推进`)).toBe(false);
      }),
      { numRuns: 60 },
    );

    // Observed render-error boundary copy from the real shell run (M10-C6A): three parts must all be recognised.
    const observed = '页面出错页面渲染或组件运行出错，当前内容无法显示。页面错误本身不会写入存档；若刚提交过操作而结果尚未确认，请先导出或重载后再继续。可返回开始页（菜单）继续操作，或重试当前页；技术信息见折叠详情。返回开始页技术信息Error: injected render error (fault-injection)';
    expect(renderErrorPanelHasThreeParts(observed)).toBe(true);
    expect(renderErrorPanelHasThreeParts('页面出错')).toBe(false);
    expect(renderErrorPanelHasThreeParts('页面出错；若刚提交过操作而结果尚未确认，请先导出或重载后再继续。')).toBe(false);
    expect(renderErrorPanelHasThreeParts('页面错误本身不会写入存档。可返回开始页。')).toBe(false);
    fc.assert(
      fc.property(
        fc.constantFrom('页面出错', '发生未知错误'),
        fc.constantFrom('页面错误本身不会写入存档', '未改动任何数据', '数据状态无法确认', ''),
        fc.constantFrom('可返回开始页', '请重试', ''),
        (title, dataState, nextStep) => {
          const text = `${title}。${dataState}。${nextStep}。`;
          expect(renderErrorPanelHasThreeParts(text)).toBe(title.includes('页面出错') && dataState.length > 0 && nextStep.length > 0);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('[M10-C6A] aggregate common assertion A passes on valid DOM data and fails on every violated invariant', () => {
    const valid = evaluateCommonAssertionA(commonInput());
    expect(valid.ok).toBe(true);
    expect(valid.checks.map((check: { id: string }) => check.id)).toEqual([
      'overflow', 'tap-targets', 'disabled-reasons', 'visible-text', 'console-errors', 'focus-visible', 'state-text', 'contrast',
    ]);
    expect(valid.metrics).toMatchObject({
      scrollWidth: 1280,
      clientWidth: 1280,
      tapTargetsChecked: 2,
      minTapWidth: 64,
      minTapHeight: 44,
      disabledChecked: 1,
      contrastChecked: 2,
      consoleErrors: 0,
      pageErrors: 0,
      unhandledRejections: 0,
    });

    const cases: readonly { name: string; input: M10CommonInput; check: string }[] = [
      { name: 'overflow', input: commonInput({ overflow: { scrollWidth: 1290, clientWidth: 1280 } }), check: 'overflow' },
      { name: 'tap target', input: commonInput({ tapTargets: [{ label: 'tiny', width: 40, height: 44 }] }), check: 'tap-targets' },
      { name: 'disabled reason', input: commonInput({ disabledTargets: [{ label: '继续', describedByIds: [], reasonText: '' }] }), check: 'disabled-reasons' },
      { name: 'visible leak', input: commonInput({ visibleText: '世界 world_1aa11ed7c0de 已保存' }), check: 'visible-text' },
      { name: 'console error', input: commonInput({ counters: { consoleErrors: 1, pageErrors: 0, unhandledRejections: 0 }, errorMessages: ['boom'] }), check: 'console-errors' },
      { name: 'page error', input: commonInput({ counters: { consoleErrors: 0, pageErrors: 1, unhandledRejections: 0 }, errorMessages: ['page boom'] }), check: 'console-errors' },
      { name: 'unhandled rejection', input: commonInput({ counters: { consoleErrors: 0, pageErrors: 0, unhandledRejections: 1 }, errorMessages: ['rejected'] }), check: 'console-errors' },
      { name: 'focus', input: commonInput({ focusSamples: [] }), check: 'focus-visible' },
      { name: 'state text', input: commonInput({ stateIndicators: [{ label: 'x', text: '' }] }), check: 'state-text' },
      { name: 'contrast', input: commonInput({ contrastSamples: [{ label: 'bad', fg: 'rgb(200, 200, 200)', bg: 'rgb(248, 250, 249)' }] }), check: 'contrast' },
    ];
    for (const testCase of cases) {
      const result = evaluateCommonAssertionA(testCase.input);
      expect(result.ok, `${testCase.name} must fail common A`).toBe(false);
      expect(result.checks.find((check: { id: string }) => check.id === testCase.check)?.ok, testCase.name).toBe(false);
    }

    const whitelisted = evaluateCommonAssertionA(commonInput({
      counters: { consoleErrors: 1, pageErrors: 0, unhandledRejections: 0 },
      errorMessages: ['[14-quota] console.error: injected fault-injection quota'],
      errorWhitelist: ['fault-injection', 'injected'],
    }));
    expect(whitelisted.ok).toBe(true);
    expect(whitelisted.counters.allowed).toHaveLength(1);
  });

  it('[M10-C6A] builds report.json facts, summary line, exit code and manifest.md', () => {
    const passed = M10_ALLOWED_SCENARIO_IDS.map((id: string) => validScenarioResult(id));
    const allPass = reportWith(passed);
    expect(allPass.kind).toBe('m10-browser-smoke-report');
    expect(allPass.summary).toEqual({ pass: 14, fail: 0, total: 14, notApplicableChecks: 0 });
    expect(m10SummaryLine(allPass)).toBe('smoke:m10 PASS 14 FAIL 0');
    expect(reportExitCode(allPass)).toBe(0);
    const manifest = renderM10ManifestMarkdown(allPass);
    expect(manifest).toContain('smoke:m10 PASS 14 FAIL 0');
    expect(manifest).toContain('screenshots/s1-01-menu-empty-1280x900.png');
    expect(manifest).toContain('| 01 | 首次开始 |');
    expect(manifest).toContain('fault-injection');
    expect(manifest).toContain('未验证 (unverified)');
    for (const scenario of allPass.scenarios) {
      expect(manifest).toContain(`## ${scenario.id} ${scenario.title}`);
    }

    const failing = validScenarioResult('07', {
      result: 'fail',
      error: '导出未触发下载',
      assertions: [{ name: '导出触发真实浏览器下载', ok: false, detail: '未触发下载' }],
    });
    const mixed = reportWith([validScenarioResult('01'), failing, validScenarioResult('14')]);
    expect(mixed.summary).toEqual({ pass: 2, fail: 1, total: 3, notApplicableChecks: 0 });
    expect(m10SummaryLine(mixed)).toBe('smoke:m10 PASS 2 FAIL 1');
    expect(reportExitCode(mixed)).toBe(1);
    const mixedManifest = renderM10ManifestMarkdown(mixed);
    expect(mixedManifest).toContain('失败原因：导出未触发下载');
    expect(mixedManifest).toContain('导出未触发下载');
    expect(mixedManifest).toContain('## 07 新格式往返 — FAIL');
    expect(reportExitCode(reportWith([]))).toBe(1);

    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 14 }), (flags) => {
        const results = flags.map((ok, index) => validScenarioResult(M10_ALLOWED_SCENARIO_IDS[index]!, ok ? {} : { result: 'fail', error: 'failed' }));
        const report = reportWith(results);
        const failCount = flags.filter((ok) => !ok).length;
        expect(report.summary).toEqual({ pass: flags.length - failCount, fail: failCount, total: flags.length, notApplicableChecks: 0 });
        expect(m10SummaryLine(report)).toBe(`smoke:m10 PASS ${flags.length - failCount} FAIL ${failCount}`);
        expect(reportExitCode(report)).toBe(failCount === 0 ? 0 : 1);
      }),
      { numRuns: 40 },
    );
  });

  it('[M10-C6A] F4 applies N/A only to the exact (10, legacy-open, /legacy.html) presentation-check tuple', () => {
    expect(M10_LEGACY_ENTRY_PATHNAME).toBe('/legacy.html');
    expect(M10_COMMON_CHECK_IDS).toHaveLength(8);
    expect(M10_PRESENTATION_CHECK_IDS).toHaveLength(7);
    expect(M10_PRESENTATION_CHECK_IDS).not.toContain('console-errors');
    expect(M10_LEGACY_OPEN_NOT_APPLICABLE_REASON.trim().length).toBeGreaterThan(10);

    for (const id of M10_PRESENTATION_CHECK_IDS) {
      expect(m10CheckApplicability(id, LEGACY_OPEN_NOT_APPLICABLE_CONTEXT)).toEqual({
        applicable: false,
        reason: M10_LEGACY_OPEN_NOT_APPLICABLE_REASON,
      });
    }
    expect(m10CheckApplicability('console-errors', LEGACY_OPEN_NOT_APPLICABLE_CONTEXT)).toEqual({ applicable: true, reason: null });

    const notExact: readonly M10ApplicabilityContext[] = [
      { scenarioId: '10', state: 'legacy-confirm', pathname: '/legacy.html' },
      { scenarioId: '10', state: 'legacy-open', pathname: '/' },
      { scenarioId: '10', state: 'legacy-open', pathname: '/legacy.html/' },
      { scenarioId: '10', state: 'legacy-open', pathname: '/sub/legacy.html' },
      { scenarioId: '10', state: 'failed', pathname: '/legacy.html' },
      { scenarioId: '09', state: 'legacy-open', pathname: '/legacy.html' },
      { scenarioId: '11', state: 'legacy-open', pathname: '/legacy.html' },
    ];
    for (const context of notExact) {
      for (const id of M10_COMMON_CHECK_IDS) {
        expect(m10CheckApplicability(id, context), `${context.scenarioId}/${context.state}/${context.pathname}/${id}`)
          .toEqual({ applicable: true, reason: null });
      }
    }
    // Without a measured context nothing is ever N/A.
    for (const id of M10_COMMON_CHECK_IDS) {
      expect(m10CheckApplicability(id, undefined)).toEqual({ applicable: true, reason: null });
    }

    fc.assert(
      fc.property(
        fc.constantFrom(...M10_ALLOWED_SCENARIO_IDS),
        fc.constantFrom('legacy-open', 'legacy-confirm', 'menu-empty', 'failed'),
        fc.constantFrom('/legacy.html', '/', '/legacy.html/', '/other.html'),
        fc.constantFrom(...M10_COMMON_CHECK_IDS),
        (scenarioId, state, pathname, checkId) => {
          const decision = m10CheckApplicability(checkId, { scenarioId, state, pathname });
          const expectedNotApplicable = scenarioId === '10'
            && state === 'legacy-open'
            && pathname === M10_LEGACY_ENTRY_PATHNAME
            && M10_PRESENTATION_CHECK_IDS.includes(checkId);
          expect(decision.applicable).toBe(!expectedNotApplicable);
          expect(decision.reason).toBe(expectedNotApplicable ? M10_LEGACY_OPEN_NOT_APPLICABLE_REASON : null);
        },
      ),
      { numRuns: 120 },
    );
  });

  it('[M10-C6A] F4 keeps failing observations and never counts N/A checks as passed', () => {
    const failedObservations = commonInput({
      overflow: { scrollWidth: 1300, clientWidth: 1280 },
      tapTargets: [{ label: 'tiny', width: 40, height: 44 }],
      disabledTargets: [{ label: '继续', describedByIds: [], reasonText: '' }],
      visibleText: '忍者编年史 world_1aa11ed7c0de 已保存',
      focusSamples: [],
      stateIndicators: [{ label: 'x', text: '' }],
      contrastSamples: [{ label: 'bad', fg: 'rgb(200, 200, 200)', bg: 'rgb(248, 250, 249)' }],
      counters: { consoleErrors: 0, pageErrors: 0, unhandledRejections: 0 },
      errorMessages: [],
      errorWhitelist: [],
      applicability: LEGACY_OPEN_NOT_APPLICABLE_CONTEXT,
    });
    const result = evaluateCommonAssertionA(failedObservations);
    expect(result.checks).toHaveLength(8);
    // Raw observed result stays failed; only the applicable console gate is green.
    expect(result.ok).toBe(false);
    expect(result.applicableOk).toBe(true);
    expect(result.counts).toEqual({ passed: 1, failed: 0, notApplicable: 7 });
    for (const check of result.checks) {
      if (check.id === 'console-errors') {
        expect(check).toMatchObject({ applicable: true, reason: null, ok: true });
      } else {
        expect(check.applicable, check.id).toBe(false);
        expect(check.reason, check.id).toBe(M10_LEGACY_OPEN_NOT_APPLICABLE_REASON);
        expect(check.ok, check.id).toBe(false);
        expect(check.detail.length, check.id).toBeGreaterThan(0);
      }
    }
    expect(result.checks.find((check: { id: string }) => check.id === 'overflow')?.detail)
      .toContain('scrollWidth=1300 clientWidth=1280');
    expect(result.checks.find((check: { id: string }) => check.id === 'tap-targets')?.detail).toContain('40');
    expect(result.checks.find((check: { id: string }) => check.id === 'contrast')?.detail).toContain('minRatio');

    // The same measured failures on the new-shell legacy-confirm screen remain fully blocking.
    const confirm = evaluateCommonAssertionA({
      ...failedObservations,
      applicability: { scenarioId: '10', state: 'legacy-confirm', pathname: '/' },
    });
    expect(confirm.ok).toBe(false);
    expect(confirm.applicableOk).toBe(false);
    expect(confirm.counts).toEqual({ passed: 1, failed: 7, notApplicable: 0 });

    // Unwhitelisted console / pageerror / unhandledrejection stays blocking even in the N/A tuple.
    for (const counter of [
      { counters: { consoleErrors: 1, pageErrors: 0, unhandledRejections: 0 }, errorMessages: ['boom'] },
      { counters: { consoleErrors: 0, pageErrors: 1, unhandledRejections: 0 }, errorMessages: ['page boom'] },
      { counters: { consoleErrors: 0, pageErrors: 0, unhandledRejections: 1 }, errorMessages: ['rejected'] },
    ]) {
      const blocked = evaluateCommonAssertionA(commonInput({ ...counter, applicability: LEGACY_OPEN_NOT_APPLICABLE_CONTEXT }));
      expect(blocked.ok).toBe(false);
      expect(blocked.applicableOk).toBe(false);
      expect(blocked.counts).toEqual({ passed: 0, failed: 1, notApplicable: 7 });
      expect(blocked.checks.find((check: { id: string }) => check.id === 'console-errors'))
        .toMatchObject({ applicable: true, ok: false });
    }

    fc.assert(
      fc.property(
        fc.record({
          overflow: fc.boolean(),
          tapTargets: fc.boolean(),
          disabled: fc.boolean(),
          leaks: fc.boolean(),
          focus: fc.boolean(),
          stateText: fc.boolean(),
          contrast: fc.boolean(),
          consoleFail: fc.boolean(),
        }),
        (flags) => {
          const observedPassed = [flags.overflow, flags.tapTargets, flags.disabled, flags.leaks, flags.focus, flags.stateText, flags.contrast];
          const evaluated = evaluateCommonAssertionA(commonInput({
            overflow: flags.overflow ? { scrollWidth: 1280, clientWidth: 1280 } : { scrollWidth: 1300, clientWidth: 1280 },
            tapTargets: flags.tapTargets ? [{ label: 'ok', width: 44, height: 44 }] : [{ label: 'tiny', width: 40, height: 44 }],
            disabledTargets: flags.disabled
              ? [{ label: '继续', describedByIds: ['why'], reasonText: '尚无存档，请先新建' }]
              : [{ label: '继续', describedByIds: [], reasonText: '' }],
            visibleText: flags.leaks ? '忍者编年史 正常' : '忍者编年史 world_1aa11ed7c0de',
            focusSamples: flags.focus
              ? [{ label: 'skip', focusVisible: true, outlineStyle: 'solid', outlineWidth: 3, outlineColor: 'rgb(29, 47, 82)', backgroundColor: 'rgb(248, 250, 249)' }]
              : [],
            stateIndicators: flags.stateText ? [{ label: 's', text: '尚无打开的会话' }] : [{ label: 's', text: '' }],
            contrastSamples: flags.contrast
              ? [{ label: 'c', fg: 'rgb(24, 32, 46)', bg: 'rgb(248, 250, 249)' }]
              : [{ label: 'c', fg: 'rgb(200, 200, 200)', bg: 'rgb(248, 250, 249)' }],
            counters: flags.consoleFail
              ? { consoleErrors: 1, pageErrors: 0, unhandledRejections: 0 }
              : { consoleErrors: 0, pageErrors: 0, unhandledRejections: 0 },
            errorMessages: flags.consoleFail ? ['boom'] : [],
            applicability: LEGACY_OPEN_NOT_APPLICABLE_CONTEXT,
          }));
          expect(evaluated.counts.notApplicable).toBe(7);
          expect(evaluated.counts.failed).toBe(flags.consoleFail ? 1 : 0);
          expect(evaluated.applicableOk).toBe(!flags.consoleFail);
          expect(evaluated.ok).toBe(!flags.consoleFail && observedPassed.every(Boolean));
          expect(evaluated.checks.filter((check: { applicable: boolean; reason: string | null }) => !check.applicable && check.reason === M10_LEGACY_OPEN_NOT_APPLICABLE_REASON)).toHaveLength(7);
          // Observed ok is never rewritten: overflow ok mirrors the measured overflow decision.
          expect(evaluated.checks.find((check: { id: string }) => check.id === 'overflow')?.ok).toBe(flags.overflow);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('[M10-C6A] F4 reports N/A in JSON and Markdown with reasons and observed values without inflating PASS', () => {
    const legacyCommon = evaluateCommonAssertionA(commonInput({
      overflow: { scrollWidth: 1300, clientWidth: 1280 },
      tapTargets: [{ label: 'tiny', width: 40, height: 44 }],
      disabledTargets: [{ label: '继续', describedByIds: [], reasonText: '' }],
      visibleText: '忍者编年史 world_1aa11ed7c0de',
      focusSamples: [],
      stateIndicators: [{ label: 'x', text: '' }],
      contrastSamples: [{ label: 'bad', fg: 'rgb(200, 200, 200)', bg: 'rgb(248, 250, 249)' }],
      applicability: LEGACY_OPEN_NOT_APPLICABLE_CONTEXT,
    }));
    const base10 = validScenarioResult('10');
    const legacyScreenshots = base10.screenshots.map((shot: M10ScreenshotRecord) => (shot.state === 'legacy-open'
      ? { ...shot, pathname: M10_LEGACY_ENTRY_PATHNAME, common: legacyCommon }
      : shot));
    const scenario10: M10ScenarioResult = {
      ...base10,
      screenshots: legacyScreenshots,
      notApplicableChecks: countNotApplicableChecks(legacyScreenshots),
    };
    expect(scenario10.notApplicableChecks).toBe(14);
    expect(scenario10.screenshots.filter((shot: M10ScreenshotRecord) => shot.state === 'legacy-open').map((shot: M10ScreenshotRecord) => shot.viewport))
      .toEqual(['desktop', 'mobile']);

    const report = reportWith(M10_ALLOWED_SCENARIO_IDS.map((id: string) => (id === '10' ? scenario10 : validScenarioResult(id))));
    expect(report.summary).toEqual({ pass: 14, fail: 0, total: 14, notApplicableChecks: 14 });
    expect(m10SummaryLine(report)).toBe('smoke:m10 PASS 14 FAIL 0');
    expect(reportExitCode(report)).toBe(0);

    const json = JSON.parse(JSON.stringify(report)) as M10SmokeReport;
    const json10 = json.scenarios.find((scenario: M10ScenarioResult) => scenario.id === '10')!;
    expect(json10.notApplicableChecks).toBe(14);
    const jsonLegacy = json10.screenshots.filter((shot: M10ScreenshotRecord) => shot.state === 'legacy-open');
    expect(jsonLegacy).toHaveLength(2);
    for (const shot of jsonLegacy) {
      expect(shot.pathname).toBe('/legacy.html');
      expect(shot.common.ok).toBe(false);
      expect(shot.common.applicableOk).toBe(true);
      expect(shot.common.counts).toEqual({ passed: 1, failed: 0, notApplicable: 7 });
      expect(shot.common.checks).toHaveLength(8);
      for (const check of shot.common.checks) {
        if (check.id === 'console-errors') {
          expect(check).toMatchObject({ applicable: true, reason: null, ok: true });
        } else {
          expect(check.applicable, check.id).toBe(false);
          expect(check.reason, check.id).toBe(M10_LEGACY_OPEN_NOT_APPLICABLE_REASON);
          expect(check.ok, check.id).toBe(false);
        }
      }
      expect(shot.common.checks.find((check: { id: string }) => check.id === 'overflow')?.detail).toContain('scrollWidth=1300');
    }

    const manifest = renderM10ManifestMarkdown(report);
    expect(manifest).toContain('smoke:m10 PASS 14 FAIL 0');
    expect(manifest).toContain('不适用检查（N/A，单列、不计入 PASS）：14');
    expect(manifest).toContain('legacy-open 1280x900 逐项检查适用性');
    expect(manifest).toContain('legacy-open 390x844 逐项检查适用性');
    expect(manifest).toContain('| overflow | not applicable | false |');
    expect(manifest).toContain(M10_LEGACY_OPEN_NOT_APPLICABLE_REASON);
    expect(manifest).toContain('scrollWidth=1300 clientWidth=1280');
    expect(manifest).toContain('| console-errors | applicable | true |');
    // New-shell legacy-confirm stays 8/8 applicable and passed; scenario 10 row counts only real assertions.
    expect(manifest).toContain('| legacy-confirm | 1280x900 | `screenshots/s1-10-legacy-confirm-1280x900.png` | 8/8 | 0 |');
    const row10 = manifest.split('\n').find((line) => line.startsWith('| 10 |'))!;
    expect(row10).toContain('| PASS |');
    expect(row10).toContain('| 14 |');
    expect(row10).toContain('| 1/1 |');
    expect(m10SummaryLine(report)).not.toContain('PASS 14+');
  });

  it('[M10-C6A] F4 refuses forged or unexplained N/A records and missing screenshots', () => {
    const legacyCommon = evaluateCommonAssertionA(commonInput({
      overflow: { scrollWidth: 1300, clientWidth: 1280 },
      tapTargets: [{ label: 'tiny', width: 40, height: 44 }],
      applicability: LEGACY_OPEN_NOT_APPLICABLE_CONTEXT,
    }));
    const base10 = validScenarioResult('10');
    const withScenario10 = (scenario: M10ScenarioResult): M10SmokeReport => reportWith(
      M10_ALLOWED_SCENARIO_IDS.map((id: string) => (id === '10' ? scenario : validScenarioResult(id))),
    );

    // N/A observations on the new-shell legacy-confirm screen are refused.
    const forgedConfirmShots = base10.screenshots.map((shot: M10ScreenshotRecord) => (shot.state === 'legacy-confirm'
      ? { ...shot, pathname: M10_LEGACY_ENTRY_PATHNAME, common: legacyCommon }
      : shot));
    expect(() => withScenario10({
      ...base10,
      screenshots: forgedConfirmShots,
      notApplicableChecks: countNotApplicableChecks(forgedConfirmShots),
    })).toThrow(/not applicable/iu);

    // N/A on legacy-open with a non-legacy pathname is refused.
    const forgedPathShots = base10.screenshots.map((shot: M10ScreenshotRecord) => (shot.state === 'legacy-open'
      ? { ...shot, pathname: '/', common: legacyCommon }
      : shot));
    expect(() => withScenario10({
      ...base10,
      screenshots: forgedPathShots,
      notApplicableChecks: countNotApplicableChecks(forgedPathShots),
    })).toThrow(/not applicable/iu);

    // N/A data placed on another scenario is refused.
    const base11 = validScenarioResult('11');
    const forged11Shots = base11.screenshots.map((shot: M10ScreenshotRecord, index: number) => (index === 0
      ? { ...shot, state: 'legacy-open', pathname: M10_LEGACY_ENTRY_PATHNAME, common: legacyCommon }
      : shot));
    expect(() => reportWith(M10_ALLOWED_SCENARIO_IDS.map((id: string) => (id === '11'
      ? { ...base11, screenshots: forged11Shots, notApplicableChecks: countNotApplicableChecks(forged11Shots) }
      : validScenarioResult(id))))).toThrow(/not applicable/iu);

    // console-errors can never be marked not applicable.
    const allowedCommon = evaluateCommonAssertionA(commonInput());
    const consoleNaCommon = {
      ...allowedCommon,
      checks: allowedCommon.checks.map((check: { id: string; applicable: boolean; reason: string | null }) => (check.id === 'console-errors'
        ? { ...check, applicable: false, reason: M10_LEGACY_OPEN_NOT_APPLICABLE_REASON }
        : check)),
      counts: { passed: 7, failed: 0, notApplicable: 1 },
    } as unknown as ReturnType<typeof evaluateCommonAssertionA>;
    const consoleNaShots = base10.screenshots.map((shot: M10ScreenshotRecord) => (shot.state === 'legacy-open'
      ? { ...shot, pathname: M10_LEGACY_ENTRY_PATHNAME, common: consoleNaCommon }
      : shot));
    expect(() => withScenario10({
      ...base10,
      screenshots: consoleNaShots,
      notApplicableChecks: countNotApplicableChecks(consoleNaShots),
    })).toThrow(/not applicable/iu);

    // N/A without a non-empty reason is refused (never a silent skip).
    const unreasonedCommon = {
      ...legacyCommon,
      checks: legacyCommon.checks.map((check: { applicable: boolean }) => (check.applicable ? check : { ...check, reason: '   ' })),
    } as unknown as ReturnType<typeof evaluateCommonAssertionA>;
    const unreasonedShots = base10.screenshots.map((shot: M10ScreenshotRecord) => (shot.state === 'legacy-open'
      ? { ...shot, pathname: M10_LEGACY_ENTRY_PATHNAME, common: unreasonedCommon }
      : shot));
    expect(() => withScenario10({
      ...base10,
      screenshots: unreasonedShots,
      notApplicableChecks: countNotApplicableChecks(unreasonedShots),
    })).toThrow(/not applicable/iu);

    // A missing screenshot can never be hidden behind N/A counts; it is reported as missing.
    const partial = base10.screenshots.filter((shot: M10ScreenshotRecord) => !(shot.state === 'legacy-open' && shot.viewport === 'mobile'));
    expect(missingM10ScreenshotKeys('10', partial)).toEqual(['legacy-open@mobile']);
    expect(missingM10ScreenshotKeys('10', base10.screenshots)).toEqual([]);
    expect(missingM10ScreenshotKeys('01', base10.screenshots)).toContain('menu-empty@desktop');
    expect(missingM10ScreenshotKeys('09', base10.screenshots)).toContain('more-open@tablet');
    fc.assert(
      fc.property(fc.constantFrom(...M10_ALLOWED_SCENARIO_IDS), (id) => {
        const full = validScenarioResult(id).screenshots.map((shot: M10ScreenshotRecord) => ({ state: shot.state, viewport: shot.viewport }));
        expect(missingM10ScreenshotKeys(id, full)).toEqual([]);
        expect(missingM10ScreenshotKeys(id, full.slice(1)).length).toBeGreaterThan(0);
      }),
      { numRuns: 40 },
    );
  });

  it('[M10-C6A] accepts only empty or #/menu as the default entry hash (fresh-profile preflight stays on the start page)', () => {
    expect(isM10DefaultEntryHash('')).toBe(true);
    expect(isM10DefaultEntryHash('#/menu')).toBe(true);
    for (const other of ['#/game/home', '#/game/settings', '#/new', '#/menu/', '#/menu?x=1', '#', 'menu']) {
      expect(isM10DefaultEntryHash(other), other).toBe(false);
    }
    fc.assert(
      fc.property(fc.string({ maxLength: 32 }), (hash) => {
        expect(isM10DefaultEntryHash(hash)).toBe(hash === '' || hash === '#/menu');
      }),
      { numRuns: 60 },
    );
  });

  it('[M10-SMOKE-FIX-05] treats an unfinished chronicle read as pending and waits instead of advancing (race)', async () => {
    expect(M10_CHRONICLE_SETTLE_POLL_MS).toBe(200);
    expect(M10_CHRONICLE_SETTLE_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    expect(M10_CHRONICLE_SETTLE_MAX_POLLS).toBe(Math.ceil(M10_CHRONICLE_SETTLE_TIMEOUT_MS / M10_CHRONICLE_SETTLE_POLL_MS));

    // Probe mapping: a loading skeleton or a list-state none window is pending, never a settled empty list.
    expect(m10ChronicleObservation(chronicleProbe({ rows: 3, skeleton: true }))).toEqual({ kind: 'rows', rows: 3 });
    expect(m10ChronicleObservation(chronicleProbe({ skeleton: true }))).toEqual({ kind: 'pending' });
    expect(m10ChronicleObservation(chronicleProbe({ settledEmpty: true }))).toEqual({ kind: 'empty' });
    expect(m10ChronicleObservation(chronicleProbe())).toEqual({ kind: 'pending' });
    expect(m10ChronicleObservation(chronicleProbe({ error: true }))).toEqual({ kind: 'error' });

    // Race: the first two probes still show the read skeleton; neither may advance the month.
    const race = await runNarrativePolicy([
      [chronicleProbe({ skeleton: true }), chronicleProbe({ skeleton: true }), chronicleProbe({ rows: 2 })],
    ]);
    expect(race.result).toEqual({ status: 'done', rows: 2, monthsAdvanced: 0, probes: 3 });
    expect(race.openedRounds).toBe(1);
    expect(race.advances).toBe(0);
    expect(race.sleeps).toEqual([M10_CHRONICLE_SETTLE_POLL_MS, M10_CHRONICLE_SETTLE_POLL_MS]);

    // Race: rows 0 without a settled-empty marker (listState === 'none') is pending as well.
    const neverSettled = await runNarrativePolicy([
      Array.from({ length: M10_CHRONICLE_SETTLE_MAX_POLLS }, () => chronicleProbe()),
    ]);
    expect(neverSettled.result).toEqual({
      status: 'failed',
      reason: 'settle-timeout',
      monthsAdvanced: 0,
      probes: M10_CHRONICLE_SETTLE_MAX_POLLS,
    });
    expect(neverSettled.advances).toBe(0);
    expect(neverSettled.sleeps).toHaveLength(M10_CHRONICLE_SETTLE_MAX_POLLS - 1);
    expect(neverSettled.sleeps.every((ms: number) => ms === M10_CHRONICLE_SETTLE_POLL_MS)).toBe(true);
  });

  it('[M10-SMOKE-FIX-05] checks month 3 after the third advance before failing (off-by-one)', async () => {
    expect(M10_NARRATIVE_EVENT_MAX_ADVANCES).toBe(3);
    const actionAt = (
      observation: M10NarrativeObservation,
      monthsAdvanced: number,
      polls = 1,
    ): ReturnType<typeof m10NextNarrativeEventAction> => m10NextNarrativeEventAction(observation, { monthsAdvanced, polls });
    expect(actionAt({ kind: 'empty' }, 0)).toEqual({ kind: 'advance', nextMonth: 1 });
    expect(actionAt({ kind: 'empty' }, 1)).toEqual({ kind: 'advance', nextMonth: 2 });
    expect(actionAt({ kind: 'empty' }, 2)).toEqual({ kind: 'advance', nextMonth: 3 });
    expect(actionAt({ kind: 'empty' }, 3)).toEqual({ kind: 'fail', reason: 'exhausted' });
    expect(actionAt({ kind: 'pending' }, 0, 1)).toEqual({ kind: 'wait' });
    expect(actionAt({ kind: 'pending' }, 3, M10_CHRONICLE_SETTLE_MAX_POLLS - 1)).toEqual({ kind: 'wait' });
    expect(actionAt({ kind: 'pending' }, 0, M10_CHRONICLE_SETTLE_MAX_POLLS)).toEqual({ kind: 'fail', reason: 'settle-timeout' });
    expect(actionAt({ kind: 'rows', rows: 4 }, 3)).toEqual({ kind: 'done', rows: 4 });
    expect(actionAt({ kind: 'error' }, 0)).toEqual({ kind: 'fail', reason: 'read-error' });

    // Off-by-one: events first appear in the third advanced month (month 3) and must succeed.
    const month3 = await runNarrativePolicy([
      [chronicleProbe({ settledEmpty: true })],
      [chronicleProbe({ settledEmpty: true })],
      [chronicleProbe({ settledEmpty: true })],
      [chronicleProbe({ rows: 1 })],
    ]);
    expect(month3.result).toEqual({ status: 'done', rows: 1, monthsAdvanced: 3, probes: 4 });
    expect(month3.openedRounds).toBe(4);
    expect(month3.advances).toBe(3);

    // Truly empty through month 3: fail only after the month 3 check, never before.
    const exhausted = await runNarrativePolicy([
      [chronicleProbe({ settledEmpty: true })],
      [chronicleProbe({ settledEmpty: true })],
      [chronicleProbe({ settledEmpty: true })],
      [chronicleProbe({ settledEmpty: true })],
    ]);
    expect(exhausted.result).toEqual({ status: 'failed', reason: 'exhausted', monthsAdvanced: 3, probes: 4 });
    expect(exhausted.openedRounds).toBe(4);
    expect(exhausted.advances).toBe(3);

    const readError = await runNarrativePolicy([[chronicleProbe({ error: true })]]);
    expect(readError.result).toEqual({ status: 'failed', reason: 'read-error', monthsAdvanced: 0, probes: 1 });
    expect(readError.advances).toBe(0);
  });

  it('[M10-SMOKE-FIX-05] observation property: skeleton / list-none windows stay pending instead of looking empty', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (rows, skeleton, settledEmpty, error) => {
          const observation = m10ChronicleObservation({ rows, skeleton, settledEmpty, error });
          if (rows > 0) expect(observation).toEqual({ kind: 'rows', rows });
          else if (error) expect(observation).toEqual({ kind: 'error' });
          else if (skeleton) expect(observation).toEqual({ kind: 'pending' });
          else if (settledEmpty) expect(observation).toEqual({ kind: 'empty' });
          else expect(observation).toEqual({ kind: 'pending' });
        },
      ),
      { numRuns: 100 },
    );
  });

  it('[M10-SMOKE-FIX-05] action property: bounded wait, never advance before a settled empty list, check months 0..3', () => {
    const observationArb: fc.Arbitrary<M10NarrativeObservation> = fc.oneof(
      fc.integer({ min: 1, max: 100 }).map((rows) => ({ kind: 'rows', rows } as const)),
      fc.constant({ kind: 'empty' } as const),
      fc.constant({ kind: 'pending' } as const),
      fc.constant({ kind: 'error' } as const),
    );
    fc.assert(
      fc.property(
        observationArb,
        fc.integer({ min: 0, max: M10_NARRATIVE_EVENT_MAX_ADVANCES }),
        fc.integer({ min: 0, max: M10_CHRONICLE_SETTLE_MAX_POLLS + 2 }),
        (observation, monthsAdvanced, polls) => {
          const action = m10NextNarrativeEventAction(observation, { monthsAdvanced, polls });
          if (observation.kind === 'rows') {
            expect(action).toEqual({ kind: 'done', rows: observation.rows });
          } else if (observation.kind === 'error') {
            expect(action).toEqual({ kind: 'fail', reason: 'read-error' });
          } else if (observation.kind === 'pending') {
            if (polls >= M10_CHRONICLE_SETTLE_MAX_POLLS) expect(action).toEqual({ kind: 'fail', reason: 'settle-timeout' });
            else expect(action).toEqual({ kind: 'wait' });
            // The race guard: an unfinished read can never advance a month or declare success.
            expect(action.kind).not.toBe('advance');
            expect(action.kind).not.toBe('done');
          } else if (monthsAdvanced >= M10_NARRATIVE_EVENT_MAX_ADVANCES) {
            expect(action).toEqual({ kind: 'fail', reason: 'exhausted' });
          } else {
            expect(action).toEqual({ kind: 'advance', nextMonth: monthsAdvanced + 1 });
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('[M10-SMOKE-FIX-05] policy property: for any settle delays and first-event month, exactly months 0..3 are checked', async () => {
    const delayArb = fc.oneof(
      fc.constant(0),
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: M10_CHRONICLE_SETTLE_MAX_POLLS - 2, max: M10_CHRONICLE_SETTLE_MAX_POLLS }),
    );
    const narrativeCaseArb = fc.record({
      // 0..3 = first month with events; 4 = no events through month 3.
      eventMonth: fc.constantFrom(0, 1, 2, 3, 4),
      delays: fc.array(delayArb, {
        minLength: M10_NARRATIVE_EVENT_MAX_ADVANCES + 1,
        maxLength: M10_NARRATIVE_EVENT_MAX_ADVANCES + 1,
      }),
      rows: fc.integer({ min: 1, max: 20 }),
    });
    await fc.assert(
      fc.asyncProperty(narrativeCaseArb, async ({ eventMonth, delays, rows }) => {
        const script = delays.map((delay, month) => {
          const pending = Array.from({ length: delay }, () => chronicleProbe({ skeleton: true }));
          const settled = month === eventMonth
            ? chronicleProbe({ rows })
            : chronicleProbe({ settledEmpty: true });
          return [...pending, settled];
        });
        const expected = expectedNarrativeOutcome(eventMonth, delays, rows);
        const run = await runNarrativePolicy(script);
        expect(run.result).toEqual(expected);
        expect(run.advances).toBe(expected.monthsAdvanced);
        expect(run.openedRounds).toBe(expected.monthsAdvanced + 1);
        expect(run.sleeps).toHaveLength(expected.probes - (expected.monthsAdvanced + 1));
        expect(run.sleeps.every((ms: number) => ms === M10_CHRONICLE_SETTLE_POLL_MS)).toBe(true);
      }),
      { numRuns: 80 },
    );
  });

  it('[M10-SMOKE-FIX-02] treats a stale enabled button as pending and re-reads until the empty-seed state lands (race)', async () => {
    expect(M10_NEW_CREATE_SETTLE_POLL_MS).toBe(100);
    expect(M10_NEW_CREATE_SETTLE_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
    expect(M10_NEW_CREATE_SETTLE_MAX_POLLS).toBe(Math.ceil(M10_NEW_CREATE_SETTLE_TIMEOUT_MS / M10_NEW_CREATE_SETTLE_POLL_MS));

    const blocked = satisfiedNewCreateProbe('blocked-empty-seed');
    const stale = staleNewCreateProbe('blocked-empty-seed');

    // Race: right after #new-seed is cleared the first two reads still show the pre-render enabled button.
    const race = await runNewCreateSettle('blocked-empty-seed', [stale, stale, blocked]);
    expect(race.result).toEqual({ status: 'done', probe: blocked, polls: 3 });
    expect(race.sleeps).toEqual([M10_NEW_CREATE_SETTLE_POLL_MS, M10_NEW_CREATE_SETTLE_POLL_MS]);

    // The same guard covers restoring the seed (the enabled button arrives one render later).
    const ready = satisfiedNewCreateProbe('ready-with-seed');
    const readyRun = await runNewCreateSettle('ready-with-seed', [staleNewCreateProbe('ready-with-seed'), ready]);
    expect(readyRun.result).toEqual({ status: 'done', probe: ready, polls: 2 });
    expect(readyRun.sleeps).toEqual([M10_NEW_CREATE_SETTLE_POLL_MS]);

    // Never re-rendered: bounded wait, never an unbounded loop, and the stale state is returned for the failing assertion.
    const never = await runNewCreateSettle('blocked-empty-seed', [stale]);
    expect(never.result).toEqual({ status: 'timeout', probe: stale, polls: M10_NEW_CREATE_SETTLE_MAX_POLLS });
    expect(never.sleeps).toHaveLength(M10_NEW_CREATE_SETTLE_MAX_POLLS - 1);
    expect(never.sleeps.every((ms: number) => ms === M10_NEW_CREATE_SETTLE_POLL_MS)).toBe(true);

    expect(m10NextNewCreateSettleAction(blocked, 'blocked-empty-seed', 1)).toEqual({ kind: 'done' });
    expect(m10NextNewCreateSettleAction(stale, 'blocked-empty-seed', 1)).toEqual({ kind: 'wait' });
    expect(m10NextNewCreateSettleAction(stale, 'blocked-empty-seed', M10_NEW_CREATE_SETTLE_MAX_POLLS - 1)).toEqual({ kind: 'wait' });
    expect(m10NextNewCreateSettleAction(stale, 'blocked-empty-seed', M10_NEW_CREATE_SETTLE_MAX_POLLS)).toEqual({ kind: 'timeout' });

    // The original assertion strength is kept: enabled / missing aria-describedby / non-seed reason all fail.
    expect(m10NewCreateProbeSatisfies(blocked, 'blocked-empty-seed')).toBe(true);
    expect(m10NewCreateProbeSatisfies(newCreateProbe({ disabled: false }), 'blocked-empty-seed')).toBe(false);
    expect(m10NewCreateProbeSatisfies(newCreateProbe({ disabled: true }), 'blocked-empty-seed')).toBe(false);
    expect(m10NewCreateProbeSatisfies(newCreateProbe({ disabled: true, describedByIds: ['new-create-reason'], reasonText: '' }), 'blocked-empty-seed')).toBe(false);
    expect(m10NewCreateProbeSatisfies(newCreateProbe({ disabled: true, describedByIds: ['new-create-reason'], reasonText: '请填写世界名称（1..40 个字符）。' }), 'blocked-empty-seed')).toBe(false);
    expect(m10NewCreateProbeSatisfies(blocked, 'ready-with-seed')).toBe(false);
    expect(m10NewCreateProbeSatisfies(ready, 'ready-with-seed')).toBe(true);
    expect(m10NewCreateProbeSatisfies(newCreateProbe({ found: false }), 'ready-with-seed')).toBe(false);
    expect(m10NewCreateProbeSatisfies(newCreateProbe({ found: false }), 'blocked-empty-seed')).toBe(false);
  });

  it('[M10-SMOKE-FIX-02] predicate property: a stale (enabled or reason-less) button never satisfies the empty-seed guard', () => {
    const probeArb: fc.Arbitrary<M10NewCreateProbe> = fc.record({
      found: fc.boolean(),
      disabled: fc.boolean(),
      describedByIds: fc.array(fc.constantFrom('new-create-reason', 'new-seed-error'), { maxLength: 3 }),
      reasonText: fc.oneof(
        fc.string({ maxLength: 24 }),
        fc.string({ maxLength: 12 }).map((text) => `请填写${text}种子（1..128 个字符）。`),
        fc.constant('world seed missing'),
      ),
    });
    fc.assert(
      fc.property(
        probeArb,
        fc.constantFrom<M10NewCreateExpectation>('blocked-empty-seed', 'ready-with-seed'),
        (probe, expectation) => {
          const expected = expectation === 'ready-with-seed'
            ? probe.found && !probe.disabled
            : probe.found && probe.disabled && probe.describedByIds.length > 0 && /种子|seed/u.test(probe.reasonText);
          expect(m10NewCreateProbeSatisfies(probe, expectation)).toBe(expected);
          if (expectation === 'blocked-empty-seed' && probe.disabled
            && (probe.describedByIds.length === 0 || !/种子|seed/u.test(probe.reasonText))) {
            expect(m10NewCreateProbeSatisfies(probe, expectation)).toBe(false);
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it('[M10-SMOKE-FIX-02] settle property: for any number of stale reads, the wait stays bounded and never satisfies early', async () => {
    const expectationArb = fc.constantFrom<M10NewCreateExpectation>('blocked-empty-seed', 'ready-with-seed');
    const delayArb = fc.oneof(
      fc.constant(0),
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: M10_NEW_CREATE_SETTLE_MAX_POLLS - 2, max: M10_NEW_CREATE_SETTLE_MAX_POLLS + 2 }),
    );
    await fc.assert(
      fc.asyncProperty(expectationArb, delayArb, async (expectation, delay) => {
        const stale = staleNewCreateProbe(expectation);
        const satisfied = satisfiedNewCreateProbe(expectation);
        const script = [...Array.from({ length: delay }, () => stale), satisfied];
        const run = await runNewCreateSettle(expectation, script);
        if (delay >= M10_NEW_CREATE_SETTLE_MAX_POLLS) {
          expect(run.result).toEqual({ status: 'timeout', probe: stale, polls: M10_NEW_CREATE_SETTLE_MAX_POLLS });
          expect(run.sleeps).toHaveLength(M10_NEW_CREATE_SETTLE_MAX_POLLS - 1);
        } else {
          expect(run.result).toEqual({ status: 'done', probe: satisfied, polls: delay + 1 });
          expect(run.sleeps).toHaveLength(delay);
        }
        expect(run.sleeps.every((ms: number) => ms === M10_NEW_CREATE_SETTLE_POLL_MS)).toBe(true);
      }),
      { numRuns: 80 },
    );
  });

  it('[M10-SMOKE-FIX-14] re-reads the restored menu until the saved world is back instead of failing on the first stale read (race)', async () => {
    expect(M10_RESTORED_MENU_SETTLE_POLL_MS).toBe(100);
    expect(M10_RESTORED_MENU_SETTLE_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
    expect(M10_RESTORED_MENU_SETTLE_MAX_POLLS).toBe(Math.ceil(M10_RESTORED_MENU_SETTLE_TIMEOUT_MS / M10_RESTORED_MENU_SETTLE_POLL_MS));

    // The old single read right after reload could still see the pre-catalog landing text.
    expect(m10RestoredMenuSatisfies(RESTORED_MENU_STALE_TEXT)).toBe(false);
    const race = await runRestoredMenuSettle([RESTORED_MENU_STALE_TEXT, RESTORED_MENU_STALE_TEXT, RESTORED_MENU_SATISFIED_TEXT]);
    expect(race.result).toEqual({ status: 'done', menu: RESTORED_MENU_SATISFIED_TEXT, polls: 3 });
    expect(race.sleeps).toEqual([M10_RESTORED_MENU_SETTLE_POLL_MS, M10_RESTORED_MENU_SETTLE_POLL_MS]);

    // Never restored: bounded wait and the failing menu is returned for the failing assertion.
    const never = await runRestoredMenuSettle([RESTORED_MENU_STALE_TEXT]);
    expect(never.result).toEqual({ status: 'timeout', menu: RESTORED_MENU_STALE_TEXT, polls: M10_RESTORED_MENU_SETTLE_MAX_POLLS });
    expect(never.sleeps).toHaveLength(M10_RESTORED_MENU_SETTLE_MAX_POLLS - 1);
    expect(never.sleeps.every((ms: number) => ms === M10_RESTORED_MENU_SETTLE_POLL_MS)).toBe(true);

    // Original assertion strength kept: the restored menu must include the full saved world name.
    expect(m10RestoredMenuSatisfies(RESTORED_MENU_SATISFIED_TEXT)).toBe(true);
    expect(m10RestoredMenuSatisfies('')).toBe(false);
    expect(m10RestoredMenuSatisfies('冒烟')).toBe(false);
    expect(m10RestoredMenuSatisfies('世界')).toBe(false);
    expect(m10RestoredMenuSatisfies('页面出错 冒烟')).toBe(false);

    expect(m10NextRestoredMenuSettleAction(RESTORED_MENU_SATISFIED_TEXT, 1)).toEqual({ kind: 'done' });
    expect(m10NextRestoredMenuSettleAction(RESTORED_MENU_STALE_TEXT, 1)).toEqual({ kind: 'wait' });
    expect(m10NextRestoredMenuSettleAction(RESTORED_MENU_STALE_TEXT, M10_RESTORED_MENU_SETTLE_MAX_POLLS - 1)).toEqual({ kind: 'wait' });
    expect(m10NextRestoredMenuSettleAction(RESTORED_MENU_STALE_TEXT, M10_RESTORED_MENU_SETTLE_MAX_POLLS)).toEqual({ kind: 'timeout' });
  });

  it('[M10-SMOKE-FIX-14] predicate property: restored menu satisfies iff it contains the saved world name 冒烟世界', () => {
    const textArb = fc.oneof(
      fc.string({ maxLength: 40 }).map((text) => text.replaceAll('冒烟世界', '冒烟')),
      fc.string({ maxLength: 20 }).map((text) => `${text}冒烟${text}`),
      fc.string({ maxLength: 20 }).map((text) => `${text}世界冒烟${text}`),
      fc.string({ maxLength: 20 }).map((text) => `${text}冒烟世界${text}`),
    );
    fc.assert(
      fc.property(textArb, (text) => {
        expect(m10RestoredMenuSatisfies(text)).toBe(text.includes('冒烟世界'));
      }),
      { numRuns: 150 },
    );
  });

  it('[M10-SMOKE-FIX-14] settle property: delayed restoration converges, missing restoration stays bounded', async () => {
    const delayArb = fc.oneof(
      fc.constant(0),
      fc.integer({ min: 1, max: 5 }),
      fc.integer({ min: M10_RESTORED_MENU_SETTLE_MAX_POLLS - 2, max: M10_RESTORED_MENU_SETTLE_MAX_POLLS + 2 }),
    );
    const staleArb = fc.string({ maxLength: 30 }).map((text) => text.replaceAll('冒烟世界', '冒烟'));
    await fc.assert(
      fc.asyncProperty(delayArb, staleArb, fc.string({ maxLength: 30 }), async (delay, stale, suffix) => {
        const satisfied = `${suffix}冒烟世界${suffix}`;
        const script = [...Array.from({ length: delay }, () => stale), satisfied];
        const run = await runRestoredMenuSettle(script);
        if (delay >= M10_RESTORED_MENU_SETTLE_MAX_POLLS) {
          expect(run.result).toEqual({ status: 'timeout', menu: stale, polls: M10_RESTORED_MENU_SETTLE_MAX_POLLS });
          expect(run.sleeps).toHaveLength(M10_RESTORED_MENU_SETTLE_MAX_POLLS - 1);
        } else {
          expect(run.result).toEqual({ status: 'done', menu: satisfied, polls: delay + 1 });
          expect(run.sleeps).toHaveLength(delay);
        }
        expect(run.sleeps.every((ms: number) => ms === M10_RESTORED_MENU_SETTLE_POLL_MS)).toBe(true);
        expect(m10RestoredMenuSatisfies(run.result.menu)).toBe(run.result.status === 'done');
      }),
      { numRuns: 80 },
    );
  });
});
