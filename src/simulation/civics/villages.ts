/**
 * M6 pure village founding rules (design §3.4, §4.1, §4.2, §7, §10).
 *
 * Player `found_village` commands and the monthly NPC founding stage share the
 * same evaluation core. The player path only skips the NPC demand thresholds
 * and the probability gate; both paths enforce site, cost, cap, cooldown,
 * governor and permission rules. All content rules and state slices are
 * injected, so this module imports no engine, persistence, worker, app or
 * `../core/m6*` module and never mutates its input.
 *
 * The returned suite is applied by the M6 engine in this order:
 * 1. economy: apply `updatedSettlements`, append `addedSettlement` and
 *    `addedAccounts` (zero-balance settlement accounts);
 * 2. economy: apply `economyOperations` via `applyEconomyOperations` (two
 *    `transfer_resources` pairs = four `public_transfer` ledger entries:
 *    currency 12 and food 12 from the parent to the new village);
 * 3. politics: append `addedOffice` and `addedMembership`, write
 *    `settlementAuthority` into `settlementAuthorityById`;
 * 4. civics: write `villages`, `lastVillageFoundedMonthIndex`,
 *    `parentCooldowns`;
 * 5. nations: write `memberSettlementIds` for `nation.nationId`.
 *
 * Rejections return only `{ ok: false, code }`: no partial deduction, no
 * population change, no events.
 */

import { compareStableIds, deriveStableId } from '../core/ids';
import { M6_RNG_STREAMS } from './streams';
import {
  CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
  civicsVillageOfficeId,
  civicsVillageSettlementId,
  type CivicsParentCooldown,
  type CivicsVillage,
} from './types';

export type VillageFoundingTrigger = 'player' | 'emergence';

/** Shared validation codes: the seven §6.1 founding codes plus reused permission codes. */
export type VillageFoundingRejectionCode =
  | 'FOUNDING_SITE_INVALID'
  | 'FOUNDING_POPULATION_TOO_LOW'
  | 'SETTLEMENT_CAP'
  | 'PROVINCE_SETTLEMENT_CAP'
  | 'FOUNDING_COOLDOWN'
  | 'NO_ELIGIBLE_GOVERNOR'
  | 'INSUFFICIENT_STOCK'
  | 'OFFICE_PERMISSION_DENIED'
  | 'LOCATION_NOT_ALLOWED';

/** NPC monthly stage stop reasons; not command rejection codes. */
export type NpcVillageFoundingStopCode =
  | VillageFoundingRejectionCode
  | 'NPC_FOUNDING_NOT_ELIGIBLE'
  | 'FOUNDING_CHANCE_FAILED';

export interface VillageFoundingRates {
  readonly food: { readonly production: number; readonly consumption: number };
  readonly materials: { readonly production: number; readonly consumption: number };
  readonly currency: { readonly production: number; readonly consumption: number };
}

/** Injected content rules (bound to the frozen M6 content pack by the engine). */
export interface VillageFoundingRules {
  readonly adultAgeMonths: number;
  readonly costCurrency: number;
  readonly costFood: number;
  readonly migrants: number;
  readonly parentMinPopulation: number;
  readonly parentMinPopulationAfter: number;
  readonly maxVillageFoundingsPerMonth: number;
  readonly parentCooldownMonths: number;
  readonly npcFoundingBP: number;
  readonly npcParentMinPopulation: number;
  readonly npcParentMinCurrency: number;
  readonly npcParentMinFood: number;
  readonly maxVillages: number;
  readonly maxSettlements: number;
  readonly maxSettlementsPerProvince: number;
  readonly villageRates: VillageFoundingRates;
  readonly resourceIds: {
    readonly food: string;
    readonly materials: string;
    readonly currency: string;
  };
}

export interface VillageSettlementRecord {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
}

export type VillageAccount =
  | {
      readonly kind: 'settlement';
      readonly accountId: string;
      readonly settlementId: string;
      readonly resourceId: string;
      readonly balance: number;
    }
  | {
      readonly kind: 'escrow';
      readonly accountId: string;
      readonly contractId?: string;
      readonly resourceId: string;
      readonly balance: number;
    };

export interface VillageOffice {
  readonly officeId: string;
  readonly settlementId: string;
  readonly holderId: string | null;
  readonly mutuallyExclusiveGroupId: string;
}

export interface VillageDelegation {
  readonly officeId: string;
  readonly grantorId: string;
  readonly delegateId: string;
  readonly permissions: readonly string[];
  readonly expiresMonthIndex: number | null;
}

