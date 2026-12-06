import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { m3ArchiveEventSchema } from '../../src/simulation/core/types';
import { m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';
import { canonicalJson } from '../../src/simulation/core/hash';

const sha = 'a'.repeat(64);
const encounterId = 'encounter_000000000000';
const provinceId = 'shinobi-m3:province-p4';
const delegationParticipants = [
  { kind: 'character', id: 'character_a' },
  { kind: 'character', id: 'character_b' },
  { kind: 'delegation', id: 'delegation_a' },
  { kind: 'office', id: 'shinobi-m3:office-authority-s1' },
] as const;
const delegationParticipantCandidates = [
  ...delegationParticipants,
  { kind: 'clan', id: 'shinobi-m3:clan-s1-s3' },
] as const;

type V4Event = Record<string, unknown>;

function v4Event(overrides: V4Event): V4Event {
  return {
    eventFormatVersion: 4,
    id: 'evt_000002',
    monthIndex: 0,
    sequence: 2,
    participants: [{ kind: 'character', id: 'character_a' }],
    causalRefs: ['evt_000001'],
    visibility: 'objective',
    budgetClass: 'combat',
    commandExecutionId: 'cmd_00000001',
    ...overrides,
  };
}

function combatAction(overrides: V4Event): V4Event {
  return {
    actorId: 'character_a',
    targetId: 'character_c',
    actionId: 'strike',
    techniqueId: 'shinobi-m4:technique-basic',
    hit: true,
    damage: 100,
    energyAfter: 800,
    targetVitalityAfter: null,
    distanceAfter: null,
    ...overrides,
  };
}

function resolvedEvent(payloadOverrides: V4Event): V4Event {
  const payload: V4Event = {
    encounterId,
    roundCount: 1,
    outcome: 'stalemate',
    objectiveKind: 'defeat',
    objectiveCharacterId: null,
    escapedCharacterIds: [],
    capturedCharacterIds: [],
    deadCharacterIds: [],
    ...payloadOverrides,
  };
  const ids = new Set(['character_a', 'character_b', 'character_c']);
  for (const key of ['escapedCharacterIds', 'capturedCharacterIds', 'deadCharacterIds']) {
    for (const id of payload[key] as string[]) ids.add(id);
  }
  if (payload.objectiveCharacterId !== null) ids.add(payload.objectiveCharacterId as string);
  return v4Event({
    type: 'combat_encounter_resolved',
    participants: [...ids].sort().map((id) => ({ kind: 'character', id })),
    payload,
  });
}

function eventOfExactBytes(targetBytes: number): V4Event {
  const byteLength = (value: unknown): number => new TextEncoder().encode(canonicalJson(value)).byteLength;
  const participants = Array.from({ length: 32 }, (_, index) => ({
    kind: 'character',
    id: `character_${index.toString().padStart(2, '0')}_${'a'.repeat(30)}`,
  }));
  for (let causalCount = 64; causalCount >= 0; causalCount -= 1) {
    for (let goalCount = 64; goalCount >= 0; goalCount -= 1) {
      const goals = Array.from({ length: goalCount }, (_, index) => `goal_${index.toString(36).padStart(2, '0')}`);
      const candidate = v4Event({
        type: 'character_died',
        budgetClass: 'inherited_pipeline',
        participants,
        causalRefs: Array.from(
          { length: causalCount },
          (_, index) => `evt_${index.toString(36).padStart(6, '0')}${'b'.repeat(20)}`,
        ),
        payload: {
          characterId: participants[0]!.id, deathMonthIndex: 0, cause: 'age',
          cancelledGoalIds: goals, endedActivityIds: [], wasFocused: false,
        },
      });
      const rem = targetBytes - byteLength(candidate);
      const lastGoal = goals[goals.length - 1];
      if (lastGoal !== undefined && rem >= 0 && rem <= 64 - lastGoal.length) {
        goals[goals.length - 1] = lastGoal + 'g'.repeat(rem);
        if (byteLength(candidate) === targetBytes) return candidate;
      }
    }
  }
  throw new Error(`Cannot construct an event of exactly ${targetBytes} bytes`);
}
const upgradedEvent = {
  eventFormatVersion: 4,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_000000000000',
    sourceEngineVersion: '0.5.0',
    sourceSchemaVersion: 5,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: sha,
    targetEngineVersion: '0.6.0',
    targetSchemaVersion: 6,
    targetOrigin: 'new',
    targetContentVersion: 'shinobi-m4@1.0.0',
    targetContentHash: `sha256:${sha}`,
    migrationId: sha,
  },
} as const;

