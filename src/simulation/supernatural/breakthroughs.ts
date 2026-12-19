/**
 * M7 breakthrough pure rules (design §3.7, §1.2, §4.2 I-09/I-10/I-11, §5.2
 * M7-5). Covers:
 * - the three frozen breakthrough paths and their eligibility prerequisites
 *   (all existing-state-visible facts);
 * - the M7-5 monthly stage: wear/weakend/aging of existing active records
 *   (processed by `breakthroughId` ascending), same-month deceased cleanup, then
 *   new achievements (candidates by `characterId` ascending, first satisfied
 *   path in table order, one `m7_breakthrough` draw per eligible candidate,
 *   global at most one achievement per month, lifetime at most six records);
 * - non-inheritance: records are matched to characters by exact `characterId`
 *   only; nothing here reads or writes heritable traits or bloodlines.
 *
 * Every function is pure: inputs are never mutated, and the result is the
 * state patch (`awakened` + `nextBreakthroughSerial`) plus event drafts. The
 * module never imports `core/m7*` or any engine: rule constants, content
 * lookups and state projections are injected, so the frozen values stay
 * single-sourced in `m7Types.ts`/`m7Content.ts` at the engine boundary.
 */
import { compareStableIds, formatSequenceId } from '../core/ids';
import { M7_RNG_STREAMS, type M7RngStreamName } from './streams';
import type {
  M7ArtifactCapability,
  M7AwakenedEndReason,
  M7PactKind,
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalPactView,
} from './types';

/** Injected randomness: only `RngStreams.nextInt` via the `m7_breakthrough` stream. */
export interface M7BreakthroughRngSource {
  nextInt(stream: M7RngStreamName, maxExclusive: number): number;
}

export type M7BreakthroughPathPrerequisite =
  | { readonly kind: 'holds_artifact_capability'; readonly capability: M7ArtifactCapability }
  | { readonly kind: 'active_pact_partner'; readonly pactKind: M7PactKind }
  | { readonly kind: 'known_knowledge_carrier'; readonly knowledgeId: string };

export interface M7BreakthroughPathRule {
  readonly pathId: string;
  readonly prerequisite: M7BreakthroughPathPrerequisite;
}

/**
 * Frozen M7-5 rule values. The engine builds this from `m7Types.ts`
 * (`M7_BREAKTHROUGH_BASE_BP`, `M7_MAX_AWAKENED_BEINGS`, ...) and passes the
 * content path table in its frozen order (spirit-awakening, beast-bond,
 * forbidden-insight).
 */
export interface M7BreakthroughRuleConfig {
  readonly paths: readonly M7BreakthroughPathRule[];
  readonly breakthroughBaseBP: number;
  readonly probabilityScaleBP: number;
  readonly maxAwakenedBeings: number;
  readonly maxAwakenedPerCharacter: number;
  readonly monthlyAchievementCap: number;
  readonly decayStartMonths: number;
  readonly endMonths: number;
}

export interface M7BreakthroughArtifactCapabilityContent {
  readonly blueprintId: string;
  readonly capability: M7ArtifactCapability;
}

export interface M7BreakthroughCharacterView {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
}

/**
 * Read-only projection of one `civics.knowledge` entry (`knowledge-12` carrier
 * fact). The status values mirror the frozen civics knowledge statuses; this
 * module never imports civics modules (state is injected).
 */
export interface M7BreakthroughKnowledgeView {
  readonly knowledgeId: string;
  readonly status: 'known' | 'unknown' | 'lost';
  readonly carrierIds: readonly string[];
}

export interface M7BreakthroughPathInput {
  readonly characterId: string;
  readonly rules: M7BreakthroughRuleConfig;
  readonly characters: readonly M7BreakthroughCharacterView[];
  readonly awakened: readonly M7SupernaturalAwakenedView[];
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly pacts: readonly M7SupernaturalPactView[];
  readonly knowledge: readonly M7BreakthroughKnowledgeView[];
  readonly artifactBlueprints: readonly M7BreakthroughArtifactCapabilityContent[];
}

