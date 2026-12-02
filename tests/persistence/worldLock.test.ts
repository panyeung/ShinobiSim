import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createWorldLock } from '../../src/persistence/worldLock';

function lockManager(): LockManager {
  const held = new Set<string>();
  return {
    request(name, _options, callback) {
      if (held.has(name)) {
        return Promise.resolve(callback(null)).then(() => undefined);
      }
      held.add(name);
      return Promise.resolve(callback({ name, mode: 'exclusive' } as Lock)).finally(() => {
        held.delete(name);
      });
    },
  } as LockManager;
}

const LOCK_PREFIX = 'shinobi-chronicles:world:';
const CLIENT_COUNT = 3;
const WORLD_COUNT = 2;

type LockAttempt = 'honor' | 'throw' | 'reject';

/**
 * Behaves like `navigator.locks` for the one case this port relies on: a held
 * exclusive lock turns an `ifAvailable` request into `callback(null)` plus an
 * immediately settled request. A request that omits `ifAvailable` would queue
 * behind the holder instead, so it is recorded as a violation and left pending.
 * That keeps a production regression from silently passing the property.
 */
function lockTable(attempt: () => LockAttempt): {
  managerFor(client: number): LockManager;
  holderOf(world: number): number | null;
  readonly violations: string[];
} {
  const holders = new Map<string, number>();
  const violations: string[] = [];

  return {
    violations,
    holderOf(world) {
      return holders.get(`${LOCK_PREFIX}world_${world}`) ?? null;
    },
    managerFor(client) {
      return {
        request(name, options, callback) {
          if (options?.ifAvailable !== true) {
            violations.push(`request without ifAvailable: ${name}`);
          }
          if ((options?.mode ?? 'exclusive') !== 'exclusive') {
            violations.push(`request used ${options?.mode} mode: ${name}`);
          }
          const outcome = attempt();
          if (outcome === 'throw') throw new Error('lock service refused the request');
          if (outcome === 'reject') {
            return Promise.reject(new Error('lock service refused the request'));
          }
          if (holders.has(name)) {
            if (options?.ifAvailable !== true) {
              // A real browser would queue this request behind the holder.
              return new Promise<void>(() => {});
            }
            return Promise.resolve()
              .then(() => {
                callback(null);
              })
              .then(() => undefined);
          }
          holders.set(name, client);
          return Promise.resolve()
            .then(() => callback({ name, mode: 'exclusive' } as Lock))
            .then((pending) => pending)
            .then(() => {
              if (holders.get(name) === client) holders.delete(name);
            });
        },
      } as LockManager;
    },
  };
}

/** Let the lock table finish the microtasks that follow a grant or release. */
async function drain(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
}

const lockAttempts: fc.Arbitrary<LockAttempt> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<LockAttempt>('honor') },
  { weight: 1, arbitrary: fc.constant<LockAttempt>('throw') },
  { weight: 1, arbitrary: fc.constant<LockAttempt>('reject') },
);

const scenario = fc.record({
  owner: fc.integer({ min: 0, max: CLIENT_COUNT - 1 }),
  contenderOffset: fc.integer({ min: 1, max: CLIENT_COUNT - 1 }),
  world: fc.integer({ min: 0, max: WORLD_COUNT - 1 }),
  attempt: lockAttempts,
});

const reacquire = fc.record({
  client: fc.integer({ min: 0, max: CLIENT_COUNT - 1 }),
  world: fc.integer({ min: 0, max: WORLD_COUNT - 1 }),
});

