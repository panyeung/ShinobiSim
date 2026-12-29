import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import { M9_MAX_PUBLIC_COMMAND_EXECUTIONS } from '../../src/simulation/core/m9Types';
import {
  executeM9Command,
  m9ExecutionBudgetFloor,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
} from '../../src/simulation/core/m9Engine';
import { createM9World } from '../../src/simulation/core/m9WorldCreation';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import type { M9BudgetEmission } from '../../src/simulation/core/m9Budget';

const ordinaryEmission = (commandExecutionId: string): M9BudgetEmission => ({
  budgetClass: 'public_command',
  source: 'ordinary_command',
  commandExecutionId,
  contractId: null,
  settlementId: null,
});

function archiveFor(
  state: M9WorldState,
  emissions: readonly M9BudgetEmission[],
  migrationSourceMonthEventCount?: number,
): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      ...(migrationSourceMonthEventCount === undefined ? {} : { migrationSourceMonthEventCount }),
      emissions,
      activeContractIdsAtMonthEntry: state.contracts
        .map(({ contractId }) => contractId)
        .sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function priorExecutions(count: number): M9BudgetEmission[] {
  return Array.from({ length: count }, (_, index) => ordinaryEmission(`cmd_prior_${index}`));
}

/** Real month-0 world with the controlled actor standing at a relic-free ruin (never a loot roll → never ARTIFACT_HOLDER_CAP). */
function stagedExploreState(): { readonly state: M9WorldState; readonly actorId: string; readonly ruinId: string } {
  const base = createM9World({ seed: 'm9-budget-floor-unit' });
  const actorId = base.politics.controlledCharacterId!;
  const ruin = base.supernatural.ruins.find((entry) => entry.remainingRelicBlueprintId === null)!;
  const state = structuredClone(base);
  state.characters.find((character) => character.characterId === actorId)!.locationId = ruin.provinceId;
  expect(state.clock.monthIndex).toBe(0);
  expect(validateM9WorldState(state)).toBeNull();
  return { state, actorId, ruinId: ruin.ruinId };
}

describe('m9ExecutionBudgetFloor (D61-e deterministic budget floor)', () => {
  it('month 0 exhausted budget: returns the same PUBLIC_COMMAND_BUDGET_EXCEEDED code as executeM9Command for explore_ruin', () => {
    const { state, actorId, ruinId } = stagedExploreState();
    const archive = archiveFor(state, priorExecutions(M9_MAX_PUBLIC_COMMAND_EXECUTIONS));
    const beforeState = canonicalJson(state);
    const beforeRng = canonicalJson(state.rng);

    const floor = m9ExecutionBudgetFloor(state, 'cmd_floor_probe', archive);
    expect(floor).toBe('PUBLIC_COMMAND_BUDGET_EXCEEDED');
    expect(canonicalJson(state)).toBe(beforeState);
    expect(canonicalJson(state.rng)).toBe(beforeRng);

    const outcome = executeM9Command(structuredClone(state), {
      commandId: 'cmd_floor_probe',
      actorId,
      expectedRevision: state.revision,
      kind: 'explore_ruin',
      payload: { actingCharacterId: actorId, ruinId, approach: 'cautious' },
    }, archive);
    expect(outcome.result.status).toBe('rejected');
    if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe(floor);
  });

  it('month 0 headroom: returns null while one more execution still fits, and state/RNG are untouched', () => {
    const { state, actorId, ruinId } = stagedExploreState();
    const archive = archiveFor(state, priorExecutions(M9_MAX_PUBLIC_COMMAND_EXECUTIONS - 1));
    const beforeState = canonicalJson(state);
    const beforeRng = canonicalJson(state.rng);

    const floor = m9ExecutionBudgetFloor(state, 'cmd_floor_probe', archive);
    expect(floor).toBeNull();
    expect(canonicalJson(state)).toBe(beforeState);
    expect(canonicalJson(state.rng)).toBe(beforeRng);

    const outcome = executeM9Command(structuredClone(state), {
      commandId: 'cmd_floor_probe',
      actorId,
      expectedRevision: state.revision,
      kind: 'explore_ruin',
      payload: { actingCharacterId: actorId, ruinId, approach: 'cautious' },
    }, archive);
    expect(outcome.result.status).toBe('applied');
  });

  it('month 0: passes migrationSourceMonthEventCount through to the same event-budget guard', () => {
    const { state } = stagedExploreState();
    // A migration source-month count without a migration event fails the guard (m9Budget.ts:238).
    const archive = archiveFor(state, priorExecutions(0), 1);
    expect(m9ExecutionBudgetFloor(state, 'cmd_floor_probe', archive)).toBe('MONTH_EVENT_BUDGET_EXCEEDED');
  });

  it('read-only property: with generated prior counts the floor passes iff one more execution fits', () => {
    const { state } = stagedExploreState();
    const beforeState = canonicalJson(state);
    const beforeRng = canonicalJson(state.rng);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 70 }), (priorCount) => {
        const archive = archiveFor(state, priorExecutions(priorCount));
        const floor = m9ExecutionBudgetFloor(state, 'cmd_floor_probe', archive);
        const fits = priorCount + 1 <= M9_MAX_PUBLIC_COMMAND_EXECUTIONS;
        expect(floor).toBe(fits ? null : 'PUBLIC_COMMAND_BUDGET_EXCEEDED');
      }),
      { numRuns: 30, seed: 20261229 },
    );
    expect(canonicalJson(state)).toBe(beforeState);
    expect(canonicalJson(state.rng)).toBe(beforeRng);
  });
});
