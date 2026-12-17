import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { derivePoliticsAuthority } from '../../../src/simulation/politics/authority';
import {
  M3_POLITICS_MONTHLY_EVENT_CAP,
  checkPoliticsMonthlyEventBudget,
  resolvePoliticsMonth,
  selectPoliticsSuccessionHeir,
} from '../../../src/simulation/politics/monthly';
import type {
  PoliticsActorId,
  PoliticsCharacter,
  PoliticsControlledCharacterChangedEvent,
  PoliticsDelegationRevokedEvent,
  PoliticsEventDraft,
  PoliticsOfficeFilledEvent,
  PoliticsOfficeVacatedEvent,
} from '../../../src/simulation/politics/types';
import { rankPoliticsSuccessionHeirs } from '../../../src/simulation/politics/succession';
import { m3ArchiveEventSchema } from '../../../src/simulation/core/types';
import {
  OFFICE_IDS,
  actor,
  asM3Event,
  generatedCharacterId,
  makeCharacter,
  makeCompletedTeaching,
  makeDelegation,
  makeParentage,
  makePoliticsState,
  officePermissions,
} from './fixtures';

const HOLDERS = Array.from({ length: 6 }, (_, index) => `character_h0${index + 1}`);

const isDelegationRevoked = (event: PoliticsEventDraft): event is PoliticsDelegationRevokedEvent =>
  event.type === 'delegation_revoked';
const isOfficeFilled = (event: PoliticsEventDraft): event is PoliticsOfficeFilledEvent =>
  event.type === 'office_filled';
const isOfficeVacated = (event: PoliticsEventDraft): event is PoliticsOfficeVacatedEvent =>
  event.type === 'office_vacated';
const isControlledChanged = (event: PoliticsEventDraft): event is PoliticsControlledCharacterChangedEvent =>
  event.type === 'controlled_character_changed';

function vacatedEvent(index: number): PoliticsEventDraft {
  return {
    type: 'office_vacated',
    budgetClass: 'politics_monthly',
    participants: [],
    payload: {
      officeId: `office_${index}`,
      previousHolderId: actor(HOLDERS[0]!),
      reason: 'holder_death',
    },
  };
}

