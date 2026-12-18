import { describe, expect, it } from 'vitest';

import {
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsResearch,
} from '../../../src/simulation/civics/types';
import { M6_CONTENT_RULES, m6Content } from '../../../src/simulation/core/m6Content';
import {
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
} from '../../../src/simulation/core/m6Types';
import { formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  CIVICS_RESOURCE_IDS,
  type CivicsAccountProjection,
} from '../../../src/simulation/civics/economyEffects';
import type { CivicsRngSource } from '../../../src/simulation/civics/institutions';
import {
  advanceResearchMonth,
  resolveKnowledgeMonthly,
  startResearch,
  type CivicsKnowledgeBlueprintContent,
  type CivicsKnowledgeCharacterProjection,
  type CivicsKnowledgeContentEntry,
  type CivicsKnowledgeRuleConfig,
} from '../../../src/simulation/civics/knowledge';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints();
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries();
const RULES: CivicsKnowledgeRuleConfig = {
  minScholarSkillXP: M6_CONTENT_RULES.research.minScholarSkillXP,
  skillXpDivisor: M6_CONTENT_RULES.research.skillXpDivisor,
  pointsBase: M6_CONTENT_RULES.research.pointsBase,
  pointsMaxPerScholarPerMonth: M6_CONTENT_RULES.research.pointsMaxPerScholarPerMonth,
  breakthroughBaseBP: M6_CONTENT_RULES.research.breakthroughBaseBP,
  breakthroughStepBP: M6_CONTENT_RULES.research.breakthroughStepBP,
  breakthroughMaxBP: M6_CONTENT_RULES.research.breakthroughMaxBP,
  stallCancelMonths: M6_CONTENT_RULES.research.stallCancelMonths,
  academyTransmissionIntervalMonths: M6_CONTENT_RULES.research.academyTransmissionIntervalMonths,
  academyTransmissionKnowledgePerCycle: M6_CONTENT_RULES.research.academyTransmissionKnowledgePerCycle,
  archiveCapacityBase: M6_CONTENT_RULES.research.archiveCapacityBase,
  archiveCapacityWithSealingLore: M6_CONTENT_RULES.research.archiveCapacityWithSealingLore,
  maxKnowledgeCarriers: M6_MAX_KNOWLEDGE_CARRIERS,
  maxResearchProjects: M6_MAX_RESEARCH_PROJECTS,
  probabilityScaleBP: 10_000,
};

const ACADEMY = 'shinobi-m6:blueprint-academy' as const;
const S1 = 'shinobi-m3:settlement-s1';
const MATERIALS = CIVICS_RESOURCE_IDS.materials;
const K05 = 'shinobi-m6:knowledge-05' as const;
const SEEDS = ['m6-research-1', 'm6-research-2', 'm6-research-3'] as const;
const SAMPLES_PER_SEED = 200;
const MAX_MONTHS = 30;
const REACH_MONTH = 5;
const CAP_GUARANTEE_MONTH = 10;

function makeAcademy(): CivicsInstitution {
  return {
    institutionId: formatSequenceId('institution', 1),
    blueprintId: ACADEMY,
    settlementId: S1,
    status: 'active',
    foundedMonthIndex: 0,
    roles: { 'scholar-1': 'character-1', 'scholar-2': 'character-2' },
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  };
}

function initialKnowledge(): CivicsKnowledge[] {
  const initial = new Set<string>(CIVICS_INITIAL_KNOWLEDGE_IDS);
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => ({
    knowledgeId,
    status: initial.has(knowledgeId) ? 'known' : 'unknown',
    inventedMonthIndex: initial.has(knowledgeId) ? 0 : null,
    inventorId: null,
    carrierIds: initial.has(knowledgeId) ? ['character-3'] : [],
    archivedInInstitutionId: null,
  } satisfies CivicsKnowledge));
}

function baseCharacters(): CivicsKnowledgeCharacterProjection[] {
  return [
    { characterId: 'character-1', alive: true, skillXP: 160 },
    { characterId: 'character-2', alive: true, skillXP: 160 },
    { characterId: 'character-3', alive: true, skillXP: 160 },
  ];
}

function accounts(): CivicsAccountProjection[] {
  return [
    { settlementId: S1, resourceId: CIVICS_RESOURCE_IDS.food, balance: 1000 },
    { settlementId: S1, resourceId: MATERIALS, balance: 1000 },
    { settlementId: S1, resourceId: CIVICS_RESOURCE_IDS.currency, balance: 0 },
  ];
}

function rulesWithBase(baseBP: number): CivicsKnowledgeRuleConfig {
  return { ...RULES, breakthroughBaseBP: baseBP };
}

