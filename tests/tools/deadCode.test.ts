import path from 'node:path';
import ts from 'typescript';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  analyzeExports,
  applyAllowlist,
  formatReport,
  formatSummaryLine,
  parseAllowlist,
  type AllowlistEntry,
  type DeadCodeAnalysis,
  type DeadCodeExport,
} from '../../tools/dead-code-lib';

const PROJECT_ROOT = '/virtual/project';

function toAbsolute(relative: string): string {
  return path.resolve(PROJECT_ROOT, relative);
}

function createVirtualProgram(files: Record<string, string>): ts.Program {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    noLib: true,
    skipLibCheck: true,
    types: [],
  };
  const contents = new Map<string, string>();
  for (const [relative, content] of Object.entries(files)) contents.set(toAbsolute(relative), content);
  const defaultHost = ts.createCompilerHost(options);
  const normalize = (fileName: string) => (
    path.isAbsolute(fileName) ? path.normalize(fileName) : path.resolve(PROJECT_ROOT, fileName)
  );
  const host: ts.CompilerHost = {
    ...defaultHost,
    getSourceFile: (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
      const content = contents.get(normalize(fileName));
      if (content !== undefined) return ts.createSourceFile(fileName, content, languageVersionOrOptions, true);
      return defaultHost.getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
    },
    fileExists: (fileName) => contents.has(normalize(fileName)) || defaultHost.fileExists(fileName),
    readFile: (fileName) => contents.get(normalize(fileName)) ?? defaultHost.readFile(fileName),
    writeFile: () => undefined,
    getCurrentDirectory: () => PROJECT_ROOT,
  };
  return ts.createProgram({ rootNames: [...contents.keys()], options, host });
}

function analyze(files: Record<string, string>, allowlist: readonly AllowlistEntry[] = []): DeadCodeAnalysis {
  return analyzeExports(createVirtualProgram(files), { projectRoot: PROJECT_ROOT, allowlist });
}

function namesOf(exports: readonly DeadCodeExport[]): string[] {
  return exports.map((item) => `${item.file}#${item.name}`);
}

describe('dead-code export analysis on synthetic programs', () => {
  it('marks named imports, including aliases, as live and reports dead values plus type-only info', () => {
    const analysis = analyze({
      'src/a.ts': [
        'export const used = 1;',
        'export function dead() { return 2; }',
        'export interface OnlyType { x: number; }',
        'export type Alias = string;',
      ].join('\n'),
      'tests/a.test.ts': "import { used as renamed } from '../src/a';\nvoid renamed;\n",
    });

    expect(analysis.dead).toEqual([{ file: 'src/a.ts', line: 2, name: 'dead', kind: 'value' }]);
    expect(analysis.allowlisted).toEqual([]);
    expect(analysis.redundantExports).toEqual([]);
    expect(namesOf(analysis.typeOnlyUnused)).toEqual(['src/a.ts#OnlyType', 'src/a.ts#Alias']);
    expect(analysis.allowlistErrors).toEqual([]);
    expect(analysis.totalExports).toBe(4);
  });

  it('warns but does not fail when a value export is unused externally yet referenced inside its own file', () => {
    const analysis = analyze({
      'src/a.ts': [
        'export function helper() { return 1; }',
        'export function api() { return helper(); }',
      ].join('\n'),
      'tests/a.test.ts': "import { api } from '../src/a';\nvoid api;\n",
    });

    expect(analysis.dead).toEqual([]);
    expect(namesOf(analysis.redundantExports)).toEqual(['src/a.ts#helper']);
    const output = formatReport(analysis);
    expect(output).toContain('WARN src/a.ts:1 helper [value]');
    expect(output.trimEnd().split('\n').at(-1)).toBe(
      'dead-code: 0 dead, 0 allowlisted, 1 redundant-export warnings, 0 type-only unused (info)',
    );
  });

  it('propagates use through named re-export chains and leaves unreferenced names dead at each link', () => {
    const analysis = analyze({
      'src/leaf.ts': 'export const used = 1;\nexport const unused = 2;\n',
      'src/mid.ts': "export { used, unused } from './leaf';\n",
      'tests/t.test.ts': "import { used } from '../src/mid';\nvoid used;\n",
    });

    expect(namesOf(analysis.dead)).toEqual(['src/leaf.ts#unused', 'src/mid.ts#unused']);
    expect(namesOf(analysis.dead).every((name) => !name.endsWith('#used'))).toBe(true);
  });

  it('propagates use through export * chains without inventing dead exports on the barrel', () => {
    const analysis = analyze({
      'src/leaf.ts': 'export const used = 1;\nexport const unused = 2;\n',
      'src/barrel.ts': "export * from './leaf';\n",
      'tests/t.test.ts': "import { used } from '../src/barrel';\nvoid used;\n",
    });

    expect(namesOf(analysis.dead)).toEqual(['src/leaf.ts#unused']);
  });

  it('treats every export of a namespace-imported module as used', () => {
    const analysis = analyze({
      'src/a.ts': 'export const x = 1;\nexport function y() { return 2; }\n',
      'tests/t.test.ts': "import * as a from '../src/a';\nvoid a;\n",
    });

    expect(analysis.dead).toEqual([]);
    expect(namesOf(analysis.typeOnlyUnused)).toEqual([]);
  });

  it('treats every export of a dynamically imported module as used', () => {
    const analysis = analyze({
      'src/a.ts': 'export const x = 1;\nexport const y = 2;\n',
      'tests/t.test.ts': "export function load() { return import('../src/a'); }\n",
    });

    expect(analysis.dead).toEqual([]);
  });

  it('treats every export of an import() type-referenced module as used', () => {
    const analysis = analyze({
      'src/a.ts': 'export const x = 1;\nexport const y = 2;\n',
      'tests/t.test.ts': "export type Lazy = import('../src/a').x;\n",
    });

    expect(analysis.dead).toEqual([]);
  });

  it('exempts entry files from dead-export reporting', () => {
    const analysis = analyze({
      'src/app/main.ts': 'export const entryDead = 1;\n',
      'src/workers/m5Worker.ts': 'export const workerDead = 2;\n',
      'src/regular.ts': 'export const regularDead = 3;\n',
    });

    expect(namesOf(analysis.dead)).toEqual(['src/regular.ts#regularDead']);
  });

  it('resolves type-only re-exports without reporting them as dead values', () => {
    const analysis = analyze({
      'src/leaf.ts': 'export interface Shape { a: number; }\n',
      'src/mid.ts': [
        "export type { Shape } from './leaf';",
        "export { Shape as ShapeAlias } from './leaf';",
      ].join('\n'),
    });

    expect(analysis.dead).toEqual([]);
    expect(namesOf(analysis.typeOnlyUnused)).toEqual([
      'src/leaf.ts#Shape',
      'src/mid.ts#Shape',
      'src/mid.ts#ShapeAlias',
    ]);
    expect(analysis.typeOnlyUnused.every((item) => item.kind === 'type')).toBe(true);
  });

  it('propagates use through a local export list that re-exports an imported binding', () => {
    const analysis = analyze({
      'src/a.ts': 'export const value = 1;\n',
      'src/b.ts': "import { value as imported } from './a';\nexport { imported };\n",
      'tests/t.test.ts': "import { imported } from '../src/b';\nvoid imported;\n",
    });

    expect(analysis.dead).toEqual([]);
  });
});