describe('per-world browser ownership', () => {
  it('lets another client acquire the world after release', async () => {
    const manager = lockManager();
    const first = createWorldLock(manager);
    const second = createWorldLock(manager);

    expect(await first.acquire('world_a')).toBe('owned');
    expect(await second.acquire('world_a')).toBe('locked');

    first.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await second.acquire('world_a')).toBe('owned');
    second.release();
  });

  it('inspects locks held by another lock client without retaining a probe lock', async () => {
    const manager = lockManager();
    const first = createWorldLock(manager);
    const second = createWorldLock(manager);

    expect(await first.acquire('world_a')).toBe('owned');
    expect(await second.inspect?.('world_a')).toBe('locked');
    first.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await second.inspect?.('world_a')).toBe('available');
    expect(await second.acquire('world_a')).toBe('owned');
    second.release();
  });

  it('releases the old world when switching ownership', async () => {
    const manager = lockManager();
    const first = createWorldLock(manager);
    const second = createWorldLock(manager);

    expect(await first.acquire('world_a')).toBe('owned');
    expect(await first.acquire('world_b')).toBe('owned');
    expect(await second.acquire('world_a')).toBe('owned');

    first.release();
    second.release();
  });

  it('fails closed when Web Locks is missing or rejects requests', async () => {
    expect(await createWorldLock(null).acquire('world_a')).toBe('unavailable');

    const broken = {
      request: () => Promise.reject(new Error('lock service unavailable')),
    } as unknown as LockManager;
    expect(await createWorldLock(broken).acquire('world_a')).toBe('unavailable');
  });

  // Commit 84c62a3 introduced worldLock.ts already in its corrected form, so no
  // buggy source exists in history. Red demonstrations used temporary mutations
  // (removing ifAvailable, treating a denial as ownership, releasing a name the
  // client never held) and the source was restored byte-for-byte before green.
  it('[M0-UI-09][M0-UI-12] keeps a denied contender out of ownership and out of the owner lock', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async ({ owner, contenderOffset, world, attempt }) => {
        let nextAttempt: LockAttempt = 'honor';
        const table = lockTable(() => nextAttempt);
        const clients = Array.from({ length: CLIENT_COUNT }, (_, client) =>
          createWorldLock(table.managerFor(client)),
        );
        const contender = (owner + contenderOffset) % CLIENT_COUNT;
        // 0 + 1 + 2 = 3, so this is the client that is neither owner nor contender.
        const probe = CLIENT_COUNT - owner - contender;
        const name = `world_${world}`;

        const acquireChecked = async (client: number): Promise<string> => {
          const pending = clients[client].acquire(name);
          // Assert the request contract on the path: a throw here would be
          // swallowed by createWorldLock's catch and read as 'unavailable'.
          expect(table.violations).toEqual([]);
          await drain();
          expect(table.violations).toEqual([]);
          return await pending;
        };

        expect(await acquireChecked(owner)).toBe('owned');
        expect(table.holderOf(world)).toBe(owner);

        nextAttempt = attempt;
        const denied = await acquireChecked(contender);
        expect(denied === 'locked' || denied === 'unavailable').toBe(true);
        expect(table.holderOf(world)).toBe(owner);

        // Releasing without ownership must not free the owner's world.
        nextAttempt = 'honor';
        clients[contender].release();
        await drain();
        expect(table.holderOf(world)).toBe(owner);

        // A third tab still sees one writer, and the owner's release frees it.
        expect(await acquireChecked(probe)).toBe('locked');
        clients[owner].release();
        await drain();
        expect(table.holderOf(world)).toBe(null);
        expect(await acquireChecked(probe)).toBe('owned');
        clients[probe].release();
      }),
    );
  });

  it('re-acquires a world it just released without a false conflict', async () => {
    await fc.assert(
      fc.asyncProperty(reacquire, async ({ client, world }) => {
        const table = lockTable(() => 'honor');
        const lock = createWorldLock(table.managerFor(client));
        const name = `world_${world}`;

        expect(await lock.acquire(name)).toBe('owned');
        // No await between release and re-acquire: the outgoing request may
        // still be settling, which is the pending-release race the production
        // wait exists to absorb.
        lock.release();
        expect(await lock.acquire(name)).toBe('owned');
        expect(table.violations).toEqual([]);
        lock.release();
      }),
    );
  });
});