describe('M3 politics succession ranking', () => {
  it('applies tier, distance, oldest birth month and stable ID in that order', () => {
    const relative = 'character_h01';
    const characters = [
      makeCharacter(relative, { status: 'deceased' }),
      makeCharacter('character_desc1', { birthMonthIndex: 3 }),
      makeCharacter('character_desc2', { birthMonthIndex: 1 }),
      makeCharacter('character_desc3', { birthMonthIndex: 1 }),
      makeCharacter('character_blood1'),
      makeCharacter('character_social1'),
      makeCharacter('character_taught1'),
      makeCharacter('character_other1'),
    ];
    const parentage = [
      makeParentage('character_desc1', [relative]),
      makeParentage('character_desc2', [relative]),
      makeParentage('character_desc3', [relative]),
      makeParentage('character_blood1', ['character_grandparent'], [relative]),
      makeParentage('character_social1', [], [relative]),
      makeParentage(relative, ['character_grandparent']),
    ];
    const completedTeachings = [makeCompletedTeaching(relative, 'character_taught1')];

    const select = (excluded: readonly string[] = []) => selectPoliticsSuccessionHeir({
      characters,
      parentage,
      completedTeachings,
      relativeToId: actor(relative),
      excludedCharacterIds: new Set(excluded.map(actor)),
    });

    // Same tier and distance: the oldest birth month wins, then the stable ID.
    expect(select()).toBe(actor('character_desc2'));
    expect(select(['character_desc2'])).toBe(actor('character_desc3'));

    // A close descendant beats a blood relative, social child and disciple.
    const withoutDescendants = characters.filter((character) => !String(character.characterId).startsWith('character_desc'));
    expect(selectPoliticsSuccessionHeir({
      characters: withoutDescendants,
      parentage,
      completedTeachings,
      relativeToId: actor(relative),
      excludedCharacterIds: new Set(),
    })).toBe(actor('character_blood1'));

    const socialOnly = characters.filter((character) =>
      ['character_h01', 'character_social1'].includes(String(character.characterId)));
    expect(selectPoliticsSuccessionHeir({
      characters: socialOnly,
      parentage,
      completedTeachings,
      relativeToId: actor(relative),
      excludedCharacterIds: new Set(),
    })).toBe(actor('character_social1'));

    const discipleOnly = characters.filter((character) =>
      ['character_h01', 'character_taught1'].includes(String(character.characterId)));
    expect(selectPoliticsSuccessionHeir({
      characters: discipleOnly,
      parentage,
      completedTeachings,
      relativeToId: actor(relative),
      excludedCharacterIds: new Set(),
    })).toBe(actor('character_taught1'));

    // Unrelated characters are not M2 heirs.
    expect(selectPoliticsSuccessionHeir({
      characters: [makeCharacter(relative, { status: 'deceased' }), makeCharacter('character_other1')],
      parentage: [],
      completedTeachings: [],
      relativeToId: actor(relative),
      excludedCharacterIds: new Set(),
    })).toBeNull();
  });

  it('exports the full ordered eligible candidate list with tiers and distances', () => {
    const relative = 'character_h01';
    const sharedParent = 'character_parent';
    const characters: PoliticsCharacter[] = [
      makeCharacter(relative, { status: 'deceased', birthMonthIndex: 0 }),
      makeCharacter(sharedParent, { status: 'deceased', birthMonthIndex: -100 }),
      makeCharacter('character_desco', { birthMonthIndex: 10 }),
      makeCharacter('character_descy', { birthMonthIndex: 20 }),
      makeCharacter('character_grandchild', { birthMonthIndex: 30 }),
      makeCharacter('character_sibling', { birthMonthIndex: 15 }),
      makeCharacter('character_social', { birthMonthIndex: 25 }),
      makeCharacter('character_discipleo', { birthMonthIndex: 5 }),
      makeCharacter('character_discipley', { birthMonthIndex: 9 }),
      makeCharacter('character_unrelated', { birthMonthIndex: 1 }),
    ];
    const parentage = [
      makeParentage(relative, [sharedParent]),
      makeParentage('character_sibling', [sharedParent]),
      makeParentage('character_desco', [relative]),
      makeParentage('character_descy', [relative]),
      makeParentage('character_grandchild', ['character_desco']),
      makeParentage('character_social', [], [relative]),
    ];
    const completedTeachings = [
      makeCompletedTeaching(relative, 'character_discipleo'),
      makeCompletedTeaching(relative, 'character_discipley'),
    ];

    const input = {
      characters,
      parentage,
      completedTeachings,
      relativeToId: actor(relative),
      excludedCharacterIds: new Set<PoliticsActorId>(),
    };
    const ranked = rankPoliticsSuccessionHeirs(input);
    expect(ranked).toEqual([
      { characterId: actor('character_desco'), tier: 'descendant', distance: 1, birthMonthIndex: 10 },
      { characterId: actor('character_descy'), tier: 'descendant', distance: 1, birthMonthIndex: 20 },
      { characterId: actor('character_grandchild'), tier: 'descendant', distance: 2, birthMonthIndex: 30 },
      { characterId: actor('character_sibling'), tier: 'blood', distance: 2, birthMonthIndex: 15 },
      { characterId: actor('character_social'), tier: 'social', distance: 1, birthMonthIndex: 25 },
      { characterId: actor('character_discipleo'), tier: 'disciple', distance: 0, birthMonthIndex: 5 },
      { characterId: actor('character_discipley'), tier: 'disciple', distance: 0, birthMonthIndex: 9 },
    ]);
    expect(selectPoliticsSuccessionHeir(input)).toBe(ranked[0]!.characterId);
    expect(selectPoliticsSuccessionHeir({ ...input, excludedCharacterIds: new Set<PoliticsActorId>([actor('character_desco')]) }))
      .toBe(actor('character_descy'));
    expect(rankPoliticsSuccessionHeirs({ ...input, excludedCharacterIds: new Set<PoliticsActorId>(characters.map((character) => character.characterId)) }))
      .toEqual([]);
  });
});

