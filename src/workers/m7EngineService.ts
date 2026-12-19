import { MAX_ADVANCE_COMMAND_ID_LENGTH } from '../simulation/core/commands';
import { hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { MAX_COMMAND_LOG, MAX_MONTHS_PER_COMMAND, type CommandId } from '../simulation/core/types';
import {
  executeM7Command,
  type M7ArchiveBudgetContext,
  type M7CommandResult,
} from '../simulation/core/m7Engine';
import {
  m7CommandFingerprint,
  m7CommandSchema,
  type M7RejectionCode,
} from '../simulation/core/m7Commands';
import { createM7ContentRegistry, m7Content } from '../simulation/core/m7Content';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../simulation/core/m7Queries';
import {
  M7_ENGINE_VERSION,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_FORMAT_VERSION,
  M7_SCHEMA_VERSION,
  type M7ArchiveEvent,
  type M7BudgetClass,
  type M7WorldState,
} from '../simulation/core/m7Types';
import type { M7BudgetEmission, M7BudgetSource } from '../simulation/core/m7Budget';
import { createM7World } from '../simulation/core/m7WorldCreation';
import type { ContentRegistry } from '../simulation/core/registry';
import { M4_ENGINE_VERSION, M4_SCHEMA_VERSION } from '../simulation/core/m4Types';
import { M5_ENGINE_VERSION, M5_SCHEMA_VERSION } from '../simulation/core/m5Types';
import { M6_ENGINE_VERSION, M6_SCHEMA_VERSION } from '../simulation/core/m6Types';
import {
  ENGINE_VERSION as M2_ENGINE_VERSION,
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  SCHEMA_VERSION as M2_SCHEMA_VERSION,
} from '../simulation/core/types';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  SAVE_FORMAT,
} from '../persistence/archive';
import {
  createM7PortableArchive,
  serializeM7PortableArchive,
} from '../persistence/m7Archive';
import {
  migrateM0ArchiveToM7,
  migrateM1ArchiveToM7,
  migrateM2SourceToM7,
  migrateM3PortableWorldToM7,
  migrateM4PortableWorldToM7,
  migrateM5PortableWorldToM7,
  type M7MigrationResult,
} from '../persistence/m7Migration';
import {
  M7_INDEXEDDB_DATABASE_NAME,
  M7MigrationConflictError,
  M7SaveConflictError,
  openM7SaveStore,
  type M7SaveOutcome,
  type M7SaveStore,
  type M7StoredMigrationOutcome,
  type M7WorldListItem,
} from '../persistence/m7Store';
import { parseM2PortableSource } from '../persistence/m3Source';
import {
  M7_WORKER_ERROR_CODES,
  errorMessage,
  m7EngineQuerySchema,
  m7WorkerOperationSchema,
  type M7AdvanceCommand,
  type M7AdvanceResult,
  type M7EngineQuery,
  type M7EngineQueryResult,
  type M7ProgressListener,
  type M7WorkerErrorCode,
  type M7WorkerOperation,
  type M7WorkerValue,
} from './m7Protocol';

export class M7ServiceError extends Error {
  constructor(readonly code: M7WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M7ServiceError';
  }
}

