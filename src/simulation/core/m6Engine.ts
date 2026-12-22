import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import { hashCanonical } from './hash';
import {
  compareStableIds,
  deriveStableId,
  formatSequenceId,
} from './ids';
import {
  M6_EVENT_FORMAT_VERSION,
  M6_LEDGER_MONTH_ZERO_CAP,
  M6_LEDGER_MONTHLY_CAP,
  M6_LEDGER_RETENTION_TAIL_CAP,
  M6_MAX_CHARACTER_RECORDS,
  M6_MAX_EVENTS,
  M6_MAX_INSTITUTIONS,
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_LEDGER_ENTRIES,
  M6_MAX_LIVING_CHARACTERS,
  M6_MAX_RESEARCH_PROJECTS,
  M6_MAX_SETTLEMENTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_TRUCES,
  M6_MAX_VILLAGES,
  M6_MAX_WARS,
  M6_MIN_SETTLEMENTS,
  M6_MONTH_EVENT_CAP,
  M6_RESOURCE_IDS,
  M6_TOTAL_CURRENCY,
  m6EmittedEventSchema,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from './m6Types';
import {
  checkM6EventBudget,
  type M6BudgetEmission,
  type M6BudgetSource,
} from './m6Budget';
import {
  M6_COMMAND_EVENT_CAPS,
  m6CommandFingerprint,
  m6CommandSchema,
  type M6PublicCommand,
  type M6RejectionCode,
} from './m6Commands';
import { m4Content, type M4Content } from './m4Content';
import { createM6WorldStateSchema } from './m6State';
import { m6Content, type M6Content } from './m6Content';
import { findContentRegistry, type M1Content, type M1GoalTemplate, type M2Rules } from './registry';
import { RngStreams } from './rng';
import { createInitialGoal } from './state';
import { m5InheritedBloodlineId } from './m5Types';
import {
  MAX_BIRTHS_PER_MONTH,
  MAX_COMMAND_LOG,
  actorIdSchema,
  commandIdSchema,
  eventIdSchema,
  type ActorId,
  type Character,
  type CommandId,
  type M3EntityRef,
  type M3WorldState,
  type WorldEvent,
  type WorldState,
} from './types';
import {
  runM6CivicsMonthly,
  type CivicsMonthlyCharacter,
  type CivicsMonthlyContent,
  type CivicsMonthlyInput,
} from '../civics/monthly';
import {
  foundInstitution,
  type CivicsCharacterProjection,
  type CivicsInstitutionBlueprintContent,
  type CivicsInstitutionEventDraft,
  type CivicsInstitutionRuleConfig,
  type CivicsNationProjection,
} from '../civics/institutions';
import {
  startResearch,
  type CivicsKnowledgeCharacterProjection,
  type CivicsKnowledgeRuleConfig,
  type CivicsKnowledgeEventDraft,
  type CivicsKnowledgeContentEntry,
} from '../civics/knowledge';
import type { CivicsAccountProjection } from '../civics/economyEffects';
import {
  declareWar,
  proposePeace,
  type WarRules,
  type WarStateProjection,
  type WarEventDraft,
} from '../civics/war';
import {
  planPlayerVillageFounding,
  type VillageFoundingContext,
  type VillageFoundingRules,
} from '../civics/villages';
import type { ContentRegistry } from './registry';
import type { CivicsBlueprintId, CivicsKnowledgeId } from '../civics/types';
import {
  completeM3BoundGoal,
  progressM1Activities,
  resolveM1Mortality,
  runM1IdleDecisions,
  type MonthlyEventInput,
} from '../characters/monthly';
import {
  aggregateInjury,
  effectiveAttribute,
  escapeResult,
  recoverHealth,
  releaseCaptive,
  type HealthState,
  type Injury,
} from '../health/health';
import { authorizePoliticsCommand, derivePoliticsAuthority, officeScopedPermissions } from '../politics/authority';
import { applyNewbornAffiliation } from '../politics/affiliation';
import { politicsParticipants } from '../politics/events';
import { resolvePoliticsMonth } from '../politics/monthly';
import { selectPoliticsSuccessionHeir } from '../politics/succession';
import {
  resolveClanLeadershipOnDeath,
  resolveClanLeadershipVacancies,
  type ClanLeadershipCharacter,
  type ClanLeadershipDeath,
} from '../politics/clanLeadership';
import type { PoliticsCharacter, PoliticsState } from '../politics/types';
import {
  acceptContract,
  applyContractDeliveryEffect,
  cancelContract,
  createContract,
  prepareContractDelivery,
  selectNpcContractCandidate,
  settleContract,
  startContractTravel,
} from '../contracts';
import { findRoute } from '../travel/pathfinding';
import { resolveCombat } from '../combat/resolver';
import type { CombatCharacter, CombatContent, CombatOperations } from '../combat/types';
import {
  resolveAvoidConflict,
  resolveStartFreeTravel,
  resolveStartTeaching,
  resolveStartTraining,
  type M5ActionOperation,
  type M5ActionWorldState,
} from '../actions/m5Actions';
import { reduceSetSandboxSettings, scaleMortalityBandsForM5 } from '../sandbox/m5Sandbox';
import { m5Content, type M5Content } from './m5Content';
import { contractCreatedEventParticipants } from './m5GenesisOffer';
import type { M3ArchivedContractFacts } from '../contracts/archiveFacts';

type M6Character = M6WorldState['characters'][number];
type M6DraftRef = { readonly kind: string; readonly id: string };

const M6_MAX_BIRTHS_PER_MONTH = MAX_BIRTHS_PER_MONTH;
const PULSE_STREAM = 'world.pulse';
const ESCAPE_STREAM = 'captivity.escape';
/** Pinned M4 NPC fallback strategy from the immutable content pack. */
const BASIC_STRATEGY_ID = 'shinobi-m4:strategy-basic-aggressor';

export interface M6ArchiveBudgetContext {
  readonly worldId: string;
  readonly headRevision: number;
  readonly contractFactsById?: Readonly<Record<string, M3ArchivedContractFacts>>;
  readonly budget: {
    readonly monthIndex: number;
    readonly targetMonthStatus: 'current' | 'next';
    readonly unclassifiedLegacyEvents: number;
    readonly migrationSourceMonthEventCount?: number;
    readonly emissions: readonly M6BudgetEmission[];
    readonly activeContractIdsAtMonthEntry: readonly string[];
    readonly ledgerEntryCount: number;
    readonly retainedLedgerSuffixCount: number;
  };
}

export type M6CommandResult =
  | {
    readonly status: 'applied';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: M6ArchiveEvent[];
  }
  | {
    readonly status: 'interrupted';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: M6ArchiveEvent[];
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
    readonly code: M6RejectionCode;
    readonly message: string;
  };

export interface M6CommandOutcome {
  readonly result: M6CommandResult;
  readonly state: M6WorldState;
}

export type M6MonthlyOutcome =
  | {
    readonly result: {
      readonly status: 'applied';
      readonly monthIndex: number;
      readonly revision: number;
      readonly events: M6ArchiveEvent[];
    };
    readonly state: M6WorldState;
  }
  | {
    readonly result: {
      readonly status: 'interrupted';
      readonly monthIndex: number;
      readonly revision: number;
      readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';
      readonly eventId: string;
      readonly events: M6ArchiveEvent[];
    };
    readonly state: M6WorldState;
  }
  | {
    readonly result: {
      readonly status: 'rejected';
      readonly monthIndex: number;
      readonly revision: number;
      readonly code: M6RejectionCode;
      readonly message: string;
    };
    readonly state: M6WorldState;
  };

interface M6EventDraft {
  readonly type: string;
  readonly budgetClass: M6BudgetClass;
  readonly participants: readonly M6DraftRef[];
  readonly payload: object;
  readonly causalRefs?: readonly string[];
  readonly contractId?: string;
  readonly settlementId?: string;
}

interface DeathRecord {
  readonly characterId: string;
  readonly cancelledGoalIds: readonly string[];
  readonly endedActivityIds: readonly string[];
  readonly wasFocused: boolean;
}

class M6MonthFailure extends Error {
  constructor(readonly code: M6RejectionCode, message: string) {
    super(message);
  }
}

function formatIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function commandIdOf(input: unknown): string {
  if (typeof input === 'object' && input !== null && 'commandId' in input) {
    const value = (input as { commandId: unknown }).commandId;
    if (typeof value === 'string') return value;
  }
  return 'invalid';
}

function characterRef(id: string): M3EntityRef {
  return { kind: 'character', id };
}

function rejectM6(
  state: M6WorldState,
  commandId: string,
  code: M6RejectionCode,
  message: string,
): M6CommandOutcome {
  return { result: { status: 'rejected', commandId: commandId as CommandId, revision: state.revision, code, message }, state };
}

function actingCharacterIdOf(command: M6PublicCommand): string {
  if ('actingCharacterId' in command.payload) {
    return (command.payload as { readonly actingCharacterId: string }).actingCharacterId;
  }
  return command.actorId;
}

function officeProvinceOverlay(
  state: M6WorldState,
  content: M4Content,
): Record<string, string> {
  const overlay: Record<string, string> = {};
  for (const office of state.politics.offices) {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId !== null) overlay[office.officeId] = provinceId;
  }
  return overlay;
}

/**
 * Strict-schema validation of an engine-produced state can be skipped at the
 * start of the next month only inside ONE top-level advance call (M6 design
 * §11): the loop in `executeM6Command` creates a fresh local overlay map for
 * that call and seeds it with the state it already validated at entry. No
 * cache survives across top-level calls, so every top-level `advanceM6Month`
 * and command entry validates its input state with the full strict schema,
 * even when the object was returned by the previous engine call.
 */
type ScopedValidatedStateOverlays = WeakMap<M6WorldState, string>;

function officeProvinceOverlayKey(overlay: Readonly<Record<string, string>>): string {
  return Object.entries(overlay)
    .sort(([left], [right]) => compareStableIds(left, right))
    .map(([officeId, provinceId]) => `${officeId}\u0000${provinceId}`)
    .join('\u0001');
}

