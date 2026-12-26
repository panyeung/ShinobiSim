import { describe, expect, it, vi } from 'vitest';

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

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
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

  click(): void {
    if (this.disabled) return;
    for (const listener of this.listeners.get('click') ?? []) {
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

  text(): string {
    return this.textContent + this.childNodes.map((child) => (typeof child === 'string' ? child : child.text())).join('');
  }
}

function makeElement(tag: string): FakeElement {
  return new FakeElement(tag);
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const end = Date.now() + 5_000;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('M9 extensions entry wiring in main.ts', () => {
  it('opens the extensions tab from the M2 menu, passes the M9 client and returns to the menu without touching M8 entries', async () => {
    vi.resetModules();
    const m9Client = {
      close: vi.fn(),
      listMods: vi.fn(async () => []),
      listScenarios: vi.fn(async () => []),
      listStored: vi.fn(async () => []),
    };
    interface M9Mount {
      root: unknown;
      client: unknown;
      options: { onBack: () => void };
    }
    const m9Mounts: M9Mount[] = [];
    const disposed: number[] = [];
    vi.doMock('../../src/app/styles.css', () => ({}));
    vi.doMock('../../src/workers/engineClient', () => ({
      createEngineClient: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/workers/m3EngineClient', () => ({
      createM3EngineClient: () => ({
        close: vi.fn(), create: vi.fn(), load: vi.fn(), query: vi.fn(), execute: vi.fn(), advance: vi.fn(),
      }),
    }));
    vi.doMock('../../src/workers/m9EngineClient', () => ({
      createM9EngineClient: () => m9Client,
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
    vi.doMock('../../src/app/m9View', () => ({
      mountM9Extensions: (root: unknown, client: unknown, options: M9Mount['options']) => {
        m9Mounts.push({ root, client, options });
        return () => { disposed.push(1); };
      },
    }));

    const root = makeElement('div');
    const storage = new Map<string, string>();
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
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('navigator', { locks: {} });

    await import('../../src/app/main');
    await flushMicrotasks();

    // Existing M0–M8 entries stay intact and the new 扩展 entry is appended.
    expect(root.text()).toContain('时间线（M8）');
    expect(root.text()).toContain('超自然（M7）');
    expect(root.text()).toContain('文明（M6）');
    expect(root.text()).toContain('扩展（M9）');
    expect(root.text()).toContain('打开扩展页签');
    expect(root.allByTestId('m9-entry')).toHaveLength(1);
    expect(root.allByTestId('m9-entry-open')[0]!.type).toBe('button');

    // Opening the tab mounts the M9 extensions view with the lazily created M9 client.
    root.allByTestId('m9-entry-open')[0]!.click();
    await waitFor(() => m9Mounts.length === 1, 'm9 view mount');
    expect(m9Mounts[0]!.root).toBe(root);
    expect(m9Mounts[0]!.client).toBe(m9Client);
    expect(root.childNodes).toHaveLength(0);

    // Returning from the tab disposes the view, closes the client and re-renders the M2 menu.
    m9Mounts[0]!.options.onBack();
    await flushMicrotasks();
    expect(disposed).toHaveLength(1);
    expect(m9Client.close).toHaveBeenCalledTimes(1);
    expect(root.text()).toContain('扩展（M9）');
    expect(root.text()).toContain('时间线（M8）');
    await waitFor(() => root.allByTestId('m9-entry-open').length === 1, 'menu rerendered');
    expect(root.allByTestId('m9-entry')[0]!.getAttribute('aria-labelledby')).toBe('m9-entry-heading');
  });
});
