import { z } from 'zod';

import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { checkWorldInvariants } from '../simulation/core/invariants';
import { hashWorldState } from '../simulation/core/state';
import { createM1Registry, findContentRegistry } from '../simulation/core/registry';
import {
  ENGINE_VERSION,
  worldEventSchema,
  worldStateSchema,
  type WorldEvent,
  type WorldState,
} from '../simulation/core/types';

export const SAVE_FORMAT = 'shinobi-chronicles-save' as const;
export const SAVE_FORMAT_VERSION = 1 as const;
export const OBJECTIVE_ARCHIVE_FORMAT_VERSION = 1 as const;
export const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;

export type ImportErrorCode =
  | 'IMPORT_INVALID_JSON'
  | 'IMPORT_TOO_LARGE'
  | 'IMPORT_INVALID_FORMAT'
  | 'IMPORT_INVALID_STATE'
  | 'IMPORT_INCOMPATIBLE'
  | 'IMPORT_CHECKSUM_MISMATCH';

/** Export refuses an over-limit portable save before producing any output. */
export type ExportErrorCode = 'EXPORT_TOO_LARGE';

export type ArchiveErrorCode = ImportErrorCode | ExportErrorCode;

export class ArchiveError extends Error {
  constructor(
    readonly code: ArchiveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ArchiveError';
  }
}

const HASH = /^sha256:[0-9a-f]{64}$/;

const archiveEnvelopeSchema = z
  .object({
    format: z.literal(SAVE_FORMAT),
    formatVersion: z.literal(SAVE_FORMAT_VERSION),
    hashAlgorithm: z.literal(HASH_VERSION),
    engineVersion: z.string().min(1),
    contentManifestHash: z.string().regex(HASH),
    checksum: z.string().regex(HASH),
    exportedAtEpochMs: z.number().int().min(0),
    state: z.unknown(),
  })
  .strict();

type ArchiveEnvelope = z.infer<typeof archiveEnvelopeSchema>;

export interface SaveArchive {
  format: typeof SAVE_FORMAT;
  formatVersion: typeof SAVE_FORMAT_VERSION;
  hashAlgorithm: typeof HASH_VERSION;
  engineVersion: string;
  contentManifestHash: string;
  checksum: string;
  exportedAtEpochMs: number;
  state: WorldState;
}

