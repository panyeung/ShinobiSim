/**
 * M10 read-only sidecar service (design §4.1, D53).
 *
 * Composes the existing `M9EngineService` (no second live world, no second
 * monthly engine). Native M9 worker operations pass straight through to
 * `handle()`. `ui.read.v1` messages read the authoritative presentation source
 * through the C1 `readPresentationSource()` getter and build pure DTOs with
 * `uiReadQueries`. Scope mismatches and stale sources are rejected explicitly
 * (never partially stitched data).
 */
import {
  M9EngineService,
  M9ServiceError,
  type M9PresentationSourceLoaded,
  type M9PreflightResult,
} from './m9EngineService';
import type {
  M9ProgressListener,
  M9WorkerOperation,
  M9WorkerValue,
} from './m9Protocol';
import type { M9SaveStore } from '../persistence/m9Store';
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

export interface UiM9EngineServiceOptions {
  readonly service?: M9EngineService;
  readonly store?: M9SaveStore;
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

function projectValue(
  loaded: M9PresentationSourceLoaded,
  request: {
    readonly kind: Exclude<UiReadValueKind, 'preflight'>;
    readonly payload?: unknown;
  },
): unknown {
  if (request.kind === 'dashboard') return projectDashboard(loaded);
  if (request.kind === 'world') return projectWorld(loaded);
  const payload = isRecord(request.payload) ? request.payload : {};
  if (request.kind === 'people') {
    return projectPeople(loaded, {
      page: payload.page as number,
      pageSize: payload.pageSize as number,
      ...(payload.search === undefined ? {} : { search: payload.search as string }),
      ...(payload.aliveOnly === undefined ? {} : { aliveOnly: payload.aliveOnly as boolean }),
    });
  }
  if (request.kind === 'person') {
    return projectPerson(loaded, payload.characterId as string, {
      developer: payload.developer as boolean,
    });
  }
  return projectChronicle(loaded, {
    page: payload.page as number,
    pageSize: payload.pageSize as number,
    ...(payload.monthFrom === undefined ? {} : { monthFrom: payload.monthFrom as number }),
    ...(payload.monthTo === undefined ? {} : { monthTo: payload.monthTo as number }),
    ...(payload.characterId === undefined ? {} : { characterId: payload.characterId as string }),
    ...(payload.type === undefined ? {} : { type: payload.type as string }),
  });
}

export class UiM9EngineService {
  private readonly service: M9EngineService;

  constructor(options: UiM9EngineServiceOptions = {}) {
    this.service = options.service ?? new M9EngineService({
      ...(options.store === undefined ? {} : { store: options.store }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  /** Native M9 worker operations are passed through unchanged. */
  handle(operation: M9WorkerOperation, onProgress?: M9ProgressListener): Promise<M9WorkerValue> {
    return this.service.handle(operation, onProgress);
  }

  /** Read-only getter passthrough (one live world owned by the composed service). */
  readPresentationSource() {
    return this.service.readPresentationSource();
  }

  /** Side-effect-free preflight passthrough (D61 verdict: code + caution + odds). */
  preflight(input: unknown): Promise<M9PreflightResult> {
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
    let source: Awaited<ReturnType<M9EngineService['readPresentationSource']>>;
    try {
      source = await this.service.readPresentationSource();
    } catch (error) {
      return errorResponse(
        request.requestId,
        'ENGINE_ERROR',
        error instanceof Error ? error.message : String(error),
      );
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
      value = projectValue(source, request);
    } catch (error) {
      if (error instanceof UiReadQueryError) {
        return errorResponse(request.requestId, 'INVALID_REQUEST', error.message);
      }
      return errorResponse(
        request.requestId,
        'ENGINE_ERROR',
        error instanceof Error ? error.message : String(error),
      );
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
        engine: 'm9',
        worldId: source.scope.worldId,
        branchId: source.scope.branchId,
      },
      revision: source.revision,
      value,
    };
  }

  private async handlePreflight(request: Extract<UiReadRequest, { readonly kind: 'preflight' }>): Promise<UiReadResponse> {
    let outcome: M9PreflightResult;
    try {
      outcome = await this.service.preflight(request.payload.command);
    } catch (error) {
      if (error instanceof M9ServiceError && error.code === 'NO_WORLD') {
        return errorResponse(request.requestId, 'NO_WORLD', '尚未打开世界，无法预检。');
      }
      if (error instanceof M9ServiceError && error.code === 'STALE_HEAD') {
        return errorResponse(request.requestId, 'STALE', '世界在预检前已变化，请重试。');
      }
      return errorResponse(
        request.requestId,
        'ENGINE_ERROR',
        error instanceof Error ? error.message : String(error),
      );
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
        engine: 'm9',
        worldId: outcome.scope.worldId,
        branchId: outcome.scope.branchId,
      },
      revision: outcome.revision,
      value,
    };
  }
}
