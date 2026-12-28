/**
 * M10 route policy shared list (design §3.3; architect ruling A, `t_57b8680d` #858).
 *
 * Only these four session-scoped routes require an active session. `menu`,
 * `new`, `saves` and `settings` stay reachable without a session; `developer`
 * does not require a session but is guarded by the developer switch. Both
 * `src/ui/routes.ts` (bootstrap guard) and `src/ui/actions.ts` (navigate guard)
 * import this single list so the two layers cannot drift apart.
 */
import type { RouteId } from './model';

export const SESSION_ROUTE_IDS: ReadonlySet<RouteId> = new Set<RouteId>([
  'home', 'people', 'person', 'chronicle',
  'map', 'skills', 'contracts', 'combat', 'family', 'nations', 'mystery', 'intel', 'lore', 'legacy',
]);
