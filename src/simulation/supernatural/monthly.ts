/**
 * M7 supernatural monthly stage orchestration (design §5.2 M7-1..M7-5, §5.3
 * clean-up responsibilities, §4.2 I-03..I-16).
 *
 * This module orders the five monthly stages after the frozen M6 civics stage
 * and before the count/budget finalize of `monthCore.ts`:
 *
 *   M7-1 ruin_erosion        (C4 `resolveRuinErosionMonth`)
 *   M7-2 creature_monthly    (death-month artifact cleanup + C5 `resolveCreatureMonthly`)
 *   M7-3 pact_monthly        (C6 `resolvePactMonth`: cleanup, NPC formation, tithe, expiry)
 *   M7-4 realm_monthly       (C7 `resolveRealmMonthly`)
 *   M7-5 breakthrough_monthly(C8 `resolveBreakthroughMonthly`)
 *
 * Every stage reads the previous stage's working slice and the current month's
 * events, and only returns patches + economy operations + event drafts. The
 * module imports only pure helpers (`../core/ids`) and the pure supernatural
 * rule modules; constants, content lookups, RNG, authority and event-id
 * allocation are injected by `m7Engine.ts`.
 */
import { compareStableIds, deriveStableId, formatSequenceId } from '../core/ids';
import {
  artifactInstanceId,
  resolveArtifactDeathCleanup,
  type M7ArtifactBlueprintRule,
  type M7ArtifactCharacterView,
  type M7ArtifactEventDraft,
  type M7ArtifactHeir,
  type M7ArtifactRules,
} from './artifacts';
import {
  resolveBreakthroughMonthly,
  type M7BreakthroughEventDraft,
  type M7BreakthroughKnowledgeView,
  type M7BreakthroughPathRule,
  type M7BreakthroughRuleConfig,
} from './breakthroughs';
import {
  resolveCreatureMonthly,
  type M7CreatureCharacterView,
  type M7CreatureEventDraft,
  type M7CreatureMonthlyInput,
  type M7CreatureRuleConfig,
  type M7CreatureStatePatch,
} from './creatures';
import {
  listNpcPactCandidates,
  resolvePactMonth,
  type PactAccountProjection,
  type PactCharacterProjection,
  type PactContentProjection,
  type PactEventDraft,
  type PactLimits,
  type PactStateProjection,
} from './pacts';
import {
  resolveRealmMonthly,
  type RealmCharacterProjection,
  type RealmEventDraft,
  type RealmGrantedArtifactDraft,
  type RealmRuleConfig,
} from './realms';
import {
  resolveRuinErosionMonth,
  type M7RuinEventDraft,
  type M7RuinRuleConfig,
  type M7RuinStatePatch,
  type M7RuinBlueprintRule,
} from './ruins';
import type { M7RngStreamName } from './streams';
import type {
  M7ArtifactCapability,
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalCreatureGoalView,
  M7SupernaturalCreatureView,
  M7SupernaturalPactView,
  M7SupernaturalRealmView,
  M7SupernaturalRuinView,
  M7SupernaturalSliceView,
  M7TitheResourceId,
} from './types';

// ---------------------------------------------------------------------------
// Public monthly orchestration contract
// ---------------------------------------------------------------------------

export interface M7MonthlyRef {
  readonly kind: string;
  readonly id: string;
}

export interface M7MonthlyEventDraft {
  readonly type: string;
  readonly participants: readonly M7MonthlyRef[];
  readonly payload: object;
}

export interface M7MonthlyCharacterPatch {
  readonly characterId: string;
  readonly vitality?: number;
  readonly locationId?: string;
}

export interface M7MonthlyEconomyOperation {
  readonly kind: 'consumption';
  readonly settlementId: string;
  readonly resourceId: M7TitheResourceId;
  readonly amount: number;
}

export interface M7MonthlyResult {
  readonly supernatural: M7SupernaturalSliceView;
  readonly characterPatches: readonly M7MonthlyCharacterPatch[];
  readonly economyOperations: readonly M7MonthlyEconomyOperation[];
  readonly events: readonly M7MonthlyEventDraft[];
}

