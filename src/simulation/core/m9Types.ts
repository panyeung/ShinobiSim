import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { canonicalJson } from './hash';
import { compareStableIds } from './ids';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_BUDGET_CLASSES_BY_TYPE,
  M8_EVENT_FORMAT_VERSION,
  M8_EVENT_TYPES,
  M8_ENTITY_KINDS,
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_KINDS,
  M8_MAX_ACCOUNTS,
  M8_MAX_ACTIVE_CONTRACTS,
  M8_MAX_CHARACTER_RECORDS,
  M8_MAX_CLANS,
  M8_MAX_DELEGATIONS,
  M8_MAX_EVENTS,
  M8_MAX_INITIALIZATION_EVENTS,
  M8_MAX_LEDGER_ENTRIES,
  M8_MAX_LIVING_CHARACTERS,
  M8_MAX_MIGRATION_EVENTS,
  M8_MAX_PUBLIC_COMMAND_EVENTS,
  M8_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M8_LEDGER_MONTHLY_CAP,
  M8_LEDGER_MONTH_ZERO_CAP,
  M8_LEDGER_RETENTION_TAIL_CAP,
  M8_INDEPENDENT_CLASS_CAP_SUM,
  M8_ENCOUNTER_MONTH_ENVELOPE,
  M8_NO_ENCOUNTER_MONTH_ENVELOPE,
  M8_PUBLIC_COMMAND_CAP,
  M8_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M8_SCHEMA_VERSION,
  m8ArchiveEventSchema,
  m8EmittedEventSchema,
  m8WorldStateObjectSchema,
  type M8BudgetClass,
  type M8EmittedEvent,
  type M8EventType,
} from './m8Types';
import {
  M9_RULE_CHOICE_ID_PATTERN,
  M9_RULE_MONTHLY_CAP,
  M9_RULE_SCORE_MAX_BP,
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_METER_BOUND,
} from '../rules/types';
import {
  MAX_MONTHS_PER_COMMAND,
  commandIdSchema,
  eventIdSchema,
  worldIdSchema,
} from './types';
import { versionedArchiveUnion } from './versionedEventUnion';

// ---------------------------------------------------------------------------
// M9 DSL constants and closed vocabularies (single source: rules/types.ts)
// ---------------------------------------------------------------------------

export {
  M9_RULE_PREDICATE_KINDS,
  M9_RULE_EFFECT_KINDS,
  M9_RULE_CAPABILITIES,
  M9_RULE_TRIGGER_EVENT_TYPES,
  M9_RULE_COMPARISON_OPS,
  M9_MAX_RULES_ACTIVE,
  M9_MAX_TRAITS_DEFINED,
  M9_MAX_METERS_DEFINED,
  M9_MAX_CONDITIONS_PER_RULE,
  M9_MAX_CHOICES_PER_RULE,
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_COSTS_PER_CHOICE,
  M9_MAX_CHOICE_WHEN,
  M9_MAX_TRIGGER_EVENT_TYPES,
  M9_MAX_TRAITS_PER_CHARACTER,
  M9_MAX_METERS_PER_CHARACTER,
  M9_MAX_METER_BOUND,
  M9_MAX_FIRES_PER_WORLD,
  M9_RULE_MONTHLY_CAP,
  M9_MAX_RULE_FIRES_PER_MONTH,
  M9_RULE_STEP_CAP_PER_MONTH,
  M9_MAX_RULE_TRAIT_ADDITIONS_PER_FIRE,
  M9_MAX_METER_DELTA,
  M9_MAX_WEIGHT_BP,
  M9_NEED_FACTOR_DEFAULT_BP,
  M9_RULE_SCORE_MAX_BP,
  M9_EDITOR_SANDBOX_SEED,
  M9_EDITOR_SANDBOX_MONTHS,
  M9_MAX_RULE_EVAL_MONTHS_IN_UI,
  M9_RULE_PREDICATE_VALUE_MIN,
  M9_RULE_PREDICATE_VALUE_MAX,
  M9_MAX_LABEL_KEY_LENGTH,
  M9_MAX_SCENARIO_MOD_IDS,
  M9_RULE_CHOICE_ID_PATTERN,
  M9_RULE_VALIDATION_ERROR_CODES,
} from '../rules/types';
export type {
  M9RulePredicateKind,
  M9RuleEffectKind,
  M9Capability,
  M9TriggerEventType,
  M9RuleComparisonOp,
  M9RuleValidationErrorCode,
} from '../rules/types';

