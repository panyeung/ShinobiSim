import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { canonicalJson } from './hash';
import type { HASH_VERSION } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { M3_MAX_MIGRATION_EVENTS } from './m3Budget';
import {
  MAX_BIRTHS_PER_MONTH,
  MAX_MEMORIES_PER_CHARACTER,
  MAX_MONTHS_PER_COMMAND,
  M3_BOUND_TRAVEL_ACTIVITY,
  M3_REACH_PROVINCE_GOAL,
  activitySchema,
  actorIdSchema,
  characterObjectSchema,
  commandIdSchema,
  completedTeachingSchema,
  eventIdSchema,
  goalSchema,
  memorySchema,
  mentorLinkSchema,
  parentageSchema,
  refineCharacterGoals,
  refineM3GoalActivityReferences,
  refineM3InheritedHistory,
  refineM3ParentageReferences,
  refineM3PoliticsReferences,
  refineWorldStateReferences,
  relationshipSchema,
  worldIdSchema,
  type M3EntityRef,
  type RefinementEvent,
} from './types';
import { M4_EVENT_BUDGET_CLASSES, m4ArchiveEventSchema, type M4ArchiveEvent } from './m4Types';
import { m4PoliticsSchema, m4WorldStateObjectSchema, type HealthState } from './m4State';

export const M5_ENGINE_VERSION = '0.7.0';
export const M5_SCHEMA_VERSION = 7;
export const M5_EVENT_FORMAT_VERSION = 5;
export const M5_CONTENT_PACK_ID = 'shinobi-m5';
export const M5_CONTENT_VERSION = '1.0.0';
export const M5_CONTENT_PACK_VERSION = 'shinobi-m5@1.0.0';
export const M5_DURABLE_FORMAT_VERSION = 4;
export const M5_PORTABLE_HISTORY_FORMAT_VERSION = 4;
export const M5_PORTABLE_OUTER_FORMAT_VERSION = 1;
export const M5_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m5';
export const M5_INDEXEDDB_DATABASE_VERSION = 1;
export const M5_INDEXEDDB_OBJECT_STORE = 'm5Worlds';

/** D32 capacity: 512 total character records / 128 living characters. */
export const M5_MAX_CHARACTER_RECORDS = 512;
export const M5_MAX_LIVING_CHARACTERS = 128;
export const M5_MAX_PARENTAGE = M5_MAX_CHARACTER_RECORDS;
export const M5_MAX_CLAN_MEMBERSHIPS = M5_MAX_CHARACTER_RECORDS;
export const M5_MAX_OFFICE_MEMBERSHIPS = M5_MAX_CHARACTER_RECORDS * 6;
export const M5_MAX_COMPLETED_TEACHINGS = M5_MAX_CHARACTER_RECORDS * (M5_MAX_CHARACTER_RECORDS - 1);
export const M5_MAX_MEMORIES_PER_CHARACTER = MAX_MEMORIES_PER_CHARACTER;
export const M5_MAX_MEMORIES = M5_MAX_CHARACTER_RECORDS * M5_MAX_MEMORIES_PER_CHARACTER;
export const M5_MAX_GOALS = M5_MAX_LIVING_CHARACTERS * (8 + 32)
  + (M5_MAX_CHARACTER_RECORDS - M5_MAX_LIVING_CHARACTERS) * 32;
export const M5_MAX_ACTIVITIES = M5_MAX_LIVING_CHARACTERS;
export const M5_MAX_RELATIONSHIPS = 16_384;
export const M5_MAX_MENTOR_LINKS = 16_384;
export const M5_MAX_BIRTHS_PER_MONTH = MAX_BIRTHS_PER_MONTH;
export const M5_MAX_COMMAND_EXECUTION_IDS = 64;
export const M5_MAX_ACTIVE_CONTRACTS = 48;
export const M5_MAX_DELEGATIONS = 64;
export const M5_MAX_CLANS = 4;

/** M5 event budget (see DATA_SCHEMA.md "M5 schema 7 frozen contract"). */
export const M5_MAX_EVENTS = 1_850;
export const M5_MONTH_EVENT_CAP = 1_850;
export const M5_MAX_INITIALIZATION_EVENTS = 512;
export const M5_MAX_PUBLIC_COMMAND_EXECUTIONS = 64;
export const M5_MAX_PUBLIC_COMMAND_EVENTS = 5;
export const M5_MAX_MONTHLY_CONTRACT_EVENTS = 5;
/** M3 migration max 33 + copied v4 world_upgraded marker 1 + v5 world_upgraded marker 1 = 35. */
export const M5_MAX_MIGRATION_EVENTS = M3_MAX_MIGRATION_EVENTS + 1 + 1;
export const M5_MAX_UNCLASSIFIED_LEGACY_EVENTS = 97;
export const M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS = 1_200;
export const M5_MONTH_ZERO_ENVELOPE = 832;
export const M5_INHERITED_PIPELINE_CAP = 10 * 64 + 4 * (128 - 2 * 64) + 2;
export const M5_ECONOMY_MONTHLY_CAP = 6;
export const M5_CONTRACT_MONTHLY_CAP = M5_MAX_ACTIVE_CONTRACTS * M5_MAX_MONTHLY_CONTRACT_EVENTS;
export const M5_POLITICS_MONTHLY_CAP = M5_MAX_DELEGATIONS + 6 + 6 + 1;
export const M5_PUBLIC_COMMAND_CAP = (M5_MAX_PUBLIC_COMMAND_EXECUTIONS - 1) * M5_MAX_PUBLIC_COMMAND_EVENTS;
export const M5_PUBLIC_COMMAND_MONTH_ZERO_CAP = M5_MAX_PUBLIC_COMMAND_EXECUTIONS * M5_MAX_PUBLIC_COMMAND_EVENTS;
export const M5_PUBLIC_COMMAND_ENCOUNTER_CAP = (M5_MAX_PUBLIC_COMMAND_EXECUTIONS - 2) * M5_MAX_PUBLIC_COMMAND_EVENTS;
export const M5_COMBAT_CAP = 22;
export const M5_CAPTIVITY_CAP = M5_MAX_LIVING_CHARACTERS * 2;
export const M5_HEALTH_MONTHLY_CAP = M5_MAX_LIVING_CHARACTERS;
export const M5_CLAN_LEADERSHIP_CAP = M5_MAX_CLANS;
export const M5_SANDBOX_CAP = M5_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M5_PLAYER_ACTION_CAP = M5_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M5_INDEPENDENT_CLASS_CAP_SUM = M5_INHERITED_PIPELINE_CAP + M5_ECONOMY_MONTHLY_CAP
  + M5_CONTRACT_MONTHLY_CAP + M5_POLITICS_MONTHLY_CAP + M5_PUBLIC_COMMAND_CAP + M5_COMBAT_CAP
  + M5_CAPTIVITY_CAP + M5_HEALTH_MONTHLY_CAP + M5_CLAN_LEADERSHIP_CAP + M5_SANDBOX_CAP
  + M5_PLAYER_ACTION_CAP;
export const M5_ENCOUNTER_MONTH_ENVELOPE = M5_INDEPENDENT_CLASS_CAP_SUM
  - M5_PUBLIC_COMMAND_CAP + M5_PUBLIC_COMMAND_ENCOUNTER_CAP;
export const M5_NO_ENCOUNTER_MONTH_ENVELOPE = M5_INDEPENDENT_CLASS_CAP_SUM - M5_COMBAT_CAP;
export const M5_MAX_ORDINARY_COMMAND_EVENTS = 5;
/** 22 combat + 7 inherited + 77 politics + 96 contract + 128 captivity (living cap) + 4 clan_leadership = 334. */
export const M5_MAX_COMBAT_COMMAND_EVENTS = 22 + 7 + 77 + 96 + M5_MAX_LIVING_CHARACTERS + 4;
export const M5_MAX_CAPTIVITY_COMMAND_EVENTS = 1;
export const M5_MAX_PLAYER_ACTION_COMMAND_EVENTS = 1;
export const M5_MAX_SANDBOX_COMMAND_EVENTS = 1;
export const M5_MAX_ADVANCE_RESULT_EVENTS = M5_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND;
export const M5_MAX_COMMAND_RESULT_EVENTS = M5_MAX_ADVANCE_RESULT_EVENTS;

/** Sandbox settings (D25/D32-compatible sandbox rule; default equals standard rules). */
export const M5_SANDBOX_SETTINGS_VERSION = 1;
export const M5_LIFESPAN_SCALE_BP_MIN = 1_000;
export const M5_LIFESPAN_SCALE_BP_MAX = 10_000;
export const M5_DEFAULT_LIFESPAN_SCALE_BP = 10_000;
export const M5_SHORT_SCENARIO_SEED = 'm5-short-1';
export const M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP = 2_500;

