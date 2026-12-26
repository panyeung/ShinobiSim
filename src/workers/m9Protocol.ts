import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { M5_PROFESSION_IDS } from '../simulation/core/m5Types';
import { m9CommandSchema, type M9PublicCommand } from '../simulation/core/m9Commands';
import type { M9CommandResult } from '../simulation/core/m9Engine';
import type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
  M9CharacterRulesResult,
  M9LegendsOverviewResult,
  M9RulesOverview,
} from '../simulation/core/m9Queries';
import {
  M9_HISTORICAL_START_MONTHS,
  M9_MAX_BRANCH_LABEL_LENGTH,
  M9_MOD_ERROR_CODES,
  M9_OP_NAMES,
  type M9WorldState,
} from '../simulation/core/m9Types';
import type {
  LegendsEntryDetail,
  LegendsListPage,
} from '../simulation/history/types';
import type {
  M9BranchListItem,
  M9BranchRecord,
  M9ModExport,
  M9ModRecord,
  M9SaveOutcome,
  M9ScenarioListItem,
  M9SnapshotSummary,
  M9WorldListItem,
} from '../persistence/m9Store';
import type { M9ModErrorCode, M9ModManifest, M9ModMode } from '../modding/m9Package';
import { M8_WORKER_ERROR_CODES } from './m8Protocol';

export type M9AdvanceCommand = Extract<M9PublicCommand, { readonly kind: 'advance' }>;
export type M9NonAdvanceCommand = Exclude<M9PublicCommand, { readonly kind: 'advance' }>;

export interface M9CancelledAdvanceResult {
  readonly status: 'cancelled';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
}

export type M9AdvanceResult = M9CommandResult | M9CancelledAdvanceResult;

export interface M9AdvanceProgress {
  readonly completedMonths: number;
  readonly totalMonths: number;
  readonly revision: number;
  readonly monthIndex: number;
}

export type M9ProgressListener = (progress: M9AdvanceProgress) => void | Promise<void>;

/**
 * Historical-start `create` result: either the stored world state or an
 * explicit cancelled status (design §5.1; mid-prehistory cancel writes zero
 * records). M9WorldState has no `status` field, so the union stays unambiguous.
 */
export interface M9CreateCancelledResult {
  readonly status: 'cancelled';
  readonly monthsCompleted: number;
  readonly totalMonths: number;
}

export type M9CreateWorldResult = M9WorldState | M9CreateCancelledResult;

export function isM9CreateCancelled(value: M9CreateWorldResult): value is M9CreateCancelledResult {
  return typeof value === 'object' && value !== null && 'status' in value
    && (value as { readonly status?: unknown }).status === 'cancelled';
}

export type M9PortableEncoding = 'gzip' | 'none';

/** `export` result (design §8.2): file bytes as base64 plus integrity metadata. */
export interface M9ExportResult {
  readonly fileName: string;
  readonly encoding: M9PortableEncoding;
  readonly base64: string;
  readonly sha256: string;
  readonly byteLength: number;
}

/** `listMods` row (design §8.2): the m9Mods record without the stored raw package bytes. */
export interface M9ModListItem {
  readonly modId: string;
  readonly version: string;
  readonly mode: M9ModMode;
  readonly manifest: M9ModManifest;
  readonly packageHash: string;
  readonly packageByteLength: number;
  readonly contentHash: string;
  readonly enabled: boolean;
  readonly installedAtEpochMs: number;
  readonly fileName: string;
}

/** `validateMod` success result (design §8.2): normalized manifest plus derived closure facts. */
export interface M9ValidateModSuccess {
  readonly ok: true;
  readonly manifest: M9ModManifest;
  readonly packageHash: string;
  readonly contentHash: string;
  readonly closure: readonly string[];
  readonly dependencyOrder: readonly string[];
  readonly sanitizedCount: number;
  readonly warnings: readonly string[];
}

export interface M9ValidateModFailure {
  readonly ok: false;
  readonly code: M9ModErrorCode;
  readonly message: string;
}

export type M9ValidateModResult = M9ValidateModSuccess | M9ValidateModFailure;

/** The 26 worker operations come from the single contract table (design §8.2). */
export const M9_WORKER_OPERATION_TYPES = M9_OP_NAMES;

const worldIdSchema = z.string().min(1).max(64);
const branchIdSchema = z.string().min(1).max(128);
const snapshotIdSchema = z.string().min(1).max(160);
const labelSchema = z.string().min(1).max(M9_MAX_BRANCH_LABEL_LENGTH);
const modIdSchema = z.string().min(1).max(64);

const m5ProfessionIdSchema = z.string().refine(
  (value) => (M5_PROFESSION_IDS as readonly string[]).includes(value),
  { message: 'Unknown M5 starting profession' },
);

const historicalStartMonthsSchema = z.union([
  z.literal(M9_HISTORICAL_START_MONTHS[0]),
  z.literal(M9_HISTORICAL_START_MONTHS[1]),
  z.literal(M9_HISTORICAL_START_MONTHS[2]),
  z.literal(M9_HISTORICAL_START_MONTHS[3]),
  z.literal(M9_HISTORICAL_START_MONTHS[4]),
]);

/**
 * Query kinds: the nine frozen M8 kinds (six payload-free `list_*` plus the
 * three Legends kinds) and the two M9 rule reads (`rules_overview` is
 * payload-free; `character_rules` takes `{ characterId }`), design §8.2.
 */
export const m9EngineQuerySchema = z.discriminatedUnion('kind', [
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
  z.object({ kind: z.literal('rules_overview') }).strict(),
  z.object({
    kind: z.literal('character_rules'),
    payload: z.object({
      characterId: z.string().min(1).max(64),
    }).strict(),
  }).strict(),
]);
export type M9EngineQuery = z.infer<typeof m9EngineQuerySchema>;

