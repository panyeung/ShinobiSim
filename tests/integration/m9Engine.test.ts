import { describe, expect, it } from 'vitest';

import {
  M9MonthFailure,
  advanceM9Month,
  executeM9Command,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
} from '../../src/simulation/core/m9Engine';
import {
  advanceM8Month,
  type M8ArchiveBudgetContext,
} from '../../src/simulation/core/m8Engine';
import {
  createM9ContentRegistry,
} from '../../src/simulation/core/m9Content';
import {
  currentMonthBudgetCounts,
  M9_MONTHLY_CLASS_CAPS,
  type M9BudgetClass,
} from '../../src/simulation/core/m9Budget';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import {
  createM9WorldStateSchema,
  deriveM9ControllerId,
  deriveM9WorldId,
  hashM9WorldState,
} from '../../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_LEDGER_MONTHLY_CAP,
  M9_LEDGER_RETENTION_TAIL_CAP,
  M9_MAX_EVENTS,
  M9_MONTH_EVENT_CAP,
  M9_SCHEMA_VERSION,
  m9WorldUpgradedEventSchema,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import {
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_RULES_ACTIVE,
  M9_MAX_TRAITS_PER_CHARACTER,
  type M9RuleDefinition,
} from '../../src/simulation/rules/types';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { m7Content } from '../../src/simulation/core/m7Content';
import { M7_BREAKTHROUGH_BASE_BP } from '../../src/simulation/core/m7Types';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { M7_RNG_STREAMS } from '../../src/simulation/supernatural/streams';
import type { ContentManifest, ContentPack, ContentRegistry } from '../../src/simulation/core/registry';
import { M7MonthFailure } from '../../src/simulation/core/monthCore';

const BASE_REGISTRY = createM9ContentRegistry();
const SCHEMA = createM9WorldStateSchema();
const MOD_ID = 'm9-testmod';
const SCENARIO_ID = `${MOD_ID}:scenario-demo`;
const SCENARIO_ORIGIN = `scenario:${MOD_ID}/scenario-demo`;
const TRAIT_A = `${MOD_ID}:trait-a`;
const TRAIT_B = `${MOD_ID}:trait-b`;
const METER_ZERO = `${MOD_ID}:meter-zero`;

function traitDefinition(name: string): ContentPack['definitions'][number] {
  return {
    id: `${MOD_ID}:${name}`,
    kind: 'm9_trait',
    version: '1.0.0',
    data: { labelKey: `m9.test.${name}` },
  };
}

function meterDefinition(name: string, min: number, max: number, initial: number): ContentPack['definitions'][number] {
  return {
    id: `${MOD_ID}:${name}`,
    kind: 'm9_meter',
    version: '1.0.0',
    data: { labelKey: `m9.test.${name}`, min, max, initial },
  };
}

function ruleDefinition(name: string, data: M9RuleDefinition): ContentPack['definitions'][number] {
  return {
    id: `${MOD_ID}:${name}`,
    kind: 'm9_rule',
    version: '1.0.0',
    data,
  };
}

function scenarioDefinition(): ContentPack['definitions'][number] {
  return {
    id: SCENARIO_ID,
    kind: 'm9_scenario',
    version: '1.0.0',
    data: {
      labelKey: 'm9.test.scenario.label',
      descriptionKey: 'm9.test.scenario.description',
      modIds: [MOD_ID],
      baseRules: 'exclude',
    },
  };
}

function buildPack(definitions: readonly ContentPack['definitions'][number][]): ContentPack {
  return { id: MOD_ID, version: '1.0.0', definitions: [...definitions, scenarioDefinition()] };
}

function makeRule(overrides: Partial<M9RuleDefinition> = {}): M9RuleDefinition {
  return {
    labelKey: 'm9.test.rule.label',
    descriptionKey: 'm9.test.rule.description',
    trigger: { kind: 'monthly' },
    appliesTo: 'controlled_character',
    capabilities: ['write:traits', 'emit:events'],
    conditions: [],
    choices: [{
      choiceId: 'act',
      weights: { needBP: 5_000, costBP: 5_000 },
      effects: [{ kind: 'trait.add', traitId: TRAIT_A }],
    }],
    maxFiresPerWorld: 1_000,
    ...overrides,
  };
}

