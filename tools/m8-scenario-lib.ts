import { execFileSync } from 'node:child_process';
import { arch, cpus, freemem, hostname, platform, release, totalmem } from 'node:os';

import { advanceM8Month, executeM8Command, validateM8WorldState, type M8ArchiveBudgetContext } from '../src/simulation/core/m8Engine';
import type { M7WorldState } from '../src/simulation/core/m7Types';
import { createM7World } from '../src/simulation/core/m7WorldCreation';
import { HASH_VERSION } from '../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import type { M8BudgetEmission, M8BudgetSource, M8BudgetClass } from '../src/simulation/core/m8Budget';
import { checkM8WorldInvariants, hashM8WorldState } from '../src/simulation/core/m8State';
import {
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_HISTORICAL_START_MONTHS,
  M8_INDEXEDDB_BRANCHES_STORE,
  M8_INDEXEDDB_CHECKPOINTS_STORE,
  M8_INDEXEDDB_DATABASE_NAME,
  M8_INDEXEDDB_QUARANTINE_STORE,
  M8_INDEXEDDB_SNAPSHOTS_STORE,
  M8_INDEXEDDB_WORLDS_STORE,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../src/simulation/core/m8Types';
import {
  m8PrehistoryAdvanceCommandId,
  upgradeM7StateToM8,
  type M8HistoricalStartMonths,
} from '../src/simulation/core/m8WorldCreation';
import {
  createM8PortableArchive,
  createM8PortableHistoryV7,
  type M8PortableArchive,
  type M8PortableArchiveBranch,
  type M8PortableHistoryV7,
  type M8WorldUpgradedEvent,
} from '../src/persistence/m8Archive';
import type { M8SaveStoreOptions } from '../src/persistence/m8Store';
import type { ContentRegistry } from '../src/simulation/core/registry';

export type M8StoreFactory = NonNullable<M8SaveStoreOptions['indexedDB']>;

export interface M8EnvironmentInfo {
  readonly node: string;
  readonly platform: string;
  readonly osRelease: string;
  readonly architecture: string;
  readonly hostname: string;
  readonly cpuModel: string;
  readonly logicalCpuCount: number;
  readonly totalMemoryBytes: number;
  readonly freeMemoryBytes: number;
  readonly timestamp: string;
  readonly head: string;
  readonly worktreeClean: boolean;
  readonly command: string;
}

export interface M8ProtocolStamp {
  readonly seeds: readonly string[];
  readonly expectedSeeds: readonly string[];
  readonly seedsFrozen: boolean;
  readonly months: number;
  readonly expectedMonths: number;
  readonly monthsMatchProtocol: boolean;
  readonly protocolCompliant: boolean;
}

export interface M8WorldWithHistory {
  readonly state: M8WorldState;
  readonly events: M8ArchiveEvent[];
}

export interface M8WorldWithHistoryOptions {
  readonly seed: string;
  readonly registry: ContentRegistry;
  readonly professionId?: string | null;
  readonly historicalStartMonths?: M8HistoricalStartMonths;
  /** Optional per-prehistory-month hook (used by scenario reports to assert invariants monthly). */
  readonly onPrehistoryMonth?: (monthIndex: number, state: M8WorldState) => void;
}

export interface M8ScenarioCheck {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface M8CommandApplyResult {
  readonly state: M8WorldState;
  readonly status: 'applied' | 'rejected' | 'duplicate' | 'interrupted';
  readonly code: string | null;
  readonly message: string | null;
  readonly events: readonly M8ArchiveEvent[];
}

export interface M8RawStoreSnapshot {
  readonly stores: Readonly<Record<string, readonly unknown[]>>;
  readonly recordBytesByStore: Readonly<Record<string, number>>;
  readonly totalBytes: number;
}

export function gitHead(repositoryRoot: string = process.cwd()): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repositoryRoot, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

export function gitWorktreeClean(repositoryRoot: string = process.cwd()): boolean {
  try {
    return execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    }).trim().length === 0;
  } catch {
    return false;
  }
}

