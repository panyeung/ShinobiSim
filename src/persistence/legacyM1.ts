import { z } from 'zod';

import { MAX_MONTH_INDEX, monthIndexToCalendar } from '../simulation/core/clock';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../simulation/core/ids';
import { assertWorldInvariants } from '../simulation/core/invariants';
import { contentManifestSchema, createM1Registry } from '../simulation/core/registry';
import { RNG_ALGORITHM, RNG_VERSION, rngSnapshotSchema } from '../simulation/core/rng';
import { equalAlleleTraits } from '../simulation/core/state';
import {
  ENGINE_VERSION,
  MAX_CHARACTERS,
  MAX_COMMAND_LOG,
  MAX_COMPLETED_GOALS_PER_CHARACTER,
  MAX_EVENTS,
  MAX_EVENTS_PER_MONTH,
  MAX_GOALS_PER_CHARACTER,
  MAX_MONTHS_PER_COMMAND,
  SCHEMA_VERSION,
  actorIdSchema,
  worldIdSchema,
  worldStateSchema,
  type WorldEvent,
  type WorldState,
} from '../simulation/core/types';

/**
 * Frozen M1 (engine 0.2.0 / schema 2) contract. This module is the import
 * boundary for saves written by the accepted M1 build: it validates the exact
 * historical shape and maps it to M2 without calling any live M1 constructor
 * or the live M0 converter.
 */
export const M1_ENGINE_VERSION = '0.2.0';
export const M1_SCHEMA_VERSION = 2;
const SAVE_FORMAT = 'shinobi-chronicles-save';
const SAVE_FORMAT_VERSION = 1;
const HASH = /^sha256:[0-9a-f]{64}$/;
const EVENT_ID = /^evt_[0-9a-z]{6,32}$/;
const FACTOR = z.number().int().min(0).max(10000);
const ID = z.string().min(1).max(64);
const OBJECTIVE_ENVELOPE = {
  eventFormatVersion: z.literal(1),
  id: z.string().regex(EVENT_ID),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1),
  participants: z.array(ID).max(32),
  causalRefs: z.array(z.string().regex(EVENT_ID)).max(64),
  visibility: z.literal('objective'),
};
const MONTH_PAYLOAD = z.object({
  year: z.number().int().min(1).max(9999),
  month: z.number().int().min(1).max(12),
  pulse: z.number().int().min(0).max(9999),
}).strict();

const legacyMonthAdvancedSchema = z.object({
  id: z.string().regex(EVENT_ID),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1),
  type: z.literal('month_advanced'),
  payload: MONTH_PAYLOAD,
}).strict();

const m1MonthAdvancedSchema = z.object({
  ...OBJECTIVE_ENVELOPE,
  type: z.literal('month_advanced'),
  payload: MONTH_PAYLOAD,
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

const m1EventSchema = z.union([legacyMonthAdvancedSchema, m1MonthAdvancedSchema, ...objectiveEventSchemas]);
export type M1WorldEvent = z.infer<typeof m1EventSchema>;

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
const decisionEvidenceSchema = z.object({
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
const characterSchema = z.object({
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
  }).strict()).max(32),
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
const goalSchema = z.discriminatedUnion('kind', [trainingGoalSchema, travelGoalSchema]);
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
const activitySchema = z.discriminatedUnion('kind', [
  z.object({ ...activityCommon, kind: z.literal('train') }).strict(),
  z.object({
    ...activityCommon,
    kind: z.literal('travel'),
    edgeIds: z.array(ID).min(1).max(64),
    currentLegIndex: z.number().int().nonnegative().max(63),
    currentLegRemaining: z.number().int().positive().max(1200),
  }).strict(),
]);
const migrationSourceSchema = z.object({
  worldId: ID,
  archiveChecksum: z.string().regex(HASH),
  engineVersion: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  contentManifestHash: z.string().regex(HASH),
}).strict();
const commandLogEntrySchema = z.object({
  commandId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,159}$/),
  fingerprint: z.string().regex(HASH),
  revisionAfter: z.number().int().min(0),
  monthsAdvanced: z.number().int().min(1).max(MAX_MONTHS_PER_COMMAND),
}).strict();

const m1StateSchema = z.object({
  schemaVersion: z.literal(M1_SCHEMA_VERSION),
  engineVersion: z.literal(M1_ENGINE_VERSION),
  worldId: worldIdSchema,
  seed: z.string().min(1).max(128),
  clock: z.object({ monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX) }).strict(),
  revision: z.number().int().nonnegative(),
  tickCount: z.number().int().nonnegative(),
  controllerId: actorIdSchema,
  content: contentManifestSchema,
  rng: rngSnapshotSchema,
  eventSequence: z.number().int().nonnegative(),
  events: z.array(m1EventSchema).max(MAX_EVENTS),
  commandLog: z.array(commandLogEntrySchema).max(MAX_COMMAND_LOG),
  diagnostics: z.object({ lastPulse: z.number().int().min(0).max(9999), eventsDropped: z.number().int().nonnegative() }).strict(),
  characters: z.array(characterSchema).max(MAX_CHARACTERS),
  goals: z.array(goalSchema).max(MAX_CHARACTERS * (MAX_GOALS_PER_CHARACTER + MAX_COMPLETED_GOALS_PER_CHARACTER)),
  activities: z.array(activitySchema).max(MAX_CHARACTERS),
  migrationSource: migrationSourceSchema.optional(),
}).strict();

