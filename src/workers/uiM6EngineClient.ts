/**
 * M11 typed UI transport for the M6 worker (`uiM6EngineWorker`). Mirrors the
 * frozen `UiM9EngineClient` shape over the shared `uiEngineTransport`:
 * - requestId + scope + revision are echoed and verified;
 * - concurrent identical reads are deduplicated;
 * - responses from an older session epoch or with a lower revision are
 *   suppressed as explicit `STALE` results and never land in the caller;
 * - worker crashes, inactivity timeouts and disposal settle pending calls with
 *   `dataStatus: 'unknown'` (never a silent success).
 */
import type { M6CommandResult } from '../simulation/core/m6Engine';
import type { M6WorldState } from '../simulation/core/m6Types';
import type { M6SaveOutcome, M6WorldListItem } from '../persistence/m6Store';
import {
  m6WorkerProgressMessageSchema,
  m6WorkerRequestSchema,
  m6WorkerResponseSchema,
  type M6AdvanceCommand,
  type M6AdvanceProgress,
  type M6AdvanceResult,
  type M6EngineQuery,
  type M6EngineQueryResult,
  type M6NonAdvanceCommand,
  type M6WorkerOperation,
  type M6WorkerRequest,
} from './m6Protocol';
import {
  UI_ENGINE_DEFAULT_TIMEOUT_MS,
  UiEngineTransport,
  type UiEngineDataStatus,
  type UiEngineFailureCode,
  type UiEngineNativeProtocol,
  type UiEngineReadContext,
  type UiEngineReadValue,
  type UiEngineResult,
  type UiEngineTransportOptions,
  type UiEngineWorkerLike,
} from './uiEngineTransport';
import type { UiReadKind, UiReadScope } from './uiReadProtocol';
import type { UiReadPreflightDto } from './uiReadQueries';

export const UI_M6_CLIENT_DEFAULT_TIMEOUT_MS = UI_ENGINE_DEFAULT_TIMEOUT_MS;

export type UiM6DataStatus = UiEngineDataStatus;
export type UiM6FailureCode = UiEngineFailureCode;
export type UiM6Result<T> = UiEngineResult<T>;
export type UiM6ReadContext = UiEngineReadContext;
export type UiM6ReadValue = UiEngineReadValue;
export type UiM6WorkerLike = UiEngineWorkerLike;
export type UiM6EngineClientOptions = UiEngineTransportOptions;

export interface UiM6ClientPort {
  create(seed: string, professionId?: string | null): Promise<UiM6Result<M6WorldState>>;
  load(worldId: string): Promise<UiM6Result<M6WorldState>>;
  listStored(): Promise<UiM6Result<readonly M6WorldListItem[]>>;
  migrateStored(sourceWorldId: string): Promise<UiM6Result<M6WorldState>>;
  save(): Promise<UiM6Result<M6SaveOutcome>>;
  command(command: M6NonAdvanceCommand): Promise<UiM6Result<M6CommandResult>>;
  advance(
    command: M6AdvanceCommand,
    onProgress?: (progress: M6AdvanceProgress) => void,
  ): Promise<UiM6Result<M6AdvanceResult>>;
  cancel(commandId: string): Promise<UiM6Result<boolean>>;
  query(query: M6EngineQuery): Promise<UiM6Result<M6EngineQueryResult>>;
  exportPortable(worldId: string): Promise<UiM6Result<string>>;
  importPortable(text: string): Promise<UiM6Result<M6WorldState>>;
  read(
    kind: UiReadKind,
    scope: UiReadScope,
    payload: unknown,
    context: UiM6ReadContext,
  ): Promise<UiM6Result<UiM6ReadValue>>;
  preflight(
    command: unknown,
    scope: UiReadScope,
    context: UiM6ReadContext,
  ): Promise<UiM6Result<UiReadPreflightDto>>;
  dispose(): void;
}

