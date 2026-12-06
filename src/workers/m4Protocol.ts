import type { M4MonthlyOutcome } from '../simulation/core/engine';
import type { M4PublicCommand, M4CommandResult } from '../simulation/core/m4Commands';
import type { Query, QueryResult } from '../simulation/core/queries';
import type { M4WorldState } from '../simulation/core/m4State';
import type { M3MapProjection } from '../simulation/core/queries';

export type M4EngineQuery = Query | { readonly kind: 'm3_map' };
export type M4EngineQueryResult = Exclude<QueryResult, { readonly kind: 'snapshot' }>
  | { readonly kind: 'snapshot'; readonly value: { readonly state: M4WorldState; readonly hash: string } }
  | { readonly kind: 'm3_map'; readonly value: M3MapProjection };

export type M4WorkerOperation =
  | { readonly type: 'create'; readonly seed: string }
  | { readonly type: 'load'; readonly worldId: string }
  | { readonly type: 'migrateStored'; readonly sourceWorldId: string }
  | { readonly type: 'command'; readonly command: M4PublicCommand }
  | { readonly type: 'advance'; readonly interruptionPolicy: 'none' | 'important-events' }
  | { readonly type: 'query'; readonly query: M4EngineQuery }
  | { readonly type: 'export'; readonly worldId: string }
  | { readonly type: 'importPortable'; readonly text: string };

export interface M4WorkerRequest {
  readonly requestId: string;
  readonly operation: M4WorkerOperation;
}

export type M4WorkerValue = M4WorldState | M4CommandResult | M4EngineQueryResult | M4MonthlyOutcome | string;

export type M4WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: M4WorkerValue }
  | { readonly requestId: string; readonly ok: false; readonly error: string };

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
