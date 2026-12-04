import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { deriveM3BirthAffiliation } from '../../../src/simulation/core/m3Rules';
import { derivePoliticsAuthority } from '../../../src/simulation/politics/authority';
import { applyNewbornAffiliation } from '../../../src/simulation/politics/affiliation';
import {
  CLAN_IDS,
  OFFICE_IDS,
  actor,
  generatedCharacterId,
  makeCharacter,
  makePoliticsState,
} from './fixtures';

describe('M3 politics newborn affiliation writes', () => {
  it('copies only the selected parent memberships and clan, and membership grants no permission', () => {
    const politics = makePoliticsState({
      clanMemberships: [
        { characterId: actor('character_a01'), clanId: CLAN_IDS[1], status: 'active' },
        { characterId: actor('character_z01'), clanId: CLAN_IDS[0], status: 'active' },
      ],
      memberships: [
        { officeId: OFFICE_IDS[0], characterId: actor('character_a01'), status: 'active' },
        { officeId: OFFICE_IDS[1], characterId: actor('character_a01'), status: 'inactive' },
        { officeId: OFFICE_IDS[2], characterId: actor('character_z01'), status: 'active' },
      ],
    });
    const before = structuredClone(politics);
    const result = applyNewbornAffiliation({
      politics,
      characterId: actor('character_new1'),
      biologicalParentIds: [actor('character_z01')],
      socialParentIds: [actor('character_a01'), actor('character_z01')],
      parents: [makeCharacter('character_a01'), makeCharacter('character_z01')],
    });

    expect(politics).toEqual(before);
    expect(result.affiliation).toEqual({
      affiliationParentId: actor('character_a01'),
      inheritedClanId: CLAN_IDS[1],
      inheritedOfficeMembershipOfficeIds: [OFFICE_IDS[0]],
    });
    expect(result.politics.memberships.filter((membership) =>
      membership.characterId === actor('character_new1'))).toEqual([
      { officeId: OFFICE_IDS[0], characterId: actor('character_new1'), status: 'active' },
    ]);
    expect(result.politics.clanMemberships.filter((membership) =>
      membership.characterId === actor('character_new1'))).toEqual([
      { clanId: CLAN_IDS[1], characterId: actor('character_new1'), status: 'active' },
    ]);
    expect(derivePoliticsAuthority({
      politics: result.politics,
      characters: [makeCharacter('character_new1')],
      characterId: actor('character_new1'),
      monthIndex: 0,
    }).permissions).toEqual([]);
  });

  it('does not fall through when the selected parent has no affiliations', () => {
    const politics = makePoliticsState({
      clanMemberships: [{ characterId: actor('character_z01'), clanId: CLAN_IDS[0], status: 'active' }],
      memberships: [{ officeId: OFFICE_IDS[0], characterId: actor('character_z01'), status: 'active' }],
    });
    const result = applyNewbornAffiliation({
      politics,
      characterId: actor('character_new1'),
      biologicalParentIds: [actor('character_a01'), actor('character_z01')],
      socialParentIds: [],
      parents: [makeCharacter('character_a01'), makeCharacter('character_z01')],
    });

    expect(result.affiliation).toEqual({
      affiliationParentId: actor('character_a01'),
      inheritedClanId: null,
      inheritedOfficeMembershipOfficeIds: [],
    });
    expect(result.politics).toEqual(politics);
  });

  it('writes nothing when every listed parent is dead', () => {
    const politics = makePoliticsState({
      clanMemberships: [{ characterId: actor('character_dead1'), clanId: CLAN_IDS[0], status: 'active' }],
      memberships: [{ officeId: OFFICE_IDS[0], characterId: actor('character_dead1'), status: 'active' }],
    });
    const result = applyNewbornAffiliation({
      politics,
      characterId: actor('character_new1'),
      biologicalParentIds: [actor('character_dead1'), actor('character_dead2')],
      socialParentIds: [actor('character_missing1')],
      parents: [
        makeCharacter('character_dead1', { status: 'deceased' }),
        makeCharacter('character_dead2', { status: 'deceased' }),
      ],
    });

    expect(result.affiliation).toEqual({
      affiliationParentId: null,
      inheritedClanId: null,
      inheritedOfficeMembershipOfficeIds: [],
    });
    expect(result.politics).toEqual(politics);
  });

  it('matches the frozen rule for generated parents and writes exactly its facts', () => {
    fc.assert(fc.property(
      fc.array(fc.boolean(), { minLength: 1, maxLength: 10 }),
      fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }),
      fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 10, maxLength: 10 }),
      fc.array(fc.integer({ min: 0, max: 63 }), { minLength: 10, maxLength: 10 }),
      fc.integer({ min: 0, max: 9 }),
      (livingFlags, clanFlags, clanPicks, officeMasks, duplicateIndex) => {
        const parents = livingFlags.map((living, index) => makeCharacter(String(generatedCharacterId(index, 'parent')), {
          status: living ? 'living' : 'deceased',
        }));
        const parentIds = parents.map((parent) => String(parent.characterId));
        const biologicalParentIds = parentIds.filter((_, index) => index % 2 === 0).map(actor);
        const socialParentIds = [
          ...parentIds.filter((_, index) => index % 2 === 1),
          biologicalParentIds[duplicateIndex % Math.max(biologicalParentIds.length, 1)],
        ].filter((id): id is NonNullable<typeof id> => id !== undefined).map(actor);
        const clanMemberships = parents
          .filter((_, index) => clanFlags[index])
          .map((parent, index) => ({
            characterId: parent.characterId,
            clanId: CLAN_IDS[clanPicks[index]!]!,
            status: 'active' as const,
          }));
        const memberships = parents.flatMap((parent, index) => OFFICE_IDS
          .filter((_, bit) => (officeMasks[index]! & (1 << bit)) !== 0)
          .map((officeId) => ({
            officeId,
            characterId: parent.characterId,
            status: 'active' as const,
          })));
        const politics = makePoliticsState({ clanMemberships, memberships });
        const before = structuredClone(politics);

        const result = applyNewbornAffiliation({
          politics,
          characterId: actor('character_new1'),
          biologicalParentIds,
          socialParentIds,
          parents,
        });
        const expected = deriveM3BirthAffiliation({
          biologicalParentIds,
          socialParentIds,
          parents,
          clanMemberships,
          memberships,
        });

        expect(politics).toEqual(before);
        expect(result.affiliation).toEqual(expected);
        expect(result.politics.memberships.filter((membership) =>
          membership.characterId === actor('character_new1'))).toEqual(
          expected.inheritedOfficeMembershipOfficeIds.map((officeId) => ({
            officeId,
            characterId: actor('character_new1'),
            status: 'active' as const,
          })),
        );
        expect(result.politics.clanMemberships.filter((membership) =>
          membership.characterId === actor('character_new1'))).toEqual(expected.inheritedClanId === null
          ? []
          : [{
            clanId: expected.inheritedClanId,
            characterId: actor('character_new1'),
            status: 'active' as const,
          }]);
        expect(derivePoliticsAuthority({
          politics: result.politics,
          characters: [makeCharacter('character_new1')],
          characterId: actor('character_new1'),
          monthIndex: 0,
        }).permissions).toEqual([]);
      },
    ), { seed: 20261203, numRuns: 100 });
  });
});
