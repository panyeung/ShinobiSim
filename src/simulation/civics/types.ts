/**
 * Civics base types and frozen catalogs (M6 design §3.1-§3.4, §4.1).
 * This module is deliberately dependency-free: the core M6 contract layer
 * (m6Types.ts) imports these types, never the other way around.
 */

export const CIVICS_BLUEPRINT_IDS = [
  'shinobi-m6:blueprint-granary',
  'shinobi-m6:blueprint-workshop',
  'shinobi-m6:blueprint-academy',
  'shinobi-m6:blueprint-archive',
  'shinobi-m6:blueprint-garrison',
  'shinobi-m6:blueprint-council',
] as const;
export type CivicsBlueprintId = (typeof CIVICS_BLUEPRINT_IDS)[number];

export const CIVICS_KNOWLEDGE_IDS = [
  'shinobi-m6:knowledge-01',
  'shinobi-m6:knowledge-02',
  'shinobi-m6:knowledge-03',
  'shinobi-m6:knowledge-04',
  'shinobi-m6:knowledge-05',
  'shinobi-m6:knowledge-06',
  'shinobi-m6:knowledge-07',
  'shinobi-m6:knowledge-08',
  'shinobi-m6:knowledge-09',
  'shinobi-m6:knowledge-10',
  'shinobi-m6:knowledge-11',
  'shinobi-m6:knowledge-12',
] as const;
export type CivicsKnowledgeId = (typeof CIVICS_KNOWLEDGE_IDS)[number];

export const CIVICS_INITIAL_KNOWLEDGE_IDS = [
  'shinobi-m6:knowledge-01',
  'shinobi-m6:knowledge-02',
  'shinobi-m6:knowledge-03',
  'shinobi-m6:knowledge-04',
] as const;

/** Frozen prerequisite DAG (design §3.3). */
export const CIVICS_KNOWLEDGE_PREREQUISITES: Readonly<Record<CivicsKnowledgeId, readonly CivicsKnowledgeId[]>> = Object.freeze({
  'shinobi-m6:knowledge-01': Object.freeze([]),
  'shinobi-m6:knowledge-02': Object.freeze([]),
  'shinobi-m6:knowledge-03': Object.freeze([]),
  'shinobi-m6:knowledge-04': Object.freeze([]),
  'shinobi-m6:knowledge-05': Object.freeze(['shinobi-m6:knowledge-01'] as const),
  'shinobi-m6:knowledge-06': Object.freeze(['shinobi-m6:knowledge-02'] as const),
  'shinobi-m6:knowledge-07': Object.freeze(['shinobi-m6:knowledge-04'] as const),
  'shinobi-m6:knowledge-08': Object.freeze(['shinobi-m6:knowledge-04'] as const),
  'shinobi-m6:knowledge-09': Object.freeze(['shinobi-m6:knowledge-03'] as const),
  'shinobi-m6:knowledge-10': Object.freeze(['shinobi-m6:knowledge-03', 'shinobi-m6:knowledge-09'] as const),
  'shinobi-m6:knowledge-11': Object.freeze(['shinobi-m6:knowledge-03'] as const),
  'shinobi-m6:knowledge-12': Object.freeze(['shinobi-m6:knowledge-11'] as const),
});

/** Frozen blueprint role slots (design §3.2). */
export const CIVICS_BLUEPRINT_SLOT_IDS: Readonly<Record<CivicsBlueprintId, readonly string[]>> = Object.freeze({
  'shinobi-m6:blueprint-granary': Object.freeze(['steward']),
  'shinobi-m6:blueprint-workshop': Object.freeze(['steward']),
  'shinobi-m6:blueprint-academy': Object.freeze(['scholar-1', 'scholar-2']),
  'shinobi-m6:blueprint-archive': Object.freeze(['keeper']),
  'shinobi-m6:blueprint-garrison': Object.freeze(['captain']),
  'shinobi-m6:blueprint-council': Object.freeze(['speaker']),
});

