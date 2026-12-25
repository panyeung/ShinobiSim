import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { canonicalJson } from './hash';
import { compareStableIds } from './ids';
import { m5WorldStateObjectSchema } from './m5Types';
import {
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
  civicsStateSchema,
  m6PoliticsSchema,
} from './m6Types';
import {
  M7_ENCOUNTER_MONTH_ENVELOPE,
  M7_ENTITY_KINDS,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_BUDGET_CLASSES_BY_TYPE,
  M7_EVENT_TYPES,
  M7_INDEPENDENT_CLASS_CAP_SUM,
  M7_LEDGER_MONTH_ZERO_CAP,
  M7_LEDGER_MONTHLY_CAP,
  M7_LEDGER_RETENTION_TAIL_CAP,
  M7_MAX_ACCOUNTS,
  M7_MAX_ACTIVE_CONTRACTS,
  M7_MAX_CHARACTER_RECORDS,
  M7_MAX_CLANS,
  M7_MAX_DELEGATIONS,
  M7_MAX_EVENTS,
  M7_MAX_INITIALIZATION_EVENTS,
  M7_MAX_LEDGER_ENTRIES,
  M7_MAX_LIVING_CHARACTERS,
  M7_MAX_MIGRATION_EVENTS,
  M7_MAX_PUBLIC_COMMAND_EVENTS,
  M7_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M7_NO_ENCOUNTER_MONTH_ENVELOPE,
  M7_PUBLIC_COMMAND_CAP,
  M7_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M7_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  m7ArchiveEventSchema,
  m7EmittedEventSchema,
  m7SupernaturalSchema,
  type M7BudgetClass,
  type M7EmittedEvent,
} from './m7Types';
import {
  MAX_MONTHS_PER_COMMAND,
  commandIdSchema,
  eventIdSchema,
  worldIdSchema,
} from './types';
import { versionedArchiveUnion } from './versionedEventUnion';

// ---------------------------------------------------------------------------
// Frozen version and storage identity contract (design §2.1)
// ---------------------------------------------------------------------------

export const M8_ENGINE_VERSION = '0.10.0';
export const M8_SCHEMA_VERSION = 10;
export const M8_EVENT_FORMAT_VERSION = 8;
export const M8_CONTENT_PACK_ID = 'shinobi-m8';
export const M8_CONTENT_VERSION = '1.0.0';
export const M8_CONTENT_PACK_VERSION = 'shinobi-m8@1.0.0';
export const M8_DURABLE_FORMAT_VERSION = 7;
export const M8_PORTABLE_HISTORY_FORMAT_VERSION = 7;
export const M8_PORTABLE_OUTER_FORMAT_VERSION = 2;
export const M8_MAX_PORTABLE_FILE_BYTES = 16 * 1024 * 1024;
export const M8_MAX_PORTABLE_DOCUMENT_BYTES = 64 * 1024 * 1024;

export const M8_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m8';
export const M8_INDEXEDDB_DATABASE_VERSION = 1;
export const M8_INDEXEDDB_WORLDS_STORE = 'm8Worlds';
export const M8_INDEXEDDB_CHECKPOINTS_STORE = 'm8Checkpoints';
export const M8_INDEXEDDB_QUARANTINE_STORE = 'm8Quarantine';
export const M8_INDEXEDDB_SNAPSHOTS_STORE = 'm8Snapshots';
export const M8_INDEXEDDB_BRANCHES_STORE = 'm8Branches';
export const M8_INDEXEDDB_STORE_NAMES = Object.freeze([
  M8_INDEXEDDB_WORLDS_STORE,
  M8_INDEXEDDB_CHECKPOINTS_STORE,
  M8_INDEXEDDB_QUARANTINE_STORE,
  M8_INDEXEDDB_SNAPSHOTS_STORE,
  M8_INDEXEDDB_BRANCHES_STORE,
] as const);
export const M8_WORLD_KEY_FIELD = 'worldKey';

/** Closed M8 origin union (design §4.1): new, historical:N (menu) or migrated:<sha256>. */
export const m8OriginSchema = z.union([
  z.literal('new'),
  z.string().regex(/^historical:(60|120|180|240)$/),
  z.string().regex(/^migrated:[0-9a-f]{64}$/),
]);
export type M8Origin = z.infer<typeof m8OriginSchema>;

