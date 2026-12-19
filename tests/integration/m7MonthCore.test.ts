import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { advanceM6Month, type M6ArchiveBudgetContext } from '../../src/simulation/core/m6Engine';
import { M6_EVENT_TYPES, type M6ArchiveEvent, type M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import {
  M7_EVENT_FORMAT_VERSION,
  M7_EVENT_TYPES,
  M7_MAX_EVENTS,
  M7_MONTH_EVENT_CAP,
  m7EmittedEventSchema,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import { M7_LEDGER_MONTHLY_CAP, M7_LEDGER_MONTH_ZERO_CAP, M7_LEDGER_RETENTION_TAIL_CAP } from '../../src/simulation/core/m7Types';
import {
  checkM7EventBudget,
  type M7BudgetClass,
  type M7BudgetEmission,
  type M7BudgetSource,
} from '../../src/simulation/core/m7Budget';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import {
  advanceGenerationMonth,
  settleGenerationEconomyMonth,
  M7MonthFailure,
  type GenerationArchiveBudgetContext,
  type GenerationEconomyStageContext,
  type GenerationEventDraft,
  type GenerationFinalizeContext,
  type GenerationIssue,
} from '../../src/simulation/core/monthCore';
import { MAX_COMMAND_LOG, type CommandId } from '../../src/simulation/core/types';
import type { M3ArchivedContractFacts } from '../../src/simulation/contracts/archiveFacts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES = path.join(ROOT, 'tests/fixtures');

const M7_REGISTRY = createM7ContentRegistry();
const M7_PACK = m7Content(M7_REGISTRY);
const M7_SCHEMA = createM7WorldStateSchema(M7_PACK);

const M6_CLASS_EVENT_TYPES: ReadonlySet<string> = new Set<string>(
  M6_EVENT_TYPES.filter((type) => type !== 'world_upgraded'),
);
const M7_CLASS_EVENT_TYPES: ReadonlySet<string> = new Set<string>(M7_EVENT_TYPES);

const M7_MONTHLY_BUDGET_CLASS: Readonly<Record<string, M7BudgetClass>> = {
  ruin_collapsed: 'ruin_monthly',
  artifact_recorded: 'realm_monthly',
  artifact_moved: 'artifact_monthly',
  artifact_destroyed: 'artifact_monthly',
  creature_goal_changed: 'creature_monthly',
  creature_encounter_resolved: 'creature_monthly',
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
};

function canonicalParticipants(refs: readonly { readonly kind: string; readonly id: string }[]) {
  const byKey = new Map<string, { readonly kind: string; readonly id: string }>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function validateM7State(state: M7WorldState): GenerationIssue[] | null {
  const parsed = M7_SCHEMA.safeParse(state);
  if (parsed.success) return null;
  return parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
}

function assertM7Valid(state: M7WorldState): void {
  const issues = validateM7State(state);
  if (issues !== null) {
    throw new Error(issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; '));
  }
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

function m7MonthlyBudgetClassOf(type: string): string {
  if (!Object.hasOwn(M7_MONTHLY_BUDGET_CLASS, type)) {
    throw new Error(`No M7 monthly budget class is assigned to ${type}`);
  }
  return M7_MONTHLY_BUDGET_CLASS[type]!;
}

function m7LedgerMonthCap(monthIndex: number): number {
  return monthIndex === 0 ? M7_LEDGER_MONTH_ZERO_CAP : M7_LEDGER_MONTHLY_CAP;
}

function m7LedgerSuffixCap(monthIndex: number): number {
  if (monthIndex === 0) return M7_LEDGER_MONTH_ZERO_CAP;
  if (monthIndex === 1) return M7_LEDGER_MONTH_ZERO_CAP + M7_LEDGER_MONTHLY_CAP;
  return M7_LEDGER_RETENTION_TAIL_CAP;
}

function isCountedEventFormat(event: unknown): boolean {
  const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
  return format === 3 || format === 4 || format === 5 || format === 6 || format === 7;
}

function rebuildM7CurrentMonthCounters(draft: M7WorldState): void {
  const current = draft.events.filter((event) => event.monthIndex === draft.clock.monthIndex);
  draft.currentMonthEventCount = Math.min(current.length, M7_MONTH_EVENT_CAP);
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

/**
 * Harness stand-in for the C9 `m7Engine` finalize hook: M7 budget guard,
 * ledger budgets, revision bump, counters rebuild and command-log entry.
 */
function finalizeM7Month(ctx: GenerationFinalizeContext<M7WorldState, M7ArchiveEvent>): void {
  const { draft, events, emissions, archive, monthIndex, monthlyId } = ctx;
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
  if (!eventBudget.ok) throw new M7MonthFailure(eventBudget.code, 'The month exceeds the M7 event budget');
  const monthLedgerCount = draft.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
  const retainedSuffixCount = draft.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length;
  if (monthLedgerCount > m7LedgerMonthCap(monthIndex)
    || retainedSuffixCount > Math.min(M7_LEDGER_RETENTION_TAIL_CAP, m7LedgerSuffixCap(monthIndex))) {
    throw new M7MonthFailure('LEDGER_MONTH_BUDGET_EXCEEDED', 'The month exceeds the M7 ledger budget');
  }
  draft.revision += 1;
  rebuildM7CurrentMonthCounters(draft);
  draft.currentMonthBirthCount = events.filter((event) => event.type === 'character_born').length;
  draft.currentMonthCommandExecutionIds = [monthlyId as unknown as CommandId];
  draft.commandLog.push({
    commandId: monthlyId as unknown as CommandId,
    fingerprint: hashCanonical({ kind: 'advance_m7_month', monthIndex }),
    revisionAfter: draft.revision,
    monthsAdvanced: 1,
  });
  if (draft.commandLog.length > MAX_COMMAND_LOG) {
    draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
  }
}

function m6ContractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function nextM6Archive(state: M6WorldState): M6ArchiveBudgetContext {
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

function m7ContractFactsFor(state: M7WorldState): Readonly<Record<string, M3ArchivedContractFacts>> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as Readonly<Record<string, M3ArchivedContractFacts>>;
}

function nextM7Archive(state: M7WorldState): GenerationArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m7ContractFactsFor(state),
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

function advanceM7Harness(
  state: M7WorldState,
  options: { readonly isRealmBound?: (characterId: string) => boolean } = {},
): { readonly state: M7WorldState; readonly events: M7ArchiveEvent[] } {
  const outcome = advanceGenerationMonth<M7WorldState, M7ArchiveEvent>({
    state,
    archive: nextM7Archive(state),
    interruptionPolicy: 'none',
    commandPrefix: 'm7-month',
    validateEntry: validateM7State,
    validateExit: validateM7State,
    appendEvent: appendM7Event,
    budgetClassOf: m7MonthlyBudgetClassOf,
    settleEconomy: (ctx: GenerationEconomyStageContext<M7WorldState>) => settleGenerationEconomyMonth(ctx),
    // C2 has no M7 monthly stages yet (M7-1..M7-5 land with C9): the prefix
    // harness deliberately runs monthCore with an empty extraStages hook.
    finalize: finalizeM7Month,
    ...(options.isRealmBound === undefined ? {} : { isRealmBound: options.isRealmBound }),
  });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}`
      : outcome.result.status;
    throw new Error(`month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  assertM7Valid(outcome.state);
  return { state: outcome.state, events: outcome.result.events };
}

interface ProjectedEvent {
  readonly monthIndex: number;
  readonly type: string;
  readonly payload: unknown;
  readonly participants: unknown;
  readonly causalRefs: unknown;
  readonly visibility: unknown;
  readonly budgetClass: unknown;
}

/**
 * Version-independent event projection (same contract as m6Determinism): keeps
 * every semantic field shared by the frozen engines and drops only the
 * envelope fields that necessarily differ across version, sequence offset and
 * command execution IDs.
 */
function projectEvent(event: unknown): ProjectedEvent {
  const value = event as {
    monthIndex: number;
    type: string;
    payload: unknown;
    participants: unknown;
    causalRefs: unknown;
    visibility: unknown;
    budgetClass?: unknown;
  };
  return {
    monthIndex: value.monthIndex,
    type: value.type,
    payload: value.payload,
    participants: value.participants,
    causalRefs: value.causalRefs,
    visibility: value.visibility,
    budgetClass: value.budgetClass ?? null,
  };
}

describe('monthCore M6/M7 prefix parity', () => {
  it('keeps the M5-and-earlier and M6 civics event streams identical to the frozen M6 engine for a dynamic prefix >= 4 months', { timeout: 240_000 }, () => {
    const seed = 'm7-prefix-parity-1';
    // Same content base for both worlds (same precedent as the M6 prefix test:
    // the M5 world is built with the M6 registry so derived IDs match).
    let m6State = createM6World({ seed, registry: M7_REGISTRY });
    let m7State = createM7World({ seed, registry: M7_REGISTRY });
    const PLANNED_MONTHS = 6;
    let comparedMonths = 0;
    let firstMismatch: string | null = null;
    let m6ClassEventsCompared = 0;
    let m5ClassEventsCompared = 0;

    for (let offset = 0; offset < PLANNED_MONTHS; offset += 1) {
      const m6Outcome = advanceM6Month({ state: m6State, archive: nextM6Archive(m6State), interruptionPolicy: 'none' });
      if (m6Outcome.result.status !== 'applied') throw new Error('M6 month did not apply');
      m6State = m6Outcome.state;
      const m6Events = m6Outcome.result.events as unknown as M6ArchiveEvent[];

      const m7Outcome = advanceM7Harness(m7State);
      m7State = m7Outcome.state;
      const m7Events = m7Outcome.events;

      const m5Left = m6Events
        .filter((event) => !M6_CLASS_EVENT_TYPES.has(event.type) && !M7_CLASS_EVENT_TYPES.has(event.type))
        .map(projectEvent);
      const m5Right = m7Events
        .filter((event) => !M6_CLASS_EVENT_TYPES.has(event.type) && !M7_CLASS_EVENT_TYPES.has(event.type))
        .map(projectEvent);
      const m6Left = m6Events.filter((event) => M6_CLASS_EVENT_TYPES.has(event.type)).map(projectEvent);
      const m6Right = m7Events.filter((event) => M6_CLASS_EVENT_TYPES.has(event.type)).map(projectEvent);

      const m5Match = canonicalJson(m5Left) === canonicalJson(m5Right);
      const m6Match = canonicalJson(m6Left) === canonicalJson(m6Right);
      if (!m5Match || !m6Match) {
        const diffIndex = (left: readonly ProjectedEvent[], right: readonly ProjectedEvent[]): number => {
          const max = Math.max(left.length, right.length);
          for (let index = 0; index < max; index += 1) {
            if (canonicalJson(left[index] ?? null) !== canonicalJson(right[index] ?? null)) return index;
          }
          return -1;
        };
        const detail = (label: string, left: readonly ProjectedEvent[], right: readonly ProjectedEvent[]): string => {
          const index = diffIndex(left, right);
          return `${label} first diff @${index}: m6=${JSON.stringify(left[index] ?? null).slice(0, 600)} m7=${JSON.stringify(right[index] ?? null).slice(0, 600)}`;
        };
        firstMismatch = `month ${m6State.clock.monthIndex}: `
          + `M5-prefix ${m5Match ? 'match' : detail('M5-prefix', m5Left, m5Right)}, `
          + `M6-civics ${m6Match ? 'match' : detail('M6-civics', m6Left, m6Right)}`;
        break;
      }
      comparedMonths += 1;
      m5ClassEventsCompared += m5Left.length;
      m6ClassEventsCompared += m6Left.length;
    }

    expect(firstMismatch).toBeNull();
    // The compared prefix is discovered at runtime from identical months and
    // must cover at least 4 months (design §2.4); the loop cap is 6.
    expect(comparedMonths).toBeGreaterThanOrEqual(4);
    expect(comparedMonths).toBe(PLANNED_MONTHS);
    expect(m6State.clock.monthIndex).toBe(comparedMonths);
    expect(m7State.clock.monthIndex).toBe(comparedMonths);
    expect(m5ClassEventsCompared).toBeGreaterThan(0);
    // Non-vacuous: the M6 civics stream comparison covered real civics events.
    expect(m6ClassEventsCompared).toBeGreaterThan(0);
  });
});

describe('R2 realm-bound visitor tolerance through the frozen monthly stages', () => {
  it('advances a month with a realm-location visitor and keeps them out of idle decisions, contracts and goals', { timeout: 120_000 }, () => {
    const seed = 'm7-realm-bound-1';
    const world = structuredClone(createM7World({ seed, registry: M7_REGISTRY })) as M7WorldState;
    const realm = world.supernatural.realms[0]!;
    const blueprint = M7_PACK.realmBlueprint(realm.blueprintId);
    const ruin = world.supernatural.ruins.find((item) => item.ruinId === realm.gateRuinId)!;
    const visitor = world.characters
      .filter((character) => character.status === 'living' && character.activeActivityId === null
        && !world.contracts.some((contract) => contract.status === 'accepted'
          && contract.recipientCharacterId === character.characterId))
      .sort((left, right) => right.birthMonthIndex - left.birthMonthIndex
        || compareStableIds(left.characterId, right.characterId))[0]!;
    expect(visitor).toBeDefined();

    ruin.wardBroken = true;
    ruin.status = 'open';
    realm.status = 'open';
    realm.visitorCharacterId = visitor.characterId;
    realm.enteredMonthIndex = world.clock.monthIndex;
    visitor.locationId = blueprint.realmLocationId;
    assertM7Valid(world);
    const visitorGoalsBefore = [...visitor.goalIds].sort(compareStableIds);

    const advanced = advanceM7Harness(world, {
      isRealmBound: (characterId) => characterId === visitor.characterId,
    });
    const after = advanced.state;
    const afterVisitor = after.characters.find((character) => character.characterId === visitor.characterId)!;
    expect(afterVisitor.status).toBe('living');
    expect(afterVisitor.locationId).toBe(blueprint.realmLocationId);
    expect(afterVisitor.activeActivityId).toBeNull();
    expect([...afterVisitor.goalIds].sort(compareStableIds)).toEqual(visitorGoalsBefore);
    expect(after.activities.every((activity) => activity.actorId !== visitor.characterId)).toBe(true);
    expect(after.goals.every((goal) => !(goal.actorId === visitor.characterId
      && ('targetId' in goal ? goal.targetId === blueprint.realmLocationId
        : 'targetProvinceId' in goal ? goal.targetProvinceId === blueprint.realmLocationId : false)))).toBe(true);
    expect(after.contracts.every((contract) => !(contract.objective.kind === 'reach_province'
      && contract.objective.targetProvinceId === blueprint.realmLocationId))).toBe(true);
    expect(after.supernatural.realms.find((item) => item.realmId === realm.realmId)?.visitorCharacterId)
      .toBe(visitor.characterId);
  });
});

describe('M5/M6 golden snapshot and test integrity', () => {
  const GOLDEN_SHA256: Readonly<Record<string, string>> = {
    'golden-run-lineage-staged.json': 'dc013f2287cbd25383b1ed9942e446ce917b0f34c2c0a7cea157f8c35ac4ffd5',
    'golden-run-natural-3gen.json': '98bd060bf3dd20660274ddcf855b2505fd6c2b9c218eaa84c5d1764e5b33f9c1',
    'golden-run-public-24m.json': 'db1ecf617d997a217fddb7de71d3e6974a7fa9d62b27a72efacbc2032a5cad4d',
    'golden-run-m6-natural-emergence-120m.json': 'a4fb31394d351b18a19c2a55385412a3adf4ae4605034bc5bf898d46aa9cd7ec',
    'golden-run-m6-public-24m.json': '6b31afd1eeb8acd8040242f0ff02923f815d81eef76950aead6b894467022170',
    'golden-run-m6-staged-war-36m.json': '41db4cac15c5a58c382f10169c328980a850b2a7c502bd1858e41fb82c57d5a8',
  };

  it('keeps all six existing M5/M6 golden snapshot files byte-for-byte unchanged', () => {
    for (const [file, expected] of Object.entries(GOLDEN_SHA256)) {
      const bytes = readFileSync(path.join(FIXTURES, file));
      const digest = createHash('sha256').update(bytes).digest('hex');
      expect(digest, file).toBe(expected);
    }
  });

  it('keeps the key M6 engine, determinism and golden test files in place', () => {
    const keyTests = [
      'tests/integration/m6Determinism.test.ts',
      'tests/integration/m6Engine.test.ts',
      'tests/integration/m6GoldenReconcile.test.ts',
      'tests/integration/m6Property.test.ts',
      'tests/integration/golden-run.test.ts',
      'tests/unit/m6SharedContract.test.ts',
      'tests/unit/m6Budget.test.ts',
      'tests/unit/m6State.test.ts',
      'tests/unit/m6Content.test.ts',
    ];
    for (const relativePath of keyTests) {
      const source = path.join(ROOT, relativePath);
      expect(existsSync(source), relativePath).toBe(true);
      expect(readFileSync(source, 'utf8').length, relativePath).toBeGreaterThan(0);
    }
    expect(M6_EVENT_TYPES).toHaveLength(18);
  });
});
