/**
 * M6 fixed-seed scenario report tool (M6-C12, design §3.5, §11, test plan
 * "fixed-seed scenario protocol" S-A..S-D, M6-T-19..22).
 *
 * Runs four scenarios through the real M6 engine:
 *   S-A emergence (natural, m6-campaign-1/2/3, 120 months, advance only)
 *   S-B war       (staged,   m6-war-1/2/3, war must end within <=24 months)
 *   S-C knowledge (natural short-lifespan m6-short-1/2/3 + staged loss m6-know-1/2/3)
 *   S-D village   (player path m6-campaign-1 + staged NPC fixture m6-found-1)
 *
 * Every month asserts I-01..I-12 plus the currency/population/event/ledger
 * caps; any failure marks the seed and the report `failed` (never a valid
 * collapse). Natural and staged evidence are labelled separately and frozen
 * protocol seeds are stamped in every report. Reports are written as JSON and
 * Markdown to `artifacts/m6-scenarios/<scenario>/`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareStableIds, formatSequenceId } from '../src/simulation/core/ids';
import { m6Content, M6_CONTENT_HASH } from '../src/simulation/core/m6Content';
import { advanceM6Month } from '../src/simulation/core/m6Engine';
import { hashM6WorldState } from '../src/simulation/core/m6State';
import { RngStreams } from '../src/simulation/core/rng';
import {
  M6_CONTENT_PACK_VERSION,
  M6_ENGINE_VERSION,
  M6_EVENT_TYPES,
  M6_WAR_EXHAUSTION_MONTHS,
  type M6ArchiveEvent,
  type M6WorldState,
} from '../src/simulation/core/m6Types';
import {
  applyScenarioCommand,
  buildProtocolStamp,
  buildWarMonthEntries,
  checkM6MonthInvariants,
  createM6ContentRegistry,
  createM6World,
  driveM6Months,
  evaluateEmergenceGate,
  evaluateKnowledgeGate,
  evaluateVillageGate,
  evaluateWarGate,
  extractResearchStarts,
  extractScenarioSignals,
  m6NextArchive,
  reconcileWarMonthEntry,
  reconcileWarPopulation,
  runtimeDetails,
  stageM6State,
  stageNpcWarState,
  summarizeM6Latency,
  totalCurrency,
  totalPopulation,
  traceKnowledgeInventions,
  validateScenarioReport,
  warSupplyCost,
  M6_PROTOCOL_MONTHS,
  M6_PROTOCOL_SEEDS,
  M6_SCENARIO_EVIDENCE_KIND,
  M6_SCENARIO_NAMES,
  type M6EvidenceKind,
  type M6GateResult,
  type M6KnowledgeLossBonusEvidence,
  type M6KnowledgeSeedSummary,
  type M6LedgerLite,
  type M6ScenarioName,
  type M6SignalSummary,
  type M6VillageFinding,
  type M6VillageSeedSummary,
  type M6WarEndedEntry,
  type M6WarEndedLite,
  type M6WarPopulationReconciliation,
  type M6WarReconciliationRow,
  type M6WarSeedSummary,
  type M6WarStateLite,
} from './m6-harness';
import { measureJsonUtf8Bytes, memorySnapshot } from './m6-harness';

const S1 = 'shinobi-m3:settlement-s1';
const BLUEPRINT_GRANARY = 'shinobi-m6:blueprint-granary';
const BLUEPRINT_WORKSHOP = 'shinobi-m6:blueprint-workshop';
const BLUEPRINT_ACADEMY = 'shinobi-m6:blueprint-academy';
const BLUEPRINT_ARCHIVE = 'shinobi-m6:blueprint-archive';
const KNOWLEDGE_05 = 'shinobi-m6:knowledge-05';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);
const FOOD = 'shinobi-m3:resource-food';
const MATERIALS = 'shinobi-m3:resource-materials';
const CURRENCY = 'shinobi-m3:resource-currency';
const TARGET_VILLAGE_PROVINCE = 'shinobi-m1:location-river-crossing';
const PLAYER_RULING_CLAN = 'shinobi-m3:clan-s1-s3';
const S1_PROVINCE = 'shinobi-m1:location-hidden-leaf';
const FAR_PROVINCE = 'shinobi-m3:province-p7';

type Registry = ReturnType<typeof createM6ContentRegistry>;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

function uniqSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareStableIds);
}

function eventPayload(event: M6ArchiveEvent): Record<string, unknown> {
  const payload = (event as { payload?: unknown }).payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function numberField(payload: Record<string, unknown>, key: string): number {
  const value = payload[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function stringField(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function ledgerLites(entries: readonly M6WorldState['economy']['ledger'][number][]): M6LedgerLite[] {
  return entries.map((entry) => ({
    monthIndex: entry.monthIndex,
    accountId: entry.accountId,
    resourceId: entry.resourceId,
    delta: entry.delta,
    reason: entry.reason,
  }));
}

function warStateLites(state: M6WorldState): M6WarStateLite[] {
  return state.civics.wars.map((war) => ({
    warId: war.warId,
    aggressorNationId: war.aggressorNationId,
    defenderNationId: war.defenderNationId,
    score: war.score,
    cost: { ...war.cost },
  }));
}

function capitalAccountIdsFor(state: M6WorldState): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const nation of state.civics.nations) {
    out[nation.nationId] = state.economy.accounts
      .filter((account) => account.kind === 'settlement' && account.settlementId === nation.capitalSettlementId)
      .map((account) => account.accountId);
  }
  return out;
}

function productionForAccount(state: M6WorldState, monthIndex: number, settlementId: string, resourceId: string): number {
  const accountIds = state.economy.accounts
    .filter((account) => account.kind === 'settlement' && account.settlementId === settlementId && account.resourceId === resourceId)
    .map((account) => account.accountId);
  return state.economy.ledger
    .filter((entry) => entry.monthIndex === monthIndex && entry.reason === 'production' && accountIds.includes(entry.accountId))
    .reduce((sum, entry) => sum + entry.delta, 0);
}

function stateSummary(state: M6WorldState): Record<string, number> {
  return {
    living: state.characters.filter((character) => character.status === 'living').length,
    characterRecords: state.characters.length,
    settlements: state.economy.settlements.length,
    offices: state.politics.offices.length,
    nations: state.civics.nations.length,
    institutions: state.civics.institutions.length,
    villages: state.civics.villages.length,
    knowledgeKnown: state.civics.knowledge.filter((entry) => entry.status === 'known').length,
    knowledgeLost: state.civics.knowledge.filter((entry) => entry.status === 'lost').length,
    research: state.civics.research.length,
    warsOpen: state.civics.wars.length,
    truces: state.civics.truces.length,
    currencyTotal: totalCurrency(state),
    totalPopulation: totalPopulation(state),
    casualtiesTotal: state.civics.casualtiesTotal,
  };
}

// ---------------------------------------------------------------------------
// Common seed result builder
// ---------------------------------------------------------------------------

interface CommonSeedResult {
  readonly seed: string;
  readonly evidenceKind: M6EvidenceKind;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
  readonly earlyStop: boolean;
  readonly status: 'completed' | 'failed';
  readonly failure: string | null;
  readonly rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null;
  readonly worldId: string;
  readonly finalStateHash: string | null;
  readonly tickDurationsMs: readonly number[];
  readonly tickLatencyMs: ReturnType<typeof summarizeM6Latency>;
  readonly invariantProblems: readonly string[];
  readonly maxEventsPerMonth: number;
  readonly maxLedgerEntriesPerMonth: number;
  readonly signals: M6SignalSummary;
  readonly stateSummary: Record<string, number>;
  readonly setupNotes: readonly string[];
  readonly setupEventCount: number;
  readonly runtimeMs: number;
}

function buildCommonSeedResult(input: {
  readonly seed: string;
  readonly evidenceKind: M6EvidenceKind;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
  readonly allowEarlyStop: boolean;
  readonly finalState: M6WorldState;
  readonly allEvents: readonly M6ArchiveEvent[];
  readonly tickDurationsMs: readonly number[];
  readonly invariantProblems: readonly string[];
  readonly rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null;
  readonly maxEventsPerMonth: number;
  readonly maxLedgerEntriesPerMonth: number;
  readonly setupNotes: readonly string[];
  readonly setupEventCount: number;
  readonly runtimeMs: number;
}): CommonSeedResult {
  const problems = [...input.invariantProblems];
  if (input.rejection !== null) {
    problems.push(`advance rejected at month ${input.rejection.monthIndex}: ${input.rejection.code}: ${input.rejection.message}`);
  }
  const earlyStop = input.monthsCompleted < input.monthsRequested;
  if (earlyStop && !input.allowEarlyStop) {
    problems.push(`run stopped early at month ${input.monthsCompleted} of ${input.monthsRequested}`);
  }
  const failed = problems.length > 0;
  return {
    seed: input.seed,
    evidenceKind: input.evidenceKind,
    monthsRequested: input.monthsRequested,
    monthsCompleted: input.monthsCompleted,
    earlyStop,
    status: failed ? 'failed' : 'completed',
    failure: failed ? problems[0]! : null,
    rejection: input.rejection,
    worldId: input.finalState.worldId,
    finalStateHash: hashM6WorldState(input.finalState),
    tickDurationsMs: input.tickDurationsMs,
    tickLatencyMs: summarizeM6Latency(input.tickDurationsMs),
    invariantProblems: uniqSorted(problems),
    maxEventsPerMonth: input.maxEventsPerMonth,
    maxLedgerEntriesPerMonth: input.maxLedgerEntriesPerMonth,
    signals: extractScenarioSignals(input.allEvents),
    stateSummary: stateSummary(input.finalState),
    setupNotes: input.setupNotes,
    setupEventCount: input.setupEventCount,
    runtimeMs: Math.round(input.runtimeMs),
  };
}

// ---------------------------------------------------------------------------
// S-A emergence (natural)
// ---------------------------------------------------------------------------

export function runEmergenceScenario(options: {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly registry: Registry;
}): {
  readonly report: Record<string, unknown>;
  readonly status: 'passed' | 'failed';
} {
  const seedResults: CommonSeedResult[] = [];
  for (const seed of options.seeds) {
    const started = performance.now();
    const initialState = createM6World({ seed, registry: options.registry });
    const drive = driveM6Months({ seed, initialState, months: options.months });
    seedResults.push({
      ...buildCommonSeedResult({
        seed,
        evidenceKind: 'natural',
        monthsRequested: options.months,
        monthsCompleted: drive.monthsCompleted,
        allowEarlyStop: false,
        finalState: drive.state,
        allEvents: drive.events,
        tickDurationsMs: drive.tickDurationsMs,
        invariantProblems: drive.invariantProblems,
        rejection: drive.rejection,
        maxEventsPerMonth: drive.maxEventsPerMonth,
        maxLedgerEntriesPerMonth: drive.maxLedgerEntriesPerMonth,
        setupNotes: ['fresh M6 world (createM6World); advance only, no player commands'],
        setupEventCount: 0,
        runtimeMs: performance.now() - started,
      }),
    });
  }
  const protocol = buildProtocolStamp({
    seeds: options.seeds,
    expectedSeeds: M6_PROTOCOL_SEEDS.emergence,
    months: options.months,
    expectedMonths: M6_PROTOCOL_MONTHS.emergence,
  });
  const evaluation = evaluateEmergenceGate(seedResults.map((result) => ({
    seed: result.seed,
    status: result.status,
    invariantProblems: result.invariantProblems,
    finalStateHash: result.finalStateHash,
    signals: result.signals,
  })));
  const gate: M6GateResult = evaluation.gate;
  const invariantProblems = seedResults.flatMap((result) => result.invariantProblems.map((problem) => `${result.seed}: ${problem}`));
  const status: 'passed' | 'failed' = gate.status === 'passed' && invariantProblems.length === 0 && protocol.protocolCompliant ? 'passed' : 'failed';
  const report = {
    schemaVersion: 'm6-scenario-report@1',
    id: 'M6-T-19',
    gateId: 'M6-AC-01',
    scenario: 'emergence',
    evidenceKind: M6_SCENARIO_EVIDENCE_KIND.emergence,
    status,
    protocol,
    gate,
    invariantProblems,
    distribution: {
      ...evaluation.distribution,
      seedsWithNationChange: evaluation.seedsWithNationChange,
      seedsWithEmergenceInstitution: evaluation.seedsWithEmergenceInstitution,
      distinctHashes: evaluation.distinctHashes,
      firstInstitutionMonths: seedResults.map((result) => ({ seed: result.seed, month: result.signals.firstInstitutionMonth })),
      firstEmergenceInstitutionMonths: seedResults.map((result) => ({ seed: result.seed, month: result.signals.firstEmergenceInstitutionMonth })),
      nationChangeCounts: seedResults.map((result) => ({ seed: result.seed, count: result.signals.nationChangeTimeline.length })),
      npcVillageFoundings: seedResults.map((result) => ({ seed: result.seed, count: result.signals.npcVillageFoundings })),
      warDeclared: seedResults.map((result) => ({ seed: result.seed, count: result.signals.warDeclared })),
      warSupplyShortages: seedResults.map((result) => ({ seed: result.seed, count: result.signals.warSupplyShortages })),
    },
    nationChangeTimeline: seedResults.flatMap((result) => result.signals.nationChangeTimeline.map((entry) => ({
      seed: result.seed,
      ...entry,
    }))),
    seeds: seedResults,
  };
  const reportProblems = validateScenarioReport(report as unknown as Parameters<typeof validateScenarioReport>[0]);
  if (reportProblems.length > 0) throw new Error(`emergence report failed self-validation: ${reportProblems.join('; ')}`);
  return { report, status };
}

// ---------------------------------------------------------------------------
// S-B war (staged)
// ---------------------------------------------------------------------------

type WarStaging = 'player_declares' | 'npc_declares' | 'npc_declares_then_propose_peace';
interface WarCurvePoint {
  readonly monthIndex: number;
  readonly nationId: string;
  readonly capitalSettlementId: string;
  readonly food: number;
  readonly materials: number;
  readonly currency: number;
}
interface WarMonthObservation {
  readonly monthIndex: number;
  readonly before: M6WorldState;
  readonly after: M6WorldState;
  readonly events: readonly M6ArchiveEvent[];
  readonly ledgerEntries: readonly M6WorldState['economy']['ledger'][number][];
}

function capitalCurve(state: M6WorldState): WarCurvePoint[] {
  const out: WarCurvePoint[] = [];
  for (const nation of state.civics.nations) {
    const balances = state.economy.accounts.filter((account) =>
      account.kind === 'settlement' && account.settlementId === nation.capitalSettlementId);
    out.push({
      monthIndex: state.clock.monthIndex,
      nationId: nation.nationId,
      capitalSettlementId: nation.capitalSettlementId,
      food: balances.find((account) => account.resourceId === FOOD)?.balance ?? 0,
      materials: balances.find((account) => account.resourceId === MATERIALS)?.balance ?? 0,
      currency: balances.find((account) => account.resourceId === CURRENCY)?.balance ?? 0,
    });
  }
  return out;
}

function playerNationId(state: M6WorldState, actorId: string): string | null {
  const clan = state.politics.clans.find((candidate) => candidate.clanId === PLAYER_RULING_CLAN);
  if (clan === undefined || String(clan.leaderCharacterId) !== actorId) return null;
  const nation = state.civics.nations.find((candidate) => candidate.rulingClanId === PLAYER_RULING_CLAN);
  return nation?.nationId ?? null;
}

function runWarSeed(input: {
  readonly seed: string;
  readonly months: number;
  readonly registry: Registry;
  readonly staging: WarStaging;
}): M6WarSeedSummary & CommonSeedResult & {
  readonly warTimeline: readonly { readonly monthIndex: number; readonly warId: string; readonly aggressorNationId: string; readonly defenderNationId: string; readonly reason: string | null }[];
  readonly warsEnded: readonly M6WarEndedEntry[];
  readonly rows: readonly M6WarReconciliationRow[];
  readonly populationChecks: readonly M6WarPopulationReconciliation[];
  readonly maxWarDurationMonths: number | null;
  readonly currencyTotal: number;
  readonly totalPopulation: number;
  readonly casualtiesTotal: number;
  readonly baselineCurve: readonly WarCurvePoint[];
  readonly warCurve: readonly WarCurvePoint[];
} {
  const { seed, months, registry, staging } = input;
  const started = performance.now();
  const setupNotes: string[] = [];
  const setupEvents: M6ArchiveEvent[] = [];
  let state = createM6World({ seed, registry });
  if (staging === 'npc_declares' || staging === 'npc_declares_then_propose_peace') {
    // Legitimacy below M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP (4000) keeps
    // the M6_NPC_WAR_BP provocation true for both nations for the window, and
    // the staged capital stock keeps the declaration stock gate (food >= 16,
    // materials >= 4) true for the full 48-month window (fresh-world stock
    // would make both nations ineligible by month 8 and stop every draw).
    state = stageNpcWarState(state, seed);
    setupNotes.push('staged state (strict schema validated): both nations legitimacyBP=0 so the NPC war provocation (legitimacy < 4000) holds, and both capitals hold food=600/materials=600 (accounts + month-0 ledger checkpoint) so the declaration stock gate holds for the full 48-month window');
  }
  const actorId = String(state.politics.controlledCharacterId);
  if (staging === 'player_declares') {
    const declared = applyScenarioCommand(state, {
      seed,
      label: 'declare-war',
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_2 },
    });
    if (declared.observation.status !== 'applied') {
      setupNotes.push(`player declare_war rejected: ${declared.observation.code ?? declared.observation.status} ${declared.observation.message ?? ''}`);
    } else {
      state = declared.state;
      setupEvents.push(...declared.observation.events);
      setupNotes.push('staged state: fresh M6 world (strict schema validated) + player declare_war on nation_000002 at month 0');
    }
  }
  const warCurve: WarCurvePoint[] = capitalCurve(state);
  const monthObservations: WarMonthObservation[] = [];
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  let maxEventsPerMonth = 0;
  let maxLedgerEntriesPerMonth = 0;
  let rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null = null;
  let monthsCompleted = 0;

  const recordMonthObservation = (obs: WarMonthObservation, durationMs: number, monthProblems: string[]): void => {
    monthObservations.push(obs);
    tickDurationsMs.push(durationMs);
    invariantProblems.push(...monthProblems);
    const eventsCount = obs.events.length;
    const ledgerCount = obs.ledgerEntries.length;
    maxEventsPerMonth = Math.max(maxEventsPerMonth, eventsCount);
    maxLedgerEntriesPerMonth = Math.max(maxLedgerEntriesPerMonth, ledgerCount);
    warCurve.push(...capitalCurve(obs.after));
    monthsCompleted += 1;
  };

  const advanceOneMonth = (): { readonly ended: boolean } => {
    const before = state;
    const startedTick = performance.now();
    const outcome = advanceM6Month({ state, archive: m6NextArchive(state), interruptionPolicy: 'none' });
    const durationMs = performance.now() - startedTick;
    if (outcome.result.status !== 'applied') {
      rejection = {
        monthIndex: outcome.result.monthIndex,
        code: outcome.result.status === 'rejected' ? outcome.result.code : outcome.result.status,
        message: outcome.result.status === 'rejected'
          ? outcome.result.message
          : `${outcome.result.status}: ${String((outcome.result as { pauseReason?: unknown }).pauseReason ?? '')}`,
      };
      return { ended: true };
    }
    const monthEvents = outcome.result.events as M6ArchiveEvent[];
    state = outcome.state;
    const monthIndex = state.clock.monthIndex;
    const ledgerEntries = state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex);
    const monthProblems = checkM6MonthInvariants({ monthIndex, state, monthEvents, ledgerEntryCount: ledgerEntries.length })
      .map((problem) => `month ${monthIndex}: ${problem}`);
    recordMonthObservation({ monthIndex, before, after: state, events: monthEvents, ledgerEntries }, durationMs, monthProblems);
    return { ended: monthEvents.some((event) => event.type === 'war_ended') };
  };

  const warActive = (): boolean => state.civics.wars.length > 0;
  if (staging === 'npc_declares_then_propose_peace') {
    // Wait for the NPC declaration draw, then propose white peace each month
    // (retry each month while the NPC refuses until it accepts or the war ends).
    while (monthsCompleted < months) {
      const advanced = advanceOneMonth();
      if (rejection !== null || advanced.ended) break;
      if (!warActive()) continue;
      const peace = applyScenarioCommand(state, {
        seed,
        label: `propose-peace-${monthsCompleted}`,
        kind: 'propose_peace',
        payload: { actingCharacterId: actorId, warId: state.civics.wars[0]!.warId },
      });
      if (peace.observation.status === 'applied') {
        setupEvents.push(...peace.observation.events);
        state = peace.state;
        setupNotes.push(`player propose_peace accepted as white_peace at month ${state.clock.monthIndex}`);
        break;
      }
      if (peace.observation.code !== 'PEACE_REFUSED') {
        setupNotes.push(`player propose_peace rejected: ${peace.observation.code ?? peace.observation.status} ${peace.observation.message ?? ''}`);
        break;
      }
    }
  } else {
    while (monthsCompleted < months) {
      const advanced = advanceOneMonth();
      if (rejection !== null || advanced.ended) break;
    }
  }

  const allEvents = [...setupEvents, ...monthObservations.flatMap((obs) => obs.events)];
  const signals = extractScenarioSignals(allEvents);
  const priorState = state;
  const actor = priorState.characters.find((character) => String(character.characterId) === actorId);
  const declarations = allEvents.filter((event) => event.type === 'war_declared').map((event) => {
    const payload = eventPayload(event);
    return {
      monthIndex: event.monthIndex,
      warId: stringField(payload, 'warId') ?? '',
      aggressorNationId: stringField(payload, 'aggressorNationId') ?? '',
      defenderNationId: stringField(payload, 'defenderNationId') ?? '',
      reason: stringField(payload, 'reason'),
    };
  });
  const declaredAt = new Map<string, number>();
  for (const declaration of declarations) declaredAt.set(declaration.warId, declaration.monthIndex);
  const warsEnded = signals.warEnded;
  const durationByWar: number[] = [];
  for (const ended of warsEnded) {
    const declaredMonth = declaredAt.get(ended.warId);
    if (declaredMonth !== undefined) durationByWar.push(ended.monthIndex - declaredMonth);
  }
  const maxWarDurationMonths = durationByWar.length === 0 ? null : Math.max(...durationByWar);

  // Truce re-declaration attempt: only in the war-ending month (while the
  // truce is still active). If the player's nation survived, the player's
  // ruling-clan leader attempts to re-declare on the opponent.
  const truceChecks: { warId: string; truceRecorded: boolean; redeclareCode: string | null }[] = [];
  for (const ended of warsEnded) {
    const truceRecorded = state.civics.truces.some((truce) =>
      (truce.nationIdLow === NATION_1 && truce.nationIdHigh === NATION_2)
      || (truce.nationIdLow === NATION_2 && truce.nationIdHigh === NATION_1));
    let redeclareCode: string | null = null;
    const nationOfPlayer = playerNationId(state, actorId);
    if (actor?.status === 'living' && nationOfPlayer !== null) {
      const opponent = nationOfPlayer === NATION_1 ? NATION_2 : NATION_1;
      if (state.civics.nations.some((nation) => nation.nationId === opponent)) {
        const attempt = applyScenarioCommand(state, {
          seed,
          label: `truce-redeclare-${ended.warId}`,
          kind: 'declare_war',
          payload: { actingCharacterId: actorId, targetNationId: opponent },
        });
        redeclareCode = attempt.observation.status === 'rejected' ? attempt.observation.code : attempt.observation.status;
      }
    }
    truceChecks.push({ warId: ended.warId, truceRecorded, redeclareCode });
  }

  // Same-seed control curve: the unmodified fresh world advanced the same
  // number of months (staged legitimacy deltas are a disclosed fixture cost).
  const baselineCurve: WarCurvePoint[] = [];
  const controlInitial = createM6World({ seed, registry });
  baselineCurve.push(...capitalCurve(controlInitial));
  driveM6Months({
    seed,
    initialState: controlInitial,
    months: monthsCompleted,
    onMonth: (obs) => baselineCurve.push(...capitalCurve(obs.after)),
  });

  const warMonths: Parameters<typeof buildWarMonthEntries>[0]['months'][number][] = [];
  for (const obs of monthObservations) {
    const warDeclared = obs.events.filter((event) => event.type === 'war_declared').map((event) => {
      const payload = eventPayload(event);
      return {
        monthIndex: obs.monthIndex,
        warId: stringField(payload, 'warId') ?? '',
        aggressorNationId: stringField(payload, 'aggressorNationId') ?? '',
        defenderNationId: stringField(payload, 'defenderNationId') ?? '',
      };
    });
    const warEndedLites: M6WarEndedLite[] = obs.events.filter((event) => event.type === 'war_ended').map((event) => {
      const payload = eventPayload(event);
      const cost = payload.cost;
      return {
        warId: stringField(payload, 'warId') ?? '',
        outcome: stringField(payload, 'outcome') ?? '',
        winnerNationId: stringField(payload, 'winnerNationId'),
        indemnityCurrency: numberField(payload, 'indemnityCurrency'),
        truceUntilMonthIndex: numberField(payload, 'truceUntilMonthIndex'),
        cost: typeof cost === 'object' && cost !== null
          ? cost as M6WarEndedLite['cost']
          : { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      };
    });
    const shortageEvents = obs.events.filter((event) => event.type === 'war_supply_shortage').map((event) => {
      const payload = eventPayload(event);
      return {
        warId: stringField(payload, 'warId') ?? '',
        nationId: stringField(payload, 'nationId') ?? '',
        foodShort: payload.foodShort === true,
        materialsShort: payload.materialsShort === true,
      };
    });
    const campaignEvents = obs.events.filter((event) => event.type === 'war_campaign_resolved').map((event) => {
      const payload = eventPayload(event);
      return {
        warId: stringField(payload, 'warId') ?? '',
        casualtiesA: numberField(payload, 'casualtiesA'),
        casualtiesD: numberField(payload, 'casualtiesD'),
      };
    });
    const supplyAfter = warSupplyCost(obs.after.civics.knowledge.map((entry) => ({ knowledgeId: entry.knowledgeId, status: entry.status })));
    const beforeAccounts = capitalAccountIdsFor(obs.before);
    const afterAccounts = capitalAccountIdsFor(obs.after);
    const nationCapitalAccountIds: Record<string, string[]> = {};
    for (const nationId of new Set([...Object.keys(beforeAccounts), ...Object.keys(afterAccounts)])) {
      nationCapitalAccountIds[nationId] = uniqSorted([...(beforeAccounts[nationId] ?? []), ...(afterAccounts[nationId] ?? [])]);
    }
    warMonths.push({
      monthIndex: obs.monthIndex,
      warsBefore: warStateLites(obs.before),
      warsAfter: warStateLites(obs.after),
      warDeclared,
      warEnded: warEndedLites,
      shortageEvents,
      campaignEvents,
      ledger: ledgerLites(obs.ledgerEntries),
      nationCapitalAccountIds,
      supplyFood: supplyAfter.food,
      supplyMaterials: supplyAfter.materials,
    });
  }
  const rows = buildWarMonthEntries({ months: warMonths }).flatMap((entry) => reconcileWarMonthEntry(entry));
  const populationChecks = monthObservations.map((obs) => {
    const campaignEvents = obs.events.filter((event) => event.type === 'war_campaign_resolved');
    const campaignCasualties = campaignEvents.reduce((sum, event) => {
      const payload = eventPayload(event);
      return sum + numberField(payload, 'casualtiesA') + numberField(payload, 'casualtiesD');
    }, 0);
    return reconcileWarPopulation({
      monthIndex: obs.monthIndex,
      populationBefore: totalPopulation(obs.before),
      populationAfter: totalPopulation(obs.after),
      casualtiesTotalBefore: obs.before.civics.casualtiesTotal,
      casualtiesTotalAfter: obs.after.civics.casualtiesTotal,
      campaignCasualties,
    });
  });

  const common = buildCommonSeedResult({
    seed,
    evidenceKind: 'staged',
    monthsRequested: months,
    monthsCompleted,
    allowEarlyStop: true,
    finalState: state,
    allEvents,
    tickDurationsMs,
    invariantProblems,
    rejection,
    maxEventsPerMonth,
    maxLedgerEntriesPerMonth,
    setupNotes,
    setupEventCount: setupEvents.length,
    runtimeMs: performance.now() - started,
  });
  return {
    ...common,
    rows,
    populationChecks,
    warsEnded,
    declarations: declarations.map((declaration) => ({
      monthIndex: declaration.monthIndex,
      warId: declaration.warId,
      aggressorNationId: declaration.aggressorNationId,
      defenderNationId: declaration.defenderNationId,
      reason: declaration.reason,
    })),
    truceChecks,
    maxWarDurationMonths,
    currencyTotal: totalCurrency(state),
    totalPopulation: totalPopulation(state),
    casualtiesTotal: state.civics.casualtiesTotal,
    baselineCurve,
    warCurve,
    warTimeline: declarations,
  };
}

export function runWarScenario(options: {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly registry: Registry;
}): {
  readonly report: Record<string, unknown>;
  readonly status: 'passed' | 'failed';
} {
  const stagingFor = (index: number): WarStaging => {
    if (index === 0) return 'player_declares';
    if (index === 1) return 'npc_declares';
    return 'npc_declares_then_propose_peace';
  };
  const seedResults = options.seeds.map((seed, index) => runWarSeed({
    seed,
    months: options.months,
    registry: options.registry,
    staging: stagingFor(index),
  }));
  const protocol = buildProtocolStamp({
    seeds: options.seeds,
    expectedSeeds: M6_PROTOCOL_SEEDS.war,
    months: options.months,
    expectedMonths: M6_PROTOCOL_MONTHS.war,
  });
  const gate = evaluateWarGate({ seeds: seedResults, expectedEvidenceKind: 'staged' });
  const invariantProblems = seedResults.flatMap((result) => result.invariantProblems.map((problem) => `${result.seed}: ${problem}`));
  const status: 'passed' | 'failed' = gate.status === 'passed' && invariantProblems.length === 0 && protocol.protocolCompliant ? 'passed' : 'failed';
  const report = {
    schemaVersion: 'm6-scenario-report@1',
    id: 'M6-T-20',
    gateId: 'M6-AC-07/08/09',
    scenario: 'war',
    evidenceKind: M6_SCENARIO_EVIDENCE_KIND.war,
    status,
    protocol,
    gate,
    invariantProblems,
    seedRoles: seedResults.map((result, index) => {
      const staging = stagingFor(index);
      return {
        seed: result.seed,
        staging,
        evidenceKind: 'staged',
        playerOrNpc: staging === 'player_declares'
          ? 'player_declares'
          : staging === 'npc_declares'
            ? 'npc_declares'
            : 'npc_declares_then_player_propose_peace',
      };
    }),
    warCostReconciliation: seedResults.flatMap((result) => result.rows.map((row) => ({ seed: result.seed, ...row }))),
    populationReconciliation: seedResults.flatMap((result) => result.populationChecks.map((check) => ({ seed: result.seed, ...check }))),
    baselineDisclosure: 'Control curve = unmodified same-seed fresh world advanced the same number of months; staged legitimacy deltas and capital stock in m6-war-2 are a disclosed fixture cost.',
    seeds: seedResults,
  };
  const reportProblems = validateScenarioReport(report as unknown as Parameters<typeof validateScenarioReport>[0]);
  if (reportProblems.length > 0) throw new Error(`war report failed self-validation: ${reportProblems.join('; ')}`);
  return { report, status };
}

// ---------------------------------------------------------------------------
// S-C knowledge (natural short lifespan + staged loss)
// ---------------------------------------------------------------------------

function runKnowledgeNaturalSeed(input: {
  readonly seed: string;
  readonly months: number;
  readonly registry: Registry;
}): CommonSeedResult & {
  readonly inventionTraces: readonly ReturnType<typeof traceKnowledgeInventions>[number][];
  readonly summary: M6KnowledgeSeedSummary;
} {
  const { seed, months, registry } = input;
  const started = performance.now();
  let initialState = createM6World({ seed, registry });
  const setupEvents: M6ArchiveEvent[] = [];
  const actorId = initialState.politics.controlledCharacterId;
  if (actorId === null) throw new Error(`knowledge seed ${seed} has no controlled character`);
  const sandbox = applyScenarioCommand(initialState, {
    seed,
    label: 'sandbox-lifespan-2500',
    kind: 'set_sandbox_settings',
    payload: { actingCharacterId: String(actorId), lifespanScaleBp: 2_500 },
  });
  if (sandbox.observation.status !== 'applied') {
    throw new Error(`knowledge seed ${seed} sandbox setting failed: ${sandbox.observation.code ?? sandbox.observation.status}`);
  }
  setupEvents.push(...sandbox.observation.events);
  initialState = sandbox.state;
  const consumptionByMonth: Record<number, string[]> = {};
  const drive = driveM6Months({
    seed,
    initialState,
    months,
    onMonth: (obs) => {
      for (const entry of obs.ledgerEntries) {
        if (entry.reason !== 'consumption' || entry.resourceId !== MATERIALS) continue;
        const account = obs.after.economy.accounts.find((candidate) => candidate.accountId === entry.accountId);
        if (account !== undefined && account.kind === 'settlement') {
          consumptionByMonth[obs.monthIndex] = uniqSorted([...(consumptionByMonth[obs.monthIndex] ?? []), account.settlementId]);
        }
      }
    },
  });
  const allEvents = [...setupEvents, ...drive.events];
  const common = buildCommonSeedResult({
    seed,
    evidenceKind: 'natural',
    monthsRequested: months,
    monthsCompleted: drive.monthsCompleted,
    allowEarlyStop: false,
    finalState: drive.state,
    allEvents,
    tickDurationsMs: drive.tickDurationsMs,
    invariantProblems: drive.invariantProblems,
    rejection: drive.rejection,
    maxEventsPerMonth: drive.maxEventsPerMonth,
    maxLedgerEntriesPerMonth: drive.maxLedgerEntriesPerMonth,
    setupNotes: ['fresh M6 world + set_sandbox_settings lifespanScaleBp=2500 at month 0; advance only afterwards'],
    setupEventCount: setupEvents.length,
    runtimeMs: performance.now() - started,
  });
  const traces = traceKnowledgeInventions({
    invented: common.signals.knowledgeInvented,
    starts: extractResearchStarts(allEvents),
    consumptionByMonth,
  });
  const summary: M6KnowledgeSeedSummary = {
    seed,
    evidenceKind: 'natural',
    status: common.status,
    invariantProblems: common.invariantProblems,
    signals: {
      knowledgeInvented: common.signals.knowledgeInvented,
      knowledgeLost: common.signals.knowledgeLost,
      researchStartedAny: common.signals.researchStartedAny,
    },
    inventionTraces: traces,
    lossBonusEvidence: [],
  };
  return { ...common, inventionTraces: traces, summary };
}

interface StagedKnowledgePlan {
  readonly seed: string;
  readonly months: number;
  readonly lossMode: 'carriers_dead' | 'archive_dissolved';
}

export const M6_STAGED_KNOWLEDGE_PLANS: readonly StagedKnowledgePlan[] = Object.freeze([
  { seed: M6_PROTOCOL_SEEDS.knowledgeStaged[0]!, months: M6_PROTOCOL_MONTHS.knowledgeStaged, lossMode: 'carriers_dead' },
  { seed: M6_PROTOCOL_SEEDS.knowledgeStaged[1]!, months: M6_PROTOCOL_MONTHS.knowledgeStaged, lossMode: 'archive_dissolved' },
  { seed: M6_PROTOCOL_SEEDS.knowledgeStaged[2]!, months: M6_PROTOCOL_MONTHS.knowledgeStaged, lossMode: 'carriers_dead' },
]);

/** Picks the eligible character whose monthly mortality roll first hits the open band (<500 BP) soonest. */
function pickAgedCarrier(
  state: M6WorldState,
  excludedIds: ReadonlySet<string>,
): { readonly characterId: string; readonly deathMonth: number } {
  const candidates = state.characters
    .filter((character) => character.status === 'living'
      && !excludedIds.has(String(character.characterId))
      && state.politics.offices.every((office) => String(office.holderId) !== String(character.characterId))
      && state.politics.clans.every((clan) => String(clan.leaderCharacterId) !== String(character.characterId)))
    .map((character) => String(character.characterId))
    .sort(compareStableIds);
  if (candidates.length === 0) throw new Error('cannot stage a knowledge carrier: no eligible character');
  const streams = RngStreams.fromSnapshot(state.rng);
  let best: { characterId: string; deathMonth: number } | null = null;
  for (const characterId of candidates) {
    for (let month = 1; month <= 36; month += 1) {
      const roll = streams.nextInt(`character.life.${characterId}`, 10_000);
      if (roll < 500) {
        if (best === null || month < best.deathMonth) best = { characterId, deathMonth: month };
        break;
      }
    }
  }
  return best ?? { characterId: candidates[0]!, deathMonth: 36 };
}