describe('allowlist rules', () => {
  it('fails when an allowlist entry has a missing or empty reason', () => {
    const files = { 'src/a.ts': 'export const dead = 1;\n' };
    const badEntries: AllowlistEntry[] = [
      { file: 'src/a.ts', name: 'dead', reason: '' },
      { file: 'src/a.ts', name: 'dead', reason: '   ' },
      { file: 'src/a.ts', name: 'dead' },
    ];
    for (const entry of badEntries) {
      const analysis = analyze(files, [entry]);
      expect(namesOf(analysis.dead)).toEqual(['src/a.ts#dead']);
      expect(analysis.allowlisted).toEqual([]);
      expect(analysis.allowlistErrors).toHaveLength(1);
      expect(analysis.allowlistErrors[0]).toContain('src/a.ts#dead');
      expect(analysis.allowlistErrors[0]).toContain('missing or empty reason');
      const output = formatReport(analysis);
      expect(output).toContain('ERROR ');
      expect(output.trimEnd().split('\n').at(-1)).toBe(
        'dead-code: 1 dead, 0 allowlisted, 0 redundant-export warnings, 0 type-only unused (info)',
      );
    }
  });

  it('counts a valid allowlist entry as allowlisted and keeps the summary at zero dead', () => {
    const analysis = analyze(
      { 'src/a.ts': 'export const dead = 1;\n' },
      [{ file: 'src/a.ts', name: 'dead', reason: '冻结契约常量，文档引用' }],
    );

    expect(analysis.dead).toEqual([]);
    expect(namesOf(analysis.allowlisted)).toEqual(['src/a.ts#dead']);
    expect(analysis.allowlistErrors).toEqual([]);
    const output = formatReport(analysis);
    expect(output).toContain('ALLOWLISTED src/a.ts:1 dead [value]');
    expect(output.trimEnd().split('\n').at(-1)).toBe(
      'dead-code: 0 dead, 1 allowlisted, 0 redundant-export warnings, 0 type-only unused (info)',
    );
  });

  it('fails when an allowlist entry is stale because the export is used or missing', () => {
    const analysis = analyze(
      {
        'src/a.ts': 'export const used = 1;\n',
        'tests/t.test.ts': "import { used } from '../src/a';\nvoid used;\n",
      },
      [
        { file: 'src/a.ts', name: 'used', reason: 'old entry' },
        { file: 'src/a.ts', name: 'ghost', reason: 'old entry' },
      ],
    );

    expect(analysis.dead).toEqual([]);
    expect(analysis.allowlisted).toEqual([]);
    expect(analysis.allowlistErrors).toHaveLength(2);
    for (const error of analysis.allowlistErrors) expect(error).toContain('no longer a dead value export');
    expect(analysis.allowlistErrors.join('\n')).toContain('src/a.ts#used');
    expect(analysis.allowlistErrors.join('\n')).toContain('src/a.ts#ghost');
  });

  it('parses allowlist JSON defensively without validating reasons itself', () => {
    expect(parseAllowlist([{ file: 'src/a.ts', name: 'x', reason: 'r' }])).toEqual({
      entries: [{ file: 'src/a.ts', name: 'x', reason: 'r' }],
      errors: [],
    });
    expect(parseAllowlist([{ file: 'src/a.ts', name: 'x', reason: '' }])).toEqual({
      entries: [{ file: 'src/a.ts', name: 'x', reason: '' }],
      errors: [],
    });
    expect(parseAllowlist({})).toEqual({ entries: [], errors: ['allowlist: expected an array'] });
    expect(parseAllowlist([null, { file: 1, name: 'x' }, { file: 'src/a.ts', name: '  ' }])).toEqual({
      entries: [],
      errors: [
        'allowlist[0]: expected an object with non-empty string file and name',
        'allowlist[1]: expected an object with non-empty string file and name',
        'allowlist[2]: expected an object with non-empty string file and name',
      ],
    });
  });
});

