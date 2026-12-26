import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { canonicalJson } from './hash';
import { compareStableIds } from './ids';
import {
  M5_EVENT_BUDGET_CLASSES,
  M5_MAX_ACTIVE_CONTRACTS,
  M5_MAX_CHARACTER_RECORDS,
  M5_MAX_CLANS,
  M5_MAX_DELEGATIONS,
  M5_MAX_LIVING_CHARACTERS,
  M5_MAX_MIGRATION_EVENTS,
  M5_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M5_MONTH_EVENT_CAP,
  m5ArchiveEventSchema,
  m5EmittedEventSchema,
  m5PoliticsSchema,
  m5WorldStateObjectSchema,
  type M5EmittedEvent,
} from './m5Types';
import {
  actorIdSchema,
  commandIdSchema,
  eventIdSchema,
  worldIdSchema,
  MAX_MONTHS_PER_COMMAND,
} from './types';
import { versionedArchiveUnion } from './versionedEventUnion';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_INSTITUTION_STATUSES,
  CIVICS_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_STATUSES,
  type CivicsState,
} from '../civics/types';

// ---------------------------------------------------------------------------
// Frozen version contract (design §2)
// ---------------------------------------------------------------------------

export const M6_ENGINE_VERSION = '0.8.0';
export const M6_SCHEMA_VERSION = 8;
export const M6_EVENT_FORMAT_VERSION = 6;
export const M6_CONTENT_PACK_ID = 'shinobi-m6';
export const M6_CONTENT_VERSION = '1.0.0';
export const M6_CONTENT_PACK_VERSION = 'shinobi-m6@1.0.0';
export const M6_DURABLE_FORMAT_VERSION = 5;
export const M6_PORTABLE_HISTORY_FORMAT_VERSION = 5;
export const M6_PORTABLE_OUTER_FORMAT_VERSION = 1;

// ---------------------------------------------------------------------------
// Frozen capacity and scale constants (design §3.1, §3.4)
// ---------------------------------------------------------------------------

/** D32 capacity is unchanged: 512 total character records / 128 living characters. */
export const M6_MAX_CHARACTER_RECORDS = M5_MAX_CHARACTER_RECORDS;
export const M6_MAX_LIVING_CHARACTERS = M5_MAX_LIVING_CHARACTERS;
export const M6_MAX_CLANS = M5_MAX_CLANS;
export const M6_MAX_DELEGATIONS = M5_MAX_DELEGATIONS;
export const M6_MAX_ACTIVE_CONTRACTS = M5_MAX_ACTIVE_CONTRACTS;

export const M6_MIN_SETTLEMENTS = 6;
export const M6_MAX_SETTLEMENTS = 10;
export const M6_MAX_SETTLEMENTS_PER_PROVINCE = 2;
export const M6_MAX_VILLAGES = 4;
export const M6_MAX_INSTITUTIONS = 30;
export const M6_MAX_NATIONS = 8;
export const M6_INITIAL_NATION_COUNT = 2;
export const M6_MAX_WARS = 4;
export const M6_MAX_TRUCES = 16;
export const M6_MAX_KNOWLEDGE_ENTRIES = 12;
export const M6_INITIAL_KNOWN_KNOWLEDGE_COUNT = 4;
export const M6_MAX_KNOWLEDGE_CARRIERS = 8;
export const M6_MAX_RESEARCH_PROJECTS = 10;
export const M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH = 2;
export const M6_MAX_OFFICE_MEMBERSHIPS = M6_MAX_CHARACTER_RECORDS * M6_MAX_SETTLEMENTS;

export const M6_EMERGENCE_BP = 1_500;
export const M6_NPC_FOUNDING_BP = 120;
export const M6_SECESSION_BP = 800;
export const M6_NPC_WAR_BP = 250;
export const M6_BREAKTHROUGH_BASE_BP = 3_500;
export const M6_ADULT_AGE_MONTHS = 192;
export const M6_RESEARCH_MIN_SKILL_XP = 60;

export const M6_FOUNDING_COST_CURRENCY = 12;
export const M6_FOUNDING_COST_FOOD = 12;
export const M6_FOUNDING_MIGRANTS = 200;
export const M6_FOUNDING_PARENT_MIN_POPULATION = 600;
export const M6_FOUNDING_PARENT_MIN_POPULATION_AFTER = M6_FOUNDING_PARENT_MIN_POPULATION - M6_FOUNDING_MIGRANTS;
export const M6_VILLAGE_RATES = Object.freeze({
  food: Object.freeze({ production: 8, consumption: 4 }),
  materials: Object.freeze({ production: 2, consumption: 1 }),
  currency: Object.freeze({ production: 0, consumption: 0 }),
});
export const M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH = 1;
export const M6_PARENT_FOUNDING_COOLDOWN_MONTHS = 12;
export const M6_INITIAL_LEGITIMACY_BP = 6_000;
export const M6_MIN_LEGITIMACY_BP = 0;
export const M6_MAX_LEGITIMACY_BP = 10_000;
export const M6_SECESSION_LEGITIMACY_THRESHOLD_BP = 3_000;
export const M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP = 2_000;
export const M6_WAR_SCORE_LIMIT = 3;
export const M6_WAR_EXHAUSTION_MONTHS = 24;
export const M6_NATION_COLLAPSE_VACANT_MONTHS = 3;
export const M6_TRUCE_MONTHS_VICTORY = 24;
export const M6_TRUCE_MONTHS_OTHER = 12;
export const M6_WAR_SUPPLY_FOOD = 4;
export const M6_WAR_SUPPLY_MATERIALS = 1;
export const M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS = 3;
export const M6_WAR_INDEMNITY_MAX = 6;
export const M6_WAR_CASUALTY_BP_LOSER = 300;
export const M6_WAR_CASUALTY_BP_WINNER = 100;
export const M6_WAR_CASUALTY_DIVISOR = 10_000;
export const M6_INITIAL_TOTAL_POPULATION = 6_000;
export const M6_TOTAL_CURRENCY = 144;

