import { compareStableIds } from '../core/ids';
import {
  controlledCharacterChangedEvent,
  delegationRevokedEvent,
  officeFilledEvent,
  officeVacatedEvent,
} from './events';
import { selectPoliticsSuccessionHeir } from './succession';
import type {
  PoliticsActorId,
  PoliticsCharacter,
  PoliticsCompletedTeaching,
  PoliticsEventDraft,
  PoliticsParentage,
  PoliticsState,
} from './types';

export { selectPoliticsSuccessionHeir } from './succession';

/** Exact politics-monthly subtotal: 64 revocations + 6 vacancies + 6 fills + 1 control change. */
export const M3_POLITICS_MONTHLY_EVENT_CAP = 77;

export type PoliticsMonthlyBudgetResult =
  | { readonly ok: true; readonly count: number }
  | { readonly ok: false; readonly code: 'MONTH_EVENT_BUDGET_EXCEEDED' };

export interface PoliticsMonthlyInput {
  readonly politics: PoliticsState;
  readonly characters: readonly PoliticsCharacter[];
  readonly parentage: readonly PoliticsParentage[];
  readonly completedTeachings: readonly PoliticsCompletedTeaching[];
  readonly monthIndex: number;
  /** Characters that died or were removed in this month's mortality/removal pass. */
  readonly affectedCharacterIds: readonly PoliticsActorId[];
}

export type PoliticsMonthlyResult =
  | {
    readonly ok: true;
    readonly politics: PoliticsState;
    readonly events: readonly PoliticsEventDraft[];
  }
  | { readonly ok: false; readonly code: 'MONTH_EVENT_BUDGET_EXCEEDED' };

export function checkPoliticsMonthlyEventBudget(
  events: readonly PoliticsEventDraft[],
): PoliticsMonthlyBudgetResult {
  const count = events.filter((event) => event.budgetClass === 'politics_monthly').length;
  return count <= M3_POLITICS_MONTHLY_EVENT_CAP
    ? { ok: true, count }
    : { ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' };
}

/**
 * Phase-5 politics cleanup after mortality or removal: clear affected office
 * holders, revoke affected and expired delegations, then fill the vacancies in
 * ascending office-ID order while recomputing eligibility after each fill.
 * Control succession uses the same M2 ranking and ignores inspection focus.
 */
export function resolvePoliticsMonth(input: PoliticsMonthlyInput): PoliticsMonthlyResult {
  const politics = structuredClone(input.politics);
  const affected = new Set(input.affectedCharacterIds);
  const characterById = new Map(input.characters.map((character) => [character.characterId, character]));
  const isLiving = (characterId: PoliticsActorId): boolean =>
    characterById.get(characterId)?.status === 'living' && !affected.has(characterId);
  const events: PoliticsEventDraft[] = [];

  const vacated: { officeId: string; previousHolderId: PoliticsActorId }[] = [];
  for (const office of [...politics.offices].sort((left, right) => compareStableIds(left.officeId, right.officeId))) {
    const holderId = office.holderId;
    if (holderId === null) continue;
    if (!affected.has(holderId) && characterById.get(holderId)?.status === 'living') continue;
    office.holderId = null;
    vacated.push({ officeId: office.officeId, previousHolderId: holderId });
    events.push(officeVacatedEvent(office.officeId, holderId));
  }

  const revokedIds = new Set<string>();
  const deathRevocations = politics.delegations
    .filter((delegation) => !revokedIds.has(delegation.delegationId))
    .filter((delegation) => !isLiving(delegation.grantorId) || !isLiving(delegation.delegateId))
    .sort((left, right) => compareStableIds(left.delegationId, right.delegationId));
  for (const delegation of deathRevocations) {
    revokedIds.add(delegation.delegationId);
    events.push(delegationRevokedEvent(delegation, 'death'));
  }
  politics.delegations = politics.delegations
    .filter((delegation) => !revokedIds.has(delegation.delegationId));

  const expiredDelegations = politics.delegations
    .filter((delegation) => delegation.expiresMonthIndex !== null
      && delegation.expiresMonthIndex < input.monthIndex)
    .sort((left, right) => compareStableIds(left.delegationId, right.delegationId));
  for (const delegation of expiredDelegations) {
    revokedIds.add(delegation.delegationId);
    events.push(delegationRevokedEvent(delegation, 'expiry'));
  }
  politics.delegations = politics.delegations
    .filter((delegation) => !revokedIds.has(delegation.delegationId));

  for (const { officeId, previousHolderId } of vacated) {
    const office = politics.offices.find((candidate) => candidate.officeId === officeId)!;
    const heir = selectPoliticsSuccessionHeir({
      characters: input.characters,
      parentage: input.parentage,
      completedTeachings: input.completedTeachings,
      relativeToId: previousHolderId,
      excludedCharacterIds: affected,
      isEligible: (characterId) => !politics.offices.some((candidate) =>
        candidate.mutuallyExclusiveGroupId === office.mutuallyExclusiveGroupId
        && candidate.holderId === characterId),
    });
    if (heir === null) continue;
    office.holderId = heir;
    activateOfficeMembership(politics, officeId, heir);
    events.push(officeFilledEvent(officeId, heir));
  }

  const controlledCharacterId = politics.controlledCharacterId;
  if (controlledCharacterId !== null && !isLiving(controlledCharacterId)) {
    const heir = selectPoliticsSuccessionHeir({
      characters: input.characters,
      parentage: input.parentage,
      completedTeachings: input.completedTeachings,
      relativeToId: controlledCharacterId,
      excludedCharacterIds: affected,
    });
    politics.controlledCharacterId = heir;
    events.push(controlledCharacterChangedEvent(controlledCharacterId, heir));
  }

  const budget = checkPoliticsMonthlyEventBudget(events);
  if (!budget.ok) return budget;
  return { ok: true, politics, events };
}

function activateOfficeMembership(
  politics: PoliticsState,
  officeId: string,
  characterId: PoliticsActorId,
): void {
  const existing = politics.memberships
    .find((membership) => membership.officeId === officeId && membership.characterId === characterId);
  if (existing) {
    existing.status = 'active';
    return;
  }
  politics.memberships.push({ officeId, characterId, status: 'active' });
}
