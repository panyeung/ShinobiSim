import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  BOOTSTRAP_NOTICE,
  PROTECTED_APPROVAL_LINES,
  evaluateGateV2,
  evaluateProtectedChanges,
  evaluateTestIntegrity,
  formatToolsDiffStat,
  hasV2Contract,
  isProtectedPath,
  parseUnifiedDiff,
  requiredCheckIds,
} from '../../tools/v2-gate';
import type { DiffFileChange, GateV2Input, Manifest, ManifestCheck } from '../../tools/v2-gate';

const OPTIONS = { seed: 20261217, numRuns: 100 } as const;
const ARCHITECT_LINE = PROTECTED_APPROVAL_LINES[0];
const MANAGER_LINE = PROTECTED_APPROVAL_LINES[1];
const HEAD = 'abc1234';

function passingManifest(milestone: string): Manifest {
  const checks: ManifestCheck[] = requiredCheckIds(milestone).map((id, index) => ({
    id,
    command: `npm run ${id}`,
    exitCode: 0,
    durationMs: index,
    status: 'pass',
  }));
  return {
    milestone,
    head: HEAD,
    dirty: false,
    generatedAt: '2026-12-18T00:00:00.000Z',
    finishedAt: '2026-12-18T00:01:00.000Z',
    node: 'v26.12.1',
    checks,
  };
}

function v2Input(overrides: Partial<GateV2Input> = {}): GateV2Input {
  const milestone = overrides.milestone ?? 'm7';
  const manifest = overrides.manifest ?? passingManifest(milestone);
  const prHead = overrides.prHead ?? HEAD;
  return {
    pause: false,
    milestone,
    manifest,
    prHead,
    prChecks: [{ name: 'build', state: 'SUCCESS' }],
    ciRun: { databaseId: 1, headSha: HEAD, status: 'completed', conclusion: 'success' },
    prDiff: '',
    prComments: [],
    prDescription: '',
    bootstrap: false,
    ...overrides,
  };
}

interface PatchHunk {
  deletions?: readonly string[];
  additions?: readonly string[];
}

function makePatch(
  file: string,
  options: { added?: boolean; deleted?: boolean; hunks?: readonly PatchHunk[] } = {},
): string {
  const lines = [`diff --git a/${file} b/${file}`, 'index 0000000..1111111 100644'];
  lines.push(`--- ${options.added === true ? '/dev/null' : `a/${file}`}`);
  lines.push(`+++ ${options.deleted === true ? '/dev/null' : `b/${file}`}`);
  for (const [index, hunk] of (options.hunks ?? []).entries()) {
    const deletions = hunk.deletions ?? [];
    const additions = hunk.additions ?? [];
    lines.push(`@@ -${index + 1},${deletions.length} +${index + 1},${additions.length} @@`);
    for (const line of deletions) lines.push(`-${line}`);
    for (const addition of additions) lines.push(`+${addition}`);
  }
  return `${lines.join('\n')}\n`;
}

function changesOf(...patches: readonly string[]): DiffFileChange[] {
  return parseUnifiedDiff(patches.join(''));
}

function approvalComments(...bodies: readonly string[]): Array<{ body: string }> {
  return bodies.map((body) => ({ body }));
}

function hasExactLine(body: string, line: string): boolean {
  return body.split(/\r?\n/u).includes(line);
}

function approvalsSatisfied(comments: readonly { body: string }[]): boolean {
  const architect = comments.flatMap((comment, index) => (hasExactLine(comment.body, ARCHITECT_LINE) ? [index] : []));
  const manager = comments.flatMap((comment, index) => (hasExactLine(comment.body, MANAGER_LINE) ? [index] : []));
  return architect.some((left) => manager.some((right) => left !== right));
}

function referenceMissing(comments: readonly { body: string }[]): string[] {
  if (approvalsSatisfied(comments)) return [];
  const architect = comments.some((comment) => hasExactLine(comment.body, ARCHITECT_LINE));
  const manager = comments.some((comment) => hasExactLine(comment.body, MANAGER_LINE));
  if (architect && manager) return [ARCHITECT_LINE, MANAGER_LINE];
  const missing: string[] = [];
  if (!architect) missing.push(ARCHITECT_LINE);
  if (!manager) missing.push(MANAGER_LINE);
  return missing;
}

const PROTECTED_PATHS = [
  'tools/v2-gate.ts',
  'tools/merge-gate.mts',
  'tools/nested/deep.mts',
  'tools/check-docs.ts',
  'tools/golden-run.mts',
  'package.json',
  'tsconfig.json',
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.js',
  'vitest.config.mjs',
  'tests/unit/foo.test.ts',
  'tests/tools/mergeGate.test.ts',
  'tests/tools/docsInventory.test.ts',
  'tests/fixtures/golden-run-m6.json',
  'tests/fixtures/golden-run-m7.json',
  'eslint.rules.js',
  '.github/workflows/ci.yml',
  '.github/workflows/nested/nightly.yml',
  '.gitignore',
] as const;

const UNPROTECTED_PATHS = [
  'src/simulation/foo.ts',
  'src/app/main.ts',
  'README.md',
  'docs/M7_DESIGN.md',
  'package-lock.json',
  'package.json.bak',
  'nested/package.json',
  'vitest.config',
  'nested/vitest.config.ts',
  'testsx/a.test.ts',
  'tests-old/a.test.ts',
  'tools',
  'tests',
  'toolsx/file.ts',
  '.github/workflowsx/ci.yml',
  'golden-run-m6.json',
  'foo/tools/x.ts',
  'foo/tests/y.test.ts',
] as const;

