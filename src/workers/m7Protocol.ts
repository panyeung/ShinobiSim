import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { M5_PROFESSION_IDS } from '../simulation/core/m5Types';
import {
  m7CommandSchema,
  type M7PublicCommand,
} from '../simulation/core/m7Commands';
import type { M7CommandResult } from '../simulation/core/m7Engine';
import type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
} from '../simulation/core/m7Queries';
import type { M7WorldState } from '../simulation/core/m7Types';
import type { M7SaveOutcome, M7WorldListItem } from '../persistence/m7Store';
import { M6_WORKER_ERROR_CODES } from './m6Protocol';

export type M7AdvanceCommand = Extract<M7PublicCommand, { readonly kind: 'advance' }>;
export type M7NonAdvanceCommand = Exclude<M7PublicCommand, { readonly kind: 'advance' }>;

export interface M7CancelledAdvanceResult {
  readonly status: 'cancelled';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
}

export type M7AdvanceResult = M7CommandResult | M7CancelledAdvanceResult;

export interface M7AdvanceProgress {
  readonly completedMonths: number;
  readonly totalMonths: number;
  readonly revision: number;
  readonly monthIndex: number;
}

export type M7ProgressListener = (progress: M7AdvanceProgress) => void | Promise<void>;

/**
 * Query kinds mirror the six read-only `src/simulation/core/m7Queries.ts`
 * producers one-to-one (`listRuins` -> `list_ruins`, etc.). They are
 * payload-free; every result is a read-only projection of the loaded world.
 */
export const m7EngineQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list_ruins') }).strict(),
  z.object({ kind: z.literal('list_artifacts') }).strict(),
  z.object({ kind: z.literal('list_creatures') }).strict(),
  z.object({ kind: z.literal('list_pacts') }).strict(),
  z.object({ kind: z.literal('list_realms') }).strict(),
  z.object({ kind: z.literal('list_breakthroughs') }).strict(),
]);
export type M7EngineQuery = z.infer<typeof m7EngineQuerySchema>;

export type M7EngineQueryResult =
  | { readonly kind: 'list_ruins'; readonly value: readonly M7RuinQueryRow[] }
  | { readonly kind: 'list_artifacts'; readonly value: readonly M7ArtifactQueryRow[] }
  | { readonly kind: 'list_creatures'; readonly value: readonly M7CreatureQueryRow[] }
  | { readonly kind: 'list_pacts'; readonly value: readonly M7PactQueryRow[] }
  | { readonly kind: 'list_realms'; readonly value: readonly M7RealmQueryRow[] }
  | { readonly kind: 'list_breakthroughs'; readonly value: M7BreakthroughQueryResult };

const m5ProfessionIdSchema = z.string().refine(
  (value) => (M5_PROFESSION_IDS as readonly string[]).includes(value),
  { message: 'Unknown M5 starting profession' },
);

export const m7WorkerOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    seed: z.string().min(1).max(128),
    professionId: m5ProfessionIdSchema.nullable().optional(),
  }).strict(),
  z.object({ type: z.literal('load'), worldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('listStored') }).strict(),
  z.object({ type: z.literal('migrateStored'), sourceWorldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('save') }).strict(),
  z.object({ type: z.literal('command'), command: m7CommandSchema }).strict(),
  z.object({ type: z.literal('advance'), command: m7CommandSchema }).strict(),
  z.object({ type: z.literal('cancel'), commandId: z.string().min(1).max(160) }).strict(),
  z.object({ type: z.literal('query'), query: m7EngineQuerySchema }).strict(),
  z.object({ type: z.literal('export'), worldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('importPortable'), text: z.string() }).strict(),
]);
export type M7WorkerOperation = z.infer<typeof m7WorkerOperationSchema>;

export const m7WorkerRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  operation: m7WorkerOperationSchema,
}).strict();
export type M7WorkerRequest = z.infer<typeof m7WorkerRequestSchema>;

/**
 * M7 uses the same closed error-code contract as the frozen M6 worker layer
 * (design §5.1 error propagation); the code list is single-sourced there.
 */
export const M7_WORKER_ERROR_CODES = M6_WORKER_ERROR_CODES;
export type M7WorkerErrorCode = (typeof M7_WORKER_ERROR_CODES)[number];

export const m7WorkerErrorSchema = z.object({
  code: z.enum(M7_WORKER_ERROR_CODES),
  message: z.string(),
}).strict();
export type M7WorkerErrorPayload = z.infer<typeof m7WorkerErrorSchema>;

export const m7WorkerProgressSchema = z.object({
  completedMonths: z.number().int().min(0),
  totalMonths: z.number().int().min(1),
  revision: z.number().int().min(0),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

export const m7WorkerProgressMessageSchema = z.object({
  requestId: z.string().min(1).max(128),
  progress: m7WorkerProgressSchema,
}).strict();
export type M7WorkerProgressMessage = {
  readonly requestId: string;
  readonly progress: M7AdvanceProgress;
};

export const m7WorkerResponseSchema = z.union([
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(true),
    value: z.unknown(),
  }).strict(),
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(false),
    error: m7WorkerErrorSchema,
  }).strict(),
]);
export type M7WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: unknown }
  | { readonly requestId: string; readonly ok: false; readonly error: M7WorkerErrorPayload };

export type M7WorkerValue =
  | M7WorldState
  | M7CommandResult
  | M7AdvanceResult
  | M7EngineQueryResult
  | readonly M7WorldListItem[]
  | M7SaveOutcome
  | string
  | boolean;

export { errorMessage } from './m6Protocol';
