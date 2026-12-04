import { z } from 'zod';

import { deepFreeze } from './freeze';
import { compareStableIds } from './ids';
import type { ContentRegistry } from './registry';
import type { M3WorldState, WorldState, WorldEvent } from './types';

export interface M3MapProjection {
  readonly revision: number;
  readonly monthIndex: number;
  readonly provinces: readonly {
    readonly provinceId: string;
    readonly displayKey: string;
    readonly controlledByClanId: string | null;
  }[];
  readonly routes: readonly {
    readonly edgeId: string;
    readonly fromProvinceId: string;
    readonly toProvinceId: string;
    readonly durationMonths: number;
  }[];
  readonly settlements: readonly {
    readonly settlementId: string;
    readonly provinceId: string;
    readonly population: number;
    readonly authorityOfficeId: string;
    readonly officeHolderCharacterId: string | null;
    readonly stocks: readonly { readonly resourceId: string; readonly balance: number }[];
  }[];
  readonly characters: readonly {
    readonly characterId: string;
    readonly provinceId: string;
    readonly status: 'living' | 'deceased';
    readonly controlled: boolean;
    readonly clanId: string | null;
    readonly displayNameKey: string;
  }[];
}

/** Builds the immutable public map view from frozen content and current M3 state. */
export function projectM3Map(state: M3WorldState, registry: ContentRegistry): M3MapProjection {
  if (state.content.hash !== registry.manifest().hash) throw new Error('M3 map projection registry does not match the world content');
  const map = registry.m3Map();
  const content = registry.m1Content();
  if (!content) throw new Error('M3 map projection requires location and route content');

  const officesById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  const officeIdBySettlement = state.politics.settlementAuthorityById;
  const templatesById = new Map(content.characterTemplates.map((template) => [template.templateId, template]));
  const activeClanByCharacter = new Map(state.politics.clanMemberships
    .filter((membership) => membership.status === 'active')
    .map((membership) => [membership.characterId, membership.clanId]));

  return deepFreeze({
    revision: state.revision,
    monthIndex: state.clock.monthIndex,
    provinces: map.provinceIds.map((provinceId) => ({
      provinceId,
      displayKey: content.locations.find((location) => location.locationId === provinceId)!.displayKey,
      controlledByClanId: state.politics.provinceControlById[provinceId] ?? null,
    })).sort((left, right) => compareStableIds(left.provinceId, right.provinceId)),
    routes: content.routeEdges.map((edge) => ({
      edgeId: edge.edgeId,
      fromProvinceId: edge.fromLocationId,
      toProvinceId: edge.toLocationId,
      durationMonths: edge.durationMonths,
    })).sort((left, right) => compareStableIds(left.edgeId, right.edgeId)),
    settlements: state.economy.settlements.map((settlement) => {
      const authorityOfficeId = officeIdBySettlement[settlement.settlementId]!;
      const office = officesById.get(authorityOfficeId)!;
      return {
        settlementId: settlement.settlementId,
        provinceId: settlement.provinceId,
        population: settlement.population,
        authorityOfficeId,
        officeHolderCharacterId: office.holderId,
        stocks: state.economy.accounts
          .filter((account) => account.kind === 'settlement' && account.settlementId === settlement.settlementId)
          .map(({ resourceId, balance }) => ({ resourceId, balance }))
          .sort((left, right) => compareStableIds(left.resourceId, right.resourceId)),
      };
    }).sort((left, right) => compareStableIds(left.settlementId, right.settlementId)),
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      provinceId: character.locationId,
      status: character.status,
      controlled: character.characterId === state.politics.controlledCharacterId,
      clanId: activeClanByCharacter.get(character.characterId) ?? null,
      displayNameKey: templatesById.get(character.templateId)?.displayNameKey ?? character.templateId,
    })).sort((left, right) => compareStableIds(left.characterId, right.characterId)),
  });
}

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
  readonly focusCharacterId: string | null;
  readonly birthOptions: Array<{ templateId: string; locationIds: string[] }>;
  readonly characters: Array<{
    characterId: string;
    templateId: string;
    status: 'living' | 'deceased';
    deathMonthIndex: number | null;
    ageMonths: number;
    locationId: string;
    skillIds: string[];
    openGoalCount: number;
    activeActivityKind: 'train' | 'travel' | 'teach' | null;
    lastDecisionMonth: number | null;
  }>;
}

export interface CharacterInspectorProjection {
  readonly revision: number;
  readonly focusCharacterId: string | null;
  readonly character: WorldState['characters'][number];
  readonly goals: WorldState['goals'];
  readonly activity: WorldState['activities'][number] | null;
  readonly lastDecision: NonNullable<WorldState['characters'][number]['lastDecision']> | null;
  readonly recentDecisions: WorldState['characters'][number]['recentDecisionIds'];
  /** Records where this character is the child or a named parent. */
  readonly parentage: WorldState['parentage'];
  /** Directed edges touching this character in either direction. */
  readonly relationships: WorldState['relationships'];
  readonly mentorLinks: WorldState['mentorLinks'];
  readonly completedTeachings: WorldState['completedTeachings'];
  readonly memories: WorldState['memories'];
  /** Objective events naming this character, newest last, from the rolling window. */
  readonly history: WorldEvent[];
}

export type QueryResult =
  | { readonly kind: 'world_summary'; readonly value: WorldSummary }
  | { readonly kind: 'recent_events'; readonly value: WorldEvent[] }
  | { readonly kind: 'snapshot'; readonly value: SnapshotProjection }
  | { readonly kind: 'character_roster'; readonly value: CharacterRosterProjection }
  | { readonly kind: 'character_inspector'; readonly value: CharacterInspectorProjection | { error: 'CHARACTER_NOT_FOUND'; characterId: string } };
