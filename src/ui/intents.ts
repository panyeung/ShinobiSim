/**
 * M11 typed intents and the single capability table (design §5.3, D58).
 *
 * Pages send these typed intents without `commandId`, `actorId` or
 * `expectedRevision`; adapters build the native engine commands. This module
 * contains only types and the capability table: one entry per intent kind,
 * matching the two engines' non-advance command sets (M6 22, M9 9; `create_birth`
 * is shared and appears once, so the union is 27 ordinary + 3 developer = 30).
 */

export type IntentEngine = 'm6' | 'm9';

export type CombatMode = 'sparring' | 'hostile';

export type CombatObjective =
  | { readonly kind: 'defeat' }
  | { readonly kind: 'escape' | 'capture' | 'protect'; readonly characterId: string };

export type CombatOrderCondition =
  | { readonly kind: 'energy_below'; readonly thresholdBP: number }
  | { readonly kind: 'vitality_below'; readonly thresholdBP: number }
  | { readonly kind: 'ally_incapacitated' }
  | { readonly kind: 'target_exposed' }
  | { readonly kind: 'exit_open' }
  | { readonly kind: 'always' };

export type CombatActionId =
  | 'advance'
  | 'assist'
  | 'feint'
  | 'finish'
  | 'guard'
  | 'restrain'
  | 'retreat'
  | 'strike';

export interface CombatOrderRule {
  readonly condition: CombatOrderCondition;
  readonly actionId: CombatActionId;
  readonly techniqueId: string | null;
}

export type ContractObjectiveInput =
  | { readonly kind: 'reach_province'; readonly targetProvinceId: string }
  | {
      readonly kind: 'deliver_resource';
      readonly resourceId: string;
      readonly quantity: number;
      readonly destinationAccountId: string;
    };

export type PactKind = 'beast_bond' | 'spirit_covenant' | 'guardian_ward' | 'forbidden_bargain';
export type PatronKind = 'creature' | 'ruin' | 'realm';
export type RuinApproach = 'cautious' | 'bold';
export type CreatureApproach = 'drive_off' | 'slay';
export type CombatInterruptionPolicy = 'none' | 'important-events';

/* ------------------------------------------------------------------------- */
/* Intent payload union (27 ordinary + 3 developer)                          */
/* ------------------------------------------------------------------------- */

export interface StartFreeTravelIntent {
  readonly kind: 'start_free_travel';
  readonly destinationProvinceId: string;
}

export interface StartTravelIntent {
  readonly kind: 'start_travel';
  readonly contractId: string;
}

export interface StartTrainingIntent {
  readonly kind: 'start_training';
  readonly skillId: string;
}

export interface StartTeachingIntent {
  readonly kind: 'start_teaching';
  readonly teacherId: string;
  readonly learnerId: string;
  readonly skillId: string;
}

export interface CreateContractIntent {
  readonly kind: 'create_contract';
  readonly issuerAccountId: string;
  readonly objective: ContractObjectiveInput;
  readonly deadlineMonthIndex: number;
  readonly rewardResourceId: string;
  readonly rewardQuantity: number;
}

export interface AcceptContractIntent {
  readonly kind: 'accept_contract';
  readonly contractId: string;
}

export interface CancelContractIntent {
  readonly kind: 'cancel_contract';
  readonly contractId: string;
}

export interface TransferResourcesIntent {
  readonly kind: 'transfer_resources';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: string;
  readonly quantity: number;
  /** Optional contract-linked delivery; both or neither. */
  readonly contractId?: string;
  readonly deliveryId?: string;
}

export interface StartCombatIntent {
  readonly kind: 'start_combat';
  readonly arenaId: string;
  readonly mode: CombatMode;
  readonly objective: CombatObjective;
  readonly allyIds: readonly string[];
  readonly opponentIds: readonly string[];
  /** Ordered rules for the acting (controlled) character. */
  readonly orders: readonly CombatOrderRule[];
  readonly interruptionPolicy: CombatInterruptionPolicy;
}

export interface AvoidConflictIntent {
  readonly kind: 'avoid_conflict';
  readonly opponentCharacterId: string;
}

