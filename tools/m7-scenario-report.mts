import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { derivePoliticsAuthority } from '../src/simulation/politics/authority';
import { M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP } from '../src/simulation/core/m5Types';
import { M6_EVENT_BUDGET_CLASSES, M6_INITIAL_TOTAL_POPULATION, M6_TOTAL_CURRENCY } from '../src/simulation/core/m6Types';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../src/simulation/core/m7Budget';
import { createM7ContentRegistry, m7Content, type M7Content } from '../src/simulation/core/m7Content';
import {
  advanceM7Month,
  executeM7Command,
  type M7ArchiveBudgetContext,
} from '../src/simulation/core/m7Engine';
import { listBreakthroughs, listPacts, listRealms, listRuins } from '../src/simulation/core/m7Queries';
import { checkM7WorldInvariants, createM7WorldStateSchema, hashM7WorldState } from '../src/simulation/core/m7State';
import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_BREAKTHROUGH_MONTHLY_CAP,
  M7_CONTENT_PACK_VERSION,
  M7_CREATURE_GUARD_BP,
  M7_CREATURE_GOAL_MONTHS,
  M7_ENGINE_VERSION,
  M7_ESCALATION_CAP_BP,
  M7_EVENT_FORMAT_VERSION,
  M7_LEDGER_MONTH_ZERO_CAP,
  M7_LEDGER_MONTHLY_CAP,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_EVENTS,
  M7_NON_AWAKENED_CAP_BP,
  M7_REALM_ENTRY_COST_MATERIALS,
  M7_REALM_MAX_FAILS,
  M7_REALM_MAX_STAY_MONTHS,
  M7_REALM_TRIALS_TO_BLESSING,
  M7_RUIN_APPROACH_BOLD_BP,
  M7_RUIN_EROSION_MONTHS,
  M7_RUIN_MAX_EXPLORATIONS,
  M7_RUIN_WOUND_VITALITY,
  M7_SCHEMA_VERSION,
  M7_TIER_BONUS_BP,
  m7GoalId,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../src/simulation/core/m7Types';
import { createM7World } from '../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../src/simulation/core/rng';
import { memorySnapshot, runtimeDetails, summarizeTickLatency } from './m5-harness';

// ---------------------------------------------------------------------------
// Protocol constants (frozen artefact of M7-C13; selections are recorded in
// evidence history and must not change once accepted)
// ---------------------------------------------------------------------------

export type M7ScenarioName = 'natural-emergence' | 'ruins' | 'pact' | 'realm' | 'breakthrough';
export type M7EvidenceKind = 'natural' | 'staged';

export const M7_SCENARIO_NAMES: readonly M7ScenarioName[] = Object.freeze([
  'natural-emergence',
  'ruins',
  'pact',
  'realm',
  'breakthrough',
]);

export const M7_PROTOCOL_SEEDS = Object.freeze({
  naturalEmergence: Object.freeze(['m7-campaign-1', 'm7-campaign-2', 'm7-campaign-3', 'm7-campaign-4', 'm7-campaign-5']),
  naturalGateSeeds: Object.freeze(['m7-campaign-1', 'm7-campaign-2', 'm7-campaign-3']),
  ruins: Object.freeze(['m7-ruin-1', 'm7-ruin-2', 'm7-ruin-3']),
  pact: Object.freeze(['m7-pact-1', 'm7-pact-2', 'm7-pact-3']),
  realm: Object.freeze(['m7-realm-1', 'm7-realm-2', 'm7-realm-3']),
  breakthrough: Object.freeze(['m7-awaken-1', 'm7-awaken-2', 'm7-awaken-3']),
});

export const M7_PROTOCOL_MONTHS = Object.freeze({
  naturalEmergence: 120,
  ruins: 24,
  pact: 36,
  realm: 24,
  breakthrough: 132,
});

export const M7_SCENARIO_EVIDENCE_KIND: Readonly<Record<M7ScenarioName, M7EvidenceKind>> = Object.freeze({
  'natural-emergence': 'natural',
  ruins: 'staged',
  pact: 'staged',
  realm: 'staged',
  breakthrough: 'staged',
});

const SCENARIO_ID: Readonly<Record<M7ScenarioName, string>> = Object.freeze({
  'natural-emergence': 'M7-T-19',
  ruins: 'M7-T-20',
  pact: 'M7-T-21',
  realm: 'M7-T-22',
  breakthrough: 'M7-T-23',
});

const SCENARIO_GATE: Readonly<Record<M7ScenarioName, string>> = Object.freeze({
  'natural-emergence': 'M7-AC-05',
  ruins: 'M7-AC-17',
  pact: 'M7-AC-07/12',
  realm: 'M7-AC-10',
  breakthrough: 'M7-AC-14',
});

const FOOD_RESOURCE_ID = 'shinobi-m3:resource-food';
const MATERIALS_RESOURCE_ID = 'shinobi-m3:resource-materials';
const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const S1_SETTLEMENT_ID = 'shinobi-m3:settlement-s1';
const LEAF_PROVINCE_ID = 'shinobi-m1:location-hidden-leaf';
const P8_PROVINCE_ID = 'shinobi-m3:province-p8';
const SPIRIT_PATH_ID = 'shinobi-m7:path-spirit-awakening';
const BEAST_PATH_ID = 'shinobi-m7:path-beast-bond';
const FORBIDDEN_PATH_ID = 'shinobi-m7:path-forbidden-insight';

const REGISTRY = createM7ContentRegistry();
const PACK: M7Content = m7Content(REGISTRY);
const M7_SCHEMA = createM7WorldStateSchema(PACK);

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export interface M7ProtocolStamp {
  readonly seeds: readonly string[];
  readonly expectedSeeds: readonly string[];
  readonly seedsFrozen: boolean;
  readonly months: number;
  readonly expectedMonths: number;
  readonly monthsMatchProtocol: boolean;
  readonly protocolCompliant: boolean;
}

