import { z } from 'zod';

import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  OBJECTIVE_ARCHIVE_FORMAT_VERSION,
  validateArchive,
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
} from './archive';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { hashWorldState } from '../simulation/core/state';
import {
  worldEventSchema,
  type WorldEvent,
  type WorldState,
} from '../simulation/core/types';

/**
 * The accepted M2 source contract is pinned to commit
 * `4641804b3bfde7a531215956d6f84a810164f54c`. These constants are deliberately
 * independent of the live `ENGINE_VERSION`/`SCHEMA_VERSION` exports so a later
 * live-version bump cannot silently retarget the migration source.
 */
export const M2_SOURCE_ENGINE_VERSION = '0.4.0' as const;
export const M2_SOURCE_SCHEMA_VERSION = 4 as const;
export const M2_SOURCE_HASH_ALGORITHM = 'canonical-json-sha256-v1' as const;

const HASH = /^sha256:[0-9a-f]{64}$/;

/** The canonical, validated input shared by the stored and portable paths. */
export interface M2SourceSnapshot {
  readonly state: WorldState;
  readonly events: readonly WorldEvent[];
  readonly stateChecksum: string;
  readonly historyChecksum: string;
  readonly digest: string;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
}

const m2SourceEnvelopeSchema = z
  .object({
    format: z.literal('shinobi-chronicles-save'),
    formatVersion: z.literal(1),
    hashAlgorithm: z.literal(M2_SOURCE_HASH_ALGORITHM),
    engineVersion: z.literal(M2_SOURCE_ENGINE_VERSION),
    contentManifestHash: z.string().regex(HASH),
    checksum: z.string().regex(HASH),
    exportedAtEpochMs: z.number().int().min(0),
    state: z.unknown(),
  })
  .strict();

const m2SourcePortableSchema = m2SourceEnvelopeSchema
  .extend({ objectiveHistory: z.unknown() })
  .strict();

const m2SourceHistorySchema = z
  .object({
    formatVersion: z.literal(OBJECTIVE_ARCHIVE_FORMAT_VERSION),
    archiveFloorSequence: z.number().int().min(1),
    headSequence: z.number().int().nonnegative(),
    legacyEventsUnavailable: z.number().int().nonnegative(),
    events: z.array(z.unknown()),
    checksum: z.string().regex(HASH),
  })
  .strict();

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Identity of a migration source: the validated world ID, state checksum,
 * archive boundary and canonical complete ordered history. Batch partitioning
 * and export time are deliberately excluded, so a stored and a portable copy
 * of the same world agree.
 */
export function createM2SourceDigest(input: {
  readonly worldId: string;
  readonly stateChecksum: string;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly historyChecksum: string;
}): string {
  return hashCanonical({
    worldId: input.worldId,
    stateChecksum: input.stateChecksum,
    archiveFloorSequence: input.archiveFloorSequence,
    headSequence: input.headSequence,
    legacyEventsUnavailable: input.legacyEventsUnavailable,
    historyChecksum: input.historyChecksum,
  });
}

/**
 * Validates the complete durable history against the stored head and returns
 * the normalized source snapshot. This never mutates the source and never
 * falls back to the rolling state window to reconstruct missing events.
 */