/** M5 production content counts and stable IDs (frozen; implemented by M5-12). */
export const M5_INITIAL_LIVING_NAMED_CHARACTER_COUNT = 72;
export const M5_CLAN_COUNT = 4;
export const M5_MEMBERS_PER_CLAN = 18;
export const M5_M3_CLAN_NEW_MEMBER_COUNT = 15;
export const M5_NEW_CLAN_MEMBER_COUNT = 18;
export const M5_BLOODLINE_COUNT = 4;
export const M5_TECHNIQUE_COUNT = 15;
export const M5_PROFESSION_COUNT = 4;
export const M5_INITIAL_POPULATION_PER_SETTLEMENT = 1_000;
export const M5_PROVINCE_COUNT = 8;
export const M5_SETTLEMENT_COUNT = 6;
export const M5_OFFICE_COUNT = 6;

export const M5_PROVINCE_IDS = [
  'shinobi-m1:location-hidden-leaf',
  'shinobi-m1:location-river-crossing',
  'shinobi-m1:location-training-ground',
  'shinobi-m3:province-p4',
  'shinobi-m3:province-p5',
  'shinobi-m3:province-p6',
  'shinobi-m3:province-p7',
  'shinobi-m3:province-p8',
] as const;
export const M5_SETTLEMENT_IDS = [
  'shinobi-m3:settlement-s1',
  'shinobi-m3:settlement-s2',
  'shinobi-m3:settlement-s3',
  'shinobi-m3:settlement-s4',
  'shinobi-m3:settlement-s5',
  'shinobi-m3:settlement-s6',
] as const;
export const M5_OFFICE_IDS = [
  'shinobi-m3:office-authority-s1',
  'shinobi-m3:office-authority-s2',
  'shinobi-m3:office-authority-s3',
  'shinobi-m3:office-authority-s4',
  'shinobi-m3:office-authority-s5',
  'shinobi-m3:office-authority-s6',
] as const;
export const M5_FROZEN_M3_HOLDER_TEMPLATE_IDS = [
  'shinobi-m3:character-holder-s1',
  'shinobi-m3:character-holder-s2',
  'shinobi-m3:character-holder-s3',
  'shinobi-m3:character-holder-s4',
  'shinobi-m3:character-holder-s5',
  'shinobi-m3:character-holder-s6',
] as const;
export const M5_NEW_CHARACTER_TEMPLATE_IDS: readonly string[] = Object.freeze(
  Array.from({ length: 66 }, (_, index) => `shinobi-m5:character-${String(index + 1).padStart(2, '0')}`),
);
export const M5_ALL_CHARACTER_TEMPLATE_IDS: readonly string[] = Object.freeze([
  ...M5_FROZEN_M3_HOLDER_TEMPLATE_IDS,
  ...M5_NEW_CHARACTER_TEMPLATE_IDS,
]);
export const M5_M3_CLAN_IDS = ['shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s4-s6'] as const;
export const M5_NEW_CLAN_IDS = ['shinobi-m5:clan-1', 'shinobi-m5:clan-2'] as const;
export const M5_CLAN_IDS = ['shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s4-s6', 'shinobi-m5:clan-1', 'shinobi-m5:clan-2'] as const;
export const M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS: Readonly<Record<(typeof M5_M3_CLAN_IDS)[number], string>> = Object.freeze({
  'shinobi-m3:clan-s1-s3': 'shinobi-m3:character-holder-s1',
  'shinobi-m3:clan-s4-s6': 'shinobi-m3:character-holder-s4',
});
export const M5_CONTROLLED_CHARACTER_TEMPLATE_ID = 'shinobi-m3:character-holder-s1';
export const M5_BLOODLINE_IDS: readonly string[] = Object.freeze(
  Array.from({ length: M5_BLOODLINE_COUNT }, (_, index) => `shinobi-m5:bloodline-${index + 1}`),
);
export const M5_TECHNIQUE_IDS: readonly string[] = Object.freeze(
  Array.from({ length: M5_TECHNIQUE_COUNT }, (_, index) => `shinobi-m5:technique-${String(index + 1).padStart(2, '0')}`),
);
export const M5_PROFESSION_IDS: readonly string[] = Object.freeze(
  Array.from({ length: M5_PROFESSION_COUNT }, (_, index) => `shinobi-m5:profession-${index + 1}`),
);
export const M5_PRODUCTION_CONTENT_COUNTS = Object.freeze({
  characterTemplates: M5_INITIAL_LIVING_NAMED_CHARACTER_COUNT,
  frozenM3HolderTemplates: 6,
  newCharacterTemplates: 66,
  clans: M5_CLAN_COUNT,
  frozenM3Clans: 2,
  newClans: 2,
  m3ClanExtensions: 2,
  membersPerClan: M5_MEMBERS_PER_CLAN,
  bloodlines: M5_BLOODLINE_COUNT,
  techniques: M5_TECHNIQUE_COUNT,
  professions: M5_PROFESSION_COUNT,
  provinces: M5_PROVINCE_COUNT,
  settlements: M5_SETTLEMENT_COUNT,
  offices: M5_OFFICE_COUNT,
  initialPopulationPerSettlement: M5_INITIAL_POPULATION_PER_SETTLEMENT,
});

const ID = z.string().min(1).max(64);
const DEFINITION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$/;
const definitionIdSchema = z.string().regex(DEFINITION_ID);
const displayKeySchema = z.string().min(1).max(128);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const MAX_EVENT_BYTES = 4_096;
const M5_ENTITY_KINDS = ['character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation'] as const;
const M5_RESOURCE_IDS = [
  'shinobi-m3:resource-food', 'shinobi-m3:resource-materials', 'shinobi-m3:resource-currency',
] as const;

export const M5_EVENT_BUDGET_CLASSES = [
  ...M4_EVENT_BUDGET_CLASSES,
  'clan_leadership', 'sandbox', 'player_action',
] as const;
export type M5BudgetClass = (typeof M5_EVENT_BUDGET_CLASSES)[number];

export const m5EntityRefSchema = z.object({
  kind: z.enum(M5_ENTITY_KINDS),
  id: ID,
}).strict();

const m5EventEnvelope = {
  eventFormatVersion: z.literal(M5_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(m5EntityRefSchema).max(32) satisfies z.ZodType<M3EntityRef[]>,
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M5_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

type EnvelopeCheckEvent = {
  readonly budgetClass: M5BudgetClass;
  readonly commandExecutionId: string | null;
  readonly participants: readonly M3EntityRef[];
};

function canonicalRefs(refs: readonly M3EntityRef[]): M3EntityRef[] {
  const byKey = new Map<string, M3EntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function hasCanonicalParticipants(participants: readonly M3EntityRef[]): boolean {
  return participants.every((ref, index) => index === 0
    || compareStableIds(participants[index - 1]!.kind, ref.kind) < 0
    || (participants[index - 1]!.kind === ref.kind && compareStableIds(participants[index - 1]!.id, ref.id) < 0));
}

function hasExactRefs(participants: readonly M3EntityRef[], refs: readonly M3EntityRef[]): boolean {
  const expected = canonicalRefs(refs);
  return participants.length === expected.length
    && expected.every((ref, index) => participants[index]!.kind === ref.kind && participants[index]!.id === ref.id);
}

function characterRef(id: string): M3EntityRef {
  return { kind: 'character', id };
}

function checkEnvelope(
  event: EnvelopeCheckEvent,
  context: z.RefinementCtx,
  allowedClasses: readonly M5BudgetClass[],
): void {
  if (!allowedClasses.includes(event.budgetClass)) {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: 'Invalid budget class for event variant' });
  }
  const hasExecutionId = event.commandExecutionId !== null;
  const requiresExecutionId = event.budgetClass !== 'initialization' && event.budgetClass !== 'migration';
  if (hasExecutionId !== requiresExecutionId) {
    context.addIssue({
      code: 'custom',
      path: ['commandExecutionId'],
      message: 'Only initialization and migration events may omit a command execution ID',
    });
  }
  if (!hasCanonicalParticipants(event.participants)) {
    context.addIssue({
      code: 'custom',
      path: ['participants'],
      message: 'Participants must be unique and sorted by kind then stable ID',
    });
  }
  try {
    if (new TextEncoder().encode(canonicalJson(event)).byteLength > MAX_EVENT_BYTES) {
      context.addIssue({ code: 'custom', message: 'Canonical M5 event exceeds 4,096 UTF-8 bytes' });
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'M5 event cannot be canonically serialized' });
  }
}

