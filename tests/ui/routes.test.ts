import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createUiActions } from '../../src/ui/actions';
import type { UiPort } from '../../src/ui/adapters/port';
import { resolveHashRoute } from '../../src/ui/bootstrap';
import type {
  DashboardDto,
  Route,
  RouteId,
  SessionScope,
  UiSession,
} from '../../src/ui/model';
import {
  guardRoute,
  isPageAvailable,
  matchRoute,
  matchRouteSpec,
  MORE_NAV_ITEMS,
  NAV_GROUPS,
  pageModuleFor,
  PRIMARY_NAV,
  ROUTE_REASON,
  ROUTES,
  routeHash,
  visibleMoreNavItems,
  visibleNavGroups,
  type PageProps,
  type RouteGuardCode,
  type RouteGuardSnapshot,
  type RouteSpecId,
} from '../../src/ui/routes';
import { createUiStore } from '../../src/ui/store';

const STAGE1_HASHES: readonly string[] = [
  '#/menu',
  '#/new',
  '#/game/home',
  '#/game/people',
  '#/game/person/character_000001',
  '#/game/chronicle',
  '#/game/saves',
  '#/game/settings',
  '#/game/developer',
];

const STAGE1_IDS: readonly RouteId[] = [
  'menu',
  'new',
  'home',
  'people',
  'person',
  'chronicle',
  'saves',
  'settings',
  'developer',
];

const STAGE2_IDS: readonly RouteSpecId[] = [
  'map',
  'skills',
  'contracts',
  'combat',
  'family',
  'nations',
  'mystery',
  'intel',
  'lore',
  'legacy',
  'mods',
  'editor',
  'share',
];

const ACTIVE_SESSION = { session: { kind: 'm9' as const }, developer: false };
const NONE_SESSION = { session: { kind: 'none' as const }, developer: false };
const DEVELOPER_SESSION = { session: { kind: 'm9' as const }, developer: true };

const SESSION_KINDS = ['none', 'm9', 'm5', 'm6'] as const;
type SessionKind = (typeof SESSION_KINDS)[number];

/** Session routes are the only stage-1 routes that require an active session (architect ruling A). */
const SESSION_REQUIRED_IDS: readonly RouteId[] = ['home', 'people', 'person', 'chronicle'];

const STAGE1_SPECS: readonly { readonly hash: string; readonly id: RouteId }[] = [
  { hash: '#/menu', id: 'menu' },
  { hash: '#/new', id: 'new' },
  { hash: '#/game/home', id: 'home' },
  { hash: '#/game/people', id: 'people' },
  { hash: '#/game/person/character_000001', id: 'person' },
  { hash: '#/game/chronicle', id: 'chronicle' },
  { hash: '#/game/saves', id: 'saves' },
  { hash: '#/game/settings', id: 'settings' },
  { hash: '#/game/developer', id: 'developer' },
];

const REASON_BY_CODE: Readonly<Record<RouteGuardCode, string>> = {
  invalid: ROUTE_REASON.invalid,
  phase2: ROUTE_REASON.phase2,
  'no-session': ROUTE_REASON.noSession,
  'developer-only': ROUTE_REASON.developerOnly,
};

function guardSnapshot(kind: SessionKind, developer: boolean): RouteGuardSnapshot {
  return { session: { kind }, developer };
}

function expectedGuardOutcome(
  id: RouteId,
  kind: SessionKind,
  developer: boolean,
): { readonly routeId: RouteId; readonly fallback: RouteGuardCode | null } {
  if (kind === 'none' && SESSION_REQUIRED_IDS.includes(id)) return { routeId: 'menu', fallback: 'no-session' };
  if (id === 'developer' && !developer) return { routeId: 'settings', fallback: 'developer-only' };
  return { routeId: id, fallback: null };
}

