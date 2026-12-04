import { actorIdSchema } from '../../../src/simulation/core/types';
import type { PoliticsParentage } from '../../../src/simulation/politics/types';
import type {
  PoliticsActorId,
  PoliticsCharacter,
  PoliticsCompletedTeaching,
  PoliticsDelegation,
  PoliticsEventDraft,
  PoliticsState,
} from '../../../src/simulation/politics/types';

export const GROUP_ID = 'shinobi-m3:authority-office';
export const SETTLEMENT_IDS = Array.from({ length: 6 }, (_, index) => `shinobi-m3:settlement-s${index + 1}`);
export const OFFICE_IDS = Array.from({ length: 6 }, (_, index) => `shinobi-m3:office-authority-s${index + 1}`);
export const CLAN_IDS = ['shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s4-s6'] as const;

export function actor(id: string): PoliticsActorId {
  return actorIdSchema.parse(id);
}

export function generatedCharacterId(index: number, prefix = 'character'): PoliticsActorId {
  return actor(`${prefix}_${index.toString(36).padStart(3, '0')}`);
}

export function makeCharacter(
  id: string,
  options: { status?: 'living' | 'deceased'; birthMonthIndex?: number } = {},
): PoliticsCharacter {
  return {
    characterId: actor(id),
    status: options.status ?? 'living',
    birthMonthIndex: options.birthMonthIndex ?? 0,
  };
}

export function officePermissions(index: number): readonly [string, string] {
  const settlementId = SETTLEMENT_IDS[index]!;
  return [`account.spend:${settlementId}`, `contract.issue:${settlementId}`];
}

export interface PoliticsFixtureInput {
  readonly holders?: readonly (string | null)[];
  readonly controlledCharacterId?: string | null;
  readonly memberships?: PoliticsState['memberships'];
  readonly delegations?: PoliticsState['delegations'];
  readonly clanMemberships?: PoliticsState['clanMemberships'];
  readonly clans?: PoliticsState['clans'];
}

export function makePoliticsState(input: PoliticsFixtureInput = {}): PoliticsState {
  const offices = OFFICE_IDS.map((officeId, index) => ({
    officeId,
    settlementId: SETTLEMENT_IDS[index]!,
    holderId: input.holders?.[index] ? actor(input.holders[index]!) : null,
    mutuallyExclusiveGroupId: GROUP_ID,
  }));
  return {
    controlledCharacterId: input.controlledCharacterId ? actor(input.controlledCharacterId) : null,
    provinceControlById: {},
    settlementAuthorityById: Object.fromEntries(offices.map((office) => [office.settlementId, office.officeId])),
    clans: input.clans ?? CLAN_IDS.map((clanId) => ({ clanId })),
    clanMemberships: input.clanMemberships ?? [],
    memberships: input.memberships ?? [],
    offices,
    delegations: input.delegations ?? [],
  };
}

export interface DelegationFixtureInput {
  readonly index: number;
  readonly officeIndex: number;
  readonly grantorId: string;
  readonly delegateId: string;
  readonly permissions?: readonly string[];
  readonly expiresMonthIndex?: number | null;
}

export function makeDelegation(input: DelegationFixtureInput): PoliticsDelegation {
  return {
    delegationId: `delegation_${String(input.index).padStart(4, '0')}`,
    officeId: OFFICE_IDS[input.officeIndex]!,
    grantorId: actor(input.grantorId),
    delegateId: actor(input.delegateId),
    permissions: [...(input.permissions ?? officePermissions(input.officeIndex))].sort(),
    expiresMonthIndex: input.expiresMonthIndex ?? null,
  };
}

export function makeParentage(
  childId: string,
  biologicalParentIds: readonly string[],
  socialParentIds: readonly string[] = [],
): PoliticsParentage {
  return {
    childId: actor(childId),
    biologicalParentIds: biologicalParentIds.map(actor),
    socialParentIds: socialParentIds.map(actor),
    establishedMonthIndex: 0,
  };
}

export function makeCompletedTeaching(
  teacherId: string,
  learnerId: string,
  index = 0,
): PoliticsCompletedTeaching {
  return {
    teacherId: actor(teacherId),
    learnerId: actor(learnerId),
    eventId: `evt_${index.toString(36).padStart(6, '0')}`,
    completedMonthIndex: 0,
  };
}

/** Wraps a politics event draft in the frozen v3 envelope for schema checks. */
export function asM3Event(draft: PoliticsEventDraft, index: number, monthIndex: number) {
  return {
    eventFormatVersion: 3 as const,
    id: `evt_${index.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence: index + 1,
    participants: draft.participants,
    causalRefs: [],
    visibility: 'objective' as const,
    budgetClass: draft.budgetClass,
    commandExecutionId: 'command_testexec',
    type: draft.type,
    payload: draft.payload,
  };
}
