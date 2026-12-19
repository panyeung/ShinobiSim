import { describe, expect, it } from 'vitest';

import {
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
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
import { RngStreams } from '../../../src/simulation/core/rng';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  CIVICS_RESOURCE_IDS,
  type CivicsAccountProjection,
} from '../../../src/simulation/civics/economyEffects';
import {
  resolveInstitutionEmergence,
  type CivicsCharacterProjection,
  type CivicsInstitutionRuleConfig,
  type CivicsNationProjection,
  type CivicsOfficeHolderProjection,
  type CivicsRngSource,
  type CivicsSettlementProjection,
} from '../../../src/simulation/civics/institutions';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints();
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries();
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
const SEEDS = ['m6-emerge-1', 'm6-emerge-2', 'm6-emerge-3'] as const;
const SAMPLES_PER_SEED = 200;
const MAX_MONTHS = 120;

function baseRules(emergenceBP: number): CivicsInstitutionRuleConfig {
  return {
    emergenceBP,
    maxNpcInstitutionFoundingsPerMonth: M6_CONTENT_RULES.maxNpcInstitutionFoundingsPerMonth,
    adultAgeMonths: M6_CONTENT_RULES.adultAgeMonths,
    maxInstitutions: M6_MAX_INSTITUTIONS,
    unpaidMonthsToDecline: M6_CONTENT_RULES.blueprintLifecycle.unpaidMonthsToDecline,
    vacantMonthsToDissolve: M6_CONTENT_RULES.blueprintLifecycle.vacantMonthsToDissolve,
    decliningMonthsToDissolve: M6_CONTENT_RULES.blueprintLifecycle.decliningMonthsToDissolve,
  };
}

