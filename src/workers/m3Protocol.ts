import type { M3PublicCommand } from '../simulation/core/commands';
import type { Query, QueryResult } from '../simulation/core/queries';
import type { M3WorldState } from '../simulation/core/types';
import type { M3CommandResult, M3MonthlyOutcome } from '../simulation/core/engine';
import type { M3MapProjection } from '../simulation/core/queries';

export type M3EngineQuery = Query | { readonly kind: 'm3_map' };
export type M3EngineQueryResult = Exclude<QueryResult, { readonly kind: 'snapshot' }>
  | { readonly kind: 'snapshot'; readonly value: { readonly state: M3WorldState; readonly hash: string } }
  | { readonly kind: 'm3_map'; readonly value: M3MapProjection };

export type M3WorkerOperation =
  | { readonly type: 'create'; readonly seed: string }
  | { readonly type: 'load'; readonly worldId: string }
  | { readonly type: 'migrateStored'; readonly sourceWorldId: string }
  | { readonly type: 'migratePortable'; readonly text: string }
  | { readonly type: 'command'; readonly command: M3PublicCommand }
  | { readonly type: 'advance'; readonly interruptionPolicy: 'none' | 'important-events' }
  | { readonly type: 'query'; readonly query: M3EngineQuery };

export interface M3WorkerRequest {
  readonly requestId: string;
  readonly operation: M3WorkerOperation;
}

export type M3WorkerValue = M3WorldState | M3CommandResult | M3EngineQueryResult | M3MonthlyOutcome;

export type M3WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: M3WorkerValue }
  | { readonly requestId: string; readonly ok: false; readonly error: string };

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
