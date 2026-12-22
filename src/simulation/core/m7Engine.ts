/**
 * M7 public-command engine and monthly orchestration (design §2.5, §5, §6).
 *
 * `executeM7Command` executes the `advance` command, the seven M7 public
 * commands (explore_ruin, confront_creature, offer_pact, break_pact,
 * transfer_artifact, enter_realm, leave_realm) and the frozen M5/M6
 * `create_birth` command exposed by D40; every command clones the state,
 * validates the archive budget context, rejects without mutating the input
 * state on any failure and records its command id in `commandLog`.
 *
 * `advanceM7Month` runs one month through the lifted `monthCore` assembly
 * (frozen M5/M6 monthly order) with the five M7 stages M7-1..M7-5 injected as
 * the extra stage after the frozen M6 civics stage and before finalize.
 *
 * Other legacy M5/M6 command kinds are not part of this engine slice: they are
 * rejected with `INVALID_COMMAND` (see the M7-C9 handoff and D40).
 */
import { derivePoliticsAuthority } from '../politics/authority';
import { selectPoliticsSuccessionHeir } from '../politics/succession';
import {
  resolveArtifactGift,
  type M7ArtifactBlueprintRule,
  type M7ArtifactCharacterView,
  type M7ArtifactEventDraft,
  type M7ArtifactHeir,
  type M7ArtifactRules,
} from '../supernatural/artifacts';
import {
  checkConfrontCreaturePrecondition,
  resolveCreatureConfrontation,
} from '../supernatural/creatures';
import {
  breakPact,
  offerPact,
  type PactAccountProjection,
  type PactAuthority,
  type PactContentProjection,
  type PactLimits,
  type PactStateProjection,
} from '../supernatural/pacts';
import {
  escalationTotalBP,
  type M7PowerRuleConfig,
} from '../supernatural/power';
import {
  isRealmBound,
  planEnterRealm as resolveRealmEnter,
  planLeaveRealm as resolveRealmLeave,
  type RealmAccountProjection,
  type RealmCharacterProjection,
  type RealmRuleConfig,
} from '../supernatural/realms';
import {
  M7_RUIN_FORMULA_BP,
  resolveRuinExploration,
  type M7RuinEventDraft,
  type M7RuinRuleConfig,
} from '../supernatural/ruins';
import { M7_RNG_STREAMS } from '../supernatural/streams';
import {
  M7_MONTHLY_STAGE_ORDER,
  M7MonthlyStageError,
  deadCharacterIdsOfMonth,
  runM7MonthlyStages,
  type M7MonthlyConfig,
  type M7MonthlyContent,
  type M7MonthlyInput,
} from '../supernatural/monthly';
import { hashCanonical } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { applyM6EconomyOperations, planBirth, type M6EconomyOperation } from './m6Engine';
import { createM7WorldStateSchema, hashM7WorldState } from './m7State';
import {
  M7_COMMAND_EVENT_CAPS,
  m7CommandFingerprint,
  m7CommandSchema,
  type M7PublicCommand,
  type M7RejectionCode,
} from './m7Commands';
import { checkM7EventBudget, type M7BudgetClass, type M7BudgetEmission, type M7BudgetSource } from './m7Budget';
import { m5Content } from './m5Content';
import { m7Content, type M7Content } from './m7Content';
import { MAX_COMMAND_LOG, type ActorId, type CommandId } from './types';
import { findContentRegistry, type ContentRegistry } from './registry';
import { RngStreams } from './rng';
import { M6_RESOURCE_IDS } from './m6Types';
import {
  M7_ARTIFACT_MAX_BAND_BP,
  M7_ARTIFACT_MIN_BAND_BP,
  M7_ARTIFACT_PROVENANCE_CAP,
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_BREAKTHROUGH_BASE_BP,
  M7_BREAKTHROUGH_MONTHLY_CAP,
  M7_CONFRONT_BASE_BP,
  M7_CONFRONT_MAX_BP,
  M7_CONFRONT_MIN_BP,
  M7_CREATURE_GUARD_BP,
  M7_CREATURE_GOAL_MONTHS,
  M7_CREATURE_MAUL_BP,
  M7_CREATURE_MAUL_VITALITY,
  M7_CREATURE_MAX_GOALS,
  M7_CREATURE_MEMORY_CAP,
  M7_CREATURE_OBLIGATIONS_CAP,
  M7_ESCALATION_CAP_BP,
  M7_EVENT_FORMAT_VERSION,
  M7_LEDGER_MONTHLY_CAP,
  M7_LEDGER_MONTH_ZERO_CAP,
  M7_LEDGER_RETENTION_TAIL_CAP,
  M7_MAX_ACTIVE_PACTS,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_AWAKENED_PER_CHARACTER,
  M7_MAX_EVENTS,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CREATURE,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_BREACH_LIMIT,
  M7_PACT_GRANT_BP,
  M7_PACT_MONTHLY_CAP,
  M7_REALM_ENTRY_COST_MATERIALS,
  M7_REALM_MAX_FAILS,
  M7_REALM_MAX_STAY_MONTHS,
  M7_REALM_MAX_TRAP_MONTHS,
  M7_REALM_TRAP_BP,
  M7_REALM_TRIAL_BP,
  M7_REALM_TRIALS_TO_BLESSING,
  M7_RUIN_APPROACH_BOLD_BP,
  M7_RUIN_EROSION_MONTHS,
  M7_RUIN_MAX_EXPLORATIONS,
  M7_RUIN_WOUND_VITALITY,
  M7_TIER_BONUS_BP,
  m7EmittedEventSchema,
  type M7ArchiveEvent,
  type M7WorldState,
} from './m7Types';
import {
  M7MonthFailure,
  advanceGenerationMonth,
  settleGenerationEconomyMonth,
  type GenerationArchiveBudgetContext,
  type GenerationEconomyStageContext,
  type GenerationEntityRef,
  type GenerationEventDraft,
  type GenerationExtraStageContext,
  type GenerationFinalizeContext,
  type GenerationIssue,
  type GenerationMonthlyOutcome,
} from './monthCore';
import type { M3ArchivedContractFacts } from '../contracts/archiveFacts';
import type { M7SupernaturalArtifactView, M7SupernaturalCreatureView } from '../supernatural/types';

// ---------------------------------------------------------------------------
// Public engine contracts
// ---------------------------------------------------------------------------

export interface M7ArchiveBudgetContext {
  readonly worldId: string;
  readonly headRevision: number;
  readonly contractFactsById?: Readonly<Record<string, M3ArchivedContractFacts>>;
  readonly budget: {
    readonly monthIndex: number;
    readonly targetMonthStatus: 'current' | 'next';
    readonly unclassifiedLegacyEvents: number;
    readonly migrationSourceMonthEventCount?: number;
    readonly emissions: readonly (Omit<M7BudgetEmission, 'budgetClass' | 'source'> & {
      readonly budgetClass: string;
      readonly source: string;
    })[];
    readonly activeContractIdsAtMonthEntry: readonly string[];
    readonly ledgerEntryCount: number;
    readonly retainedLedgerSuffixCount: number;
  };
}

export type M7CommandResult =
  | {
    readonly status: 'applied';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: M7ArchiveEvent[];
  }
  | {
    readonly status: 'interrupted';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: M7ArchiveEvent[];
    readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';
    readonly eventId: string;
  }
  | {
    readonly status: 'duplicate';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: true;
  }
  | {
    readonly status: 'rejected';
    readonly commandId: string;
    readonly revision: number;
    readonly code: M7RejectionCode;
    readonly message: string;
  };

export interface M7CommandOutcome {
  readonly result: M7CommandResult;
  readonly state: M7WorldState;
}

export type M7MonthlyOutcome = GenerationMonthlyOutcome<M7WorldState, M7ArchiveEvent>;

// ---------------------------------------------------------------------------
// Frozen rule configuration (single source: m7Types constants)
// ---------------------------------------------------------------------------

const MATERIALS_RESOURCE_ID = M6_RESOURCE_IDS[1];

/**
 * Single-source mapping between M6 full resource ids (economy accounts) and
 * the pacts layer's short tithe enum (`food` / `materials`). Both directions
 * read this one table so the account projection (long -> short) and the pact
 * consumption write-back (short -> long) can never drift apart.
 */