function breakthroughMonthForSample(
  baseBP: number,
  seed: string,
  sample: number,
): { readonly month: number | null; readonly mutated: boolean } {
  const rules = rulesWithBase(baseBP);
  const streams = RngStreams.fromSeed(`${seed}:sample-${sample}`, [M6_RNG_STREAMS.research]);
  const rng: CivicsRngSource = {
    nextInt: (stream, maxExclusive) => streams.nextInt(stream, maxExclusive),
  };
  const academy = makeAcademy();
  const characters = baseCharacters();
  const knowledge = initialKnowledge();
  const before = JSON.stringify({ academy, characters, knowledge });
  const start = startResearch({
    monthIndex: 0,
    research: [],
    nextProjectSerial: 1,
    institutions: [academy],
    blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
    characters,
    knowledge,
    knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
    accounts: accounts(),
    rules,
    request: {
      actorId: 'character-1',
      institutionId: academy.institutionId,
      knowledgeId: K05,
      trigger: 'player',
    },
  });
  if (!start.ok) throw new Error(`startResearch rejected: ${start.code}`);
  let research: CivicsResearch[] = [...start.patch.research];
  let knowledgeState: CivicsKnowledge[] = [...start.patch.knowledge];
  for (let month = 1; month <= MAX_MONTHS; month += 1) {
    const advanced = advanceResearchMonth({
      monthIndex: month,
      research,
      institutions: [academy],
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters,
      knowledge: knowledgeState,
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      accounts: accounts(),
      rules,
    });
    research = [...advanced.patch.research];
    const monthly = resolveKnowledgeMonthly({
      monthIndex: month,
      knowledge: knowledgeState,
      research,
      institutions: [academy],
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters,
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      teachingCompletions: [],
      rules,
      rng,
    });
    knowledgeState = [...monthly.patch.knowledge];
    research = [...monthly.patch.research];
    if (monthly.events.some((event) => event.type === 'knowledge_invented' && event.payload.knowledgeId === K05)) {
      const mutated = JSON.stringify({ academy, characters, knowledge }) !== before;
      return { month, mutated };
    }
  }
  return { month: null, mutated: JSON.stringify({ academy, characters, knowledge }) !== before };
}

function quantile(sortedValues: readonly number[], fraction: number): number {
  const index = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil(fraction * sortedValues.length) - 1));
  return sortedValues[index]!;
}

function summarize(months: readonly number[]) {
  const sorted = [...months].sort((left, right) => left - right);
  const counts: Record<string, number> = {};
  for (const month of sorted) counts[String(month)] = (counts[String(month)] ?? 0) + 1;
  return {
    samples: sorted.length,
    min: sorted[0]!,
    p10: quantile(sorted, 0.1),
    p50: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
    max: sorted[sorted.length - 1]!,
    mean: Number((sorted.reduce((sum, month) => sum + month, 0) / sorted.length).toFixed(3)),
    countsByMonth: counts,
  };
}

function distribution(baseBP: number, seed: string, samples: number): { readonly months: number[]; readonly anyMutated: boolean } {
  const months: number[] = [];
  let anyMutated = false;
  for (let sample = 0; sample < samples; sample += 1) {
    const outcome = breakthroughMonthForSample(baseBP, seed, sample);
    if (outcome.mutated) anyMutated = true;
    if (outcome.month === null) throw new Error(`No breakthrough for ${seed} sample ${sample}`);
    months.push(outcome.month);
  }
  return { months, anyMutated };
}

describe('numerics: breakthrough month distribution at the frozen M6_BREAKTHROUGH_BASE_BP = 3500', () => {
  it('reports three fixed seeds and bounds every breakthrough between the reach month and the cap month', () => {
    expect(M6_CONTENT_RULES.research.breakthroughBaseBP).toBe(3500);
    expect(RULES.breakthroughBaseBP).toBe(3500);
    expect(KNOWLEDGE_ENTRIES.find((entry) => entry.knowledgeId === K05)?.researchPoints).toBe(48);

    const summaries: Record<string, ReturnType<typeof summarize>> = {};
    for (const seed of SEEDS) {
      const { months, anyMutated } = distribution(M6_CONTENT_RULES.research.breakthroughBaseBP, seed, SAMPLES_PER_SEED);
      expect(anyMutated).toBe(false);
      expect(months).toHaveLength(SAMPLES_PER_SEED);
      expect(months.every((month) => Number.isInteger(month) && month >= REACH_MONTH && month <= CAP_GUARANTEE_MONTH)).toBe(true);
      const summary = summarize(months);
      summaries[seed] = summary;
      expect(summary.p50).toBeLessThanOrEqual(8);
      expect(summary.mean).toBeGreaterThanOrEqual(REACH_MONTH);
      expect(summary.mean).toBeLessThanOrEqual(8);
    }
    const allMonths = Object.values(summaries).map((summary) => summary.samples);
    expect(allMonths).toEqual([SAMPLES_PER_SEED, SAMPLES_PER_SEED, SAMPLES_PER_SEED]);

    // Determinism per seed + sample.
    const first = distribution(3500, SEEDS[0], 20);
    const second = distribution(3500, SEEDS[0], 20);
    expect(second.months).toEqual(first.months);
  });

  it('only responds to the tunable breakthroughBaseBP knob across three fixed seeds', () => {
    expect(M6_CONTENT_RULES.research.breakthroughBaseBP).toBe(3500);
    expect(RULES.breakthroughStepBP).toBe(1500);
    expect(RULES.breakthroughMaxBP).toBe(10000);
    expect(RULES.academyTransmissionIntervalMonths).toBe(6);
    expect(RULES.archiveCapacityBase).toBe(4);
    expect(RULES.archiveCapacityWithSealingLore).toBe(6);

    const meanFor = (baseBP: number): number => {
      const means = SEEDS.map((seed) => summarize(distribution(baseBP, seed, SAMPLES_PER_SEED).months).mean);
      return means.reduce((sum, mean) => sum + mean, 0) / means.length;
    };
    const low = meanFor(2000);
    const frozen = meanFor(3500);
    const high = meanFor(5000);
    expect(low).toBeGreaterThan(frozen);
    expect(frozen).toBeGreaterThan(high);

    // Only the base knob moves: the distribution still stays within [reach, cap] for
    // lower-probability runs as the overshoot step eventually saturates.
    const lowMonths = distribution(2000, SEEDS[0], SAMPLES_PER_SEED).months;
    expect(lowMonths.every((month) => month >= REACH_MONTH && month <= CAP_GUARANTEE_MONTH)).toBe(true);
    const highMonths = distribution(5000, SEEDS[0], SAMPLES_PER_SEED).months;
    expect(highMonths.every((month) => month >= REACH_MONTH && month <= CAP_GUARANTEE_MONTH)).toBe(true);
  });
});
