import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// @ts-expect-error The M7 golden CLI is a .mts module exporting the scenario registration constants.
import { M7_CLI_GOLDEN_SCENARIOS, M7_GOLDEN_SCENARIO, M8_CLI_GOLDEN_SCENARIOS, M8_GOLDEN_SCENARIO } from '../../tools/golden-run.mts';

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

  it('registers the additive M8 golden scenarios without touching the M7 registration', () => {
    expect(M8_GOLDEN_SCENARIO).toBe('m8-public-24m');
    expect(M8_CLI_GOLDEN_SCENARIOS).toEqual(['m8-historical-240m']);
    const public24m = loadM7Snapshot('m8-public-24m') as unknown as M7GoldenSnapshot & {
      readonly prehistoryMonths: number;
    };
    expect(public24m.scenario).toBe('m8-public-24m');
    expect(public24m.seed).toBe('m8-golden-public-1');
    expect(public24m.engineVersion).toBe('0.10.0');
    expect(public24m.schemaVersion).toBe(10);
    expect(public24m.contentPack).toBe('shinobi-m8@1.0.0');
    expect(public24m.prehistoryMonths).toBe(0);
    expect(public24m.months).toBe(24);
    expect(public24m.finalMonthIndex).toBe(24);
    expect(public24m.finalRevision).toBe(25);
    expect(public24m.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(public24m.records).toHaveLength(24);
    for (const [index, record] of public24m.records.entries()) {
      expect(record.monthIndex).toBe(index + 1);
      expect(record.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.commandStatuses.at(-1)).toBe('advance:applied');
    }
    expect(public24m.records[0]!.revision).toBe(2);
    expect(public24m.records[0]!.commandStatuses).toEqual(['select_start_character:applied', 'advance:applied']);

    const historical = loadM7Snapshot('m8-historical-240m') as unknown as M7GoldenSnapshot & {
      readonly prehistoryMonths: number;
    };
    expect(historical.scenario).toBe('m8-historical-240m');
    expect(historical.seed).toBe('m8-historical-golden-1');
    expect(historical.engineVersion).toBe('0.10.0');
    expect(historical.schemaVersion).toBe(10);
    expect(historical.contentPack).toBe('shinobi-m8@1.0.0');
    expect(historical.prehistoryMonths).toBe(240);
    expect(historical.months).toBe(12);
    expect(historical.finalMonthIndex).toBe(252);
    expect(historical.finalRevision).toBe(253);
    expect(historical.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(historical.records).toHaveLength(12);
    for (const [index, record] of historical.records.entries()) {
      expect(record.monthIndex).toBe(241 + index);
      expect(record.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.commandStatuses.at(-1)).toBe('advance:applied');
    }
    expect(historical.records[0]!.commandStatuses).toEqual(['select_start_character:applied', 'advance:applied']);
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
    // D1/D2 public baseline (architect ruling B, M7-C16-ESC-D-FIX): after the D1 tithe
    // fix really debits materials, the controlled character's balance drops below
    // M7_REALM_ENTRY_COST_MATERIALS (4), so the public 24-month sequence applies only
    // these four non-advance command kinds and every enter_realm attempt is rejected.
    // This fixture is NOT a general realm reachability promise: realm success coverage
    // has explicit owners elsewhere:
    //   - tests/integration/m7Commands.test.ts (M7-T-08/T-13 real-engine command matrix,
    //     enter/leave positive and negative cases);
    //   - tests/unit/supernatural/realms.property.test.ts (13 realm properties);
    //   - `npm run report:m7:scenarios -- --scenario realm` (M7-T-22 / S-D, seeds
    //     m7-realm-1..3, evidenceKind=staged).
    // The staged CLI scenario m7-staged-ruin-24m does NOT carry realm success either:
    // all 24 of its enter_realm attempts are rejected with REALM_GATE_AHEAD.
    for (const kind of ['explore_ruin', 'offer_pact', 'transfer_artifact', 'break_pact']) {
      expect(statuses).toContain(`${kind}:applied`);
    }
    // Positive regression for the post-D1 resource/eligibility rejections.
    expect(statuses).toContain('enter_realm:rejected:INSUFFICIENT_STOCK');
    expect(statuses.filter((status) => status === 'enter_realm:rejected:INSUFFICIENT_STOCK')).toHaveLength(22);
    expect(statuses).toContain('enter_realm:rejected:CHARACTER_UNAVAILABLE');
    expect(statuses.filter((status) => status === 'enter_realm:rejected:CHARACTER_UNAVAILABLE')).toHaveLength(1);
    expect(statuses).not.toContain('enter_realm:applied');
    expect(statuses).not.toContain('leave_realm:applied');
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

  it('whitelists only the M7 script additions at exact values and keeps slow M7 scripts out of check', () => {
    const packageJson = JSON.parse(
      readFileSync(path.resolve(FIXTURE_DIR, '..', '..', 'package.json'), 'utf8'),
    ) as { readonly scripts: Readonly<Record<string, string>> };
    const scripts = packageJson.scripts;
    // Manager decision 2026-12-19 (M7-C15): design §9 assigns mutation:report:m7 to
    // C12, baseline:m7 / report:m7:scenarios to C13 and smoke:m7 to C15, so the
    // later keys are whitelisted additions rather than absent. Presence of the
    // C13/C15 keys is optional until those cards land; when present each must
    // keep its exact value, and no other M7 script key may appear.
    const M7_ALLOWED_SCRIPTS: Readonly<Record<string, string>> = {
      'mutation:report:m7': 'tsx tools/mutation-run.mts --out artifacts/m7-mutation --min-killed-rate 0.8 --catalog m7',
      'smoke:m7': 'npm run build && tsx tools/m7-browser-smoke.mts',
      'baseline:m7': 'tsx tools/m7-performance-baseline.ts',
      'report:m7:scenarios': 'tsx tools/m7-scenario-report.mts',
    };
    expect(scripts['mutation:report:m7']).toBe(M7_ALLOWED_SCRIPTS['mutation:report:m7']);
    for (const [key, value] of Object.entries(M7_ALLOWED_SCRIPTS)) {
      expect(scripts.check).not.toContain(key);
      if (!Object.hasOwn(scripts, key)) continue;
      expect(scripts[key], `M7 script ${key} must keep its exact value`).toBe(value);
    }
    const otherM7Keys = Object.keys(scripts)
      .filter((key) => /(^|:)m7($|:)/u.test(key))
      .filter((key) => !Object.hasOwn(M7_ALLOWED_SCRIPTS, key));
    expect(otherM7Keys).toEqual([]);
    expect(scripts.check).not.toContain('golden:run');

    // M11-T1: baseline values stay exact; the only allowed M11 script key is the
    // frozen smoke:m11 value. Missing/changed keys and unknown M11 keys fail.
    const M11_ALLOWED_SCRIPTS: Readonly<Record<string, string>> = {
      'smoke:m11': 'npm run build && tsx tools/m11-browser-smoke.mts',
    };
    for (const [key, value] of Object.entries(M11_ALLOWED_SCRIPTS)) {
      expect(scripts[key], `M11 script ${key} must exist with its exact value`).toBe(value);
    }
    const otherM11Keys = Object.keys(scripts)
      .filter((key) => /(^|:)m11($|:)/u.test(key))
      .filter((key) => !Object.hasOwn(M11_ALLOWED_SCRIPTS, key));
    expect(otherM11Keys).toEqual([]);
  });
});
