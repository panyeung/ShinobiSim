import { describe, expect, it } from 'vitest';

import { compareStableIds, deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { m6Content } from '../../../src/simulation/core/m6Content';
import { M6_MAX_TRUCES, M6_MAX_WARS, M6_NPC_WAR_BP } from '../../../src/simulation/core/m6Types';
import { M6_RNG_STREAM_NAMES } from '../../../src/simulation/civics/streams';
import {
  CIVICS_KNOWLEDGE_IDS,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsNation,
} from '../../../src/simulation/civics/types';
import type { NationsCharacter, NationsClan } from '../../../src/simulation/civics/nations';
import {
  WAR_RESOURCE_IDS,
  resolveWarMonth,
  type WarContent,
  type WarResult,
  type WarRules,
  type WarStateProjection,
} from '../../../src/simulation/civics/war';

const CONTENT = m6Content();
const CONTENT_RULES = CONTENT.rules();
const BASE_WAR_RULES: WarRules = {
  ...CONTENT_RULES.war,
  legitimacy: {
    minBP: CONTENT_RULES.legitimacy.minBP,
    maxBP: CONTENT_RULES.legitimacy.maxBP,
    supplyShortageMonthly: CONTENT_RULES.legitimacy.supplyShortageMonthly,
    campaignLoserMonthly: CONTENT_RULES.legitimacy.campaignLoserMonthly,
    warWinnerMonthly: CONTENT_RULES.legitimacy.warWinnerMonthly,
  },
  maxWars: M6_MAX_WARS,
  maxTruces: M6_MAX_TRUCES,
};

function contentWithNpcBP(npcBP: number): WarContent {
  return {
    rules: () => ({
      ...BASE_WAR_RULES,
      declaration: { ...BASE_WAR_RULES.declaration, npcBP },
    }),
  };
}

const SEEDS = ['m6-war-1', 'm6-war-2', 'm6-war-3'] as const;
const MONTHS = 300;
const KNOB_MONTHS = 240;
const NATION_COUNT = 4;
const MEMBERS_PER_NATION = 2;
const SETTLEMENT_COUNT = NATION_COUNT * MEMBERS_PER_NATION;

const S = (index: number) => `shinobi-m3:settlement-s${index + 1}`;
const P = (index: number) => `shinobi-m1:location-l${index + 1}`;
const C = (index: number) => `shinobi-m3:clan-${String.fromCharCode(97 + index)}`;
const CHAR = (index: number) => formatSequenceId('char', index + 1);
const N = (index: number) => formatSequenceId('nation', index + 1);
const I = (index: number) => formatSequenceId('institution', index + 1);

const K04 = 'shinobi-m6:knowledge-04' as const;
const K07 = 'shinobi-m6:knowledge-07' as const;
const K08 = 'shinobi-m6:knowledge-08' as const;

function accountOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

interface Config {
  readonly label: 'baseline' | 'enhanced';
  readonly knowledge: readonly CivicsKnowledgeId[];
  readonly garrisonAtCapitals: boolean;
}

interface ScenarioState {
  readonly projection: WarStateProjection;
}

function buildInitialState(monthIndex: number, config: Config): ScenarioState {
  const nationIds = Array.from({ length: NATION_COUNT }, (_, index) => N(index));
  const nations: CivicsNation[] = nationIds.map((nationId, index) => {
    const members = Array.from({ length: MEMBERS_PER_NATION }, (_, member) =>
      S(index * MEMBERS_PER_NATION + member));
    return {
      nationId,
      capitalSettlementId: members[0]!,
      memberSettlementIds: [...members].sort(compareStableIds),
      rulingClanId: C(index),
      legitimacyBP: 3000,
      lastKnownRulerId: CHAR(index),
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    };
  });
  const clans: NationsClan[] = nationIds.map((_, index) => ({ clanId: C(index), leaderCharacterId: CHAR(index) }));
  const characters: NationsCharacter[] = nationIds.map((_, index) => ({ characterId: CHAR(index), status: 'living' }));
  const known = new Set(config.knowledge);
  const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => ({
    knowledgeId,
    status: known.has(knowledgeId) ? 'known' as const : 'unknown' as const,
    inventedMonthIndex: known.has(knowledgeId) ? 0 : null,
    inventorId: null,
    carrierIds: [],
    archivedInInstitutionId: null,
  }));
  const institutions: CivicsInstitution[] = [];
  if (config.garrisonAtCapitals) {
    nationIds.forEach((_, index) => {
      institutions.push({
        institutionId: I(index + 1),
        blueprintId: 'shinobi-m6:blueprint-garrison',
        settlementId: S(index * MEMBERS_PER_NATION),
        status: 'active',
        foundedMonthIndex: 0,
        roles: { captain: null },
        unpaidMonths: 0,
        vacantMonths: 0,
        decliningMonths: 0,
      });
    });
  }
  const settlementIds = Array.from({ length: SETTLEMENT_COUNT }, (_, index) => S(index));
  const provinces = settlementIds.map((_, index) => P(index));
  const adjacency: Record<string, string[]> = Object.fromEntries(provinces.map((province) => [province, []]));
  for (const from of provinces) {
    for (const to of provinces) {
      if (from !== to) adjacency[from]!.push(to);
    }
    adjacency[from]!.sort(compareStableIds);
  }
  const accounts = settlementIds.flatMap((settlementId) => [
    { settlementId, resourceId: WAR_RESOURCE_IDS.food, balance: 40 },
    { settlementId, resourceId: WAR_RESOURCE_IDS.materials, balance: 12 },
    { settlementId, resourceId: WAR_RESOURCE_IDS.currency, balance: 18 },
  ]);
  return {
    projection: {
      monthIndex,
      nations,
      wars: [],
      truces: [],
      nextWarSerial: 1,
      casualtiesTotal: 0,
      institutions,
      knowledge,
      settlements: settlementIds.map((settlementId, index) => ({
        settlementId,
        provinceId: provinces[index]!,
        population: 750,
      })),
      accounts,
      clans,
      characters,
      provinceAdjacency: adjacency,
      settlementAuthorityClanById: Object.fromEntries(settlementIds.map((settlementId) => [settlementId, null])),
    },
  };
}

