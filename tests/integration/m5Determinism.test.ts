import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  advanceM5Month,
  executeM5Command,
  type M5ArchiveBudgetContext,
} from '../../src/simulation/core/m5Engine';
import { createM5WorldStateSchema, hashM5WorldState, M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { m5CommandResultSchema } from '../../src/simulation/core/m5Commands';
import {
  M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);

function assertValid(state: M5WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function currentArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M5ArchiveEvent[]>();
  for (const event of current) {
    const candidate = event as { budgetClass?: string; commandExecutionId?: string | null };
    if (!candidate.budgetClass || !candidate.commandExecutionId) continue;
    const list = groups.get(candidate.commandExecutionId) ?? [];
    list.push(event);
    groups.set(candidate.commandExecutionId, list);
  }
  const emissions = current.flatMap((event) => {
    const candidate = event as {
      budgetClass?: 'inherited_pipeline' | 'economy_monthly' | 'contract_monthly' | 'politics_monthly' | 'public_command'
        | 'combat' | 'captivity' | 'health_monthly' | 'clan_leadership' | 'sandbox' | 'player_action'
        | 'initialization' | 'migration';
      commandExecutionId?: string | null;
      type: string;
      payload?: Record<string, unknown>;
      participants?: readonly { kind: string; id: string }[];
    };
    if (!candidate.budgetClass || candidate.commandExecutionId === undefined) return [];
    const budgetClass = candidate.budgetClass;
    const commandExecutionId = candidate.commandExecutionId;
    let source: M5ArchiveBudgetContext['budget']['emissions'][number]['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : 'migration';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else {
      const group = groups.get(commandExecutionId) ?? [];
      if (group.some((item) => item.type === 'combat_encounter_started')) source = 'combat_command';
      else if (budgetClass === 'player_action') source = 'player_action_command';
      else if (budgetClass === 'sandbox') source = 'sandbox_command';
      else if (budgetClass === 'captivity') source = 'captivity_command';
      else source = 'ordinary_command';
    }
    const payload = candidate.payload ?? {};
    const contractId = budgetClass === 'contract_monthly'
      ? (typeof payload.contractId === 'string'
        ? payload.contractId
        : candidate.participants?.find((participant) => participant.kind === 'contract')?.id ?? null)
      : null;
    const settlementId = budgetClass === 'economy_monthly' && candidate.type === 'settlement_month_settled'
      ? String(payload.settlementId)
      : null;
    return [{ budgetClass, source, commandExecutionId, contractId, settlementId }];
  });
  const facts = Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M5ArchiveBudgetContext['contractFactsById']>;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: facts,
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

function nextArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as NonNullable<M5ArchiveBudgetContext['contractFactsById']>,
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

function run(
  state: M5WorldState,
  kind: string,
  payload: Record<string, unknown>,
  commandId: string,
): { state: M5WorldState; hash: string } {
  const outcome = executeM5Command(state, {
    commandId,
    actorId: state.politics.controlledCharacterId!,
    expectedRevision: state.revision,
    kind,
    payload,
  }, currentArchive(state));
  m5CommandResultSchema.parse(outcome.result);
  if (outcome.result.status !== 'applied') {
    throw new Error(`${kind} rejected: ${outcome.result.status === 'rejected' ? `${outcome.result.code} ${outcome.result.message}` : outcome.result.status}`);
  }
  assertValid(outcome.state);
  return { state: outcome.state, hash: hashM5WorldState(outcome.state) };
}

function advance(state: M5WorldState, months: number): { state: M5WorldState; hash: string } {
  let current = state;
  for (let index = 0; index < months; index += 1) {
    const outcome = advanceM5Month({ state: current, archive: nextArchive(current), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      throw new Error(`month rejected: ${outcome.result.status === 'rejected' ? outcome.result.code : outcome.result.status}`);
    }
    current = outcome.state;
    assertValid(current);
  }
  return { state: current, hash: hashM5WorldState(current) };
}

interface ReplayResult {
  readonly stepHashes: readonly string[];
  readonly final: M5WorldState;
  readonly finalEvents: readonly { id: string; type: string }[];
}

function scriptedReplay(seed: string): ReplayResult {
  let state = createM5World({ seed, registry: REGISTRY });
  const stepHashes: string[] = [hashM5WorldState(state)];
  const actorId = state.politics.controlledCharacterId!;
  const sandbox = run(state, 'set_sandbox_settings', {
    actingCharacterId: actorId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
  }, 'cmd-det-sandbox');
  state = sandbox.state;
  stepHashes.push(sandbox.hash);

  const training = run(state, 'start_training', {
    actingCharacterId: actorId, skillId: 'ninjutsu',
  }, 'cmd-det-train');
  state = training.state;
  stepHashes.push(training.hash);

  const monthOne = advance(state, 1);
  state = monthOne.state;
  stepHashes.push(monthOne.hash);

  const travel = run(state, 'start_free_travel', {
    actingCharacterId: actorId, destinationProvinceId: 'shinobi-m1:location-river-crossing',
  }, 'cmd-det-travel');
  state = travel.state;
  stepHashes.push(travel.hash);

  const months = advance(state, 2);
  state = months.state;
  stepHashes.push(months.hash);
  return {
    stepHashes,
    final: state,
    finalEvents: state.events.map((event) => ({ id: event.id, type: event.type })),
  };
}

describe('M5 determinism and replay equivalence', () => {
  it('replays the same seed and commands to identical hashes and event ids', () => {
    for (const seed of ['m5-det-seed-a', 'm5-det-seed-b']) {
      const first = scriptedReplay(seed);
      const second = scriptedReplay(seed);
      expect(second.stepHashes).toEqual(first.stepHashes);
      expect(second.finalEvents).toEqual(first.finalEvents);
      expect(hashM5WorldState(second.final)).toBe(hashM5WorldState(first.final));
      expect(second.final).toEqual(first.final);
    }
    const other = scriptedReplay('m5-det-seed-c');
    expect(other.stepHashes[0]).not.toBe(scriptedReplay('m5-det-seed-a').stepHashes[0]);
  }, 120_000);

  it('keeps duplicate and rejected command paths byte-identical', () => {
    const state = createM5World({ seed: 'm5-det-rejections', registry: REGISTRY });
    const actorId = state.politics.controlledCharacterId!;
    const hash = hashM5WorldState(state);
    const base = {
      commandId: 'cmd-det-train-1',
      actorId,
      expectedRevision: state.revision,
      kind: 'start_training',
      payload: { actingCharacterId: actorId, skillId: 'ninjutsu' },
    };
    const applied = executeM5Command(state, base, currentArchive(state));
    expect(applied.result.status).toBe('applied');
    assertValid(applied.state);
    const afterHash = hashM5WorldState(applied.state);
    const duplicate = executeM5Command(applied.state, base, currentArchive(applied.state));
    expect(duplicate.result.status).toBe('duplicate');
    expect(duplicate.state).toBe(applied.state);
    expect(hashM5WorldState(duplicate.state)).toBe(afterHash);
    expect(hash).not.toBe(afterHash);
  });

  it('is deterministic under non-default sandbox mortality thresholds', () => {
    const runSandbox = (seed: string) => {
      let state = createM5World({ seed, registry: REGISTRY });
      const actorId = state.politics.controlledCharacterId!;
      const outcome = executeM5Command(state, {
        commandId: 'cmd-det-sandbox-replay',
        actorId,
        expectedRevision: state.revision,
        kind: 'set_sandbox_settings',
        payload: { actingCharacterId: actorId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP },
      }, currentArchive(state));
      if (outcome.result.status !== 'applied') throw new Error('sandbox rejected');
      state = outcome.state;
      state = advance(state, 2).state;
      return hashM5WorldState(state);
    };
    expect(runSandbox('m5-det-sandbox-seed')).toBe(runSandbox('m5-det-sandbox-seed'));
  }, 120_000);

  it('property: same arbitrary seed and replay depth always produce the same hash', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 1, max: 2 }),
        (seedNumber, months) => {
          const seed = `m5-prop-${seedNumber}`;
          const first = advance(createM5World({ seed, registry: REGISTRY }), months);
          const second = advance(createM5World({ seed, registry: REGISTRY }), months);
          return first.hash === second.hash && hashM5WorldState(first.state) === hashM5WorldState(second.state);
        },
      ),
      { numRuns: 4, seed: 20261215 },
    );
  }, 60_000);

  it('property: rejected commands never change the canonical hash or state reference', () => {
    const state = createM5World({ seed: 'm5-prop-rejections', registry: REGISTRY });
    const actorId = state.politics.controlledCharacterId!;
    const before = hashM5WorldState(state);
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.stringMatching(/^[a-z]{3,12}$/),
        (revisionOffset, unknownSkill) => {
          const outcome = executeM5Command(state, {
            commandId: `cmd-prop-reject-${revisionOffset}-${unknownSkill}`,
            actorId,
            expectedRevision: state.revision - revisionOffset,
            kind: 'start_training',
            payload: { actingCharacterId: actorId, skillId: unknownSkill },
          }, currentArchive(state));
          m5CommandResultSchema.parse(outcome.result);
          return outcome.result.status === 'rejected'
            && outcome.state === state
            && hashM5WorldState(state) === before;
        },
      ),
      { numRuns: 12, seed: 20261215 },
    );
  });
});