export interface M7GateCheck {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface M7GateResult {
  readonly gate: string;
  readonly status: 'passed' | 'failed';
  readonly checks: readonly M7GateCheck[];
}

export interface M7EmergenceSeedSummary {
  readonly seed: string;
  readonly status: 'completed' | 'failed';
  readonly invariantProblems: readonly string[];
  readonly finalStateHash: string | null;
  readonly signals: {
    readonly creatureGoalChanges: number;
    readonly creatureEncounterResolved: number;
    readonly npcPactFormed: number;
    readonly creatureCountMin: number;
    readonly creatureCountMax: number;
    readonly maxEscalationBP: number;
    readonly maxNonAwakenedEscalationBP: number;
    readonly awakenedCount: number;
    readonly currencyTotal: number;
    readonly populationPlusCasualties: number;
    readonly maxEventsPerMonth: number;
    readonly maxLedgerEntriesPerMonth: number;
    readonly generationUnexplainedIncreases: number;
  };
}

export interface M7ScenarioSeedShape {
  readonly seed: string;
  readonly evidenceKind: M7EvidenceKind;
  readonly status: string;
  readonly invariantProblems: readonly string[];
  readonly [key: string]: unknown;
}

export interface M7ScenarioReportShape {
  readonly scenario: M7ScenarioName;
  readonly evidenceKind: M7EvidenceKind;
  readonly status: 'passed' | 'failed';
  readonly protocol: M7ProtocolStamp;
  readonly gate: M7GateResult;
  readonly invariantProblems: readonly string[];
  readonly seeds: readonly M7ScenarioSeedShape[];
  readonly [key: string]: unknown;
}

export interface M7ScenarioReportResultShape {
  readonly scenario: M7ScenarioName;
  readonly report: M7ScenarioReportShape;
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function arrayOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function boolOf(value: unknown): boolean {
  return value === true;
}

function payloadOf(event: M7ArchiveEvent): Record<string, unknown> {
  return recordOf((event as { readonly payload?: unknown }).payload);
}

function eventType(event: M7ArchiveEvent): string {
  return (event as { readonly type: string }).type;
}

function createFreshWorld(seed: string): M7WorldState {
  return createM7World({ seed, registry: REGISTRY });
}

function contractFactsFor(state: M7WorldState): NonNullable<M7ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as NonNullable<M7ArchiveBudgetContext['contractFactsById']>;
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
    } else if ((groups.get(fields.commandExecutionId) ?? []).some((candidate) => eventType(candidate) === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const participants = arrayOf((event as { readonly participants?: unknown }).participants);
    const contractParticipant = participants
      .map(recordOf)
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
      settlementId: fields.budgetClass === 'economy_monthly' && eventType(event) === 'settlement_month_settled'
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

function assertM7StageValid(state: M7WorldState, label: string): M7WorldState {
  const parsed = M7_SCHEMA.safeParse(state);
  if (!parsed.success) {
    const detail = parsed.error.issues.slice(0, 6)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Staged M7 state "${label}" violates the strict schema: ${detail}`);
  }
  return state;
}

function stageState(base: M7WorldState, label: string, mutate: (draft: M7WorldState) => void): M7WorldState {
  const draft = structuredClone(base) as M7WorldState;
  mutate(draft);
  return assertM7StageValid(draft, label);
}

function checkInvariantsSafe(state: M7WorldState, content: M7Content = PACK): string[] {
  return checkM7WorldInvariants(state, content);
}

interface TotalsAndCapsInput {
  readonly monthIndex: number;
  readonly state: M7WorldState;
  readonly monthEvents: readonly M7ArchiveEvent[];
  readonly ledgerEntryCount: number;
}

export function checkM7TotalsAndCaps(input: TotalsAndCapsInput): string[] {
  const problems: string[] = [];
  const currencyTotal = input.state.economy.accounts
    .filter((account) => account.resourceId === CURRENCY_RESOURCE_ID)
    .reduce((sum, account) => sum + account.balance, 0);
  if (currencyTotal !== M6_TOTAL_CURRENCY) {
    problems.push(`(I-13) currency total ${currencyTotal} != 144`);
  }
  const population = input.state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
  const conserved = population + input.state.civics.casualtiesTotal;
  if (conserved !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(`(I-14) population ${population} + casualties ${input.state.civics.casualtiesTotal} = ${conserved} != 6000`);
  }
  if (input.monthEvents.length > M7_MAX_EVENTS) {
    problems.push(`(I-13) month ${input.monthIndex} events ${input.monthEvents.length} exceed cap ${M7_MAX_EVENTS}`);
  }
  const ledgerCap = input.monthIndex === 0 ? M7_LEDGER_MONTH_ZERO_CAP : M7_LEDGER_MONTHLY_CAP;
  if (input.ledgerEntryCount > ledgerCap) {
    problems.push(`(I-12) month ${input.monthIndex} ledger entries ${input.ledgerEntryCount} exceed cap ${ledgerCap}`);
  }
  for (const event of input.monthEvents) {
    const version = (event as unknown as { readonly eventFormatVersion?: unknown }).eventFormatVersion;
    if (version !== M7_EVENT_FORMAT_VERSION) {
      problems.push(`(event format) month ${input.monthIndex} event ${String((event as unknown as { id?: unknown }).id)} format ${String(version)} != 7`);
      break;
    }
  }
  return problems;
}

function ledgerCountForMonth(state: M7WorldState, monthIndex: number): number {
  return state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
}

// ---------------------------------------------------------------------------
// Protocol stamp and report validation (pure, property-tested)
// ---------------------------------------------------------------------------

export function buildProtocolStamp(input: {
  readonly seeds: readonly string[];
  readonly expectedSeeds: readonly string[];
  readonly months: number;
  readonly expectedMonths: number;
}): M7ProtocolStamp {
  const seedsMatch = input.seeds.length === input.expectedSeeds.length
    && input.seeds.every((seed, index) => seed === input.expectedSeeds[index]);
  const monthsMatch = input.months === input.expectedMonths;
  return {
    seeds: [...input.seeds],
    expectedSeeds: [...input.expectedSeeds],
    seedsFrozen: seedsMatch,
    months: input.months,
    expectedMonths: input.expectedMonths,
    monthsMatchProtocol: monthsMatch,
    protocolCompliant: seedsMatch && monthsMatch,
  };
}

export function validateM7ScenarioReport(report: unknown): string[] {
  const problems: string[] = [];
  const shape = recordOf(report);
  const scenario = stringOf(shape.scenario) as M7ScenarioName;
  const knownScenario = (M7_SCENARIO_NAMES as readonly string[]).includes(scenario);
  const expectedKind = knownScenario ? M7_SCENARIO_EVIDENCE_KIND[scenario] : null;
  const evidenceKind = stringOf(shape.evidenceKind);
  const status = stringOf(shape.status);
  const protocol = recordOf(shape.protocol);
  const gate = recordOf(shape.gate);
  const gateChecks = arrayOf(gate.checks).map(recordOf);
  const seeds = arrayOf(shape.seeds).map(recordOf);
  const invariantProblems = arrayOf(shape.invariantProblems).map((entry) => String(entry));

  if (shape.schemaVersion !== 'm7-scenario-report@1') {
    problems.push('schemaVersion must be m7-scenario-report@1');
  }
  if (!knownScenario) {
    problems.push(`unknown scenario: ${scenario}`);
  } else if (evidenceKind !== expectedKind) {
    problems.push(`scenario ${scenario} must be labelled ${expectedKind}`);
  }
  if (status !== 'passed' && status !== 'failed') {
    problems.push(`status must be passed or failed, got ${status}`);
  }
  if (gate.status !== 'passed' && gate.status !== 'failed') {
    problems.push(`gate.status must be passed or failed, got ${String(gate.status)}`);
  }
  const allChecksOk = gateChecks.length > 0 && gateChecks.every((check) => check.ok === true);
  if (gateChecks.length === 0) {
    problems.push('gate must carry at least one check');
  }
  const gateStatusExpected = allChecksOk ? 'passed' : 'failed';
  if (gate.status !== gateStatusExpected) {
    problems.push(`gate.status ${String(gate.status)} inconsistent with checks (${gateStatusExpected})`);
  }
  const protocolSeeds = arrayOf(protocol.seeds).map((entry) => String(entry));
  const expectedSeeds = arrayOf(protocol.expectedSeeds).map((entry) => String(entry));
  const seedsMatch = protocolSeeds.length === expectedSeeds.length
    && protocolSeeds.every((seed, index) => seed === expectedSeeds[index]);
  if (protocol.seedsFrozen !== seedsMatch) {
    problems.push('protocol.seedsFrozen is inconsistent with protocol.seeds vs expectedSeeds');
  }
  if (protocol.monthsMatchProtocol !== (protocol.months === protocol.expectedMonths)) {
    problems.push('protocol.monthsMatchProtocol is inconsistent with months vs expectedMonths');
  }
  if (protocol.protocolCompliant !== (seedsMatch && protocol.months === protocol.expectedMonths)) {
    problems.push('protocol.protocolCompliant is inconsistent with seedsFrozen and monthsMatchProtocol');
  }
  for (const [index, seed] of seeds.entries()) {
    if (typeof seed.seed !== 'string' || seed.seed.length === 0) {
      problems.push(`seeds[${index}].seed must be a non-empty string`);
    }
  }
  if (seeds.length !== protocolSeeds.length) {
    problems.push(`protocol.seeds has ${protocolSeeds.length} entries but report carries ${seeds.length} seeds`);
  }
  for (const [index, seed] of seeds.entries()) {
    if (typeof seed.evidenceKind !== 'string' || seed.evidenceKind !== evidenceKind) {
      problems.push(`seeds[${index}] evidenceKind ${String(seed.evidenceKind)} does not match report evidenceKind ${evidenceKind}`);
    }
    const seedProblems = arrayOf(seed.invariantProblems).map((entry) => String(entry));
    if (seedProblems.length > 0 && seed.status === 'passed') {
      problems.push(`seeds[${index}] has invariant violations but claims status passed`);
    }
  }
  const anySeedProblems = seeds.some((seed) => arrayOf(seed.invariantProblems).length > 0);
  if (status === 'passed') {
    if (evidenceKind !== expectedKind) {
      problems.push(`report claims status passed with mislabelled evidenceKind ${evidenceKind}`);
    }
    if (invariantProblems.length > 0 || anySeedProblems) {
      problems.push('report claims status passed despite invariant violations');
    }
    if (gate.status !== 'passed') {
      problems.push('report claims status passed despite a failed gate');
    }
    if (protocol.protocolCompliant !== true || protocol.seedsFrozen !== true) {
      problems.push('report claims status passed without protocol-compliant seeds');
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Emergence gate (pure, property-tested)
// ---------------------------------------------------------------------------

function summarizeEmergenceGate(input: {
  readonly seeds: readonly M7EmergenceSeedSummary[];
  readonly gateSeeds: readonly string[];
}): M7GateResult {
  const { seeds, gateSeeds } = input;
  const checks: M7GateCheck[] = [];
  const add = (id: string, ok: boolean, detail: string): void => {
    checks.push({ id, ok, detail });
  };
  const cleanSeeds = seeds.filter((seed) => seed.status === 'completed' && seed.invariantProblems.length === 0).length;
  add('seeds-completed-without-invariant-violations', seeds.length > 0 && cleanSeeds === seeds.length,
    `${cleanSeeds}/${seeds.length} seeds completed with zero invariant problems`);
  const gateSummaries = seeds.filter((seed) => gateSeeds.includes(seed.seed));
  const gateWithBoth = gateSummaries.filter((seed) => seed.signals.creatureGoalChanges > 0 && seed.signals.creatureEncounterResolved > 0).length;
  add('gate-seeds-two-with-goal-change-and-encounter', gateWithBoth >= 2,
    `${gateWithBoth}/${gateSummaries.length} gate seeds show creature_goal_changed and creature_encounter_resolved`);
  const gateWithGoalChange = gateSummaries.filter((seed) => seed.signals.creatureGoalChanges >= 1).length;
  add('gate-seeds-every-goal-change', gateSummaries.length === gateSeeds.length && gateWithGoalChange === gateSeeds.length,
    `${gateWithGoalChange}/${gateSeeds.length} gate seeds show at least one creature_goal_changed`);
  const gateWithNpcPact = gateSummaries.filter((seed) => seed.signals.npcPactFormed >= 1).length;
  add('gate-seeds-npc-pact', gateWithNpcPact >= 1,
    `${gateWithNpcPact}/${gateSummaries.length} gate seeds show at least one NPC pact_formed`);
  add('creatures-always-four', seeds.length > 0 && seeds.every((seed) => seed.signals.creatureCountMin === 4 && seed.signals.creatureCountMax === 4),
    seeds.map((seed) => `${seed.seed}:${seed.signals.creatureCountMin}-${seed.signals.creatureCountMax}`).join(', '));
  const maxEscalation = seeds.reduce((max, seed) => Math.max(max, seed.signals.maxEscalationBP), 0);
  const maxNonAwakened = seeds.reduce((max, seed) => Math.max(max, seed.signals.maxNonAwakenedEscalationBP), 0);
  add('escalation-within-bounds', seeds.length > 0 && maxEscalation <= M7_ESCALATION_CAP_BP && maxNonAwakened <= M7_NON_AWAKENED_CAP_BP,
    `max escalationTotalBP ${maxEscalation} (cap ${M7_ESCALATION_CAP_BP}), max non-awakened ${maxNonAwakened} (cap ${M7_NON_AWAKENED_CAP_BP})`);
  add('awakened-lifetime-at-most-six', seeds.length > 0 && seeds.every((seed) => seed.signals.awakenedCount <= M7_MAX_AWAKENED_BEINGS),
    `awakened counts ${seeds.map((seed) => `${seed.seed}:${seed.signals.awakenedCount}`).join(', ')} (cap ${M7_MAX_AWAKENED_BEINGS})`);
  add('conservation-currency-144-and-population-6000', seeds.length > 0 && seeds.every((seed) =>
    seed.signals.currencyTotal === M6_TOTAL_CURRENCY && seed.signals.populationPlusCasualties === M6_INITIAL_TOTAL_POPULATION),
  seeds.map((seed) => `${seed.seed}:currency=${seed.signals.currencyTotal},pop+cas=${seed.signals.populationPlusCasualties}`).join(', '));
  add('month-event-and-ledger-caps', seeds.length > 0 && seeds.every((seed) =>
    seed.signals.maxEventsPerMonth <= M7_MAX_EVENTS && seed.signals.maxLedgerEntriesPerMonth <= M7_LEDGER_MONTHLY_CAP),
  seeds.map((seed) => `${seed.seed}:events=${seed.signals.maxEventsPerMonth},ledger=${seed.signals.maxLedgerEntriesPerMonth}`).join(', '));
  const hashes = seeds.map((seed) => seed.finalStateHash ?? '').filter((hash) => hash.length > 0);
  add('canonical-hashes-distinct', hashes.length === seeds.length && new Set(hashes).size === hashes.length,
    `${new Set(hashes).size}/${seeds.length} distinct final state hashes`);
  const unexplained = seeds.reduce((sum, seed) => sum + seed.signals.generationUnexplainedIncreases, 0);
  add('awakened-generation-increases-explained', seeds.length > 0 && unexplained === 0,
    `${unexplained} unexplained generation awakened-count increases`);
  const status = checks.every((check) => check.ok) ? 'passed' : 'failed';
  return { gate: 'M7-AC-05', status, checks };
}

export function evaluateM7EmergenceGate(input: {
  readonly seeds: readonly M7EmergenceSeedSummary[];
  readonly gateSeeds?: readonly string[];
}): { readonly gate: M7GateResult } {
  return { gate: summarizeEmergenceGate({ seeds: input.seeds, gateSeeds: input.gateSeeds ?? M7_PROTOCOL_SEEDS.naturalGateSeeds }) };
}

// ---------------------------------------------------------------------------
// Command helper
// ---------------------------------------------------------------------------

interface CommandObservation {
  readonly label: string;
  readonly kind: string;
  readonly status: 'applied' | 'rejected' | 'duplicate' | 'interrupted';
  readonly code: string | null;
  readonly message: string | null;
  readonly monthIndex: number;
  readonly eventTypes: readonly string[];
}

interface CommandOutcomeResult {
  readonly state: M7WorldState;
  readonly observation: CommandObservation;
  readonly events: readonly M7ArchiveEvent[];
}

function applyScenarioCommand(
  state: M7WorldState,
  seed: string,
  label: string,
  kind: string,
  payload: Record<string, unknown>,
  actorId?: string,
): CommandOutcomeResult {
  const actor = actorId ?? String(state.politics.controlledCharacterId ?? '');
  const commandId = deriveStableId('cmd', `m7-scenario|${seed}|${label}`);
  const outcome = executeM7Command(state, {
    commandId,
    actorId: actor as never,
    expectedRevision: state.revision,
    kind,
    payload,
  }, currentArchive(state));
  const result = outcome.result;
  const base = { label, kind, monthIndex: state.clock.monthIndex };
  if (result.status === 'rejected') {
    return {
      state: outcome.state,
      observation: { ...base, status: 'rejected', code: result.code, message: result.message, eventTypes: [] },
      events: [],
    };
  }
  if (result.status === 'duplicate') {
    return {
      state: outcome.state,
      observation: { ...base, status: 'duplicate', code: null, message: 'duplicate commandId', eventTypes: [] },
      events: [],
    };
  }
  const events = result.events as M7ArchiveEvent[];
  return {
    state: outcome.state,
    observation: {
      ...base,
      status: result.status,
      code: null,
      message: result.status === 'interrupted' ? result.pauseReason : null,
      eventTypes: events.map((event) => eventType(event)),
    },
    events,
  };
}

// ---------------------------------------------------------------------------
// Staging helpers
// ---------------------------------------------------------------------------

function authorityPermissions(state: M7WorldState, characterId: string): readonly string[] {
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

function spenderForSettlement(state: M7WorldState, settlementId: string): string {
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    const permissions = authorityPermissions(state, String(character.characterId));
    if (permissions.includes(`account.spend:${settlementId}`)) return String(character.characterId);
  }
  throw new Error(`no living account holder can spend ${settlementId}`);
}

function settlementAccountId(state: M7WorldState, settlementId: string, resourceId: string): string {
  const account = state.economy.accounts.find((candidate) =>
    candidate.kind === 'settlement' && candidate.settlementId === settlementId && candidate.resourceId === resourceId);
  if (account === undefined) throw new Error(`missing settlement account ${settlementId}/${resourceId}`);
  return account.accountId;
}

function adjustAccountBalance(draft: M7WorldState, accountId: string, delta: number): void {
  const account = draft.economy.accounts.find((candidate) => candidate.accountId === accountId);
  if (account === undefined) throw new Error(`unknown account ${accountId}`);
  account.balance += delta;
  const checkpoint = draft.economy.ledgerCheckpoint.balancesByAccountId;
  checkpoint[accountId] = (checkpoint[accountId] ?? 0) + delta;
}

function setAccountBalance(draft: M7WorldState, accountId: string, target: number): void {
  const account = draft.economy.accounts.find((candidate) => candidate.accountId === accountId);
  if (account === undefined) throw new Error(`unknown account ${accountId}`);
  adjustAccountBalance(draft, accountId, target - account.balance);
}

function openRuinStage(draft: M7WorldState, ruinId: string): void {
  draft.supernatural.ruins = draft.supernatural.ruins.map((ruin) =>
    ruin.ruinId === ruinId ? { ...ruin, status: 'open' as const, wardBroken: true } : ruin);
  draft.supernatural.realms = draft.supernatural.realms.map((realm) =>
    realm.gateRuinId === ruinId ? { ...realm, status: 'open' as const } : realm);
}

function moveArtifactToCharacter(draft: M7WorldState, artifactId: string, characterId: string): void {
  const artifact = draft.supernatural.artifacts.find((candidate) => candidate.artifactId === artifactId);
  if (artifact === undefined) throw new Error(`unknown artifact ${artifactId}`);
  const fromRef = artifact.holder;
  if (fromRef.kind === 'ruin' && fromRef.id !== null) {
    draft.supernatural.ruins = draft.supernatural.ruins.map((ruin) =>
      ruin.ruinId === fromRef.id ? { ...ruin, heldArtifactId: null } : ruin);
  }
  artifact.holder = { kind: 'character', id: characterId } as never;
  artifact.provenance = [...artifact.provenance, {
    monthIndex: draft.clock.monthIndex,
    eventId: formatSequenceId('evt', draft.eventSequence + 1) as never,
    kind: 'gifted',
    fromRef,
    toRef: { kind: 'character', id: characterId } as never,
  }];
}

function settleRolls(streamName: string, bound: number, predicate: (rolls: readonly number[]) => boolean, count = 1): string {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % bound);
  for (let candidate = 1n; candidate < 4_000_000n; candidate += 1n) {
    let current = candidate;
    const rolls: number[] = [];
    while (rolls.length < count) {
      const next = splitmix64Next(current);
      current = next.state;
      const value = Number(next.value >> 11n);
      if (value >= cutoff) continue;
      rolls.push(value % bound);
    }
    if (predicate(rolls)) return candidate.toString(16).padStart(16, '0');
  }
  throw new Error(`cannot find encoded roll for stream ${streamName}`);
}

function setLifeStreams(
  draft: M7WorldState,
  options: { readonly mortalCharacterIds: readonly string[] },
): void {
  const mortal = new Set(options.mortalCharacterIds);
  const mortalEncoding = settleRolls('character.life.mortal', 10_000, (rolls) => (rolls[0] ?? 10_000) < 50);
  const survivorEncoding = settleRolls('character.life.survivor', 10_000, (rolls) => (rolls[0] ?? 0) >= 9_000);
  const streams: Record<string, string> = { ...draft.rng.streams };
  for (const character of draft.characters) {
    if (character.status !== 'living') continue;
    const key = `character.life.${String(character.characterId)}`;
    streams[key] = mortal.has(String(character.characterId)) ? mortalEncoding : survivorEncoding;
  }
  draft.rng = rngSnapshotSchema.parse({ ...draft.rng, streams });
}

function moveOtherSpendersOutOfProvince(
  draft: M7WorldState,
  provinceId: string,
  keepCharacterIds: readonly string[],
  destinationProvinceId: string = 'shinobi-m1:location-river-crossing',
): void {
  const keep = new Set(keepCharacterIds);
  for (const character of draft.characters) {
    if (character.status !== 'living') continue;
    const id = String(character.characterId);
    if (keep.has(id)) continue;
    if (character.locationId !== provinceId) continue;
    const permissions = derivePoliticsAuthority({
      politics: draft.politics,
      characters: draft.characters.map((candidate) => ({
        characterId: candidate.characterId,
        status: candidate.status,
        birthMonthIndex: candidate.birthMonthIndex,
      })),
      characterId: character.characterId,
      monthIndex: draft.clock.monthIndex,
    }).permissions;
    if (!permissions.some((permission) => permission.startsWith('account.spend:'))) continue;
    character.locationId = destinationProvinceId;
  }
}

function standingRuinProvinceIds(state: M7WorldState): Set<string> {
  return new Set(
    state.supernatural.ruins
      .filter((ruin) => ruin.status !== 'collapsed' && ruin.status !== 'depleted')
      .map((ruin) => ruin.provinceId),
  );
}

function speciesHabitatsOf(
  speciesId: string,
  speciesHabitats: readonly { readonly speciesId: string; readonly habitatProvinceIds: readonly string[] }[],
): readonly string[] {
  return speciesHabitats.find((species) => species.speciesId === speciesId)?.habitatProvinceIds ?? [];
}

/**
 * D39 staging isolation: `selectCreatureGoal` now picks `seek_pact` before
 * `hunt`, so every other creature sharing a province with an account.spend
 * holder would also compete for the single monthly NPC pact slot. Ruin guard
 * priority still pre-empts `seek_pact`, so each non-kept creature is moved
 * into one of its own habitat provinces that contains a standing ruin
 * (I-08 stays intact). Returns human-readable staging notes.
 */
export function stageCreaturesIntoRuinGuardHabitats(
  draft: M7WorldState,
  keepCreatureIds: readonly string[] = [],
  speciesHabitats: readonly { readonly speciesId: string; readonly habitatProvinceIds: readonly string[] }[] = PACK.creatureSpecies,
): string[] {
  const standing = standingRuinProvinceIds(draft);
  const keep = new Set(keepCreatureIds);
  const notes: string[] = [];
  for (const creature of draft.supernatural.creatures) {
    if (keep.has(creature.creatureId)) continue;
    if (standing.has(creature.provinceId)) continue;
    const target = speciesHabitatsOf(creature.speciesId, speciesHabitats).find((provinceId) => standing.has(provinceId));
    if (target === undefined) continue;
    notes.push(`${creature.creatureId} (${creature.speciesId}) moved ${creature.provinceId} -> ${target} (standing ruin: guard priority over seek_pact)`);
    creature.provinceId = target;
  }
  return notes;
}

/**
 * S-E forbidden-insight lifetime-six staging isolation: guard-duty habitats
 * cover three species in a fresh world, but a species whose two habitat
 * provinces hold no ruin (storm-raven in m7-awaken-3) could still seek a pact
 * once it shares a province with an account.spend holder, creating an
 * unintended beast-bond breakthrough candidate. Spend-authority holders are
 * moved out of such a creature's current province and all its habitat
 * provinces into a quiet province outside that set.
 */
export function stageBreakthroughLifetimeIsolation(
  draft: M7WorldState,
  speciesHabitats: readonly { readonly speciesId: string; readonly habitatProvinceIds: readonly string[] }[] = PACK.creatureSpecies,
): string[] {
  const notes = stageCreaturesIntoRuinGuardHabitats(draft, [], speciesHabitats);
  const standing = standingRuinProvinceIds(draft);
  const destinations = [
    'shinobi-m1:location-river-crossing',
    LEAF_PROVINCE_ID,
    'shinobi-m1:location-training-ground',
    P8_PROVINCE_ID,
  ];
  for (const creature of draft.supernatural.creatures) {
    if (standing.has(creature.provinceId)) continue;
    const habitats = speciesHabitatsOf(creature.speciesId, speciesHabitats);
    if (habitats.some((provinceId) => standing.has(provinceId))) continue;
    const cleared = [...new Set([creature.provinceId, ...habitats])];
    const destination = destinations.find((provinceId) => !cleared.includes(provinceId));
    if (destination === undefined) continue;
    for (const provinceId of cleared) {
      moveOtherSpendersOutOfProvince(draft, provinceId, [], destination);
      notes.push(`spend-authority holders moved out of ${provinceId} -> ${destination} (${creature.creatureId} ${creature.speciesId} has no standing-ruin habitat)`);
    }
  }
  return notes;
}

function pickRuinWithSettlement(state: M7WorldState): { ruinId: string; provinceId: string; settlementId: string } {
  const sorted = [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
  const withLeaf = sorted.find((ruin) => ruin.provinceId === LEAF_PROVINCE_ID
    && state.economy.settlements.some((settlement) => settlement.provinceId === ruin.provinceId));
  const chosen = withLeaf ?? sorted.find((ruin) =>
    state.economy.settlements.some((settlement) => settlement.provinceId === ruin.provinceId));
  if (chosen === undefined) throw new Error('no ruin sits in a settlement province');
  const settlement = state.economy.settlements.find((candidate) => candidate.provinceId === chosen.provinceId);
  if (settlement === undefined) throw new Error(`missing settlement in ${chosen.provinceId}`);
  return { ruinId: chosen.ruinId, provinceId: chosen.provinceId, settlementId: settlement.settlementId };
}

interface PeakMemory {
  readonly heapUsedBytes: number;
  readonly rssBytes: number;
}

function peakMemory(current: PeakMemory, snapshot: PeakMemory): PeakMemory {
  return {
    heapUsedBytes: Math.max(current.heapUsedBytes, snapshot.heapUsedBytes),
    rssBytes: Math.max(current.rssBytes, snapshot.rssBytes),
  };
}

function snapshotPeak(): PeakMemory {
  const snapshot = memorySnapshot();
  return { heapUsedBytes: snapshot.heapUsedBytes, rssBytes: snapshot.rssBytes };
}

// ---------------------------------------------------------------------------
// S-A natural-emergence (5 seeds x 120 months)
// ---------------------------------------------------------------------------

interface NaturalSeedRun {
  readonly summary: M7EmergenceSeedSummary;
  readonly report: Record<string, unknown>;
  readonly peak: PeakMemory;
}

function runNaturalEmergenceSeed(seed: string, months: number): NaturalSeedRun {
  const startedAt = performance.now();
  let state = createFreshWorld(seed);
  const invariantProblems: string[] = [];
  const tickDurationsMs: number[] = [];
  const eventsOfInterest: {
    creatureGoalChanged: Record<string, unknown>[];
    creatureEncounterResolved: Record<string, unknown>[];
    creatureDied: Record<string, unknown>[];
    ruinExplored: Record<string, unknown>[];
    artifactRecorded: Record<string, unknown>[];
    artifactDestroyed: Record<string, unknown>[];
    pactFormed: Record<string, unknown>[];
    pactTitheShortfall: Record<string, unknown>[];
    pactBreached: Record<string, unknown>[];
    pactEnded: Record<string, unknown>[];
    realmTrialResolved: Record<string, unknown>[];
    realmTrapped: Record<string, unknown>[];
    breakthroughAchieved: Record<string, unknown>[];
    breakthroughWeakened: Record<string, unknown>[];
    breakthroughEnded: Record<string, unknown>[];
  } = {
    creatureGoalChanged: [], creatureEncounterResolved: [], creatureDied: [], ruinExplored: [],
    artifactRecorded: [], artifactDestroyed: [], pactFormed: [], pactTitheShortfall: [], pactBreached: [],
    pactEnded: [], realmTrialResolved: [], realmTrapped: [], breakthroughAchieved: [],
    breakthroughWeakened: [], breakthroughEnded: [],
  };
  let rejection: Record<string, unknown> | null = null;
  let monthsCompleted = 0;
  let maxEventsPerMonth = 0;
  let maxLedgerEntriesPerMonth = 0;
  let creatureCountMin = 4;
  let creatureCountMax = 4;
  let maxEscalationBP = 0;
  let maxNonAwakenedEscalationBP = 0;
  let peak: PeakMemory = snapshotPeak();
  const generationRows: {
    generation: number;
    controlledCharacterId: string | null;
    startMonthIndex: number;
    endMonthIndex: number;
    months: number;
    maxEscalationBP: number;
    awakenedAchievements: number;
    awakenedEnded: number;
    increaseOverPrevious: number | null;
    explanation: string | null;
    explained: boolean | null;
  }[] = [];
  const endedByBreakthrough = new Map<string, { monthIndex: number; reason: string }>();
  const achievedGenByBreakthrough = new Map<string, number>();
  let currentGeneration = 0;
  const startControlled = state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId);
  generationRows.push({
    generation: 0,
    controlledCharacterId: startControlled,
    startMonthIndex: 0,
    endMonthIndex: 0,
    months: 0,
    maxEscalationBP: 0,
    awakenedAchievements: 0,
    awakenedEnded: 0,
    increaseOverPrevious: null,
    explanation: null,
    explained: null,
  });
  for (let step = 0; step < months; step += 1) {
    const beforeControlled = state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId);
    const startedTick = performance.now();
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    const durationMs = performance.now() - startedTick;
    if (outcome.result.status !== 'applied') {
      rejection = {
        monthIndex: state.clock.monthIndex + 1,
        status: outcome.result.status,
        code: outcome.result.status === 'rejected' ? outcome.result.code : null,
        message: outcome.result.status === 'rejected' ? outcome.result.message : null,
      };
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    tickDurationsMs.push(durationMs);
    peak = peakMemory(peak, snapshotPeak());
    maxEventsPerMonth = Math.max(maxEventsPerMonth, monthEvents.length);
    const monthLedgerCount = ledgerCountForMonth(state, monthIndex);
    maxLedgerEntriesPerMonth = Math.max(maxLedgerEntriesPerMonth, monthLedgerCount);
    const invProblems = checkInvariantsSafe(state);
    const capProblems = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: monthLedgerCount });
    for (const problem of [...invProblems, ...capProblems]) invariantProblems.push(`month ${monthIndex}: ${problem}`);
    const creatureCount = state.supernatural.creatures.length;
    creatureCountMin = Math.min(creatureCountMin, creatureCount);
    creatureCountMax = Math.max(creatureCountMax, creatureCount);
    const breakdown = listBreakthroughs(state);
    let monthMaxEscalation = 0;
    let monthMaxNonAwakened = 0;
    for (const row of breakdown.escalations) {
      monthMaxEscalation = Math.max(monthMaxEscalation, row.totalBP);
      if (row.awakenedBonusBP === 0) monthMaxNonAwakened = Math.max(monthMaxNonAwakened, row.totalBP);
    }
    maxEscalationBP = Math.max(maxEscalationBP, monthMaxEscalation);
    maxNonAwakenedEscalationBP = Math.max(maxNonAwakenedEscalationBP, monthMaxNonAwakened);
    const currentGenerationRow = generationRows[generationRows.length - 1]!;
    const afterControlled = state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId);
    if (afterControlled !== beforeControlled && afterControlled !== null) {
      currentGenerationRow.endMonthIndex = monthIndex;
      currentGeneration += 1;
      generationRows.push({
        generation: currentGeneration,
        controlledCharacterId: afterControlled,
        startMonthIndex: monthIndex,
        endMonthIndex: monthIndex,
        months: 0,
        maxEscalationBP: monthMaxEscalation,
        awakenedAchievements: 0,
        awakenedEnded: 0,
        increaseOverPrevious: null,
        explanation: null,
        explained: null,
      });
    }
    const activeGenerationRow = generationRows[generationRows.length - 1]!;
    activeGenerationRow.endMonthIndex = monthIndex;
    activeGenerationRow.months = activeGenerationRow.endMonthIndex - activeGenerationRow.startMonthIndex;
    activeGenerationRow.maxEscalationBP = Math.max(activeGenerationRow.maxEscalationBP, monthMaxEscalation);
    for (const event of monthEvents) {
      const payload = payloadOf(event);
      const type = eventType(event);
      if (type === 'creature_goal_changed') {
        eventsOfInterest.creatureGoalChanged.push({ monthIndex, ...payload });
      } else if (type === 'creature_encounter_resolved') {
        eventsOfInterest.creatureEncounterResolved.push({ monthIndex, ...payload });
      } else if (type === 'creature_died') {
        eventsOfInterest.creatureDied.push({ monthIndex, ...payload });
      } else if (type === 'ruin_explored') {
        eventsOfInterest.ruinExplored.push({ monthIndex, ...payload });
      } else if (type === 'artifact_recorded') {
        eventsOfInterest.artifactRecorded.push({ monthIndex, origin: payload.origin, artifactId: payload.artifactId, blueprintId: payload.blueprintId });
      } else if (type === 'artifact_destroyed') {
        eventsOfInterest.artifactDestroyed.push({ monthIndex, ...payload });
      } else if (type === 'pact_formed') {
        eventsOfInterest.pactFormed.push({
          monthIndex,
          pactId: payload.pactId,
          kind: payload.kind,
          partnerCharacterId: payload.partnerCharacterId,
          settlementId: payload.settlementId,
          trigger: payload.trigger,
        });
      } else if (type === 'pact_tithe_shortfall') {
        eventsOfInterest.pactTitheShortfall.push({ monthIndex, ...payload });
      } else if (type === 'pact_breached') {
        eventsOfInterest.pactBreached.push({ monthIndex, ...payload });
      } else if (type === 'pact_ended') {
        eventsOfInterest.pactEnded.push({ monthIndex, ...payload });
      } else if (type === 'realm_trial_resolved') {
        eventsOfInterest.realmTrialResolved.push({ monthIndex, realmId: payload.realmId, outcome: payload.outcome, trialPasses: payload.trialPasses, fails: payload.fails });
      } else if (type === 'realm_trapped') {
        eventsOfInterest.realmTrapped.push({ monthIndex, ...payload });
      } else if (type === 'breakthrough_achieved') {
        eventsOfInterest.breakthroughAchieved.push({ monthIndex, ...payload });
        const breakthroughId = stringOf(payload.breakthroughId);
        achievedGenByBreakthrough.set(breakthroughId, currentGeneration);
        activeGenerationRow.awakenedAchievements += 1;
      } else if (type === 'breakthrough_weakened') {
        eventsOfInterest.breakthroughWeakened.push({ monthIndex, ...payload });
      } else if (type === 'breakthrough_ended') {
        eventsOfInterest.breakthroughEnded.push({ monthIndex, ...payload });
        endedByBreakthrough.set(stringOf(payload.breakthroughId), {
          monthIndex: numberOf(payload.endedMonthIndex),
          reason: stringOf(payload.reason),
        });
        activeGenerationRow.awakenedEnded += 1;
      }
    }
  }
  // Generation monotonicity explanation rows.
  let generationUnexplainedIncreases = 0;
  for (let index = 1; index < generationRows.length; index += 1) {
    const current = generationRows[index]!;
    const previous = generationRows[index - 1]!;
    const increase = current.awakenedAchievements - previous.awakenedAchievements;
    current.increaseOverPrevious = increase;
    if (increase > 0) {
      const endedPrev: string[] = [];
      for (const [breakthroughId, achievedGeneration] of achievedGenByBreakthrough.entries()) {
        if (achievedGeneration !== previous.generation) continue;
        const ended = endedByBreakthrough.get(breakthroughId);
        if (ended !== undefined && ended.monthIndex <= current.endMonthIndex) {
          endedPrev.push(`${breakthroughId}:${ended.reason}@${ended.monthIndex}`);
        }
      }
      current.explained = endedPrev.length > 0;
      current.explanation = endedPrev.length > 0
        ? `generation ${current.generation} awakened count ${current.awakenedAchievements} > generation ${previous.generation} ${previous.awakenedAchievements}; previous-generation records ended: ${endedPrev.join(', ')}`
        : `generation ${current.generation} awakened count ${current.awakenedAchievements} > generation ${previous.generation} ${previous.awakenedAchievements} without a matching previous-generation ended event`;
      if (!current.explained) generationUnexplainedIncreases += 1;
    }
  }
  const controlDeaths = generationRows.slice(1).map((row) => ({
    newGeneration: row.generation,
    controlledCharacterId: row.controlledCharacterId,
    startMonthIndex: row.startMonthIndex,
  }));
  const finalHash = hashM7WorldState(state);
  const breakdown = listBreakthroughs(state);
  const escalations = [...breakdown.escalations].sort((left, right) => right.totalBP - left.totalBP);
  const currencyTotal = state.economy.accounts
    .filter((account) => account.resourceId === CURRENCY_RESOURCE_ID)
    .reduce((sum, account) => sum + account.balance, 0);
  const population = state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
  const populationPlusCasualties = population + state.civics.casualtiesTotal;
  const awakenedRecords = breakdown.records.map((record) => ({
    breakthroughId: record.breakthroughId,
    characterId: record.characterId,
    pathId: record.pathId,
    tier: record.tier,
    achievedMonthIndex: record.achievedMonthIndex,
    wearMonths: record.wearMonths,
    status: record.status,
    endedMonthIndex: record.endedMonthIndex,
    endReason: record.endReason,
    effectiveTierBonusBP: record.effectiveTierBonusBP,
  }));
  const pactFormationCount = eventsOfInterest.pactFormed.length;
  const npcPactFormed = eventsOfInterest.pactFormed.filter((event) => event.trigger === 'npc').length;
  const summary: M7EmergenceSeedSummary = {
    seed,
    status: rejection === null && monthsCompleted === months && invariantProblems.length === 0 ? 'completed' : 'failed',
    invariantProblems,
    finalStateHash: finalHash,
    signals: {
      creatureGoalChanges: eventsOfInterest.creatureGoalChanged.length,
      creatureEncounterResolved: eventsOfInterest.creatureEncounterResolved.length,
      npcPactFormed,
      creatureCountMin,
      creatureCountMax,
      maxEscalationBP,
      maxNonAwakenedEscalationBP,
      awakenedCount: awakenedRecords.length,
      currencyTotal,
      populationPlusCasualties,
      maxEventsPerMonth,
      maxLedgerEntriesPerMonth,
      generationUnexplainedIncreases,
    },
  };
  const report: Record<string, unknown> = {
    seed,
    evidenceKind: 'natural',
    source: 'advanceM7Month',
    status: summary.status,
    monthsRequested: months,
    monthsCompleted,
    rejection,
    finalStateHash: finalHash,
    invariantProblems,
    tickLatencyMs: summarizeTickLatency(tickDurationsMs),
    runtimeMs: performance.now() - startedAt,
    maxEventsPerMonth,
    maxLedgerEntriesPerMonth,
    creatureCount: { min: creatureCountMin, max: creatureCountMax },
    maxEscalationBP,
    maxNonAwakenedEscalationBP,
    finalEscalationTop5: escalations.slice(0, 5).map((row) => ({
      characterId: row.characterId,
      totalBP: row.totalBP,
      awakenedBonusBP: row.awakenedBonusBP,
      artifactBP: row.artifactBP,
      pactGrantBP: row.pactGrantBP,
      capBP: row.capBP,
    })),
    awakenedRecords,
    signals: {
      ruinExplored: eventsOfInterest.ruinExplored.length,
      artifactRecorded: eventsOfInterest.artifactRecorded.length,
      artifactDestroyed: eventsOfInterest.artifactDestroyed.length,
      creatureGoalChanged: eventsOfInterest.creatureGoalChanged.length,
      creatureEncounterResolved: eventsOfInterest.creatureEncounterResolved.length,
      creatureDied: eventsOfInterest.creatureDied.length,
      pactFormed: pactFormationCount,
      pactFormedPlayer: pactFormationCount - npcPactFormed,
      pactFormedNpc: npcPactFormed,
      pactTitheShortfall: eventsOfInterest.pactTitheShortfall.length,
      pactBreached: eventsOfInterest.pactBreached.length,
      pactEnded: eventsOfInterest.pactEnded.length,
      realmTrialResolved: eventsOfInterest.realmTrialResolved.length,
      realmTrapped: eventsOfInterest.realmTrapped.length,
      breakthroughAchieved: eventsOfInterest.breakthroughAchieved.length,
      breakthroughWeakened: eventsOfInterest.breakthroughWeakened.length,
      breakthroughEnded: eventsOfInterest.breakthroughEnded.length,
    },
    timelines: eventsOfInterest,
    conservation: {
      currencyTotal,
      population,
      casualtiesTotal: state.civics.casualtiesTotal,
      populationPlusCasualties,
      matchesProtocol: currencyTotal === M6_TOTAL_CURRENCY && populationPlusCasualties === M6_INITIAL_TOTAL_POPULATION,
    },
    generations: generationRows,
    controlDeaths,
    creaturesAtEnd: [...state.supernatural.creatures]
      .sort((left, right) => compareStableIds(left.creatureId, right.creatureId))
      .map((creature) => ({
        creatureId: creature.creatureId,
        speciesId: creature.speciesId,
        provinceId: creature.provinceId,
        status: creature.status,
        goalKind: creature.goals[0]?.kind ?? null,
      })),
    ruinsAtEnd: listRuins(state).map((ruin) => ({
      ruinId: ruin.ruinId,
      status: ruin.status,
      wardBroken: ruin.wardBroken,
      explorationCount: ruin.explorationCount,
      erosionMonths: ruin.erosionMonths,
    })),
    pactsAtEnd: listPacts(state).map((pact) => ({ pactId: pact.pactId, kind: pact.kind, partnerCharacterId: pact.partnerCharacterId })),
    realmsAtEnd: listRealms(state).map((realm) => ({
      realmId: realm.realmId,
      status: realm.status,
      visitorCharacterId: realm.visitorCharacterId,
      monthsInside: realm.monthsInside,
    })),
  };
  return { summary, report, peak };
}

// ---------------------------------------------------------------------------
// S-B ruins (staged)
// ---------------------------------------------------------------------------

interface RuinThresholds {
  readonly guarded: boolean;
  readonly effectiveWardBP: number;
  readonly lootThresholdBP: number;
  readonly openThresholdBP: number;
}

function ruinThresholds(state: M7WorldState, ruinId: string, approach: 'cautious' | 'bold'): RuinThresholds {
  const ruin = state.supernatural.ruins.find((candidate) => candidate.ruinId === ruinId);
  if (ruin === undefined) throw new Error(`unknown ruin ${ruinId}`);
  const blueprint = PACK.ruinBlueprint(ruin.blueprintId);
  const guarded = state.supernatural.creatures.some((creature) =>
    creature.status === 'active'
      && creature.provinceId === ruin.provinceId
      && creature.goals.some((goal) => (goal.kind === 'guard' || goal.kind === 'hoard')
        && goal.targetRef !== null && goal.targetRef.kind === 'ruin' && goal.targetRef.id === ruin.ruinId));
  const effectiveWardBP = Math.min(9_000, blueprint.wardBP + (guarded ? M7_CREATURE_GUARD_BP : 0));
  const baseLoot = 10_000 - effectiveWardBP;
  const baseOpen = baseLoot + 1_000;
  return {
    guarded,
    effectiveWardBP,
    lootThresholdBP: approach === 'bold' ? Math.min(9_500, baseLoot + M7_RUIN_APPROACH_BOLD_BP) : baseLoot,
    openThresholdBP: approach === 'bold' ? Math.min(9_900, baseOpen + M7_RUIN_APPROACH_BOLD_BP) : baseOpen,
  };
}

function expectedRuinOutcome(
  state: M7WorldState,
  ruinId: string,
  rollBP: number,
  thresholds: RuinThresholds,
): 'loot' | 'lore' | 'open' | 'ward_strike' {
  const ruin = state.supernatural.ruins.find((candidate) => candidate.ruinId === ruinId)!;
  const relicInstanced = ruin.remainingRelicBlueprintId !== null
    && state.supernatural.artifacts.some((artifact) => artifact.blueprintId === ruin.remainingRelicBlueprintId);
  if (rollBP < thresholds.lootThresholdBP) {
    return ruin.remainingRelicBlueprintId !== null && !relicInstanced ? 'loot' : 'lore';
  }
  if (rollBP < thresholds.openThresholdBP) {
    return ruin.wardBroken ? 'lore' : 'open';
  }
  return 'ward_strike';
}

function runRuinExploreEpisode(
  seed: string,
  ruinId: string,
  options: { readonly guarded: boolean; readonly forceWardBroken: boolean },
): Record<string, unknown> {
  const variant = `${options.guarded ? 'guarded' : 'unguarded'}:${options.forceWardBroken ? 'wardBroken' : 'sealed'}`;
  const base = createFreshWorld(seed);
  const baseRuin = base.supernatural.ruins.find((ruin) => ruin.ruinId === ruinId);
  if (baseRuin === undefined) throw new Error(`seed ${seed} has no ruin ${ruinId}`);
  const actor = String(base.politics.controlledCharacterId ?? '');
  const setupNotes: string[] = [
    `controlled character staged at ruin province ${baseRuin.provinceId}`,
    options.forceWardBroken ? 'ruin staged open with wardBroken=true and its bound realm open' : 'ruin left sealed with wardBroken=false',
  ];
  const staged = stageState(base, `${seed}:${ruinId}:${variant}`, (draft) => {
    if (options.forceWardBroken) openRuinStage(draft, ruinId);
    const character = draft.characters.find((candidate) => String(candidate.characterId) === actor);
    if (character === undefined) throw new Error('missing controlled character');
    character.locationId = baseRuin.provinceId;
    if (options.guarded) {
      const target = draft.supernatural.ruins.find((ruin) => ruin.ruinId === ruinId)!;
      const species = PACK.creatureSpecies.find((candidate) => candidate.habitatProvinceIds.includes(target.provinceId as never));
      if (species === undefined) throw new Error(`no creature habitat covers ${target.provinceId}`);
      const creature = draft.supernatural.creatures.find((candidate) => candidate.speciesId === species.speciesId);
      if (creature === undefined) throw new Error(`missing creature for ${species.speciesId}`);
      creature.provinceId = target.provinceId;
      creature.cooldownUntilMonthIndex = null;
      creature.goals = [{
        goalId: m7GoalId(creature.creatureId, draft.clock.monthIndex, 'guard') as never,
        kind: 'guard',
        targetRef: { kind: 'ruin', id: ruinId } as never,
        startedMonthIndex: draft.clock.monthIndex,
        expiresMonthIndex: null,
      }];
    }
  });
  if (options.guarded) setupNotes.push('a guarding creature was staged in the same province with goal kind=guard targeting this ruin');
  let state = staged;
  const rows: Record<string, unknown>[] = [];
  const episodeProblems: string[] = [];
  const lootedBlueprints = new Set<string>();
  for (let index = 0; index < M7_RUIN_MAX_EXPLORATIONS; index += 1) {
    const approach = index % 2 === 0 ? 'cautious' as const : 'bold' as const;
    const beforeRuin = state.supernatural.ruins.find((ruin) => ruin.ruinId === ruinId)!;
    const beforeHealth = state.healthByCharacterId[actor];
    const beforeVitality = beforeHealth?.vitality ?? 0;
    const thresholds = ruinThresholds(state, ruinId, approach);
    const outcomeSide = applyScenarioCommand(state, seed, `ruin:${ruinId}:${variant}:${index}`, 'explore_ruin', {
      actingCharacterId: actor,
      ruinId,
      approach,
    }, actor);
    if (outcomeSide.observation.status !== 'applied') {
      episodeProblems.push(`exploration ${index} (${approach}) rejected: ${outcomeSide.observation.code ?? outcomeSide.observation.status}`);
      rows.push({ index, approach, status: outcomeSide.observation.status, code: outcomeSide.observation.code });
      state = outcomeSide.state;
      break;
    }
    const exploredEvent = outcomeSide.events.find((event) => eventType(event) === 'ruin_explored');
    const payload = exploredEvent === undefined ? {} : payloadOf(exploredEvent);
    const rollBP = numberOf(payload.rollBP);
    const outcome = stringOf(payload.outcome) as 'loot' | 'lore' | 'open' | 'ward_strike';
    const expected = expectedRuinOutcome(state, ruinId, rollBP, thresholds);
    const afterState = outcomeSide.state;
    const afterRuin = afterState.supernatural.ruins.find((ruin) => ruin.ruinId === ruinId)!;
    const afterHealth = afterState.healthByCharacterId[actor];
    const afterVitality = afterHealth?.vitality ?? 0;
    const expectedVitality = outcome === 'ward_strike' ? Math.max(1, beforeVitality - M7_RUIN_WOUND_VITALITY) : beforeVitality;
    const rowProblems: string[] = [];
    if (outcome !== expected) rowProblems.push(`outcome ${outcome} != expected ${expected} for roll ${rollBP}`);
    if (numberOf(payload.vitalityAfter) !== afterVitality) rowProblems.push(`event vitalityAfter ${numberOf(payload.vitalityAfter)} != state ${afterVitality}`);
    if (afterVitality !== expectedVitality) rowProblems.push(`vitality ${afterVitality} != expected ${expectedVitality}`);
    if (afterRuin.explorationCount !== beforeRuin.explorationCount + 1) rowProblems.push(`explorationCount ${afterRuin.explorationCount} != ${beforeRuin.explorationCount + 1}`);
    let artifactInstancesForBlueprint = 0;
    if (outcome === 'loot') {
      const recorded = outcomeSide.events.find((event) => eventType(event) === 'artifact_recorded');
      const recordedPayload = recorded === undefined ? {} : payloadOf(recorded);
      const blueprintId = stringOf(recordedPayload.blueprintId);
      artifactInstancesForBlueprint = afterState.supernatural.artifacts.filter((artifact) => artifact.blueprintId === blueprintId).length;
      if (recorded === undefined || stringOf(recordedPayload.origin) !== 'ruin_loot') rowProblems.push('loot did not emit artifact_recorded with origin ruin_loot');
      if (artifactInstancesForBlueprint !== 1) rowProblems.push(`artifact blueprint ${blueprintId} has ${artifactInstancesForBlueprint} instances (expected 1)`);
      if (lootedBlueprints.has(blueprintId)) rowProblems.push(`blueprint ${blueprintId} looted twice in one episode`);
      lootedBlueprints.add(blueprintId);
      if (afterRuin.remainingRelicBlueprintId !== null) rowProblems.push('remainingRelicBlueprintId not cleared after loot');
    }
    if (outcome === 'open') {
      if (!afterRuin.wardBroken) rowProblems.push('open outcome did not set wardBroken');
      if (!outcomeSide.events.some((event) => eventType(event) === 'ruin_opened')) rowProblems.push('open outcome missing ruin_opened event');
    }
    rows.push({
      index,
      approach,
      status: 'applied',
      rollBP,
      outcome,
      expectedOutcome: expected,
      wardBrokenAtStart: beforeRuin.wardBroken,
      guarded: thresholds.guarded,
      effectiveWardBP: thresholds.effectiveWardBP,
      lootThresholdBP: thresholds.lootThresholdBP,
      openThresholdBP: thresholds.openThresholdBP,
      vitalityBefore: beforeVitality,
      vitalityAfter: afterVitality,
      expectedVitality,
      explorationCountAfter: afterRuin.explorationCount,
      remainingRelicBlueprintIdAfter: afterRuin.remainingRelicBlueprintId,
      artifactInstancesForBlueprint,
      eventTypes: outcomeSide.events.map((event) => eventType(event)),
      ok: rowProblems.length === 0,
      problems: rowProblems,
    });
    if (rowProblems.length > 0) episodeProblems.push(...rowProblems.map((problem) => `exploration ${index}: ${problem}`));
    state = afterState;
  }
  const seventh = applyScenarioCommand(state, seed, `ruin:${ruinId}:${variant}:7`, 'explore_ruin', {
    actingCharacterId: actor,
    ruinId,
    approach: 'cautious',
  }, actor);
  const seventhAttempt = {
    status: seventh.observation.status,
    code: seventh.observation.code,
    explorationCountBefore: state.supernatural.ruins.find((ruin) => ruin.ruinId === ruinId)!.explorationCount,
  };
  state = seventh.state;
  if (seventh.observation.status !== 'rejected' || seventh.observation.code !== 'RUIN_EXPLORATION_LIMIT') {
    episodeProblems.push(`7th exploration was not rejected RUIN_EXPLORATION_LIMIT (got ${seventh.observation.status}/${String(seventh.observation.code)})`);
  }
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) episodeProblems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: `explore:${ruinId}:${variant}`,
    evidenceKind: 'staged',
    setupNotes,
    monthsCompleted: 0,
    explorations: rows,
    seventhAttempt,
    invariantProblems: finalInvariants,
    problems: episodeProblems,
    finalStateHash: hashM7WorldState(state),
    status: episodeProblems.length === 0 && finalInvariants.length === 0 ? 'completed' : 'failed',
  };
}

function runRuinCollapseEpisode(seed: string): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const ruin = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
  const heldArtifactId = ruin.heldArtifactId;
  const setupNotes = [
    `ruin ${ruin.ruinId} staged open/wardBroken with erosionMonths=${M7_RUIN_EROSION_MONTHS - 1} so one real advance month crosses the ${M7_RUIN_EROSION_MONTHS}-month erosion threshold`,
  ];
  const staged = stageState(base, `${seed}:collapse`, (draft) => {
    openRuinStage(draft, ruin.ruinId);
    draft.supernatural.ruins = draft.supernatural.ruins.map((candidate) =>
      candidate.ruinId === ruin.ruinId
        ? { ...candidate, erosionMonths: M7_RUIN_EROSION_MONTHS - 1 }
        : candidate);
  });
  const outcome = advanceM7Month({ state: staged, archive: nextArchive(staged), interruptionPolicy: 'none' });
  const problems: string[] = [];
  let report: Record<string, unknown>;
  if (outcome.result.status !== 'applied') {
    problems.push(`advance rejected: ${outcome.result.status}`);
    report = { seed, episode: 'collapse', evidenceKind: 'staged', setupNotes, status: 'failed', problems, monthsCompleted: 0 };
    return report;
  }
  const events = (outcome.result.events as M7ArchiveEvent[]).filter((event) =>
    ['ruin_collapsed', 'artifact_destroyed', 'artifact_moved'].includes(eventType(event)));
  const state = outcome.state;
  const afterRuin = state.supernatural.ruins.find((candidate) => candidate.ruinId === ruin.ruinId)!;
  const collapsed = events.find((event) => eventType(event) === 'ruin_collapsed');
  const destroyed = events.filter((event) => eventType(event) === 'artifact_destroyed');
  const destroyedPayload = destroyed[0] === undefined ? {} : payloadOf(destroyed[0]);
  if (collapsed === undefined) problems.push('missing ruin_collapsed event');
  if (afterRuin.status !== 'collapsed') problems.push(`ruin status ${afterRuin.status} != collapsed`);
  if (afterRuin.heldArtifactId !== null) problems.push('ruin heldArtifactId not cleared after collapse');
  if (afterRuin.remainingRelicBlueprintId !== null) problems.push('ruin remainingRelicBlueprintId not cleared after collapse');
  if (afterRuin.erosionMonths !== M7_RUIN_EROSION_MONTHS) problems.push(`erosionMonths ${afterRuin.erosionMonths} != ${M7_RUIN_EROSION_MONTHS}`);
  if (collapsed !== undefined && arrayOf(payloadOf(collapsed).destroyedArtifactIds).length !== 0) problems.push('ruin_collapsed destroyedArtifactIds must be empty');
  if (heldArtifactId !== null) {
    if (destroyed.length !== 1) problems.push(`expected 1 artifact_destroyed event, got ${destroyed.length}`);
    if (stringOf(destroyedPayload.artifactId) !== heldArtifactId) problems.push(`destroyed artifact ${stringOf(destroyedPayload.artifactId)} != held ${heldArtifactId}`);
    const artifact = state.supernatural.artifacts.find((candidate) => candidate.artifactId === heldArtifactId);
    if (artifact !== undefined) {
      if (artifact.status !== 'destroyed') problems.push(`artifact status ${artifact.status} != destroyed`);
      if (artifact.holder.kind !== 'none' || artifact.holder.id !== null) problems.push('destroyed artifact holder is not none');
      const lastProvenance = artifact.provenance[artifact.provenance.length - 1];
      if (lastProvenance === undefined || lastProvenance.kind !== 'destroyed') problems.push('last provenance entry is not destroyed');
    }
  }
  const inv = checkInvariantsSafe(state);
  problems.push(...inv.map((problem) => `invariant: ${problem}`));
  report = {
    seed,
    episode: 'collapse',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted: 1,
    ruinId: ruin.ruinId,
    heldArtifactId,
    collapseEvents: events.map((event) => ({ type: eventType(event), payload: payloadOf(event), eventId: (event as unknown as { id?: string }).id })),
    after: {
      ruinStatus: afterRuin.status,
      erosionMonths: afterRuin.erosionMonths,
      heldArtifactId: afterRuin.heldArtifactId,
      remainingRelicBlueprintId: afterRuin.remainingRelicBlueprintId,
      artifactHolder: heldArtifactId === null
        ? null
        : state.supernatural.artifacts.find((candidate) => candidate.artifactId === heldArtifactId)?.holder ?? null,
      artifactStatus: heldArtifactId === null
        ? null
        : state.supernatural.artifacts.find((candidate) => candidate.artifactId === heldArtifactId)?.status ?? null,
    },
    invariantProblems: inv,
    problems,
    finalStateHash: hashM7WorldState(state),
    tickLatencyMs: summarizeTickLatency([0]),
  };
  return report;
}

function runRuinsScenario(seeds: readonly string[], monthsBudget: number): {
  seedReports: Record<string, unknown>[];
  seedShapes: M7ScenarioSeedShape[];
  gate: M7GateResult;
  invariantProblems: string[];
  selectionLog: Record<string, unknown>;
} {
  const invariantProblems: string[] = [];
  const seedReports: Record<string, unknown>[] = [];
  const allEpisodes: Record<string, unknown>[] = [];
  for (const seed of seeds) {
    const base = createFreshWorld(seed);
    const ruins = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
    const episodes: Record<string, unknown>[] = [];
    for (const [index, ruin] of ruins.entries()) {
      const episode = runRuinExploreEpisode(seed, ruin.ruinId, {
        guarded: index === 0,
        forceWardBroken: index === 2,
      });
      episodes.push(episode);
    }
    if (seed === seeds[seeds.length - 1]) {
      episodes.push(runRuinCollapseEpisode(seed));
    }
    const seedProblems: string[] = [];
    for (const episode of episodes) {
      for (const problem of arrayOf(episode.problems).map((entry) => String(entry))) seedProblems.push(`${String(episode.episode)}: ${problem}`);
      for (const problem of arrayOf(episode.invariantProblems).map((entry) => String(entry))) seedProblems.push(`${String(episode.episode)}: ${problem}`);
    }
    const monthsUsed = episodes.reduce((sum, episode) => sum + numberOf(episode.monthsCompleted), 0);
    if (monthsUsed > monthsBudget) seedProblems.push(`monthsUsed ${monthsUsed} exceeds ${monthsBudget}`);
    invariantProblems.push(...seedProblems.map((problem) => `${seed}: ${problem}`));
    const seedReport: Record<string, unknown> = {
      seed,
      evidenceKind: 'staged',
      status: seedProblems.length === 0 ? 'completed' : 'failed',
      monthsUsed,
      episodes,
      invariantProblems: seedProblems,
      finalStateHash: stringOf(episodes[episodes.length - 1]?.finalStateHash),
      episodeFinalStateHashes: episodes.map((episode) => stringOf(episode.finalStateHash)),
    };
    seedReports.push(seedReport);
    allEpisodes.push(...episodes);
  }
  const explorerRows = allEpisodes
    .filter((episode) => stringOf(episode.episode).startsWith('explore:'))
    .flatMap((episode) => arrayOf(episode.explorations).map((row) => {
      const merged: Record<string, unknown> = { episode: stringOf(episode.episode), ...recordOf(row) };
      return merged;
    }));
  const appliedRows = explorerRows.filter((row) => row.status === 'applied');
  const outcomesSeen = [...new Set(appliedRows.map((row) => stringOf(row.outcome)))].sort();
  const allRowsMatch = appliedRows.length > 0 && appliedRows.every((row) => row.ok === true && row.outcome === row.expectedOutcome);
  const cautious = appliedRows.filter((row) => row.approach === 'cautious').length;
  const bold = appliedRows.filter((row) => row.approach === 'bold').length;
  const guardedRows = appliedRows.filter((row) => row.guarded === true).length;
  const unguardedRows = appliedRows.filter((row) => row.guarded === false).length;
  const wardBrokenRows = appliedRows.filter((row) => row.wardBrokenAtStart === true).length;
  const sealedRows = appliedRows.filter((row) => row.wardBrokenAtStart === false).length;
  const wardStrikes = appliedRows.filter((row) => row.outcome === 'ward_strike');
  const wardStrikeVitalityOk = wardStrikes.length > 0 && wardStrikes.every((row) =>
    row.vitalityAfter === Math.max(1, numberOf(row.vitalityBefore) - M7_RUIN_WOUND_VITALITY) && row.ok === true);
  const lootRows = appliedRows.filter((row) => row.outcome === 'loot');
  const lootBlueprintOk = lootRows.length > 0 && lootRows.every((row) => numberOf(row.artifactInstancesForBlueprint) === 1 && row.ok === true);
  const seventhRejections = allEpisodes
    .filter((episode) => stringOf(episode.episode).startsWith('explore:'))
    .map((episode) => recordOf(episode.seventhAttempt))
    .filter((attempt) => attempt.status === 'rejected' && attempt.code === 'RUIN_EXPLORATION_LIMIT').length;
  const expectedSeventh = allEpisodes.filter((episode) => stringOf(episode.episode).startsWith('explore:')).length;
  const collapseEpisode = allEpisodes.find((episode) => episode.episode === 'collapse');
  const collapseReport = collapseEpisode === undefined ? null : recordOf(collapseEpisode);
  const collapseEvents = collapseReport === null ? [] : arrayOf(collapseReport.collapseEvents).map(recordOf);
  const collapseOk = collapseEpisode !== undefined
    && collapseEpisode.status === 'completed'
    && collapseEvents.some((event) => event.type === 'ruin_collapsed')
    && collapseEvents.some((event) => event.type === 'artifact_destroyed')
    && arrayOf(collapseReport?.problems).length === 0;
  const checks: M7GateCheck[] = [
    {
      id: 'seeds-completed-without-invariant-violations',
      ok: seedReports.every((seed) => seed.status === 'completed') && invariantProblems.length === 0,
      detail: `${seedReports.filter((seed) => seed.status === 'completed').length}/${seedReports.length} seeds clean`,
    },
    {
      id: 'all-four-outcomes-observed',
      ok: ['loot', 'lore', 'open', 'ward_strike'].every((outcome) => outcomesSeen.includes(outcome)),
      detail: `outcomes observed: ${outcomesSeen.join(', ') || 'none'} across ${appliedRows.length} applied explorations`,
    },
    {
      id: 'threshold-outcome-matches',
      ok: allRowsMatch,
      detail: allRowsMatch
        ? `all ${appliedRows.length} applied explorations match cautious/bold + guard-aware thresholds`
        : `${appliedRows.filter((row) => row.ok !== true || row.outcome !== row.expectedOutcome).length} exploration mismatches`,
    },
    {
      id: 'cautious-and-bold-covered',
      ok: cautious > 0 && bold > 0,
      detail: `cautious=${cautious}, bold=${bold}`,
    },
    {
      id: 'guarded-and-unguarded-covered',
      ok: guardedRows > 0 && unguardedRows > 0 && wardBrokenRows > 0 && sealedRows > 0,
      detail: `guarded=${guardedRows}, unguarded=${unguardedRows}, wardBrokenRows=${wardBrokenRows}, sealedRows=${sealedRows}`,
    },
    {
      id: 'ward-strike-vitality-250',
      ok: wardStrikeVitalityOk,
      detail: `${wardStrikes.length} ward_strike rows, all vitality -${M7_RUIN_WOUND_VITALITY} floored at 1: ${wardStrikeVitalityOk}`,
    },
    {
      id: 'loot-blueprint-at-most-one-instance',
      ok: lootBlueprintOk,
      detail: `${lootRows.length} loot rows, artifactInstancesForBlueprint==1 and relic cleared: ${lootBlueprintOk}`,
    },
    {
      id: 'seventh-exploration-rejected',
      ok: seventhRejections === expectedSeventh && expectedSeventh > 0,
      detail: `${seventhRejections}/${expectedSeventh} seventh explorations rejected RUIN_EXPLORATION_LIMIT`,
    },
    {
      id: 'collapse-120-cleans-holding-ruin-and-artifact',
      ok: collapseOk,
      detail: collapseOk
        ? `ruin_collapsed + artifact_destroyed observed; held artifact null, remaining relic null, provenance last destroyed`
        : `collapse episode failed (${collapseReport === null ? 'missing' : arrayOf(collapseReport.problems).join('; ')})`,
    },
  ];
  const gate: M7GateResult = {
    gate: SCENARIO_GATE.ruins,
    status: checks.every((check) => check.ok) ? 'passed' : 'failed',
    checks,
  };
  return {
    seedReports,
    seedShapes: seedReports as unknown as M7ScenarioSeedShape[],
    gate,
    invariantProblems,
    selectionLog: {
      explorationEpisodesPerSeed: 4,
      guardedRuinIndex: 0,
      wardBrokenRuinIndex: 2,
      collapseEpisodeSeed: seeds[seeds.length - 1] ?? null,
      collapseErosionStaging: `erosionMonths=${M7_RUIN_EROSION_MONTHS - 1} then one real advance month`,
      seedRoles: seedReports.map((seed) => ({ seed: seed.seed, role: 'four-outcome-explore-episodes' })),
    },
  };
}

// ---------------------------------------------------------------------------
// S-C pact (staged)
// ---------------------------------------------------------------------------

function stagePactCreatureFixture(base: M7WorldState, seed: string, label: string): M7WorldState {
  const actor = String(base.politics.controlledCharacterId ?? '');
  return stageState(base, `${seed}:${label}`, (draft) => {
    const creature = draft.supernatural.creatures.find((candidate) =>
      candidate.speciesId === 'shinobi-m7:creature-storm-raven');
    if (creature === undefined) throw new Error('missing storm-raven creature');
    creature.provinceId = P8_PROVINCE_ID;
    creature.cooldownUntilMonthIndex = null;
    creature.goals = [{
      goalId: m7GoalId(creature.creatureId, draft.clock.monthIndex, 'seek_pact') as never,
      kind: 'seek_pact',
      targetRef: null,
      startedMonthIndex: draft.clock.monthIndex,
      expiresMonthIndex: draft.clock.monthIndex + M7_CREATURE_GOAL_MONTHS - 1,
    }];
    const character = draft.characters.find((candidate) => String(candidate.characterId) === actor);
    if (character === undefined) throw new Error('missing controlled character');
    character.locationId = P8_PROVINCE_ID;
    moveOtherSpendersOutOfProvince(draft, P8_PROVINCE_ID, [actor]);
  });
}

function reconcileSettlementConsumption(
  state: M7WorldState,
  monthIndex: number,
  settlementId: string,
  resourceId: string,
): {
  readonly accountId: string;
  readonly baselineEntries: number;
  readonly titheEntries: { readonly delta: number; readonly reason: string }[];
  readonly totalCount: number;
  readonly titheDeltaSum: number;
} {
  const accountId = settlementAccountId(state, settlementId, resourceId);
  const entries = state.economy.ledger
    .filter((entry) => entry.monthIndex === monthIndex && entry.accountId === accountId && entry.reason === 'consumption')
    .map((entry) => ({ delta: entry.delta, reason: entry.reason }));
  const baselineEntries = entries.length > 0 ? 1 : 0;
  const titheEntries = entries.slice(1);
  return {
    accountId,
    baselineEntries,
    titheEntries,
    totalCount: entries.length,
    titheDeltaSum: titheEntries.reduce((sum, entry) => sum + entry.delta, 0),
  };
}

function runPactFulfilledEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const actor = String(base.politics.controlledCharacterId ?? '');
  const foodAccountId = settlementAccountId(base, S1_SETTLEMENT_ID, FOOD_RESOURCE_ID);
  const setupNotes = [
    'controlled actor (s1 account.spend holder) staged in province p8 with a storm-raven creature carrying a seek_pact goal (expires month 3)',
    'other settlement spend-authority holders moved out of p8 so only the pact partner is a candidate there',
    `s1 food account balance raised by +200 (checkpoint mirrored) so tithe food 2 is always affordable`,
  ];
  const staged = stageState(stagePactCreatureFixture(base, seed, 'fulfilled'), `${seed}:fulfilled`, (draft) => {
    adjustAccountBalance(draft, foodAccountId, 200);
  });
  let state = staged;
  const problems: string[] = [];
  const commands: Record<string, unknown>[] = [];
  const offer = applyScenarioCommand(state, seed, 'offer-pact-fulfilled', 'offer_pact', {
    actingCharacterId: actor,
    kind: 'beast_bond',
    patronRef: { kind: 'creature', id: staged.supernatural.creatures.find((candidate) => candidate.speciesId === 'shinobi-m7:creature-storm-raven')!.creatureId },
    settlementId: S1_SETTLEMENT_ID,
  }, actor);
  commands.push(offer.observation as unknown as Record<string, unknown>);
  if (offer.observation.status !== 'applied') {
    problems.push(`offer_pact rejected: ${offer.observation.code ?? offer.observation.status}`);
    return { seed, episode: 'fulfilled', evidenceKind: 'staged', setupNotes, status: 'failed', problems, monthsCompleted: 0, commands };
  }
  state = offer.state;
  const formedEvent = offer.events.find((event) => eventType(event) === 'pact_formed');
  const formedPayload = formedEvent === undefined ? {} : payloadOf(formedEvent);
  const pactId = stringOf(formedPayload.pactId);
  if (pactId.length === 0) problems.push('offer_pact did not emit pact_formed');
  if (stringOf(formedPayload.kind) !== 'beast_bond') problems.push(`pact kind ${stringOf(formedPayload.kind)} != beast_bond`);
  if (stringOf(formedPayload.trigger) !== 'player') problems.push(`pact trigger ${stringOf(formedPayload.trigger)} != player`);
  if (numberOf(formedPayload.titheAmount) !== 2 || stringOf(formedPayload.titheResourceId) !== 'food') problems.push('beast_bond tithe is not food 2');
  if (numberOf(formedPayload.termMonths) !== 24) problems.push(`termMonths ${numberOf(formedPayload.termMonths)} != 24`);
  const month0Escalation = listBreakthroughs(state).escalations.find((row) => row.characterId === actor);
  if (month0Escalation === undefined || month0Escalation.pactGrantBP !== 400 || month0Escalation.pactCount !== 1) {
    problems.push(`month 0 pact grant ${month0Escalation?.pactGrantBP} count ${month0Escalation?.pactCount} != 400/1`);
  }
  const monthlyRows: Record<string, unknown>[] = [];
  let monthsCompleted = 0;
  let fulfilledMonth: number | null = null;
  let titheMonthsOk = 0;
  let maxEscalationBP = 0;
  let maxNonAwakenedEscalationBP = 0;
  for (let step = 0; step < monthsBudget; step += 1) {
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    const inv = checkInvariantsSafe(state);
    const ledgerCount = ledgerCountForMonth(state, monthIndex);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCount });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const reconcile = reconcileSettlementConsumption(state, monthIndex, S1_SETTLEMENT_ID, FOOD_RESOURCE_ID);
    const breakdown = listBreakthroughs(state);
    const actorRow = breakdown.escalations.find((row) => row.characterId === actor);
    const ended = monthEvents.find((event) => eventType(event) === 'pact_ended' && stringOf(payloadOf(event).pactId) === pactId);
    const endedReason = ended === undefined ? null : stringOf(payloadOf(ended).reason);
    const pactActiveAfter = state.supernatural.pacts.some((pact) => pact.pactId === pactId);
    const expectTithe = monthIndex <= 24;
    const titheOk = reconcile.baselineEntries === 1
      && reconcile.titheEntries.length === (expectTithe ? 1 : 0)
      && reconcile.titheDeltaSum === (expectTithe ? -2 : 0)
      && reconcile.titheEntries.every((entry) => entry.delta === -2);
    if (titheOk) titheMonthsOk += 1;
    else problems.push(`month ${monthIndex}: tithe ledger reconciliation failed (${JSON.stringify(reconcile)})`);
    if (actorRow === undefined) problems.push(`month ${monthIndex}: no escalation row for actor`);
    maxEscalationBP = Math.max(maxEscalationBP, ...breakdown.escalations.map((row) => row.totalBP));
    maxNonAwakenedEscalationBP = Math.max(maxNonAwakenedEscalationBP, 0);
    if (actorRow !== undefined) {
      if (monthIndex <= 23 && (actorRow.pactGrantBP !== 400 || actorRow.pactCount !== 1)) {
        problems.push(`month ${monthIndex}: actor pactGrantBP ${actorRow.pactGrantBP} pactCount ${actorRow.pactCount} != 400/1`);
      }
      if (monthIndex === 24 && (actorRow.pactGrantBP !== 0 || actorRow.pactCount !== 0)) {
        problems.push(`month 24: actor pactGrantBP ${actorRow.pactGrantBP} pactCount ${actorRow.pactCount} != 0/0`);
      }
    }
    if (monthIndex < 24 && !pactActiveAfter) problems.push(`month ${monthIndex}: fulfilled pact ${pactId} left active list early`);
    monthlyRows.push({
      monthIndex,
      events: monthEvents
        .filter((event) => eventType(event).startsWith('pact_'))
        .map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      ledger: reconcile,
      titheOk,
      actorEscalation: actorRow === undefined ? null : {
        pactGrantBP: actorRow.pactGrantBP,
        pactCount: actorRow.pactCount,
        totalBP: actorRow.totalBP,
        withinEscalationCap: actorRow.withinEscalationCap,
      },
      pactActiveAfter,
      endedReason,
      pactBreachCountAfter: state.supernatural.pacts.find((pact) => pact.pactId === pactId)?.breachCount ?? null,
    });
    if (monthIndex === 24) {
      if (endedReason !== 'fulfilled') problems.push(`month 24: pact_ended reason ${String(endedReason)} != fulfilled`);
      if (pactActiveAfter) problems.push('month 24: fulfilled pact still present');
      if (state.supernatural.pacts.some((pact) => pact.partnerCharacterId === actor)) problems.push('month 24: actor still holds a pact');
      fulfilledMonth = monthIndex;
      break;
    }
  }
  if (fulfilledMonth === null) problems.push('fulfilled ending not reached within month budget');
  const obligationsCleaned = state.supernatural.creatures.every((creature) => creature.obligations.every((obligation) => obligation.pactId !== pactId));
  if (!obligationsCleaned) problems.push('creature obligations still reference the fulfilled pact');
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'fulfilled',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    commands,
    pactId,
    tierObservations: { month0Escalation },
    monthly: monthlyRows,
    fulfilledMonth,
    titheMonthsOk,
    obligationsCleaned,
    maxEscalationBP,
    maxNonAwakenedEscalationBP,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runPactShortfallEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const actor = String(base.politics.controlledCharacterId ?? '');
  const materialsAccountId = settlementAccountId(base, S1_SETTLEMENT_ID, MATERIALS_RESOURCE_ID);
  const picked = pickRuinWithSettlement(base);
  const ruin = base.supernatural.ruins.find((candidate) => candidate.ruinId === picked.ruinId)!;
  const setupNotes = [
    `ruin ${picked.ruinId} staged open/wardBroken so spirit_covenant can take a ruin patron`,
    'controlled actor (s1 account.spend) staged at that ruin province; other spend-authority holders in the province moved out',
    `s1 materials account drained to balance 0 (checkpoint mirrored); monthly economy settles s1 materials to 0 (production 1, consumption 1), so every tithe of materials 2 is a shortfall with no partial debit`,
  ];
  const staged = stageState(base, `${seed}:shortfall`, (draft) => {
    openRuinStage(draft, ruin.ruinId);
    const character = draft.characters.find((candidate) => String(candidate.characterId) === actor);
    if (character === undefined) throw new Error('missing controlled character');
    character.locationId = ruin.provinceId;
    moveOtherSpendersOutOfProvince(draft, ruin.provinceId, [actor]);
    setAccountBalance(draft, materialsAccountId, 0);
  });
  let state = staged;
  const problems: string[] = [];
  const commands: Record<string, unknown>[] = [];
  const offer = applyScenarioCommand(state, seed, 'offer-pact-shortfall', 'offer_pact', {
    actingCharacterId: actor,
    kind: 'spirit_covenant',
    patronRef: { kind: 'ruin', id: ruin.ruinId },
    settlementId: S1_SETTLEMENT_ID,
  }, actor);
  commands.push(offer.observation as unknown as Record<string, unknown>);
  if (offer.observation.status !== 'applied') {
    problems.push(`offer_pact rejected: ${offer.observation.code ?? offer.observation.status}`);
    return { seed, episode: 'shortfall-broken', evidenceKind: 'staged', setupNotes, status: 'failed', problems, monthsCompleted: 0, commands };
  }
  state = offer.state;
  const formedEvent = offer.events.find((event) => eventType(event) === 'pact_formed');
  const formedPayload = formedEvent === undefined ? {} : payloadOf(formedEvent);
  const pactId = stringOf(formedPayload.pactId);
  if (stringOf(formedPayload.kind) !== 'spirit_covenant') problems.push(`pact kind ${stringOf(formedPayload.kind)} != spirit_covenant`);
  if (stringOf(formedPayload.titheResourceId) !== 'materials' || numberOf(formedPayload.titheAmount) !== 2) problems.push('spirit_covenant tithe is not materials 2');
  if (numberOf(formedPayload.termMonths) !== 12) problems.push(`termMonths ${numberOf(formedPayload.termMonths)} != 12`);
  const month0Escalation = listBreakthroughs(state).escalations.find((row) => row.characterId === actor);
  if (month0Escalation === undefined || month0Escalation.pactGrantBP !== 400) problems.push('month 0 actor pact grant != 400');
  const monthlyRows: Record<string, unknown>[] = [];
  let monthsCompleted = 0;
  let brokenMonth: number | null = null;
  for (let step = 0; step < Math.min(monthsBudget, 6); step += 1) {
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    const inv = checkInvariantsSafe(state);
    const ledgerCount = ledgerCountForMonth(state, monthIndex);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCount });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const reconcile = reconcileSettlementConsumption(state, monthIndex, S1_SETTLEMENT_ID, MATERIALS_RESOURCE_ID);
    const shortfall = monthEvents.find((event) => eventType(event) === 'pact_tithe_shortfall' && stringOf(payloadOf(event).pactId) === pactId);
    const breached = monthEvents.find((event) => eventType(event) === 'pact_breached' && stringOf(payloadOf(event).pactId) === pactId);
    const ended = monthEvents.find((event) => eventType(event) === 'pact_ended' && stringOf(payloadOf(event).pactId) === pactId);
    const endedPayload = ended === undefined ? {} : payloadOf(ended);
    const breachPayload = breached === undefined ? {} : payloadOf(breached);
    const actorRow = listBreakthroughs(state).escalations.find((row) => row.characterId === actor);
    const expectedBreach = monthIndex;
    if (reconcile.baselineEntries === 1 && reconcile.titheEntries.length === 0 && reconcile.titheDeltaSum === 0) {
      // expected: atomic shortfall, zero tithe debit
    } else {
      problems.push(`month ${monthIndex}: shortfall month still debited tithe ledger (${JSON.stringify(reconcile)})`);
    }
    if (shortfall === undefined) problems.push(`month ${monthIndex}: missing pact_tithe_shortfall`);
    if (breachPayload.reason !== 'tithe_shortfall') problems.push(`month ${monthIndex}: pact_breached reason ${String(breachPayload.reason)} != tithe_shortfall`);
    if (numberOf(breachPayload.breachCount) !== expectedBreach) problems.push(`month ${monthIndex}: breachCount ${numberOf(breachPayload.breachCount)} != ${expectedBreach}`);
    if (actorRow === undefined || actorRow.pactGrantBP !== 0 || actorRow.pactCount !== (monthIndex < 3 ? 1 : 0)) {
      problems.push(`month ${monthIndex}: actor pact grant ${actorRow?.pactGrantBP} count ${actorRow?.pactCount} != 0/${monthIndex < 3 ? 1 : 0} after breach`);
    }
    const pactActiveAfter = state.supernatural.pacts.some((pact) => pact.pactId === pactId);
    if (monthIndex < 3 && !pactActiveAfter) problems.push(`month ${monthIndex}: broken pact ended before third breach`);
    if (monthIndex === 3) {
      if (endedPayload.reason !== 'broken') problems.push(`month 3: pact_ended reason ${String(endedPayload.reason)} != broken`);
      if (pactActiveAfter) problems.push('month 3: broken pact still active');
      if (actorRow?.pactCount !== 0) problems.push(`month 3: actor pact count ${actorRow?.pactCount} != 0`);
      brokenMonth = monthIndex;
    }
    monthlyRows.push({
      monthIndex,
      events: monthEvents
        .filter((event) => eventType(event).startsWith('pact_'))
        .map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      ledger: reconcile,
      materialBalanceAfter: state.economy.accounts.find((account) => account.accountId === materialsAccountId)?.balance ?? null,
      actorEscalation: actorRow === undefined ? null : {
        pactGrantBP: actorRow.pactGrantBP,
        pactCount: actorRow.pactCount,
        totalBP: actorRow.totalBP,
      },
      pactActiveAfter,
    });
    if (brokenMonth !== null) break;
  }
  if (brokenMonth === null) problems.push('three-breach broken ending not reached within budget');
  const obligationsCleaned = state.supernatural.creatures.every((creature) => creature.obligations.every((obligation) => obligation.pactId !== pactId));
  if (!obligationsCleaned) problems.push('creature obligations still reference the broken pact');
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'shortfall-broken',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    commands,
    pactId,
    tierObservations: { month0Escalation },
    monthly: monthlyRows,
    brokenMonth,
    obligationsCleaned,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runPactBreakEpisode(seed: string): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const actor = String(base.politics.controlledCharacterId ?? '');
  const foodAccountId = settlementAccountId(base, S1_SETTLEMENT_ID, FOOD_RESOURCE_ID);
  const setupNotes = [
    'controlled actor (s1 account.spend) staged in province p8 with a storm-raven creature carrying seek_pact',
    's1 food account raised +100 (checkpoint mirrored) for tithe affordability; episode issues offer_pact then break_pact in month 0',
  ];
  const staged = stageState(stagePactCreatureFixture(base, seed, 'break'), `${seed}:break`, (draft) => {
    adjustAccountBalance(draft, foodAccountId, 100);
  });
  let state = staged;
  const problems: string[] = [];
  const commands: Record<string, unknown>[] = [];
  const creature = staged.supernatural.creatures.find((candidate) => candidate.speciesId === 'shinobi-m7:creature-storm-raven')!;
  const offer = applyScenarioCommand(state, seed, 'offer-pact-break', 'offer_pact', {
    actingCharacterId: actor,
    kind: 'beast_bond',
    patronRef: { kind: 'creature', id: creature.creatureId },
    settlementId: S1_SETTLEMENT_ID,
  }, actor);
  commands.push(offer.observation as unknown as Record<string, unknown>);
  if (offer.observation.status !== 'applied') {
    problems.push(`offer_pact rejected: ${offer.observation.code ?? offer.observation.status}`);
    return { seed, episode: 'break-pact', evidenceKind: 'staged', setupNotes, status: 'failed', problems, monthsCompleted: 0, commands };
  }
  const pactId = stringOf(payloadOf(offer.events.find((event) => eventType(event) === 'pact_formed') ?? ({} as M7ArchiveEvent)).pactId);
  state = offer.state;
  const beforeBreak = listBreakthroughs(state).escalations.find((row) => row.characterId === actor);
  if (beforeBreak === undefined || beforeBreak.pactGrantBP !== 400) problems.push('pre-break actor pact grant != 400');
  const breakCommand = applyScenarioCommand(state, seed, 'break-pact', 'break_pact', {
    actingCharacterId: actor,
    pactId,
  }, actor);
  commands.push(breakCommand.observation as unknown as Record<string, unknown>);
  if (breakCommand.observation.status !== 'applied') {
    problems.push(`break_pact rejected: ${breakCommand.observation.code ?? breakCommand.observation.status}`);
    state = breakCommand.state;
  } else {
    state = breakCommand.state;
    const breached = breakCommand.events.find((event) => eventType(event) === 'pact_breached');
    const ended = breakCommand.events.find((event) => eventType(event) === 'pact_ended');
    const breachedPayload = breached === undefined ? {} : payloadOf(breached);
    const endedPayload = ended === undefined ? {} : payloadOf(ended);
    if (stringOf(breachedPayload.reason) !== 'partner_break' || numberOf(breachedPayload.breachCount) !== 1) {
      problems.push(`break_pact emitted pact_breached ${JSON.stringify(breachedPayload)} (expected partner_break/1)`);
    }
    if (stringOf(endedPayload.reason) !== 'broken') problems.push(`break_pact pact_ended reason ${String(endedPayload.reason)} != broken`);
    if (state.supernatural.pacts.some((pact) => pact.pactId === pactId)) problems.push('broken pact remains in active pacts');
    const afterBreak = listBreakthroughs(state).escalations.find((row) => row.characterId === actor);
    if (afterBreak === undefined || afterBreak.pactGrantBP !== 0 || afterBreak.pactCount !== 0) {
      problems.push(`post-break actor escalation ${afterBreak?.pactGrantBP}/${afterBreak?.pactCount} != 0/0`);
    }
  }
  const inv = checkInvariantsSafe(state);
  for (const problem of inv) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'break-pact',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted: 0,
    commands,
    pactId,
    breakObservations: {
      rejectedCode: breakCommand.observation.code,
      events: breakCommand.events.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      pactActiveAfter: state.supernatural.pacts.some((pact) => pact.pactId === pactId),
      actorEscalationAfter: listBreakthroughs(state).escalations.find((row) => row.characterId === actor) ?? null,
    },
    invariantProblems: inv,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runPactPartnerDiedEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const partner = spenderForSettlement(base, 'shinobi-m3:settlement-s4');
  const creature = [...base.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId))[0]!;
  const pactId = formatSequenceId('pact', base.supernatural.nextPactSerial);
  const setupNotes = [
    `active beast_bond pact ${pactId} staged directly with partner ${partner} (the s4 account.spend holder) and active creature patron ${creature.creatureId}, settlement s4, tithe food 2, term 24`,
    `sandbox lifespanScaleBp=${M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP} staged; the partner life stream is pinned to a first roll < 50 while all other living streams are pinned >= 9000, so only the partner dies in the next advance month`,
  ];
  const staged = stageState(base, `${seed}:partner-died`, (draft) => {
    draft.supernatural.pacts = [{
      pactId: pactId as never,
      kind: 'beast_bond',
      patronRef: { kind: 'creature', id: creature.creatureId } as never,
      partnerCharacterId: partner as never,
      settlementId: 'shinobi-m3:settlement-s4' as never,
      titheResourceId: 'food' as never,
      titheAmount: 2,
      startedMonthIndex: draft.clock.monthIndex,
      termMonths: 24,
      breachCount: 0,
      trigger: 'player',
    }];
    draft.supernatural.nextPactSerial += 1;
    draft.sandbox = { settingsVersion: 1, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP };
    setLifeStreams(draft, { mortalCharacterIds: [partner] });
  });
  const outcome = advanceM7Month({ state: staged, archive: nextArchive(staged), interruptionPolicy: 'none' });
  const problems: string[] = [];
  if (outcome.result.status !== 'applied') {
    return {
      seed, episode: 'partner-died', evidenceKind: 'staged', setupNotes, status: 'failed',
      monthsCompleted: 0, problems: [`advance rejected: ${outcome.result.status}`],
    };
  }
  const state = outcome.state;
  const monthIndex = state.clock.monthIndex;
  const monthEvents = outcome.result.events as M7ArchiveEvent[];
  const dead = state.characters.find((character) => String(character.characterId) === partner);
  if (dead === undefined || dead.status !== 'deceased') problems.push(`partner ${partner} did not die (status ${String(dead?.status)})`);
  const diedIndex = monthEvents.findIndex((event) => eventType(event) === 'character_died');
  const endedPactIndex = monthEvents.findIndex((event) => eventType(event) === 'pact_ended' && stringOf(payloadOf(event).pactId) === pactId);
  const endedPact = endedPactIndex >= 0 ? monthEvents[endedPactIndex] : undefined;
  if (endedPact === undefined) problems.push('missing pact_ended for partner death');
  else if (stringOf(payloadOf(endedPact).reason) !== 'partner_died') problems.push(`pact_ended reason ${stringOf(payloadOf(endedPact).reason)} != partner_died`);
  const breachedPact = monthEvents.some((event) => eventType(event) === 'pact_breached' && stringOf(payloadOf(event).pactId) === pactId);
  if (breachedPact) problems.push('partner death emitted pact_breached (cleanup must not breach)');
  if (state.supernatural.pacts.some((pact) => pact.pactId === pactId)) problems.push('partner-death pact remains active');
  if (diedIndex < 0 || endedPactIndex < 0 || diedIndex >= endedPactIndex) problems.push('character_died must precede pact_ended in the death month');
  const inv = checkInvariantsSafe(state);
  for (const problem of inv) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'partner-died',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted: Math.min(1, monthsBudget),
    pactId,
    partnerCharacterId: partner,
    observation: {
      monthIndex,
      deathEvents: monthEvents.filter((event) => ['character_died', 'pact_ended', 'pact_breached'].includes(eventType(event)))
        .map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      pactActiveAfter: state.supernatural.pacts.some((pact) => pact.pactId === pactId),
      partnerStatus: dead?.status ?? null,
      order: { diedIndex, endedPactIndex },
    },
    invariantProblems: inv,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runPactNpcFormationEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const actor = String(base.politics.controlledCharacterId ?? '');
  const foodAccountId = settlementAccountId(base, S1_SETTLEMENT_ID, FOOD_RESOURCE_ID);
  const setupNotes = [
    'fresh world with the controlled actor (s1 account.spend holder, no pact) staged in province p8 beside a storm-raven creature carrying seek_pact; other spend-authority holders moved out of p8 and every other creature staged into a standing-ruin habitat province so guard priority (D39) keeps them out of seek_pact, leaving the staged pair as the sole eligible NPC pact candidate',
    `s1 food account raised +100 (checkpoint mirrored); no player command is issued, only one advance month so the pact_monthly stage must form the agreement autonomously (trigger npc)`,
  ];
  const staged = stageState(stagePactCreatureFixture(base, seed, 'npc-formation'), `${seed}:npc-formation`, (draft) => {
    adjustAccountBalance(draft, foodAccountId, 100);
    const stagedCreature = draft.supernatural.creatures.find((candidate) => candidate.speciesId === 'shinobi-m7:creature-storm-raven');
    if (stagedCreature === undefined) throw new Error('missing staged storm-raven creature');
    setupNotes.push(...stageCreaturesIntoRuinGuardHabitats(draft, [stagedCreature.creatureId]));
  });
  const outcome = advanceM7Month({ state: staged, archive: nextArchive(staged), interruptionPolicy: 'none' });
  const problems: string[] = [];
  let monthsCompleted = 0;
  let state = staged;
  let formation: Record<string, unknown> | null = null;
  const monthEvents: M7ArchiveEvent[] = [];
  if (outcome.result.status !== 'applied') {
    problems.push(`advance rejected: ${outcome.result.status}`);
  } else {
    state = outcome.state;
    monthsCompleted = 1;
    monthEvents.push(...(outcome.result.events as M7ArchiveEvent[]));
    const monthIndex = state.clock.monthIndex;
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const formedEvent = monthEvents.find((event) => eventType(event) === 'pact_formed');
    const formedPayload = formedEvent === undefined ? {} : payloadOf(formedEvent);
    if (formedEvent === undefined) {
      problems.push('month 1 did not emit an autonomous pact_formed event');
    } else {
      formation = {
        monthIndex,
        eventId: (formedEvent as unknown as { id?: string }).id ?? null,
        pactId: stringOf(formedPayload.pactId),
        kind: stringOf(formedPayload.kind),
        trigger: stringOf(formedPayload.trigger),
        partnerCharacterId: stringOf(formedPayload.partnerCharacterId),
        settlementId: stringOf(formedPayload.settlementId),
        titheResourceId: stringOf(formedPayload.titheResourceId),
        titheAmount: numberOf(formedPayload.titheAmount),
        termMonths: numberOf(formedPayload.termMonths),
        activeAfterMonth: state.supernatural.pacts.some((pact) => pact.pactId === stringOf(formedPayload.pactId)),
      };
      if (formation.trigger !== 'npc') problems.push(`pact trigger ${formation.trigger} != npc`);
      if (formation.partnerCharacterId !== actor) problems.push(`pact partner ${formation.partnerCharacterId} != ${actor}`);
      if (formation.settlementId !== S1_SETTLEMENT_ID) problems.push(`pact settlement ${formation.settlementId} != ${S1_SETTLEMENT_ID}`);
      if (formation.kind !== 'beast_bond') problems.push(`pact kind ${formation.kind} != beast_bond`);
    }
  }
  if (monthsCompleted > monthsBudget) problems.push('monthsCompleted exceeds budget');
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'npc-autonomous-formation',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    formation,
    monthEvents: monthEvents
      .filter((event) => eventType(event).startsWith('pact_'))
      .map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runPactScenario(seeds: readonly string[], monthsBudget: number): {
  seedReports: Record<string, unknown>[];
  seedShapes: M7ScenarioSeedShape[];
  gate: M7GateResult;
  invariantProblems: string[];
  selectionLog: Record<string, unknown>;
} {
  const invariantProblems: string[] = [];
  const seedReports: Record<string, unknown>[] = [];
  const allEpisodes: Record<string, unknown>[] = [];
  const roles = ['fulfilled', 'shortfall-broken', 'break+partner-died'] as const;
  for (const [index, seed] of seeds.entries()) {
    const role = roles[index % roles.length]!;
    const episodes: Record<string, unknown>[] = [];
    if (role === 'fulfilled') {
      episodes.push(runPactFulfilledEpisode(seed, monthsBudget));
    } else if (role === 'shortfall-broken') {
      episodes.push(runPactShortfallEpisode(seed, monthsBudget));
    } else {
      episodes.push(runPactBreakEpisode(seed));
      episodes.push(runPactPartnerDiedEpisode(seed, monthsBudget));
      episodes.push(runPactNpcFormationEpisode(seed, monthsBudget));
    }
    const seedProblems: string[] = [];
    for (const episode of episodes) {
      for (const problem of arrayOf(episode.problems).map((entry) => String(entry))) seedProblems.push(`${stringOf(episode.episode)}: ${problem}`);
      for (const problem of arrayOf(episode.invariantProblems).map((entry) => String(entry))) seedProblems.push(`${stringOf(episode.episode)}: ${problem}`);
    }
    const monthsUsed = episodes.reduce((sum, episode) => sum + numberOf(episode.monthsCompleted), 0);
    if (monthsUsed > monthsBudget) seedProblems.push(`monthsUsed ${monthsUsed} exceeds ${monthsBudget}`);
    invariantProblems.push(...seedProblems.map((problem) => `${seed}: ${problem}`));
    const seedReport: Record<string, unknown> = {
      seed,
      evidenceKind: 'staged',
      role,
      status: seedProblems.length === 0 ? 'completed' : 'failed',
      monthsUsed,
      monthsBudget,
      episodes,
      invariantProblems: seedProblems,
      finalStateHash: stringOf(episodes[episodes.length - 1]?.finalStateHash),
      episodeFinalStateHashes: episodes.map((episode) => stringOf(episode.finalStateHash)),
    };
    seedReports.push(seedReport);
    allEpisodes.push(...episodes);
  }
  const fulfilled = allEpisodes.find((episode) => episode.episode === 'fulfilled') ?? null;
  const shortfall = allEpisodes.find((episode) => episode.episode === 'shortfall-broken') ?? null;
  const breakEpisode = allEpisodes.find((episode) => episode.episode === 'break-pact') ?? null;
  const partnerDied = allEpisodes.find((episode) => episode.episode === 'partner-died') ?? null;
  const npcFormation = allEpisodes.find((episode) => episode.episode === 'npc-autonomous-formation') ?? null;
  const fulfilledMonthly = fulfilled === null ? [] : arrayOf(fulfilled.monthly).map(recordOf);
  const shortfallMonthly = shortfall === null ? [] : arrayOf(shortfall.monthly).map(recordOf);
  const checks: M7GateCheck[] = [
    {
      id: 'seeds-completed-without-invariant-violations',
      ok: seedReports.length > 0 && seedReports.every((seed) => seed.status === 'completed') && invariantProblems.length === 0,
      detail: `${seedReports.filter((seed) => seed.status === 'completed').length}/${seedReports.length} seeds clean`,
    },
    {
      id: 'beast-bond-tithe-fulfilled-at-term',
      ok: fulfilled !== null && fulfilled.status === 'completed' && fulfilled.fulfilledMonth === 24 && numberOf(fulfilled.titheMonthsOk) === 24,
      detail: fulfilled === null ? 'missing fulfilled episode'
        : `fulfilledMonth=${String(fulfilled.fulfilledMonth)}, titheMonthsOk=${String(fulfilled.titheMonthsOk)}, months=${String(fulfilled.monthsCompleted)}`,
    },
    {
      id: 'fulfilled-months-ledger-consumption-equals-tithe',
      ok: fulfilled !== null && fulfilledMonthly.length >= 24 && fulfilledMonthly.slice(0, 24).every((row) => {
        const ledger = recordOf(row.ledger);
        return ledger.baselineEntries === 1 && arrayOf(ledger.titheEntries).length === 1 && ledger.titheDeltaSum === -2;
      }),
      detail: fulfilled === null ? 'missing' : `${fulfilledMonthly.length} monthly ledger rows reconciled for s1 food tithe -2 each month`,
    },
    {
      id: 'shortfall-is-atomic-then-three-breaches-broken',
      ok: shortfall !== null && shortfall.status === 'completed' && shortfall.brokenMonth === 3
        && shortfallMonthly.length === 3
        && shortfallMonthly.every((row) => {
          const ledger = recordOf(row.ledger);
          return ledger.baselineEntries === 1 && arrayOf(ledger.titheEntries).length === 0 && ledger.titheDeltaSum === 0;
        }),
      detail: shortfall === null ? 'missing shortfall episode'
        : `brokenMonth=${String(shortfall.brokenMonth)}, months=${String(shortfall.monthsCompleted)}, zero tithe ledger entries in shortfall months`,
    },
    {
      id: 'shortfall-stops-grant-after-first-breach',
      ok: shortfall !== null && shortfallMonthly.every((row) => {
        const escalation = recordOf(row.actorEscalation);
        return escalation.pactGrantBP === 0;
      }),
      detail: shortfall === null ? 'missing' : `pactGrantBP tracked from first breach month onward`,
    },
    {
      id: 'break-pact-emits-partner-break-breach-and-broken-ending',
      ok: breakEpisode !== null && breakEpisode.status === 'completed'
        && recordOf(breakEpisode.breakObservations).pactActiveAfter === false,
      detail: breakEpisode === null ? 'missing break episode' : `events=${arrayOf(recordOf(breakEpisode.breakObservations).events).map((event) => stringOf(recordOf(event).type)).join(',')}`,
    },
    {
      id: 'partner-death-cleans-pact-without-breach',
      ok: partnerDied !== null && partnerDied.status === 'completed' && recordOf(partnerDied.observation).pactActiveAfter === false,
      detail: partnerDied === null ? 'missing partner-death episode'
        : `partnerStatus=${String(recordOf(partnerDied.observation).partnerStatus)}, month=${String(recordOf(partnerDied.observation).monthIndex)}`,
    },
    {
      id: 'npc-autonomous-pact-forms',
      ok: npcFormation !== null && npcFormation.status === 'completed'
        && recordOf(npcFormation.formation).trigger === 'npc'
        && numberOf(recordOf(npcFormation.formation).titheAmount) === 2,
      detail: npcFormation === null ? 'missing NPC formation episode' : `formation=${JSON.stringify(npcFormation.formation)}`,
    },
    {
      id: 'pact-time-budget',
      ok: seedReports.every((seed) => numberOf(seed.monthsUsed) <= numberOf(seed.monthsBudget)),
      detail: seedReports.map((seed) => `${String(seed.seed)}:${String(seed.monthsUsed)}/${String(seed.monthsBudget)}`).join(', '),
    },
  ];
  const gate: M7GateResult = {
    gate: SCENARIO_GATE.pact,
    status: checks.every((check) => check.ok) ? 'passed' : 'failed',
    checks,
  };
  return {
    seedReports,
    seedShapes: seedReports as unknown as M7ScenarioSeedShape[],
    gate,
    invariantProblems,
    selectionLog: {
      roles,
      seedRoles: seedReports.map((seed) => ({ seed: seed.seed, role: seed.role })),
      shortfallFixture: 'spirit_covenant ruins patron with s1 materials balance 0; monthly net s1 materials 0 keeps every tithe a shortfall',
      partnerDeathFixture: 'directly staged beast_bond pact (s4 spender) + sandbox lifespanScaleBp=2500 + life streams pinned to kill only the partner',
    },
  };
}

// ---------------------------------------------------------------------------
// S-D realm (staged)
// ---------------------------------------------------------------------------

interface RealmSetup {
  readonly base: M7WorldState;
  readonly ruinId: string;
  readonly provinceId: string;
  readonly settlementId: string;
  readonly realmId: string;
  readonly realmLocationId: string;
  readonly actorId: string;
  readonly materialsAccountId: string;
}

function realmSetupFor(seed: string): RealmSetup {
  const base = createFreshWorld(seed);
  const picked = pickRuinWithSettlement(base);
  const realm = base.supernatural.realms.find((candidate) => candidate.gateRuinId === picked.ruinId);
  if (realm === undefined) throw new Error(`no realm bound to ${picked.ruinId}`);
  const blueprint = PACK.realmBlueprint(realm.blueprintId);
  const actorId = spenderForSettlement(base, picked.settlementId);
  return {
    base,
    ruinId: picked.ruinId,
    provinceId: picked.provinceId,
    settlementId: picked.settlementId,
    realmId: realm.realmId,
    realmLocationId: blueprint.realmLocationId,
    actorId,
    materialsAccountId: settlementAccountId(base, picked.settlementId, MATERIALS_RESOURCE_ID),
  };
}

function visitorIsolationAudit(state: M7WorldState, realmLocationId: string, visitorId: string): {
  readonly visitorsInRealmLocation: number;
  readonly otherCharactersAtRealmLocation: number;
  readonly visitorLocationId: string | null;
  readonly visitorAcceptedContracts: number;
  readonly visitorActiveActivityId: string | null;
  readonly ok: boolean;
} {
  const atLocation = state.characters.filter((character) => character.locationId === realmLocationId);
  const visitor = state.characters.find((character) => String(character.characterId) === visitorId);
  const acceptedContracts = state.contracts.filter((contract) => contract.status === 'accepted' && String(contract.recipientCharacterId) === visitorId).length;
  return {
    visitorsInRealmLocation: atLocation.length,
    otherCharactersAtRealmLocation: atLocation.filter((character) => String(character.characterId) !== visitorId).length,
    visitorLocationId: visitor === undefined ? null : visitor.locationId,
    visitorAcceptedContracts: acceptedContracts,
    visitorActiveActivityId: visitor?.activeActivityId === null || visitor === undefined ? null : String(visitor.activeActivityId),
    ok: atLocation.length <= 1 && atLocation.every((character) => String(character.characterId) === visitorId)
      && visitor?.locationId === realmLocationId && acceptedContracts === 0 && (visitor?.activeActivityId ?? null) === null,
  };
}

function verifyEnterRealmLedger(state: M7WorldState, settlementId: string, monthIndex: number): {
  readonly accountId: string;
  readonly entries: readonly { readonly delta: number }[];
  readonly ok: boolean;
} {
  const accountId = settlementAccountId(state, settlementId, MATERIALS_RESOURCE_ID);
  const entries = state.economy.ledger
    .filter((entry) => entry.monthIndex === monthIndex && entry.accountId === accountId && entry.reason === 'consumption' && entry.delta === -M7_REALM_ENTRY_COST_MATERIALS)
    .map((entry) => ({ delta: entry.delta }));
  return { accountId, entries, ok: entries.length >= 1 };
}

function runRealmBlessingEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const setup = realmSetupFor(seed);
  const setupNotes = [
    `ruin ${setup.ruinId} (province ${setup.provinceId}) staged open with wardBroken=true and bound realm ${setup.realmId} open`,
    `controlled actor ${setup.actorId} (${setup.settlementId} account.spend holder) staged at the gate province; materials account raised +80 (checkpoint mirrored)`,
    'enter_realm issued by command; after a forced exit the episode re-enters by command when budget remains',
  ];
  const staged = stageState(setup.base, `${seed}:realm-blessing`, (draft) => {
    openRuinStage(draft, setup.ruinId);
    draft.politics.controlledCharacterId = setup.actorId as never;
    const actor = draft.characters.find((character) => String(character.characterId) === setup.actorId)!;
    actor.locationId = setup.provinceId;
    adjustAccountBalance(draft, setup.materialsAccountId, 80);
  });
  let state = staged;
  const problems: string[] = [];
  const commands: Record<string, unknown>[] = [];
  const monthly: Record<string, unknown>[] = [];
  const enterCommands: Record<string, unknown>[] = [];
  const exits: Record<string, unknown>[] = [];
  const blessingEvents: Record<string, unknown>[] = [];
  let blessingObserved = false;
  let postBlessingExitObserved = false;
  let monthsCompleted = 0;
  let isolationOk = true;
  let maxVisitors = 0;
  const trialOutcomes: Record<string, number> = { passed: 0, failed: 0, blessing: 0, trapped: 0 };
  const maxEscalationBP: { total: number; nonAwakened: number } = { total: 0, nonAwakened: 0 };
  for (let step = 0; step < monthsBudget; step += 1) {
    const currentRealm = state.supernatural.realms.find((realm) => realm.realmId === setup.realmId)!;
    if (currentRealm.visitorCharacterId === null) {
      if (postBlessingExitObserved) break;
      if (state.characters.find((character) => String(character.characterId) === setup.actorId)?.locationId !== setup.provinceId) {
        problems.push('actor not at gate province before enter_realm');
        break;
      }
      const enter = applyScenarioCommand(state, seed, `enter-realm-${monthsCompleted}`, 'enter_realm', {
        actingCharacterId: setup.actorId,
        realmId: setup.realmId,
      }, setup.actorId);
      commands.push(enter.observation as unknown as Record<string, unknown>);
      if (enter.observation.status !== 'applied') {
        problems.push(`enter_realm at month ${state.clock.monthIndex} rejected: ${enter.observation.code ?? enter.observation.status}`);
        state = enter.state;
        break;
      }
      state = enter.state;
      const enteredEvent = enter.events.find((event) => eventType(event) === 'realm_entered');
      const enteredPayload = enteredEvent === undefined ? {} : payloadOf(enteredEvent);
      const ledgerCheck = verifyEnterRealmLedger(state, stringOf(enteredPayload.settlementId) || setup.settlementId, state.clock.monthIndex);
      enterCommands.push({
        monthIndex: state.clock.monthIndex,
        status: enter.observation.status,
        settlementId: stringOf(enteredPayload.settlementId),
        costMaterials: numberOf(enteredPayload.costMaterials),
        ledgerCheck,
      });
      if (numberOf(enteredPayload.costMaterials) !== M7_REALM_ENTRY_COST_MATERIALS) problems.push('realm_entered costMaterials != 4');
      if (!ledgerCheck.ok) problems.push(`enter_realm month ${state.clock.monthIndex}: materials -4 consumption ledger entry not found`);
    }
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const realmAfter = state.supernatural.realms.find((realm) => realm.realmId === setup.realmId)!;
    const visitorId = realmAfter.visitorCharacterId === null ? setup.actorId : String(realmAfter.visitorCharacterId);
    const isolation = visitorIsolationAudit(state, setup.realmLocationId, visitorId);
    maxVisitors = Math.max(maxVisitors, isolation.visitorsInRealmLocation, realmAfter.visitorCharacterId === null ? 0 : 1);
    if (realmAfter.visitorCharacterId !== null && !isolation.ok) {
      isolationOk = false;
      problems.push(`month ${monthIndex}: visitor isolation audit failed`);
    }
    const realmEvents = monthEvents.filter((event) => eventType(event).startsWith('realm_'));
    for (const event of realmEvents) {
      const payload = payloadOf(event);
      if (eventType(event) === 'realm_trial_resolved') {
        const outcomeKey = stringOf(payload.outcome);
        trialOutcomes[outcomeKey] = (trialOutcomes[outcomeKey] ?? 0) + 1;
        if (outcomeKey === 'blessing') {
          const recorded = monthEvents.find((candidate) => eventType(candidate) === 'artifact_recorded');
          const recordedPayload = recorded === undefined ? {} : payloadOf(recorded);
          blessingEvents.push({
            monthIndex,
            eventId: (event as unknown as { id?: string }).id,
            trialPasses: numberOf(payload.trialPasses),
            artifactRecordedId: (recorded as unknown as { id?: string } | undefined)?.id ?? null,
            artifactId: stringOf(recordedPayload.artifactId),
            blueprintId: stringOf(recordedPayload.blueprintId),
            origin: stringOf(recordedPayload.origin),
          });
          if (numberOf(payload.trialPasses) === M7_REALM_TRIALS_TO_BLESSING) blessingObserved = true;
        }
      } else if (eventType(event) === 'realm_trapped') {
        trialOutcomes.trapped = (trialOutcomes.trapped ?? 0) + 1;
      } else if (eventType(event) === 'realm_exited') {
        const actorAfter = state.characters.find((character) => String(character.characterId) === String(payload.visitorCharacterId));
        const exitRow = {
          monthIndex,
          reason: stringOf(payload.reason),
          visitorCharacterId: stringOf(payload.visitorCharacterId),
          visitorLocationAfter: actorAfter?.locationId ?? null,
          restoredToGateProvince: actorAfter?.locationId === setup.provinceId,
        };
        exits.push(exitRow);
        if (!exitRow.restoredToGateProvince) problems.push(`month ${monthIndex}: exit did not restore visitor to gate province`);
        if (blessingObserved) postBlessingExitObserved = true;
      }
    }
    const breakdown = listBreakthroughs(state);
    maxEscalationBP.total = Math.max(maxEscalationBP.total, ...breakdown.escalations.map((row) => row.totalBP));
    maxEscalationBP.nonAwakened = Math.max(maxEscalationBP.nonAwakened,
      ...breakdown.escalations.filter((row) => row.awakenedBonusBP === 0).map((row) => row.totalBP));
    monthly.push({
      monthIndex,
      visitorCharacterId: realmAfter.visitorCharacterId,
      monthsInside: realmAfter.monthsInside,
      trialPasses: realmAfter.trialPasses,
      fails: realmAfter.fails,
      trapMonths: realmAfter.trapMonths,
      events: realmEvents.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      isolation,
    });
    if (postBlessingExitObserved) break;
  }
  if (!blessingObserved) problems.push('realm blessing (3 trial passes) not observed within budget');
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  const hiddenRelicEvents = blessingEvents;
  return {
    seed,
    episode: 'blessing-once',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    commands,
    enterCommands,
    monthly,
    exits,
    blessingEvents,
    hiddenRelicRecordedCount: hiddenRelicEvents.filter((event) => event.origin === 'realm_blessing').length,
    trialOutcomes,
    isolationOk,
    maxVisitors,
    maxEscalationBP,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runRealmTrappedEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const setup = realmSetupFor(seed);
  const setupNotes = [
    `ruin ${setup.ruinId} (province ${setup.provinceId}) staged open/wardBroken and bound realm ${setup.realmId} open`,
    `before staging, enter_realm is attempted against the fresh world's sealed realm ${setup.realmId} (expect REALM_SEALED)`,
    `controlled actor ${setup.actorId} staged as the realm visitor at location ${setup.realmLocationId} with trapMonths=1, monthsInside=0, enteredMonthIndex=0`,
    'leave_realm is attempted while trapped (expect REALM_TRAPPED); one advance month decrements trapMonths to 0 with no realm draw; leave_realm then succeeds',
  ];
  const baseControlled = String(setup.base.politics.controlledCharacterId ?? '');
  const sealedAttempt = applyScenarioCommand(setup.base, seed, 'enter-sealed-realm', 'enter_realm', {
    actingCharacterId: baseControlled,
    realmId: setup.realmId,
  }, baseControlled);
  const staged = stageState(setup.base, `${seed}:realm-trapped`, (draft) => {
    openRuinStage(draft, setup.ruinId);
    draft.politics.controlledCharacterId = setup.actorId as never;
    const realm = draft.supernatural.realms.find((candidate) => candidate.realmId === setup.realmId)!;
    Object.assign(realm, {
      visitorCharacterId: setup.actorId as never,
      enteredMonthIndex: draft.clock.monthIndex,
      monthsInside: 0,
      trapMonths: 1,
      trialPasses: 0,
      fails: 0,
    });
    const actor = draft.characters.find((character) => String(character.characterId) === setup.actorId)!;
    actor.locationId = setup.realmLocationId;
    adjustAccountBalance(draft, setup.materialsAccountId, 80);
  });
  let state = staged;
  const problems: string[] = [];
  const commands: Record<string, unknown>[] = [{ ...sealedAttempt.observation }];
  if (sealedAttempt.observation.status !== 'rejected' || sealedAttempt.observation.code !== 'REALM_SEALED') {
    problems.push(`sealed realm enter_realm not rejected REALM_SEALED (got ${sealedAttempt.observation.status}/${String(sealedAttempt.observation.code)})`);
  }
  const stateHashBeforeReject = hashM7WorldState(state);
  const rejectedLeave = applyScenarioCommand(state, seed, 'leave-trapped', 'leave_realm', {
    actingCharacterId: setup.actorId,
    realmId: setup.realmId,
  }, setup.actorId);
  commands.push(rejectedLeave.observation as unknown as Record<string, unknown>);
  if (rejectedLeave.observation.status !== 'rejected' || rejectedLeave.observation.code !== 'REALM_TRAPPED') {
    problems.push(`trapped leave_realm not rejected REALM_TRAPPED (got ${rejectedLeave.observation.status}/${String(rejectedLeave.observation.code)})`);
  }
  const stateHashAfterReject = hashM7WorldState(rejectedLeave.state);
  if (stateHashBeforeReject !== stateHashAfterReject) problems.push('rejected leave_realm mutated state');
  state = rejectedLeave.state;
  const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  const monthly: Record<string, unknown>[] = [];
  if (outcome.result.status !== 'applied') {
    problems.push(`advance rejected: ${outcome.result.status}`);
  } else {
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const realmAfter = state.supernatural.realms.find((realm) => realm.realmId === setup.realmId)!;
    const realmEvents = monthEvents.filter((event) => eventType(event).startsWith('realm_'));
    if (realmAfter.trapMonths !== 0) problems.push(`trapMonths ${realmAfter.trapMonths} != 0 after decrement month`);
    if (monthEvents.some((event) => eventType(event) === 'realm_trapped')) problems.push('trap decrement month unexpectedly emitted realm_trapped');
    if (realmAfter.visitorCharacterId === null) problems.push('visitor unexpectedly exited during trap decrement month');
    monthly.push({
      monthIndex,
      trapMonthsAfter: realmAfter.trapMonths,
      monthsInsideAfter: realmAfter.monthsInside,
      events: realmEvents.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
    });
    const leave = applyScenarioCommand(state, seed, 'leave-after-decay', 'leave_realm', {
      actingCharacterId: setup.actorId,
      realmId: setup.realmId,
    }, setup.actorId);
    commands.push(leave.observation as unknown as Record<string, unknown>);
    if (leave.observation.status !== 'applied') {
      problems.push(`leave_realm after trap decay rejected: ${leave.observation.code ?? leave.observation.status}`);
      state = leave.state;
    } else {
      state = leave.state;
      const exitEvent = leave.events.find((event) => eventType(event) === 'realm_exited');
      const exitPayload = exitEvent === undefined ? {} : payloadOf(exitEvent);
      if (stringOf(exitPayload.reason) !== 'player') problems.push(`realm_exited reason ${stringOf(exitPayload.reason)} != player`);
      const realmReleased = state.supernatural.realms.find((realm) => realm.realmId === setup.realmId)!;
      if (realmReleased.visitorCharacterId !== null) problems.push('visitor still set after leave_realm');
      if (realmReleased.monthsInside !== 0 || realmReleased.fails !== 0 || realmReleased.trialPasses !== 0 || realmReleased.trapMonths !== 0) {
        problems.push('realm counters not reset after leave_realm');
      }
      const actorAfter = state.characters.find((character) => String(character.characterId) === setup.actorId)!;
      if (actorAfter.locationId !== setup.provinceId) problems.push('actor not restored to gate province after leave_realm');
      monthly.push({
        monthIndex: state.clock.monthIndex,
        leaveApplied: true,
        exitReason: stringOf(exitPayload.reason),
        actorLocationAfter: actorAfter.locationId,
      });
    }
  }
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'trapped-reject',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted: monthsBudget >= 1 ? 1 : 0,
    monthsBudget,
    commands,
    sealedAttempt: { status: sealedAttempt.observation.status, code: sealedAttempt.observation.code },
    rejectedLeave: { status: rejectedLeave.observation.status, code: rejectedLeave.observation.code, stateUnchanged: stateHashBeforeReject === stateHashAfterReject },
    monthly,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runRealmTimeoutAndEjectedEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const setup = realmSetupFor(seed);
  const setupNotes = [
    `ruin ${setup.ruinId} (province ${setup.provinceId}) staged open/wardBroken and bound realm ${setup.realmId} open`,
    `controlled actor ${setup.actorId} staged as visitor with monthsInside=${M7_REALM_MAX_STAY_MONTHS - 1}, fails=0, trapMonths=0 -> one advance reaches 12 and forces timeout`,
    'after the timeout exit the episode issues enter_realm by command and advances until an ejected exit (3 failed trials) within the month budget',
  ];
  const staged = stageState(setup.base, `${seed}:realm-timeout`, (draft) => {
    openRuinStage(draft, setup.ruinId);
    draft.politics.controlledCharacterId = setup.actorId as never;
    const realm = draft.supernatural.realms.find((candidate) => candidate.realmId === setup.realmId)!;
    Object.assign(realm, {
      visitorCharacterId: setup.actorId as never,
      enteredMonthIndex: draft.clock.monthIndex,
      monthsInside: M7_REALM_MAX_STAY_MONTHS - 1,
      trapMonths: 0,
      trialPasses: 0,
      fails: 0,
    });
    const actor = draft.characters.find((character) => String(character.characterId) === setup.actorId)!;
    actor.locationId = setup.realmLocationId;
    adjustAccountBalance(draft, setup.materialsAccountId, 80);
  });
  let state = staged;
  const problems: string[] = [];
  const commands: Record<string, unknown>[] = [];
  const visits: Record<string, unknown>[] = [];
  const monthly: Record<string, unknown>[] = [];
  const exits: Record<string, unknown>[] = [];
  let monthsCompleted = 0;
  let timeoutObserved = false;
  let ejectedObserved = false;
  let isolationOk = true;
  let maxVisitors = 0;
  let timeoutVisitRow: Record<string, unknown> | null = null;
  let ejectedVisitRow: Record<string, unknown> | null = null;
  let currentVisit: Record<string, unknown> | null = null;
  const openVisit = (label: string, stagedNote: string): Record<string, unknown> => {
    const visit = {
      label,
      stagedNote,
      months: [] as number[],
      startMonthsInside: null as number | null,
      outcomes: [] as { outcome: string; trialPasses: number; fails: number }[],
      trapped: 0,
      exitReason: null as string | null,
    };
    visits.push(visit);
    return visit;
  };
  const ensureVisit = (): Record<string, unknown> => {
    if (currentVisit !== null) return currentVisit;
    const visit = openVisit(`visit-${visits.length}`, 'entered by command');
    currentVisit = visit;
    return visit;
  };
  for (let step = 0; step < monthsBudget; step += 1) {
    const realmNow = state.supernatural.realms.find((realm) => realm.realmId === setup.realmId)!;
    if (realmNow.visitorCharacterId === null) {
      if (ejectedObserved) break;
      const enter = applyScenarioCommand(state, seed, `enter-realm-visit-${monthsCompleted}`, 'enter_realm', {
        actingCharacterId: setup.actorId,
        realmId: setup.realmId,
      }, setup.actorId);
      commands.push(enter.observation as unknown as Record<string, unknown>);
      if (enter.observation.status !== 'applied') {
        problems.push(`enter_realm at month ${state.clock.monthIndex} rejected: ${enter.observation.code ?? enter.observation.status}`);
        state = enter.state;
        break;
      }
      state = enter.state;
      currentVisit = null;
      ensureVisit();
    } else if (currentVisit === null) {
      const visit = openVisit('staged-timeout-visit', `staged inside realm with monthsInside=${M7_REALM_MAX_STAY_MONTHS - 1}, fails=0, trapMonths=0`);
      visit.startMonthsInside = realmNow.monthsInside;
      currentVisit = visit;
    }
    const visit = ensureVisit();
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    (visit.months as number[]).push(monthIndex);
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const realmAfter = state.supernatural.realms.find((realm) => realm.realmId === setup.realmId)!;
    const realmEvents = monthEvents.filter((event) => eventType(event).startsWith('realm_'));
    const visitorId = realmAfter.visitorCharacterId === null ? setup.actorId : String(realmAfter.visitorCharacterId);
    const isolation = visitorIsolationAudit(state, setup.realmLocationId, visitorId);
    maxVisitors = Math.max(maxVisitors, isolation.visitorsInRealmLocation, realmAfter.visitorCharacterId === null ? 0 : 1);
    if (realmAfter.visitorCharacterId !== null && !isolation.ok) {
      isolationOk = false;
      problems.push(`month ${monthIndex}: visitor isolation audit failed`);
    }
    for (const event of realmEvents) {
      const payload = payloadOf(event);
      if (eventType(event) === 'realm_trial_resolved') {
        (visit.outcomes as { outcome: string; trialPasses: number; fails: number }[]).push({
          outcome: stringOf(payload.outcome),
          trialPasses: numberOf(payload.trialPasses),
          fails: numberOf(payload.fails),
        });
      } else if (eventType(event) === 'realm_trapped') {
        visit.trapped = numberOf(visit.trapped) + 1;
      } else if (eventType(event) === 'realm_exited') {
        const reason = stringOf(payload.reason);
        visit.exitReason = reason;
        const actorAfter = state.characters.find((character) => String(character.characterId) === String(payload.visitorCharacterId));
        const exitRow = {
          monthIndex,
          visit: visit.label,
          reason,
          visitorLocationAfter: actorAfter?.locationId ?? null,
          restoredToGateProvince: actorAfter?.locationId === setup.provinceId,
        };
        exits.push(exitRow);
        if (!exitRow.restoredToGateProvince) problems.push(`month ${monthIndex}: exit did not restore visitor to gate province`);
        if (reason === 'timeout') {
          if (timeoutObserved) {
            // second timeout is allowed but the gate only needs one observed timeout
          }
          timeoutObserved = true;
          if (timeoutVisitRow === null) timeoutVisitRow = { monthIndex, visit: visit.label, monthsInsideAtEntry: visit.startMonthsInside, months: visit.months };
        }
        if (reason === 'ejected') {
          ejectedObserved = true;
          if (ejectedVisitRow === null) ejectedVisitRow = { monthIndex, visit: visit.label, outcomes: visit.outcomes, trappedMonths: visit.trapped };
        }
        currentVisit = null;
      }
    }
    monthly.push({
      monthIndex,
      visit: visit.label,
      visitorCharacterId: realmAfter.visitorCharacterId,
      monthsInside: realmAfter.monthsInside,
      trialPasses: realmAfter.trialPasses,
      fails: realmAfter.fails,
      trapMonths: realmAfter.trapMonths,
      events: realmEvents.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      isolation,
    });
    if (ejectedObserved && timeoutObserved) break;
  }
  if (!timeoutObserved) problems.push('12-month timeout exit not observed within budget');
  if (!ejectedObserved) problems.push('3-fail ejected exit not observed within budget');
  const timeoutVisit = visits.find((visit) => visit.exitReason === 'timeout');
  if (timeoutVisit === undefined) problems.push('no timeout visit recorded');
  else if (timeoutVisit.startMonthsInside !== M7_REALM_MAX_STAY_MONTHS - 1) problems.push(`timeout visit staged monthsInside ${String(timeoutVisit.startMonthsInside)} != 11`);
  const ejectedVisit = visits.find((visit) => visit.exitReason === 'ejected');
  if (ejectedVisit !== undefined) {
    const outcomes = ejectedVisit.outcomes as { outcome: string; trialPasses: number; fails: number }[];
    const last = outcomes[outcomes.length - 1];
    const failsBefore = outcomes.slice(0, -1).filter((entry) => entry.outcome === 'failed').length;
    if (outcomes.length < 3 || last === undefined || last.outcome !== 'failed' || last.fails !== M7_REALM_MAX_FAILS || failsBefore !== M7_REALM_MAX_FAILS - 1) {
      problems.push(`ejected visit trial outcomes do not end on third failed trial: ${JSON.stringify(outcomes)}`);
    }
  }
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'timeout-and-ejected',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    commands,
    visits: visits.map((visit) => ({
      label: visit.label,
      stagedNote: visit.stagedNote,
      startMonthsInside: visit.startMonthsInside,
      months: visit.months,
      outcomes: visit.outcomes,
      trapped: visit.trapped,
      exitReason: visit.exitReason,
    })),
    monthly,
    exits,
    isolationOk,
    maxVisitors,
    timeout: timeoutVisitRow,
    ejected: ejectedVisitRow,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runRealmScenario(seeds: readonly string[], monthsBudget: number): {
  seedReports: Record<string, unknown>[];
  seedShapes: M7ScenarioSeedShape[];
  gate: M7GateResult;
  invariantProblems: string[];
  selectionLog: Record<string, unknown>;
} {
  const invariantProblems: string[] = [];
  const seedReports: Record<string, unknown>[] = [];
  const allEpisodes: Record<string, unknown>[] = [];
  const roles = ['blessing-once', 'trapped-reject', 'timeout-and-ejected'] as const;
  for (const [index, seed] of seeds.entries()) {
    const role = roles[index % roles.length]!;
    let episode: Record<string, unknown>;
    if (role === 'blessing-once') episode = runRealmBlessingEpisode(seed, monthsBudget);
    else if (role === 'trapped-reject') episode = runRealmTrappedEpisode(seed, monthsBudget);
    else episode = runRealmTimeoutAndEjectedEpisode(seed, monthsBudget);
    const episodes = [episode];
    const seedProblems: string[] = [];
    for (const current of episodes) {
      for (const problem of arrayOf(current.problems).map((entry) => String(entry))) seedProblems.push(`${stringOf(current.episode)}: ${problem}`);
      for (const problem of arrayOf(current.invariantProblems).map((entry) => String(entry))) seedProblems.push(`${stringOf(current.episode)}: ${problem}`);
    }
    const monthsUsed = episodes.reduce((sum, current) => sum + numberOf(current.monthsCompleted), 0);
    if (monthsUsed > monthsBudget) seedProblems.push(`monthsUsed ${monthsUsed} exceeds ${monthsBudget}`);
    invariantProblems.push(...seedProblems.map((problem) => `${seed}: ${problem}`));
    const seedReport: Record<string, unknown> = {
      seed,
      evidenceKind: 'staged',
      role,
      status: seedProblems.length === 0 ? 'completed' : 'failed',
      monthsUsed,
      monthsBudget,
      episodes,
      invariantProblems: seedProblems,
      finalStateHash: stringOf(episode.finalStateHash),
      episodeFinalStateHashes: episodes.map((current) => stringOf(current.finalStateHash)),
    };
    seedReports.push(seedReport);
    allEpisodes.push(...episodes);
  }
  const blessing = allEpisodes.find((episode) => episode.episode === 'blessing-once') ?? null;
  const trapped = allEpisodes.find((episode) => episode.episode === 'trapped-reject') ?? null;
  const timeoutEjected = allEpisodes.find((episode) => episode.episode === 'timeout-and-ejected') ?? null;
  const enterCommands = allEpisodes.flatMap((episode) => arrayOf(episode.enterCommands).map(recordOf));
  const allMonthly = allEpisodes.flatMap((episode) => arrayOf(episode.monthly).map(recordOf));
  const visitorMonthly = allMonthly.filter((row) =>
    row.visitorCharacterId !== null && row.visitorCharacterId !== undefined && row.isolation !== undefined);
  const isIsolationOkEveryMonth = visitorMonthly.length > 0 && visitorMonthly.every((row) => recordOf(row.isolation).ok === true);
  const allExits = allEpisodes.flatMap((episode) => arrayOf(episode.exits).map(recordOf));
  const blessingEvents = blessing === null ? [] : arrayOf(blessing.blessingEvents).map(recordOf);
  const checks: M7GateCheck[] = [
    {
      id: 'seeds-completed-without-invariant-violations',
      ok: seedReports.length > 0 && seedReports.every((seed) => seed.status === 'completed') && invariantProblems.length === 0,
      detail: `${seedReports.filter((seed) => seed.status === 'completed').length}/${seedReports.length} seeds clean`,
    },
    {
      id: 'enter-realm-charges-materials-4-ledger',
      ok: enterCommands.length > 0 && enterCommands.every((row) => row.status === 'applied' && row.costMaterials === M7_REALM_ENTRY_COST_MATERIALS && recordOf(row.ledgerCheck).ok === true),
      detail: `${enterCommands.length} enter_realm commands, all cost materials ${M7_REALM_ENTRY_COST_MATERIALS} with ledger -4 consumption entry`,
    },
    {
      id: 'three-passes-blessing-records-hidden-relic-once',
      ok: blessing !== null && blessing.status === 'completed'
        && blessingEvents.length === 1
        && blessingEvents[0]?.trialPasses === M7_REALM_TRIALS_TO_BLESSING
        && blessingEvents[0]?.origin === 'realm_blessing'
        && blessing.hiddenRelicRecordedCount === 1,
      detail: blessing === null ? 'missing blessing episode'
        : `blessing events=${blessingEvents.length}, trialPasses=${String(blessingEvents[0]?.trialPasses)}, recorded=${String(blessing.hiddenRelicRecordedCount)}`,
    },
    {
      id: 'trapped-month-rejects-leave-then-exits-after-decay',
      ok: trapped !== null && trapped.status === 'completed'
        && recordOf(trapped.rejectedLeave).code === 'REALM_TRAPPED'
        && recordOf(trapped.rejectedLeave).stateUnchanged === true,
      detail: trapped === null ? 'missing trapped episode'
        : `rejected=${String(recordOf(trapped.rejectedLeave).status)}/${String(recordOf(trapped.rejectedLeave).code)}, stateUnchanged=${String(recordOf(trapped.rejectedLeave).stateUnchanged)}`,
    },
    {
      id: 'sealed-realm-rejects-enter',
      ok: trapped !== null && recordOf(trapped.sealedAttempt).status === 'rejected'
        && recordOf(trapped.sealedAttempt).code === 'REALM_SEALED',
      detail: trapped === null ? 'missing trapped episode' : `sealedAttempt=${JSON.stringify(trapped.sealedAttempt)}`,
    },
    {
      id: 'twelve-month-timeout-forced-exit',
      ok: timeoutEjected !== null && timeoutEjected.status === 'completed' && timeoutEjected.timeout !== null,
      detail: timeoutEjected === null ? 'missing timeout episode' : `timeout exit: ${JSON.stringify(timeoutEjected.timeout)}`,
    },
    {
      id: 'three-failed-trials-ejected-exit',
      ok: timeoutEjected !== null && timeoutEjected.status === 'completed' && timeoutEjected.ejected !== null,
      detail: timeoutEjected === null ? 'missing ejected episode' : `ejected exit: ${JSON.stringify(timeoutEjected.ejected)}`,
    },
    {
      id: 'single-visitor-and-isolation',
      ok: visitorMonthly.length > 0 && isIsolationOkEveryMonth,
      detail: `${visitorMonthly.length} visitor-present monthly observations; max visitors per realm = 1 and I-07 isolation audit passed`,
    },
    {
      id: 'exits-restore-visitor-to-gate-province',
      ok: allExits.length > 0 && allExits.every((exit) => exit.restoredToGateProvince === true),
      detail: `${allExits.length} exits, all restored to gate province`,
    },
    {
      id: 'realm-time-budget',
      ok: seedReports.every((seed) => numberOf(seed.monthsUsed) <= numberOf(seed.monthsBudget)),
      detail: seedReports.map((seed) => `${String(seed.seed)}:${String(seed.monthsUsed)}/${String(seed.monthsBudget)}`).join(', '),
    },
  ];
  const gate: M7GateResult = {
    gate: SCENARIO_GATE.realm,
    status: checks.every((check) => check.ok) ? 'passed' : 'failed',
    checks,
  };
  return {
    seedReports,
    seedShapes: seedReports as unknown as M7ScenarioSeedShape[],
    gate,
    invariantProblems,
    selectionLog: {
      roles,
      seedRoles: seedReports.map((seed) => ({ seed: seed.seed, role: seed.role })),
      fixture: 'ruin in a settlement province staged open/wardBroken with bound realm open; controlled actor staged at the gate or inside the realm as documented per episode',
    },
  };
}

// ---------------------------------------------------------------------------
// S-E breakthrough (staged)
// ---------------------------------------------------------------------------

function stageKnowledgeKnownWithCarriers(draft: M7WorldState, carrierIds: readonly string[], inventorId: string): void {
  for (const entry of draft.civics.knowledge) {
    Object.assign(entry, {
      status: 'known',
      inventedMonthIndex: draft.clock.monthIndex,
      inventorId: inventorId as never,
      carrierIds: [...carrierIds] as never,
      archivedInInstitutionId: null,
    });
  }
}

function countEligibleBreakthroughCandidates(state: M7WorldState): number {
  const recorded = new Set(state.supernatural.awakened.map((record) => String(record.characterId)));
  let count = 0;
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    const characterId = String(character.characterId);
    if (recorded.has(characterId)) continue;
    const satisfied = PACK.breakthroughPaths.some((path) => {
      const prerequisite = path.prerequisite;
      if (prerequisite.kind === 'holds_artifact_capability') {
        return state.supernatural.artifacts.some((artifact) =>
          artifact.status === 'intact'
            && artifact.holder.kind === 'character'
            && String(artifact.holder.id) === characterId
            && PACK.artifactBlueprint(artifact.blueprintId).capability === prerequisite.capability);
      }
      if (prerequisite.kind === 'active_pact_partner') {
        return state.supernatural.pacts.some((pact) =>
          pact.kind === prerequisite.pactKind && String(pact.partnerCharacterId) === characterId);
      }
      return state.civics.knowledge.some((entry) =>
        entry.knowledgeId === prerequisite.knowledgeId
          && entry.status === 'known'
          && entry.carrierIds.some((carrierId) => String(carrierId) === characterId));
    });
    if (satisfied) count += 1;
  }
  return count;
}

function livingCharactersSortedByCharacterId(state: M7WorldState): typeof state.characters {
  return [...state.characters]
    .filter((character) => character.status === 'living')
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
}

function runBreakthroughWearEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const living = livingCharactersSortedByCharacterId(base);
  const candidateA = living[0]!;
  const candidateB = living[1]!;
  const candidateC = living[2]!;
  const insightArtifacts = base.supernatural.artifacts.filter((artifact) =>
    PACK.artifactBlueprint(artifact.blueprintId).capability === 'insight')
    .sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
  if (insightArtifacts.length < 2) throw new Error('expected at least 2 insight artifacts');
  const setupNotes = [
    `two insight artifacts moved to the two lowest-characterId living characters (${String(candidateA.characterId)}, ${String(candidateB.characterId)}) so both hold the spirit-awakening prerequisite`,
    `all 12 knowledge entries staged known with carrier ${String(candidateC.characterId)} (the third lowest id) so only that character holds the forbidden-insight prerequisite and research cannot add carriers`,
    'all three candidates are eligible at month start; the episode records the first month with >=2 eligible candidates and asserts a single breakthrough_achieved, then tracks the first spirit-awakening record through wear 60 and wear 120',
  ];
  const staged = stageState(base, `${seed}:awaken-wear`, (draft) => {
    moveArtifactToCharacter(draft, insightArtifacts[0]!.artifactId, String(candidateA.characterId));
    moveArtifactToCharacter(draft, insightArtifacts[1]!.artifactId, String(candidateB.characterId));
    stageKnowledgeKnownWithCarriers(draft, [String(candidateC.characterId)], String(candidateC.characterId));
  });
  let state = staged;
  const problems: string[] = [];
  const monthly: Record<string, unknown>[] = [];
  const achievements: Record<string, unknown>[] = [];
  const weakened: Record<string, unknown>[] = [];
  const ended: Record<string, unknown>[] = [];
  let monthsCompleted = 0;
  let sameMonthTwoCandidates: Record<string, unknown> | null = null;
  let perMonthCapViolations = 0;
  let trackedRecordId: string | null = null;
  let trackedCharacterId: string | null = null;
  let trackedAchievedMonth: number | null = null;
  let preDecayObservation: Record<string, unknown> | null = null;
  let wear60Observation: Record<string, unknown> | null = null;
  let wear120Observation: Record<string, unknown> | null = null;
  let maxEscalationBP = 0;
  let maxNonAwakenedEscalationBP = 0;
  let extraMonthsAfterEnd = 0;
  for (let step = 0; step < monthsBudget; step += 1) {
    const eligibleAtStart = countEligibleBreakthroughCandidates(state);
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const achievementEvents = monthEvents.filter((event) => eventType(event) === 'breakthrough_achieved');
    if (achievementEvents.length > M7_BREAKTHROUGH_MONTHLY_CAP) {
      perMonthCapViolations += 1;
      problems.push(`month ${monthIndex}: ${achievementEvents.length} achievements exceed monthly cap ${M7_BREAKTHROUGH_MONTHLY_CAP}`);
    }
    if (sameMonthTwoCandidates === null && eligibleAtStart >= 2 && achievementEvents.length > 0) {
      sameMonthTwoCandidates = {
        monthIndex,
        eligibleAtStart,
        achievementsInMonth: achievementEvents.length,
        ok: achievementEvents.length === 1,
      };
    }
    for (const event of achievementEvents) {
      const payload = payloadOf(event);
      const row = {
        monthIndex,
        breakthroughId: stringOf(payload.breakthroughId),
        characterId: stringOf(payload.characterId),
        pathId: stringOf(payload.pathId),
        achievedMonthIndex: numberOf(payload.achievedMonthIndex),
      };
      achievements.push(row);
      if (trackedRecordId === null && row.pathId === SPIRIT_PATH_ID) {
        trackedRecordId = row.breakthroughId;
        trackedCharacterId = row.characterId;
        trackedAchievedMonth = monthIndex;
      }
    }
    const breakdown = listBreakthroughs(state);
    maxEscalationBP = Math.max(maxEscalationBP, ...breakdown.escalations.map((row) => row.totalBP));
    maxNonAwakenedEscalationBP = Math.max(maxNonAwakenedEscalationBP,
      ...breakdown.escalations.filter((row) => row.awakenedBonusBP === 0).map((row) => row.totalBP));
    if (trackedRecordId !== null) {
      const record = breakdown.records.find((candidate) => candidate.breakthroughId === trackedRecordId);
      if (record !== undefined) {
        if (record.wearMonths === M7_AWAKENED_DECAY_START_MONTHS - 1 && preDecayObservation === null) {
          preDecayObservation = {
            monthIndex,
            wearMonths: record.wearMonths,
            effectiveTierBonusBP: record.effectiveTierBonusBP,
            status: record.status,
          };
        }
        const weakenedEvent = monthEvents.find((event) =>
          eventType(event) === 'breakthrough_weakened'
            && stringOf(payloadOf(event).breakthroughId) === trackedRecordId
            && stringOf(payloadOf(event).characterId) === trackedCharacterId);
        if (weakenedEvent !== undefined) {
          const payload = payloadOf(weakenedEvent);
          const row = {
            monthIndex,
            wearMonths: numberOf(payload.wearMonths),
            effectiveTierBP: numberOf(payload.effectiveTierBP),
            recordEffectiveTierBonusBP: record.effectiveTierBonusBP,
            recordWearMonths: record.wearMonths,
            recordStatus: record.status,
          };
          weakened.push(row);
          if (wear60Observation === null) wear60Observation = row;
        }
        const endedEvent = monthEvents.find((event) =>
          eventType(event) === 'breakthrough_ended'
            && stringOf(payloadOf(event).breakthroughId) === trackedRecordId
            && stringOf(payloadOf(event).characterId) === trackedCharacterId);
        if (endedEvent !== undefined) {
          const payload = payloadOf(endedEvent);
          const row = {
            monthIndex,
            reason: stringOf(payload.reason),
            endedMonthIndex: numberOf(payload.endedMonthIndex),
            recordStatus: record.status,
            recordEndReason: record.endReason,
            recordEndedMonthIndex: record.endedMonthIndex,
            recordWearMonths: record.wearMonths,
            recordEffectiveTierBonusBP: record.effectiveTierBonusBP,
          };
          ended.push(row);
          if (row.reason === 'aged' && wear120Observation === null) wear120Observation = row;
        }
        if (record.status === 'ended') {
          extraMonthsAfterEnd += 0;
        }
      }
    }
    const postEndAchievements = monthEvents.filter((event) =>
      eventType(event) === 'breakthrough_achieved'
      && stringOf(payloadOf(event).characterId) === trackedCharacterId
      && trackedAchievedMonth !== null && monthIndex > trackedAchievedMonth);
    if (postEndAchievements.length > 0) problems.push(`month ${monthIndex}: tracked character achieved a second breakthrough`);
    monthly.push({
      monthIndex,
      eligibleAtStart,
      achievements: achievementEvents.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      weakened: monthEvents.filter((event) => eventType(event) === 'breakthrough_weakened').map((event) => payloadOf(event)),
      ended: monthEvents.filter((event) => eventType(event) === 'breakthrough_ended').map((event) => payloadOf(event)),
      awakenedCount: state.supernatural.awakened.length,
      trackedRecord: trackedRecordId === null ? null : (() => {
        const record = breakdown.records.find((candidate) => candidate.breakthroughId === trackedRecordId);
        return record === undefined ? null : {
          breakthroughId: record.breakthroughId,
          wearMonths: record.wearMonths,
          status: record.status,
          effectiveTierBonusBP: record.effectiveTierBonusBP,
          endedMonthIndex: record.endedMonthIndex,
          endReason: record.endReason,
        };
      })(),
    });
    if (wear120Observation !== null) {
      if (extraMonthsAfterEnd >= 2) break;
      extraMonthsAfterEnd += 1;
    }
  }
  if (trackedRecordId === null) problems.push('no spirit-awakening achievement observed within budget');
  if (preDecayObservation === null) problems.push('wear 59 pre-decay observation not captured');
  else if (preDecayObservation.effectiveTierBonusBP !== M7_TIER_BONUS_BP) problems.push(`wear 59 effective bonus ${String(preDecayObservation.effectiveTierBonusBP)} != ${M7_TIER_BONUS_BP}`);
  if (wear60Observation === null) problems.push('breakthrough_weakened at wear 60 not observed for the tracked record');
  else if (wear60Observation.wearMonths !== M7_AWAKENED_DECAY_START_MONTHS || wear60Observation.effectiveTierBP !== 0 || wear60Observation.recordEffectiveTierBonusBP !== 0) {
    problems.push(`wear 60 weakened event/record mismatch: ${JSON.stringify(wear60Observation)}`);
  }
  if (wear120Observation === null) problems.push('breakthrough_ended(aged) at wear 120 not observed for the tracked record');
  else if (wear120Observation.reason !== 'aged' || wear120Observation.endedMonthIndex !== wear120Observation.monthIndex
    || wear120Observation.recordStatus !== 'ended' || wear120Observation.recordEndReason !== 'aged') {
    problems.push(`wear 120 ended mismatch: ${JSON.stringify(wear120Observation)}`);
  }
  const finalRecords = listBreakthroughs(state).records;
  const lifetimeOk = finalRecords.length <= M7_MAX_AWAKENED_BEINGS
    && new Set(finalRecords.map((record) => String(record.characterId))).size === finalRecords.length;
  if (!lifetimeOk) problems.push(`final awakened records ${finalRecords.length} violate lifetime/one-per-character bounds`);
  const trackedEnded = trackedRecordId === null ? undefined : finalRecords.find((record) => record.breakthroughId === trackedRecordId);
  if (trackedRecordId !== null && trackedEnded !== undefined && trackedEnded.status === 'active' && wear120Observation !== null) {
    problems.push('tracked record still active after wear 120 ended');
  }
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'spirit-wear-and-same-month',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    candidateIds: [String(candidateA.characterId), String(candidateB.characterId), String(candidateC.characterId)],
    achievements,
    weakened,
    ended,
    monthly: monthly.filter((row) => {
      const achievementsInRow = arrayOf(row.achievements).length;
      const inWindow = trackedAchievedMonth === null
        || numberOf(row.monthIndex) >= trackedAchievedMonth - 1
        || achievementsInRow > 0;
      return inWindow;
    }),
    trackedRecordId,
    trackedCharacterId,
    trackedAchievedMonth,
    preDecayObservation,
    wear60Observation,
    wear120Observation,
    sameMonthTwoCandidates,
    perMonthCapViolations,
    lifetimeOk,
    awakenedCount: finalRecords.length,
    maxEscalationBP,
    maxNonAwakenedEscalationBP,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runBreakthroughDeathEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const settlements = [...base.economy.settlements].sort((left, right) => compareStableIds(left.settlementId, right.settlementId)).slice(0, 4);
  const partners = settlements.map((settlement) => spenderForSettlement(base, settlement.settlementId));
  const creatures = [...base.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId)).slice(0, 4);
  const setupNotes = [
    `four beast_bond pacts staged directly: partners=${partners.join(', ')} (account.spend holders for the first four settlements), patrons=${creatures.map((creature) => creature.creatureId).join(', ')}`,
    'each settlement food account raised +200 (checkpoint mirrored); the four partners are the only eligible breakthrough candidates at month start',
    'once the first achievement month is observed, a post-achievement staged mutation sets sandbox lifespanScaleBp=2500 and pins the awakened partner life stream to first roll <50 while all other living streams are pinned >=9000; the mutated state is re-validated by the strict schema before advancing one death month',
  ];
  const staged = stageState(base, `${seed}:awaken-death`, (draft) => {
    draft.supernatural.pacts = settlements.map((settlement, index) => ({
      pactId: formatSequenceId('pact', draft.supernatural.nextPactSerial + index) as never,
      kind: 'beast_bond' as const,
      patronRef: { kind: 'creature', id: creatures[index]!.creatureId } as never,
      partnerCharacterId: partners[index]! as never,
      settlementId: settlement.settlementId as never,
      titheResourceId: 'food' as never,
      titheAmount: 2,
      startedMonthIndex: draft.clock.monthIndex,
      termMonths: 24,
      breachCount: 0,
      trigger: 'player' as const,
    }));
    draft.supernatural.nextPactSerial += settlements.length;
    for (const settlement of settlements) {
      adjustAccountBalance(draft, settlementAccountId(draft, settlement.settlementId, FOOD_RESOURCE_ID), 200);
    }
  });
  let state = staged;
  const problems: string[] = [];
  const monthly: Record<string, unknown>[] = [];
  const achievements: Record<string, unknown>[] = [];
  let monthsCompleted = 0;
  let firstAchievement: Record<string, unknown> | null = null;
  for (let step = 0; step < monthsBudget; step += 1) {
    const eligibleAtStart = countEligibleBreakthroughCandidates(state);
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const achievementEvents = monthEvents.filter((event) => eventType(event) === 'breakthrough_achieved');
    if (achievementEvents.length > 1) problems.push(`month ${monthIndex}: ${achievementEvents.length} achievements exceed monthly cap`);
    for (const event of achievementEvents) {
      const payload = payloadOf(event);
      const row = {
        monthIndex,
        breakthroughId: stringOf(payload.breakthroughId),
        characterId: stringOf(payload.characterId),
        pathId: stringOf(payload.pathId),
      };
      achievements.push(row);
      if (firstAchievement === null) firstAchievement = row;
    }
    monthly.push({
      monthIndex,
      eligibleAtStart,
      achievements: achievementEvents.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      awakenedCount: state.supernatural.awakened.length,
    });
    if (firstAchievement !== null) break;
  }
  if (firstAchievement === null) {
    problems.push('no beast-bond achievement observed within budget');
  }
  let deathMonth: Record<string, unknown> | null = null;
  if (firstAchievement !== null) {
    const targetCharacterId = stringOf(firstAchievement.characterId);
    const targetBreakthroughId = stringOf(firstAchievement.breakthroughId);
    const targetPactId = (() => {
      const index = partners.indexOf(targetCharacterId);
      if (index < 0) return null;
      return formatSequenceId('pact', staged.supernatural.nextPactSerial - settlements.length + index);
    })();
    const deathStaged = stageState(state, `${seed}:awaken-death-stage`, (draft) => {
      draft.sandbox = { settingsVersion: 1, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP };
      setLifeStreams(draft, { mortalCharacterIds: [targetCharacterId] });
    });
    const outcome = advanceM7Month({ state: deathStaged, archive: nextArchive(deathStaged), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`death month advance rejected: ${outcome.result.status}`);
    } else {
      const monthIndex = outcome.state.clock.monthIndex;
      const monthEvents = outcome.result.events as M7ArchiveEvent[];
      state = outcome.state;
      monthsCompleted += 1;
      const inv = checkInvariantsSafe(state);
      const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
      for (const problem of [...inv, ...caps]) problems.push(`death month ${monthIndex}: ${problem}`);
      const deadCharacter = state.characters.find((character) => String(character.characterId) === targetCharacterId);
      if (deadCharacter?.status !== 'deceased') problems.push(`awakened partner ${targetCharacterId} did not die`);
      const record = listBreakthroughs(state).records.find((candidate) => candidate.breakthroughId === targetBreakthroughId);
      const endedEvent = monthEvents.find((event) =>
        eventType(event) === 'breakthrough_ended'
          && stringOf(payloadOf(event).breakthroughId) === targetBreakthroughId
          && stringOf(payloadOf(event).characterId) === targetCharacterId);
      const endedPayload = endedEvent === undefined ? {} : payloadOf(endedEvent);
      const pactEndedEvent = targetPactId === null ? undefined : monthEvents.find((event) =>
        eventType(event) === 'pact_ended' && stringOf(payloadOf(event).pactId) === targetPactId);
      const pactEndedPayload = pactEndedEvent === undefined ? {} : payloadOf(pactEndedEvent);
      if (endedEvent === undefined) problems.push('death month missing breakthrough_ended for the awakened partner');
      else if (stringOf(endedPayload.reason) !== 'deceased' || numberOf(endedPayload.endedMonthIndex) !== monthIndex) {
        problems.push(`breakthrough_ended payload ${JSON.stringify(endedPayload)} != deceased@${monthIndex}`);
      }
      if (record === undefined) problems.push('awakened record missing after death');
      else {
        if (record.status !== 'ended' || record.endReason !== 'deceased' || record.endedMonthIndex !== monthIndex) {
          problems.push(`awakened record state ${record.status}/${String(record.endReason)}@${String(record.endedMonthIndex)} != ended/deceased@${monthIndex}`);
        }
        if (record.effectiveTierBonusBP !== 0) problems.push('deceased awakened record still has effective bonus');
      }
      if (state.supernatural.awakened.some((candidate) => String(candidate.characterId) === targetCharacterId && candidate.status === 'active')) {
        problems.push('deceased character still has an active awakened record');
      }
      if (targetPactId !== null) {
        if (pactEndedEvent === undefined) problems.push('death month missing pact_ended for the partner');
        else if (stringOf(pactEndedPayload.reason) !== 'partner_died') problems.push(`pact_ended reason ${stringOf(pactEndedPayload.reason)} != partner_died`);
        if (state.supernatural.pacts.some((pact) => pact.pactId === targetPactId)) problems.push('dead partner pact still active');
      }
      const diedEvent = monthEvents.find((event) => eventType(event) === 'character_died');
      if (diedEvent === undefined) problems.push('death month missing character_died');
      deathMonth = {
        monthIndex,
        targetCharacterId,
        targetBreakthroughId,
        targetPactId,
        characterStatus: deadCharacter?.status ?? null,
        recordState: record === undefined ? null : {
          status: record.status,
          endReason: record.endReason,
          endedMonthIndex: record.endedMonthIndex,
          wearMonths: record.wearMonths,
          effectiveTierBonusBP: record.effectiveTierBonusBP,
        },
        events: monthEvents
          .filter((event) => ['character_died', 'breakthrough_ended', 'breakthrough_achieved', 'pact_ended', 'pact_breached'].includes(eventType(event)))
          .map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      };
    }
  }
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  const records = listBreakthroughs(state).records;
  return {
    seed,
    episode: 'beast-bond-died',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    partners,
    achievements,
    monthly,
    deathMonth,
    awakenedCount: records.length,
    lifetimeOk: records.length <= M7_MAX_AWAKENED_BEINGS,
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runBreakthroughLifetimeEpisode(seed: string, monthsBudget: number): Record<string, unknown> {
  const base = createFreshWorld(seed);
  const living = livingCharactersSortedByCharacterId(base);
  const target = living[0]!;
  const endedCharacters = living.slice(1, 6).map((character) => String(character.characterId));
  const setupNotes = [
    `five ended awakened records staged on characters ${endedCharacters.join(', ')} (achievedMonthIndex=0, wearMonths=0, endedMonthIndex=0, endReason=aged) so an awakened lifetime count of 5 precedes the episode`,
    `all 12 knowledge entries staged known with carrier ${String(target.characterId)} (the lowest-characterId living character) so the target is the sole forbidden-insight candidate`,
    'under D39 every creature is staged into a standing-ruin habitat (guard priority over seek_pact), and spend-authority holders are moved out of any remaining no-ruin habitat provinces, so no natural NPC pact can create an unintended beast-bond candidate during the episode',
    'the episode advances until the sixth achievement (forbidden-insight), then advances six further months to confirm the lifetime cap blocks any seventh record',
  ];
  const staged = stageState(base, `${seed}:awaken-lifetime`, (draft) => {
    for (let index = 0; index < endedCharacters.length; index += 1) {
      draft.supernatural.awakened.push({
        breakthroughId: formatSequenceId('breakthrough', draft.supernatural.nextBreakthroughSerial) as never,
        characterId: endedCharacters[index]! as never,
        pathId: PACK.breakthroughPathIds[0]! as never,
        tier: 1,
        achievedMonthIndex: draft.clock.monthIndex,
        wearMonths: 0,
        status: 'ended',
        endedMonthIndex: draft.clock.monthIndex,
        endReason: 'aged',
      });
      draft.supernatural.nextBreakthroughSerial += 1;
    }
    stageKnowledgeKnownWithCarriers(draft, [String(target.characterId)], String(target.characterId));
    setupNotes.push(...stageBreakthroughLifetimeIsolation(draft));
  });
  let state = staged;
  const problems: string[] = [];
  const monthly: Record<string, unknown>[] = [];
  const achievements: Record<string, unknown>[] = [];
  let monthsCompleted = 0;
  let capMonth: number | null = null;
  let monthsAfterCap = 0;
  let achievementsAfterCap = 0;
  for (let step = 0; step < monthsBudget; step += 1) {
    const eligibleAtStart = countEligibleBreakthroughCandidates(state);
    const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (outcome.result.status !== 'applied') {
      problems.push(`advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.status}`);
      break;
    }
    const monthIndex = outcome.state.clock.monthIndex;
    const monthEvents = outcome.result.events as M7ArchiveEvent[];
    state = outcome.state;
    monthsCompleted += 1;
    const inv = checkInvariantsSafe(state);
    const caps = checkM7TotalsAndCaps({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerCountForMonth(state, monthIndex) });
    for (const problem of [...inv, ...caps]) problems.push(`month ${monthIndex}: ${problem}`);
    const achievementEvents = monthEvents.filter((event) => eventType(event) === 'breakthrough_achieved');
    if (achievementEvents.length > 1) problems.push(`month ${monthIndex}: ${achievementEvents.length} achievements exceed monthly cap`);
    for (const event of achievementEvents) {
      const payload = payloadOf(event);
      achievements.push({
        monthIndex,
        breakthroughId: stringOf(payload.breakthroughId),
        characterId: stringOf(payload.characterId),
        pathId: stringOf(payload.pathId),
      });
    }
    const awakenedCount = state.supernatural.awakened.length;
    if (awakenedCount > M7_MAX_AWAKENED_BEINGS) problems.push(`month ${monthIndex}: awakened records ${awakenedCount} exceed lifetime cap ${M7_MAX_AWAKENED_BEINGS}`);
    if (capMonth === null && awakenedCount === M7_MAX_AWAKENED_BEINGS) {
      capMonth = monthIndex;
      if (achievementEvents.length !== 1) problems.push(`cap reached in month ${monthIndex} without exactly one achievement`);
    } else if (capMonth !== null) {
      monthsAfterCap += 1;
      if (achievementEvents.length > 0) achievementsAfterCap += 1;
    }
    monthly.push({
      monthIndex,
      eligibleAtStart,
      achievements: achievementEvents.map((event) => ({ type: eventType(event), payload: payloadOf(event) })),
      awakenedCount,
      afterCap: capMonth !== null && monthIndex > capMonth,
    });
    if (monthsAfterCap >= 6) break;
  }
  if (capMonth === null) problems.push(`awakened lifetime count never reached ${M7_MAX_AWAKENED_BEINGS} within budget`);
  if (achievementsAfterCap > 0) problems.push(`${achievementsAfterCap} achievements leaked after the lifetime cap`);
  const records = listBreakthroughs(state).records;
  const distinctCharacters = new Set(records.map((record) => String(record.characterId))).size;
  if (records.length !== distinctCharacters) problems.push('awakened records violate one-record-per-character');
  const newAchievement = achievements[0] ?? null;
  if (newAchievement === null) problems.push('no sixth achievement observed');
  else if (newAchievement.pathId !== FORBIDDEN_PATH_ID) problems.push(`sixth achievement path ${stringOf(newAchievement.pathId)} != forbidden-insight`);
  if (capMonth !== null && achievements.length !== 1) problems.push(`expected exactly 1 new achievement, got ${achievements.length}`);
  const finalInvariants = checkInvariantsSafe(state);
  for (const problem of finalInvariants) problems.push(`invariant: ${problem}`);
  return {
    seed,
    episode: 'forbidden-insight-lifetime-six',
    evidenceKind: 'staged',
    setupNotes,
    status: problems.length === 0 ? 'completed' : 'failed',
    monthsCompleted,
    monthsBudget,
    achievements,
    capMonth,
    monthsAfterCap,
    achievementsAfterCap,
    lifetimeCount: records.length,
    distinctCharacters,
    records: records.map((record) => ({
      breakthroughId: record.breakthroughId,
      characterId: record.characterId,
      pathId: record.pathId,
      status: record.status,
      achievedMonthIndex: record.achievedMonthIndex,
      endedMonthIndex: record.endedMonthIndex,
      endReason: record.endReason,
      wearMonths: record.wearMonths,
    })),
    monthly: monthly.slice(-8),
    invariantProblems: finalInvariants,
    problems,
    finalStateHash: hashM7WorldState(state),
  };
}

function runBreakthroughScenario(seeds: readonly string[], monthsBudget: number): {
  seedReports: Record<string, unknown>[];
  seedShapes: M7ScenarioSeedShape[];
  gate: M7GateResult;
  invariantProblems: string[];
  selectionLog: Record<string, unknown>;
} {
  const invariantProblems: string[] = [];
  const seedReports: Record<string, unknown>[] = [];
  const allEpisodes: Record<string, unknown>[] = [];
  const roles = ['spirit-wear-and-same-month', 'beast-bond-died', 'forbidden-insight-lifetime-six'] as const;
  for (const [index, seed] of seeds.entries()) {
    const role = roles[index % roles.length]!;
    let episode: Record<string, unknown>;
    if (role === 'spirit-wear-and-same-month') episode = runBreakthroughWearEpisode(seed, monthsBudget);
    else if (role === 'beast-bond-died') episode = runBreakthroughDeathEpisode(seed, monthsBudget);
    else episode = runBreakthroughLifetimeEpisode(seed, monthsBudget);
    const seedProblems: string[] = [];
    for (const problem of arrayOf(episode.problems).map((entry) => String(entry))) seedProblems.push(`${stringOf(episode.episode)}: ${problem}`);
    for (const problem of arrayOf(episode.invariantProblems).map((entry) => String(entry))) seedProblems.push(`${stringOf(episode.episode)}: ${problem}`);
    const monthsUsed = numberOf(episode.monthsCompleted);
    if (monthsUsed > monthsBudget) seedProblems.push(`monthsUsed ${monthsUsed} exceeds ${monthsBudget}`);
    invariantProblems.push(...seedProblems.map((problem) => `${seed}: ${problem}`));
    const seedReport: Record<string, unknown> = {
      seed,
      evidenceKind: 'staged',
      role,
      status: seedProblems.length === 0 ? 'completed' : 'failed',
      monthsUsed,
      monthsBudget,
      episodes: [episode],
      invariantProblems: seedProblems,
      finalStateHash: stringOf(episode.finalStateHash),
      episodeFinalStateHashes: [stringOf(episode.finalStateHash)],
    };
    seedReports.push(seedReport);
    allEpisodes.push(episode);
  }
  const wearEpisode = allEpisodes.find((episode) => episode.episode === 'spirit-wear-and-same-month') ?? null;
  const deathEpisode = allEpisodes.find((episode) => episode.episode === 'beast-bond-died') ?? null;
  const lifetimeEpisode = allEpisodes.find((episode) => episode.episode === 'forbidden-insight-lifetime-six') ?? null;
  const allAchievements = allEpisodes.flatMap((episode) => arrayOf(episode.achievements).map(recordOf));
  const pathsSeen = [...new Set(allAchievements.map((row) => stringOf(row.pathId)))].sort();
  const perMonthCapViolations = allEpisodes.reduce((sum, episode) => sum + numberOf(episode.perMonthCapViolations), 0);
  const monthlyWithMoreThanOneAchievement = allEpisodes.flatMap((episode) => arrayOf(episode.monthly).map(recordOf))
    .filter((row) => arrayOf(row.achievements).length > 1).length;
  const maxEscalation = Math.max(
    ...allEpisodes.map((episode) => numberOf(episode.maxEscalationBP)),
    ...allEpisodes.map((episode) => numberOf(recordOf(recordOf(episode.tierObservations).month0Escalation).totalBP)),
  );
  const maxNonAwakened = Math.max(0, ...allEpisodes.map((episode) => numberOf(episode.maxNonAwakenedEscalationBP)));
  const checks: M7GateCheck[] = [
    {
      id: 'seeds-completed-without-invariant-violations',
      ok: seedReports.length > 0 && seedReports.every((seed) => seed.status === 'completed') && invariantProblems.length === 0,
      detail: `${seedReports.filter((seed) => seed.status === 'completed').length}/${seedReports.length} seeds clean`,
    },
    {
      id: 'three-paths-positive',
      ok: pathsSeen.includes(SPIRIT_PATH_ID) && pathsSeen.includes(BEAST_PATH_ID) && pathsSeen.includes(FORBIDDEN_PATH_ID),
      detail: `paths achieved: ${pathsSeen.join(', ') || 'none'} across ${allAchievements.length} achievements`,
    },
    {
      id: 'wear-60-and-120',
      ok: wearEpisode !== null && wearEpisode.status === 'completed'
        && wearEpisode.preDecayObservation !== null
        && recordOf(wearEpisode.preDecayObservation).effectiveTierBonusBP === M7_TIER_BONUS_BP
        && wearEpisode.wear60Observation !== null
        && recordOf(wearEpisode.wear60Observation).wearMonths === M7_AWAKENED_DECAY_START_MONTHS
        && recordOf(wearEpisode.wear60Observation).effectiveTierBP === 0
        && wearEpisode.wear120Observation !== null
        && recordOf(wearEpisode.wear120Observation).reason === 'aged'
        && recordOf(wearEpisode.wear120Observation).recordStatus === 'ended',
      detail: wearEpisode === null ? 'missing wear episode'
        : `wear59 effective=${String(recordOf(wearEpisode.preDecayObservation).effectiveTierBonusBP)}, wear60=${String(recordOf(wearEpisode.wear60Observation).effectiveTierBP)}, wear120=${String(recordOf(wearEpisode.wear120Observation).reason)}`,
    },
    {
      id: 'death-month-deceased-ending',
      ok: deathEpisode !== null && deathEpisode.status === 'completed'
        && deathEpisode.deathMonth !== null
        && recordOf(deathEpisode.deathMonth).recordState !== null
        && recordOf(recordOf(deathEpisode.deathMonth).recordState).endReason === 'deceased'
        && recordOf(recordOf(deathEpisode.deathMonth).recordState).status === 'ended'
        && recordOf(recordOf(deathEpisode.deathMonth).recordState).effectiveTierBonusBP === 0,
      detail: deathEpisode === null ? 'missing death episode' : `deathMonth=${JSON.stringify(deathEpisode.deathMonth)}`,
    },
    {
      id: 'lifetime-six-and-no-seventh',
      ok: lifetimeEpisode !== null && lifetimeEpisode.status === 'completed'
        && numberOf(lifetimeEpisode.lifetimeCount) === M7_MAX_AWAKENED_BEINGS
        && numberOf(lifetimeEpisode.achievementsAfterCap) === 0
        && numberOf(lifetimeEpisode.monthsAfterCap) >= 6
        && numberOf(lifetimeEpisode.distinctCharacters) === M7_MAX_AWAKENED_BEINGS,
      detail: lifetimeEpisode === null ? 'missing lifetime episode'
        : `lifetimeCount=${String(lifetimeEpisode.lifetimeCount)}, monthsAfterCap=${String(lifetimeEpisode.monthsAfterCap)}, achievementsAfterCap=${String(lifetimeEpisode.achievementsAfterCap)}`,
    },
    {
      id: 'same-month-two-candidates-only-one-achievement',
      ok: wearEpisode !== null && wearEpisode.sameMonthTwoCandidates !== null
        && recordOf(wearEpisode.sameMonthTwoCandidates).ok === true
        && numberOf(recordOf(wearEpisode.sameMonthTwoCandidates).eligibleAtStart) >= 2
        && numberOf(recordOf(wearEpisode.sameMonthTwoCandidates).achievementsInMonth) === 1,
      detail: wearEpisode === null ? 'missing wear episode' : JSON.stringify(wearEpisode.sameMonthTwoCandidates),
    },
    {
      id: 'monthly-breakthrough-cap-one',
      ok: perMonthCapViolations === 0 && monthlyWithMoreThanOneAchievement === 0,
      detail: `perMonthCapViolations=${perMonthCapViolations}, monthsWithMoreThanOneAchievement=${monthlyWithMoreThanOneAchievement}`,
    },
    {
      id: 'escalation-within-bounds',
      ok: maxEscalation <= M7_ESCALATION_CAP_BP && maxNonAwakened <= M7_NON_AWAKENED_CAP_BP,
      detail: `max escalationTotalBP ${maxEscalation} <= ${M7_ESCALATION_CAP_BP}, max non-awakened ${maxNonAwakened} <= ${M7_NON_AWAKENED_CAP_BP}`,
    },
    {
      id: 'breakthrough-time-budget',
      ok: seedReports.every((seed) => numberOf(seed.monthsUsed) <= numberOf(seed.monthsBudget)),
      detail: seedReports.map((seed) => `${String(seed.seed)}:${String(seed.monthsUsed)}/${String(seed.monthsBudget)}`).join(', '),
    },
  ];
  const gate: M7GateResult = {
    gate: SCENARIO_GATE.breakthrough,
    status: checks.every((check) => check.ok) ? 'passed' : 'failed',
    checks,
  };
  return {
    seedReports,
    seedShapes: seedReports as unknown as M7ScenarioSeedShape[],
    gate,
    invariantProblems,
    selectionLog: {
      roles,
      seedRoles: seedReports.map((seed) => ({ seed: seed.seed, role: seed.role })),
      wearEpisodeCandidates: 'two lowest-id living characters hold the two insight artifacts; third lowest-id character is the sole knowledge-12 carrier',
      deathEpisodeFixture: 'four beast_bond pacts with the first four settlement spenders; post-achievement sandbox/short-lifespan staging kills only the awakened partner next month',
      lifetimeEpisodeFixture: 'five ended awakened records pre-staged so the sixth (forbidden-insight) fills the lifetime cap of 6',
      offspringAwakenedInheritance: 'not inducible in the scenario; M7 awakened records are append-only from breakthrough_monthly and never copied by succession/birth, and I-09/I-10 plus I-16 are enforced by the strict schema each month',
    },
  };
}

// ---------------------------------------------------------------------------
// Report assembly
// ---------------------------------------------------------------------------

interface ScenarioBuildResult {
  readonly gate: M7GateResult;
  readonly seedShapes: readonly M7ScenarioSeedShape[];
  readonly seedReports: readonly Record<string, unknown>[];
  readonly invariantProblems: readonly string[];
  readonly selectionLog: Record<string, unknown>;
  readonly extra: Record<string, unknown>;
  readonly peak: PeakMemory;
}

function buildNaturalScenario(seeds: readonly string[], months: number): ScenarioBuildResult {
  const seedReports: Record<string, unknown>[] = [];
  const summaries: M7EmergenceSeedSummary[] = [];
  let peak: PeakMemory = snapshotPeak();
  let monthsCompletedAll = 0;
  let wallRuntimeMs = 0;
  for (const seed of seeds) {
    const run = runNaturalEmergenceSeed(seed, months);
    seedReports.push(run.report);
    summaries.push(run.summary);
    peak = peakMemory(peak, run.peak);
    monthsCompletedAll += numberOf(run.report.monthsCompleted);
    wallRuntimeMs += numberOf(run.report.runtimeMs);
  }
  const gate = evaluateM7EmergenceGate({ seeds: summaries }).gate;
  const invariantProblems = summaries.flatMap((summary) => summary.invariantProblems.map((problem) => `${summary.seed}: ${problem}`));
  const distribution = {
    seeds: summaries.length,
    monthsPerSeed: months,
    totals: {
      creatureGoalChanged: summaries.reduce((sum, seed) => sum + seed.signals.creatureGoalChanges, 0),
      creatureEncounterResolved: summaries.reduce((sum, seed) => sum + seed.signals.creatureEncounterResolved, 0),
      npcPactFormed: summaries.reduce((sum, seed) => sum + seed.signals.npcPactFormed, 0),
      awakenedCount: summaries.reduce((sum, seed) => sum + seed.signals.awakenedCount, 0),
    },
    minMax: {
      maxEscalationBP: { min: Math.min(...summaries.map((seed) => seed.signals.maxEscalationBP), 0), max: Math.max(...summaries.map((seed) => seed.signals.maxEscalationBP), 0) },
      awakenedCount: { min: Math.min(...summaries.map((seed) => seed.signals.awakenedCount), 0), max: Math.max(...summaries.map((seed) => seed.signals.awakenedCount), 0) },
      maxEventsPerMonth: { min: Math.min(...summaries.map((seed) => seed.signals.maxEventsPerMonth), 0), max: Math.max(...summaries.map((seed) => seed.signals.maxEventsPerMonth), 0) },
      maxLedgerEntriesPerMonth: { min: Math.min(...summaries.map((seed) => seed.signals.maxLedgerEntriesPerMonth), 0), max: Math.max(...summaries.map((seed) => seed.signals.maxLedgerEntriesPerMonth), 0) },
    },
    perSeed: summaries.map((seed) => ({ seed: seed.seed, finalStateHash: seed.finalStateHash, signals: seed.signals })),
    gateSeeds: [...M7_PROTOCOL_SEEDS.naturalGateSeeds],
  };
  const eventDistribution = {
    ruinExplored: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).ruinExplored), 0),
    artifactRecorded: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).artifactRecorded), 0),
    artifactDestroyed: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).artifactDestroyed), 0),
    creatureGoalChanged: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).creatureGoalChanged), 0),
    creatureEncounterResolved: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).creatureEncounterResolved), 0),
    creatureDied: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).creatureDied), 0),
    pactFormed: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).pactFormed), 0),
    pactFormedNpc: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).pactFormedNpc), 0),
    pactTitheShortfall: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).pactTitheShortfall), 0),
    pactBreached: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).pactBreached), 0),
    pactEnded: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).pactEnded), 0),
    realmTrialResolved: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).realmTrialResolved), 0),
    breakthroughAchieved: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).breakthroughAchieved), 0),
    breakthroughWeakened: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).breakthroughWeakened), 0),
    breakthroughEnded: seedReports.reduce((sum, report) => sum + numberOf(recordOf(report.signals).breakthroughEnded), 0),
  };
  return {
    gate,
    seedShapes: summaries.map((summary) => ({
      seed: summary.seed,
      evidenceKind: 'natural' as const,
      status: summary.status,
      invariantProblems: summary.invariantProblems,
      finalStateHash: summary.finalStateHash,
    })),
    seedReports,
    invariantProblems,
    selectionLog: {
      evidenceKind: 'natural',
      seedsFrozen: true,
      months,
      gateSeeds: [...M7_PROTOCOL_SEEDS.naturalGateSeeds],
      distributionSeeds: [...M7_PROTOCOL_SEEDS.naturalEmergence],
      frozenIn: 'docs/M7_TEST_PLAN.md fixed-seed scenario protocol (S-A)',
    },
    extra: {
      distribution,
      eventDistribution,
      totals: { monthsCompleted: monthsCompletedAll, wallRuntimeMs },
      durationBudget: { protocolMonths: M7_PROTOCOL_MONTHS.naturalEmergence, budgetMinutes: 30 },
    },
    peak,
  };
}

