import { compareStableIds } from './ids';
import { findContentRegistry } from './registry';
import { m6Content } from './m6Content';
import type { M6WorldState } from './m6Types';
import { deriveNationRuler, type NationsCharacter, type NationsClan } from '../civics/nations';
import type { CivicsKnowledgeEffectContent } from '../civics/economyEffects';
import type {
  CivicsBlueprintId,
  CivicsInstitutionStatus,
  CivicsKnowledgeStatus,
} from '../civics/types';

/** Read-only M6 query surface (design §6.2). Every function returns sorted rows only. */

export interface M6NationQueryRow {
  readonly nationId: string;
  readonly capitalSettlementId: string;
  readonly memberSettlementIds: readonly string[];
  readonly rulingClanId: string;
  readonly rulerCharacterId: string | null;
  readonly legitimacyBP: number;
  readonly vacantMonths: number;
  readonly foundedMonthIndex: number;
  readonly atWar: boolean;
  readonly warId: string | null;
  readonly warRole: 'aggressor' | 'defender' | null;
  readonly truceUntilMonthIndex: number | null;
}

export function listNations(state: M6WorldState): M6NationQueryRow[] {
  const characters: NationsCharacter[] = state.characters.map((character) => ({
    characterId: character.characterId,
    status: character.status,
  }));
  const clans: NationsClan[] = state.politics.clans.map((clan) => ({
    clanId: clan.clanId,
    leaderCharacterId: clan.leaderCharacterId,
  }));
  return [...state.civics.nations]
    .sort((left, right) => compareStableIds(left.nationId, right.nationId))
    .map((nation) => {
      const war = state.civics.wars.find((entry) =>
        entry.aggressorNationId === nation.nationId || entry.defenderNationId === nation.nationId) ?? null;
      const truce = state.civics.truces.find((entry) =>
        entry.nationIdLow === nation.nationId || entry.nationIdHigh === nation.nationId) ?? null;
      return {
        nationId: nation.nationId,
        capitalSettlementId: nation.capitalSettlementId,
        memberSettlementIds: [...nation.memberSettlementIds],
        rulingClanId: nation.rulingClanId,
        rulerCharacterId: deriveNationRuler(nation, clans, characters),
        legitimacyBP: nation.legitimacyBP,
        vacantMonths: nation.vacantMonths,
        foundedMonthIndex: nation.foundedMonthIndex,
        atWar: war !== null,
        warId: war?.warId ?? null,
        warRole: war === null ? null : war.aggressorNationId === nation.nationId ? 'aggressor' : 'defender',
        truceUntilMonthIndex: truce?.untilMonthIndex ?? null,
      };
    });
}

export interface M6SettlementCivicsQueryRow {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
  readonly nationId: string;
  readonly isVillage: boolean;
  readonly villageSerial: number | null;
  readonly authorityOfficeId: string | null;
  readonly authorityHolderId: string | null;
  readonly institutionIds: readonly string[];
}

export function listSettlementsCivics(state: M6WorldState): M6SettlementCivicsQueryRow[] {
  const villageBySettlement = new Map(state.civics.villages.map((village) => [village.settlementId, village]));
  const officeById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  return [...state.economy.settlements]
    .sort((left, right) => compareStableIds(left.settlementId, right.settlementId))
    .map((settlement) => {
      const village = villageBySettlement.get(settlement.settlementId);
      const nation = state.civics.nations.find((entry) => entry.memberSettlementIds.includes(settlement.settlementId));
      const officeId = state.politics.settlementAuthorityById[settlement.settlementId] ?? null;
      const office = officeId === null ? undefined : officeById.get(officeId);
      return {
        settlementId: settlement.settlementId,
        provinceId: settlement.provinceId,
        population: settlement.population,
        nationId: nation?.nationId ?? '',
        isVillage: village !== undefined,
        villageSerial: village?.serial ?? null,
        authorityOfficeId: officeId,
        authorityHolderId: office?.holderId ?? null,
        institutionIds: state.civics.institutions
          .filter((institution) => institution.settlementId === settlement.settlementId)
          .map((institution) => institution.institutionId)
          .sort(compareStableIds),
      };
    });
}

export interface M6InstitutionQueryRow {
  readonly institutionId: string;
  readonly blueprintId: CivicsBlueprintId;
  readonly settlementId: string;
  readonly status: CivicsInstitutionStatus;
  readonly foundedMonthIndex: number;
  readonly roles: readonly { readonly slotId: string; readonly holderCharacterId: string | null }[];
  readonly unpaidMonths: number;
  readonly vacantMonths: number;
  readonly decliningMonths: number;
}

export function listInstitutions(state: M6WorldState): M6InstitutionQueryRow[] {
  return [...state.civics.institutions]
    .sort((left, right) => compareStableIds(left.institutionId, right.institutionId))
    .map((institution) => ({
      institutionId: institution.institutionId,
      blueprintId: institution.blueprintId,
      settlementId: institution.settlementId,
      status: institution.status,
      foundedMonthIndex: institution.foundedMonthIndex,
      roles: Object.entries(institution.roles)
        .map(([slotId, holderCharacterId]) => ({ slotId, holderCharacterId }))
        .sort((left, right) => compareStableIds(left.slotId, right.slotId)),
      unpaidMonths: institution.unpaidMonths,
      vacantMonths: institution.vacantMonths,
      decliningMonths: institution.decliningMonths,
    }));
}

