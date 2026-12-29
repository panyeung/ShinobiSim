/**
 * M10/M11 typed UI transport for the read-only sidecar worker (design §4.1,
 * D53, M11 §5.4). Native M9 operations and the `ui.read.v1` read/preflight
 * channel share `uiEngineTransport` with `uiM6EngineClient`; this module keeps
 * the frozen M9 client surface (types and factory names) unchanged.
 */
import type { M9CommandResult } from '../simulation/core/m9Engine';
import type { M9WorldState } from '../simulation/core/m9Types';
import type { M9SaveOutcome } from '../persistence/m9Store';
import {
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

export const UI_M9_CLIENT_DEFAULT_TIMEOUT_MS = UI_ENGINE_DEFAULT_TIMEOUT_MS;

export type UiM9DataStatus = UiEngineDataStatus;
export type UiM9FailureCode = UiEngineFailureCode;
export type UiM9Result<T> = UiEngineResult<T>;
export type UiM9ReadContext = UiEngineReadContext;
export type UiM9ReadValue = UiEngineReadValue;
export type UiM9WorkerLike = UiEngineWorkerLike;
export type UiM9EngineClientOptions = UiEngineTransportOptions;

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
  /**
   * Optional on the port so existing in-process `UiM9ClientPort` doubles keep
   * type-checking; `UiM9EngineClient` always implements it (D61 preflight).
   */
  preflight?(
    command: unknown,
    scope: UiReadScope,
    context: UiM9ReadContext,
  ): Promise<UiM9Result<UiReadPreflightDto>>;
  dispose(): void;
}

const M9_UI_NATIVE_PROTOCOL: UiEngineNativeProtocol = {
  buildRequest(requestId: string, operation: unknown) {
    const request: M9WorkerRequest = { requestId, operation: operation as M9WorkerOperation };
    const parsed = m9WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return {
        ok: false,
        message: `UI worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      };
    }
    return { ok: true, message: parsed.data };
  },
  parseProgress(data: unknown) {
    const progress = m9WorkerProgressMessageSchema.safeParse(data);
    if (!progress.success) return null;
    return { requestId: progress.data.requestId, progress: progress.data.progress };
  },
  parseResponse(data: unknown) {
    const response = m9WorkerResponseSchema.safeParse(data);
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

export class UiM9EngineClient implements UiM9ClientPort {
  private readonly transport: UiEngineTransport;

  constructor(
    worker: UiM9WorkerLike,
    options: UiM9EngineClientOptions = {},
  ) {
    this.transport = new UiEngineTransport(worker, M9_UI_NATIVE_PROTOCOL, {
      ...options,
      requestIdPrefix: options.requestIdPrefix ?? 'ui-m9',
    });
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
    return this.callM9<M9AdvanceResult, M9AdvanceProgress>({ type: 'advance', command }, onProgress);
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
    return this.transport.read(kind, scope, payload, context);
  }

  preflight(
    command: unknown,
    scope: UiReadScope,
    context: UiM9ReadContext,
  ): Promise<UiM9Result<UiReadPreflightDto>> {
    return this.transport.preflight(command, scope, context);
  }

  dispose(): void {
    this.transport.dispose();
  }

  private callM9<T, TProgress = unknown>(
    operation: M9WorkerOperation,
    onProgress?: (progress: TProgress) => void,
  ): Promise<UiM9Result<T>> {
    return this.transport.callNative<T, TProgress>(operation, onProgress);
  }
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