// ---------------------------------------------------------------------------
// Frozen version and storage identity contract (design §2.1)
// ---------------------------------------------------------------------------

export const M9_ENGINE_VERSION = '0.11.0';
export const M9_SCHEMA_VERSION = 11;
export const M9_EVENT_FORMAT_VERSION = 9;
export const M9_CONTENT_PACK_ID = 'shinobi-m9';
export const M9_CONTENT_VERSION = '1.0.0';
export const M9_CONTENT_PACK_VERSION = 'shinobi-m9@1.0.0';
export const M9_DURABLE_FORMAT_VERSION = 8;
export const M9_PORTABLE_HISTORY_FORMAT_VERSION = 8;
export const M9_PORTABLE_OUTER_FORMAT_VERSION = 2;
export const M9_MAX_PORTABLE_FILE_BYTES = 16 * 1024 * 1024;
export const M9_MAX_PORTABLE_DOCUMENT_BYTES = 64 * 1024 * 1024;

export const M9_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m9';
export const M9_INDEXEDDB_DATABASE_VERSION = 1;
export const M9_INDEXEDDB_WORLDS_STORE = 'm9Worlds';
export const M9_INDEXEDDB_CHECKPOINTS_STORE = 'm9Checkpoints';
export const M9_INDEXEDDB_QUARANTINE_STORE = 'm9Quarantine';
export const M9_INDEXEDDB_SNAPSHOTS_STORE = 'm9Snapshots';
export const M9_INDEXEDDB_BRANCHES_STORE = 'm9Branches';
export const M9_INDEXEDDB_MODS_STORE = 'm9Mods';
export const M9_INDEXEDDB_STORE_NAMES = Object.freeze([
  M9_INDEXEDDB_WORLDS_STORE,
  M9_INDEXEDDB_CHECKPOINTS_STORE,
  M9_INDEXEDDB_QUARANTINE_STORE,
  M9_INDEXEDDB_SNAPSHOTS_STORE,
  M9_INDEXEDDB_BRANCHES_STORE,
  M9_INDEXEDDB_MODS_STORE,
] as const);
export const M9_WORLD_KEY_FIELD = 'worldKey';

/** Closed M9 origin union (design §2.1): new, historical:N, migrated:<sha256> or scenario:<pack>/<def>. */
export const m9OriginSchema = z.union([
  z.literal('new'),
  z.string().regex(/^historical:(60|120|180|240)$/),
  z.string().regex(/^migrated:[0-9a-f]{64}$/),
  z.string().regex(/^scenario:[a-z][a-z0-9-]*\/[a-z][a-z0-9._-]*$/),
]);
export type M9Origin = z.infer<typeof m9OriginSchema>;

// ---------------------------------------------------------------------------
// D32 capacity (renamed, unchanged), scale and Legends contract (design §2.1, §3.1)
// ---------------------------------------------------------------------------

export const M9_MAX_CHARACTER_RECORDS = M8_MAX_CHARACTER_RECORDS;
export const M9_MAX_LIVING_CHARACTERS = M8_MAX_LIVING_CHARACTERS;
export const M9_MAX_CLANS = M8_MAX_CLANS;
export const M9_MAX_DELEGATIONS = M8_MAX_DELEGATIONS;
export const M9_MAX_ACTIVE_CONTRACTS = M8_MAX_ACTIVE_CONTRACTS;
export const M9_MAX_ACCOUNTS = M8_MAX_ACCOUNTS;

export const M9_HISTORICAL_START_MONTHS = Object.freeze([0, 60, 120, 180, 240] as const);
export const M9_MAX_BRANCHES_PER_WORLD = 4;
export const M9_MAX_SNAPSHOTS_PER_BRANCH = 4;
export const M9_CHECKPOINTS_PER_BRANCH = 3;
export const M9_MAX_BRANCH_LABEL_LENGTH = 40;

export const M9_LEGENDS_KINDS = M8_LEGENDS_KINDS;
export type M9LegendsKind = (typeof M9_LEGENDS_KINDS)[number];
export const M9_LEGENDS_MAX_ENTRIES_PER_KIND = 200;
export const M9_LEGENDS_PAGE_SIZE = 50;
export const M9_LEGENDS_MAX_TIMELINE = 200;
export const M9_LEGENDS_KEY_PREFIX = 'm9.legends.';
export const M9_LEGENDS_HISTORY_GAP_MESSAGE_KEY = 'm9.legends.historyGap';
export const M9_LEGENDS_EVENT_TYPES = Object.freeze([
  ...M8_LEGENDS_EVENT_TYPES,
  'rule_fired',
] as const);
export type M9LegendsEventType = (typeof M9_LEGENDS_EVENT_TYPES)[number];

