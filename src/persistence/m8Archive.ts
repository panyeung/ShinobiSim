import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical, sha256Hex } from '../simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import { M8_MONTHLY_CLASS_CAPS } from '../simulation/core/m8Budget';
import {
  createM8WorldStateSchema,
  deriveM8WorldId,
  type M8WorldState,
} from '../simulation/core/m8State';
import {
  M8_CONTENT_PACK_VERSION,
  M8_DURABLE_FORMAT_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_BRANCH_LABEL_LENGTH,
  M8_MAX_MIGRATION_EVENTS,
  M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M8_MAX_PORTABLE_DOCUMENT_BYTES,
  M8_MAX_PORTABLE_FILE_BYTES,
  M8_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M8_MONTH_EVENT_CAP,
  M8_MONTH_ZERO_ENVELOPE,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  M8_PORTABLE_OUTER_FORMAT_VERSION,
  M8_PUBLIC_COMMAND_CAP,
  M8_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M8_SCHEMA_VERSION,
  m8EmittedEventSchema,
  m8OriginSchema,
  type M8ArchiveEvent,
  type M8BudgetClass,
  type M8Origin,
  type M8WorldUpgradedEvent as M8WorldUpgradedEventType,
} from '../simulation/core/m8Types';
import {
  M7_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  m7ArchiveEventSchema,
} from '../simulation/core/m7Types';
import {
  MAX_BIRTHS_PER_MONTH,
  commandIdSchema,
  eventIdSchema,
  worldIdSchema,
  type AnyWorldEvent,
} from '../simulation/core/types';
import {
  SAVE_FORMAT,
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
} from './archive';

// ---------------------------------------------------------------------------
// Frozen M8 portable contract (design §2.1, §4.1, §8.1-§8.3, I-26)
// ---------------------------------------------------------------------------

export type M8PortableCompression = 'gzip' | 'none';

export type M8ArchiveErrorCode =
  | 'EXPORT_TOO_LARGE'
  | 'IMPORT_TOO_LARGE'
  | 'IMPORT_INVALID_JSON'
  | 'IMPORT_INVALID_FORMAT'
  | 'IMPORT_INVALID_ARCHIVE'
  | 'IMPORT_INCOMPATIBLE'
  | 'IMPORT_UNSUPPORTED_VERSION'
  | 'IMPORT_CHECKSUM_MISMATCH';

/** Explicit M8 portable archive failure; failed imports never write storage. */
export class M8ArchiveError extends Error {
  constructor(
    readonly code: M8ArchiveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'M8ArchiveError';
  }
}

export type M8WorldUpgradedEvent = M8WorldUpgradedEventType;

export interface M8DurableHeaderV7 {
  readonly worldId: string;
  readonly formatVersion: typeof M8_DURABLE_FORMAT_VERSION;
  readonly engineVersion: typeof M8_ENGINE_VERSION;
  readonly schemaVersion: typeof M8_SCHEMA_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly seed: string;
  readonly revision: number;
  readonly origin: M8Origin;
  readonly contentVersion: typeof M8_CONTENT_PACK_VERSION;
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
  readonly currentMonthBudgetCounts: Record<M8BudgetClass, number>;
  readonly branchId: string;
  readonly parentBranchId: string | null;
  readonly forkRevision: number | null;
  readonly checksum: string;
}

export interface M8PortableHistoryV7 {
  readonly formatVersion: typeof M8_PORTABLE_HISTORY_FORMAT_VERSION;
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
  readonly events: M8ArchiveEvent[];
  readonly checksum: string;
}

export type M8PortableHistoryChecksumBody = Omit<M8PortableHistoryV7, 'events' | 'checksum'> & {
  readonly events: readonly unknown[];
};

export interface M8PortableArchiveBranch {
  readonly branchId: string;
  readonly label: string;
  readonly parentBranchId: string | null;
  readonly forkRevision: number | null;
}

export interface M8PortableArchive {
  readonly format: typeof SAVE_FORMAT;
  readonly formatVersion: typeof M8_PORTABLE_OUTER_FORMAT_VERSION;
  readonly compression: M8PortableCompression;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M8_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly branch: M8PortableArchiveBranch;
  readonly state: M8WorldState;
  readonly objectiveHistory: M8PortableHistoryV7;
}

export interface M8PortableArchiveContents {
  readonly state: M8WorldState;
  readonly history: M8PortableHistoryV7;
  readonly objectiveEvents: M8ArchiveEvent[];
}

export interface M8PortableArchiveParts {
  readonly state: M8WorldState;
  readonly objectiveHistory: M8PortableHistoryV7;
  readonly branch: M8PortableArchiveBranch;
  readonly exportedAtEpochMs: number;
  readonly compression?: M8PortableCompression;
}

export interface M8ArchiveCodecOptions {
  /** Test/limited-runtime override for M8_MAX_PORTABLE_FILE_BYTES. */
  readonly maxFileBytes?: number;
  /** Test/limited-runtime override for M8_MAX_PORTABLE_DOCUMENT_BYTES. */
  readonly maxDocumentBytes?: number;
}

export interface M8ArchiveValidationOptions {
  /** Encoding observed by decodeM8PortableArchive; a mismatch is IMPORT_INVALID_FORMAT. */
  readonly compression?: M8PortableCompression;
}

export interface M8DecodedPortableArchive {
  readonly text: string;
  readonly compression: M8PortableCompression;
}

export type M8ParseM8Result = { readonly kind: 'm8'; readonly archive: M8PortableArchive };
export type M8ParseLegacyResult = { readonly kind: 'legacy-m7'; readonly text: string };
export type M8PortableParseResult = M8ParseM8Result | M8ParseLegacyResult;

export interface M8ByteGuard {
  readonly maxBytes: number;
  readonly totalBytes: number;
  /** Adds a chunk size; throws the constructed error before exceeding the cap. */
  add(chunkByteLength: number): void;
}

// ---------------------------------------------------------------------------
// Shared hash helpers (M7 formulas, design §2.2, §8.1)
// ---------------------------------------------------------------------------

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const SAFE_POSITIVE = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const sha256HexSchema = z.string().regex(SHA256_HEX);
const prefixedSha256Schema = z.string().regex(PREFIXED_SHA256);

