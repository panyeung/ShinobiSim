import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { MAX_ADVANCE_COMMAND_ID_LENGTH } from '../simulation/core/commands';
import { hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { MAX_COMMAND_LOG, MAX_MONTHS_PER_COMMAND, type CommandId } from '../simulation/core/types';
import {
  advanceM9Month,
  executeM9Command,
  m9ExecutionBudgetFloor,
  m9PreflightOdds,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
  type M9CommandResult,
} from '../simulation/core/m9Engine';
import { m9CommandSchema, type M9RejectionCode } from '../simulation/core/m9Commands';
import { m8CommandFingerprint as m9CommandFingerprint } from '../simulation/core/m8Commands';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../simulation/core/m9Content';
import { createM8World } from '../simulation/core/m8WorldCreation';
import {
  M9_SCENARIO_HISTORICAL_UNSUPPORTED,
  M9_SCENARIO_MODS_MISMATCH,
  M9_SCENARIO_NOT_FOUND,
  M9WorldCreationError,
  createM9ScenarioWorld,
  m9PrehistoryAdvanceCommandId,
  upgradeM8StateToM9,
  type M9StandardOrigin,
} from '../simulation/core/m9WorldCreation';
import {
  characterRulesQuery,
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
  rulesOverviewQuery,
  type M9LegendsHistoryInput,
} from '../simulation/core/m9Queries';
import { LegendsError } from '../simulation/history/types';
import {
  M9_EVENT_BUDGET_CLASSES,
  M9_EVENT_FORMAT_VERSION,
  M9_HISTORICAL_START_MONTHS,
  M9_INDEXEDDB_DATABASE_NAME,
  M9_MAX_PORTABLE_FILE_BYTES,
  type M9ArchiveEvent,
  type M9BudgetClass,
  type M9WorldState,
} from '../simulation/core/m9Types';
import type { M9BudgetEmission, M9BudgetSource } from '../simulation/core/m9Budget';
import type { ContentRegistry } from '../simulation/core/registry';
import {
  M9ArchiveError,
  createM9PortableArchive,
  encodeM9PortableArchive,
  m9PortableFileName,
} from '../persistence/m9Archive';
import {
  M9_MAIN_BRANCH_ID,
  M9_MAIN_BRANCH_LABEL,
  M9MigrationConflictError,
  M9SaveConflictError,
  M9StoreError,
  openM9SaveStore,
  type M9BranchListItem,
  type M9BranchRecord,
  type M9CreateBranchInput,
  type M9CreateSnapshotInput,
  type M9DeleteBranchInput,
  type M9DeleteSnapshotInput,
  type M9ListSnapshotsInput,
  type M9ModExport,
  type M9ModRecord,
  type M9RenameBranchInput,
  type M9RestoreSnapshotInput,
  type M9SaveOutcome,
  type M9SaveStore,
  type M9ScenarioListItem,
  type M9SnapshotSummary,
  type M9StoredMigrationOutcome,
  type M9WorldListItem,
} from '../persistence/m9Store';
import {
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  M9ModError,
  validateM9ModPackage,
  type M9ModContent,
  type M9ModResolvableDefinition,
} from '../modding/m9Package';
import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../modding/m9ModResolution';
import type { WireCaution, WireOdds } from './uiReadQueries';
import {
  M9_WORKER_ERROR_CODES,
  base64DecodedByteLength,
  base64ToBytes,
  bytesToBase64,
  errorMessage,
  m9EngineQuerySchema,
  m9WorkerOperationSchema,
  type M9AdvanceCommand,
  type M9AdvanceResult,
  type M9CancelledAdvanceResult,
  type M9CreateCancelledResult,
  type M9CreateWorldResult,
  type M9EngineQuery,
  type M9EngineQueryResult,
  type M9ExportResult,
  type M9ModListItem,
  type M9ProgressListener,
  type M9ValidateModResult,
  type M9WorkerErrorCode,
  type M9WorkerOperation,
  type M9WorkerValue,
} from './m9Protocol';

export class M9ServiceError extends Error {
  constructor(readonly code: M9WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M9ServiceError';
  }
}

export interface M9EngineServiceOptions {
  readonly store?: M9SaveStore;
  /** Wall-clock provider for the default store only; `src/workers/**` never reads Date. */
  readonly now?: () => number;
}

/** Scope echoed by `readPresentationSource()` (M10 design §4.1, M9-only sidecar). */
export interface M9PresentationScope {
  readonly engine: 'm9';
  readonly worldId: string;
  readonly branchId: string;
}

/** Authoritative read-only snapshot of the loaded world: complete history plus state copy. */
export interface M9PresentationSourceLoaded {
  readonly status: 'ok';
  readonly scope: M9PresentationScope;
  readonly revision: number;
  readonly state: M9WorldState;
  readonly history: readonly M9ArchiveEvent[];
}

export interface M9PresentationSourceNoWorld {
  readonly status: 'no-world';
}

/** Scope differed between call time and the drained capture point; no data is returned. */
export interface M9PresentationSourceStale {
  readonly status: 'stale';
  readonly requestedScope: M9PresentationScope | null;
  readonly currentScope: M9PresentationScope | null;
}

export type M9PresentationSourceResult =
  | M9PresentationSourceLoaded
  | M9PresentationSourceNoWorld
  | M9PresentationSourceStale;

/**
 * Acceptance verdict of `preflight()` (D61 wire). Carries only acceptance or
 * the rejection code plus the state-derived caution and same-source odds —
 * never state, events, a rolled outcome or the roll.
 */
export interface M9PreflightResult {
  readonly scope: M9PresentationScope;
  readonly revision: number;
  readonly status: 'allowed' | 'rejected';
  readonly code: M9RejectionCode | null;
  readonly caution: WireCaution | null;
  readonly odds: WireOdds;
}

function samePresentationScope(
  left: M9PresentationScope | null,
  right: M9PresentationScope | null,
): boolean {
  return left !== null
    && right !== null
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

interface AdvanceLogEntry {
  readonly fingerprint: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
}

interface AdoptedWorld {
  readonly worldId: string;
  readonly branchId: string;
  readonly state: M9WorldState;
  readonly historyEvents: readonly M9ArchiveEvent[];
}

type M9ContractFacts = NonNullable<M9ArchiveBudgetContext['contractFactsById']>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asWorkerCode(code: string, fallback: M9WorkerErrorCode): M9WorkerErrorCode {
  return (M9_WORKER_ERROR_CODES as readonly string[]).includes(code)
    ? code as M9WorkerErrorCode
    : fallback;
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`).join('; ');
}

function mapServiceError(error: unknown): M9ServiceError {
  if (error instanceof M9ServiceError) return error;
  if (error instanceof M9SaveConflictError) return new M9ServiceError('SAVE_CONFLICT', error.message);
  if (error instanceof M9MigrationConflictError) return new M9ServiceError('MIGRATION_CONFLICT', error.message);
  if (error instanceof M9StoreError) return new M9ServiceError(asWorkerCode(error.code, 'ARCHIVE_ERROR'), error.message);
  if (error instanceof M9ArchiveError) return new M9ServiceError(asWorkerCode(error.code, 'ARCHIVE_ERROR'), error.message);
  if (error instanceof M9ModError) return new M9ServiceError(asWorkerCode(error.code, 'ENGINE_ERROR'), error.message);
  if (error instanceof LegendsError) return new M9ServiceError(asWorkerCode(error.code, 'ENGINE_ERROR'), error.message);
  if (error instanceof M9WorldCreationError) {
    return new M9ServiceError(asWorkerCode(error.code, 'ENGINE_ERROR'), error.message);
  }
  return new M9ServiceError('ENGINE_ERROR', errorMessage(error));
}

function rejected(commandId: string, revision: number, code: M9RejectionCode, message: string): M9CommandResult {
  return { status: 'rejected', commandId, revision, code, message };
}

function duplicate(commandId: string, revision: number): M9CommandResult {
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
  command: M9AdvanceCommand,
  offset: number,
  expectedRevision: number,
  identityTag: string,
): M9AdvanceCommand {
  return {
    ...command,
    commandId: subCommandId(command.commandId, offset, identityTag) as CommandId,
    expectedRevision,
    payload: { months: 1, interruptionPolicy: command.payload.interruptionPolicy },
  } as M9AdvanceCommand;
}

function payloadString(event: M9ArchiveEvent, key: string): string | null {
  const payload = (event as { readonly payload?: unknown }).payload;
  if (!isRecord(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function contractIdOf(event: M9ArchiveEvent): string | null {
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

function settlementIdOf(event: M9ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  return payloadString(event, 'settlementId');
}

function archivedFacts(
  state: M9WorldState,
  events: readonly M9ArchiveEvent[],
  requests: readonly { readonly contractId: string }[],
): M9ContractFacts {
  const settlements = new Map<string, M9ArchiveEvent>();
  const receipts = new Map<string, M9ArchiveEvent>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      const contractId = payloadString(event, 'contractId');
      if (contractId === null) continue;
      if (settlements.has(contractId)) {
        throw new M9ServiceError('ARCHIVE_ERROR', `Duplicate terminal fact for ${contractId}`);
      }
      settlements.set(contractId, event);
    } else if (event.type === 'resources_transferred') {
      const contractId = payloadString(event, 'contractId');
      const deliveryId = payloadString(event, 'deliveryId');
      if (contractId === null || deliveryId === null) continue;
      const key = `${contractId}\u0000${deliveryId}`;
      if (receipts.has(key)) {
        throw new M9ServiceError('ARCHIVE_ERROR', `Duplicate delivery receipt for ${contractId}`);
      }
      receipts.set(key, event);
    }
  }
  return Object.fromEntries(requests.map(({ contractId }) => [contractId, {
    headRevision: state.revision,
    terminalSettlement: settlements.get(contractId) ?? null,
    deliveryReceipt: null,
  }])) as unknown as M9ContractFacts;
}

function isM9BudgetClass(value: unknown): value is M9BudgetClass {
  return typeof value === 'string' && (M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function eventBudgetFields(event: M9ArchiveEvent): {
  readonly budgetClass: M9BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as {
    readonly budgetClass?: unknown;
    readonly commandExecutionId?: unknown;
  };
  if (!isM9BudgetClass(candidate.budgetClass)
    || (typeof candidate.commandExecutionId !== 'string' && candidate.commandExecutionId !== null)) {
    return null;
  }
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function groupSourceFor(
  budgetClass: M9BudgetClass,
  groupEvents: readonly M9ArchiveEvent[],
): M9BudgetSource {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

function currentArchive(
  state: M9WorldState,
  events: readonly M9ArchiveEvent[],
): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  // Monthly events carry the `m9-month` id for normal advances and the
  // `m9-prehistory` id for historical-start prehistory; both are the single
  // `advance` source of their month (checkM9EventBudget requires exactly one
  // advance execution on every month > 0).
  const monthlyIds = new Set([
    deriveStableId('cmd', `m9-month|${state.worldId}|${monthIndex}`),
    m9PrehistoryAdvanceCommandId(state.worldId, monthIndex),
  ]);
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M9ArchiveEvent[]>();
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M9BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M9BudgetSource;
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
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION);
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
 * loop; isomorphic to `m9WorldCreation`'s private helper (the loop is copied
 * here so the worker can yield progress and cancel between months).
 */
function prehistoryArchiveFor(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById = Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as M9ContractFacts;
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

function snapshotSummary(record: M9SnapshotSummary): M9SnapshotSummary {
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

function toModListItem(record: M9ModRecord): M9ModListItem {
  return {
    modId: record.modId,
    version: record.version,
    mode: record.mode,
    manifest: record.manifest,
    packageHash: record.packageHash,
    packageByteLength: record.packageByteLength,
    contentHash: record.contentHash,
    enabled: record.enabled,
    installedAtEpochMs: record.installedAtEpochMs,
    fileName: record.fileName,
  };
}

function rawPackageDoc(record: M9ModRecord): { readonly packs: readonly unknown[] } | null {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(record.packageBytesBase64);
  } catch {
    return null;
  }
  if (bytes.byteLength !== record.packageByteLength) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!isRecord(doc) || doc.format !== M9_PACKAGE_FORMAT || doc.formatVersion !== M9_PACKAGE_FORMAT_VERSION) return null;
  const content = doc.content;
  if (!isRecord(content) || !Array.isArray(content.packs)) return null;
  return { packs: content.packs };
}

/** Collects raw definition identities used to validate cross-mod references. */
function rawResolvableDefinitions(records: readonly M9ModRecord[]): M9ModResolvableDefinition[] {
  const definitions: M9ModResolvableDefinition[] = [];
  for (const record of records) {
    const doc = rawPackageDoc(record);
    if (doc === null) continue;
    for (const rawPack of doc.packs) {
      if (!isRecord(rawPack) || !Array.isArray(rawPack.definitions)) continue;
      for (const rawDef of rawPack.definitions) {
        if (!isRecord(rawDef)) continue;
        if (typeof rawDef.id !== 'string' || typeof rawDef.kind !== 'string') continue;
        definitions.push({ id: rawDef.id, kind: rawDef.kind, data: rawDef.data });
      }
    }
  }
  return definitions;
}

/** Re-validates one stored package's bytes against the current resolvable context. */
function verifiedInstalledMod(
  record: M9ModRecord,
  resolvableDefinitions: readonly M9ModResolvableDefinition[],
): M9InstalledMod {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(record.packageBytesBase64);
  } catch {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${record.modId} package bytes are not valid base64`);
  }
  if (bytes.byteLength !== record.packageByteLength) {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${record.modId} package bytes are not valid base64`);
  }
  let validated;
  try {
    validated = validateM9ModPackage(bytes, { resolvableDefinitions });
  } catch (error) {
    throw new M9StoreError(
      'CORRUPT_RECORD',
      `Stored m9Mods record ${record.modId} package no longer validates: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (validated.packageHash !== record.packageHash
    || validated.manifest.id !== record.modId
    || validated.manifest.version !== record.version
    || validated.manifest.mode !== record.mode) {
    throw new M9StoreError('CORRUPT_RECORD', `Stored m9Mods record ${record.modId} package hash or identity changed`);
  }
  return {
    manifest: validated.manifest,
    content: validated.package.content as M9ModContent,
  };
}

function hasScenarioDefinition(installed: readonly M9InstalledMod[], scenarioId: string): boolean {
  for (const mod of installed) {
    for (const pack of mod.content.packs) {
      for (const definition of pack.definitions) {
        if (definition.id === scenarioId && definition.kind === 'm9_scenario') return true;
      }
    }
  }
  return false;
}

export class M9EngineService {
  private readonly store: M9SaveStore;
  private readonly now: () => number;
  private state: M9WorldState | null = null;
  private currentWorldId: string | null = null;
  private currentBranchId: string | null = null;
  private historyEvents: readonly M9ArchiveEvent[] = [];
  private mutationTail: Promise<void> = Promise.resolve();
  private readonly cancelRequests = new Set<string>();
  private readonly advanceLog = new Map<string, AdvanceLogEntry>();

  constructor(options: M9EngineServiceOptions = {}) {
    this.now = options.now ?? (() => 0);
    this.store = options.store ?? openM9SaveStore({
      indexedDB: globalThis.indexedDB,
      dbName: M9_INDEXEDDB_DATABASE_NAME,
      now: this.now,
    });
  }

  async handle(
    operation: M9WorkerOperation,
    onProgress?: M9ProgressListener,
  ): Promise<M9WorkerValue> {
    const parsed = m9WorkerOperationSchema.safeParse(operation);
    if (!parsed.success) {
      throw new M9ServiceError('INVALID_REQUEST', `M9 worker operation is invalid: ${formatIssues(parsed.error.issues)}`);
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
            request.scenarioId,
            request.modIds,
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
        case 'validateMod': return await this.validateMod(request.base64);
        case 'installMod': return await this.installMod(request.base64, request.fileName);
        case 'listMods': return await this.listMods();
        case 'removeMod': return await this.removeMod(request.modId);
        case 'setModEnabled': return await this.setModEnabled(request.modId, request.enabled);
        case 'exportMod': return await this.exportMod(request.modId);
        case 'listScenarios': return await this.listScenarios();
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
    onProgress?: M9ProgressListener,
    scenarioId?: string,
    modIds?: readonly string[],
  ): Promise<M9CreateWorldResult> {
    return this.run(() => this.serializeMutation(async () => {
      const months = historicalStartMonths ?? 0;
      if (!(M9_HISTORICAL_START_MONTHS as readonly number[]).includes(months)) {
        throw new M9ServiceError(
          'INVALID_HISTORICAL_START',
          `historicalStartMonths must be one of ${M9_HISTORICAL_START_MONTHS.join(', ')} (got ${String(months)})`,
        );
      }
      const baseRegistry = createM9ContentRegistry();
      const targetScenarioId = scenarioId ?? M9_STANDARD_SCENARIO_ID;
      if (targetScenarioId !== M9_STANDARD_SCENARIO_ID) {
        const installed = await this.installedMods(baseRegistry);
        if (!hasScenarioDefinition(installed, targetScenarioId)) {
          throw new M9ServiceError(M9_SCENARIO_NOT_FOUND, `No installed mod defines scenario ${targetScenarioId}`);
        }
        const resolved = resolveM9Scenario(installed, targetScenarioId, baseRegistry);
        if (modIds !== undefined
          && hashCanonical([...modIds].sort(compareStableIds)) !== hashCanonical([...resolved.modIds].sort(compareStableIds))) {
          throw new M9ServiceError(
            M9_SCENARIO_MODS_MISMATCH,
            `Scenario ${targetScenarioId} modIds must equal the pinned closure [${resolved.modIds.join(', ')}]`,
          );
        }
        if (months !== 0) {
          throw new M9ServiceError(
            M9_SCENARIO_HISTORICAL_UNSUPPORTED,
            `Custom scenario worlds do not support historical starts (got ${months})`,
          );
        }
        const built = buildM9ContentRegistry(baseRegistry, installed, resolved.closureIds);
        const state = createM9ScenarioWorld({ seed, scenario: resolved, closureRegistry: built.registry });
        const stored = await this.saveNewWorldOrLoadExisting(state, [...state.events]);
        this.adopt(stored);
        return structuredClone(stored.state);
      }
      if (modIds !== undefined && modIds.length > 0) {
        throw new M9ServiceError(
          M9_SCENARIO_MODS_MISMATCH,
          'The standard scenario has no mods; modIds must be empty or omitted',
        );
      }
      // Standard world: frozen M8 bootstrap + v9 upgrade, then an optional
      // prehistory loop (isomorphic to createM9World) that can report progress
      // and be cancelled between months.
      const m8 = createM8World({
        seed,
        ...(professionId === undefined ? {} : { professionId }),
      });
      const origin: M9StandardOrigin = months === 0
        ? 'new'
        : `historical:${months}` as `historical:${Exclude<(typeof M9_HISTORICAL_START_MONTHS)[number], 0>}`;
      let state = upgradeM8StateToM9(m8, { registry: baseRegistry, origin });
      let fullEvents: M9ArchiveEvent[] = [...state.events];
      try {
        for (let month = 1; month <= months; month += 1) {
          if (commandId !== undefined && this.cancelRequests.has(commandId)) {
            const cancelled: M9CreateCancelledResult = {
              status: 'cancelled',
              monthsCompleted: month - 1,
              totalMonths: months,
            };
            return cancelled;
          }
          const outcome = advanceM9Month({
            state,
            archive: prehistoryArchiveFor(state),
            interruptionPolicy: 'none',
            commandPrefix: 'm9-prehistory',
          });
          if (outcome.result.status === 'rejected') {
            throw new M9ServiceError(
              asWorkerCode(outcome.result.code, 'ENGINE_ERROR'),
              `M9 prehistory month ${month} failed: ${outcome.result.message}`,
            );
          }
          if (outcome.result.status !== 'applied') {
            throw new M9ServiceError('ENGINE_ERROR', `M9 prehistory month ${month} must not be interrupted`);
          }
          state = outcome.state;
          fullEvents = [...fullEvents, ...(outcome.result.events as M9ArchiveEvent[])];
          await onProgress?.({
            completedMonths: month,
            totalMonths: months,
            revision: state.revision,
            monthIndex: state.clock.monthIndex,
          });
          await yieldToHost();
        }
        const problems = validateM9WorldState(state);
        if (problems !== null) {
          throw new M9ServiceError('ENGINE_ERROR', `M9 world is invalid: ${formatIssues(problems)}`);
        }
        const stored = await this.saveNewWorldOrLoadExisting(state, fullEvents);
        this.adopt(stored);
        return structuredClone(stored.state);
      } finally {
        if (commandId !== undefined) this.cancelRequests.delete(commandId);
      }
    }));
  }

  load(worldId: string, branchId: string): Promise<M9WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const loaded = await this.store.loadM9(worldId, branchId);
      if (loaded.status === 'empty') {
        throw new M9ServiceError('NOT_FOUND', `No stored M9 world exists for ${worldId}#${branchId}`);
      }
      if (loaded.status === 'corrupt') {
        throw new M9ServiceError(
          'CORRUPT',
          `Stored M9 world ${worldId}#${branchId} is corrupt: ${loaded.problems.join('; ')}`,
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

  listStored(): Promise<M9WorldListItem[]> {
    return this.run(() => this.store.listStored());
  }

  migrateStored(sourceWorldId: string): Promise<M9WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let outcome: M9StoredMigrationOutcome;
      try {
        outcome = await this.store.migrateStored(sourceWorldId);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(`No stored M8 world exists for ${sourceWorldId}`)) {
          throw new M9ServiceError('NOT_FOUND', `No stored M8 world exists for ${sourceWorldId}`);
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

  save(): Promise<M9SaveOutcome> {
    return this.run(() => this.serializeMutation(async () => {
      const state = this.requireWorld();
      const worldId = this.requireWorldId();
      const branchId = this.requireBranchId();
      const loaded = await this.store.loadM9(worldId, branchId);
      if (loaded.status === 'corrupt') {
        throw new M9ServiceError('CORRUPT', `Stored M9 world ${worldId}#${branchId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      let expectedPreviousRevision: number | null;
      let events: readonly M9ArchiveEvent[];
      if (loaded.status === 'empty') {
        expectedPreviousRevision = null;
        events = this.historyEvents;
      } else {
        if (loaded.state.revision !== state.revision
          || hashCanonical(loaded.state) !== hashCanonical(state)) {
          throw new M9ServiceError('STALE_HEAD', 'Stored M9 head differs from the loaded world');
        }
        expectedPreviousRevision = loaded.state.revision;
        events = loaded.history.events;
      }
      return await this.store.save(state, events, {
        worldId,
        branchId,
        expectedPreviousRevision,
      });
    }));
  }

  exportPortable(worldId: string, branchId: string): Promise<M9ExportResult> {
    return this.run(async () => {
      const loaded = await this.store.loadM9(worldId, branchId);
      if (loaded.status === 'empty') {
        throw new M9ServiceError('NOT_FOUND', `No stored M9 world exists for ${worldId}#${branchId}`);
      }
      if (loaded.status === 'corrupt') {
        throw new M9ServiceError('CORRUPT', `Stored M9 world ${worldId}#${branchId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      const branches = await this.store.listBranches(worldId);
      const branch = branches.find((entry) => entry.branchId === branchId);
      const label = branch?.label ?? (branchId === M9_MAIN_BRANCH_ID ? M9_MAIN_BRANCH_LABEL : branchId);
      const archive = createM9PortableArchive({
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
      const bytes = await encodeM9PortableArchive(archive);
      const encoding = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? 'gzip' : 'none';
      return {
        fileName: m9PortableFileName(label, loaded.state.clock.monthIndex, loaded.state.revision),
        encoding,
        base64: bytesToBase64(bytes),
        sha256: `sha256:${bytesToHex(sha256(bytes))}`,
        byteLength: bytes.byteLength,
      };
    });
  }

  importPortable(base64: string): Promise<M9WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let decodedLength: number;
      try {
        decodedLength = base64DecodedByteLength(base64);
      } catch {
        throw new M9ServiceError('INVALID_REQUEST', 'importPortable base64 is malformed');
      }
      if (decodedLength > M9_MAX_PORTABLE_FILE_BYTES) {
        throw new M9ServiceError(
          'IMPORT_TOO_LARGE',
          `M9 portable file is ${decodedLength} bytes; the file limit is ${M9_MAX_PORTABLE_FILE_BYTES}`,
        );
      }
      let bytes: Uint8Array;
      try {
        bytes = base64ToBytes(base64);
      } catch {
        throw new M9ServiceError('INVALID_REQUEST', 'importPortable base64 is malformed');
      }
      const outcome = await this.store.importPortable(bytes);
      const loaded = await this.store.loadM9(outcome.worldId, outcome.branchId);
      if (loaded.status === 'empty') {
        throw new M9ServiceError('NOT_FOUND', `No stored M9 world exists for ${outcome.worldId}#${outcome.branchId}`);
      }
      if (loaded.status === 'corrupt') {
        throw new M9ServiceError(
          'CORRUPT',
          `Stored M9 world ${outcome.worldId}#${outcome.branchId} is corrupt: ${loaded.problems.join('; ')}`,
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

  execute(input: unknown, onProgress?: M9ProgressListener): Promise<M9AdvanceResult> {
    return this.run(() => {
      const parsed = m9CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M9AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  advance(input: unknown, onProgress?: M9ProgressListener): Promise<M9AdvanceResult> {
    return this.execute(input, onProgress);
  }

  cancel(commandId: string): boolean {
    this.cancelRequests.add(commandId);
    return true;
  }

  query(input: unknown): Promise<M9EngineQueryResult> {
    return this.run(async () => {
      const parsed = m9EngineQuerySchema.safeParse(input);
      if (!parsed.success) {
        throw new M9ServiceError('INVALID_QUERY', `M9 query failed schema validation: ${formatIssues(parsed.error.issues)}`);
      }
      return this.queryNow(parsed.data);
    });
  }

  /**
   * Read-only presentation source getter (M10 design §4.1; the only authorized
   * worker boundary exception). Awaits the mutations that were already queued
   * when this call was made, then captures scope + state + the complete archive
   * history in one synchronous fragment and returns structured read-only copies.
   * Scope changes during the wait yield explicit `stale`; no loaded world yields
   * explicit `no-world`. Reading never mutates state, history or storage.
   */
  async readPresentationSource(): Promise<M9PresentationSourceResult> {
    const queuedTail = this.mutationTail;
    const requestedScope = this.presentationScope();
    await queuedTail;
    const currentScope = this.presentationScope();
    if (currentScope === null) return { status: 'no-world' };
    if (!samePresentationScope(requestedScope, currentScope)) {
      return { status: 'stale', requestedScope, currentScope };
    }
    const state = this.state;
    const history = this.historyEvents;
    if (state === null) return { status: 'no-world' };
    // Synchronous capture: state and history are read and cloned together with no
    // interleaving await, so a state can never be paired with another history.
    return {
      status: 'ok',
      scope: currentScope,
      revision: state.revision,
      state: structuredClone(state),
      history: structuredClone(history),
    };
  }

  /**
   * Evaluates a command with the same pure engine call and archive context as
   * `executeNow`, discards the resulting state/events, and returns the D61
   * verdict: acceptance/rejection code plus the state-derived caution and
   * same-source odds. Zero writes, zero RNG consumption and zero storage side
   * effects (property-tested).
   *
   * D61-d: the engine's `ARTIFACT_HOLDER_CAP` rejection for `explore_ruin` is
   * roll-dependent (only when the loot roll hits while the holder is full), so
   * it maps to `allowed` + the fixed caution; the caution itself is derived
   * from state, never from that rejection. `transfer_artifact`'s deterministic
   * holder cap stays `rejected`.
   *
   * D61-e: for `explore_ruin` the deterministic budget floor (one synthetic
   * `public_command` emission through the same guard as `finishM9Command`)
   * outranks that roll-dependent mapping. Engine plan/schema rejections still
   * run first so deterministic state errors keep the engine's first code.
   */
  async preflight(input: unknown): Promise<M9PreflightResult> {
    return this.run(async () => {
      await this.mutationTail;
      const state = this.requireWorld();
      const worldId = this.requireWorldId();
      const branchId = this.requireBranchId();
      const archive = currentArchive(state, this.historyEvents);
      // `executeM9Command` may mutate nested state arrays in place before
      // returning its draft; preflight discards the outcome, so it runs
      // against a private clone to keep the loaded state strictly untouched.
      const outcome = executeM9Command(structuredClone(state), input, archive);
      const scope: M9PresentationScope = { engine: 'm9', worldId, branchId };
      const rejected = outcome.result.status === 'rejected' ? outcome.result : null;
      const commandKind = isRecord(input) ? input.kind : null;
      const rollDependentHolderCap = rejected !== null
        && rejected.code === 'ARTIFACT_HOLDER_CAP'
        && commandKind === 'explore_ruin';
      if (rejected !== null && !rollDependentHolderCap) {
        return {
          scope,
          revision: state.revision,
          status: 'rejected' as const,
          code: rejected.code,
          caution: null,
          odds: { kind: 'none' as const },
        };
      }
      const commandId = isRecord(input) && typeof input.commandId === 'string' && input.commandId.length > 0
        ? input.commandId
        : null;
      const budgetCode = commandKind === 'explore_ruin' && commandId !== null
        ? m9ExecutionBudgetFloor(state, commandId, archive)
        : null;
      if (budgetCode !== null) {
        return {
          scope,
          revision: state.revision,
          status: 'rejected' as const,
          code: budgetCode,
          caution: null,
          odds: { kind: 'none' as const },
        };
      }
      const derived = m9PreflightOdds(state, input);
      return {
        scope,
        revision: state.revision,
        status: 'allowed' as const,
        code: null,
        caution: derived.caution,
        odds: derived.odds,
      };
    });
  }

  createBranch(input: M9CreateBranchInput): Promise<M9BranchRecord> {
    return this.run(() => this.serializeMutation(() => this.store.createBranch(input)));
  }

  listBranches(worldId: string): Promise<M9BranchListItem[]> {
    return this.run(() => this.store.listBranches(worldId));
  }

  renameBranch(input: M9RenameBranchInput): Promise<M9BranchRecord> {
    return this.run(() => this.serializeMutation(() => this.store.renameBranch(input)));
  }

  deleteBranch(input: M9DeleteBranchInput): Promise<boolean> {
    return this.run(() => this.serializeMutation(async () => {
      await this.store.deleteBranch(input);
      return true;
    }));
  }

  createSnapshot(input: M9CreateSnapshotInput): Promise<M9SnapshotSummary> {
    return this.run(() => this.serializeMutation(async () => {
      const record = await this.store.createSnapshot(input);
      return snapshotSummary(record);
    }));
  }

  listSnapshots(input: M9ListSnapshotsInput): Promise<M9SnapshotSummary[]> {
    return this.run(() => this.store.listSnapshots(input));
  }

  deleteSnapshot(input: M9DeleteSnapshotInput): Promise<boolean> {
    return this.run(() => this.serializeMutation(async () => {
      await this.store.deleteSnapshot(input);
      return true;
    }));
  }

  restoreSnapshot(input: M9RestoreSnapshotInput): Promise<M9BranchRecord> {
    return this.run(() => this.serializeMutation(() => this.store.restoreSnapshot(input)));
  }

  validateMod(base64: string): Promise<M9ValidateModResult> {
    return this.run(async () => {
      const bytes = this.decodeModBase64(base64, 'validateMod');
      try {
        const baseRegistry = createM9ContentRegistry();
        const records = await this.store.listModRecords();
        const resolvableDefinitions: M9ModResolvableDefinition[] = [
          ...baseRegistry.definitions().map((definition) => ({
            id: definition.id, kind: definition.kind, data: definition.data,
          })),
          ...rawResolvableDefinitions(records),
        ];
        const validated = validateM9ModPackage(bytes, { resolvableDefinitions });
        const modId = validated.manifest.id;
        const enabledExisting = records
          .filter((record) => record.enabled && record.modId !== modId)
          .sort((left, right) => compareStableIds(left.modId, right.modId))
          .map((record) => verifiedInstalledMod(record, resolvableDefinitions));
        const installed: M9InstalledMod[] = [
          ...enabledExisting,
          { manifest: validated.manifest, content: validated.package.content as M9ModContent },
        ];
        const resolved = resolveM9ModSet(installed, [modId]);
        const built = buildM9ContentRegistry(baseRegistry, installed, resolved.closureIds);
        return {
          ok: true,
          manifest: validated.manifest,
          packageHash: validated.packageHash,
          contentHash: built.manifestHash,
          closure: [...resolved.closureIds],
          dependencyOrder: [...resolved.order],
          sanitizedCount: validated.sanitizedCount,
          warnings: validated.sanitizedCount === 0
            ? []
            : [`${validated.sanitizedCount} text value(s) were sanitized`],
        };
      } catch (error) {
        if (error instanceof M9ModError) {
          return { ok: false, code: error.code, message: error.message };
        }
        throw error;
      }
    });
  }

  installMod(base64: string, fileName?: string): Promise<M9ModRecord> {
    return this.run(() => this.serializeMutation(async () => {
      const bytes = this.decodeModBase64(base64, 'installMod');
      return await this.store.installModRecord(bytes, fileName);
    }));
  }

  listMods(): Promise<M9ModListItem[]> {
    return this.run(async () => (await this.store.listModRecords()).map(toModListItem));
  }

  removeMod(modId: string): Promise<boolean> {
    return this.run(() => this.serializeMutation(async () => {
      await this.store.deleteModRecord(modId);
      return true;
    }));
  }

  setModEnabled(modId: string, enabled: boolean): Promise<M9ModRecord> {
    return this.run(() => this.serializeMutation(() => this.store.setModEnabled(modId, enabled)));
  }

  exportMod(modId: string): Promise<M9ModExport> {
    return this.run(() => this.store.exportModRecord(modId));
  }

  listScenarios(): Promise<M9ScenarioListItem[]> {
    return this.run(() => this.store.listScenarios());
  }

  close(): void {
    this.store.close();
  }

  private decodeModBase64(text: string, operation: string): Uint8Array {
    try {
      return base64ToBytes(text);
    } catch {
      throw new M9ServiceError('INVALID_REQUEST', `${operation} base64 is malformed`);
    }
  }

  private async installedMods(baseRegistry: ContentRegistry): Promise<M9InstalledMod[]> {
    const records = await this.store.listModRecords();
    const enabled = records
      .filter((record) => record.enabled)
      .sort((left, right) => compareStableIds(left.modId, right.modId));
    const resolvableDefinitions: M9ModResolvableDefinition[] = [
      ...baseRegistry.definitions().map((definition) => ({
        id: definition.id, kind: definition.kind, data: definition.data,
      })),
      ...rawResolvableDefinitions(records),
    ];
    return enabled.map((record) => verifiedInstalledMod(record, resolvableDefinitions));
  }

  private adopt(adopted: AdoptedWorld): void {
    this.state = adopted.state;
    this.currentWorldId = adopted.worldId;
    this.currentBranchId = adopted.branchId;
    this.historyEvents = adopted.historyEvents;
  }

  private async saveNewWorldOrLoadExisting(
    state: M9WorldState,
    fullEvents: readonly M9ArchiveEvent[],
  ): Promise<AdoptedWorld> {
    const worldId = state.worldId;
    try {
      await this.store.save(state, fullEvents, {
        worldId,
        branchId: M9_MAIN_BRANCH_ID,
        expectedPreviousRevision: null,
      });
      return { worldId, branchId: M9_MAIN_BRANCH_ID, state, historyEvents: fullEvents };
    } catch (error) {
      if (!(error instanceof M9SaveConflictError)) throw error;
      const loaded = await this.store.loadM9(worldId, M9_MAIN_BRANCH_ID);
      if (loaded.status === 'loaded' || loaded.status === 'recovered') {
        return {
          worldId,
          branchId: M9_MAIN_BRANCH_ID,
          state: loaded.state,
          historyEvents: [...loaded.history.events],
        };
      }
      if (loaded.status === 'corrupt') {
        throw new M9ServiceError('CORRUPT', `Stored M9 world ${worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      throw error;
    }
  }

  private async executeNow(input: unknown): Promise<M9CommandResult> {
    const state = this.requireWorld();
    const worldId = this.requireWorldId();
    const branchId = this.requireBranchId();
    const archive = currentArchive(state, this.historyEvents);
    const outcome = executeM9Command(state, input, archive);
    if (outcome.result.status === 'rejected' || outcome.result.status === 'duplicate') return outcome.result;
    const events = outcome.result.events as M9ArchiveEvent[];
    const nextHistory = [...this.historyEvents, ...events];
    await this.store.save(outcome.state, nextHistory, {
      worldId,
      branchId,
      expectedPreviousRevision: state.revision,
    });
    this.state = outcome.state;
    this.historyEvents = nextHistory;
    return outcome.result;
  }

  private async runAdvance(
    command: M9AdvanceCommand,
    onProgress?: M9ProgressListener,
  ): Promise<M9AdvanceResult> {
    try {
      return await this.advanceNow(command, onProgress);
    } finally {
      this.cancelRequests.delete(command.commandId);
    }
  }

  private async advanceNow(
    command: M9AdvanceCommand,
    onProgress?: M9ProgressListener,
  ): Promise<M9AdvanceResult> {
    const worldId = this.requireWorldId();
    const branchId = this.requireBranchId();
    const state = this.requireWorld();
    const months = command.payload.months;
    const outerFingerprint = m9CommandFingerprint(command);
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
        if (entry.fingerprint !== m9CommandFingerprint(inner)) {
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

    const allEvents: M9ArchiveEvent[] = [];
    let completed = resumeFrom;
    for (let offset = resumeFrom; offset < months; offset += 1) {
      if (this.cancelRequests.has(command.commandId)) {
        this.rememberAdvance(command.commandId, {
          fingerprint: outerFingerprint,
          monthsRequested: months,
          monthsCompleted: offset,
        });
        const cancelled: M9CancelledAdvanceResult = {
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
      const outcome = executeM9Command(current, inner, archive);
      if (outcome.result.status === 'rejected') {
        return rejected(command.commandId, current.revision, outcome.result.code, outcome.result.message);
      }
      if (outcome.result.status === 'duplicate') {
        throw new M9ServiceError('ENGINE_ERROR', `Advance sub-command ${inner.commandId} is already committed`);
      }
      const events = outcome.result.events as M9ArchiveEvent[];
      const nextHistory = [...this.historyEvents, ...events];
      await this.store.save(outcome.state, nextHistory, {
        worldId,
        branchId,
        expectedPreviousRevision: current.revision,
      });
      this.state = outcome.state;
      this.historyEvents = nextHistory;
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

  private presentationScope(): M9PresentationScope | null {
    if (this.state === null || this.currentWorldId === null || this.currentBranchId === null) {
      return null;
    }
    return { engine: 'm9', worldId: this.currentWorldId, branchId: this.currentBranchId };
  }

  private requireWorld(): M9WorldState {
    if (this.state === null) {
      throw new M9ServiceError('NO_WORLD', 'Create or load an M9 world before using the engine');
    }
    return this.state;
  }

  private requireWorldId(): string {
    if (this.currentWorldId === null) {
      throw new M9ServiceError('NO_WORLD', 'Create or load an M9 world before using the engine');
    }
    return this.currentWorldId;
  }

  private requireBranchId(): string {
    if (this.currentBranchId === null) {
      throw new M9ServiceError('NO_WORLD', 'Create or load an M9 branch before using the engine');
    }
    return this.currentBranchId;
  }

  private legendsHistory(state: M9WorldState): M9LegendsHistoryInput {
    return {
      events: this.historyEvents,
      archiveFloorSequence: state.archiveFloorSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      headSequence: state.eventSequence,
    };
  }

  private queryNow(query: M9EngineQuery): M9EngineQueryResult {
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
      case 'legends_overview':
        return { kind: 'legends_overview', value: legendsOverviewQuery(state, this.legendsHistory(state)) };
      case 'legends_list':
        return {
          kind: 'legends_list',
          value: legendsListQuery(state, this.legendsHistory(state), {
            kind: query.payload.kind,
            page: query.payload.page,
          }),
        };
      case 'legends_entry':
        return {
          kind: 'legends_entry',
          value: legendsEntryQuery(state, this.legendsHistory(state), query.payload.entryId),
        };
      case 'rules_overview':
        return { kind: 'rules_overview', value: rulesOverviewQuery(state) };
      case 'character_rules':
        return { kind: 'character_rules', value: characterRulesQuery(state, query.payload.characterId) };
    }
  }
}