export interface VillageClanMembership {
  readonly clanId: string;
  readonly characterId: string;
  readonly status: 'active' | 'inactive';
}

export interface VillageCharacter {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly birthMonthIndex: number;
  readonly locationId: string;
}

export interface VillageNation {
  readonly nationId: string;
  readonly memberSettlementIds: readonly string[];
}

export interface VillageFoundingCivics {
  readonly villages: readonly CivicsVillage[];
  readonly lastVillageFoundedMonthIndex: number | null;
  readonly parentCooldowns: readonly CivicsParentCooldown[];
}

/** State projection injected into the pure rules. */
export interface VillageFoundingContext {
  readonly monthIndex: number;
  readonly provinces: readonly string[];
  readonly provinceAdjacency: Readonly<Record<string, readonly string[]>>;
  readonly settlements: readonly VillageSettlementRecord[];
  readonly accounts: readonly VillageAccount[];
  readonly offices: readonly VillageOffice[];
  readonly delegations: readonly VillageDelegation[];
  readonly clanMemberships: readonly VillageClanMembership[];
  readonly characters: readonly VillageCharacter[];
  readonly nations: readonly VillageNation[];
  readonly civics: VillageFoundingCivics;
  readonly rules: VillageFoundingRules;
}

/** Only `nextInt(streamName, maxExclusive)` is used; `RngStreams` satisfies it structurally. */
export interface VillageFoundingRng {
  nextInt(streamName: string, maxExclusive: number): number;
}

export interface VillageSettlementUpdate {
  readonly settlementId: string;
  readonly population: number;
}

export interface VillageAddedAccount {
  readonly kind: 'settlement';
  readonly accountId: string;
  readonly settlementId: string;
  readonly resourceId: string;
  readonly balance: 0;
}

export interface VillageOfficeRecord {
  readonly officeId: string;
  readonly settlementId: string;
  readonly holderId: string;
  readonly mutuallyExclusiveGroupId: string;
}

export interface VillageOfficeMembership {
  readonly officeId: string;
  readonly characterId: string;
  readonly status: 'active';
}

export interface VillageSettlementAuthority {
  readonly settlementId: string;
  readonly officeId: string;
}

export interface VillageFoundingPatch {
  readonly village: CivicsVillage;
  readonly civics: {
    readonly villages: readonly CivicsVillage[];
    readonly lastVillageFoundedMonthIndex: number;
    readonly parentCooldowns: readonly CivicsParentCooldown[];
  };
  readonly economy: {
    readonly updatedSettlements: readonly VillageSettlementUpdate[];
    readonly addedSettlement: VillageSettlementRecord;
    readonly addedAccounts: readonly VillageAddedAccount[];
    readonly villageRates: VillageFoundingRates;
  };
  readonly politics: {
    readonly addedOffice: VillageOfficeRecord;
    readonly addedMembership: VillageOfficeMembership;
    readonly settlementAuthority: VillageSettlementAuthority;
  };
  readonly nation: {
    readonly nationId: string;
    readonly memberSettlementIds: readonly string[];
  };
}

export interface VillageTransferOperation {
  readonly kind: 'transfer_resources';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: string;
  readonly quantity: number;
  readonly commandExecutionId: string | null;
}

export interface VillageFoundingParticipant {
  readonly kind: 'character' | 'nation' | 'office' | 'province' | 'settlement';
  readonly id: string;
}

export interface VillageFoundedEventDraft {
  readonly type: 'village_founded';
  readonly budgetClass: 'village_monthly' | 'public_command';
  readonly participants: readonly VillageFoundingParticipant[];
  readonly payload: {
    readonly settlementId: string;
    readonly parentSettlementId: string;
    readonly provinceId: string;
    readonly governorCharacterId: string;
    readonly officeId: string;
    readonly nationId: string;
    readonly migrants: number;
    readonly transferred: { readonly currency: number; readonly food: number };
    readonly trigger: VillageFoundingTrigger;
  };
}

export interface SettlementNationChangedEventDraft {
  readonly type: 'settlement_nation_changed';
  readonly budgetClass: 'nation_monthly';
  readonly participants: readonly VillageFoundingParticipant[];
  readonly payload: {
    readonly settlementId: string;
    readonly fromNationId: null;
    readonly toNationId: string;
    readonly reason: 'founding';
  };
}

export type VillageFoundingEventDraft = VillageFoundedEventDraft | SettlementNationChangedEventDraft;

