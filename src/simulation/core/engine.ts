import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import {
  CommandRejection,
  commandFingerprint,
  commandSchema,
  type Command,
  type CommandResult,
} from './commands';
import { deepFreeze } from './freeze';
import { hashCanonical } from './hash';
import { compareStableIds, formatSequenceId } from './ids';
import { InvariantError, assertWorldInvariants } from './invariants';
import { findContentRegistry } from './registry';
import { progressM1Month } from '../characters/monthly';
import { applyM2Command } from '../characters/m2Lifecycle';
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

type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;

function appendEvent(draft: WorldState, input: EventInput): WorldEvent {
  draft.eventSequence += 1;
  const event = {
    ...input,
    id: eventIdSchema.parse(formatSequenceId('evt', draft.eventSequence)),
    sequence: draft.eventSequence,
  } as WorldEvent;
  draft.events.push(event);
  if (draft.events.length > MAX_EVENTS) {
    draft.events.shift();
    draft.diagnostics.eventsDropped += 1;
  }
  return event;
}

function tickOneMonth(draft: WorldState, rng: RngStreams): WorldEvent {
  const nextMonthIndex = draft.clock.monthIndex + 1;
  if (nextMonthIndex > MAX_MONTH_INDEX) {
    throw new CalendarOverflowError();
  }

  draft.clock.monthIndex = nextMonthIndex;
  draft.tickCount += 1;
  for (const character of draft.characters ?? []) character.ageMonths = nextMonthIndex - character.birthMonthIndex;

  const pulse = rng.nextInt(PULSE_STREAM, 10_000);
  draft.diagnostics.lastPulse = pulse;

  const calendar = monthIndexToCalendar(nextMonthIndex);
  if ((draft.characters?.length ?? 0) > 0) {
    return appendEvent(draft, {
      eventFormatVersion: 1,
      monthIndex: nextMonthIndex,
      type: 'month_advanced',
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      payload: { year: calendar.year, month: calendar.month, pulse },
    });
  }
  return appendEvent(draft, {
    monthIndex: nextMonthIndex,
    type: 'month_advanced',
    payload: { year: calendar.year, month: calendar.month, pulse },
  });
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

  try {
    assertWorldInvariants(state);
  } catch (error) {
    if (error instanceof InvariantError) {
      return rejected(state, command.commandId, 'INVARIANT_VIOLATION', error.message);
    }
    return rejected(state, command.commandId, 'INTERNAL_ERROR', error instanceof Error ? error.message : 'Unknown engine failure');
  }

  const draft = structuredClone(state) as WorldState;
  const rng = RngStreams.fromSnapshot(draft.rng);
  const produced: WorldEvent[] = [];
  const monthsRequested = command.kind === 'advance' ? command.payload.months : 0;
  let monthsCompleted = 0;
  let interruption: { eventId: string } | null = null;
  const record = (input: EventInput): WorldEvent => {
    const appended = appendEvent(draft, input);
    produced.push(structuredClone(appended));
    return appended;
  };

  try {
    if (command.kind === 'advance') {
      for (let month = 0; month < command.payload.months; month += 1) {
        const focusedAtMonthStart = draft.focusCharacterId;
        const characters = draft.characters ?? [];
        const idleAtStart = new Set(characters
          .filter((character) => character.activeActivityId === null)
          .map((character) => character.characterId));
        produced.push(structuredClone(tickOneMonth(draft, rng)));
        if (characters.length > 0) {
          const content = findContentRegistry(draft.content.hash)?.m1Content();
          if (!content) throw new Error('M1_CONTENT_UNAVAILABLE');
          progressM1Month(draft, content, rng, idleAtStart, record);
        }
        monthsCompleted += 1;
        // `important-events` commits the focused character's death month, then
        // stops the advance before the next month begins.
        if (command.payload.interruptionPolicy === 'important-events' && focusedAtMonthStart !== null) {
          const deathEventId = focusedDeathEventId(draft, focusedAtMonthStart, draft.clock.monthIndex);
          if (deathEventId !== null) {
            interruption = { eventId: deathEventId };
            break;
          }
        }
      }
      draft.revision += monthsCompleted;
      commitCommand(draft, command.commandId, fingerprint, monthsCompleted);
    } else {
      const content = findContentRegistry(draft.content.hash)?.m1Content() ?? null;
      applyM2Command(draft, rng, command, content, record);
      draft.revision += 1;
      commitCommand(draft, command.commandId, fingerprint, 0);
    }

    draft.rng = rng.snapshot();
    assertWorldInvariants(draft);
  } catch (error) {
    if (error instanceof CommandRejection) {
      return rejected(state, command.commandId, error.code, error.message);
    }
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

  if (interruption) {
    return {
      result: {
        status: 'interrupted',
        commandId: command.commandId,
        revision: draft.revision,
        monthsCompleted,
        monthsRequested,
        pauseReason: 'FOCUSED_CHARACTER_DIED',
        eventId: interruption.eventId,
        events: produced,
      },
      state: draft,
    };
  }

  return {
    result: {
      status: 'applied',
      commandId: command.commandId,
      revision: draft.revision,
      duplicate: false,
      monthsAdvanced: monthsCompleted,
      monthsCompleted,
      events: produced,
    },
    state: draft,
  };
}

/**
 * Finds the `character_died` event for the character focused at the start of a
 * committed month. The event is appended last in its death cleanup, so the
 * rolling window still holds it whenever the month emitted it.
 */
function focusedDeathEventId(draft: WorldState, characterId: string, monthIndex: number): string | null {
  for (let index = draft.events.length - 1; index >= 0; index -= 1) {
    const event = draft.events[index]!;
    if (event.monthIndex !== monthIndex) return null;
    if (event.type === 'character_died' && event.payload.characterId === characterId) return event.id;
  }
  return null;
}

function commitCommand(draft: WorldState, commandId: string, fingerprint: string, monthsAdvanced: number): void {
  draft.commandLog.push({
    commandId: commandId as CommandId,
    fingerprint,
    revisionAfter: draft.revision,
    monthsAdvanced,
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
    case 'character_roster': {
      const birthTemplates = findContentRegistry(state.content.hash)?.m1Content()?.characterTemplates ?? [];
      return {
        kind: 'character_roster',
        value: deepFreeze({
          revision: state.revision,
          focusCharacterId: state.focusCharacterId,
          birthOptions: birthTemplates
            .map((template) => ({
              templateId: template.templateId,
              locationIds: [...template.initialLocationIds].sort(compareStableIds),
            }))
            .sort((a, b) => compareStableIds(a.templateId, b.templateId)),
          characters: [...state.characters].sort((a, b) => compareStableIds(a.characterId, b.characterId)).map((character) => ({
            characterId: character.characterId,
            templateId: character.templateId,
            status: character.status,
            deathMonthIndex: character.deathMonthIndex,
            ageMonths: character.ageMonths,
            locationId: character.locationId,
            skillIds: Object.keys(character.skills).sort(compareStableIds),
            openGoalCount: state.goals.filter((goal) => goal.actorId === character.characterId && goal.status === 'open').length,
            activeActivityKind: state.activities.find((activity) => activity.activityId === character.activeActivityId)?.kind ?? null,
            lastDecisionMonth: character.lastDecision?.monthIndex ?? null,
          })),
        }),
      };
    }
    case 'character_inspector': {
      const character = state.characters.find((item) => item.characterId === query.payload.characterId);
      if (!character) {
        return { kind: 'character_inspector', value: deepFreeze({ error: 'CHARACTER_NOT_FOUND', characterId: query.payload.characterId }) };
      }
      const characterId = character.characterId;
      return {
        kind: 'character_inspector',
        value: deepFreeze(structuredClone({
          revision: state.revision,
          focusCharacterId: state.focusCharacterId,
          character,
          goals: state.goals.filter((goal) => goal.actorId === characterId),
          activity: state.activities.find((item) => item.activityId === character.activeActivityId) ?? null,
          lastDecision: character.lastDecision,
          recentDecisions: character.recentDecisionIds,
          parentage: state.parentage.filter((record) =>
            record.childId === characterId ||
            record.biologicalParentIds.includes(characterId) ||
            record.socialParentIds.includes(characterId)),
          relationships: state.relationships.filter((edge) => edge.fromId === characterId || edge.toId === characterId),
          mentorLinks: state.mentorLinks.filter((link) => link.teacherId === characterId || link.learnerId === characterId),
          completedTeachings: state.completedTeachings.filter((record) => record.teacherId === characterId || record.learnerId === characterId),
          memories: state.memories.filter((memory) => memory.ownerId === characterId),
          history: state.events.filter((event) => eventInvolves(event, characterId)),
        })),
      };
    }
  }
}

/**
 * True when an objective event names the character, either through its sorted
 * participant list or a payload field from the event contract. Legacy events
 * carry no participant list, so payload ids are checked in both formats.
 */
function eventInvolves(event: WorldEvent, characterId: string): boolean {
  const participants = (event as { participants?: readonly string[] }).participants;
  if (participants?.includes(characterId)) return true;
  const payload = event.payload as Record<string, unknown>;
  for (const field of ['characterId', 'childId', 'teacherId', 'learnerId', 'fromId', 'toId', 'previousId', 'currentId']) {
    if (payload[field] === characterId) return true;
  }
  return false;
}
