import { describe, expect, it } from 'vitest';

import {
  M8MonthFailure,
  advanceM8Month,
  executeM8Command,
  type M8ArchiveBudgetContext,
} from '../../src/simulation/core/m8Engine';
import { M7_MONTHLY_STAGE_ORDER } from '../../src/simulation/supernatural/monthly';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { m7Content } from '../../src/simulation/core/m7Content';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM8World, upgradeM7StateToM8 } from '../../src/simulation/core/m8WorldCreation';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { M7_CREATURE_MAUL_BP, M7_REALM_TRAP_BP, m7CreatureId, m7GoalId } from '../../src/simulation/core/m7Types';
import { M7_RNG_STREAMS } from '../../src/simulation/supernatural/streams';
import { M7MonthFailure } from '../../src/simulation/core/monthCore';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
import {
  M8_EVENT_FORMAT_VERSION,
  m8EmittedEventSchema,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';

const REGISTRY = createM8ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM8WorldStateSchema();

function freshWorld(seed: string): M8WorldState {
  const state = createM8World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

function actorOf(state: M8WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M8 test world has no controlled character');
  return actor;
}

function contractFactsFor(state: M8WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function nextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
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

function currentArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function advanceMonth(
  state: M8WorldState,
  options: {
    readonly archive?: M8ArchiveBudgetContext;
    readonly commandPrefix?: 'm8-month' | 'm8-prehistory';
  } = {},
): { state: M8WorldState; events: M8ArchiveEvent[] } {
  const outcome = advanceM8Month({
    state,
    archive: options.archive ?? nextArchive(state),
    interruptionPolicy: 'none',
    ...(options.commandPrefix === undefined ? {} : { commandPrefix: options.commandPrefix }),
  });
  if (outcome.result.status === 'rejected') {
    throw new Error(`advance rejected: ${outcome.result.code} ${outcome.result.message}`);
  }
  expect(outcome.result.status).toBe('applied');
  const parsed = SCHEMA.safeParse(outcome.state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
  return { state: outcome.state, events: outcome.result.events as M8ArchiveEvent[] };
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
  state: M8WorldState,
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

function spenderFor(state: M8WorldState, settlementId: string): string {
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    const permissions = derivePoliticsAuthority({
      politics: state.politics,
      characters: state.characters.map((entry) => ({
        characterId: entry.characterId,
        status: entry.status,
        birthMonthIndex: entry.birthMonthIndex,
      })),
      characterId: character.characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
      monthIndex: state.clock.monthIndex,
    }).permissions;
    if (permissions.includes(`account.spend:${settlementId}`)) return character.characterId;
  }
  throw new Error(`no spender for ${settlementId}`);
}

function openRuinInStage(state: M8WorldState, ruinId: string): void {
  state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === ruinId
    ? { ...ruin, status: 'open' as const, wardBroken: true }
    : ruin);
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.gateRuinId === ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
}

function moveArtifactToCharacter(state: M8WorldState, artifactId: string, characterId: string): void {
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

function stageVisitorInRealm(state: M8WorldState, realmId: string, characterId: string): void {
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.realmId === realmId
    ? {
      ...realm,
      status: 'open' as const,
      visitorCharacterId: characterId,
      enteredMonthIndex: state.clock.monthIndex,
      monthsInside: 0,
      trapMonths: 0,
      trialPasses: 0,
      fails: 0,
    }
    : realm);
  const realm = state.supernatural.realms.find((candidate) => candidate.realmId === realmId)!;
  const gateRuin = state.supernatural.ruins.find((candidate) => candidate.ruinId === realm.gateRuinId)!;
  if (gateRuin.wardBroken !== true) openRuinInStage(state, gateRuin.ruinId);
  state.characters.find((character) => character.characterId === characterId)!.locationId = realm.realmLocationId;
}

function stageValid(state: M8WorldState): M8WorldState {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(`staged state invalid: ${parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return state;
}

interface EventView {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly eventFormatVersion?: number;
  readonly budgetClass?: string;
  readonly commandExecutionId?: string | null;
  readonly payload: unknown;
}

function view(event: M8ArchiveEvent): EventView {
  return event as unknown as EventView;
}

const M7_STAGE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'ruin_collapsed', 'artifact_recorded', 'artifact_moved', 'artifact_destroyed',
  'creature_goal_changed', 'creature_encounter_resolved', 'creature_died',
  'pact_formed', 'pact_tithe_shortfall', 'pact_breached', 'pact_ended',
  'realm_trial_resolved', 'realm_trapped', 'realm_exited',
  'breakthrough_achieved', 'breakthrough_weakened', 'breakthrough_ended',
]);

describe('M8 monthly stages stay identical to M7 (no new M8 stage, design §9.4)', () => {
  it('runs the five M7 stages in order after the frozen stages and emits only M8-formatted events', () => {
    expect(M7_MONTHLY_STAGE_ORDER).toEqual([
      'ruin_erosion', 'creature_monthly', 'pact_monthly', 'realm_monthly', 'breakthrough_monthly',
    ]);
    const base = freshWorld('m8-engine-order');
    const staged = structuredClone(base);
    const controlled = actorOf(base);
    const pack = PACK;

    // M7-1: open, non-explored ruin at 119 erosion months collapses next month.
    const collapseRuin = staged.supernatural.ruins[0]!;
    openRuinInStage(staged, collapseRuin.ruinId);
    staged.supernatural.ruins = staged.supernatural.ruins.map((ruin) => ruin.ruinId === collapseRuin.ruinId
      ? { ...ruin, erosionMonths: 119 }
      : ruin);

    // M7-2: a hunt creature in the controlled character's province mauls this month.
    const huntCreature = staged.supernatural.creatures.find((creature) =>
      (pack.creatureSpeciesRecord(creature.speciesId).habitatProvinceIds as readonly string[]).includes('shinobi-m1:location-hidden-leaf'))!;
    const huntCreatureId = m7CreatureId(huntCreature.speciesId);
    staged.characters.find((character) => character.characterId === controlled)!.locationId = 'shinobi-m1:location-hidden-leaf';
    staged.supernatural.creatures = staged.supernatural.creatures.map((creature) => creature.speciesId === huntCreature.speciesId
      ? {
        ...creature,
        provinceId: 'shinobi-m1:location-hidden-leaf',
        goals: [{
          goalId: m7GoalId(huntCreatureId, 0, 'hunt'),
          kind: 'hunt' as const,
          targetRef: { kind: 'character' as const, id: controlled },
          startedMonthIndex: 0,
          expiresMonthIndex: null,
        }],
        cooldownUntilMonthIndex: null,
      }
      : creature);

    // M7-3: a seek_pact creature at the s2 settlement province lets the NPC spender form a pact.
    const pactCreature = staged.supernatural.creatures.find((creature) =>
      creature.speciesId !== huntCreature.speciesId
      && (pack.creatureSpeciesRecord(creature.speciesId).habitatProvinceIds as readonly string[]).includes('shinobi-m1:location-river-crossing'))!;
    const pactCreatureId = m7CreatureId(pactCreature.speciesId);
    const npcSpender = spenderFor(staged, 'shinobi-m3:settlement-s2');
    staged.characters.find((character) => character.characterId === npcSpender)!.locationId = 'shinobi-m1:location-river-crossing';
    staged.supernatural.creatures = staged.supernatural.creatures.map((creature) => creature.speciesId === pactCreature.speciesId
      ? {
        ...creature,
        provinceId: 'shinobi-m1:location-river-crossing',
        goals: [{
          goalId: m7GoalId(pactCreatureId, 0, 'seek_pact'),
          kind: 'seek_pact' as const,
          targetRef: null,
          startedMonthIndex: 0,
          expiresMonthIndex: null,
        }],
      }
      : creature);

    // M7-4: a realm visitor at home gets trapped this month.
    const openRuinBlueprintProvinces = new Set(staged.supernatural.ruins.map((ruin) => ruin.provinceId));
    const visitorRealm = staged.supernatural.realms.find((realm) => realm.gateRuinId !== collapseRuin.ruinId)!;
    const visitorCandidate = staged.characters.find((character) =>
      character.characterId !== controlled
      && character.characterId !== npcSpender
      && character.status === 'living'
      && character.locationId !== 'shinobi-m1:location-hidden-leaf'
      && character.activeActivityId === null
      && !staged.contracts.some((contract) => contract.status === 'accepted' && contract.recipientCharacterId === character.characterId)
      && !openRuinBlueprintProvinces.has(character.locationId)
      && staged.supernatural.realms.every((realm) => realm.realmLocationId !== character.locationId))!;
    stageVisitorInRealm(staged, visitorRealm.realmId, visitorCandidate.characterId);

    // M7-5: a character holding an insight artifact is eligible for the insight path.
    const insightArtifact = staged.supernatural.artifacts.find((artifact) =>
      pack.artifactBlueprint(artifact.blueprintId).capability === 'insight'
      && artifact.holder.kind === 'ruin'
      && artifact.holder.id !== collapseRuin.ruinId)!;
    const breakthroughCandidate = staged.characters.find((character) =>
      character.characterId !== controlled
      && character.characterId !== npcSpender
      && character.characterId !== visitorCandidate.characterId
      && character.status === 'living'
      && character.activeActivityId === null
      && !staged.contracts.some((contract) => contract.status === 'accepted' && contract.recipientCharacterId === character.characterId)
      && staged.supernatural.realms.every((realm) => realm.realmLocationId !== character.locationId))!;
    moveArtifactToCharacter(staged, insightArtifact.artifactId, breakthroughCandidate.characterId);
    stageValid(staged);

    setStreamRolls(staged, M7_RNG_STREAMS.creature, 10_000, ([roll]) => roll! < M7_CREATURE_MAUL_BP);
    setStreamRolls(staged, M7_RNG_STREAMS.realm, 10_000, ([roll]) => roll! < M7_REALM_TRAP_BP);
    setStreamRolls(staged, M7_RNG_STREAMS.breakthrough, 10_000, ([roll]) => roll! < 800);

    const { events, state: after } = advanceMonth(staged);
    const views = events.map(view);
    const indexOf = (type: string): number => views.findIndex((event) => event.type === type);
    const firstStage = views.findIndex((event) => M7_STAGE_EVENT_TYPES.has(event.type));
    expect(firstStage).toBeGreaterThan(0);
    expect(views.slice(firstStage).every((event) => M7_STAGE_EVENT_TYPES.has(event.type))).toBe(true);
    expect(indexOf('settlement_month_settled')).toBeLessThan(firstStage);

    const collapsedAt = indexOf('ruin_collapsed');
    const destroyedAt = indexOf('artifact_destroyed');
    const huntEncounter = views.find((event) => event.type === 'creature_encounter_resolved'
      && (event.payload as { creatureId: string; characterId: string }).creatureId === huntCreatureId
      && (event.payload as { characterId: string }).characterId === controlled);
    expect(huntEncounter).toBeDefined();
    const creatureAt = views.indexOf(huntEncounter!);
    const pactAt = indexOf('pact_formed');
    const realmAt = indexOf('realm_trapped');
    const breakthroughAt = indexOf('breakthrough_achieved');
    for (const index of [collapsedAt, destroyedAt, creatureAt, pactAt, realmAt, breakthroughAt]) {
      expect(index).toBeGreaterThanOrEqual(firstStage);
    }
    expect(collapsedAt).toBeLessThan(destroyedAt);
    expect(destroyedAt).toBeLessThan(creatureAt);
    expect(creatureAt).toBeLessThan(pactAt);
    expect(pactAt).toBeLessThan(realmAt);
    expect(realmAt).toBeLessThan(breakthroughAt);

    // No new M8 monthly stage: every event is a retagged frozen M7-family event
    // in the v8 envelope, and the only M8-specific event never appears in a month.
    expect(views.every((event) => event.eventFormatVersion === M8_EVENT_FORMAT_VERSION)).toBe(true);
    expect(views.every((event) => m8EmittedEventSchema.safeParse(event).success)).toBe(true);
    expect(views.some((event) => event.type === 'historical_start_selected')).toBe(false);
    const byType = new Map(views.map((event) => [event.type, event] as const));
    expect(byType.get('ruin_collapsed')?.budgetClass).toBe('ruin_monthly');
    expect(byType.get('artifact_destroyed')?.budgetClass).toBe('artifact_monthly');
    expect(byType.get('creature_encounter_resolved')?.budgetClass).toBe('creature_monthly');
    expect(byType.get('pact_formed')?.budgetClass).toBe('pact_monthly');
    expect(byType.get('realm_trapped')?.budgetClass).toBe('realm_monthly');
    expect(byType.get('breakthrough_achieved')?.budgetClass).toBe('breakthrough_monthly');

    expect(after.supernatural.pacts).toHaveLength(1);
    expect(after.supernatural.awakened).toHaveLength(1);
    expect(SCHEMA.safeParse(after).success).toBe(true);
  });

  it('binds advanceM8Month monthly ids to m8-month and lets prehistory pass m8-prehistory', () => {
    const state = freshWorld('m8-engine-prefix');
    const normal = advanceMonth(state);
    const expectedNormal = deriveStableId('cmd', `m8-month|${state.worldId}|1`);
    const normalViews = normal.events.map(view);
    expect(normalViews.length).toBeGreaterThan(0);
    expect(normalViews.every((event) => event.commandExecutionId === expectedNormal)).toBe(true);

    const prehistory = advanceMonth(state, { commandPrefix: 'm8-prehistory' });
    const expectedPrehistory = deriveStableId('cmd', `m8-prehistory|${state.worldId}|1`);
    const prehistoryViews = prehistory.events.map(view);
    expect(prehistoryViews.length).toBeGreaterThan(0);
    expect(prehistoryViews.every((event) => event.commandExecutionId === expectedPrehistory)).toBe(true);
    expect(hashM8WorldState(prehistory.state)).not.toBe(hashM8WorldState(normal.state));
  });
});

describe('M8 month atomicity, budgets and counters', () => {
  it('rejects the whole month atomically through M8MonthFailure (M7MonthFailure-compatible)', () => {
    expect(new M8MonthFailure('MONTH_EVENT_BUDGET_EXCEEDED', 'x')).toBeInstanceOf(M7MonthFailure);
    expect(new M8MonthFailure('MONTH_EVENT_BUDGET_EXCEEDED', 'x')).toBeInstanceOf(M8MonthFailure);

    const state = freshWorld('m8-engine-atomic');
    const archive = nextArchive(state);
    const badArchive: M8ArchiveBudgetContext = {
      ...archive,
      budget: { ...archive.budget, migrationSourceMonthEventCount: 1 },
    };
    const before = hashM8WorldState(state);
    const outcome = advanceM8Month({ state, archive: badArchive, interruptionPolicy: 'none' });
    expect(outcome.result.status).toBe('rejected');
    if (outcome.result.status === 'rejected') {
      expect(outcome.result.code).toBe('MONTH_EVENT_BUDGET_EXCEEDED');
      expect(outcome.result.monthIndex).toBe(1);
    }
    expect(outcome.state).toBe(state);
    expect(hashM8WorldState(outcome.state)).toBe(before);

    const staleArchive = { ...archive, headRevision: archive.headRevision + 1 };
    const stale = advanceM8Month({ state, archive: staleArchive, interruptionPolicy: 'none' });
    expect(stale.result.status).toBe('rejected');
    if (stale.result.status === 'rejected') expect(stale.result.code).toBe('BUDGET_HISTORY_INCOMPLETE');
    expect(stale.state).toBe(state);
  });

  it('keeps per-class budget counts consistent with retained events across consecutive months', () => {
    let state = freshWorld('m8-engine-budget');
    for (let month = 0; month < 3; month += 1) {
      const { state: next, events } = advanceMonth(state);
      expect(events.length).toBeGreaterThan(0);
      expect(next.clock.monthIndex).toBe(state.clock.monthIndex + 1);
      expect(next.revision).toBe(state.revision + 1);
      expect(next.currentMonthEventCount)
        .toBe(next.events.filter((event) => event.monthIndex === next.clock.monthIndex).length);
      expect(SCHEMA.safeParse(next).success).toBe(true);
      state = next;
    }
    expect(state.clock.monthIndex).toBe(3);
  });
});

describe('M8 selection window for migrated and branch-like worlds (M8-T-09)', () => {
  it('never opens a selection window for migrated or post-start branch worlds', () => {
    const migrated = upgradeM7StateToM8(
      createM7World({ seed: 'm8-engine-migrated', registry: REGISTRY }),
      { registry: REGISTRY, origin: 'migrated' },
    );
    expect(SCHEMA.safeParse(migrated).success).toBe(true);
    const migratedTarget = migrated.characters.find((character) =>
      character.characterId !== migrated.politics.controlledCharacterId && character.status === 'living')!;
    const migratedOutcome = executeM8Command(migrated, {
      kind: 'select_start_character',
      commandId: 'm8-engine-select-migrated',
      actorId: 'player',
      characterId: migratedTarget.characterId,
    }, currentArchive(migrated));
    expect(migratedOutcome.result.status).toBe('rejected');
    if (migratedOutcome.result.status === 'rejected') {
      expect(migratedOutcome.result.code).toBe('HISTORICAL_SELECTION_CLOSED');
    }
    expect(migratedOutcome.state).toBe(migrated);

    const base = freshWorld('m8-engine-branch');
    const advanced = advanceMonth(base).state;
    const branchCopy = structuredClone(advanced);
    const target = branchCopy.characters.find((character) =>
      character.characterId !== branchCopy.politics.controlledCharacterId && character.status === 'living')!;
    const branchOutcome = executeM8Command(branchCopy, {
      kind: 'select_start_character',
      commandId: 'm8-engine-select-branch',
      actorId: 'player',
      characterId: target.characterId,
    }, currentArchive(branchCopy));
    expect(branchOutcome.result.status).toBe('rejected');
    if (branchOutcome.result.status === 'rejected') {
      expect(branchOutcome.result.code).toBe('HISTORICAL_SELECTION_CLOSED');
    }
    expect(branchOutcome.state).toBe(branchCopy);
  });
});