const PACT_TITHE_RESOURCE_PAIRS: readonly { readonly pactResourceId: string; readonly m6ResourceId: string }[] = Object.freeze([
  { pactResourceId: 'food', m6ResourceId: M6_RESOURCE_IDS[0] },
  { pactResourceId: 'materials', m6ResourceId: MATERIALS_RESOURCE_ID },
]);
const PACT_TITHE_M6_TO_PACT_RESOURCE_ID: ReadonlyMap<string, string> = new Map(
  PACT_TITHE_RESOURCE_PAIRS.map((pair) => [pair.m6ResourceId, pair.pactResourceId] as const),
);
const PACT_TITHE_PACT_TO_M6_RESOURCE_ID: ReadonlyMap<string, string> = new Map(
  PACT_TITHE_RESOURCE_PAIRS.map((pair) => [pair.pactResourceId, pair.m6ResourceId] as const),
);

/**
 * Long -> short tithe key for the pacts layer. Non-tithed resources (currency)
 * pass through unchanged so `balanceFor` never matches `food`/`materials`.
 */
function pactTitheResourceIdOf(m6ResourceId: string): string {
  return PACT_TITHE_M6_TO_PACT_RESOURCE_ID.get(m6ResourceId) ?? m6ResourceId;
}

const M7_ENGINE_COMMAND_KINDS: ReadonlySet<string> = new Set([
  'advance',
  'explore_ruin',
  'confront_creature',
  'offer_pact',
  'break_pact',
  'transfer_artifact',
  'enter_realm',
  'leave_realm',
  'create_birth',
]);

const RUIN_RULES: M7RuinRuleConfig = Object.freeze({
  ...M7_RUIN_FORMULA_BP,
  creatureGuardBonusBP: M7_CREATURE_GUARD_BP,
  boldShiftBP: M7_RUIN_APPROACH_BOLD_BP,
  maxExplorations: M7_RUIN_MAX_EXPLORATIONS,
  woundVitality: M7_RUIN_WOUND_VITALITY,
  erosionCollapseMonths: M7_RUIN_EROSION_MONTHS,
});

const ARTIFACT_RULES: M7ArtifactRules = Object.freeze({
  provenanceCap: M7_ARTIFACT_PROVENANCE_CAP,
  maxHeldPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  minBandBP: M7_ARTIFACT_MIN_BAND_BP,
  maxBandBP: M7_ARTIFACT_MAX_BAND_BP,
});

const CREATURE_RULES = Object.freeze({
  maxGoals: M7_CREATURE_MAX_GOALS,
  maxMemory: M7_CREATURE_MEMORY_CAP,
  maxObligations: M7_CREATURE_OBLIGATIONS_CAP,
  maulBP: M7_CREATURE_MAUL_BP,
  maulVitality: M7_CREATURE_MAUL_VITALITY,
  goalMonths: M7_CREATURE_GOAL_MONTHS,
  confrontBaseBP: M7_CONFRONT_BASE_BP,
  confrontMinBP: M7_CONFRONT_MIN_BP,
  confrontMaxBP: M7_CONFRONT_MAX_BP,
});

const PACT_LIMITS: PactLimits = Object.freeze({
  maxActivePacts: M7_MAX_ACTIVE_PACTS,
  maxPactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
  maxPactsPerCreaturePatron: M7_MAX_PACTS_PER_CREATURE,
  maxPactsPerRuinPatron: M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  maxPactsPerRealmPatron: M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  breachLimit: M7_PACT_BREACH_LIMIT,
  creatureMemoryCap: M7_CREATURE_MEMORY_CAP,
  maxPactMonthlyEvents: M7_PACT_MONTHLY_CAP,
});

const REALM_RULES: RealmRuleConfig = Object.freeze({
  trapBP: M7_REALM_TRAP_BP,
  trialBP: M7_REALM_TRIAL_BP,
  trialsToBlessing: M7_REALM_TRIALS_TO_BLESSING,
  maxFails: M7_REALM_MAX_FAILS,
  maxStayMonths: M7_REALM_MAX_STAY_MONTHS,
  maxTrapMonths: M7_REALM_MAX_TRAP_MONTHS,
  entryCostMaterials: M7_REALM_ENTRY_COST_MATERIALS,
  materialsResourceId: MATERIALS_RESOURCE_ID,
});

const POWER_RULES: M7PowerRuleConfig = Object.freeze({
  tierBonusBP: M7_TIER_BONUS_BP,
  awakenedDecayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
  pactGrantBP: M7_PACT_GRANT_BP,
  escalationCapBP: M7_ESCALATION_CAP_BP,
  nonAwakenedCapBP: M7_NON_AWAKENED_CAP_BP,
  maxArtifactsPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  maxActivePactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
});

/** Monthly stage event type → budget class (design §6.1). */
const M7_MONTHLY_BUDGET_CLASS: Readonly<Record<string, M7BudgetClass>> = Object.freeze({
  ruin_collapsed: 'ruin_monthly',
  artifact_recorded: 'realm_monthly',
  artifact_moved: 'artifact_monthly',
  artifact_destroyed: 'artifact_monthly',
  creature_goal_changed: 'creature_monthly',
  creature_encounter_resolved: 'creature_monthly',
  creature_died: 'creature_monthly',
  pact_formed: 'pact_monthly',
  pact_tithe_shortfall: 'pact_monthly',
  pact_breached: 'pact_monthly',
  pact_ended: 'pact_monthly',
  realm_trial_resolved: 'realm_monthly',
  realm_trapped: 'realm_monthly',
  realm_exited: 'realm_monthly',
  breakthrough_achieved: 'breakthrough_monthly',
  breakthrough_weakened: 'breakthrough_monthly',
  breakthrough_ended: 'breakthrough_monthly',
});

function m7MonthlyBudgetClassOf(type: string): M7BudgetClass {
  const budgetClass = M7_MONTHLY_BUDGET_CLASS[type];
  if (budgetClass === undefined) {
    throw new RangeError(`No M7 monthly budget class is assigned to ${type}`);
  }
  return budgetClass;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function commandIdOf(input: unknown): string {
  if (input !== null && typeof input === 'object') {
    const candidate = (input as { readonly commandId?: unknown }).commandId;
    if (typeof candidate === 'string') return candidate;
  }
  return 'invalid-command';
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function rejectM7(
  state: M7WorldState,
  commandId: string,
  code: M7RejectionCode,
  message: string,
): M7CommandOutcome {
  return {
    result: { status: 'rejected', commandId, revision: state.revision, code, message },
    state,
  };
}

/**
 * Full-state schema validation is expensive (all 16 invariants over every
 * retained event). States produced by this engine were already parsed here;
 * cache their content hash so re-entry into the same unmodified state skips
 * the duplicate parse. Any external mutation changes the hash and forces a
 * real parse again.
 */
const TRUSTED_STATES = new WeakMap<object, string>();

function trustM7State(state: M7WorldState): M7WorldState {
  TRUSTED_STATES.set(state, hashM7WorldState(state));
  return state;
}

function isTrustedM7State(state: M7WorldState): boolean {
  const cached = TRUSTED_STATES.get(state);
  return cached !== undefined && hashM7WorldState(state) === cached;
}

function canonicalParticipants(refs: readonly { readonly kind: string; readonly id: string }[]): {
  readonly kind: GenerationEntityRef['kind'];
  readonly id: string;
}[] {
  const byKey = new Map<string, { readonly kind: string; readonly id: string }>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, { kind: item.kind, id: item.id });
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function appendM7Event(
  draft: M7WorldState,
  draftEvent: GenerationEventDraft,
  commandExecutionId: string,
): M7ArchiveEvent {
  const sequence = draft.eventSequence + 1;
  const event = m7EmittedEventSchema.parse({
    eventFormatVersion: M7_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex: draft.clock.monthIndex,
    sequence,
    participants: canonicalParticipants(draftEvent.participants),
    causalRefs: [...(draftEvent.causalRefs ?? [])],
    visibility: 'objective',
    budgetClass: draftEvent.budgetClass,
    commandExecutionId: draftEvent.budgetClass === 'initialization' || draftEvent.budgetClass === 'migration'
      ? null
      : commandExecutionId,
    type: draftEvent.type,
    payload: draftEvent.payload,
  });
  draft.eventSequence = sequence;
  draft.events.push(event);
  if (draft.events.length > M7_MAX_EVENTS) {
    draft.events.shift();
    draft.diagnostics.eventsDropped += 1;
  }
  return event;
}

function isCountedEventFormat(event: unknown): boolean {
  const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6 || format === 7;
}

function rebuildM7CurrentMonthCounters(draft: M7WorldState): void {
  const current = draft.events.filter((event) => event.monthIndex === draft.clock.monthIndex);
  draft.currentMonthEventCount = current.length;
  draft.currentMonthCommandExecutionIds = [...new Set(current.flatMap((event) => {
    const candidate = event as { readonly commandExecutionId?: string | null };
    return isCountedEventFormat(event) && candidate.commandExecutionId !== undefined && candidate.commandExecutionId !== null
      ? [candidate.commandExecutionId]
      : [];
  }))].sort(compareStableIds) as CommandId[];
  draft.currentMonthCombatEncounterCount = current
    .filter((event) => event.type === 'combat_encounter_started').length as 0 | 1;
  draft.currentMonthBirthCount = current.filter((event) => event.type === 'character_born').length;
}

function provinceIdOfLocation(registry: ContentRegistry, locationId: string): string | null {
  const map = registry.m3Map();
  if (map.provinceIds.includes(locationId)) return locationId;
  const settlement = map.settlements.find((candidate) => candidate.settlementId === locationId);
  return settlement?.provinceId ?? null;
}

function authorityPermissions(state: M7WorldState, characterId: string, monthIndex: number): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex,
  }).permissions;
}