function emptyRules() {
  return { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
}

interface RetagInput {
  readonly seed: string;
  readonly registry: ContentRegistry;
  readonly origin: string;
  readonly monthIndex?: number;
}

/**
 * Builds a schema-11 world from the frozen M8 bootstrap (the C4
 * `createM9World`/`createM9ScenarioWorld` factories are not in this lane):
 * retags the M8 state to v9 with the pinned manifest, one v9 `world_upgraded`
 * marker and the empty `rules` slice.
 */
function buildM9World(input: RetagInput): M9WorldState {
  const manifest: ContentManifest = input.registry.manifest();
  const origin = input.origin;
  const monthIndex = input.monthIndex ?? 0;
  const m8 = createM8World({ seed: input.seed, registry: input.registry });
  const worldId = deriveM9WorldId({ contentHash: manifest.hash, seed: input.seed, origin: origin as never });
  const controllerId = deriveM9ControllerId(worldId, input.seed);
  const markerSequence = m8.eventSequence + 1;
  const marker = m9WorldUpgradedEventSchema.parse({
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m8.worldId,
      sourceEngineVersion: '0.10.0',
      sourceSchemaVersion: 10,
      sourceArchiveFloorSequence: m8.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m8.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId: 'f'.repeat(64),
    },
  });
  const events = [...(m8.events as unknown as unknown[]), marker];
  return {
    ...(structuredClone(m8) as unknown as Record<string, unknown>),
    schemaVersion: M9_SCHEMA_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    worldId,
    controllerId,
    origin,
    content: manifest,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...m8.diagnostics, eventsDropped: markerSequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as { readonly monthIndex: number }).monthIndex === monthIndex).length,
    rules: emptyRules(),
  } as unknown as M9WorldState;
}

function scenarioWorld(seed: string, definitions: readonly ContentPack['definitions'][number][]): M9WorldState {
  const registry = createM9ContentRegistry().withPacks(buildPack(definitions));
  const state = buildM9World({ seed, registry, origin: SCENARIO_ORIGIN });
  expect(expectValid(state)).toBe(true);
  return state;
}

function expectValid(state: M9WorldState): boolean {
  const parsed = SCHEMA.safeParse(state);
  if (parsed.success) return true;
  throw new Error(parsed.error.issues.slice(0, 6)
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
}

function actorOf(state: M9WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M9 test world has no controlled character');
  return actor;
}

function contractFactsFor(state: ArchiveSource): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

interface ArchiveSource {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly contracts: readonly { readonly contractId: string }[];
  readonly economy: { readonly ledger: readonly { readonly monthIndex: number }[] };
}

function nextArchive(state: ArchiveSource): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M9ArchiveBudgetContext['contractFactsById'],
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

function contractIdOf(event: M9ArchiveEvent): string | null {
  const participants = (event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [];
  const participant = participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string');
  if (participant?.id) return participant.id;
  const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
  return typeof payload?.contractId === 'string' ? payload.contractId : null;
}

function currentArchive(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m9-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M9ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M9ArchiveEvent[]>();
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions = current.flatMap((event) => {
    const fields = fieldsOf(event);
    if (!fields) return [];
    const { budgetClass, commandExecutionId } = fields;
    let source: string;
    if (commandExecutionId === null) {
      source = budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (commandExecutionId === monthlyId) {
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
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof (event as { readonly payload?: Record<string, unknown> }).payload?.settlementId === 'string'
          ? (event as { readonly payload: { readonly settlementId: string } }).payload.settlementId
          : null)
        : null,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M9ArchiveBudgetContext['contractFactsById'],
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

function advanceOneMonth(state: M9WorldState): {
  readonly state: M9WorldState;
  readonly events: readonly M9ArchiveEvent[];
} {
  const outcome = advanceM9Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status === 'rejected') {
    throw new Error(`advanceM9Month rejected: ${outcome.result.code} ${outcome.result.message}`);
  }
  expect(outcome.result.status).toBe('applied');
  expectValid(outcome.state);
  return { state: outcome.state, events: outcome.result.events };
}

interface EventView {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly eventFormatVersion: number;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly visibility: string;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly causalRefs: readonly string[];
  readonly payload: Record<string, unknown>;
}

function view(event: M9ArchiveEvent): EventView {
  return event as unknown as EventView;
}

function expectAtomicRejection(
  outcome: ReturnType<typeof advanceM9Month>,
  before: M9WorldState,
  beforeHash: string,
  code: string,
): void {
  expect(outcome.result.status).toBe('rejected');
  if (outcome.result.status !== 'rejected') return;
  expect(outcome.result.code).toBe(code);
  expect(outcome.result.message).toContain(`[${code}]`);
  expect(outcome.state).toBe(before);
  expect(hashM9WorldState(outcome.state)).toBe(beforeHash);
  expect(outcome.state.revision).toBe(before.revision);
  expect(outcome.state.events).toHaveLength(before.events.length);
  expect(outcome.state.rules).toEqual(before.rules);
  expect(outcome.state.clock.monthIndex).toBe(before.clock.monthIndex);
  expect(JSON.stringify(outcome.state)).toBe(JSON.stringify(before));
}

function simulateRolls(candidate: bigint, bound: number, count: number): number[] {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % bound);
  const rolls: number[] = [];
  let current = candidate;
  while (rolls.length < count) {
    const next = splitmix64Next(current);
    current = next.state;
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    rolls.push(value % bound);
  }
  return rolls;
}

function setStreamRolls(
  state: M9WorldState,
  streamName: string,
  bound: number,
  predicate: (rolls: number[]) => boolean,
  count = 1,
): void {
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    if (predicate(simulateRolls(candidate, bound, count))) {
      encoded = candidate.toString(16).padStart(16, '0');
      break;
    }
  }
  if (encoded === null) throw new Error(`no RNG state found for ${streamName}`);
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [streamName]: encoded },
  });
}

