import type { M3EntityRef, M3WorldState } from '../core/types';

export type PoliticsState = M3WorldState['politics'];
export type PoliticsOffice = PoliticsState['offices'][number];
export type PoliticsMembership = PoliticsState['memberships'][number];
export type PoliticsClanMembership = PoliticsState['clanMemberships'][number];
export type PoliticsDelegation = PoliticsState['delegations'][number];
export type PoliticsCharacter = Pick<
  M3WorldState['characters'][number],
  'characterId' | 'status' | 'birthMonthIndex'
>;
export type PoliticsParentage = M3WorldState['parentage'][number];
export type PoliticsCompletedTeaching = M3WorldState['completedTeachings'][number];
export type PoliticsActorId = PoliticsCharacter['characterId'];

export interface PoliticsAuthority {
  readonly characterId: PoliticsActorId;
  readonly living: boolean;
  readonly controlled: boolean;
  readonly officeIds: readonly string[];
  readonly delegationIds: readonly string[];
  readonly permissions: readonly string[];
}

export interface PoliticsDelegationPayload {
  readonly delegationId: string;
  readonly officeId: string;
  readonly grantorId: PoliticsActorId;
  readonly delegateId: PoliticsActorId;
  readonly permissions: readonly string[];
  readonly expiresMonthIndex: number | null;
}

export interface PoliticsControlledCharacterChangedEvent {
  readonly type: 'controlled_character_changed';
  readonly budgetClass: 'politics_monthly';
  readonly participants: readonly M3EntityRef[];
  readonly payload: {
    readonly previousCharacterId: PoliticsActorId;
    readonly nextCharacterId: PoliticsActorId | null;
    readonly reason: 'succession';
  };
}

export interface PoliticsOfficeVacatedEvent {
  readonly type: 'office_vacated';
  readonly budgetClass: 'politics_monthly';
  readonly participants: readonly M3EntityRef[];
  readonly payload: {
    readonly officeId: string;
    readonly previousHolderId: PoliticsActorId;
    readonly reason: 'holder_death';
  };
}

export interface PoliticsOfficeFilledEvent {
  readonly type: 'office_filled';
  readonly budgetClass: 'politics_monthly';
  readonly participants: readonly M3EntityRef[];
  readonly payload: {
    readonly officeId: string;
    readonly nextHolderId: PoliticsActorId;
    readonly reason: 'succession';
  };
}

export interface PoliticsDelegationGrantedEvent {
  readonly type: 'delegation_granted';
  readonly budgetClass: 'public_command';
  readonly participants: readonly M3EntityRef[];
  readonly payload: PoliticsDelegationPayload;
}

export interface PoliticsDelegationRevokedEvent {
  readonly type: 'delegation_revoked';
  readonly budgetClass: 'public_command' | 'politics_monthly';
  readonly participants: readonly M3EntityRef[];
  readonly payload: PoliticsDelegationPayload & {
    readonly reason: 'explicit' | 'death' | 'expiry';
  };
}

export type PoliticsEventDraft =
  | PoliticsControlledCharacterChangedEvent
  | PoliticsOfficeVacatedEvent
  | PoliticsOfficeFilledEvent
  | PoliticsDelegationGrantedEvent
  | PoliticsDelegationRevokedEvent;