function canSpendAuthority(state: M7WorldState, monthIndex: number): PactAuthority {
  const permissionsByCharacter = new Map<string, readonly string[]>();
  return {
    canSpend: (characterId: string, settlementId: string): boolean => {
      let permissions = permissionsByCharacter.get(characterId);
      if (permissions === undefined) {
        permissions = authorityPermissions(state, characterId, monthIndex);
        permissionsByCharacter.set(characterId, permissions);
      }
      return permissions.includes(`account.spend:${settlementId}`);
    },
  };
}

function artifactBlueprintRules(content: M7Content): readonly M7ArtifactBlueprintRule[] {
  return content.artifactBlueprints.map((blueprint) => ({
    blueprintId: blueprint.blueprintId,
    bandBP: blueprint.bandBP,
    capability: blueprint.capability,
    source: { kind: blueprint.source.kind },
  }));
}

function settlementAccountProjection(state: M7WorldState): readonly PactAccountProjection[] {
  return state.economy.accounts
    .filter((account) => account.kind === 'settlement')
    .map((account) => ({
      settlementId: account.settlementId,
      // M7 accounts carry M6 full resource ids; pacts tithe short keys ('food'/'materials').
      resourceId: pactTitheResourceIdOf(account.resourceId),
      balance: account.balance,
    }));
}

function pactStateProjectionOf(state: M7WorldState, registry: ContentRegistry): PactStateProjection {
  return {
    monthIndex: state.clock.monthIndex,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      provinceId: provinceIdOfLocation(registry, character.locationId),
      realmBound: isRealmBound(state.supernatural.realms, character.characterId),
      imprisoned: Boolean(state.healthByCharacterId[character.characterId]?.captivity),
    })),
    ruins: state.supernatural.ruins,
    creatures: state.supernatural.creatures,
    pacts: state.supernatural.pacts,
    realms: state.supernatural.realms,
    nextPactSerial: state.supernatural.nextPactSerial,
    settlementIds: state.economy.settlements.map((settlement) => settlement.settlementId),
    accounts: settlementAccountProjection(state),
  };
}

type M7StateArtifacts = M7WorldState['supernatural']['artifacts'];
type M7StateCreatures = M7WorldState['supernatural']['creatures'];

function upsertArtifact(
  artifacts: M7StateArtifacts,
  next: M7SupernaturalArtifactView,
): M7StateArtifacts {
  const cloned = {
    artifactId: next.artifactId,
    blueprintId: next.blueprintId,
    status: next.status,
    holder: { kind: next.holder.kind, id: next.holder.id },
    provenance: next.provenance.map((entry) => ({
      monthIndex: entry.monthIndex,
      eventId: entry.eventId,
      kind: entry.kind,
      fromRef: { kind: entry.fromRef.kind, id: entry.fromRef.id },
      toRef: { kind: entry.toRef.kind, id: entry.toRef.id },
    })),
  } as unknown as M7StateArtifacts[number];
  const updated = artifacts.some((artifact) => artifact.artifactId === next.artifactId)
    ? artifacts.map((artifact) => artifact.artifactId === next.artifactId ? cloned : artifact)
    : [...artifacts, cloned];
  return updated.sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
}

function upsertCreature(
  creatures: M7StateCreatures,
  patch: {
    readonly creatureId: string;
    readonly status: M7SupernaturalCreatureView['status'];
    readonly provinceId: string;
    readonly goals: readonly { readonly goalId: string; readonly kind: string; readonly targetRef: { readonly kind: string; readonly id: string | null } | null; readonly startedMonthIndex: number; readonly expiresMonthIndex: number | null }[];
    readonly memory: readonly { readonly memoryId: string; readonly monthIndex: number; readonly kind: string; readonly characterId: string | null; readonly settlementId: string | null }[];
    readonly obligations: readonly { readonly pactId: string; readonly kind: string; readonly dueMonthIndex: number | null }[];
    readonly cooldownUntilMonthIndex: number | null;
  },
): M7StateCreatures {
  const existing = creatures.find((creature) => creature.creatureId === patch.creatureId);
  if (existing === undefined) throw new M7MonthFailure('INVARIANT_VIOLATION', `Creature ${patch.creatureId} is missing`);
  const cloned = {
    creatureId: patch.creatureId,
    speciesId: existing.speciesId,
    provinceId: patch.provinceId,
    status: patch.status,
    goals: patch.goals.map((goal) => ({
      goalId: goal.goalId,
      kind: goal.kind,
      targetRef: goal.targetRef === null ? null : { ...goal.targetRef },
      startedMonthIndex: goal.startedMonthIndex,
      expiresMonthIndex: goal.expiresMonthIndex,
    })),
    memory: patch.memory.map((entry) => ({ ...entry })),
    obligations: patch.obligations.map((entry) => ({ ...entry })),
    cooldownUntilMonthIndex: patch.cooldownUntilMonthIndex,
  } as unknown as M7StateCreatures[number];
  return creatures
    .map((creature) => creature.creatureId === patch.creatureId ? cloned : creature)
    .sort((left, right) => compareStableIds(left.creatureId, right.creatureId));
}

function applyPactCreatureUpdates(
  draft: M7WorldState,
  updates: readonly {
    readonly creatureId: string;
    readonly memory: M7SupernaturalCreatureView['memory'];
    readonly obligations: M7SupernaturalCreatureView['obligations'];
  }[],
): void {
  for (const update of updates) {
    const existing = draft.supernatural.creatures.find((creature) => creature.creatureId === update.creatureId);
    if (existing === undefined) {
      throw new M7MonthFailure('INVARIANT_VIOLATION', `Pact update names a missing creature ${update.creatureId}`);
    }
    draft.supernatural.creatures = upsertCreature(draft.supernatural.creatures, {
      creatureId: update.creatureId,
      status: existing.status,
      provinceId: existing.provinceId,
      goals: existing.goals,
      memory: update.memory,
      obligations: update.obligations,
      cooldownUntilMonthIndex: existing.cooldownUntilMonthIndex,
    });
  }
}

// ---------------------------------------------------------------------------
// Command event specs
// ---------------------------------------------------------------------------

interface M7CommandEventSpec {
  readonly type: string;
  readonly budgetClass: M7BudgetClass;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly payload: object;
}