export interface VillageFoundingSuccess {
  readonly ok: true;
  readonly trigger: VillageFoundingTrigger;
  readonly patch: VillageFoundingPatch;
  readonly economyOperations: readonly VillageTransferOperation[];
  readonly events: readonly VillageFoundingEventDraft[];
}

export type VillageFoundingResult =
  | VillageFoundingSuccess
  | { readonly ok: false; readonly code: VillageFoundingRejectionCode };

export type NpcVillageFoundingResult =
  | VillageFoundingSuccess
  | { readonly ok: false; readonly code: NpcVillageFoundingStopCode };

export interface PlayerVillageFoundingInput {
  readonly context: VillageFoundingContext;
  readonly actingCharacterId: string;
  readonly parentSettlementId: string;
  readonly provinceId: string;
  readonly governorCharacterId: string;
  readonly commandExecutionId?: string | null;
}

export interface NpcVillageFoundingInput {
  readonly context: VillageFoundingContext;
  readonly rng: VillageFoundingRng;
}

const BP_SCALE = 10_000;

/** The two settlement-scoped permissions an authority office carries (sorted by stable ID). */
export function villageOfficePermissions(settlementId: string): readonly string[] {
  return [`account.spend:${settlementId}`, `contract.issue:${settlementId}`].sort(compareStableIds);
}

function reject(code: VillageFoundingRejectionCode): { readonly ok: false; readonly code: VillageFoundingRejectionCode } {
  return { ok: false, code };
}

