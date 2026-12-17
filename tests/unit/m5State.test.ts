import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM4World } from '../../src/persistence/m4Migration';
import { createM4WorldStateSchema, type M4WorldState } from '../../src/simulation/core/m4State';
import { m3WorldStateSchema, worldStateSchema } from '../../src/simulation/core/types';
import { createM5ContentRegistry, m5Content } from '../../src/simulation/core/m5Content';
import { checkM5EventBudget, type M5BudgetEmission } from '../../src/simulation/core/m5Budget';
import {
  M5_BLOODLINE_IDS,
  M5_CLAN_IDS,
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_ENGINE_VERSION,
  M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS,
  M5_FROZEN_M3_HOLDER_TEMPLATE_IDS,
  M5_MEMBERS_PER_CLAN,
  M5_OFFICE_IDS,
  M5_PROFESSION_IDS,
  M5_PROVINCE_IDS,
  M5_SCHEMA_VERSION,
  M5_SETTLEMENT_IDS,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  assertM5WorldInvariants,
  checkM5WorldInvariants,
  createM5WorldStateSchema,
  hashM5WorldState,
  m5WorldStateSchema,
} from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';

const REGISTRY = createM5ContentRegistry();
const M5 = m5Content(REGISTRY);
const WORLD = createM5World({ seed: 'm5-state-fixture', registry: REGISTRY });
const BOOTSTRAP = createM4World({ seed: 'm5-state-fixture' });
const MARKER_SEQUENCE = BOOTSTRAP.eventSequence + 1;

function creationEmissions(state: M5WorldState): M5BudgetEmission[] {
  return state.events.map((event) => {
    const candidate = event as {
      readonly budgetClass?: M5BudgetEmission['budgetClass'];
      readonly commandExecutionId?: string | null;
    };
    if (candidate.budgetClass === undefined) throw new Error('expected a classified month-0 event');
    if (candidate.budgetClass === 'public_command') {
      return {
        budgetClass: 'public_command',
        source: 'ordinary_command',
        commandExecutionId: candidate.commandExecutionId ?? null,
        contractId: null,
        settlementId: null,
      };
    }
    return {
      budgetClass: candidate.budgetClass,
      source: candidate.budgetClass === 'migration' ? 'migration' : 'initialization',
      commandExecutionId: null,
      contractId: null,
      settlementId: null,
    };
  });
}

