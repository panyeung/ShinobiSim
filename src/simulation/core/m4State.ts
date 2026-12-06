import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { compareStableIds } from './ids';
import {
  M4_ENGINE_VERSION,
  M4_MAX_EVENTS,
  M4_MONTH_EVENT_CAP,
  M4_SCHEMA_VERSION,
  m4ArchiveEventSchema,
  type M4ArchiveEvent,
  type M4WorldUpgradedEvent,
} from './m4Types';
import {
  M3_MAX_CHARACTER_RECORDS,
  actorIdSchema,
  characterObjectSchema,
  m3PoliticsSchema,
  m3WorldStateObjectSchema,
  refineCharacterGoals,
  refineM3WorldState,
  type RefinementEvent,
} from './types';

const INJURY_AREAS = ['arm', 'head', 'leg', 'torso'] as const;
const M4_PERMISSION = /^(?:account\.spend|contract\.issue|combat\.command):[a-z][a-z0-9:-]{0,63}$/;
const HEALTH_MONTH = z.number().int().min(0).max(MAX_MONTH_INDEX);

function isSortedUniqueByArea(injuries: readonly { readonly area: string }[]): boolean {
  return injuries.every((injury, index) =>
    index === 0 || compareStableIds(injuries[index - 1]!.area, injury.area) < 0);
}

const injurySchema = z.object({
  area: z.enum(INJURY_AREAS),
  level: z.number().int().min(1).max(3),
  remainingRecoveryMonths: z.number().int().min(1).max(8),
}).strict();

export const healthStateSchema = z.object({
  characterId: actorIdSchema,
  vitality: z.number().int().min(0).max(1_000),
  energy: z.number().int().min(0).max(1_000),
  injuries: z.array(injurySchema).max(4).refine(isSortedUniqueByArea, 'Injuries must be unique and sorted by area'),
  captivity: z.object({
    captorCharacterId: actorIdSchema,
    capturedMonthIndex: HEALTH_MONTH,
  }).strict().nullable(),
  lastEscapeAttemptMonthIndex: HEALTH_MONTH.nullable(),
  lastCaptivityExitMonthIndex: HEALTH_MONTH.nullable(),
}).strict();

export type HealthState = z.infer<typeof healthStateSchema>;

const m4DelegationSchema = z.object({
  delegationId: z.string().min(1).max(64),
  officeId: z.string().min(1).max(64),
  grantorId: actorIdSchema,
  delegateId: actorIdSchema,
  permissions: z.array(z.string().regex(M4_PERMISSION)).min(1).max(2).refine(
    (permissions) => permissions.every((permission, index) =>
      index === 0 || compareStableIds(permissions[index - 1]!, permission) < 0),
    'Delegation permissions must be unique and sorted',
  ),
  expiresMonthIndex: HEALTH_MONTH.nullable(),
}).strict();

export const m4PoliticsSchema = m3PoliticsSchema.extend({
  delegations: z.array(m4DelegationSchema).max(64),
});

export const m4CharacterSchema = characterObjectSchema.extend({
  deathCause: z.enum(['age', 'combat']).nullable(),
}).superRefine(refineCharacterGoals);

export const m4WorldStateObjectSchema = m3WorldStateObjectSchema.extend({
  schemaVersion: z.literal(M4_SCHEMA_VERSION),
  engineVersion: z.literal(M4_ENGINE_VERSION),
  events: z.array(m4ArchiveEventSchema).max(M4_MAX_EVENTS),
  characters: z.array(m4CharacterSchema).max(M3_MAX_CHARACTER_RECORDS),
  politics: m4PoliticsSchema,
  currentMonthEventCount: z.number().int().min(0).max(M4_MONTH_EVENT_CAP),
  currentMonthCombatEncounterCount: z.number().int().min(0).max(1),
  worldUpgradedSequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  healthByCharacterId: z.record(z.string().min(1).max(64), healthStateSchema),
});

