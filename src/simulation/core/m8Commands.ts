import { z } from 'zod';

import { hashCanonical } from './hash';
import {
  M7_COMMAND_EVENT_CAPS,
  M7_COMMAND_KINDS,
  M7_REJECTION_CODES,
  m7CommandSchema,
  type M7RejectionCode,
} from './m7Commands';
import { actorIdSchema, commandIdSchema } from './types';

/** Rejection literals introduced by M8 without widening the frozen M3–M7 unions. */
export const M8_ONLY_REJECTION_CODES = [
  'HISTORICAL_SELECTION_CLOSED',
  'CHARACTER_UNAVAILABLE',
] as const;
export type M8RejectionCode = M7RejectionCode | (typeof M8_ONLY_REJECTION_CODES)[number];

/** Closed M8 rejection table: every frozen M7 code plus the M8-only codes, de-duplicated. */
export const M8_REJECTION_CODES: readonly M8RejectionCode[] = Object.freeze([
  ...new Set<M8RejectionCode>([...M7_REJECTION_CODES, ...M8_ONLY_REJECTION_CODES]),
]);

/**
 * The single new M8 public command (design §5.2): a strict flat envelope with
 * actorId `'player'` and a living `characterId` target. Semantic checks
 * (window, liveness) belong to the engine and `history/selection.ts`.
 */
const selectStartCharacterCommandSchema = z.object({
  kind: z.literal('select_start_character'),
  commandId: commandIdSchema,
  actorId: z.literal('player'),
  characterId: actorIdSchema,
}).strict();

export const m8CommandSchema = z.union([
  m7CommandSchema,
  selectStartCharacterCommandSchema,
]);
export type M8PublicCommand = z.infer<typeof m8CommandSchema>;

export const M8_COMMAND_KINDS = [
  ...M7_COMMAND_KINDS,
  'select_start_character',
] as const;
export type M8CommandKind = (typeof M8_COMMAND_KINDS)[number];

/** Closed per-command event-group caps (advance spans whole months; selection emits 1 event). */
export const M8_COMMAND_EVENT_CAPS: Readonly<Record<M8CommandKind, number>> = Object.freeze({
  ...M7_COMMAND_EVENT_CAPS,
  select_start_character: 1,
});

export function m8CommandFingerprint(command: M8PublicCommand): string {
  if (command.kind === 'select_start_character') {
    return hashCanonical({
      actorId: command.actorId,
      kind: command.kind,
      characterId: command.characterId,
    });
  }
  return hashCanonical({
    actorId: command.actorId,
    kind: command.kind,
    payload: command.payload,
  });
}
