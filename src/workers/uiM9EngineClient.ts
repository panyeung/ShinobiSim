/**
 * M10 typed UI transport for the read-only sidecar worker (design §4.1, D53).
 *
 * Mirrors the frozen `m9EngineClient` behaviour for native M9 operations and
 * adds the `ui.read.v1` read channel:
 * - requestId + scope + revision are echoed and verified;
 * - concurrent identical reads are deduplicated by scope+epoch+revision+kind+payload;
 * - responses from an older session epoch or with a lower revision are suppressed
 *   as explicit `STALE` results and never land in the caller;
 * - worker crashes, timeouts and disposal settle pending calls with
 *   `dataStatus: 'unknown'` (never a silent success).
 */
import type { M9CommandResult } from '../simulation/core/m9Engine';
import type { M9WorldState } from '../simulation/core/m9Types';
import type { M9SaveOutcome } from '../persistence/m9Store';
import {
  errorMessage,
  m9WorkerProgressMessageSchema,
  m9WorkerRequestSchema,
  m9WorkerResponseSchema,
  type M9AdvanceCommand,
  type M9AdvanceProgress,
  type M9AdvanceResult,
  type M9CreateWorldResult,
  type M9ExportResult,
  type M9NonAdvanceCommand,
  type M9WorkerOperation,
  type M9WorkerRequest,
} from './m9Protocol';
import {
  parseUiReadResponse,
  UI_READ_PROTOCOL,
  uiReadRequestSchema,
  type UiReadKind,
  type UiReadRequest,
  type UiReadScope,
} from './uiReadProtocol';

export const UI_M9_CLIENT_DEFAULT_TIMEOUT_MS = 120_000;

export type UiM9DataStatus = 'unknown' | 'unchanged';

export type UiM9FailureCode =
  | 'INVALID_REQUEST'
  | 'NO_WORLD'
  | 'STALE'
  | 'NOT_FOUND'
  | 'ENGINE_ERROR'
  | 'WORKER_FAILED'
  | 'TIMEOUT'
  | 'CLIENT_CLOSED'
  | 'PROTOCOL_ERROR';

export type UiM9Result<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly dataStatus: UiM9DataStatus;
    };

export interface UiM9ReadContext {
  readonly epoch: number;
  readonly revision: number;
}

export interface UiM9ReadValue {
  readonly requestId: string;
  readonly kind: UiReadKind;
  readonly scope: UiReadScope;
  readonly revision: number;
  readonly value: unknown;
}

/** Worker-like surface used by the transport (tests supply a fake). */
export interface UiM9WorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void;
  removeEventListener(type: 'message' | 'error', listener: (event: never) => void): void;
  terminate(): void;
}

export interface UiM9EngineClientOptions {
  readonly timeoutMs?: number;
  readonly requestIdPrefix?: string;
}

export interface UiM9ClientPort {
  create(seed: string, commandId?: string): Promise<UiM9Result<M9CreateWorldResult>>;
  load(worldId: string, branchId: string): Promise<UiM9Result<M9WorldState>>;
  save(): Promise<UiM9Result<M9SaveOutcome>>;
  advance(
    command: M9AdvanceCommand,
    onProgress?: (progress: M9AdvanceProgress) => void,
  ): Promise<UiM9Result<M9AdvanceResult>>;
  cancel(commandId: string): Promise<UiM9Result<boolean>>;
  command(command: M9NonAdvanceCommand): Promise<UiM9Result<M9CommandResult>>;
  exportPortable(worldId: string, branchId: string): Promise<UiM9Result<M9ExportResult>>;
  importPortable(base64: string): Promise<UiM9Result<M9WorldState>>;
  read(
    kind: UiReadKind,
    scope: UiReadScope,
    payload: unknown,
    context: UiM9ReadContext,
  ): Promise<UiM9Result<UiM9ReadValue>>;
  dispose(): void;
}

