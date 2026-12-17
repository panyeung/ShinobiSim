import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import {
  M5_ALL_CHARACTER_TEMPLATE_IDS,
  M5_BLOODLINE_COUNT,
  M5_BLOODLINE_IDS,
  M5_CLAN_COUNT,
  M5_CLAN_IDS,
  M5_M3_CLAN_IDS,
  M5_NEW_CLAN_IDS,
  M5_CONTENT_PACK_VERSION,
  M5_CONTENT_VERSION,
  M5_CONTROLLED_CHARACTER_TEMPLATE_ID,
  M5_DEFAULT_LIFESPAN_SCALE_BP,
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_DURABLE_FORMAT_VERSION,
  M5_ENGINE_VERSION,
  M5_EVENT_FORMAT_VERSION,
  M5_FROZEN_M3_HOLDER_TEMPLATE_IDS,
  M5_INDEXEDDB_DATABASE_NAME,
  M5_INDEXEDDB_DATABASE_VERSION,
  M5_INDEXEDDB_OBJECT_STORE,
  M5_INITIAL_LIVING_NAMED_CHARACTER_COUNT,
  M5_MAX_ACTIVITIES,
  M5_MAX_ACTIVE_CONTRACTS,
  M5_MAX_BIRTHS_PER_MONTH,
  M5_MAX_CHARACTER_RECORDS,
  M5_MAX_CLAN_MEMBERSHIPS,
  M5_MAX_CLANS,
  M5_MAX_COMMAND_EXECUTION_IDS,
  M5_MAX_COMPLETED_TEACHINGS,
  M5_MAX_DELEGATIONS,
  M5_MAX_GOALS,
  M5_MAX_LIVING_CHARACTERS,
  M5_MAX_MEMORIES,
  M5_MAX_MEMORIES_PER_CHARACTER,
  M5_MAX_MENTOR_LINKS,
  M5_MAX_OFFICE_MEMBERSHIPS,
  M5_MAX_PARENTAGE,
  M5_MAX_RELATIONSHIPS,
  M5_MEMBERS_PER_CLAN,
  M5_NEW_CHARACTER_TEMPLATE_IDS,
  M5_OFFICE_COUNT,
  M5_PRODUCTION_CONTENT_COUNTS,
  M5_PROFESSION_COUNT,
  M5_PROFESSION_IDS,
  M5_PROVINCE_COUNT,
  M5_SCHEMA_VERSION,
  M5_SETTLEMENT_COUNT,
  M5_TECHNIQUE_COUNT,
  M5_TECHNIQUE_IDS,
  createM5WorldStateSchema,
  m5ArchiveEventSchema,
  m5ClanSchema,
  m5SandboxSettingsSchema,
  m5WorldStateObjectSchema,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import {
  M5_COMMAND_EVENT_CAPS,
  M5_COMMAND_KINDS,
  M5_ONLY_REJECTION_CODES,
  M5_REJECTION_CODES,
  m5CommandFingerprint,
  m5CommandResultSchema,
  m5CommandSchema,
  type M5PublicCommand,
} from '../../src/simulation/core/m5Commands';
import {
  createM4WorldStateSchema,
  type M4WorldState,
} from '../../src/simulation/core/m4State';
import { createM4World } from '../../src/persistence/m4Migration';
import {
  m3WorldStateSchema,
  worldStateSchema,
} from '../../src/simulation/core/types';

const OFFICE_PROVINCES: Record<string, string> = {
  'shinobi-m3:office-authority-s1': 'shinobi-m1:location-hidden-leaf',
  'shinobi-m3:office-authority-s2': 'shinobi-m1:location-river-crossing',
  'shinobi-m3:office-authority-s3': 'shinobi-m1:location-training-ground',
  'shinobi-m3:office-authority-s4': 'shinobi-m3:province-p4',
  'shinobi-m3:office-authority-s5': 'shinobi-m3:province-p5',
  'shinobi-m3:office-authority-s6': 'shinobi-m3:province-p6',
};

const schema = createM5WorldStateSchema(OFFICE_PROVINCES);

function upgradeM4ToM5(m4: M4WorldState, origin: 'new' | `migrated:${string}` = 'new'): M5WorldState {
  const markerSequence = m4.eventSequence + 1;
  const contentHash = m4.content.hash;
  const migrationId = origin === 'new' ? 'b'.repeat(64) : origin.slice('migrated:'.length);
  const worldId = deriveStableId('world', canonicalJson([
    M5_ENGINE_VERSION, M5_SCHEMA_VERSION, contentHash, m4.seed, origin,
  ]));
  const controllerId = deriveStableId('player', `${M5_ENGINE_VERSION}|${worldId}|controller|${m4.seed}`);
  const marker = m5ArchiveEventSchema.parse({
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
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
      sourceHistoryDigest: 'a'.repeat(64),
      targetEngineVersion: M5_ENGINE_VERSION,
      targetSchemaVersion: M5_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M5_CONTENT_PACK_VERSION,
      targetContentHash: contentHash,
      migrationId,
    },
  });
  const characters = m4.characters.map((character) => ({
    ...character,
    bloodlineId: null,
    professionId: null,
  }));
  const livingByCharacter = new Map(characters
    .filter((character) => character.status === 'living')
    .map((character) => [character.characterId as string, character]));
  const activeClanByCharacter = new Map<string, string[]>();
  for (const membership of m4.politics.clanMemberships) {
    if (membership.status !== 'active' || !livingByCharacter.has(membership.characterId)) continue;
    const list = activeClanByCharacter.get(membership.clanId) ?? [];
    list.push(membership.characterId);
    activeClanByCharacter.set(membership.clanId, list);
  }
  const migratedClans = m4.politics.clans.map((clan) => {
    const members = [...(activeClanByCharacter.get(clan.clanId) ?? [])].sort(compareStableIds);
    return { clanId: clan.clanId, leaderCharacterId: members[0] ?? null };
  });
  const clans = origin === 'new'
    ? [
      ...migratedClans,
      { clanId: M5_NEW_CLAN_IDS[0], leaderCharacterId: null },
      { clanId: M5_NEW_CLAN_IDS[1], leaderCharacterId: null },
    ]
    : migratedClans;
  const fullEvents = [...m4.events, marker] as unknown as M5WorldState['events'];
  const currentMonth = fullEvents.filter((event) => event.monthIndex === m4.clock.monthIndex);
  const executionIds = [...new Set(currentMonth.flatMap((event) => {
    const candidate = event as { readonly eventFormatVersion?: number; readonly commandExecutionId?: string | null };
    return (candidate.eventFormatVersion === 3 || candidate.eventFormatVersion === 4 || candidate.eventFormatVersion === 5)
      && typeof candidate.commandExecutionId === 'string' ? [candidate.commandExecutionId] : [];
  }))].sort(compareStableIds);
  return {
    ...structuredClone(m4),
    schemaVersion: M5_SCHEMA_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    worldId,
    controllerId,
    origin,
    content: m4.content,
    characters,
    politics: { ...m4.politics, clans },
    sandbox: { ...M5_DEFAULT_SANDBOX_SETTINGS },
    events: fullEvents,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    currentMonthEventCount: currentMonth.length,
    currentMonthBirthCount: currentMonth.filter((event) => event.type === 'character_born').length,
    currentMonthCommandExecutionIds: executionIds,
    diagnostics: { ...m4.diagnostics, eventsDropped: markerSequence - fullEvents.length },
  } as unknown as M5WorldState;
}