// ---------------------------------------------------------------------------
// Frozen event budget constants (design §7)
// ---------------------------------------------------------------------------

export const M6_MAX_PUBLIC_COMMAND_EXECUTIONS = 64;
export const M6_MAX_PUBLIC_COMMAND_EVENTS = 5;
export const M6_MAX_MONTHLY_CONTRACT_EVENTS = 5;
export const M6_MAX_MIGRATION_EVENTS = M5_MAX_MIGRATION_EVENTS + 1 + 6;
export const M6_MAX_UNCLASSIFIED_LEGACY_EVENTS = M5_MAX_UNCLASSIFIED_LEGACY_EVENTS;
export const M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M5_MONTH_EVENT_CAP;
export const M6_MAX_INITIALIZATION_EVENTS = 512 + 6;
export const M6_MONTH_ZERO_ENVELOPE = M6_MAX_INITIALIZATION_EVENTS + M6_MAX_PUBLIC_COMMAND_EXECUTIONS * 5;
export const M6_INHERITED_PIPELINE_CAP = 10 * 64 + 4 * (128 - 2 * 64) + 2;
export const M6_ECONOMY_MONTHLY_CAP = 10;
export const M6_CONTRACT_MONTHLY_CAP = M6_MAX_ACTIVE_CONTRACTS * M6_MAX_MONTHLY_CONTRACT_EVENTS;
export const M6_POLITICS_MONTHLY_CAP = M5_MAX_DELEGATIONS + 10 + 10 + 1;
export const M6_PUBLIC_COMMAND_CAP = (M6_MAX_PUBLIC_COMMAND_EXECUTIONS - 1) * M6_MAX_PUBLIC_COMMAND_EVENTS;
export const M6_PUBLIC_COMMAND_MONTH_ZERO_CAP = M6_MAX_PUBLIC_COMMAND_EXECUTIONS * M6_MAX_PUBLIC_COMMAND_EVENTS;
export const M6_PUBLIC_COMMAND_ENCOUNTER_CAP = (M6_MAX_PUBLIC_COMMAND_EXECUTIONS - 2) * M6_MAX_PUBLIC_COMMAND_EVENTS;
export const M6_COMBAT_CAP = 22;
export const M6_CAPTIVITY_CAP = M6_MAX_LIVING_CHARACTERS * 2;
export const M6_HEALTH_MONTHLY_CAP = M6_MAX_LIVING_CHARACTERS;
export const M6_CLAN_LEADERSHIP_CAP = M6_MAX_CLANS;
export const M6_SANDBOX_CAP = M6_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M6_PLAYER_ACTION_CAP = M6_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M6_INSTITUTION_MONTHLY_CAP = M6_MAX_INSTITUTIONS * 3;
export const M6_VILLAGE_MONTHLY_CAP = 1;
export const M6_KNOWLEDGE_MONTHLY_CAP = 10 + 10 + 12 + 12 + 10;
export const M6_NATION_MONTHLY_CAP = 1 + 4 + 10 + 8;
export const M6_WAR_MONTHLY_CAP = 4 + 4 + 8 + 4;
export const M6_INDEPENDENT_CLASS_CAP_SUM = M6_INHERITED_PIPELINE_CAP + M6_ECONOMY_MONTHLY_CAP
  + M6_CONTRACT_MONTHLY_CAP + M6_POLITICS_MONTHLY_CAP + M6_PUBLIC_COMMAND_CAP + M6_COMBAT_CAP
  + M6_CAPTIVITY_CAP + M6_HEALTH_MONTHLY_CAP + M6_CLAN_LEADERSHIP_CAP + M6_SANDBOX_CAP
  + M6_PLAYER_ACTION_CAP + M6_INSTITUTION_MONTHLY_CAP + M6_VILLAGE_MONTHLY_CAP
  + M6_KNOWLEDGE_MONTHLY_CAP + M6_NATION_MONTHLY_CAP + M6_WAR_MONTHLY_CAP;
export const M6_ENCOUNTER_MONTH_ENVELOPE = M6_INDEPENDENT_CLASS_CAP_SUM
  - M6_PUBLIC_COMMAND_CAP + M6_PUBLIC_COMMAND_ENCOUNTER_CAP;
export const M6_NO_ENCOUNTER_MONTH_ENVELOPE = M6_INDEPENDENT_CLASS_CAP_SUM - M6_COMBAT_CAP;
export const M6_MAX_EVENTS = 2_050;
export const M6_MONTH_EVENT_CAP = M6_MAX_EVENTS;
export const M6_MAX_COMBAT_COMMAND_EVENTS = 22 + 7 + M6_POLITICS_MONTHLY_CAP
  + M6_MAX_ACTIVE_CONTRACTS * 2 + M6_MAX_LIVING_CHARACTERS + 4;
