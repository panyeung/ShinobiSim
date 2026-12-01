import { CommandRejection, type M2Command } from '../core/commands';
import { compareStableIds, deriveStableId } from '../core/ids';
import type { M1CharacterTemplate, M1Content, M2Rules } from '../core/registry';
import type { RngStreams } from '../core/rng';
import { createInitialGoal } from '../core/state';
import {
  MAX_BIRTHS_PER_MONTH,
  MAX_CHARACTERS,
  actorIdSchema,
  type ActorId,
  type WorldEvent,
  type WorldState,
} from '../core/types';

type Character = WorldState['characters'][number];
type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;
type Emit = (event: EventInput) => WorldEvent;

/**
 * Applies the deterministic M2 scenario commands to an already-authorized draft.
 * Every precondition failure throws before the draft is reused, so a rejection
 * leaves the caller's original state untouched.
 */
export function applyM2Command(
  draft: WorldState,
  streams: RngStreams,
  command: M2Command,
  content: M1Content | null,
  emit: Emit,
): void {
  switch (command.kind) {
    case 'create_birth':
      createBirth(draft, streams, command.commandId, command.payload, content, emit);
      return;
    case 'start_teaching':
      startTeaching(draft, command.commandId, command.payload, content, emit);
      return;
    case 'set_focus':
      setFocus(draft, command.payload, emit);
      return;
  }
}

function reject(code: ConstructorParameters<typeof CommandRejection>[0], message: string): never {
  throw new CommandRejection(code, message);
}

function requireCharacter(draft: WorldState, characterId: string): Character {
  const character = draft.characters.find((candidate) => candidate.characterId === characterId);
  if (!character) reject('UNKNOWN_CHARACTER', `Character ${characterId} does not exist`);
  return character;
}

function sortedParticipants(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))].sort(compareStableIds);
}

