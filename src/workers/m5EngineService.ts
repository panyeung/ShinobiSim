import { MAX_ADVANCE_COMMAND_ID_LENGTH } from '../simulation/core/commands';
import { monthIndexToCalendar } from '../simulation/core/clock';
import { hashCanonical } from '../simulation/core/hash';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { MAX_COMMAND_LOG, MAX_MONTHS_PER_COMMAND, type CommandId } from '../simulation/core/types';
import {
  executeM5Command,
  type M5ArchiveBudgetContext,
} from '../simulation/core/m5Engine';
import {
  m5CommandFingerprint,
  m5CommandResultSchema,
  m5CommandSchema,
  type M5CommandResult,
  type M5RejectionCode,
} from '../simulation/core/m5Commands';
import {
  createM5ContentRegistry,
  m5Content,
  type M5Content,
} from '../simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID } from '../simulation/core/m5State';
import {
  M5_EVENT_BUDGET_CLASSES,
  M5_ENGINE_VERSION,
  M5_EVENT_FORMAT_VERSION,
  M5_SCHEMA_VERSION,
  type M5ArchiveEvent,
  type M5BudgetClass,
  type M5Character,
  type M5WorldState,
  type M5WorldUpgradedEvent,
} from '../simulation/core/m5Types';
import type {
  M5BudgetEmission,
  M5BudgetSource,
} from '../simulation/core/m5Budget';
import { createM5World } from '../simulation/core/m5WorldCreation';
import type { ContentRegistry } from '../simulation/core/registry';
import { rankPoliticsSuccessionHeirs } from '../simulation/politics/succession';
import type { M3ArchivedContractFacts } from '../persistence/m3Store';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  SAVE_FORMAT,
} from '../persistence/archive';
import {
  createM5PortableArchive,
  serializeM5PortableArchive,
} from '../persistence/m5Archive';
import {
  M5MigrationConflictError,
  M5SaveConflictError,
  openM5SaveStore,
  type M5SaveOutcome,
  type M5SaveStore,
  type M5StoredMigrationOutcome,
  type M5WorldListItem,
} from '../persistence/m5Store';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  type M5MigrationResult,
} from '../persistence/m5Migration';
import { parseM2PortableSource } from '../persistence/m3Source';
import {
  M5_WORKER_ERROR_CODES,
  errorMessage,
  m5EngineQuerySchema,
  m5WorkerOperationSchema,
  type M5ActivityProjection,
  type M5AdvanceCommand,
  type M5AdvanceResult,
  type M5ArchiveHistoryPage,
  type M5CharacterBiography,
  type M5CharacterInspector,
  type M5CharacterRoster,
  type M5CharacterRosterEntry,
  type M5ClanMemberView,
  type M5ClanView,
  type M5EngineQuery,
  type M5EngineQueryResult,
  type M5HealthProjection,
  type M5ProgressListener,
  type M5RelationshipProjection,
  type M5WorkerErrorCode,
  type M5WorkerOperation,
  type M5WorkerValue,
  type M5WorldSummary,
} from './m5Protocol';

export class M5ServiceError extends Error {
  constructor(readonly code: M5WorkerErrorCode, message: string) {
    super(message);
    this.name = 'M5ServiceError';
  }
}

export interface M5EngineServiceOptions {
  readonly store?: M5SaveStore;
  readonly registry?: ContentRegistry;
}

interface ContentIndex {
  readonly content: M5Content;
  readonly templateKeys: ReadonlyMap<string, string>;
  readonly professionKeys: ReadonlyMap<string, string>;
  readonly bloodlineKeys: ReadonlyMap<string, string>;
  readonly clanKeys: ReadonlyMap<string, string>;
}

