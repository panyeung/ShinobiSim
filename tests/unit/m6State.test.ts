import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import {
  M5_CLAN_IDS,
  M5_M3_CLAN_IDS,
  M5_SETTLEMENT_IDS,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import * as M6Types from '../../src/simulation/core/m6Types';
import {
  assertM6WorldInvariants,
  checkM6WorldInvariants,
  createM6WorldStateSchema,
  hashM6WorldState,
  m6WorldStateSchema,
} from '../../src/simulation/core/m6State';
import * as Civics from '../../src/simulation/civics/types';

type M6WorldState = M6Types.M6WorldState;
type M6Ref = { kind: (typeof M6Types.M6_ENTITY_KINDS)[number]; id: string };

const REGISTRY = createM5ContentRegistry();
const CURRENCY = 'shinobi-m3:resource-currency';
const FOOD = 'shinobi-m3:resource-food';
const BASE_SEED = 'm6-state-fixture';
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S3 = 'shinobi-m3:settlement-s3';
const S4 = 'shinobi-m3:settlement-s4';
const S5 = 'shinobi-m3:settlement-s5';
const S6 = 'shinobi-m3:settlement-s6';
const P1 = 'shinobi-m1:location-hidden-leaf';
const P2 = 'shinobi-m1:location-river-crossing';
const P3 = 'shinobi-m1:location-training-ground';
const P4 = 'shinobi-m3:province-p4';
const P5 = 'shinobi-m3:province-p5';
const P6 = 'shinobi-m3:province-p6';
const P7 = 'shinobi-m3:province-p7';
const P8 = 'shinobi-m3:province-p8';
const BLUEPRINT = {
  granary: 'shinobi-m6:blueprint-granary',
  workshop: 'shinobi-m6:blueprint-workshop',
  academy: 'shinobi-m6:blueprint-academy',
  archive: 'shinobi-m6:blueprint-archive',
  garrison: 'shinobi-m6:blueprint-garrison',
  council: 'shinobi-m6:blueprint-council',
} as const;
const KNOWLEDGE = Civics.CIVICS_KNOWLEDGE_IDS;
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);
const CLAN_1 = 'shinobi-m3:clan-s1-s3';
const CLAN_2 = 'shinobi-m3:clan-s4-s6';

function canonicalRefs(refs: readonly M6Ref[]): M6Ref[] {
  const byKey = new Map<string, M6Ref>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

const char = (id: string): M6Ref => ({ kind: 'character', id });

function initialCarriers(m5: M5WorldState, clanId: string): string[] {
  const ids = m5.politics.clanMemberships
    .filter((membership) => membership.clanId === clanId && membership.status === 'active')
    .map((membership) => membership.characterId as string)
    .filter((characterId) => m5.characters.some((character) =>
      character.characterId === characterId && character.status === 'living'));
  return [...new Set(ids)].sort(compareStableIds).slice(0, M6Types.M6_MAX_KNOWLEDGE_CARRIERS);
}

function createM6Fixture(seed = BASE_SEED): M6WorldState {
  const m5 = createM5World({ seed, registry: REGISTRY });
  const contentHash = m5.content.hash;
  const worldId = deriveStableId('world', canonicalJson([
    M6Types.M6_ENGINE_VERSION, M6Types.M6_SCHEMA_VERSION, contentHash, seed, 'new',
  ]));
  const controllerId = deriveStableId(
    'player', `${M6Types.M6_ENGINE_VERSION}|${worldId}|controller|${seed}`,
  );
  const markerSequence = m5.eventSequence + 1;
  const leaderByClan = new Map(m5.politics.clans.map((clan) => [clan.clanId, clan.leaderCharacterId]));
  const initialCarriersFor = (index: number) => initialCarriers(m5, M5_M3_CLAN_IDS[index % 2]!);
  const knowledge = KNOWLEDGE.map((knowledgeId, index) => index < 4
    ? {
      knowledgeId,
      status: 'known' as const,
      inventedMonthIndex: 0,
      inventorId: null,
      carrierIds: initialCarriersFor(index),
      archivedInInstitutionId: null,
    }
    : {
      knowledgeId,
      status: 'unknown' as const,
      inventedMonthIndex: null,
      inventorId: null,
      carrierIds: [],
      archivedInInstitutionId: null,
    });
  const nations = [
    {
      nationId: NATION_1,
      capitalSettlementId: S1,
      memberSettlementIds: [S1, S2, S3],
      rulingClanId: CLAN_1,
      legitimacyBP: M6Types.M6_INITIAL_LEGITIMACY_BP,
      lastKnownRulerId: leaderByClan.get(CLAN_1) ?? null,
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    },
    {
      nationId: NATION_2,
      capitalSettlementId: S4,
      memberSettlementIds: [S4, S5, S6],
      rulingClanId: CLAN_2,
      legitimacyBP: M6Types.M6_INITIAL_LEGITIMACY_BP,
      lastKnownRulerId: leaderByClan.get(CLAN_2) ?? null,
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    },
  ];
  const civics: Civics.CivicsState = {
    nextNationSerial: 3,
    nextInstitutionSerial: 1,
    nextWarSerial: 1,
    nextProjectSerial: 1,
    nations,
    villages: [],
    institutions: [],
    knowledge,
    research: [],
    wars: [],
    truces: [],
    casualtiesTotal: 0,
    lastVillageFoundedMonthIndex: null,
    parentCooldowns: [],
  };

  let sequence = m5.eventSequence;
  const nextEnvelope = (type: string, budgetClass: string, commandExecutionId: string | null) => {
    sequence += 1;
    return {
      eventFormatVersion: M6Types.M6_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', sequence),
      monthIndex: 0,
      sequence,
      causalRefs: [] as string[],
      visibility: 'objective' as const,
      budgetClass,
      commandExecutionId,
      type,
    };
  };
  const appended: unknown[] = [M6Types.m6EmittedEventSchema.parse({
    ...nextEnvelope('world_upgraded', 'migration', null),
    participants: [],
    payload: {
      sourceWorldId: m5.worldId,
      sourceEngineVersion: '0.7.0',
      sourceSchemaVersion: 7,
      sourceArchiveFloorSequence: m5.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m5.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M6Types.M6_ENGINE_VERSION,
      targetSchemaVersion: M6Types.M6_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M6Types.M6_CONTENT_PACK_VERSION,
      targetContentHash: contentHash,
      migrationId: 'f'.repeat(64),
    },
  })];
  nations.forEach((nation, index) => {
    appended.push(M6Types.m6EmittedEventSchema.parse({
      ...nextEnvelope('nation_formed', 'initialization', null),
      participants: canonicalRefs([
        { kind: 'nation', id: nation.nationId },
        { kind: 'clan', id: nation.rulingClanId },
        ...nation.memberSettlementIds.map((id) => ({ kind: 'settlement' as const, id })),
      ]),
      payload: {
        nationId: nation.nationId,
        capitalSettlementId: nation.capitalSettlementId,
        rulingClanId: nation.rulingClanId,
        memberSettlementIds: nation.memberSettlementIds,
        reason: 'initial',
      },
    }));
    expect(index).toBeLessThan(2);
  });
  knowledge.slice(0, 4).forEach((entry) => {
    appended.push(M6Types.m6EmittedEventSchema.parse({
      ...nextEnvelope('knowledge_invented', 'initialization', null),
      participants: canonicalRefs([
        { kind: 'knowledge', id: entry.knowledgeId },
        ...entry.carrierIds.map(char),
      ]),
      payload: {
        knowledgeId: entry.knowledgeId,
        origin: 'initial',
        inventorId: null,
        projectId: null,
        carrierIds: entry.carrierIds,
      },
    }));
  });
  const events = [...(m5.events as unknown as unknown[]), ...appended];
  const state = {
    ...m5,
    schemaVersion: M6Types.M6_SCHEMA_VERSION,
    engineVersion: M6Types.M6_ENGINE_VERSION,
    worldId,
    controllerId,
    events,
    eventSequence: sequence,
    worldUpgradedSequence: markerSequence,
    currentMonthEventCount: events.length,
    currentMonthCommandExecutionIds: [...m5.currentMonthCommandExecutionIds],
    civics,
  } as unknown as M6WorldState;
  return state;
}

function freeGovernors(base: M6WorldState): string[] {
  const holders = new Set(base.politics.offices.map((office) => office.holderId));
  const activeClan = new Set(base.politics.clanMemberships
    .filter((membership) => membership.status === 'active')
    .map((membership) => membership.characterId as string));
  return base.characters
    .filter((character) => character.status === 'living'
      && !holders.has(character.characterId)
      && activeClan.has(character.characterId))
    .map((character) => character.characterId as string)
    .sort(compareStableIds);
}

function pushLedger(
  state: M6WorldState,
  entry: {
    monthIndex: number;
    accountId: string;
    resourceId: string;
    delta: number;
    reason: 'production' | 'consumption' | 'public_transfer';
    counterpartyAccountId: string | null;
    contractId: string | null;
    commandExecutionId: string | null;
  },
): void {
  state.economy.ledgerSequence += 1;
  state.economy.ledger.push({
    entryId: formatSequenceId('ledger', state.economy.ledgerSequence),
    ...entry,
  } as never);
}

function settlementAccount(state: M6WorldState, settlementId: string, resourceId: string) {
  const account = state.economy.accounts.find((candidate) =>
    candidate.kind === 'settlement'
    && candidate.settlementId === settlementId
    && candidate.resourceId === resourceId);
  if (!account) throw new Error(`missing account for ${settlementId} ${resourceId}`);
  return account;
}

function addVillage(
  state: M6WorldState,
  spec: {
    provinceId: string;
    governorCharacterId: string;
    parentSettlementId: string;
    nationId: string;
  },
): void {
  const serial = state.civics.villages.length + 1;
  const settlementId = Civics.civicsVillageSettlementId(serial);
  const officeId = Civics.civicsVillageOfficeId(serial);
  const parent = state.economy.settlements.find((entry) => entry.settlementId === spec.parentSettlementId);
  if (!parent) throw new Error('missing parent settlement');
  parent.population -= M6Types.M6_FOUNDING_MIGRANTS;
  state.economy.settlements.push({
    settlementId,
    provinceId: spec.provinceId,
    population: M6Types.M6_FOUNDING_MIGRANTS,
  });
  for (const resourceId of M6Types.M6_RESOURCE_IDS) {
    state.economy.accounts.push({
      kind: 'settlement',
      accountId: deriveStableId('account', `${settlementId}|${resourceId}`),
      settlementId,
      resourceId,
      balance: 0,
    } as never);
  }
  for (const [resourceId, amount] of [[CURRENCY, M6Types.M6_FOUNDING_COST_CURRENCY], [FOOD, M6Types.M6_FOUNDING_COST_FOOD]] as const) {
    const from = settlementAccount(state, spec.parentSettlementId, resourceId);
    const to = settlementAccount(state, settlementId, resourceId);
    from.balance -= amount;
    to.balance += amount;
    pushLedger(state, {
      monthIndex: state.clock.monthIndex,
      accountId: from.accountId,
      resourceId,
      delta: -amount,
      reason: 'public_transfer',
      counterpartyAccountId: to.accountId,
      contractId: null,
      commandExecutionId: null,
    });
    pushLedger(state, {
      monthIndex: state.clock.monthIndex,
      accountId: to.accountId,
      resourceId,
      delta: amount,
      reason: 'public_transfer',
      counterpartyAccountId: from.accountId,
      contractId: null,
      commandExecutionId: null,
    });
  }
  state.politics.offices.push({
    officeId,
    settlementId,
    holderId: spec.governorCharacterId,
    mutuallyExclusiveGroupId: Civics.CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
  } as never);
  state.politics.memberships.push({
    officeId,
    characterId: spec.governorCharacterId,
    status: 'active',
  } as never);
  state.politics.settlementAuthorityById[settlementId] = officeId;
  state.civics.villages.push({
    settlementId,
    serial,
    parentSettlementId: spec.parentSettlementId,
    provinceId: spec.provinceId,
    officeId,
    governorCharacterId: spec.governorCharacterId,
    foundedMonthIndex: state.clock.monthIndex,
  });
  const nation = state.civics.nations.find((entry) => entry.nationId === spec.nationId);
  if (!nation) throw new Error('missing nation');
  nation.memberSettlementIds = [...nation.memberSettlementIds, settlementId].sort(compareStableIds);
}

function addInstitution(
  state: M6WorldState,
  spec: {
    blueprintId: (typeof Civics.CIVICS_BLUEPRINT_IDS)[number];
    settlementId: string;
    holders?: Readonly<Record<string, string | null>>;
    status?: 'active' | 'declining';
  },
): Civics.CivicsInstitution {
  const serial = state.civics.nextInstitutionSerial;
  state.civics.nextInstitutionSerial = serial + 1;
  const roles: Record<string, string | null> = {};
  for (const slotId of Civics.CIVICS_BLUEPRINT_SLOT_IDS[spec.blueprintId]) {
    roles[slotId] = spec.holders?.[slotId] ?? null;
  }
  const institution: Civics.CivicsInstitution = {
    institutionId: formatSequenceId('institution', serial),
    blueprintId: spec.blueprintId,
    settlementId: spec.settlementId,
    status: spec.status ?? 'active',
    foundedMonthIndex: state.clock.monthIndex,
    roles,
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  };
  state.civics.institutions.push(institution);
  return institution;
}

function addProject(
  state: M6WorldState,
  spec: { institutionId: string; knowledgeId: Civics.CivicsKnowledgeId; points?: number },
): Civics.CivicsResearch {
  const serial = state.civics.nextProjectSerial;
  state.civics.nextProjectSerial = serial + 1;
  const project: Civics.CivicsResearch = {
    projectId: formatSequenceId('project', serial),
    institutionId: spec.institutionId,
    knowledgeId: spec.knowledgeId,
    startedMonthIndex: state.clock.monthIndex,
    points: spec.points ?? 0,
    stalledMonths: 0,
    overshootMonths: 0,
  };
  state.civics.research.push(project);
  return project;
}

function addWar(
  state: M6WorldState,
  spec: { aggressorNationId: string; defenderNationId: string; score?: number },
): Civics.CivicsWar {
  const serial = state.civics.nextWarSerial;
  state.civics.nextWarSerial = serial + 1;
  const war: Civics.CivicsWar = {
    warId: formatSequenceId('war', serial),
    aggressorNationId: spec.aggressorNationId,
    defenderNationId: spec.defenderNationId,
    declaredMonthIndex: state.clock.monthIndex,
    score: spec.score ?? 0,
    cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
    vacantMonthsA: 0,
    vacantMonthsD: 0,
  };
  state.civics.wars.push(war);
  return war;
}

function setKnowledgeKnown(
  state: M6WorldState,
  serial: number,
  options: { inventorId?: string | null; carrierIds?: string[] } = {},
): void {
  const entry = state.civics.knowledge[serial - 1]!;
  entry.status = 'known';
  entry.inventedMonthIndex = state.clock.monthIndex;
  entry.inventorId = options.inventorId ?? null;
  entry.carrierIds = options.carrierIds ?? [];
}

const schema = createM6WorldStateSchema();
const BASE = createM6Fixture();
const FREE = freeGovernors(BASE);

function issuesOf(state: M6WorldState): string {
  const parsed = schema.safeParse(state);
  if (parsed.success) return '';
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' | ');
}

