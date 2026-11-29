import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { contentManifestSchema } from './registry';
import { rngSnapshotSchema } from './rng';

export const SCHEMA_VERSION = 2;
export const ENGINE_VERSION = '0.2.0';
export const MAX_EVENTS = 1000;
export const MAX_MONTHS_PER_COMMAND = 600;
export const MAX_COMMAND_LOG = 1000;
export const MAX_CHARACTERS = 32;
export const MAX_GOALS_PER_CHARACTER = 8;
export const MAX_COMPLETED_GOALS_PER_CHARACTER = 32;
export const MAX_RECENT_DECISIONS = 32;
export const MAX_EVENTS_PER_MONTH = 97;

const HASH = /^sha256:[0-9a-f]{64}$/;
const FACTOR = z.number().int().min(0).max(10000);
const ID = z.string().min(1).max(64);
const OBJECTIVE_ENVELOPE = {
  eventFormatVersion: z.literal(1),
  id: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1),
  participants: z.array(ID).max(32),
  causalRefs: z.array(z.string().regex(/^evt_[0-9a-z]{6,32}$/)).max(64),
  visibility: z.literal('objective'),
};

export const worldIdSchema = z.string().regex(/^world_[0-9a-f]{12}$/).brand<'WorldId'>();
export const actorIdSchema = z.string().regex(/^[a-z][a-z0-9]*_[a-z0-9]{3,32}$/).brand<'ActorId'>();
export const eventIdSchema = z.string().regex(/^evt_[0-9a-z]{6,32}$/).brand<'EventId'>();
export const commandIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,159}$/, 'command id must be a short opaque token')
  .brand<'CommandId'>();

export type WorldId = z.infer<typeof worldIdSchema>;
export type ActorId = z.infer<typeof actorIdSchema>;
export type EventId = z.infer<typeof eventIdSchema>;
export type CommandId = z.infer<typeof commandIdSchema>;

const legacyMonthAdvancedSchema = z
  .object({
    id: eventIdSchema,
    monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    sequence: z.number().int().min(1),
    type: z.literal('month_advanced'),
    payload: z.object({
      year: z.number().int().min(1).max(9999),
      month: z.number().int().min(1).max(12),
      pulse: z.number().int().min(0).max(9999),
    }).strict(),
  })
  .strict();

const m1MonthAdvancedSchema = z.object({
  ...OBJECTIVE_ENVELOPE,
  type: z.literal('month_advanced'),
  payload: z.object({
    year: z.number().int().min(1).max(9999),
    month: z.number().int().min(1).max(12),
    pulse: z.number().int().min(0).max(9999),
  }).strict(),
}).strict();