const m1EnvelopeSchema = z.object({
  format: z.literal(SAVE_FORMAT),
  formatVersion: z.literal(SAVE_FORMAT_VERSION),
  hashAlgorithm: z.literal(HASH_VERSION),
  engineVersion: z.literal(M1_ENGINE_VERSION),
  contentManifestHash: z.string().regex(HASH),
  checksum: z.string().regex(HASH),
  exportedAtEpochMs: z.number().int().nonnegative(),
  state: z.unknown(),
}).strict();

export type M1State = z.infer<typeof m1StateSchema>;
export type M1Archive = z.infer<typeof m1EnvelopeSchema> & { state: M1State };

export function validateM1Archive(value: unknown): M1Archive {
  const envelope = m1EnvelopeSchema.parse(value);
  const state = m1StateSchema.parse(envelope.state);
  if (envelope.contentManifestHash !== state.content.hash) throw new Error('M1 archive content hash does not match its state');
  if (hashCanonical({ definitionFormat: 1, packs: state.content.packs }) !== state.content.hash) {
    throw new Error('M1 content manifest hash is invalid');
  }
  if (hashCanonical(state) !== envelope.checksum) throw new Error('M1 archive checksum does not match its state');
  const problems = checkM1Invariants(state);
  if (problems.length > 0) throw new Error(`M1 archive violates frozen invariants: ${problems.join('; ')}`);
  return { ...envelope, state };
}

function checkM1Invariants(state: M1State): string[] {
  const problems: string[] = [];
  if (state.tickCount !== state.clock.monthIndex) problems.push('tickCount does not match monthIndex');
  if (state.events.length + state.diagnostics.eventsDropped !== state.eventSequence) {
    problems.push('event queue accounting is invalid');
  }
  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  const seenEventIds = new Set<string>();
  const knownCharacterIds = new Set<string>(state.characters.map((character) => character.characterId));
  let previousMonth = -1;
  for (let index = 0; index < state.events.length; index += 1) {
    const event = state.events[index]!;
    const label = `event ${event.id}`;
    if (seenEventIds.has(event.id)) problems.push(`duplicate ${label}`);
    if (event.sequence !== firstRetainedSequence + index) problems.push(`${label} sequence is invalid`);
    if (event.monthIndex < previousMonth || event.monthIndex > state.clock.monthIndex) {
      problems.push(`${label} month is invalid`);
    }
    previousMonth = event.monthIndex;
    if (event.id !== formatSequenceId('evt', event.sequence)) problems.push(`${label} id is invalid`);
    if (event.type === 'month_advanced') {
      const calendar = monthIndexToCalendar(event.monthIndex);
      if (event.payload.year !== calendar.year || event.payload.month !== calendar.month) {
        problems.push(`${label} calendar payload is invalid`);
      }
    }
    if ('eventFormatVersion' in event) {
      if (event.participants.some((id) => !knownCharacterIds.has(id))) problems.push(`${label} has an unknown participant`);
      if (event.causalRefs.some((id) => !seenEventIds.has(id))) problems.push(`${label} has an unresolvable causal reference`);
    }
    seenEventIds.add(event.id);
  }
  if (state.events.length > MAX_EVENTS) problems.push(`retained events exceed the bound of ${MAX_EVENTS}`);
  const goalIds = new Set(state.goals.map((goal) => goal.goalId));
  if (goalIds.size !== state.goals.length) problems.push('goal IDs must be unique');
  const activityIds = new Set(state.activities.map((activity) => activity.activityId));
  if (activityIds.size !== state.activities.length) problems.push('activity IDs must be unique');
  for (const character of state.characters) {
    if (character.ageMonths !== state.clock.monthIndex - character.birthMonthIndex) problems.push(`character ${character.characterId} age is invalid`);
    const openGoalIds = state.goals.filter((goal) => goal.actorId === character.characterId && goal.status === 'open').map((goal) => goal.goalId).sort();
    if ([...character.goalIds].sort().join('|') !== openGoalIds.join('|')) problems.push(`character ${character.characterId} goal IDs are invalid`);
    if (character.activeActivityId !== null && !activityIds.has(character.activeActivityId)) problems.push(`character ${character.characterId} activity is unknown`);
  }
  const monthEventCounts = new Map<number, number>();
  for (const event of state.events) monthEventCounts.set(event.monthIndex, (monthEventCounts.get(event.monthIndex) ?? 0) + 1);
  for (const [month, count] of monthEventCounts) {
    if (count > MAX_EVENTS_PER_MONTH) problems.push(`month ${month} has too many retained events`);
  }
  if (state.worldId !== deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${state.content.hash}|${state.seed}`)) {
    problems.push('world ID derivation is invalid');
  }
  if (state.controllerId !== deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`)) {
    problems.push('controller ID derivation is invalid');
  }
  if (!rngSnapshotSchema.safeParse(state.rng).success || state.rng.algorithm !== RNG_ALGORITHM || state.rng.version !== RNG_VERSION) {
    problems.push('RNG snapshot is invalid');
  }
  return problems;
}