/** Raised when a pure rule rejects a monthly stage; the engine maps it to `M7MonthFailure`. */
export class M7MonthlyStageError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'M7MonthlyStageError';
  }
}

export interface M7MonthlyCharacterView {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly vitality: number;
  readonly locationId: string;
  readonly provinceId: string | null;
  readonly activeActivityId: string | null;
  readonly captive: boolean;
  readonly hasAcceptedContract: boolean;
  readonly realmBound: boolean;
  readonly permissions: readonly string[];
}

export interface M7MonthlyRuinBlueprint extends M7RuinBlueprintRule {
  readonly wardBP: number;
}

export interface M7MonthlyCreatureSpecies {
  readonly speciesId: string;
  readonly habitatProvinceIds: readonly [string, string];
  readonly mightBP: number;
}

export interface M7MonthlyContent {
  readonly ruinBlueprints: readonly M7MonthlyRuinBlueprint[];
  readonly artifactBlueprints: readonly M7ArtifactBlueprintRule[];
  readonly creatureSpecies: readonly M7MonthlyCreatureSpecies[];
  readonly breakthroughPaths: readonly M7BreakthroughPathRule[];
  readonly pactContent: PactContentProjection;
}

export interface M7MonthlyConfig {
  readonly ruin: M7RuinRuleConfig;
  readonly artifact: M7ArtifactRules;
  readonly creature: M7CreatureRuleConfig;
  readonly pact: PactLimits;
  readonly realm: RealmRuleConfig;
  readonly breakthrough: M7BreakthroughRuleConfig;
}

export interface M7MonthlyRng {
  nextInt(stream: M7RngStreamName, maxExclusive: number): number;
}

export interface M7MonthlyAuthority {
  canSpend(characterId: string, settlementId: string): boolean;
}

export interface M7MonthlyInput {
  readonly monthIndex: number;
  /** Events already emitted this world month (M5/M6 stages run before M7). */
  readonly monthEvents: readonly { readonly type: string; readonly payload?: unknown }[];
  readonly supernatural: M7SupernaturalSliceView;
  readonly characters: readonly M7MonthlyCharacterView[];
  readonly heirs: readonly M7ArtifactHeir[];
  readonly accounts: readonly PactAccountProjection[];
  readonly settlementIds: readonly string[];
  readonly knowledge: readonly M7BreakthroughKnowledgeView[];
  readonly content: M7MonthlyContent;
  readonly config: M7MonthlyConfig;
  readonly authority: M7MonthlyAuthority;
  readonly rng: M7MonthlyRng;
  /**
   * The event sequence at the start of the M7 stages. Draft event ids are
   * derived as `evt_(eventSequenceBase + 1 + index)` in final emission order so
   * provenance entries stay pinned to the exact appended events.
   */
  readonly eventSequenceBase: number;
}

// ---------------------------------------------------------------------------
// Event conversion helpers
// ---------------------------------------------------------------------------

function nonNoneRefs(ref: { readonly kind: string; readonly id: string | null } | null): M7MonthlyRef[] {
  if (ref === null || ref.kind === 'none' || ref.id === null) return [];
  return [{ kind: ref.kind, id: ref.id }];
}

