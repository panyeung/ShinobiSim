import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  authorizePoliticsCommand,
  derivePoliticsAuthority,
  officeScopedPermissions,
} from '../../../src/simulation/politics/authority';
import type { PoliticsCharacter, PoliticsDelegation } from '../../../src/simulation/politics/types';
import {
  OFFICE_IDS,
  actor,
  generatedCharacterId,
  makeCharacter,
  makeDelegation,
  makePoliticsState,
  officePermissions,
} from './fixtures';

const HOLDERS = Array.from({ length: 6 }, (_, index) => `character_h0${index + 1}`);

function fixture(holders: readonly string[] = HOLDERS, controlled = HOLDERS[0]!) {
  return {
    characters: holders.map((id) => makeCharacter(id)),
    politics: makePoliticsState({ holders, controlledCharacterId: controlled }),
  };
}

describe('M3 politics authority', () => {
  it('derives permissions only from the offices a character currently holds', () => {
    const { characters, politics } = fixture();
    const holder = derivePoliticsAuthority({
      politics,
      characters,
      characterId: actor(HOLDERS[1]!),
      monthIndex: 0,
    });

    expect(holder.officeIds).toEqual([OFFICE_IDS[1]]);
    expect(holder.permissions).toEqual([...officePermissions(1)]);
    expect(holder.controlled).toBe(false);
  });

  it('requires the controlled living actor for public commands and never uses the controller', () => {
    const { characters, politics } = fixture();
    const controlled = actor(HOLDERS[0]!);
    const otherOfficeHolder = actor(HOLDERS[1]!);

    expect(authorizePoliticsCommand({
      politics,
      characters,
      actingCharacterId: controlled,
      monthIndex: 0,
      mode: 'public',
      requiredPermission: officePermissions(0)[0],
    }).ok).toBe(true);

    expect(authorizePoliticsCommand({
      politics,
      characters,
      actingCharacterId: otherOfficeHolder,
      monthIndex: 0,
      mode: 'public',
      requiredPermission: officePermissions(1)[0],
    })).toEqual({ ok: false, code: 'CONTROLLED_ACTOR_MISMATCH' });

    expect(authorizePoliticsCommand({
      politics,
      characters,
      actingCharacterId: controlled,
      monthIndex: 0,
      mode: 'public',
      requiredPermission: officePermissions(1)[0],
    })).toEqual({ ok: false, code: 'OFFICE_PERMISSION_DENIED' });
  });

  it('lets a monthly NPC act on its own current office authority', () => {
    const { characters, politics } = fixture();
    const npc = actor(HOLDERS[2]!);

    expect(authorizePoliticsCommand({
      politics,
      characters,
      actingCharacterId: npc,
      monthIndex: 0,
      mode: 'monthly',
      requiredPermission: officePermissions(2)[1],
    }).ok).toBe(true);
  });

  it('denies a dead actor even when a stale office row still names it', () => {
    const characters = HOLDERS.map((id, index) => makeCharacter(id, { status: index === 2 ? 'deceased' : 'living' }));
    const politics = makePoliticsState({ holders: HOLDERS, controlledCharacterId: HOLDERS[0]! });

    expect(authorizePoliticsCommand({
      politics,
      characters,
      actingCharacterId: actor(HOLDERS[2]!),
      monthIndex: 0,
      mode: 'monthly',
      requiredPermission: officePermissions(2)[0],
    })).toEqual({ ok: false, code: 'OFFICE_PERMISSION_DENIED' });
    expect(derivePoliticsAuthority({
      politics,
      characters,
      characterId: actor(HOLDERS[2]!),
      monthIndex: 0,
    }).permissions).toEqual([]);
  });

  it('inspection focus and membership alone grant no authority', () => {
    // The authorization surface receives no focus argument at all; an active
    // settlement-authority membership without the office holder row is inert.
    const characters = [makeCharacter('character_member')];
    const politics = makePoliticsState({
      memberships: [{ officeId: OFFICE_IDS[0]!, characterId: actor('character_member'), status: 'active' }],
    });

    expect(derivePoliticsAuthority({
      politics,
      characters,
      characterId: actor('character_member'),
      monthIndex: 0,
    }).permissions).toEqual([]);
  });

  it('treats a delegation as active through its named month and inactive from the next month', () => {
    const grantor = HOLDERS[0]!;
    const delegate = 'character_delegate001';
    const characters = [...fixture().characters, makeCharacter(delegate)];
    const delegation = makeDelegation({
      index: 1,
      officeIndex: 0,
      grantorId: grantor,
      delegateId: delegate,
      expiresMonthIndex: 3,
    });
    const politics = makePoliticsState({
      holders: HOLDERS,
      controlledCharacterId: grantor,
      delegations: [delegation],
    });

    expect(derivePoliticsAuthority({
      politics,
      characters,
      characterId: actor(delegate),
      monthIndex: 3,
    }).permissions).toEqual([...officeScopedPermissions({ settlementId: 'shinobi-m3:settlement-s1' })]);
    expect(derivePoliticsAuthority({
      politics,
      characters,
      characterId: actor(delegate),
      monthIndex: 4,
    }).permissions).toEqual([]);
  });

  it('ignores a delegation whose grantor no longer holds its office', () => {
    const delegate = 'character_delegate002';
    const characters = [...fixture().characters, makeCharacter(delegate)];
    const politics = makePoliticsState({
      holders: [HOLDERS[1]!, null, null, null, null, null],
      controlledCharacterId: HOLDERS[1]!,
      delegations: [makeDelegation({
        index: 2,
        officeIndex: 0,
        grantorId: HOLDERS[0]!,
        delegateId: delegate,
      })],
    });

    expect(derivePoliticsAuthority({
      politics,
      characters,
      characterId: actor(delegate),
      monthIndex: 0,
    }).permissions).toEqual([]);
  });

  it('derives exactly the union of held-office and active delegated permissions', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: 11 }), { minLength: 6, maxLength: 6 }),
      fc.array(
        fc.record({
          officeIndex: fc.integer({ min: 0, max: 5 }),
          delegateIndex: fc.integer({ min: 0, max: 11 }),
          permissionMask: fc.integer({ min: 1, max: 3 }),
          expiry: fc.option(fc.integer({ min: 0, max: 12 }), { nil: null }),
        }),
        { maxLength: 40 },
      ),
      fc.integer({ min: 0, max: 11 }),
      fc.integer({ min: 0, max: 12 }),
      (holderIndexes, specs, actorIndex, monthIndex) => {
        const pool = Array.from({ length: 12 }, (_, index) => generatedCharacterId(index));
        const holders = holderIndexes.map((index) => String(pool[index]));
        const characters: PoliticsCharacter[] = pool.map((id) => makeCharacter(id));
        const delegations: PoliticsDelegation[] = specs.map((spec, index) => makeDelegation({
          index,
          officeIndex: spec.officeIndex,
          grantorId: String(pool[holderIndexes[spec.officeIndex]!]),
          delegateId: String(pool[spec.delegateIndex]),
          permissions: spec.permissionMask === 1
            ? [officePermissions(spec.officeIndex)[0]]
            : spec.permissionMask === 2
              ? [officePermissions(spec.officeIndex)[1]]
              : [...officePermissions(spec.officeIndex)],
          expiresMonthIndex: spec.expiry,
        }));
        const actorId = pool[actorIndex]!;
        const politics = makePoliticsState({
          holders,
          controlledCharacterId: String(pool[0]),
          delegations,
          memberships: OFFICE_IDS.map((officeId) => ({
            officeId,
            characterId: actorId,
            status: 'active' as const,
          })),
        });

        const authority = derivePoliticsAuthority({ politics, characters, characterId: actorId, monthIndex });
        const officeIds = politics.offices
          .filter((office) => office.holderId === actorId)
          .map((office) => office.officeId)
          .sort();
        const expected = new Set<string>();
        for (const officeId of officeIds) expected.add(`account.spend:${politics.offices.find((office) => office.officeId === officeId)!.settlementId}`);
        for (const officeId of officeIds) expected.add(`contract.issue:${politics.offices.find((office) => office.officeId === officeId)!.settlementId}`);
        const expectedDelegations: string[] = [];
        for (const delegation of delegations) {
          if (delegation.delegateId !== actorId) continue;
          if (delegation.expiresMonthIndex !== null && delegation.expiresMonthIndex < monthIndex) continue;
          const office = politics.offices.find((candidate) => candidate.officeId === delegation.officeId)!;
          if (office.holderId !== delegation.grantorId) continue;
          expectedDelegations.push(delegation.delegationId);
          for (const permission of delegation.permissions) expected.add(permission);
        }
        expectedDelegations.sort();

        expect(authority.officeIds).toEqual(officeIds);
        expect(authority.delegationIds).toEqual(expectedDelegations);
        expect(authority.permissions).toEqual([...expected].sort());
      },
    ), { seed: 20261203, numRuns: 120 });
  });

  it('enforces the public/monthly actor and permission rules for generated actors', () => {
    fc.assert(fc.property(
      fc.option(fc.integer({ min: 0, max: 5 }), { nil: null }),
      fc.integer({ min: 0, max: 5 }),
      fc.boolean(),
      fc.option(fc.integer({ min: 0, max: 11 }), { nil: null }),
      fc.constantFrom('public' as const, 'monthly' as const),
      (maybeControlledIndex, actorIndex, actorLiving, maybePermissionIndex, mode) => {
        const characters = HOLDERS.map((id, index) => makeCharacter(id, {
          status: index === actorIndex && !actorLiving ? 'deceased' : 'living',
        }));
        const politics = makePoliticsState({
          holders: HOLDERS,
          controlledCharacterId: maybeControlledIndex === null ? null : HOLDERS[maybeControlledIndex]!,
        });
        const actorId = actor(HOLDERS[actorIndex]!);
        const requiredPermission = maybePermissionIndex === null
          ? undefined
          : maybePermissionIndex < 6
            ? officePermissions(maybePermissionIndex)[0]
            : officePermissions(maybePermissionIndex - 6)[1];
        const authority = derivePoliticsAuthority({ politics, characters, characterId: actorId, monthIndex: 0 });
        const hasPermission = requiredPermission === undefined || authority.permissions.includes(requiredPermission);
        const expectedOk = authority.living && hasPermission
          && (mode === 'monthly' || authority.controlled);

        const result = authorizePoliticsCommand({
          politics,
          characters,
          actingCharacterId: actorId,
          monthIndex: 0,
          mode,
          ...(requiredPermission === undefined ? {} : { requiredPermission }),
        });

        expect(result.ok).toBe(expectedOk);
        if (!result.ok) {
          expect(result.code).toBe(mode === 'public' && (!authority.living || !authority.controlled)
            ? 'CONTROLLED_ACTOR_MISMATCH'
            : 'OFFICE_PERMISSION_DENIED');
        }
      },
    ), { seed: 20261203, numRuns: 160 });
  });
});