describe('requiredCheckIds m7 registration', () => {
  it('[M7-P1] registers m7 with the eleven approved checks in canonical order', () => {
    expect([...requiredCheckIds('m7')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m7')).toHaveLength(11);
    expect(new Set(requiredCheckIds('m7')).size).toBe(11);
  });

  it('[M7-P1] still rejects any milestone outside m5.5, m6, m7, m8, m9, m10 and m11', () => {
    fc.assert(
      fc.property(
        fc.string().filter((milestone) => !['m5.5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11'].includes(milestone)),
        (milestone) => {
          expect(() => requiredCheckIds(milestone)).toThrow(/里程碑/u);
        },
      ),
      OPTIONS,
    );
    for (const unknown of ['m12', 'm5', 'M7', 'm7 ', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(() => requiredCheckIds(unknown)).toThrow(/里程碑/u);
    }
  });
});

describe('requiredCheckIds m8 registration', () => {
  it('[M8-P1] registers m8 with the twelve approved checks in canonical order', () => {
    expect([...requiredCheckIds('m8')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m8')).toHaveLength(12);
    expect(new Set(requiredCheckIds('m8')).size).toBe(12);
  });
});

describe('requiredCheckIds m9 registration', () => {
  it('[M8-MAINT] registers m9 with the thirteen approved checks in canonical order', () => {
    expect([...requiredCheckIds('m9')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m9')).toHaveLength(13);
    expect(new Set(requiredCheckIds('m9')).size).toBe(13);
  });
});

describe('requiredCheckIds m10 registration', () => {
  it('[M8-MAINT] registers m10 with the fourteen approved checks in canonical order', () => {
    expect([...requiredCheckIds('m10')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:m10',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m10')).toHaveLength(14);
    expect(new Set(requiredCheckIds('m10')).size).toBe(14);
  });
});

describe('requiredCheckIds m11 registration', () => {
  it('[M11-P0] registers m11 with the m10 fourteen checks plus smoke:m11 in canonical order', () => {
    expect([...requiredCheckIds('m11')]).toEqual([
      'docs:check',
      'typecheck',
      'lint',
      'test',
      'build',
      'smoke:headless',
      'smoke:m4',
      'smoke:m5',
      'smoke:m6',
      'smoke:m7',
      'smoke:m8',
      'smoke:m9',
      'smoke:m10',
      'smoke:m11',
      'smoke:browser',
    ]);
    expect(requiredCheckIds('m11')).toHaveLength(15);
    expect(new Set(requiredCheckIds('m11')).size).toBe(15);
    expect([...requiredCheckIds('m11')].filter((id) => id !== 'smoke:m11')).toEqual([...requiredCheckIds('m10')]);
  });
});

describe('protected whitelist', () => {
  it('[M7-P1] matches every protected path category and rejects nearby non-matches', () => {
    for (const file of PROTECTED_PATHS) expect(isProtectedPath(file)).toBe(true);
    for (const file of UNPROTECTED_PATHS) expect(isProtectedPath(file)).toBe(false);
  });

  it('[M7-P1] matches the documented path categories over generated paths', () => {
    const segments = fc.constantFrom(
      'tools',
      'tests',
      'src',
      '.github',
      'workflows',
      'vitest.config.ts',
      'package.json',
      'tsconfig.json',
      'eslint.rules.js',
      '.gitignore',
      'a',
      'A',
      'toolsx',
      'tests-old',
    );
    const arbPath = fc.array(segments, { minLength: 1, maxLength: 5 }).map((parts) => parts.join('/'));
    const reference = (file: string): boolean => {
      if (['package.json', 'tsconfig.json', 'eslint.rules.js', '.gitignore'].includes(file)) return true;
      if (file.startsWith('tools/') || file.startsWith('tests/') || file.startsWith('.github/workflows/')) return true;
      return /^vitest\.config\.[^/]+$/u.test(file);
    };
    fc.assert(
      fc.property(arbPath, (file) => {
        expect(isProtectedPath(file)).toBe(reference(file));
      }),
      OPTIONS,
    );
  });

  it('[M7-P1] requires both exact approval lines in two distinct comments when a protected path changes', () => {
    const changes = changesOf(makePatch('tools/v2-gate.ts', { hunks: [{ additions: ['// touched'] }] }));

    const none = evaluateProtectedChanges(changes, []);
    expect(none.required).toBe(true);
    expect(none.ok).toBe(false);
    expect(none.touched).toEqual(['tools/v2-gate.ts']);
    expect(none.missing).toEqual([ARCHITECT_LINE, MANAGER_LINE]);

    const architectOnly = evaluateProtectedChanges(changes, approvalComments(ARCHITECT_LINE));
    expect(architectOnly.ok).toBe(false);
    expect(architectOnly.missing).toEqual([MANAGER_LINE]);

    const managerOnly = evaluateProtectedChanges(changes, approvalComments(MANAGER_LINE));
    expect(managerOnly.ok).toBe(false);
    expect(managerOnly.missing).toEqual([ARCHITECT_LINE]);

    const both = evaluateProtectedChanges(changes, approvalComments(ARCHITECT_LINE, MANAGER_LINE));
    expect(both).toEqual({ required: true, touched: ['tools/v2-gate.ts'], missing: [], ok: true });

    const sameComment = evaluateProtectedChanges(changes, approvalComments(`${ARCHITECT_LINE}\n${MANAGER_LINE}`));
    expect(sameComment.ok).toBe(false);
    expect(sameComment.missing).toEqual([ARCHITECT_LINE, MANAGER_LINE]);
  });

  it('[M7-P1] does not accept lookalike approval lines (case, spacing, prose, CRLF is still a line break)', () => {
    const changes = changesOf(makePatch('package.json', { hunks: [{ additions: ['  "x": 1'] }] }));
    const lookalikes = [
      ` ${ARCHITECT_LINE}`,
      `${ARCHITECT_LINE} `,
      'Architect: change-approved',
      'architect: Change-approved',
      `note: ${ARCHITECT_LINE}`,
      `> ${ARCHITECT_LINE}`,
      'architect: change-approved.',
      ARCHITECT_LINE.replace(' ', '_'),
    ];
    for (const lookalike of lookalikes) {
      const result = evaluateProtectedChanges(changes, approvalComments(lookalike, MANAGER_LINE));
      expect(result.ok).toBe(false);
      expect(result.missing).toEqual([ARCHITECT_LINE]);
    }

    const crlf = evaluateProtectedChanges(
      changes,
      approvalComments(`${ARCHITECT_LINE}\r\nsome prose`, `${MANAGER_LINE}\r\nsome prose`),
    );
    expect(crlf.ok).toBe(true);
  });

  it('[M7-P1] approval matching over generated comment sets matches the exact-line two-comment rule', () => {
    const changes = changesOf(makePatch('tests/unit/foo.test.ts', { hunks: [{ additions: ['ok'] }] }));
    const bodies = fc.constantFrom(
      '',
      'plain comment',
      ARCHITECT_LINE,
      MANAGER_LINE,
      `${ARCHITECT_LINE}\nprose`,
      `prose\n${ARCHITECT_LINE}`,
      ` ${ARCHITECT_LINE}`,
      `${ARCHITECT_LINE} `,
      `${ARCHITECT_LINE}\n${MANAGER_LINE}`,
      `${ARCHITECT_LINE}\r\nprose`,
      ARCHITECT_LINE.toUpperCase(),
    );
    fc.assert(
      fc.property(fc.array(bodies, { maxLength: 5 }), (rawBodies) => {
        const comments = approvalComments(...rawBodies);
        const result = evaluateProtectedChanges(changes, comments);
        expect(result.required).toBe(true);
        expect(result.ok).toBe(approvalsSatisfied(comments));
        expect(result.missing).toEqual(referenceMissing(comments));
      }),
      OPTIONS,
    );
  });

  it('[M7-P1] needs no approval when no protected path changed, and forceApproval enforces it for bootstrap', () => {
    const safe = changesOf(makePatch('src/simulation/foo.ts', { hunks: [{ additions: ['export const x = 1;'] }] }));
    expect(evaluateProtectedChanges(safe, [])).toEqual({ required: false, touched: [], missing: [], ok: true });
    expect(evaluateProtectedChanges(safe, undefined)).toEqual({ required: false, touched: [], missing: [], ok: true });

    const forced = evaluateProtectedChanges(safe, [], { forceApproval: true });
    expect(forced.required).toBe(true);
    expect(forced.ok).toBe(false);
    expect(forced.missing).toEqual([ARCHITECT_LINE, MANAGER_LINE]);
    expect(evaluateProtectedChanges(safe, approvalComments(ARCHITECT_LINE, MANAGER_LINE), { forceApproval: true }).ok).toBe(true);
  });

  it('[M7-P1] fails closed on malformed comment payloads when approval is required', () => {
    const changes = changesOf(makePatch('tools/v2-gate.ts', { hunks: [{ additions: ['// touched'] }] }));
    for (const payload of [undefined, null, 42, 'text', {}, [null, 1, { body: 5 }, { body: null }]]) {
      const result = evaluateProtectedChanges(changes, payload);
      expect(result.ok).toBe(false);
      expect(result.missing).toEqual([ARCHITECT_LINE, MANAGER_LINE]);
    }
  });
});

describe('unified diff parser', () => {
  it('[M7-P1] parses modified, added, deleted and renamed files with hunk lines', () => {
    const diff = [
      makePatch('tools/v2-gate.ts', {
        hunks: [
          { deletions: ['old'], additions: ['new', 'two'] },
          { additions: ['only-add'] },
        ],
      }),
      makePatch('tests/unit/new.test.ts', { added: true, hunks: [{ additions: ['it("x", () => {});'] }] }),
      makePatch('tests/unit/old.test.ts', { deleted: true, hunks: [{ deletions: ['it("old", () => {});'] }] }),
      [
        'diff --git a/tests/unit/a.test.ts b/tests/unit/b.test.ts',
        'similarity index 100%',
        'rename from tests/unit/a.test.ts',
        'rename to tests/unit/b.test.ts',
        '',
      ].join('\n'),
    ].join('');
    const changes = parseUnifiedDiff(diff);
    expect(changes).toHaveLength(4);

    expect(changes[0]).toMatchObject({
      oldPath: 'tools/v2-gate.ts',
      newPath: 'tools/v2-gate.ts',
      status: 'modified',
    });
    expect(changes[0]!.hunks).toHaveLength(2);
    expect(changes[0]!.hunks[0]).toEqual({ deletions: ['old'], additions: ['new', 'two'] });
    expect(changes[0]!.hunks[1]).toEqual({ deletions: [], additions: ['only-add'] });

    expect(changes[1]).toMatchObject({ oldPath: null, newPath: 'tests/unit/new.test.ts', status: 'added' });
    expect(changes[2]).toMatchObject({ oldPath: 'tests/unit/old.test.ts', newPath: null, status: 'deleted' });
    expect(changes[3]).toMatchObject({
      oldPath: 'tests/unit/a.test.ts',
      newPath: 'tests/unit/b.test.ts',
      status: 'renamed',
    });
  });

  it('[M7-P1] is total over arbitrary strings and never counts file headers as hunk lines', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const parsed = parseUnifiedDiff(raw);
        expect(Array.isArray(parsed)).toBe(true);
        for (const file of parsed) {
          expect(['added', 'deleted', 'modified', 'renamed']).toContain(file.status);
          for (const hunk of file.hunks) {
            for (const line of hunk.additions) expect(typeof line).toBe('string');
            for (const line of hunk.deletions) expect(typeof line).toBe('string');
          }
        }
      }),
      { ...OPTIONS, numRuns: 200 },
    );
    expect(parseUnifiedDiff('')).toEqual([]);
    expect(parseUnifiedDiff('not a diff\njust text\n')).toEqual([]);

    const tricky = makePatch('src/experience.ts', {
      hunks: [{ deletions: ['--counter;'], additions: ['++counter;', 'normal();'] }],
    });
    const trickyParsed = parseUnifiedDiff(tricky);
    expect(trickyParsed).toHaveLength(1);
    expect(trickyParsed[0]!.hunks[0]).toEqual({
      deletions: ['--counter;'],
      additions: ['++counter;', 'normal();'],
    });
  });
});

describe('test integrity', () => {
  it('[M7-P1] rejects a newly added .skip or .only in a test file', () => {
    for (const token of ['.skip', '.only'] as const) {
      const diff = makePatch('tests/unit/a.test.ts', {
        hunks: [
          {
            deletions: ["it('a', () => { expect(1).toBe(1); });"],
            additions: [`it${token}('a', () => { expect(1).toBe(1); });`],
          },
        ],
      });
      const report = evaluateTestIntegrity(parseUnifiedDiff(diff), '');
      expect(report.ok).toBe(false);
      const joined = report.violations.join('\n');
      expect(joined).toContain(token);
      expect(joined).toContain('tests/unit/a.test.ts');
    }
  });

  it('[M7-P1] rejects any increase in skipped tests even without .skip/.only', () => {
    const added = makePatch('tests/unit/a.test.ts', {
      hunks: [{ additions: ["it.skipIf(true)('a', () => {});"] }],
    });
    const increased = evaluateTestIntegrity(parseUnifiedDiff(added), '');
    expect(increased.ok).toBe(false);
    expect(increased.violations.join('\n')).toContain('skipped 总数增加');

    const removed = makePatch('tests/unit/a.test.ts', {
      hunks: [{ deletions: ["it.skipIf(true)('a', () => {});"] }],
    });
    expect(evaluateTestIntegrity(parseUnifiedDiff(removed), '').ok).toBe(true);

    const rebalanced = makePatch('tests/unit/a.test.ts', {
      hunks: [
        {
          deletions: ["it.skip('old', () => {});"],
          additions: ['it.skipIf(true)(\'new\', () => {});'],
        },
      ],
    });
    expect(evaluateTestIntegrity(parseUnifiedDiff(rebalanced), '').ok).toBe(true);
  });

  it('[M7-P1] treats skipped count deltas over generated add/remove counts as net increases only', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), (added, removed) => {
        const diff = makePatch('tests/unit/a.test.ts', {
          hunks: [
            {
              additions: Array.from({ length: added }, (_, index) => `it.skipIf(true)('a${index}', () => {});`),
              deletions: Array.from({ length: removed }, (_, index) => `it.skipIf(false)('d${index}', () => {});`),
            },
          ],
        });
        const report = evaluateTestIntegrity(parseUnifiedDiff(diff), '');
        expect(report.ok).toBe(added <= removed);
        if (added > removed) expect(report.violations.join('\n')).toContain('skipped 总数增加');
      }),
      OPTIONS,
    );
  });

  it('[M7-P1] rejects lowered numRuns, accepts raised or equal numRuns and flags lowering to the default', () => {
    const replaceNumRuns = (oldValue: number, newValue: number): string => makePatch('tests/unit/a.test.ts', {
      hunks: [
        {
          deletions: [`}), { seed: 20261217, numRuns: ${oldValue} });`],
          additions: [`}), { seed: 20261217, numRuns: ${newValue} });`],
        },
      ],
    });
    const lowered = evaluateTestIntegrity(parseUnifiedDiff(replaceNumRuns(200, 100)), '');
    expect(lowered.ok).toBe(false);
    expect(lowered.violations.join('\n')).toContain('numRuns 下降');
    expect(lowered.violations.join('\n')).toContain('tests/unit/a.test.ts');

    expect(evaluateTestIntegrity(parseUnifiedDiff(replaceNumRuns(100, 200)), '').ok).toBe(true);
    expect(evaluateTestIntegrity(parseUnifiedDiff(replaceNumRuns(200, 200)), '').ok).toBe(true);
    expect(evaluateTestIntegrity(parseUnifiedDiff(replaceNumRuns(40, 8)), '').ok).toBe(false);

    const removedOption = makePatch('tests/unit/a.test.ts', {
      hunks: [
        {
          deletions: ['}), { seed: 20261217, numRuns: 200 });'],
          additions: ['}), { seed: 20261217 });'],
        },
      ],
    });
    const removedReport = evaluateTestIntegrity(parseUnifiedDiff(removedOption), '');
    expect(removedReport.ok).toBe(false);
    expect(removedReport.violations.join('\n')).toContain('numRuns 下降');

    const removedLowOption = makePatch('tests/unit/a.test.ts', {
      hunks: [
        {
          deletions: ['}), { seed: 20261217, numRuns: 40 });'],
          additions: ['}), { seed: 20261217 });'],
        },
      ],
    });
    expect(evaluateTestIntegrity(parseUnifiedDiff(removedLowOption), '').ok).toBe(true);
  });

  it('[M7-P1] numRuns property: a replacement hunk is red exactly when the new value is lower', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 500 }), fc.integer({ min: 1, max: 500 }), (oldRuns, newRuns) => {
        const diff = makePatch('tests/unit/prop.test.ts', {
          hunks: [
            {
              deletions: [`}), { seed: 1, numRuns: ${oldRuns} });`],
              additions: [`}), { seed: 1, numRuns: ${newRuns} });`],
            },
          ],
        });
        const report = evaluateTestIntegrity(parseUnifiedDiff(diff), '');
        expect(report.ok).toBe(newRuns >= oldRuns);
        if (newRuns < oldRuns) expect(report.violations.join('\n')).toContain('numRuns');
      }),
      OPTIONS,
    );
  });

  it('[M7-P1] rejects deleting a test file unless the PR body or comments carry a D record line', () => {
    const diff = makePatch('tests/unit/old.test.ts', {
      deleted: true,
      hunks: [{ deletions: ["it('old', () => {});"] }],
    });
    const changes = parseUnifiedDiff(diff);

    const missing = evaluateTestIntegrity(changes, '删了旧测试，结果更稳');
    expect(missing.ok).toBe(false);
    expect(missing.violations.join('\n')).toContain('删除测试文件');
    expect(missing.violations.join('\n')).toContain('tests/unit/old.test.ts');

    expect(evaluateTestIntegrity(changes, '删除旧测试。\nD38: M7 bounded escalation record allows removing it').ok).toBe(true);
    expect(evaluateTestIntegrity(changes, 'D36 记录删除旧测试').ok).toBe(true);

    const nonTest = makePatch('src/simulation/old.ts', {
      deleted: true,
      hunks: [{ deletions: ['export const old = 1;'] }],
    });
    expect(evaluateTestIntegrity(parseUnifiedDiff(nonTest), '').ok).toBe(true);

    const renamed = [
      'diff --git a/tests/unit/a.test.ts b/tests/unit/a.test.ts',
      'similarity index 100%',
      'rename from tests/unit/a.test.ts',
      'rename to tests/unit/renamed/a.test.ts',
      '',
    ].join('\n');
    expect(evaluateTestIntegrity(parseUnifiedDiff(renamed), '').ok).toBe(true);

    const renamedToSource = [
      'diff --git a/tests/unit/a.test.ts b/src/a.ts',
      'similarity index 100%',
      'rename from tests/unit/a.test.ts',
      'rename to src/a.ts',
      '',
    ].join('\n');
    const renamedOut = evaluateTestIntegrity(parseUnifiedDiff(renamedToSource), '');
    expect(renamedOut.ok).toBe(false);
    expect(renamedOut.violations.join('\n')).toContain('tests/unit/a.test.ts');
  });

  it('[M7-P1] property: a test-file deletion is green exactly when the record contains a D line', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }).filter((name) => /^[a-z]+$/u.test(name)), fc.boolean(), (name, hasRecord) => {
        const file = `tests/unit/${name}.test.ts`;
        const diff = makePatch(file, { deleted: true, hunks: [{ deletions: ["it('x', () => {});"] }] });
        const record = hasRecord ? `${name}\nDecision D7 recorded` : `${name} no decision here`;
        const report = evaluateTestIntegrity(parseUnifiedDiff(diff), record);
        expect(report.ok).toBe(hasRecord);
      }),
      OPTIONS,
    );
  });

  it('[M7-P1] ignores skip/numRuns-like text outside test code (source and docs)', () => {
    const docs = makePatch('docs/M7_DESIGN.md', {
      hunks: [{ additions: ['never add .skip or .only to tests', 'numRuns: 1 dropped'] }],
    });
    expect(evaluateTestIntegrity(parseUnifiedDiff(docs), '').ok).toBe(true);

    const source = makePatch('src/simulation/foo.ts', {
      hunks: [{ additions: ['const skip = { skip: true };', 'export const only = 1;'] }],
    });
    expect(evaluateTestIntegrity(parseUnifiedDiff(source), '').ok).toBe(true);

    const helper = makePatch('tests/unit/helpers/setup.ts', {
      hunks: [{ additions: ["it.only('helper', () => {});"] }],
    });
    const helperReport = evaluateTestIntegrity(parseUnifiedDiff(helper), '');
    expect(helperReport.ok).toBe(false);
    expect(helperReport.violations.join('\n')).toContain('.only');
    expect(helperReport.violations.join('\n')).toContain('tests/unit/helpers/setup.ts');
  });

  it('[M7-P1-FIX] ignores skip/only markers that only appear in strings, templates, comments or regex literals', () => {
    const harmlessAdditions = [
      "it('flags .skip and .only tokens', () => { expect(1).toBe(1); });",
      "expect(report.violations.join('\\n')).toContain('.skip');",
      "const marker = '.only';",
      'const tpl = `skip .only ${name} skip: true xit( it.skip(`;',
      'const quoted = "she said \\".only\\" and .skip";',
      "const literal = 'don\\'t .skip';",
      '// never use .skip or .only in this suite',
      '/* .skip .only skip: true xdescribe( */',
      "expect(text).toMatch(/\\.skip|\\.only/);",
      "const skipProse = 'skip: true xit( xdescribe(';",
    ];
    for (const addition of harmlessAdditions) {
      const diff = makePatch('tests/unit/a.test.ts', { hunks: [{ additions: [addition] }] });
      const report = evaluateTestIntegrity(parseUnifiedDiff(diff), '');
      expect(report).toEqual({ ok: true, violations: [] });
    }
  });

  it('[M7-P1-FIX] still rejects every real test-modifier call site after masking literals and comments', () => {
    const cases: ReadonlyArray<{ line: string; expected: string }> = [
      { line: "it.skip('a', () => {});", expected: '.skip' },
      { line: "it.only('a', () => {});", expected: '.only' },
      { line: "test.skip('a', () => {});", expected: '.skip' },
      { line: "test.only('a', () => {});", expected: '.only' },
      { line: "describe.skip('a', () => {});", expected: '.skip' },
      { line: "describe.only('a', () => {});", expected: '.only' },
      { line: "it.skipIf(true)('a', () => {});", expected: 'skipped 总数增加' },
      { line: "it('a', { skip: true }, () => {});", expected: 'skipped 总数增加' },
      { line: "xit('a', () => {});", expected: 'skipped 总数增加' },
      { line: "xtest('a', () => {});", expected: 'skipped 总数增加' },
      { line: "xdescribe('a', () => {});", expected: 'skipped 总数增加' },
      { line: "const s = 'ok'; it.only('a', () => {}); // .skip", expected: '.only' },
      { line: "const ratio = total / 2; it.skip('a', () => {});", expected: '.skip' },
    ];
    for (const { line, expected } of cases) {
      const diff = makePatch('tests/unit/a.test.ts', { hunks: [{ additions: [line] }] });
      const report = evaluateTestIntegrity(parseUnifiedDiff(diff), '');
      expect(report.ok).toBe(false);
      expect(report.violations.join('\n')).toContain(expected);
    }
  });

  it('[M7-P1-FIX2] rejects real modifiers inside template interpolation and after expression-ending literals with division', () => {
    const cases: ReadonlyArray<{ line: string; expected: string }> = [
      { line: 'const label = `${it.only("x", () => {})}`;', expected: '.only' },
      { line: 'const label = `${it.skip("x", () => {})}`;', expected: '.skip' },
      { line: 'const ratio = "x" / 2; it.only("x", () => {});', expected: '.only' },
      { line: "const ratio = 'x' / 2; it.skip('x', () => {});", expected: '.skip' },
      { line: 'const ratio = `x` / 2; it.only("x", () => {});', expected: '.only' },
      { line: 'const ratio = /x/ / 2; it.only("x", () => {});', expected: '.only' },
      { line: 'const nested = `a ${`b ${it.only("x", () => {})}`}`;', expected: '.only' },
      { line: 'const label = `a ${it.skip("x", () => {})} b`;', expected: '.skip' },
      { line: "const esc = `${'a\\'b' + it.only('x', () => {})}`;", expected: '.only' },
      { line: 'const obj = `${({ key: it.skip("x", () => {}) })}`;', expected: '.skip' },
    ];
    for (const { line, expected } of cases) {
      const report = evaluateTestIntegrity(
        parseUnifiedDiff(makePatch('tests/unit/a.test.ts', { hunks: [{ additions: [line] }] })),
        '',
      );
      expect(report.ok).toBe(false);
      expect(report.violations.join('\n')).toContain(expected);
    }
  });

  it('[M7-P1-FIX2] keeps plain text in strings and template raw text green while a plain it.only stays red', () => {
    const harmlessAdditions = [
      'const s = "see .skip and .only here";',
      "const s = 'see .skip and .only here';",
      'const t = `docs mention .only and .skip`;',
      'const nested = `raw ${1 + 2} .only ${"text .skip"} tail`;',
      'const escaped = `\\${it.only("x", () => {})}`;',
      'const escaped2 = `\\` .only \\${it.skip("x", () => {})}`;',
      'const ratio = "it.only( .skip(";',
      'const ratio = `it.only( .skip(`;',
    ];
    for (const addition of harmlessAdditions) {
      const diff = makePatch('tests/unit/a.test.ts', { hunks: [{ additions: [addition] }] });
      expect(evaluateTestIntegrity(parseUnifiedDiff(diff), '')).toEqual({ ok: true, violations: [] });
    }

    const plain = evaluateTestIntegrity(
      parseUnifiedDiff(makePatch('tests/unit/a.test.ts', {
        hunks: [{ additions: ['it.only("x", () => {});'] }],
      })),
      '',
    );
    expect(plain.ok).toBe(false);
    expect(plain.violations.join('\n')).toContain('.only');
  });

  it('[M7-P1-FIX] property: marker text inside string literals never counts as a skip or only', () => {
    const fragments = fc.constantFrom(
      '.skip', '.only', 'skip: true', 'xit(', 'xtest(', 'xdescribe(', 'it.skip(', 'it.only(',
      'test.skip(', 'describe.only(', 'skipIf', 'numRuns: 1', 'numRuns: 999', 'plain', ' ', '\\',
      "'", '`', '//', '/*', '(', ')', ';', '中',
    );
    const arbContent = fc.array(fragments, { maxLength: 12 }).map((parts) => parts.join(''));
    fc.assert(
      fc.property(arbContent, (content) => {
        const literal = JSON.stringify(content);
        const additions = [
          `it(${literal}, () => { expect(${literal}).toBeTruthy(); });`,
          `const s = ${literal};`,
        ];
        const report = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/prop.test.ts', { hunks: [{ additions }] })),
          '',
        );
        expect(report).toEqual({ ok: true, violations: [] });

        const red = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/prop.test.ts', {
            hunks: [{ additions: [`const s = ${literal}; it.only('x', () => {});`] }],
          })),
          '',
        );
        expect(red.ok).toBe(false);
        expect(red.violations.join('\n')).toContain('.only');
      }),
      OPTIONS,
    );
  });

  it('[M7-P1-FIX] property: marker text inside line or block comments never counts, real modifiers after them still do', () => {
    const fragments = fc.constantFrom(
      '.skip', '.only', 'skip: true', 'xit(', 'xdescribe(', 'it.skip(', 'it.only(', 'numRuns: 1',
      'plain', ' ', '\\', "'", '"', '`', '(', ')', ';', '中',
    );
    const arbContent = fc.array(fragments, { maxLength: 10 }).map((parts) => parts.join(''));
    fc.assert(
      fc.property(arbContent, (content) => {
        const commentOnly = `const ok = 1; // ${content}`;
        const blockOnly = `const ok = 2; /* ${content} */`;
        const report = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/comment.test.ts', {
            hunks: [{ additions: [commentOnly, blockOnly] }],
          })),
          '',
        );
        expect(report).toEqual({ ok: true, violations: [] });

        const real = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/comment.test.ts', {
            hunks: [{ additions: [`const ok = 3; // ${content}`, "test.skip('x', () => {});"] }],
          })),
          '',
        );
        expect(real.ok).toBe(false);
        expect(real.violations.join('\n')).toContain('.skip');
      }),
      OPTIONS,
    );
  });
  it('[M7-P1-FIX2] property: a real modifier inside template interpolation is always red (nested and escaped)', () => {
    const rawFragments = fc.constantFrom(
      '.skip', '.only', 'skip: true', 'xit(', 'xdescribe(', 'it.skip(', 'it.only(',
      'plain', ' ', ':', '中', '\\`', '\\$', '\\\\',
    );
    const arbRawText = fc.array(rawFragments, { maxLength: 4 }).map((parts) => parts.join(''));
    const modifiers: ReadonlyArray<{ expr: string; token: string }> = [
      { expr: 'it.only("x", () => {})', token: '.only' },
      { expr: 'it.skip("x", () => {})', token: '.skip' },
      { expr: "test.only('x', () => {})", token: '.only' },
      { expr: "test.skip('x', () => {})", token: '.skip' },
      { expr: "describe.only('x', () => {})", token: '.only' },
      { expr: "describe.skip('x', () => {})", token: '.skip' },
    ];
    const arbShape = fc.integer({ min: 0, max: 3 });
    fc.assert(
      fc.property(arbRawText, fc.constantFrom(...modifiers), arbShape, (before, modifier, shape) => {
        const inner = shape === 0
          ? modifier.expr
          : shape === 1
            ? `\`nested \${${modifier.expr}}\``
            : shape === 2
              ? `"a\\"b" + ${modifier.expr}`
              : `{ key: ${modifier.expr} }`;
        const line = `const tpl = \`${before}\${${inner}}tail\`;`;
        expect(line).toContain('${');
        expect(line).toContain(modifier.expr);
        expect(line).toContain(modifier.token);

        const report = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/tpl.test.ts', { hunks: [{ additions: [line] }] })),
          '',
        );
        expect(report.ok).toBe(false);
        expect(report.violations.join('\n')).toContain(modifier.token);
      }),
      { ...OPTIONS, numRuns: 200 },
    );
  });

  it('[M7-P1-FIX2] property: expression-ending literal + division never swallows a later real modifier', () => {
    const bodyFragments = fc.constantFrom('a', 'b', ' ', '1', '中', '[b/c]', '\\/', '\\d', '.skip', '.only');
    const arbRegexBody = fc.array(bodyFragments, { minLength: 1, maxLength: 4 })
      .map((parts) => parts.join(''));
    const arbLiteral = fc.oneof(
      fc.constantFrom("'x'", "'a\\'b'", '"x"', '"a\\"b"', '`x`', '`raw .only`', '`a ${1 + 2}`'),
      fc.tuple(arbRegexBody, fc.constantFrom('', 'g', 'u')).map(([body, flags]) => `/${body}/${flags}`),
    );
    const modifiers: ReadonlyArray<{ call: string; token: string }> = [
      { call: 'it.only("x", () => {})', token: '.only' },
      { call: 'it.skip("x", () => {})', token: '.skip' },
      { call: "test.only('x', () => {})", token: '.only' },
      { call: "describe.skip('x', () => {})", token: '.skip' },
      { call: "it.skipIf(true)('x', () => {})", token: 'skipped 总数增加' },
      { call: "xit('x', () => {})", token: 'skipped 总数增加' },
    ];
    fc.assert(
      fc.property(
        arbLiteral,
        fc.constantFrom(' / 2;', ' / divisor;', ' / (a + b);', ' / 2 / 3;'),
        fc.constantFrom(...modifiers),
        (literal, division, modifier) => {
          const line = `const ratio = ${literal}${division} ${modifier.call};`;
          expect(line).toContain(literal);
          expect(line).toMatch(/ \/ /u);
          expect(line.indexOf(modifier.call)).toBeGreaterThan(line.indexOf(literal));

          const report = evaluateTestIntegrity(
            parseUnifiedDiff(makePatch('tests/unit/division.test.ts', { hunks: [{ additions: [line] }] })),
            '',
          );
          expect(report.ok).toBe(false);
          expect(report.violations.join('\n')).toContain(modifier.token);
        },
      ),
      { ...OPTIONS, numRuns: 200 },
    );
  });

  it('[M7-P1-FIX2] property: marker text in plain strings and template raw text never counts (escapes included)', () => {
    const contentFragments = fc.constantFrom(
      '.skip', '.only', 'skip: true', 'xit(', 'xtest(', 'xdescribe(', 'it.skip(', 'it.only(',
      'skipIf', 'numRuns: 1', 'numRuns: 999', 'plain', ' ', '\\\\', "'", '"', '`', '//', '/*',
      '(', ')', ';', '中', '\n',
    );
    const arbContent = fc.array(contentFragments, { maxLength: 10 }).map((parts) => parts.join(''));
    const rawFragments = fc.constantFrom(
      '.skip', '.only', 'skip: true', 'xit(', 'xtest(', 'xdescribe(', 'it.skip(', 'it.only(',
      'skipIf', 'numRuns: 1', 'numRuns: 999', 'plain', ' ', '中', '{', '}', '\\`', '\\$', '\\\\',
    );
    const arbRawText = fc.array(rawFragments, { maxLength: 10 }).map((parts) => parts.join(''));
    fc.assert(
      fc.property(
        fc.constantFrom('.skip', '.only', 'skip: true', 'xit(', 'xdescribe(', 'it.skip(', 'it.only('),
        arbContent,
        arbRawText,
        (marker, content, raw) => {
          const quoted = JSON.stringify(`${marker} ${content}`);
          const rawTemplateLine = `const t = \`${marker}${raw}\`;`;
          const mixedLine = `const m = \`${marker}\${1 + 2}${raw}\`;`;
          expect(quoted).toContain(marker);
          expect(rawTemplateLine).toContain(marker);
          expect(rawTemplateLine).toContain('`');
          expect(mixedLine).toContain('${1 + 2}');

          const report = evaluateTestIntegrity(
            parseUnifiedDiff(makePatch('tests/unit/rawtext.test.ts', {
              hunks: [{ additions: [`const s = ${quoted};`, rawTemplateLine, mixedLine] }],
            })),
            '',
          );
          expect(report).toEqual({ ok: true, violations: [] });
        },
      ),
      OPTIONS,
    );
  });
  it('[M7-P1-FIX3] rejects postfix ++/-- and reserved member-property division that swallow a later real modifier (architect R3)', () => {
    const cases: ReadonlyArray<{ line: string; token: string; skipIncreases: boolean }> = [
      {
        line: 'let x=4; x++ / 2; it.only("x", () => {}); // trailing comment',
        token: '.only',
        skipIncreases: false,
      },
      {
        line: 'const obj={return:4}; obj.return / 2; it.only("x", () => {}); // trailing comment',
        token: '.only',
        skipIncreases: false,
      },
      {
        line: 'let x=4; x-- / 2; it.skip("x", () => {}); // trailing comment',
        token: '.skip',
        skipIncreases: true,
      },
      {
        line: 'const obj={return:4}; obj.return / 2; it.skip("x", () => {}); // trailing comment',
        token: '.skip',
        skipIncreases: true,
      },
    ];
    for (const { line, token, skipIncreases } of cases) {
      const report = evaluateTestIntegrity(
        parseUnifiedDiff(makePatch('tests/unit/probe.test.ts', { hunks: [{ additions: [line] }] })),
        '',
      );
      expect(report.ok).toBe(false);
      const joined = report.violations.join('\n');
      expect(joined).toContain(token);
      expect(joined).toContain('tests/unit/probe.test.ts');
      if (skipIncreases) expect(joined).toContain('skipped 总数增加');
    }
  });

  it('[M7-P1-FIX3] property: division after postfix or member-property tokens never swallows a later real modifier', () => {
    const arbPostfixPrefix = fc.constantFrom('++', '--').map((operator) => (
      `let n=4; n${operator} / 2;`
    ));
    const arbMemberPrefix = fc.tuple(
      fc.constantFrom(
        'return', 'throw', 'case', 'delete', 'void', 'typeof', 'instanceof',
        'in', 'of', 'new', 'yield', 'await', 'else', 'do',
      ),
      fc.constantFrom('dot', 'optional', 'chain', 'index'),
    ).map(([name, shape]) => {
      if (shape === 'optional') return `const obj={${name}:4}; obj?.${name} / 2;`;
      if (shape === 'chain') return `const obj={inner:{${name}:4}}; obj.inner.${name} / 2;`;
      if (shape === 'index') return `const arr=[{${name}:4}]; arr[0].${name} / 2;`;
      return `const obj={${name}:4}; obj.${name} / 2;`;
    });
    const arbPrefix = fc.oneof(arbPostfixPrefix, arbMemberPrefix);
    const modifiers = [
      { call: 'it.only("x", () => {})', token: '.only', skipIncreases: false },
      { call: 'it.skip("x", () => {})', token: '.skip', skipIncreases: true },
      { call: "test.only('x', () => {})", token: '.only', skipIncreases: false },
      { call: "describe.skip('x', () => {})", token: '.skip', skipIncreases: true },
    ] as const;
    const arbSuffix = fc.constantFrom(
      ' // trailing / comment',
      ' // trailing comment',
      '; const ratio = 8 / 2;',
      '; const ratio = 8 / 2; // trailing /',
    );
    fc.assert(
      fc.property(arbPrefix, fc.constantFrom(...modifiers), arbSuffix, (prefix, modifier, suffix) => {
        const line = `${prefix} ${modifier.call};${suffix}`;
        expect(line).toMatch(/ \/ /u);
        expect(line).toContain(modifier.call);
        expect(line).toContain(modifier.token);
        expect(line.lastIndexOf('/')).toBeGreaterThan(line.indexOf(modifier.call));

        const report = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/division-tokens.test.ts', { hunks: [{ additions: [line] }] })),
          '',
        );
        expect(report.ok).toBe(false);
        const joined = report.violations.join('\n');
        expect(joined).toContain(modifier.token);
        expect(joined).toContain('tests/unit/division-tokens.test.ts');
        if (modifier.skipIncreases) expect(joined).toContain('skipped 总数增加');

        const quoted = JSON.stringify(line);
        const rawText = line.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
        const controls = [
          `const quoted = ${quoted};`,
          `const raw = \`${rawText}\`;`,
        ];
        const controlReport = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/division-tokens.test.ts', { hunks: [{ additions: controls }] })),
          '',
        );
        expect(controlReport).toEqual({ ok: true, violations: [] });
      }),
      { ...OPTIONS, numRuns: 200 },
    );
  });

  it('[M7-P1-FIX4] rejects trailing-comma-less final skip/numRuns properties that parse as labels in isolation (architect R4)', () => {
    const skipOnly = makePatch('tests/unit/probe.test.ts', {
      hunks: [{ additions: ['  skip: true'] }],
    });
    const skipReport = evaluateTestIntegrity(parseUnifiedDiff(skipOnly), '');
    expect(skipReport.ok).toBe(false);
    expect(skipReport.violations).toEqual(['测试完整性: skipped 总数增加 (+1)']);

    const numRunsDrop = makePatch('tests/unit/probe.test.ts', {
      hunks: [
        {
          deletions: ['  numRuns: 200'],
          additions: ['  numRuns: 10'],
        },
      ],
    });
    const numRunsReport = evaluateTestIntegrity(parseUnifiedDiff(numRunsDrop), '');
    expect(numRunsReport.ok).toBe(false);
    expect(numRunsReport.violations).toEqual([
      '测试完整性: numRuns 下降: tests/unit/probe.test.ts (200 → 10)',
    ]);

    const commaRemoved = makePatch('tests/unit/probe.test.ts', {
      hunks: [
        {
          deletions: ['  skip: false,'],
          additions: ['  skip: true'],
        },
      ],
    });
    const commaReport = evaluateTestIntegrity(parseUnifiedDiff(commaRemoved), '');
    expect(commaReport.ok).toBe(false);
    expect(commaReport.violations).toEqual(['测试完整性: skipped 总数增加 (+1)']);

    const unchangedFalse = evaluateTestIntegrity(
      parseUnifiedDiff(makePatch('tests/unit/probe.test.ts', { hunks: [{ additions: ['  skip: false'] }] })),
      '',
    );
    expect(unchangedFalse).toEqual({ ok: true, violations: [] });
    const raisedRuns = evaluateTestIntegrity(
      parseUnifiedDiff(makePatch('tests/unit/probe.test.ts', {
        hunks: [{ deletions: ['  numRuns: 10'], additions: ['  numRuns: 200'] }],
      })),
      '',
    );
    expect(raisedRuns).toEqual({ ok: true, violations: [] });

    const quotedSkip = evaluateTestIntegrity(
      parseUnifiedDiff(makePatch('tests/unit/probe.test.ts', { hunks: [{ additions: ['  "skip": true'] }] })),
      '',
    );
    expect(quotedSkip).toEqual({ ok: false, violations: ['测试完整性: skipped 总数增加 (+1)'] });
    const quotedNumRuns = evaluateTestIntegrity(
      parseUnifiedDiff(makePatch('tests/unit/probe.test.ts', {
        hunks: [{ deletions: ["  'numRuns': 200"], additions: ["  'numRuns': 10"] }],
      })),
      '',
    );
    expect(quotedNumRuns).toEqual({
      ok: false,
      violations: ['测试完整性: numRuns 下降: tests/unit/probe.test.ts (200 → 10)'],
    });
  });

  const contextSource = (context: string, line: string): string => {
    if (context === 'it-options') return `it("probe", {\n${line}\n}, () => {});`;
    if (context === 'test-options') return `test("probe", {\n${line}\n}, () => {});`;
    if (context === 'fc.assert-options') return `fc.assert(property, {\n${line}\n});`;
    return `const options = {\n${line}\n};`;
  };

  it('[M7-P1-FIX4] property: trailing-comma-less final skip property stays red in call and object contexts', () => {
    const indentArb = fc.constantFrom('  ', '    ', '      ', '\t');
    const contextArb = fc.constantFrom('it-options', 'test-options', 'fc.assert-options', 'object-literal');
    const keyArb = fc.constantFrom('skip', '"skip"', "'skip'");
    const flagArb = fc.boolean();
    let noCommaAdded = 0;
    let withCommaAdded = 0;
    let quotedNoCommaAdded = 0;
    let callContext = 0;
    let objectContext = 0;

    fc.assert(
      fc.property(indentArb, contextArb, keyArb, flagArb, flagArb, (indent, context, key, oldComma, newComma) => {
        const deletion = `${indent}${key}: false${oldComma ? ',' : ''}`;
        const addition = `${indent}${key}: true${newComma ? ',' : ''}`;
        const source = contextSource(context, addition);

        // Reachability: the generated property is the final member of its object/call context,
        // indented, with or without a trailing comma.
        expect(source).toContain(`${addition}\n}`);
        expect(addition).toMatch(/^[ \t]+(?:"skip"|'skip'|skip): true,?$/u);
        expect(addition.endsWith(',')).toBe(newComma);
        expect(deletion.endsWith(',')).toBe(oldComma);
        if (newComma) withCommaAdded += 1;
        else noCommaAdded += 1;
        if (key !== 'skip' && !newComma) quotedNoCommaAdded += 1;
        if (context === 'object-literal') objectContext += 1;
        else callContext += 1;

        const report = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/skip-options.test.ts', {
            hunks: [{ deletions: [deletion], additions: [addition] }],
          })),
          '',
        );
        expect(report.ok).toBe(false);
        expect(report.violations).toEqual(['测试完整性: skipped 总数增加 (+1)']);

        const rawText = addition.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
        const controls = [
          `const quoted = ${JSON.stringify(addition)};`,
          `const template = \`${rawText}\`;`,
          'const pattern = /skip: true/u;',
          `// ${addition.trim()}`,
        ];
        const controlReport = evaluateTestIntegrity(
          parseUnifiedDiff(makePatch('tests/unit/skip-options.test.ts', { hunks: [{ additions: controls }] })),
          '',
        );
        expect(controlReport).toEqual({ ok: true, violations: [] });
      }),
      { ...OPTIONS, numRuns: 200 },
    );

    expect(noCommaAdded).toBeGreaterThan(0);
    expect(withCommaAdded).toBeGreaterThan(0);
    expect(quotedNoCommaAdded).toBeGreaterThan(0);
    expect(callContext).toBeGreaterThan(0);
    expect(objectContext).toBeGreaterThan(0);
  });

  it('[M7-P1-FIX4] property: trailing-comma-less final numRuns property stays red when lowered', () => {
    const indentArb = fc.constantFrom('  ', '    ', '      ', '\t');
    const contextArb = fc.constantFrom('fc.assert-options', 'it-options', 'object-literal');
    const keyArb = fc.constantFrom('numRuns', '"numRuns"', "'numRuns'");
    const flagArb = fc.boolean();
    const runsArb = fc.integer({ min: 2, max: 1000 }).chain((before) => fc.tuple(
      fc.constant(before),
      fc.integer({ min: 1, max: before - 1 }),
    ));
    let noCommaAdded = 0;
    let withCommaAdded = 0;
    let quotedNoCommaAdded = 0;
    let callContext = 0;
    let objectContext = 0;

    fc.assert(
      fc.property(
        indentArb,
        contextArb,
        keyArb,
        flagArb,
        flagArb,
        runsArb,
        (indent, context, key, oldComma, newComma, [before, after]) => {
          const deletion = `${indent}${key}: ${before}${oldComma ? ',' : ''}`;
          const addition = `${indent}${key}: ${after}${newComma ? ',' : ''}`;
          const source = contextSource(context, addition);

          expect(after).toBeLessThan(before);
          expect(source).toContain(`${addition}\n}`);
          expect(addition).toMatch(/^[ \t]+(?:"numRuns"|'numRuns'|numRuns): \d+,?$/u);
          expect(addition.endsWith(',')).toBe(newComma);
          expect(deletion.endsWith(',')).toBe(oldComma);
          if (newComma) withCommaAdded += 1;
          else noCommaAdded += 1;
          if (key !== 'numRuns' && !newComma) quotedNoCommaAdded += 1;
          if (context === 'object-literal') objectContext += 1;
          else callContext += 1;

          const report = evaluateTestIntegrity(
            parseUnifiedDiff(makePatch('tests/unit/num-runs-options.test.ts', {
              hunks: [{ deletions: [deletion], additions: [addition] }],
            })),
            '',
          );
          expect(report.ok).toBe(false);
          expect(report.violations).toEqual([
            `测试完整性: numRuns 下降: tests/unit/num-runs-options.test.ts (${before} → ${after})`,
          ]);

          const rawText = addition.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
          const controls = [
            `const quoted = ${JSON.stringify(addition)};`,
            `const template = \`${rawText}\`;`,
            'const pattern = /numRuns: \\d+/u;',
            `// ${addition.trim()}`,
          ];
          const controlReport = evaluateTestIntegrity(
            parseUnifiedDiff(makePatch('tests/unit/num-runs-options.test.ts', { hunks: [{ additions: controls }] })),
            '',
          );
          expect(controlReport).toEqual({ ok: true, violations: [] });
        },
      ),
      { ...OPTIONS, numRuns: 200 },
    );

    expect(noCommaAdded).toBeGreaterThan(0);
    expect(withCommaAdded).toBeGreaterThan(0);
    expect(quotedNoCommaAdded).toBeGreaterThan(0);
    expect(callContext).toBeGreaterThan(0);
    expect(objectContext).toBeGreaterThan(0);
  });
});

