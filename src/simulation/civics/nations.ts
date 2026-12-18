/**
 * M6 civics pure rules: nations (design §3.4, §4.1, §4.2 I-05, §5 M6-5, §10).
 *
 * This module is deliberately free of engine, persistence, worker, app and
 * `../core/m6*` imports. Content rules and state projections are injected;
 * the result bundle is a civics state patch plus economy operations plus
 * event drafts for `m6Engine.ts` to apply.
 *
 * Randomness is drawn only through the injected RNG stream (named
 * `m6_secession` from `./streams`), once per eligible candidate in stable ID
 * order. Nation rules move no resources, so `economyOperations` stays empty.
 */

import { compareStableIds, formatSequenceId } from '../core/ids';
import { M6_RNG_STREAMS } from './streams';
import {
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsNation,
  type CivicsState,
  type CivicsTruce,
  type CivicsVillage,
  type CivicsWar,
} from './types';

/** Frozen active-nation cap (design §3.1/§4.2 I-05). */
export const NATIONS_MAX_ACTIVE = 8;

const PROBABILITY_SCALE_BP = 10_000;
const INITIAL_CARRIER_LIMIT = 2;
const COUNCIL_BLUEPRINT_ID: CivicsBlueprintId = 'shinobi-m6:blueprint-council';
const CENSUS_KNOWLEDGE_ID: CivicsKnowledgeId = 'shinobi-m6:knowledge-09';
const LAW_CODES_KNOWLEDGE_ID: CivicsKnowledgeId = 'shinobi-m6:knowledge-10';

export type NationsEntityKind =
  | 'character'
  | 'province'
  | 'settlement'
  | 'account'
  | 'office'
  | 'clan'
  | 'contract'
  | 'delegation'
  | 'nation'
  | 'institution'
  | 'knowledge'
  | 'war'
  | 'project';

export interface NationsEntityRef {
  readonly kind: NationsEntityKind;
  readonly id: string;
}

export interface NationsCharacter {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
}

export interface NationsClan {
  readonly clanId: string;
  readonly leaderCharacterId: string | null;
}

export interface NationsClanMembership {
  readonly clanId: string;
  readonly characterId: string;
  readonly status: 'active' | 'inactive';
}

export interface NationsOffice {
  readonly officeId: string;
  readonly settlementId: string;
}

export interface NationsOfficeMembership {
  readonly officeId: string;
  readonly characterId: string;
  readonly status: 'active' | 'inactive';
}

export interface NationsSettlement {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
}

/** Injected slice of the `m6_rules` record that nation rules depend on. */
export interface NationsRules {
  readonly legitimacy: {
    readonly initialBP: number;
    readonly minBP: number;
    readonly maxBP: number;
    readonly rulerPresentMonthly: number;
    readonly rulerVacantMonthly: number;
    readonly capitalCouncilMonthly: number;
    readonly censusCouncilMonthly: number;
    readonly supplyShortageMonthly: number;
    readonly campaignLoserMonthly: number;
    readonly warWinnerMonthly: number;
  };
  readonly secession: {
    readonly thresholdBP: number;
    readonly lawCodesThresholdBP: number;
    readonly probabilityBP: number;
    readonly maxPerMonth: number;
    readonly nationCooldownMonths: number;
    readonly newNationLegitimacyBP: number;
  };
  readonly initialNations: readonly {
    readonly memberSettlementIds: readonly string[];
    readonly capitalSettlementId: string;
    readonly rulingClanId: string;
    readonly legitimacyBP: number;
  }[];
}

export interface NationsContent {
  rules(): NationsRules;
}

