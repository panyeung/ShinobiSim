/**
 * M10 unified UI shell (design §3.1, §3.3, §5, §6, D53/D55).
 *
 * Pure presentation over the immutable external store: title, three-group
 * desktop navigation, four-item primary/mobile navigation + more sheet,
 * advance/operation status, notices, `h1 tabindex=-1` focus management, a
 * route + last-non-none-session keyed Guard and global error boundaries. It
 * never imports
 * `src/ui/actions.ts`, workers, persistence or simulation code.
 */
import { Component } from 'preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, UiActions } from './adapters/port';
import type { OperationState, Route, SessionScope, UiSession, UiSnapshot, UiStore } from './model';
import { Notice as NoticeView } from './parts/notice';
import { Button } from './parts/button';
import { ErrorPanel } from './parts/error-panel';
import { Progress } from './parts/progress';
import {
  createLazyPageController,
  guardRoute,
  lazyPageLoaderFor,
  pageLoadKind,
  pageModuleFor,
  PRIMARY_NAV,
  ROUTES,
  ROUTE_REASON,
  routeHash,
  visibleMoreNavItems,
  visibleNavGroups,
  type LazyLoadStatus,
  type LazyPageController,
  type NavItem,
  type RouteGuardCode,
  type RouteSpec,
  type RouteSpecId,
} from './routes';
import { useUiStore } from './useStore';

export const RETURN_TO_MENU_HASH = '#/menu';
export const UNAVAILABLE_PAGE_TITLE = '尚未接入';
export const MORE_SHEET_ID = 'ui-more-sheet';

export type MoreSheetKeyOutcome = 'close' | 'ignore';

/** Only Escape (exact key) dismisses the mobile more-sheet; all other keys pass through. */
export function moreSheetKeyOutcome(key: string): MoreSheetKeyOutcome {
  return key === 'Escape' ? 'close' : 'ignore';
}

const MORE_SHEET_FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface ThreePartError {
  readonly happened: string;
  readonly dataStatus: string;
  readonly nextStep: string;
}

export interface UncaughtErrorReport extends ThreePartError {
  readonly code: string;
  readonly detail: string | null;
}

export interface FallbackReport extends ThreePartError {
  readonly code: string;
  readonly returnHash: string;
}

function errorCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === 'string' && code.trim().length > 0) return code;
  }
  if (error instanceof Error && error.name.trim().length > 0) return error.name;
  return 'UNCAUGHT_ERROR';
}

function errorDetailOf(error: unknown): string | null {
  if (error instanceof Error) {
    const message = error.message;
    return message.length > 0 ? `${error.name}: ${message}` : error.name;
  }
  if (typeof error === 'string') return error.length > 0 ? error : null;
  if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') return String(error);
  return null;
}

/** Categorises any uncaught render/component error into three-part copy plus technical detail. */
export function describeUncaughtError(error: unknown): UncaughtErrorReport {
  return {
    happened: '页面渲染或组件运行出错，当前内容无法显示。',
    dataStatus: '页面错误本身不会写入存档；若刚提交过操作而结果尚未确认，请先导出或重载后再继续。',
    nextStep: '可返回开始页（菜单）继续操作，或重试当前页；技术信息见折叠详情。',
    code: errorCodeOf(error),
    detail: errorDetailOf(error),
  };
}

const ROUTE_FALLBACK_COPY: Readonly<Record<RouteGuardCode, FallbackReport>> = {
  invalid: {
    happened: '地址无法识别，已返回开始页。',
    dataStatus: '未改动任何存档或世界数据。',
    nextStep: '请从开始页继续、新建或导入世界。',
    code: 'ROUTE_INVALID',
    returnHash: RETURN_TO_MENU_HASH,
  },
  phase2: {
    happened: '该页面属于阶段 2，尚未接入。',
    dataStatus: '未改动任何存档或世界数据。',
    nextStep: '请使用阶段 1 可用入口，或返回开始页。',
    code: 'ROUTE_PHASE_2',
    returnHash: RETURN_TO_MENU_HASH,
  },
  'no-session': {
    happened: '当前没有打开的会话，不能进入游戏页面。',
    dataStatus: '未改动任何存档或世界数据。',
    nextStep: '已返回开始页，请新建或继续游戏。',
    code: 'ROUTE_NO_SESSION',
    returnHash: RETURN_TO_MENU_HASH,
  },
  'developer-only': {
    happened: '开发者模式未开启，不能进入开发者页面。',
    dataStatus: '未改动任何存档或世界数据。',
    nextStep: '已返回设置，可在开启开发者模式后再访问。',
    code: 'ROUTE_DEVELOPER_ONLY',
    returnHash: '#/game/settings',
  },
};

