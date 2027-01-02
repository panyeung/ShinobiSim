/**
 * M7 supernatural ruin pure rules (design §3.2, §5.1 `explore_ruin`, §5.2
 * M7-1 `ruin_erosion`, §5.3 collapse cleanup).
 *
 * Every function is pure: it never mutates its inputs and returns the state
 * patch + economy operations + event drafts the engine applies. State,
 * traces, rolls and blueprint projections are injected, so this module only
 * imports `./types`, `./artifacts` and pure `core/ids` utilities — never
 * `core/m*`, persistence, workers or app. All thresholds and limits are
 * injected (`M7_RUIN_FORMULA_BP` holds the fixed design formula constants).
 */
import { compareStableIds, deriveStableId } from '../core/ids';
import {
  countIntactArtifacts,
  resolveArtifactDestroyed,
  resolveArtifactRecorded,
  type M7ArtifactBlueprintRule,
  type M7ArtifactEventDraft,
  type M7ArtifactRules,
} from './artifacts';
import type {
  M7CreatureGoalKind,
  M7CreatureStatus,
  M7SupernaturalArtifactView,
  M7SupernaturalRefView,
  M7SupernaturalRuinView,
} from './types';

// ---------------------------------------------------------------------------
// Injected rules and projections
// ---------------------------------------------------------------------------

/** Fixed design §3.2 formula constants (unnamed in m7Types). */
export const M7_RUIN_FORMULA_BP = Object.freeze({
  rollScaleBP: 10_000,
  wardCapBP: 9_000,
  openBandBP: 1_000,
  boldSuccessCapBP: 9_500,
  boldOpenCapBP: 9_900,
} as const);

/** Rule constants injected by the engine (C1 constants or tests). */
export interface M7RuinRuleConfig {
  readonly rollScaleBP: number;
  readonly wardCapBP: number;
  readonly openBandBP: number;
  readonly boldSuccessCapBP: number;
  readonly boldOpenCapBP: number;
  readonly creatureGuardBonusBP: number;
  readonly boldShiftBP: number;
  readonly maxExplorations: number;
  readonly woundVitality: number;
  readonly erosionCollapseMonths: number;
}

/** Ruin blueprint slice consumed by the rules. */
export interface M7RuinBlueprintRule {
  readonly blueprintId: string;
  readonly wardBP: number;
  readonly realmBlueprintId: string;
}

export interface M7RuinGuardGoalView {
  readonly kind: M7CreatureGoalKind;
  readonly targetRef: M7SupernaturalRefView | null;
}

/** Minimal creature projection needed to detect a ruin guard/hoard bonus. */
export interface M7RuinCreatureView {
  readonly creatureId: string;
  readonly provinceId: string;
  readonly status: M7CreatureStatus;
  readonly goals: readonly M7RuinGuardGoalView[];
}

export interface M7RuinExplorerView {
  readonly characterId: string;
  readonly alive: boolean;
  readonly captive: boolean;
  readonly realmBound: boolean;
  readonly locationId: string;
  readonly vitality: number;
}

export interface M7RealmStatusPatch {
  readonly realmId: string;
  readonly status: 'open';
}

export interface M7CharacterVitalityPatch {
  readonly characterId: string;
  readonly vitality: number;
}

export interface M7RuinStatePatch {
  /** Updated ruin records (upsert by `ruinId`). */
  readonly ruins: readonly M7SupernaturalRuinView[];
  /** Created/updated artifact records (upsert by `artifactId`). */
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly realms: readonly M7RealmStatusPatch[];
  readonly characters: readonly M7CharacterVitalityPatch[];
}

/**
 * Ruin rules never move ledger resources; the economy list is structurally
 * empty (kept for the patch + economy + events triple contract).
 */
export interface M7RuinRuleResult {
  readonly patch: M7RuinStatePatch;
  readonly economy: readonly never[];
  readonly events: readonly M7RuinEventDraft[];
}

export type M7RuinEventDraft =
  | {
    readonly eventId: string;
    readonly type: 'ruin_explored';
    readonly payload: {
      readonly ruinId: string;
      readonly explorerCharacterId: string;
      readonly approach: 'cautious' | 'bold';
      readonly rollBP: number;
      readonly outcome: 'loot' | 'lore' | 'open' | 'ward_strike';
      readonly vitalityAfter: number;
    };
  }
  | {
    readonly eventId: string;
    readonly type: 'ruin_opened';
    readonly payload: {
      readonly ruinId: string;
      readonly provinceId: string;
      readonly explorerCharacterId: string;
    };
  }
  | {
    readonly eventId: string;
    readonly type: 'realm_gate_opened';
    readonly payload: {
      readonly realmId: string;
      readonly gateRuinId: string;
      readonly provinceId: string;
    };
  }
  | {
    readonly eventId: string;
    readonly type: 'ruin_collapsed';
    readonly payload: {
      readonly ruinId: string;
      readonly provinceId: string;
      /** Frozen: collapse always emits separate artifact_destroyed events. */
      readonly destroyedArtifactIds: readonly [];
    };
  }
  | M7ArtifactEventDraft;

