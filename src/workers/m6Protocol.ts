import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import {
  m6CommandSchema,
  type M6PublicCommand,
} from '../simulation/core/m6Commands';
import type { M6CommandResult } from '../simulation/core/m6Engine';
import type {
  M6InstitutionQueryRow,
  M6KnowledgeQueryRow,
  M6NationQueryRow,
  M6ResearchQueryRow,
  M6SettlementCivicsQueryRow,
  M6WarQueryRow,
} from '../simulation/core/m6Queries';
import { M5_PROFESSION_IDS } from '../simulation/core/m5Types';
import type { M6ArchiveEvent, M6WorldState } from '../simulation/core/m6Types';
import type { M6SaveOutcome, M6WorldListItem } from '../persistence/m6Store';

export type M6AdvanceCommand = Extract<M6PublicCommand, { readonly kind: 'advance' }>;
export type M6NonAdvanceCommand = Exclude<M6PublicCommand, { readonly kind: 'advance' }>;

export interface M6CancelledAdvanceResult {
  readonly status: 'cancelled';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
}

export type M6AdvanceResult = M6CommandResult | M6CancelledAdvanceResult;

export interface M6AdvanceProgress {
  readonly completedMonths: number;
  readonly totalMonths: number;
  readonly revision: number;
  readonly monthIndex: number;
}

export type M6ProgressListener = (progress: M6AdvanceProgress) => void | Promise<void>;

/**
 * Query kinds mirror the six read-only `src/simulation/core/m6Queries.ts`
 * producers one-to-one (`listNations` -> `list_nations`, etc.). They are
 * payload-free; every result is a read-only projection of the loaded world.
 */
export const m6EngineQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list_nations') }).strict(),
  z.object({ kind: z.literal('list_settlements_civics') }).strict(),
  z.object({ kind: z.literal('list_institutions') }).strict(),
  z.object({ kind: z.literal('list_knowledge') }).strict(),
  z.object({ kind: z.literal('list_research') }).strict(),
  z.object({ kind: z.literal('list_wars') }).strict(),
]);
export type M6EngineQuery = z.infer<typeof m6EngineQuerySchema>;

export type M6EngineQueryResult =
  | { readonly kind: 'list_nations'; readonly value: readonly M6NationQueryRow[] }
  | { readonly kind: 'list_settlements_civics'; readonly value: readonly M6SettlementCivicsQueryRow[] }
  | { readonly kind: 'list_institutions'; readonly value: readonly M6InstitutionQueryRow[] }
  | { readonly kind: 'list_knowledge'; readonly value: readonly M6KnowledgeQueryRow[] }
  | { readonly kind: 'list_research'; readonly value: readonly M6ResearchQueryRow[] }
  | { readonly kind: 'list_wars'; readonly value: readonly M6WarQueryRow[] };

const m5ProfessionIdSchema = z.string().refine(
  (value) => (M5_PROFESSION_IDS as readonly string[]).includes(value),
  { message: 'Unknown M5 starting profession' },
);

export const m6WorkerOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    seed: z.string().min(1).max(128),
    professionId: m5ProfessionIdSchema.nullable().optional(),
  }).strict(),
  z.object({ type: z.literal('load'), worldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('listStored') }).strict(),
  z.object({ type: z.literal('migrateStored'), sourceWorldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('save') }).strict(),
  z.object({ type: z.literal('command'), command: m6CommandSchema }).strict(),
  z.object({ type: z.literal('advance'), command: m6CommandSchema }).strict(),
  z.object({ type: z.literal('cancel'), commandId: z.string().min(1).max(160) }).strict(),
  z.object({ type: z.literal('query'), query: m6EngineQuerySchema }).strict(),
  z.object({ type: z.literal('export'), worldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('importPortable'), text: z.string() }).strict(),
]);
export type M6WorkerOperation = z.infer<typeof m6WorkerOperationSchema>;

export const m6WorkerRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  operation: m6WorkerOperationSchema,
}).strict();
export type M6WorkerRequest = z.infer<typeof m6WorkerRequestSchema>;

export const M6_WORKER_ERROR_CODES = [
  'INVALID_REQUEST',
  'INVALID_QUERY',
  'NO_WORLD',
  'NOT_FOUND',
  'CORRUPT',
  'STALE_HEAD',
  'SAVE_CONFLICT',
  'MIGRATION_CONFLICT',
  'EXPORT_TOO_LARGE',
  'IMPORT_TOO_LARGE',
  'IMPORT_INVALID_JSON',
  'IMPORT_INVALID_FORMAT',
  'IMPORT_INVALID_STATE',
  'IMPORT_INCOMPATIBLE',
  'IMPORT_CHECKSUM_MISMATCH',
  'ARCHIVE_ERROR',
  'ENGINE_ERROR',
  'WORKER_FAILED',
  'CLIENT_CLOSED',
  'PROTOCOL_ERROR',
] as const;
export type M6WorkerErrorCode = (typeof M6_WORKER_ERROR_CODES)[number];

export const m6WorkerErrorSchema = z.object({
  code: z.enum(M6_WORKER_ERROR_CODES),
  message: z.string(),
}).strict();
export type M6WorkerErrorPayload = z.infer<typeof m6WorkerErrorSchema>;

export const m6WorkerProgressSchema = z.object({
  completedMonths: z.number().int().min(0),
  totalMonths: z.number().int().min(1),
  revision: z.number().int().min(0),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

export const m6WorkerProgressMessageSchema = z.object({
  requestId: z.string().min(1).max(128),
  progress: m6WorkerProgressSchema,
}).strict();
export type M6WorkerProgressMessage = {
  readonly requestId: string;
  readonly progress: M6AdvanceProgress;
};

export const m6WorkerResponseSchema = z.union([
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(true),
    value: z.unknown(),
  }).strict(),
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(false),
    error: m6WorkerErrorSchema,
  }).strict(),
]);
export type M6WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: unknown }
  | { readonly requestId: string; readonly ok: false; readonly error: M6WorkerErrorPayload };

export type M6WorkerValue =
  | M6WorldState
  | M6CommandResult
  | M6AdvanceResult
  | M6EngineQueryResult
  | readonly M6WorldListItem[]
  | M6SaveOutcome
  | readonly M6ArchiveEvent[]
  | string
  | boolean;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