export function describeRouteFallback(fallback: RouteGuardCode): FallbackReport {
  return { ...ROUTE_FALLBACK_COPY[fallback] };
}

export function describeUnavailablePage(title: string): FallbackReport {
  return {
    happened: `「${title}」${UNAVAILABLE_PAGE_TITLE}，当前无法显示。`,
    dataStatus: '未改动任何存档或世界数据。',
    nextStep: '可返回开始页（菜单），或使用阶段 1 已接入的页面。',
    code: 'PAGE_NOT_WIRED',
    returnHash: RETURN_TO_MENU_HASH,
  };
}

/** The last non-none session identity that owned the mounted page. */
export interface PageSessionIdentity {
  readonly scope: SessionScope;
  readonly epoch: number;
}

/**
 * D63: keep the last non-none session key while the session is cleared to
 * none (session switches pass through none). A new scope or epoch replaces it.
 */
export function rememberPageSession(
  previous: PageSessionIdentity | null,
  session: UiSession,
): PageSessionIdentity | null {
  if (session.kind === 'none') return previous;
  if (
    previous !== null
    && previous.epoch === session.epoch
    && previous.scope.engine === session.scope.engine
    && previous.scope.worldId === session.scope.worldId
    && previous.scope.branchId === session.scope.branchId
  ) {
    return previous;
  }
  return { scope: session.scope, epoch: session.epoch };
}

export function pageKeyFor(route: Route, session: PageSessionIdentity | null): string {
  const hash = routeHash(route);
  if (session === null) return `${hash}:none`;
  const { engine, worldId, branchId } = session.scope;
  return `${hash}:${session.epoch}:${engine}:${worldId}:${branchId}`;
}

function operationStatusText(status: DataStatus): string {
  switch (status) {
    case 'saved':
      return '数据已保存。';
    case 'unchanged':
      return '数据未改变。';
    case 'unknown':
      return '数据状态无法确认，请先导出或重载核验。';
    default:
      return '数据状态未知。';
  }
}

export interface ShellErrorBoundaryProps {
  readonly onReturnToMenu: () => void;
  readonly children?: ComponentChildren;
}

export interface ShellErrorBoundaryState {
  readonly error: UncaughtErrorReport | null;
}

/** Global/page error boundary: renders three-part ErrorPanel; menu stays reachable. */
export class ShellErrorBoundary extends Component<ShellErrorBoundaryProps, ShellErrorBoundaryState> {
  override state: ShellErrorBoundaryState = { error: null };

  static override getDerivedStateFromError(error: unknown): ShellErrorBoundaryState {
    return { error: describeUncaughtError(error) };
  }

  override componentDidCatch(error: unknown, _errorInfo: unknown): void {
    // State was already derived in getDerivedStateFromError; keep no side effects here.
    void error;
  }

  override render(): ComponentChildren {
    const report = this.state.error;
    if (report === null) return this.props.children;
    return (
      <ErrorPanel
        title="页面出错"
        message={report.happened}
        dataStatus={report.dataStatus}
        nextStep={report.nextStep}
        code={report.code}
        detail={report.detail}
        actions={
          <a
            class="ui-button ui-button-primary"
            href={RETURN_TO_MENU_HASH}
            onClick={(event) => {
              event.preventDefault();
              this.props.onReturnToMenu();
            }}
          >
            返回开始页
          </a>
        }
      />
    );
  }
}

export interface ShellProps {
  readonly store: UiStore;
  readonly actions: UiActions;
}

function specForRouteId(routeId: RouteSpecId): RouteSpec | null {
  return ROUTES.find((spec) => spec.id === routeId) ?? null;
}