function artifactSpecOf(draft: M7ArtifactEventDraft, budgetClass: M7BudgetClass): M7CommandEventSpec {
  if (draft.type === 'artifact_recorded') {
    const holder = draft.payload.holderRef;
    return {
      type: draft.type,
      budgetClass,
      participants: holder.kind === 'none' || holder.id === null
        ? [{ kind: 'artifact', id: draft.payload.artifactId }]
        : [{ kind: 'artifact', id: draft.payload.artifactId }, { kind: holder.kind, id: holder.id }],
      payload: draft.payload,
    };
  }
  if (draft.type === 'artifact_moved') {
    const participants = [{ kind: 'artifact', id: draft.payload.artifactId }];
    const from = draft.payload.fromRef;
    const to = draft.payload.toRef;
    if (from.kind !== 'none' && from.id !== null) participants.push({ kind: from.kind, id: from.id });
    if (to.kind !== 'none' && to.id !== null) participants.push({ kind: to.kind, id: to.id });
    return { type: draft.type, budgetClass, participants, payload: draft.payload };
  }
  return {
    type: draft.type,
    budgetClass,
    participants: [{ kind: 'artifact', id: draft.payload.artifactId }],
    payload: draft.payload,
  };
}

function ruinSpecOf(draft: M7RuinEventDraft | M7ArtifactEventDraft, budgetClass: M7BudgetClass): M7CommandEventSpec {
  switch (draft.type) {
    case 'ruin_explored':
      return {
        type: draft.type,
        budgetClass,
        participants: [
          { kind: 'ruin', id: draft.payload.ruinId },
          { kind: 'character', id: draft.payload.explorerCharacterId },
        ],
        payload: draft.payload,
      };
    case 'ruin_opened':
      return {
        type: draft.type,
        budgetClass,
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
        budgetClass,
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
        budgetClass,
        participants: [
          { kind: 'ruin', id: draft.payload.ruinId },
          { kind: 'province', id: draft.payload.provinceId },
        ],
        payload: draft.payload,
      };
    default:
      return artifactSpecOf(draft, budgetClass);
  }
}

// ---------------------------------------------------------------------------
// Command plans (pure decision + apply closure over a cloned draft)
// ---------------------------------------------------------------------------

interface M7CommandPlan {
  readonly events: readonly M7CommandEventSpec[];
  readonly budgetSource: M7BudgetSource;
  readonly apply: (draft: M7WorldState) => void;
}

type M7PlanResult =
  | { readonly ok: true; readonly plan: M7CommandPlan }
  | { readonly ok: false; readonly code: M7RejectionCode; readonly message: string };

function planFail(code: M7RejectionCode, message: string): M7PlanResult {
  return { ok: false, code, message };
}

function planExploreRuin(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'explore_ruin' }>,
  content: M7Content,
): M7PlanResult {
  const actorId = command.payload.actingCharacterId;
  const ruin = state.supernatural.ruins.find((candidate) => candidate.ruinId === command.payload.ruinId);
  if (ruin === undefined) return planFail('RUIN_NOT_FOUND', `Ruin ${command.payload.ruinId} does not exist`);
  const blueprint = content.ruinBlueprint(ruin.blueprintId);
  const actor = state.characters.find((character) => character.characterId === actorId);
  const actorHealth = state.healthByCharacterId[actorId];
  const streams = RngStreams.fromSnapshot(state.rng);
  const rollBP = streams.nextInt(M7_RNG_STREAMS.ruin, M7_RUIN_FORMULA_BP.rollScaleBP);
  const baseSequence = state.eventSequence;
  let allocation = 0;
  const allocateEventId = (): string => formatSequenceId('evt', baseSequence + (allocation += 1));
  const outcome = resolveRuinExploration({
    monthIndex: state.clock.monthIndex,
    ruin,
    blueprint: {
      blueprintId: blueprint.blueprintId,
      wardBP: blueprint.wardBP,
      realmBlueprintId: blueprint.realmBlueprintId,
    },
    creatures: state.supernatural.creatures.map((creature) => ({
      creatureId: creature.creatureId,
      provinceId: creature.provinceId,
      status: creature.status,
      goals: creature.goals.map((goal) => ({ kind: goal.kind, targetRef: goal.targetRef })),
    })),
    artifacts: state.supernatural.artifacts,
    artifactBlueprints: artifactBlueprintRules(content),
    explorer: {
      characterId: actorId,
      alive: actor?.status === 'living',
      captive: Boolean(actorHealth?.captivity),
      realmBound: isRealmBound(state.supernatural.realms, actorId),
      locationId: actor?.locationId ?? '',
      vitality: actorHealth?.vitality ?? 0,
    },
    approach: command.payload.approach,
    rollBP,
    rules: RUIN_RULES,
    artifactRules: ARTIFACT_RULES,
    allocateEventId,
  });
  if (!outcome.ok) return planFail(outcome.code, `explore_ruin rejected: ${outcome.code}`);
  const events = outcome.events.map((draft) => ruinSpecOf(draft, 'public_command'));
  return {
    ok: true,
    plan: {
      events,
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        for (const nextRuin of outcome.patch.ruins) {
          draft.supernatural.ruins = draft.supernatural.ruins.map((candidate) =>
            candidate.ruinId === nextRuin.ruinId ? { ...nextRuin } : candidate);
        }
        for (const nextArtifact of outcome.patch.artifacts) {
          draft.supernatural.artifacts = upsertArtifact(draft.supernatural.artifacts, nextArtifact);
        }
        for (const realmPatch of outcome.patch.realms) {
          draft.supernatural.realms = draft.supernatural.realms.map((realm) =>
            realm.realmId === realmPatch.realmId ? { ...realm, status: realmPatch.status } : realm);
        }
        for (const vitalityPatch of outcome.patch.characters) {
          const health = draft.healthByCharacterId[vitalityPatch.characterId];
          if (health !== undefined) health.vitality = vitalityPatch.vitality;
        }
        draft.rng = streams.snapshot();
      },
    },
  };
}

function planConfrontCreature(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'confront_creature' }>,
  registry: ContentRegistry,
  content: M7Content,
): M7PlanResult {
  const actorId = command.payload.actingCharacterId;
  const creature = state.supernatural.creatures.find((candidate) => candidate.creatureId === command.payload.creatureId);
  const actor = state.characters.find((character) => character.characterId === actorId);
  const actorHealth = state.healthByCharacterId[actorId];
  const approach: 'drive_off' | 'slay' = command.payload.approach;
  const precondition = checkConfrontCreaturePrecondition({
    creature: creature ?? null,
    actor: actor === undefined || actorHealth === undefined
      ? null
      : {
        characterId: actorId,
        alive: actor.status === 'living',
        captive: Boolean(actorHealth.captivity),
        provinceId: provinceIdOfLocation(registry, actor.locationId) ?? actor.locationId,
        vitality: actorHealth.vitality,
      },
    approach,
    realms: state.supernatural.realms,
  }, {
    creatureNotFound: 'CREATURE_NOT_FOUND',
    creatureDead: 'CREATURE_DEAD',
    notAtCreatureProvince: 'NOT_AT_CREATURE_PROVINCE',
    characterUnavailable: 'CHARACTER_UNAVAILABLE',
    invalidApproach: 'INVALID_APPROACH',
  });
  if (precondition !== null) {
    return planFail(precondition as M7RejectionCode, `confront_creature rejected: ${precondition}`);
  }
  const resolvedCreature = creature as M7SupernaturalCreatureView;
  const resolvedActorHealth = actorHealth!;
  const species = content.creatureSpeciesRecord(resolvedCreature.speciesId);
  const streams = RngStreams.fromSnapshot(state.rng);
  const rollBP = streams.nextInt(M7_RNG_STREAMS.creature, 10_000);
  const actorBandBP = escalationTotalBP(state, actorId, {
    rules: POWER_RULES,
    artifactBlueprints: content.artifactBlueprints.map((blueprint) => ({
      blueprintId: blueprint.blueprintId,
      bandBP: blueprint.bandBP,
    })),
  });
  const resolution = resolveCreatureConfrontation({
    creature: resolvedCreature,
    actorId,
    actorVitality: resolvedActorHealth.vitality,
    approach,
    monthIndex: state.clock.monthIndex,
    actorBandBP,
    mightBP: species.mightBP,
    rollBP,
    deriveStableId,
    config: CREATURE_RULES,
  });
  const event = resolution.event;
  const spec: M7CommandEventSpec = event.type === 'creature_died'
    ? {
      type: event.type,
      budgetClass: 'public_command',
      participants: [
        { kind: 'creature', id: event.payload.creatureId },
        { kind: 'character', id: event.payload.killerCharacterId },
      ],
      payload: event.payload,
    }
    : event.type === 'creature_encounter_resolved'
      ? {
        type: event.type,
        budgetClass: 'public_command',
        participants: [
          { kind: 'creature', id: event.payload.creatureId },
          { kind: 'character', id: event.payload.characterId },
        ],
        payload: event.payload,
      }
      : {
        type: event.type,
        budgetClass: 'public_command',
        participants: [{ kind: 'creature', id: event.payload.creatureId }],
        payload: event.payload,
      };
  return {
    ok: true,
    plan: {
      events: [spec],
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.supernatural.creatures = upsertCreature(draft.supernatural.creatures, resolution.creature);
        const health = draft.healthByCharacterId[actorId];
        if (health !== undefined) health.vitality = resolution.actorVitality;
        draft.rng = streams.snapshot();
      },
    },
  };
}