describe('tools source contract and diff stat', () => {
  it('[M7-P1] detects the v2 contract only from an exported requiredCheckIds', () => {
    const current = readFileSync(new URL('../../tools/v2-gate.ts', import.meta.url), 'utf8');
    expect(hasV2Contract(current)).toBe(true);
    expect(hasV2Contract('// requiredCheckIds lives elsewhere\nexport function gate() {}')).toBe(false);
    expect(hasV2Contract('export const requiredCheckIds = () => [];')).toBe(true);
    expect(hasV2Contract('export { requiredCheckIds } from "./other";')).toBe(true);
    expect(hasV2Contract('export async function requiredCheckIds() {}')).toBe(true);
    expect(hasV2Contract('')).toBe(false);
  });

  it('[M7-P1] reports the tools/** diff stat for bootstrap output', () => {
    const changes = changesOf(
      makePatch('src/simulation/a.ts', { hunks: [{ deletions: ['old'], additions: ['new'] }] }),
      makePatch('tools/v2-gate.ts', { hunks: [{ deletions: ['old'], additions: ['new', 'two'] }] }),
      makePatch('tools/merge-gate.mts', { hunks: [{ additions: ['x'] }] }),
    );
    const stat = formatToolsDiffStat(changes);
    expect(stat).toContain('tools/** diff stat: 2 files');
    expect(stat).toContain('tools/v2-gate.ts (+2 -1)');
    expect(stat).toContain('tools/merge-gate.mts (+1 -0)');
    expect(stat).not.toContain('src/simulation/a.ts');
    expect(formatToolsDiffStat([])).toBe('tools/** diff stat: 0 files');
    expect(BOOTSTRAP_NOTICE).toBe('bootstrap: main tools pre-v2 → evaluating with PR-head tools');
  });
});

