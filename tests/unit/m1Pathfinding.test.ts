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

const MAX_DURATION_MONTHS = 1200;
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.:';

/**
 * Independent oracle for `findRoute`: exhaustively enumerate simple paths and
 * keep the minimum by (duration, UTF-16 code-unit edge-id sequence). The
 * comparison uses raw `<` / `>` on strings, so it deliberately does not share
 * the production comparator.
 */
function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareIdSequences(left: readonly string[], right: readonly string[]): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const compared = compareCodeUnits(left[index]!, right[index]!);
    if (compared !== 0) return compared;
  }
  return left.length - right.length;
}

function oracleShortestRoute(
  edges: readonly RouteEdge[],
  fromLocationId: string,
  toLocationId: string,
): { edgeIds: string[]; durationMonths: number } | null {
  const outgoing = new Map<string, RouteEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.fromLocationId) ?? [];
    list.push(edge);
    outgoing.set(edge.fromLocationId, list);
  }

  let best: { edgeIds: string[]; durationMonths: number } | null = null;
  const explore = (locationId: string, durationMonths: number, edgeIds: string[], visited: ReadonlySet<string>): void => {
    if (locationId === toLocationId) {
      if (
        best === null
        || durationMonths < best.durationMonths
        || (durationMonths === best.durationMonths && compareIdSequences(edgeIds, best.edgeIds) < 0)
      ) {
        best = { edgeIds: [...edgeIds], durationMonths };
      }
      return;
    }
    for (const edge of outgoing.get(locationId) ?? []) {
      if (visited.has(edge.toLocationId)) continue;
      const nextDuration = durationMonths + edge.durationMonths;
      if (nextDuration > MAX_DURATION_MONTHS) continue;
      explore(edge.toLocationId, nextDuration, [...edgeIds, edge.edgeId], new Set([...visited, edge.toLocationId]));
    }
  };

  explore(fromLocationId, 0, [], new Set([fromLocationId]));
  return best;
}

const idStemArbitrary = fc.array(
  fc.constantFrom(...ID_ALPHABET.split('')),
  { minLength: 1, maxLength: 5 },
).map((characters) => characters.join(''));

type Scenario = { edges: RouteEdge[]; fromLocationId: string; toLocationId: string };

/**
 * Every scenario contains two equal-duration, equal-endpoint edges whose ids
 * differ only in case (`A-…` vs `a-…`), a lexicographically first but slower
 * decoy, and optionally an equal-duration two-edge detour plus extra
 * equal-duration direct edges. Locale collation orders `a` before `A`, while
 * UTF-16 code units order `A` before `a`, so the oracle pins the contract.
 */
const scenarioArbitrary: fc.Arbitrary<Scenario> = fc.tuple(
  fc.constantFrom('alpha', 'beta', 'gamma', 'delta'),
  fc.constantFrom('omega', 'sigma', 'theta'),
  idStemArbitrary,
  fc.integer({ min: 2, max: 14 }),
  fc.array(idStemArbitrary, { minLength: 0, maxLength: 2 }),
  fc.boolean(),
  fc.boolean(),
  fc.integer({ min: 1, max: 9 }),
).map(([fromLocationId, toLocationId, stem, durationMonths, extraStems, includeDetour, unreachable, decoyExtra]) => {
  const viaLocationId = `${fromLocationId}-via`;
  const edges: RouteEdge[] = [
    { edgeId: `A-${stem}`, fromLocationId, toLocationId, durationMonths },
    { edgeId: `a-${stem}`, fromLocationId, toLocationId, durationMonths },
    // Sorts before both case variants but is strictly slower: duration wins first.
    { edgeId: `!${stem}-slow`, fromLocationId, toLocationId, durationMonths: durationMonths + decoyExtra },
    { edgeId: 'route:island', fromLocationId: 'island', toLocationId: 'island-far', durationMonths: 1 },
  ];
  for (const [index, extraStem] of extraStems.entries()) {
    edges.push({ edgeId: `e${index}-${extraStem}`, fromLocationId, toLocationId, durationMonths });
  }
  if (includeDetour) {
    const firstLegMonths = Math.floor(durationMonths / 2);
    edges.push(
      { edgeId: `M-${stem}`, fromLocationId, toLocationId: viaLocationId, durationMonths: firstLegMonths },
      { edgeId: `m-${stem}`, fromLocationId: viaLocationId, toLocationId, durationMonths: durationMonths - firstLegMonths },
    );
  }
  return { edges, fromLocationId, toLocationId: unreachable ? 'isolated' : toLocationId };
});

function permuteEdges(edges: readonly RouteEdge[], seed: number): RouteEdge[] {
  const result = [...edges];
  let state = seed >>> 0;
  const nextRandom = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(nextRandom() * (index + 1));
    const current = result[index];
    const other = result[swapIndex];
    if (current === undefined || other === undefined) continue;
    result[index] = other;
    result[swapIndex] = current;
  }
  return result;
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

  it('[M1-PROP-07] matches a UTF-16 code-unit oracle for generated equal-cost alternatives under insertion permutations', async () => {
    const pathfinder = await loadPathfinder();
    expect(pathfinder?.findRoute).toBeTypeOf('function');
    if (!pathfinder?.findRoute) return;
    const findRoute = pathfinder.findRoute;

    fc.assert(fc.property(
      scenarioArbitrary,
      fc.integer({ min: 0, max: 0x7fffffff }),
      (scenario, permutationSeed) => {
        const before = structuredClone(scenario.edges);
        const expected = oracleShortestRoute(scenario.edges, scenario.fromLocationId, scenario.toLocationId);
        const baseline = findRoute(scenario.edges, scenario.fromLocationId, scenario.toLocationId);

        if (expected === null) {
          expect(baseline).toEqual({ status: 'unreachable', reason: 'NO_ROUTE' });
        } else {
          expect(baseline).toEqual({
            status: 'found',
            edgeIds: expected.edgeIds,
            durationMonths: expected.durationMonths,
          });
        }

        for (let offset = 0; offset < 3; offset += 1) {
          const permuted = permuteEdges(scenario.edges, permutationSeed + offset);
          expect(findRoute(permuted, scenario.fromLocationId, scenario.toLocationId)).toEqual(baseline);
        }

        expect(scenario.edges).toEqual(before);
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
