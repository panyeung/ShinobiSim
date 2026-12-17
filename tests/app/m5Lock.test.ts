import * as fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  m5LockAvailability,
  type M5ClientPort,
  type M5LockPhase,
} from '../../src/app/m5App';
import { localizeM5Text } from '../../src/app/localization';
import { mountM5Playtest } from '../../src/app/m5View';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import {
  createWorldLock,
  type WorldLockPort,
  type WorldLockState,
} from '../../src/persistence/worldLock';
import type { M5CommandResult } from '../../src/simulation/core/m5Commands';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import type { M5WorldState } from '../../src/simulation/core/m5Types';
import { M5EngineService } from '../../src/workers/m5EngineService';
import type { M5EngineQueryResult } from '../../src/workers/m5Protocol';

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

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeOption[] {
    return this.children.filter((child): child is FakeOption => child.tagName === 'OPTION');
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

function maybeFirstButtonByTestIdPrefix(root: FakeNode, prefix: string): FakeElement | null {
  if (root.nodeType === 1 && root.nodeName === 'BUTTON'
    && ((root as FakeElement).dataset.testid ?? '').startsWith(prefix)) {
    return root as FakeElement;
  }
  for (const child of root.children) {
    const found = maybeFirstButtonByTestIdPrefix(child, prefix);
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

function click(element: FakeElement): void {
  element.dispatch('click');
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

function createService(factory: IDBFactory, dbName: string): M5EngineService {
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  const service = new M5EngineService({ store, registry: REGISTRY });
  openedServices.push(service);
  return service;
}

interface SpyClient {
  readonly client: M5ClientPort;
  readonly command: ReturnType<typeof vi.fn>;
  readonly advance: ReturnType<typeof vi.fn>;
  readonly save: ReturnType<typeof vi.fn>;
  readonly importPortable: ReturnType<typeof vi.fn>;
  readonly cancel: ReturnType<typeof vi.fn>;
  readonly exportPortable: ReturnType<typeof vi.fn>;
}

function spyClientFor(service: M5EngineService): SpyClient {
  const command = vi.fn(async (commandValue: Parameters<M5ClientPort['command']>[0]) =>
    await service.execute(commandValue) as M5CommandResult);
  const advance = vi.fn(async (
    commandValue: Parameters<M5ClientPort['advance']>[0],
    onProgress?: Parameters<M5ClientPort['advance']>[1],
  ) => await service.advance(commandValue, onProgress));
  const save = vi.fn(async () => await service.save());
  const importPortable = vi.fn(async (text: string) => await service.importPortable(text));
  const cancel = vi.fn(async (commandId: string) => service.cancel(commandId));
  const exportPortable = vi.fn(async (worldId: string) => await service.exportPortable(worldId));
  const client: M5ClientPort = {
    create: (seed, professionId) => service.create(seed, professionId),
    load: (worldId) => service.load(worldId),
    listStored: () => service.listStored(),
    migrateStored: (sourceWorldId) => service.migrateStored(sourceWorldId),
    save,
    command,
    advance,
    cancel,
    query: (query) => service.query(query) as Promise<M5EngineQueryResult>,
    exportPortable,
    importPortable,
  };
  return { client, command, advance, save, importPortable, cancel, exportPortable };
}

const LOCK_PREFIX = 'shinobi-chronicles:world:';

interface SharedLockTable {
  managerFor(tab: number): LockManager;
  holdersOf(worldId: string): readonly number[];
}

function sharedLockTable(): SharedLockTable {
  const held = new Map<string, Set<number>>();
  return {
    holdersOf(worldId) {
      return [...(held.get(`${LOCK_PREFIX}${worldId}`) ?? [])];
    },
    managerFor(tab) {
      return {
        request(name, options, callback) {
          const owners = held.get(name);
          if (owners !== undefined && owners.size > 0) {
            if (options?.ifAvailable !== true) return new Promise<void>(() => {});
            return Promise.resolve(callback(null)).then(() => undefined);
          }
          const next = new Set<number>([tab]);
          held.set(name, next);
          return Promise.resolve(callback({ name, mode: 'exclusive' } as Lock)).finally(() => {
            next.delete(tab);
            if (next.size === 0) held.delete(name);
          });
        },
      } as LockManager;
    },
  };
}

function sharedLockManager(): LockManager {
  return sharedLockTable().managerFor(0);
}

async function drainLockTable(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
}

async function acquireWhenFree(lock: WorldLockPort, worldId: string): Promise<WorldLockState> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const state = await lock.acquire(worldId);
    if (state !== 'locked') return state;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return 'locked';
}

function installDocument(): FakeDocument {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  return doc;
}

function mountRaw(
  client: M5ClientPort,
  state: M5WorldState,
  worldLock: WorldLockPort,
): { root: FakeElement; dispose: () => void; onBack: ReturnType<typeof vi.fn> } {
  const doc = installDocument();
  const root = doc.createElement('div');
  const onBack = vi.fn();
  const dispose = mountM5Playtest(root as unknown as HTMLElement, client, state, onBack, worldLock);
  return { root, dispose, onBack };
}

async function mountWorld(
  client: M5ClientPort,
  state: M5WorldState,
  worldLock: WorldLockPort,
  expectedLock: WorldLockState,
): Promise<{ root: FakeElement; dispose: () => void; onBack: ReturnType<typeof vi.fn> }> {
  const mounted = mountRaw(client, state, worldLock);
  const { root } = mounted;
  await waitFor(() => maybeTestId(root, 'm5-summary-world-id')?.dataset.worldId === state.worldId, 'summary render');
  await waitFor(() => maybeTestId(root, 'm5-character-name') !== null, 'character panel render');
  await waitFor(() => maybeTestId(root, 'm5-status')?.textContent?.includes('M5 世界已就绪') === true, 'ready status');
  if (expectedLock === 'owned') {
    await waitFor(() => maybeTestId(root, 'm5-lock-state')?.dataset.lock === 'owned', 'owned lock state');
  } else if (expectedLock === 'locked') {
    await waitFor(() => maybeTestId(root, 'm5-readonly-reason')?.textContent === localizeM5Text('m5.lock.reasonLocked'),
      'locked lock state');
  } else {
    await waitFor(() => maybeTestId(root, 'm5-readonly-reason')?.textContent === localizeM5Text('m5.lock.reasonUnavailable'),
      'unavailable lock state');
  }
  return mounted;
}

const MUTATING_CONTROLS = [
  'm5-save',
  'm5-import',
  'm5-advance',
  'm5-advance-months',
  'm5-resume-advance',
  'm5-train',
  'm5-train-skill',
  'm5-travel',
  'm5-travel-destination',
  'm5-accept-contract',
  'm5-contract-select',
  'm5-start-combat',
  'm5-fight-mode',
  'm5-teach',
  'm5-teach-mode',
  'm5-teach-other',
  'm5-teach-skill',
  'm5-sandbox-apply',
  'm5-sandbox-input',
] as const;

const CLICKABLE_MUTATIONS = [
  'm5-train',
  'm5-travel',
  'm5-accept-contract',
  'm5-start-combat',
  'm5-teach',
  'm5-sandbox-apply',
  'm5-advance',
  'm5-resume-advance',
  'm5-save',
] as const;

function expectNoMutations(spies: SpyClient): void {
  expect(spies.command).not.toHaveBeenCalled();
  expect(spies.advance).not.toHaveBeenCalled();
  expect(spies.save).not.toHaveBeenCalled();
  expect(spies.importPortable).not.toHaveBeenCalled();
  expect(spies.cancel).not.toHaveBeenCalled();
}

function attemptMutations(root: FakeNode, importText: string): void {
  for (const testId of CLICKABLE_MUTATIONS) {
    const button = maybeTestId(root, testId);
    if (button) click(button);
  }
  const avoidButton = maybeFirstButtonByTestIdPrefix(root, 'm5-avoid-');
  if (avoidButton) click(avoidButton);
  // Save again last so the surfaced status message is the controller guard reason.
  click(byTestId(root, 'm5-save'));
  const importFile = byTestId(root, 'm5-import-file');
  importFile.files = [{ text: async () => importText }];
  importFile.dispatch('change');
}

function expectReadOnlyControlsDisabled(root: FakeNode): void {
  for (const testId of MUTATING_CONTROLS) {
    expect(byTestId(root, testId).disabled, testId).toBe(true);
  }
  const avoidButton = maybeFirstButtonByTestIdPrefix(root, 'm5-avoid-');
  if (avoidButton) expect(avoidButton.disabled).toBe(true);
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M5 single-writer world lock', () => {
  it('maps lock phases to write availability with localized read-only reasons', () => {
    expect(m5LockAvailability('owned')).toEqual({ enabled: true, reason: '' });
    const reasons = new Set<string>();
    for (const phase of ['locked', 'unavailable', 'pending'] as const) {
      const availability = m5LockAvailability(phase);
      expect(availability.enabled).toBe(false);
      expect(availability.reason.length).toBeGreaterThan(0);
      expect(availability.reason).toMatch(/[\u3400-\u9fff]/);
      reasons.add(availability.reason);
    }
    expect(reasons.size).toBe(3);
    expect(m5LockAvailability('locked').reason).toBe(localizeM5Text('m5.lock.reasonLocked'));
    expect(m5LockAvailability('unavailable').reason).toBe(localizeM5Text('m5.lock.reasonUnavailable'));
  });

  it('owns the active world lock, renders owned state, runs commands and releases on dispose', { timeout: 120_000 }, async () => {
    const service = createService(new IDBFactory(), 'm5-lock-owned');
    const world = await service.create('m5-lock-owned');
    const spies = spyClientFor(service);
    const acquire = vi.fn(async () => 'owned' as WorldLockState);
    const release = vi.fn();
    const worldLock: WorldLockPort = { acquire, release };

    const { root, dispose } = await mountWorld(spies.client, world, worldLock, 'owned');
    expect(acquire).toHaveBeenCalledWith(world.worldId);
    expect(byTestId(root, 'm5-lock-state').dataset.lock).toBe('owned');
    expect(byTestId(root, 'm5-lock-state').textContent).toBe(localizeM5Text('m5.lock.stateOwned'));
    expect(byTestId(root, 'm5-readonly-reason').textContent).toBe('');
    for (const testId of ['m5-save', 'm5-import', 'm5-export', 'm5-advance', 'm5-train', 'm5-travel']) {
      expect(byTestId(root, testId).disabled, testId).toBe(false);
    }

    const trainSkill = byTestId(root, 'm5-train-skill');
    trainSkill.value = 'taijutsu';
    trainSkill.dispatch('change');
    click(byTestId(root, 'm5-train'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已开始训练：体术') === true, 'training applied');
    expect(spies.command).toHaveBeenCalledTimes(1);
    await waitFor(() => byTestId(root, 'm5-summary-revision').textContent === '1', 'revision after command');

    dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
  });

  it('treats a same-world second tab as read-only, refuses writes and import, and leaves the first tab owned and writable', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-lock-same-world';
    const firstService = createService(factory, dbName);
    const world = await firstService.create('m5-lock-same-world');
    const secondService = createService(factory, dbName);
    const secondState = await secondService.load(world.worldId);
    const manager = sharedLockManager();
    const firstLock = createWorldLock(manager);
    const secondLock = createWorldLock(manager);
    const firstSpies = spyClientFor(firstService);
    const secondSpies = spyClientFor(secondService);

    const first = await mountWorld(firstSpies.client, world, firstLock, 'owned');
    const second = await mountWorld(secondSpies.client, secondState, secondLock, 'locked');

    expect(byTestId(first.root, 'm5-lock-state').dataset.lock).toBe('owned');
    expect(byTestId(second.root, 'm5-lock-state').dataset.lock).toBe('locked');
    expect(byTestId(second.root, 'm5-lock-state').textContent).toBe(localizeM5Text('m5.lock.stateLocked'));
    expect(byTestId(second.root, 'm5-readonly-reason').textContent).toBe(localizeM5Text('m5.lock.reasonLocked'));
    expectReadOnlyControlsDisabled(second.root);
    expect(byTestId(second.root, 'm5-export').disabled).toBe(false);
    expect(byTestId(second.root, 'm5-history-open').disabled).toBe(false);

    const storedBefore = await secondService.listStored();
    const importText = await firstService.exportPortable(world.worldId);
    attemptMutations(second.root, importText);
    await waitFor(() => byTestId(second.root, 'm5-status').textContent?.includes('另一个标签页') === true,
      'second tab guard status');
    expectNoMutations(secondSpies);
    const storedAfter = await secondService.listStored();
    expect(storedAfter.find((item) => item.worldId === world.worldId)?.revision)
      .toBe(storedBefore.find((item) => item.worldId === world.worldId)?.revision);
    const secondSummary = await secondService.query({ kind: 'world_summary' });
    if (secondSummary.kind !== 'world_summary') throw new Error('summary unavailable');
    expect(secondSummary.value.revision).toBe(world.revision);
    expect(secondSummary.value.monthIndex).toBe(0);
    expect(byTestId(second.root, 'm5-summary-revision').textContent).toBe(String(world.revision));

    // Read-only browsing stays available: history and export-from-store.
    click(byTestId(second.root, 'm5-history-open'));
    await waitFor(() => byTestId(second.root, 'm5-history-status').textContent?.includes('已从完整档案加载') === true,
      'second tab history browsing');
    click(byTestId(second.root, 'm5-export'));
    await waitFor(() => byTestId(second.root, 'm5-status').textContent?.includes('已导出存档') === true,
      'second tab export');
    expect(secondSpies.exportPortable).toHaveBeenCalledTimes(1);
    expect(byTestId(second.root, 'm5-lock-state').dataset.lock).toBe('locked');

    // The first tab remains the owner and can still advance.
    expect(byTestId(first.root, 'm5-lock-state').dataset.lock).toBe('owned');
    const months = byTestId(first.root, 'm5-advance-months');
    months.value = '1';
    months.dispatch('change');
    click(byTestId(first.root, 'm5-advance'));
    await waitFor(() => byTestId(first.root, 'm5-summary-month').textContent === '第 1 月', 'first tab advance');
    expect(firstSpies.advance).toHaveBeenCalledTimes(1);
    expect(byTestId(first.root, 'm5-lock-state').dataset.lock).toBe('owned');
    expect(byTestId(second.root, 'm5-lock-state').dataset.lock).toBe('locked');

    first.dispose();
    second.dispose();
  });

  it('fails closed to read-only when Web Locks is unavailable and refuses writes with a reason', { timeout: 120_000 }, async () => {
    const service = createService(new IDBFactory(), 'm5-lock-unavailable');
    const world = await service.create('m5-lock-unavailable');
    const spies = spyClientFor(service);
    const worldLock = createWorldLock(undefined);

    const { root, dispose } = await mountWorld(spies.client, world, worldLock, 'unavailable');
    expect(byTestId(root, 'm5-lock-state').dataset.lock).toBe('unavailable');
    expect(byTestId(root, 'm5-lock-state').textContent).toBe(localizeM5Text('m5.lock.stateUnavailable'));
    expect(byTestId(root, 'm5-readonly-reason').textContent).toBe(localizeM5Text('m5.lock.reasonUnavailable'));
    expectReadOnlyControlsDisabled(root);
    expect(byTestId(root, 'm5-export').disabled).toBe(false);

    const storedBefore = await service.listStored();
    attemptMutations(root, '{}');
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('不支持世界锁定') === true,
      'unavailable guard status');
    expectNoMutations(spies);
    const storedAfter = await service.listStored();
    expect(storedAfter.find((item) => item.worldId === world.worldId)?.revision)
      .toBe(storedBefore.find((item) => item.worldId === world.worldId)?.revision);
    expect(byTestId(root, 'm5-summary-revision').textContent).toBe(String(world.revision));

    click(byTestId(root, 'm5-history-open'));
    await waitFor(() => byTestId(root, 'm5-history-status').textContent?.includes('已从完整档案加载') === true,
      'unavailable history browsing');
    click(byTestId(root, 'm5-export'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已导出存档') === true,
      'unavailable export');
    expect(spies.exportPortable).toHaveBeenCalledTimes(1);

    dispose();
  });

  it('releases the lock on back and dispose and re-acquires the same world in the same tab', { timeout: 120_000 }, async () => {
    const service = createService(new IDBFactory(), 'm5-lock-release');
    const world = await service.create('m5-lock-release');
    const manager = sharedLockManager();
    const worldLock = createWorldLock(manager);
    const contender = createWorldLock(manager);
    const spies = spyClientFor(service);

    const first = await mountWorld(spies.client, world, worldLock, 'owned');
    expect(await contender.acquire(world.worldId)).toBe('locked');
    contender.release();
    click(byTestId(first.root, 'm5-back'));
    expect(first.onBack).toHaveBeenCalledTimes(1);
    expect(await acquireWhenFree(contender, world.worldId)).toBe('owned');
    contender.release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    first.dispose();

    const second = await mountWorld(spies.client, world, worldLock, 'owned');
    expect(await contender.acquire(world.worldId)).toBe('locked');
    contender.release();
    second.dispose();
    expect(second.root.children).toHaveLength(0);
    expect(await acquireWhenFree(contender, world.worldId)).toBe('owned');
    contender.release();
    expect(await acquireWhenFree(worldLock, world.worldId)).toBe('owned');
    worldLock.release();
  });

  it('keeps mutating controls disabled while lock acquisition is pending and enables them only after ownership', { timeout: 120_000 }, async () => {
    const service = createService(new IDBFactory(), 'm5-lock-pending');
    const world = await service.create('m5-lock-pending');
    const spies = spyClientFor(service);
    let resolveAcquire!: (state: WorldLockState) => void;
    const acquire = vi.fn((_worldId: string) => new Promise<WorldLockState>((resolve) => {
      resolveAcquire = resolve;
    }));
    const release = vi.fn();
    const worldLock: WorldLockPort = { acquire, release };

    const { root, dispose } = mountRaw(spies.client, world, worldLock);
    expect(acquire).toHaveBeenCalledWith(world.worldId);
    expect(byTestId(root, 'm5-lock-state').dataset.lock).toBe('locked');
    expect(byTestId(root, 'm5-readonly-reason').textContent).toBe(localizeM5Text('m5.lock.reasonPending'));

    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('M5 世界已就绪') === true,
      'ready status while lock pending');
    expect(byTestId(root, 'm5-train').disabled).toBe(true);
    expect(byTestId(root, 'm5-train-reason').textContent).toBe(localizeM5Text('m5.lock.reasonPending'));
    click(byTestId(root, 'm5-train'));
    click(byTestId(root, 'm5-save'));
    click(byTestId(root, 'm5-advance'));
    const importFile = byTestId(root, 'm5-import-file');
    importFile.files = [{ text: async () => '{}' }];
    importFile.dispatch('change');
    expectNoMutations(spies);

    resolveAcquire('owned');
    await waitFor(() => byTestId(root, 'm5-lock-state').dataset.lock === 'owned', 'lock acquires ownership');
    await waitFor(() => byTestId(root, 'm5-readonly-reason').textContent === '', 'read-only reason clears');
    await waitFor(() => byTestId(root, 'm5-train').disabled === false, 'train enabled after ownership');
    const trainSkill = byTestId(root, 'm5-train-skill');
    trainSkill.value = 'taijutsu';
    trainSkill.dispatch('change');
    click(byTestId(root, 'm5-train'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已开始训练：体术') === true,
      'train after ownership');
    expect(spies.command).toHaveBeenCalledTimes(1);
    await waitFor(() => byTestId(root, 'm5-character-activity').dataset.kind === 'train',
      'post-command refresh after ownership');

    dispose();
    expect(release).toHaveBeenCalled();
  });

  it('keeps two different worlds independent: both tabs own their lock and storage/reads stay isolated', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-lock-two-worlds';
    const serviceA = createService(factory, dbName);
    const worldA = await serviceA.create('m5-lock-world-a');
    const serviceB = createService(factory, dbName);
    const worldB = await serviceB.create('m5-lock-world-b');
    const manager = sharedLockManager();
    const lockA = createWorldLock(manager);
    const lockB = createWorldLock(manager);
    const spiesA = spyClientFor(serviceA);
    const spiesB = spyClientFor(serviceB);

    const viewA = await mountWorld(spiesA.client, worldA, lockA, 'owned');
    const viewB = await mountWorld(spiesB.client, worldB, lockB, 'owned');
    expect(byTestId(viewA.root, 'm5-lock-state').dataset.lock).toBe('owned');
    expect(byTestId(viewB.root, 'm5-lock-state').dataset.lock).toBe('owned');
    expect(byTestId(viewA.root, 'm5-readonly-reason').textContent).toBe('');
    expect(byTestId(viewB.root, 'm5-readonly-reason').textContent).toBe('');
    expect(byTestId(viewA.root, 'm5-save').disabled).toBe(false);
    expect(byTestId(viewB.root, 'm5-save').disabled).toBe(false);

    const probe = createWorldLock(manager);
    expect(await probe.acquire(worldA.worldId)).toBe('locked');
    expect(await probe.acquire(worldB.worldId)).toBe('locked');
    probe.release();

    const months = byTestId(viewA.root, 'm5-advance-months');
    months.value = '1';
    months.dispatch('change');
    click(byTestId(viewA.root, 'm5-advance'));
    await waitFor(() => byTestId(viewA.root, 'm5-summary-month').textContent === '第 1 月', 'world A advance');
    click(byTestId(viewA.root, 'm5-save'));
    await waitFor(() => byTestId(viewA.root, 'm5-status').textContent?.includes('已保存修订版') === true, 'world A save');

    expect(byTestId(viewB.root, 'm5-summary-month').textContent).toBe('第 0 月');
    expect(byTestId(viewB.root, 'm5-summary-revision').textContent).toBe(String(worldB.revision));
    const summaryB = await serviceB.query({ kind: 'world_summary' });
    if (summaryB.kind !== 'world_summary') throw new Error('summary unavailable');
    expect(summaryB.value.monthIndex).toBe(0);
    expect(summaryB.value.revision).toBe(worldB.revision);

    const fresh = createService(factory, dbName);
    const storedA = await fresh.load(worldA.worldId);
    const storedB = await fresh.load(worldB.worldId);
    expect(storedA.clock.monthIndex).toBe(1);
    expect(storedB.clock.monthIndex).toBe(0);
    expect(storedB.revision).toBe(worldB.revision);
    expect(byTestId(viewA.root, 'm5-lock-state').dataset.lock).toBe('owned');
    expect(byTestId(viewB.root, 'm5-lock-state').dataset.lock).toBe('owned');

    viewA.dispose();
    viewB.dispose();
  });

  it('releases the old world lock and acquires the target world lock before switching stored worlds', { timeout: 120_000 }, async () => {
    const service = createService(new IDBFactory(), 'm5-lock-world-switch');
    const firstWorld = await service.create('m5-lock-switch-first');
    const secondWorld = await service.create('m5-lock-switch-second');
    const initialState = await service.load(firstWorld.worldId);
    const spies = spyClientFor(service);
    const manager = sharedLockManager();
    const worldLock = createWorldLock(manager);
    const probe = createWorldLock(manager);

    const { root, dispose } = await mountWorld(spies.client, initialState, worldLock, 'owned');
    expect(await probe.acquire(firstWorld.worldId)).toBe('locked');
    probe.release();
    await waitFor(() => maybeTestId(root, `m5-load-world-${secondWorld.worldId}`) !== null,
      'stored second world listed');
    click(byTestId(root, `m5-load-world-${secondWorld.worldId}`));
    await waitFor(() => byTestId(root, 'm5-summary-world-id').dataset.worldId === secondWorld.worldId,
      'switched to second world');
    await waitFor(() => byTestId(root, 'm5-lock-state').dataset.lock === 'owned', 'second world lock owned');

    expect(await acquireWhenFree(probe, firstWorld.worldId)).toBe('owned');
    probe.release();
    expect(await probe.acquire(secondWorld.worldId)).toBe('locked');
    probe.release();
    dispose();
  });

  it('keeps at most one tab owning a world across generated acquire and release interleavings', async () => {
    const PROPERTY_SEED = 20261216;
    const NUM_RUNS = 150;
    const NON_OWNER_PHASES: readonly M5LockPhase[] = ['locked', 'unavailable', 'pending'];
    type TabLockOperation = {
      readonly tab: 0 | 1;
      readonly kind: 'acquire' | 'release';
    };
    const operationArb: fc.Arbitrary<TabLockOperation> = fc.record({
      tab: fc.constantFrom<0 | 1>(0, 1),
      kind: fc.constantFrom<'acquire' | 'release'>('acquire', 'release'),
    });
    const worldIdArb = fc.stringMatching(/^[a-z0-9-]{1,24}$/);
    const sequenceArb = fc.array(operationArb, { minLength: 1, maxLength: 8 });

    let runs = 0;
    let deniedSequences = 0;
    let handoffSequences = 0;
    let bothTabsSequences = 0;

    await fc.assert(
      fc.asyncProperty(worldIdArb, sequenceArb, async (worldId, operations) => {
        const table = sharedLockTable();
        const locks = [
          createWorldLock(table.managerFor(0)),
          createWorldLock(table.managerFor(1)),
        ] as const;
        const lastResult: Array<WorldLockState | null> = [null, null];
        const attemptingTabs = new Set<number>();
        let previousOwner: number | null = null;
        let denied = false;
        let handoff = false;

        for (const operation of operations) {
          const lock = locks[operation.tab];
          if (operation.kind === 'acquire') {
            attemptingTabs.add(operation.tab);
            const result = await lock.acquire(worldId);
            lastResult[operation.tab] = result;
            if (result === 'owned') {
              if (previousOwner !== null && previousOwner !== operation.tab) handoff = true;
              previousOwner = operation.tab;
            } else {
              denied = true;
            }
          } else {
            lock.release();
            lastResult[operation.tab] = null;
          }
          await drainLockTable();

          const holders = table.holdersOf(worldId);
          expect(holders.length).toBeLessThanOrEqual(1);
          const ownedClients = lastResult.filter((result) => result === 'owned');
          expect(ownedClients.length).toBeLessThanOrEqual(1);

          for (const tab of [0, 1] as const) {
            const result = lastResult[tab];
            if (result === 'owned') {
              expect(holders).toEqual([tab]);
            } else if (result === 'locked' || result === 'unavailable') {
              expect(holders).not.toContain(tab);
            }
          }

          expect(m5LockAvailability('owned').enabled).toBe(true);
          for (const phase of NON_OWNER_PHASES) {
            const availability = m5LockAvailability(phase);
            expect(availability.enabled).toBe(false);
            expect(availability.reason.length).toBeGreaterThan(0);
            expect(availability.reason).toMatch(/[\u3400-\u9fff]/);
          }
        }

        if (denied) deniedSequences += 1;
        if (handoff) handoffSequences += 1;
        if (attemptingTabs.size === 2) bothTabsSequences += 1;
        runs += 1;
      }),
      { seed: PROPERTY_SEED, numRuns: NUM_RUNS },
    );

    expect(runs).toBe(NUM_RUNS);
    expect(deniedSequences).toBeGreaterThan(0);
    expect(handoffSequences).toBeGreaterThan(0);
    expect(bothTabsSequences).toBeGreaterThan(0);
  });
});
