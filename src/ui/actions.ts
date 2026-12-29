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
  UI_LEGACY_ENTRY_HINT,
  UI_PREFS_WRITE_FAILED_MESSAGE,
  uiFailureNextStep,
  uiFailureThreePart,
  uiPauseReasonLabel,
} from './adapters/labels';
import { createIntentActions } from './intentActions';
import { matchRoute, matchRouteSpec } from './routes';
import type {
  DataStatus,
  ImportPreview,
  PortResult,
  UiActions,
  UiPort,
} from './adapters/port';
import type {
  CapabilityLabel,
  ChroniclePageDto,
  ChroniclePageQuery,
  CreateWorldInput,
  DashboardDto,
  EngineId,
  IntentOutcome,
  LegacyCreateWorldInput,
  LockState,
  ManageOp,
  ManageOutcome,
  Notice,
  OperationState,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  PreflightResult,
  Route,
  SessionScope,
  UiCatalogEntryV1,
  UiPrefs,
  UiSession,
  UiSnapshot,
  UiStore,
} from './model';
import type { DomainDto, DomainKind, DomainQuery } from './domains';
import type { UiIntent } from './intents';
import { DEFAULT_UI_PREFS } from './store';
import { SESSION_ROUTE_IDS } from './route-policy';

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

const PERSON_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

const READ_MAX_PAGE_SIZE = 50;
const READ_MAX_SEARCH_LENGTH = 128;
const READ_MAX_TOKEN_LENGTH = 64;
// Mirrors MAX_MONTH_INDEX (src/simulation/core/clock.ts = (9999 - 1 + 1) * 12 - 1);
// UI actions may not import src/simulation, and the read sidecar parser uses the same bound.
const READ_MAX_MONTH_INDEX = 119_987;

const PEOPLE_QUERY_KEYS: ReadonlySet<string> = new Set(['page', 'pageSize', 'search', 'aliveOnly']);
const CHRONICLE_QUERY_KEYS: ReadonlySet<string> = new Set(['page', 'pageSize', 'monthFrom', 'monthTo', 'characterId', 'type']);
const PERSON_OPTION_KEYS: ReadonlySet<string> = new Set(['developer']);

type ReadValidation<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

type ReadPageFields =
  | { readonly ok: true; readonly page: number; readonly pageSize: number }
  | { readonly ok: false; readonly reason: string };

function hasOnlyKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(record).every((key) => allowed.has(key));
}

function validateReadPageFields(record: Record<string, unknown>): ReadPageFields {
  const page = record.page;
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0) {
    return { ok: false, reason: 'page 必须为 0 起的非负整数' };
  }
  const pageSize = record.pageSize;
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > READ_MAX_PAGE_SIZE) {
    return { ok: false, reason: `pageSize 必须为 1..${READ_MAX_PAGE_SIZE} 的整数` };
  }
  return { ok: true, page, pageSize };
}

function validateOptionalMonth(value: unknown, field: 'monthFrom' | 'monthTo'): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > READ_MAX_MONTH_INDEX) {
    return `${field} 必须为 0..${READ_MAX_MONTH_INDEX} 的整数`;
  }
  return null;
}

function validateOptionalToken(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > READ_MAX_TOKEN_LENGTH) {
    return `${field} 必须为 1..${READ_MAX_TOKEN_LENGTH} 个字符的非空 token`;
  }
  return null;
}

function validatePeopleQuery(query: unknown): ReadValidation<PeoplePageQuery> {
  if (!isRecord(query) || !hasOnlyKeys(query, PEOPLE_QUERY_KEYS)) {
    return { ok: false, reason: '人物查询必须为 {page,pageSize,search?,aliveOnly?} 对象' };
  }
  const fields = validateReadPageFields(query);
  if (!fields.ok) return { ok: false, reason: fields.reason };
  const search = query.search as string | undefined;
  if (search !== undefined && (typeof search !== 'string' || search.length > READ_MAX_SEARCH_LENGTH)) {
    return { ok: false, reason: `search 必须为不超过 ${READ_MAX_SEARCH_LENGTH} 个字符的字符串` };
  }
  const aliveOnly = query.aliveOnly as boolean | undefined;
  if (aliveOnly !== undefined && typeof aliveOnly !== 'boolean') {
    return { ok: false, reason: 'aliveOnly 必须为布尔值' };
  }
  return {
    ok: true,
    value: {
      page: fields.page,
      pageSize: fields.pageSize,
      ...(search === undefined ? {} : { search }),
      ...(aliveOnly === undefined ? {} : { aliveOnly }),
    },
  };
}