function canonicalDraftParticipants(refs: readonly M6DraftRef[]): M6DraftRef[] {
  const byKey = new Map<string, M6DraftRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function appendM6Event(
  state: M6WorldState,
  input: M6EventDraft,
  commandExecutionId: string,
): M6ArchiveEvent {
  const sequence = state.eventSequence + 1;
  const { contractId: _contractId, settlementId: _settlementId, ...eventShape } = input;
  void _contractId;
  void _settlementId;
  const event = m6EmittedEventSchema.parse({
    ...eventShape,
    eventFormatVersion: M6_EVENT_FORMAT_VERSION,
    id: eventIdSchema.parse(formatSequenceId('evt', sequence)),
    monthIndex: state.clock.monthIndex,
    sequence,
    participants: canonicalDraftParticipants(input.participants),
    causalRefs: input.causalRefs ?? [],
    visibility: 'objective',
    commandExecutionId: input.budgetClass === 'initialization' || input.budgetClass === 'migration'
      ? null
      : commandExecutionId,
  }) as M6ArchiveEvent;
  state.eventSequence = sequence;
  state.events.push(event);
  if (state.events.length > M6_MAX_EVENTS) {
    state.events.shift();
    state.diagnostics.eventsDropped += 1;
  }
  return event;
}

function isCountedEventFormat(event: M6ArchiveEvent): boolean {
  const candidate = event as { readonly eventFormatVersion?: number };
  return candidate.eventFormatVersion === 3
    || candidate.eventFormatVersion === 4
    || candidate.eventFormatVersion === 5
    || candidate.eventFormatVersion === 6;
}

function rebuildCurrentMonthCounters(draft: M6WorldState): void {
  const current = draft.events.filter((event) => event.monthIndex === draft.clock.monthIndex);
  draft.currentMonthEventCount = Math.min(current.length, M6_MONTH_EVENT_CAP);
  draft.currentMonthCommandExecutionIds = [...new Set(current.flatMap((event) =>
    isCountedEventFormat(event) && 'commandExecutionId' in event && event.commandExecutionId !== null
      ? [event.commandExecutionId]
      : []))].sort(compareStableIds) as CommandId[];
  draft.currentMonthCombatEncounterCount = current
    .filter((event) => event.type === 'combat_encounter_started').length as 0 | 1;
  draft.currentMonthBirthCount = current.filter((event) => event.type === 'character_born').length;
}

function deathRecord(state: M6WorldState, characterId: string): DeathRecord {
  return {
    characterId,
    cancelledGoalIds: state.goals
      .filter((goal) => goal.actorId === characterId && goal.status === 'open')
      .map((goal) => goal.goalId)
      .sort(compareStableIds),
    endedActivityIds: state.activities
      .filter((activity) => activity.actorId === characterId)
      .map((activity) => activity.activityId)
      .sort(compareStableIds),
    wasFocused: state.focusCharacterId === characterId,
  };
}

function deathEventDraft(record: DeathRecord, monthIndex: number, cause: 'age' | 'combat'): M6EventDraft {
  return {
    type: 'character_died',
    budgetClass: 'inherited_pipeline',
    participants: [characterRef(record.characterId)],
    payload: {
      characterId: record.characterId,
      deathMonthIndex: monthIndex,
      cause,
      cancelledGoalIds: [...record.cancelledGoalIds],
      endedActivityIds: [...record.endedActivityIds],
      wasFocused: record.wasFocused,
    },
  };
}

/** Reuses the approved M2/M3 politics succession ranking for every M5 death pass. */
function selectM5SuccessionHeir(
  state: Pick<M6WorldState, 'characters' | 'parentage' | 'completedTeachings'>,
  deceasedId: string,
  excludedCharacterIds: ReadonlySet<string>,
): string | null {
  const heir = selectPoliticsSuccessionHeir({
    characters: state.characters.map(({ characterId, status, birthMonthIndex }) => ({
      characterId, status, birthMonthIndex,
    })),
    parentage: state.parentage,
    completedTeachings: state.completedTeachings,
    relativeToId: deceasedId as ActorId,
    excludedCharacterIds: excludedCharacterIds as ReadonlySet<ActorId>,
  });
  return heir === null ? null : String(heir);
}

function applyDeath(draft: M6WorldState, record: DeathRecord, cause: 'age' | 'combat'): void {
  const character = draft.characters.find((candidate) => candidate.characterId === record.characterId);
  if (!character) return;
  const health = draft.healthByCharacterId[record.characterId];
  if (health) {
    health.vitality = 0;
    health.energy = 0;
    health.injuries = [];
    health.captivity = null;
  }
  for (const goal of draft.goals) {
    if (goal.actorId === record.characterId && goal.status === 'open') goal.status = 'cancelled';
  }
  draft.activities = draft.activities.filter((activity) => activity.actorId !== record.characterId);
  character.activeActivityId = null;
  character.goalIds = [];
  character.status = 'deceased';
  character.deathMonthIndex = draft.clock.monthIndex;
  character.deathCause = cause;
}

function applyCombatOperations(
  draft: M6WorldState,
  operations: CombatOperations,
  deaths: readonly DeathRecord[],
): void {
  for (const update of operations.vitalityEnergy) {
    const health = draft.healthByCharacterId[update.characterId];
    if (!health) continue;
    health.vitality = update.vitality;
    health.energy = update.energy;
  }
  for (const injury of operations.injuries) {
    const health = draft.healthByCharacterId[injury.characterId];
    if (!health) continue;
    const aggregated = aggregateInjury(
      health.injuries as unknown as Injury[],
      {
        area: injury.area,
        level: injury.level,
        remainingRecoveryMonths: injury.recoveryMonths,
      },
    );
    // The M5 state schema orders injuries by stable area ID; the health
    // module keeps its own legacy order, so re-sort before staging.
    health.injuries = [...aggregated].sort((left, right) =>
      compareStableIds(left.area, right.area)) as M6WorldState['healthByCharacterId'][string]['injuries'];
  }
  for (const capture of operations.captures) {
    const health = draft.healthByCharacterId[capture.captiveCharacterId];
    if (!health) continue;
    health.captivity = {
      captorCharacterId: capture.captorCharacterId as ActorId,
      capturedMonthIndex: capture.capturedMonthIndex,
    };
  }
  for (const release of operations.releases) {
    const health = draft.healthByCharacterId[release.captiveCharacterId];
    if (!health?.captivity) continue;
    draft.healthByCharacterId[release.captiveCharacterId] = releaseCaptive(
      health as unknown as HealthState,
      release.reason,
      draft.clock.monthIndex,
    ).state as unknown as M6WorldState['healthByCharacterId'][string];
  }
  for (const record of deaths) applyDeath(draft, record, 'combat');
}

type M6Delegation = M6WorldState['politics']['delegations'][number];

function delegationEventDraft(
  type: 'delegation_granted' | 'delegation_revoked',
  delegation: M6Delegation,
  reason?: 'explicit' | 'death' | 'expiry',
): M6EventDraft {
  const payload = {
    delegationId: delegation.delegationId,
    officeId: delegation.officeId,
    grantorId: delegation.grantorId,
    delegateId: delegation.delegateId,
    permissions: [...delegation.permissions],
    expiresMonthIndex: delegation.expiresMonthIndex,
    ...(reason === undefined ? {} : { reason }),
  };
  return {
    type,
    budgetClass: type === 'delegation_granted' || reason === 'explicit' ? 'public_command' : 'politics_monthly',
    participants: politicsParticipants(
      { kind: 'office', id: delegation.officeId },
      { kind: 'character', id: delegation.grantorId },
      { kind: 'character', id: delegation.delegateId },
      { kind: 'delegation', id: delegation.delegationId },
    ),
    payload,
  };
}

type DelegationResult =
  | { readonly ok: true; readonly politics: M6WorldState['politics']; readonly events: M6EventDraft[] }
  | { readonly ok: false; readonly code: M6RejectionCode };

function setM6Delegation(
  input: {
    readonly politics: M6WorldState['politics'];
    readonly characters: M6WorldState['characters'];
    readonly monthIndex: number;
    readonly actingCharacterId: ActorId;
    readonly officeId: string;
    readonly delegateId: ActorId;
    readonly permissions: readonly string[];
    readonly expiresMonthIndex: number | null;
  },
  officeProvinceById: Readonly<Record<string, string>>,
): DelegationResult {
  const authorization = authorizePoliticsCommand({
    politics: input.politics,
    characters: input.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return authorization;

  const office = input.politics.offices.find((candidate) => candidate.officeId === input.officeId);
  if (!office || office.holderId !== input.actingCharacterId) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }
  const delegate = input.characters.find((character) => character.characterId === input.delegateId);
  if (!delegate) return { ok: false, code: 'UNKNOWN_CHARACTER' };
  if (delegate.status !== 'living') return { ok: false, code: 'CHARACTER_DECEASED' };
  if (delegate.characterId === input.actingCharacterId) return { ok: false, code: 'ACTORS_NOT_DISTINCT' };
  if (input.expiresMonthIndex !== null && (!Number.isSafeInteger(input.expiresMonthIndex)
    || input.expiresMonthIndex < input.monthIndex
    || input.expiresMonthIndex > MAX_MONTH_INDEX)) {
    return { ok: false, code: 'INVALID_COMMAND' };
  }

  const permissions = [...input.permissions].sort(compareStableIds);
  const scope = new Set(officeScopedPermissions(office));
  const combatPermission = `combat.command:${officeProvinceById[office.officeId] ?? ''}`;
  for (const permission of permissions) {
    if (permission.startsWith('combat.command:')) {
      if (!officeProvinceById[office.officeId] || permission !== combatPermission) {
        return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
      }
      continue;
    }
    if (!scope.has(permission) || !authorization.authority.permissions.includes(permission)) {
      return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
    }
  }

  const existingIndex = input.politics.delegations.findIndex((delegation) =>
    delegation.officeId === input.officeId && delegation.delegateId === input.delegateId);
  const activeCount = input.politics.delegations.filter((delegation) =>
    delegation.expiresMonthIndex === null || delegation.expiresMonthIndex >= input.monthIndex).length;
  if (existingIndex < 0
    && (activeCount >= 64 || input.politics.delegations.length >= 64)) {
    return { ok: false, code: 'ACTIVE_DELEGATION_CAP' };
  }

  const delegation = {
    delegationId: existingIndex >= 0
      ? input.politics.delegations[existingIndex]!.delegationId
      : deriveStableId('delegation', `${input.officeId}|${input.delegateId}`),
    officeId: input.officeId,
    grantorId: input.actingCharacterId,
    delegateId: input.delegateId,
    permissions,
    expiresMonthIndex: input.expiresMonthIndex,
  };
  const politics = structuredClone(input.politics);
  const previous = existingIndex >= 0 ? politics.delegations[existingIndex]! : null;
  if (existingIndex >= 0) politics.delegations[existingIndex] = delegation;
  else politics.delegations.push(delegation);
  const events = previous === null
    ? [delegationEventDraft('delegation_granted', delegation)]
    : [
      delegationEventDraft('delegation_revoked', previous, 'explicit'),
      delegationEventDraft('delegation_granted', delegation),
    ];
  return { ok: true, politics, events };
}

function revokeM6Delegation(input: {
  readonly politics: M6WorldState['politics'];
  readonly characters: M6WorldState['characters'];
  readonly monthIndex: number;
  readonly actingCharacterId: ActorId;
  readonly delegationId: string;
}): DelegationResult {
  const authorization = authorizePoliticsCommand({
    politics: input.politics,
    characters: input.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return authorization;

  const delegation = input.politics.delegations
    .find((candidate) => candidate.delegationId === input.delegationId);
  if (!delegation) return { ok: false, code: 'INVALID_COMMAND' };
  if (delegation.grantorId !== input.actingCharacterId) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  const office = input.politics.offices.find((candidate) => candidate.officeId === delegation.officeId);
  if (!office || office.holderId !== delegation.grantorId) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };

  const politics = structuredClone(input.politics);
  politics.delegations = politics.delegations
    .filter((candidate) => candidate.delegationId !== delegation.delegationId);
  return { ok: true, politics, events: [delegationEventDraft('delegation_revoked', delegation, 'explicit')] };
}

function guardsFor(
  characters: M6WorldState['characters'],
  health: M6WorldState['healthByCharacterId'],
  captorCharacterId: string,
): 0 | 1 {
  const captor = characters.find((character) => character.characterId === captorCharacterId);
  const captorHealth = health[captorCharacterId];
  if (!captor || captor.status !== 'living' || !captorHealth) return 0;
  if (captorHealth.vitality <= 0 || captorHealth.captivity !== null) return 0;
  return 1;
}

interface BirthTemplate {
  readonly templateId: string;
  readonly initialLocationIds: readonly string[];
  readonly birthMonthOffset: number;
  readonly aptitudeRangeBP: readonly [number, number];
  readonly attributeRanges: Readonly<Record<string, readonly [number, number]>>;
  readonly goalTemplateIds: readonly string[];
  readonly initialSkillXP?: Readonly<Record<string, number>>;
  readonly bloodlineId: string | null;
  readonly professionId: string | null;
}

export type BirthPlan =
  | {
    readonly ok: true;
    readonly child: M6Character;
    readonly goals: readonly M6WorldState['goals'][number][];
    readonly parentage: M6WorldState['parentage'][number];
    readonly health: M6WorldState['healthByCharacterId'][string];
    readonly politics: M6WorldState['politics'];
    readonly rng: M6WorldState['rng'];
    readonly events: readonly M6EventDraft[];
  }
  | { readonly ok: false; readonly code: M6RejectionCode; readonly message: string };

function inheritBirthTraits(
  streams: RngStreams,
  childId: string,
  template: BirthTemplate,
  biologicalParents: readonly M6Character[],
  rules: M2Rules,
): {
  readonly aptitudeBP: number;
  readonly attributes: Record<string, number>;
  readonly heritableTraits: Record<string, [number, number]>;
} {
  const streamName = `character.genetics.${childId}`;
  const ranges = [
    { traitId: 'aptitudeBP', range: template.aptitudeRangeBP },
    ...Object.entries(template.attributeRanges).map(([traitId, range]) => ({ traitId, range })),
  ].sort((left, right) => compareStableIds(left.traitId, right.traitId));
  const clampAllele = (value: number, minimum: number, maximum: number): number =>
    Math.max(minimum, Math.min(maximum, value));
  const heritableTraits: Record<string, [number, number]> = {};
  for (const { traitId, range } of ranges) {
    const [minimum, maximum] = range;
    const draw = (): number => streams.nextInt(streamName, maximum - minimum + 1) + minimum;
    const inherit = (parent: M6Character): number => {
      const alleles = parent.heritableTraits[traitId];
      if (!alleles) return draw();
      return clampAllele(alleles[streams.nextInt(streamName, 2)]!, minimum, maximum);
    };
    let alleles: [number, number];
    if (biologicalParents.length === 0) {
      alleles = [draw(), draw()];
    } else if (biologicalParents.length === 1) {
      const value = inherit(biologicalParents[0]!);
      alleles = [value, value];
    } else {
      alleles = [inherit(biologicalParents[0]!), inherit(biologicalParents[1]!)];
    }
    const mutationRoll = streams.nextInt(streamName, rules.mutationDenominator);
    if (mutationRoll < rules.mutationNumerator) {
      const slot = streams.nextInt(streamName, 2);
      const delta = streams.nextInt(
        streamName,
        rules.mutationDeltaMax - rules.mutationDeltaMin + 1,
      ) + rules.mutationDeltaMin;
      alleles[slot] = clampAllele(alleles[slot]! + delta, minimum, maximum);
    }
    heritableTraits[traitId] = alleles;
  }
  const phenotype = (alleles: [number, number]): number => Math.floor((alleles[0] + alleles[1]) / 2);
  const attributes: Record<string, number> = {};
  for (const traitId of Object.keys(template.attributeRanges)) {
    attributes[traitId] = phenotype(heritableTraits[traitId]!);
  }
  return { aptitudeBP: phenotype(heritableTraits.aptitudeBP!), attributes, heritableTraits };
}

function hasBiologicalAncestor(
  state: M6WorldState,
  parentIds: readonly string[],
  ancestorId: string,
): boolean {
  const pending = [...parentIds];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const next = pending.pop()!;
    if (next === ancestorId) return true;
    if (visited.has(next)) continue;
    visited.add(next);
    pending.push(...(state.parentage.find((record) => record.childId === next)?.biologicalParentIds ?? []));
  }
  return false;
}

export function planBirth(
  state: M6WorldState,
  commandId: string,
  payload: Extract<M6PublicCommand, { kind: 'create_birth' }>['payload'],
  m1: M1Content | null,
  m5Pack: M5Content,
): BirthPlan {
  const rejectBirth = (code: M6RejectionCode, message: string): BirthPlan => ({ ok: false, code, message });
  if (!m1) return rejectBirth('UNKNOWN_TEMPLATE', 'This world has no character content to draw a birth from');
  const m1Template = m1.characterTemplates.find((candidate) => candidate.templateId === payload.templateId);
  let template: BirthTemplate;
  if (m1Template) {
    template = {
      templateId: m1Template.templateId,
      initialLocationIds: m1Template.initialLocationIds,
      birthMonthOffset: m1Template.birthMonthOffset,
      aptitudeRangeBP: m1Template.aptitudeRangeBP,
      attributeRanges: m1Template.attributeRanges,
      goalTemplateIds: m1Template.goalTemplateIds,
      ...(m1Template.initialSkillXP === undefined ? {} : { initialSkillXP: m1Template.initialSkillXP }),
      bloodlineId: null,
      professionId: null,
    };
  } else {
    let m5Template;
    try {
      m5Template = m5Pack.characterTemplate(payload.templateId);
    } catch {
      return rejectBirth('UNKNOWN_TEMPLATE', `Character template ${payload.templateId} does not exist`);
    }
    template = {
      templateId: m5Template.templateId,
      initialLocationIds: m5Template.initialLocationIds,
      birthMonthOffset: m5Template.birthMonthOffset,
      aptitudeRangeBP: m5Template.aptitudeRangeBP,
      attributeRanges: m5Template.attributeRanges,
      goalTemplateIds: m5Template.goalTemplateIds,
      ...(m5Template.initialSkillXP === undefined ? {} : { initialSkillXP: m5Template.initialSkillXP }),
      bloodlineId: m5Template.bloodlineId,
      professionId: m5Template.professionId,
    };
  }
  if (!m1.locations.some((location) => location.locationId === payload.locationId)) {
    return rejectBirth('UNKNOWN_LOCATION', `Location ${payload.locationId} does not exist`);
  }
  if (!template.initialLocationIds.includes(payload.locationId)) {
    return rejectBirth('LOCATION_NOT_ALLOWED', `Template ${template.templateId} does not allow births at ${payload.locationId}`);
  }

  const namedParents = [...payload.biologicalParentIds, ...payload.socialParentIds];
  const parentsById = new Map<string, M6Character>();
  for (const parentId of namedParents) {
    const parent = state.characters.find((candidate) => candidate.characterId === parentId);
    if (!parent) return rejectBirth('UNKNOWN_CHARACTER', `Character ${parentId} does not exist`);
    parentsById.set(parentId, parent);
  }
  for (const parent of parentsById.values()) {
    if (parent.status !== 'living') {
      return rejectBirth('PARENT_DECEASED', `Parent ${parent.characterId} is deceased`);
    }
  }

  const monthIndex = state.clock.monthIndex;
  const childId = actorIdSchema.parse(deriveStableId('character', `${state.worldId}|birth|${commandId}`));
  const rules = m1.m2Rules;
  for (const parentId of payload.biologicalParentIds) {
    const parent = parentsById.get(parentId)!;
    if (monthIndex - parent.birthMonthIndex < rules.minBiologicalParentAgeMonths) {
      return rejectBirth('PARENT_TOO_YOUNG', `Biological parent ${parent.characterId} is younger than ${rules.minBiologicalParentAgeMonths} months`);
    }
  }
  const parentLists = [
    { name: 'biological', ids: payload.biologicalParentIds, max: 2 },
    { name: 'social', ids: payload.socialParentIds, max: 4 },
  ] as const;
  for (const list of parentLists) {
    if (list.ids.length > list.max) return rejectBirth('INVALID_PARENTAGE', `At most ${list.max} ${list.name} parents are allowed`);
    if (new Set(list.ids).size !== list.ids.length) return rejectBirth('INVALID_PARENTAGE', `Duplicate ${list.name} parent`);
    if (list.ids.includes(childId)) return rejectBirth('INVALID_PARENTAGE', 'A character cannot be its own parent');
  }
  if (hasBiologicalAncestor(state, payload.biologicalParentIds, childId)) {
    return rejectBirth('INVALID_PARENTAGE', 'Biological parentage would create an ancestry cycle');
  }

  if (state.characters.length >= M6_MAX_CHARACTER_RECORDS) {
    return rejectBirth('CHARACTER_CAP', `The world already holds ${M6_MAX_CHARACTER_RECORDS} character records`);
  }
  const livingCount = state.characters.filter((character) => character.status === 'living').length;
  if (livingCount >= M6_MAX_LIVING_CHARACTERS) {
    return rejectBirth('CHARACTER_CAP', `The world already holds ${M6_MAX_LIVING_CHARACTERS} living characters`);
  }
  const birthsThisMonth = state.events.filter((event) =>
    event.type === 'character_born' && event.monthIndex === monthIndex).length;
  if (birthsThisMonth >= M6_MAX_BIRTHS_PER_MONTH) {
    return rejectBirth('BIRTH_MONTH_CAP', `Month ${monthIndex} already holds the ${M6_MAX_BIRTHS_PER_MONTH} allowed births`);
  }

  const streams = RngStreams.fromSnapshot(state.rng);
  const biologicalParentIds = [...payload.biologicalParentIds].sort(compareStableIds);
  const socialParentIds = [...payload.socialParentIds].sort(compareStableIds);
  const biologicalParents = biologicalParentIds.map((parentId) => parentsById.get(parentId)!);
  const inherited = inheritBirthTraits(streams, childId, template, biologicalParents, rules);
  const bloodlineByCharacterId = new Map(state.characters.map((character) =>
    [character.characterId as string, character.bloodlineId]));
  const inheritedBloodlineId = m5InheritedBloodlineId(biologicalParentIds, socialParentIds, bloodlineByCharacterId);
  const affiliationResult = applyNewbornAffiliation({
    politics: state.politics as unknown as PoliticsState,
    characterId: childId,
    biologicalParentIds,
    socialParentIds,
    parents: [...parentsById.values()].map((parent): PoliticsCharacter => ({
      characterId: parent.characterId,
      status: parent.status,
      birthMonthIndex: parent.birthMonthIndex,
    })),
  });
  const affiliation = affiliationResult.affiliation;
  const politics = affiliationResult.politics as unknown as M6WorldState['politics'];

  const birthStream = `character.birth.${childId}`;
  const skills: Record<string, { xp: number }> = {};
  const goalIds: string[] = [];
  const newGoals: M6WorldState['goals'][number][] = [];
  for (const templateGoalId of template.goalTemplateIds) {
    const goalTemplate = m1.goalTemplates.find((candidate) => candidate.templateGoalId === templateGoalId);
    if (!goalTemplate) return rejectBirth('INVARIANT_VIOLATION', `Missing goal template ${templateGoalId}`);
    if (goalTemplate.kind === 'improve_skill') skills[goalTemplate.skillId] = { xp: 0 };
    const goalId = deriveStableId('goal', `${childId}|${templateGoalId}|0`);
    goalIds.push(goalId);
    const goal = createInitialGoal(
      goalTemplate as M1GoalTemplate,
      goalId,
      childId,
      payload.locationId,
      streams,
      birthStream,
      monthIndex,
    ) as unknown as M6WorldState['goals'][number];
    if (goal.kind === 'improve_skill') {
      goal.progress = Math.min(goal.targetXP, skills[goal.targetId]!.xp - goal.cycleStartXp);
    }
    newGoals.push(goal);
  }
  const child: M6Character = {
    characterId: childId,
    templateId: template.templateId,
    controller: 'ai',
    birthMonthIndex: monthIndex,
    ageMonths: 0,
    aptitudeBP: inherited.aptitudeBP,
    locationId: payload.locationId,
    attributes: inherited.attributes,
    skills,
    goalIds,
    activeActivityId: null,
    status: 'living',
    deathMonthIndex: null,
    deathCause: null,
    recentDecisionIds: [],
    lastDecision: null,
    heritableTraits: inherited.heritableTraits,
    bloodlineId: inheritedBloodlineId,
    professionId: null,
  };
  const health = {
    characterId: childId,
    vitality: 1_000,
    energy: 1_000,
    injuries: [],
    captivity: null,
    lastEscapeAttemptMonthIndex: null,
    lastCaptivityExitMonthIndex: null,
  } as M6WorldState['healthByCharacterId'][string];
  const parentage = {
    childId,
    biologicalParentIds,
    socialParentIds,
    establishedMonthIndex: monthIndex,
  } as M6WorldState['parentage'][number];
  const birthParticipants: M3EntityRef[] = [
    characterRef(childId),
    ...biologicalParentIds.map(characterRef),
    ...socialParentIds.map(characterRef),
  ];
  const events: M6EventDraft[] = [
    {
      type: 'character_born',
      budgetClass: 'public_command',
      participants: birthParticipants,
      payload: {
        characterId: childId,
        biologicalParentIds,
        socialParentIds,
        affiliationParentId: affiliation.affiliationParentId,
        inheritedClanId: affiliation.inheritedClanId,
        inheritedOfficeMembershipOfficeIds: [...new Set(affiliation.inheritedOfficeMembershipOfficeIds)]
          .sort(compareStableIds),
        inheritedBloodlineId,
      },
    },
    {
      type: 'parentage_established',
      budgetClass: 'public_command',
      participants: birthParticipants,
      payload: {
        childCharacterId: childId,
        biologicalParentIds,
        socialParentIds,
      },
    },
    {
      type: 'character_initialized',
      budgetClass: 'public_command',
      participants: [characterRef(childId)],
      payload: {
        characterId: childId,
        templateId: template.templateId,
        clanId: affiliation.inheritedClanId,
        officeMembershipOfficeIds: [...new Set(affiliation.inheritedOfficeMembershipOfficeIds)]
          .sort(compareStableIds),
        bloodlineId: inheritedBloodlineId,
        professionId: null,
      },
    },
  ];
  return {
    ok: true,
    child,
    goals: newGoals,
    parentage,
    health,
    politics,
    rng: streams.snapshot(),
    events,
  };
}

function actionStateOf(state: M6WorldState): M5ActionWorldState {
  return {
    worldId: state.worldId,
    clock: state.clock,
    eventSequence: state.eventSequence,
    characters: state.characters,
    goals: state.goals,
    activities: state.activities,
  } as unknown as M5ActionWorldState;
}

function applyActionOperations(draft: M6WorldState, operations: readonly M5ActionOperation[]): void {
  for (const operation of operations) {
    if (operation.kind === 'add_goal') {
      draft.goals.push(operation.goal as unknown as M6WorldState['goals'][number]);
    } else if (operation.kind === 'set_goal_ids') {
      const character = draft.characters.find((candidate) => candidate.characterId === operation.characterId);
      if (character) character.goalIds = [...operation.goalIds];
    } else if (operation.kind === 'add_activity') {
      draft.activities.push(operation.activity as unknown as M6WorldState['activities'][number]);
    } else {
      const character = draft.characters.find((candidate) => candidate.characterId === operation.characterId);
      if (character) character.activeActivityId = operation.activityId;
    }
  }
}

// ---------------------------------------------------------------------------
// M6 economy owner (supports 6..10 settlements and the 540/256/1,080 ledger)
// ---------------------------------------------------------------------------

type M6EconomyState = M6WorldState['economy'];
type M6EconomyAccount = M6EconomyState['accounts'][number];
type M6SettlementAccount = Extract<M6EconomyAccount, { kind: 'settlement' }>;
type M6LedgerEntry = M6EconomyState['ledger'][number];
type M6LedgerReason = M6LedgerEntry['reason'];
type M6EconomyResourceId = M6SettlementAccount['resourceId'];

type M6EconomyFailureCode =
  | 'INVALID_STATE'
  | 'INVALID_MONTH'
  | 'INVALID_AMOUNT'
  | 'INVALID_COMMAND_EXECUTION_ID'
  | 'UNKNOWN_ACCOUNT'
  | 'INVALID_ACCOUNT'
  | 'SAME_ACCOUNT'
  | 'RESOURCE_MISMATCH'
  | 'INSUFFICIENT_RESOURCES'
  | 'ACCOUNT_OVERFLOW'
  | 'INVALID_SETTLEMENT_CONTENT'
  | 'CURRENCY_PRODUCTION_NOT_ALLOWED'
  | 'BUDGET_HISTORY_INCOMPLETE'
  | 'LEDGER_MONTH_BUDGET_EXCEEDED';

const M6_ECONOMY_MAX_AMOUNT = 1_000_000_000;
const M6_CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const M6_SETTLEMENT_RESOURCE_IDS = M6_RESOURCE_IDS as readonly string[];

export type M6EconomyOperation =
  | {
    readonly kind: 'production' | 'consumption';
    readonly settlementId: string;
    readonly resourceId: string;
    readonly amount: number;
  }
  | {
    readonly kind: 'transfer_resources';
    readonly sourceAccountId: string;
    readonly destinationAccountId: string;
    readonly resourceId: string;
    readonly quantity: number;
    readonly commandExecutionId: string | null;
  }
  | {
    readonly kind: 'contract_delivery';
    readonly contractId: string;
    readonly sourceAccountId: string;
    readonly destinationAccountId: string;
    readonly contractDestinationAccountId: string;
    readonly resourceId: string;
    readonly requested: number;
    readonly remainingQuantity: number;
    readonly commandExecutionId: string | null;
  }
  | {
    readonly kind: 'escrow_deposit';
    readonly contractId: string;
    readonly resourceId: string;
    readonly sourceAccountId: string;
    readonly amount: number;
    readonly commandExecutionId: string | null;
  }
  | {
    readonly kind: 'escrow_payment' | 'escrow_refund';
    readonly contractId: string;
    readonly resourceId: string;
    readonly destinationAccountId: string;
    readonly commandExecutionId: string | null;
  };

export interface M6EconomyTransferEffect {
  readonly kind: 'transfer_resources' | 'contract_delivery';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: M6EconomyResourceId;
  readonly requested: number;
  readonly transferred: number;
  readonly shortfall: number;
  readonly contractId: string | null;
}

type M6EconomyStep =
  | { readonly ok: true; readonly state: M6EconomyState; readonly transfer: M6EconomyTransferEffect | null }
  | { readonly ok: false; readonly code: M6EconomyFailureCode };

const m6EconomyFail = (code: M6EconomyFailureCode): { readonly ok: false; readonly code: M6EconomyFailureCode } => ({ ok: false, code });

function isM6ResourceId(value: string): value is M6EconomyResourceId {
  return (M6_SETTLEMENT_RESOURCE_IDS as readonly string[]).includes(value);
}

function isM6EconomyAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= M6_ECONOMY_MAX_AMOUNT;
}

function isM6PositiveAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= M6_ECONOMY_MAX_AMOUNT;
}

function isValidM6CommandExecutionId(value: string | null): boolean {
  return value === null || commandIdSchema.safeParse(value).success;
}

function m6LedgerSuffixCap(monthIndex: number): number {
  if (monthIndex === 0) return M6_LEDGER_MONTH_ZERO_CAP;
  if (monthIndex === 1) return M6_LEDGER_MONTH_ZERO_CAP + M6_LEDGER_MONTHLY_CAP;
  return M6_LEDGER_RETENTION_TAIL_CAP;
}

function m6LedgerMonthCap(monthIndex: number): number {
  return monthIndex === 0 ? M6_LEDGER_MONTH_ZERO_CAP : M6_LEDGER_MONTHLY_CAP;
}

function validateM6Economy(state: M6EconomyState): boolean {
  if (!state || typeof state !== 'object'
    || !Array.isArray(state.settlements)
    || state.settlements.length < M6_MIN_SETTLEMENTS || state.settlements.length > M6_MAX_SETTLEMENTS
    || !Array.isArray(state.accounts) || !Array.isArray(state.ledger)
    || !state.ledgerCheckpoint || typeof state.ledgerCheckpoint !== 'object'
    || !state.ledgerCheckpoint.balancesByAccountId
    || typeof state.ledgerCheckpoint.balancesByAccountId !== 'object') return false;

  const settlementIds = new Set<string>();
  for (const settlement of state.settlements) {
    if (!settlement || typeof settlement.settlementId !== 'string' || settlementIds.has(settlement.settlementId)) return false;
    settlementIds.add(settlement.settlementId);
  }
  if (settlementIds.size !== state.settlements.length) return false;

  const accountsById = new Map<string, M6EconomyAccount>();
  for (const account of state.accounts) {
    if (!account || typeof account.accountId !== 'string' || accountsById.has(account.accountId)
      || !isM6ResourceId(account.resourceId) || !isM6EconomyAmount(account.balance)) return false;
    if (account.kind === 'settlement') {
      if (!settlementIds.has(account.settlementId)
        || account.accountId !== deriveStableId('account', `${account.settlementId}|${account.resourceId}`)) return false;
    } else if (account.kind === 'escrow') {
      if (typeof account.contractId !== 'string' || account.contractId.length === 0 || account.balance < 1
        || account.accountId !== deriveStableId('account', `escrow|${account.contractId}|${account.resourceId}`)) return false;
    } else {
      return false;
    }
    accountsById.set(account.accountId, account);
  }
  for (const settlementId of settlementIds) {
    for (const resourceId of M6_SETTLEMENT_RESOURCE_IDS) {
      if (!accountsById.has(deriveStableId('account', `${settlementId}|${resourceId}`))) return false;
    }
  }

  const checkpoint = state.ledgerCheckpoint;
  if (!Number.isSafeInteger(checkpoint.throughSequence) || checkpoint.throughSequence < 0
    || (checkpoint.throughMonthIndex !== null && (!Number.isSafeInteger(checkpoint.throughMonthIndex) || checkpoint.throughMonthIndex < 0))
    || (checkpoint.throughMonthIndex === null && checkpoint.throughSequence !== 0)) return false;
  for (const balance of Object.values(checkpoint.balancesByAccountId)) {
    if (!isM6EconomyAmount(balance)) return false;
  }
  if (state.ledgerSequence !== checkpoint.throughSequence + state.ledger.length) return false;
  if (state.ledger.length > M6_MAX_LEDGER_ENTRIES) return false;

  let previousMonth = checkpoint.throughMonthIndex ?? -1;
  const netByAccountId = new Map<string, number>();
  const monthCounts = new Map<number, number>();
  for (const [index, entry] of state.ledger.entries()) {
    if (!entry || entry.entryId !== formatSequenceId('ledger', checkpoint.throughSequence + index + 1)
      || !Number.isSafeInteger(entry.monthIndex) || entry.monthIndex < 0
      || entry.monthIndex < previousMonth
      || (checkpoint.throughMonthIndex !== null && entry.monthIndex <= checkpoint.throughMonthIndex)
      || !isM6ResourceId(entry.resourceId)
      || !Number.isSafeInteger(entry.delta) || entry.delta === 0 || Math.abs(entry.delta) > M6_ECONOMY_MAX_AMOUNT) return false;
    previousMonth = entry.monthIndex;
    monthCounts.set(entry.monthIndex, (monthCounts.get(entry.monthIndex) ?? 0) + 1);
    const account = accountsById.get(entry.accountId);
    if (account) {
      if (account.resourceId !== entry.resourceId) return false;
    } else if (entry.contractId === null || !entry.reason.startsWith('escrow_')
      || entry.accountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)) return false;
    if (entry.counterpartyAccountId !== null) {
      const counterparty = accountsById.get(entry.counterpartyAccountId);
      if (counterparty) {
        if (counterparty.resourceId !== entry.resourceId) return false;
      } else if (entry.contractId === null || !entry.reason.startsWith('escrow_')
        || entry.counterpartyAccountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)) return false;
    }
    netByAccountId.set(entry.accountId, (netByAccountId.get(entry.accountId) ?? 0) + entry.delta);
  }
  for (const [month, count] of monthCounts) {
    if (count > m6LedgerMonthCap(month)) return false;
  }
  for (const account of state.accounts) {
    const reconstructed = (checkpoint.balancesByAccountId[account.accountId] ?? 0)
      + (netByAccountId.get(account.accountId) ?? 0);
    if (reconstructed !== account.balance) return false;
  }
  for (const accountId of new Set([...Object.keys(checkpoint.balancesByAccountId), ...netByAccountId.keys()])) {
    if (accountsById.has(accountId)) continue;
    if ((checkpoint.balancesByAccountId[accountId] ?? 0) + (netByAccountId.get(accountId) ?? 0) !== 0
      || !netByAccountId.has(accountId)) return false;
  }
  const currencyTotal = state.accounts.reduce((sum, account) =>
    account.resourceId === M6_CURRENCY_RESOURCE_ID ? sum + account.balance : sum, 0);
  return currencyTotal === M6_TOTAL_CURRENCY;
}

function m6WithAccountBalance(state: M6EconomyState, accountId: string, balance: number): M6EconomyState {
  return {
    ...state,
    accounts: state.accounts.map((account) => account.accountId === accountId ? { ...account, balance } : account),
  };
}

interface M6LedgerEntryDraft {
  readonly monthIndex: number;
  readonly accountId: string;
  readonly resourceId: M6EconomyResourceId;
  readonly delta: number;
  readonly reason: M6LedgerReason;
  readonly counterpartyAccountId: string | null;
  readonly contractId: string | null;
  readonly commandExecutionId: string | null;
}

