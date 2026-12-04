import { compareStableIds } from '../core/ids';
import type { M3EntityRef } from '../core/types';
import type {
  PoliticsActorId,
  PoliticsControlledCharacterChangedEvent,
  PoliticsDelegation,
  PoliticsDelegationGrantedEvent,
  PoliticsDelegationPayload,
  PoliticsDelegationRevokedEvent,
  PoliticsOfficeFilledEvent,
  PoliticsOfficeVacatedEvent,
} from './types';

/** Stable, de-duplicated entity references for an M3 event envelope. */
export function politicsParticipants(...refs: readonly M3EntityRef[]): M3EntityRef[] {
  const byKey = new Map<string, M3EntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

export function delegationPayload(delegation: PoliticsDelegation): PoliticsDelegationPayload {
  return {
    delegationId: delegation.delegationId,
    officeId: delegation.officeId,
    grantorId: delegation.grantorId,
    delegateId: delegation.delegateId,
    permissions: [...delegation.permissions],
    expiresMonthIndex: delegation.expiresMonthIndex,
  };
}

function delegationParticipants(delegation: PoliticsDelegation): M3EntityRef[] {
  return politicsParticipants(
    { kind: 'office', id: delegation.officeId },
    { kind: 'character', id: delegation.grantorId },
    { kind: 'character', id: delegation.delegateId },
    { kind: 'delegation', id: delegation.delegationId },
  );
}

export function controlledCharacterChangedEvent(
  previousCharacterId: PoliticsActorId,
  nextCharacterId: PoliticsActorId | null,
): PoliticsControlledCharacterChangedEvent {
  return {
    type: 'controlled_character_changed',
    budgetClass: 'politics_monthly',
    participants: politicsParticipants(
      { kind: 'character', id: previousCharacterId },
      ...(nextCharacterId === null ? [] : [{ kind: 'character' as const, id: nextCharacterId }]),
    ),
    payload: { previousCharacterId, nextCharacterId, reason: 'succession' },
  };
}

export function officeVacatedEvent(
  officeId: string,
  previousHolderId: PoliticsActorId,
): PoliticsOfficeVacatedEvent {
  return {
    type: 'office_vacated',
    budgetClass: 'politics_monthly',
    participants: politicsParticipants(
      { kind: 'office', id: officeId },
      { kind: 'character', id: previousHolderId },
    ),
    payload: { officeId, previousHolderId, reason: 'holder_death' },
  };
}

export function officeFilledEvent(
  officeId: string,
  nextHolderId: PoliticsActorId,
): PoliticsOfficeFilledEvent {
  return {
    type: 'office_filled',
    budgetClass: 'politics_monthly',
    participants: politicsParticipants(
      { kind: 'office', id: officeId },
      { kind: 'character', id: nextHolderId },
    ),
    payload: { officeId, nextHolderId, reason: 'succession' },
  };
}

export function delegationRevokedEvent(
  delegation: PoliticsDelegation,
  reason: 'explicit' | 'death' | 'expiry',
): PoliticsDelegationRevokedEvent {
  return {
    type: 'delegation_revoked',
    budgetClass: reason === 'explicit' ? 'public_command' : 'politics_monthly',
    participants: delegationParticipants(delegation),
    payload: { ...delegationPayload(delegation), reason },
  };
}

export function delegationGrantEvent(delegation: PoliticsDelegation): PoliticsDelegationGrantedEvent {
  return {
    type: 'delegation_granted',
    budgetClass: 'public_command',
    participants: delegationParticipants(delegation),
    payload: delegationPayload(delegation),
  };
}