function ruinEventToMonthly(draft: M7RuinEventDraft | M7ArtifactEventDraft): M7MonthlyEventDraft {
  switch (draft.type) {
    case 'ruin_explored':
      return {
        type: draft.type,
        participants: [{ kind: 'ruin', id: draft.payload.ruinId }, { kind: 'character', id: draft.payload.explorerCharacterId }],
        payload: draft.payload,
      };
    case 'ruin_opened':
      return {
        type: draft.type,
        participants: [
          { kind: 'ruin', id: draft.payload.ruinId },
          { kind: 'province', id: draft.payload.provinceId },
          { kind: 'character', id: draft.payload.explorerCharacterId },
        ],
        payload: draft.payload,
      };
    case 'realm_gate_opened':
      return {
        type: draft.type,
        participants: [
          { kind: 'realm', id: draft.payload.realmId },
          { kind: 'ruin', id: draft.payload.gateRuinId },
          { kind: 'province', id: draft.payload.provinceId },
        ],
        payload: draft.payload,
      };
    case 'ruin_collapsed':
      return {
        type: draft.type,
        participants: [{ kind: 'ruin', id: draft.payload.ruinId }, { kind: 'province', id: draft.payload.provinceId }],
        payload: draft.payload,
      };
    case 'artifact_recorded':
      return {
        type: draft.type,
        participants: [{ kind: 'artifact', id: draft.payload.artifactId }, ...nonNoneRefs(draft.payload.holderRef)],
        payload: draft.payload,
      };
    case 'artifact_moved':
      return {
        type: draft.type,
        participants: [
          { kind: 'artifact', id: draft.payload.artifactId },
          ...nonNoneRefs(draft.payload.fromRef),
          ...nonNoneRefs(draft.payload.toRef),
        ],
        payload: draft.payload,
      };
    case 'artifact_destroyed':
      return {
        type: draft.type,
        participants: [{ kind: 'artifact', id: draft.payload.artifactId }],
        payload: draft.payload,
      };
  }
}

function creatureEventToMonthly(draft: M7CreatureEventDraft): M7MonthlyEventDraft {
  if (draft.type === 'creature_died') {
    return {
      type: draft.type,
      participants: [{ kind: 'creature', id: draft.payload.creatureId }, { kind: 'character', id: draft.payload.killerCharacterId }],
      payload: draft.payload,
    };
  }
  if (draft.type === 'creature_goal_changed') {
    return { type: draft.type, participants: [{ kind: 'creature', id: draft.payload.creatureId }], payload: draft.payload };
  }
  return {
    type: draft.type,
    participants: [{ kind: 'creature', id: draft.payload.creatureId }, { kind: 'character', id: draft.payload.characterId }],
    payload: draft.payload,
  };
}

function pactEventToMonthly(draft: PactEventDraft): M7MonthlyEventDraft {
  return { type: draft.type, participants: draft.participants, payload: draft.payload };
}

function realmEventToMonthly(draft: RealmEventDraft): M7MonthlyEventDraft {
  return { type: draft.type, participants: draft.participants, payload: draft.payload };
}

function breakthroughEventToMonthly(draft: M7BreakthroughEventDraft): M7MonthlyEventDraft {
  return { type: draft.type, participants: draft.participants, payload: draft.payload };
}

// ---------------------------------------------------------------------------
// Working slice helpers
// ---------------------------------------------------------------------------

function replaceRuin(ruins: readonly M7SupernaturalRuinView[], next: M7SupernaturalRuinView): M7SupernaturalRuinView[] {
  return ruins.map((ruin) => ruin.ruinId === next.ruinId ? { ...next } : ruin);
}

function replaceArtifact(artifacts: readonly M7SupernaturalArtifactView[], next: M7SupernaturalArtifactView): M7SupernaturalArtifactView[] {
  const exists = artifacts.some((artifact) => artifact.artifactId === next.artifactId);
  return exists
    ? artifacts.map((artifact) => artifact.artifactId === next.artifactId ? { ...next } : artifact)
    : [...artifacts, { ...next }];
}

function replaceCreature(creatures: readonly M7SupernaturalCreatureView[], patch: M7CreatureStatePatch): M7SupernaturalCreatureView[] {
  return creatures.map((creature) => creature.creatureId === patch.creatureId
    ? {
      creatureId: patch.creatureId,
      speciesId: creature.speciesId,
      provinceId: patch.provinceId,
      status: patch.status,
      goals: patch.goals,
      memory: patch.memory,
      obligations: patch.obligations,
      cooldownUntilMonthIndex: patch.cooldownUntilMonthIndex,
    }
    : creature);
}

