import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import {
  m5CommandSchema,
  type M5CommandResult,
  type M5PublicCommand,
} from '../simulation/core/m5Commands';
import {
  M5_PROFESSION_IDS,
  type M5ArchiveEvent,
  type M5SandboxSettings,
  type M5WorldState,
} from '../simulation/core/m5Types';
import type { M5SaveOutcome, M5WorldListItem } from '../persistence/m5Store';

export type M5AdvanceCommand = Extract<M5PublicCommand, { readonly kind: 'advance' }>;
export type M5NonAdvanceCommand = Exclude<M5PublicCommand, { readonly kind: 'advance' }>;

export interface M5CalendarView {
  readonly year: number;
  readonly month: number;
}

export interface M5HealthProjection {
  readonly vitality: number;
  readonly energy: number;
  readonly injuries: readonly {
    readonly area: 'head' | 'torso' | 'arm' | 'leg';
    readonly level: 1 | 2 | 3;
    readonly remainingRecoveryMonths: number;
  }[];
  readonly captivity: {
    readonly captorCharacterId: string;
    readonly capturedMonthIndex: number;
  } | null;
  readonly lastEscapeAttemptMonthIndex: number | null;
  readonly lastCaptivityExitMonthIndex: number | null;
}

export interface M5ActivityProjection {
  readonly activityId: string;
  readonly actorId: string;
  readonly goalId: string;
  readonly kind: 'train' | 'travel' | 'teach';
  readonly targetId: string;
  readonly startMonthIndex: number;
  readonly durationMonths: number;
  readonly remainingMonths: number;
  readonly progress: number;
  readonly interruptionPolicy: 'none' | 'contract_terminal';
  readonly edgeIds: readonly string[];
  readonly contractId: string | null;
  readonly teacherId: string | null;
  readonly learnerId: string | null;
}

export interface M5CharacterRosterEntry {
  readonly characterId: string;
  readonly templateId: string;
  readonly displayNameKey: string | null;
  readonly status: 'living' | 'deceased';
  readonly controlled: boolean;
  readonly ageMonths: number;
  readonly birthMonthIndex: number;
  readonly deathMonthIndex: number | null;
  readonly deathCause: 'age' | 'combat' | null;
  readonly locationId: string;
  readonly professionId: string | null;
  readonly professionDisplayNameKey: string | null;
  readonly bloodlineId: string | null;
  readonly bloodlineDisplayNameKey: string | null;
  readonly clanId: string | null;
  readonly isClanLeader: boolean;
  readonly clanLeaderOf: readonly string[];
  readonly officeIds: readonly string[];
  readonly skillIds: readonly string[];
  readonly health: M5HealthProjection;
  readonly activity: M5ActivityProjection | null;
  readonly openGoalCount: number;
}

export interface M5ContentCounts {
  readonly namedNpcs: number;
  readonly clans: number;
  readonly settlements: number;
  readonly bloodlines: number;
  readonly techniques: number;
  readonly professions: number;
}

export interface M5WorldSummary {
  readonly worldId: string;
  readonly seed: string;
  readonly revision: number;
  readonly monthIndex: number;
  readonly calendar: M5CalendarView;
  readonly controlledCharacterId: string | null;
  readonly controlledCharacter: M5CharacterRosterEntry | null;
  readonly contentCounts: M5ContentCounts;
  readonly sandbox: M5SandboxSettings;
  readonly origin: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentHash: string;
  readonly archive: {
    readonly archiveFloorSequence: number;
    readonly headSequence: number;
    readonly worldUpgradedSequence: number;
    readonly legacyEventsUnavailable: number;
    readonly rollingWindowEventCount: number;
  };
}

export interface M5CharacterRoster {
  readonly revision: number;
  readonly monthIndex: number;
  readonly controlledCharacterId: string | null;
  readonly focusCharacterId: string | null;
  readonly characters: readonly M5CharacterRosterEntry[];
}

