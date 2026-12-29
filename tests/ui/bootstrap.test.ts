import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PrefsStorage } from '../../src/ui/actions';
import type { PortResult, UiPort } from '../../src/ui/adapters/port';
import {
  createUiApp,
  resolveHashRoute,
  type UiAppDeps,
} from '../../src/ui/bootstrap';
import { ROUTE_REASON } from '../../src/ui/routes';

function fail<T>(): PortResult<T> {
  return {
    ok: false,
    code: 'NOT_USED',
    dataStatus: 'unchanged',
    message: 'not used in bootstrap test',
    nextStep: 'not used in bootstrap test',
  };
}

function makeFakePort() {
  const calls: string[] = [];
  const port: UiPort = {
    capabilities: () => {
      calls.push('capabilities');
      return ['standard-legacy'];
    },
    async createWorld() {
      calls.push('createWorld');
      return fail();
    },
    async loadWorld() {
      calls.push('loadWorld');
      return fail();
    },
    async advance() {
      calls.push('advance');
      return fail();
    },
    async cancelAdvance() {
      calls.push('cancelAdvance');
      return fail();
    },
    async saveWorld() {
      calls.push('saveWorld');
      return fail();
    },
    async exportWorld() {
      calls.push('exportWorld');
      return fail();
    },
    async preflightImport() {
      calls.push('preflightImport');
      return fail();
    },
    async importWorld() {
      calls.push('importWorld');
      return fail();
    },
    async readPeople() {
      calls.push('readPeople');
      return fail();
    },
    async readPerson() {
      calls.push('readPerson');
      return fail();
    },
    async readChronicle() {
      calls.push('readChronicle');
      return fail();
    },
    async execute() {
      calls.push('execute');
      return fail();
    },
    async preflight() {
      calls.push('preflight');
      return fail();
    },
    async readDomain() {
      calls.push('readDomain');
      return fail();
    },
    async manage() {
      calls.push('manage');
      return fail();
    },
    async listCatalog() {
      calls.push('listCatalog');
      return { ok: true, value: [] };
    },
    async registerCatalogEntry() {
      calls.push('registerCatalogEntry');
      return fail();
    },
    async removeCatalogEntry() {
      calls.push('removeCatalogEntry');
      return fail();
    },
    async dispose() {
      calls.push('dispose');
    },
  };
  return { port, calls };
}

function memoryStorage(initial: string | null) {
  let text = initial;
  const storage: PrefsStorage = {
    read: () => text,
    write: (next) => {
      text = next;
    },
  };
  return { storage, read: () => text };
}

function createApp(
  initialHash: string,
  options: { storage?: PrefsStorage; leaveToLegacy?: () => void; navigate?: (hash: string) => void } = {},
) {
  const fake = makeFakePort();
  const navigations: string[] = [];
  const navigate = options.navigate ?? ((hash: string) => {
    navigations.push(hash);
  });
  const deps: UiAppDeps = {
    port: fake.port,
    prefsStorage: options.storage ?? memoryStorage(null).storage,
    navigate,
    ...(options.leaveToLegacy === undefined ? {} : { leaveToLegacy: options.leaveToLegacy }),
    initialHash,
  };
  const app = createUiApp(deps);
  return { ...app, navigations, port: fake.port, calls: fake.calls };
}