export type M9EngineQueryResult =
  | { readonly kind: 'list_ruins'; readonly value: readonly M7RuinQueryRow[] }
  | { readonly kind: 'list_artifacts'; readonly value: readonly M7ArtifactQueryRow[] }
  | { readonly kind: 'list_creatures'; readonly value: readonly M7CreatureQueryRow[] }
  | { readonly kind: 'list_pacts'; readonly value: readonly M7PactQueryRow[] }
  | { readonly kind: 'list_realms'; readonly value: readonly M7RealmQueryRow[] }
  | { readonly kind: 'list_breakthroughs'; readonly value: M7BreakthroughQueryResult }
  | { readonly kind: 'legends_overview'; readonly value: M9LegendsOverviewResult }
  | { readonly kind: 'legends_list'; readonly value: LegendsListPage }
  | { readonly kind: 'legends_entry'; readonly value: LegendsEntryDetail }
  | { readonly kind: 'rules_overview'; readonly value: M9RulesOverview }
  | { readonly kind: 'character_rules'; readonly value: M9CharacterRulesResult };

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

export const m9WorkerOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    seed: z.string().min(1).max(128),
    professionId: m5ProfessionIdSchema.nullable().optional(),
    historicalStartMonths: historicalStartMonthsSchema.optional(),
    commandId: z.string().min(1).max(160).optional(),
    scenarioId: z.string().min(1).max(128).optional(),
    modIds: z.array(z.string().min(1).max(64)).max(8).optional(),
  }).strict(),
  z.object({ type: z.literal('load'), worldId: worldIdSchema, branchId: branchIdSchema }).strict(),
  z.object({ type: z.literal('listStored') }).strict(),
  z.object({ type: z.literal('migrateStored'), sourceWorldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('save') }).strict(),
  z.object({ type: z.literal('command'), command: m9CommandSchema }).strict(),
  z.object({ type: z.literal('advance'), command: m9CommandSchema }).strict(),
  z.object({ type: z.literal('cancel'), commandId: z.string().min(1).max(160) }).strict(),
  z.object({ type: z.literal('query'), query: m9EngineQuerySchema }).strict(),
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
  z.object({ type: z.literal('validateMod'), base64: z.string() }).strict(),
  z.object({
    type: z.literal('installMod'),
    base64: z.string(),
    fileName: z.string().min(1).max(200).optional(),
  }).strict(),
  z.object({ type: z.literal('listMods') }).strict(),
  z.object({ type: z.literal('removeMod'), modId: modIdSchema }).strict(),
  z.object({
    type: z.literal('setModEnabled'),
    modId: modIdSchema,
    enabled: z.boolean(),
  }).strict(),
  z.object({ type: z.literal('exportMod'), modId: modIdSchema }).strict(),
  z.object({ type: z.literal('listScenarios') }).strict(),
]);
export type M9WorkerOperation = z.infer<typeof m9WorkerOperationSchema>;

export const m9WorkerRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  operation: m9WorkerOperationSchema,
}).strict();
export type M9WorkerRequest = z.infer<typeof m9WorkerRequestSchema>;

/**
 * M9 extends the closed M8 worker error-code contract with the MOD_* package
 * codes, the new store/scenario pin codes and the three RULE_* month failure
 * codes (design §8.4). M8 codes stay first and unchanged.
 */
export const M9_WORKER_ERROR_CODES = [
  ...M8_WORKER_ERROR_CODES,
  ...M9_MOD_ERROR_CODES,
  'MOD_MISSING',
  'MOD_MANIFEST_PIN_MISMATCH',
  'SCENARIO_NOT_FOUND',
  'SCENARIO_MODS_MISMATCH',
  'SCENARIO_HISTORICAL_UNSUPPORTED',
  'RULE_FIRE_LIMIT',
  'RULE_EVALUATION_LIMIT',
  'RULE_STATE_LIMIT',
] as const;
export type M9WorkerErrorCode = (typeof M9_WORKER_ERROR_CODES)[number];

export const m9WorkerErrorSchema = z.object({
  code: z.enum(M9_WORKER_ERROR_CODES),
  message: z.string(),
}).strict();
export type M9WorkerErrorPayload = z.infer<typeof m9WorkerErrorSchema>;

export const m9WorkerProgressSchema = z.object({
  completedMonths: z.number().int().min(0),
  totalMonths: z.number().int().min(1),
  revision: z.number().int().min(0),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

export const m9WorkerProgressMessageSchema = z.object({
  requestId: z.string().min(1).max(128),
  progress: m9WorkerProgressSchema,
}).strict();
export type M9WorkerProgressMessage = {
  readonly requestId: string;
  readonly progress: M9AdvanceProgress;
};

export const m9WorkerResponseSchema = z.union([
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(true),
    value: z.unknown(),
  }).strict(),
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(false),
    error: m9WorkerErrorSchema,
  }).strict(),
]);
export type M9WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: unknown }
  | { readonly requestId: string; readonly ok: false; readonly error: M9WorkerErrorPayload };

export type M9WorkerValue =
  | M9WorldState
  | M9CreateWorldResult
  | M9CommandResult
  | M9AdvanceResult
  | M9EngineQueryResult
  | readonly M9WorldListItem[]
  | readonly M9BranchListItem[]
  | M9BranchRecord
  | readonly M9SnapshotSummary[]
  | M9SnapshotSummary
  | M9SaveOutcome
  | M9ExportResult
  | M9ModRecord
  | readonly M9ModListItem[]
  | M9ModExport
  | readonly M9ScenarioListItem[]
  | M9ValidateModResult
  | boolean;

export {
  base64DecodedByteLength,
  base64ToBytes,
  bytesToBase64,
  errorMessage,
} from './m8Protocol';
