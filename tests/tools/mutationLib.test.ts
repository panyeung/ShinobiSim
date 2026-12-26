import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  applyMutation,
  buildReport,
  classify,
  gate,
  groupKey,
  lineOf,
  renderMarkdown,
  runMutations,
  summarize,
  validateCatalog,
  type Mutant,
  type MutantResult,
  type MutationIo,
} from '../../tools/mutation-lib';
import { M6_MUTANTS, MUTANTS } from '../../tools/mutation-catalog';

const mutant = (overrides: Partial<Mutant> = {}): Mutant => ({
  id: 'MUT-01',
  file: 'src/simulation/core/rng.ts',
  find: 'a',
  replace: 'b',
  tests: ['tests/unit/rng.test.ts'],
  note: 'fixture',
  ...overrides,
});

const result = (id: string, status: MutantResult['status']): MutantResult => ({
  id,
  file: 'src/simulation/core/rng.ts',
  line: 1,
  find: 'a',
  replace: 'b',
  tests: ['tests/unit/rng.test.ts'],
  status,
  reason: null,
  durationMs: 1,
  failedTests: [],
});

describe('applyMutation', () => {
  it('replaces a unique single-line anchor', () => {
    const source = 'const a = 1;\nconst b = 2;\n';
    expect(applyMutation(source, { find: 'const a = 1;', replace: 'const a = 2;' })).toEqual({
      ok: true,
      text: 'const a = 2;\nconst b = 2;\n',
    });
  });

  it('replaces a unique multi-line anchor', () => {
    const source = 'if (x) {\n  return 1;\n}\nother();\n';
    expect(
      applyMutation(source, { find: 'if (x) {\n  return 1;\n}', replace: 'if (x) {\n  return 2;\n}' }),
    ).toEqual({ ok: true, text: 'if (x) {\n  return 2;\n}\nother();\n' });
  });

  it('refuses missing, ambiguous, empty and no-op mutations', () => {
    expect(applyMutation('abc abc', { find: 'abc', replace: 'x' })).toEqual({ ok: false, reason: 'AMBIGUOUS' });
    expect(applyMutation('abc', { find: 'zzz', replace: 'x' })).toEqual({ ok: false, reason: 'NOT_FOUND' });
    expect(applyMutation('abc', { find: '', replace: 'x' })).toEqual({ ok: false, reason: 'NOT_FOUND' });
    expect(applyMutation('abc', { find: 'abc', replace: 'abc' })).toEqual({ ok: false, reason: 'NOOP' });
  });

  it('round-trips a unique anchor through the reverse mutation', () => {
    const anchor = fc.array(fc.constantFrom('a', 'b', 'c'), { minLength: 1, maxLength: 5 }).map((chars) => chars.join(''));
    const filler = fc.array(fc.constantFrom('x', 'y', 'z'), { maxLength: 12 }).map((chars) => chars.join(''));
    fc.assert(
      fc.property(filler, filler, anchor, anchor, (prefix, suffix, find, replace) => {
        fc.pre(find !== replace);
        const source = `${prefix}${find}${suffix}`;
        const forward = applyMutation(source, { find, replace });
        expect(forward.ok).toBe(true);
        if (!forward.ok) return;
        const backward = applyMutation(forward.text, { find: replace, replace: find });
        expect(backward).toEqual({ ok: true, text: source });
      }),
      { seed: 20261216, numRuns: 200 },
    );
  });

  it('never returns text when the anchor is not unique or is a no-op', () => {
    const sourceGen = fc.array(fc.constantFrom('a', 'b', 'c', 'x'), { maxLength: 20 }).map((chars) => chars.join(''));
    const anchor = fc.array(fc.constantFrom('a', 'b', 'c'), { minLength: 1, maxLength: 4 }).map((chars) => chars.join(''));
    fc.assert(
      fc.property(sourceGen, anchor, anchor, (source, find, replace) => {
        const applied = applyMutation(source, { find, replace });
        if (!applied.ok) {
          expect(applied).not.toHaveProperty('text');
          expect(['NOT_FOUND', 'AMBIGUOUS', 'NOOP']).toContain(applied.reason);
        } else {
          expect(applied.text).not.toBe(source);
        }
      }),
      { seed: 20261216, numRuns: 200 },
    );
  });
});

