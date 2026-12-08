import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical, sha256Hex } from '../simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../simulation/core/ids';
import {
  M4_MAX_COMBAT_COMMAND_EVENTS,
  M4_MAX_ORDINARY_COMMAND_EVENTS,
  M4_PUBLIC_COMMAND_EXECUTION_CAP,
  isM4BudgetClassAllowedForSource,
  type M4BudgetSource,
} from '../simulation/core/m4Budget';
import {
  M3_MAX_MIGRATION_EVENTS,
  M3_MAX_MONTH_ZERO_EVENTS,
} from '../simulation/core/m3Budget';
import { createM4WorldStateSchema, type M4WorldState } from '../simulation/core/m4State';
import {
  M4_ENGINE_VERSION,
  M4_EVENT_BUDGET_CLASSES,
  M4_MONTH_EVENT_CAP,
  M4_SCHEMA_VERSION,
  m4ArchiveEventSchema,
  type M4ArchiveEvent,
  type M4BudgetClass,
  type M4WorldUpgradedEvent,
} from '../simulation/core/m4Types';
import {
  MAX_BIRTHS_PER_MONTH,
  commandIdSchema,
  eventIdSchema,
  m3ArchiveEventSchema,
  worldIdSchema,
} from '../simulation/core/types';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  SAVE_FORMAT,
  SAVE_FORMAT_VERSION,
} from './archive';

/** Durable header and portable-history inner format introduced by M4. */
export const M4_DURABLE_HEADER_FORMAT_VERSION = 3 as const;
export const M4_PORTABLE_HISTORY_FORMAT_VERSION = 3 as const;
export const M4_PORTABLE_OUTER_FORMAT_VERSION = SAVE_FORMAT_VERSION;
export const M4_CONTENT_VERSION = 'shinobi-m4@1.0.0' as const;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const SAFE_POSITIVE = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const sha256HexSchema = z.string().regex(SHA256_HEX);
const prefixedSha256Schema = z.string().regex(PREFIXED_SHA256);
const m4OriginSchema = z.union([
  z.literal('new'),
  z.string().regex(/^migrated:[0-9a-f]{64}$/),
]);
const m4BudgetCountsSchema = z.object({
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
}).strict();

/**
 * Frozen M4 per-month class matrix from `simulation/core/m4Budget.ts`.
 * Ordinary classes reuse the frozen M3 caps verbatim, so no M3 rule changes:
 * applying this matrix to a valid M3 prefix cannot reject it.
 */
const M4_MONTHLY_CLASS_CAPS = {
  initialization: 256,
  migration: M3_MAX_MIGRATION_EVENTS + 1,
  inherited_pipeline: 322,
  economy_monthly: 6,
  contract_monthly: 240,
  politics_monthly: 77,
  public_command: 315,
  combat: 22,
  captivity: 128,
  health_monthly: 64,
} as const satisfies Record<M4BudgetClass, number>;

const M4_MONTH_ZERO_PUBLIC_COMMAND_CAP = 320;
const M4_ENCOUNTER_PUBLIC_COMMAND_CAP = 310;

function monthlyClassCap(
  budgetClass: M4BudgetClass,
  monthIndex: number,
  hasEncounter: boolean,
): number {
  if (budgetClass !== 'public_command') return M4_MONTHLY_CLASS_CAPS[budgetClass];
  if (monthIndex === 0) return M4_MONTH_ZERO_PUBLIC_COMMAND_CAP;
  return hasEncounter ? M4_ENCOUNTER_PUBLIC_COMMAND_CAP : M4_MONTHLY_CLASS_CAPS.public_command;
}

function isSortedUnique(values: readonly string[]): boolean {
  return values.every((value, index) => index === 0 || compareStableIds(values[index - 1]!, value) < 0);
}

export interface M4DurableHeaderV3 {
  readonly worldId: string;
  readonly formatVersion: typeof M4_DURABLE_HEADER_FORMAT_VERSION;
  readonly engineVersion: typeof M4_ENGINE_VERSION;
  readonly schemaVersion: typeof M4_SCHEMA_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly seed: string;
  readonly revision: number;
  readonly origin: 'new' | `migrated:${string}`;
  readonly contentVersion: typeof M4_CONTENT_VERSION;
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
  readonly currentMonthBudgetCounts: Record<M4BudgetClass, number>;
  readonly checksum: string;
}

export interface M4PortableHistoryV3 {
  readonly formatVersion: typeof M4_PORTABLE_HISTORY_FORMAT_VERSION;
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
  readonly events: M4ArchiveEvent[];
  readonly checksum: string;
}

