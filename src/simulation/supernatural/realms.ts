/**
 * M7 supernatural realm pure rules (design §3.6, §5.1 enter_realm/leave_realm,
 * §5.2 M7-4 realm_monthly, §5.3 cleanup responsibility, §4.2 I-07 isolation).
 *
 * Pure, dependency-injected rules for spiritual realms: entry cost validation
 * and settlement account selection, monthly trap/trial draws, forced exits
 * (timeout / ejected / visitor_died), the one-per-realm hidden relic blessing
 * and the isolation projection consumed by I-07 and `monthCore.isRealmBound`.
 *
 * Boundary (design §2.5, §4.1): this module imports only `supernatural/types.ts`
 * and `supernatural/streams.ts`. It imports no `core/*` module: M7 contract
 * constants (thresholds, caps, materials resource ID), content lookups
 * (artifact band/capability), the account/state projections, the m3Map
 * location→province resolver and the `m7_realm` RNG source are injected.
 * Nothing here mutates its input.
 *
 * Return shape: the engine applies the returned `realm` patch, character
 * `locationId` patches, `consumption` economy operation (enter_realm costs
 * materials 4), appended artifact draft and ordered event drafts. For the
 * hidden relic the engine materializes `artifact.provenanceEntry` with the
 * `artifact_recorded` event's id as its `eventId` (I-04 requires the first
 * provenance entry to be `recorded` from `{kind:'none'}`; the
 * `artifact_recorded.origin = 'realm_blessing'` marks the realm source).
 *
 * M7-4 order inside one world month (design §5.2):
 *   1. visitor died in the M5 death phase → `realm_exited(visitor_died)`,
 *      no draw, no trial;
 *   2. defensive pre-draw guard for a visitor already at a forced-exit
 *      boundary (`monthsInside >= maxStayMonths` → timeout, `fails >= maxFails`
 *      → ejected);
 *   3. `monthsInside += 1`;
 *   4. `trapMonths > 0` → decrement and skip the trial with no event and no
 *      draw; otherwise draw `m7_realm`: `rollBP < trapBP` sets
 *      `trapMonths = 1 + nextInt(maxTrapMonths)` and emits `realm_trapped`;
 *      otherwise the trial draw `nextInt(10_000) <= trialBP` passes (or
 *      blesses on the third pass) and the rest fail;
 *   5. forced-exit check after resolution: `monthsInside >= maxStayMonths` →
 *      timeout, else `fails >= maxFails` → ejected;
 *   6. every exit clears the visitor fields and counters, emits `realm_exited`
 *      and restores the character `locationId` to the gate ruin province;
 *      the realm keeps `status: 'open'`.
 */

import { M7_RNG_STREAMS, type M7RngStreamName } from './streams';
import type {
  M7ArtifactCapability,
  M7SupernaturalArtifactView,
  M7SupernaturalRealmView,
  M7SupernaturalRuinView,
} from './types';

const BP_SCALE = 10_000;

/** Injected M7 contract constants (single source: `core/m7Types.ts`). */
export interface RealmRuleConfig {
  readonly trapBP: number;
  readonly trialBP: number;
  readonly trialsToBlessing: number;
  readonly maxFails: number;
  readonly maxStayMonths: number;
  readonly maxTrapMonths: number;
  readonly entryCostMaterials: number;
  readonly materialsResourceId: string;
}

/** Injected single `m7_realm` stream source (engine binds `RngStreams`). */
export interface RealmRngSource {
  nextInt(stream: M7RngStreamName, bound: number): number;
}

export interface RealmCharacterProjection {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly locationId: string;
  readonly imprisoned: boolean;
  readonly activeActivityId: string | null;
  readonly hasAcceptedContract: boolean;
  readonly permissions: readonly string[];
}

export interface RealmSettlementProjection {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
}

export interface RealmAccountProjection {
  readonly settlementId: string;
  readonly resourceId: string;
  readonly balance: number;
}

