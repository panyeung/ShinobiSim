import { commandFingerprint, commandSchema, type CommandResult } from '../simulation/core/commands';
import { executeCommand, runQuery } from '../simulation/core/engine';
import { checkWorldInvariants } from '../simulation/core/invariants';
import { createM1Registry } from '../simulation/core/registry';
import { hashCanonical } from '../simulation/core/hash';
import { querySchema } from '../simulation/core/queries';
import { hashWorldState, createWorld } from '../simulation/core/state';
import {
  MAX_COMMAND_LOG,
  worldStateSchema,
  type WorldState,
  type WorldEvent,
} from '../simulation/core/types';
import { monthIndexToCalendar } from '../simulation/core/clock';
import type {
  ClientMessage,
  InitPayload,
  ServerMessage,
} from './protocol';

type Send = (message: ServerMessage) => void;

interface AppliedOuterCommand {
  readonly fingerprint: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
  readonly revisionAfter: number;
}

const MAX_COMMAND_ID_LENGTH = 160;

/** Keeps a derived sub-command id inside the command-id bound. */
function subCommandId(outerId: string, offset: number): string {
  const suffix = `#${offset}`;
  if (outerId.length + suffix.length <= MAX_COMMAND_ID_LENGTH) return `${outerId}${suffix}`;
  return `sub_${hashCanonical({ outerId, offset }).slice(7, 31)}`;
}

