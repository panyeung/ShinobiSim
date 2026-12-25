import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { canonicalJson } from './hash';
import { compareStableIds, deriveStableId } from './ids';
import {
  M5_MAX_ACTIVE_CONTRACTS,
  M5_MAX_CLANS,
  M5_MAX_DELEGATIONS,
  M5_MAX_LIVING_CHARACTERS,
  M5_MAX_CHARACTER_RECORDS,
  m5WorldStateObjectSchema,
} from './m5Types';
import {
  M6_COMBAT_CAP,
  M6_CONTRACT_MONTHLY_CAP,
  M6_CAPTIVITY_CAP,
  M6_ECONOMY_MONTHLY_CAP,
  M6_ENGINE_VERSION,
  M6_ENTITY_KINDS,
  M6_EVENT_BUDGET_CLASSES,
  M6_EVENT_FORMAT_VERSION,
  M6_HEALTH_MONTHLY_CAP,
  M6_INHERITED_PIPELINE_CAP,
  M6_INSTITUTION_MONTHLY_CAP,
  M6_CLAN_LEADERSHIP_CAP,
  M6_KNOWLEDGE_MONTHLY_CAP,
  M6_MAX_ACCOUNTS,
  M6_MAX_CAPTIVITY_COMMAND_EVENTS,
  M6_MAX_EVENTS,
  M6_MAX_MIGRATION_EVENTS,
  M6_MAX_MONTHLY_CONTRACT_EVENTS,
  M6_MAX_ORDINARY_COMMAND_EVENTS,
  M6_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M6_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M6_MAX_PUBLIC_COMMAND_EVENTS,
  M6_MAX_SANDBOX_COMMAND_EVENTS,
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
  M6_NATION_MONTHLY_CAP,
  M6_PLAYER_ACTION_CAP,
  M6_POLITICS_MONTHLY_CAP,
  M6_PUBLIC_COMMAND_CAP,
  M6_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M6_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M6_SANDBOX_CAP,
  M6_VILLAGE_MONTHLY_CAP,
  M6_WAR_MONTHLY_CAP,
  civicsStateSchema,
  m6ArchiveEventSchema,
  m6EmittedEventSchema,
  m6PoliticsSchema,
  type M6EmittedEvent,
} from './m6Types';
import {
  MAX_MONTHS_PER_COMMAND,
  commandIdSchema,
  eventIdSchema,
  worldIdSchema,
} from './types';
import { versionedArchiveUnion } from './versionedEventUnion';
import {
  M7_ARTIFACT_CAPABILITIES,
  M7_ARTIFACT_HOLDER_KINDS,
  M7_ARTIFACT_STATUSES,
  M7_AWAKENED_END_REASONS,
  M7_AWAKENED_STATUSES,
  M7_CREATURE_GOAL_KINDS,
  M7_CREATURE_MEMORY_KINDS,
  M7_CREATURE_OBLIGATION_KINDS,
  M7_CREATURE_STATUSES,
  M7_PACT_KINDS,
  M7_PACT_TRIGGERS,
  M7_PATRON_KINDS,
  M7_PROVENANCE_KINDS,
  M7_PROVENANCE_REF_KINDS,
  M7_REALM_STATUSES,
  M7_RUIN_STATUSES,
  M7_TITHE_RESOURCE_IDS,
  type M7CreatureGoalKind,
} from '../supernatural/types';

export { M7_ARTIFACT_CAPABILITIES } from '../supernatural/types';

// ---------------------------------------------------------------------------
// Frozen version and storage identity contract (design §2.1)
// ---------------------------------------------------------------------------

export const M7_ENGINE_VERSION = '0.9.0';
export const M7_SCHEMA_VERSION = 9;
export const M7_EVENT_FORMAT_VERSION = 7;
export const M7_CONTENT_PACK_ID = 'shinobi-m7';
export const M7_CONTENT_VERSION = '1.0.0';
export const M7_CONTENT_PACK_VERSION = 'shinobi-m7@1.0.0';
export const M7_DURABLE_FORMAT_VERSION = 6;
export const M7_PORTABLE_HISTORY_FORMAT_VERSION = 6;
export const M7_PORTABLE_OUTER_FORMAT_VERSION = 1;
export const M7_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m7';
export const M7_INDEXEDDB_DATABASE_VERSION = 1;
export const M7_INDEXEDDB_OBJECT_STORE = 'm7Worlds';

// ---------------------------------------------------------------------------
// D32 capacity (renamed, unchanged) and supernatural scale contract (§3.1)
// ---------------------------------------------------------------------------

export const M7_MAX_CHARACTER_RECORDS = M5_MAX_CHARACTER_RECORDS;
export const M7_MAX_LIVING_CHARACTERS = M5_MAX_LIVING_CHARACTERS;
export const M7_MAX_CLANS = M5_MAX_CLANS;
export const M7_MAX_DELEGATIONS = M5_MAX_DELEGATIONS;
export const M7_MAX_ACTIVE_CONTRACTS = M5_MAX_ACTIVE_CONTRACTS;
export const M7_MAX_ACCOUNTS = M6_MAX_ACCOUNTS;

