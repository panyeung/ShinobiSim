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
    const findRoute = pathfinder.findRoute;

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
