import { describe, expect, it, vi } from 'vitest';

import { localizeM8Text } from '../../src/app/m8Localization';

class FakeElement {
  readonly childNodes: Array<FakeElement | string> = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Array<(event?: unknown) => void>>();
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  type = '';
  accept = '';
  autocomplete = '';
  textContent = '';
  tagName = '';
  tabIndex = 0;
  private _value = '';
  files: ReadonlyArray<{ arrayBuffer(): Promise<ArrayBuffer> }> | null = null;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get options(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement =>
      typeof node !== 'string' && node.tagName === 'OPTION');
  }

  set value(value: string) {
    this._value = value;
  }

  get value(): string {
    if (this.tagName === 'SELECT') {
      const options = this.options;
      if (this._value.length > 0 && options.some((option) => option.value === this._value)) return this._value;
      return options[0]?.value ?? '';
    }
    return this._value;
  }

  append(...nodes: Array<FakeElement | string>): void {
    this.childNodes.push(...nodes);
  }

  replaceChildren(...nodes: Array<FakeElement | string>): void {
    this.childNodes.length = 0;
    this.childNodes.push(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: (event?: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ target: this, preventDefault() { /* noop */ } });
    }
  }

  allByTestId(testId: string): FakeElement[] {
    const out: FakeElement[] = [];
    if (this.dataset.testid === testId) out.push(this);
    for (const child of this.childNodes) {
      if (typeof child === 'string') continue;
      out.push(...child.allByTestId(testId));
    }
    return out;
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
    return this.textContent + this.childNodes.map((child) => (typeof child === 'string' ? child : child.text())).join('');
  }
}

