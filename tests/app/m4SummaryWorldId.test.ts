import { afterEach, describe, expect, it, vi } from 'vitest';

import { mountM4Playtest } from '../../src/app/m4Playtest';
import { createM4World } from '../../src/persistence/m4Migration';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import type { M4WorldState } from '../../src/simulation/core/m4State';
import type { M4EngineClient } from '../../src/workers/m4EngineClient';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

interface FakeEvent {
  readonly type: string;
  readonly target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
}

type FakeListener = (event: FakeEvent) => void;

class FakeNode {
  readonly childNodes: FakeNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, FakeListener[]>();
  ownText = '';
  className = '';
  id = '';
  hidden = false;
  parentNode: FakeNode | null = null;

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly nodeName: string,
    readonly nodeType: number,
  ) {}

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get lastElementChild(): FakeElement | null {
    const elements = this.children;
    return elements[elements.length - 1] ?? null;
  }

  get textContent(): string {
    return this.ownText + this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    this.childNodes.length = 0;
  }

  append(...nodes: FakeNode[]): void {
    for (const node of nodes) {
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

  replaceChildren(...nodes: FakeNode[]): void {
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

  dispatch(type: string): FakeEvent {
    const event: FakeEvent = {
      type,
      target: this as unknown as FakeElement,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  private _value = '';
  type = '';
  accept = '';
  min = '';
  max = '';
  step = '';
  disabled = false;
  multiple = false;
  size = 0;
  tabIndex = 0;
  scrollLeft = 0;
  selected = false;
  scope = '';
  files: Array<{ text(): Promise<string> }> = [];

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeElement[] {
    return this.children.filter((child) => child.tagName === 'OPTION');
  }

  get selectedOptions(): FakeElement[] {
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

  querySelector(selector: string): FakeElement | null {
    const match = /^\[data-testid="(.+)"\]$/.exec(selector);
    if (!match) throw new Error(`Unsupported fake selector: ${selector}`);
    return maybeTestId(this, match[1]!);
  }
}

class FakeDocument {
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
}

function maybeTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root instanceof FakeElement && root.dataset.testid === testId) return root;
  for (const child of root.children) {
    const found = maybeTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function byTestId(root: FakeNode, testId: string): FakeElement {
  const found = maybeTestId(root, testId);
  if (!found) throw new Error(`Missing test id ${testId}`);
  return found;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 1_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/* ------------------------------------------------------------------------- */
/* M4 summary data-world-id contract                                         */
/* ------------------------------------------------------------------------- */

const REGISTRY = createM4Registry();

afterEach(() => {
  vi.unstubAllGlobals();
});

function createdWorld(seed: string): M4WorldState {
  return createM4World({ seed, registry: REGISTRY });
}

function mountSummary(
  initial: M4WorldState,
  imported: M4WorldState,
): { root: FakeElement; importFile: FakeElement } {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  const root = doc.createElement('div');
  const client = {
    importPortable: async (_text: string) => imported,
  } as unknown as M4EngineClient;
  mountM4Playtest(root as unknown as HTMLElement, client, initial, () => undefined);
  return { root, importFile: byTestId(root, 'm4-import-file') };
}

describe('M4 summary data-world-id contract', () => {
  it('exposes the created world id on the summary and tracks it after portable import', async () => {
    const initial = createdWorld('m4-summary-world-id-initial');
    const imported = createdWorld('m4-summary-world-id-imported');
    expect(imported.worldId).not.toBe(initial.worldId);

    const { root, importFile } = mountSummary(initial, imported);
    const summary = byTestId(root, 'm4-summary');
    expect(summary.dataset.worldId).toBe(initial.worldId);

    importFile.files = [{ text: async () => '{"portable":"fixture"}' }];
    importFile.dispatch('change');
    await waitFor(() => summary.dataset.worldId === imported.worldId, 'summary world id after import');
    expect(summary.dataset.worldId).toBe(imported.worldId);
  });
});
