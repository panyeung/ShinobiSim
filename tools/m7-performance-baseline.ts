/**
 * M7 performance baseline (M7-C13, design §1.2/§10/§3.7, D33, M7-T-25).
 *
 * Measures a supernatural-active M7 world (fresh world generation, staged
 * coverage fixture with one ruin exploration, one active pact, one realm
 * visitor and one active awakened record, monthly tick latency p50/p95/p99
 * across fixed seeds, process memory, serialized storage bytes and
 * device/runtime details) with the real M7 engine.
 *
 * The gate compares the M7 monthly tick p50 against a same-day/same-machine
 * `npm run baseline:m6` run: <= 1.5x passes, > 2.0x fails, strictly between is
 * a disclosed deviation. The CLI accepts `--m6-baseline <path>` (or auto-reads
 * `artifacts/m7-scenarios/baseline/m6-performance-baseline.json` when present)
 * and embeds the classification in the report.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { derivePoliticsAuthority } from '../src/simulation/politics/authority';
import { M6_EVENT_BUDGET_CLASSES, M6_INITIAL_TOTAL_POPULATION, M6_TOTAL_CURRENCY } from '../src/simulation/core/m6Types';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../src/simulation/core/m7Budget';
import { createM7ContentRegistry, m7Content, type M7Content } from '../src/simulation/core/m7Content';
import { advanceM7Month, executeM7Command, type M7ArchiveBudgetContext } from '../src/simulation/core/m7Engine';
import { checkM7WorldInvariants, createM7WorldStateSchema, hashM7WorldState } from '../src/simulation/core/m7State';
import {
  M7_CONTENT_PACK_VERSION,
  M7_ENGINE_VERSION,
  M7_EVENT_FORMAT_VERSION,
  M7_LEDGER_MONTH_ZERO_CAP,
  M7_LEDGER_MONTHLY_CAP,
  M7_MAX_EVENTS,
  M7_SCHEMA_VERSION,
  m7ArchiveEventSchema,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../src/simulation/core/m7Types';
import { createM7World } from '../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../src/simulation/core/ids';
import {
  measureJsonUtf8Bytes,
  memorySnapshot,
  runtimeDetails,
  summarizeTickLatency,
} from './m5-harness';
import type { M5TickLatencyStats } from './m5-harness';

const DEFAULT_SEEDS = ['m7-campaign-1'] as const;
const DEFAULT_MONTHS = 12;
const DEFAULT_WARMUP_MONTHS = 0;
const MAX_BASELINE_MONTHS = 1800;
const DEFAULT_M6_BASELINE_PATH = 'artifacts/m7-scenarios/baseline/m6-performance-baseline.json';

const REGISTRY = createM7ContentRegistry();
const PACK: M7Content = m7Content(REGISTRY);
const M7_SCHEMA = createM7WorldStateSchema(PACK);

const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';

export interface M7PerformanceBaselineOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths?: number;
  /** Optional M6 baseline monthly tick p50 in milliseconds (same machine/day). */
  readonly m6BaselineP50Ms?: number | null;
}

export interface M7BaselineComparison {
  readonly m6P50Ms: number;
  readonly m7P50Ms: number;
  readonly ratio: number;
  readonly thresholdPassRatio: number;
  readonly thresholdFailRatio: number;
  readonly verdict: 'passed' | 'disclosed_deviation' | 'failed';
}

export interface M7StorageMeasurement {
  readonly stateJsonBytes: number;
  readonly eventsJsonBytes: number;
  readonly portableArchiveBytes: null;
  readonly portableArchiveOutcome: 'unavailable_m7_archive_not_in_branch';
  readonly archiveEventCount: number;
  readonly rollingWindowEventCount: number;
  readonly ledgerEntryCount: number;
}

export interface M7BaselineCoverage {
  readonly exploration: boolean;
  readonly pact: boolean;
  readonly realmTrial: boolean;
  readonly awakened: boolean;
  readonly counts: {
    readonly ruinExploredEvents: number;
    readonly artifactRecordedEvents: number;
    readonly activePactsAtStart: number;
    readonly pactEvents: number;
    readonly pactTitheShortfallEvents: number;
    readonly pactBreachedEvents: number;
    readonly pactEndedEvents: number;
    readonly realmTrialResolvedEvents: number;
    readonly realmTrappedEvents: number;
    readonly realmExitedEvents: number;
    readonly realmVisitorMonths: number;
    readonly awakenedActiveAtStart: number;
    readonly breakthroughAchievedEvents: number;
    readonly breakthroughWeakenedEvents: number;
    readonly breakthroughEndedEvents: number;
  };
  readonly notes: readonly string[];
}

export interface M7BaselineGenerationSample {
  readonly seed: string;
  readonly runtimeMs: number;
  readonly livingNamedCharacters: number;
  readonly clans: number;
  readonly characterRecords: number;
  readonly initialEventCount: number;
  readonly settlements: number;
  readonly nations: number;
  readonly knowledgeEntries: number;
  readonly knownKnowledgeEntries: number;
  readonly ruins: number;
  readonly artifacts: number;
  readonly creatures: number;
  readonly realms: number;
  readonly pacts: number;
  readonly awakenedRecords: number;
}

