import { describe, expect, it } from 'vitest';

import { executeM7Command, type M7ArchiveBudgetContext } from '../../src/simulation/core/m7Engine';
import { executeM8Command, type M8ArchiveBudgetContext } from '../../src/simulation/core/m8Engine';
import { m7Content } from '../../src/simulation/core/m7Content';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import type { M7WorldState } from '../../src/simulation/core/m7Types';
import type { M8WorldState } from '../../src/simulation/core/m8Types';

const M8_REGISTRY = createM8ContentRegistry();
const M7_PACK = m7Content(M8_REGISTRY);
const M7_SCHEMA = createM7WorldStateSchema(M7_PACK);
const M8_SCHEMA = createM8WorldStateSchema();
const SEED = 'm8-replay-parity-1';
const PLANNED_MONTHS = 6;

interface ArchiveEventShape {
  readonly type: string;
  readonly monthIndex: number;
  readonly budgetClass?: unknown;
  readonly commandExecutionId?: unknown;
  readonly payload?: unknown;
  readonly participants?: readonly { readonly kind?: string; readonly id?: string }[];
}

type ArchiveWorldShape = M7WorldState | M8WorldState;

function contractFactsFor(state: ArchiveWorldShape): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function currentArchiveFor(
  state: ArchiveWorldShape,
  commandPrefix: 'm7-month' | 'm8-month',
): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `${commandPrefix}|${state.worldId}|${monthIndex}`);
  const allEvents = state.events as unknown as readonly ArchiveEventShape[];
  const current = allEvents.filter((event) => event.monthIndex === monthIndex);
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
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = event.payload as Record<string, unknown> | undefined;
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

function eventsOf(result: object): readonly unknown[] {
  const events = (result as { readonly events?: unknown }).events;
  return Array.isArray(events) ? events : [];
}

/**
 * Frozen parity normalization (card t_6920500b): compare the semantic event
 * stream only. Dropped envelope fields are the ones that necessarily differ
 * between the frozen M7 (v7) and M8 (v8) engines: event id/sequence offset
 * (M8 appends one v8 marker), eventFormatVersion, and commandExecutionId
 * (monthly ids derive from `m7-month` vs `m8-month`). Event-id references
 * inside causalRefs/payload are replaced by a stable placeholder.
 */
const EVENT_ID_PATTERN = /^evt_[0-9a-z]+$/u;

function normalizeValue(value: unknown): unknown {
  if (typeof value === 'string') return EVENT_ID_PATTERN.test(value) ? '<evt>' : value;
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => compareStableIds(left, right));
    return Object.fromEntries(entries.map(([key, entry]) => [key, normalizeValue(entry)]));
  }
  return value;
}

interface NormalizedEvent {
  readonly type: string;
  readonly monthIndex: number;
  readonly budgetClass: unknown;
  readonly visibility: unknown;
  readonly participants: unknown;
  readonly causalRefs: unknown;
  readonly payload: unknown;
}

function normalizeEvent(event: unknown): NormalizedEvent {
  const value = event as {
    readonly type: string;
    readonly monthIndex: number;
    readonly budgetClass?: unknown;
    readonly visibility?: unknown;
    readonly participants?: unknown;
    readonly causalRefs?: unknown;
    readonly payload?: unknown;
  };
  return {
    type: value.type,
    monthIndex: value.monthIndex,
    budgetClass: value.budgetClass,
    visibility: value.visibility,
    participants: normalizeValue(value.participants),
    causalRefs: normalizeValue(value.causalRefs),
    payload: normalizeValue(value.payload),
  };
}

function compareEventStreams(left: readonly unknown[], right: readonly unknown[]): string | null {
  const leftNorm = left.map(normalizeEvent);
  const rightNorm = right.map(normalizeEvent);
  if (canonicalJson(leftNorm) === canonicalJson(rightNorm)) return null;
  const max = Math.max(leftNorm.length, rightNorm.length);
  for (let index = 0; index < max; index += 1) {
    if (canonicalJson(leftNorm[index] ?? null) !== canonicalJson(rightNorm[index] ?? null)) {
      return `first diff @${index}: m7=${JSON.stringify(leftNorm[index] ?? null).slice(0, 700)} m8=${JSON.stringify(rightNorm[index] ?? null).slice(0, 700)}`;
    }
  }
  return 'length/hash mismatch';
}

