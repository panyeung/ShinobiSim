/**
 * M9 public-command engine and monthly orchestration (M9 design §2.4, §5.5, §8.1).
 *
 * `executeM9Command` executes the frozen ten-command surface (`advance`, the
 * seven M7 commands, `create_birth`, `select_start_character`) with unchanged
 * semantics, rejection codes, events and budget classes. `advanceM9Month` runs
 * one month through the lifted `monthCore` assembly (frozen M5/M6 monthly order
 * + M7-1..M7-5 + the M9 rule stage `runM9RuleStage` injected as `extraStages`)
 * with the `finalizeM9Month` hook (M9 event budget, 25-class budget recompute,
 * ledger caps, M9 schema validation, counters). Rules add no new RNG stream and
 * only write the `rules` slice plus `rule_fired` events (I-32, I-38).
 *
 * Clone debt (design §2.4 R5): most of this module is a same-shape clone of
 * `m8Engine.ts`; `monthCore.ts`, `m7Engine.ts` and `m8Engine.ts` stay frozen and
 * M8-vs-M9 month parity is guarded by `tests/integration/m9ReplayParity.test.ts`.
 */
import { derivePoliticsAuthority } from '../politics/authority';
import { selectPoliticsSuccessionHeir } from '../politics/succession';
import { evaluateHistoricalSelection, historicalStartMonthOf, isPrehistoryInProgress } from '../history/selection';
import {
  countIntactArtifacts,
  resolveArtifactGift,
  type M7ArtifactBlueprintRule,
  type M7ArtifactCharacterView,
  type M7ArtifactEventDraft,
  type M7ArtifactHeir,
  type M7ArtifactRules,
} from '../supernatural/artifacts';
import {
  checkConfrontCreaturePrecondition,
  creatureConfrontSuccessBP,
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
  thresholdsFor,
  type M7RuinEventDraft,
  type M7RuinRuleConfig,
} from '../supernatural/ruins';
import { M7_RNG_STREAMS } from '../supernatural/streams';
import {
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
import { createM9WorldStateSchema, hashM9WorldState } from './m9State';
import { m8CommandFingerprint } from './m8Commands';
import {
  M9_COMMAND_EVENT_CAPS,
  m9CommandSchema,
  type M9PublicCommand,
  type M9RejectionCode,
} from './m9Commands';
import {
  checkM9EventBudget,
  currentMonthBudgetCounts,
  type M9BudgetClass,
  type M9BudgetEmission,
  type M9BudgetFailure,
  type M9BudgetSource,
} from './m9Budget';
import { runM9RuleStage } from '../rules/monthly';
import { readM9RuleRecords } from '../rules/validate';
import { m5Content } from './m5Content';
import { m7Content, type M7Content } from './m7Content';
import { m9Content } from './m9Content';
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
  M7_MAX_ACTIVE_PACTS,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_AWAKENED_PER_CHARACTER,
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
} from './m7Types';
import {
  M9_EVENT_FORMAT_VERSION,
  M9_LEDGER_MONTHLY_CAP,
  M9_LEDGER_MONTH_ZERO_CAP,
  M9_LEDGER_RETENTION_TAIL_CAP,
  M9_MAX_EVENTS,
  M9_MONTH_EVENT_CAP,
  M9_MONTH_ZERO_ENVELOPE,
  m9EmittedEventSchema,
  type M9ArchiveEvent,
  type M9WorldState,
} from './m9Types';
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

export interface M9ArchiveBudgetContext {
  readonly worldId: string;
  readonly headRevision: number;
  readonly contractFactsById?: Readonly<Record<string, M3ArchivedContractFacts>>;
  readonly budget: {
    readonly monthIndex: number;
    readonly targetMonthStatus: 'current' | 'next';
    readonly unclassifiedLegacyEvents: number;
    readonly migrationSourceMonthEventCount?: number;
    readonly emissions: readonly (Omit<M9BudgetEmission, 'budgetClass' | 'source'> & {
      readonly budgetClass: string;
      readonly source: string;
    })[];
    readonly activeContractIdsAtMonthEntry: readonly string[];
    readonly ledgerEntryCount: number;
    readonly retainedLedgerSuffixCount: number;
  };
}

export type M9CommandResult =
  | {
    readonly status: 'applied';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: M9ArchiveEvent[];
  }
  | {
    readonly status: 'interrupted';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: M9ArchiveEvent[];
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
    readonly code: M9RejectionCode;
    readonly message: string;
  };

export interface M9CommandOutcome {
  readonly result: M9CommandResult;
  readonly state: M9WorldState;
}

export type M9MonthlyOutcome = GenerationMonthlyOutcome<M9WorldState, M9ArchiveEvent>;

/** Atomic monthly rejection for M9 hooks; catches as M7MonthFailure inside monthCore. */
export class M9MonthFailure extends M7MonthFailure {
  constructor(code: string, message: string) {
    super(code, message);
    this.name = 'M9MonthFailure';
  }
}

// ---------------------------------------------------------------------------
// Frozen rule configuration (single source: m7Types / m9Types constants)
// ---------------------------------------------------------------------------

const MATERIALS_RESOURCE_ID = M6_RESOURCE_IDS[1];

/**
 * Single-source mapping between M6 full resource ids (economy accounts) and
 * the pacts layer's short tithe enum (`food` / `materials`).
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

function pactTitheResourceIdOf(m6ResourceId: string): string {
  return PACT_TITHE_M6_TO_PACT_RESOURCE_ID.get(m6ResourceId) ?? m6ResourceId;
}

const M9_ENGINE_COMMAND_KINDS: ReadonlySet<string> = new Set([
  'advance',
  'explore_ruin',
  'confront_creature',
  'offer_pact',
  'break_pact',
  'transfer_artifact',
  'enter_realm',
  'leave_realm',
  'create_birth',
  'select_start_character',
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

/** Monthly stage event type → budget class (M8's 24 classes plus `rule_monthly`). */
const M9_MONTHLY_BUDGET_CLASS: Readonly<Record<string, M9BudgetClass>> = Object.freeze({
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
  rule_fired: 'rule_monthly',
});

