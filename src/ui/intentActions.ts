/**
 * M11 intent/domain/manage action logic (design §5.2, §5.3, §5.6).
 *
 * Kept out of `actions.ts` so the session/write lifecycle stays readable:
 * `actions.ts` injects its serialized write queue, epoch counter and failure
 * helpers. Semantics:
 * - `execute` runs inside the serialized write lifecycle (lock precheck,
 *   stale-epoch guard, explicit operation state, never optimistic);
 * - `preflight` and `readDomain` are store-free read facades with the M10
 *   stale checks: zero store writes, zero notifications, zero write calls;
 * - `manage` runs inside the write lifecycle; scope-switching outcomes
 *   (snapshot restore / branch open) bump the session epoch, swap the lock and
 *   register the new catalog entry.
 */
import {
  uiFailureThreePart,
  uiIntentLabel,
} from './adapters/labels';
import type { DataStatus, PortResult, UiPort } from './adapters/port';
import type {
  CapabilityLabel,
  IntentOutcome,
  LockState,
  ManageOp,
  ManageOutcome,
  Notice,
  PreflightResult,
  SessionScope,
  UiCatalogEntryV1,
  UiSession,
  UiStore,
} from './model';
import { DOMAIN_KINDS, type DomainDto, type DomainKind, type DomainQuery } from './domains';
import type { UiIntent } from './intents';

/** Session-free domain kinds (readable without an open world). */
export const SESSION_FREE_DOMAIN_KINDS: ReadonlySet<DomainKind> = new Set<DomainKind>([
  'creation', 'mods', 'intel', 'lore',
]);

const KNOWN_MANAGE_OPS: ReadonlySet<string> = new Set<string>([
  'snapshot.create', 'snapshot.delete', 'snapshot.restore',
  'branch.create', 'branch.rename', 'branch.delete', 'branch.open',
  'mod.install', 'mod.enable', 'mod.disable', 'mod.remove', 'mod.export',
]);

