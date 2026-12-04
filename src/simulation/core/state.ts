import type { ContentRegistry, M1GoalTemplate } from './registry';
import { createCoreRegistry, createM3MapRegistry } from './registry';
import { RngStreams } from './rng';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { canonicalJson, hashCanonical } from './hash';
import { assertWorldInvariants } from './invariants';
import {
  ENGINE_VERSION,
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  SCHEMA_VERSION,
  actorIdSchema,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  worldIdSchema,
  type M3WorldState,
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

/** Creates the approved six-holder M3 scenario without changing the M2 entry point. */
export function createM3World(options: CreateWorldOptions): M3WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createM3MapRegistry();
  const content = registry.manifest();
  const map = registry.m3Map();
  const settlements = map.settlements.map(({ settlementId, provinceId, initialPopulation }) => {
    if (initialPopulation === null) throw new Error('M3 initial population is not set in versioned content');
    return { settlementId, provinceId, population: initialPopulation };
  });
  const m1Content = registry.m1Content();
  if (!m1Content) throw new Error('M3 world bootstrap requires M1 character and goal templates');

  const templateWorld = createWorld({ seed, registry });
  const worldId = worldIdSchema.parse(deriveStableId('world', canonicalJson([
    M3_ENGINE_VERSION, M3_SCHEMA_VERSION, content.hash, seed, 'new',
  ])));
  const controllerId = actorIdSchema.parse(
    deriveStableId('player', `${M3_ENGINE_VERSION}|${worldId}|controller|${seed}`),
  );
  const templateCharacters = new Map(templateWorld.characters.map((character) => [character.templateId, character]));
  const templateGoals = new Map(templateWorld.goals.map((goal) => [goal.goalId, goal]));
  const holderIds = new Map<string, ActorId>();
  const characters: WorldState['characters'] = [];
  const goals: WorldState['goals'] = [];

  for (const office of map.offices) {
    const source = templateCharacters.get(office.initialHolderTemplateId);
    if (!source) throw new Error(`Missing M3 holder template ${office.initialHolderTemplateId}`);
    const characterId = actorIdSchema.parse(deriveStableId('character', `${worldId}|${source.templateId}`));
    holderIds.set(source.templateId, characterId);
    const goalIds = source.goalIds.map((sourceGoalId) => {
      const sourceGoal = templateGoals.get(sourceGoalId);
      if (!sourceGoal) throw new Error(`Missing initial goal ${sourceGoalId}`);
      const goalId = deriveGoalId(characterId, sourceGoal.templateGoalId, sourceGoal.cycleIndex);
      goals.push({ ...sourceGoal, goalId, actorId: characterId });
      return goalId;
    });
    characters.push({ ...source, characterId, goalIds });
  }

  const characterByTemplate = new Map(characters.map((character) => [character.templateId, character.characterId]));
  const offices = map.offices.map((office) => ({
    officeId: office.officeId,
    settlementId: office.settlementId,
    holderId: characterByTemplate.get(office.initialHolderTemplateId)!,
    mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
  }));
  const clans = map.clans.map(({ clanId }) => ({ clanId }));
  const clanMemberships = map.clans.flatMap((clan) => clan.initialMemberTemplateIds.map((templateId) => ({
    clanId: clan.clanId,
    characterId: holderIds.get(templateId)!,
    status: 'active' as const,
  })));
  const memberships = offices.map((office) => ({
    officeId: office.officeId,
    characterId: office.holderId!,
    status: 'active' as const,
  }));
  const accounts = map.settlements.flatMap((settlement) => settlement.economy.map((resource) => ({
    kind: 'settlement' as const,
    accountId: deriveStableId('account', `${settlement.settlementId}|${resource.resourceId}`),
    settlementId: settlement.settlementId,
    resourceId: resource.resourceId,
    balance: resource.initialBalance,
  })));
  const events = characters.map((character, index) => {
    const office = offices[index]!;
    const clan = clanMemberships.find((membership) => membership.characterId === character.characterId)!.clanId;
    return m3ArchiveEventSchema.parse({
      eventFormatVersion: 3,
      id: formatSequenceId('evt', index + 1),
      monthIndex: 0,
      sequence: index + 1,
      participants: [{ kind: 'character', id: character.characterId }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'initialization',
      commandExecutionId: null,
      type: 'character_initialized',
      payload: {
        characterId: character.characterId,
        templateId: character.templateId,
        clanId: clan,
        officeMembershipOfficeIds: [office.officeId],
      },
    });
  });
  const settlementAuthorityById = Object.fromEntries(offices.map((office) => [office.settlementId, office.officeId]));
  const state = {
    ...templateWorld,
    schemaVersion: M3_SCHEMA_VERSION,
    engineVersion: M3_ENGINE_VERSION,
    worldId,
    controllerId,
    content,
    eventSequence: events.length,
    events,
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
    origin: 'new' as const,
    politics: {
      controlledCharacterId: offices[0]!.holderId,
      provinceControlById: Object.fromEntries(map.provinceIds.map((provinceId) => [provinceId, null])),
      settlementAuthorityById,
      clans,
      clanMemberships,
      memberships,
      offices,
      delegations: [],
    },
    economy: {
      settlements,
      accounts,
      ledgerCheckpoint: {
        throughMonthIndex: null,
        throughSequence: 0,
        balancesByAccountId: Object.fromEntries(accounts.map((account) => [account.accountId, account.balance])),
      },
      ledger: [],
      ledgerSequence: 0,
    },
    contracts: [],
    contractFactsStartSequence: 1,
    currentMonthEventCount: events.length,
    currentMonthBirthCount: 0,
    currentMonthCommandExecutionIds: [],
  };
  const result = m3WorldStateSchema.safeParse(state);
  if (!result.success) {
    throw new Error(`M3 initial world is invalid: ${result.error.issues.map((issue) => issue.message).join('; ')}`);
  }
  return result.data;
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