export const M6_MAX_CAPTIVITY_COMMAND_EVENTS = 1;
export const M6_MAX_PLAYER_ACTION_COMMAND_EVENTS = 1;
export const M6_MAX_SANDBOX_COMMAND_EVENTS = 1;
export const M6_MAX_ORDINARY_COMMAND_EVENTS = 5;
export const M6_MAX_ADVANCE_RESULT_EVENTS = M6_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND;
export const M6_LEDGER_MONTHLY_CAP = 468 + 16 + 20 + 20 + 4 + 4 + 8;
export const M6_LEDGER_MONTH_ZERO_CAP = 256;
export const M6_LEDGER_RETENTION_TAIL_CAP = M6_LEDGER_MONTHLY_CAP * 2;
export const M6_MAX_LEDGER_ENTRIES = M6_LEDGER_RETENTION_TAIL_CAP;
export const M6_MAX_ACCOUNTS = M6_MAX_SETTLEMENTS * 3 + M6_MAX_ACTIVE_CONTRACTS;

export const M6_EVENT_BUDGET_CLASSES = [
  ...M5_EVENT_BUDGET_CLASSES,
  'institution_monthly',
  'village_monthly',
  'knowledge_monthly',
  'nation_monthly',
  'war_monthly',
] as const;
export type M6BudgetClass = (typeof M6_EVENT_BUDGET_CLASSES)[number];

export const M6_EVENT_TYPES = [
  'world_upgraded',
  'institution_founded',
  'institution_role_changed',
  'institution_status_changed',
  'village_founded',
  'nation_formed',
  'nation_dissolved',
  'settlement_nation_changed',
  'nation_ruler_changed',
  'research_started',
  'research_cancelled',
  'knowledge_invented',
  'knowledge_transmitted',
  'knowledge_lost',
  'war_declared',
  'war_campaign_resolved',
  'war_supply_shortage',
  'war_ended',
] as const;

export const M6_ENTITY_KINDS = [
  'character', 'province', 'settlement', 'account', 'office', 'clan',
  'contract', 'delegation', 'nation', 'institution', 'knowledge', 'war', 'project',
] as const;
export type M6EntityKind = (typeof M6_ENTITY_KINDS)[number];
export type M6EntityRef = { kind: M6EntityKind; id: string };

export const M6_RESOURCE_IDS = [
  'shinobi-m3:resource-food',
  'shinobi-m3:resource-materials',
  'shinobi-m3:resource-currency',
] as const;

/** Frozen S1-S6 province placement (registry.ts M3 settlement order). */
export const M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID: Readonly<Record<string, string>> = Object.freeze({
  'shinobi-m3:settlement-s1': 'shinobi-m1:location-hidden-leaf',
  'shinobi-m3:settlement-s2': 'shinobi-m1:location-river-crossing',
  'shinobi-m3:settlement-s3': 'shinobi-m1:location-training-ground',
  'shinobi-m3:settlement-s4': 'shinobi-m3:province-p4',
  'shinobi-m3:settlement-s5': 'shinobi-m3:province-p5',
  'shinobi-m3:settlement-s6': 'shinobi-m3:province-p6',
});

// ---------------------------------------------------------------------------
// Strict event schemas (format 6)
// ---------------------------------------------------------------------------

const ID = z.string().min(1).max(64);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const MAX_EVENT_BYTES = 4_096;
const MONTH_INDEX = z.number().int().min(0).max(MAX_MONTH_INDEX);
const AMOUNT = z.number().int().min(0).max(1_000_000_000);
const POSITIVE_INT = z.number().int().min(1).max(1_000_000_000);
const NONNEGATIVE_SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const BLUEPRINT_ID = z.enum(CIVICS_BLUEPRINT_IDS);
const KNOWLEDGE_ID = z.enum(CIVICS_KNOWLEDGE_IDS);
const TRIGGER = z.enum(['player', 'emergence']);
const EVENT_INSTITUTION_STATUS = z.enum(['active', 'declining', 'dissolved']);

export const m6EntityRefSchema = z.object({
  kind: z.enum(M6_ENTITY_KINDS),
  id: ID,
}).strict();

const m6EventEnvelope = {
  eventFormatVersion: z.literal(M6_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: MONTH_INDEX,
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(m6EntityRefSchema).max(32),
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M6_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

type EnvelopeCheckEvent = {
  readonly budgetClass: M6BudgetClass;
  readonly commandExecutionId: string | null;
  readonly participants: readonly M6EntityRef[];
};

function canonicalRefs(refs: readonly M6EntityRef[]): M6EntityRef[] {
  const byKey = new Map<string, M6EntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function hasCanonicalParticipants(participants: readonly M6EntityRef[]): boolean {
  return participants.every((ref, index) => index === 0
    || compareStableIds(participants[index - 1]!.kind, ref.kind) < 0
    || (participants[index - 1]!.kind === ref.kind && compareStableIds(participants[index - 1]!.id, ref.id) < 0));
}

function hasExactRefs(participants: readonly M6EntityRef[], refs: readonly M6EntityRef[]): boolean {
  const expected = canonicalRefs(refs);
  return participants.length === expected.length
    && expected.every((ref, index) => participants[index]!.kind === ref.kind && participants[index]!.id === ref.id);
}

function ref(kind: M6EntityKind, id: string): M6EntityRef {
  return { kind, id };
}

function characterRef(id: string): M6EntityRef {
  return { kind: 'character', id };
}

function checkEnvelope(
  event: EnvelopeCheckEvent,
  context: z.RefinementCtx,
  allowedClasses: readonly M6BudgetClass[],
): void {
  if (!allowedClasses.includes(event.budgetClass)) {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: 'Invalid budget class for M6 event variant' });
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
      context.addIssue({ code: 'custom', message: 'Canonical M6 event exceeds 4,096 UTF-8 bytes' });
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'M6 event cannot be canonically serialized' });
  }
}

function m6Event<T extends z.ZodTypeAny, P extends z.ZodTypeAny>(
  type: T,
  payload: P,
  allowedClasses: readonly M6BudgetClass[],
) {
  return z.object({ ...m6EventEnvelope, type, payload }).strict().superRefine((event, context) => {
    checkEnvelope(event, context, allowedClasses);
  });
}

