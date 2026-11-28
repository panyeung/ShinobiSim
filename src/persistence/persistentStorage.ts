export interface PersistentStoragePort {
  persist(): Promise<boolean>;
}

export type PersistenceRequest = 'granted' | 'denied' | 'unavailable';

/**
 * Asks the browser to protect this origin's storage from eviction. Browsers may
 * refuse or not implement it, so callers treat every outcome as advisory: the
 * save/export gate never depends on persistence being granted.
 */
export async function requestPersistentStorage(
  port?: PersistentStoragePort | null,
): Promise<PersistenceRequest> {
  const target =
    port === undefined
      ? ((globalThis.navigator as Navigator | undefined)?.storage ?? null)
      : port;
  if (!target || typeof target.persist !== 'function') return 'unavailable';
  try {
    return (await target.persist()) ? 'granted' : 'denied';
  } catch {
    return 'unavailable';
  }
}
