import { arch, cpus, freemem, hostname, platform, release, totalmem } from 'node:os';

import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import type { M5ArchiveBudgetContext } from '../src/simulation/core/m5Engine';
import {
  M5_EVENT_BUDGET_CLASSES,
  type M5ArchiveEvent,
  type M5BudgetClass,
  type M5WorldState,
  type M5WorldUpgradedEvent,
} from '../src/simulation/core/m5Types';
import { M5_OFFICE_PROVINCE_BY_ID, checkM5WorldInvariants } from '../src/simulation/core/m5State';
import { createM5World } from '../src/simulation/core/m5WorldCreation';
import type { ContentRegistry } from '../src/simulation/core/registry';
import {
  M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  createM5PortableHistoryV4,
  validateM5ArchiveState,
} from '../src/persistence/m5Archive';
import { HASH_VERSION } from '../src/simulation/core/hash';
import type { M3ArchivedContractFacts } from '../src/persistence/m3Store';

export interface M5MemorySnapshot {
  readonly heapUsedBytes: number;
  readonly heapTotalBytes: number;
  readonly rssBytes: number;
  readonly externalBytes: number;
  readonly arrayBuffersBytes: number;
}

export interface M5SummaryStats {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p90: number;
  readonly max: number;
}

export interface M5TickLatencyStats {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

export interface M5RuntimeDetails {
  readonly node: string;
  readonly platform: string;
  readonly osRelease: string;
  readonly architecture: string;
  readonly hostname: string;
  readonly cpuModel: string;
  readonly logicalCpuCount: number;
  readonly totalMemoryBytes: number;
  readonly freeMemoryBytesAtStart: number;
}

export interface M5HistogramBucket {
  readonly label: string;
  readonly minInclusiveMonths: number;
  readonly maxExclusiveMonths: number | null;
  readonly count: number;
}

export const M5_LIFESPAN_HISTOGRAM_BUCKETS = [
  { label: 'under_60y', minInclusiveMonths: 0, maxExclusiveMonths: 720 },
  { label: '60_to_70y', minInclusiveMonths: 720, maxExclusiveMonths: 840 },
  { label: '70_to_80y', minInclusiveMonths: 840, maxExclusiveMonths: 960 },
  { label: '80_to_90y', minInclusiveMonths: 960, maxExclusiveMonths: 1080 },
  { label: '90y_and_over', minInclusiveMonths: 1080, maxExclusiveMonths: null },
] as const;

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

export function summarizeNumbers(values: readonly number[]): M5SummaryStats {
  if (values.length === 0) return { count: 0, min: 0, p50: 0, p90: 0, max: 0 };
  return {
    count: values.length,
    min: Math.min(...values),
    p50: percentile(values, 0.5),
    p90: percentile(values, 0.9),
    max: Math.max(...values),
  };
}

export function summarizeTickLatency(durations: readonly number[]): M5TickLatencyStats {
  if (durations.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  return {
    count: durations.length,
    min: Math.min(...durations),
    p50: percentile(durations, 0.5),
    p95: percentile(durations, 0.95),
    p99: percentile(durations, 0.99),
    max: Math.max(...durations),
  };
}

export function histogram(
  values: readonly number[],
  buckets: readonly { readonly label: string; readonly minInclusiveMonths: number; readonly maxExclusiveMonths: number | null }[],
): M5HistogramBucket[] {
  return buckets.map((bucket) => ({
    label: bucket.label,
    minInclusiveMonths: bucket.minInclusiveMonths,
    maxExclusiveMonths: bucket.maxExclusiveMonths,
    count: values.filter((value) =>
      value >= bucket.minInclusiveMonths
      && (bucket.maxExclusiveMonths === null || value < bucket.maxExclusiveMonths)).length,
  }));
}

export function memorySnapshot(): M5MemorySnapshot {
  const usage = process.memoryUsage();
  return {
    heapUsedBytes: usage.heapUsed,
    heapTotalBytes: usage.heapTotal,
    rssBytes: usage.rss,
    externalBytes: usage.external,
    arrayBuffersBytes: usage.arrayBuffers,
  };
}

export function runtimeDetails(): M5RuntimeDetails {
  return {
    node: process.version,
    platform: platform(),
    osRelease: release(),
    architecture: arch(),
    hostname: hostname(),
    cpuModel: cpus()[0]?.model ?? 'unknown',
    logicalCpuCount: cpus().length,
    totalMemoryBytes: totalmem(),
    freeMemoryBytesAtStart: freemem(),
  };
}

export function measureJsonUtf8Bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

export function createFreshM5World(seed: string, registry: ContentRegistry): M5WorldState {
  const state = createM5World({ seed, registry });
  const living = state.characters.filter((character) => character.status === 'living').length;
  if (living !== 72 || state.characters.length !== 72) {
    throw new Error(`M5 fresh world for seed ${seed} must contain 72 living named characters; found ${living}/${state.characters.length}`);
  }
  if (state.politics.clans.length !== 4) {
    throw new Error(`M5 fresh world for seed ${seed} must contain 4 clans; found ${state.politics.clans.length}`);
  }
  const problems = checkM5WorldInvariants(state);
  if (problems.length > 0) {
    throw new Error(`M5 fresh world for seed ${seed} violates invariants: ${problems.join('; ')}`);
  }
  return state;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadString(event: M5ArchiveEvent, key: string): string | null {
  const payload = (event as { readonly payload?: unknown }).payload;
  if (!isRecord(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function budgetFields(event: M5ArchiveEvent): {
  readonly budgetClass: M5BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as {
    readonly budgetClass?: unknown;
    readonly commandExecutionId?: unknown;
  };
  if (typeof candidate.budgetClass !== 'string'
    || !(M5_EVENT_BUDGET_CLASSES as readonly string[]).includes(candidate.budgetClass)
    || (typeof candidate.commandExecutionId !== 'string' && candidate.commandExecutionId !== null)) {
    return null;
  }
  return {
    budgetClass: candidate.budgetClass as M5BudgetClass,
    commandExecutionId: candidate.commandExecutionId,
  };
}

function groupSourceFor(
  budgetClass: M5BudgetClass,
  groupEvents: readonly M5ArchiveEvent[],
): M5ArchiveBudgetContext['budget']['emissions'][number]['source'] {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

function contractIdOf(event: M5ArchiveEvent): string | null {
  if ('participants' in event) {
    for (const participant of event.participants) {
      if (typeof participant === 'object' && participant !== null && 'kind' in participant
        && participant.kind === 'contract' && 'id' in participant && typeof participant.id === 'string') {
        return participant.id;
      }
    }
  }
  return payloadString(event, 'contractId');
}

function settlementIdOf(event: M5ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  return payloadString(event, 'settlementId');
}

/**
 * Maintains the complete emitted M5 event history plus the minimal contract
 * facts needed to build a real `M5ArchiveBudgetContext` for direct engine
 * calls. Nothing here mutates production content or persistent storage.
 */
export class M5RunArchiveTracker {
  readonly events: M5ArchiveEvent[];
  private monthEvents: M5ArchiveEvent[];
  private readonly terminalSettlements = new Map<string, M5ArchiveEvent>();
  private readonly contractFactsStartSequence: number;

  constructor(state: M5WorldState) {
    this.events = [...state.events];
    this.monthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
    this.contractFactsStartSequence = state.contractFactsStartSequence;
    this.noteEvents(this.events);
  }

  private noteEvents(events: readonly M5ArchiveEvent[]): void {
    for (const event of events) {
      if (event.sequence < this.contractFactsStartSequence) continue;
      if (event.type !== 'contract_settled') continue;
      const contractId = payloadString(event, 'contractId');
      if (contractId !== null) this.terminalSettlements.set(contractId, event);
    }
  }

  onAdvanceMonth(emitted: readonly M5ArchiveEvent[]): void {
    this.events.push(...emitted);
    this.monthEvents = [...emitted];
    this.noteEvents(emitted);
  }

  onCommand(emitted: readonly M5ArchiveEvent[]): void {
    this.events.push(...emitted);
    this.monthEvents.push(...emitted);
    this.noteEvents(emitted);
  }

  private contractFactsFor(state: M5WorldState): Readonly<Record<string, M3ArchivedContractFacts>> {
    return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: this.terminalSettlements.get(contract.contractId) ?? null,
      deliveryReceipt: null,
    }])) as unknown as Readonly<Record<string, M3ArchivedContractFacts>>;
  }

  currentArchive(state: M5WorldState): M5ArchiveBudgetContext {
    const monthIndex = state.clock.monthIndex;
    const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
    const groups = new Map<string, M5ArchiveEvent[]>();
    for (const event of this.monthEvents) {
      const fields = budgetFields(event);
      if (!fields || fields.commandExecutionId === null) continue;
      const group = groups.get(fields.commandExecutionId) ?? [];
      group.push(event);
      groups.set(fields.commandExecutionId, group);
    }
    const emissions: M5ArchiveBudgetContext['budget']['emissions'][number][] = [];
    let unclassifiedLegacyEvents = 0;
    for (const event of this.monthEvents) {
      const fields = budgetFields(event);
      if (!fields) {
        unclassifiedLegacyEvents += 1;
        continue;
      }
      const { budgetClass, commandExecutionId } = fields;
      let source: M5ArchiveBudgetContext['budget']['emissions'][number]['source'];
      if (commandExecutionId === null) {
        source = budgetClass === 'initialization'
          ? 'initialization'
          : budgetClass === 'migration'
            ? 'migration'
            : 'ordinary_command';
      } else if (commandExecutionId === monthlyId) {
        source = 'advance';
      } else {
        source = groupSourceFor(budgetClass, groups.get(commandExecutionId) ?? []);
      }
      emissions.push({
        budgetClass,
        source,
        commandExecutionId,
        contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
        settlementId: budgetClass === 'economy_monthly' ? settlementIdOf(event) : null,
      });
    }
    const marker = this.monthEvents.find((event) =>
      event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 5) as M5WorldUpgradedEvent | undefined;
    const migrationSourceMonthEventCount = marker === undefined
      ? undefined
      : this.monthEvents.filter((event) => event.sequence < marker.sequence).length;
    return {
      worldId: state.worldId,
      headRevision: state.revision,
      contractFactsById: this.contractFactsFor(state),
      budget: {
        monthIndex,
        targetMonthStatus: 'current',
        unclassifiedLegacyEvents,
        ...(migrationSourceMonthEventCount === undefined ? {} : { migrationSourceMonthEventCount }),
        emissions,
        activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
        ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
        retainedLedgerSuffixCount: state.economy.ledger.length,
      },
    };
  }

  nextArchive(state: M5WorldState): M5ArchiveBudgetContext {
    const monthIndex = state.clock.monthIndex + 1;
    return {
      worldId: state.worldId,
      headRevision: state.revision,
      contractFactsById: this.contractFactsFor(state),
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
}

/**
 * Rebuilds the real portable M5 history envelope for `events` and validates it
 * against the complete state with the production archive validators. Throws on
 * any history, sequence, reference, projection or state invariant violation.
 */
export function validateM5HistoryAgainstState(
  state: M5WorldState,
  events: readonly M5ArchiveEvent[],
): void {
  const marker = events.find((event) =>
    event.type === 'world_upgraded' && event.sequence === state.worldUpgradedSequence) as M5WorldUpgradedEvent | undefined;
  if (marker === undefined) {
    throw new Error(`M5 history is missing its v5 world_upgraded marker at sequence ${state.worldUpgradedSequence}`);
  }
  const history = createM5PortableHistoryV4({
    formatVersion: M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: marker.payload.sourceWorldId,
    sourceArchiveFloorSequence: marker.payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: marker.payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: marker.payload.sourceHistoryDigest,
    migrationId: marker.payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: marker.sequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: [...events],
  });
  validateM5ArchiveState(state, history, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
}