function sortedUniqueIds(max: number, min = 0) {
  return z.array(ID).min(min).max(max).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'IDs must be unique and sorted by stable ID',
  );
}

const warCostSchema = z.object({
  foodA: AMOUNT,
  matsA: AMOUNT,
  foodD: AMOUNT,
  matsD: AMOUNT,
  casualtiesA: AMOUNT,
  casualtiesD: AMOUNT,
}).strict();

const m6WorldUpgradedSchema = m6Event(
  z.literal('world_upgraded'),
  z.object({
    sourceWorldId: worldIdSchema,
    sourceEngineVersion: z.literal('0.7.0'),
    sourceSchemaVersion: z.literal(7),
    sourceArchiveFloorSequence: POSITIVE_INT,
    sourceLegacyEventsUnavailable: NONNEGATIVE_SAFE_INT,
    sourceHistoryDigest: z.string().regex(SHA256_HEX),
    targetEngineVersion: z.literal(M6_ENGINE_VERSION),
    targetSchemaVersion: z.literal(M6_SCHEMA_VERSION),
    targetOrigin: z.union([z.literal('new'), z.string().regex(/^migrated:[0-9a-f]{64}$/)]),
    targetContentVersion: z.literal(M6_CONTENT_PACK_VERSION),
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
  (event) => event.payload.targetOrigin === 'new'
    || event.payload.targetOrigin === `migrated:${event.payload.migrationId}`,
  { path: ['payload', 'targetOrigin'], message: 'Migrated origin must embed the migration ID' },
);

const m6InstitutionFoundedSchema = m6Event(
  z.literal('institution_founded'),
  z.object({
    institutionId: ID,
    blueprintId: BLUEPRINT_ID,
    settlementId: ID,
    founderCharacterId: actorIdSchema,
    trigger: TRIGGER,
    cost: z.object({ food: AMOUNT, materials: AMOUNT }).strict(),
  }).strict(),
  ['institution_monthly', 'public_command'],
).refine(
  (event) => (event.budgetClass === 'public_command') === (event.payload.trigger === 'player'),
  { path: ['payload', 'trigger'], message: 'Player institutions use public_command; emergence uses institution_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    characterRef(event.payload.founderCharacterId),
    ref('institution', event.payload.institutionId),
    ref('settlement', event.payload.settlementId),
  ]),
  { path: ['participants'], message: 'Participants must be the founder, institution and settlement exactly' },
);

const m6InstitutionRoleChangedSchema = m6Event(
  z.literal('institution_role_changed'),
  z.object({
    institutionId: ID,
    slotId: ID,
    previousHolderId: actorIdSchema.nullable(),
    holderId: actorIdSchema.nullable(),
    reason: z.enum(['assigned', 'holder_died', 'holder_unavailable']),
  }).strict(),
  ['institution_monthly', 'public_command'],
).refine(
  (event) => event.payload.previousHolderId !== event.payload.holderId,
  { path: ['payload', 'holderId'], message: 'A role change must change the holder' },
).refine(
  (event) => {
    const { previousHolderId, holderId, reason } = event.payload;
    if (reason === 'assigned') return holderId !== null;
    if (reason === 'holder_died') return previousHolderId !== null && holderId === null;
    return previousHolderId !== null;
  },
  { path: ['payload'], message: 'Role change reason must match the previous and new holders' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('institution', event.payload.institutionId),
    ...(event.payload.previousHolderId === null ? [] : [characterRef(event.payload.previousHolderId)]),
    ...(event.payload.holderId === null ? [] : [characterRef(event.payload.holderId)]),
  ]),
  { path: ['participants'], message: 'Participants must be the institution and any non-null holders exactly' },
);

const m6InstitutionStatusChangedSchema = m6Event(
  z.literal('institution_status_changed'),
  z.object({
    institutionId: ID,
    from: EVENT_INSTITUTION_STATUS,
    to: EVENT_INSTITUTION_STATUS,
    reason: z.enum(['upkeep_unpaid', 'recovered', 'roles_vacant', 'decline_timeout']),
  }).strict(),
  ['institution_monthly'],
).refine(
  (event) => event.payload.from !== event.payload.to,
  { path: ['payload', 'to'], message: 'A status change must change the status' },
).refine(
  (event) => {
    const { from, to, reason } = event.payload;
    if (reason === 'upkeep_unpaid') return from === 'active' && to === 'declining';
    if (reason === 'recovered') return from === 'declining' && to === 'active';
    if (reason === 'roles_vacant') return to === 'dissolved';
    return from === 'declining' && to === 'dissolved';
  },
  { path: ['payload'], message: 'Status change reason must match the transition' },
).refine(
  (event) => hasExactRefs(event.participants, [ref('institution', event.payload.institutionId)]),
  { path: ['participants'], message: 'The institution is the only participant' },
);