export interface M5ClanMemberView {
  readonly characterId: string;
  readonly templateId: string;
  readonly displayNameKey: string | null;
  readonly status: 'living' | 'deceased';
  readonly ageMonths: number;
  readonly professionId: string | null;
  readonly bloodlineId: string | null;
  readonly membershipStatus: 'active' | 'inactive';
  readonly isLeader: boolean;
  readonly officeIds: readonly string[];
}

export interface M5ClanViewEntry {
  readonly clanId: string;
  readonly displayNameKey: string | null;
  readonly leaderCharacterId: string | null;
  readonly members: readonly M5ClanMemberView[];
  readonly activeMemberCount: number;
  readonly livingActiveMemberCount: number;
}

export interface M5ClanView {
  readonly revision: number;
  readonly monthIndex: number;
  readonly clans: readonly M5ClanViewEntry[];
}

export interface M5RelationshipProjection {
  readonly fromId: string;
  readonly toId: string;
  readonly trust: number;
  readonly affection: number;
  readonly fear: number;
  readonly obligation: number;
  readonly rivalry: number;
  readonly updatedMonthIndex: number;
  readonly lastEventId: string;
}

export interface M5TechniqueMastery {
  readonly techniqueId: string;
  readonly displayNameKey: string;
  readonly skillId: string;
  readonly masteryXp: number;
}

export interface M5CharacterInspector {
  readonly revision: number;
  readonly monthIndex: number;
  readonly characterId: string;
  readonly character: M5CharacterRosterEntry;
  readonly values: {
    readonly aptitudeBP: number;
    readonly attributes: Readonly<Record<string, number>>;
    readonly skills: Readonly<Record<string, { readonly xp: number }>>;
    readonly heritableTraits: Readonly<Record<string, readonly [number, number]>>;
  };
  readonly goals: M5WorldState['goals'];
  readonly relationships: readonly M5RelationshipProjection[];
  readonly mentorLinks: {
    readonly teacherOf: readonly {
      readonly learnerId: string;
      readonly establishedMonthIndex: number;
      readonly educationEventId: string;
    }[];
    readonly learnerOf: readonly {
      readonly teacherId: string;
      readonly establishedMonthIndex: number;
      readonly educationEventId: string;
    }[];
  };
  readonly completedTeachings: {
    readonly taught: readonly {
      readonly learnerId: string;
      readonly eventId: string;
      readonly completedMonthIndex: number;
    }[];
    readonly learned: readonly {
      readonly teacherId: string;
      readonly eventId: string;
      readonly completedMonthIndex: number;
    }[];
  };
  readonly techniques: readonly M5TechniqueMastery[];
  readonly succession: {
    readonly controlled: boolean;
    readonly clanLeaderOf: readonly string[];
    readonly biologicalParentIds: readonly string[];
    readonly socialParentIds: readonly string[];
    readonly children: readonly {
      readonly characterId: string;
      readonly biological: boolean;
      readonly social: boolean;
      readonly status: 'living' | 'deceased';
    }[];
    readonly successors: readonly {
      readonly characterId: string;
      readonly tier: 'descendant' | 'blood' | 'social' | 'disciple';
      readonly distance: number;
      readonly wouldInherit: boolean;
    }[];
  };
}

export interface M5CharacterBiography {
  readonly revision: number;
  readonly monthIndex: number;
  readonly characterId: string;
  readonly templateId: string;
  readonly displayNameKey: string | null;
  readonly status: 'living' | 'deceased';
  readonly birthMonthIndex: number;
  readonly deathMonthIndex: number | null;
  readonly deathCause: 'age' | 'combat' | null;
  readonly archiveEventCount: number;
  readonly eventCountsByType: Readonly<Record<string, number>>;
  readonly firstEventSequence: number | null;
  readonly lastEventSequence: number | null;
  readonly recentEvents: readonly M5ArchiveEvent[];
  readonly archive: {
    readonly archiveFloorSequence: number;
    readonly headSequence: number;
    readonly completeHistoryEventCount: number;
    readonly rollingWindowEventCount: number;
    readonly eventCountOutsideRollingWindow: number;
  };
  readonly clanId: string | null;
  readonly clanLeaderOf: readonly string[];
  readonly parentage: {
    readonly biologicalParentIds: readonly string[];
    readonly socialParentIds: readonly string[];
    readonly establishedMonthIndex: number;
  } | null;
}

