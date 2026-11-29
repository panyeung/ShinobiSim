/**
 * Per-world ownership across same-origin tabs. The lock request stays pending
 * while this tab holds the world, and releasing it resolves the pending promise
 * so another tab can take over.
 */
export type WorldLockState = 'owned' | 'locked' | 'unavailable';

export interface WorldLockPort {
  acquire(worldId: string): Promise<WorldLockState>;
  release(): void;
  inspect?(worldId: string): Promise<'available' | 'locked' | 'unavailable'>;
}

const LOCK_PREFIX = 'shinobi-chronicles:world:';

export function createWorldLock(manager?: LockManager | null): WorldLockPort {
  let heldName: string | null = null;
  let releaseHeld: (() => void) | null = null;
  let heldRequest: Promise<void> | null = null;
  const pendingReleases = new Map<string, Promise<void>>();

  const noteRelease = (name: string, request: Promise<void>): void => {
    pendingReleases.set(name, request);
    const cleanup = (): void => {
      if (pendingReleases.get(name) === request) pendingReleases.delete(name);
    };
    void request.then(cleanup, cleanup);
  };

  const release = (): void => {
    const resolve = releaseHeld;
    if (heldName && heldRequest) noteRelease(heldName, heldRequest);
    heldName = null;
    releaseHeld = null;
    heldRequest = null;
    resolve?.();
  };

  return {
    async inspect(worldId: string): Promise<'available' | 'locked' | 'unavailable'> {
      if (!manager) return 'unavailable';
      if (heldName === `${LOCK_PREFIX}${worldId}` && releaseHeld) return 'available';
      const name = `${LOCK_PREFIX}${worldId}`;
      return await new Promise((resolve) => {
        let outcome: 'available' | 'locked' = 'locked';
        try {
          const request = manager.request(name, { ifAvailable: true }, (lock) => {
            outcome = lock ? 'available' : 'locked';
          });
          void request.then(() => resolve(outcome), () => resolve('unavailable'));
        } catch {
          resolve('unavailable');
        }
      });
    },
    async acquire(worldId: string): Promise<WorldLockState> {
      if (!manager) return 'unavailable';
      const name = `${LOCK_PREFIX}${worldId}`;
      if (heldName === name && releaseHeld) return 'owned';
      release();

      // A just-released request may still be settling in the browser. Wait for
      // it before re-requesting the same name, or `ifAvailable` could report a
      // false conflict with our own outgoing lock.
      const previous = pendingReleases.get(name);
      if (previous) {
        pendingReleases.delete(name);
        try {
          await previous;
        } catch {
          // The previous request already failed; retry below.
        }
      }

      let settleStart!: (acquired: boolean) => void;
      const started = new Promise<boolean>((resolve) => {
        settleStart = resolve;
      });
      let settleRelease!: () => void;
      const held = new Promise<void>((resolve) => {
        settleRelease = resolve;
      });

      let request: Promise<void>;
      try {
        request = manager.request(
          name,
          { ifAvailable: true },
          (lock) => {
            settleStart(lock !== null);
            return lock ? held : undefined;
          },
        ) as Promise<void>;
      } catch {
        return 'unavailable';
      }

      // The request settles without acquiring when the lock is taken, and
      // rejects when the browser refuses the request entirely.
      const settled = request.then<WorldLockState, WorldLockState>(
        () => 'locked',
        () => 'unavailable',
      );
      let outcome: boolean | WorldLockState;
      try {
        outcome = await Promise.race([started, settled]);
      } catch {
        return 'unavailable';
      }

      if (outcome === true) {
        heldName = name;
        releaseHeld = settleRelease;
        heldRequest = request;
        return 'owned';
      }
      return outcome === 'unavailable' ? 'unavailable' : 'locked';
    },

    release,
  };
}