export interface NationsCivicsProjection {
  readonly nextNationSerial: number;
  readonly nations: readonly CivicsNation[];
  readonly villages: readonly CivicsVillage[];
  readonly institutions: readonly CivicsInstitution[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly wars: readonly CivicsWar[];
  readonly truces: readonly CivicsTruce[];
}

export interface NationsStateProjection {
  readonly clock: { readonly monthIndex: number };
  readonly characters: readonly NationsCharacter[];
  readonly politics: {
    readonly clans: readonly NationsClan[];
    readonly clanMemberships: readonly NationsClanMembership[];
    readonly offices: readonly NationsOffice[];
    readonly memberships: readonly NationsOfficeMembership[];
    readonly settlementAuthorityById: Readonly<Record<string, string>>;
  };
  readonly economy: { readonly settlements: readonly NationsSettlement[] };
  readonly civics: NationsCivicsProjection;
}

export interface InitialCivicsStateProjection {
  readonly clock: { readonly monthIndex: number };
  readonly characters: readonly NationsCharacter[];
  readonly politics: {
    readonly clans: readonly NationsClan[];
    readonly clanMemberships: readonly NationsClanMembership[];
  };
}

export interface NationsRng {
  nextInt(streamName: string, maxExclusive: number): number;
}

export interface NationMonthlyAdjustment {
  readonly nationId: string;
  readonly supplyShortage?: boolean;
  readonly campaignLoser?: boolean;
  readonly warWinner?: boolean;
}

export interface NationFormedDraft {
  readonly type: 'nation_formed';
  readonly budgetClass: 'initialization' | 'migration' | 'nation_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly nationId: string;
    readonly capitalSettlementId: string;
    readonly rulingClanId: string;
    readonly memberSettlementIds: readonly string[];
    readonly reason: 'initial' | 'secession';
  };
}

export interface NationDissolvedDraft {
  readonly type: 'nation_dissolved';
  readonly budgetClass: 'nation_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly nationId: string;
    readonly reason: 'no_settlements' | 'annexed';
  };
}

export interface SettlementNationChangedDraft {
  readonly type: 'settlement_nation_changed';
  readonly budgetClass: 'nation_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly settlementId: string;
    readonly fromNationId: string | null;
    readonly toNationId: string | null;
    readonly reason: 'founding' | 'secession' | 'conquest';
  };
}

export interface NationRulerChangedDraft {
  readonly type: 'nation_ruler_changed';
  readonly budgetClass: 'nation_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly nationId: string;
    readonly previousRulerId: string | null;
    readonly rulerId: string | null;
  };
}

export type NationsEventDraft =
  | NationFormedDraft
  | NationDissolvedDraft
  | SettlementNationChangedDraft
  | NationRulerChangedDraft;

/** Economy operations use the engine's existing transfer vocabulary. */
export interface NationEconomyOperation {
  readonly kind: 'transfer_resources';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: string;
  readonly quantity: number;
  readonly commandExecutionId: string | null;
}

export interface NationsPatch {
  readonly nations: readonly CivicsNation[];
  readonly nextNationSerial: number;
}

export interface NationsResult {
  readonly patch: NationsPatch;
  readonly economyOperations: readonly NationEconomyOperation[];
  readonly events: readonly NationsEventDraft[];
}

export interface ResolveNationsMonthInput {
  readonly state: NationsStateProjection;
  readonly content: NationsContent;
  readonly rng: NationsRng;
  readonly adjustments?: readonly NationMonthlyAdjustment[];
  /** Settlements barred from secession this month by the war stage. */
  readonly warFrontCooldownSettlementIds?: readonly string[];
}

export interface ResolveConquestInput {
  readonly state: NationsStateProjection;
  readonly settlementId: string;
  readonly winnerNationId: string;
}

export interface AssignSettlementInput {
  readonly nations: readonly CivicsNation[];
  readonly nationId: string;
  readonly settlementId: string;
}

export interface AssignSettlementResult {
  readonly nations: readonly CivicsNation[];
  readonly assigned: boolean;
}

export interface LegitimacyDeltaInput {
  readonly rulerPresent: boolean;
  readonly capitalCouncilActive: boolean;
  readonly censusKnown: boolean;
  readonly supplyShortage: boolean;
  readonly campaignLoser: boolean;
  readonly warWinner: boolean;
  readonly rules: NationsRules['legitimacy'];
}

function entityRef(kind: NationsEntityKind, id: string): NationsEntityRef {
  return { kind, id };
}

function canonicalParticipants(refs: readonly NationsEntityRef[]): NationsEntityRef[] {
  const byKey = new Map<string, NationsEntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function sortedUniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort(compareStableIds);
}

function toState(nations: readonly CivicsNation[]): CivicsNation[] {
  return nations.map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] }));
}

/**
 * Clamps a legitimacy value into the frozen `[minBP, maxBP]` range.
 */
