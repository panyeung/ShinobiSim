import type { CommandResult } from '../simulation/core/commands';
import type { Query, QueryResult } from '../simulation/core/queries';
import type { WorldState } from '../simulation/core/types';

/**
 * Message contract between the UI and the simulation worker. Everything is
 * plain structured-clone data: no functions, no class instances and no
 * host-specific objects cross this boundary.
 */

export type InitMessage =
  | { readonly type: 'init'; readonly payload: { readonly mode: 'new'; readonly seed: string } }
  | { readonly type: 'init'; readonly payload: { readonly mode: 'loaded'; readonly state: WorldState } };

export interface CommandMessage {
  readonly type: 'command';
  readonly command: unknown;
}

export interface QueryMessage {
  readonly type: 'query';
  readonly requestId: string;
  readonly query: Query;
}

export interface CancelMessage {
  readonly type: 'cancel';
  readonly commandId: string;
}

export type InitPayload = InitMessage['payload'];

export type ClientMessage = InitMessage | CommandMessage | QueryMessage | CancelMessage;

export interface CalendarView {
  readonly year: number;
  readonly month: number;
  readonly label: string;
}

export interface ReadyMessage {
  readonly type: 'ready';
  readonly worldId: string;
  readonly revision: number;
  readonly tickCount: number;
  readonly monthIndex: number;
  readonly calendar: CalendarView;
}

export interface ProgressMessage {
  readonly type: 'progress';
  readonly commandId: string;
  readonly completedMonths: number;
  readonly totalMonths: number;
  readonly revision: number;
}

export interface CommandResultMessage {
  readonly type: 'commandResult';
  readonly result: CommandResult;
}

export interface QueryResultMessage {
  readonly type: 'queryResult';
  readonly requestId: string;
  readonly result: QueryResult;
}

export interface FaultMessage {
  readonly type: 'fault';
  readonly code: string;
  readonly message: string;
  readonly commandId?: string;
  readonly requestId?: string;
}

export type ServerMessage =
  | ReadyMessage
  | ProgressMessage
  | CommandResultMessage
  | QueryResultMessage
  | FaultMessage;

export function isClientMessage(value: unknown): value is ClientMessage {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === 'init' || type === 'command' || type === 'query' || type === 'cancel';
}
