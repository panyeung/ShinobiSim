import type {
  M5AdvanceCommand,
  M5AdvanceProgress,
  M5AdvanceResult,
  M5EngineQuery,
  M5EngineQueryResult,
  M5NonAdvanceCommand,
  M5WorkerErrorCode,
  M5WorkerOperation,
  M5WorkerProgressMessage,
  M5WorkerRequest,
  M5WorkerResponse,
} from './m5Protocol';
import {
  errorMessage,
  m5WorkerProgressMessageSchema,
  m5WorkerRequestSchema,
  m5WorkerResponseSchema,
} from './m5Protocol';
import type { M5CommandResult } from '../simulation/core/m5Commands';
import type { M5WorldState } from '../simulation/core/m5Types';
import type { M5SaveOutcome, M5WorldListItem } from '../persistence/m5Store';

export class M5WorkerError extends Error {
  constructor(readonly code: M5WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M5WorkerError';
  }
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: M5AdvanceProgress) => void;
}

export class M5EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, PendingCall>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(seed: string, professionId?: string | null): Promise<M5WorldState> {
    return this.call(professionId === undefined
      ? { type: 'create', seed }
      : { type: 'create', seed, professionId });
  }

  load(worldId: string): Promise<M5WorldState> {
    return this.call({ type: 'load', worldId });
  }

  listStored(): Promise<M5WorldListItem[]> {
    return this.call({ type: 'listStored' });
  }

  migrateStored(sourceWorldId: string): Promise<M5WorldState> {
    return this.call({ type: 'migrateStored', sourceWorldId });
  }

  save(): Promise<M5SaveOutcome> {
    return this.call({ type: 'save' });
  }

  command(command: M5NonAdvanceCommand): Promise<M5CommandResult> {
    return this.call({ type: 'command', command });
  }

  advance(
    command: M5AdvanceCommand,
    onProgress?: (progress: M5AdvanceProgress) => void,
  ): Promise<M5AdvanceResult> {
    return this.call({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<boolean> {
    return this.call({ type: 'cancel', commandId });
  }

  query(query: M5EngineQuery): Promise<M5EngineQueryResult> {
    return this.call({ type: 'query', query });
  }

  exportPortable(worldId: string): Promise<string> {
    return this.call({ type: 'export', worldId });
  }

  importPortable(text: string): Promise<M5WorldState> {
    return this.call({ type: 'importPortable', text });
  }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) {
      pending.reject(new M5WorkerError('CLIENT_CLOSED', 'M5 worker client closed'));
    }
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    const progressMessage = m5WorkerProgressMessageSchema.safeParse(event.data);
    if (progressMessage.success) {
      const pending = this.pending.get(progressMessage.data.requestId);
      pending?.onProgress?.(progressMessage.data.progress);
      return;
    }
    const response = m5WorkerResponseSchema.safeParse(event.data);
    if (!response.success) return;
    const message = response.data as M5WorkerResponse;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(new M5WorkerError(message.error.code, message.error.message));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) {
      pending.reject(new M5WorkerError('WORKER_FAILED', event.message || 'M5 worker failed'));
    }
    this.pending.clear();
  };

  private call<T>(operation: M5WorkerOperation, onProgress?: (progress: M5AdvanceProgress) => void): Promise<T> {
    const requestId = `m5-${++this.nextRequestId}`;
    const request: M5WorkerRequest = { requestId, operation };
    const parsed = m5WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return Promise.reject(new M5WorkerError(
        'PROTOCOL_ERROR',
        `M5 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      ));
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: (value) => resolve(value as T), reject, ...(onProgress === undefined ? {} : { onProgress }) });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(requestId);
        reject(new M5WorkerError('WORKER_FAILED', errorMessage(error)));
      }
    });
  }
}

export function createM5EngineClient(
  worker = new Worker(new URL('./m5Worker.ts', import.meta.url), { type: 'module' }),
): M5EngineClient {
  return new M5EngineClient(worker);
}

export type { M5WorkerProgressMessage };
