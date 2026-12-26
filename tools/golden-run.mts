import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  GOLDEN_SCENARIO_SEEDS,
  GOLDEN_UPDATE_HINT,
  diffSnapshots,
  formatGoldenMismatch,
  parseGoldenCliArgs,
  runGoldenScenario,
  type GoldenCheckpointEntry,
  type GoldenCommandEntry,
  type GoldenScenarioId,
  type GoldenSnapshot,
} from './golden-run-lib';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { createM6ContentRegistry } from '../src/simulation/core/m6Content';
import { createM7ContentRegistry, m7Content } from '../src/simulation/core/m7Content';
import { executeM7Command, type M7ArchiveBudgetContext } from '../src/simulation/core/m7Engine';
import { createM7WorldStateSchema, hashM7WorldState } from '../src/simulation/core/m7State';
import { createM7World } from '../src/simulation/core/m7WorldCreation';
import type { M7ArchiveEvent, M7WorldState } from '../src/simulation/core/m7Types';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../src/simulation/core/m7Budget';
import { createM8ContentRegistry } from '../src/simulation/core/m8Content';
import { executeM8Command, type M8ArchiveBudgetContext } from '../src/simulation/core/m8Engine';
import { createM8World, m8PrehistoryAdvanceCommandId } from '../src/simulation/core/m8WorldCreation';
import { hashM8WorldState } from '../src/simulation/core/m8State';
import {
  M8_CONTENT_PACK_VERSION,
  type M8ArchiveEvent,
  type M8BudgetClass,
  type M8WorldState,
} from '../src/simulation/core/m8Types';
import { M6_EVENT_BUDGET_CLASSES } from '../src/simulation/core/m6Types';
import { createM9ContentRegistry, M9_FROZEN_BASE_PACK_IDS } from '../src/simulation/core/m9Content';
import { advanceM9Month, type M9ArchiveBudgetContext as M9EngineArchiveBudgetContext } from '../src/simulation/core/m9Engine';
import { hashM9WorldState } from '../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_ID,
  M9_CONTENT_PACK_VERSION,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../src/simulation/core/m9Types';
import { createM9ScenarioWorld, createM9World } from '../src/simulation/core/m9WorldCreation';
import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
} from '../src/modding/m9ModResolution';
import { validateM9ModPackage, type M9ModContent } from '../src/modding/m9Package';
import { derivePoliticsAuthority } from '../src/simulation/politics/authority';
import {
  advanceM6Month,
  executeM6Command,
  type M6ArchiveBudgetContext,
  type M6CommandResult,
} from '../src/simulation/core/m6Engine';
import { hashM6WorldState, createM6WorldStateSchema } from '../src/simulation/core/m6State';
import {
  M6_ENGINE_VERSION,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../src/simulation/core/m6Types';
import { createM6World } from '../src/simulation/core/m6WorldCreation';
import { M5_OFFICE_PROVINCE_BY_ID } from '../src/simulation/core/m5State';
import { HASH_VERSION } from '../src/simulation/core/hash';
import type { M3ArchivedContractFacts } from '../src/simulation/contracts/archiveFacts';
import type { ContentRegistry } from '../src/simulation/core/registry';

export const M6_GOLDEN_SCENARIO = 'm6-public-24m' as const;
export const M6_GOLDEN_SEED = 'm6-golden-1';
/** CLI-only M6 scenarios (design §8): not part of `npm test`, run by `npm run golden:run`. */
export const M6_CLI_GOLDEN_SCENARIOS = ['m6-staged-war-36m', 'm6-natural-emergence-120m'] as const;
export type M6CliGoldenScenario = (typeof M6_CLI_GOLDEN_SCENARIOS)[number];
const M6_CLI_GOLDEN_SEEDS: Readonly<Record<M6CliGoldenScenario, string>> = Object.freeze({
  'm6-staged-war-36m': 'm6-golden-staged-war-1',
  'm6-natural-emergence-120m': 'm6-golden-natural-1',
});
const M6_CLI_GOLDEN_MONTHS: Readonly<Record<M6CliGoldenScenario, number>> = Object.freeze({
  'm6-staged-war-36m': 36,
  'm6-natural-emergence-120m': 120,
});

function fixturePath(scenario: string): string {
  return path.join('tests', 'fixtures', `golden-run-${scenario}.json`);
}

function serialize(snapshot: GoldenSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

function formatElapsed(ms: number): string {
  return ms >= 1_000 ? `${(ms / 1_000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

interface ResultRow {
  readonly scenario: string;
  readonly seed: string;
  readonly hash: string;
  readonly elapsed: string;
  readonly result: 'PASS' | 'FAIL';
}

interface M6GoldenContext {
  readonly seed: string;
  readonly registry: ContentRegistry;
  readonly tracker: M6GoldenTracker;
  state: M6WorldState;
  readonly commands: GoldenCommandEntry[];
  readonly checkpoints: GoldenCheckpointEntry[];
  readonly controlledChain: string[];
  commandCounter: number;
}

const M6_WORLD_SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);

function eventBudgetFields(event: M6ArchiveEvent): {
  readonly budgetClass: M6BudgetClass;
  readonly commandExecutionId: string | null;
} | null {
  const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
  if (typeof candidate.budgetClass !== 'string') return null;
  if (typeof candidate.commandExecutionId !== 'string' && candidate.commandExecutionId !== null) return null;
  return {
    budgetClass: candidate.budgetClass as M6BudgetClass,
    commandExecutionId: candidate.commandExecutionId,
  };
}

function contractIdOf(event: M6ArchiveEvent): string | null {
  const participants = (event as { participants?: readonly { kind?: string; id?: string }[] }).participants ?? [];
  const participant = participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string');
  if (participant?.id) return participant.id;
  const payload = (event as { payload?: Record<string, unknown> }).payload;
  return typeof payload?.contractId === 'string' ? payload.contractId : null;
}

function settlementIdOf(event: M6ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  const payload = (event as { payload?: Record<string, unknown> }).payload;
  return typeof payload?.settlementId === 'string' ? payload.settlementId : null;
}

class M6GoldenTracker {
  readonly events: M6ArchiveEvent[];
  private monthEvents: M6ArchiveEvent[];

  constructor(state: M6WorldState) {
    this.events = [...state.events];
    this.monthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  }

  onAdvanceMonth(emitted: readonly M6ArchiveEvent[]): void {
    this.events.push(...emitted);
    this.monthEvents = [...emitted];
  }

  onCommand(emitted: readonly M6ArchiveEvent[]): void {
    this.events.push(...emitted);
    this.monthEvents.push(...emitted);
  }

  private contractFactsFor(state: M6WorldState): Readonly<Record<string, M3ArchivedContractFacts>> {
    return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as Readonly<Record<string, M3ArchivedContractFacts>>;
  }

  currentArchive(state: M6WorldState): M6ArchiveBudgetContext {
    const monthIndex = state.clock.monthIndex;
    const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
    const groups = new Map<string, M6ArchiveEvent[]>();
    for (const event of this.monthEvents) {
      const fields = eventBudgetFields(event);
      if (!fields || fields.commandExecutionId === null) continue;
      const group = groups.get(fields.commandExecutionId) ?? [];
      group.push(event);
      groups.set(fields.commandExecutionId, group);
    }
    const emissions: M6ArchiveBudgetContext['budget']['emissions'][number][] = [];
    for (const event of this.monthEvents) {
      const fields = eventBudgetFields(event);
      if (!fields) throw new Error(`m6 golden: event ${event.id} lacks M6 budget fields`);
      const { budgetClass, commandExecutionId } = fields;
      let source: M6ArchiveBudgetContext['budget']['emissions'][number]['source'];
      if (commandExecutionId === null) {
        source = budgetClass === 'initialization'
          ? 'initialization'
          : budgetClass === 'migration'
            ? 'migration'
            : 'ordinary_command';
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
        contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
        settlementId: budgetClass === 'economy_monthly' ? settlementIdOf(event) : null,
      });
    }
    return {
      worldId: state.worldId,
      headRevision: state.revision,
      contractFactsById: this.contractFactsFor(state),
      budget: {
        monthIndex,
        targetMonthStatus: 'current',
        unclassifiedLegacyEvents: 0,
        emissions,
        activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
        ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
        retainedLedgerSuffixCount: state.economy.ledger.length,
      },
    };
  }

  nextArchive(state: M6WorldState): M6ArchiveBudgetContext {
    const monthIndex = state.clock.monthIndex + 1;
    return {
      worldId: state.worldId,
      headRevision: state.revision,
      contractFactsById: this.contractFactsFor(state),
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
}

function assertM6GoldenStateValid(state: M6WorldState, label: string): void {
  const parsed = M6_WORLD_SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(`golden m6 ${label} violates the M6 schema: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
}

function m6ControlledCharacterId(ctx: M6GoldenContext): string {
  const controlled = ctx.state.politics.controlledCharacterId;
  if (controlled === null) throw new Error(`golden m6: no controlled character at month ${ctx.state.clock.monthIndex}`);
  return String(controlled);
}

function m6NextCommandId(ctx: M6GoldenContext): string {
  ctx.commandCounter += 1;
  return `cmd-m6-golden-${String(ctx.commandCounter).padStart(2, '0')}`;
}

function m6RecordCheckpoint(ctx: M6GoldenContext, label: string): void {
  assertM6GoldenStateValid(ctx.state, label);
  ctx.checkpoints.push({
    label,
    monthIndex: ctx.state.clock.monthIndex,
    revision: ctx.state.revision,
    hash: hashM6WorldState(ctx.state),
  });
}

function m6TrackControlled(ctx: M6GoldenContext): void {
  const next = ctx.state.politics.controlledCharacterId;
  if (next === null) return;
  const value = String(next);
  const previous = ctx.controlledChain[ctx.controlledChain.length - 1] ?? null;
  if (value !== previous) ctx.controlledChain.push(value);
}

function m6IssueCommand(
  ctx: M6GoldenContext,
  kind: string,
  payload: Record<string, unknown>,
): M6CommandResult {
  const actorId = m6ControlledCharacterId(ctx);
  const commandId = m6NextCommandId(ctx);
  const outcome = executeM6Command(ctx.state, {
    commandId,
    actorId,
    expectedRevision: ctx.state.revision,
    kind,
    payload,
  }, ctx.tracker.currentArchive(ctx.state));
  const result = outcome.result;
  ctx.commands.push({
    commandId,
    kind,
    status: result.status,
    code: result.status === 'rejected' ? result.code : null,
  });
  if (result.status === 'applied' || result.status === 'interrupted') {
    ctx.state = outcome.state;
    ctx.tracker.onCommand(result.events);
    m6TrackControlled(ctx);
  } else if (hashM6WorldState(outcome.state) !== hashM6WorldState(ctx.state)) {
    throw new Error(`golden m6: ${result.status} command ${commandId} mutated the world`);
  }
  return result;
}

function m6AdvanceOneMonth(ctx: M6GoldenContext): void {
  const outcome = advanceM6Month({
    state: ctx.state,
    archive: ctx.tracker.nextArchive(ctx.state),
    interruptionPolicy: 'none',
  });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}`
      : `status=${outcome.result.status}`;
    throw new Error(`golden m6: month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  ctx.state = outcome.state;
  ctx.tracker.onAdvanceMonth(outcome.result.events);
  m6TrackControlled(ctx);
}

function m6EventTypeCounts(events: readonly M6ArchiveEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => compareStableIds(left, right)));
}

