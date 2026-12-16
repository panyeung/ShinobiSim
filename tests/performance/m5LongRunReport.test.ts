import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import {
  isValidCollapseState,
  runM5LongRunReport,
  validateM5LongRunArchive,
} from '../../tools/m5-long-run-report';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('M5 long-run report', () => {
  it('[M5-T-16] exposes CLI help naming the default 150-year run and smoke flags', () => {
    const help = execFileSync(
      npmCommand,
      ['run', 'report:m5:longrun', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('--seeds');
    expect(help).toContain('--months');
    expect(help).toContain('--output');
    expect(help).toContain('1800');
    expect(help).toContain('m5-campaign-1');
  });

  it('[M5-T-16] reports multi-seed distributions and history growth for a bounded smoke run', () => {
    const report = runM5LongRunReport({
      seeds: ['m5-campaign-1', 'm5-campaign-2'],
      months: 3,
    });

    expect(report.id).toBe('M5-LONGRUN-01');
    expect(report.months).toBe(3);
    expect(report.seeds).toEqual(['m5-campaign-1', 'm5-campaign-2']);
    expect(report.metadata.defaultMonths).toBe(1800);
    expect(report.metadata.defaultSeeds).toEqual(['m5-campaign-1', 'm5-campaign-2', 'm5-campaign-3']);
    expect(report.results).toHaveLength(2);

    for (const result of report.results) {
      expect(result.seed).toMatch(/^m5-campaign-/);
      expect(result.monthsRequested).toBe(3);
      expect(result.monthsCompleted).toBeGreaterThan(0);
      expect(['completed', 'valid_collapse']).toContain(result.status);
      expect(result.finalStateHash).toMatch(/^sha256:[a-f0-9]{64}$/);
      expect(result.births).toBeGreaterThanOrEqual(1);
      expect(result.deaths).toBeGreaterThanOrEqual(0);
      expect(result.lifespanMonths.count).toBe(result.deaths);
      expect(result.lifespanMonths.histogram.length).toBeGreaterThan(0);
      expect(result.clanState).toHaveLength(4);
      expect(result.leadershipChanges.clanLeaderChanged.total).toBeGreaterThanOrEqual(0);
      expect(result.leadershipChanges.controlSuccessions).toBeGreaterThanOrEqual(0);
      expect(result.wealth.settlementAccounts.length).toBeGreaterThan(0);
      expect(result.skillsPower.livingCharacters).toBeGreaterThan(0);
      expect(result.skillsPower.skillXpTotal.p50).toBeGreaterThanOrEqual(0);
      expect(result.activityDiversity.distinctEventTypes).toBeGreaterThan(0);
      expect(result.history.eventSequence).toBeGreaterThan(0);
      expect(result.history.aggregatedEventCount).toBe(result.history.eventSequence);
      expect(result.history.archiveBytes).toBeGreaterThan(0);
      expect(result.history.checkpoints.length).toBeGreaterThan(0);
      expect(result.timing.monthsAdvanced).toBe(result.monthsCompleted);
      expect(result.invariantErrors).toEqual([]);
      expect(result.commandErrors).toEqual([]);
    }

    expect(report.aggregate.seedCount).toBe(2);
    expect(report.aggregate.seeds).toEqual(['m5-campaign-1', 'm5-campaign-2']);
    expect(report.aggregate.births.count).toBe(2);
    expect(report.aggregate.lifespanMonths.histogram.length).toBeGreaterThan(0);
    expect(report.aggregate.invariantFailureSeeds).toEqual([]);
  }, 120_000);

  it('[M5-T-16] treats lost control as a valid collapse, not an invariant violation', () => {
    const state = createM5World({ seed: 'm5-collapse-fixture', registry: createM5ContentRegistry() });
    expect(isValidCollapseState(state)).toBeNull();
    const collapsed = structuredClone(state);
    collapsed.politics.controlledCharacterId = null;
    expect(isValidCollapseState(collapsed)).toBe('controlled_character_dead_no_eligible_heir');
  });

  it('[M5-T-16] fails loudly with the reproducible seed when archive validation finds an invariant violation', () => {
    const seed = 'm5-invariant-fixture';
    const state = createM5World({ seed, registry: createM5ContentRegistry() });
    const events = structuredClone(state.events);
    expect(() => validateM5LongRunArchive(seed, state, events)).not.toThrow();
    const tampered = structuredClone(events);
    tampered[0]!.sequence += 1;
    expect(() => validateM5LongRunArchive(seed, state, tampered)).toThrow(seed);
  });
});