export interface M7EngineServiceOptions {
  readonly store?: M7SaveStore;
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

type M7ContractFacts = NonNullable<M7ArchiveBudgetContext['contractFactsById']>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isM7BudgetClass(value: unknown): value is M7BudgetClass {
  return typeof value === 'string' && (M7_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`).join('; ');
}

function mapServiceError(error: unknown): M7ServiceError {
  if (error instanceof M7ServiceError) return error;
  if (error instanceof M7SaveConflictError) return new M7ServiceError('SAVE_CONFLICT', error.message);
  if (error instanceof M7MigrationConflictError) return new M7ServiceError('MIGRATION_CONFLICT', error.message);
  if (error instanceof ArchiveError) {
    const code = (M7_WORKER_ERROR_CODES as readonly string[]).includes(error.code)
      ? error.code as M7WorkerErrorCode
      : 'ARCHIVE_ERROR';
    return new M7ServiceError(code, error.message);
  }
  return new M7ServiceError('ENGINE_ERROR', errorMessage(error));
}

function rejected(commandId: string, revision: number, code: M7RejectionCode, message: string): M7CommandResult {
  return { status: 'rejected', commandId, revision, code, message };
}

function duplicate(commandId: string, revision: number): M7CommandResult {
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
  command: M7AdvanceCommand,
  offset: number,
  expectedRevision: number,
  identityTag: string,
): M7AdvanceCommand {
  return {
    ...command,
    commandId: subCommandId(command.commandId, offset, identityTag) as CommandId,
    expectedRevision,
    payload: { months: 1, interruptionPolicy: command.payload.interruptionPolicy },
  } as M7AdvanceCommand;
}

function payloadString(event: M7ArchiveEvent, key: string): string | null {
  const payload = (event as { readonly payload?: unknown }).payload;
  if (!isRecord(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function contractIdOf(event: M7ArchiveEvent): string | null {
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

function settlementIdOf(event: M7ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  return payloadString(event, 'settlementId');
}

function archivedFacts(
  state: M7WorldState,
  events: readonly M7ArchiveEvent[],
  requests: readonly { readonly contractId: string; readonly deliveryId?: string }[],
): M7ContractFacts {
  const settlements = new Map<string, M7ArchiveEvent>();
  const receipts = new Map<string, M7ArchiveEvent>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      const contractId = payloadString(event, 'contractId');
      if (contractId === null) continue;
      if (settlements.has(contractId)) {
        throw new M7ServiceError('ARCHIVE_ERROR', `Duplicate terminal fact for ${contractId}`);
      }
      settlements.set(contractId, event);
    } else if (event.type === 'resources_transferred') {
      const contractId = payloadString(event, 'contractId');
      const deliveryId = payloadString(event, 'deliveryId');
      if (contractId === null || deliveryId === null) continue;
      const key = `${contractId}\u0000${deliveryId}`;
      if (receipts.has(key)) {
        throw new M7ServiceError('ARCHIVE_ERROR', `Duplicate delivery receipt for ${contractId}`);
      }
      receipts.set(key, event);
    }
  }
  return Object.fromEntries(requests.map(({ contractId, deliveryId }) => [contractId, {
    headRevision: state.revision,
    terminalSettlement: settlements.get(contractId) ?? null,
    deliveryReceipt: deliveryId === undefined ? null : receipts.get(`${contractId}\u0000${deliveryId}`) ?? null,
  }])) as unknown as M7ContractFacts;
}

function eventBudgetFields(event: M7ArchiveEvent): {
  readonly budgetClass: M7BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as {
    readonly budgetClass?: unknown;
    readonly commandExecutionId?: unknown;
  };
  if (!isM7BudgetClass(candidate.budgetClass)
    || (typeof candidate.commandExecutionId !== 'string' && candidate.commandExecutionId !== null)) {
    return null;
  }
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function groupSourceFor(
  budgetClass: M7BudgetClass,
  groupEvents: readonly M7ArchiveEvent[],
): M7BudgetSource {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

function currentArchive(
  state: M7WorldState,
  events: readonly M7ArchiveEvent[],
): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M7ArchiveEvent[]>();
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M7BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M7BudgetSource;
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
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION);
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

export class M7EngineService {
  private readonly store: M7SaveStore;
  private readonly registry: ContentRegistry;
  private readonly now: () => number;
  private state: M7WorldState | null = null;
  private mutationTail: Promise<void> = Promise.resolve();
  private readonly cancelRequests = new Set<string>();
  private readonly advanceLog = new Map<string, AdvanceLogEntry>();

  constructor(options: M7EngineServiceOptions = {}) {
    this.registry = options.registry ?? createM7ContentRegistry();
    this.now = options.now ?? (() => 0);
    this.store = options.store ?? openM7SaveStore({
      indexedDB: globalThis.indexedDB,
      dbName: M7_INDEXEDDB_DATABASE_NAME,
      now: this.now,
    });
  }

  async handle(
    operation: M7WorkerOperation,
    onProgress?: M7ProgressListener,
  ): Promise<M7WorkerValue> {
    const parsed = m7WorkerOperationSchema.safeParse(operation);
    if (!parsed.success) {
      throw new M7ServiceError('INVALID_REQUEST', `M7 worker operation is invalid: ${formatIssues(parsed.error.issues)}`);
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

  create(seed: string, professionId?: string | null): Promise<M7WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const state = createM7World({ seed, registry: this.registry, professionId });
      const stored = await this.saveNewWorldOrLoadExisting(state, state.events);
      this.state = stored;
      return structuredClone(stored);
    }));
  }

  load(worldId: string): Promise<M7WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const loaded = await this.store.loadM7(worldId, this.registry);
      if (loaded.status === 'empty') throw new M7ServiceError('NOT_FOUND', `No stored M7 world exists for ${worldId}`);
      if (loaded.status === 'corrupt') {
        throw new M7ServiceError('CORRUPT', `Stored M7 world ${worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      this.state = loaded.state;
      return structuredClone(loaded.state);
    }));
  }

  listStored(): Promise<M7WorldListItem[]> {
    return this.run(() => this.store.listWorlds(this.registry));
  }

  migrateStored(sourceWorldId: string): Promise<M7WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let outcome: M7StoredMigrationOutcome;
      try {
        outcome = await this.store.migrateStoredM6World(sourceWorldId, this.registry);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(`No stored M6 world exists for ${sourceWorldId}`)) {
          throw new M7ServiceError('NOT_FOUND', `No stored M6 world exists for ${sourceWorldId}`);
        }
        throw error;
      }
      this.state = structuredClone(outcome.state);
      return structuredClone(outcome.state);
    }));
  }

  save(): Promise<M7SaveOutcome> {
    return this.run(() => this.serializeMutation(async () => {
      const state = this.requireWorld();
      const loaded = await this.store.loadM7(state.worldId, this.registry);
      if (loaded.status === 'corrupt') {
        throw new M7ServiceError('CORRUPT', `Stored M7 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      let expectedPreviousRevision: number | null;
      let events: readonly M7ArchiveEvent[];
      if (loaded.status === 'empty') {
        expectedPreviousRevision = null;
        events = state.events;
      } else {
        if (loaded.state.revision !== state.revision
          || hashCanonical(loaded.state) !== hashCanonical(state)) {
          throw new M7ServiceError('STALE_HEAD', 'Stored M7 head differs from the loaded world');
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
        if (error instanceof Error && error.message.startsWith('No stored M7 world exists')) {
          throw new M7ServiceError('NOT_FOUND', error.message);
        }
        if (error instanceof Error && error.message.startsWith('Cannot export a corrupt M7 world')) {
          throw new M7ServiceError('CORRUPT', error.message);
        }
        throw error;
      }
    });
  }

  importPortable(text: string): Promise<M7WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const state = await this.importPortableNow(text);
      this.state = state;
      return structuredClone(state);
    }));
  }

  execute(input: unknown, onProgress?: M7ProgressListener): Promise<M7AdvanceResult> {
    return this.run(() => {
      const parsed = m7CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M7AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  advance(input: unknown, onProgress?: M7ProgressListener): Promise<M7AdvanceResult> {
    return this.run(() => {
      const parsed = m7CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M7AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  cancel(commandId: string): boolean {
    this.cancelRequests.add(commandId);
    return true;
  }

  query(input: unknown): Promise<M7EngineQueryResult> {
    return this.run(async () => {
      const parsed = m7EngineQuerySchema.safeParse(input);
      if (!parsed.success) {
        throw new M7ServiceError('INVALID_QUERY', `M7 query failed schema validation: ${formatIssues(parsed.error.issues)}`);
      }
      return await this.queryNow(parsed.data);
    });
  }

  close(): void {
    this.store.close();
  }

  private async executeNow(input: unknown): Promise<M7CommandResult> {
    const state = this.requireWorld();
    const stored = await this.persistedFor(state);
    const archive = currentArchive(state, stored.events);
    const outcome = executeM7Command(state, input, archive);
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

  private async runAdvance(
    command: M7AdvanceCommand,
    onProgress?: M7ProgressListener,
  ): Promise<M7AdvanceResult> {
    try {
      return await this.advanceNow(command, onProgress);
    } finally {
      this.cancelRequests.delete(command.commandId);
    }
  }

  private async advanceNow(
    command: M7AdvanceCommand,
    onProgress?: M7ProgressListener,
  ): Promise<M7AdvanceResult> {
    const state = this.requireWorld();
    const months = command.payload.months;
    const outerFingerprint = m7CommandFingerprint(command);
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
        if (entry.fingerprint !== m7CommandFingerprint(inner)) {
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

    const allEvents: M7ArchiveEvent[] = [];
    let completed = resumeFrom;
    let historyEvents: readonly M7ArchiveEvent[] = (await this.persistedFor(state)).events;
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
      const archive = currentArchive(current, historyEvents);
      const inner = innerAdvanceCommand(command, offset, current.revision, identityTag);
      const outcome = executeM7Command(current, inner, archive);
      if (outcome.result.status === 'rejected') {
        return rejected(command.commandId, current.revision, outcome.result.code, outcome.result.message);
      }
      if (outcome.result.status === 'duplicate') {
        throw new M7ServiceError('ENGINE_ERROR', `Advance sub-command ${inner.commandId} is already committed`);
      }
      const nextHistory = [...historyEvents, ...outcome.result.events];
      await this.store.save(
        outcome.state,
        nextHistory,
        this.registry,
        { expectedPreviousRevision: current.revision },
      );
      this.state = outcome.state;
      historyEvents = nextHistory;
      allEvents.push(...(structuredClone(outcome.result.events) as M7ArchiveEvent[]));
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

  private async importPortableNow(text: string): Promise<M7WorldState> {
    if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
      throw new M7ServiceError('IMPORT_TOO_LARGE', `Save is larger than the ${MAX_ARCHIVE_BYTES} byte import limit`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new M7ServiceError('IMPORT_INVALID_JSON', 'Save is not valid JSON');
    }
    if (!isRecord(raw) || raw.format !== SAVE_FORMAT) {
      throw new M7ServiceError('IMPORT_INVALID_FORMAT', 'Save archive must be a recognized portable envelope');
    }
    const stateCandidate = isRecord(raw.state) ? raw.state : null;
    const engineVersion = typeof raw.engineVersion === 'string'
      ? raw.engineVersion
      : typeof stateCandidate?.engineVersion === 'string'
        ? stateCandidate.engineVersion
        : null;
    const schemaVersion = typeof stateCandidate?.schemaVersion === 'number' ? stateCandidate.schemaVersion : null;

    if (engineVersion === M7_ENGINE_VERSION || schemaVersion === M7_SCHEMA_VERSION) {
      return await this.store.installPortableArchive(text, this.registry);
    }
    if (engineVersion === M6_ENGINE_VERSION || schemaVersion === M6_SCHEMA_VERSION) {
      const outcome = await this.store.migratePortableM6World(text, this.registry);
      return structuredClone(outcome.state);
    }
    if (engineVersion === M5_ENGINE_VERSION || schemaVersion === M5_SCHEMA_VERSION) {
      try {
        return await this.installMigratedArchive(migrateM5PortableWorldToM7(text, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === M4_ENGINE_VERSION || schemaVersion === M4_SCHEMA_VERSION) {
      try {
        return await this.installMigratedArchive(migrateM4PortableWorldToM7(text, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === M3_ENGINE_VERSION || schemaVersion === M3_SCHEMA_VERSION) {
      try {
        return await this.installMigratedArchive(migrateM3PortableWorldToM7(text, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === M2_ENGINE_VERSION || schemaVersion === M2_SCHEMA_VERSION) {
      try {
        return await this.installMigratedArchive(migrateM2SourceToM7(parseM2PortableSource(text), { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.2.0' || schemaVersion === 2) {
      try {
        return await this.installMigratedArchive(migrateM1ArchiveToM7(raw, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.1.0' || schemaVersion === 1) {
      try {
        return await this.installMigratedArchive(migrateM0ArchiveToM7(raw, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    throw new M7ServiceError('IMPORT_INCOMPATIBLE', `Save requires an unsupported engine version ${String(engineVersion)}`);
  }

  private async installMigratedArchive(migration: M7MigrationResult): Promise<M7WorldState> {
    const archive = createM7PortableArchive(
      migration.state,
      0,
      migration.history.events,
      { content: m7Content(this.registry) },
    );
    const text = serializeM7PortableArchive(archive);
    return await this.store.installPortableArchive(text, this.registry);
  }

  private async saveNewWorldOrLoadExisting(
    state: M7WorldState,
    events: readonly M7ArchiveEvent[],
  ): Promise<M7WorldState> {
    try {
      await this.store.save(state, events, this.registry, { expectedPreviousRevision: null });
      return state;
    } catch (error) {
      if (!(error instanceof M7SaveConflictError)) throw error;
      const loaded = await this.store.loadM7(state.worldId, this.registry);
      if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.state;
      if (loaded.status === 'corrupt') {
        throw new M7ServiceError('CORRUPT', `Stored M7 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      throw error;
    }
  }

  private async persistedFor(state: M7WorldState): Promise<{
    readonly state: M7WorldState;
    readonly events: readonly M7ArchiveEvent[];
  }> {
    const loaded = await this.store.loadM7(state.worldId, this.registry);
    if (loaded.status === 'empty') throw new M7ServiceError('NOT_FOUND', `No stored M7 world exists for ${state.worldId}`);
    if (loaded.status === 'corrupt') {
      throw new M7ServiceError('CORRUPT', `Stored M7 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
    }
    if (loaded.state.revision !== state.revision
      || hashCanonical(loaded.state) !== hashCanonical(state)) {
      throw new M7ServiceError('STALE_HEAD', 'Stored M7 head changed before the operation');
    }
    return { state: loaded.state, events: loaded.history.events };
  }

  private requireWorld(): M7WorldState {
    if (this.state === null) {
      throw new M7ServiceError('NO_WORLD', 'Create or load an M7 world before using the engine');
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

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw mapServiceError(error);
    }
  }

  private async queryNow(query: M7EngineQuery): Promise<M7EngineQueryResult> {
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
    }
  }
}

function legacyImportError(error: unknown): unknown {
  if (error instanceof ArchiveError || error instanceof M7ServiceError
    || error instanceof M7MigrationConflictError || error instanceof M7SaveConflictError) return error;
  return new M7ServiceError('IMPORT_INVALID_STATE', errorMessage(error));
}
