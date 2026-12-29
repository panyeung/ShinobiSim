/**
 * Shared UI worker transport (M10 design §4.1, M11 design §5.4 / G1).
 *
 * Both engine clients (`uiM9EngineClient`, `uiM6EngineClient`) speak the same
 * request/response shape: `{ requestId, operation }` native worker messages
 * plus typed progress messages, and the `ui.read.v1` sidecar channel. This
 * module owns the shared mechanics:
 * - request ids, pending request bookkeeping and disposal;
 * - G1 / A10 inactivity timeout: every progress message for a pending request
 *   restarts its timer (default 120s), so a long advance that keeps reporting
 *   progress never times out while a silent worker still resolves `unknown`;
 * - worker crashes and the error channel resolve every pending call as
 *   `dataStatus: 'unknown'`;
 * - `ui.read.v1` request validation, scope+epoch+revision stale suppression
 *   and concurrent-read deduplication.
 *
 * The per-engine native protocol (M9 vs M6) is injected as a small adapter;
 * this module never imports either frozen protocol module's tables into the
 * other engine's client.
 */
import {
  parseUiReadResponse,
  UI_READ_PROTOCOL,
  uiReadRequestSchema,
  type UiReadKind,
  type UiReadRequest,
  type UiReadScope,
} from './uiReadProtocol';
import type { UiReadPreflightDto } from './uiReadQueries';

export const UI_ENGINE_DEFAULT_TIMEOUT_MS = 120_000;

export type UiEngineDataStatus = 'unknown' | 'unchanged';

export type UiEngineFailureCode =
  | 'INVALID_REQUEST'
  | 'NO_WORLD'
  | 'STALE'
  | 'NOT_FOUND'
  | 'ENGINE_ERROR'
  | 'WORKER_FAILED'
  | 'TIMEOUT'
  | 'CLIENT_CLOSED'
  | 'PROTOCOL_ERROR';

export type UiEngineResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly dataStatus: UiEngineDataStatus;
    };

export interface UiEngineReadContext {
  readonly epoch: number;
  readonly revision: number;
}

export interface UiEngineReadValue {
  readonly requestId: string;
  readonly kind: UiReadKind;
  readonly scope: UiReadScope;
  readonly revision: number;
  readonly value: unknown;
}

/**
 * D61: `ui.read.v1` preflight value is defined once in `uiReadQueries.ts`
 * (`UiReadPreflightDto`); this alias keeps the transport-facing name without
 * duplicating the shape.
 */
export type UiEnginePreflightValue = UiReadPreflightDto;

/** Worker-like surface used by the transport (tests supply a fake). */
export interface UiEngineWorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void;
  removeEventListener(type: 'message' | 'error', listener: (event: never) => void): void;
  terminate(): void;
}

export interface UiEngineTransportOptions {
  readonly timeoutMs?: number;
  readonly requestIdPrefix?: string;
}

export type UiEngineNativeRequestBuild =
  | { readonly ok: true; readonly message: unknown }
  | { readonly ok: false; readonly message: string };

export type UiEngineNativeResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: unknown }
  | {
      readonly requestId: string;
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    };

/** Per-engine adapter over a frozen native worker protocol. */
export interface UiEngineNativeProtocol {
  buildRequest(requestId: string, operation: unknown): UiEngineNativeRequestBuild;
  parseProgress(data: unknown): { readonly requestId: string; readonly progress: unknown } | null;
  parseResponse(data: unknown): UiEngineNativeResponse | null;
}

interface PendingBase {
  readonly requestId: string;
  timer: ReturnType<typeof setTimeout> | null;
  settle: (result: UiEngineResult<unknown>) => void;
}

interface PendingNative extends PendingBase {
  readonly channel: 'native';
  readonly onProgress?: (progress: unknown) => void;
}

interface PendingRead extends PendingBase {
  readonly channel: 'read';
  readonly readKind: UiReadKind;
  readonly scope: UiReadScope;
  readonly epoch: number;
  readonly expectedRevision: number;
  readonly dedupeKey: string;
}