export type M4WorldStateObject = z.infer<typeof m4WorldStateObjectSchema>;
export type M4WorldState = M4WorldStateObject;

function isWorldUpgradedEvent(event: M4ArchiveEvent): event is M4WorldUpgradedEvent {
  return event.type === 'world_upgraded';
}

function refineM4Boundary(state: M4WorldStateObject, context: z.RefinementCtx): void {
  const markerSequence = state.worldUpgradedSequence;
  if (markerSequence < state.archiveFloorSequence || markerSequence > state.eventSequence) {
    context.addIssue({
      code: 'custom',
      path: ['worldUpgradedSequence'],
      message: 'World upgrade marker must lie inside the complete available archive',
    });
  }
  state.events.forEach((event, index) => {
    const isV4 = 'eventFormatVersion' in event && event.eventFormatVersion === 4;
    if (event.sequence < markerSequence && isV4) {
      context.addIssue({
        code: 'custom',
        path: ['events', index],
        message: 'No v4 event may precede the world upgrade marker',
      });
    }
    if (event.sequence > markerSequence && !isV4) {
      context.addIssue({
        code: 'custom',
        path: ['events', index],
        message: 'Every event after the world upgrade marker must be v4',
      });
    }
    if (event.sequence === markerSequence && event.type !== 'world_upgraded') {
      context.addIssue({
        code: 'custom',
        path: ['events', index],
        message: 'The world upgrade sequence must hold the world_upgraded marker',
      });
    }
    if (event.type === 'world_upgraded' && event.sequence !== markerSequence) {
      context.addIssue({
        code: 'custom',
        path: ['events', index],
        message: 'Only the pinned world upgrade marker may use world_upgraded',
      });
    }
    if (isWorldUpgradedEvent(event) && event.sequence === markerSequence
      && event.payload.targetOrigin !== state.origin) {
      context.addIssue({
        code: 'custom',
        path: ['events', index, 'payload', 'targetOrigin'],
        message: 'Upgrade marker origin must match the world origin',
      });
    }
  });
}

function refineM4Health(state: M4WorldStateObject, context: z.RefinementCtx): void {
  const characterById = new Map<string, (typeof state.characters)[number]>(
    state.characters.map((character) => [character.characterId as string, character]),
  );
  const healthEntries = Object.entries(state.healthByCharacterId);
  if (healthEntries.length !== state.characters.length) {
    context.addIssue({
      code: 'custom',
      path: ['healthByCharacterId'],
      message: 'Every character record needs exactly one health entry',
    });
  }
  for (const [key, health] of healthEntries) {
    if (health.characterId !== key || !characterById.has(key)) {
      context.addIssue({
        code: 'custom',
        path: ['healthByCharacterId', key],
        message: 'Health key must equal its character ID and resolve to a character',
      });
    }
    const character = characterById.get(key);
    if (character?.status === 'deceased'
      && (health.vitality !== 0 || health.energy !== 0 || health.captivity !== null || health.injuries.length !== 0)) {
      context.addIssue({
        code: 'custom',
        path: ['healthByCharacterId', key],
        message: 'Deceased characters have zero vitality and energy, no captivity and no injuries',
      });
    }
    for (const field of ['lastEscapeAttemptMonthIndex', 'lastCaptivityExitMonthIndex'] as const) {
      const month = health[field];
      if (month !== null && month > state.clock.monthIndex) {
        context.addIssue({
          code: 'custom',
          path: ['healthByCharacterId', key, field],
          message: 'Health month indices cannot be future-dated',
        });
      }
    }
    if (health.captivity === null) continue;
    const captorId = health.captivity.captorCharacterId;
    const captor = characterById.get(captorId);
    const captorHealth = state.healthByCharacterId[captorId];
    if (captorId === key || !captor || captor.status !== 'living') {
      context.addIssue({
        code: 'custom',
        path: ['healthByCharacterId', key, 'captivity', 'captorCharacterId'],
        message: 'An active captor must be a distinct living character',
      });
    }
    if (captorHealth?.captivity) {
      context.addIssue({
        code: 'custom',
        path: ['healthByCharacterId', key, 'captivity', 'captorCharacterId'],
        message: 'An active captor cannot itself be captured',
      });
    }
    if (health.captivity.capturedMonthIndex > state.clock.monthIndex) {
      context.addIssue({
        code: 'custom',
        path: ['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'],
        message: 'Capture month cannot be future-dated',
      });
    }
    if (health.captivity.capturedMonthIndex <= (health.lastCaptivityExitMonthIndex ?? -1)) {
      context.addIssue({
        code: 'custom',
        path: ['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'],
        message: 'Active captivity must follow the last captivity exit',
      });
    }
  }
}

