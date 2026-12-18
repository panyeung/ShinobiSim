import { describe, expect, it } from 'vitest';

import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
} from '../../../src/simulation/civics/types';
import {
  M6_CONTENT_RULES,
  m6Content,
} from '../../../src/simulation/core/m6Content';
import { M6_MAX_INSTITUTIONS } from '../../../src/simulation/core/m6Types';
import { formatSequenceId } from '../../../src/simulation/core/ids';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  CIVICS_RESOURCE_IDS,
  resolveInstitutionEconomyMonth,
  type CivicsAccountProjection,
  type CivicsInstitutionEconomyInput,
} from '../../../src/simulation/civics/economyEffects';
import {
  foundInstitution,
  resolveInstitutionEmergence,
  resolveInstitutionMonthly,
  type CivicsCharacterProjection,
  type CivicsInstitutionBlueprintContent,
  type CivicsInstitutionEventDraft,
  type CivicsInstitutionRuleConfig,
  type CivicsNationProjection,
  type CivicsOfficeHolderProjection,
  type CivicsRngSource,
  type CivicsSettlementProjection,
} from '../../../src/simulation/civics/institutions';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints();
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries();
const RULES: CivicsInstitutionRuleConfig = {
  emergenceBP: M6_CONTENT_RULES.emergenceBP,
  maxNpcInstitutionFoundingsPerMonth: M6_CONTENT_RULES.maxNpcInstitutionFoundingsPerMonth,
  adultAgeMonths: M6_CONTENT_RULES.adultAgeMonths,
  maxInstitutions: M6_MAX_INSTITUTIONS,
  unpaidMonthsToDecline: M6_CONTENT_RULES.blueprintLifecycle.unpaidMonthsToDecline,
  vacantMonthsToDissolve: M6_CONTENT_RULES.blueprintLifecycle.vacantMonthsToDissolve,
  decliningMonthsToDissolve: M6_CONTENT_RULES.blueprintLifecycle.decliningMonthsToDissolve,
};
const FOOD = CIVICS_RESOURCE_IDS.food;
const MATERIALS = CIVICS_RESOURCE_IDS.materials;
const CURRENCY = CIVICS_RESOURCE_IDS.currency;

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
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);

const BLUEPRINT = {
  granary: 'shinobi-m6:blueprint-granary',
  workshop: 'shinobi-m6:blueprint-workshop',
  academy: 'shinobi-m6:blueprint-academy',
  archive: 'shinobi-m6:blueprint-archive',
  garrison: 'shinobi-m6:blueprint-garrison',
  council: 'shinobi-m6:blueprint-council',
} as const satisfies Record<string, CivicsBlueprintId>;

const KNOWN_03 = 'shinobi-m6:knowledge-03' as const;
const KNOWN_01 = 'shinobi-m6:knowledge-01' as const;
const KNOWN_05 = 'shinobi-m6:knowledge-05' as const;

const SETTLEMENT_PROVINCES: readonly { readonly settlementId: string; readonly provinceId: string; readonly nationId: string }[] = [
  { settlementId: S1, provinceId: P1, nationId: NATION_1 },
  { settlementId: S2, provinceId: P2, nationId: NATION_1 },
  { settlementId: S3, provinceId: P3, nationId: NATION_1 },
  { settlementId: S4, provinceId: P4, nationId: NATION_2 },
  { settlementId: S5, provinceId: P5, nationId: NATION_2 },
  { settlementId: S6, provinceId: P6, nationId: NATION_2 },
];

function fixtureSettlements(): CivicsSettlementProjection[] {
  return SETTLEMENT_PROVINCES.map((entry) => ({ ...entry }));
}

function fixtureNations(): CivicsNationProjection[] {
  return [
    { nationId: NATION_1, capitalSettlementId: S1, legitimacyBP: 6000, atWar: false },
    { nationId: NATION_2, capitalSettlementId: S4, legitimacyBP: 6000, atWar: false },
  ];
}

function fixtureCharacters(): CivicsCharacterProjection[] {
  return SETTLEMENT_PROVINCES.flatMap((entry, index) =>
    [1, 2, 3].map((n) => ({
      characterId: `character-${index * 3 + n}`,
      alive: true,
      ageMonths: 300,
      locationId: entry.provinceId,
      imprisoned: false,
    })),
  );
}

function officeHolderIdFor(settlementId: string): string {
  const index = SETTLEMENT_PROVINCES.findIndex((entry) => entry.settlementId === settlementId);
  if (index < 0) throw new Error(`No fixture settlement ${settlementId}`);
  return `character-${index * 3 + 1}`;
}