function createBirth(
  draft: WorldState,
  streams: RngStreams,
  commandId: string,
  payload: Extract<M2Command, { kind: 'create_birth' }>['payload'],
  content: M1Content | null,
  emit: Emit,
): void {
  if (!content) reject('UNKNOWN_TEMPLATE', 'This world has no character content to draw a birth from');
  const template = content.characterTemplates.find((candidate) => candidate.templateId === payload.templateId);
  if (!template) reject('UNKNOWN_TEMPLATE', `Character template ${payload.templateId} does not exist`);
  if (!content.locations.some((location) => location.locationId === payload.locationId)) {
    reject('UNKNOWN_LOCATION', `Location ${payload.locationId} does not exist`);
  }
  if (!template.initialLocationIds.includes(payload.locationId)) {
    reject('LOCATION_NOT_ALLOWED', `Template ${template.templateId} does not allow births at ${payload.locationId}`);
  }

  const namedParents = [...payload.biologicalParentIds, ...payload.socialParentIds];
  const parentsById = new Map<string, Character>();
  for (const parentId of namedParents) parentsById.set(parentId, requireCharacter(draft, parentId));
  for (const parent of parentsById.values()) {
    if (parent.status !== 'living') reject('PARENT_DECEASED', `Parent ${parent.characterId} is deceased`);
  }

  const monthIndex = draft.clock.monthIndex;
  const childId = actorIdSchema.parse(deriveStableId('character', `${draft.worldId}|birth|${commandId}`));
  const rules = content.m2Rules;
  for (const parentId of payload.biologicalParentIds) {
    const parent = parentsById.get(parentId)!;
    if (monthIndex - parent.birthMonthIndex < rules.minBiologicalParentAgeMonths) {
      reject('PARENT_TOO_YOUNG', `Biological parent ${parent.characterId} is younger than ${rules.minBiologicalParentAgeMonths} months`);
    }
  }

  const parentLists = [
    { name: 'biological', ids: payload.biologicalParentIds, max: 2 },
    { name: 'social', ids: payload.socialParentIds, max: 4 },
  ] as const;
  for (const list of parentLists) {
    if (list.ids.length > list.max) reject('INVALID_PARENTAGE', `At most ${list.max} ${list.name} parents are allowed`);
    if (new Set(list.ids).size !== list.ids.length) reject('INVALID_PARENTAGE', `Duplicate ${list.name} parent`);
    if (list.ids.includes(childId)) reject('INVALID_PARENTAGE', 'A character cannot be its own parent');
  }
  if (hasBiologicalAncestor(draft, payload.biologicalParentIds, childId)) {
    reject('INVALID_PARENTAGE', 'Biological parentage would create an ancestry cycle');
  }

  if (draft.characters.length >= MAX_CHARACTERS) reject('CHARACTER_CAP', `The world already holds ${MAX_CHARACTERS} character records`);
  const birthsThisMonth = draft.events.filter((event) => event.type === 'character_born' && event.monthIndex === monthIndex).length;
  if (birthsThisMonth >= MAX_BIRTHS_PER_MONTH) reject('BIRTH_MONTH_CAP', `Month ${monthIndex} already holds the ${MAX_BIRTHS_PER_MONTH} allowed births`);

  const biologicalParents = [...payload.biologicalParentIds]
    .sort(compareStableIds)
    .map((parentId) => parentsById.get(parentId)!);
  const inherited = inheritTraits(streams, childId, template, biologicalParents, rules);

  const birthStream = `character.birth.${childId}`;
  const skills: Record<string, { xp: number }> = {};
  const goalIds: string[] = [];
  for (const templateGoalId of template.goalTemplateIds) {
    const goalTemplate = content!.goalTemplates.find((candidate) => candidate.templateGoalId === templateGoalId)!;
    if (goalTemplate.kind === 'improve_skill') skills[goalTemplate.skillId] = { xp: 0 };
    const goalId = deriveStableId('goal', `${childId}|${templateGoalId}|0`);
    goalIds.push(goalId);
    draft.goals.push(createInitialGoal(goalTemplate, goalId, childId, payload.locationId, streams, birthStream, monthIndex));
  }

  draft.characters.push({
    characterId: childId,
    templateId: template.templateId,
    controller: 'ai',
    birthMonthIndex: monthIndex,
    ageMonths: 0,
    aptitudeBP: inherited.aptitudeBP,
    locationId: payload.locationId,
    attributes: inherited.attributes,
    skills,
    goalIds,
    activeActivityId: null,
    status: 'living',
    deathMonthIndex: null,
    deathCause: null,
    recentDecisionIds: [],
    lastDecision: null,
    heritableTraits: inherited.heritableTraits,
  });

  const biologicalParentIds = [...payload.biologicalParentIds].sort(compareStableIds);
  const socialParentIds = [...payload.socialParentIds].sort(compareStableIds);
  draft.parentage.push({ childId, biologicalParentIds, socialParentIds, establishedMonthIndex: monthIndex });

  const participants = sortedParticipants([childId, ...biologicalParentIds, ...socialParentIds]);
  emit({
    eventFormatVersion: 2,
    monthIndex,
    type: 'character_born',
    participants,
    causalRefs: [],
    visibility: 'objective',
    payload: { characterId: childId, templateId: template.templateId, locationId: payload.locationId },
  });
  emit({
    eventFormatVersion: 2,
    monthIndex,
    type: 'parentage_established',
    participants,
    causalRefs: [],
    visibility: 'objective',
    payload: { childId, biologicalParentIds, socialParentIds },
  });
  // The M1 initialization record stays version 1 and unchanged: downstream
  // projections already key roster discovery off it.
  emit({
    eventFormatVersion: 1,
    monthIndex,
    type: 'character_initialized',
    participants: [childId],
    causalRefs: [],
    visibility: 'objective',
    payload: { characterId: childId, templateId: template.templateId },
  });
}

/**
 * Inherits the child's heritable traits from its biological parents on the
 * child's own genetics stream, exactly as approved: traits in stable lexical
 * order, parent slots in stable parent order, child-template ranges, and one
 * mutation roll per trait after that trait's two slots. Skills, decisions,
 * relationships and personality are never copied.
 */