// ---------------------------------------------------------------------------
// Exploration settlement (design §3.2, §5.1 explore_ruin)
// ---------------------------------------------------------------------------

export interface M7RuinExplorationInput {
  readonly monthIndex: number;
  readonly ruin: M7SupernaturalRuinView;
  readonly blueprint: M7RuinBlueprintRule;
  readonly creatures: readonly M7RuinCreatureView[];
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly artifactBlueprints: readonly M7ArtifactBlueprintRule[];
  readonly explorer: M7RuinExplorerView;
  readonly approach: 'cautious' | 'bold';
  /** Single `m7_ruin` draw in [0, rollScaleBP). */
  readonly rollBP: number;
  readonly rules: M7RuinRuleConfig;
  readonly artifactRules: M7ArtifactRules;
  /** Allocates the IDs of the event drafts in returned order. */
  readonly allocateEventId: () => string;
}

export type M7RuinExplorationRejectionCode =
  | 'RUIN_COLLAPSED'
  | 'RUIN_EXPLORATION_LIMIT'
  | 'NOT_AT_RUIN_PROVINCE'
  | 'CHARACTER_UNAVAILABLE'
  | 'INVALID_APPROACH'
  | 'ARTIFACT_HOLDER_CAP';

export type M7RuinExplorationResult =
  | ({
    readonly ok: true;
    readonly outcome: 'loot' | 'lore' | 'open' | 'ward_strike';
  } & M7RuinRuleResult)
  | { readonly ok: false; readonly code: M7RuinExplorationRejectionCode };

function guardBonusBP(
  ruin: M7SupernaturalRuinView,
  creatures: readonly M7RuinCreatureView[],
  rules: M7RuinRuleConfig,
): number {
  const guarded = creatures.some((creature) =>
    creature.status === 'active'
    && creature.provinceId === ruin.provinceId
    && creature.goals.some((goal) =>
      (goal.kind === 'guard' || goal.kind === 'hoard')
      && goal.targetRef !== null
      && goal.targetRef.kind === 'ruin'
      && goal.targetRef.id === ruin.ruinId));
  return guarded ? rules.creatureGuardBonusBP : 0;
}

interface RuinThresholds {
  readonly effectiveWardBP: number;
  readonly lootThresholdBP: number;
  readonly openThresholdBP: number;
}

export function thresholdsFor(
  ruin: M7SupernaturalRuinView,
  blueprint: M7RuinBlueprintRule,
  creatures: readonly M7RuinCreatureView[],
  approach: 'cautious' | 'bold',
  rules: M7RuinRuleConfig,
): RuinThresholds {
  const effectiveWardBP = Math.min(rules.wardCapBP, blueprint.wardBP + guardBonusBP(ruin, creatures, rules));
  const baseLoot = rules.rollScaleBP - effectiveWardBP;
  const baseOpen = baseLoot + rules.openBandBP;
  const lootThresholdBP = approach === 'bold'
    ? Math.min(rules.boldSuccessCapBP, baseLoot + rules.boldShiftBP)
    : baseLoot;
  const openThresholdBP = approach === 'bold'
    ? Math.min(rules.boldOpenCapBP, baseOpen + rules.boldShiftBP)
    : baseOpen;
  return { effectiveWardBP, lootThresholdBP, openThresholdBP };
}

function isDepletedCondition(ruin: M7SupernaturalRuinView, maxExplorations: number): boolean {
  return ruin.wardBroken
    && ruin.remainingRelicBlueprintId === null
    && ruin.heldArtifactId === null
    && ruin.explorationCount >= maxExplorations;
}

/**
 * Synchronous settlement of one accepted `explore_ruin` command.
 *
 * Preconditions/order: approach, explorer availability, province, collapsed,
 * exploration limit; then the single rollBP selects loot/lore/open/ward_strike
 * from the blueprint's ward thresholds. Every accepted command increments
 * `explorationCount`; when the depleted condition holds the ruin ends
 * `depleted`. A loot that would exceed the explorer's artifact cap fails
 * closed with `ARTIFACT_HOLDER_CAP` (no events, no patch).
 */
