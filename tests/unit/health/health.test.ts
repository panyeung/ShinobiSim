import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { aggregateInjury, effectiveAttribute, escapeResult, recoverHealth, releaseCaptive, type HealthState, type Injury } from '../../../src/simulation/health/health';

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
  it('rejects invalid injury recovery mapping and duplicate areas', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 9 }).filter((months) => ![2, 4, 8].includes(months)), (months) => {
      expect(() => aggregateInjury([], { area: 'head', level: 1, remainingRecoveryMonths: months })).toThrow(); return true;
    }));
    expect(() => aggregateInjury([{ area: 'head', level: 1, remainingRecoveryMonths: 2 }, { area: 'head', level: 2, remainingRecoveryMonths: 4 }], { area: 'leg', level: 1, remainingRecoveryMonths: 2 })).toThrow();
  });
  it('recovers health, clears death injuries without event, and keeps inputs unchanged', () => {
    const injured = { ...base, injuries: [{ area: 'leg' as const, level: 1 as const, remainingRecoveryMonths: 1 }] };
    const result = recoverHealth(injured, true);
    expect(result.state.injuries).toEqual([]);
    expect(result.event).toMatchObject({ type: 'injury_recovered', payload: { changes: [{ area: 'leg', remainingRecoveryMonths: 0 }] } });
    expect(recoverHealth(injured, false)).toMatchObject({ state: { vitality: 0, energy: 0, injuries: [], captivity: null }, event: null });
    expect(injured.injuries).toHaveLength(1);
  });
  it('implements zero-guard auto success, threshold comparison and monthly lock', () => {
    expect(escapeResult({ captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'npc', captiveAgility: 0, guards: 0, guardAgility: 0, monthIndex: 1, rollBP: null, lastAttemptMonthIndex: null })).toMatchObject({ success: true, chanceBP: 10000, rollBP: null });
    expect(escapeResult({ captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'player', captiveAgility: 10000, guards: 1, guardAgility: 0, monthIndex: 1, rollBP: 8999, lastAttemptMonthIndex: null }).success).toBe(true);
    expect(() => escapeResult({ captiveCharacterId: 'x', captorCharacterId: 'y', attemptKind: 'player', captiveAgility: 0, guards: 1, guardAgility: 0, monthIndex: 1, rollBP: 0, lastAttemptMonthIndex: 1 })).toThrow('ESCAPE_ALREADY_ATTEMPTED');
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
    const released = releaseCaptive(base, 'authorized_command', 1);
    expect(released.event).toMatchObject({ type: 'captive_released', payload: { captorCharacterId: 'captor', releaseMonthIndex: 1 } });
    expect(released.state.lastCaptivityExitMonthIndex).toBe(1);
    expect(base.captivity).not.toBeNull();
  });
});
