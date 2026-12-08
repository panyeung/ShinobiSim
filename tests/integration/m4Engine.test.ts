import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { createM3World } from '../../src/simulation/core/state';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import {
  M4_ENGINE_VERSION,
  M4_SCHEMA_VERSION,
  m4ArchiveEventSchema,
  type M4ArchiveEvent,
} from '../../src/simulation/core/m4Types';
import {
  createM4WorldStateSchema,
  type M4WorldState,
} from '../../src/simulation/core/m4State';
import {
  M4_MAX_COMMAND_RESULT_EVENTS,
  m4CommandResultSchema,
} from '../../src/simulation/core/m4Commands';
import {
  checkM4EventBudget,
  type M4BudgetClass,
  type M4BudgetEmission,
  type M4BudgetSource,
} from '../../src/simulation/core/m4Budget';
import {
  advanceM4Month,
  executeM4Command,
  type M4ArchiveBudgetContext,
} from '../../src/simulation/core/engine';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { canonicalJson } from '../../src/simulation/core/hash';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import type { M3WorldState } from '../../src/simulation/core/types';
import { advanceM3Month } from '../../src/simulation/core/engine';

const REGISTRY = createM4Registry();
const CONTENT = m4Content(REGISTRY);
const OFFICE_PROVINCES: Record<string, string> = Object.fromEntries(
  Array.from({ length: 6 }, (_, index) => {
    const officeId = `shinobi-m3:office-authority-s${index + 1}`;
    return [officeId, CONTENT.combatProvinceByOffice(officeId)!];
  }),
);
const SCHEMA = createM4WorldStateSchema(OFFICE_PROVINCES);
const ARENA_ID = 'shinobi-m4:arena-p1';
const ARENA_PROVINCE = 'shinobi-m1:location-hidden-leaf';
const BASIC_TECHNIQUE = 'shinobi-m4:technique-basic-strike';

function assertValidM4(state: M4WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
}

function markerFor(state: M3WorldState, sequence: number): Record<string, unknown> {
  return {
    eventFormatVersion: 4,
    id: formatSequenceId('evt', sequence),
    monthIndex: state.clock.monthIndex,
    sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: state.worldId,
      sourceEngineVersion: '0.5.0',
      sourceSchemaVersion: 5,
      sourceArchiveFloorSequence: state.archiveFloorSequence,
      sourceLegacyEventsUnavailable: state.archiveFloorSequence - 1,
      sourceHistoryDigest: 'a'.repeat(64),
      targetEngineVersion: M4_ENGINE_VERSION,
      targetSchemaVersion: M4_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: 'shinobi-m4@1.0.0',
      targetContentHash: state.content.hash,
      migrationId: 'b'.repeat(64),
    },
  };
}

function upgradeToM4(state: M3WorldState): M4WorldState {
  const markerSequence = state.eventSequence + 1;
  const marker = m4ArchiveEventSchema.parse(markerFor(state, markerSequence));
  const worldId = deriveStableId('world', canonicalJson([
    M4_ENGINE_VERSION, M4_SCHEMA_VERSION, state.content.hash, state.seed, 'new',
  ]));
  const controllerId = deriveStableId('player', `${M4_ENGINE_VERSION}|${worldId}|controller|${state.seed}`);
  return {
    ...state,
    schemaVersion: M4_SCHEMA_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: 'new',
    events: [...state.events, marker],
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    healthByCharacterId: Object.fromEntries(state.characters.map((character) => [character.characterId, {
      characterId: character.characterId,
      vitality: character.status === 'living' ? 1_000 : 0,
      energy: character.status === 'living' ? 1_000 : 0,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    }])),
    currentMonthEventCount: state.currentMonthEventCount + 1,
    currentMonthCombatEncounterCount: 0,
  } as unknown as M4WorldState;
}

function m4World(seed = 'm4-engine'): M4WorldState {
  return upgradeToM4(createM3World({ seed, registry: REGISTRY }));
}

function nextArchive(state: M4WorldState): M4ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])),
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

function emissionOf(event: M4ArchiveEvent, monthlyId: string, groupSource: M4BudgetSource | null): M4BudgetEmission | null {
  if (!('budgetClass' in event)) return null;
  const budgetClass = event.budgetClass as M4BudgetClass;
  const commandExecutionId = event.commandExecutionId ?? null;
  const source: M4BudgetSource = commandExecutionId === null
    ? budgetClass === 'initialization' ? 'initialization' : 'migration'
    : commandExecutionId === monthlyId ? 'advance'
      : groupSource ?? 'ordinary_command';
  const contractId = budgetClass === 'contract_monthly'
    ? (event.participants.find((participant) => participant.kind === 'contract')?.id
      ?? ('contractId' in event.payload ? String(event.payload.contractId) : null))
    : null;
  const settlementId = budgetClass === 'economy_monthly'
    ? (event.type === 'settlement_month_settled' ? event.payload.settlementId : null)
    : null;
  return { budgetClass, source, commandExecutionId, contractId, settlementId };
}