function replaceRealm(realms: readonly M7SupernaturalRealmView[], next: M7SupernaturalRealmView): M7SupernaturalRealmView[] {
  return realms.map((realm) => realm.realmId === next.realmId ? { ...next } : realm);
}

/**
 * Read-only hypothetical copy: the queried creature's goal is treated as
 * `seek_pact` only for `validateOfferEligibility`'s goal prerequisite. The
 * copy is never written back to real state.
 */
function withHypotheticalSeekPactGoal(
  creature: M7SupernaturalCreatureView,
  monthIndex: number,
): M7SupernaturalCreatureView {
  if (creature.goals.some((goal) => goal.kind === 'seek_pact')) return creature;
  const hypotheticalGoal: M7SupernaturalCreatureGoalView = {
    goalId: `hypothetical-seek-pact|${creature.creatureId}|${monthIndex}`,
    kind: 'seek_pact',
    targetRef: null,
    startedMonthIndex: monthIndex,
    expiresMonthIndex: null,
  };
  return { ...creature, goals: [...creature.goals, hypotheticalGoal] };
}

// ---------------------------------------------------------------------------
// Stage runner
// ---------------------------------------------------------------------------

/**
 * Runs M7-1..M7-5 in their frozen order and returns the patched slice,
 * character vitality/location patches, pact tithe consumption operations and
 * the ordered event drafts (budget classes are resolved by the engine from
 * the event type; participants are canonicalized by the engine envelope).
 */
