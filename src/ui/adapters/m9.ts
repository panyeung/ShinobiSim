/**
 * M10 stage-1 M9 UI port adapter (design §3.1, §4.1, §4.2, D53).
 *
 * The only UI adapter allowed to talk to the UI worker client and the
 * persistent catalog. It composes:
 * - `UiM9EngineClient` (single live worker world, native M9 commands + ui.read.v1);
 * - the new UI metadata catalog (`shinobi-ui-catalog-v1`);
 * - `shinobi-ui-save` v1 envelope strict parse/serialize;
 * - the existing `createWorldLock` single-writer lock (read-only views remain
 *   available on lock conflicts; every write is disabled, never degraded to
 *   multi-writer).
 *
 * Writes are serialized one at a time inside the adapter as well. Reads stay
 * allowed on a read-only/unsupported lock.
 */
import {
  decodeM9PortableArchive,
  parseM9PortableArchive,
} from '../../persistence/m9Archive';
import { M9_MAIN_BRANCH_ID } from '../../persistence/m9Store';
import {
  createWorldLock,
  type WorldLockPort,
  type WorldLockState,
} from '../../persistence/worldLock';
import {
  openUiCatalog,
  type UiCatalogStore,
} from '../../persistence/uiCatalog';
import type {
  AdvanceOutcome,
  CapabilityLabel,
  ChroniclePageDto,
  ChroniclePageQuery,
  CreateWorldInput,
  DashboardDto,
  IntentOutcome,
  LockState,
  ManageOp,
  ManageOutcome,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  PreflightResult,
  SessionScope,
  UiCatalogEntryV1,
} from '../model';
import type { DomainDto, DomainKind, DomainQuery } from '../domains';
import type { UiIntent } from '../intents';
import type { UiPort } from './port';
import { createCatalogAdapter } from './catalog';
import {
  UI_STAGE1_CAPABILITIES,
  uiFailureNextStep,
} from './labels';
import {
  UiSaveFormatError,
  decodeStrictBase64,
  parseUiSaveEnvelope,
  serializeUiSaveEnvelope,
  uiSaveFileName,
} from './portable';
import {
  isM9CreateCancelled,
  type M9AdvanceCommand,
} from '../../workers/m9Protocol';
import {
  createUiM9EngineClient,
  type UiM9ClientPort,
  type UiM9ReadContext,
  type UiM9Result,
} from '../../workers/uiM9EngineClient';
import type { UiReadKind, UiReadScope } from '../../workers/uiReadProtocol';
import { validateUiReadValue } from '../../workers/uiReadQueries';
import type {
  DataStatus,
  PortResult,
} from './port';
import type { ImportPreview as ModelImportPreview } from './port';

export const UI_M9_ADVANCE_MAX_MONTHS = 600;
export const UI_M9_LABEL_MAX_LENGTH = 40;

/** Deterministic command id for a UI advance (fixed for a given revision/months pair). */
export function uiAdvanceCommandId(expectedRevision: number, months: number): string {
  return `ui-adv-${expectedRevision}-${months}`;
}

/** `UiPort` plus the session lock state the action layer reads back from the adapter. */
export interface M9UiPort extends UiPort {
  lockState(scope: SessionScope): LockState;
}

export interface M9UiPortOptions {
  readonly client?: UiM9ClientPort;
  readonly clientFactory?: () => UiM9ClientPort;
  readonly catalog?: UiCatalogStore;
  readonly indexedDB?: IDBFactory;
  readonly worldLock?: WorldLockPort;
  readonly timeoutMs?: number;
}

type CreateWorldValue = Extract<Awaited<ReturnType<UiM9ClientPort['create']>>, { readonly ok: true }>['value'];
type LoadedWorldState = Extract<Awaited<ReturnType<UiM9ClientPort['load']>>, { readonly ok: true }>['value'];
type SaveOutcome = Extract<Awaited<ReturnType<UiM9ClientPort['save']>>, { readonly ok: true }>['value'];
type ExportOutcome = Extract<Awaited<ReturnType<UiM9ClientPort['exportPortable']>>, { readonly ok: true }>['value'];

