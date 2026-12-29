/**
 * M10 unified UI routes (design §3.3, §5, D-M10-B-2).
 *
 * Hash whitelist + parameter validation + guards + navigation metadata. The
 * `ROUTES` table registers stage-1 and stage-2 routes; only stage-1 hashes
 * resolve to a `Route` (C1 `model.ts` RouteId is stage-1 only). Stage-2 hashes
 * fall back to the menu with the explicit `阶段 2 接入` reason. Pages are
 * discovered by a static eager `import.meta.glob` so C4/C5 only add
 * `src/ui/pages/*.tsx` files without touching this module.
 */
import type { ComponentType } from 'preact';

import type { CapabilityLabel, EngineId, PageProps, Route, RouteId } from './model';
import { SESSION_ROUTE_IDS } from './route-policy';
import { uiCapabilityLabel } from './adapters/labels';

export type { PageProps, Route, RouteId } from './model';

export type Stage2RouteId =
  | 'map'
  | 'skills'
  | 'contracts'
  | 'combat'
  | 'family'
  | 'nations'
  | 'mystery'
  | 'intel'
  | 'lore'
  | 'legacy'
  | 'mods'
  | 'editor'
  | 'share';

export type RouteSpecId = RouteId;

export type RouteCapability = CapabilityLabel | 'any';

export interface RouteSpec {
  readonly id: RouteSpecId;
  readonly hash: string;
  readonly phase: 1 | 2;
  readonly capability: RouteCapability;
  readonly developerOnly: boolean;
  readonly title: string;
}

export const ROUTES: readonly RouteSpec[] = [
  { id: 'menu', hash: '#/menu', phase: 1, capability: 'any', developerOnly: false, title: '开始' },
  { id: 'new', hash: '#/new', phase: 1, capability: 'any', developerOnly: false, title: '新游戏' },
  { id: 'home', hash: '#/game/home', phase: 1, capability: 'any', developerOnly: false, title: '近况' },
  { id: 'people', hash: '#/game/people', phase: 1, capability: 'any', developerOnly: false, title: '人物' },
  { id: 'person', hash: '#/game/person/:characterId', phase: 1, capability: 'any', developerOnly: false, title: '人物详情' },
  { id: 'chronicle', hash: '#/game/chronicle', phase: 1, capability: 'any', developerOnly: false, title: '编年史' },
  { id: 'saves', hash: '#/game/saves', phase: 1, capability: 'any', developerOnly: false, title: '存档' },
  { id: 'settings', hash: '#/game/settings', phase: 1, capability: 'any', developerOnly: false, title: '设置' },
  { id: 'developer', hash: '#/game/developer', phase: 1, capability: 'any', developerOnly: true, title: '开发者' },
  { id: 'map', hash: '#/game/map', phase: 2, capability: 'any', developerOnly: false, title: '地图' },
  { id: 'skills', hash: '#/game/skills', phase: 2, capability: 'any', developerOnly: false, title: '修行与职业' },
  { id: 'contracts', hash: '#/game/contracts', phase: 2, capability: 'any', developerOnly: false, title: '合约' },
  { id: 'combat', hash: '#/game/combat', phase: 2, capability: 'career-combat', developerOnly: false, title: '交锋与小队' },
  { id: 'family', hash: '#/game/family', phase: 2, capability: 'any', developerOnly: false, title: '家族' },
  { id: 'nations', hash: '#/game/nations', phase: 2, capability: 'any', developerOnly: false, title: '天下' },
  { id: 'mystery', hash: '#/game/mystery', phase: 2, capability: 'standard-legacy', developerOnly: false, title: '秘境' },
  { id: 'intel', hash: '#/game/intel', phase: 2, capability: 'any', developerOnly: false, title: '情报' },
  { id: 'lore', hash: '#/game/lore', phase: 2, capability: 'any', developerOnly: false, title: '风物志' },
  { id: 'legacy', hash: '#/game/legacy', phase: 2, capability: 'standard-legacy', developerOnly: false, title: '传承与历史' },
  { id: 'mods', hash: '#/game/mods', phase: 2, capability: 'standard-legacy', developerOnly: false, title: '模组与场景' },
  { id: 'editor', hash: '#/game/editor', phase: 2, capability: 'standard-legacy', developerOnly: false, title: '编辑器' },
  { id: 'share', hash: '#/game/share', phase: 2, capability: 'any', developerOnly: false, title: '分享与导入' },
];

