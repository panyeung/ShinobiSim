/**
 * M7 read-only queries (design §5.4). Six pure projections over a validated
 * M7 world state: ruins, artifacts (with provenance/band/capability),
 * creatures, pacts, realms and breakthroughs (with the full escalation
 * breakdown).
 *
 * Every list is deterministically ordered (stable-id ascending) and returns
 * fresh copies so callers cannot mutate the simulation state.
 */
import {
  effectiveTierBonusBP,
  escalationBreakdown,
  type M7EscalationBreakdown,
  type M7PowerArtifactBandContent,
  type M7PowerRuleConfig,
} from '../supernatural/power';
import type {
  M7ArtifactCapability,
  M7PatronKind,
  M7PactKind,
  M7PactTrigger,
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalCreatureGoalView,
  M7SupernaturalCreatureMemoryView,
  M7SupernaturalCreatureView,
  M7SupernaturalRefView,
  M7SupernaturalRealmView,
  M7SupernaturalRuinView,
  M7TitheResourceId,
} from '../supernatural/types';
import { compareStableIds } from './ids';
import { m7Content, type M7Content } from './m7Content';
import { findContentRegistry, type ContentRegistry } from './registry';
import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_ESCALATION_CAP_BP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_AWAKENED_PER_CHARACTER,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_GRANT_BP,
  M7_PACT_MAX_TERM_MONTHS,
  M7_REALM_MAX_FAILS,
  M7_REALM_MAX_STAY_MONTHS,
  M7_REALM_MAX_TRAP_MONTHS,
  M7_REALM_TRIALS_TO_BLESSING,
  M7_RUIN_EROSION_MONTHS,
  M7_RUIN_MAX_EXPLORATIONS,
  M7_TIER_BONUS_BP,
  type M7WorldState,
} from './m7Types';

// ---------------------------------------------------------------------------
// Query row shapes
// ---------------------------------------------------------------------------

export interface M7RuinQueryRow {
  readonly ruinId: string;
  readonly blueprintId: string;
  readonly provinceId: string;
  readonly status: M7SupernaturalRuinView['status'];
  readonly wardBroken: boolean;
  readonly explorationCount: number;
  readonly maxExplorations: number;
  readonly erosionMonths: number;
  readonly erosionCollapseMonths: number;
  readonly heldArtifactId: string | null;
  readonly remainingRelicBlueprintId: string | null;
  readonly boundRealmId: string;
  readonly boundRealmStatus: M7SupernaturalRealmView['status'];
}

export interface M7ArtifactQueryRow {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly status: M7SupernaturalArtifactView['status'];
  readonly holder: M7SupernaturalRefView;
  readonly bandBP: number;
  readonly capability: M7ArtifactCapability;
  readonly provenance: readonly M7SupernaturalArtifactView['provenance'][number][];
}

export interface M7CreatureQueryRow {
  readonly creatureId: string;
  readonly speciesId: string;
  readonly provinceId: string;
  readonly status: M7SupernaturalCreatureView['status'];
  readonly mightBP: number;
  readonly goals: readonly M7SupernaturalCreatureGoalView[];
  readonly memory: readonly M7SupernaturalCreatureMemoryView[];
  readonly obligations: readonly M7SupernaturalCreatureView['obligations'][number][];
  readonly cooldownUntilMonthIndex: number | null;
}

export interface M7PactQueryRow {
  readonly pactId: string;
  readonly kind: M7PactKind;
  readonly patronRef: { readonly kind: M7PatronKind; readonly id: string };
  readonly partnerCharacterId: string;
  readonly settlementId: string;
  readonly titheResourceId: M7TitheResourceId;
  readonly titheAmount: number;
  readonly startedMonthIndex: number;
  readonly termMonths: number;
  readonly expiresMonthIndex: number;
  readonly maxTermMonths: number;
  readonly breachCount: number;
  readonly trigger: M7PactTrigger;
  readonly operativeGrantBP: number;
}

export interface M7RealmQueryRow {
  readonly realmId: string;
  readonly blueprintId: string;
  readonly gateRuinId: string;
  readonly gateRuinStatus: M7SupernaturalRuinView['status'];
  readonly gateWardBroken: boolean;
  readonly realmLocationId: string;
  readonly status: M7SupernaturalRealmView['status'];
  readonly visitorCharacterId: string | null;
  readonly enteredMonthIndex: number | null;
  readonly monthsInside: number;
  readonly maxStayMonths: number;
  readonly trapMonths: number;
  readonly maxTrapMonths: number;
  readonly trialPasses: number;
  readonly trialsToBlessing: number;
  readonly fails: number;
  readonly maxFails: number;
  readonly hiddenRelicBlueprintId: string | null;
  readonly hiddenRelicAvailable: boolean;
}