describe('M10 bootstrap: initial hash guards and cold-start state', () => {
  it('cold-starts at menu for the default entry, never trusts persisted developer:true, and loads no world during init', async () => {
    const storage = memoryStorage(JSON.stringify({
      schemaVersion: 1,
      developer: true,
      motion: 'reduced',
      helpSeen: true,
    }));
    const app = createApp('', { storage: storage.storage });

    expect(app.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });
    expect(app.store.getSnapshot().developer).toBe(false);
    expect(app.store.getSnapshot().prefs.developer).toBe(false);
    expect(app.store.getSnapshot().notices).toEqual([]);
    expect(app.navigations).toEqual([]);

    await app.actions.init();

    const snap = app.store.getSnapshot();
    expect(snap.developer).toBe(false);
    expect(snap.prefs.developer).toBe(false);
    expect(snap.prefs.motion).toBe('reduced');
    expect(snap.route).toEqual({ id: 'menu', params: {} });
    expect(snap.catalog).toEqual([]);
    expect(snap.session).toEqual({ kind: 'none' });
    // Routing/init only reads the catalog; it never opens a world.
    expect(app.calls).toEqual(['listCatalog']);
  });

  it('parses the initial hash through matchRoute + guard: no-session game → menu, developer-off → settings with reason, invalid → safe fallback', () => {
    const noSessionGame = createApp('#/game/home');
    expect(noSessionGame.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });
    expect(noSessionGame.store.getSnapshot().notices.some(
      (notice) => notice.code === 'ROUTE_NO_SESSION' && notice.message === ROUTE_REASON.noSession,
    )).toBe(true);
    expect(noSessionGame.navigations).toEqual(['#/menu']);

    const developer = createApp('#/game/developer');
    expect(developer.store.getSnapshot().route).toEqual({ id: 'settings', params: {} });
    expect(developer.store.getSnapshot().developer).toBe(false);
    expect(developer.store.getSnapshot().notices.some(
      (notice) => notice.code === 'DEVELOPER_OFF' && notice.message === ROUTE_REASON.developerOnly,
    )).toBe(true);
    expect(developer.navigations).toEqual(['#/game/settings']);

    const invalid = createApp('#/evil/path');
    expect(invalid.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });
    expect(invalid.store.getSnapshot().notices.some(
      (notice) => notice.code === 'ROUTE_INVALID' && notice.message === ROUTE_REASON.invalid,
    )).toBe(true);
    expect(invalid.navigations).toEqual(['#/menu']);

    const stage2 = createApp('#/game/map');
    expect(stage2.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });
    expect(stage2.store.getSnapshot().notices.some(
      (notice) => notice.code === 'ROUTE_NO_SESSION' && notice.message === ROUTE_REASON.noSession,
    )).toBe(true);
    expect(stage2.navigations).toEqual(['#/menu']);

    const reachable = createApp('#/new');
    expect(reachable.store.getSnapshot().route).toEqual({ id: 'new', params: {} });
    expect(reachable.store.getSnapshot().notices).toEqual([]);
    expect(reachable.navigations).toEqual([]);

    // Session-free routes are reachable on a cold start with no session.
    for (const [hash, id] of [
      ['#/game/saves', 'saves'], ['#/game/settings', 'settings'],
      ['#/game/mods', 'mods'], ['#/game/share', 'share'],
    ] as const) {
      const app = createApp(hash);
      expect(app.store.getSnapshot().route, hash).toEqual({ id, params: {} });
      expect(app.store.getSnapshot().notices, hash).toEqual([]);
      expect(app.navigations, hash).toEqual([]);
    }
  });

  it('resolveHashRoute normalizes the empty hash and delegates to guardRoute for session-free and developer routes', () => {
    const none = { session: { kind: 'none' as const }, developer: false };
    expect(resolveHashRoute('', none)).toMatchObject({ route: { id: 'menu' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/game/saves', none)).toMatchObject({ route: { id: 'saves' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/game/settings', none)).toMatchObject({ route: { id: 'settings' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/new', none)).toMatchObject({ route: { id: 'new' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/game/home', none)).toMatchObject({ route: { id: 'menu' }, fallback: 'no-session', redirected: true });
    expect(resolveHashRoute('#/game/people', none)).toMatchObject({ route: { id: 'menu' }, fallback: 'no-session', redirected: true });
    expect(resolveHashRoute('#/game/developer', none)).toMatchObject({ route: { id: 'settings' }, fallback: 'developer-only', redirected: true });
    expect(resolveHashRoute('#/game/developer', { session: { kind: 'none' }, developer: true }))
      .toMatchObject({ route: { id: 'developer' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/game/saves', { session: { kind: 'm9' }, developer: false }))
      .toMatchObject({ route: { id: 'saves' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/game/home', { session: { kind: 'm5' }, developer: false }))
      .toMatchObject({ route: { id: 'home' }, fallback: null, redirected: false });
    expect(resolveHashRoute('#/game/unknown', none)).toMatchObject({ route: { id: 'menu' }, fallback: 'invalid', redirected: true });
    expect(resolveHashRoute('#/game/map', none)).toMatchObject({ route: { id: 'menu' }, fallback: 'no-session', redirected: true });
    expect(resolveHashRoute('#/game/mods', none)).toMatchObject({ route: { id: 'mods' }, fallback: null, redirected: false });
  });

  it('property: arbitrary initial hashes never throw and always land on a safe session-free route with developer off (fast-check)', () => {
    fc.assert(
      fc.property(fc.string(), (hash) => {
        const app = createApp(hash);
        const snap = app.store.getSnapshot();
        expect(snap.developer).toBe(false);
        expect(snap.prefs.developer).toBe(false);
        expect(['menu', 'new', 'saves', 'settings', 'mods', 'share']).toContain(snap.route.id);
        if (snap.route.id === 'developer') throw new Error('developer route must never be the cold-start route');
        expect(snap.session).toEqual({ kind: 'none' });
      }),
      { seed: 20261226, numRuns: 80 },
    );
  });
});

describe('M10 bootstrap: prefs failure tolerance', () => {
  it('treats throwing prefs read/write as this-session-only failures without blocking or leaving developer on', async () => {
    const storage: PrefsStorage = {
      read: () => {
        throw new Error('storage disabled');
      },
      write: () => {
        throw new Error('quota exceeded');
      },
    };
    const app = createApp('', { storage });

    expect(() => app.store.getSnapshot()).not.toThrow();
    await expect(app.actions.init()).resolves.toBeUndefined();

    let snap = app.store.getSnapshot();
    expect(snap.developer).toBe(false);
    expect(snap.prefs).toEqual({ schemaVersion: 1, developer: false, motion: 'system', helpSeen: false });
    expect(snap.operation).toEqual({ status: 'idle' });
    const readNotice = snap.notices.find((notice) => notice.code === 'PREFS_READ_FAILED');
    expect(readNotice?.persistent).toBe(true);
    expect(readNotice?.message).toContain('本次');

    app.actions.setPref('motion', 'reduced');
    snap = app.store.getSnapshot();
    expect(snap.prefs.motion).toBe('reduced');
    expect(snap.developer).toBe(false);
    const writeNotice = snap.notices.find((notice) => notice.code === 'PREFS_WRITE_FAILED');
    expect(writeNotice?.persistent).toBe(true);
    expect(writeNotice?.message).toContain('本次有效');

    // Play is not blocked: a failed prefs write still keeps developer false and
    // a valid action flow usable.
    expect(snap.notices.some((notice) => notice.code === 'PREFS_READ_FAILED')).toBe(true);
  });
});

describe('M10 bootstrap: actions ↔ store wiring', () => {
  it('connects injected navigate/leaveToLegacy/prefsStorage to the shared store through actions', async () => {
    const storage = memoryStorage(null);
    const calls: string[] = [];
    const app = createApp('#/menu', {
      storage: storage.storage,
      navigate: (hash) => {
        calls.push(`navigate:${hash}`);
      },
      leaveToLegacy: () => {
        calls.push('legacy');
      },
    });
    await app.actions.init();

    app.actions.navigate('#/new');
    expect(app.store.getSnapshot().route).toEqual({ id: 'new', params: {} });
    expect(calls.at(-1)).toBe('navigate:#/new');

    // No session yet: game routes are guarded back to the menu.
    app.actions.navigate('#/game/home');
    expect(app.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });
    expect(calls.at(-1)).toBe('navigate:#/menu');

    // Non-whitelisted hashes never reach the injected navigate.
    const before = calls.length;
    app.actions.navigate('#/hack/../admin');
    app.actions.navigate('javascript:alert(1)');
    expect(calls.length).toBe(before);

    app.actions.selectCharacter('character_000001');
    expect(app.store.getSnapshot().selection.characterId).toBe('character_000001');

    app.actions.setPref('helpSeen', true);
    expect(JSON.parse(storage.read() ?? '{}').helpSeen).toBe(true);

    app.actions.setPref('developer', true);
    expect(app.store.getSnapshot().developer).toBe(true);
    await app.actions.openLegacy();
    expect(app.store.getSnapshot().session).toEqual({ kind: 'none' });
    expect(calls.at(-1)).toBe('legacy');

    // dismissNotice operates on the same store the shell reads.
    await app.actions.advance(1);
    const noticesBefore = app.store.getSnapshot().notices.length;
    expect(noticesBefore).toBeGreaterThan(0);
    app.actions.dismissNotice(0);
    expect(app.store.getSnapshot().notices.length).toBe(noticesBefore - 1);
  });
});

describe('M11 A17: first-screen static chunk carries no engine adapter, worker, three or legacy UI', () => {
  const read = (relative: string): string => readFileSync(resolve(process.cwd(), relative), 'utf8');

  it('main.tsx only dynamically imports the router and never statically imports adapters/workers/simulation/app/three', () => {
    const main = read('src/ui/main.tsx');
    expect(main).toContain("import('./adapters/router')");
    for (const forbidden of [
      "from './adapters/m6'", "from './adapters/m9'", "from './adapters/router'",
      "from '../workers/", "from '../simulation/", "from '../persistence/",
      "from '../app/", "from 'three'", "from './adapters/portable'",
    ]) {
      expect(main.includes(forbidden), forbidden).toBe(false);
    }
  });

  it('shell.tsx stays presentational (no actions/workers/persistence/simulation/app imports)', () => {
    const shell = read('src/ui/shell.tsx');
    for (const forbidden of [
      "from './actions'", "from '../workers/", "from '../simulation/",
      "from '../persistence/", "from '../app/", "from 'three'",
      'adapters/m6', 'adapters/m9', 'adapters/router', 'adapters/portable',
      'adapters/catalog', 'adapters/m6Domains',
    ]) {
      expect(shell.includes(forbidden), forbidden).toBe(false);
    }
    // Lazy page wrapper ships a loading state and a retryable failure state.
    expect(shell).toContain('正在加载页面');
    expect(shell).toContain('重试加载');
    expect(shell).toContain('页面加载失败');
  });

  it('routes.ts keeps stage-1 pages eager and excludes them from the lazy glob; no engine/worker imports', () => {
    const routes = read('src/ui/routes.ts');
    for (const forbidden of [
      "from '../workers/", "from '../simulation/",
      "from '../persistence/", "from '../app/", "from 'three'",
      'adapters/m6', 'adapters/m9', 'adapters/router', 'adapters/portable',
      'adapters/catalog', 'adapters/m6Domains',
    ]) {
      expect(routes.includes(forbidden), forbidden).toBe(false);
    }
    expect(routes).toContain("'./pages/menu.tsx'");
    expect(routes).toContain("'./pages/developer.tsx'");
    expect(routes).toContain("'!./pages/menu.tsx'");
    expect(routes).toContain("'!./pages/developer.tsx'");
    expect(routes).toContain("'./pages/*.tsx'");
  });

  it('router.ts lazy-loads both adapters via dynamic import and has no static adapter/worker imports', () => {
    const router = read('src/ui/adapters/router.ts');
    expect(router).toContain("import('./m6')");
    expect(router).toContain("import('./m9')");
    expect(router.includes("from './m6'")).toBe(false);
    expect(router.includes("from './m9'")).toBe(false);
    expect(router.includes("from '../../workers/")).toBe(false);
    expect(router.includes("from '../../simulation/")).toBe(false);
    expect(router.includes("from '../../app/")).toBe(false);
    expect(router.includes("from 'three'")).toBe(false);
  });
});