function buildStagedScenario(
  scenario: Exclude<M7ScenarioName, 'natural-emergence'>,
  seeds: readonly string[],
  months: number,
): ScenarioBuildResult {
  const started = performance.now();
  const built = scenario === 'ruins' ? runRuinsScenario(seeds, months)
    : scenario === 'pact' ? runPactScenario(seeds, months)
      : scenario === 'realm' ? runRealmScenario(seeds, months)
        : runBreakthroughScenario(seeds, months);
  const peak = snapshotPeak();
  return {
    gate: built.gate,
    seedShapes: built.seedShapes,
    seedReports: built.seedReports,
    invariantProblems: built.invariantProblems,
    selectionLog: built.selectionLog,
    extra: {
      scenarioSummary: {
        seeds: seeds.length,
        monthsBudget: months,
        wallRuntimeMs: performance.now() - started,
      },
    },
    peak,
  };
}

function measureRepositoryState(repositoryRoot: string): Record<string, unknown> {
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repositoryRoot, encoding: 'utf8' }).trim();
    const dirtyRaw = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: repositoryRoot, encoding: 'utf8' });
    const dirtyFiles = dirtyRaw.split(/\r?\n/).filter((line) => line.trim().length > 0);
    return { commit, dirty: dirtyFiles.length > 0, dirtyFileCount: dirtyFiles.length, source: 'git' };
  } catch {
    return { commit: null, dirty: null, dirtyFileCount: null, source: 'unavailable' };
  }
}