function expectValid(state: M6WorldState, label: string): void {
  expect(schema.safeParse(state).success, `${label}: ${issuesOf(state)}`).toBe(true);
}

function expectInvalid(state: M6WorldState, label: string): string {
  const parsed = schema.safeParse(state);
  expect(parsed.success, `${label} should be rejected`).toBe(false);
  return parsed.success ? '' : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' | ');
}

describe('M6 world state fixture, R3 and M5 cross-version rejection', () => {
  it('accepts the fixture and derives identity/hash deterministically', () => {
    expectValid(BASE, 'fixture');
    expect(m6WorldStateSchema.safeParse(BASE).success).toBe(true);
    expect(checkM6WorldInvariants(BASE)).toEqual([]);
    expect(() => assertM6WorldInvariants(BASE)).not.toThrow();
    expect(hashM6WorldState(structuredClone(BASE))).toBe(hashM6WorldState(BASE));
    const mutated = structuredClone(BASE);
    mutated.revision += 1;
    expect(hashM6WorldState(mutated)).not.toBe(hashM6WorldState(BASE));

    const worldId = deriveStableId('world', canonicalJson([
      M6Types.M6_ENGINE_VERSION, M6Types.M6_SCHEMA_VERSION, BASE.content.hash, BASE_SEED, 'new',
    ]));
    expect(BASE.worldId).toBe(worldId);
    expect(BASE.controllerId).toBe(deriveStableId(
      'player', `${M6Types.M6_ENGINE_VERSION}|${BASE.worldId}|controller|${BASE_SEED}`,
    ));
    expect(BASE.schemaVersion).toBe(8);
    expect(BASE.engineVersion).toBe('0.8.0');
    expect(BASE.civics.nations).toHaveLength(2);
    expect(BASE.civics.knowledge).toHaveLength(12);
  });

  it('I-01 rejects mismatched version, world ID and controller ID', () => {
    const badVersion = structuredClone(BASE);
    (badVersion as { schemaVersion: number }).schemaVersion = 7;
    expectInvalid(badVersion, 'schemaVersion 7');

    const badEngine = structuredClone(BASE);
    (badEngine as { engineVersion: string }).engineVersion = '0.7.0';
    expectInvalid(badEngine, 'engineVersion 0.7.0');

    const badWorld = structuredClone(BASE);
    badWorld.worldId = 'world_000000000000' as never;
    expect(issuesOf(badWorld)).toContain('worldId');
    expectInvalid(badWorld, 'worldId');

    const badController = structuredClone(BASE);
    badController.controllerId = 'player_000000000000' as never;
    expectInvalid(badController, 'controllerId');
  });

  it('the frozen M5 validator rejects every M6 world shape (property over seeds)', () => {
    const m5Schema = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
    expect(m5Schema.safeParse(BASE as never).success).toBe(false);
    fc.assert(fc.property(
      fc.constantFrom('m6-cross-seed-1', 'm6-cross-seed-2', 'm6-cross-seed-3', 'm6-cross-seed-4'),
      (seed) => {
        const state = createM6Fixture(seed);
        expect(m5Schema.safeParse(state as never).success).toBe(false);
      },
    ), { seed: 20261217, numRuns: 4 });
  });

  it('R3: frozen reference refinements tolerate 7..10 offices and settlements (property)', () => {
    const capacitySlots = [P1, P2, P3, P4, P5, P6, P7, P7, P8, P8];
    fc.assert(fc.property(
      fc.shuffledSubarray(capacitySlots, { minLength: 1, maxLength: M6Types.M6_MAX_VILLAGES }),
      fc.array(fc.boolean(), { minLength: M6Types.M6_MAX_VILLAGES, maxLength: M6Types.M6_MAX_VILLAGES }),
      (provinces, nationPicks) => {
        const state = structuredClone(BASE);
        provinces.forEach((provinceId, index) => {
          addVillage(state, {
            provinceId,
            parentSettlementId: M5_SETTLEMENT_IDS[index]!,
            governorCharacterId: FREE[index]!,
            nationId: nationPicks[index] ? NATION_1 : NATION_2,
          });
        });
        expect(state.economy.settlements).toHaveLength(6 + provinces.length);
        expect(state.politics.offices).toHaveLength(6 + provinces.length);
        expect(state.civics.villages).toHaveLength(provinces.length);
        expectValid(state, `R3 with ${provinces.length} villages`);
      },
    ), { seed: 20261217, numRuns: 30 });
  });
});

