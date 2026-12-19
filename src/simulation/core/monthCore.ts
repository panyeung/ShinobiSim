import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import { applyM6EconomyOperations, settleM6EconomyMonth, type M6EconomyOperation } from './m6Engine';
import { compareStableIds, deriveStableId } from './ids';
import {
  M6_MAX_INSTITUTIONS,
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
  M6_MAX_SETTLEMENTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_TRUCES,
  M6_MAX_VILLAGES,
  M6_MAX_WARS,
  M6_RESOURCE_IDS,
  type M6WorldState,
} from './m6Types';
import { m4Content, type M4Content } from './m4Content';
import { m5Content, type M5Content } from './m5Content';
import { m6Content, type M6Content } from './m6Content';
import { findContentRegistry, type ContentRegistry, type M2Rules } from './registry';
import { RngStreams } from './rng';
import {
  actorIdSchema,
  type ActorId,
  type Character,
  type WorldEvent,
  type WorldState,
} from './types';
import {
  runM6CivicsMonthly,
  type CivicsMonthlyCharacter,
  type CivicsMonthlyContent,
  type CivicsMonthlyInput,
  type M6CivicsMonthlyResult,
} from '../civics/monthly';
import type { CivicsInstitutionBlueprintContent } from '../civics/institutions';
import type { CivicsKnowledgeContentEntry } from '../civics/knowledge';
import {
  completeM3BoundGoal,
  progressM1Activities,
  resolveM1Mortality,
  runM1IdleDecisions,
  type MonthlyEventInput,
} from '../characters/monthly';
import {
  effectiveAttribute,
  escapeResult,
  recoverHealth,
  releaseCaptive,
  type HealthState,
  type Injury,
} from '../health/health';
import { derivePoliticsAuthority } from '../politics/authority';
import { politicsParticipants } from '../politics/events';
import { resolvePoliticsMonth } from '../politics/monthly';
import { selectPoliticsSuccessionHeir } from '../politics/succession';
import {
  resolveClanLeadershipOnDeath,
  resolveClanLeadershipVacancies,
  type ClanLeadershipCharacter,
  type ClanLeadershipDeath,
} from '../politics/clanLeadership';
import type { PoliticsState } from '../politics/types';
import {
  acceptContract,
  applyContractDeliveryEffect,
  prepareContractDelivery,
  selectNpcContractCandidate,
  settleContract,
  startContractTravel,
} from '../contracts';
import { findRoute } from '../travel/pathfinding';
import { scaleMortalityBandsForM5 } from '../sandbox/m5Sandbox';
import type { M3ArchivedContractFacts } from '../contracts/archiveFacts';

// ---------------------------------------------------------------------------
// Generation-agnostic monthly assembly contract (R1 lift, design §2.4)
// ---------------------------------------------------------------------------

export interface GenerationEntityRef {
  readonly kind: string;
  readonly id: string;
}