export const M7_RUIN_COUNT = 4;
export const M7_MAX_RUINS = 4;
export const M7_ARTIFACT_BLUEPRINT_COUNT = 8;
export const M7_MAX_ARTIFACTS = 8;
export const M7_MAX_ARTIFACTS_PER_CHARACTER = 3;
export const M7_INITIAL_ARTIFACT_COUNT = 4;
export const M7_CREATURE_SPECIES_COUNT = 4;
export const M7_INITIAL_CREATURES = 4;
export const M7_MAX_CREATURES = 4;
export const M7_CREATURE_MAX_GOALS = 2;
export const M7_CREATURE_MEMORY_CAP = 8;
export const M7_CREATURE_OBLIGATIONS_CAP = 4;
export const M7_PACT_KIND_COUNT = 4;
export const M7_MAX_ACTIVE_PACTS = 8;
export const M7_MAX_PACTS_PER_CHARACTER = 1;
export const M7_MAX_PACTS_PER_CREATURE = 2;
export const M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN = 2;
export const M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM = 2;
export const M7_PACT_MAX_TERM_MONTHS = 24;
export const M7_PACT_BREACH_LIMIT = 3;
export const M7_REALM_COUNT = 4;
export const M7_MAX_REALMS = 4;
export const M7_MAX_REALM_VISITORS = 1;
export const M7_REALM_MAX_STAY_MONTHS = 12;
export const M7_REALM_MAX_TRAP_MONTHS = 2;
export const M7_REALM_TRAP_BP = 1_500;
export const M7_REALM_TRIAL_BP = 5_000;
export const M7_REALM_TRIALS_TO_BLESSING = 3;
export const M7_REALM_MAX_FAILS = 3;
export const M7_REALM_ENTRY_COST_MATERIALS = 4;
export const M7_BREAKTHROUGH_PATHS = 3;
export const M7_MAX_AWAKENED_BEINGS = 6;
export const M7_MAX_AWAKENED_PER_CHARACTER = 1;
export const M7_BREAKTHROUGH_MONTHLY_CAP = 1;
export const M7_BREAKTHROUGH_BASE_BP = 800;
export const M7_TIER_BONUS_BP = 600;
export const M7_AWAKENED_DECAY_START_MONTHS = 60;
export const M7_AWAKENED_END_MONTHS = 120;
export const M7_ARTIFACT_MIN_BAND_BP = 300;
export const M7_ARTIFACT_MAX_BAND_BP = 600;
export const M7_PACT_GRANT_BP = 400;
export const M7_ESCALATION_CAP_BP = 2_800;
export const M7_NON_AWAKENED_CAP_BP = 2_200;
export const M7_ARTIFACT_PROVENANCE_CAP = 32;
export const M7_RUIN_MAX_EXPLORATIONS = 6;
export const M7_RUIN_EROSION_MONTHS = 120;
export const M7_RUIN_WOUND_VITALITY = 250;
export const M7_RUIN_APPROACH_BOLD_BP = 500;
export const M7_CREATURE_MAUL_BP = 1_500;
export const M7_CREATURE_MAUL_VITALITY = 300;
export const M7_CREATURE_GUARD_BP = 1_000;
export const M7_CREATURE_GOAL_MONTHS = 3;
export const M7_CONFRONT_BASE_BP = 5_000;
export const M7_CONFRONT_MIN_BP = 1_000;
export const M7_CONFRONT_MAX_BP = 9_000;

/** Frozen `T` tuning knobs (design §3.1): only these values may be re-tuned with a distribution report. */
export const M7_TUNABLE_KNOBS = Object.freeze({
  M7_REALM_TRAP_BP,
  M7_REALM_TRIAL_BP,
  M7_BREAKTHROUGH_BASE_BP,
  M7_CREATURE_MAUL_BP,
  M7_CREATURE_GOAL_MONTHS,
} as const);
export const M7_TUNABLE_KNOB_NAMES = Object.freeze([
  'M7_REALM_TRAP_BP',
  'M7_REALM_TRIAL_BP',
  'M7_BREAKTHROUGH_BASE_BP',
  'M7_CREATURE_MAUL_BP',
  'M7_CREATURE_GOAL_MONTHS',
] as const);

// ---------------------------------------------------------------------------
// Frozen event budget contract (design §6.2)
// ---------------------------------------------------------------------------

export const M7_MAX_PUBLIC_COMMAND_EXECUTIONS = M6_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M7_MAX_PUBLIC_COMMAND_EVENTS = M6_MAX_PUBLIC_COMMAND_EVENTS;
export const M7_MAX_MONTHLY_CONTRACT_EVENTS = M6_MAX_MONTHLY_CONTRACT_EVENTS;
export const M7_MAX_MIGRATION_EVENTS = M6_MAX_MIGRATION_EVENTS + 1 + 12;
export const M7_MAX_UNCLASSIFIED_LEGACY_EVENTS = 97;
export const M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M6_MAX_EVENTS;
export const M7_MAX_INITIALIZATION_EVENTS = 512 + 6 + 12;
export const M7_MONTH_ZERO_ENVELOPE = M7_MAX_INITIALIZATION_EVENTS + M7_MAX_PUBLIC_COMMAND_EXECUTIONS * 5;
export const M7_RUIN_MONTHLY_CAP = M7_RUIN_COUNT * 3;
export const M7_ARTIFACT_MONTHLY_CAP = M7_MAX_ARTIFACTS;
export const M7_CREATURE_MONTHLY_CAP = M7_MAX_CREATURES * 2;
export const M7_PACT_MONTHLY_CAP = M7_MAX_ACTIVE_PACTS * 3;
export const M7_REALM_MONTHLY_CAP = 4;
export const M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP = M7_BREAKTHROUGH_MONTHLY_CAP + M7_MAX_AWAKENED_BEINGS * 2;

export const M7_INHERITED_PIPELINE_CAP = M6_INHERITED_PIPELINE_CAP;
export const M7_ECONOMY_MONTHLY_CAP = M6_ECONOMY_MONTHLY_CAP;
export const M7_CONTRACT_MONTHLY_CAP = M6_CONTRACT_MONTHLY_CAP;
export const M7_POLITICS_MONTHLY_CAP = M6_POLITICS_MONTHLY_CAP;
export const M7_PUBLIC_COMMAND_CAP = M6_PUBLIC_COMMAND_CAP;
export const M7_PUBLIC_COMMAND_MONTH_ZERO_CAP = M6_PUBLIC_COMMAND_MONTH_ZERO_CAP;
export const M7_PUBLIC_COMMAND_ENCOUNTER_CAP = M6_PUBLIC_COMMAND_ENCOUNTER_CAP;
export const M7_COMBAT_CAP = M6_COMBAT_CAP;
export const M7_CAPTIVITY_CAP = M6_CAPTIVITY_CAP;
export const M7_HEALTH_MONTHLY_CAP = M6_HEALTH_MONTHLY_CAP;
export const M7_CLAN_LEADERSHIP_CAP = M6_CLAN_LEADERSHIP_CAP;
export const M7_SANDBOX_CAP = M6_SANDBOX_CAP;
export const M7_PLAYER_ACTION_CAP = M6_PLAYER_ACTION_CAP;
export const M7_INSTITUTION_MONTHLY_CAP = M6_INSTITUTION_MONTHLY_CAP;
export const M7_VILLAGE_MONTHLY_CAP = M6_VILLAGE_MONTHLY_CAP;
export const M7_KNOWLEDGE_MONTHLY_CAP = M6_KNOWLEDGE_MONTHLY_CAP;
export const M7_NATION_MONTHLY_CAP = M6_NATION_MONTHLY_CAP;
export const M7_WAR_MONTHLY_CAP = M6_WAR_MONTHLY_CAP;
export const M7_INDEPENDENT_CLASS_CAP_SUM = M7_INHERITED_PIPELINE_CAP + M7_ECONOMY_MONTHLY_CAP
  + M7_CONTRACT_MONTHLY_CAP + M7_POLITICS_MONTHLY_CAP + M7_PUBLIC_COMMAND_CAP
  + M7_COMBAT_CAP + M7_CAPTIVITY_CAP + M7_HEALTH_MONTHLY_CAP + M7_CLAN_LEADERSHIP_CAP
  + M7_SANDBOX_CAP + M7_PLAYER_ACTION_CAP + M7_INSTITUTION_MONTHLY_CAP
  + M7_VILLAGE_MONTHLY_CAP + M7_KNOWLEDGE_MONTHLY_CAP + M7_NATION_MONTHLY_CAP
  + M7_WAR_MONTHLY_CAP + M7_RUIN_MONTHLY_CAP + M7_ARTIFACT_MONTHLY_CAP
  + M7_CREATURE_MONTHLY_CAP + M7_PACT_MONTHLY_CAP + M7_REALM_MONTHLY_CAP
  + M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP;
