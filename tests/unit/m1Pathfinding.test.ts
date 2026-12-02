import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

type RouteEdge = { edgeId: string; fromLocationId: string; toLocationId: string; durationMonths: number };

type RouteResult =
  | { status: 'found'; edgeIds: string[]; durationMonths: number }
  | { status: 'unreachable'; reason: 'NO_ROUTE' }
  | { status: 'already_at_target'; reason: 'ALREADY_AT_TARGET' };

type FindRoute = (edges: readonly RouteEdge[], fromLocationId: string, toLocationId: string) => RouteResult;

async function loadPathfinder() {
  const modulePath = '../../src/simulation/travel/pathfinding.ts';
  return await import(modulePath).catch(() => null) as { findRoute?: FindRoute } | null;
}

/**
 * Deterministic stand-in for a locale that orders lowercase before uppercase
 * (for example English). It lets the regression check reproduce the legacy
 * failure on any host, including hosts such as Danish whose own collation
 * already orders `A` before `a` and would otherwise hide the bug.
 */
function compareLowercaseFirst(left: string, right: string): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const leftChar = left[index]!;
    const rightChar = right[index]!;
    const leftFolded = leftChar.toLowerCase();
    const rightFolded = rightChar.toLowerCase();
    if (leftFolded !== rightFolded) return leftFolded < rightFolded ? -1 : 1;
    if (leftChar !== rightChar) return leftChar === leftFolded ? -1 : 1;
  }
  return left.length - right.length;
}

function assertEqualCostTieBreak(findRoute: FindRoute): void {
  fc.assert(fc.property(
    fc.stringMatching(/^[a-z0-9]{1,5}$/),
    fc.integer({ min: 1, max: 64 }),
    fc.boolean(),
    (stem, durationMonths, lowercaseFirst) => {
      const equalCost: RouteEdge[] = [
        { edgeId: `a-${stem}`, fromLocationId: 'start', toLocationId: 'finish', durationMonths },
        { edgeId: `A-${stem}`, fromLocationId: 'start', toLocationId: 'finish', durationMonths },
      ];
      // Independent oracle: UTF-16 code-unit minimum over the equal-cost ids.
      const expected = equalCost
        .map((edge) => edge.edgeId)
        .reduce((smallest, edgeId) => (edgeId < smallest ? edgeId : smallest));
      const edges = lowercaseFirst ? equalCost : [...equalCost].reverse();

      expect(findRoute(edges, 'start', 'finish')).toEqual({
        status: 'found',
        edgeIds: [expected],
        durationMonths,
      });
    },
  ), { seed: 20261201, numRuns: 100 });
}

describe('M1 pure route selection contract', () => {
  it('[M1-TRAVEL-01] uses locale-independent code-point order for equal routes', async () => {
    const pathfinder = await loadPathfinder();
    expect(pathfinder?.findRoute).toBeTypeOf('function');
    if (!pathfinder?.findRoute) return;

    const result = pathfinder.findRoute([
      { edgeId: 'a-edge', fromLocationId: 'start', toLocationId: 'finish', durationMonths: 1 },
      { edgeId: 'A-edge', fromLocationId: 'start', toLocationId: 'finish', durationMonths: 1 },
    ], 'start', 'finish');

    expect(result).toMatchObject({ status: 'found', edgeIds: ['A-edge'], durationMonths: 1 });
  });

  it('[M1-PROP-07] picks the UTF-16 code-unit minimum id for a generated equal-cost case pair in either insertion order', async () => {
    const pathfinder = await loadPathfinder();
    expect(pathfinder?.findRoute).toBeTypeOf('function');
    if (!pathfinder?.findRoute) return;

    assertEqualCostTieBreak(pathfinder.findRoute);
  });

  it('[M1-PROP-08] catches a legacy localeCompare tie-break under a forced lowercase-first collation', async () => {
    const pathfinder = await loadPathfinder();
    expect(pathfinder?.findRoute).toBeTypeOf('function');
    if (!pathfinder?.findRoute) return;
    const findRoute = pathfinder.findRoute;

    const originalLocaleCompare = String.prototype.localeCompare;
    String.prototype.localeCompare = function (this: string, that: string): number {
      return compareLowercaseFirst(this, that);
    };
    try {
      // Guard: the stub exposes the problematic ordering even when the host
      // locale orders `A` before `a` and would otherwise hide the bug.
      expect('A-0'.localeCompare('a-0')).toBeGreaterThan(0);
      assertEqualCostTieBreak(findRoute);
    } finally {
      String.prototype.localeCompare = originalLocaleCompare;
    }
  });

  it('[M1-TRAVEL-03] returns NO_ROUTE for disconnected nodes without mutating route content', async () => {
    const pathfinder = await loadPathfinder();
    expect(pathfinder?.findRoute).toBeTypeOf('function');
    if (!pathfinder?.findRoute) return;

    const edges: RouteEdge[] = [
      { edgeId: 'route:a-b', fromLocationId: 'a', toLocationId: 'b', durationMonths: 1 },
      { edgeId: 'route:c-d', fromLocationId: 'c', toLocationId: 'd', durationMonths: 1 },
    ];
    const before = structuredClone(edges);
    expect(pathfinder.findRoute(edges, 'a', 'd')).toMatchObject({
      status: 'unreachable',
      reason: 'NO_ROUTE',
    });
    expect(edges).toEqual(before);
  });
});
