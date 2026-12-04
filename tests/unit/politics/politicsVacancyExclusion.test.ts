import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  resolvePoliticsMonth,
  selectPoliticsSuccessionHeir,
} from '../../../src/simulation/politics/monthly';
import type {
  PoliticsOfficeFilledEvent,
  PoliticsOfficeVacatedEvent,
} from '../../../src/simulation/politics/types';
import {
  actor,
  generatedCharacterId,
  makeCharacter,
  makeParentage,
  makePoliticsState,
} from './fixtures';

const POOL_SIZE = 12;

const isOfficeVacated = (event: { type: string }): event is PoliticsOfficeVacatedEvent =>
  event.type === 'office_vacated';
const isOfficeFilled = (event: { type: string }): event is PoliticsOfficeFilledEvent =>
  event.type === 'office_filled';

function candidatePool(): string[] {
  return Array.from({ length: POOL_SIZE }, (_, index) => String(generatedCharacterId(index, 'candidate')));
}

describe('M3 politics mutually exclusive vacancy exclusion', () => {
  it('skips a lower-ID living incumbent of another office and fills from the free candidate', () => {
    const deadHolder = 'character_d01';
    const incumbent = 'character_b01';
    const freeCandidate = 'character_z01';
    const politics = makePoliticsState({
      holders: [deadHolder, null, incumbent, null, null, null],
      controlledCharacterId: null,
    });
    const characters = [
      makeCharacter(deadHolder, { status: 'deceased' }),
      makeCharacter(incumbent),
      makeCharacter(freeCandidate),
    ];
    // The incumbent sorts before the free candidate in the M2 ranking, so only
    // the mutually exclusive office rule can keep it out of the vacancy.
    const parentage = [
      makeParentage(incumbent, [], [deadHolder]),
      makeParentage(freeCandidate, [], [deadHolder]),
    ];

    // Negative control: without the office filter, the frozen ranking does pick
    // the lower-ID incumbent, so the reducer test below is discriminating.
    expect(selectPoliticsSuccessionHeir({
      characters,
      parentage,
      completedTeachings: [],
      relativeToId: actor(deadHolder),
      excludedCharacterIds: new Set(),
    })).toBe(actor(incumbent));

    const result = resolvePoliticsMonth({
      politics,
      characters,
      parentage,
      completedTeachings: [],
      monthIndex: 1,
      affectedCharacterIds: [actor(deadHolder)],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const filled = result.events.filter(isOfficeFilled);
    expect(filled.map((event) => event.payload.officeId)).toEqual([politics.offices[0]!.officeId]);
    expect(filled[0]!.payload.nextHolderId).toBe(actor(freeCandidate));
    expect(result.politics.offices[0]!.holderId).toBe(actor(freeCandidate));
    expect(result.politics.offices[2]!.holderId).toBe(actor(incumbent));
  });

  it('never fills a vacancy with a living incumbent of another office across generated permutations', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: POOL_SIZE - 1 }), { minLength: 6, maxLength: 6 }),
      fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
      fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { minLength: 6, maxLength: 6 }),
      (holderIndexes, rawDeathFlags, officeOrder) => {
        // Keep the scenario non-vacuous: one to four holders die, at least two
        // incumbents survive. Four deaths keeps every social-parent list legal.
        const deathFlags = [...rawDeathFlags];
        if (!deathFlags.some(Boolean)) deathFlags[0] = true;
        let deaths = 0;
        for (let index = 0; index < deathFlags.length; index += 1) {
          if (!deathFlags[index]) continue;
          deaths += 1;
          if (deaths > 4) deathFlags[index] = false;
        }

        const pool = candidatePool();
        const holdersByOffice: (string | null)[] = Array.from({ length: 6 }, () => null);
        for (let position = 0; position < 6; position += 1) {
          holdersByOffice[officeOrder[position]!] = pool[holderIndexes[position]!]!;
        }
        const preRunHolders = new Set(holderIndexes.map((index) => pool[index]!));
        const deceasedHolders = new Set(holderIndexes
          .filter((_, position) => deathFlags[position])
          .map((index) => pool[index]!));
        const survivingIncumbents = new Set(holderIndexes
          .filter((_, position) => !deathFlags[position])
          .map((index) => pool[index]!));

        const characters = pool.map((id) => makeCharacter(
          id,
          { status: deceasedHolders.has(id) ? 'deceased' : 'living' },
        ));
        // Every living candidate is a social child of each dead holder, so the
        // incumbent is an otherwise perfectly ranked heir that must still lose.
        const parentage = pool
          .filter((id) => !deceasedHolders.has(id))
          .map((id) => makeParentage(id, [], [...deceasedHolders].slice(0, 4)));
        const politics = makePoliticsState({ holders: holdersByOffice, controlledCharacterId: null });
        const before = structuredClone(politics);

        const result = resolvePoliticsMonth({
          politics,
          characters,
          parentage,
          completedTeachings: [],
          monthIndex: 2,
          affectedCharacterIds: [...deceasedHolders].map(actor),
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(politics).toEqual(before);

        const vacated = result.events.filter(isOfficeVacated);
        const filled = result.events.filter(isOfficeFilled);
        expect(vacated).toHaveLength(deceasedHolders.size);
        expect(filled).toHaveLength(deceasedHolders.size);
        expect(filled.map((event) => event.payload.officeId).sort())
          .toEqual(vacated.map((event) => event.payload.officeId).sort());
        expect(new Set(filled.map((event) => event.payload.nextHolderId)).size).toBe(filled.length);

        for (const event of filled) {
          const next = event.payload.nextHolderId;
          expect(survivingIncumbents.has(String(next))).toBe(false);
          expect(preRunHolders.has(String(next))).toBe(false);
          expect(deceasedHolders.has(String(next))).toBe(false);
        }
        for (const office of result.politics.offices) {
          const beforeHolder = before.offices.find((candidate) => candidate.officeId === office.officeId)!.holderId;
          if (beforeHolder !== null && survivingIncumbents.has(beforeHolder)) {
            expect(office.holderId).toBe(beforeHolder);
          }
        }
      },
    ), { seed: 20261203, numRuns: 100 });
  });
});
