import { describe, expect, it } from 'vitest';

import {
  advanceM7Month,
  executeM7Command,
  M7_MONTHLY_STAGE_ORDER,
  type M7ArchiveBudgetContext,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema, hashM7WorldState } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import {
  M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
} from '../../src/simulation/core/m5Types';
import {
  M7_CREATURE_MAUL_BP,
  M7_EVENT_BUDGET_CLASSES,
  M7_LEDGER_MONTHLY_CAP,
  M7_MAX_ADVANCE_RESULT_EVENTS,
  M7_MAX_AWAKENED_BEINGS,
  M7_MONTH_EVENT_CAP,
  M7_PACT_GRANT_BP,
  M7_REALM_TRAP_BP,
  M7_TIER_BONUS_BP,
  m7CreatureId,
  m7GoalId,
  type M7ArchiveEvent,
  type M7BudgetClass,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import {
  currentMonthBudgetCounts,
  M7_MONTHLY_CLASS_CAPS,
  type M7BudgetEmission,
  type M7BudgetSource,
} from '../../src/simulation/core/m7Budget';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../../src/simulation/core/m7Queries';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
import { M7_RNG_STREAMS } from '../../src/simulation/supernatural/streams';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);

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

function advanceMonth(state: M7WorldState, archive?: M7ArchiveBudgetContext): { state: M7WorldState; events: M7ArchiveEvent[] } {
  const outcome = advanceM7Month({ state, archive: archive ?? nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status === 'rejected') {
    throw new Error(`advance rejected: ${outcome.result.code} ${outcome.result.message}`);
  }
  expect(outcome.result.status).toBe('applied');
  if (outcome.result.status === 'applied') {
    expect(SCHEMA.safeParse(outcome.state).success).toBe(true);
    return { state: outcome.state, events: outcome.result.events as M7ArchiveEvent[] };
  }
  throw new Error('unreachable');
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

/** Forces a mortality roll under 50 for dying ids and 9000+ for everyone else. */
function forceMortality(state: M7WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setStreamRolls(state, `character.life.${character.characterId}`, 10_000, ([roll]) =>
      dying.has(character.characterId) ? roll! < 50 : roll! >= 9_000);
  }
}

function spenderFor(state: M7WorldState, settlementId: string): string {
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

function openRuinInStage(state: M7WorldState, ruinId: string): void {
  state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === ruinId
    ? { ...ruin, status: 'open' as const, wardBroken: true }
    : ruin);
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.gateRuinId === ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
}

function moveArtifactToCharacter(state: M7WorldState, artifactId: string, characterId: string): void {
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

function stageVisitorInRealm(state: M7WorldState, realmId: string, characterId: string): void {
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

function stageValid(state: M7WorldState): M7WorldState {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(`staged state invalid: ${parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return state;
}

const M7_STAGE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'ruin_collapsed', 'artifact_recorded', 'artifact_moved', 'artifact_destroyed',
  'creature_goal_changed', 'creature_encounter_resolved', 'creature_died',
  'pact_formed', 'pact_tithe_shortfall', 'pact_breached', 'pact_ended',
  'realm_trial_resolved', 'realm_trapped', 'realm_exited',
  'breakthrough_achieved', 'breakthrough_weakened', 'breakthrough_ended',
]);

describe('M7 monthly stages M7-1..M7-5 (order and interactions)', () => {
  it('runs the five M7 stages after the frozen stages in order and emits each stage event in sequence', () => {
    expect(M7_MONTHLY_STAGE_ORDER).toEqual([
      'ruin_erosion', 'creature_monthly', 'pact_monthly', 'realm_monthly', 'breakthrough_monthly',
    ]);
    const base = freshWorld('m7-engine-order');
    const staged = structuredClone(base);
    const controlled = actorOf(base);

    // M7-1: an open, non-explored ruin at 119 erosion months collapses next month.
    const collapseRuin = staged.supernatural.ruins[0]!;
    openRuinInStage(staged, collapseRuin.ruinId);
    staged.supernatural.ruins = staged.supernatural.ruins.map((ruin) => ruin.ruinId === collapseRuin.ruinId
      ? { ...ruin, erosionMonths: 119 }
      : ruin);

    // M7-2: a hunting creature in the controlled character's province mauls this month.
    const huntCreature = staged.supernatural.creatures.find((creature) =>
      (PACK.creatureSpeciesRecord(creature.speciesId).habitatProvinceIds as readonly string[]).includes('shinobi-m1:location-hidden-leaf'))!;
    const huntCreatureId = m7CreatureId(huntCreature.speciesId);
    const controlledRecord = staged.characters.find((character) => character.characterId === controlled)!;
    controlledRecord.locationId = 'shinobi-m1:location-hidden-leaf';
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
      && (PACK.creatureSpeciesRecord(creature.speciesId).habitatProvinceIds as readonly string[]).includes('shinobi-m1:location-river-crossing'))!;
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
      PACK.artifactBlueprint(artifact.blueprintId).capability === 'insight'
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

    // Fixed draws: m7_creature < maulBP (hunt mauls), m7_realm traps, m7_breakthrough < 800.
    setStreamRolls(staged, M7_RNG_STREAMS.creature, 10_000, ([roll]) => roll! < M7_CREATURE_MAUL_BP);
    setStreamRolls(staged, M7_RNG_STREAMS.realm, 10_000, ([roll]) => roll! < M7_REALM_TRAP_BP);
    setStreamRolls(staged, M7_RNG_STREAMS.breakthrough, 10_000, ([roll]) => roll! < 800);

    const { state: after, events } = advanceMonth(staged);
    const indexOf = (type: string): number => events.findIndex((event) => event.type === type);
    const firstM7 = events.findIndex((event) => M7_STAGE_EVENT_TYPES.has(event.type));
    expect(firstM7).toBeGreaterThan(0);
    expect(events.slice(firstM7).every((event) => M7_STAGE_EVENT_TYPES.has(event.type))).toBe(true);
    expect(events.findIndex((event) => event.type === 'settlement_month_settled')).toBeLessThan(firstM7);

    const collapsedAt = indexOf('ruin_collapsed');
    const destroyedAt = indexOf('artifact_destroyed');
    const huntEncounter = events.find((event) => event.type === 'creature_encounter_resolved'
      && (event.payload as { creatureId: string; characterId: string }).creatureId === huntCreatureId
      && (event.payload as { characterId: string }).characterId === controlled);
    expect(huntEncounter).toBeDefined();
    const creatureAt = events.indexOf(huntEncounter!);
    const pactAt = indexOf('pact_formed');
    const realmAt = indexOf('realm_trapped');
    const breakthroughAt = indexOf('breakthrough_achieved');
    for (const index of [collapsedAt, destroyedAt, creatureAt, pactAt, realmAt, breakthroughAt]) {
      expect(index).toBeGreaterThanOrEqual(firstM7);
    }
    expect(collapsedAt).toBeLessThan(destroyedAt);
    expect(destroyedAt).toBeLessThan(creatureAt);
    expect(creatureAt).toBeLessThan(pactAt);
    expect(pactAt).toBeLessThan(realmAt);
    expect(realmAt).toBeLessThan(breakthroughAt);

    const eventsByType = new Map(events.map((event) => [event.type, event] as const));
    expect((eventsByType.get('ruin_collapsed') as { budgetClass?: string }).budgetClass).toBe('ruin_monthly');
    expect((eventsByType.get('artifact_destroyed') as { budgetClass?: string }).budgetClass).toBe('artifact_monthly');
    expect((eventsByType.get('creature_encounter_resolved') as { budgetClass?: string }).budgetClass).toBe('creature_monthly');
    expect(huntEncounter!.payload).toMatchObject({
      source: 'hunt', approach: 'hunt', characterId: controlled,
    });
    expect(['mauled', 'sighted']).toContain((huntEncounter!.payload as { outcome: string }).outcome);
    expect((eventsByType.get('pact_formed') as { budgetClass?: string }).budgetClass).toBe('pact_monthly');
    expect(eventsByType.get('pact_formed')!.payload).toMatchObject({ trigger: 'npc' });
    expect((eventsByType.get('realm_trapped') as { budgetClass?: string }).budgetClass).toBe('realm_monthly');
    expect(eventsByType.get('realm_trapped')!.payload).toMatchObject({ realmId: visitorRealm.realmId, visitorCharacterId: visitorCandidate.characterId });
    expect((eventsByType.get('breakthrough_achieved') as { budgetClass?: string }).budgetClass).toBe('breakthrough_monthly');
    expect(eventsByType.get('breakthrough_achieved')!.payload).toMatchObject({
      characterId: breakthroughCandidate.characterId,
      pathId: PACK.breakthroughPaths[0]!.pathId,
      achievedMonthIndex: 1,
    });

    // Collapse state: ruin collapsed, held artifact destroyed, realm still open.
    const collapsedRuin = after.supernatural.ruins.find((ruin) => ruin.ruinId === collapseRuin.ruinId)!;
    expect(collapsedRuin.status).toBe('collapsed');
    expect(collapsedRuin.heldArtifactId).toBeNull();
    expect(collapsedRuin.remainingRelicBlueprintId).toBeNull();
    expect(collapsedRuin.erosionMonths).toBe(120);
    const destroyedEvent = eventsByType.get('artifact_destroyed')!;
    const destroyedArtifactId = (destroyedEvent.payload as { artifactId: string }).artifactId;
    expect(destroyedArtifactId).toBe(collapseRuin.heldArtifactId);
    const destroyed = after.supernatural.artifacts.find((artifact) => artifact.artifactId === destroyedArtifactId)!;
    expect(destroyed.status).toBe('destroyed');
    expect(destroyed.holder).toEqual({ kind: 'none', id: null });
    expect(destroyed.provenance.at(-1)!.kind).toBe('destroyed');
    expect(destroyed.provenance.at(-1)!.eventId).toBe(destroyedEvent.id);

    // Creature hunted down: old hunt goal gone, wander goal created after the encounter.
    const afterCreature = after.supernatural.creatures.find((creature) => creature.speciesId === huntCreature.speciesId)!;
    expect(afterCreature.goals.every((goal) => goal.kind !== 'hunt')).toBe(true);
    expect(afterCreature.memory.at(-1)).toMatchObject({ characterId: controlled });
    expect(['attacked', 'sighted']).toContain(afterCreature.memory.at(-1)!.kind);

    // Pact formed by the NPC spender, tithed next month; breakthrough recorded and caps respected.
    expect(after.supernatural.pacts).toHaveLength(1);
    expect(after.supernatural.awakened).toHaveLength(1);
  });

  it('keeps a trapped realm visitor from leaving and counts down trapMonths', () => {
    const base = freshWorld('m7-engine-trap');
    const staged = structuredClone(base);
    const realm = staged.supernatural.realms[0]!;
    const visitor = staged.characters.find((character) =>
      character.characterId !== actorOf(base)
      && character.status === 'living'
      && character.activeActivityId === null
      && !staged.contracts.some((contract) => contract.status === 'accepted' && contract.recipientCharacterId === character.characterId)
      && staged.supernatural.realms.every((entry) => entry.realmLocationId !== character.locationId))!;
    stageVisitorInRealm(staged, realm.realmId, visitor.characterId);
    setStreamRolls(staged, M7_RNG_STREAMS.realm, 10_000, ([roll]) => roll! < M7_REALM_TRAP_BP, 2);
    stageValid(staged);
    const first = advanceMonth(staged);
    const trappedRealm = first.state.supernatural.realms.find((entry) => entry.realmId === realm.realmId)!;
    expect(trappedRealm.trapMonths).toBeGreaterThanOrEqual(1);
    expect(trappedRealm.monthsInside).toBe(1);
    expect(first.events.some((event) => event.type === 'realm_trapped')).toBe(true);
    // leave_realm is rejected while trapped.
    const leave = executeM7Command(first.state, {
      commandId: 'm7-realm-trap-leave',
      actorId: actorOf(first.state),
      expectedRevision: first.state.revision,
      kind: 'leave_realm',
      payload: { actingCharacterId: actorOf(first.state), realmId: realm.realmId },
    }, currentArchive(first.state));
    expect(leave.result.status).toBe('rejected');
    // Next month only decrements trapMonths (no new trap event).
    const second = advanceMonth(first.state);
    const decremented = second.state.supernatural.realms.find((entry) => entry.realmId === realm.realmId)!;
    expect(decremented.trapMonths).toBe(trappedRealm.trapMonths - 1);
    expect(second.events.some((event) => event.type === 'realm_trapped')).toBe(false);
  });
});

describe('M7 death-month cleanup (§5.3, I-16)', () => {
  it('cleans artifacts, pacts, awakened records, realm visitors and hunt goals on the death month', () => {
    const base = freshWorld('m7-engine-death');
    const staged = structuredClone(base);
    staged.sandbox = { settingsVersion: 1, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP };

    const victimA = spenderFor(staged, 'shinobi-m3:settlement-s4');
    const victimB = spenderFor(staged, 'shinobi-m3:settlement-s5');
    expect(victimA).not.toBe(victimB);

    // Open a ruin to patron a pact and erode it (not explored) — no collapse (erosionMonths 0).
    const patronRuin = staged.supernatural.ruins[0]!;
    openRuinInStage(staged, patronRuin.ruinId);

    // Victim A: holds an insight artifact, has an active pact and an active awakened record.
    const insightArtifact = staged.supernatural.artifacts.find((artifact) =>
      PACK.artifactBlueprint(artifact.blueprintId).capability === 'insight'
      && artifact.holder.kind === 'ruin'
      && artifact.holder.id !== patronRuin.ruinId)!;
    moveArtifactToCharacter(staged, insightArtifact.artifactId, victimA);
    const pactId = formatSequenceId('pact', staged.supernatural.nextPactSerial);
    const stagedPact: M7WorldState['supernatural']['pacts'][number] = {
      pactId,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: patronRuin.ruinId },
      partnerCharacterId: victimA,
      settlementId: 'shinobi-m3:settlement-s4',
      titheResourceId: 'materials',
      titheAmount: 2,
      startedMonthIndex: 0,
      termMonths: 12,
      breachCount: 0,
      trigger: 'player',
    };
    staged.supernatural.pacts = [...staged.supernatural.pacts, stagedPact]
      .sort((left, right) => compareStableIds(left.pactId, right.pactId));
    staged.supernatural.nextPactSerial += 1;
    const breakthroughId = formatSequenceId('breakthrough', staged.supernatural.nextBreakthroughSerial);
    const stagedAwakened: M7WorldState['supernatural']['awakened'][number] = {
      breakthroughId,
      characterId: victimA,
      pathId: PACK.breakthroughPaths[0]!.pathId,
      tier: 1,
      achievedMonthIndex: 0,
      wearMonths: 0,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
    };
    staged.supernatural.awakened = [...staged.supernatural.awakened, stagedAwakened];
    staged.supernatural.nextBreakthroughSerial += 1;

    // Victim B: visiting a realm.
    const visitorRealm = staged.supernatural.realms.find((realm) => realm.gateRuinId !== patronRuin.ruinId)!;
    stageVisitorInRealm(staged, visitorRealm.realmId, victimB);

    // A hunt creature targeting victim A (moved to the creature's habitat province).
    const huntSpecies = staged.supernatural.creatures[0]!;
    const huntProvince = PACK.creatureSpeciesRecord(huntSpecies.speciesId).habitatProvinceIds[0];
    staged.characters.find((character) => character.characterId === victimA)!.locationId = huntProvince;
    const creatureId = m7CreatureId(huntSpecies.speciesId);
    staged.supernatural.creatures = staged.supernatural.creatures.map((creature) => creature.creatureId === huntSpecies.creatureId
      ? {
        ...creature,
        provinceId: huntProvince,
        goals: [{
          goalId: m7GoalId(creatureId, 0, 'hunt'),
          kind: 'hunt' as const,
          targetRef: { kind: 'character' as const, id: victimA },
          startedMonthIndex: 0,
          expiresMonthIndex: null,
        }],
        cooldownUntilMonthIndex: null,
      }
      : creature);
    stageValid(staged);

    forceMortality(staged, [victimA, victimB]);
    const { state: after, events } = advanceMonth(staged);
    const deadA = events.findIndex((event) => event.type === 'character_died' && (event.payload as { characterId: string }).characterId === victimA);
    const deadB = events.findIndex((event) => event.type === 'character_died' && (event.payload as { characterId: string }).characterId === victimB);
    expect(deadA).toBeGreaterThanOrEqual(0);
    expect(deadB).toBeGreaterThanOrEqual(0);

    // M7-2 artifact death cleanup: moved to heir or lost, provenance chained to the event.
    const movedAt = events.findIndex((event) => event.type === 'artifact_moved'
      && (event.payload as { artifactId: string }).artifactId === insightArtifact.artifactId);
    expect(movedAt).toBeGreaterThan(deadA);
    const movedEvent = events[movedAt]!;
    expect((movedEvent as { budgetClass?: string }).budgetClass).toBe('artifact_monthly');
    const movedPayload = movedEvent.payload as { reason: string; fromRef: unknown; toRef: { kind: string; id: string | null } };
    expect(['inherited', 'lost']).toContain(movedPayload.reason);
    expect(movedPayload.fromRef).toEqual({ kind: 'character', id: victimA });
    const artifact = after.supernatural.artifacts.find((entry) => entry.artifactId === insightArtifact.artifactId)!;
    expect(artifact.holder).toEqual(movedPayload.toRef);
    expect(artifact.provenance.at(-1)).toMatchObject({
      eventId: movedEvent.id,
      kind: movedPayload.reason,
      fromRef: { kind: 'character', id: victimA },
    });
    if (movedPayload.reason === 'inherited') {
      expect(after.characters.find((character) => character.characterId === movedPayload.toRef.id)!.status).toBe('living');
    } else {
      expect(artifact.holder).toEqual({ kind: 'none', id: null });
    }

    // M7-2 creature cleanup: the dead hunt target is no longer hunted.
    const afterCreature = after.supernatural.creatures.find((creature) => creature.creatureId === huntSpecies.creatureId)!;
    expect(afterCreature.goals.some((goal) => goal.targetRef?.kind === 'character' && goal.targetRef.id === victimA)).toBe(false);

    // M7-3 pact cleanup: partner_died ends the pact.
    expect(after.supernatural.pacts.some((pact) => pact.pactId === pactId)).toBe(false);
    const pactEndedAt = events.findIndex((event) => event.type === 'pact_ended'
      && (event.payload as { pactId: string }).pactId === pactId);
    expect(pactEndedAt).toBeGreaterThan(movedAt);
    expect(pactEndedAt).toBeGreaterThan(deadA);
    expect(events[pactEndedAt]!.payload).toMatchObject({ pactId, reason: 'partner_died' });
    expect((events[pactEndedAt]! as { budgetClass?: string }).budgetClass).toBe('pact_monthly');

    // M7-4 realm cleanup: visitor_died exits the realm and restores the gate province.
    const exitedAt = events.findIndex((event) => event.type === 'realm_exited'
      && (event.payload as { visitorCharacterId: string }).visitorCharacterId === victimB);
    expect(exitedAt).toBeGreaterThan(pactEndedAt);
    expect(events[exitedAt]!.payload).toMatchObject({ realmId: visitorRealm.realmId, reason: 'visitor_died' });
    expect((events[exitedAt]! as { budgetClass?: string }).budgetClass).toBe('realm_monthly');
    const clearedRealm = after.supernatural.realms.find((realm) => realm.realmId === visitorRealm.realmId)!;
    expect(clearedRealm.visitorCharacterId).toBeNull();
    expect(clearedRealm.enteredMonthIndex).toBeNull();
    expect(clearedRealm.monthsInside).toBe(0);
    const gateProvince = after.supernatural.ruins.find((ruin) => ruin.ruinId === visitorRealm.gateRuinId)!.provinceId;
    expect(after.characters.find((character) => character.characterId === victimB)!.locationId).toBe(gateProvince);

    // M7-5 breakthrough cleanup: deceased record ends.
    const endedAt = events.findIndex((event) => event.type === 'breakthrough_ended'
      && (event.payload as { breakthroughId: string }).breakthroughId === breakthroughId);
    expect(endedAt).toBeGreaterThan(exitedAt);
    expect(events[endedAt]!.payload).toMatchObject({ breakthroughId, characterId: victimA, reason: 'deceased' });
    expect((events[endedAt]! as { budgetClass?: string }).budgetClass).toBe('breakthrough_monthly');
    const endedRecord = after.supernatural.awakened.find((record) => record.breakthroughId === breakthroughId)!;
    expect(endedRecord).toMatchObject({ status: 'ended', endReason: 'deceased', endedMonthIndex: 1 });

    // Month-end state satisfies every M7 invariant (including I-16 no dangling references).
    expect(SCHEMA.safeParse(after).success).toBe(true);
  });
});

describe('M7 month atomicity, budgets and counters', () => {
  it('rejects the whole month atomically on a finalize budget failure (M7MonthFailure)', () => {
    const state = freshWorld('m7-engine-atomic');
    const archive = nextArchive(state);
    const badArchive: M7ArchiveBudgetContext = {
      ...archive,
      budget: { ...archive.budget, migrationSourceMonthEventCount: 1 },
    };
    const before = hashM7WorldState(state);
    const outcome = advanceM7Month({ state, archive: badArchive, interruptionPolicy: 'none' });
    expect(outcome.result.status).toBe('rejected');
    if (outcome.result.status === 'rejected') {
      expect(outcome.result.code).toBe('MONTH_EVENT_BUDGET_EXCEEDED');
      expect(outcome.result.monthIndex).toBe(1);
    }
    expect(outcome.state).toBe(state);
    expect(hashM7WorldState(outcome.state)).toBe(before);
  });

  it('keeps per-class budget counts consistent with retained events and within every cap across months', () => {
    let state = freshWorld('m7-engine-budget');
    const actor = actorOf(state);
    const homeRuin = state.supernatural.ruins.find((ruin) =>
      ruin.provinceId === state.characters.find((character) => character.characterId === actor)!.locationId)!;
    const seenClasses = new Set<M7BudgetClass>();
    for (let month = 0; month < 4; month += 1) {
      // One explore_ruin command in the first month at home, then advance one month.
      if (month === 0) {
        const command = executeM7Command(state, {
          commandId: 'm7-budget-explore',
          actorId: actor,
          expectedRevision: state.revision,
          kind: 'explore_ruin',
          payload: { actingCharacterId: actor, ruinId: homeRuin.ruinId, approach: 'cautious' },
        }, currentArchive(state));
        expect(command.result.status).toBe('applied');
        state = command.state;
      }
      const { state: next, events } = advanceMonth(state);
      expect(events.length).toBeLessThanOrEqual(M7_MAX_ADVANCE_RESULT_EVENTS);
      expect(next.currentMonthEventCount).toBeLessThanOrEqual(M7_MONTH_EVENT_CAP);
      expect(next.economy.ledger.filter((entry) => entry.monthIndex === next.clock.monthIndex).length)
        .toBeLessThanOrEqual(M7_LEDGER_MONTHLY_CAP);

      const expectedCounts = currentMonthBudgetCounts(
        next.events as unknown as readonly { readonly monthIndex: number; readonly budgetClass: M7BudgetClass }[],
        next.clock.monthIndex,
      );
      for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
        const count = expectedCounts[budgetClass];
        if (count > 0) seenClasses.add(budgetClass);
        const cap = budgetClass === 'public_command' && next.clock.monthIndex === 0
          ? 320
          : M7_MONTHLY_CLASS_CAPS[budgetClass];
        expect(count).toBeLessThanOrEqual(cap);
      }
      // The schema's I-13/I-14 rebuild enforces the counters; also cross-check via a fresh parse.
      expect(SCHEMA.safeParse(next).success).toBe(true);
      state = next;
    }
    // Non-vacuity: several classes (including monthly advance classes) were actually observed.
    expect(seenClasses.size).toBeGreaterThanOrEqual(3);
    expect([...seenClasses].some((budgetClass) =>
      ['ruin_monthly', 'creature_monthly', 'pact_monthly', 'realm_monthly', 'breakthrough_monthly', 'inherited_pipeline',
        'economy_monthly', 'contract_monthly', 'institution_monthly', 'politics_monthly', 'health_monthly']
        .includes(budgetClass))).toBe(true);
  });

  it('bounds awakened records and escalation across staged worlds (I-11 query flags)', () => {
    expect(M7_MAX_AWAKENED_BEINGS).toBe(6);
    expect(M7_TIER_BONUS_BP).toBe(600);
    expect(M7_PACT_GRANT_BP).toBe(400);
    const state = freshWorld('m7-engine-query');
    expect(listBreakthroughs(state).escalations.every((row) => row.withinBounds)).toBe(true);
  });
});

describe('M7 queries (§5.4)', () => {
  it('returns sorted read-only rows with provenance, escalation composition and limits', () => {
    const base = freshWorld('m7-engine-queries');
    const staged = structuredClone(base);
    const holder = spenderFor(staged, 'shinobi-m3:settlement-s4');
    const patronRuin = staged.supernatural.ruins[0]!;
    openRuinInStage(staged, patronRuin.ruinId);
    const insightArtifact = staged.supernatural.artifacts.find((artifact) =>
      PACK.artifactBlueprint(artifact.blueprintId).capability === 'insight'
      && artifact.holder.kind === 'ruin'
      && artifact.holder.id !== patronRuin.ruinId)!;
    moveArtifactToCharacter(staged, insightArtifact.artifactId, holder);
    const pactId = formatSequenceId('pact', staged.supernatural.nextPactSerial);
    staged.supernatural.pacts = [...staged.supernatural.pacts, {
      pactId,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: patronRuin.ruinId },
      partnerCharacterId: holder,
      settlementId: 'shinobi-m3:settlement-s4',
      titheResourceId: 'materials',
      titheAmount: 2,
      startedMonthIndex: 0,
      termMonths: 12,
      breachCount: 0,
      trigger: 'player',
    }];
    staged.supernatural.nextPactSerial += 1;
    const breakthroughId = formatSequenceId('breakthrough', staged.supernatural.nextBreakthroughSerial);
    staged.supernatural.awakened = [...staged.supernatural.awakened, {
      breakthroughId,
      characterId: holder,
      pathId: PACK.breakthroughPaths[0]!.pathId,
      tier: 1,
      achievedMonthIndex: 0,
      wearMonths: 0,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
    }];
    staged.supernatural.nextBreakthroughSerial += 1;
    stageValid(staged);

    const before = hashM7WorldState(staged);
    const ruins = listRuins(staged);
    expect(ruins).toHaveLength(4);
    expect(ruins.map((row) => row.ruinId)).toEqual([...ruins.map((row) => row.ruinId)].sort(compareStableIds));
    const ruinedRow = ruins.find((row) => row.ruinId === patronRuin.ruinId)!;
    expect(ruinedRow).toMatchObject({ status: 'open', wardBroken: true, maxExplorations: 6, erosionCollapseMonths: 120 });
    expect(ruinedRow.boundRealmStatus).toBe('open');

    const artifacts = listArtifacts(staged);
    expect(artifacts.map((row) => row.artifactId)).toEqual([...artifacts.map((row) => row.artifactId)].sort(compareStableIds));
    const heldRow = artifacts.find((row) => row.artifactId === insightArtifact.artifactId)!;
    expect(heldRow.holder).toEqual({ kind: 'character', id: holder });
    expect(heldRow.capability).toBe('insight');
    expect(heldRow.bandBP).toBe(PACK.artifactBlueprint(heldRow.blueprintId).bandBP);
    expect(heldRow.provenance.at(-1)!.toRef).toEqual({ kind: 'character', id: holder });
    expect(heldRow.provenance[0]!.kind).toBe('recorded');

    const creatures = listCreatures(staged);
    expect(creatures).toHaveLength(4);
    expect(creatures.map((row) => row.creatureId)).toEqual([...creatures.map((row) => row.creatureId)].sort(compareStableIds));
    for (const row of creatures) {
      expect(row.mightBP).toBe(PACK.creatureSpeciesRecord(row.speciesId).mightBP);
      expect(row.obligations.every((obligation) => typeof obligation.pactId === 'string')).toBe(true);
    }

    const pacts = listPacts(staged);
    expect(pacts).toHaveLength(1);
    expect(pacts[0]).toMatchObject({
      pactId,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: patronRuin.ruinId },
      partnerCharacterId: holder,
      settlementId: 'shinobi-m3:settlement-s4',
      titheResourceId: 'materials',
      titheAmount: 2,
      startedMonthIndex: 0,
      termMonths: 12,
      expiresMonthIndex: 12,
      maxTermMonths: 24,
      breachCount: 0,
      trigger: 'player',
      operativeGrantBP: M7_PACT_GRANT_BP,
    });

    const realms = listRealms(staged);
    expect(realms).toHaveLength(4);
    expect(realms.map((row) => row.realmId)).toEqual([...realms.map((row) => row.realmId)].sort(compareStableIds));
    const openRealmRow = realms.find((row) => row.gateRuinId === patronRuin.ruinId)!;
    expect(openRealmRow).toMatchObject({
      status: 'open',
      gateWardBroken: true,
      visitorCharacterId: null,
      maxStayMonths: 12,
      maxTrapMonths: 2,
      trialsToBlessing: 3,
      maxFails: 3,
    });
    expect(openRealmRow.hiddenRelicAvailable).toBe(openRealmRow.hiddenRelicBlueprintId !== null);

    const breakthroughs = listBreakthroughs(staged);
    expect(breakthroughs.maxAwakenedBeings).toBe(6);
    expect(breakthroughs.maxAwakenedPerCharacter).toBe(1);
    expect(breakthroughs.records).toHaveLength(1);
    expect(breakthroughs.records[0]).toMatchObject({
      breakthroughId,
      characterId: holder,
      pathId: PACK.breakthroughPaths[0]!.pathId,
      tier: 1,
      achievedMonthIndex: 0,
      wearMonths: 0,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
      effectiveTierBonusBP: M7_TIER_BONUS_BP,
      decayStartMonths: 60,
      endMonths: 120,
    });
    const escalation = breakthroughs.escalations.find((row) => row.characterId === holder)!;
    const artifactBand = PACK.artifactBlueprint(insightArtifact.blueprintId).bandBP;
    expect(escalation).toMatchObject({
      characterId: holder,
      awakenedBonusBP: M7_TIER_BONUS_BP,
      effectiveBreakthroughId: breakthroughId,
      pactGrantBP: M7_PACT_GRANT_BP,
      pactCount: 1,
      pactGrantIds: [pactId],
      artifactCount: 1,
      totalBP: M7_TIER_BONUS_BP + artifactBand + M7_PACT_GRANT_BP,
      capBP: 2_800,
      withinEscalationCap: true,
      withinArtifactLimit: true,
      withinPactLimit: true,
      withinBounds: true,
    });
    expect(escalation.artifactContributions).toEqual([{
      artifactId: insightArtifact.artifactId,
      blueprintId: insightArtifact.blueprintId,
      bandBP: artifactBand,
    }]);
    expect(escalation.artifactBP).toBe(artifactBand);
    // Queries are read-only.
    expect(hashM7WorldState(staged)).toBe(before);
  });
});
