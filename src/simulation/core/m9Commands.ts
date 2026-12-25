import {
  M8_COMMAND_EVENT_CAPS,
  M8_COMMAND_KINDS,
  M8_REJECTION_CODES,
  m8CommandSchema,
  type M8PublicCommand,
  type M8RejectionCode,
} from './m8Commands';
import { M9_MAX_ADVANCE_RESULT_EVENTS } from './m9Types';

export { M9_OP_NAMES, M9_QUERY_NAMES, M9_OWNER_FILES } from './m9Types';

/** M9 public commands are the frozen ten M8 commands; no new public command is added (design §8.1). */
export const m9CommandSchema = m8CommandSchema;
export type M9PublicCommand = M8PublicCommand;

export const M9_COMMAND_KINDS = M8_COMMAND_KINDS;
export type M9CommandKind = (typeof M9_COMMAND_KINDS)[number];

/** Closed per-command event-group caps: M8 caps with `advance` at the M9 monthly envelope. */
export const M9_COMMAND_EVENT_CAPS: Readonly<Record<M9CommandKind, number>> = Object.freeze({
  ...M8_COMMAND_EVENT_CAPS,
  advance: M9_MAX_ADVANCE_RESULT_EVENTS,
});

/** Closed M9 rejection table: identical to the frozen M8 table (design §8.1, §8.4). */
export const M9_REJECTION_CODES: readonly M8RejectionCode[] = M8_REJECTION_CODES;
export type M9RejectionCode = M8RejectionCode;
