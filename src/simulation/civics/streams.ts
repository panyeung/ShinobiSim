/**
 * Frozen M6 RNG stream names. All M6 randomness draws from these independent
 * streams through `RngStreams` (src/simulation/core/rng.ts); the names are
 * collected here so rule modules never hand-write stream literals.
 */
export const M6_RNG_STREAMS = Object.freeze({
  institution: 'm6_institution',
  village: 'm6_village',
  secession: 'm6_secession',
  warDeclare: 'm6_war_declare',
  warCampaign: 'm6_war_campaign',
  research: 'm6_research',
} as const);

export const M6_RNG_STREAM_NAMES = Object.freeze([
  M6_RNG_STREAMS.institution,
  M6_RNG_STREAMS.village,
  M6_RNG_STREAMS.secession,
  M6_RNG_STREAMS.warDeclare,
  M6_RNG_STREAMS.warCampaign,
  M6_RNG_STREAMS.research,
] as const);

export type M6RngStreamName = (typeof M6_RNG_STREAM_NAMES)[number];