describe('M6 I-02 settlement, village, office and account invariants', () => {
  it('requires the frozen six settlements, 6..10 total, province cap 2 and one office per settlement', () => {
    const tooFew = structuredClone(BASE);
    tooFew.economy.settlements = tooFew.economy.settlements.slice(0, 5) as never;
    expectInvalid(tooFew, '5 settlements');

    const tooMany = structuredClone(BASE);
    tooMany.economy.settlements.push({
      settlementId: 'shinobi-m6:settlement-v9',
      provinceId: P7,
      population: 0,
    } as never);
    expectInvalid(tooMany, '11 settlements schema max');

    const reorderedProvince = structuredClone(BASE);
    reorderedProvince.economy.settlements[0]!.provinceId = P8 as never;
    expectInvalid(reorderedProvince, 'frozen settlement moved province');

    const renamedFrozen = structuredClone(BASE);
    renamedFrozen.economy.settlements[0]!.settlementId = 'shinobi-m6:settlement-v1' as never;
    expectInvalid(renamedFrozen, 'frozen settlement replaced');

    const provinceOverflow = structuredClone(BASE);
    addVillage(provinceOverflow, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    addVillage(provinceOverflow, { provinceId: P7, parentSettlementId: S2, governorCharacterId: FREE[1]!, nationId: NATION_1 });
    expectValid(provinceOverflow, 'two villages in p7');
    addVillage(provinceOverflow, { provinceId: P7, parentSettlementId: S3, governorCharacterId: FREE[2]!, nationId: NATION_1 });
    addVillage(provinceOverflow, { provinceId: P8, parentSettlementId: S4, governorCharacterId: FREE[3]!, nationId: NATION_1 });
    expectInvalid(provinceOverflow, 'three settlements in p7');

    const missingOffice = structuredClone(BASE);
    addVillage(missingOffice, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    missingOffice.politics.offices = missingOffice.politics.offices.filter((office) =>
      office.officeId !== 'shinobi-m6:office-authority-v1') as never;
    expectInvalid(missingOffice, 'village without office');

    const wrongOfficeId = structuredClone(BASE);
    addVillage(wrongOfficeId, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    wrongOfficeId.civics.villages[0]!.officeId = 'shinobi-m6:office-authority-v2' as never;
    expectInvalid(wrongOfficeId, 'village office id mismatch');

    const wrongSettlementId = structuredClone(BASE);
    addVillage(wrongSettlementId, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    wrongSettlementId.civics.villages[0]!.serial = 2;
    expectInvalid(wrongSettlementId, 'village serial mismatch');

    const provinceMismatch = structuredClone(BASE);
    addVillage(provinceMismatch, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    provinceMismatch.economy.settlements.find((entry) => entry.settlementId === 'shinobi-m6:settlement-v1')!.provinceId = P8 as never;
    expectInvalid(provinceMismatch, 'village province mismatch');

    const governorMismatch = structuredClone(BASE);
    addVillage(governorMismatch, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    governorMismatch.civics.villages[0]!.governorCharacterId = FREE[1]!;
    expectInvalid(governorMismatch, 'governor mismatch');

    const selfParent = structuredClone(BASE);
    addVillage(selfParent, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    selfParent.civics.villages[0]!.parentSettlementId = 'shinobi-m6:settlement-v1';
    expectInvalid(selfParent, 'village its own parent');

    const missingAccount = structuredClone(BASE);
    addVillage(missingAccount, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
    missingAccount.economy.accounts = missingAccount.economy.accounts.filter((account) =>
      account.accountId !== deriveStableId('account', 'shinobi-m6:settlement-v1|shinobi-m3:resource-food')) as never;
    expectInvalid(missingAccount, 'village missing account');

    const fourValid = structuredClone(BASE);
    [P7, P8, P1, P2].forEach((provinceId, index) => {
      addVillage(fourValid, {
        provinceId,
        parentSettlementId: M5_SETTLEMENT_IDS[index]!,
        governorCharacterId: FREE[index]!,
        nationId: NATION_1,
      });
    });
    expectValid(fourValid, '10 legal settlements');
  });

  it('rejects a fifth village (serial 5) via the schema bound', () => {
    const state = structuredClone(BASE);
    [P7, P8, P1, P2].forEach((provinceId, index) => {
      addVillage(state, {
        provinceId,
        parentSettlementId: M5_SETTLEMENT_IDS[index]!,
        governorCharacterId: FREE[index]!,
        nationId: NATION_1,
      });
    });
    state.civics.villages[3]!.serial = 5 as never;
    expectInvalid(state, 'village serial 5');
  });
});

describe('M6 I-03 and I-04 conservation invariants', () => {
  it('I-03 keeps total currency at exactly 144 including escrow', () => {
    const total = (state: M6WorldState) => state.economy.accounts
      .filter((account) => account.resourceId === CURRENCY)
      .reduce((sum, account) => sum + account.balance, 0);
    expect(total(BASE)).toBe(144);
    const up = structuredClone(BASE);
    const account = up.economy.accounts.find((entry) => entry.resourceId === CURRENCY)!;
    account.balance += 1;
    up.economy.ledgerCheckpoint.balancesByAccountId[account.accountId] =
      (up.economy.ledgerCheckpoint.balancesByAccountId[account.accountId] ?? 0) + 1;
    expectInvalid(up, 'currency 145');

    const down = structuredClone(BASE);
    const downAccount = down.economy.accounts.find((entry) => entry.resourceId === CURRENCY)!;
    downAccount.balance -= 1;
    down.economy.ledgerCheckpoint.balancesByAccountId[downAccount.accountId] =
      (down.economy.ledgerCheckpoint.balancesByAccountId[downAccount.accountId] ?? 0) - 1;
    expectInvalid(down, 'currency 143');
  });

  it('I-04 keeps sum(population) + casualtiesTotal at exactly 6000 (property)', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 900 }), (delta) => {
      const relocated = structuredClone(BASE);
      relocated.economy.settlements[0]!.population -= delta;
      relocated.economy.settlements[1]!.population += delta;
      expectValid(relocated, `relocated ${delta}`);

      const casualties = structuredClone(BASE);
      casualties.economy.settlements[0]!.population -= delta;
      casualties.civics.casualtiesTotal = delta;
      expectValid(casualties, `casualties ${delta}`);

      if (delta > 0) {
        const broken = structuredClone(BASE);
        broken.economy.settlements[0]!.population -= delta;
        expectInvalid(broken, `population ${delta} lost without casualties`);
        const both = structuredClone(BASE);
        both.economy.settlements[0]!.population -= delta;
        both.civics.casualtiesTotal = delta + 1;
        expectInvalid(both, `casualties ${delta + 1} over-counted`);
      }
    }), { seed: 20261217, numRuns: 30 });
  });
});

describe('M6 I-05 nation invariants', () => {
  it('requires every settlement in exactly one active nation with sorted unique members and a member capital', () => {
    const duplicateMember = structuredClone(BASE);
    duplicateMember.civics.nations[0]!.memberSettlementIds = [S1, S2, S3, S3];
    expectInvalid(duplicateMember, 'duplicate member');

    const unsorted = structuredClone(BASE);
    unsorted.civics.nations[0]!.memberSettlementIds = [S2, S1, S3];
    expectInvalid(unsorted, 'unsorted members');

    const capitalOutside = structuredClone(BASE);
    capitalOutside.civics.nations[0]!.capitalSettlementId = S4 as never;
    expectInvalid(capitalOutside, 'capital not member');

    const unknownClan = structuredClone(BASE);
    unknownClan.civics.nations[0]!.rulingClanId = 'shinobi-m5:clan-1' as never;
    expectValid(unknownClan, 'ruling clan in politics.clans is allowed');
    unknownClan.civics.nations[0]!.rulingClanId = 'shinobi-m9:clan-none' as never;
    expectInvalid(unknownClan, 'unknown ruling clan');

    const unknownMember = structuredClone(BASE);
    unknownMember.civics.nations[0]!.memberSettlementIds = [S1, S2, 'shinobi-m6:settlement-v9'];
    expectInvalid(unknownMember, 'unknown member settlement');

    const orphan = structuredClone(BASE);
    orphan.civics.nations[1]!.memberSettlementIds = [S4, S5];
    expectInvalid(orphan, 'settlement without nation');

    const doubleNation = structuredClone(BASE);
    doubleNation.civics.nations[1]!.memberSettlementIds = [S4, S5, S6, S1];
    expectInvalid(doubleNation, 'settlement in two nations');

    const serialNotBelowCounter = structuredClone(BASE);
    serialNotBelowCounter.civics.nextNationSerial = 2;
    expectInvalid(serialNotBelowCounter, 'nextNationSerial not strictly greater');

    const badId = structuredClone(BASE);
    badId.civics.nations[0]!.nationId = 'nation_x' as never;
    expectInvalid(badId, 'malformed nation id');

    const duplicateId = structuredClone(BASE);
    duplicateId.civics.nations[1]!.nationId = NATION_1 as never;
    expectInvalid(duplicateId, 'duplicate nation id');
  });

  it('rejects removing an arbitrary settlement from its nation (property)', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 5 }), (index) => {
      const state = structuredClone(BASE);
      const settlementId = M5_SETTLEMENT_IDS[index]!;
      for (const nation of state.civics.nations) {
        nation.memberSettlementIds = nation.memberSettlementIds.filter((id) => id !== settlementId);
      }
      expectInvalid(state, `removed ${settlementId}`);
    }), { seed: 20261217, numRuns: 20 });
  });
});