describe('evaluateGateV2', () => {
  it('[M7-P1] passes m7 with an ordinary diff and no approval comments, and blocks protected paths without approvals', () => {
    const ordinary = makePatch('src/simulation/foo.ts', { hunks: [{ additions: ['export const x = 1;'] }] });
    expect(evaluateGateV2(v2Input({ prDiff: ordinary }))).toEqual({ green: true, reasons: [] });

    const protectedDiff = makePatch('tools/v2-gate.ts', { hunks: [{ additions: ['export const x = 1;'] }] });
    const blocked = evaluateGateV2(v2Input({ prDiff: protectedDiff }));
    expect(blocked.green).toBe(false);
    const joined = blocked.reasons.join('\n');
    expect(joined).toContain('保护白名单');
    expect(joined).toContain(ARCHITECT_LINE);
    expect(joined).toContain(MANAGER_LINE);
    expect(joined).toContain('tools/v2-gate.ts');

    const approved = evaluateGateV2(v2Input({
      prDiff: protectedDiff,
      prComments: approvalComments(ARCHITECT_LINE, MANAGER_LINE),
    }));
    expect(approved).toEqual({ green: true, reasons: [] });

    const sameComment = evaluateGateV2(v2Input({
      prDiff: protectedDiff,
      prComments: approvalComments(`${ARCHITECT_LINE}\n${MANAGER_LINE}`),
    }));
    expect(sameComment.green).toBe(false);
    expect(sameComment.reasons.join('\n')).toContain('保护白名单');
  });

  it('[M7-P1] bootstrap forces dual approval even when no protected path changed', () => {
    const ordinary = makePatch('src/simulation/foo.ts', { hunks: [{ additions: ['export const x = 1;'] }] });
    const missing = evaluateGateV2(v2Input({ prDiff: ordinary, bootstrap: true }));
    expect(missing.green).toBe(false);
    expect(missing.reasons.join('\n')).toContain('保护白名单');
    expect(missing.reasons.join('\n')).toContain(ARCHITECT_LINE);
    expect(missing.reasons.join('\n')).toContain(MANAGER_LINE);

    const approved = evaluateGateV2(v2Input({
      prDiff: ordinary,
      bootstrap: true,
      prComments: approvalComments(ARCHITECT_LINE, MANAGER_LINE),
    }));
    expect(approved).toEqual({ green: true, reasons: [] });
  });

  it('[M7-P1] integrates test integrity violations into the gate and reads D records from body or comments', () => {
    const approvals = approvalComments(ARCHITECT_LINE, MANAGER_LINE);
    const skipDiff = makePatch('tests/unit/a.test.ts', {
      hunks: [
        {
          deletions: ["it('a', () => {});"],
          additions: ["it.skip('a', () => {});"],
        },
      ],
    });
    const skipResult = evaluateGateV2(v2Input({ prDiff: skipDiff, prComments: approvals }));
    expect(skipResult.green).toBe(false);
    expect(skipResult.reasons.join('\n')).toContain('.skip');
    expect(skipResult.reasons.join('\n')).toContain('tests/unit/a.test.ts');

    const deleteDiff = makePatch('tests/unit/old.test.ts', {
      deleted: true,
      hunks: [{ deletions: ["it('old', () => {});"] }],
    });
    const noRecord = evaluateGateV2(v2Input({ prDiff: deleteDiff, prComments: approvals }));
    expect(noRecord.green).toBe(false);
    expect(noRecord.reasons.join('\n')).toContain('删除测试文件');
    expect(noRecord.reasons.join('\n')).toContain('D 行记录');

    const bodyRecord = evaluateGateV2(v2Input({
      prDiff: deleteDiff,
      prComments: approvals,
      prDescription: '移除旧测试\nD38: approved deletion',
    }));
    expect(bodyRecord).toEqual({ green: true, reasons: [] });

    const commentRecord = evaluateGateV2(v2Input({
      prDiff: deleteDiff,
      prComments: [...approvals, { body: 'D37 record for deleted test' }],
    }));
    expect(commentRecord).toEqual({ green: true, reasons: [] });
  });

  it('[M7-P1-FIX] keeps a literal-only test diff green while a real .only in the same shape stays red', () => {
    const approvals = approvalComments(ARCHITECT_LINE, MANAGER_LINE);
    const literalOnly = makePatch('tests/tools/example.test.ts', {
      hunks: [
        {
          additions: [
            "it('documents .skip/.only policy', () => { expect('.skip').toBeTruthy(); });",
            "const marker = '.only'; // skip: true",
          ],
        },
      ],
    });
    expect(evaluateGateV2(v2Input({ prDiff: literalOnly, prComments: approvals }))).toEqual({ green: true, reasons: [] });

    const realOnly = makePatch('tests/tools/example.test.ts', {
      hunks: [{ additions: ["it.only('runs alone', () => {});"] }],
    });
    const blocked = evaluateGateV2(v2Input({ prDiff: realOnly, prComments: approvals }));
    expect(blocked.green).toBe(false);
    expect(blocked.reasons.join('\n')).toContain('.only');
  });

  it('[M7-P1-FIX2] blocks template-interpolation and post-division modifiers through evaluateGateV2', () => {
    const approvals = approvalComments(ARCHITECT_LINE, MANAGER_LINE);
    for (const line of [
      'const label = `${it.only("x", () => {})}`;',
      'const ratio = "x" / 2; it.only("x", () => {});',
    ]) {
      const diff = makePatch('tests/tools/example.test.ts', { hunks: [{ additions: [line] }] });
      const blocked = evaluateGateV2(v2Input({ prDiff: diff, prComments: approvals }));
      expect(blocked.green).toBe(false);
      expect(blocked.reasons.join('\n')).toContain('.only');
      expect(blocked.reasons.join('\n')).toContain('tests/tools/example.test.ts');
    }

    const literalOnly = makePatch('tests/tools/example.test.ts', {
      hunks: [{ additions: ['const t = `docs mention .only`;', 'const s = "see .skip here";'] }],
    });
    expect(evaluateGateV2(v2Input({ prDiff: literalOnly, prComments: approvals }))).toEqual({ green: true, reasons: [] });
  });

  it('[M7-P1] fails closed on missing diff and unknown milestones, accepting m7 manifests', () => {
    for (const prDiff of [undefined, null, 42, {}, []]) {
      const result = evaluateGateV2(v2Input({ prDiff }));
      expect(result.green).toBe(false);
      expect(result.reasons.join('\n')).toContain('PR diff');
    }
    const unknown = evaluateGateV2(v2Input({
      milestone: 'm12',
      manifest: passingManifest('m7'),
    }));
    expect(unknown.green).toBe(false);
    expect(unknown.reasons.join('\n')).toContain('目标 milestone 不受支持: m12');
  });

  it('[M11-P0] accepts an m11 manifest with the fifteen required checks and rejects one missing smoke:m11', () => {
    const accepted = evaluateGateV2(v2Input({ milestone: 'm11' }));
    expect(accepted).toEqual({ green: true, reasons: [] });

    const base = passingManifest('m11');
    const missing = evaluateGateV2(v2Input({
      milestone: 'm11',
      manifest: { ...base, checks: base.checks.filter((check) => check.id !== 'smoke:m11') },
    }));
    expect(missing.green).toBe(false);
    expect(missing.reasons.join('\n')).toContain('缺少必跑项: smoke:m11');
  });

  it('[M8-P1] accepts an m8 manifest with the twelve required checks and rejects one missing smoke:m8', () => {
    const accepted = evaluateGateV2(v2Input({ milestone: 'm8' }));
    expect(accepted).toEqual({ green: true, reasons: [] });

    const base = passingManifest('m8');
    const missing = evaluateGateV2(v2Input({
      milestone: 'm8',
      manifest: { ...base, checks: base.checks.filter((check) => check.id !== 'smoke:m8') },
    }));
    expect(missing.green).toBe(false);
    expect(missing.reasons.join('\n')).toContain('缺少必跑项: smoke:m8');
  });

  it('[M7-P1] accumulates v2 reasons with the base gate reasons and is total over arbitrary JSON', () => {
    const protectedDiff = makePatch('tools/v2-gate.ts', { hunks: [{ additions: ["it.skip('x', () => {});"] }] });
    const combined = evaluateGateV2(v2Input({
      prDiff: protectedDiff,
      pause: true,
      manifest: passingManifest('m7'),
    }));
    expect(combined.green).toBe(false);
    expect(combined.reasons.join('\n')).toContain('PAUSE');
    expect(combined.reasons.join('\n')).toContain('保护白名单');

    fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        const result = evaluateGateV2(raw as unknown as GateV2Input);
        expect(typeof result.green).toBe('boolean');
        expect(Array.isArray(result.reasons)).toBe(true);
        if (result.green) expect(result.reasons).toEqual([]);
        else expect(result.reasons.length).toBeGreaterThan(0);
      }),
      { ...OPTIONS, numRuns: 200 },
    );
  });
});
