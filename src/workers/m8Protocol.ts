import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { M5_PROFESSION_IDS } from '../simulation/core/m5Types';
import {
  m8CommandSchema,
  type M8PublicCommand,
} from '../simulation/core/m8Commands';
import type { M8CommandResult } from '../simulation/core/m8Engine';
import type {
  M8LegendsOverviewResult,
} from '../simulation/core/m8Queries';
import type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
} from '../simulation/core/m7Queries';
import {
  M8_MAX_BRANCH_LABEL_LENGTH,
  type M8WorldState,
} from '../simulation/core/m8Types';
import type {
  LegendsEntryDetail,
  LegendsListPage,
} from '../simulation/history/types';
import type {
  M8BranchListItem,
  M8BranchRecord,
  M8CreateBranchInput,
  M8CreateSnapshotInput,
  M8DeleteBranchInput,
  M8DeleteSnapshotInput,
  M8ListSnapshotsInput,
  M8RenameBranchInput,
  M8RestoreSnapshotInput,
  M8SaveOutcome,
  M8SnapshotSummary,
  M8WorldListItem,
} from '../persistence/m8Store';
import { M6_WORKER_ERROR_CODES } from './m6Protocol';

export type M8AdvanceCommand = Extract<M8PublicCommand, { readonly kind: 'advance' }>;
export type M8NonAdvanceCommand = Exclude<M8PublicCommand, { readonly kind: 'advance' }>;

export interface M8CancelledAdvanceResult {
  readonly status: 'cancelled';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
}

export type M8AdvanceResult = M8CommandResult | M8CancelledAdvanceResult;

export interface M8AdvanceProgress {
  readonly completedMonths: number;
  readonly totalMonths: number;
  readonly revision: number;
  readonly monthIndex: number;
}

export type M8ProgressListener = (progress: M8AdvanceProgress) => void | Promise<void>;

/**
 * Historical-start `create` result: either the stored world state or an
 * explicit cancelled status (design §5.1; mid-prehistory cancel writes zero
 * records). M8WorldState has no `status` field, so the union stays unambiguous.
 */
export interface M8CreateCancelledResult {
  readonly status: 'cancelled';
  readonly monthsCompleted: number;
  readonly totalMonths: number;
}

export type M8CreateWorldResult = M8WorldState | M8CreateCancelledResult;

export function isM8CreateCancelled(value: M8CreateWorldResult): value is M8CreateCancelledResult {
  return typeof value === 'object' && value !== null && 'status' in value
    && (value as { readonly status?: unknown }).status === 'cancelled';
}

export type M8PortableEncoding = 'gzip' | 'none';

/** `export` result (design §8.1): file bytes as base64 plus integrity metadata. */
export interface M8ExportResult {
  readonly fileName: string;
  readonly encoding: M8PortableEncoding;
  readonly base64: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export const M8_WORKER_OPERATION_TYPES = [
  'create',
  'load',
  'listStored',
  'migrateStored',
  'save',
  'command',
  'advance',
  'cancel',
  'query',
  'export',
  'importPortable',
  'createSnapshot',
  'listSnapshots',
  'deleteSnapshot',
  'restoreSnapshot',
  'createBranch',
  'renameBranch',
  'deleteBranch',
  'listBranches',
] as const;

const worldIdSchema = z.string().min(1).max(64);
const branchIdSchema = z.string().min(1).max(128);
const snapshotIdSchema = z.string().min(1).max(160);
const labelSchema = z.string().min(1).max(M8_MAX_BRANCH_LABEL_LENGTH);

const m5ProfessionIdSchema = z.string().refine(
  (value) => (M5_PROFESSION_IDS as readonly string[]).includes(value),
  { message: 'Unknown M5 starting profession' },
);

const historicalStartMonthsSchema = z.union([
  z.literal(0),
  z.literal(60),
  z.literal(120),
  z.literal(180),
  z.literal(240),
]);

/**
 * Query kinds: the six frozen M7 `list_*` kinds are payload-free exactly as
 * in m7Protocol; the three Legends Mode kinds carry their documented payloads
 * (`legends_list` takes `{ kind, page }`, `legends_entry` takes `{ entryId }`).
 */
export const m8EngineQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list_ruins') }).strict(),
  z.object({ kind: z.literal('list_artifacts') }).strict(),
  z.object({ kind: z.literal('list_creatures') }).strict(),
  z.object({ kind: z.literal('list_pacts') }).strict(),
  z.object({ kind: z.literal('list_realms') }).strict(),
  z.object({ kind: z.literal('list_breakthroughs') }).strict(),
  z.object({ kind: z.literal('legends_overview') }).strict(),
  z.object({
    kind: z.literal('legends_list'),
    payload: z.object({
      kind: z.string().min(1).max(64),
      page: z.number().int(),
    }).strict(),
  }).strict(),
  z.object({
    kind: z.literal('legends_entry'),
    payload: z.object({
      entryId: z.string().min(1).max(160),
    }).strict(),
  }).strict(),
]);
export type M8EngineQuery = z.infer<typeof m8EngineQuerySchema>;

