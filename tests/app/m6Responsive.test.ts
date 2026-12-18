import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import type { M6ClientPort } from '../../src/app/m6App';
import { mountM6Playtest } from '../../src/app/m6View';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

type FakeListener = (event: {
  readonly type: string;
  readonly target: FakeElement;
  readonly key?: string;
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

  dispatch(type: string): void {
    const event = {
      type,
      target: this as unknown as FakeElement,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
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

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeElement[] {
    return this.children.filter((child) => child.tagName === 'OPTION');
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

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
}

function maybeTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root.nodeType === 1 && (root as FakeElement).dataset.testid === testId) return root as FakeElement;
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

function collectElements(node: FakeNode, predicate: (element: FakeElement) => boolean, out: FakeElement[] = []): FakeElement[] {
  if (node.nodeType === 1 && predicate(node as FakeElement)) out.push(node as FakeElement);
  for (const child of node.children) collectElements(child, predicate, out);
  return out;
}

function allByTestId(root: FakeNode, testId: string): FakeElement[] {
  return collectElements(root, (element) => element.dataset.testid === testId);
}

function byIdAttribute(root: FakeNode, id: string): FakeElement | null {
  return collectElements(root, (element) => element.getAttribute('id') === id || element.id === id)[0] ?? null;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function staticClient(state: M6WorldState): M6ClientPort {
  const nations = listNations(state);
  const settlements = listSettlementsCivics(state);
  const institutions = listInstitutions(state);
  const knowledge = listKnowledge(state);
  const research = listResearch(state);
  const wars = listWars(state);
  return {
    create: async () => state,
    load: async () => state,
    listStored: async () => [],
    migrateStored: async () => state,
    save: async () => ({ worldId: state.worldId, revision: state.revision, checksum: 'x', savedAtEpochMs: 0, checkpointCreated: false }),
    command: async (command) => ({ status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] }),
    advance: async (command) => ({ status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] }),
    cancel: async () => true,
    query: async (query) => {
      if (query.kind === 'list_nations') return { kind: 'list_nations', value: nations };
      if (query.kind === 'list_settlements_civics') return { kind: 'list_settlements_civics', value: settlements };
      if (query.kind === 'list_institutions') return { kind: 'list_institutions', value: institutions };
      if (query.kind === 'list_knowledge') return { kind: 'list_knowledge', value: knowledge };
      if (query.kind === 'list_research') return { kind: 'list_research', value: research };
      return { kind: 'list_wars', value: wars };
    },
    exportPortable: async () => '',
    importPortable: async () => state,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M6 responsive and keyboard accessibility pass', () => {
  it('constrains horizontal scrolling to labelled, focusable table regions and stacks on narrow viewports', () => {
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    const m6Block = css.slice(css.indexOf('.m6-entry'), css.indexOf('.m5-entry'));
    expect(m6Block.length).toBeGreaterThan(100);

    expect(m6Block).toMatch(/\.m6-view\s*\{[^}]*min-width:\s*0/s);
    expect(m6Block).toMatch(/\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/\.m6-panel\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/s);
    expect(m6Block).toMatch(/\.m6-table-scroll\s*\{[^}]*max-width:\s*100%[^}]*overflow-x:\s*auto/s);
    expect(m6Block).toMatch(/\.m6-table-scroll:focus-visible[^{]*\{[^}]*outline:\s*3px solid var\(--accent\)/s);
    expect(m6Block).toMatch(/\.m6-event-list\s*\{[^}]*overflow-x:\s*hidden/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-view button,\s*\.m6-view select,\s*\.m6-view input\s*\{[^}]*min-height:\s*44px/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-view \.buttons button\s*\{[^}]*width:\s*100%/s);
    // No fixed wide pixel widths that could force document-level horizontal overflow at 390x844.
    expect(m6Block).not.toMatch(/(?<![A-Za-z-])(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
    expect(m6Block).not.toMatch(/overflow-x:\s*scroll/);
  });

  it('exposes mobile-safe structural hooks, labelled focusable scroll regions and live status regions', async () => {
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    const state = createM6World({ seed: 'm6-responsive-dom' });
    const root = doc.createElement('div');
    mountM6Playtest(root as unknown as HTMLElement, staticClient(state), state, () => undefined);
    await waitFor(() => maybeTestId(root, 'm6-status')?.textContent?.includes('就绪') === true, 'ready status');

    expect(byTestId(root, 'm6-view').className).toContain('m6-view');
    expect(byTestId(root, 'm6-layout').className).toContain('m6-layout');
    for (const id of ['m6-world', 'm6-nations', 'm6-institutions', 'm6-knowledge', 'm6-wars', 'm6-settlements', 'm6-character', 'm6-history']) {
      expect(byTestId(root, id).className, id).toContain('m6-panel');
    }
    expect(byTestId(root, 'm6-status').getAttribute('role')).toBe('status');
    expect(byTestId(root, 'm6-status').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm6-advance-progress').getAttribute('aria-live')).toBe('polite');

    for (const [scrollId, labelId] of [
      ['m6-history-scroll', 'm6-history-table-label'],
      ['m6-knowledge-scroll', 'm6-table-label'],
    ] as const) {
      const scroll = byTestId(root, scrollId);
      expect(scroll.className, scrollId).toContain('m6-table-scroll');
      expect(scroll.tabIndex, scrollId).toBe(0);
      expect(scroll.getAttribute('role'), scrollId).toBe('region');
      const ariaLabel = scroll.getAttribute('aria-label') ?? '';
      expect(ariaLabel, scrollId).toContain('横向滚动');
      expect(/[\u3400-\u9fff]/.test(ariaLabel), scrollId).toBe(true);
      expect(byTestId(root, labelId).textContent, labelId).toBe(ariaLabel);
    }
  });

  it('provides a keyboard-reachable, deterministic tab order and announces disabled reasons via aria-describedby', async () => {
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    const state = createM6World({ seed: 'm6-responsive-keyboard' });
    const root = doc.createElement('div');
    mountM6Playtest(root as unknown as HTMLElement, staticClient(state), state, () => undefined);
    await waitFor(() => maybeTestId(root, 'm6-status')?.textContent?.includes('就绪') === true, 'ready status');

    const focusable = collectElements(root, (element) =>
      ['BUTTON', 'SELECT', 'INPUT', 'A'].includes(element.tagName) || element.tabIndex === 0);
    expect(focusable.length).toBeGreaterThanOrEqual(15);
    for (const element of focusable) {
      expect(element.tabIndex, element.dataset.testid ?? element.tagName).toBeGreaterThanOrEqual(0);
      expect(element.hidden, element.dataset.testid ?? element.tagName).toBe(false);
      if (element.tagName === 'BUTTON') expect(element.type, element.dataset.testid ?? 'button').toBe('button');
    }

    const indexOf = (testId: string): number => focusable.findIndex((element) => element.dataset.testid === testId);
    expect(indexOf('m6-back')).toBeGreaterThanOrEqual(0);
    expect(indexOf('m6-advance-months')).toBeGreaterThan(indexOf('m6-back'));
    expect(indexOf('m6-advance')).toBeGreaterThan(indexOf('m6-advance-months'));
    expect(indexOf('m6-cancel-advance')).toBeGreaterThan(indexOf('m6-advance'));
    expect(indexOf('m6-history-scroll')).toBeGreaterThan(indexOf('m6-cancel-advance'));

    for (const testId of [
      'm6-institution-found', 'm6-institution-blueprint', 'm6-research-start',
      'm6-research-academy', 'm6-research-knowledge', 'm6-war-declare', 'm6-war-target',
      'm6-village-found', 'm6-village-parent', 'm6-village-province', 'm6-village-governor',
      'm6-character-select',
    ]) {
      expect(indexOf(testId), testId).toBeGreaterThanOrEqual(0);
    }

    // Every disabled action button must name a visible zh-CN reason through aria-describedby.
    const actionButtons = collectElements(root, (element) =>
      element.tagName === 'BUTTON' && element.dataset.testid !== undefined
      && element.dataset.testid !== 'm6-back' && element.dataset.testid !== 'm6-cancel-advance');
    expect(actionButtons.length).toBeGreaterThan(0);
    for (const button of actionButtons) {
      const describedBy = button.getAttribute('aria-describedby');
      expect(describedBy, button.dataset.testid).toBeTruthy();
      const reason = byIdAttribute(root, describedBy!);
      expect(reason, `${button.dataset.testid!} reason`).not.toBeNull();
      if (button.disabled) {
        expect(reason!.textContent.length, button.dataset.testid).toBeGreaterThan(0);
        expect(/[\u3400-\u9fff]/.test(reason!.textContent), button.dataset.testid).toBe(true);
      }
    }

    // Multiple institution blocks keep per-settlement controls in DOM order.
    expect(allByTestId(root, 'm6-institution-found').length).toBe(6);
    expect(allByTestId(root, 'm6-institution-found')[0]!.disabled).toBe(false);
    expect(allByTestId(root, 'm6-institution-found')[1]!.disabled).toBe(true);
  });

  it('includes the travel, training and save/export/import controls in a deterministic tab order with mobile-safe styles', async () => {
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    const state = createM6World({ seed: 'm6-responsive-actions' });
    const root = doc.createElement('div');
    mountM6Playtest(root as unknown as HTMLElement, staticClient(state), state, () => undefined);
    await waitFor(() => maybeTestId(root, 'm6-status')?.textContent?.includes('就绪') === true, 'ready status');

    const focusable = collectElements(root, (element) =>
      ['BUTTON', 'SELECT', 'INPUT', 'A'].includes(element.tagName) || element.tabIndex === 0);
    const indexOf = (testId: string): number => focusable.findIndex((element) => element.dataset.testid === testId);
    for (const testId of [
      'm6-travel-destination', 'm6-travel', 'm6-train-skill', 'm6-train',
      'm6-save', 'm6-export', 'm6-import', 'm6-import-file',
    ]) {
      expect(indexOf(testId), testId).toBeGreaterThanOrEqual(0);
      expect(byTestId(root, testId).hidden, testId).toBe(false);
    }
    expect(indexOf('m6-travel')).toBeGreaterThan(indexOf('m6-travel-destination'));
    expect(indexOf('m6-train-skill')).toBeGreaterThan(indexOf('m6-travel'));
    expect(indexOf('m6-train')).toBeGreaterThan(indexOf('m6-train-skill'));
    expect(indexOf('m6-save')).toBeGreaterThan(indexOf('m6-train'));
    expect(indexOf('m6-export')).toBeGreaterThan(indexOf('m6-save'));
    expect(indexOf('m6-import')).toBeGreaterThan(indexOf('m6-export'));
    expect(indexOf('m6-import-file')).toBeGreaterThan(indexOf('m6-import'));

    expect(byTestId(root, 'm6-actions').className).toContain('m6-panel');
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    const m6Block = css.slice(css.indexOf('.m6-entry'), css.indexOf('.m5-entry'));
    expect(m6Block).toMatch(/\.m6-view \.m6-visually-hidden\s*\{[^}]*clip:\s*rect\(0 0 0 0\)/s);
    expect(m6Block).toMatch(/\.m6-export-output\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/s);
  });
});