export interface IntentActionsFailure {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface IntentActionsDeps {
  readonly port: UiPort;
  readonly store: UiStore;
  readonly now: () => number;
  readonly getEpoch: () => number;
  readonly bumpEpoch: () => number;
  readonly runWrite: (
    label: string,
    cancelSupported: boolean,
    task: (epoch: number) => Promise<void>,
  ) => Promise<void>;
  readonly precheckWrite: () =>
    | { readonly ok: true; readonly session: Exclude<UiSession, { readonly kind: 'none' }> }
    | { readonly ok: false; readonly failure: IntentActionsFailure };
  readonly failOperation: (input: {
    readonly what: string;
    readonly code: string;
    readonly dataStatus: DataStatus;
    readonly nextStep?: string;
  }) => void;
  readonly failFromPort: (failure: Extract<PortResult<never>, { readonly ok: false }>, prefix?: string) => void;
  readonly pushNotice: (notice: Notice) => void;
  readonly setIdle: () => void;
  readonly lockFor: (scope: SessionScope) => LockState;
  readonly capabilities: () => readonly CapabilityLabel[];
}

export interface IntentActions {
  execute(intent: UiIntent): Promise<PortResult<IntentOutcome>>;
  preflight(intent: UiIntent): Promise<PortResult<PreflightResult>>;
  readDomain<K extends DomainKind>(query: DomainQuery<K>): Promise<PortResult<DomainDto<K>>>;
  manage(op: ManageOp): Promise<PortResult<ManageOutcome>>;
}

interface ReadContext {
  readonly actionsEpoch: number;
  readonly sessionBound: boolean;
  readonly sessionEpoch: number;
  readonly scope: SessionScope | null;
  readonly revision: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

function copyScope(scope: SessionScope): SessionScope {
  return { engine: scope.engine, worldId: scope.worldId, branchId: scope.branchId };
}

function sortCatalog(entries: readonly UiCatalogEntryV1[]): UiCatalogEntryV1[] {
  return [...entries].sort((left, right) => {
    if (left.lastOpenedAt !== right.lastOpenedAt) return right.lastOpenedAt - left.lastOpenedAt;
    return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
  });
}

export function createIntentActions(deps: IntentActionsDeps): IntentActions {
  const { port, store } = deps;

  function readFailure(code: string, dataStatus: DataStatus, what: string, nextStep?: string): IntentActionsFailure {
    const three = uiFailureThreePart({
      what,
      dataStatus,
      code,
      ...(nextStep === undefined ? {} : { nextStep }),
    });
    return { code: three.code, dataStatus: three.dataStatus, message: three.message, nextStep: three.nextStep };
  }

  function invalidQuery(reason: string): IntentActionsFailure {
    return readFailure('INVALID_QUERY', 'unchanged', `读取参数无效：${reason}`);
  }

  function staleRead(): IntentActionsFailure {
    return readFailure(
      'STALE',
      'unchanged',
      '结果已过期：会话或数据版本已变化，旧结果已丢弃',
      '请按当前会话重新读取。',
    );
  }

  function unexpectedRead(error: unknown): IntentActionsFailure {
    return readFailure(
      'UI_UNEXPECTED',
      'unknown',
      `读取异常：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  function copyQuery<K extends DomainKind>(query: DomainQuery<K>): DomainQuery<K> {
    return {
      kind: query.kind,
      ...(query.targetId === undefined ? {} : { targetId: query.targetId }),
      ...(query.section === undefined ? {} : { section: query.section }),
      ...(query.page === undefined ? {} : { page: query.page }),
      ...(query.pageSize === undefined ? {} : { pageSize: query.pageSize }),
      ...(query.payload === undefined ? {} : { payload: query.payload }),
    };
  }

  function captureContext(queryKind: DomainKind): { readonly ok: true; readonly context: ReadContext } | { readonly ok: false; readonly failure: IntentActionsFailure } {
    const snapshot = store.getSnapshot();
    const sessionBound = !SESSION_FREE_DOMAIN_KINDS.has(queryKind);
    const actionsEpoch = deps.getEpoch();
    if (snapshot.session.kind === 'none') {
      if (sessionBound) {
        return {
          ok: false,
          failure: readFailure('NOT_OPENED', 'unchanged', '尚未打开世界，无法读取。', '请先创建、继续或导入一个世界。'),
        };
      }
      return {
        ok: true,
        context: { actionsEpoch, sessionBound: false, sessionEpoch: 0, scope: null, revision: 0 },
      };
    }
    return {
      ok: true,
      context: {
        actionsEpoch,
        sessionBound,
        sessionEpoch: snapshot.session.epoch,
        scope: copyScope(snapshot.session.scope),
        revision: snapshot.session.revision,
      },
    };
  }

  function capturePreflightContext(): { readonly ok: true; readonly context: ReadContext } | { readonly ok: false; readonly failure: IntentActionsFailure } {
    const snapshot = store.getSnapshot();
    if (snapshot.session.kind === 'none') {
      return {
        ok: false,
        failure: readFailure('NOT_OPENED', 'unchanged', '尚未打开世界，无法预检。', '请先创建、继续或导入一个世界。'),
      };
    }
    return {
      ok: true,
      context: {
        actionsEpoch: deps.getEpoch(),
        sessionBound: true,
        sessionEpoch: snapshot.session.epoch,
        scope: copyScope(snapshot.session.scope),
        revision: snapshot.session.revision,
      },
    };
  }

  function isFresh(context: ReadContext): boolean {
    if (deps.getEpoch() !== context.actionsEpoch) return false;
    const snapshot = store.getSnapshot();
    if (!context.sessionBound) return true;
    if (context.scope === null) return snapshot.session.kind === 'none';
    if (snapshot.session.kind === 'none') return false;
    if (snapshot.session.epoch !== context.sessionEpoch) return false;
    if (!sameScope(snapshot.session.scope, context.scope)) return false;
    if (snapshot.session.revision !== context.revision) return false;
    return true;
  }

  function validateIntent(intent: unknown): IntentActionsFailure | null {
    if (!isRecord(intent) || typeof intent.kind !== 'string' || intent.kind.length === 0) {
      return {
        code: 'INVALID_INPUT',
        dataStatus: 'unchanged',
        message: '行动意图无效：缺少行动类型。',
        nextStep: '未调用端口，未写入任何数据。',
      };
    }
    return null;
  }

  async function execute(intent: UiIntent): Promise<PortResult<IntentOutcome>> {
    const invalid = validateIntent(intent);
    if (invalid !== null) return { ok: false, ...invalid };
    let outcome: PortResult<IntentOutcome> | null = null;
    await deps.runWrite('执行行动', false, async (epoch) => {
      const pre = deps.precheckWrite();
      if (!pre.ok) {
        deps.failOperation({
          what: pre.failure.message,
          code: pre.failure.code,
          dataStatus: pre.failure.dataStatus,
          nextStep: pre.failure.nextStep,
        });
        outcome = { ok: false, ...pre.failure };
        return;
      }
      const result = await port.execute(pre.session.scope, intent);
      if (epoch !== deps.getEpoch()) {
        outcome = { ok: false, ...staleRead() };
        return;
      }
      const snapshot = store.getSnapshot();
      if (snapshot.session.kind === 'none' || snapshot.session.epoch !== pre.session.epoch) {
        outcome = { ok: false, ...staleRead() };
        return;
      }
      if (!result.ok) {
        deps.failFromPort(result, '执行行动失败');
        outcome = result;
        return;
      }
      if (result.value.revision < snapshot.session.revision
        || !sameScope(result.value.dashboard.scope, snapshot.session.scope)) {
        outcome = { ok: false, ...staleRead() };
        return;
      }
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
            kind: 'success' as const,
            message: `已完成：${uiIntentLabel(intent.kind)}（当前第 ${result.value.dashboard.month} 月）。`,
            persistent: false,
          }],
        };
      });
      outcome = result;
    });
    return outcome ?? { ok: false, ...staleRead() };
  }

  async function preflight(intent: UiIntent): Promise<PortResult<PreflightResult>> {
    try {
      const invalid = validateIntent(intent);
      if (invalid !== null) return { ok: false, ...invalid };
      const captured = capturePreflightContext();
      if (!captured.ok) return { ok: false, ...captured.failure };
      const { context } = captured;
      let result: PortResult<PreflightResult>;
      try {
        result = await port.preflight(copyScope(context.scope!), intent);
      } catch (error) {
        if (!isFresh(context)) return { ok: false, ...staleRead() };
        return { ok: false, ...unexpectedRead(error) };
      }
      if (!isFresh(context)) return { ok: false, ...staleRead() };
      if (!result.ok) return result;
      if (result.value.revision < context.revision) return { ok: false, ...staleRead() };
      return result;
    } catch (error) {
      return { ok: false, ...unexpectedRead(error) };
    }
  }

  async function readDomain<K extends DomainKind>(query: DomainQuery<K>): Promise<PortResult<DomainDto<K>>> {
    try {
      if (!isRecord(query) || typeof query.kind !== 'string'
        || !(DOMAIN_KINDS as readonly string[]).includes(query.kind)) {
        return { ok: false, ...invalidQuery('领域类型无效') };
      }
      const copied = copyQuery(query) as DomainQuery<K>;
      const captured = captureContext(copied.kind);
      if (!captured.ok) return { ok: false, ...captured.failure };
      const { context } = captured;
      const sessionBound = context.sessionBound;
      let result: PortResult<DomainDto<K>>;
      try {
        result = await port.readDomain(
          sessionBound && context.scope !== null ? copyScope(context.scope) : null,
          copied,
        );
      } catch (error) {
        if (!isFresh(context)) return { ok: false, ...staleRead() };
        return { ok: false, ...unexpectedRead(error) };
      }
      if (!isFresh(context)) return { ok: false, ...staleRead() };
      if (!result.ok) return result;
      const value = result.value;
      if (value.domain !== copied.kind) return { ok: false, ...staleRead() };
      if (sessionBound && context.scope !== null) {
        if (value.scope === null || !sameScope(value.scope, context.scope)) {
          return { ok: false, ...staleRead() };
        }
        if (value.revision < context.revision) return { ok: false, ...staleRead() };
      }
      return result;
    } catch (error) {
      return { ok: false, ...unexpectedRead(error) };
    }
  }

  async function manage(op: ManageOp): Promise<PortResult<ManageOutcome>> {
    if (!isRecord(op) || typeof op.kind !== 'string' || !KNOWN_MANAGE_OPS.has(op.kind)) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        dataStatus: 'unchanged',
        message: '管理操作无效：未知的操作类型。',
        nextStep: '未调用端口，未写入任何数据。',
      };
    }
    let outcome: PortResult<ManageOutcome> | null = null;
    await deps.runWrite('管理操作', false, async (epoch) => {
      const before = store.getSnapshot();
      if (before.session.kind !== 'none') {
        const pre = deps.precheckWrite();
        if (!pre.ok) {
          deps.failOperation({
            what: pre.failure.message,
            code: pre.failure.code,
            dataStatus: pre.failure.dataStatus,
            nextStep: pre.failure.nextStep,
          });
          outcome = { ok: false, ...pre.failure };
          return;
        }
      }
      const scope = before.session.kind === 'none' ? null : before.session.scope;
      const result = await port.manage(scope, op);
      if (epoch !== deps.getEpoch()) {
        outcome = { ok: false, ...staleRead() };
        return;
      }
      if (!result.ok) {
        deps.failFromPort(result, '管理操作失败');
        outcome = result;
        return;
      }
      const value = result.value;
      if (value.switched && value.scope !== null) {
        const newEpoch = deps.bumpEpoch();
        const dashboard = value.dashboard;
        if (dashboard === null) {
          const failure: IntentActionsFailure = {
            code: 'PROTOCOL_ERROR',
            dataStatus: 'unknown',
            message: '管理操作已切换作用域，但未返回可用的近况投影。',
            nextStep: '请重新打开该世界核验当前状态。',
          };
          deps.failOperation({
            what: failure.message,
            code: failure.code,
            dataStatus: failure.dataStatus,
            nextStep: failure.nextStep,
          });
          outcome = { ok: false, ...failure };
          return;
        }
        const newScope = value.scope;
        const revision = value.revision ?? dashboard.revision;
        store.setState((current) => ({
          ...current,
          session: {
            kind: newScope.engine,
            epoch: newEpoch,
            scope: newScope,
            capabilities: deps.capabilities(),
            revision,
            dashboard,
            lock: deps.lockFor(newScope),
          },
          selection: { characterId: null },
          operation: { status: 'idle' },
        }));
        if (value.label !== null && value.label.trim().length > 0) {
          const registered = await port.registerCatalogEntry({
            engine: newScope.engine,
            worldId: newScope.worldId,
            branchId: newScope.branchId,
            label: value.label,
            lastOpenedAt: deps.now(),
            lastSavedAt: deps.now(),
          });
          if (newEpoch !== deps.getEpoch()) {
            outcome = { ok: false, ...staleRead() };
            return;
          }
          if (registered.ok) {
            store.setState((current) => ({
              ...current,
              catalog: sortCatalog([
                ...current.catalog.filter((entry) => entry.key !== registered.value.key),
                registered.value,
              ]),
            }));
          } else {
            deps.failOperation({
              what: '作用域已切换，但列表登记失败（原条目保留）',
              code: 'CATALOG_REGISTER_FAILED',
              dataStatus: 'unchanged',
              nextStep: '原列表条目不会被删除；可稍后重试登记。',
            });
            outcome = result;
            return;
          }
        }
        deps.pushNotice({
          kind: 'success',
          message: `已切换作用域：${value.label ?? '新的世界作用域'}。`,
          persistent: false,
        });
        outcome = result;
        return;
      }
      const snapshot = store.getSnapshot();
      if (snapshot.session.kind !== 'none') {
        if (value.revision !== null
          && value.dashboard !== null
          && value.revision >= snapshot.session.revision
          && sameScope(value.dashboard.scope, snapshot.session.scope)) {
          store.setState((current) => {
            if (current.session.kind === 'none') return current;
            return {
              ...current,
              session: {
                ...current.session,
                revision: value.revision as number,
                dashboard: value.dashboard as NonNullable<typeof value.dashboard>,
              },
              operation: { status: 'idle' },
            };
          });
        } else {
          deps.setIdle();
        }
      } else {
        deps.setIdle();
      }
      deps.pushNotice({
        kind: 'success',
        message: value.op.startsWith('mod.') ? '模组操作已完成。' : '管理操作已完成。',
        persistent: false,
      });
      outcome = result;
    });
    return outcome ?? { ok: false, ...staleRead() };
  }

  return { execute, preflight, readDomain, manage };
}