export interface M7BaselineScenarioResult {
  readonly seed: string;
  readonly monthsRequested: number;
  readonly monthsMeasured: number;
  readonly warmupMonths: number;
  readonly monthsCompleted: number;
  readonly rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null;
  readonly tickDurationsMs: readonly number[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly finalStateHash: string;
  readonly coverage: M7BaselineCoverage;
  readonly storage: M7StorageMeasurement;
  readonly archiveValidated: boolean;
  readonly invariantFailures: readonly string[];
  readonly runtimeMs: number;
}

export interface M7PerformanceBaselineReport {
  readonly id: 'M7-PERF-01';
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly fixture: {
    readonly engineVersion: string;
    readonly schemaVersion: number;
    readonly eventFormatVersion: number;
    readonly contentPack: string;
    readonly ruins: number;
    readonly artifacts: number;
    readonly creatures: number;
    readonly realms: number;
    readonly pactRules: number;
    readonly breakthroughPaths: number;
    readonly initialCurrency: number;
    readonly initialPopulation: number;
    readonly baselineSeedFixture: {
      readonly seed: string;
      readonly setupNotes: readonly string[];
      readonly preflightCommand: {
        readonly status: string;
        readonly code: string | null;
        readonly eventTypes: readonly string[];
      };
    };
  };
  readonly generation: {
    readonly samples: readonly M7BaselineGenerationSample[];
    readonly runtimeMs: M5TickLatencyStats;
  };
  readonly scenarios: readonly M7BaselineScenarioResult[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly memory: {
    readonly baseline: ReturnType<typeof memorySnapshot>;
    readonly peak: { readonly heapUsedBytes: number; readonly rssBytes: number };
    readonly after: ReturnType<typeof memorySnapshot>;
  };
  readonly runtime: ReturnType<typeof runtimeDetails>;
  readonly archiveValidationMethod: string;
  readonly comparison: M7BaselineComparison | null;
  readonly comparisonProvisional: boolean;
  readonly comparisonNote: string | null;
  readonly invariantFailures: readonly string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeSeeds(seeds: readonly string[]): string[] {
  if (!Array.isArray(seeds) || seeds.length === 0) throw new Error('Provide one or more seeds');
  const normalized = seeds.map((seed) => {
    if (typeof seed !== 'string') throw new Error('Every seed must be a string');
    const trimmed = seed.trim();
    if (trimmed.length < 1 || trimmed.length > 128) {
      throw new Error('Every seed must contain between 1 and 128 characters');
    }
    return trimmed;
  });
  if (new Set(normalized).size !== normalized.length) throw new Error('Duplicate seed supplied');
  return normalized;
}

function validateMonths(name: string, months: number): void {
  if (!Number.isSafeInteger(months) || months < 1 || months > MAX_BASELINE_MONTHS) {
    throw new Error(`${name} must be an integer from 1 through ${MAX_BASELINE_MONTHS}`);
  }
}

function validateWarmup(months: number): void {
  if (!Number.isSafeInteger(months) || months < 0 || months > 60) {
    throw new Error('warmupMonths must be an integer from 0 through 60');
  }
}

export function classifyM7BaselineRatio(m6P50Ms: number, m7P50Ms: number): M7BaselineComparison {
  if (typeof m6P50Ms !== 'number' || !Number.isFinite(m6P50Ms) || m6P50Ms <= 0) {
    throw new Error('M6 baseline p50 must be a positive finite number of milliseconds');
  }
  if (typeof m7P50Ms !== 'number' || !Number.isFinite(m7P50Ms) || m7P50Ms <= 0) {
    throw new Error('M7 baseline p50 must be a positive finite number of milliseconds');
  }
  const ratio = m7P50Ms / m6P50Ms;
  return {
    m6P50Ms,
    m7P50Ms,
    ratio,
    thresholdPassRatio: 1.5,
    thresholdFailRatio: 2,
    verdict: ratio <= 1.5 ? 'passed' : ratio > 2 ? 'failed' : 'disclosed_deviation',
  };
}

function totalCurrency(state: M7WorldState): number {
  return state.economy.accounts
    .filter((account) => account.resourceId === CURRENCY_RESOURCE_ID)
    .reduce((sum, account) => sum + account.balance, 0);
}

function totalPopulation(state: M7WorldState): number {
  return state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

function contractFactsFor(state: M7WorldState): NonNullable<M7ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as NonNullable<M7ArchiveBudgetContext['contractFactsById']>;
}

function payloadOf(event: M7ArchiveEvent): Record<string, unknown> {
  const payload = (event as { readonly payload?: unknown }).payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function currentArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M7ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as unknown as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M7ArchiveEvent[]>();
  for (const event of current) {
    const fields = fieldsOf(event);
    if (fields === null || fields.commandExecutionId === null) continue;
    groups.set(fields.commandExecutionId, [...(groups.get(fields.commandExecutionId) ?? []), event]);
  }
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const fields = fieldsOf(event);
    if (fields === null || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(fields.budgetClass)) continue;
    const payload = payloadOf(event);
    let source: M7BudgetSource;
    if (fields.commandExecutionId === null) {
      source = fields.budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (fields.commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (fields.budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (fields.budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (fields.budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if ((groups.get(fields.commandExecutionId) ?? []).some((candidate) => (candidate as { readonly type: string }).type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const participants = (event as { readonly participants?: readonly unknown[] }).participants ?? [];
    const contractParticipant = participants
      .map((participant) => (typeof participant === 'object' && participant !== null ? participant as Record<string, unknown> : {}))
      .find((participant) => participant.kind === 'contract' && typeof participant.id === 'string');
    emissions.push({
      budgetClass: fields.budgetClass as M7BudgetClass,
      source,
      commandExecutionId: fields.commandExecutionId,
      contractId: fields.budgetClass === 'contract_monthly'
        ? (typeof contractParticipant?.id === 'string'
          ? contractParticipant.id
          : (typeof payload.contractId === 'string' ? payload.contractId : null))
        : null,
      settlementId: fields.budgetClass === 'economy_monthly' && (event as { readonly type: string }).type === 'settlement_month_settled'
        ? (typeof payload.settlementId === 'string' ? payload.settlementId : null)
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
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

function authorityPermissionsOf(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as never,
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

function spenderFor(state: M7WorldState, settlementId: string): string {
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    if (authorityPermissionsOf(state, String(character.characterId)).includes(`account.spend:${settlementId}`)) {
      return String(character.characterId);
    }
  }
  throw new Error(`no living account holder can spend ${settlementId}`);
}

function settlementAccount(state: M7WorldState, settlementId: string, resourceId: string): string {
  const account = state.economy.accounts.find((candidate) =>
    candidate.kind === 'settlement' && candidate.settlementId === settlementId && candidate.resourceId === resourceId);
  if (account === undefined) throw new Error(`missing settlement account ${settlementId}/${resourceId}`);
  return account.accountId;
}

function observedEventsDuringMonths(events: readonly M7ArchiveEvent[]): string[] {
  return events.map((event) => (event as { readonly type: string }).type);
}

/**
 * Stages the M7 coverage fixture on the fresh seed:
 * - opens one ruin that sits in a settlement province and moves its account.spend holder there
 * - issues one real `explore_ruin` command for that actor (exploration coverage)
 * - directly stages an active spirit_covenant pact (ruin patron, food tithe 2) for that actor
 * - stages a second living character as the open realm's visitor (monthly trial draws)
 * - stages one active awakened record (wear 0) on a third living character
 */
function stageCoverageFixture(seed: string): {
  readonly state: M7WorldState;
  readonly setupNotes: readonly string[];
  readonly preflight: { readonly status: string; readonly code: string | null; readonly eventTypes: readonly string[] };
} {
  const base = createM7World({ seed, registry: REGISTRY });
  const sortedRuins = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
  const settledRuin = sortedRuins.find((ruin) =>
    base.economy.settlements.some((settlement) => settlement.provinceId === ruin.provinceId));
  if (settledRuin === undefined) throw new Error(`seed ${seed} has no ruin in a settlement province`);
  const settlement = base.economy.settlements.find((candidate) => candidate.provinceId === settledRuin.provinceId)!;
  const actorId = spenderFor(base, settlement.settlementId);
  const realm = base.supernatural.realms.find((candidate) => candidate.gateRuinId === settledRuin.ruinId)!;
  const realmBlueprint = PACK.realmBlueprint(realm.blueprintId);
  const living = [...base.characters]
    .filter((character) => character.status === 'living')
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  const visitor = living.find((character) =>
    String(character.characterId) !== actorId
      && character.activeActivityId === null
      && !base.contracts.some((contract) => contract.status === 'accepted' && contract.recipientCharacterId === character.characterId));
  if (visitor === undefined) throw new Error(`seed ${seed} has no visitor candidate`);
  const awakenedCandidate = living.find((character) =>
    String(character.characterId) !== actorId
      && String(character.characterId) !== String(visitor.characterId)
      && !base.contracts.some((contract) => contract.status === 'accepted' && contract.recipientCharacterId === character.characterId));
  if (awakenedCandidate === undefined) throw new Error(`seed ${seed} has no awakened candidate`);
  const materialsAccountId = settlementAccount(base, settlement.settlementId, 'shinobi-m3:resource-materials');
  const setupNotes = [
    `settled ruin ${settledRuin.ruinId} (province ${settledRuin.provinceId}, settlement ${settlement.settlementId}) staged open with wardBroken=true and its bound realm ${realm.realmId} open`,
    `controlled actor ${actorId} staged at the ruin province and issued one real explore_ruin (cautious) preflight command in month 0`,
    `active spirit_covenant pact staged for partner ${actorId}, ruin patron ${settledRuin.ruinId}, settlement ${settlement.settlementId}, tithe materials 2, term 12; materials account balance raised +200 (checkpoint mirrored)`,
    `visitor ${String(visitor.characterId)} staged inside realm ${realm.realmId} at location ${realmBlueprint.realmLocationId} (monthsInside=0, trapMonths=0, trialPasses=0, fails=0)`,
    `one active awakened record staged on character ${String(awakenedCandidate.characterId)} (path ${PACK.breakthroughPathIds[0]}, tier 1, achievedMonthIndex=0, wearMonths=0)`,
  ];
  const draft = structuredClone(base) as M7WorldState;
  draft.supernatural.ruins = draft.supernatural.ruins.map((ruin) =>
    ruin.ruinId === settledRuin.ruinId ? { ...ruin, status: 'open' as const, wardBroken: true } : ruin);
  draft.supernatural.realms = draft.supernatural.realms.map((candidate) =>
    candidate.realmId === realm.realmId ? { ...candidate, status: 'open' as const } : candidate);
  draft.politics.controlledCharacterId = actorId as never;
  const actor = draft.characters.find((character) => String(character.characterId) === actorId)!;
  actor.locationId = settledRuin.provinceId;
  const materialsAccount = draft.economy.accounts.find((account) => account.accountId === materialsAccountId)!;
  materialsAccount.balance += 200;
  draft.economy.ledgerCheckpoint.balancesByAccountId[materialsAccountId] = (draft.economy.ledgerCheckpoint.balancesByAccountId[materialsAccountId] ?? 0) + 200;
  draft.supernatural.pacts = [{
    pactId: formatSequenceId('pact', draft.supernatural.nextPactSerial) as never,
    kind: 'spirit_covenant' as const,
    patronRef: { kind: 'ruin', id: settledRuin.ruinId } as never,
    partnerCharacterId: actorId as never,
    settlementId: settlement.settlementId as never,
    titheResourceId: 'materials' as never,
    titheAmount: 2,
    startedMonthIndex: draft.clock.monthIndex,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player' as const,
  }];
  draft.supernatural.nextPactSerial += 1;
  const visitorCharacter = draft.characters.find((character) => String(character.characterId) === String(visitor.characterId))!;
  visitorCharacter.locationId = realmBlueprint.realmLocationId;
  const realmRecord = draft.supernatural.realms.find((candidate) => candidate.realmId === realm.realmId)!;
  Object.assign(realmRecord, {
    visitorCharacterId: visitor.characterId,
    enteredMonthIndex: draft.clock.monthIndex,
    monthsInside: 0,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
  });
  draft.supernatural.awakened.push({
    breakthroughId: formatSequenceId('breakthrough', draft.supernatural.nextBreakthroughSerial) as never,
    characterId: awakenedCandidate.characterId,
    pathId: PACK.breakthroughPathIds[0]! as never,
    tier: 1,
    achievedMonthIndex: draft.clock.monthIndex,
    wearMonths: 0,
    status: 'active',
    endedMonthIndex: null,
    endReason: null,
  });
  draft.supernatural.nextBreakthroughSerial += 1;
  const parsed = M7_SCHEMA.safeParse(draft);
  if (!parsed.success) {
    const detail = parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`M7 baseline coverage fixture for seed ${seed} violates the strict schema: ${detail}`);
  }
  const commandOutcome = executeM7Command(draft, {
    commandId: deriveStableId('cmd', `m7-baseline-fixture|${seed}|explore`) as never,
    actorId: actorId as never,
    expectedRevision: draft.revision,
    kind: 'explore_ruin',
    payload: { actingCharacterId: actorId, ruinId: settledRuin.ruinId, approach: 'cautious' },
  }, currentArchive(draft));
  const preflight = commandOutcome.result.status === 'rejected'
    ? { status: 'rejected', code: commandOutcome.result.code as string | null, eventTypes: [] as string[] }
    : {
      status: commandOutcome.result.status,
      code: null,
      eventTypes: commandOutcome.result.status === 'duplicate'
        ? []
        : observedEventsDuringMonths(commandOutcome.result.events as M7ArchiveEvent[]),
    };
  if (commandOutcome.result.status !== 'applied') {
    throw new Error(`M7 baseline explore_ruin preflight was not applied for seed ${seed}: ${preflight.status}/${String(preflight.code)}`);
  }
  return { state: commandOutcome.state, setupNotes, preflight };
}

/**
 * Validates the final M7 state with the strict schema (which replays I-01..I-16
 * and the frozen history/budget refinements) and checks that every retained
 * event parses under `m7ArchiveEventSchema` plus the currency/population totals.
 * C10's `m7Archive` portable validator is not in this branch, so archive
 * validation here is the strict state/history schema (disclosed in the report).
 */
export function validateM7BaselineArchive(state: M7WorldState): string[] {
  const problems: string[] = [];
  const parsed = M7_SCHEMA.safeParse(state);
  if (!parsed.success) {
    problems.push(...parsed.error.issues.slice(0, 10).map((issue) => `${issue.path.join('.')}: ${issue.message}`));
    return problems;
  }
  problems.push(...checkM7WorldInvariants(state, PACK));
  for (const event of state.events) {
    const eventParsed = m7ArchiveEventSchema.safeParse(event);
    if (!eventParsed.success) {
      problems.push(`retained event ${String((event as { id?: unknown }).id ?? '?')} failed the archive event schema`);
      break;
    }
  }
  const formatCount = state.events
    .filter((event) => (event as { eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION).length;
  if (formatCount === 0 && state.clock.monthIndex > 0) problems.push('no v7 events retained in the history window');
  const currency = totalCurrency(state);
  if (currency !== M6_TOTAL_CURRENCY) problems.push(`currency total ${currency} != ${M6_TOTAL_CURRENCY}`);
  const population = totalPopulation(state);
  if (population + state.civics.casualtiesTotal !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(`population ${population} + casualties ${state.civics.casualtiesTotal} != ${M6_INITIAL_TOTAL_POPULATION}`);
  }
  return problems;
}

function updatePeak(peak: { heapUsedBytes: number; rssBytes: number }): void {
  const usage = memorySnapshot();
  peak.heapUsedBytes = Math.max(peak.heapUsedBytes, usage.heapUsedBytes);
  peak.rssBytes = Math.max(peak.rssBytes, usage.rssBytes);
}

function monthCapProblems(monthIndex: number, monthEvents: readonly M7ArchiveEvent[], ledgerCount: number): string[] {
  const problems: string[] = [];
  if (monthEvents.length > M7_MAX_EVENTS) problems.push(`month ${monthIndex}: events ${monthEvents.length} exceed cap ${M7_MAX_EVENTS}`);
  const ledgerCap = monthIndex === 0 ? M7_LEDGER_MONTH_ZERO_CAP : M7_LEDGER_MONTHLY_CAP;
  if (ledgerCount > ledgerCap) problems.push(`month ${monthIndex}: ledger entries ${ledgerCount} exceed cap ${ledgerCap}`);
  for (const event of monthEvents) {
    const version = (event as unknown as { readonly eventFormatVersion?: unknown }).eventFormatVersion;
    if (version !== M7_EVENT_FORMAT_VERSION) {
      problems.push(`month ${monthIndex}: event format ${String(version)} != ${M7_EVENT_FORMAT_VERSION}`);
      break;
    }
  }
  return problems;
}

function runBaselineScenario(
  seed: string,
  months: number,
  warmupMonths: number,
  peak: { heapUsedBytes: number; rssBytes: number },
): M7BaselineScenarioResult & { readonly preflight: ReturnType<typeof stageCoverageFixture>['preflight']; readonly setupNotes: readonly string[] } {
  const fixture = stageCoverageFixture(seed);
  updatePeak(peak);
  const started = performance.now();
  let state = fixture.state;
  let rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null = null;
  for (let step = 0; step < warmupMonths; step += 1) {
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      rejection = outcome.result.status === 'rejected'
        ? { monthIndex: state.clock.monthIndex + 1, code: outcome.result.code, message: outcome.result.message }
        : { monthIndex: state.clock.monthIndex + 1, code: outcome.result.status, message: 'warmup advance was not applied' };
      break;
    }
    state = outcome.state;
  }
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  const collectedEvents: M7ArchiveEvent[] = [];
  let monthsMeasured = 0;
  let monthsCompleted = 0;
  let realmVisitorMonths = 0;
  if (rejection === null) {
    for (let step = 0; step < months; step += 1) {
      const startedTick = performance.now();
      const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
      const durationMs = performance.now() - startedTick;
      if (outcome.result.status !== 'applied') {
        rejection = outcome.result.status === 'rejected'
          ? { monthIndex: state.clock.monthIndex + 1, code: outcome.result.code, message: outcome.result.message }
          : { monthIndex: state.clock.monthIndex + 1, code: outcome.result.status, message: 'advance was not applied' };
        break;
      }
      const monthIndex = outcome.state.clock.monthIndex;
      const monthEvents = outcome.result.events as M7ArchiveEvent[];
      state = outcome.state;
      monthsMeasured += 1;
      monthsCompleted = monthIndex;
      tickDurationsMs.push(durationMs);
      collectedEvents.push(...monthEvents);
      if (state.supernatural.realms.some((realm) => realm.visitorCharacterId !== null)) realmVisitorMonths += 1;
      const ledgerCount = state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
      const problems = [
        ...checkM7WorldInvariants(state, PACK).map((problem) => `month ${monthIndex}: ${problem}`),
        ...monthCapProblems(monthIndex, monthEvents, ledgerCount).map((problem) => `month ${monthIndex}: ${problem}`),
      ];
      invariantProblems.push(...problems);
      updatePeak(peak);
    }
  }
  const runtimeMs = performance.now() - started;
  updatePeak(peak);
  const archiveProblems = validateM7BaselineArchive(state);
  const rejectionProblems = rejection === null
    ? []
    : [`advance rejected at month ${rejection.monthIndex}: ${rejection.code}: ${rejection.message}`];
  const invariantFailures = [...invariantProblems, ...rejectionProblems, ...archiveProblems];
  const coverageEvents = [...fixture.state.events.filter((event) => event.monthIndex === 0), ...collectedEvents];
  const countsByName: Record<string, number> = {};
  for (const event of coverageEvents) {
    const type = (event as { readonly type: string }).type;
    countsByName[type] = (countsByName[type] ?? 0) + 1;
  }
  const activePactsAtStart = fixture.state.supernatural.pacts.length;
  const awakenedActiveAtStart = fixture.state.supernatural.awakened.filter((record) => record.status === 'active').length;
  const coverage: M7BaselineCoverage = {
    exploration: (countsByName.ruin_explored ?? 0) >= 1,
    pact: activePactsAtStart >= 1,
    realmTrial: ((countsByName.realm_trial_resolved ?? 0) + (countsByName.realm_trapped ?? 0) >= 1) || realmVisitorMonths > 0,
    awakened: awakenedActiveAtStart >= 1,
    counts: {
      ruinExploredEvents: countsByName.ruin_explored ?? 0,
      artifactRecordedEvents: countsByName.artifact_recorded ?? 0,
      activePactsAtStart,
      pactEvents: (countsByName.pact_formed ?? 0) + (countsByName.pact_tithe_shortfall ?? 0)
        + (countsByName.pact_breached ?? 0) + (countsByName.pact_ended ?? 0),
      pactTitheShortfallEvents: countsByName.pact_tithe_shortfall ?? 0,
      pactBreachedEvents: countsByName.pact_breached ?? 0,
      pactEndedEvents: countsByName.pact_ended ?? 0,
      realmTrialResolvedEvents: countsByName.realm_trial_resolved ?? 0,
      realmTrappedEvents: countsByName.realm_trapped ?? 0,
      realmExitedEvents: countsByName.realm_exited ?? 0,
      realmVisitorMonths,
      awakenedActiveAtStart,
      breakthroughAchievedEvents: countsByName.breakthrough_achieved ?? 0,
      breakthroughWeakenedEvents: countsByName.breakthrough_weakened ?? 0,
      breakthroughEndedEvents: countsByName.breakthrough_ended ?? 0,
    },
    notes: [
      'exploration coverage is a real month-0 explore_ruin command in the preflight staging step',
      'pact coverage is a directly staged active spirit_covenant pact (materials tithe 2 paid monthly from the raised balance; term 12 ends fulfilled in the measured run); pactEvents counts any natural NPC pact_formed or shortfall events as well (see counts)',
      'realm coverage stages one visitor inside the open realm; monthly trial/trap draws occur while the visitor remains',
      'awakened coverage stages one active awakened record (wearMonths=0); wear advances each measured month',
    ],
  };
  return {
    seed,
    monthsRequested: months,
    monthsMeasured,
    warmupMonths,
    monthsCompleted,
    rejection,
    tickDurationsMs,
    tickLatencyMs: summarizeTickLatency(tickDurationsMs),
    finalStateHash: hashM7WorldState(state),
    coverage,
    storage: {
      stateJsonBytes: measureJsonUtf8Bytes(state),
      eventsJsonBytes: measureJsonUtf8Bytes(state.events),
      portableArchiveBytes: null,
      portableArchiveOutcome: 'unavailable_m7_archive_not_in_branch',
      archiveEventCount: state.eventSequence - state.archiveFloorSequence + 1,
      rollingWindowEventCount: state.events.length,
      ledgerEntryCount: state.economy.ledger.length,
    },
    archiveValidated: archiveProblems.length === 0,
    invariantFailures,
    runtimeMs,
    preflight: fixture.preflight,
    setupNotes: fixture.setupNotes,
  };
}

export function runM7PerformanceBaseline(options: M7PerformanceBaselineOptions): M7PerformanceBaselineReport {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths('months', options.months);
  const warmupMonths = options.warmupMonths ?? DEFAULT_WARMUP_MONTHS;
  validateWarmup(warmupMonths);
  const baselineMemory = memorySnapshot();
  const peak = { heapUsedBytes: baselineMemory.heapUsedBytes, rssBytes: baselineMemory.rssBytes };

  const generationSamples: M7BaselineGenerationSample[] = [];
  let firstWorld: M7WorldState | null = null;
  for (const seed of seeds) {
    const started = performance.now();
    const state = createM7World({ seed, registry: REGISTRY });
    const runtimeMs = performance.now() - started;
    firstWorld ??= state;
    updatePeak(peak);
    generationSamples.push({
      seed,
      runtimeMs,
      livingNamedCharacters: state.characters.filter((character) => character.status === 'living').length,
      clans: state.politics.clans.length,
      characterRecords: state.characters.length,
      initialEventCount: state.events.length,
      settlements: state.economy.settlements.length,
      nations: state.civics.nations.length,
      knowledgeEntries: state.civics.knowledge.length,
      knownKnowledgeEntries: state.civics.knowledge.filter((entry) => entry.status === 'known').length,
      ruins: state.supernatural.ruins.length,
      artifacts: state.supernatural.artifacts.length,
      creatures: state.supernatural.creatures.length,
      realms: state.supernatural.realms.length,
      pacts: state.supernatural.pacts.length,
      awakenedRecords: state.supernatural.awakened.length,
    });
  }
  const generationRuntimeMs = summarizeTickLatency(generationSamples.map((sample) => sample.runtimeMs));
  const rawScenarios = seeds.map((seed) => runBaselineScenario(seed, options.months, warmupMonths, peak));
  const scenarios: M7BaselineScenarioResult[] = rawScenarios.map(({ preflight: _preflight, setupNotes: _setupNotes, ...scenario }) => scenario);
  const firstRaw = rawScenarios[0]!;
  const allDurations = scenarios.flatMap((scenario) => scenario.tickDurationsMs);
  const tickLatencyMs = summarizeTickLatency(allDurations);
  const invariantFailures = scenarios.flatMap((scenario) => scenario.invariantFailures.map((problem) => `${scenario.seed}: ${problem}`));
  const afterMemory = memorySnapshot();
  const comparison = options.m6BaselineP50Ms === undefined || options.m6BaselineP50Ms === null
    ? null
    : classifyM7BaselineRatio(options.m6BaselineP50Ms, tickLatencyMs.p50);
  const comparisonProvisional = scenarios.some((scenario) => scenario.monthsMeasured !== scenario.monthsRequested || scenario.rejection !== null || scenario.invariantFailures.length > 0);
  const comparisonNote = comparison === null
    ? null
    : comparisonProvisional
      ? 'PROVISIONAL: at least one seed did not complete the requested months cleanly (see scenarios[].rejection / invariantFailures); the p50 ratio is not acceptance evidence until the issue is fixed and the baseline is re-run.'
      : null;
  const worldForFixture = firstWorld!;
  return {
    id: 'M7-PERF-01',
    seeds,
    months: options.months,
    warmupMonths,
    fixture: {
      engineVersion: M7_ENGINE_VERSION,
      schemaVersion: M7_SCHEMA_VERSION,
      eventFormatVersion: M7_EVENT_FORMAT_VERSION,
      contentPack: M7_CONTENT_PACK_VERSION,
      ruins: PACK.ruinBlueprints.length,
      artifacts: PACK.artifactBlueprints.length,
      creatures: PACK.creatureSpecies.length,
      realms: PACK.realmBlueprints.length,
      pactRules: Object.keys(PACK.pactRules).length,
      breakthroughPaths: PACK.breakthroughPaths.length,
      initialCurrency: M6_TOTAL_CURRENCY,
      initialPopulation: totalPopulation(worldForFixture),
      baselineSeedFixture: {
        seed: seeds[0]!,
        setupNotes: firstRaw.setupNotes,
        preflightCommand: firstRaw.preflight,
      },
    },
    generation: { samples: generationSamples, runtimeMs: generationRuntimeMs },
    scenarios,
    tickLatencyMs,
    memory: { baseline: baselineMemory, peak, after: afterMemory },
    runtime: runtimeDetails(),
    archiveValidationMethod: 'strict M7 world-state/history schema (createM7WorldStateSchema) + checkM7WorldInvariants (I-01..I-16) + m7ArchiveEventSchema per retained event + currency 144 + population+casualties 6000; C10 m7Archive portable validation is not present in this branch',
    comparison,
    comparisonProvisional,
    comparisonNote,
    invariantFailures,
  };
}

interface CliOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly output: string | null;
  readonly m6Baseline: string | null;
  readonly help: boolean;
}

function parseArgs(args: readonly string[]): CliOptions {
  let seeds: readonly string[] = DEFAULT_SEEDS;
  let months = DEFAULT_MONTHS;
  let warmupMonths = DEFAULT_WARMUP_MONTHS;
  let output: string | null = null;
  let m6Baseline: string | null = DEFAULT_M6_BASELINE_PATH;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) seeds = args[++index]!.split(',').map((seed) => seed.trim()).filter((seed) => seed.length > 0);
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--warmup-months' && args[index + 1]) warmupMonths = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else if (argument === '--m6-baseline' && args[index + 1]) {
      const value = args[++index]!;
      m6Baseline = value === 'none' ? null : value;
    } else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { seeds, months, warmupMonths, output, m6Baseline, help };
}

export function helpText(): string {
  return [
    'Usage: npm run baseline:m7 -- --seeds m7-campaign-1 --months 12 --output artifacts/m7-scenarios/baseline/m7-performance-baseline.json',
    '       [--warmup-months <n>] [--m6-baseline <path|none>] [--help]',
    '',
    'Measures a supernatural-active M7 world generation, monthly engine tick latencies (p50/p95/p99/max) across',
    'fixed seeds, process memory, serialized state/event bytes and device/runtime details with the real M7 engine.',
    'The measured fixture stages one ruin exploration, one active pact, one realm visitor and one active awakened record.',
    `Defaults: --seeds ${DEFAULT_SEEDS.join(',')} --months ${DEFAULT_MONTHS} --warmup-months ${DEFAULT_WARMUP_MONTHS}`,
    `--m6-baseline ${DEFAULT_M6_BASELINE_PATH} (auto-read when present; pass none to skip).`,
    'Gate (D33): M7 tick p50 <= 1.5x M6 baseline p50 passes; > 2.0x fails; between is a disclosed deviation.',
    'Writes JSON to --output when given; prints JSON and a human-readable summary to stdout.',
    'Exits non-zero when any monthly invariant fails or the latency gate fails.',
  ].join('\n');
}

function loadM6BaselineP50(filePath: string): { readonly p50: number; readonly source: string } | null {
  if (!existsSync(filePath)) return null;
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
    tickLatencyMs?: { p50?: unknown };
  };
  const p50 = parsed.tickLatencyMs?.p50;
  if (typeof p50 !== 'number' || !Number.isFinite(p50) || p50 <= 0) {
    throw new Error(`M6 baseline ${filePath} does not carry a positive tickLatencyMs.p50`);
  }
  return { p50, source: filePath };
}

function summaryText(report: M7PerformanceBaselineReport): string {
  const lines = [
    `M7 performance baseline (${report.id})`,
    `seeds=${report.seeds.join(',')} months=${report.months} warmup=${report.warmupMonths}`,
    `fixture: engine=${report.fixture.engineVersion} schema=${report.fixture.schemaVersion} eventFormat=${report.fixture.eventFormatVersion} content=${report.fixture.contentPack} ruins=${report.fixture.ruins} artifacts=${report.fixture.artifacts} creatures=${report.fixture.creatures} realms=${report.fixture.realms} pactRules=${report.fixture.pactRules} paths=${report.fixture.breakthroughPaths} currency=${report.fixture.initialCurrency} population=${report.fixture.initialPopulation}`,
    `fixture preflight: ${report.fixture.baselineSeedFixture.preflightCommand.status} events=${report.fixture.baselineSeedFixture.preflightCommand.eventTypes.join(',')}`,
    `generation ms: min=${report.generation.runtimeMs.min.toFixed(2)} p50=${report.generation.runtimeMs.p50.toFixed(2)} max=${report.generation.runtimeMs.max.toFixed(2)}`,
    ...report.scenarios.map((scenario) =>
      `tick seed=${scenario.seed} months=${scenario.monthsMeasured}/${scenario.monthsRequested} p50=${scenario.tickLatencyMs.p50.toFixed(2)}ms p95=${scenario.tickLatencyMs.p95.toFixed(2)}ms p99=${scenario.tickLatencyMs.p99.toFixed(2)}ms max=${scenario.tickLatencyMs.max.toFixed(2)}ms rejected=${scenario.rejection === null ? 'no' : `${scenario.rejection.monthIndex}:${scenario.rejection.code}`} storage(state=${scenario.storage.stateJsonBytes}B events=${scenario.storage.eventsJsonBytes}B) archiveValidated=${String(scenario.archiveValidated)} invariantFailures=${scenario.invariantFailures.length} coverage(explore=${String(scenario.coverage.exploration)},pact=${String(scenario.coverage.pact)},realmTrial=${String(scenario.coverage.realmTrial)},awakened=${String(scenario.coverage.awakened)})`),
    `aggregate tick ms: p50=${report.tickLatencyMs.p50.toFixed(2)} p95=${report.tickLatencyMs.p95.toFixed(2)} p99=${report.tickLatencyMs.p99.toFixed(2)} max=${report.tickLatencyMs.max.toFixed(2)} (samples=${report.tickLatencyMs.count})`,
    `memory: heapUsed baseline=${report.memory.baseline.heapUsedBytes} peak=${report.memory.peak.heapUsedBytes} after=${report.memory.after.heapUsedBytes} bytes; rss peak=${report.memory.peak.rssBytes}`,
    `runtime: node=${report.runtime.node} platform=${report.runtime.platform} arch=${report.runtime.architecture} cpu=${report.runtime.cpuModel} x${report.runtime.logicalCpuCount}`,
    `comparison: ${report.comparison === null
      ? 'none (no M6 baseline p50 supplied/found)'
      : `M6 p50=${report.comparison.m6P50Ms.toFixed(2)}ms M7 p50=${report.comparison.m7P50Ms.toFixed(2)}ms ratio=${report.comparison.ratio.toFixed(2)}x verdict=${report.comparison.verdict}${report.comparisonProvisional ? ' (PROVISIONAL: incomplete seed run)' : ''}`}`,
    ...(report.comparisonNote === null ? [] : [`comparisonNote: ${report.comparisonNote}`]),
    `invariantFailures=${report.invariantFailures.length}`,
  ];
  return lines.join('\n');
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const m6Baseline = options.m6Baseline === null ? null : loadM6BaselineP50(path.resolve(root, options.m6Baseline));
  const started = performance.now();
  const report = runM7PerformanceBaseline({
    seeds: options.seeds,
    months: options.months,
    warmupMonths: options.warmupMonths,
    m6BaselineP50Ms: m6Baseline?.p50 ?? null,
  });
  const wallRuntimeMs = performance.now() - started;
  const output = {
    ...report,
    command: `npm run baseline:m7 -- --seeds ${report.seeds.join(',')} --months ${options.months} --warmup-months ${options.warmupMonths}${options.m6Baseline === null ? ' --m6-baseline none' : ` --m6-baseline ${options.m6Baseline}`}${options.output === null ? '' : ` --output ${options.output}`}`,
    m6BaselineSource: m6Baseline?.source ?? null,
    wallRuntimeMs: Math.round(wallRuntimeMs),
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' }).trim().length === 0,
    timestamp: new Date().toISOString(),
  };
  if (options.output !== null) {
    const outputPath = path.resolve(root, options.output);
    mkdirSync(path.dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n\n${summaryText(report)}\n`);
  if (report.invariantFailures.length > 0 || report.comparison?.verdict === 'failed') process.exitCode = 1;
}

if (isEntryPoint()) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
