import type { Command, CommandResult } from '../simulation/core/commands';
import type { Query, QueryResult } from '../simulation/core/queries';
import type { WorldState } from '../simulation/core/types';
import type {
  ClientMessage,
  InitMessage,
  ProgressMessage,
  ReadyMessage,
  ServerMessage,
} from './protocol';

export interface AdvanceRequest {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly months: number;
  /**
   * Defaults to `none` so existing callers keep uninterrupted advances.
   * `important-events` commits the focused death month and pauses.
   */
  readonly interruptionPolicy?: 'none' | 'important-events';
}

export interface WorkerPort {
  postMessage(message: ClientMessage): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<ServerMessage>) => void,
  ): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  addEventListener(type: 'messageerror', listener: (event: MessageEvent) => void): void;
  terminate(): void;
}

interface PendingCommand {
  readonly resolve: (result: CommandResult) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: ProgressMessage) => void;
}

interface PendingQuery {
  readonly resolve: (result: QueryResult) => void;
  readonly reject: (error: Error) => void;
}

/**
 * Promise-based UI facade over the worker. It owns the worker instance and
 * matches results to their originating request, so the UI never has to reason
 * about message ordering. Worker faults reject the affected promise instead of
 * leaving the UI waiting forever.
 */
export class EngineClient {
  private readonly worker: WorkerPort;
  private readonly pendingCommands = new Map<string, PendingCommand>();
  private readonly pendingQueries = new Map<string, PendingQuery>();
  private readonly readyWaiters: Array<{
    readonly resolve: (message: ReadyMessage) => void;
    readonly reject: (error: Error) => void;
  }> = [];
  private activeCommandId: string | null = null;
  private lastFault: string | null = null;

  constructor(worker: WorkerPort) {
    this.worker = worker;
    this.worker.addEventListener('message', (event) => {
      this.route(event.data);
    });
    this.worker.addEventListener('error', (event) => {
      this.failAll(event.message || 'The simulation worker crashed');
    });
    this.worker.addEventListener('messageerror', () => {
      this.failAll('The simulation worker sent a message that could not be deserialized');
    });
  }

  get active(): string | null {
    return this.activeCommandId;
  }

  get fault(): string | null {
    return this.lastFault;
  }

  initNew(seed: string): Promise<ReadyMessage> {
    return this.sendInit({ type: 'init', payload: { mode: 'new', seed } });
  }

  initLoaded(state: WorldState): Promise<ReadyMessage> {
    return this.sendInit({ type: 'init', payload: { mode: 'loaded', state } });
  }

  private sendInit(message: InitMessage): Promise<ReadyMessage> {
    return new Promise<ReadyMessage>((resolve, reject) => {
      this.readyWaiters.push({ resolve, reject });
      this.worker.postMessage(message);
    });
  }

  advance(
    request: AdvanceRequest,
    onProgress?: (progress: ProgressMessage) => void,
  ): Promise<CommandResult> {
    if (this.pendingCommands.has(request.commandId)) {
      return Promise.reject(new Error(`Command ${request.commandId} is already pending`));
    }
    this.activeCommandId = request.commandId;
    return new Promise<CommandResult>((resolve, reject) => {
      this.pendingCommands.set(request.commandId, { resolve, reject, onProgress });
      this.worker.postMessage({
        type: 'command',
        command: {
          commandId: request.commandId,
          actorId: request.actorId,
          expectedRevision: request.expectedRevision,
          kind: 'advance',
          payload: {
            months: request.months,
            interruptionPolicy: request.interruptionPolicy ?? 'none',
          },
        },
      });
    });
  }

  cancel(commandId: string): void {
    this.worker.postMessage({ type: 'cancel', commandId });
  }

  /**
   * Sends one typed non-advance command. The worker validates the full command
   * envelope at its boundary, so the facade only routes the response by id.
   */
  command(command: Command): Promise<CommandResult> {
    if (this.pendingCommands.has(command.commandId)) {
      return Promise.reject(new Error(`Command ${command.commandId} is already pending`));
    }
    return new Promise<CommandResult>((resolve, reject) => {
      this.pendingCommands.set(command.commandId, { resolve, reject });
      this.worker.postMessage({ type: 'command', command });
    });
  }

  query(requestId: string, query: Query): Promise<QueryResult> {
    return new Promise<QueryResult>((resolve, reject) => {
      this.pendingQueries.set(requestId, { resolve, reject });
      this.worker.postMessage({ type: 'query', requestId, query });
    });
  }

  dispose(): void {
    this.worker.terminate();
    this.rejectAllPending('Engine client was disposed');
  }

  /**
   * A worker error is not guaranteed to be followed by a protocol message, so
   * every promise waiting on that worker must be rejected explicitly.
   */
  private failAll(reason: string): void {
    this.lastFault = `WORKER_FAILURE: ${reason}`;
    this.rejectAllPending(reason);
  }

  private rejectAllPending(reason: string): void {
    const error = new Error(reason);
    for (const waiter of this.readyWaiters.splice(0)) waiter.reject(error);
    for (const pending of this.pendingCommands.values()) pending.reject(error);
    for (const pending of this.pendingQueries.values()) pending.reject(error);
    this.pendingCommands.clear();
    this.pendingQueries.clear();
    this.activeCommandId = null;
  }

  private route(message: ServerMessage): void {
    switch (message.type) {
      case 'ready': {
        const waiter = this.readyWaiters.shift();
        if (waiter) waiter.resolve(message);
        return;
      }
      case 'progress': {
        this.pendingCommands.get(message.commandId)?.onProgress?.(message);
        return;
      }
      case 'commandResult': {
        const pending = this.pendingCommands.get(message.result.commandId);
        if (pending) {
          this.pendingCommands.delete(message.result.commandId);
          this.clearActive(message.result.commandId);
          pending.resolve(message.result);
        }
        return;
      }
      case 'queryResult': {
        const pending = this.pendingQueries.get(message.requestId);
        if (pending) {
          this.pendingQueries.delete(message.requestId);
          pending.resolve(message.result);
        }
        return;
      }
      case 'fault': {
        this.lastFault = `${message.code}: ${message.message}`;
        const error = new Error(message.message);
        if (message.commandId) {
          const pending = this.pendingCommands.get(message.commandId);
          if (pending) {
            this.pendingCommands.delete(message.commandId);
            this.clearActive(message.commandId);
            pending.reject(error);
          }
        }
        if (message.requestId) {
          const pending = this.pendingQueries.get(message.requestId);
          if (pending) {
            this.pendingQueries.delete(message.requestId);
            pending.reject(error);
          }
        }
        if (!message.commandId && !message.requestId) {
          const waiter = this.readyWaiters.shift();
          waiter?.reject(error);
        }
        return;
      }
    }
  }

  private clearActive(commandId: string): void {
    if (this.activeCommandId === commandId) this.activeCommandId = null;
  }
}

export function createEngineClient(worker?: Worker): EngineClient {
  const instance =
    worker ?? new Worker(new URL('./engineWorker.ts', import.meta.url), { type: 'module' });
  return new EngineClient(instance);
}