export interface RealmArtifactBlueprintProjection {
  readonly blueprintId: string;
  readonly bandBP: number;
  readonly capability: M7ArtifactCapability;
}

export interface RealmCharacterLocationPatch {
  readonly characterId: string;
  readonly locationId: string;
}

/** Engine applies this through `applyM6EconomyOperations` (consumption ledger). */
export interface RealmConsumptionOperation {
  readonly kind: 'consumption';
  readonly settlementId: string;
  readonly resourceId: string;
  readonly amount: number;
}

export type RealmEventParticipantKind = 'artifact' | 'character' | 'realm' | 'settlement';

export interface RealmEventParticipant {
  readonly kind: RealmEventParticipantKind;
  readonly id: string;
}

export interface RealmEnteredEventDraft {
  readonly type: 'realm_entered';
  readonly budgetClass: 'public_command';
  readonly participants: readonly RealmEventParticipant[];
  readonly payload: {
    readonly realmId: string;
    readonly visitorCharacterId: string;
    readonly settlementId: string;
    readonly costMaterials: number;
  };
}

export interface RealmTrialResolvedEventDraft {
  readonly type: 'realm_trial_resolved';
  readonly budgetClass: 'realm_monthly';
  readonly participants: readonly RealmEventParticipant[];
  readonly payload: {
    readonly realmId: string;
    readonly visitorCharacterId: string;
    readonly outcome: 'passed' | 'failed' | 'blessing';
    readonly trialPasses: number;
    readonly fails: number;
  };
}

export interface RealmTrappedEventDraft {
  readonly type: 'realm_trapped';
  readonly budgetClass: 'realm_monthly';
  readonly participants: readonly RealmEventParticipant[];
  readonly payload: {
    readonly realmId: string;
    readonly visitorCharacterId: string;
    readonly trapMonths: number;
  };
}

export interface RealmExitedEventDraft {
  readonly type: 'realm_exited';
  readonly budgetClass: 'public_command' | 'realm_monthly';
  readonly participants: readonly RealmEventParticipant[];
  readonly payload: {
    readonly realmId: string;
    readonly visitorCharacterId: string;
    readonly reason: 'player' | 'timeout' | 'ejected' | 'visitor_died';
  };
}

export interface RealmArtifactRecordedEventDraft {
  readonly type: 'artifact_recorded';
  readonly budgetClass: 'realm_monthly';
  readonly participants: readonly RealmEventParticipant[];
  readonly payload: {
    readonly artifactId: string;
    readonly blueprintId: string;
    readonly origin: 'realm_blessing';
    readonly holderRef: { readonly kind: 'character'; readonly id: string };
    readonly bandBP: number;
    readonly capability: M7ArtifactCapability;
  };
}

export type RealmEventDraft =
  | RealmEnteredEventDraft
  | RealmTrialResolvedEventDraft
  | RealmTrappedEventDraft
  | RealmExitedEventDraft
  | RealmArtifactRecordedEventDraft;

// ---------------------------------------------------------------------------
// enter_realm (design §5.1)
// ---------------------------------------------------------------------------

export type RealmEnterRejectionCode =
  | 'REALM_NOT_FOUND'
  | 'REALM_SEALED'
  | 'REALM_OCCUPIED'
  | 'NOT_AT_GATE_PROVINCE'
  | 'REALM_GATE_AHEAD'
  | 'NO_DEBIT_AUTHORITY'
  | 'INSUFFICIENT_STOCK'
  | 'CHARACTER_UNAVAILABLE';

export interface RealmEnterInput {
  readonly monthIndex: number;
  readonly actingCharacterId: string;
  readonly realmId: string;
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly characters: readonly RealmCharacterProjection[];
  readonly settlements: readonly RealmSettlementProjection[];
  readonly accounts: readonly RealmAccountProjection[];
  /** Maps a character `locationId` through the frozen m3Map to its province. */
  readonly resolveProvinceId: (locationId: string) => string | null;
  readonly config: RealmRuleConfig;
}