export const ROUTE_REASON = {
  invalid: '无效地址，已返回开始页',
  /** Retained for the shell's legacy fallback report; no M11 route resolves to it. */
  phase2: '阶段 2 接入',
  noSession: '当前没有会话，已返回开始页',
  developerOnly: '开发者模式未开启，已返回设置',
  editor: '请在开发者页打开旧工具',
} as const;

export type RouteGuardCode = 'invalid' | 'phase2' | 'no-session' | 'developer-only';

export interface GuardedRoute {
  readonly route: Route;
  readonly spec: RouteSpec | null;
  readonly fallback: RouteGuardCode | null;
  readonly reason: string | null;
  readonly redirected: boolean;
}

export interface RouteGuardSnapshot {
  readonly session: { readonly kind: 'none' | EngineId };
  readonly developer: boolean;
}

export interface PageModule {
  readonly default: ComponentType<PageProps>;
}

const PERSON_PREFIX = '#/game/person/';
const CHARACTER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function menuRoute(): Route {
  return { id: 'menu', params: {} };
}

export function isValidCharacterId(value: unknown): value is string {
  return typeof value === 'string' && CHARACTER_ID_PATTERN.test(value);
}

/** Matches a raw hash against every registered route. */
export function matchRouteSpec(hash: string): RouteSpec | null {
  if (typeof hash !== 'string') return null;
  for (const spec of ROUTES) {
    if (spec.id === 'person') {
      if (hash.startsWith(PERSON_PREFIX) && isValidCharacterId(hash.slice(PERSON_PREFIX.length))) return spec;
      continue;
    }
    if (spec.hash === hash) return spec;
  }
  return null;
}

/**
 * Whitelist resolver: every registered M11 route maps to a `Route`; anything
 * else safely falls back to the menu (never throws).
 */
export function matchRoute(hash: string): Route {
  if (typeof hash !== 'string') return menuRoute();
  const spec = matchRouteSpec(hash);
  if (spec === null) return menuRoute();
  if (spec.id === 'person') {
    const characterId = hash.slice(PERSON_PREFIX.length);
    if (!isValidCharacterId(characterId)) return menuRoute();
    return { id: 'person', params: { characterId } };
  }
  return { id: spec.id, params: {} };
}

/** Canonical hash for a `Route`; invalid/missing parameters fall back to `#/menu`. */
export function routeHash(route: Route): string {
  if (typeof route !== 'object' || route === null) return '#/menu';
  if (route.id === 'person') {
    const characterId = route.params?.characterId;
    return isValidCharacterId(characterId) ? `${PERSON_PREFIX}${characterId}` : '#/menu';
  }
  const spec = specById.get(route.id);
  return spec === undefined ? '#/menu' : spec.hash;
}

const ROUTE_CAPABILITY_REASON: Readonly<Record<CapabilityLabel, string>> = Object.freeze({
  'standard-legacy': '此页需要「标准与传承」玩法；当前世界不提供该能力，请另开「标准与传承」世界。',
  'career-combat': '此页需要「生涯与天下」玩法；当前世界不提供该能力，请另开「生涯与天下」世界。',
  'civilization': '此页需要「文明与治理」能力；当前世界不提供该能力，请另开对应玩法的世界。',
});

/**
 * Capability explanation for a route under the session's capability labels
 * (D57). `null` means the route is available; missing capabilities are
 * explained with a separately confirmed new-world flow, never a silent engine
 * switch and never a redirect.
 */
export function routeCapabilityExplanation(
  routeId: RouteSpecId,
  capabilities: readonly CapabilityLabel[],
): string | null {
  const spec = specById.get(routeId);
  if (spec === undefined || spec.capability === 'any') return null;
  if (capabilities.includes(spec.capability)) return null;
  return ROUTE_CAPABILITY_REASON[spec.capability];
}

/** Human label for a route's required capability (`null` for `any`). */
export function routeCapabilityLabel(routeId: RouteSpecId): string | null {
  const spec = specById.get(routeId);
  if (spec === undefined || spec.capability === 'any') return null;
  return uiCapabilityLabel(spec.capability);
}

/**
 * Guard order: invalid hash → menu; no session on a session-scoped route
 * (`SESSION_ROUTE_IDS`) → menu; `editor` delegates to `developer` (or settings
 * when developer mode is off) with `请在开发者页打开旧工具`;
 * developerOnly while `developer` is false → settings. Returns the safe route
 * plus the reason to surface.
 */
