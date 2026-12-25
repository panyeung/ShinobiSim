import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical, sha256Hex } from '../simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import { M9_MONTHLY_CLASS_CAPS } from '../simulation/core/m9Budget';
import { M9_STANDARD_SCENARIO_ID } from '../simulation/core/m9Content';
import {
  createM9WorldStateSchema,
  deriveM9WorldId,
  type M9WorldState,
} from '../simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_DURABLE_FORMAT_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_BUDGET_CLASSES,
  M9_EVENT_FORMAT_VERSION,
  M9_MAX_BRANCH_LABEL_LENGTH,
  M9_MAX_MIGRATION_EVENTS,
  M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M9_MAX_PORTABLE_DOCUMENT_BYTES,
  M9_MAX_PORTABLE_FILE_BYTES,
  M9_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M9_MONTH_EVENT_CAP,
  M9_MONTH_ZERO_ENVELOPE,
  M9_PORTABLE_HISTORY_FORMAT_VERSION,
  M9_PORTABLE_OUTER_FORMAT_VERSION,
  M9_PUBLIC_COMMAND_CAP,
  M9_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M9_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M9_SCHEMA_VERSION,
  m9EmittedEventSchema,
  m9OriginSchema,
  type M9ArchiveEvent,
  type M9BudgetClass,
  type M9Origin,
  type M9WorldUpgradedEvent as M9WorldUpgradedEventType,
} from '../simulation/core/m9Types';
import {
  M8_ENGINE_VERSION,
  M8_SCHEMA_VERSION,
  m8ArchiveEventSchema,
} from '../simulation/core/m8Types';
import { M7_MAX_UNCLASSIFIED_LEGACY_EVENTS } from '../simulation/core/m7Types';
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
// M9 portable archive contract (design §2.1, §4.1, §8.4, I-30, I-35)
//
// Outer envelope v2 codec is duplicated from the frozen M8 module on purpose:
// M8 files stay byte-for-byte frozen (design §2.5), so the M9 reader/writer
// carries its own copy stamped with `M9PortableOuterFormat` and the M9 format
// versions (durable header 8, portable history 8).
// ---------------------------------------------------------------------------

export type M9PortableCompression = 'gzip' | 'none';

export type M9ArchiveErrorCode =
  | 'EXPORT_TOO_LARGE'
  | 'IMPORT_TOO_LARGE'
  | 'IMPORT_INVALID_JSON'
  | 'IMPORT_INVALID_FORMAT'
  | 'IMPORT_INVALID_ARCHIVE'
  | 'IMPORT_INCOMPATIBLE'
  | 'IMPORT_UNSUPPORTED_VERSION'
  | 'IMPORT_CHECKSUM_MISMATCH';

/** Explicit M9 portable archive failure; failed imports never write storage. */
export class M9ArchiveError extends Error {
  constructor(
    readonly code: M9ArchiveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'M9ArchiveError';
  }
}

export type M9WorldUpgradedEvent = M9WorldUpgradedEventType;

/** Outer envelope v2 identity (frozen format `shinobi-chronicles-save`, version 2). */
export const M9PortableOuterFormat = Object.freeze({
  format: SAVE_FORMAT,
  formatVersion: M9_PORTABLE_OUTER_FORMAT_VERSION,
} as const);

export interface M9DurableHeaderV8 {
  readonly worldId: string;
  readonly formatVersion: typeof M9_DURABLE_FORMAT_VERSION;
  readonly engineVersion: typeof M9_ENGINE_VERSION;
  readonly schemaVersion: typeof M9_SCHEMA_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly seed: string;
  readonly revision: number;
  readonly origin: M9Origin;
  readonly contentVersion: typeof M9_CONTENT_PACK_VERSION;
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
  readonly currentMonthBudgetCounts: Record<M9BudgetClass, number>;
  readonly branchId: string;
  readonly parentBranchId: string | null;
  readonly forkRevision: number | null;
  /** Scenario definition id (`shinobi-m9:scenario-standard` or `<packId>:<defName>`). */
  readonly scenarioId: string | null;
  /** Sorted unique pinned mod closure; empty for standard / migrated worlds. */
  readonly modClosure: string[];
  readonly checksum: string;
}

export interface M9PortableHistoryV8 {
  readonly formatVersion: typeof M9_PORTABLE_HISTORY_FORMAT_VERSION;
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
  readonly events: M9ArchiveEvent[];
  readonly checksum: string;
}

export type M9PortableHistoryChecksumBody = Omit<M9PortableHistoryV8, 'events' | 'checksum'> & {
  readonly events: readonly unknown[];
};

export interface M9PortableArchiveBranch {
  readonly branchId: string;
  readonly label: string;
  readonly parentBranchId: string | null;
  readonly forkRevision: number | null;
}

export interface M9PortableArchive {
  readonly format: typeof SAVE_FORMAT;
  readonly formatVersion: typeof M9_PORTABLE_OUTER_FORMAT_VERSION;
  readonly compression: M9PortableCompression;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M9_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly branch: M9PortableArchiveBranch;
  readonly state: M9WorldState;
  readonly objectiveHistory: M9PortableHistoryV8;
}

export interface M9PortableArchiveContents {
  readonly state: M9WorldState;
  readonly history: M9PortableHistoryV8;
  readonly objectiveEvents: M9ArchiveEvent[];
}

export interface M9PortableArchiveParts {
  readonly state: M9WorldState;
  readonly objectiveHistory: M9PortableHistoryV8;
  readonly branch: M9PortableArchiveBranch;
  readonly exportedAtEpochMs: number;
  readonly compression?: M9PortableCompression;
}