/** Scenario driver: pins legitimacy low so the provocation predicate stays active; stocks deplete naturally. */
function driverMonth(state: WarStateProjection): WarStateProjection {
  return {
    ...state,
    nations: state.nations.map((nation) => ({ ...nation, legitimacyBP: 3000 })),
  };
}

function applyResult(state: WarStateProjection, result: WarResult): WarStateProjection {
  const populations = new Map(state.settlements.map((settlement) => [settlement.settlementId, settlement.population]));
  for (const update of result.patch.settlementPopulations) populations.set(update.settlementId, update.population);
  const settlements = state.settlements.map((settlement) => ({
    ...settlement,
    population: populations.get(settlement.settlementId) ?? settlement.population,
  }));
  const accounts = state.accounts.map((account) => ({ ...account }));
  for (const operation of result.economyOperations) {
    if (operation.kind === 'consumption') {
      const index = accounts.findIndex((account) => account.settlementId === operation.settlementId
        && account.resourceId === operation.resourceId);
      if (index < 0) throw new Error('missing consumption account');
      const account = accounts[index]!;
      accounts[index] = { ...account, balance: account.balance - operation.amount };
    } else {
      const sourceIndex = accounts.findIndex((account) => accountOf(account.settlementId, account.resourceId) === operation.sourceAccountId);
      const destinationIndex = accounts.findIndex((account) => accountOf(account.settlementId, account.resourceId) === operation.destinationAccountId);
      if (sourceIndex < 0 || destinationIndex < 0) throw new Error('missing transfer account');
      accounts[sourceIndex] = { ...accounts[sourceIndex]!, balance: accounts[sourceIndex]!.balance - operation.quantity };
      accounts[destinationIndex] = { ...accounts[destinationIndex]!, balance: accounts[destinationIndex]!.balance + operation.quantity };
    }
  }
  return {
    ...state,
    nations: result.patch.nations.map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] })),
    wars: result.patch.wars.map((war) => ({ ...war, cost: { ...war.cost } })),
    truces: result.patch.truces.map((truce) => ({ ...truce })),
    nextWarSerial: result.patch.nextWarSerial,
    casualtiesTotal: result.patch.casualtiesTotal,
    settlements,
    accounts,
  };
}

