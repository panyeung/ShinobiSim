import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { contentManifestSchema } from './registry';
import { rngSnapshotSchema } from './rng';

export const SCHEMA_VERSION = 4;
export const ENGINE_VERSION = '0.4.0';
export const MAX_EVENTS = 1000;
export const MAX_MONTHS_PER_COMMAND = 600;
export const MAX_COMMAND_LOG = 1000;
export const MAX_CHARACTERS = 32;
export const MAX_GOALS_PER_CHARACTER = 8;
export const MAX_COMPLETED_GOALS_PER_CHARACTER = 32;
export const MAX_RECENT_DECISIONS = 32;
export const MAX_EVENTS_PER_MONTH = 97;
export const MAX_BIRTHS_PER_MONTH = 32;
export const MAX_RELATIONSHIPS = 8192;
export const MAX_MENTOR_LINKS = 8192;
export const MAX_MEMORIES_PER_CHARACTER = 64;
/** One first record per ordered pair, so 32 characters bound the projection at 992. */
export const MAX_COMPLETED_TEACHINGS = MAX_CHARACTERS * (MAX_CHARACTERS - 1);
const MAX_CHARACTER_RECORDS = 256;
export const MAX_MEMORIES = MAX_CHARACTER_RECORDS * MAX_MEMORIES_PER_CHARACTER;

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
const M2_OBJECTIVE_ENVELOPE = { ...OBJECTIVE_ENVELOPE, eventFormatVersion: z.literal(2) };
const EVENT_ID = z.string().regex(/^evt_[0-9a-z]{6,32}$/);
const DIMENSION = z.number().int().min(-10000).max(10000);
const relationshipDimensionsSchema = z.object({
  trust: DIMENSION,
  affection: DIMENSION,
  fear: DIMENSION,
  obligation: DIMENSION,
  rivalry: DIMENSION,
}).strict();
export const RELATIONSHIP_DIMENSION_NAMES = ['trust', 'affection', 'fear', 'obligation', 'rivalry'] as const;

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

/**
 * One directed relationship edge. The reverse direction is a separate record
 * and is never implied; a missing edge means every dimension is zero.
 */
export const relationshipSchema = relationshipDimensionsSchema
  .extend({
    fromId: actorIdSchema,
    toId: actorIdSchema,
    updatedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    lastEventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  })
  .strict()
  .refine((edge) => edge.fromId !== edge.toId, { message: 'relationship cannot be a self-edge' });
export type Relationship = z.infer<typeof relationshipSchema>;

/**
 * An event reference owned by a character. Memories point at durable objective
 * events; they never replace or delete the event history.
 */
