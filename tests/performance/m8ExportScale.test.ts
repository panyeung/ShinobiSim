import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { M8_MAX_PORTABLE_DOCUMENT_BYTES, M8_MAX_PORTABLE_FILE_BYTES } from '../../src/simulation/core/m8Types';
// @ts-expect-error The M8 export-scale CLI is a .mts module exporting pure helpers.
import { M8_EXPORT_SCALE_SEED, M8_EXPORT_SCALE_SPOT_MONTH, M8_EXPORT_SCALE_TARGET_MONTH, helpText, parseM8ExportScaleArgs, validateM8DecodedRoundTrip, validateM8ExportScaleReport } from '../../tools/m8-export-scale.mts';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const HASH = `sha256:${'c'.repeat(64)}`;

function eventsFixture(count = 4): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, index) => ({
    id: `evt_${String(index + 1).padStart(6, '0')}`,
    sequence: index + 1,
    monthIndex: Math.floor(index / 2),
    type: 'month_advanced',
  }));
}

function validReport(): Record<string, unknown> {
  return {
    schemaVersion: 'm8-export-scale-report@1',
    scenario: 'export-scale-868',
    evidenceKind: 'deterministic-seed',
    seed: M8_EXPORT_SCALE_SEED,
    targetMonth: M8_EXPORT_SCALE_TARGET_MONTH,
    spotMonth: M8_EXPORT_SCALE_SPOT_MONTH,
    status: 'passed',
    checks: [{ id: 'caps', ok: true, detail: 'ok' }],
    invariantFailures: [],
    environment: {
      node: process.version,
      platform: process.platform,
      osRelease: 'test',
      architecture: process.arch,
      hostname: 'test-host',
      cpuModel: 'test-cpu',
      logicalCpuCount: 8,
      totalMemoryBytes: 16_000_000_000,
      freeMemoryBytes: 8_000_000_000,
      timestamp: '2026-12-23T00:00:00.000Z',
      head: 'a'.repeat(40),
      worktreeClean: true,
      command: 'npm run m8:export-scale',
    },
    months: {
      buildMs: 1000,
      monthsAdvanced: 868,
      finalMonthIndex: 868,
      finalRevision: 868,
      archiveFloorSequence: 1,
      legacyEventsUnavailable: 0,
      eventSequence: 1000,
      fullHistoryEvents: 1000,
      retainedStateEvents: 1000,
      hash: HASH,
      lastEventId: 'evt_0003e8',
      lastEventSequence: 1000,
      spotCheck: {
        month: M8_EXPORT_SCALE_SPOT_MONTH,
        exported: true,
        error: null,
        fileBytes: 1000,
        sha256: 'a'.repeat(64),
        encodeMs: 10,
      },
    },
    exportResult: {
      fileName: 'main-m868-r868.shinobi.gz',
      filePath: 'artifacts/m8-scenarios/export-scale-868/main-m868-r868.shinobi.gz',
      fileBytes: 1000,
      sha256: 'a'.repeat(64),
      documentBytes: 5000,
      gzipMagic: true,
      compression: 'gzip',
      encodeMs: 20,
      decodeMs: 30,
      parseMs: 40,
      maxFileBytes: M8_MAX_PORTABLE_FILE_BYTES,
      maxDocumentBytes: M8_MAX_PORTABLE_DOCUMENT_BYTES,
    },
    roundTrip: {
      stateHashBefore: HASH,
      stateHashAfter: HASH,
      eventsBefore: 1000,
      eventsAfter: 1000,
      eventsDeepEqual: true,
      stateDeepEqual: true,
      noDuplicateSequences: true,
      noDuplicateIds: true,
      contiguous: true,
    },
    legends868: {
      overviewMs: 100,
      listMs: 120,
      entryMs: 80,
      kindCounts: { person: 200, family: 4, place: 20, technique: 12, artifact: 8, event: 200 },
      softTargetMs: 5000,
      softTargetMet: true,
    },
    softTargets: {
      encodeMs: 20,
      encodeTargetMs: 60_000,
      encodeMet: true,
      decodeMs: 30,
      decodeTargetMs: 120_000,
      decodeMet: true,
      legendsMs: 120,
      legendsTargetMs: 5000,
      legendsTargetMet: true,
    },
    artifactPath: 'artifacts/m8-scenarios/export-scale-868/main-m868-r868.shinobi.gz',
    reportPath: 'artifacts/m8-scenarios/export-scale-868/report.json',
    wallRuntimeMs: 2000,
  };
}

