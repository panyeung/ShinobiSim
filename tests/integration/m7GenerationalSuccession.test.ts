import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  advanceM7Month,
  executeM7Command,
  type M7ArchiveBudgetContext,
  type M7CommandOutcome,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import { m5Content } from '../../src/simulation/core/m5Content';
import type { M7ArchiveEvent, M7BudgetClass, M7WorldState } from '../../src/simulation/core/m7Types';
import type { M7BudgetEmission, M7BudgetSource } from '../../src/simulation/core/m7Budget';
import { selectPoliticsSuccessionHeir } from '../../src/simulation/politics/succession';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);
const M1 = REGISTRY.m1Content()!;
const M5 = m5Content(REGISTRY);

interface BirthTemplateOption {
  readonly templateId: string;
  readonly locationIds: readonly string[];
}

/** Mirrors the frozen M6 planBirth template lookup order: M1 templates first, then the M5 pack. */
const BIRTH_TEMPLATES: readonly BirthTemplateOption[] = [
  ...M1.characterTemplates.map((template) => ({
    templateId: template.templateId,
    locationIds: template.initialLocationIds,
  })),
  ...M5.characterTemplates().map((template) => ({
    templateId: template.templateId,
    locationIds: template.initialLocationIds,
  })),
];

function actorOf(state: M7WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M7 test world has no controlled character');
  return actor;
}