const m6VillageFoundedSchema = m6Event(
  z.literal('village_founded'),
  z.object({
    settlementId: ID,
    parentSettlementId: ID,
    provinceId: ID,
    governorCharacterId: actorIdSchema,
    officeId: ID,
    nationId: ID,
    migrants: POSITIVE_INT,
    transferred: z.object({ currency: AMOUNT, food: AMOUNT }).strict(),
    trigger: TRIGGER,
  }).strict(),
  ['village_monthly', 'public_command'],
).refine(
  (event) => event.payload.settlementId !== event.payload.parentSettlementId,
  { path: ['payload', 'parentSettlementId'], message: 'A village cannot be its own parent' },
).refine(
  (event) => event.payload.migrants === M6_FOUNDING_MIGRANTS
    && event.payload.transferred.currency === M6_FOUNDING_COST_CURRENCY
    && event.payload.transferred.food === M6_FOUNDING_COST_FOOD,
  { path: ['payload', 'migrants'], message: 'Village founding must transfer the frozen cost and migrants' },
).refine(
  (event) => (event.budgetClass === 'public_command') === (event.payload.trigger === 'player'),
  { path: ['payload', 'trigger'], message: 'Player village founding uses public_command; emergence uses village_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    characterRef(event.payload.governorCharacterId),
    ref('province', event.payload.provinceId),
    ref('settlement', event.payload.settlementId),
    ref('settlement', event.payload.parentSettlementId),
    ref('office', event.payload.officeId),
    ref('nation', event.payload.nationId),
  ]),
  { path: ['participants'], message: 'Participants must be the governor, province, both settlements, office and nation' },
);

const m6NationFormedSchema = m6Event(
  z.literal('nation_formed'),
  z.object({
    nationId: ID,
    capitalSettlementId: ID,
    rulingClanId: ID,
    memberSettlementIds: sortedUniqueIds(M6_MAX_SETTLEMENTS, 1),
    reason: z.enum(['initial', 'secession']),
  }).strict(),
  ['initialization', 'migration', 'nation_monthly'],
).refine(
  (event) => event.payload.memberSettlementIds.includes(event.payload.capitalSettlementId),
  { path: ['payload', 'capitalSettlementId'], message: 'A nation capital must be one of its members' },
).refine(
  (event) => event.payload.reason === 'initial'
    ? (event.budgetClass === 'initialization' || event.budgetClass === 'migration')
    : event.budgetClass === 'nation_monthly',
  { path: ['payload', 'reason'], message: 'Initial nations come from initialization/migration; secession from nation_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('nation', event.payload.nationId),
    ref('clan', event.payload.rulingClanId),
    ...event.payload.memberSettlementIds.map((id) => ref('settlement', id)),
  ]),
  { path: ['participants'], message: 'Participants must be the nation, ruling clan and member settlements' },
);

const m6NationDissolvedSchema = m6Event(
  z.literal('nation_dissolved'),
  z.object({
    nationId: ID,
    reason: z.enum(['no_settlements', 'annexed']),
  }).strict(),
  ['nation_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [ref('nation', event.payload.nationId)]),
  { path: ['participants'], message: 'The dissolved nation is the only participant' },
);

const m6SettlementNationChangedSchema = m6Event(
  z.literal('settlement_nation_changed'),
  z.object({
    settlementId: ID,
    fromNationId: ID.nullable(),
    toNationId: ID.nullable(),
    reason: z.enum(['founding', 'secession', 'conquest']),
  }).strict(),
  ['nation_monthly'],
).refine(
  (event) => event.payload.fromNationId !== event.payload.toNationId
    && (event.payload.fromNationId !== null || event.payload.toNationId !== null),
  { path: ['payload', 'toNationId'], message: 'Settlement ownership change must change nation membership' },
).refine(
  (event) => event.payload.reason !== 'founding' || event.payload.fromNationId === null,
  { path: ['payload', 'fromNationId'], message: 'Founding a village joins a nation from no nation' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('settlement', event.payload.settlementId),
    ...(event.payload.fromNationId === null ? [] : [ref('nation', event.payload.fromNationId)]),
    ...(event.payload.toNationId === null ? [] : [ref('nation', event.payload.toNationId)]),
  ]),
  { path: ['participants'], message: 'Participants must be the settlement and both non-null nations' },
);

const m6NationRulerChangedSchema = m6Event(
  z.literal('nation_ruler_changed'),
  z.object({
    nationId: ID,
    previousRulerId: actorIdSchema.nullable(),
    rulerId: actorIdSchema.nullable(),
  }).strict(),
  ['nation_monthly'],
).refine(
  (event) => event.payload.previousRulerId !== event.payload.rulerId,
  { path: ['payload', 'rulerId'], message: 'A ruler change must change the ruler' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('nation', event.payload.nationId),
    ...(event.payload.previousRulerId === null ? [] : [characterRef(event.payload.previousRulerId)]),
    ...(event.payload.rulerId === null ? [] : [characterRef(event.payload.rulerId)]),
  ]),
  { path: ['participants'], message: 'Participants must be the nation and any non-null rulers exactly' },
);

const m6ResearchStartedSchema = m6Event(
  z.literal('research_started'),
  z.object({
    projectId: ID,
    institutionId: ID,
    knowledgeId: KNOWLEDGE_ID,
    scholarIds: sortedUniqueIds(M6_MAX_KNOWLEDGE_CARRIERS, 1),
    trigger: TRIGGER,
  }).strict(),
  ['knowledge_monthly', 'public_command'],
).refine(
  (event) => (event.budgetClass === 'public_command') === (event.payload.trigger === 'player'),
  { path: ['payload', 'trigger'], message: 'Player research uses public_command; emergence uses knowledge_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('project', event.payload.projectId),
    ref('institution', event.payload.institutionId),
    ref('knowledge', event.payload.knowledgeId),
    ...event.payload.scholarIds.map(characterRef),
  ]),
  { path: ['participants'], message: 'Participants must be the project, institution, knowledge and scholars' },
);