export function resolveRuinExploration(input: M7RuinExplorationInput): M7RuinExplorationResult {
  const {
    monthIndex, ruin, blueprint, creatures, artifacts, artifactBlueprints,
    explorer, approach, rollBP, rules, artifactRules, allocateEventId,
  } = input;

  if (ruin.blueprintId !== blueprint.blueprintId) {
    throw new RangeError('M7_RUIN_BLUEPRINT_MISMATCH');
  }
  if (!Number.isInteger(rollBP) || rollBP < 0 || rollBP >= rules.rollScaleBP) {
    throw new RangeError('M7_RUIN_ROLL_OUT_OF_RANGE');
  }
  if (approach !== 'cautious' && approach !== 'bold') {
    return { ok: false, code: 'INVALID_APPROACH' };
  }
  if (!explorer.alive || explorer.captive || explorer.realmBound) {
    return { ok: false, code: 'CHARACTER_UNAVAILABLE' };
  }
  if (explorer.locationId !== ruin.provinceId) {
    return { ok: false, code: 'NOT_AT_RUIN_PROVINCE' };
  }
  if (ruin.status === 'collapsed') {
    return { ok: false, code: 'RUIN_COLLAPSED' };
  }
  if (ruin.explorationCount >= rules.maxExplorations) {
    return { ok: false, code: 'RUIN_EXPLORATION_LIMIT' };
  }

  const { lootThresholdBP, openThresholdBP } = thresholdsFor(ruin, blueprint, creatures, approach, rules);
  const remainingBlueprintId = ruin.remainingRelicBlueprintId;
  const relicInstanced = remainingBlueprintId !== null
    && artifacts.some((artifact) => artifact.blueprintId === remainingBlueprintId);

  let outcome: 'loot' | 'lore' | 'open' | 'ward_strike';
  if (rollBP < lootThresholdBP) {
    outcome = remainingBlueprintId !== null && !relicInstanced ? 'loot' : 'lore';
  } else if (rollBP < openThresholdBP) {
    outcome = ruin.wardBroken ? 'lore' : 'open';
  } else {
    outcome = 'ward_strike';
  }

  if (outcome === 'loot' && countIntactArtifacts(artifacts, { kind: 'character', id: explorer.characterId }) >= artifactRules.maxHeldPerCharacter) {
    return { ok: false, code: 'ARTIFACT_HOLDER_CAP' };
  }

  const vitalityAfter = outcome === 'ward_strike'
    ? Math.max(1, explorer.vitality - rules.woundVitality)
    : explorer.vitality;

  const events: M7RuinEventDraft[] = [];
  const artifactPatches: M7SupernaturalArtifactView[] = [];
  const realmPatches: M7RealmStatusPatch[] = [];
  const characterPatches: M7CharacterVitalityPatch[] = [];

  events.push({
    eventId: allocateEventId(),
    type: 'ruin_explored',
    payload: {
      ruinId: ruin.ruinId,
      explorerCharacterId: explorer.characterId,
      approach,
      rollBP,
      outcome,
      vitalityAfter,
    },
  });

  let updatedRuin: M7SupernaturalRuinView = { ...ruin, explorationCount: ruin.explorationCount + 1 };

  if (outcome === 'loot') {
    const relicBlueprint = artifactBlueprints.find((candidate) => candidate.blueprintId === remainingBlueprintId);
    if (!relicBlueprint) throw new RangeError('M7_RUIN_RELIC_BLUEPRINT_MISSING');
    const recorded = resolveArtifactRecorded({
      blueprint: relicBlueprint,
      origin: 'ruin_loot',
      holder: { kind: 'character', id: explorer.characterId },
      artifacts,
      monthIndex,
      eventId: allocateEventId(),
      rules: artifactRules,
    });
    if (!recorded.ok) throw new RangeError(`M7_RUIN_RECORD_REJECTED_${recorded.code}`);
    events.push(...recorded.events);
    artifactPatches.push(...recorded.patch.artifacts);
    updatedRuin = { ...updatedRuin, remainingRelicBlueprintId: null };
  } else if (outcome === 'open') {
    const realmId = deriveStableId('realm', blueprint.realmBlueprintId);
    events.push({
      eventId: allocateEventId(),
      type: 'ruin_opened',
      payload: { ruinId: ruin.ruinId, provinceId: ruin.provinceId, explorerCharacterId: explorer.characterId },
    });
    events.push({
      eventId: allocateEventId(),
      type: 'realm_gate_opened',
      payload: { realmId, gateRuinId: ruin.ruinId, provinceId: ruin.provinceId },
    });
    realmPatches.push({ realmId, status: 'open' });
    updatedRuin = { ...updatedRuin, wardBroken: true, status: 'open' };
  } else if (outcome === 'ward_strike') {
    characterPatches.push({ characterId: explorer.characterId, vitality: vitalityAfter });
  }

  if (isDepletedCondition(updatedRuin, rules.maxExplorations)) {
    updatedRuin = { ...updatedRuin, status: 'depleted' };
  }

  return {
    ok: true,
    outcome,
    patch: {
      ruins: [updatedRuin],
      artifacts: artifactPatches,
      realms: realmPatches,
      characters: characterPatches,
    },
    economy: [],
    events,
  };
}

