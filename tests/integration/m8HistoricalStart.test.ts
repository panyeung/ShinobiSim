import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import {
  advanceM8Month,
  type M8ArchiveBudgetContext,
} from '../../src/simulation/core/m8Engine';
import { createM8WorldStateSchema } from '../../src/simulation/core/m8State';
import {
  M8_MAX_EVENTS,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import {
  M8_INVALID_HISTORICAL_START,
  M8WorldCreationError,
  createM8World,
  m8PrehistoryAdvanceCommandId,
  upgradeM7StateToM8,
} from '../../src/simulation/core/m8WorldCreation';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { RngStreams } from '../../src/simulation/core/rng';

const REGISTRY = createM8ContentRegistry();
const SCHEMA = createM8WorldStateSchema();

interface EventView {
  readonly id: string;
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly eventFormatVersion?: number;
  readonly commandExecutionId?: string | null;
  readonly payload?: Record<string, unknown>;
}

function eventView(event: unknown): EventView {
  return event as EventView;
}

function assertValid(state: M8WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 8)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function contractFactsFor(state: M8WorldState): M8ArchiveBudgetContext['contractFactsById'] {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

/** Next-month archive budget context, isomorphic to the engine's `nextMonthArchiveFor`. */
function nextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts
        .map((contract) => contract.contractId)
        .sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

describe('M8 historical start (design §5.1, M8-T-10)', () => {
  it('matches manual month-by-month advanceM8Month with the same derived command id, event for event', {
    timeout: 950_000,
  }, () => {
    const seed = 'm8-historical-compare';
    const months = 60;
    const prehistory = createM8World({ seed, registry: REGISTRY, historicalStartMonths: months });
    assertValid(prehistory);
    expect(prehistory.clock.monthIndex).toBe(months);
    expect(prehistory.revision).toBe(months);
    expect(prehistory.origin).toBe(`historical:${months}`);

    // Same seeded M7 base upgraded with the historical origin, then advanced
    // manually one month at a time with the prehistory prefix.
    const m7 = createM7World({ seed, registry: REGISTRY });
    let manual = upgradeM7StateToM8(m7, { registry: REGISTRY, origin: `historical:${months}` });
    const baseEvents = manual.events.map(eventView);
    const manualEvents: M8ArchiveEvent[] = [];
    for (let month = 1; month <= months; month += 1) {
      const outcome = advanceM8Month({
        state: manual,
        archive: nextArchive(manual),
        interruptionPolicy: 'none',
        commandPrefix: 'm8-prehistory',
      });
      if (outcome.result.status !== 'applied') {
        throw new Error(`manual month ${month} rejected: ${JSON.stringify(outcome.result)}`);
      }
      // Every event emitted for month m carries the single-source prehistory id.
      for (const raw of outcome.result.events) {
        const event = eventView(raw);
        expect(event.monthIndex).toBe(month);
        expect(event.commandExecutionId).toBe(m8PrehistoryAdvanceCommandId(manual.worldId, month));
      }
      manualEvents.push(...outcome.result.events);
      manual = outcome.state;
    }

    // The full archive stream is contiguous 1..eventSequence with no gaps
    // (month-0 bootstrap/marker events plus every prehistory month event).
    const allEvents = [...baseEvents, ...manualEvents.map(eventView)];
    expect(allEvents).toHaveLength(prehistory.eventSequence);
    for (let index = 0; index < allEvents.length; index += 1) {
      expect(allEvents[index]!.sequence).toBe(index + 1);
    }
    expect(manual.clock.monthIndex).toBe(months);
    expect(manual.revision).toBe(months);
    assertValid(manual);

    // The prehistory state is byte-for-byte the manual result...
    expect(canonicalJson(prehistory)).toBe(canonicalJson(manual));
    expect(canonicalJson(prehistory.events)).toBe(canonicalJson(manual.events));

    // ...and the retained window is the exact suffix of the full event stream.
    const retained = allEvents.slice(-M8_MAX_EVENTS);
    expect(prehistory.events).toHaveLength(retained.length);
    for (let index = 0; index < prehistory.events.length; index += 1) {
      expect(canonicalJson(prehistory.events[index])).toBe(canonicalJson(retained[index]));
    }

    // No start-character selection happens during prehistory.
    expect(allEvents.some((event) => event.type === 'historical_start_selected')).toBe(false);

    // Exactly one v8 world_upgraded marker in the full archive, at worldUpgradedSequence.
    const v8Markers = allEvents
      .filter((event) => event.eventFormatVersion === 8 && event.type === 'world_upgraded');
    expect(v8Markers).toHaveLength(1);
    expect(v8Markers[0]!.sequence).toBe(prehistory.worldUpgradedSequence);
    expect(canonicalJson(prehistory.events.at(-1))).toBe(canonicalJson(retained.at(-1)));
  });

  it('freezes M5 succession during prehistory-style advance: death with no heir enters observer mode', () => {
    const seed = 'm8-death-10';
    const base = createM8World({ seed, registry: REGISTRY });
    const controlled = base.politics.controlledCharacterId;
    expect(controlled).not.toBeNull();
    expect(base.parentage).toHaveLength(0);
    // Deterministic mortality draw for the controlled character at month 1 (hazard 500BP at age 960).
    const roll = RngStreams.fromSnapshot(base.rng).nextInt(`character.life.${controlled!}`, 10_000);
    expect(roll).toBeLessThan(500);

    const aged = structuredClone(base);
    const character = aged.characters.find((entry) => entry.characterId === controlled)!;
    character.birthMonthIndex = -960;
    character.ageMonths = 960;
    assertValid(aged);

    const outcome = advanceM8Month({
      state: aged,
      archive: nextArchive(aged),
      interruptionPolicy: 'none',
      commandPrefix: 'm8-prehistory',
    });
    if (outcome.result.status !== 'applied') {
      throw new Error(`observer month rejected: ${JSON.stringify(outcome.result)}`);
    }
    const events = outcome.result.events.map(eventView);
    expect(events.filter((event) => event.type === 'character_died')
      .map((event) => event.payload?.characterId)).toEqual([controlled]);
    const changes = events.filter((event) => event.type === 'controlled_character_changed');
    expect(changes).toHaveLength(1);
    expect(changes[0]!.payload).toMatchObject({
      previousCharacterId: controlled,
      nextCharacterId: null,
      reason: 'succession',
    });
    expect(outcome.state.politics.controlledCharacterId).toBeNull();
    assertValid(outcome.state);

    // Observer mode persists across a further month; nothing auto-selects a character.
    const next = advanceM8Month({
      state: outcome.state,
      archive: nextArchive(outcome.state),
      interruptionPolicy: 'none',
      commandPrefix: 'm8-prehistory',
    });
    if (next.result.status !== 'applied') {
      throw new Error(`observer follow-up month rejected: ${JSON.stringify(next.result)}`);
    }
    expect(next.state.politics.controlledCharacterId).toBeNull();
    expect(next.result.events.map(eventView).some(
      (event) => event.type === 'historical_start_selected',
    )).toBe(false);
    assertValid(next.state);
  });

  it('freezes M5 succession during prehistory-style advance: a living child inherits control', () => {
    const seed = 'm8-death-10';
    const base = createM8World({ seed, registry: REGISTRY });
    const controlled = base.politics.controlledCharacterId!;
    const heir = base.characters.find((entry) => entry.characterId !== controlled
      && entry.status === 'living')!;

    const aged = structuredClone(base);
    const character = aged.characters.find((entry) => entry.characterId === controlled)!;
    character.birthMonthIndex = -960;
    character.ageMonths = 960;
    aged.parentage.push({
      childId: heir.characterId,
      biologicalParentIds: [controlled],
      socialParentIds: [],
      establishedMonthIndex: 0,
    } as M8WorldState['parentage'][number]);
    assertValid(aged);

    const outcome = advanceM8Month({
      state: aged,
      archive: nextArchive(aged),
      interruptionPolicy: 'none',
      commandPrefix: 'm8-prehistory',
    });
    if (outcome.result.status !== 'applied') {
      throw new Error(`heir month rejected: ${JSON.stringify(outcome.result)}`);
    }
    const changes = outcome.result.events.map(eventView)
      .filter((event) => event.type === 'controlled_character_changed');
    expect(changes).toHaveLength(1);
    expect(changes[0]!.payload).toMatchObject({
      previousCharacterId: controlled,
      nextCharacterId: heir.characterId,
      reason: 'succession',
    });
    expect(outcome.state.politics.controlledCharacterId).toBe(heir.characterId);
    assertValid(outcome.state);
  });

  it('rejects off-menu historical starts and stale prehistory archive contexts with explicit codes', () => {
    let thrown: unknown;
    try {
      createM8World({
        seed: 'm8-historical-negative',
        registry: REGISTRY,
        historicalStartMonths: 30 as never,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(M8WorldCreationError);
    expect((thrown as M8WorldCreationError).code).toBe(M8_INVALID_HISTORICAL_START);

    const state = createM8World({ seed: 'm8-historical-negative', registry: REGISTRY });
    const archive = nextArchive(state);
    const stale: M8ArchiveBudgetContext = { ...archive, headRevision: archive.headRevision + 1 };
    const outcome = advanceM8Month({
      state,
      archive: stale,
      interruptionPolicy: 'none',
      commandPrefix: 'm8-prehistory',
    });
    expect(outcome.result.status).toBe('rejected');
    if (outcome.result.status === 'rejected') {
      expect(outcome.result.code).toBe('BUDGET_HISTORY_INCOMPLETE');
    }
    expect(outcome.state).toBe(state);
  });
});