export function normalizeM2Source(state: WorldState, events: readonly WorldEvent[]): M2SourceSnapshot {
  if (state.engineVersion !== M2_SOURCE_ENGINE_VERSION || state.schemaVersion !== M2_SOURCE_SCHEMA_VERSION) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      `Migration source must be engine ${M2_SOURCE_ENGINE_VERSION}/schema ${M2_SOURCE_SCHEMA_VERSION}`,
    );
  }
  const archiveFloorSequence = state.archiveFloorSequence;
  const headSequence = state.eventSequence;
  const legacyEventsUnavailable = state.legacyEventsUnavailable;
  if (!Number.isInteger(archiveFloorSequence) || archiveFloorSequence < 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source archive floor is invalid');
  }
  if (headSequence < archiveFloorSequence - 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source head is behind its archive floor');
  }
  if (legacyEventsUnavailable !== archiveFloorSequence - 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source unavailable-history count does not match its floor');
  }
  const expectedCount = headSequence - archiveFloorSequence + 1;
  if (events.length !== expectedCount) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      `M2 source history has ${events.length} events but the archive range ${archiveFloorSequence}..${headSequence} needs ${expectedCount}`,
    );
  }
  for (let index = 0; index < events.length; index += 1) {
    const expectedSequence = archiveFloorSequence + index;
    const event = events[index];
    const parsed = worldEventSchema.safeParse(event);
    if (!parsed.success || parsed.data.sequence !== expectedSequence) {
      throw new ArchiveError(
        'IMPORT_INVALID_STATE',
        `M2 source history is not contiguous at sequence ${expectedSequence}`,
      );
    }
    if (index > 0 && events[index - 1]!.monthIndex > parsed.data.monthIndex) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M2 source history month order is invalid at sequence ${expectedSequence}`);
    }
  }
  const causalProblems = validateArchiveCausalRefs([], events);
  if (causalProblems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M2 source history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  // Projection records can legitimately reference events that sit before an
  // unavailable prefix, so absence of history cannot prove a broken reference.
  if (archiveFloorSequence === 1) {
    const projectionProblems = validateObjectiveProjectionRefs(state, events);
    if (projectionProblems.length > 0) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M2 source history does not match its state: ${projectionProblems.join('; ')}`);
    }
  }
  const rolling = state.events;
  if (rolling.length > events.length) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source history is shorter than the rolling state window');
  }
  const suffix = events.slice(events.length - rolling.length);
  if (hashCanonical(suffix) !== hashCanonical(rolling)) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 rolling state events do not match the history suffix');
  }

  const stateChecksum = hashWorldState(state);
  const historyChecksum = hashCanonical(events);
  return {
    state,
    events,
    stateChecksum,
    historyChecksum,
    digest: createM2SourceDigest({
      worldId: state.worldId,
      stateChecksum,
      archiveFloorSequence,
      headSequence,
      legacyEventsUnavailable,
      historyChecksum,
    }),
    archiveFloorSequence,
    headSequence,
    legacyEventsUnavailable,
  };
}

function validateM2ArchiveEnvelope(value: unknown): { state: WorldState; checksum: string } {
  const envelope = m2SourceEnvelopeSchema.safeParse(value);
  if (!envelope.success) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Migration source is not an accepted M2 v1 archive');
  }
  const state = validateArchive(value);
  return { state, checksum: envelope.data.checksum };
}

/**
 * Stored-source validator: the head, format-1 header and every durable batch
 * are read from one IndexedDB snapshot and validated with M2 rules only. It
 * never calls the M3 loader or the M3 event schema.
 */
export function validateM2StoredSource(
  recordValue: unknown,
  worldId: string,
  headerValue: unknown,
  batchValues: readonly unknown[],
): M2SourceSnapshot {
  if (!isObject(recordValue)) throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source head is not an object');
  if (recordValue.worldId !== worldId) throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source head belongs to another world');
  if (!Number.isInteger(recordValue.revision) || (recordValue.revision as number) < 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source head revision is invalid');
  }
  if (!Number.isInteger(recordValue.savedAtEpochMs)) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source head timestamp is invalid');
  }
  const { state, checksum } = validateM2ArchiveEnvelope(recordValue.archive);
  if (state.worldId !== worldId) throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source archive belongs to another world');
  if (state.revision !== recordValue.revision) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source archive revision does not match its head');
  }
  if (stateChecksumMismatch(state, checksum)) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'M2 source head checksum does not match its state');
  }

  if (!isObject(headerValue)) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source durable archive header is missing');
  }
  const header = headerValue;
  if (
    header.worldId !== worldId
    || header.formatVersion !== OBJECTIVE_ARCHIVE_FORMAT_VERSION
    || header.archiveFloorSequence !== state.archiveFloorSequence
    || header.headSequence !== state.eventSequence
    || header.legacyEventsUnavailable !== state.legacyEventsUnavailable
  ) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source durable archive header is malformed or does not match its head');
  }

  const ordered = [...batchValues].sort(
    (left, right) => Number(isObject(left) ? left.firstSequence : undefined) - Number(isObject(right) ? right.firstSequence : undefined),
  );
  const events: WorldEvent[] = [];
  let expected = state.archiveFloorSequence;
  const committedIds = new Set<string>();
  for (const value of ordered) {
    if (!isObject(value)) throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source archive batch is malformed');
    const { checksum: batchChecksum, ...body } = value;
    if (hashCanonical(body) !== batchChecksum) {
      throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', `M2 source batch ${String(body.firstSequence)} checksum is invalid`);
    }
    if (
      body.worldId !== worldId
      || typeof body.firstSequence !== 'number'
      || typeof body.lastSequence !== 'number'
      || !Array.isArray(body.events)
      || body.events.length === 0
      || body.lastSequence !== body.firstSequence + body.events.length - 1
      || body.firstSequence !== expected
    ) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M2 source batch ${String(body.firstSequence)} sequence range is invalid`);
    }
    const batchEvents: WorldEvent[] = [];
    for (let index = 0; index < body.events.length; index += 1) {
      const parsed = worldEventSchema.safeParse(body.events[index]);
      if (!parsed.success || parsed.data.sequence !== body.firstSequence + index) {
        throw new ArchiveError('IMPORT_INVALID_STATE', `M2 source batch ${String(body.firstSequence)} has an invalid event`);
      }
      batchEvents.push(parsed.data);
    }
    const causalProblems = validateArchiveCausalRefs(committedIds, batchEvents);
    if (causalProblems.length > 0) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M2 source archive has invalid causal references: ${causalProblems.join('; ')}`);
    }
    for (const event of batchEvents) committedIds.add(event.id);
    events.push(...batchEvents);
    expected = body.lastSequence + 1;
  }
  if (expected - 1 !== state.eventSequence) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 source archive tail does not match its head sequence');
  }
  return normalizeM2Source(state, events);
}

