import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { applyMutation, validateCatalog } from '../../tools/mutation-lib';
import { M6_MUTANTS, M7_MUTANTS, MUTANTS } from '../../tools/mutation-catalog';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('M7 mutation catalog (design §7 layer 3, M7-T-27)', () => {
  it('registers exactly MUT-28..35 as eight valid mutants disjoint from M5/M6', () => {
    expect(M7_MUTANTS).toHaveLength(8);
    expect(M7_MUTANTS.map((mutant) => mutant.id)).toEqual([
      'MUT-28', 'MUT-29', 'MUT-30', 'MUT-31', 'MUT-32', 'MUT-33', 'MUT-34', 'MUT-35',
    ]);
    expect(validateCatalog(M7_MUTANTS, 8)).toEqual([]);
    expect(validateCatalog(M7_MUTANTS).some((error) => error.includes('at least 12'))).toBe(true);
    expect(validateCatalog([...MUTANTS, ...M6_MUTANTS, ...M7_MUTANTS])).toEqual([]);
    expect(new Set([...MUTANTS, ...M6_MUTANTS, ...M7_MUTANTS].map((mutant) => mutant.id)).size).toBe(35);
    for (const mutant of M7_MUTANTS) {
      expect(mutant.file.startsWith('src/simulation/supernatural/')).toBe(true);
      for (const test of mutant.tests) {
        expect(test.startsWith('tests/unit/supernatural/')).toBe(true);
      }
    }
  });

  it('finds every anchor exactly once in its target file and restores the reverse mutation', () => {
    for (const mutant of M7_MUTANTS) {
      const source = readFileSync(path.join(ROOT, mutant.file), 'utf8');
      const applied = applyMutation(source, mutant);
      expect(applied.ok, `${mutant.id} anchor must be unique in ${mutant.file}`).toBe(true);
      if (!applied.ok) continue;
      const reverse = applyMutation(applied.text, { find: mutant.replace, replace: mutant.find });
      expect(reverse.ok, `${mutant.id} reverse anchor must be unique`).toBe(true);
      if (reverse.ok) expect(reverse.text).toBe(source);
    }
  });
});