describe('classify', () => {
  it('is total over arbitrary exit codes and flags', () => {
    fc.assert(
      fc.property(fc.integer(), fc.boolean(), fc.boolean(), (exitCode, timedOut, spawnError) => {
        const classified = classify({ exitCode, timedOut, spawnError });
        expect(['killed', 'survived', 'error']).toContain(classified.status);
        expect(classified.status === 'survived').toBe(exitCode === 0 && !timedOut && !spawnError);
        if (spawnError) expect(classified.status).toBe('error');
        if (classified.status === 'killed' && timedOut) expect(classified.reason).toBe('timeout');
      }),
      { seed: 20261216, numRuns: 300 },
    );
  });

  it('maps timeouts to killed and spawn problems to error', () => {
    expect(classify({ exitCode: null, timedOut: true, spawnError: false })).toEqual({ status: 'killed', reason: 'timeout' });
    expect(classify({ exitCode: 1, timedOut: true, spawnError: false })).toEqual({ status: 'killed', reason: 'timeout' });
    expect(classify({ exitCode: 1, timedOut: false, spawnError: false })).toEqual({ status: 'killed', reason: null });
    expect(classify({ exitCode: 0, timedOut: false, spawnError: false })).toEqual({ status: 'survived', reason: null });
    expect(classify({ exitCode: null, timedOut: false, spawnError: false })).toEqual({ status: 'error', reason: 'no-exit-code' });
    expect(classify({ exitCode: 0, timedOut: false, spawnError: true })).toEqual({ status: 'error', reason: 'spawn-error' });
  });
});

describe('summarize and gate', () => {
  it('satisfies count, rate and gate invariants across generated inputs', () => {
    const statusList = fc.array(fc.constantFrom('killed', 'survived', 'error'), { maxLength: 25 });
    const rate = fc.double({ min: 0, max: 1, noNaN: true });
    fc.assert(
      fc.property(statusList, rate, (statuses, minKilledRate) => {
        const summary = summarize(statuses.map((status) => ({ status })));
        expect(summary.counts.total).toBe(statuses.length);
        expect(summary.counts.killed + summary.counts.survived + summary.counts.error).toBe(summary.counts.total);
        expect(summary.killedRate).toBeGreaterThanOrEqual(0);
        expect(summary.killedRate).toBeLessThanOrEqual(1);
        const passed = gate({ counts: summary.counts, killedRate: summary.killedRate, minKilledRate });
        if (summary.counts.error > 0) expect(passed).toBe(false);
        if (statuses.length > 0 && summary.counts.killed === statuses.length) expect(passed).toBe(true);
        const stricter = Math.min(1, minKilledRate + 0.1);
        if (gate({ counts: summary.counts, killedRate: summary.killedRate, minKilledRate: stricter })) {
          expect(passed).toBe(true);
        }
      }),
      { seed: 20261216, numRuns: 300 },
    );
  });

  it('excludes errors from the denominator but never passes with any error', () => {
    const summary = summarize([{ status: 'killed' }, { status: 'killed' }, { status: 'survived' }, { status: 'error' }]);
    expect(summary).toEqual({ counts: { total: 4, killed: 2, survived: 1, error: 1 }, killedRate: 2 / 3 });
    expect(gate({ counts: summary.counts, killedRate: summary.killedRate, minKilledRate: 0.5 })).toBe(false);
    expect(gate({ counts: { total: 0, killed: 0, survived: 0, error: 0 }, killedRate: 0, minKilledRate: 0.8 })).toBe(false);
  });
});