type PendingEntry = PendingNative | PendingRead;

const UNKNOWN_CODES: ReadonlySet<string> = new Set([
  'WORKER_FAILED',
  'TIMEOUT',
  'CLIENT_CLOSED',
  'PROTOCOL_ERROR',
]);

function dataStatusForCode(code: string): UiEngineDataStatus {
  return UNKNOWN_CODES.has(code) ? 'unknown' : 'unchanged';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failure<T>(code: string, message: string, dataStatus: UiEngineDataStatus): UiEngineResult<T> {
  return { ok: false, code, message, dataStatus };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stablePayloadKey(payload: unknown): string {
  if (payload === undefined) return '';
  if (Array.isArray(payload)) return `[${payload.map(stablePayloadKey).join(',')}]`;
  if (isRecord(payload)) {
    return `{${Object.keys(payload).sort().map((key) =>
      `${JSON.stringify(key)}:${stablePayloadKey(payload[key])}`).join(',')}}`;
  }
  return JSON.stringify(payload);
}

function sameScope(left: UiReadScope, right: UiReadScope): boolean {
  return left.engine === right.engine
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

/** Read kinds that never carry a payload in the `ui.read.v1` request. */
const PAYLOAD_FREE_READ_KINDS: ReadonlySet<UiReadKind> = new Set(['dashboard', 'world']);

export class UiEngineTransport {
  private nextRequestId = 0;
  private readonly pending = new Map<string, PendingEntry>();
  private readonly inFlightReads = new Map<string, string>();
  private latestEpoch = 0;
  private disposed = false;
  private workerFailed = false;
  private timedOut = false;
  private readonly timeoutMs: number;
  private readonly requestIdPrefix: string;

  constructor(
    private readonly worker: UiEngineWorkerLike,
    private readonly protocol: UiEngineNativeProtocol,
    options: UiEngineTransportOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? UI_ENGINE_DEFAULT_TIMEOUT_MS;
    this.requestIdPrefix = options.requestIdPrefix ?? 'ui-engine';
    worker.addEventListener('message', this.onMessage as (event: never) => void);
    worker.addEventListener('error', this.onError as (event: never) => void);
  }

  /** Sends one native operation and awaits its response (progress-aware). */
  callNative<T, TProgress = unknown>(
    operation: unknown,
    onProgress?: (progress: TProgress) => void,
  ): Promise<UiEngineResult<T>> {
    if (this.disposed) {
      return Promise.resolve(failure('CLIENT_CLOSED', 'UI worker client is closed', 'unknown'));
    }
    if (this.workerFailed || this.timedOut) {
      return Promise.resolve(failure('WORKER_FAILED', 'UI worker is no longer available', 'unknown'));
    }
    const requestId = this.nextId();
    const built = this.protocol.buildRequest(requestId, operation);
    if (!built.ok) {
      return Promise.resolve(failure('PROTOCOL_ERROR', built.message, 'unchanged'));
    }
    return new Promise<UiEngineResult<T>>((resolve) => {
      const entry: PendingNative = {
        channel: 'native',
        requestId,
        timer: null,
        ...(onProgress === undefined
          ? {}
          : { onProgress: (progress: unknown) => onProgress(progress as TProgress) }),
        settle: (result) => resolve(result as UiEngineResult<T>),
      };
      this.pending.set(requestId, entry);
      this.armTimer(entry);
      try {
        this.worker.postMessage(built.message);
      } catch (error) {
        this.settleEntry(requestId, failure('WORKER_FAILED', errorMessage(error), 'unknown'));
      }
    });
  }

  /** Sends one `ui.read.v1` request with stale/epoch/dedupe handling. */
  read(
    kind: UiReadKind,
    scope: UiReadScope,
    payload: unknown,
    context: UiEngineReadContext,
  ): Promise<UiEngineResult<UiEngineReadValue>> {
    const requestId = this.nextId();
    const request: UiReadRequest = {
      protocol: UI_READ_PROTOCOL,
      requestId,
      scope: { engine: scope.engine, worldId: scope.worldId, branchId: scope.branchId },
      kind,
      ...(PAYLOAD_FREE_READ_KINDS.has(kind) ? {} : { payload }),
    } as UiReadRequest;
    const parsedRequest = uiReadRequestSchema.safeParse(request);
    if (!parsedRequest.success) {
      return Promise.resolve(failure(
        'INVALID_REQUEST',
        `ui.read.v1 request is invalid: ${parsedRequest.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
        'unchanged',
      ));
    }
    if (this.disposed) {
      return Promise.resolve(failure('CLIENT_CLOSED', 'UI worker client is closed', 'unknown'));
    }
    if (this.workerFailed || this.timedOut) {
      return Promise.resolve(failure('WORKER_FAILED', 'UI worker is no longer available', 'unknown'));
    }
    if (context.epoch < this.latestEpoch) {
      return Promise.resolve(failure('STALE', '读取来自旧会话，已抑制。', 'unchanged'));
    }
    if (context.epoch > this.latestEpoch) {
      this.latestEpoch = context.epoch;
      for (const entry of [...this.pending.values()]) {
        if (entry.channel === 'read' && entry.epoch < this.latestEpoch) {
          this.settleEntry(entry.requestId, failure('STALE', '读取来自旧会话，已抑制。', 'unchanged'));
        }
      }
    }
    const dedupeKey = [
      scope.engine,
      scope.worldId,
      scope.branchId,
      context.epoch,
      context.revision,
      kind,
      stablePayloadKey(PAYLOAD_FREE_READ_KINDS.has(kind) ? undefined : payload),
    ].join('|');
    const inFlight = this.inFlightReads.get(dedupeKey);
    if (inFlight !== undefined) {
      const existing = this.pending.get(inFlight);
      if (existing !== undefined) {
        return new Promise<UiEngineResult<UiEngineReadValue>>((resolve) => {
          const original = existing.settle;
          // Chain both waiters onto the same in-flight request without a second postMessage.
          existing.settle = (result) => {
            original(result);
            resolve(result as UiEngineResult<UiEngineReadValue>);
          };
        });
      }
    }
    return new Promise<UiEngineResult<UiEngineReadValue>>((resolve) => {
      const entry: PendingRead = {
        channel: 'read',
        requestId,
        readKind: kind,
        scope: parsedRequest.data.scope,
        epoch: context.epoch,
        expectedRevision: context.revision,
        dedupeKey,
        timer: null,
        settle: (result) => resolve(result as UiEngineResult<UiEngineReadValue>),
      };
      this.pending.set(requestId, entry);
      this.inFlightReads.set(dedupeKey, requestId);
      this.armTimer(entry);
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.settleEntry(requestId, failure('WORKER_FAILED', errorMessage(error), 'unknown'));
      }
    });
  }

  /** Runs a side-effect-free preflight through the `ui.read.v1` channel. */
  async preflight(
    command: unknown,
    scope: UiReadScope,
    context: UiEngineReadContext,
  ): Promise<UiEngineResult<UiEnginePreflightValue>> {
    const result = await this.read('preflight', scope, { command }, context);
    if (!result.ok) return result;
    return { ok: true, value: result.value.value as UiEnginePreflightValue };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.removeEventListener('message', this.onMessage as (event: never) => void);
    this.worker.removeEventListener('error', this.onError as (event: never) => void);
    for (const requestId of [...this.pending.keys()]) {
      this.settleEntry(requestId, failure('CLIENT_CLOSED', 'UI worker client closed', 'unknown'));
    }
    try {
      this.worker.terminate();
    } catch {
      // Terminating an already dead worker is harmless.
    }
  }

  private nextId(): string {
    this.nextRequestId += 1;
    return `${this.requestIdPrefix}-${this.nextRequestId}`;
  }

  private armTimer(entry: PendingEntry): void {
    if (this.timeoutMs <= 0) return;
    entry.timer = setTimeout(() => {
      this.timedOut = true;
      this.settleEntry(entry.requestId, failure('TIMEOUT', 'UI 工作线程响应超时，数据状态无法确认。', 'unknown'));
    }, this.timeoutMs);
  }

  /** G1: activity on a pending request restarts its inactivity deadline. */
  private touch(entry: PendingEntry): void {
    if (this.timeoutMs <= 0) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    this.armTimer(entry);
  }

  private settleEntry(requestId: string, result: UiEngineResult<unknown>): void {
    const entry = this.pending.get(requestId);
    if (entry === undefined) return;
    this.pending.delete(requestId);
    if (entry.timer !== null) clearTimeout(entry.timer);
    if (entry.channel === 'read' && this.inFlightReads.get(entry.dedupeKey) === requestId) {
      this.inFlightReads.delete(entry.dedupeKey);
    }
    entry.settle(result);
  }

  private readonly onMessage = (event: { readonly data: unknown }): void => {
    if (this.disposed) return;
    const data = event.data;
    if (isRecord(data) && data.protocol === UI_READ_PROTOCOL) {
      this.handleReadResponse(data);
      return;
    }
    const progress = this.protocol.parseProgress(data);
    if (progress !== null) {
      const entry = this.pending.get(progress.requestId);
      if (entry !== undefined && entry.channel === 'native') {
        this.touch(entry);
        entry.onProgress?.(progress.progress);
      }
      return;
    }
    const response = this.protocol.parseResponse(data);
    if (response === null) return;
    const entry = this.pending.get(response.requestId);
    if (entry === undefined || entry.channel !== 'native') return;
    if (response.ok) {
      this.settleEntry(response.requestId, { ok: true, value: response.value });
      return;
    }
    this.settleEntry(
      response.requestId,
      failure(response.code, response.message, dataStatusForCode(response.code)),
    );
  };

  private handleReadResponse(raw: Record<string, unknown>): void {
    const requestId = typeof raw.requestId === 'string' ? raw.requestId : null;
    if (requestId === null) return;
    const entry = this.pending.get(requestId);
    if (entry === undefined || entry.channel !== 'read') return;
    const parsed = parseUiReadResponse(raw);
    if (!parsed.ok) {
      this.settleEntry(entry.requestId, failure('PROTOCOL_ERROR', parsed.error.message, 'unchanged'));
      return;
    }
    const response = parsed.value;
    if (response.requestId !== entry.requestId) {
      this.settleEntry(entry.requestId, failure('PROTOCOL_ERROR', 'ui.read.v1 响应 requestId 不匹配。', 'unchanged'));
      return;
    }
    if (!response.ok) {
      this.settleEntry(
        entry.requestId,
        failure(response.error.code, response.error.message, dataStatusForCode(response.error.code)),
      );
      return;
    }
    if (entry.epoch < this.latestEpoch) {
      this.settleEntry(entry.requestId, failure('STALE', '响应来自旧会话，已抑制。', 'unchanged'));
      return;
    }
    if (!sameScope(response.scope, entry.scope)) {
      this.settleEntry(entry.requestId, failure('STALE', '响应的世界作用域与请求不一致，已抑制。', 'unchanged'));
      return;
    }
    if (response.kind !== entry.readKind) {
      this.settleEntry(entry.requestId, failure('PROTOCOL_ERROR', 'ui.read.v1 响应 kind 不匹配。', 'unchanged'));
      return;
    }
    if (response.revision < entry.expectedRevision) {
      this.settleEntry(entry.requestId, failure('STALE', '响应版本落后于当前会话，已抑制。', 'unchanged'));
      return;
    }
    this.settleEntry(entry.requestId, {
      ok: true,
      value: {
        requestId: response.requestId,
        kind: response.kind,
        scope: response.scope,
        revision: response.revision,
        value: response.value,
      } satisfies UiEngineReadValue,
    });
  }

  private readonly onError = (event: { readonly message?: string }): void => {
    if (this.disposed) return;
    this.workerFailed = true;
    const message = typeof event.message === 'string' && event.message.length > 0
      ? event.message
      : 'UI worker failed';
    for (const requestId of [...this.pending.keys()]) {
      this.settleEntry(requestId, failure('WORKER_FAILED', message, 'unknown'));
    }
  };
}
