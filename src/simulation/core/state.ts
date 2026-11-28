import type { ContentRegistry } from './registry';
import { createCoreRegistry } from './registry';
import { RngStreams } from './rng';
import { deriveStableId } from './ids';
import { hashCanonical } from './hash';
import { assertWorldInvariants } from './invariants';
import {
  ENGINE_VERSION,
  SCHEMA_VERSION,
  actorIdSchema,
  worldIdSchema,
  type WorldState,
} from './types';

export interface CreateWorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
}

/**
 * Creates the authoritative M0 world. Identity is derived from the engine
 * version, content manifest and seed, so the same inputs always produce the
 * same world id and canonical hash.
 */
export function createWorld(options: CreateWorldOptions): WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createCoreRegistry();
  const content = registry.manifest();

  const worldId = worldIdSchema.parse(
    deriveStableId('world', `${ENGINE_VERSION}|${content.hash}|${seed}`),
  );
  const controllerId = actorIdSchema.parse(
    deriveStableId('player', `${ENGINE_VERSION}|${worldId}|controller|${seed}`),
  );
  const rng = RngStreams.fromSeed(seed, ['world.pulse']).snapshot();

  const state: WorldState = {
    schemaVersion: SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    worldId,
    seed,
    clock: { monthIndex: 0 },
    revision: 0,
    tickCount: 0,
    controllerId,
    content,
    rng,
    eventSequence: 0,
    events: [],
    commandLog: [],
    diagnostics: { lastPulse: 0, eventsDropped: 0 },
  };

  assertWorldInvariants(state);
  return state;
}

export function hashWorldState(state: WorldState): string {
  return hashCanonical(state);
}
