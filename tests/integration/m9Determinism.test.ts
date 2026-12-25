import { describe, expect, it } from 'vitest';

import {
  advanceM9Month,
  executeM9Command,
  type M9ArchiveBudgetContext,
  type M9CommandOutcome,
} from '../../src/simulation/core/m9Engine';
import {
  createM9ContentRegistry,
} from '../../src/simulation/core/m9Content';
import {
  createM9WorldStateSchema,
  deriveM9ControllerId,
  deriveM9WorldId,
  hashM9WorldState,
} from '../../src/simulation/core/m9State';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  m9WorldUpgradedEventSchema,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import type { M9RuleDefinition } from '../../src/simulation/rules/types';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import type { ContentManifest, ContentPack, ContentRegistry } from '../../src/simulation/core/registry';

const REGISTRY: ContentRegistry = createM9ContentRegistry();
const SCHEMA = createM9WorldStateSchema();

function retag(m8: ReturnType<typeof createM8World>, seed: string, registry: ContentRegistry, origin: string): M9WorldState {
  const manifest: ContentManifest = registry.manifest();
  const worldId = deriveM9WorldId({ contentHash: manifest.hash, seed, origin: origin as never });
  const controllerId = deriveM9ControllerId(worldId, seed);
  const markerSequence = m8.eventSequence + 1;
  const marker = m9WorldUpgradedEventSchema.parse({
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: m8.clock.monthIndex,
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
      (event as { readonly monthIndex: number }).monthIndex === m8.clock.monthIndex).length,
    rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
  } as unknown as M9WorldState;
}