function moveArtifactToCharacter(state: M9WorldState, artifactId: string, characterId: string): void {
  const artifact = state.supernatural.artifacts.find((candidate) => candidate.artifactId === artifactId);
  if (!artifact) throw new Error(`artifact ${artifactId} not found`);
  const fromRef = artifact.holder;
  if (fromRef.kind === 'ruin' && fromRef.id !== null) {
    state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === fromRef.id
      ? { ...ruin, heldArtifactId: null }
      : ruin);
  }
  artifact.holder = { kind: 'character', id: characterId };
  artifact.provenance = [...artifact.provenance, {
    monthIndex: state.clock.monthIndex,
    eventId: formatSequenceId('evt', state.eventSequence + 1) as never,
    kind: 'gifted',
    fromRef,
    toRef: { kind: 'character', id: characterId },
  }];
}

describe('M9 monthly rule-stage wiring (design §2.4, §5.5, M9-T-09)', () => {
  it('runs the rule stage after the frozen stages and commits rule_fired + the rules slice', () => {
    const state = scenarioWorld('m9-engine-wiring', [
      traitDefinition('trait-a'),
      ruleDefinition('rule-monthly', makeRule()),
    ]);
    const controlled = actorOf(state);
    const beforeHash = hashM9WorldState(state);
    expect(validateM9WorldState(state)).toBeNull();
    const { state: after, events } = advanceOneMonth(state);

    expect(after.clock.monthIndex).toBe(1);
    expect(after.revision).toBe(state.revision + 1);
    expect(hashM9WorldState(after)).not.toBe(beforeHash);
    expect(events.length).toBeGreaterThan(1);
    expect(events.every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expect(events.map((event) => view(event).type)).toContain('month_advanced');

    const ruleEvents = events.filter((event) => view(event).type === 'rule_fired');
    expect(ruleEvents).toHaveLength(1);
    const event = view(ruleEvents[0]!);
    const expectedMonthlyId = deriveStableId('cmd', `m9-month|${state.worldId}|1`);
    expect(event.monthIndex).toBe(1);
    expect(event.sequence).toBe(state.eventSequence + events.indexOf(ruleEvents[0]!) + 1);
    expect(event.id).toBe(formatSequenceId('evt', event.sequence));
    expect(event.budgetClass).toBe('rule_monthly');
    expect(event.visibility).toBe('objective');
    expect(event.causalRefs).toEqual([]);
    expect(event.commandExecutionId).toBe(expectedMonthlyId);
    expect(event.participants).toEqual([{ kind: 'character', id: controlled }]);
    // needBP 5000 (no need meter, 5000/5000 weights) + costBP 10000 (no cost) -> 7500.
    expect(event.payload).toEqual({
      ruleId: `${MOD_ID}:rule-monthly`,
      characterId: controlled,
      choiceId: 'act',
      scoreBP: 7_500,
      tie: false,
      outcomes: { traitsAdded: [TRAIT_A], traitsRemoved: [], meterChanges: [] },
    });
    // Finalize emits nothing after the rule stage: rule_fired is the month's last event.
    expect(view(events.at(-1)!).type).toBe('rule_fired');

    expect(after.rules).toEqual({
      traitIdsByCharacterId: { [controlled]: [TRAIT_A] },
      metersByCharacterId: {},
      ruleFireCounts: { [`${MOD_ID}:rule-monthly`]: 1 },
    });
    const retainedRule = after.events.find((candidate) => candidate.id === event.id);
    expect(retainedRule).toBeDefined();
    expect(view(retainedRule!).payload).toEqual(event.payload);
    expect(validateM9WorldState(after)).toBeNull();
    expect(hashM9WorldState(after)).toMatch(/^sha256:[0-9a-f]{64}$/u);

    // Second month: the same rule fires again and the fire counter is monotonic.
    const second = advanceOneMonth(after);
    expect(second.state.rules.ruleFireCounts).toEqual({ [`${MOD_ID}:rule-monthly`]: 2 });
    expect(second.state.rules.traitIdsByCharacterId).toEqual({ [controlled]: [TRAIT_A] });
    expect(validateM9WorldState(second.state)).toBeNull();
  });

  it('matches event-triggered rules against the events emitted by the frozen and M7 stages earlier in the month', () => {
    const pack = buildPack([
      traitDefinition('trait-a'),
      traitDefinition('trait-b'),
      ruleDefinition('rule-breakthrough', makeRule({
        trigger: { kind: 'event', eventTypes: ['breakthrough_achieved'] },
        capabilities: ['write:traits', 'emit:events'],
        choices: [{
          choiceId: 'act',
          weights: { needBP: 5_000, costBP: 5_000 },
          effects: [{ kind: 'trait.add', traitId: TRAIT_B }],
        }],
      })),
      // `historical_start_selected` can never appear in a month advance (month-0 command only).
      ruleDefinition('rule-selection', makeRule({
        trigger: { kind: 'event', eventTypes: ['historical_start_selected'] },
        capabilities: ['write:traits', 'emit:events'],
        choices: [{
          choiceId: 'act',
          weights: { needBP: 5_000, costBP: 5_000 },
          effects: [{ kind: 'trait.add', traitId: TRAIT_A }],
        }],
      })),
    ]);
    const registry = createM9ContentRegistry().withPacks(pack);
    const state = buildM9World({ seed: 'm9-engine-event-trigger', registry, origin: SCENARIO_ORIGIN });
    expectValid(state);
    const packContent = m7Content(registry);
    const staged = structuredClone(state);
    // Stage the M7-5 breakthrough stage: an insight artifact held by a character and a
    // successful breakthrough draw. M7-5 emits `breakthrough_achieved` inside the month.
    const insightArtifact = staged.supernatural.artifacts.find((artifact) =>
      artifact.status === 'intact' && packContent.artifactBlueprint(artifact.blueprintId).capability === 'insight');
    expect(insightArtifact).toBeDefined();
    const candidate = staged.characters.find((character) =>
      character.status === 'living' && character.characterId !== actorOf(staged))!;
    moveArtifactToCharacter(staged, insightArtifact!.artifactId, candidate.characterId);
    setStreamRolls(staged, M7_RNG_STREAMS.breakthrough, 10_000, ([roll]) => roll! < M7_BREAKTHROUGH_BASE_BP);
    expectValid(staged);

    const controlled = actorOf(staged);
    const { state: after, events } = advanceOneMonth(staged);
    const views = events.map(view);
    const types = views.map((event) => event.type);
    const breakthroughAt = types.indexOf('breakthrough_achieved');
    expect(breakthroughAt).toBeGreaterThan(-1);
    const ruleViews = views.filter((event) => event.type === 'rule_fired');
    expect(ruleViews).toHaveLength(1);
    expect(ruleViews[0]!.payload.ruleId).toBe(`${MOD_ID}:rule-breakthrough`);
    expect(ruleViews[0]!.payload.characterId).toBe(controlled);
    expect(ruleViews[0]!.payload.outcomes).toEqual({ traitsAdded: [TRAIT_B], traitsRemoved: [], meterChanges: [] });
    // Rule stage runs after every frozen/M7 stage: the first rule_fired follows all non-rule events.
    const firstRuleIndex = types.indexOf('rule_fired');
    const lastNonRuleIndex = views.reduce((last, event, index) => event.type === 'rule_fired' ? last : index, -1);
    expect(firstRuleIndex).toBeGreaterThan(lastNonRuleIndex);
    expect(firstRuleIndex).toBeGreaterThan(breakthroughAt);
    // The non-matching event-triggered rule never fired and never counted.
    expect(after.rules.ruleFireCounts).toEqual({ [`${MOD_ID}:rule-breakthrough`]: 1 });
    expect(after.rules.traitIdsByCharacterId).toEqual({ [controlled]: [TRAIT_B] });
    expect(validateM9WorldState(after)).toBeNull();
  });

  it('keeps rule writes out of the frozen slices and RNG (I-38): a ruled month matches the frozen M8 month', () => {
    const pack = buildPack([
      traitDefinition('trait-a'),
      ruleDefinition('rule-monthly', makeRule({
        conditions: [{ kind: 'character.living' }],
        capabilities: ['read:frozen', 'write:traits', 'emit:events'],
      })),
    ]);
    const registry = createM9ContentRegistry().withPacks(pack);
    const seed = 'm9-engine-i38';
    const m8 = createM8World({ seed, registry });
    const m9 = buildM9World({ seed, registry, origin: SCENARIO_ORIGIN });
    expect(validateM9WorldState(m9)).toBeNull();

    const m8Outcome = advanceM8Month({
      state: m8,
      archive: nextArchive(m8) as unknown as M8ArchiveBudgetContext,
      interruptionPolicy: 'none',
    });
    const m9Outcome = advanceM9Month({ state: m9, archive: nextArchive(m9), interruptionPolicy: 'none' });
    expect(m8Outcome.result.status).toBe('applied');
    expect(m9Outcome.result.status).toBe('applied');
    if (m9Outcome.result.status === 'rejected') return;
    const m8State = m8Outcome.state as unknown as Record<string, unknown>;
    const m9State = m9Outcome.state as unknown as Record<string, unknown>;
    const EVENT_ID_PATTERN = /^evt_[0-9a-z]+$/u;
    const CMD_ID_PATTERN = /^cmd_[0-9a-z]+$/u;
    const normalize = (value: unknown): unknown => {
      if (typeof value === 'string') {
        if (EVENT_ID_PATTERN.test(value)) return '<evt>';
        if (CMD_ID_PATTERN.test(value)) return '<cmd>';
        return value;
      }
      if (Array.isArray(value)) return value.map(normalize);
      if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>)
          .sort(([left], [right]) => compareStableIds(left, right))
          .map(([key, entry]) => [key, normalize(entry)]));
      }
      return value;
    };
    const frozenKeys = [
      'characters', 'economy', 'politics', 'civics', 'supernatural', 'healthByCharacterId',
      'relationships', 'memories', 'goals', 'activities', 'clans', 'parentage', 'completedTeachings',
      'rng', 'contracts', 'clock', 'tickCount', 'revision', 'focusCharacterId', 'seed',
      'archiveFloorSequence', 'legacyEventsUnavailable', 'currentMonthBirthCount', 'currentMonthCombatEncounterCount',
    ] as const;
    for (const key of frozenKeys) {
      expect(normalize(m8State[key]), `frozen slice ${key}`).toEqual(normalize(m9State[key]));
    }
    // Non-vacuous: the M9 month fired its controlled-character rule, M8 has no rules at all.
    expect(m9Outcome.state.rules.ruleFireCounts).toEqual({ [`${MOD_ID}:rule-monthly`]: 1 });
    expect(m9Outcome.state.events.filter((event) => event.type === 'rule_fired')).toHaveLength(1);
    expect(m8Outcome.state.events.filter((event: { readonly type: string }) => event.type === 'rule_fired')).toHaveLength(0);
    expect(validateM9WorldState(m9Outcome.state)).toBeNull();
  });

  it('rejects the whole month atomically when the rule stage hits RULE_FIRE_LIMIT', () => {
    const state = scenarioWorld('m9-engine-fire-limit', [
      traitDefinition('trait-a'),
      ruleDefinition('rule-all', makeRule({
        appliesTo: 'living_characters',
        capabilities: ['write:traits', 'emit:events'],
      })),
    ]);
    expect(state.characters.filter((character) => character.status === 'living').length)
      .toBeGreaterThan(M9_MAX_TRAITS_PER_CHARACTER * 4);
    const beforeHash = hashM9WorldState(state);
    const beforeJson = JSON.stringify(state);

    const outcome = advanceM9Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expectAtomicRejection(outcome, state, beforeHash, 'RULE_FIRE_LIMIT');
    expect(JSON.stringify(state)).toBe(beforeJson);
    expect(validateM9WorldState(state)).toBeNull();

    // Same rejection through the public `advance` command returns the untouched input state.
    const commandOutcome = executeM9Command(state, {
      commandId: 'm9-engine-fire-limit-cmd',
      actorId: actorOf(state),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, currentArchive(state));
    expect(commandOutcome.result.status).toBe('rejected');
    if (commandOutcome.result.status === 'rejected') {
      expect(commandOutcome.result.code).toBe('RULE_FIRE_LIMIT');
      expect(commandOutcome.result.message).toContain('[RULE_FIRE_LIMIT]');
    }
    expect(commandOutcome.state).toBe(state);
    expect(hashM9WorldState(commandOutcome.state)).toBe(beforeHash);
    expect(JSON.stringify(state)).toBe(beforeJson);
  });

  it('rejects the whole month atomically on RULE_STATE_LIMIT for the 9th trait and the 9th meter', () => {
    const traitDefs = Array.from({ length: 9 }, (_, index) => traitDefinition(`trait-${index + 1}`));
    const traitRule = (index: number, pool: readonly string[]) => ruleDefinition(`rule-trait-${index}`, makeRule({
      choices: [{
        choiceId: 'act',
        weights: { needBP: 5_000, costBP: 5_000 },
        effects: pool.map((traitId) => ({ kind: 'trait.add' as const, traitId })),
      }],
    }));
    const traitState = scenarioWorld('m9-engine-state-limit-trait', [
      ...traitDefs,
      traitRule(1, traitDefs.slice(0, 4).map((definition) => definition.id)),
      traitRule(2, traitDefs.slice(4, 8).map((definition) => definition.id)),
      traitRule(3, [traitDefs[8]!.id]),
    ]);
    const traitHash = hashM9WorldState(traitState);
    const traitOutcome = advanceM9Month({ state: traitState, archive: nextArchive(traitState), interruptionPolicy: 'none' });
    expectAtomicRejection(traitOutcome, traitState, traitHash, 'RULE_STATE_LIMIT');

    const meterDefs = Array.from({ length: 9 }, (_, index) => meterDefinition(`meter-${index + 1}`, 0, 10, 5));
    const meterRule = (index: number, pool: readonly string[]) => ruleDefinition(`rule-meter-${index}`, makeRule({
      capabilities: ['write:meters', 'emit:events'],
      choices: [{
        choiceId: 'act',
        weights: { needBP: 5_000, costBP: 5_000 },
        effects: pool.map((meterId) => ({ kind: 'meter.add' as const, meterId, delta: 1 })),
      }],
    }));
    const meterState = scenarioWorld('m9-engine-state-limit-meter', [
      ...meterDefs,
      meterRule(1, meterDefs.slice(0, 4).map((definition) => definition.id)),
      meterRule(2, meterDefs.slice(4, 8).map((definition) => definition.id)),
      meterRule(3, [meterDefs[8]!.id]),
    ]);
    const meterHash = hashM9WorldState(meterState);
    const meterOutcome = advanceM9Month({ state: meterState, archive: nextArchive(meterState), interruptionPolicy: 'none' });
    expectAtomicRejection(meterOutcome, meterState, meterHash, 'RULE_STATE_LIMIT');
  });

  it('rejects the whole month atomically when the rule stage exceeds RULE_EVALUATION_LIMIT', () => {
    const definitions: ContentPack['definitions'][number][] = [
      traitDefinition('trait-a'),
      meterDefinition('meter-zero', 0, 10, 0),
    ];
    const conditions = Array.from({ length: 8 }, () => ({ kind: 'character.living' as const }));
    const when = Array.from({ length: 4 }, () => ({ kind: 'character.living' as const }));
    // 64 rules * living chars * (8 conditions + 4 choices * 4 `when`) = 24 steps per evaluation:
    // with ~72 living characters the 65,664 step budget is crossed without a single fire.
    for (let index = 0; index < M9_MAX_RULES_ACTIVE; index += 1) {
      const choices = Array.from({ length: 4 }, (_, choiceIndex) => ({
        choiceId: `choice-${choiceIndex}`,
        weights: { needBP: 5_000, costBP: 5_000 },
        when,
        cost: [{ meterId: METER_ZERO, amount: 1 }],
        effects: [{ kind: 'trait.add' as const, traitId: TRAIT_A }],
      }));
      definitions.push(ruleDefinition(`rule-${String(index).padStart(2, '0')}`, makeRule({
        appliesTo: 'living_characters',
        capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
        conditions,
        choices: choices.slice(0, M9_MAX_EFFECTS_PER_CHOICE),
      })));
    }
    const state = scenarioWorld('m9-engine-eval-limit', definitions);
    const beforeHash = hashM9WorldState(state);
    const outcome = advanceM9Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expectAtomicRejection(outcome, state, beforeHash, 'RULE_EVALUATION_LIMIT');
    expect(validateM9WorldState(state)).toBeNull();
  });
});

