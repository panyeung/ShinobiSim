/**
 * M7 supernatural pure-rule types (design §2.5, §4.1).
 * This module is deliberately dependency-free: it imports nothing from core,
 * persistence, workers or app. The core contract layer (`core/m7Types.ts`)
 * imports these enums and projection types, never the other way around.
 */

export const M7_ARTIFACT_CAPABILITIES = [
  'sealing',
  'warding',
  'insight',
  'binding',
  'sustaining',
] as const;
export type M7ArtifactCapability = (typeof M7_ARTIFACT_CAPABILITIES)[number];

export const M7_RUIN_STATUSES = ['sealed', 'open', 'depleted', 'collapsed'] as const;
export type M7RuinStatus = (typeof M7_RUIN_STATUSES)[number];

export const M7_ARTIFACT_STATUSES = ['intact', 'destroyed'] as const;
export type M7ArtifactStatus = (typeof M7_ARTIFACT_STATUSES)[number];

export const M7_ARTIFACT_HOLDER_KINDS = [
  'character',
  'settlement',
  'ruin',
  'creature',
  'none',
] as const;
export type M7ArtifactHolderKind = (typeof M7_ARTIFACT_HOLDER_KINDS)[number];

export const M7_PROVENANCE_REF_KINDS = [
  'character',
  'settlement',
  'ruin',
  'creature',
  'none',
] as const;
export type M7ProvenanceRefKind = (typeof M7_PROVENANCE_REF_KINDS)[number];

export const M7_PROVENANCE_KINDS = [
  'recorded',
  'inherited',
  'gifted',
  'lost',
  'realm_granted',
  'destroyed',
] as const;
export type M7ProvenanceKind = (typeof M7_PROVENANCE_KINDS)[number];

export const M7_CREATURE_STATUSES = ['active', 'dead'] as const;
export type M7CreatureStatus = (typeof M7_CREATURE_STATUSES)[number];

export const M7_CREATURE_GOAL_KINDS = ['wander', 'guard', 'hoard', 'hunt', 'seek_pact'] as const;
export type M7CreatureGoalKind = (typeof M7_CREATURE_GOAL_KINDS)[number];

export const M7_CREATURE_MEMORY_KINDS = [
  'attacked',
  'pacted',
  'pact_broken',
  'driven_off',
  'sighted',
] as const;
export type M7CreatureMemoryKind = (typeof M7_CREATURE_MEMORY_KINDS)[number];

export const M7_CREATURE_OBLIGATION_KINDS = ['tithe_watch', 'pact_service'] as const;
export type M7CreatureObligationKind = (typeof M7_CREATURE_OBLIGATION_KINDS)[number];

export const M7_PACT_KINDS = [
  'beast_bond',
  'spirit_covenant',
  'guardian_ward',
  'forbidden_bargain',
] as const;
export type M7PactKind = (typeof M7_PACT_KINDS)[number];

export const M7_PATRON_KINDS = ['creature', 'ruin', 'realm'] as const;
export type M7PatronKind = (typeof M7_PATRON_KINDS)[number];

export const M7_TITHE_RESOURCE_IDS = ['food', 'materials'] as const;
export type M7TitheResourceId = (typeof M7_TITHE_RESOURCE_IDS)[number];

export const M7_PACT_TRIGGERS = ['player', 'npc'] as const;
export type M7PactTrigger = (typeof M7_PACT_TRIGGERS)[number];

export const M7_REALM_STATUSES = ['sealed', 'open'] as const;
export type M7RealmStatus = (typeof M7_REALM_STATUSES)[number];

export const M7_AWAKENED_STATUSES = ['active', 'ended'] as const;
export type M7AwakenedStatus = (typeof M7_AWAKENED_STATUSES)[number];

export const M7_AWAKENED_END_REASONS = ['aged', 'deceased'] as const;
export type M7AwakenedEndReason = (typeof M7_AWAKENED_END_REASONS)[number];