function freshWorld(seed: string, registry: ContentRegistry = REGISTRY, origin = 'new'): M9WorldState {
  const state = retag(createM8World({ seed, registry }), seed, registry, origin);
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

function contractFactsFor(state: M9WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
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
  const contractIdOf = (event: M9ArchiveEvent): string | null => {
    const participants = (event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [];
    const participant = participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string');
    if (participant?.id) return participant.id;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    return typeof payload?.contractId === 'string' ? payload.contractId : null;
  };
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
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    return [{
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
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

function nextArchive(state: M9WorldState): M9ArchiveBudgetContext {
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

type Step =
  | { readonly kind: 'select'; readonly targetOffset: number }
  | { readonly kind: 'explore_ruin'; readonly approach: 'cautious' | 'bold' }
  | { readonly kind: 'advance'; readonly months: number };

interface RunRecord {
  readonly state: M9WorldState;
  readonly statuses: readonly string[];
  readonly events: readonly M9ArchiveEvent[];
  readonly hashes: readonly string[];
}

function runStep(state: M9WorldState, step: Step, commandId: string): M9CommandOutcome {
  if (step.kind === 'select') {
    const living = state.characters
      .filter((character) => character.status === 'living')
      .map((character) => character.characterId as string)
      .sort(compareStableIds);
    const actor = state.politics.controlledCharacterId;
    const target = living.filter((id) => id !== actor)[step.targetOffset % Math.max(1, living.length - 1)] ?? living[0]!;
    return executeM9Command(state, {
      kind: 'select_start_character',
      commandId,
      actorId: 'player',
      characterId: target,
    }, currentArchive(state));
  }
  if (step.kind === 'explore_ruin') {
    const actor = state.politics.controlledCharacterId!;
    const actorRecord = state.characters.find((character) => character.characterId === actor)!;
    const targetRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === actorRecord.locationId)
      ?? [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
    return executeM9Command(state, {
      commandId,
      actorId: actor,
      expectedRevision: state.revision,
      kind: 'explore_ruin',
      payload: { actingCharacterId: actor, ruinId: targetRuin.ruinId, approach: step.approach },
    }, currentArchive(state));
  }
  const actor = state.politics.controlledCharacterId!;
  return executeM9Command(state, {
    commandId,
    actorId: actor,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months: step.months, interruptionPolicy: 'none' },
  }, currentArchive(state));
}

function runScript(seed: string, steps: readonly Step[]): RunRecord {
  let state = freshWorld(seed);
  const statuses: string[] = [];
  const events: M9ArchiveEvent[] = [];
  const hashes: string[] = [hashM9WorldState(state)];
  let counter = 0;
  for (const step of steps) {
    counter += 1;
    const outcome = runStep(state, step, `det-m9-cmd-${counter}`);
    statuses.push(outcome.result.status === 'rejected' ? `rejected:${outcome.result.code}` : outcome.result.status);
    if (outcome.result.status === 'applied' || outcome.result.status === 'interrupted') {
      events.push(...outcome.result.events);
      state = outcome.state;
    }
    expect(SCHEMA.safeParse(state).success).toBe(true);
    hashes.push(hashM9WorldState(state));
  }
  return { state, statuses, events, hashes };
}

const SCRIPT: readonly Step[] = [
  { kind: 'select', targetOffset: 0 },
  { kind: 'explore_ruin', approach: 'cautious' },
  { kind: 'advance', months: 1 },
  { kind: 'select', targetOffset: 1 },
  { kind: 'explore_ruin', approach: 'bold' },
  { kind: 'advance', months: 2 },
];

function ruledWorld(seed: string): M9WorldState {
  const MOD_ID = 'm9-detmod';
  const ruleData: M9RuleDefinition = {
    labelKey: 'm9.det.rule.label',
    descriptionKey: 'm9.det.rule.description',
    trigger: { kind: 'monthly' },
    appliesTo: 'controlled_character',
    capabilities: ['read:frozen', 'write:traits', 'emit:events'],
    conditions: [{ kind: 'character.living' }],
    choices: [{
      choiceId: 'act',
      weights: { needBP: 5_000, costBP: 5_000 },
      effects: [{ kind: 'trait.add', traitId: `${MOD_ID}:trait-a` }],
    }],
    maxFiresPerWorld: 1_000,
  };
  const pack: ContentPack = {
    id: MOD_ID,
    version: '1.0.0',
    definitions: [
      { id: `${MOD_ID}:trait-a`, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.det.trait.a' } },
      { id: `${MOD_ID}:rule-monthly`, kind: 'm9_rule', version: '1.0.0', data: ruleData },
      {
        id: `${MOD_ID}:scenario-det`,
        kind: 'm9_scenario',
        version: '1.0.0',
        data: {
          labelKey: 'm9.det.scenario.label',
          descriptionKey: 'm9.det.scenario.description',
          modIds: [MOD_ID],
          baseRules: 'exclude',
        },
      },
    ],
  };
  const registry = createM9ContentRegistry().withPacks(pack);
  return freshWorld(seed, registry, `scenario:${MOD_ID}/scenario-det`);
}

describe('M9 determinism and replay compatibility (design §2.2, §5.5, M9-T-07)', () => {
  it('produces identical hashes, events and command statuses for the same seed and command sequence', { timeout: 300_000 }, () => {
    const left = runScript('m9-determinism-1', SCRIPT);
    const right = runScript('m9-determinism-1', SCRIPT);
    expect(left.statuses).toEqual(right.statuses);
    expect(left.hashes).toEqual(right.hashes);
    expect(hashM9WorldState(left.state)).toBe(hashM9WorldState(right.state));
    expect(JSON.stringify(left.events)).toBe(JSON.stringify(right.events));
    expect(left.state).toEqual(right.state);
    // Non-vacuous: selection applied once, a second selection closed, months advanced.
    expect(left.statuses[0]).toBe('applied');
    expect(left.statuses[3]).toBe('rejected:HISTORICAL_SELECTION_CLOSED');
    expect(left.state.clock.monthIndex).toBe(3);
    expect(left.state.events.filter((event) => event.type === 'historical_start_selected')).toHaveLength(1);
    expect(left.events.length).toBeGreaterThan(0);
    expect(left.events.every((event) => (event as unknown as { readonly eventFormatVersion: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expect(left.hashes.length).toBe(SCRIPT.length + 1);
  });

  it('is identical before and after a schema-validated JSON save/reload round trip', { timeout: 300_000 }, () => {
    const before = runScript('m9-determinism-resume', SCRIPT.slice(0, 3));
    const parsedState = SCHEMA.parse(JSON.parse(JSON.stringify(before.state))) as M9WorldState;
    expect(hashM9WorldState(parsedState)).toBe(hashM9WorldState(before.state));
    expect(parsedState).toEqual(before.state);

    const uninterrupted = runScript('m9-determinism-resume', SCRIPT);
    const tailSteps = SCRIPT.slice(3);
    let state = parsedState;
    const tailStatuses: string[] = [];
    const tailEvents: M9ArchiveEvent[] = [];
    let counter = 3;
    for (const step of tailSteps) {
      counter += 1;
      const outcome = runStep(state, step, `det-m9-cmd-${counter}`);
      tailStatuses.push(outcome.result.status === 'rejected' ? `rejected:${outcome.result.code}` : outcome.result.status);
      if (outcome.result.status === 'applied' || outcome.result.status === 'interrupted') {
        tailEvents.push(...outcome.result.events);
        state = outcome.state;
      }
    }
    expect(tailStatuses).toEqual(uninterrupted.statuses.slice(3));
    expect(JSON.stringify(tailEvents)).toBe(JSON.stringify(uninterrupted.events.slice(before.events.length)));
    expect(hashM9WorldState(state)).toBe(hashM9WorldState(uninterrupted.state));
    expect(state).toEqual(uninterrupted.state);
  });

  it('advances identically through advanceM9Month and through the advance command', { timeout: 300_000 }, () => {
    const base = freshWorld('m9-determinism-advance');
    const target = base.characters.find((character) =>
      character.characterId !== base.politics.controlledCharacterId && character.status === 'living')!;
    const selected = executeM9Command(base, {
      kind: 'select_start_character',
      commandId: 'det-m9-select-1',
      actorId: 'player',
      characterId: target.characterId,
    }, currentArchive(base));
    expect(selected.result.status).toBe('applied');
    const start = selected.state;

    const direct = advanceM9Month({ state: start, archive: nextArchive(start), interruptionPolicy: 'none' });
    expect(direct.result.status).toBe('applied');
    const viaCommand = executeM9Command(start, {
      commandId: 'det-m9-advance-1',
      actorId: start.politics.controlledCharacterId!,
      expectedRevision: start.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, currentArchive(start));
    expect(viaCommand.result.status).toBe('applied');
    expect(direct.result.status).toBe('applied');
    if (direct.result.status !== 'applied' || viaCommand.result.status !== 'applied') return;
    // Only the outer command-log entry differs (advance records itself).
    expect(viaCommand.state.commandLog.slice(0, direct.state.commandLog.length)).toEqual(direct.state.commandLog);
    expect(viaCommand.state.commandLog.length).toBe(direct.state.commandLog.length + 1);
    const stripOuterLog = {
      ...viaCommand.state,
      commandLog: viaCommand.state.commandLog.slice(0, direct.state.commandLog.length),
    };
    expect(hashM9WorldState(stripOuterLog)).toBe(hashM9WorldState(direct.state));
    expect(viaCommand.state.clock.monthIndex).toBe(1);
    expect(viaCommand.state.revision).toBe(direct.state.revision);
    expect(JSON.stringify(viaCommand.result.events)).toBe(JSON.stringify(direct.result.events));
  });

  it('runs the monthly rule stage deterministically across repeated worlds and months', { timeout: 300_000 }, () => {
    const left = ruledWorld('m9-determinism-rules');
    const right = ruledWorld('m9-determinism-rules');
    expect(hashM9WorldState(left)).toBe(hashM9WorldState(right));
    expect(left.events.length).toBeGreaterThan(0);

    let leftState = left;
    let rightState = right;
    const leftHashes: string[] = [];
    const rightHashes: string[] = [];
    const leftEvents: string[] = [];
    for (let month = 1; month <= 3; month += 1) {
      const leftOutcome = advanceM9Month({ state: leftState, archive: nextArchive(leftState), interruptionPolicy: 'none' });
      const rightOutcome = advanceM9Month({ state: rightState, archive: nextArchive(rightState), interruptionPolicy: 'none' });
      expect(leftOutcome.result.status).toBe('applied');
      expect(rightOutcome.result.status).toBe('applied');
      if (leftOutcome.result.status === 'rejected' || rightOutcome.result.status === 'rejected') return;
      expect(JSON.stringify(leftOutcome.result.events)).toBe(JSON.stringify(rightOutcome.result.events));
      expect(leftOutcome.result.events.filter((event) => event.type === 'rule_fired')).toHaveLength(1);
      leftState = leftOutcome.state;
      rightState = rightOutcome.state;
      expect(hashM9WorldState(leftState)).toBe(hashM9WorldState(rightState));
      leftHashes.push(hashM9WorldState(leftState));
      rightHashes.push(hashM9WorldState(rightState));
      leftEvents.push(...leftOutcome.result.events.map((event) => event.id));
    }
    expect(leftHashes).toEqual(rightHashes);
    expect(leftHashes).toHaveLength(3);
    expect(new Set(leftHashes).size).toBe(3);
    expect(leftState.rules.ruleFireCounts).toEqual({ 'm9-detmod:rule-monthly': 3 });
    expect(SCHEMA.safeParse(leftState).success).toBe(true);

    // Same forced seed is stable: a second independent build+run hashes to the same value.
    let repeat = ruledWorld('m9-determinism-rules');
    for (let month = 1; month <= 3; month += 1) {
      const outcome = advanceM9Month({ state: repeat, archive: nextArchive(repeat), interruptionPolicy: 'none' });
      expect(outcome.result.status).toBe('applied');
      if (outcome.result.status === 'rejected') return;
      repeat = outcome.state;
    }
    expect(hashM9WorldState(repeat)).toBe(hashM9WorldState(leftState));
  });
});