function stateChecksumMismatch(state: WorldState, checksum: string): boolean {
  return hashWorldState(state) !== checksum;
}

/**
 * Portable-source validator: the 8 MiB limit is enforced before parsing, then
 * the strict format-1 envelope, M2 state checksum/content/invariants and the
 * format-1 nested history are validated with M2 rules only.
 */
export function parseM2PortableSource(text: string, options: { maxBytes?: number } = {}): M2SourceSnapshot {
  const maxBytes = options.maxBytes ?? MAX_ARCHIVE_BYTES;
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ArchiveError('IMPORT_TOO_LARGE', `Save is larger than the ${maxBytes} byte import limit`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ArchiveError('IMPORT_INVALID_JSON', 'Save is not valid JSON');
  }
  if (!isObject(raw)) throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Save archive must be a JSON object');
  // Validate the whole portable envelope before projecting fields: a strict
  // unknown-key check on selected fields would silently accept extra keys the
  // frozen M2 `parsePortableArchive` rejects.
  const portable = m2SourcePortableSchema.safeParse(raw);
  if (!portable.success) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Save archive must be an accepted M2 v1 envelope');
  }
  const historyResult = m2SourceHistorySchema.safeParse(portable.data.objectiveHistory);
  if (!historyResult.success) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Portable M2 history envelope is invalid');
  }
  const envelope = portable.data;
  const state = validateArchive(envelope);
  if (hashWorldState(state) !== envelope.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'M2 source checksum does not match its state');
  }
  const history = historyResult.data;
  if (
    history.archiveFloorSequence !== state.archiveFloorSequence
    || history.headSequence !== state.eventSequence
    || history.legacyEventsUnavailable !== state.legacyEventsUnavailable
  ) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'Portable M2 history range does not match the world state');
  }
  const body = {
    formatVersion: history.formatVersion,
    archiveFloorSequence: history.archiveFloorSequence,
    headSequence: history.headSequence,
    legacyEventsUnavailable: history.legacyEventsUnavailable,
    events: history.events,
  };
  if (hashCanonical(body) !== history.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'Portable M2 history checksum does not match its events');
  }
  const events: WorldEvent[] = [];
  for (let index = 0; index < history.events.length; index += 1) {
    const parsed = worldEventSchema.safeParse(history.events[index]);
    const expectedSequence = history.archiveFloorSequence + index;
    if (!parsed.success || parsed.data.sequence !== expectedSequence) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `Portable M2 history is not contiguous at sequence ${expectedSequence}`);
    }
    events.push(parsed.data);
  }
  return normalizeM2Source(state, events);
}

export { MAX_ARCHIVE_BYTES, HASH_VERSION };
