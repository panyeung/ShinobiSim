import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { createM3World } from '../../src/simulation/core/state';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { canonicalJson } from '../../src/simulation/core/hash';
import { M4_ENGINE_VERSION, M4_SCHEMA_VERSION, m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';
import { createM4WorldStateSchema, type HealthState, type M4WorldState } from '../../src/simulation/core/m4State';
import { m3WorldStateSchema, worldStateSchema, type M3WorldState } from '../../src/simulation/core/types';

const OFFICE_PROVINCES: Record<string, string> = {
  'shinobi-m3:office-authority-s1': 'shinobi-m1:location-hidden-leaf',
  'shinobi-m3:office-authority-s2': 'shinobi-m1:location-river-crossing',
  'shinobi-m3:office-authority-s3': 'shinobi-m1:location-training-ground',
  'shinobi-m3:office-authority-s4': 'shinobi-m3:province-p4',
  'shinobi-m3:office-authority-s5': 'shinobi-m3:province-p5',
  'shinobi-m3:office-authority-s6': 'shinobi-m3:province-p6',
};

const schema = createM4WorldStateSchema(OFFICE_PROVINCES);

function parse(state: unknown) {
  return schema.safeParse(state);
}

function mutate(state: M4WorldState, patch: Record<string, unknown>): M4WorldState {
  return { ...state, ...patch } as M4WorldState;
}

function markerFor(state: M3WorldState, sequence: number, origin: string): Record<string, unknown> {
  const migrationId = origin === 'new' ? 'b'.repeat(64) : origin.slice('migrated:'.length);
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
      targetOrigin: origin,
      targetContentVersion: 'shinobi-m4@1.0.0',
      targetContentHash: state.content.hash,
      migrationId,
    },
  };
}