export const M7_ENCOUNTER_MONTH_ENVELOPE = M7_INDEPENDENT_CLASS_CAP_SUM
  - M7_PUBLIC_COMMAND_CAP + M7_PUBLIC_COMMAND_ENCOUNTER_CAP;
export const M7_NO_ENCOUNTER_MONTH_ENVELOPE = M7_INDEPENDENT_CLASS_CAP_SUM - M7_COMBAT_CAP;
export const M7_MAX_EVENTS = M7_INDEPENDENT_CLASS_CAP_SUM + 32;
export const M7_MONTH_EVENT_CAP = M7_MAX_EVENTS;
export const M7_MAX_COMBAT_COMMAND_EVENTS = 22 + 7 + M7_POLITICS_MONTHLY_CAP
  + M7_MAX_ACTIVE_CONTRACTS * 2 + M7_MAX_LIVING_CHARACTERS + 4;
export const M7_MAX_CAPTIVITY_COMMAND_EVENTS = M6_MAX_CAPTIVITY_COMMAND_EVENTS;
export const M7_MAX_PLAYER_ACTION_COMMAND_EVENTS = M6_MAX_PLAYER_ACTION_COMMAND_EVENTS;
export const M7_MAX_SANDBOX_COMMAND_EVENTS = M6_MAX_SANDBOX_COMMAND_EVENTS;
export const M7_MAX_ORDINARY_COMMAND_EVENTS = M6_MAX_ORDINARY_COMMAND_EVENTS;
export const M7_MAX_ADVANCE_RESULT_EVENTS = M7_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND;
export const M7_LEDGER_MONTHLY_CAP = 540 + 8;
export const M7_LEDGER_MONTH_ZERO_CAP = 256;
export const M7_LEDGER_RETENTION_TAIL_CAP = M7_LEDGER_MONTHLY_CAP * 2;
export const M7_MAX_LEDGER_ENTRIES = M7_LEDGER_RETENTION_TAIL_CAP;

// ---------------------------------------------------------------------------
// Event catalog, entity kinds and ID derivation helpers
// ---------------------------------------------------------------------------

export const M7_EVENT_BUDGET_CLASSES = [
  ...M6_EVENT_BUDGET_CLASSES,
  'ruin_monthly',
  'artifact_monthly',
  'creature_monthly',
  'pact_monthly',
  'realm_monthly',
  'breakthrough_monthly',
] as const;
export type M7BudgetClass = (typeof M7_EVENT_BUDGET_CLASSES)[number];

export const M7_EVENT_TYPES = [
  'ruin_discovered',
  'ruin_opened',
  'ruin_explored',
  'ruin_collapsed',
  'artifact_recorded',
  'artifact_moved',
  'artifact_destroyed',
  'creature_sighted',
  'creature_goal_changed',
  'creature_encounter_resolved',
  'creature_died',
  'pact_formed',
  'pact_tithe_shortfall',
  'pact_breached',
  'pact_ended',
  'realm_gate_opened',
  'realm_entered',
  'realm_trial_resolved',
  'realm_trapped',
  'realm_exited',
  'breakthrough_achieved',
  'breakthrough_weakened',
  'breakthrough_ended',
] as const;
export type M7EventType = (typeof M7_EVENT_TYPES)[number];

export const M7_EVENT_BUDGET_CLASSES_BY_TYPE: Readonly<Record<M7EventType, readonly M7BudgetClass[]>> = Object.freeze({
  ruin_discovered: Object.freeze(['initialization', 'migration'] as const),
  ruin_opened: Object.freeze(['public_command'] as const),
  ruin_explored: Object.freeze(['public_command'] as const),
  ruin_collapsed: Object.freeze(['ruin_monthly'] as const),
  artifact_recorded: Object.freeze(['initialization', 'migration', 'public_command', 'realm_monthly'] as const),
  artifact_moved: Object.freeze(['public_command', 'artifact_monthly'] as const),
  artifact_destroyed: Object.freeze(['artifact_monthly'] as const),
  creature_sighted: Object.freeze(['initialization', 'migration'] as const),
  creature_goal_changed: Object.freeze(['creature_monthly'] as const),
  creature_encounter_resolved: Object.freeze(['creature_monthly', 'public_command'] as const),
  creature_died: Object.freeze(['public_command'] as const),
  pact_formed: Object.freeze(['public_command', 'pact_monthly'] as const),
  pact_tithe_shortfall: Object.freeze(['pact_monthly'] as const),
  pact_breached: Object.freeze(['public_command', 'pact_monthly'] as const),
  pact_ended: Object.freeze(['public_command', 'pact_monthly'] as const),
  realm_gate_opened: Object.freeze(['public_command'] as const),
  realm_entered: Object.freeze(['public_command'] as const),
  realm_trial_resolved: Object.freeze(['realm_monthly'] as const),
  realm_trapped: Object.freeze(['realm_monthly'] as const),
  realm_exited: Object.freeze(['public_command', 'realm_monthly'] as const),
  breakthrough_achieved: Object.freeze(['breakthrough_monthly'] as const),
  breakthrough_weakened: Object.freeze(['breakthrough_monthly'] as const),
  breakthrough_ended: Object.freeze(['breakthrough_monthly'] as const),
});

export const M7_ENTITY_KINDS = [
  ...M6_ENTITY_KINDS,
  'ruin',
  'artifact',
  'creature',
  'pact',
  'realm',
  'breakthrough',
] as const;
export type M7EntityKind = (typeof M7_ENTITY_KINDS)[number];
export type M7EntityRef = { kind: M7EntityKind; id: string };

/** Content-derived instance IDs (design §3.2-§3.6, §4.1). */
export function m7RuinId(blueprintId: string): string {
  return deriveStableId('ruin', blueprintId);
}
export function m7ArtifactId(blueprintId: string): string {
  return deriveStableId('artifact', blueprintId);
}
export function m7CreatureId(speciesId: string): string {
  return deriveStableId('creature', speciesId);
}
export function m7RealmId(blueprintId: string): string {
  return deriveStableId('realm', blueprintId);
}
export function m7GoalId(creatureId: string, startedMonthIndex: number, kind: M7CreatureGoalKind): string {
  return deriveStableId('goal', `${creatureId}|${startedMonthIndex}|${kind}`);
}
export function m7MemoryId(creatureId: string, monthIndex: number, index: number): string {
  return deriveStableId('memory', `${creatureId}|${monthIndex}|${index}`);
}