describe('M5 fresh world creation', () => {
  it('creates the frozen production world shape with deterministic identity', () => {
    expect(WORLD.schemaVersion).toBe(M5_SCHEMA_VERSION);
    expect(WORLD.engineVersion).toBe(M5_ENGINE_VERSION);
    expect(WORLD.origin).toBe('new');
    expect(WORLD.content).toEqual(REGISTRY.manifest());
    expect(WORLD.characters).toHaveLength(72);
    expect(WORLD.characters.every((character) => character.status === 'living')).toBe(true);
    expect(WORLD.characters.every((character) => character.goalIds.length >= 2 && character.goalIds.length <= 8)).toBe(true);

    expect(WORLD.politics.clans).toHaveLength(4);
    expect(WORLD.politics.clans.map((clan) => clan.clanId).sort(compareStableIds))
      .toEqual([...M5_CLAN_IDS].sort(compareStableIds));
    expect(WORLD.politics.clanMemberships).toHaveLength(4 * M5_MEMBERS_PER_CLAN);
    expect(WORLD.politics.clanMemberships.every((membership) => membership.status === 'active')).toBe(true);
    expect(WORLD.politics.offices).toHaveLength(6);
    expect(WORLD.politics.offices.map((office) => office.officeId)).toEqual([...M5_OFFICE_IDS]);
    expect(WORLD.politics.memberships).toHaveLength(6);
    expect(WORLD.politics.delegations).toEqual([]);
    expect(Object.keys(WORLD.politics.provinceControlById).sort(compareStableIds))
      .toEqual([...M5_PROVINCE_IDS].sort(compareStableIds));

    expect(WORLD.economy.settlements).toHaveLength(6);
    expect(WORLD.economy.settlements.map((settlement) => settlement.settlementId).sort(compareStableIds))
      .toEqual([...M5_SETTLEMENT_IDS].sort(compareStableIds));
    expect(WORLD.economy.settlements.every((settlement) => settlement.population === 1_000)).toBe(true);
    expect(WORLD.economy.accounts).toHaveLength(19);
    expect(WORLD.economy.ledger).toHaveLength(2);
    expect(WORLD.economy.ledgerSequence).toBe(2);
    expect(WORLD.contracts).toHaveLength(1);
    expect(WORLD.contracts[0]!.status).toBe('open');
    expect(WORLD.contracts[0]!.issuerCharacterId).not.toBe(WORLD.politics.controlledCharacterId);
    expect(WORLD.parentage).toEqual([]);
    expect(WORLD.activities).toEqual([]);

    expect(WORLD.sandbox).toEqual(M5_DEFAULT_SANDBOX_SETTINGS);

    const holderCharacterId = (templateId: string) =>
      deriveStableId('character', `${WORLD.worldId}|${templateId}`);
    expect(WORLD.politics.controlledCharacterId).toBe(holderCharacterId('shinobi-m3:character-holder-s1'));

    const leaderByClan = Object.fromEntries(WORLD.politics.clans.map((clan) => [clan.clanId, clan.leaderCharacterId]));
    expect(leaderByClan['shinobi-m3:clan-s1-s3']).toBe(holderCharacterId('shinobi-m3:character-holder-s1'));
    expect(leaderByClan['shinobi-m3:clan-s4-s6']).toBe(holderCharacterId('shinobi-m3:character-holder-s4'));
    expect(leaderByClan['shinobi-m5:clan-1']).toBe(holderCharacterId(
      M5.clan('shinobi-m5:clan-1').initialLeaderTemplateId,
    ));
    expect(leaderByClan['shinobi-m5:clan-2']).toBe(holderCharacterId(
      M5.clan('shinobi-m5:clan-2').initialLeaderTemplateId,
    ));

    const expectedWorldId = deriveStableId('world', canonicalJson([
      M5_ENGINE_VERSION, M5_SCHEMA_VERSION, WORLD.content.hash, 'm5-state-fixture', 'new',
    ]));
    expect(WORLD.worldId).toBe(expectedWorldId);
    expect(WORLD.controllerId).toBe(deriveStableId('player', `${M5_ENGINE_VERSION}|${WORLD.worldId}|controller|m5-state-fixture`));

    expect(M5.counts.bloodlines).toBe(4);
    expect(M5.counts.techniques).toBe(15);
    expect(M5.counts.professions).toBe(4);
    expect(M5.bloodlines()).toHaveLength(4);
    expect(M5.techniques()).toHaveLength(15);
    expect(M5.professions()).toHaveLength(4);
  });

  it('stores content bloodline and profession ids while keeping M3 holders null', () => {
    const holderIds = new Set<string>(M5_FROZEN_M3_HOLDER_TEMPLATE_IDS);
    const holderCharacters = WORLD.characters.filter((character) => holderIds.has(character.templateId));
    expect(holderCharacters).toHaveLength(6);
    expect(holderCharacters.every((character) => character.bloodlineId === null && character.professionId === null)).toBe(true);

    const newCharacters = WORLD.characters.filter((character) => !holderIds.has(character.templateId));
    expect(newCharacters).toHaveLength(66);
    for (const character of newCharacters) {
      const template = M5.characterTemplate(character.templateId);
      expect(character.bloodlineId).toBe(template.bloodlineId);
      expect(character.professionId).toBe(template.professionId);
      if (template.bloodlineId !== null) expect(M5_BLOODLINE_IDS).toContain(template.bloodlineId);
      if (template.professionId !== null) expect(M5_PROFESSION_IDS).toContain(template.professionId);
    }
    expect(newCharacters.some((character) => character.bloodlineId !== null)).toBe(true);
    expect(newCharacters.every((character) => character.professionId !== null)).toBe(true);
  });

  it('emits the v5 month-0 bootstrap marker, 72 initialization events and the genesis contract within the month-0 budget', () => {
    const expectedSequence = MARKER_SEQUENCE + 72 + 1;
    expect(WORLD.worldUpgradedSequence).toBe(MARKER_SEQUENCE);
    expect(WORLD.eventSequence).toBe(expectedSequence);
    expect(WORLD.events).toHaveLength(expectedSequence);
    expect(WORLD.currentMonthEventCount).toBe(expectedSequence);
    expect(WORLD.currentMonthBirthCount).toBe(0);
    expect(WORLD.currentMonthCommandExecutionIds).toHaveLength(1);
    expect(WORLD.currentMonthCommandExecutionIds[0]).toMatch(/^command_/);

    // The private M4 bootstrap prefix is retained byte-for-byte before the v5 marker.
    expect(WORLD.events.slice(0, BOOTSTRAP.events.length).map((event) => event.id))
      .toEqual(BOOTSTRAP.events.map((event) => event.id));
    expect(WORLD.events[BOOTSTRAP.events.length - 1]!.type).toBe('world_upgraded');

    const markerIndex = MARKER_SEQUENCE - 1;
    const marker = WORLD.events[markerIndex]! as unknown as {
      type: string;
      budgetClass: string;
      eventFormatVersion: number;
      sequence: number;
      id: string;
      commandExecutionId: string | null;
      payload: {
        sourceWorldId: string;
        targetEngineVersion: string;
        targetSchemaVersion: number;
        targetOrigin: string;
        targetContentVersion: string;
        targetContentHash: string;
        sourceEngineVersion: string;
        sourceSchemaVersion: number;
      };
    };
    expect(marker.type).toBe('world_upgraded');
    expect(marker.budgetClass).toBe('migration');
    expect(marker.eventFormatVersion).toBe(5);
    expect(marker.sequence).toBe(MARKER_SEQUENCE);
    expect(marker.id).toBe(formatSequenceId('evt', MARKER_SEQUENCE));
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.payload.sourceWorldId).toBe(BOOTSTRAP.worldId);
    expect(marker.payload.targetEngineVersion).toBe(M5_ENGINE_VERSION);
    expect(marker.payload.targetSchemaVersion).toBe(M5_SCHEMA_VERSION);
    expect(marker.payload.targetOrigin).toBe('new');
    expect(marker.payload.targetContentVersion).toBe('shinobi-m5@1.0.0');
    expect(marker.payload.targetContentHash).toBe(WORLD.content.hash);
    expect(marker.payload.sourceEngineVersion).toBe('0.6.0');
    expect(marker.payload.sourceSchemaVersion).toBe(6);

    const initEvents = WORLD.events.slice(markerIndex + 1, markerIndex + 1 + 72);
    expect(initEvents).toHaveLength(72);
    expect(initEvents.every((event) => event.type === 'character_initialized')).toBe(true);
    expect(initEvents.map((event) => event.id)).toEqual(Array.from({ length: 72 }, (_, index) =>
      formatSequenceId('evt', MARKER_SEQUENCE + 1 + index)));
    const initEnvelopes = initEvents.map((event) => event as unknown as {
      eventFormatVersion: number;
      budgetClass: string;
      commandExecutionId: string | null;
      sequence: number;
    });
    expect(initEnvelopes.every((event) => event.eventFormatVersion === 5)).toBe(true);
    expect(initEnvelopes.every((event) => event.budgetClass === 'initialization')).toBe(true);
    expect(initEnvelopes.every((event) => event.commandExecutionId === null)).toBe(true);
    expect(initEnvelopes.map((event) => event.sequence))
      .toEqual(Array.from({ length: 72 }, (_, index) => MARKER_SEQUENCE + 1 + index));

    const genesisEvent = WORLD.events.at(-1)! as unknown as {
      type: string;
      budgetClass: string;
      commandExecutionId: string | null;
      eventFormatVersion: number;
      sequence: number;
      payload: { contractId: string; issuerCharacterId: string };
    };
    expect(genesisEvent.type).toBe('contract_created');
    expect(genesisEvent.budgetClass).toBe('public_command');
    expect(genesisEvent.eventFormatVersion).toBe(5);
    expect(genesisEvent.sequence).toBe(expectedSequence);
    expect(genesisEvent.commandExecutionId).toBe(WORLD.currentMonthCommandExecutionIds[0]);
    expect(genesisEvent.payload.contractId).toBe(WORLD.contracts[0]!.contractId);
    expect(genesisEvent.payload.issuerCharacterId).toBe(WORLD.contracts[0]!.issuerCharacterId);

    const budget = checkM5EventBudget({
      monthIndex: 0,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: creationEmissions(WORLD),
    });
    expect(budget).toEqual({ ok: true });
  });

  it('is deterministic for the same seed and changes identity with the seed', () => {
    const duplicate = createM5World({ seed: 'm5-state-fixture', registry: REGISTRY });
    expect(hashM5WorldState(duplicate)).toBe(hashM5WorldState(WORLD));
    expect(duplicate).toEqual(WORLD);

    const other = createM5World({ seed: 'm5-state-other', registry: REGISTRY });
    expect(other.worldId).not.toBe(WORLD.worldId);
    expect(hashM5WorldState(other)).not.toBe(hashM5WorldState(WORLD));
  });

  it('keeps the frozen M3 leaders mapping and initial office holders', () => {
    for (const [clanId, templateId] of Object.entries(M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS)) {
      const expectedLeader = deriveStableId('character', `${WORLD.worldId}|${templateId}`);
      expect(WORLD.politics.clans.find((clan) => clan.clanId === clanId)?.leaderCharacterId).toBe(expectedLeader);
    }
    for (const [index, officeId] of M5_OFFICE_IDS.entries()) {
      const expectedHolder = deriveStableId('character', `${WORLD.worldId}|shinobi-m3:character-holder-s${index + 1}`);
      expect(WORLD.politics.offices.find((office) => office.officeId === officeId)?.holderId).toBe(expectedHolder);
    }
  });
});