function quantiles(values: readonly number[]): Record<string, number> {
  if (values.length === 0) return { min: 0, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, max: 0 };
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

interface ScenarioReport {
  readonly seed: string;
  readonly config: Config['label'];
  readonly npcBP: number;
  readonly months: number;
  readonly declaredWars: number;
  readonly warsEnded: number;
  readonly campaigns: number;
  readonly aggressorCampaignWins: number;
  readonly aggressorWinRate: number;
  readonly defenderWinRate: number;
  readonly outcomes: Record<'victory' | 'annexed' | 'white_peace' | 'exhaustion' | 'collapse', number>;
  readonly durationMonths: Record<string, number>;
  readonly casualtiesPerWar: Record<string, number>;
  readonly totalCasualties: number;
  readonly totalFoodPaid: number;
  readonly totalMaterialsPaid: number;
  readonly foodConsumptionOps: number;
  readonly materialsConsumptionOps: number;
  readonly foodAmountsObserved: readonly number[];
  readonly shortageEvents: number;
  readonly indemnityCurrencyTotal: number;
  readonly maxTruceCount: number;
  readonly finalCurrencyTotal: number;
  readonly finalPopulationPlusCasualties: number;
}

function runScenario(seed: string, config: Config, npcBP: number, months: number): ScenarioReport {
  const content = contentWithNpcBP(npcBP);
  const rng = RngStreams.fromSeed(seed, M6_RNG_STREAM_NAMES);
  let { projection: state } = buildInitialState(0, config);
  let declaredWars = 0;
  let warsEnded = 0;
  let campaigns = 0;
  let aggressorCampaignWins = 0;
  let shortageEvents = 0;
  let totalCasualties = 0;
  let totalFoodPaid = 0;
  let totalMaterialsPaid = 0;
  let foodConsumptionOps = 0;
  let materialsConsumptionOps = 0;
  let indemnityCurrencyTotal = 0;
  let maxTruceCount = 0;
  const foodAmounts = new Set<number>();
  const outcomes: Record<'victory' | 'annexed' | 'white_peace' | 'exhaustion' | 'collapse', number> = {
    victory: 0, annexed: 0, white_peace: 0, exhaustion: 0, collapse: 0,
  };
  const durations: number[] = [];
  const casualties: number[] = [];

  for (let monthIndex = 0; monthIndex < months; monthIndex += 1) {
    state = driverMonth({ ...state, monthIndex });
    const activeWars = new Map(state.wars.map((war) => [war.warId, war]));
    const result = resolveWarMonth({ state, content, rng });
    for (const operation of result.economyOperations) {
      if (operation.kind === 'consumption') {
        if (operation.resourceId === WAR_RESOURCE_IDS.food) {
          foodConsumptionOps += 1;
          foodAmounts.add(operation.amount);
        } else if (operation.resourceId === WAR_RESOURCE_IDS.materials) {
          materialsConsumptionOps += 1;
        }
      } else if (operation.resourceId === WAR_RESOURCE_IDS.currency) {
        indemnityCurrencyTotal += operation.quantity;
      }
    }
    for (const event of result.events) {
      if (event.type === 'war_declared') {
        declaredWars += 1;
      } else if (event.type === 'war_supply_shortage') {
        shortageEvents += 1;
      } else if (event.type === 'war_campaign_resolved') {
        campaigns += 1;
        const war = activeWars.get(event.payload.warId);
        if (war !== undefined && event.payload.advantageNationId === war.aggressorNationId) {
          aggressorCampaignWins += 1;
        }
      } else if (event.type === 'war_ended') {
        warsEnded += 1;
        outcomes[event.payload.outcome] += 1;
        const war = activeWars.get(event.payload.warId);
        durations.push(war === undefined ? 0 : monthIndex - war.declaredMonthIndex + 1);
        const warCasualties = event.payload.cost.casualtiesA + event.payload.cost.casualtiesD;
        casualties.push(warCasualties);
        totalCasualties += warCasualties;
        totalFoodPaid += event.payload.cost.foodA + event.payload.cost.foodD;
        totalMaterialsPaid += event.payload.cost.matsA + event.payload.cost.matsD;
      }
    }
    state = applyResult(state, result);
    maxTruceCount = Math.max(maxTruceCount, state.truces.length);
  }
  const finalCurrencyTotal = state.accounts
    .filter((account) => account.resourceId === WAR_RESOURCE_IDS.currency)
    .reduce((sum, account) => sum + account.balance, 0);
  const finalPopulation = state.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
  return {
    seed,
    config: config.label,
    npcBP,
    months,
    declaredWars,
    warsEnded,
    campaigns,
    aggressorCampaignWins,
    aggressorWinRate: campaigns === 0 ? 0 : aggressorCampaignWins / campaigns,
    defenderWinRate: campaigns === 0 ? 0 : (campaigns - aggressorCampaignWins) / campaigns,
    outcomes,
    durationMonths: quantiles(durations),
    casualtiesPerWar: quantiles(casualties),
    totalCasualties,
    totalFoodPaid,
    totalMaterialsPaid,
    foodConsumptionOps,
    materialsConsumptionOps,
    foodAmountsObserved: [...foodAmounts].sort((left, right) => left - right),
    shortageEvents,
    indemnityCurrencyTotal,
    maxTruceCount,
    finalCurrencyTotal,
    finalPopulationPlusCasualties: finalPopulation + state.casualtiesTotal,
  };
}

const BASELINE: Config = { label: 'baseline', knowledge: [], garrisonAtCapitals: false };
const ENHANCED: Config = { label: 'enhanced', knowledge: [K04, K07, K08], garrisonAtCapitals: true };

function aggregate(reports: readonly ScenarioReport[]) {
  const totalCampaigns = reports.reduce((sum, report) => sum + report.campaigns, 0);
  const totalAggressorWins = reports.reduce((sum, report) => sum + report.aggressorCampaignWins, 0);
  const totalWars = reports.reduce((sum, report) => sum + report.warsEnded, 0);
  const outcomes = {
    victory: reports.reduce((sum, report) => sum + report.outcomes.victory, 0),
    annexed: reports.reduce((sum, report) => sum + report.outcomes.annexed, 0),
    white_peace: reports.reduce((sum, report) => sum + report.outcomes.white_peace, 0),
    exhaustion: reports.reduce((sum, report) => sum + report.outcomes.exhaustion, 0),
    collapse: reports.reduce((sum, report) => sum + report.outcomes.collapse, 0),
  };
  return {
    declaredWars: reports.reduce((sum, report) => sum + report.declaredWars, 0),
    warsEnded: totalWars,
    campaigns: totalCampaigns,
    aggressorWinRate: totalCampaigns === 0 ? 0 : totalAggressorWins / totalCampaigns,
    outcomes,
    totalCasualties: reports.reduce((sum, report) => sum + report.totalCasualties, 0),
    totalFoodPaid: reports.reduce((sum, report) => sum + report.totalFoodPaid, 0),
    totalMaterialsPaid: reports.reduce((sum, report) => sum + report.totalMaterialsPaid, 0),
    shortageEvents: reports.reduce((sum, report) => sum + report.shortageEvents, 0),
    indemnityCurrencyTotal: reports.reduce((sum, report) => sum + report.indemnityCurrencyTotal, 0),
  };
}

describe('M6 war numeric distribution report', () => {
  it('reports fixed-seed outcome/duration/casualty/cost distributions against the bare baseline and T-knob sweep', () => {
    expect(M6_NPC_WAR_BP).toBe(250);
    const baseline = SEEDS.map((seed) => runScenario(seed, BASELINE, M6_NPC_WAR_BP, MONTHS));
    const enhanced = SEEDS.map((seed) => runScenario(seed, ENHANCED, M6_NPC_WAR_BP, MONTHS));
    const all = [...baseline, ...enhanced];
    for (const report of all) {
      expect(report.finalCurrencyTotal).toBe(144);
      expect(report.finalPopulationPlusCasualties).toBe(6000);
      expect(report.declaredWars).toBeGreaterThan(0);
      expect(report.warsEnded).toBeGreaterThan(0);
      expect(report.campaigns).toBeGreaterThan(0);
      expect(report.durationMonths.max).toBeLessThanOrEqual(BASE_WAR_RULES.campaign.exhaustionMonths);
      const outcomeSum = Object.values(report.outcomes).reduce((left, right) => left + right, 0);
      expect(outcomeSum).toBe(report.warsEnded);
      expect(report.aggressorWinRate).toBeGreaterThan(0.2);
      expect(report.aggressorWinRate).toBeLessThan(0.8);
      expect(report.maxTruceCount).toBeLessThanOrEqual(BASE_WAR_RULES.maxTruces);
      expect(report.foodAmountsObserved).toEqual(report.config === 'enhanced' ? [3] : [4]);
      expect(report.materialsConsumptionOps).toBeGreaterThan(0);
      expect(report.foodConsumptionOps).toBeGreaterThan(0);
    }
    const baselineAggregate = aggregate(baseline);
    const enhancedAggregate = aggregate(enhanced);
    expect(baselineAggregate.shortageEvents + enhancedAggregate.shortageEvents).toBeGreaterThan(0);
    // Knowledge k-07 pays 3 food instead of 4; the enhanced theatre still conserves currency and population.
    expect(enhancedAggregate.totalFoodPaid / Math.max(1, enhancedAggregate.warsEnded))
      .toBeLessThan(baselineAggregate.totalFoodPaid / Math.max(1, baselineAggregate.warsEnded) * 1.35);
    expect(enhancedAggregate.aggressorWinRate).toBeLessThanOrEqual(baselineAggregate.aggressorWinRate + 0.03);

    const knobValues = [125, 250, 500] as const;
    const knobRows = knobValues.map((npcBP) => {
      const reports = SEEDS.map((seed) => runScenario(seed, BASELINE, npcBP, KNOB_MONTHS));
      const summary = aggregate(reports);
      return {
        npcBP,
        declaredWars: summary.declaredWars,
        warsEnded: summary.warsEnded,
        campaigns: summary.campaigns,
        aggressorWinRate: Number(summary.aggressorWinRate.toFixed(4)),
        outcomes: summary.outcomes,
        meanDurationMonths: Number((reports.reduce((sum, report) => sum + report.durationMonths.p50, 0) / reports.length).toFixed(2)),
        meanCasualtiesPerWar: Number((reports.reduce((sum, report) => sum + report.casualtiesPerWar.p50, 0) / reports.length).toFixed(2)),
        shortageEvents: summary.shortageEvents,
        totalFoodPaid: summary.totalFoodPaid,
        indemnityCurrencyTotal: summary.indemnityCurrencyTotal,
      };
    });
    const byKnob = new Map(knobRows.map((row) => [row.npcBP, row]));

    const report = {
      driver: '4 nations x 2 settlements (pop 750 each, 8 settlements, initial capital stocks food 40 / materials 12, currency 18 each = 144); complete province adjacency; legitimacy pinned to 3000 before each month; no replenishment and no player commands, so supply shortages appear as capital stocks deplete',
      npcWarBP: M6_NPC_WAR_BP,
      monthsPerSeed: MONTHS,
      knobMonthsPerSeed: KNOB_MONTHS,
      seeds: SEEDS,
      configs: {
        baseline: 'no knowledge, no garrison',
        enhanced: 'knowledge-04/07/08 known + one active garrison at each capital',
      },
      perSeed: all,
      aggregate: {
        baseline: baselineAggregate,
        enhanced: enhancedAggregate,
      },
      knobSensitivity: knobRows,
    };
    console.log(`WAR_DISTRIBUTION_REPORT ${JSON.stringify(report)}`);
    for (const row of knobRows) {
      expect(row.warsEnded).toBeGreaterThan(0);
      expect(row.campaigns).toBeGreaterThan(0);
    }
    expect(byKnob.get(500)!.declaredWars).toBeGreaterThan(byKnob.get(125)!.declaredWars);
  });
});
