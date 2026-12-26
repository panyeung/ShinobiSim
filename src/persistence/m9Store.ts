import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, canonicalJson, hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { createM8ContentRegistry } from '../simulation/core/m8Content';
import {
  createM9ContentRegistry,
  m9Content,
  M9_FROZEN_BASE_PACK_IDS,
  M9_STANDARD_SCENARIO_ID,
} from '../simulation/core/m9Content';
import { createM9WorldStateSchema } from '../simulation/core/m9State';
import {
  M9_CHECKPOINTS_PER_BRANCH,
  M9_CONTENT_PACK_ID,
  M9_CONTENT_PACK_VERSION,
  M9_DURABLE_FORMAT_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_BUDGET_CLASSES,
  M9_EVENT_FORMAT_VERSION,
  M9_INDEXEDDB_BRANCHES_STORE,
  M9_INDEXEDDB_CHECKPOINTS_STORE,
  M9_INDEXEDDB_DATABASE_NAME,
  M9_INDEXEDDB_DATABASE_VERSION,
  M9_INDEXEDDB_MODS_STORE,
  M9_INDEXEDDB_QUARANTINE_STORE,
  M9_INDEXEDDB_SNAPSHOTS_STORE,
  M9_INDEXEDDB_WORLDS_STORE,
  M9_MAX_BRANCH_LABEL_LENGTH,
  M9_MAX_BRANCHES_PER_WORLD,
  M9_MAX_SNAPSHOTS_PER_BRANCH,
  M9_PORTABLE_HISTORY_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  type M9ArchiveEvent,
  type M9BudgetClass,
  type M9StoreErrorCode,
  type M9WorldState,
} from '../simulation/core/m9Types';
import type { ContentRegistry } from '../simulation/core/registry';
import { SAVE_FORMAT } from './archive';
import {
  decodeM9PortableArchive,
  parseM9PortableArchive,
  createM9DurableHeaderV8,
  createM9PortableHistoryV8,
  validateM9ArchiveState,
  validateM9DurableHeaderV8,
  validateM9PortableHistoryV8,
  type M9DurableHeaderV8,
  type M9PortableHistoryV8,
  type M9WorldUpgradedEvent,
} from './m9Archive';
import {
  M9MigrationConflictError,
  migrateM8PortableWorldToM9,
  migrateM8WorldToM9,
  type M9MigrationResult,
} from './m9Migration';
import { openM8SaveStore } from './m8Store';
import {
  M9_MAX_MODS_INSTALLED,
  M9_MAX_PACKAGE_FILE_BYTES,
  M9_MOD_ID_PATTERN,
  M9_MOD_VERSION_PATTERN,
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  M9ModError,
  validateM9ModPackage,
  type M9ModContent,
  type M9ModManifest,
  type M9ModMode,
} from '../modding/m9Package';
import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../modding/m9ModResolution';
import { m9ScenarioDefinitionSchema } from '../simulation/rules/types';

export { M9MigrationConflictError } from './m9Migration';

export const M9_MAIN_BRANCH_ID = 'main';
export const M9_MAIN_BRANCH_LABEL = '主线';

const WORLDS = M9_INDEXEDDB_WORLDS_STORE;
const CHECKPOINTS = M9_INDEXEDDB_CHECKPOINTS_STORE;
const QUARANTINE = M9_INDEXEDDB_QUARANTINE_STORE;
const SNAPSHOTS = M9_INDEXEDDB_SNAPSHOTS_STORE;
const BRANCHES = M9_INDEXEDDB_BRANCHES_STORE;
const MODS = M9_INDEXEDDB_MODS_STORE;

const ID = z.string().min(1).max(128);
const LONG_ID = z.string().min(1).max(300);
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SAFE_NON_NEGATIVE = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const M9_STATE_SCHEMA = createM9WorldStateSchema();

export type M9BranchCreatedBy = 'new' | 'migrated' | 'branch' | 'import';

export interface M9BranchRecord {
  readonly worldKey: string;
  readonly branchId: string;
  readonly worldId: string;
  readonly parentBranchId: string | null;
  readonly forkRevision: number | null;
  readonly forkMonthIndex: number | null;
  readonly label: string;
  readonly createdAtEpochMs: number;
  readonly createdBy: M9BranchCreatedBy;
}

export interface M9WorldRecord {
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly savedAtEpochMs: number;
  readonly state: M9WorldState;
  readonly stateChecksum: string;
  readonly header: M9DurableHeaderV8;
  readonly history: M9PortableHistoryV8;
}

export interface M9CheckpointRecord extends M9WorldRecord {
  readonly checkpointId: string;
}

export interface M9SnapshotRecord {
  readonly snapshotId: string;
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly createdAtEpochMs: number;
  readonly revision: number;
  readonly monthIndex: number;
  readonly state: M9WorldState;
  readonly stateChecksum: string;
  readonly header: M9DurableHeaderV8;
  readonly history: M9PortableHistoryV8;
}

export interface M9SnapshotSummary {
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

/** `m9Mods` record (design §4.1): original package bytes are kept for byte-identical export. */
export interface M9ModRecord {
  readonly modId: string;
  readonly version: string;
  readonly mode: M9ModMode;
  readonly manifest: M9ModManifest;
  readonly packageHash: string;
  readonly packageBytesBase64: string;
  readonly packageByteLength: number;
  readonly contentHash: string;
  readonly enabled: boolean;
  readonly installedAtEpochMs: number;
  readonly fileName: string;
}

export interface M9ModExport {
  readonly fileName: string;
  readonly base64: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface M9ModPin {
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
}

export interface M9PinCheckResult {
  readonly modId: string;
  readonly pinned: boolean;
  readonly pins: readonly M9ModPin[];
}

export interface M9ScenarioListItem {
  readonly scenarioId: string;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly iconAssetPath: string | null;
  readonly mode: M9ModMode | 'standard';
  readonly modIds: readonly string[];
  readonly modClosureReady: boolean;
  readonly baseRules: 'include' | 'exclude';
  readonly reasonCode?: string;
}

export class M9StoreError extends Error {
  constructor(readonly code: M9StoreErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'M9StoreError';
  }
}

export class M9SaveConflictError extends Error {
  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`M9 save conflict: expected revision ${expectedRevision ?? 'none'} but found ${currentRevision ?? 'none'}`);
    this.name = 'M9SaveConflictError';
  }
}

export interface M9SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  /** M9 store has no wall-clock default: the app owns Date.now(). */
  readonly now: () => number;
}

export interface M9SaveOptions {
  readonly worldId: string;
  readonly branchId: string;
  readonly expectedPreviousRevision: number | null;
}

export interface M9SaveOutcome {
  readonly worldId: string;
  readonly branchId: string;
  readonly worldKey: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly checkpointCreated: boolean;
}

export interface M9LoadedWorld {
  readonly status: 'loaded';
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly state: M9WorldState;
  readonly header: M9DurableHeaderV8;
  readonly history: M9PortableHistoryV8;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface M9RecoveredWorld {
  readonly status: 'recovered';
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly state: M9WorldState;
  readonly header: M9DurableHeaderV8;
  readonly history: M9PortableHistoryV8;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly quarantined: boolean;
}

export interface M9CorruptWorld {
  readonly status: 'corrupt';
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly problems: readonly string[];
}

export type M9LoadResult =
  | M9LoadedWorld
  | M9RecoveredWorld
  | M9CorruptWorld
  | { readonly status: 'empty' };

export interface M9WorldListItem {
  readonly worldKey: string;
  readonly worldId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly savedAtEpochMs: number;
  readonly compatibility: 'current' | 'corrupt';
}

export interface M9BranchListItem extends M9BranchRecord {
  readonly revision: number | null;
  readonly monthIndex: number | null;
  readonly savedAtEpochMs: number | null;
  readonly compatibility: 'current' | 'corrupt' | 'missing';
}

export interface M9CreateBranchInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly from: 'head' | { readonly snapshotId: string };
}

export interface M9RenameBranchInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
}

export interface M9DeleteBranchInput {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M9CreateSnapshotInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
}

export interface M9ListSnapshotsInput {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M9DeleteSnapshotInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly snapshotId: string;
}

export interface M9RestoreSnapshotInput {
  readonly worldId: string;
  readonly branchId: string;
  readonly snapshotId: string;
  readonly label: string;
}

export interface M9ImportOutcome {
  readonly worldId: string;
  readonly worldKey: string;
  readonly branchId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly createdBy: 'import' | 'migrated';
  readonly migrated: boolean;
}

export interface M9StoredMigrationOutcome {
  readonly worldId: string;
  readonly worldKey: string;
  readonly branchId: string;
  readonly state: M9WorldState;
  readonly header: M9DurableHeaderV8;
  readonly history: M9PortableHistoryV8;
  readonly marker: M9WorldUpgradedEvent;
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
  label: z.string().min(1).max(M9_MAX_BRANCH_LABEL_LENGTH),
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
  label: z.string().min(1).max(M9_MAX_BRANCH_LABEL_LENGTH),
  createdAtEpochMs: SAFE_NON_NEGATIVE,
  createdBy: z.enum(['new', 'migrated', 'branch', 'import']),
}).strict();

const modRecordSchema = z.object({
  modId: z.string().regex(M9_MOD_ID_PATTERN),
  version: z.string().regex(M9_MOD_VERSION_PATTERN),
  mode: z.enum(['content', 'scenario', 'total-conversion']),
  manifest: z.unknown(),
  packageHash: z.string().regex(SHA256_HEX),
  packageBytesBase64: z.string().min(1).max(2_000_000),
  packageByteLength: z.number().int().min(1).max(M9_MAX_PACKAGE_FILE_BYTES),
  contentHash: z.string().regex(PREFIXED_SHA256),
  enabled: z.boolean(),
  installedAtEpochMs: SAFE_NON_NEGATIVE,
  fileName: z.string().min(1).max(200),
}).strict();

