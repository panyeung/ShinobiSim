import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { createM8ContentRegistry, m8Content } from '../simulation/core/m8Content';
import { createM8WorldStateSchema } from '../simulation/core/m8State';
import {
  M8_CHECKPOINTS_PER_BRANCH,
  M8_CONTENT_PACK_VERSION,
  M8_DURABLE_FORMAT_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_INDEXEDDB_BRANCHES_STORE,
  M8_INDEXEDDB_CHECKPOINTS_STORE,
  M8_INDEXEDDB_DATABASE_NAME,
  M8_INDEXEDDB_DATABASE_VERSION,
  M8_INDEXEDDB_QUARANTINE_STORE,
  M8_INDEXEDDB_SNAPSHOTS_STORE,
  M8_INDEXEDDB_WORLDS_STORE,
  M8_MAX_BRANCH_LABEL_LENGTH,
  M8_MAX_BRANCHES_PER_WORLD,
  M8_MAX_SNAPSHOTS_PER_BRANCH,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
  type M8ArchiveEvent,
  type M8BudgetClass,
  type M8WorldState,
} from '../simulation/core/m8Types';
import type { ContentRegistry } from '../simulation/core/registry';
import {
  decodeM8PortableArchive,
  parseM8PortableArchive,
  createM8DurableHeaderV7,
  createM8PortableHistoryV7,
  validateM8ArchiveState,
  validateM8DurableHeaderV7,
  validateM8PortableHistoryV7,
  type M8DurableHeaderV7,
  type M8PortableHistoryV7,
  type M8WorldUpgradedEvent,
} from './m8Archive';
import {
  migrateM7PortableWorldToM8,
  migrateM7WorldToM8,
  type M8MigrationResult,
} from './m8Migration';
import { openM7SaveStore } from './m7Store';

export const M8_MAIN_BRANCH_ID = 'main';
export const M8_MAIN_BRANCH_LABEL = '主线';

const WORLDS = M8_INDEXEDDB_WORLDS_STORE;
const CHECKPOINTS = M8_INDEXEDDB_CHECKPOINTS_STORE;
const QUARANTINE = M8_INDEXEDDB_QUARANTINE_STORE;
const SNAPSHOTS = M8_INDEXEDDB_SNAPSHOTS_STORE;
const BRANCHES = M8_INDEXEDDB_BRANCHES_STORE;

const ID = z.string().min(1).max(128);
const LONG_ID = z.string().min(1).max(300);
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const M8_STATE_SCHEMA = createM8WorldStateSchema();

export type M8BranchCreatedBy = 'new' | 'migrated' | 'branch' | 'import';

export interface M8BranchRecord {
  readonly worldKey: string;
  readonly branchId: string;
  readonly worldId: string;
  readonly parentBranchId: string | null;
  readonly forkRevision: number | null;
  readonly forkMonthIndex: number | null;
  readonly label: string;
  readonly createdAtEpochMs: number;
  readonly createdBy: M8BranchCreatedBy;
}

export interface M8WorldRecord {
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly savedAtEpochMs: number;
  readonly state: M8WorldState;
  readonly stateChecksum: string;
  readonly header: M8DurableHeaderV7;
  readonly history: M8PortableHistoryV7;
}

export interface M8CheckpointRecord extends M8WorldRecord {
  readonly checkpointId: string;
}

export interface M8SnapshotRecord {
  readonly snapshotId: string;
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly createdAtEpochMs: number;
  readonly revision: number;
  readonly monthIndex: number;
  readonly state: M8WorldState;
  readonly stateChecksum: string;
  readonly header: M8DurableHeaderV7;
  readonly history: M8PortableHistoryV7;
}

export interface M8SnapshotSummary {
  readonly snapshotId: string;
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly createdAtEpochMs: number;
  readonly revision: number;
  readonly monthIndex: number;
  readonly stateChecksum: string;
}

export type M8StoreErrorCode =
  | 'INVALID_IDENTITY'
  | 'INVALID_LABEL'
  | 'INVALID_STATE'
  | 'CORRUPT_RECORD'
  | 'WORLD_ALREADY_EXISTS'
  | 'BRANCH_NOT_FOUND'
  | 'BRANCH_NAME_TAKEN'
  | 'BRANCH_LIMIT'
  | 'BRANCH_SOURCE_INVALID'
  | 'BRANCH_CANNOT_DELETE_MAIN'
  | 'BRANCH_HAS_CHILDREN'
  | 'SNAPSHOT_NOT_FOUND'
  | 'SNAPSHOT_LIMIT'
  | 'SNAPSHOT_CORRUPT';

export class M8StoreError extends Error {
  constructor(readonly code: M8StoreErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'M8StoreError';
  }
}

export class M8SaveConflictError extends Error {
  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`M8 save conflict: expected revision ${expectedRevision ?? 'none'} but found ${currentRevision ?? 'none'}`);
    this.name = 'M8SaveConflictError';
  }
}

export class M8MigrationConflictError extends Error {
  constructor(readonly sourceWorldId: string, detail = 'a different migration already exists for this source') {
    super(`M8 migration conflict for ${sourceWorldId}: ${detail}`);
    this.name = 'M8MigrationConflictError';
  }
}

export interface M8SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  /** M8 store has no wall-clock default: the app owns Date.now(). */
  readonly now: () => number;
}

export interface M8SaveOptions {
  readonly worldId: string;
  readonly branchId: string;
  readonly expectedPreviousRevision: number | null;
}

export interface M8SaveOutcome {
  readonly worldId: string;
  readonly branchId: string;
  readonly worldKey: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly checkpointCreated: boolean;
}

export interface M8LoadedWorld {
  readonly status: 'loaded';
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly state: M8WorldState;
  readonly header: M8DurableHeaderV7;
  readonly history: M8PortableHistoryV7;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface M8RecoveredWorld {
  readonly status: 'recovered';
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly state: M8WorldState;
  readonly header: M8DurableHeaderV7;
  readonly history: M8PortableHistoryV7;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly quarantined: boolean;
}

export interface M8CorruptWorld {
  readonly status: 'corrupt';
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly problems: readonly string[];
}

export type M8LoadResult =
  | M8LoadedWorld
  | M8RecoveredWorld
  | M8CorruptWorld
  | { readonly status: 'empty' };

export interface M8WorldListItem {
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly savedAtEpochMs: number;
  readonly compatibility: 'current' | 'corrupt';
}

export interface M8BranchListItem extends M8BranchRecord {
  readonly revision: number | null;
  readonly monthIndex: number | null;
  readonly savedAtEpochMs: number | null;
  readonly compatibility: 'current' | 'corrupt' | 'missing';
}

export interface M8CreateBranchInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly from: 'head' | { readonly snapshotId: string };
}

export interface M8RenameBranchInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
}

export interface M8DeleteBranchInput {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M8CreateSnapshotInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
}

export interface M8ListSnapshotsInput {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M8DeleteSnapshotInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly snapshotId: string;
}

export interface M8RestoreSnapshotInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly snapshotId: string;
  readonly label: string;
}

export interface M8ImportOutcome {
  readonly worldId: string;
  readonly worldKey: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly createdBy: 'import' | 'migrated';
  readonly legacy: boolean;
}

export interface M8StoredMigrationOutcome {
  readonly worldId: string;
  readonly worldKey: string;
  readonly branchId: string;
  readonly state: M8WorldState;
  readonly header: M8DurableHeaderV7;
  readonly history: M8PortableHistoryV7;
  readonly marker: M8WorldUpgradedEvent;
  readonly alreadyMigrated: boolean;
  readonly migrationId: string;
  readonly sourceHistoryDigest: string;
  readonly sourceWorldId: string;
}

const worldRecordSchema = z.object({
  worldKey: LONG_ID,
  worldId: ID,
  branchId: ID,
  revision: SAFE_NON_NEGATIVE,
  monthIndex: SAFE_NON_NEGATIVE,
  savedAtEpochMs: SAFE_NON_NEGATIVE,
  state: z.unknown(),
  stateChecksum: z.string().regex(PREFIXED_SHA256),
  header: z.unknown(),
  history: z.unknown(),
}).strict();

const checkpointRecordSchema = worldRecordSchema.extend({
  checkpointId: LONG_ID,
}).strict();

