import { describe, expect, it } from 'vitest';

import { advanceM7Month, type M7ArchiveBudgetContext } from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { formatSequenceId } from '../../src/simulation/core/ids';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
import {
  M7_ARTIFACT_MAX_BAND_BP,
  M7_ARTIFACT_MIN_BAND_BP,
  M7_ARTIFACT_PROVENANCE_CAP,
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_BREAKTHROUGH_BASE_BP,
  M7_BREAKTHROUGH_MONTHLY_CAP,
  M7_CONFRONT_BASE_BP,
  M7_CONFRONT_MAX_BP,
  M7_CONFRONT_MIN_BP,
  M7_CREATURE_GUARD_BP,
  M7_CREATURE_GOAL_MONTHS,
  M7_CREATURE_MAUL_BP,
  M7_CREATURE_MAUL_VITALITY,
  M7_CREATURE_MAX_GOALS,
  M7_CREATURE_MEMORY_CAP,
  M7_CREATURE_OBLIGATIONS_CAP,
  M7_MAX_ACTIVE_PACTS,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_AWAKENED_PER_CHARACTER,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CREATURE,
  M7_PACT_BREACH_LIMIT,
  M7_PACT_MONTHLY_CAP,
  M7_REALM_ENTRY_COST_MATERIALS,
  M7_REALM_MAX_FAILS,
  M7_REALM_MAX_STAY_MONTHS,
  M7_REALM_MAX_TRAP_MONTHS,
  M7_REALM_TRAP_BP,
  M7_REALM_TRIAL_BP,
  M7_REALM_TRIALS_TO_BLESSING,
  M7_RUIN_APPROACH_BOLD_BP,
  M7_RUIN_EROSION_MONTHS,
  M7_RUIN_MAX_EXPLORATIONS,
  M7_RUIN_WOUND_VITALITY,
  m7CreatureId,
  m7GoalId,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import type { M7SupernaturalPactView } from '../../src/simulation/supernatural/types';
import { M7_RUIN_FORMULA_BP } from '../../src/simulation/supernatural/ruins';
import {
  runM7MonthlyStages,
  type M7MonthlyCharacterView,
  type M7MonthlyConfig,
  type M7MonthlyContent,
  type M7MonthlyInput,
  type M7MonthlyResult,
} from '../../src/simulation/supernatural/monthly';
import type { M7CreatureRuleConfig } from '../../src/simulation/supernatural/creatures';
import type { PactContentProjection, PactLimits } from '../../src/simulation/supernatural/pacts';

/**
 * Constructed-state unit/integration evidence for the M7-2 seek_pact priority
 * and pact-eligibility wiring. None of these cases are S-A natural-scenario
 * evidence or natural acceptance gate counts; the positive chain also runs
 * through the real `advanceM7Month` entry and schema validation.
 */

const REGISTRY = createM7ContentRegistry();
const SCHEMA = createM7WorldStateSchema(m7Content(REGISTRY));
const CONTENT = m7Content(REGISTRY);

const CREATURE_RULES: M7CreatureRuleConfig = {
  maxGoals: M7_CREATURE_MAX_GOALS,
  maxMemory: M7_CREATURE_MEMORY_CAP,
  maxObligations: M7_CREATURE_OBLIGATIONS_CAP,
  maulBP: M7_CREATURE_MAUL_BP,
  maulVitality: M7_CREATURE_MAUL_VITALITY,
  goalMonths: M7_CREATURE_GOAL_MONTHS,
  confrontBaseBP: M7_CONFRONT_BASE_BP,
  confrontMinBP: M7_CONFRONT_MIN_BP,
  confrontMaxBP: M7_CONFRONT_MAX_BP,
};

const PACT_LIMITS: PactLimits = {
  maxActivePacts: M7_MAX_ACTIVE_PACTS,
  maxPactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
  maxPactsPerCreaturePatron: M7_MAX_PACTS_PER_CREATURE,
  maxPactsPerRuinPatron: M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  maxPactsPerRealmPatron: M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  breachLimit: M7_PACT_BREACH_LIMIT,
  creatureMemoryCap: M7_CREATURE_MEMORY_CAP,
  maxPactMonthlyEvents: M7_PACT_MONTHLY_CAP,
};

const MONTHLY_CONFIG: M7MonthlyConfig = {
  ruin: {
    ...M7_RUIN_FORMULA_BP,
    creatureGuardBonusBP: M7_CREATURE_GUARD_BP,
    boldShiftBP: M7_RUIN_APPROACH_BOLD_BP,
    maxExplorations: M7_RUIN_MAX_EXPLORATIONS,
    woundVitality: M7_RUIN_WOUND_VITALITY,
    erosionCollapseMonths: M7_RUIN_EROSION_MONTHS,
  },
  artifact: {
    provenanceCap: M7_ARTIFACT_PROVENANCE_CAP,
    maxHeldPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
    minBandBP: M7_ARTIFACT_MIN_BAND_BP,
    maxBandBP: M7_ARTIFACT_MAX_BAND_BP,
  },
  creature: CREATURE_RULES,
  pact: PACT_LIMITS,
  realm: {
    trapBP: M7_REALM_TRAP_BP,
    trialBP: M7_REALM_TRIAL_BP,
    trialsToBlessing: M7_REALM_TRIALS_TO_BLESSING,
    maxFails: M7_REALM_MAX_FAILS,
    maxStayMonths: M7_REALM_MAX_STAY_MONTHS,
    maxTrapMonths: M7_REALM_MAX_TRAP_MONTHS,
    entryCostMaterials: M7_REALM_ENTRY_COST_MATERIALS,
    materialsResourceId: 'materials',
  },
  breakthrough: {
    paths: [],
    breakthroughBaseBP: M7_BREAKTHROUGH_BASE_BP,
    probabilityScaleBP: 10_000,
    maxAwakenedBeings: M7_MAX_AWAKENED_BEINGS,
    maxAwakenedPerCharacter: M7_MAX_AWAKENED_PER_CHARACTER,
    monthlyAchievementCap: M7_BREAKTHROUGH_MONTHLY_CAP,
    decayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
    endMonths: M7_AWAKENED_END_MONTHS,
  },
};

const MONTHLY_CONTENT: M7MonthlyContent = {
  ruinBlueprints: [],
  artifactBlueprints: [],
  creatureSpecies: CONTENT.creatureSpecies.map((species) => ({
    speciesId: species.speciesId,
    habitatProvinceIds: species.habitatProvinceIds,
    mightBP: species.mightBP,
  })),
  breakthroughPaths: [],
  pactContent: CONTENT as unknown as PactContentProjection,
};

const TEST_SPECIES = CONTENT.creatureSpecies[0]!;
const TEST_CREATURE_ID = m7CreatureId(TEST_SPECIES.speciesId);
const TEST_PROVINCE = TEST_SPECIES.habitatProvinceIds[0]!;
const OTHER_PROVINCE = CONTENT.creatureSpecies[1]!.habitatProvinceIds[0]!;
const TEST_SETTLEMENT = 'shinobi-m3:settlement-s1';
const TEST_MONTH = 1;

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function nextArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function authorityOf(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

function provinceOfLocation(locationId: string): string | null {
  const map = REGISTRY.m3Map();
  if (map.provinceIds.includes(locationId)) return locationId;
  return map.settlements.find((settlement) => settlement.settlementId === locationId)?.provinceId ?? null;
}

function findStagingTarget(state: M7WorldState): { creatureId: string; provinceId: string } {
  const ruinProvinces = new Set(state.supernatural.ruins.map((ruin) => ruin.provinceId));
  const realmLocations = new Set(state.supernatural.realms.map((realm) => realm.realmLocationId));
  const visitors = new Set(
    state.supernatural.realms
      .map((realm) => realm.visitorCharacterId)
      .filter((id): id is string => id !== null),
  );
  const spenderProvinces = new Set(
    state.characters
      .filter((character) => character.status === 'living'
        && !visitors.has(character.characterId)
        && authorityOf(state, character.characterId).some((permission) => permission.startsWith('account.spend:')))
      .map((character) => provinceOfLocation(character.locationId))
      .filter((province): province is string => province !== null),
  );
  for (const creature of state.supernatural.creatures) {
    if (creature.status !== 'active') continue;
    const species = CONTENT.creatureSpeciesRecord(creature.speciesId);
    for (const provinceId of species.habitatProvinceIds) {
      if (ruinProvinces.has(provinceId) || realmLocations.has(provinceId)) continue;
      if (spenderProvinces.has(provinceId)) return { creatureId: creature.creatureId, provinceId };
    }
  }
  throw new Error('staging fixture has no ruin-free province with a spender and a creature habitat');
}

interface ConstructedOptions {
  readonly charBProvince?: string;
  readonly charBRealmBound?: boolean;
  readonly charBImprisoned?: boolean;
  readonly charBSpend?: boolean;
  readonly pactMode?: 'none' | 'patron-two' | 'world-eight' | 'partner-one' | 'ruin-candidate-only';
}

function stagedPact(serial: number, partnerCharacterId: string): M7SupernaturalPactView {
  const rule = CONTENT.pactRule('beast_bond');
  return {
    pactId: formatSequenceId('pact', serial),
    kind: 'beast_bond',
    patronRef: { kind: 'creature', id: TEST_CREATURE_ID },
    partnerCharacterId,
    settlementId: TEST_SETTLEMENT,
    titheResourceId: rule.titheResourceId,
    titheAmount: rule.titheAmount,
    startedMonthIndex: 0,
    termMonths: rule.termMonths,
    breachCount: 0,
    trigger: 'player',
  };
}

function constructedInput(options: ConstructedOptions = {}): M7MonthlyInput {
  const charBProvince = options.charBProvince ?? TEST_PROVINCE;
  const privileges = new Map<string, readonly string[]>();
  if (options.charBSpend !== false) privileges.set('char-b', [TEST_SETTLEMENT]);
  if (options.pactMode === 'ruin-candidate-only') privileges.set('char-c', [TEST_SETTLEMENT]);

  const characters: M7MonthlyCharacterView[] = [
    {
      characterId: 'char-a',
      status: 'living',
      vitality: 500,
      locationId: TEST_PROVINCE,
      provinceId: TEST_PROVINCE,
      activeActivityId: null,
      captive: false,
      hasAcceptedContract: false,
      realmBound: false,
      permissions: [],
    },
    {
      characterId: 'char-b',
      status: 'living',
      vitality: 500,
      locationId: charBProvince,
      provinceId: charBProvince,
      activeActivityId: null,
      captive: options.charBImprisoned === true,
      hasAcceptedContract: false,
      realmBound: options.charBRealmBound === true,
      permissions: [],
    },
    {
      characterId: 'char-c',
      status: 'living',
      vitality: 500,
      locationId: OTHER_PROVINCE,
      provinceId: OTHER_PROVINCE,
      activeActivityId: null,
      captive: false,
      hasAcceptedContract: false,
      realmBound: false,
      permissions: [],
    },
  ];

  let pacts: M7SupernaturalPactView[] = [];
  if (options.pactMode === 'patron-two' || options.pactMode === 'ruin-candidate-only') {
    pacts = [stagedPact(1, 'char-x'), stagedPact(2, 'char-y')];
  } else if (options.pactMode === 'world-eight') {
    pacts = Array.from({ length: 8 }, (_, index) => stagedPact(index + 1, `char-x${index}`));
  } else if (options.pactMode === 'partner-one') {
    pacts = [stagedPact(1, 'char-b')];
  }

  const ruins = options.pactMode === 'ruin-candidate-only'
    ? [{
      ruinId: 'ruin-test-candidate',
      blueprintId: 'shinobi-m7:ruin-test-blueprint',
      provinceId: OTHER_PROVINCE,
      status: 'open' as const,
      wardBroken: true,
      explorationCount: 0,
      erosionMonths: 0,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
    }]
    : [];

  return {
    monthIndex: TEST_MONTH,
    monthEvents: [],
    supernatural: {
      nextPactSerial: pacts.length + 1,
      nextBreakthroughSerial: 1,
      ruins,
      artifacts: [],
      creatures: [{
        creatureId: TEST_CREATURE_ID,
        speciesId: TEST_SPECIES.speciesId,
        provinceId: TEST_PROVINCE,
        status: 'active',
        goals: [],
        memory: [],
        obligations: [],
        cooldownUntilMonthIndex: null,
      }],
      pacts,
      realms: [],
      awakened: [],
    },
    characters,
    heirs: [],
    accounts: [
      { settlementId: TEST_SETTLEMENT, resourceId: 'food', balance: 100 },
      { settlementId: TEST_SETTLEMENT, resourceId: 'materials', balance: 100 },
    ],
    settlementIds: [TEST_SETTLEMENT],
    knowledge: [],
    content: MONTHLY_CONTENT,
    config: MONTHLY_CONFIG,
    authority: {
      canSpend: (characterId, settlementId) => privileges.get(characterId)?.includes(settlementId) ?? false,
    },
    rng: { nextInt: () => 0 },
    eventSequenceBase: 0,
  };
}

function runConstructed(options: ConstructedOptions = {}): M7MonthlyResult {
  return runM7MonthlyStages(constructedInput(options));
}

function creatureOf(result: M7MonthlyResult) {
  return result.supernatural.creatures.find((creature) => creature.creatureId === TEST_CREATURE_ID)!;
}

function encounterEventsForCreature(result: M7MonthlyResult) {
  return result.events.filter((event) => event.type === 'creature_encounter_resolved'
    && (event.payload as { readonly creatureId?: string }).creatureId === TEST_CREATURE_ID);
}

function pactFormedForCreaturePatron(result: M7MonthlyResult) {
  return result.events.filter((event) => event.type === 'pact_formed'
    && (event.payload as { readonly patronRef?: { readonly kind?: string; readonly id?: string } }).patronRef?.kind === 'creature'
    && (event.payload as { readonly patronRef?: { readonly kind?: string; readonly id?: string } }).patronRef?.id === TEST_CREATURE_ID);
}

describe('M7 C13 D39 creature goal priority and pact eligibility wiring', () => {
  it('M7-2 itself selects seek_pact and M7-3 forms a creature-patron NPC pact in the same month through the real engine month', () => {
    // RED-first evidence (old implementation): this same fresh-world staging
    // failed `expected [ 'wander' ] to deeply equal [ 'seek_pact' ]` because
    // M7-2 chose hunt for the target creature and M7-3 formed no pact.
    const seed = 'm7-creature-pact-priority-1';
    const fresh = createM7World({ seed, registry: REGISTRY });
    const staged = structuredClone(fresh);
    const target = findStagingTarget(staged);
    const targetCreature = staged.supernatural.creatures.find((creature) => creature.creatureId === target.creatureId)!;
    const expectedElevenChanges = staged.events.length;

    staged.supernatural.creatures = staged.supernatural.creatures.map((creature) => {
      if (creature.creatureId === targetCreature.creatureId) {
        return { ...creature, provinceId: target.provinceId, goals: [], cooldownUntilMonthIndex: null };
      }
      // Freeze the other creatures on a held, unexpired wander goal so only the
      // target can enter M7-2 target selection (their regions stay ruin-guarded).
      return {
        ...creature,
        goals: [{
          goalId: m7GoalId(creature.creatureId, 0, 'wander'),
          kind: 'wander' as const,
          targetRef: null,
          startedMonthIndex: 0,
          expiresMonthIndex: null,
        }],
      };
    });
    expect(SCHEMA.safeParse(staged).success).toBe(true);

    const outcome = advanceM7Month({
      state: staged,
      archive: nextArchive(staged),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status === 'rejected') {
      throw new Error(`advanceM7Month rejected: ${outcome.result.code} ${outcome.result.message}`);
    }
    expect(outcome.result.status).toBe('applied');
    const advanced = outcome.state;
    expect(SCHEMA.safeParse(advanced).success).toBe(true);
    const newEvents = advanced.events.slice(expectedElevenChanges);
    const targetState = advanced.supernatural.creatures.find((creature) => creature.creatureId === targetCreature.creatureId)!;

    // M7-2 selected seek_pact (not hunt) even though living hunt targets exist in its province.
    expect(targetState.goals.map((goal) => goal.kind)).toEqual(['seek_pact']);
    expect(targetState.goals[0]!.targetRef).toBeNull();
    expect(newEvents.filter((event) => event.type === 'creature_encounter_resolved'
      && (event.payload as { readonly creatureId?: string }).creatureId === targetCreature.creatureId)).toEqual([]);

    // M7-3 revalidated the hypothetical opportunity and formed the NPC pact in the same month.
    const formed = newEvents.filter((event) => event.type === 'pact_formed'
      && (event.payload as { readonly patronRef?: { readonly kind?: string; readonly id?: string } }).patronRef?.kind === 'creature'
      && (event.payload as { readonly patronRef?: { readonly kind?: string; readonly id?: string } }).patronRef?.id === targetCreature.creatureId);
    expect(formed).toHaveLength(1);
    expect(formed[0]!.payload).toMatchObject({
      kind: expect.stringMatching(/^(beast_bond|guardian_ward)$/),
      patronRef: { kind: 'creature', id: targetCreature.creatureId },
      trigger: 'npc',
    });
  });

  it('rejects seek_pact when pact eligibility gates fail even though a hunt target exists (constructed monthly evidence)', () => {
    // RED-first evidence (old implementation): the eligible run below returned
    // `[ 'wander' ]` (hunt resolved) instead of `[ 'seek_pact' ]`.
    const eligible = runConstructed();
    expect(creatureOf(eligible).goals.map((goal) => goal.kind)).toEqual(['seek_pact']);
    expect(creatureOf(eligible).goals[0]!.targetRef).toBeNull();
    expect(pactFormedForCreaturePatron(eligible)).toHaveLength(1);

    const rejected: readonly { readonly label: string; readonly options: ConstructedOptions; readonly ruinPactFormed?: boolean }[] = [
      { label: 'creature patron full (2)', options: { pactMode: 'patron-two' } },
      { label: 'world active pact cap full (8)', options: { pactMode: 'world-eight' } },
      { label: 'candidate character already has one pact', options: { pactMode: 'partner-one' } },
      { label: 'candidate character in a different province', options: { charBProvince: OTHER_PROVINCE } },
      { label: 'candidate character is realm-bound', options: { charBRealmBound: true } },
      { label: 'candidate character is imprisoned', options: { charBImprisoned: true } },
      { label: 'candidate character has no spend authority', options: { charBSpend: false } },
      { label: 'only a non-creature patron candidate exists', options: { pactMode: 'ruin-candidate-only' }, ruinPactFormed: true },
    ];
    for (const { label, options, ruinPactFormed } of rejected) {
      const result = runConstructed(options);
      const goals = creatureOf(result).goals;
      expect(goals.map((goal) => goal.kind), label).toEqual(['wander']);
      expect(goals[0]!.targetRef, label).toBeNull();
      const encounters = encounterEventsForCreature(result);
      expect(encounters, label).toHaveLength(1);
      expect(encounters[0]!.payload, label).toMatchObject({ characterId: 'char-a', source: 'hunt', approach: 'hunt' });
      expect(pactFormedForCreaturePatron(result), label).toHaveLength(0);
      if (ruinPactFormed === true) {
        expect(result.events.some((event) => event.type === 'pact_formed'
          && (event.payload as { readonly patronRef?: { readonly kind?: string } }).patronRef?.kind === 'ruin'), label).toBe(true);
      }
    }
  });
});
