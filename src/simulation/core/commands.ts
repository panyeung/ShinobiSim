import { z } from 'zod';

import { hashCanonical } from './hash';
import {
  MAX_MONTHS_PER_COMMAND,
  actorIdSchema,
  commandIdSchema,
  type WorldEvent,
} from './types';

/** An outer advance id plus its longest legal subcommand suffix (`#600`). */
export const MAX_ADVANCE_COMMAND_ID_LENGTH = 156;

const commandEnvelope = {
  actorId: actorIdSchema,
  expectedRevision: z.number().int().min(0),
};

const PAYLOAD_ID = z.string().min(1).max(64);

export const advanceCommandSchema = z
  .object({
    commandId: commandIdSchema.refine(
      (commandId) => commandId.length <= MAX_ADVANCE_COMMAND_ID_LENGTH,
      `advance command id must not exceed ${MAX_ADVANCE_COMMAND_ID_LENGTH} characters`,
    ),
    ...commandEnvelope,
    kind: z.literal('advance'),
    payload: z
      .object({
        months: z.number().int().min(1).max(MAX_MONTHS_PER_COMMAND),
        interruptionPolicy: z.enum(['none', 'important-events']),
      })
      .strict(),
  })
  .strict();

export const createBirthCommandSchema = z
  .object({
    commandId: commandIdSchema,
    ...commandEnvelope,
    kind: z.literal('create_birth'),
    payload: z
      .object({
        templateId: PAYLOAD_ID,
        locationId: PAYLOAD_ID,
        biologicalParentIds: z.array(actorIdSchema).max(64),
        socialParentIds: z.array(actorIdSchema).max(64),
      })
      .strict(),
  })
  .strict();

export const startTeachingCommandSchema = z
  .object({
    commandId: commandIdSchema,
    ...commandEnvelope,
    kind: z.literal('start_teaching'),
    payload: z
      .object({
        teacherId: actorIdSchema,
        learnerId: actorIdSchema,
        skillId: PAYLOAD_ID,
      })
      .strict(),
  })
  .strict();

export const setFocusCommandSchema = z
  .object({
    commandId: commandIdSchema,
    ...commandEnvelope,
    kind: z.literal('set_focus'),
    payload: z.object({ characterId: actorIdSchema.nullable() }).strict(),
  })
  .strict();

export const commandSchema = z.discriminatedUnion('kind', [
  advanceCommandSchema,
  createBirthCommandSchema,
  startTeachingCommandSchema,
  setFocusCommandSchema,
]);

export type Command = z.infer<typeof commandSchema>;
export type AdvanceCommand = z.infer<typeof advanceCommandSchema>;
export type CreateBirthCommand = z.infer<typeof createBirthCommandSchema>;
export type StartTeachingCommand = z.infer<typeof startTeachingCommandSchema>;
export type SetFocusCommand = z.infer<typeof setFocusCommandSchema>;
export type M2Command = CreateBirthCommand | StartTeachingCommand | SetFocusCommand;

/**
 * Intent fingerprint for idempotency. The expected revision is a precondition,
 * not intent, so a retried command still deduplicates after other writes.
 */
export function commandFingerprint(command: Command): string {
  return hashCanonical({
    actorId: command.actorId,
    kind: command.kind,
    payload: command.payload,
  });
}

export type RejectionCode =
  | 'INVALID_COMMAND'
  | 'STALE_REVISION'
  | 'UNAUTHORIZED_ACTOR'
  | 'COMMAND_ID_REUSED'
  | 'CALENDAR_OVERFLOW'
  | 'INVARIANT_VIOLATION'
  | 'BUSY'
  | 'INTERNAL_ERROR'
  | 'UNKNOWN_CHARACTER'
  | 'UNKNOWN_TEMPLATE'
  | 'UNKNOWN_LOCATION'
  | 'LOCATION_NOT_ALLOWED'
  | 'INVALID_PARENTAGE'
  | 'PARENT_DECEASED'
  | 'PARENT_TOO_YOUNG'
  | 'CHARACTER_CAP'
  | 'BIRTH_MONTH_CAP'
  | 'CHARACTER_DECEASED'
  | 'ACTORS_NOT_DISTINCT'
  | 'CHARACTER_BUSY'
  | 'CHARACTERS_NOT_COLOCATED'
  | 'UNKNOWN_SKILL'
  | 'TEACHER_SKILL_UNREGISTERED'
  | 'TEACHER_SKILL_BELOW_THRESHOLD'
  | 'LEARNER_SKILL_UNREGISTERED'
  | 'LEARNER_GOAL_MISSING'
  | 'FOCUS_TARGET_DECEASED'
  | 'FOCUS_ALREADY_SET';

/** A validated command that the domain layer refused before mutating state. */
export class CommandRejection extends Error {
  readonly code: RejectionCode;

  constructor(code: RejectionCode, message: string) {
    super(message);
    this.name = 'CommandRejection';
    this.code = code;
  }
}

export interface AppliedCommandResult {
  readonly status: 'applied';
  readonly commandId: string;
  readonly revision: number;
  readonly duplicate: false;
  readonly monthsAdvanced: number;
  readonly monthsCompleted: number;
  readonly events: WorldEvent[];
}

export interface DuplicateCommandResult {
  readonly status: 'duplicate';
  readonly commandId: string;
  readonly revision: number;
  readonly duplicate: true;
  readonly monthsAdvanced: number;
  readonly monthsCompleted: number;
}

export interface CancelledCommandResult {
  readonly status: 'cancelled';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
}

export interface InterruptedCommandResult {
  readonly status: 'interrupted';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
  readonly pauseReason: 'FOCUSED_CHARACTER_DIED';
  readonly eventId: string;
  readonly events: WorldEvent[];
}

export interface RejectedCommandResult {
  readonly status: 'rejected';
  readonly commandId: string;
  readonly revision: number;
  readonly code: RejectionCode;
  readonly message: string;
  /** Committed months before the failing month, when a worker advance fails mid-run. */
  readonly monthsCompleted?: number;
  readonly monthsRequested?: number;
}

export type CommandResult =
  | AppliedCommandResult
  | DuplicateCommandResult
  | CancelledCommandResult
  | InterruptedCommandResult
  | RejectedCommandResult;
