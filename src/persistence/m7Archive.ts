import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical, sha256Hex } from '../simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import { M7_MONTHLY_CLASS_CAPS, isM7BudgetClassAllowedForSource } from '../simulation/core/m7Budget';
import { createM7ContentRegistry, m7Content } from '../simulation/core/m7Content';
import {
  createM7WorldStateSchema,
  deriveM7WorldId,
  type M7StateContentSource,
} from '../simulation/core/m7State';
import {
  M7_CONTENT_PACK_VERSION,
  M7_DURABLE_FORMAT_VERSION,
  M7_ENGINE_VERSION,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_CAPTIVITY_COMMAND_EVENTS,
  M7_MAX_COMBAT_COMMAND_EVENTS,
  M7_MAX_EVENTS,
  M7_MAX_MIGRATION_EVENTS,
  M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M7_MAX_ORDINARY_COMMAND_EVENTS,
  M7_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M7_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M7_MAX_SANDBOX_COMMAND_EVENTS,
  M7_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M7_MONTH_EVENT_CAP,
  M7_MONTH_ZERO_ENVELOPE,
  M7_PORTABLE_HISTORY_FORMAT_VERSION,
  M7_PORTABLE_OUTER_FORMAT_VERSION,
  M7_PUBLIC_COMMAND_CAP,
  M7_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M7_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M7_SCHEMA_VERSION,
  m7EmittedEventSchema,
  type M7ArchiveEvent,
  type M7BudgetClass,
  type M7EmittedEvent,
  type M7WorldState,
} from '../simulation/core/m7Types';
import {
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
  M6_PORTABLE_HISTORY_FORMAT_VERSION,
  m6ArchiveEventSchema,
  type M6ArchiveEvent,
} from '../simulation/core/m6Types';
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
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
} from './archive';
import { createM6PortableHistoryV5 } from './m6Archive';

export const M7_DURABLE_HEADER_FORMAT_VERSION = M7_DURABLE_FORMAT_VERSION;
export const M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION = M7_PORTABLE_HISTORY_FORMAT_VERSION;
export const M7_ARCHIVE_CONTENT_VERSION = M7_CONTENT_PACK_VERSION;

export type M7WorldUpgradedEvent = Extract<M7EmittedEvent, { type: 'world_upgraded' }>;

export interface M7DurableHeaderV6 {
  readonly worldId: string;
  readonly formatVersion: typeof M7_DURABLE_FORMAT_VERSION;
  readonly engineVersion: typeof M7_ENGINE_VERSION;
  readonly schemaVersion: typeof M7_SCHEMA_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly seed: string;
  readonly revision: number;
  readonly origin: 'new' | `migrated:${string}`;
  readonly contentVersion: typeof M7_CONTENT_PACK_VERSION;
  readonly contentHash: string;
  readonly sourceWorldId: string;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHistoryDigest: string;
  readonly migrationId: string;
  readonly worldUpgradedEventId: string;
  readonly worldUpgradedSequence: number;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
  readonly currentMonthIndex: number;
  readonly currentMonthEventCount: number;
  readonly currentMonthBirthCount: number;
  readonly currentMonthCommandExecutionIds: string[];
  readonly currentMonthCombatEncounterCount: 0 | 1;
  readonly currentMonthBudgetCounts: Record<M7BudgetClass, number>;
  readonly checksum: string;
}

export interface M7PortableHistoryV6 {
  readonly formatVersion: typeof M7_PORTABLE_HISTORY_FORMAT_VERSION;
  readonly worldId: string;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly sourceWorldId: string;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHistoryDigest: string;
  readonly migrationId: string;
  readonly worldUpgradedEventId: string;
  readonly worldUpgradedSequence: number;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
  readonly events: M7ArchiveEvent[];
  readonly checksum: string;
}

export interface M7PortableArchive {
  readonly format: typeof SAVE_FORMAT;
  readonly formatVersion: typeof M7_PORTABLE_OUTER_FORMAT_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M7_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly state: M7WorldState;
  readonly objectiveHistory: M7PortableHistoryV6;
}

export interface M7PortableArchiveContents {
  readonly state: M7WorldState;
  readonly history: M7PortableHistoryV6;
  readonly objectiveEvents: M7ArchiveEvent[];
}

export interface M7ArchiveValidationOptions {
  readonly content?: M7StateContentSource;
}

export type M7PortableHistoryChecksumBody = Omit<M7PortableHistoryV6, 'events' | 'checksum'> & {
  readonly events: readonly unknown[];
};

type M7PortableHistoryV6Structure = Omit<M7PortableHistoryV6, 'events'> & {
  readonly events: unknown[];
};

type ParsedM7History = {
  readonly events: M7ArchiveEvent[];
  readonly marker: M7WorldUpgradedEvent;
};

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const SAFE_POSITIVE = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const sha256HexSchema = z.string().regex(SHA256_HEX);
const prefixedSha256Schema = z.string().regex(PREFIXED_SHA256);
const m7OriginSchema = z.union([
  z.literal('new'),
  z.string().regex(/^migrated:[0-9a-f]{64}$/),
]);
const m7BudgetCountsSchema = z.object({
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
  institution_monthly: SAFE_NON_NEGATIVE,
  village_monthly: SAFE_NON_NEGATIVE,
  knowledge_monthly: SAFE_NON_NEGATIVE,
  nation_monthly: SAFE_NON_NEGATIVE,
  war_monthly: SAFE_NON_NEGATIVE,
  ruin_monthly: SAFE_NON_NEGATIVE,
  artifact_monthly: SAFE_NON_NEGATIVE,
  creature_monthly: SAFE_NON_NEGATIVE,
  pact_monthly: SAFE_NON_NEGATIVE,
  realm_monthly: SAFE_NON_NEGATIVE,
  breakthrough_monthly: SAFE_NON_NEGATIVE,
}).strict();