function freshWorld(seed: string): M7WorldState {
  const state = createM7World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function currentArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M7ArchiveEvent[]>();
  const fields = (event: M7ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  for (const event of current) {
    const entry = fields(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const entry = fields(event);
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
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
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
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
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

function createBirth(
  state: M7WorldState,
  commandId: string,
  template: BirthTemplateOption,
  locationId: string,
): M7CommandOutcome {
  return executeM7Command(state, {
    commandId,
    actorId: actorOf(state),
    expectedRevision: state.revision,
    kind: 'create_birth',
    payload: {
      templateId: template.templateId,
      locationId,
      biologicalParentIds: [actorOf(state)],
      socialParentIds: [],
    },
  }, currentArchive(state));
}

function appliedBirth(outcome: M7CommandOutcome): { state: M7WorldState; events: M7ArchiveEvent[] } {
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code}: ${outcome.result.message}`
      : outcome.result.status;
    throw new Error(`expected create_birth applied, got ${detail}`);
  }
  return { state: outcome.state, events: outcome.result.events };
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
  state: M7WorldState,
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

/** Stages old age (last mortality band) and a guaranteed sub-50 mortality roll for one character. */
function forceDeath(state: M7WorldState, characterId: string): void {
  const character = state.characters.find((candidate) => candidate.characterId === characterId);
  if (character === undefined) throw new Error(`character ${characterId} not found`);
  character.birthMonthIndex = state.clock.monthIndex - 960;
  character.ageMonths = 960;
  setStreamRolls(state, `character.life.${characterId}`, 10_000, ([roll]) => roll! < 50);
}

/** Stages a child as a legal biological parent (age >= the frozen M1 m2Rules minimum). */
function stageAdulthood(state: M7WorldState, characterId: string): void {
  const character = state.characters.find((candidate) => candidate.characterId === characterId);
  if (character === undefined) throw new Error(`character ${characterId} not found`);
  const age = M1.m2Rules.minBiologicalParentAgeMonths;
  character.birthMonthIndex = state.clock.monthIndex - age;
  character.ageMonths = age;
}

function advanceMonth(state: M7WorldState): { state: M7WorldState; events: M7ArchiveEvent[] } {
  const outcome = advanceM7Month({
    state,
    archive: nextArchive(state),
    interruptionPolicy: 'none',
  });
  if (outcome.result.status === 'rejected') {
    throw new Error(`advance rejected: ${outcome.result.code} ${outcome.result.message}`);
  }
  expect(outcome.result.status).toBe('applied');
  if (outcome.result.status !== 'applied') throw new Error('unreachable');
  expect(SCHEMA.safeParse(outcome.state).success).toBe(true);
  return { state: outcome.state, events: outcome.result.events as M7ArchiveEvent[] };
}

function expectedHeirOf(state: M7WorldState, deceasedId: string): string | null {
  return selectPoliticsSuccessionHeir({
    characters: state.characters.map(({ characterId, status, birthMonthIndex }) => ({
      characterId,
      status,
      birthMonthIndex,
    })),
    parentage: state.parentage,
    completedTeachings: state.completedTeachings,
    relativeToId: deceasedId as Parameters<typeof selectPoliticsSuccessionHeir>[0]['relativeToId'],
    excludedCharacterIds: new Set([deceasedId]) as never,
  });
}

describe('M7 generational succession through the public create_birth surface (D40)', () => {
  it('accepts create_birth on any legal world and transfers control to the living descendant on the controlled death month', () => {
    const templateArb = fc.integer({ min: 0, max: BIRTH_TEMPLATES.length - 1 });
    const locationArb = fc.integer({ min: 0, max: 15 });
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        templateArb,
        locationArb,
        (seedSerial, templateIndex, locationOffset) => {
          const state = freshWorld(`m7-birth-prop-${seedSerial}`);
          const template = BIRTH_TEMPLATES[templateIndex]!;
          const locationId = template.locationIds[locationOffset % template.locationIds.length]!;
          const commandId = `m7-birth-prop-cmd-${seedSerial}`;
          const { state: afterBirth, events } = appliedBirth(createBirth(state, commandId, template, locationId));

          // The frozen create_birth command group: exactly three v7 bridge events, parentage, living child, no awakened.
          expect(events).toHaveLength(3);
          expect(events.map((event) => event.type)).toEqual([
            'character_born', 'parentage_established', 'character_initialized',
          ]);
          for (const event of events) {
            expect((event as { readonly eventFormatVersion?: number }).eventFormatVersion).toBe(7);
            expect((event as { readonly budgetClass?: string }).budgetClass).toBe('public_command');
          }
          const childId = deriveStableId('character', `${state.worldId}|birth|${commandId}`);
          const child = afterBirth.characters.find((candidate) => candidate.characterId === childId);
          expect(child?.status).toBe('living');
          expect(afterBirth.parentage.some((record) =>
            record.childId === childId
            && record.biologicalParentIds.length === 1
            && record.biologicalParentIds[0] === actorOf(state)
            && record.socialParentIds.length === 0)).toBe(true);
          expect(afterBirth.supernatural.awakened.some((record) => record.characterId === childId)).toBe(false);
          expect(SCHEMA.safeParse(afterBirth).success).toBe(true);

          // Controlled death month: the living descendant is the frozen M5-ranked heir and takes control.
          const dying = structuredClone(afterBirth);
          const deceasedId = actorOf(dying);
          forceDeath(dying, deceasedId);
          const expectedHeir = expectedHeirOf(dying, deceasedId);
          expect(expectedHeir).toBe(childId);
          const month = advanceMonth(dying);
          const changed = month.events.find((event) => event.type === 'controlled_character_changed');
          expect(changed).toBeDefined();
          expect(changed!.payload).toMatchObject({
            previousCharacterId: deceasedId,
            nextCharacterId: expectedHeir,
            reason: 'succession',
          });
          expect((changed!.payload as { readonly nextCharacterId: unknown }).nextCharacterId).not.toBeNull();
          expect(month.state.politics.controlledCharacterId).toBe(expectedHeir);
          expect(month.state.politics.controlledCharacterId).not.toBeNull();
          expect(SCHEMA.safeParse(month.state).success).toBe(true);
        },
      ),
      { seed: 20261220, numRuns: 20 },
    );
  }, 120_000);

  it('runs three controlled generations in the same world through create_birth + advance', () => {
    let state = freshWorld('m7-birth-three-generations');
    const template = BIRTH_TEMPLATES[0]!;
    const locationId = template.locationIds[0]!;
    const generationIds: string[] = [actorOf(state)];

    for (let generation = 1; generation <= 2; generation += 1) {
      if (generation > 1) stageAdulthood(state, actorOf(state));
      const commandId = `m7-birth-three-gen-${generation}`;
      const birth = appliedBirth(createBirth(state, commandId, template, locationId));
      state = birth.state;
      const childId = deriveStableId('character', `${state.worldId}|birth|${commandId}`);
      const parentId = actorOf(state);
      forceDeath(state, parentId);
      const expectedHeir = expectedHeirOf(state, parentId);
      expect(expectedHeir).toBe(childId);
      const month = advanceMonth(state);
      const changed = month.events.find((event) => event.type === 'controlled_character_changed');
      expect(changed?.payload).toMatchObject({
        previousCharacterId: parentId,
        nextCharacterId: childId,
        reason: 'succession',
      });
      state = month.state;
      expect(state.politics.controlledCharacterId).toBe(childId);
      generationIds.push(childId);
    }

    expect(new Set(generationIds).size).toBe(3);
    const controlled = state.politics.controlledCharacterId;
    expect(controlled).toBe(generationIds[2]);
    const parentage = state.parentage.filter((record) => generationIds.includes(record.childId));
    expect(parentage.map((record) => record.childId)).toEqual([generationIds[1], generationIds[2]]);
    expect(parentage[0]!.biologicalParentIds).toEqual([generationIds[0]]);
    expect(parentage[1]!.biologicalParentIds).toEqual([generationIds[1]]);
    expect(state.supernatural.awakened.some((record) => generationIds.includes(record.characterId))).toBe(false);
    expect(SCHEMA.safeParse(state).success).toBe(true);
  });

  it('transfers control to null when the controlled character dies with no descendant, and keeps legacy kinds INVALID_COMMAND', () => {
    const state = freshWorld('m7-birth-no-descendant');
    const controlledId = actorOf(state);
    expect(expectedHeirOf(state, controlledId)).toBeNull();

    const dying = structuredClone(state);
    forceDeath(dying, controlledId);
    const month = advanceMonth(dying);
    const changed = month.events.find((event) => event.type === 'controlled_character_changed');
    expect(changed?.payload).toMatchObject({
      previousCharacterId: controlledId,
      nextCharacterId: null,
      reason: 'succession',
    });
    expect(month.state.politics.controlledCharacterId).toBeNull();

    const other = state.characters.find((character) => character.characterId !== controlledId && character.status === 'living')!;
    for (const [kind, payload] of [
      ['set_focus', { characterId: other.characterId }],
      ['start_free_travel', { actingCharacterId: controlledId, destinationProvinceId: M1.locations[0]!.locationId }],
      ['start_combat', { actingCharacterId: controlledId, opponentCharacterId: other.characterId, approach: 'duel' }],
    ] as const) {
      const outcome = executeM7Command(state, {
        commandId: `m7-surface-negative-${kind}`,
        actorId: controlledId,
        expectedRevision: state.revision,
        kind,
        payload,
      }, currentArchive(state));
      expect(outcome.result.status).toBe('rejected');
      if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('INVALID_COMMAND');
      expect(outcome.state).toBe(state);
    }
  });
});