function fixtureOfficeHolders(): CivicsOfficeHolderProjection[] {
  return SETTLEMENT_PROVINCES.map((entry) => ({
    settlementId: entry.settlementId,
    holderCharacterId: officeHolderIdFor(entry.settlementId),
  }));
}

function fixtureAccounts(overrides: Readonly<Record<string, number>> = {}): CivicsAccountProjection[] {
  return SETTLEMENT_PROVINCES.flatMap((entry) => [
    { settlementId: entry.settlementId, resourceId: FOOD as typeof FOOD, balance: overrides[`${entry.settlementId}|food`] ?? 100 },
    { settlementId: entry.settlementId, resourceId: MATERIALS as typeof MATERIALS, balance: overrides[`${entry.settlementId}|materials`] ?? 100 },
    { settlementId: entry.settlementId, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
  ]);
}

function fixtureKnowledge(known: readonly CivicsKnowledgeId[] = CIVICS_INITIAL_KNOWLEDGE_IDS): CivicsKnowledge[] {
  const knownSet = new Set<string>(known);
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => ({
    knowledgeId,
    status: knownSet.has(knowledgeId) ? 'known' : 'unknown',
    inventedMonthIndex: knownSet.has(knowledgeId) ? 0 : null,
    inventorId: knownSet.has(knowledgeId) ? 'character-1' : null,
    carrierIds: [],
    archivedInInstitutionId: null,
  } satisfies CivicsKnowledge));
}

interface FixtureWorld {
  readonly settlements: CivicsSettlementProjection[];
  readonly nations: CivicsNationProjection[];
  readonly characters: CivicsCharacterProjection[];
  readonly officeHolders: CivicsOfficeHolderProjection[];
  readonly accounts: CivicsAccountProjection[];
  readonly knowledge: CivicsKnowledge[];
}

function fixtureWorld(overrides: Partial<FixtureWorld> = {}): FixtureWorld {
  return {
    settlements: fixtureSettlements(),
    nations: fixtureNations(),
    characters: fixtureCharacters(),
    officeHolders: fixtureOfficeHolders(),
    accounts: fixtureAccounts(),
    knowledge: fixtureKnowledge(),
    ...overrides,
  };
}

function blueprintRecord(blueprintId: CivicsBlueprintId): CivicsInstitutionBlueprintContent {
  const record = BLUEPRINTS.find((entry) => entry.blueprintId === blueprintId);
  if (!record) throw new Error(`Missing blueprint ${blueprintId}`);
  return record;
}

function makeInstitution(
  blueprintId: CivicsBlueprintId,
  settlementId: string,
  overrides: Partial<CivicsInstitution> = {},
  serial = 1,
): CivicsInstitution {
  const blueprint = blueprintRecord(blueprintId);
  const roles = Object.fromEntries(blueprint.roleSlots.map((slotId) => [slotId, null])) as Record<string, string | null>;
  return {
    institutionId: formatSequenceId('institution', serial),
    blueprintId,
    settlementId,
    status: 'active',
    foundedMonthIndex: 0,
    roles,
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
    ...overrides,
  };
}

function makeRng(values: readonly number[] = [0], onDraw?: (stream: string, maxExclusive: number) => void): CivicsRngSource {
  let cursor = 0;
  return {
    nextInt(stream, maxExclusive) {
      onDraw?.(stream, maxExclusive);
      const value = values[Math.min(cursor, values.length - 1)] ?? 0;
      cursor += 1;
      return value;
    },
  };
}

function statusEventsOf(events: readonly CivicsInstitutionEventDraft[]) {
  return events.filter((event) => event.type === 'institution_status_changed');
}

function roleEventsOf(events: readonly CivicsInstitutionEventDraft[]) {
  return events.filter((event) => event.type === 'institution_role_changed');
}

function applyConsumption(
  accounts: readonly CivicsAccountProjection[],
  operations: readonly { readonly settlementId: string; readonly resourceId: string; readonly amount: number; readonly kind: string }[],
): CivicsAccountProjection[] {
  return accounts.map((account) => {
    const spent = operations
      .filter((op) => op.kind === 'consumption' && op.settlementId === account.settlementId && op.resourceId === account.resourceId)
      .reduce((sum, op) => sum + op.amount, 0);
    return { ...account, balance: account.balance - spent };
  });
}

