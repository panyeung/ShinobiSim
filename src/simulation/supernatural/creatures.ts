/**
 * M7 creature pure-rule module (design §3.4, §4.2 I-08/I-16, §5.1-§5.3).
 *
 * Dependency boundary (design §2.5): imports only `supernatural/types.ts` and
 * `supernatural/streams.ts`. Constants, content lookups, RNG draws, stable-id
 * derivation, pact candidates and the escalation formula are injected by the
 * caller; this module never reads or writes world state directly.
 */

import { M7_RNG_STREAMS } from './streams';
import {
  type M7CreatureGoalKind,
  type M7CreatureMemoryKind,
  type M7CreatureStatus,
  type M7SupernaturalCreatureGoalView,
  type M7SupernaturalCreatureMemoryView,
  type M7SupernaturalCreatureObligationView,
  type M7SupernaturalCreatureView,
  type M7SupernaturalRealmView,
  type M7SupernaturalRefView,
  type M7SupernaturalRuinView,
} from './types';

// ---------------------------------------------------------------------------
// Injected contract surface
// ---------------------------------------------------------------------------

/** Frozen creature-rule constants (design §3.1, §3.4); injected from `m7Types.ts`. */
export interface M7CreatureRuleConfig {
  readonly maxGoals: number;
  readonly maxMemory: number;
  readonly maxObligations: number;
  readonly maulBP: number;
  readonly maulVitality: number;
  readonly goalMonths: number;
  readonly confrontBaseBP: number;
  readonly confrontMinBP: number;
  readonly confrontMaxBP: number;
}

/** Stable id derivation (for example `core/ids.ts#deriveStableId`), injected. */
export type M7StableIdDeriver = (prefix: string, material: string) => string;

/** Minimal character projection the rules need (all values are caller-resolved). */
export interface M7CreatureCharacterView {
  readonly characterId: string;
  readonly alive: boolean;
  readonly captive: boolean;
  readonly provinceId: string;
  readonly vitality: number;
}

/** Species habitat candidates (two provinces, design §3.4). */
export interface M7CreatureHabitatView {
  readonly speciesId: string;
  readonly habitatProvinceIds: readonly [string, string];
}

/** Writable creature fields returned as a state patch (never mutates input). */
export interface M7CreatureStatePatch {
  readonly creatureId: string;
  readonly status: M7CreatureStatus;
  readonly provinceId: string;
  readonly goals: readonly M7SupernaturalCreatureGoalView[];
  readonly memory: readonly M7SupernaturalCreatureMemoryView[];
  readonly obligations: readonly M7SupernaturalCreatureObligationView[];
  readonly cooldownUntilMonthIndex: number | null;
}

/** Strict M7 creature event payload drafts; the engine wraps the envelope. */
export type M7CreatureEventDraft =
  | {
    readonly type: 'creature_goal_changed';
    readonly payload: {
      readonly creatureId: string;
      readonly fromKind: M7CreatureGoalKind;
      readonly toKind: M7CreatureGoalKind;
      readonly reason: 'decided' | 'cooldown' | 'expired' | 'encounter';
    };
  }
  | {
    readonly type: 'creature_encounter_resolved';
    readonly payload: {
      readonly creatureId: string;
      readonly characterId: string;
      readonly source: 'hunt' | 'confront';
      readonly approach: 'hunt' | 'drive_off' | 'slay';
      readonly outcome: 'mauled' | 'sighted' | 'driven_off';
      readonly vitalityAfter: number;
    };
  }
  | {
    readonly type: 'creature_died';
    readonly payload: {
      readonly creatureId: string;
      readonly killerCharacterId: string;
      readonly approach: 'slay';
    };
  };

// ---------------------------------------------------------------------------
// Shared ordering and maintenance helpers
// ---------------------------------------------------------------------------

function compareStableText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareMemory(
  left: M7SupernaturalCreatureMemoryView,
  right: M7SupernaturalCreatureMemoryView,
): number {
  return left.monthIndex - right.monthIndex || compareStableText(left.memoryId, right.memoryId);
}

