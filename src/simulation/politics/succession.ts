import { compareStableIds } from '../core/ids';
import type {
  PoliticsActorId,
  PoliticsCharacter,
  PoliticsCompletedTeaching,
  PoliticsParentage,
} from './types';

const HEIR_TIERS = { descendant: 0, blood: 1, social: 2, disciple: 3 } as const;

export type PoliticsSuccessionTier = keyof typeof HEIR_TIERS;

export interface PoliticsSuccessionCandidate {
  readonly characterId: PoliticsActorId;
  readonly tier: PoliticsSuccessionTier;
  readonly distance: number;
  readonly birthMonthIndex: number;
}

function compareSuccessionCandidates(left: PoliticsSuccessionCandidate, right: PoliticsSuccessionCandidate): number {
  return HEIR_TIERS[left.tier] - HEIR_TIERS[right.tier]
    || left.distance - right.distance
    || left.birthMonthIndex - right.birthMonthIndex
    || compareStableIds(left.characterId, right.characterId);
}

export interface PoliticsSuccessionInput {
  readonly characters: readonly PoliticsCharacter[];
  readonly parentage: readonly PoliticsParentage[];
  readonly completedTeachings: readonly PoliticsCompletedTeaching[];
  readonly relativeToId: PoliticsActorId;
  readonly excludedCharacterIds: ReadonlySet<PoliticsActorId>;
  readonly isEligible?: (characterId: PoliticsActorId) => boolean;
}

/**
 * The frozen M2 succession ranking, relative to a former holder: biological
 * descendants, other blood relatives, social children, then disciples, with
 * shortest parentage distance, oldest birth month and stable character ID as
 * tie-breakers. Callers add office-specific eligibility filters.
 */
export function rankPoliticsSuccessionHeirs(input: PoliticsSuccessionInput): readonly PoliticsSuccessionCandidate[] {
  const characterById = new Map(input.characters.map((character) => [character.characterId, character]));
  const isAvailable = (characterId: PoliticsActorId): boolean => {
    if (characterId === input.relativeToId || input.excludedCharacterIds.has(characterId)) return false;
    if (characterById.get(characterId)?.status !== 'living') return false;
    return input.isEligible === undefined || input.isEligible(characterId);
  };
  const best = new Map<PoliticsActorId, PoliticsSuccessionCandidate>();
  const consider = (characterId: PoliticsActorId, tier: PoliticsSuccessionTier, distance: number): void => {
    if (!isAvailable(characterId)) return;
    const character = characterById.get(characterId)!;
    const candidate: PoliticsSuccessionCandidate = {
      characterId,
      tier,
      distance,
      birthMonthIndex: character.birthMonthIndex,
    };
    const existing = best.get(characterId);
    if (!existing || compareSuccessionCandidates(candidate, existing) < 0) best.set(characterId, candidate);
  };

  const descendants = descendantDistances(input.parentage, input.relativeToId);
  for (const [characterId, distance] of descendants) {
    consider(characterId, 'descendant', distance);
  }
  for (const [characterId, distance] of bloodRelativeDistances(input.parentage, input.relativeToId)) {
    if (descendants.has(characterId)) continue;
    consider(characterId, 'blood', distance);
  }
  for (const record of input.parentage) {
    if (record.socialParentIds.includes(input.relativeToId)) {
      consider(record.childId, 'social', 1);
    }
  }
  for (const learnerId of discipleIds(input.completedTeachings, input.relativeToId)) {
    consider(learnerId, 'disciple', 0);
  }

  return [...best.values()].sort(compareSuccessionCandidates);
}

export function selectPoliticsSuccessionHeir(input: PoliticsSuccessionInput): PoliticsActorId | null {
  return rankPoliticsSuccessionHeirs(input)[0]?.characterId ?? null;
}

/** Shortest directed biological child-to-descendant edge counts. */
function descendantDistances(
  parentage: readonly PoliticsParentage[],
  ancestorId: PoliticsActorId,
): Map<PoliticsActorId, number> {
  const childrenByParent = new Map<PoliticsActorId, PoliticsActorId[]>();
  for (const record of parentage) {
    for (const parentId of record.biologicalParentIds) {
      const children = childrenByParent.get(parentId) ?? [];
      children.push(record.childId);
      childrenByParent.set(parentId, children);
    }
  }
  const distances = new Map<PoliticsActorId, number>();
  let frontier = childrenByParent.get(ancestorId) ?? [];
  let distance = 1;
  while (frontier.length > 0) {
    const next: PoliticsActorId[] = [];
    for (const childId of frontier) {
      if (childId === ancestorId || distances.has(childId)) continue;
      distances.set(childId, distance);
      next.push(...(childrenByParent.get(childId) ?? []));
    }
    frontier = next;
    distance += 1;
  }
  return distances;
}

/** Shortest undirected biological parent-child edge counts, excluding the origin. */
function bloodRelativeDistances(
  parentage: readonly PoliticsParentage[],
  originId: PoliticsActorId,
): Map<PoliticsActorId, number> {
  const neighbours = new Map<PoliticsActorId, PoliticsActorId[]>();
  const link = (left: PoliticsActorId, right: PoliticsActorId): void => {
    const adjacent = neighbours.get(left) ?? [];
    adjacent.push(right);
    neighbours.set(left, adjacent);
  };
  for (const record of parentage) {
    for (const parentId of record.biologicalParentIds) {
      link(record.childId, parentId);
      link(parentId, record.childId);
    }
  }
  const distances = new Map<PoliticsActorId, number>();
  let frontier = neighbours.get(originId) ?? [];
  let distance = 1;
  while (frontier.length > 0) {
    const next: PoliticsActorId[] = [];
    for (const characterId of frontier) {
      if (characterId === originId || distances.has(characterId)) continue;
      distances.set(characterId, distance);
      next.push(...(neighbours.get(characterId) ?? []));
    }
    frontier = next;
    distance += 1;
  }
  return distances;
}

function discipleIds(
  completedTeachings: readonly PoliticsCompletedTeaching[],
  teacherId: PoliticsActorId,
): PoliticsActorId[] {
  const learners = new Set<PoliticsActorId>();
  for (const record of completedTeachings) {
    if (record.teacherId !== teacherId) continue;
    if (record.learnerId !== teacherId) learners.add(record.learnerId);
  }
  return [...learners].sort(compareStableIds);
}
