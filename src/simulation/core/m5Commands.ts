import { z } from 'zod';

import {
  advanceCommandSchema,
  createBirthCommandSchema,
  setFocusCommandSchema,
  startTeachingCommandSchema,
} from './commands';
import { hashCanonical } from './hash';
import {
  type M4RejectionCode,
  M4_REJECTION_CODES,
  m4CommandSchema,
} from './m4Commands';
import {
  M5_MAX_ADVANCE_RESULT_EVENTS,
  M5_MAX_CAPTIVITY_COMMAND_EVENTS,
  M5_MAX_COMBAT_COMMAND_EVENTS,
  M5_MAX_ORDINARY_COMMAND_EVENTS,
  M5_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M5_MAX_SANDBOX_COMMAND_EVENTS,
  M5_LIFESPAN_SCALE_BP_MAX,
  M5_LIFESPAN_SCALE_BP_MIN,
  m5EmittedEventSchema,
} from './m5Types';
import {
  actorIdSchema,
  commandIdSchema,
  eventIdSchema,
} from './types';

/** Rejection literals introduced by M5 without widening the frozen M3/M4 unions. */
export const M5_ONLY_REJECTION_CODES = [
  'SANDBOX_SETTING_UNCHANGED',
  'SANDBOX_SETTING_OUT_OF_RANGE',
  'NO_ROUTE',
  'ALREADY_AT_DESTINATION',
] as const;
export type M5RejectionCode = M4RejectionCode | (typeof M5_ONLY_REJECTION_CODES)[number];
export const M5_REJECTION_CODES: readonly M5RejectionCode[] = [
  ...M4_REJECTION_CODES,
  ...M5_ONLY_REJECTION_CODES,
];

const PAYLOAD_ID = z.string().min(1).max(64);
const commandEnvelope = {
  commandId: commandIdSchema,
  actorId: actorIdSchema,
  expectedRevision: z.number().int().min(0),
};

export const startTrainingCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('start_training'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    skillId: PAYLOAD_ID,
  }).strict(),
}).strict();

export const startFreeTravelCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('start_free_travel'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    destinationProvinceId: PAYLOAD_ID,
  }).strict(),
}).strict();

export const avoidConflictCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('avoid_conflict'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    opponentCharacterId: actorIdSchema,
  }).strict(),
}).strict().refine(
  (command) => command.payload.actingCharacterId !== command.payload.opponentCharacterId,
  { path: ['payload', 'opponentCharacterId'], message: 'A character cannot avoid conflict with itself' },
);

export const setSandboxSettingsCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('set_sandbox_settings'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    // Range is checked by the domain layer so out-of-range returns its explicit code.
    lifespanScaleBp: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  }).strict(),
}).strict();

export const m5CommandSchema = z.union([
  advanceCommandSchema,
  createBirthCommandSchema,
  startTeachingCommandSchema,
  setFocusCommandSchema,
  m4CommandSchema,
  startTrainingCommandSchema,
  startFreeTravelCommandSchema,
  avoidConflictCommandSchema,
  setSandboxSettingsCommandSchema,
]);
export type M5PublicCommand = z.infer<typeof m5CommandSchema>;

export const M5_COMMAND_KINDS = [
  'advance', 'create_birth', 'start_teaching', 'set_focus',
  'start_travel', 'create_contract', 'accept_contract', 'transfer_resources',
  'cancel_contract', 'set_delegation', 'revoke_delegation',
  'start_combat', 'attempt_escape', 'release_captive',
  'start_training', 'start_free_travel', 'avoid_conflict', 'set_sandbox_settings',
] as const;
export type M5CommandKind = (typeof M5_COMMAND_KINDS)[number];