type ValidatedRecord = {
  readonly state: M9WorldState;
  readonly header: M9DurableHeaderV8;
  readonly history: M9PortableHistoryV8;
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
    throw new M9StoreError('INVALID_IDENTITY', `M9 ${field} must be a non-empty identifier without '#'`);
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
  if (typeof raw !== 'string') throw new M9StoreError('INVALID_LABEL', 'M9 branch label must be a string');
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > M9_MAX_BRANCH_LABEL_LENGTH) {
    throw new M9StoreError(
      'INVALID_LABEL',
      `M9 branch label must be 1..${M9_MAX_BRANCH_LABEL_LENGTH} characters after trimming`,
    );
  }
  return trimmed;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array | null {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function sha256BytesHex(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('M9 IndexedDB request failed'));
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
    transaction.onerror = () => reject(transaction.error ?? new Error('M9 IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('M9 IndexedDB transaction aborted'));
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

function parseBranchRecord(raw: unknown): M9BranchRecord {
  const parsed = branchRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new M9StoreError('CORRUPT_RECORD', `M9 branch record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data as M9BranchRecord;
  let expectedKey: string;
  try {
    expectedKey = worldKeyOf(record.worldId, record.branchId);
  } catch {
    throw new M9StoreError('CORRUPT_RECORD', 'M9 branch record identity is invalid');
  }
  if (record.worldKey !== expectedKey) {
    throw new M9StoreError('CORRUPT_RECORD', 'M9 branch record worldKey does not match its identity');
  }
  if (record.label !== record.label.trim()) {
    throw new M9StoreError('CORRUPT_RECORD', 'M9 branch label must be trimmed');
  }
  if (record.branchId === M9_MAIN_BRANCH_ID) {
    if (record.parentBranchId !== null || record.forkRevision !== null || record.forkMonthIndex !== null) {
      throw new M9StoreError('CORRUPT_RECORD', 'The main branch must have null parentBranchId, forkRevision and forkMonthIndex');
    }
  } else if (record.parentBranchId === null || record.forkRevision === null || record.forkMonthIndex === null
    || record.parentBranchId === record.branchId) {
    throw new M9StoreError('CORRUPT_RECORD', 'A derived branch must carry a valid parent branch and fork point');
  }
  return record;
}

function validateBranchSet(worldId: string, rawRecords: readonly unknown[]): Map<string, M9BranchRecord> {
  const byBranch = new Map<string, M9BranchRecord>();
  const labels = new Set<string>();
  for (const raw of rawRecords) {
    const record = parseBranchRecord(raw);
    if (record.worldId !== worldId) {
      throw new M9StoreError('CORRUPT_RECORD', 'M9 branch record belongs to another world');
    }
    if (byBranch.has(record.branchId)) {
      throw new M9StoreError('CORRUPT_RECORD', `Duplicate M9 branch id ${record.branchId}`);
    }
    if (labels.has(record.label)) {
      throw new M9StoreError('CORRUPT_RECORD', `Duplicate M9 branch label ${record.label}`);
    }
    labels.add(record.label);
    byBranch.set(record.branchId, record);
  }
  if (byBranch.size > 0 && !byBranch.has(M9_MAIN_BRANCH_ID)) {
    throw new M9StoreError('CORRUPT_RECORD', `World ${worldId} has branches without a main branch`);
  }
  if (byBranch.size > M9_MAX_BRANCHES_PER_WORLD) {
    throw new M9StoreError('CORRUPT_RECORD', `World ${worldId} exceeds the ${M9_MAX_BRANCHES_PER_WORLD} branch cap`);
  }
  for (const record of byBranch.values()) {
    if (record.parentBranchId !== null && !byBranch.has(record.parentBranchId)) {
      throw new M9StoreError(
        'CORRUPT_RECORD',
        `Branch ${record.branchId} parent ${record.parentBranchId} is missing in world ${worldId}`,
      );
    }
  }
  return byBranch;
}

function scenarioParts(origin: string): { readonly packId: string; readonly defName: string } | null {
  const match = /^scenario:([a-z][a-z0-9-]*)\/([a-z][a-z0-9._-]*)$/u.exec(origin);
  return match === null ? null : { packId: match[1]!, defName: match[2]! };
}

function scenarioIdFor(state: M9WorldState): string {
  const parts = scenarioParts(state.origin);
  return parts === null ? M9_STANDARD_SCENARIO_ID : `${parts.packId}:${parts.defName}`;
}

function modClosureFor(state: M9WorldState): string[] {
  const base = new Set<string>([...M9_FROZEN_BASE_PACK_IDS, M9_CONTENT_PACK_ID]);
  return state.content.packs
    .map((pack) => pack.id)
    .filter((id) => !base.has(id))
    .sort(compareStableIds);
}

function buildDurableParts(
  state: M9WorldState,
  rawEvents: readonly unknown[],
  branch: { readonly branchId: string; readonly parentBranchId: string | null; readonly forkRevision: number | null },
): { readonly header: M9DurableHeaderV8; readonly history: M9PortableHistoryV8 } {
  const marker = rawEvents.find((event) => isRecord(event)
    && event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && event.eventFormatVersion === M9_EVENT_FORMAT_VERSION) as unknown as
    M9WorldUpgradedEvent | undefined;
  if (!marker || marker.type !== 'world_upgraded'
    || (marker as { readonly eventFormatVersion?: number }).eventFormatVersion !== M9_EVENT_FORMAT_VERSION) {
    throw new M9StoreError('INVALID_STATE', 'M9 durable history is missing its v9 upgrade marker');
  }
  const payload = marker.payload;
  const counts = Object.fromEntries(
    M9_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M9BudgetClass, number>;
  for (const event of rawEvents) {
    if (!isRecord(event) || event.monthIndex !== state.clock.monthIndex) continue;
    const budgetClass = event.budgetClass;
    if (typeof budgetClass === 'string' && (M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      counts[budgetClass as M9BudgetClass] += 1;
    }
  }
  const history = createM9PortableHistoryV8({
    formatVersion: M9_PORTABLE_HISTORY_FORMAT_VERSION,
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
    events: rawEvents as M9ArchiveEvent[],
  });
  const header = createM9DurableHeaderV8({
    worldId: state.worldId,
    formatVersion: M9_DURABLE_FORMAT_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    schemaVersion: M9_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin,
    contentVersion: M9_CONTENT_PACK_VERSION,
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
    scenarioId: scenarioIdFor(state),
    modClosure: modClosureFor(state),
  });
  return { header, history };
}

function validateStoredRecord(
  raw: unknown,
  expected: { readonly worldId: string; readonly branchId: string; readonly worldKey: string },
  branch?: M9BranchRecord,
): ValidatedRecord {
  const parsed = worldRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Stored M9 world record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data;
  if (record.worldId !== expected.worldId
    || record.branchId !== expected.branchId
    || record.worldKey !== expected.worldKey) {
    throw new Error('Stored M9 world record belongs to another world or branch');
  }
  let derivedKey: string;
  try {
    derivedKey = worldKeyOf(record.worldId, record.branchId);
  } catch {
    throw new Error('Stored M9 world record identity is invalid');
  }
  if (record.worldKey !== derivedKey) {
    throw new Error('Stored M9 world record worldKey does not match its identity');
  }
  if (branch !== undefined
    && (branch.worldKey !== record.worldKey
      || branch.worldId !== record.worldId
      || branch.branchId !== record.branchId)) {
    throw new Error('Stored M9 world record does not match its branch record');
  }
  const header = validateM9DurableHeaderV8(record.header);
  if (header.worldId !== record.worldId || header.branchId !== record.branchId) {
    throw new Error('Stored M9 header identity does not match its record');
  }
  if (header.revision !== record.revision || header.currentMonthIndex !== record.monthIndex) {
    throw new Error('Stored M9 header revision or month does not match its record');
  }
  if (branch !== undefined
    && (header.parentBranchId !== branch.parentBranchId || header.forkRevision !== branch.forkRevision)) {
    throw new Error('Stored M9 header branch fields do not match its branch record');
  }
  const history = validateM9PortableHistoryV8(record.history, { header });
  if (history.worldId !== record.worldId) {
    throw new Error('Stored M9 history belongs to another world');
  }
  const state = validateM9ArchiveState(record.state, history);
  const expectedScenarioId = scenarioIdFor(state);
  if (header.scenarioId !== expectedScenarioId
    && !(header.scenarioId === null && expectedScenarioId === M9_STANDARD_SCENARIO_ID)) {
    throw new Error('Stored M9 header scenarioId does not match its state origin');
  }
  if (canonicalJson(header.modClosure) !== canonicalJson(modClosureFor(state))) {
    throw new Error('Stored M9 header modClosure does not match its pinned content packs');
  }
  if (state.worldId !== record.worldId
    || state.revision !== record.revision
    || state.clock.monthIndex !== record.monthIndex
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M9 state checksum or head metadata is invalid');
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
  branch?: M9BranchRecord,
): ValidatedRecord & { readonly checkpointId: string } {
  const parsed = checkpointRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Stored M9 checkpoint record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data;
  if (record.checkpointId !== checkpointIdOf(expected.worldKey, record.revision)) {
    throw new Error('Stored M9 checkpoint id does not match its worldKey and revision');
  }
  const { checkpointId, ...inner } = record;
  const validated = validateStoredRecord(inner, expected, branch);
  return { ...validated, checkpointId };
}

function validateSnapshotRecord(
  raw: unknown,
  expected: { readonly worldId: string; readonly branchId: string },
  branch?: M9BranchRecord,
): M9SnapshotRecord {
  const parsed = snapshotRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Stored M9 snapshot record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data;
  if (record.worldId !== expected.worldId || record.branchId !== expected.branchId) {
    throw new Error('Stored M9 snapshot belongs to another world or branch');
  }
  let derivedKey: string;
  try {
    derivedKey = worldKeyOf(record.worldId, record.branchId);
  } catch {
    throw new Error('Stored M9 snapshot identity is invalid');
  }
  if (record.worldKey !== derivedKey) {
    throw new Error('Stored M9 snapshot worldKey does not match its identity');
  }
  if (record.snapshotId !== deriveStableId('snapshot', `${record.worldKey}|${record.revision}|${record.label}`)) {
    throw new Error('Stored M9 snapshot id does not match its worldKey, revision and label');
  }
  if (record.label !== record.label.trim()) {
    throw new Error('Stored M9 snapshot label must be trimmed');
  }
  const header = validateM9DurableHeaderV8(record.header);
  if (header.worldId !== record.worldId
    || header.branchId !== record.branchId
    || header.revision !== record.revision
    || header.currentMonthIndex !== record.monthIndex) {
    throw new Error('Stored M9 snapshot header does not match its record');
  }
  if (branch !== undefined
    && (header.parentBranchId !== branch.parentBranchId || header.forkRevision !== branch.forkRevision)) {
    throw new Error('Stored M9 snapshot header branch fields do not match its branch record');
  }
  const history = validateM9PortableHistoryV8(record.history, { header });
  if (history.worldId !== record.worldId) {
    throw new Error('Stored M9 snapshot history belongs to another world');
  }
  const state = validateM9ArchiveState(record.state, history);
  const expectedScenarioId = scenarioIdFor(state);
  if (header.scenarioId !== expectedScenarioId
    && !(header.scenarioId === null && expectedScenarioId === M9_STANDARD_SCENARIO_ID)) {
    throw new Error('Stored M9 snapshot header scenarioId does not match its state origin');
  }
  if (canonicalJson(header.modClosure) !== canonicalJson(modClosureFor(state))) {
    throw new Error('Stored M9 snapshot header modClosure does not match its pinned content packs');
  }
  if (state.worldId !== record.worldId
    || state.revision !== record.revision
    || state.clock.monthIndex !== record.monthIndex
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M9 snapshot checksum or head metadata is invalid');
  }
  return {
    ...(record as unknown as M9SnapshotRecord),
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
): M9WorldRecord {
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

function linkParent(rawParent: unknown, branch: M9BranchRecord): void {
  if (branch.parentBranchId === null) return;
  if (rawParent === undefined) {
    throw new M9StoreError('CORRUPT_RECORD', `Branch ${branch.branchId} parent ${branch.parentBranchId} is missing`);
  }
  const parent = parseBranchRecord(rawParent);
  if (parent.worldId !== branch.worldId || parent.branchId !== branch.parentBranchId) {
    throw new M9StoreError('CORRUPT_RECORD', 'Branch parent resolves to another world');
  }
}

// ---------------------------------------------------------------------------
// m9Mods records and pinned-content resolution (design §4.1, §6.3, I-39)
// ---------------------------------------------------------------------------

function parseModRecord(raw: unknown): M9ModRecord {
  const parsed = modRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record is malformed: ${issueText(parsed.error)}`);
  }
  const record = parsed.data as unknown as M9ModRecord;
  if (!isRecord(record.manifest)
    || record.manifest.id !== record.modId
    || record.manifest.version !== record.version
    || record.manifest.mode !== record.mode) {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${record.modId} manifest identity does not match`);
  }
  return record;
}

function rawPackageDoc(record: M9ModRecord): { readonly packs: readonly unknown[] } | null {
  const bytes = base64ToBytes(record.packageBytesBase64);
  if (bytes === null || bytes.byteLength !== record.packageByteLength) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!isRecord(doc) || doc.format !== M9_PACKAGE_FORMAT || doc.formatVersion !== M9_PACKAGE_FORMAT_VERSION) return null;
  if (!isRecord(doc.content) || !Array.isArray(doc.content.packs)) return null;
  return { packs: doc.content.packs };
}

/** Collects raw definition identities used to validate cross-mod references. */
function rawResolvableDefinitions(records: readonly M9ModRecord[]): { id: string; kind: string; data?: unknown }[] {
  const definitions: { id: string; kind: string; data?: unknown }[] = [];
  for (const record of records) {
    const doc = rawPackageDoc(record);
    if (doc === null) continue;
    for (const rawPack of doc.packs) {
      if (!isRecord(rawPack) || !Array.isArray(rawPack.definitions)) continue;
      for (const rawDef of rawPack.definitions) {
        if (!isRecord(rawDef)) continue;
        if (typeof rawDef.id !== 'string' || typeof rawDef.kind !== 'string') continue;
        definitions.push({ id: rawDef.id, kind: rawDef.kind, data: rawDef.data });
      }
    }
  }
  return definitions;
}

/**
 * Re-validates one stored package's bytes against the current resolvable
 * context (base + every installed record) and returns its canonical content.
 * Any inconsistency is CORRUPT_RECORD (never a silent downgrade).
 */
function verifiedInstalledMod(
  record: M9ModRecord,
  resolvableDefinitions: readonly { id: string; kind: string; data?: unknown }[],
): M9InstalledMod {
  const bytes = base64ToBytes(record.packageBytesBase64);
  if (bytes === null || bytes.byteLength !== record.packageByteLength) {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${record.modId} package bytes are not valid base64`);
  }
  let validated;
  try {
    validated = validateM9ModPackage(bytes, { resolvableDefinitions });
  } catch (error) {
    throw new M9StoreError(
      'CORRUPT_RECORD',
      `Stored m9Mods record ${record.modId} package no longer validates: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (validated.packageHash !== record.packageHash
    || validated.manifest.id !== record.modId
    || validated.manifest.version !== record.version
    || validated.manifest.mode !== record.mode) {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${record.modId} package hash or identity changed`);
  }
  return {
    manifest: validated.manifest,
    content: validated.package.content as M9ModContent,
  };
}

interface ResolvedPin {
  readonly registry: ContentRegistry;
  readonly installed: readonly M9InstalledMod[];
  readonly closureIds: readonly string[];
}

/**
 * Rebuilds the pinned content registry for a state's `content` manifest from
 * the base registry + enabled `m9Mods` records. Missing mods -> MOD_MISSING;
 * any version/hash/closure mismatch -> MOD_MANIFEST_PIN_MISMATCH (I-39, no
 * silent downgrade).
 */
function resolvePinnedContent(
  content: { readonly hash: string; readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[] },
  rawMods: readonly unknown[],
): ResolvedPin {
  const baseRegistry = createM9ContentRegistry();
  const baseManifest = baseRegistry.manifest();
  const basePackIds = new Set(baseManifest.packs.map((pack) => pack.id));
  const records = rawMods.map(parseModRecord);
  const enabledById = new Map<string, M9ModRecord>();
  for (const record of records) {
    if (record.enabled) enabledById.set(record.modId, record);
  }
  const closure: string[] = [];
  for (const pack of content.packs) {
    if (basePackIds.has(pack.id)) {
      const basePack = baseManifest.packs.find((entry) => entry.id === pack.id)!;
      if (basePack.version !== pack.version || basePack.hash !== pack.hash) {
        throw new M9StoreError(
          'MOD_MANIFEST_PIN_MISMATCH',
          `Pinned base pack ${pack.id}@${pack.version} does not match the frozen base content`,
        );
      }
      continue;
    }
    const record = enabledById.get(pack.id);
    if (record === undefined) {
      const disabled = records.some((entry) => entry.modId === pack.id && !entry.enabled);
      throw new M9StoreError(
        'MOD_MISSING',
        disabled
          ? `Pinned mod ${pack.id} is disabled; re-enable it to load this world`
          : `Pinned mod ${pack.id} is not installed`,
      );
    }
    closure.push(pack.id);
  }
  closure.sort(compareStableIds);

  const enabledRecords = [...enabledById.values()].sort((left, right) => compareStableIds(left.modId, right.modId));
  const resolvable = [
    ...baseRegistry.definitions().map((definition) => ({
      id: definition.id,
      kind: definition.kind,
      data: definition.data,
    })),
    ...rawResolvableDefinitions(enabledRecords),
  ];
  const installed = enabledRecords.map((record) => verifiedInstalledMod(record, resolvable));

  if (closure.length === 0) {
    if (baseManifest.hash !== content.hash) {
      throw new M9StoreError('MOD_MANIFEST_PIN_MISMATCH', 'Pinned content hash does not match the base M9 manifest');
    }
    return { registry: baseRegistry, installed, closureIds: [] };
  }
  let built;
  try {
    built = buildM9ContentRegistry(baseRegistry, installed, closure);
  } catch (error) {
    if (error instanceof M9ModError) {
      const code: M9StoreErrorCode = error.code === 'MOD_DEPENDENCY_MISSING'
        ? 'MOD_MISSING'
        : 'MOD_MANIFEST_PIN_MISMATCH';
      throw new M9StoreError(code, `Pinned mod closure cannot be rebuilt: ${error.message}`);
    }
    throw error;
  }
  const builtPacks = built.manifest.packs;
  const packsMatch = builtPacks.length === content.packs.length
    && builtPacks.every((builtPack, index) => {
      const pinned = content.packs[index]!;
      return builtPack.id === pinned.id && builtPack.version === pinned.version && builtPack.hash === pinned.hash;
    });
  if (!packsMatch || built.manifestHash !== content.hash) {
    const missing = content.packs.find((pack) => !basePackIds.has(pack.id)
      && !enabledById.has(pack.id));
    if (missing !== undefined) {
      throw new M9StoreError('MOD_MISSING', `Pinned mod ${missing.id} is not installed`);
    }
    throw new M9StoreError(
      'MOD_MANIFEST_PIN_MISMATCH',
      'Installed mods cannot reconstruct the pinned content manifest byte-for-byte',
    );
  }
  return { registry: built.registry, installed, closureIds: closure };
}

function pinnedContentOfRawState(rawState: unknown): {
  readonly hash: string;
  readonly packs: readonly { readonly id: string; readonly version: string; readonly hash: string }[];
} {
  if (!isRecord(rawState) || !isRecord(rawState.content)
    || typeof rawState.content.hash !== 'string' || !Array.isArray(rawState.content.packs)) {
    throw new M9StoreError('INVALID_STATE', 'M9 state is missing its pinned content manifest');
  }
  const packs: { id: string; version: string; hash: string }[] = [];
  for (const rawPack of rawState.content.packs) {
    if (!isRecord(rawPack) || typeof rawPack.id !== 'string'
      || typeof rawPack.version !== 'string' || typeof rawPack.hash !== 'string') {
      throw new M9StoreError('INVALID_STATE', 'M9 state pinned content packs are malformed');
    }
    packs.push({ id: rawPack.id, version: rawPack.version, hash: rawPack.hash });
  }
  return { hash: rawState.content.hash, packs };
}

function scanPinsOfRawWorld(raw: unknown, modId: string): M9ModPin | null {
  if (!isRecord(raw)) return null;
  let pinnedByClosure = false;
  if (isRecord(raw.header) && Array.isArray(raw.header.modClosure)) {
    pinnedByClosure = raw.header.modClosure.includes(modId);
  }
  let pinnedByContent = false;
  if (isRecord(raw.state) && isRecord(raw.state.content) && Array.isArray(raw.state.content.packs)) {
    pinnedByContent = raw.state.content.packs.some((pack) => isRecord(pack) && pack.id === modId);
  }
  if (!pinnedByClosure && !pinnedByContent) return null;
  const worldKey = typeof raw.worldKey === 'string' ? raw.worldKey : '';
  const worldId = typeof raw.worldId === 'string' ? raw.worldId : '';
  const branchId = typeof raw.branchId === 'string' ? raw.branchId : '';
  return { worldKey, worldId, branchId };
}

function scanPinsOfRawBranch(raw: unknown, modId: string): M9ModPin | null {
  if (!isRecord(raw)) return null;
  let pinned = false;
  if (isRecord(raw.header) && Array.isArray(raw.header.modClosure)) {
    pinned = raw.header.modClosure.includes(modId);
  }
  if (!pinned && Array.isArray(raw.modClosure)) pinned = raw.modClosure.includes(modId);
  if (!pinned) return null;
  return {
    worldKey: typeof raw.worldKey === 'string' ? raw.worldKey : '',
    worldId: typeof raw.worldId === 'string' ? raw.worldId : '',
    branchId: typeof raw.branchId === 'string' ? raw.branchId : '',
  };
}

/**
 * Scans both `m9Worlds` (every branch head record) and `m9Branches` for any
 * pin of `modId` (design §5.6, I-39). Returns every pinned worldKey.
 */
function collectModPins(
  rawWorlds: readonly unknown[],
  rawBranches: readonly unknown[],
  modId: string,
): M9ModPin[] {
  const byKey = new Map<string, M9ModPin>();
  for (const raw of rawWorlds) {
    const pin = scanPinsOfRawWorld(raw, modId);
    if (pin !== null) byKey.set(pin.worldKey, pin);
  }
  for (const raw of rawBranches) {
    const pin = scanPinsOfRawBranch(raw, modId);
    if (pin !== null && !byKey.has(pin.worldKey)) byKey.set(pin.worldKey, pin);
  }
  return [...byKey.values()].sort((left, right) => compareStableIds(left.worldKey, right.worldKey));
}

function defaultModFileName(manifest: M9ModManifest): string {
  return `${manifest.id}-${manifest.version}.shinobi-mod.json`;
}

function normalizeModFileName(fileName: string | undefined, manifest: M9ModManifest): string {
  if (fileName === undefined) return defaultModFileName(manifest);
  const trimmed = fileName.trim();
  if (trimmed.length === 0 || trimmed.length > 200) return defaultModFileName(manifest);
  return trimmed;
}

class IndexedDbM9SaveStore implements M9SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M9SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    if (typeof options.now !== 'function') throw new Error('M9 save store requires an explicit now() clock');
    this.factory = factory;
    this.dbName = options.dbName ?? M9_INDEXEDDB_DATABASE_NAME;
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
      const request = this.factory.open(this.dbName, M9_INDEXEDDB_DATABASE_VERSION);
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
        if (!database.objectStoreNames.contains(MODS)) {
          database.createObjectStore(MODS, { keyPath: 'modId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open M9 IndexedDB'));
    });
    return this.database;
  }

  private async readRawMods(): Promise<unknown[]> {
    const database = await this.getDatabase();
    return withTransaction(database, MODS, 'readonly', async (transaction) =>
      requestResult<unknown[]>(transaction.objectStore(MODS).getAll()));
  }

  async save(
    rawState: M9WorldState,
    events: readonly unknown[],
    options: M9SaveOptions,
  ): Promise<M9SaveOutcome> {
    const worldKey = worldKeyOf(options.worldId, options.branchId);
    const pinned = pinnedContentOfRawState(rawState);
    resolvePinnedContent(pinned, await this.readRawMods());
    const parsed = M9_STATE_SCHEMA.safeParse(rawState);
    if (!parsed.success) {
      throw new M9StoreError('INVALID_STATE', `Cannot save an invalid M9 world state: ${issueText(parsed.error)}`);
    }
    const state = parsed.data as unknown as M9WorldState;
    if (state.worldId !== options.worldId) {
      throw new M9StoreError('INVALID_IDENTITY', 'M9 save worldId does not match state.worldId');
    }
    if (!Array.isArray(events)) {
      throw new M9StoreError('INVALID_STATE', 'M9 save events must be an array');
    }
    const savedAtEpochMs = this.timestamp();
    const rawMods = await this.readRawMods();
    const database = await this.getDatabase();
    return withTransaction(database, [WORLDS, CHECKPOINTS, BRANCHES], 'readwrite', async (transaction) => {
      const worlds = transaction.objectStore(WORLDS);
      const checkpoints = transaction.objectStore(CHECKPOINTS);
      const branches = transaction.objectStore(BRANCHES);
      const rawExisting = await requestResult<unknown>(worlds.get(worldKey));
      const rawBranch = await requestResult<unknown>(branches.get(worldKey));
      let branch: M9BranchRecord;
      let newBranchRecord: M9BranchRecord | undefined;
      if (rawBranch === undefined) {
        if (rawExisting !== undefined) {
          throw new Error('Refusing to save over a damaged M9 branch record');
        }
        if (options.branchId !== M9_MAIN_BRANCH_ID) {
          throw new M9StoreError('BRANCH_NOT_FOUND', `No M9 branch record exists for ${worldKey}`);
        }
        const worldBranches = await requestResult<unknown[]>(branches.index('worldId').getAll(options.worldId));
        if (worldBranches.length > 0) {
          throw new Error('Refusing to create a main branch over existing M9 branches');
        }
        newBranchRecord = parseBranchRecord({
          worldKey,
          branchId: M9_MAIN_BRANCH_ID,
          worldId: options.worldId,
          parentBranchId: null,
          forkRevision: null,
          forkMonthIndex: null,
          label: M9_MAIN_BRANCH_LABEL,
          createdAtEpochMs: savedAtEpochMs,
          createdBy: state.origin.startsWith('migrated:') ? 'migrated' : 'new',
        });
        branch = newBranchRecord;
      } else {
        branch = parseBranchRecord(rawBranch);
        if (branch.worldId !== options.worldId || branch.branchId !== options.branchId) {
          throw new M9StoreError('CORRUPT_RECORD', 'Stored M9 branch record belongs to another world or branch');
        }
        if (branch.parentBranchId !== null) {
          const rawParent = await requestResult<unknown>(
            branches.get(worldKeyOf(branch.worldId, branch.parentBranchId)),
          );
          linkParent(rawParent, branch);
        }
      }
      const { header, history } = buildDurableParts(state, events, {
        branchId: branch.branchId,
        parentBranchId: branch.parentBranchId,
        forkRevision: branch.forkRevision,
      });
      const validatedHistory = validateM9PortableHistoryV8(history, { header });
      validateM9ArchiveState(state, validatedHistory);
      const expected = { worldId: options.worldId, branchId: options.branchId, worldKey };
      let checkpointCreated = false;
      if (rawExisting !== undefined) {
        let validatedExisting: ValidatedRecord;
        try {
          // The existing head may pin a different content manifest than the
          // incoming state; register its registry too before validating.
          resolvePinnedContent(
            pinnedContentOfRawState(isRecord(rawExisting) ? rawExisting.state : undefined),
            rawMods,
          );
          validatedExisting = validateStoredRecord(rawExisting, expected, branch);
        } catch (error) {
          throw new Error(
            `Refusing to save over a damaged M9 head: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        const currentRevision = validatedExisting.revision;
        if (options.expectedPreviousRevision !== currentRevision) {
          throw new M9SaveConflictError(options.expectedPreviousRevision, currentRevision);
        }
        const sameHead = validatedExisting.revision === state.revision
          && hashCanonical(validatedExisting.state) === hashCanonical(state);
        if (!sameHead) {
          const checkpoint: M9CheckpointRecord = {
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
        throw new M9SaveConflictError(options.expectedPreviousRevision, null);
      }
      if (newBranchRecord !== undefined) {
        await requestResult(branches.put(newBranchRecord));
      }
      const record: M9WorldRecord = {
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
      for (const stale of ordered.slice(M9_CHECKPOINTS_PER_BRANCH)) {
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

  async loadM9(worldId: string, branchId: string): Promise<M9LoadResult> {
    const worldKey = worldKeyOf(worldId, branchId);
    const expected = { worldId, branchId, worldKey };
    const database = await this.getDatabase();
    const snapshotData = await withTransaction(
      database,
      [WORLDS, CHECKPOINTS, BRANCHES, MODS],
      'readonly',
      async (transaction) => {
        const worlds = transaction.objectStore(WORLDS);
        const checkpoints = transaction.objectStore(CHECKPOINTS);
        const branches = transaction.objectStore(BRANCHES);
        const mods = transaction.objectStore(MODS);
        const rawHead = await requestResult<unknown>(worlds.get(worldKey));
        const rawCheckpoints = await requestResult<unknown[]>(
          checkpoints.index('worldKey').getAll(worldKey),
        );
        const rawBranch = await requestResult<unknown>(branches.get(worldKey));
        const rawMods = await requestResult<unknown[]>(mods.getAll());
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
        return { rawHead, rawCheckpoints, rawBranch, rawParent, rawMods };
      },
    );

    const { rawHead, rawCheckpoints, rawBranch, rawParent, rawMods } = snapshotData;
    if (rawHead === undefined && rawCheckpoints.length === 0) {
      return { status: 'empty' };
    }
    const problems: string[] = [];
    let branch: M9BranchRecord | undefined;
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
      const shape = worldRecordSchema.safeParse(rawHead);
      if (shape.success) {
        // Pin errors (MOD_MISSING / MOD_MANIFEST_PIN_MISMATCH) are fatal: never
        // fall back to a checkpoint or silently downgrade a missing mod.
        resolvePinnedContent(pinnedContentOfRawState(shape.data.state), rawMods);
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
      } else {
        problems.push(`head: stored M9 world record is malformed: ${issueText(shape.error)}`);
      }
    }

    const ordered = rawCheckpoints
      .filter((entry): entry is Record<string, unknown> =>
        isRecord(entry) && entry.worldKey === worldKey)
      .sort((left, right) => Number(right.revision ?? -1) - Number(left.revision ?? -1));
    for (const rawCheckpoint of ordered) {
      const shape = checkpointRecordSchema.safeParse(rawCheckpoint);
      if (!shape.success) {
        problems.push(`checkpoint: stored M9 checkpoint record is malformed`);
        continue;
      }
      resolvePinnedContent(pinnedContentOfRawState(shape.data.state), rawMods);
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
      problems: problems.length > 0 ? problems : ['no valid M9 head or checkpoint exists'],
    };
  }

  async readArchivedEvents(worldId: string, branchId: string): Promise<readonly M9ArchiveEvent[]> {
    const loaded = await this.loadM9(worldId, branchId);
    if (loaded.status === 'empty') return [];
    if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.history.events;
    throw new Error(`Cannot read the M9 durable archive: ${loaded.problems.join('; ')}`);
  }

  async listStored(): Promise<M9WorldListItem[]> {
    const database = await this.getDatabase();
    const raw = await withTransaction(database, [WORLDS, BRANCHES, MODS], 'readonly', async (transaction) => {
      const rawWorlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
      const rawBranches = await requestResult<unknown[]>(transaction.objectStore(BRANCHES).getAll());
      const rawMods = await requestResult<unknown[]>(transaction.objectStore(MODS).getAll());
      return { rawWorlds, rawBranches, rawMods };
    });
    const branchByKey = new Map<string, M9BranchRecord>();
    for (const rawBranch of raw.rawBranches) {
      try {
        const branch = parseBranchRecord(rawBranch);
        branchByKey.set(branch.worldKey, branch);
      } catch {
        // A malformed branch record only affects compatibility of its world record.
      }
    }
    const items: M9WorldListItem[] = [];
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
        resolvePinnedContent(pinnedContentOfRawState(record.state), raw.rawMods);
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

  async importPortable(bytes: Uint8Array): Promise<M9ImportOutcome> {
    const decoded = await decodeM9PortableArchive(bytes);
    let raw: unknown = null;
    try {
      raw = JSON.parse(decoded.text);
    } catch {
      // Parse errors are reported by parseM9PortableArchive below.
    }
    if (isRecord(raw) && raw.format === SAVE_FORMAT && isRecord(raw.state)) {
      const engine = raw.engineVersion;
      const schema = (raw.state as { readonly schemaVersion?: unknown }).schemaVersion;
      const isM8Family = engine === '0.10.0' || engine === '0.9.0'
        || schema === 10 || schema === 9
        || raw.formatVersion === 1;
      if (isM8Family) {
        const migration = await migrateM8PortableWorldToM9(bytes);
        const outcome = await this.commitM9Migration(migration, migration.sourceWorldId, 'import');
        return {
          worldId: outcome.worldId,
          worldKey: outcome.worldKey,
          branchId: outcome.branchId,
          revision: outcome.state.revision,
          monthIndex: outcome.state.clock.monthIndex,
          checksum: hashCanonical(outcome.state),
          savedAtEpochMs: this.timestamp(),
          createdBy: 'migrated',
          migrated: true,
        };
      }
    }
    // Pre-register the pinned content registry before strict state validation.
    // Only when the envelope checksums already agree, so tampered archives
    // still surface their archive error code first.
    if (isRecord(raw) && raw.format === SAVE_FORMAT && raw.formatVersion === 2
      && raw.engineVersion === M9_ENGINE_VERSION && isRecord(raw.state)
      && raw.state.schemaVersion === M9_SCHEMA_VERSION && isRecord(raw.state.content)
      && raw.state.content.hash === raw.contentManifestHash) {
      let checksumOk: boolean;
      try {
        checksumOk = hashCanonical(raw.state) === raw.checksum;
      } catch {
        checksumOk = false;
      }
      if (checksumOk) {
        resolvePinnedContent(pinnedContentOfRawState(raw.state), await this.readRawMods());
      }
    }
    const archive = parseM9PortableArchive(decoded.text, { compression: decoded.compression });
    const state = archive.state;
    const worldId = state.worldId;
    const worldKey = worldKeyOf(worldId, M9_MAIN_BRANCH_ID);
    const savedAtEpochMs = this.timestamp();
    const rawLabel = archive.branch.label.trim();
    const label = rawLabel.length > 0 ? rawLabel : M9_MAIN_BRANCH_LABEL;
    const parsedLabel = parseLabel(label);
    const { header, history } = buildDurableParts(state, archive.objectiveHistory.events, {
      branchId: M9_MAIN_BRANCH_ID,
      parentBranchId: null,
      forkRevision: null,
    });
    const validatedHistory = validateM9PortableHistoryV8(history, { header });
    validateM9ArchiveState(state, validatedHistory);
    const branchRecord = parseBranchRecord({
      worldKey,
      branchId: M9_MAIN_BRANCH_ID,
      worldId,
      parentBranchId: null,
      forkRevision: null,
      forkMonthIndex: null,
      label: parsedLabel,
      createdAtEpochMs: savedAtEpochMs,
      createdBy: 'import',
    });
    const record: M9WorldRecord = {
      worldKey,
      worldId,
      branchId: M9_MAIN_BRANCH_ID,
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      savedAtEpochMs,
      state,
      stateChecksum: hashCanonical(state),
      header,
      history: validatedHistory,
    };
    validateStoredRecord(record, { worldId, branchId: M9_MAIN_BRANCH_ID, worldKey }, branchRecord);
    const database = await this.getDatabase();
    await withTransaction(database, [WORLDS, BRANCHES], 'readwrite', async (transaction) => {
      const worlds = transaction.objectStore(WORLDS);
      const branches = transaction.objectStore(BRANCHES);
      const existingBranches = await requestResult<unknown[]>(
        branches.index('worldId').getAll(worldId),
      );
      const existingWorld = await requestResult<unknown>(worlds.get(worldKey));
      if (existingExisting(existingWorld, existingBranches)) {
        throw new M9StoreError('WORLD_ALREADY_EXISTS', `M9 world ${worldId} already exists`);
      }
      await requestResult(branches.put(branchRecord));
      await requestResult(worlds.put(record));
    });
    return {
      worldId,
      worldKey,
      branchId: M9_MAIN_BRANCH_ID,
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      checksum: record.stateChecksum,
      savedAtEpochMs,
      createdBy: 'import',
      migrated: false,
    };
  }

  async migrateStored(sourceWorldId: string): Promise<M9StoredMigrationOutcome> {
    const m8Store = openM8SaveStore({ indexedDB: this.factory, now: () => this.now() });
    try {
      const loaded = await m8Store.loadM8(sourceWorldId, M9_MAIN_BRANCH_ID, createM8ContentRegistry());
      if (loaded.status !== 'loaded') {
        throw new Error(`No stored M8 world exists for ${sourceWorldId} (${loaded.status})`);
      }
      const migration = migrateM8WorldToM9(loaded.state, loaded.history.events);
      return await this.commitM9Migration(migration, sourceWorldId, 'migrate');
    } finally {
      m8Store.close();
    }
  }

  private async commitM9Migration(
    migration: M9MigrationResult,
    sourceWorldId: string,
    mode: 'migrate' | 'import',
  ): Promise<M9StoredMigrationOutcome> {
    const state = migration.state;
    const worldId = state.worldId;
    const worldKey = worldKeyOf(worldId, M9_MAIN_BRANCH_ID);
    const savedAtEpochMs = this.timestamp();
    const branchRecord = parseBranchRecord({
      worldKey,
      branchId: M9_MAIN_BRANCH_ID,
      worldId,
      parentBranchId: null,
      forkRevision: null,
      forkMonthIndex: null,
      label: M9_MAIN_BRANCH_LABEL,
      createdAtEpochMs: savedAtEpochMs,
      createdBy: 'migrated',
    });
    const record: M9WorldRecord = {
      worldKey,
      worldId,
      branchId: M9_MAIN_BRANCH_ID,
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      savedAtEpochMs,
      state,
      stateChecksum: hashCanonical(state),
      header: migration.header,
      history: migration.history,
    };
    validateStoredRecord(record, { worldId, branchId: M9_MAIN_BRANCH_ID, worldKey }, branchRecord);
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
          throw new M9StoreError('WORLD_ALREADY_EXISTS', `M9 world ${worldId} already exists`);
        }
      }
      if (rawTarget !== undefined) {
        let existing: ValidatedRecord;
        let existingBranch: M9BranchRecord;
        try {
          if (rawBranch === undefined) throw new Error('branch record is missing');
          existingBranch = parseBranchRecord(rawBranch);
          if (existingBranch.worldId !== worldId || existingBranch.branchId !== M9_MAIN_BRANCH_ID) {
            throw new Error('branch record belongs to another identity');
          }
          existing = validateStoredRecord(rawTarget, {
            worldId,
            branchId: M9_MAIN_BRANCH_ID,
            worldKey,
          }, existingBranch);
        } catch (error) {
          throw new M9MigrationConflictError(
            sourceWorldId,
            `the stored target is damaged (${error instanceof Error ? error.message : String(error)})`,
          );
        }
        if (existing.header.migrationId !== migration.migrationId
          || existing.header.sourceWorldId !== sourceWorldId
          || existing.header.sourceHistoryDigest !== migration.sourceHistoryDigest) {
          throw new M9MigrationConflictError(sourceWorldId, 'the stored target does not carry this migration identity');
        }
        const existingMarker = existing.history.events.find((event) =>
          event.sequence === existing.header.worldUpgradedSequence
          && event.type === 'world_upgraded'
          && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION) as
          unknown as M9WorldUpgradedEvent | undefined;
        return {
          worldId,
          worldKey,
          branchId: M9_MAIN_BRANCH_ID,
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
        throw new M9MigrationConflictError(sourceWorldId, 'a branch record already exists for this target');
      }
      const allWorlds = await requestResult<unknown[]>(worlds.getAll());
      for (const other of allWorlds) {
        if (!isRecord(other) || !isRecord(other.header)) continue;
        if (other.header.sourceWorldId === sourceWorldId
          && other.header.migrationId !== migration.migrationId) {
          throw new M9MigrationConflictError(sourceWorldId, 'the source world already has a different migration');
        }
      }
      await requestResult(branches.put(branchRecord));
      await requestResult(worlds.put(record));
      return {
        worldId,
        worldKey,
        branchId: M9_MAIN_BRANCH_ID,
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

  async createBranch(input: M9CreateBranchInput): Promise<M9BranchRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const sourceBranchId = requireIdentityPart(input.branchId, 'branchId');
    const label = parseLabel(input.label);
    const sourceWorldKey = worldKeyOf(worldId, sourceBranchId);
    const from = input.from;
    if (from !== 'head' && !(isRecord(from) && typeof from.snapshotId === 'string' && from.snapshotId.length > 0)) {
      throw new M9StoreError('BRANCH_SOURCE_INVALID', 'M9 branch source must be head or { snapshotId }');
    }
    const database = await this.getDatabase();
    const rawMods = await this.readRawMods();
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
        throw new M9StoreError('BRANCH_SOURCE_INVALID', `Source branch ${sourceWorldKey} does not exist`);
      }
      let sourceState: M9WorldState;
      let sourceHeader: M9DurableHeaderV8;
      let sourceHistory: M9PortableHistoryV8;
      let sourceChecksum: string;
      let sourceRevision: number;
      let sourceMonthIndex: number;
      if (from === 'head') {
        let validated: ValidatedRecord;
        try {
          const rawHead = await requestResult<unknown>(worlds.get(sourceWorldKey));
          if (rawHead === undefined) throw new Error('source branch head is missing');
          try {
            resolvePinnedContent(pinnedContentOfRawState(isRecord(rawHead) ? rawHead.state : undefined), rawMods);
          } catch (pinError) {
            if (pinError instanceof M9StoreError
              && (pinError.code === 'MOD_MISSING' || pinError.code === 'MOD_MANIFEST_PIN_MISMATCH')) {
              throw pinError;
            }
            throw new Error(pinError instanceof Error ? pinError.message : String(pinError), { cause: pinError });
          }
          validated = validateStoredRecord(rawHead, {
            worldId,
            branchId: sourceBranchId,
            worldKey: sourceWorldKey,
          }, sourceBranch);
        } catch (error) {
          if (error instanceof M9StoreError
            && (error.code === 'MOD_MISSING' || error.code === 'MOD_MANIFEST_PIN_MISMATCH')) {
            throw error;
          }
          throw new M9StoreError(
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
          throw new M9StoreError('SNAPSHOT_NOT_FOUND', `No M9 snapshot exists for ${snapshotId}`);
        }
        if (rawSnapshot.worldId !== worldId || rawSnapshot.branchId !== sourceBranchId) {
          throw new M9StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${snapshotId} belongs to another world or branch`);
        }
        let validated: M9SnapshotRecord;
        try {
          resolvePinnedContent(pinnedContentOfRawState(rawSnapshot.state), rawMods);
          validated = validateSnapshotRecord(rawSnapshot, { worldId, branchId: sourceBranchId }, sourceBranch);
        } catch (error) {
          throw new M9StoreError(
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
        throw new M9StoreError('BRANCH_NAME_TAKEN', `Branch label ${label} is already used in world ${worldId}`);
      }
      const newBranchId = deriveStableId('branch', canonicalJson([worldId, label]));
      if (allBranches.has(newBranchId)) {
        throw new M9StoreError('BRANCH_NAME_TAKEN', `Branch id ${newBranchId} already exists in world ${worldId}`);
      }
      if (allBranches.size >= M9_MAX_BRANCHES_PER_WORLD) {
        throw new M9StoreError('BRANCH_LIMIT', `World ${worldId} already has ${M9_MAX_BRANCHES_PER_WORLD} branches`);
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
      let newHeader: M9DurableHeaderV8;
      let newRecord: M9WorldRecord;
      try {
        newHeader = createM9DurableHeaderV8({
          ...(sourceHeaderBody as unknown as Omit<M9DurableHeaderV8, 'checksum'>),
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
        throw new M9StoreError(
          'BRANCH_SOURCE_INVALID',
          `Branch copy failed validation: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await requestResult(branches.put(newBranchRecord));
      await requestResult(worlds.put(newRecord));
      return newBranchRecord;
    });
  }

  async listBranches(worldId: string): Promise<M9BranchListItem[]> {
    requireIdentityPart(worldId, 'worldId');
    const database = await this.getDatabase();
    const { branchRecords, worldRecords, rawMods } = await withTransaction(
      database,
      [BRANCHES, WORLDS, MODS],
      'readonly',
      async (transaction) => {
        const rawBranches = await requestResult<unknown[]>(
          transaction.objectStore(BRANCHES).index('worldId').getAll(worldId),
        );
        const rawWorlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
        const rawModList = await requestResult<unknown[]>(transaction.objectStore(MODS).getAll());
        return { branchRecords: rawBranches, worldRecords: rawWorlds, rawMods: rawModList };
      },
    );
    const byBranch = validateBranchSet(worldId, branchRecords);
    const worldsByKey = new Map<string, unknown>();
    for (const raw of worldRecords) {
      if (isRecord(raw) && typeof raw.worldKey === 'string') worldsByKey.set(raw.worldKey, raw);
    }
    const items: M9BranchListItem[] = [];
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
            resolvePinnedContent(pinnedContentOfRawState(record.state), rawMods);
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
      if (left.branchId === M9_MAIN_BRANCH_ID) return -1;
      if (right.branchId === M9_MAIN_BRANCH_ID) return 1;
      return compareStableIds(left.branchId, right.branchId);
    });
  }

  async renameBranch(input: M9RenameBranchInput): Promise<M9BranchRecord> {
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
        throw new M9StoreError('BRANCH_NOT_FOUND', `No M9 branch exists for ${worldKey}`);
      }
      if ([...byBranch.values()].some((branch) => branch.branchId !== branchId && branch.label === label)) {
        throw new M9StoreError('BRANCH_NAME_TAKEN', `Branch label ${label} is already used in world ${worldId}`);
      }
      if (own.label === label) return own;
      const renamed = parseBranchRecord({ ...own, label });
      await requestResult(branches.put(renamed));
      return renamed;
    });
  }

  async deleteBranch(input: M9DeleteBranchInput): Promise<void> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    if (branchId === M9_MAIN_BRANCH_ID) {
      throw new M9StoreError('BRANCH_CANNOT_DELETE_MAIN', 'The main branch cannot be deleted');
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
        throw new M9StoreError('BRANCH_NOT_FOUND', `No M9 branch exists for ${worldKey}`);
      }
      const branch = parseBranchRecord(rawBranch);
      if (branch.worldId !== worldId || branch.branchId !== branchId) {
        throw new M9StoreError('CORRUPT_RECORD', 'Stored M9 branch record belongs to another world or branch');
      }
      const worldBranches = await requestResult<unknown[]>(branches.index('worldId').getAll(worldId));
      for (const raw of worldBranches) {
        if (isRecord(raw) && raw.worldId === worldId && raw.parentBranchId === branchId) {
          throw new M9StoreError(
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
          throw new M9StoreError('CORRUPT_RECORD', 'Stored M9 checkpoint record is malformed');
        }
        await requestResult(checkpoints.delete(raw.checkpointId));
      }
      for (const raw of rawSnapshots) {
        if (!isRecord(raw) || typeof raw.snapshotId !== 'string') {
          throw new M9StoreError('CORRUPT_RECORD', 'Stored M9 snapshot record is malformed');
        }
        await requestResult(snapshots.delete(raw.snapshotId));
      }
      await requestResult(branches.delete(worldKey));
    });
  }

  /**
   * Deletes every branch record, head, checkpoint and snapshot of a world.
   * `m9Mods` is never touched (I-39): pinned mods become removable once no
   * stored world pins them.
   */
  async deleteWorld(worldId: string): Promise<void> {
    requireIdentityPart(worldId, 'worldId');
    const database = await this.getDatabase();
    await withTransaction(database, [BRANCHES, WORLDS, CHECKPOINTS, SNAPSHOTS], 'readwrite', async (transaction) => {
      const branches = transaction.objectStore(BRANCHES);
      const worlds = transaction.objectStore(WORLDS);
      const checkpoints = transaction.objectStore(CHECKPOINTS);
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const rawBranches = await requestResult<unknown[]>(branches.index('worldId').getAll(worldId));
      const worldKeys = new Set<string>();
      for (const raw of rawBranches) {
        if (!isRecord(raw) || typeof raw.worldKey !== 'string') {
          throw new M9StoreError('CORRUPT_RECORD', 'Stored M9 branch record is malformed');
        }
        worldKeys.add(raw.worldKey);
        await requestResult(branches.delete(raw.worldKey));
      }
      const allWorlds = await requestResult<unknown[]>(worlds.getAll());
      for (const raw of allWorlds) {
        if (isRecord(raw) && raw.worldId === worldId && typeof raw.worldKey === 'string') {
          worldKeys.add(raw.worldKey);
        }
      }
      for (const worldKey of worldKeys) {
        await requestResult(worlds.delete(worldKey));
        const rawCheckpoints = await requestResult<unknown[]>(
          checkpoints.index('worldKey').getAll(worldKey),
        );
        for (const raw of rawCheckpoints) {
          if (isRecord(raw) && typeof raw.checkpointId === 'string') {
            await requestResult(checkpoints.delete(raw.checkpointId));
          }
        }
        const rawSnapshots = await requestResult<unknown[]>(
          snapshots.index('worldKey').getAll(worldKey),
        );
        for (const raw of rawSnapshots) {
          if (isRecord(raw) && typeof raw.snapshotId === 'string') {
            await requestResult(snapshots.delete(raw.snapshotId));
          }
        }
      }
    });
  }

  async createSnapshot(input: M9CreateSnapshotInput): Promise<M9SnapshotRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const label = parseLabel(input.label);
    const worldKey = worldKeyOf(worldId, branchId);
    const database = await this.getDatabase();
    const rawMods = await this.readRawMods();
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
        throw new M9StoreError('BRANCH_SOURCE_INVALID', `No M9 branch exists for ${worldKey}`);
      }
      let head: ValidatedRecord;
      try {
        const rawHead = await requestResult<unknown>(worlds.get(worldKey));
        if (rawHead === undefined) throw new Error('branch head is missing');
        resolvePinnedContent(pinnedContentOfRawState(isRecord(rawHead) ? rawHead.state : undefined), rawMods);
        head = validateStoredRecord(rawHead, { worldId, branchId, worldKey }, branch);
      } catch (error) {
        throw new M9StoreError(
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
          throw new M9StoreError(
            'SNAPSHOT_CORRUPT',
            `Existing snapshot ${snapshotId} is damaged: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const existingForBranch = await requestResult<unknown[]>(
        snapshots.index('worldKey').getAll(worldKey),
      );
      if (existingForBranch.length >= M9_MAX_SNAPSHOTS_PER_BRANCH) {
        throw new M9StoreError(
          'SNAPSHOT_LIMIT',
          `Branch ${worldKey} already has ${M9_MAX_SNAPSHOTS_PER_BRANCH} snapshots`,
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
      let validated: M9SnapshotRecord;
      try {
        validated = validateSnapshotRecord(record, { worldId, branchId }, branch);
      } catch (error) {
        throw new M9StoreError(
          'SNAPSHOT_CORRUPT',
          `Snapshot record failed validation: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await requestResult(snapshots.put(validated));
      return validated;
    });
  }

  async listSnapshots(input: M9ListSnapshotsInput): Promise<M9SnapshotSummary[]> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const worldKey = worldKeyOf(worldId, branchId);
    const database = await this.getDatabase();
    const rawSnapshots = await withTransaction(database, SNAPSHOTS, 'readonly', async (transaction) => {
      const snapshots = transaction.objectStore(SNAPSHOTS);
      return requestResult<unknown[]>(snapshots.index('worldKey').getAll(worldKey));
    });
    const summaries: M9SnapshotSummary[] = [];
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
        throw new M9StoreError('CORRUPT_RECORD', `Stored M9 snapshot for ${worldKey} is malformed or misplaced`);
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

  async deleteSnapshot(input: M9DeleteSnapshotInput): Promise<void> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const worldKey = worldKeyOf(worldId, branchId);
    if (typeof input.snapshotId !== 'string' || input.snapshotId.length === 0) {
      throw new M9StoreError('SNAPSHOT_NOT_FOUND', 'M9 snapshot id is missing');
    }
    const database = await this.getDatabase();
    await withTransaction(database, SNAPSHOTS, 'readwrite', async (transaction) => {
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const raw = await requestResult<unknown>(snapshots.get(input.snapshotId));
      if (!isRecord(raw)) {
        throw new M9StoreError('SNAPSHOT_NOT_FOUND', `No M9 snapshot exists for ${input.snapshotId}`);
      }
      if (raw.worldId !== worldId || raw.branchId !== branchId) {
        throw new M9StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${input.snapshotId} belongs to another world or branch`);
      }
      if (raw.worldKey !== worldKey) {
        throw new M9StoreError('SNAPSHOT_CORRUPT', `Snapshot ${input.snapshotId} worldKey does not match its identity`);
      }
      await requestResult(snapshots.delete(input.snapshotId));
    });
  }

  async restoreSnapshot(input: M9RestoreSnapshotInput): Promise<M9BranchRecord> {
    const worldId = requireIdentityPart(input.worldId, 'worldId');
    const branchId = requireIdentityPart(input.branchId, 'branchId');
    const worldKey = worldKeyOf(worldId, branchId);
    if (typeof input.snapshotId !== 'string' || input.snapshotId.length === 0) {
      throw new M9StoreError('SNAPSHOT_NOT_FOUND', 'M9 snapshot id is missing');
    }
    const parsedLabel = parseLabel(input.label);
    const database = await this.getDatabase();
    const raw = await withTransaction(database, SNAPSHOTS, 'readonly', async (transaction) =>
      requestResult<unknown>(transaction.objectStore(SNAPSHOTS).get(input.snapshotId)));
    if (!isRecord(raw)) {
      throw new M9StoreError('SNAPSHOT_NOT_FOUND', `No M9 snapshot exists for ${input.snapshotId}`);
    }
    if (raw.worldId !== worldId || raw.branchId !== branchId) {
      throw new M9StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${input.snapshotId} belongs to another world or branch`);
    }
    if (raw.worldKey !== worldKey) {
      throw new M9StoreError('SNAPSHOT_CORRUPT', `Snapshot ${input.snapshotId} worldKey does not match its identity`);
    }
    return this.createBranch({
      worldId,
      branchId,
      label: parsedLabel,
      from: { snapshotId: input.snapshotId },
    });
  }

  // -------------------------------------------------------------------------
  // m9Mods lifecycle (design §4.1, §8.2, I-36, I-39)
  // -------------------------------------------------------------------------

  async installModRecord(bytes: Uint8Array, fileName?: string): Promise<M9ModRecord> {
    if (!(bytes instanceof Uint8Array)) {
      throw new TypeError('M9 mod package input must be a Uint8Array');
    }
    const existing = (await this.readRawMods()).map(parseModRecord);
    const baseRegistry = createM9ContentRegistry();
    const resolvableDefinitions = [
      ...baseRegistry.definitions().map((definition) => ({
        id: definition.id,
        kind: definition.kind,
        data: definition.data,
      })),
      ...rawResolvableDefinitions(existing),
    ];
    // 1. Package validation: pure, deterministic, zero writes on failure.
    const validated = validateM9ModPackage(bytes, { resolvableDefinitions });
    const manifest = validated.manifest;
    const sameId = existing.find((record) => record.modId === manifest.id);
    if (sameId !== undefined) {
      if (sameId.packageHash === validated.packageHash) return sameId;
      throw new M9ModError(
        'MOD_ALREADY_INSTALLED',
        `mod ${manifest.id} is already installed with a different package hash; remove it first`,
      );
    }
    if (existing.length >= M9_MAX_MODS_INSTALLED) {
      throw new M9ModError('MOD_LIMIT', `installed mod count would exceed ${M9_MAX_MODS_INSTALLED}`);
    }
    // 2. Closure resolution against the enabled installed set + this package.
    const enabledExisting = existing.filter((record) => record.enabled);
    const installed = enabledExisting.map((record) =>
      verifiedInstalledMod(record, resolvableDefinitions));
    installed.push({ manifest, content: validated.package.content as M9ModContent });
    const resolved = resolveM9ModSet(installed, [manifest.id]);
    const built = buildM9ContentRegistry(baseRegistry, installed, resolved.closureIds);
    const record: M9ModRecord = {
      modId: manifest.id,
      version: manifest.version,
      mode: manifest.mode,
      manifest,
      packageHash: validated.packageHash,
      packageBytesBase64: bytesToBase64(bytes),
      packageByteLength: bytes.byteLength,
      contentHash: built.manifestHash,
      enabled: true,
      installedAtEpochMs: this.timestamp(),
      fileName: normalizeModFileName(fileName, manifest),
    };
    const database = await this.getDatabase();
    return withTransaction(database, MODS, 'readwrite', async (transaction) => {
      const mods = transaction.objectStore(MODS);
      const rawCurrent = await requestResult<unknown>(mods.get(manifest.id));
      if (rawCurrent !== undefined) {
        const current = parseModRecord(rawCurrent);
        if (current.packageHash === record.packageHash) return current;
        throw new M9ModError('MOD_ALREADY_INSTALLED', `mod ${manifest.id} is already installed with a different package hash`);
      }
      const count = await requestResult<number>(mods.count());
      if (count >= M9_MAX_MODS_INSTALLED) {
        throw new M9ModError('MOD_LIMIT', `installed mod count would exceed ${M9_MAX_MODS_INSTALLED}`);
      }
      await requestResult(mods.put(record));
      return record;
    });
  }

  async listModRecords(): Promise<M9ModRecord[]> {
    const records = (await this.readRawMods()).map(parseModRecord);
    return records.sort((left, right) => compareStableIds(left.modId, right.modId));
  }

  async getModRecord(modId: string): Promise<M9ModRecord | undefined> {
    const database = await this.getDatabase();
    const raw = await withTransaction(database, MODS, 'readonly', async (transaction) =>
      requestResult<unknown>(transaction.objectStore(MODS).get(modId)));
    return raw === undefined ? undefined : parseModRecord(raw);
  }

  async exportModRecord(modId: string): Promise<M9ModExport> {
    const record = await this.getModRecord(modId);
    if (record === undefined) {
      throw new M9StoreError('MOD_NOT_FOUND', `mod ${modId} is not installed`);
    }
    const bytes = base64ToBytes(record.packageBytesBase64);
    if (bytes === null || bytes.byteLength !== record.packageByteLength) {
      throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${modId} package bytes are corrupted`);
    }
    return {
      fileName: record.fileName,
      base64: record.packageBytesBase64,
      sha256: sha256BytesHex(bytes),
      byteLength: bytes.byteLength,
    };
  }

  async pinCheck(modId: string): Promise<M9PinCheckResult> {
    if (typeof modId !== 'string' || modId.length === 0) {
      throw new M9StoreError('INVALID_IDENTITY', 'M9 modId must be a non-empty string');
    }
    const database = await this.getDatabase();
    const { rawWorlds, rawBranches } = await withTransaction(
      database,
      [WORLDS, BRANCHES],
      'readonly',
      async (transaction) => {
        const worlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
        const branches = await requestResult<unknown[]>(transaction.objectStore(BRANCHES).getAll());
        return { rawWorlds: worlds, rawBranches: branches };
      },
    );
    const pins = collectModPins(rawWorlds, rawBranches, modId);
    return { modId, pinned: pins.length > 0, pins };
  }

  async deleteModRecord(modId: string): Promise<void> {
    if (typeof modId !== 'string' || modId.length === 0) {
      throw new M9StoreError('INVALID_IDENTITY', 'M9 modId must be a non-empty string');
    }
    const database = await this.getDatabase();
    await withTransaction(database, [MODS, WORLDS, BRANCHES], 'readwrite', async (transaction) => {
      const mods = transaction.objectStore(MODS);
      const rawRecord = await requestResult<unknown>(mods.get(modId));
      if (rawRecord === undefined) {
        throw new M9StoreError('MOD_NOT_FOUND', `mod ${modId} is not installed`);
      }
      const rawWorlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
      const rawBranches = await requestResult<unknown[]>(transaction.objectStore(BRANCHES).getAll());
      if (collectModPins(rawWorlds, rawBranches, modId).length > 0) {
        throw new M9StoreError('MOD_IN_USE', `mod ${modId} is pinned by a stored world and cannot be removed`);
      }
      await requestResult(mods.delete(modId));
    });
  }

  async setModEnabled(modId: string, enabled: boolean): Promise<M9ModRecord> {
    if (typeof modId !== 'string' || modId.length === 0) {
      throw new M9StoreError('INVALID_IDENTITY', 'M9 modId must be a non-empty string');
    }
    const database = await this.getDatabase();
    return withTransaction(database, [MODS, WORLDS, BRANCHES], 'readwrite', async (transaction) => {
      const mods = transaction.objectStore(MODS);
      const rawRecord = await requestResult<unknown>(mods.get(modId));
      if (rawRecord === undefined) {
        throw new M9StoreError('MOD_NOT_FOUND', `mod ${modId} is not installed`);
      }
      const record = parseModRecord(rawRecord);
      if (!enabled) {
        const rawWorlds = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
        const rawBranches = await requestResult<unknown[]>(transaction.objectStore(BRANCHES).getAll());
        if (collectModPins(rawWorlds, rawBranches, modId).length > 0) {
          throw new M9StoreError('MOD_IN_USE', `mod ${modId} is pinned by a stored world and cannot be disabled`);
        }
        if (!record.enabled) return record;
        const updated: M9ModRecord = { ...record, enabled: false };
        await requestResult(mods.put(updated));
        return updated;
      }
      if (record.enabled) return record;
      const all = (await requestResult<unknown[]>(mods.getAll())).map(parseModRecord);
      const baseRegistry = createM9ContentRegistry();
      const resolvableDefinitions = [
        ...baseRegistry.definitions().map((definition) => ({
          id: definition.id,
          kind: definition.kind,
          data: definition.data,
        })),
        ...rawResolvableDefinitions(all),
      ];
      const enabledRecords = all
        .filter((entry) => entry.enabled || entry.modId === modId)
        .sort((left, right) => compareStableIds(left.modId, right.modId));
      const installed = enabledRecords.map((entry) => verifiedInstalledMod(entry, resolvableDefinitions));
      const resolved = resolveM9ModSet(installed, [modId]);
      const built = buildM9ContentRegistry(baseRegistry, installed, resolved.closureIds);
      const updated: M9ModRecord = { ...record, enabled: true, contentHash: built.manifestHash };
      await requestResult(mods.put(updated));
      return updated;
    });
  }

  async listScenarios(): Promise<M9ScenarioListItem[]> {
    const baseRegistry = createM9ContentRegistry();
    const base = m9Content(baseRegistry);
    const allRecords = await this.listModRecords();
    const enabledRecords = allRecords.filter((record) => record.enabled);
    const resolvableDefinitions = [
      ...baseRegistry.definitions().map((definition) => ({
        id: definition.id,
        kind: definition.kind,
        data: definition.data,
      })),
      ...rawResolvableDefinitions(allRecords),
    ];
    let installed: M9InstalledMod[];
    try {
      installed = enabledRecords.map((record) => verifiedInstalledMod(record, resolvableDefinitions));
    } catch {
      installed = [];
    }
    const items: M9ScenarioListItem[] = [{
      scenarioId: M9_STANDARD_SCENARIO_ID,
      labelKey: base.standardScenario.labelKey,
      descriptionKey: base.standardScenario.descriptionKey,
      iconAssetPath: base.standardScenario.iconPath,
      mode: 'standard',
      modIds: [],
      modClosureReady: true,
      baseRules: 'include',
    }];
    for (const record of enabledRecords) {
      const installedMod = installed.find((entry) => entry.manifest.id === record.modId);
      if (installedMod === undefined) continue;
      for (const pack of installedMod.content.packs) {
        for (const definition of pack.definitions) {
          if (definition.kind !== 'm9_scenario') continue;
          const parsed = m9ScenarioDefinitionSchema.safeParse(definition.data);
          if (!parsed.success) continue;
          let closureReady = true;
          let reasonCode: string | undefined;
          try {
            resolveM9Scenario(installed, definition.id, baseRegistry);
          } catch (error) {
            closureReady = false;
            reasonCode = error instanceof M9ModError ? error.code : 'MOD_SCENARIO_INVALID';
          }
          items.push({
            scenarioId: definition.id,
            labelKey: parsed.data.labelKey,
            descriptionKey: parsed.data.descriptionKey,
            iconAssetPath: parsed.data.iconPath ?? null,
            mode: record.mode,
            modIds: [...parsed.data.modIds],
            modClosureReady: closureReady,
            baseRules: parsed.data.baseRules,
            ...(reasonCode === undefined ? {} : { reasonCode }),
          });
        }
      }
    }
    return items.sort((left, right) => {
      if (left.scenarioId === M9_STANDARD_SCENARIO_ID) return -1;
      if (right.scenarioId === M9_STANDARD_SCENARIO_ID) return 1;
      return compareStableIds(left.scenarioId, right.scenarioId);
    });
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

function existingExisting(existingWorld: unknown, existingBranches: readonly unknown[]): boolean {
  return existingWorld !== undefined || existingBranches.length > 0;
}

export interface M9SaveStore {
  save(
    state: M9WorldState,
    events: readonly unknown[],
    options: M9SaveOptions,
  ): Promise<M9SaveOutcome>;
  loadM9(worldId: string, branchId: string): Promise<M9LoadResult>;
  readArchivedEvents(worldId: string, branchId: string): Promise<readonly M9ArchiveEvent[]>;
  listStored(): Promise<M9WorldListItem[]>;
  importPortable(bytes: Uint8Array): Promise<M9ImportOutcome>;
  migrateStored(sourceWorldId: string): Promise<M9StoredMigrationOutcome>;
  createBranch(input: M9CreateBranchInput): Promise<M9BranchRecord>;
  listBranches(worldId: string): Promise<M9BranchListItem[]>;
  renameBranch(input: M9RenameBranchInput): Promise<M9BranchRecord>;
  deleteBranch(input: M9DeleteBranchInput): Promise<void>;
  deleteWorld(worldId: string): Promise<void>;
  createSnapshot(input: M9CreateSnapshotInput): Promise<M9SnapshotRecord>;
  listSnapshots(input: M9ListSnapshotsInput): Promise<M9SnapshotSummary[]>;
  deleteSnapshot(input: M9DeleteSnapshotInput): Promise<void>;
  restoreSnapshot(input: M9RestoreSnapshotInput): Promise<M9BranchRecord>;
  installModRecord(bytes: Uint8Array, fileName?: string): Promise<M9ModRecord>;
  listModRecords(): Promise<M9ModRecord[]>;
  getModRecord(modId: string): Promise<M9ModRecord | undefined>;
  exportModRecord(modId: string): Promise<M9ModExport>;
  deleteModRecord(modId: string): Promise<void>;
  setModEnabled(modId: string, enabled: boolean): Promise<M9ModRecord>;
  pinCheck(modId: string): Promise<M9PinCheckResult>;
  listScenarios(): Promise<M9ScenarioListItem[]>;
  close(): void;
}

export function openM9SaveStore(options: M9SaveStoreOptions): M9SaveStore {
  return new IndexedDbM9SaveStore(options);
}