function knowledgeState(known: readonly CivicsKnowledgeId[] = CIVICS_INITIAL_KNOWLEDGE_IDS): CivicsKnowledge[] {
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

interface Scenario {
  readonly settlements: readonly CivicsSettlementProjection[];
  readonly nations: readonly CivicsNationProjection[];
  readonly characters: readonly CivicsCharacterProjection[];
  readonly officeHolders: readonly CivicsOfficeHolderProjection[];
  readonly accounts: readonly CivicsAccountProjection[];
  readonly knowledge: readonly CivicsKnowledge[];
}

function singleCandidateScenario(): Scenario {
  const settlements: CivicsSettlementProjection[] = [
    { settlementId: S1, provinceId: P1, nationId: NATION_1 },
  ];
  return {
    settlements,
    nations: [{ nationId: NATION_1, capitalSettlementId: S1, legitimacyBP: 6000, atWar: false }],
    characters: [{ characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false }],
    officeHolders: [{ settlementId: S1, holderCharacterId: 'character-1' }],
    accounts: [
      { settlementId: S1, resourceId: FOOD as typeof FOOD, balance: 100 },
      { settlementId: S1, resourceId: MATERIALS as typeof MATERIALS, balance: 100 },
      { settlementId: S1, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
    ],
    knowledge: knowledgeState(),
  };
}

function sixSettlementScenario(): Scenario {
  const settlements: CivicsSettlementProjection[] = [
    { settlementId: S1, provinceId: P1, nationId: NATION_1 },
    { settlementId: S2, provinceId: P2, nationId: NATION_1 },
    { settlementId: S3, provinceId: P3, nationId: NATION_1 },
    { settlementId: S4, provinceId: P4, nationId: NATION_2 },
    { settlementId: S5, provinceId: P5, nationId: NATION_2 },
    { settlementId: S6, provinceId: P6, nationId: NATION_2 },
  ];
  const characters: CivicsCharacterProjection[] = [];
  const officeHolders: CivicsOfficeHolderProjection[] = [];
  const accounts: CivicsAccountProjection[] = [];
  settlements.forEach((settlement, index) => {
    for (let n = 1; n <= 3; n += 1) {
      characters.push({
        characterId: `character-${index * 3 + n}`,
        alive: true,
        ageMonths: 300,
        locationId: settlement.provinceId,
        imprisoned: false,
      });
    }
    officeHolders.push({ settlementId: settlement.settlementId, holderCharacterId: `character-${index * 3 + 1}` });
    accounts.push({ settlementId: settlement.settlementId, resourceId: FOOD as typeof FOOD, balance: 42 });
    accounts.push({ settlementId: settlement.settlementId, resourceId: MATERIALS as typeof MATERIALS, balance: 6 });
    accounts.push({ settlementId: settlement.settlementId, resourceId: CURRENCY as typeof CURRENCY, balance: 0 });
  });
  return {
    settlements,
    nations: [
      { nationId: NATION_1, capitalSettlementId: S1, legitimacyBP: 6000, atWar: false },
      { nationId: NATION_2, capitalSettlementId: S4, legitimacyBP: 6000, atWar: false },
    ],
    characters,
    officeHolders,
    accounts,
    knowledge: knowledgeState(),
  };
}

function firstEmergenceMonth(scenario: Scenario, rules: CivicsInstitutionRuleConfig, rng: CivicsRngSource): number | null {
  let institutions: CivicsInstitution[] = [];
  let nextInstitutionSerial = 1;
  for (let month = 1; month <= MAX_MONTHS; month += 1) {
    const result = resolveInstitutionEmergence({
      monthIndex: month,
      institutions,
      nextInstitutionSerial,
      blueprints: BLUEPRINTS,
      knowledge: scenario.knowledge,
      settlements: scenario.settlements,
      nations: scenario.nations,
      characters: scenario.characters,
      officeHolders: scenario.officeHolders,
      accounts: scenario.accounts,
      rules,
      controlledCharacterId: null,
      rng,
    });
    if (result.events.some((event) => event.type === 'institution_founded')) return month;
    if (result.events.length > 0) throw new Error('Unexpected non-founding events without a founding');
    institutions = [...result.patch.institutions];
    nextInstitutionSerial = result.patch.nextInstitutionSerial;
  }
  return null;
}

function distribution(scenario: Scenario, emergenceBP: number, seed: string, samples: number): (number | null)[] {
  const rules = baseRules(emergenceBP);
  const months: (number | null)[] = [];
  for (let sample = 0; sample < samples; sample += 1) {
    const streams = RngStreams.fromSeed(`${seed}:sample-${sample}`, [M6_RNG_STREAMS.institution]);
    const rng: CivicsRngSource = {
      nextInt: (stream, maxExclusive) => streams.nextInt(stream, maxExclusive),
    };
    months.push(firstEmergenceMonth(scenario, rules, rng));
  }
  return months;
}

function meanMonth(months: readonly (number | null)[]): number {
  return months.reduce<number>((sum, month) => sum + (month ?? (MAX_MONTHS + 1)), 0) / months.length;
}

describe('numerics: M6_EMERGENCE_BP first-emergence-month distribution', () => {
  it('runs three fixed seeds for the single-candidate and six-settlement scenarios at the frozen default 1500', () => {
    expect(M6_CONTENT_RULES.emergenceBP).toBe(1500);
    const single = singleCandidateScenario();
    const six = sixSettlementScenario();

    for (const seed of SEEDS) {
      const singleMonths = distribution(single, M6_CONTENT_RULES.emergenceBP, seed, SAMPLES_PER_SEED);
      expect(singleMonths).toHaveLength(SAMPLES_PER_SEED);
      expect(singleMonths.every((month) => month === null || (Number.isInteger(month) && month >= 1 && month <= MAX_MONTHS))).toBe(true);
      expect(singleMonths.filter((month) => month !== null).length / SAMPLES_PER_SEED).toBeGreaterThanOrEqual(0.95);

      const sixMonths = distribution(six, M6_CONTENT_RULES.emergenceBP, seed, SAMPLES_PER_SEED);
      expect(sixMonths).toHaveLength(SAMPLES_PER_SEED);
      expect(sixMonths.filter((month) => month !== null).length / SAMPLES_PER_SEED).toBeGreaterThanOrEqual(0.95);
      // With six settlements holding both granary and academy demand, the first
      // founding is almost always in month 1.
      expect(sixMonths.filter((month) => month === 1).length / SAMPLES_PER_SEED).toBeGreaterThanOrEqual(0.7);
    }
  });

  it('is deterministic per seed and only responds to the tunable emergenceBP knob', () => {
    const single = singleCandidateScenario();
    for (const seed of SEEDS) {
      const first = distribution(single, M6_CONTENT_RULES.emergenceBP, seed, 20);
      const second = distribution(single, M6_CONTENT_RULES.emergenceBP, seed, 20);
      expect(second).toEqual(first);
    }
    const frozen = distribution(single, M6_CONTENT_RULES.emergenceBP, SEEDS[0], SAMPLES_PER_SEED);
    const lower = distribution(single, 500, SEEDS[0], SAMPLES_PER_SEED);
    expect(meanMonth(lower)).toBeGreaterThan(meanMonth(frozen));
    const zero = distribution(single, 0, SEEDS[0], 20);
    expect(zero.every((month) => month === null)).toBe(true);
    const full = distribution(single, 10000, SEEDS[0], 20);
    expect(full.every((month) => month === 1)).toBe(true);
  });

  it('never mutates the injected blueprint/knowledge projections across repeated months', () => {
    const six = sixSettlementScenario();
    const before = JSON.stringify(six);
    distribution(six, M6_CONTENT_RULES.emergenceBP, SEEDS[1], 10);
    expect(JSON.stringify(six)).toBe(before);
    expect(BLUEPRINTS).toHaveLength(6);
    expect(KNOWLEDGE_ENTRIES).toHaveLength(12);
    expect(BLUEPRINTS.every((blueprint) => typeof blueprint.blueprintId === 'string')).toBe(true);
  });
});
