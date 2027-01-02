/**
 * M11 single-session UI router (design §5.1, D57, A12).
 *
 * Implements `UiPort` over exactly one live engine adapter at a time. The two
 * engine adapters (M6, M9) are lazily loaded through dynamic `import()` so the
 * first-screen static chunk carries no adapter, worker client, simulation or
 * legacy view code (A17). Switching engines or opening another world always
 * disposes the old adapter (releasing its worker client and single-writer lock)
 * before the next adapter is loaded. Every routed call captures its session
 * generation: a late success or late failure from an old session resolves as
 * an explicit `STALE` failure and never lands in the newer session.
 *
 * The catalog metadata facade lives here (session-free, engine-agnostic);
 * portable import preflight is parsed and validated natively here without
 * loading any engine adapter or writing anything.
 */
import {
  openUiCatalog,
  type UiCatalogStore,
} from '../../persistence/uiCatalog';
import type {
  AdvanceOutcome,
  AdvanceProgress,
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
import type { DataStatus, ImportPreview, PortResult, UiPort } from './port';
import { createCatalogAdapter } from './catalog';
import { UI_LEGACY_ENTRY_HINT, uiFailureNextStep } from './labels';
import {
  parseUiSaveEnvelope,
  validateNativePayload,
} from './portable';

export type RouterEngine = 'm6' | 'm9';

/** An engine adapter exposes `UiPort` plus the session lock state. */
export interface UiEngineAdapterPort extends UiPort {
  lockState(scope: SessionScope): LockState;
}

export interface UiRouterOptions {
  /** Test seam: lazily returns the adapter for an engine. */
  readonly loadAdapter?: (engine: RouterEngine) => Promise<UiEngineAdapterPort>;
  readonly catalog?: UiCatalogStore;
  readonly indexedDB?: IDBFactory;
}

export interface UiRouterPort extends UiPort {
  lockState(scope: SessionScope): LockState;
  activeEngine(): RouterEngine | null;
}

type ActiveSession = {
  readonly engine: RouterEngine;
  readonly adapter: UiEngineAdapterPort;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRouterEngine(value: unknown): value is RouterEngine {
  return value === 'm6' || value === 'm9';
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

function staleFailure<T>(): PortResult<T> {
  return portFailure(
    'STALE',
    'unchanged',
    '会话已切换，旧请求已作废，结果未落入当前会话。',
    '请按当前会话重新读取或操作。',
  );
}

function unexpectedFailure<T>(error: unknown): PortResult<T> {
  return portFailure(
    'UI_UNEXPECTED',
    'unknown',
    `适配器异常：${error instanceof Error ? error.message : String(error)}`,
  );
}

async function defaultLoadAdapter(engine: RouterEngine): Promise<UiEngineAdapterPort> {
  if (engine === 'm6') {
    const module = await import('./m6');
    return module.createM6UiPort();
  }
  const module = await import('./m9');
  return module.createM9UiPort();
}

export function createUiRouter(options: UiRouterOptions = {}): UiRouterPort {
  const loadAdapter = options.loadAdapter ?? defaultLoadAdapter;
  const catalogAdapter = createCatalogAdapter(
    options.catalog ?? openUiCatalog(
      options.indexedDB === undefined ? {} : { indexedDB: options.indexedDB },
    ),
  );

  let active: ActiveSession | null = null;
  let generation = 0;
  let switchTail: Promise<void> = Promise.resolve();

  function serializeSwitch<T>(task: () => Promise<T>): Promise<T> {
    const run = switchTail.then(task, task);
    switchTail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function disposeSession(session: ActiveSession): Promise<void> {
    generation += 1;
    if (active === session) active = null;
    try {
      await session.adapter.dispose();
    } catch {
      // Disposing releases the worker client and lock; a failure here must not
      // resurrect the old session or block opening the next one.
    }
  }

  async function openEngineSerialized(
    engine: RouterEngine,
    forceNew: boolean,
  ): Promise<{ adapter: UiEngineAdapterPort; generation: number }> {
    if (active !== null && !forceNew && active.engine === engine) {
      return { adapter: active.adapter, generation };
    }
    if (active !== null) {
      await disposeSession(active);
    }
    if (active !== null) {
      // A concurrent dispose ran while waiting; clear it defensively.
      await disposeSession(active);
    }
    const adapter = await loadAdapter(engine);
    generation += 1;
    active = { engine, adapter };
    return { adapter, generation };
  }

  /**
   * Lazily opens the adapter for `engine`. `forceNew` always disposes the
   * current adapter first (new world/import), even for the same engine.
   */
  function openEngine(
    engine: RouterEngine,
    forceNew: boolean,
  ): Promise<{ adapter: UiEngineAdapterPort; generation: number }> {
    return serializeSwitch(() => openEngineSerialized(engine, forceNew));
  }

  /** Session-free reads use the M9 provider; an active session adapter is reused. */
  const SESSION_FREE_PROVIDER: RouterEngine = 'm9';

  /**
   * D63: session-free reads run inside the same switch queue as opens. They
   * wait behind an in-flight open and then reuse whatever adapter is active;
   * they never dispose, replace, or bump the generation of a session adapter.
   */
  function sessionFreeRead<T>(
    adapterLabel: string,
    invoke: (adapter: UiEngineAdapterPort) => Promise<PortResult<T>>,
  ): Promise<PortResult<T>> {
    return serializeSwitch(async () => {
      let opened: { adapter: UiEngineAdapterPort; generation: number };
      if (active !== null) {
        opened = { adapter: active.adapter, generation };
      } else {
        try {
          opened = await openEngineSerialized(SESSION_FREE_PROVIDER, false);
        } catch (error) {
          const message = `加载${adapterLabel}失败：${error instanceof Error ? error.message : String(error)}`;
          return portFailure('LOAD_FAILED', 'unchanged', message);
        }
      }
      return guarded(opened.adapter, opened.generation, () => invoke(opened.adapter));
    });
  }

  function activeForScope(scope: SessionScope | null): { adapter: UiEngineAdapterPort; generation: number } | null {
    if (scope === null || !isRecord(scope) || active === null) return null;
    if (scope.engine !== active.engine) return null;
    return { adapter: active.adapter, generation };
  }

  async function guarded<T>(
    adapter: UiEngineAdapterPort,
    expectedGeneration: number,
    invoke: () => Promise<PortResult<T>>,
  ): Promise<PortResult<T>> {
    let result: PortResult<T>;
    try {
      result = await invoke();
    } catch (error) {
      if (generation !== expectedGeneration || active?.adapter !== adapter) return staleFailure<T>();
      return unexpectedFailure<T>(error);
    }
    if (generation !== expectedGeneration || active?.adapter !== adapter) {
      return staleFailure<T>();
    }
    return result;
  }

  function validateScopeEngine(scope: SessionScope | null): PortResult<never> | null {
    if (scope === null || !isRecord(scope)) {
      return portFailure('INVALID_REQUEST', 'unchanged', '缺少会话作用域。');
    }
    if (scope.engine === 'm5') {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', UI_LEGACY_ENTRY_HINT);
    }
    if (!isRouterEngine(scope.engine)) {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', `不支持的引擎：${String(scope.engine)}`);
    }
    return null;
  }

  async function routeScoped<T>(
    scope: SessionScope | null,
    run: (adapter: UiEngineAdapterPort, resolvedScope: SessionScope) => Promise<PortResult<T>>,
  ): Promise<PortResult<T>> {
    const invalid = validateScopeEngine(scope);
    if (invalid !== null) return invalid;
    const resolved = scope as SessionScope;
    const current = activeForScope(resolved);
    if (current === null) return staleFailure<T>();
    return guarded(current.adapter, current.generation, () => run(current.adapter, resolved));
  }

  return {
    activeEngine(): RouterEngine | null {
      return active?.engine ?? null;
    },

    capabilities(): readonly CapabilityLabel[] {
      return active === null ? [] : active.adapter.capabilities();
    },

    lockState(scope: SessionScope): LockState {
      const current = activeForScope(scope);
      return current === null ? 'unsupported' : current.adapter.lockState(scope);
    },

    async createWorld(input: CreateWorldInput): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      const engine: unknown = isRecord(input) ? input.engine : undefined;
      if (engine === 'm5') {
        return portFailure('UNSUPPORTED_ENGINE', 'unchanged', UI_LEGACY_ENTRY_HINT);
      }
      if (!isRouterEngine(engine)) {
        return portFailure('UNSUPPORTED_ENGINE', 'unchanged', '创建世界需要 M6 或 M9 引擎。');
      }
      let opened: { adapter: UiEngineAdapterPort; generation: number };
      try {
        opened = await openEngine(engine, true);
      } catch (error) {
        const message = `加载 ${engine} 适配器失败：${error instanceof Error ? error.message : String(error)}`;
        return portFailure('LOAD_FAILED', 'unchanged', message, '未写入任何数据；请重试。');
      }
      return guarded(opened.adapter, opened.generation, () => opened.adapter.createWorld(input));
    },

    async loadWorld(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
      const invalid = validateScopeEngine(scope);
      if (invalid !== null) return invalid;
      const resolved = scope as SessionScope;
      let opened: { adapter: UiEngineAdapterPort; generation: number };
      try {
        opened = await openEngine(resolved.engine as RouterEngine, true);
      } catch (error) {
        const message = `加载 ${String(resolved.engine)} 适配器失败：${error instanceof Error ? error.message : String(error)}`;
        return portFailure('LOAD_FAILED', 'unchanged', message, '未写入任何数据；请重试。');
      }
      return guarded(opened.adapter, opened.generation, () => opened.adapter.loadWorld(resolved));
    },

    advance(
      scope: SessionScope,
      months: number,
      onProgress?: (progress: AdvanceProgress) => void,
    ): Promise<PortResult<AdvanceOutcome>> {
      return routeScoped(scope, (adapter, resolved) => {
        const current = activeForScope(resolved);
        const seenGeneration = current?.generation ?? generation;
        const wrapped = onProgress === undefined
          ? undefined
          : (progress: AdvanceProgress): void => {
            if (generation === seenGeneration && active?.adapter === adapter) onProgress(progress);
          };
        return adapter.advance(resolved, months, wrapped);
      });
    },

    cancelAdvance(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
      return routeScoped(scope, (adapter, resolved) => adapter.cancelAdvance(resolved));
    },

    saveWorld(scope: SessionScope, label: string): Promise<PortResult<{ savedAt: number }>> {
      return routeScoped(scope, (adapter, resolved) => adapter.saveWorld(resolved, label));
    },

    exportWorld(scope: SessionScope, label: string): Promise<PortResult<{ fileName: string; json: string }>> {
      return routeScoped(scope, (adapter, resolved) => adapter.exportWorld(resolved, label));
    },

    async preflightImport(jsonText: string): Promise<PortResult<ImportPreview>> {
      const parsed = parseUiSaveEnvelope(jsonText);
      if (!parsed.ok) {
        return portFailure(
          parsed.code,
          'unchanged',
          parsed.message,
          parsed.code === 'UNSUPPORTED_ENGINE' ? UI_LEGACY_ENTRY_HINT : '未写入任何数据。',
        );
      }
      const validation = await validateNativePayload(parsed.envelope.engine, parsed.payloadBytes);
      if (!validation.ok) {
        return portFailure(
          validation.code,
          'unchanged',
          `导入预检失败：${validation.message}`,
          '文件未通过原生校验；未写入任何数据。',
        );
      }
      return {
        ok: true,
        value: {
          engine: parsed.envelope.engine,
          label: parsed.envelope.label,
          sourceBranchLabel: parsed.envelope.sourceBranchLabel,
          bytes: parsed.payloadBytes.byteLength,
        },
      };
    },

    async importWorld(jsonText: string): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      const parsed = parseUiSaveEnvelope(jsonText);
      if (!parsed.ok) {
        return portFailure(
          parsed.code,
          'unchanged',
          parsed.message,
          parsed.code === 'UNSUPPORTED_ENGINE' ? UI_LEGACY_ENTRY_HINT : '未写入任何数据，也未替换当前会话。',
        );
      }
      const engine = parsed.envelope.engine;
      let opened: { adapter: UiEngineAdapterPort; generation: number };
      try {
        opened = await openEngine(engine, true);
      } catch (error) {
        const message = `加载 ${engine} 适配器失败：${error instanceof Error ? error.message : String(error)}`;
        return portFailure('LOAD_FAILED', 'unchanged', message, '未写入任何数据；请重试。');
      }
      return guarded(opened.adapter, opened.generation, () => opened.adapter.importWorld(jsonText));
    },

    readPeople(scope: SessionScope, query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>> {
      return routeScoped(scope, (adapter, resolved) => adapter.readPeople(resolved, query));
    },

    readPerson(
      scope: SessionScope,
      characterId: string,
      options: PersonDetailOptions,
    ): Promise<PortResult<PersonDetailDto | null>> {
      return routeScoped(scope, (adapter, resolved) => adapter.readPerson(resolved, characterId, options));
    },

    readChronicle(scope: SessionScope, query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>> {
      return routeScoped(scope, (adapter, resolved) => adapter.readChronicle(resolved, query));
    },

    execute(scope: SessionScope, intent: UiIntent): Promise<PortResult<IntentOutcome>> {
      return routeScoped(scope, (adapter, resolved) => adapter.execute(resolved, intent));
    },

    preflight(scope: SessionScope, intent: UiIntent): Promise<PortResult<PreflightResult>> {
      return routeScoped(scope, (adapter, resolved) => adapter.preflight(resolved, intent));
    },

    async readDomain<K extends DomainKind>(
      scope: SessionScope | null,
      query: DomainQuery<K>,
    ): Promise<PortResult<DomainDto<K>>> {
      if (scope !== null) {
        return routeScoped(scope, (adapter, resolved) => adapter.readDomain<K>(resolved, query));
      }
      return sessionFreeRead('领域读取适配器', (adapter) => adapter.readDomain<K>(null, query));
    },

    async manage(scope: SessionScope | null, op: ManageOp): Promise<PortResult<ManageOutcome>> {
      if (scope !== null) {
        return routeScoped(scope, (adapter, resolved) => adapter.manage(resolved, op));
      }
      return sessionFreeRead('管理适配器', (adapter) => adapter.manage(null, op));
    },

    listCatalog(): Promise<PortResult<readonly UiCatalogEntryV1[]>> {
      return catalogAdapter.list();
    },

    registerCatalogEntry(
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

    removeCatalogEntry(key: string): Promise<PortResult<void>> {
      return catalogAdapter.removeEntry(key);
    },

    async dispose(): Promise<void> {
      generation += 1;
      const session = active;
      active = null;
      if (session !== null) {
        try {
          await session.adapter.dispose();
        } catch {
          // Releasing locks must not throw out of dispose.
        }
      }
    },
  };
}
