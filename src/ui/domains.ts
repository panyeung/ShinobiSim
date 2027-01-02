/**
 * M11 domain read contracts (design §5.2, §5.3, §5.6).
 *
 * Pure types and the single domain-kind table. Every domain DTO carries the
 * common `domain`/`scope`/`revision`/`actions` shape, optional selectable
 * `targets`, and only objective data exposed by the adapters (never native
 * engine state). `actions` entries are `{ kind, enabled, reason }`; `reason`
 * is `null` when enabled and a non-empty zh-CN explanation when disabled.
 */
import type {
  ArchiveGapDto,
  CapabilityLabel,
  CharacterLifeStatus,
  EngineId,
  HistoricalStartMonths,
  NarrativeEventDto,
  SessionScope,
} from './model';

export const DOMAIN_KINDS = [
  'creation',
  'map',
  'skills',
  'contracts',
  'combat',
  'family',
  'nations',
  'mystery',
  'legacy',
  'mods',
  'intel',
  'lore',
  'developer',
] as const;

export type DomainKind = (typeof DOMAIN_KINDS)[number];

export interface DomainQuery<K extends DomainKind = DomainKind> {
  readonly kind: K;
  /** Selected target (e.g. legend entry, mod scenario, snapshot). */
  readonly targetId?: string | null;
  /** Optional tab/section selector inside the domain. */
  readonly section?: string | null;
  readonly page?: number;
  readonly pageSize?: number;
  /** Read-only validation payload (mods `validate`); never a write. */
  readonly payload?: string;
}