describe('buildReport and renderMarkdown', () => {
  it('sorts mutants by id and computes schema, counts, rate and gate', () => {
    const report = buildReport({
      results: [result('MUT-02', 'survived'), result('MUT-01', 'killed'), result('MUT-03', 'error')],
      head: 'abc123',
      dirty: false,
      minKilledRate: 0.8,
      durationMs: 42,
      generatedAt: '2026-12-17T00:00:00.000Z',
    });
    expect(report.schema).toBe('mutation-report/1');
    expect(report.mutants.map((entry) => entry.id)).toEqual(['MUT-01', 'MUT-02', 'MUT-03']);
    expect(report.counts).toEqual({ total: 3, killed: 1, survived: 1, error: 1 });
    expect(report.killedRate).toBe(0.5);
    expect(report.gatePass).toBe(false);
    expect(report.head).toBe('abc123');
    expect(report.dirty).toBe(false);
    expect(report.minKilledRate).toBe(0.8);
    expect(report.durationMs).toBe(42);
    expect(report.generatedAt).toBe('2026-12-17T00:00:00.000Z');
  });

  it('renders every mutant id, escapes pipe characters and newlines, and lists survivors', () => {
    const results: MutantResult[] = [
      { ...result('MUT-01', 'killed'), find: 'a|b\nc', replace: 'd|e\r\nf', failedTests: ['tests/x.test.ts > bad | name'] },
      { ...result('MUT-02', 'survived'), find: 'x', replace: 'y' },
    ];
    const report = buildReport({
      results,
      head: 'abc123',
      dirty: true,
      minKilledRate: 0.8,
      durationMs: 1000,
      generatedAt: '2026-12-17T00:00:00.000Z',
    });
    const markdown = renderMarkdown(report);
    for (const entry of results) expect(markdown).toContain(entry.id);
    expect(markdown).toContain('a\\|b⏎c');
    expect(markdown).toContain('d\\|e⏎f');
    expect(markdown).toContain('## 存活（需 reviewer 判断是否补测试）');
    expect(markdown).toContain('MUT-02');
  });

  it('renders arbitrary strings without throwing and keeps one table row per mutant', () => {
    const spec = fc.record({
      id: fc.string(),
      file: fc.string(),
      find: fc.string(),
      replace: fc.string(),
      failed: fc.string(),
    });
    fc.assert(
      fc.property(fc.array(spec, { maxLength: 12 }), fc.string(), fc.boolean(), (specs, head, dirty) => {
        const results: MutantResult[] = specs.map((entry, index) => ({
          id: entry.id,
          file: entry.file,
          line: index + 1,
          find: entry.find,
          replace: entry.replace,
          tests: ['tests/x.test.ts'],
          status: 'killed',
          reason: null,
          durationMs: index,
          failedTests: [entry.failed],
        }));
        const markdown = renderMarkdown(buildReport({
          results,
          head,
          dirty,
          minKilledRate: 0.8,
          durationMs: 1,
          generatedAt: '2026-12-17T00:00:00.000Z',
        }));
        const tableLines = markdown.split('\n').filter((line) => line.startsWith('|'));
        expect(tableLines).toHaveLength(specs.length + 2);
        expect(markdown).toContain('## 存活（需 reviewer 判断是否补测试）');
      }),
      { seed: 20261216, numRuns: 100 },
    );
  });
});

describe('validateCatalog', () => {
  it('accepts the curated catalog', () => {
    expect(validateCatalog(MUTANTS)).toEqual([]);
  });

  it('accepts the 8-mutant M6 catalog only with its explicit minimum', () => {
    expect(M6_MUTANTS).toHaveLength(8);
    expect(validateCatalog(M6_MUTANTS, 8)).toEqual([]);
    expect(validateCatalog([...MUTANTS, ...M6_MUTANTS])).toEqual([]);
    expect(validateCatalog(M6_MUTANTS).some((error) => error.includes('at least 12'))).toBe(true);
    expect(validateCatalog(M6_MUTANTS, 9).some((error) => error.includes('at least 9'))).toBe(true);
  });

  it('rejects duplicate ids, no-ops, bad test paths, non-src files and short catalogs', () => {
    const twelve = Array.from({ length: 12 }, (_, index) => mutant({ id: `MUT-${String(index + 1).padStart(2, '0')}` }));
    expect(validateCatalog(twelve)).toEqual([]);
    expect(validateCatalog([]).some((error) => error.includes('at least 12'))).toBe(true);
    expect(validateCatalog(twelve.map((entry, index) => (index === 1 ? { ...entry, id: twelve[0]!.id } : entry))).some((error) => error.includes('duplicate'))).toBe(true);
    expect(validateCatalog(twelve.map((entry, index) => (index === 0 ? { ...entry, replace: entry.find } : entry))).some((error) => error.includes('differ'))).toBe(true);
    expect(validateCatalog(twelve.map((entry, index) => (index === 0 ? { ...entry, tests: ['tests/unit/rng.test.js'] } : entry))).some((error) => error.includes('invalid test'))).toBe(true);
    expect(validateCatalog(twelve.map((entry, index) => (index === 0 ? { ...entry, find: '' } : entry))).some((error) => error.includes('find must not be empty'))).toBe(true);
    expect(validateCatalog(twelve.map((entry, index) => (index === 0 ? { ...entry, tests: [] } : entry))).some((error) => error.includes('tests must not be empty'))).toBe(true);
    expect(validateCatalog(twelve.map((entry, index) => (index === 0 ? { ...entry, file: 'tools/x.ts' } : entry))).some((error) => error.includes('under src/'))).toBe(true);
  });
});

