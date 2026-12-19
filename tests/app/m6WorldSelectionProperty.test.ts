import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { M6ClientPort, M6ViewData } from '../../src/app/m6App';
import { localizeM6Text } from '../../src/app/m6Localization';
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

const WORLD_KEY = 'shinobi:m6-world';

type AttemptKind = 'success' | 'localStorageFailure' | 'importFailure' | 'activationFailure' | 'cancel';

interface AttemptBehavior {
  readonly kind: AttemptKind;
  readonly worldId: string;
  readonly message: string;
}

const ATTEMPT_KINDS: AttemptKind[] = [
  'success',
  'localStorageFailure',
  'importFailure',
  'activationFailure',
  'cancel',
];

class FakeElement {
  readonly childNodes: Array<FakeElement | string> = [];
  readonly dataset: Record<string, string> = {};
  private readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Array<(event: { type: string }) => void>>();
  private ownText = '';
  readonly tagName: string;
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  type = '';
  autocomplete = '';
  value = '';
  tabIndex = 0;
  selected = false;
  files: ReadonlyArray<{ text(): Promise<string> }> | null = null;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get textContent(): string {
    return this.ownText + this.childNodes.map((node) => typeof node === 'string' ? node : node.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    this.childNodes.length = 0;
  }

  append(...nodes: Array<FakeElement | string>): void {
    this.childNodes.push(...nodes);
  }

  replaceChildren(...nodes: Array<FakeElement | string>): void {
    this.ownText = '';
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

  addEventListener(type: string, listener: (event: { type: string }) => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ type });
  }

  click(): void {
    this.dispatch('click');
  }

  findById(testId: string): FakeElement | null {
    if (this.dataset.testid === testId) return this;
    for (const child of this.childNodes) {
      if (typeof child === 'string') continue;
      const found = child.findById(testId);
      if (found !== null) return found;
    }
    return null;
  }
}

function byTestId(root: FakeElement, testId: string): FakeElement {
  const found = root.findById(testId);
  if (found === null) throw new Error(`Missing test id ${testId}`);
  return found;
}

