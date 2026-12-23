import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  GOLDEN_UPDATE_HINT,
  diffSnapshots,
  formatGoldenMismatch,
  runGoldenScenario,
  type GoldenScenarioId,
  type GoldenSnapshot,
} from '../../tools/golden-run-lib';
// @ts-expect-error The M6 golden CLI is a .mts module exporting the scenario runner and CLI-only scenario ids.
import { M6_CLI_GOLDEN_SCENARIOS, runM6GoldenScenario, runM8GoldenScenario } from '../../tools/golden-run.mts';

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');

function loadFixture(scenario: GoldenScenarioId): GoldenSnapshot {
  const raw = readFileSync(path.join(FIXTURE_DIR, `golden-run-${scenario}.json`), 'utf8');
  return JSON.parse(raw) as GoldenSnapshot;
}

function syntheticSnapshot(overrides: Partial<GoldenSnapshot> = {}): GoldenSnapshot {
  return {
    schema: 'golden-run/1',
    scenario: 'public-24m',
    seed: 'm5-golden-1',
    engineVersion: '0.7.0',
    contentHash: 'sha256:content',
    hashVersion: 'canonical-json-sha256-v1',
    lifespanScaleBp: 1000,
    commands: [{ commandId: 'cmd-golden-01', kind: 'set_sandbox_settings', status: 'applied', code: null }],
    checkpoints: [{ label: 'genesis', monthIndex: 0, revision: 0, hash: 'sha256:genesis' }],
    final: {
      monthIndex: 24,
      revision: 12,
      eventSequence: 100,
      hash: 'sha256:final',
      livingCharacters: 70,
      deceasedCharacters: 3,
      eventCount: 100,
      eventTypeCounts: { character_died: 1 },
      controlledChain: ['character_a', 'character_b'],
    },
    ...overrides,
  };
}

function assertMatchesFixture(expected: GoldenSnapshot, actual: GoldenSnapshot): void {
  const diff = diffSnapshots(expected, actual);
  if (diff !== null) throw new Error(formatGoldenMismatch(diff));
  expect(actual).toEqual(expected);
}

describe('golden run snapshots', () => {
  // Fast scenarios only: the three-generation natural run is CLI-only (8-15 min).
  // public-24m uses seed m5-golden-1 because the controlled character dies naturally at
  // month 23 under lifespanScaleBp=1000 with this public-command bot script; if that ever
  // stops holding the snapshot's `seed` records the first fallback seed (m5-golden-2..9).
  it('matches the pinned public-24m snapshot', { timeout: 180_000 }, () => {
    const expected = loadFixture('public-24m');
    const actual = runGoldenScenario('public-24m');
    assertMatchesFixture(expected, actual);
  });

  it('matches the pinned m6-public-24m snapshot', { timeout: 180_000 }, () => {
    const expected = JSON.parse(
      readFileSync(path.join(FIXTURE_DIR, 'golden-run-m6-public-24m.json'), 'utf8'),
    ) as GoldenSnapshot;
    const actual = runM6GoldenScenario();
    assertMatchesFixture(expected, actual);
  });

  it('matches the pinned m8-public-24m snapshot', { timeout: 180_000 }, () => {
    const expected = JSON.parse(
      readFileSync(path.join(FIXTURE_DIR, 'golden-run-m8-public-24m.json'), 'utf8'),
    ) as unknown;
    const actual = runM8GoldenScenario();
    expect(actual).toEqual(expected);
  });

  // CLI-only M6 scenarios (36 and 120 months, minutes each): only their pinned
  // snapshots are registered here; `npm run golden:run` runs the scenarios.
  it('registers the two CLI-only M6 scenarios with pinned snapshots', () => {
    expect(M6_CLI_GOLDEN_SCENARIOS).toEqual(['m6-staged-war-36m', 'm6-natural-emergence-120m']);
    for (const scenario of M6_CLI_GOLDEN_SCENARIOS as readonly string[]) {
      const snapshot = JSON.parse(
        readFileSync(path.join(FIXTURE_DIR, `golden-run-${scenario}.json`), 'utf8'),
      ) as GoldenSnapshot;
      expect(snapshot.schema).toBe('golden-run/1');
      expect(snapshot.scenario as string).toBe(scenario);
      expect(snapshot.final.monthIndex).toBe(scenario.endsWith('-36m') ? 36 : 120);
      expect(snapshot.final.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  // Staging scenario: forceMortality + fastForwardToMonth prove absolute lineage-boundary
  // results do not drift; they do not prove the natural mortality path (public-24m does).
  it('matches the pinned lineage-staged snapshot', { timeout: 180_000 }, () => {
    const expected = loadFixture('lineage-staged');
    const actual = runGoldenScenario('lineage-staged');
    assertMatchesFixture(expected, actual);
  });

  it('diffSnapshots reports the first checkpoint and final hash differences', () => {
    const base = syntheticSnapshot();
    expect(diffSnapshots(base, base)).toBeNull();

    const checkpointChanged = syntheticSnapshot({
      checkpoints: [{ label: 'genesis', monthIndex: 0, revision: 0, hash: 'sha256:other' }],
    });
    const checkpointDiff = diffSnapshots(base, checkpointChanged);
    expect(checkpointDiff).not.toBeNull();
    expect(checkpointDiff!.label).toBe('checkpoint:genesis');
    expect(checkpointDiff!.leftHash).toBe('sha256:genesis');
    expect(checkpointDiff!.rightHash).toBe('sha256:other');

    const finalChanged = syntheticSnapshot({
      final: { ...base.final, hash: 'sha256:different-final' },
    });
    const finalDiff = diffSnapshots(base, finalChanged);
    expect(finalDiff).not.toBeNull();
    expect(finalDiff!.label).toBe('final');
    expect(finalDiff!.leftHash).toBe('sha256:final');
    expect(finalDiff!.rightHash).toBe('sha256:different-final');
  });

  it('formatGoldenMismatch prints the label, both hashes and the fixed update hint', () => {
    const base = syntheticSnapshot();
    const changed = syntheticSnapshot({ final: { ...base.final, hash: 'sha256:drift' } });
    const diff = diffSnapshots(base, changed);
    expect(diff).not.toBeNull();
    const message = formatGoldenMismatch(diff!);
    expect(message).toContain('final');
    expect(message).toContain('sha256:final');
    expect(message).toContain('sha256:drift');
    expect(message).toContain(GOLDEN_UPDATE_HINT);
    expect(message).toContain('若规则变更是有意的，用 `npm run golden:run -- --update` 重生成快照，并在 PR 说明里引用对应的 D 行/决议');
  });
});