// ---------------------------------------------------------------------------
// D32 capacity (renamed, unchanged) and M8 scale contract (design §3)
// ---------------------------------------------------------------------------

export const M8_MAX_CHARACTER_RECORDS = M7_MAX_CHARACTER_RECORDS;
export const M8_MAX_LIVING_CHARACTERS = M7_MAX_LIVING_CHARACTERS;
export const M8_MAX_CLANS = M7_MAX_CLANS;
export const M8_MAX_DELEGATIONS = M7_MAX_DELEGATIONS;
export const M8_MAX_ACTIVE_CONTRACTS = M7_MAX_ACTIVE_CONTRACTS;
export const M8_MAX_ACCOUNTS = M7_MAX_ACCOUNTS;

export const M8_MAX_HISTORICAL_START_MONTHS = 240;
export const M8_HISTORICAL_START_MONTHS = Object.freeze([0, 60, 120, 180, 240] as const);
export const M8_MAX_BRANCHES_PER_WORLD = 4;
export const M8_MAX_SNAPSHOTS_PER_BRANCH = 4;
export const M8_CHECKPOINTS_PER_BRANCH = 3;
export const M8_MAX_BRANCH_LABEL_LENGTH = 40;

// ---------------------------------------------------------------------------
// Frozen event budget contract (design §9.3; identical to M7 except 531/851/56)
// ---------------------------------------------------------------------------

export const M8_MAX_INITIALIZATION_EVENTS = M7_MAX_INITIALIZATION_EVENTS + 1;
export const M8_MONTH_ZERO_ENVELOPE = M8_MAX_INITIALIZATION_EVENTS + M7_MAX_PUBLIC_COMMAND_EXECUTIONS * 5;
export const M8_INDEPENDENT_CLASS_CAP_SUM = M7_INDEPENDENT_CLASS_CAP_SUM;
export const M8_ENCOUNTER_MONTH_ENVELOPE = M7_ENCOUNTER_MONTH_ENVELOPE;
export const M8_NO_ENCOUNTER_MONTH_ENVELOPE = M7_NO_ENCOUNTER_MONTH_ENVELOPE;
export const M8_MAX_EVENTS = M8_INDEPENDENT_CLASS_CAP_SUM + 32;
export const M8_MONTH_EVENT_CAP = M8_MAX_EVENTS;
export const M8_MAX_ADVANCE_RESULT_EVENTS = M8_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND;
export const M8_MAX_MIGRATION_EVENTS = M7_MAX_MIGRATION_EVENTS + 1;
export const M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M7_MAX_EVENTS;
export const M8_LEDGER_MONTHLY_CAP = M7_LEDGER_MONTHLY_CAP;
export const M8_LEDGER_MONTH_ZERO_CAP = M7_LEDGER_MONTH_ZERO_CAP;
export const M8_LEDGER_RETENTION_TAIL_CAP = M7_LEDGER_RETENTION_TAIL_CAP;
export const M8_MAX_LEDGER_ENTRIES = M7_MAX_LEDGER_ENTRIES;
export const M8_MAX_PUBLIC_COMMAND_EXECUTIONS = M7_MAX_PUBLIC_COMMAND_EXECUTIONS;
export const M8_MAX_PUBLIC_COMMAND_EVENTS = M7_MAX_PUBLIC_COMMAND_EVENTS;
export const M8_PUBLIC_COMMAND_CAP = M7_PUBLIC_COMMAND_CAP;
export const M8_PUBLIC_COMMAND_MONTH_ZERO_CAP = M7_PUBLIC_COMMAND_MONTH_ZERO_CAP;
export const M8_PUBLIC_COMMAND_ENCOUNTER_CAP = M7_PUBLIC_COMMAND_ENCOUNTER_CAP;

// ---------------------------------------------------------------------------
// Event catalog, entity kinds and Legends constants (design §4.1, §7, §9.3)
// ---------------------------------------------------------------------------

