import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { applyMutation, validateCatalog } from '../../tools/mutation-lib';
import { M6_MUTANTS, M7_MUTANTS, M8_MUTANTS, MUTANTS } from '../../tools/mutation-catalog';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('M8 mutation catalog (design §10 layer 3, test plan M8-T-27)', () => {
  it('registers exactly MUT-36..45 as ten valid mutants disjoint from M5/M6/M7', () => {
    expect(M8_MUTANTS).toHaveLength(10);
    expect(M8_MUTANTS.map((mutant) => mutant.id)).toEqual([
      'MUT-36', 'MUT-37', 'MUT-38', 'MUT-39', 'MUT-40',
      'MUT-41', 'MUT-42', 'MUT-43', 'MUT-44', 'MUT-45',
    ]);
    expect(validateCatalog(M8_MUTANTS, 10)).toEqual([]);
    expect(validateCatalog(M8_MUTANTS).some((error) => error.includes('at least 12'))).toBe(true);
    expect(validateCatalog([...MUTANTS, ...M6_MUTANTS, ...M7_MUTANTS, ...M8_MUTANTS])).toEqual([]);
    expect(new Set([...MUTANTS, ...M6_MUTANTS, ...M7_MUTANTS, ...M8_MUTANTS].map((mutant) => mutant.id)).size).toBe(45);
  });

  it('covers the M8 rule surface: selection, prehistory, branches/snapshots, archive codec, legends', () => {
    const byFile = new Map<string, number>();
    for (const mutant of M8_MUTANTS) {
      byFile.set(mutant.file, (byFile.get(mutant.file) ?? 0) + 1);
      expect(mutant.file.startsWith('src/')).toBe(true);
      expect(existsSync(path.join(ROOT, mutant.file)), `${mutant.id} target must exist`).toBe(true);
      for (const test of mutant.tests) {
        expect(test.startsWith('tests/')).toBe(true);
        expect(existsSync(path.join(ROOT, test)), `${mutant.id} killer test must exist: ${test}`).toBe(true);
      }
    }
    expect(Object.fromEntries([...byFile.entries()].sort())).toEqual({
      'src/persistence/m8Archive.ts': 2,
      'src/persistence/m8Store.ts': 3,
      'src/simulation/core/m8WorldCreation.ts': 2,
      'src/simulation/history/legends.ts': 1,
      'src/simulation/history/selection.ts': 2,
    });
  });

  it('finds every anchor exactly once in its target file and restores the reverse mutation', () => {
    for (const mutant of M8_MUTANTS) {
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
