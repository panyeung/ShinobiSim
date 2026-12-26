import { describe, expect, it } from 'vitest';

import { executeM8Command, type M8ArchiveBudgetContext } from '../../src/simulation/core/m8Engine';
import {
  executeM9Command,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
} from '../../src/simulation/core/m9Engine';
import {
  createM9ContentRegistry,
  M9_CONTENT_HASH,
  M9_CONTENT_MANIFEST,
} from '../../src/simulation/core/m9Content';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM9WorldStateSchema, deriveM9ControllerId, deriveM9WorldId, hashM9WorldState } from '../../src/simulation/core/m9State';
import {
  m9WorldUpgradedEventSchema,
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import type { M8WorldState } from '../../src/simulation/core/m8Types';
import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';

const REGISTRY = createM9ContentRegistry();
const M8_SCHEMA = createM8WorldStateSchema();
const M9_SCHEMA = createM9WorldStateSchema();
const SEED = 'm9-replay-parity-1';
const PLANNED_MONTHS = 6;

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

/**
 * Retags a frozen M8 world to the schema-11/v9 contract (the C4
 * `createM9World` bootstrap is not yet in this lane): same frozen slices, M9
 * identity, `shinobi-m9@1.0.0` manifest, one v9 `world_upgraded` marker and
 * the empty `rules` slice. Source state is never mutated.
 */
function retagM8WorldToM9(m8: M8WorldState, seed: string): M9WorldState {
  const worldId = deriveM9WorldId({ contentHash: M9_CONTENT_HASH, seed, origin: 'new' });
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
      targetOrigin: 'new',
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: M9_CONTENT_HASH,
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
    origin: 'new',
    content: M9_CONTENT_MANIFEST,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...m8.diagnostics, eventsDropped: markerSequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as { readonly monthIndex: number }).monthIndex === m8.clock.monthIndex).length,
    rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
  } as unknown as M9WorldState;
}

function archiveFor(state: WorldShape, monthlyPrefix: string, target: 'current' | 'next'): M9ArchiveBudgetContext {
  const monthIndex = target === 'current' ? state.clock.monthIndex : state.clock.monthIndex + 1;
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const monthlyId = deriveStableId('cmd', `${monthlyPrefix}|${state.worldId}|${monthIndex}`);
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
    const payload = event.payload;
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
  const contractFactsById = Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: target,
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: target === 'current'
        ? state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length
        : 0,
      retainedLedgerSuffixCount: target === 'current'
        ? state.economy.ledger.length
        : state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  } as unknown as M9ArchiveBudgetContext;
}

const EVENT_ID_PATTERN = /^evt_[0-9a-z]+$/u;
const CMD_ID_PATTERN = /^cmd_[0-9a-z]+$/u;

/** Retags/sequence-normalizes the two worlds' differing identity strings. */
function normalizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (EVENT_ID_PATTERN.test(value)) return '<evt>';
    if (CMD_ID_PATTERN.test(value)) return '<cmd>';
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => compareStableIds(left, right));
    return Object.fromEntries(entries.map(([key, entry]) => [key, normalizeValue(entry)]));
  }
  return value;
}

interface NormalizedEvent {
  readonly type: string;
  readonly monthIndex: number;
  readonly budgetClass: unknown;
  readonly visibility: unknown;
  readonly commandExecutionId: unknown;
  readonly participants: unknown;
  readonly causalRefs: unknown;
  readonly payload: unknown;
}

/**
 * Parity normalization for I-34 (design §4.2): the frozen M8 world and the M9
 * world (retagged M8 bootstrap + v9 marker) differ only in the envelope fields
 * the design excludes from parity: event format (8 vs 9), event id/sequence
 * offset caused by the one v9 marker, and monthly command execution ids
 * (`m8-month` vs `m9-month`). Semantic event content must match exactly.
 */
function normalizeEvent(event: unknown): NormalizedEvent {
  const value = event as {
    readonly type: string;
    readonly monthIndex: number;
    readonly budgetClass?: unknown;
    readonly visibility?: unknown;
    readonly commandExecutionId?: unknown;
    readonly participants?: unknown;
    readonly causalRefs?: unknown;
    readonly payload?: unknown;
  };
  return {
    type: value.type,
    monthIndex: value.monthIndex,
    budgetClass: value.budgetClass,
    visibility: value.visibility,
    commandExecutionId: normalizeValue(value.commandExecutionId),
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
      return `first diff @${index}: m8=${JSON.stringify(leftNorm[index] ?? null).slice(0, 700)} m9=${JSON.stringify(rightNorm[index] ?? null).slice(0, 700)}`;
    }
  }
  return 'length/hash mismatch';
}