function m5Event<T extends z.ZodTypeAny, P extends z.ZodTypeAny>(
  type: T,
  payload: P,
  allowedClasses: readonly M5BudgetClass[],
) {
  return z.object({ ...m5EventEnvelope, type, payload }).strict().superRefine((event, context) => {
    checkEnvelope(event, context, allowedClasses);
  });
}

function sortedUniqueIds(max: number, min = 0) {
  return z.array(ID).min(min).max(max).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'IDs must be unique and sorted by stable ID',
  );
}

const m5WorldUpgradedSchema = m5Event(
  z.literal('world_upgraded'),
  z.object({
    sourceWorldId: worldIdSchema,
    sourceEngineVersion: z.union([z.literal('0.5.0'), z.literal('0.6.0')]),
    sourceSchemaVersion: z.union([z.literal(5), z.literal(6)]),
    sourceArchiveFloorSequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    sourceLegacyEventsUnavailable: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    sourceHistoryDigest: z.string().regex(SHA256_HEX),
    targetEngineVersion: z.literal(M5_ENGINE_VERSION),
    targetSchemaVersion: z.literal(M5_SCHEMA_VERSION),
    targetOrigin: z.union([z.literal('new'), z.string().regex(/^migrated:[0-9a-f]{64}$/)]),
    targetContentVersion: z.literal(M5_CONTENT_PACK_VERSION),
    targetContentHash: z.string().regex(HASH),
    migrationId: z.string().regex(SHA256_HEX),
  }).strict(),
  ['migration'],
).refine(
  (event) => event.budgetClass === 'migration' && event.commandExecutionId === null
    && event.participants.length === 0 && event.causalRefs.length === 0,
  { message: 'world_upgraded is a migration marker with no participants or causal refs' },
).refine(
  (event) => event.payload.sourceLegacyEventsUnavailable === event.payload.sourceArchiveFloorSequence - 1,
  { path: ['payload', 'sourceLegacyEventsUnavailable'], message: 'Unavailable source history must match its archive floor' },
).refine(
  (event) => (event.payload.sourceEngineVersion === '0.5.0' && event.payload.sourceSchemaVersion === 5)
    || (event.payload.sourceEngineVersion === '0.6.0' && event.payload.sourceSchemaVersion === 6),
  { path: ['payload', 'sourceSchemaVersion'], message: 'Source engine and schema versions must pair' },
).refine(
  (event) => event.payload.targetOrigin === 'new'
    || event.payload.targetOrigin === `migrated:${event.payload.migrationId}`,
  { path: ['payload', 'targetOrigin'], message: 'Migrated origin must embed the migration ID' },
);

