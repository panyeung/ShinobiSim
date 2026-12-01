import type { ContentRegistry, M1GoalTemplate } from './registry';
import { createCoreRegistry } from './registry';
import { RngStreams } from './rng';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { hashCanonical } from './hash';
import { assertWorldInvariants } from './invariants';
import {
  ENGINE_VERSION,
  SCHEMA_VERSION,
  actorIdSchema,
  worldIdSchema,
  type ActorId,
  type WorldState,
} from './types';

export interface CreateWorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
}

/**
 * Creates the authoritative M0 world. Identity is derived from the engine
 * version, content manifest and seed, so the same inputs always produce the
 * same world id and canonical hash.
 */
export function createWorld(options: CreateWorldOptions): WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createCoreRegistry();
  const content = registry.manifest();

  const worldId = worldIdSchema.parse(
    deriveStableId('world', `${ENGINE_VERSION}|${SCHEMA_VERSION}|${content.hash}|${seed}`),
  );
  const controllerId = actorIdSchema.parse(
    deriveStableId('player', `${ENGINE_VERSION}|${worldId}|controller|${seed}`),
  );
  const streams = RngStreams.fromSeed(seed, ['world.pulse', 'character.roster', 'character.ai']);
  const m1Content = registry.m1Content();
  const characters: NonNullable<WorldState['characters']> = [];
  const goals: NonNullable<WorldState['goals']> = [];
  const events: WorldState['events'] = [];

  if (m1Content) {
    for (const template of m1Content.characterTemplates) {
      const characterId = actorIdSchema.parse(deriveStableId('character', `${worldId}|${template.templateId}`));
      const locationId = template.initialLocationIds[streams.nextInt('character.roster', template.initialLocationIds.length)]!;
      const aptitudeRange = template.aptitudeRangeBP;
      const aptitudeBP = aptitudeRange[0] + streams.nextInt('character.roster', aptitudeRange[1] - aptitudeRange[0] + 1);
      const attributes: Record<string, number> = {};
      for (const [attribute, range] of Object.entries(template.attributeRanges).sort(([left], [right]) => compareStableIds(left, right))) {
        attributes[attribute] = range[0] + streams.nextInt('character.roster', range[1] - range[0] + 1);
      }
      const skills: Record<string, { xp: number }> = {};
      for (const goalTemplateId of template.goalTemplateIds) {
        const goalTemplate = m1Content.goalTemplates.find((candidate) => candidate.templateGoalId === goalTemplateId)!;
        if (goalTemplate.kind === 'improve_skill') {
          skills[goalTemplate.skillId] = { xp: template.initialSkillXP?.[goalTemplate.skillId] ?? 0 };
        }
      }
      const goalIds: string[] = [];
      for (const goalTemplateId of template.goalTemplateIds) {
        const goalTemplate = m1Content.goalTemplates.find((candidate) => candidate.templateGoalId === goalTemplateId)!;
        const goalId = deriveGoalId(characterId, goalTemplateId, 0);
        goalIds.push(goalId);
        const goal = createInitialGoal(goalTemplate, goalId, characterId, locationId, streams, 'character.roster', 0);
        // Initial skill XP seeds the matching goal's progress under the M1 invariant.
        if (goal.kind === 'improve_skill') {
          goal.progress = Math.min(goal.targetXP, skills[goal.targetId]!.xp - goal.cycleStartXp);
        }
        goals.push(goal);
      }
      characters.push({
        characterId,
        templateId: template.templateId,
        controller: 'ai',
        birthMonthIndex: template.birthMonthOffset,
        ageMonths: -template.birthMonthOffset,
        aptitudeBP,
        locationId,
        attributes,
        skills,
        goalIds,
        activeActivityId: null,
        status: 'living',
        deathMonthIndex: null,
        deathCause: null,
        recentDecisionIds: [],
        lastDecision: null,
        heritableTraits: equalAlleleTraits(aptitudeBP, attributes),
      });
    }
    characters.sort((left, right) => compareStableIds(left.characterId, right.characterId));
  }

  for (const character of characters) {
    const sequence = events.length + 1;
    events.push({
      eventFormatVersion: 1,
      id: formatSequenceId('evt', sequence),
      monthIndex: 0,
      sequence,
      type: 'character_initialized',
      participants: [character.characterId],
      causalRefs: [],
      visibility: 'objective',
      payload: { characterId: character.characterId, templateId: character.templateId },
    });
  }

  const rng = streams.snapshot();

  const state: WorldState = {
    schemaVersion: SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    worldId,
    seed,
    clock: { monthIndex: 0 },
    revision: 0,
    tickCount: 0,
    controllerId,
    content,
    rng,
    eventSequence: events.length,
    events,
    commandLog: [],
    diagnostics: { lastPulse: 0, eventsDropped: 0 },
    characters,
    goals,
    activities: [],
    focusCharacterId: null,
    parentage: [],
    relationships: [],
    memories: [],
    mentorLinks: [],
    completedTeachings: [],
    archiveFloorSequence: 1,
    legacyEventsUnavailable: 0,
  };

  assertWorldInvariants(state);
  return state;
}

function deriveGoalId(actorId: string, templateGoalId: string, cycleIndex: number): string {
  return deriveStableId('goal', `${actorId}|${templateGoalId}|${cycleIndex}`);
}

/**
 * M1 migration and initial rosters carry each expressed phenotype into two
 * equal alleles. Genetic transmission replaces this in the genetics slice.
 */
export function equalAlleleTraits(
  aptitudeBP: number,
  attributes: Readonly<Record<string, number>>,
): Record<string, [number, number]> {
  const traits: Record<string, [number, number]> = { aptitudeBP: [aptitudeBP, aptitudeBP] };
  for (const [traitId, value] of Object.entries(attributes).sort(([left], [right]) => compareStableIds(left, right))) {
    traits[traitId] = [value, value];
  }
  return traits;
}

export function createInitialGoal(
  template: M1GoalTemplate,
  goalId: string,
  actorId: ActorId,
  currentLocationId: string,
  streams: RngStreams,
  streamName: string,
  monthIndex: number,
): WorldState['goals'][number] {
  if (template.kind === 'improve_skill') {
    return {
      goalId,
      templateGoalId: template.templateGoalId,
      actorId,
      kind: 'improve_skill',
      targetId: template.skillId,
      status: 'open',
      cycleIndex: 0,
      cycleStartXp: 0,
      progress: 0,
      targetXP: template.targetXP,
      createdMonthIndex: monthIndex,
      waitMonths: 0,
    };
  }
  const eligibleOffsets = template.targetLocationIds
    .map((locationId, index) => locationId === currentLocationId ? -1 : index)
    .filter((index) => index >= 0);
  if (eligibleOffsets.length === 0) throw new Error(`Travel goal ${template.templateGoalId} targets only its current location`);
  const cycleOffset = eligibleOffsets[streams.nextInt(streamName, eligibleOffsets.length)]!;
  return {
    goalId,
    templateGoalId: template.templateGoalId,
    actorId,
    kind: 'reach_location',
    targetId: template.targetLocationIds[cycleOffset]!,
    status: 'open',
    cycleIndex: 0,
    cycleOffset,
    progress: 0,
    createdMonthIndex: monthIndex,
    waitMonths: 0,
  };
}

export function hashWorldState(state: WorldState): string {
  return hashCanonical(state);
}