export function clampLegitimacy(
  value: number,
  rules: Pick<NationsRules['legitimacy'], 'minBP' | 'maxBP'>,
): number {
  return Math.min(rules.maxBP, Math.max(rules.minBP, value));
}

/**
 * The ruler is derived from the ruling clan's current leader and is never
 * stored as authoritative state. A vacant or non-living leader yields null.
 */
export function deriveNationRuler(
  nation: Pick<CivicsNation, 'rulingClanId'>,
  clans: readonly NationsClan[],
  characters: readonly NationsCharacter[],
): string | null {
  const clan = clans.find((entry) => entry.clanId === nation.rulingClanId);
  if (clan === undefined || clan.leaderCharacterId === null) return null;
  const leader = characters.find((character) => character.characterId === clan.leaderCharacterId);
  return leader?.status === 'living' ? leader.characterId : null;
}

/**
 * The shared fresh-world/migration initial civics state (design §2/§3.4):
 * two nations derived from the frozen M3 ruling clans (IDs from
 * `formatSequenceId('nation', serial)`, serials 1 and 2), four initial known
 * knowledge entries with carriers from the two M3 clans, no institutions,
 * villages, research, wars or truces.
 *
 * Carriers of initial knowledge `i` (1..4) are the two living active members
 * with the smallest stable IDs of `M5_M3_CLAN_IDS[(i-1) % 2]`; with no living
 * member the entry starts `lost`.
 */
export function createInitialCivics(
  state: InitialCivicsStateProjection,
  content: NationsContent,
): CivicsState {
  const rules = content.rules();
  const monthIndex = state.clock.monthIndex;
  const initialClanIds = rules.initialNations.map((nation) => nation.rulingClanId);
  if (initialClanIds.length < 2) {
    throw new Error('M6 initial nations must name the two M3 ruling clans');
  }
  const livingCharacterIds = new Set(
    state.characters
      .filter((character) => character.status === 'living')
      .map((character) => character.characterId),
  );
  const carriersForClan = (clanId: string): string[] => sortedUniqueIds(
    state.politics.clanMemberships
      .filter((membership) => membership.clanId === clanId && membership.status === 'active')
      .map((membership) => membership.characterId)
      .filter((characterId) => livingCharacterIds.has(characterId)),
  ).slice(0, INITIAL_CARRIER_LIMIT);

  const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index) => {
    if (index >= CIVICS_INITIAL_KNOWLEDGE_IDS.length) {
      return {
        knowledgeId,
        status: 'unknown',
        inventedMonthIndex: null,
        inventorId: null,
        carrierIds: [],
        archivedInInstitutionId: null,
      };
    }
    const clanId = initialClanIds[index % 2]!;
    const carrierIds = carriersForClan(clanId);
    return {
      knowledgeId,
      status: carrierIds.length === 0 ? 'lost' : 'known',
      inventedMonthIndex: monthIndex,
      inventorId: null,
      carrierIds,
      archivedInInstitutionId: null,
    };
  });

  const nations: CivicsNation[] = rules.initialNations.map((entry, index) => ({
    nationId: formatSequenceId('nation', index + 1),
    capitalSettlementId: entry.capitalSettlementId,
    memberSettlementIds: sortedUniqueIds(entry.memberSettlementIds),
    rulingClanId: entry.rulingClanId,
    legitimacyBP: clampLegitimacy(entry.legitimacyBP, rules.legitimacy),
    lastKnownRulerId: deriveNationRuler(
      { rulingClanId: entry.rulingClanId },
      state.politics.clans,
      state.characters,
    ),
    vacantMonths: 0,
    foundedMonthIndex: monthIndex,
    lastSecessionMonthIndex: null,
  }));

  return {
    nextNationSerial: nations.length + 1,
    nextInstitutionSerial: 1,
    nextWarSerial: 1,
    nextProjectSerial: 1,
    nations,
    villages: [],
    institutions: [],
    knowledge,
    research: [],
    wars: [],
    truces: [],
    casualtiesTotal: 0,
    lastVillageFoundedMonthIndex: null,
    parentCooldowns: [],
  };
}

