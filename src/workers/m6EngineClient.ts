import type {
  M6AdvanceCommand,
  M6AdvanceProgress,
  M6AdvanceResult,
  M6EngineQuery,
  M6EngineQueryResult,
  M6NonAdvanceCommand,
  M6WorkerErrorCode,
  M6WorkerOperation,
  M6WorkerProgressMessage,
  M6WorkerRequest,
  M6WorkerResponse,
} from './m6Protocol';
import {
  errorMessage,
  m6WorkerProgressMessageSchema,
  m6WorkerRequestSchema,
  m6WorkerResponseSchema,
} from './m6Protocol';
import type { M6CommandResult } from '../simulation/core/m6Engine';
import type { M6WorldState } from '../simulation/core/m6Types';
import type { M6SaveOutcome, M6WorldListItem } from '../persistence/m6Store';

export class M6WorkerError extends Error {
  constructor(readonly code: M6WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M6WorkerError';
  }
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: M6AdvanceProgress) => void;
}

export class M6EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, PendingCall>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(seed: string, professionId?: string | null): Promise<M6WorldState> {
    return this.call(professionId === undefined
      ? { type: 'create', seed }
      : { type: 'create', seed, professionId });
  }

  load(worldId: string): Promise<M6WorldState> {
    return this.call({ type: 'load', worldId });
  }

  listStored(): Promise<M6WorldListItem[]> {
    return this.call({ type: 'listStored' });
  }

  migrateStored(sourceWorldId: string): Promise<M6WorldState> {
    return this.call({ type: 'migrateStored', sourceWorldId });
  }

  save(): Promise<M6SaveOutcome> {
    return this.call({ type: 'save' });
  }

  command(command: M6NonAdvanceCommand): Promise<M6CommandResult> {
    return this.call({ type: 'command', command });
  }

  advance(
    command: M6AdvanceCommand,
    onProgress?: (progress: M6AdvanceProgress) => void,
  ): Promise<M6AdvanceResult> {
    return this.call({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<boolean> {
    return this.call({ type: 'cancel', commandId });
  }

  query(query: M6EngineQuery): Promise<M6EngineQueryResult> {
    return this.call({ type: 'query', query });
  }

  exportPortable(worldId: string): Promise<string> {
    return this.call({ type: 'export', worldId });
  }

  importPortable(text: string): Promise<M6WorldState> {
    return this.call({ type: 'importPortable', text });
  }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) {
      pending.reject(new M6WorkerError('CLIENT_CLOSED', 'M6 worker client closed'));
    }
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    const progressMessage = m6WorkerProgressMessageSchema.safeParse(event.data);
    if (progressMessage.success) {
      const pending = this.pending.get(progressMessage.data.requestId);
      pending?.onProgress?.(progressMessage.data.progress);
      return;
    }
    const response = m6WorkerResponseSchema.safeParse(event.data);
    if (!response.success) return;
    const message = response.data as M6WorkerResponse;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(new M6WorkerError(message.error.code, message.error.message));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) {
      pending.reject(new M6WorkerError('WORKER_FAILED', event.message || 'M6 worker failed'));
    }
    this.pending.clear();
  };

  private call<T>(operation: M6WorkerOperation, onProgress?: (progress: M6AdvanceProgress) => void): Promise<T> {
    const requestId = `m6-${++this.nextRequestId}`;
    const request: M6WorkerRequest = { requestId, operation };
    const parsed = m6WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return Promise.reject(new M6WorkerError(
        'PROTOCOL_ERROR',
        `M6 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      ));
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: (value) => resolve(value as T), reject, ...(onProgress === undefined ? {} : { onProgress }) });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(requestId);
        reject(new M6WorkerError('WORKER_FAILED', errorMessage(error)));
      }
    });
  }
}

export function createM6EngineClient(
  worker = new Worker(new URL('./m6EngineWorker.ts', import.meta.url), { type: 'module' }),
): M6EngineClient {
  return new M6EngineClient(worker);
}

export type { M6WorkerProgressMessage };
