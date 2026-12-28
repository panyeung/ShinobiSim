import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { guardRoute, routeHash, ROUTE_REASON } from '../../src/ui/routes';
import {
  describeRouteFallback,
  describeUncaughtError,
  describeUnavailablePage,
  GameShell,
  RETURN_TO_MENU_HASH,
  ShellErrorBoundary,
  UNAVAILABLE_PAGE_TITLE,
} from '../../src/ui/shell';

const NON_EMPTY_FIELDS = ['happened', 'dataStatus', 'nextStep', 'code'] as const;

describe('M10 errors: invalid route fallback and menu reachability', () => {
  it('keeps the menu reachable from every fallback code and classifies three-part copy', () => {
    const active = { session: { kind: 'm9' as const }, developer: false };
    const noSession = { session: { kind: 'none' as const }, developer: false };
    const invalid = guardRoute('#/bogus', active);
    const activeMap = guardRoute('#/game/map', active);
    const noSessionGame = guardRoute('#/game/home', noSession);
    const developerOnly = guardRoute('#/game/developer', active);

    expect(invalid.fallback).toBe('invalid');
    // M11 activates previously stage-2 routes: map resolves directly under an active session.
    expect(activeMap.fallback).toBeNull();
    expect(activeMap.redirected).toBe(false);
    expect(activeMap.route).toEqual({ id: 'map', params: {} });
    expect(noSessionGame.fallback).toBe('no-session');
    expect(developerOnly.fallback).toBe('developer-only');
    expect(guardRoute('#/bogus', active).reason).toBe(ROUTE_REASON.invalid);

    expect(routeHash(invalid.route)).toBe(RETURN_TO_MENU_HASH);
    expect(routeHash(activeMap.route)).toBe('#/game/map');
    expect(routeHash(noSessionGame.route)).toBe(RETURN_TO_MENU_HASH);
    expect(routeHash(developerOnly.route)).toBe('#/game/settings');
    expect(RETURN_TO_MENU_HASH).toBe('#/menu');

    const codes = new Set<string>();
    for (const fallback of ['invalid', 'phase2', 'no-session', 'developer-only'] as const) {
      const report = describeRouteFallback(fallback);
      expect(report.code.length).toBeGreaterThan(0);
      expect(codes.has(report.code)).toBe(false);
      codes.add(report.code);
      for (const field of NON_EMPTY_FIELDS) {
        expect(typeof report[field]).toBe('string');
        expect(report[field].length).toBeGreaterThan(0);
      }
      expect(report.happened.length + report.dataStatus.length + report.nextStep.length).toBeGreaterThan(20);
      expect(report.dataStatus).toContain('存档');
      expect(report.returnHash.startsWith('#/')).toBe(true);
    }
    expect(describeRouteFallback('phase2').happened).toContain('阶段 2');
    expect(describeRouteFallback('phase2').returnHash).toBe(RETURN_TO_MENU_HASH);
    expect(describeRouteFallback('no-session').returnHash).toBe(RETURN_TO_MENU_HASH);
    expect(describeRouteFallback('invalid').returnHash).toBe(RETURN_TO_MENU_HASH);
    expect(describeRouteFallback('developer-only').returnHash).toBe('#/game/settings');
  });

  it('describes a missing page module as 尚未接入 with a reachable return instead of an empty page', () => {
    expect(typeof GameShell).toBe('function');
    expect(UNAVAILABLE_PAGE_TITLE).toBe('尚未接入');
    const report = describeUnavailablePage('近况');
    expect(report.happened).toContain('尚未接入');
    expect(report.happened).toContain('近况');
    expect(report.returnHash).toBe(RETURN_TO_MENU_HASH);
    expect(report.code.length).toBeGreaterThan(0);
    for (const field of NON_EMPTY_FIELDS) {
      expect(typeof report[field]).toBe('string');
      expect(report[field].length).toBeGreaterThan(0);
    }
  });
});

describe('M10 errors: uncaught error classification and boundary state', () => {
  it('classifies uncaught render errors into what happened / data status / next step / technical code', () => {
    const report = describeUncaughtError(new TypeError('boom detail'));
    expect(report.happened.length).toBeGreaterThan(0);
    expect(report.dataStatus).toContain('存档');
    expect(report.nextStep).toContain('开始页');
    expect(report.code).toBe('TypeError');
    expect(report.detail).toContain('boom detail');

    const coded = Object.assign(new Error('coded'), { code: 'E_UI_RENDER' });
    expect(describeUncaughtError(coded).code).toBe('E_UI_RENDER');

    const bare: unknown = 'plain failure';
    const plainReport = describeUncaughtError(bare);
    expect(plainReport.code).toBe('UNCAUGHT_ERROR');
    expect(plainReport.detail).toBe('plain failure');
    for (const field of NON_EMPTY_FIELDS) {
      expect(typeof plainReport[field]).toBe('string');
      expect(plainReport[field].length).toBeGreaterThan(0);
    }
  });

  it('stores the classified report on the boundary state and never leaks raw error objects as text', () => {
    const state = ShellErrorBoundary.getDerivedStateFromError(new RangeError('bad range'));
    expect(state.error).not.toBeNull();
    expect(state.error?.happened.length).toBeGreaterThan(0);
    expect(state.error?.dataStatus.length).toBeGreaterThan(0);
    expect(state.error?.nextStep.length).toBeGreaterThan(0);
    expect(state.error?.code).toBe('RangeError');
    expect(JSON.stringify(state.error)).not.toContain('[object Object]');
  });

  it('property: arbitrary thrown values classify into non-empty three-part copy without throwing (fast-check)', () => {
    const thrown = fc.oneof(
      fc.anything(),
      fc.constant(new Error('e')),
      fc.constant(Object.assign(new Error('c'), { code: 'E_CUSTOM' })),
    );
    fc.assert(
      fc.property(thrown, (value) => {
        const report = describeUncaughtError(value);
        for (const field of NON_EMPTY_FIELDS) {
          expect(typeof report[field]).toBe('string');
          expect(report[field].length).toBeGreaterThan(0);
        }
        expect(report.dataStatus).toContain('存档');
        expect(report.nextStep).toContain('开始页');
        if (report.detail !== null) expect(typeof report.detail).toBe('string');
      }),
      { seed: 20261226, numRuns: 100 },
    );
  });
});