function yieldToHost(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function rejectionMessage(input: unknown): string {
  return input instanceof Error ? input.message : 'Unknown engine failure';
}

/**
 * Host-agnostic worker service. It consumes typed client messages and emits
 * progress at every committed month, so the UI can show progress and cancel at
 * a safe transaction boundary. Multi-month advances are split into one-month
 * transactions with deterministic derived command ids, so a retry of an
 * already committed month deduplicates while the outer command stays open.
 */
export class EngineService {
  private readonly send: Send;
  private state: WorldState | null = null;
  private busy = false;
  private readonly cancelRequests = new Set<string>();
  private readonly appliedOuter = new Map<string, AppliedOuterCommand>();

  constructor(send: Send) {
    this.send = send;
    createM1Registry();
  }

  async handle(message: ClientMessage): Promise<void> {
    switch (message.type) {
      case 'init':
        this.initialize(message.payload);
        return;
      case 'query':
        this.query(message.requestId, message.query);
        return;
      case 'cancel':
        this.cancelRequests.add(message.commandId);
        return;
      case 'command':
        await this.command(message.command);
        return;
    }
  }

  private initialize(payload: InitPayload): void {
    if (this.busy) {
      this.send({
        type: 'fault',
        code: 'BUSY',
        message: 'Cannot replace the world while an advance is running',
      });
      return;
    }
    try {
      this.initializeUnsafe(payload);
    } catch (error) {
      this.send({
        type: 'fault',
        code: 'INIT_FAILED',
        message: rejectionMessage(error),
      });
    }
  }

  private initializeUnsafe(payload: InitPayload): void {
    if (payload.mode === 'new') {
      const state = createWorld({ seed: payload.seed, registry: createM1Registry() });
      this.adoptWorld(state);
      this.announceReady(state);
      return;
    }

    const parsed = worldStateSchema.safeParse(payload.state);
    if (!parsed.success) {
      this.send({
        type: 'fault',
        code: 'INTERNAL_ERROR',
        message: 'Loaded world failed schema validation',
      });
      return;
    }
    const problems = checkWorldInvariants(parsed.data);
    if (problems.length > 0) {
      this.send({
        type: 'fault',
        code: 'INTERNAL_ERROR',
        message: `Loaded world failed invariants: ${problems.join('; ')}`,
      });
      return;
    }
    this.adoptWorld(parsed.data);
    this.announceReady(parsed.data);
  }

  /**
   * Replaces the authoritative world. Dedupe and cancellation state is scoped
   * to the world being played, so it must not leak into a newly loaded world.
   */
  private adoptWorld(state: WorldState): void {
    this.state = state;
    this.appliedOuter.clear();
    this.cancelRequests.clear();
  }

  private announceReady(state: WorldState): void {
    const calendar = monthIndexToCalendar(state.clock.monthIndex);
    this.send({
      type: 'ready',
      worldId: state.worldId,
      revision: state.revision,
      tickCount: state.tickCount,
      monthIndex: state.clock.monthIndex,
      calendar: {
        year: calendar.year,
        month: calendar.month,
        label: `Year ${calendar.year}, Month ${calendar.month}`,
      },
    });
  }

  private query(requestId: string, input: unknown): void {
    if (!this.state) {
      this.send({
        type: 'fault',
        code: 'NO_WORLD',
        message: 'Create or load a world before querying',
        requestId,
      });
      return;
    }
    const parsed = querySchema.safeParse(input);
    if (!parsed.success) {
      this.send({
        type: 'fault',
        code: 'INVALID_QUERY',
        message: 'Query failed schema validation at the worker boundary',
        requestId,
      });
      return;
    }
    const result = runQuery(this.state, parsed.data);
    this.send({ type: 'queryResult', requestId, result });
  }

  private async command(input: unknown): Promise<void> {
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      this.send({
        type: 'commandResult',
        result: {
          status: 'rejected',
          commandId: this.commandIdOf(input),
          revision: this.state?.revision ?? 0,
          code: 'INVALID_COMMAND',
          message: 'Command failed schema validation at the worker boundary',
        },
      });
      return;
    }
    const command = parsed.data;

    if (this.busy) {
      this.send({
        type: 'commandResult',
        result: {
          status: 'rejected',
          commandId: command.commandId,
          revision: this.state?.revision ?? 0,
          code: 'BUSY',
          message: 'Another command is already running',
        },
      });
      return;
    }
    if (!this.state) {
      this.send({
        type: 'commandResult',
        result: {
          status: 'rejected',
          commandId: command.commandId,
          revision: 0,
          code: 'INTERNAL_ERROR',
          message: 'Create or load a world before sending commands',
        },
      });
      return;
    }

    const fingerprint = commandFingerprint(command);
    let resumeFrom = 0;
    const previous = this.appliedOuter.get(command.commandId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        this.send({
          type: 'commandResult',
          result: {
            status: 'rejected',
            commandId: command.commandId,
            revision: this.state.revision,
            code: 'COMMAND_ID_REUSED',
            message: 'This command id was already used with a different payload',
          },
        });
        return;
      }
      const fullyCommitted = command.kind !== 'advance' || previous.monthsCompleted >= previous.monthsRequested;
      if (fullyCommitted) {
        this.send({
          type: 'commandResult',
          result: {
            status: 'duplicate',
            commandId: command.commandId,
            revision: this.state.revision,
            duplicate: true,
            monthsAdvanced: previous.monthsCompleted,
            monthsCompleted: previous.monthsCompleted,
          },
        });
        return;
      }
      // A cancelled or interrupted outer advance resumes at its first
      // uncommitted month instead of repeating committed months.
      resumeFrom = previous.monthsCompleted;
    }

    if (command.expectedRevision !== this.state.revision) {
      this.send({
        type: 'commandResult',
        result: {
          status: 'rejected',
          commandId: command.commandId,
          revision: this.state.revision,
          code: 'STALE_REVISION',
          message: `Expected revision ${command.expectedRevision} but the world is at ${this.state.revision}`,
        },
      });
      return;
    }

    this.busy = true;
    try {
      if (command.kind !== 'advance') {
        const state = this.state;
        const outcome = executeCommand(state, command);
        this.state = outcome.state;
        this.send({ type: 'commandResult', result: outcome.result });
        return;
      }
      await this.runAdvance(
        command.commandId,
        command.actorId,
        command.payload.months,
        command.payload.interruptionPolicy,
        fingerprint,
        resumeFrom,
      );
    } finally {
      this.busy = false;
      this.cancelRequests.delete(command.commandId);
    }
  }

  private rememberApplied(commandId: string, entry: AppliedOuterCommand): void {
    this.appliedOuter.set(commandId, entry);
    if (this.appliedOuter.size <= MAX_COMMAND_LOG) return;
    const oldest = this.appliedOuter.keys().next().value;
    if (oldest !== undefined) this.appliedOuter.delete(oldest);
  }

  private async runAdvance(
    commandId: string,
    actorId: string,
    months: number,
    interruptionPolicy: 'none' | 'important-events',
    fingerprint: string,
    resumeFrom: number,
  ): Promise<void> {
    const events: WorldEvent[] = [];
    let completed = resumeFrom;
    let paused: { eventId: string } | null = null;

    for (let offset = resumeFrom; offset < months; offset += 1) {
      if (this.cancelRequests.has(commandId)) break;
      const state = this.state as WorldState;
      const outcome = executeCommand(state, {
        commandId: subCommandId(commandId, offset),
        actorId,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy },
      });

      if (outcome.result.status === 'rejected') {
        // The inner command id is derived from this advance's offset. The UI
        // waits on the outer id, so remap the failure and report how much of
        // the requested advance had already committed.
        const result: CommandResult = {
          status: 'rejected',
          commandId,
          revision: this.state?.revision ?? 0,
          code: outcome.result.code,
          message:
            completed > 0
              ? `${outcome.result.message} (${completed} of ${months} months committed)`
              : outcome.result.message,
          monthsCompleted: completed,
          monthsRequested: months,
        };
        this.send({ type: 'commandResult', result });
        return;
      }

      this.state = outcome.state;
      // A duplicate sub-command is already committed in this state, so a
      // resumed request counts it without repeating its month.
      completed += 1;
      if (outcome.result.status === 'applied' || outcome.result.status === 'interrupted') {
        events.push(...structuredClone(outcome.result.events));
      }
      if (outcome.result.status === 'interrupted') {
        paused = { eventId: outcome.result.eventId };
      }

      this.send({
        type: 'progress',
        commandId,
        completedMonths: completed,
        totalMonths: months,
        revision: this.state.revision,
      });

      if (paused) break;
      await yieldToHost();
    }

    const revision = this.state?.revision ?? 0;
    if (paused) {
      this.rememberApplied(commandId, {
        fingerprint,
        monthsRequested: months,
        monthsCompleted: completed,
        revisionAfter: revision,
      });
      const result: CommandResult = {
        status: 'interrupted',
        commandId,
        revision,
        monthsCompleted: completed,
        monthsRequested: months,
        pauseReason: 'FOCUSED_CHARACTER_DIED',
        eventId: paused.eventId,
        events,
      };
      this.send({ type: 'commandResult', result });
      return;
    }
    if (completed < months) {
      this.rememberApplied(commandId, {
        fingerprint,
        monthsRequested: months,
        monthsCompleted: completed,
        revisionAfter: revision,
      });
      const result: CommandResult = {
        status: 'cancelled',
        commandId,
        revision,
        monthsCompleted: completed,
        monthsRequested: months,
      };
      this.send({ type: 'commandResult', result });
      return;
    }

    this.rememberApplied(commandId, {
      fingerprint,
      monthsRequested: months,
      monthsCompleted: months,
      revisionAfter: revision,
    });
    const result: CommandResult = {
      status: 'applied',
      commandId,
      revision,
      duplicate: false,
      monthsAdvanced: months,
      monthsCompleted: completed,
      events,
    };
    this.send({ type: 'commandResult', result });
  }

  private commandIdOf(input: unknown): string {
    if (typeof input === 'object' && input !== null && 'commandId' in input) {
      const value = (input as { commandId: unknown }).commandId;
      if (typeof value === 'string') return value.slice(0, MAX_COMMAND_ID_LENGTH);
    }
    return 'invalid';
  }

  /** Read-only access for diagnostics and tests; never exposed to the UI. */
  get snapshotHash(): string | null {
    return this.state ? hashWorldState(this.state) : null;
  }
}
