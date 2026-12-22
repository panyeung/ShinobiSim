import { describe, expect, it } from 'vitest';

import {
  executeM7Command,
  type M7ArchiveBudgetContext,
  type M7CommandOutcome,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import {
  M7_CONFRONT_MAX_BP,
  M7_CONFRONT_MIN_BP,
  M7_CREATURE_GUARD_BP,
  M7_CREATURE_MAUL_VITALITY,
  M7_CREATURE_GOAL_MONTHS,
  M7_RUIN_WOUND_VITALITY,
} from '../../src/simulation/core/m7Types';
import { M7_RUIN_FORMULA_BP } from '../../src/simulation/supernatural/ruins';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../../src/simulation/core/m7Budget';
import type { M7ArchiveEvent, M7WorldState } from '../../src/simulation/core/m7Types';
import type { M7SupernaturalRuinView } from '../../src/simulation/supernatural/types';
import { M7_RNG_STREAMS } from '../../src/simulation/supernatural/streams';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);

function actorOf(state: M7WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M7 test world has no controlled character');
  return actor;
}

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function contractIdOf(event: M7ArchiveEvent): string | null {
  const participants = (event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [];
  const participant = participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string');
  if (participant?.id) return participant.id;
  const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
  return typeof payload?.contractId === 'string' ? payload.contractId : null;
}

function settlementIdOf(event: M7ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
  return typeof payload?.settlementId === 'string' ? payload.settlementId : null;
}

function currentArchive(state: M7WorldState): M7ArchiveBudgetContext {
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
    const fields = fieldsOf(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(fields.budgetClass)) continue;
    const { budgetClass, commandExecutionId } = fields;
    let source: M7BudgetSource;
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
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    emissions.push({
      budgetClass: budgetClass as M7BudgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' ? settlementIdOf(event) : null,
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

let commandCounter = 0;
function send(
  state: M7WorldState,
  kind: string,
  payload: Record<string, unknown>,
  options: {
    readonly commandId?: string;
    readonly actorId?: string;
    readonly expectedRevision?: number;
    readonly archive?: M7ArchiveBudgetContext;
  } = {},
): M7CommandOutcome {
  const commandId = options.commandId ?? `m7-cmd-test-${(commandCounter += 1)}`;
  const outcome = executeM7Command(state, {
    commandId,
    actorId: options.actorId ?? actorOf(state),
    expectedRevision: options.expectedRevision ?? state.revision,
    kind,
    payload,
  }, options.archive ?? currentArchive(state));
  expect(SCHEMA.safeParse(outcome.state).success).toBe(true);
  if (outcome.result.status === 'rejected') {
    expect(outcome.state).toBe(state);
  }
  return outcome;
}

function applied(outcome: M7CommandOutcome): { state: M7WorldState; events: M7ArchiveEvent[] } {
  if (outcome.result.status !== 'applied') {
    throw new Error(`expected applied, got ${outcome.result.status}: ${JSON.stringify(outcome.result)}`);
  }
  return { state: outcome.state, events: outcome.result.events };
}

function rejectedCode(outcome: M7CommandOutcome): string {
  if (outcome.result.status !== 'rejected') throw new Error(`expected rejected, got ${outcome.result.status}`);
  return outcome.result.code;
}

function setStreamRoll(
  state: M7WorldState,
  streamName: string,
  bound: number,
  predicate: (roll: number) => boolean,
): void {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % bound);
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    if (predicate(value % bound)) {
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

function freshWorld(seed: string): M7WorldState {
  const state = createM7World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

/** Replicates the cautious exploration thresholds from the frozen rule constants. */
function ruinThresholds(state: M7WorldState, ruin: M7SupernaturalRuinView): { loot: number; open: number } {
  const blueprint = PACK.ruinBlueprint(ruin.blueprintId);
  const guarded = state.supernatural.creatures.some((creature) =>
    creature.status === 'active'
    && creature.provinceId === ruin.provinceId
    && creature.goals.some((goal) =>
      (goal.kind === 'guard' || goal.kind === 'hoard')
      && goal.targetRef !== null
      && goal.targetRef.kind === 'ruin'
      && goal.targetRef.id === ruin.ruinId));
  const effectiveWard = Math.min(M7_RUIN_FORMULA_BP.wardCapBP, blueprint.wardBP + (guarded ? M7_CREATURE_GUARD_BP : 0));
  const loot = M7_RUIN_FORMULA_BP.rollScaleBP - effectiveWard;
  return { loot, open: loot + M7_RUIN_FORMULA_BP.openBandBP };
}

/** Characters holding `account.spend:<settlementId>` from the frozen politics authority. */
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

function stageControlled(state: M7WorldState, characterId: string): M7WorldState {
  const next = structuredClone(state);
  next.politics.controlledCharacterId = characterId as M7WorldState['politics']['controlledCharacterId'];
  expect(SCHEMA.safeParse(next).success).toBe(true);
  return next;
}

/** Finds a fresh world whose controlled character stands in a ruin province. */
function worldWithHomeRuin(prefix: string): { state: M7WorldState; ruin: M7SupernaturalRuinView } {
  for (let index = 0; index < 40; index += 1) {
    const state = freshWorld(`${prefix}-${index}`);
    const controlled = state.characters.find((character) => character.characterId === actorOf(state));
    if (!controlled) continue;
    const ruin = state.supernatural.ruins.find((candidate) => candidate.provinceId === controlled.locationId);
    if (ruin) return { state, ruin };
  }
  throw new Error(`no seed with a home ruin for ${prefix}`);
}

function stageOpenRuin(state: M7WorldState, ruin: M7SupernaturalRuinView): M7WorldState {
  const next = structuredClone(state);
  next.supernatural.ruins = next.supernatural.ruins.map((candidate) => candidate.ruinId === ruin.ruinId
    ? { ...candidate, status: 'open' as const, wardBroken: true }
    : candidate);
  next.supernatural.realms = next.supernatural.realms.map((realm) => realm.gateRuinId === ruin.ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
  expect(SCHEMA.safeParse(next).success).toBe(true);
  return next;
}

/** Stages a valid collapsed ruin: destroys its held artifact, opens its bound realm. */
function stageCollapsedRuin(state: M7WorldState, ruin: M7SupernaturalRuinView): M7WorldState {
  const next = structuredClone(state);
  const held = next.supernatural.artifacts.find((artifact) => artifact.artifactId === ruin.heldArtifactId);
  if (!held) throw new Error('ruin holds no artifact to destroy');
  const monthIndex = next.clock.monthIndex;
  const destroyedEventId = formatSequenceId('evt', next.eventSequence + 1);
  held.status = 'destroyed';
  held.holder = { kind: 'none', id: null };
  held.provenance = [...held.provenance, {
    monthIndex,
    eventId: destroyedEventId as never,
    kind: 'destroyed',
    fromRef: { ...ruin.heldArtifactId === null ? { kind: 'none' as const, id: null } : { kind: 'ruin' as const, id: ruin.ruinId } },
    toRef: { kind: 'none', id: null },
  }];
  next.supernatural.ruins = next.supernatural.ruins.map((candidate) => candidate.ruinId === ruin.ruinId
    ? {
      ...candidate,
      status: 'collapsed' as const,
      wardBroken: true,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
    }
    : candidate);
  next.supernatural.realms = next.supernatural.realms.map((realm) => realm.gateRuinId === ruin.ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
  expect(SCHEMA.safeParse(next).success).toBe(true);
  return next;
}

/** Stages the controlled character holding three intact artifacts (below the I-05 cap). */
function stageActorHoldingThree(state: M7WorldState, actorId: string): M7WorldState {
  const next = structuredClone(state);
  const donorRuins = next.supernatural.ruins.filter((ruin) => ruin.heldArtifactId !== null).slice(0, 3);
  expect(donorRuins).toHaveLength(3);
  let sequence = next.eventSequence;
  for (const donor of donorRuins) {
    const artifact = next.supernatural.artifacts.find((candidate) => candidate.artifactId === donor.heldArtifactId)!;
    artifact.holder = { kind: 'character', id: actorId };
    artifact.provenance = [...artifact.provenance, {
      monthIndex: next.clock.monthIndex,
      eventId: formatSequenceId('evt', (sequence += 1)) as never,
      kind: 'gifted',
      fromRef: { kind: 'ruin', id: donor.ruinId },
      toRef: { kind: 'character', id: actorId },
    }];
    next.supernatural.ruins = next.supernatural.ruins.map((ruin) => ruin.ruinId === donor.ruinId
      ? { ...ruin, heldArtifactId: null }
      : ruin);
  }
  expect(SCHEMA.safeParse(next).success).toBe(true);
  return next;
}

/** Stages a valid captive controlled character (captive of the first other living character). */
function stageCaptiveActor(state: M7WorldState, actorId: string): M7WorldState {
  const next = structuredClone(state);
  const captor = next.characters.find((character) =>
    character.characterId !== actorId && character.status === 'living' && next.healthByCharacterId[character.characterId]?.captivity == null);
  if (!captor) throw new Error('no captor candidate');
  const health = next.healthByCharacterId[actorId]!;
  health.captivity = { captorCharacterId: captor.characterId, capturedMonthIndex: next.clock.monthIndex };
  expect(SCHEMA.safeParse(next).success).toBe(true);
  return next;
}

describe('M7 command envelope, idempotency and authorization', () => {
  it('rejects malformed commands without touching state and validates the strict schema', () => {
    const state = freshWorld('m7-cmd-envelope');
    const actor = actorOf(state);
    const home = state.supernatural.ruins[0]!;
    expect(rejectedCode(send(state, 'explore_ruin', {
      actingCharacterId: actor, ruinId: home.ruinId, approach: 'sneaky',
    }))).toBe('INVALID_COMMAND');
    const offerWithTerm = send(state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: home.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
      termMonths: 24,
    });
    expect(rejectedCode(offerWithTerm)).toBe('INVALID_COMMAND');
    expect(actorOf(state)).toBe(actor);
    expect(rejectedCode(send(state, 'break_pact', { actingCharacterId: actor, pactId: '' }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(send(state, 'explore_ruin', {
      actingCharacterId: 'character_not_actor', ruinId: home.ruinId, approach: 'cautious',
    }))).toBe('INVALID_COMMAND');
  });

  it('enforces controlled-actor authorization, revision, duplicate ids and archive binding', () => {
    const { state, ruin } = worldWithHomeRuin('m7-cmd-auth');
    const actor = actorOf(state);
    const other = state.characters.find((character) => character.characterId !== actor && character.status === 'living')!;
    const payload = { actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious' as const };
    expect(rejectedCode(send(state, 'explore_ruin', { ...payload, actingCharacterId: other.characterId }, { actorId: other.characterId }))).toBe('UNAUTHORIZED_ACTOR');
    expect(rejectedCode(send(state, 'explore_ruin', payload, { expectedRevision: state.revision + 1 }))).toBe('STALE_REVISION');
    expect(rejectedCode(send(state, 'explore_ruin', payload, { archive: nextArchive(state) }))).toBe('BUDGET_HISTORY_INCOMPLETE');
    const badLedger = { ...currentArchive(state) };
    badLedger.budget = { ...badLedger.budget, retainedLedgerSuffixCount: badLedger.budget.retainedLedgerSuffixCount + 1 };
    expect(rejectedCode(send(state, 'explore_ruin', payload, { archive: badLedger }))).toBe('BUDGET_HISTORY_INCOMPLETE');
    // Legacy M5/M6 command kinds are outside the M7 engine command surface.
    expect(rejectedCode(send(state, 'set_focus', { characterId: other.characterId }))).toBe('INVALID_COMMAND');

    // Duplicate idempotency: replay returns duplicate with the same state reference.
    const appliedOutcome = send(state, 'explore_ruin', payload, { commandId: 'm7-cmd-dup-1' });
    const first = applied(appliedOutcome);
    const replay = send(first.state, 'explore_ruin', payload, { commandId: 'm7-cmd-dup-1' });
    expect(replay.result.status).toBe('duplicate');
    expect(replay.state).toBe(first.state);
    if (replay.result.status === 'duplicate') expect(replay.result.duplicate).toBe(true);
    const reuse = send(first.state, 'explore_ruin', { ...payload, approach: 'bold' }, { commandId: 'm7-cmd-dup-1' });
    expect(rejectedCode(reuse)).toBe('COMMAND_ID_REUSED');

    // A rejected command never consumes its id: the same id can still apply later.
    const rejected = send(state, 'explore_ruin', { ...payload, ruinId: 'ruin_missing' }, { commandId: 'm7-cmd-retry-1' });
    expect(rejectedCode(rejected)).toBe('RUIN_NOT_FOUND');
    const retried = send(state, 'explore_ruin', payload, { commandId: 'm7-cmd-retry-1' });
    expect(retried.result.status).toBe('applied');
  });
});

describe('explore_ruin matrix', () => {
  it('applies cautious exploration outcomes: open, loot, lore and ward strike', () => {
    const { state, ruin } = worldWithHomeRuin('m7-cmd-explore');
    const actor = actorOf(state);
    const { loot: lootThreshold, open: openThreshold } = ruinThresholds(state, ruin);

    // Open: roll inside [L, O) when the ward is intact.
    const openState = structuredClone(state);
    setStreamRoll(openState, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll >= lootThreshold && roll < openThreshold);
    const opened = applied(send(openState, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }));
    expect(opened.events.map((event) => event.type)).toEqual(['ruin_explored', 'ruin_opened', 'realm_gate_opened']);
    expect(opened.events.every((event) => (event as { budgetClass?: string }).budgetClass === 'public_command')).toBe(true);
    const openedRuin = opened.state.supernatural.ruins.find((candidate) => candidate.ruinId === ruin.ruinId)!;
    expect(openedRuin.wardBroken).toBe(true);
    expect(openedRuin.status).toBe('open');
    expect(openedRuin.explorationCount).toBe(1);
    const boundRealm = opened.state.supernatural.realms.find((realm) => realm.gateRuinId === ruin.ruinId)!;
    expect(boundRealm.status).toBe('open');
    expect(opened.state.rng).not.toEqual(state.rng);

    // Lore on a broken ward: roll inside the open band yields no open event.
    const loreState = structuredClone(opened.state);
    setStreamRoll(loreState, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll >= lootThreshold && roll < openThreshold);
    const lore = applied(send(loreState, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }));
    expect(lore.events.map((event) => event.type)).toEqual(['ruin_explored']);
    expect((lore.events[0]!.payload as { outcome: string }).outcome).toBe('lore');

    // Loot on a sealed ruin with a pending relic: roll below L.
    const lootState = structuredClone(state);
    setStreamRoll(lootState, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll < lootThreshold);
    const looted = applied(send(lootState, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }));
    expect(looted.events.map((event) => event.type)).toEqual(['ruin_explored', 'artifact_recorded']);
    const recorded = looted.events[1]!;
    expect((recorded.payload as { origin: string }).origin).toBe('ruin_loot');
    const lootedRuin = looted.state.supernatural.ruins.find((candidate) => candidate.ruinId === ruin.ruinId)!;
    expect(lootedRuin.remainingRelicBlueprintId).toBeNull();
    const lootArtifact = looted.state.supernatural.artifacts.find((artifact) =>
      artifact.artifactId === (recorded.payload as { artifactId: string }).artifactId)!;
    expect(lootArtifact.holder).toEqual({ kind: 'character', id: actor });
    expect(lootArtifact.provenance.at(-1)!.eventId).toBe(recorded.id);
    expect(lootArtifact.provenance[0]!.kind).toBe('recorded');

    // Ward strike: roll at/above O; vitality falls by 250 (to the floor of 1).
    const strikeState = structuredClone(state);
    setStreamRoll(strikeState, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll >= openThreshold && roll <= 9_999);
    const vitalityBefore = strikeState.healthByCharacterId[actor]!.vitality;
    const struck = applied(send(strikeState, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }));
    expect(struck.events.map((event) => event.type)).toEqual(['ruin_explored']);
    expect((struck.events[0]!.payload as { outcome: string }).outcome).toBe('ward_strike');
    expect(struck.state.healthByCharacterId[actor]!.vitality).toBe(Math.max(1, vitalityBefore - M7_RUIN_WOUND_VITALITY));
  });

  it('maps explore_ruin preconditions and rejection codes', () => {
    const { state, ruin } = worldWithHomeRuin('m7-cmd-explore-rej');
    const actor = actorOf(state);
    expect(rejectedCode(send(state, 'explore_ruin', {
      actingCharacterId: actor, ruinId: 'ruin_unknown', approach: 'cautious',
    }))).toBe('RUIN_NOT_FOUND');

    const farRuin = state.supernatural.ruins.find((candidate) => candidate.provinceId !== ruin.provinceId)!;
    expect(rejectedCode(send(state, 'explore_ruin', {
      actingCharacterId: actor, ruinId: farRuin.ruinId, approach: 'cautious',
    }))).toBe('NOT_AT_RUIN_PROVINCE');

    const collapsed = stageCollapsedRuin(state, farRuin);
    // Move the actor to the collapsed ruin's province so RUIN_COLLAPSED (not province) triggers.
    const collapsedState = structuredClone(collapsed);
    collapsedState.characters.find((character) => character.characterId === actor)!.locationId = farRuin.provinceId;
    expect(SCHEMA.safeParse(collapsedState).success).toBe(true);
    expect(rejectedCode(send(collapsedState, 'explore_ruin', {
      actingCharacterId: actor, ruinId: farRuin.ruinId, approach: 'cautious',
    }))).toBe('RUIN_COLLAPSED');

    const exhausted = structuredClone(state);
    exhausted.supernatural.ruins = exhausted.supernatural.ruins.map((candidate) => candidate.ruinId === ruin.ruinId
      ? { ...candidate, explorationCount: 6, status: 'depleted' as const, wardBroken: true }
      : candidate);
    // keep bound realm consistent: status open iff gate ruin wardBroken
    exhausted.supernatural.realms = exhausted.supernatural.realms.map((realm) => realm.gateRuinId === ruin.ruinId
      ? { ...realm, status: 'open' as const }
      : realm);
    expect(SCHEMA.safeParse(exhausted).success).toBe(true);
    expect(rejectedCode(send(exhausted, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }))).toBe('RUIN_EXPLORATION_LIMIT');

    const captive = stageCaptiveActor(state, actor);
    expect(rejectedCode(send(captive, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }))).toBe('CHARACTER_UNAVAILABLE');

    // ARTIFACT_HOLDER_CAP: the actor already holds three intact artifacts and would loot.
    const capped = stageActorHoldingThree(state, actor);
    const { loot: lootThreshold } = ruinThresholds(state, ruin);
    setStreamRoll(capped, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll < lootThreshold);
    expect(rejectedCode(send(capped, 'explore_ruin', {
      actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
    }))).toBe('ARTIFACT_HOLDER_CAP');
  });
});

describe('confront_creature matrix', () => {
  function stageActorAtCreature(state: M7WorldState): { state: M7WorldState; creature: M7WorldState['supernatural']['creatures'][number] } {
    const actor = actorOf(state);
    const creature = state.supernatural.creatures.find((candidate) => candidate.status === 'active')!;
    const next = structuredClone(state);
    next.characters.find((character) => character.characterId === actor)!.locationId = creature.provinceId;
    expect(SCHEMA.safeParse(next).success).toBe(true);
    return { state: next, creature };
  }

  it('resolves slay success, drive_off success and mauled failures in one event each', () => {
    const base = freshWorld('m7-cmd-confront');
    const actor = actorOf(base);
    const { state, creature } = stageActorAtCreature(base);
    const might = PACK.creatureSpeciesRecord(creature.speciesId).mightBP;
    const successBP = Math.max(
      M7_CONFRONT_MIN_BP,
      Math.min(M7_CONFRONT_MAX_BP, 5_000 + Math.floor((0 - might) / 2)),
    );

    const slayState = structuredClone(state);
    setStreamRoll(slayState, M7_RNG_STREAMS.creature, 10_000, (roll) => roll < successBP);
    const slain = applied(send(slayState, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'slay',
    }));
    expect(slain.events).toHaveLength(1);
    expect(slain.events[0]!.type).toBe('creature_died');
    const slainParticipants = (slain.events[0] as { readonly participants?: readonly { readonly kind: string }[] }).participants ?? [];
    expect(slainParticipants.map((entry) => entry.kind)).toEqual(['character', 'creature']);
    expect((slain.events[0] as { budgetClass?: string }).budgetClass).toBe('public_command');
    const deadCreature = slain.state.supernatural.creatures.find((candidate) => candidate.creatureId === creature.creatureId)!;
    expect(deadCreature.status).toBe('dead');
    expect(deadCreature.goals).toEqual([]);
    // Already dead: confronting the corpse again rejects.
    expect(rejectedCode(send(slain.state, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'slay',
    }))).toBe('CREATURE_DEAD');

    const driveState = structuredClone(state);
    setStreamRoll(driveState, M7_RNG_STREAMS.creature, 10_000, (roll) => roll < successBP);
    const driven = applied(send(driveState, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'drive_off',
    }));
    expect(driven.events[0]!.type).toBe('creature_encounter_resolved');
    expect(driven.events[0]!.payload).toMatchObject({ source: 'confront', approach: 'drive_off', outcome: 'driven_off' });
    const drivenCreature = driven.state.supernatural.creatures.find((candidate) => candidate.creatureId === creature.creatureId)!;
    expect(drivenCreature.cooldownUntilMonthIndex).toBe(base.clock.monthIndex + M7_CREATURE_GOAL_MONTHS);

    const maulState = structuredClone(state);
    setStreamRoll(maulState, M7_RNG_STREAMS.creature, 10_000, (roll) => roll >= successBP);
    const vitalityBefore = maulState.healthByCharacterId[actor]!.vitality;
    const mauled = applied(send(maulState, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'slay',
    }));
    expect(mauled.events[0]!.type).toBe('creature_encounter_resolved');
    expect(mauled.events[0]!.payload).toMatchObject({ source: 'confront', approach: 'slay', outcome: 'mauled' });
    expect(mauled.state.healthByCharacterId[actor]!.vitality).toBe(Math.max(1, vitalityBefore - M7_CREATURE_MAUL_VITALITY));
    const hunting = mauled.state.supernatural.creatures.find((candidate) => candidate.creatureId === creature.creatureId)!;
    expect(hunting.goals.some((goal) => goal.kind === 'hunt')).toBe(true);
  });

  it('maps confront_creature rejection codes', () => {
    const base = freshWorld('m7-cmd-confront-rej');
    const actor = actorOf(base);
    const { state, creature } = stageActorAtCreature(base);
    expect(rejectedCode(send(base, 'confront_creature', {
      actingCharacterId: actor, creatureId: 'creature_unknown', approach: 'drive_off',
    }))).toBe('CREATURE_NOT_FOUND');
    expect(rejectedCode(send(base, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'drive_off',
    }))).toBe('NOT_AT_CREATURE_PROVINCE');
    const captive = stageCaptiveActor(state, actor);
    expect(rejectedCode(send(captive, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'drive_off',
    }))).toBe('CHARACTER_UNAVAILABLE');
    expect(rejectedCode(send(state, 'confront_creature', {
      actingCharacterId: actor, creatureId: creature.creatureId, approach: 'hug',
    }))).toBe('INVALID_COMMAND');
  });
});

