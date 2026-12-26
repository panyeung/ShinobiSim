/**
 * M10 unified UI bootstrap (design §3.1, §3.3, D53).
 *
 * Pure assembly so node tests can drive startup without a DOM: initial hash
 * resolution through the C2 route guards, developer forced off on cold start,
 * and the C3 `createUiActions` hooks (navigate / legacy leave / prefs storage)
 * injected. Worker clients and persistence are created by `createM9UiPort`
 * outside this module; this module never imports workers, persistence or
 * simulation code.
 */
import { createUiActions, type PrefsStorage } from './actions';
import type { UiActions, UiPort } from './adapters/port';
import type { Notice, UiStore } from './model';
import {
  guardRoute,
  matchRoute,
  matchRouteSpec,
  ROUTE_REASON,
  routeHash,
  type GuardedRoute,
  type RouteGuardCode,
  type RouteGuardSnapshot,
} from './routes';
import { createUiStore } from './store';

export interface UiAppDeps {
  readonly port: UiPort;
  readonly prefsStorage: PrefsStorage;
  readonly navigate: (hash: string) => void;
  readonly leaveToLegacy?: () => void;
  readonly initialHash?: string;
}

export interface UiApp {
  readonly store: UiStore;
  readonly actions: UiActions;
}

/** Notice codes surfaced when a hash is redirected by a route guard. */
export const ROUTE_GUARD_NOTICE_CODES: Readonly<Record<RouteGuardCode, string>> = Object.freeze({
  invalid: 'ROUTE_INVALID',
  phase2: 'ROUTE_PHASE_2',
  'no-session': 'ROUTE_NO_SESSION',
  'developer-only': 'DEVELOPER_OFF',
});

const DEFAULT_HASH = '#/menu';

function normalizeHash(hash: string | undefined): string {
  return typeof hash === 'string' && hash.length > 0 && hash !== '#' ? hash : DEFAULT_HASH;
}

/**
 * Resolves a raw location hash to a safe stage-1 route using the C2 table and
 * guard. Invalid/stage-2 hashes → menu; any `#/game/**` without a session →
 * menu; the developer-only route while developer mode is off → settings with
 * the reason (D52 cold start always has developer off).
 */
export function resolveHashRoute(hash: string, snapshot: RouteGuardSnapshot): GuardedRoute {
  const normalized = normalizeHash(hash);
  if (matchRoute(normalized).id === 'developer' && snapshot.developer === false) {
    return {
      route: { id: 'settings', params: {} },
      spec: matchRouteSpec(normalized),
      fallback: 'developer-only',
      reason: ROUTE_REASON.developerOnly,
      redirected: true,
    };
  }
  return guardRoute(normalized, snapshot);
}

export function createUiApp(deps: UiAppDeps): UiApp {
  const guarded = resolveHashRoute(deps.initialHash ?? '', { session: { kind: 'none' }, developer: false });
  const store = createUiStore({ route: guarded.route, developer: false });
  const actions = createUiActions({
    port: deps.port,
    store,
    navigate: deps.navigate,
    ...(deps.leaveToLegacy === undefined ? {} : { leaveToLegacy: deps.leaveToLegacy }),
    prefsStorage: deps.prefsStorage,
  });
  const fallback = guarded.fallback;
  const reason = guarded.reason;
  if (fallback !== null && reason !== null) {
    const code = ROUTE_GUARD_NOTICE_CODES[fallback];
    const notice: Notice = { kind: 'error', message: reason, persistent: true, code };
    store.setState((current) => ({ ...current, notices: [...current.notices, notice] }));
  }
  if (guarded.redirected) {
    deps.navigate(routeHash(guarded.route));
  }
  return { store, actions };
}