describe('institutions: frozen blueprint instantiation and authority', () => {
  it('founds a granary: deterministic cost, active instance and steward assignment', () => {
    const world = fixtureWorld();
    const result = foundInstitution({
      monthIndex: 3,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: {
        settlementId: S1,
        blueprintId: BLUEPRINT.granary,
        founderCharacterId: officeHolderIdFor(S1),
        trigger: 'player',
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.patch.nextInstitutionSerial).toBe(2);
    expect(result.patch.institutions).toHaveLength(1);
    expect(result.patch.institutions[0]).toEqual({
      institutionId: formatSequenceId('institution', 1),
      blueprintId: BLUEPRINT.granary,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 3,
      roles: { steward: 'character-1' },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    expect(result.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 10 },
    ]);
    expect(result.events).toEqual([
      {
        type: 'institution_founded',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          blueprintId: BLUEPRINT.granary,
          settlementId: S1,
          founderCharacterId: 'character-1',
          trigger: 'player',
          cost: { food: 10, materials: 0 },
        },
      },
      {
        type: 'institution_role_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          slotId: 'steward',
          previousHolderId: null,
          holderId: 'character-1',
          reason: 'assigned',
        },
      },
    ]);

    const after = applyConsumption(world.accounts, result.economy);
    expect(after.find((account) => account.settlementId === S1 && account.resourceId === FOOD)?.balance).toBe(90);
  });

  it('fills academy scholar-1 then scholar-2 in stable slot order with the smallest eligible candidates', () => {
    const world = fixtureWorld();
    const result = foundInstitution({
      monthIndex: 0,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: {
        settlementId: S1,
        blueprintId: BLUEPRINT.academy,
        founderCharacterId: 'character-1',
        trigger: 'player',
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.institutions[0]?.roles).toEqual({
      'scholar-1': 'character-1',
      'scholar-2': 'character-2',
    });
    expect(result.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 8 },
      { kind: 'consumption', settlementId: S1, resourceId: MATERIALS, amount: 4 },
    ]);
    expect(roleEventsOf(result.events)).toEqual([
      {
        type: 'institution_role_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          slotId: 'scholar-1',
          previousHolderId: null,
          holderId: 'character-1',
          reason: 'assigned',
        },
      },
      {
        type: 'institution_role_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          slotId: 'scholar-2',
          previousHolderId: null,
          holderId: 'character-2',
          reason: 'assigned',
        },
      },
    ]);
  });

  it('rejects duplicate settlement+blueprint, missing/unlocked knowledge, cap and stock', () => {
    const world = fixtureWorld();
    const base = {
      monthIndex: 1,
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: RULES,
      controlledCharacterId: null,
    } as const;

    const duplicate = foundInstitution({
      ...base,
      institutions: [makeInstitution(BLUEPRINT.granary, S1)],
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'player' },
    });
    expect(duplicate).toEqual({ ok: false, code: 'INSTITUTION_EXISTS' });

    const deadFounder = foundInstitution({
      ...base,
      institutions: [],
      characters: world.characters.map((character) => character.characterId === 'character-1' ? { ...character, alive: false } : character),
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'player' },
    });
    expect(deadFounder).toEqual({ ok: false, code: 'FOUNDER_UNAUTHORIZED' });

    const notOfficeHolder = foundInstitution({
      ...base,
      institutions: [],
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-2', trigger: 'player' },
    });
    expect(notOfficeHolder).toEqual({ ok: false, code: 'FOUNDER_UNAUTHORIZED' });

    const locked = foundInstitution({
      ...base,
      institutions: [],
      knowledge: fixtureKnowledge(['shinobi-m6:knowledge-01', 'shinobi-m6:knowledge-02', 'shinobi-m6:knowledge-04']),
      request: { settlementId: S1, blueprintId: BLUEPRINT.archive, founderCharacterId: 'character-1', trigger: 'player' },
    });
    expect(locked).toEqual({ ok: false, code: 'BLUEPRINT_LOCKED' });

    const unlocked = foundInstitution({
      ...base,
      institutions: [],
      request: { settlementId: S1, blueprintId: BLUEPRINT.archive, founderCharacterId: 'character-1', trigger: 'player' },
    });
    expect(unlocked.ok).toBe(true);

    const broke = foundInstitution({
      ...base,
      institutions: [],
      accounts: fixtureAccounts({ [`${S1}|food`]: 9 }),
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'player' },
    });
    expect(broke).toEqual({ ok: false, code: 'INSUFFICIENT_STOCK' });

    const fullInstitutions: CivicsInstitution[] = [];
    let serial = 1;
    outer: for (const settlement of SETTLEMENT_PROVINCES) {
      for (const blueprintId of CIVICS_BLUEPRINT_IDS) {
        if (fullInstitutions.length === M6_MAX_INSTITUTIONS) break outer;
        fullInstitutions.push(makeInstitution(blueprintId, settlement.settlementId, {}, serial));
        serial += 1;
      }
    }
    expect(fullInstitutions).toHaveLength(M6_MAX_INSTITUTIONS);
    const full = foundInstitution({
      ...base,
      institutions: fullInstitutions,
      nextInstitutionSerial: serial,
      request: { settlementId: S6, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-16', trigger: 'player' },
    });
    expect(full).toEqual({ ok: false, code: 'INSTITUTION_CAP' });
  });

  it('player founding skips demand and probability while emergence enforces both and draws once', () => {
    const world = fixtureWorld();
    const workshopAtBrokeProvince = fixtureWorld({
      accounts: fixtureAccounts({ [`${S1}|materials`]: 100, [`${S1}|food`]: 100 }),
    });
    const player = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: workshopAtBrokeProvince.knowledge,
      settlements: workshopAtBrokeProvince.settlements,
      nations: workshopAtBrokeProvince.nations,
      characters: workshopAtBrokeProvince.characters,
      officeHolders: workshopAtBrokeProvince.officeHolders,
      accounts: workshopAtBrokeProvince.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.workshop, founderCharacterId: 'character-1', trigger: 'player' },
    });
    expect(player.ok).toBe(true);

    const draws: string[] = [];
    const rng = makeRng([0], (stream, maxExclusive) => {
      draws.push(`${stream}:${maxExclusive}`);
    });
    const demoted = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.workshop, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng,
    });
    expect(demoted).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });
    expect(draws).toEqual([]);

    const lowFood = fixtureWorld({ accounts: fixtureAccounts({ [`${S1}|food`]: 39 }) });
    const demandFail = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: lowFood.knowledge,
      settlements: lowFood.settlements,
      nations: lowFood.nations,
      characters: lowFood.characters,
      officeHolders: lowFood.officeHolders,
      accounts: lowFood.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(demandFail).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });

    const atBoundary = fixtureWorld({ accounts: fixtureAccounts({ [`${S1}|food`]: 40 }) });
    const successDraws: string[] = [];
    const success = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: atBoundary.knowledge,
      settlements: atBoundary.settlements,
      nations: atBoundary.nations,
      characters: atBoundary.characters,
      officeHolders: atBoundary.officeHolders,
      accounts: atBoundary.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([1499], (stream, maxExclusive) => successDraws.push(`${stream}:${maxExclusive}`)),
    });
    expect(success.ok).toBe(true);
    expect(successDraws).toEqual([`${M6_RNG_STREAMS.institution}:10000`]);

    const justFails = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: atBoundary.knowledge,
      settlements: atBoundary.settlements,
      nations: atBoundary.nations,
      characters: atBoundary.characters,
      officeHolders: atBoundary.officeHolders,
      accounts: atBoundary.accounts,
      rules: RULES,
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([1500]),
    });
    expect(justFails).toEqual({ ok: false, code: 'PROBABILITY_GATE' });

    const controlled = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: atBoundary.knowledge,
      settlements: atBoundary.settlements,
      nations: atBoundary.nations,
      characters: atBoundary.characters,
      officeHolders: atBoundary.officeHolders,
      accounts: atBoundary.accounts,
      rules: RULES,
      controlledCharacterId: 'character-1',
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(controlled).toEqual({ ok: false, code: 'FOUNDER_UNAUTHORIZED' });
  });
});

