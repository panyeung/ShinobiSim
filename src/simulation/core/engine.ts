import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import {
  CommandRejection,
  commandFingerprint,
  commandSchema,
  m3CommandSchema,
  type Command,
  type CommandResult,
  type M3PublicCommand,
  type M3RejectionCode,
} from './commands';
import { deepFreeze } from './freeze';
import { hashCanonical } from './hash';
import { compareStableIds, formatSequenceId } from './ids';
import { InvariantError, assertWorldInvariants } from './invariants';
import { checkM3EventBudget, type M3BudgetEmission } from './m3Budget';
import { applyEconomyOperations } from '../economy';
import { findContentRegistry } from './registry';
import { progressM1Month } from '../characters/monthly';
import { applyM2Command } from '../characters/m2Lifecycle';
import { authorizePoliticsCommand } from '../politics/authority';
import { revokePoliticsDelegation, setPoliticsDelegation } from '../politics/delegation';
import { politicsParticipants } from '../politics/events';
import { createContract } from '../contracts';
import type { Query, QueryResult } from './queries';
import { RngStreams } from './rng';
import {
  MAX_COMMAND_LOG,
  MAX_EVENTS,
  eventIdSchema,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  type CommandId,
  type AnyWorldEvent,
  type M3EntityRef,
  type M3WorldEvent,
  type M3WorldState,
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

export interface M3ArchiveBudgetContext {
  readonly worldId: string;
  readonly headRevision: number;
  readonly budget: {
    readonly monthIndex: number;
    readonly targetMonthStatus: 'current' | 'next';
    readonly legacyEventCount: number;
    readonly emissions: readonly M3BudgetEmission[];
    readonly activeContractIdsAtMonthEntry: readonly string[];
    readonly ledgerEntryCount: number;
    readonly retainedLedgerSuffixCount: number;
  };
}

export type M3CommandResult =
  | { readonly status: 'applied'; readonly commandId: string; readonly revision: number; readonly duplicate: false; readonly events: AnyWorldEvent[] }
  | { readonly status: 'duplicate'; readonly commandId: string; readonly revision: number; readonly duplicate: true }
  | { readonly status: 'rejected'; readonly commandId: string; readonly revision: number; readonly code: M3RejectionCode; readonly message: string };

export interface M3CommandOutcome {
  readonly result: M3CommandResult;
  readonly state: M3WorldState;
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

/** Applies one public M3 command against a revision-bound archive budget snapshot. */
export function executeM3Command(
  state: M3WorldState,
  input: unknown,
  archive: M3ArchiveBudgetContext,
): M3CommandOutcome {
  const inputCommandId = commandIdOf(input);
  const parsed = m3CommandSchema.safeParse(input);
  if (!parsed.success) return rejectM3(state, inputCommandId, 'INVALID_COMMAND', formatIssues(parsed.error.issues));
  const command: M3PublicCommand = parsed.data;
  const fingerprint = commandFingerprint(command);

  const existing = state.commandLog.find((entry) => entry.commandId === command.commandId);
  if (existing) {
    return existing.fingerprint === fingerprint
      ? {
          result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
          state,
        }
      : rejectM3(state, command.commandId, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
  }
  if (command.expectedRevision !== state.revision) {
    return rejectM3(state, command.commandId, 'STALE_REVISION', `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`);
  }
  if (command.actorId !== state.controllerId) {
    return rejectM3(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The command envelope is not authorized by the world controller');
  }
  const validState = m3WorldStateSchema.safeParse(state);
  if (!validState.success) {
    return rejectM3(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(validState.error.issues));
  }
  const authorization = authorizePoliticsCommand({
    politics: state.politics,
    characters: state.characters,
    actingCharacterId: command.payload.actingCharacterId,
    monthIndex: state.clock.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return rejectM3(state, command.commandId, authorization.code, 'The acting character is not the living controlled character');
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== state.clock.monthIndex
    || archive.budget.targetMonthStatus !== 'current') {
    return rejectM3(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'Archive budget context is stale or does not cover the current month');
  }
  if (archive.budget.retainedLedgerSuffixCount !== state.economy.ledger.length
    || archive.budget.ledgerEntryCount !== state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length) {
    return rejectM3(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'Archive ledger counts do not match the supplied state');
  }

  const characterView = state.characters.map(({ characterId, status, birthMonthIndex }) => ({
    characterId, status, birthMonthIndex,
  }));
  let politics = state.politics;
  let economy = state.economy;
  let contracts = state.contracts;
  let eventDrafts: M3WorldEventDraft[];
  if (command.kind === 'create_contract') {
    const created = createContract({
      state,
      commandId: command.commandId,
      commandExecutionId: command.commandId,
      actingCharacterId: command.payload.actingCharacterId,
      issuerAccountId: command.payload.issuerAccountId,
      objective: command.payload.objective,
      deadlineMonthIndex: command.payload.deadlineMonthIndex,
      monthIndex: state.clock.monthIndex,
      rewardResourceId: command.payload.rewardResourceId,
      rewardQuantity: command.payload.rewardQuantity,
    });
    if (!created.ok) {
      const code: M3RejectionCode = created.code === 'ACTIVE_CONTRACT_CAP'
        || created.code === 'OFFICE_PERMISSION_DENIED'
        || created.code === 'CONTROLLED_ACTOR_MISMATCH'
        ? created.code
        : 'INVALID_COMMAND';
      return rejectM3(state, command.commandId, code, `Contract creation rejected: ${created.code}`);
    }
    const issuerAccount = state.economy.accounts.find((account) => account.accountId === created.contract.issuerAccountId)!;
    const escrow = applyEconomyOperations({
      state: economy,
      monthIndex: state.clock.monthIndex,
      historyComplete: true,
      operations: [created.economyOperation],
    });
    if (!escrow.ok) {
      const code: M3RejectionCode = escrow.code === 'BUDGET_HISTORY_INCOMPLETE' || escrow.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? escrow.code
        : escrow.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
      return rejectM3(state, command.commandId, code, `Economy rejected contract escrow: ${escrow.code}`);
    }
    economy = escrow.state;
    contracts = [...state.contracts, created.contract];
    const objective = created.contract.objective;
    const destination = objective.kind === 'deliver_resource'
      ? state.economy.accounts.find((account) => account.accountId === objective.destinationAccountId)
      : undefined;
    eventDrafts = [{
      type: created.event.type,
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: created.contract.issuerCharacterId },
        { kind: 'office', id: created.contract.issuerOfficeId },
        ...(issuerAccount.kind === 'settlement'
          ? [{ kind: 'settlement' as const, id: issuerAccount.settlementId }]
          : []),
        { kind: 'account', id: created.contract.issuerAccountId },
        { kind: 'account', id: created.contract.escrowAccountId },
        { kind: 'contract', id: created.contract.contractId },
        ...(objective.kind === 'deliver_resource' && destination?.kind === 'settlement'
          ? [
              { kind: 'account' as const, id: destination.accountId },
              { kind: 'settlement' as const, id: destination.settlementId },
            ]
          : objective.kind === 'reach_province'
            ? [{ kind: 'province' as const, id: objective.targetProvinceId }]
            : []),
      ),
      payload: created.event.payload,
    }];
  } else if (command.kind === 'set_delegation') {
    const transition = setPoliticsDelegation({
        politics: state.politics,
        characters: characterView,
        monthIndex: state.clock.monthIndex,
        actingCharacterId: command.payload.actingCharacterId,
        officeId: command.payload.officeId,
        delegateId: command.payload.delegateId,
        permissions: command.payload.permissions,
        expiresMonthIndex: command.payload.expiresMonthIndex,
      });
    if (!transition.ok) return rejectM3(state, command.commandId, transition.code, 'The politics command was rejected');
    politics = transition.politics;
    eventDrafts = [...transition.events];
  } else if (command.kind === 'revoke_delegation') {
    const transition = revokePoliticsDelegation({
          politics: state.politics,
          characters: characterView,
          monthIndex: state.clock.monthIndex,
          actingCharacterId: command.payload.actingCharacterId,
          delegationId: command.payload.delegationId,
        });
    if (!transition.ok) return rejectM3(state, command.commandId, transition.code, 'The politics command was rejected');
    politics = transition.politics;
    eventDrafts = [...transition.events];
  } else if (command.kind === 'transfer_resources') {
    if (command.payload.contractId !== undefined) {
      return rejectM3(state, command.commandId, 'INVALID_COMMAND', 'Contract-linked delivery requires the contract transition');
    }
    const source = state.economy.accounts.find((account) => account.accountId === command.payload.sourceAccountId);
    if (!source || source.kind !== 'settlement') {
      return rejectM3(state, command.commandId, 'INVALID_COMMAND', 'Transfer source must be a settlement account');
    }
    const debitAuthorization = authorizePoliticsCommand({
      politics: state.politics,
      characters: state.characters,
      actingCharacterId: command.payload.actingCharacterId,
      monthIndex: state.clock.monthIndex,
      mode: 'public',
      requiredPermission: `account.spend:${source.settlementId}`,
    });
    if (!debitAuthorization.ok) return rejectM3(state, command.commandId, debitAuthorization.code, 'The acting character lacks source-settlement debit authority');
    const result = applyEconomyOperations({
      state: state.economy,
      monthIndex: state.clock.monthIndex,
      historyComplete: true,
      operations: [{
        kind: 'transfer_resources',
        sourceAccountId: command.payload.sourceAccountId,
        destinationAccountId: command.payload.destinationAccountId,
        resourceId: command.payload.resourceId,
        quantity: command.payload.quantity,
        commandExecutionId: command.commandId,
      }],
    });
    if (!result.ok) {
      const code = result.code === 'BUDGET_HISTORY_INCOMPLETE' || result.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? result.code
        : result.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
      return rejectM3(state, command.commandId, code, `Economy rejected transfer: ${result.code}`);
    }
    const transfer = result.transfers[0]!;
    const destination = state.economy.accounts.find((account) => account.accountId === transfer.destinationAccountId)!;
    if (destination.kind !== 'settlement') return rejectM3(state, command.commandId, 'INVALID_COMMAND', 'Transfer destination must be a settlement account');
    economy = result.state;
    eventDrafts = [{
      type: 'resources_transferred',
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: command.payload.actingCharacterId },
        { kind: 'account', id: transfer.sourceAccountId },
        { kind: 'settlement', id: source.settlementId },
        { kind: 'account', id: transfer.destinationAccountId },
        { kind: 'settlement', id: destination.settlementId },
      ),
      payload: {
        sourceAccountId: transfer.sourceAccountId,
        destinationAccountId: transfer.destinationAccountId,
        resourceId: transfer.resourceId,
        requested: transfer.requested,
        transferred: transfer.transferred,
        shortfall: transfer.shortfall,
        contractId: null,
        deliveryId: null,
        receiptFingerprint: null,
      },
    }];
  } else {
    return rejectM3(state, command.commandId, 'INVALID_COMMAND', `M3 command ${command.kind} is not wired yet`);
  }

  const emissions: M3BudgetEmission[] = eventDrafts.map((event) => ({
    budgetClass: event.budgetClass,
    source: 'public_command',
    commandExecutionId: command.commandId,
    contractId: null,
    settlementId: null,
  }));
  const budget = checkM3EventBudget({
    monthIndex: state.clock.monthIndex,
    historyComplete: true,
    legacyEventCount: archive.budget.legacyEventCount,
    activeContractIdsAtMonthEntry: archive.budget.activeContractIdsAtMonthEntry,
    emissions: [...archive.budget.emissions, ...emissions],
  });
  if (!budget.ok) return rejectM3(state, command.commandId, budget.code, 'The command exceeds the verified M3 month budget');

  const draft = structuredClone(state);
  draft.politics = politics;
  draft.economy = economy;
  draft.contracts = contracts;
  const events = eventDrafts.map((event) => appendM3Event(draft, event, command.commandId));
  draft.currentMonthEventCount += events.length;
  draft.currentMonthCommandExecutionIds = [...new Set([
    ...draft.currentMonthCommandExecutionIds,
    command.commandId,
  ])].sort(compareStableIds);
  draft.revision += 1;
  draft.commandLog.push({
    commandId: command.commandId as CommandId,
    fingerprint,
    revisionAfter: draft.revision,
    monthsAdvanced: 0,
  });
  if (draft.commandLog.length > MAX_COMMAND_LOG) {
    draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
  }
  try {
    m3WorldStateSchema.parse(draft);
  } catch (error) {
    return rejectM3(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M3 state');
  }
  return {
    result: { status: 'applied', commandId: command.commandId, revision: draft.revision, duplicate: false, events },
    state: draft,
  };
}

function rejectM3(
  state: M3WorldState,
  commandId: string,
  code: M3RejectionCode,
  message: string,
): M3CommandOutcome {
  return { result: { status: 'rejected', commandId, revision: state.revision, code, message }, state };
}

function appendM3Event(
  state: M3WorldState,
  input: M3WorldEventDraft,
  commandExecutionId: string,
): M3WorldEvent {
  const sequence = state.eventSequence + 1;
  const event = m3ArchiveEventSchema.parse({
    ...input,
    eventFormatVersion: 3,
    id: eventIdSchema.parse(formatSequenceId('evt', sequence)),
    monthIndex: state.clock.monthIndex,
    sequence,
    participants: politicsParticipants(...input.participants),
    causalRefs: [],
    visibility: 'objective',
    commandExecutionId: input.budgetClass === 'public_command' ? commandExecutionId : null,
  }) as M3WorldEvent;
  state.eventSequence = sequence;
  state.events.push(event);
  if (state.events.length > MAX_EVENTS) {
    state.events.shift();
    state.diagnostics.eventsDropped += 1;
  }
  return event;
}

type M3WorldEventDraft = {
  readonly type: string;
  readonly budgetClass: M3BudgetEmission['budgetClass'];
  readonly participants: readonly M3EntityRef[];
  readonly payload: object;
};