describe('M9 finalize hooks, budgets and monthly ids (design §5.5, §8.3)', () => {
  it('recomputes the 25-class current-month budget, validates caps, ledgers and the command log', () => {
    const state = scenarioWorld('m9-engine-finalize', [
      traitDefinition('trait-a'),
      ruleDefinition('rule-monthly', makeRule()),
    ]);
    const first = advanceOneMonth(state);
    const second = advanceOneMonth(first.state);

    expect(second.state.clock.monthIndex).toBe(2);
    expect(second.state.revision).toBe(state.revision + 2);
    const month = 2;
    const currentMonthEvents = second.state.events.filter((event) => event.monthIndex === month);
    expect(second.state.currentMonthEventCount).toBe(currentMonthEvents.length);
    expect(second.state.currentMonthEventCount).toBe(second.events.length);
    expect(second.state.currentMonthEventCount).toBeLessThanOrEqual(M9_MONTH_EVENT_CAP);

    const classified = currentMonthEvents.map((event) => ({
      monthIndex: event.monthIndex,
      budgetClass: (event as unknown as { readonly budgetClass: M9BudgetClass }).budgetClass,
    }));
    const counts = currentMonthBudgetCounts(classified, month);
    expect(Object.keys(counts)).toHaveLength(25);
    expect(Object.values(counts).reduce((total, value) => total + value, 0)).toBe(currentMonthEvents.length);
    expect(counts.rule_monthly).toBe(1);
    for (const [budgetClass, count] of Object.entries(counts)) {
      expect(count, `class ${budgetClass}`).toBeLessThanOrEqual(M9_MONTHLY_CLASS_CAPS[budgetClass as M9BudgetClass]);
    }
    expect(currentMonthEvents.length).toBeLessThanOrEqual(M9_MONTH_EVENT_CAP);
    expect(M9_MAX_EVENTS).toBe(M9_MONTH_EVENT_CAP);

    const ledger = second.state.economy.ledger;
    expect(ledger.filter((entry) => entry.monthIndex === month).length).toBeLessThanOrEqual(M9_LEDGER_MONTHLY_CAP);
    expect(ledger.filter((entry) => entry.monthIndex >= month - 1).length)
      .toBeLessThanOrEqual(M9_LEDGER_RETENTION_TAIL_CAP);

    const monthlyId = deriveStableId('cmd', `m9-month|${state.worldId}|${month}`);
    expect(second.state.commandLog.at(-1)).toEqual({
      commandId: monthlyId,
      fingerprint: hashCanonical({ kind: 'advance_m9_month', monthIndex: month }),
      revisionAfter: second.state.revision,
      monthsAdvanced: 1,
    });
    expect(first.state.commandLog.at(-1)?.commandId).toBe(deriveStableId('cmd', `m9-month|${state.worldId}|1`));
    expect(validateM9WorldState(second.state)).toBeNull();
  });

  it('rejects the month atomically through M9MonthFailure on budget and archive failures', () => {
    expect(new M9MonthFailure('MONTH_EVENT_BUDGET_EXCEEDED', 'x')).toBeInstanceOf(M7MonthFailure);
    expect(new M9MonthFailure('RULE_FIRE_LIMIT', 'x')).toBeInstanceOf(M9MonthFailure);

    const state = scenarioWorld('m9-engine-atomic', [traitDefinition('trait-a')]);
    const beforeHash = hashM9WorldState(state);

    const archive = nextArchive(state);
    const badArchive: M9ArchiveBudgetContext = {
      ...archive,
      budget: { ...archive.budget, migrationSourceMonthEventCount: 1 },
    };
    const budgetOutcome = advanceM9Month({ state, archive: badArchive, interruptionPolicy: 'none' });
    expect(budgetOutcome.result.status).toBe('rejected');
    if (budgetOutcome.result.status === 'rejected') {
      expect(budgetOutcome.result.code).toBe('MONTH_EVENT_BUDGET_EXCEEDED');
      expect(budgetOutcome.result.monthIndex).toBe(1);
    }
    expect(budgetOutcome.state).toBe(state);
    expect(hashM9WorldState(budgetOutcome.state)).toBe(beforeHash);

    const staleArchive: M9ArchiveBudgetContext = { ...archive, headRevision: archive.headRevision + 1 };
    const stale = advanceM9Month({ state, archive: staleArchive, interruptionPolicy: 'none' });
    expect(stale.result.status).toBe('rejected');
    if (stale.result.status === 'rejected') expect(stale.result.code).toBe('BUDGET_HISTORY_INCOMPLETE');
    expect(stale.state).toBe(state);
    expect(hashM9WorldState(stale.state)).toBe(beforeHash);
  });

  it('binds advanceM9Month to m9-month ids and lets prehistory pass m9-prehistory', () => {
    const state = buildM9World({ seed: 'm9-engine-prefix', registry: BASE_REGISTRY, origin: 'new' });
    expect(validateM9WorldState(state)).toBeNull();
    const normal = advanceOneMonth(state);
    const expectedNormal = deriveStableId('cmd', `m9-month|${state.worldId}|1`);
    expect(normal.events.length).toBeGreaterThan(0);
    expect(normal.events.every((event) => view(event).commandExecutionId === expectedNormal)).toBe(true);

    const prehistoryOutcome = advanceM9Month({
      state,
      archive: nextArchive(state),
      interruptionPolicy: 'none',
      commandPrefix: 'm9-prehistory',
    });
    expect(prehistoryOutcome.result.status).toBe('applied');
    if (prehistoryOutcome.result.status === 'rejected') return;
    const expectedPrehistory = deriveStableId('cmd', `m9-prehistory|${state.worldId}|1`);
    expect(prehistoryOutcome.result.events.length).toBeGreaterThan(0);
    expect(prehistoryOutcome.result.events.every((event) => view(event).commandExecutionId === expectedPrehistory)).toBe(true);
    expect(hashM9WorldState(prehistoryOutcome.state)).not.toBe(hashM9WorldState(normal.state));
    expect(validateM9WorldState(prehistoryOutcome.state)).toBeNull();
  });
});