export type M4PortableHistoryChecksumBody = Omit<M4PortableHistoryV3, 'events' | 'checksum'> & {
  readonly events: readonly unknown[];
};

export interface M4PortableArchive {
  readonly format: typeof SAVE_FORMAT;
  readonly formatVersion: typeof SAVE_FORMAT_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M4_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly state: M4WorldState;
  readonly objectiveHistory: M4PortableHistoryV3;
}

export interface M4PortableArchiveContents {
  readonly state: M4WorldState;
  readonly history: M4PortableHistoryV3;
  readonly objectiveEvents: M4ArchiveEvent[];
}

export interface M4ArchiveValidationOptions {
  /** Pinned `officeId -> combatProvinceId` authority overlay from M4 content. */
  readonly officeProvinceById: Readonly<Record<string, string>>;
}

type M4PortableHistoryV3Structure = Omit<M4PortableHistoryV3, 'events'> & {
  readonly events: unknown[];
};

type ParsedM4History = {
  readonly events: M4ArchiveEvent[];
  readonly marker: M4WorldUpgradedEvent;
};

const m4DurableHeaderV3Shape = z.object({
  worldId: worldIdSchema,
  formatVersion: z.literal(M4_DURABLE_HEADER_FORMAT_VERSION),
  engineVersion: z.literal(M4_ENGINE_VERSION),
  schemaVersion: z.literal(M4_SCHEMA_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  seed: z.string().min(1).max(128),
  revision: SAFE_NON_NEGATIVE,
  origin: m4OriginSchema,
  contentVersion: z.literal(M4_CONTENT_VERSION),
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
  currentMonthEventCount: z.number().int().min(0).max(M4_MONTH_EVENT_CAP),
  currentMonthBirthCount: z.number().int().min(0).max(MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(64).refine(
    isSortedUnique,
    'Command execution IDs must be unique and sorted by stable ID',
  ),
  currentMonthCombatEncounterCount: z.union([z.literal(0), z.literal(1)]),
  currentMonthBudgetCounts: m4BudgetCountsSchema,
}).strict();

function refineM4HeaderRelations(
  header: z.infer<typeof m4DurableHeaderV3Shape>,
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
  const expectedMigrationId = computeM4MigrationId(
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
    M4_ENGINE_VERSION,
    M4_SCHEMA_VERSION,
    header.contentHash,
    header.seed,
    header.origin,
  ]));
  if (header.worldId !== expectedWorldId) {
    context.addIssue({
      code: 'custom',
      path: ['worldId'],
      message: 'M4 world ID must derive from version, content, seed and origin',
    });
  }
  const hasEncounter = header.currentMonthCombatEncounterCount > 0;
  let budgetTotal = 0;
  for (const budgetClass of M4_EVENT_BUDGET_CLASSES) {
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
  const totalCap = header.currentMonthIndex === 0
    ? M3_MAX_MONTH_ZERO_EVENTS + 1
    : M4_MONTH_EVENT_CAP;
  if (budgetTotal > totalCap) {
    context.addIssue({
      code: 'custom',
      path: ['currentMonthBudgetCounts'],
      message: `Current-month budget total ${budgetTotal} exceeds the ${totalCap} cap`,
    });
  }
}

const m4DurableHeaderV3BodySchema = m4DurableHeaderV3Shape.superRefine(refineM4HeaderRelations);
const m4DurableHeaderV3Schema = m4DurableHeaderV3Shape
  .extend({ checksum: prefixedSha256Schema })
  .strict()
  .superRefine(refineM4HeaderRelations);

const m4PortableHistoryV3Shape = z.object({
  formatVersion: z.literal(M4_PORTABLE_HISTORY_FORMAT_VERSION),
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

type M4HistoryRelationFields = {
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly archiveFloorSequence: number;
  readonly worldUpgradedSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
};

function refineM4HistoryRelations(
  history: M4HistoryRelationFields,
  context: z.RefinementCtx,
): void {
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

const m4PortableHistoryV3BodySchema = m4PortableHistoryV3Shape
  .omit({ checksum: true })
  .superRefine(refineM4HistoryRelations);
const m4PortableHistoryV3Schema = m4PortableHistoryV3Shape.superRefine(refineM4HistoryRelations);

const m4PortableOuterSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(M4_PORTABLE_OUTER_FORMAT_VERSION),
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

/** Lowercase SHA-256 over the validated available M3 range only. */
export function computeM4SourceHistoryDigest(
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
export function computeM4MigrationId(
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

export function m4DurableHeaderChecksum(body: Omit<M4DurableHeaderV3, 'checksum'>): string {
  return hashWithoutChecksum(body);
}

export function m4PortableHistoryChecksum(body: M4PortableHistoryChecksumBody): string {
  return hashWithoutChecksum(body);
}

export function validateM4DurableHeaderV3(value: unknown): M4DurableHeaderV3 {
  const parsed = m4DurableHeaderV3Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M4 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const header = parsed.data as unknown as M4DurableHeaderV3;
  if (m4DurableHeaderChecksum(header) !== header.checksum) {
    throw checksumMismatch('M4 durable header checksum does not match its fields');
  }
  return header;
}

export function createM4DurableHeaderV3(body: Omit<M4DurableHeaderV3, 'checksum'>): M4DurableHeaderV3 {
  const parsed = m4DurableHeaderV3BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M4 durable header is invalid: ${schemaDetail(parsed.error)}`);
  const checksum = m4DurableHeaderChecksum(parsed.data as unknown as Omit<M4DurableHeaderV3, 'checksum'>);
  return validateM4DurableHeaderV3({ ...parsed.data, checksum });
}

function pushHistoryEvent(
  parsed: M4ArchiveEvent[],
  raw: unknown,
  expectedSequence: number,
  history: M4PortableHistoryV3Structure,
  previousMonth: number,
): M4ArchiveEvent {
  if (!isRecord(raw)) {
    throw invalidState(`M4 history event at sequence ${expectedSequence} is not an object`);
  }
  if (raw.sequence !== expectedSequence) {
    throw invalidState(
      `M4 history is not contiguous: expected sequence ${expectedSequence} but found ${String(raw.sequence)}`,
    );
  }
  if (raw.id !== formatSequenceId('evt', expectedSequence)) {
    throw invalidState(`M4 history event ${String(raw.id)} does not match sequence ${expectedSequence}`);
  }
  if (typeof raw.monthIndex !== 'number' || raw.monthIndex < previousMonth) {
    throw invalidState(`M4 history month order is invalid at sequence ${expectedSequence}`);
  }

  if (expectedSequence < history.worldUpgradedSequence) {
    const result = m3ArchiveEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidState(
        `Frozen M3 prefix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    parsed.push(result.data as M4ArchiveEvent);
    return result.data as M4ArchiveEvent;
  }

  if (expectedSequence === history.worldUpgradedSequence) {
    const result = m4ArchiveEventSchema.safeParse(raw);
    if (!result.success) {
      throw invalidState(
        `M4 world_upgraded marker at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`,
      );
    }
    if (!('eventFormatVersion' in result.data)
      || result.data.eventFormatVersion !== 4
      || result.data.type !== 'world_upgraded') {
      throw invalidState(`Sequence ${expectedSequence} must hold the v4 world_upgraded marker`);
    }
    parsed.push(result.data);
    return result.data;
  }

  if (raw.eventFormatVersion !== 4) {
    throw invalidState(`Every event after the M4 marker must be v4; sequence ${expectedSequence} is not`);
  }
  const result = m4ArchiveEventSchema.safeParse(raw);
  if (!result.success) {
    throw invalidState(`M4 suffix event at sequence ${expectedSequence} is invalid: ${schemaDetail(result.error)}`);
  }
  if (result.data.type === 'world_upgraded') {
    throw invalidState(`Only the pinned world_upgraded marker may use world_upgraded at sequence ${expectedSequence}`);
  }
  parsed.push(result.data);
  return result.data;
}

function parseM4HistoryEvents(history: M4PortableHistoryV3Structure): ParsedM4History {
  const expectedCount = history.headSequence - history.archiveFloorSequence + 1;
  if (history.events.length !== expectedCount) {
    throw invalidState(
      `M4 history has ${history.events.length} events but the archive range `
      + `${history.archiveFloorSequence}..${history.headSequence} needs ${expectedCount}`,
    );
  }
  const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
  const parsed: M4ArchiveEvent[] = [];
  let previousMonth = -1;
  let marker: M4WorldUpgradedEvent | undefined;
  for (let index = 0; index < history.events.length; index += 1) {
    const expectedSequence = history.archiveFloorSequence + index;
    const event = pushHistoryEvent(parsed, history.events[index], expectedSequence, history, previousMonth);
    if (index === markerIndex) marker = event as M4WorldUpgradedEvent;
    previousMonth = event.monthIndex;
  }
  if (!marker) {
    throw invalidState('M4 complete history must contain exactly one world_upgraded marker at the pinned sequence');
  }
  if (marker.id !== history.worldUpgradedEventId) {
    throw invalidState('M4 marker event ID does not match worldUpgradedEventId');
  }
  if (history.archiveFloorSequence !== history.sourceArchiveFloorSequence) {
    throw invalidState('Available M4 history cannot verify the declared source archive floor');
  }
  const sourceEvents = parsed.slice(0, markerIndex);
  const expectedDigest = computeM4SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    sourceEvents,
  );
  if (expectedDigest !== history.sourceHistoryDigest) {
    throw invalidState('M4 sourceHistoryDigest does not match the validated available source range');
  }
  const markerPayload = marker.payload;
  if (markerPayload.sourceWorldId !== history.sourceWorldId
    || markerPayload.sourceArchiveFloorSequence !== history.sourceArchiveFloorSequence
    || markerPayload.sourceLegacyEventsUnavailable !== history.sourceLegacyEventsUnavailable
    || markerPayload.sourceHistoryDigest !== history.sourceHistoryDigest
    || markerPayload.migrationId !== history.migrationId) {
    throw invalidState('M4 world_upgraded marker source identity does not match portable history metadata');
  }
  const expectedMigrationId = computeM4MigrationId(
    history.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.sourceHistoryDigest,
    markerPayload.targetContentHash,
  );
  if (expectedMigrationId !== history.migrationId) {
    throw invalidState('M4 migrationId does not match the source range and target content hash');
  }
  if (markerPayload.targetOrigin !== 'new'
    && markerPayload.targetOrigin !== `migrated:${history.migrationId}`) {
    throw invalidState('M4 marker origin must be new or embed the migration ID');
  }
  return { events: parsed, marker };
}

type MonthBudgetSummary = {
  total: number;
  readonly counts: Map<M4BudgetClass, number>;
};

function requireMonthlyBudgetCaps(events: readonly M4ArchiveEvent[]): void {
  const months = new Map<number, MonthBudgetSummary>();
  for (const event of events) {
    const month = months.get(event.monthIndex) ?? { total: 0, counts: new Map<M4BudgetClass, number>() };
    month.total += 1;
    if ('budgetClass' in event && typeof event.budgetClass === 'string'
      && (M4_EVENT_BUDGET_CLASSES as readonly string[]).includes(event.budgetClass)) {
      const budgetClass = event.budgetClass as M4BudgetClass;
      month.counts.set(budgetClass, (month.counts.get(budgetClass) ?? 0) + 1);
    }
    months.set(event.monthIndex, month);
  }
  for (const [monthIndex, summary] of months) {
    const totalCap = monthIndex === 0 ? M3_MAX_MONTH_ZERO_EVENTS + 1 : M4_MONTH_EVENT_CAP;
    if (summary.total > totalCap) {
      throw invalidState(
        `M4 month ${monthIndex} has ${summary.total} events; the cap is ${totalCap}`,
      );
    }
    const hasEncounter = (summary.counts.get('combat') ?? 0) > 0;
    for (const budgetClass of M4_EVENT_BUDGET_CLASSES) {
      const count = summary.counts.get(budgetClass) ?? 0;
      const cap = monthlyClassCap(budgetClass, monthIndex, hasEncounter);
      if (count > cap) {
        throw invalidState(
          `M4 month ${monthIndex} has ${count} ${budgetClass} events; the class cap is ${cap}`,
        );
      }
    }
  }
}

function requireExecutionBudgetCaps(events: readonly M4ArchiveEvent[], marker: M4WorldUpgradedEvent): void {
  const months = new Map<number, Map<string, {
    count: number;
    combat: boolean;
    advance: boolean;
    captivity: boolean;
    m4Advance: boolean;
    m4Classes: Set<M4BudgetClass>;
  }>>();
  const m4AdvanceByMonth = new Map<number, { executionId: string; settlementIds: Set<string> }>();
  for (const event of events) {
    const budgetClass = 'budgetClass' in event ? event.budgetClass as M4BudgetClass : null;
    if (budgetClass === 'initialization' && event.monthIndex !== 0) {
      throw invalidState('M4 initialization events are only valid in month zero');
    }
    const executionId = 'commandExecutionId' in event ? event.commandExecutionId : null;
    if (typeof executionId !== 'string') continue;
    const groups = months.get(event.monthIndex) ?? new Map();
    const group = groups.get(executionId) ?? {
      count: 0, combat: false, advance: false, captivity: false, m4Advance: false,
      m4Classes: new Set<M4BudgetClass>(),
    };
    group.count += 1;
    group.combat ||= budgetClass === 'combat';
    group.advance ||= event.type === 'month_advanced';
    group.captivity ||= budgetClass === 'captivity';
    if (event.sequence > marker.sequence && 'eventFormatVersion' in event
      && event.eventFormatVersion === 4 && budgetClass !== null) {
      group.m4Classes.add(budgetClass);
      group.m4Advance ||= event.type === 'month_advanced';
    }
    groups.set(executionId, group);
    months.set(event.monthIndex, groups);

    if (event.sequence > marker.sequence && event.monthIndex > marker.monthIndex) {
      if (event.type === 'month_advanced') {
        if (m4AdvanceByMonth.has(event.monthIndex)) {
          throw invalidState(`M4 month ${event.monthIndex} has more than one month_advanced event`);
        }
        m4AdvanceByMonth.set(event.monthIndex, { executionId, settlementIds: new Set() });
      } else if (event.type === 'settlement_month_settled') {
        const advance = m4AdvanceByMonth.get(event.monthIndex);
        if (advance && advance.executionId === executionId) advance.settlementIds.add(event.payload.settlementId);
      }
    }
  }
  for (const [monthIndex, groups] of months) {
    if (groups.size > 64) {
      throw invalidState(`M4 month ${monthIndex} has ${groups.size} command execution IDs; the cap is 64`);
    }
    const nonAdvanceCount = [...groups.values()].filter((group) => !group.advance).length;
    const nonAdvanceCap = monthIndex === 0 ? M4_PUBLIC_COMMAND_EXECUTION_CAP : M4_PUBLIC_COMMAND_EXECUTION_CAP - 1;
    if (nonAdvanceCount > nonAdvanceCap) {
      throw invalidState(`M4 month ${monthIndex} has ${nonAdvanceCount} non-advance command execution IDs; the cap is ${nonAdvanceCap}`);
    }
    for (const [executionId, group] of groups) {
      if (group.m4Classes.size > 0) {
        const source: M4BudgetSource | null = group.m4Advance ? 'advance'
          : group.m4Classes.has('combat') ? 'combat_command'
            : group.m4Classes.has('captivity') ? 'captivity_command'
              : group.m4Classes.has('public_command') ? 'ordinary_command' : null;
        if (source === null || [...group.m4Classes].some((budgetClass) =>
          !isM4BudgetClassAllowedForSource(source, budgetClass))) {
          throw invalidState(`M4 command ${executionId} mixes event classes from different execution sources`);
        }
      }
      const cap = group.combat ? M4_MAX_COMBAT_COMMAND_EVENTS
        : group.advance ? Number.MAX_SAFE_INTEGER
          : group.captivity ? 1
            : M4_MAX_ORDINARY_COMMAND_EVENTS;
      if (group.count > cap) {
        throw invalidState(`M4 command ${executionId} has ${group.count} events; the execution cap is ${cap}`);
      }
    }
  }
  const lastM4Month = Math.max(marker.monthIndex, ...events
    .filter((event) => event.sequence > marker.sequence)
    .map((event) => event.monthIndex));
  for (let monthIndex = marker.monthIndex + 1; monthIndex <= lastM4Month; monthIndex += 1) {
    const advance = m4AdvanceByMonth.get(monthIndex);
    if (!advance || advance.settlementIds.size !== 6) {
      throw invalidState(`M4 month ${monthIndex} must contain one advance and six distinct settlement events`);
    }
  }
}

function requireEqual(label: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw invalidState(`M4 ${label} mismatch: ${String(actual)} !== ${String(expected)}`);
  }
}

function requireStringArrayEqual(label: string, actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    throw invalidState(`M4 ${label} mismatch`);
  }
}

function requireHeaderHistoryMatch(
  header: M4DurableHeaderV3,
  history: M4PortableHistoryV3Structure,
  marker: M4WorldUpgradedEvent,
): void {
  requireEqual('world ID', header.worldId, history.worldId);
  requireEqual('source world ID', header.sourceWorldId, history.sourceWorldId);
  requireEqual('source archive floor', header.sourceArchiveFloorSequence, history.sourceArchiveFloorSequence);
  requireEqual(
    'source unavailable count',
    header.sourceLegacyEventsUnavailable,
    history.sourceLegacyEventsUnavailable,
  );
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
}

type CurrentMonthSummary = {
  readonly eventCount: number;
  readonly birthCount: number;
  readonly commandExecutionIds: string[];
  readonly combatEncounterCount: number;
  readonly budgetCounts: Record<M4BudgetClass, number>;
};

function summarizeCurrentMonth(
  events: readonly M4ArchiveEvent[],
  monthIndex: number,
): CurrentMonthSummary {
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const executionIds = new Set<string>();
  const budgetCounts = Object.fromEntries(
    M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M4BudgetClass, number>;
  let birthCount = 0;
  let combatEncounterCount = 0;
  for (const event of monthEvents) {
    if (event.type === 'character_born') birthCount += 1;
    if (event.type === 'combat_encounter_started') combatEncounterCount += 1;
    if ('commandExecutionId' in event && typeof event.commandExecutionId === 'string') {
      executionIds.add(event.commandExecutionId);
    }
    if ('budgetClass' in event && typeof event.budgetClass === 'string'
      && M4_EVENT_BUDGET_CLASSES.includes(event.budgetClass as M4BudgetClass)) {
      budgetCounts[event.budgetClass as M4BudgetClass] += 1;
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

function requireHeaderHistoryCounters(
  header: M4DurableHeaderV3,
  events: readonly M4ArchiveEvent[],
): void {
  const lastEvent = events[events.length - 1];
  if (!lastEvent || lastEvent.monthIndex !== header.currentMonthIndex) {
    throw invalidState('M4 history head event must belong to the current month');
  }
  const summary = summarizeCurrentMonth(events, header.currentMonthIndex);
  if (summary.eventCount > M4_MONTH_EVENT_CAP) {
    throw invalidState(`M4 current month has ${summary.eventCount} events; the cap is ${M4_MONTH_EVENT_CAP}`);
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
  for (const budgetClass of M4_EVENT_BUDGET_CLASSES) {
    requireEqual(
      `current-month ${budgetClass} budget count`,
      header.currentMonthBudgetCounts[budgetClass],
      summary.budgetCounts[budgetClass],
    );
  }
}

export function validateM4PortableHistoryV3(
  value: unknown,
  options: { readonly header?: M4DurableHeaderV3 } = {},
): M4PortableHistoryV3 {
  const parsed = m4PortableHistoryV3Schema.safeParse(value);
  if (!parsed.success) throw invalidFormat(`M4 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as M4PortableHistoryV3Structure;
  if (m4PortableHistoryChecksum(structure) !== structure.checksum) {
    throw checksumMismatch('M4 portable history checksum does not match its fields');
  }
  const { events, marker } = parseM4HistoryEvents(structure);
  requireMonthlyBudgetCaps(events);
  requireExecutionBudgetCaps(events, marker);
  if (options.header) {
    requireHeaderHistoryMatch(options.header, structure, marker);
    requireHeaderHistoryCounters(options.header, events);
  }
  return { ...structure, events };
}

export function createM4PortableHistoryV3(body: Omit<M4PortableHistoryV3, 'checksum'>): M4PortableHistoryV3 {
  const parsed = m4PortableHistoryV3BodySchema.safeParse(body);
  if (!parsed.success) throw invalidFormat(`M4 portable history is invalid: ${schemaDetail(parsed.error)}`);
  const structure = parsed.data as unknown as Omit<M4PortableHistoryV3Structure, 'checksum'>;
  const checksum = m4PortableHistoryChecksum(structure);
  return validateM4PortableHistoryV3({ ...structure, checksum });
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

/**
 * The event was already accepted by the strict M4 union, so its payload is
 * parsed. The union's bridge variant types `payload` as unknown, which prevents
 * ordinary discriminated-union narrowing; read the validated payload here.
 */
function eventPayload<T>(event: M4ArchiveEvent): T {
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

function applyProjectedHealthEvent(
  projected: Map<string, ProjectedHealth>,
  event: M4ArchiveEvent,
): void {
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
      const payload = eventPayload<{
        characterId: string;
        area: string;
        level: number;
        recoveryMonths: number;
      }>(event);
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
      const payload = eventPayload<{
        captiveCharacterId: string;
        attemptMonthIndex: number;
      }>(event);
      const health = projected.get(payload.captiveCharacterId);
      if (!health || health.dead) return;
      health.lastEscapeAttemptMonthIndex = payload.attemptMonthIndex;
      health.captivity = null;
      health.lastCaptivityExitMonthIndex = payload.attemptMonthIndex;
      return;
    }
    case 'captive_escape_failed': {
      const payload = eventPayload<{
        captiveCharacterId: string;
        attemptMonthIndex: number;
      }>(event);
      const health = projected.get(payload.captiveCharacterId);
      if (!health || health.dead) return;
      health.lastEscapeAttemptMonthIndex = payload.attemptMonthIndex;
      return;
    }
    case 'captive_released': {
      const payload = eventPayload<{
        captiveCharacterId: string;
        releaseMonthIndex: number;
      }>(event);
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
  history: M4PortableHistoryV3,
  state: M4WorldState,
): Map<string, ProjectedHealth> {
  const markerIndex = history.events.findIndex(
    (event) => event.type === 'world_upgraded' && event.sequence === history.worldUpgradedSequence,
  );
  if (markerIndex < 0) throw invalidState('M4 validated history is missing its marker');
  const marker = history.events[markerIndex]!;
  const deadBeforeMarker = new Set<string>();
  const deadAfterMarker = new Set<string>();
  for (const event of history.events) {
    if (event.type !== 'character_died') continue;
    const payload = eventPayload<{ characterId?: unknown }>(event);
    if (typeof payload.characterId !== 'string') continue;
    if (event.sequence < history.worldUpgradedSequence) {
      deadBeforeMarker.add(payload.characterId);
    } else {
      deadAfterMarker.add(payload.characterId);
    }
  }

  const projected = new Map<string, ProjectedHealth>();
  for (const character of state.characters) {
    // The migration baseline is deterministic: living characters start at
    // 1000/1000 and deceased characters at 0/0. A character that is deceased
    // now but has no post-marker death event was already deceased at the
    // marker, which keeps this correct even when pre-floor events are gone.
    const dead = deadBeforeMarker.has(character.characterId)
      || (character.status !== 'living' && !deadAfterMarker.has(character.characterId));
    projected.set(
      character.characterId,
      makeProjectedHealth(character.characterId, !dead),
    );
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

function requireProjectedHealth(
  history: M4PortableHistoryV3,
  state: M4WorldState,
): void {
  const projected = projectHealthFromHistory(history, state);
  for (const character of state.characters) {
    const actual = state.healthByCharacterId[character.characterId];
    const expected = projected.get(character.characterId);
    if (!actual || !expected) {
      throw invalidState(`M4 health projection is missing character ${character.characterId}`);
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
      throw invalidState(
        `M4 health projection for ${character.characterId} does not match the schema-6 state`,
      );
    }
  }
}

export function validateM4ArchiveState(
  stateValue: unknown,
  history: M4PortableHistoryV3,
  options: M4ArchiveValidationOptions,
  header?: M4DurableHeaderV3,
): M4WorldState {
  const parsed = createM4WorldStateSchema(options.officeProvinceById).safeParse(stateValue);
  if (!parsed.success) throw invalidState(`M4 state is invalid: ${schemaDetail(parsed.error)}`);
  const state = parsed.data;
  requireEqual('state world ID', state.worldId, history.worldId);
  requireEqual('state schema version', state.schemaVersion, M4_SCHEMA_VERSION);
  requireEqual('state engine version', state.engineVersion, M4_ENGINE_VERSION);
  requireEqual('state archive floor', state.archiveFloorSequence, history.archiveFloorSequence);
  requireEqual('state head sequence', state.eventSequence, history.headSequence);
  requireEqual('state unavailable count', state.legacyEventsUnavailable, history.legacyEventsUnavailable);
  requireEqual('state contract fact boundary', state.contractFactsStartSequence, history.contractFactsStartSequence);
  requireEqual('state marker sequence', state.worldUpgradedSequence, history.worldUpgradedSequence);

  const marker = history.events.find((event) => event.type === 'world_upgraded') as M4WorldUpgradedEvent | undefined;
  if (!marker) throw invalidState('M4 validated history is missing its marker');
  requireEqual('state origin', state.origin, marker.payload.targetOrigin);
  requireEqual('state content hash', state.content.hash, marker.payload.targetContentHash);

  if (state.events.length > history.events.length) {
    throw invalidState('M4 rolling state event window is longer than the complete history');
  }
  const retainedSuffix = history.events.slice(history.events.length - state.events.length);
  if (hashCanonical(retainedSuffix) !== hashCanonical(state.events)) {
    throw invalidState('M4 rolling state event window does not match the history suffix');
  }

  const summary = summarizeCurrentMonth(history.events, state.clock.monthIndex);
  if (summary.eventCount > M4_MONTH_EVENT_CAP) {
    throw invalidState(`M4 current month has ${summary.eventCount} events; the cap is ${M4_MONTH_EVENT_CAP}`);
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
    requireEqual(
      'header contract fact boundary',
      header.contractFactsStartSequence,
      state.contractFactsStartSequence,
    );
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
  }
  requireProjectedHealth(history, state);
  return state;
}

function portableHistoryFromState(
  state: M4WorldState,
  rawEvents: readonly unknown[],
): M4PortableHistoryV3 {
  const markerIndex = state.worldUpgradedSequence - state.archiveFloorSequence;
  const rawMarker = rawEvents[markerIndex];
  if (!isRecord(rawMarker)
    || rawMarker.type !== 'world_upgraded'
    || rawMarker.sequence !== state.worldUpgradedSequence
    || !isRecord(rawMarker.payload)) {
    throw invalidState('M4 complete history must contain the pinned world_upgraded marker');
  }
  const payload = rawMarker.payload;
  if (typeof rawMarker.id !== 'string'
    || typeof payload.sourceWorldId !== 'string'
    || typeof payload.sourceArchiveFloorSequence !== 'number'
    || typeof payload.sourceLegacyEventsUnavailable !== 'number'
    || typeof payload.sourceHistoryDigest !== 'string'
    || typeof payload.migrationId !== 'string') {
    throw invalidState('M4 world_upgraded marker metadata is invalid');
  }
  return createM4PortableHistoryV3({
    formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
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
    events: rawEvents as M4ArchiveEvent[],
  });
}

export function createM4PortableArchive(
  rawState: M4WorldState,
  exportedAtEpochMs: number,
  durableEvents: readonly unknown[],
  options: M4ArchiveValidationOptions,
): M4PortableArchive {
  if (!Number.isInteger(exportedAtEpochMs) || exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(exportedAtEpochMs)}`);
  }
  const stateResult = createM4WorldStateSchema(options.officeProvinceById).safeParse(rawState);
  if (!stateResult.success) throw invalidState(`M4 state is invalid: ${schemaDetail(stateResult.error)}`);
  const state = stateResult.data;
  const history = portableHistoryFromState(state, durableEvents);
  validateM4ArchiveState(state, history, options);
  const archive: M4PortableArchive = {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    hashAlgorithm: HASH_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    contentManifestHash: state.content.hash,
    checksum: hashCanonical(state),
    exportedAtEpochMs,
    state: structuredClone(state),
    objectiveHistory: history,
  };
  serializeM4PortableArchive(archive);
  return archive;
}

export function serializeM4PortableArchive(archive: M4PortableArchive): string {
  const text = JSON.stringify(archive);
  if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
    throw new ArchiveError(
      'EXPORT_TOO_LARGE',
      `Portable save is larger than the ${MAX_ARCHIVE_BYTES} byte export limit`,
    );
  }
  return text;
}

export function parseM4PortableArchive(
  text: string,
  options: M4ArchiveValidationOptions & { readonly maxBytes?: number },
): M4PortableArchiveContents {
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
  const envelopeResult = m4PortableOuterSchema.safeParse(raw);
  if (!envelopeResult.success) {
    throw invalidFormat(`M4 portable save envelope is invalid: ${schemaDetail(envelopeResult.error)}`);
  }
  const envelope = envelopeResult.data;
  if (envelope.engineVersion !== M4_ENGINE_VERSION) {
    throw incompatible(
      `Save requires engine ${envelope.engineVersion}; the M4 build is ${M4_ENGINE_VERSION}`,
    );
  }
  if (!isRecord(envelope.state)) {
    throw invalidFormat('M4 portable save state must be an object');
  }
  const stateSchemaVersion = envelope.state.schemaVersion;
  if (stateSchemaVersion === 5) {
    throw incompatible(
      'State schema 5 requires nested history format 2 and the frozen M3 portable reader',
    );
  }
  if (stateSchemaVersion !== M4_SCHEMA_VERSION) {
    throw incompatible(`M4 portable save requires state schema ${M4_SCHEMA_VERSION}`);
  }
  if (!isRecord(envelope.objectiveHistory)) {
    throw invalidFormat('M4 portable save is incomplete: objectiveHistory is missing');
  }
  const historyFormatVersion = envelope.objectiveHistory.formatVersion;
  if (historyFormatVersion === 2) {
    throw incompatible('State schema 6 requires nested history format 3 and the M4 reader');
  }
  if (historyFormatVersion !== M4_PORTABLE_HISTORY_FORMAT_VERSION) {
    throw invalidFormat('M4 objectiveHistory format version is not recognized');
  }

  const stateResult = createM4WorldStateSchema(options.officeProvinceById).safeParse(envelope.state);
  if (!stateResult.success) throw invalidState(`M4 state is invalid: ${schemaDetail(stateResult.error)}`);
  const state = stateResult.data;
  if (envelope.contentManifestHash !== state.content.hash) {
    throw incompatible('M4 content manifest does not match the archived world');
  }
  if (hashCanonical(state) !== envelope.checksum) {
    throw checksumMismatch('M4 save checksum does not match its state');
  }

  const history = validateM4PortableHistoryV3(envelope.objectiveHistory);
  validateM4ArchiveState(state, history, options);
  return { state, history, objectiveEvents: history.events };
}