export type M8EngineQueryResult =
  | { readonly kind: 'list_ruins'; readonly value: readonly M7RuinQueryRow[] }
  | { readonly kind: 'list_artifacts'; readonly value: readonly M7ArtifactQueryRow[] }
  | { readonly kind: 'list_creatures'; readonly value: readonly M7CreatureQueryRow[] }
  | { readonly kind: 'list_pacts'; readonly value: readonly M7PactQueryRow[] }
  | { readonly kind: 'list_realms'; readonly value: readonly M7RealmQueryRow[] }
  | { readonly kind: 'list_breakthroughs'; readonly value: M7BreakthroughQueryResult }
  | { readonly kind: 'legends_overview'; readonly value: M8LegendsOverviewResult }
  | { readonly kind: 'legends_list'; readonly value: LegendsListPage }
  | { readonly kind: 'legends_entry'; readonly value: LegendsEntryDetail };

const fromSchema = z.union([
  z.literal('head'),
  z.object({ snapshotId: snapshotIdSchema }).strict(),
]);

const createBranchOperation = z.object({
  type: z.literal('createBranch'),
  worldId: worldIdSchema,
  branchId: branchIdSchema,
  label: labelSchema,
  from: fromSchema,
}).strict();

export const m8WorkerOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    seed: z.string().min(1).max(128),
    professionId: m5ProfessionIdSchema.nullable().optional(),
    historicalStartMonths: historicalStartMonthsSchema.optional(),
    commandId: z.string().min(1).max(160).optional(),
  }).strict(),
  z.object({ type: z.literal('load'), worldId: worldIdSchema, branchId: branchIdSchema }).strict(),
  z.object({ type: z.literal('listStored') }).strict(),
  z.object({ type: z.literal('migrateStored'), sourceWorldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('save') }).strict(),
  z.object({ type: z.literal('command'), command: m8CommandSchema }).strict(),
  z.object({ type: z.literal('advance'), command: m8CommandSchema }).strict(),
  z.object({ type: z.literal('cancel'), commandId: z.string().min(1).max(160) }).strict(),
  z.object({ type: z.literal('query'), query: m8EngineQuerySchema }).strict(),
  z.object({ type: z.literal('export'), worldId: worldIdSchema, branchId: branchIdSchema }).strict(),
  z.object({ type: z.literal('importPortable'), base64: z.string() }).strict(),
  z.object({
    type: z.literal('createSnapshot'),
    worldId: worldIdSchema,
    branchId: branchIdSchema,
    label: labelSchema,
  }).strict(),
  z.object({
    type: z.literal('listSnapshots'),
    worldId: worldIdSchema,
    branchId: branchIdSchema,
  }).strict(),
  z.object({
    type: z.literal('deleteSnapshot'),
    worldId: worldIdSchema,
    branchId: branchIdSchema,
    snapshotId: snapshotIdSchema,
  }).strict(),
  z.object({
    type: z.literal('restoreSnapshot'),
    worldId: worldIdSchema,
    branchId: branchIdSchema,
    snapshotId: snapshotIdSchema,
    label: labelSchema,
  }).strict(),
  createBranchOperation,
  z.object({
    type: z.literal('renameBranch'),
    worldId: worldIdSchema,
    branchId: branchIdSchema,
    label: labelSchema,
  }).strict(),
  z.object({
    type: z.literal('deleteBranch'),
    worldId: worldIdSchema,
    branchId: branchIdSchema,
  }).strict(),
  z.object({ type: z.literal('listBranches'), worldId: worldIdSchema }).strict(),
]);
export type M8WorkerOperation = z.infer<typeof m8WorkerOperationSchema>;

export const m8WorkerRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  operation: m8WorkerOperationSchema,
}).strict();
export type M8WorkerRequest = z.infer<typeof m8WorkerRequestSchema>;