const snapshotRecordSchema = z.object({
  snapshotId: LONG_ID,
  worldKey: LONG_ID,
  worldId: ID,
  branchId: ID,
  label: z.string().min(1).max(M8_MAX_BRANCH_LABEL_LENGTH),
  createdAtEpochMs: SAFE_NON_NEGATIVE,
  revision: SAFE_NON_NEGATIVE,
  monthIndex: SAFE_NON_NEGATIVE,
  state: z.unknown(),
  stateChecksum: z.string().regex(PREFIXED_SHA256),
  header: z.unknown(),
  history: z.unknown(),
}).strict();

const branchRecordSchema = z.object({
  worldKey: LONG_ID,
  branchId: ID,
  worldId: ID,
  parentBranchId: ID.nullable(),
  forkRevision: SAFE_NON_NEGATIVE.nullable(),
  forkMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
  label: z.string().min(1).max(M8_MAX_BRANCH_LABEL_LENGTH),
  createdAtEpochMs: SAFE_NON_NEGATIVE,
  createdBy: z.enum(['new', 'migrated', 'branch', 'import']),
}).strict();

type ValidatedRecord = {
  readonly state: M8WorldState;
  readonly header: M8DurableHeaderV7;
  readonly history: M8PortableHistoryV7;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly revision: number;
  readonly monthIndex: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function issueText(error: { readonly issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[] }): string {
  return error.issues.slice(0, 8)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function requireIdentityPart(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || value.includes('#')) {
    throw new M8StoreError('INVALID_IDENTITY', `M8 ${field} must be a non-empty identifier without '#'`);
  }
  return value;
}

/** Single pure key constructor for world/branch/checkpoint/snapshot worldKey use. */
function worldKeyOf(worldId: string, branchId: string): string {
  return `${requireIdentityPart(worldId, 'worldId')}#${requireIdentityPart(branchId, 'branchId')}`;
}

function checkpointIdOf(worldKey: string, revision: number): string {
  return `${worldKey}@${revision}`;
}

function parseLabel(raw: unknown): string {
  if (typeof raw !== 'string') throw new M8StoreError('INVALID_LABEL', 'M8 branch label must be a string');
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > M8_MAX_BRANCH_LABEL_LENGTH) {
    throw new M8StoreError(
      'INVALID_LABEL',
      `M8 branch label must be 1..${M8_MAX_BRANCH_LABEL_LENGTH} characters after trimming`,
    );
  }
  return trimmed;
}

function requireM8Registry(registry: ContentRegistry): void {
  m8Content(registry);
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('M8 IndexedDB request failed'));
  });
}

function withTransaction<T>(
  database: IDBDatabase,
  storeNames: string | string[],
  mode: IDBTransactionMode,
  body: (transaction: IDBTransaction) => Promise<T>,
): Promise<T> {
  const transaction = database.transaction(storeNames, mode);
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('M8 IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('M8 IndexedDB transaction aborted'));
  });
  return (async () => {
    let result: T;
    try {
      result = await body(transaction);
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // already inactive
      }
      try {
        await done;
      } catch {
        // aborted as intended
      }
      throw error;
    }
    await done;
    return result;
  })();
}