function appendM6Ledger(
  state: M6EconomyState,
  monthIndex: number,
  drafts: readonly M6LedgerEntryDraft[],
  checkSuffix = true,
): { readonly ok: true; readonly state: M6EconomyState } | { readonly ok: false; readonly code: M6EconomyFailureCode } {
  if (drafts.length === 0) return { ok: true, state };
  const monthCount = state.ledger.reduce((count, entry) => entry.monthIndex === monthIndex ? count + 1 : count, 0)
    + drafts.length;
  if (monthCount > m6LedgerMonthCap(monthIndex)
    || (checkSuffix && state.ledger.length + drafts.length > m6LedgerSuffixCap(monthIndex))) {
    return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  let sequence = state.ledgerSequence;
  const entries = drafts.map((draft) => {
    sequence += 1;
    return {
      ...draft,
      entryId: formatSequenceId('ledger', sequence),
      commandExecutionId: draft.commandExecutionId === null
        ? null
        : commandIdSchema.parse(draft.commandExecutionId),
    };
  });
  return { ok: true, state: { ...state, ledger: [...state.ledger, ...entries], ledgerSequence: sequence } };
}

function pruneOrphanM6CheckpointBalances(state: M6EconomyState): M6EconomyState {
  const liveAccountIds = new Set(state.accounts.map((account) => account.accountId));
  const retainedAccountIds = new Set(state.ledger.map((entry) => entry.accountId));
  const balancesByAccountId = { ...state.ledgerCheckpoint.balancesByAccountId };
  let pruned = false;
  for (const [accountId, balance] of Object.entries(balancesByAccountId)) {
    if (liveAccountIds.has(accountId) || retainedAccountIds.has(accountId) || balance !== 0) continue;
    delete balancesByAccountId[accountId];
    pruned = true;
  }
  return pruned ? { ...state, ledgerCheckpoint: { ...state.ledgerCheckpoint, balancesByAccountId } } : state;
}

function compactM6Ledger(input: {
  readonly currentMonthIndex: number;
  readonly checkpoint: M6EconomyState['ledgerCheckpoint'];
  readonly entries: readonly M6LedgerEntry[];
}): { readonly ok: true; readonly checkpoint: M6EconomyState['ledgerCheckpoint']; readonly entries: readonly M6LedgerEntry[] }
  | { readonly ok: false; readonly code: M6EconomyFailureCode } {
  const { checkpoint, entries, currentMonthIndex } = input;
  if (checkpoint.throughMonthIndex !== null && checkpoint.throughMonthIndex > Math.max(0, currentMonthIndex - 2)) {
    return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  const monthCounts = new Map<number, number>();
  for (const entry of entries) {
    monthCounts.set(entry.monthIndex, (monthCounts.get(entry.monthIndex) ?? 0) + 1);
  }
  for (const [month, count] of monthCounts) {
    if (count > m6LedgerMonthCap(month)) return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  const throughMonthIndex = currentMonthIndex >= 2 ? currentMonthIndex - 2 : checkpoint.throughMonthIndex;
  if (throughMonthIndex === null || throughMonthIndex <= (checkpoint.throughMonthIndex ?? -1)) {
    if (entries.length > m6LedgerSuffixCap(currentMonthIndex) || entries.length > M6_LEDGER_RETENTION_TAIL_CAP) {
      return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
    }
    return { ok: true, checkpoint, entries };
  }
  const compacted = entries.filter((entry) => entry.monthIndex <= throughMonthIndex);
  const retained = entries.filter((entry) => entry.monthIndex > throughMonthIndex);
  const balancesByAccountId: Record<string, number> = { ...checkpoint.balancesByAccountId };
  for (const entry of compacted) {
    const balance = (balancesByAccountId[entry.accountId] ?? 0) + entry.delta;
    if (!Number.isSafeInteger(balance) || balance < 0 || balance > M6_ECONOMY_MAX_AMOUNT) {
      return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
    }
    balancesByAccountId[entry.accountId] = balance;
  }
  const finalBalances = { ...balancesByAccountId };
  for (const entry of retained) {
    const balance = (finalBalances[entry.accountId] ?? 0) + entry.delta;
    if (!Number.isSafeInteger(balance) || balance < 0 || balance > M6_ECONOMY_MAX_AMOUNT) {
      return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
    }
    finalBalances[entry.accountId] = balance;
  }
  if (retained.length > m6LedgerSuffixCap(currentMonthIndex) || retained.length > M6_LEDGER_RETENTION_TAIL_CAP) {
    return m6EconomyFail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  return {
    ok: true,
    checkpoint: {
      throughMonthIndex,
      throughSequence: checkpoint.throughSequence + compacted.length,
      balancesByAccountId,
    },
    entries: retained,
  };
}

function resolveM6SettlementAccount(
  state: M6EconomyState,
  accountId: string,
  resourceId: string,
): { readonly ok: true; readonly account: M6SettlementAccount } | { readonly ok: false; readonly code: M6EconomyFailureCode } {
  if (!isM6ResourceId(resourceId)) return m6EconomyFail('RESOURCE_MISMATCH');
  const account = state.accounts.find((candidate) => candidate.accountId === accountId);
  if (!account) return m6EconomyFail('UNKNOWN_ACCOUNT');
  if (account.kind !== 'settlement') return m6EconomyFail('INVALID_ACCOUNT');
  if (account.resourceId !== resourceId) return m6EconomyFail('RESOURCE_MISMATCH');
  return { ok: true, account };
}

function applyM6SimpleBalanceOperation(
  state: M6EconomyState,
  monthIndex: number,
  operation: Extract<M6EconomyOperation, { kind: 'production' | 'consumption' }>,
  commandExecutionId: string | null,
): M6EconomyStep {
  if (!isValidM6CommandExecutionId(commandExecutionId)) return m6EconomyFail('INVALID_COMMAND_EXECUTION_ID');
  if (!isM6PositiveAmount(operation.amount)) return m6EconomyFail('INVALID_AMOUNT');
  if (!isM6ResourceId(operation.resourceId)) return m6EconomyFail('RESOURCE_MISMATCH');
  const accountId = deriveStableId('account', `${operation.settlementId}|${operation.resourceId}`);
  const account = state.accounts.find((candidate) => candidate.accountId === accountId);
  if (!account || account.kind !== 'settlement') return m6EconomyFail('UNKNOWN_ACCOUNT');
  if (account.resourceId !== operation.resourceId) return m6EconomyFail('RESOURCE_MISMATCH');
  if (operation.kind === 'production' && operation.resourceId === M6_CURRENCY_RESOURCE_ID) {
    return m6EconomyFail('CURRENCY_PRODUCTION_NOT_ALLOWED');
  }
  if (operation.kind === 'consumption' && account.balance < operation.amount) {
    return m6EconomyFail('INSUFFICIENT_RESOURCES');
  }
  const nextBalance = operation.kind === 'production'
    ? account.balance + operation.amount
    : account.balance - operation.amount;
  if (nextBalance > M6_ECONOMY_MAX_AMOUNT) return m6EconomyFail('ACCOUNT_OVERFLOW');
  const draft = m6WithAccountBalance(state, accountId, nextBalance);
  const appended = appendM6Ledger(draft, monthIndex, [{
    monthIndex,
    accountId,
    resourceId: operation.resourceId,
    delta: operation.kind === 'production' ? operation.amount : -operation.amount,
    reason: operation.kind,
    counterpartyAccountId: null,
    contractId: null,
    commandExecutionId,
  }]);
  if (!appended.ok) return appended;
  return { ok: true, state: appended.state, transfer: null };
}

function applyM6Transfer(
  state: M6EconomyState,
  monthIndex: number,
  operation: Extract<M6EconomyOperation, { kind: 'transfer_resources' }>,
  commandExecutionIdOverride?: string | null,
): M6EconomyStep {
  const commandExecutionId = commandExecutionIdOverride ?? operation.commandExecutionId;
  if (!isValidM6CommandExecutionId(commandExecutionId)) return m6EconomyFail('INVALID_COMMAND_EXECUTION_ID');
  if (!isM6PositiveAmount(operation.quantity)) return m6EconomyFail('INVALID_AMOUNT');
  if (operation.sourceAccountId === operation.destinationAccountId) return m6EconomyFail('SAME_ACCOUNT');
  const source = resolveM6SettlementAccount(state, operation.sourceAccountId, operation.resourceId);
  if (!source.ok) return source;
  const destination = resolveM6SettlementAccount(state, operation.destinationAccountId, operation.resourceId);
  if (!destination.ok) return destination;
  if (source.account.balance < operation.quantity) return m6EconomyFail('INSUFFICIENT_RESOURCES');
  if (destination.account.balance + operation.quantity > M6_ECONOMY_MAX_AMOUNT) return m6EconomyFail('ACCOUNT_OVERFLOW');
  let draft = m6WithAccountBalance(state, source.account.accountId, source.account.balance - operation.quantity);
  draft = m6WithAccountBalance(draft, destination.account.accountId, destination.account.balance + operation.quantity);
  const appended = appendM6Ledger(draft, monthIndex, [
    {
      monthIndex,
      accountId: source.account.accountId,
      resourceId: source.account.resourceId,
      delta: -operation.quantity,
      reason: 'public_transfer',
      counterpartyAccountId: destination.account.accountId,
      contractId: null,
      commandExecutionId,
    },
    {
      monthIndex,
      accountId: destination.account.accountId,
      resourceId: destination.account.resourceId,
      delta: operation.quantity,
      reason: 'public_transfer',
      counterpartyAccountId: source.account.accountId,
      contractId: null,
      commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return {
    ok: true,
    state: appended.state,
    transfer: {
      kind: 'transfer_resources',
      sourceAccountId: source.account.accountId,
      destinationAccountId: destination.account.accountId,
      resourceId: source.account.resourceId,
      requested: operation.quantity,
      transferred: operation.quantity,
      shortfall: 0,
      contractId: null,
    },
  };
}

function applyM6ContractDelivery(
  state: M6EconomyState,
  monthIndex: number,
  operation: Extract<M6EconomyOperation, { kind: 'contract_delivery' }>,
  commandExecutionIdOverride?: string | null,
): M6EconomyStep {
  const commandExecutionId = commandExecutionIdOverride !== undefined ? commandExecutionIdOverride : operation.commandExecutionId;
  if (!isValidM6CommandExecutionId(commandExecutionId)) return m6EconomyFail('INVALID_COMMAND_EXECUTION_ID');
  if (!isM6PositiveAmount(operation.requested) || !isM6EconomyAmount(operation.remainingQuantity)) {
    return m6EconomyFail('INVALID_AMOUNT');
  }
  if (operation.destinationAccountId !== operation.contractDestinationAccountId) return m6EconomyFail('INVALID_STATE');
  if (operation.requested > operation.remainingQuantity) return m6EconomyFail('INVALID_AMOUNT');
  if (operation.sourceAccountId === operation.destinationAccountId) return m6EconomyFail('SAME_ACCOUNT');
  const source = resolveM6SettlementAccount(state, operation.sourceAccountId, operation.resourceId);
  if (!source.ok) return source;
  const destination = resolveM6SettlementAccount(state, operation.destinationAccountId, operation.resourceId);
  if (!destination.ok) return destination;
  const transferred = Math.min(source.account.balance, operation.requested);
  const shortfall = operation.requested - transferred;
  if (destination.account.balance + transferred > M6_ECONOMY_MAX_AMOUNT) return m6EconomyFail('ACCOUNT_OVERFLOW');
  let draft = m6WithAccountBalance(state, source.account.accountId, source.account.balance - transferred);
  draft = m6WithAccountBalance(draft, destination.account.accountId, destination.account.balance + transferred);
  const appended = appendM6Ledger(draft, monthIndex, transferred === 0 ? [] : [
    {
      monthIndex,
      accountId: source.account.accountId,
      resourceId: source.account.resourceId,
      delta: -transferred,
      reason: 'contract_delivery',
      counterpartyAccountId: destination.account.accountId,
      contractId: operation.contractId,
      commandExecutionId,
    },
    {
      monthIndex,
      accountId: destination.account.accountId,
      resourceId: destination.account.resourceId,
      delta: transferred,
      reason: 'contract_delivery',
      counterpartyAccountId: source.account.accountId,
      contractId: operation.contractId,
      commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return {
    ok: true,
    state: appended.state,
    transfer: {
      kind: 'contract_delivery',
      sourceAccountId: source.account.accountId,
      destinationAccountId: destination.account.accountId,
      resourceId: source.account.resourceId,
      requested: operation.requested,
      transferred,
      shortfall,
      contractId: operation.contractId,
    },
  };
}

function applyM6EscrowDeposit(
  state: M6EconomyState,
  monthIndex: number,
  operation: Extract<M6EconomyOperation, { kind: 'escrow_deposit' }>,
): M6EconomyStep {
  if (!isValidM6CommandExecutionId(operation.commandExecutionId)) return m6EconomyFail('INVALID_COMMAND_EXECUTION_ID');
  if (!isM6PositiveAmount(operation.amount)) return m6EconomyFail('INVALID_AMOUNT');
  if (!isM6ResourceId(operation.resourceId)) return m6EconomyFail('RESOURCE_MISMATCH');
  if (typeof operation.contractId !== 'string' || operation.contractId.length === 0) return m6EconomyFail('INVALID_STATE');
  const source = resolveM6SettlementAccount(state, operation.sourceAccountId, operation.resourceId);
  if (!source.ok) return source;
  if (source.account.balance < operation.amount) return m6EconomyFail('INSUFFICIENT_RESOURCES');
  const escrowId = deriveStableId('account', `escrow|${operation.contractId}|${operation.resourceId}`);
  const existing = state.accounts.find((account) => account.accountId === escrowId);
  const priorBalance = existing?.kind === 'escrow' ? existing.balance : 0;
  if (existing && (existing.kind !== 'escrow' || existing.contractId !== operation.contractId
    || existing.resourceId !== operation.resourceId)) return m6EconomyFail('INVALID_ACCOUNT');
  if (priorBalance + operation.amount > M6_ECONOMY_MAX_AMOUNT) return m6EconomyFail('ACCOUNT_OVERFLOW');
  let draft = m6WithAccountBalance(state, source.account.accountId, source.account.balance - operation.amount);
  draft = existing
    ? m6WithAccountBalance(draft, escrowId, priorBalance + operation.amount)
    : {
      ...draft,
      accounts: [...draft.accounts, {
        kind: 'escrow' as const,
        accountId: escrowId,
        contractId: operation.contractId,
        resourceId: operation.resourceId,
        balance: operation.amount,
      }],
    };
  const appended = appendM6Ledger(draft, monthIndex, [
    {
      monthIndex,
      accountId: source.account.accountId,
      resourceId: operation.resourceId,
      delta: -operation.amount,
      reason: 'escrow_deposit',
      counterpartyAccountId: escrowId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
    {
      monthIndex,
      accountId: escrowId,
      resourceId: operation.resourceId,
      delta: operation.amount,
      reason: 'escrow_deposit',
      counterpartyAccountId: source.account.accountId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return { ok: true, state: appended.state, transfer: null };
}

function applyM6EscrowTerminal(
  state: M6EconomyState,
  monthIndex: number,
  operation: Extract<M6EconomyOperation, { kind: 'escrow_payment' | 'escrow_refund' }>,
): M6EconomyStep {
  if (!isValidM6CommandExecutionId(operation.commandExecutionId)) return m6EconomyFail('INVALID_COMMAND_EXECUTION_ID');
  if (!isM6ResourceId(operation.resourceId)) return m6EconomyFail('RESOURCE_MISMATCH');
  if (typeof operation.contractId !== 'string' || operation.contractId.length === 0) return m6EconomyFail('INVALID_STATE');
  const escrowId = deriveStableId('account', `escrow|${operation.contractId}|${operation.resourceId}`);
  const escrow = state.accounts.find((account) => account.accountId === escrowId);
  if (!escrow) return m6EconomyFail('UNKNOWN_ACCOUNT');
  if (escrow.kind !== 'escrow' || escrow.contractId !== operation.contractId
    || escrow.resourceId !== operation.resourceId) return m6EconomyFail('INVALID_ACCOUNT');
  const destination = resolveM6SettlementAccount(state, operation.destinationAccountId, operation.resourceId);
  if (!destination.ok) return destination;
  const amount = escrow.balance;
  if (destination.account.balance + amount > M6_ECONOMY_MAX_AMOUNT) return m6EconomyFail('ACCOUNT_OVERFLOW');
  let draft = m6WithAccountBalance(state, destination.account.accountId, destination.account.balance + amount);
  draft = { ...draft, accounts: draft.accounts.filter((account) => account.accountId !== escrowId) };
  const appended = appendM6Ledger(draft, monthIndex, [
    {
      monthIndex,
      accountId: escrowId,
      resourceId: operation.resourceId,
      delta: -amount,
      reason: operation.kind,
      counterpartyAccountId: destination.account.accountId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
    {
      monthIndex,
      accountId: destination.account.accountId,
      resourceId: operation.resourceId,
      delta: amount,
      reason: operation.kind,
      counterpartyAccountId: escrowId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return { ok: true, state: appended.state, transfer: null };
}

function applyM6EconomyOperation(
  state: M6EconomyState,
  monthIndex: number,
  operation: M6EconomyOperation,
  commandExecutionIdOverride?: string | null,
): M6EconomyStep {
  const effectiveCommandId = commandExecutionIdOverride !== undefined
    ? commandExecutionIdOverride
    : ('commandExecutionId' in operation ? operation.commandExecutionId : null);
  switch (operation.kind) {
    case 'production':
    case 'consumption':
      return applyM6SimpleBalanceOperation(state, monthIndex, operation, effectiveCommandId);
    case 'transfer_resources':
      return applyM6Transfer(state, monthIndex, operation, effectiveCommandId);
    case 'contract_delivery':
      return applyM6ContractDelivery(state, monthIndex, operation, commandExecutionIdOverride);
    case 'escrow_deposit':
      return applyM6EscrowDeposit(state, monthIndex, operation);
    case 'escrow_payment':
    case 'escrow_refund':
      return applyM6EscrowTerminal(state, monthIndex, operation);
    default:
      return m6EconomyFail('INVALID_STATE');
  }
}

export function applyM6EconomyOperations(input: {
  readonly state: M6EconomyState;
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly operations: readonly M6EconomyOperation[];
  readonly commandExecutionId?: string | null;
}): { readonly ok: true; readonly state: M6EconomyState; readonly transfers: readonly M6EconomyTransferEffect[] }
  | { readonly ok: false; readonly code: M6EconomyFailureCode } {
  if (!input.historyComplete) return m6EconomyFail('BUDGET_HISTORY_INCOMPLETE');
  if (!Number.isSafeInteger(input.monthIndex) || input.monthIndex < 0 || input.monthIndex > MAX_MONTH_INDEX) {
    return m6EconomyFail('INVALID_MONTH');
  }
  if (!Array.isArray(input.operations)) return m6EconomyFail('INVALID_STATE');
  if (!validateM6Economy(input.state)) return m6EconomyFail('INVALID_STATE');
  let draft = structuredClone(input.state) as M6EconomyState;
  const transfers: M6EconomyTransferEffect[] = [];
  for (const operation of input.operations) {
    const result = applyM6EconomyOperation(draft, input.monthIndex, operation, input.commandExecutionId);
    if (!result.ok) return result;
    draft = result.state;
    if (result.transfer !== null) transfers.push(result.transfer);
  }
  if (!validateM6Economy(draft)) return m6EconomyFail('INVALID_STATE');
  return { ok: true, state: draft, transfers };
}

interface M6MonthlySettlementResourceContent {
  readonly resourceId: M6EconomyResourceId;
  readonly productionPerMonth: number;
  readonly consumptionPerMonth: number;
}
interface M6MonthlySettlementContent {
  readonly settlementId: string;
  readonly resources: readonly M6MonthlySettlementResourceContent[];
}

interface M6EconomySettlementSummary {
  readonly settlementId: string;
  readonly resources: readonly {
    readonly resourceId: M6EconomyResourceId;
    readonly produced: number;
    readonly requested: number;
    readonly consumed: number;
    readonly shortfall: number;
    readonly balanceAfter: number;
  }[];
}

export function settleM6EconomyMonth(input: {
  readonly state: M6EconomyState;
  readonly monthIndex: number;
  readonly commandExecutionId: string | null;
  readonly historyComplete: boolean;
  readonly settlements: readonly M6MonthlySettlementContent[];
}): { readonly ok: true; readonly state: M6EconomyState; readonly summaries: readonly M6EconomySettlementSummary[] }
  | { readonly ok: false; readonly code: M6EconomyFailureCode } {
  if (!input.historyComplete) return m6EconomyFail('BUDGET_HISTORY_INCOMPLETE');
  if (!Number.isSafeInteger(input.monthIndex) || input.monthIndex < 1 || input.monthIndex > MAX_MONTH_INDEX) {
    return m6EconomyFail('INVALID_MONTH');
  }
  if (!isValidM6CommandExecutionId(input.commandExecutionId)) return m6EconomyFail('INVALID_COMMAND_EXECUTION_ID');
  if (!validateM6Economy(input.state)) return m6EconomyFail('INVALID_STATE');
  const stateSettlementIds = new Set(input.state.settlements.map((settlement) => settlement.settlementId));
  if (!Array.isArray(input.settlements) || input.settlements.length !== stateSettlementIds.size) {
    return m6EconomyFail('INVALID_SETTLEMENT_CONTENT');
  }
  const bySettlementId = new Map<string, Map<M6EconomyResourceId, M6MonthlySettlementResourceContent>>();
  for (const settlement of input.settlements) {
    if (!settlement || typeof settlement.settlementId !== 'string' || !stateSettlementIds.has(settlement.settlementId)
      || bySettlementId.has(settlement.settlementId) || !Array.isArray(settlement.resources)
      || settlement.resources.length !== M6_SETTLEMENT_RESOURCE_IDS.length) {
      return m6EconomyFail('INVALID_SETTLEMENT_CONTENT');
    }
    const resources = new Map<M6EconomyResourceId, M6MonthlySettlementResourceContent>();
    for (const resource of settlement.resources) {
      if (!resource || !isM6ResourceId(resource.resourceId) || resources.has(resource.resourceId)
        || !isM6EconomyAmount(resource.productionPerMonth) || !isM6EconomyAmount(resource.consumptionPerMonth)) {
        return m6EconomyFail('INVALID_SETTLEMENT_CONTENT');
      }
      if (resource.resourceId === M6_CURRENCY_RESOURCE_ID
        && (resource.productionPerMonth !== 0 || resource.consumptionPerMonth !== 0)) {
        return m6EconomyFail('CURRENCY_PRODUCTION_NOT_ALLOWED');
      }
      resources.set(resource.resourceId, resource);
    }
    if (resources.size !== M6_SETTLEMENT_RESOURCE_IDS.length) return m6EconomyFail('INVALID_SETTLEMENT_CONTENT');
    bySettlementId.set(settlement.settlementId, resources);
  }
  if (bySettlementId.size !== stateSettlementIds.size) return m6EconomyFail('INVALID_SETTLEMENT_CONTENT');

  let draft = structuredClone(input.state) as M6EconomyState;
  const pending: M6LedgerEntryDraft[] = [];
  const summaries: M6EconomySettlementSummary[] = [];
  const orderedSettlementIds = [...stateSettlementIds].sort(compareStableIds);
  const orderedResourceIds = [...M6_SETTLEMENT_RESOURCE_IDS].sort(compareStableIds) as M6EconomyResourceId[];
  for (const settlementId of orderedSettlementIds) {
    const rows: Array<{
      resourceId: M6EconomyResourceId;
      produced: number;
      requested: number;
      consumed: number;
      shortfall: number;
      balanceAfter: number;
    }> = [];
    for (const resourceId of orderedResourceIds) {
      const resource = bySettlementId.get(settlementId)!.get(resourceId)!;
      const accountId = deriveStableId('account', `${settlementId}|${resourceId}`);
      const account = draft.accounts.find((candidate) => candidate.accountId === accountId);
      if (!account || account.kind !== 'settlement') return m6EconomyFail('INVALID_STATE');
      const available = account.balance + resource.productionPerMonth;
      if (available > M6_ECONOMY_MAX_AMOUNT) return m6EconomyFail('ACCOUNT_OVERFLOW');
      const consumed = Math.min(available, resource.consumptionPerMonth);
      const shortfall = resource.consumptionPerMonth - consumed;
      const balanceAfter = available - consumed;
      draft = m6WithAccountBalance(draft, accountId, balanceAfter);
      if (resource.productionPerMonth > 0) {
        pending.push({
          monthIndex: input.monthIndex,
          accountId,
          resourceId,
          delta: resource.productionPerMonth,
          reason: 'production',
          counterpartyAccountId: null,
          contractId: null,
          commandExecutionId: input.commandExecutionId,
        });
      }
      if (consumed > 0) {
        pending.push({
          monthIndex: input.monthIndex,
          accountId,
          resourceId,
          delta: -consumed,
          reason: 'consumption',
          counterpartyAccountId: null,
          contractId: null,
          commandExecutionId: input.commandExecutionId,
        });
      }
      rows.push({
        resourceId,
        produced: resource.productionPerMonth,
        requested: resource.consumptionPerMonth,
        consumed,
        shortfall,
        balanceAfter,
      });
    }
    summaries.push({ settlementId, resources: rows });
  }
  const appended = appendM6Ledger(draft, input.monthIndex, pending, false);
  if (!appended.ok) return appended;
  draft = appended.state;
  const compacted = compactM6Ledger({
    currentMonthIndex: input.monthIndex,
    checkpoint: draft.ledgerCheckpoint,
    entries: draft.ledger,
  });
  if (!compacted.ok) return compacted;
  draft = pruneOrphanM6CheckpointBalances({
    ...draft,
    ledgerCheckpoint: compacted.checkpoint,
    ledger: [...compacted.entries],
  });
  if (!validateM6Economy(draft)) return m6EconomyFail('INVALID_STATE');
  return { ok: true, state: draft, summaries };
}

function checkM6LedgerBudgets(monthIndex: number, monthCount: number, suffixCount: number): boolean {
  return monthCount <= m6LedgerMonthCap(monthIndex)
    && suffixCount <= Math.min(M6_LEDGER_RETENTION_TAIL_CAP, m6LedgerSuffixCap(monthIndex));
}

function cloneFactsForMonth(
  state: M6WorldState,
  facts: Readonly<Record<string, M3ArchivedContractFacts>> | undefined,
): Readonly<Record<string, M3ArchivedContractFacts>> | undefined {
  if (!facts) return undefined;
  return Object.fromEntries(Object.entries(facts).map(([contractId, fact]) => [contractId, {
    ...fact,
    headRevision: state.revision,
  }]));
}

/**
 * Applies one public M5 command against a revision-bound archive budget
 * snapshot. Every producer runs on a cloned draft and either the whole
 * transaction commits or the input reference is returned untouched.
 *
 * `advance` is dispatched through this entry point too: the supplied archive
 * must cover the current month (`targetMonthStatus: 'current'`), and each
 * requested month validates the next month's budget from its own event group
 * before committing. The returned events carry the derived monthly execution
 * ID so replaying the same command sequence always reproduces the same month.
 */
// ---------------------------------------------------------------------------
// M6 content binding and rule projections (shared by commands and monthly)
// ---------------------------------------------------------------------------

function buildM6CivicsContent(registry: ContentRegistry, pack: M6Content): CivicsMonthlyContent {
  const rules = pack.rules();
  const map = registry.m3Map();
  const m1 = registry.m1Content();
  const adjacency = new Map<string, string[]>();
  for (const provinceId of map.provinceIds) adjacency.set(provinceId, []);
  for (const edge of m1?.routeEdges ?? []) {
    if (!adjacency.has(edge.fromLocationId)) adjacency.set(edge.fromLocationId, []);
    if (!adjacency.has(edge.toLocationId)) adjacency.set(edge.toLocationId, []);
    adjacency.get(edge.fromLocationId)!.push(edge.toLocationId);
    adjacency.get(edge.toLocationId)!.push(edge.fromLocationId);
  }
  const provinceAdjacency: Record<string, readonly string[]> = {};
  for (const [provinceId, neighbours] of adjacency) {
    provinceAdjacency[provinceId] = [...new Set(neighbours)].sort(compareStableIds);
  }
  return {
    blueprints: pack.blueprints() as unknown as readonly CivicsInstitutionBlueprintContent[],
    knowledgeEntries: pack.knowledgeEntries() as unknown as readonly CivicsKnowledgeContentEntry[],
    rules: {
      emergenceBP: rules.emergenceBP,
      maxNpcInstitutionFoundingsPerMonth: rules.maxNpcInstitutionFoundingsPerMonth,
      adultAgeMonths: rules.adultAgeMonths,
      blueprintLifecycle: {
        unpaidMonthsToDecline: rules.blueprintLifecycle.unpaidMonthsToDecline,
        vacantMonthsToDissolve: rules.blueprintLifecycle.vacantMonthsToDissolve,
        decliningMonthsToDissolve: rules.blueprintLifecycle.decliningMonthsToDissolve,
      },
      founding: {
        costCurrency: rules.founding.costCurrency,
        costFood: rules.founding.costFood,
        migrants: rules.founding.migrants,
        parentMinPopulation: rules.founding.parentMinPopulation,
        parentMinPopulationAfter: rules.founding.parentMinPopulationAfter,
        maxVillageFoundingsPerMonth: rules.founding.maxVillageFoundingsPerMonth,
        parentCooldownMonths: rules.founding.parentCooldownMonths,
        npcFoundingBP: rules.founding.npcFoundingBP,
        npcParentMinPopulation: rules.founding.npcParentMinPopulation,
        npcParentMinCurrency: rules.founding.npcParentMinCurrency,
        npcParentMinFood: rules.founding.npcParentMinFood,
      },
      villageRates: {
        food: { ...rules.villageRates.food },
        materials: { ...rules.villageRates.materials },
        currency: { ...rules.villageRates.currency },
      },
      legitimacy: { ...rules.legitimacy },
      secession: { ...rules.secession },
      initialNations: rules.initialNations.map((nation) => ({
        nationId: nation.nationId,
        memberSettlementIds: [...nation.memberSettlementIds],
        capitalSettlementId: nation.capitalSettlementId,
        rulingClanId: nation.rulingClanId,
        legitimacyBP: nation.legitimacyBP,
      })),
      war: {
        declaration: { ...rules.war.declaration },
        supply: { ...rules.war.supply },
        strength: { ...rules.war.strength },
        campaign: { ...rules.war.campaign },
        casualties: { ...rules.war.casualties },
        peace: { ...rules.war.peace },
      },
      research: {
        minScholarSkillXP: rules.research.minScholarSkillXP,
        skillXpDivisor: rules.research.skillXpDivisor,
        pointsBase: rules.research.pointsBase,
        pointsMaxPerScholarPerMonth: rules.research.pointsMaxPerScholarPerMonth,
        breakthroughBaseBP: rules.research.breakthroughBaseBP,
        breakthroughStepBP: rules.research.breakthroughStepBP,
        breakthroughMaxBP: rules.research.breakthroughMaxBP,
        stallCancelMonths: rules.research.stallCancelMonths,
        academyTransmissionIntervalMonths: rules.research.academyTransmissionIntervalMonths,
        academyTransmissionKnowledgePerCycle: rules.research.academyTransmissionKnowledgePerCycle,
        archiveCapacityBase: rules.research.archiveCapacityBase,
        archiveCapacityWithSealingLore: rules.research.archiveCapacityWithSealingLore,
      },
    },
    limits: {
      maxInstitutions: M6_MAX_INSTITUTIONS,
      maxKnowledgeCarriers: M6_MAX_KNOWLEDGE_CARRIERS,
      maxResearchProjects: M6_MAX_RESEARCH_PROJECTS,
      maxWars: M6_MAX_WARS,
      maxTruces: M6_MAX_TRUCES,
      maxVillages: M6_MAX_VILLAGES,
      maxSettlements: M6_MAX_SETTLEMENTS,
      maxSettlementsPerProvince: M6_MAX_SETTLEMENTS_PER_PROVINCE,
      provinces: map.provinceIds,
      provinceAdjacency,
    },
  };
}

function buildM6VillageRules(content: CivicsMonthlyContent): VillageFoundingRules {
  return {
    adultAgeMonths: content.rules.adultAgeMonths,
    ...content.rules.founding,
    maxVillages: content.limits.maxVillages,
    maxSettlements: content.limits.maxSettlements,
    maxSettlementsPerProvince: content.limits.maxSettlementsPerProvince,
    villageRates: content.rules.villageRates,
    resourceIds: {
      food: M6_RESOURCE_IDS[0],
      materials: M6_RESOURCE_IDS[1],
      currency: M6_RESOURCE_IDS[2],
    },
  };
}

function buildM6InstitutionRules(content: CivicsMonthlyContent): CivicsInstitutionRuleConfig {
  return {
    emergenceBP: content.rules.emergenceBP,
    maxNpcInstitutionFoundingsPerMonth: content.rules.maxNpcInstitutionFoundingsPerMonth,
    adultAgeMonths: content.rules.adultAgeMonths,
    maxInstitutions: content.limits.maxInstitutions,
    ...content.rules.blueprintLifecycle,
  };
}

function buildM6KnowledgeRules(content: CivicsMonthlyContent): CivicsKnowledgeRuleConfig {
  return {
    ...content.rules.research,
    maxKnowledgeCarriers: content.limits.maxKnowledgeCarriers,
    maxResearchProjects: content.limits.maxResearchProjects,
    probabilityScaleBP: 10_000,
  };
}

function buildM6WarRules(content: CivicsMonthlyContent): WarRules {
  return {
    ...content.rules.war,
    legitimacy: content.rules.legitimacy,
    maxWars: content.limits.maxWars,
    maxTruces: content.limits.maxTruces,
  };
}

function m6SkillXPOf(character: M6WorldState['characters'][number]): number {
  const skills = character.skills as unknown as Record<string, { readonly xp?: number } | undefined>;
  return ['taijutsu', 'ninjutsu', 'genjutsu']
    .reduce((total, skillId) => total + (skills[skillId]?.xp ?? 0), 0);
}

function m6MonthlyCharacters(state: M6WorldState): CivicsMonthlyCharacter[] {
  return state.characters.map((character) => ({
    characterId: character.characterId,
    alive: character.status === 'living',
    ageMonths: character.ageMonths,
    locationId: character.locationId,
    imprisoned: Boolean(state.healthByCharacterId[character.characterId]?.captivity),
    skillXP: m6SkillXPOf(character),
  }));
}

function m6KnowledgeCharacters(state: M6WorldState): CivicsKnowledgeCharacterProjection[] {
  return state.characters.map((character) => ({
    characterId: character.characterId,
    alive: character.status === 'living',
    skillXP: m6SkillXPOf(character),
  }));
}

function m6AccountsProjection(state: M6WorldState): CivicsAccountProjection[] {
  const result: CivicsAccountProjection[] = [];
  for (const account of state.economy.accounts) {
    if (account.kind !== 'settlement') continue;
    result.push({
      settlementId: account.settlementId,
      resourceId: account.resourceId as CivicsAccountProjection['resourceId'],
      balance: account.balance,
    });
  }
  return result.sort((left, right) =>
    compareStableIds(left.settlementId, right.settlementId)
    || compareStableIds(left.resourceId, right.resourceId));
}

function buildM6VillageContext(state: M6WorldState, content: CivicsMonthlyContent): VillageFoundingContext {
  return {
    monthIndex: state.clock.monthIndex,
    provinces: content.limits.provinces,
    provinceAdjacency: content.limits.provinceAdjacency,
    settlements: state.economy.settlements.map((settlement) => ({
      settlementId: settlement.settlementId,
      provinceId: settlement.provinceId,
      population: settlement.population,
    })),
    accounts: state.economy.accounts.map((account) => account.kind === 'settlement'
      ? {
        kind: 'settlement' as const,
        accountId: account.accountId,
        settlementId: account.settlementId,
        resourceId: account.resourceId,
        balance: account.balance,
      }
      : {
        kind: 'escrow' as const,
        accountId: account.accountId,
        contractId: account.contractId,
        resourceId: account.resourceId,
        balance: account.balance,
      }),
    offices: state.politics.offices.map((office) => ({
      officeId: office.officeId,
      settlementId: office.settlementId,
      holderId: office.holderId,
      mutuallyExclusiveGroupId: office.mutuallyExclusiveGroupId,
    })),
    delegations: state.politics.delegations.map((delegation) => ({
      officeId: delegation.officeId,
      grantorId: delegation.grantorId,
      delegateId: delegation.delegateId,
      permissions: [...delegation.permissions],
      expiresMonthIndex: delegation.expiresMonthIndex,
    })),
    clanMemberships: state.politics.clanMemberships.map((membership) => ({
      clanId: membership.clanId,
      characterId: membership.characterId,
      status: membership.status,
    })),
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
      locationId: character.locationId,
    })),
    nations: state.civics.nations.map((nation) => ({
      nationId: nation.nationId,
      memberSettlementIds: [...nation.memberSettlementIds],
    })),
    civics: {
      villages: state.civics.villages.map((village) => ({ ...village })),
      lastVillageFoundedMonthIndex: state.civics.lastVillageFoundedMonthIndex,
      parentCooldowns: state.civics.parentCooldowns.map((entry) => ({ ...entry })),
    },
    rules: buildM6VillageRules(content),
  };
}

function buildM6InstitutionBase(state: M6WorldState, content: CivicsMonthlyContent): {
  readonly institutions: CivicsMonthlyInput['civics']['institutions'];
  readonly nextInstitutionSerial: number;
  readonly blueprints: readonly CivicsInstitutionBlueprintContent[];
  readonly knowledge: CivicsMonthlyInput['civics']['knowledge'];
  readonly settlements: readonly { settlementId: string; provinceId: string; nationId: string }[];
  readonly nations: readonly CivicsNationProjection[];
  readonly characters: readonly CivicsCharacterProjection[];
  readonly officeHolders: readonly { settlementId: string; holderCharacterId: string | null }[];
  readonly accounts: readonly CivicsAccountProjection[];
  readonly rules: CivicsInstitutionRuleConfig;
  readonly controlledCharacterId: string | null;
} {
  const nationMap = new Map<string, string>();
  for (const nation of state.civics.nations) {
    for (const settlementId of nation.memberSettlementIds) nationMap.set(settlementId, nation.nationId);
  }
  return {
    institutions: state.civics.institutions.map((institution) => ({ ...institution, roles: { ...institution.roles } })),
    nextInstitutionSerial: state.civics.nextInstitutionSerial,
    blueprints: content.blueprints,
    knowledge: state.civics.knowledge.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] })),
    settlements: state.economy.settlements.map((settlement) => ({
      settlementId: settlement.settlementId,
      provinceId: settlement.provinceId,
      nationId: nationMap.get(settlement.settlementId) ?? '',
    })),
    nations: state.civics.nations.map((nation) => ({
      nationId: nation.nationId,
      capitalSettlementId: nation.capitalSettlementId,
      legitimacyBP: nation.legitimacyBP,
      atWar: state.civics.wars.some((war) =>
        war.aggressorNationId === nation.nationId || war.defenderNationId === nation.nationId),
    })),
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      alive: character.status === 'living',
      ageMonths: character.ageMonths,
      locationId: character.locationId,
      imprisoned: Boolean(state.healthByCharacterId[character.characterId]?.captivity),
    })),
    officeHolders: state.politics.offices.map((office) => ({
      settlementId: office.settlementId,
      holderCharacterId: office.holderId,
    })),
    accounts: m6AccountsProjection(state),
    rules: buildM6InstitutionRules(content),
    controlledCharacterId: state.politics.controlledCharacterId === null
      ? null
      : String(state.politics.controlledCharacterId),
  };
}

function buildM6WarProjection(state: M6WorldState, content: CivicsMonthlyContent): WarStateProjection {
  const settlementAuthorityClanById: Record<string, string | null> = {};
  for (const settlement of state.economy.settlements) {
    const officeId = state.politics.settlementAuthorityById[settlement.settlementId];
    const office = state.politics.offices.find((candidate) => candidate.officeId === officeId);
    const holderId = office?.holderId ?? null;
    if (holderId === null) {
      settlementAuthorityClanById[settlement.settlementId] = null;
      continue;
    }
    const activeClanIds = state.politics.clanMemberships
      .filter((membership) => membership.characterId === holderId && membership.status === 'active')
      .map((membership) => membership.clanId)
      .sort(compareStableIds);
    settlementAuthorityClanById[settlement.settlementId] = activeClanIds[0] ?? null;
  }
  return {
    monthIndex: state.clock.monthIndex,
    nations: state.civics.nations.map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] })),
    wars: state.civics.wars.map((war) => ({ ...war, cost: { ...war.cost } })),
    truces: state.civics.truces.map((truce) => ({ ...truce })),
    nextWarSerial: state.civics.nextWarSerial,
    casualtiesTotal: state.civics.casualtiesTotal,
    institutions: state.civics.institutions.map((institution) => ({ ...institution, roles: { ...institution.roles } })),
    knowledge: state.civics.knowledge.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] })),
    settlements: state.economy.settlements.map((settlement) => ({
      settlementId: settlement.settlementId,
      provinceId: settlement.provinceId,
      population: settlement.population,
    })),
    accounts: m6AccountsProjection(state).map((account) => ({
      settlementId: account.settlementId,
      resourceId: account.resourceId,
      balance: account.balance,
    })),
    clans: state.politics.clans.map((clan) => ({
      clanId: clan.clanId,
      leaderCharacterId: clan.leaderCharacterId,
    })),
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
    })),
    provinceAdjacency: content.limits.provinceAdjacency,
    settlementAuthorityClanById,
  };
}