describe('institutions: role cleanup, refill and lifecycle transitions', () => {
  it('replaces a dead holder in one event with reason assigned and stable-smallest candidate', () => {
    const world = fixtureWorld();
    const institution = makeInstitution(BLUEPRINT.granary, S1, { roles: { steward: 'character-2' } });
    const characters = world.characters.map((character) => character.characterId === 'character-2'
      ? { ...character, alive: false }
      : character);
    const result = resolveInstitutionMonthly({
      institutions: [institution],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters,
      rules: RULES,
    });
    expect(result.patch.institutions[0]?.roles).toEqual({ steward: 'character-1' });
    expect(roleEventsOf(result.events)).toEqual([
      {
        type: 'institution_role_changed',
        payload: {
          institutionId: institution.institutionId,
          slotId: 'steward',
          previousHolderId: 'character-2',
          holderId: 'character-1',
          reason: 'assigned',
        },
      },
    ]);
  });

  it('emits holder_died / holder_unavailable when no replacement exists', () => {
    const world = fixtureWorld();
    const deadInstitution = makeInstitution(BLUEPRINT.granary, S1, { roles: { steward: 'character-2' } });
    const deadResult = resolveInstitutionMonthly({
      institutions: [deadInstitution],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [
        { characterId: 'character-2', alive: false, ageMonths: 300, locationId: P1, imprisoned: false },
        { characterId: 'character-9', alive: true, ageMonths: 300, locationId: P2, imprisoned: false },
      ],
      rules: RULES,
    });
    expect(roleEventsOf(deadResult.events)).toEqual([
      {
        type: 'institution_role_changed',
        payload: {
          institutionId: deadInstitution.institutionId,
          slotId: 'steward',
          previousHolderId: 'character-2',
          holderId: null,
          reason: 'holder_died',
        },
      },
    ]);

    const unavailableInstitution = makeInstitution(BLUEPRINT.granary, S1, { roles: { steward: 'character-2' } });
    const unavailableResult = resolveInstitutionMonthly({
      institutions: [unavailableInstitution],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [
        { characterId: 'character-2', alive: true, ageMonths: 300, locationId: P1, imprisoned: true },
        { characterId: 'character-9', alive: true, ageMonths: 300, locationId: P2, imprisoned: false },
      ],
      rules: RULES,
    });
    expect(roleEventsOf(unavailableResult.events)).toEqual([
      {
        type: 'institution_role_changed',
        payload: {
          institutionId: unavailableInstitution.institutionId,
          slotId: 'steward',
          previousHolderId: 'character-2',
          holderId: null,
          reason: 'holder_unavailable',
        },
      },
    ]);
  });

  it('applies the exact 3 unpaid / 12 declining / 6 vacant boundaries', () => {
    const world = fixtureWorld({ characters: [] });
    const aliveCharacter: CivicsCharacterProjection[] = [
      { characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false },
    ];

    const staysActive = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, { unpaidMonths: 2, roles: { steward: 'character-1' } })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: aliveCharacter,
      rules: RULES,
    });
    expect(statusEventsOf(staysActive.events)).toEqual([]);
    expect(staysActive.patch.institutions[0]?.status).toBe('active');

    const declines = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, { unpaidMonths: 3, roles: { steward: 'character-1' } })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [{ characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false }],
      rules: RULES,
    });
    expect(statusEventsOf(declines.events)).toEqual([
      {
        type: 'institution_status_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          from: 'active',
          to: 'declining',
          reason: 'upkeep_unpaid',
        },
      },
    ]);
    expect(declines.patch.institutions[0]?.status).toBe('declining');
    expect(declines.patch.institutions[0]?.decliningMonths).toBe(0);

    const recovers = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, {
        status: 'declining',
        unpaidMonths: 0,
        decliningMonths: 7,
        roles: { steward: 'character-1' },
      })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [{ characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false }],
      rules: RULES,
    });
    expect(statusEventsOf(recovers.events)).toEqual([
      {
        type: 'institution_status_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          from: 'declining',
          to: 'active',
          reason: 'recovered',
        },
      },
    ]);
    expect(recovers.patch.institutions[0]?.decliningMonths).toBe(0);

    const declineCountdown = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, {
        status: 'declining',
        unpaidMonths: 1,
        decliningMonths: 10,
        roles: { steward: 'character-1' },
      })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [{ characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false }],
      rules: RULES,
    });
    expect(declineCountdown.patch.institutions).toHaveLength(1);
    expect(declineCountdown.patch.institutions[0]?.decliningMonths).toBe(11);

    const timeout = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, {
        status: 'declining',
        unpaidMonths: 1,
        decliningMonths: 11,
        roles: { steward: 'character-1' },
      })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [{ characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false }],
      rules: RULES,
    });
    expect(timeout.patch.institutions).toEqual([]);
    expect(statusEventsOf(timeout.events)).toEqual([
      {
        type: 'institution_status_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          from: 'declining',
          to: 'dissolved',
          reason: 'decline_timeout',
        },
      },
    ]);

    const stillVacant = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, { vacantMonths: 4, roles: { steward: null } })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [],
      rules: RULES,
    });
    expect(stillVacant.patch.institutions[0]?.vacantMonths).toBe(5);
    expect(statusEventsOf(stillVacant.events)).toEqual([]);

    const vacantDissolve = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, { vacantMonths: 5, roles: { steward: null } })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [],
      rules: RULES,
    });
    expect(vacantDissolve.patch.institutions).toEqual([]);
    expect(statusEventsOf(vacantDissolve.events)).toEqual([
      {
        type: 'institution_status_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          from: 'active',
          to: 'dissolved',
          reason: 'roles_vacant',
        },
      },
    ]);

    const vacancyBeatsTimeout = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, {
        status: 'declining',
        unpaidMonths: 1,
        decliningMonths: 11,
        vacantMonths: 5,
        roles: { steward: null },
      })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      characters: [],
      rules: RULES,
    });
    expect(statusEventsOf(vacancyBeatsTimeout.events)).toEqual([
      {
        type: 'institution_status_changed',
        payload: {
          institutionId: formatSequenceId('institution', 1),
          from: 'declining',
          to: 'dissolved',
          reason: 'roles_vacant',
        },
      },
    ]);
  });

  it('requires blueprint knowledge for recovery and resets vacancy when a holder is refilled', () => {
    const noKnowledge = fixtureKnowledge(['shinobi-m6:knowledge-01', 'shinobi-m6:knowledge-02', 'shinobi-m6:knowledge-04']);
    const archive = makeInstitution(BLUEPRINT.archive, S1, {
      status: 'declining',
      unpaidMonths: 0,
      decliningMonths: 0,
      roles: { keeper: 'character-1' },
    });
    const blocked = resolveInstitutionMonthly({
      institutions: [archive],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: noKnowledge,
      settlements: fixtureSettlements(),
      characters: fixtureCharacters(),
      rules: RULES,
    });
    expect(blocked.patch.institutions[0]?.status).toBe('declining');
    expect(blocked.patch.institutions[0]?.decliningMonths).toBe(1);
    expect(statusEventsOf(blocked.events)).toEqual([]);

    const refilled = resolveInstitutionMonthly({
      institutions: [makeInstitution(BLUEPRINT.granary, S1, { vacantMonths: 3, roles: { steward: null } })],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: fixtureKnowledge(),
      settlements: fixtureSettlements(),
      characters: fixtureCharacters(),
      rules: RULES,
    });
    expect(refilled.patch.institutions[0]?.roles).toEqual({ steward: 'character-1' });
    expect(refilled.patch.institutions[0]?.vacantMonths).toBe(0);
  });
});