export const M8_EVENT_BUDGET_CLASSES = M7_EVENT_BUDGET_CLASSES;
export type M8BudgetClass = (typeof M8_EVENT_BUDGET_CLASSES)[number];

export const M8_EVENT_TYPES = [...M7_EVENT_TYPES, 'historical_start_selected'] as const;
export type M8EventType = (typeof M8_EVENT_TYPES)[number];

export const M8_EVENT_BUDGET_CLASSES_BY_TYPE: Readonly<Record<M8EventType, readonly M8BudgetClass[]>> = Object.freeze({
  ...(M7_EVENT_BUDGET_CLASSES_BY_TYPE as Readonly<Record<M7EventTypeKey, readonly M7BudgetClass[]>>),
  historical_start_selected: Object.freeze(['public_command'] as const),
});
type M7EventTypeKey = (typeof M7_EVENT_TYPES)[number];

export const M8_ENTITY_KINDS = M7_ENTITY_KINDS;
export type M8EntityKind = (typeof M8_ENTITY_KINDS)[number];
export type M8EntityRef = { kind: M8EntityKind; id: string };

export const M8_LEGENDS_KINDS = Object.freeze([
  'person', 'family', 'place', 'technique', 'artifact', 'event',
] as const);
export type M8LegendsKind = (typeof M8_LEGENDS_KINDS)[number];
export const M8_LEGENDS_MAX_ENTRIES_PER_KIND = 200;
export const M8_LEGENDS_PAGE_SIZE = 50;
export const M8_LEGENDS_MAX_TIMELINE = 200;
export const M8_LEGENDS_KEY_PREFIX = 'm8.legends.';
export const M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY = 'm8.legends.historyGap';

/**
 * Closed major-event table for Legends Mode (design §7). It intentionally
 * excludes high-frequency bookkeeping events (month_advanced, settlement month
 * settlement, skill progression, combat rounds, sandbox settings, ...).
 */
export const M8_LEGENDS_EVENT_TYPES = Object.freeze([
  'world_upgraded',
  'character_born',
  'character_died',
  'controlled_character_changed',
  'clan_leader_changed',
  'office_filled',
  'office_vacated',
  'war_declared',
  'war_ended',
  'village_founded',
  'knowledge_invented',
  'knowledge_lost',
  'ruin_discovered',
  'ruin_opened',
  'ruin_collapsed',
  'artifact_recorded',
  'artifact_destroyed',
  'creature_sighted',
  'creature_died',
  'pact_formed',
  'pact_breached',
  'pact_ended',
  'realm_gate_opened',
  'realm_entered',
  'realm_exited',
  'breakthrough_achieved',
  'breakthrough_ended',
  'historical_start_selected',
] as const);
export type M8LegendsEventType = (typeof M8_LEGENDS_EVENT_TYPES)[number];

// ---------------------------------------------------------------------------
// Frozen owner manifest and persistence public-name tables (design §2.5)
// ---------------------------------------------------------------------------

export interface M8OwnerFile {
  readonly path: string;
  readonly ownerCard: string;
  readonly role: 'coder' | 'orchestrator';
}

const coderOwner = (path: string, ownerCard: string): M8OwnerFile => ({ path, ownerCard, role: 'coder' });

export const M8_OWNER_FILES: readonly M8OwnerFile[] = Object.freeze([
  coderOwner('src/simulation/core/m8Types.ts', 'C1'),
  coderOwner('src/simulation/core/m8Budget.ts', 'C1'),
  coderOwner('src/simulation/core/m8Commands.ts', 'C1'),
  coderOwner('src/simulation/core/m8State.ts', 'C1'),
  coderOwner('src/simulation/core/m8Content.ts', 'C1'),
  coderOwner('src/simulation/history/types.ts', 'C4'),
  coderOwner('src/simulation/history/legends.ts', 'C4'),
  coderOwner('src/simulation/history/selection.ts', 'C2'),
  coderOwner('src/simulation/core/m8Engine.ts', 'C2'),
  coderOwner('src/simulation/core/m8WorldCreation.ts', 'C2/C3'),
  coderOwner('src/simulation/core/m8Queries.ts', 'C3'),
  coderOwner('src/persistence/m8Archive.ts', 'C5a'),
  coderOwner('src/persistence/m8Migration.ts', 'C5b'),
  coderOwner('src/persistence/m8Store.ts', 'C5b'),
  coderOwner('src/workers/m8Protocol.ts', 'C6'),
  coderOwner('src/workers/m8EngineService.ts', 'C6'),
  coderOwner('src/workers/m8EngineClient.ts', 'C6'),
  coderOwner('src/workers/m8EngineWorker.ts', 'C6'),
  coderOwner('src/app/m8App.ts', 'C7'),
  coderOwner('src/app/m8View.ts', 'C7'),
  coderOwner('src/app/m8Localization.ts', 'C7'),
  coderOwner('src/app/main.ts', 'C7'),
  coderOwner('tests/unit/m8Contract.test.ts', 'C1'),
  coderOwner('tests/integration/m8ReplayParity.test.ts', 'C2'),
]);