/**
 * Fields the M9 contract necessarily changes (version/identity/content/rules,
 * append-only events + marker sequence, command log entries, and the event
 * id/counter envelope fields derived from the shifted sequence/marker). Every
 * frozen M0–M8 slice must still be byte-identical after value normalization.
 */
const STATE_EXCLUSIONS: ReadonlySet<string> = new Set([
  'schemaVersion', 'engineVersion', 'worldId', 'controllerId', 'content', 'rules',
  'events', 'eventSequence', 'worldUpgradedSequence', 'commandLog', 'currentMonthCommandExecutionIds',
  // Derived from the retained event window: month 0 includes the extra v9 marker.
  'currentMonthEventCount',
]);

function stateDifferences(m8: M8WorldState, m9: M9WorldState): string[] {
  const left = m8 as unknown as Record<string, unknown>;
  const right = m9 as unknown as Record<string, unknown>;
  const differences: string[] = [];
  for (const key of Object.keys(left)) {
    if (STATE_EXCLUSIONS.has(key)) continue;
    if (canonicalJson(normalizeValue(left[key])) !== canonicalJson(normalizeValue(right[key]))) {
      differences.push(key);
    }
  }
  return differences;
}

function eventsOf(result: object): readonly unknown[] {
  const events = (result as { readonly events?: unknown }).events;
  return Array.isArray(events) ? events : [];
}

