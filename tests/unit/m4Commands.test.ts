import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { commandFingerprint, commandSchema, m3CommandSchema } from '../../src/simulation/core/commands';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import {
  M4_COMBAT_ACTION_IDS,
  M4_MAX_COMBAT_ORDERS,
  M4_MAX_COMMAND_RESULT_EVENTS,
  M4_MAX_TEAM_SIZE,
  M4_ONLY_REJECTION_CODES,
  M4_REJECTION_CODES,
  attemptEscapeCommandSchema,
  m4CommandResultSchema,
  m4CommandSchema,
  m4CombatOrderRuleSchema,
  releaseCaptiveCommandSchema,
  startCombatCommandSchema,
  type M4AppliedCommandResult,
  type M4CommandResult,
  type M4DuplicateCommandResult,
  type M4InterruptedCommandResult,
  type M4PublicCommand,
  type M4RejectedCommandResult,
} from '../../src/simulation/core/m4Commands';

type Json = Record<string, unknown>;

const envelope = { commandId: 'm4-command-1', actorId: 'player_001', expectedRevision: 0 };
const setFocusFingerprint = 'sha256:a84058e2267bbeda1dd9ed78b9061b9ef0bb3c3bd413eb9700ac56859b0e5b85';
const focusedSetFocusFingerprint = 'sha256:be76f9ba54524e98fa35e1aa13146c99824bfd639ddeb3c652bbebb4a1dfca43';

const guardFallback = {
  condition: { kind: 'always' },
  actionId: 'guard',
  techniqueId: null,
};

function startCombatPayload(overrides: Json = {}): Json {
  return {
    arenaId: 'shinobi-m4:arena-p1',
    mode: 'hostile',
    objective: { kind: 'defeat' },
    allyIds: ['player_001'],
    opponentIds: ['enemy_001'],
    ordersByCharacterId: { player_001: [guardFallback] },
    interruptionPolicy: 'none',
    ...overrides,
  };
}

function startCombat(overrides: Json = {}): Json {
  return { ...envelope, kind: 'start_combat', payload: startCombatPayload(), ...overrides };
}

function attemptEscape(overrides: Json = {}): Json {
  return {
    commandId: 'm4-escape-1',
    actorId: 'captive_001',
    expectedRevision: 3,
    kind: 'attempt_escape',
    payload: { captiveCharacterId: 'captive_001' },
    ...overrides,
  };
}

function releaseCaptive(overrides: Json = {}): Json {
  return {
    commandId: 'm4-release-1',
    actorId: 'player_001',
    expectedRevision: 3,
    kind: 'release_captive',
    payload: { captiveCharacterId: 'captive_001' },
    ...overrides,
  };
}

function setDelegation(permissions: string[]): Json {
  return {
    ...envelope,
    kind: 'set_delegation',
    payload: {
      actingCharacterId: 'character_001',
      officeId: 'office_001',
      delegateId: 'character_002',
      permissions,
      expiresMonthIndex: 5,
    },
  };
}

