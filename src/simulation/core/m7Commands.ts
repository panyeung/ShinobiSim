import { z } from 'zod';

import { hashCanonical } from './hash';
import {
  M6_COMMAND_EVENT_CAPS,
  M6_COMMAND_KINDS,
  M6_REJECTION_CODES,
  m6CommandSchema,
  type M6RejectionCode,
} from './m6Commands';
import {
  M7_MAX_ADVANCE_RESULT_EVENTS,
  M7_MAX_COMBAT_COMMAND_EVENTS,
} from './m7Types';
import {
  M7_PACT_KINDS,
  M7_PATRON_KINDS,
} from '../supernatural/types';
import { actorIdSchema, commandIdSchema } from './types';

/** Rejection literals introduced by M7 without widening the frozen M3–M6 unions. */
export const M7_ONLY_REJECTION_CODES = [
  'RUIN_NOT_FOUND',
  'RUIN_NOT_ACCESSIBLE',
  'RUIN_COLLAPSED',
  'RUIN_EXPLORATION_LIMIT',
  'NOT_AT_RUIN_PROVINCE',
  'CHARACTER_UNAVAILABLE',
  'INVALID_APPROACH',
  'CREATURE_NOT_FOUND',
  'CREATURE_DEAD',
  'NOT_AT_CREATURE_PROVINCE',
  'PACT_KIND_MISMATCH',
  'PATRON_UNAVAILABLE',
  'PACT_PATRON_LIMIT',
  'PACT_PARTNER_LIMIT',
  'NO_DEBIT_AUTHORITY',
  'PACT_NOT_FOUND',
  'NOT_PACT_PARTNER',
  'ARTIFACT_NOT_FOUND',
  'ARTIFACT_NOT_HELD',
  'RECIPIENT_UNAVAILABLE',
  'ARTIFACT_HOLDER_CAP',
  'REALM_NOT_FOUND',
  'REALM_SEALED',
  'REALM_OCCUPIED',
  'NOT_AT_GATE_PROVINCE',
  'REALM_GATE_AHEAD',
  'REALM_TRAPPED',
  'NOT_REALM_VISITOR',
] as const;
export type M7RejectionCode = M6RejectionCode | (typeof M7_ONLY_REJECTION_CODES)[number];
export const M7_REJECTION_CODES: readonly M7RejectionCode[] = [
  ...M6_REJECTION_CODES,
  ...M7_ONLY_REJECTION_CODES,
];

const PAYLOAD_ID = z.string().min(1).max(64);
const commandEnvelope = {
  commandId: commandIdSchema,
  actorId: actorIdSchema,
  expectedRevision: z.number().int().min(0),
};

function actingAsActor<T extends { readonly actorId: string; readonly payload: { readonly actingCharacterId: string } }>(
  schema: z.ZodType<T>,
) {
  return schema.refine(
    (command) => command.payload.actingCharacterId === command.actorId,
    { path: ['payload', 'actingCharacterId'], message: 'The acting character must equal the command actor' },
  );
}

const exploreRuinCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('explore_ruin'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    ruinId: PAYLOAD_ID,
    approach: z.enum(['cautious', 'bold']),
  }).strict(),
}).strict());

const confrontCreatureCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('confront_creature'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    creatureId: PAYLOAD_ID,
    approach: z.enum(['drive_off', 'slay']),
  }).strict(),
}).strict());

const offerPactCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('offer_pact'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    kind: z.enum(M7_PACT_KINDS),
    patronRef: z.object({ kind: z.enum(M7_PATRON_KINDS), id: PAYLOAD_ID }).strict(),
    settlementId: PAYLOAD_ID,
  }).strict(),
}).strict());

const breakPactCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('break_pact'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    pactId: PAYLOAD_ID,
  }).strict(),
}).strict());

const transferArtifactCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('transfer_artifact'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    artifactId: PAYLOAD_ID,
    recipientCharacterId: actorIdSchema,
  }).strict(),
}).strict());

const enterRealmCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('enter_realm'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    realmId: PAYLOAD_ID,
  }).strict(),
}).strict());

const leaveRealmCommandSchema = actingAsActor(z.object({
  ...commandEnvelope,
  kind: z.literal('leave_realm'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    realmId: PAYLOAD_ID,
  }).strict(),
}).strict());

export const m7CommandSchema = z.union([
  m6CommandSchema,
  exploreRuinCommandSchema,
  confrontCreatureCommandSchema,
  offerPactCommandSchema,
  breakPactCommandSchema,
  transferArtifactCommandSchema,
  enterRealmCommandSchema,
  leaveRealmCommandSchema,
]);
export type M7PublicCommand = z.infer<typeof m7CommandSchema>;

export const M7_COMMAND_KINDS = [
  ...M6_COMMAND_KINDS,
  'explore_ruin',
  'confront_creature',
  'offer_pact',
  'break_pact',
  'transfer_artifact',
  'enter_realm',
  'leave_realm',
] as const;
export type M7CommandKind = (typeof M7_COMMAND_KINDS)[number];

/** Closed per-command event-group caps (advance spans whole months). */
export const M7_COMMAND_EVENT_CAPS: Readonly<Record<M7CommandKind, number>> = Object.freeze({
  ...M6_COMMAND_EVENT_CAPS,
  advance: M7_MAX_ADVANCE_RESULT_EVENTS,
  start_combat: M7_MAX_COMBAT_COMMAND_EVENTS,
  explore_ruin: 3,
  confront_creature: 1,
  offer_pact: 1,
  break_pact: 2,
  transfer_artifact: 1,
  enter_realm: 1,
  leave_realm: 1,
});

export function m7CommandFingerprint(command: M7PublicCommand): string {
  return hashCanonical({
    actorId: command.actorId,
    kind: command.kind,
    payload: command.payload,
  });
}