describe('M8 export-scale harness (M8-C10 / S-D / M8-T-23)', () => {
  it('registers m8:export-scale outside npm run check with the fixed seed and months', () => {
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['m8:export-scale']).toBe('tsx tools/m8-export-scale.mts');
    expect(packageJson.scripts.check).not.toContain('m8:export-scale');
    expect(M8_EXPORT_SCALE_SEED).toBe('m8-export-scale-1');
    expect(M8_EXPORT_SCALE_TARGET_MONTH).toBe(868);
    expect(M8_EXPORT_SCALE_SPOT_MONTH).toBe(697);
  });

  it('exposes CLI help through m8:export-scale', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'm8:export-scale', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run m8:export-scale');
    expect(help).toContain('--output-dir');
    expect(help).toContain('868');
    expect(help).toContain(helpText());
  });

  it('parses arguments and rejects unknown flags', () => {
    expect(parseM8ExportScaleArgs([])).toMatchObject({ outputDir: 'artifacts/m8-scenarios/export-scale-868', help: false });
    expect(parseM8ExportScaleArgs(['--output-dir', 'artifacts/x']).outputDir).toBe('artifacts/x');
    expect(parseM8ExportScaleArgs(['--help']).help).toBe(true);
    expect(() => parseM8ExportScaleArgs(['--bad'])).toThrow(/Unknown/);
    expect(() => parseM8ExportScaleArgs(['--output-dir'])).toThrow(/output-dir/);
  });

  it('validateM8DecodedRoundTrip accepts a clean contiguous event array and detects every corruption', () => {
    const clean = eventsFixture(4);
    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH,
      stateHashAfter: HASH,
      eventsBefore: clean,
      eventsAfter: structuredClone(clean),
    })).toEqual([]);

    const duplicateSequence = eventsFixture(4);
    duplicateSequence[3]!.sequence = 1;
    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: clean, eventsAfter: duplicateSequence,
    }).join('; ')).toContain('duplicate');

    const duplicateId = eventsFixture(4);
    duplicateId[2]!.id = 'evt_000001';
    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: clean, eventsAfter: duplicateId,
    }).join('; ')).toContain('duplicate');

    const truncated = eventsFixture(3);
    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: clean, eventsAfter: truncated,
    }).join('; ')).toContain('length');

    const changed = eventsFixture(4);
    changed[1]!.type = 'other';
    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: clean, eventsAfter: changed,
    }).join('; ')).toContain('deep');

    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH, stateHashAfter: `${HASH.slice(0, -1)}0`, eventsBefore: clean, eventsAfter: clean,
    }).join('; ')).toContain('hash');

    const gap = eventsFixture(4).filter((event) => event.sequence !== 2);
    expect(validateM8DecodedRoundTrip({
      stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: clean, eventsAfter: gap,
    }).join('; ')).toContain('length');
  });

  it('property: clean generated event arrays pass and breaking identity always fails', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 20 }),
      (count) => {
        const events = eventsFixture(count);
        const clean = validateM8DecodedRoundTrip({
          stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: events, eventsAfter: structuredClone(events),
        });
        if (clean.length !== 0) return false;
        const broken = structuredClone(events);
        broken[count - 1]!.sequence = 9999;
        const problems = validateM8DecodedRoundTrip({
          stateHashBefore: HASH, stateHashAfter: HASH, eventsBefore: events, eventsAfter: broken,
        });
        return problems.some((problem) => problem.includes('contiguous') || problem.includes('deep') || problem.includes('duplicate'));
      },
    ), { numRuns: 20, seed: 20261223 });
  });

  it('validateM8ExportScaleReport accepts a complete passing report and rejects cap/identity violations', () => {
    expect(validateM8ExportScaleReport(validReport())).toEqual([]);

    const tooLarge = structuredClone(validReport()) as Record<string, unknown>;
    (tooLarge.exportResult as Record<string, unknown>).fileBytes = M8_MAX_PORTABLE_FILE_BYTES + 1;
    expect(validateM8ExportScaleReport(tooLarge).join('; ')).toContain('fileBytes');

    const tooLargeDocument = structuredClone(validReport()) as Record<string, unknown>;
    (tooLargeDocument.exportResult as Record<string, unknown>).documentBytes = M8_MAX_PORTABLE_DOCUMENT_BYTES + 1;
    expect(validateM8ExportScaleReport(tooLargeDocument).join('; ')).toContain('documentBytes');

    const badRoundTrip = structuredClone(validReport()) as Record<string, unknown>;
    (badRoundTrip.roundTrip as Record<string, unknown>).eventsDeepEqual = false;
    expect(validateM8ExportScaleReport(badRoundTrip).join('; ')).toContain('eventsDeepEqual');

    const badSeed = { ...validReport(), seed: 'other' };
    expect(validateM8ExportScaleReport(badSeed).join('; ')).toContain('seed');

    const noSpot = structuredClone(validReport()) as Record<string, unknown>;
    (noSpot.months as Record<string, unknown>).spotCheck = { month: 697, exported: false, error: 'EXPORT_TOO_LARGE', fileBytes: null, sha256: null, encodeMs: null };
    expect(validateM8ExportScaleReport(noSpot).join('; ')).toContain('spotCheck');

    const selfContradictory = structuredClone(validReport()) as Record<string, unknown>;
    selfContradictory.status = 'passed';
    selfContradictory.checks = [{ id: 'x', ok: false, detail: 'no' }];
    expect(validateM8ExportScaleReport(selfContradictory).join('; ')).toContain('status');

    const wrongMonth = structuredClone(validReport()) as Record<string, unknown>;
    (wrongMonth.months as Record<string, unknown>).finalMonthIndex = 697;
    expect(validateM8ExportScaleReport(wrongMonth).join('; ')).toContain('finalMonthIndex');
  });
});