describe('offer_pact / break_pact matrix', () => {
  function openHomeRuin(prefix: string) {
    const { state, ruin } = worldWithHomeRuin(prefix);
    const actor = actorOf(state);
    const { loot: lootThreshold, open: openThreshold } = ruinThresholds(state, ruin);
    setStreamRoll(state, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll >= lootThreshold && roll < openThreshold);
    const opened = applied(send(state, 'explore_ruin', { actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious' }));
    return { state: opened.state, ruin, actor };
  }

  it('forms a player pact from an open ruin, grants it, and breaks it with two events', () => {
    const { state, ruin, actor } = openHomeRuin('m7-cmd-pact');
    // Sealed ruin patron rejects.
    const sealedWorld = freshWorld('m7-cmd-pact-sealed');
    const sealedRuin = sealedWorld.supernatural.ruins[0]!;
    const sealedOutcome = send(sealedWorld, 'offer_pact', {
      actingCharacterId: actorOf(sealedWorld),
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: sealedRuin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    });
    expect(rejectedCode(sealedOutcome)).toBe('PATRON_UNAVAILABLE');
    const formed = applied(send(state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    }));
    expect(formed.events.map((event) => event.type)).toEqual(['pact_formed']);
    const formedEvent = formed.events[0]!;
    expect(formedEvent.payload).toMatchObject({
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      partnerCharacterId: actor,
      settlementId: 'shinobi-m3:settlement-s1',
      titheResourceId: 'materials',
      titheAmount: 2,
      termMonths: 12,
      trigger: 'player',
    });
    expect((formedEvent as { budgetClass?: string }).budgetClass).toBe('public_command');
    expect(formed.state.supernatural.pacts).toHaveLength(1);
    expect(formed.state.supernatural.nextPactSerial).toBe(2);
    const pactId = (formedEvent.payload as { pactId: string }).pactId;
    expect(pactId).toBe(formatSequenceId('pact', 1));

    // A second active pact for the same partner is rejected.
    expect(rejectedCode(send(formed.state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    }))).toBe('PACT_PARTNER_LIMIT');

    // break_pact: partner_break + broken in two public events.
    const broken = applied(send(formed.state, 'break_pact', { actingCharacterId: actor, pactId }));
    expect(broken.events.map((event) => event.type)).toEqual(['pact_breached', 'pact_ended']);
    expect(broken.events[0]!.payload).toMatchObject({ pactId, reason: 'partner_break', breachCount: 1 });
    expect(broken.events[1]!.payload).toMatchObject({ pactId, reason: 'broken' });
    expect(broken.events.every((event) => (event as { budgetClass?: string }).budgetClass === 'public_command')).toBe(true);
    expect(broken.state.supernatural.pacts).toEqual([]);
    expect(rejectedCode(send(broken.state, 'break_pact', { actingCharacterId: actor, pactId }))).toBe('PACT_NOT_FOUND');
  });

  it('rejects enter_realm while the actor is a pact partner (I-06)', () => {
    const { state, ruin, actor } = openHomeRuin('m7-cmd-pact-enter');
    const formed = applied(send(state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    }));
    const realm = formed.state.supernatural.realms.find((candidate) => candidate.gateRuinId === ruin.ruinId)!;
    expect(rejectedCode(send(formed.state, 'enter_realm', {
      actingCharacterId: actor, realmId: realm.realmId,
    }))).toBe('CHARACTER_UNAVAILABLE');
  });

  it('maps offer_pact and break_pact rejection codes', () => {
    const { state, ruin, actor } = openHomeRuin('m7-cmd-pact-rej');
    const settled = applied(send(state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    }));
    const pactId = (settled.events[0]!.payload as { pactId: string }).pactId;

    // PACT_KIND_MISMATCH: creature-patron kind with a ruin patron.
    expect(rejectedCode(send(state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'beast_bond',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    }))).toBe('PACT_KIND_MISMATCH');
    // NO_DEBIT_AUTHORITY: the actor has no spend authority over s2.
    expect(rejectedCode(send(state, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s2',
    }))).toBe('NO_DEBIT_AUTHORITY');
    // CHARACTER_UNAVAILABLE: captive actor.
    expect(rejectedCode(send(stageCaptiveActor(state, actor), 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s1',
    }))).toBe('CHARACTER_UNAVAILABLE');
    // NOT_PACT_PARTNER: the controlled character switches to another spender.
    const otherSpender = spenderFor(settled.state, 'shinobi-m3:settlement-s2');
    const switched = stageControlled(settled.state, otherSpender);
    expect(rejectedCode(send(switched, 'break_pact', {
      actingCharacterId: otherSpender, pactId,
    }))).toBe('NOT_PACT_PARTNER');

    // PACT_PATRON_LIMIT: three different partners cannot bind the same ruin patron (cap 2).
    const spenderB = spenderFor(state, 'shinobi-m3:settlement-s2');
    const spenderC = spenderFor(state, 'shinobi-m3:settlement-s3');
    const spenderD = spenderFor(state, 'shinobi-m3:settlement-s4');
    const firstByB = applied(send(stageControlled(state, spenderB), 'offer_pact', {
      actingCharacterId: spenderB,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s2',
    }));
    const secondByC = applied(send(stageControlled(firstByB.state, spenderC), 'offer_pact', {
      actingCharacterId: spenderC,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s3',
    }));
    const thirdByD = stageControlled(secondByC.state, spenderD);
    expect(rejectedCode(send(thirdByD, 'offer_pact', {
      actingCharacterId: spenderD,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId },
      settlementId: 'shinobi-m3:settlement-s4',
    }))).toBe('PACT_PATRON_LIMIT');
  });
});

