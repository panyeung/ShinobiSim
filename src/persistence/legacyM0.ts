import { z } from 'zod';

import { MAX_MONTH_INDEX, monthIndexToCalendar } from '../simulation/core/clock';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { deriveStableId, formatSequenceId } from '../simulation/core/ids';
import { contentManifestSchema } from '../simulation/core/registry';
import { RNG_ALGORITHM, RNG_VERSION, rngSnapshotSchema } from '../simulation/core/rng';
import { MAX_COMMAND_LOG, MAX_EVENTS, MAX_MONTHS_PER_COMMAND } from '../simulation/core/types';

export const M0_ENGINE_VERSION = '0.1.0';
export const M0_SCHEMA_VERSION = 1;
const SAVE_FORMAT = 'shinobi-chronicles-save';
const SAVE_FORMAT_VERSION = 1;
const HASH = /^sha256:[0-9a-f]{64}$/;
const worldId = z.string().regex(/^world_[0-9a-f]{12}$/);
const actorId = z.string().regex(/^[a-z][a-z0-9]*_[a-z0-9]{3,32}$/);
const eventId = z.string().regex(/^evt_[0-9a-z]{6,32}$/);

const m0EventSchema = z.object({
  id: eventId,
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().positive(),
  type: z.literal('month_advanced'),
  payload: z.object({
    year: z.number().int().min(1).max(9999),
    month: z.number().int().min(1).max(12),
    pulse: z.number().int().min(0).max(9999),
  }).strict(),
}).strict();
const m0StateSchema = z.object({
  schemaVersion: z.literal(M0_SCHEMA_VERSION),
  engineVersion: z.literal(M0_ENGINE_VERSION),
  worldId,
  seed: z.string().min(1).max(128),
  clock: z.object({ monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX) }).strict(),
  revision: z.number().int().nonnegative(),
  tickCount: z.number().int().nonnegative(),
  controllerId: actorId,
  content: contentManifestSchema,
  rng: rngSnapshotSchema,
  eventSequence: z.number().int().nonnegative(),
  events: z.array(m0EventSchema).max(MAX_EVENTS),
  commandLog: z.array(z.object({
    commandId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,159}$/),
    fingerprint: z.string().regex(HASH),
    revisionAfter: z.number().int().nonnegative(),
    monthsAdvanced: z.number().int().min(1).max(MAX_MONTHS_PER_COMMAND),
  }).strict()).max(MAX_COMMAND_LOG),
  diagnostics: z.object({ lastPulse: z.number().int().min(0).max(9999), eventsDropped: z.number().int().nonnegative() }).strict(),
}).strict();

const m0EnvelopeSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(SAVE_FORMAT_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.literal(M0_ENGINE_VERSION),
  contentManifestHash: z.string().regex(HASH),
  checksum: z.string().regex(HASH),
  exportedAtEpochMs: z.number().int().nonnegative(),
  state: z.unknown(),
}).strict();

export type M0Archive = z.infer<typeof m0EnvelopeSchema> & { state: z.infer<typeof m0StateSchema> };

export function validateM0Archive(value: unknown): M0Archive {
  const envelope = m0EnvelopeSchema.parse(value);
  const state = m0StateSchema.parse(envelope.state);
  if (envelope.contentManifestHash !== state.content.hash) throw new Error('M0 archive content hash does not match its state');
  if (hashCanonical({ definitionFormat: 1, packs: state.content.packs }) !== state.content.hash) {
    throw new Error('M0 content manifest hash is invalid');
  }
  if (hashCanonical(state) !== envelope.checksum) throw new Error('M0 archive checksum does not match its state');
  const problems = checkM0Invariants(state);
  if (problems.length) throw new Error(`M0 archive violates frozen invariants: ${problems.join('; ')}`);
  return { ...envelope, state };
}

function checkM0Invariants(state: z.infer<typeof m0StateSchema>): string[] {
  const problems: string[] = [];
  if (state.tickCount !== state.clock.monthIndex) problems.push('tickCount does not match monthIndex');
  if (state.eventSequence !== state.tickCount) problems.push('eventSequence does not match tickCount');
  if (state.events.length + state.diagnostics.eventsDropped !== state.tickCount) problems.push('event queue accounting is invalid');
  const firstSequence = state.eventSequence - state.events.length + 1;
  const firstMonth = state.clock.monthIndex - state.events.length + 1;
  for (let index = 0; index < state.events.length; index += 1) {
    const event = state.events[index]!;
    if (event.sequence !== firstSequence + index) problems.push(`event ${event.id} sequence is invalid`);
    if (event.monthIndex !== firstMonth + index) problems.push(`event ${event.id} month is invalid`);
    if (event.id !== formatSequenceId('evt', event.sequence)) problems.push(`event ${event.id} id is invalid`);
    const calendar = monthIndexToCalendar(event.monthIndex);
    if (event.payload.year !== calendar.year || event.payload.month !== calendar.month) problems.push(`event ${event.id} calendar payload is invalid`);
  }
  for (const entry of state.commandLog) if (entry.revisionAfter > state.revision) problems.push(`command ${entry.commandId} revision is invalid`);
  if (state.worldId !== deriveStableId('world', `${state.engineVersion}|${state.content.hash}|${state.seed}`)) problems.push('world ID derivation is invalid');
  if (state.controllerId !== deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`)) problems.push('controller ID derivation is invalid');
  if (!rngSnapshotSchema.safeParse(state.rng).success || state.rng.algorithm !== RNG_ALGORITHM || state.rng.version !== RNG_VERSION) problems.push('RNG snapshot is invalid');
  return problems;
}