/** M2 state plus the complete event list written to its initial durable archive. */
export interface LegacyMigration {
  readonly state: WorldState;
  readonly archiveEvents: readonly WorldEvent[];
  readonly archiveFloorSequence: number;
}

type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;

export function migrateM1ArchiveToM2(archive: M1Archive): LegacyMigration {
  const source = archive.state;
  const month = source.clock.monthIndex;
  const content = migratedContentManifest(source.content);
  const worldId = worldIdSchema.parse(
    deriveStableId('world', `${ENGINE_VERSION}|${SCHEMA_VERSION}|${content.hash}|${source.seed}`),
  );
  const controllerId = actorIdSchema.parse(
    deriveStableId('player', `${ENGINE_VERSION}|${worldId}|controller|${source.seed}`),
  );

  const events = structuredClone(source.events) as WorldEvent[];
  const diagnostics = structuredClone(source.diagnostics);
  let eventSequence = source.eventSequence;
  const append = (input: EventInput): void => {
    eventSequence += 1;
    const event = { ...input, id: formatSequenceId('evt', eventSequence), sequence: eventSequence } as WorldEvent;
    events.push(event);
    if (events.length > MAX_EVENTS) {
      events.shift();
      diagnostics.eventsDropped += 1;
    }
  };

  append({
    eventFormatVersion: 1,
    monthIndex: month,
    type: 'world_migrated',
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    payload: {
      sourceWorldId: source.worldId,
      sourceChecksum: archive.checksum,
      sourceEngineVersion: source.engineVersion,
      sourceSchemaVersion: source.schemaVersion,
      targetEngineVersion: ENGINE_VERSION,
      targetSchemaVersion: SCHEMA_VERSION,
    },
  } as EventInput);

  const initialized = new Set(
    source.events
      .filter((event) => 'eventFormatVersion' in event && event.type === 'character_initialized')
      .map((event) => (event as Extract<M1WorldEvent, { type: 'character_initialized' }>).payload.characterId),
  );
  for (const character of [...source.characters].sort((left, right) => (left.characterId < right.characterId ? -1 : left.characterId > right.characterId ? 1 : 0))) {
    if (initialized.has(character.characterId)) continue;
    append({
      eventFormatVersion: 1,
      monthIndex: month,
      type: 'character_initialized',
      participants: [character.characterId],
      causalRefs: [],
      visibility: 'objective',
      payload: { characterId: character.characterId, templateId: character.templateId },
    } as EventInput);
  }

  // The durable archive holds exactly the sequences still retained after the
  // migration events evicted their share of the rolling window. Any sequence
  // below the floor is reported as unavailable in the header.
  const floor = events.length > 0 ? eventSequence - events.length + 1 : eventSequence + 1;

  const state = worldStateSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    worldId,
    seed: source.seed,
    clock: { monthIndex: month },
    revision: 0,
    tickCount: source.tickCount,
    controllerId,
    content,
    rng: structuredClone(source.rng),
    eventSequence,
    events,
    commandLog: [],
    diagnostics,
    characters: source.characters.map((character) => ({
      ...structuredClone(character),
      status: 'living' as const,
      deathMonthIndex: null,
      deathCause: null,
      heritableTraits: equalAlleleTraits(character.aptitudeBP, character.attributes),
    })),
    goals: structuredClone(source.goals),
    activities: structuredClone(source.activities),
    focusCharacterId: null,
    parentage: [],
    relationships: [],
    memories: [],
    mentorLinks: [],
    completedTeachings: [],
    archiveFloorSequence: floor,
    legacyEventsUnavailable: floor - 1,
    migrationSource: {
      worldId: source.worldId,
      archiveChecksum: archive.checksum,
      engineVersion: source.engineVersion,
      schemaVersion: source.schemaVersion,
      contentManifestHash: source.content.hash,
    },
  });

  assertWorldInvariants(state);
  return { state, archiveEvents: events, archiveFloorSequence: floor };
}

function migratedContentManifest(source: WorldState['content']): WorldState['content'] {
  const currentCorePack = createM1Registry().manifest().packs.find((pack) => pack.id === 'core');
  if (!currentCorePack) throw new Error('Current content registry has no core pack');
  const packs = [currentCorePack, ...source.packs.filter((pack) => pack.id !== 'core')]
    .sort((left, right) => compareStableIds(left.id, right.id));
  return contentManifestSchema.parse({
    packs,
    hash: hashCanonical({ definitionFormat: 1, packs }),
  });
}
