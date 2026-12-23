import { describe, expect, it } from 'vitest';

import {
  advanceM8Month,
  executeM8Command,
  type M8ArchiveBudgetContext,
  type M8CommandOutcome,
} from '../../src/simulation/core/m8Engine';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM8World, upgradeM7StateToM8 } from '../../src/simulation/core/m8WorldCreation';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import type { M8ArchiveEvent, M8WorldState } from '../../src/simulation/core/m8Types';

const REGISTRY = createM8ContentRegistry();
const SCHEMA = createM8WorldStateSchema();

function freshWorld(seed: string): M8WorldState {
  const state = createM8World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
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
  const groups = new Map<string, M8ArchiveEvent[]>();
  const fields = (event: M8ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  for (const event of current) {
    const entry = fields(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M8ArchiveBudgetContext['budget']['emissions'] = current.flatMap((event) => {
    const entry = fields(event);
    if (!entry) return [];
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: string;
    if (entry.commandExecutionId === null) {
      source = entry.budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (entry.commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (entry.budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (entry.budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (entry.budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(entry.commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    return [{
      budgetClass: entry.budgetClass,
      source,
      commandExecutionId: entry.commandExecutionId,
      contractId: entry.budgetClass === 'contract_monthly' && typeof payload?.contractId === 'string'
        ? payload.contractId : null,
      settlementId: entry.budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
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

function nextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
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

type Step =
  | { readonly kind: 'select'; readonly targetOffset: number }
  | { readonly kind: 'explore_ruin'; readonly approach: 'cautious' | 'bold' }
  | { readonly kind: 'advance'; readonly months: number };

interface RunRecord {
  readonly state: M8WorldState;
  readonly statuses: readonly string[];
  readonly events: readonly M8ArchiveEvent[];
  readonly hashes: readonly string[];
}

function runScript(seed: string, steps: readonly Step[]): RunRecord {
  let state = freshWorld(seed);
  const statuses: string[] = [];
  const events: M8ArchiveEvent[] = [];
  const hashes: string[] = [hashM8WorldState(state)];
  let counter = 0;
  for (const step of steps) {
    counter += 1;
    const commandId = `det-cmd-${counter}`;
    let outcome: M8CommandOutcome;
    if (step.kind === 'select') {
      const living = state.characters
        .filter((character) => character.status === 'living')
        .map((character) => character.characterId as string)
        .sort(compareStableIds);
      const actor = state.politics.controlledCharacterId;
      const target = living.filter((id) => id !== actor)[step.targetOffset % Math.max(1, living.length - 1)] ?? living[0]!;
      outcome = executeM8Command(state, {
        kind: 'select_start_character',
        commandId,
        actorId: 'player',
        characterId: target,
      }, currentArchive(state));
    } else if (step.kind === 'explore_ruin') {
      const actor = state.politics.controlledCharacterId!;
      const actorRecord = state.characters.find((character) => character.characterId === actor)!;
      const targetRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === actorRecord.locationId)
        ?? [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
      outcome = executeM8Command(state, {
        commandId,
        actorId: actor,
        expectedRevision: state.revision,
        kind: 'explore_ruin',
        payload: { actingCharacterId: actor, ruinId: targetRuin.ruinId, approach: step.approach },
      }, currentArchive(state));
    } else {
      const actor = state.politics.controlledCharacterId!;
      outcome = executeM8Command(state, {
        commandId,
        actorId: actor,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: step.months, interruptionPolicy: 'none' },
      }, currentArchive(state));
    }
    statuses.push(outcome.result.status === 'rejected' ? `rejected:${outcome.result.code}` : outcome.result.status);
    if (outcome.result.status === 'applied' || outcome.result.status === 'interrupted') {
      events.push(...outcome.result.events);
      state = outcome.state;
    }
    expect(SCHEMA.safeParse(state).success).toBe(true);
    hashes.push(hashM8WorldState(state));
  }
  return { state, statuses, events, hashes };
}

const SCRIPT: readonly Step[] = [
  { kind: 'select', targetOffset: 0 },
  { kind: 'explore_ruin', approach: 'cautious' },
  { kind: 'advance', months: 1 },
  { kind: 'select', targetOffset: 1 },
  { kind: 'explore_ruin', approach: 'bold' },
  { kind: 'advance', months: 2 },
];

describe('M8 determinism and replay compatibility (design §4.3)', () => {
  it('produces identical hashes, events and command statuses for the same seed and command sequence', () => {
    const left = runScript('m8-determinism-1', SCRIPT);
    const right = runScript('m8-determinism-1', SCRIPT);
    expect(left.statuses).toEqual(right.statuses);
    expect(left.hashes).toEqual(right.hashes);
    expect(hashM8WorldState(left.state)).toBe(hashM8WorldState(right.state));
    expect(JSON.stringify(left.events)).toBe(JSON.stringify(right.events));
    expect(left.state).toEqual(right.state);
    // Non-vacuous: selection applied, one selection event, months applied.
    expect(left.statuses[0]).toBe('applied');
    expect(left.statuses[3]).toBe('rejected:HISTORICAL_SELECTION_CLOSED');
    expect(left.state.clock.monthIndex).toBe(3);
    expect(left.state.events.filter((event) => event.type === 'historical_start_selected')).toHaveLength(1);
    expect(left.events.length).toBeGreaterThan(0);
    expect(left.hashes.length).toBe(SCRIPT.length + 1);
  });

  it('is identical before and after a schema-validated JSON save/reload round trip', () => {
    const before = runScript('m8-determinism-resume', SCRIPT.slice(0, 3));
    const resumedState = SCHEMA.parse(JSON.parse(JSON.stringify(before.state))) as M8WorldState;
    expect(hashM8WorldState(resumedState)).toBe(hashM8WorldState(before.state));
    expect(resumedState).toEqual(before.state);

    const uninterrupted = runScript('m8-determinism-resume', SCRIPT);
    const tailSteps = SCRIPT.slice(3);
    let state = resumedState;
    const tailStatuses: string[] = [];
    const tailEvents: M8ArchiveEvent[] = [];
    let counter = 3;
    for (const step of tailSteps) {
      counter += 1;
      const commandId = `det-cmd-${counter}`;
      let outcome: M8CommandOutcome;
      if (step.kind === 'select') {
        const living = state.characters
          .filter((character) => character.status === 'living')
          .map((character) => character.characterId as string)
          .sort(compareStableIds);
        const actor = state.politics.controlledCharacterId;
        const target = living.filter((id) => id !== actor)[step.targetOffset % Math.max(1, living.length - 1)] ?? living[0]!;
        outcome = executeM8Command(state, {
          kind: 'select_start_character', commandId, actorId: 'player', characterId: target,
        }, currentArchive(state));
      } else if (step.kind === 'explore_ruin') {
        const actor = state.politics.controlledCharacterId!;
        const actorRecord = state.characters.find((character) => character.characterId === actor)!;
        const targetRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === actorRecord.locationId)
          ?? [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
        outcome = executeM8Command(state, {
          commandId,
          actorId: actor,
          expectedRevision: state.revision,
          kind: 'explore_ruin',
          payload: { actingCharacterId: actor, ruinId: targetRuin.ruinId, approach: step.approach },
        }, currentArchive(state));
      } else {
        const actor = state.politics.controlledCharacterId!;
        outcome = executeM8Command(state, {
          commandId,
          actorId: actor,
          expectedRevision: state.revision,
          kind: 'advance',
          payload: { months: step.months, interruptionPolicy: 'none' },
        }, currentArchive(state));
      }
      tailStatuses.push(outcome.result.status === 'rejected' ? `rejected:${outcome.result.code}` : outcome.result.status);
      if (outcome.result.status === 'applied' || outcome.result.status === 'interrupted') {
        tailEvents.push(...outcome.result.events);
        state = outcome.state;
      }
    }
    expect(tailStatuses).toEqual(uninterrupted.statuses.slice(3));
    expect(JSON.stringify(tailEvents)).toBe(JSON.stringify(uninterrupted.events.slice(before.events.length)));
    expect(hashM8WorldState(state)).toBe(hashM8WorldState(uninterrupted.state));
    expect(state).toEqual(uninterrupted.state);
  });

  it('advances identically through advanceM8Month and through the advance command', () => {
    const base = freshWorld('m8-determinism-advance');
    const target = base.characters.find((character) =>
      character.characterId !== base.politics.controlledCharacterId && character.status === 'living')!;
    const selected = executeM8Command(base, {
      kind: 'select_start_character',
      commandId: 'det-select-1',
      actorId: 'player',
      characterId: target.characterId,
    }, currentArchive(base));
    expect(selected.result.status).toBe('applied');
    const start = selected.state;

    const direct = advanceM8Month({ state: start, archive: nextArchive(start), interruptionPolicy: 'none' });
    expect(direct.result.status).toBe('applied');
    const viaCommand = executeM8Command(start, {
      commandId: 'det-advance-1',
      actorId: start.politics.controlledCharacterId!,
      expectedRevision: start.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, currentArchive(start));
    expect(viaCommand.result.status).toBe('applied');
    if (direct.result.status !== 'applied' || viaCommand.result.status !== 'applied') return;
    // Only the outer command-log entry differs (advance records itself).
    expect(viaCommand.state.commandLog.slice(0, direct.state.commandLog.length))
      .toEqual(direct.state.commandLog);
    expect(viaCommand.state.commandLog.length).toBe(direct.state.commandLog.length + 1);
    const stripOuterLog = {
      ...viaCommand.state,
      commandLog: viaCommand.state.commandLog.slice(0, direct.state.commandLog.length),
    };
    expect(hashM8WorldState(stripOuterLog)).toBe(hashM8WorldState(direct.state));
    expect(viaCommand.state.clock.monthIndex).toBe(1);
    expect(viaCommand.state.revision).toBe(direct.state.revision);
    expect(JSON.stringify(viaCommand.result.events)).toBe(JSON.stringify(direct.result.events));
  });

  it('upgrades an M7 state deterministically and idempotently for the same source and origin', () => {
    const m7 = createM7World({ seed: 'm8-determinism-upgrade', registry: REGISTRY });
    const sourceJson = JSON.stringify(m7);
    const first = upgradeM7StateToM8(m7, { registry: REGISTRY, origin: 'new' });
    const second = upgradeM7StateToM8(m7, { registry: REGISTRY, origin: 'new' });
    expect(JSON.stringify(m7)).toBe(sourceJson);
    expect(hashM8WorldState(first)).toBe(hashM8WorldState(second));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.origin).toBe('new');

    const migratedFirst = upgradeM7StateToM8(m7, { registry: REGISTRY, origin: 'migrated' });
    const migratedSecond = upgradeM7StateToM8(m7, { registry: REGISTRY, origin: 'migrated' });
    expect(migratedFirst.origin).toBe(migratedSecond.origin);
    expect(migratedFirst.worldId).toBe(migratedSecond.worldId);
    expect(hashM8WorldState(migratedFirst)).toBe(hashM8WorldState(migratedSecond));
    // Deterministic replay after migration: same command sequence -> same hash.
    const commands = (state: M8WorldState): string => {
      const outcome = executeM8Command(state, {
        commandId: 'det-migrated-advance-1',
        actorId: state.politics.controlledCharacterId!,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      }, currentArchive(state));
      expect(outcome.result.status).toBe('applied');
      return hashM8WorldState(outcome.state);
    };
    expect(commands(migratedFirst)).toBe(commands(migratedSecond));
    // Re-upgrading an already-upgraded state is rejected (no double marker).
    expect(() => upgradeM7StateToM8(first as never, { registry: REGISTRY, origin: 'new' })).toThrow();
  });
});
