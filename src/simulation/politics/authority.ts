import { compareStableIds } from '../core/ids';
import type {
  PoliticsActorId,
  PoliticsAuthority,
  PoliticsCharacter,
  PoliticsDelegation,
  PoliticsState,
} from './types';

export type PoliticsAuthorizationMode = 'public' | 'monthly';

export type PoliticsAuthorizationResult =
  | { readonly ok: true; readonly authority: PoliticsAuthority }
  | { readonly ok: false; readonly code: 'CONTROLLED_ACTOR_MISMATCH' | 'OFFICE_PERMISSION_DENIED' };

/** The two settlement-scoped permissions an authority office carries. */
export function officeScopedPermissions(office: { readonly settlementId: string }): readonly string[] {
  return [
    `account.spend:${office.settlementId}`,
    `contract.issue:${office.settlementId}`,
  ].sort(compareStableIds);
}

/** Expiry is inclusive through its named month and unusable from the next month. */
export function isDelegationActive(
  delegation: Pick<PoliticsDelegation, 'expiresMonthIndex'>,
  monthIndex: number,
): boolean {
  return delegation.expiresMonthIndex === null || delegation.expiresMonthIndex >= monthIndex;
}

export interface PoliticsAuthorityInput {
  readonly politics: PoliticsState;
  readonly characters: readonly PoliticsCharacter[];
  readonly characterId: PoliticsActorId;
  readonly monthIndex: number;
}

/**
 * Derives current authority from living status, held offices and delegations
 * whose grantor still holds the source office. Inspection focus and the world
 * controller are deliberately absent from this input.
 */
export function derivePoliticsAuthority(input: PoliticsAuthorityInput): PoliticsAuthority {
  const characterById = new Map(input.characters.map((character) => [character.characterId, character]));
  const living = characterById.get(input.characterId)?.status === 'living';
  const controlled = input.politics.controlledCharacterId === input.characterId;
  const officeById = new Map(input.politics.offices.map((office) => [office.officeId, office]));
  const officeIds = input.politics.offices
    .filter((office) => office.holderId === input.characterId)
    .map((office) => office.officeId)
    .sort(compareStableIds);

  const permissions = new Set<string>();
  if (living) {
    for (const officeId of officeIds) {
      const office = officeById.get(officeId);
      if (office) for (const permission of officeScopedPermissions(office)) permissions.add(permission);
    }
  }

  const delegationIds: string[] = [];
  if (living) {
    for (const delegation of input.politics.delegations) {
      if (delegation.delegateId !== input.characterId) continue;
      if (!isDelegationActive(delegation, input.monthIndex)) continue;
      const office = officeById.get(delegation.officeId);
      if (!office || office.holderId !== delegation.grantorId) continue;
      if (characterById.get(delegation.grantorId)?.status !== 'living') continue;
      delegationIds.push(delegation.delegationId);
      for (const permission of delegation.permissions) permissions.add(permission);
    }
  }

  return {
    characterId: input.characterId,
    living,
    controlled,
    officeIds,
    delegationIds: delegationIds.sort(compareStableIds),
    permissions: [...permissions].sort(compareStableIds),
  };
}

export interface PoliticsAuthorizationInput extends Omit<PoliticsAuthorityInput, 'characterId'> {
  readonly actingCharacterId: PoliticsActorId;
  readonly mode: PoliticsAuthorizationMode;
  readonly requiredPermission?: string;
}

/**
 * Public commands require the living controlled character. Monthly NPC actions
 * use the acting character's own current office or delegated authority.
 */
export function authorizePoliticsCommand(input: PoliticsAuthorizationInput): PoliticsAuthorizationResult {
  const authority = derivePoliticsAuthority({
    politics: input.politics,
    characters: input.characters,
    characterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
  });

  if (input.mode === 'public' && (!authority.living || !authority.controlled)) {
    return { ok: false, code: 'CONTROLLED_ACTOR_MISMATCH' };
  }
  if (!authority.living) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  if (input.requiredPermission !== undefined && !authority.permissions.includes(input.requiredPermission)) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }
  return { ok: true, authority };
}
