import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { m3ArchiveEventSchema } from '../../../src/simulation/core/types';
import {
  revokePoliticsDelegation,
  setPoliticsDelegation,
} from '../../../src/simulation/politics/delegation';
import {
  OFFICE_IDS,
  SETTLEMENT_IDS,
  actor,
  asM3Event,
  generatedCharacterId,
  makeCharacter,
  makeDelegation,
  makePoliticsState,
  officePermissions,
} from './fixtures';

const HOLDER = 'character_h01';
const OTHER_HOLDER = 'character_h02';

function stateWith(delegates: readonly string[]) {
  return {
    characters: [makeCharacter(HOLDER), makeCharacter(OTHER_HOLDER), ...delegates.map((id) => makeCharacter(id))],
    politics: makePoliticsState({ holders: [HOLDER, OTHER_HOLDER], controlledCharacterId: HOLDER }),
  };
}

describe('M3 politics delegations', () => {
  it('grants only a same-settlement subset of the grantor permissions', () => {
    const delegate = 'character_delegate001';
    const { characters, politics } = stateWith([delegate]);

    const granted = setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(delegate),
      permissions: [officePermissions(0)[0]],
      expiresMonthIndex: null,
    });

    expect(granted.ok).toBe(true);
    if (granted.ok) {
      expect(granted.events).toEqual([expect.objectContaining({
        type: 'delegation_granted',
        budgetClass: 'public_command',
        payload: expect.objectContaining({
          officeId: OFFICE_IDS[0],
          grantorId: actor(HOLDER),
          delegateId: actor(delegate),
          permissions: [officePermissions(0)[0]],
          expiresMonthIndex: null,
        }),
      })]);
      expect(granted.politics.delegations).toHaveLength(1);
    }

    const before = structuredClone(politics);
    expect(setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(delegate),
      permissions: [`account.spend:${SETTLEMENT_IDS[1]}`],
      expiresMonthIndex: null,
    })).toEqual({ ok: false, code: 'OFFICE_PERMISSION_DENIED' });
    expect(politics).toEqual(before);
  });

  it('requires the controlled actor to hold the source office', () => {
    const delegate = 'character_delegate002';
    const { characters, politics } = stateWith([delegate]);

    expect(setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[1]!,
      delegateId: actor(delegate),
      permissions: [officePermissions(1)[0]],
      expiresMonthIndex: null,
    })).toEqual({ ok: false, code: 'OFFICE_PERMISSION_DENIED' });

    expect(setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(OTHER_HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(delegate),
      permissions: [officePermissions(0)[0]],
      expiresMonthIndex: null,
    })).toEqual({ ok: false, code: 'CONTROLLED_ACTOR_MISMATCH' });
  });

  it('rejects a deceased delegate, a self delegation and an already-past expiry', () => {
    const deceased = 'character_delegate003';
    const living = 'character_delegate004';
    const characters = [
      makeCharacter(HOLDER),
      makeCharacter(OTHER_HOLDER),
      makeCharacter(deceased, { status: 'deceased' }),
      makeCharacter(living),
    ];
    const politics = makePoliticsState({ holders: [HOLDER, OTHER_HOLDER], controlledCharacterId: HOLDER });

    expect(setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 5,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(deceased),
      permissions: [officePermissions(0)[0]],
      expiresMonthIndex: null,
    })).toEqual({ ok: false, code: 'CHARACTER_DECEASED' });

    expect(setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 5,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(HOLDER),
      permissions: [officePermissions(0)[0]],
      expiresMonthIndex: null,
    })).toEqual({ ok: false, code: 'ACTORS_NOT_DISTINCT' });

    expect(setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 5,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(living),
      permissions: [officePermissions(0)[0]],
      expiresMonthIndex: 4,
    })).toEqual({ ok: false, code: 'INVALID_COMMAND' });
  });

  it('replaces the same (office, delegate) pair without consuming a new slot', () => {
    const delegate = 'character_delegate005';
    const { characters, politics } = stateWith([delegate]);
    const first = setPoliticsDelegation({
      politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(delegate),
      permissions: [officePermissions(0)[0]],
      expiresMonthIndex: null,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = setPoliticsDelegation({
      politics: first.politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      officeId: OFFICE_IDS[0]!,
      delegateId: actor(delegate),
      permissions: [...officePermissions(0)],
      expiresMonthIndex: 6,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.politics.delegations).toHaveLength(1);
    expect(second.politics.delegations[0]!.delegationId).toBe(first.politics.delegations[0]!.delegationId);
    expect(second.politics.delegations[0]!.expiresMonthIndex).toBe(6);
    expect(second.events.map((event) => event.type)).toEqual(['delegation_revoked', 'delegation_granted']);
    const [revoked, granted] = second.events;
    expect(revoked).toMatchObject({ type: 'delegation_revoked', budgetClass: 'public_command' });
    expect(granted).toMatchObject({ type: 'delegation_granted', budgetClass: 'public_command' });
    if (revoked?.type === 'delegation_revoked') {
      expect(revoked.payload).toMatchObject({
        delegationId: first.politics.delegations[0]!.delegationId,
        permissions: [officePermissions(0)[0]],
        expiresMonthIndex: null,
        reason: 'explicit',
      });
    }
    for (const [index, draft] of second.events.entries()) {
      const parsed = m3ArchiveEventSchema.safeParse(asM3Event(draft, index, 0));
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it('revokes explicitly only for the grantor that still holds the office', () => {
    const delegate = 'character_delegate006';
    const delegation = makeDelegation({ index: 1, officeIndex: 0, grantorId: HOLDER, delegateId: delegate });
    const characters = [makeCharacter(HOLDER), makeCharacter(OTHER_HOLDER), makeCharacter(delegate)];
    const politics = makePoliticsState({
      holders: [HOLDER, OTHER_HOLDER],
      controlledCharacterId: HOLDER,
      delegations: [delegation],
    });

    expect(revokePoliticsDelegation({
      politics,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      delegationId: delegation.delegationId,
    })).toEqual({
      ok: true,
      politics: expect.objectContaining({ delegations: [] }),
      events: [expect.objectContaining({
        type: 'delegation_revoked',
        budgetClass: 'public_command',
        payload: expect.objectContaining({ delegationId: delegation.delegationId, reason: 'explicit' }),
      })],
    });

    const notGrantor: typeof politics = {
      ...politics,
      offices: politics.offices.map((office) => office.officeId === OFFICE_IDS[0]
        ? { ...office, holderId: actor(OTHER_HOLDER) }
        : office),
    };
    expect(revokePoliticsDelegation({
      politics: notGrantor,
      characters,
      monthIndex: 0,
      actingCharacterId: actor(HOLDER),
      delegationId: delegation.delegationId,
    })).toEqual({ ok: false, code: 'OFFICE_PERMISSION_DENIED' });
  });

  it('accepts every generated non-empty permission subset of the office scope', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 3 }),
      fc.option(fc.integer({ min: 4, max: 20 }), { nil: null }),
      (mask, expiry) => {
        const delegate = generatedCharacterId(100);
        const { characters, politics } = stateWith([String(delegate)]);
        const permissions = mask === 1
          ? [officePermissions(0)[0]]
          : mask === 2
            ? [officePermissions(0)[1]]
            : [...officePermissions(0)];
        const before = structuredClone(politics);
        const result = setPoliticsDelegation({
          politics,
          characters,
          monthIndex: 4,
          actingCharacterId: actor(HOLDER),
          officeId: OFFICE_IDS[0]!,
          delegateId: delegate,
          permissions,
          expiresMonthIndex: expiry,
        });
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.events[0]!.payload).toMatchObject({
            permissions: [...permissions].sort(),
            expiresMonthIndex: expiry,
          });
        }
        expect(politics).toEqual(before);
      },
    ), { seed: 20261203, numRuns: 80 });
  });

  it('enforces the 64 active-delegation cap and still allows replacement at the cap', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 65 }),
      (attempts) => {
        const delegates = Array.from({ length: 65 }, (_, index) => String(generatedCharacterId(index, 'delegate')));
        const { characters } = stateWith(delegates);
        let politics = makePoliticsState({ holders: [HOLDER, OTHER_HOLDER], controlledCharacterId: HOLDER });
        let lastFailure: string | null = null;

        for (let index = 0; index < attempts; index += 1) {
          const result = setPoliticsDelegation({
            politics,
            characters,
            monthIndex: 0,
            actingCharacterId: actor(HOLDER),
            officeId: OFFICE_IDS[0]!,
            delegateId: actor(delegates[index]!),
            permissions: [officePermissions(0)[0]],
            expiresMonthIndex: null,
          });
          if (result.ok) {
            politics = result.politics;
          } else {
            lastFailure = result.code;
            expect(result.code).toBe('ACTIVE_DELEGATION_CAP');
            expect(politics.delegations).toHaveLength(64);
          }
        }

        expect(politics.delegations).toHaveLength(Math.min(attempts, 64));
        if (attempts === 65) {
          expect(lastFailure).toBe('ACTIVE_DELEGATION_CAP');
        }

        if (politics.delegations.length === 64) {
          const existingId = politics.delegations[0]!.delegationId;
          const replaced = setPoliticsDelegation({
            politics,
            characters,
            monthIndex: 0,
            actingCharacterId: actor(HOLDER),
            officeId: OFFICE_IDS[0]!,
            delegateId: actor(delegates[0]!),
            permissions: [...officePermissions(0)],
            expiresMonthIndex: 12,
          });
          expect(replaced.ok).toBe(true);
          if (replaced.ok) {
            expect(replaced.politics.delegations).toHaveLength(64);
            expect(replaced.politics.delegations[0]!.delegationId).toBe(existingId);
          }
        }
      },
    ), { seed: 20261203, numRuns: 24 });
  });
});
