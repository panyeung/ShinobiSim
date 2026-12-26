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
import { advanceM9Month } from '../../src/simulation/core/m9Engine';
import type { M9ArchiveEvent } from '../../src/simulation/core/m9Types';
import { createM9ScenarioWorld } from '../../src/simulation/core/m9WorldCreation';
import { loadM9FixturePackage, m9NextArchive } from '../../tools/m9-performance-baseline';
// @ts-expect-error The M6 golden CLI is a .mts module exporting the scenario runner and CLI-only scenario ids.
import { M6_CLI_GOLDEN_SCENARIOS, runM6GoldenScenario, runM8GoldenScenario } from '../../tools/golden-run.mts';
// @ts-expect-error The M9 golden CLI is a .mts module exporting the additive M9 scenario registration and runner.
import { M9_GOLDEN_CUSTOM_SCENARIO, M9_GOLDEN_SCENARIOS, M9_GOLDEN_STANDARD_SCENARIO, runM9GoldenScenario } from '../../tools/golden-run.mts';

interface M9GoldenSnapshot {
  readonly scenario: string;
  readonly seed: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentPack: string;
  readonly contentHash: string;
  readonly origin: string;
  readonly modClosure: readonly string[];
  readonly months: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalEventCount: number;
  readonly finalHash: string;
  readonly ruleFiredCount: number;
  readonly ruleFireCounts: Readonly<Record<string, number>>;
  readonly records: readonly {
    readonly monthIndex: number;
    readonly revision: number;
    readonly hash: string;
    readonly eventCount: number;
    readonly eventsThisMonth: number;
    readonly ruleFiredThisMonth: number;
    readonly commandStatuses: readonly string[];
  }[];
}

function loadM9Fixture(scenario: string): M9GoldenSnapshot {
  return JSON.parse(
    readFileSync(path.join(FIXTURE_DIR, `golden-run-${scenario}.json`), 'utf8'),
  ) as M9GoldenSnapshot;
}

interface RuleFiredEventView {
  readonly type: 'rule_fired';
  readonly payload: {
    readonly ruleId: string;
    readonly characterId: string;
    readonly choiceId: string;
    readonly scoreBP: number;
    readonly tie: boolean;
    readonly outcomes: {
      readonly traitsAdded: readonly string[];
      readonly traitsRemoved: readonly string[];
      readonly meterChanges: readonly {
        readonly meterId: string;
        readonly before: number;
        readonly after: number;
      }[];
    };
  };
}