// ---------------------------------------------------------------------------
// M7-1 monthly erosion / collapse / depleted judgement
// ---------------------------------------------------------------------------

export interface M7RuinErosionMonthInput {
  readonly monthIndex: number;
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  /** Ruin IDs that received a `ruin_explored` event this month. */
  readonly exploredRuinIds: readonly string[];
  readonly rules: M7RuinRuleConfig;
  readonly artifactRules: M7ArtifactRules;
  /** Allocates the IDs of the event drafts in returned order. */
  readonly allocateEventId: () => string;
}

export type M7RuinErosionMonthResult =
  | ({ readonly ok: true } & M7RuinRuleResult)
  | {
    readonly ok: false;
    readonly code: 'ARTIFACT_PROVENANCE_CAP' | 'ARTIFACT_NOT_INTACT' | 'ARTIFACT_ALREADY_LOST';
  };

/**
 * M7-1 stage: for each ruin in stable `ruinId` order —
 * - `open` ruins that had no `ruin_explored` this month gain one erosion
 *   month; reaching `erosionCollapseMonths` collapses them, destroying the
 *   held artifact (`artifact_destroyed`, terminal `destroyed` provenance) and
 *   clearing remaining relic / held artifact (collapse wins over depletion);
 * - surviving `open` ruins meeting the depleted condition become `depleted`
 *   without an event;
 * - `sealed`, `depleted` and `collapsed` ruins never erode or emit events.
 */
export function resolveRuinErosionMonth(input: M7RuinErosionMonthInput): M7RuinErosionMonthResult {
  const { monthIndex, ruins, artifacts, exploredRuinIds, rules, artifactRules, allocateEventId } = input;
  const explored = new Set(exploredRuinIds);
  const sortedRuins = [...ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
  const ruinPatches: M7SupernaturalRuinView[] = [];
  const artifactPatches: M7SupernaturalArtifactView[] = [];
  const events: M7RuinEventDraft[] = [];

  for (const ruin of sortedRuins) {
    if (ruin.status !== 'open') continue;
    let next: M7SupernaturalRuinView = ruin;
    let collapsed = false;

    if (!explored.has(ruin.ruinId)) {
      next = { ...next, erosionMonths: next.erosionMonths + 1 };
      if (next.erosionMonths >= rules.erosionCollapseMonths) {
        collapsed = true;
        const collapseEventId = allocateEventId();
        let destroyedDraft: M7ArtifactEventDraft | null = null;
        if (next.heldArtifactId !== null) {
          const held = artifacts.find((artifact) => artifact.artifactId === next.heldArtifactId);
          if (!held) throw new RangeError('M7_RUIN_HELD_ARTIFACT_MISSING');
          const destroyed = resolveArtifactDestroyed({
            artifact: held,
            monthIndex,
            eventId: allocateEventId(),
            rules: artifactRules,
          });
          if (!destroyed.ok) {
            return {
              ok: false,
              code: destroyed.code === 'ARTIFACT_PROVENANCE_CAP'
                ? 'ARTIFACT_PROVENANCE_CAP'
                : destroyed.code === 'ARTIFACT_ALREADY_LOST'
                  ? 'ARTIFACT_ALREADY_LOST'
                  : 'ARTIFACT_NOT_INTACT',
            };
          }
          artifactPatches.push(...destroyed.patch.artifacts);
          destroyedDraft = destroyed.events[0] as M7ArtifactEventDraft;
        }
        events.push({
          eventId: collapseEventId,
          type: 'ruin_collapsed',
          payload: { ruinId: ruin.ruinId, provinceId: ruin.provinceId, destroyedArtifactIds: [] },
        });
        if (destroyedDraft !== null) events.push(destroyedDraft);
        next = {
          ...next,
          status: 'collapsed',
          heldArtifactId: null,
          remainingRelicBlueprintId: null,
        };
      }
    }

    if (collapsed) {
      ruinPatches.push(next);
      continue;
    }
    if (isDepletedCondition(next, rules.maxExplorations)) {
      ruinPatches.push({ ...next, status: 'depleted' });
      continue;
    }
    if (next.erosionMonths !== ruin.erosionMonths) ruinPatches.push(next);
  }

  return {
    ok: true,
    patch: {
      ruins: ruinPatches,
      artifacts: artifactPatches,
      realms: [],
      characters: [],
    },
    economy: [],
    events,
  };
}