export interface M6KnowledgeQueryRow {
  readonly knowledgeId: string;
  readonly name: string | null;
  readonly status: CivicsKnowledgeStatus;
  readonly inventedMonthIndex: number | null;
  readonly inventorId: string | null;
  readonly carrierIds: readonly string[];
  readonly carrierCount: number;
  readonly archivedInInstitutionId: string | null;
  readonly isArchived: boolean;
  readonly effect: CivicsKnowledgeEffectContent | null;
}

export function listKnowledge(state: M6WorldState): M6KnowledgeQueryRow[] {
  const registry = findContentRegistry(state.content.hash);
  let content: ReturnType<typeof m6Content> | null = null;
  if (registry) {
    try {
      content = m6Content(registry);
    } catch {
      content = null;
    }
  }
  return state.civics.knowledge.map((entry) => {
    let name: string | null = null;
    let effect: CivicsKnowledgeEffectContent | null = null;
    if (content) {
      try {
        const record = content.knowledgeEntry(entry.knowledgeId);
        name = record.name;
        effect = record.effect;
      } catch {
        name = null;
        effect = null;
      }
    }
    return {
      knowledgeId: entry.knowledgeId,
      name,
      status: entry.status,
      inventedMonthIndex: entry.inventedMonthIndex,
      inventorId: entry.inventorId,
      carrierIds: [...entry.carrierIds],
      carrierCount: entry.carrierIds.length,
      archivedInInstitutionId: entry.archivedInInstitutionId,
      isArchived: entry.archivedInInstitutionId !== null,
      effect,
    };
  });
}

export interface M6ResearchQueryRow {
  readonly projectId: string;
  readonly institutionId: string;
  readonly knowledgeId: string;
  readonly startedMonthIndex: number;
  readonly points: number;
  readonly stalledMonths: number;
  readonly overshootMonths: number;
  readonly requiredPoints: number | null;
  readonly materialsPerMonth: number | null;
  readonly scholarIds: readonly string[];
}

export function listResearch(state: M6WorldState): M6ResearchQueryRow[] {
  const registry = findContentRegistry(state.content.hash);
  let content: ReturnType<typeof m6Content> | null = null;
  if (registry) {
    try {
      content = m6Content(registry);
    } catch {
      content = null;
    }
  }
  const characterById = new Map<string, M6WorldState['characters'][number]>(
    state.characters.map((character) => [String(character.characterId), character]),
  );
  const institutionById = new Map(state.civics.institutions.map((institution) => [institution.institutionId, institution]));
  return [...state.civics.research]
    .sort((left, right) => compareStableIds(left.projectId, right.projectId))
    .map((project) => {
      let requiredPoints: number | null = null;
      let materialsPerMonth: number | null = null;
      if (content) {
        try {
          const record = content.knowledgeEntry(project.knowledgeId);
          requiredPoints = record.researchPoints;
          materialsPerMonth = record.materialsPerMonth;
        } catch {
          requiredPoints = null;
          materialsPerMonth = null;
        }
      }
      const institution = institutionById.get(project.institutionId);
      const scholarIds = institution === undefined
        ? []
        : [...new Set(Object.values(institution.roles).filter((holder): holder is string => holder !== null))]
          .filter((holderId) => characterById.get(holderId)?.status === 'living')
          .sort(compareStableIds);
      return {
        projectId: project.projectId,
        institutionId: project.institutionId,
        knowledgeId: project.knowledgeId,
        startedMonthIndex: project.startedMonthIndex,
        points: project.points,
        stalledMonths: project.stalledMonths,
        overshootMonths: project.overshootMonths,
        requiredPoints,
        materialsPerMonth,
        scholarIds,
      };
    });
}

export interface M6WarCostQuery {
  readonly foodA: number;
  readonly matsA: number;
  readonly foodD: number;
  readonly matsD: number;
  readonly casualtiesA: number;
  readonly casualtiesD: number;
}

export interface M6WarQueryRow {
  readonly warId: string;
  readonly aggressorNationId: string;
  readonly defenderNationId: string;
  readonly declaredMonthIndex: number;
  readonly durationMonths: number;
  readonly score: number;
  readonly cost: M6WarCostQuery;
  readonly totalFood: number;
  readonly totalMaterials: number;
  readonly totalCasualties: number;
}

export function listWars(state: M6WorldState): M6WarQueryRow[] {
  return [...state.civics.wars]
    .sort((left, right) => compareStableIds(left.warId, right.warId))
    .map((war) => {
      const cost: M6WarCostQuery = { ...war.cost };
      return {
        warId: war.warId,
        aggressorNationId: war.aggressorNationId,
        defenderNationId: war.defenderNationId,
        declaredMonthIndex: war.declaredMonthIndex,
        durationMonths: state.clock.monthIndex - war.declaredMonthIndex + 1,
        score: war.score,
        cost,
        totalFood: cost.foodA + cost.foodD,
        totalMaterials: cost.matsA + cost.matsD,
        totalCasualties: cost.casualtiesA + cost.casualtiesD,
      };
    });
}