describe('M6 I-06 institution invariants', () => {
  const holderA = (): string => FREE[0]!;
  const holderB = (): string => FREE[1]!;

  it('accepts a valid institution and rejects host, blueprint, uniqueness and role violations', () => {
    const valid = structuredClone(BASE);
    addInstitution(valid, { blueprintId: BLUEPRINT.granary, settlementId: S1, holders: { steward: holderA() } });
    expectValid(valid, 'granary');

    const unknownSettlement = structuredClone(BASE);
    addInstitution(unknownSettlement, { blueprintId: BLUEPRINT.granary, settlementId: 'shinobi-m6:settlement-v9' });
    expectInvalid(unknownSettlement, 'unknown host settlement');

    const unknownBlueprint = structuredClone(BASE);
    addInstitution(unknownBlueprint, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    unknownBlueprint.civics.institutions[0]!.blueprintId = 'shinobi-m6:blueprint-unknown' as never;
    expectInvalid(unknownBlueprint, 'unknown blueprint');

    const duplicate = structuredClone(BASE);
    addInstitution(duplicate, { blueprintId: BLUEPRINT.granary, settlementId: S1, holders: { steward: holderA() } });
    addInstitution(duplicate, { blueprintId: BLUEPRINT.granary, settlementId: S1, holders: { steward: holderB() } });
    expectInvalid(duplicate, 'duplicate settlement blueprint');

    const duplicateName = structuredClone(BASE);
    addInstitution(duplicateName, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    duplicateName.civics.institutions[0]!.institutionId = formatSequenceId('institution', 1);
    duplicateName.civics.institutions.push(structuredClone(duplicateName.civics.institutions[0]!));
    duplicateName.civics.nextInstitutionSerial = 3;
    expectInvalid(duplicateName, 'duplicate institution id');

    const serialCounter = structuredClone(BASE);
    addInstitution(serialCounter, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    serialCounter.civics.nextInstitutionSerial = 1;
    expectInvalid(serialCounter, 'nextInstitutionSerial not strictly greater');

    const unknownRole = structuredClone(BASE);
    addInstitution(unknownRole, { blueprintId: BLUEPRINT.granary, settlementId: S1, holders: { steward: 'character_9999' } });
    expectInvalid(unknownRole, 'unknown role holder');

    const wrongSlots = structuredClone(BASE);
    addInstitution(wrongSlots, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    wrongSlots.civics.institutions[0]!.roles = { steward: null, scholar: null };
    expectInvalid(wrongSlots, 'wrong role slot keys');

    const twoRoles = structuredClone(BASE);
    addInstitution(twoRoles, { blueprintId: BLUEPRINT.granary, settlementId: S1, holders: { steward: holderA() } });
    addInstitution(twoRoles, { blueprintId: BLUEPRINT.workshop, settlementId: S2, holders: { steward: holderA() } });
    expectInvalid(twoRoles, 'character with two institution roles');

    const twoSlotsSameInstitution = structuredClone(BASE);
    addInstitution(twoSlotsSameInstitution, {
      blueprintId: BLUEPRINT.academy,
      settlementId: S1,
      holders: { 'scholar-1': holderA(), 'scholar-2': holderA() },
    });
    expectInvalid(twoSlotsSameInstitution, 'character holding two academy slots');

    const dissolvedState = structuredClone(BASE);
    addInstitution(dissolvedState, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    dissolvedState.civics.institutions[0]!.status = 'dissolved' as never;
    expectInvalid(dissolvedState, 'dissolved institution retained in state');

    const overCap = structuredClone(BASE);
    overCap.civics.institutions = Array.from({ length: 30 }, (_, index) => ({
      institutionId: formatSequenceId('institution', index + 1),
      blueprintId: BLUEPRINT.granary,
      settlementId: S1,
      status: 'active' as const,
      foundedMonthIndex: 0,
      roles: { steward: null },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    }));
    overCap.civics.nextInstitutionSerial = 31;
    expectInvalid(overCap, '31 institutions schema bound');
  });

  it('active institutions require their knowledge unlock, declining ones are exempt', () => {
    const locked = structuredClone(BASE);
    const archive = addInstitution(locked, { blueprintId: BLUEPRINT.archive, settlementId: S1 });
    locked.civics.knowledge[2]!.status = 'unknown';
    locked.civics.knowledge[2]!.inventedMonthIndex = null;
    locked.civics.knowledge[2]!.carrierIds = [];
    expectInvalid(locked, 'active archive locked without knowledge-03');
    archive.status = 'declining';
    expectValid(locked, 'declining archive exempt from unlock');

    const unlocked = structuredClone(BASE);
    addInstitution(unlocked, { blueprintId: BLUEPRINT.archive, settlementId: S1 });
    expectValid(unlocked, 'active archive unlocked by initial knowledge-03');
  });

  it('rejects a second non-dissolved institution for any occupied (settlement, blueprint) pair (property)', () => {
    const blueprints = Object.values(BLUEPRINT);
    fc.assert(fc.property(
      fc.constantFrom(...blueprints),
      fc.constantFrom(S1, S2, S3, S4, S5, S6),
      (blueprintId, settlementId) => {
        const state = structuredClone(BASE);
        addInstitution(state, { blueprintId, settlementId });
        expectValid(state, `first ${blueprintId} at ${settlementId}`);
        addInstitution(state, { blueprintId, settlementId });
        expectInvalid(state, `second ${blueprintId} at ${settlementId}`);
      },
    ), { seed: 20261217, numRuns: 20 });
  });
});

describe('M6 I-07 knowledge invariants', () => {
  it('rejects wrong order, missing/duplicate entries and carrier violations', () => {
    const eleven = structuredClone(BASE);
    eleven.civics.knowledge = eleven.civics.knowledge.slice(0, 11) as never;
    expectInvalid(eleven, '11 knowledge entries');

    const reordered = structuredClone(BASE);
    [reordered.civics.knowledge[0]!, reordered.civics.knowledge[1]!] =
      [reordered.civics.knowledge[1]!, reordered.civics.knowledge[0]!];
    expectInvalid(reordered, 'knowledge order');

    const unsortedCarriers = structuredClone(BASE);
    const carriers = [FREE[2]!, FREE[1]!, FREE[0]!];
    unsortedCarriers.civics.knowledge[0]!.carrierIds = [carriers[0]!, carriers[1]!].sort(compareStableIds).reverse();
    expectInvalid(unsortedCarriers, 'unsorted carriers');

    const duplicateCarrier = structuredClone(BASE);
    duplicateCarrier.civics.knowledge[0]!.carrierIds = [FREE[0]!, FREE[0]!];
    expectInvalid(duplicateCarrier, 'duplicate carriers');

    const nineCarriers = structuredClone(BASE);
    nineCarriers.civics.knowledge[0]!.carrierIds = FREE.slice(0, 9);
    expectInvalid(nineCarriers, 'nine carriers');

    const unknownCarrier = structuredClone(BASE);
    unknownCarrier.civics.knowledge[0]!.carrierIds = ['character_9999'];
    expectInvalid(unknownCarrier, 'unknown carrier');

    const knownNoMonth = structuredClone(BASE);
    knownNoMonth.civics.knowledge[0]!.inventedMonthIndex = null;
    expectInvalid(knownNoMonth, 'known without inventedMonthIndex');

    const knownNonInitialNoInventor = structuredClone(BASE);
    knownNonInitialNoInventor.civics.knowledge[4]!.status = 'known';
    knownNonInitialNoInventor.civics.knowledge[4]!.inventedMonthIndex = 0;
    knownNonInitialNoInventor.civics.knowledge[4]!.inventorId = null;
    expectInvalid(knownNonInitialNoInventor, 'known non-initial without inventor');

    const futureInvented = structuredClone(BASE);
    futureInvented.civics.knowledge[4]!.status = 'known';
    futureInvented.civics.knowledge[4]!.inventedMonthIndex = 5;
    futureInvented.civics.knowledge[4]!.inventorId = FREE[0]!;
    expectInvalid(futureInvented, 'future inventedMonthIndex');

    const unknownWithData = structuredClone(BASE);
    unknownWithData.civics.knowledge[4]!.inventedMonthIndex = 0;
    expectInvalid(unknownWithData, 'unknown with inventedMonthIndex');

    const badInventor = structuredClone(BASE);
    setKnowledgeKnown(badInventor, 5, { inventorId: 'character_9999' });
    expectInvalid(badInventor, 'unknown inventor reference');
  });

  it('checks archive references point at an active archive', () => {
    const archived = structuredClone(BASE);
    const archive = addInstitution(archived, { blueprintId: BLUEPRINT.archive, settlementId: S1 });
    archived.civics.knowledge[2]!.archivedInInstitutionId = archive.institutionId;
    expectValid(archived, 'archived in active archive');

    archive.status = 'declining';
    expectInvalid(archived, 'archived in declining archive');

    const wrongBlueprint = structuredClone(BASE);
    const granary = addInstitution(wrongBlueprint, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    wrongBlueprint.civics.knowledge[2]!.archivedInInstitutionId = granary.institutionId;
    expectInvalid(wrongBlueprint, 'archived in granary');

    const missing = structuredClone(BASE);
    missing.civics.knowledge[2]!.archivedInInstitutionId = formatSequenceId('institution', 9);
    expectInvalid(missing, 'archived in unknown institution');
  });

  it('a known knowledge requires all prerequisites to be known (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
      (flags) => {
        const state = structuredClone(BASE);
        state.civics.knowledge = state.civics.knowledge.map((entry, index) => {
          if (!flags[index]) {
            return {
              ...entry,
              status: 'unknown' as const,
              inventedMonthIndex: null,
              inventorId: null,
              carrierIds: [],
              archivedInInstitutionId: null,
            };
          }
          return {
            ...entry,
            status: 'known' as const,
            inventedMonthIndex: 0,
            inventorId: index < 4 ? null : FREE[0]!,
            carrierIds: [],
            archivedInInstitutionId: null,
          };
        });
        const initialKnown = new Map(Civics.CIVICS_KNOWLEDGE_IDS.map((id, index) => [id, flags[index] === true]));
        const closureOk = Civics.CIVICS_KNOWLEDGE_IDS.every((id, index) =>
          !flags[index]
          || Civics.CIVICS_KNOWLEDGE_PREREQUISITES[id].every((prereqId) => initialKnown.get(prereqId) === true));
        const parsed = schema.safeParse(state);
        expect(parsed.success, `flags=${flags.join(',')}`).toBe(closureOk);
      },
    ), { seed: 20261217, numRuns: 50 });
  });
});

describe('M6 I-08 research invariants', () => {
  it('accepts a valid project and rejects host, slot, knowledge and prerequisite violations', () => {
    const valid = structuredClone(BASE);
    const academy = addInstitution(valid, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(valid, { institutionId: academy.institutionId, knowledgeId: KNOWLEDGE[4]! });
    expectValid(valid, 'valid research project');

    const notAcademy = structuredClone(BASE);
    const granary = addInstitution(notAcademy, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    addProject(notAcademy, { institutionId: granary.institutionId, knowledgeId: KNOWLEDGE[4]! });
    expectInvalid(notAcademy, 'research host not academy');

    const decliningAcademy = structuredClone(BASE);
    const declining = addInstitution(decliningAcademy, {
      blueprintId: BLUEPRINT.academy, settlementId: S1, status: 'declining',
    });
    addProject(decliningAcademy, { institutionId: declining.institutionId, knowledgeId: KNOWLEDGE[4]! });
    expectInvalid(decliningAcademy, 'research host declining');

    const unknownHost = structuredClone(BASE);
    addProject(unknownHost, { institutionId: formatSequenceId('institution', 5), knowledgeId: KNOWLEDGE[4]! });
    expectInvalid(unknownHost, 'research host missing');

    const twoProjectsSameAcademy = structuredClone(BASE);
    const academy2 = addInstitution(twoProjectsSameAcademy, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(twoProjectsSameAcademy, { institutionId: academy2.institutionId, knowledgeId: KNOWLEDGE[4]! });
    addProject(twoProjectsSameAcademy, { institutionId: academy2.institutionId, knowledgeId: KNOWLEDGE[5]! });
    expectInvalid(twoProjectsSameAcademy, 'two projects in one academy');

    const twoProjectsSameKnowledge = structuredClone(BASE);
    const academies = [S1, S2].map((settlementId) =>
      addInstitution(twoProjectsSameKnowledge, { blueprintId: BLUEPRINT.academy, settlementId }));
    addProject(twoProjectsSameKnowledge, { institutionId: academies[0]!.institutionId, knowledgeId: KNOWLEDGE[4]! });
    addProject(twoProjectsSameKnowledge, { institutionId: academies[1]!.institutionId, knowledgeId: KNOWLEDGE[4]! });
    expectInvalid(twoProjectsSameKnowledge, 'two projects for one knowledge');

    const knownKnowledge = structuredClone(BASE);
    const academy3 = addInstitution(knownKnowledge, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(knownKnowledge, { institutionId: academy3.institutionId, knowledgeId: KNOWLEDGE[0]! });
    expectInvalid(knownKnowledge, 'researching already known knowledge');

    const prereqMissing = structuredClone(BASE);
    const academy4 = addInstitution(prereqMissing, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    prereqMissing.civics.knowledge[0]!.status = 'lost';
    prereqMissing.civics.knowledge[0]!.carrierIds = [];
    addProject(prereqMissing, { institutionId: academy4.institutionId, knowledgeId: KNOWLEDGE[4]! });
    expectInvalid(prereqMissing, 'prerequisite lost');

    const lostKnowledge = structuredClone(BASE);
    const academy5 = addInstitution(lostKnowledge, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    lostKnowledge.civics.knowledge[4]!.status = 'lost';
    lostKnowledge.civics.knowledge[4]!.inventedMonthIndex = 0;
    lostKnowledge.civics.knowledge[4]!.inventorId = FREE[0]!;
    addProject(lostKnowledge, { institutionId: academy5.institutionId, knowledgeId: KNOWLEDGE[4]! });
    expectValid(lostKnowledge, 'researching lost knowledge allowed');

    const negativePoints = structuredClone(BASE);
    const academy6 = addInstitution(negativePoints, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(negativePoints, { institutionId: academy6.institutionId, knowledgeId: KNOWLEDGE[4]!, points: -1 });
    expectInvalid(negativePoints, 'negative points');

    const futureStart = structuredClone(BASE);
    const academy7 = addInstitution(futureStart, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(futureStart, { institutionId: academy7.institutionId, knowledgeId: KNOWLEDGE[4]! });
    futureStart.civics.research[0]!.startedMonthIndex = 3;
    expectInvalid(futureStart, 'future project start');

    const serialCounter = structuredClone(BASE);
    const academy8 = addInstitution(serialCounter, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(serialCounter, { institutionId: academy8.institutionId, knowledgeId: KNOWLEDGE[4]! });
    serialCounter.civics.nextProjectSerial = 1;
    expectInvalid(serialCounter, 'nextProjectSerial not strictly greater');
  });
});

describe('M6 I-09 war and truce invariants', () => {
  it('accepts one war per nation and rejects duplicate belligerents, bad scores and stale truces', () => {
    const valid = structuredClone(BASE);
    addWar(valid, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
    expectValid(valid, 'valid war');

    const sameNation = structuredClone(BASE);
    addWar(sameNation, { aggressorNationId: NATION_1, defenderNationId: NATION_1 });
    expectInvalid(sameNation, 'nation at war with itself');

    const unknownNation = structuredClone(BASE);
    addWar(unknownNation, { aggressorNationId: NATION_1, defenderNationId: formatSequenceId('nation', 9) });
    expectInvalid(unknownNation, 'unknown belligerent');

    const threeNations = structuredClone(BASE);
    threeNations.civics.nations[0]!.memberSettlementIds = [S1, S2];
    threeNations.civics.nations.push({
      nationId: formatSequenceId('nation', 3),
      capitalSettlementId: S3,
      memberSettlementIds: [S3],
      rulingClanId: CLAN_1,
      legitimacyBP: 5_000,
      lastKnownRulerId: null,
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    });
    threeNations.civics.nextNationSerial = 4;
    expectValid(threeNations, 'three nations');
    addWar(threeNations, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
    addWar(threeNations, { aggressorNationId: NATION_1, defenderNationId: formatSequenceId('nation', 3) });
    expectInvalid(threeNations, 'nation in two wars');

    const duplicateWar = structuredClone(BASE);
    addWar(duplicateWar, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
    duplicateWar.civics.wars.push(structuredClone(duplicateWar.civics.wars[0]!));
    duplicateWar.civics.nextWarSerial = 3;
    expectInvalid(duplicateWar, 'duplicate war id');

    const serialCounter = structuredClone(BASE);
    addWar(serialCounter, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
    serialCounter.civics.nextWarSerial = 1;
    expectInvalid(serialCounter, 'nextWarSerial not strictly greater');

    const futureDeclared = structuredClone(BASE);
    addWar(futureDeclared, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
    futureDeclared.civics.wars[0]!.declaredMonthIndex = 2;
    expectInvalid(futureDeclared, 'future declaration');

    const truceOk = structuredClone(BASE);
    truceOk.civics.truces.push({ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12 });
    expectValid(truceOk, 'valid truce');

    const truceUnordered = structuredClone(BASE);
    truceUnordered.civics.truces.push({ nationIdLow: NATION_2, nationIdHigh: NATION_1, untilMonthIndex: 12 });
    expectInvalid(truceUnordered, 'reversed truce pair');

    const truceDuplicate = structuredClone(BASE);
    truceDuplicate.civics.truces.push(
      { nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12 },
      { nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 24 },
    );
    expectInvalid(truceDuplicate, 'duplicate truce pair');

    const truceStale = structuredClone(BASE);
    truceStale.civics.truces.push({ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 0 });
    expectInvalid(truceStale, 'truce not in the future');
  });

  it('I-09 keeps |score| <= 3 for arbitrary generated scores', () => {
    fc.assert(fc.property(fc.integer({ min: -10, max: 10 }), (score) => {
      const state = structuredClone(BASE);
      addWar(state, { aggressorNationId: NATION_1, defenderNationId: NATION_2, score });
      const parsed = schema.safeParse(state);
      expect(parsed.success, `score ${score}`).toBe(Math.abs(score) <= M6Types.M6_WAR_SCORE_LIMIT);
    }), { seed: 20261217, numRuns: 31 });
  });

  it('I-09 requires truce untilMonthIndex to be strictly after the current month (property)', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 30 }), (until) => {
      const state = structuredClone(BASE);
      state.civics.truces.push({ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: until });
      const parsed = schema.safeParse(state);
      expect(parsed.success, `until ${until}`).toBe(until > state.clock.monthIndex);
    }), { seed: 20261217, numRuns: 31 });
  });
});

describe('M6 I-10 ledger invariants', () => {
  const accountOf = (state: M6WorldState, settlementId: string, resourceId: string) =>
    settlementAccount(state, settlementId, resourceId);

  function advanceToMonthOne(state: M6WorldState): void {
    state.clock.monthIndex = 1;
    state.tickCount = 1;
    for (const character of state.characters) character.ageMonths += 1;
    state.currentMonthEventCount = 0;
    state.currentMonthBirthCount = 0;
    state.currentMonthCommandExecutionIds = [];
  }

  function appendSyntheticNeutralEntries(state: M6WorldState, monthIndex: number, count: number): void {
    if (count % 2 !== 0) throw new Error('synthetic entries must be even to stay net zero');
    const account = accountOf(state, S1, CURRENCY);
    for (let index = 0; index < count; index += 2) {
      pushLedger(state, {
        monthIndex,
        accountId: account.accountId,
        resourceId: account.resourceId,
        delta: 1,
        reason: 'production',
        counterpartyAccountId: null,
        contractId: null,
        commandExecutionId: null,
      });
      pushLedger(state, {
        monthIndex,
        accountId: account.accountId,
        resourceId: account.resourceId,
        delta: -1,
        reason: 'consumption',
        counterpartyAccountId: null,
        contractId: null,
        commandExecutionId: null,
      });
    }
  }

  it('caps retained ledger detail at 540 events per month (256 at month 0) and 1,080 entries', () => {
    expect(M6Types.M6_LEDGER_MONTHLY_CAP).toBe(540);
    expect(M6Types.M6_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M6Types.M6_LEDGER_RETENTION_TAIL_CAP).toBe(1_080);

    const monthZero = structuredClone(BASE);
    expect(monthZero.economy.ledger).toHaveLength(2);
    appendSyntheticNeutralEntries(monthZero, 0, 254);
    expect(monthZero.economy.ledger).toHaveLength(256);
    expectValid(monthZero, 'month 0 ledger 256');
    appendSyntheticNeutralEntries(monthZero, 0, 2);
    expectInvalid(monthZero, 'month 0 ledger 258');

    const monthOne = structuredClone(BASE);
    advanceToMonthOne(monthOne);
    appendSyntheticNeutralEntries(monthOne, 1, 540);
    expectValid(monthOne, 'month 1 ledger 540');
    appendSyntheticNeutralEntries(monthOne, 1, 2);
    expectInvalid(monthOne, 'month 1 ledger 542');

    const tooLong = structuredClone(BASE);
    tooLong.economy.ledger = Array.from({ length: 1_081 }, (_, index) => ({
      ...BASE.economy.ledger[0]!,
      entryId: formatSequenceId('ledger', index + 1),
    })) as never;
    tooLong.economy.ledgerSequence = 1_081;
    tooLong.economy.ledgerCheckpoint.throughSequence = 0;
    expectInvalid(tooLong, 'ledger schema max 1,080');
  });

  it('rejects new ledger reasons and non-opposite paired transfers', () => {
    const badReason = structuredClone(BASE);
    (badReason.economy.ledger[0] as { reason: string }).reason = 'tax';
    expectInvalid(badReason, 'unknown ledger reason');

    const unpaired = structuredClone(BASE);
    (unpaired.economy.ledger[0] as { counterpartyAccountId: string | null }).counterpartyAccountId = null;
    expectInvalid(unpaired, 'public transfer without counterparty');

    const sameSign = structuredClone(BASE);
    const from = accountOf(sameSign, S1, FOOD);
    const to = accountOf(sameSign, S2, FOOD);
    from.balance += 5;
    to.balance += 5;
    pushLedger(sameSign, {
      monthIndex: 0, accountId: from.accountId, resourceId: FOOD, delta: 5,
      reason: 'public_transfer', counterpartyAccountId: to.accountId, contractId: null, commandExecutionId: null,
    });
    pushLedger(sameSign, {
      monthIndex: 0, accountId: to.accountId, resourceId: FOOD, delta: 5,
      reason: 'public_transfer', counterpartyAccountId: from.accountId, contractId: null, commandExecutionId: null,
    });
    expectInvalid(sameSign, 'transfer pair does not conserve');
  });

  it('rejects every paired public transfer whose two deltas do not conserve (property)', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), (amount) => {
      const valid = structuredClone(BASE);
      const from = accountOf(valid, S1, FOOD);
      const to = accountOf(valid, S2, FOOD);
      from.balance -= amount;
      to.balance += amount;
      pushLedger(valid, {
        monthIndex: 0, accountId: from.accountId, resourceId: FOOD, delta: -amount,
        reason: 'public_transfer', counterpartyAccountId: to.accountId, contractId: null, commandExecutionId: null,
      });
      pushLedger(valid, {
        monthIndex: 0, accountId: to.accountId, resourceId: FOOD, delta: amount,
        reason: 'public_transfer', counterpartyAccountId: from.accountId, contractId: null, commandExecutionId: null,
      });
      expectValid(valid, `conserving transfer ${amount}`);

      const broken = structuredClone(BASE);
      const brokenFrom = accountOf(broken, S1, FOOD);
      const brokenTo = accountOf(broken, S2, FOOD);
      brokenFrom.balance -= amount;
      brokenTo.balance += amount;
      pushLedger(broken, {
        monthIndex: 0, accountId: brokenFrom.accountId, resourceId: FOOD, delta: -amount,
        reason: 'public_transfer', counterpartyAccountId: brokenTo.accountId, contractId: null, commandExecutionId: null,
      });
      pushLedger(broken, {
        monthIndex: 0, accountId: brokenTo.accountId, resourceId: FOOD, delta: amount + 1,
        reason: 'public_transfer', counterpartyAccountId: brokenFrom.accountId, contractId: null, commandExecutionId: null,
      });
      expectInvalid(broken, `non-conserving transfer ${amount}`);
    }), { seed: 20261217, numRuns: 30 });
  });
});

describe('M6 I-11 event boundary, envelope and canonical event rules', () => {
  function appendRulerEvents(state: M6WorldState, targetMonthEventCount: number): void {
    const needed = targetMonthEventCount - state.events.length;
    if (needed < 0) throw new Error('target below current month events');
    const rulerA = FREE[0]!;
    const rulerB = FREE[1]!;
    let sequence = state.eventSequence;
    for (let index = 0; index < needed; index += 1) {
      sequence += 1;
      state.events.push(M6Types.m6EmittedEventSchema.parse({
        eventFormatVersion: M6Types.M6_EVENT_FORMAT_VERSION,
        id: formatSequenceId('evt', sequence),
        monthIndex: 0,
        sequence,
        participants: canonicalRefs([char(rulerA), char(rulerB), { kind: 'nation', id: NATION_1 }]),
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'nation_monthly',
        commandExecutionId: 'command_x',
        type: 'nation_ruler_changed',
        payload: { nationId: NATION_1, previousRulerId: rulerA, rulerId: rulerB },
      }) as never);
    }
    state.eventSequence = sequence;
    state.currentMonthEventCount = state.events.length;
    const commandIds = new Set<string>([...(state.currentMonthCommandExecutionIds as unknown as string[]), 'command_x']);
    state.currentMonthCommandExecutionIds = [...commandIds].sort(compareStableIds) as never;
  }

  it('pins the single v6 world_upgraded marker and rejects mismatched marker payloads', () => {
    const marker = BASE.events[BASE.worldUpgradedSequence - 1] as unknown as {
      type: string;
      eventFormatVersion: number;
      payload: { targetOrigin: string; targetContentHash: string };
    };
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(6);
    for (const event of BASE.events.slice(0, BASE.worldUpgradedSequence - 1)) {
      const format = (event as unknown as { eventFormatVersion?: number }).eventFormatVersion;
      expect(format).toBeLessThan(6);
    }
    for (const event of BASE.events.slice(BASE.worldUpgradedSequence - 1)) {
      expect((event as unknown as { eventFormatVersion: number }).eventFormatVersion).toBe(6);
    }

    const wrongMarker = structuredClone(BASE);
    wrongMarker.worldUpgradedSequence = wrongMarker.worldUpgradedSequence - 1;
    expectInvalid(wrongMarker, 'marker pointing at a pre-marker event');

    const lateMarker = structuredClone(BASE);
    lateMarker.worldUpgradedSequence = lateMarker.worldUpgradedSequence + 1;
    expectInvalid(lateMarker, 'v6 events before the marker');

    const wrongOrigin = structuredClone(BASE);
    (wrongOrigin.events[wrongOrigin.worldUpgradedSequence - 1] as unknown as { payload: { targetOrigin: string } })
      .payload.targetOrigin = `migrated:${'1'.repeat(64)}`;
    expectInvalid(wrongOrigin, 'marker origin mismatch');

    const wrongHash = structuredClone(BASE);
    (wrongHash.events[wrongHash.worldUpgradedSequence - 1] as unknown as { payload: { targetContentHash: string } })
      .payload.targetContentHash = `sha256:${'9'.repeat(64)}`;
    expectInvalid(wrongHash, 'marker content hash mismatch');

    const downgradedMarker = structuredClone(BASE);
    (downgradedMarker.events[downgradedMarker.worldUpgradedSequence - 1] as unknown as { eventFormatVersion: number })
      .eventFormatVersion = 5;
    expectInvalid(downgradedMarker, 'marker downgraded to v5');
  });

  it('enforces the month-0 envelope at exactly 838 events and rejects 839', () => {
    expect(M6Types.M6_MONTH_ZERO_ENVELOPE).toBe(838);
    const atEnvelope = structuredClone(BASE);
    appendRulerEvents(atEnvelope, M6Types.M6_MONTH_ZERO_ENVELOPE);
    expect(atEnvelope.currentMonthEventCount).toBe(838);
    expectValid(atEnvelope, 'month-0 envelope 838');

    const overEnvelope = structuredClone(BASE);
    appendRulerEvents(overEnvelope, M6Types.M6_MONTH_ZERO_ENVELOPE + 1);
    const issues = expectInvalid(overEnvelope, 'month-0 envelope 839');
    expect(issues).toContain('currentMonthEventCount');
  });

  it('rejects a month event count above the 2,050 hard cap via the schema', () => {
    const state = structuredClone(BASE);
    state.currentMonthEventCount = M6Types.M6_MONTH_EVENT_CAP + 1;
    expect(M6Types.m6WorldStateObjectSchema.safeParse(state).success).toBe(false);
  });
});

describe('M6 I-12 sequence counters and civics strict schema', () => {
  it('requires each sequence counter to be strictly greater than the largest observed serial', () => {
    const fixture = structuredClone(BASE);
    const academy = addInstitution(fixture, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
    addProject(fixture, { institutionId: academy.institutionId, knowledgeId: KNOWLEDGE[4]! });
    addWar(fixture, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
    expectValid(fixture, 'fixture with institution, project and war');

    const counterCases: Array<[keyof M6WorldState['civics'], number, number]> = [
      ['nextNationSerial', 2, 3],
      ['nextInstitutionSerial', 1, 2],
      ['nextWarSerial', 1, 2],
      ['nextProjectSerial', 1, 2],
    ];
    for (const [counter, maxSerial, validValue] of counterCases) {
      const atMax = structuredClone(fixture);
      (atMax.civics as unknown as Record<string, number>)[counter as string] = maxSerial;
      expectInvalid(atMax, `${String(counter)} equal to max serial`);

      const valid = structuredClone(fixture);
      (valid.civics as unknown as Record<string, number>)[counter as string] = validValue + 7;
      expectValid(valid, `${String(counter)} greater than max serial`);
    }

    fc.assert(fc.property(
      fc.constantFrom('nextNationSerial', 'nextInstitutionSerial', 'nextWarSerial', 'nextProjectSerial'),
      fc.integer({ min: 1, max: 20 }),
      (counter, extra) => {
        const state = structuredClone(fixture);
        const maxSerial = counter === 'nextNationSerial' ? 2 : 1;
        (state.civics as unknown as Record<string, number>)[counter] = maxSerial + extra;
        expectValid(state, `${counter} +${extra}`);
      },
    ), { seed: 20261217, numRuns: 30 });
  });

  it('civics schema rejects missing fields, extra fields and out-of-range values', () => {
    const cases: Array<[string, (state: M6WorldState) => void]> = [
      ['missing civics field', (state) => { delete (state.civics as unknown as Record<string, unknown>).casualtiesTotal; }],
      ['extra civics field', (state) => { (state.civics as unknown as Record<string, unknown>).unexpected = 1; }],
      ['extra nation field', (state) => { (state.civics.nations[0] as unknown as Record<string, unknown>).unexpected = 1; }],
      ['missing nation field', (state) => { delete (state.civics.nations[0] as unknown as Record<string, unknown>).legitimacyBP; }],
      ['extra village field', (state) => {
        addVillage(state, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
        (state.civics.villages[0] as unknown as Record<string, unknown>).unexpected = 1;
      }],
      ['extra institution field', (state) => {
        addInstitution(state, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
        (state.civics.institutions[0] as unknown as Record<string, unknown>).unexpected = 1;
      }],
      ['extra knowledge field', (state) => { (state.civics.knowledge[0] as unknown as Record<string, unknown>).unexpected = 1; }],
      ['extra research field', (state) => {
        const academy = addInstitution(state, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
        addProject(state, { institutionId: academy.institutionId, knowledgeId: KNOWLEDGE[4]! });
        (state.civics.research[0] as unknown as Record<string, unknown>).unexpected = 1;
      }],
      ['extra war field', (state) => {
        addWar(state, { aggressorNationId: NATION_1, defenderNationId: NATION_2 });
        (state.civics.wars[0] as unknown as Record<string, unknown>).unexpected = 1;
      }],
      ['extra truce field', (state) => {
        state.civics.truces.push({ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12 });
        (state.civics.truces[0] as unknown as Record<string, unknown>).unexpected = 1;
      }],
      ['extra parent cooldown field', (state) => {
        state.civics.parentCooldowns.push({ settlementId: S1, untilMonthIndex: 12 });
        (state.civics.parentCooldowns[0] as unknown as Record<string, unknown>).unexpected = 1;
      }],
      ['missing civics object', (state) => { delete (state as unknown as Record<string, unknown>).civics; }],
      ['extra world state field', (state) => { (state as unknown as Record<string, unknown>).unexpected = 1; }],
      ['nextNationSerial zero', (state) => { state.civics.nextNationSerial = 0; }],
      ['nextNationSerial above 1e9', (state) => { state.civics.nextNationSerial = 1_000_000_001; }],
      ['legitimacyBP above 10000', (state) => { state.civics.nations[0]!.legitimacyBP = 10_001; }],
      ['legitimacyBP negative', (state) => { state.civics.nations[0]!.legitimacyBP = -1; }],
      ['negative vacantMonths', (state) => { state.civics.nations[0]!.vacantMonths = -1; }],
      ['negative casualtiesTotal', (state) => { state.civics.casualtiesTotal = -1; }],
      ['negative unpaidMonths', (state) => {
        addInstitution(state, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
        state.civics.institutions[0]!.unpaidMonths = -1;
      }],
      ['negative research points', (state) => {
        const academy = addInstitution(state, { blueprintId: BLUEPRINT.academy, settlementId: S1 });
        addProject(state, { institutionId: academy.institutionId, knowledgeId: KNOWLEDGE[4]!, points: -1 });
      }],
      ['village serial zero', (state) => {
        addVillage(state, { provinceId: P7, parentSettlementId: S1, governorCharacterId: FREE[0]!, nationId: NATION_1 });
        state.civics.villages[0]!.serial = 0;
      }],
      ['knowledge status unknown', (state) => { state.civics.knowledge[0]!.status = 'maybe' as never; }],
      ['unknown knowledge status with invented data', (state) => {
        state.civics.knowledge[4]!.inventedMonthIndex = 0;
      }],
      ['too many parent cooldowns', (state) => {
        state.civics.parentCooldowns = Array.from({ length: 11 }, (_, index) => ({
          settlementId: M5_SETTLEMENT_IDS[index % 6]!,
          untilMonthIndex: 12,
        }));
      }],
      ['too many truces', (state) => {
        state.civics.truces = Array.from({ length: 17 }, () => ({
          nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12,
        }));
      }],
      ['too many wars', (state) => {
        state.civics.wars = Array.from({ length: 5 }, (_, index) => ({
          ...addWar(state, { aggressorNationId: NATION_1, defenderNationId: NATION_2 }),
          warId: formatSequenceId('war', index + 1),
        }));
      }],
      ['too many nations', (state) => {
        state.civics.nations = Array.from({ length: 9 }, (_, index) => ({
          ...state.civics.nations[0]!,
          nationId: formatSequenceId('nation', index + 1),
        }));
      }],
      ['too many villages', (state) => {
        state.civics.villages = Array.from({ length: 5 }, (_, index) => ({
          settlementId: Civics.civicsVillageSettlementId(index + 1),
          serial: index + 1,
          parentSettlementId: S1,
          provinceId: P7,
          officeId: Civics.civicsVillageOfficeId(index + 1),
          governorCharacterId: FREE[0]!,
          foundedMonthIndex: 0,
        }));
      }],
      ['too many knowledge carriers', (state) => { state.civics.knowledge[0]!.carrierIds = FREE.slice(0, 9); }],
    ];
    for (const [label, mutate] of cases) {
      const state = structuredClone(BASE);
      mutate(state);
      expectInvalid(state, label);
    }
  });

  it('civics rejects an institution status of dissolved in persisted state', () => {
    const state = structuredClone(BASE);
    addInstitution(state, { blueprintId: BLUEPRINT.granary, settlementId: S1 });
    state.civics.institutions[0]!.status = 'dissolved' as never;
    expectInvalid(state, 'dissolved persisted');
  });
});

const FRESH_CLAN_MESSAGE = 'A fresh M6 world must keep exactly the 4 frozen M5 clan IDs';
const MIGRATED_CLAN_MESSAGE = 'A migrated M6 world must keep exactly the 2 frozen M3 clan IDs or the 4 frozen M5 clan IDs';

function toMigratedFixture(base: M6WorldState): M6WorldState {
  const migrated = structuredClone(base);
  const marker = migrated.events.find((event) => event.sequence === migrated.worldUpgradedSequence) as unknown as {
    payload: { migrationId: string; targetOrigin: string };
  };
  const origin = `migrated:${marker.payload.migrationId}` as M6WorldState['origin'];
  migrated.origin = origin;
  migrated.worldId = deriveStableId('world', canonicalJson([
    migrated.engineVersion, migrated.schemaVersion, migrated.content.hash, migrated.seed, origin,
  ])) as M6WorldState['worldId'];
  migrated.controllerId = deriveStableId(
    'player', `${migrated.engineVersion}|${migrated.worldId}|controller|${migrated.seed}`,
  ) as M6WorldState['controllerId'];
  marker.payload.targetOrigin = origin;
  return migrated;
}

const MIGRATED_BASE = toMigratedFixture(BASE);
const CLAN_LEADER_BY_ID = new Map(BASE.politics.clans.map((clan) => [clan.clanId, clan.leaderCharacterId]));

function stateWithClans(origin: 'new' | 'migrated', clanIds: readonly string[]): M6WorldState {
  const base = origin === 'new' ? BASE : MIGRATED_BASE;
  const state = structuredClone(base);
  const clanSet = new Set(clanIds);
  state.politics.clans = clanIds.map((clanId) => ({
    clanId,
    leaderCharacterId: CLAN_LEADER_BY_ID.get(clanId) ?? null,
  })) as never;
  state.politics.clanMemberships = base.politics.clanMemberships
    .filter((membership) => clanSet.has(membership.clanId))
    .map((membership) => structuredClone(membership)) as never;
  const sorted = [...clanIds].sort(compareStableIds);
  if (sorted.length > 0) {
    const fallbackClanId = sorted[0]!;
    for (const nation of state.civics.nations) {
      if (!clanSet.has(nation.rulingClanId)) nation.rulingClanId = fallbackClanId as never;
    }
  }
  return state;
}

describe('M6 clan refinement contract across origin and clan multisets', () => {
  it('keeps migrated 4-M5 and 2-M3 clans valid while rejecting 3-clan, mixed, duplicate, prototype-key and new+2-M3 sets', () => {
    expect(MIGRATED_BASE.origin.startsWith('migrated:')).toBe(true);
    expect(MIGRATED_BASE.politics.clans).toHaveLength(4);
    expect(MIGRATED_BASE.politics.clans.map((clan) => clan.clanId).sort(compareStableIds))
      .toEqual([...M5_CLAN_IDS].sort(compareStableIds));
    expect(MIGRATED_BASE.politics.clans.every((clan) => clan.leaderCharacterId !== null)).toBe(true);
    expectValid(MIGRATED_BASE, 'migrated baseline with 4 M5 clans');

    expectValid(stateWithClans('migrated', M5_CLAN_IDS), 'migrated + 4 M5 clans');
    expectValid(stateWithClans('migrated', M5_M3_CLAN_IDS), 'migrated + 2 M3 clans');
    expectValid(stateWithClans('new', M5_CLAN_IDS), 'new + 4 M5 clans');

    const cases: Array<[string, 'new' | 'migrated', readonly string[], string]> = [
      ['migrated + 3 M5 clans', 'migrated', M5_CLAN_IDS.slice(0, 3), MIGRATED_CLAN_MESSAGE],
      ['migrated + mixed 2 clans', 'migrated', ['shinobi-m3:clan-s1-s3', 'shinobi-m5:clan-1'], MIGRATED_CLAN_MESSAGE],
      ['migrated + duplicate clan IDs', 'migrated', ['shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s1-s3'], MIGRATED_CLAN_MESSAGE],
      ['migrated + toString clan ID', 'migrated', ['shinobi-m3:clan-s1-s3', 'toString'], MIGRATED_CLAN_MESSAGE],
      ['new + 2 M3 clans', 'new', M5_M3_CLAN_IDS, FRESH_CLAN_MESSAGE],
    ];
    for (const [label, origin, clanIds, message] of cases) {
      const state = stateWithClans(origin, clanIds);
      const issues = expectInvalid(state, label);
      expect(issues, label).toContain(`politics.clans: ${message}`);
    }
  });

  it('property: accepts a clan multiset iff it matches the origin contract (fast-check, non-vacuous)', () => {
    const protoKeys = ['toString', 'constructor', '__proto__'] as const;
    const extras = ['shinobi-m5:clan-3', ...protoKeys] as const;
    const pickId = fc.constantFrom(...M5_CLAN_IDS, ...extras);
    const originArb = fc.constantFrom<'new' | 'migrated'>('new', 'migrated');
    const shuffled = (pool: readonly string[], size: number) =>
      fc.shuffledSubarray([...pool], { minLength: size, maxLength: size });
    const inputArb = fc.oneof(
      fc.tuple(originArb, shuffled(M5_CLAN_IDS, 4)),
      fc.tuple(originArb, shuffled(M5_M3_CLAN_IDS, 2)),
      fc.tuple(originArb, shuffled(['shinobi-m3:clan-s1-s3', 'shinobi-m5:clan-1'], 2)),
      fc.tuple(originArb, shuffled(M5_CLAN_IDS, 3)),
      fc.tuple(originArb, fc.tuple(pickId, fc.array(pickId, { maxLength: 3 }))
        .map(([first, rest]) => [first, first, ...rest].slice(0, 4))),
      fc.tuple(originArb, fc.array(fc.constantFrom(...protoKeys), { minLength: 2, maxLength: 4 })),
      fc.tuple(originArb, fc.array(pickId, { minLength: 1, maxLength: 1 })),
      fc.tuple(originArb, fc.array(pickId, { minLength: 5, maxLength: 5 })),
      fc.tuple(originArb, fc.array(fc.oneof(pickId, fc.string({ minLength: 1, maxLength: 20 })), {
        minLength: 0,
        maxLength: 5,
      })),
    );
    const hits = {
      acceptedNew4M5: 0,
      acceptedMigrated4M5: 0,
      acceptedMigrated2M3: 0,
      rejectedMigrated3: 0,
      rejectedMixed2: 0,
      rejectedDuplicate: 0,
      rejectedSize1: 0,
      rejectedSize5: 0,
      rejectedUnknown: 0,
      rejectedPrototypeKey: 0,
      rejectedNew2M3: 0,
    };

    fc.assert(fc.property(inputArb, ([origin, clanIds]) => {
      const sorted = [...clanIds].sort(compareStableIds);
      const isExact = (expected: readonly string[]) => {
        const wanted = [...expected].sort(compareStableIds);
        return sorted.length === wanted.length && sorted.every((id, index) => id === wanted[index]);
      };
      const isM5 = isExact(M5_CLAN_IDS);
      const isM3 = isExact(M5_M3_CLAN_IDS);
      const expectedAccept = (origin === 'new' && isM5)
        || (origin === 'migrated' && (isM3 || isM5));
      const state = stateWithClans(origin, clanIds);
      const parsed = schema.safeParse(state);
      const detail = parsed.success
        ? ''
        : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' | ');
      expect(parsed.success, `origin=${origin} clans=${clanIds.join(',')} issues=${detail}`).toBe(expectedAccept);

      if (!expectedAccept && clanIds.length >= 2 && clanIds.length <= 4) {
        const expectedMessage = origin === 'new' ? FRESH_CLAN_MESSAGE : MIGRATED_CLAN_MESSAGE;
        const hasClanIssue = !parsed.success && parsed.error.issues.some((issue) =>
          issue.path.join('.') === 'politics.clans' && issue.message === expectedMessage);
        expect(hasClanIssue, `origin=${origin} clans=${clanIds.join(',')} issues=${detail}`).toBe(true);
      }

      if (origin === 'new' && isM5) hits.acceptedNew4M5 += 1;
      if (origin === 'migrated' && isM5) hits.acceptedMigrated4M5 += 1;
      if (origin === 'migrated' && isM3) hits.acceptedMigrated2M3 += 1;
      if (origin === 'new' && isM3) hits.rejectedNew2M3 += 1;
      if (origin === 'migrated' && clanIds.length === 3 && new Set(clanIds).size === 3
        && sorted.every((id) => (M5_CLAN_IDS as readonly string[]).includes(id))) {
        hits.rejectedMigrated3 += 1;
      }
      if (isExact(['shinobi-m3:clan-s1-s3', 'shinobi-m5:clan-1'])) hits.rejectedMixed2 += 1;
      if (new Set(clanIds).size < clanIds.length) hits.rejectedDuplicate += 1;
      if (clanIds.length === 1) hits.rejectedSize1 += 1;
      if (clanIds.length === 5) hits.rejectedSize5 += 1;
      if (clanIds.length >= 2 && clanIds.length <= 4 && new Set(clanIds).size === clanIds.length
        && clanIds.some((id) => !(M5_CLAN_IDS as readonly string[]).includes(id))) {
        hits.rejectedUnknown += 1;
      }
      if (clanIds.some((id) => (protoKeys as readonly string[]).includes(id))) hits.rejectedPrototypeKey += 1;
    }), { seed: 20261217, numRuns: 400 });

    for (const [category, count] of Object.entries(hits)) {
      expect(count, `category ${category} must be generated at least once`).toBeGreaterThan(0);
    }
  });
});