/** Frozen owner manifest (design §2.5, §9): path -> owner card and role. */
export interface M7OwnerFile {
  readonly path: string;
  readonly ownerCard: string;
  readonly role: 'coder' | 'orchestrator';
}

const coderOwner = (path: string, ownerCard: string): M7OwnerFile => ({ path, ownerCard, role: 'coder' });

export const M7_OWNER_FILES: readonly M7OwnerFile[] = Object.freeze([
  coderOwner('src/simulation/core/m7Types.ts', 'M7-C1'),
  coderOwner('src/simulation/core/m7Budget.ts', 'M7-C1'),
  coderOwner('src/simulation/core/m7Commands.ts', 'M7-C1'),
  coderOwner('src/simulation/core/m7State.ts', 'M7-C1'),
  coderOwner('src/simulation/supernatural/types.ts', 'M7-C1'),
  coderOwner('src/simulation/supernatural/streams.ts', 'M7-C1'),
  coderOwner('tests/unit/m7Contract.test.ts', 'M7-C1'),
  coderOwner('tests/unit/m7Budget.test.ts', 'M7-C1'),
  coderOwner('tests/unit/m7State.test.ts', 'M7-C1'),
  coderOwner('src/simulation/core/monthCore.ts', 'M7-C2'),
  coderOwner('src/simulation/core/m7WorldCreation.ts', 'M7-C2'),
  coderOwner('src/simulation/core/m7Content.ts', 'M7-C3'),
  coderOwner('src/simulation/supernatural/ruins.ts', 'M7-C4'),
  coderOwner('src/simulation/supernatural/artifacts.ts', 'M7-C4'),
  coderOwner('src/simulation/supernatural/creatures.ts', 'M7-C5'),
  coderOwner('src/simulation/supernatural/pacts.ts', 'M7-C6'),
  coderOwner('src/simulation/supernatural/realms.ts', 'M7-C7'),
  coderOwner('src/simulation/supernatural/breakthroughs.ts', 'M7-C8'),
  coderOwner('src/simulation/supernatural/power.ts', 'M7-C8'),
  coderOwner('src/simulation/supernatural/monthly.ts', 'M7-C9'),
  coderOwner('src/simulation/core/m7Engine.ts', 'M7-C9'),
  coderOwner('src/simulation/core/m7Queries.ts', 'M7-C9'),
  coderOwner('src/persistence/m7Archive.ts', 'M7-C10'),
  coderOwner('src/persistence/m7Migration.ts', 'M7-C10'),
  coderOwner('src/persistence/m7Store.ts', 'M7-C10'),
  coderOwner('src/workers/m7Protocol.ts', 'M7-C11'),
  coderOwner('src/workers/m7EngineService.ts', 'M7-C11'),
  coderOwner('src/workers/m7EngineClient.ts', 'M7-C11'),
  coderOwner('src/workers/m7EngineWorker.ts', 'M7-C11'),
  coderOwner('src/app/m7App.ts', 'M7-C14'),
  coderOwner('src/app/m7View.ts', 'M7-C14'),
  coderOwner('src/app/m7Localization.ts', 'M7-C14'),
  coderOwner('src/app/main.ts', 'M7-C14'),
]);

// ---------------------------------------------------------------------------
// Strict format-7 event schemas (design §6.1)
// ---------------------------------------------------------------------------

const ID = z.string().min(1).max(64);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const MAX_EVENT_BYTES = 4_096;
const MONTH_INDEX = z.number().int().min(0).max(MAX_MONTH_INDEX);
const POSITIVE_INT = z.number().int().min(1).max(1_000_000_000);
const NONNEGATIVE_SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const BP = z.number().int().min(0).max(10_000);
const VITALITY = z.number().int().min(0).max(1_000);
const PAYLOAD_REF = z.object({
  kind: z.enum(M7_PROVENANCE_REF_KINDS),
  id: ID.nullable(),
}).strict().refine(
  (entry) => (entry.kind === 'none') === (entry.id === null),
  { path: ['id'], message: 'A none reference must have a null id and every other reference must name an id' },
);

function payloadRefRefs(entry: { readonly kind: string; readonly id: string | null } | null): M7EntityRef[] {
  if (entry === null || entry.kind === 'none' || entry.id === null) return [];
  return [{ kind: entry.kind as M7EntityKind, id: entry.id }];
}

const m7EventEnvelope = {
  eventFormatVersion: z.literal(M7_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: MONTH_INDEX,
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(z.object({
    kind: z.enum(M7_ENTITY_KINDS),
    id: ID,
  }).strict()).max(32),
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M7_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

type EnvelopeCheckEvent = {
  readonly budgetClass: M7BudgetClass;
  readonly commandExecutionId: string | null;
  readonly participants: readonly M7EntityRef[];
};

function canonicalRefs(refs: readonly M7EntityRef[]): M7EntityRef[] {
  const byKey = new Map<string, M7EntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function hasCanonicalParticipants(participants: readonly M7EntityRef[]): boolean {
  return participants.every((item, index) => index === 0
    || compareStableIds(participants[index - 1]!.kind, item.kind) < 0
    || (participants[index - 1]!.kind === item.kind && compareStableIds(participants[index - 1]!.id, item.id) < 0));
}

function hasExactRefs(participants: readonly M7EntityRef[], refs: readonly M7EntityRef[]): boolean {
  const expected = canonicalRefs(refs);
  return participants.length === expected.length
    && expected.every((item, index) => participants[index]!.kind === item.kind && participants[index]!.id === item.id);
}

function entityRef(kind: M7EntityKind, id: string): M7EntityRef {
  return { kind, id };
}

function checkEnvelope(
  event: EnvelopeCheckEvent,
  context: z.RefinementCtx,
  allowedClasses: readonly M7BudgetClass[],
): void {
  if (!allowedClasses.includes(event.budgetClass)) {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: 'Invalid budget class for M7 event variant' });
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
      context.addIssue({ code: 'custom', message: 'Canonical M7 event exceeds 4,096 UTF-8 bytes' });
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'M7 event cannot be canonically serialized' });
  }
}

function m7Event<T extends z.ZodTypeAny, P extends z.ZodTypeAny>(
  type: T,
  payload: P,
  allowedClasses: readonly M7BudgetClass[],
) {
  return z.object({ ...m7EventEnvelope, type, payload }).strict().superRefine((event, context) => {
    checkEnvelope(event, context, allowedClasses);
  });
}