const objectiveEventSchemas = [
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('character_initialized'), payload: z.object({ characterId: ID, templateId: ID }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('goal_selected'), payload: z.object({ characterId: ID, goalId: ID, score: z.number().int().min(0).max(10000), reasonCodes: z.array(z.string().min(1)).max(8) }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('activity_started'), payload: z.object({ characterId: ID, goalId: ID, activityId: ID, kind: z.enum(['train', 'travel']), targetId: ID }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('skill_progressed'), payload: z.object({ characterId: ID, activityId: ID, skillId: ID, xpDelta: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), xpTotal: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('travel_edge_arrived'), payload: z.object({ characterId: ID, activityId: ID, edgeId: ID, fromLocationId: ID, toLocationId: ID }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('activity_completed'), payload: z.object({ characterId: ID, activityId: ID, goalId: ID, outcome: z.literal('completed') }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('goal_cycle_completed'), payload: z.object({ characterId: ID, templateGoalId: ID, completedGoalId: ID, nextGoalId: ID, cycleIndex: z.number().int().nonnegative() }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('world_migrated'), payload: z.object({ sourceWorldId: ID, sourceChecksum: z.string().regex(HASH), sourceEngineVersion: z.string().min(1), sourceSchemaVersion: z.number().int().positive(), targetEngineVersion: z.string().min(1), targetSchemaVersion: z.number().int().positive() }).strict() }).strict(),
];

export const worldEventSchema = z.union([legacyMonthAdvancedSchema, m1MonthAdvancedSchema, ...objectiveEventSchemas]);
export type WorldEvent = z.infer<typeof worldEventSchema>;

const goalReasonSchema = z.enum([
  'GOAL_PROGRESS', 'GOAL_URGENCY', 'GOAL_FEASIBILITY', 'GOAL_CONTINUITY',
  'GOAL_STARVATION_OVERRIDE', 'TIE_SEEDED', 'NO_VALID_GOAL', 'NO_VALID_ACTION',
  'NO_ROUTE', 'ALREADY_AT_TARGET', 'INVALID_TARGET', 'ACTIVITY_ALREADY_ACTIVE',
]);

const goalFactorsSchema = z.object({
  progress: FACTOR,
  urgency: FACTOR,
  feasibility: FACTOR,
  continuity: FACTOR,
}).strict();
const actionFactorsSchema = z.object({
  goalFit: FACTOR,
  expectedProgress: FACTOR,
  durationCost: FACTOR,
  feasibility: FACTOR,
}).strict();

const goalCandidateSchema = z.object({
  goalId: ID,
  score: FACTOR,
  factors: goalFactorsSchema,
}).strict();
const actionCandidateSchema = z.object({
  actionId: ID,
  kind: z.enum(['train', 'travel']),
  targetId: ID,
  durationMonths: z.number().int().positive().max(1200),
  progressDelta: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  remainingGoal: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  score: FACTOR,
  factors: actionFactorsSchema,
}).strict();

export const decisionEvidenceSchema = z.object({
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  weightsVersion: z.literal('m1-selector-v1'),
  goalCandidates: z.array(goalCandidateSchema).max(8),
  actionCandidates: z.array(actionCandidateSchema).max(8),
  selectedGoalId: ID,
  selectedActionId: ID.nullable(),
  selectedGoalCycleIndex: z.number().int().nonnegative(),
  selectedActionCycleIndex: z.number().int().nonnegative().nullable(),
  tieIndex: z.number().int().nonnegative().optional(),
  rngStateAfterTie: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  reasonCodes: z.array(goalReasonSchema).max(8),
}).strict();

const skillMapSchema = z.record(ID, z.object({ xp: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict()).superRefine((skills, context) => {
  if (Object.keys(skills).length > 16) context.addIssue({ code: 'custom', message: 'a character can have at most 16 skills' });
});

export const characterSchema = z.object({
  characterId: actorIdSchema,
  templateId: ID,
  controller: z.literal('ai'),
  birthMonthIndex: z.number().int().min(-1200).max(MAX_MONTH_INDEX),
  ageMonths: z.number().int().nonnegative(),
  aptitudeBP: z.number().int().min(5000).max(15000),
  locationId: ID,
  attributes: z.record(ID, z.number().int().min(0).max(10000)),
  skills: skillMapSchema,
  goalIds: z.array(ID).min(2).max(8),
  activeActivityId: ID.nullable(),
  recentDecisionIds: z.array(z.object({
    decisionId: ID,
    monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    goalId: ID,
    actionId: ID,
  }).strict()).max(MAX_RECENT_DECISIONS),
  lastDecision: decisionEvidenceSchema.nullable(),
}).strict();

const trainingGoalSchema = z.object({
  goalId: ID,
  templateGoalId: ID,
  actorId: actorIdSchema,
  kind: z.literal('improve_skill'),
  targetId: ID,
  status: z.enum(['open', 'completed']),
  cycleIndex: z.number().int().nonnegative(),
  cycleStartXp: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  progress: z.number().int().nonnegative().max(1_000_000_000),
  targetXP: z.number().int().positive().max(1_000_000_000),
  createdMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  waitMonths: z.number().int().min(0).max(1_000_000),
}).strict();
const travelGoalSchema = z.object({
  goalId: ID,
  templateGoalId: ID,
  actorId: actorIdSchema,
  kind: z.literal('reach_location'),
  targetId: ID,
  status: z.enum(['open', 'completed']),
  cycleIndex: z.number().int().nonnegative(),
  cycleOffset: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(1),
  createdMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  waitMonths: z.number().int().min(0).max(1_000_000),
}).strict();
export const goalSchema = z.discriminatedUnion('kind', [trainingGoalSchema, travelGoalSchema]);

const activityCommon = {
  activityId: ID,
  actorId: actorIdSchema,
  goalId: ID,
  targetId: ID,
  startMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  durationMonths: z.number().int().positive().max(1200),
  remainingMonths: z.number().int().positive().max(1200),
  progress: z.number().int().nonnegative().max(1200),
  status: z.literal('active'),
  outcome: z.null(),
  interruptionPolicy: z.literal('none'),
  resourceReservations: z.array(z.never()).max(0),
};
export const activitySchema = z.discriminatedUnion('kind', [
  z.object({ ...activityCommon, kind: z.literal('train') }).strict(),
  z.object({
    ...activityCommon,
    kind: z.literal('travel'),
    edgeIds: z.array(ID).min(1).max(64),
    currentLegIndex: z.number().int().nonnegative().max(63),
    currentLegRemaining: z.number().int().positive().max(1200),
  }).strict(),
]);

export const migrationSourceSchema = z.object({
  worldId: ID,
  archiveChecksum: z.string().regex(HASH),
  engineVersion: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  contentManifestHash: z.string().regex(HASH),
}).strict();

export const commandLogEntrySchema = z.object({
  commandId: commandIdSchema,
  fingerprint: z.string().regex(HASH),
  revisionAfter: z.number().int().min(0),
  monthsAdvanced: z.number().int().min(1).max(MAX_MONTHS_PER_COMMAND),
}).strict();
export type CommandLogEntry = z.infer<typeof commandLogEntrySchema>;

export const worldStateSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  engineVersion: z.literal(ENGINE_VERSION),
  worldId: worldIdSchema,
  seed: z.string().min(1).max(128),
  clock: z.object({ monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX) }).strict(),
  revision: z.number().int().nonnegative(),
  tickCount: z.number().int().nonnegative(),
  controllerId: actorIdSchema,
  content: contentManifestSchema,
  rng: rngSnapshotSchema,
  eventSequence: z.number().int().nonnegative(),
  events: z.array(worldEventSchema).max(MAX_EVENTS),
  commandLog: z.array(commandLogEntrySchema).max(MAX_COMMAND_LOG),
  diagnostics: z.object({ lastPulse: z.number().int().min(0).max(9999), eventsDropped: z.number().int().nonnegative() }).strict(),
  characters: z.array(characterSchema).max(MAX_CHARACTERS),
  goals: z.array(goalSchema).max(MAX_CHARACTERS * (MAX_GOALS_PER_CHARACTER + MAX_COMPLETED_GOALS_PER_CHARACTER)),
  activities: z.array(activitySchema).max(MAX_CHARACTERS),
  migrationSource: migrationSourceSchema.optional(),
}).strict();

export type Character = z.infer<typeof characterSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type DecisionEvidence = z.infer<typeof decisionEvidenceSchema>;
export type WorldState = z.infer<typeof worldStateSchema>;