export interface M7BreakthroughPathEvaluation {
  readonly characterId: string;
  readonly living: boolean;
  /** First lifetime record (any status, exact `characterId` match) or null. */
  readonly existingBreakthroughId: string | null;
  /** Every satisfied path in the frozen table order (empty when blocked). */
  readonly satisfiedPathIds: readonly string[];
  /** First satisfied path in the frozen table order, or null. */
  readonly eligiblePathId: string | null;
}

export interface M7BreakthroughMonthlyInput {
  readonly monthIndex: number;
  readonly rules: M7BreakthroughRuleConfig;
  readonly awakened: readonly M7SupernaturalAwakenedView[];
  readonly nextBreakthroughSerial: number;
  readonly characters: readonly M7BreakthroughCharacterView[];
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly pacts: readonly M7SupernaturalPactView[];
  readonly knowledge: readonly M7BreakthroughKnowledgeView[];
  readonly artifactBlueprints: readonly M7BreakthroughArtifactCapabilityContent[];
  readonly rng: M7BreakthroughRngSource;
}

export interface M7BreakthroughAchievement {
  readonly breakthroughId: string;
  readonly characterId: string;
  readonly pathId: string;
}

export interface M7BreakthroughEventParticipant {
  readonly kind: 'breakthrough' | 'character';
  readonly id: string;
}

export type M7BreakthroughEventDraft =
  | {
      readonly type: 'breakthrough_achieved';
      readonly participants: readonly M7BreakthroughEventParticipant[];
      readonly payload: {
        readonly breakthroughId: string;
        readonly characterId: string;
        readonly pathId: string;
        readonly achievedMonthIndex: number;
      };
    }
  | {
      readonly type: 'breakthrough_weakened';
      readonly participants: readonly M7BreakthroughEventParticipant[];
      readonly payload: {
        readonly breakthroughId: string;
        readonly characterId: string;
        readonly wearMonths: number;
        readonly effectiveTierBP: 0;
      };
    }
  | {
      readonly type: 'breakthrough_ended';
      readonly participants: readonly M7BreakthroughEventParticipant[];
      readonly payload: {
        readonly breakthroughId: string;
        readonly characterId: string;
        readonly reason: M7AwakenedEndReason;
        readonly endedMonthIndex: number;
      };
    };

export interface M7BreakthroughMonthlyResult {
  readonly patch: {
    readonly awakened: readonly M7SupernaturalAwakenedView[];
    readonly nextBreakthroughSerial: number;
  };
  readonly events: readonly M7BreakthroughEventDraft[];
  readonly achieved: M7BreakthroughAchievement | null;
}

function capabilityMapOf(
  entries: readonly M7BreakthroughArtifactCapabilityContent[],
): Map<string, M7ArtifactCapability> {
  const map = new Map<string, M7ArtifactCapability>();
  for (const entry of entries) map.set(entry.blueprintId, entry.capability);
  return map;
}

function capabilityOf(map: ReadonlyMap<string, M7ArtifactCapability>, blueprintId: string): M7ArtifactCapability {
  const capability = map.get(blueprintId);
  if (capability === undefined) throw new Error(`Unknown M7 artifact blueprint: ${blueprintId}`);
  return capability;
}

function sortByBreakthroughId(
  records: readonly M7SupernaturalAwakenedView[],
): M7SupernaturalAwakenedView[] {
  return [...records].sort((left, right) => compareStableIds(left.breakthroughId, right.breakthroughId));
}

function existingRecordFor(
  awakened: readonly M7SupernaturalAwakenedView[],
  characterId: string,
  maxPerCharacter: number,
): M7SupernaturalAwakenedView | null {
  const matches = sortByBreakthroughId(awakened.filter((record) => record.characterId === characterId));
  return matches.length >= maxPerCharacter ? (matches[0] ?? null) : null;
}