/** Public names C5a must export from `src/persistence/m8Archive.ts`. */
export const M8_ARCHIVE_PUBLIC_NAMES = Object.freeze([
  'M8PortableArchive',
  'M8PortableArchiveContents',
  'M8DurableHeaderV7',
  'M8PortableHistoryV7',
  'createM8PortableArchive',
  'encodeM8PortableArchive',
  'decodeM8PortableArchive',
  'parseM8PortableArchive',
  'M8ArchiveValidationOptions',
  'M8WorldUpgradedEvent',
] as const);

/** Public names C5b must export from `src/persistence/m8Migration.ts`. */
export const M8_MIGRATION_PUBLIC_NAMES = Object.freeze([
  'migrateM7WorldToM8',
  'migrateM7PortableWorldToM8',
  'migrateM0ArchiveToM8',
  'migrateM1ArchiveToM8',
  'migrateM2SourceToM8',
  'migrateM3WorldToM8',
  'migrateM4WorldToM8',
  'migrateM5WorldToM8',
  'migrateM6WorldToM8',
  'migrateM3PortableWorldToM8',
  'migrateM4PortableWorldToM8',
  'migrateM5PortableWorldToM8',
  'migrateM6PortableWorldToM8',
  'MigrateM8Options',
  'M8MigrationResult',
] as const);

// ---------------------------------------------------------------------------
// Strict format-8 event schemas (design §4.1, §9.3)
// ---------------------------------------------------------------------------