const m6ResearchCancelledSchema = m6Event(
  z.literal('research_cancelled'),
  z.object({
    projectId: ID,
    reason: z.enum(['stalled', 'institution_dissolved', 'invented_elsewhere']),
  }).strict(),
  ['knowledge_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [ref('project', event.payload.projectId)]),
  { path: ['participants'], message: 'The cancelled project is the only participant' },
);

const m6KnowledgeInventedSchema = m6Event(
  z.literal('knowledge_invented'),
  z.object({
    knowledgeId: KNOWLEDGE_ID,
    origin: z.enum(['initial', 'research', 'reinvention']),
    inventorId: actorIdSchema.nullable(),
    projectId: ID.nullable(),
    carrierIds: sortedUniqueIds(M6_MAX_KNOWLEDGE_CARRIERS),
  }).strict(),
  ['initialization', 'migration', 'knowledge_monthly'],
).refine(
  (event) => {
    const { origin, inventorId, projectId } = event.payload;
    if (origin === 'initial') {
      return (event.budgetClass === 'initialization' || event.budgetClass === 'migration')
        && inventorId === null && projectId === null;
    }
    return event.budgetClass === 'knowledge_monthly' && inventorId !== null && projectId !== null;
  },
  { path: ['payload', 'origin'], message: 'Knowledge origin must match its budget class, inventor and project' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('knowledge', event.payload.knowledgeId),
    ...(event.payload.inventorId === null ? [] : [characterRef(event.payload.inventorId)]),
    ...(event.payload.projectId === null ? [] : [ref('project', event.payload.projectId)]),
    ...event.payload.carrierIds.map(characterRef),
  ]),
  { path: ['participants'], message: 'Participants must be the knowledge, inventor, project and carriers' },
);

const m6KnowledgeTransmittedSchema = m6Event(
  z.literal('knowledge_transmitted'),
  z.object({
    knowledgeId: KNOWLEDGE_ID,
    learnerId: actorIdSchema,
    teacherId: actorIdSchema.nullable(),
    via: z.enum(['teaching', 'academy']),
  }).strict(),
  ['knowledge_monthly'],
).refine(
  (event) => {
    const { via, teacherId, learnerId } = event.payload;
    if (teacherId !== null && teacherId === learnerId) return false;
    if (via === 'teaching') return teacherId !== null;
    return teacherId === null;
  },
  { path: ['payload', 'teacherId'], message: 'Teaching names a distinct teacher; academy transmission names none' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('knowledge', event.payload.knowledgeId),
    characterRef(event.payload.learnerId),
    ...(event.payload.teacherId === null ? [] : [characterRef(event.payload.teacherId)]),
  ]),
  { path: ['participants'], message: 'Participants must be the knowledge, learner and any teacher' },
);

const m6KnowledgeLostSchema = m6Event(
  z.literal('knowledge_lost'),
  z.object({
    knowledgeId: KNOWLEDGE_ID,
    reason: z.enum(['carriers_dead', 'archive_dissolved']),
  }).strict(),
  ['knowledge_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [ref('knowledge', event.payload.knowledgeId)]),
  { path: ['participants'], message: 'The lost knowledge is the only participant' },
);

const m6WarDeclaredSchema = m6Event(
  z.literal('war_declared'),
  z.object({
    warId: ID,
    aggressorNationId: ID,
    defenderNationId: ID,
    reason: z.enum(['player', 'border', 'legitimacy', 'famine']),
  }).strict(),
  ['war_monthly', 'public_command'],
).refine(
  (event) => event.payload.aggressorNationId !== event.payload.defenderNationId,
  { path: ['payload', 'defenderNationId'], message: 'A nation cannot declare war on itself' },
).refine(
  (event) => event.payload.reason === 'player'
    ? event.budgetClass === 'public_command'
    : event.budgetClass === 'war_monthly',
  { path: ['payload', 'reason'], message: 'Player declarations use public_command; NPC declarations use war_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('war', event.payload.warId),
    ref('nation', event.payload.aggressorNationId),
    ref('nation', event.payload.defenderNationId),
  ]),
  { path: ['participants'], message: 'Participants must be the war and both nations' },
);

const m6WarCampaignResolvedSchema = m6Event(
  z.literal('war_campaign_resolved'),
  z.object({
    warId: ID,
    advantageNationId: ID,
    frontSettlementId: ID,
    strengthA: POSITIVE_INT,
    strengthD: POSITIVE_INT,
    rollBP: z.number().int().min(0).max(10_000),
    casualtiesA: AMOUNT,
    casualtiesD: AMOUNT,
    scoreAfter: z.number().int().min(-M6_WAR_SCORE_LIMIT).max(M6_WAR_SCORE_LIMIT),
  }).strict(),
  ['war_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('war', event.payload.warId),
    ref('nation', event.payload.advantageNationId),
    ref('settlement', event.payload.frontSettlementId),
  ]),
  { path: ['participants'], message: 'Participants must be the war, advantaged nation and front settlement' },
);

const m6WarSupplyShortageSchema = m6Event(
  z.literal('war_supply_shortage'),
  z.object({
    warId: ID,
    nationId: ID,
    foodShort: z.boolean(),
    materialsShort: z.boolean(),
  }).strict(),
  ['war_monthly'],
).refine(
  (event) => event.payload.foodShort || event.payload.materialsShort,
  { path: ['payload'], message: 'A supply shortage must name at least one short resource' },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('war', event.payload.warId),
    ref('nation', event.payload.nationId),
  ]),
  { path: ['participants'], message: 'Participants must be the war and the short nation' },
);

