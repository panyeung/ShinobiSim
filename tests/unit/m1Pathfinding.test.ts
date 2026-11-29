import { describe, expect, it } from 'vitest';

type RouteEdge = { edgeId: string; fromLocationId: string; toLocationId: string; durationMonths: number };

async function loadPathfinder() {
  const modulePath = '../../src/simulation/travel/pathfinding.ts';
  return await import(modulePath).catch(() => null) as
    | { findRoute?: (edges: readonly RouteEdge[], from: string, to: string) => unknown }
    | null;
}

describe('M1 pure route selection contract', () => {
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