const M7_MONTH_ZERO_CLASSES: readonly M7BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

const DEFAULT_M7_ARCHIVE_CONTENT: M7StateContentSource = m7Content(createM7ContentRegistry());

function contentSource(options?: M7ArchiveValidationOptions): M7StateContentSource {
  return options?.content ?? DEFAULT_M7_ARCHIVE_CONTENT;
}

function isSortedUnique(values: readonly string[]): boolean {
  return values.every((value, index) => index === 0 || compareStableIds(values[index - 1]!, value) < 0);
}

function monthlyClassCap(budgetClass: M7BudgetClass, monthIndex: number, hasEncounter: boolean): number {
  if (budgetClass === 'public_command') {
    if (monthIndex === 0) return M7_PUBLIC_COMMAND_MONTH_ZERO_CAP;
    return hasEncounter ? M7_PUBLIC_COMMAND_ENCOUNTER_CAP : M7_PUBLIC_COMMAND_CAP;
  }
  return M7_MONTHLY_CLASS_CAPS[budgetClass];
}

function schemaDetail(error: z.ZodError): string {
  return error.issues
    .slice(0, 12)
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
export function computeM7SourceHistoryDigest(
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
export function computeM7MigrationId(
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

export function m7DurableHeaderChecksum(body: Omit<M7DurableHeaderV6, 'checksum'>): string {
  return hashWithoutChecksum(body);
}

export function m7PortableHistoryChecksum(body: M7PortableHistoryChecksumBody): string {
  return hashWithoutChecksum(body);
}

const m7DurableHeaderV6Shape = z.object({
  worldId: worldIdSchema,
  formatVersion: z.literal(M7_DURABLE_HEADER_FORMAT_VERSION),
  engineVersion: z.literal(M7_ENGINE_VERSION),
  schemaVersion: z.literal(M7_SCHEMA_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  seed: z.string().min(1).max(128),
  revision: SAFE_NON_NEGATIVE,
  origin: m7OriginSchema,
  contentVersion: z.literal(M7_ARCHIVE_CONTENT_VERSION),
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
  currentMonthEventCount: z.number().int().min(0).max(M7_MONTH_EVENT_CAP),
  currentMonthBirthCount: z.number().int().min(0).max(MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(M7_MAX_PUBLIC_COMMAND_EXECUTIONS).refine(
    isSortedUnique,
    'Command execution IDs must be unique and sorted by stable ID',
  ),
  currentMonthCombatEncounterCount: z.union([z.literal(0), z.literal(1)]),
  currentMonthBudgetCounts: m7BudgetCountsSchema,
}).strict();

function refineM7HeaderRelations(
  header: z.infer<typeof m7DurableHeaderV6Shape>,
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
  const expectedMigrationId = computeM7MigrationId(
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
  const expectedWorldId = deriveM7WorldId({
    contentHash: header.contentHash,
    seed: header.seed,
    origin: header.origin,
  });
  if (header.worldId !== expectedWorldId) {
    context.addIssue({
      code: 'custom',
      path: ['worldId'],
      message: 'M7 world ID must derive from version, content, seed and origin',
    });
  }
  const hasEncounter = header.currentMonthCombatEncounterCount > 0;
  let budgetTotal = 0;
  for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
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
  const totalCap = header.currentMonthIndex === 0 ? M7_MONTH_ZERO_ENVELOPE : M7_MONTH_EVENT_CAP;
  if (budgetTotal > totalCap) {
    context.addIssue({
      code: 'custom',
      path: ['currentMonthBudgetCounts'],
      message: `Current-month budget total ${budgetTotal} exceeds the ${totalCap} cap`,
    });
  }
}

const m7DurableHeaderV6BodySchema = m7DurableHeaderV6Shape.superRefine(refineM7HeaderRelations);
const m7DurableHeaderV6Schema = m7DurableHeaderV6Shape
  .extend({ checksum: prefixedSha256Schema })
  .strict()
  .superRefine(refineM7HeaderRelations);

export function validateM7DurableHeaderV6(value: unknown): M7DurableHeaderV6 {
  const parsed = m7DurableHeaderV6Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M7 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const header = parsed.data as unknown as M7DurableHeaderV6;
  if (m7DurableHeaderChecksum(header) !== header.checksum) {
    throw checksumMismatch('M7 durable header checksum does not match its fields');
  }
  return header;
}

export function createM7DurableHeaderV6(body: Omit<M7DurableHeaderV6, 'checksum'>): M7DurableHeaderV6 {
  const parsed = m7DurableHeaderV6BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M7 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const checksum = m7DurableHeaderChecksum(parsed.data as unknown as Omit<M7DurableHeaderV6, 'checksum'>);
  return validateM7DurableHeaderV6({ ...parsed.data, checksum });
}

const m7PortableHistoryV6Shape = z.object({
  formatVersion: z.literal(M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION),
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

type M7HistoryRelationFields = {
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly archiveFloorSequence: number;
  readonly worldUpgradedSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
};

function refineM7HistoryRelations(history: M7HistoryRelationFields, context: z.RefinementCtx): void {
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

const m7PortableHistoryV6BodySchema = m7PortableHistoryV6Shape
  .omit({ checksum: true })
  .superRefine(refineM7HistoryRelations);
const m7PortableHistoryV6Schema = m7PortableHistoryV6Shape.superRefine(refineM7HistoryRelations);

const m7PortableOuterSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(M7_PORTABLE_OUTER_FORMAT_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.string().min(1),
  contentManifestHash: prefixedSha256Schema,
  checksum: prefixedSha256Schema,
  exportedAtEpochMs: z.number().int().min(0),
  state: z.unknown(),
  objectiveHistory: z.unknown(),
}).strict();

function isCountedEventFormat(event: { readonly eventFormatVersion?: number }): boolean {
  const format = event.eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6 || format === 7;
}

function refsAscending(previous: unknown, current: unknown): boolean {
  if (!isRecord(previous) || !isRecord(current)) return false;
  if (typeof previous.kind !== 'string' || typeof current.kind !== 'string') return false;
  if (typeof previous.id !== 'string' || typeof current.id !== 'string') return false;
  return compareStableIds(previous.kind, current.kind) < 0
    || (previous.kind === current.kind && compareStableIds(previous.id, current.id) < 0);
}

function hasCanonicalParticipants(event: unknown): boolean {
  if (!isRecord(event)) return true;
  const format = event.eventFormatVersion;
  if (typeof format !== 'number' || format < 3) return true;
  const refs = event.participants;
  if (!Array.isArray(refs)) return true;
  return refs.every((ref, index) => index === 0 || refsAscending(refs[index - 1], ref));
}

function pushHistoryEvent(
  parsed: M7ArchiveEvent[],
  raw: unknown,
  expectedSequence: number,
  history: M7PortableHistoryV6Structure,
  previousMonth: number,
): M7ArchiveEvent {
  if (!isRecord(raw)) {
    throw invalidState(`M7 history event at sequence ${expectedSequence} is not an object`);
  }
  if (raw.sequence !== expectedSequence) {
    throw invalidState(
      `M7 history is not contiguous: expected sequence ${expectedSequence} but found ${String(raw.sequence)}`,
    );
  }
  if (raw.id !== formatSequenceId('evt', expectedSequence)) {
    throw invalidState(`M7 history event ${String(raw.id)} does not match sequence ${expectedSequence}`);
  }
  if (typeof raw.monthIndex !== 'number' || raw.monthIndex < previousMonth) {
    throw invalidState(`M7 history month order is invalid at sequence ${expectedSequence}`);
  }

  if (expectedSequence < history.worldUpgradedSequence) {
    if (raw.eventFormatVersion === M7_EVENT_FORMAT_VERSION) {
      throw invalidState(`No v7 event may precede the v7 world_upgraded marker (sequence ${expectedSequence})`);
    }
    const result = m6ArchiveEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidState(
        `Frozen M7 prefix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    if (!hasCanonicalParticipants(result.data)) {
      throw invalidState(`M7 prefix event at sequence ${expectedSequence} has non-canonical participants`);
    }
    parsed.push(result.data as unknown as M7ArchiveEvent);
    return result.data as unknown as M7ArchiveEvent;
  }

  if (expectedSequence === history.worldUpgradedSequence) {
    const result = m7EmittedEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidState(
        `M7 world_upgraded marker at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    const event = result.data as unknown as M7ArchiveEvent;
    if (!('eventFormatVersion' in event) || event.eventFormatVersion !== M7_EVENT_FORMAT_VERSION
      || event.type !== 'world_upgraded') {
      throw invalidState(`Sequence ${expectedSequence} must hold the v7 world_upgraded marker`);
    }
    parsed.push(event);
    return event;
  }

  if (raw.eventFormatVersion !== M7_EVENT_FORMAT_VERSION) {
    throw invalidState(`Every event after the M7 marker must be v7; sequence ${expectedSequence} is not`);
  }
  const result = m7EmittedEventSchema.safeParse(raw);
  if (!result.success) {
    throw invalidState(`M7 suffix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`);
  }
  const event = result.data as unknown as M7ArchiveEvent;
  if (event.type === 'world_upgraded') {
    throw invalidState(`Only the pinned v7 world_upgraded marker may use world_upgraded at sequence ${expectedSequence}`);
  }
  parsed.push(event);
  return event;
}

/**
 * The M7 prefix before the v7 marker is the frozen M6 history byte-for-byte.
 * Rebuilding it with the frozen M6 history constructor proves that no prefix
 * event was dropped, reordered or restamped while migrating to v7.
 */
function validateM6Prefix(
  prefix: readonly M7ArchiveEvent[],
  history: M7PortableHistoryV6Structure,
): void {
  if (prefix.length === 0) {
    throw invalidState('M7 history must retain its frozen M6 source prefix before the v7 marker');
  }
  const v6Markers = prefix.filter((event) => event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 6);
  if (v6Markers.length !== 1) {
    throw invalidState('M7 source prefix must hold exactly one frozen v6 world_upgraded marker');
  }
  const v6Marker = v6Markers[0] as unknown as {
    readonly id: string;
    readonly sequence: number;
    readonly payload?: Record<string, unknown>;
  };
  const payload = v6Marker.payload;
  if (typeof v6Marker.id !== 'string'
    || typeof v6Marker.sequence !== 'number'
    || !isRecord(payload)
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    throw invalidState('M7 source prefix v6 world_upgraded marker metadata is invalid');
  }
  try {
    createM6PortableHistoryV5({
      formatVersion: M6_PORTABLE_HISTORY_FORMAT_VERSION,
      worldId: history.sourceWorldId,
      hashAlgorithm: HASH_VERSION,
      sourceWorldId: payload.sourceWorldId,
      sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: payload.sourceHistoryDigest,
      migrationId: payload.migrationId,
      worldUpgradedEventId: v6Marker.id,
      worldUpgradedSequence: v6Marker.sequence,
      archiveFloorSequence: history.archiveFloorSequence,
      headSequence: prefix[prefix.length - 1]!.sequence,
      legacyEventsUnavailable: history.legacyEventsUnavailable,
      contractFactsStartSequence: history.contractFactsStartSequence,
      events: prefix as unknown as M6ArchiveEvent[],
    });
  } catch (error) {
    throw invalidState(`M7 source prefix is not a valid frozen M6 history: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function parseM7HistoryEvents(history: M7PortableHistoryV6Structure): ParsedM7History {
  const expectedCount = history.headSequence - history.archiveFloorSequence + 1;
  if (history.events.length !== expectedCount) {
    throw invalidState(
      `M7 history has ${history.events.length} events but the archive range `
      + `${history.archiveFloorSequence}..${history.headSequence} needs ${expectedCount}`,
    );
  }
  if (history.archiveFloorSequence !== history.sourceArchiveFloorSequence) {
    throw invalidState('Available M7 history cannot verify the declared source archive floor');
  }
  const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
  const parsed: M7ArchiveEvent[] = [];
  let previousMonth = -1;
  let marker: M7WorldUpgradedEvent | undefined;
  for (let index = 0; index < history.events.length; index += 1) {
    const expectedSequence = history.archiveFloorSequence + index;
    const event = pushHistoryEvent(parsed, history.events[index], expectedSequence, history, previousMonth);
    if (index === markerIndex) marker = event as unknown as M7WorldUpgradedEvent;
    previousMonth = event.monthIndex;
  }
  if (!marker) {
    throw invalidState('M7 complete history must contain exactly one v7 world_upgraded marker at the pinned sequence');
  }
  if (marker.id !== history.worldUpgradedEventId) {
    throw invalidState('M7 marker event ID does not match worldUpgradedEventId');
  }

  const prefix = parsed.slice(0, markerIndex);
  validateM6Prefix(prefix, history);
  const expectedDigest = computeM7SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    prefix,
  );
  if (expectedDigest !== history.sourceHistoryDigest) {
    throw invalidState('M7 sourceHistoryDigest does not match the validated available source range');
  }
  const markerPayload = marker.payload;
  if (markerPayload.sourceWorldId !== history.sourceWorldId
    || markerPayload.sourceArchiveFloorSequence !== history.sourceArchiveFloorSequence
    || markerPayload.sourceLegacyEventsUnavailable !== history.sourceLegacyEventsUnavailable
    || markerPayload.sourceHistoryDigest !== history.sourceHistoryDigest
    || markerPayload.migrationId !== history.migrationId) {
    throw invalidState('M7 world_upgraded marker source identity does not match portable history metadata');
  }
  const expectedMigrationId = computeM7MigrationId(
    history.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.sourceHistoryDigest,
    markerPayload.targetContentHash,
  );
  if (expectedMigrationId !== history.migrationId) {
    throw invalidState('M7 migrationId does not match the source range and target content hash');
  }
  if (markerPayload.targetOrigin !== 'new'
    && markerPayload.targetOrigin !== `migrated:${history.migrationId}`) {
    throw invalidState('M7 marker origin must be new or embed the migration ID');
  }
  if (markerPayload.sourceEngineVersion !== '0.8.0' || markerPayload.sourceSchemaVersion !== 8) {
    throw invalidState('M7 marker must name source engine 0.8.0 and schema 8');
  }
  if (markerPayload.targetEngineVersion !== M7_ENGINE_VERSION
    || markerPayload.targetSchemaVersion !== M7_SCHEMA_VERSION) {
    throw invalidState('M7 marker target version does not match the M7 contract');
  }
  if (markerPayload.targetContentVersion !== M7_ARCHIVE_CONTENT_VERSION) {
    throw invalidState('M7 marker target content version does not match shinobi-m7@1.0.0');
  }
  return { events: parsed, marker };
}

function requireMonthlyBudgetCaps(events: readonly M7ArchiveEvent[], marker: M7WorldUpgradedEvent): void {
  const months = new Map<number, M7ArchiveEvent[]>();
  for (const event of events) {
    const list = months.get(event.monthIndex) ?? [];
    list.push(event);
    months.set(event.monthIndex, list);
  }
  for (const [monthIndex, monthEvents] of months) {
    const unclassified = monthEvents.filter((event) => !('budgetClass' in event)
      || (event as { readonly budgetClass?: unknown }).budgetClass === undefined).length;
    if (unclassified > M7_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
      throw invalidState(`M7 month ${monthIndex} has ${unclassified} unclassified legacy events; the cap is `
        + `${M7_MAX_UNCLASSIFIED_LEGACY_EVENTS}`);
    }
    const counts = new Map<M7BudgetClass, number>();
    for (const event of monthEvents) {
      const budgetClass = (event as { readonly budgetClass?: M7BudgetClass }).budgetClass;
      if (budgetClass === undefined) continue;
      if (!(M7_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
        throw invalidState(`M7 month ${monthIndex} has an unknown budget class ${String(budgetClass)}`);
      }
      counts.set(budgetClass, (counts.get(budgetClass) ?? 0) + 1);
      if (budgetClass === 'initialization' && monthIndex !== 0) {
        throw invalidState('M7 initialization events are only valid in month zero');
      }
      if (monthIndex === 0 && !M7_MONTH_ZERO_CLASSES.includes(budgetClass)) {
        throw invalidState(`M7 month zero cannot hold ${budgetClass} events`);
      }
    }
    const hasEncounter = (counts.get('combat') ?? 0) > 0;
    for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
      const count = counts.get(budgetClass) ?? 0;
      const cap = monthlyClassCap(budgetClass, monthIndex, hasEncounter);
      if (count > cap) {
        throw invalidState(`M7 month ${monthIndex} has ${count} ${budgetClass} events; the class cap is ${cap}`);
      }
    }
    const nominalCap = monthIndex === 0 ? M7_MONTH_ZERO_ENVELOPE : M7_MONTH_EVENT_CAP;
    const sourceMonthCount = monthEvents.filter((event) => event.sequence < marker.sequence).length;
    if (sourceMonthCount > M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
      throw invalidState(
        `M7 month ${monthIndex} has ${sourceMonthCount} copied source events; the cap is `
        + `${M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS}`,
      );
    }
    let effectiveTotal = nominalCap;
    if (monthIndex === marker.monthIndex) {
      const migrationEventCount = monthEvents.filter((event) => event.sequence >= marker.sequence
        && (event as { readonly budgetClass?: M7BudgetClass }).budgetClass === 'migration').length;
      effectiveTotal = Math.max(nominalCap, sourceMonthCount + migrationEventCount);
    }
    if (monthEvents.length > effectiveTotal || monthEvents.length > M7_MONTH_EVENT_CAP) {
      throw invalidState(
        `M7 month ${monthIndex} has ${monthEvents.length} events; the effective cap is `
        + `${Math.min(effectiveTotal, M7_MONTH_EVENT_CAP)}`,
      );
    }
  }
}

type ExecutionGroup = {
  count: number;
  readonly classes: Set<M7BudgetClass>;
  advance: boolean;
  hasEncounter: boolean;
  readonly settlementIds: Set<string>;
};

function requireExecutionBudgetCaps(events: readonly M7ArchiveEvent[], marker: M7WorldUpgradedEvent): void {
  const months = new Map<number, Map<string, ExecutionGroup>>();
  const migrationMonths = new Set<number>();
  for (const event of events) {
    const budgetClass = (event as { readonly budgetClass?: M7BudgetClass }).budgetClass;
    if (budgetClass === 'migration') migrationMonths.add(event.monthIndex);
    const executionId = (event as { readonly commandExecutionId?: unknown }).commandExecutionId;
    if (typeof executionId !== 'string') continue;
    const groups = months.get(event.monthIndex) ?? new Map<string, ExecutionGroup>();
    const group = groups.get(executionId) ?? {
      count: 0,
      classes: new Set<M7BudgetClass>(),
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
    if ((event as { readonly budgetClass?: M7BudgetClass }).budgetClass === 'public_command') {
      publicCounts.set(event.monthIndex, (publicCounts.get(event.monthIndex) ?? 0) + 1);
    }
  }
  for (const [monthIndex, groups] of months) {
    if (groups.size > M7_MAX_PUBLIC_COMMAND_EXECUTIONS) {
      throw invalidState(`M7 month ${monthIndex} has ${groups.size} command execution IDs; the cap is `
        + `${M7_MAX_PUBLIC_COMMAND_EXECUTIONS}`);
    }
    const nonAdvanceCount = [...groups.values()].filter((group) => !group.advance).length;
    const nonAdvanceCap = monthIndex === 0
      ? M7_MAX_PUBLIC_COMMAND_EXECUTIONS
      : M7_MAX_PUBLIC_COMMAND_EXECUTIONS - 1;
    if (nonAdvanceCount > nonAdvanceCap) {
      throw invalidState(`M7 month ${monthIndex} has ${nonAdvanceCount} non-advance command execution IDs; the cap is ${nonAdvanceCap}`);
    }
    let advanceCount = 0;
    let combatExecutionCount = 0;
    for (const [executionId, group] of groups) {
      if (group.classes.size === 0) {
        throw invalidState(`M7 command ${executionId} has no M7 budget classes`);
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
        throw invalidState(`M7 command ${executionId} does not map to an execution source`);
      }
      for (const budgetClass of group.classes) {
        if (!isM7BudgetClassAllowedForSource(source, budgetClass)) {
          throw invalidState(`M7 command ${executionId} mixes ${budgetClass} events with source ${source}`);
        }
      }
      if (source === 'advance') {
        advanceCount += 1;
        advanceGroups.set(monthIndex, group);
      }
      if (source === 'combat_command') combatExecutionCount += 1;
      const cap = source === 'ordinary_command' ? M7_MAX_ORDINARY_COMMAND_EVENTS
        : source === 'combat_command' ? M7_MAX_COMBAT_COMMAND_EVENTS
          : source === 'captivity_command' ? M7_MAX_CAPTIVITY_COMMAND_EVENTS
            : source === 'player_action_command' ? M7_MAX_PLAYER_ACTION_COMMAND_EVENTS
              : source === 'sandbox_command' ? M7_MAX_SANDBOX_COMMAND_EVENTS
                : Number.MAX_SAFE_INTEGER;
      if (group.count > cap) {
        throw invalidState(`M7 command ${executionId} has ${group.count} events; the execution cap is ${cap}`);
      }
    }
    if (advanceCount > 1 || (monthIndex === 0 && advanceCount !== 0)) {
      throw invalidState(`M7 month ${monthIndex} has an invalid monthly advance execution count`);
    }
    if (combatExecutionCount > 1 || (monthIndex === 0 && combatExecutionCount > 0)) {
      throw invalidState(`M7 month ${monthIndex} has an invalid combat execution count`);
    }
    const publicCount = publicCounts.get(monthIndex) ?? 0;
    const publicCap = monthIndex === 0
      ? M7_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : combatExecutionCount > 0 ? M7_PUBLIC_COMMAND_ENCOUNTER_CAP : M7_PUBLIC_COMMAND_CAP;
    if (publicCount > publicCap) {
      throw invalidState(`M7 month ${monthIndex} has ${publicCount} public_command events; the cap is ${publicCap}`);
    }
  }

  let lastMonth = marker.monthIndex;
  for (const event of events) {
    if (event.monthIndex > lastMonth) lastMonth = event.monthIndex;
  }
  for (let monthIndex = marker.monthIndex + 1; monthIndex <= lastMonth; monthIndex += 1) {
    if (migrationMonths.has(monthIndex)) continue;
    const group = advanceGroups.get(monthIndex);
    if (!group || group.settlementIds.size < M6_MIN_SETTLEMENTS
      || group.settlementIds.size > M6_MAX_SETTLEMENTS) {
      throw invalidState(
        `M7 month ${monthIndex} must contain one advance and `
        + `${M6_MIN_SETTLEMENTS}..${M6_MAX_SETTLEMENTS} distinct settlement events`,
      );
    }
  }
}

function requireM7HistorySemantics(events: readonly M7ArchiveEvent[]): void {
  const artifactIds = new Set<string>();
  const artifactBlueprints = new Set<string>();
  const achievementMonths = new Set<number>();
  for (const event of events) {
    const candidate = event as {
      readonly eventFormatVersion?: number;
      readonly type: string;
      readonly monthIndex: number;
      readonly payload?: unknown;
    };
    if (candidate.eventFormatVersion !== M7_EVENT_FORMAT_VERSION
      || candidate.payload === null || typeof candidate.payload !== 'object') continue;
    if (candidate.type === 'artifact_recorded') {
      const payload = candidate.payload as { readonly artifactId?: unknown; readonly blueprintId?: unknown };
      if (typeof payload.artifactId === 'string') {
        if (artifactIds.has(payload.artifactId)) {
          throw invalidState(`M7 history records artifact ${payload.artifactId} more than once`);
        }
        artifactIds.add(payload.artifactId);
      }
      if (typeof payload.blueprintId === 'string') {
        if (artifactBlueprints.has(payload.blueprintId)) {
          throw invalidState(`M7 history records blueprint ${payload.blueprintId} more than once`);
        }
        artifactBlueprints.add(payload.blueprintId);
      }
    }
    if (candidate.type === 'breakthrough_achieved') {
      if (achievementMonths.has(candidate.monthIndex)) {
        throw invalidState(`M7 history records more than one breakthrough_achieved in month ${candidate.monthIndex}`);
      }
      achievementMonths.add(candidate.monthIndex);
    }
  }
}

function requireEqual(label: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw invalidState(`M7 ${label} mismatch: ${String(actual)} !== ${String(expected)}`);
  }
}

function requireStringArrayEqual(label: string, actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    throw invalidState(`M7 ${label} mismatch`);
  }
}

function requireHeaderHistoryMatch(
  header: M7DurableHeaderV6,
  history: M7PortableHistoryV6Structure,
  marker: M7WorldUpgradedEvent,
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
  readonly budgetCounts: Record<M7BudgetClass, number>;
};

function summarizeCurrentMonth(events: readonly M7ArchiveEvent[], monthIndex: number): CurrentMonthSummary {
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M7_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M7BudgetClass, number>;
  let birthCount = 0;
  let combatEncounterCount = 0;
  for (const event of monthEvents) {
    if (event.type === 'character_born') birthCount += 1;
    if (event.type === 'combat_encounter_started') combatEncounterCount += 1;
    if (isCountedEventFormat(event as { eventFormatVersion?: number }) && 'commandExecutionId' in event
      && typeof event.commandExecutionId === 'string') {
      executionIds.add(event.commandExecutionId);
    }
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string' && M7_EVENT_BUDGET_CLASSES.includes(budgetClass as M7BudgetClass)) {
      budgetCounts[budgetClass as M7BudgetClass] += 1;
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

function requireHeaderHistoryCounters(header: M7DurableHeaderV6, events: readonly M7ArchiveEvent[]): void {
  const lastEvent = events[events.length - 1];
  if (!lastEvent || lastEvent.monthIndex !== header.currentMonthIndex) {
    throw invalidState('M7 history head event must belong to the current month');
  }
  const summary = summarizeCurrentMonth(events, header.currentMonthIndex);
  if (summary.eventCount > M7_MONTH_EVENT_CAP) {
    throw invalidState(`M7 current month has ${summary.eventCount} events; the cap is ${M7_MONTH_EVENT_CAP}`);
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
  for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
    requireEqual(
      `current-month ${budgetClass} budget count`,
      header.currentMonthBudgetCounts[budgetClass],
      summary.budgetCounts[budgetClass],
    );
  }
}

export function validateM7PortableHistoryV6(
  value: unknown,
  options: { readonly header?: M7DurableHeaderV6 } = {},
): M7PortableHistoryV6 {
  const parsed = m7PortableHistoryV6Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M7 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as M7PortableHistoryV6Structure;
  if (m7PortableHistoryChecksum(structure) !== structure.checksum) {
    throw checksumMismatch('M7 portable history checksum does not match its fields');
  }
  const { events, marker } = parseM7HistoryEvents(structure);
  const causalProblems = validateArchiveCausalRefs(
    [],
    events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    throw invalidState(`M7 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  requireMonthlyBudgetCaps(events, marker);
  requireExecutionBudgetCaps(events, marker);
  requireM7HistorySemantics(events);
  const migrationEventCount = events.filter((event) =>
    (event as { readonly budgetClass?: M7BudgetClass }).budgetClass === 'migration').length;
  if (migrationEventCount > M7_MAX_MIGRATION_EVENTS) {
    throw invalidState(`M7 history has ${migrationEventCount} migration events; the cap is ${M7_MAX_MIGRATION_EVENTS}`);
  }
  if (options.header) {
    requireHeaderHistoryMatch(options.header, structure, marker);
    requireHeaderHistoryCounters(options.header, events);
  }
  return { ...structure, events };
}

export function createM7PortableHistoryV6(body: Omit<M7PortableHistoryV6, 'checksum'>): M7PortableHistoryV6 {
  const parsed = m7PortableHistoryV6BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M7 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as Omit<M7PortableHistoryV6Structure, 'checksum'>;
  const checksum = m7PortableHistoryChecksum(structure);
  return validateM7PortableHistoryV6({ ...structure, checksum });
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

function eventPayload<T>(event: M7ArchiveEvent): T {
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

function applyProjectedHealthEvent(projected: Map<string, ProjectedHealth>, event: M7ArchiveEvent): void {
  const eventType: string = event.type as string;
  switch (eventType) {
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
    case 'ruin_explored': {
      const payload = eventPayload<{
        explorerCharacterId?: unknown;
        outcome?: unknown;
        vitalityAfter?: unknown;
      }>(event);
      if (payload.outcome !== 'ward_strike') return;
      if (typeof payload.explorerCharacterId !== 'string' || typeof payload.vitalityAfter !== 'number') return;
      const health = projected.get(payload.explorerCharacterId);
      if (!health || health.dead) return;
      health.vitality = payload.vitalityAfter;
      return;
    }
    case 'creature_encounter_resolved': {
      const payload = eventPayload<{
        characterId?: unknown;
        outcome?: unknown;
        vitalityAfter?: unknown;
      }>(event);
      if (payload.outcome !== 'mauled') return;
      if (typeof payload.characterId !== 'string' || typeof payload.vitalityAfter !== 'number') return;
      const health = projected.get(payload.characterId);
      if (!health || health.dead) return;
      health.vitality = payload.vitalityAfter;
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
  history: M7PortableHistoryV6,
  state: M7WorldState,
): Map<string, ProjectedHealth> {
  const markerIndex = history.events.findIndex((event) =>
    event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion !== undefined);
  if (markerIndex < 0) throw invalidState('M7 validated history is missing its world_upgraded boundary');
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

function requireProjectedHealth(history: M7PortableHistoryV6, state: M7WorldState): void {
  const projected = projectHealthFromHistory(history, state);
  for (const character of state.characters) {
    const actual = state.healthByCharacterId[character.characterId];
    const expected = projected.get(character.characterId);
    if (!actual || !expected) {
      throw invalidState(`M7 health projection is missing character ${character.characterId}`);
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
      throw invalidState(`M7 health projection for ${character.characterId} does not match the schema-9 state`);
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

function validateContractProjection(state: M7WorldState, events: readonly M7ArchiveEvent[]): string[] {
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

export function validateM7ArchiveState(
  stateValue: unknown,
  history: M7PortableHistoryV6,
  options: M7ArchiveValidationOptions = {},
  header?: M7DurableHeaderV6,
): M7WorldState {
  const parsed = createM7WorldStateSchema(contentSource(options)).safeParse(stateValue);
  if (!parsed.success) throw invalidState(`M7 state is invalid: ${schemaDetail(parsed.error)}`);
  const state = parsed.data as unknown as M7WorldState;
  requireEqual('state world ID', state.worldId, history.worldId);
  requireEqual('state schema version', state.schemaVersion, M7_SCHEMA_VERSION);
  requireEqual('state engine version', state.engineVersion, M7_ENGINE_VERSION);
  requireEqual('state archive floor', state.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('state head sequence', state.eventSequence, history.headSequence);
  requireEqual('state unavailable count', state.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('state contract fact boundary', state.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('state marker sequence', state.worldUpgradedSequence, history.worldUpgradedSequence);

  const marker = history.events.find((event) =>
    event.type === 'world_upgraded'
    && event.sequence === history.worldUpgradedSequence
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION) as
    M7WorldUpgradedEvent | undefined;
  if (!marker) throw invalidState('M7 validated history is missing its v7 marker');
  requireEqual('state origin', state.origin, marker.payload.targetOrigin);
  requireEqual('state content hash', state.content.hash, marker.payload.targetContentHash);

  if (state.events.length > history.events.length || state.events.length > M7_MAX_EVENTS) {
    throw invalidState('M7 rolling state event window is longer than the complete history');
  }
  const retainedSuffix = history.events.slice(history.events.length - state.events.length);
  if (hashCanonical(retainedSuffix) !== hashCanonical(state.events)) {
    throw invalidState('M7 rolling state event window does not match the history suffix');
  }

  const summary = summarizeCurrentMonth(history.events, state.clock.monthIndex);
  if (summary.eventCount > M7_MONTH_EVENT_CAP) {
    throw invalidState(`M7 current month has ${summary.eventCount} events; the cap is ${M7_MONTH_EVENT_CAP}`);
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
    for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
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
    throw invalidState(`M7 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state as unknown as Parameters<typeof validateObjectiveProjectionRefs>[0],
    history.events as unknown as AnyWorldEvent[],
    state.origin === 'new' ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    throw invalidState(`M7 state event references are invalid: ${projectionProblems.join('; ')}`);
  }
  const contractProblems = validateContractProjection(state, history.events);
  if (contractProblems.length > 0) {
    throw invalidState(`M7 contract projection is invalid: ${contractProblems.join('; ')}`);
  }
  requireProjectedHealth(history, state);
  return state;
}

function portableHistoryFromState(
  state: M7WorldState,
  rawEvents: readonly unknown[],
): M7PortableHistoryV6 {
  const markerIndex = state.worldUpgradedSequence - state.archiveFloorSequence;
  const rawMarker = rawEvents[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || rawMarker.eventFormatVersion !== M7_EVENT_FORMAT_VERSION
    || !isRecord(rawMarker.payload)) {
    throw invalidState('M7 complete history must contain the pinned v7 world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    throw invalidState('M7 world_upgraded marker metadata is invalid');
  }
  return createM7PortableHistoryV6({
    formatVersion: M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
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
    events: rawEvents as M7ArchiveEvent[],
  });
}

export function createM7PortableArchive(
  rawState: M7WorldState,
  exportedAtEpochMs: number,
  durableEvents: readonly unknown[],
  options: M7ArchiveValidationOptions = {},
): M7PortableArchive {
  if (!Number.isInteger(exportedAtEpochMs) || exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(exportedAtEpochMs)}`);
  }
  const stateResult = createM7WorldStateSchema(contentSource(options)).safeParse(rawState);
  if (!stateResult.success) throw invalidState(`M7 state is invalid: ${schemaDetail(stateResult.error)}`);
  const state = stateResult.data as unknown as M7WorldState;
  const history = portableHistoryFromState(state, durableEvents);
  validateM7ArchiveState(state, history, options);
  const archive: M7PortableArchive = {
    format: SAVE_FORMAT,
    formatVersion: M7_PORTABLE_OUTER_FORMAT_VERSION,
    hashAlgorithm: HASH_VERSION,
    engineVersion: M7_ENGINE_VERSION,
    contentManifestHash: state.content.hash,
    checksum: hashCanonical(state),
    exportedAtEpochMs,
    state: structuredClone(state),
    objectiveHistory: history,
  };
  serializeM7PortableArchive(archive);
  return archive;
}

export function serializeM7PortableArchive(archive: M7PortableArchive): string {
  const text = JSON.stringify(archive);
  if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError(
      'EXPORT_TOO_LARGE',
      `Portable save is larger than the ${MAX_ARCHIVE_BYTES} byte export limit`,
    );
  }
  return text;
}

export function parseM7PortableArchive(
  text: string,
  options: M7ArchiveValidationOptions & { readonly maxBytes?: number } = {},
): M7PortableArchiveContents {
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
  const envelopeResult = m7PortableOuterSchema.safeParse(raw);
  if (!envelopeResult.success) {
    throw invalidFormat(`M7 portable save envelope is invalid: ${schemaDetail(envelopeResult.error)}`);
  }
  const envelope = envelopeResult.data;
  if (envelope.engineVersion !== M7_ENGINE_VERSION) {
    throw incompatible(
      `Save requires engine ${envelope.engineVersion}; the M7 build is ${M7_ENGINE_VERSION}`,
    );
  }
  if (!isRecord(envelope.state)) {
    throw invalidFormat('M7 portable save state must be an object');
  }
  const stateSchemaVersion = envelope.state.schemaVersion;
  if (stateSchemaVersion === 7) {
    throw incompatible('State schema 7 requires the frozen M5 portable reader');
  }
  if (stateSchemaVersion === 8) {
    throw incompatible('State schema 8 requires the frozen M6 portable reader');
  }
  if (stateSchemaVersion !== M7_SCHEMA_VERSION) {
    throw incompatible(`M7 portable save requires state schema ${M7_SCHEMA_VERSION}`);
  }
  if (!isRecord(envelope.objectiveHistory)) {
    throw invalidFormat('M7 portable save is incomplete: objectiveHistory is missing');
  }
  const historyFormatVersion = envelope.objectiveHistory.formatVersion;
  if (historyFormatVersion === 2 || historyFormatVersion === 3
    || historyFormatVersion === 4 || historyFormatVersion === 5) {
    throw incompatible(
      `State schema 9 requires nested history format 6 and the M7 reader, not format ${String(historyFormatVersion)}`,
    );
  }
  if (historyFormatVersion !== M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION) {
    throw invalidFormat('M7 objectiveHistory format version is not recognized');
  }

  const stateResult = createM7WorldStateSchema(contentSource(options)).safeParse(envelope.state);
  if (!stateResult.success) throw invalidState(`M7 state is invalid: ${schemaDetail(stateResult.error)}`);
  const state = stateResult.data as unknown as M7WorldState;
  if (envelope.contentManifestHash !== state.content.hash) {
    throw incompatible('M7 content manifest does not match the archived world');
  }
  if (hashCanonical(state) !== envelope.checksum) {
    throw checksumMismatch('M7 save checksum does not match its state');
  }
  const history = validateM7PortableHistoryV6(envelope.objectiveHistory);
  validateM7ArchiveState(state, history, options);
  return { state, history, objectiveEvents: history.events };
}