const m6WarEndedSchema = m6Event(
  z.literal('war_ended'),
  z.object({
    warId: ID,
    outcome: z.enum(['victory', 'white_peace', 'exhaustion', 'collapse', 'annexed']),
    winnerNationId: ID.nullable(),
    transferredSettlementId: ID.nullable(),
    indemnityCurrency: AMOUNT,
    truceUntilMonthIndex: MONTH_INDEX,
    cost: warCostSchema,
  }).strict(),
  ['war_monthly', 'public_command'],
).refine(
  (event) => (event.budgetClass === 'public_command') === (event.payload.outcome === 'white_peace'),
  { path: ['payload', 'outcome'], message: 'White peace comes from public_command; other outcomes come from war_monthly' },
).refine(
  (event) => {
    const { outcome, winnerNationId, transferredSettlementId, indemnityCurrency } = event.payload;
    if (outcome === 'victory') {
      return winnerNationId !== null && transferredSettlementId !== null
        && indemnityCurrency <= M6_WAR_INDEMNITY_MAX;
    }
    if (outcome === 'annexed') {
      return winnerNationId !== null && transferredSettlementId === null
        && indemnityCurrency <= M6_WAR_INDEMNITY_MAX;
    }
    return winnerNationId === null && transferredSettlementId === null && indemnityCurrency === 0;
  },
  { path: ['payload'], message: 'War outcome must match its winner, transfer and indemnity fields' },
).refine(
  (event) => {
    const { outcome } = event.payload;
    const maxTruce = outcome === 'victory' || outcome === 'annexed'
      ? M6_TRUCE_MONTHS_VICTORY
      : M6_TRUCE_MONTHS_OTHER;
    return event.payload.truceUntilMonthIndex > event.monthIndex
      && event.payload.truceUntilMonthIndex <= event.monthIndex + maxTruce;
  },
  {
    path: ['payload', 'truceUntilMonthIndex'],
    message: 'A truce must end after the current month and within 24 months after a victory-class outcome (victory, annexed) or 12 months otherwise',
  },
).refine(
  (event) => hasExactRefs(event.participants, [
    ref('war', event.payload.warId),
    ...(event.payload.winnerNationId === null ? [] : [ref('nation', event.payload.winnerNationId)]),
    ...(event.payload.transferredSettlementId === null ? []
      : [ref('settlement', event.payload.transferredSettlementId)]),
  ]),
  { path: ['participants'], message: 'Participants must be the war, winner and transferred settlement' },
);

const m6DedicatedEventSchemas = [
  m6WorldUpgradedSchema,
  m6InstitutionFoundedSchema,
  m6InstitutionRoleChangedSchema,
  m6InstitutionStatusChangedSchema,
  m6VillageFoundedSchema,
  m6NationFormedSchema,
  m6NationDissolvedSchema,
  m6SettlementNationChangedSchema,
  m6NationRulerChangedSchema,
  m6ResearchStartedSchema,
  m6ResearchCancelledSchema,
  m6KnowledgeInventedSchema,
  m6KnowledgeTransmittedSchema,
  m6KnowledgeLostSchema,
  m6WarDeclaredSchema,
  m6WarCampaignResolvedSchema,
  m6WarSupplyShortageSchema,
  m6WarEndedSchema,
] as const;

const M6_DEDICATED_EVENT_TYPES = new Set<string>(M6_EVENT_TYPES);

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type M6BridgeEvent = DistributiveOmit<M5EmittedEvent, 'eventFormatVersion'>
  & { eventFormatVersion: typeof M6_EVENT_FORMAT_VERSION };

/**
 * Re-emits a frozen M5-emitted event under the v6 envelope (M6 design §7).
 * Dedicated M6 variants are rejected here so their strict schemas stay
 * authoritative; the bridged payload is validated by the frozen M5 schema.
 */
const m6BridgeVariantSchema = z.object({
  ...m6EventEnvelope,
  type: z.string().min(1).max(64),
  payload: z.unknown(),
}).strict().superRefine((event, context) => {
  checkEnvelope(event, context, M5_EVENT_BUDGET_CLASSES);
  if (M6_DEDICATED_EVENT_TYPES.has(event.type)) {
    context.addIssue({
      code: 'custom',
      path: ['type'],
      message: 'This v6 variant must use its dedicated strict schema',
    });
    return;
  }
  const bridged = m5EmittedEventSchema.safeParse({ ...event, eventFormatVersion: 5 });
  if (!bridged.success) {
    context.addIssue({
      code: 'custom',
      message: bridged.error.issues[0]?.message ?? 'M6 event is not a re-emitted frozen M5 strict variant',
    });
  }
}) as unknown as z.ZodType<M6BridgeEvent>;

const m6EmittedEventSchemaImpl = z.union([
  m6BridgeVariantSchema,
  ...m6DedicatedEventSchemas,
]);

export const m6EmittedEventSchema = m6EmittedEventSchemaImpl;
export type M6EmittedEvent = z.infer<typeof m6EmittedEventSchema>;

const m6ArchiveEventSchemaImpl = versionedArchiveUnion({
  original: z.union([
    m5ArchiveEventSchema,
    m6EmittedEventSchema,
  ]),
  emitted: m6EmittedEventSchema,
  eventFormatVersion: M6_EVENT_FORMAT_VERSION,
});

export const m6ArchiveEventSchema = m6ArchiveEventSchemaImpl;
export type M6ArchiveEvent = z.infer<typeof m6ArchiveEventSchema>;

// ---------------------------------------------------------------------------
// Strict civics state schema (design §4.1)
// ---------------------------------------------------------------------------

const civicsNationSchema = z.object({
  nationId: ID,
  capitalSettlementId: ID,
  memberSettlementIds: sortedUniqueIds(M6_MAX_SETTLEMENTS, 1),
  rulingClanId: ID,
  legitimacyBP: z.number().int().min(M6_MIN_LEGITIMACY_BP).max(M6_MAX_LEGITIMACY_BP),
  lastKnownRulerId: ID.nullable(),
  vacantMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
  foundedMonthIndex: MONTH_INDEX,
  lastSecessionMonthIndex: MONTH_INDEX.nullable(),
}).strict();

