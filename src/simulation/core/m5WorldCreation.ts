import { canonicalJson, sha256Hex } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { actorIdSchema } from './types';
import type { ContentRegistry, M1GoalTemplate } from './registry';
import { createM4Registry } from './m4Content';
import { createM4World } from '../../persistence/m4Migration';
import { RngStreams } from './rng';
import { createInitialGoal, equalAlleleTraits } from './state';
import { initializeClanLeaders } from '../politics/clanLeadership';
import {
  M5_CONTENT_PACK_VERSION,
  M5_CONTROLLED_CHARACTER_TEMPLATE_ID,
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_ENGINE_VERSION,
  M5_FROZEN_M3_HOLDER_TEMPLATE_IDS,
  M5_NEW_CLAN_IDS,
  M5_PROFESSION_IDS,
  M5_SCHEMA_VERSION,
  m5ArchiveEventSchema,
  m5EmittedEventSchema,
  type M5ArchiveEvent,
  type M5Character,
  type M5WorldState,
} from './m5Types';
import { checkM5EventBudget, type M5BudgetEmission } from './m5Budget';
import { createM5ContentRegistry, m5Content } from './m5Content';
import { createM5GenesisOffer } from './m5GenesisOffer';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from './m5State';

export interface CreateM5WorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
  readonly professionId?: string | null;
}

interface FreshCharacterTemplate {
  readonly templateId: string;
  readonly initialLocationIds: readonly string[];
  readonly birthMonthOffset: number;
  readonly aptitudeRangeBP: readonly [number, number];
  readonly attributeRanges: Readonly<Record<string, readonly [number, number]>>;
  readonly goalTemplateIds: readonly string[];
  readonly initialSkillXP?: Readonly<Record<string, number>>;
  readonly bloodlineId: string | null;
  readonly professionId: string | null;
}

function sourceHistoryDigest(events: readonly unknown[], archiveFloorSequence: number, legacyEventsUnavailable: number): string {
  return sha256Hex(canonicalJson({ archiveFloorSequence, legacyEventsUnavailable, events }));
}

function migrationIdFor(
  sourceWorldId: string,
  sourceArchiveFloorSequence: number,
  sourceLegacyEventsUnavailable: number,
  digest: string,
  targetContentHash: string,
): string {
  return sha256Hex(canonicalJson([
    sourceWorldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    digest,
    targetContentHash,
  ]));
}

function freshTemplates(registry: ContentRegistry, target: ReturnType<typeof m5Content>): FreshCharacterTemplate[] {
  const m1 = registry.m1Content();
  if (!m1) throw new Error('M5 world creation requires the frozen M1/M3 character and goal templates');
  const holders = M5_FROZEN_M3_HOLDER_TEMPLATE_IDS.map((templateId) => {
    const template = m1.characterTemplates.find((candidate) => candidate.templateId === templateId);
    if (!template) throw new Error(`Missing frozen M3 holder template ${templateId}`);
    return {
      templateId: template.templateId,
      initialLocationIds: template.initialLocationIds,
      birthMonthOffset: template.birthMonthOffset,
      aptitudeRangeBP: template.aptitudeRangeBP,
      attributeRanges: template.attributeRanges,
      goalTemplateIds: template.goalTemplateIds,
      ...(template.initialSkillXP === undefined ? {} : { initialSkillXP: template.initialSkillXP }),
      bloodlineId: null,
      professionId: null,
    };
  });
  const created = target.characterTemplates().map((template) => ({
    templateId: template.templateId,
    initialLocationIds: template.initialLocationIds,
    birthMonthOffset: template.birthMonthOffset,
    aptitudeRangeBP: template.aptitudeRangeBP,
    attributeRanges: template.attributeRanges,
    goalTemplateIds: template.goalTemplateIds,
    ...(template.initialSkillXP === undefined ? {} : { initialSkillXP: template.initialSkillXP }),
    bloodlineId: template.bloodlineId,
    professionId: template.professionId,
  }));
  return [...holders, ...created].sort((left, right) => compareStableIds(left.templateId, right.templateId));
}

