import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import {
  advanceM6Month,
  executeM6Command,
  type M6ArchiveBudgetContext,
} from '../../src/simulation/core/m6Engine';
import { createM6WorldStateSchema, hashM6WorldState } from '../../src/simulation/core/m6State';
import type { M6ArchiveEvent, M6BudgetClass, M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { advanceM5Month } from '../../src/simulation/core/m5Engine';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { M6_EVENT_TYPES } from '../../src/simulation/core/m6Types';
import { M5RunArchiveTracker } from '../../tools/m5-harness';

const REGISTRY = createM6ContentRegistry();
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const M6_EVENT_TYPE_SET = new Set<string>(M6_EVENT_TYPES);

function assertValid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function contractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function currentArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M6ArchiveEvent[]>();
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined || candidate.commandExecutionId === null) continue;
    const group = groups.get(candidate.commandExecutionId) ?? [];
    group.push(event);
    groups.set(candidate.commandExecutionId, group);
  }
  const emissions: M6ArchiveBudgetContext['budget']['emissions'][number][] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = candidate;
    let source: M6ArchiveBudgetContext['budget']['emissions'][number]['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization'
        ? 'initialization'
        : budgetClass === 'migration'
          ? 'migration'
          : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    emissions.push({
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? null : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? String((event as { payload?: { settlementId?: unknown } }).payload?.settlementId ?? '')
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M6WorldState): M6ArchiveBudgetContext {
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
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advance(state: M6WorldState): { readonly state: M6WorldState; readonly events: M6ArchiveEvent[] } {
  const outcome = advanceM6Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}`
      : outcome.result.status;
    throw new Error(`month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  assertValid(outcome.state);
  return { state: outcome.state, events: outcome.result.events as M6ArchiveEvent[] };
}

function send(
  state: M6WorldState,
  kind: string,
  payload: Record<string, unknown>,
  commandId: string,
): { readonly state: M6WorldState; readonly events: M6ArchiveEvent[]; readonly status: string; readonly code?: string } {
  const outcome = executeM6Command(state, {
    commandId,
    actorId: state.politics.controlledCharacterId,
    expectedRevision: state.revision,
    kind,
    payload,
  }, currentArchive(state));
  if (outcome.result.status === 'rejected') {
    expect(hashM6WorldState(outcome.state)).toBe(hashM6WorldState(state));
    return { state: outcome.state, events: [], status: 'rejected', code: outcome.result.code };
  }
  if (outcome.result.status !== 'applied') throw new Error(`unexpected command status ${outcome.result.status}`);
  assertValid(outcome.state);
  return { state: outcome.state, events: outcome.result.events as M6ArchiveEvent[], status: 'applied' };
}

const M6_CLASSES = new Set<M6BudgetClass>([
  'institution_monthly', 'village_monthly', 'knowledge_monthly', 'nation_monthly', 'war_monthly',
]);

interface ProjectedEvent {
  readonly monthIndex: number;
  readonly type: string;
  readonly payload: unknown;
  readonly participants: unknown;
  readonly causalRefs: unknown;
  readonly visibility: unknown;
  readonly budgetClass: unknown;
}

/**
 * Version-independent event projection: keeps every semantic field shared by
 * the frozen M5 v5 events and the M6 v6 bridge variants, dropping only the
 * envelope fields that necessarily differ across engine versions and world
 * IDs (id, sequence, eventFormatVersion, commandExecutionId). Participant /
 * payload IDs are identical because both sides start from the same M5 world
 * (same registry, same seed) and the M6 world is its mechanical upgrade.
 */
function projectEvent(event: unknown): ProjectedEvent {
  const value = event as {
    monthIndex: number;
    type: string;
    payload: unknown;
    participants: unknown;
    causalRefs: unknown;
    visibility: unknown;
    budgetClass?: unknown;
  };
  return {
    monthIndex: value.monthIndex,
    type: value.type,
    payload: value.payload,
    participants: value.participants,
    causalRefs: value.causalRefs,
    visibility: value.visibility,
    budgetClass: value.budgetClass ?? null,
  };
}

describe('M6 determinism and M5 prefix parity', () => {
  it('filters M6-only events and matches the frozen M5 engine byte-for-byte for a dynamic prefix >= 4 months', { timeout: 120_000 }, () => {
    const seed = 'm6-prefix-26';
    const registry = createM6ContentRegistry();
    let m5State = createM5World({ seed, registry });
    let m6State = createM6World({ seed, registry });
    const tracker = new M5RunArchiveTracker(m5State);
    let comparedMonths = 0;
    let firstMismatch: string | null = null;
    for (let offset = 0; offset < 6; offset += 1) {
      const m5Outcome = advanceM5Month({
        state: m5State,
        archive: tracker.nextArchive(m5State),
        interruptionPolicy: 'none',
      });
      if (m5Outcome.result.status !== 'applied') throw new Error('M5 month did not apply');
      m5State = m5Outcome.state;
      tracker.onAdvanceMonth(m5Outcome.result.events as never);
      const m6Outcome = advance(m6State);
      m6State = m6Outcome.state;
      const m5Projected = (m5Outcome.result.events as unknown[]).map(projectEvent);
      const m6Projected = m6Outcome.events
        .filter((event) => !M6_EVENT_TYPE_SET.has(event.type))
        .map(projectEvent);
      if (canonicalJson(m5Projected) === canonicalJson(m6Projected)) {
        comparedMonths += 1;
        continue;
      }
      firstMismatch = `month ${m5State.clock.monthIndex}: ${JSON.stringify(m5Projected).slice(0, 200)} !== ${JSON.stringify(m6Projected).slice(0, 200)}`;
      break;
    }
    expect(firstMismatch).not.toBeNull();
    expect(comparedMonths).toBeGreaterThanOrEqual(4);
    // The M6 stream only differs once a civics stage changes state (first
    // divergence at month 5 for this seed), proving the comparator reaches
    // the failure boundary instead of stopping early.
    expect(comparedMonths).toBeLessThan(6);
    expect(m5State.clock.monthIndex).toBe(comparedMonths + 1);
    expect(m6State.clock.monthIndex).toBe(comparedMonths + 1);
    expect(M6_EVENT_TYPES).toHaveLength(18);
    expect(M6_CLASSES.size).toBe(5);
  });

  it('produces identical hashes and event streams for the same seed, commands and advances', () => {
    const run = () => {
      let state = createM6World({ seed: 'm6-same-seed', registry: REGISTRY });
      const emitted: M6ArchiveEvent[] = [];
      const first = send(state, 'found_institution', {
        actingCharacterId: state.politics.controlledCharacterId,
        settlementId: 'shinobi-m3:settlement-s1',
        blueprintId: 'shinobi-m6:blueprint-granary',
      }, 'cmd-m6-same-1');
      expect(first.status).toBe('applied');
      state = first.state;
      emitted.push(...first.events);
      for (let month = 0; month < 2; month += 1) {
        const advanced = advance(state);
        state = advanced.state;
        emitted.push(...advanced.events);
      }
      return { state, emitted };
    };
    const left = run();
    const right = run();
    expect(hashM6WorldState(left.state)).toBe(hashM6WorldState(right.state));
    expect(left.state.events.map((event) => event.id)).toEqual(right.state.events.map((event) => event.id));
    expect(canonicalJson(left.emitted)).toBe(canonicalJson(right.emitted));
    expect(left.state.civics.institutions.length).toBeGreaterThanOrEqual(1);
    expect(left.state.civics.institutions.some((entry) => entry.blueprintId === 'shinobi-m6:blueprint-granary')).toBe(true);
  });

  it('matches an uninterrupted run when a schema-validated JSON snapshot is resumed mid-sequence', () => {
    const seed = 'm6-save-resume';
    let uninterrupted = createM6World({ seed, registry: REGISTRY });
    const uninterruptedEvents: M6ArchiveEvent[] = [];
    let resumed = createM6World({ seed, registry: REGISTRY });
    const resumedEvents: M6ArchiveEvent[] = [];

    for (let month = 0; month < 2; month += 1) {
      const advanced = advance(uninterrupted);
      uninterrupted = advanced.state;
      uninterruptedEvents.push(...advanced.events);
    }

    for (let month = 0; month < 2; month += 1) {
      const before = resumed;
      const advanced = advance(resumed);
      resumed = advanced.state;
      resumedEvents.push(...advanced.events);
      if (month === 0) {
        // Serialize the mid-sequence state through JSON, re-validate it with
        // the strict schema, and continue from the resumed copy.
        const parsed = SCHEMA.parse(JSON.parse(JSON.stringify(resumed))) as unknown as M6WorldState;
        expect(hashM6WorldState(parsed)).toBe(hashM6WorldState(resumed));
        expect(parsed.revision).toBe(before.revision + 1);
        resumed = parsed;
      }
    }

    expect(hashM6WorldState(resumed)).toBe(hashM6WorldState(uninterrupted));
    expect(resumed.events.map((event) => event.id)).toEqual(uninterrupted.events.map((event) => event.id));
    expect(canonicalJson(resumedEvents)).toBe(canonicalJson(uninterruptedEvents));
    expect(resumed.revision).toBe(uninterrupted.revision);
  });
});