describe('M8 frozen engine vs M9 engine monthly replay parity (I-34, M9-AC-12)', () => {
  it('keeps the normalized monthly event streams and frozen slices equal month by month for a dynamic prefix >= 4 months', { timeout: 300_000 }, () => {
    const m8SeedWorld = createM8World({ seed: SEED, registry: REGISTRY });
    let m8State: M8WorldState = m8SeedWorld;
    let m9State: M9WorldState = retagM8WorldToM9(m8SeedWorld, SEED);
    expect(M8_SCHEMA.safeParse(m8State).success).toBe(true);
    expect(M9_SCHEMA.safeParse(m9State).success).toBe(true);
    expect(validateM9WorldState(m9State)).toBeNull();
    expect(m9State.events).toHaveLength(m8State.events.length + 1);
    expect(m9State.eventSequence).toBe(m8State.eventSequence + 1);
    expect(m9State.worldUpgradedSequence).toBe(m9State.eventSequence);
    expect(m9State.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
    expect(hashM9WorldState(m9State)).toMatch(/^sha256:[0-9a-f]{64}$/u);

    let firstMismatch: string | null = null;
    let comparedMonths = 0;
    let comparedEvents = 0;
    const eventTypes = new Set<string>();

    // Month 0: one frozen M7 command (`explore_ruin`) on both engines.
    {
      const actor = m8State.politics.controlledCharacterId!;
      const actorRecord = m8State.characters.find((character) => character.characterId === actor)!;
      const targetRuin = m8State.supernatural.ruins.find((ruin) => ruin.provinceId === actorRecord.locationId)
        ?? [...m8State.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
      const command = {
        commandId: 'm9-parity-explore-1',
        actorId: actor,
        expectedRevision: m8State.revision,
        kind: 'explore_ruin' as const,
        payload: { actingCharacterId: actor, ruinId: targetRuin.ruinId, approach: 'cautious' as const },
      };
      const m8Outcome = executeM8Command(
        m8State, command, archiveFor(m8State, 'm8-month', 'current') as unknown as M8ArchiveBudgetContext,
      );
      const m9Outcome = executeM9Command(m9State, command, archiveFor(m9State, 'm9-month', 'current'));
      expect(m8Outcome.result.status).toBe(m9Outcome.result.status);
      if (m8Outcome.result.status === 'rejected' || m9Outcome.result.status === 'rejected') {
        throw new Error(`month 0 explore_ruin unexpectedly rejected: ${JSON.stringify(m8Outcome.result)} / ${JSON.stringify(m9Outcome.result)}`);
      }
      const m8Events = eventsOf(m8Outcome.result);
      const m9Events = eventsOf(m9Outcome.result);
      const diff = compareEventStreams(m8Events, m9Events);
      if (diff !== null) firstMismatch = `month 0 explore_ruin: ${diff}`;
      comparedEvents += m8Events.length;
      for (const event of m8Events) eventTypes.add((event as { readonly type: string }).type);
      m8State = m8Outcome.state;
      m9State = m9Outcome.state;
      expect(M8_SCHEMA.safeParse(m8State).success).toBe(true);
      expect(M9_SCHEMA.safeParse(m9State).success).toBe(true);
      expect(validateM9WorldState(m9State)).toBeNull();
      expect(m9State.currentMonthEventCount).toBe(m9State.events
        .filter((event) => event.monthIndex === m9State.clock.monthIndex).length);
      expect(stateDifferences(m8State, m9State)).toEqual([]);
    }

    for (let offset = 0; offset < PLANNED_MONTHS && firstMismatch === null; offset += 1) {
      const command = {
        commandId: `m9-parity-advance-${offset + 1}`,
        actorId: m8State.politics.controlledCharacterId!,
        expectedRevision: m8State.revision,
        kind: 'advance' as const,
        payload: { months: 1, interruptionPolicy: 'none' as const },
      };
      expect(m9State.politics.controlledCharacterId).toBe(command.actorId);
      const m8Outcome = executeM8Command(
        m8State, command, archiveFor(m8State, 'm8-month', 'current') as unknown as M8ArchiveBudgetContext,
      );
      const m9Outcome = executeM9Command(m9State, command, archiveFor(m9State, 'm9-month', 'current'));
      if (m8Outcome.result.status === 'rejected') throw new Error(`M8 advance rejected: ${m8Outcome.result.code} ${m8Outcome.result.message}`);
      if (m9Outcome.result.status === 'rejected') throw new Error(`M9 advance rejected: ${m9Outcome.result.code} ${m9Outcome.result.message}`);
      if (m8Outcome.result.status !== m9Outcome.result.status) {
        firstMismatch = `month ${offset + 1}: status ${m8Outcome.result.status} vs ${m9Outcome.result.status}`;
        break;
      }
      const m8Events = eventsOf(m8Outcome.result);
      const m9Events = eventsOf(m9Outcome.result);
      const diff = compareEventStreams(m8Events, m9Events);
      if (diff !== null) {
        firstMismatch = `month ${offset + 1}: ${diff}`;
        break;
      }
      comparedMonths += 1;
      comparedEvents += m8Events.length;
      for (const event of m8Events) eventTypes.add((event as { readonly type: string }).type);
      m8State = m8Outcome.state;
      m9State = m9Outcome.state;
      expect(m9State.clock.monthIndex).toBe(offset + 1);
      expect(m8State.clock.monthIndex).toBe(offset + 1);
      expect(m8State.revision).toBe(m9State.revision);
      expect(m8State.eventSequence + 1).toBe(m9State.eventSequence);
      expect(m8State.currentMonthEventCount).toBe(m9State.currentMonthEventCount);
      expect(M8_SCHEMA.safeParse(m8State).success).toBe(true);
      expect(M9_SCHEMA.safeParse(m9State).success).toBe(true);
      if (validateM9WorldState(m9State) !== null) {
        firstMismatch = `month ${offset + 1}: M9 state failed validation ${JSON.stringify(validateM9WorldState(m9State)?.slice(0, 4))}`;
        break;
      }
      const differences = stateDifferences(m8State, m9State);
      if (differences.length > 0) {
        firstMismatch = `month ${offset + 1}: frozen slices differ: ${differences.join(',')}`;
        break;
      }
      // I-34: standard scenario with no rule definitions emits zero rule_fired.
      expect(m9State.events.filter((event) => event.type === 'rule_fired')).toHaveLength(0);
      expect(m9State.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
    }

    expect(firstMismatch).toBeNull();
    expect(comparedMonths).toBeGreaterThanOrEqual(4);
    expect(comparedMonths).toBe(PLANNED_MONTHS);
    expect(comparedEvents).toBeGreaterThan(0);
    expect([...eventTypes]).toEqual(expect.arrayContaining(['month_advanced', 'settlement_month_settled']));
    expect(eventTypes.size).toBeGreaterThanOrEqual(5);

    // Retained history parity: the M9 history is the M8 history plus the one v9 marker.
    const marker = m9State.events.find((event) => event.sequence === m9State.worldUpgradedSequence);
    expect(marker).toBeDefined();
    expect((marker as unknown as { readonly type: string; readonly eventFormatVersion: number }).type).toBe('world_upgraded');
    expect((marker as unknown as { readonly eventFormatVersion: number }).eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
    const m9WithoutMarker = m9State.events.filter((event) => event.sequence !== m9State.worldUpgradedSequence);
    expect(m9WithoutMarker).toHaveLength(m8State.events.length);
    expect(compareEventStreams(m8State.events, m9WithoutMarker)).toBeNull();
    expect(hashM8WorldState(m8State)).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(hashM9WorldState(m9State)).toMatch(/^sha256:[0-9a-f]{64}$/u);
  });
});
