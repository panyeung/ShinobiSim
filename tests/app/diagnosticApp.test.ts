import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { DiagnosticApp, type EnginePort } from '../../src/app/diagnosticApp';
import {
  MAX_ARCHIVE_BYTES,
  createArchive,
  parseArchive,
  serializeArchive,
} from '../../src/persistence/archive';
import type { PersistentStoragePort } from '../../src/persistence/persistentStorage';
import {
  openSaveStore,
  type SaveOptions,
  type SaveOutcome,
  type SaveStore,
} from '../../src/persistence/store';
import { monthIndexToCalendar } from '../../src/simulation/core/clock';
import type { CommandResult } from '../../src/simulation/core/commands';
import { executeCommand, runQuery } from '../../src/simulation/core/engine';
import { createWorld } from '../../src/simulation/core/state';
import type { WorldEvent, WorldState } from '../../src/simulation/core/types';
import type { Query, QueryResult } from '../../src/simulation/core/queries';
import type { AdvanceRequest } from '../../src/workers/engineClient';
import type { ProgressMessage, ReadyMessage } from '../../src/workers/protocol';

function readyOf(state: WorldState): ReadyMessage {
  const calendar = monthIndexToCalendar(state.clock.monthIndex);
  return {
    type: 'ready',
    worldId: state.worldId,
    revision: state.revision,
    tickCount: state.tickCount,
    monthIndex: state.clock.monthIndex,
    calendar: { year: calendar.year, month: calendar.month, label: `Year ${calendar.year}, Month ${calendar.month}` },
  };
}

class InMemoryEngine implements EnginePort {
  private state: WorldState | null = null;
  private readonly cancelled = new Set<string>();
  readonly advanceRequests: AdvanceRequest[] = [];
  loadedState: WorldState | null = null;
  createdSeed: string | null = null;

  async initNew(seed: string): Promise<ReadyMessage> {
    this.createdSeed = seed;
    this.state = createWorld({ seed });
    return readyOf(this.state);
  }

  async initLoaded(state: WorldState): Promise<ReadyMessage> {
    this.loadedState = state;
    this.state = state;
    return readyOf(state);
  }