/**
 * M8 extends the closed M6/M7 worker error-code contract with the M8 archive
 * codes, store/branch/snapshot codes, historical-start validation and Legends
 * query codes (design §5.1, §6.2, §7, §8.1).
 */
export const M8_WORKER_ERROR_CODES = [
  ...M6_WORKER_ERROR_CODES,
  'IMPORT_INVALID_ARCHIVE',
  'IMPORT_UNSUPPORTED_VERSION',
  'INVALID_HISTORICAL_START',
  'INVALID_IDENTITY',
  'INVALID_STATE',
  'INVALID_LABEL',
  'CORRUPT_RECORD',
  'WORLD_ALREADY_EXISTS',
  'BRANCH_NOT_FOUND',
  'BRANCH_NAME_TAKEN',
  'BRANCH_LIMIT',
  'BRANCH_SOURCE_INVALID',
  'BRANCH_CANNOT_DELETE_MAIN',
  'BRANCH_HAS_CHILDREN',
  'SNAPSHOT_NOT_FOUND',
  'SNAPSHOT_LIMIT',
  'SNAPSHOT_CORRUPT',
  'LEGENDS_PAGE_OUT_OF_RANGE',
  'LEGENDS_ENTRY_NOT_FOUND',
  'LEGENDS_KIND_INVALID',
  'LEGENDS_LIMITS_INVALID',
] as const;
export type M8WorkerErrorCode = (typeof M8_WORKER_ERROR_CODES)[number];

export const m8WorkerErrorSchema = z.object({
  code: z.enum(M8_WORKER_ERROR_CODES),
  message: z.string(),
}).strict();
export type M8WorkerErrorPayload = z.infer<typeof m8WorkerErrorSchema>;

export const m8WorkerProgressSchema = z.object({
  completedMonths: z.number().int().min(0),
  totalMonths: z.number().int().min(1),
  revision: z.number().int().min(0),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

export const m8WorkerProgressMessageSchema = z.object({
  requestId: z.string().min(1).max(128),
  progress: m8WorkerProgressSchema,
}).strict();
export type M8WorkerProgressMessage = {
  readonly requestId: string;
  readonly progress: M8AdvanceProgress;
};

export const m8WorkerResponseSchema = z.union([
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(true),
    value: z.unknown(),
  }).strict(),
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(false),
    error: m8WorkerErrorSchema,
  }).strict(),
]);
export type M8WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: unknown }
  | { readonly requestId: string; readonly ok: false; readonly error: M8WorkerErrorPayload };

export type M8WorkerValue =
  | M8WorldState
  | M8CreateWorldResult
  | M8CommandResult
  | M8AdvanceResult
  | M8EngineQueryResult
  | readonly M8WorldListItem[]
  | readonly M8BranchListItem[]
  | M8BranchRecord
  | readonly M8SnapshotSummary[]
  | M8SnapshotSummary
  | M8SaveOutcome
  | M8ExportResult
  | boolean;

export type M8BranchOperationInput =
  | M8CreateBranchInput
  | M8RenameBranchInput
  | M8DeleteBranchInput
  | M8CreateSnapshotInput
  | M8ListSnapshotsInput
  | M8DeleteSnapshotInput
  | M8RestoreSnapshotInput;

// ---------------------------------------------------------------------------
// Base64 worker-message transport helpers (design §8.1)
// ---------------------------------------------------------------------------

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u;
const BINARY_CHUNK_SIZE = 0x4000;

function assertValidBase64(text: string): void {
  if (text.length === 0) return;
  if (text.length % 4 !== 0 || !BASE64_PATTERN.test(text)) {
    throw new RangeError('Invalid base64 text');
  }
}

/** Decoded byte length without allocating the decoded bytes. */
export function base64DecodedByteLength(text: string): number {
  assertValidBase64(text);
  if (text.length === 0) return 0;
  let padding = 0;
  if (text.endsWith('==')) padding = 2;
  else if (text.endsWith('=')) padding = 1;
  return (text.length / 4) * 3 - padding;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BINARY_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, Math.min(offset + BINARY_CHUNK_SIZE, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

export function base64ToBytes(text: string): Uint8Array {
  const expected = base64DecodedByteLength(text);
  if (expected === 0) return new Uint8Array(0);
  const binary = atob(text);
  if (binary.length !== expected) {
    throw new RangeError('Invalid base64 text');
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export { errorMessage } from './m6Protocol';
