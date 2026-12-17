import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { m5CharacterName, m5CharacterNameById } from '../../src/app/m5App';
import { localizeCharacterLabel, localizeContentKey } from '../../src/app/localization';
import type { M5CharacterRoster, M5CharacterRosterEntry } from '../../src/workers/m5Protocol';

const DUPLICATE_KEY = 'character.m5.01';
const UNIQUE_KEY = 'character.m5.02';
const RESERVED_UNIQUE_KEY = 'character.holder.s1';
const OTHER_KEYS = ['character.m5.03', 'character.m5.04', 'character.m5.05'] as const;

function entry(characterId: string, displayNameKey: string | null, templateId = 'shinobi-m5:character-01'): M5CharacterRosterEntry {
  return {
    characterId,
    templateId,
    displayNameKey,
    status: 'living',
    controlled: false,
    ageMonths: 12,
    birthMonthIndex: 0,
    deathMonthIndex: null,
    deathCause: null,
    locationId: 'shinobi-m1:location-hidden-leaf',
    professionId: null,
    professionDisplayNameKey: null,
    bloodlineId: null,
    bloodlineDisplayNameKey: null,
    clanId: null,
    isClanLeader: false,
    clanLeaderOf: [],
    officeIds: [],
    skillIds: [],
    health: {
      vitality: 100,
      energy: 100,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    },
    activity: null,
    openGoalCount: 0,
  };
}

function rosterOf(characters: readonly M5CharacterRosterEntry[]): M5CharacterRoster {
  return {
    revision: 0,
    monthIndex: 0,
    controlledCharacterId: characters[0]?.characterId ?? null,
    focusCharacterId: null,
    characters,
  };
}

function baseName(item: M5CharacterRosterEntry): string {
  if (item.displayNameKey !== null) return localizeContentKey(item.displayNameKey);
  return localizeCharacterLabel(item.characterId, item.templateId);
}

const generatedIdsArb = fc.oneof(
  fc.uniqueArray(fc.string({ minLength: 1, maxLength: 24 }), { minLength: 3, maxLength: 7 }),
  fc.record({
    prefixes: fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), { minLength: 3, maxLength: 7 }),
    sharedTail: fc.string({ minLength: 1, maxLength: 8 }),
  }).map(({ prefixes, sharedTail }) => prefixes.map((prefix) => `${prefix}${sharedTail}`)),
);

const generatedRosterArb = fc.record({
  ids: generatedIdsArb,
  extraKeys: fc.array(fc.constantFrom(...OTHER_KEYS), { minLength: 0, maxLength: 4 }),
}).map(({ ids, extraKeys }) => {
  const entries = ids.map((characterId, index) => {
    if (index < 2) return entry(characterId, DUPLICATE_KEY);
    if (index === 2) return entry(characterId, RESERVED_UNIQUE_KEY);
    const key = extraKeys[(index - 3) % Math.max(1, extraKeys.length)] ?? UNIQUE_KEY;
    return entry(characterId, key);
  });
  return entries;
});

describe('M5 character display-name disambiguation', () => {
  it('pins the 凌风 counterexample: duplicate records render stable, distinct labels and unique names stay untouched', () => {
    const dead = entry('character_ab7c3d30f576', DUPLICATE_KEY);
    const newborn = entry('character_10d6b8ca7c47', DUPLICATE_KEY);
    const unique = entry('character_ffffffffffff', UNIQUE_KEY);
    const roster = rosterOf([dead, newborn, unique]);

    expect(m5CharacterNameById(roster, dead.characterId)).toBe('凌风（30f576）');
    expect(m5CharacterNameById(roster, newborn.characterId)).toBe('凌风（ca7c47）');
    expect(m5CharacterNameById(roster, unique.characterId)).toBe('苏晴');

    expect(m5CharacterName(newborn, roster)).toBe('凌风（ca7c47）');
    expect(m5CharacterNameById(roster, newborn.characterId)).toBe(m5CharacterNameById(roster, newborn.characterId));

    const reversed = rosterOf([unique, newborn, dead]);
    expect(m5CharacterNameById(reversed, dead.characterId)).toBe('凌风（30f576）');
    expect(m5CharacterNameById(reversed, newborn.characterId)).toBe('凌风（ca7c47）');
  });

  it('extends the code past a shared characterId suffix so labels stay distinct', () => {
    const left = entry('character_a123456', DUPLICATE_KEY);
    const right = entry('character_b123456', DUPLICATE_KEY);
    const roster = rosterOf([left, right]);
    const leftLabel = m5CharacterNameById(roster, left.characterId);
    const rightLabel = m5CharacterNameById(roster, right.characterId);

    expect(leftLabel).not.toBe(rightLabel);
    expect(leftLabel.startsWith('凌风')).toBe(true);
    expect(rightLabel.startsWith('凌风')).toBe(true);
    expect(leftLabel).toBe('凌风（a123456）');
    expect(rightLabel).toBe('凌风（b123456）');
  });

  it('property: distinct character records render pairwise-distinct, deterministic labels while unique base names stay unchanged', () => {
    let collisionCases = 0;
    let uniqueCases = 0;
    fc.assert(fc.property(generatedRosterArb, (entries) => {
      const roster = rosterOf(entries);
      const labels = entries.map((item) => m5CharacterNameById(roster, item.characterId));
      expect(new Set(labels).size).toBe(entries.length);

      const byBase = new Map<string, string[]>();
      for (const item of entries) {
        const base = baseName(item);
        byBase.set(base, [...(byBase.get(base) ?? []), item.characterId]);
      }

      entries.forEach((item, index) => {
        const base = baseName(item);
        const group = byBase.get(base)!;
        const label = labels[index]!;
        expect(m5CharacterName(item, roster)).toBe(label);
        expect(m5CharacterNameById(roster, item.characterId)).toBe(label);
        if (group.length === 1) {
          uniqueCases += 1;
          expect(label).toBe(base);
        } else {
          collisionCases += 1;
          expect(label).not.toBe(base);
          expect(label.startsWith(base)).toBe(true);
        }
      });

      const reversed = rosterOf([...entries].reverse());
      for (const item of entries) {
        expect(m5CharacterNameById(reversed, item.characterId))
          .toBe(m5CharacterNameById(roster, item.characterId));
      }
    }), { seed: 20261216, numRuns: 200 });
    expect(collisionCases).toBeGreaterThan(0);
    expect(uniqueCases).toBeGreaterThan(0);
  });
});
