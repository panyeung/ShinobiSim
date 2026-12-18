import { describe, expect, it } from 'vitest';

import { formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { m6Content } from '../../../src/simulation/core/m6Content';
import { M6_SECESSION_BP } from '../../../src/simulation/core/m6Types';
import { M6_RNG_STREAMS, M6_RNG_STREAM_NAMES } from '../../../src/simulation/civics/streams';
import type {
  CivicsInstitution,
  CivicsKnowledge,
  CivicsNation,
  CivicsTruce,
  CivicsVillage,
  CivicsWar,
} from '../../../src/simulation/civics/types';
import {
  resolveNationsMonth,
  type NationsCharacter,
  type NationsClan,
  type NationsClanMembership,
  type NationsContent,
  type NationsRules,
  type NationsStateProjection,
} from '../../../src/simulation/civics/nations';

const CONTENT: NationsContent = m6Content();
const BASE_RULES: NationsRules = CONTENT.rules();
const SEEDS = ['m6-secess-1', 'm6-secess-2', 'm6-secess-3'] as const;
const DRAW_SAMPLES = 5000;
const SIMULATION_MONTHS = 60;
const N1 = formatSequenceId('nation', 1);
const N2 = formatSequenceId('nation', 2);
const S = (index: number) => `shinobi-m3:settlement-s${index}`;
const C = (index: number) => `shinobi-m3:clan-${String.fromCharCode(97 + index)}`;
const CHAR = (index: number) => `char_${String(index).padStart(4, '0')}`;

function contentWithSecessionBP(probabilityBP: number): NationsContent {
  return {
    rules: () => ({
      ...BASE_RULES,
      secession: { ...BASE_RULES.secession, probabilityBP },
    }),
  };
}

function quantiles(values: readonly number[]): Record<string, number> {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
  return {
    min: at(0),
    p10: at(0.1),
    p25: at(0.25),
    p50: at(0.5),
    p75: at(0.75),
    p90: at(0.9),
    max: at(1),
  };
}

function baseKnowledge(): CivicsKnowledge[] {
  return Array.from({ length: 12 }, (_, index) => ({
    knowledgeId: `shinobi-m6:knowledge-${String(index + 1).padStart(2, '0')}` as CivicsKnowledge['knowledgeId'],
    status: 'unknown' as const,
    inventedMonthIndex: null,
    inventorId: null,
    carrierIds: [],
    archivedInInstitutionId: null,
  }));
}

interface SimulationResult {
  readonly secessions: number;
  readonly firstSecessionMonth: number | null;
  readonly legibilityReadings: number[];
  readonly legitimacyByNation: Record<string, number[]>;
  readonly finalLegitimacies: number[];
}

function buildSimulationState(
  monthIndex: number,
  nations: readonly CivicsNation[],
  nextNationSerial: number,
): NationsStateProjection {
  const settlementIds = [S(0), S(1), S(2), S(3), S(4), S(5)];
  const settlements = settlementIds.map((settlementId) => ({
    settlementId,
    provinceId: 'shinobi-m3:province-p1',
    population: 1000,
  }));
  const clans: NationsClan[] = [
    { clanId: C(0), leaderCharacterId: CHAR(0) },
    { clanId: C(1), leaderCharacterId: CHAR(1) },
  ];
  const characters: NationsCharacter[] = [
    { characterId: CHAR(0), status: 'living' },
    { characterId: CHAR(1), status: 'living' },
    ...settlementIds.map((_, index) => ({ characterId: CHAR(10 + index), status: 'living' as const })),
  ];
  const clanMemberships: NationsClanMembership[] = [
    { clanId: C(0), characterId: CHAR(0), status: 'active' },
    { clanId: C(1), characterId: CHAR(1), status: 'active' },
    // Every holder belongs to a clan other than the ruling clan, with a living leader.
    { clanId: C(1), characterId: CHAR(10), status: 'active' },
    { clanId: C(1), characterId: CHAR(11), status: 'active' },
    { clanId: C(1), characterId: CHAR(12), status: 'active' },
    { clanId: C(0), characterId: CHAR(13), status: 'active' },
    { clanId: C(0), characterId: CHAR(14), status: 'active' },
    { clanId: C(0), characterId: CHAR(15), status: 'active' },
  ];
  const offices = settlementIds.map((settlementId, index) => ({
    officeId: `office_${String(index).padStart(2, '0')}`,
    settlementId,
  }));
  const settlementAuthorityById = Object.fromEntries(
    offices.map((office) => [office.settlementId, office.officeId]),
  );
  const memberships = offices.map((office, index) => ({
    officeId: office.officeId,
    characterId: CHAR(10 + index),
    status: 'active' as const,
  }));
  const institutions: CivicsInstitution[] = [];
  const villages: CivicsVillage[] = [];
  const wars: CivicsWar[] = [];
  const truces: CivicsTruce[] = [];
  return {
    clock: { monthIndex },
    characters,
    politics: { clans, clanMemberships, offices, memberships, settlementAuthorityById },
    economy: { settlements },
    civics: {
      nations,
      nextNationSerial,
      villages,
      institutions,
      knowledge: baseKnowledge(),
      wars,
      truces,
    },
  };
}

function simulate(seed: string, probabilityBP: number): SimulationResult {
  const rng = RngStreams.fromSeed(seed, M6_RNG_STREAM_NAMES);
  let nations: CivicsNation[] = [
    {
      nationId: N1,
      capitalSettlementId: S(0),
      memberSettlementIds: [S(0), S(1), S(2)],
      rulingClanId: C(0),
      legitimacyBP: 1000,
      lastKnownRulerId: CHAR(0),
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    },
    {
      nationId: N2,
      capitalSettlementId: S(3),
      memberSettlementIds: [S(3), S(4), S(5)],
      rulingClanId: C(1),
      legitimacyBP: 1000,
      lastKnownRulerId: CHAR(1),
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    },
  ];
  let nextNationSerial = 3;
  let secessions = 0;
  let firstSecessionMonth: number | null = null;
  const legibilityReadings: number[] = nations.map((nation) => nation.legitimacyBP);
  const legitimacyByNation: Record<string, number[]> = {};
  for (const nation of nations) legitimacyByNation[nation.nationId] = [nation.legitimacyBP];
  const content = contentWithSecessionBP(probabilityBP);
  for (let monthIndex = 0; monthIndex < SIMULATION_MONTHS; monthIndex += 1) {
    const state = buildSimulationState(monthIndex, nations, nextNationSerial);
    const result = resolveNationsMonth({ state, content, rng });
    nations = result.patch.nations.map((nation) => ({
      ...nation,
      memberSettlementIds: [...nation.memberSettlementIds],
    }));
    nextNationSerial = result.patch.nextNationSerial;
    for (const event of result.events) {
      if (event.type === 'nation_formed') {
        secessions += 1;
        if (firstSecessionMonth === null) firstSecessionMonth = monthIndex + 1;
      }
    }
    for (const nation of nations) {
      legibilityReadings.push(nation.legitimacyBP);
      (legitimacyByNation[nation.nationId] ??= []).push(nation.legitimacyBP);
    }
  }
  return {
    secessions,
    firstSecessionMonth,
    legibilityReadings,
    legitimacyByNation,
    finalLegitimacies: nations.map((nation) => nation.legitimacyBP).sort((left, right) => left - right),
  };
}

describe('M6 secession / legitimacy numeric distribution report', () => {
  it('reports fixed-seed draw distributions, legitimacy trajectories and T-knob sensitivity', () => {
    expect(M6_SECESSION_BP).toBe(800);
    const drawReports = SEEDS.map((seed) => {
      const rng = RngStreams.fromSeed(seed, M6_RNG_STREAM_NAMES);
      const draws = Array.from({ length: DRAW_SAMPLES }, () => rng.nextInt(M6_RNG_STREAMS.secession, 10_000));
      const hits = (bp: number) => draws.filter((value) => value < bp).length / draws.length;
      return {
        seed,
        sampleCount: draws.length,
        quantiles: quantiles(draws),
        hitRateAtFrozen800: hits(800),
        hitRateAt400: hits(400),
        hitRateAt1200: hits(1200),
      };
    });
    for (const report of drawReports) {
      expect(report.sampleCount).toBe(DRAW_SAMPLES);
      expect(report.quantiles.min).toBeGreaterThanOrEqual(0);
      expect(report.quantiles.max).toBeLessThan(10_000);
      expect(report.hitRateAtFrozen800).toBeGreaterThan(0.06);
      expect(report.hitRateAtFrozen800).toBeLessThan(0.10);
      expect(report.hitRateAt400).toBeGreaterThan(0.025);
      expect(report.hitRateAt400).toBeLessThan(0.055);
      expect(report.hitRateAt1200).toBeGreaterThan(0.10);
      expect(report.hitRateAt1200).toBeLessThan(0.14);
    }

    const trajectories = SEEDS.map((seed) => {
      const frozen = simulate(seed, M6_SECESSION_BP);
      expect(frozen.legibilityReadings.length).toBeGreaterThanOrEqual(2 * SIMULATION_MONTHS);
      const all = frozen.legibilityReadings;
      expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...all)).toBeLessThanOrEqual(10_000);
      // Rulers are present and no negative legitimacy modifier is injected: every nation's trajectory only rises.
      for (const readings of Object.values(frozen.legitimacyByNation)) {
        for (let index = 1; index < readings.length; index += 1) {
          expect(readings[index]!).toBeGreaterThanOrEqual(readings[index - 1] ?? 0);
        }
      }
      return {
        seed,
        months: SIMULATION_MONTHS,
        legitimacySampleCount: all.length,
        legitimacyQuantiles: quantiles(all),
        legitimacyByNation: frozen.legitimacyByNation,
        finalLegitimacies: frozen.finalLegitimacies,
        secessions: frozen.secessions,
        firstSecessionMonth: frozen.firstSecessionMonth,
      };
    });

    const sensitivity = [400, 800, 1200].map((probabilityBP) => {
      const results = SEEDS.map((seed) => simulate(seed, probabilityBP));
      return {
        probabilityBP,
        secessionsPerSeed: results.map((result) => result.secessions),
        firstSecessionMonthPerSeed: results.map((result) => result.firstSecessionMonth),
        totalSecessions: results.reduce((sum, result) => sum + result.secessions, 0),
      };
    });
    const frozenTotal = sensitivity.find((row) => row.probabilityBP === 800)!.totalSecessions;
    expect(frozenTotal).toBeGreaterThan(0);

    const report = {
      frozenProbabilityBP: M6_SECESSION_BP,
      seeds: [...SEEDS],
      drawSampleCountPerSeed: DRAW_SAMPLES,
      simulationMonths: SIMULATION_MONTHS,
      drawDistribution: drawReports,
      legitimacyTrajectory: trajectories,
      sensitivityTable: sensitivity,
    };
    console.log(`NATIONS_DISTRIBUTION_REPORT ${JSON.stringify(report)}`);
  });
});