describe('economy effects: merged production/upkeep and knowledge bonuses', () => {
  function economyInput(overrides: Partial<CivicsInstitutionEconomyInput> = {}): CivicsInstitutionEconomyInput {
    return {
      institutions: [],
      blueprints: BLUEPRINTS,
      knowledgeState: fixtureKnowledge(),
      knowledgeEntries: KNOWLEDGE_ENTRIES,
      accounts: fixtureAccounts(),
      ...overrides,
    };
  }

  it('merges production bonuses and upkeep consumption per (settlement, resource)', () => {
    const world = fixtureWorld();
    const institutions = [
      makeInstitution(BLUEPRINT.granary, S1, {}, 1),
      makeInstitution(BLUEPRINT.workshop, S1, {}, 2),
    ];
    const result = resolveInstitutionEconomyMonth(economyInput({
      institutions,
      knowledgeState: world.knowledge,
      accounts: world.accounts,
    }));
    expect(result.economy).toEqual([
      { kind: 'production', settlementId: S1, resourceId: FOOD, amount: 4 },
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 2 },
      { kind: 'production', settlementId: S1, resourceId: MATERIALS, amount: 3 },
    ]);
    expect(result.events).toEqual([]);
    expect(result.patch.institutions.map((inst) => inst.unpaidMonths)).toEqual([0, 0]);
  });

  it('applies knowledge resource bonuses only when known and the matching institution is active', () => {
    const allKnown = fixtureKnowledge([...CIVICS_INITIAL_KNOWLEDGE_IDS, KNOWN_05]);
    const activeGranary = makeInstitution(BLUEPRINT.granary, S1, {}, 1);
    const activeResult = resolveInstitutionEconomyMonth(economyInput({
      institutions: [activeGranary],
      knowledgeState: allKnown,
    }));
    expect(activeResult.economy).toEqual([
      { kind: 'production', settlementId: S1, resourceId: FOOD, amount: 6 },
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 1 },
    ]);

    const unknownResult = resolveInstitutionEconomyMonth(economyInput({
      institutions: [activeGranary],
      knowledgeState: fixtureKnowledge([KNOWN_03]),
    }));
    expect(unknownResult.economy).toEqual([
      { kind: 'production', settlementId: S1, resourceId: FOOD, amount: 3 },
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 1 },
    ]);

    const declining = makeInstitution(BLUEPRINT.granary, S1, { status: 'declining' }, 1);
    const decliningResult = resolveInstitutionEconomyMonth(economyInput({
      institutions: [declining],
      knowledgeState: allKnown,
    }));
    expect(decliningResult.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 1 },
    ]);

    const workshopWithGranaryKnowledge = resolveInstitutionEconomyMonth(economyInput({
      institutions: [makeInstitution(BLUEPRINT.workshop, S1, {}, 1)],
      knowledgeState: fixtureKnowledge([KNOWN_01, KNOWN_03]),
    }));
    expect(workshopWithGranaryKnowledge.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 1 },
      { kind: 'production', settlementId: S1, resourceId: MATERIALS, amount: 2 },
    ]);
  });

  it('marks unpaid without partial deduction when the host cannot pay upkeep', () => {
    const result = resolveInstitutionEconomyMonth(economyInput({
      institutions: [makeInstitution(BLUEPRINT.garrison, S1, { unpaidMonths: 2 }, 1)],
      accounts: fixtureAccounts({ [`${S1}|food`]: 1 }),
    }));
    expect(result.economy.filter((op) => op.kind === 'consumption')).toEqual([]);
    expect(result.patch.institutions[0]?.unpaidMonths).toBe(3);
  });

  it('orders settlements/resources deterministically and does not mutate frozen input', () => {
    const world = fixtureWorld();
    const institutions = [
      makeInstitution(BLUEPRINT.workshop, S2, {}, 2),
      makeInstitution(BLUEPRINT.granary, S1, {}, 1),
    ];
    const input = economyInput({ institutions, knowledgeState: world.knowledge });
    const frozenInstitutions = institutions.map((inst) => Object.freeze({ ...inst, roles: Object.freeze({ ...inst.roles }) }));
    const frozenInput: CivicsInstitutionEconomyInput = {
      ...input,
      institutions: Object.freeze(frozenInstitutions) as readonly CivicsInstitution[],
      knowledgeState: Object.freeze(world.knowledge.map((entry) => Object.freeze({ ...entry }))) as readonly CivicsKnowledge[],
      accounts: Object.freeze(world.accounts.map((entry) => Object.freeze({ ...entry }))) as readonly CivicsAccountProjection[],
    };
    const first = resolveInstitutionEconomyMonth(frozenInput);
    const second = resolveInstitutionEconomyMonth(frozenInput);
    expect(first).toEqual(second);
    expect(first.economy).toEqual([
      { kind: 'production', settlementId: S1, resourceId: FOOD, amount: 4 },
      { kind: 'consumption', settlementId: S1, resourceId: FOOD, amount: 1 },
      { kind: 'consumption', settlementId: S2, resourceId: FOOD, amount: 1 },
      { kind: 'production', settlementId: S2, resourceId: MATERIALS, amount: 3 },
    ]);
  });
});