const resultEvent: Json = {
  eventFormatVersion: 4,
  id: 'evt_000004',
  monthIndex: 0,
  sequence: 2,
  participants: [{ kind: 'character', id: 'character_a' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'health_monthly',
  commandExecutionId: 'm4-command-1',
  type: 'injury_recovered',
  payload: { characterId: 'character_a', changes: [{ area: 'head', remainingRecoveryMonths: 0 }] },
};

const deathEvent: Json = {
  eventFormatVersion: 4,
  id: 'evt_000002',
  monthIndex: 0,
  sequence: 2,
  participants: [{ kind: 'character', id: 'character_a' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'm4-command-1',
  type: 'character_died',
  payload: {
    characterId: 'character_a',
    deathMonthIndex: 0,
    cause: 'combat',
    cancelledGoalIds: [],
    endedActivityIds: [],
    wasFocused: true,
  },
};

const markerEvent: Json = {
  eventFormatVersion: 4,
  id: 'evt_000003',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_000000000001',
    sourceEngineVersion: '0.5.0',
    sourceSchemaVersion: 5,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: 'a'.repeat(64),
    targetEngineVersion: '0.6.0',
    targetSchemaVersion: 6,
    targetOrigin: 'new',
    targetContentVersion: 'shinobi-m4@1.0.0',
    targetContentHash: `sha256:${'b'.repeat(64)}`,
    migrationId: 'c'.repeat(64),
  },
};

const resultFixtures: Json[] = [
  { status: 'applied', commandId: 'm4-command-1', revision: 2, duplicate: false, events: [] },
  { status: 'duplicate', commandId: 'm4-command-1', revision: 2, duplicate: true },
  { status: 'rejected', commandId: 'm4-command-1', revision: 2, code: 'INVALID_STATE', message: 'state' },
  {
    status: 'interrupted', commandId: 'm4-command-1', revision: 2, duplicate: false, events: [deathEvent],
    pauseReason: 'CONTROLLED_CHARACTER_DIED', eventId: 'evt_000002',
  },
];

const resultKeysByStatus: Record<string, string[]> = {
  applied: ['status', 'commandId', 'revision', 'duplicate', 'events'],
  duplicate: ['status', 'commandId', 'revision', 'duplicate'],
  rejected: ['status', 'commandId', 'revision', 'code', 'message'],
  interrupted: ['status', 'commandId', 'revision', 'duplicate', 'events', 'pauseReason', 'eventId'],
};

function resultKeys(result: Json): string[] {
  return resultKeysByStatus[result.status as string]!;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// Compile-time drift guard. If the runtime schema gains, drops or renames a
// field on any branch, one of these stops typechecking.
const resultKeyGuard: [
  Equal<keyof M4AppliedCommandResult, 'status' | 'commandId' | 'revision' | 'duplicate' | 'events'>,
  Equal<keyof M4DuplicateCommandResult, 'status' | 'commandId' | 'revision' | 'duplicate'>,
  Equal<keyof M4RejectedCommandResult, 'status' | 'commandId' | 'revision' | 'code' | 'message'>,
  Equal<
    keyof M4InterruptedCommandResult,
    'status' | 'commandId' | 'revision' | 'duplicate' | 'events' | 'pauseReason' | 'eventId'
  >,
  Equal<M4CommandResult['status'], 'applied' | 'duplicate' | 'rejected' | 'interrupted'>,
] = [true, true, true, true, true];

const m3Commands: Json[] = [
  { ...envelope, kind: 'start_travel', payload: { actingCharacterId: 'character_001', contractId: 'contract_001' } },
  { ...envelope, kind: 'create_contract', payload: {
    actingCharacterId: 'character_001', issuerAccountId: 'account_001',
    objective: { kind: 'reach_province', targetProvinceId: 'province_001' },
    deadlineMonthIndex: 12, rewardResourceId: 'shinobi-m3:resource-food', rewardQuantity: 5,
  } },
  { ...envelope, kind: 'create_contract', payload: {
    actingCharacterId: 'character_001', issuerAccountId: 'account_001',
    objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 5, destinationAccountId: 'account_002' },
    deadlineMonthIndex: 12, rewardResourceId: 'shinobi-m3:resource-currency', rewardQuantity: 2,
  } },
  { ...envelope, kind: 'accept_contract', payload: { actingCharacterId: 'character_001', contractId: 'contract_001' } },
  { ...envelope, kind: 'transfer_resources', payload: {
    actingCharacterId: 'character_001', sourceAccountId: 'account_001', destinationAccountId: 'account_002',
    resourceId: 'shinobi-m3:resource-food', quantity: 5,
  } },
  { ...envelope, kind: 'transfer_resources', payload: {
    actingCharacterId: 'character_001', sourceAccountId: 'account_001', destinationAccountId: 'account_002',
    resourceId: 'shinobi-m3:resource-food', quantity: 5, contractId: 'contract_001', deliveryId: 'delivery_001',
  } },
  { ...envelope, kind: 'cancel_contract', payload: { actingCharacterId: 'character_001', contractId: 'contract_001' } },
  setDelegation(['account.spend:shinobi-m3:settlement-s1']),
  { ...envelope, kind: 'revoke_delegation', payload: { actingCharacterId: 'character_001', delegationId: 'delegation_001' } },
];

describe('M4 public command schemas', () => {
  it('accepts every frozen M3 public command shape unchanged', () => {
    for (const command of m3Commands) {
      const m4 = m4CommandSchema.safeParse(command);
      const m3 = m3CommandSchema.safeParse(command);
      expect(m3.success).toBe(true);
      expect(m4.success).toBe(true);
      expect(m4.success && m4.data).toEqual(m3.success && m3.data);
    }
  });

  it('widens only the delegation permission union for M4', () => {
    const combatOnly = setDelegation(['combat.command:shinobi-m3:province-p1']);
    const m4Only = setDelegation([
      'account.spend:shinobi-m3:settlement-s1',
      'combat.command:shinobi-m3:province-p1',
    ]);
    expect(m4CommandSchema.safeParse(combatOnly).success).toBe(true);
    expect(m4CommandSchema.safeParse(m4Only).success).toBe(true);
    expect(m3CommandSchema.safeParse(combatOnly).success).toBe(false);
    expect(m3CommandSchema.safeParse(m4Only).success).toBe(false);

    expect(m4CommandSchema.safeParse(setDelegation([
      'account.spend:shinobi-m3:settlement-s1',
      'combat.command:shinobi-m3:province-p1',
      'contract.issue:shinobi-m3:settlement-s1',
    ])).success).toBe(false);
    expect(m4CommandSchema.safeParse(setDelegation([
      'combat.command:shinobi-m3:province-p1',
      'account.spend:shinobi-m3:settlement-s1',
    ])).success).toBe(false);
    expect(m4CommandSchema.safeParse(setDelegation([
      'account.spend:shinobi-m3:settlement-s1',
      'account.spend:shinobi-m3:settlement-s1',
    ])).success).toBe(false);
    expect(m4CommandSchema.safeParse(setDelegation(['trade.route:shinobi-m3:province-p1'])).success).toBe(false);
  });

  it('accepts exact start_combat forms for every objective, mode and team size', () => {
    const squad = startCombat({ payload: startCombatPayload({
      allyIds: ['character_001', 'character_002', 'player_001'],
      opponentIds: ['enemy_001', 'enemy_002', 'enemy_003'],
      ordersByCharacterId: {
        character_002: [{ condition: { kind: 'energy_below', thresholdBP: 5000 }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic' }, guardFallback],
        player_001: [{ condition: { kind: 'vitality_below', thresholdBP: 0 }, actionId: 'feint', techniqueId: null }, guardFallback],
      },
    }) });
    const cases: Json[] = [
      startCombat(),
      squad,
      startCombat({ payload: startCombatPayload({ mode: 'sparring' }) }),
      startCombat({ payload: startCombatPayload({ objective: { kind: 'escape', characterId: 'player_001' } }) }),
      startCombat({ payload: startCombatPayload({ objective: { kind: 'capture', characterId: 'enemy_001' } }) }),
      startCombat({ payload: startCombatPayload({ objective: { kind: 'protect', characterId: 'player_001' } }) }),
      startCombat({ payload: startCombatPayload({
        ordersByCharacterId: {},
        interruptionPolicy: 'important-events',
      }) }),
      startCombat({ payload: startCombatPayload({
        ordersByCharacterId: { player_001: [
          { condition: { kind: 'energy_below', thresholdBP: 10_000 }, actionId: 'advance', techniqueId: null },
          { condition: { kind: 'vitality_below', thresholdBP: 0 }, actionId: 'assist', techniqueId: null },
          { condition: { kind: 'ally_incapacitated' }, actionId: 'restrain', techniqueId: null },
          { condition: { kind: 'target_exposed' }, actionId: 'finish', techniqueId: null },
          { condition: { kind: 'exit_open' }, actionId: 'retreat', techniqueId: null },
          { condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic' },
          { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
          guardFallback,
        ] },
      }) }),
    ];
    for (const command of cases) {
      expect(m4CommandSchema.safeParse(command).success).toBe(true);
      expect(m4CommandSchema.parse(command)).toEqual(command);
    }
  });

  it('rejects malformed start_combat envelopes, teams and objectives', () => {
    const reject = (command: Json) => expect(startCombatCommandSchema.safeParse(command).success).toBe(false);

    reject(startCombat({ extra: true }));
    reject({ ...startCombat(), payload: undefined });
    reject({ ...startCombat(), expectedRevision: -1 });
    reject({ ...startCombat(), expectedRevision: 1.5 });
    expect(startCombatCommandSchema.safeParse({ ...startCombat(), payload: startCombatPayload({ extra: true }) }).success)
      .toBe(false);

    const maxTeam = Array.from({ length: M4_MAX_TEAM_SIZE }, (_, index) => `character_00${index + 1}`);

    reject(startCombat({ payload: startCombatPayload({ allyIds: [] }) }));
    reject(startCombat({ payload: startCombatPayload({ allyIds: ['player_001', 'player_001'] }) }));
    reject(startCombat({ payload: startCombatPayload({ allyIds: ['player_001', 'character_001'] }) }));
    reject(startCombat({ payload: startCombatPayload({ allyIds: [...maxTeam, 'player_001'] }) }));
    reject(startCombat({ payload: startCombatPayload({ opponentIds: [] }) }));
    reject(startCombat({ payload: startCombatPayload({
      opponentIds: ['enemy_001', 'enemy_002', 'enemy_003', 'enemy_004'],
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      allyIds: ['character_001', 'player_001'],
      opponentIds: ['character_001'],
    }) }));
    reject(startCombat({ payload: startCombatPayload({ allyIds: ['character_001'] }) }));

    reject(startCombat({ payload: startCombatPayload({ objective: { kind: 'defeat', characterId: 'enemy_001' } }) }));
    reject(startCombat({ payload: startCombatPayload({ objective: { kind: 'capture' } }) }));
    reject(startCombat({ payload: startCombatPayload({ objective: { kind: 'capture', characterId: 'player_001' } }) }));
    reject(startCombat({ payload: startCombatPayload({ objective: { kind: 'escape', characterId: 'enemy_001' } }) }));
    reject(startCombat({ payload: startCombatPayload({ objective: { kind: 'protect', characterId: 'enemy_001' } }) }));
    reject(startCombat({ payload: startCombatPayload({ objective: { kind: 'destroy' } }) }));
    reject(startCombat({ payload: startCombatPayload({ mode: 'sparring', objective: { kind: 'capture', characterId: 'enemy_001' } }) }));
    reject(startCombat({ payload: startCombatPayload({ mode: 'duel' }) }));
    reject(startCombat({ payload: startCombatPayload({ interruptionPolicy: 'always' }) }));

    reject(startCombat({ payload: startCombatPayload({ ordersByCharacterId: { enemy_001: [guardFallback] } }) }));
    reject(startCombat({ payload: startCombatPayload({ ordersByCharacterId: { player_001: [] } }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: Array.from({ length: M4_MAX_COMBAT_ORDERS + 1 }, () => guardFallback) },
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, condition: { kind: 'energy_below', thresholdBP: 100 }, actionId: 'guard' }] },
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, actionId: 'strike' }] },
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, targetId: 'enemy_001' }] },
    }) }));
    for (const actionId of M4_COMBAT_ACTION_IDS) {
      expect(startCombatCommandSchema.safeParse(startCombat({
        payload: startCombatPayload({
          ordersByCharacterId: { player_001: [
            {
              condition: { kind: 'always' },
              actionId,
              techniqueId: actionId === 'strike' ? 'shinobi-m4:technique-basic' : null,
            },
            guardFallback,
          ] },
        }),
      })).success).toBe(true);
    }

    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, actionId: 'cast_spell' }] },
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, condition: { kind: 'always', thresholdBP: 1 } }] },
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, condition: { kind: 'enemy_weak' } }] },
    }) }));
    reject(startCombat({ payload: startCombatPayload({
      ordersByCharacterId: { player_001: [{ ...guardFallback, extraRuleField: true }] },
    }) }));
  });

  it('shares the target-free CombatOrderRule shape with strike-only techniques', () => {
    const rule = (overrides: Json): Json => ({
      condition: { kind: 'always' }, actionId: 'guard', techniqueId: null, ...overrides,
    });
    const withRules = (rules: Json[]) => startCombat({
      payload: startCombatPayload({ ordersByCharacterId: { player_001: [...rules, guardFallback] } }),
    });

    for (const actionId of M4_COMBAT_ACTION_IDS) {
      const draft = rule({
        actionId,
        techniqueId: actionId === 'strike' ? 'shinobi-m4:technique-basic' : null,
      });
      expect(m4CombatOrderRuleSchema.safeParse(draft).success).toBe(true);
      expect(startCombatCommandSchema.safeParse(withRules([draft])).success).toBe(true);
    }

    expect(m4CombatOrderRuleSchema.safeParse({ ...rule({}), targetId: 'enemy_001' }).success).toBe(false);
    expect(startCombatCommandSchema.safeParse(withRules([rule({ targetId: 'enemy_001' })])).success).toBe(false);

    expect(m4CombatOrderRuleSchema.safeParse(rule({ actionId: 'strike', techniqueId: null })).success).toBe(false);
    expect(startCombatCommandSchema.safeParse(withRules([rule({ actionId: 'strike', techniqueId: null })])).success)
      .toBe(false);
    expect(m4CombatOrderRuleSchema.safeParse(rule({ actionId: 'strike', techniqueId: '' })).success).toBe(false);

    for (const actionId of M4_COMBAT_ACTION_IDS) {
      if (actionId === 'strike') continue;
      expect(m4CombatOrderRuleSchema.safeParse(
        rule({ actionId, techniqueId: 'shinobi-m4:technique-basic' }),
      ).success).toBe(false);
    }
  });

  it('generates target-free rules that reject techniques on non-strike actions', () => {
    fc.assert(fc.property(
      fc.constantFrom(...M4_COMBAT_ACTION_IDS),
      fc.stringMatching(/^[a-z][a-z0-9:_-]{0,63}$/),
      (actionId, techniqueId) => {
        const draft = { condition: { kind: 'always' }, actionId, techniqueId };
        expect(m4CombatOrderRuleSchema.safeParse(draft).success).toBe(actionId === 'strike');
        expect(m4CombatOrderRuleSchema.safeParse({ ...draft, targetId: 'enemy_001' }).success).toBe(false);
      },
    ), { seed: 20261205, numRuns: 32 });
  });

  it('rejects out-of-range order thresholds', () => {
    const withThreshold = (kind: 'energy_below' | 'vitality_below', thresholdBP: number) => startCombat({
      payload: startCombatPayload({
        ordersByCharacterId: { player_001: [
          { condition: { kind, thresholdBP }, actionId: 'guard', techniqueId: null },
          guardFallback,
        ] },
      }),
    });
    for (const kind of ['energy_below', 'vitality_below'] as const) {
      for (const thresholdBP of [-1, 10_001, 1.5, Number.MAX_SAFE_INTEGER]) {
        expect(startCombatCommandSchema.safeParse(withThreshold(kind, thresholdBP)).success).toBe(false);
      }
    }
  });

  it('accepts malformed-free attempt_escape and release_captive only', () => {
    expect(m4CommandSchema.safeParse(attemptEscape()).success).toBe(true);
    expect(m4CommandSchema.safeParse(releaseCaptive()).success).toBe(true);
    expect(m4CommandSchema.parse(attemptEscape())).toEqual(attemptEscape());

    expect(attemptEscapeCommandSchema.safeParse(attemptEscape({ extra: true })).success).toBe(false);
    expect(attemptEscapeCommandSchema.safeParse(attemptEscape({ payload: { captiveCharacterId: 'captive_001', extra: 1 } })).success)
      .toBe(false);
    expect(attemptEscapeCommandSchema.safeParse(attemptEscape({ payload: {} })).success).toBe(false);
    expect(attemptEscapeCommandSchema.safeParse(attemptEscape({ actorId: 'player_001' })).success).toBe(false);
    expect(attemptEscapeCommandSchema.safeParse(attemptEscape({ payload: { captiveCharacterId: 'Captive_001' } })).success)
      .toBe(false);

    expect(releaseCaptiveCommandSchema.safeParse(releaseCaptive({ payload: null })).success).toBe(false);
    expect(releaseCaptiveCommandSchema.safeParse(releaseCaptive({ payload: { captiveCharacterId: 'captive_001', extra: 1 } })).success)
      .toBe(false);
    expect(releaseCaptiveCommandSchema.safeParse(releaseCaptive({ extra: true })).success).toBe(false);
  });

  it('does not widen the frozen M2 or M3 command unions', () => {
    expect(m3CommandSchema.safeParse(startCombat()).success).toBe(false);
    expect(m3CommandSchema.safeParse(attemptEscape()).success).toBe(false);
    expect(m3CommandSchema.safeParse(releaseCaptive()).success).toBe(false);
    expect(commandSchema.safeParse(startCombat()).success).toBe(false);
    expect(commandSchema.safeParse(attemptEscape()).success).toBe(false);
    expect(commandSchema.safeParse(releaseCaptive()).success).toBe(false);
  });

  it('keeps the frozen M2 set_focus schema and fingerprint intact', () => {
    const command = commandSchema.parse({
      commandId: 'm3-focus-1', actorId: 'controller_001', expectedRevision: 4,
      kind: 'set_focus', payload: { characterId: null },
    });
    expect(commandFingerprint(command)).toBe(setFocusFingerprint);
    expect(commandFingerprint({ ...command, expectedRevision: 97 })).toBe(setFocusFingerprint);
    expect(commandFingerprint(command)).toBe(hashCanonical({
      actorId: command.actorId, kind: command.kind, payload: command.payload,
    }));

    const focused = commandSchema.parse({
      commandId: 'm3-focus-2', actorId: 'controller_001', expectedRevision: 4,
      kind: 'set_focus', payload: { characterId: 'character_001' },
    });
    expect(commandFingerprint(focused)).toBe(focusedSetFocusFingerprint);
    expect(commandSchema.safeParse({ ...focused, payload: { characterId: 'character_001', extra: 1 } }).success).toBe(false);
  });

  it('defines the strict M4 command result union and M4-only rejection literals', () => {
    expect(M4_ONLY_REJECTION_CODES).toEqual(['INVALID_STATE']);
    const results = resultFixtures.map((fixture) => m4CommandResultSchema.parse(fixture));
    expect(results.map((result) => result.status)).toEqual(['applied', 'duplicate', 'rejected', 'interrupted']);

    const typed: M4CommandResult = results[0]!;
    if (typed.status !== 'applied') throw new Error('expected an applied result');
    expect(typed.duplicate).toBe(false);
    const duplicate = results[1]!;
    if (duplicate.status !== 'duplicate') throw new Error('expected a duplicate result');
    expect(duplicate.duplicate).toBe(true);
    const rejected = results[2]!;
    if (rejected.status !== 'rejected') throw new Error('expected a rejected result');
    expect(rejected.code).toBe('INVALID_STATE');
    const interrupted = results[3]!;
    if (interrupted.status !== 'interrupted') throw new Error('expected an interrupted result');
    expect(interrupted.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
  });

  it('parses exactly the four strict M4 command result forms', () => {
    for (const result of resultFixtures) {
      const parsed = m4CommandResultSchema.safeParse(result);
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data).toEqual(result);
      expect(Object.keys(m4CommandResultSchema.parse(result)).sort()).toEqual([...resultKeys(result)].sort());
    }
    const typed: M4CommandResult = m4CommandResultSchema.parse(resultFixtures[0]!);
    expect(typed).toEqual(resultFixtures[0]);
  });

  it('rejects extra fields and wrong literal values on every M4 command result branch', () => {
    fc.assert(fc.property(fc.stringMatching(/^[a-z]{1,10}$/), (extra) => {
      for (const result of resultFixtures) {
        if (resultKeys(result).includes(extra)) continue;
        expect(m4CommandResultSchema.safeParse({ ...result, [extra]: true }).success).toBe(false);
      }
    }), { seed: 20261205, numRuns: 32 });

    for (const unexpected of ['events', 'monthsAdvanced', 'monthsCompleted', 'monthsRequested']) {
      expect(m4CommandResultSchema.safeParse({ ...resultFixtures[1]!, [unexpected]: [] }).success).toBe(false);
      expect(m4CommandResultSchema.safeParse({ ...resultFixtures[2]!, [unexpected]: [] }).success).toBe(false);
    }

    const applied = resultFixtures[0]!;
    expect(m4CommandResultSchema.safeParse({ ...applied, duplicate: true }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...applied, revision: -1 }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...applied, revision: 1.5 }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...applied, commandId: '' }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[1]!, duplicate: false }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[2]!, code: 'COMBAT_LOST' }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, pauseReason: 'NPC_DIED' }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, duplicate: true }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, eventId: 'not-an-event' }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ status: 'cancelled', commandId: 'm4-command-1', revision: 2 }).success)
      .toBe(false);
  });

  it('rejects every missing M4 command result field and accepts keys absent from that branch', () => {
    const allKeys = [...new Set(resultFixtures.flatMap((result) => resultKeys(result)))];
    fc.assert(fc.property(fc.constantFrom(...allKeys), (field) => {
      for (const result of resultFixtures) {
        const candidate = { ...result };
        delete candidate[field];
        expect(m4CommandResultSchema.safeParse(candidate).success).toBe(!resultKeys(result).includes(field));
      }
    }), { seed: 20261205, numRuns: allKeys.length, examples: [['status'], ['events']] });
  });

  it('accepts exact non-empty applied and interrupted event arrays and rejects malformed events', () => {
    const applied = { ...resultFixtures[0]!, events: [resultEvent] };
    const interrupted = { ...resultFixtures[3]!, events: [deathEvent], eventId: 'evt_000002' };
    for (const result of [applied, interrupted]) {
      const parsed = m4CommandResultSchema.safeParse(result);
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data).toEqual(result);
    }

    const malformedEvents: Json[] = [
      { ...resultEvent, sequence: 0 },
      { ...resultEvent, eventFormatVersion: 3 },
      { ...resultEvent, payload: { characterId: 'character_a', changes: [] } },
      { ...resultEvent, participants: [{ kind: 'character', id: 'character_b' }] },
    ];
    for (const event of malformedEvents) {
      expect(m4CommandResultSchema.safeParse({ ...resultFixtures[0]!, events: [event] }).success).toBe(false);
    }

    const malformedDeaths: Json[] = [
      { ...deathEvent, sequence: 0 },
      { ...deathEvent, payload: { ...deathEvent.payload as Json, cause: 'plague' } },
      { ...deathEvent, participants: [{ kind: 'character', id: 'character_b' }] },
      { ...deathEvent, payload: { ...deathEvent.payload as Json, deathMonthIndex: 1 } },
    ];
    for (const event of malformedDeaths) {
      expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, events: [event] }).success).toBe(false);
    }
  });

  it('rejects events on duplicate and rejected results explicitly', () => {
    for (const result of [resultFixtures[1]!, resultFixtures[2]!]) {
      expect(m4CommandResultSchema.safeParse({ ...result, events: [] }).success).toBe(false);
      expect(m4CommandResultSchema.safeParse({ ...result, events: [resultEvent] }).success).toBe(false);
    }
  });

  it('accepts both interruption pause reasons explicitly', () => {
    for (const pauseReason of ['CONTROLLED_CHARACTER_DIED', 'FOCUSED_CHARACTER_DIED']) {
      const result = { ...resultFixtures[3]!, pauseReason };
      expect(m4CommandResultSchema.safeParse(result).success).toBe(true);
      expect(m4CommandResultSchema.parse(result)).toEqual(result);
    }
  });

  it('accepts an interrupted result whose eventId names its character_died event', () => {
    const result = { ...resultFixtures[3]!, events: [deathEvent], eventId: deathEvent.id };
    const parsed = m4CommandResultSchema.safeParse(result);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual(result);
    expect(parsed.success && parsed.data.status).toBe('interrupted');
  });

  it('rejects an interrupted result whose eventId does not name exactly one character_died event', () => {
    const base = resultFixtures[3]!;
    const injury = { ...resultEvent, id: 'evt_000004' };

    expect(m4CommandResultSchema.safeParse({ ...base, events: [injury], eventId: injury.id }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...base, events: [deathEvent], eventId: 'evt_999999' }).success).toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...base, events: [deathEvent, injury], eventId: injury.id }).success)
      .toBe(false);

    const duplicateDeath = { ...deathEvent, sequence: 3 };
    expect(m4CommandResultSchema.safeParse({
      ...base, events: [deathEvent, duplicateDeath], eventId: deathEvent.id,
    }).success).toBe(false);
  });

  it('generates rejection for interrupted eventIds absent from the events array', () => {
    fc.assert(fc.property(
      fc.constantFrom('CONTROLLED_CHARACTER_DIED', 'FOCUSED_CHARACTER_DIED'),
      fc.stringMatching(/^evt_[0-9a-z]{6,32}$/),
      (pauseReason, eventId) => {
        fc.pre(eventId !== deathEvent.id);
        expect(m4CommandResultSchema.safeParse({
          ...resultFixtures[3]!, pauseReason, eventId, events: [deathEvent],
        }).success).toBe(false);
      },
    ), { seed: 20261205, numRuns: 32 });
  });

  it('rejects the world_upgraded marker inside command result events', () => {
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[0]!, events: [resultEvent, markerEvent] }).success)
      .toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, events: [deathEvent, markerEvent] }).success)
      .toBe(false);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, events: [markerEvent], eventId: markerEvent.id })
      .success).toBe(false);
  });

  it('bounds command result events by the 266 start_combat cascade cap', () => {
    expect(M4_MAX_COMMAND_RESULT_EVENTS).toBe(266);
    const atCap = Array.from({ length: M4_MAX_COMMAND_RESULT_EVENTS }, () => resultEvent);
    const overCap = [...atCap, resultEvent];

    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[0]!, events: atCap }).success).toBe(true);
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[0]!, events: overCap }).success).toBe(false);

    const interruptedAtCap = { ...resultFixtures[3]!, events: [deathEvent, ...atCap.slice(1)] };
    expect(interruptedAtCap.events).toHaveLength(M4_MAX_COMMAND_RESULT_EVENTS);
    expect(m4CommandResultSchema.safeParse(interruptedAtCap).success).toBe(true);
    expect(m4CommandResultSchema.safeParse({
      ...resultFixtures[3]!, events: [deathEvent, ...atCap],
    }).success).toBe(false);
  });

  it('attributes every returned command event to the result commandId', () => {
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[0]!, events: [resultEvent] }).success).toBe(true);
    const foreign = { ...resultEvent, commandExecutionId: 'm4-command-2' };
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[0]!, events: [foreign] }).success).toBe(false);
    const foreignDeath = { ...deathEvent, commandExecutionId: 'm4-command-2' };
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[3]!, events: [foreignDeath] }).success).toBe(false);
  });

  it('generates rejection for command events from another execution', () => {
    fc.assert(fc.property(
      fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,159}$/),
      (otherCommandId) => {
        fc.pre(otherCommandId !== 'm4-command-1');
        expect(m4CommandResultSchema.safeParse({
          ...resultFixtures[0]!, events: [{ ...resultEvent, commandExecutionId: otherCommandId }],
        }).success).toBe(false);
      },
    ), { seed: 20261205, numRuns: 32 });
  });

  it('rejects every missing required field for each result variant exhaustively', () => {
    for (const result of resultFixtures) {
      for (const field of resultKeys(result)) {
        const candidate = { ...result };
        delete candidate[field];
        expect([result.status, field, m4CommandResultSchema.safeParse(candidate).success])
          .toEqual([result.status, field, false]);
      }
    }
  });

  it('keeps the exported result types pinned to the runtime schema', () => {
    expect(resultKeyGuard).toEqual([true, true, true, true, true]);
    // @ts-expect-error -- the union has exactly four statuses
    const unknownStatus: M4CommandResult['status'] = 'cancelled';
    expect(unknownStatus).toBe('cancelled');
  });

  it('accepts only known M4 rejection codes, including the M4-only literal', () => {
    expect(new Set(M4_REJECTION_CODES).size).toBe(M4_REJECTION_CODES.length);
    for (const code of ['INVALID_STATE', 'OFFICE_PERMISSION_DENIED', 'MONTH_EVENT_BUDGET_EXCEEDED', 'DELIVERY_EXCEEDS_REMAINING']) {
      expect(M4_REJECTION_CODES).toContain(code);
    }
    for (const code of M4_REJECTION_CODES) {
      expect(m4CommandResultSchema.safeParse({ ...resultFixtures[2]!, code }).success).toBe(true);
    }
    expect(m4CommandResultSchema.safeParse({ ...resultFixtures[2]!, code: 'NOT_A_REJECTION_CODE' }).success).toBe(false);
  });

  it('rejects start_combat without interruptionPolicy and empty M4 permissions', () => {
    fc.assert(fc.property(fc.constantFrom('none', 'important-events'), (interruptionPolicy) => {
      expect(startCombatCommandSchema.safeParse(startCombat({
        payload: startCombatPayload({ interruptionPolicy }),
      })).success).toBe(true);
    }), { seed: 20261205, numRuns: 2, examples: [['none'], ['important-events']] });

    const payload = startCombatPayload();
    delete payload.interruptionPolicy;
    expect(m4CommandSchema.safeParse({ ...envelope, kind: 'start_combat', payload }).success).toBe(false);
    expect(m4CommandSchema.safeParse(setDelegation([])).success).toBe(false);
  });

  it('exposes a typed M4 command union member', () => {
    const command: M4PublicCommand = m4CommandSchema.parse(startCombat());
    expect(command.kind).toBe('start_combat');
  });

  it('generates thresholds inside 0..10000 and rejects values outside it', () => {
    const withRoute = (kind: 'energy_below' | 'vitality_below', thresholdBP: number) => startCombat({
      payload: startCombatPayload({
        ordersByCharacterId: { player_001: [
          { condition: { kind, thresholdBP }, actionId: 'guard', techniqueId: null },
          guardFallback,
        ] },
      }),
    });
    fc.assert(fc.property(fc.integer({ min: 0, max: 10_000 }), (thresholdBP) => {
      for (const kind of ['energy_below', 'vitality_below'] as const) {
        expect(startCombatCommandSchema.safeParse(withRoute(kind, thresholdBP)).success).toBe(true);
      }
      const outside = thresholdBP % 2 === 0 ? -1 - thresholdBP : 10_001 + thresholdBP;
      expect(startCombatCommandSchema.safeParse(withRoute('energy_below', outside)).success).toBe(false);
    }), { seed: 20261205, numRuns: 64 });
  });

  it('accepts only stable-ID sorted team arrays across generated permutations', () => {
    fc.assert(fc.property(fc.boolean(), (reversed) => {
      const allyIds = reversed ? ['player_001', 'character_001'] : ['character_001', 'player_001'];
      const opponentIds = reversed ? ['enemy_002', 'enemy_001'] : ['enemy_001', 'enemy_002'];
      const command = startCombat({ payload: startCombatPayload({ allyIds, opponentIds }) });
      expect(startCombatCommandSchema.safeParse(command).success).toBe(!reversed);
    }), { seed: 20261205, numRuns: 20, examples: [[true], [false]] });

    for (const duplicate of [
      ['player_001', 'player_001'],
      ['character_001', 'character_001'],
      ['enemy_001', 'enemy_001'],
    ]) {
      const command = duplicate[0]!.startsWith('enemy')
        ? startCombat({ payload: startCombatPayload({ opponentIds: duplicate }) })
        : startCombat({ payload: startCombatPayload({ allyIds: duplicate }) });
      expect(startCombatCommandSchema.safeParse(command).success).toBe(false);
    }
  });

  it('accepts 1 through 8 orders ending in an unconditional guard fallback', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: M4_MAX_COMBAT_ORDERS }), (count) => {
      const rules: Json[] = Array.from({ length: count - 1 }, () => ({
        condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic',
      }));
      rules.push(guardFallback);
      const accepted = startCombat({ payload: startCombatPayload({ ordersByCharacterId: { player_001: rules } }) });
      expect(startCombatCommandSchema.safeParse(accepted).success).toBe(true);
      const tooMany = startCombat({ payload: startCombatPayload({
        ordersByCharacterId: { player_001: [
          ...Array.from({ length: M4_MAX_COMBAT_ORDERS }, () => ({
            condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic',
          })),
          guardFallback,
        ] },
      }) });
      expect(startCombatCommandSchema.safeParse(tooMany).success).toBe(false);
    }), { seed: 20261205, numRuns: 16, examples: [[1], [M4_MAX_COMBAT_ORDERS]] });
  });

  it('accepts exactly the sorted unique two-permission M4 delegation subsets', () => {
    const permissionPool = [
      'account.spend:shinobi-m3:settlement-s1',
      'combat.command:shinobi-m3:province-p1',
      'contract.issue:shinobi-m3:settlement-s1',
    ];
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: permissionPool.length - 1 }), { minLength: 2, maxLength: 2 }),
      ([first, second]) => {
        const sorted = [permissionPool[first]!, permissionPool[second]!].sort(compareStableIds);
        expect(m4CommandSchema.safeParse(setDelegation(sorted)).success).toBe(true);
        expect(m3CommandSchema.safeParse(setDelegation(sorted)).success)
          .toBe(sorted.every((permission) => !permission.startsWith('combat.command:')));
        expect(m4CommandSchema.safeParse(setDelegation([...sorted].reverse())).success).toBe(false);
      },
    ), { seed: 20261205, numRuns: 24 });
  });

  it('keeps M4 parsing in step with M3 for every M3-valid generated quantity', () => {
    const transfer = m3Commands[4]!;
    const transferPayload = transfer.payload as Json;
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 1_000_000_000 }),
      fc.integer({ min: 0, max: 500 }),
      (quantity, expectedRevision) => {
        const command = { ...transfer, expectedRevision, payload: { ...transferPayload, quantity } };
        expect(m4CommandSchema.safeParse(command).success).toBe(m3CommandSchema.safeParse(command).success);
      },
    ), { seed: 20261205, numRuns: 48 });
  });

  it('rejects unknown outer and payload fields for every new command kind', () => {
    const outerKeys = new Set(Object.keys(startCombat()));
    const payloadKeys = new Set(Object.keys(startCombatPayload()));
    fc.assert(fc.property(fc.stringMatching(/^[a-z]{1,8}$/), (extra) => {
      if (!outerKeys.has(extra)) {
        expect(m4CommandSchema.safeParse({ ...startCombat(), [extra]: true }).success).toBe(false);
        expect(m4CommandSchema.safeParse({ ...attemptEscape(), [extra]: true }).success).toBe(false);
        expect(m4CommandSchema.safeParse({ ...releaseCaptive(), [extra]: true }).success).toBe(false);
      }
      if (!payloadKeys.has(extra)) {
        expect(m4CommandSchema.safeParse(startCombat({
          payload: startCombatPayload({ [extra]: true }),
        })).success).toBe(false);
      }
    }), { seed: 20261205, numRuns: 32 });
  });
});