function m6ChooseGovernor(state: M6WorldState, controlledId: string): string | null {
  const held = new Set(state.politics.offices
    .map((office) => office.holderId)
    .filter((id) => id !== null)
    .map((id) => String(id)));
  const candidates = state.characters
    .filter((character) => character.status === 'living'
      && character.ageMonths >= 192
      && !held.has(String(character.characterId))
      && String(character.characterId) !== controlledId
      && (character.locationId === 'shinobi-m1:location-hidden-leaf'
        || character.locationId === 'shinobi-m1:location-river-crossing')
      && state.politics.clanMemberships.some((membership) =>
        String(membership.characterId) === String(character.characterId) && membership.status === 'active'))
    .map((character) => String(character.characterId))
    .sort(compareStableIds);
  return candidates[0] ?? null;
}

function buildM6Snapshot(ctx: M6GoldenContext, scenario: string = M6_GOLDEN_SCENARIO): GoldenSnapshot {
  assertM6GoldenStateValid(ctx.state, 'final');
  const state = ctx.state;
  return {
    schema: 'golden-run/1',
    scenario: scenario as unknown as GoldenScenarioId,
    seed: ctx.seed,
    engineVersion: M6_ENGINE_VERSION,
    contentHash: ctx.registry.manifest().hash,
    hashVersion: HASH_VERSION,
    lifespanScaleBp: state.sandbox.lifespanScaleBp,
    commands: ctx.commands,
    checkpoints: ctx.checkpoints,
    final: {
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      eventSequence: state.eventSequence,
      hash: hashM6WorldState(state),
      livingCharacters: state.characters.filter((character) => character.status === 'living').length,
      deceasedCharacters: state.characters.filter((character) => character.status === 'deceased').length,
      eventCount: state.events.length,
      eventTypeCounts: m6EventTypeCounts(state.events),
      controlledChain: ctx.controlledChain,
    },
  };
}

/**
 * M6 public-command golden bot: fixed seed, 24 months, deterministic public
 * commands touching the new M6 command surface plus emergent NPC civics.
 * Exported so `tests/integration/golden-run.test.ts` can pin the snapshot.
 */