describe('M3 politics monthly cleanup', () => {
  it('vacates and revokes before resolving vacancies, then transfers control', () => {
    const candidates = ['character_c01', 'character_c02', 'character_c03', 'character_c04', 'character_c05', 'character_c06'];
    const affected = HOLDERS.slice(0, 3);
    const characters: PoliticsCharacter[] = [
      ...HOLDERS.map((id, index) => makeCharacter(id, { status: index < 3 ? 'deceased' : 'living' })),
      ...candidates.map((id) => makeCharacter(id)),
    ];
    const parentage = [
      makeParentage('character_c01', [HOLDERS[0]!]),
      makeParentage('character_c02', [HOLDERS[0]!]),
      makeParentage('character_c03', [HOLDERS[1]!]),
      makeParentage('character_c04', [HOLDERS[1]!]),
      makeParentage('character_c05', [HOLDERS[2]!]),
      makeParentage('character_c06', [HOLDERS[2]!]),
    ];
    const delegations = [
      makeDelegation({ index: 0, officeIndex: 0, grantorId: HOLDERS[0]!, delegateId: candidates[0]! }),
      makeDelegation({ index: 1, officeIndex: 1, grantorId: HOLDERS[1]!, delegateId: candidates[1]! }),
      makeDelegation({ index: 2, officeIndex: 2, grantorId: HOLDERS[2]!, delegateId: candidates[2]! }),
      makeDelegation({ index: 3, officeIndex: 3, grantorId: HOLDERS[3]!, delegateId: candidates[3]!, expiresMonthIndex: 2 }),
      makeDelegation({ index: 4, officeIndex: 4, grantorId: HOLDERS[4]!, delegateId: candidates[4]!, expiresMonthIndex: 4 }),
    ];
    const politics = makePoliticsState({
      holders: HOLDERS,
      controlledCharacterId: HOLDERS[0]!,
      delegations,
    });

    const result = resolvePoliticsMonth({
      politics,
      characters,
      parentage,
      completedTeachings: [],
      monthIndex: 3,
      affectedCharacterIds: affected.map(actor),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.politics.offices.slice(0, 3).map((office) => office.holderId))
      .toEqual(['character_c01', 'character_c03', 'character_c05'].map(actor));
    expect(result.politics.offices.slice(3).map((office) => office.holderId))
      .toEqual(HOLDERS.slice(3).map(actor));
    expect(result.politics.delegations.map((delegation) => delegation.delegationId))
      .toEqual([delegations[4]!.delegationId]);
    expect(result.politics.controlledCharacterId).toBe(actor('character_c01'));

    const types = result.events.map((event) => event.type);
    expect(types).toEqual([
      'office_vacated',
      'office_vacated',
      'office_vacated',
      'delegation_revoked',
      'delegation_revoked',
      'delegation_revoked',
      'delegation_revoked',
      'office_filled',
      'office_filled',
      'office_filled',
      'controlled_character_changed',
    ]);
    expect(result.events.filter((event) => event.type === 'delegation_revoked').map((event) => event.payload))
      .toEqual([
        expect.objectContaining({ delegationId: delegations[0]!.delegationId, reason: 'death' }),
        expect.objectContaining({ delegationId: delegations[1]!.delegationId, reason: 'death' }),
        expect.objectContaining({ delegationId: delegations[2]!.delegationId, reason: 'death' }),
        expect.objectContaining({ delegationId: delegations[3]!.delegationId, reason: 'expiry' }),
      ]);

    for (const characterId of ['character_c01', 'character_c03', 'character_c05']) {
      expect(result.politics.memberships).toContainEqual({
        officeId: OFFICE_IDS[['character_c01', 'character_c03', 'character_c05'].indexOf(characterId)]!,
        characterId: actor(characterId),
        status: 'active',
      });
    }
    expect(derivePoliticsAuthority({
      politics: result.politics,
      characters,
      characterId: actor(HOLDERS[0]!),
      monthIndex: 3,
    }).permissions).toEqual([]);
    expect(derivePoliticsAuthority({
      politics: result.politics,
      characters,
      characterId: actor('character_c01'),
      monthIndex: 3,
    }).permissions).toEqual([...officePermissions(0)]);
  });

  it('orders cleanup and fills by office ID even when the office array is reversed', () => {
    const candidates = ['character_c01', 'character_c02'];
    const characters: PoliticsCharacter[] = [
      ...HOLDERS.map((id, index) => makeCharacter(id, { status: index < 2 ? 'deceased' : 'living' })),
      ...candidates.map((id) => makeCharacter(id)),
    ];
    const parentage = [
      makeParentage('character_c01', [HOLDERS[0]!]),
      makeParentage('character_c02', [HOLDERS[1]!]),
    ];
    const politics = makePoliticsState({
      holders: HOLDERS,
      controlledCharacterId: HOLDERS[2]!,
    });
    const reversedPolitics = { ...politics, offices: [...politics.offices].reverse() };

    const result = resolvePoliticsMonth({
      politics: reversedPolitics,
      characters,
      parentage,
      completedTeachings: [],
      monthIndex: 1,
      affectedCharacterIds: [actor(HOLDERS[0]!), actor(HOLDERS[1]!)],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events.filter(isOfficeVacated).map((event) => event.payload.officeId))
      .toEqual([OFFICE_IDS[0], OFFICE_IDS[1]]);
    expect(result.events.filter(isOfficeFilled).map((event) => event.payload.officeId))
      .toEqual([OFFICE_IDS[0], OFFICE_IDS[1]]);
    expect(result.politics.offices.find((office) => office.officeId === OFFICE_IDS[0])?.holderId)
      .toBe(actor('character_c01'));
    expect(result.politics.offices.find((office) => office.officeId === OFFICE_IDS[1])?.holderId)
      .toBe(actor('character_c02'));
  });

  it('uses the 77-event politics ceiling exactly and rejects one over', () => {
    const delegates = Array.from({ length: 64 }, (_, index) => generatedCharacterId(index, 'delegate'));
    const characters: PoliticsCharacter[] = [
      ...HOLDERS.map((id) => makeCharacter(id, { status: 'deceased' })),
      ...delegates.map((id) => makeCharacter(id)),
    ];
    const parentage = delegates.map((delegate, index) => makeParentage(delegate, [HOLDERS[index % 6]!]));
    const delegations = delegates.map((delegate, index) => makeDelegation({
      index,
      officeIndex: index % 6,
      grantorId: HOLDERS[index % 6]!,
      delegateId: delegate,
    }));
    const politics = makePoliticsState({
      holders: HOLDERS,
      controlledCharacterId: HOLDERS[0]!,
      delegations,
    });

    const result = resolvePoliticsMonth({
      politics,
      characters,
      parentage,
      completedTeachings: [],
      monthIndex: 9,
      affectedCharacterIds: HOLDERS.map(actor),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(M3_POLITICS_MONTHLY_EVENT_CAP).toBe(77);
    expect(result.events).toHaveLength(77);
    expect(result.events.filter((event) => event.type === 'office_vacated')).toHaveLength(6);
    expect(result.events.filter((event) => event.type === 'delegation_revoked')).toHaveLength(64);
    expect(result.events.filter((event) => event.type === 'office_filled')).toHaveLength(6);
    expect(result.events.filter((event) => event.type === 'controlled_character_changed')).toHaveLength(1);
    const revokedIds = result.events
      .filter(isDelegationRevoked)
      .map((event) => event.payload.delegationId);
    expect(new Set(revokedIds).size).toBe(revokedIds.length);
    for (const [index, draft] of result.events.entries()) {
      const parsed = m3ArchiveEventSchema.safeParse(asM3Event(draft, index, 9));
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }

    expect(checkPoliticsMonthlyEventBudget(Array.from({ length: 77 }, (_, index) => vacatedEvent(index))))
      .toEqual({ ok: true, count: 77 });
    expect(checkPoliticsMonthlyEventBudget(Array.from({ length: 78 }, (_, index) => vacatedEvent(index))))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('allows a delegation through its named month and removes it in the next month', () => {
    const delegate = 'character_delegate001';
    const delegations = [makeDelegation({
      index: 1,
      officeIndex: 0,
      grantorId: HOLDERS[0]!,
      delegateId: delegate,
      expiresMonthIndex: 3,
    })];
    const characters = [...HOLDERS.map((id) => makeCharacter(id)), makeCharacter(delegate)];
    const politics = makePoliticsState({
      holders: HOLDERS,
      controlledCharacterId: HOLDERS[0]!,
      delegations,
    });

    const atBoundary = resolvePoliticsMonth({
      politics,
      characters,
      parentage: [],
      completedTeachings: [],
      monthIndex: 3,
      affectedCharacterIds: [],
    });
    expect(atBoundary.ok).toBe(true);
    if (atBoundary.ok) {
      expect(atBoundary.politics.delegations).toHaveLength(1);
      expect(atBoundary.events).toHaveLength(0);
    }

    const afterBoundary = resolvePoliticsMonth({
      politics,
      characters,
      parentage: [],
      completedTeachings: [],
      monthIndex: 4,
      affectedCharacterIds: [],
    });
    expect(afterBoundary.ok).toBe(true);
    if (afterBoundary.ok) {
      expect(afterBoundary.politics.delegations).toHaveLength(0);
      expect(afterBoundary.events).toEqual([expect.objectContaining({
        type: 'delegation_revoked',
        budgetClass: 'politics_monthly',
        payload: expect.objectContaining({ delegationId: delegations[0]!.delegationId, reason: 'expiry' }),
      })]);
    }
  });

  it('changes control only for the controlled death and resolves based on heirs, not focus', () => {
    const characters = [
      makeCharacter(HOLDERS[0]!, { status: 'deceased' }),
      makeCharacter(HOLDERS[1]!),
      makeCharacter('character_child1'),
    ];
    const politics = makePoliticsState({ holders: HOLDERS, controlledCharacterId: HOLDERS[0]! });
    const parentage = [makeParentage('character_child1', [HOLDERS[0]!])];

    const controlledDeath = resolvePoliticsMonth({
      politics,
      characters,
      parentage,
      completedTeachings: [],
      monthIndex: 1,
      affectedCharacterIds: [actor(HOLDERS[0]!)],
    });
    expect(controlledDeath.ok).toBe(true);
    if (controlledDeath.ok) {
      expect(controlledDeath.events.filter((event) => event.type === 'controlled_character_changed'))
        .toEqual([expect.objectContaining({
          payload: {
            previousCharacterId: actor(HOLDERS[0]!),
            nextCharacterId: actor('character_child1'),
            reason: 'succession',
          },
        })]);
      expect(controlledDeath.events.some((event) => String(event.type) === 'legacy_focus_changed')).toBe(false);
    }

    const observerFallback = resolvePoliticsMonth({
      politics,
      characters: [makeCharacter(HOLDERS[0]!, { status: 'deceased' }), makeCharacter(HOLDERS[1]!)],
      parentage: [],
      completedTeachings: [],
      monthIndex: 1,
      affectedCharacterIds: [actor(HOLDERS[0]!)],
    });
    expect(observerFallback.ok).toBe(true);
    if (observerFallback.ok) {
      expect(observerFallback.politics.controlledCharacterId).toBeNull();
      expect(observerFallback.events.filter((event) => event.type === 'controlled_character_changed'))
        .toEqual([expect.objectContaining({
          payload: {
            previousCharacterId: actor(HOLDERS[0]!),
            nextCharacterId: null,
            reason: 'succession',
          },
        })]);
    }

    const noncontrolledDeath = resolvePoliticsMonth({
      politics,
      characters: [makeCharacter(HOLDERS[0]!), makeCharacter(HOLDERS[1]!, { status: 'deceased' })],
      parentage: [],
      completedTeachings: [],
      monthIndex: 1,
      affectedCharacterIds: [actor(HOLDERS[1]!)],
    });
    expect(noncontrolledDeath.ok).toBe(true);
    if (noncontrolledDeath.ok) {
      expect(noncontrolledDeath.events.some((event) => event.type === 'controlled_character_changed')).toBe(false);
    }
  });

  it('keeps cleanup, ordering and single-fill invariants for generated death sets', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: 11 }), { minLength: 6, maxLength: 6 }),
      fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
      fc.array(fc.record({
        officeIndex: fc.integer({ min: 0, max: 5 }),
        delegateIndex: fc.integer({ min: 0, max: 11 }),
        expiry: fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
        permissionMask: fc.integer({ min: 1, max: 3 }),
      }), { maxLength: 12 }),
      fc.integer({ min: 0, max: 24 }),
      fc.option(fc.integer({ min: 0, max: 11 }), { nil: null }),
      fc.integer({ min: 0, max: 10 }),
      (holderIndexes, affectedFlags, delegationSpecs, birthMonth, maybeControlledIndex, monthIndex) => {
        const pool = Array.from({ length: 12 }, (_, index) => generatedCharacterId(index));
        const affected = new Set(pool.filter((_, index) => affectedFlags[index]).map(String));
        const characters = pool.map((id, index) => makeCharacter(String(id), {
          status: affected.has(String(id)) ? 'deceased' : 'living',
          birthMonthIndex: (index + birthMonth) % 25,
        }));
        const holders = holderIndexes.map((index) => String(pool[index]));
        const delegations = delegationSpecs.map((spec, index) => makeDelegation({
          index,
          officeIndex: spec.officeIndex,
          grantorId: holders[spec.officeIndex]!,
          delegateId: String(pool[spec.delegateIndex]),
          expiresMonthIndex: spec.expiry,
          permissions: spec.permissionMask === 1
            ? [officePermissions(spec.officeIndex)[0]]
            : spec.permissionMask === 2
              ? [officePermissions(spec.officeIndex)[1]]
              : [...officePermissions(spec.officeIndex)],
        }));
        // Make every non-dead character a social child of up to four former
        // holders so vacancy and control heirs exist without inventing a second
        // ranking.
        const parentage = pool
          .filter((candidate) => !affected.has(String(candidate)))
          .map((candidate) => makeParentage(
            String(candidate),
            [],
            holders.filter((holder) => holder !== String(candidate)).slice(0, 4),
          ));
        const politics = makePoliticsState({
          holders,
          controlledCharacterId: maybeControlledIndex === null ? null : String(pool[maybeControlledIndex]),
          delegations,
        });
        const before = structuredClone(politics);

        const result = resolvePoliticsMonth({
          politics,
          characters,
          parentage,
          completedTeachings: [],
          monthIndex,
          affectedCharacterIds: [...affected].map(actor),
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(politics).toEqual(before);
        expect(result.events.length).toBeLessThanOrEqual(M3_POLITICS_MONTHLY_EVENT_CAP);

        const vacatedIndexes = result.events
          .filter(isOfficeVacated)
          .map((event) => event.payload.officeId);
        const filledIndexes = result.events.flatMap((event, index) => isOfficeFilled(event)
          ? [{ officeId: event.payload.officeId, index, nextHolderId: event.payload.nextHolderId }]
          : []);
        expect(filledIndexes.map((fill) => fill.officeId)).toEqual([...filledIndexes.map((fill) => fill.officeId)].sort());
        expect(new Set(filledIndexes.map((fill) => fill.nextHolderId)).size).toBe(filledIndexes.length);
        for (const fill of filledIndexes) {
          expect(vacatedIndexes).toContain(fill.officeId);
          expect(affected.has(String(fill.nextHolderId))).toBe(false);
          expect(result.politics.memberships).toContainEqual({
            officeId: fill.officeId,
            characterId: fill.nextHolderId,
            status: 'active',
          });
        }
        const lastCleanup = result.events.reduce((last, event, index) =>
          event.type === 'office_vacated' || event.type === 'delegation_revoked' ? index : last, -1);
        const firstFill = result.events.findIndex((event) => event.type === 'office_filled');
        if (firstFill >= 0) expect(firstFill).toBeGreaterThan(lastCleanup);

        for (const office of result.politics.offices) {
          if (office.holderId !== null) {
            expect(affected.has(String(office.holderId))).toBe(false);
            expect(characters.find((character) => character.characterId === office.holderId)?.status).toBe('living');
          }
        }
        for (const delegation of result.politics.delegations) {
          expect(affected.has(String(delegation.grantorId))).toBe(false);
          expect(affected.has(String(delegation.delegateId))).toBe(false);
          if (delegation.expiresMonthIndex !== null) {
            expect(delegation.expiresMonthIndex).toBeGreaterThanOrEqual(monthIndex);
          }
        }
        const revokedIds = result.events
          .filter(isDelegationRevoked)
          .map((event) => event.payload.delegationId);
        expect(new Set(revokedIds).size).toBe(revokedIds.length);

        const controlEvents = result.events.filter(isControlledChanged);
        const controlledBefore = maybeControlledIndex === null ? null : String(pool[maybeControlledIndex]);
        if (controlledBefore !== null && affected.has(controlledBefore)) {
          expect(controlEvents).toHaveLength(1);
          const next = controlEvents[0]!.payload.nextCharacterId;
          if (next !== null) {
            expect(affected.has(String(next))).toBe(false);
            expect(characters.find((character) => character.characterId === next)?.status).toBe('living');
          }
        } else {
          expect(controlEvents).toHaveLength(0);
        }
      },
    ), { seed: 20261203, numRuns: 80 });
  });
});