function refineM4Counters(state: M4WorldStateObject, context: z.RefinementCtx): void {
  const currentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  const encounters = currentMonthEvents.filter((event) => event.type === 'combat_encounter_started').length;
  if (encounters !== state.currentMonthCombatEncounterCount) {
    context.addIssue({
      code: 'custom',
      path: ['currentMonthCombatEncounterCount'],
      message: 'Current-month combat encounter count must match its retained month',
    });
  }
}

type M4DeathEventPayload = {
  readonly characterId: string;
  readonly deathMonthIndex: number;
  readonly cause: 'age' | 'combat';
};

function isRetainedV4DeathEvent(event: M4ArchiveEvent): boolean {
  const candidate = event as { readonly eventFormatVersion?: number | undefined; readonly type: string };
  return candidate.eventFormatVersion === 4 && candidate.type === 'character_died';
}

/**
 * A retained v4 death event proves the character died at that month and cause.
 * The converse is deliberately not enforced: retention is by count, so a
 * deceased record whose death event has been evicted (or whose history is
 * migrated and truncated) is accepted without a retained event.
 */
function refineM4DeathConsistency(state: M4WorldStateObject, context: z.RefinementCtx): void {
  const characterById = new Map<string, (typeof state.characters)[number]>(
    state.characters.map((character) => [character.characterId as string, character]),
  );
  state.events.forEach((event, index) => {
    if (!isRetainedV4DeathEvent(event)) return;
    const payload = (event as { readonly payload: M4DeathEventPayload }).payload;
    const character = characterById.get(payload.characterId);
    if (character === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['events', index, 'payload', 'characterId'],
        message: 'A retained v4 death event must name a known character record',
      });
      return;
    }
    if (character.status !== 'deceased'
      || character.deathMonthIndex !== payload.deathMonthIndex
      || character.deathCause !== payload.cause) {
      context.addIssue({
        code: 'custom',
        path: ['events', index, 'payload', 'characterId'],
        message: 'A retained v4 death event must agree with the character death state',
      });
    }
  });
}

export type M4WorldStateRefinementOptions = {
  /** Pinned `officeId -> combatProvinceId` authority overlay from M4 content. */
  readonly officeProvinceById: Readonly<Record<string, string>>;
};

function isM4EventFormat(event: RefinementEvent): boolean {
  return event.eventFormatVersion === 3 || event.eventFormatVersion === 4;
}

/**
 * Builds the strict schema-6 M4 world validator. The pinned office authority
 * overlay is injected because combat permissions are an M4 content concern and
 * the M3 validators stay frozen.
 */
export function createM4WorldStateSchema(officeProvinceById: Readonly<Record<string, string>>) {
  return m4WorldStateObjectSchema.superRefine((state, context) => {
    refineM3WorldState(state, context, {
      maxEvents: M4_MAX_EVENTS,
      isAllowedHistoricalEvent: isM4EventFormat,
      countsCommandExecution: isM4EventFormat,
      officeProvinceById: new Map(Object.entries(officeProvinceById)),
    });
    refineM4Boundary(state, context);
    refineM4Health(state, context);
    refineM4Counters(state, context);
    refineM4DeathConsistency(state, context);
  });
}