describe('lineOf and groupKey', () => {
  it('computes 1-based start lines and reports 0 for missing anchors', () => {
    expect(lineOf('a\nb\nc', 'c')).toBe(3);
    expect(lineOf('a\nbc\nd', 'bc')).toBe(2);
    expect(lineOf('abc', 'zzz')).toBe(0);
  });

  it('derives a group key independent of test order and duplicates', () => {
    expect(groupKey(['b.test.ts', 'a.test.ts', 'b.test.ts'])).toBe(groupKey(['a.test.ts', 'b.test.ts']));
  });
});

const addSource = 'function add(a, b) {\n  return a + b;\n}\n';

const addMutants = (): Mutant[] => [
  { id: 'MUT-A', file: 'add.js', find: 'a + b', replace: 'a - b', tests: ['tests/unit/add.test.ts'], note: 'must be killed' },
  { id: 'MUT-B', file: 'add.js', find: 'a + b', replace: 'b + a', tests: ['tests/unit/add.test.ts'], note: 'equivalent mutant' },
];

const memoryIo = (files: Record<string, string>, writes: { file: string; text: string }[] = []): MutationIo => {
  const store = new Map(Object.entries(files));
  return {
    readFile: (file) => {
      const text = store.get(file);
      if (text === undefined) throw new Error(`missing ${file}`);
      return text;
    },
    writeFile: (file, text) => {
      store.set(file, text);
      writes.push({ file, text });
    },
    exec: (tests) => {
      const source = store.get('add.js');
      if (source === undefined) throw new Error('missing add.js');
      // `new Function` is banned by lint (no-new-func), so evaluate the two
      // single-return mutants without dynamic code: `a + b` / `b + a` yield 3,
      // `a - b` yields -1.
      const value = source.includes('a - b') ? 1 - 2 : 1 + 2;
      const passed = value === 3 && tests.length > 0;
      return passed
        ? { exitCode: 0, timedOut: false, spawnError: false, failedTests: [] }
        : { exitCode: 1, timedOut: false, spawnError: false, failedTests: ['tests/unit/add.test.ts > add(1, 2) === 3'] };
    },
  };
};