/** Pure-rule projection of one ruin record (design §4.1). */
export interface M7SupernaturalRuinView {
  readonly ruinId: string;
  readonly blueprintId: string;
  readonly provinceId: string;
  readonly status: M7RuinStatus;
  readonly wardBroken: boolean;
  readonly explorationCount: number;
  readonly erosionMonths: number;
  readonly heldArtifactId: string | null;
  readonly remainingRelicBlueprintId: string | null;
}

export interface M7SupernaturalRefView {
  readonly kind: M7ProvenanceRefKind;
  readonly id: string | null;
}

export interface M7SupernaturalProvenanceEntryView {
  readonly monthIndex: number;
  readonly eventId: string;
  readonly kind: M7ProvenanceKind;
  readonly fromRef: M7SupernaturalRefView;
  readonly toRef: M7SupernaturalRefView;
}

export interface M7SupernaturalArtifactView {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly status: M7ArtifactStatus;
  readonly holder: M7SupernaturalRefView;
  readonly provenance: readonly M7SupernaturalProvenanceEntryView[];
}

export interface M7SupernaturalCreatureGoalView {
  readonly goalId: string;
  readonly kind: M7CreatureGoalKind;
  readonly targetRef: M7SupernaturalRefView | null;
  readonly startedMonthIndex: number;
  readonly expiresMonthIndex: number | null;
}

export interface M7SupernaturalCreatureMemoryView {
  readonly memoryId: string;
  readonly monthIndex: number;
  readonly kind: M7CreatureMemoryKind;
  readonly characterId: string | null;
  readonly settlementId: string | null;
}

export interface M7SupernaturalCreatureObligationView {
  readonly pactId: string;
  readonly kind: M7CreatureObligationKind;
  readonly dueMonthIndex: number | null;
}

export interface M7SupernaturalCreatureView {
  readonly creatureId: string;
  readonly speciesId: string;
  readonly provinceId: string;
  readonly status: M7CreatureStatus;
  readonly goals: readonly M7SupernaturalCreatureGoalView[];
  readonly memory: readonly M7SupernaturalCreatureMemoryView[];
  readonly obligations: readonly M7SupernaturalCreatureObligationView[];
  readonly cooldownUntilMonthIndex: number | null;
}

export interface M7SupernaturalPactView {
  readonly pactId: string;
  readonly kind: M7PactKind;
  readonly patronRef: { readonly kind: M7PatronKind; readonly id: string };
  readonly partnerCharacterId: string;
  readonly settlementId: string;
  readonly titheResourceId: M7TitheResourceId;
  readonly titheAmount: number;
  readonly startedMonthIndex: number;
  readonly termMonths: number;
  readonly breachCount: number;
  readonly trigger: M7PactTrigger;
}

export interface M7SupernaturalRealmView {
  readonly realmId: string;
  readonly blueprintId: string;
  readonly gateRuinId: string;
  readonly realmLocationId: string;
  readonly status: M7RealmStatus;
  readonly visitorCharacterId: string | null;
  readonly enteredMonthIndex: number | null;
  readonly monthsInside: number;
  readonly trapMonths: number;
  readonly trialPasses: number;
  readonly fails: number;
  readonly hiddenRelicBlueprintId: string | null;
}

export interface M7SupernaturalAwakenedView {
  readonly breakthroughId: string;
  readonly characterId: string;
  readonly pathId: string;
  readonly tier: 1;
  readonly achievedMonthIndex: number;
  readonly wearMonths: number;
  readonly status: M7AwakenedStatus;
  readonly endedMonthIndex: number | null;
  readonly endReason: M7AwakenedEndReason | null;
}

export interface M7SupernaturalSliceView {
  readonly nextPactSerial: number;
  readonly nextBreakthroughSerial: number;
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly creatures: readonly M7SupernaturalCreatureView[];
  readonly pacts: readonly M7SupernaturalPactView[];
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly awakened: readonly M7SupernaturalAwakenedView[];
}