/** Builds the two initialization/migration `nation_formed` drafts. */
export function buildInitialNationFormedDrafts(
  nations: readonly CivicsNation[],
  budgetClass: 'initialization' | 'migration',
): NationFormedDraft[] {
  return nations.map((nation) => ({
    type: 'nation_formed',
    budgetClass,
    participants: canonicalParticipants([
      entityRef('nation', nation.nationId),
      entityRef('clan', nation.rulingClanId),
      ...nation.memberSettlementIds.map((settlementId) => entityRef('settlement', settlementId)),
    ]),
    payload: {
      nationId: nation.nationId,
      capitalSettlementId: nation.capitalSettlementId,
      rulingClanId: nation.rulingClanId,
      memberSettlementIds: [...nation.memberSettlementIds],
      reason: 'initial',
    },
  }));
}

/**
 * Monthly legitimacy delta (design §3.4): ruler present +50 / vacant -300,
 * active council at the capital +100, known k-09 with that council +25,
 * war supply shortage -200, campaign loser -300, war winner +200. These
 * amounts are T knobs supplied by the injected rules.
 */
export function computeNationLegitimacyDelta(input: LegitimacyDeltaInput): number {
  const rules = input.rules;
  let delta = input.rulerPresent ? rules.rulerPresentMonthly : rules.rulerVacantMonthly;
  if (input.capitalCouncilActive) {
    delta += rules.capitalCouncilMonthly;
    if (input.censusKnown) delta += rules.censusCouncilMonthly;
  }
  if (input.supplyShortage) delta += rules.supplyShortageMonthly;
  if (input.campaignLoser) delta += rules.campaignLoserMonthly;
  if (input.warWinner) delta += rules.warWinnerMonthly;
  return delta;
}

/** k-10 lowers the secession legitimacy threshold from 3000 to 2000 (T knob). */
export function computeSecessionThresholdBP(
  hasLawCodes: boolean,
  rules: Pick<NationsRules['secession'], 'thresholdBP' | 'lawCodesThresholdBP'>,
): number {
  return hasLawCodes ? rules.lawCodesThresholdBP : rules.thresholdBP;
}

function hasKnownKnowledge(knowledge: readonly CivicsKnowledge[], knowledgeId: CivicsKnowledgeId): boolean {
  return knowledge.some((entry) => entry.knowledgeId === knowledgeId && entry.status === 'known');
}

function hasActiveCapitalCouncil(nation: CivicsNation, institutions: readonly CivicsInstitution[]): boolean {
  return institutions.some((institution) =>
    institution.blueprintId === COUNCIL_BLUEPRINT_ID
    && institution.settlementId === nation.capitalSettlementId
    && institution.status === 'active');
}

function findOfficeHolder(
  settlementId: string,
  state: NationsStateProjection,
  livingCharacterIds: ReadonlySet<string>,
): string | null {
  const officeId = state.politics.settlementAuthorityById[settlementId];
  if (officeId === undefined) return null;
  const activeHolders = sortedUniqueIds(
    state.politics.memberships
      .filter((membership) => membership.officeId === officeId && membership.status === 'active')
      .map((membership) => membership.characterId),
  );
  return activeHolders.find((characterId) => livingCharacterIds.has(characterId)) ?? null;
}

function findHolderClan(
  holderId: string,
  rulingClanId: string,
  state: NationsStateProjection,
  livingCharacterIds: ReadonlySet<string>,
  clansById: ReadonlyMap<string, NationsClan>,
): { readonly clanId: string; readonly leaderId: string } | null {
  const activeClanIds = sortedUniqueIds(
    state.politics.clanMemberships
      .filter((membership) => membership.characterId === holderId && membership.status === 'active')
      .map((membership) => membership.clanId),
  );
  for (const clanId of activeClanIds) {
    if (clanId === rulingClanId) continue;
    const clan = clansById.get(clanId);
    if (clan === undefined || clan.leaderCharacterId === null) continue;
    if (!livingCharacterIds.has(clan.leaderCharacterId)) continue;
    return { clanId, leaderId: clan.leaderCharacterId };
  }
  return null;
}

interface SecessionCandidate {
  readonly nationId: string;
  readonly settlementId: string;
  readonly holderClanId: string;
  readonly holderClanLeaderId: string;
  readonly drawKey: string;
}

