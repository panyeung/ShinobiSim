import {
  advanceM4Month,
  executeM4Command,
  runQuery,
  type M4ArchiveBudgetContext,
  type M4CommandOutcome,
  type M4MonthlyOutcome,
} from '../simulation/core/engine';
import { deriveStableId, compareStableIds } from '../simulation/core/ids';
import { m4CommandSchema } from '../simulation/core/m4Commands';
import { createM4Registry } from '../simulation/core/m4Content';
import { querySchema, projectM3Map } from '../simulation/core/queries';
import type { M4ArchiveEvent, M4BudgetClass } from '../simulation/core/m4Types';
import type { M3ArchivedContractFacts, M3SaveStore } from '../persistence/m3Store';
import { openM3SaveStore } from '../persistence/m3Store';
import { createM3MapRegistry, type ContentRegistry } from '../simulation/core/registry';
import { hashWorldState } from '../simulation/core/state';
import { createM4World, migrateM3WorldToM4 } from '../persistence/m4Migration';
import { M4SaveConflictError, openM4SaveStore, type M4SaveStore } from '../persistence/m4Store';
import type { M4EngineQuery, M4EngineQueryResult, M4WorkerOperation, M4WorkerValue } from './m4Protocol';
import type { M4WorldState } from '../simulation/core/m4State';

const M3_REGISTRY = createM3MapRegistry();

export interface M4EngineServiceOptions {
  readonly store?: M4SaveStore;
  readonly m3Store?: M3SaveStore;
  readonly registry?: ContentRegistry;
}

function contractIdOf(event: M4ArchiveEvent): string | null {
  if ('participants' in event) {
    for (const participant of event.participants) {
      if (typeof participant === 'object' && participant !== null && 'kind' in participant
        && participant.kind === 'contract' && 'id' in participant && typeof participant.id === 'string') {
        return participant.id;
      }
    }
  }
  return 'contractId' in event.payload && typeof event.payload.contractId === 'string'
    ? event.payload.contractId : null;
}

function archivedFacts(
  state: M4WorldState,
  events: readonly M4ArchiveEvent[],
  requests: readonly { readonly contractId: string; readonly deliveryId?: string }[],
): Readonly<Record<string, M3ArchivedContractFacts>> {
  const settlements = new Map<string, Extract<M4ArchiveEvent, { type: 'contract_settled' }>>();
  const receipts = new Map<string, Extract<M4ArchiveEvent, { type: 'resources_transferred' }>>();
  for (const event of events) {
    if (event.sequence < state.contractFactsStartSequence) continue;
    if (event.type === 'contract_settled') {
      if (settlements.has(event.payload.contractId)) throw new Error(`Duplicate terminal fact for ${event.payload.contractId}`);
      settlements.set(event.payload.contractId, event);
    } else if (event.type === 'resources_transferred' && event.payload.contractId !== null && event.payload.deliveryId !== null) {
      const key = `${event.payload.contractId}\u0000${event.payload.deliveryId}`;
      if (receipts.has(key)) throw new Error(`Duplicate delivery receipt for ${event.payload.contractId}`);
      receipts.set(key, event);
    }
  }
  return Object.fromEntries(requests.map(({ contractId, deliveryId }) => [contractId, {
    headRevision: state.revision,
    terminalSettlement: settlements.get(contractId) ?? null,
    deliveryReceipt: deliveryId === undefined ? null : receipts.get(`${contractId}\u0000${deliveryId}`) ?? null,
  } as unknown as M3ArchivedContractFacts]));
}