const m5CharacterInitializedSchema = m5Event(
  z.literal('character_initialized'),
  z.object({
    characterId: actorIdSchema,
    templateId: ID,
    clanId: ID.nullable(),
    officeMembershipOfficeIds: sortedUniqueIds(6),
    bloodlineId: ID.nullable(),
    professionId: ID.nullable(),
  }).strict(),
  ['initialization', 'public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [characterRef(event.payload.characterId)])
    && event.causalRefs.length === 0,
  { path: ['participants'], message: 'The initialized character is the only participant with no causal refs' },
);

const m5CharacterBornSchema = m5Event(
  z.literal('character_born'),
  z.object({
    characterId: actorIdSchema,
    biologicalParentIds: sortedUniqueIds(2),
    socialParentIds: sortedUniqueIds(4),
    affiliationParentId: actorIdSchema.nullable(),
    inheritedClanId: ID.nullable(),
    inheritedOfficeMembershipOfficeIds: sortedUniqueIds(6),
    inheritedBloodlineId: ID.nullable(),
  }).strict(),
  ['public_command'],
).refine(
  (event) => event.payload.affiliationParentId === null
    || [...event.payload.biologicalParentIds, ...event.payload.socialParentIds].includes(event.payload.affiliationParentId),
  { path: ['payload', 'affiliationParentId'], message: 'Affiliation parent must be included in the parent lists' },
).refine(
  (event) => ![...event.payload.biologicalParentIds, ...event.payload.socialParentIds]
    .includes(event.payload.characterId),
  { path: ['payload', 'characterId'], message: 'A character cannot be its own parent' },
).refine(
  (event) => hasExactRefs(event.participants, [
    event.payload.characterId,
    ...event.payload.biologicalParentIds,
    ...event.payload.socialParentIds,
  ].map(characterRef)) && event.causalRefs.length === 0,
  { path: ['participants'], message: 'Birth participants are the child and both parent lists exactly' },
);

const m5ClanLeaderChangedSchema = m5Event(
  z.literal('clan_leader_changed'),
  z.object({
    clanId: ID,
    previousLeaderId: actorIdSchema.nullable(),
    leaderId: actorIdSchema.nullable(),
    reason: z.enum(['succession', 'vacancy']),
  }).strict(),
  ['clan_leadership'],
).refine(
  (event) => {
    const { previousLeaderId, leaderId, reason } = event.payload;
    if (reason === 'succession') {
      return previousLeaderId !== null && leaderId !== null && previousLeaderId !== leaderId;
    }
    return (previousLeaderId === null) !== (leaderId === null);
  },
  { path: ['payload'], message: 'Succession replaces a leader with another; vacancy transitions to or from null' },
).refine(
  (event) => hasExactRefs(event.participants, [
    { kind: 'clan', id: event.payload.clanId },
    ...(event.payload.previousLeaderId === null ? [] : [characterRef(event.payload.previousLeaderId)]),
    ...(event.payload.leaderId === null ? [] : [characterRef(event.payload.leaderId)]),
  ]),
  { path: ['participants'], message: 'Participants must be the clan and any non-null leaders exactly' },
);

const m5ConflictAvoidedSchema = m5Event(
  z.literal('conflict_avoided'),
  z.object({
    actingCharacterId: actorIdSchema,
    opponentCharacterId: actorIdSchema,
    provinceId: ID,
  }).strict(),
  ['player_action'],
).refine(
  (event) => event.payload.actingCharacterId !== event.payload.opponentCharacterId,
  { path: ['payload', 'opponentCharacterId'], message: 'A character cannot avoid conflict with itself' },
).refine(
  (event) => hasExactRefs(event.participants, [
    characterRef(event.payload.actingCharacterId),
    characterRef(event.payload.opponentCharacterId),
    { kind: 'province', id: event.payload.provinceId },
  ]) && event.causalRefs.length === 0,
  { path: ['participants'], message: 'Participants must be both characters and the province exactly' },
);

const m5SandboxPairSchema = z.object({
  lifespanScaleBp: z.number().int().min(M5_LIFESPAN_SCALE_BP_MIN).max(M5_LIFESPAN_SCALE_BP_MAX),
}).strict();

const m5SandboxSettingsChangedSchema = m5Event(
  z.literal('sandbox_settings_changed'),
  z.object({
    actingCharacterId: actorIdSchema,
    before: m5SandboxPairSchema,
    after: m5SandboxPairSchema,
  }).strict(),
  ['sandbox'],
).refine(
  (event) => event.payload.before.lifespanScaleBp !== event.payload.after.lifespanScaleBp,
  { path: ['payload', 'after'], message: 'Sandbox settings changed requires a different value' },
).refine(
  (event) => hasExactRefs(event.participants, [characterRef(event.payload.actingCharacterId)])
    && event.causalRefs.length === 0,
  { path: ['participants'], message: 'The acting character is the only participant with no causal refs' },
);

const m5TrainingStartedSchema = m5Event(
  z.literal('training_started'),
  z.object({
    characterId: actorIdSchema,
    activityId: ID,
    goalId: ID,
    skillId: ID,
  }).strict(),
  ['player_action'],
).refine(
  (event) => hasExactRefs(event.participants, [characterRef(event.payload.characterId)])
    && event.causalRefs.length === 0,
  { path: ['participants'], message: 'The training character is the only participant with no causal refs' },
);

const m5FreeTravelStartedSchema = m5Event(
  z.literal('free_travel_started'),
  z.object({
    characterId: actorIdSchema,
    activityId: ID,
    goalId: ID,
    destinationProvinceId: ID,
  }).strict(),
  ['player_action'],
).refine(
  (event) => hasExactRefs(event.participants, [
    characterRef(event.payload.characterId),
    { kind: 'province', id: event.payload.destinationProvinceId },
  ]) && event.causalRefs.length === 0,
  { path: ['participants'], message: 'Participants must be the traveling character and destination province exactly' },
);

/**
 * Re-emits a frozen M4 archive event under the v5 envelope. Dedicated M5
 * variants are rejected here so their extended payloads stay authoritative.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type M5BridgeEvent = DistributiveOmit<M4ArchiveEvent, 'eventFormatVersion'>
  & { eventFormatVersion: typeof M5_EVENT_FORMAT_VERSION };

const M5_DEDICATED_EVENT_TYPES = new Set([
  'world_upgraded', 'character_initialized', 'character_born', 'clan_leader_changed',
  'conflict_avoided', 'sandbox_settings_changed', 'training_started', 'free_travel_started',
]);

const m5BridgeVariantSchema = z.object({
  ...m5EventEnvelope,
  type: z.string().min(1).max(64),
  payload: z.unknown(),
}).strict().superRefine((event, context) => {
  checkEnvelope(event, context, M4_EVENT_BUDGET_CLASSES);
  if (M5_DEDICATED_EVENT_TYPES.has(event.type)) {
    context.addIssue({
      code: 'custom',
      path: ['type'],
      message: 'This v5 variant must use its dedicated strict schema',
    });
    return;
  }
  const bridged = m4ArchiveEventSchema.safeParse({ ...event, eventFormatVersion: 4 });
  if (!bridged.success) {
    context.addIssue({
      code: 'custom',
      message: bridged.error.issues[0]?.message ?? 'M5 event is not a re-emitted frozen M4 strict variant',
    });
  }
}) as unknown as z.ZodType<M5BridgeEvent>;

const m5DedicatedEventSchemas = [
  m5WorldUpgradedSchema,
  m5CharacterInitializedSchema,
  m5CharacterBornSchema,
  m5ClanLeaderChangedSchema,
  m5ConflictAvoidedSchema,
  m5SandboxSettingsChangedSchema,
  m5TrainingStartedSchema,
  m5FreeTravelStartedSchema,
] as const;

const m5EmittedEventSchemaImpl = z.union([
  m5BridgeVariantSchema,
  ...m5DedicatedEventSchemas,
]);

export const m5EmittedEventSchema = m5EmittedEventSchemaImpl;
export type M5EmittedEvent = z.infer<typeof m5EmittedEventSchema>;

const m5ArchiveEventSchemaImpl = z.union([
  m4ArchiveEventSchema,
  m5EmittedEventSchema,
]);

export const m5ArchiveEventSchema = m5ArchiveEventSchemaImpl;
export type M5ArchiveEvent = z.infer<typeof m5ArchiveEventSchema>;
export type M5WorldUpgradedEvent = z.infer<typeof m5WorldUpgradedSchema>;

export const m5SandboxSettingsSchema = z.object({
  settingsVersion: z.literal(M5_SANDBOX_SETTINGS_VERSION),
  lifespanScaleBp: z.number().int().min(M5_LIFESPAN_SCALE_BP_MIN).max(M5_LIFESPAN_SCALE_BP_MAX),
}).strict();
export type M5SandboxSettings = z.infer<typeof m5SandboxSettingsSchema>;

export const M5_DEFAULT_SANDBOX_SETTINGS: M5SandboxSettings = Object.freeze({
  settingsVersion: M5_SANDBOX_SETTINGS_VERSION,
  lifespanScaleBp: M5_DEFAULT_LIFESPAN_SCALE_BP,
});

export const m5ClanSchema = z.object({
  clanId: ID,
  leaderCharacterId: actorIdSchema.nullable(),
}).strict();
export type M5Clan = z.infer<typeof m5ClanSchema>;

export const m5PoliticsSchema = m4PoliticsSchema.extend({
  clans: z.array(m5ClanSchema).min(2).max(M5_MAX_CLANS),
  clanMemberships: z.array(z.object({
    clanId: ID,
    characterId: actorIdSchema,
    status: z.enum(['active', 'inactive']),
  }).strict()).max(M5_MAX_CLAN_MEMBERSHIPS),
  memberships: z.array(z.object({
    officeId: ID,
    characterId: actorIdSchema,
    status: z.enum(['active', 'inactive']),
  }).strict()).max(M5_MAX_OFFICE_MEMBERSHIPS),
});

export const m5CharacterSchema = characterObjectSchema.extend({
  deathCause: z.enum(['age', 'combat']).nullable(),
  bloodlineId: ID.nullable(),
  professionId: ID.nullable(),
}).superRefine(refineCharacterGoals);
export type M5Character = z.infer<typeof m5CharacterSchema>;

export const m5WorldStateObjectSchema = m4WorldStateObjectSchema.extend({
  schemaVersion: z.literal(M5_SCHEMA_VERSION),
  engineVersion: z.literal(M5_ENGINE_VERSION),
  events: z.array(m5ArchiveEventSchema).max(M5_MAX_EVENTS),
  characters: z.array(m5CharacterSchema).max(M5_MAX_CHARACTER_RECORDS),
  goals: z.array(z.union([goalSchema, M3_REACH_PROVINCE_GOAL])).max(M5_MAX_GOALS),
  activities: z.array(z.union([activitySchema, M3_BOUND_TRAVEL_ACTIVITY])).max(M5_MAX_ACTIVITIES),
  parentage: z.array(parentageSchema).max(M5_MAX_PARENTAGE),
  relationships: z.array(relationshipSchema).max(M5_MAX_RELATIONSHIPS),
  memories: z.array(memorySchema).max(M5_MAX_MEMORIES),
  mentorLinks: z.array(mentorLinkSchema).max(M5_MAX_MENTOR_LINKS),
  completedTeachings: z.array(completedTeachingSchema).max(M5_MAX_COMPLETED_TEACHINGS),
  politics: m5PoliticsSchema,
  currentMonthEventCount: z.number().int().min(0).max(M5_MONTH_EVENT_CAP),
  currentMonthBirthCount: z.number().int().min(0).max(M5_MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(M5_MAX_COMMAND_EXECUTION_IDS).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'Command execution IDs must be unique and sorted by stable ID',
  ),
  sandbox: m5SandboxSettingsSchema,
});

export type M5WorldStateObject = z.infer<typeof m5WorldStateObjectSchema>;
export type M5WorldState = M5WorldStateObject;

/** Scaled mortality threshold rule: open-ended null band stays unchanged. */
export function m5ScaleLifespanThreshold(
  maxAgeMonthsExclusive: number | null,
  lifespanScaleBp: number,
): number | null {
  if (!Number.isSafeInteger(lifespanScaleBp)
    || lifespanScaleBp < M5_LIFESPAN_SCALE_BP_MIN
    || lifespanScaleBp > M5_LIFESPAN_SCALE_BP_MAX) {
    throw new RangeError(`Invalid M5 lifespanScaleBp: ${String(lifespanScaleBp)}`);
  }
  if (maxAgeMonthsExclusive === null) return null;
  return Math.floor((maxAgeMonthsExclusive * lifespanScaleBp) / 10_000);
}

export function m5ScaledMortalityBands(
  bands: readonly { readonly maxAgeMonthsExclusive: number | null; readonly hazardBP: number }[],
  lifespanScaleBp: number = M5_DEFAULT_LIFESPAN_SCALE_BP,
): { readonly maxAgeMonthsExclusive: number | null; readonly hazardBP: number }[] {
  return bands.map((band) => ({
    maxAgeMonthsExclusive: m5ScaleLifespanThreshold(band.maxAgeMonthsExclusive, lifespanScaleBp),
    hazardBP: band.hazardBP,
  }));
}

/**
 * Pure M5 mortality lookup. At lifespanScaleBp 10000 it reproduces the frozen
 * M2 `mortalityHazardBP` band walk exactly without editing M2 monthly code.
 */
export function m5MortalityHazardBP(
  ageMonths: number,
  bands: readonly { readonly maxAgeMonthsExclusive: number | null; readonly hazardBP: number }[],
  lifespanScaleBp: number = M5_DEFAULT_LIFESPAN_SCALE_BP,
): number {
  for (const band of m5ScaledMortalityBands(bands, lifespanScaleBp)) {
    if (band.maxAgeMonthsExclusive === null || ageMonths < band.maxAgeMonthsExclusive) return band.hazardBP;
  }
  return bands[bands.length - 1]?.hazardBP ?? 0;
}

/**
 * Deterministic bloodline inheritance at birth. It reads only state values
 * (no RNG stream, no M2 genetics writes): biological parents in stable ID
 * order, then social parents in stable ID order, first non-null bloodline;
 * otherwise null. Expression is direct carrier equality.
 */
export function m5InheritedBloodlineId(
  biologicalParentIds: readonly string[],
  socialParentIds: readonly string[],
  bloodlineByCharacterId: ReadonlyMap<string, string | null>,
): string | null {
  for (const parentId of [...biologicalParentIds].sort(compareStableIds)) {
    const bloodlineId = bloodlineByCharacterId.get(parentId) ?? null;
    if (bloodlineId !== null) return bloodlineId;
  }
  for (const parentId of [...socialParentIds].sort(compareStableIds)) {
    const bloodlineId = bloodlineByCharacterId.get(parentId) ?? null;
    if (bloodlineId !== null) return bloodlineId;
  }
  return null;
}

export function m5ExpressesBloodline(
  characterBloodlineId: string | null,
  bloodlineId: string,
): boolean {
  return characterBloodlineId !== null && characterBloodlineId === bloodlineId;
}

export const m5CharacterTemplateRecordSchema = z.object({
  templateId: definitionIdSchema,
  displayNameKey: displayKeySchema,
  initialLocationIds: z.array(ID).min(1).max(16).refine(
    (ids) => new Set(ids).size === ids.length,
    'Initial locations must be unique',
  ),
  birthMonthOffset: z.number().int().min(-1_200).max(0),
  aptitudeRangeBP: z.tuple([
    z.number().int().min(5_000).max(15_000),
    z.number().int().min(5_000).max(15_000),
  ]).refine(([min, max]) => min <= max, { message: 'Aptitude range minimum must not exceed maximum' }),
  attributeRanges: z.record(ID, z.tuple([
    z.number().int().min(0).max(10_000),
    z.number().int().min(0).max(10_000),
  ]).refine(([min, max]) => min <= max, { message: 'Attribute range minimum must not exceed maximum' })),
  goalTemplateIds: z.array(ID).min(2).max(8),
  initialSkillXP: z.record(ID, z.number().int().min(0).max(1_000_000_000)).optional(),
  bloodlineId: ID.nullable(),
  professionId: ID.nullable(),
}).strict();
export type M5CharacterTemplateRecord = z.infer<typeof m5CharacterTemplateRecordSchema>;

export const m5ClanRecordSchema = z.object({
  clanId: definitionIdSchema,
  displayNameKey: displayKeySchema,
  initialMemberTemplateIds: z.array(ID).length(M5_NEW_CLAN_MEMBER_COUNT).refine(
    (ids) => new Set(ids).size === ids.length,
    'Clan members must be unique',
  ),
  initialLeaderTemplateId: ID,
}).strict().refine(
  (record) => record.initialMemberTemplateIds.includes(record.initialLeaderTemplateId),
  { path: ['initialLeaderTemplateId'], message: 'The initial leader must be one of the clan members' },
);

export const m5ClanExtensionRecordSchema = z.object({
  clanId: definitionIdSchema,
  memberTemplateIds: z.array(ID).length(M5_M3_CLAN_NEW_MEMBER_COUNT).refine(
    (ids) => new Set(ids).size === ids.length,
    'Clan extension members must be unique',
  ),
}).strict();

export const m5BloodlineRecordSchema = z.object({
  bloodlineId: definitionIdSchema,
  displayNameKey: displayKeySchema,
  descriptionKey: displayKeySchema,
  inheritanceRule: z.literal('lowest_stable_parent'),
  expressionRule: z.literal('direct_carrier'),
}).strict();

const M5_TECHNIQUE_DISTANCES = ['close', 'middle', 'far'] as const;
const M5_TECHNIQUE_DAMAGE_TYPES = ['blunt', 'cutting', 'piercing'] as const;
const M5_TECHNIQUE_TARGET_RULES = [
  'hostile_living', 'hostile_incapacitated', 'ally_incapacitated', 'self', 'none',
] as const;
export const M5_TECHNIQUE_EXECUTABLE_DAMAGE_TYPES = ['blunt'] as const;
export const M5_TECHNIQUE_EXECUTABLE_TARGET_RULES = ['hostile_living', 'hostile_incapacitated'] as const;

export const m5TechniqueRecordSchema = z.object({
  techniqueId: definitionIdSchema,
  displayNameKey: displayKeySchema,
  allowedDistances: z.array(z.enum(M5_TECHNIQUE_DISTANCES)).min(1).max(3).refine(
    (distances) => new Set(distances).size === distances.length,
    'Allowed distances must be unique',
  ),
  energyCost: z.number().int().min(0).max(1_000),
  skillId: ID,
  hitModifierBP: z.number().int().min(-10_000).max(10_000),
  damageType: z.enum(M5_TECHNIQUE_DAMAGE_TYPES),
  injuryArea: z.enum(['arm', 'head', 'leg', 'torso']),
  targetRuleId: z.enum(M5_TECHNIQUE_TARGET_RULES),
  counterTechniqueIds: z.array(definitionIdSchema).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'Counter technique ids must be unique and sorted',
  ),
}).strict();
export type M5TechniqueRecord = z.infer<typeof m5TechniqueRecordSchema>;

