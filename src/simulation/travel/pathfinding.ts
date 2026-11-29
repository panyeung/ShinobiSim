import type { M1RouteEdge } from '../core/registry';
import { compareStableIds } from '../core/ids';

export type RouteResult =
  | { status: 'found'; edgeIds: string[]; durationMonths: number }
  | { status: 'unreachable'; reason: 'NO_ROUTE' }
  | { status: 'already_at_target'; reason: 'ALREADY_AT_TARGET' };

export function findRoute(
  edges: readonly M1RouteEdge[],
  fromLocationId: string,
  toLocationId: string,
): RouteResult {
  if (fromLocationId === toLocationId) return { status: 'already_at_target', reason: 'ALREADY_AT_TARGET' };
  const adjacency = new Map<string, M1RouteEdge[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.fromLocationId) ?? [];
    list.push(edge);
    adjacency.set(edge.fromLocationId, list);
  }
  for (const list of adjacency.values()) list.sort((a, b) => compareStableIds(a.edgeId, b.edgeId));

  type Path = { at: string; duration: number; ids: string[] };
  const paths: Path[] = [{ at: fromLocationId, duration: 0, ids: [] }];
  const best = new Map<string, { duration: number; ids: string[] }>();
  best.set(fromLocationId, { duration: 0, ids: [] });
  while (paths.length > 0) {
    paths.sort((a, b) => a.duration - b.duration || compareIds(a.ids, b.ids));
    const path = paths.shift()!;
    const known = best.get(path.at);
    if (!known || known.duration !== path.duration || compareIds(known.ids, path.ids) !== 0) continue;
    if (path.at === toLocationId) return { status: 'found', edgeIds: path.ids, durationMonths: path.duration };
    for (const edge of adjacency.get(path.at) ?? []) {
      const duration = path.duration + edge.durationMonths;
      if (!Number.isSafeInteger(duration) || duration > 1200) continue;
      const ids = [...path.ids, edge.edgeId];
      const previous = best.get(edge.toLocationId);
      if (previous && (previous.duration < duration || (previous.duration === duration && compareIds(previous.ids, ids) <= 0))) continue;
      best.set(edge.toLocationId, { duration, ids });
      paths.push({ at: edge.toLocationId, duration, ids });
    }
  }
  return { status: 'unreachable', reason: 'NO_ROUTE' };
}

function compareIds(a: readonly string[], b: readonly string[]): number {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const compared = compareStableIds(a[index]!, b[index]!);
    if (compared !== 0) return compared;
  }
  return a.length - b.length;
}