/** Blueprints that require a known knowledge entry before being active (design §3.2). */
export const CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE: Readonly<Record<CivicsBlueprintId, CivicsKnowledgeId | null>> = Object.freeze({
  'shinobi-m6:blueprint-granary': null,
  'shinobi-m6:blueprint-workshop': null,
  'shinobi-m6:blueprint-academy': null,
  'shinobi-m6:blueprint-archive': 'shinobi-m6:knowledge-03',
  'shinobi-m6:blueprint-garrison': null,
  'shinobi-m6:blueprint-council': null,
});

export const CIVICS_INSTITUTION_STATUSES = ['active', 'declining'] as const;
export type CivicsInstitutionStatus = (typeof CIVICS_INSTITUTION_STATUSES)[number];

export const CIVICS_KNOWLEDGE_STATUSES = ['known', 'unknown', 'lost'] as const;
export type CivicsKnowledgeStatus = (typeof CIVICS_KNOWLEDGE_STATUSES)[number];

export const CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID = 'shinobi-m3:authority-office';

/** Village settlement ID `shinobi-m6:settlement-v1..v4` (design §1/§4.1). */
export function civicsVillageSettlementId(serial: number): string {
  return `shinobi-m6:settlement-v${serial}`;
}

/** Village authority office ID `shinobi-m6:office-authority-v1..v4` (design §4.1). */
export function civicsVillageOfficeId(serial: number): string {
  return `shinobi-m6:office-authority-v${serial}`;
}

export interface CivicsNation {
  nationId: string;
  capitalSettlementId: string;
  memberSettlementIds: string[];
  rulingClanId: string;
  legitimacyBP: number;
  lastKnownRulerId: string | null;
  vacantMonths: number;
  foundedMonthIndex: number;
  lastSecessionMonthIndex: number | null;
}

export interface CivicsVillage {
  settlementId: string;
  serial: number;
  parentSettlementId: string;
  provinceId: string;
  officeId: string;
  governorCharacterId: string | null;
  foundedMonthIndex: number;
}

export interface CivicsInstitution {
  institutionId: string;
  blueprintId: CivicsBlueprintId;
  settlementId: string;
  status: CivicsInstitutionStatus;
  foundedMonthIndex: number;
  roles: Record<string, string | null>;
  unpaidMonths: number;
  vacantMonths: number;
  decliningMonths: number;
}

export interface CivicsKnowledge {
  knowledgeId: CivicsKnowledgeId;
  status: CivicsKnowledgeStatus;
  inventedMonthIndex: number | null;
  inventorId: string | null;
  carrierIds: string[];
  archivedInInstitutionId: string | null;
}

export interface CivicsResearch {
  projectId: string;
  institutionId: string;
  knowledgeId: CivicsKnowledgeId;
  startedMonthIndex: number;
  points: number;
  stalledMonths: number;
  overshootMonths: number;
}

export interface CivicsWarCost {
  foodA: number;
  matsA: number;
  foodD: number;
  matsD: number;
  casualtiesA: number;
  casualtiesD: number;
}

export interface CivicsWar {
  warId: string;
  aggressorNationId: string;
  defenderNationId: string;
  declaredMonthIndex: number;
  score: number;
  cost: CivicsWarCost;
  vacantMonthsA: number;
  vacantMonthsD: number;
}

export interface CivicsTruce {
  nationIdLow: string;
  nationIdHigh: string;
  untilMonthIndex: number;
}

export interface CivicsParentCooldown {
  settlementId: string;
  untilMonthIndex: number;
}

export interface CivicsState {
  nextNationSerial: number;
  nextInstitutionSerial: number;
  nextWarSerial: number;
  nextProjectSerial: number;
  nations: CivicsNation[];
  villages: CivicsVillage[];
  institutions: CivicsInstitution[];
  knowledge: CivicsKnowledge[];
  research: CivicsResearch[];
  wars: CivicsWar[];
  truces: CivicsTruce[];
  casualtiesTotal: number;
  lastVillageFoundedMonthIndex: number | null;
  parentCooldowns: CivicsParentCooldown[];
}