describe('dead-code properties (fast-check)', () => {
  it('[PROP] formatSummaryLine preserves arbitrary counts and matches the fixed summary grammar', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 100_000 }),
        fc.nat({ max: 100_000 }),
        fc.nat({ max: 100_000 }),
        fc.nat({ max: 100_000 }),
        (dead, allowlisted, redundantWarnings, typeOnlyUnused) => {
          const line = formatSummaryLine({ dead, allowlisted, redundantWarnings, typeOnlyUnused });
          const match = /^dead-code: (\d+) dead, (\d+) allowlisted, (\d+) redundant-export warnings, (\d+) type-only unused \(info\)$/.exec(line);
          expect(match).not.toBeNull();
          expect(Number(match?.[1])).toBe(dead);
          expect(Number(match?.[2])).toBe(allowlisted);
          expect(Number(match?.[3])).toBe(redundantWarnings);
          expect(Number(match?.[4])).toBe(typeOnlyUnused);
        },
      ),
      { seed: 20261217, numRuns: 100 },
    );
  });

  it('[PROP] formatReport always ends with the summary line and emits one DEAD/ALLOWLISTED/WARN line per entry', () => {
    const token = fc.stringMatching(/^[a-z][a-z0-9_-]{0,10}$/u);
    const exportArb = fc.record({
      file: fc.tuple(fc.constantFrom('src', 'tests', 'tools'), token, token).map(([dir, file, ext]) => `${dir}/${file}.${ext}`),
      line: fc.integer({ min: 1, max: 100_000 }),
      name: token,
      kind: fc.constantFrom<'value' | 'type'>('value', 'type'),
    });
    fc.assert(
      fc.property(
        fc.array(exportArb, { maxLength: 8 }),
        fc.array(exportArb, { maxLength: 8 }),
        fc.array(exportArb, { maxLength: 8 }),
        fc.array(exportArb, { maxLength: 8 }),
        fc.array(fc.string({ maxLength: 12 }), { maxLength: 3 }),
        (dead, allowlisted, redundantExports, typeOnlyUnused, allowlistErrors) => {
          const report: DeadCodeAnalysis = {
            dead,
            allowlisted,
            redundantExports,
            typeOnlyUnused,
            allowlistErrors,
            totalExports: dead.length + allowlisted.length + redundantExports.length + typeOnlyUnused.length,
            externalZeroRefExports: dead.length + allowlisted.length + redundantExports.length + typeOnlyUnused.length,
          };
          const output = formatReport(report);
          const lines = output.trimEnd().split('\n');
          expect(lines.at(-1)).toBe(formatSummaryLine({
            dead: dead.length,
            allowlisted: allowlisted.length,
            redundantWarnings: redundantExports.length,
            typeOnlyUnused: typeOnlyUnused.length,
          }));
          expect(lines.filter((line) => line.startsWith('DEAD '))).toHaveLength(dead.length);
          expect(lines.filter((line) => line.startsWith('ALLOWLISTED '))).toHaveLength(allowlisted.length);
          expect(lines.filter((line) => line.startsWith('WARN '))).toHaveLength(redundantExports.length);
          for (const item of dead) {
            expect(output).toContain(`DEAD ${item.file}:${item.line} ${item.name} [value]`);
          }
        },
      ),
      { seed: 20261217, numRuns: 60 },
    );
  });

  it('[PROP] applyAllowlist partitions dead candidates by valid entries and never silently accepts bad or stale entries', () => {
    const fileArb = fc.constantFrom('src/a.ts', 'src/b.ts', 'src/other.ts');
    const nameArb = fc.constantFrom('a', 'b', 'c');
    const candidateArb = fc.record({
      file: fileArb,
      name: nameArb,
      line: fc.integer({ min: 1, max: 500 }),
      kind: fc.constant<'value'>('value'),
    });
    const reasonArb = fc.oneof(
      fc.constant(undefined),
      fc.constant(''),
      fc.constant('   '),
      fc.string({ minLength: 1, maxLength: 8 }),
    );
    const entryArb: fc.Arbitrary<AllowlistEntry> = fc.record({
      file: fileArb,
      name: nameArb,
      reason: reasonArb,
    }).map((entry) => entry as AllowlistEntry);
    fc.assert(
      fc.property(
        fc.array(candidateArb, { maxLength: 8 }),
        fc.array(entryArb, { maxLength: 8 }),
        (candidates, allowlist) => {
          const decision = applyAllowlist(candidates, allowlist);
          const candidateKeys = new Set(candidates.map((item) => `${item.file}#${item.name}`));
          const deadKeys = new Set(decision.dead.map((item) => `${item.file}#${item.name}`));
          const allowlistedKeys = new Set(decision.allowlisted.map((item) => `${item.file}#${item.name}`));
          const expectedAllowedKeys = new Set<string>();

          expect(decision.dead.length + decision.allowlisted.length).toBe(candidates.length);
          for (const key of deadKeys) expect(candidateKeys.has(key)).toBe(true);
          for (const key of allowlistedKeys) expect(candidateKeys.has(key)).toBe(true);
          for (const key of deadKeys) expect(allowlistedKeys.has(key)).toBe(false);

          for (const entry of allowlist) {
            const key = `${entry.file}#${entry.name}`;
            const validReason = typeof entry.reason === 'string' && entry.reason.trim().length > 0;
            const matchingErrors = decision.errors.filter((error) => error.includes(key));
            if (!validReason) {
              expect(matchingErrors.some((error) => error.includes('missing or empty reason'))).toBe(true);
            }
            if (!candidateKeys.has(key)) {
              expect(matchingErrors.some((error) => error.includes('no longer a dead value export'))).toBe(true);
            } else if (validReason) {
              expectedAllowedKeys.add(key);
            }
          }
          for (const key of candidateKeys) {
            if (expectedAllowedKeys.has(key)) {
              expect(allowlistedKeys.has(key)).toBe(true);
              expect(deadKeys.has(key)).toBe(false);
            } else {
              expect(deadKeys.has(key)).toBe(true);
              expect(allowlistedKeys.has(key)).toBe(false);
            }
          }
        },
      ),
      { seed: 20261217, numRuns: 100 },
    );
  });

  it('[PROP] named and star re-export chains propagate use only for the imported name', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom<'named' | 'star'>('named', 'star'), { maxLength: 3 }),
        fc.boolean(),
        (steps, useX) => {
          const files: Record<string, string> = {
            'src/m0.ts': 'export const a = 1;\nexport const x = 2;\nexport const y = 3;\n',
          };
          let previous = 'm0';
          steps.forEach((kind, index) => {
            const current = `m${index + 1}`;
            files[`src/${current}.ts`] = kind === 'named'
              ? `export { a, x, y } from './${previous}';\n`
              : `export * from './${previous}';\n`;
            previous = current;
          });
          files['src/consumer.ts'] = useX
            ? `import { x } from './${previous}';\nvoid x;\n`
            : 'const untouched = 1;\n';

          const analysis = analyze(files);
          const explicitModules = [
            'src/m0.ts',
            ...steps.flatMap((kind, index) => kind === 'named' ? [`src/m${index + 1}.ts`] : []),
          ];
          const expected: string[] = [];
          for (const file of explicitModules) {
            expected.push(`${file}#a`, `${file}#y`);
            if (!useX) expected.push(`${file}#x`);
          }
          expect(namesOf(analysis.dead).sort()).toEqual(expected.sort());
          expect(analysis.dead.every((item) => item.kind === 'value')).toBe(true);
          expect(analysis.allowlisted).toEqual([]);
        },
      ),
      { seed: 20261217, numRuns: 12 },
    );
  });
});
