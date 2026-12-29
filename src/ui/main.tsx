/**
 * M10 unified UI entry (design §3.1, §3.3, D53/D55).
 *
 * The only UI module allowed to touch DOM globals: mounts the shell, mirrors
 * `location.hash` into the store through the C2 route guards, injects a
 * whitelist-only `navigate`, wraps `localStorage` prefs under the C1 key,
 * registers the `saves.tsx` browser download handler for the boot lifetime, and
 * reports uncaught errors as store notices. It never statically imports an
 * engine adapter, the legacy views (`src/app/**`), simulation code or three, so
 * the first-screen static chunk carries none of them (A17).
 */
import { render } from 'preact';

import { UI_PREFS_WRITE_FAILED_MESSAGE } from './adapters/labels';
import type { PrefsStorage } from './actions';
import {
  createUiApp,
  ROUTE_GUARD_NOTICE_CODES,
  resolveHashRoute,
} from './bootstrap';
import type { Notice, RouteId, UiStore } from './model';
import { registerSaveDownloadHandler, type SaveDownloadHandler } from './pages/saves';
import { matchRouteSpec, routeHash } from './routes';
import { GameShell } from './shell';
import { UI_PREFS_STORAGE_KEY } from './store';
import './style.css';

/** Browser download boundary injected into saves so the page never touches anchor/Blob APIs. */
export interface BrowserDownloadEnv {
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
  readonly createAnchor: () => HTMLAnchorElement;
  readonly mountAnchor: (anchor: HTMLAnchorElement) => void;
  readonly unmountAnchor: (anchor: HTMLAnchorElement) => void;
}

/** Creates the browser download handler for `saves.tsx` (`.shinobi-ui.json` JSON blob). */
export function createBrowserSaveDownloadHandler(env: BrowserDownloadEnv): SaveDownloadHandler {
  return (fileName, text) => {
    const url = env.createObjectURL(new Blob([text], { type: 'application/json' }));
    const anchor = env.createAnchor();
    anchor.href = url;
    anchor.download = fileName;
    try {
      env.mountAnchor(anchor);
      anchor.click();
    } finally {
      env.unmountAnchor(anchor);
      env.revokeObjectURL(url);
    }
  };
}

/** Default DOM/URL implementation of the browser download boundary. */
export function defaultBrowserDownloadEnv(): BrowserDownloadEnv {
  return {
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    createAnchor: () => document.createElement('a'),
    mountAnchor: (anchor) => {
      document.body.appendChild(anchor);
    },
    unmountAnchor: (anchor) => {
      anchor.remove();
    },
  };
}

/** Registers the download handler for this app instance; returns the cleanup. */
export function installSaveDownloadHandler(
  register: (handler: SaveDownloadHandler | null) => void,
  env: BrowserDownloadEnv,
): () => void {
  register(createBrowserSaveDownloadHandler(env));
  return () => {
    register(null);
  };
}

const UNCAUGHT_DETAIL_MAX = 200;

function errorDetail(value: unknown): string {
  if (value instanceof Error) return value.message.length > 0 ? value.message : value.name;
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '未知错误';
  try {
    return String(value);
  } catch {
    return '未知错误';
  }
}

function uncaughtMessage(label: string, value: unknown): string {
  const detail = errorDetail(value).slice(0, UNCAUGHT_DETAIL_MAX);
  return `页面发生${label}：${detail}。若有操作正在进行，请重试或重新打开存档核验。`;
}

function pushErrorNotice(store: UiStore, code: string, message: string): void {
  const notice: Notice = { kind: 'error', message, persistent: true, code };
  store.setState((current) => ({ ...current, notices: [...current.notices, notice] }));
}

/** Whitelist-only navigation injected into the action layer. */
function navigate(hash: string): void {
  if (typeof hash !== 'string' || matchRouteSpec(hash) === null) return;
  if (window.location.hash === hash) return;
  window.location.hash = hash;
}

/** Developer entry leaves the unified worker/lock lifetime before loading legacy. */
function leaveToLegacy(): void {
  window.location.href = './legacy.html';
}

/**
 * localStorage prefs adapter under the C1 key. Read/write failures are caught
 * here so they never block play or escape as uncaught exceptions; the failure
 * is reported as a "this session only" notice on the store returned by
 * `createUiApp` (bound through the getter before any action can call it).
 */