export interface M7BreakthroughQueryRow {
  readonly breakthroughId: string;
  readonly characterId: string;
  readonly pathId: string;
  readonly tier: M7SupernaturalAwakenedView['tier'];
  readonly achievedMonthIndex: number;
  readonly wearMonths: number;
  readonly status: M7SupernaturalAwakenedView['status'];
  readonly endedMonthIndex: number | null;
  readonly endReason: M7SupernaturalAwakenedView['endReason'];
  readonly effectiveTierBonusBP: number;
  readonly decayStartMonths: number;
  readonly endMonths: number;
}

export interface M7BreakthroughQueryResult {
  readonly records: readonly M7BreakthroughQueryRow[];
  readonly escalations: readonly M7EscalationBreakdown[];
  readonly maxAwakenedBeings: number;
  readonly maxAwakenedPerCharacter: number;
}

// ---------------------------------------------------------------------------
// Content / config resolution
// ---------------------------------------------------------------------------

function contentOf(state: M7WorldState): M7Content {
  const registry: ContentRegistry | undefined = findContentRegistry(state.content.hash);
  if (registry === undefined) throw new Error(`Unknown M7 content hash: ${state.content.hash}`);
  return m7Content(registry);
}

const POWER_RULES: M7PowerRuleConfig = Object.freeze({
  tierBonusBP: M7_TIER_BONUS_BP,
  awakenedDecayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
  pactGrantBP: M7_PACT_GRANT_BP,
  escalationCapBP: M7_ESCALATION_CAP_BP,
  nonAwakenedCapBP: M7_NON_AWAKENED_CAP_BP,
  maxArtifactsPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  maxActivePactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
});

function artifactBandContent(content: M7Content): readonly M7PowerArtifactBandContent[] {
  return content.artifactBlueprints.map((blueprint) => ({
    blueprintId: blueprint.blueprintId,
    bandBP: blueprint.bandBP,
  }));
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** §5.4 `listRuins`: ruins with ward, exploration, erosion and held artifact. */
export function listRuins(state: M7WorldState): readonly M7RuinQueryRow[] {
  const realmByGateRuin = new Map(state.supernatural.realms.map((realm) => [realm.gateRuinId, realm]));
  return [...state.supernatural.ruins]
    .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))
    .map((ruin) => {
      const realm = realmByGateRuin.get(ruin.ruinId);
      return {
        ruinId: ruin.ruinId,
        blueprintId: ruin.blueprintId,
        provinceId: ruin.provinceId,
        status: ruin.status,
        wardBroken: ruin.wardBroken,
        explorationCount: ruin.explorationCount,
        maxExplorations: M7_RUIN_MAX_EXPLORATIONS,
        erosionMonths: ruin.erosionMonths,
        erosionCollapseMonths: M7_RUIN_EROSION_MONTHS,
        heldArtifactId: ruin.heldArtifactId,
        remainingRelicBlueprintId: ruin.remainingRelicBlueprintId,
        boundRealmId: realm?.realmId ?? '',
        boundRealmStatus: realm?.status ?? 'sealed',
      };
    });
}

/** §5.4 `listArtifacts`: recorded artifacts with provenance chain, band and capability. */
export function listArtifacts(state: M7WorldState): readonly M7ArtifactQueryRow[] {
  const content = contentOf(state);
  return [...state.supernatural.artifacts]
    .sort((left, right) => compareStableIds(left.artifactId, right.artifactId))
    .map((artifact) => {
      const blueprint = content.artifactBlueprint(artifact.blueprintId);
      return {
        artifactId: artifact.artifactId,
        blueprintId: artifact.blueprintId,
        status: artifact.status,
        holder: { kind: artifact.holder.kind, id: artifact.holder.id },
        bandBP: blueprint.bandBP,
        capability: blueprint.capability,
        provenance: artifact.provenance.map((entry) => ({
          monthIndex: entry.monthIndex,
          eventId: entry.eventId,
          kind: entry.kind,
          fromRef: { kind: entry.fromRef.kind, id: entry.fromRef.id },
          toRef: { kind: entry.toRef.kind, id: entry.toRef.id },
        })),
      };
    });
}

/** §5.4 `listCreatures`: AI-only creatures with goals, memory, obligations and cooldown. */
export function listCreatures(state: M7WorldState): readonly M7CreatureQueryRow[] {
  const content = contentOf(state);
  return [...state.supernatural.creatures]
    .sort((left, right) => compareStableIds(left.creatureId, right.creatureId))
    .map((creature) => ({
      creatureId: creature.creatureId,
      speciesId: creature.speciesId,
      provinceId: creature.provinceId,
      status: creature.status,
      mightBP: content.creatureSpeciesRecord(creature.speciesId).mightBP,
      goals: creature.goals.map((goal) => ({
        goalId: goal.goalId,
        kind: goal.kind,
        targetRef: goal.targetRef === null ? null : { kind: goal.targetRef.kind, id: goal.targetRef.id },
        startedMonthIndex: goal.startedMonthIndex,
        expiresMonthIndex: goal.expiresMonthIndex,
      })),
      memory: creature.memory.map((entry) => ({
        memoryId: entry.memoryId,
        monthIndex: entry.monthIndex,
        kind: entry.kind,
        characterId: entry.characterId,
        settlementId: entry.settlementId,
      })),
      obligations: creature.obligations.map((obligation) => ({
        pactId: obligation.pactId,
        kind: obligation.kind,
        dueMonthIndex: obligation.dueMonthIndex,
      })),
      cooldownUntilMonthIndex: creature.cooldownUntilMonthIndex,
    }));
}