/** Frozen M4 executable content-boundary subset; unsupported metadata rejects atomically. */
export function isExecutableM5Technique(record: M5TechniqueRecord): boolean {
  return record.damageType === 'blunt'
    && (record.targetRuleId === 'hostile_living' || record.targetRuleId === 'hostile_incapacitated')
    && record.counterTechniqueIds.length === 0;
}

export const m5ExecutableTechniqueRecordSchema = m5TechniqueRecordSchema.refine(
  isExecutableM5Technique,
  'M5 technique metadata is outside the frozen M4 executable content boundary',
);

export const m5ProfessionRecordSchema = z.object({
  professionId: definitionIdSchema,
  displayNameKey: displayKeySchema,
  descriptionKey: displayKeySchema,
}).strict();

type M5RefinementEvent = RefinementEvent & {
  readonly eventFormatVersion?: number | undefined;
};

function isM5CountedEventFormat(event: RefinementEvent): boolean {
  return event.eventFormatVersion === 3 || event.eventFormatVersion === 4 || event.eventFormatVersion === 5;
}

function refineM5History(
  state: M5WorldStateObject,
  context: z.RefinementCtx,
): void {
  const relationshipPairs = new Set<string>();
  state.relationships.forEach((edge, index) => {
    const pair = `${edge.fromId}->${edge.toId}`;
    if (relationshipPairs.has(pair)) {
      context.addIssue({ code: 'custom', path: ['relationships', index], message: `duplicate relationship ${pair}` });
    }
    relationshipPairs.add(pair);
  });
  const mentorPairs = new Set<string>();
  state.mentorLinks.forEach((link, index) => {
    const pair = `${link.teacherId}->${link.learnerId}`;
    if (mentorPairs.has(pair)) {
      context.addIssue({ code: 'custom', path: ['mentorLinks', index], message: `duplicate mentor link ${pair}` });
    }
    mentorPairs.add(pair);
  });
  if (state.tickCount !== state.clock.monthIndex) {
    context.addIssue({ code: 'custom', path: ['tickCount'], message: 'Tick count must match the M5 month index' });
  }
  for (const [index, character] of state.characters.entries()) {
    if (character.ageMonths !== state.clock.monthIndex - character.birthMonthIndex
      || character.birthMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['characters', index, 'ageMonths'], message: 'Character age must match its birth month and the M5 month index' });
    }
  }
  const livingCount = state.characters.filter((character) => character.status === 'living').length;
  if (livingCount > M5_MAX_LIVING_CHARACTERS) {
    context.addIssue({ code: 'custom', path: ['characters'], message: `M5 allows at most ${M5_MAX_LIVING_CHARACTERS} living characters` });
  }
  if (state.archiveFloorSequence > state.contractFactsStartSequence) {
    context.addIssue({ code: 'custom', path: ['archiveFloorSequence'], message: 'Archive floor must not pass the contract fact start sequence' });
  }
  if (state.contractFactsStartSequence > state.eventSequence) {
    context.addIssue({ code: 'custom', path: ['contractFactsStartSequence'], message: 'Contract fact start sequence must not exceed the event head' });
  }
  if (state.origin === 'new' && state.contractFactsStartSequence !== 1) {
    context.addIssue({ code: 'custom', path: ['contractFactsStartSequence'], message: 'New-world contract facts start at the first initialization event' });
  }
  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  let previousEventMonth = -1;
  for (const [index, event] of state.events.entries()) {
    if (event.sequence >= state.contractFactsStartSequence && !isM5CountedEventFormat(event)) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'M2 events cannot follow the M3 fact boundary' });
    }
    if (event.sequence !== firstRetainedSequence + index) {
      context.addIssue({ code: 'custom', path: ['events', index, 'sequence'], message: 'Retained events must be contiguous and ordered' });
    }
    if (event.id !== formatSequenceId('evt', event.sequence)) {
      context.addIssue({ code: 'custom', path: ['events', index, 'id'], message: 'Event ID must match its sequence' });
    }
    if (event.monthIndex < previousEventMonth || event.monthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['events', index, 'monthIndex'], message: 'Event months must be ordered and no later than the current month' });
    }
    previousEventMonth = event.monthIndex;
  }
  if (state.legacyEventsUnavailable !== state.archiveFloorSequence - 1) {
    context.addIssue({ code: 'custom', path: ['legacyEventsUnavailable'], message: 'Unavailable legacy history must match the archive floor' });
  }
  const availableEvents = Math.max(0, state.eventSequence - state.archiveFloorSequence + 1);
  const expectedRetainedEvents = Math.min(availableEvents, M5_MAX_EVENTS);
  if (state.events.length !== expectedRetainedEvents
    || state.events.length + state.diagnostics.eventsDropped !== state.eventSequence) {
    context.addIssue({ code: 'custom', path: ['events'], message: 'Retained event window and dropped count must match the event head' });
  }
  if (state.eventSequence > 0 && state.eventSequence - state.events.length + 1 < state.archiveFloorSequence) {
    context.addIssue({ code: 'custom', path: ['archiveFloorSequence'], message: 'Archive floor cannot follow retained M5 state history' });
  }
  if (state.currentMonthEventCount > state.eventSequence || state.currentMonthBirthCount > state.currentMonthEventCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthEventCount'], message: 'Current-month counters exceed their event history' });
  }
  const retainedCurrentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== retainedCurrentMonthEvents.length) {
    context.addIssue({ code: 'custom', path: ['currentMonthEventCount'], message: 'Current-month event count must match its complete retained month' });
  }
  const retainedBirthCount = retainedCurrentMonthEvents.filter((event) => event.type === 'character_born').length;
  if (state.currentMonthBirthCount !== retainedBirthCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthBirthCount'], message: 'Current-month birth count must match its complete retained month' });
  }
  const visibleCommandIds = new Set(retainedCurrentMonthEvents.flatMap((event) => {
    const refinement = event as M5RefinementEvent;
    return isM5CountedEventFormat(refinement) && refinement.commandExecutionId != null
      ? [refinement.commandExecutionId]
      : [];
  }));
  const expectedCommandIds = [...visibleCommandIds].sort(compareStableIds);
  if (expectedCommandIds.length !== state.currentMonthCommandExecutionIds.length
    || expectedCommandIds.some((id, index) => id !== state.currentMonthCommandExecutionIds[index])) {
    context.addIssue({ code: 'custom', path: ['currentMonthCommandExecutionIds'], message: 'Current-month command IDs must match the complete retained month' });
  }
  for (const [index, contract] of state.contracts.entries()) {
    if (contract.objective.kind === 'deliver_resource' && contract.deliveredQuantity > contract.objective.quantity) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'deliveredQuantity'], message: 'Delivery progress cannot exceed its objective quantity' });
    }
    if (contract.objective.kind === 'reach_province' && contract.deliveredQuantity !== 0) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'deliveredQuantity'], message: 'Travel contracts cannot have delivery progress' });
    }
  }
  const settlementIds = new Set(state.economy.settlements.map((settlement) => settlement.settlementId));
  const characterIds = new Set(state.characters.map((character) => character.characterId));
  const officesById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  const accountsById = new Map<string, (typeof state.economy.accounts)[number]>();
  const settlementResourceKeys = new Set<string>();
  for (const [index, account] of state.economy.accounts.entries()) {
    if (accountsById.has(account.accountId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts', index, 'accountId'], message: 'Account IDs must be unique' });
    }
    accountsById.set(account.accountId, account);
    if (account.kind === 'settlement') {
      const key = JSON.stringify([account.settlementId, account.resourceId]);
      if (!settlementIds.has(account.settlementId)
        || account.accountId !== deriveStableId('account', `${account.settlementId}|${account.resourceId}`)
        || settlementResourceKeys.has(key)) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts', index], message: 'Settlement account identity and ownership must be unique and derived' });
      }
      settlementResourceKeys.add(key);
    } else if (account.accountId !== deriveStableId('account', `escrow|${account.contractId}|${account.resourceId}`)) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts', index, 'accountId'], message: 'Escrow account ID must derive from its contract and resource' });
    }
  }
  for (const settlement of state.economy.settlements) {
    for (const resourceId of M5_RESOURCE_IDS) {
      if (!settlementResourceKeys.has(JSON.stringify([settlement.settlementId, resourceId]))) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: `Missing ${resourceId} account for ${settlement.settlementId}` });
      }
    }
  }
  const contractsById = new Map<string, (typeof state.contracts)[number]>();
  for (const [index, contract] of state.contracts.entries()) {
    if (contractsById.has(contract.contractId)) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'contractId'], message: 'Active contract IDs must be unique' });
    }
    contractsById.set(contract.contractId, contract);
    const issuerOffice = officesById.get(contract.issuerOfficeId);
    const issuerAccount = accountsById.get(contract.issuerAccountId);
    const rewardAccount = contract.recipientRewardAccountId === null
      ? null
      : accountsById.get(contract.recipientRewardAccountId);
    const escrowAccount = accountsById.get(contract.escrowAccountId);
    const expectedEscrowId = deriveStableId('account', `escrow|${contract.contractId}|${contract.rewardResourceId}`);
    if (issuerAccount?.kind !== 'settlement' || issuerAccount.resourceId !== contract.rewardResourceId
      || !characterIds.has(contract.issuerCharacterId)
      || issuerOffice?.settlementId !== issuerAccount.settlementId
      || contract.escrowAccountId !== expectedEscrowId
      || escrowAccount?.kind !== 'escrow' || escrowAccount.contractId !== contract.contractId
      || escrowAccount.resourceId !== contract.rewardResourceId || escrowAccount.balance !== contract.rewardQuantity) {
      context.addIssue({ code: 'custom', path: ['contracts', index], message: 'Active contract funding must match its settlement issuer and derived escrow account' });
    }
    if (contract.recipientRewardAccountId !== null
      && (rewardAccount?.kind !== 'settlement' || rewardAccount.resourceId !== contract.rewardResourceId)) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'recipientRewardAccountId'], message: 'Recipient reward account must be a settlement account for the reward resource' });
    }
    const recipient = contract.recipientCharacterId === null
      ? null
      : state.characters.find((character) => character.characterId === contract.recipientCharacterId);
    if (contract.recipientCharacterId !== null && (!recipient || recipient.status !== 'living')) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'recipientCharacterId'], message: 'Contract recipient must resolve to a living character' });
    }
    if (contract.objective.kind === 'deliver_resource') {
      const destinationAccount = accountsById.get(contract.objective.destinationAccountId);
      if (contract.objective.destinationAccountId === contract.issuerAccountId
        || destinationAccount?.kind !== 'settlement' || destinationAccount.resourceId !== contract.objective.resourceId) {
        context.addIssue({ code: 'custom', path: ['contracts', index, 'objective', 'destinationAccountId'], message: 'Delivery destination must be a settlement account for the objective resource' });
      }
    }
  }
  for (const [index, account] of state.economy.accounts.entries()) {
    if (account.kind === 'escrow') {
      const contract = contractsById.get(account.contractId);
      if (!contract || contract.escrowAccountId !== account.accountId
        || contract.rewardResourceId !== account.resourceId || contract.rewardQuantity !== account.balance) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts', index], message: 'Every active escrow must match exactly one active contract' });
      }
    }
  }
  const checkpoint = state.economy.ledgerCheckpoint;
  const expectedCheckpointMonth = state.clock.monthIndex >= 2 ? state.clock.monthIndex - 2 : null;
  if (checkpoint.throughMonthIndex !== expectedCheckpointMonth) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughMonthIndex'], message: 'Ledger checkpoint must align to the complete-month retention boundary' });
  }
  if (checkpoint.throughMonthIndex === null && checkpoint.throughSequence !== 0) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughSequence'], message: 'An un-compacted ledger checkpoint must have sequence zero' });
  }
  if (checkpoint.throughMonthIndex !== null && checkpoint.throughMonthIndex >= state.clock.monthIndex) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughMonthIndex'], message: 'Ledger checkpoint must precede the current month' });
  }
  if (checkpoint.throughSequence + state.economy.ledger.length !== state.economy.ledgerSequence) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerSequence'], message: 'Ledger sequence must reconcile checkpoint and retained detail' });
  }
  const ledgerAccounts = new Map(state.economy.accounts.map((account) => [account.accountId, account]));
  const ledgerResourceByAccountId = new Map<string, string>();
  const monthEntryCounts = new Map<number, number>();
  const netByAccountId = new Map<string, number>();
  const transferPairDeltas = new Map<string, Map<string, number>>();
  const transferPairAccounts = new Map<string, readonly [string, string]>();
  let previousMonth = checkpoint.throughMonthIndex ?? -1;
  state.economy.ledger.forEach((entry, index) => {
    const expectedSequence = checkpoint.throughSequence + index + 1;
    if (entry.entryId !== formatSequenceId('ledger', expectedSequence)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'entryId'], message: 'Ledger entry ID must match its global sequence' });
    }
    if (entry.monthIndex < previousMonth || entry.monthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Ledger months must be ordered and no later than the current month' });
    }
    if (checkpoint.throughMonthIndex !== null && entry.monthIndex <= checkpoint.throughMonthIndex) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Retained ledger detail must follow the checkpoint month' });
    }
    if (entry.monthIndex < Math.max(0, state.clock.monthIndex - 1)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Ledger detail may contain only the current and prior month' });
    }
    previousMonth = entry.monthIndex;
    monthEntryCounts.set(entry.monthIndex, (monthEntryCounts.get(entry.monthIndex) ?? 0) + 1);
    const account = ledgerAccounts.get(entry.accountId);
    const priorResourceId = ledgerResourceByAccountId.get(entry.accountId);
    if ((account && account.resourceId !== entry.resourceId) || (priorResourceId !== undefined && priorResourceId !== entry.resourceId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'Ledger entry must reference an account with the same resource' });
    }
    if (!account && (!entry.contractId || !entry.reason.startsWith('escrow_'))) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'Only a terminal escrow may be absent from active accounts' });
    }
    if (!account && entry.contractId !== null
      && (entry.accountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)
        || state.contracts.some((contract) => contract.contractId === entry.contractId))) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'A removed escrow ID must match a terminal contract' });
    }
    ledgerResourceByAccountId.set(entry.accountId, entry.resourceId);
    netByAccountId.set(entry.accountId, (netByAccountId.get(entry.accountId) ?? 0) + entry.delta);
    const pairedReason = entry.reason === 'public_transfer' || entry.reason === 'escrow_deposit'
      || entry.reason === 'escrow_payment' || entry.reason === 'escrow_refund' || entry.reason === 'contract_delivery';
    if (pairedReason !== (entry.counterpartyAccountId !== null)
      || (entry.counterpartyAccountId !== null && entry.counterpartyAccountId === entry.accountId)
      || (entry.reason === 'public_transfer' && entry.contractId !== null)
      || (entry.reason !== 'public_transfer' && entry.reason !== 'production' && entry.reason !== 'consumption' && entry.contractId === null)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Ledger counterparty and contract fields must match the operation' });
    }
    if (entry.counterpartyAccountId !== null) {
      const [firstAccountId, secondAccountId] = [entry.accountId, entry.counterpartyAccountId].sort(compareStableIds);
      const pairKey = JSON.stringify([entry.monthIndex, entry.resourceId, entry.reason, entry.contractId, entry.commandExecutionId,
        firstAccountId, secondAccountId, Math.abs(entry.delta)]);
      const accountDeltas = transferPairDeltas.get(pairKey) ?? new Map<string, number>();
      accountDeltas.set(entry.accountId, (accountDeltas.get(entry.accountId) ?? 0) + entry.delta);
      transferPairDeltas.set(pairKey, accountDeltas);
      transferPairAccounts.set(pairKey, [firstAccountId, secondAccountId]);
    }
    if (entry.reason === 'public_transfer' || entry.reason === 'contract_delivery') {
      const other = entry.counterpartyAccountId ? ledgerAccounts.get(entry.counterpartyAccountId) : undefined;
      if (account?.kind !== 'settlement' || other?.kind !== 'settlement') {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Public and delivery transfers require settlement accounts' });
      }
    }
    if (entry.reason.startsWith('escrow_')) {
      const escrowId = entry.contractId === null
        ? null
        : deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`);
      const isEscrowEntry = escrowId !== null && entry.accountId === escrowId;
      const pointsToEscrow = escrowId !== null && entry.counterpartyAccountId === escrowId;
      const activeContract = state.contracts.find((contract) => contract.contractId === entry.contractId);
      const escrowAccount = escrowId === null ? undefined : ledgerAccounts.get(escrowId);
      const depositSource = isEscrowEntry ? ledgerAccounts.get(entry.counterpartyAccountId ?? '') : account;
      if (!escrowId || (!isEscrowEntry && !pointsToEscrow)) {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow operations must reference the contract-derived escrow account' });
      } else if (entry.reason === 'escrow_deposit') {
        if (depositSource?.kind !== 'settlement' || (activeContract && (activeContract.escrowAccountId !== escrowId || escrowAccount?.kind !== 'escrow'
          || escrowAccount.contractId !== entry.contractId))
          || (isEscrowEntry ? entry.delta <= 0 : entry.delta >= 0)) {
          context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow deposits must fund the active contract escrow' });
        }
      } else if (activeContract || escrowAccount || (isEscrowEntry ? entry.delta >= 0 : entry.delta <= 0)) {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow payment and refund entries require a terminal zero-balance escrow' });
      }
    }
  });
  for (const [pairKey, accountDeltas] of transferPairDeltas) {
    const [firstAccountId, secondAccountId] = transferPairAccounts.get(pairKey)!;
    if (accountDeltas.size !== 2 || !accountDeltas.has(firstAccountId) || !accountDeltas.has(secondAccountId)
      || [...accountDeltas.values()].reduce((sum, delta) => sum + delta, 0) !== 0) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger'], message: `Transfer pair ${pairKey} does not conserve its resource` });
    }
  }
  for (const [monthIndex, count] of monthEntryCounts) {
    const cap = monthIndex === 0 ? 256 : 468;
    if (count > cap) context.addIssue({ code: 'custom', path: ['economy', 'ledger'], message: `Month ${monthIndex} exceeds its ledger detail bound ${cap}` });
  }
  for (const account of state.economy.accounts) {
    const expectedBalance = (checkpoint.balancesByAccountId[account.accountId] ?? 0) + (netByAccountId.get(account.accountId) ?? 0);
    if (account.balance !== expectedBalance) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: `Account ${account.accountId} does not reconcile with checkpoint and ledger` });
    }
  }
  const totalCurrency = state.economy.accounts.reduce((sum, account) =>
    account.resourceId === 'shinobi-m3:resource-currency' ? sum + account.balance : sum, 0);
  if (totalCurrency !== 144) {
    context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: 'Settlement treasury plus escrow currency must total 144' });
  }
  const knownAccountIds = new Set(ledgerAccounts.keys());
  for (const accountId of new Set([...Object.keys(checkpoint.balancesByAccountId), ...ledgerResourceByAccountId.keys()])) {
    if (knownAccountIds.has(accountId)) continue;
    const reconstructedBalance = (checkpoint.balancesByAccountId[accountId] ?? 0) + (netByAccountId.get(accountId) ?? 0);
    if (reconstructedBalance !== 0 || !ledgerResourceByAccountId.has(accountId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'balancesByAccountId', accountId], message: 'A removed escrow must have zero reconstructed balance and ledger evidence' });
    }
  }
  const expectedWorldId = deriveStableId('world', canonicalJson([
    state.engineVersion, state.schemaVersion, state.content.hash, state.seed, state.origin,
  ]));
  if (state.worldId !== expectedWorldId) {
    context.addIssue({ code: 'custom', path: ['worldId'], message: 'M5 world ID must derive from version, content, seed and origin' });
  }
  const expectedControllerId = deriveStableId(
    'player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`,
  );
  if (state.controllerId !== expectedControllerId) {
    context.addIssue({ code: 'custom', path: ['controllerId'], message: 'Controller ID must derive from M5 world ID and seed' });
  }
}

