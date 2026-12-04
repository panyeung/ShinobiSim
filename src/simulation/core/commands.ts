import { z } from 'zod';

import { hashCanonical } from './hash';
import { compareStableIds } from './ids';
import {
  MAX_MONTHS_PER_COMMAND,
  actorIdSchema,
  commandIdSchema,
  m3ResourceIdSchema,
  type WorldEvent,
} from './types';
import { MAX_MONTH_INDEX } from './clock';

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

const m3CommandEnvelope = {
  commandId: commandIdSchema,
  ...commandEnvelope,
};
const m3PayloadId = z.string().min(1).max(64);
const m3Amount = z.number().int().min(1).max(1_000_000_000);
const m3Permission = z.string().regex(/^(?:account\.spend|contract\.issue):[a-z][a-z0-9:-]{0,63}$/);
const m3ContractObjective = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reach_province'), targetProvinceId: m3PayloadId }).strict(),
  z.object({ kind: z.literal('deliver_resource'), resourceId: m3ResourceIdSchema, quantity: m3Amount, destinationAccountId: m3PayloadId }).strict(),
]);

export const m3CommandSchema = z.discriminatedUnion('kind', [
  z.object({ ...m3CommandEnvelope, kind: z.literal('start_travel'), payload: z.object({ actingCharacterId: actorIdSchema, contractId: m3PayloadId }).strict() }).strict(),
  z.object({
    ...m3CommandEnvelope,
    kind: z.literal('create_contract'),
    payload: z.object({
      actingCharacterId: actorIdSchema,
      issuerAccountId: m3PayloadId,
      objective: m3ContractObjective,
      deadlineMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
      rewardResourceId: m3ResourceIdSchema,
      rewardQuantity: m3Amount,
    }).strict(),
  }).strict(),
  z.object({ ...m3CommandEnvelope, kind: z.literal('accept_contract'), payload: z.object({ actingCharacterId: actorIdSchema, contractId: m3PayloadId }).strict() }).strict(),
  z.object({
    ...m3CommandEnvelope,
    kind: z.literal('transfer_resources'),
    payload: z.object({
      actingCharacterId: actorIdSchema,
      sourceAccountId: m3PayloadId,
      destinationAccountId: m3PayloadId,
      resourceId: m3ResourceIdSchema,
      quantity: m3Amount,
      contractId: m3PayloadId.optional(),
      deliveryId: m3PayloadId.optional(),
    }).strict().superRefine((payload, context) => {
      if ((payload.contractId === undefined) !== (payload.deliveryId === undefined)) {
        context.addIssue({ code: 'custom', path: ['deliveryId'], message: 'Contract-linked delivery requires both contractId and deliveryId' });
      }
    }),
  }).strict(),
  z.object({ ...m3CommandEnvelope, kind: z.literal('cancel_contract'), payload: z.object({ actingCharacterId: actorIdSchema, contractId: m3PayloadId }).strict() }).strict(),
  z.object({
    ...m3CommandEnvelope,
    kind: z.literal('set_delegation'),
    payload: z.object({
      actingCharacterId: actorIdSchema,
      officeId: m3PayloadId,
      delegateId: actorIdSchema,
      permissions: z.array(m3Permission).min(1).max(2)
        .refine((permissions) => permissions.every((permission, index) => index === 0
          || compareStableIds(permissions[index - 1]!, permission) < 0), 'Delegation permissions must be unique and sorted'),
      expiresMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
    }).strict(),
  }).strict(),
  z.object({ ...m3CommandEnvelope, kind: z.literal('revoke_delegation'), payload: z.object({ actingCharacterId: actorIdSchema, delegationId: m3PayloadId }).strict() }).strict(),
]);

export type Command = z.infer<typeof commandSchema>;
export type AdvanceCommand = z.infer<typeof advanceCommandSchema>;
export type CreateBirthCommand = z.infer<typeof createBirthCommandSchema>;
export type StartTeachingCommand = z.infer<typeof startTeachingCommandSchema>;
export type SetFocusCommand = z.infer<typeof setFocusCommandSchema>;
export type M2Command = CreateBirthCommand | StartTeachingCommand | SetFocusCommand;
export type M3PublicCommand = z.infer<typeof m3CommandSchema>;
export type M3RejectionCode = RejectionCode
  | 'LIVING_CHARACTER_CAP'
  | 'ACTIVE_CONTRACT_CAP'
  | 'ACTIVE_DELEGATION_CAP'
  | 'GOAL_CAPACITY'
  | 'NO_REWARD_ACCOUNT'
  | 'DELIVERY_ID_REUSED'
  | 'CONTROLLED_ACTOR_MISMATCH'
  | 'OFFICE_PERMISSION_DENIED'
  | 'CONTRACT_ALREADY_TERMINAL'
  | 'MONTH_EVENT_BUDGET_EXCEEDED'
  | 'BUDGET_HISTORY_INCOMPLETE'
  | 'LEDGER_MONTH_BUDGET_EXCEEDED'
  | 'PUBLIC_COMMAND_BUDGET_EXCEEDED'
  | 'DELIVERY_EXCEEDS_REMAINING';

/**
 * Intent fingerprint for idempotency. The expected revision is a precondition,
 * not intent, so a retried command still deduplicates after other writes.
 */
export function commandFingerprint(command: Command | M3PublicCommand): string {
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