function canonicalParticipants(
  participants: readonly VillageFoundingParticipant[],
): VillageFoundingParticipant[] {
  const unique = new Map<string, VillageFoundingParticipant>();
  for (const participant of participants) {
    unique.set(`${participant.kind}\u0000${participant.id}`, participant);
  }
  return [...unique.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function settlementAccountBalance(
  context: VillageFoundingContext,
  settlementId: string,
  resourceId: string,
): number | null {
  const account = context.accounts.find((candidate) =>
    candidate.kind === 'settlement'
    && candidate.settlementId === settlementId
    && candidate.resourceId === resourceId);
  if (!account) return null;
  return account.balance;
}

function resolveFoundingIssuer(
  context: VillageFoundingContext,
  issuerCharacterId: string | null,
  parentSettlementId: string,
): { readonly character: VillageCharacter | null; readonly hasPermission: boolean } {
  if (issuerCharacterId === null) return { character: null, hasPermission: false };
  const character = context.characters.find((candidate) => candidate.characterId === issuerCharacterId) ?? null;
  if (!character || character.status !== 'living') return { character, hasPermission: false };

  const requiredPermission = `account.spend:${parentSettlementId}`;
  const permissions = new Set<string>();
  for (const office of context.offices) {
    if (office.holderId !== character.characterId) continue;
    for (const permission of villageOfficePermissions(office.settlementId)) permissions.add(permission);
  }
  for (const delegation of context.delegations) {
    if (delegation.delegateId !== character.characterId) continue;
    if (delegation.expiresMonthIndex !== null && delegation.expiresMonthIndex < context.monthIndex) continue;
    const office = context.offices.find((candidate) => candidate.officeId === delegation.officeId);
    if (!office || office.holderId !== delegation.grantorId) continue;
    const grantor = context.characters.find((candidate) => candidate.characterId === delegation.grantorId);
    if (!grantor || grantor.status !== 'living') continue;
    for (const permission of delegation.permissions) permissions.add(permission);
  }
  return { character, hasPermission: permissions.has(requiredPermission) };
}

function isEligibleGovernor(
  context: VillageFoundingContext,
  characterId: string,
  parentProvinceId: string,
  targetProvinceId: string,
  issuerCharacterId: string | null,
): boolean {
  if (characterId === issuerCharacterId) return false;
  const character = context.characters.find((candidate) => candidate.characterId === characterId);
  if (!character || character.status !== 'living') return false;
  if (context.monthIndex - character.birthMonthIndex < context.rules.adultAgeMonths) return false;
  if (context.offices.some((office) => office.holderId === characterId)) return false;
  if (!context.clanMemberships.some((membership) =>
    membership.characterId === characterId && membership.status === 'active')) return false;
  return character.locationId === parentProvinceId || character.locationId === targetProvinceId;
}

function selectGovernor(
  context: VillageFoundingContext,
  parentProvinceId: string,
  targetProvinceId: string,
  issuerCharacterId: string | null,
): string | null {
  const candidates = context.characters
    .filter((character) => isEligibleGovernor(
      context,
      character.characterId,
      parentProvinceId,
      targetProvinceId,
      issuerCharacterId,
    ))
    .map((character) => character.characterId)
    .sort(compareStableIds);
  return candidates[0] ?? null;
}

function resolveAuthorityIssuer(context: VillageFoundingContext, settlementId: string): string | null {
  const office = context.offices.find((candidate) =>
    candidate.settlementId === settlementId
    && candidate.mutuallyExclusiveGroupId === CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID);
  return office?.holderId ?? null;
}

interface FoundingRequest {
  readonly trigger: VillageFoundingTrigger;
  readonly parentSettlementId: string;
  readonly provinceId: string;
  readonly governorCharacterId: string | null;
  readonly issuerCharacterId: string | null;
  readonly requireIssuerAtTargetProvince: boolean;
  readonly commandExecutionId: string | null;
}

function evaluateFounding(
  context: VillageFoundingContext,
  request: FoundingRequest,
): VillageFoundingResult {
  const { rules } = context;

  // Permission: the issuer must be a living holder of account.spend:<parent>
  // through a held office or an active delegation. Player commands additionally
  // require the actor to be at the target province (§6.1).
  const issuer = resolveFoundingIssuer(context, request.issuerCharacterId, request.parentSettlementId);
  if (!issuer.hasPermission || !issuer.character) return reject('OFFICE_PERMISSION_DENIED');
  if (request.requireIssuerAtTargetProvince && issuer.character.locationId !== request.provinceId) {
    return reject('LOCATION_NOT_ALLOWED');
  }

  const parent = context.settlements.find((settlement) => settlement.settlementId === request.parentSettlementId);
  if (!parent) return reject('FOUNDING_SITE_INVALID');

  const provinceSet = new Set(context.provinces);
  const adjacentProvinces = context.provinceAdjacency[parent.provinceId] ?? [];
  if (!provinceSet.has(parent.provinceId)
    || !provinceSet.has(request.provinceId)
    || request.provinceId === parent.provinceId
    || !adjacentProvinces.includes(request.provinceId)) {
    return reject('FOUNDING_SITE_INVALID');
  }

  const parentNation = context.nations.find((nation) =>
    nation.memberSettlementIds.includes(parent.settlementId));
  if (!parentNation) return reject('FOUNDING_SITE_INVALID');

  let maxSerial = 0;
  for (const village of context.civics.villages) {
    if (village.serial > maxSerial) maxSerial = village.serial;
  }
  const serial = maxSerial + 1;
  const settlementId = civicsVillageSettlementId(serial);
  if (rules.maxVillages <= 0
    || context.civics.villages.length >= rules.maxVillages
    || serial > rules.maxVillages
    || context.settlements.length + 1 > rules.maxSettlements
    || context.settlements.some((settlement) => settlement.settlementId === settlementId)) {
    return reject('SETTLEMENT_CAP');
  }

  const provinceCount = context.settlements.filter((settlement) =>
    settlement.provinceId === request.provinceId).length;
  if (provinceCount + 1 > rules.maxSettlementsPerProvince) {
    return reject('PROVINCE_SETTLEMENT_CAP');
  }

  if (rules.maxVillageFoundingsPerMonth <= 0
    || (context.civics.lastVillageFoundedMonthIndex !== null
      && context.civics.lastVillageFoundedMonthIndex >= context.monthIndex)
    || context.civics.parentCooldowns.some((entry) =>
      entry.settlementId === parent.settlementId && entry.untilMonthIndex > context.monthIndex)) {
    return reject('FOUNDING_COOLDOWN');
  }

  if (parent.population < rules.parentMinPopulation
    || parent.population < rules.migrants
    || parent.population - rules.migrants < rules.parentMinPopulationAfter) {
    return reject('FOUNDING_POPULATION_TOO_LOW');
  }

  const governorCharacterId = request.governorCharacterId;
  if (governorCharacterId === null
    || !isEligibleGovernor(
      context,
      governorCharacterId,
      parent.provinceId,
      request.provinceId,
      request.issuerCharacterId,
    )) {
    return reject('NO_ELIGIBLE_GOVERNOR');
  }

  const currencyBalance = settlementAccountBalance(context, parent.settlementId, rules.resourceIds.currency);
  const foodBalance = settlementAccountBalance(context, parent.settlementId, rules.resourceIds.food);
  if (currencyBalance === null || currencyBalance < rules.costCurrency
    || foodBalance === null || foodBalance < rules.costFood) {
    return reject('INSUFFICIENT_STOCK');
  }

  const officeId = civicsVillageOfficeId(serial);
  const village: CivicsVillage = {
    settlementId,
    serial,
    parentSettlementId: parent.settlementId,
    provinceId: request.provinceId,
    officeId,
    governorCharacterId,
    foundedMonthIndex: context.monthIndex,
  };

  const villages = [...context.civics.villages, village];
  const parentCooldowns = [
    ...context.civics.parentCooldowns.filter((entry) =>
      entry.settlementId !== parent.settlementId && entry.untilMonthIndex > context.monthIndex),
    {
      settlementId: parent.settlementId,
      untilMonthIndex: context.monthIndex + rules.parentCooldownMonths,
    },
  ].sort((left, right) => compareStableIds(left.settlementId, right.settlementId));

  const resourceIds = [
    rules.resourceIds.food,
    rules.resourceIds.materials,
    rules.resourceIds.currency,
  ].sort(compareStableIds);
  const addedAccounts: VillageAddedAccount[] = resourceIds.map((resourceId) => ({
    kind: 'settlement',
    accountId: deriveStableId('account', `${settlementId}|${resourceId}`),
    settlementId,
    resourceId,
    balance: 0,
  }));

  const transferSpecs = [
    { resourceId: rules.resourceIds.currency, quantity: rules.costCurrency },
    { resourceId: rules.resourceIds.food, quantity: rules.costFood },
  ].sort((left, right) => compareStableIds(left.resourceId, right.resourceId));
  const economyOperations: VillageTransferOperation[] = transferSpecs
    .filter((spec) => spec.quantity > 0)
    .map((spec) => ({
      kind: 'transfer_resources',
      sourceAccountId: deriveStableId('account', `${parent.settlementId}|${spec.resourceId}`),
      destinationAccountId: deriveStableId('account', `${settlementId}|${spec.resourceId}`),
      resourceId: spec.resourceId,
      quantity: spec.quantity,
      commandExecutionId: request.commandExecutionId,
    }));

  const memberSettlementIds = [...new Set([...parentNation.memberSettlementIds, settlementId])]
    .sort(compareStableIds);

  const villageFoundedEvent: VillageFoundedEventDraft = {
    type: 'village_founded',
    budgetClass: request.trigger === 'player' ? 'public_command' : 'village_monthly',
    participants: canonicalParticipants([
      { kind: 'character', id: governorCharacterId },
      { kind: 'province', id: request.provinceId },
      { kind: 'settlement', id: settlementId },
      { kind: 'settlement', id: parent.settlementId },
      { kind: 'office', id: officeId },
      { kind: 'nation', id: parentNation.nationId },
    ]),
    payload: {
      settlementId,
      parentSettlementId: parent.settlementId,
      provinceId: request.provinceId,
      governorCharacterId,
      officeId,
      nationId: parentNation.nationId,
      migrants: rules.migrants,
      transferred: { currency: rules.costCurrency, food: rules.costFood },
      trigger: request.trigger,
    },
  };
  const nationChangedEvent: SettlementNationChangedEventDraft = {
    type: 'settlement_nation_changed',
    budgetClass: 'nation_monthly',
    participants: canonicalParticipants([
      { kind: 'settlement', id: settlementId },
      { kind: 'nation', id: parentNation.nationId },
    ]),
    payload: {
      settlementId,
      fromNationId: null,
      toNationId: parentNation.nationId,
      reason: 'founding',
    },
  };

  const patch: VillageFoundingPatch = {
    village,
    civics: {
      villages,
      lastVillageFoundedMonthIndex: context.monthIndex,
      parentCooldowns,
    },
    economy: {
      updatedSettlements: [{
        settlementId: parent.settlementId,
        population: parent.population - rules.migrants,
      }],
      addedSettlement: {
        settlementId,
        provinceId: request.provinceId,
        population: rules.migrants,
      },
      addedAccounts,
      villageRates: {
        food: { ...rules.villageRates.food },
        materials: { ...rules.villageRates.materials },
        currency: { ...rules.villageRates.currency },
      },
    },
    politics: {
      addedOffice: {
        officeId,
        settlementId,
        holderId: governorCharacterId,
        mutuallyExclusiveGroupId: CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
      },
      addedMembership: {
        officeId,
        characterId: governorCharacterId,
        status: 'active',
      },
      settlementAuthority: { settlementId, officeId },
    },
    nation: {
      nationId: parentNation.nationId,
      memberSettlementIds,
    },
  };

  return {
    ok: true,
    trigger: request.trigger,
    patch,
    economyOperations,
    events: [villageFoundedEvent, nationChangedEvent],
  };
}

export function planPlayerVillageFounding(
  input: PlayerVillageFoundingInput,
): VillageFoundingResult {
  return evaluateFounding(input.context, {
    trigger: 'player',
    parentSettlementId: input.parentSettlementId,
    provinceId: input.provinceId,
    governorCharacterId: input.governorCharacterId,
    issuerCharacterId: input.actingCharacterId,
    requireIssuerAtTargetProvince: true,
    commandExecutionId: input.commandExecutionId ?? null,
  });
}

export function planNpcVillageFounding(
  input: NpcVillageFoundingInput,
): NpcVillageFoundingResult {
  const { context, rng } = input;
  const { rules } = context;

  if (rules.maxVillageFoundingsPerMonth <= 0
    || (context.civics.lastVillageFoundedMonthIndex !== null
      && context.civics.lastVillageFoundedMonthIndex >= context.monthIndex)) {
    return { ok: false, code: 'FOUNDING_COOLDOWN' };
  }
  let maxSerial = 0;
  for (const village of context.civics.villages) {
    if (village.serial > maxSerial) maxSerial = village.serial;
  }
  if (rules.maxVillages <= 0
    || context.civics.villages.length >= rules.maxVillages
    || maxSerial + 1 > rules.maxVillages
    || context.settlements.length + 1 > rules.maxSettlements) {
    return { ok: false, code: 'SETTLEMENT_CAP' };
  }

  const provinceSet = new Set(context.provinces);
  const provinceCounts = new Map<string, number>();
  for (const settlement of context.settlements) {
    provinceCounts.set(settlement.provinceId, (provinceCounts.get(settlement.provinceId) ?? 0) + 1);
  }

  const parents = [...context.settlements].sort((left, right) =>
    compareStableIds(left.settlementId, right.settlementId));
  let firstFailure: VillageFoundingRejectionCode | null = null;
  let qualifiedCount = 0;

  for (const parent of parents) {
    // NPC demand gate (not applied to the player path).
    const currencyBalance = settlementAccountBalance(context, parent.settlementId, rules.resourceIds.currency);
    const foodBalance = settlementAccountBalance(context, parent.settlementId, rules.resourceIds.food);
    if (parent.population < rules.npcParentMinPopulation
      || currencyBalance === null || currencyBalance < rules.npcParentMinCurrency
      || foodBalance === null || foodBalance < rules.npcParentMinFood) {
      continue;
    }

    const neighbours = [...new Set((context.provinceAdjacency[parent.provinceId] ?? [])
      .filter((provinceId) => provinceId !== parent.provinceId && provinceSet.has(provinceId)))];
    if (neighbours.length === 0) {
      firstFailure ??= 'FOUNDING_SITE_INVALID';
      continue;
    }
    const eligibleTargets = neighbours
      .map((provinceId) => ({ provinceId, count: provinceCounts.get(provinceId) ?? 0 }))
      .filter((entry) => entry.count + 1 <= rules.maxSettlementsPerProvince)
      .sort((left, right) => left.count - right.count
        || compareStableIds(left.provinceId, right.provinceId));
    if (eligibleTargets.length === 0) {
      firstFailure ??= 'PROVINCE_SETTLEMENT_CAP';
      continue;
    }
    const targetProvinceId = eligibleTargets[0]!.provinceId;
    const issuerCharacterId = resolveAuthorityIssuer(context, parent.settlementId);
    const governorCharacterId = selectGovernor(
      context,
      parent.provinceId,
      targetProvinceId,
      issuerCharacterId,
    );
    const outcome = evaluateFounding(context, {
      trigger: 'emergence',
      parentSettlementId: parent.settlementId,
      provinceId: targetProvinceId,
      governorCharacterId,
      issuerCharacterId,
      requireIssuerAtTargetProvince: false,
      commandExecutionId: null,
    });
    if (!outcome.ok) {
      firstFailure ??= outcome.code;
      continue;
    }
    qualifiedCount += 1;
    // One draw per qualified candidate, in stable settlement ID order.
    const roll = rng.nextInt(M6_RNG_STREAMS.village, BP_SCALE);
    if (roll < rules.npcFoundingBP) return outcome;
  }

  if (qualifiedCount === 0) {
    return { ok: false, code: firstFailure ?? 'NPC_FOUNDING_NOT_ELIGIBLE' };
  }
  return { ok: false, code: 'FOUNDING_CHANCE_FAILED' };
}