export function createArchive(state: WorldState, exportedAtEpochMs: number): SaveArchive {
  if (!Number.isInteger(exportedAtEpochMs) || exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(exportedAtEpochMs)}`);
  }
  // Browser UI and simulation worker are separate JavaScript realms. The
  // worker-created manifest may reach the UI before that realm has registered
  // its built-in M1 definitions, so archive validation must install them here.
  if (state.engineVersion === ENGINE_VERSION && !findContentRegistry(state.content.hash)) createM1Registry();
  const parsed = worldStateSchema.parse(state);
  const problems = checkWorldInvariants(parsed);
  if (problems.length > 0) {
    throw new Error(`Cannot export an invalid world: ${problems.join('; ')}`);
  }

  return {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    hashAlgorithm: HASH_VERSION,
    engineVersion: parsed.engineVersion,
    contentManifestHash: parsed.content.hash,
    checksum: hashWorldState(parsed),
    exportedAtEpochMs,
    state: structuredClone(parsed),
  };
}

export function serializeArchive(archive: SaveArchive): string {
  return JSON.stringify(archive);
}

/**
 * Validates a parsed archive without touching storage. Compatibility is checked
 * before the state payload so a future engine is rejected explicitly rather
 * than through a confusing schema error.
 */
export function validateArchive(value: unknown): WorldState {
  if (typeof value !== 'object' || value === null) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Save archive must be a JSON object');
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.format !== SAVE_FORMAT || candidate.formatVersion !== SAVE_FORMAT_VERSION) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Unrecognized save format or format version');
  }

  // `parseArchive` backs internal heads and frozen legacy paths, so a portable
  // envelope's nested history is ignored here rather than counted as an unknown
  // key. `parsePortableArchive` validates that history explicitly.
  let envelopeValue: unknown = value;
  if ('objectiveHistory' in candidate) {
    const withoutHistory: Record<string, unknown> = { ...candidate };
    delete withoutHistory.objectiveHistory;
    envelopeValue = withoutHistory;
  }

  const envelopeResult = archiveEnvelopeSchema.safeParse(envelopeValue);
  if (!envelopeResult.success) {
    const detail = envelopeResult.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new ArchiveError('IMPORT_INVALID_FORMAT', `Save envelope is invalid: ${detail}`);
  }
  const envelope: ArchiveEnvelope = envelopeResult.data;

  if (envelope.engineVersion !== ENGINE_VERSION) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      `Save requires engine ${envelope.engineVersion}; this build is ${ENGINE_VERSION}`,
    );
  }
  if (envelope.hashAlgorithm !== HASH_VERSION) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      `Save uses hash algorithm ${envelope.hashAlgorithm}; this build uses ${HASH_VERSION}`,
    );
  }

  const schemaResult = worldStateSchema.safeParse(envelope.state);
  if (!schemaResult.success) throw invalidState(schemaResult.error);
  const state = schemaResult.data;

  if (state.engineVersion === ENGINE_VERSION && !findContentRegistry(state.content.hash)) createM1Registry();

  if (state.content.hash !== envelope.contentManifestHash) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      'Save content manifest does not match the archived world',
    );
  }
  const problems = checkWorldInvariants(state);
  if (problems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `Save state violates invariants: ${problems.join('; ')}`);
  }
  if (hashWorldState(state) !== envelope.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'Save checksum does not match its state');
  }
  return state;
}

function invalidState(error: z.ZodError): ArchiveError {
  const detail = error.issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
  return new ArchiveError('IMPORT_INVALID_STATE', `Save state is invalid: ${detail}`);
}

/**
 * Historical saves are classified by their version tuple before this parser
 * runs. An M0 or M1 archive is reported by the caller as incompatible and is
 * converted through its frozen validator instead of being coerced in place.
 */
export function parseArchive(text: string, options: { maxBytes?: number } = {}): WorldState {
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
  return validateArchive(raw);
}

/** Exposed so persistence can verify a stored checksum without re-exporting. */
export function archiveChecksum(state: WorldState): string {
  return hashWorldState(state);
}

/**
 * The complete durable objective history carried by a portable M2 save. It is
 * the archive range `archiveFloorSequence..headSequence`, including events the
 * rolling `WorldState.events` window already evicted. The checksum covers only
 * these fields: neither the state checksum nor `exportedAtEpochMs` may affect
 * it, so two exports of the same world at different times agree.
 */
export interface PortableObjectiveHistory {
  formatVersion: typeof OBJECTIVE_ARCHIVE_FORMAT_VERSION;
  archiveFloorSequence: number;
  headSequence: number;
  legacyEventsUnavailable: number;
  events: WorldEvent[];
  checksum: string;
}

export interface PortableArchive extends SaveArchive {
  objectiveHistory: PortableObjectiveHistory;
}

export interface PortableArchiveContents {
  readonly state: WorldState;
  readonly objectiveEvents: WorldEvent[];
}

const portableHistorySchema = z
  .object({
    formatVersion: z.literal(OBJECTIVE_ARCHIVE_FORMAT_VERSION),
    archiveFloorSequence: z.number().int().min(1),
    headSequence: z.number().int().nonnegative(),
    legacyEventsUnavailable: z.number().int().nonnegative(),
    events: z.array(z.unknown()),
    checksum: z.string().regex(HASH),
  })
  .strict();

interface PortableHistoryBody {
  readonly formatVersion: typeof OBJECTIVE_ARCHIVE_FORMAT_VERSION;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly events: readonly unknown[];
}

/** Canonical history checksum, independent of export time and state checksum. */
export function portableHistoryChecksum(body: PortableHistoryBody): string {
  return hashCanonical(body);
}

const MEMORY_EVENT_TYPES = new Set([
  'character_born',
  'parentage_established',
  'character_died',
  'education_completed',
  'activity_interrupted',
  'relationship_changed',
]);

/** State projections may reference only objective events in the durable archive. */
export function validateObjectiveProjectionRefs(
  state: WorldState,
  events: readonly WorldEvent[],
): string[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  const problems: string[] = [];

  for (const record of state.completedTeachings ?? []) {
    const event = byId.get(record.eventId);
    if (
      event?.type !== 'education_completed' ||
      event.payload.teacherId !== record.teacherId ||
      event.payload.learnerId !== record.learnerId ||
      event.monthIndex !== record.completedMonthIndex
    ) problems.push(`completed teaching ${record.teacherId}->${record.learnerId} has an invalid event reference`);
  }
  for (const link of state.mentorLinks ?? []) {
    const event = byId.get(link.educationEventId);
    if (
      event?.type !== 'education_completed' ||
      event.payload.teacherId !== link.teacherId ||
      event.payload.learnerId !== link.learnerId ||
      event.monthIndex !== link.establishedMonthIndex
    ) problems.push(`mentor link ${link.teacherId}->${link.learnerId} has an invalid event reference`);
  }
  for (const edge of state.relationships ?? []) {
    const event = byId.get(edge.lastEventId);
    if (
      event?.type !== 'relationship_changed' ||
      event.payload.fromId !== edge.fromId ||
      event.payload.toId !== edge.toId ||
      event.monthIndex !== edge.updatedMonthIndex
    ) problems.push(`relationship ${edge.fromId}->${edge.toId} has an invalid event reference`);
  }
  for (const memory of state.memories ?? []) {
    const event = byId.get(memory.eventId);
    const createsMemory = event !== undefined && MEMORY_EVENT_TYPES.has(event.type);
    if (
      !event ||
      !createsMemory ||
      !('participants' in event) ||
      !event.participants.includes(memory.ownerId) ||
      event.monthIndex !== memory.recordedMonthIndex
    ) {
      problems.push(`memory for ${memory.ownerId} has an invalid event reference`);
    }
  }
  return problems;
}

/**
 * Validates that `events` is the complete durable history for `state`: the
 * range covers `archiveFloorSequence..eventSequence` with contiguous
 * sequences, every event is a readable objective event, causal references
 * resolve within the history, and the rolling `WorldState.events` window is
 * exactly its suffix. Throws `ArchiveError` with `IMPORT_INVALID_STATE` for any
 * mismatch so callers never install a partial or fabricated history.
 */
export function validatePortableHistory(
  state: WorldState,
  events: readonly unknown[],
): WorldEvent[] {
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (!Number.isInteger(floor) || floor < 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'Portable history has an invalid archive floor');
  }
  if (!Number.isInteger(head) || head < floor - 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'Portable history head is behind its archive floor');
  }
  if (state.legacyEventsUnavailable !== floor - 1) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      `Portable history legacy events count ${state.legacyEventsUnavailable} does not match floor ${floor}`,
    );
  }

  const expectedCount = head - floor + 1;
  if (events.length !== expectedCount) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      `Portable history has ${events.length} events but the archive range ${floor}..${head} needs ${expectedCount}`,
    );
  }

  const parsed: WorldEvent[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const expectedSequence = floor + index;
    const result = worldEventSchema.safeParse(events[index]);
    if (!result.success) {
      const detail = result.error.issues
        .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
        .join('; ');
      throw new ArchiveError(
        'IMPORT_INVALID_STATE',
        `Portable history event at sequence ${expectedSequence} is invalid: ${detail}`,
      );
    }
    const event = result.data;
    if (event.sequence !== expectedSequence) {
      throw new ArchiveError(
        'IMPORT_INVALID_STATE',
        `Portable history is not contiguous: expected sequence ${expectedSequence} but found ${event.sequence}`,
      );
    }
    if (index > 0 && parsed[index - 1]!.monthIndex > event.monthIndex) {
      throw new ArchiveError(
        'IMPORT_INVALID_STATE',
        `Portable history month order is invalid at sequence ${event.sequence}`,
      );
    }
    parsed.push(event);
  }

  const causalProblems = validateArchiveCausalRefs([], parsed);
  if (causalProblems.length > 0) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      `Portable history has invalid causal references: ${causalProblems.join('; ')}`,
    );
  }

  const projectionProblems = validateObjectiveProjectionRefs(state, parsed);
  if (projectionProblems.length > 0) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      `Portable history has invalid state event references: ${projectionProblems.join('; ')}`,
    );
  }

  const rolling = state.events;
  if (rolling.length > parsed.length) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      'Portable history is shorter than the rolling state event window',
    );
  }
  const suffix = parsed.slice(parsed.length - rolling.length);
  if (hashCanonical(suffix) !== hashCanonical(rolling)) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      'Rolling state events do not match the suffix of the portable history',
    );
  }
  return parsed;
}

function portableHistoryBody(
  state: WorldState,
  events: readonly WorldEvent[],
): PortableHistoryBody {
  return {
    formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    events,
  };
}

/**
 * Builds a checksum-bound portable archive whose nested `objectiveHistory`
 * carries the complete validated durable stream. Oversized output is refused
 * here and in `serializePortableArchive`, before any caller can hand it out.
 */
export function createPortableArchive(
  state: WorldState,
  exportedAtEpochMs: number,
  durableEvents: readonly WorldEvent[],
): PortableArchive {
  const base = createArchive(state, exportedAtEpochMs);
  const parsed = base.state;
  const events = structuredClone(durableEvents) as WorldEvent[];
  validatePortableHistory(parsed, events);
  const body = portableHistoryBody(parsed, events);
  const archive: PortableArchive = {
    ...base,
    objectiveHistory: {
      formatVersion: body.formatVersion,
      archiveFloorSequence: body.archiveFloorSequence,
      headSequence: body.headSequence,
      legacyEventsUnavailable: body.legacyEventsUnavailable,
      events,
      checksum: portableHistoryChecksum(body),
    },
  };
  assertExportSize(archive);
  return archive;
}

/** Serializes a portable archive, measuring the exact UTF-8 output bytes. */
export function serializePortableArchive(archive: PortableArchive): string {
  const text = serializeArchive(archive);
  if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError(
      'EXPORT_TOO_LARGE',
      `Portable save is larger than the ${MAX_ARCHIVE_BYTES} byte export limit`,
    );
  }
  return text;
}

function assertExportSize(archive: PortableArchive): void {
  const bytes = new TextEncoder().encode(JSON.stringify(archive)).byteLength;
  if (bytes > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError(
      'EXPORT_TOO_LARGE',
      `Portable save is ${bytes} bytes; the export limit is ${MAX_ARCHIVE_BYTES} bytes`,
    );
  }
}

/**
 * Parses and fully validates a portable M2 save. The state envelope is
 * validated exactly as before; the nested history must be present (a current M2
 * export without it is incomplete), checksum-bound and consistent with the
 * state before any event is returned.
 */
export function parsePortableArchive(
  text: string,
  options: { maxBytes?: number } = {},
): PortableArchiveContents {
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
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Save archive must be a JSON object');
  }

  const { objectiveHistory, ...envelope } = raw as Record<string, unknown>;
  if (objectiveHistory === undefined) {
    throw new ArchiveError(
      'IMPORT_INVALID_FORMAT',
      'Portable M2 save is incomplete: objectiveHistory is missing',
    );
  }

  const state = validateArchive(envelope);

  const historyResult = portableHistorySchema.safeParse(objectiveHistory);
  if (!historyResult.success) {
    const detail = historyResult.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new ArchiveError('IMPORT_INVALID_FORMAT', `Portable objective history is invalid: ${detail}`);
  }
  const history = historyResult.data;

  // Checksum first: every history field except the checksum itself is covered,
  // so any field tamper is reported as a checksum mismatch rather than as an
  // incidental invariant failure. `exportedAtEpochMs` is outside the history.
  let checksum: string;
  try {
    checksum = portableHistoryChecksum({
      formatVersion: history.formatVersion,
      archiveFloorSequence: history.archiveFloorSequence,
      headSequence: history.headSequence,
      legacyEventsUnavailable: history.legacyEventsUnavailable,
      events: history.events,
    });
  } catch {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Portable objective history cannot be canonicalized');
  }
  if (checksum !== history.checksum) {
    throw new ArchiveError(
      'IMPORT_CHECKSUM_MISMATCH',
      'Portable objective history checksum does not match its events',
    );
  }

  if (
    history.archiveFloorSequence !== state.archiveFloorSequence ||
    history.headSequence !== state.eventSequence ||
    history.legacyEventsUnavailable !== state.legacyEventsUnavailable
  ) {
    throw new ArchiveError(
      'IMPORT_INVALID_STATE',
      'Portable objective history range does not match the world state archive header',
    );
  }

  const objectiveEvents = validatePortableHistory(state, history.events);
  return { state, objectiveEvents };
}

/** Header of the durable objective-event archive for one world. */
export interface ObjectiveArchiveHeader {
  readonly worldId: string;
  readonly formatVersion: typeof OBJECTIVE_ARCHIVE_FORMAT_VERSION;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
}

export type ObjectiveEventBatchKind = 'bootstrap' | 'migration' | 'command' | 'month';

/** One contiguous committed slice of the durable objective-event archive. */
export interface ObjectiveEventBatch {
  readonly worldId: string;
  readonly firstSequence: number;
  readonly lastSequence: number;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly kind: ObjectiveEventBatchKind;
  readonly operationId: string;
  readonly events: readonly WorldEvent[];
  readonly checksum: string;
}

export type ObjectiveEventBatchBody = Omit<ObjectiveEventBatch, 'checksum'>;

/**
 * Builds a checksum-bound batch. The checksum covers every field except itself,
 * so storage metadata and timestamps never enter the canonical archive hash.
 */
export function createObjectiveEventBatch(body: ObjectiveEventBatchBody): ObjectiveEventBatch {
  validateObjectiveEventBatch(body);
  return { ...body, checksum: hashCanonical(body) };
}

function validateObjectiveEventBatch(batch: ObjectiveEventBatchBody): void {
  const { events, firstSequence, lastSequence } = batch;
  if (typeof batch.operationId !== 'string' || batch.operationId.length === 0) {
    throw new Error('Objective event batch requires an operation id');
  }
  if (batch.revisionBefore < 0 || batch.revisionAfter < 0) {
    throw new Error('Objective event batch revisions must be non-negative');
  }
  const advancesRevision = batch.kind === 'command' || batch.kind === 'month';
  if (advancesRevision && batch.revisionAfter !== batch.revisionBefore + 1) {
    throw new Error(`Objective event batch ${batch.kind} must advance revision by exactly one`);
  }
  if (!advancesRevision && (batch.revisionBefore !== 0 || batch.revisionAfter !== 0)) {
    throw new Error(`Objective event batch ${batch.kind} must record revision 0 before and after`);
  }
  // A zero-event history is a header-only archive, never an empty batch.
  if (events.length === 0) {
    throw new Error('Objective event batch requires at least one event');
  }
  if (events[0]!.sequence !== firstSequence) {
    throw new Error('Objective event batch first sequence does not match its first event');
  }
  if (events[events.length - 1]!.sequence !== lastSequence) {
    throw new Error('Objective event batch last sequence does not match its last event');
  }
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    const expected = firstSequence + index;
    if (event.sequence !== expected) {
      throw new Error(`Objective event batch is not contiguous at sequence ${event.sequence}`);
    }
    if (index > 0 && events[index - 1]!.monthIndex > event.monthIndex) {
      throw new Error(`Objective event batch month order is invalid at sequence ${event.sequence}`);
    }
  }
}

/**
 * Causal-reference validation is persistence-owned: a reference must resolve in
 * the already-committed archive or to a strictly earlier event of this batch.
 * The rolling `WorldState.events` window is never consulted.
 */
export function validateArchiveCausalRefs(
  existingArchiveEventIds: Iterable<string>,
  newBatchEvents: readonly WorldEvent[],
): string[] {
  const problems: string[] = [];
  const committed = new Set(existingArchiveEventIds);
  const pending = new Set<string>();
  for (const event of newBatchEvents) {
    if (committed.has(event.id)) problems.push(`event ${event.id} is already archived`);
    if (pending.has(event.id)) problems.push(`duplicate archived event ${event.id}`);
    const causalRefs = 'causalRefs' in event ? event.causalRefs : [];
    for (const ref of causalRefs) {
      if (!committed.has(ref) && !pending.has(ref)) {
        problems.push(`event ${event.id} has an unresolved causal reference ${ref}`);
      }
    }
    pending.add(event.id);
  }
  return problems;
}