export function runM6GoldenScenario(): GoldenSnapshot {
  const registry = createM6ContentRegistry();
  const state = createM6World({ seed: M6_GOLDEN_SEED, registry });
  const controlled = state.politics.controlledCharacterId;
  const ctx: M6GoldenContext = {
    seed: M6_GOLDEN_SEED,
    registry,
    tracker: new M6GoldenTracker(state),
    state,
    commands: [],
    checkpoints: [],
    controlledChain: controlled === null ? [] : [String(controlled)],
    commandCounter: 0,
  };
  m6RecordCheckpoint(ctx, 'genesis');
  const controlledId = m6ControlledCharacterId(ctx);
  const s1 = 'shinobi-m3:settlement-s1';

  m6IssueCommand(ctx, 'found_institution', {
    actingCharacterId: controlledId,
    settlementId: s1,
    blueprintId: 'shinobi-m6:blueprint-granary',
  });
  // Rejection path: the granary already exists at S1.
  m6IssueCommand(ctx, 'found_institution', {
    actingCharacterId: controlledId,
    settlementId: s1,
    blueprintId: 'shinobi-m6:blueprint-granary',
  });
  m6IssueCommand(ctx, 'found_institution', {
    actingCharacterId: controlledId,
    settlementId: s1,
    blueprintId: 'shinobi-m6:blueprint-workshop',
  });

  m6AdvanceOneMonth(ctx);
  m6AdvanceOneMonth(ctx);
  m6IssueCommand(ctx, 'found_institution', {
    actingCharacterId: controlledId,
    settlementId: s1,
    blueprintId: 'shinobi-m6:blueprint-academy',
  });
  // The controlled character is not an academy scholar: deterministic rejection.
  m6IssueCommand(ctx, 'start_research', {
    actingCharacterId: controlledId,
    institutionId: 'institution_000002',
    knowledgeId: 'shinobi-m6:knowledge-05',
  });

  m6AdvanceOneMonth(ctx);
  m6IssueCommand(ctx, 'start_free_travel', {
    actingCharacterId: controlledId,
    destinationProvinceId: 'shinobi-m1:location-river-crossing',
  });
  let guard = 0;
  while (guard < 6 && ctx.state.clock.monthIndex < 24) {
    const controlledCharacter = ctx.state.characters.find((character) =>
      String(character.characterId) === controlledId);
    if (controlledCharacter?.locationId === 'shinobi-m1:location-river-crossing') break;
    m6AdvanceOneMonth(ctx);
    guard += 1;
  }
  if (ctx.state.politics.controlledCharacterId !== null) {
    const governor = m6ChooseGovernor(ctx.state, controlledId);
    if (governor !== null) {
      m6IssueCommand(ctx, 'found_village', {
        actingCharacterId: controlledId,
        parentSettlementId: s1,
        provinceId: 'shinobi-m1:location-river-crossing',
        governorCharacterId: governor,
      });
    }
    // Rejection path: the rival nation is not adjacent / lacks stock here.
    m6IssueCommand(ctx, 'declare_war', {
      actingCharacterId: controlledId,
      targetNationId: 'nation_000002',
    });
    // Rejection path: no such war exists.
    m6IssueCommand(ctx, 'propose_peace', {
      actingCharacterId: controlledId,
      warId: 'war_000001',
    });
  }

  while (ctx.state.clock.monthIndex < 24) {
    m6AdvanceOneMonth(ctx);
    const month = ctx.state.clock.monthIndex;
    if (month === 6 || month === 12 || month === 18 || month === 24) {
      m6RecordCheckpoint(ctx, `month-${month}`);
    }
  }
  return buildM6Snapshot(ctx);
}

/**
 * Staged war scenario (CLI-only): starts from a strict-schema staged state
 * with one active war between the two initial nations, then advances 36 months
 * so supply, campaigns, conquest/annexation, indemnity and truces are pinned
 * on a fixed seed. Staging guarantees the war path; it does not prove natural
 * war frequency.
 */
function runM6StagedWar36m(): GoldenSnapshot {
  const scenario = 'm6-staged-war-36m' as const;
  const seed = M6_CLI_GOLDEN_SEEDS[scenario];
  const registry = createM6ContentRegistry();
  const base = createM6World({ seed, registry });
  const draft = structuredClone(base) as M6WorldState;
  draft.civics.wars = [{
    warId: 'war_000001',
    aggressorNationId: 'nation_000001',
    defenderNationId: 'nation_000002',
    declaredMonthIndex: draft.clock.monthIndex,
    score: 0,
    cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
    vacantMonthsA: 0,
    vacantMonthsD: 0,
  }];
  draft.civics.nextWarSerial = 2;
  const parsed = M6_WORLD_SCHEMA.safeParse(draft);
  if (!parsed.success) {
    throw new Error(`golden m6 staged ${scenario} violates the M6 schema: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  const state = draft;
  const controlled = state.politics.controlledCharacterId;
  const ctx: M6GoldenContext = {
    seed,
    registry,
    tracker: new M6GoldenTracker(state),
    state,
    commands: [],
    checkpoints: [],
    controlledChain: controlled === null ? [] : [String(controlled)],
    commandCounter: 0,
  };
  m6RecordCheckpoint(ctx, 'genesis');
  while (ctx.state.clock.monthIndex < M6_CLI_GOLDEN_MONTHS[scenario]) {
    m6AdvanceOneMonth(ctx);
    const month = ctx.state.clock.monthIndex;
    if (month % 6 === 0) m6RecordCheckpoint(ctx, `month-${month}`);
  }
  return buildM6Snapshot(ctx, scenario);
}

/**
 * Natural emergence scenario (CLI-only): no commands, fixed seed, 120 months.
 * Pins natural institution emergence, knowledge invention/transmission and
 * village founding without staging.
 */
function runM6NaturalEmergence120m(): GoldenSnapshot {
  const scenario = 'm6-natural-emergence-120m' as const;
  const seed = M6_CLI_GOLDEN_SEEDS[scenario];
  const registry = createM6ContentRegistry();
  const state = createM6World({ seed, registry });
  const controlled = state.politics.controlledCharacterId;
  const ctx: M6GoldenContext = {
    seed,
    registry,
    tracker: new M6GoldenTracker(state),
    state,
    commands: [],
    checkpoints: [],
    controlledChain: controlled === null ? [] : [String(controlled)],
    commandCounter: 0,
  };
  m6RecordCheckpoint(ctx, 'genesis');
  while (ctx.state.clock.monthIndex < M6_CLI_GOLDEN_MONTHS[scenario]) {
    m6AdvanceOneMonth(ctx);
    const month = ctx.state.clock.monthIndex;
    if (month % 30 === 0) m6RecordCheckpoint(ctx, `month-${month}`);
  }
  return buildM6Snapshot(ctx, scenario);
}

function runM6CliGoldenScenario(scenario: M6CliGoldenScenario): GoldenSnapshot {
  switch (scenario) {
    case 'm6-staged-war-36m':
      return runM6StagedWar36m();
    case 'm6-natural-emergence-120m':
      return runM6NaturalEmergence120m();
  }
}

function runM6ScenarioCheck(input: {
  readonly scenario: string;
  readonly seed: string;
  readonly target: string;
  readonly mode: 'check' | 'update';
  readonly run: () => GoldenSnapshot;
  readonly rows: ResultRow[];
  readonly failures: string[];
}): void {
  const started = performance.now();
  let snapshot: GoldenSnapshot;
  try {
    snapshot = input.run();
  } catch (error) {
    input.rows.push({
      scenario: input.scenario,
      seed: input.seed,
      hash: '-',
      elapsed: formatElapsed(performance.now() - started),
      result: 'FAIL',
    });
    input.failures.push(`[${input.scenario}] 运行失败: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const elapsed = formatElapsed(performance.now() - started);
  if (input.mode === 'update') {
    mkdirSync(path.dirname(path.resolve(input.target)), { recursive: true });
    writeFileSync(input.target, serialize(snapshot), 'utf8');
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'PASS' });
    console.log(`已写入快照: ${input.target}`);
    return;
  }
  let expected: GoldenSnapshot | null = null;
  try {
    expected = JSON.parse(readFileSync(input.target, 'utf8')) as GoldenSnapshot;
  } catch (error) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'FAIL' });
    input.failures.push(`[${input.scenario}] 无法读取快照 ${input.target}: ${error instanceof Error ? error.message : String(error)}\n${GOLDEN_UPDATE_HINT}`);
  }
  if (expected === null) return;
  const diff = diffSnapshots(expected, snapshot);
  if (diff === null) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'PASS' });
  } else {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'FAIL' });
    input.failures.push(formatGoldenMismatch(diff, input.scenario));
  }
}

// ---------------------------------------------------------------------------
// M7 supernatural golden scenarios (design §7/§9, C12 registration)
// ---------------------------------------------------------------------------

export const M7_GOLDEN_SCENARIO = 'm7-public-24m' as const;
export const M7_CLI_GOLDEN_SCENARIOS = ['m7-staged-ruin-24m'] as const;
export type M7CliGoldenScenario = (typeof M7_CLI_GOLDEN_SCENARIOS)[number];
const M7_GOLDEN_SEED = 'm7-golden-public-1';
const M7_CLI_GOLDEN_SEEDS: Readonly<Record<M7CliGoldenScenario, string>> = Object.freeze({
  'm7-staged-ruin-24m': 'm7-golden-staged-ruin-1',
});
const M7_CLI_GOLDEN_MONTHS: Readonly<Record<M7CliGoldenScenario, number>> = Object.freeze({
  'm7-staged-ruin-24m': 24,
});