// ---------------------------------------------------------------------------
// Frozen event budget contract (design §8.3; M8 plus rule_monthly)
// ---------------------------------------------------------------------------

export const M9_MAX_INITIALIZATION_EVENTS = M8_MAX_INITIALIZATION_EVENTS + 1;
export const M9_MONTH_ZERO_ENVELOPE = M9_MAX_INITIALIZATION_EVENTS + M8_MAX_PUBLIC_COMMAND_EXECUTIONS * 5;
export const M9_INDEPENDENT_CLASS_CAP_SUM = M8_INDEPENDENT_CLASS_CAP_SUM + M9_RULE_MONTHLY_CAP;
export const M9_ENCOUNTER_MONTH_ENVELOPE = M8_ENCOUNTER_MONTH_ENVELOPE + M9_RULE_MONTHLY_CAP;
export const M9_NO_ENCOUNTER_MONTH_ENVELOPE = M8_NO_ENCOUNTER_MONTH_ENVELOPE + M9_RULE_MONTHLY_CAP;
export const M9_MAX_EVENTS = M9_INDEPENDENT_CLASS_CAP_SUM + 32;
export const M9_MONTH_EVENT_CAP = M9_MAX_EVENTS;
export const M9_MAX_ADVANCE_RESULT_EVENTS = M9_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND;
export const M9_MAX_MIGRATION_EVENTS = M8_MAX_MIGRATION_EVENTS + 1;
export const M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M8_MAX_EVENTS;
export const M9_LEDGER_MONTHLY_CAP = M8_LEDGER_MONTHLY_CAP;
export const M9_LEDGER_MONTH_ZERO_CAP = M8_LEDGER_MONTH_ZERO_CAP;
export const M9_LEDGER_RETENTION_TAIL_CAP = M8_LEDGER_RETENTION_TAIL_CAP;
export const M9_MAX_LEDGER_ENTRIES = M8_MAX_LEDGER_ENTRIES;
export const M9_MAX_PUBLIC_COMMAND_EXECUTIONS = M8_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M9_MAX_PUBLIC_COMMAND_EVENTS = M8_MAX_PUBLIC_COMMAND_EVENTS;
export const M9_PUBLIC_COMMAND_CAP = M8_PUBLIC_COMMAND_CAP;
export const M9_PUBLIC_COMMAND_MONTH_ZERO_CAP = M8_PUBLIC_COMMAND_MONTH_ZERO_CAP;
export const M9_PUBLIC_COMMAND_ENCOUNTER_CAP = M8_PUBLIC_COMMAND_ENCOUNTER_CAP;

// ---------------------------------------------------------------------------
// Event catalog, entity kinds and closed tables (design §4.1, §8.3)
// ---------------------------------------------------------------------------

export const M9_EVENT_BUDGET_CLASSES = [...M8_EVENT_BUDGET_CLASSES, 'rule_monthly'] as const;
export type M9BudgetClass = (typeof M9_EVENT_BUDGET_CLASSES)[number];

export const M9_EVENT_TYPES = [...M8_EVENT_TYPES, 'rule_fired'] as const;
export type M9EventType = (typeof M9_EVENT_TYPES)[number];

export const M9_EVENT_BUDGET_CLASSES_BY_TYPE: Readonly<Record<M9EventType, readonly M9BudgetClass[]>> = Object.freeze({
  ...(M8_EVENT_BUDGET_CLASSES_BY_TYPE as Readonly<Record<M8EventType, readonly M8BudgetClass[]>>),
  rule_fired: Object.freeze(['rule_monthly'] as const),
});

export const M9_ENTITY_KINDS = M8_ENTITY_KINDS;
export type M9EntityKind = (typeof M9_ENTITY_KINDS)[number];
export type M9EntityRef = { kind: M9EntityKind; id: string };

// ---------------------------------------------------------------------------
// Frozen owner manifest, op/query names and public persistence names (design §2.5)
// ---------------------------------------------------------------------------

export interface M9OwnerFile {
  readonly path: string;
  readonly ownerCard: string;
  readonly role: 'coder' | 'orchestrator';
}

const coderOwner = (path: string, ownerCard: string): M9OwnerFile => ({ path, ownerCard, role: 'coder' });

