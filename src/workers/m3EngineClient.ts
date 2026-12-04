import type { M3PublicCommand } from '../simulation/core/commands';
import type { M3WorldState } from '../simulation/core/types';
import type { M3CommandResult, M3MonthlyOutcome } from '../simulation/core/engine';
import type { M3EngineQuery, M3EngineQueryResult, M3WorkerOperation, M3WorkerRequest, M3WorkerResponse } from './m3Protocol';

export class M3EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(seed: string): Promise<M3WorldState> {
    return this.call({ type: 'create', seed });
  }

  load(worldId: string): Promise<M3WorldState> {
    return this.call({ type: 'load', worldId });
  }

  migrateStored(sourceWorldId: string): Promise<M3WorldState> {
    return this.call({ type: 'migrateStored', sourceWorldId });
  }

  migratePortable(text: string): Promise<M3WorldState> {
    return this.call({ type: 'migratePortable', text });
  }

  advance(interruptionPolicy: 'none' | 'important-events'): Promise<M3MonthlyOutcome> {
    return this.call({ type: 'advance', interruptionPolicy });
  }

  execute(command: M3PublicCommand): Promise<M3CommandResult> {
    return this.call({ type: 'command', command });
  }

  query(query: M3EngineQuery): Promise<M3EngineQueryResult> {
    return this.call({ type: 'query', query });
  }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) pending.reject(new Error('M3 worker client closed'));
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<M3WorkerResponse>): void => {
    const response = event.data;
    const pending = this.pending.get(response.requestId);
    if (!pending) return;
    this.pending.delete(response.requestId);
    if (response.ok) pending.resolve(response.value);
    else pending.reject(new Error(response.error));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) pending.reject(new Error(event.message || 'M3 worker failed'));
    this.pending.clear();
  };

  private call<T>(operation: M3WorkerOperation): Promise<T> {
    const requestId = `m3-${++this.nextRequestId}`;
    const request: M3WorkerRequest = { requestId, operation };
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: (value) => resolve(value as T), reject });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}

export function createM3EngineClient(worker = new Worker(new URL('./m3Worker.ts', import.meta.url), { type: 'module' })): M3EngineClient {
  return new M3EngineClient(worker);
}
