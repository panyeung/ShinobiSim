import type {
  M7AdvanceCommand,
  M7AdvanceProgress,
  M7AdvanceResult,
  M7EngineQuery,
  M7EngineQueryResult,
  M7NonAdvanceCommand,
  M7WorkerErrorCode,
  M7WorkerOperation,
  M7WorkerProgressMessage,
  M7WorkerRequest,
  M7WorkerResponse,
} from './m7Protocol';
import {
  errorMessage,
  m7WorkerProgressMessageSchema,
  m7WorkerRequestSchema,
  m7WorkerResponseSchema,
} from './m7Protocol';
import type { M7CommandResult } from '../simulation/core/m7Engine';
import type { M7WorldState } from '../simulation/core/m7Types';
import type { M7SaveOutcome, M7WorldListItem } from '../persistence/m7Store';

export class M7WorkerError extends Error {
  constructor(readonly code: M7WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M7WorkerError';
  }
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: M7AdvanceProgress) => void;
}

export class M7EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, PendingCall>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(seed: string, professionId?: string | null): Promise<M7WorldState> {
    return this.call(professionId === undefined
      ? { type: 'create', seed }
      : { type: 'create', seed, professionId });
  }

  load(worldId: string): Promise<M7WorldState> {
    return this.call({ type: 'load', worldId });
  }

  listStored(): Promise<M7WorldListItem[]> {
    return this.call({ type: 'listStored' });
  }

  migrateStored(sourceWorldId: string): Promise<M7WorldState> {
    return this.call({ type: 'migrateStored', sourceWorldId });
  }

  save(): Promise<M7SaveOutcome> {
    return this.call({ type: 'save' });
  }

  command(command: M7NonAdvanceCommand): Promise<M7CommandResult> {
    return this.call({ type: 'command', command });
  }

  advance(
    command: M7AdvanceCommand,
    onProgress?: (progress: M7AdvanceProgress) => void,
  ): Promise<M7AdvanceResult> {
    return this.call({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<boolean> {
    return this.call({ type: 'cancel', commandId });
  }

  query(query: M7EngineQuery): Promise<M7EngineQueryResult> {
    return this.call({ type: 'query', query });
  }

  exportPortable(worldId: string): Promise<string> {
    return this.call({ type: 'export', worldId });
  }

  importPortable(text: string): Promise<M7WorldState> {
    return this.call({ type: 'importPortable', text });
  }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) {
      pending.reject(new M7WorkerError('CLIENT_CLOSED', 'M7 worker client closed'));
    }
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    const progressMessage = m7WorkerProgressMessageSchema.safeParse(event.data);
    if (progressMessage.success) {
      const pending = this.pending.get(progressMessage.data.requestId);
      pending?.onProgress?.(progressMessage.data.progress);
      return;
    }
    const response = m7WorkerResponseSchema.safeParse(event.data);
    if (!response.success) return;
    const message = response.data as M7WorkerResponse;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(new M7WorkerError(message.error.code, message.error.message));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) {
      pending.reject(new M7WorkerError('WORKER_FAILED', event.message || 'M7 worker failed'));
    }
    this.pending.clear();
  };

  private call<T>(operation: M7WorkerOperation, onProgress?: (progress: M7AdvanceProgress) => void): Promise<T> {
    const requestId = `m7-${++this.nextRequestId}`;
    const request: M7WorkerRequest = { requestId, operation };
    const parsed = m7WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return Promise.reject(new M7WorkerError(
        'PROTOCOL_ERROR',
        `M7 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      ));
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: (value) => resolve(value as T), reject, ...(onProgress === undefined ? {} : { onProgress }) });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(requestId);
        reject(new M7WorkerError('WORKER_FAILED', errorMessage(error)));
      }
    });
  }
}

export function createM7EngineClient(
  worker = new Worker(new URL('./m7EngineWorker.ts', import.meta.url), { type: 'module' }),
): M7EngineClient {
  return new M7EngineClient(worker);
}

export type { M7WorkerProgressMessage };