function mapInstitutionRejectionToEngine(code: string): M6RejectionCode {
  switch (code) {
    case 'BLUEPRINT_LOCKED':
    case 'INSTITUTION_CAP':
    case 'INSTITUTION_EXISTS':
    case 'INSUFFICIENT_STOCK':
    case 'OFFICE_PERMISSION_DENIED':
    case 'INVALID_COMMAND':
    case 'INVARIANT_VIOLATION':
      return code;
    case 'FOUNDER_UNAUTHORIZED':
      return 'OFFICE_PERMISSION_DENIED';
    default:
      return 'INVALID_COMMAND';
  }
}

function m6EconomyFailureToCommandCode(code: M6EconomyFailureCode): M6RejectionCode {
  if (code === 'BUDGET_HISTORY_INCOMPLETE' || code === 'LEDGER_MONTH_BUDGET_EXCEEDED') return code;
  if (code === 'INVALID_STATE') return 'INVARIANT_VIOLATION';
  if (code === 'INSUFFICIENT_RESOURCES') return 'INSUFFICIENT_STOCK';
  return 'INVALID_COMMAND';
}

function institutionDraftForCommand(draft: CivicsInstitutionEventDraft): M6EventDraft {
  if (draft.type === 'institution_founded') {
    return {
      type: draft.type,
      budgetClass: 'public_command',
      participants: [
        { kind: 'character', id: draft.payload.founderCharacterId },
        { kind: 'institution', id: draft.payload.institutionId },
        { kind: 'settlement', id: draft.payload.settlementId },
      ],
      payload: draft.payload,
    };
  }
  if (draft.type === 'institution_role_changed') {
    return {
      type: draft.type,
      budgetClass: 'public_command',
      participants: [
        { kind: 'institution', id: draft.payload.institutionId },
        ...(draft.payload.previousHolderId === null ? [] : [{ kind: 'character', id: draft.payload.previousHolderId }]),
        ...(draft.payload.holderId === null ? [] : [{ kind: 'character', id: draft.payload.holderId }]),
      ],
      payload: draft.payload,
    };
  }
  return {
    type: draft.type,
    budgetClass: 'public_command',
    participants: [{ kind: 'institution', id: draft.payload.institutionId }],
    payload: draft.payload,
  };
}

function knowledgeDraftForCommand(draft: CivicsKnowledgeEventDraft): M6EventDraft {
  if (draft.type === 'research_started') {
    return {
      type: draft.type,
      budgetClass: 'public_command',
      participants: [
        { kind: 'project', id: draft.payload.projectId },
        { kind: 'institution', id: draft.payload.institutionId },
        { kind: 'knowledge', id: draft.payload.knowledgeId },
        ...draft.payload.scholarIds.map((id) => ({ kind: 'character', id })),
      ],
      payload: draft.payload,
    };
  }
  if (draft.type === 'research_cancelled') {
    return {
      type: draft.type,
      budgetClass: 'public_command',
      participants: [{ kind: 'project', id: draft.payload.projectId }],
      payload: draft.payload,
    };
  }
  if (draft.type === 'knowledge_invented') {
    return {
      type: draft.type,
      budgetClass: 'public_command',
      participants: [
        { kind: 'knowledge', id: draft.payload.knowledgeId },
        ...(draft.payload.inventorId === null ? [] : [{ kind: 'character', id: draft.payload.inventorId }]),
        ...(draft.payload.projectId === null ? [] : [{ kind: 'project', id: draft.payload.projectId }]),
        ...draft.payload.carrierIds.map((id) => ({ kind: 'character', id })),
      ],
      payload: draft.payload,
    };
  }
  if (draft.type === 'knowledge_transmitted') {
    return {
      type: draft.type,
      budgetClass: 'public_command',
      participants: [
        { kind: 'knowledge', id: draft.payload.knowledgeId },
        { kind: 'character', id: draft.payload.learnerId },
        ...(draft.payload.teacherId === null ? [] : [{ kind: 'character', id: draft.payload.teacherId }]),
      ],
      payload: draft.payload,
    };
  }
  return {
    type: draft.type,
    budgetClass: 'public_command',
    participants: [{ kind: 'knowledge', id: draft.payload.knowledgeId }],
    payload: draft.payload,
  };
}

function warDraftForCommand(draft: WarEventDraft, budgetClass: M6BudgetClass): M6EventDraft {
  return {
    type: draft.type,
    budgetClass,
    participants: draft.participants.map((participant) => ({ kind: participant.kind, id: participant.id })),
    payload: draft.payload,
    ...(draft.causalRefs === undefined ? {} : { causalRefs: draft.causalRefs }),
  };
}