const M7_REGISTRY = createM7ContentRegistry();
const M7_PACK = m7Content(M7_REGISTRY);
const M7_WORLD_SCHEMA = createM7WorldStateSchema(M7_PACK);
const M7_SETTLEMENT_IDS = ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
  'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'] as const;

interface M7GoldenMonthRecord {
  readonly monthIndex: number;
  readonly revision: number;
  readonly hash: string;
  readonly eventCount: number;
  readonly eventsThisMonth: number;
  readonly commandStatuses: readonly string[];
}

export interface M7GoldenSnapshot {
  readonly scenario: string;
  readonly seed: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentPack: string;
  readonly months: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalEventCount: number;
  readonly finalHash: string;
  readonly records: readonly M7GoldenMonthRecord[];
}

function m7ContractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function m7CurrentArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M7ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M7ArchiveEvent[]>();
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(entry.budgetClass)) continue;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: M7BudgetSource;
    if (entry.commandExecutionId === null) {
      source = entry.budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (entry.commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (entry.budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (entry.budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (entry.budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(entry.commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const contractParticipant = ((event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [])
      .find((participant) => participant.kind === 'contract' && typeof participant.id === 'string');
    emissions.push({
      budgetClass: entry.budgetClass as M7BudgetClass,
      source,
      commandExecutionId: entry.commandExecutionId,
      contractId: entry.budgetClass === 'contract_monthly'
        ? (contractParticipant?.id ?? (typeof payload?.contractId === 'string' ? payload.contractId : null))
        : null,
      settlementId: entry.budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m7ContractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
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

function m7PermissionsOf(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

/**
 * Runs the M7 public-command bot for `months` months. The monthly command
 * dispatch mirrors tests/integration/m7GoldenPublic24m.test.ts (the fixture
 * `golden-run-m7-public-24m.json` is the authoritative baseline for both).
 */
function runM7GoldenBot(scenario: string, seed: string, months: number, initial: M7WorldState): M7GoldenSnapshot {
  let state = initial;
  let counter = 0;
  const records: M7GoldenMonthRecord[] = [];
  for (let month = 0; month < months; month += 1) {
    const statuses: string[] = [];
    const issue = (kind: string, payload: Record<string, unknown>): void => {
      counter += 1;
      const outcome = executeM7Command(state, {
        commandId: `${seed}:${counter}`,
        actorId: state.politics.controlledCharacterId!,
        expectedRevision: state.revision,
        kind,
        payload,
      }, m7CurrentArchive(state));
      if (outcome.result.status === 'rejected') {
        statuses.push(`${kind}:rejected:${outcome.result.code}`);
      } else {
        statuses.push(`${kind}:${outcome.result.status}`);
        state = outcome.state;
      }
    };
    const actor = (): string => state.politics.controlledCharacterId!;
    const actorChar = () => state.characters.find((character) => character.characterId === actor())!;
    const visitedRealm = state.supernatural.realms.find((realm) => realm.visitorCharacterId === actor());
    if (visitedRealm !== undefined) {
      issue('leave_realm', { actingCharacterId: actor(), realmId: visitedRealm.realmId });
    } else {
      const here = actorChar();
      const homeRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === here.locationId);
      if (homeRuin !== undefined) {
        issue('explore_ruin', {
          actingCharacterId: actor(),
          ruinId: homeRuin.ruinId,
          approach: month % 2 === 0 ? 'cautious' : 'bold',
        });
      }
      const homeCreature = state.supernatural.creatures.find((creature) =>
        creature.provinceId === here.locationId && creature.status === 'active');
      if (homeCreature !== undefined) {
        issue('confront_creature', {
          actingCharacterId: actor(),
          creatureId: homeCreature.creatureId,
          approach: month % 3 === 0 ? 'slay' : 'drive_off',
        });
      }
      const ownPact = state.supernatural.pacts.find((pact) => pact.partnerCharacterId === actor());
      if (ownPact !== undefined) {
        issue('break_pact', { actingCharacterId: actor(), pactId: ownPact.pactId });
      } else {
        const patron = state.supernatural.ruins.find((ruin) =>
          ruin.provinceId === actorChar().locationId && ruin.wardBroken);
        const settlementId = M7_SETTLEMENT_IDS.find((id) => m7PermissionsOf(state, actor()).includes(`account.spend:${id}`));
        if (patron !== undefined && settlementId !== undefined) {
          issue('offer_pact', {
            actingCharacterId: actor(),
            kind: 'spirit_covenant',
            patronRef: { kind: 'ruin', id: patron.ruinId },
            settlementId,
          });
        }
      }
      const held = state.supernatural.artifacts.find((artifact) =>
        artifact.holder.kind === 'character' && artifact.holder.id === actor());
      if (held !== undefined) {
        const recipient = state.characters.find((character) =>
          character.characterId !== actor()
          && character.status === 'living'
          && !state.supernatural.realms.some((realm) => realm.realmLocationId === character.locationId));
        if (recipient !== undefined) {
          issue('transfer_artifact', {
            actingCharacterId: actor(),
            artifactId: held.artifactId,
            recipientCharacterId: recipient.characterId,
          });
        }
      }
      const entryRealm = state.supernatural.realms.find((realm) => {
        const gate = state.supernatural.ruins.find((ruin) => ruin.ruinId === realm.gateRuinId);
        return gate !== undefined && gate.provinceId === actorChar().locationId
          && realm.status === 'open' && realm.visitorCharacterId === null;
      });
      if (entryRealm !== undefined) {
        issue('enter_realm', { actingCharacterId: actor(), realmId: entryRealm.realmId });
      }
    }
    counter += 1;
    const advanceOutcome = executeM7Command(state, {
      commandId: `${seed}:${counter}`,
      actorId: actor(),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, m7CurrentArchive(state));
    if (advanceOutcome.result.status !== 'applied') {
      throw new Error(`golden m7 ${scenario}: month ${month + 1} advance did not apply: ${advanceOutcome.result.status}`);
    }
    state = advanceOutcome.state;
    statuses.push(`advance:${advanceOutcome.result.status}`);
    records.push({
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      hash: hashM7WorldState(state),
      eventCount: state.events.length,
      eventsThisMonth: state.events.filter((event) => event.monthIndex === state.clock.monthIndex).length,
      commandStatuses: statuses,
    });
  }
  return {
    scenario,
    seed,
    engineVersion: state.engineVersion,
    schemaVersion: state.schemaVersion,
    contentPack: 'shinobi-m7@1.0.0',
    months,
    finalMonthIndex: state.clock.monthIndex,
    finalRevision: state.revision,
    finalEventCount: state.events.length,
    finalHash: hashM7WorldState(state),
    records,
  };
}

/** M7 public-command 24-month golden baseline (seed `m7-golden-public-1`). */
function runM7Public24m(): M7GoldenSnapshot {
  const state = createM7World({ seed: M7_GOLDEN_SEED, registry: M7_REGISTRY });
  return runM7GoldenBot(M7_GOLDEN_SCENARIO, M7_GOLDEN_SEED, 24, state);
}

/**
 * Staged ruin CLI scenario: opens every ruin and realm at erosion month 118
 * and places the controlled character at the lowest-id ruin's province so the
 * 24 months pin ruin collapse/artifact destruction, exploration rejections,
 * pact and confrontation paths on a fixed seed, plus realm gate rejection
 * (all 24 enter_realm attempts are rejected with REALM_GATE_AHEAD).
 * This scenario does NOT carry the realm success path: that coverage is owned
 * by the S-D scenario (`report:m7:scenarios -- --scenario realm`) and the
 * real-engine command matrix (tests/integration/m7Commands.test.ts).
 */
function runM7StagedRuin24m(): M7GoldenSnapshot {
  const scenario: M7CliGoldenScenario = 'm7-staged-ruin-24m';
  const seed = M7_CLI_GOLDEN_SEEDS[scenario];
  const base = createM7World({ seed, registry: M7_REGISTRY });
  const draft = structuredClone(base) as M7WorldState;
  draft.supernatural.ruins = draft.supernatural.ruins.map((ruin) => ({
    ...ruin,
    status: 'open' as const,
    wardBroken: true,
    erosionMonths: 118,
  }));
  draft.supernatural.realms = draft.supernatural.realms.map((realm) => ({
    ...realm,
    status: 'open' as const,
  }));
  const targetRuin = [...draft.supernatural.ruins]
    .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
  const controlled = draft.politics.controlledCharacterId;
  draft.characters = draft.characters.map((character) => character.characterId === controlled
    ? { ...character, locationId: targetRuin.provinceId }
    : character);
  const parsed = M7_WORLD_SCHEMA.safeParse(draft);
  if (!parsed.success) {
    throw new Error(`golden m7 staged ${scenario} violates the M7 schema: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return runM7GoldenBot(scenario, seed, M7_CLI_GOLDEN_MONTHS[scenario], draft);
}

function runM7CliGoldenScenario(scenario: M7CliGoldenScenario): M7GoldenSnapshot {
  switch (scenario) {
    case 'm7-staged-ruin-24m':
      return runM7StagedRuin24m();
  }
}

function diffM7Snapshots(expected: M7GoldenSnapshot, actual: M7GoldenSnapshot): string | null {
  const metadata: readonly (keyof M7GoldenSnapshot)[] = [
    'scenario', 'seed', 'engineVersion', 'schemaVersion', 'contentPack', 'months',
    'finalMonthIndex', 'finalRevision', 'finalEventCount', 'finalHash',
  ];
  for (const key of metadata) {
    if (JSON.stringify(expected[key]) !== JSON.stringify(actual[key])) {
      return `${String(key)}: ${JSON.stringify(expected[key])} !== ${JSON.stringify(actual[key])}`;
    }
  }
  const count = Math.max(expected.records.length, actual.records.length);
  for (let index = 0; index < count; index += 1) {
    if (JSON.stringify(expected.records[index]) !== JSON.stringify(actual.records[index])) {
      return `records[${index}]: ${JSON.stringify(expected.records[index])} !== ${JSON.stringify(actual.records[index])}`;
    }
  }
  return null;
}

function runM7ScenarioCheck(input: {
  readonly scenario: string;
  readonly seed: string;
  readonly target: string;
  readonly mode: 'check' | 'update';
  readonly run: () => M7GoldenSnapshot;
  readonly rows: ResultRow[];
  readonly failures: string[];
}): void {
  const started = performance.now();
  let snapshot: M7GoldenSnapshot;
  try {
    snapshot = input.run();
  } catch (error) {
    input.rows.push({
      scenario: input.scenario,
      seed: input.seed,
      hash: '-',
      elapsed: formatElapsed(performance.now() - started),
      result: 'FAIL',
    });
    input.failures.push(`[${input.scenario}] 运行失败: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const elapsed = formatElapsed(performance.now() - started);
  if (input.mode === 'update') {
    mkdirSync(path.dirname(path.resolve(input.target)), { recursive: true });
    writeFileSync(input.target, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'PASS' });
    console.log(`已写入快照: ${input.target}`);
    return;
  }
  let expected: M7GoldenSnapshot | null = null;
  try {
    expected = JSON.parse(readFileSync(input.target, 'utf8')) as M7GoldenSnapshot;
  } catch (error) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'FAIL' });
    input.failures.push(`[${input.scenario}] 无法读取快照 ${input.target}: ${error instanceof Error ? error.message : String(error)}\n${GOLDEN_UPDATE_HINT}`);
  }
  if (expected === null) return;
  const diff = diffM7Snapshots(expected, snapshot);
  if (diff === null) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'PASS' });
  } else {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'FAIL' });
    input.failures.push(`golden run 不匹配 (${input.scenario})：第一处差异 ${diff}\n${GOLDEN_UPDATE_HINT}`);
  }
}

// ---------------------------------------------------------------------------
// M8 golden scenarios (design §10, C9c registration). Additive only: the
// M5/M6/M7 scenario paths above are untouched (design §13 R7).
// ---------------------------------------------------------------------------

export const M8_GOLDEN_SCENARIO = 'm8-public-24m' as const;
export const M8_CLI_GOLDEN_SCENARIOS = ['m8-historical-240m'] as const;
export type M8CliGoldenScenario = (typeof M8_CLI_GOLDEN_SCENARIOS)[number];
const M8_GOLDEN_SEED = 'm8-golden-public-1';
const M8_CLI_GOLDEN_SEEDS: Readonly<Record<M8CliGoldenScenario, string>> = Object.freeze({
  'm8-historical-240m': 'm8-historical-golden-1',
});
const M8_PUBLIC_MONTHS = 24;
const M8_CLI_GOLDEN_MONTHS: Readonly<Record<M8CliGoldenScenario, number>> = Object.freeze({
  'm8-historical-240m': 12,
});
const M8_CLI_GOLDEN_PREHISTORY = Object.freeze({
  'm8-historical-240m': 240 as const,
});

const M8_REGISTRY = createM8ContentRegistry();

interface M8GoldenMonthRecord {
  readonly monthIndex: number;
  readonly revision: number;
  readonly hash: string;
  readonly eventCount: number;
  readonly eventsThisMonth: number;
  readonly commandStatuses: readonly string[];
}

export interface M8GoldenSnapshot {
  readonly scenario: string;
  readonly seed: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentPack: string;
  /** Real-engine prehistory months run before the starting month (`0` for `new` worlds). */
  readonly prehistoryMonths: number;
  /** Bot months advanced from the starting month; final month = prehistoryMonths + months. */
  readonly months: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalEventCount: number;
  readonly finalHash: string;
  readonly records: readonly M8GoldenMonthRecord[];
}

function m8ContractFactsFor(state: M8WorldState): M8ArchiveBudgetContext['contractFactsById'] {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as M8ArchiveBudgetContext['contractFactsById'];
}

function m8CurrentArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  // Monthly events carry the `m8-month` id for normal advances and the
  // `m8-prehistory` id for historical-start prehistory; both are the single
  // `advance` source of their month (checkM8EventBudget requires exactly one
  // advance execution on every month > 0).
  const monthlyIds = new Set([
    deriveStableId('cmd', `m8-month|${state.worldId}|${monthIndex}`),
    m8PrehistoryAdvanceCommandId(state.worldId, monthIndex),
  ]);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M8ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M8ArchiveEvent[]>();
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M8ArchiveBudgetContext['budget']['emissions'] = current.flatMap((event) => {
    const entry = fieldsOf(event);
    if (!entry) return [];
    const { budgetClass, commandExecutionId } = entry;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: string;
    if (commandExecutionId === null) {
      source = budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (monthlyIds.has(commandExecutionId)) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    return [{
      budgetClass: budgetClass as M8BudgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' && typeof payload?.contractId === 'string'
        ? payload.contractId
        : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m8ContractFactsFor(state),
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

/**
 * Deterministic M8 golden bot: at the starting month it issues exactly one
 * `select_start_character` (lowest-id living character other than the current
 * holder), then `months` one-month `advance` commands. The selection status is
 * recorded on the first month record before `advance:applied`.
 */
function runM8GoldenBot(
  scenario: string,
  seed: string,
  prehistoryMonths: number,
  months: number,
  initial: M8WorldState,
): M8GoldenSnapshot {
  let state = initial;
  let counter = 0;
  const records: M8GoldenMonthRecord[] = [];
  const selectionStatuses: string[] = [];
  {
    const current = state.politics.controlledCharacterId;
    const target = state.characters
      .filter((character) => character.status === 'living'
        && String(character.characterId) !== String(current ?? ''))
      .map((character) => String(character.characterId))
      .sort(compareStableIds)[0];
    if (target === undefined) throw new Error(`golden m8 ${scenario}: no living start character is available to select`);
    counter += 1;
    const outcome = executeM8Command(state, {
      kind: 'select_start_character',
      commandId: `${seed}:${counter}`,
      actorId: 'player',
      characterId: target,
    }, m8CurrentArchive(state));
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code} ${outcome.result.message}`
        : outcome.result.status;
      throw new Error(`golden m8 ${scenario}: select_start_character did not apply: ${detail}`);
    }
    state = outcome.state;
    selectionStatuses.push(`select_start_character:${outcome.result.status}`);
  }
  for (let month = 0; month < months; month += 1) {
    const actor = state.politics.controlledCharacterId;
    if (actor === null) throw new Error(`golden m8 ${scenario}: no controlled character before month ${month + 1}`);
    counter += 1;
    const outcome = executeM8Command(state, {
      commandId: `${seed}:${counter}`,
      actorId: actor,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, m8CurrentArchive(state));
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code} ${outcome.result.message}`
        : outcome.result.status;
      throw new Error(`golden m8 ${scenario}: month ${month + 1} advance did not apply: ${detail}`);
    }
    state = outcome.state;
    const statuses = month === 0
      ? [...selectionStatuses, 'advance:applied']
      : ['advance:applied'];
    records.push({
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      hash: hashM8WorldState(state),
      eventCount: state.events.length,
      eventsThisMonth: state.events.filter((event) => event.monthIndex === state.clock.monthIndex).length,
      commandStatuses: statuses,
    });
  }
  return {
    scenario,
    seed,
    engineVersion: state.engineVersion,
    schemaVersion: state.schemaVersion,
    contentPack: M8_CONTENT_PACK_VERSION,
    prehistoryMonths,
    months,
    finalMonthIndex: state.clock.monthIndex,
    finalRevision: state.revision,
    finalEventCount: state.events.length,
    finalHash: hashM8WorldState(state),
    records,
  };
}

/** M8 public-command 24-month golden baseline (seed `m8-golden-public-1`). */
export function runM8GoldenScenario(): M8GoldenSnapshot {
  const state = createM8World({ seed: M8_GOLDEN_SEED, registry: M8_REGISTRY });
  return runM8GoldenBot(M8_GOLDEN_SCENARIO, M8_GOLDEN_SEED, 0, M8_PUBLIC_MONTHS, state);
}

/**
 * CLI-only historical scenario (design §10): a real 240-month prehistory from
 * `createM8World` plus a starting-month selection and 12 one-month advances.
 */
function runM8CliGoldenScenario(scenario: M8CliGoldenScenario): M8GoldenSnapshot {
  switch (scenario) {
    case 'm8-historical-240m': {
      const seed = M8_CLI_GOLDEN_SEEDS[scenario];
      const prehistoryMonths = M8_CLI_GOLDEN_PREHISTORY[scenario];
      const state = createM8World({
        seed,
        registry: M8_REGISTRY,
        historicalStartMonths: prehistoryMonths,
      });
      return runM8GoldenBot(scenario, seed, prehistoryMonths, M8_CLI_GOLDEN_MONTHS[scenario], state);
    }
  }
}

function diffM8Snapshots(expected: M8GoldenSnapshot, actual: M8GoldenSnapshot): string | null {
  const metadata: readonly (keyof M8GoldenSnapshot)[] = [
    'scenario', 'seed', 'engineVersion', 'schemaVersion', 'contentPack', 'prehistoryMonths',
    'months', 'finalMonthIndex', 'finalRevision', 'finalEventCount', 'finalHash',
  ];
  for (const key of metadata) {
    if (JSON.stringify(expected[key]) !== JSON.stringify(actual[key])) {
      return `${String(key)}: ${JSON.stringify(expected[key])} !== ${JSON.stringify(actual[key])}`;
    }
  }
  const count = Math.max(expected.records.length, actual.records.length);
  for (let index = 0; index < count; index += 1) {
    if (JSON.stringify(expected.records[index]) !== JSON.stringify(actual.records[index])) {
      return `records[${index}]: ${JSON.stringify(expected.records[index])} !== ${JSON.stringify(actual.records[index])}`;
    }
  }
  return null;
}

function runM8ScenarioCheck(input: {
  readonly scenario: string;
  readonly seed: string;
  readonly target: string;
  readonly mode: 'check' | 'update';
  readonly run: () => M8GoldenSnapshot;
  readonly rows: ResultRow[];
  readonly failures: string[];
}): void {
  const started = performance.now();
  let snapshot: M8GoldenSnapshot;
  try {
    snapshot = input.run();
  } catch (error) {
    input.rows.push({
      scenario: input.scenario,
      seed: input.seed,
      hash: '-',
      elapsed: formatElapsed(performance.now() - started),
      result: 'FAIL',
    });
    input.failures.push(`[${input.scenario}] 运行失败: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const elapsed = formatElapsed(performance.now() - started);
  if (input.mode === 'update') {
    mkdirSync(path.dirname(path.resolve(input.target)), { recursive: true });
    writeFileSync(input.target, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'PASS' });
    console.log(`已写入快照: ${input.target}`);
    return;
  }
  let expected: M8GoldenSnapshot | null = null;
  try {
    expected = JSON.parse(readFileSync(input.target, 'utf8')) as M8GoldenSnapshot;
  } catch (error) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'FAIL' });
    input.failures.push(`[${input.scenario}] 无法读取快照 ${input.target}: ${error instanceof Error ? error.message : String(error)}\n${GOLDEN_UPDATE_HINT}`);
  }
  if (expected === null) return;
  const diff = diffM8Snapshots(expected, snapshot);
  if (diff === null) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'PASS' });
  } else {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'FAIL' });
    input.failures.push(`golden run 不匹配 (${input.scenario})：第一处差异 ${diff}\n${GOLDEN_UPDATE_HINT}`);
  }
}

// ---------------------------------------------------------------------------
// M9 golden scenarios (design §9, C9c registration). Additive only: the
// M5/M6/M7/M8 scenario paths above are untouched; the two M9 scenarios are
// public (`npm test` via tests/integration/golden-run.test.ts) and CLI.
// ---------------------------------------------------------------------------

export const M9_GOLDEN_STANDARD_SCENARIO = 'm9-standard-24m' as const;
export const M9_GOLDEN_CUSTOM_SCENARIO = 'm9-custom-scenario-24m' as const;
export const M9_GOLDEN_SCENARIOS = [
  M9_GOLDEN_STANDARD_SCENARIO,
  M9_GOLDEN_CUSTOM_SCENARIO,
] as const;
export type M9GoldenScenario = (typeof M9_GOLDEN_SCENARIOS)[number];
export const M9_GOLDEN_SEEDS: Readonly<Record<M9GoldenScenario, string>> = Object.freeze({
  'm9-standard-24m': 'm9-golden-standard-1',
  'm9-custom-scenario-24m': 'm9-custom-scenario-1',
});
const M9_GOLDEN_MONTHS = 24;
const M9_CUSTOM_SCENARIO_ID = 'm9-fixture-cultivation:scenario-jade-cultivation';
const M9_PACKAGE_FIXTURE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'tests',
  'fixtures',
  'm9-custom-scenario.package.json',
);
const M9_REGISTRY = createM9ContentRegistry();

interface M9GoldenMonthRecord {
  readonly monthIndex: number;
  readonly revision: number;
  readonly hash: string;
  readonly eventCount: number;
  readonly eventsThisMonth: number;
  readonly ruleFiredThisMonth: number;
  readonly commandStatuses: readonly string[];
}

export interface M9GoldenSnapshot {
  readonly scenario: string;
  readonly seed: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentPack: string;
  readonly contentHash: string;
  readonly origin: string;
  readonly modClosure: readonly string[];
  readonly months: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalEventCount: number;
  readonly finalHash: string;
  readonly ruleFiredCount: number;
  readonly ruleFireCounts: Readonly<Record<string, number>>;
  readonly records: readonly M9GoldenMonthRecord[];
}

function m9NextArchive(state: M9WorldState): M9EngineArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, { headRevision: number; terminalSettlement: null; deliveryReceipt: null }> = {};
  for (const contract of state.contracts) {
    contractFactsById[contract.contractId] = {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    };
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsById as M9EngineArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function m9ModClosureOf(state: M9WorldState): string[] {
  const frozen: readonly string[] = [...M9_FROZEN_BASE_PACK_IDS, M9_CONTENT_PACK_ID];
  return state.content.packs
    .map((pack) => pack.id)
    .filter((id) => !frozen.includes(id))
    .sort(compareStableIds);
}

function m9RuleFireCountsOf(state: M9WorldState): Record<string, number> {
  return Object.fromEntries(
    Object.entries(state.rules.ruleFireCounts).sort(([left], [right]) => compareStableIds(left, right)),
  );
}

/**
 * Deterministic M9 golden bot: `months` one-month advances from the starting
 * state through the real M9 month engine (derived `m9-month` monthly command
 * ids; design §9 S-A/S-B).
 */
function runM9GoldenBot(scenario: string, seed: string, months: number, initial: M9WorldState): M9GoldenSnapshot {
  let state = initial;
  const records: M9GoldenMonthRecord[] = [];
  let ruleFiredCount = 0;
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM9Month({
      state,
      archive: m9NextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code} ${outcome.result.message}`
        : outcome.result.status;
      throw new Error(`golden m9 ${scenario}: month ${month + 1} advance did not apply: ${detail}`);
    }
    const events = outcome.result.events as readonly M9ArchiveEvent[];
    const ruleFiredThisMonth = events.filter((event) => event.type === 'rule_fired').length;
    ruleFiredCount += ruleFiredThisMonth;
    state = outcome.state;
    records.push({
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      hash: hashM9WorldState(state),
      eventCount: state.events.length,
      eventsThisMonth: state.events.filter((event) => event.monthIndex === state.clock.monthIndex).length,
      ruleFiredThisMonth,
      commandStatuses: ['advance:applied'],
    });
  }
  return {
    scenario,
    seed,
    engineVersion: state.engineVersion,
    schemaVersion: state.schemaVersion,
    contentPack: M9_CONTENT_PACK_VERSION,
    contentHash: state.content.hash,
    origin: state.origin,
    modClosure: m9ModClosureOf(state),
    months,
    finalMonthIndex: state.clock.monthIndex,
    finalRevision: state.revision,
    finalEventCount: state.events.length,
    finalHash: hashM9WorldState(state),
    ruleFiredCount,
    ruleFireCounts: m9RuleFireCountsOf(state),
    records,
  };
}

/** M9 standard-scenario 24-month golden baseline (seed `m9-golden-standard-1`, 0 rule_fired). */
function runM9Standard24m(): M9GoldenSnapshot {
  const seed = M9_GOLDEN_SEEDS[M9_GOLDEN_STANDARD_SCENARIO];
  const state = createM9World({ seed, registry: M9_REGISTRY });
  return runM9GoldenBot(M9_GOLDEN_STANDARD_SCENARIO, seed, M9_GOLDEN_MONTHS, state);
}

/**
 * M9 custom-scenario 24-month golden (seed `m9-custom-scenario-1`): installs
 * the committed fixture package through the real validate -> resolveModSet ->
 * buildM9ContentRegistry -> resolveM9Scenario path, then advances 24 months.
 */
function runM9CustomScenario24m(): M9GoldenSnapshot {
  const seed = M9_GOLDEN_SEEDS[M9_GOLDEN_CUSTOM_SCENARIO];
  const bytes = new Uint8Array(readFileSync(M9_PACKAGE_FIXTURE_PATH));
  const validated = validateM9ModPackage(bytes, { resolvableDefinitions: M9_REGISTRY.definitions() });
  const installed = [{
    manifest: validated.manifest,
    content: validated.package.content as M9ModContent,
  }];
  const resolvedSet = resolveM9ModSet(installed, [validated.manifest.id]);
  const built = buildM9ContentRegistry(M9_REGISTRY, installed, resolvedSet.closureIds);
  const scenario = resolveM9Scenario(installed, M9_CUSTOM_SCENARIO_ID, M9_REGISTRY);
  const state = createM9ScenarioWorld({
    seed,
    scenario,
    closureRegistry: built.registry,
  });
  return runM9GoldenBot(M9_GOLDEN_CUSTOM_SCENARIO, seed, M9_GOLDEN_MONTHS, state);
}

/** Runs one of the two additive M9 golden scenarios. */
export function runM9GoldenScenario(scenario: M9GoldenScenario): M9GoldenSnapshot {
  switch (scenario) {
    case M9_GOLDEN_STANDARD_SCENARIO:
      return runM9Standard24m();
    case M9_GOLDEN_CUSTOM_SCENARIO:
      return runM9CustomScenario24m();
  }
}

function diffM9Snapshots(expected: M9GoldenSnapshot, actual: M9GoldenSnapshot): string | null {
  const metadata: readonly (keyof M9GoldenSnapshot)[] = [
    'scenario', 'seed', 'engineVersion', 'schemaVersion', 'contentPack', 'contentHash', 'origin',
    'modClosure', 'months', 'finalMonthIndex', 'finalRevision', 'finalEventCount', 'finalHash',
    'ruleFiredCount', 'ruleFireCounts',
  ];
  for (const key of metadata) {
    if (JSON.stringify(expected[key]) !== JSON.stringify(actual[key])) {
      return `${String(key)}: ${JSON.stringify(expected[key])} !== ${JSON.stringify(actual[key])}`;
    }
  }
  const count = Math.max(expected.records.length, actual.records.length);
  for (let index = 0; index < count; index += 1) {
    if (JSON.stringify(expected.records[index]) !== JSON.stringify(actual.records[index])) {
      return `records[${index}]: ${JSON.stringify(expected.records[index])} !== ${JSON.stringify(actual.records[index])}`;
    }
  }
  return null;
}

function runM9ScenarioCheck(input: {
  readonly scenario: string;
  readonly seed: string;
  readonly target: string;
  readonly mode: 'check' | 'update';
  readonly run: () => M9GoldenSnapshot;
  readonly rows: ResultRow[];
  readonly failures: string[];
}): void {
  const started = performance.now();
  let snapshot: M9GoldenSnapshot;
  try {
    snapshot = input.run();
  } catch (error) {
    input.rows.push({
      scenario: input.scenario,
      seed: input.seed,
      hash: '-',
      elapsed: formatElapsed(performance.now() - started),
      result: 'FAIL',
    });
    input.failures.push(`[${input.scenario}] 运行失败: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const elapsed = formatElapsed(performance.now() - started);
  if (input.mode === 'update') {
    mkdirSync(path.dirname(path.resolve(input.target)), { recursive: true });
    writeFileSync(input.target, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'PASS' });
    console.log(`已写入快照: ${input.target}`);
    return;
  }
  let expected: M9GoldenSnapshot | null = null;
  try {
    expected = JSON.parse(readFileSync(input.target, 'utf8')) as M9GoldenSnapshot;
  } catch (error) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'FAIL' });
    input.failures.push(`[${input.scenario}] 无法读取快照 ${input.target}: ${error instanceof Error ? error.message : String(error)}\n${GOLDEN_UPDATE_HINT}`);
  }
  if (expected === null) return;
  const diff = diffM9Snapshots(expected, snapshot);
  if (diff === null) {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'PASS' });
  } else {
    input.rows.push({ scenario: input.scenario, seed: snapshot.seed, hash: snapshot.finalHash, elapsed, result: 'FAIL' });
    input.failures.push(`golden run 不匹配 (${input.scenario})：第一处差异 ${diff}\n${GOLDEN_UPDATE_HINT}`);
  }
}

function main(): number {
  const args = process.argv.slice(2);
  const scenarioIndex = args.indexOf('--scenario');
  const scenarioValue = scenarioIndex >= 0 ? args[scenarioIndex + 1] : 'all';
  const isM6Single = scenarioValue === M6_GOLDEN_SCENARIO
    || (M6_CLI_GOLDEN_SCENARIOS as readonly string[]).includes(scenarioValue);
  const includeM6 = scenarioValue === 'all' || isM6Single;
  const m6Only = isM6Single;
  const isM7Single = scenarioValue === M7_GOLDEN_SCENARIO
    || (M7_CLI_GOLDEN_SCENARIOS as readonly string[]).includes(scenarioValue);
  const includeM7 = scenarioValue === 'all' || isM7Single;
  const m7Only = isM7Single;
  const isM8Single = scenarioValue === M8_GOLDEN_SCENARIO
    || (M8_CLI_GOLDEN_SCENARIOS as readonly string[]).includes(scenarioValue);
  const includeM8 = scenarioValue === 'all' || isM8Single;
  const m8Only = isM8Single;
  const isM9Single = (M9_GOLDEN_SCENARIOS as readonly string[]).includes(scenarioValue);
  const includeM9 = scenarioValue === 'all' || isM9Single;
  const m9Only = isM9Single;
  const mode = args.includes('--update') ? 'update' : 'check';
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? args[outIndex + 1] ?? null : null;

  const rows: ResultRow[] = [];
  const failures: string[] = [];

  if (!m6Only && !m7Only && !m8Only && !m9Only) {
    let options;
    try {
      options = parseGoldenCliArgs(args);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 1;
    }
    for (const scenario of options.scenarios) {
      const target = options.out ?? fixturePath(scenario);
      const started = performance.now();
      let snapshot: GoldenSnapshot;
      try {
        snapshot = runGoldenScenario(scenario);
      } catch (error) {
        rows.push({
          scenario,
          seed: GOLDEN_SCENARIO_SEEDS[scenario],
          hash: '-',
          elapsed: formatElapsed(performance.now() - started),
          result: 'FAIL',
        });
        failures.push(`[${scenario}] 运行失败: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      const elapsed = formatElapsed(performance.now() - started);
      if (options.mode === 'update') {
        mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
        writeFileSync(target, serialize(snapshot), 'utf8');
        rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'PASS' });
        console.log(`已写入快照: ${target}`);
        continue;
      }
      let expected: GoldenSnapshot;
      try {
        expected = JSON.parse(readFileSync(target, 'utf8')) as GoldenSnapshot;
      } catch (error) {
        rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'FAIL' });
        failures.push(`[${scenario}] 无法读取快照 ${target}: ${error instanceof Error ? error.message : String(error)}\n${GOLDEN_UPDATE_HINT}`);
        continue;
      }
      const diff = diffSnapshots(expected, snapshot);
      if (diff === null) {
        rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'PASS' });
      } else {
        rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'FAIL' });
        failures.push(formatGoldenMismatch(diff, scenario));
      }
    }
  }

  if (includeM6) {
    const m6Scenarios: readonly string[] = scenarioValue === 'all'
      ? [M6_GOLDEN_SCENARIO, ...M6_CLI_GOLDEN_SCENARIOS]
      : [scenarioValue];
    for (const scenario of m6Scenarios) {
      const isPublic = scenario === M6_GOLDEN_SCENARIO;
      runM6ScenarioCheck({
        scenario,
        seed: isPublic ? M6_GOLDEN_SEED : M6_CLI_GOLDEN_SEEDS[scenario as M6CliGoldenScenario],
        target: (m6Only ? out : null) ?? fixturePath(scenario),
        mode,
        run: isPublic ? runM6GoldenScenario : () => runM6CliGoldenScenario(scenario as M6CliGoldenScenario),
        rows,
        failures,
      });
    }
  }

  if (includeM7) {
    const m7Scenarios: readonly string[] = scenarioValue === 'all'
      ? [M7_GOLDEN_SCENARIO, ...M7_CLI_GOLDEN_SCENARIOS]
      : [scenarioValue];
    for (const scenario of m7Scenarios) {
      const isPublic = scenario === M7_GOLDEN_SCENARIO;
      runM7ScenarioCheck({
        scenario,
        seed: isPublic ? M7_GOLDEN_SEED : M7_CLI_GOLDEN_SEEDS[scenario as M7CliGoldenScenario],
        target: (m7Only ? out : null) ?? fixturePath(scenario),
        mode,
        run: isPublic ? runM7Public24m : () => runM7CliGoldenScenario(scenario as M7CliGoldenScenario),
        rows,
        failures,
      });
    }
  }

  if (includeM8) {
    const m8Scenarios: readonly string[] = scenarioValue === 'all'
      ? [M8_GOLDEN_SCENARIO, ...M8_CLI_GOLDEN_SCENARIOS]
      : [scenarioValue];
    for (const scenario of m8Scenarios) {
      const isPublic = scenario === M8_GOLDEN_SCENARIO;
      runM8ScenarioCheck({
        scenario,
        seed: isPublic ? M8_GOLDEN_SEED : M8_CLI_GOLDEN_SEEDS[scenario as M8CliGoldenScenario],
        target: (m8Only ? out : null) ?? fixturePath(scenario),
        mode,
        run: isPublic ? runM8GoldenScenario : () => runM8CliGoldenScenario(scenario as M8CliGoldenScenario),
        rows,
        failures,
      });
    }
  }

  if (includeM9) {
    const m9Scenarios: readonly M9GoldenScenario[] = scenarioValue === 'all'
      ? [...M9_GOLDEN_SCENARIOS]
      : [scenarioValue as M9GoldenScenario];
    for (const scenario of m9Scenarios) {
      runM9ScenarioCheck({
        scenario,
        seed: M9_GOLDEN_SEEDS[scenario],
        target: (m9Only ? out : null) ?? fixturePath(scenario),
        mode,
        run: () => runM9GoldenScenario(scenario),
        rows,
        failures,
      });
    }
  }

  console.log('');
  console.log('场景｜种子｜最终哈希｜耗时｜结果');
  console.log('---|---|---|---|---');
  for (const row of rows) {
    console.log(`${row.scenario}｜${row.seed}｜${row.hash}｜${row.elapsed}｜${row.result}`);
  }
  if (failures.length > 0) {
    console.log('');
    for (const failure of failures) console.log(failure);
    return 1;
  }
  return 0;
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = main();
}