export function guardRoute(hash: string, snapshot: RouteGuardSnapshot): GuardedRoute {
  const spec = matchRouteSpec(hash);
  if (spec === null) {
    return { route: menuRoute(), spec: null, fallback: 'invalid', reason: ROUTE_REASON.invalid, redirected: true };
  }
  const resolved = matchRoute(hash);
  if (resolved.id === 'menu' && spec.id !== 'menu') {
    return { route: menuRoute(), spec, fallback: 'invalid', reason: ROUTE_REASON.invalid, redirected: true };
  }
  if (snapshot.session.kind === 'none' && SESSION_ROUTE_IDS.has(resolved.id)) {
    return { route: menuRoute(), spec, fallback: 'no-session', reason: ROUTE_REASON.noSession, redirected: true };
  }
  if (spec.id === 'editor') {
    if (snapshot.developer === false) {
      return {
        route: { id: 'settings', params: {} },
        spec,
        fallback: 'developer-only',
        reason: ROUTE_REASON.developerOnly,
        redirected: true,
      };
    }
    return {
      route: { id: 'developer', params: {} },
      spec,
      fallback: null,
      reason: ROUTE_REASON.editor,
      redirected: true,
    };
  }
  if (spec.developerOnly && snapshot.developer === false) {
    return {
      route: { id: 'settings', params: {} },
      spec,
      fallback: 'developer-only',
      reason: ROUTE_REASON.developerOnly,
      redirected: true,
    };
  }
  return { route: resolved, spec, fallback: null, reason: null, redirected: false };
}

// M11 §5.6: the nine stage-1 pages stay static (initial chunk, no lazy
// chunks); every additional page is code-split and lazy-loaded with a loading
// state and a retryable failure state (shell.tsx). C4/C5 only add files under
// ./pages/ without touching this module.
const STATIC_PAGE_IDS = [
  'menu', 'new', 'home', 'people', 'person', 'chronicle', 'saves', 'settings', 'developer',
] as const;

const staticPageModules = import.meta.glob([
  './pages/menu.tsx', './pages/new.tsx', './pages/home.tsx', './pages/people.tsx', './pages/person.tsx',
  './pages/chronicle.tsx', './pages/saves.tsx', './pages/settings.tsx', './pages/developer.tsx',
], { eager: true }) as Record<string, unknown>;

const lazyPageModules = import.meta.glob([
  './pages/*.tsx',
  '!./pages/menu.tsx', '!./pages/new.tsx', '!./pages/home.tsx', '!./pages/people.tsx', '!./pages/person.tsx',
  '!./pages/chronicle.tsx', '!./pages/saves.tsx', '!./pages/settings.tsx', '!./pages/developer.tsx',
]) as Record<string, () => Promise<unknown>>;

export type PageLoadKind = 'static' | 'lazy' | 'missing';

export function staticPageIds(): readonly RouteSpecId[] {
  return STATIC_PAGE_IDS;
}

function extractPageModule(entry: unknown): PageModule | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const candidate = (entry as { readonly default?: unknown }).default;
  return typeof candidate === 'function' ? { default: candidate as ComponentType<PageProps> } : null;
}

export function pageLoadKind(routeId: RouteSpecId): PageLoadKind {
  if (typeof routeId !== 'string') return 'missing';
  const key = `./pages/${routeId}.tsx`;
  if (Object.hasOwn(staticPageModules, key)) return 'static';
  if (Object.hasOwn(lazyPageModules, key)) return 'lazy';
  return 'missing';
}

/** Static stage-1 page module (never triggers a chunk request). */
export function pageModuleFor(routeId: RouteSpecId): PageModule | null {
  if (typeof routeId !== 'string') return null;
  const entry = staticPageModules[`./pages/${routeId}.tsx`];
  return entry === undefined ? null : extractPageModule(entry);
}

/** Lazy stage-2 page loader, or null when the page is static/missing. */
export function lazyPageLoaderFor(routeId: RouteSpecId): (() => Promise<PageModule | null>) | null {
  if (typeof routeId !== 'string') return null;
  const loader = lazyPageModules[`./pages/${routeId}.tsx`];
  if (loader === undefined) return null;
  return async () => extractPageModule(await loader());
}

/** Loads a page module by route id (static, lazy or missing → null). */
export async function loadPageModule(routeId: RouteSpecId): Promise<PageModule | null> {
  const staticModule = pageModuleFor(routeId);
  if (staticModule !== null) return staticModule;
  const lazyLoader = lazyPageLoaderFor(routeId);
  if (lazyLoader === null) return null;
  try {
    return await lazyLoader();
  } catch {
    return null;
  }
}

export function isPageAvailable(routeId: RouteSpecId): boolean {
  return pageLoadKind(routeId) !== 'missing';
}

