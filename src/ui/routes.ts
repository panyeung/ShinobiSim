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

export type RouteSpecId = RouteId | Stage2RouteId;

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
  { id: 'combat', hash: '#/game/combat', phase: 2, capability: 'any', developerOnly: false, title: '交锋与小队' },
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
  phase2: '阶段 2 接入',
  noSession: '当前没有会话，已返回开始页',
  developerOnly: '开发者模式未开启，已返回设置',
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
const STAGE1_ROUTE_IDS: ReadonlySet<string> = new Set<RouteId>([
  'menu', 'new', 'home', 'people', 'person', 'chronicle', 'saves', 'settings', 'developer',
]);

function menuRoute(): Route {
  return { id: 'menu', params: {} };
}

function isRouteId(value: RouteSpecId): value is RouteId {
  return STAGE1_ROUTE_IDS.has(value);
}

export function isValidCharacterId(value: unknown): value is string {
  return typeof value === 'string' && CHARACTER_ID_PATTERN.test(value);
}

/** Matches a raw hash against every registered route (stage 1 and stage 2). */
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
 * Stage-1 whitelist resolver: only whitelisted hashes with valid parameters
 * map to a `Route`; anything else safely falls back to the menu (never throws).
 */
export function matchRoute(hash: string): Route {
  if (typeof hash !== 'string') return menuRoute();
  const spec = matchRouteSpec(hash);
  if (spec === null || spec.phase !== 1 || !isRouteId(spec.id)) return menuRoute();
  if (spec.id === 'person') {
    const characterId = hash.slice(PERSON_PREFIX.length);
    if (!isValidCharacterId(characterId)) return menuRoute();
    return { id: 'person', params: { characterId } };
  }
  return { id: spec.id, params: {} };
}

/** Canonical hash for a stage-1 `Route`; invalid/missing parameters fall back to `#/menu`. */
export function routeHash(route: Route): string {
  if (typeof route !== 'object' || route === null) return '#/menu';
  switch (route.id) {
    case 'menu':
      return '#/menu';
    case 'new':
      return '#/new';
    case 'home':
      return '#/game/home';
    case 'people':
      return '#/game/people';
    case 'person': {
      const characterId = route.params?.characterId;
      return isValidCharacterId(characterId) ? `${PERSON_PREFIX}${characterId}` : '#/menu';
    }
    case 'chronicle':
      return '#/game/chronicle';
    case 'saves':
      return '#/game/saves';
    case 'settings':
      return '#/game/settings';
    case 'developer':
      return '#/game/developer';
    default:
      return '#/menu';
  }
}

/**
 * Guard order: invalid hash → menu; phase-2 hash → menu with `阶段 2 接入`;
 * no session on a session-scoped route (`SESSION_ROUTE_IDS`: home/people/
 * person/chronicle) → menu (`menu`/`new`/`saves`/`settings` stay reachable,
 * and `developer` never requires a session); developerOnly while `developer`
 * is false → settings. Returns the safe route plus the reason to surface.
 */
export function guardRoute(hash: string, snapshot: RouteGuardSnapshot): GuardedRoute {
  const spec = matchRouteSpec(hash);
  if (spec === null) {
    return { route: menuRoute(), spec: null, fallback: 'invalid', reason: ROUTE_REASON.invalid, redirected: true };
  }
  if (spec.phase !== 1) {
    return { route: menuRoute(), spec, fallback: 'phase2', reason: ROUTE_REASON.phase2, redirected: true };
  }
  const resolved = matchRoute(hash);
  if (resolved.id === 'menu' && spec.id !== 'menu') {
    return { route: menuRoute(), spec, fallback: 'invalid', reason: ROUTE_REASON.invalid, redirected: true };
  }
  if (snapshot.session.kind === 'none' && SESSION_ROUTE_IDS.has(resolved.id)) {
    return { route: menuRoute(), spec, fallback: 'no-session', reason: ROUTE_REASON.noSession, redirected: true };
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

// D-M10-B-2: pages are discovered with a static eager glob (initial chunk, no lazy
// chunks). C4/C5 only add files under ./pages/; a missing module renders the
// explicit 尚未接入 fallback from shell.tsx.
const pageModules = import.meta.glob('./pages/*.tsx', { eager: true }) as Record<string, unknown>;

function extractPageModule(entry: unknown): PageModule | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const candidate = (entry as { readonly default?: unknown }).default;
  return typeof candidate === 'function' ? { default: candidate as ComponentType<PageProps> } : null;
}

export function pageModuleFor(routeId: RouteSpecId): PageModule | null {
  if (typeof routeId !== 'string') return null;
  const entry = pageModules[`./pages/${routeId}.tsx`];
  return entry === undefined ? null : extractPageModule(entry);
}

export function isPageAvailable(routeId: RouteSpecId): boolean {
  return pageModuleFor(routeId) !== null;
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
    disabledReason: spec.phase === 2 ? ROUTE_REASON.phase2 : null,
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

/** Stage-1 ordinary navigation: phase-2 pages stay out; developer shows only when enabled. */
export function visibleNavGroups(developer: boolean): readonly NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    title: group.title,
    items: group.items.filter((item) => item.phase === 1 && (!item.developerOnly || developer)),
  }));
}

export function visibleMoreNavItems(developer: boolean): readonly NavItem[] {
  return MORE_NAV_ITEMS.filter((item) => item.phase === 1 && (!item.developerOnly || developer));
}