export function runM7MonthlyStages(input: M7MonthlyInput): M7MonthlyResult {
  const { monthIndex, content, config } = input;
  let nextSequence = input.eventSequenceBase;
  const nextEventId = (): string => {
    nextSequence += 1;
    return formatSequenceId('evt', nextSequence);
  };

  const events: M7MonthlyEventDraft[] = [];
  const economyOperations: M7MonthlyEconomyOperation[] = [];
  const patches = new Map<string, { characterId: string; vitality?: number; locationId?: string }>();

  const liveCharacters: M7MonthlyCharacterView[] = input.characters.map((character) => ({ ...character }));
  const characterById = new Map(liveCharacters.map((character) => [character.characterId, character]));
  const patchCharacter = (characterId: string, patch: { vitality?: number; locationId?: string }): void => {
    const character = characterById.get(characterId);
    if (character === undefined) return;
    if (patch.vitality !== undefined) {
      (character as { vitality: number }).vitality = patch.vitality;
    }
    if (patch.locationId !== undefined) {
      (character as { locationId: string }).locationId = patch.locationId;
    }
    const existing = patches.get(characterId);
    const nextVitality = patch.vitality ?? existing?.vitality;
    const nextLocation = patch.locationId ?? existing?.locationId;
    patches.set(characterId, {
      characterId,
      ...(nextVitality === undefined ? {} : { vitality: nextVitality }),
      ...(nextLocation === undefined ? {} : { locationId: nextLocation }),
    });
  };

  let ruins: M7SupernaturalRuinView[] = input.supernatural.ruins.map((ruin) => ({ ...ruin }));
  let artifacts: M7SupernaturalArtifactView[] = input.supernatural.artifacts.map((artifact) => ({ ...artifact }));
  let creatures: M7SupernaturalCreatureView[] = input.supernatural.creatures.map((creature) => ({ ...creature }));
  let pacts: M7SupernaturalPactView[] = input.supernatural.pacts.map((pact) => ({ ...pact }));
  let realms: M7SupernaturalRealmView[] = input.supernatural.realms.map((realm) => ({ ...realm }));
  let awakened: M7SupernaturalAwakenedView[] = input.supernatural.awakened.map((record) => ({ ...record }));
  let nextPactSerial = input.supernatural.nextPactSerial;
  let nextBreakthroughSerial = input.supernatural.nextBreakthroughSerial;

  const deadCharacterIds = deadCharacterIdsOfMonth(input.monthEvents);

  // ---- M7-1: ruin_erosion ---------------------------------------------------
  {
    const exploredRuinIds = input.monthEvents.flatMap((event) => {
      if (event.type !== 'ruin_explored') return [];
      const ruinId = (event.payload as { readonly ruinId?: unknown } | undefined)?.ruinId;
      return typeof ruinId === 'string' ? [ruinId] : [];
    });
    const erosion = resolveRuinErosionMonth({
      monthIndex,
      ruins,
      artifacts,
      exploredRuinIds,
      rules: config.ruin,
      artifactRules: config.artifact,
      allocateEventId: nextEventId,
    });
    if (!erosion.ok) {
      throw new M7MonthlyStageError(erosion.code, `M7-1 ruin erosion rejected with ${erosion.code}`);
    }
    const ruinPatch: M7RuinStatePatch = erosion.patch;
    for (const ruin of ruinPatch.ruins) ruins = replaceRuin(ruins, ruin);
    for (const artifact of ruinPatch.artifacts) artifacts = replaceArtifact(artifacts, artifact);
    for (const draft of erosion.events) events.push(ruinEventToMonthly(draft));
  }

  // ---- M7-2: creature_monthly (death-month artifact cleanup first) ----------
  {
    if (deadCharacterIds.length > 0) {
      const cleanup = resolveArtifactDeathCleanup({
        artifacts,
        deadCharacterIds,
        heirs: input.heirs,
        characters: input.characters.map((character): M7ArtifactCharacterView => ({
          characterId: character.characterId,
          alive: character.status === 'living',
          realmBound: character.realmBound,
        })),
        monthIndex,
        allocateEventId: nextEventId,
        rules: config.artifact,
      });
      if (!cleanup.ok) {
        throw new M7MonthlyStageError(cleanup.code, `M7-2 artifact death cleanup rejected for ${cleanup.artifactId} with ${cleanup.code}`);
      }
      for (const artifact of cleanup.patch.artifacts) artifacts = replaceArtifact(artifacts, artifact);
      for (const draft of cleanup.events) events.push(ruinEventToMonthly(draft));
    }

    const activePactIds = pacts.map((pact) => pact.pactId);
    // M7-2 pact-opportunity probe (D39): reuse the ordinary NPC pact
    // eligibility (`pacts.ts#listNpcPactCandidates`) at the M7-2 point of the
    // month. Only the queried creature's goal is treated as `seek_pact` in a
    // read-only temporary projection; real state, RNG and events stay
    // untouched. M7-3 revalidates against the real latest state before
    // forming at most one NPC pact per month.
    const m72PactCharacters: readonly PactCharacterProjection[] = liveCharacters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      provinceId: character.provinceId,
      realmBound: character.realmBound,
      imprisoned: character.captive,
    }));
    const m72PactAccounts: readonly PactAccountProjection[] = input.accounts.map((account) => ({
      settlementId: account.settlementId,
      resourceId: account.resourceId,
      balance: account.balance,
    }));
    const pactCandidateCache = new Map<string, boolean>();
    const hasPactCandidateAtM72 = (queried: M7SupernaturalCreatureView): boolean => {
      const cached = pactCandidateCache.get(queried.creatureId);
      if (cached !== undefined) return cached;
      const hypotheticalState: PactStateProjection = {
        monthIndex,
        characters: m72PactCharacters,
        ruins,
        creatures: creatures.map((creature) => creature.creatureId === queried.creatureId
          ? withHypotheticalSeekPactGoal(creature, monthIndex)
          : creature),
        pacts,
        realms,
        nextPactSerial,
        settlementIds: input.settlementIds,
        accounts: m72PactAccounts,
      };
      const candidates = listNpcPactCandidates({
        state: hypotheticalState,
        content: content.pactContent,
        limits: config.pact,
        authority: input.authority,
      });
      const eligible = candidates.some((candidate) =>
        candidate.patronRef.kind === 'creature' && candidate.patronRef.id === queried.creatureId);
      pactCandidateCache.set(queried.creatureId, eligible);
      return eligible;
    };
    const creatureInput: M7CreatureMonthlyInput = {
      monthIndex,
      creatures,
      characters: liveCharacters.map((character): M7CreatureCharacterView => ({
        characterId: character.characterId,
        alive: character.status === 'living',
        captive: character.captive,
        provinceId: character.provinceId ?? '',
        vitality: character.vitality,
      })),
      ruins,
      realms,
      habitats: content.creatureSpecies.map((species) => ({
        speciesId: species.speciesId,
        habitatProvinceIds: species.habitatProvinceIds,
      })),
      activePactIds,
      hasPactCandidate: hasPactCandidateAtM72,
      nextInt: (streamName, maxExclusive) => input.rng.nextInt(streamName as M7RngStreamName, maxExclusive),
      deriveStableId,
      config: config.creature,
    };
    const creatureMonthly = resolveCreatureMonthly(creatureInput);
    for (const patch of creatureMonthly.creaturePatches) creatures = replaceCreature(creatures, patch);
    for (const vitalityPatch of creatureMonthly.vitalityPatches) {
      patchCharacter(vitalityPatch.characterId, { vitality: vitalityPatch.vitality });
    }
    for (const draft of creatureMonthly.events) {
      nextEventId();
      events.push(creatureEventToMonthly(draft));
    }
  }

  // ---- M7-3: pact_monthly ---------------------------------------------------
  {
    const pactState: PactStateProjection = {
      monthIndex,
      characters: liveCharacters.map((character): PactCharacterProjection => ({
        characterId: character.characterId,
        status: character.status,
        provinceId: character.provinceId,
        realmBound: character.realmBound,
        imprisoned: character.captive,
      })),
      ruins,
      creatures,
      pacts,
      realms,
      nextPactSerial,
      settlementIds: input.settlementIds,
      accounts: input.accounts.map((account) => ({
        settlementId: account.settlementId,
        resourceId: account.resourceId,
        balance: account.balance,
      })),
    };
    const pactMonth = resolvePactMonth({
      state: pactState,
      content: content.pactContent,
      limits: config.pact,
      authority: input.authority,
      rng: { nextInt: (streamName, maxExclusive) => input.rng.nextInt(streamName as M7RngStreamName, maxExclusive) },
    });
    pacts = [...pactMonth.patch.pacts].map((pact) => ({ ...pact }));
    nextPactSerial = pactMonth.patch.nextPactSerial;
    for (const update of pactMonth.patch.creatureUpdates) {
      const creature = creatures.find((candidate) => candidate.creatureId === update.creatureId);
      if (creature === undefined) {
        throw new M7MonthlyStageError('INVARIANT_VIOLATION', `M7-3 pact creature update names a missing creature ${update.creatureId}`);
      }
      creatures = replaceCreature(creatures, {
        creatureId: update.creatureId,
        status: creature.status,
        provinceId: creature.provinceId,
        goals: creature.goals,
        memory: update.memory,
        obligations: update.obligations,
        cooldownUntilMonthIndex: creature.cooldownUntilMonthIndex,
      });
    }
    for (const operation of pactMonth.economyOperations) {
      economyOperations.push({
        kind: 'consumption',
        settlementId: operation.settlementId,
        resourceId: operation.resourceId,
        amount: operation.amount,
      });
    }
    for (const draft of pactMonth.events) {
      nextEventId();
      events.push(pactEventToMonthly(draft));
    }
  }

  // ---- M7-4: realm_monthly --------------------------------------------------
  {
    const realmCharacters: RealmCharacterProjection[] = liveCharacters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      locationId: character.locationId,
      imprisoned: character.captive,
      activeActivityId: character.activeActivityId,
      hasAcceptedContract: character.hasAcceptedContract,
      permissions: character.permissions,
    }));
    const realmMonthly = resolveRealmMonthly({
      monthIndex,
      realms,
      ruins,
      artifacts,
      characters: realmCharacters,
      artifactBlueprints: content.artifactBlueprints.map((blueprint) => ({
        blueprintId: blueprint.blueprintId,
        bandBP: blueprint.bandBP,
        capability: blueprint.capability,
      })),
      config: config.realm,
      rng: { nextInt: (streamName, bound) => input.rng.nextInt(streamName, bound) },
      deriveArtifactId: artifactInstanceId,
    });
    if (realmMonthly.realm !== null) realms = replaceRealm(realms, realmMonthly.realm);
    if (realmMonthly.characterLocation !== null) {
      patchCharacter(realmMonthly.characterLocation.characterId, { locationId: realmMonthly.characterLocation.locationId });
    }
    for (const draft of realmMonthly.events) {
      const eventId = nextEventId();
      if (draft.type === 'artifact_recorded' && realmMonthly.artifact !== null) {
        const granted: RealmGrantedArtifactDraft = realmMonthly.artifact;
        artifacts = replaceArtifact(artifacts, {
          artifactId: granted.artifactId,
          blueprintId: granted.blueprintId,
          status: 'intact',
          holder: { kind: granted.holder.kind, id: granted.holder.id },
          provenance: [{
            monthIndex: granted.provenanceEntry.monthIndex,
            eventId,
            kind: granted.provenanceEntry.kind,
            fromRef: { kind: granted.provenanceEntry.fromRef.kind, id: granted.provenanceEntry.fromRef.id },
            toRef: { kind: granted.provenanceEntry.toRef.kind, id: granted.provenanceEntry.toRef.id },
          }],
        });
      }
      events.push(realmEventToMonthly(draft));
    }
  }

  // ---- M7-5: breakthrough_monthly -------------------------------------------
  {
    const breakthrough = resolveBreakthroughMonthly({
      monthIndex,
      rules: config.breakthrough,
      awakened,
      nextBreakthroughSerial,
      characters: liveCharacters.map((character) => ({
        characterId: character.characterId,
        status: character.status,
      })),
      artifacts,
      pacts,
      knowledge: input.knowledge,
      artifactBlueprints: content.artifactBlueprints.map((blueprint) => ({
        blueprintId: blueprint.blueprintId,
        capability: blueprint.capability as M7ArtifactCapability,
      })),
      rng: { nextInt: (streamName, maxExclusive) => input.rng.nextInt(streamName, maxExclusive) },
    });
    awakened = breakthrough.patch.awakened.map((record) => ({ ...record }));
    nextBreakthroughSerial = breakthrough.patch.nextBreakthroughSerial;
    for (const draft of breakthrough.events) {
      nextEventId();
      events.push(breakthroughEventToMonthly(draft));
    }
  }

  const supernatural: M7SupernaturalSliceView = {
    nextPactSerial,
    nextBreakthroughSerial,
    ruins: [...ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId)),
    artifacts: [...artifacts].sort((left, right) => compareStableIds(left.artifactId, right.artifactId)),
    creatures: [...creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId)),
    pacts: [...pacts].sort((left, right) => compareStableIds(left.pactId, right.pactId)),
    realms: [...realms].sort((left, right) => compareStableIds(left.realmId, right.realmId)),
    awakened: [...awakened].sort((left, right) => compareStableIds(left.breakthroughId, right.breakthroughId)),
  };
  return {
    supernatural,
    characterPatches: [...patches.values()].sort((left, right) => compareStableIds(left.characterId, right.characterId)),
    economyOperations,
    events,
  };
}

/** Dead characters of the current month from a month's emitted events (M5 mortality or a dead roster). */
export function deadCharacterIdsOfMonth(events: readonly { readonly type: string; readonly payload?: unknown }[]): string[] {
  return [...new Set(events.flatMap((event) => {
    if (event.type !== 'character_died') return [];
    const candidate = (event.payload as { readonly characterId?: unknown } | undefined)?.characterId;
    return typeof candidate === 'string' ? [candidate] : [];
  }))].sort(compareStableIds);
}

/** Frozen M7 monthly stage order (design §5.2). */
export const M7_MONTHLY_STAGE_ORDER = Object.freeze([
  'ruin_erosion',
  'creature_monthly',
  'pact_monthly',
  'realm_monthly',
  'breakthrough_monthly',
] as const);