function budgetContext(
  state: M4WorldState,
  events: readonly M4ArchiveEvent[],
  targetMonthStatus: 'current' | 'next',
): M4ArchiveBudgetContext {
  const monthIndex = targetMonthStatus === 'current' ? state.clock.monthIndex : state.clock.monthIndex + 1;
  const monthlyId = deriveStableId('cmd', `m4-month|${state.worldId}|${monthIndex}`);
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M4ArchiveEvent[]>();
  for (const event of monthEvents) {
    if (!('commandExecutionId' in event) || event.commandExecutionId === null) continue;
    const group = groups.get(event.commandExecutionId) ?? [];
    group.push(event);
    groups.set(event.commandExecutionId, group);
  }
  let unclassifiedLegacyEvents = 0;
  const emissions = monthEvents.flatMap((event) => {
    if (!('budgetClass' in event)) {
      unclassifiedLegacyEvents += 1;
      return [];
    }
    const budgetClass = event.budgetClass as M4BudgetClass;
    const commandExecutionId = 'commandExecutionId' in event ? event.commandExecutionId : null;
    const group = commandExecutionId === null ? [] : groups.get(commandExecutionId) ?? [];
    const isAdvance = commandExecutionId === monthlyId || group.some((item) => (
      item.type === 'month_advanced' || ('budgetClass' in item
        && (item.budgetClass === 'economy_monthly' || item.budgetClass === 'health_monthly'))
    ));
    const source = commandExecutionId === null
      ? budgetClass === 'initialization' ? 'initialization' as const : 'migration' as const
      : isAdvance ? 'advance' as const
        : group.some((item) => item.type === 'combat_encounter_started') ? 'combat_command' as const
          : budgetClass === 'captivity' ? 'captivity_command' as const : 'ordinary_command' as const;
    const contractId = budgetClass === 'contract_monthly' ? contractIdOf(event) : null;
    const settlementId = budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
      ? event.payload.settlementId : null;
    return [{ budgetClass, source, commandExecutionId, contractId, settlementId }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: archivedFacts(state, events, state.contracts.map(({ contractId }) => ({ contractId }))),
    budget: {
      monthIndex,
      targetMonthStatus,
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: targetMonthStatus === 'current'
        ? state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length : 0,
      retainedLedgerSuffixCount: targetMonthStatus === 'current'
        ? state.economy.ledger.length
        : state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

export class M4EngineService {
  private readonly store: M4SaveStore;
  private readonly m3Store: M3SaveStore;
  private readonly registry: ContentRegistry;
  private state: M4WorldState | null = null;
  private mutationTail: Promise<void> = Promise.resolve();

  constructor(options: M4EngineServiceOptions = {}) {
    this.store = options.store ?? openM4SaveStore();
    this.m3Store = options.m3Store ?? openM3SaveStore();
    this.registry = options.registry ?? createM4Registry();
  }

  handle(operation: M4WorkerOperation): Promise<M4WorkerValue> {
    switch (operation.type) {
      case 'create': return this.create(operation.seed);
      case 'load': return this.load(operation.worldId);
      case 'migrateStored': return this.migrateStored(operation.sourceWorldId);
      case 'command': return this.execute(operation.command);
      case 'advance': return this.advance(operation.interruptionPolicy);
      case 'query': return Promise.resolve(this.query(operation.query));
      case 'export': return this.exportPortable(operation.worldId);
      case 'importPortable': return this.importPortable(operation.text);
    }
  }

  create(seed: string): Promise<M4WorldState> {
    return this.serializeMutation(async () => {
      const state = createM4World({ seed, registry: this.registry });
      const stored = await this.saveNewWorldOrLoadExisting(state, state.events);
      this.state = stored;
      return structuredClone(stored);
    });
  }

  load(worldId: string): Promise<M4WorldState> {
    return this.serializeMutation(async () => {
      const stored = await this.store.loadM4(worldId, this.registry);
      if (!stored) throw new Error(`No stored M4 world exists for ${worldId}`);
      this.state = stored.state;
      return structuredClone(stored.state);
    });
  }

  migrateStored(sourceWorldId: string): Promise<M4WorldState> {
    return this.serializeMutation(async () => {
      const loaded = await this.m3Store.loadM3(sourceWorldId, M3_REGISTRY);
      if (loaded.status !== 'loaded') throw new Error(`M3 migration source is ${loaded.status}`);
      const events = await this.m3Store.readArchivedObjectiveEvents(sourceWorldId, M3_REGISTRY);
      const migration = migrateM3WorldToM4(loaded.state, events, { registry: this.registry });
      const stored = await this.saveNewWorldOrLoadExisting(migration.state, migration.history.events);
      this.state = stored;
      return structuredClone(stored);
    });
  }

  execute(input: unknown): Promise<M4CommandOutcome['result']> {
    return this.serializeMutation(() => this.executeNow(input));
  }

  advance(interruptionPolicy: 'none' | 'important-events'): Promise<M4MonthlyOutcome> {
    return this.serializeMutation(() => this.advanceNow(interruptionPolicy));
  }

  async exportPortable(worldId: string): Promise<string> {
    return this.store.exportPortableArchive(worldId, this.registry);
  }

  importPortable(text: string): Promise<M4WorldState> {
    return this.serializeMutation(async () => {
      const state = await this.store.installPortableArchive(text, this.registry);
      this.state = state;
      return structuredClone(state);
    });
  }

  query(input: M4EngineQuery): M4EngineQueryResult {
    const state = this.requireWorld();
    if (input.kind === 'm3_map') return { kind: 'm3_map', value: projectM3Map(state as never, this.registry) };
    const parsed = querySchema.safeParse(input);
    if (!parsed.success) throw new Error('M4 query failed schema validation');
    const result = runQuery(state as never, parsed.data);
    if (result.kind === 'snapshot') {
      return { kind: 'snapshot', value: { state: structuredClone(state), hash: hashWorldState(state as never) } };
    }
    return result;
  }

  close(): void {
    this.store.close();
    this.m3Store.close();
  }

  private async executeNow(input: unknown): Promise<M4CommandOutcome['result']> {
    const state = this.requireWorld();
    const parsed = m4CommandSchema.safeParse(input);
    const contractId = parsed.success && 'contractId' in parsed.data.payload ? parsed.data.payload.contractId ?? null : null;
    const deliveryId = parsed.success && parsed.data.kind === 'transfer_resources' ? parsed.data.payload.deliveryId : undefined;
    const stored = await this.store.loadM4(state.worldId, this.registry);
    if (!stored || stored.state.revision !== state.revision) throw new Error('M4 stored head changed before command execution');
    const archive = budgetContext(state, stored.history.events, 'current');
    const facts = contractId === null ? archive.contractFactsById : archivedFacts(state, stored.history.events,
      [{ contractId, ...(deliveryId === undefined ? {} : { deliveryId }) }]);
    const outcome = executeM4Command(state, input, { ...archive, contractFactsById: facts });
    if (outcome.result.status === 'rejected' || outcome.result.status === 'duplicate') return outcome.result;
    await this.store.save(outcome.state, [...stored.history.events, ...outcome.result.events], this.registry,
      { expectedPreviousRevision: state.revision });
    this.state = outcome.state;
    return outcome.result;
  }

  private async advanceNow(interruptionPolicy: 'none' | 'important-events'): Promise<M4MonthlyOutcome> {
    const state = this.requireWorld();
    const stored = await this.store.loadM4(state.worldId, this.registry);
    if (!stored || stored.state.revision !== state.revision) throw new Error('M4 stored head changed before monthly advance');
    const archive = budgetContext(state, stored.history.events, 'next');
    const outcome = advanceM4Month({ state, archive, interruptionPolicy });
    if (outcome.result.status === 'rejected') return outcome;
    await this.store.save(outcome.state, [...stored.history.events, ...outcome.result.events], this.registry,
      { expectedPreviousRevision: state.revision });
    this.state = outcome.state;
    return outcome;
  }

  private requireWorld(): M4WorldState {
    if (!this.state) throw new Error('Create or load an M4 world before using the engine');
    return this.state;
  }

  private async saveNewWorldOrLoadExisting(
    state: M4WorldState,
    events: readonly M4ArchiveEvent[],
  ): Promise<M4WorldState> {
    try {
      await this.store.save(state, events, this.registry, { expectedPreviousRevision: null });
      return state;
    } catch (error) {
      if (!(error instanceof M4SaveConflictError)) throw error;
      const existing = await this.store.loadM4(state.worldId, this.registry);
      if (!existing) throw error;
      return existing.state;
    }
  }

  private serializeMutation<T>(mutation: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(mutation);
    this.mutationTail = result.then(() => undefined, () => undefined);
    return result;
  }
}