export interface M9ArchiveCodecOptions {
  /** Test/limited-runtime override for M9_MAX_PORTABLE_FILE_BYTES. */
  readonly maxFileBytes?: number;
  /** Test/limited-runtime override for M9_MAX_PORTABLE_DOCUMENT_BYTES. */
  readonly maxDocumentBytes?: number;
}

export interface M9ArchiveValidationOptions {
  /** Encoding observed by decodeM9PortableArchive; a mismatch is IMPORT_INVALID_FORMAT. */
  readonly compression?: M9PortableCompression;
}

export interface M9DecodedPortableArchive {
  readonly text: string;
  readonly compression: M9PortableCompression;
}

export interface M9ByteGuard {
  readonly maxBytes: number;
  readonly totalBytes: number;
  /** Adds a chunk size; throws the constructed error before exceeding the cap. */
  add(chunkByteLength: number): void;
}

// ---------------------------------------------------------------------------
// Shared hash helpers (M8 formulas, design §2.2, I-35)
// ---------------------------------------------------------------------------

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const SAFE_POSITIVE = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const sha256HexSchema = z.string().regex(SHA256_HEX);
const prefixedSha256Schema = z.string().regex(PREFIXED_SHA256);
const MOD_ID = /^[a-z][a-z0-9-]{1,39}$/u;