export function m8EnvironmentInfo(command: string, repositoryRoot: string = process.cwd()): M8EnvironmentInfo {
  return {
    node: process.version,
    platform: platform(),
    osRelease: release(),
    architecture: arch(),
    hostname: hostname(),
    cpuModel: cpus()[0]?.model ?? 'unknown',
    logicalCpuCount: cpus().length,
    totalMemoryBytes: totalmem(),
    freeMemoryBytes: freemem(),
    timestamp: new Date().toISOString(),
    head: gitHead(repositoryRoot),
    worktreeClean: gitWorktreeClean(repositoryRoot),
    command,
  };
}

export function buildM8ProtocolStamp(input: {
  readonly seeds: readonly string[];
  readonly expectedSeeds: readonly string[];
  readonly months: number;
  readonly expectedMonths: number;
}): M8ProtocolStamp {
  const seedsMatch = input.seeds.length === input.expectedSeeds.length
    && input.seeds.every((seed, index) => seed === input.expectedSeeds[index]);
  const monthsMatch = input.months === input.expectedMonths;
  return {
    seeds: [...input.seeds],
    expectedSeeds: [...input.expectedSeeds],
    seedsFrozen: seedsMatch,
    months: input.months,
    expectedMonths: input.expectedMonths,
    monthsMatchProtocol: monthsMatch,
    protocolCompliant: seedsMatch && monthsMatch,
  };
}

export function contractFactsForM8(state: M8WorldState): M8ArchiveBudgetContext['contractFactsById'] {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as M8ArchiveBudgetContext['contractFactsById'];
}

