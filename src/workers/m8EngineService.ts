import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { MAX_ADVANCE_COMMAND_ID_LENGTH } from '../simulation/core/commands';
import { hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { MAX_COMMAND_LOG, MAX_MONTHS_PER_COMMAND, type CommandId } from '../simulation/core/types';
import {
  advanceM8Month,
  executeM8Command,
  validateM8WorldState,
  type M8ArchiveBudgetContext,
  type M8CommandResult,
} from '../simulation/core/m8Engine';
import {
  m8CommandFingerprint,
  m8CommandSchema,
  type M8RejectionCode,
} from '../simulation/core/m8Commands';
import { createM8ContentRegistry } from '../simulation/core/m8Content';
import {
  M8_INVALID_HISTORICAL_START,
  M8WorldCreationError,
  m8PrehistoryAdvanceCommandId,
  upgradeM7StateToM8,
} from '../simulation/core/m8WorldCreation';
import { createM7World } from '../simulation/core/m7WorldCreation';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
  buildM8LegendsIndex,
} from '../simulation/core/m8Queries';
import { legendsEntry, legendsList, legendsOverview } from '../simulation/history/legends';
import {
  LEGENDS_KINDS,
  LEGENDS_KIND_INVALID,
  LegendsError,
  type LegendsIndex,
  type LegendsKind,
  type LegendsLimits,
} from '../simulation/history/types';
import {
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_HISTORICAL_START_MONTHS,
  M8_INDEXEDDB_DATABASE_NAME,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_LEGENDS_MAX_TIMELINE,
  M8_LEGENDS_PAGE_SIZE,
  M8_MAX_PORTABLE_FILE_BYTES,
  type M8ArchiveEvent,
  type M8BudgetClass,
  type M8WorldState,
} from '../simulation/core/m8Types';
import type { M8BudgetEmission, M8BudgetSource } from '../simulation/core/m8Budget';
import type { ContentRegistry } from '../simulation/core/registry';
import { ArchiveError } from '../persistence/archive';
import {
  M8ArchiveError,
  createM8PortableArchive,
  encodeM8PortableArchive,
  m8PortableFileName,
} from '../persistence/m8Archive';
import {
  M8_MAIN_BRANCH_ID,
  M8_MAIN_BRANCH_LABEL,
  M8MigrationConflictError,
  M8SaveConflictError,
  M8StoreError,
  openM8SaveStore,
  type M8BranchListItem,
  type M8BranchRecord,
  type M8CreateBranchInput,
  type M8CreateSnapshotInput,
  type M8DeleteBranchInput,
  type M8DeleteSnapshotInput,
  type M8ListSnapshotsInput,
  type M8RenameBranchInput,
  type M8RestoreSnapshotInput,
  type M8SaveOutcome,
  type M8SaveStore,
  type M8SnapshotSummary,
  type M8StoredMigrationOutcome,
  type M8WorldListItem,
} from '../persistence/m8Store';
import {
  M8_WORKER_ERROR_CODES,
  base64DecodedByteLength,
  base64ToBytes,
  bytesToBase64,
  errorMessage,
  m8EngineQuerySchema,
  m8WorkerOperationSchema,
  type M8AdvanceCommand,
  type M8AdvanceResult,
  type M8CancelledAdvanceResult,
  type M8CreateCancelledResult,
  type M8CreateWorldResult,
  type M8EngineQuery,
  type M8EngineQueryResult,
  type M8ExportResult,
  type M8ProgressListener,
  type M8WorkerErrorCode,
  type M8WorkerOperation,
  type M8WorkerValue,
} from './m8Protocol';

export class M8ServiceError extends Error {
  constructor(readonly code: M8WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M8ServiceError';
  }
}

export interface M8EngineServiceOptions {
  readonly store?: M8SaveStore;
  readonly registry?: ContentRegistry;
  /** Wall-clock provider for the default store only; `src/workers/**` never reads Date. */
  readonly now?: () => number;
}

interface AdvanceLogEntry {
  readonly fingerprint: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
}

interface AdoptedWorld {
  readonly worldId: string;
  readonly branchId: string;
  readonly state: M8WorldState;
  readonly historyEvents: readonly M8ArchiveEvent[];
}