const M9_MONTH_ZERO_CLASSES: readonly M9BudgetClass[] = [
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

/** Lowercase SHA-256 over the validated available source range only (M8 formula). */
export function computeM9SourceHistoryDigest(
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

/** Lowercase SHA-256 over the source range and pinned target content identity (M8 formula). */
export function computeM9MigrationId(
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

export function m9DurableHeaderChecksum(body: Omit<M9DurableHeaderV8, 'checksum'>): string {
  return hashWithoutChecksum(body);
}

export function m9PortableHistoryChecksum(body: M9PortableHistoryChecksumBody): string {
  return hashWithoutChecksum(body);
}

function invalidArchive(message: string): M9ArchiveError {
  return new M9ArchiveError('IMPORT_INVALID_ARCHIVE', message);
}

function invalidFormat(message: string): M9ArchiveError {
  return new M9ArchiveError('IMPORT_INVALID_FORMAT', message);
}

function incompatible(message: string): M9ArchiveError {
  return new M9ArchiveError('IMPORT_INCOMPATIBLE', message);
}

function unsupportedVersion(message: string): M9ArchiveError {
  return new M9ArchiveError('IMPORT_UNSUPPORTED_VERSION', message);
}

function checksumMismatch(message: string): M9ArchiveError {
  return new M9ArchiveError('IMPORT_CHECKSUM_MISMATCH', message);
}

// ---------------------------------------------------------------------------
// Durable header v8 (M8 header v7 plus scenarioId + modClosure)
// ---------------------------------------------------------------------------

const m9BudgetCountsSchema = z.object({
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
  rule_monthly: SAFE_NON_NEGATIVE,
}).strict();

function headerMonthlyClassCap(budgetClass: M9BudgetClass, monthIndex: number, hasEncounter: boolean): number {
  if (budgetClass === 'public_command') {
    if (monthIndex === 0) return M9_PUBLIC_COMMAND_MONTH_ZERO_CAP;
    return hasEncounter ? M9_PUBLIC_COMMAND_ENCOUNTER_CAP : M9_PUBLIC_COMMAND_CAP;
  }
  return M9_MONTHLY_CLASS_CAPS[budgetClass];
}

const m9DurableHeaderV8Shape = z.object({
  worldId: worldIdSchema,
  formatVersion: z.literal(M9_DURABLE_FORMAT_VERSION),
  engineVersion: z.literal(M9_ENGINE_VERSION),
  schemaVersion: z.literal(M9_SCHEMA_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  seed: z.string().min(1).max(128),
  revision: SAFE_NON_NEGATIVE,
  origin: m9OriginSchema,
  contentVersion: z.literal(M9_CONTENT_PACK_VERSION),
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
  currentMonthEventCount: z.number().int().min(0).max(M9_MONTH_EVENT_CAP),
  currentMonthBirthCount: z.number().int().min(0).max(MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(M9_MAX_PUBLIC_COMMAND_EXECUTIONS).refine(
    isSortedUnique,
    'Command execution IDs must be unique and sorted by stable ID',
  ),
  currentMonthCombatEncounterCount: z.union([z.literal(0), z.literal(1)]),
  currentMonthBudgetCounts: m9BudgetCountsSchema,
  branchId: z.string().min(1).max(128),
  parentBranchId: z.string().min(1).max(128).nullable(),
  forkRevision: SAFE_NON_NEGATIVE.nullable(),
  scenarioId: z.string().min(1).max(128).nullable(),
  modClosure: z.array(z.string().regex(MOD_ID)).max(8).refine(
    isSortedUnique,
    'modClosure must be unique and sorted by stable ID',
  ),
}).strict();

type M9HeaderShape = z.infer<typeof m9DurableHeaderV8Shape>;

function scenarioParts(origin: string): { readonly packId: string; readonly defName: string } | null {
  const match = /^scenario:([a-z][a-z0-9-]*)\/([a-z][a-z0-9._-]*)$/u.exec(origin);
  return match === null ? null : { packId: match[1]!, defName: match[2]! };
}

function refineM9HeaderRelations(
  header: M9HeaderShape,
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
  const expectedMigrationId = computeM9MigrationId(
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
  const expectedWorldId = deriveM9WorldId({
    contentHash: header.contentHash,
    seed: header.seed,
    origin: header.origin,
  });
  if (header.worldId !== expectedWorldId) {
    context.addIssue({
      code: 'custom',
      path: ['worldId'],
      message: 'M9 world ID must derive from version, content, seed and origin',
    });
  }
  const scenario = scenarioParts(header.origin);
  if (scenario !== null) {
    const expectedScenarioId = `${scenario.packId}:${scenario.defName}`;
    if (header.scenarioId !== expectedScenarioId) {
      context.addIssue({
        code: 'custom',
        path: ['scenarioId'],
        message: `Scenario origin ${header.origin} requires scenarioId ${expectedScenarioId}`,
      });
    }
    if (!header.modClosure.includes(scenario.packId)) {
      context.addIssue({
        code: 'custom',
        path: ['modClosure'],
        message: `Scenario origin ${header.origin} requires its pack ${scenario.packId} in modClosure`,
      });
    }
  } else {
    if (header.scenarioId !== null && header.scenarioId !== M9_STANDARD_SCENARIO_ID) {
      context.addIssue({
        code: 'custom',
        path: ['scenarioId'],
        message: `Standard origin must pin ${M9_STANDARD_SCENARIO_ID}`,
      });
    }
    if (header.modClosure.length !== 0) {
      context.addIssue({
        code: 'custom',
        path: ['modClosure'],
        message: 'Standard and migrated worlds must have an empty modClosure',
      });
    }
  }
  const hasEncounter = header.currentMonthCombatEncounterCount > 0;
  let budgetTotal = 0;
  for (const budgetClass of M9_EVENT_BUDGET_CLASSES) {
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
  const totalCap = header.currentMonthIndex === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP;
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

const m9DurableHeaderV8BodySchema = m9DurableHeaderV8Shape.superRefine(refineM9HeaderRelations);
const m9DurableHeaderV8Schema = m9DurableHeaderV8Shape
  .extend({ checksum: prefixedSha256Schema })
  .strict()
  .superRefine(refineM9HeaderRelations);

export function validateM9DurableHeaderV8(value: unknown): M9DurableHeaderV8 {
  const parsed = m9DurableHeaderV8Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M9 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const header = parsed.data as unknown as M9DurableHeaderV8;
  if (m9DurableHeaderChecksum(header) !== header.checksum) {
    throw checksumMismatch('M9 durable header checksum does not match its fields');
  }
  return header;
}

export function createM9DurableHeaderV8(body: Omit<M9DurableHeaderV8, 'checksum'>): M9DurableHeaderV8 {
  const parsed = m9DurableHeaderV8BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M9 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const checksum = m9DurableHeaderChecksum(parsed.data as unknown as Omit<M9DurableHeaderV8, 'checksum'>);
  return validateM9DurableHeaderV8({ ...parsed.data, checksum });
}

// ---------------------------------------------------------------------------
// Portable objective history v8
// ---------------------------------------------------------------------------

const m9PortableHistoryV8Shape = z.object({
  formatVersion: z.literal(M9_PORTABLE_HISTORY_FORMAT_VERSION),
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

type M9PortableHistoryV8Structure = Omit<M9PortableHistoryV8, 'events'> & {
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

function refineM9HistoryRelations(history: HistoryRelationFields, context: z.RefinementCtx): void {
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

const m9PortableHistoryV8BodySchema = m9PortableHistoryV8Shape
  .omit({ checksum: true })
  .superRefine(refineM9HistoryRelations);
const m9PortableHistoryV8Schema = m9PortableHistoryV8Shape.superRefine(refineM9HistoryRelations);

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

type ParsedM9History = {
  readonly events: M9ArchiveEvent[];
  readonly marker: M9WorldUpgradedEventType;
  readonly prefix: M9ArchiveEvent[];
};

function isCountedEventFormat(event: { readonly eventFormatVersion?: number }): boolean {
  const format = event.eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6
    || format === 7 || format === 8 || format === 9;
}

function parseM9HistoryEvents(history: M9PortableHistoryV8Structure): ParsedM9History {
  const expectedCount = history.headSequence - history.archiveFloorSequence + 1;
  if (history.events.length !== expectedCount) {
    throw invalidArchive(
      `M9 history has ${history.events.length} events but the archive range `
      + `${history.archiveFloorSequence}..${history.headSequence} needs ${expectedCount}`,
    );
  }
  if (history.archiveFloorSequence !== history.sourceArchiveFloorSequence) {
    throw invalidArchive('Available M9 history cannot verify the declared source archive floor');
  }
  const parsed: M9ArchiveEvent[] = [];
  const prefix: M9ArchiveEvent[] = [];
  let previousMonth = -1;
  let marker: M9WorldUpgradedEventType | undefined;
  let v8Markers = 0;
  for (let index = 0; index < history.events.length; index += 1) {
    const raw = history.events[index];
    const expectedSequence = history.archiveFloorSequence + index;
    if (!isRecord(raw)) {
      throw invalidArchive(`M9 history event at sequence ${expectedSequence} is not an object`);
    }
    if (raw.sequence !== expectedSequence) {
      throw invalidArchive(
        `M9 history is not contiguous: expected sequence ${expectedSequence} but found ${String(raw.sequence)}`,
      );
    }
    if (raw.id !== formatSequenceId('evt', expectedSequence)) {
      throw invalidArchive(`M9 history event ${String(raw.id)} does not match sequence ${expectedSequence}`);
    }
    if (typeof raw.monthIndex !== 'number' || !Number.isInteger(raw.monthIndex)
      || raw.monthIndex < 0 || raw.monthIndex > MAX_MONTH_INDEX || raw.monthIndex < previousMonth) {
      throw invalidArchive(`M9 history month order is invalid at sequence ${expectedSequence}`);
    }
    previousMonth = raw.monthIndex;

    if (expectedSequence < history.worldUpgradedSequence) {
      if (raw.eventFormatVersion === M9_EVENT_FORMAT_VERSION) {
        throw invalidArchive(`No v9 event may precede the v9 world_upgraded marker (sequence ${expectedSequence})`);
      }
      const result = m8ArchiveEventSchema.safeParse(raw);
      if (!result.success) {
        throw invalidArchive(
          `Frozen M8 prefix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
        );
      }
      if (!hasCanonicalParticipants(result.data)) {
        throw invalidArchive(`M9 prefix event at sequence ${expectedSequence} has non-canonical participants`);
      }
      const event = result.data as unknown as M9ArchiveEvent;
      if ((event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION) {
        throw invalidArchive(`No v9 event may precede the v9 world_upgraded marker (sequence ${expectedSequence})`);
      }
      if (event.type === 'world_upgraded'
        && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 8) {
        v8Markers += 1;
      }
      prefix.push(event);
      parsed.push(event);
      continue;
    }

    if (expectedSequence === history.worldUpgradedSequence) {
      const result = m9EmittedEventSchema.safeParse(raw);
      if (!result.success) {
        throw invalidArchive(
          `M9 world_upgraded marker at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
        );
      }
      if (result.data.eventFormatVersion !== M9_EVENT_FORMAT_VERSION || result.data.type !== 'world_upgraded') {
        throw invalidArchive(`Sequence ${expectedSequence} must hold the v9 world_upgraded marker`);
      }
      marker = result.data as unknown as M9WorldUpgradedEventType;
      parsed.push(marker as unknown as M9ArchiveEvent);
      continue;
    }

    if (raw.eventFormatVersion !== M9_EVENT_FORMAT_VERSION) {
      throw invalidArchive(`Every event after the M9 marker must be v9; sequence ${expectedSequence} is not`);
    }
    const result = m9EmittedEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidArchive(
        `M9 suffix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    if (result.data.eventFormatVersion !== M9_EVENT_FORMAT_VERSION) {
      throw invalidArchive(`M9 suffix event at sequence ${expectedSequence} is not v9`);
    }
    if (result.data.type === 'world_upgraded') {
      throw invalidArchive(`Only the pinned v9 world_upgraded marker may use world_upgraded at sequence ${expectedSequence}`);
    }
    if (!hasCanonicalParticipants(result.data)) {
      throw invalidArchive(`M9 suffix event at sequence ${expectedSequence} has non-canonical participants`);
    }
    parsed.push(result.data as unknown as M9ArchiveEvent);
  }
  if (marker === undefined) {
    throw invalidArchive('M9 complete history must contain exactly one v9 world_upgraded marker at the pinned sequence');
  }
  if (v8Markers !== 1) {
    throw invalidArchive('M9 history source prefix must hold exactly one frozen v8 world_upgraded marker');
  }
  if (marker.id !== history.worldUpgradedEventId) {
    throw invalidArchive('M9 marker event ID does not match worldUpgradedEventId');
  }
  const payload = marker.payload;
  if (payload.sourceWorldId !== history.sourceWorldId
    || payload.sourceArchiveFloorSequence !== history.sourceArchiveFloorSequence
    || payload.sourceLegacyEventsUnavailable !== history.sourceLegacyEventsUnavailable
    || payload.sourceHistoryDigest !== history.sourceHistoryDigest
    || payload.migrationId !== history.migrationId) {
    throw invalidArchive('M9 world_upgraded marker source identity does not match portable history metadata');
  }
  if (payload.sourceEngineVersion !== M8_ENGINE_VERSION || payload.sourceSchemaVersion !== M8_SCHEMA_VERSION) {
    throw invalidArchive('M9 marker must name source engine 0.10.0 and schema 10');
  }
  if (payload.targetEngineVersion !== M9_ENGINE_VERSION
    || payload.targetSchemaVersion !== M9_SCHEMA_VERSION) {
    throw invalidArchive('M9 marker target version does not match the M9 contract');
  }
  if (payload.targetContentVersion !== M9_CONTENT_PACK_VERSION) {
    throw invalidArchive('M9 marker target content version does not match shinobi-m9@1.0.0');
  }
  if (!m9OriginSchema.safeParse(payload.targetOrigin).success) {
    throw invalidArchive('M9 marker target origin is not a valid M9 origin');
  }
  const expectedDigest = computeM9SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    prefix,
  );
  if (expectedDigest !== history.sourceHistoryDigest) {
    throw invalidArchive('M9 sourceHistoryDigest does not match the validated available source range');
  }
  const expectedMigrationId = computeM9MigrationId(
    history.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.sourceHistoryDigest,
    payload.targetContentHash,
  );
  if (expectedMigrationId !== history.migrationId) {
    throw invalidArchive('M9 migrationId does not match the source range and target content hash');
  }
  return { events: parsed, marker, prefix };
}

function requireM9HistoryMonthlyCaps(
  events: readonly M9ArchiveEvent[],
  marker: M9WorldUpgradedEventType,
): void {
  const months = new Map<number, M9ArchiveEvent[]>();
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
    const counts = new Map<M9BudgetClass, number>();
    for (const event of monthEvents) {
      if (event.sequence < marker.sequence) sourceMonthCount += 1;
      const rawClass = (event as { readonly budgetClass?: unknown }).budgetClass;
      if (rawClass === undefined) {
        unclassified += 1;
        continue;
      }
      if (typeof rawClass !== 'string' || !(M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(rawClass)) {
        throw invalidArchive(`M9 month ${monthIndex} has an unknown budget class ${String(rawClass)}`);
      }
      const budgetClass = rawClass as M9BudgetClass;
      if (budgetClass === 'migration') {
        migrationTotal += 1;
        if (monthIndex === marker.monthIndex && event.sequence >= marker.sequence) {
          markerMonthMigrationCount += 1;
        }
      }
      if (budgetClass === 'initialization' && monthIndex !== 0) {
        throw invalidArchive('M9 initialization events are only valid in month zero');
      }
      if (monthIndex === 0 && !M9_MONTH_ZERO_CLASSES.includes(budgetClass)) {
        throw invalidArchive(`M9 month zero cannot hold ${budgetClass} events`);
      }
      counts.set(budgetClass, (counts.get(budgetClass) ?? 0) + 1);
    }
    if (unclassified > M7_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
      throw invalidArchive(
        `M9 month ${monthIndex} has ${unclassified} unclassified legacy events; the cap is `
        + `${M7_MAX_UNCLASSIFIED_LEGACY_EVENTS}`,
      );
    }
    if (sourceMonthCount > M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
      throw invalidArchive(
        `M9 month ${monthIndex} has ${sourceMonthCount} copied source events; the cap is `
        + `${M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS}`,
      );
    }
    const hasEncounter = (counts.get('combat') ?? 0) > 0;
    for (const budgetClass of M9_EVENT_BUDGET_CLASSES) {
      const count = counts.get(budgetClass) ?? 0;
      const cap = headerMonthlyClassCap(budgetClass, monthIndex, hasEncounter);
      if (count > cap) {
        throw invalidArchive(
          `M9 month ${monthIndex} has ${count} ${budgetClass} events; the class cap is ${cap}`,
        );
      }
    }
    const nominalCap = monthIndex === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP;
    let effectiveTotal = nominalCap;
    if (monthIndex === marker.monthIndex) {
      effectiveTotal = Math.min(
        M9_MONTH_EVENT_CAP,
        Math.max(nominalCap, sourceMonthCount + markerMonthMigrationCount),
      );
    }
    if (monthEvents.length > effectiveTotal) {
      throw invalidArchive(
        `M9 month ${monthIndex} has ${monthEvents.length} events; the effective cap is ${effectiveTotal}`,
      );
    }
  }
  if (migrationTotal > M9_MAX_MIGRATION_EVENTS) {
    throw invalidArchive(`M9 history has ${migrationTotal} migration events; the cap is ${M9_MAX_MIGRATION_EVENTS}`);
  }
}

type M9CurrentMonthSummary = {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M9BudgetClass, number>;
};

function summarizeM9CurrentMonth(events: readonly M9ArchiveEvent[], monthIndex: number): M9CurrentMonthSummary {
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M9_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M9BudgetClass, number>;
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
    if (typeof budgetClass === 'string' && (M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      budgetCounts[budgetClass as M9BudgetClass] += 1;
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
    throw invalidArchive(`M9 ${label} mismatch: ${String(actual)} !== ${String(expected)}`);
  }
}

function requireStringArrayEqual(label: string, actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    throw invalidArchive(`M9 ${label} mismatch`);
  }
}

function requireM9HeaderHistoryMatch(
  header: M9DurableHeaderV8,
  history: M9PortableHistoryV8,
  events: readonly M9ArchiveEvent[],
  marker: M9WorldUpgradedEventType,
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
    throw invalidArchive('M9 history head event must belong to the current month');
  }
  const summary = summarizeM9CurrentMonth(events, header.currentMonthIndex);
  if (summary.eventCount > M9_MONTH_EVENT_CAP) {
    throw invalidArchive(`M9 current month has ${summary.eventCount} events; the cap is ${M9_MONTH_EVENT_CAP}`);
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
  for (const budgetClass of M9_EVENT_BUDGET_CLASSES) {
    requireEqual(
      `header current-month ${budgetClass} budget count`,
      header.currentMonthBudgetCounts[budgetClass],
      summary.budgetCounts[budgetClass],
    );
  }
}

export function validateM9PortableHistoryV8(
  value: unknown,
  options: { readonly header?: M9DurableHeaderV8 } = {},
): M9PortableHistoryV8 {
  const parsed = m9PortableHistoryV8Schema.safeParse(value);
  if (!parsed.success) throw invalidArchive(`M9 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as M9PortableHistoryV8Structure;
  if (m9PortableHistoryChecksum(structure) !== structure.checksum) {
    throw invalidArchive('M9 portable history checksum does not match its fields');
  }
  const { events, marker } = parseM9HistoryEvents(structure);
  const causalProblems = validateArchiveCausalRefs(
    [],
    events as unknown as Parameters<typeof validateArchiveCausalRefs>[1],
  );
  if (causalProblems.length > 0) {
    throw invalidArchive(`M9 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  requireM9HistoryMonthlyCaps(events, marker);
  const history: M9PortableHistoryV8 = { ...structure, events };
  if (options.header) requireM9HeaderHistoryMatch(options.header, history, events, marker);
  return history;
}

export function createM9PortableHistoryV8(body: Omit<M9PortableHistoryV8, 'checksum'>): M9PortableHistoryV8 {
  const parsed = m9PortableHistoryV8BodySchema.safeParse(body);
  if (!parsed.success) throw invalidArchive(`M9 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as Omit<M9PortableHistoryV8Structure, 'checksum'>;
  const checksum = m9PortableHistoryChecksum(structure);
  return validateM9PortableHistoryV8({ ...structure, checksum });
}

// ---------------------------------------------------------------------------
// M9 archive state validation (C1 schema + history cross-checks)
// ---------------------------------------------------------------------------

const M9_WORLD_STATE_SCHEMA = createM9WorldStateSchema();

export function validateM9ArchiveState(
  stateValue: unknown,
  history: M9PortableHistoryV8,
): M9WorldState {
  const parsed = M9_WORLD_STATE_SCHEMA.safeParse(stateValue);
  if (!parsed.success) {
    throw invalidArchive(`M9 state is invalid: ${schemaDetail(parsed.error)}`);
  }
  const state = parsed.data as unknown as M9WorldState;
  requireEqual('state world ID', state.worldId, history.worldId);
  requireEqual('state schema version', state.schemaVersion, M9_SCHEMA_VERSION);
  requireEqual('state engine version', state.engineVersion, M9_ENGINE_VERSION);
  requireEqual('state archive floor', state.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('state head sequence', state.eventSequence, history.headSequence);
  requireEqual('state unavailable count', state.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('state contract fact boundary', state.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('state marker sequence', state.worldUpgradedSequence, history.worldUpgradedSequence);

  const marker = history.events.find((event) =>
    event.type === 'world_upgraded'
    && event.sequence === history.worldUpgradedSequence
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION,
  ) as M9WorldUpgradedEventType | undefined;
  if (!marker) throw invalidArchive('M9 validated history is missing its v9 marker');
  requireEqual('state origin', state.origin, marker.payload.targetOrigin);
  requireEqual('state content hash', state.content.hash, marker.payload.targetContentHash);

  if (state.events.length > history.events.length || state.events.length > M9_MONTH_EVENT_CAP) {
    throw invalidArchive('M9 rolling state event window is longer than the complete history');
  }
  const retainedSuffix = history.events.slice(history.events.length - state.events.length);
  if (hashCanonical(retainedSuffix) !== hashCanonical(state.events)) {
    throw invalidArchive('M9 rolling state event window does not match the history suffix');
  }

  const summary = summarizeM9CurrentMonth(history.events, state.clock.monthIndex);
  if (summary.eventCount > M9_MONTH_EVENT_CAP) {
    throw invalidArchive(`M9 current month has ${summary.eventCount} events; the cap is ${M9_MONTH_EVENT_CAP}`);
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
    throw invalidArchive(`M9 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state as unknown as Parameters<typeof validateObjectiveProjectionRefs>[0],
    history.events as unknown as AnyWorldEvent[],
    state.origin === 'new' ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    throw invalidArchive(`M9 state event references are invalid: ${projectionProblems.join('; ')}`);
  }
  return state;
}

// ---------------------------------------------------------------------------
// Archive construction
// ---------------------------------------------------------------------------

const m9BranchSchema = z.object({
  branchId: z.string().min(1).max(128),
  label: z.string().min(1).max(M9_MAX_BRANCH_LABEL_LENGTH),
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

function validateM9Branch(value: unknown): M9PortableArchiveBranch {
  const parsed = m9BranchSchema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M9 portable archive branch is invalid: ${schemaDetail(parsed.error)}`);
  return parsed.data;
}

/**
 * Builds and validates the v2 portable envelope (design §2.1, §4.1, I-35).
 * The archive object is authoritative for state/history identity; compression
 * is stamped by `encodeM9PortableArchive` according to the encoding used.
 */
export function createM9PortableArchive(parts: M9PortableArchiveParts): M9PortableArchive {
  if (!Number.isInteger(parts.exportedAtEpochMs) || parts.exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(parts.exportedAtEpochMs)}`);
  }
  const compression = parts.compression ?? 'none';
  if (compression !== 'gzip' && compression !== 'none') {
    throw invalidFormat(`Invalid M9 portable compression: ${String(compression)}`);
  }
  const branch = validateM9Branch(parts.branch);
  const history = validateM9PortableHistoryV8(parts.objectiveHistory);
  const state = validateM9ArchiveState(parts.state, history);
  return {
    format: M9PortableOuterFormat.format,
    formatVersion: M9PortableOuterFormat.formatVersion,
    compression,
    hashAlgorithm: HASH_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    contentManifestHash: state.content.hash,
    checksum: hashCanonical(state),
    exportedAtEpochMs: parts.exportedAtEpochMs,
    branch: { ...branch },
    state: structuredClone(state),
    objectiveHistory: structuredClone(history),
  };
}

/** Returns the validated state/history/events triple of an M9 archive. */
export function m9PortableArchiveContents(archive: M9PortableArchive): M9PortableArchiveContents {
  return {
    state: archive.state,
    history: archive.objectiveHistory,
    objectiveEvents: archive.objectiveHistory.events,
  };
}

// ---------------------------------------------------------------------------
// v2 envelope parsing (design §2.1, §8.4, M9-P-03, M9-P-07)
// ---------------------------------------------------------------------------

const m9PortableOuterSchema = z.object({
  format: z.literal(M9PortableOuterFormat.format),
  formatVersion: z.literal(M9PortableOuterFormat.formatVersion),
  compression: z.enum(['gzip', 'none']),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.string().min(1),
  contentManifestHash: prefixedSha256Schema,
  checksum: prefixedSha256Schema,
  exportedAtEpochMs: z.number().int().min(0),
  branch: m9BranchSchema,
  state: z.unknown(),
  objectiveHistory: z.unknown(),
}).strict();

/**
 * Parses and strictly validates an M9 portable JSON document (outer v2).
 * M8 and older documents are rejected: they must go through the frozen
 * migration wrappers (`migrateM8PortableWorldToM9` and the chain wrappers).
 */
export function parseM9PortableArchive(
  text: string,
  options: M9ArchiveValidationOptions = {},
): M9PortableArchive {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new M9ArchiveError('IMPORT_INVALID_JSON', 'M9 portable archive is not valid JSON');
  }
  if (!isRecord(raw)) {
    throw invalidFormat('M9 portable archive must be a JSON object');
  }
  if (raw.format !== M9PortableOuterFormat.format) {
    throw invalidFormat('M9 portable archive has an unrecognized format');
  }
  if (typeof raw.formatVersion === 'number' && Number.isInteger(raw.formatVersion)) {
    if (raw.formatVersion === 1) {
      throw unsupportedVersion('Portable format version 1 requires the frozen migration chain; this reader accepts v2 only');
    }
    if (raw.formatVersion > M9PortableOuterFormat.formatVersion) {
      throw unsupportedVersion(
        `Portable format version ${raw.formatVersion} is newer than the supported ${M9PortableOuterFormat.formatVersion}`,
      );
    }
  }
  const envelopeResult = m9PortableOuterSchema.safeParse(raw);
  if (!envelopeResult.success) {
    throw invalidFormat(`M9 portable archive envelope is invalid: ${schemaDetail(envelopeResult.error)}`);
  }
  const envelope = envelopeResult.data;
  if (options.compression !== undefined && envelope.compression !== options.compression) {
    throw invalidFormat(
      `M9 portable archive declares compression ${envelope.compression} but was decoded as ${options.compression}`,
    );
  }
  if (envelope.engineVersion !== M9_ENGINE_VERSION) {
    throw incompatible(
      `M9 portable archive requires engine ${M9_ENGINE_VERSION}; the envelope declares ${envelope.engineVersion}`,
    );
  }
  const stateRaw = envelope.state;
  if (!isRecord(stateRaw)) {
    throw invalidFormat('M9 portable archive state must be an object');
  }
  if (typeof stateRaw.schemaVersion !== 'number' || !Number.isInteger(stateRaw.schemaVersion)) {
    throw invalidFormat('M9 portable archive state is missing an integer schemaVersion');
  }
  if (stateRaw.schemaVersion !== M9_SCHEMA_VERSION) {
    throw unsupportedVersion(stateRaw.schemaVersion > M9_SCHEMA_VERSION
      ? `M9 portable archive state schema ${stateRaw.schemaVersion} is newer than schema ${M9_SCHEMA_VERSION}`
      : `M9 portable archive state schema ${stateRaw.schemaVersion} requires the frozen migration chain; `
        + `this reader accepts schema ${M9_SCHEMA_VERSION} only`);
  }
  const stateContent = stateRaw.content;
  if (!isRecord(stateContent) || typeof stateContent.hash !== 'string') {
    throw invalidArchive('M9 portable archive state content manifest is invalid');
  }
  if (envelope.contentManifestHash !== stateContent.hash) {
    throw incompatible('M9 portable archive content manifest hash does not match its state');
  }
  if (hashCanonical(stateRaw) !== envelope.checksum) {
    throw checksumMismatch('M9 portable archive checksum does not match its state');
  }
  if (!isRecord(envelope.objectiveHistory)) {
    throw invalidArchive('M9 portable archive is missing its objective history');
  }
  const history = validateM9PortableHistoryV8(envelope.objectiveHistory);
  const state = validateM9ArchiveState(stateRaw, history);
  return {
    format: M9PortableOuterFormat.format,
    formatVersion: M9PortableOuterFormat.formatVersion,
    compression: envelope.compression,
    hashAlgorithm: envelope.hashAlgorithm,
    engineVersion: M9_ENGINE_VERSION,
    contentManifestHash: envelope.contentManifestHash,
    checksum: envelope.checksum,
    exportedAtEpochMs: envelope.exportedAtEpochMs,
    branch: { ...envelope.branch },
    state,
    objectiveHistory: history,
  };
}

// ---------------------------------------------------------------------------
// Streaming size guards, gzip codec and encode/decode (design §2.1, §8.4)
// ---------------------------------------------------------------------------

/**
 * Monotonic byte accumulator shared by the streaming gzip codec and codec
 * limit tests. `add` rejects before committing a chunk that would exceed the
 * cap, so callers can abort without retaining partial output.
 */
export function createM9ByteGuard(
  maxBytes: number,
  code: 'EXPORT_TOO_LARGE' | 'IMPORT_TOO_LARGE',
  label: string,
): M9ByteGuard {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError(`Invalid M9 portable byte limit: ${String(maxBytes)}`);
  }
  let totalBytes = 0;
  return {
    maxBytes,
    get totalBytes() { return totalBytes; },
    add(chunkByteLength: number): void {
      if (!Number.isSafeInteger(chunkByteLength) || chunkByteLength < 0) {
        throw new RangeError(`Invalid M9 portable chunk length: ${String(chunkByteLength)}`);
      }
      const next = totalBytes + chunkByteLength;
      if (next > maxBytes) {
        throw new M9ArchiveError(code, `${label} exceeds the ${maxBytes} byte limit`);
      }
      totalBytes = next;
    },
  };
}

function resolveLimits(options: M9ArchiveCodecOptions): { maxFileBytes: number; maxDocumentBytes: number } {
  const maxFileBytes = options.maxFileBytes ?? M9_MAX_PORTABLE_FILE_BYTES;
  const maxDocumentBytes = options.maxDocumentBytes ?? M9_MAX_PORTABLE_DOCUMENT_BYTES;
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 0) {
    throw new RangeError(`Invalid M9 portable file limit: ${String(maxFileBytes)}`);
  }
  if (!Number.isSafeInteger(maxDocumentBytes) || maxDocumentBytes < 0) {
    throw new RangeError(`Invalid M9 portable document limit: ${String(maxDocumentBytes)}`);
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
  guard: M9ByteGuard,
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
    if (error instanceof M9ArchiveError) throw error;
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
 * Encodes an M9 portable archive as UTF-8 JSON document bytes. When the
 * runtime provides `CompressionStream` the document is stamped
 * `compression: 'gzip'` and streamed through gzip, otherwise it stays plain
 * UTF-8 with `compression: 'none'`. Document and file caps are enforced before
 * any bytes are returned (no partial output).
 */
export async function encodeM9PortableArchive(
  archive: M9PortableArchive,
  options: M9ArchiveCodecOptions = {},
): Promise<Uint8Array> {
  const { maxFileBytes, maxDocumentBytes } = resolveLimits(options);
  const compress = typeof CompressionStream === 'function';
  const compression: M9PortableCompression = compress ? 'gzip' : 'none';
  const document: M9PortableArchive = { ...archive, compression };
  const documentBytes = new TextEncoder().encode(JSON.stringify(document));
  if (documentBytes.byteLength > maxDocumentBytes) {
    throw new M9ArchiveError(
      'EXPORT_TOO_LARGE',
      `M9 portable document is ${documentBytes.byteLength} bytes; the document limit is ${maxDocumentBytes}`,
    );
  }
  if (!compress) {
    if (documentBytes.byteLength > maxFileBytes) {
      throw new M9ArchiveError(
        'EXPORT_TOO_LARGE',
        `Plain M9 portable archive is ${documentBytes.byteLength} bytes; the file limit is ${maxFileBytes}`,
      );
    }
    return documentBytes;
  }
  const guard = createM9ByteGuard(maxFileBytes, 'EXPORT_TOO_LARGE', 'Compressed M9 portable archive file');
  return readGuardedStream(
    gzipChunks(documentBytes),
    guard,
    () => new Error('M9 portable archive gzip compression failed'),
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
 * Decodes an M9 portable file to its UTF-8 JSON document text and reports
 * whether the file was gzip. File bytes above the cap reject before decoding;
 * gzip output is read chunk-by-chunk and aborted as soon as the decompressed
 * document exceeds its cap (decompression-bomb guard). A document whose
 * declared `compression` disagrees with the actual file encoding rejects with
 * IMPORT_INVALID_FORMAT.
 */
export async function decodeM9PortableArchive(
  bytes: Uint8Array,
  options: M9ArchiveCodecOptions = {},
): Promise<M9DecodedPortableArchive> {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('M9 portable archive input must be a Uint8Array');
  }
  const { maxFileBytes, maxDocumentBytes } = resolveLimits(options);
  if (bytes.byteLength > maxFileBytes) {
    throw new M9ArchiveError(
      'IMPORT_TOO_LARGE',
      `M9 portable file is ${bytes.byteLength} bytes; the file limit is ${maxFileBytes}`,
    );
  }
  const isGzip = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const decoder = new TextDecoder('utf-8');
  if (isGzip) {
    if (typeof DecompressionStream !== 'function') {
      throw invalidArchive('M9 portable archive gzip decompression is unavailable in this runtime');
    }
    const guard = createM9ByteGuard(maxDocumentBytes, 'IMPORT_TOO_LARGE', 'Decompressed M9 portable document');
    let decompressed: Uint8Array;
    try {
      decompressed = await readGuardedStream(
        gunzipChunks(bytes),
        guard,
        () => invalidArchive('M9 portable archive gzip stream is truncated or corrupt'),
      );
    } catch (error) {
      if (error instanceof M9ArchiveError) throw error;
      throw invalidArchive('M9 portable archive gzip stream is truncated or corrupt');
    }
    const text = decoder.decode(decompressed);
    const inspection = inspectDocumentCompression(text);
    if (inspection.parsed && inspection.declared !== 'gzip') {
      throw invalidFormat(
        'Gzip-wrapped M9 portable document must declare compression gzip'
        + (inspection.declared === undefined ? '' : `, not ${String(inspection.declared)}`),
      );
    }
    return { text, compression: 'gzip' };
  }
  const guard = createM9ByteGuard(maxDocumentBytes, 'IMPORT_TOO_LARGE', 'M9 portable document');
  guard.add(bytes.byteLength);
  const text = decoder.decode(bytes);
  const inspection = inspectDocumentCompression(text);
  if (inspection.parsed && inspection.declared === 'gzip') {
    throw invalidFormat('Plain M9 portable document declares compression gzip');
  }
  return { text, compression: 'none' };
}

// ---------------------------------------------------------------------------
// File name helper
// ---------------------------------------------------------------------------

const M9_PORTABLE_FILE_SUFFIX = '.shinobi.gz';
const M9_PORTABLE_FILE_NAME_MAX_LENGTH = 120;
const M9_PORTABLE_FILE_NAME_ILLEGAL = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|']);

function sanitizeFileNameLabel(label: string): string {
  let result = '';
  for (const char of label) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 0x20 || code === 0x7f || M9_PORTABLE_FILE_NAME_ILLEGAL.has(char) ? '-' : char;
  }
  return result;
}

/**
 * Suggests the portable file name `<branchLabel>-m<monthIndex>-r<revision>.shinobi.gz`
 * with illegal filename characters replaced by `-` and a 120 character cap.
 */
export function m9PortableFileName(branchLabel: string, monthIndex: number, revision: number): string {
  if (!Number.isSafeInteger(monthIndex) || monthIndex < 0) {
    throw new RangeError(`Invalid M9 branch month index: ${String(monthIndex)}`);
  }
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new RangeError(`Invalid M9 branch revision: ${String(revision)}`);
  }
  const sanitized = sanitizeFileNameLabel(branchLabel).trim();
  const label = sanitized.length === 0 ? 'branch' : sanitized;
  const suffix = `-m${monthIndex}-r${revision}${M9_PORTABLE_FILE_SUFFIX}`;
  const maxLabelLength = Math.max(1, M9_PORTABLE_FILE_NAME_MAX_LENGTH - suffix.length);
  let clipped = '';
  for (const char of label) {
    if (clipped.length + char.length > maxLabelLength) break;
    clipped += char;
  }
  return `${clipped}${suffix}`;
}
