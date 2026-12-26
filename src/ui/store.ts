/**
 * M10 immutable external UI store (design §3.2, D53). No preact import: the
 * Preact binding hook lives in C2 `src/ui/useStore.ts`.
 */
import type { UiPrefs, UiSnapshot, UiStore } from './model';

export const UI_PREFS_STORAGE_KEY = 'shinobi-ui-prefs-v1';
export const UI_CATALOG_FORMAT = 'shinobi-ui-catalog-v1';
export const UI_SAVE_FORMAT = 'shinobi-ui-save';

export const DEFAULT_UI_PREFS: UiPrefs = Object.freeze({
  schemaVersion: 1,
  developer: false,
  motion: 'system',
  helpSeen: false,
});

const DEFAULT_SNAPSHOT: UiSnapshot = Object.freeze({
  route: Object.freeze({ id: 'menu', params: Object.freeze({}) }),
  session: Object.freeze({ kind: 'none' }),
  operation: Object.freeze({ status: 'idle' }),
  notices: Object.freeze([]),
  prefs: DEFAULT_UI_PREFS,
  catalog: Object.freeze([]),
  selection: Object.freeze({ characterId: null }),
  developer: DEFAULT_UI_PREFS.developer,
}) as UiSnapshot;

export function createUiStore(initial: Partial<UiSnapshot> = {}): UiStore {
  let snapshot: UiSnapshot = {
    route: initial.route ?? DEFAULT_SNAPSHOT.route,
    session: initial.session ?? DEFAULT_SNAPSHOT.session,
    operation: initial.operation ?? DEFAULT_SNAPSHOT.operation,
    notices: initial.notices ?? DEFAULT_SNAPSHOT.notices,
    prefs: initial.prefs === undefined ? DEFAULT_UI_PREFS : { ...DEFAULT_UI_PREFS, ...initial.prefs },
    catalog: initial.catalog ?? DEFAULT_SNAPSHOT.catalog,
    selection: initial.selection ?? DEFAULT_SNAPSHOT.selection,
    developer: initial.developer ?? DEFAULT_UI_PREFS.developer,
  };
  const listeners = new Set<(next: UiSnapshot) => void>();

  return {
    getSnapshot(): UiSnapshot {
      return snapshot;
    },
    subscribe(listener: (next: UiSnapshot) => void): () => void {
      listeners.add(listener);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(listener);
      };
    },
    setState(updater: (current: UiSnapshot) => UiSnapshot): void {
      const next = updater(snapshot);
      // The snapshot is never mutated in place: a new object replaces the old one.
      // Returning the identical reference is a no-op and does not notify listeners.
      if (next === snapshot) return;
      snapshot = next;
      for (const listener of [...listeners]) listener(snapshot);
    },
  };
}