function collectSecessionCandidates(
  nations: readonly CivicsNation[],
  state: NationsStateProjection,
  rules: NationsRules,
  thresholdBP: number,
  monthIndex: number,
  warFrontCooldown: ReadonlySet<string>,
  livingCharacterIds: ReadonlySet<string>,
  clansById: ReadonlyMap<string, NationsClan>,
  drawnKeys: ReadonlySet<string>,
): SecessionCandidate[] {
  const candidates: SecessionCandidate[] = [];
  for (const nation of nations) {
    if (nation.memberSettlementIds.length < 2) continue;
    if (nation.lastSecessionMonthIndex !== null
      && monthIndex - nation.lastSecessionMonthIndex < rules.secession.nationCooldownMonths) {
      continue;
    }
    if (nation.legitimacyBP >= thresholdBP) continue;
    for (const settlementId of [...nation.memberSettlementIds].sort(compareStableIds)) {
      if (settlementId === nation.capitalSettlementId) continue;
      if (warFrontCooldown.has(settlementId)) continue;
      const drawKey = `${nation.nationId}\u0000${settlementId}`;
      if (drawnKeys.has(drawKey)) continue;
      const holderId = findOfficeHolder(settlementId, state, livingCharacterIds);
      if (holderId === null) continue;
      const holderClan = findHolderClan(holderId, nation.rulingClanId, state, livingCharacterIds, clansById);
      if (holderClan === null) continue;
      candidates.push({
        nationId: nation.nationId,
        settlementId,
        holderClanId: holderClan.clanId,
        holderClanLeaderId: holderClan.leaderId,
        drawKey,
      });
    }
  }
  return candidates;
}

/**
 * Runs the M6-5 nations stage: ruler sync against the current clan leaders,
 * monthly legitimacy update, and at most `maxPerMonth` secession draws in
 * stable ID order. Empty nations are dissolved with `no_settlements`.
 */