/** Closed per-command event-group caps (advance spans whole months). */
export const M5_COMMAND_EVENT_CAPS: Readonly<Record<M5CommandKind, number>> = Object.freeze({
  advance: M5_MAX_ADVANCE_RESULT_EVENTS,
  create_birth: M5_MAX_ORDINARY_COMMAND_EVENTS,
  start_teaching: M5_MAX_ORDINARY_COMMAND_EVENTS,
  set_focus: M5_MAX_ORDINARY_COMMAND_EVENTS,
  start_travel: M5_MAX_ORDINARY_COMMAND_EVENTS,
  create_contract: M5_MAX_ORDINARY_COMMAND_EVENTS,
  accept_contract: M5_MAX_ORDINARY_COMMAND_EVENTS,
  transfer_resources: M5_MAX_ORDINARY_COMMAND_EVENTS,
  cancel_contract: M5_MAX_ORDINARY_COMMAND_EVENTS,
  set_delegation: M5_MAX_ORDINARY_COMMAND_EVENTS,
  revoke_delegation: M5_MAX_ORDINARY_COMMAND_EVENTS,
  start_combat: M5_MAX_COMBAT_COMMAND_EVENTS,
  attempt_escape: M5_MAX_CAPTIVITY_COMMAND_EVENTS,
  release_captive: M5_MAX_CAPTIVITY_COMMAND_EVENTS,
  start_training: M5_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  start_free_travel: M5_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  avoid_conflict: M5_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  set_sandbox_settings: M5_MAX_SANDBOX_COMMAND_EVENTS,
});

export function m5CommandFingerprint(command: M5PublicCommand): string {
  return hashCanonical({
    actorId: command.actorId,
    kind: command.kind,
    payload: command.payload,
  });
}

export const M5_MAX_COMMAND_RESULT_EVENTS = M5_MAX_ADVANCE_RESULT_EVENTS;

const m5RejectionCodeSchema = z.custom<M5RejectionCode>((code) =>
  typeof code === 'string' && (M5_REJECTION_CODES as readonly string[]).includes(code));

const resultRevision = z.number().int().min(0);
const resultEvents = z.array(m5EmittedEventSchema)
  .max(M5_MAX_COMMAND_RESULT_EVENTS)
  .refine(
    (events) => events.every((event) => event.type !== 'world_upgraded'),
    'Command results never return the world_upgraded marker',
  )
  .refine(
    (events) => events.every((event) => {
      const executionId = (event as { readonly commandExecutionId?: unknown }).commandExecutionId;
      return typeof executionId === 'string' && executionId.length > 0;
    }),
    'Command result events must carry a command execution ID',
  );

/**
 * Strict runtime shape for every committed M5 command result. Each branch is
 * closed: duplicate and rejected never carry events, and rejected never
 * carries advance months. Returned events are v5 command emissions with an
 * execution ID, never include the migration marker, and interrupted results
 * name their one character_died event.
 */
export const m5CommandResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('applied'),
    commandId: commandIdSchema,
    revision: resultRevision,
    duplicate: z.literal(false),
    events: resultEvents,
  }).strict(),
  z.object({
    status: z.literal('duplicate'),
    commandId: commandIdSchema,
    revision: resultRevision,
    duplicate: z.literal(true),
  }).strict(),
  z.object({
    status: z.literal('rejected'),
    commandId: commandIdSchema,
    revision: resultRevision,
    code: m5RejectionCodeSchema,
    message: z.string(),
  }).strict(),
  z.object({
    status: z.literal('interrupted'),
    commandId: commandIdSchema,
    revision: resultRevision,
    duplicate: z.literal(false),
    events: resultEvents,
    pauseReason: z.enum(['CONTROLLED_CHARACTER_DIED', 'FOCUSED_CHARACTER_DIED']),
    eventId: eventIdSchema,
  }).strict(),
]).superRefine((result, context) => {
  if (result.status === 'duplicate' || result.status === 'rejected') return;
  if (result.status !== 'interrupted') return;
  const namedEvents = result.events.filter((event) => event.id === result.eventId);
  if (namedEvents.length !== 1 || namedEvents[0]!.type !== 'character_died') {
    context.addIssue({
      code: 'custom',
      path: ['eventId'],
      message: 'Interrupted eventId must name exactly one character_died event in events',
    });
  }
});

export type M5CommandResult = z.infer<typeof m5CommandResultSchema>;
export type M5AppliedCommandResult = Extract<M5CommandResult, { status: 'applied' }>;
export type M5DuplicateCommandResult = Extract<M5CommandResult, { status: 'duplicate' }>;
export type M5RejectedCommandResult = Extract<M5CommandResult, { status: 'rejected' }>;
export type M5InterruptedCommandResult = Extract<M5CommandResult, { status: 'interrupted' }>;

/** Closed set of sandbox scale bounds surfaced for command-domain checks. */
export const M5_SANDBOX_COMMAND_SCALE_BOUNDS = Object.freeze({
  min: M5_LIFESPAN_SCALE_BP_MIN,
  max: M5_LIFESPAN_SCALE_BP_MAX,
});
