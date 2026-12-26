/**
 * M10 UI action layer (design §3.2, §4, D53).
 *
 * Serial write entry points with session epochs, explicit operation state and
 * three-part failures. Navigation and preference storage are injected so this
 * module stays node-testable (no `window.location`/`localStorage` access).
 * Failures are never optimistic, only explicit durable success reports a save
 * as complete, and engine-success/catalog-failure keeps the committed world.
 */
import {
  UI_CATALOG_WRITE_FAILED_MESSAGE,
  UI_CATALOG_WRITE_FAILED_NEXT,
  UI_PREFS_WRITE_FAILED_MESSAGE,
  uiFailureNextStep,
  uiFailureThreePart,
} from './adapters/labels';
import type {
  DataStatus,
  ImportPreview,
  PortResult,
  UiActions,
  UiPort,
} from './adapters/port';
import type {
  CapabilityLabel,
  DashboardDto,
  LockState,
  Notice,
  OperationState,
  Route,
  RouteId,
  SessionScope,
  UiCatalogEntryV1,
  UiPrefs,
  UiSession,
  UiSnapshot,
  UiStore,
} from './model';
import { DEFAULT_UI_PREFS } from './store';

export interface PrefsStorage {
  read(): string | null;
  write(text: string): void;
}

export interface UiActionsDeps {
  readonly port: UiPort;
  readonly store: UiStore;
  readonly navigate: (hash: string) => void;
  readonly leaveToLegacy?: () => void;
  readonly prefsStorage?: PrefsStorage;
  readonly now?: () => number;
  readonly readHash?: () => string;
}