function upgradeToM4(state: M3WorldState, origin = 'new'): M4WorldState {
  const markerSequence = state.eventSequence + 1;
  const marker = m4ArchiveEventSchema.parse(markerFor(state, markerSequence, origin));
  const worldId = deriveStableId('world', canonicalJson([
    M4_ENGINE_VERSION, M4_SCHEMA_VERSION, state.content.hash, state.seed, origin,
  ]));
  const controllerId = deriveStableId('player', `${M4_ENGINE_VERSION}|${worldId}|controller|${state.seed}`);
  return {
    ...state,
    schemaVersion: M4_SCHEMA_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    worldId,
    controllerId,
    origin,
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

function baseState(seed = 'm4-state-schema'): M4WorldState {
  return upgradeToM4(createM3World({ seed }));
}

function recomputeCounters(state: M4WorldState): M4WorldState {
  const current = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  const executionIds = [...new Set(current.flatMap((event) =>
    'commandExecutionId' in event && event.commandExecutionId !== null ? [event.commandExecutionId] : []))]
    .sort(compareStableIds);
  const combatCount = current.filter((event) => event.type === 'combat_encounter_started').length;
  return {
    ...state,
    currentMonthEventCount: current.length,
    currentMonthBirthCount: current.filter((event) => event.type === 'character_born').length,
    currentMonthCommandExecutionIds: executionIds,
    currentMonthCombatEncounterCount: combatCount === 0 ? 0 : 1,
  };
}

function appendEvents(state: M4WorldState, events: Record<string, unknown>[]): M4WorldState {
  const start = state.eventSequence + 1;
  const appended = events.map((event, index) => m4ArchiveEventSchema.parse({
    ...event,
    id: formatSequenceId('evt', start + index),
    sequence: start + index,
  }));
  return recomputeCounters({
    ...state,
    events: [...state.events, ...appended],
    eventSequence: state.eventSequence + appended.length,
  });
}

function v4Advance(executionId = 'exec-m4-advance', overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventFormatVersion: 4,
    monthIndex: 0,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: executionId,
    type: 'month_advanced',
    payload: { year: 1, month: 1, pulse: 0 },
    ...overrides,
  };
}

function v4Death(
  state: M4WorldState,
  characterId: string,
  cause: 'age' | 'combat' = 'age',
  monthIndex = state.clock.monthIndex,
): Record<string, unknown> {
  return {
    eventFormatVersion: 4,
    monthIndex,
    participants: [{ kind: 'character', id: characterId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: 'exec-m4-death',
    type: 'character_died',
    payload: {
      characterId,
      deathMonthIndex: monthIndex,
      cause,
      cancelledGoalIds: [],
      endedActivityIds: [],
      wasFocused: false,
    },
  };
}

function combatStarted(state: M4WorldState, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const ally = state.characters[0]!.characterId;
  const opponent = state.characters[1]!.characterId;
  const provinceId = 'shinobi-m3:province-p4';
  const characters = [ally, opponent]
    .map((id) => ({ kind: 'character', id }))
    .sort((left, right) => compareStableIds(left.id, right.id));
  return {
    eventFormatVersion: 4,
    monthIndex: 0,
    participants: [...characters, { kind: 'province', id: provinceId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'combat',
    commandExecutionId: 'exec-m4-combat',
    type: 'combat_encounter_started',
    payload: {
      encounterId: 'encounter_000000000000',
      provinceId,
      arenaId: 'shinobi-m4:arena-p4',
      mode: 'hostile',
      objectiveKind: 'defeat',
      objectiveCharacterId: null,
      allyIds: [ally],
      opponentIds: [opponent],
      initialDistance: 'middle',
    },
    ...overrides,
  };
}

function withDelegation(
  state: M4WorldState,
  permissions: string[],
  officeId = 'shinobi-m3:office-authority-s1',
): M4WorldState {
  const office = state.politics.offices.find((candidate) => candidate.officeId === officeId)!;
  const grantorId = office.holderId!;
  const delegate = state.characters.find((character) =>
    character.characterId !== grantorId && character.status === 'living')!;
  return {
    ...state,
    politics: {
      ...state.politics,
      delegations: [{
        delegationId: 'delegation_m4_probe',
        officeId,
        grantorId,
        delegateId: delegate.characterId,
        permissions,
        expiresMonthIndex: null,
      }],
    },
  };
}

/** Converts one living holder into a valid deceased character, clearing its office and goals. */
function withDeceased(state: M4WorldState, index: number): M4WorldState {
  const target = state.characters[index]!;
  const offices = state.politics.offices.map((office) =>
    office.holderId === target.characterId ? { ...office, holderId: null } : office);
  const memberships = state.politics.memberships.map((membership) =>
    membership.characterId === target.characterId ? { ...membership, status: 'inactive' as const } : membership);
  return {
    ...state,
    characters: state.characters.map((character, characterIndex) => characterIndex === index
      ? {
        ...character,
        status: 'deceased' as const,
        deathMonthIndex: state.clock.monthIndex,
        deathCause: 'age' as const,
        goalIds: [],
        activeActivityId: null,
      }
      : character),
    goals: state.goals.filter((goal) => goal.actorId !== target.characterId),
    politics: { ...state.politics, offices, memberships },
    healthByCharacterId: {
      ...state.healthByCharacterId,
      [target.characterId]: {
        ...state.healthByCharacterId[target.characterId]!,
        vitality: 0,
        energy: 0,
      },
    },
  };
}

function openHealth(state: M4WorldState, index: number) {
  return { ...state.healthByCharacterId[state.characters[index]!.characterId]! };
}

function setHealth(state: M4WorldState, index: number, health: HealthState): M4WorldState {
  const characterId = state.characters[index]!.characterId;
  return {
    ...state,
    healthByCharacterId: { ...state.healthByCharacterId, [characterId]: health },
  };
}

describe('M4 schema-6 world state', () => {
  it('accepts the upgraded M3 prefix plus the v4 world_upgraded marker', () => {
    const state = baseState();
    const result = parse(state);
    expect(result.success).toBe(true);
    expect(m3WorldStateSchema.safeParse(state).success).toBe(false);
    expect(worldStateSchema.safeParse(state).success).toBe(false);
  });

  it('accepts a migrated target origin that embeds the migration id', () => {
    const migrationId = 'c'.repeat(64);
    const state = upgradeToM4(createM3World({ seed: 'm4-state-migrated' }), `migrated:${migrationId}`);
    expect(parse(state).success).toBe(true);
    const marker = state.events.find((event) => event.type === 'world_upgraded');
    expect(marker).toBeDefined();
    const wrongOrigin = state.events.map((event) => event.type === 'world_upgraded'
      ? { ...event, payload: { ...event.payload, targetOrigin: 'new' } }
      : event);
    expect(parse(mutate(state, { events: wrongOrigin })).success).toBe(false);
  });

  it('requires exactly one HealthState entry for every character record', () => {
    const state = baseState();
    const missing = state.characters[0]!.characterId;
    const withoutOne = { ...state.healthByCharacterId };
    delete (withoutOne as Record<string, unknown>)[missing];
    expect(parse(mutate(state, { healthByCharacterId: withoutOne })).success).toBe(false);

    const extra = mutate(state, {
      healthByCharacterId: {
        ...state.healthByCharacterId,
        character_m4extra: {
          characterId: 'character_m4extra',
          vitality: 1_000,
          energy: 1_000,
          injuries: [],
          captivity: null,
          lastEscapeAttemptMonthIndex: null,
          lastCaptivityExitMonthIndex: null,
        },
      },
    });
    expect(parse(extra).success).toBe(false);

    const keyDrift = { ...state.healthByCharacterId };
    const otherId = state.characters[1]!.characterId;
    (keyDrift as Record<string, unknown>)[missing] = {
      ...state.healthByCharacterId[missing]!,
      characterId: otherId,
    };
    expect(parse(mutate(state, { healthByCharacterId: keyDrift })).success).toBe(false);
  });

  it('keeps deceased health zeroed with no injuries or captivity', () => {
    const state = withDeceased(baseState(), 1);
    expect(parse(state).success).toBe(true);
    expect(parse(setHealth(state, 1, { ...openHealth(state, 1), vitality: 1 })).success).toBe(false);
    expect(parse(setHealth(state, 1, {
      ...openHealth(state, 1),
      injuries: [{ area: 'head', level: 1, remainingRecoveryMonths: 2 }],
    })).success).toBe(false);
    expect(parse(setHealth(state, 1, {
      ...openHealth(state, 1),
      captivity: { captorCharacterId: state.characters[0]!.characterId, capturedMonthIndex: 0 },
    })).success).toBe(false);
  });

  it('requires a retained v4 death event to agree with the character record', () => {
    const state = withDeceased(baseState(), 1);
    const characterId = state.characters[1]!.characterId;

    const agreed = appendEvents(state, [v4Death(state, characterId, 'age')]);
    expect(parse(agreed).success).toBe(true);

    const combatState = withDeceased(baseState(), 1);
    const combatRecord = mutate(combatState, {
      characters: combatState.characters.map((character, index) =>
        index === 1 ? { ...character, deathCause: 'combat' as const } : character),
    });
    expect(parse(appendEvents(combatRecord, [v4Death(combatRecord, combatRecord.characters[1]!.characterId, 'combat')])).success).toBe(true);

    // The record stays living while a retained v4 event claims it died.
    const living = baseState();
    expect(parse(appendEvents(living, [v4Death(living, living.characters[1]!.characterId, 'age')])).success).toBe(false);

    // The retained event and the record disagree on the cause.
    expect(parse(appendEvents(state, [v4Death(state, characterId, 'combat')])).success).toBe(false);

    // The retained event has a death month the deceased record does not.
    const missingMonth = mutate(state, {
      characters: state.characters.map((character, index) =>
        index === 1 ? { ...character, deathMonthIndex: null } : character),
    });
    expect(parse(appendEvents(missingMonth, [v4Death(missingMonth, characterId, 'age')])).success).toBe(false);

    // A retained death event must name a character record that exists.
    const unknown = baseState();
    expect(parse(appendEvents(unknown, [v4Death(unknown, 'character_unknown', 'age')])).success).toBe(false);
  });

  it('accepts a deceased record whose death event is no longer in the retained window', () => {
    const state = withDeceased(baseState(), 1);
    const characterId = state.characters[1]!.characterId;
    expect(state.events.some((event) => event.type === 'character_died'
      && event.payload.characterId === characterId)).toBe(false);
    expect(parse(state).success).toBe(true);
  });

  it('validates active captivity liveness, self-reference and month ordering', () => {
    const state = baseState();
    const captiveId = state.characters[1]!.characterId;
    const captorId = state.characters[0]!.characterId;
    const captive = setHealth(state, 1, {
      ...openHealth(state, 1),
      captivity: { captorCharacterId: captorId, capturedMonthIndex: 0 },
    });
    expect(parse(captive).success).toBe(true);

    expect(parse(setHealth(state, 1, {
      ...openHealth(state, 1),
      captivity: { captorCharacterId: captiveId, capturedMonthIndex: 0 },
    })).success).toBe(false);

    expect(parse(setHealth(state, 1, {
      ...openHealth(state, 1),
      captivity: { captorCharacterId: captorId, capturedMonthIndex: 0 },
      lastCaptivityExitMonthIndex: 0,
    })).success).toBe(false);

    expect(parse(setHealth(state, 1, {
      ...openHealth(state, 1),
      captivity: { captorCharacterId: captorId, capturedMonthIndex: 5 },
    })).success).toBe(false);

    const deadCaptor = withDeceased(state, 2);
    expect(parse(setHealth(deadCaptor, 1, {
      ...openHealth(deadCaptor, 1),
      captivity: { captorCharacterId: state.characters[2]!.characterId, capturedMonthIndex: 0 },
    })).success).toBe(false);

    const capturedCaptor = setHealth(captive, 0, {
      ...openHealth(captive, 0),
      captivity: { captorCharacterId: state.characters[2]!.characterId, capturedMonthIndex: 0 },
    });
    expect(parse(capturedCaptor).success).toBe(false);
  });

  it('reconstructs the current-month combat encounter counter from retained events', () => {
    const state = baseState();
    expect(parse(state).success).toBe(true);
    expect(parse(mutate(state, { currentMonthCombatEncounterCount: 1 })).success).toBe(false);
    expect(parse(mutate(state, { currentMonthCombatEncounterCount: 2 })).success).toBe(false);

    const started = appendEvents(state, [combatStarted(state)]);
    expect(parse(started).success).toBe(true);
    expect(parse(mutate(started, { currentMonthCombatEncounterCount: 0 })).success).toBe(false);

    const second = appendEvents(started, [combatStarted(state, {
      payload: {
        ...(combatStarted(state).payload as Record<string, unknown>),
        encounterId: 'encounter_111111111111',
      },
    })]);
    expect(parse(second).success).toBe(false);
  });

  it('rebuilds current-month command execution IDs across v3 and v4 events', () => {
    const state = baseState();
    const advanced = appendEvents(state, [v4Advance('exec-m4-alpha')]);
    expect(parse(advanced).success).toBe(true);
    expect(parse(mutate(advanced, { currentMonthCommandExecutionIds: [] })).success).toBe(false);
    expect(parse(mutate(advanced, { currentMonthCommandExecutionIds: ['exec-m4-zeta', 'exec-m4-alpha'] })).success).toBe(false);
    expect(parse(mutate(advanced, {
      currentMonthCommandExecutionIds: Array.from({ length: 65 }, (_, index) => `exec-m4-${index.toString(36)}`).sort(compareStableIds),
    })).success).toBe(false);
  });

  it('enforces the contiguous rolling window and the 1,200 event ceiling', () => {
    const state = baseState();
    expect(parse(mutate(state, { currentMonthEventCount: 1_201 })).success).toBe(false);
    const duplicateSequence = state.events.map((event, index) =>
      index === state.events.length - 1 ? { ...event, sequence: event.sequence + 1 } : event);
    expect(parse(mutate(state, { events: duplicateSequence })).success).toBe(false);
    expect(parse(mutate(state, { events: state.events.slice(1) })).success).toBe(false);
    expect(parse(mutate(state, { legacyEventsUnavailable: 1 })).success).toBe(false);
    expect(parse(mutate(state, { worldUpgradedSequence: state.eventSequence + 1 })).success).toBe(false);
  });

  it('accepts an evicted rolling window that no longer contains the upgrade marker', () => {
    const state = baseState();
    const monthOne = Array.from({ length: 1_200 }, () => v4Advance('exec-m4-month-one', { monthIndex: 1 }));
    const monthTwo = [v4Advance('exec-m4-month-two', { monthIndex: 2 })];
    let grown = appendEvents(state, [...monthOne, ...monthTwo]);
    grown = {
      ...grown,
      clock: { monthIndex: 2 },
      tickCount: 2,
      characters: grown.characters.map((character) => ({
        ...character,
        ageMonths: 2 - character.birthMonthIndex,
      })),
      economy: {
        ...grown.economy,
        ledgerCheckpoint: {
          ...grown.economy.ledgerCheckpoint,
          throughMonthIndex: 0,
          throughSequence: 0,
        },
      },
      diagnostics: { ...grown.diagnostics, eventsDropped: grown.eventSequence - 1_200 },
      events: grown.events.slice(-1_200),
    } as M4WorldState;
    grown = recomputeCounters(grown);
    expect(grown.events.some((event) => event.type === 'world_upgraded')).toBe(false);
    expect(parse(grown).success).toBe(true);

    expect(parse(mutate(grown, { events: [...grown.events, grown.events[0]!].slice(-1_201) })).success).toBe(false);
  });

  it('rejects missing, misplaced and wrong-version upgrade markers', () => {
    const state = baseState();
    const markerIndex = state.events.length - 1;

    const v3AtMarker = state.events.map((event, index) => index === markerIndex
      ? {
        eventFormatVersion: 3,
        id: event.id,
        monthIndex: event.monthIndex,
        sequence: event.sequence,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'inherited_pipeline',
        commandExecutionId: 'exec-m4-v3',
        type: 'month_advanced',
        payload: { year: 1, month: 1, pulse: 0 },
      }
      : event);
    expect(parse(mutate(state, { events: v3AtMarker })).success).toBe(false);

    const wrongType = state.events.map((event, index) => index === markerIndex
      ? { ...v4Advance('exec-m4-wrong-type'), sequence: event.sequence, id: event.id, monthIndex: event.monthIndex }
      : event);
    expect(parse(mutate(state, { events: wrongType })).success).toBe(false);

    const v4BeforeMarker = state.events.map((event, index) => index === 1
      ? {
        eventFormatVersion: 4,
        id: event.id,
        monthIndex: event.monthIndex,
        sequence: event.sequence,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'initialization',
        commandExecutionId: null,
        type: 'character_initialized',
        payload: {
          characterId: state.characters[1]!.characterId,
          templateId: state.characters[1]!.templateId,
          clanId: null,
          officeMembershipOfficeIds: [],
        },
      }
      : event);
    expect(parse(mutate(state, { events: v4BeforeMarker })).success).toBe(false);

    const duplicateMarker = appendEvents(state, [markerFor(createM3World({ seed: 'm4-state-schema' }), 1, 'new')]);
    expect(parse(duplicateMarker).success).toBe(false);
  });

  it('checks combat.command delegations against the injected office-to-province map', () => {
    const state = baseState();
    const officeId = 'shinobi-m3:office-authority-s1';
    const mapped = OFFICE_PROVINCES[officeId]!;
    expect(parse(withDelegation(state, [`combat.command:${mapped}`])).success).toBe(true);
    expect(parse(withDelegation(state, [
      'account.spend:shinobi-m3:settlement-s1',
      `combat.command:${mapped}`,
    ])).success).toBe(true);
    expect(parse(withDelegation(state, [`combat.command:${OFFICE_PROVINCES['shinobi-m3:office-authority-s2']!}`])).success).toBe(false);
    expect(parse(withDelegation(state, [
      `combat.command:${mapped}`,
      'account.spend:shinobi-m3:settlement-s1',
    ])).success).toBe(false);
    expect(parse(withDelegation(state, [
      `combat.command:${mapped}`,
      'account.spend:shinobi-m3:settlement-s1',
      'contract.issue:shinobi-m3:settlement-s1',
    ])).success).toBe(false);

    const withoutCombatBinding = createM4WorldStateSchema(Object.fromEntries(
      Object.entries(OFFICE_PROVINCES).filter(([candidate]) => candidate !== officeId),
    ));
    expect(withoutCombatBinding.safeParse(withDelegation(state, [`combat.command:${mapped}`])).success).toBe(false);
    expect(withoutCombatBinding.safeParse(withDelegation(state, [
      'account.spend:shinobi-m3:settlement-s1',
    ])).success).toBe(true);
  });

  it('retains the M3 economy, politics and contract invariants', () => {
    const state = baseState();
    const currencyIndex = state.economy.accounts.findIndex((account) =>
      account.kind === 'settlement' && account.resourceId === 'shinobi-m3:resource-currency');
    const accounts = state.economy.accounts.map((account, index) => index === currencyIndex
      ? { ...account, balance: account.balance + 1 }
      : account);
    expect(parse(mutate(state, { economy: { ...state.economy, accounts } })).success).toBe(false);

    const offices = state.politics.offices.map((office) => ({ ...office, holderId: state.characters[1]!.characterId }));
    expect(parse(mutate(state, { politics: { ...state.politics, offices } })).success).toBe(false);

    const memberships = state.politics.memberships.map((membership) => ({ ...membership, status: 'inactive' as const }));
    expect(parse(mutate(state, { politics: { ...state.politics, memberships } })).success).toBe(false);

    expect(parse(mutate(state, { origin: `migrated:${'d'.repeat(64)}` })).success).toBe(false);
  });

  it('does not widen the frozen M2/M3 validators', () => {
    const m3 = createM3World({ seed: 'm4-state-frozen-m3' });
    expect(m3WorldStateSchema.safeParse(m3).success).toBe(true);
    expect(parse(upgradeToM4(m3)).success).toBe(true);

    const combatDeath = {
      ...m3,
      characters: m3.characters.map((character, index) => index === 0
        ? { ...character, deathCause: 'combat' as const }
        : character),
    };
    expect(m3WorldStateSchema.safeParse(combatDeath).success).toBe(false);

    const m4Marker = upgradeToM4(m3).events.at(-1)!;
    expect(m3WorldStateSchema.safeParse({
      ...m3,
      events: [...m3.events, m4Marker],
      eventSequence: m3.eventSequence + 1,
    }).success).toBe(false);
  });

  it('rejects generated combat.command provinces that do not match the pinned office map', () => {
    const state = baseState();
    const officeId = 'shinobi-m3:office-authority-s1';
    const mapped = OFFICE_PROVINCES[officeId]!;
    fc.assert(fc.property(
      fc.constantFrom(
        'shinobi-m1:location-hidden-leaf',
        'shinobi-m1:location-river-crossing',
        'shinobi-m1:location-training-ground',
        'shinobi-m3:province-p4',
        'shinobi-m3:province-p5',
        'shinobi-m3:province-p6',
        'shinobi-m3:province-p7',
        'shinobi-m3:province-p8',
      ),
      (provinceId) => {
        expect(parse(withDelegation(state, [`combat.command:${provinceId}`])).success)
          .toBe(provinceId === mapped);
      },
    ), { seed: 20261205, numRuns: 8 });
  });

  it('rejects generated out-of-range health values', () => {
    const state = baseState();
    fc.assert(fc.property(
      fc.oneof(fc.integer({ min: -1, max: -1 }), fc.integer({ min: 1_001, max: 2_000 })),
      (value) => {
        expect(parse(setHealth(state, 0, { ...openHealth(state, 0), vitality: value })).success).toBe(false);
        expect(parse(setHealth(state, 0, { ...openHealth(state, 0), energy: value })).success).toBe(false);
      },
    ), { seed: 20261205, numRuns: 40 });
  });

  it('ties a retained v4 death event to the recorded death cause across generated causes', () => {
    const state = withDeceased(baseState(), 1);
    const characterId = state.characters[1]!.characterId;
    fc.assert(fc.property(
      fc.constantFrom('age' as const, 'combat' as const),
      fc.constantFrom('age' as const, 'combat' as const),
      (eventCause, recordCause) => {
        const withEvent = appendEvents(state, [v4Death(state, characterId, eventCause)]);
        const withRecordCause = mutate(withEvent, {
          characters: withEvent.characters.map((character, index) =>
            index === 1 ? { ...character, deathCause: recordCause } : character),
        });
        expect(parse(withRecordCause).success).toBe(eventCause === recordCause);
      },
    ), { seed: 20261205, numRuns: 8 });
  });
});