export function resolveNationsMonth(input: ResolveNationsMonthInput): NationsResult {
  const { state, content, rng } = input;
  const rules = content.rules();
  const monthIndex = state.clock.monthIndex;
  const events: NationsEventDraft[] = [];
  const livingCharacterIds = new Set(
    state.characters
      .filter((character) => character.status === 'living')
      .map((character) => character.characterId),
  );
  const clansById = new Map(state.politics.clans.map((clan) => [clan.clanId, clan]));
  const censusKnown = hasKnownKnowledge(state.civics.knowledge, CENSUS_KNOWLEDGE_ID);
  const lawCodesKnown = hasKnownKnowledge(state.civics.knowledge, LAW_CODES_KNOWLEDGE_ID);
  const thresholdBP = computeSecessionThresholdBP(lawCodesKnown, rules.secession);

  const adjustmentByNation = new Map<string, { supplyShortage: boolean; campaignLoser: boolean; warWinner: boolean }>();
  for (const adjustment of input.adjustments ?? []) {
    const current = adjustmentByNation.get(adjustment.nationId)
      ?? { supplyShortage: false, campaignLoser: false, warWinner: false };
    adjustmentByNation.set(adjustment.nationId, {
      supplyShortage: current.supplyShortage || adjustment.supplyShortage === true,
      campaignLoser: current.campaignLoser || adjustment.campaignLoser === true,
      warWinner: current.warWinner || adjustment.warWinner === true,
    });
  }

  let nations: CivicsNation[] = toState(state.civics.nations)
    .sort((left, right) => compareStableIds(left.nationId, right.nationId));
  let nextNationSerial = state.civics.nextNationSerial;

  nations = nations.map((nation) => {
    const rulerId = deriveNationRuler(nation, state.politics.clans, state.characters);
    const previousRulerId = nation.lastKnownRulerId;
    if (rulerId !== previousRulerId) {
      events.push({
        type: 'nation_ruler_changed',
        budgetClass: 'nation_monthly',
        participants: canonicalParticipants([
          entityRef('nation', nation.nationId),
          ...(previousRulerId === null ? [] : [entityRef('character', previousRulerId)]),
          ...(rulerId === null ? [] : [entityRef('character', rulerId)]),
        ]),
        payload: { nationId: nation.nationId, previousRulerId, rulerId },
      });
    }
    const flags = adjustmentByNation.get(nation.nationId);
    const delta = computeNationLegitimacyDelta({
      rulerPresent: rulerId !== null,
      capitalCouncilActive: hasActiveCapitalCouncil(nation, state.civics.institutions),
      censusKnown,
      supplyShortage: flags?.supplyShortage ?? false,
      campaignLoser: flags?.campaignLoser ?? false,
      warWinner: flags?.warWinner ?? false,
      rules: rules.legitimacy,
    });
    return {
      ...nation,
      lastKnownRulerId: rulerId,
      vacantMonths: rulerId === null ? nation.vacantMonths + 1 : 0,
      legitimacyBP: clampLegitimacy(nation.legitimacyBP + delta, rules.legitimacy),
    };
  });

  const warFrontCooldown = new Set(input.warFrontCooldownSettlementIds ?? []);
  const maxPerMonth = Math.max(0, rules.secession.maxPerMonth);
  const drawnKeys = new Set<string>();
  let formedCount = 0;
  while (formedCount < maxPerMonth && nations.length < NATIONS_MAX_ACTIVE) {
    const candidates = collectSecessionCandidates(
      nations,
      state,
      rules,
      thresholdBP,
      monthIndex,
      warFrontCooldown,
      livingCharacterIds,
      clansById,
      drawnKeys,
    );
    if (candidates.length === 0) break;
    let selected: SecessionCandidate | null = null;
    for (const candidate of candidates) {
      drawnKeys.add(candidate.drawKey);
      const draw = rng.nextInt(M6_RNG_STREAMS.secession, PROBABILITY_SCALE_BP);
      if (draw < rules.secession.probabilityBP) {
        selected = candidate;
        break;
      }
    }
    if (selected === null) break;
    const chosen = selected;
    const parentIndex = nations.findIndex((nation) => nation.nationId === chosen.nationId);
    const parent = nations[parentIndex];
    if (parent === undefined) break;
    const newNationId = formatSequenceId('nation', nextNationSerial);
    const updatedParent: CivicsNation = {
      ...parent,
      memberSettlementIds: parent.memberSettlementIds.filter((id) => id !== chosen.settlementId),
      lastSecessionMonthIndex: monthIndex,
    };
    const newNation: CivicsNation = {
      nationId: newNationId,
      capitalSettlementId: chosen.settlementId,
      memberSettlementIds: [chosen.settlementId],
      rulingClanId: chosen.holderClanId,
      legitimacyBP: clampLegitimacy(rules.secession.newNationLegitimacyBP, rules.legitimacy),
      lastKnownRulerId: chosen.holderClanLeaderId,
      vacantMonths: 0,
      foundedMonthIndex: monthIndex,
      lastSecessionMonthIndex: null,
    };
    nextNationSerial += 1;
    nations = nations.map((nation, index) => (index === parentIndex ? updatedParent : nation));
    nations.push(newNation);
    nations.sort((left, right) => compareStableIds(left.nationId, right.nationId));
    events.push({
      type: 'nation_formed',
      budgetClass: 'nation_monthly',
      participants: canonicalParticipants([
        entityRef('nation', newNationId),
        entityRef('clan', chosen.holderClanId),
        entityRef('settlement', chosen.settlementId),
      ]),
      payload: {
        nationId: newNationId,
        capitalSettlementId: chosen.settlementId,
        rulingClanId: chosen.holderClanId,
        memberSettlementIds: [chosen.settlementId],
        reason: 'secession',
      },
    });
    events.push({
      type: 'settlement_nation_changed',
      budgetClass: 'nation_monthly',
      participants: canonicalParticipants([
        entityRef('settlement', chosen.settlementId),
        entityRef('nation', parent.nationId),
        entityRef('nation', newNationId),
      ]),
      payload: {
        settlementId: chosen.settlementId,
        fromNationId: parent.nationId,
        toNationId: newNationId,
        reason: 'secession',
      },
    });
    formedCount += 1;
  }

  const surviving: CivicsNation[] = [];
  for (const nation of nations) {
    if (nation.memberSettlementIds.length === 0) {
      events.push({
        type: 'nation_dissolved',
        budgetClass: 'nation_monthly',
        participants: canonicalParticipants([entityRef('nation', nation.nationId)]),
        payload: { nationId: nation.nationId, reason: 'no_settlements' },
      });
    } else {
      surviving.push(nation);
    }
  }

  return {
    patch: { nations: surviving, nextNationSerial },
    economyOperations: [],
    events,
  };
}

