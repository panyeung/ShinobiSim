/**
 * M11 M6 UI sidecar service (design §5.4, D58).
 *
 * Composes the existing `M6EngineService` (one live world, no second engine).
 * Native M6 worker operations pass straight through to `handle()`. The
 * `ui.read.v1` channel reads the authoritative presentation source through
 * `readPresentationSource()`, builds pure DTOs with `uiReadQueries`, and runs
 * side-effect-free `preflight` calls. Scope mismatches and stale sources are
 * rejected explicitly (never partially stitched data).
 */
import {
  M6EngineService,
  M6ServiceError,
  type M6PresentationSourceLoaded,
  type M6PresentationSourceResult,
  type M6PreflightResult,
} from './m6EngineService';
import type { M6ProgressListener, M6WorkerOperation, M6WorkerValue } from './m6Protocol';
import type { ContentRegistry } from '../simulation/core/registry';
import type { M6SaveStore } from '../persistence/m6Store';
import {
  parseUiReadRequest,
  UI_READ_PROTOCOL,
  type UiReadErrorCode,
  type UiReadRequest,
  type UiReadResponse,
} from './uiReadProtocol';
import {
  projectChronicle,
  projectDashboard,
  projectPeople,
  projectPerson,
  projectWorld,
  UiReadQueryError,
  validateUiReadValue,
  type UiReadPreflightDto,
  type UiReadValueKind,
} from './uiReadQueries';

export interface UiM6EngineServiceOptions {
  readonly service?: M6EngineService;
  readonly store?: M6SaveStore;
  readonly registry?: ContentRegistry;
  readonly now?: () => number;
}

const MAX_ERROR_MESSAGE_LENGTH = 4000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeRequestId(input: unknown): string {
  if (isRecord(input) && typeof input.requestId === 'string'
    && input.requestId.length >= 1 && input.requestId.length <= 128) {
    return input.requestId;
  }
  return 'invalid';
}