interface PendingBase {
  readonly requestId: string;
  readonly timer: ReturnType<typeof setTimeout> | null;
  settle: (result: UiM9Result<unknown>) => void;
}

interface PendingM9 extends PendingBase {
  readonly channel: 'm9';
  readonly onProgress?: (progress: M9AdvanceProgress) => void;
}

interface PendingRead extends PendingBase {
  readonly channel: 'read';
  readonly readKind: UiReadKind;
  readonly scope: UiReadScope;
  readonly epoch: number;
  readonly expectedRevision: number;
  readonly dedupeKey: string;
}

type PendingEntry = PendingM9 | PendingRead;

const UNKNOWN_CODES: ReadonlySet<string> = new Set([
  'WORKER_FAILED',
  'TIMEOUT',
  'CLIENT_CLOSED',
  'PROTOCOL_ERROR',
]);

function dataStatusForCode(code: string): UiM9DataStatus {
  return UNKNOWN_CODES.has(code) ? 'unknown' : 'unchanged';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failure<T>(code: string, message: string, dataStatus: UiM9DataStatus): UiM9Result<T> {
  return { ok: false, code, message, dataStatus };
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

export class UiM9EngineClient implements UiM9ClientPort {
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
    private readonly worker: UiM9WorkerLike,
    options: UiM9EngineClientOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? UI_M9_CLIENT_DEFAULT_TIMEOUT_MS;
    this.requestIdPrefix = options.requestIdPrefix ?? 'ui-m9';
    worker.addEventListener('message', this.onMessage as (event: never) => void);
    worker.addEventListener('error', this.onError as (event: never) => void);
  }

  create(seed: string, commandId?: string): Promise<UiM9Result<M9CreateWorldResult>> {
    return this.callM9<M9CreateWorldResult>({
      type: 'create',
      seed,
      ...(commandId === undefined ? {} : { commandId }),
    });
  }

  load(worldId: string, branchId: string): Promise<UiM9Result<M9WorldState>> {
    return this.callM9<M9WorldState>({ type: 'load', worldId, branchId });
  }

  save(): Promise<UiM9Result<M9SaveOutcome>> {
    return this.callM9<M9SaveOutcome>({ type: 'save' });
  }

  advance(
    command: M9AdvanceCommand,
    onProgress?: (progress: M9AdvanceProgress) => void,
  ): Promise<UiM9Result<M9AdvanceResult>> {
    return this.callM9<M9AdvanceResult>({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<UiM9Result<boolean>> {
    return this.callM9<boolean>({ type: 'cancel', commandId });
  }

  command(command: M9NonAdvanceCommand): Promise<UiM9Result<M9CommandResult>> {
    return this.callM9<M9CommandResult>({ type: 'command', command });
  }

  exportPortable(worldId: string, branchId: string): Promise<UiM9Result<M9ExportResult>> {
    return this.callM9<M9ExportResult>({ type: 'export', worldId, branchId });
  }

  importPortable(base64: string): Promise<UiM9Result<M9WorldState>> {
    return this.callM9<M9WorldState>({ type: 'importPortable', base64 });
  }

  read(
    kind: UiReadKind,
    scope: UiReadScope,
    payload: unknown,
    context: UiM9ReadContext,
  ): Promise<UiM9Result<UiM9ReadValue>> {
    const requestId = this.nextId();
    const request: UiReadRequest = {
      protocol: UI_READ_PROTOCOL,
      requestId,
      scope: { engine: scope.engine, worldId: scope.worldId, branchId: scope.branchId },
      kind,
      ...(kind === 'dashboard' ? {} : { payload }),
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
      stablePayloadKey(kind === 'dashboard' ? undefined : payload),
    ].join('|');
    const inFlight = this.inFlightReads.get(dedupeKey);
    if (inFlight !== undefined) {
      const existing = this.pending.get(inFlight);
      if (existing !== undefined) {
        return new Promise<UiM9Result<UiM9ReadValue>>((resolve) => {
          const original = existing.settle;
          // Chain both waiters onto the same in-flight request without a second postMessage.
          existing.settle = (result) => {
            original(result);
            resolve(result as UiM9Result<UiM9ReadValue>);
          };
        });
      }
    }
    return new Promise<UiM9Result<UiM9ReadValue>>((resolve) => {
      const timer = this.timeoutMs > 0
        ? setTimeout(() => {
            this.timedOut = true;
            this.settleEntry(requestId, failure('TIMEOUT', 'UI 工作线程响应超时，数据状态无法确认。', 'unknown'));
          }, this.timeoutMs)
        : null;
      const entry: PendingRead = {
        channel: 'read',
        requestId,
        readKind: kind,
        scope: parsedRequest.data.scope,
        epoch: context.epoch,
        expectedRevision: context.revision,
        dedupeKey,
        timer,
        settle: (result) => resolve(result as UiM9Result<UiM9ReadValue>),
      };
      this.pending.set(requestId, entry);
      this.inFlightReads.set(dedupeKey, requestId);
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.settleEntry(requestId, failure('WORKER_FAILED', errorMessage(error), 'unknown'));
      }
    });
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

  private callM9<T>(
    operation: M9WorkerOperation,
    onProgress?: (progress: M9AdvanceProgress) => void,
  ): Promise<UiM9Result<T>> {
    if (this.disposed) {
      return Promise.resolve(failure('CLIENT_CLOSED', 'UI worker client is closed', 'unknown'));
    }
    if (this.workerFailed || this.timedOut) {
      return Promise.resolve(failure('WORKER_FAILED', 'UI worker is no longer available', 'unknown'));
    }
    const requestId = this.nextId();
    const request: M9WorkerRequest = { requestId, operation };
    const parsed = m9WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return Promise.resolve(failure(
        'PROTOCOL_ERROR',
        `UI worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
        'unchanged',
      ));
    }
    return new Promise<UiM9Result<T>>((resolve) => {
      const timer = this.timeoutMs > 0
        ? setTimeout(() => {
            this.timedOut = true;
            this.settleEntry(requestId, failure('TIMEOUT', 'UI 工作线程响应超时，数据状态无法确认。', 'unknown'));
          }, this.timeoutMs)
        : null;
      const entry: PendingM9 = {
        channel: 'm9',
        requestId,
        timer,
        ...(onProgress === undefined ? {} : { onProgress }),
        settle: (result) => resolve(result as UiM9Result<T>),
      };
      this.pending.set(requestId, entry);
      try {
        this.worker.postMessage(parsed.data);
      } catch (error) {
        this.settleEntry(requestId, failure('WORKER_FAILED', errorMessage(error), 'unknown'));
      }
    });
  }

  private settleEntry(requestId: string, result: UiM9Result<unknown>): void {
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
    const progress = m9WorkerProgressMessageSchema.safeParse(data);
    if (progress.success) {
      const entry = this.pending.get(progress.data.requestId);
      if (entry?.channel === 'm9') entry.onProgress?.(progress.data.progress);
      return;
    }
    const response = m9WorkerResponseSchema.safeParse(data);
    if (!response.success) return;
    const entry = this.pending.get(response.data.requestId);
    if (entry === undefined || entry.channel !== 'm9') return;
    if (response.data.ok) {
      this.settleEntry(response.data.requestId, { ok: true, value: response.data.value });
      return;
    }
    const code = response.data.error.code;
    this.settleEntry(
      response.data.requestId,
      failure(code, response.data.error.message, dataStatusForCode(code)),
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
      } satisfies UiM9ReadValue,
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

export function createUiM9EngineClient(
  worker: UiM9WorkerLike = new Worker(
    new URL('./uiM9EngineWorker.ts', import.meta.url),
    { type: 'module' },
  ) as unknown as UiM9WorkerLike,
  options: UiM9EngineClientOptions = {},
): UiM9EngineClient {
  return new UiM9EngineClient(worker, options);
}