const baseState = upgradeM4ToM5(createM4World({ seed: 'm5-contract-fixture' }));

function actorIdFor(serial: number): string {
  return `character_${serial.toString(36).padStart(4, '0')}`;
}

function withExtraCharacters(
  state: M5WorldState,
  livingExtra: number,
  deceasedExtra = 0,
): M5WorldState {
  type CharacterRecord = M5WorldState['characters'][number];
  type GoalRecord = M5WorldState['goals'][number];
  type HealthRecord = M5WorldState['healthByCharacterId'][string];
  const template = state.characters.find((character) => character.status === 'living')!;
  const templateGoals = state.goals.filter((goal) => goal.actorId === template.characterId);
  const characters: CharacterRecord[] = [...state.characters];
  const goals: GoalRecord[] = [...state.goals];
  const healthByCharacterId: Record<string, HealthRecord> = { ...state.healthByCharacterId };
  let serial = 1000;
  for (let index = 0; index < livingExtra; index += 1) {
    const characterId = actorIdFor(serial++);
    const copiedGoals = templateGoals.map((goal, goalIndex) => ({
      ...goal,
      goalId: `goal_${characterId}_${goalIndex}`,
      actorId: characterId,
    }) as unknown as GoalRecord);
    goals.push(...copiedGoals);
    characters.push({
      ...template,
      characterId,
      goalIds: copiedGoals.map((goal) => goal.goalId),
      activeActivityId: null,
      recentDecisionIds: [],
      lastDecision: null,
      status: 'living',
      deathMonthIndex: null,
      deathCause: null,
    } as unknown as CharacterRecord);
    healthByCharacterId[characterId] = {
      characterId,
      vitality: 1_000,
      energy: 1_000,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    } as unknown as HealthRecord;
  }
  for (let index = 0; index < deceasedExtra; index += 1) {
    const characterId = actorIdFor(serial++);
    characters.push({
      ...template,
      characterId,
      goalIds: [],
      activeActivityId: null,
      recentDecisionIds: [],
      lastDecision: null,
      status: 'deceased',
      deathMonthIndex: state.clock.monthIndex,
      deathCause: 'age',
    } as unknown as CharacterRecord);
    healthByCharacterId[characterId] = {
      characterId,
      vitality: 0,
      energy: 0,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    } as unknown as HealthRecord;
  }
  return {
    ...state,
    characters,
    goals,
    healthByCharacterId,
  } as M5WorldState;
}

function command(kind: string, payload: Record<string, unknown>, actorId = 'character_aaa'): Record<string, unknown> {
  return {
    commandId: `cmd_${kind}`,
    actorId,
    expectedRevision: 0,
    kind,
    payload,
  };
}

