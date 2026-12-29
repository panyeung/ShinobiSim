import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CHECK_LABELS,
  buildManifest,
  logFileName,
  planManifestChecks,
  renderManifestMd,
  requiredCheckIds,
} from '../../tools/v2-gate';
import type { CheckResult, Manifest } from '../../tools/v2-gate';

const repoScripts = (JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
}).scripts;

const OPTIONS = { seed: 20261217, numRuns: 100 } as const;
const KNOWN_IDS = Object.keys(CHECK_LABELS);

const arbId = fc.oneof(
  fc.constantFrom(...KNOWN_IDS, 'toString', 'constructor', 'hasOwnProperty', '__proto__'),
  fc.stringMatching(/^[a-z][a-z0-9:-]{0,12}$/u),
);
const arbSafeText = fc.stringMatching(/^[A-Za-z0-9 .:_/-]{0,30}$/u);
const arbCheckResult: fc.Arbitrary<CheckResult> = fc.record({
  id: arbId,
  command: fc.oneof(fc.constant('npm run test'), arbSafeText),
  exitCode: fc.integer({ min: -5, max: 10 }),
  durationMs: fc.nat({ max: 10_000_000 }),
});
const arbMeta = fc.record({
  milestone: fc.stringMatching(/^m\d+(?:\.\d+)?$/u),
  head: fc.stringMatching(/^[0-9a-f]{7,40}$/u),
  dirty: fc.boolean(),
  generatedAt: fc.stringMatching(/^2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
  finishedAt: fc.stringMatching(/^2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
  node: fc.constant('v26.12.1'),
});

describe('buildManifest', () => {
  it('[M5.5] derives status from exitCode and preserves order and fields', () => {
    fc.assert(
      fc.property(fc.array(arbCheckResult, { maxLength: 8 }), arbMeta, (results, meta) => {
        const manifest = buildManifest(results, meta);

        expect(manifest.milestone).toBe(meta.milestone);
        expect(manifest.head).toBe(meta.head);
        expect(manifest.dirty).toBe(meta.dirty);
        expect(manifest.generatedAt).toBe(meta.generatedAt);
        expect(manifest.finishedAt).toBe(meta.finishedAt);
        expect(manifest.node).toBe(meta.node);
        expect(manifest.checks).toHaveLength(results.length);

        results.forEach((result, index) => {
          const check = manifest.checks[index]!;
          expect(check.id).toBe(result.id);
          expect(check.command).toBe(result.command);
          expect(check.exitCode).toBe(result.exitCode);
          expect(check.durationMs).toBe(result.durationMs);
          expect(check.status).toBe(result.exitCode === 0 ? 'pass' : 'fail');
        });
      }),
      OPTIONS,
    );
  });

  it('[M5.5] emits exactly the approved manifest and check key sets', () => {
    fc.assert(
      fc.property(fc.array(arbCheckResult, { maxLength: 5 }), arbMeta, (results, meta) => {
        const manifest = buildManifest(results, meta);

        expect(Object.keys(manifest).sort()).toEqual([
          'checks',
          'dirty',
          'finishedAt',
          'generatedAt',
          'head',
          'milestone',
          'node',
        ]);
        for (const check of manifest.checks) {
          expect(Object.keys(check).sort()).toEqual(['command', 'durationMs', 'exitCode', 'id', 'status']);
        }
      }),
      OPTIONS,
    );
  });

  it('[M5.5] does not mutate its inputs', () => {
    fc.assert(
      fc.property(fc.array(arbCheckResult, { maxLength: 5 }), arbMeta, (results, meta) => {
        const resultsSnapshot = structuredClone(results);
        const metaSnapshot = structuredClone(meta);
        const frozenResults = Object.freeze(results.map((result) => Object.freeze({ ...result })));
        const frozenMeta = Object.freeze({ ...meta });

        buildManifest(frozenResults, frozenMeta);

        expect(results).toEqual(resultsSnapshot);
        expect(meta).toEqual(metaSnapshot);
      }),
      OPTIONS,
    );
  });
});

describe('renderManifestMd', () => {
  function manifestFrom(results: readonly CheckResult[], milestone = 'm5.5'): Manifest {
    return buildManifest(results, {
      milestone,
      head: 'abc1234',
      dirty: false,
      generatedAt: '2026-12-17T00:00:00.000Z',
      finishedAt: '2026-12-17T00:01:00.000Z',
      node: 'v26.12.1',
    });
  }

  it('[M5.5] renders the approved Chinese table header and one row per check', () => {
    fc.assert(
      fc.property(fc.array(arbCheckResult, { maxLength: 8 }), arbMeta, (results, meta) => {
        const manifest = buildManifest(results, meta);
        const lines = renderManifestMd(manifest).trimEnd().split('\n');

        expect(lines[0]).toBe('| ID | 验收项 | 命令 | 结果 | 证据路径 |');
        expect(lines[1]).toBe('|---|---|---|---|---|');
        expect(lines).toHaveLength(2 + manifest.checks.length);

        manifest.checks.forEach((check, index) => {
          const label = Object.hasOwn(CHECK_LABELS, check.id) ? CHECK_LABELS[check.id]! : check.id;
          const outcome = check.exitCode === 0 ? '通过 (exit 0)' : `失败 (exit ${check.exitCode})`;
          const safeFile = `${check.id.replace(/[^A-Za-z0-9._-]/gu, '-')}.log`;
          expect(lines[index + 2]).toBe(
            `| ${check.id} | ${label} | ${check.command} | ${outcome} | artifacts/${meta.milestone}/logs/${safeFile} |`,
          );
        });
      }),
      OPTIONS,
    );
  });

  it('[M5.5] maps every known check id to its fixed Chinese label and falls back to the id', () => {
    expect(CHECK_LABELS).toEqual({
      'docs:check': '文档与决策检查',
      typecheck: '类型检查',
      lint: '静态分析与 lint',
      test: '测试套件',
      build: '生产构建',
      'smoke:headless': '无头冒烟',
      'smoke:m4': 'M4 浏览器冒烟',
      'smoke:m5': 'M5 浏览器冒烟',
      'smoke:m6': 'M6 浏览器冒烟',
      'smoke:m7': 'M7 浏览器冒烟',
      'smoke:m8': 'M8 浏览器冒烟',
      'smoke:m9': 'M9 浏览器冒烟',
      'smoke:m10': 'M10 浏览器冒烟',
      'smoke:m11': 'M11 浏览器冒烟',
      'smoke:browser': 'M2 浏览器冒烟',
    });

    const lines = renderManifestMd(manifestFrom([
      { id: 'docs:check', command: 'npm run docs:check', exitCode: 0, durationMs: 1 },
      { id: 'smoke:m5', command: 'npm run smoke:m5', exitCode: 2, durationMs: 2 },
      { id: 'custom:probe', command: 'npm run custom:probe', exitCode: 0, durationMs: 3 },
      { id: 'toString', command: 'npm run toString', exitCode: 1, durationMs: 4 },
    ])).trimEnd().split('\n');

    expect(lines[2]).toContain('| docs:check | 文档与决策检查 | npm run docs:check | 通过 (exit 0) | artifacts/m5.5/logs/docs-check.log |');
    expect(lines[3]).toContain('| smoke:m5 | M5 浏览器冒烟 | npm run smoke:m5 | 失败 (exit 2) | artifacts/m5.5/logs/smoke-m5.log |');
    expect(lines[4]).toContain('| custom:probe | custom:probe | npm run custom:probe | 通过 (exit 0) | artifacts/m5.5/logs/custom-probe.log |');
    expect(lines[5]).toContain('| toString | toString | npm run toString | 失败 (exit 1) | artifacts/m5.5/logs/toString.log |');
  });

  it('[M5.5] is deterministic and idempotent', () => {
    fc.assert(
      fc.property(fc.array(arbCheckResult, { maxLength: 5 }), arbMeta, (results, meta) => {
        const manifest = buildManifest(results, meta);
        const first = renderManifestMd(manifest);
        const second = renderManifestMd(structuredClone(manifest));
        expect(first).toBe(second);
      }),
      OPTIONS,
    );
  });
});

describe('logFileName', () => {
  const CHECK_IDS = [
    'docs:check',
    'typecheck',
    'lint',
    'test',
    'build',
    'smoke:headless',
    'smoke:m4',
    'smoke:m5',
    'smoke:m6',
    'smoke:browser',
    'custom:probe',
  ] as const;

  it('[M6-CI-MANIFEST-FIX] sanitizes known check ids to unique upload-artifact-safe log filenames', () => {
    const names = CHECK_IDS.map((id) => logFileName(id));
    for (const name of names) {
      expect(name).toMatch(/^[A-Za-z0-9._-]+\.log$/u);
    }
    expect(new Set(names).size).toBe(CHECK_IDS.length);
    expect(logFileName('docs:check')).toBe('docs-check.log');
    expect(logFileName('smoke:headless')).toBe('smoke-headless.log');
    expect(logFileName('smoke:m4')).toBe('smoke-m4.log');
    expect(logFileName('smoke:m5')).toBe('smoke-m5.log');
    expect(logFileName('smoke:m6')).toBe('smoke-m6.log');
    expect(logFileName('smoke:browser')).toBe('smoke-browser.log');
    expect(logFileName('custom:probe')).toBe('custom-probe.log');
    expect(logFileName('toString')).toBe('toString.log');
  });

  it('[M6-CI-MANIFEST-FIX] keeps original check ids verbatim in manifest.json', () => {
    const manifest = buildManifest(
      CHECK_IDS.map((id, index) => ({ id, command: `npm run ${id}`, exitCode: 0, durationMs: index })),
      {
        milestone: 'm6',
        head: 'abc1234',
        dirty: false,
        generatedAt: '2026-12-18T00:00:00.000Z',
        finishedAt: '2026-12-18T00:01:00.000Z',
        node: 'v26.12.1',
      },
    );
    expect(manifest.checks.map((check) => check.id)).toEqual([...CHECK_IDS]);
    expect(manifest.checks[0]!.id).toBe('docs:check');
  });
});

describe('planManifestChecks', () => {
  const SCRIPT_NAMES = Object.keys(repoScripts);
  const arbInclude = fc.constantFrom(...SCRIPT_NAMES);

  it('[M7-P0] plans required ids followed by unique optional includes for every supported milestone', () => {
    fc.assert(
      fc.property(fc.constantFrom('m5.5', 'm6'), fc.array(arbInclude, { maxLength: 6 }), (milestone, includes) => {
        const plan = planManifestChecks(milestone, includes, repoScripts);
        expect(plan.ok).toBe(true);
        if (!plan.ok) return;
        const required = requiredCheckIds(milestone);
        const expected = [...required];
        for (const include of includes) if (!expected.includes(include)) expected.push(include);
        expect(plan.checks).toEqual(expected);
        expect(new Set(plan.checks).size).toBe(plan.checks.length);
        for (const id of required) expect(plan.checks.filter((check) => check === id)).toHaveLength(1);
      }),
      OPTIONS,
    );
  });

  it('[M7-P0] rejects unsupported milestones explicitly without falling back to the base set', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('m12', 'm5', 'M6', 'm6 ', 'M7', 'toString', 'constructor', '__proto__', 'hasOwnProperty'),
        (milestone) => {
          const plan = planManifestChecks(milestone, [], repoScripts);
          expect(plan.ok).toBe(false);
          if (plan.ok) return;
          expect(plan.code).toBe('unsupported-milestone');
          expect(plan.message).toContain(milestone);
        },
      ),
      OPTIONS,
    );
  });

  it('[M7-P0] rejects the plan when any required script is deleted or not a valid script', () => {
    for (const milestone of ['m5.5', 'm6'] as const) {
      for (const id of requiredCheckIds(milestone)) {
        const scripts: Record<string, unknown> = { ...repoScripts };
        delete scripts[id];
        const missing = planManifestChecks(milestone, [], scripts);
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
          expect(missing.code).toBe('missing-required-script');
          expect(missing.message).toContain(id);
        }

        const invalid = planManifestChecks(milestone, [], { ...repoScripts, [id]: '   ' });
        expect(invalid.ok).toBe(false);
        if (!invalid.ok) {
          expect(invalid.code).toBe('missing-required-script');
          expect(invalid.message).toContain(id);
        }
      }
    }
  });

  it('[M7-P0] rejects unknown or invalid optional includes instead of silently dropping them', () => {
    fc.assert(
      fc.property(fc.constantFrom('nope:script', 'toString', '__proto__', 'constructor', '--flag'), (include) => {
        const plan = planManifestChecks('m6', [include], repoScripts);
        expect(plan.ok).toBe(false);
        if (plan.ok) return;
        expect(plan.code).toBe('unknown-include');
        expect(plan.message).toContain(include);
      }),
      OPTIONS,
    );

    const invalidValue = planManifestChecks('m6', ['custom:probe'], { ...repoScripts, 'custom:probe': '  ' });
    expect(invalidValue.ok).toBe(false);
    if (!invalidValue.ok) {
      expect(invalidValue.code).toBe('unknown-include');
      expect(invalidValue.message).toContain('custom:probe');
    }
  });

  it('[M7-P1] plans m7 with eleven checks from fixture scripts and refuses a missing smoke:m7 script', () => {
    const scripts: Record<string, unknown> = {
      ...repoScripts,
      'smoke:m7': 'npm run build && tsx tools/m7-browser-smoke.mts',
    };
    const plan = planManifestChecks('m7', [], scripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toEqual([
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
    expect(plan.checks).toHaveLength(11);

    const missing = { ...scripts };
    delete missing['smoke:m7'];
    const refused = planManifestChecks('m7', [], missing);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe('missing-required-script');
    expect(refused.message).toContain('smoke:m7');
  });

  it('[M8-P1] plans m8 with twelve checks from fixture scripts and refuses a missing smoke:m8 script', () => {
    const scripts: Record<string, unknown> = {
      ...repoScripts,
      'smoke:m8': 'npm run build && tsx tools/m8-browser-smoke.mts',
    };
    const plan = planManifestChecks('m8', [], scripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toEqual([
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
    expect(plan.checks).toHaveLength(12);

    const missing = { ...scripts };
    delete missing['smoke:m8'];
    const refused = planManifestChecks('m8', [], missing);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe('missing-required-script');
    expect(refused.message).toContain('smoke:m8');
  });

  it('[M8-MAINT] plans m9 with thirteen checks from the repo scripts', () => {
    const plan = planManifestChecks('m9', [], repoScripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toEqual([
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
    expect(plan.checks).toHaveLength(13);
  });

  it('[M10-C6B] plans m10 with fourteen checks from fixture scripts and refuses a missing smoke:m10 script', () => {
    const scripts: Record<string, unknown> = {
      ...repoScripts,
      'smoke:m10': 'npm run build && tsx tools/m10-browser-smoke.mts',
    };
    const plan = planManifestChecks('m10', [], scripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toEqual([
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
    expect(plan.checks).toHaveLength(14);

    const missing = { ...scripts };
    delete missing['smoke:m10'];
    const refused = planManifestChecks('m10', [], missing);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe('missing-required-script');
    expect(refused.message).toContain('smoke:m10');
  });

  it('[M11-P0] plans m11 with fifteen checks from fixture scripts and refuses a missing smoke:m11 script', () => {
    const scripts: Record<string, unknown> = {
      ...repoScripts,
      'smoke:m11': 'npm run build && tsx tools/m11-browser-smoke.mts',
    };
    const plan = planManifestChecks('m11', [], scripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toEqual([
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
    expect(plan.checks).toHaveLength(15);

    const missing = { ...scripts };
    delete missing['smoke:m11'];
    const refused = planManifestChecks('m11', [], missing);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe('missing-required-script');
    expect(refused.message).toContain('smoke:m11');
  });

  it('[M7-P0] keeps legacy CI includes from re-running required checks and dedupes repeated includes', () => {
    const plan = planManifestChecks('m6', ['smoke:m5', 'smoke:browser', 'smoke:m5'], repoScripts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.checks).toHaveLength(10);
    expect(new Set(plan.checks).size).toBe(10);
  });
});

describe('evidence-manifest CLI milestone path safety', () => {
  const projectRoot = process.cwd();
  const tsx = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
  const cli = path.join(projectRoot, 'tools/evidence-manifest.mts');

  it.each(['../m6', 'm6/evil', 'm6\\evil', 'm6..', '..'])(
    '[M6-CI-MANIFEST] rejects unsafe milestone %j with exit 2 before running any check',
    (milestone) => {
      const result = spawnSync(process.execPath, [tsx, cli, milestone], { cwd: projectRoot, encoding: 'utf8' });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('Usage: npm run evidence:manifest');
    },
  );
});