function runKnowledgeStagedSeed(input: {
  readonly seed: string;
  readonly months: number;
  readonly registry: Registry;
  readonly plan: StagedKnowledgePlan;
}): CommonSeedResult & {
  readonly inventionTraces: readonly ReturnType<typeof traceKnowledgeInventions>[number][];
  readonly lossBonusEvidence: readonly M6KnowledgeLossBonusEvidence[];
  readonly summary: M6KnowledgeSeedSummary;
} {
  const { seed, months, registry, plan } = input;
  const started = performance.now();
  const baseWorld = createM6World({ seed, registry });
  const controlledId = String(baseWorld.politics.controlledCharacterId);
  const rolePool = baseWorld.characters
    .filter((character) => character.status === 'living' && String(character.characterId) !== controlledId)
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  const granarySteward = String(rolePool[0]!.characterId);
  const workshopSteward = String(rolePool[1]!.characterId);
  const scholarA = String(rolePool[2]!.characterId);
  const scholarB = String(rolePool[3]!.characterId);
  const stayInS1Province = new Set([granarySteward, workshopSteward, scholarA, scholarB]);
  const reservedRoles = new Set([controlledId, ...stayInS1Province]);
  const carrier = pickAgedCarrier(baseWorld, reservedRoles);
  const vacantMonthsToDissolve = m6Content(registry).rules().blueprintLifecycle.vacantMonthsToDissolve;
  const buildStaged = (carrierId: string): M6WorldState => stageM6State(baseWorld, (draft) => {
    const actor = draft.characters.find((character) => String(character.characterId) === controlledId)!;
    actor.skills.taijutsu = { xp: 600 };
    actor.skills.ninjutsu = { xp: 0 };
    actor.skills.genjutsu = { xp: 0 };
    for (const characterId of [scholarA, scholarB]) {
      const character = draft.characters.find((entry) => String(entry.characterId) === characterId)!;
      character.skills.taijutsu = { xp: 600 };
      character.skills.ninjutsu = { xp: 0 };
      character.skills.genjutsu = { xp: 0 };
    }
    for (const characterId of [granarySteward, workshopSteward, scholarA, scholarB]) {
      const character = draft.characters.find((entry) => String(entry.characterId) === characterId)!;
      character.locationId = S1_PROVINCE;
    }
    if (plan.lossMode === 'archive_dissolved') {
      // All non-holder characters (including the controlled character and the
      // authority holders) leave S1's province so the vacant archive keeper
      // slot cannot be refilled and the archive dissolves on schedule.
      for (const character of draft.characters) {
        if (!stayInS1Province.has(String(character.characterId))) character.locationId = FAR_PROVINCE;
      }
    } else {
      const carrierCharacter = draft.characters.find((character) => String(character.characterId) === carrierId)!;
      carrierCharacter.birthMonthIndex = -1_200;
      carrierCharacter.ageMonths = draft.clock.monthIndex - carrierCharacter.birthMonthIndex;
    }
    const target = draft.civics.knowledge.find((entry) => entry.knowledgeId === KNOWLEDGE_05)!;
    Object.assign(target, {
      status: 'known',
      inventedMonthIndex: 0,
      inventorId: controlledId,
      carrierIds: plan.lossMode === 'carriers_dead' ? [carrierId] : [],
      archivedInInstitutionId: plan.lossMode === 'archive_dissolved' ? 'institution_000004' : null,
    });
    draft.civics.institutions.push({
      institutionId: formatSequenceId('institution', 1),
      blueprintId: BLUEPRINT_GRANARY,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 0,
      roles: { steward: granarySteward },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    draft.civics.institutions.push({
      institutionId: formatSequenceId('institution', 2),
      blueprintId: BLUEPRINT_WORKSHOP,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 0,
      roles: { steward: workshopSteward },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    draft.civics.institutions.push({
      institutionId: formatSequenceId('institution', 3),
      blueprintId: BLUEPRINT_ACADEMY,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 0,
      roles: { 'scholar-1': scholarA, 'scholar-2': scholarB },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    if (plan.lossMode === 'archive_dissolved') {
      draft.civics.institutions.push({
        institutionId: formatSequenceId('institution', 4),
        blueprintId: BLUEPRINT_ARCHIVE,
        settlementId: S1,
        status: 'active',
        foundedMonthIndex: 0,
        roles: { keeper: null },
        unpaidMonths: 0,
        vacantMonths: Math.max(0, vacantMonthsToDissolve - 1),
        decliningMonths: 0,
      });
      draft.civics.nextInstitutionSerial = 5;
    } else {
      draft.civics.nextInstitutionSerial = 4;
    }
  }, `knowledge staged ${seed} ${plan.lossMode}`);

  let staged: M6WorldState;
  let carrierIdUsed = carrier.characterId;
  let carrierDeathMonth: number | null = plan.lossMode === 'carriers_dead' ? carrier.deathMonth : null;
  try {
    staged = buildStaged(carrier.characterId);
  } catch {
    // Fall back to the next-safe candidate when aging one character breaks a
    // frozen parentage age reference.
    const fallback = pickAgedCarrier(baseWorld, new Set([...reservedRoles, carrier.characterId]));
    staged = buildStaged(fallback.characterId);
    carrierIdUsed = fallback.characterId;
    carrierDeathMonth = plan.lossMode === 'carriers_dead' ? fallback.deathMonth : null;
  }
  const setupNotes = [
    plan.lossMode === 'carriers_dead'
      ? `staged state (strict schema validated): knowledge-05 known with a single elderly carrier ${carrierIdUsed} (aged to birthMonthIndex=-1200; expected mortality month ${String(carrierDeathMonth)})`
      : 'staged state (strict schema validated): knowledge-05 known with archive-only storage in institution_000004 (vacant keeper, vacantMonths=toDissolve-1, no candidates in province) so the archive dissolves and loss fires with reason archive_dissolved',
    'staged active granary + workshop + academy at S1 (role holders in S1 province, two skillXP=600 scholars) so research k-06 then k-05 runs and the granary k-05 +2 food bonus is observable in the S1 production ledger',
  ];
  const consumptionByMonth: Record<number, string[]> = {};
  const productionByMonth: Record<number, number> = {};
  let lossMonthIndex: number | null = null;
  const drive = driveM6Months({
    seed,
    initialState: staged,
    months,
    onMonth: (obs) => {
      const { monthIndex, after, events, ledgerEntries } = obs;
      productionByMonth[monthIndex] = productionForAccount(after, monthIndex, S1, FOOD);
      for (const entry of ledgerEntries) {
        if (entry.reason !== 'consumption' || entry.resourceId !== MATERIALS) continue;
        const account = after.economy.accounts.find((candidate) => candidate.accountId === entry.accountId);
        if (account !== undefined && account.kind === 'settlement') {
          consumptionByMonth[monthIndex] = uniqSorted([...(consumptionByMonth[monthIndex] ?? []), account.settlementId]);
        }
      }
      const lost = events.find((event) => event.type === 'knowledge_lost'
        && eventPayload(event).knowledgeId === KNOWLEDGE_05);
      if (lost !== undefined && lossMonthIndex === null) lossMonthIndex = monthIndex;
    },
  });
  const allEvents = drive.events;
  const common = buildCommonSeedResult({
    seed,
    evidenceKind: 'staged',
    monthsRequested: months,
    monthsCompleted: drive.monthsCompleted,
    allowEarlyStop: false,
    finalState: drive.state,
    allEvents,
    tickDurationsMs: drive.tickDurationsMs,
    invariantProblems: drive.invariantProblems,
    rejection: drive.rejection,
    maxEventsPerMonth: drive.maxEventsPerMonth,
    maxLedgerEntriesPerMonth: drive.maxLedgerEntriesPerMonth,
    setupNotes,
    setupEventCount: 0,
    runtimeMs: performance.now() - started,
  });
  const traces = traceKnowledgeInventions({
    invented: common.signals.knowledgeInvented,
    starts: extractResearchStarts(allEvents),
    consumptionByMonth,
  });
  const lossBonusEvidence: M6KnowledgeLossBonusEvidence[] = [];
  const lossEntry = common.signals.knowledgeLost.find((entry) => entry.knowledgeId === KNOWLEDGE_05);
  if (lossEntry !== undefined) {
    const lossMonth = lossEntry.monthIndex;
    const productionBeforeLoss = productionByMonth[lossMonth - 1] ?? productionByMonth[lossMonth] ?? 0;
    const productionAfterLoss = productionByMonth[lossMonth + 1];
    const observedDrop = productionAfterLoss === undefined ? 0 : productionBeforeLoss - productionAfterLoss;
    lossBonusEvidence.push({
      seed,
      knowledgeId: KNOWLEDGE_05,
      lossMonthIndex: lossMonth,
      lossReason: lossEntry.reason,
      hostSettlementId: S1,
      productionBeforeLoss,
      productionAfterLoss: productionAfterLoss ?? 0,
      expectedDrop: 2,
      observedDrop,
      ok: productionAfterLoss !== undefined && observedDrop === 2,
    });
  }
  const summary: M6KnowledgeSeedSummary = {
    seed,
    evidenceKind: 'staged',
    status: common.status,
    invariantProblems: common.invariantProblems,
    signals: {
      knowledgeInvented: common.signals.knowledgeInvented,
      knowledgeLost: common.signals.knowledgeLost,
      researchStartedAny: common.signals.researchStartedAny,
    },
    inventionTraces: traces,
    lossBonusEvidence,
  };
  return { ...common, inventionTraces: traces, lossBonusEvidence, summary };
}

export function runKnowledgeScenario(options: {
  readonly naturalSeeds: readonly string[];
  readonly stagedSeeds: readonly string[];
  readonly naturalMonths: number;
  readonly stagedMonths: number;
  readonly registry: Registry;
}): {
  readonly report: Record<string, unknown>;
  readonly status: 'passed' | 'failed';
} {
  const naturalResults = options.naturalSeeds.map((seed) => runKnowledgeNaturalSeed({
    seed,
    months: options.naturalMonths,
    registry: options.registry,
  }));
  const stagedResults = options.stagedSeeds.map((seed, index) => {
    const plan = M6_STAGED_KNOWLEDGE_PLANS[index] ?? {
      seed,
      months: options.stagedMonths,
      lossMode: index % 2 === 0 ? 'carriers_dead' as const : 'archive_dissolved' as const,
    };
    return runKnowledgeStagedSeed({
      seed,
      months: options.stagedMonths,
      registry: options.registry,
      plan: { seed, months: options.stagedMonths, lossMode: plan.lossMode },
    });
  });
  const naturalProtocol = buildProtocolStamp({
    seeds: options.naturalSeeds,
    expectedSeeds: M6_PROTOCOL_SEEDS.knowledgeNatural,
    months: options.naturalMonths,
    expectedMonths: M6_PROTOCOL_MONTHS.knowledgeNatural,
  });
  const stagedProtocol = buildProtocolStamp({
    seeds: options.stagedSeeds,
    expectedSeeds: M6_PROTOCOL_SEEDS.knowledgeStaged,
    months: options.stagedMonths,
    expectedMonths: M6_PROTOCOL_MONTHS.knowledgeStaged,
  });
  const combinedProtocol: ReturnType<typeof buildProtocolStamp> = {
    seeds: [...options.naturalSeeds, ...options.stagedSeeds],
    expectedSeeds: [...M6_PROTOCOL_SEEDS.knowledgeNatural, ...M6_PROTOCOL_SEEDS.knowledgeStaged],
    seedsFrozen: naturalProtocol.seedsFrozen && stagedProtocol.seedsFrozen,
    months: options.naturalMonths,
    expectedMonths: M6_PROTOCOL_MONTHS.knowledgeNatural,
    monthsMatchProtocol: naturalProtocol.monthsMatchProtocol && stagedProtocol.monthsMatchProtocol,
    protocolCompliant: naturalProtocol.protocolCompliant && stagedProtocol.protocolCompliant,
  };
  const evaluation = evaluateKnowledgeGate({
    natural: naturalResults.map((result) => result.summary),
    staged: stagedResults.map((result) => result.summary),
  });
  const invariantProblems = [...naturalResults, ...stagedResults].flatMap((result) =>
    result.invariantProblems.map((problem) => `${result.seed}: ${problem}`));
  const status: 'passed' | 'failed' = evaluation.gate.status === 'passed'
    && invariantProblems.length === 0 && combinedProtocol.protocolCompliant ? 'passed' : 'failed';
  const report = {
    schemaVersion: 'm6-scenario-report@1',
    id: 'M6-T-21',
    gateId: 'M6-AC-10/11/12',
    scenario: 'knowledge',
    evidenceKind: M6_SCENARIO_EVIDENCE_KIND.knowledge,
    status,
    protocol: combinedProtocol,
    gate: evaluation.gate,
    distribution: evaluation.distribution,
    invariantProblems,
    disclosure: 'Natural short-lifespan seeds report distributions only; the protocol does not require natural knowledge loss. Staged loss fixtures guarantee the loss/reinvention evidence. traceKnowledgeInventions scope: every non-initial knowledge_invented is traced to a research_started project with the same knowledgeId; traceable requires at least one host-settlement materials consumption ledger entry between startMonthIndex and inventionMonthIndex; inventionMonthIndex is the knowledge_invented event month; reinvention-after-loss pairs each staged seed knowledge_lost with a traceable same-seed, same-knowledgeId reinvention at inventionMonthIndex >= loss monthIndex.',
    components: {
      natural: { evidenceKind: 'natural', protocol: naturalProtocol, seeds: naturalResults },
      staged: {
        evidenceKind: 'staged',
        protocol: stagedProtocol,
        seeds: stagedResults,
        fixtureDesign: M6_STAGED_KNOWLEDGE_PLANS,
      },
    },
    seeds: [
      ...naturalResults.map((result) => ({ ...result, evidenceKind: 'natural' as const })),
      ...stagedResults.map((result) => ({ ...result, evidenceKind: 'staged' as const })),
    ],
  };
  const reportProblems = validateScenarioReport(report as unknown as Parameters<typeof validateScenarioReport>[0]);
  if (reportProblems.length > 0) throw new Error(`knowledge report failed self-validation: ${reportProblems.join('; ')}`);
  return { report, status };
}

// ---------------------------------------------------------------------------
// S-D village (player command path + staged NPC fixture)
// ---------------------------------------------------------------------------

function pointAt(state: M6WorldState, characterId: string): string | null {
  return state.characters.find((character) => String(character.characterId) === characterId)?.locationId ?? null;
}

/** Stages a governor at the target province when no eligible candidate is already located there. */
function ensureGovernorAtTarget(
  state: M6WorldState,
  actorId: string,
  parentSettlementId: string,
  targetProvinceId: string,
): { readonly state: M6WorldState; readonly governorId: string } {
  const parent = state.economy.settlements.find((settlement) => settlement.settlementId === parentSettlementId);
  if (parent === undefined) throw new Error(`missing parent settlement ${parentSettlementId}`);
  const officeHolders = new Set(state.politics.offices
    .map((office) => office.holderId)
    .filter((holder): holder is NonNullable<typeof holder> => holder !== null)
    .map(String));
  const candidates = state.characters
    .filter((candidate) => candidate.status === 'living'
      && candidate.ageMonths >= 192
      && String(candidate.characterId) !== actorId
      && !officeHolders.has(String(candidate.characterId))
      && state.politics.clanMemberships.some((membership) =>
        String(membership.characterId) === String(candidate.characterId) && membership.status === 'active'))
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  const located = candidates.find((candidate) =>
    candidate.locationId === parent.provinceId || candidate.locationId === targetProvinceId);
  if (located !== undefined) return { state, governorId: String(located.characterId) };
  const fallback = candidates[0];
  if (fallback === undefined) throw new Error('no eligible governor candidate');
  const governorId = String(fallback.characterId);
  const moved = stageM6State(state, (draft) => {
    const staged = draft.characters.find((character) => String(character.characterId) === governorId)!;
    staged.locationId = targetProvinceId;
  }, 'village governor placement');
  return { state: moved, governorId };
}

function runVillagePlayerSeed(input: {
  readonly seed: string;
  readonly months: number;
  readonly registry: Registry;
}): CommonSeedResult & {
  readonly findings: readonly M6VillageFinding[];
  readonly summary: M6VillageSeedSummary;
} {
  const { seed, months, registry } = input;
  const started = performance.now();
  let state = createM6World({ seed, registry });
  const actorId = String(state.politics.controlledCharacterId);
  const setupEvents: M6ArchiveEvent[] = [];
  const timelineEvents: M6ArchiveEvent[] = [];
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  let rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null = null;
  let maxEventsPerMonth = 0;
  let maxLedgerEntriesPerMonth = 0;
  const setupNotes: string[] = ['fresh M6 world (natural protocol seed m6-campaign-1), player command path'];

  const travel = applyScenarioCommand(state, {
    seed,
    label: 'village-travel',
    kind: 'start_free_travel',
    payload: { actingCharacterId: actorId, destinationProvinceId: TARGET_VILLAGE_PROVINCE },
  });
  let travelMonths = 0;
  if (travel.observation.status === 'applied') {
    state = travel.state;
    setupEvents.push(...travel.observation.events);
    timelineEvents.push(...travel.observation.events);
    while (travelMonths < months - 1 && pointAt(state, actorId) !== TARGET_VILLAGE_PROVINCE) {
      // Travel months use the same invariant-checked monthly drive as every
      // other seed; events, tick durations, caps and problems are accumulated.
      const outcome = driveM6Months({ seed, initialState: state, months: 1 });
      tickDurationsMs.push(...outcome.tickDurationsMs);
      timelineEvents.push(...outcome.events);
      invariantProblems.push(...outcome.invariantProblems);
      maxEventsPerMonth = Math.max(maxEventsPerMonth, outcome.maxEventsPerMonth);
      maxLedgerEntriesPerMonth = Math.max(maxLedgerEntriesPerMonth, outcome.maxLedgerEntriesPerMonth);
      if (outcome.rejection !== null) {
        rejection = outcome.rejection;
        setupNotes.push(`travel advance rejected at month ${outcome.rejection.monthIndex}: ${outcome.rejection.code}: ${outcome.rejection.message}`);
        break;
      }
      state = outcome.state;
      travelMonths += 1;
    }
    setupNotes.push(`player travelled via start_free_travel command to ${TARGET_VILLAGE_PROVINCE} in ${travelMonths} month(s)`);
  } else {
    setupNotes.push(`start_free_travel rejected (${travel.observation.code ?? travel.observation.status}); staging actor location at ${TARGET_VILLAGE_PROVINCE}`);
  }
  if (pointAt(state, actorId) !== TARGET_VILLAGE_PROVINCE) {
    state = stageM6State(state, (draft) => {
      const actor = draft.characters.find((character) => String(character.characterId) === actorId)!;
      actor.locationId = TARGET_VILLAGE_PROVINCE;
    }, `village player travel fallback ${seed}`);
  }
  const prepared = ensureGovernorAtTarget(state, actorId, S1, TARGET_VILLAGE_PROVINCE);
  state = prepared.state;
  const governorId = prepared.governorId;
  const governorHeldOfficeBefore = state.politics.offices.some((office) => String(office.holderId) === governorId);
  const found = applyScenarioCommand(state, {
    seed,
    label: 'found-village',
    kind: 'found_village',
    payload: {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: TARGET_VILLAGE_PROVINCE,
      governorCharacterId: governorId,
    },
  });
  if (found.observation.status !== 'applied') {
    setupNotes.push(`player found_village rejected: ${found.observation.code ?? found.observation.status} ${found.observation.message ?? ''}`);
  } else {
    state = found.state;
    setupEvents.push(...found.observation.events);
    timelineEvents.push(...found.observation.events);
    setupNotes.push('player found_village applied (trigger=player) and the run stopped after the founding month (protocol <=24 months)');
  }
  const findings: M6VillageFinding[] = setupEvents
    .filter((event) => event.type === 'village_founded')
    .map((event) => {
      const payload = eventPayload(event);
      return {
        seed,
        evidenceKind: 'natural',
        trigger: stringField(payload, 'trigger') === 'player' ? 'player' : 'emergence',
        settlementId: stringField(payload, 'settlementId') ?? '',
        parentSettlementId: stringField(payload, 'parentSettlementId') ?? '',
        provinceId: stringField(payload, 'provinceId') ?? '',
        governorCharacterId: stringField(payload, 'governorCharacterId') ?? '',
        governorHeldOfficeBefore,
        settlementsAfter: state.economy.settlements.length,
        officesAfter: state.politics.offices.length,
        villagesAfter: state.civics.villages.length,
        currencyAfter: totalCurrency(state),
        totalPopulationAfter: totalPopulation(state),
        monthIndex: event.monthIndex,
      };
    });
  const common = buildCommonSeedResult({
    seed,
    evidenceKind: 'natural',
    monthsRequested: months,
    monthsCompleted: state.clock.monthIndex,
    allowEarlyStop: true,
    finalState: state,
    allEvents: timelineEvents,
    tickDurationsMs,
    invariantProblems,
    rejection,
    maxEventsPerMonth: Math.max(maxEventsPerMonth, setupEvents.length),
    maxLedgerEntriesPerMonth: Math.max(maxLedgerEntriesPerMonth, state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length),
    setupNotes,
    setupEventCount: setupEvents.length,
    runtimeMs: performance.now() - started,
  });
  const summary: M6VillageSeedSummary = {
    seed,
    evidenceKind: 'natural',
    status: common.status,
    invariantProblems: common.invariantProblems,
    findings,
    currencyTotal: totalCurrency(state),
    totalPopulation: totalPopulation(state),
    settlements: state.economy.settlements.length,
    offices: state.politics.offices.length,
  };
  return { ...common, findings, summary };
}

function runVillageNpcSeed(input: {
  readonly seed: string;
  readonly months: number;
  readonly registry: Registry;
}): CommonSeedResult & {
  readonly findings: readonly M6VillageFinding[];
  readonly summary: M6VillageSeedSummary;
} {
  const { seed, months, registry } = input;
  const started = performance.now();
  const initialState = createM6World({ seed, registry });
  const setupNotes = [
    'staged scenario (protocol NPC fixture seed m6-found-1): fresh world already satisfies every NPC founding demand gate for 5 of 6 frozen settlements (population 1000, currency >=23, food >=30, adjacent free province, eligible governor); no state mutation was required and the run stops on the first village_founded month (<=24 months)',
  ];
  const findings: M6VillageFinding[] = [];
  const drive = driveM6Months({
    seed,
    initialState,
    months,
    stopOnMonth: (obs) => {
      const founded = obs.events.find((event) => event.type === 'village_founded');
      if (founded === undefined) return false;
      const payload = eventPayload(founded);
      const settlementId = stringField(payload, 'settlementId') ?? '';
      const governorCharacterId = stringField(payload, 'governorCharacterId') ?? '';
      const governorHeldOfficeBefore = obs.before.politics.offices.some((office) => String(office.holderId) === governorCharacterId);
      findings.push({
        seed,
        evidenceKind: 'staged',
        trigger: stringField(payload, 'trigger') === 'player' ? 'player' : 'emergence',
        settlementId,
        parentSettlementId: stringField(payload, 'parentSettlementId') ?? '',
        provinceId: stringField(payload, 'provinceId') ?? '',
        governorCharacterId,
        governorHeldOfficeBefore,
        settlementsAfter: obs.after.economy.settlements.length,
        officesAfter: obs.after.politics.offices.length,
        villagesAfter: obs.after.civics.villages.length,
        currencyAfter: totalCurrency(obs.after),
        totalPopulationAfter: totalPopulation(obs.after),
        monthIndex: obs.monthIndex,
      });
      return true;
    },
  });
  const common = buildCommonSeedResult({
    seed,
    evidenceKind: 'staged',
    monthsRequested: months,
    monthsCompleted: drive.monthsCompleted,
    allowEarlyStop: true,
    finalState: drive.state,
    allEvents: drive.events,
    tickDurationsMs: drive.tickDurationsMs,
    invariantProblems: drive.invariantProblems,
    rejection: drive.rejection,
    maxEventsPerMonth: drive.maxEventsPerMonth,
    maxLedgerEntriesPerMonth: drive.maxLedgerEntriesPerMonth,
    setupNotes,
    setupEventCount: 0,
    runtimeMs: performance.now() - started,
  });
  const summary: M6VillageSeedSummary = {
    seed,
    evidenceKind: 'staged',
    status: common.status,
    invariantProblems: common.invariantProblems,
    findings,
    currencyTotal: totalCurrency(drive.state),
    totalPopulation: totalPopulation(drive.state),
    settlements: drive.state.economy.settlements.length,
    offices: drive.state.politics.offices.length,
  };
  return { ...common, findings, summary };
}

export function runVillageScenario(options: {
  readonly playerSeed: string;
  readonly npcSeed: string;
  readonly months: number;
  readonly registry: Registry;
}): {
  readonly report: Record<string, unknown>;
  readonly status: 'passed' | 'failed';
} {
  const player = runVillagePlayerSeed({ seed: options.playerSeed, months: options.months, registry: options.registry });
  const npc = runVillageNpcSeed({ seed: options.npcSeed, months: options.months, registry: options.registry });
  const playerProtocol = buildProtocolStamp({
    seeds: [options.playerSeed],
    expectedSeeds: M6_PROTOCOL_SEEDS.villagePlayer,
    months: options.months,
    expectedMonths: M6_PROTOCOL_MONTHS.village,
  });
  const npcProtocol = buildProtocolStamp({
    seeds: [options.npcSeed],
    expectedSeeds: M6_PROTOCOL_SEEDS.villageNpc,
    months: options.months,
    expectedMonths: M6_PROTOCOL_MONTHS.village,
  });
  const combinedProtocol: ReturnType<typeof buildProtocolStamp> = {
    seeds: [options.playerSeed, options.npcSeed],
    expectedSeeds: [...M6_PROTOCOL_SEEDS.villagePlayer, ...M6_PROTOCOL_SEEDS.villageNpc],
    seedsFrozen: playerProtocol.seedsFrozen && npcProtocol.seedsFrozen,
    months: options.months,
    expectedMonths: M6_PROTOCOL_MONTHS.village,
    monthsMatchProtocol: playerProtocol.monthsMatchProtocol && npcProtocol.monthsMatchProtocol,
    protocolCompliant: playerProtocol.protocolCompliant && npcProtocol.protocolCompliant,
  };
  const evaluation = evaluateVillageGate({ player: [player.summary], npc: [npc.summary] });
  const invariantProblems = [
    ...player.invariantProblems.map((problem) => `${player.seed}: ${problem}`),
    ...npc.invariantProblems.map((problem) => `${npc.seed}: ${problem}`),
  ];
  const status: 'passed' | 'failed' = evaluation.gate.status === 'passed'
    && invariantProblems.length === 0 && combinedProtocol.protocolCompliant ? 'passed' : 'failed';
  const report = {
    schemaVersion: 'm6-scenario-report@1',
    id: 'M6-T-22',
    gateId: 'M6-AC-04',
    scenario: 'village',
    evidenceKind: M6_SCENARIO_EVIDENCE_KIND.village,
    status,
    protocol: combinedProtocol,
    gate: evaluation.gate,
    uiPathCoveredByCli: false,
    uiPathDisclosure: 'The CLI scenario covers the player travel (start_free_travel) + found_village command path and the staged NPC fixture; the UI create-world/found-village path is covered by smoke:m6 (C14) and reviewer real-browser QA (C16), not by this tool.',
    invariantProblems,
    components: {
      player: { evidenceKind: 'natural', protocol: playerProtocol, seeds: [player] },
      npc: { evidenceKind: 'staged', protocol: npcProtocol, seeds: [npc] },
    },
    seeds: [{ ...player, evidenceKind: 'natural' as const }, { ...npc, evidenceKind: 'staged' as const }],
  };
  const reportProblems = validateScenarioReport(report as unknown as Parameters<typeof validateScenarioReport>[0]);
  if (reportProblems.length > 0) throw new Error(`village report failed self-validation: ${reportProblems.join('; ')}`);
  return { report, status };
}

// ---------------------------------------------------------------------------
// Markdown rendering and CLI
// ---------------------------------------------------------------------------

function gateMarkdown(gate: unknown): string[] {
  const typed = gate as { gate: string; status: string; checks: readonly { id: string; ok: boolean; detail: string }[] };
  return [
    `- Gate \`${typed.gate}\`: **${typed.status.toUpperCase()}**`,
    ...typed.checks.map((check) => `  - [${check.ok ? 'x' : ' '}] \`${check.id}\` — ${check.detail}`),
  ];
}

export function renderScenarioMarkdown(report: Record<string, unknown>): string {
  const lines: string[] = [
    `# M6 scenario report — ${String(report.scenario)} (${String(report.id)})`,
    '',
    `- Status: **${String(report.status).toUpperCase()}**`,
    `- Evidence kind: \`${String(report.evidenceKind)}\``,
    `- Gate: ${String(report.gateId)}`,
  ];
  const protocol = report.protocol as {
    seeds?: readonly string[];
    seedsFrozen?: boolean;
    months?: number;
    monthsMatchProtocol?: boolean;
    protocolCompliant?: boolean;
  } | undefined;
  if (protocol !== undefined) {
    lines.push(
      `- Protocol compliant: \`${String(protocol.protocolCompliant)}\` (seeds frozen: \`${String(protocol.seedsFrozen)}\`; months match: \`${String(protocol.monthsMatchProtocol)}\`)`,
      `- Seeds: ${(protocol.seeds ?? []).join(', ')}; months: ${String(protocol.months)}`,
    );
  }
  const invariantProblems = report.invariantProblems as readonly string[] | undefined;
  lines.push(`- Invariant problems: ${invariantProblems?.length ?? 0}`);
  if (typeof report.disclosure === 'string' && report.disclosure.length > 0) {
    lines.push(`- Disclosure: ${report.disclosure}`);
  }
  lines.push('', '## Gate checks', ...gateMarkdown(report.gate));
  if (invariantProblems !== undefined && invariantProblems.length > 0) {
    lines.push('', '## Invariant failures (scenario FAILED — not a valid collapse)');
    for (const problem of invariantProblems.slice(0, 20)) lines.push(`- ${problem}`);
    if (invariantProblems.length > 20) lines.push(`- … ${invariantProblems.length - 20} more (see report.json)`);
  }
  const seedRoles = report.seedRoles as readonly {
    seed: string;
    staging: string;
    evidenceKind?: string;
    playerOrNpc?: string;
  }[] | undefined;
  if (seedRoles !== undefined && seedRoles.length > 0) {
    lines.push('', '## Seed roles');
    for (const role of seedRoles) {
      lines.push(`- ${role.seed}: staging=\`${role.staging}\`, role=\`${role.playerOrNpc ?? role.staging}\` (${role.evidenceKind ?? 'staged'})`);
    }
  }
  const seeds = report.seeds as readonly {
    seed: string;
    evidenceKind: string;
    status: string;
    monthsCompleted: number;
    monthsRequested: number;
    finalStateHash: string | null;
    tickLatencyMs?: { p50: number; p95: number; p99: number; count: number };
    stateSummary?: Record<string, number>;
    signals?: M6SignalSummary;
    replacementHints?: never;
  }[] | undefined;
  if (seeds !== undefined) {
    lines.push('', '## Per-seed results');
    for (const seed of seeds) {
      lines.push(
        '',
        `### ${seed.seed} (${seed.evidenceKind}) — **${seed.status}**`,
        `- months: ${seed.monthsCompleted}/${seed.monthsRequested}; hash: \`${seed.finalStateHash ?? 'none'}\``,
      );
      if (seed.tickLatencyMs !== undefined && seed.tickLatencyMs.count > 0) {
        lines.push(`- tick ms p50/p95/p99: ${seed.tickLatencyMs.p50.toFixed(1)} / ${seed.tickLatencyMs.p95.toFixed(1)} / ${seed.tickLatencyMs.p99.toFixed(1)} (samples=${seed.tickLatencyMs.count})`);
      }
      if (seed.stateSummary !== undefined) {
        lines.push(`- currency ${seed.stateSummary.currencyTotal}; pop ${seed.stateSummary.totalPopulation} + casualties ${seed.stateSummary.casualtiesTotal}; settlements ${seed.stateSummary.settlements}; offices ${seed.stateSummary.offices}`);
      }
      const signals = seed.signals;
      if (signals !== undefined) {
        lines.push(`- first institution month: ${String(signals.firstInstitutionMonth)}; first emergence institution month: ${String(signals.firstEmergenceInstitutionMonth)}`);
        lines.push(`- institutions any/emergence: ${signals.institutionFoundedAny}/${signals.institutionFoundedEmergence}; villages player/NPC: ${signals.playerVillageFoundings}/${signals.npcVillageFoundings}; wars declared/shortages: ${signals.warDeclared}/${signals.warSupplyShortages}`);
        lines.push(`- knowledge invented: ${signals.knowledgeInvented.map((entry) => `${entry.knowledgeId.slice(-2)}:${entry.origin}@${entry.monthIndex}`).join(', ') || 'none'}; lost: ${signals.knowledgeLost.map((entry) => `${entry.knowledgeId.slice(-2)}:${entry.reason}@${entry.monthIndex}`).join(', ') || 'none'}`);
        lines.push(signals.nationChangeTimeline.length > 0
          ? `- nation change timeline: ${signals.nationChangeTimeline.map((entry) => `${entry.monthIndex}:${entry.type}:${entry.reason}:${entry.triggerIds.join('+')}`).join(' | ')}`
          : '- nation change timeline: none');
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

interface CliOptions {
  readonly scenario: M6ScenarioName | 'all';
  readonly seeds: readonly string[] | null;
  readonly months: number | null;
  readonly output: string | null;
  readonly help: boolean;
}

const DEFAULT_OUTPUT_ROOT = 'artifacts/m6-scenarios';

function parseArgs(args: readonly string[]): CliOptions {
  let scenario: M6ScenarioName | 'all' = 'all';
  let seeds: readonly string[] | null = null;
  let months: number | null = null;
  let output: string | null = null;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--scenario' && args[index + 1]) {
      const value = args[++index]!;
      if (value !== 'all' && !(M6_SCENARIO_NAMES as readonly string[]).includes(value)) {
        throw new Error(`Unknown scenario ${value}; expected one of ${[...M6_SCENARIO_NAMES, 'all'].join(', ')}`);
      }
      scenario = value as M6ScenarioName | 'all';
    } else if (argument === '--seeds' && args[index + 1]) {
      seeds = args[++index]!.split(',').map((seed) => seed.trim()).filter((seed) => seed.length > 0);
    } else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { scenario, seeds, months, output, help };
}

export function helpText(): string {
  return [
    'Usage: npm run report:m6:scenarios -- --scenario <emergence|war|knowledge|village|all>',
    '       [--seeds <csv>] [--months <n>] [--output <dir>] [--help]',
    '',
    'Runs the M6 fixed-seed acceptance scenarios through the real M6 engine and writes JSON + Markdown',
    `reports under ${DEFAULT_OUTPUT_ROOT}/<scenario>/ (one report.json + report.md per scenario).`,
    'Every month asserts I-01..I-12 and the currency=144 / population+casualties=6000 / 2,050 event /',
    '540 ledger caps; any violation marks the seed and report FAILED (never a valid collapse).',
    '',
    '--scenario  scenario to run (default all): emergence (S-A, M6-T-19), war (S-B, M6-T-20),',
    '            knowledge (S-C, M6-T-21), village (S-D, M6-T-22)',
    '--seeds     comma-separated override seeds (stamps seedsFrozen=false; acceptance requires the frozen protocol seeds)',
    '--months    override months (stamps monthsMatchProtocol=false unless equal to the protocol default)',
    '--output    artifact root (default artifacts/m6-scenarios)',
    '--help      print this help and exit',
    '',
    `Frozen protocol seeds: emergence=${M6_PROTOCOL_SEEDS.emergence.join(',')}; war=${M6_PROTOCOL_SEEDS.war.join(',')};`,
    `knowledge natural=${M6_PROTOCOL_SEEDS.knowledgeNatural.join(',')} staged=${M6_PROTOCOL_SEEDS.knowledgeStaged.join(',')};`,
    `village player=${M6_PROTOCOL_SEEDS.villagePlayer.join(',')} npc=${M6_PROTOCOL_SEEDS.villageNpc.join(',')}.`,
    `Protocol months: emergence ${M6_PROTOCOL_MONTHS.emergence}, war ${M6_PROTOCOL_MONTHS.war}, knowledge natural ${M6_PROTOCOL_MONTHS.knowledgeNatural} / staged ${M6_PROTOCOL_MONTHS.knowledgeStaged}, village ${M6_PROTOCOL_MONTHS.village}.`,
    'Scenario long runs are excluded from `npm test` and `npm run check`.',
  ].join('\n');
}

export interface M6ScenarioRunOutput {
  readonly scenario: M6ScenarioName;
  readonly status: 'passed' | 'failed';
  readonly report: Record<string, unknown>;
}

export function runM6ScenarioReport(options: {
  readonly scenario: M6ScenarioName | 'all';
  readonly seeds?: readonly string[] | null;
  readonly months?: number | null;
}): M6ScenarioRunOutput[] {
  const registry = createM6ContentRegistry();
  const outputs: M6ScenarioRunOutput[] = [];
  const scenarios: readonly M6ScenarioName[] = options.scenario === 'all' ? M6_SCENARIO_NAMES : [options.scenario];
  for (const scenario of scenarios) {
    const seeds = options.seeds ?? null;
    if (scenario === 'emergence') {
      const result = runEmergenceScenario({
        seeds: seeds ?? M6_PROTOCOL_SEEDS.emergence,
        months: options.months ?? M6_PROTOCOL_MONTHS.emergence,
        registry,
      });
      outputs.push({ scenario, status: result.status, report: result.report });
    } else if (scenario === 'war') {
      const result = runWarScenario({
        seeds: seeds ?? M6_PROTOCOL_SEEDS.war,
        months: options.months ?? M6_PROTOCOL_MONTHS.war,
        registry,
      });
      outputs.push({ scenario, status: result.status, report: result.report });
    } else if (scenario === 'knowledge') {
      const result = runKnowledgeScenario({
        naturalSeeds: seeds ?? M6_PROTOCOL_SEEDS.knowledgeNatural,
        stagedSeeds: seeds === null ? M6_PROTOCOL_SEEDS.knowledgeStaged : seeds,
        naturalMonths: options.months ?? M6_PROTOCOL_MONTHS.knowledgeNatural,
        stagedMonths: options.months ?? M6_PROTOCOL_MONTHS.knowledgeStaged,
        registry,
      });
      outputs.push({ scenario, status: result.status, report: result.report });
    } else {
      const result = runVillageScenario({
        playerSeed: seeds?.[0] ?? M6_PROTOCOL_SEEDS.villagePlayer[0]!,
        npcSeed: seeds?.[1] ?? M6_PROTOCOL_SEEDS.villageNpc[0]!,
        months: options.months ?? M6_PROTOCOL_MONTHS.village,
        registry,
      });
      outputs.push({ scenario, status: result.status, report: result.report });
    }
  }
  return outputs;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const outputRoot = path.resolve(root, options.output ?? DEFAULT_OUTPUT_ROOT);
  const started = performance.now();
  const outputs = runM6ScenarioReport({
    scenario: options.scenario,
    seeds: options.seeds,
    months: options.months,
  });
  const wallRuntimeMs = performance.now() - started;
  const metadata = {
    command: `npm run report:m6:scenarios --${options.scenario === 'all' ? '' : ` --scenario ${options.scenario}`}${options.seeds === null ? '' : ` --seeds ${options.seeds.join(',')}`}${options.months === null ? '' : ` --months ${options.months}`}`,
    wallRuntimeMs: Math.round(wallRuntimeMs),
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim().length === 0,
    timestamp: new Date().toISOString(),
    engineVersion: M6_ENGINE_VERSION,
    contentPack: M6_CONTENT_PACK_VERSION,
    contentHash: M6_CONTENT_HASH,
    m6EventTypes: M6_EVENT_TYPES.length,
    runtime: runtimeDetails(),
    memory: memorySnapshot(),
    reportBytes: outputs.reduce((sum, output) => sum + measureJsonUtf8Bytes(output.report), 0),
    warExhaustionMonths: M6_WAR_EXHAUSTION_MONTHS,
  };
  for (const output of outputs) {
    const directory = path.join(outputRoot, output.scenario);
    mkdirSync(directory, { recursive: true });
    const report = { ...output.report, metadata };
    writeFileSync(path.join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(path.join(directory, 'report.md'), renderScenarioMarkdown(report));
    const gate = output.report.gate as { gate: string; status: string };
    process.stdout.write(`[${output.scenario}] status=${output.status} gate=${gate.gate}:${gate.status} report=${path.relative(root, path.join(directory, 'report.json'))}\n`);
  }
  if (outputs.some((output) => output.status !== 'passed')) process.exitCode = 1;
}

if (isEntryPoint()) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