function sessionFor(kind: SessionKind): UiSession {
  if (kind === 'none') return { kind: 'none' };
  const scope: SessionScope = { engine: kind, worldId: 'world_a', branchId: 'main' };
  const dashboard: DashboardDto = {
    scope,
    revision: 0,
    month: 0,
    controlledCharacterId: null,
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 0, totalCharacters: 0, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
  return {
    kind,
    epoch: 1,
    scope,
    capabilities: ['standard-legacy'],
    revision: 0,
    dashboard,
    lock: 'owned',
  };
}

function stubPort(): UiPort {
  const unused = async () => ({
    ok: false as const,
    code: 'NOT_USED',
    dataStatus: 'unchanged' as const,
    message: 'not used in routes test',
    nextStep: 'not used in routes test',
  });
  return {
    capabilities: () => ['standard-legacy'],
    createWorld: unused,
    loadWorld: unused,
    advance: unused,
    cancelAdvance: unused,
    saveWorld: unused,
    exportWorld: unused,
    preflightImport: unused,
    importWorld: unused,
    readPeople: unused,
    readPerson: unused,
    readChronicle: unused,
    listCatalog: unused,
    registerCatalogEntry: unused,
    removeCatalogEntry: async () => ({ ok: true, value: undefined }),
    dispose: async () => undefined,
  };
}

describe('M10 routes: stage-1 whitelist and parameter validation', () => {
  it('matches every stage-1 whitelist hash and round-trips routeHash', () => {
    const firstEight = STAGE1_HASHES.filter((hash) => !hash.startsWith('#/game/person/'));
    for (const hash of firstEight) {
      const route = matchRoute(hash);
      expect(STAGE1_IDS).toContain(route.id);
      expect(routeHash(route)).toBe(hash);
      expect(matchRoute(routeHash(route))).toEqual(route);
    }
    const person = matchRoute('#/game/person/character_000001');
    expect(person).toEqual({ id: 'person', params: { characterId: 'character_000001' } });
    expect(routeHash(person)).toBe('#/game/person/character_000001');
    expect(matchRoute(routeHash(person))).toEqual(person);
  });

  it('falls back safely for unknown, malformed and invalid-parameter hashes without throwing', () => {
    const invalidHashes = [
      '',
      'menu',
      '#/',
      '#/bogus',
      '#/game/unknown',
      '#/game/person',
      '#/game/person/',
      '#/game/person/a/b',
      '#/game/person/bad id',
      '#/game/person/%2e%2e',
      `#/game/person/${'x'.repeat(200)}`,
      'https://example.invalid/#/menu',
      '#/game/map',
      '#/game/unknown?x=1',
    ];
    for (const hash of invalidHashes) {
      const route = matchRoute(hash);
      expect(route, `hash ${hash}`).toEqual({ id: 'menu', params: {} });
    }
    expect(matchRoute(undefined as unknown as string)).toEqual({ id: 'menu', params: {} });
    expect(() => matchRoute('not a hash' as string)).not.toThrow();
  });

  it('routeHash falls back to #/menu for missing or invalid person params and unknown ids', () => {
    expect(routeHash({ id: 'person', params: {} })).toBe('#/menu');
    expect(routeHash({ id: 'person', params: { characterId: 'bad id' } })).toBe('#/menu');
    expect(routeHash({ id: 'person', params: { characterId: 'x'.repeat(200) } })).toBe('#/menu');
    expect(routeHash({ id: 'unknown' as RouteId, params: {} } as Route)).toBe('#/menu');
  });

  it('property: arbitrary hashes never throw and always resolve to a whitelisted RouteId (fast-check)', () => {
    fc.assert(
      fc.property(fc.string(), (hash) => {
        const route = matchRoute(hash);
        expect(STAGE1_IDS).toContain(route.id);
        expect(route.params === null || typeof route.params === 'object').toBe(true);
        const roundTrip = matchRoute(routeHash(route));
        expect(roundTrip).toEqual(route);
      }),
      { seed: 20261226, numRuns: 120 },
    );
  });

  it('property: valid character ids round-trip through #/game/person (fast-check)', () => {
    const validId = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
    fc.assert(
      fc.property(validId, (characterId) => {
        const hash = `#/game/person/${characterId}`;
        const route = matchRoute(hash);
        expect(route).toEqual({ id: 'person', params: { characterId } });
        expect(routeHash(route)).toBe(hash);
      }),
      { seed: 20261226, numRuns: 80 },
    );
  });

  it('property: tokens that are not safe ids fall back to the menu (fast-check)', () => {
    const unsafeToken = fc.oneof(
      fc.constant(''),
      fc.constant('..'),
      fc.stringMatching(/^[^A-Za-z0-9_-]+$/).filter((value) => value.length > 0 && value !== '/'),
      fc.stringMatching(/^[A-Za-z0-9_-]{129,200}$/),
    );
    fc.assert(
      fc.property(unsafeToken, (token) => {
        expect(matchRoute(`#/game/person/${token}`)).toEqual({ id: 'menu', params: {} });
      }),
      { seed: 20261226, numRuns: 80 },
    );
  });
});

describe('M10 routes: ROUTES table completeness and stage labels', () => {
  it('registers all nine stage-1 routes and the thirteen stage-2 routes with required fields', () => {
    expect(ROUTES).toHaveLength(22);
    expect(ROUTES.filter((spec) => spec.phase === 1).map((spec) => spec.id)).toEqual([...STAGE1_IDS]);
    expect(ROUTES.filter((spec) => spec.phase === 2).map((spec) => spec.id)).toEqual([...STAGE2_IDS]);
    expect(new Set(ROUTES.map((spec) => spec.id)).size).toBe(ROUTES.length);
    expect(new Set(ROUTES.map((spec) => spec.hash)).size).toBe(ROUTES.length);
    const capabilities = ['any', 'standard-legacy', 'career-combat', 'civilization'];
    for (const spec of ROUTES) {
      expect(spec.title.length).toBeGreaterThan(0);
      expect(capabilities).toContain(spec.capability);
      expect(typeof spec.developerOnly).toBe('boolean');
      expect([1, 2]).toContain(spec.phase);
      expect(spec.hash.startsWith('#/')).toBe(true);
    }
    expect(ROUTES.filter((spec) => spec.developerOnly).map((spec) => spec.id)).toEqual(['developer']);
  });

  it('stage-1 specs resolve by exact hash, pad the person pattern, and stage-2 specs stay phase 2', () => {
    for (const spec of ROUTES.filter((entry) => entry.phase === 1)) {
      if (spec.id === 'person') {
        expect(spec.hash).toBe('#/game/person/:characterId');
        expect(matchRouteSpec('#/game/person/character_000001')?.id).toBe('person');
        expect(matchRouteSpec('#/game/person/')).toBeNull();
      } else {
        expect(matchRouteSpec(spec.hash)?.id).toBe(spec.id);
      }
    }
    for (const spec of ROUTES.filter((entry) => entry.phase === 2)) {
      expect(spec.phase).toBe(2);
      expect(spec.hash).toBe(`#/game/${spec.id}`);
      expect(matchRouteSpec(spec.hash)).toBe(spec);
      expect(matchRoute(spec.hash)).toEqual({ id: 'menu', params: {} });
    }
    expect(matchRouteSpec('#/game/does-not-exist')).toBeNull();
  });

  it('fixes primary navigation order and marks stage-2 map/skills disabled with a reason', () => {
    expect(PRIMARY_NAV.map((item) => item.label)).toEqual(['近况', '地图', '人物', '修行']);
    expect(PRIMARY_NAV.map((item) => item.routeId)).toEqual(['home', 'map', 'people', 'skills']);
    const disabled = PRIMARY_NAV.filter((item) => item.disabledReason !== null);
    expect(disabled.map((item) => item.routeId)).toEqual(['map', 'skills']);
    for (const item of disabled) expect(item.disabledReason).toBe(ROUTE_REASON.phase2);
    expect(ROUTE_REASON.phase2).toBe('阶段 2 接入');
  });

  it('keeps desktop navigation in three groups and hides stage-2 pages from ordinary navigation', () => {
    expect(NAV_GROUPS.map((group) => group.title)).toEqual(['自己', '天下', '管理']);
    for (const developer of [false, true]) {
      const groups = visibleNavGroups(developer);
      expect(groups).toHaveLength(3);
      for (const group of groups) {
        for (const item of group.items) {
          expect(item.phase).toBe(1);
          if (item.developerOnly) expect(developer).toBe(true);
        }
      }
    }
    const developerOffIds = visibleNavGroups(false).flatMap((group) => group.items.map((item) => item.routeId));
    expect(developerOffIds).not.toContain('map');
    expect(developerOffIds).not.toContain('skills');
    expect(developerOffIds).not.toContain('developer');
    expect(developerOffIds).toEqual(expect.arrayContaining(['home', 'people', 'chronicle', 'saves', 'settings']));
    const developerOnIds = visibleNavGroups(true).flatMap((group) => group.items.map((item) => item.routeId));
    expect(developerOnIds).toContain('developer');
    expect(MORE_NAV_ITEMS.map((item) => item.routeId)).toEqual(
      expect.arrayContaining(['menu', 'new', 'chronicle', 'saves', 'settings', 'developer']),
    );
    expect(visibleMoreNavItems(false).map((item) => item.routeId)).not.toContain('developer');
    expect(visibleMoreNavItems(true).map((item) => item.routeId)).toContain('developer');
  });
});

describe('M10 routes: guards, developer mode and page modules', () => {
  it('redirects only the four session routes to menu without a session while menu/new/saves/settings stay reachable', () => {
    for (const { hash, id } of STAGE1_SPECS) {
      if (!['menu', 'new', 'saves', 'settings'].includes(id)) continue;
      const guarded = guardRoute(hash, NONE_SESSION);
      expect(guarded.route, hash).toEqual({ id, params: {} });
      expect(guarded.fallback, hash).toBeNull();
      expect(guarded.redirected, hash).toBe(false);
      expect(guarded.reason, hash).toBeNull();
    }
    for (const hash of [
      '#/game/home',
      '#/game/people',
      '#/game/person/character_000001',
      '#/game/chronicle',
    ]) {
      const guarded = guardRoute(hash, NONE_SESSION);
      expect(guarded.route, hash).toEqual({ id: 'menu', params: {} });
      expect(guarded.fallback, hash).toBe('no-session');
      expect(guarded.redirected, hash).toBe(true);
      expect(guarded.reason, hash).toBe(ROUTE_REASON.noSession);
    }
  });

  it('matrix: routes × session kind (none/m9/m5/m6) × developer (false/true) follows architect ruling A and is idempotent', () => {
    for (const { hash, id } of STAGE1_SPECS) {
      for (const kind of SESSION_KINDS) {
        for (const developer of [false, true]) {
          const label = `${hash} ${kind} developer=${developer}`;
          const snapshot = guardSnapshot(kind, developer);
          const guarded = guardRoute(hash, snapshot);
          const expected = expectedGuardOutcome(id, kind, developer);
          expect(guarded.route.id, label).toBe(expected.routeId);
          expect(guarded.fallback, label).toBe(expected.fallback);
          expect(guarded.redirected, label).toBe(expected.fallback !== null);
          if (expected.fallback === null) {
            expect(guarded.reason, label).toBeNull();
          } else {
            expect(guarded.reason, label).toBe(REASON_BY_CODE[expected.fallback]);
          }
          expect(guarded.spec?.id, label).toBe(id);
          if (expected.routeId === 'person') {
            expect(guarded.route.params, label).toEqual({ characterId: 'character_000001' });
          } else {
            expect(guarded.route.params, label).toEqual({});
          }
          // No redirect loop: re-guarding the resolved route never redirects again.
          const again = guardRoute(routeHash(guarded.route), snapshot);
          expect(again.route, label).toEqual(guarded.route);
          expect(again.fallback, label).toBeNull();
          expect(again.redirected, label).toBe(false);
        }
      }
    }
  });

  it('requires developer=true for the developer route, otherwise redirects to settings with a reason', () => {
    const denied = guardRoute('#/game/developer', ACTIVE_SESSION);
    expect(denied.route).toEqual({ id: 'settings', params: {} });
    expect(denied.fallback).toBe('developer-only');
    expect(denied.redirected).toBe(true);
    expect(denied.reason).toBe(ROUTE_REASON.developerOnly);
    expect(denied.reason).toContain('开发者');

    const allowed = guardRoute('#/game/developer', DEVELOPER_SESSION);
    expect(allowed).toMatchObject({
      route: { id: 'developer', params: {} },
      fallback: null,
      redirected: false,
      reason: null,
    });
    expect(guardRoute('#/game/home', DEVELOPER_SESSION)).toMatchObject({ route: { id: 'home' }, fallback: null });

    // No session keeps the same developer switch guard (never a session requirement).
    const noSessionDenied = guardRoute('#/game/developer', NONE_SESSION);
    expect(noSessionDenied).toMatchObject({
      route: { id: 'settings', params: {} },
      fallback: 'developer-only',
      redirected: true,
      reason: ROUTE_REASON.developerOnly,
    });
    const noSessionAllowed = guardRoute('#/game/developer', guardSnapshot('none', true));
    expect(noSessionAllowed).toMatchObject({
      route: { id: 'developer', params: {} },
      fallback: null,
      redirected: false,
      reason: null,
    });
  });

  it('routes invalid hashes to menu and stage-2 hashes to the explicit stage-2 reason', () => {
    const invalid = guardRoute('#/game/person/bad id', ACTIVE_SESSION);
    expect(invalid).toMatchObject({ route: { id: 'menu' }, fallback: 'invalid', redirected: true, spec: null });
    expect(invalid.reason).toBe(ROUTE_REASON.invalid);

    for (const spec of ROUTES.filter((entry) => entry.phase === 2)) {
      const guarded = guardRoute(spec.hash, DEVELOPER_SESSION);
      expect(guarded.route).toEqual({ id: 'menu', params: {} });
      expect(guarded.fallback).toBe('phase2');
      expect(guarded.redirected).toBe(true);
      expect(guarded.reason).toBe('阶段 2 接入');
      expect(guarded.spec?.id).toBe(spec.id);
    }
  });

  it('property: guardRoute never throws and always returns a safe, consistent and idempotent route (fast-check)', () => {
    const snapshot = fc.record({
      sessionKind: fc.constantFrom<SessionKind>('none', 'm9', 'm5', 'm6'),
      developer: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.string(), snapshot, (hash, { sessionKind, developer }) => {
        const guard = guardSnapshot(sessionKind, developer);
        const guarded = guardRoute(hash, guard);
        expect(STAGE1_IDS).toContain(guarded.route.id);
        expect(['invalid', 'phase2', 'no-session', 'developer-only', null]).toContain(guarded.fallback);
        expect(guarded.redirected).toBe(guarded.fallback !== null);
        if (guarded.fallback === null) {
          expect(guarded.reason).toBeNull();
        } else {
          expect(typeof guarded.reason).toBe('string');
          expect((guarded.reason ?? '').length).toBeGreaterThan(0);
        }
        if (sessionKind === 'none') {
          expect(['menu', 'new', 'saves', 'settings', 'developer']).toContain(guarded.route.id);
        }
        expect(() => routeHash(guarded.route)).not.toThrow();
        const again = guardRoute(routeHash(guarded.route), guard);
        expect(again.route).toEqual(guarded.route);
        expect(again.redirected).toBe(false);
      }),
      { seed: 20261226, numRuns: 120 },
    );
  });

  it('property: valid hashes agree with createUiActions.navigate and resolveHashRoute across the full guard matrix (fast-check)', async () => {
    const validHashArb = fc.constantFrom(...STAGE1_SPECS.map((spec) => spec.hash));
    const sessionKindArb = fc.constantFrom<SessionKind>(...SESSION_KINDS);
    await fc.assert(
      fc.asyncProperty(validHashArb, sessionKindArb, fc.boolean(), async (hash, kind, developer) => {
        const guard = guardSnapshot(kind, developer);
        const spec = STAGE1_SPECS.find((item) => item.hash === hash)!;
        const expected = expectedGuardOutcome(spec.id, kind, developer);

        const guarded = guardRoute(hash, guard);
        expect(guarded.route.id).toBe(expected.routeId);
        expect(guarded.fallback).toBe(expected.fallback);

        // Re-guarding the target never loops.
        const again = guardRoute(routeHash(guarded.route), guard);
        expect(again.route).toEqual(guarded.route);
        expect(again.redirected).toBe(false);

        // Real factory navigation (no private applyRouteGuard export) agrees on the target route.
        const store = createUiStore({ route: { id: 'menu', params: {} }, session: sessionFor(kind), developer });
        const navigations: string[] = [];
        const actions = createUiActions({
          port: stubPort(),
          store,
          navigate: (next) => {
            navigations.push(next);
          },
          prefsStorage: { read: () => null, write: () => undefined },
        });
        actions.navigate(hash);
        expect(store.getSnapshot().route).toEqual(guarded.route);
        expect(navigations).toEqual([routeHash(guarded.route)]);

        // Bootstrap hash resolution delegates to the same guard.
        const resolved = resolveHashRoute(hash, guard);
        expect(resolved.route).toEqual(guarded.route);
        expect(resolved.fallback).toBe(guarded.fallback);
        expect(resolved.redirected).toBe(guarded.redirected);
      }),
      { seed: 20261226, numRuns: STAGE1_SPECS.length * SESSION_KINDS.length * 2 },
    );
  });

  it('looks up page modules through the static glob and falls back to null for missing pages', () => {
    for (const spec of ROUTES) {
      const module = pageModuleFor(spec.id);
      if (module !== null) expect(typeof module.default).toBe('function');
      expect(typeof isPageAvailable(spec.id)).toBe('boolean');
    }
    expect(pageModuleFor('not-a-route' as RouteSpecId)).toBeNull();
    expect(isPageAvailable('not-a-route' as RouteSpecId)).toBe(false);
    const pagePropsShape: PageProps | null = null;
    expect(pagePropsShape).toBeNull();
  });
});