function safeMessage(message: string): string {
  const trimmed = message.trim();
  if (trimmed.length === 0) return 'ui.read.v1 请求失败';
  return trimmed.length > MAX_ERROR_MESSAGE_LENGTH ? trimmed.slice(0, MAX_ERROR_MESSAGE_LENGTH) : trimmed;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorResponse(requestId: string, code: UiReadErrorCode, message: string): UiReadResponse {
  return {
    protocol: UI_READ_PROTOCOL,
    requestId,
    ok: false,
    error: { code, message: safeMessage(message) },
  };
}

function sameScope(
  requested: { readonly engine: string; readonly worldId: string; readonly branchId: string },
  current: { readonly engine: string; readonly worldId: string; readonly branchId: string },
): boolean {
  return requested.engine === current.engine
    && requested.worldId === current.worldId
    && requested.branchId === current.branchId;
}

type DataReadKind = Exclude<UiReadValueKind, 'preflight'>;

function projectValue(
  loaded: M6PresentationSourceLoaded,
  request: {
    readonly kind: DataReadKind;
    readonly payload?: unknown;
  },
): unknown {
  const source = {
    scope: loaded.scope,
    revision: loaded.revision,
    state: loaded.state,
    history: loaded.history,
  };
  if (request.kind === 'dashboard') return projectDashboard(source);
  if (request.kind === 'world') return projectWorld(source);
  const payload = isRecord(request.payload) ? request.payload : {};
  if (request.kind === 'people') {
    return projectPeople(source, {
      page: payload.page as number,
      pageSize: payload.pageSize as number,
      ...(payload.search === undefined ? {} : { search: payload.search as string }),
      ...(payload.aliveOnly === undefined ? {} : { aliveOnly: payload.aliveOnly as boolean }),
    });
  }
  if (request.kind === 'person') {
    return projectPerson(source, payload.characterId as string, {
      developer: payload.developer as boolean,
    });
  }
  return projectChronicle(source, {
    page: payload.page as number,
    pageSize: payload.pageSize as number,
    ...(payload.monthFrom === undefined ? {} : { monthFrom: payload.monthFrom as number }),
    ...(payload.monthTo === undefined ? {} : { monthTo: payload.monthTo as number }),
    ...(payload.characterId === undefined ? {} : { characterId: payload.characterId as string }),
    ...(payload.type === undefined ? {} : { type: payload.type as string }),
  });
}

export class UiM6EngineService {
  private readonly service: M6EngineService;

  constructor(options: UiM6EngineServiceOptions = {}) {
    this.service = options.service ?? new M6EngineService({
      ...(options.store === undefined ? {} : { store: options.store }),
      ...(options.registry === undefined ? {} : { registry: options.registry }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  /** Native M6 worker operations are passed through unchanged. */
  handle(operation: M6WorkerOperation, onProgress?: M6ProgressListener): Promise<M6WorkerValue> {
    return this.service.handle(operation, onProgress);
  }

  /** Read-only getter passthrough (one live world owned by the composed service). */
  readPresentationSource(): Promise<M6PresentationSourceResult> {
    return this.service.readPresentationSource();
  }

  /** Side-effect-free preflight passthrough (acceptance or rejection code only). */
  preflight(input: unknown): Promise<M6PreflightResult> {
    return this.service.preflight(input);
  }

  /** Handles one `ui.read.v1` request; always resolves to a schema-valid response. */
  async handleUiRead(input: unknown): Promise<UiReadResponse> {
    const parsed = parseUiReadRequest(input);
    if (!parsed.ok) {
      return errorResponse(safeRequestId(input), 'INVALID_REQUEST', parsed.error.message);
    }
    const request = parsed.value;
    if (request.kind === 'preflight') return this.handlePreflight(request);
    let source: M6PresentationSourceResult;
    try {
      source = await this.service.readPresentationSource();
    } catch (error) {
      return errorResponse(request.requestId, 'ENGINE_ERROR', describeError(error));
    }
    if (source.status === 'no-world') {
      return errorResponse(request.requestId, 'NO_WORLD', '尚未打开世界，无法读取。');
    }
    if (source.status === 'stale') {
      return errorResponse(request.requestId, 'STALE', '世界作用域已变化，读取已过期，请重新读取。');
    }
    if (!sameScope(request.scope, source.scope)) {
      return errorResponse(request.requestId, 'STALE', '读取请求的作用域与当前世界不一致，已拒绝。');
    }
    let value: unknown;
    try {
      value = projectValue(source, { kind: request.kind, ...('payload' in request ? { payload: request.payload } : {}) });
    } catch (error) {
      if (error instanceof UiReadQueryError) {
        return errorResponse(request.requestId, 'INVALID_REQUEST', error.message);
      }
      return errorResponse(request.requestId, 'ENGINE_ERROR', describeError(error));
    }
    const validation = validateUiReadValue(request.kind, value);
    if (!validation.ok) {
      return errorResponse(request.requestId, 'ENGINE_ERROR', `读取投影无效：${validation.message}`);
    }
    return {
      protocol: UI_READ_PROTOCOL,
      requestId: request.requestId,
      ok: true,
      kind: request.kind,
      scope: {
        engine: 'm6',
        worldId: source.scope.worldId,
        branchId: source.scope.branchId,
      },
      revision: source.revision,
      value,
    };
  }

  private async handlePreflight(request: Extract<UiReadRequest, { readonly kind: 'preflight' }>): Promise<UiReadResponse> {
    let outcome: M6PreflightResult;
    try {
      outcome = await this.service.preflight(request.payload.command);
    } catch (error) {
      if (error instanceof M6ServiceError && error.code === 'NO_WORLD') {
        return errorResponse(request.requestId, 'NO_WORLD', '尚未打开世界，无法预检。');
      }
      if (error instanceof M6ServiceError && error.code === 'STALE_HEAD') {
        return errorResponse(request.requestId, 'STALE', '世界在预检前已变化，请重试。');
      }
      return errorResponse(request.requestId, 'ENGINE_ERROR', describeError(error));
    }
    if (!sameScope(request.scope, outcome.scope)) {
      return errorResponse(request.requestId, 'STALE', '预检请求的作用域与当前世界不一致，已拒绝。');
    }
    const value: UiReadPreflightDto = {
      revision: outcome.revision,
      status: outcome.status,
      code: outcome.code,
      caution: outcome.caution,
      odds: outcome.odds,
    };
    const validation = validateUiReadValue('preflight', value);
    if (!validation.ok) {
      return errorResponse(request.requestId, 'ENGINE_ERROR', `预检结果无效：${validation.message}`);
    }
    return {
      protocol: UI_READ_PROTOCOL,
      requestId: request.requestId,
      ok: true,
      kind: 'preflight',
      scope: {
        engine: 'm6',
        worldId: outcome.scope.worldId,
        branchId: outcome.scope.branchId,
      },
      revision: outcome.revision,
      value,
    };
  }
}
