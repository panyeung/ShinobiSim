/**
 * M7 bounded escalation pure rules (design §3.7, §4.2 I-11).
 *
 * `effectiveTierBonusBP(record) = status === 'active' && wearMonths < decayStart
 *   ? tierBonusBP : 0`
 * `escalationTotalBP(state, c) = effectiveTierBonusBP(c)
 *   + Σ(intact artifacts held by c, blueprint bandBP)
 *   + Σ(active pacts partnered to c with breachCount === 0 × pactGrantBP)`
 *
 * Invariants (I-11): every character's total is at most `escalationCapBP` (2,800)
 * when they carry an `active && wearMonths < decayStart` awakened record, and at
 * most `nonAwakenedCapBP` (2,200) otherwise; each character holds at most three
 * intact artifacts and at most one active pact. The breakdown returned by
 * `escalationBreakdown` carries every component for queries/UI.
 *
 * The module never imports `core/m7*` or an engine: rule constants and the
 * artifact blueprint band lookup are injected so the frozen values stay
 * single-sourced in `m7Types.ts`/`m7Content.ts` at the engine boundary.
 */
import { compareStableIds } from '../core/ids';
import type {
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalPactView,
} from './types';

export interface M7PowerRuleConfig {
  readonly tierBonusBP: number;
  readonly awakenedDecayStartMonths: number;
  readonly pactGrantBP: number;
  readonly escalationCapBP: number;
  readonly nonAwakenedCapBP: number;
  readonly maxArtifactsPerCharacter: number;
  readonly maxActivePactsPerCharacter: number;
}

export interface M7PowerArtifactBandContent {
  readonly blueprintId: string;
  readonly bandBP: number;
}

/** Minimal world-state projection needed to derive escalation totals. */
export interface M7PowerStateView {
  readonly supernatural: {
    readonly awakened: readonly M7SupernaturalAwakenedView[];
    readonly artifacts: readonly M7SupernaturalArtifactView[];
    readonly pacts: readonly M7SupernaturalPactView[];
  };
}

export interface M7EscalationInput {
  readonly rules: M7PowerRuleConfig;
  readonly artifactBlueprints: readonly M7PowerArtifactBandContent[];
}

export interface M7EscalationArtifactContribution {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly bandBP: number;
}

export interface M7EscalationBreakdown {
  readonly characterId: string;
  readonly awakenedBonusBP: number;
  readonly effectiveBreakthroughId: string | null;
  readonly artifactBP: number;
  /** Intact artifacts held by the character (the I-05 ≤3 limit counts these). */
  readonly artifactCount: number;
  readonly artifactContributions: readonly M7EscalationArtifactContribution[];
  readonly pactGrantBP: number;
  /** Active pacts partnered to the character (the ≤1 limit counts all of them). */
  readonly pactCount: number;
  /** Pacts actually contributing the grant (`breachCount === 0`). */
  readonly pactGrantIds: readonly string[];
  readonly totalBP: number;
  readonly capBP: number;
  readonly withinEscalationCap: boolean;
  readonly withinArtifactLimit: boolean;
  readonly withinPactLimit: boolean;
  readonly withinBounds: boolean;
}

/** `600` while the awakened record is active and has not reached decay; otherwise `0`. */
export function effectiveTierBonusBP(
  record: Pick<M7SupernaturalAwakenedView, 'status' | 'wearMonths'>,
  config: Pick<M7PowerRuleConfig, 'tierBonusBP' | 'awakenedDecayStartMonths'>,
): number {
  return record.status === 'active' && record.wearMonths < config.awakenedDecayStartMonths
    ? config.tierBonusBP
    : 0;
}

function bandMapOf(
  entries: readonly M7PowerArtifactBandContent[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const entry of entries) map.set(entry.blueprintId, entry.bandBP);
  return map;
}

function bandOf(map: ReadonlyMap<string, number>, blueprintId: string): number {
  const band = map.get(blueprintId);
  if (band === undefined) throw new Error(`Unknown M7 artifact blueprint: ${blueprintId}`);
  return band;
}

/** Full escalation derivation for one character, including caps and limit flags. */
export function escalationBreakdown(
  state: M7PowerStateView,
  characterId: string,
  input: M7EscalationInput,
): M7EscalationBreakdown {
  const { rules } = input;
  const bands = bandMapOf(input.artifactBlueprints);
  const slice = state.supernatural;

  const qualifyingAwakened = slice.awakened
    .filter((record) => record.characterId === characterId
      && record.status === 'active'
      && record.wearMonths < rules.awakenedDecayStartMonths)
    .sort((left, right) => compareStableIds(left.breakthroughId, right.breakthroughId));
  const awakenedBonusBP = qualifyingAwakened.length * rules.tierBonusBP;
  const effectiveBreakthroughId = qualifyingAwakened[0]?.breakthroughId ?? null;

  const contributions: M7EscalationArtifactContribution[] = slice.artifacts
    .filter((artifact) => artifact.status === 'intact'
      && artifact.holder.kind === 'character'
      && artifact.holder.id === characterId)
    .sort((left, right) => compareStableIds(left.artifactId, right.artifactId))
    .map((artifact) => ({
      artifactId: artifact.artifactId,
      blueprintId: artifact.blueprintId,
      bandBP: bandOf(bands, artifact.blueprintId),
    }));
  const artifactBP = contributions.reduce((sum, entry) => sum + entry.bandBP, 0);

  const partnerPacts = slice.pacts
    .filter((pact) => pact.partnerCharacterId === characterId)
    .sort((left, right) => compareStableIds(left.pactId, right.pactId));
  const grantPacts = partnerPacts.filter((pact) => pact.breachCount === 0);
  const pactGrantBP = grantPacts.length * rules.pactGrantBP;

  const totalBP = awakenedBonusBP + artifactBP + pactGrantBP;
  const capBP = qualifyingAwakened.length > 0 ? rules.escalationCapBP : rules.nonAwakenedCapBP;
  const withinEscalationCap = totalBP <= capBP;
  const withinArtifactLimit = contributions.length <= rules.maxArtifactsPerCharacter;
  const withinPactLimit = partnerPacts.length <= rules.maxActivePactsPerCharacter;

  return {
    characterId,
    awakenedBonusBP,
    effectiveBreakthroughId,
    artifactBP,
    artifactCount: contributions.length,
    artifactContributions: contributions,
    pactGrantBP,
    pactCount: partnerPacts.length,
    pactGrantIds: grantPacts.map((pact) => pact.pactId),
    totalBP,
    capBP,
    withinEscalationCap,
    withinArtifactLimit,
    withinPactLimit,
    withinBounds: withinEscalationCap && withinArtifactLimit && withinPactLimit,
  };
}

/** Scalar form of `escalationBreakdown(state, characterId, input).totalBP`. */
export function escalationTotalBP(
  state: M7PowerStateView,
  characterId: string,
  input: M7EscalationInput,
): number {
  return escalationBreakdown(state, characterId, input).totalBP;
}