function isPrerequisiteSatisfied(
  prerequisite: M7BreakthroughPathPrerequisite,
  input: M7BreakthroughPathInput,
  characterId: string,
  capabilityByBlueprint: ReadonlyMap<string, M7ArtifactCapability>,
): boolean {
  if (prerequisite.kind === 'holds_artifact_capability') {
    return input.artifacts.some((artifact) => artifact.status === 'intact'
      && artifact.holder.kind === 'character'
      && artifact.holder.id === characterId
      && capabilityOf(capabilityByBlueprint, artifact.blueprintId) === prerequisite.capability);
  }
  if (prerequisite.kind === 'active_pact_partner') {
    return input.pacts.some((pact) => pact.kind === prerequisite.pactKind
      && pact.partnerCharacterId === characterId);
  }
  return input.knowledge.some((entry) => entry.knowledgeId === prerequisite.knowledgeId
    && entry.status === 'known'
    && entry.carrierIds.includes(characterId));
}

function evaluatePathWithLookup(
  input: M7BreakthroughPathInput,
  capabilityByBlueprint: ReadonlyMap<string, M7ArtifactCapability>,
): M7BreakthroughPathEvaluation {
  const living = input.characters.some((character) =>
    character.characterId === input.characterId && character.status === 'living');
  const existing = existingRecordFor(input.awakened, input.characterId, input.rules.maxAwakenedPerCharacter);
  const satisfiedPathIds: string[] = [];
  if (living && existing === null) {
    for (const path of input.rules.paths) {
      if (isPrerequisiteSatisfied(path.prerequisite, input, input.characterId, capabilityByBlueprint)) {
        satisfiedPathIds.push(path.pathId);
      }
    }
  }
  return {
    characterId: input.characterId,
    living,
    existingBreakthroughId: existing?.breakthroughId ?? null,
    satisfiedPathIds,
    eligiblePathId: satisfiedPathIds[0] ?? null,
  };
}

/** Evaluates one character against the three frozen paths (first satisfied wins). */
export function evaluateBreakthroughPath(input: M7BreakthroughPathInput): M7BreakthroughPathEvaluation {
  return evaluatePathWithLookup(input, capabilityMapOf(input.artifactBlueprints));
}

function participantsOf(
  breakthroughId: string,
  characterId: string,
): readonly M7BreakthroughEventParticipant[] {
  // Canonical participant order: kind ascending ('breakthrough' < 'character') then id.
  return [
    { kind: 'breakthrough', id: breakthroughId },
    { kind: 'character', id: characterId },
  ];
}

function achievedEvent(
  breakthroughId: string,
  characterId: string,
  pathId: string,
  achievedMonthIndex: number,
): M7BreakthroughEventDraft {
  return {
    type: 'breakthrough_achieved',
    participants: participantsOf(breakthroughId, characterId),
    payload: { breakthroughId, characterId, pathId, achievedMonthIndex },
  };
}

function weakenedEvent(
  breakthroughId: string,
  characterId: string,
  wearMonths: number,
): M7BreakthroughEventDraft {
  return {
    type: 'breakthrough_weakened',
    participants: participantsOf(breakthroughId, characterId),
    payload: { breakthroughId, characterId, wearMonths, effectiveTierBP: 0 },
  };
}

function endedEvent(
  breakthroughId: string,
  characterId: string,
  reason: M7AwakenedEndReason,
  endedMonthIndex: number,
): M7BreakthroughEventDraft {
  return {
    type: 'breakthrough_ended',
    participants: participantsOf(breakthroughId, characterId),
    payload: { breakthroughId, characterId, reason, endedMonthIndex },
  };
}

/**
 * Resolves the M7-5 `breakthrough_monthly` stage (design §5.2, §3.7).
 *
 * Frozen order: (1) existing active records by `breakthroughId` ascending get
 * `wearMonths += 1`; at `endMonths` they end with `aged`, at exactly
 * `decayStartMonths` a `breakthrough_weakened` is emitted, and a record whose
 * character is not living any more is ended with `deceased` in the same month.
 * (2) New achievements are only evaluated when the world holds fewer than
 * `maxAwakenedBeings` lifetime records and no record was achieved this month:
 * living candidates are tried by `characterId` ascending, the first satisfied
 * path is used, and each eligible candidate takes one `m7_breakthrough` draw
 * (`roll < breakthroughBaseBP` succeeds); the first success stops the month.
 * New records start at `wearMonths: 0` and are not decayed in their own month.
 */