function inheritTraits(
  streams: RngStreams,
  childId: string,
  template: M1CharacterTemplate,
  biologicalParents: readonly Character[],
  rules: M2Rules,
): {
  readonly aptitudeBP: number;
  readonly attributes: Record<string, number>;
  readonly heritableTraits: Record<string, [number, number]>;
} {
  const streamName = `character.genetics.${childId}`;
  const ranges = [
    { traitId: 'aptitudeBP', range: template.aptitudeRangeBP },
    ...Object.entries(template.attributeRanges).map(([traitId, range]) => ({ traitId, range })),
  ].sort((left, right) => compareStableIds(left.traitId, right.traitId));

  const heritableTraits: Record<string, [number, number]> = {};
  for (const { traitId, range } of ranges) {
    const [minimum, maximum] = range;
    const draw = (): number => streams.nextInt(streamName, maximum - minimum + 1) + minimum;
    const inherit = (parent: Character): number => {
      const alleles = parent.heritableTraits[traitId];
      if (!alleles) return draw();
      return clampAllele(alleles[streams.nextInt(streamName, 2)]!, minimum, maximum);
    };

    let alleles: [number, number];
    if (biologicalParents.length === 0) {
      alleles = [draw(), draw()];
    } else if (biologicalParents.length === 1) {
      // One parent supplies the selected or fallback value to both slots, with
      // no second parent draw.
      const value = inherit(biologicalParents[0]!);
      alleles = [value, value];
    } else {
      alleles = [inherit(biologicalParents[0]!), inherit(biologicalParents[1]!)];
    }

    const mutationRoll = streams.nextInt(streamName, rules.mutationDenominator);
    if (mutationRoll < rules.mutationNumerator) {
      const slot = streams.nextInt(streamName, 2);
      const delta = streams.nextInt(
        streamName,
        rules.mutationDeltaMax - rules.mutationDeltaMin + 1,
      ) + rules.mutationDeltaMin;
      alleles[slot] = clampAllele(alleles[slot]! + delta, minimum, maximum);
    }
    heritableTraits[traitId] = alleles;
  }

  const phenotype = (alleles: [number, number]): number => Math.floor((alleles[0] + alleles[1]) / 2);
  const attributes: Record<string, number> = {};
  for (const traitId of Object.keys(template.attributeRanges)) {
    attributes[traitId] = phenotype(heritableTraits[traitId]!);
  }
  return { aptitudeBP: phenotype(heritableTraits.aptitudeBP!), attributes, heritableTraits };
}

function clampAllele(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function hasBiologicalAncestor(draft: WorldState, parentIds: readonly string[], ancestorId: string): boolean {
  const pending = [...parentIds];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const next = pending.pop()!;
    if (next === ancestorId) return true;
    if (visited.has(next)) continue;
    visited.add(next);
    pending.push(...(draft.parentage.find((record) => record.childId === next)?.biologicalParentIds ?? []));
  }
  return false;
}