function navHash(routeId: RouteSpecId): string | null {
  if (routeId === 'person') return null;
  return specForRouteId(routeId)?.hash ?? null;
}

interface NavLinkProps {
  readonly item: NavItem;
  readonly currentRoute: Route;
  readonly onNavigate: (hash: string) => void;
}

function NavLink(props: NavLinkProps): ComponentChildren {
  const { item, currentRoute, onNavigate } = props;
  const current =
    currentRoute.id === item.routeId ||
    (item.routeId === 'people' && currentRoute.id === 'person');
  const hash = navHash(item.routeId);
  if (item.disabledReason !== null || hash === null) {
    return (
      <span
        class="ui-nav-item ui-nav-disabled"
        aria-disabled="true"
        data-nav-disabled={item.routeId}
      >
        <span class="ui-nav-label">{item.label}</span>
        <span class="ui-nav-reason">{item.disabledReason ?? UNAVAILABLE_PAGE_TITLE}</span>
      </span>
    );
  }
  return (
    <a
      class="ui-nav-item"
      href={hash}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        event.preventDefault();
        onNavigate(hash);
      }}
    >
      <span class="ui-nav-label">{item.label}</span>
    </a>
  );
}

interface ShellLayoutProps {
  readonly snapshot: UiSnapshot;
  readonly actions: UiActions;
}

interface LazyPageProps {
  readonly routeId: RouteSpecId;
  readonly routeKey: string;
  readonly snapshot: UiSnapshot;
  readonly actions: UiActions;
}

/**
 * Lazy stage-2 page wrapper: explicit loading state, retryable failure state
 * with three-part copy, and a ready render. The controller keeps the retry
 * counter so a failed chunk load can be retried without a reload.
 */
function LazyPage(props: LazyPageProps): ComponentChildren {
  const controllerRef = useRef<LazyPageController | null>(null);
  const [status, setStatus] = useState<LazyLoadStatus>({ kind: 'loading' });

  useEffect(() => {
    const loader = lazyPageLoaderFor(props.routeId);
    const controller = createLazyPageController(loader ?? (async () => null));
    controllerRef.current = controller;
    let alive = true;
    setStatus({ kind: 'loading' });
    void controller.load().then((next) => {
      if (alive) setStatus(next);
    });
    return () => {
      alive = false;
    };
  }, [props.routeId, props.routeKey]);

  const retry = (): void => {
    const controller = controllerRef.current;
    if (controller === null) return;
    setStatus({ kind: 'loading' });
    void controller.retry().then(setStatus);
  };

  if (status.kind === 'loading') {
    return (
      <div class="ui-lazy-page" data-state="loading" role="status" aria-live="polite">
        正在加载页面…
      </div>
    );
  }
  if (status.kind === 'failed') {
    return (
      <ErrorPanel
        title="页面加载失败"
        message={status.message}
        dataStatus="未改动任何存档或世界数据。"
        nextStep="可重试加载当前页面，或返回开始页（菜单）。"
        code={status.code}
        actions={<Button onClick={retry}>重试加载</Button>}
      />
    );
  }
  const Page = status.module.default;
  return <Page snapshot={props.snapshot} actions={props.actions} />;
}