function currentArchive(state: M4WorldState): M4ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m4-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M4ArchiveEvent[]>();
  for (const event of current) {
    if (!('commandExecutionId' in event) || event.commandExecutionId === null) continue;
    const list = groups.get(event.commandExecutionId) ?? [];
    list.push(event);
    groups.set(event.commandExecutionId, list);
  }
  const emissions: M4BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    if (!('budgetClass' in event)) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const groupSource = event.commandExecutionId === null ? null
      : groups.get(event.commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started') ? 'combat_command'
        : event.budgetClass === 'captivity' ? 'captivity_command'
          : event.budgetClass === 'combat' ? 'combat_command'
            : null;
    const emission = emissionOf(event, monthlyId, groupSource);
    if (emission) emissions.push(emission);
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: {},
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

function advanceOne(state: M4WorldState): M4WorldState {
  const outcome = advanceM4Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  expect(outcome.result.status).toBe('applied');
  assertValidM4(outcome.state);
  return outcome.state;
}

function stageCombatants(state: M4WorldState): { ally: string; opponent: string } {
  const ally = state.politics.controlledCharacterId!;
  const opponent = state.characters
    .filter((character) => character.status === 'living' && character.characterId !== ally)
    .map((character) => character.characterId)
    .sort(compareStableIds)[0]!;
  for (const characterId of [ally, opponent]) {
    const character = state.characters.find((candidate) => candidate.characterId === characterId)!;
    character.locationId = ARENA_PROVINCE;
    character.activeActivityId = null;
    state.activities = state.activities.filter((activity) => activity.actorId !== characterId);
    const health = state.healthByCharacterId[characterId]!;
    health.vitality = 1_000;
    health.energy = 1_000;
    health.injuries = [];
    health.captivity = null;
    health.lastEscapeAttemptMonthIndex = null;
    health.lastCaptivityExitMonthIndex = null;
  }
  return { ally, opponent };
}

function combatCommand(
  state: M4WorldState,
  ally: string,
  opponent: string,
  order: 'strike' | 'finish',
  commandId = 'cmd-m4-combat-1',
  interruptionPolicy: 'none' | 'important-events' = 'none',
  extraOpponentIds: readonly string[] = [],
) {
  const rules = order === 'finish'
    ? [
      { condition: { kind: 'always' }, actionId: 'finish', techniqueId: null },
      { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_TECHNIQUE },
      { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
    ]
    : [
      { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_TECHNIQUE },
      { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
    ];
  return {
    commandId,
    actorId: ally,
    expectedRevision: state.revision,
    kind: 'start_combat',
    payload: {
      arenaId: ARENA_ID,
      mode: 'hostile',
      objective: { kind: 'defeat' },
      allyIds: [ally],
      opponentIds: [opponent, ...extraOpponentIds].sort(compareStableIds),
      ordersByCharacterId: { [ally]: rules },
      interruptionPolicy,
    },
  };
}

describe('M4 engine command entry', () => {
  it('strictly rejects malformed commands without touching the state', () => {
    const state = advanceOne(m4World('m4-command-parse'));
    const before = structuredClone(state);
    const outcome = executeM4Command(state, {
      commandId: 'cmd-m4-bad',
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'start_combat',
      payload: { arenaId: ARENA_ID },
    }, currentArchive(state));
    expect(outcome.result.status).toBe('rejected');
    expect(outcome.state).toBe(state);
    expect(state).toEqual(before);
  });

  it('rejects unauthorized actors and stale revisions before staging', () => {
    const state = advanceOne(m4World('m4-command-auth'));
    const { ally, opponent } = stageCombatants(state);
    const command = combatCommand(state, ally, opponent, 'strike');
    const unauthorized = executeM4Command(state, combatCommand(state, opponent, ally, 'strike', 'cmd-m4-unauthorized'), currentArchive(state));
    expect(unauthorized.result).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR' });
    expect(unauthorized.state).toBe(state);
    const stale = executeM4Command(state, { ...command, expectedRevision: state.revision + 1 }, currentArchive(state));
    expect(stale.result).toMatchObject({ status: 'rejected', code: 'STALE_REVISION' });
    expect(stale.state).toBe(state);
  });

  it('returns duplicate for an identical retry and rejects a reused id with a different payload', () => {
    const state = advanceOne(m4World('m4-command-idempotency'));
    const { ally, opponent } = stageCombatants(state);
    const command = {
      commandId: 'cmd-m4-idempotent',
      actorId: ally,
      expectedRevision: state.revision,
      kind: 'release_captive',
      payload: { captiveCharacterId: opponent },
    };
    const captive = state.characters.find((character) => character.characterId === opponent)!;
    const captor = state.characters.find((character) => character.characterId === ally)!;
    captive.locationId = captor.locationId;
    state.healthByCharacterId[opponent]!.captivity = { captorCharacterId: ally, capturedMonthIndex: state.clock.monthIndex } as never;
    state.politics.controlledCharacterId = ally as never;
    const applied = executeM4Command(state, command, currentArchive(state));
    expect(applied.result.status).toBe('applied');
    const retry = executeM4Command(applied.state, command, currentArchive(applied.state));
    expect(retry.result).toEqual({
      status: 'duplicate',
      commandId: command.commandId,
      revision: applied.state.revision,
      duplicate: true,
    });
    const conflict = executeM4Command(applied.state, { ...command, payload: { captiveCharacterId: ally } }, currentArchive(applied.state));
    expect(conflict.result).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED' });
    expect(conflict.state).toBe(applied.state);
  });

  it('commits a combat encounter, health operations, attribution, order and counters atomically', () => {
    const state = advanceOne(m4World('m4-command-combat'));
    const { ally, opponent } = stageCombatants(state);
    state.focusCharacterId = null;
    const outcome = executeM4Command(state, combatCommand(state, ally, opponent, 'strike'), currentArchive(state));
    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') throw new Error('expected applied');
    m4CommandResultSchema.parse(outcome.result);
    assertValidM4(outcome.state);
    const events = outcome.result.events;
    expect(events[0]!.type).toBe('combat_encounter_started');
    expect(events[events.length - 1]!.type).toBe('combat_encounter_resolved');
    expect(events.every((event) => 'commandExecutionId' in event && event.commandExecutionId === 'cmd-m4-combat-1')).toBe(true);
    const startedIndex = events.findIndex((event) => event.type === 'combat_encounter_started');
    const resolvedIndex = events.findIndex((event) => event.type === 'combat_encounter_resolved');
    expect(startedIndex).toBe(0);
    expect(resolvedIndex).toBeGreaterThan(startedIndex);
    for (const event of events.filter((candidate) => candidate.type === 'combat_round_resolved')) {
      expect(event.sequence).toBeGreaterThan(events[startedIndex]!.sequence);
      expect(event.sequence).toBeLessThan(events[resolvedIndex]!.sequence);
    }
    expect(outcome.state.revision).toBe(state.revision + 1);
    expect(outcome.state.currentMonthCombatEncounterCount).toBe(1);
    expect(outcome.state.currentMonthCommandExecutionIds).toContain('cmd-m4-combat-1');
    expect(outcome.state.currentMonthEventCount).toBe(
      outcome.state.events.filter((event) => event.monthIndex === outcome.state.clock.monthIndex).length,
    );
    expect(events.length).toBeLessThanOrEqual(M4_MAX_COMMAND_RESULT_EVENTS);
    const beforeRevision = state.revision;
    expect(outcome.state.revision).toBe(beforeRevision + 1);
  });

  it('carries engine-produced captures into the next month escape producer and budget (property)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 2_147_483_647 }),
      (seedIndex) => {
        const seed = `m4-engine-capture-${seedIndex}`;
        const state = advanceOne(m4World(seed));
        const { ally, opponent } = stageCombatants(state);
        state.characters.find((character) => character.characterId === ally)!.attributes.strength = 10_000;
        state.healthByCharacterId[opponent]!.vitality = 1;
        state.healthByCharacterId[opponent]!.energy = 0;
        const outcome = executeM4Command(state, {
          commandId: 'cmd-m4-engine-capture',
          actorId: ally,
          expectedRevision: state.revision,
          kind: 'start_combat',
          payload: {
            arenaId: ARENA_ID,
            mode: 'hostile',
            objective: { kind: 'capture', characterId: opponent },
            allyIds: [ally],
            opponentIds: [opponent],
            ordersByCharacterId: {
              [ally]: [
                { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_TECHNIQUE },
                { condition: { kind: 'always' }, actionId: 'restrain', techniqueId: null },
                { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
              ],
            },
            interruptionPolicy: 'none',
          },
        }, currentArchive(state));
        if (outcome.result.status !== 'applied') return false;
        assertValidM4(outcome.state);
        const capture = outcome.result.events.find((event) => event.type === 'combat_capture_created');
        const resolved = outcome.result.events.find((event) => event.type === 'combat_encounter_resolved');
        if (!capture || capture.payload.captiveCharacterId !== opponent
          || capture.payload.provinceId !== ARENA_PROVINCE
          || capture.payload.capturedMonthIndex !== state.clock.monthIndex
          || resolved?.payload.outcome !== 'objective_succeeded'
          || !resolved.payload.capturedCharacterIds.includes(opponent)
          || outcome.state.healthByCharacterId[opponent]!.captivity?.captorCharacterId !== ally) return false;
        const monthBudget = currentArchive(outcome.state).budget;
        if (!checkM4EventBudget({
          monthIndex: monthBudget.monthIndex,
          historyComplete: true,
          unclassifiedLegacyEvents: monthBudget.unclassifiedLegacyEvents,
          emissions: monthBudget.emissions,
        }).ok) return false;

        const advanced = advanceM4Month({ state: outcome.state, archive: nextArchive(outcome.state), interruptionPolicy: 'none' });
        if (advanced.result.status !== 'applied') return false;
        const escape = advanced.result.events.find((event) =>
          (event.type === 'captive_escape_succeeded' || event.type === 'captive_escape_failed')
          && event.payload.captiveCharacterId === opponent);
        if (!escape || (escape.type !== 'captive_escape_succeeded' && escape.type !== 'captive_escape_failed')
          || escape.payload.attemptKind !== 'npc'
          || advanced.state.healthByCharacterId[opponent]!.lastEscapeAttemptMonthIndex !== advanced.state.clock.monthIndex
          || advanced.state.currentMonthEventCount !== advanced.result.events.length) return false;
        const nextMonthBudget = currentArchive(advanced.state).budget;
        if (!checkM4EventBudget({
          monthIndex: nextMonthBudget.monthIndex,
          historyComplete: true,
          unclassifiedLegacyEvents: nextMonthBudget.unclassifiedLegacyEvents,
          emissions: nextMonthBudget.emissions,
        }).ok) return false;
        assertValidM4(advanced.state);
        return true;
      },
    ), { seed: 20261207, numRuns: 12 });
  }, 15_000);

  it('leaves the whole input unchanged when the month class budget rejects the command', () => {
    const state = advanceOne(m4World('m4-command-budget-rollback'));
    const { ally, opponent } = stageCombatants(state);
    const archive = currentArchive(state);
    const publicEmissions: M4BudgetEmission[] = [];
    for (let group = 0; group < 63; group += 1) {
      for (let index = 0; index < 5; index += 1) {
        publicEmissions.push({
          budgetClass: 'public_command',
          source: 'ordinary_command',
          commandExecutionId: `cmd-fill-${String(group).padStart(2, '0')}`,
          contractId: null,
          settlementId: null,
        });
      }
    }
    const fullArchive: M4ArchiveBudgetContext = {
      ...archive,
      budget: { ...archive.budget, emissions: [...archive.budget.emissions, ...publicEmissions] },
    };
    const before = structuredClone(state);
    const outcome = executeM4Command(state, combatCommand(state, ally, opponent, 'strike'), fullArchive);
    expect(outcome.result.status).toBe('rejected');
    expect(outcome.state).toBe(state);
    expect(state).toEqual(before);
  });

  it('returns the frozen interrupted result only after the death is committed', () => {
    const state = advanceOne(m4World('m4-command-interrupted'));
    const { ally, opponent } = stageCombatants(state);
    const opponentCharacter = state.characters.find((character) => character.characterId === opponent)!;
    // A second survivor keeps the encounter running long enough for the
    // follow-up finish order to kill the already-incapacitated opponent.
    const survivor = state.characters
      .filter((character) => character.status === 'living'
        && character.characterId !== ally && character.characterId !== opponent)
      .map((character) => character.characterId)
      .sort(compareStableIds)[0]!;
    const survivorCharacter = state.characters.find((character) => character.characterId === survivor)!;
    survivorCharacter.locationId = ARENA_PROVINCE;
    survivorCharacter.activeActivityId = null;
    state.activities = state.activities.filter((activity) => activity.actorId !== survivor);
    Object.assign(state.healthByCharacterId[survivor]!, {
      vitality: 1_000, energy: 1_000, injuries: [], captivity: null,
    });
    state.healthByCharacterId[opponent]!.vitality = 1;
    state.focusCharacterId = opponent as never;
    const outcome = executeM4Command(state, combatCommand(
      state, ally, opponent, 'finish', 'cmd-m4-interrupted', 'important-events', [survivor],
    ), currentArchive(state));
    expect(outcome.result.status).toBe('interrupted');
    const result = outcome.result;
    if (result.status !== 'interrupted') throw new Error('expected interrupted');
    m4CommandResultSchema.parse(result);
    assertValidM4(outcome.state);
    expect(result.pauseReason).toBe('FOCUSED_CHARACTER_DIED');
    const death = result.events.find((event) => event.id === result.eventId);
    expect(death?.type).toBe('character_died');
    expect(outcome.state.characters.find((character) => character.characterId === opponent)?.status).toBe('deceased');
    expect(outcome.state.healthByCharacterId[opponent]!.vitality).toBe(0);
    expect(outcome.state.revision).toBe(state.revision + 1);
    expect(opponentCharacter.status).toBe('living');
  });

  it('resolves zero-guard escape without consuming a roll and records the exit month', () => {
    const state = advanceOne(m4World('m4-command-escape'));
    const captiveId = state.politics.controlledCharacterId!;
    const captorId = state.characters.find((character) => character.status === 'living' && character.characterId !== captiveId)!.characterId;
    const captive = state.characters.find((character) => character.characterId === captiveId)!;
    const captor = state.characters.find((character) => character.characterId === captorId)!;
    captive.locationId = ARENA_PROVINCE;
    captor.locationId = ARENA_PROVINCE;
    state.politics.controlledCharacterId = captiveId;
    state.healthByCharacterId[captiveId]!.captivity = { captorCharacterId: captorId, capturedMonthIndex: state.clock.monthIndex };
    state.healthByCharacterId[captiveId]!.lastEscapeAttemptMonthIndex = null;
    state.healthByCharacterId[captorId]!.vitality = 0;
    const rngBefore = structuredClone(state.rng);
    const outcome = executeM4Command(state, {
      commandId: 'cmd-m4-escape',
      actorId: captiveId,
      expectedRevision: state.revision,
      kind: 'attempt_escape',
      payload: { captiveCharacterId: captiveId },
    }, currentArchive(state));
    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') throw new Error('expected applied');
    const escape = outcome.result.events[0]!;
    expect(escape.type).toBe('captive_escape_succeeded');
    expect(escape.payload).toMatchObject({ chanceBP: 10_000, rollBP: null, attemptKind: 'player' });
    expect(outcome.state.healthByCharacterId[captiveId]!.captivity).toBeNull();
    expect(outcome.state.healthByCharacterId[captiveId]!.lastCaptivityExitMonthIndex).toBe(state.clock.monthIndex);
    expect(outcome.state.healthByCharacterId[captiveId]!.lastEscapeAttemptMonthIndex).toBe(state.clock.monthIndex);
    expect(outcome.state.rng).toEqual(rngBefore);
  });

  it('releases a captive through an authorized command and rejects an unauthorized caller', () => {
    const state = advanceOne(m4World('m4-command-release'));
    const captorId = state.politics.controlledCharacterId!;
    const captiveId = state.characters.find((character) => character.status === 'living' && character.characterId !== captorId)!.characterId;
    const captor = state.characters.find((character) => character.characterId === captorId)!;
    const captive = state.characters.find((character) => character.characterId === captiveId)!;
    captor.locationId = ARENA_PROVINCE;
    captive.locationId = ARENA_PROVINCE;
    state.politics.controlledCharacterId = captorId;
    state.healthByCharacterId[captiveId]!.captivity = { captorCharacterId: captorId, capturedMonthIndex: state.clock.monthIndex };
    const command = {
      commandId: 'cmd-m4-release',
      actorId: captorId,
      expectedRevision: state.revision,
      kind: 'release_captive',
      payload: { captiveCharacterId: captiveId },
    };
    const released = executeM4Command(state, command, currentArchive(state));
    expect(released.result.status).toBe('applied');
    if (released.result.status !== 'applied') throw new Error('expected applied');
    expect(released.result.events[0]!.type).toBe('captive_released');
    expect(released.result.events[0]!.payload).toMatchObject({ reason: 'authorized_command' });
    expect(released.state.healthByCharacterId[captiveId]!.captivity).toBeNull();
    expect(released.state.healthByCharacterId[captiveId]!.lastCaptivityExitMonthIndex).toBe(state.clock.monthIndex);

    const unauthorizedState = advanceOne(m4World('m4-command-release-denied'));
    const uCaptor = unauthorizedState.politics.controlledCharacterId!;
    const uCaptive = unauthorizedState.characters.find((character) => character.status === 'living' && character.characterId !== uCaptor)!.characterId;
    const uThird = unauthorizedState.characters.find((character) => character.status === 'living'
      && character.characterId !== uCaptor && character.characterId !== uCaptive)!.characterId;
    const uCaptiveCharacter = unauthorizedState.characters.find((character) => character.characterId === uCaptive)!;
    uCaptiveCharacter.locationId = ARENA_PROVINCE;
    unauthorizedState.characters.find((character) => character.characterId === uThird)!.locationId = ARENA_PROVINCE;
    unauthorizedState.controllerId = uThird;
    unauthorizedState.politics.controlledCharacterId = uThird;
    unauthorizedState.healthByCharacterId[uCaptive]!.captivity = { captorCharacterId: uCaptor, capturedMonthIndex: unauthorizedState.clock.monthIndex };
    const denied = executeM4Command(unauthorizedState, {
      commandId: 'cmd-m4-release-denied',
      actorId: uThird,
      expectedRevision: unauthorizedState.revision,
      kind: 'release_captive',
      payload: { captiveCharacterId: uCaptive },
    }, currentArchive(unauthorizedState));
    expect(denied.result.status).toBe('rejected');
    expect(denied.state).toBe(unauthorizedState);
    expect(unauthorizedState.healthByCharacterId[uCaptive]!.captivity).not.toBeNull();
  });
});

describe('M4 monthly advance', () => {
  it('preserves the M3 monthly event sequence while adding health recovery', () => {
    const m3 = createM3World({ seed: 'm4-month-parity', registry: REGISTRY });
    const m4 = upgradeToM4(m3);
    const m3Outcome = advanceM3Month({
      state: m3,
      archive: {
        worldId: m3.worldId,
        headRevision: m3.revision,
        contractFactsById: {},
        budget: {
          monthIndex: m3.clock.monthIndex + 1,
          targetMonthStatus: 'next',
          legacyEventCount: 0,
          emissions: [],
          activeContractIdsAtMonthEntry: [],
          ledgerEntryCount: 0,
          retainedLedgerSuffixCount: 0,
        },
      },
      interruptionPolicy: 'none',
    });
    expect(m3Outcome.result.status).toBe('applied');
    const m4Outcome = advanceM4Month({ state: m4, archive: nextArchive(m4), interruptionPolicy: 'none' });
    expect(m4Outcome.result.status).toBe('applied');
    if (m3Outcome.result.status !== 'applied' || m4Outcome.result.status !== 'applied') throw new Error('expected applied');
    const shape = (event: { type: string; payload: unknown; participants?: unknown }) => ({
      type: event.type,
      payload: event.payload,
      participants: event.participants,
    });
    expect(m4Outcome.result.events.map(shape)).toEqual(m3Outcome.result.events.map(shape));
    expect(m4Outcome.result.events.filter((event) => event.type === 'combat_encounter_started')).toHaveLength(0);
    assertValidM4(m4Outcome.state);
  });

  it('recovers health and emits one injury_recovered event per changed character', () => {
    let state = advanceOne(m4World('m4-month-health'));
    const characterId = state.characters.find((character) => character.status === 'living')!.characterId;
    const health = state.healthByCharacterId[characterId]!;
    health.vitality = 900;
    health.energy = 700;
    health.injuries = [{ area: 'torso', level: 1, remainingRecoveryMonths: 2 }];
    state = advanceOne(state);
    const next = state.healthByCharacterId[characterId]!;
    expect(next.vitality).toBe(950);
    expect(next.energy).toBe(800);
    expect(next.injuries).toEqual([{ area: 'torso', level: 1, remainingRecoveryMonths: 1 }]);
    const recovered = state.events.filter((event) => event.monthIndex === state.clock.monthIndex
      && event.type === 'injury_recovered' && event.payload.characterId === characterId);
    expect(recovered).toHaveLength(1);
    expect((recovered[0]!.payload as { changes: unknown }).changes).toEqual([{ area: 'torso', remainingRecoveryMonths: 1 }]);
  });

  it('cleans up a monthly death after recovery and deletes the current injuries', () => {
    const state = m4World('m4-month-death');
    const victimId = state.characters
      .filter((character) => character.characterId !== state.politics.controlledCharacterId)
      .map((character) => character.characterId)
      .sort(compareStableIds)[1]!;
    state.clock.monthIndex = 1_000;
    state.tickCount = 1_000;
    state.economy.ledgerCheckpoint = {
      throughMonthIndex: 998,
      throughSequence: state.economy.ledgerSequence,
      balancesByAccountId: state.economy.ledgerCheckpoint.balancesByAccountId,
    };
    for (const character of state.characters) {
      character.birthMonthIndex = 0;
      character.ageMonths = 1_000;
      character.activeActivityId = null;
    }
    state.healthByCharacterId[victimId]!.injuries = [{ area: 'leg', level: 1, remainingRecoveryMonths: 2 }];
    const streams: Record<string, string> = { ...state.rng.streams };
    const findState = (predicate: (roll: number) => boolean): string => {
      for (let candidate = 1n; candidate < 500_000n; candidate += 1n) {
        const value = splitmix64Next(candidate).value;
        const roll = Number(value >> 11n) % 10_000;
        if (predicate(roll)) return candidate.toString(16).padStart(16, '0');
      }
      throw new Error('no rng state found');
    };
    for (const character of state.characters) {
      streams[`character.life.${character.characterId}`] = findState((roll) =>
        character.characterId === victimId ? roll < 500 : roll >= 500);
    }
    state.rng = rngSnapshotSchema.parse({ ...state.rng, streams });
    state.currentMonthEventCount = 0;
    state.currentMonthBirthCount = 0;
    state.currentMonthCommandExecutionIds = [];
    state.currentMonthCombatEncounterCount = 0;
    const outcome = advanceM4Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expect(outcome.result.status).toBe('applied');
    const result = outcome.result;
    if (result.status !== 'applied') throw new Error('expected applied');
    assertValidM4(outcome.state);
    const victim = outcome.state.characters.find((character) => character.characterId === victimId)!;
    expect(victim.status).toBe('deceased');
    expect(victim.deathCause).toBe('age');
    const health = outcome.state.healthByCharacterId[victimId]!;
    expect(health.vitality).toBe(0);
    expect(health.energy).toBe(0);
    expect(health.injuries).toEqual([]);
    expect(health.captivity).toBeNull();
    expect(result.events.some((event) => event.type === 'injury_recovered'
      && (event.payload as { characterId?: string }).characterId === victimId)).toBe(true);
    expect(result.events.some((event) => event.type === 'character_died'
      && (event.payload as { characterId?: string; cause?: string }).characterId === victimId
      && (event.payload as { cause?: string }).cause === 'age')).toBe(true);
  });

  it('rebuilds command execution IDs and the encounter counter from the retained month', () => {
    const state = advanceOne(m4World('m4-month-counters'));
    const { ally, opponent } = stageCombatants(state);
    const outcome = executeM4Command(state, combatCommand(state, ally, opponent, 'strike'), currentArchive(state));
    expect(outcome.result.status).toBe('applied');
    const current = outcome.state.events.filter((event) => event.monthIndex === outcome.state.clock.monthIndex);
    const expectedIds = [...new Set(current.flatMap((event) =>
      'commandExecutionId' in event && event.commandExecutionId !== null ? [event.commandExecutionId] : []))]
      .sort(compareStableIds);
    expect(outcome.state.currentMonthCommandExecutionIds).toEqual(expectedIds);
    expect(outcome.state.currentMonthCombatEncounterCount).toBe(
      current.filter((event) => event.type === 'combat_encounter_started').length,
    );
    expect(outcome.state.currentMonthEventCount).toBe(current.length);
  });
});

describe('M4 shared budget boundaries', () => {
  const contract = (executionId: string, contractId: string): M4BudgetEmission => ({
    budgetClass: 'contract_monthly', source: 'advance', commandExecutionId: executionId,
    contractId, settlementId: null,
  });
  const plain = (budgetClass: M4BudgetClass, source: M4BudgetSource, executionId: string): M4BudgetEmission => ({
    budgetClass, source, commandExecutionId: executionId, contractId: null, settlementId: null,
  });
  const settlements = (executionId: string): M4BudgetEmission[] => Array.from({ length: 6 }, (_, index) => ({
    budgetClass: 'economy_monthly', source: 'advance', commandExecutionId: executionId,
    contractId: null, settlementId: `settlement-${index}`,
  }));
  const check = (emissions: M4BudgetEmission[], legacy = 0) => checkM4EventBudget({
    monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: legacy, emissions,
  });
  const baseline = 'cmd-advance' as const;

  it('accepts every independent class cap and rejects one over', () => {
    const atCap: M4BudgetEmission[] = [
      ...settlements(baseline),
      ...Array.from({ length: 322 }, () => plain('inherited_pipeline', 'advance', baseline)),
      ...Array.from({ length: 77 }, () => plain('politics_monthly', 'advance', baseline)),
      ...Array.from({ length: 64 }, () => plain('health_monthly', 'advance', baseline)),
      ...Array.from({ length: 128 }, () => plain('captivity', 'advance', baseline)),
      ...Array.from({ length: 48 }, (_, index) => Array.from({ length: 5 }, () => contract(baseline, `contract-${index}`))).flat(),
    ];
    for (let group = 0; group < 62; group += 1) {
      for (let index = 0; index < 5; index += 1) {
        atCap.push(plain('public_command', 'ordinary_command', `cmd-public-${String(group).padStart(2, '0')}`));
      }
    }
    atCap.push(...Array.from({ length: 21 }, () => plain('combat', 'combat_command', 'cmd-combat')));
    atCap.push(plain('combat', 'combat_command', 'cmd-combat'));
    expect(check(atCap)).toEqual({ ok: true });
    const overByClass: Array<[M4BudgetClass, M4BudgetSource, string, number]> = [
      ['inherited_pipeline', 'advance', baseline, 323],
      ['politics_monthly', 'advance', baseline, 78],
      ['health_monthly', 'advance', baseline, 65],
      ['captivity', 'advance', baseline, 129],
      ['combat', 'combat_command', 'cmd-combat', 23],
    ];
    for (const [budgetClass, source, executionId, count] of overByClass) {
      const emissions = [
        ...settlements(baseline),
        ...Array.from({ length: count }, () => plain(budgetClass, source, executionId)),
      ];
      expect(check(emissions)).toEqual({ ok: false, code: budgetClass === 'public_command'
        ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED' });
    }
    const publicOver = [
      ...settlements(baseline),
      ...Array.from({ length: 316 }, (_, index) => plain('public_command', 'ordinary_command', `cmd-${index % 64}`)),
    ];
    expect(check(publicOver)).toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
    const contractOver = [
      ...settlements(baseline),
      ...Array.from({ length: 241 }, (_, index) => contract(baseline, `contract-${index % 48}`)),
    ];
    expect(check(contractOver)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('enforces the total-month guard at 1200 and 1201', () => {
    const base: M4BudgetEmission[] = [...settlements(baseline)];
    const migration: M4BudgetEmission[] = Array.from({ length: 34 }, () => ({
      budgetClass: 'migration', source: 'migration', commandExecutionId: null,
      contractId: null, settlementId: null,
    }));
    const fillers: M4BudgetEmission[] = [];
    const add = (budgetClass: M4BudgetClass, source: M4BudgetSource, executionId: string, count: number) => {
      for (let index = 0; index < count; index += 1) fillers.push(plain(budgetClass, source, executionId));
    };
    for (let group = 0; group < 63; group += 1) {
      const executionId = `cmd-public-${String(group).padStart(2, '0')}`;
      for (let index = 0; index < 5; index += 1) {
        fillers.push(plain('public_command', 'ordinary_command', executionId));
      }
    }
    add('inherited_pipeline', 'advance', baseline, 322 - 66);
    add('politics_monthly', 'advance', baseline, 77);
    add('health_monthly', 'advance', baseline, 64);
    add('captivity', 'advance', baseline, 128);
    // 223 remaining: 44 full contracts plus one partial contract.
    for (let index = 0; index < 44; index += 1) {
      for (let entry = 0; entry < 5; entry += 1) fillers.push(contract(baseline, `contract-${index}`));
    }
    for (let entry = 0; entry < 3; entry += 1) fillers.push(contract(baseline, 'contract-44'));
    const emissions = [...base, ...migration, ...fillers];
    expect(emissions.length).toBe(1_103);
    expect(check(emissions, 97)).toEqual({ ok: true });
    emissions.push(plain('inherited_pipeline', 'advance', baseline));
    expect(emissions.length).toBe(1_104);
    expect(check(emissions, 97)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('rejects an over-cap command group while keeping the state reference identical', () => {
    const state = advanceOne(m4World('m4-budget-command-group'));
    const { ally, opponent } = stageCombatants(state);
    const archive = currentArchive(state);
    const combatFillers: M4BudgetEmission[] = Array.from({ length: 22 }, () => ({
      budgetClass: 'combat', source: 'combat_command', commandExecutionId: 'cmd-existing-combat',
      contractId: null, settlementId: null,
    }));
    const outcome = executeM4Command(state, combatCommand(state, ally, opponent, 'strike'), {
      ...archive,
      budget: { ...archive.budget, emissions: [...archive.budget.emissions, ...combatFillers] },
    });
    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(outcome.state).toBe(state);
  });

  it('never commits a dead office holder or controlled character after a combat death (property)', () => {
    // Observed RED before the death transaction was added: the state emitted
    // "office holder must be a living character" and the command was rejected.
    fc.assert(fc.property(
      fc.constantFrom('m4-death-a', 'm4-death-b', 'm4-death-c', 'm4-death-d'),
      (seed) => {
        const state = advanceOne(m4World(seed));
        const { ally, opponent } = stageCombatants(state);
        const extra = state.characters
          .filter((character) => character.status === 'living'
            && character.characterId !== ally && character.characterId !== opponent)
          .map((character) => character.characterId)
          .sort(compareStableIds)[0]!;
        const extraCharacter = state.characters.find((character) => character.characterId === extra)!;
        extraCharacter.locationId = ARENA_PROVINCE;
        extraCharacter.activeActivityId = null;
        state.activities = state.activities.filter((activity) => activity.actorId !== extra);
        Object.assign(state.healthByCharacterId[extra]!, {
          vitality: 1_000, energy: 1_000, injuries: [], captivity: null,
        });
        state.healthByCharacterId[opponent]!.vitality = 1;
        const outcome = executeM4Command(state, combatCommand(
          state, ally, opponent, 'finish', 'cmd-m4-death-property', 'none', [extra],
        ), currentArchive(state));
        if (outcome.result.status !== 'applied') return false;
        assertValidM4(outcome.state);
        const controlled = outcome.state.politics.controlledCharacterId;
        return outcome.state.politics.offices.every((office) => office.holderId === null
          || outcome.state.characters.find((character) => character.characterId === office.holderId)?.status === 'living')
          && (controlled === null
            || outcome.state.characters.find((character) => character.characterId === controlled)?.status === 'living');
      },
    ), { numRuns: 4 });
  });

  it('keeps combat result arrays within the 266 command cascade cap (property)', () => {
    fc.assert(fc.property(
      fc.constantFrom('m4-property-a', 'm4-property-b', 'm4-property-c'),
      (seed) => {
        const state = advanceOne(m4World(seed));
        const { ally, opponent } = stageCombatants(state);
        const outcome = executeM4Command(state, combatCommand(state, ally, opponent, 'strike'), currentArchive(state));
        if (outcome.result.status !== 'applied') return true;
        return outcome.result.events.length <= M4_MAX_COMMAND_RESULT_EVENTS
          && outcome.state.revision === state.revision + 1;
      },
    ), { numRuns: 3 });
  });

  it('completes assigned M4 contract travel without rejecting the arrival month (property)', () => {
    fc.assert(fc.property(
      fc.constantFrom('m4-npc-travel-a', 'm4-npc-travel-b', 'm4-npc-travel-c'),
      fc.integer({ min: 1, max: 2 }),
      (seed, rewardQuantity) => {
        let state = m4World(seed);
        const actorId = state.politics.controlledCharacterId;
        if (!actorId) return false;
        const office = state.politics.offices.find((candidate) => candidate.holderId === actorId);
        const issuerAccount = state.economy.accounts.find((account) => account.kind === 'settlement'
          && account.settlementId === office?.settlementId && account.resourceId === 'shinobi-m3:resource-currency');
        if (!office || !issuerAccount) return false;
        const created = executeM4Command(state, {
          commandId: 'cmd-m4-npc-travel-create', actorId, expectedRevision: state.revision, kind: 'create_contract',
          payload: {
            actingCharacterId: actorId, issuerAccountId: issuerAccount.accountId,
            objective: { kind: 'reach_province', targetProvinceId: state.characters.find((character) => character.characterId === actorId)!.locationId },
            deadlineMonthIndex: 12, rewardResourceId: 'shinobi-m3:resource-currency', rewardQuantity,
          },
        }, currentArchive(state));
        if (created.result.status !== 'applied') return false;
        state = created.state;
        const travelContractId = state.contracts.find((contract) => contract.issuerCharacterId === actorId
          && contract.objective.kind === 'reach_province')?.contractId;
        if (!travelContractId) return false;
        const destinationProvinceId = state.characters.find((character) => character.characterId === actorId)!.locationId;
        let recipientCharacterId: string | null = null;
        let activityId: string | null = null;
        let arrivalObserved = false;
        let completed = false;
        for (let month = 0; month < 12; month += 1) {
          const advanced = advanceM4Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
          if (advanced.result.status === 'rejected') throw new Error(`NPC travel month ${month + 1} rejected: ${advanced.result.code} · ${advanced.result.message}`);
          for (const event of advanced.result.events) {
            if (event.type === 'contract_accepted' && event.payload.contractId === travelContractId) {
              recipientCharacterId = event.payload.recipientCharacterId;
            } else if (event.type === 'activity_started' && event.payload.characterId === recipientCharacterId
              && event.payload.kind === 'travel' && event.payload.targetId === destinationProvinceId) {
              activityId = event.payload.activityId;
            } else if (event.type === 'activity_completed' && event.payload.activityId === activityId) {
              arrivalObserved = true;
            }
          }
          completed ||= advanced.result.events.some((event) => event.type === 'contract_settled'
            && event.payload.contractId === travelContractId && event.payload.outcome === 'completed');
          state = advanced.state;
          if (completed) break;
        }
        return completed && recipientCharacterId !== null && activityId !== null && arrivalObserved
          && state.characters.find((character) => character.characterId === recipientCharacterId)?.locationId === destinationProvinceId;
      },
    ), { numRuns: 12 });
  }, 15_000);
});