type M8ContractFacts = NonNullable<M8ArchiveBudgetContext['contractFactsById']>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asWorkerCode(code: string, fallback: M8WorkerErrorCode): M8WorkerErrorCode {
  return (M8_WORKER_ERROR_CODES as readonly string[]).includes(code)
    ? code as M8WorkerErrorCode
    : fallback;
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`).join('; ');
}

function mapServiceError(error: unknown): M8ServiceError {
  if (error instanceof M8ServiceError) return error;
  if (error instanceof M8SaveConflictError) return new M8ServiceError('SAVE_CONFLICT', error.message);
  if (error instanceof M8MigrationConflictError) return new M8ServiceError('MIGRATION_CONFLICT', error.message);
  if (error instanceof M8StoreError) return new M8ServiceError(asWorkerCode(error.code, 'ARCHIVE_ERROR'), error.message);
  if (error instanceof M8ArchiveError) return new M8ServiceError(asWorkerCode(error.code, 'ARCHIVE_ERROR'), error.message);
  if (error instanceof LegendsError) return new M8ServiceError(asWorkerCode(error.code, 'ENGINE_ERROR'), error.message);
  if (error instanceof M8WorldCreationError) {
    return new M8ServiceError(
      error.code === M8_INVALID_HISTORICAL_START ? 'INVALID_HISTORICAL_START' : 'ENGINE_ERROR',
      error.message,
    );
  }
  if (error instanceof ArchiveError) {
    return new M8ServiceError(asWorkerCode(error.code, 'ARCHIVE_ERROR'), error.message);
  }
  return new M8ServiceError('ENGINE_ERROR', errorMessage(error));
}

function rejected(commandId: string, revision: number, code: M8RejectionCode, message: string): M8CommandResult {
  return { status: 'rejected', commandId, revision, code, message };
}

function duplicate(commandId: string, revision: number): M8CommandResult {
  return { status: 'duplicate', commandId, revision, duplicate: true };
}

function yieldToHost(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const ADVANCE_IDENTITY_TAG_LENGTH = 24;
const ADVANCE_IDENTITY_TAG_START = 'sha256:'.length;

function advanceIdentityTag(outerFingerprint: string): string {
  return outerFingerprint.slice(
    ADVANCE_IDENTITY_TAG_START,
    ADVANCE_IDENTITY_TAG_START + ADVANCE_IDENTITY_TAG_LENGTH,
  );
}

function advanceNamespace(outerId: string): string {
  const maxSuffixLength = 1 + String(MAX_MONTHS_PER_COMMAND - 1).length + 1 + ADVANCE_IDENTITY_TAG_LENGTH;
  if (outerId.length + maxSuffixLength <= MAX_ADVANCE_COMMAND_ID_LENGTH) return outerId;
  return `sub_${hashCanonical({ outerId }).slice(
    ADVANCE_IDENTITY_TAG_START,
    ADVANCE_IDENTITY_TAG_START + ADVANCE_IDENTITY_TAG_LENGTH,
  )}`;
}

function subCommandId(outerId: string, offset: number, identityTag: string): string {
  return `${advanceNamespace(outerId)}#${offset}#${identityTag}`;
}

function innerAdvanceCommand(
  command: M8AdvanceCommand,
  offset: number,
  expectedRevision: number,
  identityTag: string,
): M8AdvanceCommand {
  return {
    ...command,
    commandId: subCommandId(command.commandId, offset, identityTag) as CommandId,
    expectedRevision,
    payload: { months: 1, interruptionPolicy: command.payload.interruptionPolicy },
  } as M8AdvanceCommand;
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

function archivedFacts(
  state: M8WorldState,
  events: readonly M8ArchiveEvent[],
  requests: readonly { readonly contractId: string }[],
): M8ContractFacts {
  const settlements = new Map<string, M8ArchiveEvent>();
  const receipts = new Map<string, M8ArchiveEvent>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      const contractId = payloadString(event, 'contractId');
      if (contractId === null) continue;
      if (settlements.has(contractId)) {
        throw new M8ServiceError('ARCHIVE_ERROR', `Duplicate terminal fact for ${contractId}`);
      }
      settlements.set(contractId, event);
    } else if (event.type === 'resources_transferred') {
      const contractId = payloadString(event, 'contractId');
      const deliveryId = payloadString(event, 'deliveryId');
      if (contractId === null || deliveryId === null) continue;
      const key = `${contractId}\u0000${deliveryId}`;
      if (receipts.has(key)) {
        throw new M8ServiceError('ARCHIVE_ERROR', `Duplicate delivery receipt for ${contractId}`);
      }
      receipts.set(key, event);
    }
  }
  return Object.fromEntries(requests.map(({ contractId }) => [contractId, {
    headRevision: state.revision,
    terminalSettlement: settlements.get(contractId) ?? null,
    deliveryReceipt: null,
  }])) as unknown as M8ContractFacts;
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