function refineM5Boundary(state: M5WorldStateObject, context: z.RefinementCtx): void {
  const markerSequence = state.worldUpgradedSequence;
  if (markerSequence < state.archiveFloorSequence || markerSequence > state.eventSequence) {
    context.addIssue({
      code: 'custom',
      path: ['worldUpgradedSequence'],
      message: 'World upgrade marker must lie inside the complete available archive',
    });
  }
  state.events.forEach((event, index) => {
    const format = 'eventFormatVersion' in event ? event.eventFormatVersion : undefined;
    const isV5 = format === 5;
    if (event.sequence < markerSequence) {
      if (isV5) {
        context.addIssue({ code: 'custom', path: ['events', index], message: 'No v5 event may precede the world upgrade marker' });
      }
      if (event.type === 'world_upgraded' && format !== 4) {
        context.addIssue({ code: 'custom', path: ['events', index], message: 'Only the frozen v4 world_upgraded marker may precede the v5 marker' });
      }
    }
    if (event.sequence > markerSequence && !isV5) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'Every event after the world upgrade marker must be v5' });
    }
    if (event.sequence === markerSequence) {
      if (event.type !== 'world_upgraded' || format !== 5) {
        context.addIssue({ code: 'custom', path: ['events', index], message: 'The world upgrade sequence must hold the v5 world_upgraded marker' });
        return;
      }
      if (event.payload.targetOrigin !== state.origin) {
        context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'targetOrigin'], message: 'Upgrade marker origin must match the world origin' });
      }
      if (event.payload.targetContentHash !== state.content.hash) {
        context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'targetContentHash'], message: 'Upgrade marker content hash must match the world content manifest' });
      }
    }
    if (isV5 && event.type === 'world_upgraded' && event.sequence !== markerSequence) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'Only the pinned v5 world_upgraded marker may use v5 world_upgraded' });
    }
  });
}