export interface GenerationIssue {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

export interface GenerationEventDraft {
  readonly type: string;
  readonly budgetClass: string;
  readonly participants: readonly GenerationEntityRef[];
  readonly payload: object;
  readonly causalRefs?: readonly string[];
}

export interface GenerationEvent {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly payload: unknown;
  readonly participants: readonly GenerationEntityRef[];
  readonly causalRefs: readonly string[];
  readonly visibility: string;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly eventFormatVersion: number;
}

export interface GenerationBudgetEmission {
  readonly budgetClass: string;
  readonly source: string;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
}

export interface GenerationArchiveBudgetContext {
  readonly worldId: string;
  readonly headRevision: number;
  readonly contractFactsById?: Readonly<Record<string, M3ArchivedContractFacts>>;
  readonly budget: {
    readonly monthIndex: number;
    readonly targetMonthStatus: 'current' | 'next';
    readonly unclassifiedLegacyEvents: number;
    readonly migrationSourceMonthEventCount?: number;
    readonly emissions: readonly GenerationBudgetEmission[];
    readonly activeContractIdsAtMonthEntry: readonly string[];
    readonly ledgerEntryCount: number;
    readonly retainedLedgerSuffixCount: number;
  };
}

/**
 * Structural base shared by the frozen M6 world state and the M7 world state:
 * every field except the version literals, the event array and the
 * month-event counter, which monthCore works with through the injected hooks.
 */
export type GenerationStateBase = Omit<
  M6WorldState,
  'schemaVersion' | 'engineVersion' | 'events' | 'currentMonthEventCount'
>;

/** Working state type inside monthCore (base fields + generic event slots). */
export type GenerationState = GenerationStateBase & {
  schemaVersion: number;
  engineVersion: string;
  events: GenerationEvent[];
  currentMonthEventCount: number;
};

/** Atomic monthly rejection (same semantics as the frozen M6MonthFailure). */
export class M7MonthFailure extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface GenerationEconomyStageContext<T extends GenerationStateBase> {
  readonly draft: T;
  readonly monthIndex: number;
  readonly monthlyId: string;
}

export interface GenerationEconomySummary {
  readonly settlementId: string;
  readonly resources: readonly {
    readonly resourceId: string;
    readonly produced: number;
    readonly requested: number;
    readonly consumed: number;
    readonly shortfall: number;
    readonly balanceAfter: number;
  }[];
}

export type GenerationEconomyResult =
  | {
    readonly ok: true;
    readonly economy: GenerationState['economy'];
    readonly summaries: readonly GenerationEconomySummary[];
  }
  | { readonly ok: false; readonly code: string };

export interface GenerationEconomyHelper {
  /** Applies M6 economy operations (production/consumption/taxes) and writes the draft back. */
  applyOperations(
    operations: readonly M6EconomyOperation[],
    commandExecutionId?: string | null,
  ): ReturnType<typeof applyM6EconomyOperations>;
}

export interface GenerationExtraStageContext<T extends GenerationStateBase, E> {
  readonly draft: T;
  readonly streams: RngStreams;
  readonly monthIndex: number;
  readonly monthlyId: string;
  readonly events: readonly E[];
  readonly push: (
    type: string,
    participants: readonly GenerationEntityRef[],
    payload: object,
    causalRefs?: readonly string[],
  ) => E;
  readonly economy: GenerationEconomyHelper;
}

export interface GenerationFinalizeContext<T extends GenerationStateBase, E> {
  readonly draft: T;
  readonly events: readonly E[];
  readonly emissions: readonly GenerationBudgetEmission[];
  readonly archive: GenerationArchiveBudgetContext;
  readonly monthIndex: number;
  readonly monthlyId: string;
  readonly streams: RngStreams;
}

export interface GenerationMonthInput<T extends GenerationStateBase, E = GenerationEvent> {
  readonly state: T;
  readonly archive: GenerationArchiveBudgetContext;
  readonly interruptionPolicy: 'none' | 'important-events';
  /** Command-execution ID prefix for the derived monthly execution ID (e.g. `m7-month`). */
  readonly commandPrefix: string;
  readonly validateEntry: (state: T) => readonly GenerationIssue[] | null;
  readonly validateExit: (draft: T) => readonly GenerationIssue[] | null;
  readonly appendEvent: (draft: T, draftEvent: GenerationEventDraft, commandExecutionId: string) => E;
  /** Default monthly budget class for an extra-stage event type. */
  readonly budgetClassOf: (type: string) => string;
  readonly settleEconomy: (ctx: GenerationEconomyStageContext<T>) => GenerationEconomyResult;
  readonly extraStages?: (ctx: GenerationExtraStageContext<T, E>) => void;
  /** Counters rebuild + event/ledger budget validation + revision/command-log finalize. */
  readonly finalize: (ctx: GenerationFinalizeContext<T, E>) => void;
  /** Realm-bound characters stay out of idle decisions, NPC contract candidates and arrival checks. */
  readonly isRealmBound?: (characterId: string) => boolean;
}

export type GenerationMonthlyResult<E> =
  | {
    readonly status: 'applied';
    readonly monthIndex: number;
    readonly revision: number;
    readonly events: E[];
  }
  | {
    readonly status: 'interrupted';
    readonly monthIndex: number;
    readonly revision: number;
    readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';
    readonly eventId: string;
    readonly events: E[];
  }
  | {
    readonly status: 'rejected';
    readonly monthIndex: number;
    readonly revision: number;
    readonly code: string;
    readonly message: string;
  };

export interface GenerationMonthlyOutcome<T extends GenerationStateBase, E = GenerationEvent> {
  readonly result: GenerationMonthlyResult<E>;
  readonly state: T;
}

// ---------------------------------------------------------------------------
// Helpers lifted from the frozen M6 assembly (shared by the monthly pipeline)
// ---------------------------------------------------------------------------

const PULSE_STREAM = 'world.pulse';
const ESCAPE_STREAM = 'captivity.escape';

type EventView = { readonly id: string; readonly type: string; readonly payload?: unknown };

function viewEvent<E>(event: E): EventView {
  return event as unknown as EventView;
}

function formatIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function characterRef(id: string): { readonly kind: 'character'; readonly id: string } {
  return { kind: 'character', id };
}
/** Reuses the approved M2/M3 politics succession ranking for every M5 death pass. */
function selectM5SuccessionHeir(
  state: Pick<GenerationState, 'characters' | 'parentage' | 'completedTeachings'>,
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

function guardsFor(
  characters: GenerationState['characters'],
  health: GenerationState['healthByCharacterId'],
  captorCharacterId: string,
): 0 | 1 {
  const captor = characters.find((character) => character.characterId === captorCharacterId);
  const captorHealth = health[captorCharacterId];
  if (!captor || captor.status !== 'living' || !captorHealth) return 0;
  if (captorHealth.vitality <= 0 || captorHealth.captivity !== null) return 0;
  return 1;
}

function canonicalDraftParticipants(
  refs: readonly GenerationEntityRef[],
): GenerationEntityRef[] {
  const byKey = new Map<string, GenerationEntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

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

function m6SkillXPOf(character: GenerationState['characters'][number]): number {
  const skills = character.skills as unknown as Record<string, { readonly xp?: number } | undefined>;
  return ['taijutsu', 'ninjutsu', 'genjutsu']
    .reduce((total, skillId) => total + (skills[skillId]?.xp ?? 0), 0);
}
function m6MonthlyCharacters(state: GenerationState): CivicsMonthlyCharacter[] {
  return state.characters.map((character) => ({
    characterId: character.characterId,
    alive: character.status === 'living',
    ageMonths: character.ageMonths,
    locationId: character.locationId,
    imprisoned: Boolean(state.healthByCharacterId[character.characterId]?.captivity),
    skillXP: m6SkillXPOf(character),
  }));
}

/**
 * Shared M6 civics gluing (lifted once from the frozen m6Engine monthly tail):
 * installs the frozen `runM6CivicsMonthly` result into the draft through the
 * core's injected `push` helper (economy, civics, politics additions and
 * events). The frozen M6 engine keeps its own inline copy untouched.
 */
function applyM6CivicsMonth(
  draft: GenerationState,
  civicsResult: M6CivicsMonthlyResult,
  ctx: {
    readonly monthIndex: number;
    readonly monthlyId: string;
    readonly push: (
      type: string,
      budgetClass: string,
      participants: readonly GenerationEntityRef[],
      payload: object,
      contractId?: string | null,
      settlementId?: string | null,
      causalRefs?: readonly string[],
    ) => unknown;
  },
): void {
  const { monthIndex, monthlyId, push } = ctx;
  let stageEconomy = structuredClone(draft.economy) as GenerationState['economy'];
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
        resourceId: account.resourceId as GenerationState['economy']['accounts'][number]['resourceId'],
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
      throw new M7MonthFailure(
        applied.code === 'BUDGET_HISTORY_INCOMPLETE' || applied.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? applied.code : 'INVARIANT_VIOLATION',
        `M6 civics economy rejected: ${applied.code}`,
      );
    }
    stageEconomy = applied.state as unknown as GenerationState['economy'];
  }
  draft.economy = stageEconomy;
  draft.civics = civicsResult.civics as unknown as GenerationState['civics'];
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
      event.budgetClass as string,
      event.participants.map((participant) => ({ kind: participant.kind, id: participant.id })),
      event.payload,
      null,
      null,
      event.causalRefs ?? [],
    );
  }

}