function currentArchive(
  state: M8WorldState,
  events: readonly M8ArchiveEvent[],
): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  // Monthly events carry the `m8-month` id for normal advances and the
  // `m8-prehistory` id for historical-start prehistory; both are the single
  // `advance` source of their month (checkM8EventBudget requires exactly one
  // advance execution on every month > 0).
  const monthlyIds = new Set([
    deriveStableId('cmd', `m8-month|${state.worldId}|${monthIndex}`),
    m8PrehistoryAdvanceCommandId(state.worldId, monthIndex),
  ]);
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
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
    event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION);
  const migrationSourceMonthEventCount = marker === undefined
    ? undefined
    : monthEvents.filter((event) => event.sequence < marker.sequence).length;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: archivedFacts(
      state,
      events,
      state.contracts.map(({ contractId }) => ({ contractId })),
    ),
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

/**
 * Next-month budget context for the in-memory historical-start prehistory
 * loop; isomorphic to `m8WorldCreation`'s private helper (the C3 loop is
 * copied here so the worker can yield progress and cancel between months).
 */
function prehistoryArchiveFor(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById = Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as M8ContractFacts;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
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

function legendsLimits(): LegendsLimits {
  return {
    maxEntriesPerKind: M8_LEGENDS_MAX_ENTRIES_PER_KIND,
    pageSize: M8_LEGENDS_PAGE_SIZE,
    maxTimeline: M8_LEGENDS_MAX_TIMELINE,
  };
}

function snapshotSummary(record: M8SnapshotSummary): M8SnapshotSummary {
  return {
    snapshotId: record.snapshotId,
    worldKey: record.worldKey,
    worldId: record.worldId,
    branchId: record.branchId,
    label: record.label,
    createdAtEpochMs: record.createdAtEpochMs,
    revision: record.revision,
    monthIndex: record.monthIndex,
    stateChecksum: record.stateChecksum,
  };
}

export class M8EngineService {
  private readonly store: M8SaveStore;
  private readonly registry: ContentRegistry;
  private readonly now: () => number;
  private state: M8WorldState | null = null;
  private currentWorldId: string | null = null;
  private currentBranchId: string | null = null;
  private historyEvents: readonly M8ArchiveEvent[] = [];
  private legendsCache: { readonly key: string; readonly index: LegendsIndex } | null = null;
  private mutationTail: Promise<void> = Promise.resolve();
  private readonly cancelRequests = new Set<string>();
  private readonly advanceLog = new Map<string, AdvanceLogEntry>();

  constructor(options: M8EngineServiceOptions = {}) {
    this.registry = options.registry ?? createM8ContentRegistry();
    this.now = options.now ?? (() => 0);
    this.store = options.store ?? openM8SaveStore({
      indexedDB: globalThis.indexedDB,
      dbName: M8_INDEXEDDB_DATABASE_NAME,
      now: this.now,
    });
  }

  async handle(
    operation: M8WorkerOperation,
    onProgress?: M8ProgressListener,
  ): Promise<M8WorkerValue> {
    const parsed = m8WorkerOperationSchema.safeParse(operation);
    if (!parsed.success) {
      throw new M8ServiceError('INVALID_REQUEST', `M8 worker operation is invalid: ${formatIssues(parsed.error.issues)}`);
    }
    const request = parsed.data;
    try {
      switch (request.type) {
        case 'create':
          return await this.create(
            request.seed,
            request.professionId,
            request.historicalStartMonths,
            request.commandId,
            onProgress,
          );
        case 'load': return await this.load(request.worldId, request.branchId);
        case 'listStored': return await this.listStored();
        case 'migrateStored': return await this.migrateStored(request.sourceWorldId);
        case 'save': return await this.save();
        case 'command': return await this.execute(request.command, onProgress);
        case 'advance': return await this.advance(request.command, onProgress);
        case 'cancel': return this.cancel(request.commandId);
        case 'query': return await this.query(request.query);
        case 'export': return await this.exportPortable(request.worldId, request.branchId);
        case 'importPortable': return await this.importPortable(request.base64);
        case 'createSnapshot': return await this.createSnapshot({
          worldId: request.worldId,
          branchId: request.branchId,
          label: request.label,
        });
        case 'listSnapshots': return await this.listSnapshots({
          worldId: request.worldId,
          branchId: request.branchId,
        });
        case 'deleteSnapshot': return await this.deleteSnapshot({
          worldId: request.worldId,
          branchId: request.branchId,
          snapshotId: request.snapshotId,
        });
        case 'restoreSnapshot': return await this.restoreSnapshot({
          worldId: request.worldId,
          branchId: request.branchId,
          snapshotId: request.snapshotId,
          label: request.label,
        });
        case 'createBranch': return await this.createBranch({
          worldId: request.worldId,
          branchId: request.branchId,
          label: request.label,
          from: request.from,
        });
        case 'renameBranch': return await this.renameBranch({
          worldId: request.worldId,
          branchId: request.branchId,
          label: request.label,
        });
        case 'deleteBranch': return await this.deleteBranch({
          worldId: request.worldId,
          branchId: request.branchId,
        });
        case 'listBranches': return await this.listBranches(request.worldId);
      }
    } catch (error) {
      throw mapServiceError(error);
    }
  }

  create(
    seed: string,
    professionId?: string | null,
    historicalStartMonths?: number,
    commandId?: string,
    onProgress?: M8ProgressListener,
  ): Promise<M8CreateWorldResult> {
    return this.run(() => this.serializeMutation(async () => {
      const months = historicalStartMonths ?? 0;
      if (!(M8_HISTORICAL_START_MONTHS as readonly number[]).includes(months)) {
        throw new M8ServiceError(
          'INVALID_HISTORICAL_START',
          `historicalStartMonths must be one of ${M8_HISTORICAL_START_MONTHS.join(', ')} (got ${String(months)})`,
        );
      }
      const m7 = createM7World({
        seed,
        registry: this.registry,
        ...(professionId === undefined ? {} : { professionId }),
      });
      const origin = months === 0 ? 'new' : `historical:${months}` as const;
      let state = upgradeM7StateToM8(m7, { registry: this.registry, origin });
      let fullEvents: M8ArchiveEvent[] = [...state.events];
      try {
        for (let month = 1; month <= months; month += 1) {
          if (commandId !== undefined && this.cancelRequests.has(commandId)) {
            const cancelled: M8CreateCancelledResult = {
              status: 'cancelled',
              monthsCompleted: month - 1,
              totalMonths: months,
            };
            return cancelled;
          }
          const outcome = advanceM8Month({
            state,
            archive: prehistoryArchiveFor(state),
            interruptionPolicy: 'none',
            commandPrefix: 'm8-prehistory',
          });
          if (outcome.result.status === 'rejected') {
            throw new M8ServiceError(
              'ENGINE_ERROR',
              `M8 prehistory month ${month} failed: ${outcome.result.code} ${outcome.result.message}`,
            );
          }
          if (outcome.result.status !== 'applied') {
            throw new M8ServiceError('ENGINE_ERROR', `M8 prehistory month ${month} must not be interrupted`);
          }
          state = outcome.state;
          fullEvents = [...fullEvents, ...(outcome.result.events as M8ArchiveEvent[])];
          await onProgress?.({
            completedMonths: month,
            totalMonths: months,
            revision: state.revision,
            monthIndex: state.clock.monthIndex,
          });
          await yieldToHost();
        }
        const problems = validateM8WorldState(state);
        if (problems !== null) {
          throw new M8ServiceError('ENGINE_ERROR', `M8 world is invalid: ${formatIssues(problems)}`);
        }
        const stored = await this.saveNewWorldOrLoadExisting(state, fullEvents);
        this.adopt(stored);
        return structuredClone(stored.state);
      } finally {
        if (commandId !== undefined) this.cancelRequests.delete(commandId);
      }
    }));
  }

  load(worldId: string, branchId: string): Promise<M8WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const loaded = await this.store.loadM8(worldId, branchId, this.registry);
      if (loaded.status === 'empty') {
        throw new M8ServiceError('NOT_FOUND', `No stored M8 world exists for ${worldId}#${branchId}`);
      }
      if (loaded.status === 'corrupt') {
        throw new M8ServiceError(
          'CORRUPT',
          `Stored M8 world ${worldId}#${branchId} is corrupt: ${loaded.problems.join('; ')}`,
        );
      }
      this.adopt({
        worldId,
        branchId,
        state: loaded.state,
        historyEvents: [...loaded.history.events],
      });
      return structuredClone(loaded.state);
    }));
  }

  listStored(): Promise<M8WorldListItem[]> {
    return this.run(() => this.store.listStored(this.registry));
  }

  migrateStored(sourceWorldId: string): Promise<M8WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let outcome: M8StoredMigrationOutcome;
      try {
        outcome = await this.store.migrateStored(sourceWorldId, this.registry);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(`No stored M7 world exists for ${sourceWorldId}`)) {
          throw new M8ServiceError('NOT_FOUND', `No stored M7 world exists for ${sourceWorldId}`);
        }
        throw error;
      }
      this.adopt({
        worldId: outcome.worldId,
        branchId: outcome.branchId,
        state: outcome.state,
        historyEvents: [...outcome.history.events],
      });
      return structuredClone(outcome.state);
    }));
  }

  save(): Promise<M8SaveOutcome> {
    return this.run(() => this.serializeMutation(async () => {
      const state = this.requireWorld();
      const worldId = this.requireWorldId();
      const branchId = this.requireBranchId();
      const loaded = await this.store.loadM8(worldId, branchId, this.registry);
      if (loaded.status === 'corrupt') {
        throw new M8ServiceError('CORRUPT', `Stored M8 world ${worldId}#${branchId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      let expectedPreviousRevision: number | null;
      let events: readonly M8ArchiveEvent[];
      if (loaded.status === 'empty') {
        expectedPreviousRevision = null;
        events = this.historyEvents;
      } else {
        if (loaded.state.revision !== state.revision
          || hashCanonical(loaded.state) !== hashCanonical(state)) {
          throw new M8ServiceError('STALE_HEAD', 'Stored M8 head differs from the loaded world');
        }
        expectedPreviousRevision = loaded.state.revision;
        events = loaded.history.events;
      }
      return await this.store.save(state, events, this.registry, {
        worldId,
        branchId,
        expectedPreviousRevision,
      });
    }));
  }

  exportPortable(worldId: string, branchId: string): Promise<M8ExportResult> {
    return this.run(async () => {
      const loaded = await this.store.loadM8(worldId, branchId, this.registry);
      if (loaded.status === 'empty') {
        throw new M8ServiceError('NOT_FOUND', `No stored M8 world exists for ${worldId}#${branchId}`);
      }
      if (loaded.status === 'corrupt') {
        throw new M8ServiceError('CORRUPT', `Stored M8 world ${worldId}#${branchId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      const branches = await this.store.listBranches(worldId);
      const branch = branches.find((entry) => entry.branchId === branchId);
      const label = branch?.label ?? (branchId === M8_MAIN_BRANCH_ID ? M8_MAIN_BRANCH_LABEL : branchId);
      const archive = createM8PortableArchive({
        state: loaded.state,
        objectiveHistory: loaded.history,
        branch: {
          branchId,
          label,
          parentBranchId: loaded.header.parentBranchId,
          forkRevision: loaded.header.forkRevision,
        },
        exportedAtEpochMs: this.now(),
      });
      const bytes = await encodeM8PortableArchive(archive);
      const encoding = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? 'gzip' : 'none';
      return {
        fileName: m8PortableFileName(label, loaded.state.clock.monthIndex, loaded.state.revision),
        encoding,
        base64: bytesToBase64(bytes),
        sha256: `sha256:${bytesToHex(sha256(bytes))}`,
        byteLength: bytes.byteLength,
      };
    });
  }

  importPortable(base64: string): Promise<M8WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let decodedLength: number;
      try {
        decodedLength = base64DecodedByteLength(base64);
      } catch {
        throw new M8ServiceError('INVALID_REQUEST', 'importPortable base64 is malformed');
      }
      if (decodedLength > M8_MAX_PORTABLE_FILE_BYTES) {
        throw new M8ServiceError(
          'IMPORT_TOO_LARGE',
          `M8 portable file is ${decodedLength} bytes; the file limit is ${M8_MAX_PORTABLE_FILE_BYTES}`,
        );
      }
      let bytes: Uint8Array;
      try {
        bytes = base64ToBytes(base64);
      } catch {
        throw new M8ServiceError('INVALID_REQUEST', 'importPortable base64 is malformed');
      }
      const outcome = await this.store.importPortable(bytes, this.registry);
      const loaded = await this.store.loadM8(outcome.worldId, outcome.branchId, this.registry);
      if (loaded.status === 'empty') {
        throw new M8ServiceError('NOT_FOUND', `No stored M8 world exists for ${outcome.worldId}#${outcome.branchId}`);
      }
      if (loaded.status === 'corrupt') {
        throw new M8ServiceError(
          'CORRUPT',
          `Stored M8 world ${outcome.worldId}#${outcome.branchId} is corrupt: ${loaded.problems.join('; ')}`,
        );
      }
      this.adopt({
        worldId: outcome.worldId,
        branchId: outcome.branchId,
        state: loaded.state,
        historyEvents: [...loaded.history.events],
      });
      return structuredClone(loaded.state);
    }));
  }

  execute(input: unknown, onProgress?: M8ProgressListener): Promise<M8AdvanceResult> {
    return this.run(() => {
      const parsed = m8CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M8AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  advance(input: unknown, onProgress?: M8ProgressListener): Promise<M8AdvanceResult> {
    return this.execute(input, onProgress);
  }

  cancel(commandId: string): boolean {
    this.cancelRequests.add(commandId);
    return true;
  }

  query(input: unknown): Promise<M8EngineQueryResult> {
    return this.run(async () => {
      const parsed = m8EngineQuerySchema.safeParse(input);
      if (!parsed.success) {
        throw new M8ServiceError('INVALID_QUERY', `M8 query failed schema validation: ${formatIssues(parsed.error.issues)}`);
      }
      return this.queryNow(parsed.data);
    });
  }

  createBranch(input: M8CreateBranchInput): Promise<M8BranchRecord> {
    return this.run(() => this.serializeMutation(() => this.store.createBranch(input)));
  }

  listBranches(worldId: string): Promise<M8BranchListItem[]> {
    return this.run(() => this.store.listBranches(worldId));
  }

  renameBranch(input: M8RenameBranchInput): Promise<M8BranchRecord> {
    return this.run(() => this.serializeMutation(() => this.store.renameBranch(input)));
  }

  deleteBranch(input: M8DeleteBranchInput): Promise<boolean> {
    return this.run(() => this.serializeMutation(async () => {
      await this.store.deleteBranch(input);
      return true;
    }));
  }

  createSnapshot(input: M8CreateSnapshotInput): Promise<M8SnapshotSummary> {
    return this.run(() => this.serializeMutation(async () => {
      const record = await this.store.createSnapshot(input);
      return snapshotSummary(record);
    }));
  }

  listSnapshots(input: M8ListSnapshotsInput): Promise<M8SnapshotSummary[]> {
    return this.run(() => this.store.listSnapshots(input));
  }

  deleteSnapshot(input: M8DeleteSnapshotInput): Promise<boolean> {
    return this.run(() => this.serializeMutation(async () => {
      await this.store.deleteSnapshot(input);
      return true;
    }));
  }

  restoreSnapshot(input: M8RestoreSnapshotInput): Promise<M8BranchRecord> {
    return this.run(() => this.serializeMutation(() => this.store.restoreSnapshot(input)));
  }

  close(): void {
    this.store.close();
  }

  private adopt(adopted: AdoptedWorld): void {
    this.state = adopted.state;
    this.currentWorldId = adopted.worldId;
    this.currentBranchId = adopted.branchId;
    this.historyEvents = adopted.historyEvents;
    this.legendsCache = null;
  }

  private async saveNewWorldOrLoadExisting(
    state: M8WorldState,
    fullEvents: readonly M8ArchiveEvent[],
  ): Promise<AdoptedWorld> {
    const worldId = state.worldId;
    try {
      await this.store.save(state, fullEvents, this.registry, {
        worldId,
        branchId: M8_MAIN_BRANCH_ID,
        expectedPreviousRevision: null,
      });
      return { worldId, branchId: M8_MAIN_BRANCH_ID, state, historyEvents: fullEvents };
    } catch (error) {
      if (!(error instanceof M8SaveConflictError)) throw error;
      const loaded = await this.store.loadM8(worldId, M8_MAIN_BRANCH_ID, this.registry);
      if (loaded.status === 'loaded' || loaded.status === 'recovered') {
        return {
          worldId,
          branchId: M8_MAIN_BRANCH_ID,
          state: loaded.state,
          historyEvents: [...loaded.history.events],
        };
      }
      if (loaded.status === 'corrupt') {
        throw new M8ServiceError('CORRUPT', `Stored M8 world ${worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      throw error;
    }
  }

  private async executeNow(input: unknown): Promise<M8CommandResult> {
    const state = this.requireWorld();
    const worldId = this.requireWorldId();
    const branchId = this.requireBranchId();
    const archive = currentArchive(state, this.historyEvents);
    const outcome = executeM8Command(state, input, archive);
    if (outcome.result.status === 'rejected' || outcome.result.status === 'duplicate') return outcome.result;
    const events = outcome.result.events as M8ArchiveEvent[];
    const nextHistory = [...this.historyEvents, ...events];
    await this.store.save(outcome.state, nextHistory, this.registry, {
      worldId,
      branchId,
      expectedPreviousRevision: state.revision,
    });
    this.state = outcome.state;
    this.historyEvents = nextHistory;
    this.legendsCache = null;
    return outcome.result;
  }

  private async runAdvance(
    command: M8AdvanceCommand,
    onProgress?: M8ProgressListener,
  ): Promise<M8AdvanceResult> {
    try {
      return await this.advanceNow(command, onProgress);
    } finally {
      this.cancelRequests.delete(command.commandId);
    }
  }

  private async advanceNow(
    command: M8AdvanceCommand,
    onProgress?: M8ProgressListener,
  ): Promise<M8AdvanceResult> {
    const worldId = this.requireWorldId();
    const branchId = this.requireBranchId();
    const state = this.requireWorld();
    const months = command.payload.months;
    const outerFingerprint = m8CommandFingerprint(command);
    const identityTag = advanceIdentityTag(outerFingerprint);
    const previous = this.advanceLog.get(command.commandId);
    let resumeFrom = 0;

    if (previous !== undefined) {
      if (previous.fingerprint !== outerFingerprint) {
        return rejected(command.commandId, state.revision, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
      }
      if (previous.monthsCompleted >= months) return duplicate(command.commandId, state.revision);
      resumeFrom = previous.monthsCompleted;
    } else {
      const prefix = `${advanceNamespace(command.commandId)}#`;
      let maxOffset = -1;
      for (const entry of state.commandLog) {
        if (!entry.commandId.startsWith(prefix)) continue;
        const parts = entry.commandId.slice(prefix.length).split('#');
        if (parts.length !== 2) continue;
        const [offsetText, tag] = parts;
        if (offsetText === undefined || tag === undefined || !/^\d+$/u.test(offsetText)) continue;
        const offset = Number(offsetText);
        if (!Number.isSafeInteger(offset)) continue;
        if (tag !== identityTag) {
          return rejected(command.commandId, state.revision, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
        }
        const inner = innerAdvanceCommand(command, offset, 0, identityTag);
        if (entry.fingerprint !== m8CommandFingerprint(inner)) {
          return rejected(command.commandId, state.revision, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
        }
        if (offset > maxOffset) maxOffset = offset;
      }
      if (maxOffset >= 0) {
        resumeFrom = maxOffset + 1;
        if (resumeFrom >= months) return duplicate(command.commandId, state.revision);
      }
    }

    if (command.expectedRevision !== state.revision) {
      return rejected(
        command.commandId,
        state.revision,
        'STALE_REVISION',
        `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`,
      );
    }

    const allEvents: M8ArchiveEvent[] = [];
    let completed = resumeFrom;
    for (let offset = resumeFrom; offset < months; offset += 1) {
      if (this.cancelRequests.has(command.commandId)) {
        this.rememberAdvance(command.commandId, {
          fingerprint: outerFingerprint,
          monthsRequested: months,
          monthsCompleted: offset,
        });
        const cancelled: M8CancelledAdvanceResult = {
          status: 'cancelled',
          commandId: command.commandId,
          revision: this.requireWorld().revision,
          monthsCompleted: offset,
          monthsRequested: months,
        };
        return cancelled;
      }
      const current = this.requireWorld();
      const archive = currentArchive(current, this.historyEvents);
      const inner = innerAdvanceCommand(command, offset, current.revision, identityTag);
      const outcome = executeM8Command(current, inner, archive);
      if (outcome.result.status === 'rejected') {
        return rejected(command.commandId, current.revision, outcome.result.code, outcome.result.message);
      }
      if (outcome.result.status === 'duplicate') {
        throw new M8ServiceError('ENGINE_ERROR', `Advance sub-command ${inner.commandId} is already committed`);
      }
      const events = outcome.result.events as M8ArchiveEvent[];
      const nextHistory = [...this.historyEvents, ...events];
      await this.store.save(outcome.state, nextHistory, this.registry, {
        worldId,
        branchId,
        expectedPreviousRevision: current.revision,
      });
      this.state = outcome.state;
      this.historyEvents = nextHistory;
      this.legendsCache = null;
      allEvents.push(...events);
      completed = offset + 1;
      await onProgress?.({
        completedMonths: completed,
        totalMonths: months,
        revision: outcome.state.revision,
        monthIndex: outcome.state.clock.monthIndex,
      });
      if (outcome.result.status === 'interrupted') {
        this.rememberAdvance(command.commandId, {
          fingerprint: outerFingerprint,
          monthsRequested: months,
          monthsCompleted: completed,
        });
        return {
          status: 'interrupted',
          commandId: command.commandId,
          revision: outcome.state.revision,
          duplicate: false,
          events: allEvents,
          pauseReason: outcome.result.pauseReason,
          eventId: outcome.result.eventId,
        };
      }
      await yieldToHost();
    }

    this.rememberAdvance(command.commandId, {
      fingerprint: outerFingerprint,
      monthsRequested: months,
      monthsCompleted: completed,
    });
    return {
      status: 'applied',
      commandId: command.commandId,
      revision: this.requireWorld().revision,
      duplicate: false,
      events: allEvents,
    };
  }

  private rememberAdvance(commandId: string, entry: AdvanceLogEntry): void {
    this.advanceLog.set(commandId, entry);
    if (this.advanceLog.size <= MAX_COMMAND_LOG) return;
    const oldest = this.advanceLog.keys().next().value;
    if (oldest !== undefined) this.advanceLog.delete(oldest);
  }

  private serializeMutation<T>(mutation: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(mutation);
    this.mutationTail = result.then(() => undefined, () => undefined);
    return result;
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw mapServiceError(error);
    }
  }

  private requireWorld(): M8WorldState {
    if (this.state === null) {
      throw new M8ServiceError('NO_WORLD', 'Create or load an M8 world before using the engine');
    }
    return this.state;
  }

  private requireWorldId(): string {
    if (this.currentWorldId === null) {
      throw new M8ServiceError('NO_WORLD', 'Create or load an M8 world before using the engine');
    }
    return this.currentWorldId;
  }

  private requireBranchId(): string {
    if (this.currentBranchId === null) {
      throw new M8ServiceError('NO_WORLD', 'Create or load an M8 branch before using the engine');
    }
    return this.currentBranchId;
  }

  private legendsIndex(): LegendsIndex {
    const state = this.requireWorld();
    const key = `${this.requireWorldId()}#${this.requireBranchId()}#${state.revision}#${state.content.hash}`;
    if (this.legendsCache !== null && this.legendsCache.key === key) return this.legendsCache.index;
    const index = buildM8LegendsIndex(state, {
      events: this.historyEvents,
      archiveFloorSequence: state.archiveFloorSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      headSequence: state.eventSequence,
    });
    this.legendsCache = { key, index };
    return index;
  }

  private queryNow(query: M8EngineQuery): M8EngineQueryResult {
    const state = this.requireWorld();
    switch (query.kind) {
      case 'list_ruins':
        return { kind: 'list_ruins', value: listRuins(state) };
      case 'list_artifacts':
        return { kind: 'list_artifacts', value: listArtifacts(state) };
      case 'list_creatures':
        return { kind: 'list_creatures', value: listCreatures(state) };
      case 'list_pacts':
        return { kind: 'list_pacts', value: listPacts(state) };
      case 'list_realms':
        return { kind: 'list_realms', value: listRealms(state) };
      case 'list_breakthroughs':
        return { kind: 'list_breakthroughs', value: listBreakthroughs(state) };
      case 'legends_overview': {
        const index = this.legendsIndex();
        return {
          kind: 'legends_overview',
          value: {
            seed: state.seed,
            monthIndex: state.clock.monthIndex,
            ...legendsOverview(index),
          },
        };
      }
      case 'legends_list': {
        const { kind, page } = query.payload;
        if (!(LEGENDS_KINDS as readonly string[]).includes(kind)) {
          throw new LegendsError(LEGENDS_KIND_INVALID, `Unknown legends kind: ${String(kind)}`);
        }
        const legendsKind = kind as LegendsKind;
        const index = this.legendsIndex();
        const limits = legendsLimits();
        const kindIndex = index.kinds[legendsKind];
        if (kindIndex.entries.length === 0 && Number.isInteger(page) && page === 0) {
          return {
            kind: 'legends_list',
            value: {
              kind: legendsKind,
              page: 0,
              pageSize: limits.pageSize,
              totalEntries: 0,
              totalPages: 0,
              truncated: kindIndex.truncated,
              entries: [],
            },
          };
        }
        return { kind: 'legends_list', value: legendsList(index, legendsKind, page, limits) };
      }
      case 'legends_entry':
        return {
          kind: 'legends_entry',
          value: legendsEntry(this.legendsIndex(), query.payload.entryId, legendsLimits()),
        };
    }
    throw new M8ServiceError('INVALID_QUERY', 'Unsupported M8 query kind');
  }
}
