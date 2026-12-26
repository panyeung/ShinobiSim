import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  m9PackageCheckHelpText,
  parseM9PackageCheckArgs,
  renderM9PackageCheckMarkdown,
// @ts-expect-error The M9 package-check CLI is a .mts module exporting pure helpers.
} from '../../tools/m9-package-check.mts';
import { M9_MOD_ERROR_CODES } from '../../src/simulation/core/m9Types';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import { validateM9ModPackage } from '../../src/modding/m9Package';
import {
  buildM9SizedValidPackage,
  loadM9FixturePackage,
  runM9PackageMatrix,
} from '../../tools/m9-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const BASE_CONTEXT = { resolvableDefinitions: createM9ContentRegistry().definitions() };

describe('M9 package check CLI and invalid matrix (M9-C10 / M9-T-35 / M9-AC-06 / M9-AC-07)', () => {
  it('registers m9:package-check in package.json at its exact value outside npm run check', () => {
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['m9:package-check']).toBe('tsx tools/m9-package-check.mts');
    expect(packageJson.scripts.check).not.toContain('m9:package-check');
    expect(packageJson.scripts.test).not.toContain('m9-package-check');
  });

  it('exposes CLI help for m9:package-check', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'm9:package-check', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run m9:package-check');
    expect(help).toContain('--output-dir');
    expect(help).toContain(m9PackageCheckHelpText());
  });

  it('parses package-check CLI options and rejects unknown or malformed values', () => {
    expect(parseM9PackageCheckArgs([])).toEqual({
      help: false,
      outputDir: 'artifacts/m9-scenarios/package-rejections',
    });
    expect(parseM9PackageCheckArgs(['--output-dir', 'artifacts/x'])).toEqual({
      help: false,
      outputDir: 'artifacts/x',
    });
    expect(parseM9PackageCheckArgs(['--help']).help).toBe(true);
    expect(() => parseM9PackageCheckArgs(['--output-dir'])).toThrow(/requires a value/);
    expect(() => parseM9PackageCheckArgs(['--bogus'])).toThrow(/Unknown option/);
  });

  it('loads and validates the fixture package against the committed compat-expected pins', () => {
    const fixture = loadM9FixturePackage(repositoryRoot);
    expect(fixture.modId).toBe('m9-fixture-cultivation');
    expect(fixture.scenarioId).toBe('m9-fixture-cultivation:scenario-jade-cultivation');
    expect(fixture.packageByteLength).toBe(6177);
    expect(fixture.validated.packageHash).toBe('c919fe2f8a2e6278609dc951da9911c9ae67d6f8b43241069600e35350d60f80');
    expect(fixture.built.manifestHash).toBe('sha256:5b0b8488d0ee58e1466221fbed2d0d4811d60046fa66d08c71aa1c156125cee9');
    expect(fixture.validated.sanitizedCount).toBe(0);
    expect(fixture.validated.package.content.packs).toHaveLength(1);
    expect(fixture.built.manifest.packs.filter((pack) => pack.id === 'm9-fixture-cultivation')).toHaveLength(1);
  });

  it('builds a 1 KiB-class and a ~1 MiB valid package that pass validation at their exact byte sizes', () => {
    const small = buildM9SizedValidPackage(1024);
    expect(small.byteLength).toBeGreaterThan(900);
    expect(small.byteLength).toBeLessThanOrEqual(1024);
    expect(small.bytes.byteLength).toBe(small.byteLength);
    expect(() => validateM9ModPackage(small.bytes, BASE_CONTEXT)).not.toThrow();

    const large = buildM9SizedValidPackage(1_048_576);
    expect(large.byteLength).toBeGreaterThan(1_000_000);
    expect(large.byteLength).toBeLessThanOrEqual(1_048_576);
    expect(large.bytes.byteLength).toBe(large.byteLength);
    expect(() => validateM9ModPackage(large.bytes, BASE_CONTEXT)).not.toThrow();
  }, 120_000);

  it('runs the invalid package matrix: every case returns its expected closed MOD_* code and covers the table', async () => {
    const outcome = await runM9PackageMatrix({ repositoryRoot });
    expect(outcome.fixture.matchesCompatExpected).toBe(true);
    expect(outcome.fixture.packageHash).toBe('c919fe2f8a2e6278609dc951da9911c9ae67d6f8b43241069600e35350d60f80');
    expect(outcome.fixture.contentHash).toBe('sha256:5b0b8488d0ee58e1466221fbed2d0d4811d60046fa66d08c71aa1c156125cee9');
    expect(outcome.fixture.byteLength).toBe(6177);
    expect(outcome.fixture.manifestId).toBe('m9-fixture-cultivation');
    expect(outcome.fixture.mode).toBe('total-conversion');
    expect(outcome.fixture.matchesCompatExpected).toBe(true);
    expect(outcome.unexpected).toEqual([]);
    expect(outcome.missingCodes).toEqual([]);
    expect(outcome.allPassed).toBe(true);
    expect(outcome.cases.length).toBeGreaterThanOrEqual(M9_MOD_ERROR_CODES.length);
    for (const item of outcome.cases) {
      expect(item.actualCode, `${item.code}: ${item.name}`).toBe(item.expectedCode);
      expect(item.passed, `${item.code}: ${item.name}`).toBe(true);
    }
    expect(outcome.coveredCodes).toEqual([...M9_MOD_ERROR_CODES]);
    expect(outcome.passedCount).toBe(outcome.caseCount);
  }, 300_000);

  it('renders a markdown code table containing the fixture hashes and every matrix row', async () => {
    const outcome = await runM9PackageMatrix({ repositoryRoot });
    const markdown = renderM9PackageCheckMarkdown(outcome);
    expect(markdown).toContain('# M9 package check');
    expect(markdown).toContain('c919fe2f8a2e6278609dc951da9911c9ae67d6f8b43241069600e35350d60f80');
    expect(markdown).toContain('sha256:5b0b8488d0ee58e1466221fbed2d0d4811d60046fa66d08c71aa1c156125cee9');
    expect(markdown).toContain('| MOD_TOO_LARGE |');
    for (const code of M9_MOD_ERROR_CODES) expect(markdown).toContain(code);
    expect(markdown).toContain(`cases: ${outcome.passedCount}/${outcome.caseCount} passed`);
    expect(markdown).toContain('missingCodes: 0');
  }, 300_000);
});
