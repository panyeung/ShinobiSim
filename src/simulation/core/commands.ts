import { z } from 'zod';

import { hashCanonical } from './hash';
import {
  MAX_MONTHS_PER_COMMAND,
  actorIdSchema,
  commandIdSchema,
  type WorldEvent,
} from './types';

export const advanceCommandSchema = z
  .object({
    commandId: commandIdSchema,
    actorId: actorIdSchema,
    expectedRevision: z.number().int().min(0),
    kind: z.literal('advance'),
    payload: z
      .object({
        months: z.number().int().min(1).max(MAX_MONTHS_PER_COMMAND),
        interruptionPolicy: z.literal('none'),
      })
      .strict(),
  })
  .strict();

export const commandSchema = z.discriminatedUnion('kind', [advanceCommandSchema]);

export type Command = z.infer<typeof commandSchema>;
export type AdvanceCommand = z.infer<typeof advanceCommandSchema>;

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
  | 'INTERNAL_ERROR';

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
  | RejectedCommandResult;
