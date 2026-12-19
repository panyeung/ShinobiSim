import { describe, expect, it, vi } from 'vitest';

import { localizeM6Text } from '../../src/app/m6Localization';

class FakeElement {
  readonly childNodes: Array<FakeElement | string> = [];
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Array<() => void>>();
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  type = '';
  value = '';
  autocomplete = '';
  textContent = '';
  tagName = '';

  append(...nodes: Array<FakeElement | string>): void {
    this.childNodes.push(...nodes);
  }

  replaceChildren(...nodes: Array<FakeElement | string>): void {
    this.childNodes.length = 0;
    this.childNodes.push(...nodes);
  }

  setAttribute(name: string, value: string): void {
    if (name === 'id') this.id = value;
  }

  addEventListener(type: string, listener: () => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  findById(testId: string): FakeElement | null {
    if (this.dataset.testid === testId) return this;
    for (const child of this.childNodes) {
      if (typeof child === 'string') continue;
      const found = child.findById(testId);
      if (found) return found;
    }
    return null;
  }

  text(): string {
    return this.textContent + this.childNodes.map((child) => typeof child === 'string' ? child : child.text()).join('');
  }
}

function makeElement(tag: string): FakeElement {
  const element = new FakeElement();
  element.tagName = tag.toUpperCase();
  return element;
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const end = Date.now() + 5_000;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('M6 civilization entry wiring', () => {
  it('opens the civilization tab from the dashboard without changing the M5 entry behaviour', async () => {
    vi.resetModules();
    const m6Client = {
      create: vi.fn(async (seed: string) => ({ worldId: `m6_world_${seed}`, revision: 0 })),
      load: vi.fn(async (worldId: string) => ({ worldId, revision: 0 })),
      migrateStored: vi.fn(async (sourceWorldId: string) => ({ worldId: `m6_migrated_${sourceWorldId}`, revision: 0 })),
      close: vi.fn(),
    };
    const m5Client = {
      create: vi.fn(async (seed: string) => ({ worldId: `m5_world_${seed}`, revision: 0 })),
      load: vi.fn(async (worldId: string) => ({ worldId, revision: 0 })),
      migrateStored: vi.fn(async (sourceWorldId: string) => ({ worldId: `m5_migrated_${sourceWorldId}`, revision: 0 })),
      close: vi.fn(),
    };
    const m6Mounts: Array<{
      state: { worldId: string };
      onBack: () => void;
      client: unknown;
      onWorldActivated?: (worldId: string) => void;
    }> = [];
    const m5Mounts: Array<{ state: { worldId: string }; onBack: () => void }> = [];

    vi.doMock('../../src/app/styles.css', () => ({}));
    vi.doMock('../../src/workers/engineClient', () => ({
      createEngineClient: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/workers/m3EngineClient', () => ({
      createM3EngineClient: () => ({
        close: vi.fn(), create: vi.fn(), load: vi.fn(), query: vi.fn(), execute: vi.fn(), advance: vi.fn(),
      }),
    }));
    vi.doMock('../../src/workers/m5EngineClient', () => ({
      createM5EngineClient: () => m5Client,
    }));
    vi.doMock('../../src/workers/m6EngineClient', () => ({
      createM6EngineClient: () => m6Client,
    }));
    vi.doMock('../../src/persistence/store', () => ({
      openSaveStore: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/persistence/worldLock', () => ({
      createWorldLock: () => ({ acquire: async () => 'owned', release: () => undefined }),
    }));
    vi.doMock('../../src/app/diagnosticApp', () => ({
      DiagnosticApp: class { dispose(): void { /* noop */ } },
    }));
    vi.doMock('../../src/app/view', () => ({
      createM3ViewActions: () => ({}),
      mountDiagnosticApp: () => () => undefined,
    }));
    vi.doMock('../../src/app/m5View', () => ({
      mountM5Playtest: (
        _root: unknown,
        _client: unknown,
        state: { worldId: string },
        onBack: () => void,
      ) => {
        m5Mounts.push({ state, onBack });
        return () => undefined;
      },
    }));
    vi.doMock('../../src/app/m6View', () => ({
      mountM6Playtest: (
        _root: unknown,
        client: unknown,
        state: { worldId: string },
        onBack: () => void,
        onWorldActivated?: (worldId: string) => void,
      ) => {
        m6Mounts.push({ state, onBack, client, onWorldActivated });
        return () => undefined;
      },
    }));

    const root = makeElement('div');
    const storage = new Map<string, string>();
    let failStorageWrites = false;
    vi.stubGlobal('document', {
      querySelector: () => root,
      createElement: (tag: string) => makeElement(tag),
    });
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (failStorageWrites) throw new Error('storage full');
          storage.set(key, value);
        },
        removeItem: (key: string) => storage.delete(key),
      },
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('navigator', { locks: {} });

    await import('../../src/app/main');
    await flushMicrotasks();

    expect(root.text()).toContain('文明（M6）');
    expect(root.text()).toContain('创建 M6 世界并打开文明');
    expect(root.text()).toContain('M5 公开试玩');

    const seed = root.findById('m6-seed');
    expect(seed?.value).toBe('m6-campaign-1');
    root.findById('m6-create')!.dispatch('click');
    await waitFor(() => m6Mounts.length === 1, 'M6 create mount');
    expect(m6Client.create).toHaveBeenCalledWith('m6-campaign-1');
    expect(m6Mounts[0]!.state.worldId).toBe('m6_world_m6-campaign-1');
    expect(m6Mounts[0]!.client).toBe(m6Client);
    expect(storage.get('shinobi:m6-world')).toBe('m6_world_m6-campaign-1');

    const onWorldActivated = m6Mounts[0]!.onWorldActivated;
    expect(onWorldActivated).toBeTypeOf('function');
    onWorldActivated!('m6_imported_world');
    expect(storage.get('shinobi:m6-world')).toBe('m6_imported_world');
    failStorageWrites = true;
    expect(() => onWorldActivated!('m6_imported_unremembered'))
      .toThrow(localizeM6Text('m6.entry.worldUnremembered'));
    failStorageWrites = false;
    expect(storage.get('shinobi:m6-world')).toBe('m6_imported_world');

    m6Mounts[0]!.onBack();
    await flushMicrotasks();
    expect(m6Client.close).toHaveBeenCalledTimes(1);
    expect(root.findById('m6-load')).not.toBeNull();
    expect(root.findById('m6-world-id')!.value).toBe('m6_imported_unremembered');

    root.findById('m6-world-id')!.value = 'm6-saved-world';
    root.findById('m6-load')!.dispatch('click');
    await waitFor(() => m6Mounts.length === 2, 'M6 load mount');
    expect(m6Client.load).toHaveBeenCalledWith('m6-saved-world');
    expect(storage.get('shinobi:m6-world')).toBe('m6-saved-world');

    m6Mounts[1]!.onBack();
    await flushMicrotasks();
    root.findById('m6-source-world-id')!.value = 'm5-source-world';
    root.findById('m6-migrate')!.dispatch('click');
    await waitFor(() => m6Mounts.length === 3, 'M6 migrate mount');
    expect(m6Client.migrateStored).toHaveBeenCalledWith('m5-source-world');
    expect(storage.get('shinobi:m6-world')).toBe('m6_migrated_m5-source-world');

    // The M5 entry still opens its own view with its own client (untouched behaviour).
    m6Mounts[2]!.onBack();
    await flushMicrotasks();
    root.findById('m5-seed')!.value = 'm5-entry-seed';
    root.findById('m5-create')!.dispatch('click');
    await waitFor(() => m5Mounts.length === 1, 'M5 create mount');
    expect(m5Client.create).toHaveBeenCalledWith('m5-entry-seed', null);
    expect(storage.get('shinobi:m5-world')).toBe('m5_world_m5-entry-seed');

    for (const path of [
      '../../src/app/styles.css', '../../src/workers/engineClient', '../../src/workers/m3EngineClient',
      '../../src/workers/m5EngineClient', '../../src/workers/m6EngineClient', '../../src/persistence/store',
      '../../src/persistence/worldLock', '../../src/app/diagnosticApp', '../../src/app/view',
      '../../src/app/m5View', '../../src/app/m6View',
    ]) {
      vi.doUnmock(path);
    }
  });
});
