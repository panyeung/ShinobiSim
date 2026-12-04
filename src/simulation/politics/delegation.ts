import type { M3RejectionCode } from '../core/commands';
import { MAX_MONTH_INDEX } from '../core/clock';
import { compareStableIds, deriveStableId } from '../core/ids';
import {
  authorizePoliticsCommand,
  isDelegationActive,
  officeScopedPermissions,
} from './authority';
import { delegationGrantEvent, delegationRevokedEvent } from './events';
import type {
  PoliticsActorId,
  PoliticsCharacter,
  PoliticsDelegation,
  PoliticsDelegationGrantedEvent,
  PoliticsDelegationRevokedEvent,
  PoliticsState,
} from './types';

const M3_MAX_ACTIVE_DELEGATIONS = 64;
const PERMISSION_PATTERN = /^(?:account\.spend|contract\.issue):[a-z][a-z0-9:-]{0,63}$/;

export interface SetPoliticsDelegationInput {
  readonly politics: PoliticsState;
  readonly characters: readonly PoliticsCharacter[];
  readonly monthIndex: number;
  readonly actingCharacterId: PoliticsActorId;
  readonly officeId: string;
  readonly delegateId: PoliticsActorId;
  readonly permissions: readonly string[];
  readonly expiresMonthIndex: number | null;
}

export type PoliticsDelegationGrantResult =
  | {
    readonly ok: true;
    readonly politics: PoliticsState;
    readonly events: readonly (PoliticsDelegationGrantedEvent | PoliticsDelegationRevokedEvent)[];
  }
  | { readonly ok: false; readonly code: M3RejectionCode };

export interface RevokePoliticsDelegationInput {
  readonly politics: PoliticsState;
  readonly characters: readonly PoliticsCharacter[];
  readonly monthIndex: number;
  readonly actingCharacterId: PoliticsActorId;
  readonly delegationId: string;
}

export type PoliticsDelegationRevokeResult =
  | {
    readonly ok: true;
    readonly politics: PoliticsState;
    readonly events: readonly [PoliticsDelegationRevokedEvent];
  }
  | { readonly ok: false; readonly code: M3RejectionCode };

/** Returns sorted unique permissions, or null for a malformed command payload. */
function normalizePermissions(permissions: readonly string[]): string[] | null {
  if (permissions.length === 0 || permissions.length > 2) return null;
  if (permissions.some((permission) => !PERMISSION_PATTERN.test(permission))) return null;
  const sorted = [...permissions].sort(compareStableIds);
  if (new Set(sorted).size !== sorted.length) return null;
  if (sorted.some((permission, index) => permission !== permissions[index])) return null;
  return sorted;
}

/**
 * Creates or replaces the one delegation for `(officeId, delegateId)`. The
 * permission set must be a same-settlement subset of the grantor's current
 * authority, and a new pair may not make the active count exceed 64.
 */
export function setPoliticsDelegation(input: SetPoliticsDelegationInput): PoliticsDelegationGrantResult {
  const authorization = authorizePoliticsCommand({
    politics: input.politics,
    characters: input.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return authorization;

  const office = input.politics.offices.find((candidate) => candidate.officeId === input.officeId);
  if (!office || office.holderId !== input.actingCharacterId) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }
  const delegate = input.characters.find((character) => character.characterId === input.delegateId);
  if (!delegate) return { ok: false, code: 'UNKNOWN_CHARACTER' };
  if (delegate.status !== 'living') return { ok: false, code: 'CHARACTER_DECEASED' };
  if (delegate.characterId === input.actingCharacterId) return { ok: false, code: 'ACTORS_NOT_DISTINCT' };
  if (input.expiresMonthIndex !== null && (!Number.isSafeInteger(input.expiresMonthIndex)
    || input.expiresMonthIndex < input.monthIndex
    || input.expiresMonthIndex > MAX_MONTH_INDEX)) {
    return { ok: false, code: 'INVALID_COMMAND' };
  }

  const permissions = normalizePermissions(input.permissions);
  if (permissions === null) return { ok: false, code: 'INVALID_COMMAND' };
  const scope = new Set(officeScopedPermissions(office));
  if (permissions.some((permission) =>
    !scope.has(permission) || !authorization.authority.permissions.includes(permission))) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }

  const existingIndex = input.politics.delegations.findIndex((delegation) =>
    delegation.officeId === input.officeId && delegation.delegateId === input.delegateId);
  const activeCount = input.politics.delegations
    .filter((delegation) => isDelegationActive(delegation, input.monthIndex)).length;
  if (existingIndex < 0
    && (activeCount >= M3_MAX_ACTIVE_DELEGATIONS
      || input.politics.delegations.length >= M3_MAX_ACTIVE_DELEGATIONS)) {
    return { ok: false, code: 'ACTIVE_DELEGATION_CAP' };
  }

  const delegation: PoliticsDelegation = {
    delegationId: existingIndex >= 0
      ? input.politics.delegations[existingIndex]!.delegationId
      : deriveStableId('delegation', `${input.officeId}|${input.delegateId}`),
    officeId: input.officeId,
    grantorId: input.actingCharacterId,
    delegateId: input.delegateId,
    permissions,
    expiresMonthIndex: input.expiresMonthIndex,
  };
  const politics = structuredClone(input.politics);
  const previous = existingIndex >= 0 ? politics.delegations[existingIndex]! : null;
  if (existingIndex >= 0) politics.delegations[existingIndex] = delegation;
  else politics.delegations.push(delegation);
  const events = previous === null
    ? [delegationGrantEvent(delegation)]
    : [delegationRevokedEvent(previous, 'explicit'), delegationGrantEvent(delegation)];
  return { ok: true, politics, events };
}

/** Revokes one delegation for the grantor while it still holds its office. */
export function revokePoliticsDelegation(input: RevokePoliticsDelegationInput): PoliticsDelegationRevokeResult {
  const authorization = authorizePoliticsCommand({
    politics: input.politics,
    characters: input.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return authorization;

  const delegation = input.politics.delegations
    .find((candidate) => candidate.delegationId === input.delegationId);
  if (!delegation) return { ok: false, code: 'INVALID_COMMAND' };
  if (delegation.grantorId !== input.actingCharacterId) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  const office = input.politics.offices.find((candidate) => candidate.officeId === delegation.officeId);
  if (!office || office.holderId !== delegation.grantorId) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }

  const politics = structuredClone(input.politics);
  politics.delegations = politics.delegations
    .filter((candidate) => candidate.delegationId !== delegation.delegationId);
  return { ok: true, politics, events: [delegationRevokedEvent(delegation, 'explicit')] };
}