export const M9_OWNER_FILES: readonly M9OwnerFile[] = Object.freeze([
  coderOwner('src/simulation/core/m9Types.ts', 'C1'),
  coderOwner('src/simulation/core/m9Budget.ts', 'C1'),
  coderOwner('src/simulation/core/m9Commands.ts', 'C1'),
  coderOwner('src/simulation/core/m9State.ts', 'C1'),
  coderOwner('src/simulation/core/m9Content.ts', 'C1'),
  coderOwner('src/simulation/rules/types.ts', 'C1'),
  coderOwner('src/simulation/rules/validate.ts', 'C2'),
  coderOwner('src/simulation/rules/score.ts', 'C2'),
  coderOwner('src/simulation/rules/evaluate.ts', 'C2'),
  coderOwner('src/simulation/rules/effects.ts', 'C2'),
  coderOwner('src/simulation/rules/monthly.ts', 'C2'),
  coderOwner('src/simulation/core/m9Engine.ts', 'C3'),
  coderOwner('src/simulation/core/m9WorldCreation.ts', 'C4'),
  coderOwner('src/simulation/core/m9Queries.ts', 'C4'),
  coderOwner('src/modding/m9Package.ts', 'C5a'),
  coderOwner('src/modding/m9ModResolution.ts', 'C5b'),
  coderOwner('src/persistence/m9Archive.ts', 'C5c'),
  coderOwner('src/persistence/m9Migration.ts', 'C5c'),
  coderOwner('src/persistence/m9Store.ts', 'C5c'),
  coderOwner('src/workers/m9Protocol.ts', 'C6'),
  coderOwner('src/workers/m9EngineService.ts', 'C6'),
  coderOwner('src/workers/m9EngineClient.ts', 'C6'),
  coderOwner('src/workers/m9EngineWorker.ts', 'C6'),
  coderOwner('src/app/m9App.ts', 'C7'),
  coderOwner('src/app/m9View.ts', 'C7'),
  coderOwner('src/app/m9Localization.ts', 'C7'),
  coderOwner('src/app/main.ts', 'C7'),
  coderOwner('src/app/m9Editor.ts', 'C7'),
  coderOwner('tests/unit/m9Contract.test.ts', 'C1'),
  coderOwner('tests/integration/m9ReplayParity.test.ts', 'C3'),
]);

export const M9_OP_NAMES = Object.freeze([
  'create',
  'load',
  'listStored',
  'migrateStored',
  'save',
  'command',
  'advance',
  'cancel',
  'query',
  'export',
  'importPortable',
  'createSnapshot',
  'listSnapshots',
  'deleteSnapshot',
  'restoreSnapshot',
  'createBranch',
  'renameBranch',
  'deleteBranch',
  'listBranches',
  'installMod',
  'listMods',
  'removeMod',
  'setModEnabled',
  'validateMod',
  'exportMod',
  'listScenarios',
] as const);
export type M9WorkerOperationType = (typeof M9_OP_NAMES)[number];

export const M9_QUERY_NAMES = Object.freeze([
  'list_ruins',
  'list_artifacts',
  'list_creatures',
  'list_pacts',
  'list_realms',
  'list_breakthroughs',
  'legends_overview',
  'legends_list',
  'legends_entry',
  'rules_overview',
  'character_rules',
] as const);
export type M9QueryName = (typeof M9_QUERY_NAMES)[number];

/** Public names C5c must export from `src/persistence/m9Archive.ts`. */
export const M9_ARCHIVE_PUBLIC_NAMES = Object.freeze([
  'M9ArchiveError',
  'M9ArchiveErrorCode',
  'M9PortableArchive',
  'M9PortableArchiveContents',
  'M9DurableHeaderV8',
  'M9PortableHistoryV8',
  'createM9PortableArchive',
  'encodeM9PortableArchive',
  'decodeM9PortableArchive',
  'parseM9PortableArchive',
  'M9ArchiveValidationOptions',
  'M9WorldUpgradedEvent',
] as const);

/** Public names C5c must export from `src/persistence/m9Migration.ts`. */
export const M9_MIGRATION_PUBLIC_NAMES = Object.freeze([
  'migrateM8WorldToM9',
  'migrateM8PortableWorldToM9',
  'migrateM0ArchiveToM9',
  'migrateM1ArchiveToM9',
  'migrateM2SourceToM9',
  'migrateM3WorldToM9',
  'migrateM4WorldToM9',
  'migrateM5WorldToM9',
  'migrateM6WorldToM9',
  'migrateM7WorldToM9',
  'migrateM3PortableWorldToM9',
  'migrateM4PortableWorldToM9',
  'migrateM5PortableWorldToM9',
  'migrateM6PortableWorldToM9',
  'migrateM7PortableWorldToM9',
  'MigrateM9Options',
  'M9MigrationResult',
  'M9MigrationConflictError',
] as const);