const M6_UI_NATIVE_PROTOCOL: UiEngineNativeProtocol = {
  buildRequest(requestId: string, operation: unknown) {
    const request: M6WorkerRequest = { requestId, operation: operation as M6WorkerOperation };
    const parsed = m6WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return {
        ok: false,
        message: `M6 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      };
    }
    return { ok: true, message: parsed.data };
  },
  parseProgress(data: unknown) {
    const progress = m6WorkerProgressMessageSchema.safeParse(data);
    if (!progress.success) return null;
    return { requestId: progress.data.requestId, progress: progress.data.progress };
  },
  parseResponse(data: unknown) {
    const response = m6WorkerResponseSchema.safeParse(data);
    if (!response.success) return null;
    if (response.data.ok) {
      return { requestId: response.data.requestId, ok: true, value: response.data.value };
    }
    return {
      requestId: response.data.requestId,
      ok: false,
      code: response.data.error.code,
      message: response.data.error.message,
    };
  },
};

export class UiM6EngineClient implements UiM6ClientPort {
  private readonly transport: UiEngineTransport;

  constructor(
    worker: UiM6WorkerLike,
    options: UiM6EngineClientOptions = {},
  ) {
    this.transport = new UiEngineTransport(worker, M6_UI_NATIVE_PROTOCOL, {
      ...options,
      requestIdPrefix: options.requestIdPrefix ?? 'ui-m6',
    });
  }

  create(seed: string, professionId?: string | null): Promise<UiM6Result<M6WorldState>> {
    return this.callM6<M6WorldState>(
      professionId === undefined
        ? { type: 'create', seed }
        : { type: 'create', seed, professionId },
    );
  }

  load(worldId: string): Promise<UiM6Result<M6WorldState>> {
    return this.callM6<M6WorldState>({ type: 'load', worldId });
  }

  listStored(): Promise<UiM6Result<readonly M6WorldListItem[]>> {
    return this.callM6<readonly M6WorldListItem[]>({ type: 'listStored' });
  }

  migrateStored(sourceWorldId: string): Promise<UiM6Result<M6WorldState>> {
    return this.callM6<M6WorldState>({ type: 'migrateStored', sourceWorldId });
  }

  save(): Promise<UiM6Result<M6SaveOutcome>> {
    return this.callM6<M6SaveOutcome>({ type: 'save' });
  }

  command(command: M6NonAdvanceCommand): Promise<UiM6Result<M6CommandResult>> {
    return this.callM6<M6CommandResult>({ type: 'command', command });
  }

  advance(
    command: M6AdvanceCommand,
    onProgress?: (progress: M6AdvanceProgress) => void,
  ): Promise<UiM6Result<M6AdvanceResult>> {
    return this.callM6<M6AdvanceResult, M6AdvanceProgress>({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<UiM6Result<boolean>> {
    return this.callM6<boolean>({ type: 'cancel', commandId });
  }

  query(query: M6EngineQuery): Promise<UiM6Result<M6EngineQueryResult>> {
    return this.callM6<M6EngineQueryResult>({ type: 'query', query });
  }

  exportPortable(worldId: string): Promise<UiM6Result<string>> {
    return this.callM6<string>({ type: 'export', worldId });
  }

  importPortable(text: string): Promise<UiM6Result<M6WorldState>> {
    return this.callM6<M6WorldState>({ type: 'importPortable', text });
  }

  read(
    kind: UiReadKind,
    scope: UiReadScope,
    payload: unknown,
    context: UiM6ReadContext,
  ): Promise<UiM6Result<UiM6ReadValue>> {
    return this.transport.read(kind, scope, payload, context);
  }

  preflight(
    command: unknown,
    scope: UiReadScope,
    context: UiM6ReadContext,
  ): Promise<UiM6Result<UiReadPreflightDto>> {
    return this.transport.preflight(command, scope, context);
  }

  dispose(): void {
    this.transport.dispose();
  }

  private callM6<T, TProgress = unknown>(
    operation: M6WorkerOperation,
    onProgress?: (progress: TProgress) => void,
  ): Promise<UiM6Result<T>> {
    return this.transport.callNative<T, TProgress>(operation, onProgress);
  }
}

export function createUiM6EngineClient(
  worker: UiM6WorkerLike = new Worker(
    new URL('./uiM6EngineWorker.ts', import.meta.url),
    { type: 'module' },
  ) as unknown as UiM6WorkerLike,
  options: UiM6EngineClientOptions = {},
): UiM6EngineClient {
  return new UiM6EngineClient(worker, options);
}
