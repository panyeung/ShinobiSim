import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { contentManifestSchema } from './registry';
import { rngSnapshotSchema } from './rng';

export const SCHEMA_VERSION = 1;
export const ENGINE_VERSION = '0.1.0';
export const MAX_EVENTS = 1000;
export const MAX_MONTHS_PER_COMMAND = 600;
export const MAX_COMMAND_LOG = 1000;

const HASH = /^sha256:[0-9a-f]{64}$/;

export const worldIdSchema = z.string().regex(/^world_[0-9a-f]{12}$/).brand<'WorldId'>();
export const actorIdSchema = z.string().regex(/^[a-z][a-z0-9]*_[a-z0-9]{3,32}$/).brand<'ActorId'>();
export const eventIdSchema = z.string().regex(/^evt_[0-9a-z]{6,32}$/).brand<'EventId'>();
export const commandIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,159}$/, 'command id must be a short opaque token')
  .brand<'CommandId'>();

export type WorldId = z.infer<typeof worldIdSchema>;
export type ActorId = z.infer<typeof actorIdSchema>;
export type EventId = z.infer<typeof eventIdSchema>;
export type CommandId = z.infer<typeof commandIdSchema>;

export const worldEventSchema = z
  .object({
    id: eventIdSchema,
    monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    sequence: z.number().int().min(1),
    type: z.literal('month_advanced'),
    payload: z
      .object({
        year: z.number().int().min(1).max(9999),
        month: z.number().int().min(1).max(12),
        pulse: z.number().int().min(0).max(9999),
      })
      .strict(),
  })
  .strict();

export type WorldEvent = z.infer<typeof worldEventSchema>;

export const commandLogEntrySchema = z
  .object({
    commandId: commandIdSchema,
    fingerprint: z.string().regex(HASH),
    revisionAfter: z.number().int().min(0),
    monthsAdvanced: z.number().int().min(1).max(MAX_MONTHS_PER_COMMAND),
  })
  .strict();

export type CommandLogEntry = z.infer<typeof commandLogEntrySchema>;

export const worldStateSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    engineVersion: z.literal(ENGINE_VERSION),
    worldId: worldIdSchema,
    seed: z.string().min(1).max(128),
    clock: z
      .object({
        monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
      })
      .strict(),
    revision: z.number().int().min(0),
    tickCount: z.number().int().min(0),
    controllerId: actorIdSchema,
    content: contentManifestSchema,
    rng: rngSnapshotSchema,
    eventSequence: z.number().int().min(0),
    events: z.array(worldEventSchema).max(MAX_EVENTS),
    commandLog: z.array(commandLogEntrySchema),
    diagnostics: z
      .object({
        lastPulse: z.number().int().min(0).max(9999),
        eventsDropped: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();

export type WorldState = z.infer<typeof worldStateSchema>;