function orderMemory(
  memory: readonly M7SupernaturalCreatureMemoryView[],
  config: M7CreatureRuleConfig,
): readonly M7SupernaturalCreatureMemoryView[] {
  const sorted = [...memory].sort(compareMemory);
  const limit = Math.max(0, config.maxMemory);
  return limit === 0 ? [] : sorted.slice(-limit);
}

function normalizeGoals(
  goals: readonly M7SupernaturalCreatureGoalView[],
  config: M7CreatureRuleConfig,
): readonly M7SupernaturalCreatureGoalView[] {
  return goals.slice(0, Math.max(0, config.maxGoals));
}

function orderObligations(
  obligations: readonly M7SupernaturalCreatureObligationView[],
  config: M7CreatureRuleConfig,
): readonly M7SupernaturalCreatureObligationView[] {
  const unique = new Map<string, M7SupernaturalCreatureObligationView>();
  for (const obligation of obligations) {
    const key = `${obligation.pactId}|${obligation.kind}`;
    if (!unique.has(key)) unique.set(key, { ...obligation });
  }
  const limit = Math.max(0, config.maxObligations);
  return [...unique.values()]
    .sort((left, right) => compareStableText(left.pactId, right.pactId)
      || compareStableText(left.kind, right.kind))
    .slice(0, limit);
}

