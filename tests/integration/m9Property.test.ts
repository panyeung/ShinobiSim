import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  advanceM8Month,
  type M8ArchiveBudgetContext,
} from '../../src/simulation/core/m8Engine';
import {
  advanceM9Month,
  executeM9Command,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
  type M9CommandOutcome,
} from '../../src/simulation/core/m9Engine';
import { M9_REJECTION_CODES } from '../../src/simulation/core/m9Commands';
import {
  createM9ContentRegistry,
} from '../../src/simulation/core/m9Content';
import {
  currentMonthBudgetCounts,
  type M9BudgetClass,
} from '../../src/simulation/core/m9Budget';
import {
  checkM9WorldInvariants,
  deriveM9ControllerId,
  deriveM9WorldId,
  hashM9WorldState,
} from '../../src/simulation/core/m9State';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_MONTH_EVENT_CAP,
  M9_MONTH_ZERO_ENVELOPE,
  M9_SCHEMA_VERSION,
  m9WorldUpgradedEventSchema,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import {
  M9_MAX_TRAITS_PER_CHARACTER,
  M9_RULE_MONTHLY_CAP,
  type M9RuleDefinition,
} from '../../src/simulation/rules/types';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import type { ContentPack, ContentRegistry } from '../../src/simulation/core/registry';

const MOD_ID = 'm9-propmod';
const SCENARIO_ID = `${MOD_ID}:scenario-prop`;
const SCENARIO_ORIGIN = `scenario:${MOD_ID}/scenario-prop`;
const TRAIT_A = `${MOD_ID}:trait-a`;
const RULE_ID = `${MOD_ID}:rule-monthly`;

const RULE_DATA: M9RuleDefinition = {
  labelKey: 'm9.prop.rule.label',
  descriptionKey: 'm9.prop.rule.description',
  trigger: { kind: 'monthly' },
  appliesTo: 'controlled_character',
  capabilities: ['read:frozen', 'write:traits', 'emit:events'],
  conditions: [{ kind: 'character.living' }],
  choices: [{
    choiceId: 'act',
    weights: { needBP: 5_000, costBP: 5_000 },
    effects: [{ kind: 'trait.add', traitId: TRAIT_A }],
  }],
  maxFiresPerWorld: 1_000,
};

const RULED_PACK: ContentPack = {
  id: MOD_ID,
  version: '1.0.0',
  definitions: [
    { id: TRAIT_A, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.prop.trait.a' } },
    { id: RULE_ID, kind: 'm9_rule', version: '1.0.0', data: RULE_DATA },
    {
      id: SCENARIO_ID,
      kind: 'm9_scenario',
      version: '1.0.0',
      data: {
        labelKey: 'm9.prop.scenario.label',
        descriptionKey: 'm9.prop.scenario.description',
        modIds: [MOD_ID],
        baseRules: 'exclude',
      },
    },
  ],
};

const RULED_REGISTRY: ContentRegistry = createM9ContentRegistry().withPacks(RULED_PACK);

interface ArchiveEventShape {
  readonly type: string;
  readonly monthIndex: number;
  readonly budgetClass?: unknown;
  readonly commandExecutionId?: unknown;
  readonly payload?: Record<string, unknown>;
  readonly participants?: unknown;
}

interface WorldShape {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly events: readonly ArchiveEventShape[];
  readonly contracts: readonly { readonly contractId: string }[];
  readonly economy: { readonly ledger: readonly { readonly monthIndex: number }[] };
}

function retagM8WorldToM9(m8: ReturnType<typeof createM8World>, seed: string, registry: ContentRegistry, origin: string): M9WorldState {
  const manifest = registry.manifest();
  const worldId = deriveM9WorldId({ contentHash: manifest.hash, seed, origin: origin as never });
  const controllerId = deriveM9ControllerId(worldId, seed);
  const markerSequence = m8.eventSequence + 1;
  const marker = m9WorldUpgradedEventSchema.parse({
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: m8.clock.monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m8.worldId,
      sourceEngineVersion: '0.10.0',
      sourceSchemaVersion: 10,
      sourceArchiveFloorSequence: m8.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m8.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId: 'f'.repeat(64),
    },
  });
  const events = [...(m8.events as unknown as unknown[]), marker];
  return {
    ...(structuredClone(m8) as unknown as Record<string, unknown>),
    schemaVersion: M9_SCHEMA_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    worldId,
    controllerId,
    origin,
    content: manifest,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...m8.diagnostics, eventsDropped: markerSequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as { readonly monthIndex: number }).monthIndex === m8.clock.monthIndex).length,
    rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
  } as unknown as M9WorldState;
}