describe('M7 frozen engine vs M8 engine monthly replay parity (design §4.3, M8-AC-08)', () => {
  it('keeps the normalized monthly event streams equal month by month for a dynamic prefix >= 4 months', { timeout: 300_000 }, () => {
    // Same seed + same content base (both worlds pin the M8 registry manifest,
    // so the frozen M5/M6/M7 bootstrap derives identical world/character ids).
    let m7State: M7WorldState = createM7World({ seed: SEED, registry: M8_REGISTRY });
    let m8State: M8WorldState = createM8World({ seed: SEED, registry: M8_REGISTRY });
    expect(M7_SCHEMA.safeParse(m7State).success).toBe(true);
    expect(M8_SCHEMA.safeParse(m8State).success).toBe(true);
    expect(m7State.characters.map((character) => character.characterId))
      .toEqual(m8State.characters.map((character) => character.characterId));
    expect(m7State.politics.controlledCharacterId).toBe(m8State.politics.controlledCharacterId);

    let firstMismatch: string | null = null;
    let comparedMonths = 0;
    let comparedEvents = 0;
    const eventTypes = new Set<string>();

    // Month 0: one frozen M7 command (`explore_ruin`) run on both engines.
    {
      const actor = m7State.politics.controlledCharacterId!;
      const actorRecord = m7State.characters.find((character) => character.characterId === actor)!;
      const targetRuin = m7State.supernatural.ruins.find((ruin) => ruin.provinceId === actorRecord.locationId)
        ?? [...m7State.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
      const command = {
        commandId: 'parity-explore-1',
        actorId: actor,
        expectedRevision: m7State.revision,
        kind: 'explore_ruin' as const,
        payload: { actingCharacterId: actor, ruinId: targetRuin.ruinId, approach: 'cautious' as const },
      };
      const m7Outcome = executeM7Command(m7State, command, currentArchiveFor(m7State, 'm7-month') as unknown as M7ArchiveBudgetContext);
      const m8Outcome = executeM8Command(m8State, command, currentArchiveFor(m8State, 'm8-month'));
      expect(m7Outcome.result.status).toBe(m8Outcome.result.status);
      const m7Events = eventsOf(m7Outcome.result);
      const m8Events = eventsOf(m8Outcome.result);
      const diff = compareEventStreams(m7Events, m8Events);
      if (diff !== null) firstMismatch = `month 0 explore_ruin: ${diff}`;
      comparedEvents += m7Events.length;
      for (const event of m7Events) eventTypes.add((event as { type: string }).type);
      m7State = m7Outcome.state;
      m8State = m8Outcome.state;
      expect(M7_SCHEMA.safeParse(m7State).success).toBe(true);
      expect(M8_SCHEMA.safeParse(m8State).success).toBe(true);
    }

    for (let offset = 0; offset < PLANNED_MONTHS && firstMismatch === null; offset += 1) {
      const command = {
        commandId: `parity-advance-${offset + 1}`,
        actorId: m7State.politics.controlledCharacterId!,
        expectedRevision: m7State.revision,
        kind: 'advance' as const,
        payload: { months: 1, interruptionPolicy: 'none' as const },
      };
      expect(m8State.politics.controlledCharacterId).toBe(command.actorId);
      const m7Outcome = executeM7Command(m7State, command, currentArchiveFor(m7State, 'm7-month') as unknown as M7ArchiveBudgetContext);
      const m8Outcome = executeM8Command(m8State, command, currentArchiveFor(m8State, 'm8-month'));
      if (m7Outcome.result.status === 'rejected') throw new Error(`M7 advance rejected: ${m7Outcome.result.code} ${m7Outcome.result.message}`);
      if (m8Outcome.result.status === 'rejected') throw new Error(`M8 advance rejected: ${m8Outcome.result.code} ${m8Outcome.result.message}`);
      if (m7Outcome.result.status !== 'applied' || m8Outcome.result.status !== 'applied') {
        if (m7Outcome.result.status !== m8Outcome.result.status) {
          firstMismatch = `month ${offset + 1}: status ${m7Outcome.result.status} vs ${m8Outcome.result.status}`;
          break;
        }
      }
      const m7Events = eventsOf(m7Outcome.result);
      const m8Events = eventsOf(m8Outcome.result);
      const diff = compareEventStreams(m7Events, m8Events);
      if (diff !== null) {
        firstMismatch = `month ${offset + 1}: ${diff}`;
        break;
      }
      comparedMonths += 1;
      comparedEvents += m7Events.length;
      for (const event of m7Events) eventTypes.add((event as { type: string }).type);
      m7State = m7Outcome.state;
      m8State = m8Outcome.state;
      expect(m7State.clock.monthIndex).toBe(offset + 1);
      expect(m8State.clock.monthIndex).toBe(offset + 1);
      expect(M7_SCHEMA.safeParse(m7State).success).toBe(true);
      expect(M8_SCHEMA.safeParse(m8State).success).toBe(true);
    }

    expect(firstMismatch).toBeNull();
    // Dynamic prefix discovered by identical months; card requires >= 4 months.
    expect(comparedMonths).toBeGreaterThanOrEqual(4);
    expect(comparedMonths).toBe(PLANNED_MONTHS);
    expect(m7State.clock.monthIndex).toBe(comparedMonths);
    expect(m8State.clock.monthIndex).toBe(comparedMonths);
    expect(comparedEvents).toBeGreaterThan(0);
    expect([...eventTypes]).toEqual(expect.arrayContaining(['month_advanced']));
    expect(eventTypes.size).toBeGreaterThanOrEqual(5);
    // M8 world stays schema-valid and deterministic after the paired run.
    expect(hashM8WorldState(m8State)).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(hashCanonical(m8State)).toBe(hashM8WorldState(m8State));
  });
});