function isRuleFiredEvent(event: M9ArchiveEvent): event is M9ArchiveEvent & RuleFiredEventView {
  return event.type === 'rule_fired';
}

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

  it('registers the two additive M9 golden scenarios without touching older ids', () => {
    expect(M9_GOLDEN_SCENARIOS).toEqual(['m9-standard-24m', 'm9-custom-scenario-24m']);
    expect(M9_GOLDEN_STANDARD_SCENARIO).toBe('m9-standard-24m');
    expect(M9_GOLDEN_CUSTOM_SCENARIO).toBe('m9-custom-scenario-24m');
  });

  it('matches the pinned m9-standard-24m snapshot (0 rule_fired)', { timeout: 300_000 }, () => {
    const expected = loadM9Fixture('m9-standard-24m');
    const actual = runM9GoldenScenario('m9-standard-24m') as unknown as M9GoldenSnapshot;
    expect(actual).toEqual(expected);
    expect(actual.scenario).toBe('m9-standard-24m');
    expect(actual.seed).toBe('m9-golden-standard-1');
    expect(actual.engineVersion).toBe('0.11.0');
    expect(actual.schemaVersion).toBe(11);
    expect(actual.contentPack).toBe('shinobi-m9@1.0.0');
    expect(actual.origin).toBe('new');
    expect(actual.modClosure).toEqual([]);
    expect(actual.months).toBe(24);
    expect(actual.finalMonthIndex).toBe(24);
    expect(actual.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(actual.ruleFiredCount).toBe(0);
    expect(actual.ruleFireCounts).toEqual({});
    expect(actual.records).toHaveLength(24);
    for (const [index, record] of actual.records.entries()) {
      expect(record.monthIndex).toBe(index + 1);
      expect(record.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.ruleFiredThisMonth).toBe(0);
      expect(record.commandStatuses).toEqual(['advance:applied']);
    }
  });

  it('matches the pinned m9-custom-scenario-24m snapshot (>=1 rule_fired, <=6 fires)', { timeout: 300_000 }, () => {
    const expected = loadM9Fixture('m9-custom-scenario-24m');
    const actual = runM9GoldenScenario('m9-custom-scenario-24m') as unknown as M9GoldenSnapshot;
    expect(actual).toEqual(expected);
    expect(actual.scenario).toBe('m9-custom-scenario-24m');
    expect(actual.seed).toBe('m9-custom-scenario-1');
    expect(actual.engineVersion).toBe('0.11.0');
    expect(actual.schemaVersion).toBe(11);
    expect(actual.contentPack).toBe('shinobi-m9@1.0.0');
    expect(actual.origin).toBe('scenario:m9-fixture-cultivation/scenario-jade-cultivation');
    expect(actual.modClosure).toEqual(['m9-fixture-cultivation']);
    expect(actual.months).toBe(24);
    expect(actual.finalMonthIndex).toBe(24);
    expect(actual.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(actual.ruleFiredCount).toBeGreaterThanOrEqual(1);
    expect(actual.ruleFiredCount).toBeLessThanOrEqual(6);
    const counts = Object.entries(actual.ruleFireCounts);
    expect(counts).toHaveLength(1);
    expect(counts[0]![0]).toBe('m9-fixture-cultivation:rule-spiritual-breakthrough');
    expect(counts[0]![1]).toBeGreaterThanOrEqual(1);
    expect(counts[0]![1]).toBeLessThanOrEqual(6);
    expect(actual.ruleFiredCount).toBe(counts[0]![1]);
    expect(actual.records).toHaveLength(24);
    let recorded = 0;
    for (const [index, record] of actual.records.entries()) {
      expect(record.monthIndex).toBe(index + 1);
      expect(record.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.ruleFiredThisMonth).toBeLessThanOrEqual(32);
      recorded += record.ruleFiredThisMonth;
      expect(record.commandStatuses).toEqual(['advance:applied']);
    }
    expect(recorded).toBe(actual.ruleFiredCount);
  });

  it('updates trait and meter on the same character with the real m9-custom-scenario fixture over 24 months', { timeout: 300_000 }, () => {
    const fixture = loadM9FixturePackage(path.resolve(FIXTURE_DIR, '../..'));
    const golden = loadM9Fixture('m9-custom-scenario-24m');
    expect(fixture.validated.manifest.id).toBe('m9-fixture-cultivation');
    expect(fixture.resolved.scenarioId).toBe('m9-fixture-cultivation:scenario-jade-cultivation');

    let state = createM9ScenarioWorld({
      seed: golden.seed,
      scenario: fixture.resolved,
      closureRegistry: fixture.built.registry,
    });
    const events: M9ArchiveEvent[] = [];
    const monthlyRuleFires: number[] = [];
    for (let month = 0; month < 24; month += 1) {
      const outcome = advanceM9Month({
        state,
        archive: m9NextArchive(state),
        interruptionPolicy: 'none',
      });
      if (outcome.result.status !== 'applied') {
        throw new Error(`month ${month + 1} did not apply: ${JSON.stringify(outcome.result)}`);
      }
      events.push(...outcome.result.events);
      monthlyRuleFires.push(
        outcome.result.events.filter((event) => event.type === 'rule_fired').length,
      );
      state = outcome.state;
    }
    expect(state.clock.monthIndex).toBe(golden.months);
    expect(state.revision).toBe(golden.finalRevision);
    expect(monthlyRuleFires).toEqual(golden.records.map((record) => record.ruleFiredThisMonth));
    expect(monthlyRuleFires.reduce((sum, count) => sum + count, 0)).toBe(golden.ruleFiredCount);
    expect(state.rules.ruleFireCounts).toEqual(golden.ruleFireCounts);

    const ruleFired = events.filter(isRuleFiredEvent);
    expect(ruleFired).toHaveLength(golden.ruleFiredCount);
    expect(ruleFired.length).toBeGreaterThanOrEqual(1);
    expect(ruleFired.length).toBeLessThanOrEqual(6);
    const counts = Object.entries(state.rules.ruleFireCounts);
    expect(counts.length).toBeGreaterThanOrEqual(1);
    for (const [ruleId, count] of counts) {
      expect(count, ruleId).toBeGreaterThanOrEqual(1);
      expect(count, ruleId).toBeLessThanOrEqual(6);
    }

    const MARK = 'm9-fixture-cultivation:trait-awakened-mark';
    const ENERGY = 'm9-fixture-cultivation:meter-spirit-energy';
    const INITIAL = 3;
    const traitMap = state.rules.traitIdsByCharacterId;
    const meterMap = state.rules.metersByCharacterId;
    const markedCharacters = Object.entries(traitMap)
      .filter(([, traits]) => traits.includes(MARK))
      .map(([characterId]) => characterId)
      .sort();
    const meterChangedCharacters = Object.entries(meterMap)
      .filter(([, meters]) => Object.hasOwn(meters, ENERGY) && meters[ENERGY] !== INITIAL)
      .map(([characterId]) => characterId)
      .sort();
    const meterBelowInitialCharacters = meterChangedCharacters
      .filter((characterId) => meterMap[characterId]![ENERGY]! < INITIAL);

    // Equivalent to the generated report's fixtureTraitAdded && fixtureMeterUpdated flags.
    expect(markedCharacters.length).toBeGreaterThan(0);
    expect(meterBelowInitialCharacters.length).toBeGreaterThan(0);
    expect(markedCharacters).toHaveLength(golden.ruleFiredCount);
    expect(meterChangedCharacters).toHaveLength(golden.ruleFiredCount);
    for (const characterId of markedCharacters) {
      const value = meterMap[characterId]?.[ENERGY];
      expect(value, `${characterId} energy meter`).toBeDefined();
      expect(value!).toBeGreaterThanOrEqual(0);
      expect(value!).toBeLessThanOrEqual(10);
      expect(value!).toBeLessThan(INITIAL);
    }
    for (const meters of Object.values(meterMap)) {
      for (const [meterId, value] of Object.entries(meters)) {
        if (meterId !== ENERGY) continue;
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(10);
      }
    }

    // State traits/meters match the effects recorded on the golden rule_fired events.
    const expectedMarked = [...new Set(ruleFired
      .filter((event) => event.payload.outcomes.traitsAdded.includes(MARK))
      .map((event) => event.payload.characterId))].sort();
    const expectedMeterChanged = [...new Set(ruleFired
      .filter((event) => event.payload.outcomes.meterChanges
        .some((change) => change.meterId === ENERGY && change.before !== change.after))
      .map((event) => event.payload.characterId))].sort();
    expect(markedCharacters).toEqual(expectedMarked);
    expect(meterChangedCharacters).toEqual(expectedMeterChanged);
    const replayedMeters = new Map<string, number>();
    for (const event of ruleFired) {
      for (const change of event.payload.outcomes.meterChanges) {
        if (change.meterId !== ENERGY) continue;
        expect(change.before).toBe(replayedMeters.get(event.payload.characterId) ?? INITIAL);
        replayedMeters.set(event.payload.characterId, change.after);
      }
    }
    for (const [characterId, value] of replayedMeters) {
      expect(meterMap[characterId]?.[ENERGY], characterId).toBe(value);
    }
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