const ID = z.string().min(1).max(64);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const MAX_EVENT_BYTES = 4_096;
const MONTH_INDEX = z.number().int().min(0).max(MAX_MONTH_INDEX);
const POSITIVE_INT = z.number().int().min(1).max(1_000_000_000);
const NONNEGATIVE_SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const m8EventEnvelope = {
  eventFormatVersion: z.literal(M8_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: MONTH_INDEX,
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(z.object({
    kind: z.enum(M8_ENTITY_KINDS),
    id: ID,
  }).strict()).max(32),
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M8_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

interface EnvelopeCheckEvent {
  readonly budgetClass: M8BudgetClass;
  readonly commandExecutionId: string | null;
  readonly participants: readonly M8EntityRef[];
  readonly causalRefs: readonly string[];
}

function canonicalRefs(refs: readonly M8EntityRef[]): M8EntityRef[] {
  const byKey = new Map<string, M8EntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function hasCanonicalParticipants(participants: readonly M8EntityRef[]): boolean {
  return participants.every((item, index) => index === 0
    || compareStableIds(participants[index - 1]!.kind, item.kind) < 0
    || (participants[index - 1]!.kind === item.kind && compareStableIds(participants[index - 1]!.id, item.id) < 0));
}

function hasExactRefs(participants: readonly M8EntityRef[], refs: readonly M8EntityRef[]): boolean {
  const expected = canonicalRefs(refs);
  return participants.length === expected.length
    && expected.every((item, index) => participants[index]!.kind === item.kind && participants[index]!.id === item.id);
}

function entityRef(kind: M8EntityKind, id: string): M8EntityRef {
  return { kind, id };
}

function checkM8Envelope(
  event: EnvelopeCheckEvent,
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
      context.addIssue({ code: 'custom', message: `${issuePrefix} Canonical M8 event exceeds 4,096 UTF-8 bytes` });
    }
  } catch {
    context.addIssue({ code: 'custom', message: `${issuePrefix} M8 event cannot be canonically serialized` });
  }
}

const m8WorldUpgradedEventSchema = z.object({
  ...m8EventEnvelope,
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
    targetOrigin: z.string().min(1).max(128),
    targetContentVersion: z.string().min(1).max(128),
    targetContentHash: z.string().regex(HASH),
    migrationId: z.string().regex(SHA256_HEX),
  }).strict(),
}).strict().superRefine((event, context) => {
  if (event.budgetClass !== 'migration') {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: '[I-18] world_upgraded is a migration marker with budgetClass migration' });
  }
  if (event.commandExecutionId !== null) {
    context.addIssue({ code: 'custom', path: ['commandExecutionId'], message: '[I-18] world_upgraded marker cannot carry a commandExecutionId' });
  }
  if (event.participants.length !== 0 || event.causalRefs.length !== 0) {
    context.addIssue({ code: 'custom', path: ['participants'], message: '[I-18] world_upgraded is a migration marker with no participants or causal refs' });
  }
  checkM8Envelope(event, context, '[I-18]');
  const payload = event.payload;
  if (payload.sourceEngineVersion !== '0.9.0' || payload.sourceSchemaVersion !== 9) {
    context.addIssue({ code: 'custom', path: ['payload'], message: '[I-18] The v8 upgrade marker must name source engine 0.9.0 / schema 9' });
  }
  if (payload.targetEngineVersion !== M8_ENGINE_VERSION || payload.targetSchemaVersion !== M8_SCHEMA_VERSION) {
    context.addIssue({ code: 'custom', path: ['payload'], message: '[I-18] The v8 upgrade marker must target engine 0.10.0 / schema 10' });
  }
  if (payload.targetContentVersion !== M8_CONTENT_PACK_VERSION) {
    context.addIssue({ code: 'custom', path: ['payload', 'targetContentVersion'], message: '[I-18] Upgrade marker must target content pack shinobi-m8@1.0.0' });
  }
  if (!m8OriginSchema.safeParse(payload.targetOrigin).success) {
    context.addIssue({ code: 'custom', path: ['payload', 'targetOrigin'], message: '[I-18] Upgrade marker target origin must be a valid M8 origin' });
  }
  if (payload.sourceLegacyEventsUnavailable !== payload.sourceArchiveFloorSequence - 1) {
    context.addIssue({ code: 'custom', path: ['payload', 'sourceLegacyEventsUnavailable'], message: '[I-18] Unavailable source history must match its archive floor' });
  }
});
export type M8WorldUpgradedEvent = z.infer<typeof m8WorldUpgradedEventSchema>;