function makeElement(tag: string): FakeElement {
  return new FakeElement(tag);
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

function utf8Base64(text: string): string {
  return btoa(text);
}

describe('M8 timeline entry wiring', () => {
  it('creates historical-start worlds with progress/cancel, refreshes the stored list, opens/imports worlds and keeps M6/M7 entries intact', async () => {
    vi.resetModules();
    const worldState = (worldId: string, monthIndex: number) => ({
      worldId,
      revision: monthIndex,
      clock: { monthIndex },
      origin: monthIndex === 0 ? 'new' : `historical:${monthIndex}`,
    });
    const m8Client = {
      create: vi.fn(),
      load: vi.fn(async (worldId: string, branchId: string) => worldState(worldId, branchId === 'main' ? 0 : 1)),
      listStored: vi.fn(async () => [] as Array<Record<string, unknown>>),
      cancel: vi.fn(async () => true),
      importPortable: vi.fn(),
      close: vi.fn(),
    };
    let cancelResolve: ((value: unknown) => void) | null = null;
    m8Client.create.mockImplementation(async (
      _seed: string,
      _professionId: string | null | undefined,
      months: number,
      onProgress?: (progress: { completedMonths: number; totalMonths: number; revision: number; monthIndex: number }) => void,
    ) => {
      if (months === 240) {
        onProgress?.({ completedMonths: 1, totalMonths: 240, revision: 1, monthIndex: 1 });
        return await new Promise((resolve) => { cancelResolve = resolve; });
      }
      onProgress?.({ completedMonths: months, totalMonths: months, revision: months, monthIndex: months });
      return worldState(`m8_world_${months}`, months);
    });
    m8Client.cancel.mockImplementation(async () => {
      cancelResolve?.({ status: 'cancelled', monthsCompleted: 1, totalMonths: 240 });
      return true;
    });
    m8Client.importPortable.mockImplementation(async () => worldState('m8_world_imported', 12));

    const m6Client = {
      create: vi.fn(async (seed: string) => ({ worldId: `m6_world_${seed}`, revision: 0 })),
      load: vi.fn(async (worldId: string) => ({ worldId, revision: 0 })),
      migrateStored: vi.fn(async (sourceWorldId: string) => ({ worldId: `m6_migrated_${sourceWorldId}`, revision: 0 })),
      close: vi.fn(),
    };
    const m7Client = {
      create: vi.fn(async (seed: string) => ({ worldId: `m7_world_${seed}`, revision: 0 })),
      load: vi.fn(async (worldId: string) => ({ worldId, revision: 0 })),
      migrateStored: vi.fn(async (sourceWorldId: string) => ({ worldId: `m7_migrated_${sourceWorldId}`, revision: 0 })),
      close: vi.fn(),
    };
    interface M8Mount {
      state: { worldId: string; clock?: { monthIndex: number } };
      options: {
        branchId?: string;
        onBack: () => void;
        worldLock: unknown;
        onWorldActivated?: (worldId: string) => void;
      };
      client: unknown;
    }
    const m8Mounts: M8Mount[] = [];
    const m7Mounts: Array<{ state: { worldId: string }; onBack: () => void }> = [];
    const m6Mounts: Array<{ state: { worldId: string }; onBack: () => void }> = [];
    const locks: Array<{ acquire: (name: string) => Promise<string>; release: () => void }> = [];

    vi.doMock('../../src/app/styles.css', () => ({}));
    vi.doMock('../../src/workers/engineClient', () => ({
      createEngineClient: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/workers/m3EngineClient', () => ({
      createM3EngineClient: () => ({
        close: vi.fn(), create: vi.fn(), load: vi.fn(), query: vi.fn(), execute: vi.fn(), advance: vi.fn(),
      }),
    }));
    vi.doMock('../../src/workers/m6EngineClient', () => ({
      createM6EngineClient: () => m6Client,
    }));
    vi.doMock('../../src/workers/m7EngineClient', () => ({
      createM7EngineClient: () => m7Client,
    }));
    vi.doMock('../../src/workers/m8EngineClient', () => ({
      createM8EngineClient: () => m8Client,
    }));
    vi.doMock('../../src/persistence/store', () => ({
      openSaveStore: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/persistence/worldLock', () => ({
      createWorldLock: () => {
        const lock = { acquire: async () => 'owned', release: () => undefined };
        locks.push(lock);
        return lock;
      },
    }));
    vi.doMock('../../src/app/diagnosticApp', () => ({
      DiagnosticApp: class { dispose(): void { /* noop */ } },
    }));
    vi.doMock('../../src/app/view', () => ({
      createM3ViewActions: () => ({}),
      mountDiagnosticApp: () => () => undefined,
    }));
    vi.doMock('../../src/app/m6View', () => ({
      mountM6Playtest: (_root: unknown, _client: unknown, state: { worldId: string }, onBack: () => void) => {
        m6Mounts.push({ state, onBack });
        return () => undefined;
      },
    }));
    vi.doMock('../../src/app/m7View', () => ({
      mountM7Playtest: (_root: unknown, _client: unknown, state: { worldId: string }, onBack: () => void) => {
        m7Mounts.push({ state, onBack });
        return () => undefined;
      },
    }));
    vi.doMock('../../src/app/m8View', () => ({
      mountM8Playtest: (
        _root: unknown,
        client: unknown,
        state: { worldId: string; clock?: { monthIndex: number } },
        options: M8Mount['options'],
      ) => {
        m8Mounts.push({ state, options, client });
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

    // Entry renders the timeline card with the closed 0/5/10/15/20-year menu.
    expect(root.text()).toContain('时间线（M8）');
    expect(root.text()).toContain('创建 M8 历史起点世界');
    expect(root.text()).toContain('文明（M6）');
    expect(root.text()).toContain('超自然（M7）');
    expect(root.findById('m8-seed')!.value).toBe('m8-campaign-1');
    const startSelect = root.findById('m8-historical-start')!;
    expect(startSelect.options.map((option) => option.value)).toEqual(['0', '60', '120', '180', '240']);
    expect(startSelect.options.map((option) => option.textContent).join(' ')).toContain('20 年');

    // Cancelling a 240-month historical start reports progress, calls cancel, leaves no half-world.
    startSelect.value = '240';
    root.findById('m8-create')!.dispatch('click');
    await waitFor(() => root.findById('m8-create-progress')!.textContent.includes('1/240'), 'entry progress');
    expect(m8Client.create).toHaveBeenCalledTimes(1);
    const firstCall = m8Client.create.mock.calls[0]!;
    expect(firstCall[0]).toBe('m8-campaign-1');
    expect(firstCall[1]).toBeUndefined();
    expect(firstCall[2]).toBe(240);
    expect(typeof firstCall[4]).toBe('string');
    expect(root.findById('m8-cancel-create')!.disabled).toBe(false);
    root.findById('m8-cancel-create')!.dispatch('click');
    await waitFor(() => m8Client.cancel.mock.calls.length === 1, 'entry cancel');
    expect(m8Client.cancel).toHaveBeenCalledWith(firstCall[4]);
    await waitFor(() => root.findById('m8-entry-status')!.textContent.includes('已取消'), 'entry cancelled');
    expect(m8Mounts).toHaveLength(0);
    expect(root.findById('m8-stored-list')!.text()).toContain(localizeM8Text('m8.entry.storedEmpty'));

    // Stored worlds list is refreshed from listStored and opens the selected world/branch.
    m8Client.listStored.mockResolvedValue([
      {
        worldKey: 'm8_world_60#main', worldId: 'm8_world_60', branchId: 'main',
        revision: 60, monthIndex: 60, savedAtEpochMs: 1_735_000_000_000, compatibility: 'current',
      },
    ]);
    root.findById('m8-stored-refresh')!.dispatch('click');
    await waitFor(() => root.allByTestId('m8-stored-row').length === 1, 'stored rows');
    expect(root.findById('m8-stored-list')!.text()).toContain('第 60 月');
    expect(root.findById('m8-stored-list')!.text()).toContain('主线');
    root.allByTestId('m8-stored-open')[0]!.dispatch('click');
    await waitFor(() => m8Mounts.length === 1, 'M8 open mount');
    expect(m8Client.load).toHaveBeenCalledWith('m8_world_60', 'main');
    expect(m8Mounts[0]!.state.worldId).toBe('m8_world_60');
    expect(m8Mounts[0]!.options.branchId).toBe('main');
    expect(m8Mounts[0]!.client).toBe(m8Client);
    expect(locks.length).toBeGreaterThanOrEqual(1);
    expect(storage.get('shinobi:m8-world')).toBe('m8_world_60');

    // World activation callback persists the last world and surfaces storage failures.
    const onWorldActivated = m8Mounts[0]!.options.onWorldActivated;
    expect(onWorldActivated).toBeTypeOf('function');
    onWorldActivated!('m8_imported_remembered');
    expect(storage.get('shinobi:m8-world')).toBe('m8_imported_remembered');
    failStorageWrites = true;
    expect(() => onWorldActivated!('m8_imported_unremembered'))
      .toThrow(localizeM8Text('m8.entry.worldUnremembered'));
    failStorageWrites = false;
    expect(storage.get('shinobi:m8-world')).toBe('m8_imported_remembered');

    // Back closes the M8 client and re-renders the dashboard entries.
    m8Mounts[0]!.options.onBack();
    await flushMicrotasks();
    expect(m8Client.close).toHaveBeenCalledTimes(1);
    expect(root.findById('m8-create')).not.toBeNull();

    // Creating a 60-month historical-start world opens the M8 view with its state.
    root.findById('m8-historical-start')!.value = '60';
    root.findById('m8-create')!.dispatch('click');
    await waitFor(() => m8Mounts.length === 2, 'M8 create mount');
    expect(m8Client.create.mock.calls.at(-1)![2]).toBe(60);
    expect(m8Mounts[1]!.state.worldId).toBe('m8_world_60');
    expect(m8Mounts[1]!.options.branchId).toBe('main');

    // Back again, then import a portable archive from the entry: bytes -> base64 -> importPortable.
    m8Mounts[1]!.options.onBack();
    await flushMicrotasks();
    const importInput = root.findById('m8-import-file')!;
    importInput.files = [{
      arrayBuffer: async () => new TextEncoder().encode('{"m8":true}').buffer,
    }];
    importInput.dispatch('change');
    await waitFor(() => m8Mounts.length === 3, 'M8 import mount');
    expect(m8Client.importPortable).toHaveBeenCalledWith(utf8Base64('{"m8":true}'));
    expect(m8Mounts[2]!.state.worldId).toBe('m8_world_imported');
    expect(m8Mounts[2]!.options.branchId).toBe('main');

    // Failed imports surface a zh-CN error with the worker code and do not mount.
    m8Mounts[2]!.options.onBack();
    await flushMicrotasks();
    m8Client.importPortable.mockRejectedValueOnce(
      Object.assign(new Error('exists'), { code: 'WORLD_ALREADY_EXISTS' }),
    );
    const secondInput = root.findById('m8-import-file')!;
    secondInput.files = [{
      arrayBuffer: async () => new TextEncoder().encode('{"m8":false}').buffer,
    }];
    secondInput.dispatch('change');
    await waitFor(() => root.findById('m8-entry-status')!.textContent.includes('WORLD_ALREADY_EXISTS'), 'import failure');
    expect(root.findById('m8-entry-status')!.textContent).toContain('导入失败');
    expect(m8Mounts).toHaveLength(3);

    // Existing M6 and M7 entries still open their own views (untouched behaviour).
    root.findById('m6-create')!.dispatch('click');
    await waitFor(() => m6Mounts.length === 1, 'M6 create mount');
    expect(m6Client.create).toHaveBeenCalledWith('m6-campaign-1');
    m6Mounts[0]!.onBack();
    await flushMicrotasks();
    root.findById('m7-create')!.dispatch('click');
    await waitFor(() => m7Mounts.length === 1, 'M7 create mount');
    expect(m7Client.create).toHaveBeenCalledWith('m7-campaign-1');

    for (const path of [
      '../../src/app/styles.css', '../../src/workers/engineClient', '../../src/workers/m3EngineClient',
      '../../src/workers/m6EngineClient', '../../src/workers/m7EngineClient', '../../src/workers/m8EngineClient',
      '../../src/persistence/store', '../../src/persistence/worldLock', '../../src/app/diagnosticApp',
      '../../src/app/view', '../../src/app/m6View', '../../src/app/m7View', '../../src/app/m8View',
    ]) {
      vi.doUnmock(path);
    }
  });
});