interface ActiveAdvance {
  readonly scope: SessionScope;
  readonly commandId: string;
  readonly promise: Promise<UiM9Result<Extract<Awaited<ReturnType<UiM9ClientPort['advance']>>, { readonly ok: true }>['value']>>;
}

interface CurrentSession {
  readonly scope: SessionScope;
  revision: number;
  dashboard: DashboardDto | null;
}

interface UiReadScopeLike {
  readonly engine: string;
  readonly worldId: string;
  readonly branchId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

function scopeMatchesDto(dtoScope: UiReadScopeLike, scope: SessionScope): boolean {
  return dtoScope.engine === scope.engine
    && dtoScope.worldId === scope.worldId
    && dtoScope.branchId === scope.branchId;
}

function portFailure<T>(
  code: string,
  dataStatus: DataStatus,
  message: string,
  nextStep?: string,
): PortResult<T> {
  return {
    ok: false,
    code,
    dataStatus,
    message,
    nextStep: nextStep ?? uiFailureNextStep(dataStatus, code),
  };
}

// C1 compile seam: A1/A2 replace these with real M9 intent/domain/manage
// implementations. Each rejects explicitly with zero client calls.
function adapterNotImplemented<T>(what: string): PortResult<T> {
  return portFailure<T>(
    'NOT_IMPLEMENTED',
    'unchanged',
    `${what}：M11 适配器契约接线尚未实现（待 A1/A2 接入）。`,
    '未调用引擎客户端，未写入任何数据。',
  );
}

function portFailureFromClient<T>(
  failure: { readonly code: string; readonly message: string; readonly dataStatus: 'unknown' | 'unchanged' },
  prefix?: string,
): PortResult<T> {
  const dataStatus: DataStatus = failure.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
  const message = prefix === undefined
    ? (failure.message.length > 0 ? failure.message : '引擎操作失败')
    : `${prefix}：${failure.message.length > 0 ? failure.message : '引擎操作失败'}`;
  return portFailure(failure.code, dataStatus, message);
}

function archiveFailureCode(error: unknown): string {
  if (isRecord(error) && typeof error.code === 'string') return error.code;
  return 'IMPORT_INVALID_ARCHIVE';
}

function archiveFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  if (isRecord(error) && typeof error.message === 'string' && error.message.length > 0) return error.message;
  return fallback;
}

function validateLabel(label: string, field: string): string | null {
  if (typeof label !== 'string') return `${field} 必须为文本`;
  const trimmed = label.trim();
  if (trimmed.length < 1 || trimmed.length > UI_M9_LABEL_MAX_LENGTH) {
    return `${field} 长度必须为 1..${UI_M9_LABEL_MAX_LENGTH} 个字符`;
  }
  return null;
}

