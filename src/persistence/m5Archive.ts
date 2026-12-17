import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical, sha256Hex } from '../simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../simulation/core/ids';
import { m4ArchiveEventSchema } from '../simulation/core/m4Types';
import { M5_MONTHLY_CLASS_CAPS, isM5BudgetClassAllowedForSource } from '../simulation/core/m5Budget';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from '../simulation/core/m5State';
import {
  M5_CONTENT_PACK_VERSION,
  M5_DURABLE_FORMAT_VERSION,
  M5_ENGINE_VERSION,
  M5_EVENT_BUDGET_CLASSES,
  M5_EVENT_FORMAT_VERSION,
  M5_MAX_CAPTIVITY_COMMAND_EVENTS,
  M5_MAX_COMBAT_COMMAND_EVENTS,
  M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M5_MAX_ORDINARY_COMMAND_EVENTS,
  M5_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M5_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M5_MAX_SANDBOX_COMMAND_EVENTS,
  M5_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M5_MONTH_EVENT_CAP,
  M5_MONTH_ZERO_ENVELOPE,
  M5_PORTABLE_HISTORY_FORMAT_VERSION,
  M5_PORTABLE_OUTER_FORMAT_VERSION,
  M5_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M5_PUBLIC_COMMAND_CAP,
  M5_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M5_SCHEMA_VERSION,
  m5ArchiveEventSchema,
  type M5ArchiveEvent,
  type M5BudgetClass,
  type M5DurableHeaderV4,
  type M5PortableHistoryV4,
  type M5WorldState,
  type M5WorldUpgradedEvent,
} from '../simulation/core/m5Types';
import {
  MAX_BIRTHS_PER_MONTH,
  commandIdSchema,
  eventIdSchema,
  worldIdSchema,
  type AnyWorldEvent,
} from '../simulation/core/types';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  SAVE_FORMAT,
  SAVE_FORMAT_VERSION,
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
} from './archive';

export const M5_DURABLE_HEADER_FORMAT_VERSION = M5_DURABLE_FORMAT_VERSION;
export const M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION = M5_PORTABLE_HISTORY_FORMAT_VERSION;
export const M5_PORTABLE_OUTER_FORMAT_VERSION_FROZEN = M5_PORTABLE_OUTER_FORMAT_VERSION;
export const M5_ARCHIVE_CONTENT_VERSION = M5_CONTENT_PACK_VERSION;

export { M5_PORTABLE_HISTORY_FORMAT_VERSION } from '../simulation/core/m5Types';
export type { M5DurableHeaderV4, M5PortableHistoryV4 } from '../simulation/core/m5Types';

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const SAFE_POSITIVE = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const sha256HexSchema = z.string().regex(SHA256_HEX);
const prefixedSha256Schema = z.string().regex(PREFIXED_SHA256);
const m5OriginSchema = z.union([
  z.literal('new'),
  z.string().regex(/^migrated:[0-9a-f]{64}$/),
]);
const m5BudgetCountsSchema = z.object({
  initialization: SAFE_NON_NEGATIVE,
  migration: SAFE_NON_NEGATIVE,
  inherited_pipeline: SAFE_NON_NEGATIVE,
  economy_monthly: SAFE_NON_NEGATIVE,
  contract_monthly: SAFE_NON_NEGATIVE,
  politics_monthly: SAFE_NON_NEGATIVE,
  public_command: SAFE_NON_NEGATIVE,
  combat: SAFE_NON_NEGATIVE,
  captivity: SAFE_NON_NEGATIVE,
  health_monthly: SAFE_NON_NEGATIVE,
  clan_leadership: SAFE_NON_NEGATIVE,
  sandbox: SAFE_NON_NEGATIVE,
  player_action: SAFE_NON_NEGATIVE,
}).strict();

const M5_MONTH_ZERO_CLASSES: readonly M5BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

function isSortedUnique(values: readonly string[]): boolean {
  return values.every((value, index) => index === 0 || compareStableIds(values[index - 1]!, value) < 0);
}

function monthlyClassCap(budgetClass: M5BudgetClass, monthIndex: number, hasEncounter: boolean): number {
  if (budgetClass === 'public_command') {
    if (monthIndex === 0) return M5_PUBLIC_COMMAND_MONTH_ZERO_CAP;
    return hasEncounter ? M5_PUBLIC_COMMAND_ENCOUNTER_CAP : M5_PUBLIC_COMMAND_CAP;
  }
  return M5_MONTHLY_CLASS_CAPS[budgetClass];
}

export interface M5PortableArchive {
  readonly format: typeof SAVE_FORMAT;
  readonly formatVersion: typeof SAVE_FORMAT_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M5_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly state: M5WorldState;
  readonly objectiveHistory: M5PortableHistoryV4;
}

export interface M5PortableArchiveContents {
  readonly state: M5WorldState;
  readonly history: M5PortableHistoryV4;
  readonly objectiveEvents: M5ArchiveEvent[];
}

export interface M5ArchiveValidationOptions {
  readonly officeProvinceById?: Readonly<Record<string, string>>;
}

export type M5PortableHistoryChecksumBody = Omit<M5PortableHistoryV4, 'events' | 'checksum'> & {
  readonly events: readonly unknown[];
};

type M5PortableHistoryV4Structure = Omit<M5PortableHistoryV4, 'events'> & {
  readonly events: unknown[];
};

type ParsedM5History = {
  readonly events: M5ArchiveEvent[];
  readonly marker: M5WorldUpgradedEvent;
};