const validCommands: M5PublicCommand[] = [
  command('advance', { months: 1, interruptionPolicy: 'none' }),
  command('create_birth', {
    templateId: 'shinobi-m5:character-01',
    locationId: 'shinobi-m3:province-p4',
    biologicalParentIds: [],
    socialParentIds: [],
  }),
  command('start_teaching', { teacherId: 'character_aaa', learnerId: 'character_bbb', skillId: 'taijutsu' }),
  command('set_focus', { characterId: null }),
  command('start_travel', { actingCharacterId: 'character_aaa', contractId: 'contract_a' }),
  command('create_contract', {
    actingCharacterId: 'character_aaa',
    issuerAccountId: 'account_a',
    objective: { kind: 'reach_province', targetProvinceId: 'province_a' },
    deadlineMonthIndex: 1,
    rewardResourceId: 'shinobi-m3:resource-food',
    rewardQuantity: 1,
  }),
  command('accept_contract', { actingCharacterId: 'character_aaa', contractId: 'contract_a' }),
  command('transfer_resources', {
    actingCharacterId: 'character_aaa',
    sourceAccountId: 'account_a',
    destinationAccountId: 'account_b',
    resourceId: 'shinobi-m3:resource-food',
    quantity: 1,
  }),
  command('cancel_contract', { actingCharacterId: 'character_aaa', contractId: 'contract_a' }),
  command('set_delegation', {
    actingCharacterId: 'character_aaa',
    officeId: 'office_a',
    delegateId: 'character_bbb',
    permissions: ['account.spend:shinobi-m3:settlement-s1'],
    expiresMonthIndex: null,
  }),
  command('revoke_delegation', { actingCharacterId: 'character_aaa', delegationId: 'delegation_a' }),
  command('start_combat', {
    arenaId: 'shinobi-m4:arena-p4',
    mode: 'sparring',
    objective: { kind: 'defeat' },
    allyIds: ['character_aaa'],
    opponentIds: ['character_bbb'],
    ordersByCharacterId: {},
    interruptionPolicy: 'none',
  }, 'character_aaa'),
  { ...command('attempt_escape', { captiveCharacterId: 'character_aaa' }), actorId: 'character_aaa' },
  command('release_captive', { captiveCharacterId: 'character_aaa' }, 'character_bbb'),
  command('start_training', { actingCharacterId: 'character_aaa', skillId: 'taijutsu' }),
  command('start_free_travel', { actingCharacterId: 'character_aaa', destinationProvinceId: 'shinobi-m3:province-p4' }),
  command('avoid_conflict', { actingCharacterId: 'character_aaa', opponentCharacterId: 'character_bbb' }),
  command('set_sandbox_settings', { actingCharacterId: 'character_aaa', lifespanScaleBp: 2_500 }),
] as unknown as M5PublicCommand[];