export function m8NextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsForM8(state),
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadString(event: M8ArchiveEvent, key: string): string | null {
  const payload = (event as { readonly payload?: unknown }).payload;
  if (!isRecord(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function contractIdOf(event: M8ArchiveEvent): string | null {
  const participants = (event as {
    readonly participants?: readonly { readonly kind?: string; readonly id?: string }[];
  }).participants;
  if (Array.isArray(participants)) {
    for (const participant of participants) {
      if (participant.kind === 'contract' && typeof participant.id === 'string') return participant.id;
    }
  }
  return payloadString(event, 'contractId');
}

function settlementIdOf(event: M8ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  return payloadString(event, 'settlementId');
}

type M8ContractFacts = NonNullable<M8ArchiveBudgetContext['contractFactsById']>;

function archivedFactsForM8(
  state: M8WorldState,
  events: readonly M8ArchiveEvent[],
): M8ContractFacts {
  const settlements = new Map<string, unknown>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      const contractId = payloadString(event, 'contractId');
      if (contractId === null) continue;
      settlements.set(contractId, event);
    }
  }
  return Object.fromEntries(state.contracts.map(({ contractId }) => [contractId, {
    headRevision: state.revision,
    terminalSettlement: settlements.get(contractId) ?? null,
    deliveryReceipt: null,
  }])) as M8ContractFacts;
}

function isM8BudgetClass(value: unknown): value is M8BudgetClass {
  return typeof value === 'string' && (M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function eventBudgetFields(event: M8ArchiveEvent): {
  readonly budgetClass: M8BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as {
    readonly budgetClass?: unknown;
    readonly commandExecutionId?: unknown;
  };
  if (!isM8BudgetClass(candidate.budgetClass)
    || (typeof candidate.commandExecutionId !== 'string' && candidate.commandExecutionId !== null)) {
    return null;
  }
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function groupSourceFor(
  budgetClass: M8BudgetClass,
  groupEvents: readonly M8ArchiveEvent[],
): M8BudgetSource {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

/**
 * Current-month budget context mirroring `m8EngineService.currentArchive`
 * (handles both `m8-month` and `m8-prehistory` monthly advance execution ids,
 * unclassified frozen prefix events and archived contract facts).
 */
export function m8CurrentArchive(
  state: M8WorldState,
  fullEvents: readonly M8ArchiveEvent[],
): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyIds = new Set([
    deriveStableId('cmd', `m8-month|${state.worldId}|${monthIndex}`),
    m8PrehistoryAdvanceCommandId(state.worldId, monthIndex),
  ]);
  const monthEvents = fullEvents.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M8ArchiveEvent[]>();
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M8BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M8BudgetSource;
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization'
        ? 'initialization'
        : budgetClass === 'migration'
          ? 'migration'
          : 'ordinary_command';
    } else if (monthlyIds.has(commandExecutionId)) {
      source = 'advance';
    } else {
      source = groupSourceFor(budgetClass, groups.get(commandExecutionId) ?? []);
    }
    const contractId = budgetClass === 'contract_monthly' ? contractIdOf(event) : null;
    const settlementId = budgetClass === 'economy_monthly' ? settlementIdOf(event) : null;
    emissions.push({ budgetClass, source, commandExecutionId, contractId, settlementId });
  }
  const marker = monthEvents.find((event) =>
    event.type === 'world_upgraded' && event.eventFormatVersion === M8_EVENT_FORMAT_VERSION);
  const migrationSourceMonthEventCount = marker === undefined
    ? undefined
    : monthEvents.filter((event) => event.sequence < marker.sequence).length;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: archivedFactsForM8(state, fullEvents),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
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

/**
 * Builds an M8 world with the exact `createM8World` algorithm (M7 bootstrap →
 * v4..v8 markers → optional real prehistory with the `m8-prehistory` prefix)
 * while accumulating the complete objective archive (all sequences from the
 * archive floor through the head), which `createM8World` intentionally does
 * not return because `state.events` is only the retained sliding window.
 */
export function createM8WorldWithHistory(options: M8WorldWithHistoryOptions): M8WorldWithHistory {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const historicalStartMonths = options.historicalStartMonths ?? 0;
  if (!(M8_HISTORICAL_START_MONTHS as readonly number[]).includes(historicalStartMonths)) {
    throw new Error(`historicalStartMonths must be one of ${M8_HISTORICAL_START_MONTHS.join(', ')} (got ${String(historicalStartMonths)})`);
  }
  const registry = options.registry;
  const m7 = createM7World({
    seed,
    registry,
    ...(options.professionId === undefined ? {} : { professionId: options.professionId }),
  });
  const origin = historicalStartMonths === 0
    ? 'new'
    : `historical:${historicalStartMonths}` as const;
  let state = upgradeM7StateToM8(m7 as M7WorldState, { registry, origin });
  const events: M8ArchiveEvent[] = [...(state.events as M8ArchiveEvent[])];
  for (let month = 1; month <= historicalStartMonths; month += 1) {
    const outcome = advanceM8Month({
      state,
      archive: m8NextArchive(state),
      interruptionPolicy: 'none',
      commandPrefix: 'm8-prehistory',
    });
    if (outcome.result.status === 'rejected') {
      throw new Error(`M8 prehistory month ${month} failed: ${outcome.result.code} ${outcome.result.message}`);
    }
    if (outcome.result.status !== 'applied') {
      throw new Error(`M8 prehistory month ${month} must not be interrupted`);
    }
    state = outcome.state;
    events.push(...(outcome.result.events as M8ArchiveEvent[]));
    options.onPrehistoryMonth?.(month, state);
  }
  const problems = validateM8WorldState(state);
  if (problems !== null) {
    throw new Error(`M8 world is invalid: ${problems
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`);
  }
  return { state, events };
}

export function executeM8ScenarioCommand(
  state: M8WorldState,
  fullEvents: readonly M8ArchiveEvent[],
  command: unknown,
): M8CommandApplyResult {
  const outcome = executeM8Command(state, command, m8CurrentArchive(state, fullEvents));
  const result = outcome.result;
  if (result.status === 'applied') {
    return { state: outcome.state, status: 'applied', code: null, message: null, events: result.events };
  }
  if (result.status === 'interrupted') {
    return {
      state: outcome.state,
      status: 'interrupted',
      code: result.pauseReason,
      message: null,
      events: result.events,
    };
  }
  if (result.status === 'duplicate') {
    return { state: outcome.state, status: 'duplicate', code: null, message: 'duplicate command', events: [] };
  }
  return { state: outcome.state, status: 'rejected', code: result.code, message: result.message, events: [] };
}

export function m8MarkerEvent(
  state: M8WorldState,
  events: readonly M8ArchiveEvent[],
): M8WorldUpgradedEvent {
  const marker = events.find((event) =>
    event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && event.eventFormatVersion === M8_EVENT_FORMAT_VERSION) as unknown as M8WorldUpgradedEvent | undefined;
  if (marker === undefined) throw new Error('M8 archive is missing its v8 world_upgraded marker');
  return marker;
}

export function createM8HistoryFromState(
  state: M8WorldState,
  events: readonly M8ArchiveEvent[],
): M8PortableHistoryV7 {
  const marker = m8MarkerEvent(state, events);
  const payload = marker.payload;
  return createM8PortableHistoryV7({
    formatVersion: M8_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: [...events],
  });
}

export const M8_DEFAULT_MAIN_BRANCH: M8PortableArchiveBranch = Object.freeze({
  branchId: 'main',
  label: '主线',
  parentBranchId: null,
  forkRevision: null,
});

export function createM8PortableArchiveForState(
  state: M8WorldState,
  events: readonly M8ArchiveEvent[],
  options: {
    readonly exportedAtEpochMs: number;
    readonly branch?: M8PortableArchiveBranch;
    readonly compression?: 'gzip' | 'none';
  },
): M8PortableArchive {
  return createM8PortableArchive({
    state,
    objectiveHistory: createM8HistoryFromState(state, events),
    branch: options.branch ?? M8_DEFAULT_MAIN_BRANCH,
    exportedAtEpochMs: options.exportedAtEpochMs,
    ...(options.compression === undefined ? {} : { compression: options.compression }),
  });
}

export async function readM8RawStores(
  factory: M8StoreFactory,
  dbName: string = M8_INDEXEDDB_DATABASE_NAME,
): Promise<M8RawStoreSnapshot> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open M8 raw store database'));
  });
  const storeNames = [
    M8_INDEXEDDB_WORLDS_STORE,
    M8_INDEXEDDB_CHECKPOINTS_STORE,
    M8_INDEXEDDB_QUARANTINE_STORE,
    M8_INDEXEDDB_SNAPSHOTS_STORE,
    M8_INDEXEDDB_BRANCHES_STORE,
  ];
  try {
    const stores = await new Promise<Record<string, unknown[]>>((resolve, reject) => {
      const transaction = database.transaction(storeNames, 'readonly');
      const result: Record<string, unknown[]> = {};
      for (const storeName of storeNames) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => { result[storeName] = request.result as unknown[]; };
        request.onerror = () => reject(request.error ?? new Error(`Could not read ${storeName}`));
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error('M8 raw store read failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('M8 raw store read aborted'));
    });
    const recordBytesByStore: Record<string, number> = {};
    let totalBytes = 0;
    for (const storeName of storeNames) {
      const bytes = Buffer.byteLength(JSON.stringify(stores[storeName] ?? []), 'utf8');
      recordBytesByStore[storeName] = bytes;
      totalBytes += bytes;
    }
    return { stores, recordBytesByStore, totalBytes };
  } finally {
    database.close();
  }
}

export function checkM8MonthInvariants(state: M8WorldState, label: string): string[] {
  return checkM8WorldInvariants(state).map((problem) => `${label}: ${problem}`);
}

export function m8FinalStateDigest(state: M8WorldState): { readonly hash: string; readonly monthIndex: number; readonly revision: number } {
  return { hash: hashM8WorldState(state), monthIndex: state.clock.monthIndex, revision: state.revision };
}