export function createM9UiPort(options: M9UiPortOptions = {}): M9UiPort {
  const injectedClient = options.client;
  const clientFactory = options.clientFactory
    ?? (injectedClient !== undefined
      ? () => injectedClient
      : () => createUiM9EngineClient(
          undefined,
          options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
        ));
  const catalogAdapter = createCatalogAdapter(
    options.catalog ?? openUiCatalog(
      options.indexedDB === undefined ? {} : { indexedDB: options.indexedDB },
    ),
  );
  const worldLock: WorldLockPort = options.worldLock
    ?? createWorldLock(
      typeof navigator === 'undefined' ? undefined : (navigator.locks ?? undefined),
    );

  let clientInstance: UiM9ClientPort | null = null;
  let current: CurrentSession | null = null;
  let readEpoch = 0;
  let sessionGeneration = 0;
  let activeAdvance: ActiveAdvance | null = null;
  let writeTail: Promise<void> = Promise.resolve();
  const lockStates = new Map<string, WorldLockState>();

  function lockKey(scope: SessionScope): string {
    return `${scope.worldId}:${scope.branchId}`;
  }

  function getClient(): UiM9ClientPort {
    if (clientInstance === null) clientInstance = clientFactory();
    return clientInstance;
  }

  function lockState(scope: SessionScope): LockState {
    const state = lockStates.get(lockKey(scope));
    if (state === 'owned') return 'owned';
    if (state === 'locked') return 'read-only';
    return 'unsupported';
  }

  function currentWriteBlocked<T>(): PortResult<T> | null {
    if (current === null) return null;
    const state = lockState(current.scope);
    if (state === 'owned') return null;
    if (state === 'read-only') {
      return portFailure(
        'LOCKED',
        'unchanged',
        '另一个标签页正在使用该世界：仅可查看读取，写操作已全部禁用。',
      );
    }
    return portFailure(
      'LOCK_UNAVAILABLE',
      'unchanged',
      '此浏览器不支持单写者锁：写操作已禁用，不会降级为多写者。',
    );
  }

  async function acquireLock(scope: SessionScope): Promise<void> {
    lockStates.clear();
    let state: WorldLockState;
    try {
      state = await worldLock.acquire(lockKey(scope));
    } catch {
      state = 'unavailable';
    }
    lockStates.set(lockKey(scope), state);
  }

  function toUiReadScope(scope: SessionScope): UiReadScope {
    return { engine: 'm9', worldId: scope.worldId, branchId: scope.branchId };
  }

  function readContext(scope: SessionScope): UiM9ReadContext {
    return {
      epoch: readEpoch,
      revision: current !== null && sameScope(current.scope, scope) ? current.revision : 0,
    };
  }

  async function readDashboardFor(
    scope: SessionScope,
    expectedRevision: number,
    epoch: number,
  ): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
    const result = await getClient().read('dashboard', toUiReadScope(scope), undefined, {
      epoch,
      revision: expectedRevision,
    });
    if (!result.ok) return portFailureFromClient(result, '读取近况失败');
    const validation = validateUiReadValue('dashboard', result.value.value);
    if (!validation.ok) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', `读取近况投影无效：${validation.message}`);
    }
    const dashboard = result.value.value as DashboardDto;
    if (!scopeMatchesDto(dashboard.scope, scope)) {
      return portFailure('STALE', 'unchanged', '读取响应的世界作用域与请求不一致。');
    }
    if (result.value.revision < expectedRevision) {
      return portFailure('STALE', 'unchanged', '读取响应版本落后于当前世界。');
    }
    if (current !== null && sameScope(current.scope, scope) && result.value.revision >= current.revision) {
      current.revision = result.value.revision;
      current.dashboard = dashboard;
    }
    return { ok: true, value: { revision: result.value.revision, dashboard } };
  }

  async function readKind<T>(
    kind: Exclude<UiReadKind, 'dashboard'>,
    scope: SessionScope,
    payload: unknown,
  ): Promise<PortResult<T>> {
    if (scope === null || typeof scope !== 'object' || scope.engine !== 'm9'
      || typeof scope.worldId !== 'string' || typeof scope.branchId !== 'string') {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', '阶段 1 仅支持 M9 世界读取。');
    }
    const result = await getClient().read(kind, toUiReadScope(scope), payload, readContext(scope));
    if (!result.ok) return portFailureFromClient(result, '读取失败');
    const validation = validateUiReadValue(kind, result.value.value);
    if (!validation.ok) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', `读取投影无效：${validation.message}`);
    }
    const value = result.value.value;
    if (value !== null) {
      if (!isRecord(value) || !isRecord(value.scope) || !scopeMatchesDto(value.scope as unknown as UiReadScopeLike, scope)) {
        return portFailure('STALE', 'unchanged', '读取响应的世界作用域与请求不一致。');
      }
    }
    if (current !== null && sameScope(current.scope, scope) && result.value.revision >= current.revision) {
      current.revision = result.value.revision;
    }
    return { ok: true, value: value as T };
  }

  function enqueueWrite<T>(task: () => Promise<PortResult<T>>): Promise<PortResult<T>> {
    const generation = sessionGeneration;
    const run = writeTail.then(async (): Promise<PortResult<T>> => {
      if (generation !== sessionGeneration) {
        return portFailure('CLIENT_CLOSED', 'unchanged', '会话已切换，旧写操作已取消且未写入。');
      }
      return task();
    });
    writeTail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function installSession(
    scope: SessionScope,
    revision: number,
  ): Promise<{ epoch: number }> {
    readEpoch += 1;
    sessionGeneration += 1;
    const epoch = readEpoch;
    lockStates.clear();
    current = { scope, revision, dashboard: null };
    await acquireLock(scope);
    return { epoch };
  }

  return {
    capabilities(): readonly CapabilityLabel[] {
      return UI_STAGE1_CAPABILITIES;
    },

    lockState,

    createWorld(input: CreateWorldInput): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        if (!isRecord(input) || input.engine !== 'm9') {
          return portFailure('UNSUPPORTED_ENGINE', 'unchanged', 'M9 适配器仅支持创建 M9（标准与传承）世界。');
        }
        // C1 compile seam: the M9 worker client is extended by W1/A2 to pass
        // profession/historical-start/scenario options; until then those
        // options are rejected explicitly instead of being silently dropped.
        if (input.professionId !== null) {
          return portFailure('NOT_IMPLEMENTED', 'unchanged', 'M9 职业选择尚未接入（待 W1/A2 接线）。');
        }
        if (input.historicalStartMonths !== undefined || input.scenarioId !== undefined) {
          return portFailure('NOT_IMPLEMENTED', 'unchanged', 'M9 历史起点/场景创建尚未接入（待 W1/A2 接线）。');
        }
        const seed = typeof input.seed === 'string' ? input.seed : '';
        if (seed.length < 1 || seed.length > 128) {
          return portFailure('INVALID_REQUEST', 'unchanged', '世界种子必须为 1..128 个字符。');
        }
        const created = await getClient().create(seed);
        if (!created.ok) return portFailureFromClient(created, '创建世界失败');
        const createdValue: CreateWorldValue = created.value;
        if (isM9CreateCancelled(createdValue)) {
          return portFailure('CANCELLED', 'unchanged', '创建被取消，未写入世界。');
        }
        const world = createdValue as LoadedWorldState;
        const scope: SessionScope = {
          engine: 'm9',
          worldId: world.worldId,
          branchId: M9_MAIN_BRANCH_ID,
        };
        const { epoch } = await installSession(scope, world.revision);
        const dash = await readDashboardFor(scope, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
          return portFailure(
            dash.code,
            dataStatus,
            `世界已创建并保存，但读取近况失败：${dash.message}`,
            dataStatus === 'unknown' ? uiFailureNextStep('unknown') : '世界已保存；可稍后重新读取近况，不会删除已提交世界。',
          );
        }
        return {
          ok: true,
          value: { scope, revision: dash.value.revision, dashboard: dash.value.dashboard },
        };
      });
    },

    loadWorld(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        if (!isRecord(scope) || scope.engine !== 'm9'
          || typeof scope.worldId !== 'string' || scope.worldId.length < 1 || scope.worldId.length > 64
          || typeof scope.branchId !== 'string' || scope.branchId.length < 1 || scope.branchId.length > 128) {
          return portFailure('UNSUPPORTED_ENGINE', 'unchanged', '阶段 1 仅支持合法的 M9 世界作用域。');
        }
        const blocked = currentWriteBlocked<{ revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        const normalized: SessionScope = {
          engine: 'm9',
          worldId: scope.worldId,
          branchId: scope.branchId,
        };
        const loaded = await getClient().load(normalized.worldId, normalized.branchId);
        if (!loaded.ok) return portFailureFromClient(loaded, '打开世界失败');
        const world = loaded.value;
        const { epoch } = await installSession(normalized, world.revision);
        const dash = await readDashboardFor(normalized, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
          return portFailure(
            dash.code,
            dataStatus,
            `世界已加载，但读取近况失败：${dash.message}`,
          );
        }
        return { ok: true, value: { revision: dash.value.revision, dashboard: dash.value.dashboard } };
      });
    },

    advance(scope: SessionScope, months: number): Promise<PortResult<AdvanceOutcome>> {
      if (!Number.isInteger(months) || months < 1 || months > UI_M9_ADVANCE_MAX_MONTHS) {
        return Promise.resolve(portFailure(
          'INVALID_REQUEST',
          'unchanged',
          `推进月数必须是 1..${UI_M9_ADVANCE_MAX_MONTHS} 的整数。`,
        ));
      }
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<AdvanceOutcome>();
        if (blocked !== null) return blocked;
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('NO_WORLD', 'unchanged', '尚未打开该世界，无法推进月份。');
        }
        const actorId = current.dashboard?.controlledCharacterId ?? null;
        if (actorId === null) {
          return portFailure('NO_ACTOR', 'unchanged', '当前没有可行动的受控角色（受控角色可能已死亡或尚未选定），无法推进月份。');
        }
        const commandId = uiAdvanceCommandId(current.revision, months);
        const command = {
          commandId,
          actorId,
          expectedRevision: current.revision,
          kind: 'advance',
          payload: { months, interruptionPolicy: 'none' },
        } as M9AdvanceCommand;
        const advancePromise = getClient().advance(command);
        activeAdvance = { scope: { ...scope }, commandId, promise: advancePromise };
        try {
          const result = await advancePromise;
          if (!result.ok) return portFailureFromClient(result, '推进月份失败');
          const outcome = result.value;
          if (outcome.status === 'rejected') {
            return portFailure(
              outcome.code,
              'unchanged',
              `推进被引擎拒绝：${outcome.message}`,
              '未写入任何月份；可修正后重试或重新读取当前状态。',
            );
          }
          const expectedRevision = typeof (outcome as { revision?: unknown }).revision === 'number'
            ? (outcome as { revision: number }).revision
            : (current?.revision ?? 0);
          // C1 compile seam: W1/A1 wire exact progress/resume and `important-events`;
          // the kind/pause reason below maps the existing engine result faithfully.
          const outcomeKind: AdvanceOutcome['outcome'] = outcome.status === 'interrupted'
            ? 'interrupted'
            : outcome.status === 'cancelled'
              ? 'cancelled'
              : 'completed';
          const pauseReason = outcome.status === 'interrupted' ? outcome.pauseReason : null;
          const beforeMonth = typeof current.dashboard?.month === 'number' ? current.dashboard.month : null;
          const dash = await readDashboardFor(scope, expectedRevision, readEpoch);
          if (!dash.ok) {
            const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
            return portFailure(
              dash.code,
              dataStatus,
              `推进已提交（已提交月份保留），但读取权威投影失败：${dash.message}`,
            );
          }
          // Interrupted advances stop mid-request: derive the completed month count
          // from the authoritative dashboard delta rather than assuming all months ran.
          const completedMonths = outcome.status === 'cancelled'
            ? outcome.monthsCompleted
            : outcome.status === 'interrupted' && beforeMonth !== null
              ? Math.max(0, dash.value.dashboard.month - beforeMonth)
              : months;
          return {
            ok: true,
            value: {
              revision: dash.value.revision,
              dashboard: dash.value.dashboard,
              outcome: outcomeKind,
              completedMonths,
              pauseReason,
            },
          };
        } finally {
          if (activeAdvance?.promise === advancePromise) activeAdvance = null;
        }
      });
    },

    async cancelAdvance(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
      const active = activeAdvance;
      if (active === null || !sameScope(active.scope, scope)) {
        return portFailure('NOTHING_TO_CANCEL', 'unchanged', '当前没有正在进行的推进可取消。');
      }
      const blocked = currentWriteBlocked<{ revision: number; dashboard: DashboardDto }>();
      if (blocked !== null) return blocked;
      const cancelResult = await getClient().cancel(active.commandId);
      if (!cancelResult.ok) return portFailureFromClient(cancelResult, '取消推进失败');
      if (cancelResult.value !== true) {
        return portFailure('CANCEL_REFUSED', 'unchanged', '引擎未接受本次取消请求。');
      }
      const settled = await active.promise;
      if (!settled.ok) return portFailureFromClient(settled, '取消推进后等待终态失败');
      const outcome = settled.value;
      if (outcome.status === 'rejected') {
        return portFailure(outcome.code, 'unchanged', `推进被引擎拒绝：${outcome.message}`);
      }
      const expectedRevision = typeof (outcome as { revision?: unknown }).revision === 'number'
        ? (outcome as { revision: number }).revision
        : (current?.revision ?? 0);
      const dash = await readDashboardFor(scope, expectedRevision, readEpoch);
      if (!dash.ok) {
        const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
        return portFailure(dash.code, dataStatus, `已请求取消，但读取权威投影失败：${dash.message}`);
      }
      return { ok: true, value: { revision: dash.value.revision, dashboard: dash.value.dashboard } };
    },

    saveWorld(scope: SessionScope, label: string): Promise<PortResult<{ savedAt: number }>> {
      return enqueueWrite(async () => {
        const labelError = validateLabel(label, '存档标签');
        if (labelError !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelError);
        const blocked = currentWriteBlocked<{ savedAt: number }>();
        if (blocked !== null) return blocked;
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('NO_WORLD', 'unchanged', '尚未打开该世界，无法保存。');
        }
        const saved = await getClient().save();
        if (!saved.ok) return portFailureFromClient(saved, '保存世界失败');
        const outcome: SaveOutcome = saved.value;
        current.revision = outcome.revision;
        return { ok: true, value: { savedAt: outcome.savedAtEpochMs } };
      });
    },

    async exportWorld(scope: SessionScope, label: string): Promise<PortResult<{ fileName: string; json: string }>> {
      if (!isRecord(scope) || scope.engine !== 'm9') {
        return portFailure('UNSUPPORTED_ENGINE', 'unchanged', '阶段 1 仅支持导出 M9 世界。');
      }
      const labelError = validateLabel(label, '存档标签');
      if (labelError !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelError);
      const exported = await getClient().exportPortable(scope.worldId, scope.branchId);
      if (!exported.ok) return portFailureFromClient(exported, '导出存档失败');
      const outcome: ExportOutcome = exported.value;
      const payloadBytes = decodeStrictBase64(outcome.base64);
      if (payloadBytes === null || payloadBytes.byteLength !== outcome.byteLength) {
        return portFailure('PROTOCOL_ERROR', 'unchanged', '导出的便携字节不是有效 base64 或长度不符。');
      }
      const trimmedLabel = label.trim();
      const sourceBranchLabel = scope.branchId === M9_MAIN_BRANCH_ID ? '主线' : '分支';
      try {
        const json = serializeUiSaveEnvelope({
          engine: 'm9',
          label: trimmedLabel,
          sourceBranchLabel,
          payloadBytes,
        });
        return { ok: true, value: { fileName: uiSaveFileName(trimmedLabel), json } };
      } catch (error) {
        if (error instanceof UiSaveFormatError) {
          return portFailure(error.code, 'unchanged', error.message);
        }
        return portFailure(
          'ENGINE_ERROR',
          'unchanged',
          `导出外层序列化失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },

    async preflightImport(jsonText: string): Promise<PortResult<ModelImportPreview>> {
      const parsed = parseUiSaveEnvelope(jsonText);
      if (!parsed.ok) {
        return portFailure(
          parsed.code,
          'unchanged',
          parsed.message,
          '仅支持新的 shinobi-ui-save 外层文件（阶段 1 仅 M9）；旧裸档不受支持，且未写入任何数据。',
        );
      }
      let nativeText: string;
      try {
        const decoded = await decodeM9PortableArchive(parsed.payloadBytes);
        nativeText = decoded.text;
      } catch (error) {
        return portFailure(
          archiveFailureCode(error),
          'unchanged',
          `导入预检失败：${archiveFailureMessage(error, '原生存档无法解码')}`,
          '文件不是有效的 M9 便携存档；未写入任何数据。',
        );
      }
      try {
        parseM9PortableArchive(nativeText);
      } catch (error) {
        return portFailure(
          archiveFailureCode(error),
          'unchanged',
          `导入预检失败：${archiveFailureMessage(error, '原生存档校验失败')}`,
          '文件未通过原生校验；未写入任何数据。',
        );
      }
      const preview: ModelImportPreview = {
        engine: 'm9',
        label: parsed.envelope.label,
        sourceBranchLabel: parsed.envelope.sourceBranchLabel,
        bytes: parsed.payloadBytes.byteLength,
      };
      return { ok: true, value: preview };
    },

    importWorld(jsonText: string): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        const parsed = parseUiSaveEnvelope(jsonText);
        if (!parsed.ok) {
          return portFailure(
            parsed.code,
            'unchanged',
            parsed.message,
            '仅支持新的 shinobi-ui-save 外层文件（阶段 1 仅 M9）；旧裸档不受支持，且未写入任何数据。',
          );
        }
        try {
          const decoded = await decodeM9PortableArchive(parsed.payloadBytes);
          parseM9PortableArchive(decoded.text);
        } catch (error) {
          return portFailure(
            archiveFailureCode(error),
            'unchanged',
            `导入失败：${archiveFailureMessage(error, '原生存档校验失败')}`,
            '文件未通过原生校验；未写入任何数据，也未替换当前会话。',
          );
        }
        const imported = await getClient().importPortable(parsed.envelope.payload);
        if (!imported.ok) return portFailureFromClient(imported, '导入世界失败');
        const world = imported.value;
        const scope: SessionScope = {
          engine: 'm9',
          worldId: world.worldId,
          branchId: M9_MAIN_BRANCH_ID,
        };
        const { epoch } = await installSession(scope, world.revision);
        const dash = await readDashboardFor(scope, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
          return portFailure(
            dash.code,
            dataStatus,
            `世界已导入并保存，但读取近况失败：${dash.message}`,
            dataStatus === 'unknown' ? uiFailureNextStep('unknown') : '世界已保存；可稍后重新打开，不会删除已提交世界。',
          );
        }
        return {
          ok: true,
          value: { scope, revision: dash.value.revision, dashboard: dash.value.dashboard },
        };
      });
    },

    readPeople(scope: SessionScope, query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>> {
      return readKind<PeoplePageDto>('people', scope, query);
    },

    readPerson(
      scope: SessionScope,
      characterId: string,
      personOptions: PersonDetailOptions,
    ): Promise<PortResult<PersonDetailDto | null>> {
      return readKind<PersonDetailDto | null>('person', scope, {
        characterId,
        developer: personOptions?.developer === true,
      });
    },

    readChronicle(scope: SessionScope, query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>> {
      return readKind<ChroniclePageDto>('chronicle', scope, query);
    },

    async execute(_scope: SessionScope, _intent: UiIntent): Promise<PortResult<IntentOutcome>> {
      return adapterNotImplemented<IntentOutcome>('执行意图');
    },

    async preflight(_scope: SessionScope, _intent: UiIntent): Promise<PortResult<PreflightResult>> {
      return adapterNotImplemented<PreflightResult>('预检意图');
    },

    async readDomain<K extends DomainKind>(
      _scope: SessionScope | null,
      query: DomainQuery<K>,
    ): Promise<PortResult<DomainDto<K>>> {
      return adapterNotImplemented<DomainDto<K>>(`读取领域「${query.kind}」`);
    },

    async manage(_scope: SessionScope | null, _op: ManageOp): Promise<PortResult<ManageOutcome>> {
      return adapterNotImplemented<ManageOutcome>('管理操作');
    },

    async listCatalog(): Promise<PortResult<readonly UiCatalogEntryV1[]>> {
      return catalogAdapter.list();
    },

    async registerCatalogEntry(
      entry: Pick<UiCatalogEntryV1, 'engine' | 'worldId' | 'branchId' | 'label' | 'lastOpenedAt' | 'lastSavedAt'>,
    ): Promise<PortResult<UiCatalogEntryV1>> {
      return catalogAdapter.registerEntry({
        engine: entry.engine,
        worldId: entry.worldId,
        branchId: entry.branchId,
        label: entry.label,
        lastOpenedAt: entry.lastOpenedAt,
        lastSavedAt: entry.lastSavedAt,
      });
    },

    async removeCatalogEntry(key: string): Promise<PortResult<void>> {
      return catalogAdapter.removeEntry(key);
    },

    async dispose(): Promise<void> {
      sessionGeneration += 1;
      readEpoch += 1;
      activeAdvance = null;
      current = null;
      lockStates.clear();
      try {
        worldLock.release();
      } catch {
        // Releasing an already released lock is harmless.
      }
      const client = clientInstance;
      clientInstance = null;
      client?.dispose();
      writeTail = Promise.resolve();
    },
  };
}
