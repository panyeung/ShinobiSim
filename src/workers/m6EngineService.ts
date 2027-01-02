import { MAX_ADVANCE_COMMAND_ID_LENGTH } from '../simulation/core/commands';
import { hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { MAX_COMMAND_LOG, MAX_MONTHS_PER_COMMAND, type CommandId } from '../simulation/core/types';
import {
  executeM6Command,
  type M6ArchiveBudgetContext,
  type M6CommandResult,
} from '../simulation/core/m6Engine';
import {
  m6CommandFingerprint,
  m6CommandSchema,
  type M6RejectionCode,
} from '../simulation/core/m6Commands';
import { createM6ContentRegistry } from '../simulation/core/m6Content';
import { M5_OFFICE_PROVINCE_BY_ID } from '../simulation/core/m5State';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../simulation/core/m6Queries';
import {
  M6_ENGINE_VERSION,
  M6_EVENT_BUDGET_CLASSES,
  M6_EVENT_FORMAT_VERSION,
  M6_SCHEMA_VERSION,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../simulation/core/m6Types';
import type { M6BudgetEmission, M6BudgetSource } from '../simulation/core/m6Budget';
import type { M6WorldUpgradedEvent } from '../persistence/m6Archive';
import { createM6World } from '../simulation/core/m6WorldCreation';
import type { ContentRegistry } from '../simulation/core/registry';
import type { M3ArchivedContractFacts } from '../persistence/m3Store';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  SAVE_FORMAT,
} from '../persistence/archive';
import {
  createM6PortableArchive,
  serializeM6PortableArchive,
} from '../persistence/m6Archive';
import {
  M6MigrationConflictError,
  M6SaveConflictError,
  M6_INDEXEDDB_DATABASE_NAME,
  openM6SaveStore,
  type M6SaveOutcome,
  type M6SaveStore,
  type M6StoredMigrationOutcome,
  type M6WorldListItem,
} from '../persistence/m6Store';
import {
  migrateM0ArchiveToM6,
  migrateM1ArchiveToM6,
  migrateM2SourceToM6,
  migrateM3PortableWorldToM6,
  migrateM4PortableWorldToM6,
  type M6MigrationResult,
} from '../persistence/m6Migration';
import { parseM2PortableSource } from '../persistence/m3Source';
import type { WireCaution, WireOdds } from './uiReadQueries';
import {
  M6_WORKER_ERROR_CODES,
  errorMessage,
  m6EngineQuerySchema,
  m6WorkerOperationSchema,
  type M6AdvanceCommand,
  type M6AdvanceResult,
  type M6EngineQuery,
  type M6EngineQueryResult,
  type M6ProgressListener,
  type M6WorkerErrorCode,
  type M6WorkerOperation,
  type M6WorkerValue,
} from './m6Protocol';

export class M6ServiceError extends Error {
  constructor(readonly code: M6WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M6ServiceError';
  }
}

/** M6 has no branches; the UI sidecar scope always uses this fixed branch id. */
export const M6_UI_BRANCH_ID = 'main';

/** Scope echoed by `readPresentationSource()` / `preflight()` (M11 §5.4). */
export interface M6PresentationScope {
  readonly engine: 'm6';
  readonly worldId: string;
  readonly branchId: string;
}

/** Authoritative read-only snapshot of the loaded M6 world: stored history plus state copy. */
export interface M6PresentationSourceLoaded {
  readonly status: 'ok';
  readonly scope: M6PresentationScope;
  readonly revision: number;
  readonly state: M6WorldState;
  readonly history: readonly M6ArchiveEvent[];
}

export interface M6PresentationSourceNoWorld {
  readonly status: 'no-world';
}

/** Scope differed between call time and the drained capture point; no data is returned. */
export interface M6PresentationSourceStale {
  readonly status: 'stale';
  readonly requestedScope: M6PresentationScope | null;
  readonly currentScope: M6PresentationScope | null;
}

export type M6PresentationSourceResult =
  | M6PresentationSourceLoaded
  | M6PresentationSourceNoWorld
  | M6PresentationSourceStale;

/**
 * Acceptance verdict of `preflight()` (D61 wire). Carries only acceptance or
 * the rejection code plus the state-derived caution/odds — never state,
 * events, a rolled outcome or the roll.
 */
export interface M6PreflightResult {
  readonly scope: M6PresentationScope;
  readonly revision: number;
  readonly status: 'allowed' | 'rejected';
  readonly code: M6RejectionCode | null;
  readonly caution: WireCaution | null;
  readonly odds: WireOdds;
}

/**
 * Same-source odds extraction from the preflight engine result (D61).
 * `attempt_escape` keeps only the preflight event `chanceBP` (drops `rollBP`
 * and the rolled success/failure); an allowed escape without that event is a
 * fail-closed error. `start_combat` is multi-step and never gets a win rate.
 */
function m6PreflightOdds(
  input: unknown,
  result: M6CommandResult,
): { readonly caution: WireCaution | null; readonly odds: WireOdds } {
  const parsed = m6CommandSchema.safeParse(input);
  if (!parsed.success) {
    throw new M6ServiceError('ENGINE_ERROR', 'M6 preflight odds require a valid M6 command');
  }
  const command = parsed.data;
  if (command.kind === 'start_combat') {
    return { caution: null, odds: { kind: 'multi-step' } };
  }
  if (command.kind !== 'attempt_escape') {
    return { caution: null, odds: { kind: 'none' } };
  }
  const events = result.status === 'applied' || result.status === 'interrupted' ? result.events : [];
  const event = events.find((entry) =>
    entry.type === 'captive_escape_succeeded' || entry.type === 'captive_escape_failed');
  const payload = event === undefined ? null : (event as { readonly payload?: unknown }).payload;
  const chanceBP = isRecord(payload) ? payload.chanceBP : undefined;
  if (typeof chanceBP !== 'number' || !Number.isInteger(chanceBP) || chanceBP < 0 || chanceBP > 10_000) {
    throw new M6ServiceError('ENGINE_ERROR', 'M6 escape preflight is missing the same-source escape chance');
  }
  return { caution: null, odds: { kind: 'chance', chanceBP } };
}

function samePresentationScope(
  left: M6PresentationScope | null,
  right: M6PresentationScope | null,
): boolean {
  return left !== null
    && right !== null
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

export interface M6EngineServiceOptions {
  readonly store?: M6SaveStore;
  readonly registry?: ContentRegistry;
  /**
   * Wall-clock provider for the default store only. `src/workers/**` is under
   * the v2 clock-owner rule, so no Date.now() fallback exists here; tests and
   * callers inject `now` (or a store built with its own clock).
   */
  readonly now?: () => number;
}

interface AdvanceLogEntry {
  readonly fingerprint: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isM6BudgetClass(value: unknown): value is M6BudgetClass {
  return typeof value === 'string' && (M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`).join('; ');
}

function mapServiceError(error: unknown): M6ServiceError {
  if (error instanceof M6ServiceError) return error;
  if (error instanceof M6SaveConflictError) return new M6ServiceError('SAVE_CONFLICT', error.message);
  if (error instanceof M6MigrationConflictError) return new M6ServiceError('MIGRATION_CONFLICT', error.message);
  if (error instanceof ArchiveError) {
    const code = (M6_WORKER_ERROR_CODES as readonly string[]).includes(error.code)
      ? error.code as M6WorkerErrorCode
      : 'ARCHIVE_ERROR';
    return new M6ServiceError(code, error.message);
  }
  return new M6ServiceError('ENGINE_ERROR', errorMessage(error));
}

function rejected(commandId: string, revision: number, code: M6RejectionCode, message: string): M6CommandResult {
  return { status: 'rejected', commandId, revision, code, message };
}

function duplicate(commandId: string, revision: number): M6CommandResult {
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
  command: M6AdvanceCommand,
  offset: number,
  expectedRevision: number,
  identityTag: string,
): M6AdvanceCommand {
  return {
    ...command,
    commandId: subCommandId(command.commandId, offset, identityTag) as CommandId,
    expectedRevision,
    payload: { months: 1, interruptionPolicy: command.payload.interruptionPolicy },
  } as M6AdvanceCommand;
}

function payloadString(event: M6ArchiveEvent, key: string): string | null {
  const payload = (event as { readonly payload?: unknown }).payload;
  if (!isRecord(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function contractIdOf(event: M6ArchiveEvent): string | null {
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

function settlementIdOf(event: M6ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  return payloadString(event, 'settlementId');
}

function archivedFacts(
  state: M6WorldState,
  events: readonly M6ArchiveEvent[],
  requests: readonly { readonly contractId: string; readonly deliveryId?: string }[],
): Readonly<Record<string, M3ArchivedContractFacts>> {
  const settlements = new Map<string, M6ArchiveEvent>();
  const receipts = new Map<string, M6ArchiveEvent>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      const contractId = payloadString(event, 'contractId');
      if (contractId === null) continue;
      if (settlements.has(contractId)) {
        throw new M6ServiceError('ARCHIVE_ERROR', `Duplicate terminal fact for ${contractId}`);
      }
      settlements.set(contractId, event);
    } else if (event.type === 'resources_transferred') {
      const contractId = payloadString(event, 'contractId');
      const deliveryId = payloadString(event, 'deliveryId');
      if (contractId === null || deliveryId === null) continue;
      const key = `${contractId}\u0000${deliveryId}`;
      if (receipts.has(key)) {
        throw new M6ServiceError('ARCHIVE_ERROR', `Duplicate delivery receipt for ${contractId}`);
      }
      receipts.set(key, event);
    }
  }
  return Object.fromEntries(requests.map(({ contractId, deliveryId }) => [contractId, {
    headRevision: state.revision,
    terminalSettlement: settlements.get(contractId) ?? null,
    deliveryReceipt: deliveryId === undefined ? null : receipts.get(`${contractId}\u0000${deliveryId}`) ?? null,
  } as unknown as M3ArchivedContractFacts]));
}

function eventBudgetFields(event: M6ArchiveEvent): {
  readonly budgetClass: M6BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as {
    readonly budgetClass?: unknown;
    readonly commandExecutionId?: unknown;
  };
  if (!isM6BudgetClass(candidate.budgetClass) || typeof candidate.commandExecutionId !== 'string'
    && candidate.commandExecutionId !== null) {
    return null;
  }
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function groupSourceFor(
  budgetClass: M6BudgetClass,
  groupEvents: readonly M6ArchiveEvent[],
): M6BudgetSource {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

function budgetContext(
  state: M6WorldState,
  events: readonly M6ArchiveEvent[],
  targetMonthStatus: 'current' | 'next',
): M6ArchiveBudgetContext {
  const monthIndex = targetMonthStatus === 'current' ? state.clock.monthIndex : state.clock.monthIndex + 1;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M6ArchiveEvent[]>();
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M6BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M6BudgetSource;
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
    const contractId = budgetClass === 'contract_monthly' ? contractIdOf(event) : null;
    const settlementId = budgetClass === 'economy_monthly' ? settlementIdOf(event) : null;
    emissions.push({ budgetClass, source, commandExecutionId, contractId, settlementId });
  }
  const marker = monthEvents.find((event) =>
    event.type === 'world_upgraded'
    && 'eventFormatVersion' in event
    && event.eventFormatVersion === M6_EVENT_FORMAT_VERSION) as M6WorldUpgradedEvent | undefined;
  const migrationSourceMonthEventCount = marker === undefined
    ? undefined
    : monthEvents.filter((event) => event.sequence < marker.sequence).length;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: archivedFacts(state, events, state.contracts.map(({ contractId }) => ({ contractId }))),
    budget: {
      monthIndex,
      targetMonthStatus,
      unclassifiedLegacyEvents,
      ...(migrationSourceMonthEventCount === undefined ? {} : { migrationSourceMonthEventCount }),
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: targetMonthStatus === 'current'
        ? state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length
        : 0,
      retainedLedgerSuffixCount: targetMonthStatus === 'current'
        ? state.economy.ledger.length
        : state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

export class M6EngineService {
  private readonly store: M6SaveStore;
  private readonly registry: ContentRegistry;
  private readonly now: () => number;
  private state: M6WorldState | null = null;
  private mutationTail: Promise<void> = Promise.resolve();
  private readonly cancelRequests = new Set<string>();
  private readonly advanceLog = new Map<string, AdvanceLogEntry>();

  constructor(options: M6EngineServiceOptions = {}) {
    this.registry = options.registry ?? createM6ContentRegistry();
    this.now = options.now ?? (() => 0);
    this.store = options.store ?? openM6SaveStore({
      indexedDB: globalThis.indexedDB,
      dbName: M6_INDEXEDDB_DATABASE_NAME,
      now: this.now,
    });
  }

  async handle(
    operation: M6WorkerOperation,
    onProgress?: M6ProgressListener,
  ): Promise<M6WorkerValue> {
    const parsed = m6WorkerOperationSchema.safeParse(operation);
    if (!parsed.success) {
      throw new M6ServiceError('INVALID_REQUEST', `M6 worker operation is invalid: ${formatIssues(parsed.error.issues)}`);
    }
    const request = parsed.data;
    try {
      switch (request.type) {
        case 'create': return await this.create(request.seed, request.professionId);
        case 'load': return await this.load(request.worldId);
        case 'listStored': return await this.listStored();
        case 'migrateStored': return await this.migrateStored(request.sourceWorldId);
        case 'save': return await this.save();
        case 'command': return await this.execute(request.command, onProgress);
        case 'advance': return await this.advance(request.command, onProgress);
        case 'cancel': return this.cancel(request.commandId);
        case 'query': return await this.query(request.query);
        case 'export': return await this.exportPortable(request.worldId);
        case 'importPortable': return await this.importPortable(request.text);
      }
    } catch (error) {
      throw mapServiceError(error);
    }
  }

  create(seed: string, professionId?: string | null): Promise<M6WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const state = createM6World({ seed, registry: this.registry, professionId });
      const stored = await this.saveNewWorldOrLoadExisting(state, state.events);
      this.state = stored;
      return structuredClone(stored);
    }));
  }

  load(worldId: string): Promise<M6WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const loaded = await this.store.loadM6(worldId, this.registry);
      if (loaded.status === 'empty') throw new M6ServiceError('NOT_FOUND', `No stored M6 world exists for ${worldId}`);
      if (loaded.status === 'corrupt') {
        throw new M6ServiceError('CORRUPT', `Stored M6 world ${worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      this.state = loaded.state;
      return structuredClone(loaded.state);
    }));
  }

  listStored(): Promise<M6WorldListItem[]> {
    return this.run(() => this.store.listWorlds(this.registry));
  }

  migrateStored(sourceWorldId: string): Promise<M6WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let outcome: M6StoredMigrationOutcome;
      try {
        outcome = await this.store.migrateStoredM5World(sourceWorldId, this.registry);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(`No stored M5 world exists for ${sourceWorldId}`)) {
          throw new M6ServiceError('NOT_FOUND', `No stored M5 world exists for ${sourceWorldId}`);
        }
        throw error;
      }
      this.state = structuredClone(outcome.state);
      return structuredClone(outcome.state);
    }));
  }

  save(): Promise<M6SaveOutcome> {
    return this.run(() => this.serializeMutation(async () => {
      const state = this.requireWorld();
      const loaded = await this.store.loadM6(state.worldId, this.registry);
      if (loaded.status === 'corrupt') {
        throw new M6ServiceError('CORRUPT', `Stored M6 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      let expectedPreviousRevision: number | null;
      let events: readonly M6ArchiveEvent[];
      if (loaded.status === 'empty') {
        expectedPreviousRevision = null;
        events = state.events;
      } else {
        if (loaded.state.revision !== state.revision
          || hashCanonical(loaded.state) !== hashCanonical(state)) {
          throw new M6ServiceError('STALE_HEAD', 'Stored M6 head differs from the loaded world');
        }
        expectedPreviousRevision = loaded.state.revision;
        events = loaded.history.events;
      }
      return await this.store.save(state, events, this.registry, { expectedPreviousRevision });
    }));
  }

  exportPortable(worldId: string): Promise<string> {
    return this.run(async () => {
      try {
        return await this.store.exportPortableArchive(worldId, this.registry);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('No stored M6 world exists')) {
          throw new M6ServiceError('NOT_FOUND', error.message);
        }
        if (error instanceof Error && error.message.startsWith('Cannot export a corrupt M6 world')) {
          throw new M6ServiceError('CORRUPT', error.message);
        }
        throw error;
      }
    });
  }

  importPortable(text: string): Promise<M6WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const state = await this.importPortableNow(text);
      this.state = state;
      return structuredClone(state);
    }));
  }

  execute(input: unknown, onProgress?: M6ProgressListener): Promise<M6AdvanceResult> {
    return this.run(() => {
      const parsed = m6CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M6AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  advance(input: unknown, onProgress?: M6ProgressListener): Promise<M6AdvanceResult> {
    return this.run(() => {
      const parsed = m6CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M6AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  cancel(commandId: string): boolean {
    this.cancelRequests.add(commandId);
    return true;
  }

  query(input: unknown): Promise<M6EngineQueryResult> {
    return this.run(async () => {
      const parsed = m6EngineQuerySchema.safeParse(input);
      if (!parsed.success) {
        throw new M6ServiceError('INVALID_QUERY', `M6 query failed schema validation: ${formatIssues(parsed.error.issues)}`);
      }
      return await this.queryNow(parsed.data);
    });
  }

  close(): void {
    this.store.close();
  }

  private async executeNow(input: unknown): Promise<M6CommandResult> {
    const state = this.requireWorld();
    const stored = await this.persistedFor(state);
    const archive = this.archiveContextFor(state, stored.events, input);
    const outcome = executeM6Command(state, input, archive);
    if (outcome.result.status === 'rejected' || outcome.result.status === 'duplicate') return outcome.result;
    await this.store.save(
      outcome.state,
      [...stored.events, ...outcome.result.events],
      this.registry,
      { expectedPreviousRevision: state.revision },
    );
    this.state = outcome.state;
    return outcome.result;
  }

  /**
   * Shared archive context for `executeNow` and `preflight`: the current-month
   * budget context plus the archived contract facts for the command's target
   * contract/delivery (same inputs, same output).
   */
  private archiveContextFor(
    state: M6WorldState,
    events: readonly M6ArchiveEvent[],
    input: unknown,
  ): M6ArchiveBudgetContext {
    let archive = budgetContext(state, events, 'current');
    const parsed = m6CommandSchema.safeParse(input);
    if (parsed.success && parsed.data.kind !== 'advance') {
      const payload = parsed.data.payload as { readonly contractId?: unknown; readonly deliveryId?: unknown };
      const contractId = typeof payload.contractId === 'string' ? payload.contractId : null;
      const deliveryId = parsed.data.kind === 'transfer_resources' && typeof payload.deliveryId === 'string'
        ? payload.deliveryId
        : undefined;
      if (contractId !== null) {
        archive = {
          ...archive,
          contractFactsById: archivedFacts(state, events,
            [{ contractId, ...(deliveryId === undefined ? {} : { deliveryId }) }]),
        };
      }
    }
    return archive;
  }

  /**
   * Read-only presentation source getter (M11 §5.4). Waits for the writes that
   * were queued when it was called, then captures scope + state + the complete
   * stored archive history (never the rolling `state.events` window) as one
   * consistent snapshot. Scope changes while waiting yield explicit `stale`;
   * no loaded world yields explicit `no-world`. Reading never mutates state,
   * history, RNG or storage.
   */
  readPresentationSource(): Promise<M6PresentationSourceResult> {
    const requestedScope = this.presentationScope();
    return this.run(() => this.serializeRead(async () => {
      const currentScope = this.presentationScope();
      if (currentScope === null) return { status: 'no-world' };
      if (!samePresentationScope(requestedScope, currentScope)) {
        return { status: 'stale', requestedScope, currentScope };
      }
      const state = this.requireWorld();
      const stored = await this.persistedFor(state);
      // The read job occupies the mutation queue, so state and stored history
      // observed here form one consistent revision.
      return {
        status: 'ok',
        scope: currentScope,
        revision: state.revision,
        state: structuredClone(state),
        history: structuredClone(stored.events),
      };
    }));
  }

  /**
   * Evaluates a command with the same pure engine call and archive context as
   * `executeNow`, discards the resulting state/events, and returns the D61
   * verdict: acceptance/rejection code plus the state-derived caution and
   * same-source odds. Zero writes, zero RNG consumption and zero storage side
   * effects (property-tested).
   */
  preflight(input: unknown): Promise<M6PreflightResult> {
    return this.run(() => this.serializeRead(async () => {
      const state = this.requireWorld();
      const stored = await this.persistedFor(state);
      const archive = this.archiveContextFor(state, stored.events, input);
      // `executeM6Command` may mutate nested state arrays in place before
      // returning its new draft; preflight discards the outcome, so it runs
      // against a private clone to keep the loaded state strictly untouched.
      const outcome = executeM6Command(structuredClone(state), input, archive);
      const scope: M6PresentationScope = {
        engine: 'm6',
        worldId: state.worldId,
        branchId: M6_UI_BRANCH_ID,
      };
      if (outcome.result.status === 'rejected') {
        return {
          scope,
          revision: state.revision,
          status: 'rejected' as const,
          code: outcome.result.code,
          caution: null,
          odds: { kind: 'none' as const },
        };
      }
      const derived = m6PreflightOdds(input, outcome.result);
      return {
        scope,
        revision: state.revision,
        status: 'allowed' as const,
        code: null,
        caution: derived.caution,
        odds: derived.odds,
      };
    }));
  }

  private async runAdvance(
    command: M6AdvanceCommand,
    onProgress?: M6ProgressListener,
  ): Promise<M6AdvanceResult> {
    try {
      return await this.advanceNow(command, onProgress);
    } finally {
      this.cancelRequests.delete(command.commandId);
    }
  }

  private async advanceNow(
    command: M6AdvanceCommand,
    onProgress?: M6ProgressListener,
  ): Promise<M6AdvanceResult> {
    const state = this.requireWorld();
    const months = command.payload.months;
    const outerFingerprint = m6CommandFingerprint(command);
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
        if (offsetText === undefined || tag === undefined || !/^\d+$/.test(offsetText)) continue;
        const offset = Number(offsetText);
        if (!Number.isSafeInteger(offset)) continue;
        if (tag !== identityTag) {
          return rejected(command.commandId, state.revision, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
        }
        const inner = innerAdvanceCommand(command, offset, 0, identityTag);
        if (entry.fingerprint !== m6CommandFingerprint(inner)) {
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

    const allEvents: M6ArchiveEvent[] = [];
    let completed = resumeFrom;
    let historyEvents: readonly M6ArchiveEvent[] = (await this.persistedFor(state)).events;
    for (let offset = resumeFrom; offset < months; offset += 1) {
      if (this.cancelRequests.has(command.commandId)) {
        this.rememberAdvance(command.commandId, {
          fingerprint: outerFingerprint,
          monthsRequested: months,
          monthsCompleted: offset,
        });
        return {
          status: 'cancelled',
          commandId: command.commandId,
          revision: this.requireWorld().revision,
          monthsCompleted: offset,
          monthsRequested: months,
        };
      }
      const current = this.requireWorld();
      const archive = budgetContext(current, historyEvents, 'current');
      const inner = innerAdvanceCommand(command, offset, current.revision, identityTag);
      const outcome = executeM6Command(current, inner, archive);
      if (outcome.result.status === 'rejected') {
        return rejected(command.commandId, current.revision, outcome.result.code, outcome.result.message);
      }
      if (outcome.result.status === 'duplicate') {
        throw new M6ServiceError('ENGINE_ERROR', `Advance sub-command ${inner.commandId} is already committed`);
      }
      const nextHistory = [...historyEvents, ...outcome.result.events];
      await this.store.save(
        outcome.state,
        nextHistory,
        this.registry,
        { expectedPreviousRevision: current.revision },
      );
      this.state = outcome.state;
      historyEvents = nextHistory as readonly M6ArchiveEvent[];
      allEvents.push(...(structuredClone(outcome.result.events) as unknown as M6ArchiveEvent[]));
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

  private async importPortableNow(text: string): Promise<M6WorldState> {
    if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
      throw new M6ServiceError('IMPORT_TOO_LARGE', `Save is larger than the ${MAX_ARCHIVE_BYTES} byte import limit`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new M6ServiceError('IMPORT_INVALID_JSON', 'Save is not valid JSON');
    }
    if (!isRecord(raw) || raw.format !== SAVE_FORMAT) {
      throw new M6ServiceError('IMPORT_INVALID_FORMAT', 'Save archive must be a recognized portable envelope');
    }
    const stateCandidate = isRecord(raw.state) ? raw.state : null;
    const engineVersion = typeof raw.engineVersion === 'string'
      ? raw.engineVersion
      : typeof stateCandidate?.engineVersion === 'string'
        ? stateCandidate.engineVersion
        : null;
    const schemaVersion = typeof stateCandidate?.schemaVersion === 'number' ? stateCandidate.schemaVersion : null;

    if (engineVersion === M6_ENGINE_VERSION || schemaVersion === M6_SCHEMA_VERSION) {
      return await this.store.installPortableArchive(text, this.registry);
    }
    if (engineVersion === '0.7.0' || schemaVersion === 7) {
      const outcome = await this.store.migratePortableM5World(text, this.registry);
      return structuredClone(outcome.state);
    }
    if (engineVersion === '0.6.0' || schemaVersion === 6) {
      try {
        return await this.installMigratedArchive(migrateM4PortableWorldToM6(text, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.5.0' || schemaVersion === 5) {
      try {
        return await this.installMigratedArchive(migrateM3PortableWorldToM6(text, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.4.0' || schemaVersion === 4) {
      try {
        return await this.installMigratedArchive(migrateM2SourceToM6(parseM2PortableSource(text), { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.2.0' || schemaVersion === 2) {
      try {
        return await this.installMigratedArchive(migrateM1ArchiveToM6(raw, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.1.0' || schemaVersion === 1) {
      try {
        return await this.installMigratedArchive(migrateM0ArchiveToM6(raw, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    throw new M6ServiceError('IMPORT_INCOMPATIBLE', `Save requires an unsupported engine version ${String(engineVersion)}`);
  }

  private async installMigratedArchive(migration: M6MigrationResult): Promise<M6WorldState> {
    const archive = createM6PortableArchive(
      migration.state,
      0,
      migration.history.events,
      { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID },
    );
    const text = serializeM6PortableArchive(archive);
    return await this.store.installPortableArchive(text, this.registry);
  }

  private async saveNewWorldOrLoadExisting(
    state: M6WorldState,
    events: readonly M6ArchiveEvent[],
  ): Promise<M6WorldState> {
    try {
      await this.store.save(state, events, this.registry, { expectedPreviousRevision: null });
      return state;
    } catch (error) {
      if (!(error instanceof M6SaveConflictError)) throw error;
      const loaded = await this.store.loadM6(state.worldId, this.registry);
      if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.state;
      if (loaded.status === 'corrupt') {
        throw new M6ServiceError('CORRUPT', `Stored M6 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      throw error;
    }
  }

  private async persistedFor(state: M6WorldState): Promise<{
    readonly state: M6WorldState;
    readonly events: readonly M6ArchiveEvent[];
  }> {
    const loaded = await this.store.loadM6(state.worldId, this.registry);
    if (loaded.status === 'empty') throw new M6ServiceError('NOT_FOUND', `No stored M6 world exists for ${state.worldId}`);
    if (loaded.status === 'corrupt') {
      throw new M6ServiceError('CORRUPT', `Stored M6 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
    }
    if (loaded.state.revision !== state.revision
      || hashCanonical(loaded.state) !== hashCanonical(state)) {
      throw new M6ServiceError('STALE_HEAD', 'Stored M6 head changed before the operation');
    }
    return { state: loaded.state, events: loaded.history.events };
  }

  private requireWorld(): M6WorldState {
    if (this.state === null) {
      throw new M6ServiceError('NO_WORLD', 'Create or load an M6 world before using the engine');
    }
    return this.state;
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

  /** Queues a read-only job behind already-queued writes without interleaving. */
  private serializeRead<T>(read: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(read);
    this.mutationTail = result.then(() => undefined, () => undefined);
    return result;
  }

  private presentationScope(): M6PresentationScope | null {
    if (this.state === null) return null;
    return { engine: 'm6', worldId: this.state.worldId, branchId: M6_UI_BRANCH_ID };
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw mapServiceError(error);
    }
  }

  private async queryNow(query: M6EngineQuery): Promise<M6EngineQueryResult> {
    const state = this.requireWorld();
    switch (query.kind) {
      case 'list_nations':
        return { kind: 'list_nations', value: listNations(state) };
      case 'list_settlements_civics':
        return { kind: 'list_settlements_civics', value: listSettlementsCivics(state) };
      case 'list_institutions':
        return { kind: 'list_institutions', value: listInstitutions(state) };
      case 'list_knowledge':
        return { kind: 'list_knowledge', value: listKnowledge(state) };
      case 'list_research':
        return { kind: 'list_research', value: listResearch(state) };
      case 'list_wars':
        return { kind: 'list_wars', value: listWars(state) };
    }
  }
}

function legacyImportError(error: unknown): unknown {
  if (error instanceof ArchiveError || error instanceof M6ServiceError
    || error instanceof M6MigrationConflictError || error instanceof M6SaveConflictError) return error;
  return new M6ServiceError('IMPORT_INVALID_STATE', errorMessage(error));
}