function startTeaching(
  draft: WorldState,
  commandId: string,
  payload: Extract<M2Command, { kind: 'start_teaching' }>['payload'],
  content: M1Content | null,
  emit: Emit,
): void {
  const teacher = requireCharacter(draft, payload.teacherId);
  const learner = requireCharacter(draft, payload.learnerId);
  if (teacher.status !== 'living') reject('CHARACTER_DECEASED', `Teacher ${teacher.characterId} is deceased`);
  if (learner.status !== 'living') reject('CHARACTER_DECEASED', `Learner ${learner.characterId} is deceased`);
  if (teacher.characterId === learner.characterId) reject('ACTORS_NOT_DISTINCT', 'Teacher and learner must be different characters');
  if (isBusy(draft, teacher.characterId)) reject('CHARACTER_BUSY', `Teacher ${teacher.characterId} already has an active activity`);
  if (isBusy(draft, learner.characterId)) reject('CHARACTER_BUSY', `Learner ${learner.characterId} already has an active activity`);
  if (teacher.locationId !== learner.locationId) reject('CHARACTERS_NOT_COLOCATED', 'Teacher and learner must share a location');

  const knownSkills = new Set((content?.goalTemplates ?? []).flatMap((template) => template.kind === 'improve_skill' ? [template.skillId] : []));
  if (!knownSkills.has(payload.skillId)) reject('UNKNOWN_SKILL', `Skill ${payload.skillId} does not exist in this content`);
  const rules = content!.m2Rules;
  if (teacher.skills[payload.skillId] === undefined) reject('TEACHER_SKILL_UNREGISTERED', `Teacher ${teacher.characterId} does not have ${payload.skillId}`);
  if (teacher.skills[payload.skillId]!.xp < rules.teacherMinXp) {
    reject('TEACHER_SKILL_BELOW_THRESHOLD', `Teacher ${teacher.characterId} is below the ${rules.teacherMinXp} XP teaching threshold`);
  }
  if (learner.skills[payload.skillId] === undefined) reject('LEARNER_SKILL_UNREGISTERED', `Learner ${learner.characterId} does not have ${payload.skillId}`);
  const goal = draft.goals.find((candidate) =>
    candidate.actorId === learner.characterId &&
    candidate.status === 'open' &&
    candidate.kind === 'improve_skill' &&
    candidate.targetId === payload.skillId);
  if (!goal) reject('LEARNER_GOAL_MISSING', `Learner ${learner.characterId} has no open ${payload.skillId} goal`);

  const activityId = deriveStableId('activity', `${draft.worldId}|${commandId}`);
  const startEvent = emit({
    eventFormatVersion: 2,
    monthIndex: draft.clock.monthIndex,
    type: 'education_started',
    participants: sortedParticipants([teacher.characterId, learner.characterId]),
    causalRefs: [],
    visibility: 'objective',
    payload: {
      activityId,
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: payload.skillId,
      durationMonths: rules.teachingDurationMonths,
    },
  });
  draft.activities.push({
    activityId,
    actorId: learner.characterId,
    goalId: goal.goalId,
    targetId: payload.skillId,
    startMonthIndex: draft.clock.monthIndex,
    durationMonths: rules.teachingDurationMonths,
    remainingMonths: rules.teachingDurationMonths,
    progress: 0,
    status: 'active',
    outcome: null,
    interruptionPolicy: 'none',
    resourceReservations: [],
    kind: 'teach',
    teacherId: teacher.characterId,
    learnerId: learner.characterId,
    startEventId: startEvent.id,
  });
  teacher.activeActivityId = activityId;
  learner.activeActivityId = activityId;
}

function isBusy(draft: WorldState, characterId: ActorId): boolean {
  if (draft.characters.find((character) => character.characterId === characterId)?.activeActivityId !== null) return true;
  return draft.activities.some((activity) =>
    activity.actorId === characterId ||
    (activity.kind === 'teach' && (activity.teacherId === characterId || activity.learnerId === characterId)));
}

function setFocus(
  draft: WorldState,
  payload: Extract<M2Command, { kind: 'set_focus' }>['payload'],
  emit: Emit,
): void {
  const currentId = payload.characterId;
  if (currentId !== null) {
    const character = requireCharacter(draft, currentId);
    if (character.status !== 'living') reject('FOCUS_TARGET_DECEASED', `Character ${currentId} is deceased`);
  }
  if (draft.focusCharacterId === currentId) reject('FOCUS_ALREADY_SET', 'Requested focus is already set');

  const previousId = draft.focusCharacterId;
  draft.focusCharacterId = currentId;
  emit({
    eventFormatVersion: 2,
    monthIndex: draft.clock.monthIndex,
    type: 'legacy_focus_changed',
    participants: sortedParticipants([previousId, currentId]),
    causalRefs: [],
    visibility: 'objective',
    payload: {
      previousId,
      currentId,
      reason: currentId === null ? 'observer_cleared' : 'observer_selected',
    },
  });
}
