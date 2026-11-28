import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import {
  commandFingerprint,
  commandSchema,
  type Command,
  type CommandResult,
} from './commands';
import { deepFreeze } from './freeze';
import { hashCanonical } from './hash';
import { formatSequenceId } from './ids';
import { InvariantError, assertWorldInvariants } from './invariants';
import type { Query, QueryResult } from './queries';
import { RngStreams } from './rng';
import {
  MAX_COMMAND_LOG,
  MAX_EVENTS,
  eventIdSchema,
  type CommandId,
  type WorldEvent,
  type WorldState,
} from './types';

const PULSE_STREAM = 'world.pulse';

class CalendarOverflowError extends Error {
  constructor() {
    super('The world calendar cannot advance beyond Year 9999, Month 12');
    this.name = 'CalendarOverflowError';
  }
}

export interface CommandOutcome {
  readonly result: CommandResult;
  readonly state: WorldState;
}

function rejected(
  state: WorldState,
  commandId: string,
  code: Extract<CommandResult, { status: 'rejected' }>['code'],
  message: string,
): CommandOutcome {
  return {
    result: { status: 'rejected', commandId, revision: state.revision, code, message },
    state,
  };
}

function commandIdOf(input: unknown): string {
  if (typeof input === 'object' && input !== null && 'commandId' in input) {
    const value = (input as { commandId: unknown }).commandId;
    if (typeof value === 'string') return value;
  }
  return 'invalid';
}

function formatIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function tickOneMonth(draft: WorldState, rng: RngStreams): WorldEvent {
  const nextMonthIndex = draft.clock.monthIndex + 1;
  if (nextMonthIndex > MAX_MONTH_INDEX) {
    throw new CalendarOverflowError();
  }

  draft.clock.monthIndex = nextMonthIndex;
  draft.tickCount += 1;
  draft.eventSequence += 1;

  const pulse = rng.nextInt(PULSE_STREAM, 10_000);
  draft.diagnostics.lastPulse = pulse;

  const calendar = monthIndexToCalendar(nextMonthIndex);
  const event: WorldEvent = {
    id: eventIdSchema.parse(formatSequenceId('evt', draft.eventSequence)),
    monthIndex: nextMonthIndex,
    sequence: draft.eventSequence,
    type: 'month_advanced',
    payload: { year: calendar.year, month: calendar.month, pulse },
  };

  draft.events.push(event);
  if (draft.events.length > MAX_EVENTS) {
    draft.events.shift();
    draft.diagnostics.eventsDropped += 1;
  }
  return event;
}

/**
 * Applies one command to the authoritative state in a copy-on-write
 * transaction. Any validation, overflow or invariant failure returns the
 * original state reference untouched.
 */
export function executeCommand(state: WorldState, input: unknown): CommandOutcome {
  const parsed = commandSchema.safeParse(input);
  if (!parsed.success) {
    return rejected(
      state,
      commandIdOf(input),
      'INVALID_COMMAND',
      `Command failed schema validation: ${formatIssues(parsed.error.issues)}`,
    );
  }
  const command: Command = parsed.data;
  const fingerprint = commandFingerprint(command);

  const existing = state.commandLog.find((entry) => entry.commandId === command.commandId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return rejected(
        state,
        command.commandId,
        'COMMAND_ID_REUSED',
        'This command id was already used with a different payload',
      );
    }
    return {
      result: {
        status: 'duplicate',
        commandId: command.commandId,
        revision: state.revision,
        duplicate: true,
        monthsAdvanced: existing.monthsAdvanced,
        monthsCompleted: existing.monthsAdvanced,
      },
      state,
    };
  }

  if (command.expectedRevision !== state.revision) {
    return rejected(
      state,
      command.commandId,
      'STALE_REVISION',
      `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`,
    );
  }
  if (command.actorId !== state.controllerId) {
    return rejected(
      state,
      command.commandId,
      'UNAUTHORIZED_ACTOR',
      'The acting character is not the world controller',
    );
  }

  const draft = structuredClone(state) as WorldState;
  const rng = RngStreams.fromSnapshot(draft.rng);
  const produced: WorldEvent[] = [];

  try {
    for (let month = 0; month < command.payload.months; month += 1) {
      produced.push(structuredClone(tickOneMonth(draft, rng)));
    }

    draft.rng = rng.snapshot();
    draft.revision += command.payload.months;
    draft.commandLog.push({
      commandId: command.commandId as CommandId,
      fingerprint,
      revisionAfter: draft.revision,
      monthsAdvanced: command.payload.months,
    });
    // Shortcut: the journal is a bounded idempotency window, not a replay log.
    // Evicting the oldest entries keeps state and saves from growing without
    // limit. Replaying an evicted id is safe because a command id is only
    // reused at a revision that already advanced past the evicted entry, and
    // caller ids derived from (world, revision, months) keep that true. A
    // replayable journal is deferred with the autosave/journal work.
    if (draft.commandLog.length > MAX_COMMAND_LOG) {
      draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
    }

    assertWorldInvariants(draft);
  } catch (error) {
    if (error instanceof CalendarOverflowError) {
      return rejected(state, command.commandId, 'CALENDAR_OVERFLOW', error.message);
    }
    if (error instanceof InvariantError) {
      return rejected(state, command.commandId, 'INVARIANT_VIOLATION', error.message);
    }
    return rejected(
      state,
      command.commandId,
      'INTERNAL_ERROR',
      error instanceof Error ? error.message : 'Unknown engine failure',
    );
  }

  return {
    result: {
      status: 'applied',
      commandId: command.commandId,
      revision: draft.revision,
      duplicate: false,
      monthsAdvanced: command.payload.months,
      monthsCompleted: command.payload.months,
      events: produced,
    },
    state: draft,
  };
}

export function runQuery(state: WorldState, query: Query): QueryResult {
  switch (query.kind) {
    case 'world_summary': {
      const calendar = monthIndexToCalendar(state.clock.monthIndex);
      return {
        kind: 'world_summary',
        value: deepFreeze({
          worldId: state.worldId,
          seed: state.seed,
          controllerId: state.controllerId,
          revision: state.revision,
          monthIndex: state.clock.monthIndex,
          calendar: {
            year: calendar.year,
            month: calendar.month,
            label: `Year ${calendar.year}, Month ${calendar.month}`,
          },
          tickCount: state.tickCount,
          engineVersion: state.engineVersion,
          contentHash: state.content.hash,
          lastPulse: state.diagnostics.lastPulse,
          eventCount: state.events.length,
          eventsDropped: state.diagnostics.eventsDropped,
          hash: hashCanonical(state),
        }),
      };
    }
    case 'recent_events': {
      const events = state.events.slice(-query.payload.limit);
      return {
        kind: 'recent_events',
        value: deepFreeze(structuredClone(events)),
      };
    }
    case 'snapshot': {
      return {
        kind: 'snapshot',
        value: deepFreeze({
          state: structuredClone(state),
          hash: hashCanonical(state),
        }),
      };
    }
  }
}