export interface AttemptEscapeIntent {
  readonly kind: 'attempt_escape';
  readonly captiveCharacterId: string;
}

export interface ReleaseCaptiveIntent {
  readonly kind: 'release_captive';
  readonly captiveCharacterId: string;
}

export interface SetDelegationIntent {
  readonly kind: 'set_delegation';
  readonly officeId: string;
  readonly delegateId: string;
  readonly permissions: readonly string[];
  readonly expiresMonthIndex: number | null;
}

export interface RevokeDelegationIntent {
  readonly kind: 'revoke_delegation';
  readonly delegationId: string;
}

export interface FoundVillageIntent {
  readonly kind: 'found_village';
  readonly parentSettlementId: string;
  readonly provinceId: string;
  readonly governorCharacterId: string;
}

export interface FoundInstitutionIntent {
  readonly kind: 'found_institution';
  readonly settlementId: string;
  readonly blueprintId: string;
}

export interface StartResearchIntent {
  readonly kind: 'start_research';
  readonly institutionId: string;
  readonly knowledgeId: string;
}

export interface DeclareWarIntent {
  readonly kind: 'declare_war';
  readonly targetNationId: string;
}

export interface ProposePeaceIntent {
  readonly kind: 'propose_peace';
  readonly warId: string;
}

export interface ExploreRuinIntent {
  readonly kind: 'explore_ruin';
  readonly ruinId: string;
  readonly approach: RuinApproach;
}

export interface ConfrontCreatureIntent {
  readonly kind: 'confront_creature';
  readonly creatureId: string;
  readonly approach: CreatureApproach;
}

export interface OfferPactIntent {
  readonly kind: 'offer_pact';
  /** Renamed from the native payload `kind` to keep the intent discriminator free. */
  readonly pactKind: PactKind;
  readonly patronRef: { readonly kind: PatronKind; readonly id: string };
  readonly settlementId: string;
}

export interface BreakPactIntent {
  readonly kind: 'break_pact';
  readonly pactId: string;
}

export interface TransferArtifactIntent {
  readonly kind: 'transfer_artifact';
  readonly artifactId: string;
  readonly recipientCharacterId: string;
}

export interface EnterRealmIntent {
  readonly kind: 'enter_realm';
  readonly realmId: string;
}

export interface LeaveRealmIntent {
  readonly kind: 'leave_realm';
  readonly realmId: string;
}

export interface SelectStartCharacterIntent {
  readonly kind: 'select_start_character';
  readonly characterId: string;
}

export interface CreateBirthIntent {
  readonly kind: 'create_birth';
  readonly templateId: string;
  readonly locationId: string;
  readonly biologicalParentIds: readonly string[];
  readonly socialParentIds: readonly string[];
}

export interface SetFocusIntent {
  readonly kind: 'set_focus';
  readonly characterId: string | null;
}

export interface SetSandboxSettingsIntent {
  readonly kind: 'set_sandbox_settings';
  readonly lifespanScaleBp: number;
}

export type OrdinaryIntent =
  | StartFreeTravelIntent
  | StartTravelIntent
  | StartTrainingIntent
  | StartTeachingIntent
  | CreateContractIntent
  | AcceptContractIntent
  | CancelContractIntent
  | TransferResourcesIntent
  | StartCombatIntent
  | AvoidConflictIntent
  | AttemptEscapeIntent
  | ReleaseCaptiveIntent
  | SetDelegationIntent
  | RevokeDelegationIntent
  | FoundVillageIntent
  | FoundInstitutionIntent
  | StartResearchIntent
  | DeclareWarIntent
  | ProposePeaceIntent
  | ExploreRuinIntent
  | ConfrontCreatureIntent
  | OfferPactIntent
  | BreakPactIntent
  | TransferArtifactIntent
  | EnterRealmIntent
  | LeaveRealmIntent
  | SelectStartCharacterIntent;

export type DeveloperIntent =
  | CreateBirthIntent
  | SetFocusIntent
  | SetSandboxSettingsIntent;

export type UiIntent = OrdinaryIntent | DeveloperIntent;