/**
 * Generation-compatible M6 economy settlement (lifted from the frozen M6
 * monthly economy stage): settles every settlement's production/consumption
 * for the next month and returns the summaries whose `settlement_month_settled`
 * events the core pushes. M7 reuses the unchanged M6 economy slice.
 */
export function settleGenerationEconomyMonth<T extends GenerationStateBase>(
  ctx: GenerationEconomyStageContext<T>,
): GenerationEconomyResult {
  const registry = findContentRegistry(ctx.draft.content.hash);
  const map = registry?.m3Map();
  if (!registry || !map) return { ok: false, code: 'INVARIANT_VIOLATION' };
  let m6Pack: M6Content;
  try {
    m6Pack = m6Content(registry);
  } catch (error) {
    return { ok: false, code: error instanceof Error ? error.message : 'INVALID_STATE' };
  }
  const civicsContent = buildM6CivicsContent(registry, m6Pack);
  const villageRates = civicsContent.rules.villageRates;
  const frozenById = new Map(map.settlements.map((settlement) => [settlement.settlementId, settlement]));
  const economyResult = settleM6EconomyMonth({
    state: ctx.draft.economy,
    monthIndex: ctx.monthIndex,
    commandExecutionId: ctx.monthlyId,
    historyComplete: true,
    settlements: ctx.draft.economy.settlements.map((settlement) => {
      const frozen = frozenById.get(settlement.settlementId);
      if (frozen) {
        return {
          settlementId: settlement.settlementId,
          resources: frozen.economy.map(({ resourceId, productionPerMonth, consumptionPerMonth }) => ({
            resourceId: resourceId as 'shinobi-m3:resource-food' | 'shinobi-m3:resource-materials' | 'shinobi-m3:resource-currency',
            productionPerMonth,
            consumptionPerMonth,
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
  if (!economyResult.ok) return { ok: false, code: economyResult.code };
  return { ok: true, economy: economyResult.state, summaries: economyResult.summaries };
}

// ---------------------------------------------------------------------------
// Monthly assembly (lifted from m6Engine.advanceM6MonthInternal, R1)
// ---------------------------------------------------------------------------

/**
 * Runs one generation month: the frozen M1-M5 stages in their exact order
 * (month_advanced, activities, health recovery, NPC escape, economy, contract
 * settlement/acceptance, mortality/succession, health cleanup, politics month,
 * idle decisions), then the M6 civics stage (`runM6CivicsMonthly` +
 * `applyM6CivicsMonth`), then the generation `extraStages` hook, the
 * `finalize` hook and `validateExit`. Every producer runs on a clone; the
 * whole month commits one revision or rejects untouched with `M7MonthFailure`.
 */
export function advanceGenerationMonth<T extends GenerationStateBase, E = GenerationEvent>(
  input: GenerationMonthInput<T, E>,
): GenerationMonthlyOutcome<T, E> {
  const { state, archive } = input;
  const monthIndex = state.clock.monthIndex + 1;
  const rejectMonth = (code: string, message: string): GenerationMonthlyOutcome<T, E> => ({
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
  // M4/M5 content presence is checked above so a missing pack rejects before
  // any draft is created; the month itself only drives the frozen M1/M3/M5
  // stage helpers and the M6 civics stage.
  void m4Pack;
  void m5Pack;
  void map;
  const entryIssues = input.validateEntry(state);
  if (entryIssues !== null) return rejectMonth('INVARIANT_VIOLATION', formatIssues(entryIssues));

  const draft = structuredClone(state) as unknown as GenerationState;
  const mutable = draft as unknown as WorldState;
  const monthlyId = deriveStableId('cmd', `${input.commandPrefix}|${state.worldId}|${monthIndex}`);
  const streams = RngStreams.fromSnapshot(draft.rng);
  const events: E[] = [];
  const emissions: GenerationBudgetEmission[] = [...archive.budget.emissions];
  const push = (type: string, budgetClass: string, participants: readonly GenerationEntityRef[], payload: object,
    contractId: string | null = null, settlementId: string | null = null, causalRefs: readonly string[] = []): E => {
    const event = input.appendEvent(draft as unknown as T, {
      type,
      budgetClass,
      participants: canonicalDraftParticipants(participants),
      payload,
      causalRefs,
    }, monthlyId);
    events.push(event);
    emissions.push({ budgetClass, source: 'advance', commandExecutionId: monthlyId, contractId, settlementId });
    return event;
  };
  const cref = (id: string): GenerationEntityRef => ({ kind: 'character', id });
  const kref = (id: string): GenerationEntityRef => ({ kind: 'contract', id });
  const aref = (id: string): GenerationEntityRef => ({ kind: 'account', id });
  const factsFor = (id: string): M3ArchivedContractFacts => {
    const facts = archive.contractFactsById?.[id];
    if (!facts || facts.headRevision !== state.revision) throw new M7MonthFailure('BUDGET_HISTORY_INCOMPLETE', `Missing archive facts for ${id}`);
    return facts;
  };
  try {
    const realmBound = input.isRealmBound ?? ((): boolean => false);
    const controlledAtStart = draft.politics.controlledCharacterId;
    const focusedAtStart = draft.focusCharacterId;
    const idleAtStart = new Set(draft.characters.filter((character) => character.status === 'living'
      && character.activeActivityId === null && character.characterId !== controlledAtStart
      && !realmBound(character.characterId)).map((character) => character.characterId));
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
      if (!health) throw new M7MonthFailure('INVARIANT_VIOLATION', 'Missing health entry during recovery');
      const recovered = recoverHealth(health as unknown as HealthState, character.status === 'living');
      draft.healthByCharacterId[character.characterId] = recovered.state as unknown as GenerationState['healthByCharacterId'][string];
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
      if (!captor || !captorHealth) throw new M7MonthFailure('INVARIANT_VIOLATION', 'A captive has no resolvable captor');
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

    const economyResult = input.settleEconomy({
      draft: draft as unknown as T,
      monthIndex,
      monthlyId,
    });
    if (!economyResult.ok) throw new M7MonthFailure(
      economyResult.code === 'BUDGET_HISTORY_INCOMPLETE' || economyResult.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? economyResult.code : 'INVARIANT_VIOLATION', `Economy settlement rejected: ${economyResult.code}`);
    draft.economy = economyResult.economy as unknown as GenerationState['economy'];
    for (const summary of economyResult.summaries) push('settlement_month_settled', 'economy_monthly', [
      { kind: 'settlement', id: summary.settlementId }, ...draft.economy.accounts
        .filter((account) => account.kind === 'settlement' && account.settlementId === summary.settlementId)
        .map((account) => aref(account.accountId)),
    ], { settlementId: summary.settlementId, resources: summary.resources }, null, summary.settlementId);

    const settleTerminal = (contract: GenerationState['contracts'][number], terminal: ReturnType<typeof settleContract>, deathCleanup = false): void => {
      if (!terminal.ok) throw new M7MonthFailure(
        terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
          ? 'BUDGET_HISTORY_INCOMPLETE' : terminal.code === 'CONTRACT_ALREADY_TERMINAL'
            ? terminal.code : 'INVARIANT_VIOLATION', `Contract settlement rejected: ${terminal.code}`);
      const paid = applyM6EconomyOperations({
        state: draft.economy, monthIndex, historyComplete: true,
        operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!paid.ok) throw new M7MonthFailure(
        paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? paid.code : 'INVARIANT_VIOLATION', `Contract settlement operation rejected: ${paid.code}`);
      draft.economy = paid.state as unknown as GenerationState['economy'];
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
      const arrived = !realmBound(contract.recipientCharacterId)
        && events.some((event) => viewEvent(event).type === 'travel_edge_arrived'
          && (viewEvent(event).payload as { characterId?: string; toLocationId?: string }).characterId === contract.recipientCharacterId
          && (viewEvent(event).payload as { toLocationId?: string }).toLocationId === targetProvinceId);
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

    const authorizedAccounts = (characterId: GenerationState['characters'][number]['characterId']) => {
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
        && character.characterId !== contract.issuerCharacterId
        && !realmBound(character.characterId)).map((character) => {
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
      if (!accepted.ok) throw new M7MonthFailure('INVARIANT_VIOLATION', `NPC acceptance became invalid: ${accepted.code}`);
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
        draft.goals.push(goal as unknown as GenerationState['goals'][number]);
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
        if (!started.ok) throw new M7MonthFailure('INVARIANT_VIOLATION', `NPC route became invalid: ${started.code}`);
        const request = started.activityRequest;
        const firstEdge = content.routeEdges.find((edge) => edge.edgeId === request.edgeIds[0]);
        if (!firstEdge) throw new M7MonthFailure('INVARIANT_VIOLATION', 'NPC route omitted its first edge');
        const activityId = deriveStableId('activity', `${recipient.characterId}|${contract.contractId}`);
        recipient.goalIds = [...recipient.goalIds, goalId].sort(compareStableIds);
        recipient.activeActivityId = activityId;
        draft.activities.push({
          activityId, actorId: recipient.characterId, goalId, targetId: request.targetProvinceId,
          startMonthIndex: monthIndex, durationMonths: request.durationMonths, remainingMonths: request.durationMonths,
          progress: 0, status: 'active', outcome: null, interruptionPolicy: 'contract_terminal', resourceReservations: [],
          kind: 'travel', edgeIds: [...request.edgeIds], currentLegIndex: 0, currentLegRemaining: firstEdge.durationMonths,
          contractId: contract.contractId,
        } as unknown as GenerationState['activities'][number]);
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
        throw new M7MonthFailure('INVARIANT_VIOLATION', `NPC delivery changed after selection: ${prepared.ok ? 'duplicate' : prepared.code}`);
      }
      const moved = applyM6EconomyOperations({
        state: draft.economy, monthIndex, historyComplete: true,
        operations: [{ ...prepared.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!moved.ok || !moved.transfers[0]) throw new M7MonthFailure('INVARIANT_VIOLATION',
        `NPC delivery transfer failed after stock selection: ${moved.ok ? 'no transfer effect' : moved.code}`);
      const delivery = applyContractDeliveryEffect({
        prepared: prepared.prepared!, effect: moved.transfers[0],
        monthIndex, expectedRevision: state.revision, archiveFacts: contractFacts,
      });
      if (!delivery.ok || !delivery.settlement) throw new M7MonthFailure('INVARIANT_VIOLATION', 'NPC delivery did not complete in one transaction');
      const paid = applyM6EconomyOperations({
        state: moved.state, monthIndex, historyComplete: true,
        operations: [{ ...delivery.settlement.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!paid.ok) throw new M7MonthFailure('INVARIANT_VIOLATION', 'NPC escrow payment failed');
      draft.economy = paid.state as unknown as GenerationState['economy'];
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
          deathContractRefs.push(...events.slice(before).map((event) => viewEvent(event).id));
        }
        for (const captive of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
          const health = draft.healthByCharacterId[captive.characterId];
          if (!health?.captivity || health.captivity.captorCharacterId !== characterId) continue;
          const captorId = health.captivity.captorCharacterId;
          const released = releaseCaptive(health as unknown as HealthState, 'captor_died', monthIndex);
          draft.healthByCharacterId[captive.characterId] = released.state as unknown as GenerationState['healthByCharacterId'][string];
          if (released.event !== null) {
            const event = push(released.event.type, 'captivity', [cref(captive.characterId), cref(captorId)], released.event.payload);
            deathContractRefs.push(viewEvent(event).id);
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
            : heir as GenerationState['politics']['controlledCharacterId'];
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
      readonly participants: readonly GenerationEntityRef[];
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
    draft.politics.clans = clans as GenerationState['politics']['clans'];

    // Death cleanup: a dead character keeps zero health, no injuries and no
    // captivity whether or not the monthly injury stage touched them.
    for (const character of draft.characters) {
      if (character.status !== 'deceased') continue;
      const health = draft.healthByCharacterId[character.characterId];
      if (!health) continue;
      draft.healthByCharacterId[character.characterId] = recoverHealth(
        health as unknown as HealthState,
        false,
      ).state as unknown as GenerationState['healthByCharacterId'][string];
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
    if (!politics.ok) throw new M7MonthFailure('MONTH_EVENT_BUDGET_EXCEEDED', 'Politics monthly budget exceeded');
    draft.politics = politics.politics as unknown as GenerationState['politics'];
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
    applyM6CivicsMonth(draft, civicsResult, { monthIndex, monthlyId, push });
    draft.rng = streams.snapshot();

    // M7-generation stages (extraStages) run after every frozen M5/M6 phase
    // and before the generation finalize hook (counters + budget validation).
    if (input.extraStages !== undefined) {
      const extraPush = (type: string, participants: readonly GenerationEntityRef[], payload: object,
        causalRefs: readonly string[] = []): E =>
        push(type, input.budgetClassOf(type), participants, payload, null, null, causalRefs);
      const economy: GenerationEconomyHelper = {
        applyOperations: (operations, commandExecutionId = null) => {
          const applied = applyM6EconomyOperations({
            state: draft.economy,
            monthIndex,
            historyComplete: true,
            operations,
            commandExecutionId,
          });
          if (applied.ok) draft.economy = applied.state;
          return applied;
        },
      };
      input.extraStages({
        draft: draft as unknown as T,
        streams,
        monthIndex,
        monthlyId,
        events,
        push: extraPush,
        economy,
      });
    }
    draft.rng = streams.snapshot();

    input.finalize({
      draft: draft as unknown as T,
      events,
      emissions,
      archive,
      monthIndex,
      monthlyId,
      streams,
    });
    const exitIssues = input.validateExit(draft as unknown as T);
    if (exitIssues !== null) throw new M7MonthFailure('INVARIANT_VIOLATION', formatIssues(exitIssues));

    const controlledDied = controlledAtStart !== null && affected.includes(controlledAtStart);
    const focusedDied = focusedAtStart !== null && affected.includes(focusedAtStart);
    if (input.interruptionPolicy === 'important-events' && (controlledDied || focusedDied)) {
      const deceasedId = controlledDied ? controlledAtStart! : focusedAtStart!;
      const death = events.find((event) => {
        const view = viewEvent(event);
        return view.type === 'character_died'
          && (view.payload as { characterId?: string }).characterId === deceasedId;
      });
      if (death) {
        return {
          result: {
            status: 'interrupted', monthIndex, revision: draft.revision,
            pauseReason: controlledDied ? 'CONTROLLED_CHARACTER_DIED' : 'FOCUSED_CHARACTER_DIED',
            eventId: viewEvent(death).id, events,
          },
          state: draft as unknown as T,
        };
      }
    }
    return {
      result: { status: 'applied', monthIndex, revision: draft.revision, events },
      state: draft as unknown as T,
    };
  } catch (error) {
    if (error instanceof M7MonthFailure) return rejectMonth(error.code, error.message);
    return rejectMonth('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'M7 monthly transaction failed');
  }
}

