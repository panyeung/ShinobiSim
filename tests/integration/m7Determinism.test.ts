import { describe, expect, it } from 'vitest';

import {
  advanceM7Month,
  executeM7Command,
  type M7ArchiveBudgetContext,
  type M7CommandOutcome,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema, hashM7WorldState } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../../src/simulation/core/m7Budget';
import type { M7ArchiveEvent, M7WorldState } from '../../src/simulation/core/m7Types';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);

function freshWorld(seed: string): M7WorldState {
  const state = createM7World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function currentArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M7ArchiveEvent[]>();
  const fields = (event: M7ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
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
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const entry = fields(event);
    if (!entry || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(entry.budgetClass)) continue;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: M7BudgetSource;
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
    const contractParticipant = ((event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [])
      .find((participant) => participant.kind === 'contract' && typeof participant.id === 'string');
    emissions.push({
      budgetClass: entry.budgetClass as M7BudgetClass,
      source,
      commandExecutionId: entry.commandExecutionId,
      contractId: entry.budgetClass === 'contract_monthly'
        ? (contractParticipant?.id ?? (typeof payload?.contractId === 'string' ? payload.contractId : null))
        : null,
      settlementId: entry.budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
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
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

type Step =
  | { readonly kind: 'explore_ruin'; readonly approach: 'cautious' | 'bold' }
  | { readonly kind: 'advance'; readonly months: number };

interface RunRecord {
  readonly state: M7WorldState;
  readonly statuses: readonly string[];
  readonly events: readonly M7ArchiveEvent[];
  readonly hashes: readonly string[];
}

/** Deterministic scripted sequence used by both fresh runs and save/resume. */
function runScript(seed: string, steps: readonly Step[]): RunRecord {
  let state = freshWorld(seed);
  const statuses: string[] = [];
  const events: M7ArchiveEvent[] = [];
  const hashes: string[] = [hashM7WorldState(state)];
  let counter = 0;
  const actor = state.politics.controlledCharacterId!;
  // Pick the ruin in the controlled character's province (every seed maps the
  // controlled character onto a province; if it has no ruin, explore a far ruin
  // so the script stays deterministic but still exercises rejection paths).
  const home = state.characters.find((character) => character.characterId === actor)!;
  const targetRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === home.locationId)
    ?? [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
  for (const step of steps) {
    counter += 1;
    const outcome: M7CommandOutcome = executeM7Command(state, {
      commandId: `det-cmd-${counter}`,
      actorId: state.politics.controlledCharacterId!,
      expectedRevision: state.revision,
      kind: step.kind,
      payload: step.kind === 'advance'
        ? { months: step.months, interruptionPolicy: 'none' }
        : { actingCharacterId: state.politics.controlledCharacterId!, ruinId: targetRuin.ruinId, approach: step.approach },
    }, currentArchive(state));
    statuses.push(outcome.result.status === 'rejected' ? `rejected:${outcome.result.code}` : outcome.result.status);
    if (outcome.result.status === 'applied') {
      events.push(...outcome.result.events);
      state = outcome.state;
    } else if (outcome.result.status === 'interrupted') {
      events.push(...outcome.result.events);
      state = outcome.state;
    }
    expect(SCHEMA.safeParse(state).success).toBe(true);
    hashes.push(hashM7WorldState(state));
  }
  return { state, statuses, events, hashes };
}

const SCRIPT: readonly Step[] = [
  { kind: 'explore_ruin', approach: 'cautious' },
  { kind: 'explore_ruin', approach: 'bold' },
  { kind: 'advance', months: 1 },
  { kind: 'explore_ruin', approach: 'cautious' },
  { kind: 'advance', months: 2 },
];

describe('M7 determinism', () => {
  it('produces identical hashes, events and command statuses for the same seed and command sequence', () => {
    const left = runScript('m7-determinism-1', SCRIPT);
    const right = runScript('m7-determinism-1', SCRIPT);
    expect(left.statuses).toEqual(right.statuses);
    expect(left.hashes).toEqual(right.hashes);
    expect(hashM7WorldState(left.state)).toBe(hashM7WorldState(right.state));
    expect(JSON.stringify(left.events)).toBe(JSON.stringify(right.events));
    expect(left.state).toEqual(right.state);
    // Non-vacuous: the script moved revision/history forward through applied months.
    expect(left.state.revision).toBeGreaterThan(1);
    expect(left.state.clock.monthIndex).toBe(3);
    expect(left.events.length).toBeGreaterThan(0);
    expect(left.hashes.length).toBe(SCRIPT.length + 1);
  });

  it('is identical before and after a schema-validated JSON save/resume round trip', () => {
    const before = runScript('m7-determinism-resume', SCRIPT.slice(0, 3));
    const resumedState = SCHEMA.parse(JSON.parse(JSON.stringify(before.state))) as M7WorldState;
    expect(hashM7WorldState(resumedState)).toBe(hashM7WorldState(before.state));
    expect(resumedState).toEqual(before.state);

    let direct = before.state;
    let resumed = resumedState;
    for (const step of SCRIPT.slice(3)) {
      const archive = step.kind === 'advance' ? undefined : currentArchive(direct);
      const resumedArchive = step.kind === 'advance' ? undefined : currentArchive(resumed);
      const commandId = `det-resume-${direct.revision}-${resumed.revision}`;
      const payload = (state: M7WorldState) => step.kind === 'advance'
        ? { months: step.months, interruptionPolicy: 'none' }
        : {
          actingCharacterId: state.politics.controlledCharacterId!,
          ruinId: state.supernatural.ruins[0]!.ruinId,
          approach: step.approach,
        };
      const directOutcome = executeM7Command(direct, {
        commandId,
        actorId: direct.politics.controlledCharacterId!,
        expectedRevision: direct.revision,
        kind: step.kind,
        payload: payload(direct),
      }, archive ?? currentArchive(direct));
      const resumedOutcome = executeM7Command(resumed, {
        commandId,
        actorId: resumed.politics.controlledCharacterId!,
        expectedRevision: resumed.revision,
        kind: step.kind,
        payload: payload(resumed),
      }, resumedArchive ?? currentArchive(resumed));
      expect(resumedOutcome.result.status).toBe(directOutcome.result.status);
      direct = directOutcome.state;
      resumed = resumedOutcome.state;
      expect(hashM7WorldState(resumed)).toBe(hashM7WorldState(direct));
      expect(resumed).toEqual(direct);
    }
  });

  it('advances identically through advanceM7Month and through the advance command', () => {
    const seed = 'm7-determinism-advance';
    const viaMonths = (() => {
      let state = freshWorld(seed);
      state = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' }).state;
      state = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' }).state;
      return state;
    })();
    const viaCommand = (() => {
      const start = freshWorld(seed);
      const outcome = executeM7Command(start, {
        commandId: 'det-advance-2',
        actorId: start.politics.controlledCharacterId!,
        expectedRevision: start.revision,
        kind: 'advance',
        payload: { months: 2, interruptionPolicy: 'none' },
      }, currentArchive(start));
      if (outcome.result.status !== 'applied') throw new Error(`advance command rejected: ${JSON.stringify(outcome.result)}`);
      return outcome.state;
    })();
    // Only the outer command-log entry differs (the advance command records itself).
    expect(viaCommand.commandLog.slice(0, viaMonths.commandLog.length)).toEqual(viaMonths.commandLog);
    expect(viaCommand.commandLog.length).toBe(viaMonths.commandLog.length + 1);
    const stripOuterLog = { ...viaCommand, commandLog: viaCommand.commandLog.slice(0, viaMonths.commandLog.length) };
    expect(hashM7WorldState(stripOuterLog)).toBe(hashM7WorldState(viaMonths));
    expect(viaCommand.supernatural).toEqual(viaMonths.supernatural);
    expect(viaCommand.clock.monthIndex).toBe(2);
    expect(viaCommand.revision).toBe(viaMonths.revision);
  });
});
