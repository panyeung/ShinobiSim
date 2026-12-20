import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// @ts-expect-error The M7 golden CLI is a .mts module exporting the scenario registration constants.
import { M7_CLI_GOLDEN_SCENARIOS, M7_GOLDEN_SCENARIO } from '../../tools/golden-run.mts';

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');

interface M7GoldenSnapshot {
  readonly scenario: string;
  readonly seed: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentPack: string;
  readonly months: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalEventCount: number;
  readonly finalHash: string;
  readonly records: readonly {
    readonly monthIndex: number;
    readonly revision: number;
    readonly hash: string;
    readonly eventCount: number;
    readonly eventsThisMonth: number;
    readonly commandStatuses: readonly string[];
  }[];
}

function loadM7Snapshot(scenario: string): M7GoldenSnapshot {
  return JSON.parse(readFileSync(path.join(FIXTURE_DIR, `golden-run-${scenario}.json`), 'utf8')) as M7GoldenSnapshot;
}

describe('M7 golden scenario registration (M7-T-28, M7-T-29)', () => {
  it('registers m7-public-24m and one CLI scenario in tools/golden-run.mts', () => {
    expect(M7_GOLDEN_SCENARIO).toBe('m7-public-24m');
    expect(M7_CLI_GOLDEN_SCENARIOS).toEqual(['m7-staged-ruin-24m']);
  });

  it('pins the m7-public-24m baseline to the C9 snapshot contract', () => {
    const snapshot = loadM7Snapshot('m7-public-24m');
    expect(snapshot.scenario).toBe('m7-public-24m');
    expect(snapshot.seed).toBe('m7-golden-public-1');
    expect(snapshot.engineVersion).toBe('0.9.0');
    expect(snapshot.schemaVersion).toBe(9);
    expect(snapshot.contentPack).toBe('shinobi-m7@1.0.0');
    expect(snapshot.months).toBe(24);
    expect(snapshot.finalMonthIndex).toBe(24);
    expect(snapshot.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(snapshot.records).toHaveLength(24);
    for (const [index, record] of snapshot.records.entries()) {
      expect(record.monthIndex).toBe(index + 1);
      expect(record.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.eventCount).toBeLessThanOrEqual(2_119);
      expect(record.commandStatuses.at(-1)).toBe('advance:applied');
    }
    const statuses = snapshot.records.flatMap((record) => record.commandStatuses);
    expect(statuses.filter((status) => status.endsWith(':applied') && !status.startsWith('advance:'))).not.toHaveLength(0);
    for (const kind of ['explore_ruin', 'offer_pact', 'transfer_artifact', 'enter_realm', 'leave_realm', 'break_pact']) {
      expect(statuses).toContain(`${kind}:applied`);
    }
  });

  it('pins the staged ruin CLI baseline with exploration, collapse, pact and confrontation paths', () => {
    const snapshot = loadM7Snapshot('m7-staged-ruin-24m');
    expect(snapshot.scenario).toBe('m7-staged-ruin-24m');
    expect(snapshot.seed).toBe('m7-golden-staged-ruin-1');
    expect(snapshot.engineVersion).toBe('0.9.0');
    expect(snapshot.schemaVersion).toBe(9);
    expect(snapshot.contentPack).toBe('shinobi-m7@1.0.0');
    expect(snapshot.months).toBe(24);
    expect(snapshot.finalMonthIndex).toBe(24);
    expect(snapshot.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(snapshot.records).toHaveLength(24);
    for (const [index, record] of snapshot.records.entries()) {
      expect(record.monthIndex).toBe(index + 1);
      expect(record.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.eventCount).toBeLessThanOrEqual(2_119);
      expect(record.commandStatuses.at(-1)).toBe('advance:applied');
    }
    const statuses = snapshot.records.flatMap((record) => record.commandStatuses);
    expect(statuses).toContain('explore_ruin:applied');
    expect(statuses).toContain('explore_ruin:rejected:RUIN_COLLAPSED');
    expect(statuses).toContain('offer_pact:applied');
    expect(statuses).toContain('break_pact:applied');
    expect(statuses).toContain('confront_creature:applied');
  });

  it('leaves the six frozen M5/M6 golden snapshots readable as golden-run/1', () => {
    const frozen = [
      'public-24m', 'lineage-staged', 'natural-3gen',
      'm6-public-24m', 'm6-staged-war-36m', 'm6-natural-emergence-120m',
    ];
    for (const scenario of frozen) {
      const snapshot = JSON.parse(
        readFileSync(path.join(FIXTURE_DIR, `golden-run-${scenario}.json`), 'utf8'),
      ) as { readonly schema: string; readonly scenario: string; readonly final: { readonly hash: string } };
      expect(snapshot.schema).toBe('golden-run/1');
      expect(snapshot.scenario).toBe(scenario);
      expect(snapshot.final.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  it('adds only the mutation:report:m7 script key and keeps slow M7 scripts out of check', () => {
    const packageJson = JSON.parse(
      readFileSync(path.resolve(FIXTURE_DIR, '..', '..', 'package.json'), 'utf8'),
    ) as { readonly scripts: Readonly<Record<string, string>> };
    expect(packageJson.scripts['mutation:report:m7'])
      .toBe('tsx tools/mutation-run.mts --out artifacts/m7-mutation --min-killed-rate 0.8 --catalog m7');
    expect(packageJson.scripts.check).not.toContain('mutation:report:m7');
    expect(packageJson.scripts.check).not.toContain('golden:run');
    expect(packageJson.scripts['smoke:m7']).toBeUndefined();
    expect(packageJson.scripts['baseline:m7']).toBeUndefined();
    expect(packageJson.scripts['report:m7:scenarios']).toBeUndefined();
  });
});
