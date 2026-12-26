import type {
  M9AdvanceCommand,
  M9AdvanceProgress,
  M9AdvanceResult,
  M9CreateWorldResult,
  M9EngineQuery,
  M9EngineQueryResult,
  M9ExportResult,
  M9NonAdvanceCommand,
  M9WorkerErrorCode,
  M9WorkerOperation,
  M9WorkerProgressMessage,
  M9WorkerRequest,
  M9WorkerResponse,
} from './m9Protocol';
import {
  errorMessage,
  m9WorkerProgressMessageSchema,
  m9WorkerRequestSchema,
  m9WorkerResponseSchema,
} from './m9Protocol';
import type { M9CommandResult } from '../simulation/core/m9Engine';
import type { M9HistoricalStartMonths } from '../simulation/core/m9WorldCreation';
import type { M9WorldState } from '../simulation/core/m9Types';
import type {
  M9BranchListItem,
  M9BranchRecord,
  M9CreateBranchInput,
  M9CreateSnapshotInput,
  M9DeleteBranchInput,
  M9DeleteSnapshotInput,
  M9ListSnapshotsInput,
  M9ModExport,
  M9ModRecord,
  M9RenameBranchInput,
  M9RestoreSnapshotInput,
  M9SaveOutcome,
  M9ScenarioListItem,
  M9SnapshotSummary,
  M9WorldListItem,
} from '../persistence/m9Store';
import type { M9ModListItem, M9ValidateModResult } from './m9Protocol';

export class M9WorkerError extends Error {
  constructor(readonly code: M9WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M9WorkerError';
  }
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: M9AdvanceProgress) => void;
}

export class M9EngineClient {
  private nextRequestId = 0;
  private readonly pending = new Map<string, PendingCall>();

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
  }

  create(
    seed: string,
    professionId?: string | null,
    historicalStartMonths?: M9HistoricalStartMonths,
    onProgress?: (progress: M9AdvanceProgress) => void,
    commandId?: string,
    scenarioId?: string,
    modIds?: readonly string[],
  ): Promise<M9CreateWorldResult> {
    return this.call({
      type: 'create',
      seed,
      ...(professionId === undefined ? {} : { professionId }),
      ...(historicalStartMonths === undefined ? {} : { historicalStartMonths }),
      ...(commandId === undefined ? {} : { commandId }),
      ...(scenarioId === undefined ? {} : { scenarioId }),
      ...(modIds === undefined ? {} : { modIds: [...modIds] }),
    }, onProgress);
  }

  load(worldId: string, branchId: string): Promise<M9WorldState> {
    return this.call({ type: 'load', worldId, branchId });
  }

  listStored(): Promise<M9WorldListItem[]> {
    return this.call({ type: 'listStored' });
  }

  migrateStored(sourceWorldId: string): Promise<M9WorldState> {
    return this.call({ type: 'migrateStored', sourceWorldId });
  }

  save(): Promise<M9SaveOutcome> {
    return this.call({ type: 'save' });
  }

  command(command: M9NonAdvanceCommand): Promise<M9CommandResult> {
    return this.call({ type: 'command', command });
  }

  advance(
    command: M9AdvanceCommand,
    onProgress?: (progress: M9AdvanceProgress) => void,
  ): Promise<M9AdvanceResult> {
    return this.call({ type: 'advance', command }, onProgress);
  }

  cancel(commandId: string): Promise<boolean> {
    return this.call({ type: 'cancel', commandId });
  }

  query(query: M9EngineQuery): Promise<M9EngineQueryResult> {
    return this.call({ type: 'query', query });
  }

  exportPortable(worldId: string, branchId: string): Promise<M9ExportResult> {
    return this.call({ type: 'export', worldId, branchId });
  }

  importPortable(base64: string): Promise<M9WorldState> {
    return this.call({ type: 'importPortable', base64 });
  }

  createBranch(input: M9CreateBranchInput): Promise<M9BranchRecord> {
    return this.call({ type: 'createBranch', ...input });
  }

  listBranches(worldId: string): Promise<M9BranchListItem[]> {
    return this.call({ type: 'listBranches', worldId });
  }

  renameBranch(input: M9RenameBranchInput): Promise<M9BranchRecord> {
    return this.call({ type: 'renameBranch', ...input });
  }

  deleteBranch(input: M9DeleteBranchInput): Promise<boolean> {
    return this.call({ type: 'deleteBranch', ...input });
  }

  createSnapshot(input: M9CreateSnapshotInput): Promise<M9SnapshotSummary> {
    return this.call({ type: 'createSnapshot', ...input });
  }

  listSnapshots(input: M9ListSnapshotsInput): Promise<M9SnapshotSummary[]> {
    return this.call({ type: 'listSnapshots', ...input });
  }

  deleteSnapshot(input: M9DeleteSnapshotInput): Promise<boolean> {
    return this.call({ type: 'deleteSnapshot', ...input });
  }

  restoreSnapshot(input: M9RestoreSnapshotInput): Promise<M9BranchRecord> {
    return this.call({ type: 'restoreSnapshot', ...input });
  }

  validateMod(base64: string): Promise<M9ValidateModResult> {
    return this.call({ type: 'validateMod', base64 });
  }

  installMod(base64: string, fileName?: string): Promise<M9ModRecord> {
    return this.call({
      type: 'installMod',
      base64,
      ...(fileName === undefined ? {} : { fileName }),
    });
  }

  listMods(): Promise<M9ModListItem[]> {
    return this.call({ type: 'listMods' });
  }

  removeMod(modId: string): Promise<boolean> {
    return this.call({ type: 'removeMod', modId });
  }

  setModEnabled(modId: string, enabled: boolean): Promise<M9ModRecord> {
    return this.call({ type: 'setModEnabled', modId, enabled });
  }

  exportMod(modId: string): Promise<M9ModExport> {
    return this.call({ type: 'exportMod', modId });
  }

  listScenarios(): Promise<M9ScenarioListItem[]> {
    return this.call({ type: 'listScenarios' });
  }

  close(): void {
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) {
      pending.reject(new M9WorkerError('CLIENT_CLOSED', 'M9 worker client closed'));
    }
    this.pending.clear();
    this.worker.terminate();
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    const progressMessage = m9WorkerProgressMessageSchema.safeParse(event.data);
    if (progressMessage.success) {
      const pending = this.pending.get(progressMessage.data.requestId);
      pending?.onProgress?.(progressMessage.data.progress);
      return;
    }
    const response = m9WorkerResponseSchema.safeParse(event.data);
    if (!response.success) return;
    const message = response.data as M9WorkerResponse;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(new M9WorkerError(message.error.code, message.error.message));
  };

  private readonly onError = (event: ErrorEvent): void => {
    for (const pending of this.pending.values()) {
      pending.reject(new M9WorkerError('WORKER_FAILED', event.message || 'M9 worker failed'));
    }
    this.pending.clear();
  };

  private call<T>(operation: M9WorkerOperation, onProgress?: (progress: M9AdvanceProgress) => void): Promise<T> {
    const requestId = `m9-${++this.nextRequestId}`;
    const request: M9WorkerRequest = { requestId, operation };
    const parsed = m9WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return Promise.reject(new M9WorkerError(
        'PROTOCOL_ERROR',
        `M9 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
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
        reject(new M9WorkerError('WORKER_FAILED', errorMessage(error)));
      }
    });
  }
}

export function createM9EngineClient(
  worker = new Worker(new URL('./m9EngineWorker.ts', import.meta.url), { type: 'module' }),
): M9EngineClient {
  return new M9EngineClient(worker);
}

export type { M9WorkerProgressMessage };
