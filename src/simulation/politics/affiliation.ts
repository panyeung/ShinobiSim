import { deriveM3BirthAffiliation, type M3BirthAffiliation } from '../core/m3Rules';
import { compareStableIds } from '../core/ids';
import type { PoliticsActorId, PoliticsCharacter, PoliticsState } from './types';

export interface ApplyNewbornAffiliationInput {
  readonly politics: PoliticsState;
  readonly characterId: PoliticsActorId;
  readonly biologicalParentIds: readonly PoliticsActorId[];
  readonly socialParentIds: readonly PoliticsActorId[];
  /** Staged parent records, at least the deduplicated biological and social parents. */
  readonly parents: readonly PoliticsCharacter[];
}

export interface NewbornAffiliationResult {
  readonly politics: PoliticsState;
  /** The frozen shared-contract selection and inherited facts for the birth bundle. */
  readonly affiliation: M3BirthAffiliation;
}

/**
 * Applies the frozen newborn-affiliation rule to the politics slice: select the
 * lowest stable-ID living biological or social parent, then copy only that
 * parent's active settlement-authority memberships and active clan. There is no
 * fallback to another parent, and membership alone grants no office permission.
 */
export function applyNewbornAffiliation(input: ApplyNewbornAffiliationInput): NewbornAffiliationResult {
  const affiliation = deriveM3BirthAffiliation({
    biologicalParentIds: input.biologicalParentIds,
    socialParentIds: input.socialParentIds,
    parents: input.parents.map((parent) => ({ characterId: parent.characterId, status: parent.status })),
    clanMemberships: input.politics.clanMemberships,
    memberships: input.politics.memberships,
  });
  if (affiliation.affiliationParentId === null) {
    return { politics: input.politics, affiliation };
  }

  const politics = structuredClone(input.politics);
  const knownOfficeIds = new Set(politics.offices.map((office) => office.officeId));
  const inheritedOfficeIds = [...new Set(affiliation.inheritedOfficeMembershipOfficeIds)]
    .filter((officeId) => knownOfficeIds.has(officeId))
    .sort(compareStableIds);

  for (const officeId of inheritedOfficeIds) {
    const existing = politics.memberships.find((membership) =>
      membership.officeId === officeId && membership.characterId === input.characterId);
    if (existing) existing.status = 'active';
    else politics.memberships.push({ officeId, characterId: input.characterId, status: 'active' });
  }

  const inheritedClanId = affiliation.inheritedClanId;
  if (inheritedClanId !== null && politics.clans.some((clan) => clan.clanId === inheritedClanId)) {
    for (const membership of politics.clanMemberships) {
      if (membership.characterId === input.characterId
        && membership.clanId !== inheritedClanId
        && membership.status === 'active') {
        membership.status = 'inactive';
      }
    }
    const existing = politics.clanMemberships.find((membership) =>
      membership.clanId === inheritedClanId && membership.characterId === input.characterId);
    if (existing) existing.status = 'active';
    else politics.clanMemberships.push({
      clanId: inheritedClanId,
      characterId: input.characterId,
      status: 'active',
    });
  }

  return { politics, affiliation };
}
