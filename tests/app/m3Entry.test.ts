import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  appDisposes: 0,
  m2ClientCloses: 0,
  m2ClientsCreated: 0,
  mountDisposes: 0,
  storeCloses: 0,
  mountCalls: [] as Array<{ root: unknown; app: unknown; m3: unknown }>,
  m3ClientsCreated: 0,
  currentM3Client: null as unknown,
}));

vi.mock('../../src/app/styles.css', () => ({}));

vi.mock('../../src/workers/engineClient', () => ({
  createEngineClient: () => {
    h.m2ClientsCreated += 1;
    return { close: () => { h.m2ClientCloses += 1; } };
  },
}));

vi.mock('../../src/workers/m3EngineClient', () => ({
  createM3EngineClient: () => {
    if (h.currentM3Client) return h.currentM3Client;
    h.m3ClientsCreated += 1;
    const client = {
      create: vi.fn(async () => ({ worldId: 'm3-created-world' })),
      load: vi.fn(async (worldId: string) => ({ worldId })),
      query: vi.fn(async () => ({ kind: 'snapshot' })),
      execute: vi.fn(async () => ({ status: 'applied' })),
      advance: vi.fn(async () => ({ status: 'applied' })),
      close: vi.fn(),
    };
    h.currentM3Client = client;
    return client;
  },
}));

vi.mock('../../src/persistence/store', () => ({
  openSaveStore: () => ({ close: () => { h.storeCloses += 1; } }),
}));

vi.mock('../../src/persistence/worldLock', () => ({
  createWorldLock: () => ({ locked: false }),
}));

vi.mock('../../src/app/diagnosticApp', () => ({
  DiagnosticApp: class {
    disposed = false;

    constructor(private readonly options: { client: { close(): void } }) {}

    dispose(): void {
      this.disposed = true;
      h.appDisposes += 1;
      this.options.client.close();
    }
  },
}));

vi.mock('../../src/app/view', () => ({
  createM3ViewActions: (port: { execute: (command: unknown) => Promise<unknown> }) => ({
    createContract: async () => port.execute({ kind: 'create_contract' }),
    acceptContract: async () => port.execute({ kind: 'accept_contract' }),
    startTravel: async () => port.execute({ kind: 'start_travel' }),
    transferResources: async () => port.execute({ kind: 'transfer_resources' }),
    setDelegation: async () => port.execute({ kind: 'set_delegation' }),
  }),
  mountDiagnosticApp: (root: unknown, app: unknown, m3?: unknown) => {
    h.mountCalls.push({ root, app, m3 });
    return () => {
      h.mountDisposes += 1;
      (app as { dispose(): void }).dispose();
    };
  },
}));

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

  append(...nodes: Array<FakeElement | string>): void { this.childNodes.push(...nodes); }

  setAttribute(name: string, value: string): void {
    if (name === 'id') this.id = value;
  }

  addEventListener(type: string, listener: () => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  querySelector(selector: string): FakeElement | null {
    const testId = selector.match(/\[data-testid="([^"]+)"\]/)?.[1];
    return testId ? this.findByTestId(testId) : null;
  }

  dispatch(type: string): void { for (const listener of this.listeners.get(type) ?? []) listener(); }

  findByTestId(testId: string): FakeElement | null {
    if (this.dataset.testid === testId) return this;
    for (const child of this.childNodes) {
      if (typeof child === 'string') continue;
      const found = child.findByTestId(testId);
      if (found) return found;
    }
    return null;
  }
}

