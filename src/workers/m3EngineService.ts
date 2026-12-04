import {
  executeM3Command,
  runQuery,
  type M3ArchiveBudgetContext,
  type M3CommandResult,
} from '../simulation/core/engine';
import { m3CommandSchema } from '../simulation/core/commands';
import { projectM3Map } from '../simulation/core/queries';
import { createM3MapRegistry } from '../simulation/core/registry';
import { createM3World, hashWorldState } from '../simulation/core/state';
import type { M3WorldState, WorldState } from '../simulation/core/types';
import {
  openM3SaveStore,
  type M3ArchiveContextSnapshot,
  type M3SaveStore,
} from '../persistence/m3Store';
import { querySchema } from '../simulation/core/queries';
import type { M3EngineQueryResult } from './m3Protocol';

export const M3_REGISTRY = createM3MapRegistry();

export class M3EngineService {
  private readonly store: M3SaveStore;
  private state: M3WorldState | null = null;

  constructor(store: M3SaveStore = openM3SaveStore()) {
    this.store = store;
  }

  async create(seed: string): Promise<M3WorldState> {
    const state = createM3World({ seed, registry: M3_REGISTRY });
    await this.store.save(state, state.events, M3_REGISTRY, { expectedPreviousRevision: null });
    this.state = state;
    return structuredClone(state);
  }

  async load(worldId: string): Promise<M3WorldState> {
    const loaded = await this.store.loadM3(worldId, M3_REGISTRY);
    if (loaded.status !== 'loaded') throw new Error(`M3 load ${loaded.status}${loaded.status === 'corrupt' ? `: ${loaded.problems.join('; ')}` : ''}`);
    this.state = loaded.state;
    return structuredClone(loaded.state);
  }

  async migrateStored(sourceWorldId: string): Promise<M3WorldState> {
    const migrated = await this.store.migrateStored(sourceWorldId, M3_REGISTRY);
    this.state = migrated.state;
    return structuredClone(migrated.state);
  }

  async migratePortable(text: string): Promise<M3WorldState> {
    const migrated = await this.store.migratePortable(text, M3_REGISTRY);
    this.state = migrated.state;
    return structuredClone(migrated.state);
  }

  async execute(input: unknown): Promise<M3CommandResult> {
    const current = this.requireWorld();
    const parsed = m3CommandSchema.safeParse(input);
    const contractId = parsed.success && 'contractId' in parsed.data.payload
      ? parsed.data.payload.contractId
      : undefined;
    const deliveryId = parsed.success && parsed.data.kind === 'transfer_resources'
      ? parsed.data.payload.deliveryId
      : undefined;
    const requests = contractId === undefined ? [] : [{ contractId, ...(deliveryId === undefined ? {} : { deliveryId }) }];

    const context = await this.store.readM3ArchiveContext(
      current.worldId,
      current.revision,
      current.clock.monthIndex,
      requests,
    );
    const outcome = executeM3Command(current, input, this.commandArchiveContext(context, requests));
    if (outcome.result.status !== 'applied') return outcome.result;

    const history = await this.store.readArchivedObjectiveEvents(current.worldId, M3_REGISTRY);
    await this.store.save(
      outcome.state,
      [...history, ...outcome.result.events],
      M3_REGISTRY,
      { expectedPreviousRevision: current.revision },
    );
    this.state = outcome.state;
    return outcome.result;
  }

  query(input: unknown): M3EngineQueryResult {
    const state = this.requireWorld();
    if (typeof input === 'object' && input !== null && (input as { kind?: unknown }).kind === 'm3_map') {
      return { kind: 'm3_map', value: projectM3Map(state, M3_REGISTRY) };
    }
    const parsed = querySchema.safeParse(input);
    if (!parsed.success) throw new Error('M3 query failed schema validation');
    const result = runQuery(state as unknown as WorldState, parsed.data);
    if (result.kind === 'snapshot') {
      return {
        kind: 'snapshot',
        value: { state: structuredClone(state), hash: hashWorldState(state as unknown as WorldState) },
      };
    }
    return result;
  }

  private requireWorld(): M3WorldState {
    if (!this.state) throw new Error('Create or load an M3 world before using the engine');
    return this.state;
  }

  private commandArchiveContext(
    context: M3ArchiveContextSnapshot,
    requests: readonly { readonly contractId: string }[],
  ): M3ArchiveBudgetContext {
    const contractFactsById = Object.fromEntries(requests.map((request, index) => [request.contractId, context.facts[index]!]));
    return {
      worldId: context.worldId,
      headRevision: context.headRevision,
      budget: context.budget,
      ...(requests.length === 0 ? {} : { contractFactsById }),
    };
  }
}
