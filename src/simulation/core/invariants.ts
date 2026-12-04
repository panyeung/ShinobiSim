import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import { hashCanonical } from './hash';
import { deriveStableId, formatSequenceId } from './ids';
import { contentManifestSchema, findContentRegistry } from './registry';
import { M2_RULES_BASELINE } from './m2Rules';
import { rngSnapshotSchema } from './rng';
import {
  MAX_COMMAND_LOG,
  MAX_EVENTS,
  MAX_MONTHS_PER_COMMAND,
  MAX_CHARACTERS,
  MAX_COMPLETED_GOALS_PER_CHARACTER,
  MAX_COMPLETED_TEACHINGS,
  MAX_EVENTS_PER_MONTH,
  MAX_GOALS_PER_CHARACTER,
  MAX_MEMORIES_PER_CHARACTER,
  type M3EntityRef,
  type M3WorldState,
  type M3WorldEvent,
  worldStateSchema,
  type Parentage,
  type WorldState,
} from './types';

const HASH = /^sha256:[0-9a-f]{64}$/;

export class InvariantError extends Error {
  readonly code = 'INVARIANT_VIOLATION';
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`World invariant violation: ${problems.join('; ')}`);
    this.name = 'InvariantError';
    this.problems = problems;
  }
}

/**
 * Checks structural and causal invariants that the schema alone cannot
 * express. Returns every detected problem instead of just the first.
 */