export interface RealmEnterSuccess {
  readonly ok: true;
  readonly realm: M7SupernaturalRealmView;
  readonly characterLocation: RealmCharacterLocationPatch;
  readonly economyOperation: RealmConsumptionOperation;
  readonly event: RealmEnteredEventDraft;
}

export type RealmEnterResult =
  | RealmEnterSuccess
  | { readonly ok: false; readonly code: RealmEnterRejectionCode };

// ---------------------------------------------------------------------------
// leave_realm (design §5.1)
// ---------------------------------------------------------------------------

export type RealmLeaveRejectionCode = 'REALM_NOT_FOUND' | 'NOT_REALM_VISITOR' | 'REALM_TRAPPED';

export interface RealmLeaveInput {
  readonly actingCharacterId: string;
  readonly realmId: string;
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly ruins: readonly M7SupernaturalRuinView[];
}

export interface RealmLeaveSuccess {
  readonly ok: true;
  readonly realm: M7SupernaturalRealmView;
  readonly characterLocation: RealmCharacterLocationPatch;
  readonly event: RealmExitedEventDraft;
}

export type RealmLeaveResult =
  | RealmLeaveSuccess
  | { readonly ok: false; readonly code: RealmLeaveRejectionCode };

// ---------------------------------------------------------------------------
// realm_monthly (M7-4, design §5.2)
// ---------------------------------------------------------------------------

export interface RealmGrantedArtifactProvenanceDraft {
  readonly monthIndex: number;
  readonly kind: 'recorded';
  readonly fromRef: { readonly kind: 'none'; readonly id: null };
  readonly toRef: { readonly kind: 'character'; readonly id: string };
}

export interface RealmGrantedArtifactDraft {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly bandBP: number;
  readonly capability: M7ArtifactCapability;
  readonly holder: { readonly kind: 'character'; readonly id: string };
  /** The engine completes this entry with the appended `artifact_recorded` event id. */
  readonly provenanceEntry: RealmGrantedArtifactProvenanceDraft;
}

export interface RealmMonthlyInput {
  readonly monthIndex: number;
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly characters: readonly RealmCharacterProjection[];
  readonly artifactBlueprints: readonly RealmArtifactBlueprintProjection[];
  readonly config: RealmRuleConfig;
  readonly rng: RealmRngSource;
  readonly deriveArtifactId: (blueprintId: string) => string;
}

export interface RealmMonthlyResult {
  /** Updated realm record when a visitor was present this month, else null. */
  readonly realm: M7SupernaturalRealmView | null;
  /** Forced-exit (or player-equivalent) location restore, else null. */
  readonly characterLocation: RealmCharacterLocationPatch | null;
  /** Hidden relic granted this month, else null. */
  readonly artifact: RealmGrantedArtifactDraft | null;
  readonly events: readonly RealmEventDraft[];
}

// ---------------------------------------------------------------------------
// Isolation projection (design §4.2 I-07)
// ---------------------------------------------------------------------------

export type RealmIsolationViolationCode =
  | 'REALM_MULTIPLE_VISITORS'
  | 'REALM_VISITOR_NOT_LIVING'
  | 'REALM_VISITOR_WRONG_LOCATION'
  | 'REALM_VISITOR_ACTIVE_ACTIVITY'
  | 'REALM_VISITOR_ACCEPTED_CONTRACT'
  | 'REALM_LOCATION_OCCUPIED_BY_NON_VISITOR'
  | 'REALM_GOAL_REFERENCES_LOCATION'
  | 'REALM_ACTIVITY_REFERENCES_LOCATION'
  | 'REALM_CONTRACT_REFERENCES_LOCATION'
  | 'REALM_GATE_RUIN_MISSING'
  | 'REALM_OPEN_WARD_MISMATCH'
  | 'REALM_COUNTERS_WITHOUT_VISITOR'
  | 'REALM_COUNTER_OUT_OF_RANGE';

