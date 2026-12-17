import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openM5SaveStore } from '../../src/persistence/m5Store';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import type { M5CommandResult } from '../../src/simulation/core/m5Commands';
import type { M5WorldState } from '../../src/simulation/core/m5Types';
import type { M5EngineQueryResult } from '../../src/workers/m5Protocol';
import { M5EngineService } from '../../src/workers/m5EngineService';
import { mountM5Playtest } from '../../src/app/m5View';
import type { M5ClientPort } from '../../src/app/m5App';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

type FakeListener = (event: {
  readonly type: string;
  readonly target: FakeElement;
  readonly key?: string;
  readonly ctrlKey?: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}) => void;

class FakeNode {
  readonly childNodes: FakeNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, FakeListener[]>();
  ownText = '';
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  parentNode: FakeNode | null = null;
  tabIndex = 0;

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly nodeName: string,
    readonly nodeType: number,
  ) {}

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get textContent(): string {
    return this.ownText + this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
  }

  append(...nodes: Array<FakeNode | string>): void {
    for (const raw of nodes) {
      const node = typeof raw === 'string' ? new FakeText(this.ownerDocument, raw) : raw;
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }

  removeChild(node: FakeNode): void {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentNode = null;
  }

  replaceChildren(...nodes: Array<FakeNode | string>): void {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
    this.ownText = '';
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: FakeListener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string, init: { readonly key?: string; readonly ctrlKey?: boolean } = {}): void {
    const event = {
      type,
      target: this as unknown as FakeElement,
      key: init.key,
      ctrlKey: init.ctrlKey,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  click(): void {
    this.dispatch('click');
  }

  focus(): void {
    this.ownerDocument.activeElement = this as unknown as FakeElement;
  }
}

class FakeText extends FakeNode {
  constructor(ownerDocument: FakeDocument, text: string) {
    super(ownerDocument, '#text', 3);
    this.ownText = text;
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  private _value = '';
  type = '';
  accept = '';
  autocomplete = '';
  min = '';
  max = '';
  step = '';
  placeholder = '';
  href = '';
  download = '';
  files: Array<{ text(): Promise<string> }> = [];
  multiple = false;
  size = 0;
  selected = false;
  checked = false;
  scrollLeft = 0;
  scrollTop = 0;

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeOption[] {
    return this.children.filter((child): child is FakeOption => child.tagName === 'OPTION');
  }

  get selectedOptions(): FakeOption[] {
    return this.options.filter((option) => option.selected);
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
}

class FakeOption extends FakeElement {
  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'option');
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    if (tag === 'option') return new FakeOption(this);
    return new FakeElement(this, tag);
  }
}

function byTestId(root: FakeNode, testId: string): FakeElement {
  const found = maybeTestId(root, testId);
  if (!found) throw new Error(`Missing test id ${testId}`);
  return found;
}

function maybeTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root.nodeType === 1 && (root as FakeElement).dataset.testid === testId) return root as FakeElement;
  for (const child of root.children) {
    const found = maybeTestId(child, testId);
    if (found) return found;
  }
  return null;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/* ------------------------------------------------------------------------- */
/* Fixtures                                                                  */
/* ------------------------------------------------------------------------- */

const REGISTRY = createM5ContentRegistry();
const openedServices: M5EngineService[] = [];

afterEach(() => {
  for (const service of openedServices.splice(0)) service.close();
  vi.unstubAllGlobals();
});

function createService(dbName: string): M5EngineService {
  const factory = new IDBFactory();
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  const service = new M5EngineService({ store, registry: REGISTRY });
  openedServices.push(service);
  return service;
}

function clientFor(service: M5EngineService): M5ClientPort {
  return {
    create: (seed) => service.create(seed),
    load: (worldId) => service.load(worldId),
    listStored: () => service.listStored(),
    migrateStored: (sourceWorldId) => service.migrateStored(sourceWorldId),
    save: () => service.save(),
    command: async (command) => await service.execute(command) as M5CommandResult,
    advance: async (command, onProgress) => await service.advance(command, onProgress),
    cancel: async (commandId) => await service.cancel(commandId),
    query: (query) => service.query(query) as Promise<M5EngineQueryResult>,
    exportPortable: (worldId) => service.exportPortable(worldId),
    importPortable: (text) => service.importPortable(text),
  };
}

async function mountWorld(client: M5ClientPort, state: M5WorldState): Promise<FakeElement> {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  const root = doc.createElement('div');
  mountM5Playtest(root as unknown as HTMLElement, client, state, () => undefined, {
    acquire: async () => 'owned',
    release: () => undefined,
  });
  await waitFor(() => maybeTestId(root, 'm5-summary-world-id')?.dataset.worldId === state.worldId, 'summary render');
  await waitFor(() => maybeTestId(root, 'm5-character-name') !== null, 'character panel render');
  await waitFor(() => maybeTestId(root, 'm5-status')?.textContent?.includes('M5 世界已就绪') === true, 'ready status');
  return root;
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M5 responsive and accessibility pass', () => {
  it('constrains horizontal scrolling to a labelled, keyboard-focusable history region and preserves stacked mobile layout', () => {
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    const m5Block = css.slice(css.indexOf('.m5-entry'));

    expect(m5Block).toMatch(/\.m5-history-scroll\s*\{[^}]*max-width:\s*100%[^}]*overflow-x:\s*auto/s);
    expect(m5Block).toMatch(/\.m5-history-table\s*\{[^}]*min-width:\s*100%[^}]*white-space:\s*nowrap/s);
    expect(m5Block).toMatch(/\.m5-history-scroll:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--accent\)/s);
    expect(m5Block).toMatch(/\.m5-history-filters\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
    expect(m5Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m5-history-filters\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
    expect(m5Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m5-history-scroll\s*\{[^}]*max-width:\s*100%/s);
    expect(m5Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m5-view button,\s*\.m5-view select,\s*\.m5-view input\s*\{[^}]*min-height:\s*44px/s);
    expect(m5Block).not.toMatch(/(?<![A-Za-z-])(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
    // Existing list regions may scroll vertically but never horizontally outside the focusable region.
    expect(m5Block).toMatch(/\.m5-members,\s*\.m5-event-list\s*\{[^}]*overflow-x:\s*hidden/s);
    const overflowAuthority = [...m5Block.matchAll(/overflow-x:\s*auto/g)];
    expect(overflowAuthority.length).toBeGreaterThanOrEqual(1);
  });

  it('marks the history scroll region focusable with a visible Chinese label and clear status/live regions', { timeout: 120_000 }, async () => {
    const service = createService('m5-responsive-dom');
    const world = await service.create('m5-responsive-dom');
    const root = await mountWorld(clientFor(service), world);

    const scroll = byTestId(root, 'm5-history-scroll');
    expect(scroll.tabIndex).toBe(0);
    const ariaLabel = scroll.getAttribute('aria-label') ?? '';
    expect(ariaLabel).toContain('横向滚动');
    expect(ariaLabel).toMatch(/[\u3400-\u9fff]/);
    const visibleLabel = byTestId(root, 'm5-history-table-label').textContent ?? '';
    expect(visibleLabel).toBe(ariaLabel);

    const historyStatus = byTestId(root, 'm5-history-status');
    expect(historyStatus.getAttribute('role')).toBe('status');
    expect(historyStatus.getAttribute('aria-live')).toBe('polite');
    const bioStatus = byTestId(root, 'm5-history-bio-status');
    expect(bioStatus.getAttribute('role')).toBe('status');
    expect(bioStatus.getAttribute('aria-live')).toBe('polite');

    // Player loop cancellation/loading/failure surfaces remain present and announced.
    expect(byTestId(root, 'm5-status').getAttribute('role')).toBe('status');
    expect(byTestId(root, 'm5-advance-progress').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm5-advance-pause').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm5-cancel-advance').textContent).toContain('取消推进');
    expect(byTestId(root, 'm5-advance-reason').textContent).toContain('取消');
    expect(byTestId(root, 'm5-advance-policy').textContent.length).toBeGreaterThan(0);

    // History controls are labelled and the panel exposes the objective/perceived-history statement.
    expect(byTestId(root, 'm5-history').textContent).toContain('客观历史');
    expect(byTestId(root, 'm5-history').textContent).toContain('感知历史');
    expect(byTestId(root, 'm5-history-open').disabled).toBe(false);
    expect(byTestId(root, 'm5-history-type').options.length).toBeGreaterThan(1);
    expect(byTestId(root, 'm5-history-character').options.length).toBeGreaterThan(1);

    // Mobile-safe structural hooks: panels and the scroll region have no fixed widths.
    expect(byTestId(root, 'm5-layout').className).toContain('m5-layout');
    expect(byTestId(root, 'm5-history').className).toContain('m5-panel');
    expect(scroll.className).toContain('m5-history-scroll');
    expect(byTestId(root, 'm5-clan-panel').className).toContain('m5-panel');
    expect(byTestId(root, 'm5-sandbox').className).toContain('m5-panel');
  });
});