export interface M5CharacterLookupError {
  readonly error: 'CHARACTER_NOT_FOUND';
  readonly characterId: string;
}

export type M5CharacterLookupResult<T> = T | M5CharacterLookupError;

export interface M5ArchiveHistoryFilters {
  readonly types?: readonly string[];
  readonly participantId?: string;
  readonly monthFrom?: number;
  readonly monthTo?: number;
}

export interface M5ArchiveHistoryPage {
  readonly worldId: string;
  readonly revision: number;
  readonly totalArchiveEvents: number;
  readonly matchedEventCount: number;
  readonly pageIndex: number;
  readonly pageSize: number;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly events: readonly M5ArchiveEvent[];
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly rollingWindowEventCount: number;
}

export interface M5CancelledAdvanceResult {
  readonly status: 'cancelled';
  readonly commandId: string;
  readonly revision: number;
  readonly monthsCompleted: number;
  readonly monthsRequested: number;
}

export type M5AdvanceResult = M5CommandResult | M5CancelledAdvanceResult;

export interface M5AdvanceProgress {
  readonly completedMonths: number;
  readonly totalMonths: number;
  readonly revision: number;
  readonly monthIndex: number;
}

export type M5ProgressListener = (progress: M5AdvanceProgress) => void | Promise<void>;

const monthIndexSchema = z.number().int().min(0).max(MAX_MONTH_INDEX);
const archiveHistoryFiltersSchema = z.object({
  types: z.array(z.string().min(1).max(64)).min(1).max(16).optional(),
  participantId: z.string().min(1).max(64).optional(),
  monthFrom: monthIndexSchema.optional(),
  monthTo: monthIndexSchema.optional(),
}).strict().refine(
  (filters) => filters.monthFrom === undefined || filters.monthTo === undefined || filters.monthFrom <= filters.monthTo,
  { path: ['monthTo'], message: 'monthTo must not be before monthFrom' },
);

export const m5EngineQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('world_summary') }).strict(),
  z.object({ kind: z.literal('character_roster') }).strict(),
  z.object({
    kind: z.literal('character_inspector'),
    payload: z.object({ characterId: z.string().min(1).max(64) }).strict(),
  }).strict(),
  z.object({ kind: z.literal('clan_view') }).strict(),
  z.object({
    kind: z.literal('recent_events'),
    payload: z.object({ limit: z.number().int().min(1).max(200) }).strict(),
  }).strict(),
  z.object({
    kind: z.literal('archive_history'),
    payload: z.object({
      pageIndex: z.number().int().min(0).max(1_000_000),
      pageSize: z.number().int().min(1).max(200),
      filters: archiveHistoryFiltersSchema.optional(),
    }).strict(),
  }).strict(),
  z.object({
    kind: z.literal('character_biography'),
    payload: z.object({
      characterId: z.string().min(1).max(64),
      limit: z.number().int().min(1).max(200).optional(),
    }).strict(),
  }).strict(),
]);
export type M5EngineQuery = z.infer<typeof m5EngineQuerySchema>;

export type M5EngineQueryResult =
  | { readonly kind: 'world_summary'; readonly value: M5WorldSummary }
  | { readonly kind: 'character_roster'; readonly value: M5CharacterRoster }
  | { readonly kind: 'character_inspector'; readonly value: M5CharacterLookupResult<M5CharacterInspector> }
  | { readonly kind: 'clan_view'; readonly value: M5ClanView }
  | { readonly kind: 'recent_events'; readonly value: readonly M5ArchiveEvent[] }
  | { readonly kind: 'archive_history'; readonly value: M5ArchiveHistoryPage }
  | { readonly kind: 'character_biography'; readonly value: M5CharacterLookupResult<M5CharacterBiography> };

