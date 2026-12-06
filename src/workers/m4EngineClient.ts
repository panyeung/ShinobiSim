import type { M4PublicCommand, M4CommandResult } from '../simulation/core/m4Commands';
import type { M4WorldState } from '../simulation/core/m4State';
import type { M4MonthlyOutcome } from '../simulation/core/engine';
import type { M4EngineQuery, M4EngineQueryResult, M4WorkerOperation, M4WorkerRequest, M4WorkerResponse } from './m4Protocol';

export class M4EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(seed: string): Promise<M4WorldState> { return this.call({ type: 'create', seed }); }
  load(worldId: string): Promise<M4WorldState> { return this.call({ type: 'load', worldId }); }
  migrateStored(sourceWorldId: string): Promise<M4WorldState> { return this.call({ type: 'migrateStored', sourceWorldId }); }
  execute(command: M4PublicCommand): Promise<M4CommandResult> { return this.call({ type: 'command', command }); }
  advance(interruptionPolicy: 'none' | 'important-events'): Promise<M4MonthlyOutcome> {
    return this.call({ type: 'advance', interruptionPolicy });
  }
  query(query: M4EngineQuery): Promise<M4EngineQueryResult> { return this.call({ type: 'query', query }); }
  exportPortable(worldId: string): Promise<string> { return this.call({ type: 'export', worldId }); }
  importPortable(text: string): Promise<M4WorldState> { return this.call({ type: 'importPortable', text }); }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) pending.reject(new Error('M4 worker client closed'));
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<M4WorkerResponse>): void => {
    const response = event.data;
    const pending = this.pending.get(response.requestId);
    if (!pending) return;
    this.pending.delete(response.requestId);
    if (response.ok) pending.resolve(response.value);
    else pending.reject(new Error(response.error));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) pending.reject(new Error(event.message || 'M4 worker failed'));
    this.pending.clear();
  };

  private call<T>(operation: M4WorkerOperation): Promise<T> {
    const requestId = `m4-${++this.nextRequestId}`;
    const request: M4WorkerRequest = { requestId, operation };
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

export function createM4EngineClient(worker = new Worker(new URL('./m4Worker.ts', import.meta.url), { type: 'module' })): M4EngineClient {
  return new M4EngineClient(worker);
}
