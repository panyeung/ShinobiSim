/**
 * M11 browser smoke scenario catalogue (docs/M11_TEST_PLAN.md §3).
 *
 * Single source for the 26 scenario ids B01..B26, their evidence sources, the
 * viewport matrix and whether a driver is implemented in `tools/m11-browser-smoke.mts`.
 * T1 registers every id and implements the first wave B01–B09; B10–B26 are
 * explicitly `planned` (second wave T2) so a run can never silently skip them.
 */
import type { M11RouteId } from './route-hashes';

export type M11ScenarioId =
  | 'B01' | 'B02' | 'B03' | 'B04' | 'B05' | 'B06' | 'B07'
  | 'B08' | 'B09' | 'B10' | 'B11' | 'B12' | 'B13' | 'B14'
  | 'B15' | 'B16' | 'B17' | 'B18' | 'B19' | 'B20' | 'B21'
  | 'B22' | 'B23' | 'B24' | 'B25' | 'B26';

export const M11_ALLOWED_SCENARIO_IDS: readonly M11ScenarioId[] = Object.freeze([
  'B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B09',
  'B10', 'B11', 'B12', 'B13', 'B14', 'B15', 'B16', 'B17', 'B18', 'B19',
  'B20', 'B21', 'B22', 'B23', 'B24', 'B25', 'B26',
] as const);

/** Evidence source labels from M11_TEST_PLAN §1 (never a replacement for natural evidence). */
export const M11_EVIDENCE_SOURCES = Object.freeze([
  'natural', 'sandbox', 'staged', 'fault-injection',
] as const);

export type M11EvidenceSource = (typeof M11_EVIDENCE_SOURCES)[number];

export type M11ViewportKey = 'desktop' | 'mobile' | 'tablet';

export interface M11ViewportSpec {
  readonly key: M11ViewportKey;
  readonly width: number;
  readonly height: number;
}

export const M11_VIEWPORTS: Readonly<Record<M11ViewportKey, M11ViewportSpec>> = Object.freeze({
  desktop: { key: 'desktop', width: 1280, height: 900 },
  mobile: { key: 'mobile', width: 390, height: 844 },
  tablet: { key: 'tablet', width: 768, height: 1024 },
});

/** 1280x900 and 390x844 are mandatory for every scenario; 768x1024 covers 01/03/08/12. */
export const M11_REQUIRED_VIEWPORT_KEYS: readonly M11ViewportKey[] = Object.freeze(['desktop', 'mobile'] as const);
export const M11_TABLET_SCENARIO_IDS: readonly M11ScenarioId[] = Object.freeze([
  'B01', 'B03', 'B08', 'B12',
] as const);

export type M11DriverStatus = 'implemented' | 'planned';

export interface M11ScreenSpec {
  readonly state: string;
  /** Overrides the scenario viewport matrix for one screenshot point. */
  readonly viewports?: readonly M11ViewportKey[];
}

export interface M11ScenarioSpec {
  readonly id: M11ScenarioId;
  readonly slug: string;
  readonly title: string;
  /** Wave 1 = B01–B09 (drivers land with T1); wave 2 = B10–B26 (T2). */
  readonly wave: 1 | 2;
  /** Primary evidence first; later entries are permitted alternatives. */
  readonly sources: readonly M11EvidenceSource[];
  readonly sourceNote: string | null;
  readonly driverStatus: M11DriverStatus;
  readonly screens: readonly M11ScreenSpec[];
  readonly routes: readonly M11RouteId[];
}

