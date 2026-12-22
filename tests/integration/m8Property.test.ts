import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  executeM8Command,
  type M8ArchiveBudgetContext,
  type M8CommandOutcome,
} from '../../src/simulation/core/m8Engine';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { checkM8WorldInvariants, hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import type { M8ArchiveEvent, M8WorldState } from '../../src/simulation/core/m8Types';

const REGISTRY = createM8ContentRegistry();

interface EventView {
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly eventFormatVersion?: number;
  readonly budgetClass?: string;
  readonly commandExecutionId?: string | null;
  readonly payload: Record<string, unknown>;
}

function view(event: M8ArchiveEvent): EventView {
  return event as unknown as EventView;
}

function contractFactsFor(state: M8WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function currentArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m8-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M8ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M8ArchiveEvent[]>();
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M8ArchiveBudgetContext['budget']['emissions'] = current.flatMap((event) => {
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
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    return [{
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' && typeof payload?.contractId === 'string'
        ? payload.contractId : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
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

function selectOutcome(state: M8WorldState, characterId: string, commandId: string): M8CommandOutcome {
  return executeM8Command(state, {
    kind: 'select_start_character',
    commandId,
    actorId: 'player',
    characterId,
  }, currentArchive(state));
}

function livingIds(state: M8WorldState): string[] {
  return state.characters
    .filter((character) => character.status === 'living')
    .map((character) => character.characterId as string)
    .sort(compareStableIds);
}

function actorOf(state: M8WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M8 property world has no controlled character');
  return actor;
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
  action: fc.integer({ min: 0, max: 4 }),
  target: fc.integer({ min: 0, max: 9_999 }),
  option: fc.integer({ min: 0, max: 9_999 }),
});

const scenarioArb: fc.Arbitrary<PropertyScenario> = fc.record({
  seedInt: fc.integer({ min: 0, max: 20_000 }),
  steps: fc.array(stepArb, { minLength: 3, maxLength: 6 }),
});

function assertSelectionWindowInvariant(state: M8WorldState, label: string): void {
  const invariants = checkM8WorldInvariants(state);
  expect(invariants, `${label}: ${invariants.join('; ')}`).toEqual([]);
  const selections = state.events.filter((event) => event.type === 'historical_start_selected');
  expect(selections.length, `${label}: at most one selection event`).toBeLessThanOrEqual(1);
  if (selections.length !== 0) {
    const event = view(selections[0]!);
    // This generator starts every world as origin 'new' (startMonth 0):
    // the event can only exist in month 0 with prehistoryMonths 0.
    expect(event.monthIndex, `${label}: selection month`).toBe(0);
    expect(event.payload.prehistoryMonths, `${label}: prehistory months`).toBe(0);
    expect(event.payload.nextCharacterId, `${label}: next id`).toBe(state.politics.controlledCharacterId);
    expect(event.budgetClass, `${label}: budget class`).toBe('public_command');
    expect(typeof event.commandExecutionId === 'string' && event.commandExecutionId.length > 0).toBe(true);
    expect(event.eventFormatVersion, `${label}: event format`).toBe(8);
  }
}

const coverage = {
  appliedSelections: 0,
  closedRejections: 0,
  unavailableRejections: 0,
  advancedMonths: 0,
  appliedExplore: 0,
  rejectedExplore: 0,
};

describe('M8 invariant properties (I-17..I-20, I-19 selection window)', () => {
  it('holds I-17..I-20 across arbitrary legal command and advance sequences', { timeout: 300_000 }, () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      let state = createM8World({ seed: `m8-prop-${scenario.seedInt}`, registry: REGISTRY });
      assertSelectionWindowInvariant(state, 'initial');

      scenario.steps.forEach((step, index) => {
        const commandId = `m8-prop-sel-${scenario.seedInt}-${index}`;
        const beforeRef = state;
        if (step.action % 5 === 0 || step.action % 5 === 1) {
          // Select a living character, or occasionally a missing one to reach
          // CHARACTER_UNAVAILABLE. Repeating this action reaches both the
          // duplicate-selection (same month) and post-advance closed windows.
          const living = livingIds(state);
          const missing = step.target % 7 === 6 || living.length === 0;
          const characterId = missing
            ? 'character_zzzz'
            : living[step.target % living.length]!;
          const outcome = selectOutcome(state, characterId, commandId);
          if (outcome.result.status === 'rejected') {
            expect(['HISTORICAL_SELECTION_CLOSED', 'CHARACTER_UNAVAILABLE'],
              `${commandId} (${characterId}): ${outcome.result.code} ${outcome.result.message}`)
              .toContain(outcome.result.code);
            expect(outcome.state, `${commandId} rejected state identity`).toBe(beforeRef);
            expect(hashM8WorldState(outcome.state)).toBe(hashM8WorldState(beforeRef));
            if (outcome.result.code === 'HISTORICAL_SELECTION_CLOSED') coverage.closedRejections += 1;
            else coverage.unavailableRejections += 1;
          } else if (outcome.result.status === 'applied') {
            coverage.appliedSelections += 1;
            expect(outcome.result.events.map((event) => event.type)).toEqual(['historical_start_selected']);
            expect(outcome.state.politics.controlledCharacterId).toBe(characterId);
            state = outcome.state;
          } else {
            throw new Error(`unexpected selection status ${outcome.result.status}`);
          }
        } else if (step.action % 5 === 2 || step.action % 5 === 3) {
          const outcome = executeM8Command(state, {
            commandId: `m8-prop-adv-${scenario.seedInt}-${index}`,
            actorId: actorOf(state),
            expectedRevision: state.revision,
            kind: 'advance',
            payload: { months: 1, interruptionPolicy: 'none' },
          }, currentArchive(state));
          if (outcome.result.status === 'rejected') {
            expect(outcome.state).toBe(beforeRef);
          } else {
            expect(outcome.result.status).toBe('applied');
            coverage.advancedMonths += 1;
            state = outcome.state;
          }
        } else {
          const ruin = [...state.supernatural.ruins]
            .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[step.target % state.supernatural.ruins.length]!;
          const outcome = executeM8Command(state, {
            commandId: `m8-prop-explore-${scenario.seedInt}-${index}`,
            actorId: actorOf(state),
            expectedRevision: state.revision,
            kind: 'explore_ruin',
            payload: { actingCharacterId: actorOf(state), ruinId: ruin.ruinId, approach: step.option % 2 === 0 ? 'cautious' : 'bold' },
          }, currentArchive(state));
          if (outcome.result.status === 'applied') {
            coverage.appliedExplore += 1;
            state = outcome.state;
          } else {
            coverage.rejectedExplore += 1;
            expect(outcome.state).toBe(beforeRef);
          }
        }
        assertSelectionWindowInvariant(state, `after step ${index} (action ${step.action})`);
        // I-19 window monotonicity: once the clock leaves month 0 the retained
        // history can never gain a selection event.
        if (state.clock.monthIndex > 0) {
          expect(state.events.filter((event) => event.type === 'historical_start_selected').every(
            (event) => view(event).monthIndex === 0,
          )).toBe(true);
        }
      });
    }), { seed: 20261222, numRuns: 10 });

    // Non-vacuity: the generator reached applied selections, both closed-window
    // rejection classes, month advances and the M7 explore command family.
    expect(coverage.appliedSelections).toBeGreaterThan(0);
    expect(coverage.closedRejections).toBeGreaterThan(0);
    expect(coverage.unavailableRejections).toBeGreaterThan(0);
    expect(coverage.advancedMonths).toBeGreaterThan(0);
    expect(coverage.appliedExplore + coverage.rejectedExplore).toBeGreaterThan(0);
  });

  it('pins the duplicate-selection and post-advance counterexamples as regressions', () => {
    const seed = 'm8-prop-pinned';
    const state = createM8World({ seed, registry: REGISTRY });
    const living = livingIds(state);
    const controlled = actorOf(state);
    const first = living.find((id) => id !== controlled)!;
    const second = living.find((id) => id !== controlled && id !== first)!;

    // Counterexample shape 1: a second selection in the same start month.
    const single = selectOutcome(state, first, 'm8-pin-sel-1');
    expect(single.result.status).toBe('applied');
    if (single.result.status !== 'applied') return;
    const duplicateMonth = selectOutcome(single.state, second, 'm8-pin-sel-2');
    expect(duplicateMonth.result.status).toBe('rejected');
    if (duplicateMonth.result.status === 'rejected') {
      expect(duplicateMonth.result.code).toBe('HISTORICAL_SELECTION_CLOSED');
    }
    expect(duplicateMonth.state).toBe(single.state);
    expect(single.state.events.filter((event) => event.type === 'historical_start_selected')).toHaveLength(1);
    assertSelectionWindowInvariant(single.state, 'after duplicate-month rejection');

    // Counterexample shape 2: a selection attempted after crossing the month boundary.
    const reversed = selectOutcome(state, first, 'm8-pin-sel-3');
    expect(reversed.result.status).toBe('applied');
    if (reversed.result.status !== 'applied') return;
    const advanced = executeM8Command(reversed.state, {
      commandId: 'm8-pin-adv-1',
      actorId: actorOf(reversed.state),
      expectedRevision: reversed.state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, currentArchive(reversed.state));
    expect(advanced.result.status).toBe('applied');
    const late = selectOutcome(advanced.state, second, 'm8-pin-sel-4');
    expect(late.result.status).toBe('rejected');
    if (late.result.status === 'rejected') {
      expect(late.result.code).toBe('HISTORICAL_SELECTION_CLOSED');
    }
    expect(late.state).toBe(advanced.state);
    expect(advanced.state.clock.monthIndex).toBe(1);
    expect(advanced.state.events.filter((event) => event.type === 'historical_start_selected')).toHaveLength(1);
    assertSelectionWindowInvariant(advanced.state, 'after post-advance rejection');

    // Counterexample shape 3: replaying the same command id is a duplicate, never
    // a second event.
    const replay = selectOutcome(single.state, first, 'm8-pin-sel-1');
    expect(replay.result.status).toBe('duplicate');
    expect(replay.state).toBe(single.state);
    expect(replay.state.events.filter((event) => event.type === 'historical_start_selected')).toHaveLength(1);
  });
});