/** §5.4 `listPacts`: active pacts with patron, partner, tithe, term and operative grant. */
export function listPacts(state: M7WorldState): readonly M7PactQueryRow[] {
  return [...state.supernatural.pacts]
    .sort((left, right) => compareStableIds(left.pactId, right.pactId))
    .map((pact) => ({
      pactId: pact.pactId,
      kind: pact.kind,
      patronRef: { kind: pact.patronRef.kind, id: pact.patronRef.id },
      partnerCharacterId: pact.partnerCharacterId,
      settlementId: pact.settlementId,
      titheResourceId: pact.titheResourceId,
      titheAmount: pact.titheAmount,
      startedMonthIndex: pact.startedMonthIndex,
      termMonths: pact.termMonths,
      expiresMonthIndex: pact.startedMonthIndex + pact.termMonths,
      maxTermMonths: M7_PACT_MAX_TERM_MONTHS,
      breachCount: pact.breachCount,
      trigger: pact.trigger,
      operativeGrantBP: pact.breachCount === 0 ? M7_PACT_GRANT_BP : 0,
    }));
}

/** §5.4 `listRealms`: realms with gate state, visitor progress and hidden relic availability. */
export function listRealms(state: M7WorldState): readonly M7RealmQueryRow[] {
  const ruinsById = new Map(state.supernatural.ruins.map((ruin) => [ruin.ruinId, ruin]));
  const relicInstances = new Set(state.supernatural.artifacts.map((artifact) => artifact.blueprintId));
  return [...state.supernatural.realms]
    .sort((left, right) => compareStableIds(left.realmId, right.realmId))
    .map((realm) => {
      const gate = ruinsById.get(realm.gateRuinId);
      return {
        realmId: realm.realmId,
        blueprintId: realm.blueprintId,
        gateRuinId: realm.gateRuinId,
        gateRuinStatus: gate?.status ?? 'sealed',
        gateWardBroken: gate?.wardBroken ?? false,
        realmLocationId: realm.realmLocationId,
        status: realm.status,
        visitorCharacterId: realm.visitorCharacterId,
        enteredMonthIndex: realm.enteredMonthIndex,
        monthsInside: realm.monthsInside,
        maxStayMonths: M7_REALM_MAX_STAY_MONTHS,
        trapMonths: realm.trapMonths,
        maxTrapMonths: M7_REALM_MAX_TRAP_MONTHS,
        trialPasses: realm.trialPasses,
        trialsToBlessing: M7_REALM_TRIALS_TO_BLESSING,
        fails: realm.fails,
        maxFails: M7_REALM_MAX_FAILS,
        hiddenRelicBlueprintId: realm.hiddenRelicBlueprintId,
        hiddenRelicAvailable: realm.hiddenRelicBlueprintId !== null && !relicInstances.has(realm.hiddenRelicBlueprintId),
      };
    });
}

/** §5.4 `listBreakthroughs`: awakened records with wear/effective bonus and per-character escalation composition. */
export function listBreakthroughs(state: M7WorldState): M7BreakthroughQueryResult {
  const content = contentOf(state);
  const powerInput = { rules: POWER_RULES, artifactBlueprints: artifactBandContent(content) };
  const records: M7BreakthroughQueryRow[] = [...state.supernatural.awakened]
    .sort((left, right) => compareStableIds(left.breakthroughId, right.breakthroughId))
    .map((record) => ({
      breakthroughId: record.breakthroughId,
      characterId: record.characterId,
      pathId: record.pathId,
      tier: record.tier,
      achievedMonthIndex: record.achievedMonthIndex,
      wearMonths: record.wearMonths,
      status: record.status,
      endedMonthIndex: record.endedMonthIndex,
      endReason: record.endReason,
      effectiveTierBonusBP: effectiveTierBonusBP(record, POWER_RULES),
      decayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
      endMonths: M7_AWAKENED_END_MONTHS,
    }));
  const escalations: M7EscalationBreakdown[] = [...state.characters]
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))
    .map((character) => escalationBreakdown(state, character.characterId, powerInput));
  return {
    records,
    escalations,
    maxAwakenedBeings: M7_MAX_AWAKENED_BEINGS,
    maxAwakenedPerCharacter: M7_MAX_AWAKENED_PER_CHARACTER,
  };
}
