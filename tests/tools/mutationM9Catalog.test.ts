import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { applyMutation, validateCatalog } from '../../tools/mutation-lib';
import {
  M6_MUTANTS,
  M7_MUTANTS,
  M8_MUTANTS,
  M9_MUTANTS,
  MUTANTS,
} from '../../tools/mutation-catalog';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('M9 mutation catalog (design §9 layer 3, test plan M9-T-32)', () => {
  it('registers exactly MUT-46..57 as twelve valid mutants disjoint from M5..M8', () => {
    expect(M9_MUTANTS).toHaveLength(12);
    expect(M9_MUTANTS.map((mutant) => mutant.id)).toEqual([
      'MUT-46', 'MUT-47', 'MUT-48', 'MUT-49', 'MUT-50', 'MUT-51',
      'MUT-52', 'MUT-53', 'MUT-54', 'MUT-55', 'MUT-56', 'MUT-57',
    ]);
    expect(validateCatalog(M9_MUTANTS, 12)).toEqual([]);
    expect(validateCatalog(M9_MUTANTS)).toEqual([]);
    expect(validateCatalog([...MUTANTS, ...M6_MUTANTS, ...M7_MUTANTS, ...M8_MUTANTS, ...M9_MUTANTS])).toEqual([]);
    expect(new Set(
      [...MUTANTS, ...M6_MUTANTS, ...M7_MUTANTS, ...M8_MUTANTS, ...M9_MUTANTS].map((mutant) => mutant.id),
    ).size).toBe(57);
  });

  it('covers the M9 rule surface and mod resolution: evaluate, monthly, score, effects, m9ModResolution', () => {
    const byFile = new Map<string, number>();
    for (const mutant of M9_MUTANTS) {
      byFile.set(mutant.file, (byFile.get(mutant.file) ?? 0) + 1);
      expect(mutant.file.startsWith('src/')).toBe(true);
      expect(existsSync(path.join(ROOT, mutant.file)), `${mutant.id} target must exist`).toBe(true);
      for (const test of mutant.tests) {
        expect(test.startsWith('tests/')).toBe(true);
        expect(existsSync(path.join(ROOT, test)), `${mutant.id} killer test must exist: ${test}`).toBe(true);
      }
    }
    expect(Object.fromEntries([...byFile.entries()].sort())).toEqual({
      'src/modding/m9ModResolution.ts': 2,
      'src/simulation/rules/effects.ts': 1,
      'src/simulation/rules/evaluate.ts': 3,
      'src/simulation/rules/monthly.ts': 4,
      'src/simulation/rules/score.ts': 2,
    });
  });

  it('finds every anchor exactly once in its target file and restores the reverse mutation', () => {
    for (const mutant of M9_MUTANTS) {
      const source = readFileSync(path.join(ROOT, mutant.file), 'utf8');
      const applied = applyMutation(source, mutant);
      expect(applied.ok, `${mutant.id} anchor must be unique in ${mutant.file}`).toBe(true);
      if (!applied.ok) continue;
      const reverse = applyMutation(applied.text, { find: mutant.replace, replace: mutant.find });
      expect(reverse.ok, `${mutant.id} reverse anchor must be unique`).toBe(true);
      if (reverse.ok) expect(reverse.text).toBe(source);
    }
  });

  it('registers the mutation:report:m9 script against the m9 catalog and artifacts/m9-mutation', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['mutation:report:m9']).toBe(
      'tsx tools/mutation-run.mts --out artifacts/m9-mutation --min-killed-rate 0.8 --catalog m9',
    );
    expect(pkg.scripts['mutation:report:m8']).toBe(
      'tsx tools/mutation-run.mts --out artifacts/m8-mutation --min-killed-rate 0.8 --catalog m8',
    );
  });
});