function refineM5Health(state: M5WorldStateObject, context: z.RefinementCtx): void {
  const characterById = new Map<string, (typeof state.characters)[number]>(
    state.characters.map((character) => [character.characterId as string, character]),
  );
  const healthEntries = Object.entries(state.healthByCharacterId);
  if (healthEntries.length !== state.characters.length) {
    context.addIssue({ code: 'custom', path: ['healthByCharacterId'], message: 'Every character record needs exactly one health entry' });
  }
  for (const [key, health] of healthEntries) {
    if (health.characterId !== key || !characterById.has(key)) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key], message: 'Health key must equal its character ID and resolve to a character' });
    }
    const character = characterById.get(key);
    if (character?.status === 'deceased'
      && (health.vitality !== 0 || health.energy !== 0 || health.captivity !== null || health.injuries.length !== 0)) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key], message: 'Deceased characters have zero vitality and energy, no captivity and no injuries' });
    }
    for (const field of ['lastEscapeAttemptMonthIndex', 'lastCaptivityExitMonthIndex'] as const) {
      const month = health[field];
      if (month !== null && month > state.clock.monthIndex) {
        context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, field], message: 'Health month indices cannot be future-dated' });
      }
    }
    if (health.captivity === null) continue;
    const captorId = health.captivity.captorCharacterId;
    const captor = characterById.get(captorId);
    const captorHealth = state.healthByCharacterId[captorId] as HealthState | undefined;
    if (captorId === key || !captor || captor.status !== 'living') {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'captorCharacterId'], message: 'An active captor must be a distinct living character' });
    }
    if (captorHealth?.captivity) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'captorCharacterId'], message: 'An active captor cannot itself be captured' });
    }
    if (health.captivity.capturedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'], message: 'Capture month cannot be future-dated' });
    }
    if (health.captivity.capturedMonthIndex <= (health.lastCaptivityExitMonthIndex ?? -1)) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'], message: 'Active captivity must follow the last captivity exit' });
    }
  }
}