const m5DurableHeaderV4Shape = z.object({
  worldId: worldIdSchema,
  formatVersion: z.literal(M5_DURABLE_HEADER_FORMAT_VERSION),
  engineVersion: z.literal(M5_ENGINE_VERSION),
  schemaVersion: z.literal(M5_SCHEMA_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  seed: z.string().min(1).max(128),
  revision: SAFE_NON_NEGATIVE,
  origin: m5OriginSchema,
  contentVersion: z.literal(M5_ARCHIVE_CONTENT_VERSION),
  contentHash: prefixedSha256Schema,
  sourceWorldId: worldIdSchema,
  sourceArchiveFloorSequence: SAFE_POSITIVE,
  sourceLegacyEventsUnavailable: SAFE_NON_NEGATIVE,
  sourceHistoryDigest: sha256HexSchema,
  migrationId: sha256HexSchema,
  worldUpgradedEventId: eventIdSchema,
  worldUpgradedSequence: SAFE_POSITIVE,
  archiveFloorSequence: SAFE_POSITIVE,
  headSequence: SAFE_NON_NEGATIVE,
  legacyEventsUnavailable: SAFE_NON_NEGATIVE,
  contractFactsStartSequence: SAFE_POSITIVE,
  currentMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  currentMonthEventCount: z.number().int().min(0).max(M5_MONTH_EVENT_CAP),
  currentMonthBirthCount: z.number().int().min(0).max(MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(M5_MAX_PUBLIC_COMMAND_EXECUTIONS).refine(
    isSortedUnique,
    'Command execution IDs must be unique and sorted by stable ID',
  ),
  currentMonthCombatEncounterCount: z.union([z.literal(0), z.literal(1)]),
  currentMonthBudgetCounts: m5BudgetCountsSchema,
}).strict();

function refineM5HeaderRelations(
  header: z.infer<typeof m5DurableHeaderV4Shape>,
  context: z.RefinementCtx,
): void {
  if (header.sourceArchiveFloorSequence > header.archiveFloorSequence) {
    context.addIssue({
      code: 'custom',
      path: ['sourceArchiveFloorSequence'],
      message: 'Source archive floor cannot follow the target archive floor',
    });
  }
  if (header.archiveFloorSequence > header.headSequence + 1) {
    context.addIssue({
      code: 'custom',
      path: ['archiveFloorSequence'],
      message: 'Archive floor cannot follow the event head',
    });
  }
  if (header.worldUpgradedSequence < header.archiveFloorSequence
    || header.worldUpgradedSequence > header.headSequence) {
    context.addIssue({
      code: 'custom',
      path: ['worldUpgradedSequence'],
      message: 'World upgrade marker must lie inside the available archive',
    });
  }
  if (header.contractFactsStartSequence < header.archiveFloorSequence
    || header.contractFactsStartSequence > header.headSequence) {
    context.addIssue({
      code: 'custom',
      path: ['contractFactsStartSequence'],
      message: 'Contract fact boundary must lie inside the available archive',
    });
  }
  if (header.sourceLegacyEventsUnavailable !== header.sourceArchiveFloorSequence - 1) {
    context.addIssue({
      code: 'custom',
      path: ['sourceLegacyEventsUnavailable'],
      message: 'Unavailable source history must match its archive floor',
    });
  }
  if (header.legacyEventsUnavailable !== header.archiveFloorSequence - 1) {
    context.addIssue({
      code: 'custom',
      path: ['legacyEventsUnavailable'],
      message: 'Unavailable target history must match its archive floor',
    });
  }
  const expectedMigrationId = computeM5MigrationId(
    header.sourceWorldId,
    header.sourceArchiveFloorSequence,
    header.sourceLegacyEventsUnavailable,
    header.sourceHistoryDigest,
    header.contentHash,
  );
  if (header.migrationId !== expectedMigrationId) {
    context.addIssue({
      code: 'custom',
      path: ['migrationId'],
      message: 'Migration ID must hash the source and target identity fields',
    });
  }
  if (header.origin !== 'new' && header.origin !== `migrated:${header.migrationId}`) {
    context.addIssue({
      code: 'custom',
      path: ['origin'],
      message: 'Migrated origin must embed the header migration ID',
    });
  }
  const expectedWorldId = deriveStableId('world', canonicalJson([
    M5_ENGINE_VERSION,
    M5_SCHEMA_VERSION,
    header.contentHash,
    header.seed,
    header.origin,
  ]));
  if (header.worldId !== expectedWorldId) {
    context.addIssue({
      code: 'custom',
      path: ['worldId'],
      message: 'M5 world ID must derive from version, content, seed and origin',
    });
  }
  const hasEncounter = header.currentMonthCombatEncounterCount > 0;
  let budgetTotal = 0;
  for (const budgetClass of M5_EVENT_BUDGET_CLASSES) {
    const count = header.currentMonthBudgetCounts[budgetClass];
    budgetTotal += count;
    const cap = monthlyClassCap(budgetClass, header.currentMonthIndex, hasEncounter);
    if (count > cap) {
      context.addIssue({
        code: 'custom',
        path: ['currentMonthBudgetCounts', budgetClass],
        message: `Current-month ${budgetClass} budget count ${count} exceeds its ${cap} cap`,
      });
    }
  }
  const totalCap = header.currentMonthIndex === 0 ? M5_MONTH_ZERO_ENVELOPE : M5_MONTH_EVENT_CAP;
  if (budgetTotal > totalCap) {
    context.addIssue({
      code: 'custom',
      path: ['currentMonthBudgetCounts'],
      message: `Current-month budget total ${budgetTotal} exceeds the ${totalCap} cap`,
    });
  }
}

const m5DurableHeaderV4BodySchema = m5DurableHeaderV4Shape.superRefine(refineM5HeaderRelations);
const m5DurableHeaderV4Schema = m5DurableHeaderV4Shape
  .extend({ checksum: prefixedSha256Schema })
  .strict()
  .superRefine(refineM5HeaderRelations);

const m5PortableHistoryV4Shape = z.object({
  formatVersion: z.literal(M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION),
  worldId: worldIdSchema,
  hashAlgorithm: z.literal(HASH_VERSION),
  sourceWorldId: worldIdSchema,
  sourceArchiveFloorSequence: SAFE_POSITIVE,
  sourceLegacyEventsUnavailable: SAFE_NON_NEGATIVE,
  sourceHistoryDigest: sha256HexSchema,
  migrationId: sha256HexSchema,
  worldUpgradedEventId: eventIdSchema,
  worldUpgradedSequence: SAFE_POSITIVE,
  archiveFloorSequence: SAFE_POSITIVE,
  headSequence: SAFE_NON_NEGATIVE,
  legacyEventsUnavailable: SAFE_NON_NEGATIVE,
  contractFactsStartSequence: SAFE_POSITIVE,
  events: z.array(z.unknown()),
  checksum: prefixedSha256Schema,
}).strict();

type M5HistoryRelationFields = {
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly archiveFloorSequence: number;
  readonly worldUpgradedSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
};

function refineM5HistoryRelations(history: M5HistoryRelationFields, context: z.RefinementCtx): void {
  if (history.sourceArchiveFloorSequence > history.archiveFloorSequence) {
    context.addIssue({
      code: 'custom',
      path: ['sourceArchiveFloorSequence'],
      message: 'Source archive floor cannot follow the target archive floor',
    });
  }
  if (history.archiveFloorSequence > history.headSequence + 1) {
    context.addIssue({
      code: 'custom',
      path: ['archiveFloorSequence'],
      message: 'Archive floor cannot follow the event head',
    });
  }
  if (history.worldUpgradedSequence < history.archiveFloorSequence
    || history.worldUpgradedSequence > history.headSequence) {
    context.addIssue({
      code: 'custom',
      path: ['worldUpgradedSequence'],
      message: 'World upgrade marker must lie inside the available archive',
    });
  }
  if (history.contractFactsStartSequence < history.archiveFloorSequence
    || history.contractFactsStartSequence > history.headSequence) {
    context.addIssue({
      code: 'custom',
      path: ['contractFactsStartSequence'],
      message: 'Contract fact boundary must lie inside the available archive',
    });
  }
  if (history.sourceLegacyEventsUnavailable !== history.sourceArchiveFloorSequence - 1) {
    context.addIssue({
      code: 'custom',
      path: ['sourceLegacyEventsUnavailable'],
      message: 'Unavailable source history must match its archive floor',
    });
  }
  if (history.legacyEventsUnavailable !== history.archiveFloorSequence - 1) {
    context.addIssue({
      code: 'custom',
      path: ['legacyEventsUnavailable'],
      message: 'Unavailable target history must match its archive floor',
    });
  }
}

const m5PortableHistoryV4BodySchema = m5PortableHistoryV4Shape
  .omit({ checksum: true })
  .superRefine(refineM5HistoryRelations);
const m5PortableHistoryV4Schema = m5PortableHistoryV4Shape.superRefine(refineM5HistoryRelations);

const m5PortableOuterSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(M5_PORTABLE_OUTER_FORMAT_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.string().min(1),
  contentManifestHash: prefixedSha256Schema,
  checksum: prefixedSha256Schema,
  exportedAtEpochMs: z.number().int().min(0),
  state: z.unknown(),
  objectiveHistory: z.unknown(),
}).strict();

function schemaDetail(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function invalidFormat(message: string): ArchiveError {
  return new ArchiveError('IMPORT_INVALID_FORMAT', message);
}

function invalidState(message: string): ArchiveError {
  return new ArchiveError('IMPORT_INVALID_STATE', message);
}

function incompatible(message: string): ArchiveError {
  return new ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function checksumMismatch(message: string): ArchiveError {
  return new ArchiveError('IMPORT_CHECKSUM_MISMATCH', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Lowercase SHA-256 over the validated available source range only. */
export function computeM5SourceHistoryDigest(
  archiveFloorSequence: number,
  legacyEventsUnavailable: number,
  events: readonly unknown[],
): string {
  if (!Number.isSafeInteger(archiveFloorSequence) || archiveFloorSequence < 1) {
    throw new RangeError(`Invalid source archive floor: ${String(archiveFloorSequence)}`);
  }
  if (!Number.isSafeInteger(legacyEventsUnavailable) || legacyEventsUnavailable < 0) {
    throw new RangeError(`Invalid source unavailable count: ${String(legacyEventsUnavailable)}`);
  }
  return sha256Hex(canonicalJson({ archiveFloorSequence, legacyEventsUnavailable, events }));
}

/** Lowercase SHA-256 over the source range and pinned target content identity. */
export function computeM5MigrationId(
  sourceWorldId: string,
  sourceArchiveFloorSequence: number,
  sourceLegacyEventsUnavailable: number,
  sourceHistoryDigest: string,
  targetContentHash: string,
): string {
  if (!Number.isSafeInteger(sourceArchiveFloorSequence) || sourceArchiveFloorSequence < 1) {
    throw new RangeError(`Invalid source archive floor: ${String(sourceArchiveFloorSequence)}`);
  }
  if (!Number.isSafeInteger(sourceLegacyEventsUnavailable) || sourceLegacyEventsUnavailable < 0) {
    throw new RangeError(`Invalid source unavailable count: ${String(sourceLegacyEventsUnavailable)}`);
  }
  return sha256Hex(canonicalJson([
    sourceWorldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    targetContentHash,
  ]));
}

function hashWithoutChecksum(body: object): string {
  const content: Record<string, unknown> = { ...body };
  delete content.checksum;
  return hashCanonical(content);
}

export function m5DurableHeaderChecksum(body: Omit<M5DurableHeaderV4, 'checksum'>): string {
  return hashWithoutChecksum(body);
}

export function m5PortableHistoryChecksum(body: M5PortableHistoryChecksumBody): string {
  return hashWithoutChecksum(body);
}

export function validateM5DurableHeaderV4(value: unknown): M5DurableHeaderV4 {
  const parsed = m5DurableHeaderV4Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M5 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const header = parsed.data as unknown as M5DurableHeaderV4;
  if (m5DurableHeaderChecksum(header) !== header.checksum) {
    throw checksumMismatch('M5 durable header checksum does not match its fields');
  }
  return header;
}

export function createM5DurableHeaderV4(body: Omit<M5DurableHeaderV4, 'checksum'>): M5DurableHeaderV4 {
  const parsed = m5DurableHeaderV4BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M5 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const checksum = m5DurableHeaderChecksum(parsed.data as unknown as Omit<M5DurableHeaderV4, 'checksum'>);
  return validateM5DurableHeaderV4({ ...parsed.data, checksum });
}

function isCountedEventFormat(event: M5ArchiveEvent): boolean {
  const candidate = event as { readonly eventFormatVersion?: number };
  return candidate.eventFormatVersion === 3
    || candidate.eventFormatVersion === 4
    || candidate.eventFormatVersion === 5;
}

function hasCanonicalParticipants(event: M5ArchiveEvent): boolean {
  const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
  if (format === undefined || format < 3) return true;
  const refs = (event as { readonly participants?: readonly { kind?: unknown; id?: unknown }[] }).participants;
  if (!Array.isArray(refs)) return true;
  return refs.every((ref, index) => index === 0
    || (typeof refs[index - 1]!.kind === 'string' && typeof ref.kind === 'string'
      && (compareStableIds(refs[index - 1]!.kind as string, ref.kind) < 0
        || (refs[index - 1]!.kind === ref.kind && typeof ref.id === 'string'
          && typeof refs[index - 1]!.id === 'string'
          && compareStableIds(refs[index - 1]!.id as string, ref.id) < 0))));
}

function pushHistoryEvent(
  parsed: M5ArchiveEvent[],
  raw: unknown,
  expectedSequence: number,
  history: M5PortableHistoryV4Structure,
  previousMonth: number,
): M5ArchiveEvent {
  if (!isRecord(raw)) {
    throw invalidState(`M5 history event at sequence ${expectedSequence} is not an object`);
  }
  if (raw.sequence !== expectedSequence) {
    throw invalidState(
      `M5 history is not contiguous: expected sequence ${expectedSequence} but found ${String(raw.sequence)}`,
    );
  }
  if (raw.id !== formatSequenceId('evt', expectedSequence)) {
    throw invalidState(`M5 history event ${String(raw.id)} does not match sequence ${expectedSequence}`);
  }
  if (typeof raw.monthIndex !== 'number' || raw.monthIndex < previousMonth) {
    throw invalidState(`M5 history month order is invalid at sequence ${expectedSequence}`);
  }

  if (expectedSequence < history.worldUpgradedSequence) {
    if (raw.eventFormatVersion === M5_EVENT_FORMAT_VERSION) {
      throw invalidState(`No v5 event may precede the v5 world_upgraded marker (sequence ${expectedSequence})`);
    }
    const result = m4ArchiveEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidState(
        `Frozen M5 prefix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    if (!hasCanonicalParticipants(result.data as unknown as M5ArchiveEvent)) {
      throw invalidState(`M5 prefix event at sequence ${expectedSequence} has non-canonical participants`);
    }
    parsed.push(result.data as unknown as M5ArchiveEvent);
    return result.data as unknown as M5ArchiveEvent;
  }

  if (expectedSequence === history.worldUpgradedSequence) {
    const result = m5ArchiveEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidState(
        `M5 world_upgraded marker at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    const event = result.data as M5ArchiveEvent;
    if (!('eventFormatVersion' in event) || event.eventFormatVersion !== M5_EVENT_FORMAT_VERSION
      || event.type !== 'world_upgraded') {
      throw invalidState(`Sequence ${expectedSequence} must hold the v5 world_upgraded marker`);
    }
    if (!hasCanonicalParticipants(event)) {
      throw invalidState(`M5 marker event at sequence ${expectedSequence} has non-canonical participants`);
    }
    parsed.push(event);
    return event;
  }

  if (raw.eventFormatVersion !== M5_EVENT_FORMAT_VERSION) {
    throw invalidState(`Every event after the M5 marker must be v5; sequence ${expectedSequence} is not`);
  }
  const result = m5ArchiveEventSchema.safeParse(raw);
  if (!result.success) {
    throw invalidState(`M5 suffix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`);
  }
  const event = result.data as M5ArchiveEvent;
  if (event.type === 'world_upgraded') {
    throw invalidState(`Only the pinned v5 world_upgraded marker may use world_upgraded at sequence ${expectedSequence}`);
  }
  if (!hasCanonicalParticipants(event)) {
    throw invalidState(`M5 suffix event at sequence ${expectedSequence} has non-canonical participants`);
  }
  parsed.push(event);
  return event;
}

function parseM5HistoryEvents(history: M5PortableHistoryV4Structure): ParsedM5History {
  const expectedCount = history.headSequence - history.archiveFloorSequence + 1;
  if (history.events.length !== expectedCount) {
    throw invalidState(
      `M5 history has ${history.events.length} events but the archive range `
      + `${history.archiveFloorSequence}..${history.headSequence} needs ${expectedCount}`,
    );
  }
  if (history.archiveFloorSequence !== history.sourceArchiveFloorSequence) {
    throw invalidState('Available M5 history cannot verify the declared source archive floor');
  }
  const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
  const parsed: M5ArchiveEvent[] = [];
  let previousMonth = -1;
  let marker: M5WorldUpgradedEvent | undefined;
  let v4MarkerIndex = -1;
  for (let index = 0; index < history.events.length; index += 1) {
    const expectedSequence = history.archiveFloorSequence + index;
    const event = pushHistoryEvent(parsed, history.events[index], expectedSequence, history, previousMonth);
    if (index === markerIndex) marker = event as M5WorldUpgradedEvent;
    if (index < markerIndex && event.type === 'world_upgraded') {
      const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
      if (format !== 4) {
        throw invalidState(`Only the frozen v4 world_upgraded marker may precede the v5 marker at sequence ${expectedSequence}`);
      }
      if (v4MarkerIndex >= 0) throw invalidState('M5 prefix contains more than one v4 world_upgraded marker');
      v4MarkerIndex = index;
    }
    previousMonth = event.monthIndex;
  }
  if (!marker) {
    throw invalidState('M5 complete history must contain exactly one v5 world_upgraded marker at the pinned sequence');
  }
  if (marker.id !== history.worldUpgradedEventId) {
    throw invalidState('M5 marker event ID does not match worldUpgradedEventId');
  }
  if (v4MarkerIndex >= 0) {
    for (let index = 0; index < markerIndex; index += 1) {
      const format = (parsed[index] as { readonly eventFormatVersion?: number }).eventFormatVersion;
      const isV4 = format === 4;
      if (index < v4MarkerIndex && isV4) {
        throw invalidState(`No v4 event may precede the v4 world_upgraded marker at sequence `
          + `${history.archiveFloorSequence + index}`);
      }
      if (index > v4MarkerIndex && !isV4) {
        throw invalidState(`Every event after the v4 marker and before the v5 marker must be v4; `
          + `sequence ${history.archiveFloorSequence + index} is not`);
      }
    }
    if (marker.payload.sourceEngineVersion !== '0.6.0' || marker.payload.sourceSchemaVersion !== 6) {
      throw invalidState('A copied M4 prefix requires a 0.6.0/6 source version pair on the v5 marker');
    }
  } else {
    if (parsed.slice(0, markerIndex).some((event) =>
      (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 4)) {
      throw invalidState('M5 prefix cannot hold v4 events without the v4 world_upgraded marker');
    }
    if (marker.payload.sourceEngineVersion !== '0.5.0' || marker.payload.sourceSchemaVersion !== 5) {
      throw invalidState('A direct M3 to M5 migration requires a 0.5.0/5 source version pair on the v5 marker');
    }
  }

  const sourceEvents = parsed.slice(0, markerIndex);
  const expectedDigest = computeM5SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    sourceEvents,
  );
  if (expectedDigest !== history.sourceHistoryDigest) {
    throw invalidState('M5 sourceHistoryDigest does not match the validated available source range');
  }
  const markerPayload = marker.payload;
  if (markerPayload.sourceWorldId !== history.sourceWorldId
    || markerPayload.sourceArchiveFloorSequence !== history.sourceArchiveFloorSequence
    || markerPayload.sourceLegacyEventsUnavailable !== history.sourceLegacyEventsUnavailable
    || markerPayload.sourceHistoryDigest !== history.sourceHistoryDigest
    || markerPayload.migrationId !== history.migrationId) {
    throw invalidState('M5 world_upgraded marker source identity does not match portable history metadata');
  }
  const expectedMigrationId = computeM5MigrationId(
    history.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.sourceHistoryDigest,
    markerPayload.targetContentHash,
  );
  if (expectedMigrationId !== history.migrationId) {
    throw invalidState('M5 migrationId does not match the source range and target content hash');
  }
  if (markerPayload.targetOrigin !== 'new'
    && markerPayload.targetOrigin !== `migrated:${history.migrationId}`) {
    throw invalidState('M5 marker origin must be new or embed the migration ID');
  }
  return { events: parsed, marker };
}

function requireMonthlyBudgetCaps(events: readonly M5ArchiveEvent[], marker: M5WorldUpgradedEvent): void {
  const months = new Map<number, M5ArchiveEvent[]>();
  for (const event of events) {
    const list = months.get(event.monthIndex) ?? [];
    list.push(event);
    months.set(event.monthIndex, list);
  }
  for (const [monthIndex, monthEvents] of months) {
    const unclassified = monthEvents.filter((event) => !('budgetClass' in event)
      || (event as { readonly budgetClass?: unknown }).budgetClass === undefined).length;
    if (unclassified > M5_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
      throw invalidState(`M5 month ${monthIndex} has ${unclassified} unclassified legacy events; the cap is `
        + `${M5_MAX_UNCLASSIFIED_LEGACY_EVENTS}`);
    }
    const counts = new Map<M5BudgetClass, number>();
    for (const event of monthEvents) {
      const budgetClass = (event as { readonly budgetClass?: M5BudgetClass }).budgetClass;
      if (budgetClass === undefined) continue;
      if (!(M5_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
        throw invalidState(`M5 month ${monthIndex} has an unknown budget class ${String(budgetClass)}`);
      }
      counts.set(budgetClass, (counts.get(budgetClass) ?? 0) + 1);
      if (budgetClass === 'initialization' && monthIndex !== 0) {
        throw invalidState('M5 initialization events are only valid in month zero');
      }
      if (monthIndex === 0 && !M5_MONTH_ZERO_CLASSES.includes(budgetClass)) {
        throw invalidState(`M5 month zero cannot hold ${budgetClass} events`);
      }
    }
    const hasEncounter = (counts.get('combat') ?? 0) > 0;
    for (const budgetClass of M5_EVENT_BUDGET_CLASSES) {
      const count = counts.get(budgetClass) ?? 0;
      const cap = monthlyClassCap(budgetClass, monthIndex, hasEncounter);
      if (count > cap) {
        throw invalidState(`M5 month ${monthIndex} has ${count} ${budgetClass} events; the class cap is ${cap}`);
      }
    }
    const nominalCap = monthIndex === 0 ? M5_MONTH_ZERO_ENVELOPE : M5_MONTH_EVENT_CAP;
    const sourceMonthCount = monthEvents.filter((event) => event.sequence < marker.sequence).length;
    if (sourceMonthCount > M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
      throw invalidState(
        `M5 month ${monthIndex} has ${sourceMonthCount} copied source events; the cap is `
        + `${M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS}`,
      );
    }
    let effectiveTotal = nominalCap;
    if (monthIndex === marker.monthIndex) {
      const migrationEventCount = monthEvents.filter((event) => event.sequence >= marker.sequence
        && (event as { readonly budgetClass?: M5BudgetClass }).budgetClass === 'migration').length;
      effectiveTotal = Math.max(nominalCap, sourceMonthCount + migrationEventCount);
    }
    if (monthEvents.length > effectiveTotal || monthEvents.length > M5_MONTH_EVENT_CAP) {
      throw invalidState(
        `M5 month ${monthIndex} has ${monthEvents.length} events; the effective cap is `
        + `${Math.min(effectiveTotal, M5_MONTH_EVENT_CAP)}`,
      );
    }
  }
}

type ExecutionGroup = {
  count: number;
  readonly classes: Set<M5BudgetClass>;
  advance: boolean;
  hasEncounter: boolean;
  readonly settlementIds: Set<string>;
};

function requireExecutionBudgetCaps(events: readonly M5ArchiveEvent[], marker: M5WorldUpgradedEvent): void {
  const months = new Map<number, Map<string, ExecutionGroup>>();
  const migrationMonths = new Set<number>();
  for (const event of events) {
    const budgetClass = (event as { readonly budgetClass?: M5BudgetClass }).budgetClass;
    if (budgetClass === 'migration') migrationMonths.add(event.monthIndex);
    const executionId = (event as { readonly commandExecutionId?: unknown }).commandExecutionId;
    if (typeof executionId !== 'string') continue;
    const groups = months.get(event.monthIndex) ?? new Map<string, ExecutionGroup>();
    const group = groups.get(executionId) ?? {
      count: 0,
      classes: new Set<M5BudgetClass>(),
      advance: false,
      hasEncounter: false,
      settlementIds: new Set<string>(),
    };
    group.count += 1;
    if (budgetClass !== undefined) group.classes.add(budgetClass);
    if (event.type === 'month_advanced') group.advance = true;
    if (event.type === 'combat_encounter_started') group.hasEncounter = true;
    if (event.type === 'settlement_month_settled') {
      const settlementId = (event.payload as { readonly settlementId?: unknown }).settlementId;
      if (typeof settlementId === 'string') group.settlementIds.add(settlementId);
    }
    groups.set(executionId, group);
    months.set(event.monthIndex, groups);
  }

  const advanceGroups = new Map<number, ExecutionGroup>();
  const publicCounts = new Map<number, number>();
  for (const event of events) {
    if ((event as { readonly budgetClass?: M5BudgetClass }).budgetClass === 'public_command') {
      publicCounts.set(event.monthIndex, (publicCounts.get(event.monthIndex) ?? 0) + 1);
    }
  }
  for (const [monthIndex, groups] of months) {
    if (groups.size > M5_MAX_PUBLIC_COMMAND_EXECUTIONS) {
      throw invalidState(`M5 month ${monthIndex} has ${groups.size} command execution IDs; the cap is `
        + `${M5_MAX_PUBLIC_COMMAND_EXECUTIONS}`);
    }
    const nonAdvanceCount = [...groups.values()].filter((group) => !group.advance).length;
    const nonAdvanceCap = monthIndex === 0
      ? M5_MAX_PUBLIC_COMMAND_EXECUTIONS
      : M5_MAX_PUBLIC_COMMAND_EXECUTIONS - 1;
    if (nonAdvanceCount > nonAdvanceCap) {
      throw invalidState(`M5 month ${monthIndex} has ${nonAdvanceCount} non-advance command execution IDs; the cap is ${nonAdvanceCap}`);
    }
    let advanceCount = 0;
    let combatExecutionCount = 0;
    for (const [executionId, group] of groups) {
      if (group.classes.size === 0) {
        throw invalidState(`M5 command ${executionId} has no M5 budget classes`);
      }
      let source: 'ordinary_command' | 'player_action_command' | 'sandbox_command'
        | 'combat_command' | 'captivity_command' | 'advance';
      if (group.advance) {
        source = 'advance';
      } else if (group.classes.has('combat') || group.hasEncounter) {
        source = 'combat_command';
      } else if (group.classes.has('public_command')) {
        source = 'ordinary_command';
      } else if (group.classes.has('player_action')) {
        source = 'player_action_command';
      } else if (group.classes.has('sandbox')) {
        source = 'sandbox_command';
      } else if (group.classes.has('captivity')) {
        source = 'captivity_command';
      } else {
        throw invalidState(`M5 command ${executionId} does not map to an execution source`);
      }
      for (const budgetClass of group.classes) {
        if (!isM5BudgetClassAllowedForSource(source, budgetClass)) {
          throw invalidState(`M5 command ${executionId} mixes ${budgetClass} events with source ${source}`);
        }
      }
      if (source === 'advance') {
        advanceCount += 1;
        advanceGroups.set(monthIndex, group);
      }
      if (source === 'combat_command') combatExecutionCount += 1;
      const cap = source === 'ordinary_command' ? M5_MAX_ORDINARY_COMMAND_EVENTS
        : source === 'combat_command' ? M5_MAX_COMBAT_COMMAND_EVENTS
          : source === 'captivity_command' ? M5_MAX_CAPTIVITY_COMMAND_EVENTS
            : source === 'player_action_command' ? M5_MAX_PLAYER_ACTION_COMMAND_EVENTS
              : source === 'sandbox_command' ? M5_MAX_SANDBOX_COMMAND_EVENTS
                : Number.MAX_SAFE_INTEGER;
      if (group.count > cap) {
        throw invalidState(`M5 command ${executionId} has ${group.count} events; the execution cap is ${cap}`);
      }
    }
    if (advanceCount > 1 || (monthIndex === 0 && advanceCount !== 0)) {
      throw invalidState(`M5 month ${monthIndex} has an invalid monthly advance execution count`);
    }
    if (combatExecutionCount > 1 || (monthIndex === 0 && combatExecutionCount > 0)) {
      throw invalidState(`M5 month ${monthIndex} has an invalid combat execution count`);
    }
    const publicCount = publicCounts.get(monthIndex) ?? 0;
    const publicCap = monthIndex === 0
      ? M5_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : combatExecutionCount > 0 ? M5_PUBLIC_COMMAND_ENCOUNTER_CAP : M5_PUBLIC_COMMAND_CAP;
    if (publicCount > publicCap) {
      throw invalidState(`M5 month ${monthIndex} has ${publicCount} public_command events; the cap is ${publicCap}`);
    }
  }

  let lastMonth = marker.monthIndex;
  for (const event of events) {
    if (event.monthIndex > lastMonth) lastMonth = event.monthIndex;
  }
  for (let monthIndex = marker.monthIndex + 1; monthIndex <= lastMonth; monthIndex += 1) {
    if (migrationMonths.has(monthIndex)) continue;
    const group = advanceGroups.get(monthIndex);
    if (!group || group.settlementIds.size !== 6) {
      throw invalidState(`M5 month ${monthIndex} must contain one advance and six distinct settlement events`);
    }
  }
}

function requireEqual(label: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw invalidState(`M5 ${label} mismatch: ${String(actual)} !== ${String(expected)}`);
  }
}

function requireStringArrayEqual(label: string, actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    throw invalidState(`M5 ${label} mismatch`);
  }
}

function requireHeaderHistoryMatch(
  header: M5DurableHeaderV4,
  history: M5PortableHistoryV4Structure,
  marker: M5WorldUpgradedEvent,
): void {
  requireEqual('world ID', header.worldId, history.worldId);
  requireEqual('source world ID', header.sourceWorldId, history.sourceWorldId);
  requireEqual('source archive floor', header.sourceArchiveFloorSequence, history.sourceArchiveFloorSequence);
  requireEqual('source unavailable count', header.sourceLegacyEventsUnavailable, history.sourceLegacyEventsUnavailable);
  requireEqual('source history digest', header.sourceHistoryDigest, history.sourceHistoryDigest);
  requireEqual('migration ID', header.migrationId, history.migrationId);
  requireEqual('marker event ID', header.worldUpgradedEventId, history.worldUpgradedEventId);
  requireEqual('marker sequence', header.worldUpgradedSequence, history.worldUpgradedSequence);
  requireEqual('archive floor', header.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('head sequence', header.headSequence, history.headSequence);
  requireEqual('unavailable event count', header.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('contract fact boundary', header.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('marker target content hash', header.contentHash, marker.payload.targetContentHash);
  requireEqual('marker target origin', header.origin, marker.payload.targetOrigin);
  requireEqual('marker target content version', header.contentVersion, marker.payload.targetContentVersion);
}

type CurrentMonthSummary = {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M5BudgetClass, number>;
};

function summarizeCurrentMonth(events: readonly M5ArchiveEvent[], monthIndex: number): CurrentMonthSummary {
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M5_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M5BudgetClass, number>;
  let birthCount = 0;
  let combatEncounterCount = 0;
  for (const event of monthEvents) {
    if (event.type === 'character_born') birthCount += 1;
    if (event.type === 'combat_encounter_started') combatEncounterCount += 1;
    if (isCountedEventFormat(event) && 'commandExecutionId' in event
      && typeof event.commandExecutionId === 'string') {
      executionIds.add(event.commandExecutionId);
    }
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string' && M5_EVENT_BUDGET_CLASSES.includes(budgetClass as M5BudgetClass)) {
      budgetCounts[budgetClass as M5BudgetClass] += 1;
    }
  }
  return {
    eventCount: monthEvents.length,
    birthCount,
    commandExecutionIds: [...executionIds].sort(compareStableIds),
    combatEncounterCount,
    budgetCounts,
  };
}

function requireHeaderHistoryCounters(header: M5DurableHeaderV4, events: readonly M5ArchiveEvent[]): void {
  const lastEvent = events[events.length - 1];
  if (!lastEvent || lastEvent.monthIndex !== header.currentMonthIndex) {
    throw invalidState('M5 history head event must belong to the current month');
  }
  const summary = summarizeCurrentMonth(events, header.currentMonthIndex);
  if (summary.eventCount > M5_MONTH_EVENT_CAP) {
    throw invalidState(`M5 current month has ${summary.eventCount} events; the cap is ${M5_MONTH_EVENT_CAP}`);
  }
  requireEqual('current-month event count', header.currentMonthEventCount, summary.eventCount);
  requireEqual('current-month birth count', header.currentMonthBirthCount, summary.birthCount);
  requireStringArrayEqual(
    'current-month command execution IDs',
    header.currentMonthCommandExecutionIds,
    summary.commandExecutionIds,
  );
  requireEqual(
    'current-month combat encounter count',
    header.currentMonthCombatEncounterCount,
    summary.combatEncounterCount,
  );
  for (const budgetClass of M5_EVENT_BUDGET_CLASSES) {
    requireEqual(
      `current-month ${budgetClass} budget count`,
      header.currentMonthBudgetCounts[budgetClass],
      summary.budgetCounts[budgetClass],
    );
  }
}

export function validateM5PortableHistoryV4(
  value: unknown,
  options: { readonly header?: M5DurableHeaderV4 } = {},
): M5PortableHistoryV4 {
  const parsed = m5PortableHistoryV4Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M5 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as M5PortableHistoryV4Structure;
  if (m5PortableHistoryChecksum(structure) !== structure.checksum) {
    throw checksumMismatch('M5 portable history checksum does not match its fields');
  }
  const { events, marker } = parseM5HistoryEvents(structure);
  const causalProblems = validateArchiveCausalRefs(
    [],
    events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    throw invalidState(`M5 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  requireMonthlyBudgetCaps(events, marker);
  requireExecutionBudgetCaps(events, marker);
  if (options.header) {
    requireHeaderHistoryMatch(options.header, structure, marker);
    requireHeaderHistoryCounters(options.header, events);
  }
  return { ...structure, events };
}

export function createM5PortableHistoryV4(body: Omit<M5PortableHistoryV4, 'checksum'>): M5PortableHistoryV4 {
  const parsed = m5PortableHistoryV4BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M5 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as Omit<M5PortableHistoryV4Structure, 'checksum'>;
  const checksum = m5PortableHistoryChecksum(structure);
  return validateM5PortableHistoryV4({ ...structure, checksum });
}

type ProjectedInjury = {
  area: string;
  level: number;
  remainingRecoveryMonths: number;
};

type ProjectedHealth = {
  characterId: string;
  vitality: number;
  energy: number;
  injuries: ProjectedInjury[];
  captivity: { captorCharacterId: string; capturedMonthIndex: number } | null;
  lastEscapeAttemptMonthIndex: number | null;
  lastCaptivityExitMonthIndex: number | null;
  dead: boolean;
};

type ProjectedCombatAction = {
  actorId: string;
  targetId: string | null;
  actionId: string;
  damage: number;
  energyAfter: number;
  targetVitalityAfter: number | null;
};

function eventPayload<T>(event: M5ArchiveEvent): T {
  return (event as { payload: unknown }).payload as T;
}

function makeProjectedHealth(characterId: string, alive: boolean): ProjectedHealth {
  return {
    characterId,
    vitality: alive ? 1_000 : 0,
    energy: alive ? 1_000 : 0,
    injuries: [],
    captivity: null,
    lastEscapeAttemptMonthIndex: null,
    lastCaptivityExitMonthIndex: null,
    dead: !alive,
  };
}

function sortProjectedInjuries(injuries: ProjectedInjury[]): void {
  injuries.sort((left, right) => compareStableIds(left.area, right.area));
}

function applyMonthlyHealthRecovery(projected: Map<string, ProjectedHealth>): void {
  for (const health of projected.values()) {
    if (health.dead) continue;
    health.vitality = Math.min(1_000, health.vitality + 50);
    health.energy = Math.min(1_000, health.energy + 100);
    health.injuries = health.injuries
      .map((injury) => ({ ...injury, remainingRecoveryMonths: injury.remainingRecoveryMonths - 1 }))
      .filter((injury) => injury.remainingRecoveryMonths > 0);
  }
}

function applyProjectedHealthEvent(projected: Map<string, ProjectedHealth>, event: M5ArchiveEvent): void {
  switch (event.type) {
    case 'character_initialized':
    case 'character_born': {
      const payload = eventPayload<{ characterId?: unknown }>(event);
      if (typeof payload.characterId === 'string' && !projected.has(payload.characterId)) {
        projected.set(payload.characterId, makeProjectedHealth(payload.characterId, true));
      }
      return;
    }
    case 'combat_round_resolved': {
      const payload = eventPayload<{ actions?: readonly ProjectedCombatAction[] }>(event);
      for (const action of payload.actions ?? []) {
        const actor = projected.get(action.actorId);
        if (actor && !actor.dead) actor.energy = action.energyAfter;
        if (action.targetId === null) continue;
        const target = projected.get(action.targetId);
        if (!target || target.dead) continue;
        if (action.actionId === 'assist') {
          target.vitality = action.targetVitalityAfter ?? 1;
        } else if (action.damage > 0) {
          target.vitality = Math.max(0, target.vitality - action.damage);
        }
      }
      return;
    }
    case 'combat_injury_applied': {
      const payload = eventPayload<{ characterId: string; area: string; level: number; recoveryMonths: number }>(event);
      const health = projected.get(payload.characterId);
      if (!health || health.dead) return;
      const prior = health.injuries.find((injury) => injury.area === payload.area);
      if (prior) {
        prior.level = Math.max(prior.level, payload.level);
        prior.remainingRecoveryMonths = Math.max(prior.remainingRecoveryMonths, payload.recoveryMonths);
      } else if (health.injuries.length < 4) {
        health.injuries.push({
          area: payload.area,
          level: payload.level,
          remainingRecoveryMonths: payload.recoveryMonths,
        });
      }
      sortProjectedInjuries(health.injuries);
      return;
    }
    case 'injury_recovered': {
      const payload = eventPayload<{
        characterId: string;
        changes?: readonly { area: string; remainingRecoveryMonths: number }[];
      }>(event);
      const health = projected.get(payload.characterId);
      if (!health || health.dead) return;
      for (const change of payload.changes ?? []) {
        const injury = health.injuries.find((candidate) => candidate.area === change.area);
        if (!injury) continue;
        if (change.remainingRecoveryMonths === 0) {
          health.injuries = health.injuries.filter((candidate) => candidate.area !== change.area);
        } else {
          injury.remainingRecoveryMonths = change.remainingRecoveryMonths;
        }
      }
      return;
    }
    case 'combat_capture_created': {
      const payload = eventPayload<{
        captorCharacterId: string;
        captiveCharacterId: string;
        capturedMonthIndex: number;
      }>(event);
      const health = projected.get(payload.captiveCharacterId);
      if (!health || health.dead) return;
      health.captivity = {
        captorCharacterId: payload.captorCharacterId,
        capturedMonthIndex: payload.capturedMonthIndex,
      };
      return;
    }
    case 'captive_escape_succeeded': {
      const payload = eventPayload<{ captiveCharacterId: string; attemptMonthIndex: number }>(event);
      const health = projected.get(payload.captiveCharacterId);
      if (!health || health.dead) return;
      health.lastEscapeAttemptMonthIndex = payload.attemptMonthIndex;
      health.captivity = null;
      health.lastCaptivityExitMonthIndex = payload.attemptMonthIndex;
      return;
    }
    case 'captive_escape_failed': {
      const payload = eventPayload<{ captiveCharacterId: string; attemptMonthIndex: number }>(event);
      const health = projected.get(payload.captiveCharacterId);
      if (!health || health.dead) return;
      health.lastEscapeAttemptMonthIndex = payload.attemptMonthIndex;
      return;
    }
    case 'captive_released': {
      const payload = eventPayload<{ captiveCharacterId: string; releaseMonthIndex: number }>(event);
      const health = projected.get(payload.captiveCharacterId);
      if (!health || health.dead) return;
      health.captivity = null;
      health.lastCaptivityExitMonthIndex = payload.releaseMonthIndex;
      return;
    }
    case 'character_died': {
      const payload = eventPayload<{ characterId?: unknown }>(event);
      if (typeof payload.characterId !== 'string') return;
      const health = projected.get(payload.characterId);
      if (!health) return;
      health.vitality = 0;
      health.energy = 0;
      health.injuries = [];
      health.captivity = null;
      health.dead = true;
      return;
    }
    default:
      return;
  }
}

function projectHealthFromHistory(
  history: M5PortableHistoryV4,
  state: M5WorldState,
): Map<string, ProjectedHealth> {
  const markerIndex = history.events.findIndex((event) =>
    event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion !== undefined);
  if (markerIndex < 0) throw invalidState('M5 validated history is missing its world_upgraded boundary');
  const marker = history.events[markerIndex]!;
  const deadBeforeMarker = new Set<string>();
  const deadAfterMarker = new Set<string>();
  for (const event of history.events) {
    if (event.type !== 'character_died') continue;
    const payload = eventPayload<{ characterId?: unknown }>(event);
    if (typeof payload.characterId !== 'string') continue;
    if (event.sequence < marker.sequence) deadBeforeMarker.add(payload.characterId);
    else deadAfterMarker.add(payload.characterId);
  }

  const projected = new Map<string, ProjectedHealth>();
  for (const character of state.characters) {
    const dead = deadBeforeMarker.has(character.characterId)
      || (character.status !== 'living' && !deadAfterMarker.has(character.characterId));
    projected.set(character.characterId, makeProjectedHealth(character.characterId, !dead));
  }

  let processedMonth = marker.monthIndex;
  for (let index = markerIndex + 1; index < history.events.length; index += 1) {
    const event = history.events[index]!;
    if (event.monthIndex > processedMonth) {
      for (let month = processedMonth + 1; month <= event.monthIndex; month += 1) {
        applyMonthlyHealthRecovery(projected);
      }
      processedMonth = event.monthIndex;
    }
    applyProjectedHealthEvent(projected, event);
  }
  for (let month = processedMonth + 1; month <= state.clock.monthIndex; month += 1) {
    applyMonthlyHealthRecovery(projected);
  }
  return projected;
}

function requireProjectedHealth(history: M5PortableHistoryV4, state: M5WorldState): void {
  const projected = projectHealthFromHistory(history, state);
  for (const character of state.characters) {
    const actual = state.healthByCharacterId[character.characterId];
    const expected = projected.get(character.characterId);
    if (!actual || !expected) {
      throw invalidState(`M5 health projection is missing character ${character.characterId}`);
    }
    const actualBody = {
      characterId: actual.characterId,
      vitality: actual.vitality,
      energy: actual.energy,
      injuries: actual.injuries,
      captivity: actual.captivity,
      lastEscapeAttemptMonthIndex: actual.lastEscapeAttemptMonthIndex,
      lastCaptivityExitMonthIndex: actual.lastCaptivityExitMonthIndex,
    };
    const expectedBody = {
      characterId: expected.characterId,
      vitality: expected.vitality,
      energy: expected.energy,
      injuries: expected.injuries,
      captivity: expected.captivity,
      lastEscapeAttemptMonthIndex: expected.lastEscapeAttemptMonthIndex,
      lastCaptivityExitMonthIndex: expected.lastCaptivityExitMonthIndex,
    };
    if (hashCanonical(actualBody) !== hashCanonical(expectedBody)) {
      throw invalidState(`M5 health projection for ${character.characterId} does not match the schema-7 state`);
    }
  }
}

type ContractCreatedPayload = {
  readonly contractId?: unknown;
  readonly issuerCharacterId?: unknown;
  readonly issuerOfficeId?: unknown;
  readonly issuerAccountId?: unknown;
  readonly escrowAccountId?: unknown;
  readonly objective?: unknown;
  readonly deadlineMonthIndex?: unknown;
  readonly rewardResourceId?: unknown;
  readonly rewardQuantity?: unknown;
};

type ContractAcceptedPayload = {
  readonly contractId?: unknown;
  readonly recipientCharacterId?: unknown;
  readonly rewardAccountId?: unknown;
};

function validateContractProjection(state: M5WorldState, events: readonly M5ArchiveEvent[]): string[] {
  const problems: string[] = [];
  const createdById = new Map<string, ContractCreatedPayload>();
  const acceptedById = new Map<string, ContractAcceptedPayload>();
  const terminalIds = new Set<string>();
  for (const event of events) {
    if (event.type === 'contract_created') {
      const payload = eventPayload<ContractCreatedPayload>(event);
      if (typeof payload.contractId === 'string' && !createdById.has(payload.contractId)) {
        createdById.set(payload.contractId, payload);
      }
    } else if (event.type === 'contract_accepted') {
      const payload = eventPayload<ContractAcceptedPayload>(event);
      if (typeof payload.contractId === 'string') acceptedById.set(payload.contractId, payload);
    } else if (event.type === 'contract_completed' || event.type === 'contract_failed'
      || event.type === 'contract_cancelled' || event.type === 'contract_settled') {
      const payload = eventPayload<{ contractId?: unknown }>(event);
      if (typeof payload.contractId === 'string') terminalIds.add(payload.contractId);
    }
  }
  for (const contract of state.contracts) {
    const created = createdById.get(contract.contractId);
    if (!created) {
      problems.push(`active contract ${contract.contractId} has no archived contract_created fact`);
      continue;
    }
    if (created.issuerCharacterId !== contract.issuerCharacterId
      || created.issuerOfficeId !== contract.issuerOfficeId
      || created.issuerAccountId !== contract.issuerAccountId
      || created.escrowAccountId !== contract.escrowAccountId
      || created.deadlineMonthIndex !== contract.deadlineMonthIndex
      || created.rewardResourceId !== contract.rewardResourceId
      || created.rewardQuantity !== contract.rewardQuantity
      || canonicalJson(created.objective) !== canonicalJson(contract.objective)) {
      problems.push(`active contract ${contract.contractId} does not match its archived creation fact`);
    }
    if (contract.status === 'accepted') {
      const accepted = acceptedById.get(contract.contractId);
      if (!accepted) {
        problems.push(`accepted contract ${contract.contractId} has no archived contract_accepted fact`);
      } else if (accepted.recipientCharacterId !== contract.recipientCharacterId
        || accepted.rewardAccountId !== contract.recipientRewardAccountId) {
        problems.push(`accepted contract ${contract.contractId} does not match its archived acceptance fact`);
      }
    }
    if (terminalIds.has(contract.contractId)) {
      problems.push(`active contract ${contract.contractId} has a terminal archived fact`);
    }
  }
  return problems;
}

export function validateM5ArchiveState(
  stateValue: unknown,
  history: M5PortableHistoryV4,
  options: M5ArchiveValidationOptions = {},
  header?: M5DurableHeaderV4,
): M5WorldState {
  const parsed = createM5WorldStateSchema(options.officeProvinceById ?? M5_OFFICE_PROVINCE_BY_ID)
    .safeParse(stateValue);
  if (!parsed.success) throw invalidState(`M5 state is invalid: ${schemaDetail(parsed.error)}`);
  const state = parsed.data;
  requireEqual('state world ID', state.worldId, history.worldId);
  requireEqual('state schema version', state.schemaVersion, M5_SCHEMA_VERSION);
  requireEqual('state engine version', state.engineVersion, M5_ENGINE_VERSION);
  requireEqual('state archive floor', state.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('state head sequence', state.eventSequence, history.headSequence);
  requireEqual('state unavailable count', state.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('state contract fact boundary', state.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('state marker sequence', state.worldUpgradedSequence, history.worldUpgradedSequence);

  const marker = history.events.find((event) =>
    event.type === 'world_upgraded' && event.sequence === history.worldUpgradedSequence) as
    M5WorldUpgradedEvent | undefined;
  if (!marker) throw invalidState('M5 validated history is missing its v5 marker');
  requireEqual('state origin', state.origin, marker.payload.targetOrigin);
  requireEqual('state content hash', state.content.hash, marker.payload.targetContentHash);

  if (state.events.length > history.events.length) {
    throw invalidState('M5 rolling state event window is longer than the complete history');
  }
  const retainedSuffix = history.events.slice(history.events.length - state.events.length);
  if (hashCanonical(retainedSuffix) !== hashCanonical(state.events)) {
    throw invalidState('M5 rolling state event window does not match the history suffix');
  }

  const summary = summarizeCurrentMonth(history.events, state.clock.monthIndex);
  if (summary.eventCount > M5_MONTH_EVENT_CAP) {
    throw invalidState(`M5 current month has ${summary.eventCount} events; the cap is ${M5_MONTH_EVENT_CAP}`);
  }
  requireEqual('state current-month event count', state.currentMonthEventCount, summary.eventCount);
  requireEqual('state current-month birth count', state.currentMonthBirthCount, summary.birthCount);
  requireStringArrayEqual(
    'state current-month command execution IDs',
    state.currentMonthCommandExecutionIds,
    summary.commandExecutionIds,
  );
  requireEqual(
    'state current-month combat encounter count',
    state.currentMonthCombatEncounterCount,
    summary.combatEncounterCount,
  );

  if (header) {
    requireEqual('header world ID', header.worldId, state.worldId);
    requireEqual('header seed', header.seed, state.seed);
    requireEqual('header revision', header.revision, state.revision);
    requireEqual('header origin', header.origin, state.origin);
    requireEqual('header content hash', header.contentHash, state.content.hash);
    requireEqual('header current month', header.currentMonthIndex, state.clock.monthIndex);
    requireEqual('header marker sequence', header.worldUpgradedSequence, state.worldUpgradedSequence);
    requireEqual('header archive floor', header.archiveFloorSequence, state.archiveFloorSequence);
    requireEqual('header head sequence', header.headSequence, state.eventSequence);
    requireEqual('header unavailable count', header.legacyEventsUnavailable, state.legacyEventsUnavailable);
    requireEqual('header contract fact boundary', header.contractFactsStartSequence, state.contractFactsStartSequence);
    requireEqual('header current-month event count', header.currentMonthEventCount, state.currentMonthEventCount);
    requireEqual('header current-month birth count', header.currentMonthBirthCount, state.currentMonthBirthCount);
    requireStringArrayEqual(
      'header current-month command execution IDs',
      header.currentMonthCommandExecutionIds,
      state.currentMonthCommandExecutionIds,
    );
    requireEqual(
      'header current-month combat encounter count',
      header.currentMonthCombatEncounterCount,
      state.currentMonthCombatEncounterCount,
    );
    for (const budgetClass of M5_EVENT_BUDGET_CLASSES) {
      requireEqual(
        `header current-month ${budgetClass} budget count`,
        header.currentMonthBudgetCounts[budgetClass],
        summary.budgetCounts[budgetClass],
      );
    }
  }

  const causalProblems = validateArchiveCausalRefs(
    [],
    history.events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    throw invalidState(`M5 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state as unknown as Parameters<typeof validateObjectiveProjectionRefs>[0],
    history.events as unknown as AnyWorldEvent[],
    state.origin === 'new' ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    throw invalidState(`M5 state event references are invalid: ${projectionProblems.join('; ')}`);
  }
  const contractProblems = validateContractProjection(state, history.events);
  if (contractProblems.length > 0) {
    throw invalidState(`M5 contract projection is invalid: ${contractProblems.join('; ')}`);
  }
  requireProjectedHealth(history, state);
  return state;
}

function portableHistoryFromState(
  state: M5WorldState,
  rawEvents: readonly unknown[],
): M5PortableHistoryV4 {
  const markerIndex = state.worldUpgradedSequence - state.archiveFloorSequence;
  const rawMarker = rawEvents[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.eventFormatVersion !== M5_EVENT_FORMAT_VERSION
    || !isRecord(rawMarker.payload)) {
    throw invalidState('M5 complete history must contain the pinned v5 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    throw invalidState('M5 world_upgraded marker metadata is invalid');
  }
  return createM5PortableHistoryV4({
    formatVersion: M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: rawMarker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: rawEvents as M5ArchiveEvent[],
  });
}

export function createM5PortableArchive(
  rawState: M5WorldState,
  exportedAtEpochMs: number,
  durableEvents: readonly unknown[],
  options: M5ArchiveValidationOptions = {},
): M5PortableArchive {
  if (!Number.isInteger(exportedAtEpochMs) || exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(exportedAtEpochMs)}`);
  }
  const stateResult = createM5WorldStateSchema(options.officeProvinceById ?? M5_OFFICE_PROVINCE_BY_ID)
    .safeParse(rawState);
  if (!stateResult.success) throw invalidState(`M5 state is invalid: ${schemaDetail(stateResult.error)}`);
  const state = stateResult.data;
  const history = portableHistoryFromState(state, durableEvents);
  validateM5ArchiveState(state, history, options);
  const archive: M5PortableArchive = {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    hashAlgorithm: HASH_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    contentManifestHash: state.content.hash,
    checksum: hashCanonical(state),
    exportedAtEpochMs,
    state: structuredClone(state),
    objectiveHistory: history,
  };
  serializeM5PortableArchive(archive);
  return archive;
}

export function serializeM5PortableArchive(archive: M5PortableArchive): string {
  const text = JSON.stringify(archive);
  if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError(
      'EXPORT_TOO_LARGE',
      `Portable save is larger than the ${MAX_ARCHIVE_BYTES} byte export limit`,
    );
  }
  return text;
}

export function parseM5PortableArchive(
  text: string,
  options: M5ArchiveValidationOptions & { readonly maxBytes?: number } = {},
): M5PortableArchiveContents {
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
  const envelopeResult = m5PortableOuterSchema.safeParse(raw);
  if (!envelopeResult.success) {
    throw invalidFormat(`M5 portable save envelope is invalid: ${schemaDetail(envelopeResult.error)}`);
  }
  const envelope = envelopeResult.data;
  if (envelope.engineVersion !== M5_ENGINE_VERSION) {
    throw incompatible(
      `Save requires engine ${envelope.engineVersion}; the M5 build is ${M5_ENGINE_VERSION}`,
    );
  }
  if (!isRecord(envelope.state)) {
    throw invalidFormat('M5 portable save state must be an object');
  }
  const stateSchemaVersion = envelope.state.schemaVersion;
  if (stateSchemaVersion === 5 || stateSchemaVersion === 6) {
    throw incompatible(
      `State schema ${String(stateSchemaVersion)} requires the frozen M${stateSchemaVersion === 5 ? 3 : 4} portable reader`,
    );
  }
  if (stateSchemaVersion !== M5_SCHEMA_VERSION) {
    throw incompatible(`M5 portable save requires state schema ${M5_SCHEMA_VERSION}`);
  }
  if (!isRecord(envelope.objectiveHistory)) {
    throw invalidFormat('M5 portable save is incomplete: objectiveHistory is missing');
  }
  const historyFormatVersion = envelope.objectiveHistory.formatVersion;
  if (historyFormatVersion === 2 || historyFormatVersion === 3) {
    throw incompatible(
      `State schema 7 requires nested history format 4 and the M5 reader, not format ${String(historyFormatVersion)}`,
    );
  }
  if (historyFormatVersion !== M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION) {
    throw invalidFormat('M5 objectiveHistory format version is not recognized');
  }

  const stateResult = createM5WorldStateSchema(options.officeProvinceById ?? M5_OFFICE_PROVINCE_BY_ID)
    .safeParse(envelope.state);
  if (!stateResult.success) throw invalidState(`M5 state is invalid: ${schemaDetail(stateResult.error)}`);
  const state = stateResult.data;
  if (envelope.contentManifestHash !== state.content.hash) {
    throw incompatible('M5 content manifest does not match the archived world');
  }
  if (hashCanonical(state) !== envelope.checksum) {
    throw checksumMismatch('M5 save checksum does not match its state');
  }
  const history = validateM5PortableHistoryV4(envelope.objectiveHistory);
  validateM5ArchiveState(state, history, options);
  return { state, history, objectiveEvents: history.events };
}