function planOfferPact(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'offer_pact' }>,
  registry: ContentRegistry,
  content: M7Content,
): M7PlanResult {
  const projection = pactStateProjectionOf(state, registry);
  const outcome = offerPact({
    state: projection,
    content,
    limits: PACT_LIMITS,
    authority: canSpendAuthority(state, projection.monthIndex),
    actingCharacterId: command.payload.actingCharacterId,
    kind: command.payload.kind,
    patronRef: command.payload.patronRef,
    settlementId: command.payload.settlementId,
  });
  if (!outcome.ok) return planFail(outcome.code, `offer_pact rejected: ${outcome.code}`);
  const events = outcome.result.events.map((draft): M7CommandEventSpec => ({
    type: draft.type,
    budgetClass: 'public_command',
    participants: draft.participants,
    payload: draft.payload,
  }));
  return {
    ok: true,
    plan: {
      events,
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.supernatural.pacts = outcome.result.patch.pacts
          .map((pact) => ({ ...pact, patronRef: { ...pact.patronRef } }))
          .sort((left, right) => compareStableIds(left.pactId, right.pactId));
        draft.supernatural.nextPactSerial = outcome.result.patch.nextPactSerial;
        applyPactCreatureUpdates(draft, outcome.result.patch.creatureUpdates);
      },
    },
  };
}

function planBreakPact(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'break_pact' }>,
  registry: ContentRegistry,
): M7PlanResult {
  const projection = pactStateProjectionOf(state, registry);
  const outcome = breakPact({
    state: projection,
    limits: PACT_LIMITS,
    actingCharacterId: command.payload.actingCharacterId,
    pactId: command.payload.pactId,
  });
  if (!outcome.ok) return planFail(outcome.code, `break_pact rejected: ${outcome.code}`);
  const events = outcome.result.events.map((draft): M7CommandEventSpec => ({
    type: draft.type,
    budgetClass: 'public_command',
    participants: draft.participants,
    payload: draft.payload,
  }));
  return {
    ok: true,
    plan: {
      events,
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.supernatural.pacts = outcome.result.patch.pacts
          .map((pact) => ({ ...pact, patronRef: { ...pact.patronRef } }))
          .sort((left, right) => compareStableIds(left.pactId, right.pactId));
        draft.supernatural.nextPactSerial = outcome.result.patch.nextPactSerial;
        applyPactCreatureUpdates(draft, outcome.result.patch.creatureUpdates);
      },
    },
  };
}

function planTransferArtifact(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'transfer_artifact' }>,
): M7PlanResult {
  const recipientId = command.payload.recipientCharacterId;
  const recipientRecord = state.characters.find((character) => character.characterId === recipientId);
  const recipient: M7ArtifactCharacterView = {
    characterId: recipientId,
    alive: recipientRecord?.status === 'living',
    realmBound: isRealmBound(state.supernatural.realms, recipientId),
  };
  const eventId = formatSequenceId('evt', state.eventSequence + 1);
  const outcome = resolveArtifactGift({
    artifacts: state.supernatural.artifacts,
    artifactId: command.payload.artifactId,
    actingCharacterId: command.payload.actingCharacterId,
    recipient,
    monthIndex: state.clock.monthIndex,
    eventId,
    rules: ARTIFACT_RULES,
  });
  if (!outcome.ok) {
    if (outcome.code === 'ARTIFACT_PROVENANCE_CAP') {
      return planFail('INVARIANT_VIOLATION', `transfer_artifact rejected: ${outcome.code}`);
    }
    return planFail(outcome.code, `transfer_artifact rejected: ${outcome.code}`);
  }
  const events = outcome.events.map((draft) => artifactSpecOf(draft, 'public_command'));
  return {
    ok: true,
    plan: {
      events,
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        for (const nextArtifact of outcome.patch.artifacts) {
          draft.supernatural.artifacts = upsertArtifact(draft.supernatural.artifacts, nextArtifact);
        }
      },
    },
  };
}

function planEnterRealm(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'enter_realm' }>,
  registry: ContentRegistry,
): M7PlanResult {
  const monthIndex = state.clock.monthIndex;
  const characters: RealmCharacterProjection[] = state.characters.map((character) => ({
    characterId: character.characterId,
    status: character.status,
    locationId: character.locationId,
    imprisoned: Boolean(state.healthByCharacterId[character.characterId]?.captivity),
    activeActivityId: character.activeActivityId,
    hasAcceptedContract: state.contracts.some((contract) =>
      contract.status === 'accepted' && contract.recipientCharacterId === character.characterId),
    permissions: authorityPermissions(state, character.characterId, monthIndex),
  }));
  const accounts: RealmAccountProjection[] = state.economy.accounts
    .filter((account) => account.kind === 'settlement')
    .map((account) => ({
      settlementId: account.settlementId,
      resourceId: account.resourceId,
      balance: account.balance,
    }));
  const outcome = resolveRealmEnter({
    monthIndex,
    actingCharacterId: command.payload.actingCharacterId,
    realmId: command.payload.realmId,
    realms: state.supernatural.realms,
    ruins: state.supernatural.ruins,
    characters,
    settlements: state.economy.settlements.map((settlement) => ({
      settlementId: settlement.settlementId,
      provinceId: settlement.provinceId,
      population: settlement.population,
    })),
    accounts,
    resolveProvinceId: (locationId) => provinceIdOfLocation(registry, locationId),
    config: REALM_RULES,
  });
  if (!outcome.ok) return planFail(outcome.code, `enter_realm rejected: ${outcome.code}`);
  // I-06: a pact partner must never become realm-bound (the frozen C7 plan has
  // no pacts input, so the engine enforces this precondition).
  if (state.supernatural.pacts.some((pact) => pact.partnerCharacterId === command.payload.actingCharacterId)) {
    return planFail('CHARACTER_UNAVAILABLE', 'enter_realm rejected: a pact partner cannot enter a realm');
  }
  const economy = applyM6EconomyOperations({
    state: state.economy,
    monthIndex,
    historyComplete: true,
    operations: [{
      kind: 'consumption',
      settlementId: outcome.economyOperation.settlementId,
      resourceId: outcome.economyOperation.resourceId,
      amount: outcome.economyOperation.amount,
    }],
    commandExecutionId: command.commandId,
  });
  if (!economy.ok) {
    const code: M7RejectionCode = economy.code === 'LEDGER_MONTH_BUDGET_EXCEEDED' || economy.code === 'BUDGET_HISTORY_INCOMPLETE'
      ? economy.code
      : economy.code === 'INSUFFICIENT_RESOURCES' ? 'INSUFFICIENT_STOCK' : 'INVARIANT_VIOLATION';
    return planFail(code, `enter_realm economy rejected: ${economy.code}`);
  }
  return {
    ok: true,
    plan: {
      events: [{
        type: outcome.event.type,
        budgetClass: 'public_command',
        participants: outcome.event.participants,
        payload: outcome.event.payload,
      }],
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.economy = economy.state;
        draft.supernatural.realms = draft.supernatural.realms.map((realm) =>
          realm.realmId === outcome.realm.realmId ? { ...outcome.realm } : realm);
        const character = draft.characters.find((candidate) => candidate.characterId === outcome.characterLocation.characterId);
        if (character !== undefined) character.locationId = outcome.characterLocation.locationId;
      },
    },
  };
}

