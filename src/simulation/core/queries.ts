import { z } from 'zod';

import type { WorldState, WorldEvent } from './types';

export const querySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('world_summary') }).strict(),
  z
    .object({
      kind: z.literal('recent_events'),
      payload: z
        .object({
          limit: z.number().int().min(1).max(100),
        })
        .strict(),
    })
    .strict(),
  z.object({ kind: z.literal('snapshot') }).strict(),
]);

export type Query = z.infer<typeof querySchema>;

export interface WorldSummary {
  readonly worldId: string;
  readonly seed: string;
  readonly controllerId: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly calendar: { readonly year: number; readonly month: number; readonly label: string };
  readonly tickCount: number;
  readonly engineVersion: string;
  readonly contentHash: string;
  readonly lastPulse: number;
  readonly eventCount: number;
  readonly eventsDropped: number;
  readonly hash: string;
}

export interface SnapshotProjection {
  readonly state: WorldState;
  readonly hash: string;
}

export type QueryResult =
  | { readonly kind: 'world_summary'; readonly value: WorldSummary }
  | { readonly kind: 'recent_events'; readonly value: WorldEvent[] }
  | { readonly kind: 'snapshot'; readonly value: SnapshotProjection };