function buildCharacters(
  registry: ContentRegistry,
  templates: readonly FreshCharacterTemplate[],
  worldId: string,
  seed: string,
): {
  characters: M5Character[];
  goals: M5WorldState['goals'];
  healthByCharacterId: M5WorldState['healthByCharacterId'];
  rng: M5WorldState['rng'];
} {
  const content = registry.m1Content();
  if (!content) throw new Error('M5 world creation requires M1 goal templates');
  const streams = RngStreams.fromSeed(seed, ['world.pulse', 'character.roster', 'character.ai']);
  const characters: M5Character[] = [];
  const goals: M5WorldState['goals'] = [];
  const healthByCharacterId: M5WorldState['healthByCharacterId'] = {};
  for (const template of templates) {
    const characterId = actorIdSchema.parse(deriveStableId('character', `${worldId}|${template.templateId}`));
    const locationId = template.initialLocationIds[streams.nextInt('character.roster', template.initialLocationIds.length)]!;
    const aptitudeBP = template.aptitudeRangeBP[0]
      + streams.nextInt('character.roster', template.aptitudeRangeBP[1] - template.aptitudeRangeBP[0] + 1);
    const attributes: Record<string, number> = {};
    for (const [attribute, range] of Object.entries(template.attributeRanges).sort(([left], [right]) => compareStableIds(left, right))) {
      attributes[attribute] = range[0] + streams.nextInt('character.roster', range[1] - range[0] + 1);
    }
    const skills: Record<string, { xp: number }> = {};
    for (const goalTemplateId of template.goalTemplateIds) {
      const goalTemplate = content.goalTemplates.find((candidate) => candidate.templateGoalId === goalTemplateId);
      if (!goalTemplate) throw new Error(`Missing goal template ${goalTemplateId}`);
      if (goalTemplate.kind === 'improve_skill') {
        skills[goalTemplate.skillId] = { xp: template.initialSkillXP?.[goalTemplate.skillId] ?? 0 };
      }
    }
    const goalIds: string[] = [];
    for (const goalTemplateId of template.goalTemplateIds) {
      const goalTemplate = content.goalTemplates.find((candidate) => candidate.templateGoalId === goalTemplateId);
      if (!goalTemplate) throw new Error(`Missing goal template ${goalTemplateId}`);
      const goalId = deriveStableId('goal', `${characterId}|${goalTemplateId}|0`);
      goalIds.push(goalId);
      const goal = createInitialGoal(
        goalTemplate as M1GoalTemplate,
        goalId,
        characterId,
        locationId,
        streams,
        'character.roster',
        0,
      ) as unknown as M5WorldState['goals'][number];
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
      bloodlineId: template.bloodlineId,
      professionId: template.professionId,
    });
    healthByCharacterId[characterId] = {
      characterId,
      vitality: 1_000,
      energy: 1_000,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    };
  }
  characters.sort((left, right) => compareStableIds(left.characterId, right.characterId));
  return { characters, goals, healthByCharacterId, rng: streams.snapshot() };
}

/**
 * Creates a fresh schema-7 M5 world through a private M4 bootstrap. The
 * ephemeral schema-6 state contributes the v4 prefix and source marker facts;
 * the returned state holds the 72-character M5 roster, 4 clans, frozen M3
 * settlements/offices/economy and the 72 v5 initialization events.
 */
