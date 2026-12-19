/**
 * Frozen M7 RNG stream names (design §3.1, §4.3). All M7 randomness draws from
 * these six independent streams through `RngStreams`
 * (src/simulation/core/rng.ts); rule modules never hand-write stream literals.
 *
 * `RngStreams.fromSeed` is only allowed in src/simulation/core/m7WorldCreation.ts
 * (M7 init instance, `m7_init`), enforced by the C12 lint rule; monthly stages
 * resume from the world snapshot through `RngStreams.fromSnapshot` inside
 * `monthCore.ts`.
 */
export const M7_RNG_STREAMS = Object.freeze({
  init: 'm7_init',
  ruin: 'm7_ruin',
  creature: 'm7_creature',
  pact: 'm7_pact',
  realm: 'm7_realm',
  breakthrough: 'm7_breakthrough',
} as const);

export const M7_RNG_STREAM_NAMES = Object.freeze([
  M7_RNG_STREAMS.init,
  M7_RNG_STREAMS.ruin,
  M7_RNG_STREAMS.creature,
  M7_RNG_STREAMS.pact,
  M7_RNG_STREAMS.realm,
  M7_RNG_STREAMS.breakthrough,
] as const);

/** Streams seeded into the independent M7 world-creation RNG instance. */
export const M7_INIT_STREAMS = Object.freeze([M7_RNG_STREAMS.init] as const);

export type M7RngStreamName = (typeof M7_RNG_STREAM_NAMES)[number];