interface AdvanceLogEntry {
  readonly fingerprint: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isM5BudgetClass(value: unknown): value is M5BudgetClass {
  return typeof value === 'string' && (M5_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`).join('; ');
}

function mapServiceError(error: unknown): M5ServiceError {
  if (error instanceof M5ServiceError) return error;
  if (error instanceof M5SaveConflictError) return new M5ServiceError('SAVE_CONFLICT', error.message);
  if (error instanceof M5MigrationConflictError) return new M5ServiceError('MIGRATION_CONFLICT', error.message);
  if (error instanceof ArchiveError) {
    const code = (M5_WORKER_ERROR_CODES as readonly string[]).includes(error.code)
      ? error.code as M5WorkerErrorCode
      : 'ARCHIVE_ERROR';
    return new M5ServiceError(code, error.message);
  }
  return new M5ServiceError('ENGINE_ERROR', errorMessage(error));
}

function rejected(commandId: string, revision: number, code: M5RejectionCode, message: string): M5CommandResult {
  return { status: 'rejected', commandId, revision, code, message } as unknown as M5CommandResult;
}

function duplicate(commandId: string, revision: number): M5CommandResult {
  return { status: 'duplicate', commandId, revision, duplicate: true } as unknown as M5CommandResult;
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
  command: M5AdvanceCommand,
  offset: number,
  expectedRevision: number,
  identityTag: string,
): M5AdvanceCommand {
  return {
    ...command,
    commandId: subCommandId(command.commandId, offset, identityTag) as CommandId,
    expectedRevision,
    payload: { months: 1, interruptionPolicy: command.payload.interruptionPolicy },
  };
}

function payloadString(event: M5ArchiveEvent, key: string): string | null {
  const payload = (event as { readonly payload?: unknown }).payload;
  if (!isRecord(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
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

function archivedFacts(
  state: M5WorldState,
  events: readonly M5ArchiveEvent[],
  requests: readonly { readonly contractId: string; readonly deliveryId?: string }[],
): Readonly<Record<string, M3ArchivedContractFacts>> {
  const settlements = new Map<string, M5ArchiveEvent>();
  const receipts = new Map<string, M5ArchiveEvent>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      const contractId = payloadString(event, 'contractId');
      if (contractId === null) continue;
      if (settlements.has(contractId)) {
        throw new M5ServiceError('ARCHIVE_ERROR', `Duplicate terminal fact for ${contractId}`);
      }
      settlements.set(contractId, event);
    } else if (event.type === 'resources_transferred') {
      const contractId = payloadString(event, 'contractId');
      const deliveryId = payloadString(event, 'deliveryId');
      if (contractId === null || deliveryId === null) continue;
      const key = `${contractId}\u0000${deliveryId}`;
      if (receipts.has(key)) {
        throw new M5ServiceError('ARCHIVE_ERROR', `Duplicate delivery receipt for ${contractId}`);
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

function eventBudgetFields(event: M5ArchiveEvent): {
  readonly budgetClass: M5BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as {
    readonly budgetClass?: unknown;
    readonly commandExecutionId?: unknown;
  };
  if (!isM5BudgetClass(candidate.budgetClass) || typeof candidate.commandExecutionId !== 'string'
    && candidate.commandExecutionId !== null) {
    return null;
  }
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function groupSourceFor(
  budgetClass: M5BudgetClass,
  groupEvents: readonly M5ArchiveEvent[],
): M5BudgetSource {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

function budgetContext(
  state: M5WorldState,
  events: readonly M5ArchiveEvent[],
  targetMonthStatus: 'current' | 'next',
): M5ArchiveBudgetContext {
  const monthIndex = targetMonthStatus === 'current' ? state.clock.monthIndex : state.clock.monthIndex + 1;
  const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M5ArchiveEvent[]>();
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M5BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of monthEvents) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M5BudgetSource;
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
    && event.eventFormatVersion === M5_EVENT_FORMAT_VERSION) as M5WorldUpgradedEvent | undefined;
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

function participantMatches(event: M5ArchiveEvent, participantId: string): boolean {
  if (!('participants' in event) || !Array.isArray(event.participants)) return false;
  return event.participants.some((participant) => {
    if (typeof participant === 'string') return participant === participantId;
    if (isRecord(participant)) return participant.id === participantId;
    return false;
  });
}

function mentionsString(value: unknown, target: string): boolean {
  if (typeof value === 'string') return value === target;
  if (Array.isArray(value)) return value.some((item) => mentionsString(item, target));
  if (isRecord(value)) return Object.values(value).some((item) => mentionsString(item, target));
  return false;
}

function eventMentionsCharacter(event: M5ArchiveEvent, characterId: string): boolean {
  if (participantMatches(event, characterId)) return true;
  return mentionsString((event as { readonly payload?: unknown }).payload, characterId);
}

function healthProjection(characterId: string, state: M5WorldState): M5HealthProjection {
  const health = state.healthByCharacterId[characterId];
  if (!health) throw new M5ServiceError('ENGINE_ERROR', `Missing health entry for ${characterId}`);
  return {
    vitality: health.vitality,
    energy: health.energy,
    injuries: health.injuries.map((injury) => ({
      area: injury.area,
      level: injury.level as 1 | 2 | 3,
      remainingRecoveryMonths: injury.remainingRecoveryMonths,
    })),
    captivity: health.captivity === null
      ? null
      : {
        captorCharacterId: String(health.captivity.captorCharacterId),
        capturedMonthIndex: health.captivity.capturedMonthIndex,
      },
    lastEscapeAttemptMonthIndex: health.lastEscapeAttemptMonthIndex,
    lastCaptivityExitMonthIndex: health.lastCaptivityExitMonthIndex,
  };
}

function activityProjection(activity: unknown): M5ActivityProjection {
  const raw = activity as {
    readonly activityId: string;
    readonly actorId: string;
    readonly goalId: string;
    readonly kind: 'train' | 'travel' | 'teach';
    readonly targetId: string;
    readonly startMonthIndex: number;
    readonly durationMonths: number;
    readonly remainingMonths: number;
    readonly progress: number;
    readonly interruptionPolicy: 'none' | 'contract_terminal';
    readonly edgeIds?: readonly string[];
    readonly contractId?: string;
    readonly teacherId?: string;
    readonly learnerId?: string;
  };
  return {
    activityId: raw.activityId,
    actorId: raw.actorId,
    goalId: raw.goalId,
    kind: raw.kind,
    targetId: raw.targetId,
    startMonthIndex: raw.startMonthIndex,
    durationMonths: raw.durationMonths,
    remainingMonths: raw.remainingMonths,
    progress: raw.progress,
    interruptionPolicy: raw.interruptionPolicy,
    edgeIds: raw.edgeIds === undefined ? [] : [...raw.edgeIds],
    contractId: raw.contractId ?? null,
    teacherId: raw.teacherId ?? null,
    learnerId: raw.learnerId ?? null,
  };
}

export class M5EngineService {
  private readonly store: M5SaveStore;
  private readonly registry: ContentRegistry;
  private state: M5WorldState | null = null;
  private mutationTail: Promise<void> = Promise.resolve();
  private readonly cancelRequests = new Set<string>();
  private readonly advanceLog = new Map<string, AdvanceLogEntry>();
  private contentIndexCache: ContentIndex | null = null;

  constructor(options: M5EngineServiceOptions = {}) {
    this.store = options.store ?? openM5SaveStore();
    this.registry = options.registry ?? createM5ContentRegistry();
  }

  async handle(
    operation: M5WorkerOperation,
    onProgress?: M5ProgressListener,
  ): Promise<M5WorkerValue> {
    const parsed = m5WorkerOperationSchema.safeParse(operation);
    if (!parsed.success) {
      throw new M5ServiceError('INVALID_REQUEST', `M5 worker operation is invalid: ${formatIssues(parsed.error.issues)}`);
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

  create(seed: string, professionId?: string | null): Promise<M5WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const state = createM5World({ seed, registry: this.registry, professionId });
      const stored = await this.saveNewWorldOrLoadExisting(state, state.events);
      this.state = stored;
      return structuredClone(stored);
    }));
  }

  load(worldId: string): Promise<M5WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const loaded = await this.store.loadM5(worldId, this.registry);
      if (loaded.status === 'empty') throw new M5ServiceError('NOT_FOUND', `No stored M5 world exists for ${worldId}`);
      if (loaded.status === 'corrupt') {
        throw new M5ServiceError('CORRUPT', `Stored M5 world ${worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      this.state = loaded.state;
      return structuredClone(loaded.state);
    }));
  }

  listStored(): Promise<M5WorldListItem[]> {
    return this.run(() => this.store.listWorlds(this.registry));
  }

  migrateStored(sourceWorldId: string): Promise<M5WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      let outcome: M5StoredMigrationOutcome;
      try {
        outcome = await this.store.migrateStoredM4World(sourceWorldId, this.registry);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(`No stored M4 world exists for ${sourceWorldId}`)) {
          try {
            outcome = await this.store.migrateStoredM3World(sourceWorldId, this.registry);
          } catch (m3Error) {
            if (m3Error instanceof Error && m3Error.message.includes('No stored M3 world exists')) {
              throw new M5ServiceError('NOT_FOUND', `No stored M4 or M3 world exists for ${sourceWorldId}`);
            }
            throw mapServiceError(m3Error);
          }
        } else {
          throw mapServiceError(error);
        }
      }
      this.state = structuredClone(outcome.state);
      return structuredClone(outcome.state);
    }));
  }

  save(): Promise<M5SaveOutcome> {
    return this.run(() => this.serializeMutation(async () => {
      const state = this.requireWorld();
      const loaded = await this.store.loadM5(state.worldId, this.registry);
      if (loaded.status === 'corrupt') {
        throw new M5ServiceError('CORRUPT', `Stored M5 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      let expectedPreviousRevision: number | null;
      let events: readonly M5ArchiveEvent[];
      if (loaded.status === 'empty') {
        expectedPreviousRevision = null;
        events = state.events;
      } else {
        if (loaded.state.revision !== state.revision
          || hashCanonical(loaded.state) !== hashCanonical(state)) {
          throw new M5ServiceError('STALE_HEAD', 'Stored M5 head differs from the loaded world');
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
        if (error instanceof Error && error.message.startsWith('No stored M5 world exists')) {
          throw new M5ServiceError('NOT_FOUND', error.message);
        }
        if (error instanceof Error && error.message.startsWith('Cannot export a corrupt M5 world')) {
          throw new M5ServiceError('CORRUPT', error.message);
        }
        throw error;
      }
    });
  }

  importPortable(text: string): Promise<M5WorldState> {
    return this.run(() => this.serializeMutation(async () => {
      const state = await this.importPortableNow(text);
      this.state = state;
      return structuredClone(state);
    }));
  }

  execute(input: unknown, onProgress?: M5ProgressListener): Promise<M5AdvanceResult> {
    return this.run(() => {
      const parsed = m5CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M5AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  advance(input: unknown, onProgress?: M5ProgressListener): Promise<M5AdvanceResult> {
    return this.run(() => {
      const parsed = m5CommandSchema.safeParse(input);
      if (parsed.success && parsed.data.kind === 'advance') {
        const command = parsed.data as M5AdvanceCommand;
        return this.serializeMutation(() => this.runAdvance(command, onProgress));
      }
      return this.serializeMutation(() => this.executeNow(input));
    });
  }

  cancel(commandId: string): boolean {
    this.cancelRequests.add(commandId);
    return true;
  }

  query(input: unknown): Promise<M5EngineQueryResult> {
    return this.run(async () => {
      const parsed = m5EngineQuerySchema.safeParse(input);
      if (!parsed.success) {
        throw new M5ServiceError('INVALID_QUERY', `M5 query failed schema validation: ${formatIssues(parsed.error.issues)}`);
      }
      return await this.queryNow(parsed.data);
    });
  }

  close(): void {
    this.store.close();
  }

  private async executeNow(input: unknown): Promise<M5CommandResult> {
    const state = this.requireWorld();
    const stored = await this.persistedFor(state);
    let archive = budgetContext(state, stored.events, 'current');
    const parsed = m5CommandSchema.safeParse(input);
    if (parsed.success && parsed.data.kind !== 'advance') {
      const payload = parsed.data.payload as { readonly contractId?: unknown; readonly deliveryId?: unknown };
      const contractId = typeof payload.contractId === 'string' ? payload.contractId : null;
      const deliveryId = parsed.data.kind === 'transfer_resources' && typeof payload.deliveryId === 'string'
        ? payload.deliveryId
        : undefined;
      if (contractId !== null) {
        archive = {
          ...archive,
          contractFactsById: archivedFacts(state, stored.events,
            [{ contractId, ...(deliveryId === undefined ? {} : { deliveryId }) }]),
        };
      }
    }
    const outcome = executeM5Command(state, input, archive);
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
    command: M5AdvanceCommand,
    onProgress?: M5ProgressListener,
  ): Promise<M5AdvanceResult> {
    try {
      return await this.advanceNow(command, onProgress);
    } finally {
      this.cancelRequests.delete(command.commandId);
    }
  }

  private async advanceNow(
    command: M5AdvanceCommand,
    onProgress?: M5ProgressListener,
  ): Promise<M5AdvanceResult> {
    const state = this.requireWorld();
    const months = command.payload.months;
    const outerFingerprint = m5CommandFingerprint(command);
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
        if (entry.fingerprint !== m5CommandFingerprint(inner)) {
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

    const allEvents: M5ArchiveEvent[] = [];
    let completed = resumeFrom;
    let historyEvents: readonly M5ArchiveEvent[] = (await this.persistedFor(state)).events;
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
      const outcome = executeM5Command(current, inner, archive);
      if (outcome.result.status === 'rejected') {
        return rejected(command.commandId, current.revision, outcome.result.code, outcome.result.message);
      }
      if (outcome.result.status === 'duplicate') {
        throw new M5ServiceError('ENGINE_ERROR', `Advance sub-command ${inner.commandId} is already committed`);
      }
      const nextHistory = [...historyEvents, ...outcome.result.events];
      await this.store.save(
        outcome.state,
        nextHistory,
        this.registry,
        { expectedPreviousRevision: current.revision },
      );
      this.state = outcome.state;
      historyEvents = nextHistory as readonly M5ArchiveEvent[];
      allEvents.push(...(structuredClone(outcome.result.events) as unknown as M5ArchiveEvent[]));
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
        return m5CommandResultSchema.parse({
          status: 'interrupted',
          commandId: command.commandId,
          revision: outcome.state.revision,
          duplicate: false,
          events: allEvents,
          pauseReason: outcome.result.pauseReason,
          eventId: outcome.result.eventId,
        }) as unknown as M5AdvanceResult;
      }
      await yieldToHost();
    }

    this.rememberAdvance(command.commandId, {
      fingerprint: outerFingerprint,
      monthsRequested: months,
      monthsCompleted: completed,
    });
    return m5CommandResultSchema.parse({
      status: 'applied',
      commandId: command.commandId,
      revision: this.requireWorld().revision,
      duplicate: false,
      events: allEvents,
    }) as unknown as M5AdvanceResult;
  }

  private async importPortableNow(text: string): Promise<M5WorldState> {
    if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
      throw new M5ServiceError('IMPORT_TOO_LARGE', `Save is larger than the ${MAX_ARCHIVE_BYTES} byte import limit`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new M5ServiceError('IMPORT_INVALID_JSON', 'Save is not valid JSON');
    }
    if (!isRecord(raw) || raw.format !== SAVE_FORMAT) {
      throw new M5ServiceError('IMPORT_INVALID_FORMAT', 'Save archive must be a recognized portable envelope');
    }
    const stateCandidate = isRecord(raw.state) ? raw.state : null;
    const engineVersion = typeof raw.engineVersion === 'string'
      ? raw.engineVersion
      : typeof stateCandidate?.engineVersion === 'string'
        ? stateCandidate.engineVersion
        : null;
    const schemaVersion = typeof stateCandidate?.schemaVersion === 'number' ? stateCandidate.schemaVersion : null;

    if (engineVersion === M5_ENGINE_VERSION || schemaVersion === M5_SCHEMA_VERSION) {
      return await this.store.installPortableArchive(text, this.registry);
    }
    if (engineVersion === '0.6.0' || schemaVersion === 6) {
      const outcome = await this.store.migratePortableM4World(text, this.registry);
      return structuredClone(outcome.state);
    }
    if (engineVersion === '0.5.0' || schemaVersion === 5) {
      const outcome = await this.store.migratePortableM3World(text, this.registry);
      return structuredClone(outcome.state);
    }
    if (engineVersion === '0.4.0' || schemaVersion === 4) {
      try {
        const migration = migrateM2SourceToM5(parseM2PortableSource(text), { registry: this.registry });
        return await this.installMigratedArchive(migration);
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.2.0' || schemaVersion === 2) {
      try {
        return await this.installMigratedArchive(migrateM1ArchiveToM5(raw, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    if (engineVersion === '0.1.0' || schemaVersion === 1) {
      try {
        return await this.installMigratedArchive(migrateM0ArchiveToM5(raw, { registry: this.registry }));
      } catch (error) {
        throw legacyImportError(error);
      }
    }
    throw new M5ServiceError('IMPORT_INCOMPATIBLE', `Save requires an unsupported engine version ${String(engineVersion)}`);
  }

  private async installMigratedArchive(migration: M5MigrationResult): Promise<M5WorldState> {
    const archive = createM5PortableArchive(
      migration.state,
      0,
      migration.history.events,
      { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID },
    );
    const text = serializeM5PortableArchive(archive);
    return await this.store.installPortableArchive(text, this.registry);
  }

  private async saveNewWorldOrLoadExisting(
    state: M5WorldState,
    events: readonly M5ArchiveEvent[],
  ): Promise<M5WorldState> {
    try {
      await this.store.save(state, events, this.registry, { expectedPreviousRevision: null });
      return state;
    } catch (error) {
      if (!(error instanceof M5SaveConflictError)) throw error;
      const loaded = await this.store.loadM5(state.worldId, this.registry);
      if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.state;
      if (loaded.status === 'corrupt') {
        throw new M5ServiceError('CORRUPT', `Stored M5 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
      }
      throw error;
    }
  }

  private async persistedFor(state: M5WorldState): Promise<{
    readonly state: M5WorldState;
    readonly events: readonly M5ArchiveEvent[];
  }> {
    const loaded = await this.store.loadM5(state.worldId, this.registry);
    if (loaded.status === 'empty') throw new M5ServiceError('NOT_FOUND', `No stored M5 world exists for ${state.worldId}`);
    if (loaded.status === 'corrupt') {
      throw new M5ServiceError('CORRUPT', `Stored M5 world ${state.worldId} is corrupt: ${loaded.problems.join('; ')}`);
    }
    if (loaded.state.revision !== state.revision
      || hashCanonical(loaded.state) !== hashCanonical(state)) {
      throw new M5ServiceError('STALE_HEAD', 'Stored M5 head changed before the operation');
    }
    return { state: loaded.state, events: loaded.history.events };
  }

  private requireWorld(): M5WorldState {
    if (this.state === null) {
      throw new M5ServiceError('NO_WORLD', 'Create or load an M5 world before using the engine');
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

  private contentIndex(): ContentIndex {
    if (this.contentIndexCache !== null) return this.contentIndexCache;
    const content = m5Content(this.registry);
    const templateKeys = new Map<string, string>();
    const m1 = this.registry.m1Content();
    for (const template of m1?.characterTemplates ?? []) {
      if (template.displayNameKey !== undefined) templateKeys.set(template.templateId, template.displayNameKey);
    }
    for (const template of content.characterTemplates()) {
      templateKeys.set(template.templateId, template.displayNameKey);
    }
    this.contentIndexCache = {
      content,
      templateKeys,
      professionKeys: new Map(content.professions().map((record) => [record.professionId, record.displayNameKey])),
      bloodlineKeys: new Map(content.bloodlines().map((record) => [record.bloodlineId, record.displayNameKey])),
      clanKeys: new Map(content.clans().flatMap((record) =>
        record.displayNameKey === null ? [] : [[record.clanId, record.displayNameKey] as const])),
    };
    return this.contentIndexCache;
  }

  private characterEntry(
    state: M5WorldState,
    character: M5Character,
    index: ContentIndex,
  ): M5CharacterRosterEntry {
    const characterId = String(character.characterId);
    const clanIds = state.politics.clanMemberships
      .filter((membership) => String(membership.characterId) === characterId && membership.status === 'active')
      .map((membership) => String(membership.clanId))
      .sort(compareStableIds);
    const clanLeaderOf = state.politics.clans
      .filter((clan) => clan.leaderCharacterId !== null && String(clan.leaderCharacterId) === characterId)
      .map((clan) => String(clan.clanId))
      .sort(compareStableIds);
    const officeIds = state.politics.memberships
      .filter((membership) => String(membership.characterId) === characterId && membership.status === 'active')
      .map((membership) => String(membership.officeId))
      .sort(compareStableIds);
    const activity = character.activeActivityId === null
      ? null
      : state.activities.find((item) => String(item.activityId) === String(character.activeActivityId));
    return {
      characterId,
      templateId: String(character.templateId),
      displayNameKey: index.templateKeys.get(String(character.templateId)) ?? null,
      status: character.status,
      controlled: state.politics.controlledCharacterId !== null
        && String(state.politics.controlledCharacterId) === characterId,
      ageMonths: character.ageMonths,
      birthMonthIndex: character.birthMonthIndex,
      deathMonthIndex: character.deathMonthIndex,
      deathCause: character.deathCause,
      locationId: String(character.locationId),
      professionId: character.professionId === null ? null : String(character.professionId),
      professionDisplayNameKey: character.professionId === null
        ? null
        : index.professionKeys.get(String(character.professionId)) ?? null,
      bloodlineId: character.bloodlineId === null ? null : String(character.bloodlineId),
      bloodlineDisplayNameKey: character.bloodlineId === null
        ? null
        : index.bloodlineKeys.get(String(character.bloodlineId)) ?? null,
      clanId: clanIds[0] ?? null,
      isClanLeader: clanLeaderOf.length > 0,
      clanLeaderOf,
      officeIds,
      skillIds: Object.keys(character.skills).sort(compareStableIds),
      health: healthProjection(characterId, state),
      activity: activity === undefined || activity === null ? null : activityProjection(activity),
      openGoalCount: state.goals.filter((goal) => String(goal.actorId) === characterId && goal.status === 'open').length,
    };
  }

  private async queryNow(query: M5EngineQuery): Promise<M5EngineQueryResult> {
    const state = this.requireWorld();
    const index = this.contentIndex();
    switch (query.kind) {
      case 'world_summary': {
        const controlledEntry = state.politics.controlledCharacterId === null
          ? null
          : state.characters.find((character) => String(character.characterId) === String(state.politics.controlledCharacterId));
        const livingCount = state.characters.filter((character) => character.status === 'living').length;
        const summary: M5WorldSummary = {
          worldId: String(state.worldId),
          seed: state.seed,
          revision: state.revision,
          monthIndex: state.clock.monthIndex,
          calendar: monthIndexToCalendar(state.clock.monthIndex),
          controlledCharacterId: state.politics.controlledCharacterId === null
            ? null
            : String(state.politics.controlledCharacterId),
          controlledCharacter: controlledEntry === undefined || controlledEntry === null
            ? null
            : this.characterEntry(state, controlledEntry as unknown as M5Character, index),
          contentCounts: {
            namedNpcs: livingCount,
            clans: state.politics.clans.length,
            settlements: state.economy.settlements.length,
            bloodlines: index.content.bloodlines().length,
            techniques: index.content.techniques().length,
            professions: index.content.professions().length,
          },
          sandbox: structuredClone(state.sandbox),
          origin: state.origin,
          engineVersion: state.engineVersion,
          schemaVersion: state.schemaVersion,
          contentHash: state.content.hash,
          archive: {
            archiveFloorSequence: state.archiveFloorSequence,
            headSequence: state.eventSequence,
            worldUpgradedSequence: state.worldUpgradedSequence,
            legacyEventsUnavailable: state.legacyEventsUnavailable,
            rollingWindowEventCount: state.events.length,
          },
        };
        return { kind: 'world_summary', value: summary };
      }
      case 'character_roster': {
        const roster: M5CharacterRoster = {
          revision: state.revision,
          monthIndex: state.clock.monthIndex,
          controlledCharacterId: state.politics.controlledCharacterId === null
            ? null
            : String(state.politics.controlledCharacterId),
          focusCharacterId: state.focusCharacterId === null ? null : String(state.focusCharacterId),
          characters: [...state.characters]
            .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))
            .map((character) => this.characterEntry(state, character as unknown as M5Character, index)),
        };
        return { kind: 'character_roster', value: roster };
      }
      case 'character_inspector': {
        const characterId = query.payload.characterId;
        const character = state.characters.find((item) => String(item.characterId) === characterId);
        if (character === undefined) {
          return { kind: 'character_inspector', value: { error: 'CHARACTER_NOT_FOUND', characterId } };
        }
        const relationships: M5RelationshipProjection[] = state.relationships
          .filter((edge) => String(edge.fromId) === characterId || String(edge.toId) === characterId)
          .map((edge) => ({
            fromId: String(edge.fromId),
            toId: String(edge.toId),
            trust: edge.trust,
            affection: edge.affection,
            fear: edge.fear,
            obligation: edge.obligation,
            rivalry: edge.rivalry,
            updatedMonthIndex: edge.updatedMonthIndex,
            lastEventId: String(edge.lastEventId),
          }))
          .sort((left, right) =>
            compareStableIds(left.fromId, right.fromId) || compareStableIds(left.toId, right.toId));
        const parentage = state.parentage.find((record) => String(record.childId) === characterId);
        const children = state.parentage
          .filter((record) =>
            record.biologicalParentIds.some((id) => String(id) === characterId)
            || record.socialParentIds.some((id) => String(id) === characterId))
          .map((record) => {
            const child = state.characters.find((item) => String(item.characterId) === String(record.childId));
            return {
              characterId: String(record.childId),
              biological: record.biologicalParentIds.some((id) => String(id) === characterId),
              social: record.socialParentIds.some((id) => String(id) === characterId),
              status: child?.status ?? 'deceased' as const,
            };
          })
          .sort((left, right) => compareStableIds(left.characterId, right.characterId));
        const clanLeaderOf = state.politics.clans
          .filter((clan) => clan.leaderCharacterId !== null && String(clan.leaderCharacterId) === characterId)
          .map((clan) => String(clan.clanId))
          .sort(compareStableIds);
        const inspector: M5CharacterInspector = {
          revision: state.revision,
          monthIndex: state.clock.monthIndex,
          characterId,
          character: this.characterEntry(state, character as unknown as M5Character, index),
          values: {
            aptitudeBP: character.aptitudeBP,
            attributes: structuredClone(character.attributes),
            skills: structuredClone(character.skills),
            heritableTraits: structuredClone(character.heritableTraits),
          },
          goals: structuredClone(state.goals.filter((goal) => String(goal.actorId) === characterId)),
          relationships,
          mentorLinks: {
            teacherOf: state.mentorLinks
              .filter((link) => String(link.teacherId) === characterId)
              .map((link) => ({
                learnerId: String(link.learnerId),
                establishedMonthIndex: link.establishedMonthIndex,
                educationEventId: String(link.educationEventId),
              }))
              .sort((left, right) => compareStableIds(left.learnerId, right.learnerId)),
            learnerOf: state.mentorLinks
              .filter((link) => String(link.learnerId) === characterId)
              .map((link) => ({
                teacherId: String(link.teacherId),
                establishedMonthIndex: link.establishedMonthIndex,
                educationEventId: String(link.educationEventId),
              }))
              .sort((left, right) => compareStableIds(left.teacherId, right.teacherId)),
          },
          completedTeachings: {
            taught: state.completedTeachings
              .filter((record) => String(record.teacherId) === characterId)
              .map((record) => ({
                learnerId: String(record.learnerId),
                eventId: String(record.eventId),
                completedMonthIndex: record.completedMonthIndex,
              }))
              .sort((left, right) => compareStableIds(left.learnerId, right.learnerId)),
            learned: state.completedTeachings
              .filter((record) => String(record.learnerId) === characterId)
              .map((record) => ({
                teacherId: String(record.teacherId),
                eventId: String(record.eventId),
                completedMonthIndex: record.completedMonthIndex,
              }))
              .sort((left, right) => compareStableIds(left.teacherId, right.teacherId)),
          },
          techniques: [...index.content.techniques()]
            .sort((left, right) => compareStableIds(left.techniqueId, right.techniqueId))
            .map((technique) => ({
              techniqueId: technique.techniqueId,
              displayNameKey: technique.displayNameKey,
              skillId: technique.skillId,
              masteryXp: character.skills[technique.skillId]?.xp ?? 0,
            })),
          succession: {
            controlled: state.politics.controlledCharacterId !== null
              && String(state.politics.controlledCharacterId) === characterId,
            clanLeaderOf,
            biologicalParentIds: parentage === undefined ? [] : parentage.biologicalParentIds.map(String),
            socialParentIds: parentage === undefined ? [] : parentage.socialParentIds.map(String),
            children,
            successors: rankPoliticsSuccessionHeirs({
              characters: state.characters.map(({ characterId: id, status, birthMonthIndex }) => ({
                characterId: id, status, birthMonthIndex,
              })),
              parentage: state.parentage,
              completedTeachings: state.completedTeachings,
              relativeToId: character.characterId,
              excludedCharacterIds: new Set(),
            }).map((candidate, index) => ({
              characterId: String(candidate.characterId),
              tier: candidate.tier,
              distance: candidate.distance,
              wouldInherit: index === 0,
            })),
          },
        };
        return { kind: 'character_inspector', value: inspector };
      }
      case 'clan_view': {
        const view: M5ClanView = {
          revision: state.revision,
          monthIndex: state.clock.monthIndex,
          clans: [...state.politics.clans]
            .sort((left, right) => compareStableIds(String(left.clanId), String(right.clanId)))
            .map((clan) => {
              const clanId = String(clan.clanId);
              const members: M5ClanMemberView[] = [];
              let activeMemberCount = 0;
              let livingActiveMemberCount = 0;
              for (const membership of state.politics.clanMemberships) {
                if (String(membership.clanId) !== clanId) continue;
                const character = state.characters.find((item) => String(item.characterId) === String(membership.characterId));
                if (character === undefined) continue;
                if (membership.status === 'active') {
                  activeMemberCount += 1;
                  if (character.status === 'living') livingActiveMemberCount += 1;
                }
                members.push({
                  characterId: String(character.characterId),
                  templateId: String(character.templateId),
                  displayNameKey: index.templateKeys.get(String(character.templateId)) ?? null,
                  status: character.status,
                  ageMonths: character.ageMonths,
                  professionId: character.professionId === null ? null : String(character.professionId),
                  bloodlineId: character.bloodlineId === null ? null : String(character.bloodlineId),
                  membershipStatus: membership.status,
                  isLeader: clan.leaderCharacterId !== null
                    && String(clan.leaderCharacterId) === String(character.characterId),
                  officeIds: state.politics.memberships
                    .filter((entry) => String(entry.characterId) === String(character.characterId)
                      && entry.status === 'active')
                    .map((entry) => String(entry.officeId))
                    .sort(compareStableIds),
                });
              }
              members.sort((left, right) => compareStableIds(left.characterId, right.characterId));
              return {
                clanId,
                displayNameKey: index.clanKeys.get(clanId) ?? null,
                leaderCharacterId: clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId),
                members,
                activeMemberCount,
                livingActiveMemberCount,
              };
            }),
        };
        return { kind: 'clan_view', value: view };
      }
      case 'recent_events': {
        const recent = state.events.slice(-query.payload.limit).map((event) => structuredClone(event));
        return { kind: 'recent_events', value: recent };
      }
      case 'archive_history':
        return { kind: 'archive_history', value: await this.archiveHistoryPage(state, query.payload) };
      case 'character_biography':
        return { kind: 'character_biography', value: await this.characterBiography(state, query.payload, index) };
    }
  }

  private async archiveHistoryPage(
    state: M5WorldState,
    payload: Extract<M5EngineQuery, { readonly kind: 'archive_history' }>['payload'],
  ): Promise<M5ArchiveHistoryPage> {
    const persisted = await this.persistedFor(state);
    const filters = payload.filters ?? {};
    const types = filters.types === undefined ? null : new Set(filters.types);
    const matched = persisted.events.filter((event) => {
      if (types !== null && !types.has(event.type)) return false;
      if (filters.participantId !== undefined && !participantMatches(event, filters.participantId)) return false;
      if (filters.monthFrom !== undefined && event.monthIndex < filters.monthFrom) return false;
      if (filters.monthTo !== undefined && event.monthIndex > filters.monthTo) return false;
      return true;
    });
    const offset = payload.pageIndex * payload.pageSize;
    const pageEvents = offset >= matched.length ? [] : matched.slice(offset, offset + payload.pageSize);
    return {
      worldId: String(state.worldId),
      revision: state.revision,
      totalArchiveEvents: persisted.events.length,
      matchedEventCount: matched.length,
      pageIndex: payload.pageIndex,
      pageSize: payload.pageSize,
      hasPrevious: payload.pageIndex > 0,
      hasNext: offset + payload.pageSize < matched.length,
      events: pageEvents.map((event) => structuredClone(event)),
      archiveFloorSequence: state.archiveFloorSequence,
      headSequence: state.eventSequence,
      rollingWindowEventCount: state.events.length,
    };
  }

  private async characterBiography(
    state: M5WorldState,
    payload: Extract<M5EngineQuery, { readonly kind: 'character_biography' }>['payload'],
    index: ContentIndex,
  ): Promise<M5CharacterBiography | { readonly error: 'CHARACTER_NOT_FOUND'; readonly characterId: string }> {
    const characterId = payload.characterId;
    const character = state.characters.find((item) => String(item.characterId) === characterId);
    if (character === undefined) return { error: 'CHARACTER_NOT_FOUND', characterId };
    const persisted = await this.persistedFor(state);
    const mentions = persisted.events.filter((event) => eventMentionsCharacter(event, characterId));
    const counts: Record<string, number> = {};
    for (const event of mentions) counts[event.type] = (counts[event.type] ?? 0) + 1;
    const sortedCounts = Object.fromEntries(
      Object.entries(counts).sort(([left], [right]) => compareStableIds(left, right)),
    );
    const firstRetainedSequence = state.events.length === 0
      ? state.eventSequence + 1
      : state.events[0]!.sequence;
    const limit = payload.limit ?? 50;
    const parentageRecord = state.parentage.find((record) => String(record.childId) === characterId);
    const clanId = state.politics.clanMemberships
      .filter((membership) => String(membership.characterId) === characterId && membership.status === 'active')
      .map((membership) => String(membership.clanId))
      .sort(compareStableIds)[0] ?? null;
    const clanLeaderOf = state.politics.clans
      .filter((clan) => clan.leaderCharacterId !== null && String(clan.leaderCharacterId) === characterId)
      .map((clan) => String(clan.clanId))
      .sort(compareStableIds);
    return {
      revision: state.revision,
      monthIndex: state.clock.monthIndex,
      characterId,
      templateId: String(character.templateId),
      displayNameKey: index.templateKeys.get(String(character.templateId)) ?? null,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
      deathMonthIndex: character.deathMonthIndex,
      deathCause: character.deathCause,
      archiveEventCount: mentions.length,
      eventCountsByType: sortedCounts,
      firstEventSequence: mentions[0]?.sequence ?? null,
      lastEventSequence: mentions[mentions.length - 1]?.sequence ?? null,
      recentEvents: mentions.slice(-limit).map((event) => structuredClone(event)),
      archive: {
        archiveFloorSequence: state.archiveFloorSequence,
        headSequence: state.eventSequence,
        completeHistoryEventCount: persisted.events.length,
        rollingWindowEventCount: state.events.length,
        eventCountOutsideRollingWindow: mentions.filter((event) => event.sequence < firstRetainedSequence).length,
      },
      clanId,
      clanLeaderOf,
      parentage: parentageRecord === undefined
        ? null
        : {
          biologicalParentIds: parentageRecord.biologicalParentIds.map(String),
          socialParentIds: parentageRecord.socialParentIds.map(String),
          establishedMonthIndex: parentageRecord.establishedMonthIndex,
        },
    };
  }
}

function legacyImportError(error: unknown): unknown {
  if (error instanceof ArchiveError || error instanceof M5ServiceError) return error;
  return new M5ServiceError('IMPORT_INVALID_STATE', errorMessage(error));
}
