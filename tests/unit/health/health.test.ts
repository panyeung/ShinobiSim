import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { aggregateInjury, effectiveAttribute, escapeResult, recoverHealth, releaseCaptive, type HealthState, type Injury, type InjuryArea } from '../../../src/simulation/health/health';

const base: HealthState = { characterId: 'captive', vitality: 900, energy: 800, injuries: [], captivity: { captorCharacterId: 'captor', capturedMonthIndex: 0 }, lastEscapeAttemptMonthIndex: null, lastCaptivityExitMonthIndex: null };
describe('M4 health reducers', () => {
  it('keeps attributes immutable and clamps penalties at zero', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 10000 }), (baseValue) => effectiveAttribute(baseValue, [{ area: 'head', level: 3, remainingRecoveryMonths: 8 }], 'focus') === Math.max(0, baseValue - 2000)));
    expect(effectiveAttribute(1200, [{ area: 'torso', level: 1, remainingRecoveryMonths: 2 }], 'strength')).toBe(700);
  });
  it.each([[1, 2], [2, 4], [3, 8]])('recovers injury level %i', (level, months) => {
    const injury: Injury = { area: 'head', level: level as Injury['level'], remainingRecoveryMonths: months };
    expect(aggregateInjury([], injury)).toEqual([injury]);
  });
  it('enforces the fresh recovery months of every injury level explicitly', () => {
    const mapping: [Injury['level'], number][] = [[1, 2], [2, 4], [3, 8]];
    for (const [level, months] of mapping) {
      expect(aggregateInjury([], { area: 'torso', level, remainingRecoveryMonths: months }))
        .toEqual([{ area: 'torso', level, remainingRecoveryMonths: months }]);
      for (let wrong = 1; wrong <= 8; wrong++) {
        if (wrong !== months) expect(() => aggregateInjury([], { area: 'torso', level, remainingRecoveryMonths: wrong })).toThrow('INVALID_INJURY_STATE');
      }
    }
  });
  it('rejects invalid injury recovery mapping and duplicate areas', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 9 }).filter((months) => ![2, 4, 8].includes(months)), (months) => {
      expect(() => aggregateInjury([], { area: 'head', level: 1, remainingRecoveryMonths: months })).toThrow(); return true;
    }));
    expect(() => aggregateInjury([{ area: 'head', level: 1, remainingRecoveryMonths: 2 }, { area: 'head', level: 2, remainingRecoveryMonths: 4 }], { area: 'leg', level: 1, remainingRecoveryMonths: 2 })).toThrow();
  });
  it('merges a valid recovering injury with a new same-area injury without rejecting it', () => {
    const recovering: Injury[] = [{ area: 'head', level: 1, remainingRecoveryMonths: 1 }];
    expect(aggregateInjury(recovering, { area: 'head', level: 2, remainingRecoveryMonths: 4 })).toEqual([{ area: 'head', level: 2, remainingRecoveryMonths: 4 }]);
    expect(aggregateInjury([{ area: 'leg', level: 3, remainingRecoveryMonths: 7 }], { area: 'leg', level: 1, remainingRecoveryMonths: 2 })).toEqual([{ area: 'leg', level: 3, remainingRecoveryMonths: 7 }]);
    expect(recovering).toEqual([{ area: 'head', level: 1, remainingRecoveryMonths: 1 }]);
  });
  it('produces sorted unique valid injuries for any schema-valid recovering set and fresh injury', () => {
    const areaOrder: InjuryArea[] = ['head', 'torso', 'arm', 'leg'];
    const area = fc.constantFrom(...areaOrder);
    const level = fc.constantFrom<Injury['level']>(1, 2, 3);
    const fullRecovery = (value: Injury['level']) => value === 1 ? 2 : value === 2 ? 4 : 8;
    fc.assert(fc.property(
      fc.uniqueArray(fc.record({ area, level, remainingRecoveryMonths: fc.integer({ min: 1, max: 8 }) }), { maxLength: 4, selector: (injury) => injury.area }),
      fc.record({ area, level }).map(({ area: incomingArea, level: incomingLevel }) => ({ area: incomingArea, level: incomingLevel, remainingRecoveryMonths: fullRecovery(incomingLevel) })),
      (injuries, incoming) => {
        const prior = injuries.find((injury) => injury.area === incoming.area);
        const snapshot = JSON.stringify({ injuries, incoming });
        const result = aggregateInjury(injuries, incoming);
        expect(JSON.stringify({ injuries, incoming })).toBe(snapshot);
        expect(result).toHaveLength(injuries.length + (prior ? 0 : 1));
        expect(result.map((injury) => injury.area)).toEqual([...result.map((injury) => injury.area)].sort((left, right) => areaOrder.indexOf(left) - areaOrder.indexOf(right)));
        expect(new Set(result.map((injury) => injury.area)).size).toBe(result.length);
        for (const before of injuries.filter((injury) => injury.area !== incoming.area)) {
          expect(result.find((injury) => injury.area === before.area)).toEqual(before);
        }
        const merged = result.find((injury) => injury.area === incoming.area)!;
        expect(merged.level).toBe(Math.max(prior?.level ?? 0, incoming.level));
        expect(merged.remainingRecoveryMonths).toBe(Math.max(prior?.remainingRecoveryMonths ?? 0, incoming.remainingRecoveryMonths));
        for (const injury of result) {
          expect([1, 2, 3]).toContain(injury.level);
          expect(injury.remainingRecoveryMonths).toBeGreaterThanOrEqual(1);
          expect(injury.remainingRecoveryMonths).toBeLessThanOrEqual(8);
        }
        return true;
      },
    ));
  });
  it('rejects malformed injuries and inputs without mutating them', () => {
    const existing: Injury[] = [{ area: 'head', level: 1, remainingRecoveryMonths: 2 }];
    const incoming: Injury = { area: 'leg', level: 1, remainingRecoveryMonths: 2 };
    const snapshot = JSON.stringify({ existing, incoming });
    fc.assert(fc.property(fc.integer({ min: -5, max: 20 }).filter((months) => months < 1 || months > 8), (months) => {
      expect(() => aggregateInjury([{ area: 'head', level: 1, remainingRecoveryMonths: months }], incoming)).toThrow('INVALID_INJURY_STATE');
      return true;
    }));
    expect(() => aggregateInjury([{ area: 'head', level: 4 as Injury['level'], remainingRecoveryMonths: 4 }], incoming)).toThrow('INVALID_INJURY_STATE');
    expect(() => aggregateInjury([{ area: 'neck' as InjuryArea, level: 1, remainingRecoveryMonths: 2 }], incoming)).toThrow('INVALID_INJURY_STATE');
    expect(() => aggregateInjury([{ area: 'head', level: 1, remainingRecoveryMonths: 2 }, { area: 'head', level: 1, remainingRecoveryMonths: 1 }], incoming)).toThrow('INVALID_INJURY_STATE');
    expect(() => aggregateInjury(existing, { area: 'head', level: 1, remainingRecoveryMonths: 1 })).toThrow('INVALID_INJURY_STATE');
    expect(JSON.stringify({ existing, incoming })).toBe(snapshot);
  });
  it('recovers health, clears death injuries without event, and keeps inputs unchanged', () => {
    const injured = { ...base, injuries: [{ area: 'leg' as const, level: 1 as const, remainingRecoveryMonths: 1 }] };
    const result = recoverHealth(injured, true);
    expect(result.state.injuries).toEqual([]);
    expect(result.event).toMatchObject({ type: 'injury_recovered', payload: { changes: [{ area: 'leg', remainingRecoveryMonths: 0 }] } });
    expect(recoverHealth(injured, false)).toMatchObject({ state: { vitality: 0, energy: 0, injuries: [], captivity: null }, event: null });
    expect(injured.injuries).toHaveLength(1);
  });
  it('restores exactly 50 vitality and 100 energy per month up to the cap', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 1000 }),
      fc.integer({ min: 0, max: 1000 }),
      (vitality, energy) => {
        const state: HealthState = { ...base, vitality, energy, injuries: [], captivity: null };
        const result = recoverHealth(state, true);
        expect(result.state.vitality).toBe(Math.min(1000, vitality + 50));
        expect(result.state.energy).toBe(Math.min(1000, energy + 100));
        expect(result.event).toBeNull();
        expect(state.vitality).toBe(vitality);
        expect(state.energy).toBe(energy);
      },
    ), { seed: 20261216, numRuns: 200 });
  });
  it('implements zero-guard auto success, threshold comparison and monthly lock', () => {
    expect(escapeResult({ captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'npc', captiveAgility: 0, guards: 0, guardAgility: 0, monthIndex: 1, rollBP: null, lastAttemptMonthIndex: null })).toMatchObject({ success: true, chanceBP: 10000, rollBP: null });
    expect(escapeResult({ captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'player', captiveAgility: 10000, guards: 1, guardAgility: 0, monthIndex: 1, rollBP: 8999, lastAttemptMonthIndex: null }).success).toBe(true);
    expect(() => escapeResult({ captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'player', captiveAgility: 0, guards: 1, guardAgility: 0, monthIndex: 1, rollBP: 0, lastAttemptMonthIndex: 1 })).toThrow('ESCAPE_ALREADY_ATTEMPTED');
  });
  it('accepts the guarded roll domain 0..9999 and keeps the strict success comparison', () => {
    const guarded = { captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'npc' as const, captiveAgility: 5000, guards: 1, guardAgility: 5000, monthIndex: 3, lastAttemptMonthIndex: null };
    fc.assert(fc.property(fc.integer({ min: 0, max: 9999 }), (rollBP) => {
      const result = escapeResult({ ...guarded, rollBP });
      expect(result.rollBP).toBe(rollBP);
      expect(result.success).toBe(rollBP < result.chanceBP);
      return true;
    }));
    expect(escapeResult({ ...guarded, rollBP: 9999 })).toMatchObject({ success: false, chanceBP: 4000, rollBP: 9999 });
    expect(() => escapeResult({ ...guarded, rollBP: 10000 })).toThrow('INVALID_ESCAPE_ROLL');
  });
  it('rejects malformed escape state without synthesizing IDs', () => {
    const valid = { captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'player' as const, captiveAgility: 5000, guards: 1, guardAgility: 5000, monthIndex: 2, rollBP: 5000, lastAttemptMonthIndex: null };
    fc.assert(fc.property(fc.constantFrom(null, '', 'x'), (captorCharacterId) => { expect(() => escapeResult({ ...valid, captorCharacterId })).toThrow(); return true; }));
    fc.assert(fc.property(fc.integer().filter((guards) => guards !== 0 && guards !== 1), (guards) => { expect(() => escapeResult({ ...valid, guards })).toThrow(); return true; }));
    fc.assert(fc.property(fc.integer().filter((agility) => agility < 0 || agility > 10000), (agility) => {
      expect(() => escapeResult({ ...valid, captiveAgility: agility })).toThrow();
      expect(() => escapeResult({ ...valid, guardAgility: agility })).toThrow();
      return true;
    }));
    for (const input of [
      { ...valid, monthIndex: -1 }, { ...valid, monthIndex: 1.5 }, { ...valid, rollBP: -1 }, { ...valid, rollBP: 10000 },
    ]) expect(() => escapeResult(input)).toThrow();
    expect(() => escapeResult({ ...valid, captorCharacterId: null, guards: 0, rollBP: null })).toThrow();
  });
  it('releases once and preserves source state', () => {
    const snapshot = JSON.stringify(base);
    const released = releaseCaptive(base, 'authorized_command', 1);
    expect(released.event).toMatchObject({ type: 'captive_released', payload: { captorCharacterId: 'captor', releaseMonthIndex: 1 } });
    expect(released.state.lastCaptivityExitMonthIndex).toBe(1);
    expect(base.captivity).not.toBeNull();
    expect(JSON.stringify(base)).toBe(snapshot);
  });
  it('rejects releasing a character whose captivity is already absent', () => {
    const free: HealthState = { ...base, captivity: null };
    expect(() => releaseCaptive(free, 'authorized_command', 1)).toThrow('NOT_CAPTIVE');
  });
  it('rejects every release on a non-captive state without mutating it', () => {
    const state = fc.record({
      characterId: fc.string({ minLength: 1 }),
      vitality: fc.integer({ min: 0, max: 1000 }),
      energy: fc.integer({ min: 0, max: 1000 }),
      lastEscapeAttemptMonthIndex: fc.option(fc.nat(), { nil: null }),
      lastCaptivityExitMonthIndex: fc.option(fc.nat(), { nil: null }),
    });
    fc.assert(fc.property(
      state,
      fc.constantFrom('captor_died' as const, 'captor_captured' as const, 'authorized_command' as const),
      fc.nat(),
      (partial, reason, monthIndex) => {
        const free: HealthState = { ...partial, injuries: [], captivity: null };
        const snapshot = JSON.stringify(free);
        expect(() => releaseCaptive(free, reason, monthIndex)).toThrow('NOT_CAPTIVE');
        expect(JSON.stringify(free)).toBe(snapshot);
        return true;
      },
    ));
  });
});