function planLeaveRealm(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'leave_realm' }>,
): M7PlanResult {
  const outcome = resolveRealmLeave({
    actingCharacterId: command.payload.actingCharacterId,
    realmId: command.payload.realmId,
    realms: state.supernatural.realms,
    ruins: state.supernatural.ruins,
  });
  if (!outcome.ok) return planFail(outcome.code, `leave_realm rejected: ${outcome.code}`);
  return {
    ok: true,
    plan: {
      events: [{
        type: outcome.event.type,
        budgetClass: 'public_command',
        participants: outcome.event.participants,
        payload: outcome.event.payload,
      }],
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.supernatural.realms = draft.supernatural.realms.map((realm) =>
          realm.realmId === outcome.realm.realmId ? { ...outcome.realm } : realm);
        const character = draft.characters.find((candidate) => candidate.characterId === outcome.characterLocation.characterId);
        if (character !== undefined) character.locationId = outcome.characterLocation.locationId;
      },
    },
  };
}

function planCreateBirth(
  state: M7WorldState,
  command: Extract<M7PublicCommand, { readonly kind: 'create_birth' }>,
  registry: ContentRegistry,
): M7PlanResult {
  const m1 = registry.m1Content();
  let m5Pack;
  try {
    m5Pack = m5Content(registry);
  } catch (error) {
    return planFail('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M5 content');
  }
  // `planBirth` is frozen M6 code: its parameter is M6WorldState whose only
  // incompatible field is the literal schemaVersion (8 vs 9). The runtime
  // value is identical for every field planBirth reads (characters, events,
  // parentage, politics, rng, clock, worldId); keep the frozen signature and
  // narrow the call at this single boundary.
  const birth = planBirth(
    state as unknown as Parameters<typeof planBirth>[0],
    command.commandId,
    command.payload,
    m1,
    m5Pack,
  );
  if (!birth.ok) return planFail(birth.code, birth.message);
  const events: M7CommandEventSpec[] = birth.events.map((draft) => ({
    type: draft.type,
    budgetClass: draft.budgetClass,
    participants: draft.participants,
    payload: draft.payload,
  }));
  return {
    ok: true,
    plan: {
      events,
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.characters = [...draft.characters, birth.child];
        draft.goals = [...draft.goals, ...birth.goals];
        draft.healthByCharacterId = { ...draft.healthByCharacterId, [birth.child.characterId]: birth.health };
        draft.parentage = [...draft.parentage, birth.parentage];
        draft.politics = birth.politics;
        draft.rng = birth.rng;
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Command commit helper
// ---------------------------------------------------------------------------

function budgetEmissionsFromArchive(archive: M7ArchiveBudgetContext): M7BudgetEmission[] {
  return archive.budget.emissions.map((emission) => ({
    budgetClass: emission.budgetClass as M7BudgetClass,
    source: emission.source as M7BudgetSource,
    commandExecutionId: emission.commandExecutionId,
    contractId: emission.contractId,
    settlementId: emission.settlementId,
  }));
}

function finishM7Command(
  state: M7WorldState,
  command: M7PublicCommand,
  fingerprint: string,
  plan: M7CommandPlan,
  archive: M7ArchiveBudgetContext,
  schema: ReturnType<typeof createM7WorldStateSchema>,
): M7CommandOutcome {
  const cap = M7_COMMAND_EVENT_CAPS[command.kind];
  if (plan.events.length > cap) {
    return rejectM7(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED',
      `The ${command.kind} command emits ${plan.events.length} events, above its cap of ${cap}`);
  }
  const emissions: M7BudgetEmission[] = [
    ...budgetEmissionsFromArchive(archive),
    ...plan.events.map((event): M7BudgetEmission => ({
      budgetClass: event.budgetClass,
      source: plan.budgetSource,
      commandExecutionId: command.commandId,
      contractId: null,
      settlementId: null,
    })),
  ];
  const guard = checkM7EventBudget({
    monthIndex: state.clock.monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
    ...(archive.budget.migrationSourceMonthEventCount === undefined
      ? {}
      : { migrationSourceMonthEventCount: archive.budget.migrationSourceMonthEventCount }),
    emissions,
  });
  if (!guard.ok) {
    return rejectM7(state, command.commandId, guard.code, `The ${command.kind} command exceeds the M7 event budget`);
  }
  const draft = structuredClone(state);
  try {
    plan.apply(draft);
  } catch (error) {
    return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Command apply failed');
  }
  const appended: M7ArchiveEvent[] = [];
  try {
    for (const spec of plan.events) {
      appended.push(appendM7Event(draft, {
        type: spec.type,
        budgetClass: spec.budgetClass,
        participants: spec.participants,
        payload: spec.payload,
      }, command.commandId));
    }
  } catch (error) {
    return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Event append failed');
  }
  rebuildM7CurrentMonthCounters(draft);
  draft.revision += 1;
  draft.commandLog.push({
    commandId: command.commandId as CommandId,
    fingerprint,
    revisionAfter: draft.revision,
    monthsAdvanced: 0,
  });
  if (draft.commandLog.length > MAX_COMMAND_LOG) {
    draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
  }
  try {
    schema.parse(draft);
  } catch (error) {
    return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M7 state');
  }
  trustM7State(draft);
  return {
    result: {
      status: 'applied',
      commandId: command.commandId,
      revision: draft.revision,
      duplicate: false,
      events: appended,
    },
    state: draft,
  };
}

// ---------------------------------------------------------------------------
// Monthly orchestration helpers
// ---------------------------------------------------------------------------

function cloneFactsForMonth(
  state: M7WorldState,
  facts: Readonly<Record<string, M3ArchivedContractFacts>> | undefined,
): Readonly<Record<string, M3ArchivedContractFacts>> | undefined {
  if (facts === undefined) return undefined;
  return Object.fromEntries(Object.entries(facts).map(([contractId, fact]) => [contractId, {
    ...fact,
    headRevision: state.revision,
  }]));
}

function nextMonthArchiveFor(state: M7WorldState, facts: Readonly<Record<string, M3ArchivedContractFacts>> | undefined): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const nextFacts = cloneFactsForMonth(state, facts);
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    ...(nextFacts === undefined ? {} : { contractFactsById: nextFacts }),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function m7MonthlyConfigOf(content: M7Content): M7MonthlyConfig {
  return {
    ruin: RUIN_RULES,
    artifact: ARTIFACT_RULES,
    creature: CREATURE_RULES,
    pact: PACT_LIMITS,
    realm: REALM_RULES,
    breakthrough: {
      paths: content.breakthroughPaths.map((path) => ({ pathId: path.pathId, prerequisite: path.prerequisite })),
      breakthroughBaseBP: M7_BREAKTHROUGH_BASE_BP,
      probabilityScaleBP: 10_000,
      maxAwakenedBeings: M7_MAX_AWAKENED_BEINGS,
      maxAwakenedPerCharacter: M7_MAX_AWAKENED_PER_CHARACTER,
      monthlyAchievementCap: M7_BREAKTHROUGH_MONTHLY_CAP,
      decayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
      endMonths: M7_AWAKENED_END_MONTHS,
    },
  };
}

function m7MonthlyContentOf(content: M7Content): M7MonthlyContent {
  return {
    ruinBlueprints: content.ruinBlueprints.map((blueprint) => ({
      blueprintId: blueprint.blueprintId,
      wardBP: blueprint.wardBP,
      realmBlueprintId: blueprint.realmBlueprintId,
    })),
    artifactBlueprints: artifactBlueprintRules(content),
    creatureSpecies: content.creatureSpecies.map((species) => ({
      speciesId: species.speciesId,
      habitatProvinceIds: species.habitatProvinceIds,
      mightBP: species.mightBP,
    })),
    breakthroughPaths: content.breakthroughPaths.map((path) => ({ pathId: path.pathId, prerequisite: path.prerequisite })),
    pactContent: content as PactContentProjection,
  };
}

function selectHeir(
  state: M7WorldState,
  deceasedId: string,
  excludedCharacterIds: ReadonlySet<string>,
): string | null {
  const heir = selectPoliticsSuccessionHeir({
    characters: state.characters.map(({ characterId, status, birthMonthIndex }) => ({
      characterId,
      status,
      birthMonthIndex,
    })),
    parentage: state.parentage,
    completedTeachings: state.completedTeachings,
    relativeToId: deceasedId as ActorId,
    excludedCharacterIds: excludedCharacterIds as ReadonlySet<ActorId>,
  });
  return heir === null ? null : String(heir);
}

function runM7ExtraStages(
  ctx: GenerationExtraStageContext<M7WorldState, M7ArchiveEvent>,
  registry: ContentRegistry,
  content: M7Content,
): void {
  const { draft, monthIndex } = ctx;
  const monthEvents = ctx.events.map((event) => ({
    type: event.type,
    payload: event.payload as unknown,
  }));
  const deadCharacterIds = deadCharacterIdsOfMonth(monthEvents);
  const deadSet = new Set(deadCharacterIds);
  const heirs: M7ArtifactHeir[] = deadCharacterIds.map((deceasedCharacterId) => ({
    deceasedCharacterId,
    heirCharacterId: selectHeir(draft, deceasedCharacterId, deadSet),
  }));
  const visitorId = draft.supernatural.realms.find((realm) => realm.visitorCharacterId !== null)?.visitorCharacterId ?? null;
  const characters = draft.characters.map((character) => {
    const health = draft.healthByCharacterId[character.characterId];
    return {
      characterId: character.characterId,
      status: character.status,
      vitality: health?.vitality ?? 0,
      locationId: character.locationId,
      provinceId: provinceIdOfLocation(registry, character.locationId),
      activeActivityId: character.activeActivityId,
      captive: Boolean(health?.captivity),
      hasAcceptedContract: draft.contracts.some((contract) =>
        contract.status === 'accepted' && contract.recipientCharacterId === character.characterId),
      realmBound: isRealmBound(draft.supernatural.realms, character.characterId),
      // Only the realm visitor's permissions are consulted by M7-4.
      permissions: character.characterId === visitorId
        ? authorityPermissions(draft, character.characterId, monthIndex)
        : [],
    };
  });
  const knowledge = draft.civics.knowledge.map((entry) => ({
    knowledgeId: entry.knowledgeId,
    status: entry.status,
    carrierIds: entry.carrierIds,
  }));
  const eventSequenceBase = draft.eventSequence;
  const input: M7MonthlyInput = {
    monthIndex,
    monthEvents,
    supernatural: draft.supernatural,
    characters,
    heirs,
    accounts: settlementAccountProjection(draft),
    settlementIds: draft.economy.settlements.map((settlement) => settlement.settlementId),
    knowledge,
    content: m7MonthlyContentOf(content),
    config: m7MonthlyConfigOf(content),
    authority: canSpendAuthority(draft, monthIndex),
    rng: ctx.streams,
    eventSequenceBase,
  };
  let result: ReturnType<typeof runM7MonthlyStages>;
  try {
    result = runM7MonthlyStages(input);
  } catch (error) {
    if (error instanceof M7MonthlyStageError) {
      throw new M7MonthFailure(error.code, error.message);
    }
    if (error instanceof M7MonthFailure) throw error;
    throw new M7MonthFailure('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'M7 monthly stage failed');
  }
  draft.supernatural = structuredClone(result.supernatural) as M7WorldState['supernatural'];
  for (const patch of result.characterPatches) {
    const character = draft.characters.find((candidate) => candidate.characterId === patch.characterId);
    if (character !== undefined && patch.locationId !== undefined) character.locationId = patch.locationId;
    const health = draft.healthByCharacterId[patch.characterId];
    if (health !== undefined && patch.vitality !== undefined) health.vitality = patch.vitality;
  }
  if (result.economyOperations.length > 0) {
    const operations: M6EconomyOperation[] = result.economyOperations.map((operation) => ({
      kind: 'consumption',
      settlementId: operation.settlementId,
      resourceId: PACT_TITHE_PACT_TO_M6_RESOURCE_ID.get(operation.resourceId) ?? MATERIALS_RESOURCE_ID,
      amount: operation.amount,
    }));
    const applied = ctx.economy.applyOperations(operations, ctx.monthlyId);
    if (!applied.ok) {
      throw new M7MonthFailure(
        applied.code === 'LEDGER_MONTH_BUDGET_EXCEEDED' || applied.code === 'BUDGET_HISTORY_INCOMPLETE'
          ? applied.code
          : 'INVARIANT_VIOLATION',
        `M7 pact tithe economy rejected: ${applied.code}`,
      );
    }
  }
  for (const [index, draftEvent] of result.events.entries()) {
    const pushed = ctx.push(draftEvent.type, draftEvent.participants, draftEvent.payload);
    const expectedId = formatSequenceId('evt', eventSequenceBase + 1 + index);
    if ((pushed as { readonly id?: string }).id !== expectedId) {
      throw new M7MonthFailure('INVARIANT_VIOLATION',
        `M7 stage event id mismatch at ${index}: expected ${expectedId}, got ${String((pushed as { readonly id?: string }).id)}`);
    }
  }
}

function m7LedgerMonthCap(monthIndex: number): number {
  return monthIndex === 0 ? M7_LEDGER_MONTH_ZERO_CAP : M7_LEDGER_MONTHLY_CAP;
}

function m7LedgerSuffixCap(monthIndex: number): number {
  if (monthIndex === 0) return M7_LEDGER_MONTH_ZERO_CAP;
  if (monthIndex === 1) return M7_LEDGER_MONTH_ZERO_CAP + M7_LEDGER_MONTHLY_CAP;
  return M7_LEDGER_RETENTION_TAIL_CAP;
}

function finalizeM7Month(
  ctx: GenerationFinalizeContext<M7WorldState, M7ArchiveEvent>,
  schema: ReturnType<typeof createM7WorldStateSchema>,
): void {
  const { draft, emissions, archive, monthIndex, monthlyId } = ctx;
  const budgetEmissions: M7BudgetEmission[] = emissions.map((emission) => ({
    budgetClass: emission.budgetClass as M7BudgetClass,
    source: emission.source as M7BudgetSource,
    commandExecutionId: emission.commandExecutionId,
    contractId: emission.contractId,
    settlementId: emission.settlementId,
  }));
  const eventBudget = checkM7EventBudget({
    monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
    ...(archive.budget.migrationSourceMonthEventCount === undefined
      ? {}
      : { migrationSourceMonthEventCount: archive.budget.migrationSourceMonthEventCount }),
    emissions: budgetEmissions,
  });
  if (!eventBudget.ok) {
    throw new M7MonthFailure(eventBudget.code, 'The month exceeds the M7 event budget');
  }
  const monthLedgerCount = draft.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
  const retainedSuffixCount = draft.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length;
  if (monthLedgerCount > m7LedgerMonthCap(monthIndex)
    || retainedSuffixCount > Math.min(M7_LEDGER_RETENTION_TAIL_CAP, m7LedgerSuffixCap(monthIndex))) {
    throw new M7MonthFailure('LEDGER_MONTH_BUDGET_EXCEEDED', 'The month exceeds the M7 ledger budget');
  }
  draft.revision += 1;
  rebuildM7CurrentMonthCounters(draft);
  draft.commandLog.push({
    commandId: monthlyId as unknown as CommandId,
    fingerprint: hashCanonical({ kind: 'advance_m7_month', monthIndex }),
    revisionAfter: draft.revision,
    monthsAdvanced: 1,
  });
  if (draft.commandLog.length > MAX_COMMAND_LOG) {
    draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
  }
  try {
    schema.parse(draft);
  } catch (error) {
    throw new M7MonthFailure('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M7 state after month finalize');
  }
}

function validateM7StateFn(schema: ReturnType<typeof createM7WorldStateSchema>) {
  return (state: M7WorldState): GenerationIssue[] | null => {
    const parsed = schema.safeParse(state);
    if (parsed.success) return null;
    return parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
  };
}

function advanceM7MonthInternal(
  input: {
    readonly state: M7WorldState;
    readonly archive: M7ArchiveBudgetContext;
    readonly interruptionPolicy: 'none' | 'important-events';
  },
  registry: ContentRegistry,
  content: M7Content,
  schema: ReturnType<typeof createM7WorldStateSchema>,
  skipEntryValidation: boolean,
): M7MonthlyOutcome {
  const { state, archive, interruptionPolicy } = input;
  const validateEntry = skipEntryValidation
    ? (): null => null
    : (candidate: M7WorldState): GenerationIssue[] | null =>
      (isTrustedM7State(candidate) ? null : validateM7StateFn(schema)(candidate));
  const outcome = advanceGenerationMonth<M7WorldState, M7ArchiveEvent>({
    state,
    archive: archive as unknown as GenerationArchiveBudgetContext,
    interruptionPolicy,
    commandPrefix: 'm7-month',
    validateEntry,
    validateExit: () => null,
    appendEvent: appendM7Event,
    budgetClassOf: m7MonthlyBudgetClassOf,
    settleEconomy: (ctx: GenerationEconomyStageContext<M7WorldState>) => settleGenerationEconomyMonth(ctx),
    extraStages: (ctx) => runM7ExtraStages(ctx, registry, content),
    finalize: (ctx) => finalizeM7Month(ctx, schema),
    isRealmBound: (characterId) => isRealmBound(state.supernatural.realms, characterId),
  });
  if (outcome.result.status !== 'rejected') trustM7State(outcome.state);
  return outcome as M7MonthlyOutcome;
}

/**
 * Advances the M7 world by one month through `monthCore` (frozen M5/M6 order
 * plus M7-1..M7-5) and returns the applied/interrupted/rejected outcome with
 * its atomic state.
 */
export function advanceM7Month(input: {
  readonly state: M7WorldState;
  readonly archive: M7ArchiveBudgetContext;
  readonly interruptionPolicy: 'none' | 'important-events';
}): M7MonthlyOutcome {
  const { state, archive } = input;
  const monthIndex = state.clock.monthIndex + 1;
  const reject = (code: string, message: string): M7MonthlyOutcome => ({
    result: { status: 'rejected', monthIndex, revision: state.revision, code, message },
    state,
  });
  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) return reject('INVARIANT_VIOLATION', 'Pinned M7 simulation content is unavailable');
  let content: M7Content;
  try {
    content = m7Content(registry);
  } catch (error) {
    return reject('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M7 content');
  }
  const schema = createM7WorldStateSchema(content);
  const archiveIsValid = archive.worldId === state.worldId
    && archive.headRevision === state.revision
    && archive.budget.monthIndex === monthIndex
    && archive.budget.targetMonthStatus === 'next';
  if (!archiveIsValid) {
    return reject('BUDGET_HISTORY_INCOMPLETE', 'Next-month archive budget context is stale or does not cover the target month');
  }
  return advanceM7MonthInternal(input, registry, content, schema, false);
}

// ---------------------------------------------------------------------------
// Public command execution
// ---------------------------------------------------------------------------

/**
 * Executes one M7 public command (`advance` or one of the seven M7 commands)
 * against a revision-bound archive budget snapshot. Every producer runs on a
 * cloned draft; any rejection returns the input state untouched.
 */
export function executeM7Command(
  state: M7WorldState,
  input: unknown,
  archive: M7ArchiveBudgetContext,
): M7CommandOutcome {
  const inputCommandId = commandIdOf(input);
  const parsed = m7CommandSchema.safeParse(input);
  if (!parsed.success) {
    return rejectM7(state, inputCommandId, 'INVALID_COMMAND', formatIssues(parsed.error.issues));
  }
  const command: M7PublicCommand = parsed.data;
  const fingerprint = m7CommandFingerprint(command);

  const existing = state.commandLog.find((entry) => entry.commandId === command.commandId);
  if (existing !== undefined) {
    return existing.fingerprint === fingerprint
      ? {
        result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
        state,
      }
      : rejectM7(state, command.commandId, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
  }
  if (command.expectedRevision !== state.revision) {
    return rejectM7(state, command.commandId, 'STALE_REVISION',
      `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`);
  }
  const controlledCharacterId = state.politics.controlledCharacterId;
  const controlledCharacter = controlledCharacterId === null
    ? undefined
    : state.characters.find((character) => character.characterId === controlledCharacterId);
  if (controlledCharacterId === null || command.actorId !== controlledCharacterId
    || controlledCharacter?.status !== 'living') {
    return rejectM7(state, command.commandId, 'UNAUTHORIZED_ACTOR',
      'The command envelope is not authorized by the controlled character');
  }
  if ('actingCharacterId' in command.payload && command.payload.actingCharacterId !== command.actorId) {
    return rejectM7(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The acting character must be the command actor');
  }
  if (!M7_ENGINE_COMMAND_KINDS.has(command.kind)) {
    return rejectM7(state, command.commandId, 'INVALID_COMMAND',
      `The M7 engine executes advance, the seven M7 commands and create_birth; ${command.kind} is outside the M7 command surface`);
  }

  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) {
    return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M7 simulation content is unavailable');
  }
  let content: M7Content;
  try {
    content = m7Content(registry);
  } catch (error) {
    return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M7 content');
  }
  const schema = createM7WorldStateSchema(content);
  if (!isTrustedM7State(state)) {
    const validState = schema.safeParse(state);
    if (!validState.success) {
      return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(validState.error.issues));
    }
    trustM7State(state);
  }
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== state.clock.monthIndex
    || archive.budget.targetMonthStatus !== 'current') {
    return rejectM7(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE',
      'Archive budget context is stale or does not cover the current month');
  }
  if (archive.budget.retainedLedgerSuffixCount !== state.economy.ledger.length
    || archive.budget.ledgerEntryCount !== state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length) {
    return rejectM7(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE',
      'Archive ledger counts do not match the supplied state');
  }

  if (command.kind === 'advance') {
    let current = state;
    const allEvents: M7ArchiveEvent[] = [];
    let interrupted: { readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED'; readonly eventId: string } | null = null;
    let completedMonths = 0;
    for (let month = 0; month < command.payload.months; month += 1) {
      const monthArchive = nextMonthArchiveFor(current, archive.contractFactsById);
      const outcome = advanceM7MonthInternal({
        state: current,
        archive: monthArchive,
        interruptionPolicy: command.payload.interruptionPolicy,
      }, registry, content, schema, true);
      if (outcome.result.status === 'rejected') {
        return rejectM7(state, command.commandId, outcome.result.code as M7RejectionCode, outcome.result.message);
      }
      allEvents.push(...(outcome.result.events as M7ArchiveEvent[]));
      current = outcome.state;
      completedMonths += 1;
      if (outcome.result.status === 'interrupted') {
        interrupted = { pauseReason: outcome.result.pauseReason, eventId: outcome.result.eventId };
        break;
      }
    }
    if (allEvents.length > M7_COMMAND_EVENT_CAPS.advance) {
      return rejectM7(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED', 'The advance result exceeds its event cap');
    }
    const draft = structuredClone(current);
    draft.commandLog.push({
      commandId: command.commandId as CommandId,
      fingerprint,
      revisionAfter: draft.revision,
      monthsAdvanced: completedMonths,
    });
    if (draft.commandLog.length > MAX_COMMAND_LOG) {
      draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
    }
    try {
      schema.parse(draft);
    } catch (error) {
      return rejectM7(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M7 state');
    }
    trustM7State(draft);
    const result: M7CommandResult = interrupted === null
      ? {
        status: 'applied',
        commandId: command.commandId,
        revision: draft.revision,
        duplicate: false,
        events: allEvents,
      }
      : {
        status: 'interrupted',
        commandId: command.commandId,
        revision: draft.revision,
        duplicate: false,
        events: allEvents,
        pauseReason: interrupted.pauseReason,
        eventId: interrupted.eventId,
      };
    return { result, state: draft };
  }

  const planResult = ((): M7PlanResult => {
    switch (command.kind) {
      case 'explore_ruin':
        return planExploreRuin(state, command, content);
      case 'confront_creature':
        return planConfrontCreature(state, command, registry, content);
      case 'offer_pact':
        return planOfferPact(state, command, registry, content);
      case 'break_pact':
        return planBreakPact(state, command, registry);
      case 'transfer_artifact':
        return planTransferArtifact(state, command);
      case 'enter_realm':
        return planEnterRealm(state, command, registry);
      case 'leave_realm':
        return planLeaveRealm(state, command);
      case 'create_birth':
        return planCreateBirth(state, command, registry);
      default:
        return planFail('INVALID_COMMAND', `Unsupported M7 command kind: ${String((command as { readonly kind?: unknown }).kind)}`);
    }
  })();
  if (!planResult.ok) {
    return rejectM7(state, command.commandId, planResult.code, planResult.message);
  }
  return finishM7Command(state, command, fingerprint, planResult.plan, archive, schema);
}

/** Frozen M7 monthly stage order (re-exported for engine tests/consumers). */
export { M7_MONTHLY_STAGE_ORDER };
