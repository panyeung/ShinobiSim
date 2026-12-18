/**
 * Shared M6 scenario/baseline harness (M6-C12, design §3.5, §11, test plan
 * "fixed-seed scenario protocol" S-A..S-D and M6-T-19..23).
 *
 * This file holds the pure, testable parts: frozen protocol seeds/months,
 * schema-validated state construction, the engine-driving loop used by both
 * report tools, per-month invariant checks (I-01..I-12 plus the scenario
 * ledger/population/event caps), signal extraction from the emitted v6 event
 * stream, war cost reconciliation, gate evaluation and the M5->M6 latency
 * gate classification. Every violation of an invariant is recorded as a
 * failure — never as a "valid collapse".
 */
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { createM6ContentRegistry } from '../src/simulation/core/m6Content';
import { advanceM6Month, executeM6Command, type M6ArchiveBudgetContext } from '../src/simulation/core/m6Engine';
import { createM6WorldStateSchema, checkM6WorldInvariants } from '../src/simulation/core/m6State';
import { createM6World } from '../src/simulation/core/m6WorldCreation';
import {
  M6_EVENT_FORMAT_VERSION,
  M6_INITIAL_TOTAL_POPULATION,
  M6_LEDGER_MONTHLY_CAP,
  M6_MAX_EVENTS,
  M6_TOTAL_CURRENCY,
  M6_WAR_SUPPLY_FOOD,
  M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS,
  M6_WAR_SUPPLY_MATERIALS,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../src/simulation/core/m6Types';
import { M5_OFFICE_PROVINCE_BY_ID } from '../src/simulation/core/m5State';
import type { CivicsWarCost } from '../src/simulation/civics/types';
import { measureJsonUtf8Bytes, memorySnapshot, runtimeDetails, summarizeTickLatency, type M5TickLatencyStats } from './m5-harness';

// ---------------------------------------------------------------------------
// Frozen protocol constants (test plan "fixed-seed scenario protocol")
// ---------------------------------------------------------------------------

export type M6ScenarioName = 'emergence' | 'war' | 'knowledge' | 'village';
export type M6EvidenceKind = 'natural' | 'staged';
export type M6ScenarioEvidenceKind = M6EvidenceKind | 'mixed';

export const M6_SCENARIO_NAMES: readonly M6ScenarioName[] = Object.freeze(['emergence', 'war', 'knowledge', 'village']);

/** Frozen seed strings; once chosen for acceptance they must not change. */
export const M6_PROTOCOL_SEEDS = Object.freeze({
  emergence: Object.freeze(['m6-campaign-1', 'm6-campaign-2', 'm6-campaign-3']),
  war: Object.freeze(['m6-war-1', 'm6-war-2', 'm6-war-3']),
  knowledgeNatural: Object.freeze(['m6-short-1', 'm6-short-2', 'm6-short-3']),
  knowledgeStaged: Object.freeze(['m6-know-1', 'm6-know-2', 'm6-know-3']),
  villagePlayer: Object.freeze(['m6-campaign-1']),
  villageNpc: Object.freeze(['m6-found-1']),
});

/** Frozen default months per protocol scenario/component. */
export const M6_PROTOCOL_MONTHS = Object.freeze({
  emergence: 120,
  war: 48,
  warMaxAfterDeclaration: 24,
  knowledgeNatural: 96,
  knowledgeStaged: 36,
  village: 24,
});

export const M6_SCENARIO_EVIDENCE_KIND: Readonly<Record<M6ScenarioName, M6ScenarioEvidenceKind>> = Object.freeze({
  emergence: 'natural',
  war: 'staged',
  knowledge: 'mixed',
  village: 'mixed',
});

/** Closed `payload.reason` enums for the three political-change event types (design §7). */
export const M6_NATION_CHANGE_REASON_ENUMS = Object.freeze({
  nation_formed: Object.freeze(['initial', 'secession']),
  nation_dissolved: Object.freeze(['no_settlements', 'annexed']),
  settlement_nation_changed: Object.freeze(['founding', 'secession', 'conquest']),
});

/** War outcomes accepted by the M6-AC-09 gate; `annexed` is the victory annexation variant. */
export const M6_WAR_END_OUTCOMES = Object.freeze({
  victoryClass: Object.freeze(['victory', 'annexed']),
  others: Object.freeze(['white_peace', 'exhaustion', 'collapse']),
});

// ---------------------------------------------------------------------------
// Archive budget contexts (mirror the M6 engine integration test helpers)
// ---------------------------------------------------------------------------

export function m6ContractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function m6ContractIdOf(event: M6ArchiveEvent): string | null {
  if ('participants' in event) {
    for (const participant of event.participants) {
      if (typeof participant === 'object' && participant !== null && 'kind' in participant
        && participant.kind === 'contract' && 'id' in participant && typeof participant.id === 'string') {
        return participant.id;
      }
    }
  }
  const payload = (event as { payload?: unknown }).payload;
  if (typeof payload === 'object' && payload !== null && 'contractId' in payload) {
    const value = (payload as { contractId?: unknown }).contractId;
    if (typeof value === 'string') return value;
  }
  return null;
}

export function m6CurrentArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M6ArchiveEvent[]>();
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined || candidate.commandExecutionId === null) continue;
    const group = groups.get(candidate.commandExecutionId) ?? [];
    group.push(event);
    groups.set(candidate.commandExecutionId, group);
  }
  const emissions: M6ArchiveBudgetContext['budget']['emissions'][number][] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = candidate;
    let source: M6ArchiveBudgetContext['budget']['emissions'][number]['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : budgetClass === 'migration' ? 'migration' : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    emissions.push({
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? m6ContractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? String((event as { payload?: { settlementId?: unknown } }).payload?.settlementId ?? '')
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m6ContractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

export function m6NextArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m6ContractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario world construction and engine driving
// ---------------------------------------------------------------------------

export interface M6ScenarioWorldOptions {
  readonly registry?: ReturnType<typeof createM6ContentRegistry>;
  readonly sandboxLifespanScaleBp?: number;
}

export function createScenarioRegistry(): ReturnType<typeof createM6ContentRegistry> {
  return createM6ContentRegistry();
}

/** Stage a schema-validated state mutation (staged fixtures only). Throws on schema rejection. */
export function stageM6State(
  base: M6WorldState,
  mutate: (draft: M6WorldState) => void,
  label: string,
): M6WorldState {
  const draft = structuredClone(base) as M6WorldState;
  mutate(draft);
  const schema = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
  const parsed = schema.safeParse(draft);
  if (!parsed.success) {
    throw new Error(`staged state for ${label} violates the strict M6 schema: ${parsed.error.issues
      .slice(0, 3).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return draft;
}

/**
 * Capital food/materials stock staged into the S-B NPC-declaration seed so the
 * declaration stock gate (food >= 16, materials >= 4) still holds at the end of
 * the 48-month window. On the fresh world S1 materials drain to 0 by month 6
 * and S4 food drops below 16 by month 8, which silently removes every NPC
 * candidate and stops the war-declare draw for the rest of the run.
 */
export const M6_NPC_WAR_STAGED_CAPITAL_STOCK = 600;

const CAPITAL_FOOD_RESOURCE_ID = 'shinobi-m3:resource-food';
const CAPITAL_MATERIALS_RESOURCE_ID = 'shinobi-m3:resource-materials';

/**
 * Staged (strict schema validated) state for S-B `npc_declares` (M6-T-20):
 * both nations' legitimacy is set below M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP
 * so the NPC legitimacy provocation holds for the full window, and both
 * capitals' food/materials are topped up to M6_NPC_WAR_STAGED_CAPITAL_STOCK.
 * Settlement balances and the month-0 ledger checkpoint are raised together so
 * the strict ledger reconciliation (`checkpoint + ledger deltas = balance`)
 * still holds. Staged evidence only; never a natural run.
 */
export function stageNpcWarState(state: M6WorldState, seed: string): M6WorldState {
  const capitalIds = new Set(state.civics.nations.map((nation) => String(nation.capitalSettlementId)));
  return stageM6State(state, (draft) => {
    for (const nation of draft.civics.nations) nation.legitimacyBP = 0;
    for (const account of draft.economy.accounts) {
      if (account.kind !== 'settlement' || !capitalIds.has(String(account.settlementId))) continue;
      if (account.resourceId !== CAPITAL_FOOD_RESOURCE_ID && account.resourceId !== CAPITAL_MATERIALS_RESOURCE_ID) continue;
      account.balance = M6_NPC_WAR_STAGED_CAPITAL_STOCK;
      draft.economy.ledgerCheckpoint.balancesByAccountId[account.accountId] = M6_NPC_WAR_STAGED_CAPITAL_STOCK;
    }
  }, `war staging ${seed}`);
}

export interface M6CommandObservation {
  readonly status: 'applied' | 'rejected' | 'duplicate' | 'interrupted';
  readonly code: string | null;
  readonly message: string | null;
  readonly events: readonly M6ArchiveEvent[];
}

export function applyScenarioCommand(
  state: M6WorldState,
  input: {
    readonly seed: string;
    readonly label: string;
    readonly kind: string;
    readonly payload: Record<string, unknown>;
  },
): { readonly state: M6WorldState; readonly observation: M6CommandObservation } {
  const actorId = state.politics.controlledCharacterId;
  if (actorId === null) throw new Error(`scenario ${input.seed} has no controlled character for ${input.label}`);
  const commandId = deriveStableId('cmd', `m6-scenario|${input.seed}|${input.label}`);
  const outcome = executeM6Command(state, {
    commandId,
    actorId,
    expectedRevision: state.revision,
    kind: input.kind,
    payload: input.payload,
  }, m6CurrentArchive(state));
  const result = outcome.result;
  if (result.status === 'applied') {
    return {
      state: outcome.state,
      observation: { status: 'applied', code: null, message: null, events: result.events as M6ArchiveEvent[] },
    };
  }
  if (result.status === 'rejected') {
    return {
      state: outcome.state,
      observation: { status: 'rejected', code: result.code, message: result.message, events: [] },
    };
  }
  if (result.status === 'duplicate') {
    return {
      state: outcome.state,
      observation: { status: 'duplicate', code: null, message: null, events: [] },
    };
  }
  return {
    state: outcome.state,
    observation: {
      status: 'interrupted',
      code: result.pauseReason,
      message: null,
      events: result.events as M6ArchiveEvent[],
    },
  };
}

export interface M6ScenarioMonthObservation {
  readonly monthIndex: number;
  readonly before: M6WorldState;
  readonly after: M6WorldState;
  readonly events: readonly M6ArchiveEvent[];
  readonly ledgerEntries: readonly M6WorldState['economy']['ledger'][number][];
  readonly durationMs: number;
}

export interface M6Rejection {
  readonly monthIndex: number;
  readonly code: string;
  readonly message: string;
}

export interface M6DriveResult {
  readonly state: M6WorldState;
  readonly monthsCompleted: number;
  readonly events: readonly M6ArchiveEvent[];
  readonly tickDurationsMs: readonly number[];
  readonly invariantProblems: readonly string[];
  readonly rejection: M6Rejection | null;
  readonly maxEventsPerMonth: number;
  readonly maxLedgerEntriesPerMonth: number;
}

/**
 * Advances an M6 world month by month with `interruptionPolicy: 'none'`.
 * Every month checks I-01..I-12 (strict schema) plus currency 144,
 * population+casualties=6000, the 2,050 event cap and the 540 ledger cap.
 * A rejected month is recorded as a failure and stops the run (no collapse
 * semantics in M6 scenarios).
 */
export function driveM6Months(input: {
  readonly seed: string;
  readonly initialState: M6WorldState;
  readonly months: number;
  readonly checkInvariants?: boolean;
  readonly onMonth?: (observation: M6ScenarioMonthObservation) => void;
  /** Stops the loop after the month that satisfies this predicate (bounded runs). */
  readonly stopOnMonth?: (observation: M6ScenarioMonthObservation) => boolean;
}): M6DriveResult {
  const checkInvariants = input.checkInvariants ?? true;
  let state = input.initialState;
  const events: M6ArchiveEvent[] = [];
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  let rejection: M6Rejection | null = null;
  let maxEventsPerMonth = 0;
  let maxLedgerEntriesPerMonth = 0;
  let monthsCompleted = 0;
  for (let index = 0; index < input.months; index += 1) {
    const before = state;
    const started = performance.now();
    const outcome = advanceM6Month({ state, archive: m6NextArchive(state), interruptionPolicy: 'none' });
    const durationMs = performance.now() - started;
    if (outcome.result.status !== 'applied') {
      const monthIndex = outcome.result.monthIndex;
      const code = outcome.result.status === 'rejected' ? outcome.result.code : outcome.result.status;
      const message = outcome.result.status === 'rejected'
        ? outcome.result.message
        : `${outcome.result.status} (${String((outcome.result as { pauseReason?: unknown }).pauseReason ?? 'unknown')})`;
      rejection = { monthIndex, code, message };
      break;
    }
    const monthEvents = outcome.result.events as M6ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    events.push(...monthEvents);
    tickDurationsMs.push(durationMs);
    const monthIndex = state.clock.monthIndex;
    const ledgerEntries = state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex);
    maxEventsPerMonth = Math.max(maxEventsPerMonth, monthEvents.length);
    maxLedgerEntriesPerMonth = Math.max(maxLedgerEntriesPerMonth, ledgerEntries.length);
    if (checkInvariants) {
      const monthProblems = checkM6MonthInvariants({
        monthIndex,
        state,
        monthEvents,
        ledgerEntryCount: ledgerEntries.length,
      });
      invariantProblems.push(...monthProblems.map((problem) => `month ${monthIndex}: ${problem}`));
    }
    const observation: M6ScenarioMonthObservation = { monthIndex, before, after: state, events: monthEvents, ledgerEntries, durationMs };
    input.onMonth?.(observation);
    if (input.stopOnMonth?.(observation) === true) break;
  }
  return { state, monthsCompleted, events, tickDurationsMs, invariantProblems, rejection, maxEventsPerMonth, maxLedgerEntriesPerMonth };
}

// ---------------------------------------------------------------------------
// Per-month invariants (I-01..I-12 + scenario caps)
// ---------------------------------------------------------------------------

export function totalCurrency(state: M6WorldState): number {
  return state.economy.accounts.reduce((sum, account) =>
    sum + (account.resourceId === 'shinobi-m3:resource-currency' ? account.balance : 0), 0);
}

export function totalPopulation(state: M6WorldState): number {
  return state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

/**
 * Cheap scenario assertions: currency total 144 (I-03), sum population +
 * casualtiesTotal = 6,000 (I-04), the 2,050 monthly event cap (I-11), the 540
 * monthly ledger cap (I-10) and v6 event format for emitted events.
 */
export function checkM6TotalsAndCaps(input: {
  readonly monthIndex: number;
  readonly state: M6WorldState;
  readonly monthEvents: readonly M6ArchiveEvent[];
  readonly ledgerEntryCount: number;
}): string[] {
  const problems: string[] = [];
  const currency = totalCurrency(input.state);
  if (currency !== M6_TOTAL_CURRENCY) {
    problems.push(`currency total ${currency} != ${M6_TOTAL_CURRENCY} (I-03)`);
  }
  const population = totalPopulation(input.state);
  if (population + input.state.civics.casualtiesTotal !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(
      `sum population ${population} + casualties ${input.state.civics.casualtiesTotal} != ${M6_INITIAL_TOTAL_POPULATION} (I-04)`,
    );
  }
  if (input.monthEvents.length > M6_MAX_EVENTS) {
    problems.push(`month ${input.monthIndex} emitted ${input.monthEvents.length} events > ${M6_MAX_EVENTS} (I-11)`);
  }
  if (input.ledgerEntryCount > M6_LEDGER_MONTHLY_CAP) {
    problems.push(`month ${input.monthIndex} recorded ${input.ledgerEntryCount} ledger entries > ${M6_LEDGER_MONTHLY_CAP} (I-10)`);
  }
  for (const event of input.monthEvents) {
    const format = (event as { eventFormatVersion?: unknown }).eventFormatVersion;
    if (format !== undefined && format !== M6_EVENT_FORMAT_VERSION) {
      problems.push(`month ${input.monthIndex} emitted ${event.type} with event format ${String(format)} != ${M6_EVENT_FORMAT_VERSION}`);
      break;
    }
  }
  return problems;
}

export function checkM6MonthInvariants(input: {
  readonly monthIndex: number;
  readonly state: M6WorldState;
  readonly monthEvents: readonly M6ArchiveEvent[];
  readonly ledgerEntryCount: number;
}): string[] {
  return [...checkM6WorldInvariants(input.state), ...checkM6TotalsAndCaps(input)];
}

// ---------------------------------------------------------------------------
// Scenario report validation (natural/staged labels, frozen seeds, failures)
// ---------------------------------------------------------------------------

export interface M6ProtocolStamp {
  readonly seeds: readonly string[];
  readonly expectedSeeds: readonly string[];
  readonly seedsFrozen: boolean;
  readonly months: number;
  readonly expectedMonths: number;
  readonly monthsMatchProtocol: boolean;
  readonly protocolCompliant: boolean;
}

export function buildProtocolStamp(input: {
  readonly seeds: readonly string[];
  readonly expectedSeeds: readonly string[];
  readonly months: number;
  readonly expectedMonths: number;
}): M6ProtocolStamp {
  const seedsFrozen = input.seeds.length === input.expectedSeeds.length
    && input.seeds.every((seed, index) => seed === input.expectedSeeds[index]);
  const monthsMatchProtocol = input.months === input.expectedMonths;
  return {
    seeds: [...input.seeds],
    expectedSeeds: [...input.expectedSeeds],
    seedsFrozen,
    months: input.months,
    expectedMonths: input.expectedMonths,
    monthsMatchProtocol,
    protocolCompliant: seedsFrozen && monthsMatchProtocol,
  };
}

export interface M6GateCheck {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface M6GateResult {
  readonly gate: string;
  readonly status: 'passed' | 'failed';
  readonly checks: readonly M6GateCheck[];
}

export function gateResult(gate: string, checks: readonly M6GateCheck[]): M6GateResult {
  return { gate, status: checks.every((check) => check.ok) ? 'passed' : 'failed', checks };
}

export interface M6SeedReportShape {
  readonly seed: string;
  readonly evidenceKind: M6EvidenceKind;
  readonly status: 'completed' | 'failed' | 'passed';
  readonly invariantProblems: readonly string[];
  readonly signals: { readonly nationChangeTimeline: readonly M6NationChangeEntry[]; readonly institutionFoundedEmergence: number };
}

export interface M6ScenarioReportShape {
  readonly scenario: M6ScenarioName;
  readonly evidenceKind: M6ScenarioEvidenceKind;
  readonly status: 'passed' | 'failed';
  readonly protocol: M6ProtocolStamp;
  readonly gate: M6GateResult;
  readonly invariantProblems: readonly string[];
  readonly seeds: readonly M6SeedReportShape[];
  readonly components?: Readonly<Record<string, {
    readonly evidenceKind: M6EvidenceKind;
    readonly protocol: M6ProtocolStamp;
    readonly seeds: readonly M6SeedReportShape[];
  }>>;
}

/**
 * Validates the report contract: natural and staged evidence must be labelled
 * correctly, seed freeze must be truthful, and a report with any invariant
 * violation, failed seed, non-frozen protocol or failed gate check can never
 * claim `passed`.
 */
export function validateScenarioReport(report: M6ScenarioReportShape): string[] {
  const problems: string[] = [];
  if (report.evidenceKind !== M6_SCENARIO_EVIDENCE_KIND[report.scenario]) {
    problems.push(`${report.scenario} report must be labelled ${M6_SCENARIO_EVIDENCE_KIND[report.scenario]}, got ${report.evidenceKind}`);
  }
  const checkSeeds = (
    label: string,
    seeds: readonly M6SeedReportShape[],
    expectedKind: M6EvidenceKind | null,
    protocol: M6ProtocolStamp,
  ): void => {
    for (const seed of seeds) {
      if (expectedKind !== null && seed.evidenceKind !== expectedKind) {
        problems.push(`${label} seed ${seed.seed} is labelled ${seed.evidenceKind} but this component only accepts ${expectedKind}`);
      }
      if (seed.invariantProblems.length > 0 && seed.status === 'passed') {
        problems.push(`${label} seed ${seed.seed} has invariant violations but claims status passed`);
      }
    }
    if (protocol.seedsFrozen !== (protocol.seeds.length === protocol.expectedSeeds.length
      && protocol.seeds.every((seed, index) => seed === protocol.expectedSeeds[index]))) {
      problems.push(`${label} protocol.seedsFrozen is inconsistent with seeds/expectedSeeds`);
    }
    if (protocol.protocolCompliant && !protocol.seedsFrozen) problems.push(`${label} protocolCompliant cannot be true with non-frozen seeds`);
    if (protocol.protocolCompliant && !protocol.monthsMatchProtocol) problems.push(`${label} protocolCompliant cannot be true with non-protocol months`);
  };
  if (report.components === undefined) {
    checkSeeds(report.scenario, report.seeds, null, report.protocol);
  } else {
    for (const [name, component] of Object.entries(report.components)) {
      checkSeeds(`${report.scenario}.${name}`, component.seeds, component.evidenceKind, component.protocol);
    }
  }
  if (report.status === 'passed') {
    if (report.invariantProblems.length > 0) problems.push('report claims passed despite invariant violations');
    if (report.gate.status !== 'passed') problems.push('report claims passed despite a failed gate');
    if (!report.protocol.protocolCompliant) problems.push('report claims passed without protocol-compliant seeds/months');
  }
  if (report.gate.status === 'passed' && report.gate.checks.some((check) => !check.ok)) {
    problems.push('gate status passed but a gate check is not ok');
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Signal extraction from emitted events
// ---------------------------------------------------------------------------

function asPayload(event: M6ArchiveEvent): Record<string, unknown> {
  const payload = (event as { payload?: unknown }).payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function stringField(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export interface M6NationChangeEntry {
  readonly monthIndex: number;
  readonly type: 'nation_formed' | 'nation_dissolved' | 'settlement_nation_changed';
  readonly reason: string | null;
  readonly reasonValid: boolean;
  readonly triggerIds: readonly string[];
  readonly participantCount: number;
  readonly causalRefCount: number;
  readonly traceable: boolean;
}

export function extractNationChangeTimeline(events: readonly M6ArchiveEvent[]): M6NationChangeEntry[] {
  const timeline: M6NationChangeEntry[] = [];
  for (const event of events) {
    if (event.type !== 'nation_formed' && event.type !== 'nation_dissolved' && event.type !== 'settlement_nation_changed') continue;
    const payload = asPayload(event);
    const reason = stringField(payload, 'reason');
    if (event.type === 'nation_formed' && reason === 'initial') continue;
    const allowed = M6_NATION_CHANGE_REASON_ENUMS[event.type] as readonly string[];
    const reasonValid = reason !== null && allowed.includes(reason);
    const triggerIds = [
      'nationId', 'settlementId', 'rulingClanId', 'capitalSettlementId',
      'fromNationId', 'toNationId', 'memberSettlementIds',
    ].flatMap((key) => {
      const value = payload[key];
      if (typeof value === 'string' && value.length > 0) return [value];
      if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
      return [];
    });
    const participants = (event as { participants?: readonly unknown[] }).participants ?? [];
    const causalRefs = (event as { causalRefs?: readonly unknown[] }).causalRefs ?? [];
    timeline.push({
      monthIndex: event.monthIndex,
      type: event.type,
      reason,
      reasonValid,
      triggerIds: [...new Set(triggerIds)],
      participantCount: participants.length,
      causalRefCount: causalRefs.length,
      traceable: reasonValid && triggerIds.length > 0 && (participants.length > 0 || causalRefs.length > 0),
    });
  }
  return timeline;
}

export interface M6KnowledgeInventedEntry {
  readonly monthIndex: number;
  readonly knowledgeId: string;
  readonly origin: string | null;
  readonly inventorId: string | null;
  readonly projectId: string | null;
}

export interface M6KnowledgeLostEntry {
  readonly monthIndex: number;
  readonly knowledgeId: string;
  readonly reason: string | null;
}

export interface M6WarEndedEntry {
  readonly monthIndex: number;
  readonly warId: string;
  readonly outcome: string | null;
  readonly winnerNationId: string | null;
  readonly transferredSettlementId: string | null;
  readonly indemnityCurrency: number;
  readonly truceUntilMonthIndex: number | null;
  readonly cost: Partial<CivicsWarCost>;
}

export interface M6SignalSummary {
  readonly eventCounts: Readonly<Record<string, number>>;
  readonly institutionFoundedAny: number;
  readonly institutionFoundedEmergence: number;
  readonly institutionFoundedPlayer: number;
  readonly firstInstitutionMonth: number | null;
  readonly firstEmergenceInstitutionMonth: number | null;
  readonly npcVillageFoundings: number;
  readonly playerVillageFoundings: number;
  readonly npcVillageFoundingMonths: readonly number[];
  readonly warDeclared: number;
  readonly warDeclaredPlayer: number;
  readonly warDeclaredNpc: number;
  readonly warCampaigns: number;
  readonly warSupplyShortages: number;
  readonly warEnded: readonly M6WarEndedEntry[];
  readonly researchStartedAny: number;
  readonly researchStartedPlayer: number;
  readonly researchStartedEmergence: number;
  readonly knowledgeInvented: readonly M6KnowledgeInventedEntry[];
  readonly knowledgeLost: readonly M6KnowledgeLostEntry[];
  readonly knowledgeTransmitted: number;
  readonly researchCancelled: number;
  readonly nationChangeTimeline: readonly M6NationChangeEntry[];
  readonly secessionFormations: number;
}

export function extractScenarioSignals(events: readonly M6ArchiveEvent[]): M6SignalSummary {
  const counts: Record<string, number> = {};
  let institutionFoundedAny = 0;
  let institutionFoundedEmergence = 0;
  let institutionFoundedPlayer = 0;
  let firstInstitutionMonth: number | null = null;
  let firstEmergenceInstitutionMonth: number | null = null;
  let npcVillageFoundings = 0;
  let playerVillageFoundings = 0;
  const npcVillageFoundingMonths: number[] = [];
  let warDeclared = 0;
  let warDeclaredPlayer = 0;
  let warDeclaredNpc = 0;
  let warCampaigns = 0;
  let warSupplyShortages = 0;
  const warEnded: M6WarEndedEntry[] = [];
  let researchStartedAny = 0;
  let researchStartedPlayer = 0;
  let researchStartedEmergence = 0;
  const knowledgeInvented: M6KnowledgeInventedEntry[] = [];
  const knowledgeLost: M6KnowledgeLostEntry[] = [];
  let knowledgeTransmitted = 0;
  let researchCancelled = 0;
  let secessionFormations = 0;
  for (const event of events) {
    counts[event.type] = (counts[event.type] ?? 0) + 1;
    const payload = asPayload(event);
    if (event.type === 'institution_founded') {
      institutionFoundedAny += 1;
      firstInstitutionMonth = firstInstitutionMonth === null ? event.monthIndex : Math.min(firstInstitutionMonth, event.monthIndex);
      const trigger = stringField(payload, 'trigger');
      if (trigger === 'emergence') {
        institutionFoundedEmergence += 1;
        firstEmergenceInstitutionMonth = firstEmergenceInstitutionMonth === null
          ? event.monthIndex
          : Math.min(firstEmergenceInstitutionMonth, event.monthIndex);
      } else if (trigger === 'player') {
        institutionFoundedPlayer += 1;
      }
    } else if (event.type === 'village_founded') {
      const trigger = stringField(payload, 'trigger');
      if (trigger === 'player') {
        playerVillageFoundings += 1;
      } else {
        npcVillageFoundings += 1;
        npcVillageFoundingMonths.push(event.monthIndex);
      }
    } else if (event.type === 'war_declared') {
      warDeclared += 1;
      const reason = stringField(payload, 'reason');
      if (reason === 'player') warDeclaredPlayer += 1;
      else warDeclaredNpc += 1;
    } else if (event.type === 'war_campaign_resolved') {
      warCampaigns += 1;
    } else if (event.type === 'war_supply_shortage') {
      warSupplyShortages += 1;
    } else if (event.type === 'war_ended') {
      const cost = payload.cost;
      warEnded.push({
        monthIndex: event.monthIndex,
        warId: stringField(payload, 'warId') ?? '',
        outcome: stringField(payload, 'outcome'),
        winnerNationId: stringField(payload, 'winnerNationId'),
        transferredSettlementId: stringField(payload, 'transferredSettlementId'),
        indemnityCurrency: numberOf(payload.indemnityCurrency),
        truceUntilMonthIndex: typeof payload.truceUntilMonthIndex === 'number' ? payload.truceUntilMonthIndex : null,
        cost: typeof cost === 'object' && cost !== null ? cost as Partial<CivicsWarCost> : {},
      });
    } else if (event.type === 'research_started') {
      researchStartedAny += 1;
      const trigger = stringField(payload, 'trigger');
      if (trigger === 'player') researchStartedPlayer += 1;
      else researchStartedEmergence += 1;
    } else if (event.type === 'knowledge_invented') {
      knowledgeInvented.push({
        monthIndex: event.monthIndex,
        knowledgeId: stringField(payload, 'knowledgeId') ?? '',
        origin: stringField(payload, 'origin'),
        inventorId: stringField(payload, 'inventorId'),
        projectId: stringField(payload, 'projectId'),
      });
    } else if (event.type === 'knowledge_lost') {
      knowledgeLost.push({
        monthIndex: event.monthIndex,
        knowledgeId: stringField(payload, 'knowledgeId') ?? '',
        reason: stringField(payload, 'reason'),
      });
    } else if (event.type === 'knowledge_transmitted') {
      knowledgeTransmitted += 1;
    } else if (event.type === 'research_cancelled') {
      researchCancelled += 1;
    } else if (event.type === 'nation_formed' && stringField(payload, 'reason') === 'secession') {
      secessionFormations += 1;
    }
  }
  return {
    eventCounts: Object.fromEntries(Object.entries(counts).sort(([left], [right]) => compareStableIds(left, right))),
    institutionFoundedAny,
    institutionFoundedEmergence,
    institutionFoundedPlayer,
    firstInstitutionMonth,
    firstEmergenceInstitutionMonth,
    npcVillageFoundings,
    playerVillageFoundings,
    npcVillageFoundingMonths,
    warDeclared,
    warDeclaredPlayer,
    warDeclaredNpc,
    warCampaigns,
    warSupplyShortages,
    warEnded,
    researchStartedAny,
    researchStartedPlayer,
    researchStartedEmergence,
    knowledgeInvented,
    knowledgeLost,
    knowledgeTransmitted,
    researchCancelled,
    nationChangeTimeline: extractNationChangeTimeline(events),
    secessionFormations,
  };
}

// ---------------------------------------------------------------------------
// Knowledge traceability helpers
// ---------------------------------------------------------------------------

export interface M6ResearchStartEntry {
  readonly monthIndex: number;
  readonly projectId: string;
  readonly knowledgeId: string;
  readonly institutionId: string;
  readonly trigger: string | null;
}

export function extractResearchStarts(events: readonly M6ArchiveEvent[]): M6ResearchStartEntry[] {
  const starts: M6ResearchStartEntry[] = [];
  for (const event of events) {
    if (event.type !== 'research_started') continue;
    const payload = asPayload(event);
    starts.push({
      monthIndex: event.monthIndex,
      projectId: stringField(payload, 'projectId') ?? '',
      knowledgeId: stringField(payload, 'knowledgeId') ?? '',
      institutionId: stringField(payload, 'institutionId') ?? '',
      trigger: stringField(payload, 'trigger'),
    });
  }
  return starts;
}

export interface M6InventionTrace {
  readonly knowledgeId: string;
  readonly origin: string;
  readonly projectId: string;
  readonly startMonthIndex: number;
  readonly inventionMonthIndex: number;
  readonly materialConsumptionMonths: readonly number[];
  readonly traceable: boolean;
}

/**
 * Verifies the M6-AC-10/11 traceability chain: every `knowledge_invented` with
 * a non-initial origin must point at a `research_started` project with the
 * same knowledge, and at least one materials `consumption` ledger entry must
 * exist for the host settlement between the start month and the invention
 * month. `consumptionByMonth` maps monthIndex -> host settlement ids whose
 * materials account recorded a consumption entry.
 */
export function traceKnowledgeInventions(input: {
  readonly invented: readonly M6KnowledgeInventedEntry[];
  readonly starts: readonly M6ResearchStartEntry[];
  readonly consumptionByMonth: Readonly<Record<number, readonly string[]>>;
}): M6InventionTrace[] {
  const traces: M6InventionTrace[] = [];
  for (const entry of input.invented) {
    if (entry.origin === 'initial') continue;
    const projectId = entry.projectId ?? '';
    const start = input.starts.find((candidate) => candidate.projectId === projectId && candidate.knowledgeId === entry.knowledgeId)
      ?? input.starts.find((candidate) => candidate.knowledgeId === entry.knowledgeId && candidate.monthIndex <= entry.monthIndex);
    const consumptionMonths: number[] = [];
    if (start !== undefined) {
      for (let month = start.monthIndex; month <= entry.monthIndex; month += 1) {
        if ((input.consumptionByMonth[month] ?? []).length > 0) consumptionMonths.push(month);
      }
    }
    traces.push({
      knowledgeId: entry.knowledgeId,
      origin: entry.origin ?? '',
      projectId,
      startMonthIndex: start?.monthIndex ?? -1,
      inventionMonthIndex: entry.monthIndex,
      materialConsumptionMonths: consumptionMonths,
      traceable: start !== undefined && projectId.length > 0 && start.projectId === projectId && consumptionMonths.length > 0,
    });
  }
  return traces;
}

// ---------------------------------------------------------------------------
// War cost reconciliation
// ---------------------------------------------------------------------------

export interface M6LedgerLite {
  readonly monthIndex: number;
  readonly accountId: string;
  readonly resourceId: string;
  readonly delta: number;
  readonly reason: string;
}

export interface M6WarStateLite {
  readonly warId: string;
  readonly aggressorNationId: string;
  readonly defenderNationId: string;
  readonly score: number;
  readonly cost: CivicsWarCost;
}

export interface M6WarEndedLite {
  readonly warId: string;
  readonly outcome: string;
  readonly winnerNationId: string | null;
  readonly indemnityCurrency: number;
  readonly truceUntilMonthIndex: number;
  readonly cost: CivicsWarCost;
}

export interface M6WarMonthEntry {
  readonly monthIndex: number;
  readonly warId: string;
  readonly aggressorNationId: string;
  readonly defenderNationId: string;
  readonly warBefore: M6WarStateLite | null;
  readonly warAfter: M6WarStateLite | null;
  readonly ended: M6WarEndedLite | null;
  readonly shortageByNation: Readonly<Record<string, { readonly foodShort: boolean; readonly materialsShort: boolean }>>;
  readonly campaign: { readonly casualtiesA: number; readonly casualtiesD: number } | null;
  readonly ledger: readonly M6LedgerLite[];
  readonly capitalAccountIds: Readonly<Record<string, readonly string[]>>;
  readonly supplyFood: number;
  readonly supplyMaterials: number;
}

export interface M6WarReconciliationRow {
  readonly monthIndex: number;
  readonly warId: string;
  readonly nationId: string;
  readonly role: 'aggressor' | 'defender';
  readonly shortage: boolean;
  readonly expectedFood: number;
  readonly expectedMaterials: number;
  readonly costFoodDelta: number;
  readonly costMaterialsDelta: number;
  readonly ledgerFoodFound: boolean;
  readonly ledgerMaterialsFound: boolean;
  readonly casualtiesDelta: number;
  readonly campaignCasualties: number;
  readonly ok: boolean;
  readonly problems: readonly string[];
}

function emptyCost(): CivicsWarCost {
  return { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 };
}

function subtractCost(after: CivicsWarCost, before: CivicsWarCost): CivicsWarCost {
  return {
    foodA: after.foodA - before.foodA,
    matsA: after.matsA - before.matsA,
    foodD: after.foodD - before.foodD,
    matsD: after.matsD - before.matsD,
    casualtiesA: after.casualtiesA - before.casualtiesA,
    casualtiesD: after.casualtiesD - before.casualtiesD,
  };
}

function ledgerEntryExists(
  ledger: readonly M6LedgerLite[],
  accountIds: readonly string[],
  resourceId: string,
  amount: number,
): boolean {
  if (amount <= 0) return true;
  return ledger.some((entry) => entry.reason === 'consumption'
    && entry.resourceId === resourceId
    && accountIds.includes(entry.accountId)
    && entry.delta === -amount);
}

/**
 * Reconciles one (month, war) observation against the design §3.4 supply and
 * casualty arithmetic. `war_ended.payload.cost` must equal the tracked
 * cumulative cost (before + this month's payments and casualties), the ledger
 * must contain the exact war-supply consumption entry for every paying side
 * (a shortage side pays nothing — atomic), and cost deltas must equal campaign
 * casualties.
 */
export function reconcileWarMonthEntry(entry: M6WarMonthEntry): M6WarReconciliationRow[] {
  const before = entry.warBefore?.cost ?? emptyCost();
  const after = entry.ended?.cost ?? entry.warAfter?.cost ?? before;
  const delta = subtractCost(after, before);
  const rows: M6WarReconciliationRow[] = [];
  const sides: readonly { role: 'aggressor' | 'defender'; nationId: string; expectedKey: 'A' | 'D' }[] = [
    { role: 'aggressor', nationId: entry.aggressorNationId, expectedKey: 'A' },
    { role: 'defender', nationId: entry.defenderNationId, expectedKey: 'D' },
  ];
  for (const side of sides) {
    const problems: string[] = [];
    const shortage = entry.shortageByNation[side.nationId];
    const isShortage = shortage !== undefined;
    const expectedFood = isShortage ? 0 : entry.supplyFood;
    const expectedMaterials = isShortage ? 0 : entry.supplyMaterials;
    const costFoodDelta = side.expectedKey === 'A' ? delta.foodA : delta.foodD;
    const costMaterialsDelta = side.expectedKey === 'A' ? delta.matsA : delta.matsD;
    const casualtiesDelta = side.expectedKey === 'A' ? delta.casualtiesA : delta.casualtiesD;
    const campaignCasualties = entry.campaign === null
      ? 0
      : (side.expectedKey === 'A' ? entry.campaign.casualtiesA : entry.campaign.casualtiesD);
    const accounts = entry.capitalAccountIds[side.nationId] ?? [];
    const ledgerFoodFound = ledgerEntryExists(entry.ledger, accounts, 'shinobi-m3:resource-food', expectedFood);
    const ledgerMaterialsFound = ledgerEntryExists(entry.ledger, accounts, 'shinobi-m3:resource-materials', expectedMaterials);
    if (costFoodDelta !== expectedFood) {
      problems.push(`supply food cost delta ${costFoodDelta} != expected ${expectedFood}${isShortage ? ' (shortage)' : ''}`);
    }
    if (costMaterialsDelta !== expectedMaterials) {
      problems.push(`supply materials cost delta ${costMaterialsDelta} != expected ${expectedMaterials}${isShortage ? ' (shortage)' : ''}`);
    }
    if (!ledgerFoodFound) problems.push(`missing ledger consumption entry of ${expectedFood} food on the capital account`);
    if (!ledgerMaterialsFound) problems.push(`missing ledger consumption entry of ${expectedMaterials} materials on the capital account`);
    if (entry.campaign === null) problems.push('a war month must include one campaign');
    if (casualtiesDelta !== campaignCasualties) {
      problems.push(`cost casualties delta ${casualtiesDelta} != campaign casualties ${campaignCasualties}`);
    }
    rows.push({
      monthIndex: entry.monthIndex,
      warId: entry.warId,
      nationId: side.nationId,
      role: side.role,
      shortage: isShortage,
      expectedFood,
      expectedMaterials,
      costFoodDelta,
      costMaterialsDelta,
      ledgerFoodFound,
      ledgerMaterialsFound,
      casualtiesDelta,
      campaignCasualties,
      ok: problems.length === 0,
      problems,
    });
  }
  return rows;
}

export interface M6WarPopulationReconciliation {
  readonly monthIndex: number;
  readonly populationBefore: number;
  readonly populationAfter: number;
  readonly casualtiesTotalBefore: number;
  readonly casualtiesTotalAfter: number;
  readonly campaignCasualties: number;
  readonly ok: boolean;
  readonly problems: readonly string[];
}

/** Population drop must equal campaign casualties and civilians+total=6,000. */
export function reconcileWarPopulation(input: {
  readonly monthIndex: number;
  readonly populationBefore: number;
  readonly populationAfter: number;
  readonly casualtiesTotalBefore: number;
  readonly casualtiesTotalAfter: number;
  readonly campaignCasualties: number;
}): M6WarPopulationReconciliation {
  const problems: string[] = [];
  const populationDrop = input.populationBefore - input.populationAfter;
  const casualtiesDelta = input.casualtiesTotalAfter - input.casualtiesTotalBefore;
  if (populationDrop !== input.campaignCasualties) {
    problems.push(`population drop ${populationDrop} != campaign casualties ${input.campaignCasualties}`);
  }
  if (casualtiesDelta !== input.campaignCasualties) {
    problems.push(`casualtiesTotal delta ${casualtiesDelta} != campaign casualties ${input.campaignCasualties}`);
  }
  if (input.populationAfter + input.casualtiesTotalAfter !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(`population ${input.populationAfter} + casualties ${input.casualtiesTotalAfter} != ${M6_INITIAL_TOTAL_POPULATION}`);
  }
  return {
    monthIndex: input.monthIndex,
    populationBefore: input.populationBefore,
    populationAfter: input.populationAfter,
    casualtiesTotalBefore: input.casualtiesTotalBefore,
    casualtiesTotalAfter: input.casualtiesTotalAfter,
    campaignCasualties: input.campaignCasualties,
    ok: problems.length === 0,
    problems,
  };
}

export function warSupplyCost(knowledge: readonly { readonly knowledgeId: string; readonly status: string }[]): {
  readonly food: number;
  readonly materials: number;
} {
  const supplyTrains = knowledge.some((entry) => entry.knowledgeId === 'shinobi-m6:knowledge-07' && entry.status === 'known');
  return {
    food: supplyTrains ? Math.max(1, M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS) : M6_WAR_SUPPLY_FOOD,
    materials: M6_WAR_SUPPLY_MATERIALS,
  };
}

/**
 * Derives per-(month, war) reconciliation entries from the raw monthly
 * observations recorded by the war scenario runner. Pure over the supplied
 * observations.
 */
export function buildWarMonthEntries(input: {
  readonly months: readonly {
    readonly monthIndex: number;
    readonly warsBefore: readonly M6WarStateLite[];
    readonly warsAfter: readonly M6WarStateLite[];
    readonly warDeclared: readonly { readonly warId: string; readonly aggressorNationId: string; readonly defenderNationId: string }[];
    readonly warEnded: readonly M6WarEndedLite[];
    readonly shortageEvents: readonly { readonly warId: string; readonly nationId: string; readonly foodShort: boolean; readonly materialsShort: boolean }[];
    readonly campaignEvents: readonly { readonly warId: string; readonly casualtiesA: number; readonly casualtiesD: number }[];
    readonly ledger: readonly M6LedgerLite[];
    readonly nationCapitalAccountIds: Readonly<Record<string, readonly string[]>>;
    readonly supplyFood: number;
    readonly supplyMaterials: number;
  }[];
}): M6WarMonthEntry[] {
  const entries: M6WarMonthEntry[] = [];
  for (const month of input.months) {
    const warIds = new Set<string>();
    for (const war of month.warsBefore) warIds.add(war.warId);
    for (const declared of month.warDeclared) warIds.add(declared.warId);
    for (const ended of month.warEnded) warIds.add(ended.warId);
    for (const warId of [...warIds].sort(compareStableIds)) {
      const before = month.warsBefore.find((war) => war.warId === warId) ?? null;
      const declared = month.warDeclared.find((war) => war.warId === warId);
      const after = month.warsAfter.find((war) => war.warId === warId) ?? null;
      const ended = month.warEnded.find((war) => war.warId === warId) ?? null;
      // WarEndedLite carries no nation ids; every ended war existed before
      // the month or was declared in it, so the belligerents come from those.
      const aggressorNationId = before?.aggressorNationId ?? declared?.aggressorNationId ?? '';
      const defenderNationId = before?.defenderNationId ?? declared?.defenderNationId ?? '';
      const campaignEvents = month.campaignEvents.filter((campaign) => campaign.warId === warId);
      const campaign = campaignEvents.length === 0
        ? null
        : {
          casualtiesA: campaignEvents.reduce((sum, campaign) => sum + campaign.casualtiesA, 0),
          casualtiesD: campaignEvents.reduce((sum, campaign) => sum + campaign.casualtiesD, 0),
        };
      const shortageByNation: Record<string, { foodShort: boolean; materialsShort: boolean }> = {};
      for (const shortage of month.shortageEvents) {
        if (shortage.warId !== warId) continue;
        shortageByNation[shortage.nationId] = { foodShort: shortage.foodShort, materialsShort: shortage.materialsShort };
      }
      entries.push({
        monthIndex: month.monthIndex,
        warId,
        aggressorNationId,
        defenderNationId,
        warBefore: before,
        warAfter: after,
        ended: ended === null ? null : {
          warId,
          outcome: ended.outcome,
          winnerNationId: ended.winnerNationId,
          indemnityCurrency: ended.indemnityCurrency,
          truceUntilMonthIndex: ended.truceUntilMonthIndex,
          cost: ended.cost,
        },
        shortageByNation,
        campaign,
        ledger: month.ledger,
        capitalAccountIds: month.nationCapitalAccountIds,
        supplyFood: month.supplyFood,
        supplyMaterials: month.supplyMaterials,
      });
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Gate evaluators (pure, shared by scenario report and tests)
// ---------------------------------------------------------------------------

export interface M6EmergenceSeedSummary {
  readonly seed: string;
  readonly status: 'completed' | 'failed';
  readonly invariantProblems: readonly string[];
  readonly finalStateHash: string | null;
  readonly signals: Pick<M6SignalSummary, 'nationChangeTimeline' | 'institutionFoundedEmergence'>;
}

export interface M6EmergenceGateEvaluation {
  readonly gate: M6GateResult;
  readonly seedsWithNationChange: number;
  readonly seedsWithEmergenceInstitution: number;
  readonly arbitraryReasons: number;
  readonly untraceableChanges: number;
  readonly distinctHashes: number;
  readonly distribution: {
    readonly npcVillageTargetMet: boolean;
    readonly seedsWithNpcVillage: number;
  };
}

/**
 * M6-AC-01: over the 3 frozen natural seeds, >=2 seeds must show a political
 * change (nation_formed reason != initial / nation_dissolved /
 * settlement_nation_changed), every change's reason must be in its closed
 * enum and traceable to a trigger entity, all 3 seeds must show at least one
 * `institution_founded` (emergence), and canonical hashes must differ.
 * NPC village founding is a distribution target only (not a hard gate).
 */
export function evaluateEmergenceGate(seeds: readonly M6EmergenceSeedSummary[]): M6EmergenceGateEvaluation {
  const changes = seeds.flatMap((seed) => seed.signals.nationChangeTimeline);
  const arbitraryReasons = changes.filter((entry) => !entry.reasonValid).length;
  const untraceableChanges = changes.filter((entry) => !entry.traceable).length;
  const seedsWithNationChange = seeds.filter((seed) => seed.signals.nationChangeTimeline.length > 0).length;
  const seedsWithEmergenceInstitution = seeds.filter((seed) => seed.signals.institutionFoundedEmergence > 0).length;
  const hashes = seeds.map((seed) => seed.finalStateHash).filter((hash): hash is string => hash !== null);
  const distinctHashes = new Set(hashes).size;
  const failedSeeds = seeds.filter((seed) => seed.status !== 'completed' || seed.invariantProblems.length > 0);
  const checks: M6GateCheck[] = [
    { id: 'seeds-completed-without-invariant-violations', ok: failedSeeds.length === 0, detail: `${seeds.length - failedSeeds.length}/${seeds.length} seeds completed cleanly` },
    { id: 'at-least-two-seeds-with-nation-change', ok: seedsWithNationChange >= 2, detail: `${seedsWithNationChange} seeds show a political change (need >=2)` },
    { id: 'nation-change-reasons-in-closed-enum', ok: changes.length > 0 && arbitraryReasons === 0, detail: `${changes.length - arbitraryReasons}/${changes.length} changes have an enum reason` },
    { id: 'nation-change-traceable-triggers', ok: changes.length > 0 && untraceableChanges === 0, detail: `${changes.length - untraceableChanges}/${changes.length} changes are traceable` },
    { id: 'all-seeds-show-emergence-institution', ok: seeds.length > 0 && seedsWithEmergenceInstitution === seeds.length, detail: `${seedsWithEmergenceInstitution}/${seeds.length} seeds founded an institution by emergence` },
    { id: 'canonical-hashes-distinct', ok: hashes.length === seeds.length && distinctHashes === seeds.length, detail: `${distinctHashes}/${seeds.length} distinct canonical hashes` },
  ];
  const seedsWithNpcVillage = seeds.filter((seed) => {
    const signals = seed.signals as Partial<M6SignalSummary>;
    return (signals.npcVillageFoundings ?? 0) > 0;
  }).length;
  return {
    gate: gateResult('M6-AC-01', checks),
    seedsWithNationChange,
    seedsWithEmergenceInstitution,
    arbitraryReasons,
    untraceableChanges,
    distinctHashes,
    distribution: { npcVillageTargetMet: seedsWithNpcVillage >= 2, seedsWithNpcVillage },
  };
}

export interface M6WarSeedSummary {
  readonly seed: string;
  readonly status: 'completed' | 'failed';
  readonly invariantProblems: readonly string[];
  readonly rows: readonly M6WarReconciliationRow[];
  readonly populationChecks: readonly M6WarPopulationReconciliation[];
  readonly warsEnded: readonly M6WarEndedEntry[];
  readonly declarations: readonly { readonly monthIndex: number; readonly warId: string; readonly aggressorNationId: string; readonly defenderNationId: string; readonly reason: string | null }[];
  readonly truceChecks: readonly { readonly warId: string; readonly truceRecorded: boolean; readonly redeclareCode: string | null }[];
  readonly maxWarDurationMonths: number | null;
  readonly currencyTotal: number;
  readonly totalPopulation: number;
  readonly casualtiesTotal: number;
}

/** M6-AC-07/08/09: war cost reconciliation, truce blocks redeclaration, allowed endings, <=24 months. */
export function evaluateWarGate(input: {
  readonly seeds: readonly M6WarSeedSummary[];
  readonly expectedEvidenceKind: M6EvidenceKind;
}): M6GateResult {
  const checks: M6GateCheck[] = [];
  const ended = input.seeds.flatMap((seed) => seed.warsEnded);
  const allowedOutcomes = [...M6_WAR_END_OUTCOMES.victoryClass, ...M6_WAR_END_OUTCOMES.others];
  const allEndedAllowed = ended.length > 0 && ended.every((entry) => entry.outcome !== null && allowedOutcomes.includes(entry.outcome));
  const rows = input.seeds.flatMap((seed) => seed.rows);
  const failedRows = rows.filter((row) => !row.ok);
  const populationChecks = input.seeds.flatMap((seed) => seed.populationChecks);
  const failedPopulation = populationChecks.filter((check) => !check.ok);
  const failedSeeds = input.seeds.filter((seed) => seed.status !== 'completed' || seed.invariantProblems.length > 0);
  const currencyOk = input.seeds.every((seed) => seed.currencyTotal === M6_TOTAL_CURRENCY);
  const populationSumOk = input.seeds.every((seed) => seed.totalPopulation + seed.casualtiesTotal === M6_INITIAL_TOTAL_POPULATION);
  const durationsOk = input.seeds.every((seed) => seed.maxWarDurationMonths !== null && seed.maxWarDurationMonths <= M6_PROTOCOL_MONTHS.warMaxAfterDeclaration);
  const truceChecks = input.seeds.flatMap((seed) => seed.truceChecks);
  const truceRecordedOk = truceChecks.length > 0 && truceChecks.every((check) => check.truceRecorded && check.redeclareCode === 'WAR_TRUCE_ACTIVE');
  const declaredOk = input.seeds.every((seed) => seed.declarations.length > 0);
  checks.push(
    { id: 'seeds-completed-without-invariant-violations', ok: failedSeeds.length === 0, detail: `${input.seeds.length - failedSeeds.length}/${input.seeds.length} seeds completed cleanly` },
    { id: 'all-seeds-declare-war', ok: declaredOk, detail: `${input.seeds.filter((seed) => seed.declarations.length > 0).length}/${input.seeds.length} seeds declared a war` },
    { id: 'all-wars-end-in-allowed-outcomes', ok: allEndedAllowed, detail: `${ended.length} war endings: ${ended.map((entry) => entry.outcome).join(', ') || 'none'}` },
    { id: 'war-duration-at-most-24-months', ok: durationsOk, detail: `max durations: ${input.seeds.map((seed) => `${seed.seed}=${seed.maxWarDurationMonths ?? 'none'}`).join(', ')}` },
    { id: 'war-supply-and-casualty-reconciliation', ok: rows.length > 0 && failedRows.length === 0, detail: `${rows.length - failedRows.length}/${rows.length} side-month rows reconcile${failedRows.length > 0 ? `; first: ${failedRows[0]!.problems[0]}` : ''}` },
    { id: 'population-casualty-reconciliation', ok: populationChecks.length > 0 && failedPopulation.length === 0, detail: `${populationChecks.length - failedPopulation.length}/${populationChecks.length} month checks reconcile` },
    { id: 'currency-144-and-population-6000', ok: currencyOk && populationSumOk, detail: `currency ${input.seeds.map((seed) => seed.currencyTotal).join(',')}; pop+casualties ${input.seeds.map((seed) => seed.totalPopulation + seed.casualtiesTotal).join(',')}` },
    { id: 'truce-blocks-redeclaration', ok: truceRecordedOk, detail: truceChecks.length === 0 ? 'no truce check executed' : truceChecks.map((check) => `${check.warId}:recorded=${String(check.truceRecorded)}:redeclare=${check.redeclareCode ?? 'none'}`).join(', ') },
  );
  return gateResult('M6-AC-07/08/09', checks);
}

export interface M6KnowledgeLossBonusEvidence {
  readonly seed: string;
  readonly knowledgeId: string;
  readonly lossMonthIndex: number;
  readonly lossReason: string | null;
  readonly hostSettlementId: string;
  readonly productionBeforeLoss: number;
  readonly productionAfterLoss: number;
  readonly expectedDrop: number;
  readonly observedDrop: number;
  readonly ok: boolean;
}

export interface M6KnowledgeSeedSummary {
  readonly seed: string;
  readonly evidenceKind: M6EvidenceKind;
  readonly status: 'completed' | 'failed';
  readonly invariantProblems: readonly string[];
  readonly signals: Pick<M6SignalSummary, 'knowledgeInvented' | 'knowledgeLost' | 'researchStartedAny'>;
  readonly inventionTraces: readonly M6InventionTrace[];
  readonly lossBonusEvidence: readonly M6KnowledgeLossBonusEvidence[];
}

/** M6-AC-10/11/12: research invention traceability, staged loss + bonus drop, reinvention, natural disclosure. */
export function evaluateKnowledgeGate(input: {
  readonly natural: readonly M6KnowledgeSeedSummary[];
  readonly staged: readonly M6KnowledgeSeedSummary[];
}): { readonly gate: M6GateResult; readonly distribution: { readonly naturalLossEvents: number; readonly naturalInventedResearch: number } } {
  const all = [...input.natural, ...input.staged];
  const failedSeeds = all.filter((seed) => seed.status !== 'completed' || seed.invariantProblems.length > 0);
  const invented = all.flatMap((seed) => seed.signals.knowledgeInvented);
  const researchInvented = invented.filter((entry) => entry.origin === 'research');
  const reinvented = invented.filter((entry) => entry.origin === 'reinvention');
  const traces = all.flatMap((seed) => seed.inventionTraces);
  const researchTraces = traces.filter((trace) => trace.origin === 'research');
  const lossEvents = all.flatMap((seed) => seed.signals.knowledgeLost.map((entry) => ({ seed: seed.seed, kind: seed.evidenceKind, ...entry })));
  const stagedLoss = lossEvents.filter((entry) => entry.kind === 'staged'
    && (entry.reason === 'carriers_dead' || entry.reason === 'archive_dissolved'));
  const bonusEvidence = input.staged.flatMap((seed) => seed.lossBonusEvidence);
  const bonusChecks = bonusEvidence.filter((entry) => entry.ok);
  const reinventionTraced = reinvented.length > 0 && traces.some((trace) => trace.origin === 'reinvention' && trace.traceable);
  const reinventionPairs = input.staged.flatMap((seed) => {
    const traceableReinventions = seed.inventionTraces
      .filter((trace) => trace.origin === 'reinvention' && trace.traceable)
      .sort((left, right) => left.inventionMonthIndex - right.inventionMonthIndex);
    return seed.signals.knowledgeLost.map((loss) => {
      const match = traceableReinventions.find((trace) =>
        trace.knowledgeId === loss.knowledgeId && trace.inventionMonthIndex >= loss.monthIndex);
      return {
        seed: seed.seed,
        knowledgeId: loss.knowledgeId,
        lossMonthIndex: loss.monthIndex,
        reinventionMonthIndex: match?.inventionMonthIndex ?? null,
        ok: match !== undefined,
      };
    });
  });
  const unmatchedLosses = reinventionPairs.filter((pair) => !pair.ok);
  const reinventionAfterLossOk = reinvented.length > 0
    && reinventionTraced
    && reinventionPairs.length > 0
    && unmatchedLosses.length === 0;
  const naturalLossEvents = lossEvents.filter((entry) => entry.kind === 'natural').length;
  const checks: M6GateCheck[] = [
    { id: 'seeds-completed-without-invariant-violations', ok: failedSeeds.length === 0, detail: `${all.length - failedSeeds.length}/${all.length} seeds completed cleanly` },
    { id: 'research-invention-with-traceable-chain', ok: researchInvented.length > 0 && researchTraces.length > 0 && researchTraces.every((trace) => trace.traceable), detail: `${researchInvented.length} research inventions; ${researchTraces.filter((trace) => trace.traceable).length}/${researchTraces.length} traceable to research_started + materials consumption` },
    { id: 'staged-knowledge-loss-with-reason', ok: stagedLoss.length > 0, detail: `${stagedLoss.length} staged loss events (${stagedLoss.map((entry) => entry.reason).join(', ') || 'none'})` },
    { id: 'loss-removes-ledger-bonus', ok: bonusEvidence.length > 0 && bonusChecks.length === bonusEvidence.length, detail: `${bonusChecks.length}/${bonusEvidence.length} staged bonus-drop checks ok` },
    {
      id: 'reinvention-after-loss',
      ok: reinventionAfterLossOk,
      detail: `${reinventionPairs.length - unmatchedLosses.length}/${reinventionPairs.length} staged losses paired with a traceable same-seed same-knowledge reinvention at or after the loss month${unmatchedLosses.length > 0 ? `; unmatched: ${unmatchedLosses.map((pair) => `${pair.seed}:${pair.knowledgeId}@${pair.lossMonthIndex}`).join(', ')}` : ''}`,
    },
    { id: 'natural-loss-reported-not-required', ok: true, detail: `natural knowledge_lost events observed: ${naturalLossEvents} (distribution only; protocol does not require natural loss)` },
  ];
  return {
    gate: gateResult('M6-AC-10/11/12', checks),
    distribution: { naturalLossEvents, naturalInventedResearch: researchInvented.length },
  };
}

export interface M6VillageFinding {
  readonly seed: string;
  readonly evidenceKind: M6EvidenceKind;
  readonly trigger: 'player' | 'emergence';
  readonly settlementId: string;
  readonly parentSettlementId: string;
  readonly provinceId: string;
  readonly governorCharacterId: string;
  readonly governorHeldOfficeBefore: boolean;
  readonly settlementsAfter: number;
  readonly officesAfter: number;
  readonly villagesAfter: number;
  readonly currencyAfter: number;
  readonly totalPopulationAfter: number;
  readonly monthIndex: number;
}

export interface M6VillageSeedSummary {
  readonly seed: string;
  readonly evidenceKind: M6EvidenceKind;
  readonly status: 'completed' | 'failed';
  readonly invariantProblems: readonly string[];
  readonly findings: readonly M6VillageFinding[];
  readonly currencyTotal: number;
  readonly totalPopulation: number;
  readonly settlements: number;
  readonly offices: number;
}

/** M6-AC-04: player and NPC village paths, governor not an office holder, 7 settlements / 7 offices, conservation. */
export function evaluateVillageGate(input: {
  readonly player: readonly M6VillageSeedSummary[];
  readonly npc: readonly M6VillageSeedSummary[];
}): { readonly gate: M6GateResult; readonly uiPathCoveredByCli: false } {
  const all = [...input.player, ...input.npc];
  const failedSeeds = all.filter((seed) => seed.status !== 'completed' || seed.invariantProblems.length > 0);
  const findings = all.flatMap((seed) => seed.findings);
  const playerFindings = findings.filter((finding) => finding.trigger === 'player');
  const npcFindings = findings.filter((finding) => finding.trigger === 'emergence');
  const governorOk = findings.every((finding) => !finding.governorHeldOfficeBefore);
  const settlementsOk = findings.length > 0 && findings.every((finding) => finding.settlementsAfter === 7 && finding.officesAfter === 7 && finding.villagesAfter === 1);
  const conservationOk = all.every((seed) => seed.currencyTotal === M6_TOTAL_CURRENCY && seed.totalPopulation === M6_INITIAL_TOTAL_POPULATION);
  const checks: M6GateCheck[] = [
    { id: 'seeds-completed-without-invariant-violations', ok: failedSeeds.length === 0, detail: `${all.length - failedSeeds.length}/${all.length} seeds completed cleanly` },
    { id: 'player-village-command-path', ok: playerFindings.length > 0, detail: `${playerFindings.length} player village foundings` },
    { id: 'npc-staged-village-path', ok: npcFindings.length > 0, detail: `${npcFindings.length} NPC village foundings` },
    { id: 'governor-is-not-office-holder', ok: governorOk, detail: `${findings.length - findings.filter((finding) => finding.governorHeldOfficeBefore).length}/${findings.length} governors held no office before founding` },
    { id: 'seven-settlements-and-seven-offices', ok: settlementsOk, detail: findings.map((finding) => `${finding.seed}:${finding.settlementsAfter}/${finding.officesAfter}`).join(', ') || 'no findings' },
    { id: 'currency-and-population-conserved', ok: conservationOk, detail: all.map((seed) => `${seed.seed}:currency=${seed.currencyTotal}:pop=${seed.totalPopulation}`).join(', ') },
  ];
  return { gate: gateResult('M6-AC-04', checks), uiPathCoveredByCli: false };
}

// ---------------------------------------------------------------------------
// Performance baseline gate and shared helpers
// ---------------------------------------------------------------------------

export interface M6BaselineComparison {
  readonly m5P50Ms: number;
  readonly m6P50Ms: number;
  readonly ratio: number;
  readonly verdict: 'passed' | 'disclosed_deviation' | 'failed';
  readonly thresholdPassRatio: 1.5;
  readonly thresholdFailRatio: 2;
}

/**
 * D33/M6-T-23 latency gate: M6 p50 <= 1.5x M5 p50 passes, > 2.0x fails, and
 * anything strictly between is a disclosed deviation.
 */
export function classifyBaselineRatio(m5P50Ms: number, m6P50Ms: number): M6BaselineComparison {
  if (!Number.isFinite(m5P50Ms) || m5P50Ms <= 0) {
    throw new Error('M5 baseline p50 must be a positive finite number');
  }
  if (!Number.isFinite(m6P50Ms) || m6P50Ms < 0) {
    throw new Error('M6 baseline p50 must be a non-negative finite number');
  }
  const ratio = m6P50Ms / m5P50Ms;
  const verdict: M6BaselineComparison['verdict'] = ratio <= 1.5 ? 'passed' : ratio > 2.0 ? 'failed' : 'disclosed_deviation';
  return { m5P50Ms, m6P50Ms, ratio, verdict, thresholdPassRatio: 1.5, thresholdFailRatio: 2 };
}

export interface M6BaselineTickSummary {
  readonly count: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

export function summarizeM6Latency(durations: readonly number[]): M5TickLatencyStats {
  return summarizeTickLatency(durations);
}

export { measureJsonUtf8Bytes, memorySnapshot, runtimeDetails };

/** Deterministic engine entry points re-exported for the report/baseline tools. */
export { createM6World, advanceM6Month, executeM6Command, createM6ContentRegistry };