export const M11_SCENARIOS: readonly M11ScenarioSpec[] = Object.freeze([
  {
    id: 'B01', slug: 'new-career-civilization', title: '新建生涯与天下，选职业', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'new-choice' }, { state: 'world-created' }],
    routes: ['menu', 'new', 'home'],
  },
  {
    id: 'B02', slug: 'training-advance', title: '修行一次并推进到完成', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'training-confirm' }, { state: 'training-active' }, { state: 'training-done' }],
    routes: ['home', 'skills'],
  },
  {
    id: 'B03', slug: 'map-travel', title: '地图选目的地并旅行到达', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'map-select' }, { state: 'map-arrived' }],
    routes: ['map'],
  },
  {
    id: 'B04', slug: 'accept-contract', title: '接受合约并到终态', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'contract-accept-confirm' }, { state: 'contract-terminal' }],
    routes: ['contracts', 'map'],
  },
  {
    id: 'B05', slug: 'contracts-and-resources', title: '发合约再撤销；转移资源', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'contract-created' }, { state: 'contract-cancelled' }, { state: 'resources-transferred' }],
    routes: ['contracts'],
  },
  {
    id: 'B06', slug: 'combat-first-spar', title: '第 0 月看交锋；之后切磋一次', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'combat-month0' }, { state: 'combat-sparring-result' }],
    routes: ['combat'],
  },
  {
    id: 'B07', slug: 'team-combat', title: '小队交锋', wave: 1,
    sources: ['natural', 'staged'], sourceNote: '3v3 允许 staged', driverStatus: 'implemented',
    screens: [{ state: 'combat-team-setup' }, { state: 'combat-team-result' }],
    routes: ['combat'],
  },
  {
    id: 'B08', slug: 'save-reload-export-import', title: '保存 → 刷新 → 继续 → 导出 → 新 profile 导入', wave: 1,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'save-persisted' }, { state: 'world-reloaded' }, { state: 'exported' }, { state: 'imported' }],
    routes: ['saves', 'menu', 'share'],
  },
  {
    id: 'B09', slug: 'controlled-death', title: '主角死亡', wave: 1,
    sources: ['sandbox', 'staged'], sourceNote: 'sandbox 或 staged', driverStatus: 'implemented',
    screens: [{ state: 'death-paused' }, { state: 'succession-offer' }],
    routes: ['home'],
  },
  {
    id: 'B10', slug: 'teaching-escape-release', title: '传授；俘虏的逃脱与释放', wave: 2,
    sources: ['natural', 'staged'], sourceNote: 'natural 优先，否则 staged', driverStatus: 'implemented',
    screens: [{ state: 'teaching-confirm' }, { state: 'captive-actions' }],
    routes: ['skills', 'combat'],
  },
  {
    id: 'B11', slug: 'delegation', title: '授权与撤销', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'delegation-confirm' }, { state: 'delegation-active' }],
    routes: ['family'],
  },
  {
    id: 'B12', slug: 'civic-found', title: '建机构、研究、建村', wave: 2,
    sources: ['natural'], sourceNote: 'natural 优先', driverStatus: 'implemented',
    screens: [{ state: 'institution-confirm' }, { state: 'village-confirm' }, { state: 'research-confirm' }],
    routes: ['nations'],
  },
  {
    id: 'B13', slug: 'war-peace', title: '宣战到议和', wave: 2,
    sources: ['natural', 'staged'], sourceNote: 'staged 可', driverStatus: 'implemented',
    screens: [{ state: 'war-confirm' }, { state: 'war-declared' }],
    routes: ['nations'],
  },
  {
    id: 'B14', slug: 'legacy-start-ruin', title: '标准世界起点月选人并探索遗迹', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'start-character-select' }, { state: 'ruin-explore-confirm' }],
    routes: ['legacy', 'mystery'],
  },
  {
    id: 'B15', slug: 'mystery-ops', title: '其余六种秘境操作', wave: 2,
    sources: ['natural', 'staged'], sourceNote: 'natural 优先，否则 staged', driverStatus: 'implemented',
    screens: [{ state: 'mystery-confirm' }, { state: 'mystery-result' }],
    routes: ['mystery'],
  },
  {
    id: 'B16', slug: 'historical-start', title: '历史起点新建，中途取消，再完成一次', wave: 2,
    sources: ['natural'], sourceNote: '60 月', driverStatus: 'implemented',
    screens: [{ state: 'historical-cancel' }, { state: 'historical-done' }],
    routes: ['new', 'legacy'],
  },
  {
    id: 'B17', slug: 'snapshot-branch', title: '快照与分支全流程', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'snapshot-created' }, { state: 'branch-restored' }],
    routes: ['legacy'],
  },
  {
    id: 'B18', slug: 'legends', title: 'Legends 六类', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'legends-category' }, { state: 'legends-detail' }],
    routes: ['legacy'],
  },
  {
    id: 'B19', slug: 'mods-scenario', title: '模组：坏包拒绝、安装、场景新建、推进、存读', wave: 2,
    sources: ['staged'], sourceNote: '固定 M9 fixture', driverStatus: 'implemented',
    screens: [{ state: 'mod-validate-error' }, { state: 'mod-installed' }],
    routes: ['mods', 'new', 'home', 'saves'],
  },
  {
    id: 'B20', slug: 'missing-mod-import', title: '缺模组的新 profile 导入，再装包重试', wave: 2,
    sources: ['staged'], sourceNote: '固定 M9 fixture', driverStatus: 'implemented',
    screens: [{ state: 'missing-mod-rejected' }, { state: 'missing-mod-imported' }],
    routes: ['saves', 'mods'],
  },
  {
    id: 'B21', slug: 'cross-profile-pages', title: '在每种玩法打开对方专属页', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'cross-profile-page' }, { state: 'cross-profile-switch' }],
    routes: ['combat', 'mystery'],
  },
  {
    id: 'B22', slug: 'biography-chronicle-intel-lore', title: '传记、编年史筛选翻页、情报、风物志', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'person-biography' }, { state: 'chronicle-filtered' }, { state: 'intel-page' }, { state: 'lore-page' }],
    routes: ['person', 'chronicle', 'intel', 'lore'],
  },
  {
    id: 'B23', slug: 'developer-actions', title: '开发者页：出生、焦点、寿命', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'developer-hidden' }, { state: 'developer-actions' }],
    routes: ['developer', 'settings'],
  },
  {
    id: 'B24', slug: 'long-advance', title: '长推进', wave: 2,
    sources: ['natural'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'long-advance-progress' }, { state: 'long-advance-cancelled' }],
    routes: ['home'],
  },
  {
    id: 'B25', slug: 'locks-engines-crash-chunk', title: '两标签页锁；换引擎；worker 崩溃；块加载失败', wave: 2,
    sources: ['fault-injection'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'lock-readonly' }, { state: 'engine-switch' }, { state: 'worker-crash' }, { state: 'chunk-failure' }],
    routes: ['menu', 'home', 'saves'],
  },
  {
    id: 'B26', slug: 'export-limit', title: 'M6 导出超限', wave: 2,
    sources: ['staged'], sourceNote: null, driverStatus: 'implemented',
    screens: [{ state: 'export-limit-warning' }, { state: 'export-limit-saved' }],
    routes: ['saves'],
  },
] as const);