function repositoryRootOfTool(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

function buildScenarioReport(input: {
  readonly scenario: M7ScenarioName;
  readonly seeds: readonly string[];
  readonly months: number;
  readonly command: string;
  readonly repositoryRoot: string;
}): M7ScenarioReportShape {
  const expectedSeeds = input.scenario === 'natural-emergence'
    ? M7_PROTOCOL_SEEDS.naturalEmergence
    : M7_PROTOCOL_SEEDS[input.scenario];
  const expectedMonths = input.scenario === 'natural-emergence'
    ? M7_PROTOCOL_MONTHS.naturalEmergence
    : M7_PROTOCOL_MONTHS[input.scenario];
  const protocol = buildProtocolStamp({
    seeds: input.seeds,
    expectedSeeds,
    months: input.months,
    expectedMonths,
  });
  const startedAt = performance.now();
  const built = input.scenario === 'natural-emergence'
    ? buildNaturalScenario(input.seeds, input.months)
    : buildStagedScenario(input.scenario, input.seeds, input.months);
  const wallRuntimeMs = performance.now() - startedAt;
  const invariantProblems = [...built.invariantProblems];
  const gate = built.gate;
  const status: 'passed' | 'failed' = protocol.protocolCompliant && gate.status === 'passed' && invariantProblems.length === 0
    ? 'passed'
    : 'failed';
  const memory = memorySnapshot();
  const metadata = {
    command: input.command,
    wallRuntimeMs,
    measuredHead: measureRepositoryState(input.repositoryRoot),
    versions: {
      engineVersion: M7_ENGINE_VERSION,
      schemaVersion: M7_SCHEMA_VERSION,
      eventFormatVersion: M7_EVENT_FORMAT_VERSION,
      contentPackVersion: M7_CONTENT_PACK_VERSION,
      contentHash: PACK.contentHash,
    },
    runtime: runtimeDetails(),
    memory: {
      peak: built.peak,
      end: {
        heapUsedBytes: memory.heapUsedBytes,
        rssBytes: memory.rssBytes,
      },
    },
    invariantsCheckedPerMonth: 'checkM7WorldInvariants (strict schema + I-01..I-16) and checkM7TotalsAndCaps (currency 144, conservation 6000, month event cap, ledger caps, event format 7)',
  };
  const report: Record<string, unknown> = {
    schemaVersion: 'm7-scenario-report@1',
    id: SCENARIO_ID[input.scenario],
    scenario: input.scenario,
    evidenceKind: M7_SCENARIO_EVIDENCE_KIND[input.scenario],
    status,
    protocol,
    gate,
    selectionLog: built.selectionLog,
    invariantProblems,
    seeds: built.seedShapes,
    seedReports: built.seedReports,
    metadata,
    ...built.extra,
  };
  return report as unknown as M7ScenarioReportShape;
}

export function runM7ScenarioReport(options: {
  readonly scenario: M7ScenarioName | 'all';
  readonly seeds?: readonly string[];
  readonly months?: number;
  readonly command?: string;
}): M7ScenarioReportResultShape[] {
  const scenarios: readonly M7ScenarioName[] = options.scenario === 'all' ? M7_SCENARIO_NAMES : [options.scenario];
  const repositoryRoot = repositoryRootOfTool();
  const results: M7ScenarioReportResultShape[] = [];
  for (const scenario of scenarios) {
    const protocolSeeds = scenario === 'natural-emergence'
      ? M7_PROTOCOL_SEEDS.naturalEmergence
      : M7_PROTOCOL_SEEDS[scenario];
    const protocolMonths = scenario === 'natural-emergence'
      ? M7_PROTOCOL_MONTHS.naturalEmergence
      : M7_PROTOCOL_MONTHS[scenario];
    const seeds = options.seeds !== undefined && options.seeds.length > 0 ? options.seeds : protocolSeeds;
    const months = options.months ?? protocolMonths;
    const defaultCommand = `npm run report:m7:scenarios -- --scenario ${scenario}`
      + (options.seeds !== undefined && options.seeds.length > 0 ? ` --seeds ${options.seeds.join(',')}` : '')
      + (options.months !== undefined ? ` --months ${options.months}` : '');
    const report = buildScenarioReport({
      scenario,
      seeds,
      months,
      command: options.command ?? defaultCommand,
      repositoryRoot,
    });
    results.push({ scenario, report });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Markdown rendering and CLI
// ---------------------------------------------------------------------------

export function renderScenarioMarkdown(input: unknown): string {
  const report = recordOf(input);
  const scenario = stringOf(report.scenario);
  const lines: string[] = [];
  lines.push(`# M7 scenario report — ${scenario}`);
  lines.push('');
  lines.push(`- Report id: \`${stringOf(report.id)}\``);
  lines.push(`- Evidence kind: \`${stringOf(report.evidenceKind)}\``);
  lines.push(`- Status: \`${stringOf(report.status)}\``);
  const protocol = recordOf(report.protocol);
  lines.push(`- Protocol compliant: \`${String(boolOf(protocol.protocolCompliant))}\` (seedsFrozen=\`${String(boolOf(protocol.seedsFrozen))}\`, months=\`${numberOf(protocol.months)}/${numberOf(protocol.expectedMonths)}\`)`);
  lines.push(`- Protocol seeds: ${arrayOf(protocol.seeds).map((seed) => `\`${String(seed)}\``).join(', ') || '(none)'}`);
  const metadata = recordOf(report.metadata);
  const head = recordOf(metadata.measuredHead);
  lines.push(`- Measured head: \`${String(head.commit ?? 'unavailable')}\` (dirty=\`${String(head.dirty)}\`)`);
  lines.push(`- Wall runtime: ${Math.round(numberOf(metadata.wallRuntimeMs))} ms`);
  const runtime = recordOf(metadata.runtime);
  const memory = recordOf(metadata.memory);
  const memoryPeak = recordOf(memory.peak);
  const memoryEnd = recordOf(memory.end);
  lines.push(`- Host/runtime: node=\`${stringOf(runtime.node)}\` platform=\`${stringOf(runtime.platform)}\` arch=\`${stringOf(runtime.architecture)}\` os=\`${stringOf(runtime.osRelease)}\` host=\`${stringOf(runtime.hostname)}\` cpu=\`${stringOf(runtime.cpuModel)}\` x${numberOf(runtime.logicalCpuCount)} totalMemoryBytes=${numberOf(runtime.totalMemoryBytes)}`);
  lines.push(`- Memory (heapUsedBytes): peak=${numberOf(memoryPeak.heapUsedBytes)} end=${numberOf(memoryEnd.heapUsedBytes)}; rss peak=${numberOf(memoryPeak.rssBytes)}`);
  lines.push(`- CI: ${process.env.CI !== undefined && process.env.CI !== '' ? `yes (\`${process.env.CI}\`)` : 'no (`CI` env unset; local run)'}`);
  lines.push('');
  const gate = recordOf(report.gate);
  lines.push(`## Gate ${stringOf(gate.gate)} — ${stringOf(gate.status)}`);
  lines.push('');
  lines.push('| Check | OK | Detail |');
  lines.push('| --- | --- | --- |');
  for (const check of arrayOf(gate.checks).map(recordOf)) {
    lines.push(`| \`${stringOf(check.id)}\` | ${check.ok === true ? 'yes' : 'no'} | ${stringOf(check.detail).replace(/\|/g, '\\|')} |`);
  }
  lines.push('');
  const invariantProblems = arrayOf(report.invariantProblems).map((entry) => String(entry));
  lines.push('## Invariant problems');
  lines.push('');
  if (invariantProblems.length === 0) {
    lines.push('None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).');
  } else {
    for (const problem of invariantProblems) lines.push(`- ${problem}`);
  }
  lines.push('');
  lines.push('## Seeds');
  lines.push('');
  for (const seed of arrayOf(report.seeds).map(recordOf)) {
    const details = recordOf(seed);
    lines.push(`- \`${stringOf(details.seed)}\` — ${stringOf(details.evidenceKind)} / ${stringOf(details.status)}${typeof details.monthsCompleted === 'number' ? `, months=${String(details.monthsCompleted)}` : ''}${typeof details.monthsUsed === 'number' ? `, monthsUsed=${String(details.monthsUsed)}` : ''}`);
  }
  const selectionLog = recordOf(report.selectionLog);
  if (Object.keys(selectionLog).length > 0) {
    lines.push('');
    lines.push('## Seed selection log');
    lines.push('');
    lines.push('```json');
    lines.push(JSON.stringify(selectionLog, null, 2));
    lines.push('```');
  }
  const distribution = recordOf(report.distribution);
  if (Object.keys(distribution).length > 0) {
    lines.push('');
    lines.push('## Distribution');
    lines.push('');
    lines.push('```json');
    lines.push(JSON.stringify({
      totals: distribution.totals,
      minMax: distribution.minMax,
      eventDistribution: report.eventDistribution,
    }, null, 2));
    lines.push('```');
  }
  const durationBudget = recordOf(report.durationBudget);
  if (Object.keys(durationBudget).length > 0) {
    lines.push('');
    lines.push(`Duration budget: protocol ${numberOf(durationBudget.protocolMonths)} months, ${numberOf(durationBudget.budgetMinutes)} min.`);
  }
  const seedRoles = arrayOf(report.seedRoles).map(recordOf);
  if (seedRoles.length > 0) {
    lines.push('');
    lines.push('## Seed roles');
    lines.push('');
    for (const role of seedRoles) {
      lines.push(`- ${stringOf(role.seed)}: staging=\`${stringOf(role.staging)}\`, evidenceKind=\`${stringOf(role.evidenceKind)}\`, path=\`${stringOf(role.playerOrNpc)}\``);
    }
  }
  if (typeof report.disclosure === 'string' && report.disclosure.length > 0) {
    lines.push('');
    lines.push(`- Disclosure: ${report.disclosure}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function helpText(): string {
  return [
    'M7 fixed-seed scenario report (design §1.2/§10, M7_TEST_PLAN.md 固定种子场景协议)',
    '',
    'Usage:',
    '  npm run report:m7:scenarios -- --scenario <name> [--seeds <csv>] [--months <n>] [--output <dir>]',
    '  npm run report:m7:scenarios -- --help',
    '',
    'Options:',
    '  --scenario <name>   natural-emergence | ruins | pact | realm | breakthrough | all (default: all)',
    '  --seeds <csv>       override the frozen protocol seeds (stamps seedsFrozen=false and status failed)',
    '  --months <n>        override the protocol month budget (stamps monthsMatchProtocol=false and status failed)',
    '  --output <dir>      output root; default artifacts/m7-scenarios (writes <dir>/<scenario>/report.json|report.md)',
    '  --help              show this help',
    '',
    'Protocol:',
    '  natural-emergence: seeds m7-campaign-1..5 x 120 months, gate seeds 1..3 (M7-AC-05)',
    '  ruins:             seeds m7-ruin-1..3, <=24 months (four outcomes, 120-month collapse, 7th exploration reject)',
    '  pact:              seeds m7-pact-1..3, <=36 months (fulfilled, shortfall->3 breaches->broken, break_pact + partner_died)',
    '  realm:             seeds m7-realm-1..3, <=24 months (blessing once, trapped reject, 12-month timeout, 3-fail ejected)',
    '  breakthrough:      seeds m7-awaken-1..3, <=132 months (three paths, wear 60/120, deceased, lifetime <=6, same-month cap)',
  ].join('\n');
}

function parseCliArgs(argv: readonly string[]): {
  readonly help: boolean;
  readonly scenario: M7ScenarioName | 'all';
  readonly seeds?: readonly string[];
  readonly months?: number;
  readonly output?: string;
} {
  let help = false;
  let scenario: M7ScenarioName | 'all' = 'all';
  let seeds: string[] | undefined;
  let months: number | undefined;
  let output: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--scenario') {
      const value = argv[++index] ?? '';
      if (value !== 'all' && !(M7_SCENARIO_NAMES as readonly string[]).includes(value)) {
        throw new Error(`Unknown scenario: ${value}`);
      }
      scenario = value as M7ScenarioName | 'all';
    } else if (arg === '--seeds') {
      const value = argv[++index] ?? '';
      seeds = value.split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0);
    } else if (arg === '--months') {
      const value = Number(argv[++index] ?? '');
      if (!Number.isInteger(value) || value < 1) throw new Error(`Invalid --months value: ${String(argv[index])}`);
      months = value;
    } else if (arg === '--output') {
      output = argv[++index] ?? '';
    } else if (arg.trim().length > 0) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { help, scenario, seeds, months, output };
}

function main(): void {
  const argv = process.argv.slice(2);
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const outputRoot = parsed.output !== undefined && parsed.output.length > 0
    ? path.resolve(parsed.output)
    : path.join(repositoryRootOfTool(), 'artifacts', 'm7-scenarios');
  const command = `npm run report:m7:scenarios -- ${argv.join(' ')}`.trimEnd();
  const results = runM7ScenarioReport({
    scenario: parsed.scenario,
    seeds: parsed.seeds,
    months: parsed.months,
    command,
  });
  for (const result of results) {
    const scenarioDir = path.join(outputRoot, result.scenario);
    mkdirSync(scenarioDir, { recursive: true });
    const jsonBody = `${JSON.stringify(result.report, null, 2)}\n`;
    writeFileSync(path.join(scenarioDir, 'report.json'), jsonBody, 'utf8');
    writeFileSync(path.join(scenarioDir, 'report.md'), `${renderScenarioMarkdown(result.report)}\n`, 'utf8');
    process.stdout.write(`${result.scenario}: status=${result.report.status} gate=${result.report.gate.status} report=${path.join(scenarioDir, 'report.json')} (${Buffer.byteLength(jsonBody, 'utf8')} bytes)\n`);
  }
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