export function createM5World(options: CreateM5WorldOptions): M5WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const professionId = options.professionId ?? null;
  if (professionId !== null
    && (typeof professionId !== 'string' || !(M5_PROFESSION_IDS as readonly string[]).includes(professionId))) {
    throw new Error(`Unknown M5 starting profession: ${String(professionId)}`);
  }
  const registry = options.registry ?? createM5ContentRegistry();
  const target = m5Content(registry);
  const content = registry.manifest();
  const map = registry.m3Map();
  const m4 = createM4World({ seed, registry: createM4Registry() });

  const sourceDigest = sourceHistoryDigest(m4.events, m4.archiveFloorSequence, m4.legacyEventsUnavailable);
  const migrationId = migrationIdFor(
    m4.worldId,
    m4.archiveFloorSequence,
    m4.legacyEventsUnavailable,
    sourceDigest,
    content.hash,
  );
  const worldId = deriveStableId('world', canonicalJson([
    M5_ENGINE_VERSION, M5_SCHEMA_VERSION, content.hash, seed, 'new',
  ]));
  const controllerId = deriveStableId('player', `${M5_ENGINE_VERSION}|${worldId}|controller|${seed}`);
  const markerSequence = m4.eventSequence + 1;
  const marker = m5ArchiveEventSchema.parse({
    eventFormatVersion: 5,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: m4.clock.monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m4.worldId,
      sourceEngineVersion: '0.6.0',
      sourceSchemaVersion: 6,
      sourceArchiveFloorSequence: m4.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m4.legacyEventsUnavailable,
      sourceHistoryDigest: sourceDigest,
      targetEngineVersion: M5_ENGINE_VERSION,
      targetSchemaVersion: M5_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M5_CONTENT_PACK_VERSION,
      targetContentHash: content.hash,
      migrationId,
    },
  });

  const templates = freshTemplates(registry, target);
  const resolvedTemplates = professionId === null
    ? templates
    : templates.map((template) => template.templateId === M5_CONTROLLED_CHARACTER_TEMPLATE_ID
      ? { ...template, professionId }
      : template);
  const built = buildCharacters(registry, resolvedTemplates, worldId, seed);
  const characterByTemplate = new Map(built.characters.map((character) => [character.templateId, character]));
  const characterIdByTemplate = (templateId: string): string => {
    const character = characterByTemplate.get(templateId);
    if (!character) throw new Error(`Fresh M5 roster is missing template ${templateId}`);
    return character.characterId;
  };

  const clans = initializeClanLeaders(
    {
      newClans: target.clans()
        .filter((clan) => (M5_NEW_CLAN_IDS as readonly string[]).includes(clan.clanId))
        .map((clan) => ({ clanId: clan.clanId, initialLeaderTemplateId: clan.initialLeaderTemplateId })),
    },
    built.characters.map((character) => ({
      characterId: character.characterId,
      templateId: character.templateId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    { origin: 'new' },
  );

  const clanMemberships = target.clans().flatMap((clan) =>
    clan.memberTemplateIds.map((templateId) => ({
      clanId: clan.clanId,
      characterId: characterIdByTemplate(templateId),
      status: 'active' as const,
    })));
  const charClanById = new Map(clanMemberships.map((membership) => [membership.characterId, membership.clanId]));

  const offices = map.offices.map((office) => ({
    officeId: office.officeId,
    settlementId: office.settlementId,
    holderId: characterIdByTemplate(office.initialHolderTemplateId),
    mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
  }));
  const memberships = offices.map((office) => ({
    officeId: office.officeId,
    characterId: office.holderId,
    status: 'active' as const,
  }));
  const officesByCharacter = new Map<string, string[]>();
  for (const membership of memberships) {
    const list = officesByCharacter.get(membership.characterId) ?? [];
    list.push(membership.officeId);
    officesByCharacter.set(membership.characterId, list);
  }

  const settlements = map.settlements.map(({ settlementId, provinceId, initialPopulation }) => {
    if (initialPopulation === null) throw new Error('M5 initial population is not set in versioned content');
    return { settlementId, provinceId, population: initialPopulation };
  });
  const accounts = map.settlements.flatMap((settlement) => settlement.economy.map((resource) => ({
    kind: 'settlement' as const,
    accountId: deriveStableId('account', `${settlement.settlementId}|${resource.resourceId}`),
    settlementId: settlement.settlementId,
    resourceId: resource.resourceId,
    balance: resource.initialBalance,
  })));

  const initEvents = built.characters.map((character, index) => {
    const sequence = markerSequence + 1 + index;
    const clanId = charClanById.get(character.characterId);
    if (!clanId) throw new Error(`Fresh M5 character ${character.characterId} has no clan membership`);
    const officeIds = [...(officesByCharacter.get(character.characterId) ?? [])].sort(compareStableIds);
    return m5EmittedEventSchema.parse({
      eventFormatVersion: 5,
      id: formatSequenceId('evt', sequence),
      monthIndex: 0,
      sequence,
      participants: [{ kind: 'character', id: character.characterId }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'initialization',
      commandExecutionId: null,
      type: 'character_initialized',
      payload: {
        characterId: character.characterId,
        templateId: character.templateId,
        clanId,
        officeMembershipOfficeIds: officeIds,
        bloodlineId: character.bloodlineId,
        professionId: character.professionId,
      },
    });
  });

  const initializationEvents: M5ArchiveEvent[] = [...(m4.events as unknown as M5ArchiveEvent[]), marker, ...initEvents];
  const initializationSequence = markerSequence + built.characters.length;
  if (initializationEvents.length !== initializationSequence) {
    throw new Error('M5 fresh history must retain its complete month-0 archive');
  }
  const settlementAuthorityById = Object.fromEntries(offices.map((office) => [office.settlementId, office.officeId]));
  const politics = {
    controlledCharacterId: characterIdByTemplate(M5_CONTROLLED_CHARACTER_TEMPLATE_ID),
    provinceControlById: Object.fromEntries(map.provinceIds.map((provinceId) => [provinceId, null])),
    settlementAuthorityById,
    clans,
    clanMemberships,
    memberships,
    offices,
    delegations: [],
  };
  const baseEconomy = {
    settlements,
    accounts,
    ledgerCheckpoint: {
      throughMonthIndex: null,
      throughSequence: 0,
      balancesByAccountId: Object.fromEntries(accounts.map((account) => [account.accountId, account.balance])),
    },
    ledger: [],
    ledgerSequence: 0,
  };
  const routeContent = registry.m1Content();
  if (!routeContent) throw new Error('M5 world creation requires M1 route content for the genesis contract offer');
  const genesisOffer = createM5GenesisOffer({
    worldId,
    politics: politics as unknown as M5WorldState['politics'],
    characters: built.characters,
    economy: baseEconomy as unknown as M5WorldState['economy'],
    routeEdges: routeContent.routeEdges,
    sequence: initializationSequence + 1,
  });
  const events: M5ArchiveEvent[] = [...initializationEvents, genesisOffer.event];
  const eventSequence = initializationSequence + 1;
  const candidate = {
    schemaVersion: M5_SCHEMA_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    worldId,
    controllerId,
    seed,
    clock: { monthIndex: 0 },
    revision: 0,
    tickCount: 0,
    content,
    rng: built.rng,
    eventSequence,
    events,
    commandLog: [],
    diagnostics: { lastPulse: m4.diagnostics.lastPulse, eventsDropped: eventSequence - events.length },
    characters: built.characters,
    goals: built.goals,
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
    politics,
    economy: genesisOffer.economy,
    contracts: [genesisOffer.contract],
    contractFactsStartSequence: 1,
    healthByCharacterId: built.healthByCharacterId,
    worldUpgradedSequence: markerSequence,
    currentMonthEventCount: events.length,
    currentMonthBirthCount: 0,
    currentMonthCommandExecutionIds: [genesisOffer.commandExecutionId],
    currentMonthCombatEncounterCount: 0 as const,
    sandbox: { ...M5_DEFAULT_SANDBOX_SETTINGS },
  };

  const parsed = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(candidate);
  if (!parsed.success) {
    throw new Error(`M5 fresh world is invalid: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  const state = parsed.data;

  const emissions: M5BudgetEmission[] = events.map((event) => {
    if (event.id === genesisOffer.event.id) return genesisOffer.emission;
    const withClass = event as { budgetClass?: M5BudgetEmission['budgetClass'] };
    if (withClass.budgetClass === undefined) throw new Error('M5 fresh history contains an unclassified event');
    return {
      budgetClass: withClass.budgetClass,
      source: withClass.budgetClass === 'migration' ? 'migration' : 'initialization',
      commandExecutionId: null,
      contractId: null,
      settlementId: null,
    };
  });
  const budget = checkM5EventBudget({
    monthIndex: 0,
    historyComplete: true,
    unclassifiedLegacyEvents: 0,
    emissions,
  });
  if (!budget.ok) throw new Error(`M5 fresh world exceeds the month-0 budget: ${budget.code}`);
  return state;
}