/* ------------------------------------------------------------------------- */
/* Lazy page load state machine (loading / failed with retry / ready)        */
/* ------------------------------------------------------------------------- */

export type LazyLoadStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly code: string; readonly message: string }
  | { readonly kind: 'ready'; readonly module: PageModule };

export interface LazyPageController {
  status(): LazyLoadStatus;
  /** First load attempt. */
  load(): Promise<LazyLoadStatus>;
  /** Retry after a failure (same controller, explicit attempt counter). */
  retry(): Promise<LazyLoadStatus>;
  attempts(): number;
}

export function describeLazyLoadFailure(error: unknown): { readonly code: string; readonly message: string } {
  const detail = error instanceof Error && error.message.length > 0 ? error.message : '无法下载页面代码';
  return {
    code: 'PAGE_LOAD_FAILED',
    message: `页面加载失败：${detail}。未改动任何存档或世界数据；可重试。`,
  };
}

export function createLazyPageController(
  loader: () => Promise<PageModule | null>,
): LazyPageController {
  let state: LazyLoadStatus = { kind: 'loading' };
  let attempts = 0;
  const run = async (): Promise<LazyLoadStatus> => {
    attempts += 1;
    state = { kind: 'loading' };
    try {
      const module = await loader();
      if (module === null) {
        state = {
          kind: 'failed',
          code: 'PAGE_NOT_WIRED',
          message: '页面模块不存在或尚未接入。未改动任何存档或世界数据。',
        };
      } else {
        state = { kind: 'ready', module };
      }
    } catch (error) {
      state = { kind: 'failed', ...describeLazyLoadFailure(error) };
    }
    return state;
  };
  return {
    status: () => state,
    load: run,
    retry: run,
    attempts: () => attempts,
  };
}

export interface NavItem {
  readonly routeId: RouteSpecId;
  readonly label: string;
  readonly phase: 1 | 2;
  readonly developerOnly: boolean;
  readonly disabledReason: string | null;
}

export interface NavGroup {
  readonly title: string;
  readonly items: readonly NavItem[];
}

const specById = new Map<RouteSpecId, RouteSpec>(ROUTES.map((spec) => [spec.id, spec]));

function navItem(routeId: RouteSpecId, label: string): NavItem {
  const spec = specById.get(routeId);
  if (spec === undefined) {
    // Static-table invariant: every nav item must reference a registered route.
    throw new Error(`Unregistered navigation route: ${routeId}`);
  }
  return {
    routeId,
    label,
    phase: spec.phase,
    developerOnly: spec.developerOnly,
    disabledReason: null,
  };
}

/** Fixed primary order: 近况 · 地图 · 人物 · 修行. Map/skills are disabled in stage 1. */
export const PRIMARY_NAV: readonly NavItem[] = [
  navItem('home', '近况'),
  navItem('map', '地图'),
  navItem('people', '人物'),
  navItem('skills', '修行'),
];

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    title: '自己',
    items: [
      navItem('home', '近况'),
      navItem('skills', '修行'),
      navItem('contracts', '合约'),
      navItem('combat', '交锋'),
      navItem('family', '家族'),
    ],
  },
  {
    title: '天下',
    items: [
      navItem('map', '地图'),
      navItem('people', '人物'),
      navItem('nations', '天下'),
      navItem('mystery', '秘境'),
      navItem('intel', '情报'),
      navItem('chronicle', '编年史'),
      navItem('lore', '风物志'),
    ],
  },
  {
    title: '管理',
    items: [
      navItem('legacy', '传承与历史'),
      navItem('saves', '存档'),
      navItem('mods', '模组与场景'),
      navItem('editor', '编辑器'),
      navItem('share', '分享与导入'),
      navItem('settings', '设置'),
      navItem('developer', '开发者'),
    ],
  },
];

export const MORE_NAV_ITEMS: readonly NavItem[] = [
  navItem('menu', '开始页'),
  navItem('new', '新游戏'),
  navItem('chronicle', '编年史'),
  navItem('saves', '存档'),
  navItem('settings', '设置'),
  navItem('developer', '开发者'),
];

/** M11 ordinary navigation: every page stays reachable; developer shows only when enabled. */
export function visibleNavGroups(developer: boolean): readonly NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    title: group.title,
    items: group.items.filter((item) => !item.developerOnly || developer),
  }));
}

export function visibleMoreNavItems(developer: boolean): readonly NavItem[] {
  return MORE_NAV_ITEMS.filter((item) => !item.developerOnly || developer);
}
