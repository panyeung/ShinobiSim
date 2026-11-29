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
  z.object({ kind: z.literal('character_roster') }).strict(),
  z.object({ kind: z.literal('character_inspector'), payload: z.object({ characterId: z.string().min(1) }).strict() }).strict(),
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

export interface CharacterRosterProjection {
  readonly revision: number;
  readonly characters: Array<{
    characterId: string;
    ageMonths: number;
    locationId: string;
    openGoalCount: number;
    activeActivityKind: 'train' | 'travel' | null;
    lastDecisionMonth: number | null;
  }>;
}

export interface CharacterInspectorProjection {
  readonly revision: number;
  readonly character: WorldState['characters'][number];
  readonly goals: WorldState['goals'];
  readonly activity: WorldState['activities'][number] | null;
  readonly lastDecision: NonNullable<WorldState['characters'][number]['lastDecision']> | null;
  readonly recentDecisions: WorldState['characters'][number]['recentDecisionIds'];
}

export type QueryResult =
  | { readonly kind: 'world_summary'; readonly value: WorldSummary }
  | { readonly kind: 'recent_events'; readonly value: WorldEvent[] }
  | { readonly kind: 'snapshot'; readonly value: SnapshotProjection }
  | { readonly kind: 'character_roster'; readonly value: CharacterRosterProjection }
  | { readonly kind: 'character_inspector'; readonly value: CharacterInspectorProjection | { error: 'CHARACTER_NOT_FOUND'; characterId: string } };