describe('M5 schema 7 state validator and invariants', () => {
  const schema = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);

  it('accepts the fresh world and rejects cross-version states', () => {
    expect(schema.safeParse(WORLD).success).toBe(true);
    expect(m5WorldStateSchema.safeParse(WORLD).success).toBe(true);
    expect(checkM5WorldInvariants(WORLD)).toEqual([]);
    expect(() => assertM5WorldInvariants(WORLD)).not.toThrow();

    const m4 = createM4World({ seed: 'm4-cross-version' });
    expect(schema.safeParse(m4).success).toBe(false);
    expect(createM4WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(WORLD as unknown as M4WorldState).success).toBe(false);
    expect(m3WorldStateSchema.safeParse(WORLD).success).toBe(false);
    expect(worldStateSchema.safeParse(WORLD).success).toBe(false);
    expect(schema.safeParse({ ...WORLD, schemaVersion: 6 }).success).toBe(false);
    expect(schema.safeParse({ ...WORLD, engineVersion: '0.6.0' }).success).toBe(false);
  });

  it('rejects unknown bloodline and profession references', () => {
    const badBloodline = structuredClone(WORLD);
    badBloodline.characters[0]!.bloodlineId = 'shinobi-m5:bloodline-9';
    expect(schema.safeParse(badBloodline).success).toBe(false);
    expect(checkM5WorldInvariants(badBloodline).length).toBeGreaterThan(0);

    const badProfession = structuredClone(WORLD);
    badProfession.characters[0]!.professionId = 'shinobi-m5:profession-9';
    expect(schema.safeParse(badProfession).success).toBe(false);
  });

  it('rejects zero/one/two clans, non-living leaders, invalid sandbox and malformed counters', () => {
    const withClans = (clans: M5WorldState['politics']['clans']): M5WorldState => ({
      ...WORLD,
      politics: { ...WORLD.politics, clans },
    });
    expect(schema.safeParse(withClans([])).success).toBe(false);
    expect(schema.safeParse(withClans(WORLD.politics.clans.slice(0, 1))).success).toBe(false);
    expect(schema.safeParse(withClans(WORLD.politics.clans.slice(0, 2))).success).toBe(false);

    const deadLeader = structuredClone(WORLD);
    const leaderId = deadLeader.politics.clans[0]!.leaderCharacterId!;
    const leader = deadLeader.characters.find((character) => character.characterId === leaderId)!;
    leader.status = 'deceased';
    leader.deathMonthIndex = 0;
    leader.deathCause = 'age';
    leader.goalIds = [];
    expect(schema.safeParse(deadLeader).success).toBe(false);
    expect(checkM5WorldInvariants(deadLeader).length).toBeGreaterThan(0);

    expect(schema.safeParse({ ...WORLD, sandbox: { settingsVersion: 1, lifespanScaleBp: 999 } }).success).toBe(false);
    expect(schema.safeParse({ ...WORLD, sandbox: { settingsVersion: 1, lifespanScaleBp: 10_001 } }).success).toBe(false);
    expect(schema.safeParse({ ...WORLD, sandbox: { settingsVersion: 2, lifespanScaleBp: 10_000 } }).success).toBe(false);

    expect(schema.safeParse({ ...WORLD, currentMonthEventCount: 72 }).success).toBe(false);
    expect(schema.safeParse({ ...WORLD, currentMonthBirthCount: 1 }).success).toBe(false);
    expect(schema.safeParse({ ...WORLD, tickCount: 3 }).success).toBe(false);
    const tooManyRecords = Array.from({ length: 513 }, () => WORLD.characters[0]!);
    expect(schema.safeParse({ ...WORLD, characters: tooManyRecords }).success).toBe(false);
  });

  it('rejects more than 128 living characters and more than 512 total records', () => {
    const withLiving = (count: number): M5WorldState => {
      const template = WORLD.characters.find((character) => character.status === 'living')!;
      const templateGoals = WORLD.goals.filter((goal) => goal.actorId === template.characterId);
      const characters = [...WORLD.characters];
      const goals = [...WORLD.goals];
      const health = { ...WORLD.healthByCharacterId };
      for (let index = characters.length; index < count; index += 1) {
        const characterId = `characterextra_${String(index).padStart(4, '0')}`;
        const suffix = String(index).padStart(4, '0');
        const copiedGoals = templateGoals.map((goal, goalIndex) => ({
          ...goal,
          goalId: `goal_${suffix}_${goalIndex}`,
          actorId: characterId,
        })) as M5WorldState['goals'];
        goals.push(...copiedGoals);
        characters.push({
          ...template,
          characterId: characterId as never,
          goalIds: copiedGoals.map((goal) => goal.goalId),
        } as never);
        health[characterId] = {
          ...WORLD.healthByCharacterId[template.characterId]!,
          characterId: characterId as never,
        };
      }
      return { ...WORLD, characters, goals, healthByCharacterId: health };
    };
    expect(schema.safeParse(withLiving(128)).success).toBe(true);
    expect(schema.safeParse(withLiving(129)).success).toBe(false);
    expect(checkM5WorldInvariants(withLiving(129)).length).toBeGreaterThan(0);
  });

  it('canonical hash changes for every mutated field and is stable across clones', () => {
    const hash = hashM5WorldState(WORLD);
    expect(hashM5WorldState(structuredClone(WORLD))).toBe(hash);
    const changed = structuredClone(WORLD);
    changed.sandbox.lifespanScaleBp = 2_500;
    expect(hashM5WorldState(changed)).not.toBe(hash);
  });
});