describe('transfer_artifact matrix', () => {
  function worldWithHeldArtifact(prefix: string) {
    const { state, ruin } = worldWithHomeRuin(prefix);
    const actor = actorOf(state);
    const { loot: lootThreshold } = ruinThresholds(state, ruin);
    setStreamRoll(state, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll < lootThreshold);
    const looted = applied(send(state, 'explore_ruin', { actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious' }));
    const artifactId = (looted.events[1]!.payload as { artifactId: string }).artifactId;
    return { state: looted.state, actor, artifactId };
  }

  it('gifts a held artifact and chains its provenance to the transfer event id', () => {
    const { state, actor, artifactId } = worldWithHeldArtifact('m7-cmd-transfer');
    const recipient = state.characters.find((character) =>
      character.characterId !== actor
      && character.status === 'living'
      && !state.supernatural.realms.some((realm) => realm.visitorCharacterId === character.characterId))!;
    const gifted = applied(send(state, 'transfer_artifact', {
      actingCharacterId: actor, artifactId, recipientCharacterId: recipient.characterId,
    }));
    expect(gifted.events.map((event) => event.type)).toEqual(['artifact_moved']);
    const event = gifted.events[0]!;
    expect(event.payload).toMatchObject({
      artifactId,
      reason: 'gifted',
      fromRef: { kind: 'character', id: actor },
      toRef: { kind: 'character', id: recipient.characterId },
    });
    expect((event as { budgetClass?: string }).budgetClass).toBe('public_command');
    const artifact = gifted.state.supernatural.artifacts.find((candidate) => candidate.artifactId === artifactId)!;
    expect(artifact.holder).toEqual({ kind: 'character', id: recipient.characterId });
    expect(artifact.provenance.at(-1)).toMatchObject({
      eventId: event.id,
      kind: 'gifted',
      fromRef: { kind: 'character', id: actor },
      toRef: { kind: 'character', id: recipient.characterId },
    });
  });

  it('maps transfer_artifact rejection codes', () => {
    const { state, actor, artifactId } = worldWithHeldArtifact('m7-cmd-transfer-rej');
    const recipient = state.characters.find((character) => character.characterId !== actor && character.status === 'living')!;
    expect(rejectedCode(send(state, 'transfer_artifact', {
      actingCharacterId: actor, artifactId: 'artifact_missing', recipientCharacterId: recipient.characterId,
    }))).toBe('ARTIFACT_NOT_FOUND');
    const ruinHeld = state.supernatural.artifacts.find((artifact) => artifact.holder.kind === 'ruin')!;
    expect(rejectedCode(send(state, 'transfer_artifact', {
      actingCharacterId: actor, artifactId: ruinHeld.artifactId, recipientCharacterId: recipient.characterId,
    }))).toBe('ARTIFACT_NOT_HELD');
    expect(rejectedCode(send(state, 'transfer_artifact', {
      actingCharacterId: actor, artifactId, recipientCharacterId: 'character_missing',
    }))).toBe('RECIPIENT_UNAVAILABLE');
    expect(rejectedCode(send(state, 'transfer_artifact', {
      actingCharacterId: actor, artifactId, recipientCharacterId: actor,
    }))).toBe('RECIPIENT_UNAVAILABLE');
    // ARTIFACT_HOLDER_CAP: the recipient already holds three intact artifacts.
    const cappedState = stageActorHoldingThree(state, recipient.characterId);
    expect(rejectedCode(send(cappedState, 'transfer_artifact', {
      actingCharacterId: actor, artifactId, recipientCharacterId: recipient.characterId,
    }))).toBe('ARTIFACT_HOLDER_CAP');
  });
});

describe('enter_realm / leave_realm matrix', () => {
  function openRealmAtHome(prefix: string) {
    const { state, ruin } = worldWithHomeRuin(prefix);
    const actor = actorOf(state);
    const { loot: lootThreshold, open: openThreshold } = ruinThresholds(state, ruin);
    setStreamRoll(state, M7_RNG_STREAMS.ruin, 10_000, (roll) => roll >= lootThreshold && roll < openThreshold);
    const opened = applied(send(state, 'explore_ruin', { actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious' }));
    const realm = opened.state.supernatural.realms.find((candidate) => candidate.gateRuinId === ruin.ruinId)!;
    return { state: opened.state, actor, ruin, realm };
  }

  it('enters an open gate realm (paying 4 materials), then leaves back to the gate province', () => {
    const { state, actor, ruin, realm } = openRealmAtHome('m7-cmd-realm');
    const materialsBefore = state.economy.accounts.find((account) =>
      account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s1'
      && account.resourceId === 'shinobi-m3:resource-materials')!.balance;
    const entered = applied(send(state, 'enter_realm', { actingCharacterId: actor, realmId: realm.realmId }));
    expect(entered.events.map((event) => event.type)).toEqual(['realm_entered']);
    expect(entered.events[0]!.payload).toMatchObject({
      realmId: realm.realmId,
      visitorCharacterId: actor,
      settlementId: 'shinobi-m3:settlement-s1',
      costMaterials: 4,
    });
    expect(entered.state.characters.find((character) => character.characterId === actor)!.locationId).toBe(realm.realmLocationId);
    expect(entered.state.supernatural.realms.find((candidate) => candidate.realmId === realm.realmId)).toMatchObject({
      status: 'open',
      visitorCharacterId: actor,
      enteredMonthIndex: state.clock.monthIndex,
      monthsInside: 0,
      trialPasses: 0,
      fails: 0,
    });
    const materialsAfter = entered.state.economy.accounts.find((account) =>
      account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s1'
      && account.resourceId === 'shinobi-m3:resource-materials')!.balance;
    expect(materialsAfter).toBe(materialsBefore - 4);
    expect(entered.state.economy.ledger.some((entry) =>
      entry.monthIndex === state.clock.monthIndex
      && entry.reason === 'consumption'
      && entry.resourceId === 'shinobi-m3:resource-materials'
      && entry.delta === -4)).toBe(true);

    // While realm-bound the actor cannot start another action or enter another realm.
    expect(rejectedCode(send(entered.state, 'enter_realm', { actingCharacterId: actor, realmId: realm.realmId }))).toBe('CHARACTER_UNAVAILABLE');

    const left = applied(send(entered.state, 'leave_realm', { actingCharacterId: actor, realmId: realm.realmId }));
    expect(left.events.map((event) => event.type)).toEqual(['realm_exited']);
    expect(left.events[0]!.payload).toMatchObject({ realmId: realm.realmId, visitorCharacterId: actor, reason: 'player' });
    expect(left.state.characters.find((character) => character.characterId === actor)!.locationId).toBe(ruin.provinceId);
    expect(left.state.supernatural.realms.find((candidate) => candidate.realmId === realm.realmId)).toMatchObject({
      visitorCharacterId: null,
      enteredMonthIndex: null,
      monthsInside: 0,
      trapMonths: 0,
      trialPasses: 0,
      fails: 0,
    });
  });

  it('maps enter_realm rejections and leave_realm rejections', () => {
    const { state, actor, ruin, realm } = openRealmAtHome('m7-cmd-realm-rej');
    expect(rejectedCode(send(state, 'enter_realm', { actingCharacterId: actor, realmId: 'realm_missing' }))).toBe('REALM_NOT_FOUND');

    const sealed = freshWorld('m7-cmd-realm-sealed');
    const sealedRealm = sealed.supernatural.realms[0]!;
    expect(rejectedCode(send(sealed, 'enter_realm', { actingCharacterId: actorOf(sealed), realmId: sealedRealm.realmId }))).toBe('REALM_SEALED');

    // A second open realm in another province rejects NOT_AT_GATE_PROVINCE.
    const farRuin = state.supernatural.ruins.find((candidate) => candidate.ruinId !== ruin.ruinId)!;
    const farOpen = stageOpenRuin(state, farRuin);
    const farRealm = farOpen.supernatural.realms.find((candidate) => candidate.gateRuinId === farRuin.ruinId)!;
    expect(rejectedCode(send(farOpen, 'enter_realm', { actingCharacterId: actor, realmId: farRealm.realmId }))).toBe('NOT_AT_GATE_PROVINCE');

    // NO_DEBIT_AUTHORITY: switch to a spender without authority over s1 and stand in s1's province.
    const otherSpender = spenderFor(state, 'shinobi-m3:settlement-s2');
    expect(otherSpender).not.toBe(actor);
    const otherSpenderState = stageControlled(state, otherSpender);
    otherSpenderState.characters.find((character) => character.characterId === otherSpender)!.locationId = ruin.provinceId;
    expect(SCHEMA.safeParse(otherSpenderState).success).toBe(true);
    expect(rejectedCode(send(otherSpenderState, 'enter_realm', {
      actingCharacterId: otherSpender, realmId: realm.realmId,
    }))).toBe('NO_DEBIT_AUTHORITY');

    // REALM_GATE_AHEAD: a gate ruin province without a settlement (p7).
    const gateAheadSeed = (() => {
      for (let index = 0; index < 40; index += 1) {
        const candidate = freshWorld(`m7-cmd-realm-ahead-${index}`);
        const actorCandidate = actorOf(candidate);
        const noSettlementRuin = candidate.supernatural.ruins.find((entry) =>
          entry.provinceId === 'shinobi-m3:province-p7' || entry.provinceId === 'shinobi-m3:province-p8');
        if (!noSettlementRuin) continue;
        const openedState = stageOpenRuin(candidate, noSettlementRuin);
        openedState.characters.find((character) => character.characterId === actorCandidate)!.locationId = noSettlementRuin.provinceId;
        const openRealm = openedState.supernatural.realms.find((entry) => entry.gateRuinId === noSettlementRuin.ruinId)!;
        if (!SCHEMA.safeParse(openedState).success) continue;
        const outcome = send(openedState, 'enter_realm', { actingCharacterId: actorCandidate, realmId: openRealm.realmId });
        if (outcome.result.status === 'rejected' && outcome.result.code === 'REALM_GATE_AHEAD') return { openedState, actorCandidate, openRealm };
      }
      return null;
    })();
    expect(gateAheadSeed).not.toBeNull();

    // REALM_OCCUPIED: another open realm while the actor is visiting this one.
    const visiting = applied(send(state, 'enter_realm', { actingCharacterId: actor, realmId: realm.realmId }));
    const occupierBase = stageOpenRuin(visiting.state, farRuin);
    const occupiedFarRealm = occupierBase.supernatural.realms.find((candidate) => candidate.gateRuinId === farRuin.ruinId)!;
    const occupier = stageControlled(occupierBase, otherSpender);
    occupier.characters.find((character) => character.characterId === otherSpender)!.locationId = farRuin.provinceId;
    expect(SCHEMA.safeParse(occupier).success).toBe(true);
    expect(rejectedCode(send(occupier, 'enter_realm', {
      actingCharacterId: otherSpender, realmId: occupiedFarRealm.realmId,
    }))).toBe('REALM_OCCUPIED');

    // INSUFFICIENT_STOCK: drain s1 materials by enter/leave until the next entry lacks 4.
    let drain = state;
    let guard = 0;
    let insufficient = false;
    while (guard < 16) {
      guard += 1;
      const balance = drain.economy.accounts.find((account) =>
        account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-materials')!.balance;
      if (balance < 4) {
        const attempt = send(drain, 'enter_realm', { actingCharacterId: actor, realmId: realm.realmId });
        expect(rejectedCode(attempt)).toBe('INSUFFICIENT_STOCK');
        insufficient = true;
        break;
      }
      const entered = send(drain, 'enter_realm', { actingCharacterId: actor, realmId: realm.realmId });
      if (entered.result.status === 'rejected') throw new Error(`unexpected drain rejection ${entered.result.code}`);
      const left = applied(send(applied(entered).state, 'leave_realm', { actingCharacterId: actor, realmId: realm.realmId }));
      drain = left.state;
    }
    expect(insufficient).toBe(true);

    // leave_realm rejections: not found, not visitor, trapped.
    expect(rejectedCode(send(state, 'leave_realm', { actingCharacterId: actor, realmId: 'realm_missing' }))).toBe('REALM_NOT_FOUND');
    expect(rejectedCode(send(state, 'leave_realm', { actingCharacterId: actor, realmId: realm.realmId }))).toBe('NOT_REALM_VISITOR');
    const trapped = structuredClone(visiting.state);
    trapped.supernatural.realms = trapped.supernatural.realms.map((candidate) => candidate.realmId === realm.realmId
      ? { ...candidate, trapMonths: 1 }
      : candidate);
    expect(SCHEMA.safeParse(trapped).success).toBe(true);
    expect(rejectedCode(send(trapped, 'leave_realm', { actingCharacterId: actor, realmId: realm.realmId }))).toBe('REALM_TRAPPED');
    // CHARACTER_UNAVAILABLE: captive actor at the gate province.
    const captive = stageCaptiveActor(state, actor);
    expect(rejectedCode(send(captive, 'enter_realm', { actingCharacterId: actor, realmId: realm.realmId }))).toBe('CHARACTER_UNAVAILABLE');
  });
});

describe('M7 command surface completeness', () => {
  it('rejects legacy M5/M6 command kinds explicitly and keeps the nine-command surface (advance + 7 M7 + create_birth)', () => {
    const state = freshWorld('m7-cmd-surface');
    const actor = actorOf(state);
    const other = state.characters.find((character) => character.characterId !== actor && character.status === 'living')!;
    const legacyAttempts: [string, Record<string, unknown>][] = [
      ['set_focus', { characterId: other.characterId }],
      ['start_free_travel', { actingCharacterId: actor, destinationId: 'shinobi-m1:location-river-crossing' }],
      ['start_combat', { opponentCharacterId: other.characterId, approach: 'duel' }],
    ];
    for (const [kind, payload] of legacyAttempts) {
      const outcome = send(state, kind, payload);
      expect(rejectedCode(outcome)).toBe('INVALID_COMMAND');
    }

    // D40: create_birth is the only legacy M5/M6 kind exposed by the M7 engine.
    const template = REGISTRY.m1Content()!.characterTemplates[0]!;
    const commandId = 'cmd-surface-create-birth';
    const born = applied(send(state, 'create_birth', {
      templateId: template.templateId,
      locationId: template.initialLocationIds[0]!,
      biologicalParentIds: [actor],
      socialParentIds: [],
    }, { commandId }));
    expect(born.events.map((event) => event.type)).toEqual([
      'character_born', 'parentage_established', 'character_initialized',
    ]);
    expect(SCHEMA.safeParse(born.state).success).toBe(true);
  });
});
