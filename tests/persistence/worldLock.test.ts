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
});