export function resolveBreakthroughMonthly(
  input: M7BreakthroughMonthlyInput,
): M7BreakthroughMonthlyResult {
  const { monthIndex, rules } = input;
  const capabilityByBlueprint = capabilityMapOf(input.artifactBlueprints);
  const characterById = new Map(input.characters.map((character) => [character.characterId, character]));
  const events: M7BreakthroughEventDraft[] = [];
  const processed: M7SupernaturalAwakenedView[] = [];
  let achievedThisMonth = false;

  for (const record of sortByBreakthroughId(input.awakened)) {
    if (record.achievedMonthIndex === monthIndex) achievedThisMonth = true;
    if (record.status !== 'active') {
      processed.push(record);
      continue;
    }
    const wearMonths = record.wearMonths + 1;
    const living = characterById.get(record.characterId)?.status === 'living';
    if (wearMonths >= rules.endMonths) {
      processed.push({
        ...record,
        wearMonths,
        status: 'ended',
        endedMonthIndex: monthIndex,
        endReason: 'aged',
      });
      events.push(endedEvent(record.breakthroughId, record.characterId, 'aged', monthIndex));
      continue;
    }
    if (wearMonths === rules.decayStartMonths) {
      events.push(weakenedEvent(record.breakthroughId, record.characterId, wearMonths));
    }
    if (!living) {
      processed.push({
        ...record,
        wearMonths,
        status: 'ended',
        endedMonthIndex: monthIndex,
        endReason: 'deceased',
      });
      events.push(endedEvent(record.breakthroughId, record.characterId, 'deceased', monthIndex));
      continue;
    }
    processed.push({ ...record, wearMonths });
  }

  let nextBreakthroughSerial = input.nextBreakthroughSerial;
  let achieved: M7BreakthroughAchievement | null = null;
  let achievements = 0;

  if (!achievedThisMonth) {
    const candidateIds = [...new Set(input.characters
      .filter((character) => character.status === 'living')
      .map((character) => character.characterId))].sort(compareStableIds);

    for (const characterId of candidateIds) {
      if (achievements >= rules.monthlyAchievementCap) break;
      if (processed.length >= rules.maxAwakenedBeings) break;
      const evaluation = evaluatePathWithLookup({
        characterId,
        rules,
        characters: input.characters,
        awakened: processed,
        artifacts: input.artifacts,
        pacts: input.pacts,
        knowledge: input.knowledge,
        artifactBlueprints: input.artifactBlueprints,
      }, capabilityByBlueprint);
      if (evaluation.eligiblePathId === null) continue;
      const roll = input.rng.nextInt(M7_RNG_STREAMS.breakthrough, rules.probabilityScaleBP);
      if (roll >= rules.breakthroughBaseBP) continue;
      const breakthroughId = formatSequenceId('breakthrough', nextBreakthroughSerial);
      nextBreakthroughSerial += 1;
      const record: M7SupernaturalAwakenedView = {
        breakthroughId,
        characterId,
        pathId: evaluation.eligiblePathId,
        tier: 1,
        achievedMonthIndex: monthIndex,
        wearMonths: 0,
        status: 'active',
        endedMonthIndex: null,
        endReason: null,
      };
      processed.push(record);
      events.push(achievedEvent(breakthroughId, characterId, evaluation.eligiblePathId, monthIndex));
      achieved = { breakthroughId, characterId, pathId: evaluation.eligiblePathId };
      achievements += 1;
    }
  }

  return {
    patch: {
      awakened: sortByBreakthroughId(processed),
      nextBreakthroughSerial,
    },
    events,
    achieved,
  };
}