const m5ProfessionIdSchema = z.string().refine(
  (value) => (M5_PROFESSION_IDS as readonly string[]).includes(value),
  { message: 'Unknown M5 starting profession' },
);

export const m5WorkerOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    seed: z.string().min(1).max(128),
    professionId: m5ProfessionIdSchema.nullable().optional(),
  }).strict(),
  z.object({ type: z.literal('load'), worldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('listStored') }).strict(),
  z.object({ type: z.literal('migrateStored'), sourceWorldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('save') }).strict(),
  z.object({ type: z.literal('command'), command: m5CommandSchema }).strict(),
  z.object({ type: z.literal('advance'), command: m5CommandSchema }).strict(),
  z.object({ type: z.literal('cancel'), commandId: z.string().min(1).max(160) }).strict(),
  z.object({ type: z.literal('query'), query: m5EngineQuerySchema }).strict(),
  z.object({ type: z.literal('export'), worldId: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('importPortable'), text: z.string() }).strict(),
]);
export type M5WorkerOperation = z.infer<typeof m5WorkerOperationSchema>;

export const m5WorkerRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  operation: m5WorkerOperationSchema,
}).strict();
export type M5WorkerRequest = z.infer<typeof m5WorkerRequestSchema>;

export const M5_WORKER_ERROR_CODES = [
  'INVALID_REQUEST',
  'INVALID_QUERY',
  'NO_WORLD',
  'NOT_FOUND',
  'CORRUPT',
  'STALE_HEAD',
  'SAVE_CONFLICT',
  'MIGRATION_CONFLICT',
  'EXPORT_TOO_LARGE',
  'IMPORT_TOO_LARGE',
  'IMPORT_INVALID_JSON',
  'IMPORT_INVALID_FORMAT',
  'IMPORT_INVALID_STATE',
  'IMPORT_INCOMPATIBLE',
  'IMPORT_CHECKSUM_MISMATCH',
  'ARCHIVE_ERROR',
  'ENGINE_ERROR',
  'WORKER_FAILED',
  'CLIENT_CLOSED',
  'PROTOCOL_ERROR',
] as const;
export type M5WorkerErrorCode = (typeof M5_WORKER_ERROR_CODES)[number];

export const m5WorkerErrorSchema = z.object({
  code: z.enum(M5_WORKER_ERROR_CODES),
  message: z.string(),
}).strict();
export type M5WorkerErrorPayload = z.infer<typeof m5WorkerErrorSchema>;

export const m5WorkerProgressSchema = z.object({
  completedMonths: z.number().int().min(0),
  totalMonths: z.number().int().min(1),
  revision: z.number().int().min(0),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();

export const m5WorkerProgressMessageSchema = z.object({
  requestId: z.string().min(1).max(128),
  progress: m5WorkerProgressSchema,
}).strict();
export type M5WorkerProgressMessage = {
  readonly requestId: string;
  readonly progress: M5AdvanceProgress;
};

export const m5WorkerResponseSchema = z.union([
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(true),
    value: z.unknown(),
  }).strict(),
  z.object({
    requestId: z.string().min(1).max(128),
    ok: z.literal(false),
    error: m5WorkerErrorSchema,
  }).strict(),
]);
export type M5WorkerResponse =
  | { readonly requestId: string; readonly ok: true; readonly value: unknown }
  | { readonly requestId: string; readonly ok: false; readonly error: M5WorkerErrorPayload };

export type M5WorkerValue =
  | M5WorldState
  | M5CommandResult
  | M5AdvanceResult
  | M5EngineQueryResult
  | readonly M5WorldListItem[]
  | M5SaveOutcome
  | string
  | boolean;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