describe('runMutations', () => {
  it('marks a behaviour-changing mutant killed and an equivalent mutant survived', () => {
    const store = { 'add.js': addSource };
    const writes: { file: string; text: string }[] = [];
    const results = runMutations(addMutants(), memoryIo(store, writes));
    expect(results.map((entry) => [entry.id, entry.status])).toEqual([
      ['MUT-A', 'killed'],
      ['MUT-B', 'survived'],
    ]);
    const [killed, survived] = results;
    expect(killed).toMatchObject({
      file: 'add.js',
      line: 2,
      find: 'a + b',
      replace: 'a - b',
      tests: ['tests/unit/add.test.ts'],
      failedTests: ['tests/unit/add.test.ts > add(1, 2) === 3'],
    });
    expect(survived).toMatchObject({ status: 'survived', reason: null, failedTests: [] });
    expect(writes.map((entry) => entry.text)).toEqual([
      'function add(a, b) {\n  return a - b;\n}\n',
      addSource,
      'function add(a, b) {\n  return b + a;\n}\n',
      addSource,
    ]);
  });

  it('restores the original file when exec throws and reports an error', () => {
    const store = new Map([['add.js', addSource]]);
    const writes: string[] = [];
    const io: MutationIo = {
      readFile: (file) => store.get(file) ?? '',
      writeFile: (file, text) => {
        store.set(file, text);
        writes.push(text);
      },
      exec: () => {
        throw new Error('vitest exploded');
      },
    };
    const results = runMutations(addMutants().slice(0, 1), io);
    expect(store.get('add.js')).toBe(addSource);
    expect(writes).toEqual(['function add(a, b) {\n  return a - b;\n}\n', addSource]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: 'error' });
    expect(results[0]!.reason).toContain('exec-threw');
  });

  it('marks mutants in baseline-red groups as error without touching files', () => {
    const store = { 'add.js': addSource };
    const writes: { file: string; text: string }[] = [];
    const baselineRedGroups = new Set([groupKey(['tests/unit/add.test.ts'])]);
    const results = runMutations(addMutants(), memoryIo(store, writes), { baselineRedGroups });
    expect(results.map((entry) => [entry.status, entry.reason])).toEqual([
      ['error', 'baseline-red'],
      ['error', 'baseline-red'],
    ]);
    expect(writes).toEqual([]);
  });

  it('marks missing or ambiguous anchors as error without writing', () => {
    const writes: { file: string; text: string }[] = [];
    const mutants: Mutant[] = [
      { id: 'MUT-C', file: 'add.js', find: 'missing anchor', replace: 'x', tests: ['tests/unit/add.test.ts'], note: '' },
      { id: 'MUT-D', file: 'add.js', find: 'a', replace: 'x', tests: ['tests/unit/add.test.ts'], note: '' },
    ];
    const results = runMutations(mutants, memoryIo({ 'add.js': addSource }, writes));
    expect(results.map((entry) => [entry.id, entry.status, entry.reason])).toEqual([
      ['MUT-C', 'error', 'NOT_FOUND'],
      ['MUT-D', 'error', 'AMBIGUOUS'],
    ]);
    expect(writes).toEqual([]);
  });
});

describe('curated mutant anchors', () => {
  it('contains 19 mutants whose anchors each appear exactly once in their target file', () => {
    expect(MUTANTS).toHaveLength(19);
    for (const entry of MUTANTS) {
      const source = readFileSync(path.resolve(process.cwd(), entry.file), 'utf8');
      const occurrences = source.split(entry.find).length - 1;
      expect(occurrences, `${entry.id} anchor occurrences in ${entry.file}`).toBe(1);
      expect(lineOf(source, entry.find), `${entry.id} anchor line`).toBeGreaterThan(0);
      expect(entry.replace, `${entry.id} replace differs`).not.toBe(entry.find);
    }
  });

  it('lists only test files that exist in this worktree', () => {
    for (const entry of MUTANTS) {
      expect(entry.tests.length, `${entry.id} tests`).toBeGreaterThan(0);
      for (const test of entry.tests) {
        expect(existsSync(path.resolve(process.cwd(), test)), `${entry.id} test ${test}`).toBe(true);
      }
    }
  });

  it('contains 8 M6 mutants (MUT-20..27) whose anchors each appear exactly once under src/simulation', () => {
    expect(M6_MUTANTS.map((entry) => entry.id)).toEqual([
      'MUT-20', 'MUT-21', 'MUT-22', 'MUT-23', 'MUT-24', 'MUT-25', 'MUT-26', 'MUT-27',
    ]);
    expect(new Set([...MUTANTS, ...M6_MUTANTS].map((entry) => entry.id)).size).toBe(27);
    for (const entry of M6_MUTANTS) {
      expect(entry.file.startsWith('src/simulation/'), `${entry.id} target file`).toBe(true);
      const source = readFileSync(path.resolve(process.cwd(), entry.file), 'utf8');
      const occurrences = source.split(entry.find).length - 1;
      expect(occurrences, `${entry.id} anchor occurrences in ${entry.file}`).toBe(1);
      expect(lineOf(source, entry.find), `${entry.id} anchor line`).toBeGreaterThan(0);
      expect(entry.replace, `${entry.id} replace differs`).not.toBe(entry.find);
      expect(entry.tests.length, `${entry.id} tests`).toBeGreaterThan(0);
      for (const test of entry.tests) {
        expect(existsSync(path.resolve(process.cwd(), test)), `${entry.id} test ${test}`).toBe(true);
      }
    }
  });
});