export interface UiActionError {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

const SESSION_ROUTE_IDS: ReadonlySet<RouteId> = new Set([
  'home', 'people', 'person', 'chronicle',
]);

const PERSON_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

interface LockAwarePort extends UiPort {
  lockState?(scope: SessionScope): LockState;
}

interface WriteFailureInput {
  readonly what: string;
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly nextStep?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createMemoryPrefs(): PrefsStorage {
  let text: string | null = null;
  return {
    read: () => text,
    write: (next: string) => {
      text = next;
    },
  };
}

function parsePrefs(raw: string | null): { prefs: UiPrefs; failed: boolean } {
  if (raw === null) return { prefs: { ...DEFAULT_UI_PREFS, developer: false }, failed: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schemaVersion !== 1) {
      return { prefs: { ...DEFAULT_UI_PREFS, developer: false }, failed: true };
    }
    const motion = parsed.motion === 'reduced' ? 'reduced' : 'system';
    const helpSeen = parsed.helpSeen === true;
    // D52: cold start always forces developer off, regardless of what was persisted.
    return {
      prefs: {
        schemaVersion: 1,
        developer: false,
        motion,
        helpSeen,
      },
      failed: false,
    };
  } catch {
    return { prefs: { ...DEFAULT_UI_PREFS, developer: false }, failed: true };
  }
}

function parseWhitelistedHash(hash: string): Route | null {
  if (typeof hash !== 'string') return null;
  if (hash === '#/menu') return { id: 'menu', params: {} };
  if (hash === '#/new') return { id: 'new', params: {} };
  if (hash === '#/game/home') return { id: 'home', params: {} };
  if (hash === '#/game/people') return { id: 'people', params: {} };
  if (hash === '#/game/chronicle') return { id: 'chronicle', params: {} };
  if (hash === '#/game/saves') return { id: 'saves', params: {} };
  if (hash === '#/game/settings') return { id: 'settings', params: {} };
  if (hash === '#/game/developer') return { id: 'developer', params: {} };
  if (hash.startsWith('#/game/person/')) {
    const characterId = hash.slice('#/game/person/'.length);
    if (!PERSON_ID_PATTERN.test(characterId)) return null;
    return { id: 'person', params: { characterId } };
  }
  return null;
}

function routeHashOf(route: Route): string {
  switch (route.id) {
    case 'menu': return '#/menu';
    case 'new': return '#/new';
    case 'home': return '#/game/home';
    case 'people': return '#/game/people';
    case 'person': return `#/game/person/${route.params.characterId ?? ''}`;
    case 'chronicle': return '#/game/chronicle';
    case 'saves': return '#/game/saves';
    case 'settings': return '#/game/settings';
    case 'developer': return '#/game/developer';
  }
}

function sortCatalog(entries: readonly UiCatalogEntryV1[]): UiCatalogEntryV1[] {
  return [...entries].sort((left, right) => {
    if (left.lastOpenedAt !== right.lastOpenedAt) return right.lastOpenedAt - left.lastOpenedAt;
    return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
  });
}

export function createUiActions(deps: UiActionsDeps): UiActions {
  const { port, store, navigate } = deps;
  const prefsStorage = deps.prefsStorage ?? createMemoryPrefs();
  const now = deps.now ?? (() => Date.now());
  const leaveToLegacy = deps.leaveToLegacy ?? (() => undefined);

  let currentEpoch = 0;
  let operationSeq = 0;
  let activeWrite: Promise<void> | null = null;
  let sessionUnknown = false;

  function snapshot(): UiSnapshot {
    return store.getSnapshot();
  }

  function setRunning(label: string, cancelSupported: boolean): void {
    operationSeq += 1;
    const operation: OperationState = {
      status: 'running',
      id: `ui-op-${operationSeq}`,
      label,
      cancelSupported,
    };
    store.setState((current) => ({ ...current, operation }));
  }

  function setIdle(): void {
    store.setState((current) => (current.operation.status === 'idle'
      ? current
      : { ...current, operation: { status: 'idle' } }));
  }

  function pushNotice(notice: Notice): void {
    store.setState((current) => ({ ...current, notices: [...current.notices, notice] }));
  }

  function failOperation(input: WriteFailureInput): void {
    const three = uiFailureThreePart({
      what: input.what,
      dataStatus: input.dataStatus,
      code: input.code,
      ...(input.nextStep === undefined ? {} : { nextStep: input.nextStep }),
    });
    if (input.dataStatus === 'unknown') sessionUnknown = true;
    const operation: OperationState = {
      status: 'failed',
      code: three.code,
      dataStatus: three.dataStatus,
      message: three.message,
      nextStep: three.nextStep,
    };
    store.setState((current) => ({
      ...current,
      operation,
      notices: [...current.notices, {
        kind: 'error',
        message: three.message,
        persistent: true,
        code: three.code,
      }],
    }));
  }

  function failFromPort(failure: Extract<PortResult<never>, { readonly ok: false }>, prefix?: string): void {
    const what = prefix === undefined
      ? (failure.message.length > 0 ? failure.message : '操作失败')
      : `${prefix}：${failure.message.length > 0 ? failure.message : '操作失败'}`;
    failOperation({
      what,
      code: failure.code,
      dataStatus: failure.dataStatus,
      nextStep: failure.nextStep,
    });
  }

  function failLocal(code: string, dataStatus: DataStatus, what: string, nextStep?: string): void {
    failOperation({
      what,
      code,
      dataStatus,
      ...(nextStep === undefined ? {} : { nextStep }),
    });
  }

  function upsertCatalog(entry: UiCatalogEntryV1): void {
    store.setState((current) => ({
      ...current,
      catalog: sortCatalog([...current.catalog.filter((item) => item.key !== entry.key), entry]),
    }));
  }

  function lockFor(scope: SessionScope): LockState {
    const lockPort = port as LockAwarePort;
    if (typeof lockPort.lockState !== 'function') return 'owned';
    try {
      return lockPort.lockState(scope);
    } catch {
      return 'unsupported';
    }
  }

  function capabilities(): readonly CapabilityLabel[] {
    try {
      return [...port.capabilities()];
    } catch {
      return [];
    }
  }

  function activateSession(
    epoch: number,
    scope: SessionScope,
    revision: number,
    dashboard: DashboardDto,
  ): void {
    sessionUnknown = false;
    const session: UiSession = {
      kind: 'm9',
      epoch,
      scope,
      capabilities: capabilities(),
      revision,
      dashboard,
      lock: lockFor(scope),
    };
    store.setState((current) => ({
      ...current,
      session,
      selection: { characterId: null },
      operation: { status: 'idle' },
    }));
  }

  function navigateTo(hash: string, route: Route): void {
    navigate(hash);
    store.setState((current) => ({ ...current, route }));
  }

  function applyRouteGuard(route: Route, current: UiSnapshot): Route | null {
    if (route.id === 'developer') {
      return current.developer === true ? route : { id: 'settings', params: {} };
    }
    if (SESSION_ROUTE_IDS.has(route.id) && current.session.kind === 'none') {
      return { id: 'menu', params: {} };
    }
    return route;
  }

  function navigateWithGuard(hash: string): void {
    const parsed = parseWhitelistedHash(hash);
    if (parsed === null) return;
    const guarded = applyRouteGuard(parsed, snapshot());
    if (guarded === null) return;
    const targetHash = guarded === parsed ? hash : routeHashOf(guarded);
    navigate(targetHash);
    store.setState((current) => ({ ...current, route: guarded }));
  }

  function precheckWrite():
    | { readonly ok: true; readonly session: Exclude<UiSession, { readonly kind: 'none' }> }
    | { readonly ok: false; readonly failure: UiActionError } {
    const current = snapshot();
    if (current.session.kind === 'none') {
      return {
        ok: false,
        failure: {
          code: 'NOT_OPENED',
          dataStatus: 'unchanged',
          message: '尚未打开世界。',
          nextStep: '请先创建、继续或导入一个世界。',
        },
      };
    }
    if (sessionUnknown) {
      return {
        ok: false,
        failure: {
          code: 'DATA_UNKNOWN',
          dataStatus: 'unknown',
          message: '上次操作的数据状态无法确认，已禁止继续写入。',
          nextStep: '请重新打开该存档核验当前状态后再操作。',
        },
      };
    }
    if (current.session.lock !== 'owned') {
      const readOnly = current.session.lock === 'read-only';
      const code = readOnly ? 'LOCKED' : 'LOCK_UNAVAILABLE';
      return {
        ok: false,
        failure: {
          code,
          dataStatus: 'unchanged',
          message: readOnly
            ? '另一个标签页正在使用该世界：仅可查看读取，写操作已全部禁用。'
            : '此浏览器不支持单写者锁：写操作已禁用（不会降级为多写者）。',
          nextStep: uiFailureNextStep('unchanged', code),
        },
      };
    }
    return { ok: true, session: current.session };
  }

  function runWrite(
    label: string,
    cancelSupported: boolean,
    task: (epoch: number) => Promise<void>,
  ): Promise<void> {
    if (activeWrite !== null) return activeWrite;
    const epoch = currentEpoch;
    setRunning(label, cancelSupported);
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const holder: { current: Promise<void> | null } = { current: null };
    const promise: Promise<void> = (async () => {
      try {
        await task(epoch);
      } catch (error) {
        if (epoch === currentEpoch) {
          failOperation({
            what: `操作异常：${error instanceof Error ? error.message : String(error)}`,
            code: 'UI_UNEXPECTED',
            dataStatus: 'unknown',
          });
        }
      } finally {
        if (activeWrite === holder.current) activeWrite = null;
        resolveDone();
      }
    })();
    holder.current = promise;
    activeWrite = promise;
    return done;
  }

  function runSessionOpener(label: string, task: (epoch: number) => Promise<void>): Promise<void> {
    const before = snapshot();
    const previousTask = activeWrite;
    const previousOperation = before.operation;
    const previousSession = before.session;
    const epoch = currentEpoch + 1;
    currentEpoch = epoch;
    setRunning(label, false);
    const holder: { current: Promise<void> | null } = { current: null };
    const promise: Promise<void> = (async () => {
      try {
        if (previousTask !== null) {
          if (previousOperation.status === 'running' && previousOperation.cancelSupported
            && previousSession.kind !== 'none') {
            let cancelled: PortResult<{ revision: number; dashboard: DashboardDto }> | null = null;
            try {
              cancelled = await port.cancelAdvance(previousSession.scope);
            } catch {
              // cancelled stays null: the running task could not be safely ended
            }
            if (cancelled === null || !cancelled.ok) {
              if (epoch === currentEpoch) {
                failOperation({
                  what: '无法安全结束进行中的任务，已取消切换',
                  code: cancelled?.code ?? 'CANCEL_FAILED',
                  dataStatus: cancelled?.dataStatus ?? 'unknown',
                  ...(cancelled?.ok === false ? { nextStep: cancelled.nextStep } : {}),
                });
              }
              return;
            }
          }
          try {
            await previousTask;
          } catch {
            // Superseded task failures are suppressed by the epoch guard.
          }
        }
        if (sessionUnknown) {
          if (epoch === currentEpoch) {
            failOperation({
              what: '无法安全结束进行中的任务（数据状态无法确认），已取消切换',
              code: 'DATA_UNKNOWN',
              dataStatus: 'unknown',
            });
          }
          return;
        }
        if (previousSession.kind !== 'none' || previousTask !== null) {
          try {
            await port.dispose();
          } catch {
            // Disposing releases the lock; a failure here must not resurrect old state.
          }
        }
        if (epoch !== currentEpoch) return;
        if (store.getSnapshot().session.kind !== 'none') {
          store.setState((current) => ({
            ...current,
            session: { kind: 'none' },
            selection: { characterId: null },
          }));
        }
        await task(epoch);
      } catch (error) {
        if (epoch === currentEpoch) {
          failOperation({
            what: `操作异常：${error instanceof Error ? error.message : String(error)}`,
            code: 'UI_UNEXPECTED',
            dataStatus: 'unknown',
          });
        }
      } finally {
        if (activeWrite === holder.current) activeWrite = null;
      }
    })();
    holder.current = promise;
    activeWrite = promise;
    return promise;
  }

  async function registerCatalogAndFinish(
    epoch: number,
    entry: { worldId: string; branchId: string; label: string; lastSavedAt: number },
    successLabel: string,
  ): Promise<void> {
    const registered = await port.registerCatalogEntry({
      engine: 'm9',
      worldId: entry.worldId,
      branchId: entry.branchId,
      label: entry.label,
      lastOpenedAt: now(),
      lastSavedAt: entry.lastSavedAt,
    });
    if (epoch !== currentEpoch) return;
    if (registered.ok) {
      upsertCatalog(registered.value);
      setIdle();
      pushNotice({
        kind: 'success',
        message: successLabel,
        persistent: false,
      });
      return;
    }
    // Engine success but catalog registration failed: the world is saved and
    // must stay; report the partial failure with export/retry next steps.
    failOperation({
      what: UI_CATALOG_WRITE_FAILED_MESSAGE,
      code: 'CATALOG_REGISTER_FAILED',
      dataStatus: 'saved',
      nextStep: UI_CATALOG_WRITE_FAILED_NEXT,
    });
  }

  const actions: UiActions = {
    async init(): Promise<void> {
      sessionUnknown = false;
      let rawPrefs: string | null;
      let prefsFailed = false;
      try {
        rawPrefs = prefsStorage.read();
      } catch {
        rawPrefs = null;
        prefsFailed = true;
      }
      const parsedPrefs = parsePrefs(rawPrefs);
      const prefs = parsedPrefs.prefs;
      store.setState((current) => ({
        ...current,
        prefs,
        developer: prefs.developer,
        operation: { status: 'idle' },
      }));
      if (prefsFailed || parsedPrefs.failed) {
        pushNotice({
          kind: 'error',
          message: '偏好读取失败，本次使用默认设置（开发者模式关闭）。',
          persistent: true,
          code: 'PREFS_READ_FAILED',
        });
      }

      const catalogResult = await port.listCatalog();
      if (catalogResult.ok) {
        store.setState((current) => ({ ...current, catalog: sortCatalog(catalogResult.value) }));
      } else {
        // A read failure must not masquerade as an empty list.
        pushNotice({
          kind: 'error',
          message: uiFailureThreePart({
            what: '读取存档列表失败',
            dataStatus: catalogResult.dataStatus,
            code: catalogResult.code,
            nextStep: catalogResult.nextStep,
          }).message,
          persistent: true,
          code: catalogResult.code,
        });
      }

      const current = snapshot();
      const hash = typeof deps.readHash === 'function' ? deps.readHash() : '';
      const hasHash = typeof hash === 'string' && hash.length > 0;
      const requested = hasHash ? parseWhitelistedHash(hash) : null;
      const target: Route = requested ?? (hasHash ? { id: 'menu', params: {} } : current.route);
      const guarded = applyRouteGuard(target, current);
      if (guarded === null) return;
      const routeDiffers = guarded.id !== current.route.id
        || JSON.stringify(guarded.params) !== JSON.stringify(current.route.params);
      const redirectFromRequested = requested !== null && (
        guarded.id !== requested.id
        || JSON.stringify(guarded.params) !== JSON.stringify(requested.params)
      );
      if (routeDiffers || redirectFromRequested) {
        navigate(routeHashOf(guarded));
        store.setState((state) => ({ ...state, route: guarded }));
      }
      if (requested?.id === 'developer' && guarded.id === 'settings') {
        pushNotice({
          kind: 'error',
          message: '开发者模式默认关闭；已返回设置页。',
          persistent: true,
          code: 'DEVELOPER_OFF',
        });
      }
    },

    navigate(hash: string): void {
      navigateWithGuard(hash);
    },

    async createWorld(input: { name: string; seed: string }): Promise<void> {
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      const seed = typeof input?.seed === 'string' ? input.seed : '';
      if (name.length < 1 || name.length > 40) {
        failLocal('INVALID_INPUT', 'unchanged', '世界名称必须为 1..40 个字符。');
        return;
      }
      if (seed.length < 1 || seed.length > 128) {
        failLocal('INVALID_INPUT', 'unchanged', '世界种子必须为 1..128 个字符。');
        return;
      }
      return runSessionOpener('创建世界', async (epoch) => {
        const created = await port.createWorld({ name, seed });
        if (epoch !== currentEpoch) return;
        if (!created.ok) {
          failFromPort(created, '创建世界失败');
          return;
        }
        const { scope, revision, dashboard } = created.value;
        activateSession(epoch, scope, revision, dashboard);
        await registerCatalogAndFinish(
          epoch,
          { worldId: scope.worldId, branchId: scope.branchId, label: name, lastSavedAt: now() },
          `已创建世界「${name}」。`,
        );
        if (epoch !== currentEpoch) return;
        if (snapshot().session.kind !== 'none') {
          navigateTo('#/game/home', { id: 'home', params: {} });
        }
      });
    },

    async continueWorld(entry: UiCatalogEntryV1): Promise<void> {
      if (entry.engine !== 'm9') {
        failLocal('UNSUPPORTED_ENGINE', 'unchanged', '阶段 1 仅支持打开「标准与传承」M9 世界。');
        return;
      }
      if (typeof entry.worldId !== 'string' || entry.worldId.length < 1 || entry.worldId.length > 64
        || typeof entry.branchId !== 'string' || entry.branchId.length < 1 || entry.branchId.length > 128) {
        failLocal('INVALID_INPUT', 'unchanged', '存档条目的世界作用域无效。');
        return;
      }
      const scope: SessionScope = {
        engine: 'm9',
        worldId: entry.worldId,
        branchId: entry.branchId,
      };
      return runSessionOpener('打开世界', async (epoch) => {
        const loaded = await port.loadWorld(scope);
        if (epoch !== currentEpoch) return;
        if (!loaded.ok) {
          // Load failure keeps the catalog entry and its reason (never removes it).
          failFromPort(loaded, '打开世界失败');
          return;
        }
        activateSession(epoch, scope, loaded.value.revision, loaded.value.dashboard);
        const updated = await port.registerCatalogEntry({
          engine: 'm9',
          worldId: scope.worldId,
          branchId: scope.branchId,
          label: entry.label,
          lastOpenedAt: now(),
          lastSavedAt: entry.lastSavedAt,
        });
        if (epoch !== currentEpoch) return;
        if (updated.ok) {
          upsertCatalog(updated.value);
          setIdle();
          pushNotice({ kind: 'success', message: `已打开世界「${entry.label}」。`, persistent: false });
        } else {
          failOperation({
            what: '世界已打开，但列表登记更新失败（原条目保留）',
            code: 'CATALOG_REGISTER_FAILED',
            dataStatus: 'unchanged',
            nextStep: '原列表条目不会被删除；可稍后重试登记。',
          });
        }
        if (epoch === currentEpoch && snapshot().session.kind !== 'none') {
          navigateTo('#/game/home', { id: 'home', params: {} });
        }
      });
    },

    async advance(months: number): Promise<void> {
      if (!Number.isInteger(months) || months < 1 || months > 600) {
        failLocal('INVALID_INPUT', 'unchanged', '推进月数必须是 1..600 的整数。');
        return;
      }
      return runWrite('推进月份', true, async (epoch) => {
        const pre = precheckWrite();
        if (!pre.ok) {
          failOperation({
            what: pre.failure.message,
            code: pre.failure.code,
            dataStatus: pre.failure.dataStatus,
            nextStep: pre.failure.nextStep,
          });
          return;
        }
        const result = await port.advance(pre.session.scope, months);
        if (epoch !== currentEpoch) return;
        if (!result.ok) {
          failFromPort(result, '推进月份失败');
          return;
        }
        if (snapshot().session.kind === 'none') return;
        store.setState((current) => {
          if (current.session.kind === 'none') return current;
          return {
            ...current,
            session: {
              ...current.session,
              revision: result.value.revision,
              dashboard: result.value.dashboard,
            },
            operation: { status: 'idle' },
            notices: [...current.notices, {
              kind: 'success',
              message: `已推进 ${months} 个月（当前第 ${result.value.dashboard.month} 月）。`,
              persistent: false,
            }],
          };
        });
      });
    },

    async cancelAdvance(): Promise<void> {
      const current = snapshot();
      if (current.session.kind === 'none') {
        failLocal('NOT_OPENED', 'unchanged', '尚未打开世界。');
        return;
      }
      if (current.operation.status !== 'running' || !current.operation.cancelSupported) {
        failLocal('NOTHING_TO_CANCEL', 'unchanged', '当前没有可取消的推进。');
        return;
      }
      const epoch = currentEpoch;
      const result = await port.cancelAdvance(current.session.scope);
      if (epoch !== currentEpoch) return;
      if (!result.ok) {
        failFromPort(result, '取消推进失败');
        return;
      }
      store.setState((state) => {
        if (state.session.kind === 'none') return state;
        return {
          ...state,
          session: {
            ...state.session,
            revision: result.value.revision,
            dashboard: result.value.dashboard,
          },
          operation: { status: 'idle' },
          notices: [...state.notices, {
            kind: 'success',
            message: '已取消推进；已提交月份保留。',
            persistent: false,
          }],
        };
      });
    },

    async save(label: string): Promise<void> {
      const trimmed = typeof label === 'string' ? label.trim() : '';
      if (trimmed.length < 1 || trimmed.length > 40) {
        failLocal('INVALID_INPUT', 'unchanged', '存档标签必须为 1..40 个字符。');
        return;
      }
      return runWrite('保存世界', false, async (epoch) => {
        const pre = precheckWrite();
        if (!pre.ok) {
          failOperation({
            what: pre.failure.message,
            code: pre.failure.code,
            dataStatus: pre.failure.dataStatus,
            nextStep: pre.failure.nextStep,
          });
          return;
        }
        const saved = await port.saveWorld(pre.session.scope, trimmed);
        if (epoch !== currentEpoch) return;
        if (!saved.ok) {
          failFromPort(saved, '保存世界失败');
          return;
        }
        const registered = await port.registerCatalogEntry({
          engine: 'm9',
          worldId: pre.session.scope.worldId,
          branchId: pre.session.scope.branchId,
          label: trimmed,
          lastOpenedAt: now(),
          lastSavedAt: saved.value.savedAt,
        });
        if (epoch !== currentEpoch) return;
        if (registered.ok) {
          upsertCatalog(registered.value);
          setIdle();
          const session = snapshot().session;
          const month = session.kind === 'none' ? 0 : session.dashboard.month;
          const revision = session.kind === 'none' ? 0 : session.revision;
          pushNotice({
            kind: 'success',
            message: `已保存世界（第 ${month} 月，修订版 ${revision}）。`,
            persistent: false,
          });
        } else {
          // Explicit engine save succeeded: do not claim total failure or delete the world.
          failOperation({
            what: UI_CATALOG_WRITE_FAILED_MESSAGE,
            code: 'CATALOG_REGISTER_FAILED',
            dataStatus: 'saved',
            nextStep: UI_CATALOG_WRITE_FAILED_NEXT,
          });
        }
      });
    },

    async exportSave(label: string): Promise<string | null> {
      const trimmed = typeof label === 'string' ? label.trim() : '';
      if (trimmed.length < 1 || trimmed.length > 40) {
        failLocal('INVALID_INPUT', 'unchanged', '存档标签必须为 1..40 个字符。');
        return null;
      }
      const current = snapshot();
      if (current.session.kind === 'none') {
        failLocal('NOT_OPENED', 'unchanged', '尚未打开世界，无法导出。');
        return null;
      }
      let exported: string | null = null;
      await runWrite('导出存档', false, async (epoch) => {
        const session = snapshot().session;
        if (session.kind === 'none') return;
        const result = await port.exportWorld(session.scope, trimmed);
        if (epoch !== currentEpoch) return;
        if (!result.ok) {
          failFromPort(result, '导出存档失败');
          return;
        }
        exported = result.value.json;
        setIdle();
        pushNotice({
          kind: 'success',
          message: `已导出 ${result.value.fileName}。`,
          persistent: false,
        });
      });
      return exported;
    },

    async preflightImport(jsonText: string): Promise<ImportPreview | null> {
      if (typeof jsonText !== 'string') {
        failLocal('INVALID_INPUT', 'unchanged', '导入文本必须为字符串。');
        return null;
      }
      let preview: ImportPreview | null = null;
      await runWrite('预检导入存档', false, async (epoch) => {
        const result = await port.preflightImport(jsonText);
        if (epoch !== currentEpoch) return;
        if (!result.ok) {
          failFromPort(result, '导入预检失败');
          return;
        }
        preview = result.value;
        setIdle();
      });
      return preview;
    },

    async confirmImport(jsonText: string): Promise<void> {
      if (typeof jsonText !== 'string' || jsonText.length === 0) {
        failLocal('INVALID_INPUT', 'unchanged', '导入文本不能为空。');
        return;
      }
      if (activeWrite !== null) {
        await activeWrite;
        return;
      }
      const epochBefore = currentEpoch;
      const newEpoch = epochBefore + 1;
      setRunning('导入存档', false);
      const holder: { current: Promise<void> | null } = { current: null };
      const promise: Promise<void> = (async () => {
        try {
          const preview = await port.preflightImport(jsonText);
          if (epochBefore !== currentEpoch) return;
          if (!preview.ok) {
            // Never replace the current session when preflight fails.
            failFromPort(preview, '导入失败');
            return;
          }
          currentEpoch = newEpoch;
          const previous = snapshot();
          if (previous.session.kind !== 'none') {
            store.setState((current) => ({
              ...current,
              session: { kind: 'none' },
              selection: { characterId: null },
            }));
          }
          try {
            await port.dispose();
          } catch {
            // dispose releases locks/client; proceed with a clean client.
          }
          if (newEpoch !== currentEpoch) return;
          const imported = await port.importWorld(jsonText);
          if (newEpoch !== currentEpoch) return;
          if (!imported.ok) {
            failFromPort(imported, '导入世界失败');
            return;
          }
          const { scope, revision, dashboard } = imported.value;
          activateSession(newEpoch, scope, revision, dashboard);
          await registerCatalogAndFinish(
            newEpoch,
            {
              worldId: scope.worldId,
              branchId: scope.branchId,
              label: preview.value.label,
              lastSavedAt: now(),
            },
            `已导入并打开世界「${preview.value.label}」。`,
          );
          if (newEpoch !== currentEpoch) return;
          if (snapshot().session.kind !== 'none') {
            navigateTo('#/game/home', { id: 'home', params: {} });
          }
        } catch (error) {
          if (newEpoch === currentEpoch) {
            failOperation({
              what: `操作异常：${error instanceof Error ? error.message : String(error)}`,
              code: 'UI_UNEXPECTED',
              dataStatus: 'unknown',
            });
          }
        } finally {
          if (activeWrite === holder.current) activeWrite = null;
        }
      })();
      holder.current = promise;
      activeWrite = promise;
      await promise;
    },

    setPref(key: 'developer' | 'motion' | 'helpSeen', value: boolean | 'system' | 'reduced'): void {
      const current = snapshot();
      let nextPrefs: UiPrefs;
      if (key === 'developer') {
        if (typeof value !== 'boolean') return;
        nextPrefs = { ...current.prefs, developer: value };
      } else if (key === 'motion') {
        if (value !== 'system' && value !== 'reduced') return;
        nextPrefs = { ...current.prefs, motion: value };
      } else if (key === 'helpSeen') {
        if (typeof value !== 'boolean') return;
        nextPrefs = { ...current.prefs, helpSeen: value };
      } else {
        return;
      }
      store.setState((state) => ({
        ...state,
        prefs: nextPrefs,
        developer: nextPrefs.developer,
      }));
      if (key === 'developer' && value === false && current.route.id === 'developer') {
        navigateWithGuard('#/game/settings');
      }
      try {
        prefsStorage.write(JSON.stringify(nextPrefs));
      } catch {
        // Preference write failure does not block play; report "this session only".
        pushNotice({
          kind: 'error',
          message: UI_PREFS_WRITE_FAILED_MESSAGE,
          persistent: true,
          code: 'PREFS_WRITE_FAILED',
        });
      }
    },

    selectCharacter(characterId: string | null): void {
      if (characterId !== null
        && (typeof characterId !== 'string' || !PERSON_ID_PATTERN.test(characterId))) {
        return;
      }
      store.setState((current) => ({
        ...current,
        selection: { characterId },
      }));
    },

    dismissNotice(index: number): void {
      if (!Number.isInteger(index) || index < 0) return;
      store.setState((current) => {
        if (index >= current.notices.length) return current;
        return {
          ...current,
          notices: [...current.notices.slice(0, index), ...current.notices.slice(index + 1)],
        };
      });
    },

    async openLegacy(): Promise<void> {
      const current = snapshot();
      if (current.developer !== true || current.prefs.developer !== true) {
        const three = uiFailureThreePart({
          what: '开发者入口未开启，无法打开旧版入口。',
          dataStatus: 'unchanged',
          code: 'DEVELOPER_OFF',
          nextStep: '请先在设置中开启开发者模式。',
        });
        pushNotice({ kind: 'error', message: three.message, persistent: true, code: three.code });
        return;
      }
      const previousTask = activeWrite;
      const previousOperation = current.operation;
      const previousSession = current.session;
      if (previousOperation.status === 'running' && previousTask === null) {
        failLocal('SESSION_BUSY', 'unknown', '无法确认进行中任务的状态，未离开当前会话。');
        return;
      }
      if (previousTask !== null) {
        if (previousOperation.status === 'running' && previousOperation.cancelSupported
          && previousSession.kind !== 'none') {
          let cancelled: PortResult<{ revision: number; dashboard: DashboardDto }> | null = null;
          try {
            cancelled = await port.cancelAdvance(previousSession.scope);
          } catch {
            // cancelled stays null: cannot safely leave
          }
          if (cancelled === null || !cancelled.ok) {
            failOperation({
              what: '无法安全结束进行中的任务，未跳转旧版入口',
              code: cancelled?.code ?? 'CANCEL_FAILED',
              dataStatus: cancelled?.dataStatus ?? 'unknown',
              ...(cancelled?.ok === false ? { nextStep: cancelled.nextStep } : {}),
            });
            return;
          }
        }
        try {
          await previousTask;
        } catch {
          failLocal('SESSION_BUSY', 'unknown', '无法确认进行中任务已结束，未跳转旧版入口。');
          return;
        }
        if (sessionUnknown) {
          failOperation({
            what: '无法确认进行中任务的数据状态，未跳转旧版入口',
            code: 'DATA_UNKNOWN',
            dataStatus: 'unknown',
          });
          return;
        }
      }
      if (previousOperation.status === 'failed' && previousOperation.dataStatus === 'unknown' && activeWrite === null) {
        // Unknown write state: cannot safely hand off to legacy.
        failOperation({
          what: '当前会话数据状态无法确认，未跳转旧版入口',
          code: 'DATA_UNKNOWN',
          dataStatus: 'unknown',
        });
        return;
      }
      try {
        await port.dispose();
      } catch {
        failOperation({
          what: '释放会话锁失败，未跳转旧版入口',
          code: 'DISPOSE_FAILED',
          dataStatus: 'unknown',
        });
        return;
      }
      currentEpoch += 1;
      activeWrite = null;
      sessionUnknown = false;
      store.setState((state) => ({
        ...state,
        session: { kind: 'none' },
        selection: { characterId: null },
        operation: { status: 'idle' },
        notices: [],
      }));
      leaveToLegacy();
    },

    async retry(): Promise<void> {
      if (activeWrite !== null) return activeWrite;
      const current = snapshot();
      if (current.session.kind === 'none') {
        failLocal('NOTHING_TO_RETRY', 'unchanged', '没有可重试的操作。');
        return;
      }
      if (current.operation.status !== 'failed' && !sessionUnknown) {
        return;
      }
      const scope = current.session.scope;
      await runWrite('重新打开存档核验', false, async (epoch) => {
        if (sessionUnknown) {
          try {
            await port.dispose();
          } catch {
            // Recreate client anyway.
          }
        }
        const loaded = await port.loadWorld(scope);
        if (epoch !== currentEpoch) return;
        if (!loaded.ok) {
          failFromPort(loaded, '重新读取世界失败');
          return;
        }
        sessionUnknown = false;
        store.setState((state) => {
          if (state.session.kind === 'none') return state;
          return {
            ...state,
            session: {
              ...state.session,
              revision: loaded.value.revision,
              dashboard: loaded.value.dashboard,
              lock: lockFor(scope),
            },
            operation: { status: 'idle' },
            notices: [...state.notices, {
              kind: 'success',
              message: `已重新读取世界核验（当前第 ${loaded.value.dashboard.month} 月，修订版 ${loaded.value.revision}）。`,
              persistent: false,
            }],
          };
        });
      });
    },

    async dispose(): Promise<void> {
      currentEpoch += 1;
      activeWrite = null;
      sessionUnknown = false;
      try {
        await port.dispose();
      } catch {
        // Unmount/close must not throw.
      }
      store.setState((state) => ({
        ...state,
        session: { kind: 'none' },
        selection: { characterId: null },
        operation: { status: 'idle' },
      }));
    },
  };

  return actions;
}