function parseBranchRecord(raw: unknown): M8BranchRecord {
  const parsed = branchRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new M8StoreError('CORRUPT_RECORD', `M8 branch record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data as M8BranchRecord;
  let expectedKey: string;
  try {
    expectedKey = worldKeyOf(record.worldId, record.branchId);
  } catch {
    throw new M8StoreError('CORRUPT_RECORD', 'M8 branch record identity is invalid');
  }
  if (record.worldKey !== expectedKey) {
    throw new M8StoreError('CORRUPT_RECORD', 'M8 branch record worldKey does not match its identity');
  }
  if (record.label !== record.label.trim()) {
    throw new M8StoreError('CORRUPT_RECORD', 'M8 branch label must be trimmed');
  }
  if (record.branchId === M8_MAIN_BRANCH_ID) {
    if (record.parentBranchId !== null || record.forkRevision !== null || record.forkMonthIndex !== null) {
      throw new M8StoreError('CORRUPT_RECORD', 'The main branch must have null parentBranchId, forkRevision and forkMonthIndex');
    }
  } else if (record.parentBranchId === null || record.forkRevision === null || record.forkMonthIndex === null
    || record.parentBranchId === record.branchId) {
    throw new M8StoreError('CORRUPT_RECORD', 'A derived branch must carry a valid parent branch and fork point');
  }
  return record;
}

function validateBranchSet(worldId: string, rawRecords: readonly unknown[]): Map<string, M8BranchRecord> {
  const byBranch = new Map<string, M8BranchRecord>();
  const labels = new Set<string>();
  for (const raw of rawRecords) {
    const record = parseBranchRecord(raw);
    if (record.worldId !== worldId) {
      throw new M8StoreError('CORRUPT_RECORD', 'M8 branch record belongs to another world');
    }
    if (byBranch.has(record.branchId)) {
      throw new M8StoreError('CORRUPT_RECORD', `Duplicate M8 branch id ${record.branchId}`);
    }
    if (labels.has(record.label)) {
      throw new M8StoreError('CORRUPT_RECORD', `Duplicate M8 branch label ${record.label}`);
    }
    labels.add(record.label);
    byBranch.set(record.branchId, record);
  }
  if (byBranch.size > 0 && !byBranch.has(M8_MAIN_BRANCH_ID)) {
    throw new M8StoreError('CORRUPT_RECORD', `World ${worldId} has branches without a main branch`);
  }
  if (byBranch.size > M8_MAX_BRANCHES_PER_WORLD) {
    throw new M8StoreError('CORRUPT_RECORD', `World ${worldId} exceeds the ${M8_MAX_BRANCHES_PER_WORLD} branch cap`);
  }
  for (const record of byBranch.values()) {
    if (record.parentBranchId !== null && !byBranch.has(record.parentBranchId)) {
      throw new M8StoreError(
        'CORRUPT_RECORD',
        `Branch ${record.branchId} parent ${record.parentBranchId} is missing in world ${worldId}`,
      );
    }
  }
  return byBranch;
}

function buildDurableParts(
  state: M8WorldState,
  rawEvents: readonly unknown[],
  branch: { readonly branchId: string; readonly parentBranchId: string | null; readonly forkRevision: number | null },
): { readonly header: M8DurableHeaderV7; readonly history: M8PortableHistoryV7 } {
  const marker = rawEvents.find((event) => isRecord(event)
    && event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && event.eventFormatVersion === M8_EVENT_FORMAT_VERSION) as unknown as
    M8WorldUpgradedEvent | undefined;
  if (!marker || marker.type !== 'world_upgraded'
    || (marker as { readonly eventFormatVersion?: number }).eventFormatVersion !== M8_EVENT_FORMAT_VERSION) {
    throw new M8StoreError('INVALID_STATE', 'M8 durable history is missing its v8 upgrade marker');
  }
  const payload = marker.payload;
  const counts = Object.fromEntries(
    M8_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M8BudgetClass, number>;
  for (const event of rawEvents) {
    if (!isRecord(event) || event.monthIndex !== state.clock.monthIndex) continue;
    const budgetClass = event.budgetClass;
    if (typeof budgetClass === 'string' && (M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      counts[budgetClass as M8BudgetClass] += 1;
    }
  }
  const history = createM8PortableHistoryV7({
    formatVersion: M8_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: rawEvents as M8ArchiveEvent[],
  });
  const header = createM8DurableHeaderV7({
    worldId: state.worldId,
    formatVersion: M8_DURABLE_FORMAT_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    schemaVersion: M8_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin,
    contentVersion: M8_CONTENT_PACK_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: state.currentMonthEventCount,
    currentMonthBirthCount: state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: counts,
    branchId: branch.branchId,
    parentBranchId: branch.parentBranchId,
    forkRevision: branch.forkRevision,
  });
  return { header, history };
}

function validateStoredRecord(
  raw: unknown,
  expected: { readonly worldId: string; readonly branchId: string; readonly worldKey: string },
  branch?: M8BranchRecord,
): ValidatedRecord {
  const parsed = worldRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Stored M8 world record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data;
  if (record.worldId !== expected.worldId
    || record.branchId !== expected.branchId
    || record.worldKey !== expected.worldKey) {
    throw new Error('Stored M8 world record belongs to another world or branch');
  }
  let derivedKey: string;
  try {
    derivedKey = worldKeyOf(record.worldId, record.branchId);
  } catch {
    throw new Error('Stored M8 world record identity is invalid');
  }
  if (record.worldKey !== derivedKey) {
    throw new Error('Stored M8 world record worldKey does not match its identity');
  }
  if (branch !== undefined
    && (branch.worldKey !== record.worldKey
      || branch.worldId !== record.worldId
      || branch.branchId !== record.branchId)) {
    throw new Error('Stored M8 world record does not match its branch record');
  }
  const header = validateM8DurableHeaderV7(record.header);
  if (header.worldId !== record.worldId || header.branchId !== record.branchId) {
    throw new Error('Stored M8 header identity does not match its record');
  }
  if (header.revision !== record.revision || header.currentMonthIndex !== record.monthIndex) {
    throw new Error('Stored M8 header revision or month does not match its record');
  }
  if (branch !== undefined
    && (header.parentBranchId !== branch.parentBranchId || header.forkRevision !== branch.forkRevision)) {
    throw new Error('Stored M8 header branch fields do not match its branch record');
  }
  const history = validateM8PortableHistoryV7(record.history, { header });
  if (history.worldId !== record.worldId) {
    throw new Error('Stored M8 history belongs to another world');
  }
  const state = validateM8ArchiveState(record.state, history);
  if (state.worldId !== record.worldId
    || state.revision !== record.revision
    || state.clock.monthIndex !== record.monthIndex
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M8 state checksum or head metadata is invalid');
  }
  return {
    state,
    header,
    history,
    checksum: record.stateChecksum,
    savedAtEpochMs: record.savedAtEpochMs,
    revision: record.revision,
    monthIndex: record.monthIndex,
  };
}

function validateCheckpointRecord(
  raw: unknown,
  expected: { readonly worldId: string; readonly branchId: string; readonly worldKey: string },
  branch?: M8BranchRecord,
): ValidatedRecord & { readonly checkpointId: string } {
  const parsed = checkpointRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Stored M8 checkpoint record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data;
  if (record.checkpointId !== checkpointIdOf(expected.worldKey, record.revision)) {
    throw new Error('Stored M8 checkpoint id does not match its worldKey and revision');
  }
  const { checkpointId, ...inner } = record;
  const validated = validateStoredRecord(inner, expected, branch);
  return { ...validated, checkpointId };
}

function validateSnapshotRecord(
  raw: unknown,
  expected: { readonly worldId: string; readonly branchId: string },
  branch?: M8BranchRecord,
): M8SnapshotRecord {
  const parsed = snapshotRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Stored M8 snapshot record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data;
  if (record.worldId !== expected.worldId || record.branchId !== expected.branchId) {
    throw new Error('Stored M8 snapshot belongs to another world or branch');
  }
  let derivedKey: string;
  try {
    derivedKey = worldKeyOf(record.worldId, record.branchId);
  } catch {
    throw new Error('Stored M8 snapshot identity is invalid');
  }
  if (record.worldKey !== derivedKey) {
    throw new Error('Stored M8 snapshot worldKey does not match its identity');
  }
  if (record.snapshotId !== deriveStableId('snapshot', `${record.worldKey}|${record.revision}|${record.label}`)) {
    throw new Error('Stored M8 snapshot id does not match its worldKey, revision and label');
  }
  if (record.label !== record.label.trim()) {
    throw new Error('Stored M8 snapshot label must be trimmed');
  }
  const header = validateM8DurableHeaderV7(record.header);
  if (header.worldId !== record.worldId
    || header.branchId !== record.branchId
    || header.revision !== record.revision
    || header.currentMonthIndex !== record.monthIndex) {
    throw new Error('Stored M8 snapshot header does not match its record');
  }
  if (branch !== undefined
    && (header.parentBranchId !== branch.parentBranchId || header.forkRevision !== branch.forkRevision)) {
    throw new Error('Stored M8 snapshot header branch fields do not match its branch record');
  }
  const history = validateM8PortableHistoryV7(record.history, { header });
  if (history.worldId !== record.worldId) {
    throw new Error('Stored M8 snapshot history belongs to another world');
  }
  const state = validateM8ArchiveState(record.state, history);
  if (state.worldId !== record.worldId
    || state.revision !== record.revision
    || state.clock.monthIndex !== record.monthIndex
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M8 snapshot checksum or head metadata is invalid');
  }
  return {
    ...(record as unknown as M8SnapshotRecord),
    state,
    header,
    history,
  };
}

function worldRecordFromValidated(
  meta: {
    readonly worldKey: string;
    readonly worldId: string;
    readonly branchId: string;
    readonly savedAtEpochMs: number;
    readonly stateChecksum: string;
  },
  validated: ValidatedRecord,
): M8WorldRecord {
  return {
    worldKey: meta.worldKey,
    worldId: meta.worldId,
    branchId: meta.branchId,
    revision: validated.revision,
    monthIndex: validated.monthIndex,
    savedAtEpochMs: meta.savedAtEpochMs,
    state: validated.state,
    stateChecksum: meta.stateChecksum,
    header: validated.header,
    history: validated.history,
  };
}

function linkParent(
  rawParent: unknown,
  branch: M8BranchRecord,
): void {
  if (branch.parentBranchId === null) return;
  if (rawParent === undefined) {
    throw new M8StoreError('CORRUPT_RECORD', `Branch ${branch.branchId} parent ${branch.parentBranchId} is missing`);
  }
  const parent = parseBranchRecord(rawParent);
  if (parent.worldId !== branch.worldId || parent.branchId !== branch.parentBranchId) {
    throw new M8StoreError('CORRUPT_RECORD', 'Branch parent resolves to another world');
  }
}

class IndexedDbM8SaveStore implements M8SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M8SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    if (typeof options.now !== 'function') throw new Error('M8 save store requires an explicit now() clock');
    this.factory = factory;
    this.dbName = options.dbName ?? M8_INDEXEDDB_DATABASE_NAME;
    this.now = options.now;
  }

  private timestamp(): number {
    const value = this.now();
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('Save clock must return a non-negative integer');
    }
    return value;
  }

  private getDatabase(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.dbName, M8_INDEXEDDB_DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(WORLDS)) {
          database.createObjectStore(WORLDS, { keyPath: 'worldKey' });
        }
        if (!database.objectStoreNames.contains(CHECKPOINTS)) {
          const checkpoints = database.createObjectStore(CHECKPOINTS, { keyPath: 'checkpointId' });
          checkpoints.createIndex('worldKey', 'worldKey');
        }
        if (!database.objectStoreNames.contains(QUARANTINE)) {
          database.createObjectStore(QUARANTINE, { autoIncrement: true });
        }
        if (!database.objectStoreNames.contains(SNAPSHOTS)) {
          const snapshots = database.createObjectStore(SNAPSHOTS, { keyPath: 'snapshotId' });
          snapshots.createIndex('worldKey', 'worldKey');
        }
        if (!database.objectStoreNames.contains(BRANCHES)) {
          const branches = database.createObjectStore(BRANCHES, { keyPath: 'worldKey' });
          branches.createIndex('worldId', 'worldId');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open M8 IndexedDB'));
    });
    return this.database;
  }

  async save(
    rawState: M8WorldState,
    events: readonly unknown[],
    registry: ContentRegistry,
    options: M8SaveOptions,
  ): Promise<M8SaveOutcome> {
    requireM8Registry(registry);
    const worldKey = worldKeyOf(options.worldId, options.branchId);
    const parsed = M8_STATE_SCHEMA.safeParse(rawState);
    if (!parsed.success) {
      throw new M8StoreError('INVALID_STATE', `Cannot save an invalid M8 world state: ${issueText(parsed.error)}`);
    }
    const state = parsed.data as unknown as M8WorldState;
    if (state.worldId !== options.worldId) {
      throw new M8StoreError('INVALID_IDENTITY', 'M8 save worldId does not match state.worldId');
    }
    if (!Array.isArray(events)) {
      throw new M8StoreError('INVALID_STATE', 'M8 save events must be an array');
    }
    const savedAtEpochMs = this.timestamp();
    const database = await this.getDatabase();
    return withTransaction(database, [WORLDS, CHECKPOINTS, BRANCHES], 'readwrite', async (transaction) => {
      const worlds = transaction.objectStore(WORLDS);
      const checkpoints = transaction.objectStore(CHECKPOINTS);
      const branches = transaction.objectStore(BRANCHES);
      const rawExisting = await requestResult<unknown>(worlds.get(worldKey));
      const rawBranch = await requestResult<unknown>(branches.get(worldKey));
      let branch: M8BranchRecord;
      let newBranchRecord: M8BranchRecord | undefined;
      if (rawBranch === undefined) {
        if (rawExisting !== undefined) {
          throw new Error('Refusing to save over a damaged M8 branch record');
        }
        if (options.branchId !== M8_MAIN_BRANCH_ID) {
          throw new M8StoreError('BRANCH_NOT_FOUND', `No M8 branch record exists for ${worldKey}`);
        }
        const worldBranches = await requestResult<unknown[]>(branches.index('worldId').getAll(options.worldId));
        if (worldBranches.length > 0) {
          throw new Error('Refusing to create a main branch over existing M8 branches');
        }
        newBranchRecord = parseBranchRecord({
          worldKey,
          branchId: M8_MAIN_BRANCH_ID,
          worldId: options.worldId,
          parentBranchId: null,
          forkRevision: null,
          forkMonthIndex: null,
          label: M8_MAIN_BRANCH_LABEL,
          createdAtEpochMs: savedAtEpochMs,
          createdBy: state.origin.startsWith('migrated:') ? 'migrated' : 'new',
        });
        branch = newBranchRecord;
      } else {
        branch = parseBranchRecord(rawBranch);
        if (branch.worldId !== options.worldId || branch.branchId !== options.branchId) {
          throw new M8StoreError('CORRUPT_RECORD', 'Stored M8 branch record belongs to another world or branch');
        }
        if (branch.parentBranchId !== null) {
          const rawParent = await requestResult<unknown>(
            branches.get(worldKeyOf(branch.worldId, branch.parentBranchId)),
          );
          linkParent(rawParent, branch); // throws CORRUPT_RECORD when missing/cross-world
        }
      }
      const { header, history } = buildDurableParts(state, events, {
        branchId: branch.branchId,
        parentBranchId: branch.parentBranchId,
        forkRevision: branch.forkRevision,
      });
      const validatedHistory = validateM8PortableHistoryV7(history, { header });
      validateM8ArchiveState(state, validatedHistory);
      const expected = { worldId: options.worldId, branchId: options.branchId, worldKey };
      let checkpointCreated = false;
      if (rawExisting !== undefined) {
        let validatedExisting: ValidatedRecord;
        try {
          validatedExisting = validateStoredRecord(rawExisting, expected, branch);
        } catch (error) {
          throw new Error(
            `Refusing to save over a damaged M8 head: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        const currentRevision = validatedExisting.revision;
        if (options.expectedPreviousRevision !== currentRevision) {
          throw new M8SaveConflictError(options.expectedPreviousRevision, currentRevision);
        }
        const sameHead = validatedExisting.revision === state.revision
          && hashCanonical(validatedExisting.state) === hashCanonical(state);
        if (!sameHead) {
          const checkpoint: M8CheckpointRecord = {
            checkpointId: checkpointIdOf(worldKey, validatedExisting.revision),
            ...worldRecordFromValidated({
              worldKey,
              worldId: options.worldId,
              branchId: options.branchId,
              savedAtEpochMs: validatedExisting.savedAtEpochMs,
              stateChecksum: validatedExisting.checksum,
            }, validatedExisting),
          };
          await requestResult(checkpoints.put(checkpoint));
          checkpointCreated = true;
        }
      } else if (options.expectedPreviousRevision !== null) {
        throw new M8SaveConflictError(options.expectedPreviousRevision, null);
      }
      if (newBranchRecord !== undefined) {
        await requestResult(branches.put(newBranchRecord));
      }
      const record: M8WorldRecord = {
        worldKey,
        worldId: options.worldId,
        branchId: options.branchId,
        revision: state.revision,
        monthIndex: state.clock.monthIndex,
        savedAtEpochMs,
        state,
        stateChecksum: hashCanonical(state),
        header,
        history: validatedHistory,
      };
      await requestResult(worlds.put(record));
      const existingCheckpoints = await requestResult<unknown[]>(
        checkpoints.index('worldKey').getAll(worldKey),
      );
      const ordered = existingCheckpoints
        .filter(isRecord)
        .map((entry) => ({
          checkpointId: typeof entry.checkpointId === 'string' ? entry.checkpointId : '',
          revision: typeof entry.revision === 'number' ? entry.revision : -1,
        }))
        .sort((left, right) => right.revision - left.revision
          || compareStableIds(left.checkpointId, right.checkpointId));
      for (const stale of ordered.slice(M8_CHECKPOINTS_PER_BRANCH)) {
        if (stale.checkpointId.length > 0) {
          await requestResult(checkpoints.delete(stale.checkpointId));
        }
      }
      return {
        worldId: options.worldId,
        branchId: options.branchId,
        worldKey,
        revision: state.revision,
        checksum: record.stateChecksum,
        savedAtEpochMs,
        checkpointCreated,
      };
    });
  }

  async loadM8(worldId: string, branchId: string, registry: ContentRegistry): Promise<M8LoadResult> {
    requireM8Registry(registry);
    const worldKey = worldKeyOf(worldId, branchId);
    const expected = { worldId, branchId, worldKey };
    const database = await this.getDatabase();
    const snapshotData = await withTransaction(database, [WORLDS, CHECKPOINTS, BRANCHES], 'readonly', async (transaction) => {
      const worlds = transaction.objectStore(WORLDS);
      const checkpoints = transaction.objectStore(CHECKPOINTS);
      const branches = transaction.objectStore(BRANCHES);
      const rawHead = await requestResult<unknown>(worlds.get(worldKey));
      const rawCheckpoints = await requestResult<unknown[]>(
        checkpoints.index('worldKey').getAll(worldKey),
      );
      const rawBranch = await requestResult<unknown>(branches.get(worldKey));
      let rawParent: unknown;
      let parentKey: string | null;
      if (isRecord(rawBranch) && typeof rawBranch.parentBranchId === 'string') {
        try {
          parentKey = worldKeyOf(worldId, rawBranch.parentBranchId);
        } catch {
          parentKey = null;
        }
        if (parentKey !== null) {
          rawParent = await requestResult<unknown>(branches.get(parentKey));
        }
      }
      return { rawHead, rawCheckpoints, rawBranch, rawParent };
    });

    const { rawHead, rawCheckpoints, rawBranch, rawParent } = snapshotData;
    if (rawHead === undefined && rawCheckpoints.length === 0) {
      return { status: 'empty' };
    }
    const problems: string[] = [];
    let branch: M8BranchRecord | undefined;
    if (rawBranch === undefined) {
      problems.push(`branch: branch record ${worldKey} is missing`);
    } else {
      try {
        branch = parseBranchRecord(rawBranch);
        if (branch.worldId !== worldId || branch.branchId !== branchId) {
          throw new Error('branch record belongs to another world or branch');
        }
        if (branch.parentBranchId !== null) {
          linkParent(rawParent, branch);
        }
      } catch (error) {
        problems.push(`branch: ${error instanceof Error ? error.message : String(error)}`);
        branch = undefined;
      }
    }

    if (branch !== undefined && rawHead !== undefined) {
      try {
        const validated = validateStoredRecord(rawHead, expected, branch);
        return {
          status: 'loaded',
          worldKey,
          worldId,
          branchId,
          revision: validated.revision,
          monthIndex: validated.monthIndex,
          state: validated.state,
          header: validated.header,
          history: validated.history,
          checksum: validated.checksum,
          savedAtEpochMs: validated.savedAtEpochMs,
        };
      } catch (error) {
        problems.push(`head: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const ordered = rawCheckpoints
      .filter((entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.worldKey === worldKey)
      .sort((left, right) => Number(right.revision ?? -1) - Number(left.revision ?? -1));
    for (const rawCheckpoint of ordered) {
      let validated: ValidatedRecord & { readonly checkpointId: string };
      try {
        if (branch === undefined) throw new Error('no valid branch record is available');
        validated = validateCheckpointRecord(rawCheckpoint, expected, branch);
      } catch (error) {
        problems.push(`checkpoint: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      const recoveredRecord = worldRecordFromValidated({
        worldKey,
        worldId,
        branchId,
        savedAtEpochMs: validated.savedAtEpochMs,
        stateChecksum: validated.checksum,
      }, validated);
      const quarantined = rawHead !== undefined;
      if (quarantined) {
        const quarantinedAtEpochMs = this.timestamp();
        await withTransaction(database, [WORLDS, QUARANTINE], 'readwrite', async (transaction) => {
          await requestResult(transaction.objectStore(QUARANTINE).add({
            worldKey,
            worldId,
            branchId,
            reason: problems.join('; '),
            record: rawHead,
            quarantinedAtEpochMs,
          }));
          await requestResult(transaction.objectStore(WORLDS).put(recoveredRecord));
        });
      } else {
        await withTransaction(database, WORLDS, 'readwrite', async (transaction) => {
          await requestResult(transaction.objectStore(WORLDS).put(recoveredRecord));
        });
      }
      return {
        status: 'recovered',
        worldKey,
        worldId,
        branchId,
        revision: validated.revision,
        monthIndex: validated.monthIndex,
        state: validated.state,
        header: validated.header,
        history: validated.history,
        checksum: validated.checksum,
        savedAtEpochMs: validated.savedAtEpochMs,
        quarantined,
      };
    }
    return {
      status: 'corrupt',
      worldKey,
      worldId,
      branchId,
      problems: problems.length > 0 ? problems : ['no valid M8 head or checkpoint exists'],
    };
  }

  async readArchivedEvents(
    worldId: string,
    branchId: string,
    registry: ContentRegistry,
  ): Promise<readonly M8ArchiveEvent[]> {
    const loaded = await this.loadM8(worldId, branchId, registry);
    if (loaded.status === 'empty') return [];
    if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.history.events;
    throw new Error(`Cannot read the M8 durable archive: ${loaded.problems.join('; ')}`);
  }

  async listStored(registry: ContentRegistry): Promise<M8WorldListItem[]> {
    requireM8Registry(registry);
    const database = await this.getDatabase();
    const raw = await withTransaction(database, [WORLDS, BRANCHES], 'readonly', async (transaction) => {
      const rawWorlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
      const rawBranches = await requestResult<unknown[]>(transaction.objectStore(BRANCHES).getAll());
      return { rawWorlds, rawBranches };
    });
    const branchByKey = new Map<string, M8BranchRecord>();
    for (const rawBranch of raw.rawBranches) {
      try {
        const branch = parseBranchRecord(rawBranch);
        branchByKey.set(branch.worldKey, branch);
      } catch {
        // A malformed branch record only affects compatibility of its world record.
      }
    }
    const items: M8WorldListItem[] = [];
    for (const rawWorld of raw.rawWorlds) {
      const parsed = worldRecordSchema.safeParse(rawWorld);
      if (!parsed.success) {
        if (isRecord(rawWorld) && typeof rawWorld.worldKey === 'string') {
          items.push({
            worldKey: rawWorld.worldKey,
            worldId: typeof rawWorld.worldId === 'string' ? rawWorld.worldId : '',
            branchId: typeof rawWorld.branchId === 'string' ? rawWorld.branchId : '',
            revision: Number.isInteger(rawWorld.revision) ? rawWorld.revision as number : 0,
            monthIndex: Number.isInteger(rawWorld.monthIndex) ? rawWorld.monthIndex as number : 0,
            savedAtEpochMs: Number.isInteger(rawWorld.savedAtEpochMs) ? rawWorld.savedAtEpochMs as number : 0,
            compatibility: 'corrupt',
          });
        }
        continue;
      }
      const record = parsed.data;
      let compatibility: 'current' | 'corrupt' = 'current';
      try {
        const branch = branchByKey.get(record.worldKey);
        if (branch === undefined) throw new Error('branch record is missing');
        validateStoredRecord(record, {
          worldId: record.worldId,
          branchId: record.branchId,
          worldKey: record.worldKey,
        }, branch);
      } catch {
        compatibility = 'corrupt';
      }
      items.push({
        worldKey: record.worldKey,
        worldId: record.worldId,
        branchId: record.branchId,
        revision: record.revision,
        monthIndex: record.monthIndex,
        savedAtEpochMs: record.savedAtEpochMs,
        compatibility,
      });
    }
    return items.sort((left, right) => compareStableIds(left.worldKey, right.worldKey));
  }

  async importPortable(bytes: Uint8Array, registry: ContentRegistry): Promise<M8ImportOutcome> {
    requireM8Registry(registry);
    const decoded = await decodeM8PortableArchive(bytes);
    const parsed = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
    if (parsed.kind === 'legacy-m7') {
      const migration = migrateM7PortableWorldToM8(parsed.text, { registry });
      const outcome = await this.commitM8Migration(migration, migration.sourceWorldId, 'import');
      return {
        worldId: outcome.worldId,
        worldKey: outcome.worldKey,
        branchId: outcome.branchId,
        revision: outcome.state.revision,
        monthIndex: outcome.state.clock.monthIndex,
        checksum: hashCanonical(outcome.state),
        savedAtEpochMs: this.timestamp(),
        createdBy: 'migrated',
        legacy: true,
      };
    }
    const archive = parsed.archive;
    const state = archive.state;
    const worldId = state.worldId;
    const worldKey = worldKeyOf(worldId, M8_MAIN_BRANCH_ID);
    const savedAtEpochMs = this.timestamp();
    const rawLabel = archive.branch.label.trim();
    const label = rawLabel.length > 0 ? rawLabel : M8_MAIN_BRANCH_LABEL;
    const parsedLabel = parseLabel(label);
    const { header, history } = buildDurableParts(state, archive.objectiveHistory.events, {
      branchId: M8_MAIN_BRANCH_ID,
      parentBranchId: null,
      forkRevision: null,
    });
    const validatedHistory = validateM8PortableHistoryV7(history, { header });
    validateM8ArchiveState(state, validatedHistory);
    const branchRecord = parseBranchRecord({
      worldKey,
      branchId: M8_MAIN_BRANCH_ID,
      worldId,
      parentBranchId: null,
      forkRevision: null,
      forkMonthIndex: null,
      label: parsedLabel,
      createdAtEpochMs: savedAtEpochMs,
      createdBy: 'import',
    });
    const record: M8WorldRecord = {
      worldKey,
      worldId,
      branchId: M8_MAIN_BRANCH_ID,
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      savedAtEpochMs,
      state,
      stateChecksum: hashCanonical(state),
      header,
      history: validatedHistory,
    };
    validateStoredRecord(record, { worldId, branchId: M8_MAIN_BRANCH_ID, worldKey }, branchRecord);
    const database = await this.getDatabase();
    await withTransaction(database, [WORLDS, BRANCHES], 'readwrite', async (transaction) => {
      const worlds = transaction.objectStore(WORLDS);
      const branches = transaction.objectStore(BRANCHES);
      const existingBranches = await requestResult<unknown[]>(
        branches.index('worldId').getAll(worldId),
      );
      const existingWorld = await requestResult<unknown>(worlds.get(worldKey));
      if (existingExisting(existingWorld, existingBranches)) {
        throw new M8StoreError('WORLD_ALREADY_EXISTS', `M8 world ${worldId} already exists`);
      }
      await requestResult(branches.put(branchRecord));
      await requestResult(worlds.put(record));
    });
    return {
      worldId,
      worldKey,
      branchId: M8_MAIN_BRANCH_ID,
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      checksum: record.stateChecksum,
      savedAtEpochMs,
      createdBy: 'import',
      legacy: false,
    };
  }

  async migrateStored(
    sourceWorldId: string,
    registry: ContentRegistry = createM8ContentRegistry(),
  ): Promise<M8StoredMigrationOutcome> {
    requireM8Registry(registry);
    const m7Store = openM7SaveStore({ indexedDB: this.factory, now: () => this.now() });
    try {
      const loaded = await m7Store.loadM7(sourceWorldId, registry);
      if (loaded.status !== 'loaded') {
        throw new Error(`No stored M7 world exists for ${sourceWorldId} (${loaded.status})`);
      }
      const migration = migrateM7WorldToM8(loaded.state, loaded.history.events, { registry });
      return await this.commitM8Migration(migration, sourceWorldId, 'migrate');
    } finally {
      m7Store.close();
    }
  }

  private async commitM8Migration(
    migration: M8MigrationResult,
    sourceWorldId: string,
    mode: 'migrate' | 'import',
  ): Promise<M8StoredMigrationOutcome> {
    const state = migration.state;
    const worldId = state.worldId;
    const worldKey = worldKeyOf(worldId, M8_MAIN_BRANCH_ID);
    const savedAtEpochMs = this.timestamp();
    const branchRecord = parseBranchRecord({
      worldKey,
      branchId: M8_MAIN_BRANCH_ID,
      worldId,
      parentBranchId: null,
      forkRevision: null,
      forkMonthIndex: null,
      label: M8_MAIN_BRANCH_LABEL,
      createdAtEpochMs: savedAtEpochMs,
      createdBy: 'migrated',
    });
    const record: M8WorldRecord = {
      worldKey,
      worldId,
      branchId: M8_MAIN_BRANCH_ID,
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      savedAtEpochMs,
      state,
      stateChecksum: hashCanonical(state),
      header: migration.header,
      history: migration.history,
    };
    validateStoredRecord(record, { worldId, branchId: M8_MAIN_BRANCH_ID, worldKey }, branchRecord);
    const database = await this.getDatabase();
    return withTransaction(database, [WORLDS, BRANCHES], 'readwrite', async (transaction) => {
      const worlds = transaction.objectStore(WORLDS);
      const branches = transaction.objectStore(BRANCHES);
      const rawTarget = await requestResult<unknown>(worlds.get(worldKey));
      const rawBranch = await requestResult<unknown>(branches.get(worldKey));
      if (mode === 'import') {
        const existingBranches = await requestResult<unknown[]>(
          branches.index('worldId').getAll(worldId),
        );
        if (existingExisting(rawTarget, existingBranches)) {
          throw new M8StoreError('WORLD_ALREADY_EXISTS', `M8 world ${worldId} already exists`);
        }
      }
      if (rawTarget !== undefined) {
        let existing: ValidatedRecord;
        let existingBranch: M8BranchRecord;
        try {
          if (rawBranch === undefined) throw new Error('branch record is missing');
          existingBranch = parseBranchRecord(rawBranch);
          if (existingBranch.worldId !== worldId || existingBranch.branchId !== M8_MAIN_BRANCH_ID) {
            throw new Error('branch record belongs to another identity');
          }
          existing = validateStoredRecord(rawTarget, {
            worldId,
            branchId: M8_MAIN_BRANCH_ID,
            worldKey,
          }, existingBranch);
        } catch (error) {
          throw new M8MigrationConflictError(
            sourceWorldId,
            `the stored target is damaged (${error instanceof Error ? error.message : String(error)})`,
          );
        }
        if (existing.header.migrationId !== migration.migrationId
          || existing.header.sourceWorldId !== sourceWorldId
          || existing.header.sourceHistoryDigest !== migration.sourceHistoryDigest) {
          throw new M8MigrationConflictError(sourceWorldId, 'the stored target does not carry this migration identity');
        }
        const existingMarker = existing.history.events.find((event) =>
          event.sequence === existing.header.worldUpgradedSequence
          && event.type === 'world_upgraded'
          && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION) as
          unknown as M8WorldUpgradedEvent | undefined;
        return {
          worldId,
          worldKey,
          branchId: M8_MAIN_BRANCH_ID,
          state: existing.state,
          header: existing.header,
          history: existing.history,
          marker: existingMarker ?? migration.marker,
          alreadyMigrated: true,
          migrationId: migration.migrationId,
          sourceHistoryDigest: migration.sourceHistoryDigest,
          sourceWorldId,
        };
      }
      if (rawBranch !== undefined) {
        throw new M8MigrationConflictError(sourceWorldId, 'a branch record already exists for this target');
      }
      const allWorlds = await requestResult<unknown[]>(worlds.getAll());
      for (const other of allWorlds) {
        if (!isRecord(other) || !isRecord(other.header)) continue;
        if (other.header.sourceWorldId === sourceWorldId
          && other.header.migrationId !== migration.migrationId) {
          throw new M8MigrationConflictError(sourceWorldId, 'the source world already has a different migration');
        }
      }
      await requestResult(branches.put(branchRecord));
      await requestResult(worlds.put(record));
      return {
        worldId,
        worldKey,
        branchId: M8_MAIN_BRANCH_ID,
        state,
        header: migration.header,
        history: migration.history,
        marker: migration.marker,
        alreadyMigrated: false,
        migrationId: migration.migrationId,
        sourceHistoryDigest: migration.sourceHistoryDigest,
        sourceWorldId,
      };
    });
  }

  async createBranch(input: M8CreateBranchInput): Promise<M8BranchRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const sourceBranchId = requireIdentityPart(input.branchId, 'branchId');
    const label = parseLabel(input.label);
    const sourceWorldKey = worldKeyOf(worldId, sourceBranchId);
    const from = input.from;
    if (from !== 'head' && !(isRecord(from) && typeof from.snapshotId === 'string' && from.snapshotId.length > 0)) {
      throw new M8StoreError('BRANCH_SOURCE_INVALID', 'M8 branch source must be head or { snapshotId }');
    }
    const database = await this.getDatabase();
    return withTransaction(database, [BRANCHES, WORLDS, SNAPSHOTS], 'readwrite', async (transaction) => {
      const branches = transaction.objectStore(BRANCHES);
      const worlds = transaction.objectStore(WORLDS);
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const allBranches = validateBranchSet(
        worldId,
        await requestResult<unknown[]>(branches.index('worldId').getAll(worldId)),
      );
      const sourceBranch = allBranches.get(sourceBranchId);
      if (sourceBranch === undefined) {
        throw new M8StoreError('BRANCH_SOURCE_INVALID', `Source branch ${sourceWorldKey} does not exist`);
      }
      let sourceState: M8WorldState;
      let sourceHeader: M8DurableHeaderV7;
      let sourceHistory: M8PortableHistoryV7;
      let sourceChecksum: string;
      let sourceRevision: number;
      let sourceMonthIndex: number;
      if (from === 'head') {
        let validated: ValidatedRecord;
        try {
          const rawHead = await requestResult<unknown>(worlds.get(sourceWorldKey));
          if (rawHead === undefined) throw new Error('source branch head is missing');
          validated = validateStoredRecord(rawHead, {
            worldId,
            branchId: sourceBranchId,
            worldKey: sourceWorldKey,
          }, sourceBranch);
        } catch (error) {
          throw new M8StoreError(
            'BRANCH_SOURCE_INVALID',
            `Source branch head cannot be used: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        sourceState = validated.state;
        sourceHeader = validated.header;
        sourceHistory = validated.history;
        sourceChecksum = validated.checksum;
        sourceRevision = validated.revision;
        sourceMonthIndex = validated.monthIndex;
      } else {
        const snapshotId = (from as { readonly snapshotId: string }).snapshotId;
        const rawSnapshot = await requestResult<unknown>(snapshots.get(snapshotId));
        if (!isRecord(rawSnapshot)) {
          throw new M8StoreError('SNAPSHOT_NOT_FOUND', `No M8 snapshot exists for ${snapshotId}`);
        }
        if (rawSnapshot.worldId !== worldId || rawSnapshot.branchId !== sourceBranchId) {
          throw new M8StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${snapshotId} belongs to another world or branch`);
        }
        let validated: M8SnapshotRecord;
        try {
          validated = validateSnapshotRecord(rawSnapshot, { worldId, branchId: sourceBranchId }, sourceBranch);
        } catch (error) {
          throw new M8StoreError(
            'SNAPSHOT_CORRUPT',
            `Snapshot ${snapshotId} cannot be used: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        sourceState = validated.state;
        sourceHeader = validated.header;
        sourceHistory = validated.history;
        sourceChecksum = validated.stateChecksum;
        sourceRevision = validated.revision;
        sourceMonthIndex = validated.monthIndex;
      }
      if ([...allBranches.values()].some((branch) => branch.label === label)) {
        throw new M8StoreError('BRANCH_NAME_TAKEN', `Branch label ${label} is already used in world ${worldId}`);
      }
      const newBranchId = deriveStableId('branch', canonicalJson([worldId, label]));
      if (allBranches.has(newBranchId)) {
        throw new M8StoreError('BRANCH_NAME_TAKEN', `Branch id ${newBranchId} already exists in world ${worldId}`);
      }
      if (allBranches.size >= M8_MAX_BRANCHES_PER_WORLD) {
        throw new M8StoreError('BRANCH_LIMIT', `World ${worldId} already has ${M8_MAX_BRANCHES_PER_WORLD} branches`);
      }
      const newWorldKey = worldKeyOf(worldId, newBranchId);
      const createdAtEpochMs = this.timestamp();
      const newBranchRecord = parseBranchRecord({
        worldKey: newWorldKey,
        branchId: newBranchId,
        worldId,
        parentBranchId: sourceBranchId,
        forkRevision: sourceRevision,
        forkMonthIndex: sourceMonthIndex,
        label,
        createdAtEpochMs,
        createdBy: 'branch',
      });
      const sourceHeaderBody = { ...(sourceHeader as unknown as Record<string, unknown>) };
      delete sourceHeaderBody.checksum;
      let newHeader: M8DurableHeaderV7;
      let newRecord: M8WorldRecord;
      try {
        newHeader = createM8DurableHeaderV7({
          ...(sourceHeaderBody as unknown as Omit<M8DurableHeaderV7, 'checksum'>),
          branchId: newBranchId,
          parentBranchId: sourceBranchId,
          forkRevision: sourceRevision,
        });
        newRecord = {
          worldKey: newWorldKey,
          worldId,
          branchId: newBranchId,
          revision: sourceRevision,
          monthIndex: sourceMonthIndex,
          savedAtEpochMs: createdAtEpochMs,
          state: sourceState,
          stateChecksum: sourceChecksum,
          header: newHeader,
          history: sourceHistory,
        };
        validateStoredRecord(newRecord, {
          worldId,
          branchId: newBranchId,
          worldKey: newWorldKey,
        }, newBranchRecord);
      } catch (error) {
        throw new M8StoreError(
          'BRANCH_SOURCE_INVALID',
          `Branch copy failed validation: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await requestResult(branches.put(newBranchRecord));
      await requestResult(worlds.put(newRecord));
      return newBranchRecord;
    });
  }

  async listBranches(worldId: string): Promise<M8BranchListItem[]> {
    requireIdentityPart(worldId, 'worldId');
    const database = await this.getDatabase();
    const { branchRecords, worldRecords } = await withTransaction(database, [BRANCHES, WORLDS], 'readonly', async (transaction) => {
      const rawBranches = await requestResult<unknown[]>(
        transaction.objectStore(BRANCHES).index('worldId').getAll(worldId),
      );
      const rawWorlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
      return { branchRecords: rawBranches, worldRecords: rawWorlds };
    });
    const byBranch = validateBranchSet(worldId, branchRecords);
    const worldsByKey = new Map<string, unknown>();
    for (const raw of worldRecords) {
      if (isRecord(raw) && typeof raw.worldKey === 'string') worldsByKey.set(raw.worldKey, raw);
    }
    const items: M8BranchListItem[] = [];
    for (const branch of byBranch.values()) {
      const rawHead = worldsByKey.get(branch.worldKey);
      let revision: number | null = null;
      let monthIndex: number | null = null;
      let savedAtEpochMs: number | null = null;
      let compatibility: 'current' | 'corrupt' | 'missing' = 'missing';
      if (rawHead !== undefined) {
        compatibility = 'corrupt';
        const parsed = worldRecordSchema.safeParse(rawHead);
        if (parsed.success) {
          const record = parsed.data;
          revision = record.revision;
          monthIndex = record.monthIndex;
          savedAtEpochMs = record.savedAtEpochMs;
          try {
            validateStoredRecord(record, {
              worldId,
              branchId: branch.branchId,
              worldKey: branch.worldKey,
            }, branch);
            compatibility = 'current';
          } catch {
            compatibility = 'corrupt';
          }
        } else if (isRecord(rawHead)) {
          revision = Number.isInteger(rawHead.revision) ? rawHead.revision as number : null;
          monthIndex = Number.isInteger(rawHead.monthIndex) ? rawHead.monthIndex as number : null;
          savedAtEpochMs = Number.isInteger(rawHead.savedAtEpochMs) ? rawHead.savedAtEpochMs as number : null;
        }
      }
      items.push({
        ...branch,
        revision,
        monthIndex,
        savedAtEpochMs,
        compatibility,
      });
    }
    return items.sort((left, right) => {
      if (left.branchId === M8_MAIN_BRANCH_ID) return -1;
      if (right.branchId === M8_MAIN_BRANCH_ID) return 1;
      return compareStableIds(left.branchId, right.branchId);
    });
  }

  async renameBranch(input: M8RenameBranchInput): Promise<M8BranchRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const label = parseLabel(input.label);
    const worldKey = worldKeyOf(worldId, branchId);
    const database = await this.getDatabase();
    return withTransaction(database, BRANCHES, 'readwrite', async (transaction) => {
      const branches = transaction.objectStore(BRANCHES);
      const byBranch = validateBranchSet(
        worldId,
        await requestResult<unknown[]>(branches.index('worldId').getAll(worldId)),
      );
      const own = byBranch.get(branchId);
      if (own === undefined) {
        throw new M8StoreError('BRANCH_NOT_FOUND', `No M8 branch exists for ${worldKey}`);
      }
      if ([...byBranch.values()].some((branch) => branch.branchId !== branchId && branch.label === label)) {
        throw new M8StoreError('BRANCH_NAME_TAKEN', `Branch label ${label} is already used in world ${worldId}`);
      }
      if (own.label === label) return own;
      const renamed = parseBranchRecord({ ...own, label });
      await requestResult(branches.put(renamed));
      return renamed;
    });
  }

  async deleteBranch(input: M8DeleteBranchInput): Promise<void> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    if (branchId === M8_MAIN_BRANCH_ID) {
      throw new M8StoreError('BRANCH_CANNOT_DELETE_MAIN', 'The main branch cannot be deleted');
    }
    const worldKey = worldKeyOf(worldId, branchId);
    const database = await this.getDatabase();
    await withTransaction(database, [BRANCHES, WORLDS, CHECKPOINTS, SNAPSHOTS], 'readwrite', async (transaction) => {
      const branches = transaction.objectStore(BRANCHES);
      const worlds = transaction.objectStore(WORLDS);
      const checkpoints = transaction.objectStore(CHECKPOINTS);
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const rawBranch = await requestResult<unknown>(branches.get(worldKey));
      if (rawBranch === undefined) {
        throw new M8StoreError('BRANCH_NOT_FOUND', `No M8 branch exists for ${worldKey}`);
      }
      const branch = parseBranchRecord(rawBranch);
      if (branch.worldId !== worldId || branch.branchId !== branchId) {
        throw new M8StoreError('CORRUPT_RECORD', 'Stored M8 branch record belongs to another world or branch');
      }
      const worldBranches = await requestResult<unknown[]>(branches.index('worldId').getAll(worldId));
      for (const raw of worldBranches) {
        if (isRecord(raw) && raw.worldId === worldId && raw.parentBranchId === branchId) {
          throw new M8StoreError(
            'BRANCH_HAS_CHILDREN',
            `Branch ${branchId} still has child branches in world ${worldId}`,
          );
        }
      }
      const rawCheckpoints = await requestResult<unknown[]>(
        checkpoints.index('worldKey').getAll(worldKey),
      );
      const rawSnapshots = await requestResult<unknown[]>(
        snapshots.index('worldKey').getAll(worldKey),
      );
      await requestResult(worlds.delete(worldKey));
      for (const raw of rawCheckpoints) {
        if (!isRecord(raw) || typeof raw.checkpointId !== 'string') {
          throw new M8StoreError('CORRUPT_RECORD', 'Stored M8 checkpoint record is malformed');
        }
        await requestResult(checkpoints.delete(raw.checkpointId));
      }
      for (const raw of rawSnapshots) {
        if (!isRecord(raw) || typeof raw.snapshotId !== 'string') {
          throw new M8StoreError('CORRUPT_RECORD', 'Stored M8 snapshot record is malformed');
        }
        await requestResult(snapshots.delete(raw.snapshotId));
      }
      await requestResult(branches.delete(worldKey));
    });
  }

  async createSnapshot(input: M8CreateSnapshotInput): Promise<M8SnapshotRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const label = parseLabel(input.label);
    const worldKey = worldKeyOf(worldId, branchId);
    const database = await this.getDatabase();
    return withTransaction(database, [SNAPSHOTS, WORLDS, BRANCHES], 'readwrite', async (transaction) => {
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const worlds = transaction.objectStore(WORLDS);
      const branches = transaction.objectStore(BRANCHES);
      const byBranch = validateBranchSet(
        worldId,
        await requestResult<unknown[]>(branches.index('worldId').getAll(worldId)),
      );
      const branch = byBranch.get(branchId);
      if (branch === undefined) {
        throw new M8StoreError('BRANCH_SOURCE_INVALID', `No M8 branch exists for ${worldKey}`);
      }
      let head: ValidatedRecord;
      try {
        const rawHead = await requestResult<unknown>(worlds.get(worldKey));
        if (rawHead === undefined) throw new Error('branch head is missing');
        head = validateStoredRecord(rawHead, { worldId, branchId, worldKey }, branch);
      } catch (error) {
        throw new M8StoreError(
          'BRANCH_SOURCE_INVALID',
          `Branch head cannot be snapshotted: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const snapshotId = deriveStableId('snapshot', `${worldKey}|${head.revision}|${label}`);
      const rawExisting = await requestResult<unknown>(snapshots.get(snapshotId));
      if (rawExisting !== undefined) {
        try {
          return validateSnapshotRecord(rawExisting, { worldId, branchId }, branch);
        } catch (error) {
          throw new M8StoreError(
            'SNAPSHOT_CORRUPT',
            `Existing snapshot ${snapshotId} is damaged: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const existingForBranch = await requestResult<unknown[]>(
        snapshots.index('worldKey').getAll(worldKey),
      );
      if (existingForBranch.length >= M8_MAX_SNAPSHOTS_PER_BRANCH) {
        throw new M8StoreError(
          'SNAPSHOT_LIMIT',
          `Branch ${worldKey} already has ${M8_MAX_SNAPSHOTS_PER_BRANCH} snapshots`,
        );
      }
      const createdAtEpochMs = this.timestamp();
      const record = {
        snapshotId,
        worldKey,
        worldId,
        branchId,
        label,
        createdAtEpochMs,
        revision: head.revision,
        monthIndex: head.monthIndex,
        state: head.state,
        stateChecksum: head.checksum,
        header: head.header,
        history: head.history,
      };
      let validated: M8SnapshotRecord;
      try {
        validated = validateSnapshotRecord(record, { worldId, branchId }, branch);
      } catch (error) {
        throw new M8StoreError(
          'SNAPSHOT_CORRUPT',
          `Snapshot record failed validation: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await requestResult(snapshots.put(validated));
      return validated;
    });
  }

  async listSnapshots(input: M8ListSnapshotsInput): Promise<M8SnapshotSummary[]> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const worldKey = worldKeyOf(worldId, branchId);
    const database = await this.getDatabase();
    const rawSnapshots = await withTransaction(database, SNAPSHOTS, 'readonly', async (transaction) => {
      const snapshots = transaction.objectStore(SNAPSHOTS);
      return requestResult<unknown[]>(snapshots.index('worldKey').getAll(worldKey));
    });
    const summaries: M8SnapshotSummary[] = [];
    for (const raw of rawSnapshots) {
      if (!isRecord(raw)
        || raw.worldId !== worldId
        || raw.branchId !== branchId
        || raw.worldKey !== worldKey
        || typeof raw.snapshotId !== 'string'
        || typeof raw.label !== 'string'
        || typeof raw.stateChecksum !== 'string'
        || typeof raw.createdAtEpochMs !== 'number'
        || typeof raw.revision !== 'number'
        || typeof raw.monthIndex !== 'number') {
        throw new M8StoreError('CORRUPT_RECORD', `Stored M8 snapshot for ${worldKey} is malformed or misplaced`);
      }
      summaries.push({
        snapshotId: raw.snapshotId,
        worldKey,
        worldId,
        branchId,
        label: raw.label,
        createdAtEpochMs: raw.createdAtEpochMs,
        revision: raw.revision,
        monthIndex: raw.monthIndex,
        stateChecksum: raw.stateChecksum,
      });
    }
    return summaries.sort((left, right) =>
      right.createdAtEpochMs - left.createdAtEpochMs
      || compareStableIds(left.snapshotId, right.snapshotId));
  }

  async deleteSnapshot(input: M8DeleteSnapshotInput): Promise<void> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const worldKey = worldKeyOf(worldId, branchId);
    if (typeof input.snapshotId !== 'string' || input.snapshotId.length === 0) {
      throw new M8StoreError('SNAPSHOT_NOT_FOUND', 'M8 snapshot id is missing');
    }
    const database = await this.getDatabase();
    await withTransaction(database, SNAPSHOTS, 'readwrite', async (transaction) => {
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const raw = await requestResult<unknown>(snapshots.get(input.snapshotId));
      if (!isRecord(raw)) {
        throw new M8StoreError('SNAPSHOT_NOT_FOUND', `No M8 snapshot exists for ${input.snapshotId}`);
      }
      if (raw.worldId !== worldId || raw.branchId !== branchId) {
        throw new M8StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${input.snapshotId} belongs to another world or branch`);
      }
      if (raw.worldKey !== worldKey) {
        throw new M8StoreError('SNAPSHOT_CORRUPT', `Snapshot ${input.snapshotId} worldKey does not match its identity`);
      }
      await requestResult(snapshots.delete(input.snapshotId));
    });
  }

  async restoreSnapshot(input: M8RestoreSnapshotInput): Promise<M8BranchRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const worldKey = worldKeyOf(worldId, branchId);
    if (typeof input.snapshotId !== 'string' || input.snapshotId.length === 0) {
      throw new M8StoreError('SNAPSHOT_NOT_FOUND', 'M8 snapshot id is missing');
    }
    const parsedLabel = parseLabel(input.label);
    const database = await this.getDatabase();
    const raw = await withTransaction(database, SNAPSHOTS, 'readonly', async (transaction) =>
      requestResult<unknown>(transaction.objectStore(SNAPSHOTS).get(input.snapshotId)));
    if (!isRecord(raw)) {
      throw new M8StoreError('SNAPSHOT_NOT_FOUND', `No M8 snapshot exists for ${input.snapshotId}`);
    }
    if (raw.worldId !== worldId || raw.branchId !== branchId) {
      throw new M8StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${input.snapshotId} belongs to another world or branch`);
    }
    if (raw.worldKey !== worldKey) {
      throw new M8StoreError('SNAPSHOT_CORRUPT', `Snapshot ${input.snapshotId} worldKey does not match its identity`);
    }
    return this.createBranch({
      worldId,
      branchId,
      label: parsedLabel,
      from: { snapshotId: input.snapshotId },
    });
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

function existingExisting(existingWorld: unknown, existingBranches: readonly unknown[]): boolean {
  return existingWorld !== undefined || existingBranches.length > 0;
}

export interface M8SaveStore {
  save(
    state: M8WorldState,
    events: readonly unknown[],
    registry: ContentRegistry,
    options: M8SaveOptions,
  ): Promise<M8SaveOutcome>;
  loadM8(worldId: string, branchId: string, registry: ContentRegistry): Promise<M8LoadResult>;
  readArchivedEvents(worldId: string, branchId: string, registry: ContentRegistry): Promise<readonly M8ArchiveEvent[]>;
  listStored(registry: ContentRegistry): Promise<M8WorldListItem[]>;
  importPortable(bytes: Uint8Array, registry: ContentRegistry): Promise<M8ImportOutcome>;
  migrateStored(sourceWorldId: string, registry?: ContentRegistry): Promise<M8StoredMigrationOutcome>;
  createBranch(input: M8CreateBranchInput): Promise<M8BranchRecord>;
  listBranches(worldId: string): Promise<M8BranchListItem[]>;
  renameBranch(input: M8RenameBranchInput): Promise<M8BranchRecord>;
  deleteBranch(input: M8DeleteBranchInput): Promise<void>;
  createSnapshot(input: M8CreateSnapshotInput): Promise<M8SnapshotRecord>;
  listSnapshots(input: M8ListSnapshotsInput): Promise<M8SnapshotSummary[]>;
  deleteSnapshot(input: M8DeleteSnapshotInput): Promise<void>;
  restoreSnapshot(input: M8RestoreSnapshotInput): Promise<M8BranchRecord>;
  close(): void;
}

export function openM8SaveStore(options: M8SaveStoreOptions): M8SaveStore {
  return new IndexedDbM8SaveStore(options);
}
