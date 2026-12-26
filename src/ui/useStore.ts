/**
 * Preact binding for the immutable external UI store (design §3.2, D53).
 * No signal/router library: a minimal subscribe hook plus a pure observation
 * helper; unmount only unsubscribes and never claims an engine rollback.
 */
import { useEffect, useState } from 'preact/hooks';

import type { UiSnapshot, UiStore } from './model';

/** Calls `listener` with the current snapshot immediately, then forwards updates. */
export function observeUiStore(store: UiStore, listener: (snapshot: UiSnapshot) => void): () => void {
  listener(store.getSnapshot());
  return store.subscribe(listener);
}

export function useUiStore(store: UiStore): UiSnapshot {
  const [snapshot, setSnapshot] = useState<UiSnapshot>(() => store.getSnapshot());
  useEffect(() => observeUiStore(store, (next) => setSnapshot(next)), [store]);
  return snapshot;
}