type M3ClientMock = {
  create: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
  execute: ReturnType<typeof vi.fn>;
  advance: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function makeElement(tag: string): FakeElement {
  const element = new FakeElement();
  element.tagName = tag.toUpperCase();
  return element;
}

function click(root: FakeElement, testId: string): void {
  const element = root.findByTestId(testId);
  if (!element) throw new Error(`Missing ${testId}`);
  element.dispatch('click');
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

describe('M3 browser entry', () => {
  let root: FakeElement;
  let storage: Map<string, string>;
  let unload: (() => void) | undefined;

  function currentM3Client(): M3ClientMock {
    if (!h.currentM3Client) throw new Error('M3 client was not created');
    return h.currentM3Client as M3ClientMock;
  }

  beforeEach(async () => {
    vi.resetModules();
    h.appDisposes = 0;
    h.m2ClientCloses = 0;
    h.m2ClientsCreated = 0;
    h.mountDisposes = 0;
    h.storeCloses = 0;
    h.mountCalls.length = 0;
    h.m3ClientsCreated = 0;
    h.currentM3Client = null;
    storage = new Map();
    root = makeElement('div');
    unload = undefined;

    vi.stubGlobal('document', {
      querySelector: () => root,
      createElement: (tag: string) => makeElement(tag),
    });
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      addEventListener: (_type: string, listener: () => void) => { unload = listener; },
    });
    vi.stubGlobal('navigator', { locks: {} });

    await import('../../src/app/main');
  });

  it('loads the M2 view by default and does not start an M3 worker', () => {
    expect(h.mountCalls).toHaveLength(1);
    expect(h.mountCalls[0]!.m3).toBeUndefined();
    expect(h.m3ClientsCreated).toBe(0);
    expect(root.findByTestId('m3-create')).not.toBeNull();
  });

  it('creates M3, wires the view to the M3 client, and supports advance and commands', async () => {
    click(root, 'm3-create');
    await flushMicrotasks();

    expect(h.mountCalls).toHaveLength(2);
    const options = h.mountCalls[1]!.m3 as {
      query: { query: (query: unknown) => Promise<unknown> };
      actions: { acceptContract: () => Promise<unknown> };
      onAdvance: () => Promise<void>;
    };
    expect(options).toBeDefined();
    expect(currentM3Client().create).toHaveBeenCalledWith('m3-seed');
    expect(storage.get('shinobi:m3-world')).toBe('m3-created-world');

    await options.query.query({ kind: 'snapshot' });
    expect(currentM3Client().query).toHaveBeenCalled();

    await options.actions.acceptContract();
    expect(currentM3Client().execute).toHaveBeenCalled();

    await options.onAdvance();
    expect(currentM3Client().advance).toHaveBeenCalledWith('important-events');
  });

  it('supports returning to M2 and reopening a saved M3 world', async () => {
    click(root, 'm3-create');
    await flushMicrotasks();
    click(root, 'm3-back');
    await flushMicrotasks();

    expect(currentM3Client().close).toHaveBeenCalled();
    expect(h.mountCalls.at(-1)!.m3).toBeUndefined();

    const worldInput = root.findByTestId('m3-world-id')!;
    worldInput.value = 'm3-saved-world';
    click(root, 'm3-load');
    await flushMicrotasks();

    expect(currentM3Client().load).toHaveBeenCalledWith('m3-saved-world');
    expect(storage.get('shinobi:m3-world')).toBe('m3-saved-world');
    expect(h.mountCalls.at(-1)!.m3).toBeDefined();
  });

  it('creates a fresh M2 app after every M3 round trip', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 3 }), async (roundTrips) => {
      expect(h.m2ClientsCreated).toBe(h.mountCalls.length);
      for (let index = 0; index < roundTrips; index += 1) {
        const previousApp = h.mountCalls.at(-1)!.app as { disposed: boolean };
        click(root, 'm3-create');
        await flushMicrotasks();
        const m3MountedApp = h.mountCalls.at(-1)!.app as { disposed: boolean };
        expect(previousApp.disposed).toBe(true);
        expect(m3MountedApp).not.toBe(previousApp);
        expect(m3MountedApp.disposed).toBe(false);

        click(root, 'm3-back');
        await flushMicrotasks();
        const returnedApp = h.mountCalls.at(-1)!.app as { disposed: boolean };
        expect(returnedApp).not.toBe(m3MountedApp);
        expect(returnedApp.disposed).toBe(false);
        expect(h.m2ClientsCreated).toBe(h.mountCalls.length);
      }
    }), { seed: 20261204, numRuns: 20 });
  });

  it('reports a readable error when the M3 worker cannot create a world', async () => {
    const failingClient = (await import('../../src/workers/m3EngineClient')).createM3EngineClient() as unknown as M3ClientMock;
    failingClient.create.mockRejectedValueOnce(new Error('worker offline'));
    click(root, 'm3-create');
    await flushMicrotasks();

    const status = root.findByTestId('m3-entry-status')!;
    expect(status.textContent).toContain('M3 is unavailable: worker offline');
    expect(h.mountCalls).toHaveLength(1);
    expect(storage.get('shinobi:m3-world')).toBeUndefined();
  });

  it('closes both clients and the store on unload', async () => {
    click(root, 'm3-create');
    await flushMicrotasks();

    expect(unload).toBeDefined();
    unload!();
    expect(h.appDisposes).toBeGreaterThan(0);
    expect(h.m2ClientCloses).toBeGreaterThan(0);
    expect(currentM3Client().close).toHaveBeenCalled();
    expect(h.storeCloses).toBe(1);
  });
});