function refineM5Counters(state: M5WorldStateObject, context: z.RefinementCtx): void {
  const currentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  const encounters = currentMonthEvents.filter((event) => event.type === 'combat_encounter_started').length;
  if (encounters !== state.currentMonthCombatEncounterCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthCombatEncounterCount'], message: 'Current-month combat encounter count must match its retained month' });
  }
}

type M5DeathEventPayload = {
  readonly characterId: string;
  readonly deathMonthIndex: number;
  readonly cause: 'age' | 'combat';
};

function isRetainedM5DeathEvent(event: M5ArchiveEvent): boolean {
  const candidate = event as { readonly eventFormatVersion?: number | undefined; readonly type: string };
  return (candidate.eventFormatVersion === 4 || candidate.eventFormatVersion === 5) && candidate.type === 'character_died';
}

function refineM5DeathConsistency(state: M5WorldStateObject, context: z.RefinementCtx): void {
  const characterById = new Map<string, (typeof state.characters)[number]>(
    state.characters.map((character) => [character.characterId as string, character]),
  );
  state.events.forEach((event, index) => {
    if (!isRetainedM5DeathEvent(event)) return;
    const payload = (event as { readonly payload: M5DeathEventPayload }).payload;
    const character = characterById.get(payload.characterId);
    if (character === undefined) {
      context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'characterId'], message: 'A retained death event must name a known character record' });
      return;
    }
    if (character.status !== 'deceased'
      || character.deathMonthIndex !== payload.deathMonthIndex
      || character.deathCause !== payload.cause) {
      context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'characterId'], message: 'A retained death event must agree with the character death state' });
    }
  });
}

function refineM5Clans(state: M5WorldStateObject, context: z.RefinementCtx): void {
  const expectedIds = [...(state.origin === 'new' ? M5_CLAN_IDS : M5_M3_CLAN_IDS)].sort(compareStableIds);
  const actualIds = state.politics.clans.map((clan) => clan.clanId).sort(compareStableIds);
  if (actualIds.length !== expectedIds.length || actualIds.some((id, index) => id !== expectedIds[index])) {
    context.addIssue({
      code: 'custom',
      path: ['politics', 'clans'],
      message: state.origin === 'new'
        ? 'A fresh M5 world must have exactly the 4 frozen M5 clan IDs'
        : 'A migrated M5 world must keep exactly the 2 frozen M3 clan IDs',
    });
  }
}

function refineM5ClanLeaders(state: M5WorldStateObject, context: z.RefinementCtx): void {
  const characterById = new Map(state.characters.map((character) => [character.characterId, character]));
  state.politics.clans.forEach((clan, index) => {
    if (clan.leaderCharacterId === null) return;
    const leader = characterById.get(clan.leaderCharacterId);
    if (!leader || leader.status !== 'living') {
      context.addIssue({ code: 'custom', path: ['politics', 'clans', index, 'leaderCharacterId'], message: 'A clan leader must be a living character' });
      return;
    }
    const member = state.politics.clanMemberships.some((membership) =>
      membership.clanId === clan.clanId && membership.characterId === clan.leaderCharacterId && membership.status === 'active');
    if (!member) {
      context.addIssue({ code: 'custom', path: ['politics', 'clans', index, 'leaderCharacterId'], message: 'A clan leader must hold an active membership in that clan' });
    }
  });
}

export type M5WorldStateRefinementOptions = {
  /** Pinned `officeId -> combatProvinceId` authority overlay from M4 content. */
  readonly officeProvinceById: Readonly<Record<string, string>>;
};

/**
 * Builds the strict schema-7 M5 world validator. It reuses the frozen exported
 * reference refinements and applies the M5 capacity, event-window, sandbox,
 * clan-leadership and v5 history boundary invariants.
 */
export function createM5WorldStateSchema(officeProvinceById: Readonly<Record<string, string>>) {
  return m5WorldStateObjectSchema.superRefine((state, context) => {
    refineWorldStateReferences(state, context);
    refineM3ParentageReferences(state, context);
    refineM3InheritedHistory(state, context);
    refineM3GoalActivityReferences(state, context);
    refineM3PoliticsReferences(state, context, {
      officeProvinceById: new Map(Object.entries(officeProvinceById)),
    });
    refineM5Clans(state, context);
    refineM5ClanLeaders(state, context);
    refineM5History(state, context);
    refineM5Boundary(state, context);
    refineM5Health(state, context);
    refineM5Counters(state, context);
    refineM5DeathConsistency(state, context);
  });
}

export interface M5DurableHeaderV4 {
  readonly worldId: string;
  readonly formatVersion: typeof M5_DURABLE_FORMAT_VERSION;
  readonly engineVersion: typeof M5_ENGINE_VERSION;
  readonly schemaVersion: typeof M5_SCHEMA_VERSION;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly seed: string;
  readonly revision: number;
  readonly origin: 'new' | `migrated:${string}`;
  readonly contentVersion: typeof M5_CONTENT_PACK_VERSION;
  readonly contentHash: string;
  readonly sourceWorldId: string;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHistoryDigest: string;
  readonly migrationId: string;
  readonly worldUpgradedEventId: string;
  readonly worldUpgradedSequence: number;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
  readonly currentMonthIndex: number;
  readonly currentMonthEventCount: number;
  readonly currentMonthBirthCount: number;
  readonly currentMonthCommandExecutionIds: string[];
  readonly currentMonthCombatEncounterCount: 0 | 1;
  readonly currentMonthBudgetCounts: Record<M5BudgetClass, number>;
  readonly checksum: string;
}

export interface M5PortableHistoryV4 {
  readonly formatVersion: typeof M5_PORTABLE_HISTORY_FORMAT_VERSION;
  readonly worldId: string;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly sourceWorldId: string;
  readonly sourceArchiveFloorSequence: number;
  readonly sourceLegacyEventsUnavailable: number;
  readonly sourceHistoryDigest: string;
  readonly migrationId: string;
  readonly worldUpgradedEventId: string;
  readonly worldUpgradedSequence: number;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly contractFactsStartSequence: number;
  readonly events: M5ArchiveEvent[];
  readonly checksum: string;
}