/** Closed MOD_* package/DSL error code table (design §8.4). */
export const M9_MOD_ERROR_CODES = Object.freeze([
  'MOD_TOO_LARGE',
  'MOD_INVALID_JSON',
  'MOD_UNSUPPORTED_FORMAT',
  'MOD_TOO_COMPLEX',
  'MOD_MANIFEST_INVALID',
  'MOD_ID_INVALID',
  'MOD_VERSION_INVALID',
  'MOD_RANGE_INVALID',
  'MOD_INCOMPATIBLE_ENGINE',
  'MOD_LIMIT',
  'MOD_PACK_ID_MISMATCH',
  'MOD_DEFINITION_CONFLICT',
  'MOD_DEFINITION_KIND_UNKNOWN',
  'MOD_RULE_INVALID',
  'MOD_PREDICATE_INVALID',
  'MOD_PREDICATE_REFERENCE',
  'MOD_EFFECT_INVALID',
  'MOD_EFFECT_REFERENCE',
  'MOD_CAPABILITY_UNKNOWN',
  'MOD_CAPABILITY_MISSING',
  'MOD_FILES_MISMATCH',
  'MOD_HASH_MISMATCH',
  'MOD_ASSET_TYPE',
  'MOD_ASSET_INVALID',
  'MOD_ASSET_TOO_LARGE',
  'MOD_ASSET_LIMIT',
  'MOD_ASSET_DIMENSION',
  'MOD_ASSET_MISSING',
  'MOD_TEXT_INVALID',
  'MOD_TEXT_TOO_LONG',
  'MOD_TEXT_KEY_MISSING',
  'MOD_DEPENDENCY_MISSING',
  'MOD_DEPENDENCY_VERSION',
  'MOD_DEPENDENCY_CYCLE',
  'MOD_DEPENDENCY_DEPTH',
  'MOD_DEPENDENCY_CLOSURE',
  'MOD_CONFLICT',
  'MOD_OVERRIDE_FORBIDDEN',
  'MOD_OVERRIDE_CONFLICT',
  'MOD_OVERRIDE_TARGET_MISSING',
  'MOD_ALREADY_INSTALLED',
  'MOD_NOT_FOUND',
  'MOD_IN_USE',
  'MOD_SCENARIO_INVALID',
  'MOD_UNRESOLVED_REFERENCE',
] as const);
export type M9ModErrorCode = (typeof M9_MOD_ERROR_CODES)[number];

/** Closed M9 store error table: the frozen M8 fourteen codes plus seven M9 codes (design §8.4). */
export const M9_STORE_ERROR_CODES = Object.freeze([
  'INVALID_IDENTITY',
  'INVALID_LABEL',
  'INVALID_STATE',
  'CORRUPT_RECORD',
  'WORLD_ALREADY_EXISTS',
  'BRANCH_NOT_FOUND',
  'BRANCH_NAME_TAKEN',
  'BRANCH_LIMIT',
  'BRANCH_SOURCE_INVALID',
  'BRANCH_CANNOT_DELETE_MAIN',
  'BRANCH_HAS_CHILDREN',
  'SNAPSHOT_NOT_FOUND',
  'SNAPSHOT_LIMIT',
  'SNAPSHOT_CORRUPT',
  'MOD_IN_USE',
  'MOD_MISSING',
  'MOD_MANIFEST_PIN_MISMATCH',
  'MOD_NOT_FOUND',
  'SCENARIO_NOT_FOUND',
  'SCENARIO_MODS_MISMATCH',
  'SCENARIO_HISTORICAL_UNSUPPORTED',
] as const);
export type M9StoreErrorCode = (typeof M9_STORE_ERROR_CODES)[number];

/** Closed monthly failure code table: frozen M6–M8 codes plus the three rule-limit codes (design §8.4). */
export const M9_MONTH_FAILURE_CODES = Object.freeze([
  'BUDGET_HISTORY_INCOMPLETE',
  'CONTRACT_ALREADY_TERMINAL',
  'INVARIANT_VIOLATION',
  'LEDGER_MONTH_BUDGET_EXCEEDED',
  'MONTH_EVENT_BUDGET_EXCEEDED',
  'PUBLIC_COMMAND_BUDGET_EXCEEDED',
  'RULE_FIRE_LIMIT',
  'RULE_EVALUATION_LIMIT',
  'RULE_STATE_LIMIT',
] as const);
export type M9MonthFailureCode = (typeof M9_MONTH_FAILURE_CODES)[number];