export interface RealmIsolationViolation {
  readonly code: RealmIsolationViolationCode;
  readonly realmId: string | null;
  readonly referenceId: string | null;
  readonly detail: string;
}

export interface RealmIsolationCharacter {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly locationId: string;
  readonly activeActivityId: string | null;
  readonly hasAcceptedContract: boolean;
}

export interface RealmIsolationGoal {
  readonly goalId: string;
  readonly targetId: string | null;
  readonly targetProvinceId: string | null;
}

export interface RealmIsolationActivity {
  readonly activityId: string;
  readonly targetId: string | null;
}

export interface RealmIsolationContract {
  readonly contractId: string;
  readonly status: string;
  readonly recipientCharacterId: string;
  readonly targetProvinceId: string | null;
}

export interface RealmIsolationInput {
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly characters: readonly RealmIsolationCharacter[];
  readonly goals: readonly RealmIsolationGoal[];
  readonly activities: readonly RealmIsolationActivity[];
  readonly contracts: readonly RealmIsolationContract[];
  readonly config: RealmRuleConfig;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Code-unit identifier comparison matching `core/ids.compareStableIds` without importing core. */
function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalParticipants(participants: readonly RealmEventParticipant[]): RealmEventParticipant[] {
  const unique = new Map<string, RealmEventParticipant>();
  for (const participant of participants) {
    unique.set(`${participant.kind}\u0000${participant.id}`, participant);
  }
  return [...unique.values()].sort((left, right) =>
    compareStable(left.kind, right.kind) || compareStable(left.id, right.id));
}

function realmEventParticipants(realmId: string, visitorCharacterId: string): RealmEventParticipant[] {
  return canonicalParticipants([
    { kind: 'realm', id: realmId },
    { kind: 'character', id: visitorCharacterId },
  ]);
}

function findGateRuin(
  realm: M7SupernaturalRealmView,
  ruins: readonly M7SupernaturalRuinView[],
): M7SupernaturalRuinView | null {
  return ruins.find((ruin) => ruin.ruinId === realm.gateRuinId) ?? null;
}

function clearedRealm(realm: M7SupernaturalRealmView): M7SupernaturalRealmView {
  return {
    ...realm,
    visitorCharacterId: null,
    enteredMonthIndex: null,
    monthsInside: 0,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
  };
}

function realmExitedEvent(
  realmId: string,
  visitorCharacterId: string,
  reason: 'player' | 'timeout' | 'ejected' | 'visitor_died',
  budgetClass: 'public_command' | 'realm_monthly',
): RealmExitedEventDraft {
  return {
    type: 'realm_exited',
    budgetClass,
    participants: realmEventParticipants(realmId, visitorCharacterId),
    payload: { realmId, visitorCharacterId, reason },
  };
}

function trialResolvedEvent(
  realmId: string,
  visitorCharacterId: string,
  outcome: 'passed' | 'failed' | 'blessing',
  trialPasses: number,
  fails: number,
): RealmTrialResolvedEventDraft {
  return {
    type: 'realm_trial_resolved',
    budgetClass: 'realm_monthly',
    participants: realmEventParticipants(realmId, visitorCharacterId),
    payload: { realmId, visitorCharacterId, outcome, trialPasses, fails },
  };
}

function forcedExit(
  realm: M7SupernaturalRealmView,
  visitorCharacterId: string,
  reason: 'timeout' | 'ejected' | 'visitor_died',
  gateProvinceId: string | null,
  priorEvents: readonly RealmEventDraft[],
  artifact: RealmGrantedArtifactDraft | null,
): RealmMonthlyResult {
  return {
    realm: clearedRealm(realm),
    characterLocation: gateProvinceId === null
      ? null
      : { characterId: visitorCharacterId, locationId: gateProvinceId },
    artifact,
    events: [...priorEvents, realmExitedEvent(realm.realmId, visitorCharacterId, reason, 'realm_monthly')],
  };
}

/** Entry account rule: max population among the province's settlements, ties to the smallest settlementId. */
function selectSettlement(
  settlements: readonly RealmSettlementProjection[],
  provinceId: string,
): RealmSettlementProjection | null {
  let best: RealmSettlementProjection | null = null;
  for (const settlement of settlements) {
    if (settlement.provinceId !== provinceId) continue;
    if (best === null
      || settlement.population > best.population
      || (settlement.population === best.population && compareStable(settlement.settlementId, best.settlementId) < 0)) {
      best = settlement;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Public rules
// ---------------------------------------------------------------------------

/**
 * I-07 owner judge used by `monthCore.isRealmBound`: a character is realm-bound
 * iff some realm lists them as its visitor.
 */
export function isRealmBound(
  realms: readonly Pick<M7SupernaturalRealmView, 'visitorCharacterId'>[],
  characterId: string,
): boolean {
  return realms.some((realm) => realm.visitorCharacterId === characterId);
}

/** `enter_realm`: realm open, no visitor anywhere, available actor at the gate ruin province, provable materials 4. */
export function planEnterRealm(input: RealmEnterInput): RealmEnterResult {
  const reject = (code: RealmEnterRejectionCode): RealmEnterResult => ({ ok: false, code });
  const realm = input.realms.find((candidate) => candidate.realmId === input.realmId);
  if (realm === undefined) return reject('REALM_NOT_FOUND');
  const actor = input.characters.find((candidate) => candidate.characterId === input.actingCharacterId);
  if (actor === undefined || actor.status !== 'living') return reject('CHARACTER_UNAVAILABLE');
  if (actor.imprisoned
    || actor.activeActivityId !== null
    || actor.hasAcceptedContract
    || isRealmBound(input.realms, actor.characterId)) {
    return reject('CHARACTER_UNAVAILABLE');
  }
  if (realm.status !== 'open') return reject('REALM_SEALED');
  if (input.realms.some((candidate) => candidate.visitorCharacterId !== null)) return reject('REALM_OCCUPIED');
  const gateRuin = findGateRuin(realm, input.ruins);
  if (gateRuin === null) return reject('REALM_GATE_AHEAD');
  const actorProvinceId = input.resolveProvinceId(actor.locationId);
  if (actorProvinceId === null || actorProvinceId !== gateRuin.provinceId) return reject('NOT_AT_GATE_PROVINCE');
  const settlement = selectSettlement(input.settlements, actorProvinceId);
  if (settlement === null) return reject('REALM_GATE_AHEAD');
  const account = input.accounts.find((candidate) =>
    candidate.settlementId === settlement.settlementId
    && candidate.resourceId === input.config.materialsResourceId);
  if (account === undefined) return reject('REALM_GATE_AHEAD');
  if (!actor.permissions.includes(`account.spend:${settlement.settlementId}`)) return reject('NO_DEBIT_AUTHORITY');
  if (account.balance < input.config.entryCostMaterials) return reject('INSUFFICIENT_STOCK');

  const entered: M7SupernaturalRealmView = {
    ...realm,
    visitorCharacterId: actor.characterId,
    enteredMonthIndex: input.monthIndex,
    monthsInside: 0,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
  };
  return {
    ok: true,
    realm: entered,
    characterLocation: { characterId: actor.characterId, locationId: entered.realmLocationId },
    economyOperation: {
      kind: 'consumption',
      settlementId: settlement.settlementId,
      resourceId: input.config.materialsResourceId,
      amount: input.config.entryCostMaterials,
    },
    event: {
      type: 'realm_entered',
      budgetClass: 'public_command',
      participants: canonicalParticipants([
        { kind: 'realm', id: entered.realmId },
        { kind: 'settlement', id: settlement.settlementId },
        { kind: 'character', id: actor.characterId },
      ]),
      payload: {
        realmId: entered.realmId,
        visitorCharacterId: actor.characterId,
        settlementId: settlement.settlementId,
        costMaterials: input.config.entryCostMaterials,
      },
    },
  };
}

/** `leave_realm`: only the realm visitor may leave, and never while trapped. */
export function planLeaveRealm(input: RealmLeaveInput): RealmLeaveResult {
  const realm = input.realms.find((candidate) => candidate.realmId === input.realmId);
  if (realm === undefined) return { ok: false, code: 'REALM_NOT_FOUND' };
  if (realm.visitorCharacterId !== input.actingCharacterId) return { ok: false, code: 'NOT_REALM_VISITOR' };
  if (realm.trapMonths > 0) return { ok: false, code: 'REALM_TRAPPED' };
  const gateRuin = findGateRuin(realm, input.ruins);
  if (gateRuin === null) return { ok: false, code: 'REALM_NOT_FOUND' };
  return {
    ok: true,
    realm: clearedRealm(realm),
    characterLocation: { characterId: input.actingCharacterId, locationId: gateRuin.provinceId },
    event: realmExitedEvent(realm.realmId, input.actingCharacterId, 'player', 'public_command'),
  };
}

/** M7-4 `realm_monthly`: one visit-month of trap/trial resolution plus forced-exit rules. */
export function resolveRealmMonthly(input: RealmMonthlyInput): RealmMonthlyResult {
  const { config } = input;
  const realm = [...input.realms]
    .sort((left, right) => compareStable(left.realmId, right.realmId))
    .find((candidate) => candidate.visitorCharacterId !== null);
  if (realm === undefined) {
    return { realm: null, characterLocation: null, artifact: null, events: [] };
  }
  const visitorCharacterId = realm.visitorCharacterId as string;
  const gateProvinceId = findGateRuin(realm, input.ruins)?.provinceId ?? null;
  const visitor = input.characters.find((character) => character.characterId === visitorCharacterId);

  // Death cleanup wins over every draw; a pre-existing forced-exit boundary also
  // exits before any draw (valid states never start a month at the boundary).
  if (visitor === undefined || visitor.status !== 'living') {
    return forcedExit(realm, visitorCharacterId, 'visitor_died', gateProvinceId, [], null);
  }
  if (realm.monthsInside >= config.maxStayMonths) {
    return forcedExit(realm, visitorCharacterId, 'timeout', gateProvinceId, [], null);
  }
  if (realm.fails >= config.maxFails) {
    return forcedExit(realm, visitorCharacterId, 'ejected', gateProvinceId, [], null);
  }

  const events: RealmEventDraft[] = [];
  let artifact: RealmGrantedArtifactDraft | null = null;
  let next: M7SupernaturalRealmView = { ...realm, monthsInside: realm.monthsInside + 1 };

  if (next.trapMonths > 0) {
    // A trapped month only decrements the counter; the trap event was emitted when set.
    next = { ...next, trapMonths: next.trapMonths - 1 };
  } else {
    const trapRoll = input.rng.nextInt(M7_RNG_STREAMS.realm, BP_SCALE);
    if (trapRoll < config.trapBP) {
      const trapMonths = 1 + input.rng.nextInt(M7_RNG_STREAMS.realm, config.maxTrapMonths);
      next = { ...next, trapMonths };
      events.push({
        type: 'realm_trapped',
        budgetClass: 'realm_monthly',
        participants: realmEventParticipants(realm.realmId, visitorCharacterId),
        payload: { realmId: realm.realmId, visitorCharacterId, trapMonths },
      });
    } else {
      const trialRoll = input.rng.nextInt(M7_RNG_STREAMS.realm, BP_SCALE);
      if (trialRoll <= config.trialBP) {
        const trialPasses = Math.min(config.trialsToBlessing, next.trialPasses + 1);
        next = { ...next, trialPasses };
        const hiddenBlueprintId = next.hiddenRelicBlueprintId;
        const hiddenBlueprint = hiddenBlueprintId !== null
          && trialPasses >= config.trialsToBlessing
          && input.artifacts.every((candidate) => candidate.blueprintId !== hiddenBlueprintId)
          ? input.artifactBlueprints.find((candidate) => candidate.blueprintId === hiddenBlueprintId)
          : undefined;
        if (hiddenBlueprint !== undefined && hiddenBlueprintId !== null) {
          const artifactId = input.deriveArtifactId(hiddenBlueprintId);
          const holderRef = { kind: 'character' as const, id: visitorCharacterId };
          artifact = {
            artifactId,
            blueprintId: hiddenBlueprintId,
            bandBP: hiddenBlueprint.bandBP,
            capability: hiddenBlueprint.capability,
            holder: holderRef,
            provenanceEntry: {
              monthIndex: input.monthIndex,
              kind: 'recorded',
              fromRef: { kind: 'none', id: null },
              toRef: { kind: 'character', id: visitorCharacterId },
            },
          };
          events.push(trialResolvedEvent(realm.realmId, visitorCharacterId, 'blessing', trialPasses, next.fails));
          events.push({
            type: 'artifact_recorded',
            budgetClass: 'realm_monthly',
            participants: canonicalParticipants([
              { kind: 'artifact', id: artifactId },
              { kind: 'character', id: visitorCharacterId },
            ]),
            payload: {
              artifactId,
              blueprintId: hiddenBlueprintId,
              origin: 'realm_blessing',
              holderRef,
              bandBP: hiddenBlueprint.bandBP,
              capability: hiddenBlueprint.capability,
            },
          });
        } else {
          events.push(trialResolvedEvent(realm.realmId, visitorCharacterId, 'passed', trialPasses, next.fails));
        }
      } else {
        const fails = Math.min(config.maxFails, next.fails + 1);
        next = { ...next, fails };
        events.push(trialResolvedEvent(realm.realmId, visitorCharacterId, 'failed', next.trialPasses, fails));
      }
    }
  }

  if (next.monthsInside >= config.maxStayMonths) {
    return forcedExit(next, visitorCharacterId, 'timeout', gateProvinceId, events, artifact);
  }
  if (next.fails >= config.maxFails) {
    return forcedExit(next, visitorCharacterId, 'ejected', gateProvinceId, events, artifact);
  }
  return { realm: next, characterLocation: null, artifact, events };
}

/**
 * I-07 isolation audit: returns every violated isolation property (empty means
 * isolated). Checks at most one visitor, visitor liveness/position/activity and
 * contract state, no non-visitor at any realm location, no goal/activity/
 * contract realm-location reference, gate ruin existence with
 * `open` iff `wardBroken`, and visitor/counter coupling.
 */
export function auditRealmIsolation(input: RealmIsolationInput): readonly RealmIsolationViolation[] {
  const violations: RealmIsolationViolation[] = [];
  const realmLocations = new Set(input.realms.map((realm) => realm.realmLocationId));
  const visitors = input.realms.filter((realm) => realm.visitorCharacterId !== null);
  if (visitors.length > 1) {
    violations.push({
      code: 'REALM_MULTIPLE_VISITORS',
      realmId: null,
      referenceId: null,
      detail: 'At most one realm may hold a visitor',
    });
  }
  for (const realm of input.realms) {
    const gateRuin = findGateRuin(realm, input.ruins);
    if (gateRuin === null) {
      violations.push({
        code: 'REALM_GATE_RUIN_MISSING',
        realmId: realm.realmId,
        referenceId: realm.gateRuinId,
        detail: 'Realm gate ruin must exist',
      });
    } else if ((realm.status === 'open') !== gateRuin.wardBroken) {
      violations.push({
        code: 'REALM_OPEN_WARD_MISMATCH',
        realmId: realm.realmId,
        referenceId: gateRuin.ruinId,
        detail: 'Realm is open iff its gate ruin ward is broken',
      });
    }
    const visitorId = realm.visitorCharacterId;
    if (visitorId === null) {
      if (realm.enteredMonthIndex !== null
        || realm.monthsInside !== 0
        || realm.trapMonths !== 0
        || realm.trialPasses !== 0
        || realm.fails !== 0) {
        violations.push({
          code: 'REALM_COUNTERS_WITHOUT_VISITOR',
          realmId: realm.realmId,
          referenceId: null,
          detail: 'A realm without a visitor keeps zero counters',
        });
      }
      continue;
    }
    const visitor = input.characters.find((character) => character.characterId === visitorId);
    if (visitor === undefined || visitor.status !== 'living') {
      violations.push({
        code: 'REALM_VISITOR_NOT_LIVING',
        realmId: realm.realmId,
        referenceId: visitorId,
        detail: 'Realm visitor must be a living character',
      });
    } else {
      if (visitor.locationId !== realm.realmLocationId) {
        violations.push({
          code: 'REALM_VISITOR_WRONG_LOCATION',
          realmId: realm.realmId,
          referenceId: visitorId,
          detail: 'A realm visitor must be located at the realm location',
        });
      }
      if (visitor.activeActivityId !== null) {
        violations.push({
          code: 'REALM_VISITOR_ACTIVE_ACTIVITY',
          realmId: realm.realmId,
          referenceId: visitorId,
          detail: 'A realm visitor must not have an active activity',
        });
      }
      if (visitor.hasAcceptedContract) {
        violations.push({
          code: 'REALM_VISITOR_ACCEPTED_CONTRACT',
          realmId: realm.realmId,
          referenceId: visitorId,
          detail: 'A realm visitor must not hold an accepted contract',
        });
      }
    }
    if (realm.enteredMonthIndex === null
      || realm.monthsInside < 0 || realm.monthsInside > input.config.maxStayMonths
      || realm.trapMonths < 0 || realm.trapMonths > input.config.maxTrapMonths
      || realm.trialPasses < 0 || realm.trialPasses > input.config.trialsToBlessing
      || realm.fails < 0 || realm.fails > input.config.maxFails) {
      violations.push({
        code: 'REALM_COUNTER_OUT_OF_RANGE',
        realmId: realm.realmId,
        referenceId: visitorId,
        detail: 'Realm visit counters are outside their contract bounds',
      });
    }
  }
  for (const character of input.characters) {
    if (!realmLocations.has(character.locationId)) continue;
    const owner = input.realms.find((realm) => realm.realmLocationId === character.locationId
      && realm.visitorCharacterId === character.characterId);
    if (owner === undefined) {
      violations.push({
        code: 'REALM_LOCATION_OCCUPIED_BY_NON_VISITOR',
        realmId: null,
        referenceId: character.characterId,
        detail: 'Only a realm visitor may stand at a realm location',
      });
    }
  }
  for (const goal of input.goals) {
    if ((goal.targetId !== null && realmLocations.has(goal.targetId))
      || (goal.targetProvinceId !== null && realmLocations.has(goal.targetProvinceId))) {
      violations.push({
        code: 'REALM_GOAL_REFERENCES_LOCATION',
        realmId: null,
        referenceId: goal.goalId,
        detail: 'No goal may reference a realm location',
      });
    }
  }
  for (const activity of input.activities) {
    if (activity.targetId !== null && realmLocations.has(activity.targetId)) {
      violations.push({
        code: 'REALM_ACTIVITY_REFERENCES_LOCATION',
        realmId: null,
        referenceId: activity.activityId,
        detail: 'No activity may reference a realm location',
      });
    }
  }
  for (const contract of input.contracts) {
    if (contract.targetProvinceId !== null && realmLocations.has(contract.targetProvinceId)) {
      violations.push({
        code: 'REALM_CONTRACT_REFERENCES_LOCATION',
        realmId: null,
        referenceId: contract.contractId,
        detail: 'No contract may reference a realm location',
      });
    }
  }
  return violations;
}