export function m11ScenarioById(id: string): M11ScenarioSpec {
  const spec = M11_SCENARIOS.find((candidate) => candidate.id === id);
  if (spec === undefined) throw new Error(`unknown M11 smoke scenario: ${String(id)}`);
  return spec;
}

/** Required viewport matrix for one scenario: desktop + mobile for all, plus tablet for B01/B03/B08/B12. */
export function m11ViewportsForScenario(id: M11ScenarioId): readonly M11ViewportSpec[] {
  const spec = m11ScenarioById(id);
  const keys: M11ViewportKey[] = [...M11_REQUIRED_VIEWPORT_KEYS];
  if (M11_TABLET_SCENARIO_IDS.includes(spec.id)) keys.push('tablet');
  return keys.map((key) => M11_VIEWPORTS[key]);
}

export function m11ScreensFor(id: M11ScenarioId): readonly M11ScreenSpec[] {
  return m11ScenarioById(id).screens;
}

export function m11ScreenshotName(id: M11ScenarioId, state: string, viewport: M11ViewportKey): string {
  if (!M11_ALLOWED_SCENARIO_IDS.includes(id)) throw new Error(`invalid M11 scenario id: ${String(id)}`);
  if (typeof state !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/u.test(state)) {
    throw new Error(`invalid M11 screenshot state: ${String(state)}`);
  }
  const size = M11_VIEWPORTS[viewport];
  if (size === undefined) throw new Error(`invalid M11 viewport: ${String(viewport)}`);
  return `b${id.slice(1)}-${state}-${size.width}x${size.height}.png`;
}

/** Screenshot path relative to the `--out` directory. */
export function m11ScreenshotRelativePath(id: M11ScenarioId, state: string, viewport: M11ViewportKey): string {
  return `screenshots/${m11ScreenshotName(id, state, viewport)}`;
}

/** Required screen×viewport keys that were not actually measured/screenshotted. */
export function m11MissingScreenshotKeys(
  id: M11ScenarioId,
  screenshots: readonly { readonly state: string; readonly viewport: M11ViewportKey }[],
): readonly string[] {
  const missing: string[] = [];
  for (const screen of m11ScreensFor(id)) {
    const viewports = screen.viewports ?? m11ViewportsForScenario(id).map((viewport) => viewport.key);
    for (const viewport of viewports) {
      if (!screenshots.some((shot) => shot.state === screen.state && shot.viewport === viewport)) {
        missing.push(`${screen.state}@${viewport}`);
      }
    }
  }
  return missing;
}

export function m11PlannedScenarioIds(): readonly M11ScenarioId[] {
  return M11_SCENARIOS.filter((spec) => spec.driverStatus === 'planned').map((spec) => spec.id);
}