function validV5CharacterDiedEvent(commandExecutionId = 'cmd_test'): Record<string, unknown> {
  return {
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: 'evt_000002',
    monthIndex: 0,
    sequence: 2,
    participants: [{ kind: 'character', id: 'character_aaa' }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId,
    type: 'character_died',
    payload: {
      characterId: 'character_aaa',
      deathMonthIndex: 0,
      cause: 'age',
      cancelledGoalIds: [],
      endedActivityIds: [],
      wasFocused: false,
    },
  };
}

describe('M5 frozen versions and capacity constants', () => {
  it('freezes every version, store and content constant', () => {
    expect(M5_ENGINE_VERSION).toBe('0.7.0');
    expect(M5_SCHEMA_VERSION).toBe(7);
    expect(M5_EVENT_FORMAT_VERSION).toBe(5);
    expect(M5_DURABLE_FORMAT_VERSION).toBe(4);
    expect(M5_CONTENT_VERSION).toBe('1.0.0');
    expect(M5_CONTENT_PACK_VERSION).toBe('shinobi-m5@1.0.0');
    expect(M5_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m5');
    expect(M5_INDEXEDDB_DATABASE_VERSION).toBe(1);
    expect(M5_INDEXEDDB_OBJECT_STORE).toBe('m5Worlds');
    expect(M5_DEFAULT_LIFESPAN_SCALE_BP).toBe(10_000);
  });

  it('recomputes every D32 derived bound with explicit arithmetic', () => {
    expect(M5_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M5_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M5_MAX_PARENTAGE).toBe(512);
    expect(M5_MAX_CLAN_MEMBERSHIPS).toBe(512);
    expect(M5_MAX_OFFICE_MEMBERSHIPS).toBe(512 * 6);
    expect(M5_MAX_OFFICE_MEMBERSHIPS).toBe(3_072);
    expect(M5_MAX_COMPLETED_TEACHINGS).toBe(512 * 511);
    expect(M5_MAX_COMPLETED_TEACHINGS).toBe(261_632);
    expect(M5_MAX_MEMORIES_PER_CHARACTER).toBe(64);
    expect(M5_MAX_MEMORIES).toBe(512 * 64);
    expect(M5_MAX_MEMORIES).toBe(32_768);
    expect(M5_MAX_GOALS).toBe(128 * 40 + 384 * 32);
    expect(M5_MAX_GOALS).toBe(17_408);
    expect(M5_MAX_ACTIVITIES).toBe(128);
    expect(M5_MAX_RELATIONSHIPS).toBeGreaterThanOrEqual(128 * 127);
    expect(M5_MAX_RELATIONSHIPS).toBe(16_384);
    expect(M5_MAX_MENTOR_LINKS).toBeGreaterThanOrEqual(128 * 127);
    expect(M5_MAX_MENTOR_LINKS).toBe(16_384);
    expect(M5_MAX_BIRTHS_PER_MONTH).toBe(32);
    expect(M5_MAX_COMMAND_EXECUTION_IDS).toBe(64);
    expect(M5_MAX_ACTIVE_CONTRACTS).toBe(48);
    expect(M5_MAX_DELEGATIONS).toBe(64);
    expect(M5_MAX_CLANS).toBe(4);
  });

  it('freezes the M5 production content shape and counts', () => {
    expect(M5_INITIAL_LIVING_NAMED_CHARACTER_COUNT).toBe(72);
    expect(M5_FROZEN_M3_HOLDER_TEMPLATE_IDS).toHaveLength(6);
    expect(M5_NEW_CHARACTER_TEMPLATE_IDS).toHaveLength(66);
    expect(M5_ALL_CHARACTER_TEMPLATE_IDS).toHaveLength(72);
    expect(new Set(M5_ALL_CHARACTER_TEMPLATE_IDS).size).toBe(72);
    expect(M5_CLAN_IDS).toEqual([
      'shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s4-s6', 'shinobi-m5:clan-1', 'shinobi-m5:clan-2',
    ]);
    expect(M5_CLAN_COUNT).toBe(4);
    expect(M5_MEMBERS_PER_CLAN).toBe(18);
    expect(M5_BLOODLINE_IDS).toHaveLength(4);
    expect(M5_TECHNIQUE_IDS).toHaveLength(15);
    expect(M5_PROFESSION_IDS).toHaveLength(4);
    expect(M5_BLOODLINE_COUNT).toBe(4);
    expect(M5_TECHNIQUE_COUNT).toBe(15);
    expect(M5_PROFESSION_COUNT).toBe(4);
    expect(M5_PROVINCE_COUNT).toBe(8);
    expect(M5_SETTLEMENT_COUNT).toBe(6);
    expect(M5_OFFICE_COUNT).toBe(6);
    expect(M5_CONTROLLED_CHARACTER_TEMPLATE_ID).toBe('shinobi-m3:character-holder-s1');
    expect(M5_PRODUCTION_CONTENT_COUNTS).toEqual({
      characterTemplates: 72,
      frozenM3HolderTemplates: 6,
      newCharacterTemplates: 66,
      clans: 4,
      frozenM3Clans: 2,
      newClans: 2,
      m3ClanExtensions: 2,
      membersPerClan: 18,
      bloodlines: 4,
      techniques: 15,
      professions: 4,
      provinces: 8,
      settlements: 6,
      offices: 6,
      initialPopulationPerSettlement: 1_000,
    });
  });
});

describe('M5 world state schema 7', () => {
  it('accepts the schema-7 fixture and all frozen schemas reject each other version', () => {
    expect(schema.safeParse(baseState).success).toBe(true);
    expect(m5WorldStateObjectSchema.safeParse(baseState).success).toBe(true);
    const m4 = createM4World({ seed: 'm5-contract-fixture' });
    expect(schema.safeParse(m4).success).toBe(false);
    expect(createM4WorldStateSchema(OFFICE_PROVINCES).safeParse(baseState).success).toBe(false);
    expect(m3WorldStateSchema.safeParse(baseState).success).toBe(false);
    expect(worldStateSchema.safeParse(baseState).success).toBe(false);
  });

  it('accepts a migrated origin that embeds the migration id', () => {
    const migrationId = 'c'.repeat(64);
    const migrated = upgradeM4ToM5(createM4World({ seed: 'm5-migrated-fixture' }), `migrated:${migrationId}`);
    expect(schema.safeParse(migrated).success).toBe(true);
  });

  it('sets default sandbox 10000 and rejects unknown or out-of-range settings', () => {
    expect(baseState.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
    expect(m5SandboxSettingsSchema.safeParse(baseState.sandbox).success).toBe(true);
    expect(schema.safeParse({ ...baseState, sandbox: { settingsVersion: 1, lifespanScaleBp: 999 } }).success).toBe(false);
    expect(schema.safeParse({ ...baseState, sandbox: { settingsVersion: 1, lifespanScaleBp: 10_001 } }).success).toBe(false);
    expect(schema.safeParse({ ...baseState, sandbox: { settingsVersion: 2, lifespanScaleBp: 10_000 } }).success).toBe(false);
    expect(schema.safeParse({ ...baseState, sandbox: { ...baseState.sandbox, extra: true } }).success).toBe(false);
  });

  it('enforces 2-4 clans correlated to origin and clan-leader active membership', () => {
    const migratedId = 'd'.repeat(64);
    const migrated = upgradeM4ToM5(createM4World({ seed: 'm5-migrated-fixture' }), `migrated:${migratedId}`);
    expect(baseState.origin).toBe('new');
    expect(baseState.politics.clans).toHaveLength(4);
    expect(baseState.politics.clans.map((clan) => clan.clanId).sort(compareStableIds))
      .toEqual([...M5_CLAN_IDS].sort(compareStableIds));
    expect(migrated.origin).toBe(`migrated:${migratedId}`);
    expect(migrated.politics.clans.map((clan) => clan.clanId).sort(compareStableIds))
      .toEqual([...M5_M3_CLAN_IDS].sort(compareStableIds));
    expect(baseState.characters.every((character) => character.bloodlineId === null && character.professionId === null)).toBe(true);
    expect(schema.safeParse(baseState).success).toBe(true);
    expect(schema.safeParse(migrated).success).toBe(true);

    const withClans = (state: M5WorldState, clans: M5WorldState['politics']['clans']): M5WorldState => ({
      ...state,
      politics: { ...state.politics, clans },
    });
    const freshClan = (clanId: string) => ({ clanId, leaderCharacterId: null });
    const m3Clans = baseState.politics.clans
      .filter((clan) => (M5_M3_CLAN_IDS as readonly string[]).includes(clan.clanId));

    expect(schema.safeParse(withClans(baseState, [])).success).toBe(false);
    expect(schema.safeParse(withClans(baseState, [freshClan(M5_CLAN_IDS[0])])).success).toBe(false);
    expect(schema.safeParse(withClans(migrated, [])).success).toBe(false);
    expect(schema.safeParse(withClans(migrated, [migrated.politics.clans[0]!])).success).toBe(false);

    expect(schema.safeParse(withClans(baseState, m3Clans)).success).toBe(false);
    expect(schema.safeParse(withClans(baseState, [
      ...m3Clans,
      freshClan(M5_NEW_CLAN_IDS[0]),
      freshClan('shinobi-m5:clan-3'),
    ])).success).toBe(false);
    expect(schema.safeParse(withClans(migrated, [
      ...migrated.politics.clans,
      freshClan(M5_NEW_CLAN_IDS[0]),
      freshClan(M5_NEW_CLAN_IDS[1]),
    ])).success).toBe(false);
    expect(schema.safeParse(withClans(migrated, [
      migrated.politics.clans[0]!,
      freshClan(M5_NEW_CLAN_IDS[0]),
    ])).success).toBe(false);
    expect(schema.safeParse(withClans(baseState, [
      ...m3Clans,
      freshClan(M5_NEW_CLAN_IDS[0]),
      freshClan(M5_NEW_CLAN_IDS[1]),
      freshClan('shinobi-m5:clan-3'),
    ])).success).toBe(false);

    const wrongLeader = baseState.politics.clans.map((clan, index) => index === 0
      ? { ...clan, leaderCharacterId: baseState.characters[3]!.characterId }
      : clan);
    expect(schema.safeParse(withClans(baseState, wrongLeader)).success).toBe(false);
    expect(m5ClanSchema.safeParse({ clanId: 'shinobi-m5:clan-1', leaderCharacterId: null }).success).toBe(true);

    fc.assert(fc.property(
      fc.array(fc.constantFrom(...M5_CLAN_IDS, 'shinobi-m5:clan-3'), { maxLength: M5_MAX_CLANS + 1 }),
      (ids) => {
        const sorted = [...ids].sort(compareStableIds);
        const expected = [...M5_CLAN_IDS].sort(compareStableIds);
        const valid = sorted.length === expected.length && sorted.every((id, index) => id === expected[index]);
        expect(schema.safeParse(withClans(baseState, ids.map(freshClan))).success).toBe(valid);
      },
    ), { seed: 20261215, numRuns: 30 });
    fc.assert(fc.property(
      fc.array(fc.constantFrom(...M5_CLAN_IDS), { maxLength: M5_MAX_CLANS + 1 }),
      (ids) => {
        const sorted = [...ids].sort(compareStableIds);
        const expected = [...M5_M3_CLAN_IDS].sort(compareStableIds);
        const valid = sorted.length === expected.length && sorted.every((id, index) => id === expected[index]);
        expect(schema.safeParse(withClans(migrated, ids.map(freshClan))).success).toBe(valid);
      },
    ), { seed: 20261215, numRuns: 30 });
  });

  it('accepts 128 living / 512 total character records and rejects one over', () => {
    const maxLiving = withExtraCharacters(baseState, 122, 0);
    expect(maxLiving.characters).toHaveLength(128);
    expect(schema.safeParse(maxLiving).success).toBe(true);
    const overLiving = withExtraCharacters(baseState, 123, 0);
    expect(overLiving.characters).toHaveLength(129);
    expect(schema.safeParse(overLiving).success).toBe(false);

    const maxTotal = withExtraCharacters(baseState, 122, 384);
    expect(maxTotal.characters).toHaveLength(512);
    expect(schema.safeParse(maxTotal).success).toBe(true);
    const overTotal = withExtraCharacters(baseState, 122, 385);
    expect(overTotal.characters).toHaveLength(513);
    expect(schema.safeParse(overTotal).success).toBe(false);
  });

  it('rejects a retained death event that disagrees with the deceased record or cause', () => {
    const deceased = withExtraCharacters(baseState, 0, 1);
    const deadId = deceased.characters[deceased.characters.length - 1]!.characterId;
    const event = m5ArchiveEventSchema.parse({
      ...validV5CharacterDiedEvent('cmd_death'),
      monthIndex: 0,
      sequence: deceased.eventSequence + 1,
      id: formatSequenceId('evt', deceased.eventSequence + 1),
      participants: [{ kind: 'character', id: deadId }],
      payload: {
        characterId: deadId,
        deathMonthIndex: 0,
        cause: 'age',
        cancelledGoalIds: [],
        endedActivityIds: [],
        wasFocused: false,
      },
    });
    const withEvent = {
      ...deceased,
      events: [...deceased.events, event],
      eventSequence: deceased.eventSequence + 1,
      currentMonthEventCount: deceased.currentMonthEventCount + 1,
      currentMonthCommandExecutionIds: [...deceased.currentMonthCommandExecutionIds, 'cmd_death'].sort(compareStableIds),
      diagnostics: { ...deceased.diagnostics, eventsDropped: deceased.eventSequence + 1 - (deceased.events.length + 1) },
    } as M5WorldState;
    expect(schema.safeParse(withEvent).success).toBe(true);
    expect(schema.safeParse({
      ...withEvent,
      characters: withEvent.characters.map((character) => character.characterId === deadId
        ? { ...character, deathCause: 'combat' as const } : character),
    }).success).toBe(false);
  });

  it('caps every world-state array field at its exact frozen bound', () => {
    const shape = m5WorldStateObjectSchema.shape;
    const character = baseState.characters[0]!;
    const chars = (length: number) => Array.from({ length }, (_, index) => ({
      ...character, characterId: actorIdFor(index),
    }));
    expect(shape.characters.safeParse(chars(M5_MAX_CHARACTER_RECORDS)).success).toBe(true);
    expect(shape.characters.safeParse(chars(M5_MAX_CHARACTER_RECORDS + 1)).success).toBe(false);

    const goal = {
      goalId: 'goal_a',
      templateGoalId: 'shinobi-m1:goal-train-ninjutsu',
      actorId: 'character_aaa',
      kind: 'improve_skill',
      targetId: 'ninjutsu',
      status: 'open',
      cycleIndex: 0,
      cycleStartXp: 0,
      progress: 0,
      targetXP: 100,
      createdMonthIndex: 0,
      waitMonths: 0,
    };
    const goals = (length: number) => Array.from({ length }, (_, index) => ({ ...goal, goalId: `goal_${index}` }));
    expect(shape.goals.safeParse(goals(M5_MAX_GOALS)).success).toBe(true);
    expect(shape.goals.safeParse(goals(M5_MAX_GOALS + 1)).success).toBe(false);

    const activity = {
      activityId: 'activity_a', actorId: 'character_aaa', goalId: 'goal_a', targetId: 'taijutsu',
      startMonthIndex: 0, durationMonths: 1, remainingMonths: 1, progress: 0, status: 'active',
      outcome: null, interruptionPolicy: 'none', resourceReservations: [], kind: 'train',
    };
    const activities = (length: number) => Array.from({ length }, (_, index) => ({
      ...activity, activityId: `activity_${index}`,
    }));
    expect(shape.activities.safeParse(activities(M5_MAX_ACTIVITIES)).success).toBe(true);
    expect(shape.activities.safeParse(activities(M5_MAX_ACTIVITIES + 1)).success).toBe(false);

    const parentageItem = {
      childId: 'character_aaa', biologicalParentIds: [], socialParentIds: [], establishedMonthIndex: 0,
    };
    const parentage = (length: number) => Array.from({ length }, (_, index) => ({
      ...parentageItem, childId: `character_p${index.toString(36).padStart(3, '0')}`,
    }));
    expect(shape.parentage.safeParse(parentage(M5_MAX_PARENTAGE)).success).toBe(true);
    expect(shape.parentage.safeParse(parentage(M5_MAX_PARENTAGE + 1)).success).toBe(false);

    const relationship = (from: string, to: string) => ({
      fromId: from, toId: to, trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0,
      updatedMonthIndex: 0, lastEventId: 'evt_000001',
    });
    const pairs = (count: number, maxActors: number) => {
      const result: { from: string; to: string }[] = [];
      const ids = Array.from({ length: maxActors }, (_, index) => actorIdFor(index));
      for (const from of ids) {
        for (const to of ids) {
          if (from === to) continue;
          result.push({ from, to });
          if (result.length === count) return result;
        }
      }
      throw new Error('not enough pairs');
    };
    expect(shape.relationships.safeParse(pairs(M5_MAX_RELATIONSHIPS, 130).map(({ from, to }) => relationship(from, to))).success).toBe(true);
    expect(shape.relationships.safeParse(pairs(M5_MAX_RELATIONSHIPS + 1, 130).map(({ from, to }) => relationship(from, to))).success).toBe(false);

    const memory = { ownerId: 'character_aaa', eventId: 'evt_000001', salience: 0, confidence: 0, recordedMonthIndex: 0 };
    const memories = (length: number) => Array.from({ length }, () => memory);
    expect(shape.memories.safeParse(memories(M5_MAX_MEMORIES)).success).toBe(true);
    expect(shape.memories.safeParse(memories(M5_MAX_MEMORIES + 1)).success).toBe(false);

    const mentor = (from: string, to: string) => ({
      teacherId: from, learnerId: to, establishedMonthIndex: 0, educationEventId: 'evt_000001',
    });
    expect(shape.mentorLinks.safeParse(pairs(M5_MAX_MENTOR_LINKS, 130).map(({ from, to }) => mentor(from, to))).success).toBe(true);
    expect(shape.mentorLinks.safeParse(pairs(M5_MAX_MENTOR_LINKS + 1, 130).map(({ from, to }) => mentor(from, to))).success).toBe(false);

    const teaching = (from: string, to: string) => ({
      teacherId: from, learnerId: to, eventId: 'evt_000001', completedMonthIndex: 0,
    });
    const completedPairs = (count: number) => {
      const ids = Array.from({ length: 512 }, (_, index) => actorIdFor(index));
      const result: ReturnType<typeof teaching>[] = [];
      for (const from of ids) {
        for (const to of ids) {
          if (from === to) continue;
          result.push(teaching(from, to));
          if (result.length === count) return result;
        }
      }
      return result;
    };
    expect(shape.completedTeachings.safeParse(completedPairs(M5_MAX_COMPLETED_TEACHINGS)).success).toBe(true);
    expect(shape.completedTeachings.safeParse([
      ...completedPairs(M5_MAX_COMPLETED_TEACHINGS),
      teaching('character_0000', 'character_0001'),
    ]).success).toBe(false);

    const contract = (index: number) => ({
      contractId: `contract_${index}`,
      issuerCharacterId: 'character_aaa',
      issuerOfficeId: 'office_a',
      issuerAccountId: 'account_a',
      recipientCharacterId: null,
      recipientRewardAccountId: null,
      escrowAccountId: 'account_b',
      objective: { kind: 'reach_province', targetProvinceId: 'province_a' },
      deadlineMonthIndex: 0,
      rewardResourceId: 'shinobi-m3:resource-food',
      rewardQuantity: 1,
      status: 'open',
      deliveredQuantity: 0,
    });
    const contracts = (length: number) => Array.from({ length }, (_, index) => contract(index));
    expect(shape.contracts.safeParse(contracts(M5_MAX_ACTIVE_CONTRACTS)).success).toBe(true);
    expect(shape.contracts.safeParse(contracts(M5_MAX_ACTIVE_CONTRACTS + 1)).success).toBe(false);

    const clanMembership = { clanId: 'shinobi-m5:clan-1', characterId: 'character_aaa', status: 'active' };
    expect(shape.politics.shape.clanMemberships.safeParse(Array.from({ length: M5_MAX_CLAN_MEMBERSHIPS }, () => clanMembership)).success).toBe(true);
    expect(shape.politics.shape.clanMemberships.safeParse(Array.from({ length: M5_MAX_CLAN_MEMBERSHIPS + 1 }, () => clanMembership)).success).toBe(false);
    const officeMembership = { officeId: 'office_a', characterId: 'character_aaa', status: 'active' };
    expect(shape.politics.shape.memberships.safeParse(Array.from({ length: M5_MAX_OFFICE_MEMBERSHIPS }, () => officeMembership)).success).toBe(true);
    expect(shape.politics.shape.memberships.safeParse(Array.from({ length: M5_MAX_OFFICE_MEMBERSHIPS + 1 }, () => officeMembership)).success).toBe(false);
    const delegation = {
      delegationId: 'delegation_a', officeId: 'office_a', grantorId: 'character_aaa', delegateId: 'character_bbb',
      permissions: ['account.spend:shinobi-m3:settlement-s1'], expiresMonthIndex: null,
    };
    expect(shape.politics.shape.delegations.safeParse(Array.from({ length: M5_MAX_DELEGATIONS }, () => delegation)).success).toBe(true);
    expect(shape.politics.shape.delegations.safeParse(Array.from({ length: M5_MAX_DELEGATIONS + 1 }, () => delegation)).success).toBe(false);

    const executionIds = (length: number) => Array.from({ length }, (_, index) =>
      `cmd_${index.toString().padStart(3, '0')}`).sort(compareStableIds);
    expect(shape.currentMonthCommandExecutionIds.safeParse(executionIds(M5_MAX_COMMAND_EXECUTION_IDS)).success).toBe(true);
    expect(shape.currentMonthCommandExecutionIds.safeParse(executionIds(M5_MAX_COMMAND_EXECUTION_IDS + 1)).success).toBe(false);
    expect(shape.currentMonthBirthCount.safeParse(M5_MAX_BIRTHS_PER_MONTH).success).toBe(true);
    expect(shape.currentMonthBirthCount.safeParse(M5_MAX_BIRTHS_PER_MONTH + 1).success).toBe(false);
    expect(shape.currentMonthEventCount.safeParse(1_850).success).toBe(true);
    expect(shape.currentMonthEventCount.safeParse(1_851).success).toBe(false);

    const v5Event = (sequence: number) => ({
      eventFormatVersion: 5,
      id: formatSequenceId('evt', sequence),
      monthIndex: 0,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'inherited_pipeline',
      commandExecutionId: 'cmd_00000001',
      type: 'month_advanced',
      payload: { year: 1, month: 1, pulse: 0 },
    });
    expect(shape.events.safeParse(Array.from({ length: 1_850 }, (_, index) => v5Event(index + 1))).success).toBe(true);
    expect(shape.events.safeParse(Array.from({ length: 1_851 }, (_, index) => v5Event(index + 1))).success).toBe(false);
  });
});

describe('M5 command catalog and results', () => {
  it('accepts the complete closed union and rejects unknown kinds or extra fields', () => {
    expect(validCommands).toHaveLength(M5_COMMAND_KINDS.length);
    for (const candidate of validCommands) {
      expect(m5CommandSchema.safeParse(candidate).success).toBe(true);
    }
    expect(M5_COMMAND_KINDS.every((kind) => kind in M5_COMMAND_EVENT_CAPS)).toBe(true);
    expect(Object.keys(M5_COMMAND_EVENT_CAPS).sort()).toEqual([...M5_COMMAND_KINDS].sort());
    expect(m5CommandSchema.safeParse({ ...validCommands[0], kind: 'unknown_kind' }).success).toBe(false);
    expect(m5CommandSchema.safeParse({ ...validCommands[0], extra: true }).success).toBe(false);
    expect(m5CommandSchema.safeParse({
      ...command('start_training', { actingCharacterId: 'character_aaa', skillId: 'taijutsu' }),
      payload: { actingCharacterId: 'character_aaa', skillId: 'taijutsu', extra: true },
    }).success).toBe(false);
    expect(m5CommandSchema.safeParse(command('avoid_conflict', {
      actingCharacterId: 'character_aaa', opponentCharacterId: 'character_aaa',
    })).success).toBe(false);
    expect(m5CommandSchema.safeParse(command('set_sandbox_settings', {
      actingCharacterId: 'character_aaa', lifespanScaleBp: 999,
    })).success).toBe(true);
    expect(m5CommandSchema.safeParse(command('set_sandbox_settings', {
      actingCharacterId: 'character_aaa', lifespanScaleBp: 1.5,
    })).success).toBe(false);
    expect(m5CommandSchema.safeParse({
      ...command('advance', { months: 1, interruptionPolicy: 'always' }),
    }).success).toBe(false);
  });

  it('freezes the closed rejection code list and per-command event caps', () => {
    expect(new Set(M5_REJECTION_CODES).size).toBe(M5_REJECTION_CODES.length);
    for (const code of ['SANDBOX_SETTING_UNCHANGED', 'SANDBOX_SETTING_OUT_OF_RANGE', 'NO_ROUTE', 'ALREADY_AT_DESTINATION']) {
      expect(M5_REJECTION_CODES).toContain(code);
    }
    expect(M5_ONLY_REJECTION_CODES).toHaveLength(4);
    expect(M5_COMMAND_EVENT_CAPS.start_combat).toBe(334);
    expect(M5_COMMAND_EVENT_CAPS.start_training).toBe(1);
    expect(M5_COMMAND_EVENT_CAPS.start_free_travel).toBe(1);
    expect(M5_COMMAND_EVENT_CAPS.avoid_conflict).toBe(1);
    expect(M5_COMMAND_EVENT_CAPS.set_sandbox_settings).toBe(1);
    expect(M5_COMMAND_EVENT_CAPS.attempt_escape).toBe(1);
    expect(M5_COMMAND_EVENT_CAPS.release_captive).toBe(1);
    expect(M5_COMMAND_EVENT_CAPS.create_birth).toBe(5);
  });

  it('validates strict applied, duplicate, rejected and interrupted result shapes', () => {
    const trainingEvent = {
      eventFormatVersion: 5,
      id: 'evt_000002',
      monthIndex: 0,
      sequence: 2,
      participants: [{ kind: 'character', id: 'character_aaa' }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'player_action',
      commandExecutionId: 'cmd_test',
      type: 'training_started',
      payload: { characterId: 'character_aaa', activityId: 'activity_a', goalId: 'goal_a', skillId: 'taijutsu' },
    };
    expect(m5CommandResultSchema.safeParse({
      status: 'applied', commandId: 'cmd_test', revision: 1, duplicate: false, events: [trainingEvent],
    }).success).toBe(true);
    expect(m5CommandResultSchema.safeParse({
      status: 'duplicate', commandId: 'cmd_test', revision: 1, duplicate: true,
    }).success).toBe(true);
    expect(m5CommandResultSchema.safeParse({
      status: 'rejected', commandId: 'cmd_test', revision: 1,
      code: 'SANDBOX_SETTING_OUT_OF_RANGE', message: 'out of range',
    }).success).toBe(true);
    expect(m5CommandResultSchema.safeParse({
      status: 'rejected', commandId: 'cmd_test', revision: 1, code: 'NOT_A_CODE', message: 'x',
    }).success).toBe(false);
    expect(m5CommandResultSchema.safeParse({
      status: 'rejected', commandId: 'cmd_test', revision: 1,
      code: 'INVALID_COMMAND', message: 'x', events: [],
    }).success).toBe(false);

    const deathEvent = validV5CharacterDiedEvent('cmd_test');
    expect(m5CommandResultSchema.safeParse({
      status: 'interrupted', commandId: 'cmd_test', revision: 1, duplicate: false,
      events: [deathEvent], pauseReason: 'CONTROLLED_CHARACTER_DIED', eventId: 'evt_000002',
    }).success).toBe(true);
    expect(m5CommandResultSchema.safeParse({
      status: 'interrupted', commandId: 'cmd_test', revision: 1, duplicate: false,
      events: [deathEvent], pauseReason: 'CONTROLLED_CHARACTER_DIED', eventId: 'evt_000009',
    }).success).toBe(false);
    expect(m5CommandResultSchema.safeParse({
      status: 'applied', commandId: 'cmd_test', revision: 1, duplicate: false,
      events: [{ ...deathEvent, type: 'world_upgraded' }],
    }).success).toBe(false);
  });

  it('fingerprints command intent deterministically without the expected revision', () => {
    const first = validCommands.find((candidate) => candidate.kind === 'start_training')!;
    const second = { ...first, expectedRevision: 9 };
    expect(m5CommandFingerprint(first)).toBe(m5CommandFingerprint(second as M5PublicCommand));
    fc.assert(fc.property(fc.integer({ min: 0, max: 1_000 }), (revision) => {
      expect(m5CommandFingerprint({ ...first, expectedRevision: revision } as M5PublicCommand))
        .toBe(m5CommandFingerprint(first));
    }), { seed: 20261215, numRuns: 20 });
    expect(m5CommandFingerprint(first)).not.toBe(m5CommandFingerprint(validCommands.find((candidate) => candidate.kind === 'set_focus')!));
  });
});
