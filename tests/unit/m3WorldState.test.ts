import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { createWorld } from '../../src/simulation/core/state';
import { projectM3Map } from '../../src/simulation/core/queries';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { actorIdSchema, commandIdSchema, m3ArchiveEventSchema, m3WorldStateSchema, worldIdSchema, worldStateSchema } from '../../src/simulation/core/types';
import { ArchiveError, createM3PortableArchive, parseM3PortableArchive, serializeM3PortableArchive } from '../../src/persistence/archive';
import type { AnyWorldEvent, M3WorldState, Parentage } from '../../src/simulation/core/types';

function makeState(characterCount: number, livingCount = Math.min(characterCount, 64)) {
  const base = createWorld({ seed: 'm3-world-state-capacity', registry: createM1Registry() });
  const templates = base.characters.map((character) => ({
    character,
    goals: base.goals.filter((goal) => goal.actorId === character.characterId),
  }));
  const characters = [...base.characters];
  const goals = [...base.goals];
  let serial = 0;

  while (characters.filter((character) => character.status === 'living').length < livingCount) {
    const template = templates[serial % templates.length]!;
    const characterId = actorIdSchema.parse(`character_m3a${serial.toString(36).padStart(3, '0')}`);
    const copiedGoals = template.goals.slice(0, 2).map((goal, index) => ({
      ...goal,
      goalId: `goal_m3a${serial.toString(36).padStart(3, '0')}${index}`,
      actorId: characterId,
    }));
    characters.push({
      ...template.character,
      characterId,
      goalIds: copiedGoals.map((goal) => goal.goalId),
    });
    goals.push(...copiedGoals);
    serial += 1;
  }

  const livingCharacters = characters.filter((character) => character.status === 'living')
    .sort((left, right) => compareStableIds(left.characterId, right.characterId));
  while (characters.length < characterCount) {
    const template = templates[serial % templates.length]!.character;
    characters.push({
      ...template,
      characterId: actorIdSchema.parse(`character_m3d${serial.toString(36).padStart(3, '0')}`),
      goalIds: [],
      activeActivityId: null,
      status: 'deceased',
      deathMonthIndex: 0,
      deathCause: 'age',
    });
    serial += 1;
  }

  const settlements = Array.from({ length: 6 }, (_, index) => ({
    settlementId: `shinobi-m3:settlement-s${index + 1}`,
    provinceId: index < 3 ? `shinobi-m1:location-${['hidden-leaf', 'river-crossing', 'training-ground'][index]}` : `shinobi-m3:province-p${index + 1}`,
    population: 0,
  }));
  const resources = ['food', 'materials', 'currency'] as const;
  const food = [42, 48, 66, 30, 48, 18];
  const materials = [6, 15, 12, 18, 12, 15];
  const accounts = settlements.flatMap((settlement, index) => resources.map((resourceId) => ({
    kind: 'settlement' as const,
    accountId: deriveStableId('account', `${settlement.settlementId}|shinobi-m3:resource-${resourceId}`),
    settlementId: settlement.settlementId,
    resourceId: `shinobi-m3:resource-${resourceId}`,
    balance: resourceId === 'food' ? food[index]! : resourceId === 'materials' ? materials[index]! : 24,
  })));
  const offices = settlements.map((settlement, index) => ({
    officeId: `shinobi-m3:office-authority-s${index + 1}`,
    settlementId: settlement.settlementId,
    holderId: livingCharacters[index]?.characterId ?? null,
    mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
  }));
  const assignedOffices = offices.filter((office) => office.holderId !== null);
  const officeIdsByHolder = new Map<string, string[]>();
  for (const office of assignedOffices) {
    const memberships = officeIdsByHolder.get(office.holderId!) ?? [];
    memberships.push(office.officeId);
    officeIdsByHolder.set(office.holderId!, memberships);
  }

  const origin = `migrated:${'a'.repeat(64)}`;
  const engineVersion = '0.5.0';
  const schemaVersion = 5;
  const worldId = worldIdSchema.parse(deriveStableId('world', canonicalJson([
    engineVersion, schemaVersion, base.content.hash, base.seed, origin,
  ])));
  const state = {
    ...base,
    schemaVersion,
    engineVersion,
    worldId,
    controllerId: actorIdSchema.parse(deriveStableId('player', `${engineVersion}|${worldId}|controller|${base.seed}`)),
    characters: characters.map((character) => ({
      ...character,
      ageMonths: base.clock.monthIndex - character.birthMonthIndex,
    })),
    goals,
    origin,
    events: [
      ...base.events,
      {
        eventFormatVersion: 3,
        id: 'evt_000004',
        monthIndex: 0,
        sequence: 4,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'migration',
        commandExecutionId: null,
        type: 'world_migrated',
        payload: {
          sourceWorldId: base.worldId,
          sourceChecksum: `sha256:${'b'.repeat(64)}`,
          sourceEngineVersion: '0.4.0',
          sourceSchemaVersion: 4,
          targetEngineVersion: '0.5.0',
          targetSchemaVersion: 5,
          officeAssignments: assignedOffices.map((office) => ({ officeId: office.officeId, characterId: office.holderId! })),
        },
      },
    ],
    eventSequence: 4,
    politics: {
      controlledCharacterId: null,
      provinceControlById: Object.fromEntries(Array.from({ length: 8 }, (_, index) => [
        index < 3 ? `shinobi-m1:location-${['hidden-leaf', 'river-crossing', 'training-ground'][index]}` : `shinobi-m3:province-p${index + 1}`,
        null,
      ])),
      settlementAuthorityById: Object.fromEntries(offices.map((office) => [office.settlementId, office.officeId])),
      clans: [
        { clanId: 'shinobi-m3:clan-s1-s3' },
        { clanId: 'shinobi-m3:clan-s4-s6' },
      ],
      clanMemberships: [],
      memberships: assignedOffices.map((office) => ({ officeId: office.officeId, characterId: office.holderId!, status: 'active' as const })),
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
    contractFactsStartSequence: 4,
    currentMonthEventCount: 4,
    currentMonthBirthCount: 0,
    currentMonthCommandExecutionIds: [],
  };
  return state;
}

function alignM3Content(state: M3WorldState, registry = createM3MapRegistry()): M3WorldState {
  const content = registry.manifest();
  const worldId = worldIdSchema.parse(deriveStableId('world', canonicalJson([
    state.engineVersion, state.schemaVersion, content.hash, state.seed, state.origin,
  ])));
  return {
    ...state,
    content,
    worldId,
    controllerId: actorIdSchema.parse(deriveStableId('player', `${state.engineVersion}|${worldId}|controller|${state.seed}`)),
  };
}

function withMonthlyRelationshipMemory(state: M3WorldState, ownerIndex: number, participantStartIndex: number) {
  const owner = state.characters[ownerIndex]!;
  const from = state.characters[participantStartIndex]!;
  const to = state.characters[(participantStartIndex + 1) % state.characters.length]!;
  const executionId = 'exec-advance-1';
  const events: AnyWorldEvent[] = [...state.events];
  let sequence = state.eventSequence + 1;
  const append = (event: unknown) => events.push(m3ArchiveEventSchema.parse(event));

  append({
    eventFormatVersion: 3,
    id: formatSequenceId('evt', sequence),
    monthIndex: 1,
    sequence: sequence++,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: executionId,
    type: 'month_advanced',
    payload: { year: 1, month: 2, pulse: 0 },
  });
  for (const settlement of state.economy.settlements) {
    const resources = state.economy.accounts
      .filter((account) => account.kind === 'settlement' && account.settlementId === settlement.settlementId)
      .sort((left, right) => compareStableIds(left.resourceId, right.resourceId))
      .map((account) => ({
        resourceId: account.resourceId,
        produced: 0,
        requested: 0,
        consumed: 0,
        shortfall: 0,
        balanceAfter: account.balance,
      }));
    append({
      eventFormatVersion: 3,
      id: formatSequenceId('evt', sequence),
      monthIndex: 1,
      sequence: sequence++,
      participants: [{ kind: 'settlement', id: settlement.settlementId }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'economy_monthly',
      commandExecutionId: executionId,
      type: 'settlement_month_settled',
      payload: { settlementId: settlement.settlementId, resources },
    });
  }
  const dimensions = { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 };
  const memoryEventId = formatSequenceId('evt', sequence);
  append({
    eventFormatVersion: 3,
    id: memoryEventId,
    monthIndex: 1,
    sequence: sequence++,
    participants: [
      { kind: 'character', id: from.characterId },
      { kind: 'character', id: to.characterId },
    ],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: executionId,
    type: 'relationship_changed',
    payload: { fromId: from.characterId, toId: to.characterId, before: dimensions, after: dimensions, causalEventIds: [] },
  });

  return {
    ...state,
    clock: { monthIndex: 1 },
    tickCount: 1,
    characters: state.characters.map((character) => ({ ...character, ageMonths: 1 - character.birthMonthIndex })),
    events,
    eventSequence: sequence - 1,
    currentMonthEventCount: 8,
    currentMonthCommandExecutionIds: [executionId],
    memories: [{ ownerId: owner.characterId, eventId: memoryEventId, salience: 1, confidence: 1, recordedMonthIndex: 1 }],
  } as M3WorldState;
}

function ledgerForMonth(state: ReturnType<typeof makeState>, monthIndex: number, count: number) {
  const account = state.economy.accounts[0]!;
  const startSequence = state.economy.ledgerSequence + 1;
  const entries = Array.from({ length: count }, (_, index) => ({
    entryId: formatSequenceId('ledger', startSequence + index),
    monthIndex,
    accountId: account.accountId,
    resourceId: account.resourceId,
    delta: index % 2 === 0 ? 1 : -1,
    reason: index % 2 === 0 ? 'production' as const : 'consumption' as const,
    counterpartyAccountId: null,
    contractId: null,
    commandExecutionId: null,
  }));
  return {
    ...state,
    economy: {
      ...state.economy,
      accounts: state.economy.accounts.map((candidate, index) => index === 0
        ? { ...candidate, balance: candidate.balance + (count % 2) }
        : candidate),
      ledger: entries,
      ledgerSequence: startSequence + count - 1,
    },
  };
}

function archiveCode(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ArchiveError ? error.code : error instanceof Error ? `${error.name}: ${error.message}` : 'NOT_ARCHIVE_ERROR';
  }
}

function makeEvictedLegacyBoundaryHistory(state: M3WorldState, legacySequence: number | null, monthOneProgressCount = 322) {
  const character = state.characters[0]!;
  const events: AnyWorldEvent[] = [];
  const append = (event: unknown) => events.push(m3ArchiveEventSchema.parse(event));
  const initialization = (sequence: number) => ({
    eventFormatVersion: 3 as const,
    id: formatSequenceId('evt', sequence),
    monthIndex: 0,
    sequence,
    participants: [{ kind: 'character' as const, id: character.characterId }],
    causalRefs: [],
    visibility: 'objective' as const,
    budgetClass: 'initialization' as const,
    commandExecutionId: null,
    type: 'character_initialized' as const,
    payload: { characterId: character.characterId, templateId: character.templateId, clanId: null, officeMembershipOfficeIds: [] },
  });
  for (let sequence = 1; sequence <= 7; sequence += 1) {
    append(sequence === legacySequence
      ? {
        eventFormatVersion: 1,
        id: formatSequenceId('evt', sequence),
        monthIndex: 0,
        sequence,
        type: 'character_initialized',
        participants: [character.characterId],
        causalRefs: [],
        visibility: 'objective',
        payload: { characterId: character.characterId, templateId: character.templateId },
      }
      : initialization(sequence));
  }
  let sequence = 8;
  const appendSettlementSummaries = (monthIndex: number, executionId: string) => {
    for (const settlement of state.economy.settlements) {
      const resources = state.economy.accounts
        .filter((account) => account.kind === 'settlement' && account.settlementId === settlement.settlementId)
        .map((account) => account.resourceId)
        .sort(compareStableIds)
        .map((resourceId) => ({ resourceId, produced: 0, requested: 0, consumed: 0, shortfall: 0, balanceAfter: 0 }));
      append({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', sequence),
        monthIndex,
        sequence,
        participants: [{ kind: 'settlement', id: settlement.settlementId }],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'economy_monthly',
        commandExecutionId: executionId,
        type: 'settlement_month_settled',
        payload: { settlementId: settlement.settlementId, resources },
      });
      sequence += 1;
    }
  };
  for (let monthIndex = 1; monthIndex <= 145; monthIndex += 1) {
    const executionId = commandIdSchema.parse(`execution-month-${monthIndex}`);
    if (monthIndex === 1) {
      append({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', sequence),
        monthIndex,
        sequence,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'inherited_pipeline',
        commandExecutionId: executionId,
        type: 'month_advanced',
        payload: { year: 1, month: 2, pulse: 0 },
      });
      sequence += 1;
      for (let index = 0; index < monthOneProgressCount; index += 1) {
        append({
          eventFormatVersion: 3,
          id: formatSequenceId('evt', sequence),
          monthIndex,
          sequence,
          participants: [{ kind: 'character', id: character.characterId }],
          causalRefs: [],
          visibility: 'objective',
          budgetClass: 'inherited_pipeline',
          commandExecutionId: executionId,
          type: 'skill_progressed',
          payload: { characterId: character.characterId, activityId: 'activity_m3a', skillId: 'skill_m3a', xpDelta: 1, xpTotal: index + 1 },
        });
        sequence += 1;
      }
      appendSettlementSummaries(monthIndex, executionId);
    } else if (monthIndex === 145) {
      append({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', sequence),
        monthIndex,
        sequence,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'inherited_pipeline',
        commandExecutionId: executionId,
        type: 'month_advanced',
        payload: { year: 84, month: 5, pulse: 0 },
      });
      sequence += 1;
      appendSettlementSummaries(monthIndex, executionId);
    } else {
      append({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', sequence),
        monthIndex,
        sequence,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'inherited_pipeline',
        commandExecutionId: executionId,
        type: 'month_advanced',
        payload: { year: Math.floor(monthIndex / 12) + 1, month: (monthIndex % 12) + 1, pulse: 0 },
      });
      sequence += 1;
      appendSettlementSummaries(monthIndex, executionId);
    }
  }
  const head = events.length;
  const currentExecutionId = commandIdSchema.parse('execution-month-145');
  return {
    events,
    state: {
      ...state,
      clock: { monthIndex: 145 },
      tickCount: 145,
      characters: state.characters.map((character) => ({ ...character, ageMonths: 145 - character.birthMonthIndex })),
      contractFactsStartSequence: 1,
      eventSequence: head,
      events: events.slice(-1_000),
      diagnostics: { ...state.diagnostics, eventsDropped: head - 1_000 },
      economy: {
        ...state.economy,
        ledgerCheckpoint: { ...state.economy.ledgerCheckpoint, throughMonthIndex: 143 },
      },
      currentMonthEventCount: 7,
      currentMonthBirthCount: 0,
      currentMonthCommandExecutionIds: [currentExecutionId],
    } as M3WorldState,
  };
}

describe('M3 schema-5 world state', () => {
  it('projects a stable immutable map view regardless of state collection order', () => {
    const registry = createM3MapRegistry();
    const state = createM3World({ seed: 'map-projection-order', registry });
    const expected = projectM3Map(state, registry);
    fc.assert(fc.property(
      fc.shuffledSubarray(state.characters, { minLength: state.characters.length, maxLength: state.characters.length }),
      fc.shuffledSubarray(state.economy.accounts, { minLength: state.economy.accounts.length, maxLength: state.economy.accounts.length }),
      fc.shuffledSubarray(state.politics.offices, { minLength: state.politics.offices.length, maxLength: state.politics.offices.length }),
      fc.shuffledSubarray(state.politics.clanMemberships, { minLength: state.politics.clanMemberships.length, maxLength: state.politics.clanMemberships.length }),
      (characters, accounts, offices, clanMemberships) => {
        const shuffled = structuredClone(state);
        shuffled.characters = characters;
        shuffled.economy.accounts = accounts;
        shuffled.politics.offices = offices;
        shuffled.politics.clanMemberships = clanMemberships;
        expect(projectM3Map(shuffled, registry)).toEqual(expected);
      },
    ), { seed: 20261203, numRuns: 64 });
    expect(expected.provinces).toHaveLength(8);
    expect(expected.routes).toHaveLength(18);
    expect(expected.settlements).toHaveLength(6);
    expect(expected.characters.filter(({ controlled }) => controlled)).toHaveLength(1);
    expect(Object.isFrozen(expected)).toBe(true);
    expect(Object.isFrozen(expected.settlements[0])).toBe(true);
    expect(() => projectM3Map(state, createM1Registry())).toThrow('registry does not match');
  });

  it('rejects generated duplicate directed relationship records', () => {
    const state = makeState(6) as M3WorldState;
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 1, max: 5 }),
      (fromIndex, offset) => {
        const from = state.characters[fromIndex]!.characterId;
        const to = state.characters[(fromIndex + offset) % state.characters.length]!.characterId;
        const duplicate = {
          fromId: from,
          toId: to,
          trust: 0,
          affection: 0,
          fear: 0,
          obligation: 0,
          rivalry: 0,
          updatedMonthIndex: state.clock.monthIndex,
          lastEventId: state.events[0]!.id,
        };
        expect(m3WorldStateSchema.safeParse({ ...state, relationships: [duplicate, duplicate] }).success).toBe(false);
      },
    ), { seed: 20261203, numRuns: 24, examples: [[0, 1]] });
  });

  it('rejects generated duplicate directed mentor links', () => {
    const state = makeState(6) as M3WorldState;
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 1, max: 5 }),
      (teacherIndex, offset) => {
        const duplicate = {
          teacherId: state.characters[teacherIndex]!.characterId,
          learnerId: state.characters[(teacherIndex + offset) % state.characters.length]!.characterId,
          establishedMonthIndex: state.clock.monthIndex,
          educationEventId: state.events[0]!.id,
        };
        expect(m3WorldStateSchema.safeParse({ ...state, mentorLinks: [duplicate, duplicate] }).success).toBe(false);
      },
    ), { seed: 20261203, numRuns: 24, examples: [[0, 1]] });
  });

  it('rejects generated invalid parentage graphs at the M3 schema boundary', () => {
    const state = makeState(6) as M3WorldState;
    fc.assert(fc.property(
      fc.constantFrom('duplicate_child', 'unknown_child', 'unknown_parent', 'unknown_social_parent', 'self_parent', 'biological_cycle', 'future_record'),
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 1, max: 5 }),
      (invalidation, childIndex, offset) => {
        const child = state.characters[childIndex]!.characterId;
        const other = state.characters[(childIndex + offset) % state.characters.length]!.characterId;
        const record = {
          childId: child,
          biologicalParentIds: [other],
          socialParentIds: [],
          establishedMonthIndex: state.clock.monthIndex,
        };
        let parentage: Parentage[] = [record];
        if (invalidation === 'duplicate_child') parentage = [record, { ...record }];
        if (invalidation === 'unknown_child') parentage = [{ ...record, childId: actorIdSchema.parse('character_missing') }];
        if (invalidation === 'unknown_parent') parentage = [{ ...record, biologicalParentIds: [actorIdSchema.parse('character_missing')] }];
        if (invalidation === 'unknown_social_parent') parentage = [{ ...record, socialParentIds: [actorIdSchema.parse('character_missing')] }];
        if (invalidation === 'self_parent') parentage = [{ ...record, biologicalParentIds: [child] }];
        if (invalidation === 'biological_cycle') {
          parentage = [
            record,
            { ...record, childId: other, biologicalParentIds: [child] },
          ];
        }
        if (invalidation === 'future_record') parentage = [{ ...record, establishedMonthIndex: state.clock.monthIndex + 1 }];

        expect(m3WorldStateSchema.safeParse({ ...state, parentage }).success).toBe(false);
      },
    ), {
      seed: 20261203,
      numRuns: 24,
      examples: [
        ['duplicate_child', 0, 1],
        ['unknown_child', 0, 1],
        ['unknown_parent', 0, 1],
        ['unknown_social_parent', 0, 1],
        ['self_parent', 0, 1],
        ['biological_cycle', 0, 1],
        ['future_record', 0, 1],
      ],
    });
  });

  it('rejects generated inherited history beyond M3 month and memory bounds', () => {
    const state = makeState(6) as M3WorldState;
    fc.assert(fc.property(
      fc.constantFrom('memory_limit', 'memory_future', 'relationship_future', 'mentor_future', 'completed_teaching_future'),
      (invalidation) => {
        const [first, second] = state.characters;
        if (invalidation === 'memory_limit') {
          const memories = Array.from({ length: 65 }, () => ({
            ownerId: first!.characterId,
            eventId: state.events[0]!.id,
            salience: 1,
            confidence: 1,
            recordedMonthIndex: state.clock.monthIndex,
          }));
          expect(m3WorldStateSchema.safeParse({ ...state, memories }).success).toBe(false);
        } else if (invalidation === 'memory_future') {
          const memory = {
            ownerId: first!.characterId,
            eventId: state.events[0]!.id,
            salience: 1,
            confidence: 1,
            recordedMonthIndex: state.clock.monthIndex + 1,
          };
          expect(m3WorldStateSchema.safeParse({ ...state, memories: [memory] }).success).toBe(false);
        } else if (invalidation === 'relationship_future') {
          const relationship = {
            fromId: first!.characterId,
            toId: second!.characterId,
            trust: 0,
            affection: 0,
            fear: 0,
            obligation: 0,
            rivalry: 0,
            updatedMonthIndex: state.clock.monthIndex + 1,
            lastEventId: state.events[0]!.id,
          };
          expect(m3WorldStateSchema.safeParse({ ...state, relationships: [relationship] }).success).toBe(false);
        } else if (invalidation === 'mentor_future') {
          const mentorLink = {
            teacherId: first!.characterId,
            learnerId: second!.characterId,
            establishedMonthIndex: state.clock.monthIndex + 1,
            educationEventId: state.events[0]!.id,
          };
          expect(m3WorldStateSchema.safeParse({ ...state, mentorLinks: [mentorLink] }).success).toBe(false);
        } else {
          const completedTeaching = {
            teacherId: first!.characterId,
            learnerId: second!.characterId,
            eventId: state.events[0]!.id,
            completedMonthIndex: state.clock.monthIndex + 1,
          };
          expect(m3WorldStateSchema.safeParse({ ...state, completedTeachings: [completedTeaching] }).success).toBe(false);
        }
      },
    ), {
      seed: 20261203,
      numRuns: 20,
      examples: [
        ['memory_limit'],
        ['memory_future'],
        ['relationship_future'],
        ['mentor_future'],
        ['completed_teaching_future'],
      ],
    });
  });

  it('rejects generated goal/activity cross-reference drift at the M3 schema boundary', () => {
    const state = makeState(6) as M3WorldState;
    const actor = state.characters[0]!;
    const goal = state.goals.find((entry) => entry.actorId === actor.characterId && entry.kind === 'improve_skill')!;
    const targetId = goal.kind === 'improve_skill' ? goal.targetId : '';
    const activityId = 'activity_m3_cross_reference';
    const activity = {
      activityId,
      actorId: actor.characterId,
      goalId: goal.goalId,
      targetId,
      startMonthIndex: state.clock.monthIndex,
      durationMonths: 1,
      remainingMonths: 1,
      progress: 0,
      status: 'active' as const,
      outcome: null,
      interruptionPolicy: 'none' as const,
      resourceReservations: [] as never[],
      kind: 'train' as const,
    };
    fc.assert(fc.property(
      fc.constantFrom('goal_list_mismatch', 'unknown_goal_actor', 'orphan_activity', 'foreign_activity_owner'),
      (invalidation) => {
        const otherActor = state.characters[1]!;
        const otherGoal = state.goals.find((entry) => entry.actorId === otherActor.characterId && entry.kind === 'improve_skill')!;
        const candidate = invalidation === 'goal_list_mismatch'
          ? {
            ...state,
            characters: state.characters.map((character) => character.characterId === actor.characterId
              ? { ...character, goalIds: [character.goalIds[0]!, 'goal_missing'] }
              : character),
          } as M3WorldState
          : invalidation === 'unknown_goal_actor'
          ? {
            ...state,
            goals: state.goals.map((entry) => entry.goalId === goal.goalId
              ? { ...entry, actorId: actorIdSchema.parse('character_missing') }
              : entry),
          } as M3WorldState
          : invalidation === 'foreign_activity_owner'
          ? {
            ...state,
            characters: state.characters.map((character) => character.characterId === actor.characterId || character.characterId === otherActor.characterId
              ? { ...character, activeActivityId: activityId }
              : character),
            activities: [{ ...activity, actorId: otherActor.characterId, goalId: otherGoal.goalId }],
          } as M3WorldState
          : { ...state, activities: [activity] } as M3WorldState;
        expect(m3WorldStateSchema.safeParse(candidate).success).toBe(false);
      },
    ), {
      seed: 20261203,
      numRuns: 12,
      examples: [['goal_list_mismatch'], ['unknown_goal_actor'], ['orphan_activity'], ['foreign_activity_owner']],
    });
  });

  it('allows a teaching teacher and learner to reference their shared activity', () => {
    const state = makeState(6) as M3WorldState;
    const learner = state.characters[0]!;
    const teacher = state.characters[1]!;
    const goal = state.goals.find((entry) => entry.actorId === learner.characterId && entry.kind === 'improve_skill')!;
    const teachingActivity = {
      activityId: 'activity_m3_teaching_reference',
      actorId: learner.characterId,
      goalId: goal.goalId,
      targetId: goal.kind === 'improve_skill' ? goal.targetId : '',
      startMonthIndex: state.clock.monthIndex,
      durationMonths: 12,
      remainingMonths: 12,
      progress: 0,
      status: 'active' as const,
      outcome: null,
      interruptionPolicy: 'none' as const,
      resourceReservations: [] as never[],
      kind: 'teach' as const,
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      startEventId: state.events[0]!.id,
    };
    const candidate = {
      ...state,
      characters: state.characters.map((character) => character.characterId === learner.characterId
        ? { ...character, activeActivityId: teachingActivity.activityId }
        : character.characterId === teacher.characterId
        ? { ...character, locationId: learner.locationId, activeActivityId: teachingActivity.activityId }
        : character),
      activities: [teachingActivity],
    } as M3WorldState;

    expect(m3WorldStateSchema.safeParse(candidate).success).toBe(true);
  });

  it('rejects generated structurally invalid portable M3 states', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-portable-structural-invariants', registry });
    const validArchive = createM3PortableArchive(world, 1_700_000_000_000, world.events, registry);
    expect(parseM3PortableArchive(serializeM3PortableArchive(validArchive), registry).state).toEqual(world);

    fc.assert(fc.property(
      fc.constantFrom('tick_count', 'age_month', 'unknown_location', 'event_id'),
      fc.integer({ min: 0, max: 5 }),
      (invalidation, index) => {
        const candidate = structuredClone(world) as M3WorldState;
        if (invalidation === 'tick_count') candidate.tickCount += 1;
        if (invalidation === 'age_month') candidate.characters[index]!.ageMonths += 1;
        if (invalidation === 'unknown_location') candidate.characters[index]!.locationId = 'shinobi-m3:location-nowhere';
        if (invalidation === 'event_id') candidate.events[index]!.id = 'evt_zzzzzz';

        const forged = { ...validArchive, state: candidate, checksum: hashCanonical(candidate) };
        expect(archiveCode(() => parseM3PortableArchive(JSON.stringify(forged), registry))).toBe('IMPORT_INVALID_STATE');
      },
    ), { seed: 20261203, numRuns: 24, examples: [['tick_count', 0], ['age_month', 0], ['unknown_location', 0], ['event_id', 0]] });
  });

  it('rejects generated settlement identity and placement drift within the pinned map', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-portable-settlement-pins', registry });
    const validArchive = createM3PortableArchive(world, 1_700_000_000_000, world.events, registry);
    const settlements = registry.m3Map().settlements;

    fc.assert(fc.property(
      fc.constantFrom('swap', 'move_to_p8', 'rename', 'duplicate', 'missing'),
      fc.integer({ min: 0, max: 5 }),
      (invalidation, index) => {
        const candidate = structuredClone(world) as M3WorldState;
        if (invalidation === 'swap') {
          const otherIndex = (index + 1) % 6;
          const first = candidate.economy.settlements[index]!;
          const second = candidate.economy.settlements[otherIndex]!;
          candidate.economy.settlements[index] = { ...first, provinceId: second.provinceId };
          candidate.economy.settlements[otherIndex] = { ...second, provinceId: first.provinceId };
        } else if (invalidation === 'move_to_p8') {
          candidate.economy.settlements[index] = { ...candidate.economy.settlements[index]!, provinceId: registry.m3Map().provinceIds[7]! };
        } else if (invalidation === 'rename') {
          const originalId = candidate.economy.settlements[index]!.settlementId;
          const renamedId = 'shinobi-m3:settlement-unpinned';
          const office = candidate.politics.offices[index]!;
          candidate.economy.settlements[index] = { ...candidate.economy.settlements[index]!, settlementId: renamedId };
          candidate.economy.accounts = candidate.economy.accounts.map((account) => account.kind === 'settlement' && account.settlementId === originalId
            ? { ...account, settlementId: renamedId, accountId: deriveStableId('account', `${renamedId}|${account.resourceId}`) }
            : account);
          candidate.politics.offices[index] = { ...office, settlementId: renamedId };
          const { [originalId]: authorityOfficeId, ...otherAuthorities } = candidate.politics.settlementAuthorityById;
          candidate.politics.settlementAuthorityById = { ...otherAuthorities, [renamedId]: authorityOfficeId! };
        } else if (invalidation === 'duplicate') {
          candidate.economy.settlements[index] = {
            ...candidate.economy.settlements[index]!,
            settlementId: candidate.economy.settlements[(index + 1) % 6]!.settlementId,
          };
        } else {
          candidate.economy.settlements.splice(index, 1);
        }

        const forged = { ...validArchive, state: candidate, checksum: hashCanonical(candidate) };
        expect(archiveCode(() => parseM3PortableArchive(JSON.stringify(forged), registry))).toBe('IMPORT_INVALID_STATE');
      },
    ), { seed: 20261204, numRuns: 30, examples: [['swap', 0], ['move_to_p8', 0], ['rename', 0], ['duplicate', 0], ['missing', 0]] });
    expect(settlements.map(({ settlementId, provinceId }) => [settlementId, provinceId])).toEqual(
      world.economy.settlements.map(({ settlementId, provinceId }) => [settlementId, provinceId]),
    );
  });

  it('rejects generated office and clan identity drift in portable M3 worlds', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-portable-politics-pins', registry });
    const validArchive = createM3PortableArchive(world, 1_700_000_000_000, world.events, registry);

    fc.assert(fc.property(
      fc.constantFrom('office_settlement', 'clan_identity'),
      fc.integer({ min: 0, max: 5 }),
      (invalidation, index) => {
        const candidate = structuredClone(world) as M3WorldState;
        if (invalidation === 'office_settlement') {
          const otherIndex = (index + 1) % candidate.politics.offices.length;
          const first = candidate.politics.offices[index]!;
          const second = candidate.politics.offices[otherIndex]!;
          candidate.politics.offices[index] = { ...first, settlementId: second.settlementId };
          candidate.politics.offices[otherIndex] = { ...second, settlementId: first.settlementId };
          candidate.politics.settlementAuthorityById = {
            ...candidate.politics.settlementAuthorityById,
            [first.settlementId]: second.officeId,
            [second.settlementId]: first.officeId,
          };
        } else {
          const clan = candidate.politics.clans[index % candidate.politics.clans.length]!;
          const originalClanId = clan.clanId;
          const replacementClanId = `shinobi-m3:clan-unpinned-${index}`;
          clan.clanId = replacementClanId;
          for (const membership of candidate.politics.clanMemberships) {
            if (membership.clanId === originalClanId) membership.clanId = replacementClanId;
          }
        }

        expect(m3WorldStateSchema.safeParse(candidate).success).toBe(true);
        const forged = { ...validArchive, state: candidate, checksum: hashCanonical(candidate) };
        expect(archiveCode(() => parseM3PortableArchive(JSON.stringify(forged), registry))).toBe('IMPORT_INVALID_STATE');
      },
    ), { seed: 20261203, numRuns: 24, examples: [['office_settlement', 0], ['clan_identity', 0]] });
  });

  it('rejects generated province mappings outside the pinned M3 map', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-province-mapping', registry });
    const provinceIds = registry.m3Map().provinceIds;

    fc.assert(fc.property(
      fc.integer({ min: 0, max: provinceIds.length - 1 }),
      fc.constantFrom('missing_control', 'extra_control', 'settlement_province'),
      (index, invalidation) => {
        const provinceId = provinceIds[index]!;
        const candidate = invalidation === 'settlement_province'
          ? {
            ...world,
            economy: {
              ...world.economy,
              settlements: world.economy.settlements.map((settlement, settlementIndex) => settlementIndex === index % 6
                ? { ...settlement, provinceId: `shinobi-m3:province-missing${index}` } : settlement),
            },
          }
          : {
            ...world,
            politics: {
              ...world.politics,
              provinceControlById: invalidation === 'missing_control'
                ? Object.fromEntries(Object.entries(world.politics.provinceControlById).filter(([id]) => id !== provinceId))
                : { ...world.politics.provinceControlById, [`shinobi-m3:province-extra${index}`]: null },
            },
          };
        expect(archiveCode(() => createM3PortableArchive(
          candidate, 1_700_000_000_000, candidate.events, registry,
        ))).toBe('IMPORT_INVALID_STATE');
      },
    ), { seed: 20261203, numRuns: 24, examples: [[0, 'missing_control'], [7, 'settlement_province']] });
  });

  it('rejects generated cross-slice politics inconsistencies', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const base = createM3World({ seed: 'm3-politics-invariants', registry });
    expect(m3WorldStateSchema.safeParse(base).success).toBe(true);

    fc.assert(fc.property(fc.integer({ min: 0, max: 5 }), (officeIndex) => {
      const office = base.politics.offices[officeIndex]!;
      const otherOffice = base.politics.offices[(officeIndex + 1) % 6]!;
      const holderId = office.holderId!;
      const delegateId = base.characters.find((character) => character.characterId !== holderId)!.characterId;
      const delegation = {
        delegationId: `delegation_property_${officeIndex}`,
        officeId: office.officeId,
        grantorId: holderId,
        delegateId,
        permissions: [`account.spend:${office.settlementId}`],
        expiresMonthIndex: 1,
      };
      const reject = (changes: Partial<M3WorldState>) =>
        expect(m3WorldStateSchema.safeParse({ ...base, ...changes }).success).toBe(false);

      reject({ politics: {
        ...base.politics,
        offices: base.politics.offices.map((candidate, index) => index === officeIndex
          ? { ...candidate, officeId: otherOffice.officeId } : candidate),
      } });
      reject({ politics: {
        ...base.politics,
        offices: base.politics.offices.map((candidate, index) => index === officeIndex
          ? { ...candidate, holderId: actorIdSchema.parse('character_missingholder0') } : candidate),
      } });
      reject({ politics: {
        ...base.politics,
        memberships: base.politics.memberships.map((membership) => membership.officeId === office.officeId
          && membership.characterId === holderId ? { ...membership, status: 'inactive' as const } : membership),
      } });
      reject({ politics: {
        ...base.politics,
        settlementAuthorityById: { ...base.politics.settlementAuthorityById, [office.settlementId]: otherOffice.officeId },
      } });
      reject({ politics: {
        ...base.politics,
        provinceControlById: { ...base.politics.provinceControlById, [Object.keys(base.politics.provinceControlById)[0]!]: 'clan_missing' },
      } });
      reject({ politics: {
        ...base.politics,
        clanMemberships: [
          ...base.politics.clanMemberships.filter((membership) => membership.characterId !== holderId),
          { clanId: base.politics.clans[0]!.clanId, characterId: holderId, status: 'active' as const },
          { clanId: base.politics.clans[1]!.clanId, characterId: holderId, status: 'active' as const },
        ],
      } });
      reject({ politics: {
        ...base.politics,
        delegations: [delegation, { ...delegation }],
      } });
      reject({ politics: {
        ...base.politics,
        delegations: [{ ...delegation, permissions: [`account.spend:${otherOffice.settlementId}`] }],
      } });
      reject({ politics: {
        ...base.politics,
        delegations: [
          delegation,
          {
            ...delegation,
            officeId: otherOffice.officeId,
            grantorId: otherOffice.holderId!,
            delegateId: holderId,
            permissions: [`account.spend:${otherOffice.settlementId}`],
          },
        ],
      } });
    }), { seed: 20261203, numRuns: 6, examples: [[0], [5]] });
  });

  it('rejects generated memories whose M3 event omits the owner participant', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const base = alignM3Content(makeState(6) as M3WorldState, registry);

    expect(archiveCode(() => createM3PortableArchive(
      withMonthlyRelationshipMemory(base, 0, 1), 1_700_000_000_000, [], registry,
    ))).toBe('IMPORT_INVALID_STATE');

    fc.assert(fc.property(
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 1, max: 4 }),
      (ownerIndex, participantOffset) => {
        const participantStartIndex = (ownerIndex + participantOffset) % 6;
        const candidate = withMonthlyRelationshipMemory(base, ownerIndex, participantStartIndex);
        expect(archiveCode(() => createM3PortableArchive(
          candidate, 1_700_000_000_000, candidate.events, registry,
        ))).toBe('IMPORT_INVALID_STATE');
      },
    ), { seed: 20261203, numRuns: 24, examples: [[0, 1]] });

    const valid = withMonthlyRelationshipMemory(base, 0, 0);
    const archive = createM3PortableArchive(valid, 1_700_000_000_000, valid.events, registry);
    expect(parseM3PortableArchive(serializeM3PortableArchive(archive), registry).state.memories).toEqual(valid.memories);
  });

  it('creates the approved default population from versioned content', () => {
    const registry = createM3MapRegistry();
    const world = createM3World({ seed: 'm3-population-approved', registry });

    expect(registry.m3Map().settlements.map(({ initialPopulation }) => initialPopulation))
      .toEqual([1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
    expect(world.economy.settlements.map(({ population }) => population))
      .toEqual([1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
  });

  it('uses explicit versioned population content in state and world identity', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: 1_000_000_000 }), { minLength: 6, maxLength: 6 }),
      (populations) => {
        const registry = createM3MapRegistry(populations);
        const world = createM3World({ seed: 'm3-population-content', registry });
        const changed = [...populations];
        changed[0] = changed[0] === Number.MAX_SAFE_INTEGER ? 0 : changed[0]! + 1;
        const otherWorld = createM3World({ seed: 'm3-population-content', registry: createM3MapRegistry(changed) });

        expect(world.economy.settlements.map(({ population }) => population)).toEqual(populations);
        expect(world.worldId).not.toBe(otherWorld.worldId);
      },
    ), { seed: 20261203, numRuns: 24 });
  });

  it('rejects population content with the wrong count or unsafe values', () => {
    expect(() => createM3MapRegistry([0, 0, 0, 0, 0, 0, 0])).toThrow(/six settlements/i);
    fc.assert(fc.property(fc.integer({ min: 0, max: 12 }).filter((count) => count !== 6), (count) => {
      expect(() => createM3World({
        seed: 'm3-invalid-population-count',
        registry: createM3MapRegistry(Array.from({ length: count }, () => 0)),
      })).toThrow();
    }), { seed: 20261203, numRuns: 32 });
    fc.assert(fc.property(
      fc.constantFrom(-1, 1.5, 1_000_000_001, Number.MAX_SAFE_INTEGER + 1),
      (invalidPopulation) => {
        const registry = createM3MapRegistry([0, 0, 0, 0, 0, invalidPopulation]);
        expect(() => createM3World({ seed: 'm3-invalid-population-value', registry })).toThrow();
      },
    ), { seed: 20261203, numRuns: 24 });

    const baseline = createM3World({ seed: 'm3-invalid-state-population', registry: createM3MapRegistry() });
    fc.assert(fc.property(fc.constantFrom(-1, 1.5, 1_000_000_001), (population) => {
      const candidate = structuredClone(baseline);
      candidate.economy.settlements[0]!.population = population;
      expect(m3WorldStateSchema.safeParse(candidate).success).toBe(false);
    }), { seed: 20261203, numRuns: 24 });
  });

  it('bootstraps the approved six-holder M3 world and charges only initialization events', () => {
    const initialPopulations = [11, 22, 33, 44, 55, 66];
    const registry = createM3MapRegistry(initialPopulations);
    const world = createM3World({ seed: 'm3-bootstrap-contract', registry });
    const map = registry.m3Map();
    const content = registry.m1Content()!;

    expect(m3WorldStateSchema.safeParse(world).success).toBe(true);
    expect(world.characters).toHaveLength(6);
    expect(world.characters.every((character) => character.status === 'living')).toBe(true);
    for (const character of world.characters) {
      const template = content.characterTemplates.find((candidate) => candidate.templateId === character.templateId)!;
      expect(character.locationId).toBe(template.initialLocationIds[0]);
      const characterGoals = world.goals.filter((goal) => goal.actorId === character.characterId);
      expect(characterGoals.map((goal) => goal.templateGoalId)).toEqual(template.goalTemplateIds);
      expect(characterGoals.every((goal) => goal.kind === 'improve_skill')).toBe(true);
    }
    expect(world.politics.offices.map((office) => office.holderId)).toEqual(
      map.offices.map((office) => world.characters.find((character) => character.templateId === office.initialHolderTemplateId)?.characterId),
    );
    expect(world.politics.controlledCharacterId).toBe(world.politics.offices[0]!.holderId);
    expect(world.politics.clanMemberships).toHaveLength(6);
    expect(world.politics.clans).toHaveLength(2);
    expect(world.parentage).toEqual([]);
    expect(world.economy.accounts).toHaveLength(18);
    expect(world.economy.settlements.map(({ population }) => population)).toEqual(initialPopulations);
    expect(world.economy.accounts.filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
      .reduce((total, account) => total + account.balance, 0)).toBe(144);
    expect(world.events).toHaveLength(6);
    expect(world.events.every((event) => event.type === 'character_initialized'
      && 'eventFormatVersion' in event && event.eventFormatVersion === 3)).toBe(true);
    for (const event of world.events) {
      if (event.type !== 'character_initialized' || !('eventFormatVersion' in event) || event.eventFormatVersion !== 3) continue;
      expect(event.payload.officeMembershipOfficeIds).toEqual(
        world.politics.memberships.filter((membership) => membership.characterId === event.payload.characterId
          && membership.status === 'active').map((membership) => membership.officeId),
      );
      expect(event.payload.clanId).toBe(
        world.politics.clanMemberships.find((membership) => membership.characterId === event.payload.characterId)?.clanId ?? null,
      );
    }
    expect(world.currentMonthEventCount).toBe(6);
    expect(world.currentMonthBirthCount).toBe(0);
    expect(world.currentMonthCommandExecutionIds).toEqual([]);
    expect(world.contractFactsStartSequence).toBe(1);
    const archive = createM3PortableArchive(world, 1_700_000_000_000, world.events, registry);
    expect(parseM3PortableArchive(serializeM3PortableArchive(archive), registry).state).toEqual(world);
    expect(createM3World({ seed: 'm3-bootstrap-contract', registry })).toEqual(world);
  });

  it('keeps new-world contract facts anchored at the first initialization event', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-contract-fact-boundary', registry });
    expect(world.events[0]?.sequence).toBe(1);
    expect(world.contractFactsStartSequence).toBe(world.events[0]?.sequence);

    fc.assert(fc.property(fc.integer({ min: 2, max: world.eventSequence }), (contractFactsStartSequence) => {
      const candidate = { ...world, contractFactsStartSequence };
      expect(m3WorldStateSchema.safeParse(candidate).success).toBe(false);
      expect(archiveCode(() => createM3PortableArchive(
        candidate, 1_700_000_000_000, candidate.events, registry,
      ))).toBe('IMPORT_INVALID_STATE');
    }), { seed: 20261203, numRuns: 16, examples: [[2], [6]] });
  });

  it('exports a dedicated version-5 schema without widening the M2 validator', () => {
    const state = makeState(6);
    expect(m3WorldStateSchema.safeParse(state).success).toBe(true);
    expect(worldStateSchema.safeParse(state).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({ ...state, origin: 'migrated:invalid' }).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({ ...state, currentMonthEventCount: 1_001 }).success).toBe(false);

    const m2State = createWorld({ seed: 'm3-schema-version-boundary' });
    expect(worldStateSchema.safeParse(m2State).success).toBe(true);
    const m3Event = m3ArchiveEventSchema.parse({
      eventFormatVersion: 3,
      id: 'evt_000001',
      monthIndex: 0,
      sequence: 1,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'inherited_pipeline',
      commandExecutionId: 'advance-0',
      type: 'month_advanced',
      payload: { year: 1, month: 1, pulse: 0 },
    });
    expect(worldStateSchema.safeParse({ ...m2State, eventSequence: 1, events: [m3Event] }).success).toBe(false);
  });

  it('round-trips M3 worlds with version-2 complete history and checked month counters', () => {
    const registry = createM3MapRegistry();
    const state = alignM3Content(makeState(6) as unknown as M3WorldState, registry);
    const archive = createM3PortableArchive(
      state as unknown as M3WorldState,
      1_700_000_000_000,
      state.events as M3WorldState['events'],
      registry,
    );

    expect(archive.formatVersion).toBe(1);
    expect(archive.objectiveHistory.formatVersion).toBe(2);
    expect(archive.objectiveHistory.contractFactsStartSequence).toBe(state.contractFactsStartSequence);
    const parsed = parseM3PortableArchive(serializeM3PortableArchive(archive), registry);
    expect(parsed.state).toEqual(state);
    expect(parsed.objectiveEvents).toEqual(state.events);

    const incompatible = { ...archive, engineVersion: '0.4.0' };
    expect(archiveCode(() => parseM3PortableArchive(JSON.stringify(incompatible), registry)))
      .toBe('IMPORT_INCOMPATIBLE');
  });

  it('rejects legacy-format events after the M3 fact boundary even after window eviction', () => {
    const registry = createM3MapRegistry();
    const state = alignM3Content(makeState(6) as unknown as M3WorldState, registry);
    fc.assert(fc.property(fc.integer({ min: 1, max: 7 }), (legacySequence) => {
      const fixture = makeEvictedLegacyBoundaryHistory(state, legacySequence);
      expect(archiveCode(() => createM3PortableArchive(
        fixture.state,
        1_700_000_000_000,
        fixture.events,
        registry,
      ))).toBe('IMPORT_INVALID_STATE');
    }), { seed: 20261202, numRuns: 8, examples: [[1], [7]] });
  });

  it('checks event budgets for earlier M3 months after their state-window events are evicted', () => {
    const registry = createM3MapRegistry();
    const state = alignM3Content(makeState(6) as unknown as M3WorldState, registry);
    const fixture = makeEvictedLegacyBoundaryHistory(state, null);
    expect(archiveCode(() => createM3PortableArchive(
      fixture.state,
      1_700_000_000_000,
      fixture.events,
      registry,
    ))).toBe('IMPORT_INVALID_STATE');
  });

  it('rejects a portable history with a missing M3 month between its fact boundary and head', () => {
    const registry = createM3MapRegistry();
    const state = alignM3Content(makeState(6) as unknown as M3WorldState, registry);
    const fixture = makeEvictedLegacyBoundaryHistory(state, null, 315);
    fc.assert(fc.property(fc.integer({ min: 10, max: 140 }), (missingMonth) => {
      const events = fixture.events
        .filter((event) => event.monthIndex !== missingMonth)
        .map((event, index) => m3ArchiveEventSchema.parse({
          ...event,
          id: formatSequenceId('evt', index + 1),
          sequence: index + 1,
        }));
      const head = events.length;
      const candidate = {
        ...fixture.state,
        eventSequence: head,
        events: events.slice(-1_000),
        diagnostics: { ...fixture.state.diagnostics, eventsDropped: head - 1_000 },
      } as M3WorldState;
      expect(m3WorldStateSchema.safeParse(candidate).success).toBe(true);
      expect(archiveCode(() => createM3PortableArchive(candidate, 1_700_000_000_000, events, registry)))
        .toBe('IMPORT_INVALID_STATE');
    }), { seed: 20261202, numRuns: 3, examples: [[70]] });
  });

  it('rejects a self-consistent archive whose manifest is not the supplied M3 content', () => {
    const registry = createM3MapRegistry();
    const state = alignM3Content(makeState(6) as unknown as M3WorldState, registry);
    const archive = createM3PortableArchive(state, 1_700_000_000_000, state.events, registry);
    const contentHash = `sha256:${'c'.repeat(64)}`;
    const forgedWorldId = worldIdSchema.parse(deriveStableId('world', canonicalJson([
      archive.state.engineVersion,
      archive.state.schemaVersion,
      contentHash,
      archive.state.seed,
      archive.state.origin,
    ])));
    const forgedState = {
      ...archive.state,
      content: { ...archive.state.content, hash: contentHash },
      worldId: forgedWorldId,
      controllerId: actorIdSchema.parse(deriveStableId('player', `${archive.state.engineVersion}|${forgedWorldId}|controller|${archive.state.seed}`)),
    };
    const forgedArchive = {
      ...archive,
      contentManifestHash: contentHash,
      checksum: hashCanonical(forgedState),
      state: forgedState,
    };
    expect(archiveCode(() => parseM3PortableArchive(JSON.stringify(forgedArchive), registry)))
      .toBe('IMPORT_INCOMPATIBLE');
  });

  it('enforces 64 living and 256 total records as separate generated bounds', () => {
    fc.assert(fc.property(fc.integer({ min: 65, max: 80 }), (livingCount) => {
      const result = m3WorldStateSchema.safeParse(makeState(livingCount, livingCount));
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues.some((issue) => issue.message.includes('64 living'))).toBe(true);
    }), { seed: 20261202, numRuns: 12 });

    expect(m3WorldStateSchema.safeParse(makeState(256, 64)).success).toBe(true);
    expect(m3WorldStateSchema.safeParse(makeState(257)).success).toBe(false);
  });

  it('keeps the archive floor at or before the contract-fact boundary', () => {
    const state = makeState(6);
    fc.assert(fc.property(fc.integer({ min: 2, max: 4 }), (floor) => {
      const result = m3WorldStateSchema.safeParse({
        ...state,
        archiveFloorSequence: floor,
        legacyEventsUnavailable: floor - 1,
      });
      expect(result.success).toBe(false);
    }), { seed: 20261202, numRuns: 12 });
    expect(m3WorldStateSchema.safeParse({ ...state, events: [] }).success).toBe(false);
    const truncatedPrefix = {
      ...state,
      clock: { monthIndex: 1 },
      tickCount: 1,
      characters: state.characters.map((character) => ({ ...character, ageMonths: 1 - character.birthMonthIndex })),
      archiveFloorSequence: 3,
      legacyEventsUnavailable: 2,
      events: state.events.slice(2).map((event) => ({ ...event, monthIndex: 1 })),
      diagnostics: { ...state.diagnostics, eventsDropped: 2 },
      currentMonthEventCount: 2,
    };
    expect(m3WorldStateSchema.safeParse(truncatedPrefix).success).toBe(true);
  });

  it('rejects legacy events appended after the M3 migration boundary', () => {
    const state = makeState(6);
    fc.assert(fc.property(fc.constantFrom(...state.events.slice(0, 3)), (historicalEvent) => {
      const sequence = state.eventSequence + 1;
      const legacyEvent = { ...historicalEvent, id: formatSequenceId('evt', sequence), sequence };
      const candidate = {
        ...state,
        events: [...state.events, legacyEvent],
        eventSequence: sequence,
        currentMonthEventCount: sequence,
      };
      expect(m3WorldStateSchema.safeParse(candidate).success).toBe(false);
    }), { seed: 20261203, numRuns: 12 });
  });

  it('bounds delivery progress by its objective and month-zero ledger entries by their cap', () => {
    const state = makeState(6);
    const recipientId = state.characters[1]!.characterId;
    const contract = {
      contractId: 'contract_m3_delivery',
      issuerCharacterId: state.characters[0]!.characterId,
      issuerOfficeId: state.politics.offices[0]!.officeId,
      issuerAccountId: state.economy.accounts[0]!.accountId,
      recipientCharacterId: recipientId,
      recipientRewardAccountId: state.economy.accounts[1]!.accountId,
      escrowAccountId: 'account_m3_escrow',
      objective: {
        kind: 'deliver_resource',
        resourceId: 'shinobi-m3:resource-food',
        quantity: 1,
        destinationAccountId: state.economy.accounts[3]!.accountId,
      },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-food',
      rewardQuantity: 1,
      status: 'accepted',
      deliveredQuantity: 2,
    } as const;
    fc.assert(fc.property(fc.integer({ min: 2, max: 30 }), (deliveredQuantity) => {
      expect(m3WorldStateSchema.safeParse({ ...state, contracts: [{ ...contract, deliveredQuantity }] }).success).toBe(false);
    }), { seed: 20261204, numRuns: 12 });

    expect(m3WorldStateSchema.safeParse(ledgerForMonth(state, 0, 256)).success).toBe(true);
    expect(m3WorldStateSchema.safeParse(ledgerForMonth(state, 0, 257)).success).toBe(false);

    const monthOne = {
      ...state,
      clock: { monthIndex: 1 },
      tickCount: 1,
      characters: state.characters.map((character) => ({ ...character, ageMonths: 1 - character.birthMonthIndex })),
      eventSequence: state.eventSequence + 1,
      events: [...state.events, {
        eventFormatVersion: 3,
        id: formatSequenceId('evt', state.eventSequence + 1),
        monthIndex: 1,
        sequence: state.eventSequence + 1,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'inherited_pipeline',
        commandExecutionId: 'advance-month-1',
        type: 'month_advanced',
        payload: { year: 1, month: 2, pulse: 1 },
      }],
      currentMonthEventCount: 1,
      currentMonthCommandExecutionIds: ['advance-month-1'],
    };
    expect(m3WorldStateSchema.safeParse(ledgerForMonth(monthOne as unknown as ReturnType<typeof makeState>, 1, 468)).success).toBe(true);
    expect(m3WorldStateSchema.safeParse(ledgerForMonth(monthOne as unknown as ReturnType<typeof makeState>, 1, 469)).success).toBe(false);
  });

  it('rejects active contracts whose promised reward is not held in their derived escrow', () => {
    const state = makeState(6);
    const issuer = state.economy.accounts[0]!;
    const contractBase = {
      issuerCharacterId: state.characters[0]!.characterId,
      issuerOfficeId: state.politics.offices[0]!.officeId,
      issuerAccountId: issuer.accountId,
      recipientCharacterId: null,
      recipientRewardAccountId: null,
      objective: {
        kind: 'deliver_resource' as const,
        resourceId: issuer.resourceId,
        quantity: 1,
        destinationAccountId: state.economy.accounts[3]!.accountId,
      },
      deadlineMonthIndex: 12,
      rewardResourceId: issuer.resourceId,
      rewardQuantity: 1,
      status: 'open' as const,
      deliveredQuantity: 0,
    };

    const fundedState = (contractId: string, rewardQuantity: number, escrowBalance: number) => {
      const escrowAccountId = deriveStableId('account', `escrow|${contractId}|${issuer.resourceId}`);
      const escrowAccount = { kind: 'escrow' as const, accountId: escrowAccountId, contractId, resourceId: issuer.resourceId, balance: escrowBalance };
      return {
        ...state,
        contracts: [{ ...contractBase, contractId, escrowAccountId, rewardQuantity }],
        economy: {
          ...state.economy,
          accounts: [...state.economy.accounts, escrowAccount],
          ledgerCheckpoint: {
            ...state.economy.ledgerCheckpoint,
            balancesByAccountId: { ...state.economy.ledgerCheckpoint.balancesByAccountId, [escrowAccountId]: escrowBalance },
          },
        },
      };
    };

    const funded = fundedState('contract_m3_funded', 1, 1);
    const fundedContract = funded.contracts[0]!;
    expect(m3WorldStateSchema.safeParse(funded).success).toBe(true);
    const deceasedRecipient = {
      ...state.characters[0]!,
      characterId: actorIdSchema.parse('character_deceasedrecipient'),
      status: 'deceased' as const,
      deathMonthIndex: 0,
      deathCause: 'age' as const,
      goalIds: [],
      activeActivityId: null,
    };
    const stateWithDeceasedRecipient = { ...funded, characters: [...funded.characters, deceasedRecipient] };
    expect(m3WorldStateSchema.safeParse(stateWithDeceasedRecipient).success).toBe(true);
    const issuerOfficeForAccount = state.politics.offices.find((office) => office.settlementId !== issuer.settlementId)!;
    const invalidContractReference = fc.constantFrom(
      'unknown_issuer', 'unknown_office', 'wrong_office', 'unknown_recipient', 'deceased_recipient', 'same_destination',
    );
    fc.assert(fc.property(invalidContractReference, (mutation) => {
      const invalidContract = mutation === 'unknown_issuer'
        ? { ...fundedContract, issuerCharacterId: actorIdSchema.parse('character_missingissuer0') }
        : mutation === 'unknown_office'
          ? { ...fundedContract, issuerOfficeId: 'office_missingissuer0' }
          : mutation === 'wrong_office'
            ? { ...fundedContract, issuerOfficeId: issuerOfficeForAccount.officeId }
            : mutation === 'unknown_recipient'
              ? {
                ...fundedContract,
                recipientCharacterId: actorIdSchema.parse('character_missingrecipient0'),
                recipientRewardAccountId: state.economy.accounts[3]!.accountId,
                status: 'accepted' as const,
              }
            : mutation === 'deceased_recipient'
              ? {
                ...fundedContract,
                recipientCharacterId: deceasedRecipient.characterId,
                recipientRewardAccountId: state.economy.accounts[3]!.accountId,
                status: 'accepted' as const,
              }
              : {
                ...fundedContract,
                objective: { ...fundedContract.objective, destinationAccountId: issuer.accountId },
              };
      const candidate = {
        ...(mutation === 'deceased_recipient' ? stateWithDeceasedRecipient : funded),
        contracts: [invalidContract],
      };
      expect(m3WorldStateSchema.safeParse(candidate).success).toBe(false);
    }), { seed: 20261203, numRuns: 25, examples: [
      ['unknown_issuer'], ['unknown_office'], ['wrong_office'], ['unknown_recipient'], ['deceased_recipient'], ['same_destination'],
    ] });
    expect(m3WorldStateSchema.safeParse({ ...funded, contracts: [fundedContract, fundedContract] }).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({
      ...funded,
      contracts: [{ ...fundedContract, issuerAccountId: state.economy.accounts[2]!.accountId }],
    }).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({
      ...funded,
      contracts: [{
        ...fundedContract,
        recipientCharacterId: state.characters[1]!.characterId,
        recipientRewardAccountId: state.economy.accounts[4]!.accountId,
        status: 'accepted' as const,
      }],
    }).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({
      ...funded,
      contracts: [{
        ...fundedContract,
        objective: { ...fundedContract.objective, destinationAccountId: state.economy.accounts[4]!.accountId },
      }],
    }).success).toBe(false);

    fc.assert(fc.property(fc.stringMatching(/^contract_[a-z0-9]{3,12}$/), (contractId) => {
      const contract = {
        ...contractBase,
        contractId,
        escrowAccountId: deriveStableId('account', `escrow|${contractId}|${issuer.resourceId}`),
      };
      expect(m3WorldStateSchema.safeParse({ ...state, contracts: [contract] }).success).toBe(false);
    }), { seed: 20261211, numRuns: 32, examples: [['contract_m3_active']] });

    fc.assert(fc.property(
      fc.stringMatching(/^contract_[a-z0-9]{3,12}$/),
      fc.integer({ min: 2, max: 30 }),
      (contractId, rewardQuantity) => {
        expect(m3WorldStateSchema.safeParse(fundedState(contractId, rewardQuantity, 1)).success).toBe(false);
      },
    ), { seed: 20261212, numRuns: 32, examples: [['contract_m3_active', 2]] });

    fc.assert(fc.property(fc.stringMatching(/^contract_[a-z0-9]{3,12}$/), (contractId) => {
      const orphanId = deriveStableId('account', `escrow|${contractId}|${issuer.resourceId}`);
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: {
          ...state.economy,
          accounts: [...state.economy.accounts, {
            kind: 'escrow' as const,
            accountId: orphanId,
            contractId,
            resourceId: issuer.resourceId,
            balance: 1,
          }],
          ledgerCheckpoint: {
            ...state.economy.ledgerCheckpoint,
            balancesByAccountId: { ...state.economy.ledgerCheckpoint.balancesByAccountId, [orphanId]: 1 },
          },
        },
      }).success).toBe(false);
    }), { seed: 20261214, numRuns: 32, examples: [['contract_m3_orphan']] });
  });

  it('derives unique settlement account IDs from the settlement and resource', () => {
    const state = makeState(6);
    fc.assert(fc.property(fc.integer({ min: 0, max: state.economy.accounts.length - 1 }), fc.string({ maxLength: 12 }), (index, salt) => {
      const account = state.economy.accounts[index]!;
      const forgedId = deriveStableId('account', `forged|${account.accountId}|${salt}`);
      const balances = { ...state.economy.ledgerCheckpoint.balancesByAccountId };
      delete balances[account.accountId];
      balances[forgedId] = account.balance;
      const forged = {
        ...state,
        economy: {
          ...state.economy,
          accounts: state.economy.accounts.map((candidate, candidateIndex) => candidateIndex === index
            ? { ...candidate, accountId: forgedId }
            : candidate),
          ledgerCheckpoint: { ...state.economy.ledgerCheckpoint, balancesByAccountId: balances },
        },
      };
      expect(m3WorldStateSchema.safeParse(forged).success).toBe(false);
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: { ...state.economy, accounts: [...state.economy.accounts, { ...account }] },
      }).success).toBe(false);
    }), { seed: 20261213, numRuns: 32 });
  });

  it('rejects contract targets outside the pinned province content', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-invalid-contract-province', registry });
    const issuer = world.economy.accounts.find((account) => account.kind === 'settlement')!;
    const office = world.politics.offices.find((candidate) => candidate.settlementId === issuer.settlementId)!;
    fc.assert(fc.property(fc.stringMatching(/^shinobi-m3:province-missing[a-z0-9]{1,4}$/), (targetProvinceId) => {
      const contractId = 'contract_m3_badprovince';
      const escrowAccountId = deriveStableId('account', `escrow|${contractId}|${issuer.resourceId}`);
      const contract = {
        contractId,
        issuerCharacterId: office.holderId!,
        issuerOfficeId: office.officeId,
        issuerAccountId: issuer.accountId,
        recipientCharacterId: null,
        recipientRewardAccountId: null,
        escrowAccountId,
        objective: { kind: 'reach_province' as const, targetProvinceId },
        deadlineMonthIndex: 12,
        rewardResourceId: issuer.resourceId,
        rewardQuantity: 1,
        status: 'open' as const,
        deliveredQuantity: 0,
      };
      const candidate = {
        ...world,
        contracts: [contract],
        economy: {
          ...world.economy,
          accounts: [...world.economy.accounts, {
            kind: 'escrow' as const,
            accountId: escrowAccountId,
            contractId,
            resourceId: issuer.resourceId,
            balance: 1,
          }],
          ledgerCheckpoint: {
            ...world.economy.ledgerCheckpoint,
            balancesByAccountId: { ...world.economy.ledgerCheckpoint.balancesByAccountId, [escrowAccountId]: 1 },
          },
        },
      };
      expect(m3WorldStateSchema.safeParse(candidate).success).toBe(true);
      expect(() => createM3PortableArchive(candidate, 1_700_000_000_000, candidate.events, registry))
        .toThrow(/contract targets must match pinned map content/i);
    }), { seed: 20261203, numRuns: 24, examples: [['shinobi-m3:province-missing0']] });
  });

  it('rejects archived contract targets outside the pinned province content', () => {
    const registry = createM3MapRegistry([0, 0, 0, 0, 0, 0]);
    const world = createM3World({ seed: 'm3-invalid-archived-contract-target', registry });
    const issuer = world.economy.accounts.find((account) => account.kind === 'settlement')!;
    const office = world.politics.offices.find((candidate) => candidate.settlementId === issuer.settlementId)!;

    fc.assert(fc.property(fc.stringMatching(/^shinobi-m3:province-archived-missing[a-z0-9]{1,3}$/), (targetProvinceId) => {
      const created = m3ArchiveEventSchema.parse({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', 7),
        monthIndex: 0,
        sequence: 7,
        participants: [{ kind: 'contract', id: 'contract_m3_archived_target' }],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'public_command',
        commandExecutionId: 'exec-invalid-contract-target',
        type: 'contract_created',
        payload: {
          contractId: 'contract_m3_archived_target',
          issuerCharacterId: office.holderId!,
          issuerOfficeId: office.officeId,
          issuerAccountId: issuer.accountId,
          escrowAccountId: deriveStableId('account', `escrow|contract_m3_archived_target|${issuer.resourceId}`),
          objective: { kind: 'reach_province', targetProvinceId },
          deadlineMonthIndex: 12,
          rewardResourceId: issuer.resourceId,
          rewardQuantity: 1,
        },
      });
      const events = [...world.events, created];
      const candidate = {
        ...world,
        events,
        eventSequence: 7,
        currentMonthEventCount: 7,
        currentMonthCommandExecutionIds: [commandIdSchema.parse('exec-invalid-contract-target')],
      };

      expect(() => createM3PortableArchive(candidate, 1_700_000_000_000, events, registry))
        .toThrow(/archived contract target must match pinned map content/i);
    }), { seed: 20261203, numRuns: 16, examples: [['shinobi-m3:province-archived-missing0']] });
  });

  it('allows a fully refunded escrow to leave active state only at zero balance', () => {
    const state = makeState(6);
    const issuer = state.economy.accounts[2]!;
    const contractId = 'contract_m3_terminal';
    const escrowAccountId = deriveStableId('account', `escrow|${contractId}|${issuer.resourceId}`);
    const ledger = [
      { entryId: formatSequenceId('ledger', 1), monthIndex: 0, accountId: issuer.accountId, resourceId: issuer.resourceId, delta: -1, reason: 'escrow_deposit', counterpartyAccountId: escrowAccountId, contractId, commandExecutionId: null },
      { entryId: formatSequenceId('ledger', 2), monthIndex: 0, accountId: escrowAccountId, resourceId: issuer.resourceId, delta: 1, reason: 'escrow_deposit', counterpartyAccountId: issuer.accountId, contractId, commandExecutionId: null },
      { entryId: formatSequenceId('ledger', 3), monthIndex: 0, accountId: escrowAccountId, resourceId: issuer.resourceId, delta: -1, reason: 'escrow_refund', counterpartyAccountId: issuer.accountId, contractId, commandExecutionId: null },
      { entryId: formatSequenceId('ledger', 4), monthIndex: 0, accountId: issuer.accountId, resourceId: issuer.resourceId, delta: 1, reason: 'escrow_refund', counterpartyAccountId: escrowAccountId, contractId, commandExecutionId: null },
    ];
    const refunded = {
      ...state,
      economy: { ...state.economy, ledger, ledgerSequence: 4 },
    };
    expect(m3WorldStateSchema.safeParse(refunded).success).toBe(true);
    fc.assert(fc.property(fc.stringMatching(/^contract_[a-z0-9]{3,12}$/), (wrongContractId) => {
      const ledger = refunded.economy.ledger.map((entry, index) => index === 1 || index === 2
        ? { ...entry, contractId: wrongContractId }
        : entry);
      expect(m3WorldStateSchema.safeParse({ ...refunded, economy: { ...refunded.economy, ledger } }).success).toBe(false);
    }), { seed: 20261205, numRuns: 12 });
    const wrongAccountIdLedger = refunded.economy.ledger.map((entry, index) => index === 1 || index === 2
      ? { ...entry, accountId: 'account_fake_terminal' }
      : entry);
    expect(m3WorldStateSchema.safeParse({ ...refunded, economy: { ...refunded.economy, ledger: wrongAccountIdLedger } }).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({
      ...refunded,
      economy: {
        ...refunded.economy,
        ledgerCheckpoint: {
          ...refunded.economy.ledgerCheckpoint,
          balancesByAccountId: { ...refunded.economy.ledgerCheckpoint.balancesByAccountId, [escrowAccountId]: 1 },
        },
      },
    }).success).toBe(false);
    fc.assert(fc.property(fc.stringMatching(/^contract_[a-z0-9]{3,12}$/), (wrongContractId) => {
      const ledger = refunded.economy.ledger.map((entry, index) => index === 0
        ? { ...entry, contractId: wrongContractId }
        : entry);
      expect(m3WorldStateSchema.safeParse({ ...refunded, economy: { ...refunded.economy, ledger } }).success).toBe(false);
    }), { seed: 20261207, numRuns: 12 });
  });

  it('requires transfer counterparts to be opposite account entries and escrow records to be contract-bound', () => {
    const state = makeState(6);
    const accountA = state.economy.accounts[0]!;
    const accountB = state.economy.accounts[3]!;
    fc.assert(fc.property(fc.integer({ min: 1, max: 20 }), (amount) => {
      const entries = (reason: 'public_transfer' | 'escrow_deposit', contractId: string | null, sameAccount: boolean) => [
        { entryId: formatSequenceId('ledger', 1), monthIndex: 0, accountId: accountA.accountId, resourceId: accountA.resourceId,
          delta: -amount, reason, counterpartyAccountId: accountB.accountId, contractId, commandExecutionId: null },
        { entryId: formatSequenceId('ledger', 2), monthIndex: 0, accountId: sameAccount ? accountA.accountId : accountB.accountId,
          resourceId: accountA.resourceId, delta: amount, reason,
          counterpartyAccountId: sameAccount ? accountB.accountId : accountA.accountId, contractId, commandExecutionId: null },
      ];
      const transferredAccounts = state.economy.accounts.map((account) => account.accountId === accountA.accountId
        ? { ...account, balance: account.balance - amount }
        : account.accountId === accountB.accountId
          ? { ...account, balance: account.balance + amount }
          : account);
      const validTransfer = entries('public_transfer', null, false);
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: { ...state.economy, accounts: transferredAccounts, ledger: validTransfer, ledgerSequence: 2 },
      }).success).toBe(true);
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: { ...state.economy, ledger: entries('public_transfer', null, true), ledgerSequence: 2 },
      }).success).toBe(false);
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: {
          ...state.economy,
          accounts: transferredAccounts,
          ledger: entries('escrow_deposit', 'contract_m3_missing', false),
          ledgerSequence: 2,
        },
      }).success).toBe(false);
    }), { seed: 20261209, numRuns: 32, examples: [[1]] });
  });

  it('rejects escrow deposits funded by another contract escrow', () => {
    const state = makeState(6);
    const resourceId = 'shinobi-m3:resource-food';
    const [issuer, destination] = state.economy.accounts.filter((account) => account.kind === 'settlement'
      && account.resourceId === resourceId);
    const sourceContractId = 'contract_m3source';
    const targetContractId = 'contract_m3target';
    const sourceEscrowId = deriveStableId('account', `escrow|${sourceContractId}|${resourceId}`);
    const targetEscrowId = deriveStableId('account', `escrow|${targetContractId}|${resourceId}`);
    const contract = (contractId: string, escrowAccountId: string, issuerAccountId: string, rewardQuantity: number) => ({
      contractId,
      issuerCharacterId: state.characters[0]!.characterId,
      issuerOfficeId: state.politics.offices[0]!.officeId,
      issuerAccountId,
      recipientCharacterId: null,
      recipientRewardAccountId: null,
      escrowAccountId,
      objective: { kind: 'deliver_resource' as const, resourceId, quantity: 10, destinationAccountId: destination!.accountId },
      deadlineMonthIndex: 2,
      rewardResourceId: resourceId,
      rewardQuantity,
      status: 'open' as const,
      deliveredQuantity: 0,
    });

    fc.assert(fc.property(fc.integer({ min: 1, max: 20 }), (amount) => {
      const sourceEscrow = { kind: 'escrow' as const, accountId: sourceEscrowId, contractId: sourceContractId, resourceId, balance: 10 };
      const targetEscrow = { kind: 'escrow' as const, accountId: targetEscrowId, contractId: targetContractId, resourceId, balance: amount + 1 };
      const contracts = [
        contract(sourceContractId, sourceEscrowId, issuer!.accountId, 10),
        contract(targetContractId, targetEscrowId, issuer!.accountId, amount + 1),
      ];
      const accounts = [...state.economy.accounts, sourceEscrow, targetEscrow];
      const ledgerCheckpoint = {
        ...state.economy.ledgerCheckpoint,
        balancesByAccountId: {
          ...state.economy.ledgerCheckpoint.balancesByAccountId,
          [sourceEscrowId]: sourceEscrow.balance,
          [targetEscrowId]: 1,
        },
      };
      const validDeposit = [
        { entryId: formatSequenceId('ledger', 1), monthIndex: 0, accountId: issuer!.accountId, resourceId, delta: -amount,
          reason: 'escrow_deposit' as const, counterpartyAccountId: targetEscrowId, contractId: targetContractId, commandExecutionId: null },
        { entryId: formatSequenceId('ledger', 2), monthIndex: 0, accountId: targetEscrowId, resourceId, delta: amount,
          reason: 'escrow_deposit' as const, counterpartyAccountId: issuer!.accountId, contractId: targetContractId, commandExecutionId: null },
      ];
      const ledger = [
        { entryId: formatSequenceId('ledger', 1), monthIndex: 0, accountId: sourceEscrowId, resourceId, delta: -amount,
          reason: 'escrow_deposit' as const, counterpartyAccountId: targetEscrowId, contractId: targetContractId, commandExecutionId: null },
        { entryId: formatSequenceId('ledger', 2), monthIndex: 0, accountId: targetEscrowId, resourceId, delta: amount,
          reason: 'escrow_deposit' as const, counterpartyAccountId: sourceEscrowId, contractId: targetContractId, commandExecutionId: null },
      ];
      const validDepositState = m3WorldStateSchema.safeParse({
        ...state,
        contracts,
        economy: {
          ...state.economy,
          accounts: accounts.map((account) => account.accountId === issuer!.accountId
            ? { ...account, balance: account.balance - amount }
            : account),
          ledgerCheckpoint,
          ledger: validDeposit,
          ledgerSequence: 2,
        },
      });
      expect(validDepositState.success, validDepositState.success ? undefined : JSON.stringify(validDepositState.error.issues)).toBe(true);
      expect(m3WorldStateSchema.safeParse({
        ...state,
        contracts,
        economy: {
          ...state.economy,
          accounts: accounts.map((account) => account.accountId === issuer!.accountId
            ? { ...account, balance: account.balance - amount }
            : account.accountId === sourceEscrowId
              ? { ...account, balance: amount + 10 }
              : account),
          ledgerCheckpoint: {
            ...ledgerCheckpoint,
            balancesByAccountId: { ...ledgerCheckpoint.balancesByAccountId, [sourceEscrowId]: amount + 10 },
          },
          ledger,
          ledgerSequence: 2,
        },
      }).success).toBe(false);
    }), { seed: 20261210, numRuns: 32, examples: [[1]] });
  });

  it('preserves the 144-unit currency invariant across account checkpoints', () => {
    const state = makeState(6);
    fc.assert(fc.property(fc.integer({ min: 1, max: 100 }), (extra) => {
      const accountIndex = state.economy.accounts.findIndex((account) => account.kind === 'settlement'
        && account.resourceId === 'shinobi-m3:resource-currency');
      const account = state.economy.accounts[accountIndex]!;
      const accounts = [...state.economy.accounts];
      accounts[accountIndex] = { ...account, balance: account.balance + extra };
      const balancesByAccountId = {
        ...state.economy.ledgerCheckpoint.balancesByAccountId,
        [account.accountId]: account.balance + extra,
      };
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: {
          ...state.economy,
          accounts,
          ledgerCheckpoint: { ...state.economy.ledgerCheckpoint, balancesByAccountId },
        },
      }).success).toBe(false);
    }), { seed: 20261206, numRuns: 12 });
  });

  it('reconciles complete current-month counters exactly to the retained events', () => {
    const state = makeState(6);
    fc.assert(fc.property(fc.integer({ min: 0, max: 8 }).filter((count) => count !== state.events.length), (count) => {
      expect(m3WorldStateSchema.safeParse({ ...state, currentMonthEventCount: count }).success).toBe(false);
    }), { seed: 20261208, numRuns: 12 });
    fc.assert(fc.property(fc.integer({ min: 1, max: 16 }), (birthCount) => {
      expect(m3WorldStateSchema.safeParse({ ...state, currentMonthBirthCount: birthCount }).success).toBe(false);
    }), { seed: 20261209, numRuns: 12 });
    fc.assert(fc.property(fc.stringMatching(/^exec-[a-z0-9]{3,8}$/), (executionId) => {
      expect(m3WorldStateSchema.safeParse({ ...state, currentMonthCommandExecutionIds: [executionId] }).success).toBe(false);
    }), { seed: 20261210, numRuns: 12 });
  });

  it('rejects generated worlds missing any settlement-resource account', () => {
    const state = makeState(6);
    const settlementAccounts = state.economy.accounts.filter((account) => account.kind === 'settlement');
    expect(settlementAccounts).toHaveLength(18);
    expect(m3WorldStateSchema.safeParse(state).success).toBe(true);

    fc.assert(fc.property(fc.integer({ min: 0, max: settlementAccounts.length - 1 }), (index) => {
      const missingAccount = settlementAccounts[index]!;
      const accounts = state.economy.accounts.filter((account) => account.accountId !== missingAccount.accountId);
      const balancesByAccountId = Object.fromEntries(Object.entries(state.economy.ledgerCheckpoint.balancesByAccountId)
        .filter(([accountId]) => accountId !== missingAccount.accountId));
      expect(m3WorldStateSchema.safeParse({
        ...state,
        economy: {
          ...state.economy,
          accounts,
          ledgerCheckpoint: { ...state.economy.ledgerCheckpoint, balancesByAccountId },
        },
      }).success).toBe(false);
    }), { seed: 20261203, numRuns: 32, examples: [[0], [17]] });
  });

  it('requires month-aligned ledger checkpoints', () => {
    const state = makeState(6);
    const advanceEvent = (sequence: number, monthIndex: number) => ({
      eventFormatVersion: 3,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'inherited_pipeline',
      commandExecutionId: `advance-month-${monthIndex}`,
      type: 'month_advanced',
      payload: { year: 1, month: monthIndex + 1, pulse: 0 },
    });
    const monthTwo = {
      ...state,
      clock: { monthIndex: 2 },
      tickCount: 2,
      characters: state.characters.map((character) => ({ ...character, ageMonths: 2 - character.birthMonthIndex })),
      eventSequence: 6,
      events: [...state.events, advanceEvent(5, 1), advanceEvent(6, 2)],
      currentMonthEventCount: 1,
      currentMonthCommandExecutionIds: ['advance-month-2'],
    };
    expect(m3WorldStateSchema.safeParse(monthTwo).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({
      ...monthTwo,
      economy: {
        ...monthTwo.economy,
        ledgerCheckpoint: { ...monthTwo.economy.ledgerCheckpoint, throughMonthIndex: 1 },
      },
    }).success).toBe(false);
    expect(m3WorldStateSchema.safeParse({
      ...monthTwo,
      economy: {
        ...monthTwo.economy,
        ledgerCheckpoint: { ...monthTwo.economy.ledgerCheckpoint, throughMonthIndex: 0 },
      },
    }).success).toBe(true);
    expect(m3WorldStateSchema.safeParse({ ...state, currentMonthEventCount: 0 }).success).toBe(false);
  });
});