function realmVisitorIds(realms: readonly M7SupernaturalRealmView[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const realm of realms) {
    if (realm.visitorCharacterId !== null) ids.add(realm.visitorCharacterId);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Memory and obligation maintenance
// ---------------------------------------------------------------------------

export interface M7CreatureMemoryDraft {
  readonly monthIndex: number;
  readonly kind: M7CreatureMemoryKind;
  readonly characterId: string | null;
  readonly settlementId: string | null;
}

export interface M7CreatureMemoryAppendResult {
  readonly memoryId: string;
  readonly memory: readonly M7SupernaturalCreatureMemoryView[];
}

/**
 * Appends one memory entry: `memoryId = deriveStableId('memory',
 * '<creatureId>|<monthIndex>|<index>')` where `index` is one past the highest
 * index already used by the creature's memories recorded in the same month; entries
 * stay sorted by `(monthIndex, memoryId)` and the oldest beyond the cap is dropped.
 * Replaying the index derivation from 0 keeps the index monotonic after the cap
 * evicts older same-month entries (a count-based index would be reused and collide).
 */
export function appendCreatureMemory(
  creatureId: string,
  memory: readonly M7SupernaturalCreatureMemoryView[],
  draft: M7CreatureMemoryDraft,
  deriveStableId: M7StableIdDeriver,
  config: M7CreatureRuleConfig,
): M7CreatureMemoryAppendResult {
  const sameMonthIds = new Set(
    memory
      .filter((entry) => entry.monthIndex === draft.monthIndex)
      .map((entry) => entry.memoryId),
  );
  let index = 0;
  let matched = 0;
  while (matched < sameMonthIds.size) {
    if (sameMonthIds.has(deriveStableId('memory', `${creatureId}|${draft.monthIndex}|${index}`))) {
      matched += 1;
    }
    index += 1;
  }
  const memoryId = deriveStableId('memory', `${creatureId}|${draft.monthIndex}|${index}`);
  const entry: M7SupernaturalCreatureMemoryView = {
    memoryId,
    monthIndex: draft.monthIndex,
    kind: draft.kind,
    characterId: draft.characterId,
    settlementId: draft.settlementId,
  };
  return { memoryId, memory: orderMemory([...memory, entry], config) };
}

/** Keeps only obligations referencing active pacts, dedupes, sorts and caps at the frozen limit. */
export function syncCreatureObligations(
  obligations: readonly M7SupernaturalCreatureObligationView[],
  activePactIds: readonly string[],
  config: M7CreatureRuleConfig,
): readonly M7SupernaturalCreatureObligationView[] {
  const active = new Set(activePactIds);
  return orderObligations(obligations.filter((obligation) => active.has(obligation.pactId)), config);
}

/** Upserts an obligation for an active pact (inactive pacts are ignored) and enforces the cap. */
export function addCreatureObligation(
  obligations: readonly M7SupernaturalCreatureObligationView[],
  obligation: M7SupernaturalCreatureObligationView,
  activePactIds: readonly string[],
  config: M7CreatureRuleConfig,
): readonly M7SupernaturalCreatureObligationView[] {
  const active = new Set(activePactIds);
  const kept = obligations.filter((entry) => active.has(entry.pactId)
    && !(entry.pactId === obligation.pactId && entry.kind === obligation.kind));
  if (active.has(obligation.pactId)) kept.push({ ...obligation });
  return orderObligations(kept, config);
}

/** Pact-end cleanup helper (§5.3): drops every obligation referencing the ended pact. */
export function removeCreatureObligationsForPact(
  obligations: readonly M7SupernaturalCreatureObligationView[],
  pactId: string,
): readonly M7SupernaturalCreatureObligationView[] {
  return obligations.filter((obligation) => obligation.pactId !== pactId).map((obligation) => ({ ...obligation }));
}

// ---------------------------------------------------------------------------
// Goal selection and creation
// ---------------------------------------------------------------------------

export interface M7CreatureGoalSelectionInput {
  readonly creature: M7SupernaturalCreatureView;
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly characters: readonly M7CreatureCharacterView[];
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly hasPactCandidate: (creature: M7SupernaturalCreatureView) => boolean;
  /** Hunt selection is suppressed while the creature is cooling down. */
  readonly cooldownActive: boolean;
}

export interface M7CreatureGoalChoice {
  readonly kind: M7CreatureGoalKind;
  readonly targetRef: M7SupernaturalRefView | null;
}

/**
 * Fixed priority (design §3.4, §5.2 M7-2, D39): `guard` (a ruin in the
 * creature's province that is neither collapsed nor depleted) beats `hoard`
 * (any ruin in the province, when no standing ruin remains), then `seek_pact`
 * (injected candidate check) beats `hunt` (lowest stable id among living,
 * non-realm characters in the province, skipped during cooldown), then
 * `wander`. `guard` and `hoard` pick the lowest stable ruin id in the
 * province. Cooldown only suppresses `hunt`, never `seek_pact`.
 */
export function selectCreatureGoal(input: M7CreatureGoalSelectionInput): M7CreatureGoalChoice {
  const { creature, ruins, characters, realms, hasPactCandidate, cooldownActive } = input;
  const provinceRuins = ruins
    .filter((ruin) => ruin.provinceId === creature.provinceId)
    .sort((left, right) => compareStableText(left.ruinId, right.ruinId));
  const standingRuin = provinceRuins.find((ruin) => ruin.status !== 'collapsed' && ruin.status !== 'depleted');
  if (standingRuin) return { kind: 'guard', targetRef: { kind: 'ruin', id: standingRuin.ruinId } };
  const hoardRuin = provinceRuins[0];
  if (hoardRuin) return { kind: 'hoard', targetRef: { kind: 'ruin', id: hoardRuin.ruinId } };

  if (hasPactCandidate(creature)) return { kind: 'seek_pact', targetRef: null };
  if (!cooldownActive) {
    const realmBound = realmVisitorIds(realms);
    const huntTarget = characters
      .filter((character) => character.alive
        && character.provinceId === creature.provinceId
        && !realmBound.has(character.characterId))
      .sort((left, right) => compareStableText(left.characterId, right.characterId))[0];
    if (huntTarget) return { kind: 'hunt', targetRef: { kind: 'character', id: huntTarget.characterId } };
  }
  return { kind: 'wander', targetRef: null };
}

/** Builds a goal record with derived id and a `goalMonths` expiry window. */
export function createCreatureGoal(
  creatureId: string,
  monthIndex: number,
  choice: M7CreatureGoalChoice,
  deriveStableId: M7StableIdDeriver,
  config: M7CreatureRuleConfig,
): M7SupernaturalCreatureGoalView {
  return {
    goalId: deriveStableId('goal', `${creatureId}|${monthIndex}|${choice.kind}`),
    kind: choice.kind,
    targetRef: choice.targetRef,
    startedMonthIndex: monthIndex,
    expiresMonthIndex: monthIndex + config.goalMonths,
  };
}

// ---------------------------------------------------------------------------
// Monthly M7-2 creature stage
// ---------------------------------------------------------------------------

export interface M7CreatureMonthlyInput {
  readonly monthIndex: number;
  readonly creatures: readonly M7SupernaturalCreatureView[];
  readonly characters: readonly M7CreatureCharacterView[];
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly habitats: readonly M7CreatureHabitatView[];
  readonly activePactIds: readonly string[];
  readonly hasPactCandidate: (creature: M7SupernaturalCreatureView) => boolean;
  /** Draws `nextInt(streamName, maxExclusive)`; only `m7_creature` is requested. */
  readonly nextInt: (streamName: string, maxExclusive: number) => number;
  readonly deriveStableId: M7StableIdDeriver;
  readonly config: M7CreatureRuleConfig;
}

export interface M7CreatureVitalityPatch {
  readonly characterId: string;
  readonly previousVitality: number;
  readonly vitality: number;
}

export interface M7CreatureMonthlyResult {
  /** One patch per input creature, sorted by `creatureId`. */
  readonly creaturePatches: readonly M7CreatureStatePatch[];
  /** Only characters whose vitality changed, sorted by `characterId`. */
  readonly vitalityPatches: readonly M7CreatureVitalityPatch[];
  /**
   * Ordered deterministically: creatures by `creatureId`; per creature the
   * `creature_goal_changed` event (if any) precedes its
   * `creature_encounter_resolved` event. Different creatures may describe the
   * same live character; vitality is applied sequentially in creature order.
   */
  readonly events: readonly M7CreatureEventDraft[];
}

/**
 * M7-2 (`creature_monthly`) pure resolution (design §3.4, §5.2):
 *
 * 1. Dead creatures keep memory only; goals, obligations and cooldown are empty.
 * 2. Active creatures drop expired goals (`expiresMonthIndex < monthIndex`),
 *    clear a cooldown once `monthIndex > cooldownUntilMonthIndex`, and select a
 *    new goal only when none remains (see `selectCreatureGoal`). Hunt is
 *    suppressed while `monthIndex <= cooldownUntilMonthIndex`.
 * 3. A held or newly selected `hunt` goal resolves immediately against a
 *    living, same-province, non-realm character: one `m7_creature` draw in
 *    `[0, 10_000)` below `maulBP` mauls (vitality `max(1, v - maulVitality)`,
 *    memory `attacked`), otherwise only `sighted` is remembered. Afterwards the
 *    goal becomes `wander` and cooldown is set to `monthIndex + goalMonths`
 *    (three months inclusive). Invalid or unreachable hunt targets are cleared
 *    without an encounter and a new goal is selected.
 * 4. A `wander` goal moves the creature to one of its two habitat provinces
 *    with one `m7_creature` draw (`nextInt(stream, 2)`); no event.
 * 5. At most one `creature_goal_changed` event per creature per month is
 *    emitted when the goal kind differs between month start and month end
 *    (`fromKind !== toKind`), with reason `encounter` > `cooldown` > `expired`
 *    > `decided`.
 * 6. Memory is sorted/capped and obligations are synced to active pacts.
 *    This stage never emits `creature_died` and never writes economy/population.
 */
export function resolveCreatureMonthly(input: M7CreatureMonthlyInput): M7CreatureMonthlyResult {
  const { monthIndex, config, deriveStableId } = input;
  const charactersById = new Map(input.characters.map((character) => [character.characterId, character]));
  const realmBound = realmVisitorIds(input.realms);
  const habitatsBySpecies = new Map(input.habitats.map((habitat) => [habitat.speciesId, habitat.habitatProvinceIds]));
  const vitalityById = new Map(input.characters.map((character) => [character.characterId, character.vitality]));
  const changedVitality = new Set<string>();
  const creaturePatches: M7CreatureStatePatch[] = [];
  const events: M7CreatureEventDraft[] = [];

  const sortedCreatures = [...input.creatures].sort((left, right) => compareStableText(left.creatureId, right.creatureId));
  for (const creature of sortedCreatures) {
    const memory = orderMemory(creature.memory, config);
    if (creature.status === 'dead') {
      creaturePatches.push({
        creatureId: creature.creatureId,
        status: 'dead',
        provinceId: creature.provinceId,
        goals: [],
        memory,
        obligations: [],
        cooldownUntilMonthIndex: null,
      });
      continue;
    }

    const startGoals = normalizeGoals(creature.goals, config);
    const startKind = startGoals[0]?.kind ?? null;
    let goals = startGoals.filter((goal) => !(goal.expiresMonthIndex !== null && goal.expiresMonthIndex < monthIndex));
    const expired = goals.length < startGoals.length;
    let provinceId = creature.provinceId;
    let cooldownUntilMonthIndex = creature.cooldownUntilMonthIndex;
    if (cooldownUntilMonthIndex !== null && monthIndex > cooldownUntilMonthIndex) cooldownUntilMonthIndex = null;
    const cooldownActive = cooldownUntilMonthIndex !== null && monthIndex <= cooldownUntilMonthIndex;
    let workingMemory = memory;
    let wanderMove = goals.length > 0 && goals[0]!.kind === 'wander';
    let encounterEvent: M7CreatureEventDraft | null = null;
    let encounterHappened = false;
    let huntBlockedByCooldown = false;

    const resolveHunt = (target: M7CreatureCharacterView): void => {
      const rollBP = input.nextInt(M7_RNG_STREAMS.creature, 10_000);
      if (!Number.isInteger(rollBP) || rollBP < 0 || rollBP >= 10_000) {
        throw new RangeError(`Invalid creature hunt roll: ${String(rollBP)}`);
      }
      const currentVitality = vitalityById.get(target.characterId) ?? target.vitality;
      let outcome: 'mauled' | 'sighted';
      let vitalityAfter: number;
      let memoryKind: M7CreatureMemoryKind;
      if (rollBP < config.maulBP) {
        outcome = 'mauled';
        vitalityAfter = Math.max(1, currentVitality - config.maulVitality);
        memoryKind = 'attacked';
        if (vitalityAfter !== currentVitality) {
          vitalityById.set(target.characterId, vitalityAfter);
          changedVitality.add(target.characterId);
        }
      } else {
        outcome = 'sighted';
        vitalityAfter = currentVitality;
        memoryKind = 'sighted';
      }
      workingMemory = appendCreatureMemory(creature.creatureId, workingMemory, {
        monthIndex,
        kind: memoryKind,
        characterId: target.characterId,
        settlementId: null,
      }, deriveStableId, config).memory;
      encounterEvent = {
        type: 'creature_encounter_resolved',
        payload: {
          creatureId: creature.creatureId,
          characterId: target.characterId,
          source: 'hunt',
          approach: 'hunt',
          outcome,
          vitalityAfter,
        },
      };
      encounterHappened = true;
      goals = [createCreatureGoal(creature.creatureId, monthIndex, { kind: 'wander', targetRef: null }, deriveStableId, config)];
      cooldownUntilMonthIndex = monthIndex + config.goalMonths;
    };

    if (goals.length > 0 && goals[0]!.kind === 'hunt') {
      const huntGoal = goals[0]!;
      const targetId = huntGoal.targetRef?.kind === 'character' ? huntGoal.targetRef.id : null;
      const target = targetId !== null ? charactersById.get(targetId) : undefined;
      const reachable = !cooldownActive && target !== undefined && target.alive
        && target.provinceId === provinceId && !realmBound.has(target.characterId);
      if (reachable && target !== undefined) resolveHunt(target);
      else goals = [];
    }

    if (goals.length === 0) {
      const unrestricted = selectCreatureGoal({
        creature: { ...creature, provinceId },
        ruins: input.ruins,
        characters: input.characters,
        realms: input.realms,
        hasPactCandidate: input.hasPactCandidate,
        cooldownActive: false,
      });
      const blockedHunt = cooldownActive && unrestricted.kind === 'hunt';
      const chosen = blockedHunt
        ? selectCreatureGoal({
          creature: { ...creature, provinceId },
          ruins: input.ruins,
          characters: input.characters,
          realms: input.realms,
          hasPactCandidate: input.hasPactCandidate,
          cooldownActive: true,
        })
        : unrestricted;
      huntBlockedByCooldown = blockedHunt;
      goals = [createCreatureGoal(creature.creatureId, monthIndex, chosen, deriveStableId, config)];
      if (chosen.kind === 'wander') {
        wanderMove = true;
      } else if (chosen.kind === 'hunt') {
        const targetId = chosen.targetRef?.kind === 'character' ? chosen.targetRef.id : null;
        const target = targetId !== null ? charactersById.get(targetId) : undefined;
        if (target && target.alive && target.provinceId === provinceId && !realmBound.has(target.characterId)) {
          resolveHunt(target);
        } else {
          goals = [];
        }
      }
    }

    if (wanderMove) {
      const habitat = habitatsBySpecies.get(creature.speciesId);
      if (!habitat) throw new Error(`Missing creature habitat for species ${creature.speciesId}`);
      const pick = input.nextInt(M7_RNG_STREAMS.creature, habitat.length);
      if (!Number.isInteger(pick) || pick < 0 || pick >= habitat.length) {
        throw new RangeError(`Invalid creature wander draw: ${String(pick)}`);
      }
      provinceId = habitat[pick]!;
    }

    const endKind = goals[0]?.kind ?? null;
    if (startKind !== null && endKind !== null && startKind !== endKind) {
      const reason = encounterHappened
        ? 'encounter'
        : huntBlockedByCooldown
          ? 'cooldown'
          : expired
            ? 'expired'
            : 'decided';
      events.push({
        type: 'creature_goal_changed',
        payload: { creatureId: creature.creatureId, fromKind: startKind, toKind: endKind, reason },
      });
    }
    if (encounterEvent !== null) events.push(encounterEvent);

    creaturePatches.push({
      creatureId: creature.creatureId,
      status: 'active',
      provinceId,
      goals,
      memory: workingMemory,
      obligations: syncCreatureObligations(creature.obligations, input.activePactIds, config),
      cooldownUntilMonthIndex,
    });
  }

  const vitalityPatches = [...changedVitality].sort(compareStableText).map((characterId) => {
    const inputCharacter = charactersById.get(characterId);
    return {
      characterId,
      previousVitality: inputCharacter ? inputCharacter.vitality : vitalityById.get(characterId)!,
      vitality: vitalityById.get(characterId)!,
    };
  });

  return { creaturePatches, vitalityPatches, events };
}

// ---------------------------------------------------------------------------
// confront_creature resolution (design §3.4, §5.1)
// ---------------------------------------------------------------------------

export interface M7ConfrontCreatureInput {
  readonly creature: M7SupernaturalCreatureView;
  readonly actorId: string;
  readonly actorVitality: number;
  readonly approach: 'drive_off' | 'slay';
  readonly monthIndex: number;
  /** Injected `escalationTotalBP(state, actor)`. */
  readonly actorBandBP: number;
  /** Injected species `mightBP` from the content table. */
  readonly mightBP: number;
  /** One `m7_creature` draw in `[0, 10_000)`, supplied by the caller. */
  readonly rollBP: number;
  readonly deriveStableId: M7StableIdDeriver;
  readonly config: M7CreatureRuleConfig;
}

export interface M7ConfrontCreatureResult {
  readonly success: boolean;
  readonly successBP: number;
  readonly outcome: 'driven_off' | 'slay' | 'mauled';
  /** Exactly one event draft per confrontation. */
  readonly event: M7CreatureEventDraft;
  readonly creature: M7CreatureStatePatch;
  readonly actorVitality: number;
  readonly creatureDied: boolean;
}

/** `clamp(base + floor((actorBandBP - mightBP) / 2), min, max)`. */
export function creatureConfrontSuccessBP(
  actorBandBP: number,
  mightBP: number,
  config: M7CreatureRuleConfig,
): number {
  const raw = config.confrontBaseBP + Math.floor((actorBandBP - mightBP) / 2);
  return Math.max(config.confrontMinBP, Math.min(config.confrontMaxBP, raw));
}

/**
 * `resolveCreatureConfrontation` (design §3.4): synchronic pure settlement of
 * `confront_creature`. Each call produces exactly one event:
 * - `rollBP < successBP` and `slay` → `creature_died`; the creature becomes a
 *   dead body (goals/obligations/cooldown cleared, memory kept).
 * - `rollBP < successBP` and `drive_off` → `creature_encounter_resolved`
 *   (`driven_off`); memory `driven_off`, goal cleared to `wander`, cooldown set
 *   to `monthIndex + goalMonths`.
 * - otherwise → `creature_encounter_resolved` (`mauled`); actor vitality
 *   `max(1, v - maulVitality)`, memory `attacked`, goal set to `hunt` the actor
 *   for `goalMonths`.
 * Only creature fields, memory/goals and actor vitality are returned; M4
 * resolver, attributes, economy, population and ledgers are untouched.
 */
export function resolveCreatureConfrontation(input: M7ConfrontCreatureInput): M7ConfrontCreatureResult {
  const { creature, actorId, actorVitality, approach, monthIndex, actorBandBP, mightBP, rollBP } = input;
  if (!Number.isInteger(rollBP) || rollBP < 0 || rollBP >= 10_000) {
    throw new RangeError(`Invalid confrontation roll: ${String(rollBP)}`);
  }
  const successBP = creatureConfrontSuccessBP(actorBandBP, mightBP, input.config);
  const success = rollBP < successBP;
  const memory = orderMemory(creature.memory, input.config);

  if (success && approach === 'slay') {
    return {
      success,
      successBP,
      outcome: 'slay',
      event: {
        type: 'creature_died',
        payload: { creatureId: creature.creatureId, killerCharacterId: actorId, approach: 'slay' },
      },
      creature: {
        creatureId: creature.creatureId,
        status: 'dead',
        provinceId: creature.provinceId,
        goals: [],
        memory,
        obligations: [],
        cooldownUntilMonthIndex: null,
      },
      actorVitality,
      creatureDied: true,
    };
  }

  if (success) {
    const appended = appendCreatureMemory(creature.creatureId, memory, {
      monthIndex,
      kind: 'driven_off',
      characterId: actorId,
      settlementId: null,
    }, input.deriveStableId, input.config);
    return {
      success,
      successBP,
      outcome: 'driven_off',
      event: {
        type: 'creature_encounter_resolved',
        payload: {
          creatureId: creature.creatureId,
          characterId: actorId,
          source: 'confront',
          approach: 'drive_off',
          outcome: 'driven_off',
          vitalityAfter: actorVitality,
        },
      },
      creature: {
        creatureId: creature.creatureId,
        status: 'active',
        provinceId: creature.provinceId,
        goals: [
          createCreatureGoal(creature.creatureId, monthIndex, { kind: 'wander', targetRef: null }, input.deriveStableId, input.config),
        ],
        memory: appended.memory,
        obligations: creature.obligations.map((obligation) => ({ ...obligation })),
        cooldownUntilMonthIndex: monthIndex + input.config.goalMonths,
      },
      actorVitality,
      creatureDied: false,
    };
  }

  const vitalityAfter = Math.max(1, actorVitality - input.config.maulVitality);
  const appended = appendCreatureMemory(creature.creatureId, memory, {
    monthIndex,
    kind: 'attacked',
    characterId: actorId,
    settlementId: null,
  }, input.deriveStableId, input.config);
  return {
    success,
    successBP,
    outcome: 'mauled',
    event: {
      type: 'creature_encounter_resolved',
      payload: {
        creatureId: creature.creatureId,
        characterId: actorId,
        source: 'confront',
        approach,
        outcome: 'mauled',
        vitalityAfter,
      },
    },
    creature: {
      creatureId: creature.creatureId,
      status: 'active',
      provinceId: creature.provinceId,
      goals: [
        createCreatureGoal(creature.creatureId, monthIndex, {
          kind: 'hunt',
          targetRef: { kind: 'character', id: actorId },
        }, input.deriveStableId, input.config),
      ],
      memory: appended.memory,
      obligations: creature.obligations.map((obligation) => ({ ...obligation })),
      cooldownUntilMonthIndex: creature.cooldownUntilMonthIndex,
    },
    actorVitality: vitalityAfter,
    creatureDied: false,
  };
}

/** Injected rejection code strings (from `m7Commands.ts`); no literals live here. */
export interface M7ConfrontRejectionCodes {
  readonly creatureNotFound: string;
  readonly creatureDead: string;
  readonly notAtCreatureProvince: string;
  readonly characterUnavailable: string;
  readonly invalidApproach: string;
}

export interface M7ConfrontPreconditionInput {
  readonly creature: M7SupernaturalCreatureView | null;
  readonly actor: M7CreatureCharacterView | null;
  readonly approach: string;
  readonly realms: readonly M7SupernaturalRealmView[];
}

/**
 * `confront_creature` preconditions (design §5.1): acting character is alive,
 * not captive and not a realm visitor, located in the creature's province, and
 * the creature is active. Returns the injected rejection code, or null when
 * the command may resolve. `actingCharacterId === actorId` stays in the
 * command layer.
 */
export function checkConfrontCreaturePrecondition(
  input: M7ConfrontPreconditionInput,
  codes: M7ConfrontRejectionCodes,
): string | null {
  if (input.approach !== 'drive_off' && input.approach !== 'slay') return codes.invalidApproach;
  if (input.creature === null) return codes.creatureNotFound;
  if (input.creature.status !== 'active') return codes.creatureDead;
  const actor = input.actor;
  if (actor === null || !actor.alive || actor.captive) return codes.characterUnavailable;
  if (realmVisitorIds(input.realms).has(actor.characterId)) return codes.characterUnavailable;
  if (actor.provinceId !== input.creature.provinceId) return codes.notAtCreatureProvince;
  return null;
}

// ---------------------------------------------------------------------------
// Extinction report (read-only, report口径)
// ---------------------------------------------------------------------------

export interface M7CreatureSpeciesStatus {
  readonly speciesId: string;
  readonly livingCount: number;
  readonly extinct: boolean;
}

export interface M7CreatureExtinctionReport {
  readonly species: readonly M7CreatureSpeciesStatus[];
  readonly extinctSpeciesIds: readonly string[];
  readonly anyExtinct: boolean;
}

/**
 * Read-only extinction report: a species is extinct when it has no active
 * creature left. Four fixed records always remain; extinction never deletes
 * them and `creature_died` is the only death source.
 */
export function reportCreatureExtinction(
  creatures: readonly M7SupernaturalCreatureView[],
  speciesIds: readonly string[],
): M7CreatureExtinctionReport {
  const sortedSpeciesIds = [...new Set(speciesIds)].sort(compareStableText);
  const species = sortedSpeciesIds.map((speciesId) => {
    const livingCount = creatures.filter((creature) => creature.speciesId === speciesId && creature.status === 'active').length;
    return { speciesId, livingCount, extinct: livingCount === 0 };
  });
  const extinctSpeciesIds = species.filter((entry) => entry.extinct).map((entry) => entry.speciesId);
  return { species, extinctSpeciesIds, anyExtinct: extinctSpeciesIds.length > 0 };
}