function buildRuledWorld(seed: string): M9WorldState {
  const m8 = createM8World({ seed, registry: RULED_REGISTRY });
  return retagM8WorldToM9(m8, seed, RULED_REGISTRY, SCENARIO_ORIGIN);
}

function contractFactsOf(state: WorldShape): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function nextArchive(state: WorldShape): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsOf(state) as M9ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function contractIdOf(event: ArchiveEventShape): string | null {
  const participants = (event.participants ?? []) as readonly { readonly kind?: string; readonly id?: string }[];
  const participant = Array.isArray(participants)
    ? participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string')
    : undefined;
  if (participant?.id) return participant.id;
  return typeof event.payload?.contractId === 'string' ? event.payload.contractId : null;
}

function currentArchive(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m9-month|${state.worldId}|${monthIndex}`);
  const current = (state.events as readonly ArchiveEventShape[]).filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: ArchiveEventShape): { budgetClass: string; commandExecutionId: string | null } | null => {
    if (typeof event.budgetClass !== 'string') return null;
    return {
      budgetClass: event.budgetClass,
      commandExecutionId: typeof event.commandExecutionId === 'string' ? event.commandExecutionId : null,
    };
  };
  const groups = new Map<string, ArchiveEventShape[]>();
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions = current.flatMap((event) => {
    const fields = fieldsOf(event);
    if (!fields) return [];
    const { budgetClass, commandExecutionId } = fields;
    let source: string;
    if (commandExecutionId === null) {
      source = budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    return [{
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof event.payload?.settlementId === 'string' ? event.payload.settlementId : null)
        : null,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsOf(state) as M9ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

interface RuleFiredView {
  readonly id: string;
  readonly type: 'rule_fired';
  readonly monthIndex: number;
  readonly eventFormatVersion: number;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly visibility: string;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly causalRefs: readonly string[];
  readonly payload: {
    readonly ruleId: string;
    readonly characterId: string;
    readonly choiceId: string;
    readonly scoreBP: number;
    readonly tie: boolean;
    readonly outcomes: {
      readonly traitsAdded: readonly string[];
      readonly traitsRemoved: readonly string[];
      readonly meterChanges: readonly unknown[];
    };
  };
}

function ruleFiredViews(state: M9WorldState): RuleFiredView[] {
  return state.events
    .filter((event) => event.type === 'rule_fired')
    .map((event) => event as unknown as RuleFiredView);
}

function assertM9Invariants(state: M9WorldState, label: string): void {
  const issues = checkM9WorldInvariants(state);
  expect(issues, `${label}: ${issues.join('; ')}`).toEqual([]);
  const engineIssues = validateM9WorldState(state);
  expect(engineIssues, `${label}: ${JSON.stringify(engineIssues?.slice(0, 4))}`).toBeNull();

  const currentMonth = state.clock.monthIndex;
  const ruleViews = ruleFiredViews(state);
  const currentMonthRules = ruleViews.filter((event) => event.monthIndex === currentMonth);
  // I-32: at most 32 rule_fired per month; envelope fields fixed by the contract.
  expect(currentMonthRules.length, `${label}: I-32 monthly cap`).toBeLessThanOrEqual(M9_RULE_MONTHLY_CAP);
  for (const event of ruleViews) {
    expect(event.eventFormatVersion, `${label}: format`).toBe(M9_EVENT_FORMAT_VERSION);
    expect(event.budgetClass, `${label}: budget class`).toBe('rule_monthly');
    expect(event.visibility, `${label}: visibility`).toBe('objective');
    expect(event.causalRefs, `${label}: causal refs`).toEqual([]);
    expect(event.participants, `${label}: participants`).toEqual([{ kind: 'character', id: event.payload.characterId }]);
    expect(event.commandExecutionId, `${label}: execution id`)
      .toBe(deriveStableId('cmd', `m9-month|${state.worldId}|${event.monthIndex}`));
    expect(event.payload.scoreBP, `${label}: score`).toBeGreaterThanOrEqual(0);
    expect(event.payload.scoreBP).toBeLessThanOrEqual(10_000);
  }
  // I-32: ruleFireCounts equals the retained rule_fired events (complete archive precondition).
  expect(state.archiveFloorSequence, `${label}: complete archive floor`).toBeLessThanOrEqual(1);
  expect(state.diagnostics.eventsDropped, `${label}: complete archive drops`).toBe(0);
  const retainedByRule = new Map<string, number>();
  for (const event of ruleViews) {
    retainedByRule.set(event.payload.ruleId, (retainedByRule.get(event.payload.ruleId) ?? 0) + 1);
  }
  for (const [ruleId, recorded] of Object.entries(state.rules.ruleFireCounts)) {
    expect(recorded, `${label}: I-32 count for ${ruleId}`).toBe(retainedByRule.get(ruleId) ?? 0);
    expect(recorded, `${label}: maxFiresPerWorld`).toBeLessThanOrEqual(RULE_DATA.maxFiresPerWorld);
  }
  // I-31 rules-slice bounds.
  for (const [characterId, traits] of Object.entries(state.rules.traitIdsByCharacterId)) {
    expect(traits.length, `${label}: trait count for ${characterId}`).toBeGreaterThanOrEqual(1);
    expect(traits.length, `${label}: trait cap`).toBeLessThanOrEqual(M9_MAX_TRAITS_PER_CHARACTER);
    expect(new Set(traits).size, `${label}: unique traits`).toBe(traits.length);
    expect([...traits].sort(compareStableIds), `${label}: sorted traits`).toEqual(traits);
    for (const traitId of traits) expect(traitId, `${label}: declared trait`).toBe(TRAIT_A);
  }
  // I-33: 25-class budget recompute reconciles with retained current-month events.
  const monthEvents = state.events.filter((event) => event.monthIndex === currentMonth);
  expect(state.currentMonthEventCount, `${label}: I-33 currentMonthEventCount`).toBe(monthEvents.length);
  const monthCap = currentMonth === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP;
  expect(monthEvents.length, `${label}: I-33 month hard cap`).toBeLessThanOrEqual(monthCap);
  const classified = monthEvents.map((event) => ({
    monthIndex: event.monthIndex,
    budgetClass: (event as unknown as { readonly budgetClass: M9BudgetClass }).budgetClass,
  }));
  const counts = currentMonthBudgetCounts(classified, currentMonth);
  expect(Object.keys(counts), `${label}: 25 classes`).toHaveLength(25);
  expect(Object.values(counts).reduce((total, value) => total + value, 0), `${label}: class sum`)
    .toBe(monthEvents.length);
  expect(counts.rule_monthly, `${label}: rule_monthly count`).toBe(currentMonthRules.length);
}

interface PropertyStep {
  readonly action: number;
  readonly target: number;
  readonly option: number;
}

interface PropertyScenario {
  readonly seedInt: number;
  readonly steps: readonly PropertyStep[];
}

const stepArb: fc.Arbitrary<PropertyStep> = fc.record({
  action: fc.integer({ min: 0, max: 3 }),
  target: fc.integer({ min: 0, max: 9_999 }),
  option: fc.integer({ min: 0, max: 9_999 }),
});

const scenarioArb: fc.Arbitrary<PropertyScenario> = fc.record({
  seedInt: fc.integer({ min: 0, max: 20_000 }),
  steps: fc.array(stepArb, { minLength: 3, maxLength: 5 }),
});

const EVENT_ID_PATTERN = /^evt_[0-9a-z]+$/u;
const CMD_ID_PATTERN = /^cmd_[0-9a-z]+$/u;

function normalizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (EVENT_ID_PATTERN.test(value)) return '<evt>';
    if (CMD_ID_PATTERN.test(value)) return '<cmd>';
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => compareStableIds(left, right))
      .map(([key, entry]) => [key, normalizeValue(entry)]));
  }
  return value;
}

const FROZEN_SLICE_KEYS = [
  'characters', 'economy', 'politics', 'civics', 'supernatural', 'healthByCharacterId',
  'relationships', 'memories', 'goals', 'activities', 'clans', 'parentage', 'completedTeachings',
  'rng', 'contracts', 'clock', 'tickCount', 'revision', 'focusCharacterId', 'seed',
  'archiveFloorSequence', 'legacyEventsUnavailable',
] as const;

const coverage = {
  appliedAdvances: 0,
  rejectedCommands: 0,
  rejectedClosedSelection: 0,
  ruleFiredTotal: 0,
  validatedStates: 0,
  appliedExplore: 0,
};

describe('M9 invariants over arbitrary legal command/advance sequences (I-32, I-33; M9-T-06)', () => {
  it('holds I-32/I-33 after every applied or rejected step of arbitrary sequences on a ruled scenario world', { timeout: 300_000 }, () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      let state = buildRuledWorld(`m9-prop-${scenario.seedInt}`);
      assertM9Invariants(state, `seed ${scenario.seedInt} initial`);
      let previousCounts: Readonly<Record<string, number>> = { ...state.rules.ruleFireCounts };

      scenario.steps.forEach((step, index) => {
        const commandId = `m9-prop-cmd-${scenario.seedInt}-${index}`;
        const before = state;
        const beforeHash = hashM9WorldState(state);
        const actor = state.politics.controlledCharacterId ?? 'character_zzzz';
        let outcome: M9CommandOutcome;
        if (step.action === 0 || step.action === 1) {
          outcome = executeM9Command(state, {
            commandId,
            actorId: actor,
            expectedRevision: state.revision,
            kind: 'advance',
            payload: { months: 1, interruptionPolicy: 'none' },
          }, currentArchive(state));
        } else if (step.action === 2) {
          const living = state.characters
            .filter((character) => character.status === 'living')
            .map((character) => character.characterId as string)
            .sort(compareStableIds);
          const target = living.length === 0
            ? 'character_missing'
            : living[step.target % living.length]!;
          outcome = executeM9Command(state, {
            kind: 'select_start_character',
            commandId,
            actorId: 'player',
            characterId: target,
          }, currentArchive(state));
        } else {
          const ruin = [...state.supernatural.ruins]
            .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[step.target % Math.max(1, state.supernatural.ruins.length)]!;
          outcome = executeM9Command(state, {
            commandId,
            actorId: actor,
            expectedRevision: state.revision,
            kind: 'explore_ruin',
            payload: { actingCharacterId: actor, ruinId: ruin.ruinId, approach: step.option % 2 === 0 ? 'cautious' : 'bold' },
          }, currentArchive(state));
        }

        if (outcome.result.status === 'rejected') {
          expect(outcome.state, `${commandId}: rejected state identity`).toBe(before);
          expect(hashM9WorldState(outcome.state), `${commandId}: rejected hash`).toBe(beforeHash);
          expect(M9_REJECTION_CODES, `${commandId}: rejection code table`).toContain(outcome.result.code);
          coverage.rejectedCommands += 1;
          if (outcome.result.code === 'HISTORICAL_SELECTION_CLOSED') coverage.rejectedClosedSelection += 1;
        } else if (outcome.result.status === 'applied') {
          coverage.appliedAdvances += 1;
          if (step.action === 3) coverage.appliedExplore += 1;
          state = outcome.state;
          // I-32 monotonicity: ruleFireCounts never decreases across applied steps.
          for (const [ruleId, previous] of Object.entries(previousCounts)) {
            const next = state.rules.ruleFireCounts[ruleId] ?? 0;
            expect(next, `${commandId}: ruleFireCounts monotonic for ${ruleId}`).toBeGreaterThanOrEqual(previous);
          }
          previousCounts = { ...state.rules.ruleFireCounts };
        } else {
          expect(outcome.result.status, `${commandId}: status ${outcome.result.status}`).toBe('duplicate');
          expect(outcome.state).toBe(before);
        }
        assertM9Invariants(state, `seed ${scenario.seedInt} after step ${index} (action ${step.action})`);
        coverage.validatedStates += 1;
        coverage.ruleFiredTotal = ruleFiredViews(state).length;
      });
    }), { seed: 20261225, numRuns: 10 });

    // Non-vacuity: the generator reached applied months, rule_fired events, rejected
    // commands (closed selection window / unavailable targets) and validated states.
    expect(coverage.validatedStates).toBeGreaterThan(0);
    expect(coverage.appliedAdvances).toBeGreaterThan(0);
    expect(coverage.rejectedCommands).toBeGreaterThan(0);
    expect(coverage.rejectedClosedSelection).toBeGreaterThan(0);
    expect(coverage.ruleFiredTotal).toBeGreaterThan(0);
  });

  it('holds I-38 across generated seeds: the rule stage adds only rules and rule_fired, never touching frozen slices or RNG', { timeout: 300_000 }, () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 20_000 }), (seedInt) => {
      const seed = `m9-prop-i38-${seedInt}`;
      const m8 = createM8World({ seed, registry: RULED_REGISTRY });
      const m9 = retagM8WorldToM9(m8, seed, RULED_REGISTRY, SCENARIO_ORIGIN);
      expect(validateM9WorldState(m9)).toBeNull();

      const m8Outcome = advanceM8Month({
        state: m8,
        archive: nextArchive(m8) as unknown as M8ArchiveBudgetContext,
        interruptionPolicy: 'none',
      });
      const m9Outcome = advanceM9Month({ state: m9, archive: nextArchive(m9), interruptionPolicy: 'none' });
      expect(m8Outcome.result.status).toBe('applied');
      expect(m9Outcome.result.status).toBe('applied');
      if (m9Outcome.result.status === 'rejected') return;
      const m9State = m9Outcome.state;
      expect(validateM9WorldState(m9State)).toBeNull();

      // Non-vacuous: the controlled-character rule fires in the M9 month only.
      expect(m9State.rules.ruleFireCounts).toEqual({ [RULE_ID]: 1 });
      expect(ruleFiredViews(m9State)).toHaveLength(1);
      expect(m8Outcome.state.events.filter((event: { readonly type: string }) => event.type === 'rule_fired')).toHaveLength(0);

      // Every frozen M0–M8 slice (including the rng snapshot) equals the frozen M8
      // engine's output once the monthly-envelope ids are normalized.
      const m8State = m8Outcome.state as unknown as Record<string, unknown>;
      const m9Record = m9State as unknown as Record<string, unknown>;
      for (const key of FROZEN_SLICE_KEYS) {
        expect(JSON.stringify(normalizeValue(m8State[key])), `seed ${seed}: frozen slice ${key}`)
          .toBe(JSON.stringify(normalizeValue(m9Record[key])));
      }
    }), { seed: 20261225, numRuns: 10 });
  });
});