// ---------------------------------------------------------------------------
// Strict format-9 event schemas (design §4.1, §5.5, I-30, I-32)
// ---------------------------------------------------------------------------

const ID = z.string().min(1).max(64);
const DEF_ID = z.string().min(1).max(128);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const MAX_EVENT_BYTES = 4_096;
const MONTH_INDEX = z.number().int().min(0).max(MAX_MONTH_INDEX);
const POSITIVE_INT = z.number().int().min(1).max(1_000_000_000);
const NONNEGATIVE_SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const m9EventEnvelope = {
  eventFormatVersion: z.literal(M9_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: MONTH_INDEX,
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(z.object({
    kind: z.enum(M9_ENTITY_KINDS),
    id: ID,
  }).strict()).max(32),
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M9_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

interface M9EnvelopeCheckEvent {
  readonly budgetClass: M9BudgetClass;
  readonly commandExecutionId: string | null;
  readonly participants: readonly M9EntityRef[];
  readonly causalRefs: readonly string[];
}

function canonicalRefs(refs: readonly M9EntityRef[]): M9EntityRef[] {
  const byKey = new Map<string, M9EntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function hasCanonicalParticipants(participants: readonly M9EntityRef[]): boolean {
  return participants.every((item, index) => index === 0
    || compareStableIds(participants[index - 1]!.kind, item.kind) < 0
    || (participants[index - 1]!.kind === item.kind && compareStableIds(participants[index - 1]!.id, item.id) < 0));
}

function hasExactRefs(participants: readonly M9EntityRef[], refs: readonly M9EntityRef[]): boolean {
  const expected = canonicalRefs(refs);
  return participants.length === expected.length
    && expected.every((item, index) => participants[index]!.kind === item.kind && participants[index]!.id === item.id);
}

function entityRef(kind: M9EntityKind, id: string): M9EntityRef {
  return { kind, id };
}

function checkM9Envelope(
  event: M9EnvelopeCheckEvent,
  context: z.RefinementCtx,
  issuePrefix: string,
): void {
  const hasExecutionId = event.commandExecutionId !== null;
  const requiresExecutionId = event.budgetClass !== 'initialization' && event.budgetClass !== 'migration';
  if (hasExecutionId !== requiresExecutionId) {
    context.addIssue({
      code: 'custom',
      path: ['commandExecutionId'],
      message: `${issuePrefix} Only initialization and migration events may omit a command execution ID`,
    });
  }
  if (!hasCanonicalParticipants(event.participants)) {
    context.addIssue({
      code: 'custom',
      path: ['participants'],
      message: `${issuePrefix} Participants must be unique and sorted by kind then stable ID`,
    });
  }
  try {
    if (new TextEncoder().encode(canonicalJson(event)).byteLength > MAX_EVENT_BYTES) {
      context.addIssue({ code: 'custom', message: `${issuePrefix} Canonical M9 event exceeds 4,096 UTF-8 bytes` });
    }
  } catch {
    context.addIssue({ code: 'custom', message: `${issuePrefix} M9 event cannot be canonically serialized` });
  }
}

export const m9WorldUpgradedEventSchema = z.object({
  ...m9EventEnvelope,
  type: z.literal('world_upgraded'),
  payload: z.object({
    sourceWorldId: worldIdSchema,
    sourceEngineVersion: z.string().min(1).max(32),
    sourceSchemaVersion: z.number().int().min(1).max(100),
    sourceArchiveFloorSequence: POSITIVE_INT,
    sourceLegacyEventsUnavailable: NONNEGATIVE_SAFE_INT,
    sourceHistoryDigest: z.string().regex(SHA256_HEX),
    targetEngineVersion: z.string().min(1).max(32),
    targetSchemaVersion: z.number().int().min(1).max(100),
    targetOrigin: z.string().min(1).max(160),
    targetContentVersion: z.string().min(1).max(128),
    targetContentHash: z.string().regex(HASH),
    migrationId: z.string().regex(SHA256_HEX),
  }).strict(),
}).strict().superRefine((event, context) => {
  if (event.budgetClass !== 'migration') {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: '[I-30] world_upgraded is a migration marker with budgetClass migration' });
  }
  if (event.commandExecutionId !== null) {
    context.addIssue({ code: 'custom', path: ['commandExecutionId'], message: '[I-30] world_upgraded marker cannot carry a commandExecutionId' });
  }
  if (event.participants.length !== 0 || event.causalRefs.length !== 0) {
    context.addIssue({ code: 'custom', path: ['participants'], message: '[I-30] world_upgraded is a migration marker with no participants or causal refs' });
  }
  checkM9Envelope(event, context, '[I-30]');
  const payload = event.payload;
  if (payload.sourceEngineVersion !== M8_ENGINE_VERSION || payload.sourceSchemaVersion !== M8_SCHEMA_VERSION) {
    context.addIssue({ code: 'custom', path: ['payload'], message: '[I-30] The v9 upgrade marker must name source engine 0.10.0 / schema 10' });
  }
  if (payload.targetEngineVersion !== M9_ENGINE_VERSION || payload.targetSchemaVersion !== M9_SCHEMA_VERSION) {
    context.addIssue({ code: 'custom', path: ['payload'], message: '[I-30] The v9 upgrade marker must target engine 0.11.0 / schema 11' });
  }
  if (payload.targetContentVersion !== M9_CONTENT_PACK_VERSION) {
    context.addIssue({ code: 'custom', path: ['payload', 'targetContentVersion'], message: '[I-30] Upgrade marker must target content pack shinobi-m9@1.0.0' });
  }
  if (!m9OriginSchema.safeParse(payload.targetOrigin).success) {
    context.addIssue({ code: 'custom', path: ['payload', 'targetOrigin'], message: '[I-30] Upgrade marker target origin must be a valid M9 origin' });
  }
  if (payload.sourceLegacyEventsUnavailable !== payload.sourceArchiveFloorSequence - 1) {
    context.addIssue({ code: 'custom', path: ['payload', 'sourceLegacyEventsUnavailable'], message: '[I-30] Unavailable source history must match its archive floor' });
  }
  if (payload.targetContentVersion === M8_CONTENT_PACK_VERSION) {
    context.addIssue({ code: 'custom', path: ['payload', 'targetContentVersion'], message: '[I-30] Upgrade marker must target shinobi-m9@1.0.0' });
  }
});
export type M9WorldUpgradedEvent = z.infer<typeof m9WorldUpgradedEventSchema>;

const ruleFiredOutcomesSchema = z.object({
  traitsAdded: z.array(DEF_ID).max(M9_MAX_EFFECTS_PER_CHOICE),
  traitsRemoved: z.array(DEF_ID).max(M9_MAX_EFFECTS_PER_CHOICE),
  meterChanges: z.array(z.object({
    meterId: DEF_ID,
    before: z.number().int().min(0).max(M9_MAX_METER_BOUND),
    after: z.number().int().min(0).max(M9_MAX_METER_BOUND),
  }).strict()).max(M9_MAX_EFFECTS_PER_CHOICE + 2),
}).strict().superRefine((outcomes, context) => {
  const checkSorted = (values: readonly string[]): boolean =>
    values.every((value, index) => index === 0 || values[index - 1]! < value);
  if (!checkSorted(outcomes.traitsAdded)) {
    context.addIssue({ code: 'custom', path: ['traitsAdded'], message: '[I-32] traitsAdded must be unique and sorted ascending' });
  }
  if (!checkSorted(outcomes.traitsRemoved)) {
    context.addIssue({ code: 'custom', path: ['traitsRemoved'], message: '[I-32] traitsRemoved must be unique and sorted ascending' });
  }
  if (!outcomes.meterChanges.every((entry, index) => index === 0
    || outcomes.meterChanges[index - 1]!.meterId < entry.meterId)) {
    context.addIssue({ code: 'custom', path: ['meterChanges'], message: '[I-32] meterChanges must be unique and sorted ascending by meterId' });
  }
});

export const ruleFiredEventSchema = z.object({
  ...m9EventEnvelope,
  type: z.literal('rule_fired'),
  payload: z.object({
    ruleId: DEF_ID,
    characterId: ID,
    choiceId: z.string().regex(M9_RULE_CHOICE_ID_PATTERN),
    scoreBP: z.number().int().min(0).max(M9_RULE_SCORE_MAX_BP),
    tie: z.boolean(),
    outcomes: ruleFiredOutcomesSchema,
  }).strict(),
}).strict().superRefine((event, context) => {
  if (event.budgetClass !== 'rule_monthly') {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: '[I-32] rule_fired must use the rule_monthly budget class' });
  }
  if (event.commandExecutionId === null) {
    context.addIssue({ code: 'custom', path: ['commandExecutionId'], message: '[I-32] rule_fired requires a command execution ID' });
  }
  if (event.causalRefs.length !== 0) {
    context.addIssue({ code: 'custom', path: ['causalRefs'], message: '[I-32] rule_fired carries no causal refs' });
  }
  checkM9Envelope(event, context, '[I-32]');
  if (!hasExactRefs(event.participants, [entityRef('character', event.payload.characterId)])) {
    context.addIssue({
      code: 'custom',
      path: ['participants'],
      message: '[I-32] Participants must be exactly the fired rule character',
    });
  }
});
export type RuleFiredEvent = z.infer<typeof ruleFiredEventSchema> & {
  readonly eventFormatVersion: typeof M9_EVENT_FORMAT_VERSION;
  readonly type: 'rule_fired';
  readonly budgetClass: 'rule_monthly';
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type M9RetaggedEvent = DistributiveOmit<Exclude<M8EmittedEvent, { type: 'world_upgraded' }>, 'eventFormatVersion'>
  & { eventFormatVersion: typeof M9_EVENT_FORMAT_VERSION };

/**
 * Re-emits a frozen M1–M8 event under the v9 envelope (design §4.1, I-30).
 * The event is validated by the frozen M8 emitted schema with its v8 format
 * literal; the M9 dedicated schemas stay authoritative for world_upgraded and
 * rule_fired.
 */
const m9RetagBridgeSchema = z.object({
  ...m9EventEnvelope,
  type: z.string().min(1).max(64),
  payload: z.unknown(),
}).strict().superRefine((event, context) => {
  checkM9Envelope(event, context, '[I-30]');
  if (event.type === 'world_upgraded' || event.type === 'rule_fired') {
    context.addIssue({
      code: 'custom',
      path: ['type'],
      message: '[I-30] This v9 variant must use its dedicated strict schema',
    });
    return;
  }
  const bridged = m8EmittedEventSchema.safeParse({ ...event, eventFormatVersion: M8_EVENT_FORMAT_VERSION });
  if (!bridged.success) {
    context.addIssue({
      code: 'custom',
      message: bridged.error.issues[0]?.message ?? 'M9 event is not a re-emitted frozen M8 strict variant',
    });
  }
}) as unknown as z.ZodType<M9RetaggedEvent>;

const m9EmittedEventSchemaImpl = z.union([
  m9WorldUpgradedEventSchema,
  ruleFiredEventSchema,
  m9RetagBridgeSchema,
]);

export type M9EmittedEvent = M9WorldUpgradedEvent | RuleFiredEvent | M9RetaggedEvent;
export const m9EmittedEventSchema: z.ZodType<M9EmittedEvent> = m9EmittedEventSchemaImpl as unknown as z.ZodType<M9EmittedEvent>;

const m9ArchiveEventSchemaImpl = versionedArchiveUnion({
  original: z.union([
    m8ArchiveEventSchema,
    m9EmittedEventSchema,
  ]),
  emitted: m9EmittedEventSchema,
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
});

export const m9ArchiveEventSchema = m9ArchiveEventSchemaImpl;
export type M9ArchiveEvent = z.infer<typeof m9ArchiveEventSchema>;

// ---------------------------------------------------------------------------
// Schema 11 rules slice and world state object (extends schema 10 by `rules` only)
// ---------------------------------------------------------------------------

export const m9RulesStateSchema = z.object({
  traitIdsByCharacterId: z.record(z.string().min(1).max(64), z.array(DEF_ID)),
  metersByCharacterId: z.record(z.string().min(1).max(64), z.record(DEF_ID, z.number().int())),
  ruleFireCounts: z.record(DEF_ID, z.number().int()),
}).strict();
export type M9RulesState = z.infer<typeof m9RulesStateSchema>;

export const m9WorldStateObjectSchema = m8WorldStateObjectSchema.extend({
  origin: m9OriginSchema,
  schemaVersion: z.literal(M9_SCHEMA_VERSION),
  engineVersion: z.literal(M9_ENGINE_VERSION),
  events: z.array(m9ArchiveEventSchema).max(M9_MAX_EVENTS),
  currentMonthEventCount: z.number().int().min(0).max(M9_MONTH_EVENT_CAP),
  rules: m9RulesStateSchema,
}).strict();

export type M9WorldStateObject = z.infer<typeof m9WorldStateObjectSchema>;
export type M9WorldState = M9WorldStateObject;