const m7WorldUpgradedSchema = m7Event(
  z.literal('world_upgraded'),
  z.object({
    sourceWorldId: worldIdSchema,
    sourceEngineVersion: z.literal(M6_ENGINE_VERSION),
    sourceSchemaVersion: z.literal(8),
    sourceArchiveFloorSequence: POSITIVE_INT,
    sourceLegacyEventsUnavailable: NONNEGATIVE_SAFE_INT,
    sourceHistoryDigest: z.string().regex(SHA256_HEX),
    targetEngineVersion: z.literal(M7_ENGINE_VERSION),
    targetSchemaVersion: z.literal(M7_SCHEMA_VERSION),
    targetOrigin: z.union([z.literal('new'), z.string().regex(/^migrated:[0-9a-f]{64}$/)]),
    targetContentVersion: z.literal(M7_CONTENT_PACK_VERSION),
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

const m7RuinDiscoveredSchema = m7Event(
  z.literal('ruin_discovered'),
  z.object({ ruinId: ID, blueprintId: ID, provinceId: ID }).strict(),
  ['initialization', 'migration'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('ruin', event.payload.ruinId),
    entityRef('province', event.payload.provinceId),
  ]),
  { path: ['participants'], message: 'Participants must be the discovered ruin and province' },
);

const m7RuinOpenedSchema = m7Event(
  z.literal('ruin_opened'),
  z.object({ ruinId: ID, provinceId: ID, explorerCharacterId: ID }).strict(),
  ['public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('ruin', event.payload.ruinId),
    entityRef('province', event.payload.provinceId),
    entityRef('character', event.payload.explorerCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the ruin, province and explorer' },
);

const m7RuinExploredSchema = m7Event(
  z.literal('ruin_explored'),
  z.object({
    ruinId: ID,
    explorerCharacterId: ID,
    approach: z.enum(['cautious', 'bold']),
    rollBP: BP,
    outcome: z.enum(['loot', 'lore', 'open', 'ward_strike']),
    vitalityAfter: VITALITY,
  }).strict(),
  ['public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('ruin', event.payload.ruinId),
    entityRef('character', event.payload.explorerCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the explored ruin and explorer' },
);

const m7RuinCollapsedSchema = m7Event(
  z.literal('ruin_collapsed'),
  z.object({
    ruinId: ID,
    provinceId: ID,
    // Frozen: collapse always emits separate artifact_destroyed events, so the
    // dedupe array stays empty (design §6.1 "二选一").
    destroyedArtifactIds: z.array(ID).max(0),
  }).strict(),
  ['ruin_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('ruin', event.payload.ruinId),
    entityRef('province', event.payload.provinceId),
  ]),
  { path: ['participants'], message: 'Participants must be the collapsed ruin and province' },
);

const m7ArtifactRecordedSchema = m7Event(
  z.literal('artifact_recorded'),
  z.object({
    artifactId: ID,
    blueprintId: ID,
    origin: z.enum(['initial', 'ruin_loot', 'realm_blessing']),
    holderRef: PAYLOAD_REF,
    bandBP: z.number().int().min(M7_ARTIFACT_MIN_BAND_BP).max(M7_ARTIFACT_MAX_BAND_BP),
    capability: z.enum(M7_ARTIFACT_CAPABILITIES),
  }).strict(),
  ['initialization', 'migration', 'public_command', 'realm_monthly'],
).refine(
  (event) => {
    if (event.payload.origin === 'initial') {
      return event.budgetClass === 'initialization' || event.budgetClass === 'migration';
    }
    return event.budgetClass === (event.payload.origin === 'ruin_loot' ? 'public_command' : 'realm_monthly');
  },
  { path: ['payload', 'origin'], message: 'Artifact origin must match its budget class' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('artifact', event.payload.artifactId),
    ...payloadRefRefs(event.payload.holderRef),
  ]),
  { path: ['participants'], message: 'Participants must be the artifact and its non-none holder' },
);

const m7ArtifactMovedSchema = m7Event(
  z.literal('artifact_moved'),
  z.object({
    artifactId: ID,
    fromRef: PAYLOAD_REF,
    toRef: PAYLOAD_REF,
    reason: z.enum(['inherited', 'gifted', 'lost']),
  }).strict(),
  ['public_command', 'artifact_monthly'],
).refine(
  (event) => event.payload.reason === 'gifted'
    ? event.budgetClass === 'public_command'
    : event.budgetClass === 'artifact_monthly',
  { path: ['payload', 'reason'], message: 'Gifted artifacts use public_command; inherited/lost use artifact_monthly' },
).refine(
  (event) => event.payload.fromRef.kind !== event.payload.toRef.kind
    || event.payload.fromRef.id !== event.payload.toRef.id,
  { path: ['payload', 'toRef'], message: 'An artifact move must change its holder' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('artifact', event.payload.artifactId),
    ...payloadRefRefs(event.payload.fromRef),
    ...payloadRefRefs(event.payload.toRef),
  ]),
  { path: ['participants'], message: 'Participants must be the artifact and both non-none holders' },
);

const m7ArtifactDestroyedSchema = m7Event(
  z.literal('artifact_destroyed'),
  z.object({ artifactId: ID, reason: z.literal('ruin_collapsed') }).strict(),
  ['artifact_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [entityRef('artifact', event.payload.artifactId)]),
  { path: ['participants'], message: 'The destroyed artifact is the only participant' },
);

const m7CreatureSightedSchema = m7Event(
  z.literal('creature_sighted'),
  z.object({ creatureId: ID, speciesId: ID, provinceId: ID }).strict(),
  ['initialization', 'migration'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('creature', event.payload.creatureId),
    entityRef('province', event.payload.provinceId),
  ]),
  { path: ['participants'], message: 'Participants must be the creature and province' },
);

const m7CreatureGoalChangedSchema = m7Event(
  z.literal('creature_goal_changed'),
  z.object({
    creatureId: ID,
    fromKind: z.enum(M7_CREATURE_GOAL_KINDS),
    toKind: z.enum(M7_CREATURE_GOAL_KINDS),
    reason: z.enum(['decided', 'cooldown', 'expired', 'encounter']),
  }).strict(),
  ['creature_monthly'],
).refine(
  (event) => event.payload.fromKind !== event.payload.toKind,
  { path: ['payload', 'toKind'], message: 'A goal change must change the goal kind' },
).refine(
  (event) => hasExactRefs(event.participants, [entityRef('creature', event.payload.creatureId)]),
  { path: ['participants'], message: 'The creature is the only participant' },
);

const m7CreatureEncounterResolvedSchema = m7Event(
  z.literal('creature_encounter_resolved'),
  z.object({
    creatureId: ID,
    characterId: ID,
    source: z.enum(['hunt', 'confront']),
    approach: z.enum(['hunt', 'drive_off', 'slay']),
    outcome: z.enum(['mauled', 'sighted', 'driven_off']),
    vitalityAfter: VITALITY,
  }).strict(),
  ['creature_monthly', 'public_command'],
).refine(
  (event) => event.payload.source === 'hunt'
    ? event.budgetClass === 'creature_monthly'
      && event.payload.approach === 'hunt'
      && (event.payload.outcome === 'mauled' || event.payload.outcome === 'sighted')
    : event.budgetClass === 'public_command'
      && (event.payload.approach === 'drive_off' || event.payload.approach === 'slay')
      && (event.payload.outcome === 'mauled' || event.payload.outcome === 'driven_off'),
  { path: ['payload'], message: 'Encounter source, budget class, approach and outcome must agree' },
).refine(
  (event) => !(event.payload.approach === 'slay' && event.payload.outcome === 'driven_off'),
  { path: ['payload', 'outcome'], message: 'A slay success emits creature_died instead of driven_off' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('creature', event.payload.creatureId),
    entityRef('character', event.payload.characterId),
  ]),
  { path: ['participants'], message: 'Participants must be the creature and character' },
);

const m7CreatureDiedSchema = m7Event(
  z.literal('creature_died'),
  z.object({ creatureId: ID, killerCharacterId: ID, approach: z.literal('slay') }).strict(),
  ['public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('creature', event.payload.creatureId),
    entityRef('character', event.payload.killerCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the creature and killer' },
);

const m7PactFormedSchema = m7Event(
  z.literal('pact_formed'),
  z.object({
    pactId: ID,
    kind: z.enum(M7_PACT_KINDS),
    patronRef: z.object({ kind: z.enum(M7_PATRON_KINDS), id: ID }).strict(),
    partnerCharacterId: ID,
    settlementId: ID,
    titheResourceId: z.enum(M7_TITHE_RESOURCE_IDS),
    titheAmount: z.number().int().min(1).max(4),
    termMonths: z.number().int().min(1).max(M7_PACT_MAX_TERM_MONTHS),
    trigger: z.enum(M7_PACT_TRIGGERS),
  }).strict(),
  ['public_command', 'pact_monthly'],
).refine(
  (event) => (event.budgetClass === 'public_command') === (event.payload.trigger === 'player'),
  { path: ['payload', 'trigger'], message: 'Player pacts use public_command; NPC pacts use pact_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('pact', event.payload.pactId),
    entityRef(event.payload.patronRef.kind, event.payload.patronRef.id),
    entityRef('character', event.payload.partnerCharacterId),
    entityRef('settlement', event.payload.settlementId),
  ]),
  { path: ['participants'], message: 'Participants must be the pact, patron, partner and settlement' },
);

const m7PactTitheShortfallSchema = m7Event(
  z.literal('pact_tithe_shortfall'),
  z.object({
    pactId: ID,
    settlementId: ID,
    resourceId: z.enum(M7_TITHE_RESOURCE_IDS),
    required: z.number().int().min(1).max(4),
    available: z.number().int().min(0).max(1_000_000_000),
    breachCount: z.number().int().min(1).max(M7_PACT_BREACH_LIMIT),
  }).strict(),
  ['pact_monthly'],
).refine(
  (event) => event.payload.available < event.payload.required,
  { path: ['payload', 'available'], message: 'A tithe shortfall requires available below required' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('pact', event.payload.pactId),
    entityRef('settlement', event.payload.settlementId),
  ]),
  { path: ['participants'], message: 'Participants must be the pact and settlement' },
);

const m7PactBreachedSchema = m7Event(
  z.literal('pact_breached'),
  z.object({
    pactId: ID,
    reason: z.enum(['tithe_shortfall', 'partner_break']),
    breachCount: z.number().int().min(1).max(M7_PACT_BREACH_LIMIT),
  }).strict(),
  ['public_command', 'pact_monthly'],
).refine(
  (event) => event.payload.reason === 'partner_break'
    ? event.budgetClass === 'public_command'
    : event.budgetClass === 'pact_monthly',
  { path: ['payload', 'reason'], message: 'Partner break uses public_command; tithe shortfall uses pact_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [entityRef('pact', event.payload.pactId)]),
  { path: ['participants'], message: 'The breached pact is the only participant' },
);

const m7PactEndedSchema = m7Event(
  z.literal('pact_ended'),
  z.object({
    pactId: ID,
    reason: z.enum(['fulfilled', 'broken', 'partner_died']),
    endedMonthIndex: MONTH_INDEX,
  }).strict(),
  ['public_command', 'pact_monthly'],
).refine(
  (event) => event.budgetClass === 'public_command'
    ? event.payload.reason === 'broken'
    : event.payload.reason !== 'broken' || event.payload.reason === 'broken',
  { path: ['payload', 'reason'], message: 'Only broken pacts may end through the public_command surface' },
).refine(
  (event) => hasExactRefs(event.participants, [entityRef('pact', event.payload.pactId)]),
  { path: ['participants'], message: 'The ended pact is the only participant' },
);

const m7RealmGateOpenedSchema = m7Event(
  z.literal('realm_gate_opened'),
  z.object({ realmId: ID, gateRuinId: ID, provinceId: ID }).strict(),
  ['public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('realm', event.payload.realmId),
    entityRef('ruin', event.payload.gateRuinId),
    entityRef('province', event.payload.provinceId),
  ]),
  { path: ['participants'], message: 'Participants must be the realm, gate ruin and province' },
);

const m7RealmEnteredSchema = m7Event(
  z.literal('realm_entered'),
  z.object({
    realmId: ID,
    visitorCharacterId: ID,
    settlementId: ID,
    costMaterials: z.literal(M7_REALM_ENTRY_COST_MATERIALS),
  }).strict(),
  ['public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('realm', event.payload.realmId),
    entityRef('settlement', event.payload.settlementId),
    entityRef('character', event.payload.visitorCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the realm, settlement and visitor' },
);

const m7RealmTrialResolvedSchema = m7Event(
  z.literal('realm_trial_resolved'),
  z.object({
    realmId: ID,
    visitorCharacterId: ID,
    outcome: z.enum(['passed', 'failed', 'blessing']),
    trialPasses: z.number().int().min(0).max(M7_REALM_TRIALS_TO_BLESSING),
    fails: z.number().int().min(0).max(M7_REALM_MAX_FAILS),
  }).strict(),
  ['realm_monthly'],
).refine(
  (event) => event.payload.outcome !== 'blessing' || event.payload.trialPasses === M7_REALM_TRIALS_TO_BLESSING,
  { path: ['payload', 'outcome'], message: 'A blessing outcome requires the third trial pass' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('realm', event.payload.realmId),
    entityRef('character', event.payload.visitorCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the realm and visitor' },
);

const m7RealmTrappedSchema = m7Event(
  z.literal('realm_trapped'),
  z.object({
    realmId: ID,
    visitorCharacterId: ID,
    trapMonths: z.number().int().min(1).max(M7_REALM_MAX_TRAP_MONTHS),
  }).strict(),
  ['realm_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('realm', event.payload.realmId),
    entityRef('character', event.payload.visitorCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the realm and visitor' },
);

const m7RealmExitedSchema = m7Event(
  z.literal('realm_exited'),
  z.object({
    realmId: ID,
    visitorCharacterId: ID,
    reason: z.enum(['player', 'timeout', 'ejected', 'visitor_died']),
  }).strict(),
  ['public_command', 'realm_monthly'],
).refine(
  (event) => event.payload.reason === 'player'
    ? event.budgetClass === 'public_command'
    : event.budgetClass === 'realm_monthly',
  { path: ['payload', 'reason'], message: 'Player exits use public_command; forced exits use realm_monthly' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('realm', event.payload.realmId),
    entityRef('character', event.payload.visitorCharacterId),
  ]),
  { path: ['participants'], message: 'Participants must be the realm and visitor' },
);

const m7BreakthroughAchievedSchema = m7Event(
  z.literal('breakthrough_achieved'),
  z.object({
    breakthroughId: ID,
    characterId: ID,
    pathId: ID,
    achievedMonthIndex: MONTH_INDEX,
  }).strict(),
  ['breakthrough_monthly'],
).refine(
  (event) => event.monthIndex === event.payload.achievedMonthIndex,
  { path: ['payload', 'achievedMonthIndex'], message: 'Achievement month must match the event month' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('breakthrough', event.payload.breakthroughId),
    entityRef('character', event.payload.characterId),
  ]),
  { path: ['participants'], message: 'Participants must be the breakthrough and character' },
);

const m7BreakthroughWeakenedSchema = m7Event(
  z.literal('breakthrough_weakened'),
  z.object({
    breakthroughId: ID,
    characterId: ID,
    wearMonths: z.literal(M7_AWAKENED_DECAY_START_MONTHS),
    effectiveTierBP: z.literal(0),
  }).strict(),
  ['breakthrough_monthly'],
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('breakthrough', event.payload.breakthroughId),
    entityRef('character', event.payload.characterId),
  ]),
  { path: ['participants'], message: 'Participants must be the breakthrough and character' },
);

const m7BreakthroughEndedSchema = m7Event(
  z.literal('breakthrough_ended'),
  z.object({
    breakthroughId: ID,
    characterId: ID,
    reason: z.enum(M7_AWAKENED_END_REASONS),
    endedMonthIndex: MONTH_INDEX,
  }).strict(),
  ['breakthrough_monthly'],
).refine(
  (event) => event.monthIndex === event.payload.endedMonthIndex,
  { path: ['payload', 'endedMonthIndex'], message: 'End month must match the event month' },
).refine(
  (event) => hasExactRefs(event.participants, [
    entityRef('breakthrough', event.payload.breakthroughId),
    entityRef('character', event.payload.characterId),
  ]),
  { path: ['participants'], message: 'Participants must be the breakthrough and character' },
);

const m7DedicatedEventSchemas = [
  m7WorldUpgradedSchema,
  m7RuinDiscoveredSchema,
  m7RuinOpenedSchema,
  m7RuinExploredSchema,
  m7RuinCollapsedSchema,
  m7ArtifactRecordedSchema,
  m7ArtifactMovedSchema,
  m7ArtifactDestroyedSchema,
  m7CreatureSightedSchema,
  m7CreatureGoalChangedSchema,
  m7CreatureEncounterResolvedSchema,
  m7CreatureDiedSchema,
  m7PactFormedSchema,
  m7PactTitheShortfallSchema,
  m7PactBreachedSchema,
  m7PactEndedSchema,
  m7RealmGateOpenedSchema,
  m7RealmEnteredSchema,
  m7RealmTrialResolvedSchema,
  m7RealmTrappedSchema,
  m7RealmExitedSchema,
  m7BreakthroughAchievedSchema,
  m7BreakthroughWeakenedSchema,
  m7BreakthroughEndedSchema,
] as const;

const M7_DEDICATED_EVENT_TYPES = new Set<string>(['world_upgraded', ...M7_EVENT_TYPES]);

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type M7BridgeEvent = DistributiveOmit<M6EmittedEvent, 'eventFormatVersion'>
  & { eventFormatVersion: typeof M7_EVENT_FORMAT_VERSION };

/**
 * Re-emits a frozen M1–M6 event under the v7 envelope (design §6.1). The
 * bridged event is validated by the frozen M6 emitted schema with its v6
 * format literal; dedicated M7 types are rejected so their strict schemas
 * stay authoritative.
 */
const m7BridgeVariantSchema = z.object({
  ...m7EventEnvelope,
  type: z.string().min(1).max(64),
  payload: z.unknown(),
}).strict().superRefine((event, context) => {
  checkEnvelope(event, context, M6_EVENT_BUDGET_CLASSES);
  if (M7_DEDICATED_EVENT_TYPES.has(event.type)) {
    context.addIssue({
      code: 'custom',
      path: ['type'],
      message: 'This v7 variant must use its dedicated strict schema',
    });
    return;
  }
  const bridged = m6EmittedEventSchema.safeParse({ ...event, eventFormatVersion: M6_EVENT_FORMAT_VERSION });
  if (!bridged.success) {
    context.addIssue({
      code: 'custom',
      message: bridged.error.issues[0]?.message ?? 'M7 event is not a re-emitted frozen M6 strict variant',
    });
  }
}) as unknown as z.ZodType<M7BridgeEvent>;

const m7EmittedEventSchemaImpl = z.union([
  m7BridgeVariantSchema,
  ...m7DedicatedEventSchemas,
]);

export const m7EmittedEventSchema = m7EmittedEventSchemaImpl;
export type M7EmittedEvent = z.infer<typeof m7EmittedEventSchema>;

const m7ArchiveEventSchemaImpl = versionedArchiveUnion({
  original: z.union([
    m6ArchiveEventSchema,
    m7EmittedEventSchema,
  ]),
  emitted: m7EmittedEventSchema,
  eventFormatVersion: M7_EVENT_FORMAT_VERSION,
});

export const m7ArchiveEventSchema = m7ArchiveEventSchemaImpl;
export type M7ArchiveEvent = z.infer<typeof m7ArchiveEventSchema>;

// ---------------------------------------------------------------------------
// Strict supernatural state slice (design §4.1)
// ---------------------------------------------------------------------------

const serialSchema = z.number().int().min(1).max(1_000_000_000);

const supernaturalRefSchema = z.object({
  kind: z.enum(M7_ARTIFACT_HOLDER_KINDS),
  id: ID.nullable(),
}).strict().refine(
  (entry) => (entry.kind === 'none') === (entry.id === null),
  { path: ['id'], message: 'A none reference must have a null id and every other holder must name an id' },
);

const ruinStateSchema = z.object({
  ruinId: ID,
  blueprintId: ID,
  provinceId: ID,
  status: z.enum(M7_RUIN_STATUSES),
  wardBroken: z.boolean(),
  explorationCount: z.number().int().min(0).max(M7_RUIN_MAX_EXPLORATIONS),
  erosionMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
  heldArtifactId: ID.nullable(),
  remainingRelicBlueprintId: ID.nullable(),
}).strict();

const provenanceEntrySchema = z.object({
  monthIndex: MONTH_INDEX,
  eventId: eventIdSchema,
  kind: z.enum(M7_PROVENANCE_KINDS),
  fromRef: PAYLOAD_REF,
  toRef: PAYLOAD_REF,
}).strict();

const artifactStateSchema = z.object({
  artifactId: ID,
  blueprintId: ID,
  status: z.enum(M7_ARTIFACT_STATUSES),
  holder: supernaturalRefSchema,
  provenance: z.array(provenanceEntrySchema).min(1).max(M7_ARTIFACT_PROVENANCE_CAP),
}).strict();

const creatureGoalSchema = z.object({
  goalId: ID,
  kind: z.enum(M7_CREATURE_GOAL_KINDS),
  targetRef: supernaturalRefSchema.nullable(),
  startedMonthIndex: MONTH_INDEX,
  expiresMonthIndex: MONTH_INDEX.nullable(),
}).strict();

const creatureMemorySchema = z.object({
  memoryId: ID,
  monthIndex: MONTH_INDEX,
  kind: z.enum(M7_CREATURE_MEMORY_KINDS),
  characterId: ID.nullable(),
  settlementId: ID.nullable(),
}).strict();

const creatureObligationSchema = z.object({
  pactId: ID,
  kind: z.enum(M7_CREATURE_OBLIGATION_KINDS),
  dueMonthIndex: MONTH_INDEX.nullable(),
}).strict();

const creatureStateSchema = z.object({
  creatureId: ID,
  speciesId: ID,
  provinceId: ID,
  status: z.enum(M7_CREATURE_STATUSES),
  goals: z.array(creatureGoalSchema).max(M7_CREATURE_MAX_GOALS),
  memory: z.array(creatureMemorySchema).max(M7_CREATURE_MEMORY_CAP),
  obligations: z.array(creatureObligationSchema).max(M7_CREATURE_OBLIGATIONS_CAP),
  cooldownUntilMonthIndex: MONTH_INDEX.nullable(),
}).strict();

const pactStateSchema = z.object({
  pactId: ID,
  kind: z.enum(M7_PACT_KINDS),
  patronRef: z.object({ kind: z.enum(M7_PATRON_KINDS), id: ID }).strict(),
  partnerCharacterId: ID,
  settlementId: ID,
  titheResourceId: z.enum(M7_TITHE_RESOURCE_IDS),
  titheAmount: z.number().int().min(1).max(4),
  startedMonthIndex: MONTH_INDEX,
  termMonths: z.number().int().min(1).max(M7_PACT_MAX_TERM_MONTHS),
  breachCount: z.number().int().min(0).max(M7_PACT_BREACH_LIMIT),
  trigger: z.enum(M7_PACT_TRIGGERS),
}).strict();

const realmStateSchema = z.object({
  realmId: ID,
  blueprintId: ID,
  gateRuinId: ID,
  realmLocationId: ID,
  status: z.enum(M7_REALM_STATUSES),
  visitorCharacterId: ID.nullable(),
  enteredMonthIndex: MONTH_INDEX.nullable(),
  monthsInside: z.number().int().min(0).max(M7_REALM_MAX_STAY_MONTHS),
  trapMonths: z.number().int().min(0).max(M7_REALM_MAX_TRAP_MONTHS),
  trialPasses: z.number().int().min(0).max(M7_REALM_TRIALS_TO_BLESSING),
  fails: z.number().int().min(0).max(M7_REALM_MAX_FAILS),
  hiddenRelicBlueprintId: ID.nullable(),
}).strict();

const awakenedStateSchema = z.object({
  breakthroughId: ID,
  characterId: ID,
  pathId: ID,
  tier: z.literal(1),
  achievedMonthIndex: MONTH_INDEX,
  wearMonths: z.number().int().min(0).max(MAX_MONTH_INDEX),
  status: z.enum(M7_AWAKENED_STATUSES),
  endedMonthIndex: MONTH_INDEX.nullable(),
  endReason: z.enum(M7_AWAKENED_END_REASONS).nullable(),
}).strict();

export const m7SupernaturalSchema = z.object({
  nextPactSerial: serialSchema,
  nextBreakthroughSerial: serialSchema,
  ruins: z.array(ruinStateSchema).max(M7_MAX_RUINS),
  artifacts: z.array(artifactStateSchema).max(M7_MAX_ARTIFACTS),
  creatures: z.array(creatureStateSchema).max(M7_MAX_CREATURES),
  pacts: z.array(pactStateSchema).max(M7_MAX_ACTIVE_PACTS),
  realms: z.array(realmStateSchema).max(M7_MAX_REALMS),
  awakened: z.array(awakenedStateSchema).max(M7_MAX_AWAKENED_BEINGS),
}).strict();

// ---------------------------------------------------------------------------
// Schema 9 world state object (extends the frozen M5 shape; M6 bounds stay)
// ---------------------------------------------------------------------------

const m5EconomySchema = m5WorldStateObjectSchema.shape.economy;
const m7EconomySchema = m5EconomySchema.extend({
  settlements: z.array(m5EconomySchema.shape.settlements.element).min(M6_MIN_SETTLEMENTS).max(M6_MAX_SETTLEMENTS),
  accounts: z.array(m5EconomySchema.shape.accounts.element).max(M7_MAX_ACCOUNTS),
  ledger: z.array(m5EconomySchema.shape.ledger.element).max(M7_MAX_LEDGER_ENTRIES),
});

export const m7WorldStateObjectSchema = m5WorldStateObjectSchema.extend({
  schemaVersion: z.literal(M7_SCHEMA_VERSION),
  engineVersion: z.literal(M7_ENGINE_VERSION),
  events: z.array(m7ArchiveEventSchema).max(M7_MAX_EVENTS),
  politics: m6PoliticsSchema,
  economy: m7EconomySchema,
  currentMonthEventCount: z.number().int().min(0).max(M7_MONTH_EVENT_CAP),
  civics: civicsStateSchema,
  supernatural: m7SupernaturalSchema,
}).strict();

export type M7WorldStateObject = z.infer<typeof m7WorldStateObjectSchema>;
export type M7WorldState = M7WorldStateObject;