describe('emergence: monthly NPC founding through injected RNG stream', () => {
  it('founds at most two per month in stable settlement+blueprint order and stops drawing at the cap', () => {
    const syntheticBlueprints: CivicsInstitutionBlueprintContent[] = BLUEPRINTS.map((blueprint) => ({
      ...blueprint,
      emergence: { kind: 'host_food_at_least', minimumFood: 0 },
      requiredKnowledgeId: null,
    }));
    const world = fixtureWorld();
    const draws: string[] = [];
    const result = resolveInstitutionEmergence({
      monthIndex: 4,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: syntheticBlueprints,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      rng: makeRng([0], (stream, maxExclusive) => draws.push(`${stream}:${maxExclusive}`)),
    });
    const founded = result.events.filter((event) => event.type === 'institution_founded');
    expect(founded).toHaveLength(2);
    expect(result.patch.institutions).toHaveLength(2);
    expect(result.patch.nextInstitutionSerial).toBe(3);
    expect(founded.map((event) => event.type === 'institution_founded' ? [event.payload.settlementId, event.payload.blueprintId] : null))
      .toEqual([
        [S1, 'shinobi-m6:blueprint-academy'],
        [S1, 'shinobi-m6:blueprint-archive'],
      ]);
    expect(draws).toEqual([`${M6_RNG_STREAMS.institution}:10000`, `${M6_RNG_STREAMS.institution}:10000`]);
    expect(result.economy.filter((op) => op.kind === 'consumption').length).toBeGreaterThan(0);
  });

  it('enforces council capital+legitimacy and archive active-academy+low-carrier demand', () => {
    const world = fixtureWorld({
      nations: fixtureNations().map((nation) => nation.nationId === NATION_1 ? { ...nation, legitimacyBP: 4999 } : nation),
    });
    const rng = makeRng([0]);
    const councilAtCapital = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.council, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng,
    });
    expect(councilAtCapital.ok).toBe(true);

    const councilNonCapital = foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S2, blueprintId: BLUEPRINT.council, founderCharacterId: 'character-4', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(councilNonCapital).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });

    const academy = makeInstitution(BLUEPRINT.academy, S1, {}, 1);
    const archive = foundInstitution({
      monthIndex: 1,
      institutions: [academy],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.archive, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(archive.ok).toBe(true);

    const highCarrierKnowledge = fixtureKnowledge().map((entry) => entry.status === 'known'
      ? { ...entry, carrierIds: ['character-1', 'character-2', 'character-3'] }
      : entry);
    const archiveBlocked = foundInstitution({
      monthIndex: 1,
      institutions: [academy],
      nextInstitutionSerial: 2,
      blueprints: BLUEPRINTS,
      knowledge: highCarrierKnowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.archive, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(archiveBlocked).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });
  });

  it('enforces granary food, workshop materials<=2, garrison war-or-low-legitimacy and academy scholar/material thresholds', () => {
    const world = fixtureWorld();
    const withAccounts = (overrides: Readonly<Record<string, number>>) => fixtureWorld({ accounts: fixtureAccounts(overrides) });

    const granaryAt = (food: number) => foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: withAccounts({ [`${S1}|food`]: food }).accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(granaryAt(39)).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });
    expect(granaryAt(40).ok).toBe(true);

    const workshopAt = (materials: number) => foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: withAccounts({ [`${S1}|materials`]: materials }).accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.workshop, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(workshopAt(2).ok).toBe(true);
    expect(workshopAt(3)).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });

    const garrisonAt = (legitimacyBP: number, atWar: boolean) => foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: fixtureNations().map((nation) => nation.nationId === NATION_1 ? { ...nation, legitimacyBP, atWar } : nation),
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.garrison, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(garrisonAt(4000, false)).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });
    expect(garrisonAt(3999, false).ok).toBe(true);
    expect(garrisonAt(9000, true).ok).toBe(true);

    const academyCharacters: CivicsCharacterProjection[] = [
      { characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false },
      { characterId: 'character-4', alive: true, ageMonths: 300, locationId: P2, imprisoned: false },
    ];
    const academyAt = (materials: number, characters: CivicsCharacterProjection[]) => foundInstitution({
      monthIndex: 1,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: BLUEPRINTS,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters,
      officeHolders: world.officeHolders,
      accounts: withAccounts({ [`${S1}|materials`]: materials }).accounts,
      rules: { ...RULES, emergenceBP: 10000 },
      controlledCharacterId: null,
      request: { settlementId: S1, blueprintId: BLUEPRINT.academy, founderCharacterId: 'character-1', trigger: 'emergence' },
      rng: makeRng([0]),
    });
    expect(academyAt(3, fixtureCharacters())).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });
    expect(academyAt(4, academyCharacters)).toEqual({ ok: false, code: 'DEMAND_NOT_MET' });
    expect(academyAt(4, fixtureCharacters()).ok).toBe(true);
  });

  it('is deterministic for the same seed and only draws from the m6_institution stream', () => {
    const syntheticBlueprints: CivicsInstitutionBlueprintContent[] = BLUEPRINTS.map((blueprint) => ({
      ...blueprint,
      emergence: { kind: 'host_food_at_least', minimumFood: 0 },
      requiredKnowledgeId: null,
    }));
    const world = fixtureWorld();
    const drawnStreams = new Set<string>();
    const makeInput = () => ({
      monthIndex: 2,
      institutions: [],
      nextInstitutionSerial: 1,
      blueprints: syntheticBlueprints,
      knowledge: world.knowledge,
      settlements: world.settlements,
      nations: world.nations,
      characters: world.characters,
      officeHolders: world.officeHolders,
      accounts: world.accounts,
      rules: { ...RULES, emergenceBP: 5000 },
      controlledCharacterId: null,
      rng: makeRng([0, 1500, 4999, 5000, 9000], (stream) => drawnStreams.add(stream)),
    });
    const first = resolveInstitutionEmergence(makeInput());
    const second = resolveInstitutionEmergence(makeInput());
    expect(first).toEqual(second);
    expect(drawnStreams).toEqual(new Set([M6_RNG_STREAMS.institution]));
  });
});