export function executeM6Command(
  state: M6WorldState,
  input: unknown,
  archive: M6ArchiveBudgetContext,
): M6CommandOutcome {
  const inputCommandId = commandIdOf(input);
  const parsed = m6CommandSchema.safeParse(input);
  if (!parsed.success) return rejectM6(state, inputCommandId, 'INVALID_COMMAND', formatIssues(parsed.error.issues));
  const command: M6PublicCommand = parsed.data;
  const fingerprint = m6CommandFingerprint(command);

  const existing = state.commandLog.find((entry) => entry.commandId === command.commandId);
  if (existing) {
    return existing.fingerprint === fingerprint
      ? {
        result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
        state,
      }
      : rejectM6(state, command.commandId, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
  }
  if (command.expectedRevision !== state.revision) {
    return rejectM6(state, command.commandId, 'STALE_REVISION', `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`);
  }
  const controlledCharacterId = state.politics.controlledCharacterId;
  const controlledCharacter = controlledCharacterId === null
    ? undefined
    : state.characters.find((character) => character.characterId === controlledCharacterId);
  if (controlledCharacterId === null || command.actorId !== controlledCharacterId
    || controlledCharacter?.status !== 'living') {
    return rejectM6(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The command envelope is not authorized by the controlled character');
  }
  if (actingCharacterIdOf(command) !== command.actorId) {
    return rejectM6(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The acting character must be the command actor');
  }

  const registry = findContentRegistry(state.content.hash);
  if (!registry) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M5 simulation content is unavailable');
  let m5Pack: M5Content;
  let m4Pack: M4Content;
  let m6Pack: M6Content;
  try {
    m5Pack = m5Content(registry);
    m4Pack = m4Content(registry);
    m6Pack = m6Content(registry);
  } catch (error) {
    return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M6 content');
  }
  const m1 = registry.m1Content();
  const officeProvinceById = officeProvinceOverlay(state, m4Pack);
  const overlayKey = officeProvinceOverlayKey(officeProvinceById);
  const schema = createM6WorldStateSchema(officeProvinceById);
  const validState = schema.safeParse(state);
  if (!validState.success) {
    return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(validState.error.issues));
  }
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== state.clock.monthIndex
    || archive.budget.targetMonthStatus !== 'current') {
    return rejectM6(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'Archive budget context is stale or does not cover the current month');
  }
  if (archive.budget.retainedLedgerSuffixCount !== state.economy.ledger.length
    || archive.budget.ledgerEntryCount !== state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length) {
    return rejectM6(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'Archive ledger counts do not match the supplied state');
  }

  if (command.kind === 'advance') {
    let current = state;
    // Call-scoped validation skip: this top-level command already validated
    // `state` above, and every month of this loop validates its own draft
    // before commit. Nothing survives past this command.
    const validatedStateOverlays: ScopedValidatedStateOverlays = new WeakMap();
    validatedStateOverlays.set(state, overlayKey);
    const allEvents: M6ArchiveEvent[] = [];
    let interrupted: { readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED'; readonly eventId: string } | null = null;
    let completedMonths = 0;
    for (let month = 0; month < command.payload.months; month += 1) {
      const monthIndex = current.clock.monthIndex + 1;
      const nextFacts = cloneFactsForMonth(current, archive.contractFactsById);
      const monthArchive: M6ArchiveBudgetContext = {
        worldId: current.worldId,
        headRevision: current.revision,
        ...(nextFacts === undefined ? {} : { contractFactsById: nextFacts }),
        budget: {
          monthIndex,
          targetMonthStatus: 'next',
          unclassifiedLegacyEvents: 0,
          emissions: [],
          activeContractIdsAtMonthEntry: current.contracts.map((contract) => contract.contractId).sort(compareStableIds),
          ledgerEntryCount: 0,
          retainedLedgerSuffixCount: current.economy.ledger
            .filter((entry) => entry.monthIndex >= monthIndex - 1).length,
        },
      };
      const outcome = advanceM6MonthInternal({
        state: current,
        archive: monthArchive,
        interruptionPolicy: command.payload.interruptionPolicy,
      }, validatedStateOverlays);
      if (outcome.result.status === 'rejected') {
        return rejectM6(state, command.commandId, outcome.result.code, outcome.result.message);
      }
      allEvents.push(...(outcome.result.events as M6ArchiveEvent[]));
      current = outcome.state;
      completedMonths += 1;
      if (outcome.result.status === 'interrupted') {
        interrupted = { pauseReason: outcome.result.pauseReason, eventId: outcome.result.eventId };
        break;
      }
    }
    if (allEvents.length > M6_COMMAND_EVENT_CAPS.advance) {
      return rejectM6(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED', 'The advance result exceeds its event cap');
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
      return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M5 state');
    }
    const rawResult = interrupted === null
      ? {
        status: 'applied' as const,
        commandId: command.commandId,
        revision: draft.revision,
        duplicate: false as const,
        events: allEvents,
      }
      : {
        status: 'interrupted' as const,
        commandId: command.commandId,
        revision: draft.revision,
        duplicate: false as const,
        events: allEvents,
        pauseReason: interrupted.pauseReason,
        eventId: interrupted.eventId,
      };
    return { result: rawResult as unknown as M6CommandResult, state: draft };
  }

  const m3State = state as unknown as M3WorldState;
  const monthIndex = state.clock.monthIndex;
  let politics: M6WorldState['politics'] = state.politics;
  let economy: M6WorldState['economy'] = state.economy;
  let contracts: M6WorldState['contracts'] = state.contracts;
  let characters: M6WorldState['characters'] = state.characters;
  let goals: M6WorldState['goals'] = state.goals;
  let activities: M6WorldState['activities'] = state.activities;
  let healthByCharacterId: M6WorldState['healthByCharacterId'] = state.healthByCharacterId;
  let rng: M6WorldState['rng'] = state.rng;
  let healthChanged = false;
  let rngChanged = false;
  let eventDrafts: M6EventDraft[] = [];
  let combatOperations: CombatOperations | null = null;
  let combatDeaths: readonly DeathRecord[] = [];
  let combatDeathEventIds = new Map<string, string>();
  let birthPlan: BirthPlan | null = null;
  let actionOperations: readonly M5ActionOperation[] = [];
  let stagedSandbox: M6WorldState['sandbox'] | null = null;
  let stagedFocus: ActorId | null | undefined;
  let combatFocusChange: { readonly previousId: string; readonly currentId: string | null } | null = null;
  let civics: M6WorldState['civics'] = state.civics;

  if (command.kind === 'create_contract') {
    const created = createContract({
      state: m3State,
      commandId: command.commandId,
      commandExecutionId: command.commandId,
      actingCharacterId: command.payload.actingCharacterId,
      issuerAccountId: command.payload.issuerAccountId,
      objective: command.payload.objective,
      deadlineMonthIndex: command.payload.deadlineMonthIndex,
      monthIndex,
      rewardResourceId: command.payload.rewardResourceId,
      rewardQuantity: command.payload.rewardQuantity,
    });
    if (!created.ok) {
      const code: M6RejectionCode = created.code === 'ACTIVE_CONTRACT_CAP'
        || created.code === 'OFFICE_PERMISSION_DENIED'
        || created.code === 'CONTROLLED_ACTOR_MISMATCH'
        ? created.code
        : 'INVALID_COMMAND';
      return rejectM6(state, command.commandId, code, `Contract creation rejected: ${created.code}`);
    }
    const issuerAccount = state.economy.accounts.find((account) => account.accountId === created.contract.issuerAccountId)!;
    const escrow = applyM6EconomyOperations({
      state: economy,
      monthIndex,
      historyComplete: true,
      operations: [created.economyOperation],
    });
    if (!escrow.ok) {
      const code: M6RejectionCode = escrow.code === 'BUDGET_HISTORY_INCOMPLETE' || escrow.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? escrow.code
        : escrow.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
      return rejectM6(state, command.commandId, code, `Economy rejected contract escrow: ${escrow.code}`);
    }
    economy = escrow.state as unknown as M6WorldState['economy'];
    contracts = [...state.contracts, created.contract];
    eventDrafts = [{
      type: created.event.type,
      budgetClass: 'public_command',
      participants: contractCreatedEventParticipants(created.contract, issuerAccount, state.economy.accounts),
      payload: created.event.payload,
    }];
  } else if (command.kind === 'accept_contract') {
    const contract = state.contracts.find((candidate) => candidate.contractId === command.payload.contractId);
    if (!contract) return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'The contract is not active');
    const recipient = state.characters.find((character) => character.characterId === command.payload.actingCharacterId);
    const authority = derivePoliticsAuthority({
      politics: state.politics,
      characters: state.characters,
      characterId: command.payload.actingCharacterId,
      monthIndex,
    });
    const authorizedRewardAccountIds = state.economy.accounts
      .filter((account) => account.kind === 'settlement'
        && account.resourceId === contract.rewardResourceId
        && authority.permissions.includes(`account.spend:${account.settlementId}`))
      .map((account) => account.accountId);
    const accepted = acceptContract({
      contract,
      recipientCharacterId: command.payload.actingCharacterId,
      authorizedRewardAccountIds,
      recipientGoalCount: recipient?.goalIds.length ?? 0,
      recipientLocationId: recipient?.locationId ?? '',
    });
    if (!accepted.ok) {
      const code: M6RejectionCode = accepted.code === 'GOAL_CAPACITY' || accepted.code === 'NO_REWARD_ACCOUNT'
        ? accepted.code
        : 'INVALID_COMMAND';
      return rejectM6(state, command.commandId, code, `Contract acceptance rejected: ${accepted.code}`);
    }
    const routeContent = accepted.atTarget ? m1 : null;
    if (accepted.atTarget && !routeContent) {
      return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M1 goal content is unavailable');
    }
    const contractFacts = accepted.atTarget ? archive.contractFactsById?.[contract.contractId] : null;
    if (accepted.atTarget && !contractFacts) {
      return rejectM6(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'The archive did not provide this contract terminal projection');
    }
    contracts = state.contracts.map((candidate) => candidate.contractId === contract.contractId ? accepted.contract : candidate);
    if (accepted.goalRequest) {
      if (!recipient) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Accepted contract recipient is missing');
      const goalId = deriveStableId('goal', `${recipient.characterId}|${contract.contractId}`);
      goals = [...state.goals, {
        goalId,
        templateGoalId: contract.contractId,
        actorId: recipient.characterId,
        kind: 'reach_province' as const,
        targetProvinceId: accepted.goalRequest.targetProvinceId,
        contractId: contract.contractId,
        status: 'open' as const,
        cycleIndex: 0,
        progress: 0,
        createdMonthIndex: monthIndex,
        waitMonths: 0,
      }];
      characters = state.characters.map((character) => character.characterId === recipient.characterId
        ? { ...character, goalIds: [...character.goalIds, goalId].sort(compareStableIds) }
        : character);
    }
    const rewardAccount = state.economy.accounts.find((account) => account.accountId === accepted.contract.recipientRewardAccountId)!;
    eventDrafts = [{
      type: 'contract_accepted',
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: command.payload.actingCharacterId },
        { kind: 'contract', id: contract.contractId },
        { kind: 'account', id: rewardAccount.accountId },
        ...(rewardAccount.kind === 'settlement' ? [{ kind: 'settlement' as const, id: rewardAccount.settlementId }] : []),
        ...(accepted.goalRequest ? [{ kind: 'province' as const, id: accepted.goalRequest.targetProvinceId }] : []),
      ),
      payload: {
        contractId: contract.contractId,
        recipientCharacterId: command.payload.actingCharacterId,
        rewardAccountId: accepted.contract.recipientRewardAccountId,
      },
    }];
    if (accepted.atTarget && accepted.goalRequest && recipient && routeContent && contractFacts) {
      const stagedRecipient = characters.find((character) => character.characterId === recipient.characterId);
      const boundGoal = goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId);
      if (!stagedRecipient || !boundGoal || boundGoal.kind !== 'reach_province') {
        return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'At-target contract goal was not staged');
      }
      completeM3BoundGoal(
        stagedRecipient as unknown as Character,
        boundGoal as unknown as Parameters<typeof completeM3BoundGoal>[1],
      );
      const terminal = settleContract({
        contract: accepted.contract,
        outcome: 'completed',
        monthIndex,
        expectedRevision: state.revision,
        archiveFacts: contractFacts,
        goalAlreadyCompleted: true,
      });
      if (!terminal.ok) {
        const code: M6RejectionCode = terminal.code === 'CONTRACT_ALREADY_TERMINAL'
          ? terminal.code
          : terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE'
            : 'INVALID_COMMAND';
        return rejectM6(state, command.commandId, code, `At-target contract settlement rejected: ${terminal.code}`);
      }
      const paid = applyM6EconomyOperations({
        state: economy,
        monthIndex,
        historyComplete: true,
        operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: command.commandId }],
      });
      if (!paid.ok) {
        const code: M6RejectionCode = paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? paid.code
          : paid.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
        return rejectM6(state, command.commandId, code, `Economy rejected at-target settlement: ${paid.code}`);
      }
      economy = paid.state as unknown as M6WorldState['economy'];
      contracts = state.contracts.filter((candidate) => candidate.contractId !== contract.contractId);
      eventDrafts.push(
        {
          type: 'contract_completed',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'character', id: recipient.characterId },
            { kind: 'contract', id: contract.contractId },
            { kind: 'account', id: terminal.settlement.sourceAccountId },
            { kind: 'account', id: terminal.settlement.destinationAccountId },
          ),
          payload: {
            contractId: contract.contractId,
            outcome: 'completed',
            settledAmount: terminal.settlement.amount,
            settledResourceId: terminal.settlement.resourceId,
            issuerAccountId: contract.issuerAccountId,
            recipientCharacterId: recipient.characterId,
            recipientAccountId: accepted.contract.recipientRewardAccountId,
          },
        },
        {
          type: 'contract_settled',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'contract', id: contract.contractId },
            { kind: 'account', id: terminal.settlement.sourceAccountId },
            { kind: 'account', id: terminal.settlement.destinationAccountId },
          ),
          payload: {
            contractId: contract.contractId,
            outcome: 'completed',
            amount: terminal.settlement.amount,
            resourceId: terminal.settlement.resourceId,
            sourceAccountId: terminal.settlement.sourceAccountId,
            destinationAccountId: terminal.settlement.destinationAccountId,
          },
        },
      );
    }
  } else if (command.kind === 'start_travel') {
    const contract = state.contracts.find((candidate) => candidate.contractId === command.payload.contractId);
    const actor = state.characters.find((character) => character.characterId === command.payload.actingCharacterId);
    const goal = state.goals.find((candidate) => 'contractId' in candidate
      && candidate.contractId === command.payload.contractId && candidate.status === 'open');
    if (!contract || !actor || !m1) {
      return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'The accepted travel contract or pinned route content is unavailable');
    }
    const started = startContractTravel({
      contract,
      actingCharacterId: command.payload.actingCharacterId,
      character: actor as unknown as Character,
      goal: goal ?? null,
      routeEdges: m1.routeEdges,
      monthIndex,
    });
    if (!started.ok) return rejectM6(state, command.commandId, 'INVALID_COMMAND', `Contract travel rejected: ${started.code}`);
    const request = started.activityRequest;
    const activityId = deriveStableId('activity', `${request.actorId}|${request.contractId}`);
    const firstEdge = m1.routeEdges.find((edge) => edge.edgeId === request.edgeIds[0]);
    if (!firstEdge) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Contract route has no first edge');
    activities = [...state.activities, {
      activityId,
      actorId: request.actorId,
      goalId: request.goalId,
      targetId: request.targetProvinceId,
      startMonthIndex: monthIndex,
      durationMonths: request.durationMonths,
      remainingMonths: request.durationMonths,
      progress: 0,
      status: 'active' as const,
      outcome: null,
      interruptionPolicy: 'contract_terminal' as const,
      resourceReservations: [],
      kind: 'travel' as const,
      edgeIds: [...request.edgeIds],
      currentLegIndex: 0,
      currentLegRemaining: firstEdge.durationMonths,
      contractId: request.contractId,
    } as unknown as M6WorldState['activities'][number]];
    characters = state.characters.map((character) => character.characterId === actor.characterId
      ? { ...character, activeActivityId: activityId }
      : character);
    eventDrafts = [{
      type: 'activity_started',
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: actor.characterId },
        { kind: 'contract', id: request.contractId },
        { kind: 'province', id: request.targetProvinceId },
      ),
      payload: {
        characterId: actor.characterId,
        goalId: request.goalId,
        activityId,
        kind: 'travel',
        targetId: request.targetProvinceId,
      },
    }];
  } else if (command.kind === 'cancel_contract') {
    const contract = state.contracts.find((candidate) => candidate.contractId === command.payload.contractId);
    if (!contract) return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'The contract is not active');
    const contractFacts = archive.contractFactsById?.[command.payload.contractId];
    if (!contractFacts) {
      return rejectM6(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'The archive did not provide this contract terminal projection');
    }
    const boundActivity = state.activities.find((activity) => 'contractId' in activity
      && activity.contractId === command.payload.contractId);
    const boundGoal = state.goals.find((goal) => 'contractId' in goal && goal.contractId === command.payload.contractId);
    const cancelled = cancelContract({
      contract,
      actingCharacterId: command.payload.actingCharacterId,
      monthIndex,
      expectedRevision: state.revision,
      archiveFacts: contractFacts,
      boundActivity: boundActivity ? {
        activityId: boundActivity.activityId,
        actorId: boundActivity.actorId,
        contractId: command.payload.contractId,
      } : null,
    });
    if (!cancelled.ok) {
      const code: M6RejectionCode = cancelled.code === 'CONTRACT_ALREADY_TERMINAL'
        ? cancelled.code
        : cancelled.code === 'STALE_ARCHIVE_FACTS' || cancelled.code === 'ARCHIVE_FACTS_REQUIRED'
          ? 'BUDGET_HISTORY_INCOMPLETE'
          : 'INVALID_COMMAND';
      return rejectM6(state, command.commandId, code, `Contract cancellation rejected: ${cancelled.code}`);
    }
    const refunded = applyM6EconomyOperations({
      state: state.economy,
      monthIndex,
      historyComplete: true,
      operations: [{ ...cancelled.settlement.economyOperation, commandExecutionId: command.commandId }],
    });
    if (!refunded.ok) {
      const code: M6RejectionCode = refunded.code === 'BUDGET_HISTORY_INCOMPLETE' || refunded.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? refunded.code
        : refunded.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
      return rejectM6(state, command.commandId, code, `Economy rejected contract refund: ${refunded.code}`);
    }
    economy = refunded.state as unknown as M6WorldState['economy'];
    contracts = state.contracts.filter((candidate) => candidate.contractId !== command.payload.contractId);
    if (cancelled.goalRequest) {
      goals = state.goals.map((goal) => 'contractId' in goal && goal.contractId === command.payload.contractId
        ? { ...goal, status: 'cancelled' as const }
        : goal);
      characters = state.characters.map((character) => character.characterId === cancelled.goalRequest!.actorId
        ? { ...character, goalIds: character.goalIds.filter((goalId) => goalId !== boundGoal?.goalId) }
        : character);
    }
    if (cancelled.activityInterruption) {
      activities = state.activities.filter((activity) => activity.activityId !== cancelled.activityInterruption!.activityId);
      characters = characters.map((character) => character.characterId === cancelled.activityInterruption!.actorId
        ? { ...character, activeActivityId: null }
        : character);
    }
    const eventPayload = cancelled.event.payload;
    eventDrafts = [
      ...(cancelled.activityInterruption ? [{
        type: 'activity_interrupted',
        budgetClass: 'public_command' as const,
        participants: politicsParticipants(
          { kind: 'character' as const, id: cancelled.activityInterruption.actorId },
          { kind: 'contract' as const, id: command.payload.contractId },
        ),
        payload: {
          activityId: cancelled.activityInterruption.activityId,
          actorId: cancelled.activityInterruption.actorId,
          reason: cancelled.activityInterruption.reason,
          contractId: command.payload.contractId,
        },
      }] : []),
      {
        type: cancelled.event.type,
        budgetClass: 'public_command',
        participants: politicsParticipants(
          { kind: 'character', id: eventPayload.cancelledByCharacterId },
          { kind: 'character', id: contract.issuerCharacterId },
          ...(eventPayload.recipientCharacterId === null ? [] : [{ kind: 'character' as const, id: eventPayload.recipientCharacterId }]),
          { kind: 'contract', id: command.payload.contractId },
          { kind: 'account', id: eventPayload.issuerAccountId },
          ...(eventPayload.recipientAccountId === null ? [] : [{ kind: 'account' as const, id: eventPayload.recipientAccountId }]),
        ),
        payload: eventPayload,
      },
      {
        type: 'contract_settled',
        budgetClass: 'public_command',
        participants: politicsParticipants(
          { kind: 'contract', id: command.payload.contractId },
          { kind: 'account', id: cancelled.settlement.sourceAccountId },
          { kind: 'account', id: cancelled.settlement.destinationAccountId },
        ),
        payload: {
          contractId: command.payload.contractId,
          outcome: 'cancelled',
          amount: cancelled.settlement.amount,
          resourceId: cancelled.settlement.resourceId,
          sourceAccountId: cancelled.settlement.sourceAccountId,
          destinationAccountId: cancelled.settlement.destinationAccountId,
        },
      },
    ];
  } else if (command.kind === 'set_delegation') {
    const transition = setM6Delegation({
      politics: state.politics,
      characters: state.characters,
      monthIndex,
      actingCharacterId: command.payload.actingCharacterId,
      officeId: command.payload.officeId,
      delegateId: command.payload.delegateId,
      permissions: command.payload.permissions,
      expiresMonthIndex: command.payload.expiresMonthIndex,
    }, officeProvinceById);
    if (!transition.ok) return rejectM6(state, command.commandId, transition.code, 'The politics command was rejected');
    politics = transition.politics;
    eventDrafts = transition.events;
  } else if (command.kind === 'revoke_delegation') {
    const transition = revokeM6Delegation({
      politics: state.politics,
      characters: state.characters,
      monthIndex,
      actingCharacterId: command.payload.actingCharacterId,
      delegationId: command.payload.delegationId,
    });
    if (!transition.ok) return rejectM6(state, command.commandId, transition.code, 'The politics command was rejected');
    politics = transition.politics;
    eventDrafts = transition.events;
  } else if (command.kind === 'transfer_resources') {
    const source = state.economy.accounts.find((account) => account.accountId === command.payload.sourceAccountId);
    if (!source || source.kind !== 'settlement') {
      return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'Transfer source must be a settlement account');
    }
    const debitAuthorization = authorizePoliticsCommand({
      politics: state.politics,
      characters: state.characters,
      actingCharacterId: command.payload.actingCharacterId,
      monthIndex,
      mode: 'public',
      requiredPermission: `account.spend:${source.settlementId}`,
    });
    if (!debitAuthorization.ok) return rejectM6(state, command.commandId, debitAuthorization.code, 'The acting character lacks source-settlement debit authority');
    if (command.payload.contractId !== undefined) {
      const deliveryId = command.payload.deliveryId!;
      const contractFacts = archive.contractFactsById?.[command.payload.contractId];
      if (!contractFacts) {
        return rejectM6(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'The archive did not provide this contract delivery receipt projection');
      }
      const prepared = prepareContractDelivery({
        contract: state.contracts.find((candidate) => candidate.contractId === command.payload.contractId) ?? null,
        contractId: command.payload.contractId,
        actingCharacterId: command.payload.actingCharacterId,
        sourceAccountId: command.payload.sourceAccountId,
        destinationAccountId: command.payload.destinationAccountId,
        resourceId: command.payload.resourceId,
        requested: command.payload.quantity,
        deliveryId,
        monthIndex,
        expectedRevision: state.revision,
        archiveFacts: contractFacts,
      });
      if (!prepared.ok) {
        const code: M6RejectionCode = prepared.code === 'DELIVERY_ID_REUSED'
          || prepared.code === 'DELIVERY_EXCEEDS_REMAINING'
          || prepared.code === 'CONTRACT_ALREADY_TERMINAL'
          ? prepared.code
          : prepared.code === 'STALE_ARCHIVE_FACTS' || prepared.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE'
            : 'INVALID_COMMAND';
        return rejectM6(state, command.commandId, code, `Contract delivery rejected: ${prepared.code}`);
      }
      if (prepared.duplicate) {
        return {
          result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
          state,
        };
      }
      const staged = applyM6EconomyOperations({
        state: state.economy,
        monthIndex,
        historyComplete: true,
        operations: [{ ...prepared.economyOperation!, commandExecutionId: command.commandId }],
      });
      if (!staged.ok) {
        const code: M6RejectionCode = staged.code === 'BUDGET_HISTORY_INCOMPLETE' || staged.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? staged.code
          : staged.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
        return rejectM6(state, command.commandId, code, `Economy rejected contract delivery: ${staged.code}`);
      }
      const effect = staged.transfers[0];
      if (!effect) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Economy omitted the staged delivery effect');
      const delivered = applyContractDeliveryEffect({
        prepared: prepared.prepared!,
        effect,
        monthIndex,
        expectedRevision: state.revision,
        archiveFacts: contractFacts,
      });
      if (!delivered.ok) {
        const code: M6RejectionCode = delivered.code === 'CONTRACT_ALREADY_TERMINAL'
          || delivered.code === 'DELIVERY_EXCEEDS_REMAINING'
          ? delivered.code
          : delivered.code === 'STALE_ARCHIVE_FACTS' || delivered.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE'
            : 'INVALID_COMMAND';
        return rejectM6(state, command.commandId, code, `Contract delivery effect rejected: ${delivered.code}`);
      }
      economy = staged.state as unknown as M6WorldState['economy'];
      if (delivered.settlement) {
        const settlement = delivered.settlement;
        const paid = applyM6EconomyOperations({
          state: economy,
          monthIndex,
          historyComplete: true,
          operations: [{ ...settlement.economyOperation, commandExecutionId: command.commandId }],
        });
        if (!paid.ok) {
          const code: M6RejectionCode = paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
            ? paid.code
            : paid.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
          return rejectM6(state, command.commandId, code, `Economy rejected contract settlement: ${paid.code}`);
        }
        economy = paid.state as unknown as M6WorldState['economy'];
      }
      const currentContract = prepared.prepared!.contract;
      contracts = delivered.contract === null
        ? state.contracts.filter((candidate) => candidate.contractId !== currentContract.contractId)
        : state.contracts.map((candidate) => candidate.contractId === currentContract.contractId ? delivered.contract! : candidate);
      const destination = state.economy.accounts.find((account) => account.accountId === effect.destinationAccountId);
      if (!destination || destination.kind !== 'settlement') {
        return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Contract delivery destination is not a settlement account');
      }
      eventDrafts = [
        {
          type: 'resources_transferred',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'character', id: command.payload.actingCharacterId },
            { kind: 'contract', id: currentContract.contractId },
            { kind: 'account', id: effect.sourceAccountId },
            { kind: 'account', id: effect.destinationAccountId },
            { kind: 'settlement', id: source.settlementId },
            { kind: 'settlement', id: destination.settlementId },
          ),
          payload: {
            sourceAccountId: effect.sourceAccountId,
            destinationAccountId: effect.destinationAccountId,
            resourceId: effect.resourceId,
            requested: effect.requested,
            transferred: effect.transferred,
            shortfall: effect.shortfall,
            contractId: currentContract.contractId,
            deliveryId,
            receiptFingerprint: delivered.receiptFingerprint,
          },
        },
        {
          type: 'contract_delivery_progressed',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'character', id: command.payload.actingCharacterId },
            { kind: 'contract', id: currentContract.contractId },
            { kind: 'account', id: effect.sourceAccountId },
            { kind: 'account', id: effect.destinationAccountId },
          ),
          payload: {
            contractId: currentContract.contractId,
            deliveryId,
            requested: delivered.progress.requested,
            transferred: delivered.progress.transferred,
            shortfall: delivered.progress.shortfall,
            cumulativeDelivered: delivered.progress.cumulativeDelivered,
          },
        },
        ...(delivered.settlement ? [
          {
            type: 'contract_completed',
            budgetClass: 'public_command' as const,
            participants: politicsParticipants(
              { kind: 'character', id: currentContract.issuerCharacterId },
              { kind: 'character', id: currentContract.recipientCharacterId! },
              { kind: 'contract', id: currentContract.contractId },
              { kind: 'account', id: currentContract.issuerAccountId },
              { kind: 'account', id: currentContract.recipientRewardAccountId! },
            ),
            payload: {
              contractId: currentContract.contractId,
              outcome: 'completed',
              settledAmount: delivered.settlement.amount,
              settledResourceId: delivered.settlement.resourceId,
              issuerAccountId: currentContract.issuerAccountId,
              recipientCharacterId: currentContract.recipientCharacterId!,
              recipientAccountId: currentContract.recipientRewardAccountId!,
            },
          },
          {
            type: 'contract_settled',
            budgetClass: 'public_command' as const,
            participants: politicsParticipants(
              { kind: 'contract', id: currentContract.contractId },
              { kind: 'account', id: delivered.settlement.sourceAccountId },
              { kind: 'account', id: delivered.settlement.destinationAccountId },
            ),
            payload: {
              contractId: currentContract.contractId,
              outcome: 'completed',
              amount: delivered.settlement.amount,
              resourceId: delivered.settlement.resourceId,
              sourceAccountId: delivered.settlement.sourceAccountId,
              destinationAccountId: delivered.settlement.destinationAccountId,
            },
          },
        ] : []),
      ];
    } else {
      const result = applyM6EconomyOperations({
        state: state.economy,
        monthIndex,
        historyComplete: true,
        operations: [{
          kind: 'transfer_resources',
          sourceAccountId: command.payload.sourceAccountId,
          destinationAccountId: command.payload.destinationAccountId,
          resourceId: command.payload.resourceId,
          quantity: command.payload.quantity,
          commandExecutionId: command.commandId,
        }],
      });
      if (!result.ok) {
        const code: M6RejectionCode = result.code === 'BUDGET_HISTORY_INCOMPLETE' || result.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? result.code
          : result.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
        return rejectM6(state, command.commandId, code, `Economy rejected transfer: ${result.code}`);
      }
      const transfer = result.transfers[0]!;
      const destination = state.economy.accounts.find((account) => account.accountId === transfer.destinationAccountId)!;
      if (destination.kind !== 'settlement') return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'Transfer destination must be a settlement account');
      economy = result.state as unknown as M6WorldState['economy'];
      eventDrafts = [{
        type: 'resources_transferred',
        budgetClass: 'public_command',
        participants: politicsParticipants(
          { kind: 'character', id: command.payload.actingCharacterId },
          { kind: 'account', id: transfer.sourceAccountId },
          { kind: 'settlement', id: source.settlementId },
          { kind: 'account', id: transfer.destinationAccountId },
          { kind: 'settlement', id: destination.settlementId },
        ),
        payload: {
          sourceAccountId: transfer.sourceAccountId,
          destinationAccountId: transfer.destinationAccountId,
          resourceId: transfer.resourceId,
          requested: transfer.requested,
          transferred: transfer.transferred,
          shortfall: transfer.shortfall,
          contractId: null,
          deliveryId: null,
          receiptFingerprint: null,
        },
      }];
    }
  } else if (command.kind === 'start_combat') {
    const roster = [...command.payload.allyIds, ...command.payload.opponentIds];
    const combatCharacters: CombatCharacter[] = [];
    for (const characterId of roster) {
      const character = state.characters.find((candidate) => candidate.characterId === characterId);
      const health = state.healthByCharacterId[characterId];
      if (!character || !health) {
        return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Combat participant is missing from the world');
      }
      combatCharacters.push({
        characterId,
        status: character.status,
        locationId: character.locationId,
        activeActivityId: character.activeActivityId,
        attributes: character.attributes,
        skills: character.skills,
        health: health as unknown as CombatCharacter['health'],
      });
    }
    const strategyIdByCharacterId: Record<string, string> = {};
    for (const characterId of roster) {
      if (!(characterId in command.payload.ordersByCharacterId)) {
        strategyIdByCharacterId[characterId] = BASIC_STRATEGY_ID;
      }
    }
    const existingCaptivesByCaptorId: Record<string, string[]> = {};
    for (const [captiveId, health] of Object.entries(state.healthByCharacterId)) {
      if (!health.captivity) continue;
      const captorId = health.captivity.captorCharacterId;
      existingCaptivesByCaptorId[captorId] = [...(existingCaptivesByCaptorId[captorId] ?? []), captiveId];
    }
    let arena: ReturnType<M4Content['arena']>;
    let combatContent: CombatContent;
    try {
      arena = m4Pack.arena(command.payload.arenaId);
      combatContent = {
        arenas: [arena],
        techniques: [...m4Pack.techniques(), ...m5Pack.techniques()],
        strategies: [m4Pack.strategy(BASIC_STRATEGY_ID)],
      };
    } catch (error) {
      return rejectM6(state, command.commandId, 'INVALID_COMMAND', error instanceof Error ? error.message : 'Invalid combat content');
    }
    const resolved = resolveCombat({
      monthIndex,
      commandId: command.commandId,
      actorId: command.actorId,
      arenaId: command.payload.arenaId,
      mode: command.payload.mode,
      objective: command.payload.objective,
      allyIds: command.payload.allyIds,
      opponentIds: command.payload.opponentIds,
      ordersByCharacterId: command.payload.ordersByCharacterId,
      strategyIdByCharacterId,
      characters: combatCharacters,
      content: combatContent,
      existingCaptivesByCaptorId,
      rng: state.rng,
    });
    if (resolved.status === 'rejected') {
      return rejectM6(
        state,
        command.commandId,
        resolved.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND',
        `Combat rejected: ${resolved.detail}`,
      );
    }
    const deaths = resolved.operations.deaths.map((death) => deathRecord(state, death.characterId));
    eventDrafts = [
      ...(resolved.events as unknown as M6EventDraft[]),
      ...resolved.operations.releases.map((release) => ({
        type: 'captive_released',
        budgetClass: 'captivity' as const,
        participants: politicsParticipants(
          characterRef(release.captiveCharacterId),
          characterRef(release.captorCharacterId),
        ),
        payload: {
          captiveCharacterId: release.captiveCharacterId,
          captorCharacterId: release.captorCharacterId,
          reason: release.reason,
          releaseMonthIndex: monthIndex,
        },
      })),
      ...deaths.map((death) => deathEventDraft(death, monthIndex, 'combat')),
    ];
    const deathDraftStart = eventDrafts.length - deaths.length;
    combatDeathEventIds = new Map(deaths.map((death, index) => [death.characterId,
      formatSequenceId('evt', state.eventSequence + deathDraftStart + index + 1)]));
    combatOperations = resolved.operations;
    combatDeaths = deaths;
    rng = resolved.rngAfter;
    rngChanged = true;
  } else if (command.kind === 'attempt_escape') {
    const captiveId = command.payload.captiveCharacterId;
    const health = state.healthByCharacterId[captiveId];
    const captive = state.characters.find((character) => character.characterId === captiveId);
    if (!health?.captivity || !captive || captive.status !== 'living') {
      return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'The acting character is not a living captive');
    }
    if (health.lastEscapeAttemptMonthIndex === monthIndex) {
      return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'This captive already attempted an escape this month');
    }
    const captorId = health.captivity.captorCharacterId;
    const captor = state.characters.find((character) => character.characterId === captorId);
    if (!captor) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'The recorded captor is missing');
    const guards = guardsFor(state.characters, state.healthByCharacterId, captorId);
    let rollBP: number | null = null;
    let streams: RngStreams | null = null;
    if (guards === 1) {
      streams = RngStreams.fromSnapshot(state.rng);
      rollBP = streams.nextInt(ESCAPE_STREAM, 10_000);
    }
    let outcome: ReturnType<typeof escapeResult>;
    try {
      outcome = escapeResult({
        captiveCharacterId: captive.characterId,
        captorCharacterId: captorId,
        attemptKind: 'player',
        captiveAgility: effectiveAttribute(
          captive.attributes.agility ?? 0,
          health.injuries as unknown as Injury[],
          'agility',
        ),
        guards,
        guardAgility: guards === 1
          ? effectiveAttribute(
            captor.attributes.agility ?? 0,
            state.healthByCharacterId[captorId]!.injuries as unknown as Injury[],
            'agility',
          )
          : 0,
        monthIndex,
        rollBP,
        lastAttemptMonthIndex: health.lastEscapeAttemptMonthIndex,
      });
    } catch {
      return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'The escape attempt could not be resolved');
    }
    healthByCharacterId = structuredClone(state.healthByCharacterId);
    const next = healthByCharacterId[captiveId]!;
    next.lastEscapeAttemptMonthIndex = monthIndex;
    if (outcome.success) {
      next.captivity = null;
      next.lastCaptivityExitMonthIndex = monthIndex;
    }
    healthChanged = true;
    if (streams !== null) {
      rng = streams.snapshot();
      rngChanged = true;
    }
    eventDrafts = [{
      type: outcome.event.type,
      budgetClass: 'captivity',
      participants: politicsParticipants(characterRef(captiveId), characterRef(captorId)),
      payload: outcome.event.payload,
    }];
  } else if (command.kind === 'release_captive') {
    const captiveId = command.payload.captiveCharacterId;
    const health = state.healthByCharacterId[captiveId];
    const captive = state.characters.find((character) => character.characterId === captiveId);
    const actor = state.characters.find((character) => character.characterId === command.actorId);
    if (!health?.captivity || !captive || !actor) {
      return rejectM6(state, command.commandId, 'INVALID_COMMAND', 'The release target is not an active captive');
    }
    if (captive.locationId !== actor.locationId) {
      return rejectM6(state, command.commandId, 'CHARACTERS_NOT_COLOCATED', 'Releaser and captive must share a province');
    }
    const captorId = health.captivity.captorCharacterId;
    const authority = derivePoliticsAuthority({
      politics: state.politics,
      characters: state.characters,
      characterId: command.actorId,
      monthIndex,
    });
    const provincePermission = `combat.command:${captive.locationId}`;
    if (captorId !== command.actorId && !authority.permissions.includes(provincePermission)) {
      return rejectM6(state, command.commandId, 'OFFICE_PERMISSION_DENIED', 'Only the recorded captor or a combat authority may release this captive');
    }
    healthByCharacterId = structuredClone(state.healthByCharacterId);
    const next = healthByCharacterId[captiveId]!;
    next.captivity = null;
    next.lastCaptivityExitMonthIndex = monthIndex;
    healthChanged = true;
    eventDrafts = [{
      type: 'captive_released',
      budgetClass: 'captivity',
      participants: politicsParticipants(characterRef(captiveId), characterRef(captorId)),
      payload: {
        captiveCharacterId: captiveId,
        captorCharacterId: captorId,
        reason: 'authorized_command',
        releaseMonthIndex: monthIndex,
      },
    }];
  } else if (command.kind === 'create_birth') {
    birthPlan = planBirth(state, command.commandId, command.payload, m1, m5Pack);
    if (!birthPlan.ok) return rejectM6(state, command.commandId, birthPlan.code, birthPlan.message);
    eventDrafts = [...birthPlan.events];
  } else if (command.kind === 'set_focus') {
    if (command.payload.characterId !== null) {
      const target = state.characters.find((character) => character.characterId === command.payload.characterId);
      if (!target) return rejectM6(state, command.commandId, 'UNKNOWN_CHARACTER', `Character ${command.payload.characterId} does not exist`);
      if (target.status !== 'living') {
        return rejectM6(state, command.commandId, 'FOCUS_TARGET_DECEASED', `Character ${command.payload.characterId} is deceased`);
      }
    }
    if (state.focusCharacterId === command.payload.characterId) {
      return rejectM6(state, command.commandId, 'FOCUS_ALREADY_SET', 'Requested focus is already set');
    }
    stagedFocus = command.payload.characterId;
    eventDrafts = [{
      type: 'legacy_focus_changed',
      budgetClass: 'public_command',
      participants: politicsParticipants(
        ...(state.focusCharacterId === null ? [] : [characterRef(state.focusCharacterId)]),
        ...(command.payload.characterId === null ? [] : [characterRef(command.payload.characterId)]),
      ),
      payload: {
        previousId: state.focusCharacterId,
        currentId: command.payload.characterId,
        reason: command.payload.characterId === null ? 'observer_cleared' : 'observer_selected',
      },
    }];
  } else if (command.kind === 'start_training') {
    if (!m1) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M1 content is unavailable');
    const outcome = resolveStartTraining({
      state: actionStateOf(state),
      content: m1,
      commandId: command.commandId,
      payload: command.payload,
    });
    if (!outcome.ok) return rejectM6(state, command.commandId, outcome.code, outcome.message);
    actionOperations = outcome.operations;
    eventDrafts = outcome.events as unknown as M6EventDraft[];
  } else if (command.kind === 'start_free_travel') {
    if (!m1) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M1 content is unavailable');
    const outcome = resolveStartFreeTravel({
      state: actionStateOf(state),
      content: m1,
      commandId: command.commandId,
      payload: command.payload,
    });
    if (!outcome.ok) return rejectM6(state, command.commandId, outcome.code, outcome.message);
    actionOperations = outcome.operations;
    eventDrafts = outcome.events as unknown as M6EventDraft[];
  } else if (command.kind === 'avoid_conflict') {
    const outcome = resolveAvoidConflict({
      state: actionStateOf(state),
      payload: command.payload,
    });
    if (!outcome.ok) return rejectM6(state, command.commandId, outcome.code, outcome.message);
    actionOperations = outcome.operations;
    eventDrafts = outcome.events as unknown as M6EventDraft[];
  } else if (command.kind === 'start_teaching') {
    if (!m1) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M1 content is unavailable');
    const outcome = resolveStartTeaching({
      state: actionStateOf(state),
      content: m1,
      commandId: command.commandId,
      payload: command.payload,
    });
    if (!outcome.ok) return rejectM6(state, command.commandId, outcome.code, outcome.message);
    actionOperations = outcome.operations;
    eventDrafts = outcome.events as unknown as M6EventDraft[];
  } else if (command.kind === 'set_sandbox_settings') {
    const outcome = reduceSetSandboxSettings({ state, payload: command.payload });
    if (!outcome.ok) return rejectM6(state, command.commandId, outcome.code, outcome.message);
    const sandboxOperation = outcome.operations.find((operation) => operation.kind === 'set_sandbox_settings');
    if (!sandboxOperation) return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', 'Sandbox reducer omitted its operation');
    stagedSandbox = sandboxOperation.sandbox;
    eventDrafts = outcome.events as unknown as M6EventDraft[];
  } else if (command.kind === 'found_village') {
    const content = buildM6CivicsContent(registry, m6Pack);
    const outcome = planPlayerVillageFounding({
      context: buildM6VillageContext(state, content),
      actingCharacterId: command.payload.actingCharacterId,
      parentSettlementId: command.payload.parentSettlementId,
      provinceId: command.payload.provinceId,
      governorCharacterId: command.payload.governorCharacterId,
      commandExecutionId: command.commandId,
    });
    if (!outcome.ok) {
      return rejectM6(state, command.commandId, outcome.code as M6RejectionCode, `Village founding rejected: ${outcome.code}`);
    }
    const patch = outcome.patch;
    const updatedPopulations = new Map(patch.economy.updatedSettlements.map((entry) => [entry.settlementId, entry.population]));
    const economyWithSettlement: M6WorldState['economy'] = {
      ...economy,
      settlements: [
        ...economy.settlements.map((settlement) => {
          const nextPopulation = updatedPopulations.get(settlement.settlementId);
          return nextPopulation === undefined ? settlement : { ...settlement, population: nextPopulation };
        }),
        {
          settlementId: patch.economy.addedSettlement.settlementId,
          provinceId: patch.economy.addedSettlement.provinceId,
          population: patch.economy.addedSettlement.population,
        },
      ],
      accounts: [
        ...economy.accounts,
        ...patch.economy.addedAccounts.map((account) => ({
          kind: 'settlement' as const,
          accountId: account.accountId,
          settlementId: account.settlementId,
          resourceId: account.resourceId as M6WorldState['economy']['accounts'][number]['resourceId'],
          balance: 0 as const,
        })),
      ],
    };
    const applied = applyM6EconomyOperations({
      state: economyWithSettlement,
      monthIndex,
      historyComplete: true,
      operations: outcome.economyOperations.map((operation) => ({
        kind: 'transfer_resources' as const,
        sourceAccountId: operation.sourceAccountId,
        destinationAccountId: operation.destinationAccountId,
        resourceId: operation.resourceId,
        quantity: operation.quantity,
        commandExecutionId: command.commandId,
      })),
      commandExecutionId: command.commandId,
    });
    if (!applied.ok) {
      return rejectM6(state, command.commandId, m6EconomyFailureToCommandCode(applied.code), `Village funding rejected: ${applied.code}`);
    }
    economy = applied.state as unknown as M6WorldState['economy'];
    politics = {
      ...politics,
      offices: [
        ...politics.offices,
        {
          officeId: patch.politics.addedOffice.officeId,
          settlementId: patch.politics.addedOffice.settlementId,
          holderId: actorIdSchema.parse(patch.politics.addedOffice.holderId),
          mutuallyExclusiveGroupId: patch.politics.addedOffice.mutuallyExclusiveGroupId,
        },
      ],
      memberships: [
        ...politics.memberships,
        {
          officeId: patch.politics.addedMembership.officeId,
          characterId: actorIdSchema.parse(patch.politics.addedMembership.characterId),
          status: patch.politics.addedMembership.status,
        },
      ],
      settlementAuthorityById: {
        ...politics.settlementAuthorityById,
        [patch.politics.settlementAuthority.settlementId]: patch.politics.settlementAuthority.officeId,
      },
    };
    civics = {
      ...civics,
      villages: patch.civics.villages.map((village) => ({ ...village })),
      lastVillageFoundedMonthIndex: patch.civics.lastVillageFoundedMonthIndex,
      parentCooldowns: patch.civics.parentCooldowns.map((entry) => ({ ...entry })),
      nations: civics.nations.map((nation) => nation.nationId === patch.nation.nationId
        ? { ...nation, memberSettlementIds: [...patch.nation.memberSettlementIds] }
        : nation),
    };
    // Design §6.1: the player command emits exactly one event (`village_founded`).
    eventDrafts = outcome.events
      .filter((event) => event.type === 'village_founded')
      .map((event) => ({
        type: event.type,
        budgetClass: 'public_command' as const,
        participants: event.participants.map((participant) => ({ kind: participant.kind, id: participant.id })),
        payload: event.payload,
      }));
  } else if (command.kind === 'found_institution') {
    const content = buildM6CivicsContent(registry, m6Pack);
    const base = buildM6InstitutionBase(state, content);
    const outcome = foundInstitution({
      ...base,
      monthIndex,
      request: {
        settlementId: command.payload.settlementId,
        blueprintId: command.payload.blueprintId as CivicsBlueprintId,
        founderCharacterId: command.payload.actingCharacterId,
        trigger: 'player',
      },
    });
    if (!outcome.ok) {
      return rejectM6(state, command.commandId, mapInstitutionRejectionToEngine(outcome.code), `Institution founding rejected: ${outcome.code}`);
    }
    if (outcome.economy.length > 0) {
      const applied = applyM6EconomyOperations({
        state: economy,
        monthIndex,
        historyComplete: true,
        operations: outcome.economy.map((operation) => ({
          kind: operation.kind,
          settlementId: operation.settlementId,
          resourceId: operation.resourceId,
          amount: operation.amount,
        })),
        commandExecutionId: command.commandId,
      });
      if (!applied.ok) {
        return rejectM6(state, command.commandId, m6EconomyFailureToCommandCode(applied.code), `Institution funding rejected: ${applied.code}`);
      }
      economy = applied.state as unknown as M6WorldState['economy'];
    }
    civics = {
      ...civics,
      institutions: outcome.patch.institutions.map((institution) => ({ ...institution, roles: { ...institution.roles } })),
      nextInstitutionSerial: outcome.patch.nextInstitutionSerial,
    };
    eventDrafts = outcome.events.map(institutionDraftForCommand);
  } else if (command.kind === 'start_research') {
    const content = buildM6CivicsContent(registry, m6Pack);
    const outcome = startResearch({
      monthIndex,
      research: civics.research.map((project) => ({ ...project })),
      nextProjectSerial: civics.nextProjectSerial,
      institutions: civics.institutions.map((institution) => ({ ...institution, roles: { ...institution.roles } })),
      blueprints: content.blueprints,
      characters: m6KnowledgeCharacters(state),
      knowledge: civics.knowledge.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] })),
      knowledgeEntries: content.knowledgeEntries,
      accounts: m6AccountsProjection(state),
      rules: buildM6KnowledgeRules(content),
      request: {
        actorId: command.payload.actingCharacterId,
        institutionId: command.payload.institutionId,
        knowledgeId: command.payload.knowledgeId as CivicsKnowledgeId,
        trigger: 'player',
      },
    });
    if (!outcome.ok) {
      return rejectM6(state, command.commandId, outcome.code as M6RejectionCode, `Research start rejected: ${outcome.code}`);
    }
    if (outcome.economy.length > 0) {
      const applied = applyM6EconomyOperations({
        state: economy,
        monthIndex,
        historyComplete: true,
        operations: outcome.economy.map((operation) => ({
          kind: operation.kind,
          settlementId: operation.settlementId,
          resourceId: operation.resourceId,
          amount: operation.amount,
        })),
        commandExecutionId: command.commandId,
      });
      if (!applied.ok) {
        return rejectM6(state, command.commandId, m6EconomyFailureToCommandCode(applied.code), `Research funding rejected: ${applied.code}`);
      }
      economy = applied.state as unknown as M6WorldState['economy'];
    }
    civics = {
      ...civics,
      knowledge: outcome.patch.knowledge.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] })),
      research: outcome.patch.research.map((project) => ({ ...project })),
      nextProjectSerial: outcome.patch.nextProjectSerial,
    };
    eventDrafts = outcome.events.map(knowledgeDraftForCommand);
  } else if (command.kind === 'declare_war' || command.kind === 'propose_peace') {
    const content = buildM6CivicsContent(registry, m6Pack);
    const warContent = { rules: () => buildM6WarRules(content) };
    const stateProjection = buildM6WarProjection(state, content);
    const outcome = command.kind === 'declare_war'
      ? declareWar({
        state: stateProjection,
        content: warContent,
        actingCharacterId: command.payload.actingCharacterId,
        targetNationId: command.payload.targetNationId,
      })
      : proposePeace({
        state: stateProjection,
        content: warContent,
        actingCharacterId: command.payload.actingCharacterId,
        warId: command.payload.warId,
      });
    if (!outcome.ok) {
      const code: M6RejectionCode = outcome.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : outcome.code;
      return rejectM6(state, command.commandId, code, `War command rejected: ${outcome.code}`);
    }
    const warResult = outcome.result;
    const populations = new Map(warResult.patch.settlementPopulations.map((entry) => [entry.settlementId, entry.population]));
    const economyWithPopulations: M6WorldState['economy'] = populations.size === 0
      ? economy
      : {
        ...economy,
        settlements: economy.settlements.map((settlement) => {
          const nextPopulation = populations.get(settlement.settlementId);
          return nextPopulation === undefined ? settlement : { ...settlement, population: nextPopulation };
        }),
      };
    if (warResult.economyOperations.length > 0) {
      const applied = applyM6EconomyOperations({
        state: economyWithPopulations,
        monthIndex,
        historyComplete: true,
        operations: warResult.economyOperations.map((operation) => operation.kind === 'consumption'
          ? {
            kind: 'consumption' as const,
            settlementId: operation.settlementId,
            resourceId: operation.resourceId,
            amount: operation.amount,
          }
          : {
            kind: 'transfer_resources' as const,
            sourceAccountId: operation.sourceAccountId,
            destinationAccountId: operation.destinationAccountId,
            resourceId: operation.resourceId,
            quantity: operation.quantity,
            commandExecutionId: command.commandId,
          }),
        commandExecutionId: command.commandId,
      });
      if (!applied.ok) {
        return rejectM6(state, command.commandId, m6EconomyFailureToCommandCode(applied.code), `War economy rejected: ${applied.code}`);
      }
      economy = applied.state as unknown as M6WorldState['economy'];
    } else {
      economy = economyWithPopulations;
    }
    civics = {
      ...civics,
      nations: warResult.patch.nations.map((nation) => ({
        ...nation,
        memberSettlementIds: [...nation.memberSettlementIds],
      })),
      nextWarSerial: warResult.patch.nextWarSerial,
      wars: warResult.patch.wars.map((war) => ({ ...war, cost: { ...war.cost } })),
      truces: warResult.patch.truces.map((truce) => ({ ...truce })),
      casualtiesTotal: warResult.patch.casualtiesTotal,
    };
    eventDrafts = warResult.events.map((draft) => warDraftForCommand(draft, 'public_command'));
  }

  // Combat deaths run the M3 death transaction once, at encounter terminal:
  // accepted contracts held by the deceased fail, then politics vacates and
  // refills offices, revokes death delegations, transfers control and resolves
  // M5 clan leadership succession.
  if (combatDeaths.length > 0) {
    const deceasedIds = combatDeaths.map((record) => record.characterId).sort(compareStableIds);
    for (const record of combatDeaths) {
      const deathContracts = [...contracts]
        .filter((contract) => contract.status === 'accepted' && contract.recipientCharacterId === record.characterId)
        .sort((left, right) => compareStableIds(left.contractId, right.contractId));
      for (const contract of deathContracts) {
        const archiveFacts = archive.contractFactsById?.[contract.contractId];
        if (!archiveFacts) {
          return rejectM6(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', `Missing archive facts for ${contract.contractId}`);
        }
        const activity = activities.find((item) => 'contractId' in item && item.contractId === contract.contractId);
        const terminal = settleContract({
          contract, outcome: 'failed', failureReason: 'recipient_death', monthIndex,
          expectedRevision: state.revision, archiveFacts,
          boundActivity: activity ? { activityId: activity.activityId, actorId: activity.actorId, contractId: contract.contractId } : null,
        });
        if (!terminal.ok) {
          const code: M6RejectionCode = terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE' : 'INVARIANT_VIOLATION';
          return rejectM6(state, command.commandId, code, `Contract settlement rejected: ${terminal.code}`);
        }
        const paid = applyM6EconomyOperations({
          state: economy, monthIndex, historyComplete: true,
          operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: command.commandId }],
        });
        if (!paid.ok) {
          const code: M6RejectionCode = paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
            ? paid.code : 'INVARIANT_VIOLATION';
          return rejectM6(state, command.commandId, code, `Contract settlement operation rejected: ${paid.code}`);
        }
        economy = paid.state as unknown as M6WorldState['economy'];
        contracts = contracts.filter((item) => item.contractId !== contract.contractId);
        for (const item of terminal.emissions) {
          if (item.type === 'contract_failed') {
            eventDrafts.push({
              type: item.type,
              budgetClass: 'contract_monthly',
              participants: politicsParticipants(
                { kind: 'contract', id: item.contractId },
                { kind: 'character', id: contract.issuerCharacterId },
                ...(contract.recipientCharacterId ? [{ kind: 'character' as const, id: contract.recipientCharacterId }] : []),
                { kind: 'account', id: contract.issuerAccountId },
                { kind: 'account', id: contract.escrowAccountId },
              ),
              payload: {
                contractId: item.contractId, outcome: 'failed', reason: item.reason,
                settledAmount: terminal.settlement.amount, settledResourceId: terminal.settlement.resourceId,
                issuerAccountId: contract.issuerAccountId, recipientCharacterId: contract.recipientCharacterId,
                recipientAccountId: contract.recipientRewardAccountId,
              },
              contractId: item.contractId,
            });
          } else if (item.type !== 'activity_interrupted') {
            eventDrafts.push({
              type: item.type,
              budgetClass: 'contract_monthly',
              participants: politicsParticipants(
                { kind: 'contract', id: item.contractId },
                { kind: 'account', id: terminal.settlement.sourceAccountId },
                { kind: 'account', id: terminal.settlement.destinationAccountId },
              ),
              payload: {
                contractId: item.contractId, outcome: terminal.settlement.outcome, amount: terminal.settlement.amount,
                resourceId: terminal.settlement.resourceId, sourceAccountId: terminal.settlement.sourceAccountId,
                destinationAccountId: terminal.settlement.destinationAccountId,
              },
              contractId: item.contractId,
            });
          }
        }
      }
    }
    const nextCharacters = structuredClone(characters);
    for (const record of combatDeaths) {
      const character = nextCharacters.find((item) => item.characterId === record.characterId);
      if (!character) continue;
      character.status = 'deceased';
      character.deathMonthIndex = monthIndex;
      character.deathCause = 'combat';
    }
    const politicsCleanup = resolvePoliticsMonth({
      politics: politics as unknown as PoliticsState,
      characters: nextCharacters.map(({ characterId, status, birthMonthIndex }) => ({ characterId, status, birthMonthIndex })),
      parentage: state.parentage,
      completedTeachings: state.completedTeachings,
      monthIndex,
      affectedCharacterIds: deceasedIds.map((id) => actorIdSchema.parse(id)),
    });
    if (!politicsCleanup.ok) {
      return rejectM6(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED', 'Politics cleanup exceeded its monthly budget');
    }
    politics = politicsCleanup.politics as unknown as M6WorldState['politics'];
    characters = nextCharacters;
    for (const event of politicsCleanup.events) {
      eventDrafts.push({
        type: event.type,
        budgetClass: event.budgetClass,
        participants: event.participants,
        payload: event.payload,
      });
    }
    const focusIdAtDeath = state.focusCharacterId;
    if (focusIdAtDeath !== null && deceasedIds.includes(String(focusIdAtDeath))) {
      const nextFocusId = controlledCharacterId !== null
        && String(controlledCharacterId) === String(focusIdAtDeath)
        ? politics.controlledCharacterId === null ? null : String(politics.controlledCharacterId)
        : selectM5SuccessionHeir(
          {
            characters: nextCharacters,
            parentage: state.parentage,
            completedTeachings: state.completedTeachings,
          },
          String(focusIdAtDeath),
          new Set(deceasedIds),
        );
      combatFocusChange = { previousId: String(focusIdAtDeath), currentId: nextFocusId };
      eventDrafts.push({
        type: 'legacy_focus_changed',
        budgetClass: 'inherited_pipeline',
        participants: politicsParticipants(
          characterRef(String(focusIdAtDeath)),
          ...(nextFocusId === null ? [] : [characterRef(nextFocusId)]),
        ),
        payload: {
          previousId: String(focusIdAtDeath),
          currentId: nextFocusId,
          reason: nextFocusId === null ? 'no_eligible_heir' : 'succession',
        },
      });
    }
    const clanDeaths: ClanLeadershipDeath[] = combatDeaths.map((record) => ({
      characterId: actorIdSchema.parse(record.characterId),
      deathEventId: combatDeathEventIds.get(record.characterId)!,
    })).sort((left, right) => compareStableIds(left.characterId, right.characterId));
    const clanCharacters: ClanLeadershipCharacter[] = characters.map((character) => ({
      characterId: character.characterId,
      templateId: character.templateId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    }));
    const clanResult = resolveClanLeadershipOnDeath({
      clans: politics.clans,
      characters: clanCharacters,
      clanMemberships: politics.clanMemberships,
      parentage: state.parentage,
      completedTeachings: state.completedTeachings,
      deaths: clanDeaths,
    });
    politics = { ...politics, clans: clanResult.clans.map((clan) => ({ ...clan })) } as M6WorldState['politics'];
    for (const event of clanResult.events) {
      eventDrafts.push({
        type: event.type,
        budgetClass: event.budgetClass,
        participants: event.participants,
        causalRefs: event.causalRefs,
        payload: event.payload,
      });
    }
  }

  const source: M6BudgetSource = command.kind === 'start_combat'
    ? 'combat_command'
    : command.kind === 'attempt_escape' || command.kind === 'release_captive'
      ? 'captivity_command'
      : command.kind === 'start_training' || command.kind === 'start_free_travel' || command.kind === 'avoid_conflict'
        ? 'player_action_command'
        : command.kind === 'set_sandbox_settings'
          ? 'sandbox_command'
          : 'ordinary_command';
  if (eventDrafts.length > M6_COMMAND_EVENT_CAPS[command.kind]) {
    return rejectM6(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED', 'The command exceeds its event-group cap');
  }
  const emissions: M6BudgetEmission[] = eventDrafts.map((event) => ({
    budgetClass: event.budgetClass,
    source,
    commandExecutionId: command.commandId,
    contractId: event.contractId ?? null,
    settlementId: event.settlementId ?? null,
  }));
  const budget = checkM6EventBudget({
    monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
    ...(archive.budget.migrationSourceMonthEventCount === undefined
      ? {}
      : { migrationSourceMonthEventCount: archive.budget.migrationSourceMonthEventCount }),
    emissions: [...archive.budget.emissions, ...emissions],
  });
  if (!budget.ok) return rejectM6(state, command.commandId, budget.code, 'The command exceeds the verified M5 month budget');

  const draft = structuredClone(state) as M6WorldState;
  draft.politics = politics;
  draft.civics = civics;
  draft.economy = economy;
  draft.contracts = contracts;
  draft.characters = characters;
  draft.goals = goals;
  draft.activities = activities;
  if (healthChanged) draft.healthByCharacterId = healthByCharacterId;
  if (rngChanged) draft.rng = rng;
  if (combatOperations !== null) applyCombatOperations(draft, combatOperations, combatDeaths);
  if (birthPlan !== null && birthPlan.ok) {
    draft.characters = [...characters, birthPlan.child];
    draft.goals = [...goals, ...birthPlan.goals];
    draft.healthByCharacterId = { ...draft.healthByCharacterId, [birthPlan.child.characterId]: birthPlan.health };
    draft.parentage = [...draft.parentage, birthPlan.parentage];
    draft.politics = birthPlan.politics;
    draft.rng = birthPlan.rng;
  }
  applyActionOperations(draft, actionOperations);
  if (stagedSandbox !== null) draft.sandbox = stagedSandbox;
  if (stagedFocus !== undefined) draft.focusCharacterId = stagedFocus;
  if (combatFocusChange !== null) {
    draft.focusCharacterId = combatFocusChange.currentId === null
      ? null
      : combatFocusChange.currentId as M6WorldState['focusCharacterId'];
  }
  const events = eventDrafts.map((event) => appendM6Event(draft, event, command.commandId));
  rebuildCurrentMonthCounters(draft);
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
    return rejectM6(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M5 state');
  }

  if (command.kind === 'start_combat' && command.payload.interruptionPolicy === 'important-events') {
    const controlledDied = combatDeaths.some((death) => death.characterId === controlledCharacterId);
    const focusedDied = state.focusCharacterId !== null
      && combatDeaths.some((death) => death.characterId === state.focusCharacterId);
    if (controlledDied || focusedDied) {
      const deceasedId = controlledDied ? controlledCharacterId! : state.focusCharacterId!;
      const death = events.find((event) => event.type === 'character_died'
        && (event as { payload: { characterId?: string } }).payload.characterId === deceasedId);
      if (death) {
        const result = {
          status: 'interrupted' as const,
          commandId: command.commandId,
          revision: draft.revision,
          duplicate: false as const,
          events: events as unknown as M6CommandResult extends { status: 'interrupted'; events: infer E } ? E : never,
          pauseReason: controlledDied ? 'CONTROLLED_CHARACTER_DIED' as const : 'FOCUSED_CHARACTER_DIED' as const,
          eventId: eventIdSchema.parse(death.id),
        };
        return { result: result as unknown as M6CommandResult, state: draft };
      }
    }
  }

  const result = {
    status: 'applied' as const,
    commandId: command.commandId,
    revision: draft.revision,
    duplicate: false as const,
    events: events as unknown as M6CommandResult extends { status: 'applied'; events: infer E } ? E : never,
  };
  return { result: result as unknown as M6CommandResult, state: draft };
}

