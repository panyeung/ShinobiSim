import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { runM2LongRunReport, selectM2FixtureBirthLocation } from '../../tools/m2-long-run-report';

describe('M2 long-run report', () => {
  it('[M2-INTEG-02] reports deterministic per-seed simulation and archive evidence', () => {
    const report = runM2LongRunReport({ seeds: ['m2-report-contract'], months: 360 });

    expect(report.months).toBe(360);
    expect(report.metadata.birthScenario).toEqual({
      mode: 'explicit-commands',
      firstBirthMonthIndex: 0,
      intervalMonths: 180,
      parentSelection: 'previous-child',
    });
    expect(report.results).toHaveLength(1);
    const [result] = report.results;
    expect(result).toMatchObject({
      seed: 'm2-report-contract',
      months: 360,
      births: 2,
      living: expect.any(Number),
      deceased: expect.any(Number),
      maximumGenerationDepth: 2,
      deaths: expect.any(Number),
      successions: expect.any(Number),
      teachingCompletions: expect.any(Number),
      archiveEvents: expect.any(Number),
      archiveBytes: expect.any(Number),
      finalStateHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      invariantErrors: [],
      commandErrors: [],
    });
    expect(result!.living + result!.deceased).toBeGreaterThan(0);
    expect(result!.archiveEvents).toBeGreaterThan(0);
    expect(result!.archiveBytes).toBeGreaterThan(0);
  });

  it('[M2-INTEG-02] always places fixture births at a location allowed by the child template', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 12 }),
      fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 8 }),
      (currentLocation, allowedLocationIds) => {
        const chosen = selectM2FixtureBirthLocation(currentLocation, allowedLocationIds);
        expect(allowedLocationIds).toContain(chosen);
        expect(chosen).toBe(allowedLocationIds.includes(currentLocation)
          ? currentLocation
          : [...allowedLocationIds].sort()[0]);
      },
    ));
  });
});