const civicsVillageSchema = z.object({
  settlementId: ID,
  serial: z.number().int().min(1).max(M6_MAX_VILLAGES),
  parentSettlementId: ID,
  provinceId: ID,
  officeId: ID,
  governorCharacterId: ID.nullable(),
  foundedMonthIndex: MONTH_INDEX,
}).strict();

const civicsInstitutionSchema = z.object({
  institutionId: ID,
  blueprintId: BLUEPRINT_ID,
  settlementId: ID,
  status: z.enum(CIVICS_INSTITUTION_STATUSES),
  foundedMonthIndex: MONTH_INDEX,
  roles: z.record(ID, ID.nullable()),
  unpaidMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
  vacantMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
  decliningMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

const civicsKnowledgeSchema = z.object({
  knowledgeId: KNOWLEDGE_ID,
  status: z.enum(CIVICS_KNOWLEDGE_STATUSES),
  inventedMonthIndex: MONTH_INDEX.nullable(),
  inventorId: ID.nullable(),
  carrierIds: sortedUniqueIds(M6_MAX_KNOWLEDGE_CARRIERS),
  archivedInInstitutionId: ID.nullable(),
}).strict();

const civicsResearchSchema = z.object({
  projectId: ID,
  institutionId: ID,
  knowledgeId: KNOWLEDGE_ID,
  startedMonthIndex: MONTH_INDEX,
  points: AMOUNT,
  stalledMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
  overshootMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

const civicsWarSchema = z.object({
  warId: ID,
  aggressorNationId: ID,
  defenderNationId: ID,
  declaredMonthIndex: MONTH_INDEX,
  score: z.number().int().min(-M6_WAR_SCORE_LIMIT).max(M6_WAR_SCORE_LIMIT),
  cost: warCostSchema,
  vacantMonthsA: z.number().int().min(0).max(MAX_MONTH_INDEX),
  vacantMonthsD: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

const civicsTruceSchema = z.object({
  nationIdLow: ID,
  nationIdHigh: ID,
  untilMonthIndex: MONTH_INDEX,
}).strict();

const civicsParentCooldownSchema = z.object({
  settlementId: ID,
  untilMonthIndex: MONTH_INDEX,
}).strict();

export const civicsStateSchema = z.object({
  nextNationSerial: POSITIVE_INT,
  nextInstitutionSerial: POSITIVE_INT,
  nextWarSerial: POSITIVE_INT,
  nextProjectSerial: POSITIVE_INT,
  nations: z.array(civicsNationSchema).max(M6_MAX_NATIONS),
  villages: z.array(civicsVillageSchema).max(M6_MAX_VILLAGES),
  institutions: z.array(civicsInstitutionSchema).max(M6_MAX_INSTITUTIONS),
  knowledge: z.array(civicsKnowledgeSchema).length(M6_MAX_KNOWLEDGE_ENTRIES),
  research: z.array(civicsResearchSchema).max(M6_MAX_RESEARCH_PROJECTS),
  wars: z.array(civicsWarSchema).max(M6_MAX_WARS),
  truces: z.array(civicsTruceSchema).max(M6_MAX_TRUCES),
  casualtiesTotal: AMOUNT,
  lastVillageFoundedMonthIndex: MONTH_INDEX.nullable(),
  parentCooldowns: z.array(civicsParentCooldownSchema).max(M6_MAX_SETTLEMENTS),
}).strict() satisfies z.ZodType<CivicsState>;

// ---------------------------------------------------------------------------
// Schema 8 world state object (extends frozen M5 shape; overrides the 6 bounds)
// ---------------------------------------------------------------------------

/**
 * The frozen M3 schema chain uses zod `.length(6)` for `politics.offices` and
 * `economy.settlements`; `.min/.max` would be additive on top of that exact
 * length check, so the M6 overrides rebuild fresh arrays from the same element
 * schemas with the 6..10 bound (design §2/§4.1).
 */
export const m6PoliticsSchema = m5PoliticsSchema.extend({
  offices: z.array(m5PoliticsSchema.shape.offices.element).min(M6_MIN_SETTLEMENTS).max(M6_MAX_SETTLEMENTS),
  memberships: z.array(m5PoliticsSchema.shape.memberships.element).max(M6_MAX_OFFICE_MEMBERSHIPS),
});

const m5EconomySchema = m5WorldStateObjectSchema.shape.economy;
const m6EconomySchema = m5EconomySchema.extend({
  settlements: z.array(m5EconomySchema.shape.settlements.element).min(M6_MIN_SETTLEMENTS).max(M6_MAX_SETTLEMENTS),
  accounts: z.array(m5EconomySchema.shape.accounts.element).max(M6_MAX_ACCOUNTS),
  ledger: z.array(m5EconomySchema.shape.ledger.element).max(M6_MAX_LEDGER_ENTRIES),
});

export const m6WorldStateObjectSchema = m5WorldStateObjectSchema.extend({
  schemaVersion: z.literal(M6_SCHEMA_VERSION),
  engineVersion: z.literal(M6_ENGINE_VERSION),
  events: z.array(m6ArchiveEventSchema).max(M6_MAX_EVENTS),
  politics: m6PoliticsSchema,
  economy: m6EconomySchema,
  currentMonthEventCount: z.number().int().min(0).max(M6_MONTH_EVENT_CAP),
  civics: civicsStateSchema,
});

export type M6WorldStateObject = z.infer<typeof m6WorldStateObjectSchema>;
export type M6WorldState = M6WorldStateObject;