export function checkWorldInvariants(state: WorldState): string[] {
  const problems: string[] = [];
  const characters = state.characters ?? [];
  const goals = state.goals ?? [];
  const activities = state.activities ?? [];

  if (!Number.isInteger(state.revision) || state.revision < 0) {
    problems.push(`revision must be a non-negative integer (${String(state.revision)})`);
  }
  if (!Number.isInteger(state.tickCount) || state.tickCount < 0) {
    problems.push(`tickCount must be a non-negative integer (${String(state.tickCount)})`);
  }
  if (!Number.isInteger(state.clock.monthIndex) || state.clock.monthIndex < 0 || state.clock.monthIndex > MAX_MONTH_INDEX) {
    problems.push(`clock.monthIndex out of range (${String(state.clock.monthIndex)})`);
  }
  if (state.tickCount !== state.clock.monthIndex) {
    problems.push(`tickCount (${state.tickCount}) must equal clock.monthIndex (${state.clock.monthIndex})`);
  }
  if (state.events.length + state.diagnostics.eventsDropped !== state.eventSequence) {
    problems.push(
      `events retained (${state.events.length}) + dropped (${state.diagnostics.eventsDropped}) must equal eventSequence (${state.eventSequence})`,
    );
  }
  if (Number(state.schemaVersion) === 1 && state.eventSequence !== state.tickCount) {
    problems.push(`legacy M0 eventSequence (${state.eventSequence}) must equal tickCount (${state.tickCount})`);
  }
  if (state.events.length > MAX_EVENTS) {
    problems.push(`retained events exceed the M0 bound of ${MAX_EVENTS}`);
  }

  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  const seenEventIds = new Set<string>();
  let previousMonth = -1;
  const firstRetainedLegacyMonth = state.clock.monthIndex - state.events.length + 1;
  const knownCharacterIds = new Set<string>(characters.map((character) => character.characterId));
  for (let index = 0; index < state.events.length; index += 1) {
    const event = state.events[index];
    if (event === undefined) continue;
    const expectedSequence = firstRetainedSequence + index;
    const label = `event ${event.id}`;

    if (seenEventIds.has(event.id)) problems.push(`duplicate ${label}`);
    if (event.sequence !== expectedSequence) {
      problems.push(`${label} sequence ${event.sequence} must be ${expectedSequence}`);
    }
    if (event.monthIndex < previousMonth || event.monthIndex > state.clock.monthIndex) {
      problems.push(`${label} month ${event.monthIndex} must be non-decreasing and no later than the current month`);
    }
    if (Number(state.schemaVersion) === 1 && event.monthIndex !== firstRetainedLegacyMonth + index) {
      problems.push(`${label} legacy month ${event.monthIndex} must be ${firstRetainedLegacyMonth + index}`);
    }
    previousMonth = event.monthIndex;
    if (event.id !== formatSequenceId('evt', event.sequence)) {
      problems.push(`${label} does not match its sequence`);
    }
    if (event.type === 'month_advanced') {
      try {
        const calendar = monthIndexToCalendar(event.monthIndex);
        if (event.payload.year !== calendar.year || event.payload.month !== calendar.month) {
          problems.push(`${label} payload calendar does not match its month index`);
        }
      } catch {
        problems.push(`${label} has an invalid month index`);
      }
      if (event.payload.pulse < 0 || event.payload.pulse > 9999) problems.push(`${label} pulse out of range`);
    }
    if ('eventFormatVersion' in event) {
      if ((event as { eventFormatVersion: number }).eventFormatVersion === 3) {
        problems.push(`${label} uses an M3 event in an M2 world state`);
      } else if (event.participants.some((participant) => !knownCharacterIds.has(participant))) {
        problems.push(`${label} has an unknown participant`);
      }
      // Causal references are validated against the durable archive, which may
      // hold events the rolling window has already evicted.
      if (new TextEncoder().encode(JSON.stringify(event.payload)).byteLength > 4096) {
        problems.push(`${label} payload exceeds 4096 UTF-8 bytes`);
      }
    }
    seenEventIds.add(event.id);
  }

  if (characters.length > MAX_CHARACTERS) problems.push(`character count exceeds ${MAX_CHARACTERS}`);
  const contentRegistry = findContentRegistry(state.content.hash);
  let m1Content: ReturnType<NonNullable<typeof contentRegistry>['m1Content']> = null;
  try {
    m1Content = contentRegistry?.m1Content() ?? null;
  } catch (error) {
    problems.push(`M1 content is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  // Migrated records retain historical templates even when their M2 manifest
  // also contains the current core rules block.
  const historicalContent = state.migrationSource !== undefined;
  const templatesById = new Map(m1Content?.characterTemplates.map((template) => [template.templateId, template]) ?? []);
  const goalTemplatesById = new Map(m1Content?.goalTemplates.map((template) => [template.templateGoalId, template]) ?? []);
  const locations = new Set(m1Content?.locations.map((location) => location.locationId) ?? []);
  const goalsById = new Map(goals.map((goal) => [goal.goalId, goal]));
  const activitiesById = new Map(activities.map((activity) => [activity.activityId, activity]));
  const teachingDurationMonths = m1Content?.m2Rules.teachingDurationMonths ?? M2_RULES_BASELINE.teachingDurationMonths;
  if (goals.length !== goalsById.size) problems.push('goal IDs must be unique');
  if (activities.length !== activitiesById.size) problems.push('activity IDs must be unique');
  if (characters.length > 0 && !historicalContent && (!m1Content || characters.length < 3)) {
    problems.push('M1 state requires versioned character content and at least three characters');
  }

  const completedCounts = new Map<string, number>();
  for (const goal of goals) {
    const actor = characters.find((character) => character.characterId === goal.actorId);
    const template = goalTemplatesById.get(goal.templateGoalId);
    if (!actor) problems.push(`goal ${goal.goalId} has an unknown actor`);
    if (!historicalContent && (!template || template.kind !== goal.kind)) problems.push(`goal ${goal.goalId} has a mismatched template`);
    if (goal.status === 'completed') completedCounts.set(goal.actorId, (completedCounts.get(goal.actorId) ?? 0) + 1);
    if (goal.kind === 'improve_skill' && actor) {
      if (template?.kind === 'improve_skill' && (goal.targetId !== template.skillId || goal.targetXP !== template.targetXP)) {
        problems.push(`training goal ${goal.goalId} does not match its template target`);
      }
      const xp = actor.skills[goal.targetId]?.xp;
      if (xp === undefined || goal.cycleStartXp > xp) problems.push(`training goal ${goal.goalId} has an invalid skill baseline`);
      else if (goal.progress !== Math.min(xp - goal.cycleStartXp, goal.targetXP)) problems.push(`training goal ${goal.goalId} progress does not match skill XP`);
    }
    if (goal.kind === 'reach_location' && template?.kind === 'reach_location') {
      if (!template.targetLocationIds.includes(goal.targetId) || goal.cycleOffset >= template.targetLocationIds.length) {
        problems.push(`travel goal ${goal.goalId} has an invalid target or cycle offset`);
      }
      const expectedTarget = template.targetLocationIds[(goal.cycleOffset + goal.cycleIndex) % template.targetLocationIds.length];
      if (goal.targetId !== expectedTarget) problems.push(`travel goal ${goal.goalId} target does not match its cycle offset`);
      if (goal.progress !== 0 && goal.progress !== 1) problems.push(`travel goal ${goal.goalId} progress is out of range`);
    }
  }
  for (const [actorId, count] of completedCounts) {
    if (count > MAX_COMPLETED_GOALS_PER_CHARACTER) problems.push(`character ${actorId} has too many completed goal records`);
  }

  const activePerActor = new Set<string>();
  for (const activity of activities) {
    const actor = characters.find((character) => character.characterId === activity.actorId);
    const goal = goalsById.get(activity.goalId);
    if (!actor || actor.activeActivityId !== activity.activityId) problems.push(`activity ${activity.activityId} lacks its reciprocal actor reference`);
    if (!goal || goal.actorId !== activity.actorId || goal.status !== 'open') problems.push(`activity ${activity.activityId} lacks an open actor goal`);
    if (activePerActor.has(activity.actorId)) problems.push(`character ${activity.actorId} has multiple active activities`);
    activePerActor.add(activity.actorId);
    if (activity.kind === 'teach') {
      const teacher = characters.find((character) => character.characterId === activity.teacherId);
      if (activity.learnerId !== activity.actorId) problems.push(`teaching activity ${activity.activityId} must be owned by its learner`);
      if (!teacher || teacher.activeActivityId !== activity.activityId) problems.push(`teaching activity ${activity.activityId} lacks its reciprocal teacher reference`);
      if (activePerActor.has(activity.teacherId)) problems.push(`character ${activity.teacherId} has multiple active activities`);
      activePerActor.add(activity.teacherId);
      if (goal?.kind !== 'improve_skill') problems.push(`teaching activity ${activity.activityId} has a non-training goal`);
      if (goal?.kind === 'improve_skill' && activity.targetId !== goal.targetId) problems.push(`teaching activity ${activity.activityId} target does not match its goal`);
      if (activity.durationMonths !== teachingDurationMonths) problems.push(`teaching activity ${activity.activityId} must last ${teachingDurationMonths} months`);
      if (teacher && (teacher.locationId !== actor?.locationId || teacher.status !== 'living' || actor?.status !== 'living')) {
        problems.push(`teaching activity ${activity.activityId} requires two living characters in one location`);
      }
      const retainedStart = state.events.find((event) =>
        event.type === 'education_started' && event.payload.activityId === activity.activityId);
      if (retainedStart && retainedStart.id !== activity.startEventId) {
        problems.push(`teaching activity ${activity.activityId} start event does not match its retained education_started`);
      }
    }
    if (activity.kind === 'train') {
      if (goal?.kind !== 'improve_skill') problems.push(`training activity ${activity.activityId} has a non-training goal`);
      if (goal?.kind === 'improve_skill' && activity.targetId !== goal.targetId) problems.push(`training activity ${activity.activityId} target does not match its goal`);
      if (activity.durationMonths !== 1 || activity.remainingMonths > 1) problems.push(`training activity ${activity.activityId} must last exactly one month`);
    }
    if (activity.kind === 'travel' && goal?.kind !== 'reach_location') problems.push(`travel activity ${activity.activityId} has a non-travel goal`);
    if (activity.kind === 'travel' && !historicalContent) {
      let expectedFrom: string | undefined;
      let totalDuration = 0;
      for (const edgeId of activity.edgeIds) {
        const edge = m1Content?.routeEdges.find((item) => item.edgeId === edgeId);
        if (!edge || (expectedFrom !== undefined && edge.fromLocationId !== expectedFrom)) {
          problems.push(`travel activity ${activity.activityId} has a broken edge chain`);
          break;
        }
        expectedFrom = edge.toLocationId;
        totalDuration += edge.durationMonths;
      }
      if (expectedFrom !== activity.targetId || totalDuration !== activity.durationMonths) {
        problems.push(`travel activity ${activity.activityId} route does not match its target or duration`);
      }
      const currentEdge = m1Content?.routeEdges.find((item) => item.edgeId === activity.edgeIds[activity.currentLegIndex]);
      const spentBeforeCurrentLeg = activity.edgeIds.slice(0, activity.currentLegIndex)
        .reduce((sum, edgeId) => sum + (m1Content?.routeEdges.find((item) => item.edgeId === edgeId)?.durationMonths ?? 0), 0);
      const expectedCurrentLegRemaining = currentEdge?.durationMonths === undefined
        ? -1
        : currentEdge.durationMonths - (activity.progress - spentBeforeCurrentLeg);
      if (!currentEdge || currentEdge.fromLocationId !== actor?.locationId || activity.currentLegRemaining !== expectedCurrentLegRemaining || activity.remainingMonths !== activity.durationMonths - activity.progress) {
        problems.push(`travel activity ${activity.activityId} has an invalid current leg`);
      }
    }
  }

  for (const character of characters) {
    if (character.ageMonths !== state.clock.monthIndex - character.birthMonthIndex) problems.push(`character ${character.characterId} age does not match its birth month`);
    if (character.birthMonthIndex > state.clock.monthIndex) problems.push(`character ${character.characterId} is born after the current month`);
    if (!historicalContent && !locations.has(character.locationId)) problems.push(`character ${character.characterId} has an unknown location`);
    if ((character.status === 'living') !== (character.deathMonthIndex === null)) problems.push(`character ${character.characterId} death month does not match its status`);
    if ((character.status === 'living') !== (character.deathCause === null)) problems.push(`character ${character.characterId} death cause does not match its status`);
    const openGoalIds = goals.filter((goal) => goal.actorId === character.characterId && goal.status === 'open').map((goal) => goal.goalId).sort();
    if (character.status === 'living' && (character.goalIds.length < 2 || character.goalIds.length > MAX_GOALS_PER_CHARACTER)) problems.push(`character ${character.characterId} must have 2 to 8 open goals`);
    if (character.status === 'deceased' && character.goalIds.length !== 0) problems.push(`character ${character.characterId} must have no open goals after death`);
    if ([...character.goalIds].sort().join('|') !== openGoalIds.join('|')) problems.push(`character ${character.characterId} goal IDs do not match its open goals`);
    if (character.activeActivityId !== null && !activitiesById.has(character.activeActivityId)) problems.push(`character ${character.characterId} references an unknown activity`);
    const template = templatesById.get(character.templateId);
    if (!historicalContent && !template) problems.push(`character ${character.characterId} has an unknown template`);
    const traits = character.heritableTraits ?? {};
    const traitIds = Object.keys(traits).sort().join('|');
    const phenotypeIds = ['aptitudeBP', ...Object.keys(character.attributes)].sort().join('|');
    if (traitIds !== phenotypeIds) problems.push(`character ${character.characterId} heritable trait set does not match its phenotype`);
    const aptitude = traits.aptitudeBP;
    if (!aptitude || Math.floor((aptitude[0] + aptitude[1]) / 2) !== character.aptitudeBP) {
      problems.push(`character ${character.characterId} heritable aptitude does not match its expressed phenotype`);
    }
    for (const [traitId, value] of Object.entries(character.attributes)) {
      const alleles = traits[traitId];
      if (!alleles || Math.floor((alleles[0] + alleles[1]) / 2) !== value) {
        problems.push(`character ${character.characterId} heritable trait ${traitId} does not match its expressed phenotype`);
      }
    }
  }
  if (Number(state.schemaVersion) !== 1) {
    if (state.focusCharacterId !== null) {
      const focused = characters.find((character) => character.characterId === state.focusCharacterId);
      if (!focused) problems.push(`focused character ${state.focusCharacterId} does not exist`);
      else if (focused.status !== 'living') problems.push(`focused character ${state.focusCharacterId} is deceased`);
    }
    const parentageChildren = new Set<string>();
    for (const record of state.parentage) {
      if (parentageChildren.has(record.childId)) problems.push(`parentage for ${record.childId} must be unique`);
      parentageChildren.add(record.childId);
      if (!knownCharacterIds.has(record.childId)) problems.push(`parentage for ${record.childId} has an unknown child`);
      if (record.establishedMonthIndex > state.clock.monthIndex) problems.push(`parentage for ${record.childId} is established after the current month`);
      for (const parentId of [...record.biologicalParentIds, ...record.socialParentIds]) {
        if (!knownCharacterIds.has(parentId)) problems.push(`parentage for ${record.childId} has an unknown parent`);
        if (parentId === record.childId) problems.push(`parentage for ${record.childId} names itself as a parent`);
      }
    }
    if (hasBiologicalCycle(state.parentage)) problems.push('biological parentage contains an ancestry cycle');
    const relationshipPairs = new Set<string>();
    for (const edge of state.relationships) {
      const pair = `${edge.fromId}->${edge.toId}`;
      if (relationshipPairs.has(pair)) problems.push(`duplicate relationship ${pair}`);
      relationshipPairs.add(pair);
      if (edge.fromId === edge.toId) problems.push(`relationship ${pair} cannot be a self-edge`);
      if (!knownCharacterIds.has(edge.fromId)) problems.push(`relationship ${pair} has an unknown source endpoint`);
      if (!knownCharacterIds.has(edge.toId)) problems.push(`relationship ${pair} has an unknown target endpoint`);
      if (edge.updatedMonthIndex > state.clock.monthIndex) problems.push(`relationship ${pair} is updated after the current month`);
    }
    const memoryCounts = new Map<string, number>();
    for (const memory of state.memories) {
      if (!knownCharacterIds.has(memory.ownerId)) problems.push(`memory ${memory.eventId} has an unknown owner ${memory.ownerId}`);
      if (memory.recordedMonthIndex > state.clock.monthIndex) problems.push(`memory ${memory.eventId} is recorded after the current month`);
      memoryCounts.set(memory.ownerId, (memoryCounts.get(memory.ownerId) ?? 0) + 1);
    }
    for (const [ownerId, count] of memoryCounts) {
      if (count > MAX_MEMORIES_PER_CHARACTER) problems.push(`character ${ownerId} retains more than ${MAX_MEMORIES_PER_CHARACTER} memories`);
    }
    const mentorPairs = new Set<string>();
    for (const link of state.mentorLinks) {
      const pair = `${link.teacherId}->${link.learnerId}`;
      if (mentorPairs.has(pair)) problems.push(`duplicate mentor link ${pair}`);
      mentorPairs.add(pair);
      if (link.teacherId === link.learnerId) problems.push(`mentor link ${pair} must name two characters`);
      if (!knownCharacterIds.has(link.teacherId)) problems.push(`mentor link ${pair} has an unknown teacher`);
      if (!knownCharacterIds.has(link.learnerId)) problems.push(`mentor link ${pair} has an unknown learner`);
      if (link.establishedMonthIndex > state.clock.monthIndex) problems.push(`mentor link ${pair} is established after the current month`);
    }
    const completedTeachings = state.completedTeachings ?? [];
    if (completedTeachings.length > MAX_COMPLETED_TEACHINGS) {
      problems.push(`completed teaching records exceed the ordered-pair bound of ${MAX_COMPLETED_TEACHINGS}`);
    }
    const completedTeachingPairs = new Set<string>();
    for (const record of completedTeachings) {
      const pair = `${record.teacherId}->${record.learnerId}`;
      if (completedTeachingPairs.has(pair)) problems.push(`duplicate completed teaching ${pair}`);
      completedTeachingPairs.add(pair);
      if (record.teacherId === record.learnerId) problems.push(`completed teaching ${pair} must name two characters`);
      if (!knownCharacterIds.has(record.teacherId)) problems.push(`completed teaching ${pair} has an unknown teacher`);
      if (!knownCharacterIds.has(record.learnerId)) problems.push(`completed teaching ${pair} has an unknown learner`);
      if (record.completedMonthIndex > state.clock.monthIndex) problems.push(`completed teaching ${pair} is recorded after the current month`);
    }
  }
  if (characters.length > 0) {
    const monthEventCounts = new Map<number, number>();
    for (const event of state.events) monthEventCounts.set(event.monthIndex, (monthEventCounts.get(event.monthIndex) ?? 0) + 1);
    for (const [month, count] of monthEventCounts) {
      if (count > MAX_EVENTS_PER_MONTH) problems.push(`month ${month} has more events than the structural bound ${MAX_EVENTS_PER_MONTH}`);
    }
  }

  const seenCommands = new Set<string>();
  for (const entry of state.commandLog) {
    if (seenCommands.has(entry.commandId)) {
      problems.push(`duplicate command id in log: ${entry.commandId}`);
    }
    seenCommands.add(entry.commandId);
    if (!HASH.test(entry.fingerprint)) {
      problems.push(`command ${entry.commandId} has an invalid fingerprint`);
    }
    if (entry.revisionAfter > state.revision) {
      problems.push(`command ${entry.commandId} revisionAfter exceeds current revision`);
    }
    if (entry.monthsAdvanced < 0 || entry.monthsAdvanced > MAX_MONTHS_PER_COMMAND) {
      problems.push(`command ${entry.commandId} monthsAdvanced out of range`);
    }
  }
  if (state.commandLog.length > MAX_COMMAND_LOG) {
    problems.push(`command log exceeds the M0 bound of ${MAX_COMMAND_LOG}`);
  }

  // Identity is derived, not supplied: the same engine version, content and
  // seed must always produce the same world and controller ids. This also
  // catches imported archives that are self-consistent but mislabelled.
  const worldIdentity = Number(state.schemaVersion) === 1
    ? `${state.engineVersion}|${state.content.hash}|${state.seed}`
    : `${state.engineVersion}|${state.schemaVersion}|${state.content.hash}|${state.seed}`;
  const expectedWorldId = deriveStableId('world', worldIdentity);
  if (state.worldId !== expectedWorldId) {
    problems.push(`worldId does not derive from the engine version, content hash and seed`);
  }
  const expectedControllerId = deriveStableId(
    'player',
    `${state.engineVersion}|${state.worldId}|controller|${state.seed}`,
  );
  if (state.controllerId !== expectedControllerId) {
    problems.push(`controllerId does not derive from the world id and seed`);
  }

  if (!contentManifestSchema.safeParse(state.content).success) {
    problems.push('content manifest is malformed');
  } else {
    const expectedHash = hashCanonical({ definitionFormat: 1, packs: state.content.packs });
    if (state.content.hash !== expectedHash) {
      problems.push('content manifest hash does not match its pack entries');
    }
  }

  if (!rngSnapshotSchema.safeParse(state.rng).success) {
    problems.push('RNG snapshot is malformed');
  }
  if (characters.length > 0) {
    for (const name of ['world.pulse', 'character.roster', 'character.ai']) {
      if (!Object.hasOwn(state.rng.streams, name)) problems.push(`M1 RNG stream ${name} is missing`);
    }
  }
  if (state.diagnostics.lastPulse < 0 || state.diagnostics.lastPulse > 9999) {
    problems.push('lastPulse out of range');
  }
  if (state.diagnostics.eventsDropped < 0) {
    problems.push('eventsDropped must not be negative');
  }
  if (Number(state.schemaVersion) >= 3) {
    if (!Number.isInteger(state.archiveFloorSequence) || state.archiveFloorSequence < 1) {
      problems.push(`archiveFloorSequence must be a positive integer (${String(state.archiveFloorSequence)})`);
    } else if (state.legacyEventsUnavailable !== state.archiveFloorSequence - 1) {
      problems.push(
        `legacyEventsUnavailable (${state.legacyEventsUnavailable}) must equal archiveFloorSequence - 1 (${state.archiveFloorSequence - 1})`,
      );
    }
  }

  if (Number(state.schemaVersion) !== 1) {
    const schemaResult = worldStateSchema.safeParse(state);
    if (!schemaResult.success) {
      for (const issue of schemaResult.error.issues) {
        problems.push(`schema ${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`);
      }
    }
  }

  return problems;
}

/** M3 callers resolve each ref against the content, active state, or archive source that owns it. */
export function checkM3EventParticipantRefs(
  events: readonly M3WorldEvent[],
  isKnownEntity: (participant: M3EntityRef) => boolean,
): string[] {
  const problems: string[] = [];
  for (const event of events) {
    for (const participant of event.participants) {
      if (!isKnownEntity(participant)) {
        problems.push(`event ${event.id} has an unknown ${participant.kind} participant ${participant.id}`);
      }
    }
  }
  return problems;
}

/** Builds the authoritative participant lookup from M3 state, pinned content, and validated archive history. */
export function createM3ParticipantResolver(
  state: Pick<M3WorldState, 'characters' | 'politics' | 'economy' | 'contracts'>,
  contentEntities: readonly M3EntityRef[],
  historicalEvents: readonly M3WorldEvent[],
): (participant: M3EntityRef) => boolean {
  const known = new Map<M3EntityRef['kind'], Set<string>>();
  const add = (kind: M3EntityRef['kind'], id: string) => {
    const ids = known.get(kind) ?? new Set<string>();
    ids.add(id);
    known.set(kind, ids);
  };

  for (const character of state.characters) add('character', character.characterId);
  for (const settlement of state.economy.settlements) add('settlement', settlement.settlementId);
  for (const account of state.economy.accounts) add('account', account.accountId);
  for (const clan of state.politics.clans) add('clan', clan.clanId);
  for (const office of state.politics.offices) add('office', office.officeId);
  for (const delegation of state.politics.delegations) add('delegation', delegation.delegationId);
  for (const contract of state.contracts) add('contract', contract.contractId);
  for (const entity of contentEntities) {
    if (entity.kind === 'province') add('province', entity.id);
  }

  for (const event of historicalEvents) {
    if (event.type === 'contract_created') {
      add('contract', event.payload.contractId);
      const escrowAccountId = deriveStableId('account', `escrow|${event.payload.contractId}|${event.payload.rewardResourceId}`);
      if (event.payload.escrowAccountId === escrowAccountId) add('account', escrowAccountId);
    }
    if (event.type === 'delegation_granted') add('delegation', event.payload.delegationId);
  }

  return (participant) => known.get(participant.kind)?.has(participant.id) ?? false;
}

export function assertWorldInvariants(state: WorldState): void {
  const problems = checkWorldInvariants(state);
  if (problems.length > 0) {
    throw new InvariantError(problems);
  }
}

/** Returns true when a directed biological parent edge can be walked back to its child. */
function hasBiologicalCycle(parentage: readonly Parentage[]): boolean {
  const biologicalParents = new Map(parentage.map((record) => [record.childId, record.biologicalParentIds]));
  for (const record of parentage) {
    const pending = [...record.biologicalParentIds];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const ancestor = pending.pop()!;
      if (ancestor === record.childId) return true;
      if (visited.has(ancestor)) continue;
      visited.add(ancestor);
      pending.push(...(biologicalParents.get(ancestor) ?? []));
    }
  }
  return false;
}