function viewDataFor(state: M6WorldState): M6ViewData {
  return {
    state,
    nations: listNations(state),
    settlements: listSettlementsCivics(state),
    institutions: listInstitutions(state),
    knowledge: listKnowledge(state),
    research: listResearch(state),
    wars: listWars(state),
  };
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function cloneWithWorldId(template: M6WorldState, worldId: string): M6WorldState {
  const clone = structuredClone(template);
  clone.worldId = worldId as M6WorldState['worldId'];
  return clone;
}

afterEach(() => {
  vi.doUnmock('../../src/app/styles.css');
  vi.doUnmock('../../src/workers/engineClient');
  vi.doUnmock('../../src/workers/m3EngineClient');
  vi.doUnmock('../../src/workers/m5EngineClient');
  vi.doUnmock('../../src/workers/m6EngineClient');
  vi.doUnmock('../../src/persistence/store');
  vi.doUnmock('../../src/persistence/worldLock');
  vi.doUnmock('../../src/app/diagnosticApp');
  vi.doUnmock('../../src/app/view');
  vi.unstubAllGlobals();
});

describe('M6 imported-world selection through the shell memory path', () => {
  it('[M7-U2] updates last-world only after a successful import activation and keeps it on every failure', async () => {
    const baseState = createM6World({ seed: 'm6-world-selection-property' });
    const root = new FakeElement('div');
    const storage = new Map<string, string>();
    let failNextStorageWrite: Error | null = null;
    let nextImport: AttemptBehavior = { kind: 'success', worldId: 'world_initial', message: '' };
    let failNextQuery: string | null = null;
    let activeState = cloneWithWorldId(baseState, 'world_initial');

    const localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failNextStorageWrite !== null) {
          const error = failNextStorageWrite;
          failNextStorageWrite = null;
          throw error;
        }
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    };

    const client: M6ClientPort & { close(): void } = {
      create: async (seed: string) => {
        activeState = cloneWithWorldId(baseState, `world_created_${seed}`);
        return activeState;
      },
      load: async (worldId: string) => {
        activeState = cloneWithWorldId(baseState, worldId);
        return activeState;
      },
      listStored: async () => [],
      migrateStored: async (sourceWorldId: string) => {
        activeState = cloneWithWorldId(baseState, `world_migrated_${sourceWorldId}`);
        return activeState;
      },
      save: async () => ({
        worldId: activeState.worldId,
        revision: activeState.revision,
        checksum: 'x',
        savedAtEpochMs: 0,
        checkpointCreated: false,
      }),
      command: async (command) => ({
        status: 'applied',
        commandId: command.commandId,
        revision: activeState.revision,
        duplicate: false,
        events: [],
      }),
      advance: async (command) => ({
        status: 'applied',
        commandId: command.commandId,
        revision: activeState.revision,
        duplicate: false,
        events: [],
      }),
      cancel: async () => true,
      query: async (query) => {
        if (failNextQuery !== null) {
          const message = failNextQuery;
          failNextQuery = null;
          throw new Error(message);
        }
        const data = viewDataFor(activeState);
        if (query.kind === 'list_nations') return { kind: 'list_nations', value: data.nations };
        if (query.kind === 'list_settlements_civics') return { kind: 'list_settlements_civics', value: data.settlements };
        if (query.kind === 'list_institutions') return { kind: 'list_institutions', value: data.institutions };
        if (query.kind === 'list_knowledge') return { kind: 'list_knowledge', value: data.knowledge };
        if (query.kind === 'list_research') return { kind: 'list_research', value: data.research };
        return { kind: 'list_wars', value: data.wars };
      },
      exportPortable: async () => '',
      importPortable: async (text: string) => {
        if (nextImport.kind === 'importFailure') throw new Error(`${nextImport.message}:${text}`);
        activeState = cloneWithWorldId(baseState, nextImport.worldId);
        if (nextImport.kind === 'activationFailure') failNextQuery = nextImport.message;
        if (nextImport.kind === 'localStorageFailure') failNextStorageWrite = new Error(nextImport.message);
        return activeState;
      },
      close: () => undefined,
    };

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
      createM5EngineClient: () => ({
        close: vi.fn(), create: vi.fn(), load: vi.fn(), migrateStored: vi.fn(), save: vi.fn(),
        command: vi.fn(), advance: vi.fn(), cancel: vi.fn(), query: vi.fn(),
      }),
    }));
    vi.doMock('../../src/workers/m6EngineClient', () => ({
      createM6EngineClient: () => client,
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
      mountDiagnosticApp: (mountRoot: FakeElement) => {
        mountRoot.replaceChildren();
        return () => undefined;
      },
    }));

    vi.stubGlobal('document', {
      querySelector: (selector: string) => selector === '#app' ? root : null,
      createElement: (tag: string) => new FakeElement(tag),
    });
    vi.stubGlobal('window', {
      localStorage,
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('navigator', { locks: {} });

    await import('../../src/app/main');

    async function openM6WorldFromEntry(worldId: string): Promise<void> {
      if (root.findById('m6-world-id') === null) {
        byTestId(root, 'm6-back').click();
        await waitFor(() => root.findById('m6-world-id') !== null, 'M6 entry after back');
      }
      byTestId(root, 'm6-world-id').value = worldId;
      byTestId(root, 'm6-load').click();
      await waitFor(
        () => root.findById('m6-view') !== null
          && byTestId(root, 'm6-status').textContent === localizeM6Text('m6.status.ready'),
        `M6 world ${worldId} opens`,
      );
    }

    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^temp_world_[a-f0-9]{4,10}$/),
        fc.uniqueArray(fc.stringMatching(/^world_[a-f0-9]{6,12}$/), { minLength: 5, maxLength: 5 }),
        fc.shuffledSubarray(ATTEMPT_KINDS, { minLength: 5, maxLength: 5 }),
        async (tempWorldId, worldIds, kinds) => {
          // Pin the regression: the baseline is a temporary world loaded through the entry.
          await openM6WorldFromEntry(tempWorldId);
          let expectedMemory = tempWorldId;
          let expectedStorage = tempWorldId;
          expect(storage.get(WORLD_KEY)).toBe(expectedStorage);

          for (let index = 0; index < kinds.length; index += 1) {
            const kind = kinds[index]!;
            const worldId = worldIds[index]!;
            nextImport = { kind, worldId, message: `failure_${kind}_${worldId}` };
            const input = byTestId(root, 'm6-import-file');
            const statusBefore = byTestId(root, 'm6-status').textContent;

            if (kind === 'cancel') {
              input.files = [];
              input.dispatch('change');
              await Promise.resolve();
              await Promise.resolve();
              expect(byTestId(root, 'm6-status').textContent).toBe(statusBefore);
            } else {
              input.files = [{ text: async () => `portable-${worldId}` }];
              input.dispatch('change');
              await waitFor(() => !byTestId(root, 'm6-import').disabled, `import attempt ${kind} settles`);
              const status = byTestId(root, 'm6-status');
              if (kind === 'success') {
                expectedMemory = worldId;
                expectedStorage = worldId;
                expect(status.dataset.tone).toBe('good');
                expect(status.textContent).toBe(localizeM6Text('m6.status.imported', { revision: baseState.revision }));
              } else if (kind === 'localStorageFailure') {
                expectedMemory = worldId;
                expect(status.dataset.tone).toBe('warn');
                expect(status.textContent).toBe(localizeM6Text('m6.status.importedUnremembered', {
                  revision: baseState.revision,
                  worldId,
                  message: localizeM6Text('m6.entry.worldUnremembered'),
                }));
              } else {
                const failureMessage = kind === 'importFailure'
                  ? `${nextImport.message}:portable-${worldId}`
                  : nextImport.message;
                expect(status.dataset.tone).toBe('bad');
                expect(status.textContent).toBe(localizeM6Text('m6.status.importFailed', {
                  message: failureMessage,
                }));
              }
            }

            // Read both the in-memory pointer (entry prefill) and the persisted key.
            byTestId(root, 'm6-back').click();
            await waitFor(() => root.findById('m6-world-id') !== null, 'entry after attempt');
            expect(byTestId(root, 'm6-world-id').value).toBe(expectedMemory);
            expect(storage.get(WORLD_KEY)).toBe(expectedStorage);

            // Re-open through the entry load path (also proves the shell memory function is shared).
            byTestId(root, 'm6-load').click();
            await waitFor(
              () => root.findById('m6-view') !== null
                && byTestId(root, 'm6-status').textContent === localizeM6Text('m6.status.ready'),
              'view reopens with the remembered world',
            );
            expectedStorage = expectedMemory;
            expect(storage.get(WORLD_KEY)).toBe(expectedStorage);
          }
        },
      ),
      { numRuns: 25 },
    );
  }, 120_000);
});
