import type { RngSnapshot } from '../core/rng';
import type { M3EntityRef } from '../core/types';

export type CombatMode = 'sparring' | 'hostile';
export type CombatDistance = 'close' | 'middle' | 'far';
export type CombatActionId =
  | 'advance'
  | 'assist'
  | 'feint'
  | 'finish'
  | 'guard'
  | 'restrain'
  | 'retreat'
  | 'strike';
export type CombatObjective =
  | { readonly kind: 'defeat' }
  | { readonly kind: 'escape'; readonly characterId: string }
  | { readonly kind: 'capture'; readonly characterId: string }
  | { readonly kind: 'protect'; readonly characterId: string };
export type InjuryArea = 'arm' | 'head' | 'leg' | 'torso';
export type CombatOutcome = 'objective_succeeded' | 'objective_failed' | 'stalemate';

export type CombatCondition =
  | { readonly kind: 'energy_below'; readonly thresholdBP: number }
  | { readonly kind: 'vitality_below'; readonly thresholdBP: number }
  | { readonly kind: 'ally_incapacitated' }
  | { readonly kind: 'target_exposed' }
  | { readonly kind: 'exit_open' }
  | { readonly kind: 'always' };

export interface CombatOrderRule {
  readonly condition: CombatCondition;
  readonly actionId: CombatActionId;
  readonly techniqueId: string | null;
}

export interface CombatArena {
  readonly arenaId: string;
  readonly provinceId: string;
  readonly initialDistance: CombatDistance;
  readonly exits: readonly { readonly exitId: string; readonly open: boolean }[];
  readonly hitModifierBP: number;
}

export type CombatTargetRule =
  | 'hostile_living'
  | 'hostile_incapacitated'
  | 'ally_incapacitated'
  | 'self'
  | 'none';

export interface CombatTechnique {
  readonly techniqueId: string;
  readonly allowedDistances: readonly CombatDistance[];
  readonly energyCost: number;
  readonly skillId: string;
  readonly hitModifierBP: number;
  readonly damageType: 'blunt' | 'cutting' | 'piercing';
  readonly injuryArea: InjuryArea;
  readonly targetRuleId: CombatTargetRule;
  readonly counterTechniqueIds: readonly string[];
}

export interface CombatStrategy {
  readonly strategyId: string;
  readonly rules: readonly CombatOrderRule[];
}

export interface CombatContent {
  readonly arenas: readonly CombatArena[];
  readonly techniques: readonly CombatTechnique[];
  readonly strategies: readonly CombatStrategy[];
}

export interface CombatInjury {
  readonly area: InjuryArea;
  readonly level: 1 | 2 | 3;
  readonly remainingRecoveryMonths: number;
}

export interface CombatHealth {
  readonly vitality: number;
  readonly energy: number;
  readonly injuries: readonly CombatInjury[];
  readonly captivity: { readonly captorCharacterId: string; readonly capturedMonthIndex: number } | null;
  readonly lastEscapeAttemptMonthIndex: number | null;
  readonly lastCaptivityExitMonthIndex: number | null;
}

export interface CombatCharacter {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly locationId: string;
  readonly activeActivityId: string | null;
  readonly attributes: Readonly<Record<string, number>>;
  readonly skills: Readonly<Record<string, { readonly xp: number }>>;
  readonly health: CombatHealth;
}

export interface ResolveCombatInput {
  readonly monthIndex: number;
  readonly commandId: string;
  readonly actorId: string;
  readonly arenaId: string;
  readonly mode: CombatMode;
  readonly objective: CombatObjective;
  readonly allyIds: readonly string[];
  readonly opponentIds: readonly string[];
  readonly ordersByCharacterId: Readonly<Record<string, readonly CombatOrderRule[]>>;
  readonly strategyIdByCharacterId: Readonly<Record<string, string>>;
  readonly characters: readonly CombatCharacter[];
  readonly content: CombatContent;
  readonly existingCaptivesByCaptorId?: Readonly<Record<string, readonly string[]>>;
  readonly rng: RngSnapshot;
}

export interface CombatStartedPayload {
  readonly encounterId: string;
  readonly provinceId: string;
  readonly arenaId: string;
  readonly mode: CombatMode;
  readonly objectiveKind: CombatObjective['kind'];
  readonly objectiveCharacterId: string | null;
  readonly allyIds: readonly string[];
  readonly opponentIds: readonly string[];
  readonly initialDistance: CombatDistance;
}