/**
 * Runs the M5 monthly pipeline: the frozen M3/M4 phase order plus sandbox
 * mortality thresholds, clan leadership succession/vacancy and M5 counters.
 * Every producer runs against a clone; the whole month commits one revision or
 * rejects untouched.
 */
function advanceM6MonthInternal(input: {
  readonly state: M6WorldState;
  readonly archive: M6ArchiveBudgetContext;
  readonly interruptionPolicy: 'none' | 'important-events';
}, validatedStateOverlays: ScopedValidatedStateOverlays | null): M6MonthlyOutcome {
  const { state, archive } = input;
  const monthIndex = state.clock.monthIndex + 1;
  const rejectMonth = (code: M6RejectionCode, message: string): M6MonthlyOutcome => ({
    result: { status: 'rejected', monthIndex, revision: state.revision, code, message }, state,
  });
  const activeIds = state.contracts.map(({ contractId }) => contractId).sort(compareStableIds);
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== monthIndex || archive.budget.targetMonthStatus !== 'next'
    || archive.budget.ledgerEntryCount !== 0
    || archive.budget.retainedLedgerSuffixCount !== state.economy.ledger
      .filter((entry) => entry.monthIndex >= monthIndex - 1).length
    || activeIds.length !== archive.budget.activeContractIdsAtMonthEntry.length
    || activeIds.some((id, index) => id !== [...archive.budget.activeContractIdsAtMonthEntry].sort(compareStableIds)[index])) {
    return rejectMonth('BUDGET_HISTORY_INCOMPLETE', 'Archive budget context is stale or does not cover the next month');
  }
  if (monthIndex > MAX_MONTH_INDEX) return rejectMonth('CALENDAR_OVERFLOW', 'The world calendar cannot advance further');
  const registry = findContentRegistry(state.content.hash);
  const content = registry?.m1Content();
  const map = registry?.m3Map();
  if (!registry || !content || !map) return rejectMonth('INVARIANT_VIOLATION', 'Pinned M5 simulation content is unavailable');
  let m4Pack: M4Content;
  let m5Pack: M5Content;
  let m6Pack: M6Content;
  try {
    m4Pack = m4Content(registry);
    m5Pack = m5Content(registry);
    m6Pack = m6Content(registry);
  } catch (error) {
    return rejectMonth('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M6 content');
  }
  const civicsContent = buildM6CivicsContent(registry, m6Pack);
  const officeProvinceById = officeProvinceOverlay(state, m4Pack);
  const overlayKey = officeProvinceOverlayKey(officeProvinceById);
  const schema = createM6WorldStateSchema(officeProvinceById);
  if (validatedStateOverlays?.get(state) !== overlayKey) {
    const valid = schema.safeParse(state);
    if (!valid.success) return rejectMonth('INVARIANT_VIOLATION', formatIssues(valid.error.issues));
  }
  // M5 content is required for the monthly roster even though the frozen M1/M3
  // packages drive most producers; reference it so future clan content reads
  // stay pinned to the same validated registry.
  void m5Pack;

  const draft = structuredClone(state) as M6WorldState;
  const mutable = draft as unknown as WorldState;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const streams = RngStreams.fromSnapshot(draft.rng);
  const events: M6ArchiveEvent[] = [];
  const emissions: M6BudgetEmission[] = [...archive.budget.emissions];
  const push = (type: string, budgetClass: M6BudgetClass, participants: readonly M3EntityRef[], payload: object,
    contractId: string | null = null, settlementId: string | null = null, causalRefs: readonly string[] = []): M6ArchiveEvent => {
    const event = appendM6Event(draft, { type, budgetClass, participants, payload, causalRefs }, monthlyId);
    events.push(event);
    emissions.push({ budgetClass, source: 'advance', commandExecutionId: monthlyId, contractId, settlementId });
    return event;
  };
  const cref = (id: string): M3EntityRef => ({ kind: 'character', id });
  const kref = (id: string): M3EntityRef => ({ kind: 'contract', id });
  const aref = (id: string): M3EntityRef => ({ kind: 'account', id });
  const factsFor = (id: string): M3ArchivedContractFacts => {
    const facts = archive.contractFactsById?.[id];
    if (!facts || facts.headRevision !== state.revision) throw new M6MonthFailure('BUDGET_HISTORY_INCOMPLETE', `Missing archive facts for ${id}`);
    return facts;
  };
  try {
    const controlledAtStart = draft.politics.controlledCharacterId;
    const focusedAtStart = draft.focusCharacterId;
    const idleAtStart = new Set(draft.characters.filter((character) => character.status === 'living'
      && character.activeActivityId === null && character.characterId !== controlledAtStart).map((character) => character.characterId));
    const clanLeadersAtStart = new Map(draft.politics.clans.map((clan) => [clan.clanId, clan.leaderCharacterId]));
    draft.clock.monthIndex = monthIndex;
    draft.tickCount += 1;
    for (const character of draft.characters) character.ageMonths = monthIndex - character.birthMonthIndex;
    const pulse = streams.nextInt(PULSE_STREAM, 10_000);
    draft.diagnostics.lastPulse = pulse;
    const calendar = monthIndexToCalendar(monthIndex);
    push('month_advanced', 'inherited_pipeline', [], { year: calendar.year, month: calendar.month, pulse });

    const emitInherited = (raw: MonthlyEventInput): WorldEvent => {
      const event = raw as unknown as { type: string; participants: readonly string[]; causalRefs?: readonly string[]; payload: object };
      return push(event.type, 'inherited_pipeline', event.participants.map(cref), event.payload,
        null, null, event.causalRefs ?? []) as unknown as WorldEvent;
    };
    progressM1Activities(mutable, content, emitInherited);

    // Health stage: recovery never emits when nothing changes, so the frozen
    // M3 parity trace is preserved for uninjured worlds.
    for (const character of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
      const health = draft.healthByCharacterId[character.characterId];
      if (!health) throw new M6MonthFailure('INVARIANT_VIOLATION', 'Missing health entry during recovery');
      const recovered = recoverHealth(health as unknown as HealthState, character.status === 'living');
      draft.healthByCharacterId[character.characterId] = recovered.state as unknown as M6WorldState['healthByCharacterId'][string];
      if (recovered.event !== null) {
        push(recovered.event.type, 'health_monthly', [cref(character.characterId)], recovered.event.payload);
      }
    }

    // NPC escape attempts run after the health stage and before age mortality.
    for (const character of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
      if (character.status !== 'living' || character.characterId === draft.politics.controlledCharacterId) continue;
      const health = draft.healthByCharacterId[character.characterId];
      if (!health?.captivity) continue;
      if (health.lastEscapeAttemptMonthIndex === monthIndex) continue;
      const captorId = health.captivity.captorCharacterId;
      const captor = draft.characters.find((candidate) => candidate.characterId === captorId);
      const captorHealth = draft.healthByCharacterId[captorId];
      if (!captor || !captorHealth) throw new M6MonthFailure('INVARIANT_VIOLATION', 'A captive has no resolvable captor');
      const guards = guardsFor(draft.characters, draft.healthByCharacterId, captorId);
      const rollBP = guards === 1 ? streams.nextInt(ESCAPE_STREAM, 10_000) : null;
      const outcome = escapeResult({
        captiveCharacterId: character.characterId,
        captorCharacterId: captorId,
        attemptKind: 'npc',
        captiveAgility: effectiveAttribute(
          character.attributes.agility ?? 0,
          health.injuries as unknown as Injury[],
          'agility',
        ),
        guards,
        guardAgility: guards === 1
          ? effectiveAttribute(captor.attributes.agility ?? 0, captorHealth.injuries as unknown as Injury[], 'agility')
          : 0,
        monthIndex,
        rollBP,
        lastAttemptMonthIndex: health.lastEscapeAttemptMonthIndex,
      });
      health.lastEscapeAttemptMonthIndex = monthIndex;
      if (outcome.success) {
        health.captivity = null;
        health.lastCaptivityExitMonthIndex = monthIndex;
      }
      push(outcome.event.type, 'captivity', [cref(character.characterId), cref(captorId)], outcome.event.payload);
    }

    const frozenById = new Map(map.settlements.map((settlement) => [settlement.settlementId, settlement]));
    const villageRates = civicsContent.rules.villageRates;
    const economyResult = settleM6EconomyMonth({
      state: draft.economy,
      monthIndex, commandExecutionId: monthlyId, historyComplete: true,
      settlements: draft.economy.settlements.map((settlement): M6MonthlySettlementContent => {
        const frozen = frozenById.get(settlement.settlementId);
        if (frozen) {
          return {
            settlementId: settlement.settlementId,
            resources: frozen.economy.map(({ resourceId, productionPerMonth, consumptionPerMonth }) => ({
              resourceId: resourceId as M6MonthlySettlementContent['resources'][number]['resourceId'],
              productionPerMonth, consumptionPerMonth,
            })),
          };
        }
        return {
          settlementId: settlement.settlementId,
          resources: [
            {
              resourceId: M6_RESOURCE_IDS[0],
              productionPerMonth: villageRates.food.production,
              consumptionPerMonth: villageRates.food.consumption,
            },
            {
              resourceId: M6_RESOURCE_IDS[1],
              productionPerMonth: villageRates.materials.production,
              consumptionPerMonth: villageRates.materials.consumption,
            },
            {
              resourceId: M6_RESOURCE_IDS[2],
              productionPerMonth: villageRates.currency.production,
              consumptionPerMonth: villageRates.currency.consumption,
            },
          ],
        };
      }),
    });
    if (!economyResult.ok) throw new M6MonthFailure(
      economyResult.code === 'BUDGET_HISTORY_INCOMPLETE' || economyResult.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? economyResult.code : 'INVARIANT_VIOLATION', `Economy settlement rejected: ${economyResult.code}`);
    draft.economy = economyResult.state as unknown as M6WorldState['economy'];
    for (const summary of economyResult.summaries) push('settlement_month_settled', 'economy_monthly', [
      { kind: 'settlement', id: summary.settlementId }, ...draft.economy.accounts
        .filter((account) => account.kind === 'settlement' && account.settlementId === summary.settlementId)
        .map((account) => aref(account.accountId)),
    ], { settlementId: summary.settlementId, resources: summary.resources }, null, summary.settlementId);

    const settleTerminal = (contract: M6WorldState['contracts'][number], terminal: ReturnType<typeof settleContract>, deathCleanup = false): void => {
      if (!terminal.ok) throw new M6MonthFailure(
        terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
          ? 'BUDGET_HISTORY_INCOMPLETE' : terminal.code === 'CONTRACT_ALREADY_TERMINAL'
            ? terminal.code : 'INVARIANT_VIOLATION', `Contract settlement rejected: ${terminal.code}`);
      const paid = applyM6EconomyOperations({
        state: draft.economy, monthIndex, historyComplete: true,
        operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!paid.ok) throw new M6MonthFailure(
        paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? paid.code : 'INVARIANT_VIOLATION', `Contract settlement operation rejected: ${paid.code}`);
      draft.economy = paid.state as unknown as M6WorldState['economy'];
      draft.contracts = draft.contracts.filter((item) => item.contractId !== contract.contractId);
      if (!deathCleanup) {
        if (terminal.goalRequest?.kind === 'cancel_contract_goal') {
          const goal = draft.goals.find((item) => 'contractId' in item && item.contractId === contract.contractId);
          if (goal) {
            goal.status = 'cancelled';
            const actor = draft.characters.find((item) => item.characterId === goal.actorId);
            if (actor) actor.goalIds = actor.goalIds.filter((id) => id !== goal.goalId);
          }
        }
        if (terminal.activityInterruption) {
          draft.activities = draft.activities.filter((item) => item.activityId !== terminal.activityInterruption!.activityId);
          const actor = draft.characters.find((item) => item.characterId === terminal.activityInterruption!.actorId);
          if (actor) actor.activeActivityId = null;
        }
      }
      for (const item of terminal.emissions) {
        if (item.type === 'activity_interrupted') {
          push(item.type, 'contract_monthly', [cref(item.actorId), kref(item.contractId)], {
            activityId: item.activityId, actorId: item.actorId, reason: item.reason, contractId: item.contractId,
          }, item.contractId);
        } else if (item.type === 'contract_failed') {
          push(item.type, 'contract_monthly', [kref(item.contractId), cref(contract.issuerCharacterId),
            ...(contract.recipientCharacterId ? [cref(contract.recipientCharacterId)] : []),
            aref(contract.issuerAccountId), aref(contract.escrowAccountId)], {
            contractId: item.contractId, outcome: 'failed', reason: item.reason,
            settledAmount: terminal.settlement.amount, settledResourceId: terminal.settlement.resourceId,
            issuerAccountId: contract.issuerAccountId, recipientCharacterId: contract.recipientCharacterId,
            recipientAccountId: contract.recipientRewardAccountId,
          }, item.contractId);
        } else if (item.type === 'contract_completed') {
          push(item.type, 'contract_monthly', [kref(item.contractId), cref(contract.issuerCharacterId),
            cref(contract.recipientCharacterId!), aref(contract.issuerAccountId), aref(contract.recipientRewardAccountId!)], {
            contractId: item.contractId, outcome: 'completed', settledAmount: terminal.settlement.amount,
            settledResourceId: terminal.settlement.resourceId, issuerAccountId: contract.issuerAccountId,
            recipientCharacterId: contract.recipientCharacterId, recipientAccountId: contract.recipientRewardAccountId,
          }, item.contractId);
        } else {
          push(item.type, 'contract_monthly', [kref(item.contractId), aref(terminal.settlement.sourceAccountId),
            aref(terminal.settlement.destinationAccountId)], {
            contractId: item.contractId, outcome: terminal.settlement.outcome, amount: terminal.settlement.amount,
            resourceId: terminal.settlement.resourceId, sourceAccountId: terminal.settlement.sourceAccountId,
            destinationAccountId: terminal.settlement.destinationAccountId,
          }, item.contractId);
        }
      }
    };

    for (const contract of [...draft.contracts]) {
      if (contract.status !== 'accepted' || contract.objective.kind !== 'reach_province' || !contract.recipientCharacterId) continue;
      if (monthIndex > contract.deadlineMonthIndex) continue;
      const targetProvinceId = contract.objective.targetProvinceId;
      const completedGoal = draft.goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId && goal.status === 'completed');
      const arrived = events.some((event) => event.type === 'travel_edge_arrived'
        && (event.payload as { characterId?: string; toLocationId?: string }).characterId === contract.recipientCharacterId
        && (event.payload as { toLocationId?: string }).toLocationId === targetProvinceId);
      if (!completedGoal || !arrived) continue;
      settleTerminal(contract, settleContract({
        contract, outcome: 'completed', monthIndex, expectedRevision: state.revision,
        archiveFacts: factsFor(contract.contractId), goalAlreadyCompleted: true,
      }));
    }

    for (const contract of [...draft.contracts].sort((a, b) => compareStableIds(a.contractId, b.contractId))) {
      if (contract.deadlineMonthIndex >= monthIndex) continue;
      const activity = draft.activities.find((item) => 'contractId' in item && item.contractId === contract.contractId);
      settleTerminal(contract, settleContract({
        contract, outcome: 'failed', failureReason: 'deadline', monthIndex,
        expectedRevision: state.revision, archiveFacts: factsFor(contract.contractId),
        boundActivity: activity ? { activityId: activity.activityId, actorId: activity.actorId, contractId: contract.contractId } : null,
      }));
    }

    const authorizedAccounts = (characterId: M6WorldState['characters'][number]['characterId']) => {
      const authority = derivePoliticsAuthority({
        politics: draft.politics, characters: draft.characters,
        characterId, monthIndex,
      });
      return draft.economy.accounts.filter((account) => account.kind === 'settlement'
        && authority.permissions.includes(`account.spend:${account.settlementId}`));
    };
    for (const contract of [...draft.contracts].filter((item) => item.status === 'open')
      .sort((a, b) => compareStableIds(a.contractId, b.contractId))) {
      const objective = contract.objective;
      const candidates = draft.characters.filter((character) => character.status === 'living'
        && character.characterId !== draft.politics.controlledCharacterId
        && character.characterId !== contract.issuerCharacterId).map((character) => {
        const accounts = authorizedAccounts(character.characterId);
        const route = objective.kind === 'reach_province'
          ? findRoute(content.routeEdges, character.locationId, objective.targetProvinceId) : null;
        return {
          characterId: character.characterId, living: true, controlled: false,
          idle: character.activeActivityId === null, goalCount: character.goalIds.length,
          hasOtherTravelContract: draft.contracts.some((other) => other.contractId !== contract.contractId
            && other.status === 'accepted' && other.recipientCharacterId === character.characterId
            && other.objective.kind === 'reach_province'),
          canReachByDeadline: route?.status === 'already_at_target'
            ? monthIndex <= contract.deadlineMonthIndex
            : route?.status === 'found' && monthIndex + route.durationMonths <= contract.deadlineMonthIndex,
          authorizedAccountIds: accounts.map((account) => account.accountId),
          rewardAccountIds: accounts.filter((account) => account.resourceId === contract.rewardResourceId)
            .map((account) => account.accountId),
          sourceAccounts: accounts.filter((account) => objective.kind !== 'deliver_resource'
            || account.accountId !== objective.destinationAccountId)
            .map((account) => ({ accountId: account.accountId, resourceId: account.resourceId, balance: account.balance })),
        };
      });
      const candidate = selectNpcContractCandidate({
        objective, monthIndex,
        deadlineMonthIndex: contract.deadlineMonthIndex, candidates,
      });
      if (!candidate) continue;
      const recipient = draft.characters.find((character) => character.characterId === candidate.characterId)!;
      const accepted = acceptContract({
        contract, recipientCharacterId: recipient.characterId,
        authorizedRewardAccountIds: [candidate.rewardAccountId], recipientGoalCount: recipient.goalIds.length,
        recipientLocationId: recipient.locationId,
      });
      if (!accepted.ok) throw new M6MonthFailure('INVARIANT_VIOLATION', `NPC acceptance became invalid: ${accepted.code}`);
      draft.contracts = draft.contracts.map((item) => item.contractId === contract.contractId ? accepted.contract : item);
      const rewardAccount = draft.economy.accounts.find((account) => account.accountId === candidate.rewardAccountId)!;
      push('contract_accepted', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId), aref(rewardAccount.accountId),
        ...(rewardAccount.kind === 'settlement' ? [{ kind: 'settlement' as const, id: rewardAccount.settlementId }] : [])], {
        contractId: contract.contractId, recipientCharacterId: recipient.characterId, rewardAccountId: rewardAccount.accountId,
      }, contract.contractId);

      if (contract.objective.kind === 'reach_province') {
        const goalId = deriveStableId('goal', `${contract.contractId}|${recipient.characterId}`);
        const goal = {
          goalId, templateGoalId: contract.contractId, actorId: recipient.characterId,
          kind: 'reach_province' as const, targetProvinceId: contract.objective.targetProvinceId,
          contractId: contract.contractId, status: accepted.atTarget ? 'completed' as const : 'open' as const,
          cycleIndex: 0, progress: accepted.atTarget ? 1 : 0, createdMonthIndex: monthIndex, waitMonths: 0,
        };
        draft.goals.push(goal as unknown as M6WorldState['goals'][number]);
        if (accepted.atTarget) {
          const actor = draft.characters.find((item) => item.characterId === recipient.characterId)!;
          completeM3BoundGoal(
            actor as unknown as Character,
            goal as unknown as Parameters<typeof completeM3BoundGoal>[1],
          );
          settleTerminal(accepted.contract, settleContract({
            contract: accepted.contract, outcome: 'completed', monthIndex,
            expectedRevision: state.revision, archiveFacts: factsFor(contract.contractId), goalAlreadyCompleted: true,
          }));
          continue;
        }
        const started = startContractTravel({
          contract: accepted.contract, actingCharacterId: recipient.characterId,
          character: recipient as unknown as Character, goal: goal as unknown as Parameters<typeof startContractTravel>[0]['goal'], routeEdges: content.routeEdges, monthIndex,
        });
        if (!started.ok) throw new M6MonthFailure('INVARIANT_VIOLATION', `NPC route became invalid: ${started.code}`);
        const request = started.activityRequest;
        const firstEdge = content.routeEdges.find((edge) => edge.edgeId === request.edgeIds[0]);
        if (!firstEdge) throw new M6MonthFailure('INVARIANT_VIOLATION', 'NPC route omitted its first edge');
        const activityId = deriveStableId('activity', `${recipient.characterId}|${contract.contractId}`);
        recipient.goalIds = [...recipient.goalIds, goalId].sort(compareStableIds);
        recipient.activeActivityId = activityId;
        draft.activities.push({
          activityId, actorId: recipient.characterId, goalId, targetId: request.targetProvinceId,
          startMonthIndex: monthIndex, durationMonths: request.durationMonths, remainingMonths: request.durationMonths,
          progress: 0, status: 'active', outcome: null, interruptionPolicy: 'contract_terminal', resourceReservations: [],
          kind: 'travel', edgeIds: [...request.edgeIds], currentLegIndex: 0, currentLegRemaining: firstEdge.durationMonths,
          contractId: contract.contractId,
        } as unknown as M6WorldState['activities'][number]);
        push('activity_started', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId),
          { kind: 'province', id: request.targetProvinceId }], {
          characterId: recipient.characterId, goalId, activityId, kind: 'travel', targetId: request.targetProvinceId,
        }, contract.contractId);
        continue;
      }

      const deliveryId = deriveStableId('delivery', `${contract.contractId}|npc|${monthIndex}`);
      const contractFacts = factsFor(contract.contractId);
      const prepared = prepareContractDelivery({
        contract: accepted.contract, contractId: contract.contractId,
        actingCharacterId: recipient.characterId, sourceAccountId: candidate.sourceAccountId!,
        destinationAccountId: contract.objective.destinationAccountId, resourceId: contract.objective.resourceId,
        requested: contract.objective.quantity, deliveryId, monthIndex, expectedRevision: state.revision, archiveFacts: contractFacts,
      });
      if (!prepared.ok || prepared.duplicate || !prepared.economyOperation) {
        throw new M6MonthFailure('INVARIANT_VIOLATION', `NPC delivery changed after selection: ${prepared.ok ? 'duplicate' : prepared.code}`);
      }
      const moved = applyM6EconomyOperations({
        state: draft.economy, monthIndex, historyComplete: true,
        operations: [{ ...prepared.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!moved.ok || !moved.transfers[0]) throw new M6MonthFailure('INVARIANT_VIOLATION',
        `NPC delivery transfer failed after stock selection: ${moved.ok ? 'no transfer effect' : moved.code}`);
      const delivery = applyContractDeliveryEffect({
        prepared: prepared.prepared!, effect: moved.transfers[0],
        monthIndex, expectedRevision: state.revision, archiveFacts: contractFacts,
      });
      if (!delivery.ok || !delivery.settlement) throw new M6MonthFailure('INVARIANT_VIOLATION', 'NPC delivery did not complete in one transaction');
      const paid = applyM6EconomyOperations({
        state: moved.state, monthIndex, historyComplete: true,
        operations: [{ ...delivery.settlement.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!paid.ok) throw new M6MonthFailure('INVARIANT_VIOLATION', 'NPC escrow payment failed');
      draft.economy = paid.state as unknown as M6WorldState['economy'];
      draft.contracts = draft.contracts.filter((item) => item.contractId !== contract.contractId);
      const transfer = moved.transfers[0];
      push('resources_transferred', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId),
        aref(transfer.sourceAccountId), aref(transfer.destinationAccountId)], {
        sourceAccountId: transfer.sourceAccountId, destinationAccountId: transfer.destinationAccountId,
        resourceId: transfer.resourceId, requested: transfer.requested, transferred: transfer.transferred,
        shortfall: transfer.shortfall, contractId: contract.contractId, deliveryId, receiptFingerprint: delivery.receiptFingerprint,
      }, contract.contractId);
      push('contract_delivery_progressed', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId)], {
        contractId: contract.contractId, deliveryId, requested: delivery.progress.requested,
        transferred: delivery.progress.transferred, shortfall: delivery.progress.shortfall,
        cumulativeDelivered: delivery.progress.cumulativeDelivered,
      }, contract.contractId);
      push('contract_completed', 'contract_monthly', [cref(contract.issuerCharacterId), cref(recipient.characterId),
        kref(contract.contractId), aref(contract.issuerAccountId), aref(accepted.contract.recipientRewardAccountId!)], {
        contractId: contract.contractId, outcome: 'completed', settledAmount: delivery.settlement.amount,
        settledResourceId: delivery.settlement.resourceId, issuerAccountId: contract.issuerAccountId,
        recipientCharacterId: recipient.characterId, recipientAccountId: accepted.contract.recipientRewardAccountId,
      }, contract.contractId);
      push('contract_settled', 'contract_monthly', [kref(contract.contractId), aref(delivery.settlement.sourceAccountId),
        aref(delivery.settlement.destinationAccountId)], {
        contractId: contract.contractId, outcome: 'completed', amount: delivery.settlement.amount,
        resourceId: delivery.settlement.resourceId, sourceAccountId: delivery.settlement.sourceAccountId,
        destinationAccountId: delivery.settlement.destinationAccountId,
      }, contract.contractId);
    }

    const monthlyDeaths: ClanLeadershipDeath[] = [];
    const scaledRules: M2Rules = {
      ...content.m2Rules,
      mortalityBands: scaleMortalityBandsForM5(content.m2Rules.mortalityBands, state.sandbox),
    };
    resolveM1Mortality(mutable, streams, scaledRules, emitInherited, {
      beforeCharacterDied: ({ characterId }) => {
        const deathContractRefs: string[] = [];
        for (const contract of [...draft.contracts].filter((item) => item.status === 'accepted'
          && item.recipientCharacterId === characterId).sort((a, b) => compareStableIds(a.contractId, b.contractId))) {
          const activity = draft.activities.find((item) => 'contractId' in item && item.contractId === contract.contractId);
          const before = events.length;
          settleTerminal(contract, settleContract({
            contract, outcome: 'failed', failureReason: 'recipient_death', monthIndex,
            expectedRevision: state.revision, archiveFacts: factsFor(contract.contractId),
            boundActivity: activity ? { activityId: activity.activityId, actorId: activity.actorId, contractId: contract.contractId } : null,
          }), true);
          deathContractRefs.push(...events.slice(before).map((event) => event.id));
        }
        for (const captive of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
          const health = draft.healthByCharacterId[captive.characterId];
          if (!health?.captivity || health.captivity.captorCharacterId !== characterId) continue;
          const captorId = health.captivity.captorCharacterId;
          const released = releaseCaptive(health as unknown as HealthState, 'captor_died', monthIndex);
          draft.healthByCharacterId[captive.characterId] = released.state as unknown as M6WorldState['healthByCharacterId'][string];
          if (released.event !== null) {
            const event = push(released.event.type, 'captivity', [cref(captive.characterId), cref(captorId)], released.event.payload);
            deathContractRefs.push(event.id);
          }
        }
        return { causalRefs: deathContractRefs };
      },
      afterCharacterDied: ({ characterId, dyingCharacterIds, deathEventId }) => {
        monthlyDeaths.push({
          characterId: actorIdSchema.parse(characterId),
          deathEventId,
        });
        if (draft.politics.controlledCharacterId !== null
          && String(draft.politics.controlledCharacterId) === characterId) {
          const heir = selectM5SuccessionHeir(draft, characterId, dyingCharacterIds);
          draft.politics.controlledCharacterId = heir === null
            ? null
            : heir as M6WorldState['politics']['controlledCharacterId'];
          push(
            'controlled_character_changed',
            'politics_monthly',
            politicsParticipants(characterRef(characterId), ...(heir === null ? [] : [characterRef(heir)])),
            { previousCharacterId: characterId, nextCharacterId: heir, reason: 'succession' },
          );
          return { successorCharacterId: heir === null ? null : actorIdSchema.parse(heir) as ActorId };
        }
      },
    });

    // M5 clan leadership: death succession first (one event per changed clan,
    // sorted by clanId), then vacancy appointment only for clans that were
    // already leaderless at month start so one clan never emits two changes in
    // the same month.
    const clanCharacters: ClanLeadershipCharacter[] = draft.characters.map((character) => ({
      characterId: character.characterId,
      templateId: character.templateId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    }));
    const sortedDeaths = [...monthlyDeaths].sort((left, right) =>
      compareStableIds(left.characterId, right.characterId));
    const deathPass = resolveClanLeadershipOnDeath({
      clans: draft.politics.clans,
      characters: clanCharacters,
      clanMemberships: draft.politics.clanMemberships,
      parentage: draft.parentage,
      completedTeachings: draft.completedTeachings,
      deaths: sortedDeaths,
    });
    let clans = deathPass.clans.map((clan) => ({ ...clan }));
    const clanEventDrafts: {
      readonly type: string;
      readonly budgetClass: 'clan_leadership';
      readonly participants: readonly M3EntityRef[];
      readonly causalRefs: readonly string[];
      readonly payload: { readonly clanId: string };
    }[] = deathPass.events.map((event) => ({
      type: event.type,
      budgetClass: event.budgetClass,
      participants: event.participants,
      causalRefs: event.causalRefs,
      payload: event.payload,
    }));
    const vacancyCandidates = clans.filter((clan) =>
      clan.leaderCharacterId === null && (clanLeadersAtStart.get(clan.clanId) ?? null) === null);
    if (vacancyCandidates.length > 0) {
      const vacancyPass = resolveClanLeadershipVacancies({
        clans: vacancyCandidates,
        characters: clanCharacters,
        clanMemberships: draft.politics.clanMemberships,
        dyingCharacterIds: sortedDeaths.map((death) => death.characterId),
      });
      const updatedByClanId = new Map(vacancyPass.clans.map((clan) => [clan.clanId, clan]));
      clans = clans.map((clan) => {
        const updated = updatedByClanId.get(clan.clanId);
        return updated === undefined ? clan : { ...updated };
      });
      for (const event of vacancyPass.events) {
        clanEventDrafts.push({
          type: event.type,
          budgetClass: event.budgetClass,
          participants: event.participants,
          causalRefs: event.causalRefs,
          payload: event.payload,
        });
      }
    }
    clanEventDrafts.sort((left, right) => compareStableIds(left.payload.clanId, right.payload.clanId));
    for (const event of clanEventDrafts) {
      push(event.type, event.budgetClass, event.participants, event.payload, null, null, event.causalRefs);
    }
    draft.politics.clans = clans as M6WorldState['politics']['clans'];

    // Death cleanup: a dead character keeps zero health, no injuries and no
    // captivity whether or not the monthly injury stage touched them.
    for (const character of draft.characters) {
      if (character.status !== 'deceased') continue;
      const health = draft.healthByCharacterId[character.characterId];
      if (!health) continue;
      draft.healthByCharacterId[character.characterId] = recoverHealth(
        health as unknown as HealthState,
        false,
      ).state as unknown as M6WorldState['healthByCharacterId'][string];
    }

    const affected = state.characters.filter((character) => character.status === 'living'
      && draft.characters.find((item) => item.characterId === character.characterId)?.status !== 'living')
      .map((character) => character.characterId);
    const politics = resolvePoliticsMonth({
      politics: draft.politics as unknown as PoliticsState,
      characters: draft.characters.map(({ characterId, status, birthMonthIndex }) => ({ characterId, status, birthMonthIndex })),
      parentage: draft.parentage,
      completedTeachings: draft.completedTeachings,
      monthIndex,
      affectedCharacterIds: affected.map((id) => actorIdSchema.parse(id)),
    });
    if (!politics.ok) throw new M6MonthFailure('MONTH_EVENT_BUDGET_EXCEEDED', 'Politics monthly budget exceeded');
    draft.politics = politics.politics as unknown as M6WorldState['politics'];
    for (const event of politics.events) {
      if (event.type === 'delegation_revoked') {
        const payload = event.payload as {
          delegationId: string; officeId: string; grantorId: string; delegateId: string;
          permissions: readonly string[]; expiresMonthIndex: number | null; reason: 'explicit' | 'death' | 'expiry';
        };
        push(event.type, event.budgetClass, [
          { kind: 'office', id: payload.officeId },
          cref(payload.grantorId),
          cref(payload.delegateId),
          { kind: 'delegation', id: payload.delegationId },
        ], payload);
        continue;
      }
      push(event.type, event.budgetClass, event.participants, event.payload);
    }

    if (draft.politics.controlledCharacterId !== null) idleAtStart.delete(draft.politics.controlledCharacterId);
    runM1IdleDecisions(mutable, content, streams, idleAtStart, emitInherited, { allowTravelStarts: false });
    draft.rng = streams.snapshot();

    // M6 stages M6-1..M6-6 are appended after every frozen M5 phase and
    // before the budget validation (design §5). M6-1's institution economy and
    // research advance share one per-(settlement, resource) ledger entry pair.
    const civicsResult = runM6CivicsMonthly({
      monthIndex,
      controlledCharacterId: draft.politics.controlledCharacterId === null
        ? null
        : String(draft.politics.controlledCharacterId),
      characters: m6MonthlyCharacters(draft),
      clans: draft.politics.clans.map((clan) => ({
        clanId: clan.clanId,
        leaderCharacterId: clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId),
      })),
      clanMemberships: draft.politics.clanMemberships.map((membership) => ({
        clanId: membership.clanId,
        characterId: String(membership.characterId),
        status: membership.status,
      })),
      offices: draft.politics.offices.map((office) => ({
        officeId: office.officeId,
        settlementId: office.settlementId,
        holderId: office.holderId === null ? null : String(office.holderId),
        mutuallyExclusiveGroupId: office.mutuallyExclusiveGroupId,
      })),
      memberships: draft.politics.memberships.map((membership) => ({
        officeId: membership.officeId,
        characterId: String(membership.characterId),
        status: membership.status,
      })),
      settlementAuthorityById: { ...draft.politics.settlementAuthorityById },
      delegations: draft.politics.delegations.map((delegation) => ({
        officeId: delegation.officeId,
        grantorId: String(delegation.grantorId),
        delegateId: String(delegation.delegateId),
        permissions: [...delegation.permissions],
        expiresMonthIndex: delegation.expiresMonthIndex,
      })),
      settlements: draft.economy.settlements.map((settlement) => ({
        settlementId: settlement.settlementId,
        provinceId: settlement.provinceId,
        population: settlement.population,
      })),
      accounts: draft.economy.accounts
        .filter((account) => account.kind === 'settlement')
        .map((account) => ({
          settlementId: account.kind === 'settlement' ? account.settlementId : '',
          resourceId: account.resourceId,
          balance: account.balance,
        })),
      civics: draft.civics as unknown as CivicsMonthlyInput['civics'],
      teachingCompletions: draft.completedTeachings.map((record) => ({
        teacherId: String(record.teacherId),
        learnerId: String(record.learnerId),
      })),
      content: civicsContent,
      rng: streams,
    });
    let stageEconomy = structuredClone(draft.economy) as M6WorldState['economy'];
    for (const addition of civicsResult.villageAdditions) {
      stageEconomy.settlements.push({
        settlementId: addition.settlement.settlementId,
        provinceId: addition.settlement.provinceId,
        population: addition.settlement.population,
      });
      for (const account of addition.accounts) {
        stageEconomy.accounts.push({
          kind: 'settlement',
          accountId: account.accountId,
          settlementId: account.settlementId,
          resourceId: account.resourceId as M6WorldState['economy']['accounts'][number]['resourceId'],
          balance: 0,
        });
      }
    }
    if (civicsResult.settlementUpdates.length > 0) {
      const populationUpdates = new Map(civicsResult.settlementUpdates.map((entry) => [entry.settlementId, entry.population]));
      stageEconomy = {
        ...stageEconomy,
        settlements: stageEconomy.settlements.map((settlement) => {
          const nextPopulation = populationUpdates.get(settlement.settlementId);
          return nextPopulation === undefined ? settlement : { ...settlement, population: nextPopulation };
        }),
      };
    }
    if (civicsResult.economyOperations.length > 0) {
      const applied = applyM6EconomyOperations({
        state: stageEconomy,
        monthIndex,
        historyComplete: true,
        operations: civicsResult.economyOperations.map((operation) => operation.kind === 'transfer_resources'
          ? {
            kind: 'transfer_resources' as const,
            sourceAccountId: operation.sourceAccountId,
            destinationAccountId: operation.destinationAccountId,
            resourceId: operation.resourceId,
            quantity: operation.quantity,
            commandExecutionId: monthlyId,
          }
          : {
            kind: operation.kind,
            settlementId: operation.settlementId,
            resourceId: operation.resourceId,
            amount: operation.amount,
          }),
        commandExecutionId: monthlyId,
      });
      if (!applied.ok) {
        throw new M6MonthFailure(
          applied.code === 'BUDGET_HISTORY_INCOMPLETE' || applied.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
            ? applied.code : 'INVARIANT_VIOLATION',
          `M6 civics economy rejected: ${applied.code}`,
        );
      }
      stageEconomy = applied.state as unknown as M6WorldState['economy'];
    }
    draft.economy = stageEconomy;
    draft.civics = civicsResult.civics as unknown as M6WorldState['civics'];
    if (civicsResult.politicsAdditions.offices.length > 0 || civicsResult.politicsAdditions.memberships.length > 0) {
      draft.politics = {
        ...draft.politics,
        offices: [
          ...draft.politics.offices,
          ...civicsResult.politicsAdditions.offices.map((office) => ({
            officeId: office.officeId,
            settlementId: office.settlementId,
            holderId: office.holderId === null ? null : actorIdSchema.parse(office.holderId),
            mutuallyExclusiveGroupId: office.mutuallyExclusiveGroupId,
          })),
        ],
        memberships: [
          ...draft.politics.memberships,
          ...civicsResult.politicsAdditions.memberships.map((membership) => ({
            officeId: membership.officeId,
            characterId: actorIdSchema.parse(membership.characterId),
            status: membership.status,
          })),
        ],
        settlementAuthorityById: {
          ...draft.politics.settlementAuthorityById,
          ...civicsResult.politicsAdditions.settlementAuthorityById,
        },
      };
    }
    for (const event of civicsResult.events) {
      push(
        event.type,
        event.budgetClass as M6BudgetClass,
        event.participants.map((participant) => ({ kind: participant.kind, id: participant.id })) as unknown as M3EntityRef[],
        event.payload,
        null,
        null,
        event.causalRefs ?? [],
      );
    }
    draft.rng = streams.snapshot();

    const eventBudget = checkM6EventBudget({
      monthIndex, historyComplete: true,
      unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
      ...(archive.budget.migrationSourceMonthEventCount === undefined
        ? {}
        : { migrationSourceMonthEventCount: archive.budget.migrationSourceMonthEventCount }),
      emissions,
    });
    if (!eventBudget.ok) throw new M6MonthFailure(eventBudget.code, 'The month exceeds the M5 event budget');
    const monthLedgerCount = draft.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
    const retainedSuffixCount = draft.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length;
    if (!checkM6LedgerBudgets(monthIndex, monthLedgerCount, retainedSuffixCount)) {
      throw new M6MonthFailure('LEDGER_MONTH_BUDGET_EXCEEDED', 'The month exceeds the M6 ledger budget');
    }
    draft.revision += 1;
    rebuildCurrentMonthCounters(draft);
    draft.currentMonthBirthCount = events.filter((event) => event.type === 'character_born').length;
    draft.currentMonthCommandExecutionIds = [monthlyId as unknown as CommandId];
    draft.commandLog.push({
      commandId: monthlyId as unknown as CommandId,
      fingerprint: hashCanonical({ kind: 'advance_m6_month', monthIndex }),
      revisionAfter: draft.revision,
      monthsAdvanced: 1,
    });
    if (draft.commandLog.length > MAX_COMMAND_LOG) draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
    schema.parse(draft);
    validatedStateOverlays?.set(draft, overlayKey);

    const controlledDied = controlledAtStart !== null && affected.includes(controlledAtStart);
    const focusedDied = focusedAtStart !== null && affected.includes(focusedAtStart);
    if (input.interruptionPolicy === 'important-events' && (controlledDied || focusedDied)) {
      const deceasedId = controlledDied ? controlledAtStart! : focusedAtStart!;
      const death = events.find((event) => event.type === 'character_died'
        && (event as { payload: { characterId?: string } }).payload.characterId === deceasedId);
      if (death) {
        return {
          result: {
            status: 'interrupted', monthIndex, revision: draft.revision,
            pauseReason: controlledDied ? 'CONTROLLED_CHARACTER_DIED' : 'FOCUSED_CHARACTER_DIED',
            eventId: death.id, events,
          },
          state: draft,
        };
      }
    }
    return { result: { status: 'applied', monthIndex, revision: draft.revision, events }, state: draft };
  } catch (error) {
    if (error instanceof M6MonthFailure) return rejectMonth(error.code, error.message);
    return rejectMonth('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'M5 monthly transaction failed');
  }
}

/**
 * Top-level monthly advance entry point. Always runs the full strict
 * month-start validation of `input.state`: the validation skip is scoped to
 * a single top-level advance command and is passed only to the internal
 * function by `executeM6Command`.
 */
export function advanceM6Month(input: {
  readonly state: M6WorldState;
  readonly archive: M6ArchiveBudgetContext;
  readonly interruptionPolicy: 'none' | 'important-events';
}): M6MonthlyOutcome {
  return advanceM6MonthInternal(input, null);
}