export interface DomainTargetDto {
  readonly kind: string;
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface DomainActionDto {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
}

/**
 * One selectable option inside a domain DTO (blueprint, province, knowledge,
 * war target). `enabled`/`reason` follow the `DomainActionDto` rule: `reason`
 * is `null` when enabled and a non-empty zh-CN explanation when disabled.
 */
export interface DomainOptionDto {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason: string | null;
}

export interface DomainBaseDto<K extends DomainKind> {
  readonly domain: K;
  readonly scope: SessionScope | null;
  readonly revision: number;
  readonly targets?: readonly DomainTargetDto[];
  readonly actions: readonly DomainActionDto[];
}

/* ------------------------------------------------------------------------- */
/* Creation                                                                  */
/* ------------------------------------------------------------------------- */

export interface CreationProfessionDto {
  readonly id: string;
  readonly label: string;
  readonly detail: string | null;
}

export interface CreationCapabilityDto {
  readonly label: CapabilityLabel;
  readonly title: string;
  readonly description: string;
}

export interface CreationHistoricalStartDto {
  readonly months: HistoricalStartMonths;
  readonly label: string;
}

export interface CreationScenarioDto {
  readonly scenarioId: string;
  readonly label: string;
  readonly modIds: readonly string[];
  readonly ready: boolean;
  readonly reason: string | null;
}

export interface CreationDomainDto extends DomainBaseDto<'creation'> {
  readonly defaultProfile: EngineId;
  readonly professions: readonly CreationProfessionDto[];
  readonly capabilities: readonly CreationCapabilityDto[];
  readonly historicalStarts: readonly CreationHistoricalStartDto[];
  readonly scenarios: readonly CreationScenarioDto[];
}

/* ------------------------------------------------------------------------- */
/* Map                                                                       */
/* ------------------------------------------------------------------------- */

export interface MapProvinceDto {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly controlledPresent: boolean;
  readonly livingCharacters: number;
  readonly adjacentProvinceIds: readonly string[];
}

export interface ActiveTravelDto {
  readonly kind: 'free' | 'contract';
  readonly destinationProvinceId: string;
  readonly destinationLabel: string;
  readonly contractId: string | null;
  readonly remainingMonths: number | null;
}

export interface MapDomainDto extends DomainBaseDto<'map'> {
  readonly provinces: readonly MapProvinceDto[];
  readonly controlledProvinceId: string | null;
  readonly activeTravel: ActiveTravelDto | null;
}

/* ------------------------------------------------------------------------- */
/* Skills                                                                    */
/* ------------------------------------------------------------------------- */

export interface SkillDto {
  readonly id: string;
  readonly label: string;
  readonly xp: number;
  readonly masteryXp?: number;
  readonly known: boolean;
}

export interface ControlledActivityDto {
  readonly kind: 'training' | 'teaching' | 'travel' | 'other';
  readonly label: string;
  readonly skillId: string | null;
  readonly remainingMonths: number | null;
}

export interface SkillsDomainDto extends DomainBaseDto<'skills'> {
  readonly profession: { readonly id: string; readonly label: string } | null;
  readonly skills: readonly SkillDto[];
  readonly controlledActivity: ControlledActivityDto | null;
  readonly teachingMinXp: number;
  readonly knowledgeIds: readonly string[];
}

/* ------------------------------------------------------------------------- */
/* Contracts                                                                 */
/* ------------------------------------------------------------------------- */

export type ContractObjectiveDto =
  | { readonly kind: 'reach_province'; readonly targetProvinceId: string }
  | {
      readonly kind: 'deliver_resource';
      readonly resourceId: string;
      readonly quantity: number;
      readonly destinationAccountId: string;
    };

export interface ContractDto {
  readonly contractId: string;
  readonly status: 'open' | 'accepted' | 'completed' | 'failed' | 'cancelled';
  readonly statusLabel: string;
  readonly objective: ContractObjectiveDto;
  readonly objectiveLabel: string;
  readonly deadlineMonthIndex: number;
  readonly rewardResourceId: string;
  readonly rewardQuantity: number;
  readonly rewardLabel: string;
}

export interface ResourceBalanceDto {
  readonly resourceId: string;
  readonly label: string;
  readonly quantity: number;
}

export interface AccountDto {
  readonly accountId: string;
  readonly label: string;
  readonly balances: readonly ResourceBalanceDto[];
}

export interface ContractsDomainDto extends DomainBaseDto<'contracts'> {
  readonly controlledCharacterId: string | null;
  readonly contracts: readonly ContractDto[];
  readonly accounts: readonly AccountDto[];
}

/* ------------------------------------------------------------------------- */
/* Combat                                                                    */
/* ------------------------------------------------------------------------- */

export interface CombatCandidateDto {
  readonly characterId: string;
  readonly label: string;
  readonly status: CharacterLifeStatus;
  readonly locationId: string;
}

export interface CaptiveDto {
  readonly characterId: string;
  readonly label: string;
  readonly captorCharacterId: string | null;
  readonly canEscape: boolean;
  readonly canRelease: boolean;
}

export interface CombatDomainDto extends DomainBaseDto<'combat'> {
  readonly monthIndex: number;
  /**
   * M4 arena id for the controlled character's province (`shinobi-m4:arena-pN`);
   * ready to place in `StartCombatIntent.arenaId`. `null` when there is no
   * controlled character or no arena at the location.
   */
  readonly arenaId: string | null;
  /**
   * Technique id used by a `strike` order (M6: `shinobi-m4:technique-basic-strike`).
   * `null` means this engine offers no strike; pages hide that option.
   */
  readonly strikeTechniqueId: string | null;
  /** Fightable living peers at the controlled location (idle, not captive, vitality >= 1). */
  readonly allies: readonly CombatCandidateDto[];
  /** Same fightable set as `allies`; `targets` keeps every living peer for `avoid_conflict`. */
  readonly opponents: readonly CombatCandidateDto[];
  readonly captives: readonly CaptiveDto[];
}

/* ------------------------------------------------------------------------- */
/* Family                                                                    */
/* ------------------------------------------------------------------------- */

export interface KinDto {
  readonly characterId: string;
  readonly label: string;
  readonly relation: string;
  readonly status: CharacterLifeStatus;
}

export interface SuccessionEntryDto {
  readonly characterId: string;
  readonly label: string;
  readonly order: number;
  readonly tier: string;
}

export interface ClanDto {
  readonly clanId: string;
  readonly label: string;
  readonly leaderCharacterId: string | null;
  readonly leaderLabel: string | null;
  readonly activeMemberCount: number;
}

export interface DelegationDto {
  readonly delegationId: string;
  readonly officeId: string;
  /** Settlement name + 职权 (never the raw office id, which villages cannot localize). */
  readonly officeLabel: string;
  readonly delegateCharacterId: string;
  readonly delegateLabel: string;
  readonly permissions: readonly string[];
  /** zh-CN labels in the same order as `permissions` (covers combat.command delegations). */
  readonly permissionLabels: readonly string[];
  /** True only when the grantor is the controlled character and still holds that office. */
  readonly canRevoke: boolean;
  readonly expiresMonthIndex: number | null;
}

export interface FamilyDomainDto extends DomainBaseDto<'family'> {
  readonly controlledCharacterId: string | null;
  readonly kin: readonly KinDto[];
  /** Engine-ranked heirs (`rankPoliticsSuccessionHeirs`), Chinese tier names; empty when none. */
  readonly succession: readonly SuccessionEntryDto[];
  readonly clans: readonly ClanDto[];
  readonly delegations: readonly DelegationDto[];
  readonly delegationOptions: {
    /** Current month; a delegation expiring this month is still active through it. */
    readonly minExpiresMonthIndex: number;
    /** Offices held by the controlled character only; permissions sorted by id. */
    readonly offices: readonly {
      readonly officeId: string;
      readonly label: string;
      readonly permissions: readonly { readonly id: string; readonly label: string }[];
    }[];
    /** Living characters other than the controlled character. */
    readonly delegates: readonly DomainTargetDto[];
  };
}

/* ------------------------------------------------------------------------- */
/* Nations                                                                   */
/* ------------------------------------------------------------------------- */

export interface NationDto {
  readonly nationId: string;
  readonly label: string;
  readonly capitalSettlementId: string;
  readonly memberSettlementIds: readonly string[];
  readonly rulerCharacterId: string | null;
  readonly rulerLabel: string | null;
  readonly legitimacyBP: number;
  readonly atWar: boolean;
  readonly warId: string | null;
  readonly warRole: 'aggressor' | 'defender' | null;
  readonly truceUntilMonthIndex: number | null;
}

export interface SettlementCivicsDto {
  readonly settlementId: string;
  readonly label: string;
  readonly provinceId: string;
  readonly provinceLabel: string;
  readonly population: number;
  readonly nationId: string;
  readonly nationLabel: string | null;
  readonly isVillage: boolean;
  readonly authorityHolderId: string | null;
  readonly authorityHolderLabel: string | null;
  readonly institutionIds: readonly string[];
}

export interface InstitutionRoleDto {
  readonly slotId: string;
  readonly slotLabel: string;
  readonly holderCharacterId: string | null;
  readonly holderLabel: string | null;
}

export interface InstitutionDto {
  readonly institutionId: string;
  readonly label: string;
  readonly blueprintId: string;
  readonly blueprintLabel: string;
  readonly settlementId: string;
  readonly settlementLabel: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly roles: readonly InstitutionRoleDto[];
  readonly unpaidMonths: number;
  readonly vacantMonths: number;
  readonly decliningMonths: number;
}

export interface KnowledgeDto {
  readonly knowledgeId: string;
  readonly label: string;
  readonly status: string;
  /** zh-CN status label from `m6.knowledge.status*`. */
  readonly statusLabel: string;
  readonly carrierCount: number;
  readonly archivedInInstitutionId: string | null;
  /** Research points + monthly materials text; `null` when the knowledge is not researchable. */
  readonly researchCostText: string | null;
  /** zh-CN prerequisite knowledge names from pinned content. */
  readonly prerequisiteLabels: readonly string[];
}

export interface ResearchDto {
  readonly projectId: string;
  readonly label: string;
  readonly institutionId: string;
  readonly institutionLabel: string;
  readonly knowledgeId: string;
  readonly knowledgeLabel: string;
  readonly points: number;
  readonly requiredPoints: number | null;
  readonly stalledMonths: number;
  readonly materialsPerMonth: number | null;
}

export interface WarDto {
  readonly warId: string;
  readonly label: string;
  readonly aggressorNationId: string;
  readonly aggressorLabel: string;
  readonly defenderNationId: string;
  readonly defenderLabel: string;
  readonly declaredMonthIndex: number;
  readonly durationMonths: number;
  readonly score: number;
  readonly totalFood: number;
  readonly totalMaterials: number;
  readonly totalCasualties: number;
  readonly truceUntilMonthIndex: number | null;
  /** Peace proposal availability for this war (`m6ProposePeaceAvailability`). */
  readonly peace: { readonly enabled: boolean; readonly reason: string | null };
}

export interface NationsDomainDto extends DomainBaseDto<'nations'> {
  readonly nations: readonly NationDto[];
  readonly settlements: readonly SettlementCivicsDto[];
  readonly institutions: readonly InstitutionDto[];
  readonly knowledge: readonly KnowledgeDto[];
  readonly research: readonly ResearchDto[];
  readonly wars: readonly WarDto[];
  /** All 6 blueprints with cost/upkeep text, slot labels and required knowledge. */
  readonly blueprints: readonly {
    readonly blueprintId: string;
    readonly label: string;
    readonly costText: string;
    readonly upkeepText: string;
    readonly slotLabels: readonly string[];
    readonly requiredKnowledge: { readonly label: string; readonly known: boolean } | null;
  }[];
  /** Every settlement, sorted: has available option, controlled held office, then id. */
  readonly institutionSites: readonly {
    readonly settlementId: string;
    readonly label: string;
    readonly blueprints: readonly DomainOptionDto[];
  }[];
  /** Founding cost text; numbers equal the `M6_FOUNDING_*` constants. */
  readonly villageCostText: string;
  /** Every settlement with each adjacent province and its eligible governors. */
  readonly villageSites: readonly {
    readonly settlementId: string;
    readonly label: string;
    readonly provinces: readonly (DomainOptionDto & { readonly governors: readonly DomainTargetDto[] })[];
  }[];
  /** Running academies with every knowledge option and its availability. */
  readonly researchSites: readonly {
    readonly institutionId: string;
    readonly label: string;
    readonly knowledge: readonly DomainOptionDto[];
  }[];
  /** Declare-war options, excluding the nation ruled by the controlled character. */
  readonly warTargets: readonly DomainOptionDto[];
}

/* ------------------------------------------------------------------------- */
/* Mystery (M9 supernatural)                                                 */
/* ------------------------------------------------------------------------- */

export interface MysteryRuinDto {
  readonly ruinId: string;
  readonly label: string;
  readonly provinceId: string;
  readonly provinceLabel: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly wardBroken: boolean;
  readonly explorationCount: number;
  readonly maxExplorations: number;
  readonly erosionMonths: number;
  readonly collapseMonths: number;
  readonly heldArtifactId: string | null;
  readonly remainingRelicBlueprintId: string | null;
  readonly boundRealmId: string;
  readonly boundRealmStatus: string;
}

export interface MysteryRefDto {
  readonly kind: string;
  readonly id: string | null;
  readonly label: string;
}

export interface MysteryArtifactDto {
  readonly artifactId: string;
  readonly label: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly holder: MysteryRefDto;
  readonly bandBP: number;
  readonly capability: string;
  readonly capabilityLabel: string;
  readonly provenance: readonly MysteryRefDto[];
}

export interface MysteryCreatureDto {
  readonly creatureId: string;
  readonly label: string;
  readonly provinceId: string;
  readonly provinceLabel: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly mightBP: number;
  readonly cooldownUntilMonthIndex: number | null;
}

export interface MysteryPactDto {
  readonly pactId: string;
  readonly label: string;
  readonly pactKind: string;
  readonly pactKindLabel: string;
  readonly patron: MysteryRefDto;
  readonly partnerCharacterId: string;
  readonly partnerLabel: string;
  readonly settlementId: string;
  readonly settlementLabel: string;
  readonly titheResourceId: string;
  readonly titheResourceLabel: string;
  readonly titheAmount: number;
  readonly expiresMonthIndex: number;
  readonly maxTermMonths: number;
  readonly breachCount: number;
  readonly trigger: string;
  readonly triggerLabel: string;
}

export interface MysteryRealmDto {
  readonly realmId: string;
  readonly label: string;
  readonly gateRuinId: string;
  readonly gateRuinStatus: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly visitorCharacterId: string | null;
  readonly visitorLabel: string | null;
  readonly enteredMonthIndex: number | null;
  readonly monthsInside: number;
  readonly maxStayMonths: number;
  readonly trapMonths: number;
  readonly maxTrapMonths: number;
  readonly trialPasses: number;
  readonly trialsToBlessing: number;
  readonly fails: number;
  readonly maxFails: number;
  readonly hiddenRelicAvailable: boolean;
}

export interface MysteryBreakthroughDto {
  readonly breakthroughId: string;
  readonly characterId: string;
  readonly characterLabel: string;
  readonly pathId: string;
  readonly pathLabel: string;
  readonly tier: string;
  readonly achievedMonthIndex: number;
  readonly wearMonths: number;
  readonly status: string;
  readonly statusLabel: string;
  readonly endedMonthIndex: number | null;
  readonly endReason: string | null;
  readonly effectiveTierBonusBP: number;
  readonly decayStartMonths: number;
  readonly endMonths: number;
}

export interface MysteryDomainDto extends DomainBaseDto<'mystery'> {
  readonly ruins: readonly MysteryRuinDto[];
  readonly artifacts: readonly MysteryArtifactDto[];
  readonly creatures: readonly MysteryCreatureDto[];
  readonly pacts: readonly MysteryPactDto[];
  readonly realms: readonly MysteryRealmDto[];
  readonly breakthroughs: readonly MysteryBreakthroughDto[];
  readonly maxAwakenedBeings: number;
  readonly maxAwakenedPerCharacter: number;
}

/* ------------------------------------------------------------------------- */
/* Legacy (M9 history, snapshots, branches, legends)                         */
/* ------------------------------------------------------------------------- */

export interface LegacyStartWindowDto {
  readonly open: boolean;
  readonly startMonth: number | null;
  readonly latestMonth: number | null;
  readonly selectedCharacterId: string | null;
  readonly closedReason: string | null;
}

export interface LegacyBranchDto {
  readonly branchId: string;
  readonly label: string;
  readonly parentBranchId: string | null;
  readonly compatibility: string;
  readonly isMain: boolean;
}

export interface LegacySnapshotDto {
  readonly snapshotId: string;
  readonly label: string;
  readonly branchId: string;
  readonly createdMonthIndex: number | null;
}

export interface LegacyLegendEntryDto {
  readonly entryId: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly title: string;
  readonly detail: string;
  readonly monthIndex: number | null;
}

export interface LegacyLegendsPageDto {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
  readonly entries: readonly LegacyLegendEntryDto[];
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
}

export interface LegacyDomainDto extends DomainBaseDto<'legacy'> {
  readonly startWindow: LegacyStartWindowDto;
  readonly startCharacters: readonly DomainTargetDto[];
  readonly branches: readonly LegacyBranchDto[];
  readonly snapshots: readonly LegacySnapshotDto[];
  readonly legends: LegacyLegendsPageDto;
  readonly maxBranches: number;
  readonly maxSnapshotsPerBranch: number;
  readonly archiveGap: ArchiveGapDto;
}

/* ------------------------------------------------------------------------- */
/* Mods and scenarios                                                        */
/* ------------------------------------------------------------------------- */

export interface ModDto {
  readonly modId: string;
  readonly name: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly mode: string;
  readonly pinnedByWorld: boolean;
  readonly dependencies: readonly string[];
  readonly conflicts: readonly string[];
}

export interface ScenarioDto {
  readonly scenarioId: string;
  readonly label: string;
  readonly modIds: readonly string[];
  readonly modClosureReady: boolean;
  readonly reason: string | null;
  readonly supportsHistorical: boolean;
}

export interface ModValidationDto {
  readonly ok: boolean;
  readonly code: string | null;
  readonly lines: readonly string[];
  readonly packageHash: string | null;
  readonly contentHash: string | null;
}

export interface ModsDomainDto extends DomainBaseDto<'mods'> {
  readonly mods: readonly ModDto[];
  readonly scenarios: readonly ScenarioDto[];
  readonly validation: ModValidationDto | null;
  readonly sessionEngine: EngineId | null;
  readonly modManagementAllowed: boolean;
  readonly modManagementReason: string | null;
}

/* ------------------------------------------------------------------------- */
/* Intel, lore and developer                                                 */
/* ------------------------------------------------------------------------- */

export interface IntelFactDto {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly monthIndex: number | null;
  readonly source: string;
}

export interface IntelDomainDto extends DomainBaseDto<'intel'> {
  readonly facts: readonly IntelFactDto[];
}

export interface LoreEntryDto {
  readonly id: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly label: string;
  readonly detail: string;
  readonly source: string;
}

export interface LoreDomainDto extends DomainBaseDto<'lore'> {
  readonly entries: readonly LoreEntryDto[];
}

export interface DeveloperCharacterDto {
  readonly characterId: string;
  readonly label: string;
  readonly templateId: string;
  readonly locationId: string;
  readonly ageMonths: number;
  readonly status: CharacterLifeStatus;
  readonly controlled: boolean;
}

export interface DeveloperDomainDto extends DomainBaseDto<'developer'> {
  readonly characters: readonly DeveloperCharacterDto[];
  readonly templates: readonly DomainTargetDto[];
  readonly locations: readonly DomainTargetDto[];
  readonly lifespan: {
    readonly minBp: number;
    readonly maxBp: number;
    readonly defaultBp: number;
    readonly currentBp: number | null;
  };
  readonly developerEnabled: boolean;
}

/** Convenience re-export for pages that render event rows alongside domains. */
export type DomainEventDto = NarrativeEventDto;

export interface DomainDtoMap {
  creation: CreationDomainDto;
  map: MapDomainDto;
  skills: SkillsDomainDto;
  contracts: ContractsDomainDto;
  combat: CombatDomainDto;
  family: FamilyDomainDto;
  nations: NationsDomainDto;
  mystery: MysteryDomainDto;
  legacy: LegacyDomainDto;
  mods: ModsDomainDto;
  intel: IntelDomainDto;
  lore: LoreDomainDto;
  developer: DeveloperDomainDto;
}

export type DomainDto<K extends DomainKind> = DomainDtoMap[K];