  async advance(
    request: AdvanceRequest,
    onProgress?: (progress: ProgressMessage) => void,
  ): Promise<CommandResult> {
    this.advanceRequests.push(request);
    let state = this.state as WorldState;
    const events: WorldEvent[] = [];
    let completed = 0;
    for (let index = 0; index < request.months; index += 1) {
      if (this.cancelled.has(request.commandId)) break;
      const outcome = executeCommand(state, {
        commandId: `${request.commandId}#${index}`,
        actorId: request.actorId,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      });
      if (outcome.result.status === 'rejected') return outcome.result;
      state = outcome.state;
      completed += 1;
      if (outcome.result.status === 'applied') events.push(...outcome.result.events);
      onProgress?.({
        type: 'progress',
        commandId: request.commandId,
        completedMonths: completed,
        totalMonths: request.months,
        revision: state.revision,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    this.state = state;
    if (completed < request.months) {
      return {
        status: 'cancelled',
        commandId: request.commandId,
        revision: state.revision,
        monthsCompleted: completed,
        monthsRequested: request.months,
      };
    }
    return {
      status: 'applied',
      commandId: request.commandId,
      revision: state.revision,
      duplicate: false,
      monthsAdvanced: request.months,
      monthsCompleted: completed,
      events,
    };
  }

  cancel(commandId: string): void {
    this.cancelled.add(commandId);
  }

  async query(_requestId: string, query: Query): Promise<QueryResult> {
    return runQuery(this.state as WorldState, query);
  }

  dispose(): void {}
}

/**
 * Test double that persists normally below `failAtRevision` and rejects every
 * monthly save at or past it, so the durability contract can be observed.
 */
class FailingSaveStore implements SaveStore {
  readonly attempts: number[] = [];

  constructor(
    private readonly inner: SaveStore,
    private readonly failAtRevision: number,
  ) {}

  async save(state: WorldState, options?: SaveOptions): Promise<SaveOutcome> {
    this.attempts.push(state.revision);
    if (state.revision >= this.failAtRevision) {
      throw new Error(`simulated persistence failure at revision ${state.revision}`);
    }
    return await this.inner.save(state, options);
  }

  async load(worldId: string) {
    return await this.inner.load(worldId);
  }

  async listWorlds() {
    return await this.inner.listWorlds();
  }

  async exportLegacyArchive(worldId: string) {
    return await this.inner.exportLegacyArchive(worldId);
  }

  async migrateLegacyWorld(worldId: string) {
    return await this.inner.migrateLegacyWorld(worldId);
  }

  async migrateLegacyArchive(text: string) {
    return await this.inner.migrateLegacyArchive(text);
  }

  async exportRawBackup(worldId: string) {
    return await this.inner.exportRawBackup(worldId);
  }

  close(): void {
    this.inner.close();
  }
}

let dbCounter = 0;
function createApp(
  options: {
    now?: number;
    factory?: IDBFactory;
    dbName?: string;
    storage?: PersistentStoragePort | null;
    failSaveAtRevision?: number;
  } = {},
) {
  const engine = new InMemoryEngine();
  const store = openSaveStore({
    indexedDB: options.factory ?? new IDBFactory(),
    dbName: options.dbName ?? `app-test-${(dbCounter += 1)}`,
    now: () => 1000,
  });
  const port =
    options.failSaveAtRevision === undefined
      ? store
      : new FailingSaveStore(store, options.failSaveAtRevision);
  const app = new DiagnosticApp({
    client: engine,
    store: port,
    now: () => options.now ?? 1_700_000_000_000,
    storage: options.storage,
  });
  return { app, engine, store };
}

function advanceState(state: WorldState, commandId: string, months: number): WorldState {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  if (outcome.result.status === 'rejected') throw new Error(outcome.result.code);
  return outcome.state;
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error('condition was not met');
}

describe('diagnostic app controller', () => {
  it('creates a seeded world and reports its query summary', async () => {
    const { app, engine } = createApp();
    await app.initialize();
    await app.createWorld('  app-seed  ');

    const state = app.getState();
    expect(engine.createdSeed).toBe('app-seed');
    expect(state.summary?.seed).toBe('app-seed');
    expect(state.summary?.revision).toBe(0);
    expect(state.status.tone).toBe('ok');
    expect(state.busy).toBe(false);
  });

  it('[M1-CORE-08] logs seed, revision, command and subsystem when simulation fails', async () => {
    const { app, engine } = createApp();
    await app.createWorld('failure-context-seed');
    const summary = app.getState().summary;
    if (!summary) throw new Error('missing world summary');
    engine.advance = async () => { throw new Error('injected simulation failure'); };

    await app.advance(1);

    const text = [app.getState().status, ...app.getState().log].map((entry) => entry.text).join('\n');
    expect(text).toContain('injected simulation failure');
    expect(text).toContain('seed=failure-context-seed');
    expect(text).toContain(`revision=${summary.revision}`);
    expect(text).toContain(`command=ui-${summary.worldId}-${summary.revision}-1#0`);
    expect(text).toContain('subsystem=simulation');
  });

  it('[M1-CORE-08] logs context for a rejected simulation command', async () => {
    const { app, engine } = createApp();
    await app.createWorld('rejected-context-seed');
    const summary = app.getState().summary;
    if (!summary) throw new Error('missing world summary');
    engine.advance = async (request) => ({
      status: 'rejected',
      commandId: request.commandId,
      revision: summary.revision + 1,
      code: 'STALE_REVISION',
      message: 'simulated stale revision',
    });

    await app.advance(1);

    const text = [app.getState().status, ...app.getState().log].map((entry) => entry.text).join('\n');
    expect(text).toContain('seed=rejected-context-seed');
    expect(text).toContain(`revision=${summary.revision}`);
    expect(text).toContain(`command=ui-${summary.worldId}-${summary.revision}-1#0`);
    expect(text).toContain('subsystem=simulation');
  });

  it('rejects an empty seed without calling the engine', async () => {
    const { app, engine } = createApp();
    await app.createWorld('   ');
    expect(engine.createdSeed).toBeNull();
    expect(app.getState().status.tone).toBe('warn');
  });

  it('advances in reported months and refreshes the summary', async () => {
    const { app } = createApp();
    await app.createWorld('advance-seed');
    await app.advance(3);

    const state = app.getState();
    expect(state.summary?.revision).toBe(3);
    expect(state.summary?.tickCount).toBe(3);
    expect(state.events).toHaveLength(3);
    expect(state.status).toMatchObject({ tone: 'ok', text: 'Advanced 3 months.' });
  });

  it('cancels at a committed boundary and reports partial progress', async () => {
    const { app } = createApp();
    await app.createWorld('cancel-ui-seed');
    const advance = app.advance(40);
    await waitFor(() => (app.getState().progress?.completedMonths ?? 0) > 0);
    app.cancelActive();
    await advance;

    const state = app.getState();
    expect(state.status.tone).toBe('warn');
    expect(state.status.text).toMatch(/^Cancelled after \d+ of 40 months\.$/);
    expect(state.summary?.revision).toBeGreaterThan(0);
    expect(state.summary?.revision).toBeLessThan(40);
  });

  it('saves, lists and reloads a world through the validated store', async () => {
    const { app } = createApp();
    await app.createWorld('save-ui-seed');
    await app.advance(2);
    await app.saveWorld();
    const savedRevision = app.getState().summary?.revision;
    const worldId = app.getState().summary?.worldId as string;
    expect(app.getState().savedWorlds[0]).toMatchObject({ worldId, revision: savedRevision });

    await app.createWorld('other-seed');
    await app.loadWorld(worldId);
    expect(app.getState().summary?.worldId).toBe(worldId);
    expect(app.getState().summary?.revision).toBe(savedRevision);
    expect(app.getState().status.tone).toBe('ok');
  });

  it('exports a portable archive and imports it into the engine', async () => {
    const { app, engine } = createApp();
    await app.createWorld('export-ui-seed');
    await app.advance(4);
    const worldId = app.getState().summary?.worldId as string;
    const text = await app.exportWorld();
    if (!text) throw new Error('missing export');

    const archive = parseArchive(text);
    expect(archive.worldId).toBe(worldId);
    expect(archive.revision).toBe(4);

    await app.createWorld('before-import');
    await app.importWorld(text);
    expect(engine.loadedState?.worldId).toBe(worldId);
    expect(app.getState().summary?.worldId).toBe(worldId);
    expect(app.getState().summary?.revision).toBe(4);
    expect(app.getState().status.text).toContain('Imported');
  });

  it('rejects an oversized import file before reading it', async () => {
    const { app } = createApp();
    let read = false;
    await app.importFile({
      size: MAX_ARCHIVE_BYTES + 1,
      text: async () => {
        read = true;
        return '';
      },
    });

    expect(read).toBe(false);
    expect(app.getState().busy).toBe(false);
    expect(app.getState().status).toMatchObject({ tone: 'bad' });
    expect(app.getState().status.text).toContain('IMPORT_TOO_LARGE');
    expect(app.getState().status.text).toContain(String(MAX_ARCHIVE_BYTES));
  });

  it('imports a file at the size limit through the normal archive path', async () => {
    const { app } = createApp();
    await app.createWorld('file-import-seed');
    await app.advance(1);
    const text = await app.exportWorld();
    if (!text) throw new Error('missing export');
    await app.importFile({ size: text.length, text: async () => text });
    expect(app.getState().status.text).toContain('Imported');
    expect(app.getState().summary?.revision).toBe(1);
  });

  it('reports a corrupt import and returns to an idle state', async () => {
    const { app } = createApp();
    await app.importWorld('{not json');
    expect(app.getState().status.tone).toBe('bad');
    expect(app.getState().status.text).toContain('IMPORT_INVALID_JSON');
    expect(app.getState().busy).toBe(false);
  });

  it('warns instead of advancing when no world is loaded', async () => {
    const { app } = createApp();
    await app.advance(2);
    expect(app.getState().status).toMatchObject({
      tone: 'warn',
      text: 'Create or load a world before advancing time.',
    });
  });

  it('[UI-01] rejects out-of-range and non-integer month counts', async () => {
    const { app, engine } = createApp();
    await app.createWorld('month-validation');

    for (const months of [0, 601]) {
      await app.advance(months);
      expect(app.getState().status.text).toMatch(/whole number/);
    }

    await app.advance(1.5);
    expect(app.getState().status.text).toMatch(/whole number/);
    expect(engine.advanceRequests).toHaveLength(0);
  });

  it('[PER-05] invalid import leaves the active world and stored head unchanged', async () => {
    const { app, store } = createApp();
    await app.createWorld('isolated-import');
    await app.saveWorld();
    const before = app.getState().summary;
    if (!before) throw new Error('missing active world');

    const savedBefore = await store.load(before.worldId);
    expect(savedBefore.status).toBe('loaded');

    await app.importFile(new File(['{not json'], 'bad.json', { type: 'application/json' }));
    expect(app.getState().status.tone).toBe('bad');
    expect(app.getState().summary?.hash).toBe(before.hash);

    const other = createWorld({ seed: 'other-world' });
    const tampered = structuredClone(createArchive(other, 1));
    tampered.checksum = `sha256:${'0'.repeat(64)}`;
    await app.importFile(
      new File([serializeArchive(tampered)], 'bad-checksum.json', { type: 'application/json' }),
    );
    expect(app.getState().status.tone).toBe('bad');
    expect(app.getState().summary?.hash).toBe(before.hash);

    const savedAfter = await store.load(before.worldId);
    expect(savedAfter.status).toBe('loaded');
    if (savedAfter.status === 'loaded') expect(savedAfter.revision).toBe(before.revision);
  });

  it('[PER-13] worker persists each month before reporting progress', async () => {
    const { app, store } = createApp();
    await app.createWorld('durable-progress');
    const worldId = app.getState().summary?.worldId;
    if (!worldId) throw new Error('missing active world');

    const observed: Array<{ completed: number; head: ReturnType<typeof store.load> }> = [];
    app.subscribe((state) => {
      const completed = state.progress?.completedMonths ?? 0;
      if (completed > 0 && !observed.some((entry) => entry.completed === completed)) {
        observed.push({ completed, head: store.load(worldId) });
      }
    });

    await app.advance(3);

    expect(observed.map((entry) => entry.completed)).toEqual([1, 2, 3]);
    for (const entry of observed) {
      const head = await entry.head;
      expect(head.status, `revision ${entry.completed} must be durable before progress`).toBe(
        'loaded',
      );
      if (head.status === 'loaded') expect(head.revision).toBe(entry.completed);
    }
  });

  it('[PER-13] stops at the last durable revision when a monthly save fails', async () => {
    const failingRevision = 3;
    const { app, store } = createApp({ failSaveAtRevision: failingRevision });
    await app.createWorld('failed-durable-save');
    const worldId = app.getState().summary?.worldId;
    if (!worldId) throw new Error('missing active world');

    const reported: number[] = [];
    app.subscribe((state) => {
      const completed = state.progress?.completedMonths ?? 0;
      if (completed > 0 && !reported.includes(completed)) reported.push(completed);
    });

    await app.advance(5);

    // The run settles without hanging or throwing out of `advance`.
    const state = app.getState();
    expect(state.busy).toBe(false);
    expect([state.status, ...state.log].map((entry) => entry.text).join('\n')).toContain(
      'simulated persistence failure',
    );
    const failureLog = [state.status, ...state.log].map((entry) => entry.text).join('\n');
    expect(failureLog).toContain('seed=failed-durable-save');
    expect(failureLog).toContain('revision=3');
    expect(failureLog).toContain('command=ui-');
    expect(failureLog).toContain('subsystem=persistence');

    // Month 3 could not be persisted, so it and every later month are never
    // reported as progress.
    expect(reported).toEqual([1, 2]);

    // The last durable head is revision 2 and stays recoverable.
    expect(state.summary?.revision).toBe(failingRevision - 1);
    const head = await store.load(worldId);
    expect(head.status).toBe('loaded');
    if (head.status === 'loaded') {
      expect(head.revision).toBe(failingRevision - 1);
      expect(head.checksum).toBe(state.summary?.hash);
    }
  });

  it('derives the same command ids and state hash across different wall clocks', async () => {
    const first = createApp({ now: 1_600_000_000_000 });
    const second = createApp({ now: 1_700_000_000_000 });
    await first.app.initialize();
    await second.app.initialize();

    await first.app.createWorld('deterministic-ui');
    await second.app.createWorld('deterministic-ui');
    await first.app.advance(12);
    await second.app.advance(12);

    const firstIds = first.engine.advanceRequests.map((request) => request.commandId);
    const secondIds = second.engine.advanceRequests.map((request) => request.commandId);
    expect(firstIds).toHaveLength(12);
    expect(firstIds).toEqual(secondIds);
    for (const id of firstIds) expect(id).toMatch(/^ui-world_[0-9a-f]{12}-0-12#\d+$/);
    expect(firstIds[0]).toMatch(/#0$/);
    expect(firstIds[11]).toMatch(/#11$/);

    expect(first.app.getState().summary?.hash).toBe(second.app.getState().summary?.hash);
    expect(first.app.getState().summary?.revision).toBe(12);
    expect(first.app.getState().summary?.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('keeps command ids unique across advances, cancellation and reload', async () => {
    const { app, engine } = createApp();
    await app.createWorld('id-unique');
    await app.advance(2);

    const running = app.advance(40);
    await waitFor(() => (app.getState().progress?.completedMonths ?? 0) > 0);
    app.cancelActive();
    await running;

    const worldId = app.getState().summary?.worldId as string;
    await app.saveWorld();
    await app.loadWorld(worldId);
    await app.advance(1);

    const ids = engine.advanceRequests.map((request) => request.commandId);
    expect(ids.length).toBeGreaterThanOrEqual(4);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^ui-world_[0-9a-f]{12}-\d+-\d+#\d+$/);
  });

  it('autosaves the last committed boundary after an advance or cancellation', async () => {
    const { app, store } = createApp();
    await app.createWorld('autosave-ui');
    await app.advance(2);

    expect(app.getState().log.map((entry) => entry.text)).toContain('Autosaved revision 2.');
    expect(app.getState().savedWorlds[0]).toMatchObject({ revision: 2 });
    const firstSave = await store.load(app.getState().summary?.worldId as string);
    expect(firstSave.status).toBe('loaded');
    if (firstSave.status !== 'loaded') return;
    expect(firstSave.revision).toBe(2);

    const running = app.advance(10);
    await waitFor(() => (app.getState().progress?.completedMonths ?? 0) > 0);
    app.cancelActive();
    await running;

    const revision = app.getState().summary?.revision as number;
    expect(app.getState().log.map((entry) => entry.text)).toContain(`Autosaved revision ${revision}.`);
    const secondSave = await store.load(firstSave.worldId);
    expect(secondSave.status).toBe('loaded');
    if (secondSave.status === 'loaded') expect(secondSave.revision).toBe(revision);
  });

  it('reports a save conflict instead of overwriting another writer', async () => {
    const factory = new IDBFactory();
    const dbName = 'app-conflict-db';
    const { app } = createApp({ factory, dbName });
    await app.createWorld('conflict-ui');
    const worldId = app.getState().summary?.worldId as string;

    const otherStore = openSaveStore({ indexedDB: factory, dbName, now: () => 2000 });
    await otherStore.save(advanceState(createWorld({ seed: 'conflict-ui' }), 'twin-cmd', 3), {
      expectedPreviousRevision: null,
    });

    await app.saveWorld();
    expect(app.getState().status.tone).toBe('bad');
    expect(app.getState().status.text).toContain('Save conflict');

    await app.loadWorld(worldId);
    expect(app.getState().summary?.revision).toBe(3);
    await app.advance(1);

    const latest = await otherStore.load(worldId);
    expect(latest.status).toBe('loaded');
    if (latest.status === 'loaded') expect(latest.revision).toBe(4);
  });

  it('records persistent-storage outcomes as advisory log entries', async () => {
    const granted = createApp({ storage: { persist: async () => true } });
    await granted.app.initialize();
    expect(granted.app.getState().log[0]?.text).toContain('Persistent storage granted');
    expect(granted.app.getState().log[0]?.text).toContain('browser may still evict saved worlds');
    expect(granted.app.getState().log[0]?.text).not.toContain('protected from eviction');

    const denied = createApp({ storage: { persist: async () => false } });
    await denied.app.initialize();
    expect(denied.app.getState().log[0]?.text).toContain('was not granted');

    const unavailable = createApp({ storage: null });
    await unavailable.app.initialize();
    expect(unavailable.app.getState().log[0]?.text).toContain('unavailable');

    const failing = createApp({
      storage: {
        persist: async () => {
          throw new Error('storage manager rejected the request');
        },
      },
    });
    await failing.app.initialize();
    expect(failing.app.getState().log[0]?.text).toContain('unavailable');
  });
});
