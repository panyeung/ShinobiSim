import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  pageKeyFor,
  rememberPageSession,
  type PageSessionIdentity,
} from '../../src/ui/shell';
import type {
  CapabilityLabel,
  DashboardDto,
  Route,
  SessionScope,
  UiSession,
} from '../../src/ui/model';

const M6_CAPABILITIES: readonly CapabilityLabel[] = ['career-combat', 'civilization'];
const M9_CAPABILITIES: readonly CapabilityLabel[] = ['standard-legacy'];

function dashOf(scope: SessionScope): DashboardDto {
  return {
    scope,
    revision: 0,
    month: 0,
    controlledCharacterId: 'character_a',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 1, totalCharacters: 1, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function activeSession(engine: 'm6' | 'm9', worldId: string, epoch: number): UiSession {
  const scope: SessionScope = { engine, worldId, branchId: 'main' };
  return {
    kind: engine,
    epoch,
    scope,
    capabilities: engine === 'm6' ? M6_CAPABILITIES : M9_CAPABILITIES,
    revision: 0,
    dashboard: dashOf(scope),
    lock: 'owned',
  };
}

const NONE: UiSession = { kind: 'none' };
const NEW_ROUTE: Route = { id: 'new', params: {} };
const HOME_ROUTE: Route = { id: 'home', params: {} };

describe('M11 D63: shell page key follows the last non-none session (scope + epoch)', () => {
  it('open -> none -> new open keeps the page mounted through none and remounts only for the new session', () => {
    let last: PageSessionIdentity | null = null;
    const keyOf = (session: UiSession, route: Route = NEW_ROUTE): string => {
      last = rememberPageSession(last, session);
      return pageKeyFor(route, last);
    };

    const initial = keyOf(NONE);
    const opened = keyOf(activeSession('m9', 'world_a', 1));
    expect(opened).not.toBe(initial);

    const cleared = keyOf(NONE);
    expect(cleared).toBe(opened);

    // Re-rendering while still none keeps the exact same key.
    expect(keyOf(NONE)).toBe(opened);

    // A session switch (new scope and epoch) remounts the page once.
    const switched = keyOf(activeSession('m6', 'world_b', 2));
    expect(switched).not.toBe(opened);
    expect(keyOf(NONE)).toBe(switched);

    // A new session on the same world also gets a new epoch, so it remounts.
    const reopened = keyOf(activeSession('m6', 'world_b', 3));
    expect(reopened).not.toBe(switched);
  });

  it('keeps route changes part of the key while the session identity is retained through none', () => {
    let last: PageSessionIdentity | null = null;
    const opened = activeSession('m9', 'world_a', 4);
    last = rememberPageSession(last, opened);
    const newKey = pageKeyFor(NEW_ROUTE, last);
    const homeKey = pageKeyFor(HOME_ROUTE, last);
    expect(newKey).not.toBe(homeKey);

    const retained = rememberPageSession(last, NONE);
    expect(pageKeyFor(NEW_ROUTE, retained)).toBe(newKey);
    expect(pageKeyFor(HOME_ROUTE, retained)).toBe(homeKey);
  });

  it('property: none never changes the key and only a new scope+epoch changes it (fast-check)', () => {
    const stepArb: fc.Arbitrary<UiSession> = fc.oneof(
      fc.constant(NONE),
      fc.record({
        engine: fc.constantFrom<'m6' | 'm9'>('m6', 'm9'),
        worldId: fc.string({ minLength: 1, maxLength: 8 }),
        epoch: fc.integer({ min: 1, max: 9 }),
      }).map(({ engine, worldId, epoch }) => activeSession(engine, worldId, epoch)),
    );
    fc.assert(
      fc.property(fc.array(stepArb, { minLength: 1, maxLength: 20 }), (steps) => {
        let last: PageSessionIdentity | null = null;
        let previousKey = pageKeyFor(NEW_ROUTE, last);
        for (const step of steps) {
          const before = last;
          last = rememberPageSession(last, step);
          const key = pageKeyFor(NEW_ROUTE, last);
          if (step.kind === 'none') {
            expect(key).toBe(previousKey);
            expect(last).toEqual(before);
          } else {
            expect(last).not.toBeNull();
            expect(last?.epoch).toBe(step.epoch);
            expect(last?.scope).toEqual(step.scope);
            const sameIdentity = before !== null
              && before.epoch === step.epoch
              && before.scope.engine === step.scope.engine
              && before.scope.worldId === step.scope.worldId
              && before.scope.branchId === step.scope.branchId;
            expect(key === previousKey).toBe(sameIdentity);
          }
          previousKey = key;
        }
      }),
      { numRuns: 50, seed: 20261230 },
    );
  });
});
