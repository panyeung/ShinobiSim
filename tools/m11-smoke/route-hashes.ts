/**
 * M11 route hash table for the action ledger and browser smoke drivers.
 *
 * Mirrors `ROUTES` in `src/ui/routes.ts` as plain data so Node tools can build
 * URLs without importing the Vite-dependent routes module. The machine check in
 * `tests/tools/m11Ledger.test.ts` compares every entry against `ROUTES` and
 * requires both tables to have exactly the same 22 route ids.
 */
import type { RouteId } from '../../src/ui/model';

export const M11_ROUTE_IDS = [
  'menu',
  'new',
  'home',
  'people',
  'person',
  'chronicle',
  'saves',
  'settings',
  'developer',
  'map',
  'skills',
  'contracts',
  'combat',
  'family',
  'nations',
  'mystery',
  'intel',
  'lore',
  'legacy',
  'mods',
  'editor',
  'share',
] as const satisfies readonly RouteId[];

export type M11RouteId = (typeof M11_ROUTE_IDS)[number];

export const M11_ROUTE_HASHES: Readonly<Record<M11RouteId, string>> = Object.freeze({
  menu: '#/menu',
  new: '#/new',
  home: '#/game/home',
  people: '#/game/people',
  person: '#/game/person/:characterId',
  chronicle: '#/game/chronicle',
  saves: '#/game/saves',
  settings: '#/game/settings',
  developer: '#/game/developer',
  map: '#/game/map',
  skills: '#/game/skills',
  contracts: '#/game/contracts',
  combat: '#/game/combat',
  family: '#/game/family',
  nations: '#/game/nations',
  mystery: '#/game/mystery',
  intel: '#/game/intel',
  lore: '#/game/lore',
  legacy: '#/game/legacy',
  mods: '#/game/mods',
  editor: '#/game/editor',
  share: '#/game/share',
});