const m8HistoricalStartSelectedEventSchema = z.object({
  ...m8EventEnvelope,
  type: z.literal('historical_start_selected'),
  payload: z.object({
    previousCharacterId: ID.nullable(),
    nextCharacterId: ID,
    prehistoryMonths: z.union([
      z.literal(0), z.literal(60), z.literal(120), z.literal(180), z.literal(240),
    ]),
  }).strict(),
}).strict().superRefine((event, context) => {
  if (event.budgetClass !== 'public_command') {
    context.addIssue({
      code: 'custom',
      path: ['budgetClass'],
      message: '[I-20] historical_start_selected must use the public_command budget class',
    });
  }
  if (event.commandExecutionId === null) {
    context.addIssue({
      code: 'custom',
      path: ['commandExecutionId'],
      message: '[I-20] historical_start_selected requires a command execution ID',
    });
  }
  checkM8Envelope(event, context, '[I-19]');
  if (!hasExactRefs(event.participants, [
    entityRef('character', event.payload.nextCharacterId),
    ...(event.payload.previousCharacterId === null
      ? []
      : [entityRef('character', event.payload.previousCharacterId)]),
  ])) {
    context.addIssue({
      code: 'custom',
      path: ['participants'],
      message: '[I-19] Participants must be the selected character and the optional previous controlled character',
    });
  }
});
export type HistoricalStartSelectedEvent = z.infer<typeof m8HistoricalStartSelectedEventSchema> & {
  readonly eventFormatVersion: 8;
  readonly type: 'historical_start_selected';
  readonly budgetClass: 'public_command';
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type M8RetaggedEvent = DistributiveOmit<Exclude<M7EmittedEvent, { type: 'world_upgraded' }>, 'eventFormatVersion'>
  & { eventFormatVersion: typeof M8_EVENT_FORMAT_VERSION };

/**
 * Re-emits a frozen M1–M7 event under the v8 envelope (design §4.1). The event
 * is validated by the frozen M7 emitted schema with its v7 format literal;
 * the M8 dedicated schemas stay authoritative for world_upgraded and
 * historical_start_selected.
 */
const m8RetagBridgeSchema = z.object({
  ...m8EventEnvelope,
  type: z.string().min(1).max(64),
  payload: z.unknown(),
}).strict().superRefine((event, context) => {
  checkM8Envelope(event, context, '[I-20]');
  if (event.type === 'world_upgraded' || event.type === 'historical_start_selected') {
    context.addIssue({
      code: 'custom',
      path: ['type'],
      message: '[I-18] This v8 variant must use its dedicated strict schema',
    });
    return;
  }
  const bridged = m7EmittedEventSchema.safeParse({ ...event, eventFormatVersion: 7 });
  if (!bridged.success) {
    context.addIssue({
      code: 'custom',
      message: bridged.error.issues[0]?.message ?? 'M8 event is not a re-emitted frozen M7 strict variant',
    });
  }
}) as unknown as z.ZodType<M8RetaggedEvent>;

const m8EmittedEventSchemaImpl = z.union([
  m8WorldUpgradedEventSchema,
  m8HistoricalStartSelectedEventSchema,
  m8RetagBridgeSchema,
]);

export type M8EmittedEvent = M8WorldUpgradedEvent | HistoricalStartSelectedEvent | M8RetaggedEvent;
export const m8EmittedEventSchema: z.ZodType<M8EmittedEvent> = m8EmittedEventSchemaImpl as unknown as z.ZodType<M8EmittedEvent>;

const m8ArchiveEventSchemaImpl = versionedArchiveUnion({
  original: z.union([
    m7ArchiveEventSchema,
    m8EmittedEventSchema,
  ]),
  emitted: m8EmittedEventSchema,
  eventFormatVersion: M8_EVENT_FORMAT_VERSION,
});

export const m8ArchiveEventSchema = m8ArchiveEventSchemaImpl;
export type M8ArchiveEvent = z.infer<typeof m8ArchiveEventSchema>;

// ---------------------------------------------------------------------------
// Schema 10 world state object (extends the frozen M5 shape; no new slice)
// ---------------------------------------------------------------------------

const m5EconomySchema = m5WorldStateObjectSchema.shape.economy;
const m8EconomySchema = m5EconomySchema.extend({
  settlements: z.array(m5EconomySchema.shape.settlements.element).min(M6_MIN_SETTLEMENTS).max(M6_MAX_SETTLEMENTS),
  accounts: z.array(m5EconomySchema.shape.accounts.element).max(M8_MAX_ACCOUNTS),
  ledger: z.array(m5EconomySchema.shape.ledger.element).max(M8_MAX_LEDGER_ENTRIES),
});

export const m8WorldStateObjectSchema = m5WorldStateObjectSchema.extend({
  origin: m8OriginSchema,
  schemaVersion: z.literal(M8_SCHEMA_VERSION),
  engineVersion: z.literal(M8_ENGINE_VERSION),
  events: z.array(m8ArchiveEventSchema).max(M8_MAX_EVENTS),
  politics: m6PoliticsSchema,
  economy: m8EconomySchema,
  currentMonthEventCount: z.number().int().min(0).max(M8_MONTH_EVENT_CAP),
  civics: civicsStateSchema,
  supernatural: m7SupernaturalSchema,
}).strict();

export type M8WorldStateObject = z.infer<typeof m8WorldStateObjectSchema>;
export type M8WorldState = M8WorldStateObject;