describe('M4 versioned event contract', () => {
  it('accepts the strict v4 upgrade marker while frozen M3 rejects it', () => {
    expect(m4ArchiveEventSchema.parse(upgradedEvent)).toEqual(upgradedEvent);
    expect(m3ArchiveEventSchema.safeParse(upgradedEvent).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({ ...upgradedEvent, unlisted: true }).success).toBe(false);
  });

  it('rejects every migration id that is not exactly 64 lowercase hex characters', () => {
    fc.assert(
      fc.property(fc.string().filter((value) => !/^[0-9a-f]{64}$/.test(value)), (migrationId) => {
        const candidate = {
          ...upgradedEvent,
          payload: { ...upgradedEvent.payload, migrationId },
        };
        expect(m4ArchiveEventSchema.safeParse(candidate).success).toBe(false);
      }),
      { seed: 20261205, numRuns: 100 },
    );
  });

  it('accepts strict v4 combat and health event variants, rejecting out-of-range fields', () => {
    const base = { eventFormatVersion: 4, id: 'evt_000002', monthIndex: 0, sequence: 2,
      participants: [{ kind: 'character', id: 'character_a' }], causalRefs: ['evt_000001'],
      visibility: 'objective', budgetClass: 'combat', commandExecutionId: 'cmd_00000001' };
    const combat = { ...base, type: 'combat_encounter_resolved', payload: {
      encounterId: 'encounter_000000000000', roundCount: 1, outcome: 'stalemate',
      objectiveKind: 'defeat', objectiveCharacterId: null, escapedCharacterIds: [],
      capturedCharacterIds: [], deadCharacterIds: [],
    } };
    expect(m4ArchiveEventSchema.safeParse(combat).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({ ...combat, payload: { ...combat.payload, roundCount: 9 } }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({ ...combat, payload: { ...combat.payload, unknown: true } }).success).toBe(false);
  });

  it('retains valid frozen M3 archive events as prefix values', () => {
    const legacy = { eventFormatVersion: 3, id: 'evt_000001', monthIndex: 0, sequence: 1,
      participants: [], causalRefs: [], visibility: 'objective', budgetClass: 'migration',
      commandExecutionId: null, type: 'world_migrated', payload: {
        sourceWorldId: 'world_000000000000', sourceChecksum: `sha256:${sha}`,
        sourceEngineVersion: '0.4.0', sourceSchemaVersion: 4, targetEngineVersion: '0.5.0',
        targetSchemaVersion: 5, officeAssignments: [],
      } };
    expect(m4ArchiveEventSchema.parse(legacy)).toEqual(legacy);
  });

  it('accepts strict combat encounter lifecycle variants', () => {
    const started = v4Event({
      type: 'combat_encounter_started',
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_b' },
        { kind: 'character', id: 'character_c' },
        { kind: 'province', id: provinceId },
      ],
      payload: {
        encounterId, provinceId, arenaId: 'shinobi-m4:arena-p4', mode: 'hostile',
        objectiveKind: 'defeat', objectiveCharacterId: null,
        allyIds: ['character_a', 'character_b'], opponentIds: ['character_c'], initialDistance: 'middle',
      },
    });
    expect(m4ArchiveEventSchema.safeParse(started).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...started,
      payload: { ...(started.payload as V4Event), opponentIds: ['character_a'] },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...started,
      payload: { ...(started.payload as V4Event), objectiveKind: 'capture', objectiveCharacterId: 'character_b' },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...started,
      participants: started.participants,
      payload: { ...(started.payload as V4Event), allyIds: ['character_b', 'character_a'] },
    }).success).toBe(false);

    const round = v4Event({
      type: 'combat_round_resolved',
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_c' },
      ],
      payload: {
        encounterId, roundIndex: 1,
        actions: [
          combatAction({}),
          combatAction({ actorId: 'character_c', targetId: 'character_a', actionId: 'advance', techniqueId: null, hit: null, damage: 0, energyAfter: 750, distanceAfter: 'close' }),
        ],
      },
    });
    expect(m4ArchiveEventSchema.safeParse(round).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...round,
      payload: { ...(round.payload as V4Event), actions: [combatAction({ distanceAfter: 'close' })] },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...round,
      payload: { ...(round.payload as V4Event), actions: Array.from({ length: 7 }, () => combatAction({})) },
    }).success).toBe(false);

    const injury = v4Event({
      type: 'combat_injury_applied',
      payload: { encounterId, characterId: 'character_a', area: 'head', level: 1, recoveryMonths: 2, cumulativeDamage: 250 },
    });
    expect(m4ArchiveEventSchema.safeParse(injury).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...injury,
      payload: { ...(injury.payload as V4Event), recoveryMonths: 4 },
    }).success).toBe(false);

    const capture = v4Event({
      type: 'combat_capture_created',
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_b' },
        { kind: 'province', id: provinceId },
      ],
      payload: {
        encounterId, provinceId, captorCharacterId: 'character_a', captiveCharacterId: 'character_b',
        capturedMonthIndex: 0,
      },
    });
    expect(m4ArchiveEventSchema.safeParse(capture).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...capture,
      payload: { ...(capture.payload as V4Event), capturedMonthIndex: 1 },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...capture,
      participants: capture.participants,
      payload: { ...(capture.payload as V4Event), provinceId: 'shinobi-m3:province-p5' },
    }).success).toBe(false);

    const resolved = v4Event({
      type: 'combat_encounter_resolved',
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_b' },
        { kind: 'character', id: 'character_c' },
      ],
      payload: {
        encounterId, roundCount: 8, outcome: 'objective_succeeded', objectiveKind: 'escape',
        objectiveCharacterId: 'character_a', escapedCharacterIds: ['character_a'],
        capturedCharacterIds: ['character_b'], deadCharacterIds: ['character_c'],
      },
    });
    expect(m4ArchiveEventSchema.safeParse(resolved).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...resolved,
      payload: { ...(resolved.payload as V4Event), escapedCharacterIds: ['character_b'] },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...resolved,
      payload: { ...(resolved.payload as V4Event), capturedCharacterIds: ['character_c', 'character_b'] },
    }).success).toBe(false);
  });

  it('rejects sparring captures and impossible round action targets', () => {
    const startedPayload = {
      encounterId, provinceId, arenaId: 'shinobi-m4:arena-p4', mode: 'sparring',
      objectiveKind: 'capture', objectiveCharacterId: 'character_c',
      allyIds: ['character_a'], opponentIds: ['character_c'], initialDistance: 'middle',
    };
    const startedParticipants = [
      { kind: 'character', id: 'character_a' },
      { kind: 'character', id: 'character_c' },
      { kind: 'province', id: provinceId },
    ];
    expect(m4ArchiveEventSchema.safeParse(v4Event({
      type: 'combat_encounter_started', participants: startedParticipants, payload: startedPayload,
    })).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(v4Event({
      type: 'combat_encounter_started',
      participants: startedParticipants,
      payload: { ...startedPayload, objectiveKind: 'defeat', objectiveCharacterId: null },
    })).success).toBe(true);

    const round = (actions: V4Event[], participants: V4Event[]): V4Event => v4Event({
      type: 'combat_round_resolved',
      participants,
      payload: { encounterId, roundIndex: 1, actions },
    });
    const assistWithoutTarget = combatAction({
      actionId: 'assist', targetId: null, techniqueId: null, hit: null, damage: 0,
      energyAfter: 500, targetVitalityAfter: 1,
    });
    expect(m4ArchiveEventSchema.safeParse(round(
      [assistWithoutTarget], [{ kind: 'character', id: 'character_a' }],
    )).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(round([
      combatAction({
        actionId: 'assist', targetId: 'character_b', techniqueId: null, hit: null, damage: 0,
        energyAfter: 500, targetVitalityAfter: 1,
      }),
    ], [
      { kind: 'character', id: 'character_a' },
      { kind: 'character', id: 'character_b' },
    ])).success).toBe(true);

    for (const actionId of ['guard', 'retreat']) {
      const action = combatAction({
        actionId, targetId: 'character_c', techniqueId: null, hit: null, damage: 0, energyAfter: 500,
      });
      expect(m4ArchiveEventSchema.safeParse(round([action], [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_c' },
      ])).success).toBe(false);
      expect(m4ArchiveEventSchema.safeParse(round([
        { ...action, targetId: null },
      ], [{ kind: 'character', id: 'character_a' }])).success).toBe(true);
    }
  });

  it('rejects resolved outcomes that contradict the objective result lists', () => {
    const escapeSucceeded = resolvedEvent({
      objectiveKind: 'escape', objectiveCharacterId: 'character_b',
      outcome: 'objective_succeeded', escapedCharacterIds: ['character_b'],
    });
    expect(m4ArchiveEventSchema.safeParse(escapeSucceeded).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'escape', objectiveCharacterId: 'character_b',
      outcome: 'objective_succeeded', escapedCharacterIds: [],
    })).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'escape', objectiveCharacterId: 'character_b',
      outcome: 'objective_succeeded', escapedCharacterIds: ['character_a'],
    })).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'escape', objectiveCharacterId: 'character_b',
      outcome: 'objective_failed', escapedCharacterIds: ['character_b'],
    })).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'escape', objectiveCharacterId: 'character_b',
      outcome: 'objective_failed', escapedCharacterIds: [],
    })).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'defeat', outcome: 'objective_succeeded', escapedCharacterIds: ['character_a'],
    })).success).toBe(false);

    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'capture', objectiveCharacterId: 'character_c',
      outcome: 'objective_succeeded', capturedCharacterIds: ['character_c'],
    })).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'capture', objectiveCharacterId: 'character_c',
      outcome: 'objective_succeeded', capturedCharacterIds: [],
    })).success).toBe(false);

    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'protect', objectiveCharacterId: 'character_b',
      outcome: 'objective_succeeded', capturedCharacterIds: ['character_b'],
    })).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'protect', objectiveCharacterId: 'character_b',
      outcome: 'objective_succeeded', deadCharacterIds: ['character_b'],
    })).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'protect', objectiveCharacterId: 'character_b',
      outcome: 'objective_succeeded',
    })).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'protect', objectiveCharacterId: 'character_b',
      outcome: 'objective_failed', capturedCharacterIds: ['character_b'],
    })).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'protect', objectiveCharacterId: 'character_b',
      outcome: 'objective_failed', deadCharacterIds: ['character_b'],
    })).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
      objectiveKind: 'protect', objectiveCharacterId: 'character_b',
      outcome: 'objective_failed',
    })).success).toBe(false);

    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom('character_a', 'character_b', 'character_c'), { minLength: 0, maxLength: 2 }),
        (escaped) => {
          const escapedCharacterIds = [...escaped].sort();
          const valid = escapedCharacterIds.length === 1 && escapedCharacterIds[0] === 'character_b';
          expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
            objectiveKind: 'escape', objectiveCharacterId: 'character_b',
            outcome: 'objective_succeeded', escapedCharacterIds,
          })).success).toBe(valid);
        },
      ),
      { seed: 20261205, numRuns: 50 },
    );
    fc.assert(
      fc.property(
        fc.constantFrom('objective_failed' as const, 'stalemate' as const),
        fc.uniqueArray(fc.constantFrom('character_a', 'character_b', 'character_c'), { minLength: 1, maxLength: 2 }),
        (outcome, escaped) => {
          expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
            objectiveKind: 'escape', objectiveCharacterId: 'character_b',
            outcome, escapedCharacterIds: [...escaped].sort(),
          })).success).toBe(false);
        },
      ),
      { seed: 20261205, numRuns: 50 },
    );
    fc.assert(
      fc.property(
        fc.constantFrom('objective_failed' as const, 'stalemate' as const),
        (outcome) => {
          expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
            objectiveKind: 'capture', objectiveCharacterId: 'character_c',
            outcome, capturedCharacterIds: ['character_c'],
          })).success).toBe(false);
        },
      ),
      { seed: 20261205, numRuns: 10 },
    );
    fc.assert(
      fc.property(
        fc.constantFrom('capturedCharacterIds' as const, 'deadCharacterIds' as const),
        (list) => {
          expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
            objectiveKind: 'protect', objectiveCharacterId: 'character_b',
            outcome: 'objective_succeeded', [list]: ['character_b'],
          })).success).toBe(false);
        },
      ),
      { seed: 20261205, numRuns: 10 },
    );

    fc.assert(
      fc.property(
        fc.constantFrom(
          ['escape', 'capturedCharacterIds'],
          ['escape', 'deadCharacterIds'],
          ['capture', 'deadCharacterIds'],
          ['protect', 'capturedCharacterIds'],
          ['protect', 'deadCharacterIds'],
        ) as fc.Arbitrary<[ 'escape' | 'capture' | 'protect', 'capturedCharacterIds' | 'deadCharacterIds' ]>,
        ([objectiveKind, lossList]) => {
          const objectiveCharacterId = objectiveKind === 'capture' ? 'character_c' : 'character_b';
          expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
            objectiveKind,
            objectiveCharacterId,
            outcome: 'stalemate',
            [lossList]: [objectiveCharacterId],
          })).success).toBe(false);
        },
      ),
      { seed: 20261206, numRuns: 50 },
    );
    fc.assert(
      fc.property(
        fc.constantFrom('escape' as const, 'capture' as const, 'protect' as const),
        (objectiveKind) => {
          const objectiveCharacterId = objectiveKind === 'capture' ? 'character_c' : 'character_b';
          expect(m4ArchiveEventSchema.safeParse(resolvedEvent({
            objectiveKind,
            objectiveCharacterId,
            outcome: 'stalemate',
          })).success).toBe(true);
        },
      ),
      { seed: 20261206, numRuns: 30 },
    );
  });

  it('validates v4 delegation_revoked while the frozen M3 schema stays strict', () => {
    const payload = {
      delegationId: 'delegation_a',
      officeId: 'shinobi-m3:office-authority-s1',
      grantorId: 'character_a',
      delegateId: 'character_b',
      permissions: ['combat.command:shinobi-m3:province-p1'],
      expiresMonthIndex: null,
      reason: 'explicit',
    };
    const revoked = v4Event({
      type: 'delegation_revoked', budgetClass: 'public_command', participants: delegationParticipants, causalRefs: [], payload,
    });
    expect(m4ArchiveEventSchema.safeParse(revoked).success).toBe(true);
    expect(m3ArchiveEventSchema.safeParse(revoked).success).toBe(false);

    const deathRevoked = {
      ...revoked,
      budgetClass: 'politics_monthly',
      payload: { ...payload, reason: 'death' },
    };
    expect(m4ArchiveEventSchema.safeParse(deathRevoked).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({ ...deathRevoked, budgetClass: 'public_command' }).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse(deathRevoked).success).toBe(false);

    const v3Revoked = {
      ...revoked,
      eventFormatVersion: 3,
      payload: { ...payload, permissions: ['account.spend:shinobi-m3:settlement-s1'] },
    };
    expect(m3ArchiveEventSchema.safeParse(v3Revoked).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(v3Revoked).success).toBe(true);
    expect(m3ArchiveEventSchema.safeParse({
      ...v3Revoked,
      payload: { ...v3Revoked.payload, permissions: ['combat.command:shinobi-m3:province-p1'] },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...v3Revoked,
      payload: { ...v3Revoked.payload, permissions: ['combat.command:shinobi-m3:province-p1'] },
    }).success).toBe(false);

    const grantPayload = { ...payload };
    delete (grantPayload as { reason?: string }).reason;
    const validGrant = v4Event({
      type: 'delegation_granted',
      budgetClass: 'public_command',
      participants: delegationParticipants,
      payload: grantPayload,
    });
    expect(m4ArchiveEventSchema.safeParse(validGrant).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({ ...validGrant, participants: [] }).success).toBe(false);

    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...delegationParticipantCandidates), { maxLength: 5 }),
        (participants) => {
          const canonicalExpected = delegationParticipants;
          const exact = participants.length === canonicalExpected.length
            && participants.every((participant, index) =>
              participant.kind === canonicalExpected[index]!.kind
              && participant.id === canonicalExpected[index]!.id);
          expect(m4ArchiveEventSchema.safeParse({ ...revoked, participants }).success).toBe(exact);
        },
      ),
      { seed: 20261206, numRuns: 100 },
    );
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...delegationParticipantCandidates), { maxLength: 5 }),
        (participants) => {
          const exact = participants.length === delegationParticipants.length
            && participants.every((participant, index) =>
              participant.kind === delegationParticipants[index]!.kind
              && participant.id === delegationParticipants[index]!.id);
          expect(m4ArchiveEventSchema.safeParse({ ...validGrant, participants }).success).toBe(exact);
        },
      ),
      { seed: 20261206, numRuns: 100 },
    );
    fc.assert(
      fc.property(
        fc.constantFrom(
          'account.spend:shinobi-m3:settlement-s1',
          'contract.issue:shinobi-m3:settlement-s1',
        ),
        fc.constantFrom('delegation_granted' as const, 'delegation_revoked' as const),
        (permission, type) => {
          const payloadWithM3Permission = { ...grantPayload, permissions: [permission] };
          const event = type === 'delegation_granted'
            ? { ...validGrant, participants: [], payload: payloadWithM3Permission }
            : { ...revoked, participants: [], payload: { ...payloadWithM3Permission, reason: 'explicit' } };
          expect(m4ArchiveEventSchema.safeParse(event).success).toBe(false);
        },
      ),
      { seed: 20261206, numRuns: 20 },
    );
    fc.assert(
      fc.property(
        fc.constantFrom('shinobi-m3:clan-s1-s3', 'shinobi-m3:clan-s2-s4'),
        fc.constantFrom('delegation_granted' as const, 'delegation_revoked' as const),
        (clanId, type) => {
          const participants = [
            ...delegationParticipants.slice(0, 2),
            { kind: 'clan' as const, id: clanId },
            ...delegationParticipants.slice(2),
          ];
          const event = type === 'delegation_granted' ? validGrant : revoked;
          expect(m4ArchiveEventSchema.safeParse({ ...event, participants }).success).toBe(false);
        },
      ),
      { seed: 20261207, numRuns: 20 },
    );
  });

  it('accepts strict health and captivity variants with cross-field invariants', () => {
    const recovered = v4Event({
      type: 'injury_recovered',
      budgetClass: 'health_monthly',
      payload: { characterId: 'character_a', changes: [
        { area: 'head', remainingRecoveryMonths: 0 },
        { area: 'leg', remainingRecoveryMonths: 7 },
      ] },
    });
    expect(m4ArchiveEventSchema.safeParse(recovered).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...recovered,
      payload: { characterId: 'character_a', changes: [
        { area: 'leg', remainingRecoveryMonths: 1 },
        { area: 'head', remainingRecoveryMonths: 1 },
      ] },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...recovered,
      payload: { characterId: 'character_a', changes: [{ area: 'head', remainingRecoveryMonths: 8 }] },
    }).success).toBe(false);

    const escaped = v4Event({
      type: 'captive_escape_succeeded',
      budgetClass: 'captivity',
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_b' },
      ],
      payload: {
        captiveCharacterId: 'character_a', captorCharacterId: 'character_b', attemptKind: 'player',
        chanceBP: 10000, rollBP: null, attemptMonthIndex: 0,
      },
    });
    expect(m4ArchiveEventSchema.safeParse(escaped).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...escaped,
      type: 'captive_escape_failed',
      payload: { ...(escaped.payload as V4Event), chanceBP: 9000, rollBP: null },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...escaped,
      payload: { ...(escaped.payload as V4Event), chanceBP: 9000, rollBP: 9000 },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...escaped,
      type: 'captive_escape_failed',
      payload: { ...(escaped.payload as V4Event), chanceBP: 5000, rollBP: 5000 },
    }).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...escaped,
      payload: { ...(escaped.payload as V4Event), attemptMonthIndex: 2 },
    }).success).toBe(false);

    expect(m4ArchiveEventSchema.safeParse({
      ...escaped,
      type: 'captive_escape_failed',
      payload: { ...(escaped.payload as V4Event), chanceBP: 9000, rollBP: 10000 },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...escaped,
      payload: { ...(escaped.payload as V4Event), chanceBP: 10000, rollBP: 9999 },
    }).success).toBe(false);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10000 }), (chanceBP) => {
        expect(m4ArchiveEventSchema.safeParse({
          ...escaped,
          type: 'captive_escape_failed',
          payload: { ...(escaped.payload as V4Event), chanceBP, rollBP: 10000 },
        }).success).toBe(false);
      }),
      { seed: 20261205, numRuns: 100 },
    );

    const released = v4Event({
      type: 'captive_released',
      budgetClass: 'captivity',
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_b' },
      ],
      payload: {
        captiveCharacterId: 'character_a', captorCharacterId: 'character_b',
        reason: 'authorized_command', releaseMonthIndex: 0,
      },
    });
    expect(m4ArchiveEventSchema.safeParse(released).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...released,
      payload: { ...(released.payload as V4Event), reason: 'unknown' },
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...released,
      payload: { ...(released.payload as V4Event), releaseMonthIndex: 1 },
    }).success).toBe(false);
  });

  it('bridges re-emitted M3 variants under the v4 envelope without widening frozen M3', () => {
    const advanced = v4Event({
      type: 'month_advanced',
      budgetClass: 'inherited_pipeline',
      participants: [],
      causalRefs: [],
      payload: { year: 1, month: 1, pulse: 0 },
    });
    expect(m4ArchiveEventSchema.safeParse(advanced).success).toBe(true);
    expect(m3ArchiveEventSchema.safeParse(advanced).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({ ...advanced, budgetClass: 'combat' }).success).toBe(false);

    const died = v4Event({
      type: 'character_died',
      budgetClass: 'inherited_pipeline',
      payload: {
        characterId: 'character_a', deathMonthIndex: 0, cause: 'combat',
        cancelledGoalIds: [], endedActivityIds: [], wasFocused: true,
      },
    });
    expect(m4ArchiveEventSchema.safeParse(died).success).toBe(true);
    expect(m3ArchiveEventSchema.safeParse(died).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...died,
      payload: { ...(died.payload as V4Event), deathMonthIndex: 1 },
    }).success).toBe(false);

    const delegation = v4Event({
      type: 'delegation_granted',
      budgetClass: 'public_command',
      participants: delegationParticipants,
      payload: {
        delegationId: 'delegation_a', officeId: 'shinobi-m3:office-authority-s1',
        grantorId: 'character_a', delegateId: 'character_b',
        permissions: ['account.spend:shinobi-m3:settlement-s1', 'combat.command:shinobi-m3:province-p1'],
        expiresMonthIndex: null,
      },
    });
    expect(m4ArchiveEventSchema.safeParse(delegation).success).toBe(true);
    expect(m3ArchiveEventSchema.safeParse(delegation).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...delegation,
      payload: { ...(delegation.payload as V4Event), permissions: ['combat.command:shinobi-m3:province-p1'] },
    }).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse({
      ...delegation,
      payload: { ...(delegation.payload as V4Event), permissions: [
        'account.spend:shinobi-m3:settlement-s1',
        'combat.command:shinobi-m3:province-p1',
        'contract.issue:shinobi-m3:settlement-s1',
      ] },
    }).success).toBe(false);
  });

  it('rejects non-canonical participants, unbounded references and oversized events', () => {
    const advanced = v4Event({
      type: 'month_advanced',
      budgetClass: 'inherited_pipeline',
      participants: [
        { kind: 'character', id: 'character_b' },
        { kind: 'character', id: 'character_a' },
      ],
      causalRefs: [],
      payload: { year: 1, month: 1, pulse: 0 },
    });
    expect(m4ArchiveEventSchema.safeParse(advanced).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...advanced,
      participants: [
        { kind: 'character', id: 'character_a' },
        { kind: 'character', id: 'character_a' },
      ],
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...advanced,
      participants: [],
      causalRefs: Array.from({ length: 65 }, (_, index) => `evt_${index.toString(36).padStart(6, '0')}`),
    }).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse({
      ...advanced,
      participants: Array.from({ length: 33 }, (_, index) => ({
        kind: 'character', id: `character_${index.toString().padStart(2, '0')}`,
      })),
      causalRefs: [],
    }).success).toBe(false);

    const atLimit = eventOfExactBytes(4096);
    expect(new TextEncoder().encode(canonicalJson(atLimit)).byteLength).toBe(4096);
    expect(m4ArchiveEventSchema.safeParse(atLimit).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(eventOfExactBytes(4097)).success).toBe(false);
  });
});