export type IntentKind = UiIntent['kind'];
export type OrdinaryIntentKind = OrdinaryIntent['kind'];
export type DeveloperIntentKind = DeveloperIntent['kind'];

/* ------------------------------------------------------------------------- */
/* Capability table (single source; machine-checked against engine sets)     */
/* ------------------------------------------------------------------------- */

export interface IntentCapabilityEntry {
  readonly kind: IntentKind;
  /** Native non-advance command kind built by the adapter. */
  readonly commandKind: string;
  readonly engines: readonly IntentEngine[];
  readonly developer: boolean;
}

export const INTENT_CAPABILITY_TABLE: readonly IntentCapabilityEntry[] = Object.freeze([
  // M6 only — map
  { kind: 'start_free_travel', commandKind: 'start_free_travel', engines: ['m6'], developer: false },
  { kind: 'start_travel', commandKind: 'start_travel', engines: ['m6'], developer: false },
  // M6 only — skills
  { kind: 'start_training', commandKind: 'start_training', engines: ['m6'], developer: false },
  { kind: 'start_teaching', commandKind: 'start_teaching', engines: ['m6'], developer: false },
  // M6 only — contracts
  { kind: 'create_contract', commandKind: 'create_contract', engines: ['m6'], developer: false },
  { kind: 'accept_contract', commandKind: 'accept_contract', engines: ['m6'], developer: false },
  { kind: 'cancel_contract', commandKind: 'cancel_contract', engines: ['m6'], developer: false },
  { kind: 'transfer_resources', commandKind: 'transfer_resources', engines: ['m6'], developer: false },
  // M6 only — combat
  { kind: 'start_combat', commandKind: 'start_combat', engines: ['m6'], developer: false },
  { kind: 'avoid_conflict', commandKind: 'avoid_conflict', engines: ['m6'], developer: false },
  { kind: 'attempt_escape', commandKind: 'attempt_escape', engines: ['m6'], developer: false },
  { kind: 'release_captive', commandKind: 'release_captive', engines: ['m6'], developer: false },
  // M6 only — family
  { kind: 'set_delegation', commandKind: 'set_delegation', engines: ['m6'], developer: false },
  { kind: 'revoke_delegation', commandKind: 'revoke_delegation', engines: ['m6'], developer: false },
  // M6 only — nations
  { kind: 'found_village', commandKind: 'found_village', engines: ['m6'], developer: false },
  { kind: 'found_institution', commandKind: 'found_institution', engines: ['m6'], developer: false },
  { kind: 'start_research', commandKind: 'start_research', engines: ['m6'], developer: false },
  { kind: 'declare_war', commandKind: 'declare_war', engines: ['m6'], developer: false },
  { kind: 'propose_peace', commandKind: 'propose_peace', engines: ['m6'], developer: false },
  // M9 only — mystery
  { kind: 'explore_ruin', commandKind: 'explore_ruin', engines: ['m9'], developer: false },
  { kind: 'confront_creature', commandKind: 'confront_creature', engines: ['m9'], developer: false },
  { kind: 'offer_pact', commandKind: 'offer_pact', engines: ['m9'], developer: false },
  { kind: 'break_pact', commandKind: 'break_pact', engines: ['m9'], developer: false },
  { kind: 'transfer_artifact', commandKind: 'transfer_artifact', engines: ['m9'], developer: false },
  { kind: 'enter_realm', commandKind: 'enter_realm', engines: ['m9'], developer: false },
  { kind: 'leave_realm', commandKind: 'leave_realm', engines: ['m9'], developer: false },
  // M9 only — legacy
  { kind: 'select_start_character', commandKind: 'select_start_character', engines: ['m9'], developer: false },
  // developer — shared + M6-only
  { kind: 'create_birth', commandKind: 'create_birth', engines: ['m6', 'm9'], developer: true },
  { kind: 'set_focus', commandKind: 'set_focus', engines: ['m6'], developer: true },
  { kind: 'set_sandbox_settings', commandKind: 'set_sandbox_settings', engines: ['m6'], developer: true },
] as const satisfies readonly IntentCapabilityEntry[]);
