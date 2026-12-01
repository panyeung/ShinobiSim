import { describe, expect, it } from 'vitest';

import { runM2PerformanceBaseline } from '../../tools/m2-performance-baseline';

describe('M2 performance baseline', () => {
  it('records monthly tick, memory, character and portable-export measurements', () => {
    const report = runM2PerformanceBaseline({ seed: 'm2-perf-contract', months: 12 });

    expect(report.id).toBe('M2-PERF-01');
    expect(report.fixture).toMatchObject({ characters: 32, locations: 16, routeEdges: 64 });
    expect(report.tickDurationsMs).toHaveLength(12);
    expect(report.generationRuntimeMs).toBeGreaterThan(0);
    expect(report.p95TickMs).toBeGreaterThanOrEqual(report.p50TickMs);
    expect(report.peakHeapUsedBytes).toBeGreaterThan(0);
    expect(report.peakRssBytes).toBeGreaterThan(0);
    expect(report.peakLivingCharacters).toBeGreaterThan(0);
    expect(report.archiveEventCount).toBeGreaterThan(0);
    expect(report.portableExportBytes).toBeGreaterThan(0);
    expect(report.portableExportOutcome).toBe('exported');
    expect(report.invariantFailures).toEqual([]);
  });
});
