import { z } from 'zod';

import { hashCanonical } from './hash';
import {
  M5_COMMAND_EVENT_CAPS,
  M5_COMMAND_KINDS,
  M5_REJECTION_CODES,
  m5CommandSchema,
  type M5RejectionCode,
} from './m5Commands';
import { M6_MAX_ADVANCE_RESULT_EVENTS, M6_MAX_COMBAT_COMMAND_EVENTS } from './m6Types';
import { actorIdSchema, commandIdSchema } from './types';

/** Rejection literals introduced by M6 without widening the frozen M3/M4/M5 unions. */
export const M6_ONLY_REJECTION_CODES = [
  'FOUNDING_SITE_INVALID',
  'FOUNDING_POPULATION_TOO_LOW',
  'SETTLEMENT_CAP',
  'PROVINCE_SETTLEMENT_CAP',
  'FOUNDING_COOLDOWN',
  'NO_ELIGIBLE_GOVERNOR',
  'INSUFFICIENT_STOCK',
  'BLUEPRINT_LOCKED',
  'INSTITUTION_CAP',
  'INSTITUTION_EXISTS',
  'KNOWLEDGE_NOT_RESEARCHABLE',
  'RESEARCH_SLOT_BUSY',
  'NOT_NATION_RULER',
  'NATION_AT_WAR',
  'WAR_TRUCE_ACTIVE',
  'NATIONS_NOT_ADJACENT',
  'WAR_NOT_FOUND',
  'PEACE_REFUSED',
] as const;
export type M6RejectionCode = M5RejectionCode | (typeof M6_ONLY_REJECTION_CODES)[number];
export const M6_REJECTION_CODES: readonly M6RejectionCode[] = [
  ...M5_REJECTION_CODES,
  ...M6_ONLY_REJECTION_CODES,
];

const PAYLOAD_ID = z.string().min(1).max(64);
const commandEnvelope = {
  commandId: commandIdSchema,
  actorId: actorIdSchema,
  expectedRevision: z.number().int().min(0),
};

export const foundVillageCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('found_village'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    parentSettlementId: PAYLOAD_ID,
    provinceId: PAYLOAD_ID,
    governorCharacterId: actorIdSchema,
  }).strict(),
}).strict().refine(
  (command) => command.payload.actingCharacterId !== command.payload.governorCharacterId,
  { path: ['payload', 'governorCharacterId'], message: 'The acting office holder cannot also govern the new village' },
);

export const foundInstitutionCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('found_institution'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    settlementId: PAYLOAD_ID,
    blueprintId: PAYLOAD_ID,
  }).strict(),
}).strict();

export const startResearchCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('start_research'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    institutionId: PAYLOAD_ID,
    knowledgeId: PAYLOAD_ID,
  }).strict(),
}).strict();

export const declareWarCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('declare_war'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    targetNationId: PAYLOAD_ID,
  }).strict(),
}).strict();

export const proposePeaceCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('propose_peace'),
  payload: z.object({
    actingCharacterId: actorIdSchema,
    warId: PAYLOAD_ID,
  }).strict(),
}).strict();

export const m6CommandSchema = z.union([
  m5CommandSchema,
  foundVillageCommandSchema,
  foundInstitutionCommandSchema,
  startResearchCommandSchema,
  declareWarCommandSchema,
  proposePeaceCommandSchema,
]);
export type M6PublicCommand = z.infer<typeof m6CommandSchema>;

export const M6_COMMAND_KINDS = [
  ...M5_COMMAND_KINDS,
  'found_village',
  'found_institution',
  'start_research',
  'declare_war',
  'propose_peace',
] as const;
export type M6CommandKind = (typeof M6_COMMAND_KINDS)[number];

/** Closed per-command event-group caps (advance spans whole months). */
export const M6_COMMAND_EVENT_CAPS: Readonly<Record<M6CommandKind, number>> = Object.freeze({
  ...M5_COMMAND_EVENT_CAPS,
  advance: M6_MAX_ADVANCE_RESULT_EVENTS,
  start_combat: M6_MAX_COMBAT_COMMAND_EVENTS,
  found_village: 1,
  found_institution: 3,
  start_research: 1,
  declare_war: 1,
  propose_peace: 1,
});

export function m6CommandFingerprint(command: M6PublicCommand): string {
  return hashCanonical({
    actorId: command.actorId,
    kind: command.kind,
    payload: command.payload,
  });
}
