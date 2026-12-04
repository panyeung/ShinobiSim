import { z } from 'zod';

import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { formatSequenceId } from '../simulation/core/ids';
import { checkM3EventParticipantRefs, checkWorldInvariants, createM3ParticipantResolver } from '../simulation/core/invariants';
import { hashWorldState } from '../simulation/core/state';
import { createM1Registry, findContentRegistry, type ContentRegistry } from '../simulation/core/registry';
import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { checkM3EventBudget, M3_MAX_ACTIVE_CONTRACTS, type M3BudgetEmission, type M3BudgetResult } from '../simulation/core/m3Budget';
import {
  ENGINE_VERSION,
  M3_ENGINE_VERSION,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  worldEventSchema,
  worldStateSchema,
  type AnyWorldEvent,
  type M3EntityRef,
  type M3WorldEvent,
  type M3WorldState,
  type WorldEvent,
  type WorldState,
} from '../simulation/core/types';

export const SAVE_FORMAT = 'shinobi-chronicles-save' as const;
export const SAVE_FORMAT_VERSION = 1 as const;
export const OBJECTIVE_ARCHIVE_FORMAT_VERSION = 1 as const;
export const M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION = 2 as const;
export const M3_PORTABLE_HISTORY_FORMAT_VERSION = 2 as const;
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
  state: Pick<WorldState, 'completedTeachings' | 'mentorLinks' | 'relationships' | 'memories'>,
  events: readonly AnyWorldEvent[],
  allowMissingPrefixBeforeSequence?: number,
): string[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  const problems: string[] = [];
  const isUnavailablePrefixRef = (eventId: string): boolean => {
    if (allowMissingPrefixBeforeSequence === undefined) return false;
    const sequence = Number.parseInt(eventId.slice('evt_'.length), 36);
    return Number.isSafeInteger(sequence)
      && sequence > 0
      && sequence < allowMissingPrefixBeforeSequence
      && formatSequenceId('evt', sequence) === eventId;
  };

  for (const record of state.completedTeachings ?? []) {
    const event = byId.get(record.eventId);
    if (!event && isUnavailablePrefixRef(record.eventId)) continue;
    if (
      event?.type !== 'education_completed' ||
      event.payload.teacherId !== record.teacherId ||
      event.payload.learnerId !== record.learnerId ||
      event.monthIndex !== record.completedMonthIndex
    ) problems.push(`completed teaching ${record.teacherId}->${record.learnerId} has an invalid event reference`);
  }
  for (const link of state.mentorLinks ?? []) {
    const event = byId.get(link.educationEventId);
    if (!event && isUnavailablePrefixRef(link.educationEventId)) continue;
    if (
      event?.type !== 'education_completed' ||
      event.payload.teacherId !== link.teacherId ||
      event.payload.learnerId !== link.learnerId ||
      event.monthIndex !== link.establishedMonthIndex
    ) problems.push(`mentor link ${link.teacherId}->${link.learnerId} has an invalid event reference`);
  }
  for (const edge of state.relationships ?? []) {
    const event = byId.get(edge.lastEventId);
    if (!event && isUnavailablePrefixRef(edge.lastEventId)) continue;
    if (
      event?.type !== 'relationship_changed' ||
      event.payload.fromId !== edge.fromId ||
      event.payload.toId !== edge.toId ||
      event.monthIndex !== edge.updatedMonthIndex
    ) problems.push(`relationship ${edge.fromId}->${edge.toId} has an invalid event reference`);
  }
  for (const memory of state.memories ?? []) {
    const event = byId.get(memory.eventId);
    if (!event && isUnavailablePrefixRef(memory.eventId)) continue;
    const createsMemory = event !== undefined && MEMORY_EVENT_TYPES.has(event.type);
    if (
      !event ||
      !createsMemory ||
      !('participants' in event) ||
      !event.participants.some((participant) => typeof participant === 'string'
        ? participant === memory.ownerId
        : participant.kind === 'character' && participant.id === memory.ownerId) ||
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

export interface M3ObjectiveArchiveHeaderV2 extends Omit<ObjectiveArchiveHeader, 'formatVersion'> {
  readonly formatVersion: typeof M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION;
  readonly contractFactsStartSequence: number;
}

export interface M3ArchiveMonthEvent {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly eventFormatVersion?: number;
  readonly commandExecutionId?: string | null;
  readonly [key: string]: unknown;
}

export interface M3ArchiveParticipantContext {
  readonly state: Pick<M3WorldState, 'characters' | 'politics' | 'economy' | 'contracts'>;
  readonly contentEntities: readonly M3EntityRef[];
}

export interface M3PortableObjectiveHistory {
  readonly formatVersion: typeof M3_PORTABLE_HISTORY_FORMAT_VERSION;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
  readonly events: readonly AnyWorldEvent[];
  readonly checksum: string;
}

export interface M3PortableArchive {
  readonly format: typeof SAVE_FORMAT;
  readonly formatVersion: typeof SAVE_FORMAT_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M3_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly state: M3WorldState;
  readonly objectiveHistory: M3PortableObjectiveHistory;
}

export interface M3PortableArchiveContents {
  readonly state: M3WorldState;
  readonly objectiveEvents: AnyWorldEvent[];
}

/** Events must already have passed the version-specific archive event validator. */
export function summarizeValidatedM3ArchiveMonth(
  header: M3ObjectiveArchiveHeaderV2,
  events: readonly M3ArchiveMonthEvent[],
  monthIndex: number,
  participantContext: M3ArchiveParticipantContext,
): { readonly complete: boolean; readonly eventCount: number; readonly birthCount: number; readonly commandExecutionIds: readonly string[] } {
  const incomplete = { complete: false, eventCount: 0, birthCount: 0, commandExecutionIds: [] } as const;
  if (
    !participantContext || !participantContext.state
    || !Array.isArray(participantContext.state.characters)
    || !Array.isArray(participantContext.state.politics?.clans)
    || !Array.isArray(participantContext.state.politics?.offices)
    || !Array.isArray(participantContext.state.politics?.delegations)
    || !Array.isArray(participantContext.state.economy?.settlements)
    || !Array.isArray(participantContext.state.economy?.accounts)
    || !Array.isArray(participantContext.state.contracts)
    || !Array.isArray(participantContext.contentEntities)
    || !header || typeof header.worldId !== 'string' || header.worldId.length === 0
    || header.formatVersion !== M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION
    || !Number.isSafeInteger(header.archiveFloorSequence) || header.archiveFloorSequence < 1
    || !Number.isSafeInteger(header.headSequence) || header.headSequence < header.archiveFloorSequence - 1
    || !Number.isSafeInteger(header.contractFactsStartSequence)
    || header.contractFactsStartSequence < header.archiveFloorSequence || header.contractFactsStartSequence > header.headSequence
    || header.legacyEventsUnavailable !== header.archiveFloorSequence - 1
    || !Number.isSafeInteger(monthIndex) || monthIndex < 0 || monthIndex > MAX_MONTH_INDEX || !Array.isArray(events)
    || events.length !== header.headSequence - header.archiveFloorSequence + 1
  ) return incomplete;

  let previousMonth = -1;
  const validatedEvents: AnyWorldEvent[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const parsed = m3ArchiveEventSchema.safeParse(event);
    if (
      !event || event.sequence !== header.archiveFloorSequence + index
      || !parsed.success
      || !Number.isSafeInteger(event.monthIndex) || event.monthIndex < 0 || event.monthIndex > MAX_MONTH_INDEX || event.monthIndex < previousMonth
      || (('commandExecutionId' in event) && event.commandExecutionId !== null
        && (typeof event.commandExecutionId !== 'string' || event.commandExecutionId.length === 0))
    ) return incomplete;
    validatedEvents.push(parsed.data);
    previousMonth = event.monthIndex;
  }

  const m3Events = validatedEvents.filter(
    (event): event is M3WorldEvent => 'eventFormatVersion' in event && event.eventFormatVersion === 3,
  );
  if (!m3ContractTargetsMatchContent(m3Events, participantContext.contentEntities)) return incomplete;
  const participantResolver = createM3ParticipantResolver(
    participantContext.state,
    participantContext.contentEntities,
    m3Events,
  );
  if (checkM3EventParticipantRefs(m3Events, participantResolver).length > 0) return incomplete;

  const monthEvents = validatedEvents.filter((event) => event.monthIndex === monthIndex);
  const monthMarkers = monthEvents.filter((event) => event.type === 'month_advanced');
  const complete = monthIndex === 0
    ? header.archiveFloorSequence === 1 && monthMarkers.length === 0
    : monthMarkers.length === 1 && monthEvents[0]?.type === 'month_advanced';
  if (!complete) return incomplete;

  return {
    complete: true,
    eventCount: monthEvents.length,
    birthCount: monthEvents.filter((event) => event.type === 'character_born').length,
    commandExecutionIds: [...new Set(monthEvents.flatMap((event) => {
      const id = 'commandExecutionId' in event ? event.commandExecutionId : null;
      return typeof id === 'string' ? [id] : [];
    }))].sort(),
  };
}

function m3ContractTargetsMatchContent(
  events: readonly AnyWorldEvent[],
  contentEntities: readonly M3EntityRef[],
): boolean {
  const provinceIds = new Set(contentEntities.filter((entity) => entity.kind === 'province').map((entity) => entity.id));
  return events.every((event) => event.type !== 'contract_created'
    || event.payload.objective.kind !== 'reach_province'
    || provinceIds.has(event.payload.objective.targetProvinceId));
}

/** Builds the M3 budget input from a complete validated archive month. */
export function checkM3ArchiveMonthBudget(
  header: M3ObjectiveArchiveHeaderV2,
  events: readonly M3ArchiveMonthEvent[],
  monthIndex: number,
  participantContext: M3ArchiveParticipantContext,
): M3BudgetResult {
  const summary = summarizeValidatedM3ArchiveMonth(header, events, monthIndex, participantContext);
  if (!summary.complete) return { ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' };
  const activeContractIds = activeM3ContractsAtMonthEntry(header, events, monthIndex);
  if (activeContractIds === null) return { ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' };
  return budgetForValidatedMonth(events.filter((event) => event.monthIndex === monthIndex), monthIndex, activeContractIds);
}

function activeM3ContractsAtMonthEntry(
  header: M3ObjectiveArchiveHeaderV2,
  events: readonly M3ArchiveMonthEvent[],
  monthIndex: number,
): readonly string[] | null {
  const marker = monthIndex === 0
    ? undefined
    : events.find((event) => event.monthIndex === monthIndex && event.type === 'month_advanced');
  if (monthIndex > 0 && !marker) return null;

  const active = new Set<string>();
  const created = new Set<string>();
  const pendingSettlementOutcomes = new Map<string, 'completed' | 'failed' | 'cancelled'>();
  let activeAtEntry: readonly string[] | null = monthIndex === 0 ? [] : null;
  for (const event of events) {
    if (marker && event.sequence === marker.sequence) {
      activeAtEntry = [...active];
      continue;
    }
    if (event.sequence < header.contractFactsStartSequence) continue;
    if (!('eventFormatVersion' in event) || event.eventFormatVersion !== 3) continue;
    const parsed = m3ArchiveEventSchema.safeParse(event);
    if (!parsed.success) return null;
    if (parsed.data.type === 'contract_created') {
      if (created.has(parsed.data.payload.contractId) || active.has(parsed.data.payload.contractId)) return null;
      created.add(parsed.data.payload.contractId);
      active.add(parsed.data.payload.contractId);
    } else if (
      parsed.data.type === 'contract_completed'
      || parsed.data.type === 'contract_failed'
      || parsed.data.type === 'contract_cancelled'
    ) {
      const { contractId, outcome } = parsed.data.payload;
      if (!active.has(contractId) || pendingSettlementOutcomes.has(contractId)) return null;
      pendingSettlementOutcomes.set(contractId, outcome);
    } else if (parsed.data.type === 'contract_settled') {
      const { contractId, outcome } = parsed.data.payload;
      if (!active.has(contractId) || pendingSettlementOutcomes.get(contractId) !== outcome) return null;
      active.delete(contractId);
      pendingSettlementOutcomes.delete(contractId);
    }
    if (active.size > M3_MAX_ACTIVE_CONTRACTS) return null;
  }
  if (pendingSettlementOutcomes.size > 0 || activeAtEntry === null) return null;
  return activeAtEntry;
}

function budgetForValidatedMonth(
  monthEvents: readonly M3ArchiveMonthEvent[],
  monthIndex: number,
  activeContractIdsAtMonthEntry: readonly string[],
): M3BudgetResult {
  const emissions: M3BudgetEmission[] = [];
  let legacyEventCount = 0;
  for (const event of monthEvents) {
    const parsed = m3ArchiveEventSchema.safeParse(event);
    if (!parsed.success) return { ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' };
    if (!('eventFormatVersion' in parsed.data) || parsed.data.eventFormatVersion !== 3) {
      legacyEventCount += 1;
      continue;
    }

    const m3Event = parsed.data as M3WorldEvent;
    const budgetClass = m3Event.budgetClass;
    const source: M3BudgetEmission['source'] = budgetClass === 'initialization' || budgetClass === 'migration'
      ? budgetClass
      : budgetClass === 'public_command' ? 'public_command' : 'monthly';
    const contractRefs = m3Event.participants.filter((participant) => participant.kind === 'contract');
    const payloadContractId = 'contractId' in m3Event.payload
      ? m3Event.payload.contractId
      : undefined;
    const settlementId = m3Event.type === 'settlement_month_settled'
      ? m3Event.payload.settlementId
      : null;
    if (
      contractRefs.length > 1
      || (budgetClass === 'contract_monthly' && contractRefs.length !== 1)
      || (payloadContractId !== undefined && contractRefs.length === 1 && payloadContractId !== contractRefs[0]!.id)
      || (budgetClass === 'economy_monthly' && (
        m3Event.type !== 'settlement_month_settled'
        || m3Event.participants.filter((participant) => participant.kind === 'settlement').length !== 1
        || m3Event.participants.find((participant) => participant.kind === 'settlement')?.id !== settlementId
      ))
    ) return { ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' };

    emissions.push({
      budgetClass,
      source,
      commandExecutionId: m3Event.commandExecutionId,
      contractId: source === 'monthly' ? contractRefs[0]?.id ?? null : null,
      settlementId,
    });
  }

  return checkM3EventBudget({
    monthIndex,
    historyComplete: true,
    legacyEventCount,
    activeContractIdsAtMonthEntry,
    emissions,
  });
}

const m3PortableEnvelopeSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(SAVE_FORMAT_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.string().min(1),
  contentManifestHash: z.string().regex(HASH),
  checksum: z.string().regex(HASH),
  exportedAtEpochMs: z.number().int().min(0),
  state: z.unknown(),
  objectiveHistory: z.unknown(),
}).strict();

const m3PortableHistorySchema = z.object({
  formatVersion: z.literal(M3_PORTABLE_HISTORY_FORMAT_VERSION),
  archiveFloorSequence: z.number().int().min(1),
  headSequence: z.number().int().nonnegative(),
  legacyEventsUnavailable: z.number().int().nonnegative(),
  contractFactsStartSequence: z.number().int().min(1),
  events: z.array(z.unknown()),
  checksum: z.string().regex(HASH),
}).strict();

function m3PortableHistoryBody(history: Omit<M3PortableObjectiveHistory, 'checksum'>) {
  return {
    formatVersion: history.formatVersion,
    archiveFloorSequence: history.archiveFloorSequence,
    headSequence: history.headSequence,
    legacyEventsUnavailable: history.legacyEventsUnavailable,
    contractFactsStartSequence: history.contractFactsStartSequence,
    events: history.events,
  };
}

function m3PortableHistoryChecksum(body: ReturnType<typeof m3PortableHistoryBody>): string {
  return hashCanonical(body);
}

function validateM3PortableHistory(
  state: M3WorldState,
  rawEvents: readonly unknown[],
  contentEntities: readonly M3EntityRef[],
): AnyWorldEvent[] {
  const events: AnyWorldEvent[] = [];
  for (let index = 0; index < rawEvents.length; index += 1) {
    const result = m3ArchiveEventSchema.safeParse(rawEvents[index]);
    const event = result.success ? result.data : null;
    const expectedSequence = state.archiveFloorSequence + index;
    if (
      !event
      || event.sequence !== expectedSequence
      || (expectedSequence >= state.contractFactsStartSequence
        && (!('eventFormatVersion' in event) || event.eventFormatVersion !== 3))
      || (index > 0 && events[index - 1]!.monthIndex > event.monthIndex)
    ) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 portable history is invalid at sequence ${expectedSequence}`);
    }
    events.push(event);
  }
  if (state.origin !== 'new') {
    // A migrated world pins its contract facts to the `world_migrated` marker,
    // so the boundary must identify that exact M3 event. A later boundary would
    // skip the marker and accept a chronology the migration never produces.
    const boundaryEvent = events.find((event) => event.sequence === state.contractFactsStartSequence);
    if (
      !boundaryEvent
      || boundaryEvent.type !== 'world_migrated'
      || !('eventFormatVersion' in boundaryEvent)
      || boundaryEvent.eventFormatVersion !== 3
    ) {
      throw new ArchiveError(
        'IMPORT_INVALID_STATE',
        'Migrated M3 portable history must start contract facts at its world_migrated marker',
      );
    }
  }
  if (!m3ContractTargetsMatchContent(events, contentEntities)) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'Archived contract target must match pinned map content');
  }
  const header: M3ObjectiveArchiveHeaderV2 = {
    worldId: state.worldId,
    formatVersion: M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
  };
  const context: M3ArchiveParticipantContext = { state, contentEntities };
  const summary = summarizeValidatedM3ArchiveMonth(header, events, state.clock.monthIndex, context);
  if (!summary.complete) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 portable history is incomplete or has unresolved references');
  }
  if (
    summary.eventCount !== state.currentMonthEventCount
    || summary.birthCount !== state.currentMonthBirthCount
    || hashCanonical(summary.commandExecutionIds) !== hashCanonical(state.currentMonthCommandExecutionIds)
  ) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 portable history counters do not match the world state');
  }
  const firstM3Event = events.find((event) => event.sequence >= state.contractFactsStartSequence);
  const m3Months = [...new Set(events
    .filter((event) => event.sequence >= state.contractFactsStartSequence && 'eventFormatVersion' in event && event.eventFormatVersion === 3)
    .map((event) => event.monthIndex))];
  if (!firstM3Event || m3Months.length !== state.clock.monthIndex - firstM3Event.monthIndex + 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 portable history is missing a month between its fact boundary and head');
  }
  for (const monthIndex of m3Months) {
    const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
    const markers = monthEvents.filter((event) => event.type === 'month_advanced');
    const complete = monthIndex === 0
      ? state.archiveFloorSequence === 1 && markers.length === 0
      : markers.length === 1 && monthEvents[0]?.type === 'month_advanced';
    if (!complete) throw new ArchiveError('IMPORT_INVALID_STATE', `M3 portable month ${monthIndex} is incomplete`);
    const activeContractIds = activeM3ContractsAtMonthEntry(header, events, monthIndex);
    if (activeContractIds === null) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 portable month ${monthIndex} has invalid contract history at month entry`);
    }
    const budget = budgetForValidatedMonth(monthEvents, monthIndex, activeContractIds);
    if (!budget.ok) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 portable month ${monthIndex} exceeds its budget: ${budget.code}`);
    }
  }
  const rolling = events.slice(-state.events.length);
  if (hashCanonical(rolling) !== hashCanonical(state.events)) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 rolling event window does not match portable history');
  }
  const causalProblems = validateArchiveCausalRefs([], events as WorldEvent[]);
  if (causalProblems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M3 portable history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state,
    events,
    state.migrationSource === undefined ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M3 portable history has invalid state event references: ${projectionProblems.join('; ')}`);
  }
  return events;
}

/** Creates an M3 portable save without changing the frozen M2 v1 parser. */
export function createM3PortableArchive(
  rawState: M3WorldState,
  exportedAtEpochMs: number,
  durableEvents: readonly AnyWorldEvent[],
  contentRegistry: ContentRegistry,
): M3PortableArchive {
  if (!Number.isInteger(exportedAtEpochMs) || exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(exportedAtEpochMs)}`);
  }
  const stateResult = m3WorldStateSchema.safeParse(rawState);
  if (!stateResult.success) throw invalidState(stateResult.error);
  const state = stateResult.data;
  const context = m3PortableContext(state, contentRegistry);
  const events = validateM3PortableHistory(state, durableEvents, context.contentEntities);
  const historyBody = m3PortableHistoryBody({
    formatVersion: M3_PORTABLE_HISTORY_FORMAT_VERSION,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events,
  });
  const archive: M3PortableArchive = {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    hashAlgorithm: HASH_VERSION,
    engineVersion: M3_ENGINE_VERSION,
    contentManifestHash: state.content.hash,
    checksum: hashCanonical(state),
    exportedAtEpochMs,
    state: structuredClone(state),
    objectiveHistory: { ...historyBody, checksum: m3PortableHistoryChecksum(historyBody) },
  };
  assertM3ExportSize(archive);
  return archive;
}

export function serializeM3PortableArchive(archive: M3PortableArchive): string {
  const text = JSON.stringify(archive);
  if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError('EXPORT_TOO_LARGE', `Portable save is larger than the ${MAX_ARCHIVE_BYTES} byte export limit`);
  }
  return text;
}

function assertM3ExportSize(archive: M3PortableArchive): void {
  if (new TextEncoder().encode(JSON.stringify(archive)).byteLength > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError('EXPORT_TOO_LARGE', `Portable save is larger than the ${MAX_ARCHIVE_BYTES} byte export limit`);
  }
}

export function parseM3PortableArchive(
  text: string,
  contentRegistry: ContentRegistry,
  options: { maxBytes?: number } = {},
): M3PortableArchiveContents {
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
  const envelope = m3PortableEnvelopeSchema.safeParse(raw);
  if (!envelope.success) throw new ArchiveError('IMPORT_INVALID_FORMAT', 'M3 portable save envelope is invalid');
  if (envelope.data.engineVersion !== M3_ENGINE_VERSION) {
    throw new ArchiveError('IMPORT_INCOMPATIBLE', `Save requires engine ${envelope.data.engineVersion}; this build is ${M3_ENGINE_VERSION}`);
  }
  if (envelope.data.contentManifestHash !== (envelope.data.state as { content?: { hash?: unknown } })?.content?.hash) {
    throw new ArchiveError('IMPORT_INCOMPATIBLE', 'M3 content manifest does not match the archived world');
  }
  const stateResult = m3WorldStateSchema.safeParse(envelope.data.state);
  if (!stateResult.success) throw invalidState(stateResult.error);
  const state = stateResult.data;
  const context = m3PortableContext(state, contentRegistry);
  if (hashCanonical(state) !== envelope.data.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'M3 save checksum does not match its state');
  }
  const history = m3PortableHistorySchema.safeParse(envelope.data.objectiveHistory);
  if (!history.success) throw new ArchiveError('IMPORT_INVALID_FORMAT', 'M3 portable history header is invalid');
  const historyData = history.data;
  const historyBody = m3PortableHistoryBody(historyData as Omit<M3PortableObjectiveHistory, 'checksum'>);
  if (m3PortableHistoryChecksum(historyBody) !== historyData.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'M3 portable history checksum does not match its events');
  }
  if (
    historyData.archiveFloorSequence !== state.archiveFloorSequence
    || historyData.headSequence !== state.eventSequence
    || historyData.legacyEventsUnavailable !== state.legacyEventsUnavailable
    || historyData.contractFactsStartSequence !== state.contractFactsStartSequence
  ) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 portable history range does not match the world state');
  const objectiveEvents = validateM3PortableHistory(state, historyData.events, context.contentEntities);
  return { state, objectiveEvents };
}

function m3PortableContext(state: M3WorldState, registry: ContentRegistry): M3ArchiveParticipantContext {
  if (registry.manifest().hash !== state.content.hash) {
    throw new ArchiveError('IMPORT_INCOMPATIBLE', 'M3 save content manifest is not available in this build');
  }
  try {
    const map = registry.m3Map();
    const provinceIds = new Set(map.provinceIds);
    const controlledProvinceIds = Object.keys(state.politics.provinceControlById);
    const pinnedSettlements = new Map(map.settlements.map(({ settlementId, provinceId }) => [settlementId, provinceId]));
    const stateSettlementIds = new Set(state.economy.settlements.map(({ settlementId }) => settlementId));
    const pinnedOffices = new Map(map.offices.map(({ officeId, settlementId }) => [officeId, settlementId]));
    const stateOffices = new Map(state.politics.offices.map(({ officeId, settlementId }) => [officeId, settlementId]));
    const pinnedAuthorities = new Map(map.offices.map(({ settlementId, officeId }) => [settlementId, officeId]));
    const stateAuthorities = new Map(Object.entries(state.politics.settlementAuthorityById));
    const pinnedClanIds = new Set(map.clans.map(({ clanId }) => clanId));
    const stateClanIds = new Set(state.politics.clans.map(({ clanId }) => clanId));
    if (controlledProvinceIds.length !== provinceIds.size
      || controlledProvinceIds.some((provinceId) => !provinceIds.has(provinceId))
      || stateSettlementIds.size !== pinnedSettlements.size
      || state.economy.settlements.some((settlement) => pinnedSettlements.get(settlement.settlementId) !== settlement.provinceId)
      || stateOffices.size !== pinnedOffices.size
      || [...pinnedOffices].some(([officeId, settlementId]) => stateOffices.get(officeId) !== settlementId)
      || stateAuthorities.size !== pinnedAuthorities.size
      || [...pinnedAuthorities].some(([settlementId, officeId]) => stateAuthorities.get(settlementId) !== officeId)
      || stateClanIds.size !== pinnedClanIds.size
      || [...pinnedClanIds].some((clanId) => !stateClanIds.has(clanId))
      || state.characters.some((character) => !provinceIds.has(character.locationId))
      || state.contracts.some((contract) => contract.objective.kind === 'reach_province'
        && !provinceIds.has(contract.objective.targetProvinceId))) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 province controls, settlements and contract targets must match pinned map content');
    }
    return {
      state,
      contentEntities: map.provinceIds.map((id) => ({ kind: 'province', id })),
    };
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError('IMPORT_INCOMPATIBLE', 'M3 save requires a valid pinned M3 content registry');
  }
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