function createPrefsStorage(getStore: () => UiStore | null): PrefsStorage {
  const report = (code: string, message: string): void => {
    const store = getStore();
    if (store === null) return;
    pushErrorNotice(store, code, message);
  };
  return {
    read(): string | null {
      try {
        return window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
      } catch {
        report('PREFS_READ_FAILED', '偏好读取失败，本次使用默认设置（开发者模式关闭）。');
        return null;
      }
    },
    write(text: string): void {
      try {
        window.localStorage.setItem(UI_PREFS_STORAGE_KEY, text);
      } catch {
        report('PREFS_WRITE_FAILED', UI_PREFS_WRITE_FAILED_MESSAGE);
      }
    },
  };
}

function sameRoute(leftId: RouteId, leftParams: Readonly<Record<string, string>>, rightId: RouteId, rightParams: Readonly<Record<string, string>>): boolean {
  return leftId === rightId && JSON.stringify(leftParams) === JSON.stringify(rightParams);
}

/**
 * `hashchange` handler: guard the requested hash (no-session game routes →
 * `#/menu`, developer-only while developer is off → `#/settings` with reason),
 * write the safe route into the store, and canonicalize the address. Routing
 * never loads a world by itself.
 */
function syncRouteFromHash(store: UiStore): void {
  const guarded = resolveHashRoute(window.location.hash, store.getSnapshot());
  const current = store.getSnapshot().route;
  if (!sameRoute(current.id, current.params, guarded.route.id, guarded.route.params)) {
    store.setState((state) => ({ ...state, route: guarded.route }));
  }
  const fallback = guarded.fallback;
  const reason = guarded.reason;
  if (fallback !== null && reason !== null) {
    pushErrorNotice(store, ROUTE_GUARD_NOTICE_CODES[fallback], reason);
  }
  if (guarded.redirected) {
    navigate(routeHash(guarded.route));
  }
}

function boot(): Promise<void> {
  // M11 §5.1/§5.6: the router (catalog + single-session engine switching) loads
  // as its own chunk; M6/M9 adapters are lazily imported inside the router, so
  // the first screen carries no engine adapter, worker, three or legacy view.
  return import('./adapters/router').then(({ createUiRouter }) => {
    const port = createUiRouter();
    let store: UiStore | null = null;
    const prefsStorage = createPrefsStorage(() => store);
    const app = createUiApp({
      port,
      prefsStorage,
      navigate,
      leaveToLegacy,
      initialHash: window.location.hash,
    });
    store = app.store;
    const { actions } = app;

    // Browser export/import transfer: saves.tsx owns the handler slot; this
    // entry owns the DOM/Blob implementation and clears it when the document
    // leaves (bfcache restores keep the handler registered).
    const uninstallDownload = installSaveDownloadHandler(
      registerSaveDownloadHandler,
      defaultBrowserDownloadEnv(),
    );
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) uninstallDownload();
    });

    window.addEventListener('hashchange', () => {
      syncRouteFromHash(app.store);
    });

    // Global fallback: uncaught sync errors and unhandled rejections become
    // error notices instead of vanishing; the shell's error boundary covers
    // render errors separately.
    window.addEventListener('error', (event) => {
      pushErrorNotice(app.store, 'UNCAUGHT_ERROR', uncaughtMessage('未捕获错误', event.error ?? event.message));
    });
    window.addEventListener('unhandledrejection', (event) => {
      pushErrorNotice(app.store, 'UNHANDLED_REJECTION', uncaughtMessage('未处理的异步错误', event.reason));
    });

    // beforeunload: no async save promise here (design §4.2) — saves are explicit only.

    const container = document.getElementById('app');
    if (container !== null) {
      render(<GameShell store={app.store} actions={actions} />, container);
    }

    return actions.init().catch((error: unknown) => {
      pushErrorNotice(app.store, 'INIT_FAILED', uncaughtMessage('初始化错误', error));
    });
  });
}

// Browser entry bootstrap; guarded so node tests can import the download helper
// without touching DOM globals (adapters chunk still loads only in the browser).
if (typeof document !== 'undefined') {
  void boot().catch((error: unknown) => {
    // Adapter chunk failed to load before the store existed: show a static
    // message instead of leaving a blank page or an uncaught rejection.
    const container = document.getElementById('app');
    if (container !== null) {
      container.textContent = uncaughtMessage('启动错误', error);
    }
  });
}
