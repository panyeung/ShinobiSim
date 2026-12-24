import type {
  M8AdvanceCommand,
  M8AdvanceProgress,
  M8AdvanceResult,
  M8CreateWorldResult,
  M8EngineQuery,
  M8EngineQueryResult,
  M8ExportResult,
  M8NonAdvanceCommand,
  M8WorkerErrorCode,
  M8WorkerOperation,
  M8WorkerProgressMessage,
  M8WorkerRequest,
  M8WorkerResponse,
} from './m8Protocol';
import {
  errorMessage,
  m8WorkerProgressMessageSchema,
  m8WorkerRequestSchema,
  m8WorkerResponseSchema,
} from './m8Protocol';
import type { M8CommandResult } from '../simulation/core/m8Engine';
import type { M8HistoricalStartMonths } from '../simulation/core/m8WorldCreation';
import type { M8WorldState } from '../simulation/core/m8Types';
import type {
  M8BranchListItem,
  M8BranchRecord,
  M8CreateBranchInput,
  M8CreateSnapshotInput,
  M8DeleteBranchInput,
  M8DeleteSnapshotInput,
  M8ListSnapshotsInput,
  M8RenameBranchInput,
  M8RestoreSnapshotInput,
  M8SaveOutcome,
  M8SnapshotSummary,
  M8WorldListItem,
} from '../persistence/m8Store';

export class M8WorkerError extends Error {
  constructor(readonly code: M8WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M8WorkerError';
  }
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: M8AdvanceProgress) => void;
}

export class M8EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, PendingCall>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(
    seed: string,
    professionId?: string | null,
    historicalStartMonths?: M8HistoricalStartMonths,
    onProgress?: (progress: M8AdvanceProgress) => void,
    commandId?: string,
  ): Promise<M8CreateWorldResult> {
    return this.call({
      type: 'create',
      seed,
      ...(professionId === undefined ? {} : { professionId }),
      ...(historicalStartMonths === undefined ? {} : { historicalStartMonths }),
      ...(commandId === undefined ? {} : { commandId }),
    }, onProgress);
  }

  load(worldId: string, branchId: string): Promise<M8WorldState> {
    return this.call({ type: 'load', worldId, branchId });
  }

  listStored(): Promise<M8WorldListItem[]> {
    return this.call({ type: 'listStored' });
  }

  migrateStored(sourceWorldId: string): Promise<M8WorldState> {
    return this.call({ type: 'migrateStored', sourceWorldId });
  }

  save(): Promise<M8SaveOutcome> {
    return this.call({ type: 'save' });
  }

  command(command: M8NonAdvanceCommand): Promise<M8CommandResult> {
    return this.call({ type: 'command', command });
  }

  advance(
    command: M8AdvanceCommand,
    onProgress?: (progress: M8AdvanceProgress) => void,
  ): Promise<M8AdvanceResult> {
    return this.call({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<boolean> {
    return this.call({ type: 'cancel', commandId });
  }

  query(query: M8EngineQuery): Promise<M8EngineQueryResult> {
    return this.call({ type: 'query', query });
  }

  exportPortable(worldId: string, branchId: string): Promise<M8ExportResult> {
    return this.call({ type: 'export', worldId, branchId });
  }

  importPortable(base64: string): Promise<M8WorldState> {
    return this.call({ type: 'importPortable', base64 });
  }

  createBranch(input: M8CreateBranchInput): Promise<M8BranchRecord> {
    return this.call({ type: 'createBranch', ...input });
  }

  listBranches(worldId: string): Promise<M8BranchListItem[]> {
    return this.call({ type: 'listBranches', worldId });
  }

  renameBranch(input: M8RenameBranchInput): Promise<M8BranchRecord> {
    return this.call({ type: 'renameBranch', ...input });
  }

  deleteBranch(input: M8DeleteBranchInput): Promise<boolean> {
    return this.call({ type: 'deleteBranch', ...input });
  }

  createSnapshot(input: M8CreateSnapshotInput): Promise<M8SnapshotSummary> {
    return this.call({ type: 'createSnapshot', ...input });
  }

  listSnapshots(input: M8ListSnapshotsInput): Promise<M8SnapshotSummary[]> {
    return this.call({ type: 'listSnapshots', ...input });
  }

  deleteSnapshot(input: M8DeleteSnapshotInput): Promise<boolean> {
    return this.call({ type: 'deleteSnapshot', ...input });
  }

  restoreSnapshot(input: M8RestoreSnapshotInput): Promise<M8BranchRecord> {
    return this.call({ type: 'restoreSnapshot', ...input });
  }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) {
      pending.reject(new M8WorkerError('CLIENT_CLOSED', 'M8 worker client closed'));
    }
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    const progressMessage = m8WorkerProgressMessageSchema.safeParse(event.data);
    if (progressMessage.success) {
      const pending = this.pending.get(progressMessage.data.requestId);
      pending?.onProgress?.(progressMessage.data.progress);
      return;
    }
    const response = m8WorkerResponseSchema.safeParse(event.data);
    if (!response.success) return;
    const message = response.data as M8WorkerResponse;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(new M8WorkerError(message.error.code, message.error.message));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) {
      pending.reject(new M8WorkerError('WORKER_FAILED', event.message || 'M8 worker failed'));
    }
    this.pending.clear();
  };

  private call<T>(operation: M8WorkerOperation, onProgress?: (progress: M8AdvanceProgress) => void): Promise<T> {
    const requestId = `m8-${++this.nextRequestId}`;
    const request: M8WorkerRequest = { requestId, operation };
    const parsed = m8WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return Promise.reject(new M8WorkerError(
        'PROTOCOL_ERROR',
        `M8 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      ));
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (value) => resolve(value as T),
        reject,
        ...(onProgress === undefined ? {} : { onProgress }),
      });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(requestId);
        reject(new M8WorkerError('WORKER_FAILED', errorMessage(error)));
      }
    });
  }
}

export function createM8EngineClient(
  worker = new Worker(new URL('./m8EngineWorker.ts', import.meta.url), { type: 'module' }),
): M8EngineClient {
  return new M8EngineClient(worker);
}

export type { M8WorkerProgressMessage };