const M8_MONTH_ZERO_CLASSES: readonly M8BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function schemaDetail(error: z.ZodError): string {
  return error.issues
    .slice(0, 12)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function isSortedUnique(values: readonly string[]): boolean {
  return values.every((value, index) => index === 0 || compareStableIds(values[index - 1]!, value) < 0);
}

function hashWithoutChecksum(body: object): string {
  const content: Record<string, unknown> = { ...body };
  delete content.checksum;
  return hashCanonical(content);
}

/** Lowercase SHA-256 over the validated available source range only (M7 formula). */
export function computeM8SourceHistoryDigest(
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

/** Lowercase SHA-256 over the source range and pinned target content identity (M7 formula). */
export function computeM8MigrationId(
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

export function m8DurableHeaderChecksum(body: Omit<M8DurableHeaderV7, 'checksum'>): string {
  return hashWithoutChecksum(body);
}

export function m8PortableHistoryChecksum(body: M8PortableHistoryChecksumBody): string {
  return hashWithoutChecksum(body);
}

function invalidArchive(message: string): M8ArchiveError {
  return new M8ArchiveError('IMPORT_INVALID_ARCHIVE', message);
}

function invalidFormat(message: string): M8ArchiveError {
  return new M8ArchiveError('IMPORT_INVALID_FORMAT', message);
}

function incompatible(message: string): M8ArchiveError {
  return new M8ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function unsupportedVersion(message: string): M8ArchiveError {
  return new M8ArchiveError('IMPORT_UNSUPPORTED_VERSION', message);
}

function checksumMismatch(message: string): M8ArchiveError {
  return new M8ArchiveError('IMPORT_CHECKSUM_MISMATCH', message);
}

// ---------------------------------------------------------------------------
// Durable header v7 (mirrors M7 header v6 plus branch metadata)
// ---------------------------------------------------------------------------

const m8BudgetCountsSchema = z.object({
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

function headerMonthlyClassCap(budgetClass: M8BudgetClass, monthIndex: number, hasEncounter: boolean): number {
  if (budgetClass === 'public_command') {
    if (monthIndex === 0) return M8_PUBLIC_COMMAND_MONTH_ZERO_CAP;
    return hasEncounter ? M8_PUBLIC_COMMAND_ENCOUNTER_CAP : M8_PUBLIC_COMMAND_CAP;
  }
  return M8_MONTHLY_CLASS_CAPS[budgetClass];
}

const m8DurableHeaderV7Shape = z.object({
  worldId: worldIdSchema,
  formatVersion: z.literal(M8_DURABLE_FORMAT_VERSION),
  engineVersion: z.literal(M8_ENGINE_VERSION),
  schemaVersion: z.literal(M8_SCHEMA_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  seed: z.string().min(1).max(128),
  revision: SAFE_NON_NEGATIVE,
  origin: m8OriginSchema,
  contentVersion: z.literal(M8_CONTENT_PACK_VERSION),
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
  currentMonthEventCount: z.number().int().min(0).max(M8_MONTH_EVENT_CAP),
  currentMonthBirthCount: z.number().int().min(0).max(MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(M8_MAX_PUBLIC_COMMAND_EXECUTIONS).refine(
    isSortedUnique,
    'Command execution IDs must be unique and sorted by stable ID',
  ),
  currentMonthCombatEncounterCount: z.union([z.literal(0), z.literal(1)]),
  currentMonthBudgetCounts: m8BudgetCountsSchema,
  branchId: z.string().min(1).max(128),
  parentBranchId: z.string().min(1).max(128).nullable(),
  forkRevision: SAFE_NON_NEGATIVE.nullable(),
}).strict();

function refineM8HeaderRelations(
  header: z.infer<typeof m8DurableHeaderV7Shape>,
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
  const expectedMigrationId = computeM8MigrationId(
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
  if (header.origin.startsWith('migrated:') && header.origin !== `migrated:${header.migrationId}`) {
    context.addIssue({
      code: 'custom',
      path: ['origin'],
      message: 'Migrated origin must embed the header migration ID',
    });
  }
  const expectedWorldId = deriveM8WorldId({
    contentHash: header.contentHash,
    seed: header.seed,
    origin: header.origin,
  });
  if (header.worldId !== expectedWorldId) {
    context.addIssue({
      code: 'custom',
      path: ['worldId'],
      message: 'M8 world ID must derive from version, content, seed and origin',
    });
  }
  const hasEncounter = header.currentMonthCombatEncounterCount > 0;
  let budgetTotal = 0;
  for (const budgetClass of M8_EVENT_BUDGET_CLASSES) {
    const count = header.currentMonthBudgetCounts[budgetClass];
    budgetTotal += count;
    const cap = headerMonthlyClassCap(budgetClass, header.currentMonthIndex, hasEncounter);
    if (count > cap) {
      context.addIssue({
        code: 'custom',
        path: ['currentMonthBudgetCounts', budgetClass],
        message: `Current-month ${budgetClass} budget count ${count} exceeds its ${cap} cap`,
      });
    }
  }
  const totalCap = header.currentMonthIndex === 0 ? M8_MONTH_ZERO_ENVELOPE : M8_MONTH_EVENT_CAP;
  if (budgetTotal > totalCap) {
    context.addIssue({
      code: 'custom',
      path: ['currentMonthBudgetCounts'],
      message: `Current-month budget total ${budgetTotal} exceeds the ${totalCap} cap`,
    });
  }
  if ((header.parentBranchId === null) !== (header.forkRevision === null)) {
    context.addIssue({
      code: 'custom',
      path: ['forkRevision'],
      message: 'parentBranchId and forkRevision must both be null or both be set',
    });
  }
  if (header.branchId === 'main' && (header.parentBranchId !== null || header.forkRevision !== null)) {
    context.addIssue({
      code: 'custom',
      path: ['branchId'],
      message: 'The main branch must have null parentBranchId and forkRevision',
    });
  }
  if (header.parentBranchId !== null && header.parentBranchId === header.branchId) {
    context.addIssue({
      code: 'custom',
      path: ['parentBranchId'],
      message: 'A branch cannot be its own parent',
    });
  }
}

const m8DurableHeaderV7BodySchema = m8DurableHeaderV7Shape.superRefine(refineM8HeaderRelations);
const m8DurableHeaderV7Schema = m8DurableHeaderV7Shape
  .extend({ checksum: prefixedSha256Schema })
  .strict()
  .superRefine(refineM8HeaderRelations);

export function validateM8DurableHeaderV7(value: unknown): M8DurableHeaderV7 {
  const parsed = m8DurableHeaderV7Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M8 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const header = parsed.data as unknown as M8DurableHeaderV7;
  if (m8DurableHeaderChecksum(header) !== header.checksum) {
    throw checksumMismatch('M8 durable header checksum does not match its fields');
  }
  return header;
}

export function createM8DurableHeaderV7(body: Omit<M8DurableHeaderV7, 'checksum'>): M8DurableHeaderV7 {
  const parsed = m8DurableHeaderV7BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M8 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const checksum = m8DurableHeaderChecksum(parsed.data as unknown as Omit<M8DurableHeaderV7, 'checksum'>);
  return validateM8DurableHeaderV7({ ...parsed.data, checksum });
}

// ---------------------------------------------------------------------------
// Portable objective history v7
// ---------------------------------------------------------------------------

const m8PortableHistoryV7Shape = z.object({
  formatVersion: z.literal(M8_PORTABLE_HISTORY_FORMAT_VERSION),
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

type M8PortableHistoryV7Structure = Omit<M8PortableHistoryV7, 'events'> & {
  readonly events: unknown[];
};

type HistoryRelationFields = {
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly archiveFloorSequence: number;
  readonly worldUpgradedSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
};

function refineM8HistoryRelations(history: HistoryRelationFields, context: z.RefinementCtx): void {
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

const m8PortableHistoryV7BodySchema = m8PortableHistoryV7Shape
  .omit({ checksum: true })
  .superRefine(refineM8HistoryRelations);
const m8PortableHistoryV7Schema = m8PortableHistoryV7Shape.superRefine(refineM8HistoryRelations);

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

type ParsedM8History = {
  readonly events: M8ArchiveEvent[];
  readonly marker: M8WorldUpgradedEventType;
  readonly prefix: M8ArchiveEvent[];
};

function isCountedEventFormat(event: { readonly eventFormatVersion?: number }): boolean {
  const format = event.eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6 || format === 7 || format === 8;
}

function parseM8HistoryEvents(history: M8PortableHistoryV7Structure): ParsedM8History {
  const expectedCount = history.headSequence - history.archiveFloorSequence + 1;
  if (history.events.length !== expectedCount) {
    throw invalidArchive(
      `M8 history has ${history.events.length} events but the archive range `
      + `${history.archiveFloorSequence}..${history.headSequence} needs ${expectedCount}`,
    );
  }
  if (history.archiveFloorSequence !== history.sourceArchiveFloorSequence) {
    throw invalidArchive('Available M8 history cannot verify the declared source archive floor');
  }
  const parsed: M8ArchiveEvent[] = [];
  const prefix: M8ArchiveEvent[] = [];
  let previousMonth = -1;
  let marker: M8WorldUpgradedEventType | undefined;
  let v7Markers = 0;
  for (let index = 0; index < history.events.length; index += 1) {
    const raw = history.events[index];
    const expectedSequence = history.archiveFloorSequence + index;
    if (!isRecord(raw)) {
      throw invalidArchive(`M8 history event at sequence ${expectedSequence} is not an object`);
    }
    if (raw.sequence !== expectedSequence) {
      throw invalidArchive(
        `M8 history is not contiguous: expected sequence ${expectedSequence} but found ${String(raw.sequence)}`,
      );
    }
    if (raw.id !== formatSequenceId('evt', expectedSequence)) {
      throw invalidArchive(`M8 history event ${String(raw.id)} does not match sequence ${expectedSequence}`);
    }
    if (typeof raw.monthIndex !== 'number' || !Number.isInteger(raw.monthIndex)
      || raw.monthIndex < 0 || raw.monthIndex > MAX_MONTH_INDEX || raw.monthIndex < previousMonth) {
      throw invalidArchive(`M8 history month order is invalid at sequence ${expectedSequence}`);
    }
    previousMonth = raw.monthIndex;

    if (expectedSequence < history.worldUpgradedSequence) {
      if (raw.eventFormatVersion === M8_EVENT_FORMAT_VERSION) {
        throw invalidArchive(`No v8 event may precede the v8 world_upgraded marker (sequence ${expectedSequence})`);
      }
      const result = m7ArchiveEventSchema.safeParse(raw);
      if (!result.success) {
        throw invalidArchive(
          `Frozen M7 prefix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
        );
      }
      if (!hasCanonicalParticipants(result.data)) {
        throw invalidArchive(`M8 prefix event at sequence ${expectedSequence} has non-canonical participants`);
      }
      const event = result.data as unknown as M8ArchiveEvent;
      if ((event as { readonly eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION) {
        throw invalidArchive(`No v8 event may precede the v8 world_upgraded marker (sequence ${expectedSequence})`);
      }
      if (event.type === 'world_upgraded'
        && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 7) {
        v7Markers += 1;
      }
      if (event.type === 'world_upgraded'
        && (event as { readonly eventFormatVersion?: number }).eventFormatVersion !== 7) {
        // v4/v5/v6 upgrade markers stay in the frozen prefix chain.
      }
      prefix.push(event);
      parsed.push(event);
      continue;
    }

    if (expectedSequence === history.worldUpgradedSequence) {
      const result = m8EmittedEventSchema.safeParse(raw);
      if (!result.success) {
        throw invalidArchive(
          `M8 world_upgraded marker at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
        );
      }
      if (result.data.eventFormatVersion !== M8_EVENT_FORMAT_VERSION || result.data.type !== 'world_upgraded') {
        throw invalidArchive(`Sequence ${expectedSequence} must hold the v8 world_upgraded marker`);
      }
      marker = result.data as unknown as M8WorldUpgradedEventType;
      parsed.push(marker as unknown as M8ArchiveEvent);
      continue;
    }

    if (raw.eventFormatVersion !== M8_EVENT_FORMAT_VERSION) {
      throw invalidArchive(`Every event after the M8 marker must be v8; sequence ${expectedSequence} is not`);
    }
    const result = m8EmittedEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidArchive(
        `M8 suffix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    if (result.data.eventFormatVersion !== M8_EVENT_FORMAT_VERSION) {
      throw invalidArchive(`M8 suffix event at sequence ${expectedSequence} is not v8`);
    }
    if (result.data.type === 'world_upgraded') {
      throw invalidArchive(`Only the pinned v8 world_upgraded marker may use world_upgraded at sequence ${expectedSequence}`);
    }
    parsed.push(result.data as unknown as M8ArchiveEvent);
  }
  if (marker === undefined) {
    throw invalidArchive('M8 complete history must contain exactly one v8 world_upgraded marker at the pinned sequence');
  }
  if (v7Markers !== 1) {
    throw invalidArchive('M8 history source prefix must hold exactly one frozen v7 world_upgraded marker');
  }
  if (marker.id !== history.worldUpgradedEventId) {
    throw invalidArchive('M8 marker event ID does not match worldUpgradedEventId');
  }
  const payload = marker.payload;
  if (payload.sourceWorldId !== history.sourceWorldId
    || payload.sourceArchiveFloorSequence !== history.sourceArchiveFloorSequence
    || payload.sourceLegacyEventsUnavailable !== history.sourceLegacyEventsUnavailable
    || payload.sourceHistoryDigest !== history.sourceHistoryDigest
    || payload.migrationId !== history.migrationId) {
    throw invalidArchive('M8 world_upgraded marker source identity does not match portable history metadata');
  }
  if (payload.sourceEngineVersion !== '0.9.0' || payload.sourceSchemaVersion !== 9) {
    throw invalidArchive('M8 marker must name source engine 0.9.0 and schema 9');
  }
  if (payload.targetEngineVersion !== M8_ENGINE_VERSION
    || payload.targetSchemaVersion !== M8_SCHEMA_VERSION) {
    throw invalidArchive('M8 marker target version does not match the M8 contract');
  }
  if (payload.targetContentVersion !== M8_CONTENT_PACK_VERSION) {
    throw invalidArchive('M8 marker target content version does not match shinobi-m8@1.0.0');
  }
  const expectedDigest = computeM8SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    prefix,
  );
  if (expectedDigest !== history.sourceHistoryDigest) {
    throw invalidArchive('M8 sourceHistoryDigest does not match the validated available source range');
  }
  const expectedMigrationId = computeM8MigrationId(
    history.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.sourceHistoryDigest,
    payload.targetContentHash,
  );
  if (expectedMigrationId !== history.migrationId) {
    throw invalidArchive('M8 migrationId does not match the source range and target content hash');
  }
  return { events: parsed, marker, prefix };
}

function requireM8HistoryMonthlyCaps(
  events: readonly M8ArchiveEvent[],
  marker: M8WorldUpgradedEventType,
): void {
  const months = new Map<number, M8ArchiveEvent[]>();
  for (const event of events) {
    const list = months.get(event.monthIndex) ?? [];
    list.push(event);
    months.set(event.monthIndex, list);
  }
  let migrationTotal = 0;
  for (const [monthIndex, monthEvents] of months) {
    let unclassified = 0;
    let sourceMonthCount = 0;
    let markerMonthMigrationCount = 0;
    const counts = new Map<M8BudgetClass, number>();
    for (const event of monthEvents) {
      if (event.sequence < marker.sequence) sourceMonthCount += 1;
      const rawClass = (event as { readonly budgetClass?: unknown }).budgetClass;
      if (rawClass === undefined) {
        unclassified += 1;
        continue;
      }
      if (typeof rawClass !== 'string' || !(M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(rawClass)) {
        throw invalidArchive(`M8 month ${monthIndex} has an unknown budget class ${String(rawClass)}`);
      }
      const budgetClass = rawClass as M8BudgetClass;
      if (budgetClass === 'migration') {
        migrationTotal += 1;
        if (monthIndex === marker.monthIndex && event.sequence >= marker.sequence) {
          markerMonthMigrationCount += 1;
        }
      }
      if (budgetClass === 'initialization' && monthIndex !== 0) {
        throw invalidArchive('M8 initialization events are only valid in month zero');
      }
      if (monthIndex === 0 && !M8_MONTH_ZERO_CLASSES.includes(budgetClass)) {
        throw invalidArchive(`M8 month zero cannot hold ${budgetClass} events`);
      }
      counts.set(budgetClass, (counts.get(budgetClass) ?? 0) + 1);
    }
    if (unclassified > M7_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
      throw invalidArchive(
        `M8 month ${monthIndex} has ${unclassified} unclassified legacy events; the cap is `
        + `${M7_MAX_UNCLASSIFIED_LEGACY_EVENTS}`,
      );
    }
    if (sourceMonthCount > M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
      throw invalidArchive(
        `M8 month ${monthIndex} has ${sourceMonthCount} copied source events; the cap is `
        + `${M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS}`,
      );
    }
    const hasEncounter = (counts.get('combat') ?? 0) > 0;
    for (const budgetClass of M8_EVENT_BUDGET_CLASSES) {
      const count = counts.get(budgetClass) ?? 0;
      const cap = headerMonthlyClassCap(budgetClass, monthIndex, hasEncounter);
      if (count > cap) {
        throw invalidArchive(
          `M8 month ${monthIndex} has ${count} ${budgetClass} events; the class cap is ${cap}`,
        );
      }
    }
    const nominalCap = monthIndex === 0 ? M8_MONTH_ZERO_ENVELOPE : M8_MONTH_EVENT_CAP;
    let effectiveTotal = nominalCap;
    if (monthIndex === marker.monthIndex) {
      effectiveTotal = Math.min(
        M8_MONTH_EVENT_CAP,
        Math.max(nominalCap, sourceMonthCount + markerMonthMigrationCount),
      );
    }
    if (monthEvents.length > effectiveTotal) {
      throw invalidArchive(
        `M8 month ${monthIndex} has ${monthEvents.length} events; the effective cap is ${effectiveTotal}`,
      );
    }
  }
  if (migrationTotal > M8_MAX_MIGRATION_EVENTS) {
    throw invalidArchive(`M8 history has ${migrationTotal} migration events; the cap is ${M8_MAX_MIGRATION_EVENTS}`);
  }
}

type M8CurrentMonthSummary = {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M8BudgetClass, number>;
};

function summarizeM8CurrentMonth(events: readonly M8ArchiveEvent[], monthIndex: number): M8CurrentMonthSummary {
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M8_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M8BudgetClass, number>;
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
    if (typeof budgetClass === 'string' && (M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      budgetCounts[budgetClass as M8BudgetClass] += 1;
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

function requireEqual(label: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw invalidArchive(`M8 ${label} mismatch: ${String(actual)} !== ${String(expected)}`);
  }
}

function requireStringArrayEqual(label: string, actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    throw invalidArchive(`M8 ${label} mismatch`);
  }
}

function requireM8HeaderHistoryMatch(
  header: M8DurableHeaderV7,
  history: M8PortableHistoryV7,
  events: readonly M8ArchiveEvent[],
  marker: M8WorldUpgradedEventType,
): void {
  requireEqual('header world ID', header.worldId, history.worldId);
  requireEqual('header source world ID', header.sourceWorldId, history.sourceWorldId);
  requireEqual('header source archive floor', header.sourceArchiveFloorSequence, history.sourceArchiveFloorSequence);
  requireEqual('header source unavailable count', header.sourceLegacyEventsUnavailable, history.sourceLegacyEventsUnavailable);
  requireEqual('header source history digest', header.sourceHistoryDigest, history.sourceHistoryDigest);
  requireEqual('header migration ID', header.migrationId, history.migrationId);
  requireEqual('header marker event ID', header.worldUpgradedEventId, history.worldUpgradedEventId);
  requireEqual('header marker sequence', header.worldUpgradedSequence, history.worldUpgradedSequence);
  requireEqual('header archive floor', header.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('header head sequence', header.headSequence, history.headSequence);
  requireEqual('header unavailable event count', header.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('header contract fact boundary', header.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('header marker target content hash', header.contentHash, marker.payload.targetContentHash);
  requireEqual('header marker target origin', header.origin, marker.payload.targetOrigin);
  requireEqual('header marker target content version', header.contentVersion, marker.payload.targetContentVersion);

  const lastEvent = events[events.length - 1];
  if (!lastEvent || lastEvent.monthIndex !== header.currentMonthIndex) {
    throw invalidArchive('M8 history head event must belong to the current month');
  }
  const summary = summarizeM8CurrentMonth(events, header.currentMonthIndex);
  if (summary.eventCount > M8_MONTH_EVENT_CAP) {
    throw invalidArchive(`M8 current month has ${summary.eventCount} events; the cap is ${M8_MONTH_EVENT_CAP}`);
  }
  requireEqual('header current-month event count', header.currentMonthEventCount, summary.eventCount);
  requireEqual('header current-month birth count', header.currentMonthBirthCount, summary.birthCount);
  requireStringArrayEqual(
    'header current-month command execution IDs',
    header.currentMonthCommandExecutionIds,
    summary.commandExecutionIds,
  );
  requireEqual(
    'header current-month combat encounter count',
    header.currentMonthCombatEncounterCount,
    summary.combatEncounterCount,
  );
  for (const budgetClass of M8_EVENT_BUDGET_CLASSES) {
    requireEqual(
      `header current-month ${budgetClass} budget count`,
      header.currentMonthBudgetCounts[budgetClass],
      summary.budgetCounts[budgetClass],
    );
  }
}

export function validateM8PortableHistoryV7(
  value: unknown,
  options: { readonly header?: M8DurableHeaderV7 } = {},
): M8PortableHistoryV7 {
  const parsed = m8PortableHistoryV7Schema.safeParse(value);
  if (!parsed.success) throw invalidArchive(`M8 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as M8PortableHistoryV7Structure;
  if (m8PortableHistoryChecksum(structure) !== structure.checksum) {
    throw invalidArchive('M8 portable history checksum does not match its fields');
  }
  const { events, marker } = parseM8HistoryEvents(structure);
  const causalProblems = validateArchiveCausalRefs(
    [],
    events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    throw invalidArchive(`M8 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  requireM8HistoryMonthlyCaps(events, marker);
  const history: M8PortableHistoryV7 = { ...structure, events };
  if (options.header) requireM8HeaderHistoryMatch(options.header, history, events, marker);
  return history;
}

export function createM8PortableHistoryV7(body: Omit<M8PortableHistoryV7, 'checksum'>): M8PortableHistoryV7 {
  const parsed = m8PortableHistoryV7BodySchema.safeParse(body);
  if (!parsed.success) throw invalidArchive(`M8 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as Omit<M8PortableHistoryV7Structure, 'checksum'>;
  const checksum = m8PortableHistoryChecksum(structure);
  return validateM8PortableHistoryV7({ ...structure, checksum });
}

// ---------------------------------------------------------------------------
// M8 archive state validation (C1 schema + history cross-checks)
// ---------------------------------------------------------------------------

const M8_WORLD_STATE_SCHEMA = createM8WorldStateSchema();

export function validateM8ArchiveState(
  stateValue: unknown,
  history: M8PortableHistoryV7,
): M8WorldState {
  const parsed = M8_WORLD_STATE_SCHEMA.safeParse(stateValue);
  if (!parsed.success) {
    throw invalidArchive(`M8 state is invalid: ${schemaDetail(parsed.error)}`);
  }
  const state = parsed.data as unknown as M8WorldState;
  requireEqual('state world ID', state.worldId, history.worldId);
  requireEqual('state schema version', state.schemaVersion, M8_SCHEMA_VERSION);
  requireEqual('state engine version', state.engineVersion, M8_ENGINE_VERSION);
  requireEqual('state archive floor', state.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('state head sequence', state.eventSequence, history.headSequence);
  requireEqual('state unavailable count', state.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('state contract fact boundary', state.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('state marker sequence', state.worldUpgradedSequence, history.worldUpgradedSequence);

  const marker = history.events.find((event) =>
    event.type === 'world_upgraded'
    && event.sequence === history.worldUpgradedSequence
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION,
  ) as M8WorldUpgradedEventType | undefined;
  if (!marker) throw invalidArchive('M8 validated history is missing its v8 marker');
  requireEqual('state origin', state.origin, marker.payload.targetOrigin);
  requireEqual('state content hash', state.content.hash, marker.payload.targetContentHash);

  if (state.events.length > history.events.length || state.events.length > M8_MONTH_EVENT_CAP) {
    throw invalidArchive('M8 rolling state event window is longer than the complete history');
  }
  const retainedSuffix = history.events.slice(history.events.length - state.events.length);
  if (hashCanonical(retainedSuffix) !== hashCanonical(state.events)) {
    throw invalidArchive('M8 rolling state event window does not match the history suffix');
  }

  const summary = summarizeM8CurrentMonth(history.events, state.clock.monthIndex);
  if (summary.eventCount > M8_MONTH_EVENT_CAP) {
    throw invalidArchive(`M8 current month has ${summary.eventCount} events; the cap is ${M8_MONTH_EVENT_CAP}`);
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

  const causalProblems = validateArchiveCausalRefs(
    [],
    history.events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    throw invalidArchive(`M8 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state as unknown as Parameters<typeof validateObjectiveProjectionRefs>[0],
    history.events as unknown as AnyWorldEvent[],
    state.origin === 'new' ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    throw invalidArchive(`M8 state event references are invalid: ${projectionProblems.join('; ')}`);
  }
  return state;
}

// ---------------------------------------------------------------------------
// Archive construction
// ---------------------------------------------------------------------------

const m8BranchSchema = z.object({
  branchId: z.string().min(1).max(128),
  label: z.string().min(1).max(M8_MAX_BRANCH_LABEL_LENGTH),
  parentBranchId: z.string().min(1).max(128).nullable(),
  forkRevision: SAFE_NON_NEGATIVE.nullable(),
}).strict().superRefine((branch, context) => {
  if ((branch.parentBranchId === null) !== (branch.forkRevision === null)) {
    context.addIssue({
      code: 'custom',
      path: ['forkRevision'],
      message: 'parentBranchId and forkRevision must both be null or both be set',
    });
  }
  if (branch.branchId === 'main' && (branch.parentBranchId !== null || branch.forkRevision !== null)) {
    context.addIssue({
      code: 'custom',
      path: ['branchId'],
      message: 'The main branch must have null parentBranchId and forkRevision',
    });
  }
  if (branch.parentBranchId !== null && branch.parentBranchId === branch.branchId) {
    context.addIssue({
      code: 'custom',
      path: ['parentBranchId'],
      message: 'A branch cannot be its own parent',
    });
  }
});

function validateM8Branch(value: unknown): M8PortableArchiveBranch {
  const parsed = m8BranchSchema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M8 portable archive branch is invalid: ${schemaDetail(parsed.error)}`);
  return parsed.data;
}

/**
 * Builds and validates the v2 portable envelope (design §8.1). The archive
 * object is authoritative for state/history identity; compression is stamped
 * by `encodeM8PortableArchive` according to the encoding actually used.
 */
export function createM8PortableArchive(parts: M8PortableArchiveParts): M8PortableArchive {
  if (!Number.isInteger(parts.exportedAtEpochMs) || parts.exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(parts.exportedAtEpochMs)}`);
  }
  const compression = parts.compression ?? 'none';
  if (compression !== 'gzip' && compression !== 'none') {
    throw invalidFormat(`Invalid M8 portable compression: ${String(compression)}`);
  }
  const branch = validateM8Branch(parts.branch);
  const history = validateM8PortableHistoryV7(parts.objectiveHistory);
  const state = validateM8ArchiveState(parts.state, history);
  return {
    format: SAVE_FORMAT,
    formatVersion: M8_PORTABLE_OUTER_FORMAT_VERSION,
    compression,
    hashAlgorithm: HASH_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    contentManifestHash: state.content.hash,
    checksum: hashCanonical(state),
    exportedAtEpochMs: parts.exportedAtEpochMs,
    branch: { ...branch },
    state: structuredClone(state),
    objectiveHistory: structuredClone(history),
  };
}

/** Returns the validated state/history/events triple of an M8 archive. */
export function m8PortableArchiveContents(archive: M8PortableArchive): M8PortableArchiveContents {
  return {
    state: archive.state,
    history: archive.objectiveHistory,
    objectiveEvents: archive.objectiveHistory.events,
  };
}

// ---------------------------------------------------------------------------
// v2 envelope parsing (design §8.1-§8.3)
// ---------------------------------------------------------------------------

const m8PortableOuterSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(M8_PORTABLE_OUTER_FORMAT_VERSION),
  compression: z.enum(['gzip', 'none']),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.string().min(1),
  contentManifestHash: prefixedSha256Schema,
  checksum: prefixedSha256Schema,
  exportedAtEpochMs: z.number().int().min(0),
  branch: m8BranchSchema,
  state: z.unknown(),
  objectiveHistory: z.unknown(),
}).strict();

function isLegacyM7Envelope(raw: Record<string, unknown>): boolean {
  return raw.format === SAVE_FORMAT && (raw.formatVersion === 1 || raw.engineVersion === '0.9.0');
}

/**
 * Parses and strictly validates an M8 (or legacy M7) portable JSON document.
 * Legacy M7 documents are not migrated here: they return `{ kind: 'legacy-m7',
 * text }` so the C5b import route can run the frozen M7 reader and migration.
 */
export function parseM8PortableArchive(
  text: string,
  options: M8ArchiveValidationOptions = {},
): M8PortableParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new M8ArchiveError('IMPORT_INVALID_JSON', 'M8 portable archive is not valid JSON');
  }
  if (!isRecord(raw)) {
    throw invalidFormat('M8 portable archive must be a JSON object');
  }
  if (raw.format !== SAVE_FORMAT) {
    throw invalidFormat('M8 portable archive has an unrecognized format');
  }
  if (isLegacyM7Envelope(raw) && options.compression !== 'gzip') {
    return { kind: 'legacy-m7', text };
  }
  if (typeof raw.formatVersion === 'number' && Number.isInteger(raw.formatVersion)
    && raw.formatVersion > M8_PORTABLE_OUTER_FORMAT_VERSION) {
    throw unsupportedVersion(
      `Portable format version ${raw.formatVersion} is newer than the supported ${M8_PORTABLE_OUTER_FORMAT_VERSION}`,
    );
  }
  const envelopeResult = m8PortableOuterSchema.safeParse(raw);
  if (!envelopeResult.success) {
    throw invalidFormat(`M8 portable archive envelope is invalid: ${schemaDetail(envelopeResult.error)}`);
  }
  const envelope = envelopeResult.data;
  if (options.compression !== undefined && envelope.compression !== options.compression) {
    throw invalidFormat(
      `M8 portable archive declares compression ${envelope.compression} but was decoded as ${options.compression}`,
    );
  }
  if (envelope.engineVersion !== M8_ENGINE_VERSION) {
    throw incompatible(
      `M8 portable archive requires engine ${M8_ENGINE_VERSION}; the envelope declares ${envelope.engineVersion}`,
    );
  }
  const stateRaw = envelope.state;
  if (!isRecord(stateRaw)) {
    throw invalidFormat('M8 portable archive state must be an object');
  }
  if (typeof stateRaw.schemaVersion !== 'number' || !Number.isInteger(stateRaw.schemaVersion)) {
    throw invalidFormat('M8 portable archive state is missing an integer schemaVersion');
  }
  if (stateRaw.schemaVersion !== M8_SCHEMA_VERSION) {
    throw unsupportedVersion(stateRaw.schemaVersion > M8_SCHEMA_VERSION
      ? `M8 portable archive state schema ${stateRaw.schemaVersion} is newer than schema ${M8_SCHEMA_VERSION}`
      : `M8 portable archive state schema ${stateRaw.schemaVersion} requires the frozen migration chain; `
        + `this reader accepts schema ${M8_SCHEMA_VERSION} only`);
  }
  const stateContent = stateRaw.content;
  if (!isRecord(stateContent) || typeof stateContent.hash !== 'string') {
    throw invalidArchive('M8 portable archive state content manifest is invalid');
  }
  if (envelope.contentManifestHash !== stateContent.hash) {
    throw incompatible('M8 portable archive content manifest hash does not match its state');
  }
  if (hashCanonical(stateRaw) !== envelope.checksum) {
    throw checksumMismatch('M8 portable archive checksum does not match its state');
  }
  if (!isRecord(envelope.objectiveHistory)) {
    throw invalidArchive('M8 portable archive is missing its objective history');
  }
  const history = validateM8PortableHistoryV7(envelope.objectiveHistory);
  const state = validateM8ArchiveState(stateRaw, history);
  const archive: M8PortableArchive = {
    format: SAVE_FORMAT,
    formatVersion: envelope.formatVersion,
    compression: envelope.compression,
    hashAlgorithm: envelope.hashAlgorithm,
    engineVersion: M8_ENGINE_VERSION,
    contentManifestHash: envelope.contentManifestHash,
    checksum: envelope.checksum,
    exportedAtEpochMs: envelope.exportedAtEpochMs,
    branch: { ...envelope.branch },
    state,
    objectiveHistory: history,
  };
  return { kind: 'm8', archive };
}

// ---------------------------------------------------------------------------
// Streaming size guards, gzip codec and encode/decode (design §8.1-§8.2, I-26)
// ---------------------------------------------------------------------------

/**
 * Monotonic byte accumulator shared by the streaming gzip codec and codec
 * limit tests. `add` rejects before committing a chunk that would exceed the
 * cap, so callers can abort without retaining partial output.
 */
export function createM8ByteGuard(
  maxBytes: number,
  code: 'EXPORT_TOO_LARGE' | 'IMPORT_TOO_LARGE',
  label: string,
): M8ByteGuard {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError(`Invalid M8 portable byte limit: ${String(maxBytes)}`);
  }
  let totalBytes = 0;
  return {
    maxBytes,
    get totalBytes() { return totalBytes; },
    add(chunkByteLength: number): void {
      if (!Number.isSafeInteger(chunkByteLength) || chunkByteLength < 0) {
        throw new RangeError(`Invalid M8 portable chunk length: ${String(chunkByteLength)}`);
      }
      const next = totalBytes + chunkByteLength;
      if (next > maxBytes) {
        throw new M8ArchiveError(code, `${label} exceeds the ${maxBytes} byte limit`);
      }
      totalBytes = next;
    },
  };
}

function resolveLimits(options: M8ArchiveCodecOptions): { maxFileBytes: number; maxDocumentBytes: number } {
  const maxFileBytes = options.maxFileBytes ?? M8_MAX_PORTABLE_FILE_BYTES;
  const maxDocumentBytes = options.maxDocumentBytes ?? M8_MAX_PORTABLE_DOCUMENT_BYTES;
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 0) {
    throw new RangeError(`Invalid M8 portable file limit: ${String(maxFileBytes)}`);
  }
  if (!Number.isSafeInteger(maxDocumentBytes) || maxDocumentBytes < 0) {
    throw new RangeError(`Invalid M8 portable document limit: ${String(maxDocumentBytes)}`);
  }
  return { maxFileBytes, maxDocumentBytes };
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readGuardedStream(
  stream: ReadableStream<Uint8Array>,
  guard: M8ByteGuard,
  onCorrupt: () => Error,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      guard.add(value.byteLength);
      chunks.push(value);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // The stream already errored; nothing left to cancel.
    }
    if (error instanceof M8ArchiveError) throw error;
    throw onCorrupt();
  }
  return concatChunks(chunks, guard.totalBytes);
}

function gzipChunks(sourceBytes: Uint8Array): ReadableStream<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(sourceBytes);
      controller.close();
    },
  });
  const transform = new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  return source.pipeThrough(transform);
}

function gunzipChunks(gzipBytes: Uint8Array): ReadableStream<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(gzipBytes);
      controller.close();
    },
  });
  const transform = new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  return source.pipeThrough(transform);
}

/**
 * Encodes an M8 portable archive as UTF-8 JSON document bytes. When the
 * runtime provides `CompressionStream` the document is stamped
 * `compression: 'gzip'` and streamed through gzip, otherwise it stays plain
 * UTF-8 with `compression: 'none'`. Document and file caps are enforced before
 * any bytes are returned (no partial output).
 */
export async function encodeM8PortableArchive(
  archive: M8PortableArchive,
  options: M8ArchiveCodecOptions = {},
): Promise<Uint8Array> {
  const { maxFileBytes, maxDocumentBytes } = resolveLimits(options);
  const compress = typeof CompressionStream === 'function';
  const compression: M8PortableCompression = compress ? 'gzip' : 'none';
  const document: M8PortableArchive = { ...archive, compression };
  const documentBytes = new TextEncoder().encode(JSON.stringify(document));
  if (documentBytes.byteLength > maxDocumentBytes) {
    throw new M8ArchiveError(
      'EXPORT_TOO_LARGE',
      `M8 portable document is ${documentBytes.byteLength} bytes; the document limit is ${maxDocumentBytes}`,
    );
  }
  if (!compress) {
    if (documentBytes.byteLength > maxFileBytes) {
      throw new M8ArchiveError(
        'EXPORT_TOO_LARGE',
        `Plain M8 portable archive is ${documentBytes.byteLength} bytes; the file limit is ${maxFileBytes}`,
      );
    }
    return documentBytes;
  }
  const guard = createM8ByteGuard(maxFileBytes, 'EXPORT_TOO_LARGE', 'Compressed M8 portable archive file');
  return readGuardedStream(
    gzipChunks(documentBytes),
    guard,
    () => new Error('M8 portable archive gzip compression failed'),
  );
}

type DocumentCompressionInspection =
  | { readonly parsed: true; readonly declared: unknown }
  | { readonly parsed: false };

function inspectDocumentCompression(text: string): DocumentCompressionInspection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { parsed: false };
  }
  if (!isRecord(parsed)) return { parsed: false };
  return { parsed: true, declared: parsed.compression };
}

/**
 * Decodes an M8 portable file to its UTF-8 JSON document text and reports
 * whether the file was gzip. File bytes above the cap reject before decoding;
 * gzip output is read chunk-by-chunk and aborted as soon as the decompressed
 * document exceeds its cap (decompression-bomb guard). A document whose
 * declared `compression` disagrees with the actual file encoding (including a
 * gzip-wrapped non-M8 document) rejects with IMPORT_INVALID_FORMAT.
 */
export async function decodeM8PortableArchive(
  bytes: Uint8Array,
  options: M8ArchiveCodecOptions = {},
): Promise<M8DecodedPortableArchive> {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('M8 portable archive input must be a Uint8Array');
  }
  const { maxFileBytes, maxDocumentBytes } = resolveLimits(options);
  if (bytes.byteLength > maxFileBytes) {
    throw new M8ArchiveError(
      'IMPORT_TOO_LARGE',
      `M8 portable file is ${bytes.byteLength} bytes; the file limit is ${maxFileBytes}`,
    );
  }
  const isGzip = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const decoder = new TextDecoder('utf-8');
  if (isGzip) {
    if (typeof DecompressionStream !== 'function') {
      throw invalidArchive('M8 portable archive gzip decompression is unavailable in this runtime');
    }
    const guard = createM8ByteGuard(maxDocumentBytes, 'IMPORT_TOO_LARGE', 'Decompressed M8 portable document');
    let decompressed: Uint8Array;
    try {
      decompressed = await readGuardedStream(
        gunzipChunks(bytes),
        guard,
        () => invalidArchive('M8 portable archive gzip stream is truncated or corrupt'),
      );
    } catch (error) {
      if (error instanceof M8ArchiveError) throw error;
      throw invalidArchive('M8 portable archive gzip stream is truncated or corrupt');
    }
    const text = decoder.decode(decompressed);
    const inspection = inspectDocumentCompression(text);
    if (inspection.parsed && inspection.declared !== 'gzip') {
      throw invalidFormat(
        'Gzip-wrapped M8 portable document must declare compression gzip'
        + (inspection.declared === undefined ? '' : `, not ${String(inspection.declared)}`),
      );
    }
    return { text, compression: 'gzip' };
  }
  const guard = createM8ByteGuard(maxDocumentBytes, 'IMPORT_TOO_LARGE', 'M8 portable document');
  guard.add(bytes.byteLength);
  const text = decoder.decode(bytes);
  const inspection = inspectDocumentCompression(text);
  if (inspection.parsed && inspection.declared === 'gzip') {
    throw invalidFormat('Plain M8 portable document declares compression gzip');
  }
  return { text, compression: 'none' };
}

// ---------------------------------------------------------------------------
// File name helper (design §8.1)
// ---------------------------------------------------------------------------

const M8_PORTABLE_FILE_SUFFIX = '.shinobi.gz';
const M8_PORTABLE_FILE_NAME_MAX_LENGTH = 120;
const M8_PORTABLE_FILE_NAME_ILLEGAL = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|']);

function sanitizeFileNameLabel(label: string): string {
  let result = '';
  for (const char of label) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 0x20 || code === 0x7f || M8_PORTABLE_FILE_NAME_ILLEGAL.has(char) ? '-' : char;
  }
  return result;
}

/**
 * Suggests the portable file name `<branchLabel>-m<monthIndex>-r<revision>.shinobi.gz`
 * with illegal filename characters replaced by `-` and a 120 character cap.
 */
export function m8PortableFileName(branchLabel: string, monthIndex: number, revision: number): string {
  if (!Number.isSafeInteger(monthIndex) || monthIndex < 0) {
    throw new RangeError(`Invalid M8 branch month index: ${String(monthIndex)}`);
  }
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new RangeError(`Invalid M8 branch revision: ${String(revision)}`);
  }
  const sanitized = sanitizeFileNameLabel(branchLabel).trim();
  const label = sanitized.length === 0 ? 'branch' : sanitized;
  const suffix = `-m${monthIndex}-r${revision}${M8_PORTABLE_FILE_SUFFIX}`;
  const maxLabelLength = Math.max(1, M8_PORTABLE_FILE_NAME_MAX_LENGTH - suffix.length);
  let clipped = '';
  for (const char of label) {
    if (clipped.length + char.length > maxLabelLength) break;
    clipped += char;
  }
  return `${clipped}${suffix}`;
}