export interface CombatRoundAction {
  readonly actorId: string;
  readonly targetId: string | null;
  readonly actionId: CombatActionId;
  readonly techniqueId: string | null;
  readonly hit: boolean | null;
  readonly damage: number;
  readonly energyAfter: number;
  readonly targetVitalityAfter: number | null;
  readonly distanceAfter: CombatDistance | null;
}

export interface CombatRoundPayload {
  readonly encounterId: string;
  readonly roundIndex: number;
  readonly actions: readonly CombatRoundAction[];
}

export interface CombatInjuryPayload {
  readonly encounterId: string;
  readonly characterId: string;
  readonly area: InjuryArea;
  readonly level: 1 | 2 | 3;
  readonly recoveryMonths: number;
  readonly cumulativeDamage: number;
}

export interface CombatCapturePayload {
  readonly encounterId: string;
  readonly provinceId: string;
  readonly captorCharacterId: string;
  readonly captiveCharacterId: string;
  readonly capturedMonthIndex: number;
}

export interface CombatResolvedPayload {
  readonly encounterId: string;
  readonly roundCount: number;
  readonly outcome: CombatOutcome;
  readonly objectiveKind: CombatObjective['kind'];
  readonly objectiveCharacterId: string | null;
  readonly escapedCharacterIds: readonly string[];
  readonly capturedCharacterIds: readonly string[];
  readonly deadCharacterIds: readonly string[];
}

export type CombatEventDraft =
  | {
    readonly type: 'combat_encounter_started';
    readonly budgetClass: 'combat';
    readonly participants: readonly M3EntityRef[];
    readonly payload: CombatStartedPayload;
  }
  | {
    readonly type: 'combat_round_resolved';
    readonly budgetClass: 'combat';
    readonly participants: readonly M3EntityRef[];
    readonly payload: CombatRoundPayload;
  }
  | {
    readonly type: 'combat_injury_applied';
    readonly budgetClass: 'combat';
    readonly participants: readonly M3EntityRef[];
    readonly payload: CombatInjuryPayload;
  }
  | {
    readonly type: 'combat_capture_created';
    readonly budgetClass: 'combat';
    readonly participants: readonly M3EntityRef[];
    readonly payload: CombatCapturePayload;
  }
  | {
    readonly type: 'combat_encounter_resolved';
    readonly budgetClass: 'combat';
    readonly participants: readonly M3EntityRef[];
    readonly payload: CombatResolvedPayload;
  };

export interface CombatVitalityEnergyUpdate {
  readonly characterId: string;
  readonly vitality: number;
  readonly energy: number;
}

export interface CombatInjuryApplication {
  readonly characterId: string;
  readonly area: InjuryArea;
  readonly level: 1 | 2 | 3;
  readonly recoveryMonths: number;
  readonly cumulativeDamage: number;
}

export interface CombatCapture {
  readonly provinceId: string;
  readonly captorCharacterId: string;
  readonly captiveCharacterId: string;
  readonly capturedMonthIndex: number;
}

export interface CombatRelease {
  readonly captiveCharacterId: string;
  readonly captorCharacterId: string;
  readonly reason: 'captor_died' | 'captor_captured';
}

export interface CombatDeathRequest {
  readonly characterId: string;
  readonly cause: 'combat';
}

export interface CombatEscape {
  readonly characterId: string;
  readonly provinceId: string;
}

export interface CombatOperations {
  readonly vitalityEnergy: readonly CombatVitalityEnergyUpdate[];
  readonly injuries: readonly CombatInjuryApplication[];
  readonly captures: readonly CombatCapture[];
  readonly releases: readonly CombatRelease[];
  readonly deaths: readonly CombatDeathRequest[];
  readonly escapes: readonly CombatEscape[];
}

export type CombatRejectionCode = 'INVALID_COMMAND' | 'INVALID_STATE';

export interface ResolveCombatRejected {
  readonly status: 'rejected';
  readonly code: CombatRejectionCode;
  readonly detail: string;
}

export interface ResolveCombatResolved {
  readonly status: 'resolved';
  readonly encounterId: string;
  readonly monthIndex: number;
  readonly commandId: string;
  readonly provinceId: string;
  readonly mode: CombatMode;
  readonly objectiveKind: CombatObjective['kind'];
  readonly objectiveCharacterId: string | null;
  readonly roundCount: number;
  readonly outcome: CombatOutcome;
  readonly events: readonly CombatEventDraft[];
  readonly operations: CombatOperations;
  readonly rngAfter: RngSnapshot;
}

export type ResolveCombatResult = ResolveCombatResolved | ResolveCombatRejected;