export const memorySchema = z.object({
  ownerId: actorIdSchema,
  eventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  salience: z.number().int().min(0).max(10000),
  confidence: z.number().int().min(0).max(10000),
  recordedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();
export type Memory = z.infer<typeof memorySchema>;

/**
 * One ordered teacher-learner mentor link. The first successful course fixes
 * the link for the pair; later courses never replace its event or month.
 */
export const mentorLinkSchema = z.object({
  teacherId: actorIdSchema,
  learnerId: actorIdSchema,
  establishedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  educationEventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
}).strict().refine((link) => link.teacherId !== link.learnerId, { message: 'mentor link must name two characters' });
export type MentorLink = z.infer<typeof mentorLinkSchema>;

/**
 * Durable evidence that a teacher completed a course for a learner. The first
 * record per ordered pair survives rolling-window eviction and defines
 * disciple eligibility even when the mentor link was skipped at capacity.
 */
export const completedTeachingSchema = z.object({
  teacherId: actorIdSchema,
  learnerId: actorIdSchema,
  eventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  completedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict().refine((record) => record.teacherId !== record.learnerId, { message: 'completed teaching must name two characters' });
export type CompletedTeaching = z.infer<typeof completedTeachingSchema>;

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

const m2ObjectiveEventSchemas = [
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('character_born'), payload: z.object({ characterId: ID, templateId: ID, locationId: ID }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('parentage_established'), payload: z.object({ childId: ID, biologicalParentIds: z.array(ID).max(2), socialParentIds: z.array(ID).max(4) }).strict() }).strict(),
  z.object({
    ...M2_OBJECTIVE_ENVELOPE,
    type: z.literal('relationship_changed'),
    payload: z.object({
      fromId: ID,
      toId: ID,
      before: relationshipDimensionsSchema,
      after: relationshipDimensionsSchema,
      causalEventIds: z.array(EVENT_ID).max(64),
    }).strict(),
  }).strict(),
  z.object({
    ...M2_OBJECTIVE_ENVELOPE,
    type: z.literal('relationship_effect_skipped'),
    payload: z.object({
      fromId: ID,
      toId: ID,
      dimensions: z.array(z.enum(RELATIONSHIP_DIMENSION_NAMES)).min(1),
      reason: z.literal('RELATIONSHIP_CAP'),
      sourceEventId: EVENT_ID,
    }).strict(),
  }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('education_started'), payload: z.object({ activityId: ID, teacherId: ID, learnerId: ID, skillId: ID, durationMonths: z.number().int().positive().max(1200) }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('education_progressed'), payload: z.object({ activityId: ID, teacherId: ID, learnerId: ID, skillId: ID, xpDelta: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), xpTotal: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), remainingMonths: z.number().int().min(0).max(1200) }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('education_completed'), payload: z.object({ activityId: ID, teacherId: ID, learnerId: ID, skillId: ID, outcome: z.enum(['completed', 'goal_reached']), goalId: ID }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('mentor_link_skipped'), payload: z.object({ teacherId: ID, learnerId: ID, educationEventId: EVENT_ID, reason: z.literal('MENTOR_LINK_CAP') }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('character_died'), payload: z.object({ characterId: ID, deathMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX), cause: z.literal('age'), cancelledGoalIds: z.array(ID).max(64), endedActivityIds: z.array(ID).max(64), wasFocused: z.boolean() }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('activity_interrupted'), payload: z.object({ activityId: ID, actorId: ID, reason: z.enum(['teacher_died', 'learner_died']) }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('legacy_focus_changed'), payload: z.object({ previousId: ID.nullable(), currentId: ID.nullable(), reason: z.enum(['observer_selected', 'observer_cleared', 'succession', 'no_eligible_heir']) }).strict() }).strict(),
];

export const worldEventSchema = z.union([
  legacyMonthAdvancedSchema,
  m1MonthAdvancedSchema,
  ...objectiveEventSchemas,
  ...m2ObjectiveEventSchemas,
]);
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
  goalIds: z.array(ID).max(8),
  activeActivityId: ID.nullable(),
  status: z.enum(['living', 'deceased']),
  deathMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
  deathCause: z.literal('age').nullable(),
  recentDecisionIds: z.array(z.object({
    decisionId: ID,
    monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    goalId: ID,
    actionId: ID,
  }).strict()).max(MAX_RECENT_DECISIONS),
  lastDecision: decisionEvidenceSchema.nullable(),
  heritableTraits: z.record(ID, z.tuple([
    z.number().int().min(0).max(15000),
    z.number().int().min(0).max(15000),
  ])),
}).strict().superRefine((character, context) => {
  if (character.status === 'living' && (character.goalIds.length < 2 || character.goalIds.length > MAX_GOALS_PER_CHARACTER)) {
    context.addIssue({ code: 'custom', path: ['goalIds'], message: 'a living character must have 2 to 8 open goals' });
  }
  if (character.status === 'deceased' && character.goalIds.length !== 0) {
    context.addIssue({ code: 'custom', path: ['goalIds'], message: 'a deceased character must have no open goals' });
  }
});

const trainingGoalSchema = z.object({
  goalId: ID,
  templateGoalId: ID,
  actorId: actorIdSchema,
  kind: z.literal('improve_skill'),
  targetId: ID,
  status: z.enum(['open', 'completed', 'cancelled']),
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
  status: z.enum(['open', 'completed', 'cancelled']),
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
  z.object({
    ...activityCommon,
    kind: z.literal('teach'),
    teacherId: actorIdSchema,
    learnerId: actorIdSchema,
    startEventId: EVENT_ID,
  }).strict(),
]);

export const parentageSchema = z.object({
  childId: actorIdSchema,
  biologicalParentIds: z.array(actorIdSchema).max(2),
  socialParentIds: z.array(actorIdSchema).max(4),
  establishedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();
export type Parentage = z.infer<typeof parentageSchema>;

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
  monthsAdvanced: z.number().int().min(0).max(MAX_MONTHS_PER_COMMAND),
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
  focusCharacterId: actorIdSchema.nullable(),
  parentage: z.array(parentageSchema).max(MAX_CHARACTERS),
  relationships: z.array(relationshipSchema).max(MAX_RELATIONSHIPS),
  memories: z.array(memorySchema).max(MAX_MEMORIES),
  mentorLinks: z.array(mentorLinkSchema).max(MAX_MENTOR_LINKS),
  completedTeachings: z.array(completedTeachingSchema).max(MAX_COMPLETED_TEACHINGS),
  archiveFloorSequence: z.number().int().min(1),
  legacyEventsUnavailable: z.number().int().nonnegative(),
  migrationSource: migrationSourceSchema.optional(),
}).strict().superRefine((state, ctx) => {
  const characterIds = new Set(state.characters.map((character) => character.characterId));
  state.relationships.forEach((edge, index) => {
    for (const [field, endpoint] of [['fromId', edge.fromId], ['toId', edge.toId]] as const) {
      if (!characterIds.has(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['relationships', index, field], message: `relationship names an unknown endpoint ${endpoint}` });
      }
    }
  });
  state.memories.forEach((memory, index) => {
    if (!characterIds.has(memory.ownerId)) {
      ctx.addIssue({ code: 'custom', path: ['memories', index, 'ownerId'], message: `memory names an unknown owner ${memory.ownerId}` });
    }
  });
  state.mentorLinks.forEach((link, index) => {
    for (const [field, endpoint] of [['teacherId', link.teacherId], ['learnerId', link.learnerId]] as const) {
      if (!characterIds.has(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['mentorLinks', index, field], message: `mentor link names an unknown endpoint ${endpoint}` });
      }
    }
  });
  const completedTeachingPairs = new Set<string>();
  state.completedTeachings.forEach((record, index) => {
    const pair = `${record.teacherId}->${record.learnerId}`;
    if (completedTeachingPairs.has(pair)) {
      ctx.addIssue({ code: 'custom', path: ['completedTeachings', index], message: `duplicate completed teaching ${pair}` });
    }
    completedTeachingPairs.add(pair);
    for (const [field, endpoint] of [['teacherId', record.teacherId], ['learnerId', record.learnerId]] as const) {
      if (!characterIds.has(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['completedTeachings', index, field], message: `completed teaching names an unknown endpoint ${endpoint}` });
      }
    }
  });
});

export type Character = z.infer<typeof characterSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type DecisionEvidence = z.infer<typeof decisionEvidenceSchema>;
export type WorldState = z.infer<typeof worldStateSchema>;