function validateChronicleQuery(query: unknown): ReadValidation<ChroniclePageQuery> {
  if (!isRecord(query) || !hasOnlyKeys(query, CHRONICLE_QUERY_KEYS)) {
    return { ok: false, reason: '编年史查询必须为 {page,pageSize,monthFrom?,monthTo?,characterId?,type?} 对象' };
  }
  const fields = validateReadPageFields(query);
  if (!fields.ok) return { ok: false, reason: fields.reason };
  for (const field of ['monthFrom', 'monthTo'] as const) {
    const monthError = validateOptionalMonth(query[field], field);
    if (monthError !== null) return { ok: false, reason: monthError };
  }
  const monthFrom = query.monthFrom as number | undefined;
  const monthTo = query.monthTo as number | undefined;
  if (monthFrom !== undefined && monthTo !== undefined && monthFrom > monthTo) {
    return { ok: false, reason: 'monthFrom 不得大于 monthTo' };
  }
  for (const field of ['characterId', 'type'] as const) {
    const tokenError = validateOptionalToken(query[field], field);
    if (tokenError !== null) return { ok: false, reason: tokenError };
  }
  const characterId = query.characterId as string | undefined;
  const type = query.type as string | undefined;
  return {
    ok: true,
    value: {
      page: fields.page,
      pageSize: fields.pageSize,
      ...(monthFrom === undefined ? {} : { monthFrom }),
      ...(monthTo === undefined ? {} : { monthTo }),
      ...(characterId === undefined ? {} : { characterId }),
      ...(type === undefined ? {} : { type }),
    },
  };
}