function ShellLayout(props: ShellLayoutProps): ComponentChildren {
  const { snapshot, actions } = props;
  const [moreOpen, setMoreOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const moreToggleRef = useRef<HTMLButtonElement>(null);
  const moreSheetRef = useRef<HTMLDivElement>(null);
  const lastPageSessionRef = useRef<PageSessionIdentity | null>(null);

  const closeMoreSheet = (): void => {
    setMoreOpen(false);
    moreToggleRef.current?.focus();
  };

  const requestedHash = routeHash(snapshot.route);
  const guarded = guardRoute(requestedHash, snapshot);
  const route = guarded.route;
  const lastPageSession = rememberPageSession(lastPageSessionRef.current, snapshot.session);
  lastPageSessionRef.current = lastPageSession;
  const routeKey = pageKeyFor(route, lastPageSession);
  const routeSpec = guarded.spec ?? specForRouteId(route.id);
  const pageTitle = routeSpec?.title ?? '忍者编年史';
  const fallbackReport = guarded.fallback !== null && guarded.fallback !== 'phase2'
    ? describeRouteFallback(guarded.fallback)
    : null;
  const pageKind = pageLoadKind(route.id);
  const pageModule = pageKind === 'static' ? pageModuleFor(route.id) : null;

  useEffect(() => {
    setMoreOpen(false);
    titleRef.current?.focus();
  }, [routeKey]);

  // Opening the more sheet moves focus into it (first focusable control, or
  // the dialog container itself) so keyboard/Enter users land inside the
  // dialog instead of on the trigger or the page behind it.
  useEffect(() => {
    if (!moreOpen) return;
    const sheet = moreSheetRef.current;
    if (sheet === null) return;
    const initial = sheet.querySelector<HTMLElement>(MORE_SHEET_FOCUSABLE_SELECTOR) ?? sheet;
    initial.focus();
  }, [moreOpen]);

  // Esc dismisses the more sheet from anywhere in the document while open and
  // returns focus to its trigger button.
  useEffect(() => {
    if (!moreOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (moreSheetKeyOutcome(event.key) !== 'close') return;
      event.preventDefault();
      closeMoreSheet();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreOpen]);

  const navigate = (hash: string): void => {
    actions.navigate(hash);
  };

  const returnLink = (report: FallbackReport, label?: string): ComponentChildren => (
    <a
      class="ui-button ui-button-primary"
      href={report.returnHash}
      onClick={(event) => {
        event.preventDefault();
        navigate(report.returnHash);
      }}
    >
      {label ?? (report.returnHash === RETURN_TO_MENU_HASH ? '返回开始页' : '前往设置')}
    </a>
  );

  const renderOperation = (operation: OperationState): ComponentChildren => {
    if (operation.status === 'idle') return null;
    if (operation.status === 'running') {
      const session = snapshot.session;
      return (
        <Progress
          label={operation.label}
          completed={operation.progress?.completed ?? 0}
          total={operation.progress?.total ?? 0}
          committedMonths={session.kind === 'none' ? undefined : session.dashboard.month}
          cancelSupported={operation.cancelSupported}
          onCancel={operation.cancelSupported ? () => { void actions.cancelAdvance(); } : undefined}
        />
      );
    }
    return (
      <ErrorPanel
        title="操作失败"
        message={operation.message}
        dataStatus={operationStatusText(operation.dataStatus)}
        nextStep={operation.nextStep}
        code={operation.code}
        actions={<Button onClick={() => { void actions.retry(); }}>重试</Button>}
      />
    );
  };

  const renderPage = (): ComponentChildren => {
    if (guarded.fallback === 'phase2') {
      const report = describeRouteFallback('phase2');
      return (
        <ErrorPanel
          title={ROUTE_REASON.phase2}
          message={`${guarded.spec?.title ?? '此页面'}：${report.happened}`}
          dataStatus={report.dataStatus}
          nextStep={report.nextStep}
          code={report.code}
          actions={returnLink(report)}
        />
      );
    }
    if (pageKind === 'lazy') {
      return (
        <LazyPage
          key={routeKey}
          routeId={route.id}
          routeKey={routeKey}
          snapshot={snapshot}
          actions={actions}
        />
      );
    }
    if (pageModule === null) {
      const report = describeUnavailablePage(routeSpec?.title ?? '此页面');
      return (
        <ErrorPanel
          title={UNAVAILABLE_PAGE_TITLE}
          message={report.happened}
          dataStatus={report.dataStatus}
          nextStep={report.nextStep}
          code={report.code}
          actions={returnLink(report)}
        />
      );
    }
    const Page = pageModule.default;
    return <Page snapshot={snapshot} actions={actions} />;
  };

  const renderNavGroup = (group: ReturnType<typeof visibleNavGroups>[number]): ComponentChildren => (
    <div class="ui-nav-group" key={group.title}>
      <p class="ui-nav-group-title">{group.title}</p>
      <ul class="ui-nav-list">
        {group.items.map((item) => (
          <li key={item.routeId}>
            <NavLink item={item} currentRoute={route} onNavigate={navigate} />
          </li>
        ))}
      </ul>
    </div>
  );

  const session = snapshot.session;
  const sessionStatus = session.kind === 'none'
    ? '尚无打开的会话'
    : `第 ${session.dashboard.month} 月 · 修订 ${session.revision}`;
  const lockNotice = session.kind !== 'none' && session.lock !== 'owned'
    ? session.lock === 'read-only'
      ? '当前为只读模式：另一个标签正在写入，写操作已禁用。'
      : '当前浏览器不支持单写者锁，写操作已禁用。'
    : null;

  return (
    <div class="ui-shell">
      <a class="ui-skip-link" href="#ui-main">
        跳到主要内容
      </a>
      <header class="ui-topbar">
        <a
          class="ui-brand"
          href="#/menu"
          onClick={(event) => {
            event.preventDefault();
            navigate('#/menu');
          }}
        >
          忍者编年史
        </a>
        <span class="ui-session-status">{sessionStatus}</span>
      </header>

      <div class="ui-shell-body">
        <nav class="ui-sidebar" aria-label="主导航（桌面）">
          {visibleNavGroups(snapshot.developer).map(renderNavGroup)}
        </nav>

        <main class="ui-main" id="ui-main">
          <h1 class="ui-page-title" tabIndex={-1} ref={titleRef}>
            {pageTitle}
          </h1>
          {lockNotice !== null ? (
            <NoticeView kind="error" message={lockNotice} persistent />
          ) : null}
          {snapshot.notices.length > 0 ? (
            <div class="ui-notices" role="region" aria-label="通知">
              {snapshot.notices.map((notice, index) => (
                <NoticeView
                  key={`${index}-${notice.message}`}
                  kind={notice.kind}
                  message={notice.message}
                  persistent={notice.persistent}
                  code={notice.code}
                  onDismiss={() => actions.dismissNotice(index)}
                />
              ))}
            </div>
          ) : null}
          <div class="ui-operation-status" role="region" aria-label="操作状态">
            {renderOperation(snapshot.operation)}
          </div>
          {fallbackReport !== null ? (
            <ErrorPanel
              title="已返回安全页面"
              message={fallbackReport.happened}
              dataStatus={fallbackReport.dataStatus}
              nextStep={fallbackReport.nextStep}
              code={fallbackReport.code}
              actions={returnLink(fallbackReport)}
            />
          ) : null}
          <div class="ui-page-body" key={routeKey}>
            <ShellErrorBoundary key={routeKey} onReturnToMenu={() => navigate(RETURN_TO_MENU_HASH)}>
              {renderPage()}
            </ShellErrorBoundary>
          </div>
        </main>
      </div>

      <nav class="ui-bottom-nav" aria-label="主导航（手机）">
        {PRIMARY_NAV.map((item) => (
          <NavLink key={item.routeId} item={item} currentRoute={route} onNavigate={navigate} />
        ))}
        <button
          ref={moreToggleRef}
          type="button"
          class="ui-nav-item ui-more-toggle"
          aria-expanded={moreOpen ? 'true' : 'false'}
          aria-controls={MORE_SHEET_ID}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <span class="ui-nav-label">更多</span>
        </button>
      </nav>

      {moreOpen ? (
        <div
          ref={moreSheetRef}
          id={MORE_SHEET_ID}
          class="ui-more-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="更多导航"
          tabIndex={-1}
        >
          <div class="ui-more-sheet-head">
            <p class="ui-more-sheet-title">更多导航</p>
            <button type="button" class="ui-button ui-button-quiet" onClick={closeMoreSheet}>
              关闭
            </button>
          </div>
          <ul class="ui-nav-list">
            {visibleMoreNavItems(snapshot.developer).map((item) => (
              <li key={item.routeId}>
                <NavLink item={item} currentRoute={route} onNavigate={navigate} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ConnectedShell(props: ShellProps): ComponentChildren {
  const snapshot = useUiStore(props.store);
  return <ShellLayout snapshot={snapshot} actions={props.actions} />;
}

/** Pure presentation shell over the external store; C2B mounts this from main.tsx. */
export function GameShell(props: ShellProps): ComponentChildren {
  return (
    <ShellErrorBoundary onReturnToMenu={() => props.actions.navigate(RETURN_TO_MENU_HASH)}>
      <ConnectedShell store={props.store} actions={props.actions} />
    </ShellErrorBoundary>
  );
}