function m9MonthlyBudgetClassOf(type: string): M9BudgetClass {
  const budgetClass = M9_MONTHLY_BUDGET_CLASS[type];
  if (budgetClass === undefined) {
    throw new RangeError(`No M9 monthly budget class is assigned to ${type}`);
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

function rejectM9(
  state: M9WorldState,
  commandId: string,
  code: M9RejectionCode,
  message: string,
): M9CommandOutcome {
  return {
    result: { status: 'rejected', commandId, revision: state.revision, code, message },
    state,
  };
}

const M9_WORLD_STATE_SCHEMA = createM9WorldStateSchema();

function isTransientPrehistoryIssue(issue: { readonly path: readonly PropertyKey[]; readonly message: string }): boolean {
  return issue.path.length === 2
    && issue.path[0] === 'clock'
    && issue.path[1] === 'monthIndex'
    && issue.message.includes('[I-29]')
    && issue.message.includes('requires clock.monthIndex >=');
}

/**
 * Validates an M9 state against the strict schema-11 contract.
 *
 * The single tolerated exception is the transient prehistory state of a
 * `historical:<N>` world while monthIndex < N (design §5.1: prehistory runs
 * in memory and only the month-N result is persisted). The only ignored issue
 * is the I-29 month bound at `clock.monthIndex`; every other invariant issue
 * still fails. Shared by `m9WorldCreation.ts` (C4) and the engine hooks.
 */
export function validateM9WorldState(state: M9WorldState): GenerationIssue[] | null {
  const parsed = M9_WORLD_STATE_SCHEMA.safeParse(state);
  if (parsed.success) return null;
  const issues = isPrehistoryInProgress(state.origin, state.clock.monthIndex)
    ? parsed.error.issues.filter((issue) => !isTransientPrehistoryIssue(issue))
    : parsed.error.issues;
  if (issues.length === 0) return null;
  return issues.map((issue) => ({ path: issue.path, message: issue.message }));
}

/**
 * Full-state schema validation is expensive; cache the content hash of states
 * this engine produced so re-entry into the same unmodified state skips the
 * duplicate parse. Any external mutation changes the hash and forces a real
 * parse again.
 */
const TRUSTED_STATES = new WeakMap<object, string>();

function trustM9State(state: M9WorldState): M9WorldState {
  TRUSTED_STATES.set(state, hashM9WorldState(state));
  return state;
}

function isTrustedM9State(state: M9WorldState): boolean {
  const cached = TRUSTED_STATES.get(state);
  return cached !== undefined && hashM9WorldState(state) === cached;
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

function appendM9Event(
  draft: M9WorldState,
  draftEvent: GenerationEventDraft,
  commandExecutionId: string,
): M9ArchiveEvent {
  const sequence = draft.eventSequence + 1;
  const event = m9EmittedEventSchema.parse({
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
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
  if (draft.events.length > M9_MAX_EVENTS) {
    draft.events.shift();
    draft.diagnostics.eventsDropped += 1;
  }
  return event;
}

function isCountedEventFormat(event: unknown): boolean {
  const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6 || format === 7
    || format === 8 || format === 9;
}

function rebuildM9CurrentMonthCounters(draft: M9WorldState): void {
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

function authorityPermissions(state: M9WorldState, characterId: string, monthIndex: number): readonly string[] {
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

function canSpendAuthority(state: M9WorldState, monthIndex: number): PactAuthority {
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

function settlementAccountProjection(state: M9WorldState): readonly PactAccountProjection[] {
  return state.economy.accounts
    .filter((account) => account.kind === 'settlement')
    .map((account) => ({
      settlementId: account.settlementId,
      resourceId: pactTitheResourceIdOf(account.resourceId),
      balance: account.balance,
    }));
}

function pactStateProjectionOf(state: M9WorldState, registry: ContentRegistry): PactStateProjection {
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

type M9StateArtifacts = M9WorldState['supernatural']['artifacts'];
type M9StateCreatures = M9WorldState['supernatural']['creatures'];

function upsertArtifact(
  artifacts: M9StateArtifacts,
  next: M7SupernaturalArtifactView,
): M9StateArtifacts {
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
  } as unknown as M9StateArtifacts[number];
  const updated = artifacts.some((artifact) => artifact.artifactId === next.artifactId)
    ? artifacts.map((artifact) => artifact.artifactId === next.artifactId ? cloned : artifact)
    : [...artifacts, cloned];
  return updated.sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
}

function upsertCreature(
  creatures: M9StateCreatures,
  patch: {
    readonly creatureId: string;
    readonly status: M7SupernaturalCreatureView['status'];
    readonly provinceId: string;
    readonly goals: readonly { readonly goalId: string; readonly kind: string; readonly targetRef: { readonly kind: string; readonly id: string | null } | null; readonly startedMonthIndex: number; readonly expiresMonthIndex: number | null }[];
    readonly memory: readonly { readonly memoryId: string; readonly monthIndex: number; readonly kind: string; readonly characterId: string | null; readonly settlementId: string | null }[];
    readonly obligations: readonly { readonly pactId: string; readonly kind: string; readonly dueMonthIndex: number | null }[];
    readonly cooldownUntilMonthIndex: number | null;
  },
): M9StateCreatures {
  const existing = creatures.find((creature) => creature.creatureId === patch.creatureId);
  if (existing === undefined) throw new M9MonthFailure('INVARIANT_VIOLATION', `Creature ${patch.creatureId} is missing`);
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
  } as unknown as M9StateCreatures[number];
  return creatures
    .map((creature) => creature.creatureId === patch.creatureId ? cloned : creature)
    .sort((left, right) => compareStableIds(left.creatureId, right.creatureId));
}

function applyPactCreatureUpdates(
  draft: M9WorldState,
  updates: readonly {
    readonly creatureId: string;
    readonly memory: M7SupernaturalCreatureView['memory'];
    readonly obligations: M7SupernaturalCreatureView['obligations'];
  }[],
): void {
  for (const update of updates) {
    const existing = draft.supernatural.creatures.find((creature) => creature.creatureId === update.creatureId);
    if (existing === undefined) {
      throw new M9MonthFailure('INVARIANT_VIOLATION', `Pact update names a missing creature ${update.creatureId}`);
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

interface M9CommandEventSpec {
  readonly type: string;
  readonly budgetClass: M9BudgetClass;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly payload: object;
}

function artifactSpecOf(draft: M7ArtifactEventDraft, budgetClass: M9BudgetClass): M9CommandEventSpec {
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

function ruinSpecOf(draft: M7RuinEventDraft | M7ArtifactEventDraft, budgetClass: M9BudgetClass): M9CommandEventSpec {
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

interface M9CommandPlan {
  readonly events: readonly M9CommandEventSpec[];
  readonly budgetSource: M9BudgetSource;
  readonly apply: (draft: M9WorldState) => void;
}

type M9PlanResult =
  | { readonly ok: true; readonly plan: M9CommandPlan }
  | { readonly ok: false; readonly code: M9RejectionCode; readonly message: string };

function planFail(code: M9RejectionCode, message: string): M9PlanResult {
  return { ok: false, code, message };
}

function planSelectStartCharacter(
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'select_start_character' }>,
): M9PlanResult {
  const startMonth = historicalStartMonthOf(state.origin);
  const target = state.characters.find((character) => character.characterId === command.characterId);
  const characterStatus = target === undefined
    ? 'missing'
    : target.status === 'living' ? 'living' : 'deceased';
  const decision = evaluateHistoricalSelection({
    origin: state.origin,
    monthIndex: state.clock.monthIndex,
    startMonth,
    hasSelectionEventThisMonth: state.events.some((event) => event.type === 'historical_start_selected'),
    characterStatus,
  });
  if (!decision.allowed) {
    return planFail(decision.code, `select_start_character rejected: ${decision.code}`);
  }
  const previousCharacterId = state.politics.controlledCharacterId === null
    ? null
    : String(state.politics.controlledCharacterId);
  const nextCharacterId = String(command.characterId);
  const prehistoryMonths = startMonth as 0 | 60 | 120 | 180 | 240;
  return {
    ok: true,
    plan: {
      events: [{
        type: 'historical_start_selected',
        budgetClass: 'public_command',
        participants: [
          { kind: 'character', id: nextCharacterId },
          ...(previousCharacterId === null ? [] : [{ kind: 'character', id: previousCharacterId }]),
        ],
        payload: { previousCharacterId, nextCharacterId, prehistoryMonths },
      }],
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.politics.controlledCharacterId = command.characterId as M9WorldState['politics']['controlledCharacterId'];
      },
    },
  };
}

function planExploreRuin(
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'explore_ruin' }>,
  content: M7Content,
): M9PlanResult {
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'confront_creature' }>,
  registry: ContentRegistry,
  content: M7Content,
): M9PlanResult {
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
    return planFail(precondition as M9RejectionCode, `confront_creature rejected: ${precondition}`);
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
  const spec: M9CommandEventSpec = event.type === 'creature_died'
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'offer_pact' }>,
  registry: ContentRegistry,
  content: M7Content,
): M9PlanResult {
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
  const events = outcome.result.events.map((draft): M9CommandEventSpec => ({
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'break_pact' }>,
  registry: ContentRegistry,
): M9PlanResult {
  const projection = pactStateProjectionOf(state, registry);
  const outcome = breakPact({
    state: projection,
    limits: PACT_LIMITS,
    actingCharacterId: command.payload.actingCharacterId,
    pactId: command.payload.pactId,
  });
  if (!outcome.ok) return planFail(outcome.code, `break_pact rejected: ${outcome.code}`);
  const events = outcome.result.events.map((draft): M9CommandEventSpec => ({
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'transfer_artifact' }>,
): M9PlanResult {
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'enter_realm' }>,
  registry: ContentRegistry,
): M9PlanResult {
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
  // I-06: a pact partner must never become realm-bound.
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
    const code: M9RejectionCode = economy.code === 'LEDGER_MONTH_BUDGET_EXCEEDED' || economy.code === 'BUDGET_HISTORY_INCOMPLETE'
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'leave_realm' }>,
): M9PlanResult {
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
  state: M9WorldState,
  command: Extract<M9PublicCommand, { readonly kind: 'create_birth' }>,
  registry: ContentRegistry,
): M9PlanResult {
  const m1 = registry.m1Content();
  let m5Pack;
  try {
    m5Pack = m5Content(registry);
  } catch (error) {
    return planFail('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M5 content');
  }
  // `planBirth` is frozen M6 code; its parameter is M6WorldState whose only
  // incompatible field is the literal schemaVersion (8 vs 11). The runtime
  // value is identical for every field planBirth reads.
  const birth = planBirth(
    state as unknown as Parameters<typeof planBirth>[0],
    command.commandId,
    command.payload,
    m1,
    m5Pack,
  );
  if (!birth.ok) return planFail(birth.code, birth.message);
  const events: M9CommandEventSpec[] = birth.events.map((draft) => ({
    type: draft.type,
    budgetClass: draft.budgetClass as M9BudgetClass,
    participants: draft.participants,
    payload: draft.payload,
  }));
  return {
    ok: true,
    plan: {
      events,
      budgetSource: 'ordinary_command',
      apply: (draft) => {
        draft.characters = [...draft.characters, birth.child as unknown as M9WorldState['characters'][number]];
        draft.goals = [...draft.goals, ...(birth.goals as unknown as M9WorldState['goals'])];
        draft.healthByCharacterId = {
          ...draft.healthByCharacterId,
          [birth.child.characterId]: birth.health as unknown as M9WorldState['healthByCharacterId'][string],
        };
        draft.parentage = [...draft.parentage, birth.parentage as unknown as M9WorldState['parentage'][number]];
        draft.politics = birth.politics as unknown as M9WorldState['politics'];
        draft.rng = birth.rng;
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Command commit helper
// ---------------------------------------------------------------------------

function budgetEmissionsFromArchive(archive: M9ArchiveBudgetContext): M9BudgetEmission[] {
  return archive.budget.emissions.map((emission) => ({
    budgetClass: emission.budgetClass as M9BudgetClass,
    source: emission.source as M9BudgetSource,
    commandExecutionId: emission.commandExecutionId,
    contractId: emission.contractId,
    settlementId: emission.settlementId,
  }));
}

/** Shared `checkM9EventBudget` input construction (finish guard + D61-e budget floor). */
function m9EventBudgetGuardInput(
  state: M9WorldState,
  archive: M9ArchiveBudgetContext,
  emissions: readonly M9BudgetEmission[],
): Parameters<typeof checkM9EventBudget>[0] {
  return {
    monthIndex: state.clock.monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
    ...(archive.budget.migrationSourceMonthEventCount === undefined
      ? {}
      : { migrationSourceMonthEventCount: archive.budget.migrationSourceMonthEventCount }),
    emissions,
  };
}

function finishM9Command(
  state: M9WorldState,
  command: M9PublicCommand,
  fingerprint: string,
  plan: M9CommandPlan,
  archive: M9ArchiveBudgetContext,
): M9CommandOutcome {
  const cap = M9_COMMAND_EVENT_CAPS[command.kind];
  if (plan.events.length > cap) {
    return rejectM9(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED',
      `The ${command.kind} command emits ${plan.events.length} events, above its cap of ${cap}`);
  }
  const emissions: M9BudgetEmission[] = [
    ...budgetEmissionsFromArchive(archive),
    ...plan.events.map((event): M9BudgetEmission => ({
      budgetClass: event.budgetClass,
      source: plan.budgetSource,
      commandExecutionId: command.commandId,
      contractId: null,
      settlementId: null,
    })),
  ];
  const guard = checkM9EventBudget(m9EventBudgetGuardInput(state, archive, emissions));
  if (!guard.ok) {
    return rejectM9(state, command.commandId, guard.code, `The ${command.kind} command exceeds the M9 event budget`);
  }
  const draft = structuredClone(state);
  try {
    plan.apply(draft);
  } catch (error) {
    return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Command apply failed');
  }
  const appended: M9ArchiveEvent[] = [];
  try {
    for (const spec of plan.events) {
      appended.push(appendM9Event(draft, {
        type: spec.type,
        budgetClass: spec.budgetClass,
        participants: spec.participants,
        payload: spec.payload,
      }, command.commandId));
    }
  } catch (error) {
    return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Event append failed');
  }
  rebuildM9CurrentMonthCounters(draft);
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
  const problems = validateM9WorldState(draft);
  if (problems !== null) {
    return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(problems));
  }
  trustM9State(draft);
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
  state: M9WorldState,
  facts: Readonly<Record<string, M3ArchivedContractFacts>> | undefined,
): Readonly<Record<string, M3ArchivedContractFacts>> | undefined {
  if (facts === undefined) return undefined;
  return Object.fromEntries(Object.entries(facts).map(([contractId, fact]) => [contractId, {
    ...fact,
    headRevision: state.revision,
  }]));
}

function nextMonthArchiveFor(state: M9WorldState, facts: Readonly<Record<string, M3ArchivedContractFacts>> | undefined): M9ArchiveBudgetContext {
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

function m9MonthlyConfigOf(content: M7Content): M7MonthlyConfig {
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

function m9MonthlyContentOf(content: M7Content): M7MonthlyContent {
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
  state: M9WorldState,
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

function runM7GenerationExtraStages(
  ctx: GenerationExtraStageContext<M9WorldState, M9ArchiveEvent>,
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
    content: m9MonthlyContentOf(content),
    config: m9MonthlyConfigOf(content),
    authority: canSpendAuthority(draft, monthIndex),
    rng: ctx.streams,
    eventSequenceBase,
  };
  let result: ReturnType<typeof runM7MonthlyStages>;
  try {
    result = runM7MonthlyStages(input);
  } catch (error) {
    if (error instanceof M7MonthlyStageError) {
      throw new M9MonthFailure(error.code, error.message);
    }
    if (error instanceof M7MonthFailure) throw error;
    throw new M9MonthFailure('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'M9 monthly stage failed');
  }
  draft.supernatural = structuredClone(result.supernatural) as M9WorldState['supernatural'];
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
      throw new M9MonthFailure(
        applied.code === 'LEDGER_MONTH_BUDGET_EXCEEDED' || applied.code === 'BUDGET_HISTORY_INCOMPLETE'
          ? applied.code
          : 'INVARIANT_VIOLATION',
        `M9 pact tithe economy rejected: ${applied.code}`,
      );
    }
  }
  for (const [index, draftEvent] of result.events.entries()) {
    const pushed = ctx.push(draftEvent.type, draftEvent.participants, draftEvent.payload);
    const expectedId = formatSequenceId('evt', eventSequenceBase + 1 + index);
    if ((pushed as { readonly id?: string }).id !== expectedId) {
      throw new M9MonthFailure('INVARIANT_VIOLATION',
        `M9 stage event id mismatch at ${index}: expected ${expectedId}, got ${String((pushed as { readonly id?: string }).id)}`);
    }
  }
}

/**
 * Runs the monthly M9 rule stage (design §5.5) after the frozen M7 stages and
 * before `finalizeM9Month`. The stage receives only projections: the `rules`
 * slice, the read-only frozen slices it queries, the retained current-month
 * events and the pinned content registry. A limit rejection throws
 * `M9MonthFailure` so `monthCore` discards the whole month draft atomically.
 */
function runM9RuleStageInMonth(
  ctx: GenerationExtraStageContext<M9WorldState, M9ArchiveEvent>,
  registry: ContentRegistry,
): void {
  const { draft, monthIndex, monthlyId } = ctx;
  let rules;
  try {
    rules = readM9RuleRecords(registry);
  } catch (error) {
    throw new M9MonthFailure(
      'INVARIANT_VIOLATION',
      error instanceof Error ? error.message : 'Invalid M9 rule content',
    );
  }
  const retainedMonthEvents = ctx.events.map((event) => ({
    type: event.type,
    monthIndex: event.monthIndex,
  }));
  const eventSequenceBase = draft.eventSequence;
  let ruleEventIndex = 0;
  let result: ReturnType<typeof runM9RuleStage>;
  try {
    result = runM9RuleStage({
      draft: {
        clock: { monthIndex: draft.clock.monthIndex },
        characters: draft.characters.map((character) => ({
          characterId: character.characterId,
          status: character.status,
          ageMonths: character.ageMonths,
          bloodlineId: character.bloodlineId,
          locationId: character.locationId,
          skills: character.skills,
        })),
        politics: {
          controlledCharacterId: draft.politics.controlledCharacterId === null
            ? null
            : String(draft.politics.controlledCharacterId),
          memberships: draft.politics.memberships.map((membership) => ({
            officeId: membership.officeId,
            characterId: membership.characterId,
            status: membership.status,
          })),
        },
        civics: {
          knowledge: draft.civics.knowledge.map((entry) => ({
            knowledgeId: entry.knowledgeId,
            status: entry.status,
            carrierIds: entry.carrierIds,
          })),
        },
        supernatural: {
          artifacts: draft.supernatural.artifacts.map((artifact) => ({
            artifactId: artifact.artifactId,
            blueprintId: artifact.blueprintId,
            status: artifact.status,
            holder: { kind: artifact.holder.kind, id: artifact.holder.id },
          })),
          awakened: draft.supernatural.awakened.map((entry) => ({
            characterId: entry.characterId,
            status: entry.status,
          })),
        },
        rules: draft.rules,
      },
      monthIndex,
      monthlyId,
      retainedMonthEvents,
      ruleSet: { rules },
      registry,
      push: (_type, event) => {
        const pushed = ctx.push('rule_fired', event.participants, event.payload);
        ruleEventIndex += 1;
        const expectedId = formatSequenceId('evt', eventSequenceBase + ruleEventIndex);
        if ((pushed as { readonly id?: string }).id !== expectedId) {
          throw new M9MonthFailure('INVARIANT_VIOLATION',
            `M9 rule event id mismatch: expected ${expectedId}, got ${String((pushed as { readonly id?: string }).id)}`);
        }
      },
    });
  } catch (error) {
    if (error instanceof M7MonthFailure) throw error;
    throw new M9MonthFailure(
      'INVARIANT_VIOLATION',
      error instanceof Error ? error.message : 'M9 rule stage failed',
    );
  }
  if (result.status === 'rejected') {
    throw new M9MonthFailure(result.code, result.message);
  }
}

function runM9ExtraStages(
  ctx: GenerationExtraStageContext<M9WorldState, M9ArchiveEvent>,
  registry: ContentRegistry,
  content: M7Content,
): void {
  runM7GenerationExtraStages(ctx, registry, content);
  runM9RuleStageInMonth(ctx, registry);
}

function m9LedgerMonthCap(monthIndex: number): number {
  return monthIndex === 0 ? M9_LEDGER_MONTH_ZERO_CAP : M9_LEDGER_MONTHLY_CAP;
}

function m9LedgerSuffixCap(monthIndex: number): number {
  if (monthIndex === 0) return M9_LEDGER_MONTH_ZERO_CAP;
  if (monthIndex === 1) return M9_LEDGER_MONTH_ZERO_CAP + M9_LEDGER_MONTHLY_CAP;
  return M9_LEDGER_RETENTION_TAIL_CAP;
}

function finalizeM9Month(ctx: GenerationFinalizeContext<M9WorldState, M9ArchiveEvent>): void {
  const { draft, emissions, archive, monthIndex, monthlyId } = ctx;
  const budgetEmissions: M9BudgetEmission[] = emissions.map((emission) => ({
    budgetClass: emission.budgetClass as M9BudgetClass,
    source: emission.source as M9BudgetSource,
    commandExecutionId: emission.commandExecutionId,
    contractId: emission.contractId,
    settlementId: emission.settlementId,
  }));
  const eventBudget = checkM9EventBudget({
    monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
    ...(archive.budget.migrationSourceMonthEventCount === undefined
      ? {}
      : { migrationSourceMonthEventCount: archive.budget.migrationSourceMonthEventCount }),
    emissions: budgetEmissions,
  });
  if (!eventBudget.ok) {
    throw new M9MonthFailure(eventBudget.code, 'The month exceeds the M9 event budget');
  }
  const monthLedgerCount = draft.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
  const retainedSuffixCount = draft.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length;
  if (monthLedgerCount > m9LedgerMonthCap(monthIndex)
    || retainedSuffixCount > Math.min(M9_LEDGER_RETENTION_TAIL_CAP, m9LedgerSuffixCap(monthIndex))) {
    throw new M9MonthFailure('LEDGER_MONTH_BUDGET_EXCEEDED', 'The month exceeds the M9 ledger budget');
  }
  // Rebuild the 25-class current-month budget counts and enforce the month
  // hard cap (design §8.3, I-33: 2,151; 852 on month 0).
  const currentMonthEvents = draft.events.filter((event) => event.monthIndex === monthIndex);
  const classified = currentMonthEvents.flatMap((event) => {
    const candidate = event as { readonly budgetClass?: unknown };
    return typeof candidate.budgetClass === 'string'
      ? [{ monthIndex: event.monthIndex, budgetClass: candidate.budgetClass as M9BudgetClass }]
      : [];
  });
  let budgetCounts: Record<M9BudgetClass, number>;
  try {
    budgetCounts = currentMonthBudgetCounts(classified, monthIndex);
  } catch (error) {
    throw new M9MonthFailure(
      'INVARIANT_VIOLATION',
      error instanceof Error ? error.message : 'Unknown M9 budget class in the current month',
    );
  }
  const classifiedTotal = Object.values(budgetCounts).reduce((total, value) => total + value, 0);
  if (classifiedTotal !== classified.length) {
    throw new M9MonthFailure('INVARIANT_VIOLATION', 'M9 current-month budget counts do not reconcile');
  }
  const monthHardCap = monthIndex === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP;
  if (currentMonthEvents.length > monthHardCap) {
    throw new M9MonthFailure(
      'MONTH_EVENT_BUDGET_EXCEEDED',
      `Month ${monthIndex} has ${currentMonthEvents.length} events; the hard cap is ${monthHardCap}`,
    );
  }
  draft.revision += 1;
  rebuildM9CurrentMonthCounters(draft);
  draft.commandLog.push({
    commandId: monthlyId as unknown as CommandId,
    fingerprint: hashCanonical({ kind: 'advance_m9_month', monthIndex }),
    revisionAfter: draft.revision,
    monthsAdvanced: 1,
  });
  if (draft.commandLog.length > MAX_COMMAND_LOG) {
    draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
  }
  const problems = validateM9WorldState(draft);
  if (problems !== null) {
    throw new M9MonthFailure('INVARIANT_VIOLATION', formatIssues(problems));
  }
}

function validateM9EntryFn() {
  return (state: M9WorldState): GenerationIssue[] | null =>
    (isTrustedM9State(state) ? null : validateM9WorldState(state));
}

/** Monthly command-id prefixes owned by the M9 engine (default `m9-month`). */
export type M9MonthlyCommandPrefix = 'm9-month' | 'm9-prehistory';

function advanceM9MonthInternal(
  input: {
    readonly state: M9WorldState;
    readonly archive: M9ArchiveBudgetContext;
    readonly interruptionPolicy: 'none' | 'important-events';
    readonly commandPrefix: M9MonthlyCommandPrefix;
  },
  registry: ContentRegistry,
  content: M7Content,
  skipEntryValidation: boolean,
): M9MonthlyOutcome {
  const { state, archive, interruptionPolicy, commandPrefix } = input;
  const validateEntry = skipEntryValidation
    ? (): null => null
    : validateM9EntryFn();
  const outcome = advanceGenerationMonth<M9WorldState, M9ArchiveEvent>({
    state,
    archive: archive as unknown as GenerationArchiveBudgetContext,
    interruptionPolicy,
    commandPrefix,
    validateEntry,
    validateExit: () => null,
    appendEvent: appendM9Event,
    budgetClassOf: m9MonthlyBudgetClassOf,
    settleEconomy: (ctx: GenerationEconomyStageContext<M9WorldState>) => settleGenerationEconomyMonth(ctx),
    extraStages: (ctx) => runM9ExtraStages(ctx, registry, content),
    finalize: (ctx) => finalizeM9Month(ctx),
    isRealmBound: (characterId) => isRealmBound(state.supernatural.realms, characterId),
  });
  if (outcome.result.status !== 'rejected') trustM9State(outcome.state);
  return outcome as M9MonthlyOutcome;
}

/**
 * Advances the M9 world by one month through `monthCore` (frozen M5/M6 order,
 * M7-1..M7-5 and the M9 rule stage) and returns the applied/interrupted/
 * rejected outcome with its atomic state.
 *
 * `commandPrefix` defaults to `m9-month`; C4 prehistory passes
 * `m9-prehistory` so the derived monthly command id equals
 * `deriveStableId('cmd', 'm9-prehistory|<worldId>|<monthIndex>')`.
 */
export function advanceM9Month(input: {
  readonly state: M9WorldState;
  readonly archive: M9ArchiveBudgetContext;
  readonly interruptionPolicy: 'none' | 'important-events';
  readonly commandPrefix?: M9MonthlyCommandPrefix;
}): M9MonthlyOutcome {
  const { state, archive } = input;
  const commandPrefix = input.commandPrefix ?? 'm9-month';
  const monthIndex = state.clock.monthIndex + 1;
  const reject = (code: string, message: string): M9MonthlyOutcome => ({
    result: { status: 'rejected', monthIndex, revision: state.revision, code, message },
    state,
  });
  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) return reject('INVARIANT_VIOLATION', 'Pinned M9 simulation content is unavailable');
  let content: M7Content;
  try {
    m9Content(registry);
    content = m7Content(registry);
  } catch (error) {
    return reject('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M9 content');
  }
  const archiveIsValid = archive.worldId === state.worldId
    && archive.headRevision === state.revision
    && archive.budget.monthIndex === monthIndex
    && archive.budget.targetMonthStatus === 'next';
  if (!archiveIsValid) {
    return reject('BUDGET_HISTORY_INCOMPLETE', 'Next-month archive budget context is stale or does not cover the target month');
  }
  return advanceM9MonthInternal(
    { state, archive, interruptionPolicy: input.interruptionPolicy, commandPrefix },
    registry,
    content,
    false,
  );
}

// ---------------------------------------------------------------------------
// Public command execution
// ---------------------------------------------------------------------------

/**
 * Executes one M9 public command (`advance`, the seven M7 commands,
 * `create_birth` or `select_start_character`) against a revision-bound archive
 * budget snapshot. Every producer runs on a cloned draft; any rejection
 * returns the input state untouched.
 */
export function executeM9Command(
  state: M9WorldState,
  input: unknown,
  archive: M9ArchiveBudgetContext,
): M9CommandOutcome {
  const inputCommandId = commandIdOf(input);
  const parsed = m9CommandSchema.safeParse(input);
  if (!parsed.success) {
    return rejectM9(state, inputCommandId, 'INVALID_COMMAND', formatIssues(parsed.error.issues));
  }
  const command: M9PublicCommand = parsed.data;
  const fingerprint = m8CommandFingerprint(command);

  const existing = state.commandLog.find((entry) => entry.commandId === command.commandId);
  if (existing !== undefined) {
    return existing.fingerprint === fingerprint
      ? {
        result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
        state,
      }
      : rejectM9(state, command.commandId, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
  }
  if (command.kind !== 'select_start_character') {
    if (command.expectedRevision !== state.revision) {
      return rejectM9(state, command.commandId, 'STALE_REVISION',
        `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`);
    }
    const controlledCharacterId = state.politics.controlledCharacterId;
    const controlledCharacter = controlledCharacterId === null
      ? undefined
      : state.characters.find((character) => character.characterId === controlledCharacterId);
    if (controlledCharacterId === null || command.actorId !== controlledCharacterId
      || controlledCharacter?.status !== 'living') {
      return rejectM9(state, command.commandId, 'UNAUTHORIZED_ACTOR',
        'The command envelope is not authorized by the controlled character');
    }
    if ('actingCharacterId' in command.payload && command.payload.actingCharacterId !== command.actorId) {
      return rejectM9(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The acting character must be the command actor');
    }
  }
  if (!M9_ENGINE_COMMAND_KINDS.has(command.kind)) {
    return rejectM9(state, command.commandId, 'INVALID_COMMAND',
      `The M9 engine executes advance, the seven M7 commands, create_birth and select_start_character; ${command.kind} is outside the M9 command surface`);
  }

  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) {
    return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M9 simulation content is unavailable');
  }
  let content: M7Content;
  try {
    m9Content(registry);
    content = m7Content(registry);
  } catch (error) {
    return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M9 content');
  }
  if (!isTrustedM9State(state)) {
    const problems = validateM9WorldState(state);
    if (problems !== null) {
      return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(problems));
    }
    trustM9State(state);
  }
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== state.clock.monthIndex
    || archive.budget.targetMonthStatus !== 'current') {
    return rejectM9(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE',
      'Archive budget context is stale or does not cover the current month');
  }
  if (archive.budget.retainedLedgerSuffixCount !== state.economy.ledger.length
    || archive.budget.ledgerEntryCount !== state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length) {
    return rejectM9(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE',
      'Archive ledger counts do not match the supplied state');
  }

  if (command.kind === 'advance') {
    let current = state;
    const allEvents: M9ArchiveEvent[] = [];
    let interrupted: { readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED'; readonly eventId: string } | null = null;
    let completedMonths = 0;
    for (let month = 0; month < command.payload.months; month += 1) {
      const monthArchive = nextMonthArchiveFor(current, archive.contractFactsById);
      const outcome = advanceM9MonthInternal({
        state: current,
        archive: monthArchive,
        interruptionPolicy: command.payload.interruptionPolicy,
        commandPrefix: 'm9-month',
      }, registry, content, true);
      if (outcome.result.status === 'rejected') {
        return rejectM9(state, command.commandId, outcome.result.code as M9RejectionCode, outcome.result.message);
      }
      allEvents.push(...(outcome.result.events as M9ArchiveEvent[]));
      current = outcome.state;
      completedMonths += 1;
      if (outcome.result.status === 'interrupted') {
        interrupted = { pauseReason: outcome.result.pauseReason, eventId: outcome.result.eventId };
        break;
      }
    }
    if (allEvents.length > M9_COMMAND_EVENT_CAPS.advance) {
      return rejectM9(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED', 'The advance result exceeds its event cap');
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
    const problems = validateM9WorldState(draft);
    if (problems !== null) {
      return rejectM9(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(problems));
    }
    trustM9State(draft);
    const result: M9CommandResult = interrupted === null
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

  const planResult = ((): M9PlanResult => {
    switch (command.kind) {
      case 'select_start_character':
        return planSelectStartCharacter(state, command);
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
        return planFail('INVALID_COMMAND', `Unsupported M9 command kind: ${String((command as { readonly kind?: unknown }).kind)}`);
    }
  })();
  if (!planResult.ok) {
    return rejectM9(state, command.commandId, planResult.code, planResult.message);
  }
  return finishM9Command(state, command, fingerprint, planResult.plan, archive);
}

// ---------------------------------------------------------------------------
// M11 preflight odds (M11 design §5.5; D61): additive pure export only.
// Reads the same rule configs, content pin and state projections as the
// command plans above so preflight odds cannot drift from execution. It never
// clones history, touches storage or draws from the RNG streams.
// ---------------------------------------------------------------------------

export interface M9PreflightOddsOutcome {
  readonly outcome: 'loot' | 'lore' | 'open' | 'ward_strike' | 'realm_trapped' | 'realm_trial_passed';
  readonly chanceBP: number;
}

export type M9PreflightOdds =
  | { readonly kind: 'none' }
  | { readonly kind: 'chance'; readonly chanceBP: number }
  | { readonly kind: 'outcomes'; readonly outcomes: readonly M9PreflightOddsOutcome[] };

export interface M9PreflightOddsResult {
  readonly caution: 'ARTIFACT_HOLDER_CAP' | null;
  readonly odds: M9PreflightOdds;
}

/**
 * Derives D61 preflight odds/caution for an M9 command from `state` alone.
 * Throws when a command that carries odds cannot be derived (fail-closed; the
 * caller must not substitute `{kind:'none'}`).
 */
export function m9PreflightOdds(state: M9WorldState, input: unknown): M9PreflightOddsResult {
  const parsed = m9CommandSchema.safeParse(input);
  if (!parsed.success) {
    throw new RangeError('M9 preflight odds require a valid M9 command');
  }
  const command = parsed.data;
  switch (command.kind) {
    case 'explore_ruin': {
      const actorId = command.payload.actingCharacterId;
      const ruin = state.supernatural.ruins.find((candidate) => candidate.ruinId === command.payload.ruinId);
      if (ruin === undefined) {
        throw new RangeError(`M9 preflight odds require ruin ${command.payload.ruinId}`);
      }
      const registry = findContentRegistry(state.content.hash);
      if (registry === undefined) {
        throw new RangeError(`M9 preflight odds require pinned content ${state.content.hash}`);
      }
      const content = m7Content(registry);
      const blueprint = content.ruinBlueprint(ruin.blueprintId);
      const thresholds = thresholdsFor(
        ruin,
        { blueprintId: blueprint.blueprintId, wardBP: blueprint.wardBP, realmBlueprintId: blueprint.realmBlueprintId },
        state.supernatural.creatures.map((creature) => ({
          creatureId: creature.creatureId,
          provinceId: creature.provinceId,
          status: creature.status,
          goals: creature.goals.map((goal) => ({ kind: goal.kind, targetRef: goal.targetRef })),
        })),
        command.payload.approach,
        RUIN_RULES,
      );
      const scale = RUIN_RULES.rollScaleBP;
      const lootThresholdBP = thresholds.lootThresholdBP;
      const openThresholdBP = thresholds.openThresholdBP;
      const remainingBlueprintId = ruin.remainingRelicBlueprintId;
      const lootable = remainingBlueprintId !== null
        && !state.supernatural.artifacts.some((artifact) => artifact.blueprintId === remainingBlueprintId);
      const loot = lootable ? lootThresholdBP : 0;
      const lore = (lootable ? 0 : lootThresholdBP) + (ruin.wardBroken ? openThresholdBP - lootThresholdBP : 0);
      const open = ruin.wardBroken ? 0 : openThresholdBP - lootThresholdBP;
      const wardStrike = scale - openThresholdBP;
      const holderFull = countIntactArtifacts(state.supernatural.artifacts, { kind: 'character', id: actorId })
        >= ARTIFACT_RULES.maxHeldPerCharacter;
      return {
        caution: holderFull ? 'ARTIFACT_HOLDER_CAP' : null,
        odds: {
          kind: 'outcomes',
          outcomes: [
            { outcome: 'loot', chanceBP: loot },
            { outcome: 'lore', chanceBP: lore },
            { outcome: 'open', chanceBP: open },
            { outcome: 'ward_strike', chanceBP: wardStrike },
          ],
        },
      };
    }
    case 'confront_creature': {
      const actorId = command.payload.actingCharacterId;
      const creature = state.supernatural.creatures.find((candidate) => candidate.creatureId === command.payload.creatureId);
      if (creature === undefined) {
        throw new RangeError(`M9 preflight odds require creature ${command.payload.creatureId}`);
      }
      const registry = findContentRegistry(state.content.hash);
      if (registry === undefined) {
        throw new RangeError(`M9 preflight odds require pinned content ${state.content.hash}`);
      }
      const content = m7Content(registry);
      const species = content.creatureSpeciesRecord(creature.speciesId);
      const actorBandBP = escalationTotalBP(state, actorId, {
        rules: POWER_RULES,
        artifactBlueprints: content.artifactBlueprints.map((blueprint) => ({
          blueprintId: blueprint.blueprintId,
          bandBP: blueprint.bandBP,
        })),
      });
      return {
        caution: null,
        odds: {
          kind: 'chance',
          chanceBP: creatureConfrontSuccessBP(actorBandBP, species.mightBP, CREATURE_RULES),
        },
      };
    }
    case 'enter_realm': {
      const trapBP = REALM_RULES.trapBP;
      const trialPassBP = REALM_RULES.trialBP + 1;
      if (!Number.isInteger(trapBP) || trapBP < 0 || trapBP > 10_000
        || !Number.isInteger(trialPassBP) || trialPassBP < 0 || trialPassBP > 10_000) {
        throw new RangeError('M9 realm preflight odds are outside the 0..10000 probability scale');
      }
      return {
        caution: null,
        odds: {
          kind: 'outcomes',
          outcomes: [
            { outcome: 'realm_trapped', chanceBP: trapBP },
            { outcome: 'realm_trial_passed', chanceBP: trialPassBP },
          ],
        },
      };
    }
    default:
      return { caution: null, odds: { kind: 'none' } };
  }
}

// ---------------------------------------------------------------------------
// M11 W2-R-FIX D61-e deterministic execution-budget floor (additive pure
// export). Reads only `state.clock` and the archive budget context: no RNG,
// no writes, no state clone. A successful explore_ruin emits at least one
// `public_command` event, and the guard is monotone in event count, so when
// even one synthetic ordinary-command emission is over budget no roll can
// succeed and preflight may reject without depending on the RNG.
// ---------------------------------------------------------------------------

/**
 * Returns the event-budget failure code for adding exactly one
 * `public_command` / `ordinary_command` emission to the current month, or
 * `null` when that minimum fits. Uses the same guard input as
 * `finishM9Command`.
 */
export function m9ExecutionBudgetFloor(
  state: M9WorldState,
  commandId: string,
  archive: M9ArchiveBudgetContext,
): M9BudgetFailure | null {
  const guard = checkM9EventBudget(m9EventBudgetGuardInput(state, archive, [
    ...budgetEmissionsFromArchive(archive),
    {
      budgetClass: 'public_command',
      source: 'ordinary_command',
      commandExecutionId: commandId,
      contractId: null,
      settlementId: null,
    },
  ]));
  return guard.ok ? null : guard.code;
}
