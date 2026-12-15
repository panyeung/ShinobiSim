import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { M2_RULES_BASELINE } from '../../src/simulation/core/m2Rules';
import {
  M5_DEFAULT_LIFESPAN_SCALE_BP,
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_EVENT_FORMAT_VERSION,
  M5_LIFESPAN_SCALE_BP_MAX,
  M5_LIFESPAN_SCALE_BP_MIN,
  M5_SANDBOX_SETTINGS_VERSION,
  M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
  m5EmittedEventSchema,
  type M5SandboxSettings,
} from '../../src/simulation/core/m5Types';
import {
  defaultM5SandboxSettings,
  mortalityHazardBpWithSandbox,
  reduceSetSandboxSettings,
  scaleMortalityBandsForM5,
  validateM5SandboxSettings,
  type M5MortalityBand,
  type M5SandboxCommandState,
} from '../../src/simulation/sandbox/m5Sandbox';

/**
 * Frozen M2 `mortalityHazardBP` band walk (monthly.ts). The approved M2 band
 * table is:
 *   age < 720 months            -> 0 BP
 *   720 <= age < 840 months     -> 20 BP
 *   840 <= age < 960 months     -> 100 BP
 *   age >= 960 months           -> 500 BP (open-ended null band)
 */
function frozenM2Hazard(ageMonths: number): number {
  for (const band of M2_RULES_BASELINE.mortalityBands) {
    if (band.maxAgeMonthsExclusive === null || ageMonths < band.maxAgeMonthsExclusive) return band.hazardBP;
  }
  return 0;
}

function bandWalk(ageMonths: number, bands: readonly M5MortalityBand[]): number {
  for (const band of bands) {
    if (band.maxAgeMonthsExclusive === null || ageMonths < band.maxAgeMonthsExclusive) return band.hazardBP;
  }
  return 0;
}

const BASE_STATE: M5SandboxCommandState = {
  revision: 7,
  sandbox: { ...M5_DEFAULT_SANDBOX_SETTINGS },
  politics: { controlledCharacterId: 'character_controller' },
  characters: [
    { characterId: 'character_controller', status: 'living' },
    { characterId: 'character_other', status: 'living' },
    { characterId: 'character_dead', status: 'deceased' },
  ],
};

const scaleArb = fc.integer({ min: M5_LIFESPAN_SCALE_BP_MIN, max: M5_LIFESPAN_SCALE_BP_MAX });
const ageArb = fc.integer({ min: 0, max: 6_000 });
const bandsArb: fc.Arbitrary<M5MortalityBand[]> = fc.tuple(
  fc.array(
    fc.tuple(
      fc.integer({ min: 1, max: 5_000 }),
      fc.integer({ min: 0, max: 10_000 }),
    ),
    { minLength: 0, maxLength: 4 },
  ),
  fc.integer({ min: 0, max: 10_000 }),
).map(([entries, openHazardBP]) => {
  const byCutoff = new Map<number, number>();
  for (const [cutoff, hazardBP] of entries) byCutoff.set(cutoff, hazardBP);
  const cutoffs = [...byCutoff.keys()].sort((left, right) => left - right);
  const bands: M5MortalityBand[] = cutoffs.map((cutoff) => ({
    maxAgeMonthsExclusive: cutoff,
    hazardBP: byCutoff.get(cutoff)!,
  }));
  bands.push({ maxAgeMonthsExclusive: null, hazardBP: openHazardBP });
  return bands;
});

describe('M5 sandbox lifespan rule: frozen M2 default regression', () => {
  it('keeps the frozen M2 mortalityBands baseline content unchanged', () => {
    expect(M2_RULES_BASELINE.mortalityBands).toEqual([
      { maxAgeMonthsExclusive: 720, hazardBP: 0 },
      { maxAgeMonthsExclusive: 840, hazardBP: 20 },
      { maxAgeMonthsExclusive: 960, hazardBP: 100 },
      { maxAgeMonthsExclusive: null, hazardBP: 500 },
    ]);
  });

  it('matches frozen M2 mortalityHazardBP for every age 0..1500 at lifespanScaleBp 10000', () => {
    const settings = defaultM5SandboxSettings();
    expect(settings.lifespanScaleBp).toBe(10_000);
    for (let age = 0; age <= 1_500; age += 1) {
      expect(mortalityHazardBpWithSandbox(age, M2_RULES_BASELINE, settings)).toBe(frozenM2Hazard(age));
    }
    expect(scaleMortalityBandsForM5(M2_RULES_BASELINE.mortalityBands, settings))
      .toEqual(M2_RULES_BASELINE.mortalityBands.map((band) => ({ ...band })));
  });

  it('pins the approved M2 band boundaries at the default scale', () => {
    const settings = defaultM5SandboxSettings();
    expect(mortalityHazardBpWithSandbox(719, M2_RULES_BASELINE, settings)).toBe(0);
    expect(mortalityHazardBpWithSandbox(720, M2_RULES_BASELINE, settings)).toBe(20);
    expect(mortalityHazardBpWithSandbox(839, M2_RULES_BASELINE, settings)).toBe(20);
    expect(mortalityHazardBpWithSandbox(840, M2_RULES_BASELINE, settings)).toBe(100);
    expect(mortalityHazardBpWithSandbox(959, M2_RULES_BASELINE, settings)).toBe(100);
    expect(mortalityHazardBpWithSandbox(960, M2_RULES_BASELINE, settings)).toBe(500);
    expect(mortalityHazardBpWithSandbox(1_500, M2_RULES_BASELINE, settings)).toBe(500);
  });
});