function validatePersonRead(
  characterId: unknown,
  options: unknown,
): { readonly ok: true; readonly characterId: string; readonly developer: boolean } | { readonly ok: false; readonly reason: string } {
  const tokenError = validateOptionalToken(characterId, 'characterId');
  if (tokenError !== null || characterId === undefined) {
    return { ok: false, reason: `characterId 必须为 1..${READ_MAX_TOKEN_LENGTH} 个字符的非空 token` };
  }
  if (!isRecord(options) || !hasOnlyKeys(options, PERSON_OPTION_KEYS) || typeof options.developer !== 'boolean') {
    return { ok: false, reason: 'options 必须为 {developer:boolean} 对象' };
  }
  return { ok: true, characterId: characterId as string, developer: options.developer as boolean };
}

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
  const spec = matchRouteSpec(hash);
  if (spec === null) return null;
  const route = matchRoute(hash);
  if (route.id === 'menu' && spec.id !== 'menu') return null;
  return route;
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
    case 'map': return '#/game/map';
    case 'skills': return '#/game/skills';
    case 'contracts': return '#/game/contracts';
    case 'combat': return '#/game/combat';
    case 'family': return '#/game/family';
    case 'nations': return '#/game/nations';
    case 'mystery': return '#/game/mystery';
    case 'intel': return '#/game/intel';
    case 'lore': return '#/game/lore';
    case 'legacy': return '#/game/legacy';
    case 'mods': return '#/game/mods';
    case 'editor': return '#/game/editor';
    case 'share': return '#/game/share';
    default: return '#/menu';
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
  // Catalog invalidation generation (bumped at the start and end of every action that may
  // register/remove catalog entries, plus dispose/openLegacy) and the latest-read sequence
  // shared by refreshCatalog and init's catalog read.
  let catalogGen = 0;
  let catalogReadSeq = 0;

  function bumpCatalogGen(): void {
    catalogGen += 1;
  }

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
      kind: scope.engine,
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
    bumpCatalogGen();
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
        bumpCatalogGen();
        if (activeWrite === holder.current) activeWrite = null;
      }
    })();
    holder.current = promise;
    activeWrite = promise;
    return promise;
  }

  async function registerCatalogAndFinish(
    epoch: number,
    entry: { engine: EngineId; worldId: string; branchId: string; label: string; lastSavedAt: number },
    successLabel: string,
  ): Promise<void> {
    const registered = await port.registerCatalogEntry({
      engine: entry.engine,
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

  type ReadFailure = Extract<PortResult<never>, { readonly ok: false }>;

  interface ReadContext {
    readonly actionsEpoch: number;
    readonly sessionEpoch: number;
    readonly scope: SessionScope;
    readonly revision: number;
    readonly developer: boolean;
    readonly prefsDeveloper: boolean;
  }

  function copyScope(scope: SessionScope): SessionScope {
    return { engine: scope.engine, worldId: scope.worldId, branchId: scope.branchId };
  }

  function sameScope(left: SessionScope, right: SessionScope): boolean {
    return left.engine === right.engine
      && left.worldId === right.worldId
      && left.branchId === right.branchId;
  }

  function readFailure(
    code: string,
    dataStatus: DataStatus,
    what: string,
    nextStep?: string,
  ): ReadFailure {
    const three = uiFailureThreePart({
      what,
      dataStatus,
      code,
      ...(nextStep === undefined ? {} : { nextStep }),
    });
    return { ok: false, code: three.code, dataStatus: three.dataStatus, message: three.message, nextStep: three.nextStep };
  }

  function invalidReadQuery(reason: string): ReadFailure {
    return readFailure('INVALID_QUERY', 'unchanged', `读取参数无效：${reason}`);
  }

  function staleRead(): ReadFailure {
    return readFailure(
      'STALE',
      'unchanged',
      '读取结果已过期：会话或数据版本已变化，旧结果已丢弃',
      '请按当前会话重新读取。',
    );
  }

  function unexpectedRead(error: unknown): ReadFailure {
    return readFailure(
      'UI_UNEXPECTED',
      'unknown',
      `读取异常：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  function captureReadContext(): { readonly ok: true; readonly context: ReadContext } | { readonly ok: false; readonly failure: ReadFailure } {
    const current = snapshot();
    if (current.session.kind === 'none') {
      return {
        ok: false,
        failure: {
          ok: false,
          code: 'NOT_OPENED',
          dataStatus: 'unchanged',
          message: '尚未打开世界，无法读取。',
          nextStep: '请先创建、继续或导入一个世界。',
        },
      };
    }
    return {
      ok: true,
      context: {
        actionsEpoch: currentEpoch,
        sessionEpoch: current.session.epoch,
        scope: copyScope(current.session.scope),
        revision: current.session.revision,
        developer: current.developer === true,
        prefsDeveloper: current.prefs.developer === true,
      },
    };
  }

  function isReadContextFresh(context: ReadContext, checkDeveloper: boolean): boolean {
    if (currentEpoch !== context.actionsEpoch) return false;
    const current = snapshot();
    if (current.session.kind === 'none') return false;
    if (current.session.epoch !== context.sessionEpoch) return false;
    if (!sameScope(current.session.scope, context.scope)) return false;
    if (current.session.revision !== context.revision) return false;
    if (checkDeveloper) {
      if ((current.developer === true) !== context.developer) return false;
      if ((current.prefs.developer === true) !== context.prefsDeveloper) return false;
    }
    return true;
  }

  async function runRead<T>(
    context: ReadContext,
    checkDeveloper: boolean,
    invoke: () => Promise<PortResult<T>>,
    checkValue: (value: T) => boolean,
  ): Promise<PortResult<T>> {
    try {
      let result: PortResult<T>;
      try {
        result = await invoke();
      } catch (error) {
        if (!isReadContextFresh(context, checkDeveloper)) return staleRead();
        return unexpectedRead(error);
      }
      if (!isReadContextFresh(context, checkDeveloper)) return staleRead();
      if (!result.ok) return result;
      if (!checkValue(result.value)) return staleRead();
      return result;
    } catch (error) {
      if (!isReadContextFresh(context, checkDeveloper)) return staleRead();
      return unexpectedRead(error);
    }
  }

  async function runPeopleRead(query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>> {
    try {
      const validated = validatePeopleQuery(query);
      if (!validated.ok) return invalidReadQuery(validated.reason);
      const captured = captureReadContext();
      if (!captured.ok) return captured.failure;
      const { context } = captured;
      return await runRead(
        context,
        false,
        () => port.readPeople(copyScope(context.scope), validated.value),
        (page) => sameScope(page.scope, context.scope) && page.revision >= context.revision,
      );
    } catch (error) {
      return unexpectedRead(error);
    }
  }

  async function runPersonRead(
    characterId: string,
    options: PersonDetailOptions,
  ): Promise<PortResult<PersonDetailDto | null>> {
    try {
      const validated = validatePersonRead(characterId, options);
      if (!validated.ok) return invalidReadQuery(validated.reason);
      const captured = captureReadContext();
      if (!captured.ok) return captured.failure;
      const { context } = captured;
      const developer = validated.developer === true
        && context.developer === true
        && context.prefsDeveloper === true;
      return await runRead(
        context,
        true,
        () => port.readPerson(copyScope(context.scope), validated.characterId, { developer }),
        (detail) => detail === null
          || (sameScope(detail.scope, context.scope) && detail.revision >= context.revision),
      );
    } catch (error) {
      return unexpectedRead(error);
    }
  }

  async function runChronicleRead(query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>> {
    try {
      const validated = validateChronicleQuery(query);
      if (!validated.ok) return invalidReadQuery(validated.reason);
      const captured = captureReadContext();
      if (!captured.ok) return captured.failure;
      const { context } = captured;
      return await runRead(
        context,
        false,
        () => port.readChronicle(copyScope(context.scope), validated.value),
        (page) => sameScope(page.scope, context.scope) && page.revision >= context.revision,
      );
    } catch (error) {
      return unexpectedRead(error);
    }
  }

  const CATALOG_READ_FAILED_CODE = 'CATALOG_READ_FAILED';

  function failCatalogWrite(
    code: string,
    dataStatus: DataStatus,
    what: string,
    nextStep?: string,
  ): ReadFailure {
    const three = uiFailureThreePart({
      what,
      dataStatus,
      code,
      ...(nextStep === undefined ? {} : { nextStep }),
    });
    failOperation({
      what,
      code,
      dataStatus,
      ...(nextStep === undefined ? {} : { nextStep }),
    });
    return { ok: false, code: three.code, dataStatus: three.dataStatus, message: three.message, nextStep: three.nextStep };
  }

  function catalogBusyFailure(): ReadFailure {
    const three = uiFailureThreePart({
      what: '当前有其它写操作正在进行，请稍后再移除列表登记',
      dataStatus: 'unchanged',
      code: 'SESSION_BUSY',
    });
    return {
      ok: false,
      code: 'SESSION_BUSY',
      dataStatus: three.dataStatus,
      message: three.message,
      nextStep: three.nextStep,
    };
  }

  function staleCatalogWriteFailure(): ReadFailure {
    return {
      ok: false,
      code: 'STALE_RESPONSE',
      dataStatus: 'unchanged',
      message: '目录操作结果已过期，请刷新列表确认；不会删除世界。原请求结果请以刷新后的列表为准。',
      nextStep: '请刷新存档列表确认该条目是否仍在；目录操作结果已过期，请刷新列表确认；不会删除世界。',
    };
  }

  function staleCatalogReadFailure(): ReadFailure {
    return {
      ok: false,
      code: 'STALE_RESPONSE',
      dataStatus: 'unchanged',
      message: '目录读取结果已过期：会话或列表已变化，旧列表结果已丢弃。',
      nextStep: '请重新刷新存档列表确认当前登记。',
    };
  }

  function catalogWritePrecheck(): { readonly ok: true } | { readonly ok: false; readonly failure: UiActionError } {
    const current = snapshot();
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
    if (current.session.kind !== 'none' && current.session.lock !== 'owned') {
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
    return { ok: true };
  }

  function pushCatalogReadFailureNotice(message: string): void {
    store.setState((current) => ({
      ...current,
      notices: [
        ...current.notices.filter((notice) => notice.code !== CATALOG_READ_FAILED_CODE),
        {
          kind: 'error',
          message,
          persistent: true,
          code: CATALOG_READ_FAILED_CODE,
        },
      ],
    }));
  }

  function commitCatalogRead(entries: readonly UiCatalogEntryV1[]): void {
    const sorted = sortCatalog(entries);
    store.setState((current) => ({
      ...current,
      catalog: sorted,
      notices: current.notices.filter((notice) => notice.code !== CATALOG_READ_FAILED_CODE),
    }));
  }

  async function readCatalogList(): Promise<PortResult<void>> {
    const seq = catalogReadSeq + 1;
    catalogReadSeq = seq;
    const epoch = currentEpoch;
    const gen = catalogGen;
    let listResult: PortResult<readonly UiCatalogEntryV1[]> | null = null;
    let thrown: unknown = null;
    let didThrow = false;
    try {
      listResult = await port.listCatalog();
    } catch (error) {
      didThrow = true;
      thrown = error;
    }
    if (seq !== catalogReadSeq || epoch !== currentEpoch || gen !== catalogGen) {
      return staleCatalogReadFailure();
    }
    if (!didThrow && listResult !== null && listResult.ok) {
      commitCatalogRead(listResult.value);
      return { ok: true, value: undefined };
    }
    if (didThrow) {
      const what = `读取存档列表异常：${thrown instanceof Error ? thrown.message : String(thrown)}`;
      const three = uiFailureThreePart({ what, dataStatus: 'unchanged', code: 'UI_UNEXPECTED' });
      pushCatalogReadFailureNotice(three.message);
      return { ok: false, code: three.code, dataStatus: three.dataStatus, message: three.message, nextStep: three.nextStep };
    }
    // Read failure keeps the original port code in the returned result but uses the
    // action-level CATALOG_READ_FAILED notice code so removing/registering failures are not cleared.
    const portFailure = listResult as ReadFailure;
    const what = `读取存档列表失败：${portFailure.message.length > 0 ? portFailure.message : '操作失败'}`;
    const three = uiFailureThreePart({
      what,
      dataStatus: portFailure.dataStatus,
      code: portFailure.code,
      nextStep: portFailure.nextStep,
    });
    pushCatalogReadFailureNotice(three.message);
    return {
      ok: false,
      code: portFailure.code,
      dataStatus: three.dataStatus,
      message: three.message,
      nextStep: three.nextStep,
    };
  }

  const intentActions = createIntentActions({
    port,
    store,
    now,
    getEpoch: () => currentEpoch,
    bumpEpoch: () => {
      currentEpoch += 1;
      bumpCatalogGen();
      return currentEpoch;
    },
    runWrite,
    precheckWrite,
    failOperation,
    failFromPort,
    pushNotice,
    setIdle,
    lockFor,
    capabilities,
  });

  const actions: UiActions = {
    execute(intent: UiIntent): Promise<PortResult<IntentOutcome>> {
      return intentActions.execute(intent);
    },

    preflight(intent: UiIntent): Promise<PortResult<PreflightResult>> {
      return intentActions.preflight(intent);
    },

    readDomain<K extends DomainKind>(query: DomainQuery<K>): Promise<PortResult<DomainDto<K>>> {
      return intentActions.readDomain(query);
    },

    manage(op: ManageOp): Promise<PortResult<ManageOutcome>> {
      return intentActions.manage(op);
    },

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

      // Shared catalog read helper: same CATALOG_READ_FAILED notice scope as refreshCatalog.
      await readCatalogList();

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

    async createWorld(input: CreateWorldInput | LegacyCreateWorldInput): Promise<void> {
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      const seed = typeof input?.seed === 'string' ? input.seed : '';
      if (!('engine' in input) || (input.engine !== 'm6' && input.engine !== 'm9')) {
        // C1 compile seam: the untouched `pages/new.tsx` still sends the legacy
        // shape; reject explicitly until U1 sends the engine-discriminated input.
        failLocal('INVALID_INPUT', 'unchanged', '创建世界需要按引擎选择的输入（引擎、名称、种子、职业）。');
        return;
      }
      const createInput = input as CreateWorldInput;
      if (name.length < 1 || name.length > 40) {
        failLocal('INVALID_INPUT', 'unchanged', '世界名称必须为 1..40 个字符。');
        return;
      }
      if (seed.length < 1 || seed.length > 128) {
        failLocal('INVALID_INPUT', 'unchanged', '世界种子必须为 1..128 个字符。');
        return;
      }
      return runSessionOpener('创建世界', async (epoch) => {
        const created = await port.createWorld({ ...createInput, name, seed });
        if (epoch !== currentEpoch) return;
        if (!created.ok) {
          failFromPort(created, '创建世界失败');
          return;
        }
        const { scope, revision, dashboard } = created.value;
        activateSession(epoch, scope, revision, dashboard);
        await registerCatalogAndFinish(
          epoch,
          { engine: scope.engine, worldId: scope.worldId, branchId: scope.branchId, label: name, lastSavedAt: now() },
          `已创建世界「${name}」。`,
        );
        if (epoch !== currentEpoch) return;
        if (snapshot().session.kind !== 'none') {
          navigateTo('#/game/home', { id: 'home', params: {} });
        }
      });
    },

    async continueWorld(entry: UiCatalogEntryV1): Promise<void> {
      if (entry.engine !== 'm9' && entry.engine !== 'm6') {
        failLocal(
          'UNSUPPORTED_ENGINE',
          'unchanged',
          (entry.engine as string) === 'm5' ? UI_LEGACY_ENTRY_HINT : '仅支持打开 M6 与 M9 世界。',
        );
        return;
      }
      if (typeof entry.worldId !== 'string' || entry.worldId.length < 1 || entry.worldId.length > 64
        || typeof entry.branchId !== 'string' || entry.branchId.length < 1 || entry.branchId.length > 128) {
        failLocal('INVALID_INPUT', 'unchanged', '存档条目的世界作用域无效。');
        return;
      }
      const scope: SessionScope = {
        engine: entry.engine,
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
          engine: scope.engine,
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
        const result = await port.advance(pre.session.scope, months, (progress) => {
          if (epoch !== currentEpoch) return;
          store.setState((current) => {
            if (current.operation.status !== 'running') return current;
            return {
              ...current,
              operation: {
                ...current.operation,
                progress: { completed: progress.completed, total: progress.total },
              },
            };
          });
        });
        if (epoch !== currentEpoch) return;
        if (!result.ok) {
          failFromPort(result, '推进月份失败');
          return;
        }
        if (snapshot().session.kind === 'none') return;
        const advanceValue = result.value;
        const noticeMessage = advanceValue.outcome === 'interrupted'
          ? `推进已暂停：${uiPauseReasonLabel(advanceValue.pauseReason)}（已完成 ${advanceValue.completedMonths}/${months} 个月，当前第 ${advanceValue.dashboard.month} 月，已提交月份保留）。`
          : advanceValue.outcome === 'cancelled'
            ? `已取消推进：已提交月份保留（已完成 ${advanceValue.completedMonths} 个月，当前第 ${advanceValue.dashboard.month} 月）。`
            : `已推进 ${months} 个月（当前第 ${advanceValue.dashboard.month} 月）。`;
        store.setState((current) => {
          if (current.session.kind === 'none') return current;
          return {
            ...current,
            session: {
              ...current.session,
              revision: advanceValue.revision,
              dashboard: advanceValue.dashboard,
            },
            operation: { status: 'idle' },
            notices: [...current.notices, {
              kind: advanceValue.outcome === 'interrupted' ? 'error' : 'success',
              message: noticeMessage,
              persistent: advanceValue.outcome === 'interrupted',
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
        bumpCatalogGen();
        try {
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
            engine: pre.session.scope.engine,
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
        } finally {
          bumpCatalogGen();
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
        bumpCatalogGen();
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
              engine: scope.engine,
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
          bumpCatalogGen();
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
      bumpCatalogGen();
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
      bumpCatalogGen();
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

    async readPeople(query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>> {
      return runPeopleRead(query);
    },

    async readPerson(
      characterId: string,
      options: PersonDetailOptions,
    ): Promise<PortResult<PersonDetailDto | null>> {
      return runPersonRead(characterId, options);
    },

    async readChronicle(query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>> {
      return runChronicleRead(query);
    },

    async removeCatalogEntry(key: string): Promise<PortResult<void>> {
      // Busy check first (synchronously): never queue, never return the in-flight promise as
      // this removal's result, never clobber the running operation.
      if (activeWrite !== null) return catalogBusyFailure();
      if (typeof key !== 'string' || key.length === 0) {
        return failCatalogWrite('INVALID_INPUT', 'unchanged', '目录条目键必须为非空字符串。');
      }
      // Conservative default: if anything escapes the task, the outer fallback can never
      // turn this removal into a success.
      let outcome: PortResult<void> = {
        ok: false,
        code: 'UI_UNEXPECTED',
        dataStatus: 'unknown',
        message: '目录删除未完成；数据状态无法确认。',
        nextStep: '请刷新存档列表确认该条目是否仍在；不会删除世界。',
      };
      await runWrite('移除列表登记', false, async (epoch) => {
        bumpCatalogGen();
        try {
          const pre = catalogWritePrecheck();
          if (!pre.ok) {
            const failure = pre.failure;
            outcome = failCatalogWrite(failure.code, failure.dataStatus, failure.message, failure.nextStep);
            return;
          }
          let removed: PortResult<void>;
          try {
            removed = await port.removeCatalogEntry(key);
          } catch (error) {
            if (epoch !== currentEpoch) {
              outcome = staleCatalogWriteFailure();
              return;
            }
            const what = `移除列表登记异常：${error instanceof Error ? error.message : String(error)}`;
            outcome = failCatalogWrite('UI_UNEXPECTED', 'unknown', what);
            return;
          }
          if (epoch !== currentEpoch) {
            outcome = staleCatalogWriteFailure();
            return;
          }
          if (!removed.ok) {
            const what = `移除列表登记失败：${removed.message.length > 0 ? removed.message : '操作失败'}`;
            outcome = failCatalogWrite(removed.code, removed.dataStatus, what, removed.nextStep);
            return;
          }
          // Only after the port confirmed removal: immutable filter, no listCatalog re-read.
          store.setState((current) => ({
            ...current,
            catalog: current.catalog.filter((entry) => entry.key !== key),
            operation: { status: 'idle' },
            notices: [...current.notices, {
              kind: 'success',
              message: '已移除列表登记，未删除世界。',
              persistent: false,
            }],
          }));
          outcome = { ok: true, value: undefined };
        } finally {
          bumpCatalogGen();
        }
      });
      return outcome;
    },

    async refreshCatalog(): Promise<PortResult<void>> {
      // Wait for an active write to settle, then capture the current generation and read.
      // If the epoch changes while waiting, never read across sessions.
      const epochBeforeWait = currentEpoch;
      const pendingWrite = activeWrite;
      if (pendingWrite !== null) {
        try {
          await pendingWrite;
        } catch {
          // The write reports its own outcome; the refresh only waits for it to finish.
        }
        if (currentEpoch !== epochBeforeWait) return staleCatalogReadFailure();
      }
      return readCatalogList();
    },
  };

  return actions;
}
