import { z } from 'zod';

import { canonicalJson } from './hash';
import { MAX_MONTH_INDEX } from './clock';
import { commandIdSchema, eventIdSchema, m3ArchiveEventSchema, type M3EntityRef, worldIdSchema } from './types';

export const M4_ENGINE_VERSION = '0.6.0';
export const M4_SCHEMA_VERSION = 6;
export const M4_EVENT_FORMAT_VERSION = 4;
export const M4_MAX_EVENTS = 1_200;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const M4_EVENT_BUDGET_CLASSES = [
  'initialization', 'migration', 'inherited_pipeline', 'economy_monthly', 'contract_monthly',
  'politics_monthly', 'public_command', 'combat', 'captivity', 'health_monthly',
] as const;

const m4EventEnvelope = {
  eventFormatVersion: z.literal(M4_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(z.object({
    kind: z.enum(['character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation']),
    id: z.string().min(1).max(64),
  }).strict()).max(32) satisfies z.ZodType<M3EntityRef[]>,
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M4_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

const m4WorldUpgradedSchema = z.object({
  ...m4EventEnvelope,
  type: z.literal('world_upgraded'),
  budgetClass: z.literal('migration'),
  commandExecutionId: z.null(),
  participants: z.tuple([]),
  payload: z.object({
    sourceWorldId: worldIdSchema,
    sourceEngineVersion: z.literal('0.5.0'),
    sourceSchemaVersion: z.literal(5),
    sourceArchiveFloorSequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    sourceLegacyEventsUnavailable: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    sourceHistoryDigest: z.string().regex(SHA256_HEX),
    targetEngineVersion: z.literal(M4_ENGINE_VERSION),
    targetSchemaVersion: z.literal(M4_SCHEMA_VERSION),
    targetOrigin: z.union([
      z.literal('new'),
      z.string().regex(/^migrated:[0-9a-f]{64}$/),
    ]),
    targetContentVersion: z.literal('shinobi-m4@1.0.0'),
    targetContentHash: z.string().regex(HASH),
    migrationId: z.string().regex(SHA256_HEX),
  }).strict(),
}).strict().superRefine((event, context) => {
  if (event.payload.sourceLegacyEventsUnavailable !== event.payload.sourceArchiveFloorSequence - 1) {
    context.addIssue({ code: 'custom', path: ['payload', 'sourceLegacyEventsUnavailable'], message: 'Unavailable source history must match its archive floor' });
  }
  if (event.payload.targetOrigin !== 'new'
    && event.payload.targetOrigin !== `migrated:${event.payload.migrationId}`) {
    context.addIssue({ code: 'custom', path: ['payload', 'targetOrigin'], message: 'Migrated origin must embed the migration ID' });
  }
  if (new TextEncoder().encode(canonicalJson(event)).byteLength > 4_096) {
    context.addIssue({ code: 'custom', message: 'Canonical M4 event exceeds 4,096 UTF-8 bytes' });
  }
});

export const m4ArchiveEventSchema = z.union([m3ArchiveEventSchema, m4WorldUpgradedSchema]);
export type M4ArchiveEvent = z.infer<typeof m4ArchiveEventSchema>;
export type M4WorldUpgradedEvent = z.infer<typeof m4WorldUpgradedSchema>;