describe('M5 sandbox settings defaults and validation', () => {
  it('returns the frozen default settings as a fresh object', () => {
    const first = defaultM5SandboxSettings();
    const second = defaultM5SandboxSettings();
    expect(first).toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
    expect(first).toEqual(M5_DEFAULT_SANDBOX_SETTINGS);
    expect(first.lifespanScaleBp).toBe(M5_DEFAULT_LIFESPAN_SCALE_BP);
    expect(first.settingsVersion).toBe(M5_SANDBOX_SETTINGS_VERSION);
    expect(first).not.toBe(second);
    expect(first).not.toBe(M5_DEFAULT_SANDBOX_SETTINGS);
  });

  it('accepts the inclusive bounds 1000 and 10000', () => {
    for (const value of [M5_LIFESPAN_SCALE_BP_MIN, M5_LIFESPAN_SCALE_BP_MAX]) {
      expect(validateM5SandboxSettings({ settingsVersion: 1, lifespanScaleBp: value })).toEqual({
        ok: true,
        settings: { settingsVersion: 1, lifespanScaleBp: value },
      });
    }
  });

  it('rejects 999 and 10001 with SANDBOX_SETTING_OUT_OF_RANGE', () => {
    for (const value of [999, 10_001, 0, -1, 100_000]) {
      const result = validateM5SandboxSettings({ settingsVersion: 1, lifespanScaleBp: value });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('SANDBOX_SETTING_OUT_OF_RANGE');
    }
  });

  it('never throws on malformed user input and returns INVALID_COMMAND', () => {
    const invalidInputs: unknown[] = [
      undefined,
      null,
      10_000,
      '10000',
      [],
      {},
      { lifespanScaleBp: 10_000 },
      { settingsVersion: 2, lifespanScaleBp: 10_000 },
      { settingsVersion: 1, lifespanScaleBp: 10_000, extra: true },
      { settingsVersion: 1, lifespanScaleBp: 2_500.5 },
      { settingsVersion: 1, lifespanScaleBp: Number.NaN },
      { settingsVersion: 1, lifespanScaleBp: Number.POSITIVE_INFINITY },
      { settingsVersion: 1, lifespanScaleBp: Number.MAX_SAFE_INTEGER + 1 },
    ];
    for (const input of invalidInputs) {
      expect(() => validateM5SandboxSettings(input)).not.toThrow();
      const result = validateM5SandboxSettings(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('INVALID_COMMAND');
    }
  });
});

describe('M5 mortality band scaling', () => {
  it('scales the approved M2 thresholds by floor at shortened-scenario scale 2500', () => {
    const settings: M5SandboxSettings = {
      settingsVersion: M5_SANDBOX_SETTINGS_VERSION,
      lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    };
    expect(scaleMortalityBandsForM5(M2_RULES_BASELINE.mortalityBands, settings)).toEqual([
      { maxAgeMonthsExclusive: 180, hazardBP: 0 },
      { maxAgeMonthsExclusive: 210, hazardBP: 20 },
      { maxAgeMonthsExclusive: 240, hazardBP: 100 },
      { maxAgeMonthsExclusive: null, hazardBP: 500 },
    ]);
    expect(mortalityHazardBpWithSandbox(179, M2_RULES_BASELINE, settings)).toBe(0);
    expect(mortalityHazardBpWithSandbox(180, M2_RULES_BASELINE, settings)).toBe(20);
    expect(mortalityHazardBpWithSandbox(209, M2_RULES_BASELINE, settings)).toBe(20);
    expect(mortalityHazardBpWithSandbox(210, M2_RULES_BASELINE, settings)).toBe(100);
    expect(mortalityHazardBpWithSandbox(239, M2_RULES_BASELINE, settings)).toBe(100);
    expect(mortalityHazardBpWithSandbox(240, M2_RULES_BASELINE, settings)).toBe(500);
  });

  it('keeps hazardBP values and the open-ended band unchanged at minimum scale 1000', () => {
    const settings = { settingsVersion: 1 as const, lifespanScaleBp: M5_LIFESPAN_SCALE_BP_MIN };
    const scaled = scaleMortalityBandsForM5(M2_RULES_BASELINE.mortalityBands, settings);
    expect(scaled.map((band) => band.hazardBP)).toEqual([0, 20, 100, 500]);
    expect(scaled.map((band) => band.maxAgeMonthsExclusive)).toEqual([72, 84, 96, null]);
  });
});

describe('set_sandbox_settings pure reducer', () => {
  it('accepts 1000, emits one audited event with revision +1, and matches the m5Types contract', () => {
    const result = reduceSetSandboxSettings({
      state: BASE_STATE,
      payload: { actingCharacterId: 'character_controller', lifespanScaleBp: 1_000 },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.revision).toBe(BASE_STATE.revision + 1);
    expect(result.operations).toEqual([{
      kind: 'set_sandbox_settings',
      sandbox: { settingsVersion: 1, lifespanScaleBp: 1_000 },
    }]);
    expect(result.events).toHaveLength(1);
    const event = result.events[0]!;
    expect(event).toEqual({
      type: 'sandbox_settings_changed',
      budgetClass: 'sandbox',
      participants: [{ kind: 'character', id: 'character_controller' }],
      causalRefs: [],
      payload: {
        actingCharacterId: 'character_controller',
        before: { lifespanScaleBp: 10_000 },
        after: { lifespanScaleBp: 1_000 },
      },
    });
    expect(Object.keys(event.payload)).toEqual(['actingCharacterId', 'before', 'after']);
    expect(m5EmittedEventSchema.safeParse({
      ...event,
      eventFormatVersion: M5_EVENT_FORMAT_VERSION,
      id: 'evt_000002',
      monthIndex: 0,
      sequence: 2,
      visibility: 'objective',
      commandExecutionId: 'cmd_00000001',
    }).success).toBe(true);
  });

  it('accepts 10000 when the current value differs and records before/after in order', () => {
    const state: M5SandboxCommandState = {
      ...BASE_STATE,
      sandbox: { settingsVersion: 1, lifespanScaleBp: 2_500 },
    };
    const result = reduceSetSandboxSettings({
      state,
      payload: { actingCharacterId: 'character_controller', lifespanScaleBp: 10_000 },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events[0]!.payload.before).toEqual({ lifespanScaleBp: 2_500 });
    expect(result.events[0]!.payload.after).toEqual({ lifespanScaleBp: 10_000 });
  });

  it('rejects 999 and 10001 with SANDBOX_SETTING_OUT_OF_RANGE', () => {
    for (const value of [999, 10_001]) {
      const result = reduceSetSandboxSettings({
        state: BASE_STATE,
        payload: { actingCharacterId: 'character_controller', lifespanScaleBp: value },
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('SANDBOX_SETTING_OUT_OF_RANGE');
    }
  });

  it('rejects the unchanged value with SANDBOX_SETTING_UNCHANGED', () => {
    const result = reduceSetSandboxSettings({
      state: BASE_STATE,
      payload: { actingCharacterId: 'character_controller', lifespanScaleBp: 10_000 },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('SANDBOX_SETTING_UNCHANGED');
  });

  it('rejects non-controller actors with UNAUTHORIZED_ACTOR', () => {
    const cases: Array<{ state: M5SandboxCommandState; actingCharacterId: string }> = [
      { state: BASE_STATE, actingCharacterId: 'character_other' },
      { state: { ...BASE_STATE, politics: { controlledCharacterId: null } }, actingCharacterId: 'character_controller' },
      { state: BASE_STATE, actingCharacterId: 'character_dead' },
      { state: { ...BASE_STATE, politics: { controlledCharacterId: 'character_dead' } }, actingCharacterId: 'character_dead' },
      { state: { ...BASE_STATE, politics: { controlledCharacterId: 'character_missing' } }, actingCharacterId: 'character_missing' },
    ];
    for (const { state, actingCharacterId } of cases) {
      const result = reduceSetSandboxSettings({
        state,
        payload: { actingCharacterId, lifespanScaleBp: 2_500 },
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('UNAUTHORIZED_ACTOR');
    }
  });

  it('rejects malformed payloads with INVALID_COMMAND and never throws', () => {
    const payloads: unknown[] = [
      undefined,
      null,
      [],
      {},
      { actingCharacterId: 'character_controller' },
      { lifespanScaleBp: 2_500 },
      { actingCharacterId: 'character_controller', lifespanScaleBp: 2_500.5 },
      { actingCharacterId: 'character_controller', lifespanScaleBp: 2_500, extra: 1 },
      { actingCharacterId: 'bad id', lifespanScaleBp: 2_500 },
    ];
    for (const payload of payloads) {
      expect(() => reduceSetSandboxSettings({ state: BASE_STATE, payload })).not.toThrow();
      const result = reduceSetSandboxSettings({ state: BASE_STATE, payload });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('INVALID_COMMAND');
    }
  });
});

describe('M5 sandbox generated properties', () => {
  it('property: scaled thresholds are non-increasing as lifespanScaleBp decreases; null stays null', () => {
    fc.assert(fc.property(bandsArb, scaleArb, scaleArb, (bands, leftScale, rightScale) => {
      const high = Math.max(leftScale, rightScale);
      const low = Math.min(leftScale, rightScale);
      const highBands = scaleMortalityBandsForM5(bands, { settingsVersion: 1, lifespanScaleBp: high });
      const lowBands = scaleMortalityBandsForM5(bands, { settingsVersion: 1, lifespanScaleBp: low });
      bands.forEach((band, index) => {
        const original = band.maxAgeMonthsExclusive;
        expect(highBands[index]!.hazardBP).toBe(band.hazardBP);
        expect(lowBands[index]!.hazardBP).toBe(band.hazardBP);
        if (original === null) {
          expect(highBands[index]!.maxAgeMonthsExclusive).toBeNull();
          expect(lowBands[index]!.maxAgeMonthsExclusive).toBeNull();
          return;
        }
        const highThreshold = Math.floor((original * high) / 10_000);
        const lowThreshold = Math.floor((original * low) / 10_000);
        expect(highBands[index]!.maxAgeMonthsExclusive).toBe(highThreshold);
        expect(lowBands[index]!.maxAgeMonthsExclusive).toBe(lowThreshold);
        expect(lowThreshold).toBeLessThanOrEqual(highThreshold);
      });
    }), { seed: 20261215, numRuns: 100 });
  });

  it('property: scaled thresholds never exceed their original numeric thresholds', () => {
    fc.assert(fc.property(bandsArb, scaleArb, (bands, scale) => {
      const scaled = scaleMortalityBandsForM5(bands, { settingsVersion: 1, lifespanScaleBp: scale });
      bands.forEach((band, index) => {
        const original = band.maxAgeMonthsExclusive;
        const result = scaled[index]!.maxAgeMonthsExclusive;
        if (original === null) {
          expect(result).toBeNull();
        } else {
          expect(result).toBe(Math.floor((original * scale) / 10_000));
          expect(result!).toBeLessThanOrEqual(original);
          expect(result!).toBeGreaterThanOrEqual(0);
        }
        expect(scaled[index]!.hazardBP).toBe(band.hazardBP);
      });
    }), { seed: 20261215, numRuns: 100 });
  });

  it('property: default settings identity for random age and rules', () => {
    fc.assert(fc.property(bandsArb, ageArb, (bands, age) => {
      const settings = defaultM5SandboxSettings();
      expect(mortalityHazardBpWithSandbox(age, { mortalityBands: bands }, settings))
        .toBe(bandWalk(age, bands));
      expect(scaleMortalityBandsForM5(bands, settings))
        .toEqual(bands.map((band) => ({ ...band })));
    }), { seed: 20261215, numRuns: 100 });
  });

  it('property: scaled hazard equals the manual walk over scaled thresholds for random settings', () => {
    fc.assert(fc.property(bandsArb, ageArb, scaleArb, (bands, age, scale) => {
      const settings = { settingsVersion: 1 as const, lifespanScaleBp: scale };
      expect(validateM5SandboxSettings(settings).ok).toBe(true);
      const scaledBands = scaleMortalityBandsForM5(bands, settings);
      expect(scaledBands.map((band) => band.hazardBP)).toEqual(bands.map((band) => band.hazardBP));
      expect(mortalityHazardBpWithSandbox(age, { mortalityBands: bands }, settings))
        .toBe(bandWalk(age, scaledBands));
    }), { seed: 20261215, numRuns: 100 });
  });
});