/**
 * Transfers a conquered settlement to the winner nation. Conquering a capital
 * picks the remaining member with the largest population (ties: smallest
 * stable ID); conquering a nation's last settlement dissolves it as
 * `annexed`. Unknown inputs and same-nation transfers are no-ops.
 */
export function resolveConquest(input: ResolveConquestInput): NationsResult {
  const { state, settlementId, winnerNationId } = input;
  const nations = toState(state.civics.nations)
    .sort((left, right) => compareStableIds(left.nationId, right.nationId));
  const noop: NationsResult = {
    patch: { nations: state.civics.nations, nextNationSerial: state.civics.nextNationSerial },
    economyOperations: [],
    events: [],
  };
  const owner = nations.find((nation) => nation.memberSettlementIds.includes(settlementId));
  const winner = nations.find((nation) => nation.nationId === winnerNationId);
  if (owner === undefined || winner === undefined || owner.nationId === winner.nationId) {
    return noop;
  }

  const events: NationsEventDraft[] = [{
    type: 'settlement_nation_changed',
    budgetClass: 'nation_monthly',
    participants: canonicalParticipants([
      entityRef('settlement', settlementId),
      entityRef('nation', owner.nationId),
      entityRef('nation', winner.nationId),
    ]),
    payload: {
      settlementId,
      fromNationId: owner.nationId,
      toNationId: winner.nationId,
      reason: 'conquest',
    },
  }];

  const remainingOwnerMembers = owner.memberSettlementIds.filter((id) => id !== settlementId);
  const updatedWinner: CivicsNation = {
    ...winner,
    memberSettlementIds: sortedUniqueIds([...winner.memberSettlementIds, settlementId]),
  };
  let updatedNations: CivicsNation[];
  if (remainingOwnerMembers.length === 0) {
    updatedNations = nations
      .filter((nation) => nation.nationId !== owner.nationId)
      .map((nation) => (nation.nationId === winner.nationId ? updatedWinner : nation));
    events.push({
      type: 'nation_dissolved',
      budgetClass: 'nation_monthly',
      participants: canonicalParticipants([entityRef('nation', owner.nationId)]),
      payload: { nationId: owner.nationId, reason: 'annexed' },
    });
  } else {
    let nextCapital = owner.capitalSettlementId;
    if (owner.capitalSettlementId === settlementId) {
      const populationOf = (id: string): number =>
        state.economy.settlements.find((settlement) => settlement.settlementId === id)?.population ?? 0;
      const maxPopulation = Math.max(...remainingOwnerMembers.map(populationOf));
      const candidates = remainingOwnerMembers
        .filter((id) => populationOf(id) === maxPopulation)
        .sort(compareStableIds);
      nextCapital = candidates[0]!;
    }
    const updatedOwner: CivicsNation = {
      ...owner,
      memberSettlementIds: remainingOwnerMembers,
      capitalSettlementId: nextCapital,
    };
    updatedNations = nations.map((nation) => {
      if (nation.nationId === owner.nationId) return updatedOwner;
      if (nation.nationId === winner.nationId) return updatedWinner;
      return nation;
    });
  }

  return {
    patch: { nations: updatedNations, nextNationSerial: state.civics.nextNationSerial },
    economyOperations: [],
    events,
  };
}

/**
 * Nation-side membership update for a newly founded village: assigns an
 * unowned settlement to the target nation, keeping members sorted and unique.
 * A settlement already owned by any nation (including the target) is rejected
 * unchanged, preserving exclusive ownership. The `settlement_nation_changed`
 * `founding` draft itself is produced by the villages rules (design §3.4).
 */
export function assignSettlementToNation(input: AssignSettlementInput): AssignSettlementResult {
  const target = input.nations.find((nation) => nation.nationId === input.nationId);
  if (target === undefined) return { nations: input.nations, assigned: false };
  if (input.nations.some((nation) => nation.memberSettlementIds.includes(input.settlementId))) {
    return { nations: input.nations, assigned: false };
  }
  const assignedNations = input.nations.map((nation) => (nation.nationId === input.nationId
    ? {
      ...nation,
      memberSettlementIds: sortedUniqueIds([...nation.memberSettlementIds, input.settlementId]),
    }
    : { ...nation, memberSettlementIds: [...nation.memberSettlementIds] }));
  return { nations: assignedNations, assigned: true };
}
